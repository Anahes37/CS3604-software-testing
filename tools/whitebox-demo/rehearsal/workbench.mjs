import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { repoRoot } from '../lib/config.mjs';
import { discover } from '../lib/applications.mjs';
import { startWorkbench } from '../workbench/server.mjs';

// Real six-application acceptance. Every execution and evidence directory is new.
const choices = [
  ['bookstack', 'backend/src/slices/bookstack.ts', 'frontend/src/App.tsx', '46ef51b18d94'],
  ['prestashop', 'backend/src/slices/store.ts', 'frontend/src/App.tsx', 'b2911e46a65a'],
  ['stackoverflow', 'backend/src/api/state.ts', 'frontend/src/App.tsx', '47c59a89fa90'],
  ['keep', 'backend/server.cjs', 'frontend/app.js', 'c48eed851faf'],
  ['12306', 'backend/app.py', 'frontend/app.js', '20480048dee2'],
  ['ctrip', 'backend/app.py', 'frontend/app.js', 'aef6cbd3fece'],
];
const root = resolve(repoRoot, '.whitebox-demo/workbench-acceptance', new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8));
await mkdir(resolve(root, 'screenshots'), { recursive: true });
const summary = { status: 'running', runs: [], screenshots: [], restartedHistory: [] };
const hash = text => createHash('sha256').update(text).digest('hex');
let service = await startWorkbench();
const browser = await chromium.launch({ headless: true });

async function folders(page, path) {
  let prefix = '';
  for (const part of path.split('/').slice(0, -1)) {
    prefix += part;
    const folder = page.locator(`[data-directory="${prefix}"]`);
    await folder.waitFor({ state: 'attached' });
    if (!(await folder.evaluate(element => element.open))) await folder.locator(':scope > summary').click();
    prefix += '/';
  }
}
async function shot(page, app, name) {
  const path = `screenshots/${app}-${name}.png`;
  await page.screenshot({ path: resolve(root, path), fullPage: true });
  summary.screenshots.push({ app, path });
}
async function finished(app) {
  const start = Date.now();
  while (Date.now() - start < 90000) {
    const { run } = await (await fetch(`${service.url}/api/run?app=${app}`)).json();
    if (run && !run.busy) return run;
    await delay(100);
  }
  throw new Error(`等待 ${app} 评测超时。`);
}

