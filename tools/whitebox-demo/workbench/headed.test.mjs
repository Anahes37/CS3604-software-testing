// Explicit GUI verification: node --test workbench/headed.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startWorkbench } from './server.mjs';
import { repoRoot } from '../lib/config.mjs';

test('headed button executes Chromium automation and returns real coverage with cleanup', { timeout: 60000 }, async () => {
  const { url, shutdown } = await startWorkbench();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    await page.locator('[data-app="keep"]').click();
    await page.locator('#open-import').click();
    await page.locator('input[value="test/baseline/REQ-1.1.spec.ts"]').check();
    await page.locator('#confirm-import').click();
    await page.getByRole('button', { name: '有头评测', exact: true }).first().click();
    let run;
    const deadline = Date.now() + 50000;
    do {
      run = (await fetch(url + '/api/run?app=keep').then(r => r.json())).run;
      if (run && !run.busy) break;
      await delay(100);
    } while (Date.now() < deadline);
    assert.equal(run?.busy, false);
    assert.equal(run.headed, true);
    assert.equal(run.status, 'completed');
    const manifest = JSON.parse(await readFile(resolve(repoRoot, run.directory, 'manifest.json'), 'utf8'));
    assert.equal(manifest.browserMode, 'headed');
    assert.equal(manifest.cases[0].coverage.status, 'collected');
    assert.equal(manifest.cases[0].cleanup.backendStopped, true);
    await assert.rejects(fetch(manifest.cases[0].backend.baseURL));
  } finally { await browser.close(); await shutdown(); }
});
