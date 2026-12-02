import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { startWorkbench } from './server.mjs';
import { repoRoot } from '../lib/config.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function post(url, path, body, headers = {}) {
  return fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
}
async function waitFor(read, predicate, timeout = 60000) {
  const start = Date.now();
  let value;
  while (Date.now() - start < timeout) {
    value = await read();
    if (await predicate(value)) return value;
    await delay(40);
  }
  throw new Error('等待评测状态超时：' + JSON.stringify(value));
}
const current = (url, app) => fetch(`${url}/api/run?app=${app}`).then(response => response.json()).then(data => data.run);
const manifest = run => readFile(resolve(repoRoot, run.directory, 'manifest.json'), 'utf8').then(JSON.parse);

test('run API rejects invalid selections and cross-origin execution before starting work', async () => {
  const { url, shutdown } = await startWorkbench();
  try {
    const input = { application: 'keep', sources: ['frontend/app.js'], tests: [{ id: 'c48eed851faf', kind: 'baseline' }] };
    for (const body of [{}, { ...input, headed: 'true' }, { ...input, sources: [] }, { ...input, sources: ['../ctrip/backend/app.py'] },
      { ...input, tests: [{ id: 'missing', kind: 'baseline' }] }, { ...input, tests: [...input.tests, ...input.tests] },
      { ...input, sources: ['frontend/index.html'] }]) {
      assert.equal((await post(url, '/api/runs', body)).status, 400);
    }
    assert.equal((await post(url, '/api/runs', input, { Origin: 'http://example.com' })).status, 403);
    assert.equal((await fetch(url + '/api/runs', { method: 'POST', body: '{}' })).status, 415);
    assert.equal(await current(url, 'keep'), null);
    assert.equal((await fetch(`${url}/api/results?app=keep&id=missing`)).status, 404);
  } finally { await shutdown(); }
});

