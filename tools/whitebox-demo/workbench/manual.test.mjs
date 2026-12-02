import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { startWorkbench } from './server.mjs';
import { repoRoot } from '../lib/config.mjs';

async function post(url, path, body, origin) {
  return fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body) });
}
async function wait(read, predicate) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) { const value = await read(); if (predicate(value)) return value; await delay(50); }
  throw new Error('Session did not reach expected state');
}
const session = url => fetch(url + '/api/manual').then(r => r.json()).then(data => data.session);

test('manual sessions start all six apps with isolated data and release ports', { timeout: 120000 }, async () => {
  const { url, shutdown } = await startWorkbench();
  try {
    assert.equal((await post(url, '/api/manual/start', { application: 'invalid' })).status, 400);
    assert.equal((await post(url, '/api/manual/start', { application: 'keep' }, 'http://example.com')).status, 403);
    for (const application of ['keep', '12306', 'ctrip', 'bookstack', 'prestashop', 'stackoverflow']) {
      assert.equal((await post(url, '/api/manual/start', { application })).status, 202);
      const current = await wait(() => session(url), value => value && value.status !== 'starting');
      assert.equal(current.status, 'ready', JSON.stringify(current));
      assert.equal((await fetch(current.url)).status, 200);
      assert.notEqual(new URL(current.url).port, new URL(url).port);
      assert.match(current.directory, /^\.whitebox-demo\/manual\//);
      assert.equal((await post(url, '/api/manual/start', { application })).status, 409);
      assert.equal((await post(url, '/api/manual/stop', { id: 'wrong' })).status, 409);
      assert.equal((await post(url, '/api/manual/stop', { id: current.id })).status, 202);
      assert.equal((await session(url)).status, 'stopped');
      await assert.rejects(fetch(current.url));
      await readFile(resolve(repoRoot, current.directory, 'server.log'));
    }
  } finally { await shutdown(); }
});

test('manual page preserves code, imported tests and automatic results while evaluation runs', { timeout: 60000 }, async () => {
  const { url, shutdown } = await startWorkbench();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(url);
    await page.locator('[data-app="keep"]').click();
    await page.getByRole('button', { name: 'app.js', exact: true }).click();
    await page.locator('#open-import').click();
    await page.locator('input[value="test/baseline/REQ-1.1.spec.ts"]').check();
    await page.locator('#confirm-import').click();
    const before = await page.locator('#code-lines').textContent();
    const count = await page.locator('#test-list li').count();
    await page.locator('#start-manual').click();
    await page.locator('#open-manual').waitFor({ state: 'visible' });
    const popupEvent = page.waitForEvent('popup');
    await page.locator('#open-manual').click();
    const popup = await popupEvent;
    await popup.waitForLoadState();
    assert.notEqual(popup.url(), page.url());
    assert.equal(await page.locator('#code-lines').textContent(), before);
    assert.equal(await page.locator('#test-list li').count(), count);
    assert.ok(await page.locator('#code-scroll').evaluate(el => el.getBoundingClientRect().height / innerHeight) >= 0.8);
    assert.equal(await page.getByRole('button', { name: '有头评测', exact: true }).count(), count);
    await page.locator('#test-list [data-run]').first().click();
    const run = await wait(() => fetch(url + '/api/run?app=keep').then(r => r.json()).then(d => d.run), value => value && !value.busy);
    assert.equal(run.status, 'completed');
    assert.equal(run.headed, false);
    assert.equal((await session(url)).status, 'ready');
    assert.equal((await fetch(popup.url())).status, 200);
    const manifest = JSON.parse(await readFile(resolve(repoRoot, run.directory, 'manifest.json'), 'utf8'));
    assert.equal(manifest.browserMode, 'headless');
    assert.notEqual(manifest.cases[0].backend.baseURL, popup.url().replace(/\/$/, ''));
    await page.locator('#stop-manual').click();
    await wait(() => session(url), value => value.status === 'stopped');
    assert.equal((await fetch(url + '/api/run?app=keep').then(r => r.json())).run.id, run.id);
  } finally { await browser.close(); await shutdown(); }
});

test('service shutdown cleans ready Node and Python sessions and cancels startup', { timeout: 60000 }, async () => {
  for (const application of ['keep', '12306', 'bookstack']) {
    const { url, shutdown } = await startWorkbench();
    let current;
    try {
      await post(url, '/api/manual/start', { application });
      if (application !== 'bookstack') {
        current = await wait(() => session(url), value => value.status !== 'starting');
        assert.equal(current.status, 'ready', JSON.stringify(current));
      }
    } finally { await shutdown(); }
    if (current) await assert.rejects(fetch(current.url));
    await assert.rejects(fetch(url));
  }
});