try {
  const page = await browser.newPage({ viewport: { width: 1700, height: 1050 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(service.url);
  for (const [app, backend, frontend, id] of choices) {
    console.log(`验收开始：${app}`);
    const catalog = await discover(app);
    const chosen = catalog.tests.find(item => item.id === id);
    assert.ok(chosen);
    await page.locator(`[data-app="${app}"]`).click();
    await page.locator('[data-source]').first().waitFor({ state: 'attached' });
    assert.equal(await page.locator('#test-list li').count(), 0);
    for (const path of [backend, frontend]) {
      await folders(page, path);
      await page.getByRole('checkbox', { name: `采集覆盖：${path}`, exact: true }).check();
      await page.locator(`[data-source="${path}"]`).click();
      await page.waitForFunction(path => document.getElementById('active-file').textContent === path, path);
      assert.ok(await page.locator('#code-lines tr').count() > 0);
    }
    await page.locator('#open-import').click();
    await page.locator(`input[value="${chosen.file}"]`).check();
    await page.locator('#confirm-import').click();
    if (app === 'keep') {
      await page.locator('#test-list select').last().selectOption('demo');
      await page.locator('#select-all-tests').check();
      await page.locator('#run-selected').click();
    } else await page.locator(`[data-run="${id}"]`).click();
    const run = await finished(app);
    assert.equal(run.status, app === 'stackoverflow' ? 'completed-with-failures' : 'completed');
    const manifestFile = resolve(repoRoot, run.directory, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
    assert.ok(manifest.cases.every(item => ['passed', 'failed'].includes(item.status) && item.cleanup.backendStopped));
    const result = await (await fetch(`${service.url}/api/results?app=${app}&id=${run.id}`)).json();
    assert.deepEqual(result.model.issues, []);
    for (const item of result.model.cases) {
      for (const path of [backend, frontend]) {
        const file = item.coverage.files.find(file => file.sourcePath === `applications/${app}/${path}`);
        assert.ok(file?.lines.some(line => line.hits > 0), `${app} ${path} must have real hits`);
      }
    }
    await page.locator('#coverage-panel').waitFor();
    for (const path of [backend, frontend]) {
      await folders(page, path);
      await page.locator(`[data-source="${path}"]`).click();
      await page.waitForFunction(path => document.getElementById('active-file').textContent === path, path);
      assert.ok(await page.locator('[data-coverage=covered],[data-coverage=old],[data-coverage=new]').count() > 0);
    }
    await shot(page, app, 'coverage');
    if (app === 'keep') {
      await page.locator('#result-case').selectOption('3a1571eebbb1');
      await page.locator('#coverage-mode').selectOption('compare');
      assert.ok(await page.locator('[data-coverage=new]').count() > 0);
      await page.locator('#next-added').click();
      await shot(page, app, 'increment');
    }
    if (app === 'stackoverflow') {
      await page.locator('#test-result img').waitFor();
      await page.waitForFunction(() => document.querySelector('#test-result img')?.naturalWidth > 0);
      assert.ok(await page.locator('#test-result details').count() > 0);
    }
    const originalReport = await readFile(resolve(repoRoot, run.directory, 'report/index.html'), 'utf8');
    const before = hash(originalReport);
    const offline = await browser.newPage();
    await offline.goto(service.url + await page.locator('#open-report').getAttribute('href'));
    await offline.locator('#source-lines tr').first().waitFor();
    assert.equal(await offline.locator('#source-select option').count(), 2);
    await offline.close();
    await page.locator('#open-history').click();
    await page.locator(`[data-history="${run.runId}"] button`).click();
    await page.locator('#coverage-panel').waitFor();
    assert.match(await page.locator('#source-version-label').textContent(), /运行快照/);
    await shot(page, app, 'history');
    if (app === 'keep') {
      await page.locator('#export-report').click();
      await page.waitForFunction(() => document.getElementById('open-report').getAttribute('href')?.includes('export='));
      const download = await fetch(service.url + await page.locator('#download-report').getAttribute('href'));
      assert.match(download.headers.get('content-disposition'), /attachment/);
      assert.ok((await download.text()).includes('report-data'));
    }
    assert.equal(hash(await readFile(resolve(repoRoot, run.directory, 'report/index.html'), 'utf8')), before);
    summary.runs.push({ app, runId: run.runId, status: run.status, passed: run.cases.filter(item => item.status === 'passed').length,
      failed: run.cases.filter(item => item.status === 'failed').length, sources: [backend, frontend], originalReportHash: before });
    await page.getByRole('button', { name: '切换应用' }).click();
    console.log(`验收通过：${app} · ${run.status}`);
  }
  await service.shutdown();
  service = await startWorkbench();
  await page.goto(service.url);
  for (const run of summary.runs) {
    await page.locator(`[data-app="${run.app}"]`).click();
    assert.equal((await (await fetch(`${service.url}/api/run?app=${run.app}`)).json()).run, null);
    await page.locator('#open-history').click();
    await page.locator(`[data-history="${run.runId}"] button`).click();
    await page.locator('#coverage-panel').waitFor();
    assert.match(await page.locator('#source-version-label').textContent(), /运行快照/);
    assert.equal(hash(await readFile(resolve(repoRoot, '.whitebox-demo/runs', run.runId, 'report/index.html'), 'utf8')), run.originalReportHash);
    summary.restartedHistory.push(run.app);
    await page.getByRole('button', { name: '切换应用' }).click();
  }
  assert.deepEqual(errors, []);
  assert.equal(summary.runs.length, 6);
  summary.status = 'completed';
} catch (error) { summary.status = 'failed'; summary.error = error.stack; throw error; }
finally {
  await browser.close(); await service.shutdown();
  await writeFile(resolve(root, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  await writeFile(resolve(root, 'index.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>工作台六应用验收</title><style>body{font:16px system-ui;max-width:1600px;margin:30px auto;padding:20px}td,th{padding:12px;border:1px solid #ccd}table{border-collapse:collapse}img{width:100%;border:1px solid #ccd}</style><h1>工作台六应用验收</h1><p>${escape(summary.status)}：选定真实用例、前后端覆盖、快照、离线报告和服务重启后的历史查看；不代表全部业务基线通过。</p><table><tr><th>应用</th><th>结果</th><th>运行 ID</th></tr>${summary.runs.map(run => `<tr><td>${escape(run.app)}</td><td>${run.passed} passed / ${run.failed} failed</td><td>${escape(run.runId)}</td></tr>`).join('')}</table>${summary.screenshots.map(item => `<h2>${escape(item.app)}</h2><img src="${escape(item.path)}">`).join('')}</html>`);
  console.log('Workbench acceptance evidence: ' + root);
}