test('browser executes one case and a real batch, resumes after reload, and stops with cleanup', { timeout: 90000 }, async () => {
  const { url, shutdown } = await startWorkbench();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.locator('[data-app="keep"]').click();
    await page.locator('#open-import').click();
    await page.locator('input[value="test/baseline/REQ-1.1.spec.ts"]').check();
    await page.locator('#confirm-import').click();
    await page.getByRole('checkbox', { name: '采集覆盖：backend/server.cjs', exact: true }).check();
    await page.locator('#test-list [data-run]').first().click();
    const single = await waitFor(() => current(url, 'keep'), run => run && !run.busy);
    assert.equal(single.status, 'completed');
    assert.equal(single.cases.length, 1);
    assert.equal(single.cases[0].status, 'passed');
    await page.waitForFunction(() => !document.getElementById('switch-application').disabled);
    assert.match(await page.locator('#test-message').textContent(), /评测已结束/);
    await page.locator('#select-all-tests').check();
    await page.locator('#test-list select').last().selectOption('demo');
    await page.locator('#run-selected').click();
    const running = await waitFor(() => current(url, 'keep'), run => run && run.id !== single.id && run.busy);
    assert.equal((await fetch(`${url}/api/results?app=keep&id=${running.id}`)).status, 409);
    assert.equal(running.cases.length, 2);
    assert.equal((await post(url, '/api/runs', { application: 'keep', sources: ['frontend/app.js'], tests: [{ id: 'c48eed851faf', kind: 'baseline' }] })).status, 409);
    assert.equal(await page.locator('#switch-application').isDisabled(), true);
    assert.equal(await page.locator('#coverage-panel').isVisible(), false);
    await page.screenshot({ path: join(tmpdir(), 'whitebox-phase4-running.png'), fullPage: true });
    await page.reload();
    await page.locator('[data-app="keep"]').click();
    const batch = await waitFor(() => current(url, 'keep'), run => run && run.id === running.id && !run.busy);
    assert.equal(batch.status, 'completed');
    assert.deepEqual(batch.cases.map(item => item.status), ['passed', 'passed']);
    const saved = await manifest(batch);
    assert.notEqual(saved.cases[0].backend.pid, saved.cases[1].backend.pid);
    assert.notEqual(single.directory, batch.directory);
    assert.deepEqual(saved.cases.map(item => item.kind), ['baseline', 'demo']);
    for (const item of saved.cases) {
      assert.equal(item.cleanup.backendStopped, true);
      assert.equal(item.coverage.status, 'collected');
      const data = JSON.parse(await readFile(resolve(repoRoot, batch.directory, item.artifacts.coverage), 'utf8'));
      assert.ok(data.files.some(file => file.sourcePath.endsWith('/backend/server.cjs')));
      await assert.rejects(fetch(item.backend.baseURL + '/healthz', { signal: AbortSignal.timeout(1000) }));
    }
    const results = await (await fetch(`${url}/api/results?app=keep&id=${batch.id}`)).json();
    assert.equal(results.model.run.id, batch.runId);
    assert.equal(results.sourceVersions['applications/keep/frontend/app.js'], 'same');
    for (const item of saved.cases) {
      const raw = JSON.parse(await readFile(resolve(repoRoot, batch.directory, item.artifacts.coverage), 'utf8'));
      assert.deepEqual(results.model.cases.find(entry => entry.id === item.id).coverage, raw);
    }
    await page.locator('#coverage-panel').waitFor();
    await page.locator('#result-case').selectOption('3a1571eebbb1');
    await page.locator('#coverage-mode').selectOption('compare');
    assert.ok(await page.locator('[data-coverage=new]').count() > 0);
    await page.locator('#next-added').click();
    assert.equal(await page.locator('.located').getAttribute('data-coverage'), 'new');
    await page.screenshot({ path: join(tmpdir(), 'whitebox-phase5-coverage.png'), fullPage: true });
    // Start again, stop while the second backend is ready; the first case's evidence survives.
    await page.waitForFunction(() => !document.getElementById('switch-application').disabled);
    await page.screenshot({ path: join(tmpdir(), 'whitebox-phase4-completed.png'), fullPage: true });
    await page.locator('#open-history').click();
    await page.locator(`[data-history="${batch.runId}"] button`).click();
    await page.locator('#coverage-panel').waitFor();
    assert.equal(await page.locator('#history-banner').isVisible(), true);
    await page.locator('#select-all-tests').check();
    await page.locator('#run-selected').click();
    const stopping = await waitFor(() => current(url, 'keep'), async run => {
      if (!run || run.id === batch.id || !run.busy || !run.directory) return false;
      try { const data = await manifest(run); return data.cases[0].status === 'passed' && data.cases[1].status === 'running' && Boolean(data.cases[1].backend); } catch { return false; }
    });
    assert.equal(await page.locator('#history-banner').isVisible(), false);
    await page.locator('#stop-run').click();
    const stopped = await waitFor(() => current(url, 'keep'), run => run && run.id === stopping.id && !run.busy);
    assert.equal(stopped.status, 'interrupted');
    const stoppedManifest = await manifest(stopped);
    assert.equal(stoppedManifest.cases[0].coverage.status, 'collected');
    await readFile(resolve(repoRoot, stopped.directory, stoppedManifest.cases[0].artifacts.coverage));
    for (const item of stoppedManifest.cases) {
      assert.equal(item.cleanup.backendStopped, true);
      await assert.rejects(fetch(item.backend.baseURL + '/healthz', { signal: AbortSignal.timeout(1000) }));
    }
    assert.equal(stoppedManifest.cases[1].status, 'interrupted');
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await shutdown(); }
});

test('service shutdown interrupts Python execution, clears queued cases and closes the backend', { timeout: 45000 }, async () => {
  const { url, shutdown } = await startWorkbench();
  try {
    const { files } = await (await fetch(`${url}/api/tests?app=12306`)).json();
    const tests = files.flatMap(file => file.tests).slice(0, 2).map(item => ({ id: item.id, kind: 'baseline' }));
    assert.equal(tests.length, 2);
    assert.equal((await post(url, '/api/runs', { application: '12306', sources: ['backend/app.py'], tests: tests.slice(0, 1) })).status, 202);
    const completed = await waitFor(() => current(url, '12306'), run => run && !run.busy);
    assert.equal(completed.status, 'completed');
    const result = await (await fetch(`${url}/api/results?app=12306&id=${completed.id}`)).json();
    const python = result.model.cases[0].coverage.files.find(file => file.sourcePath.endsWith('/backend/app.py'));
    assert.ok(python.lines.some(line => line.hits > 0));
    assert.deepEqual(python.branches, []);
    assert.equal((await post(url, '/api/runs', { application: '12306', sources: ['backend/app.py'], tests })).status, 202);
    const started = await waitFor(() => current(url, '12306'), async run => {
      if (!run?.directory || !run.busy) return false;
      try { return Boolean((await manifest(run)).cases[0].backend); } catch { return false; }
    });
    await shutdown();
    const saved = await manifest(started);
    assert.equal(saved.status, 'interrupted');
    assert.equal(saved.cases[0].cleanup.backendStopped, true);
    assert.equal(saved.cases[1].status, 'interrupted');
    await assert.rejects(fetch(saved.cases[0].backend.baseURL + '/health', { signal: AbortSignal.timeout(1000) }));
    await readFile(resolve(repoRoot, started.directory, 'cases', saved.cases[0].id, 'python-coverage.json'));
  } finally { await shutdown(); }
});

test('failed assertions keep real coverage, screenshots and reports through the API', { timeout: 60000 }, async () => {
  const { url, shutdown } = await startWorkbench();
  let browser;
  try {
    const response = await post(url, '/api/runs', { application: 'stackoverflow', sources: ['backend/src/api/state.ts'],
      tests: [{ id: '47c59a89fa90', kind: 'baseline' }] });
    assert.equal(response.status, 202);
    const run = await waitFor(() => current(url, 'stackoverflow'), run => run && !run.busy);
    assert.equal(run.status, 'completed-with-failures');
    assert.equal(run.cases[0].status, 'failed');
    assert.equal(run.cases[0].coverageStatus, 'collected');
    const data = await manifest(run);
    assert.equal(data.cases[0].cleanup.backendStopped, true);
    assert.ok(data.cases[0].attachments.some(item => item.contentType === 'image/png'));
    await readFile(resolve(repoRoot, run.directory, data.cases[0].artifacts.coverage));
    await readFile(resolve(repoRoot, run.directory, 'report/index.html'));
    const results = await (await fetch(`${url}/api/results?app=stackoverflow&id=${run.id}`)).json();
    assert.ok(results.model.cases[0].images.length > 0);
    assert.ok(results.model.cases[0].steps.length > 0);
    assert.ok(results.model.cases[0].coverage.files.length > 0);
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(url);
    await page.locator('[data-app="stackoverflow"]').click();
    await page.locator('#test-result img').waitFor();
    await page.waitForFunction(() => document.querySelector('#test-result img')?.naturalWidth > 0);
    const errorLocation = results.model.cases[0].errors.find(error => error.location)?.location;
    assert.ok(errorLocation);
    const locationButton = page.locator('#test-result .snapshot-link').filter({ hasText: new RegExp(`:${errorLocation.line}$`) }).first();
    await locationButton.click();
    assert.equal(await page.locator('.located').getAttribute('data-line'), String(errorLocation.line));
    await page.locator('#test-result').getByRole('button', { name: '查看本次测试快照' }).click();
    assert.match(await page.locator('#source-version-label').textContent(), /运行快照/);
    assert.equal(await page.locator('.located').count(), 1);
    await page.screenshot({ path: join(tmpdir(), 'whitebox-phase5-failure.png'), fullPage: true });
  } finally { await browser?.close(); await shutdown(); }
});
