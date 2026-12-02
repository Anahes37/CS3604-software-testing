import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, cp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { chromium } from '@playwright/test';
import { createReportFixture } from '../report/fixture.mjs';
import { repoRoot } from '../lib/config.mjs';
import { createHistoryStore } from './history.mjs';
import { startWorkbench } from './server.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

async function fixture() {
  const f = await createReportFixture();
  const remap = path => path === f.focus ? 'applications/bookstack/backend/src/slices/bookstack.ts' : path.replace(/^fixture\//, 'applications/bookstack/');
  const project = f.manifest.configuration.project;
  project.source = remap(project.source);
  project.requirements = remap(project.requirements);
  project.baseline = remap(project.baseline);
  project.application = 'applications/bookstack';
  for (const source of f.manifest.sources) source.path = remap(source.path);
  for (const item of f.manifest.cases) {
    const coverage = JSON.parse(await readFile(resolve(f.root, item.artifacts.coverage), 'utf8'));
    coverage.files[0].sourcePath = project.source;
    await f.put(item.artifacts.coverage, coverage);
    for (const error of item.errors) error.location.file = remap(error.location.file);
  }
  for (const group of Object.values(f.manifest.coverage.groups)) {
    const coverage = JSON.parse(await readFile(resolve(f.root, group.data), 'utf8'));
    coverage.files[0].sourcePath = project.source;
    await f.put(group.data, coverage);
  }
  await f.put('manifest.json', f.manifest);
  const base = resolve(repoRoot, '.whitebox-demo/history-tests', randomUUID());
  const runsRoot = resolve(base, 'runs'), exportsRoot = resolve(base, 'exports');
  await mkdir(runsRoot, { recursive: true });
  const run = resolve(runsRoot, f.manifest.id);
  await cp(f.root, run, { recursive: true, errorOnExist: true });
  await mkdir(resolve(run, 'report'), { recursive: true });
  const archived = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>历史报告</title><body>历史原报告保留</body></html>';
  await writeFile(resolve(run, 'report/index.html'), archived);
  await mkdir(resolve(runsRoot, 'bad-record'));
  await writeFile(resolve(runsRoot, 'bad-record/manifest.json'), '{');
  return { ...f, run, archived, historyOptions: { runsRoot, exportsRoot } };
}

test('history confines reads, preserves archives and exports new self-contained reports', async () => {
  const f = await fixture();
  const history = createHistoryStore(f.historyOptions);
  const list = await history.list('bookstack');
  assert.equal(list.runs.length, 1);
  assert.equal(list.issues.length, 1);
  assert.equal(list.runs[0].hasReport, true);
  assert.equal(list.runs[0].historical, true);
  const original = await readFile(resolve(f.run, 'manifest.json'), 'utf8');
  const result = await history.results('bookstack', f.manifest.id);
  assert.equal(result.historical, true);
  assert.ok(Object.keys(result.model.sources).some(path => path.startsWith('tools/whitebox-demo/tests/')));
  await assert.rejects(history.results('keep', f.manifest.id), error => error.status === 404);
  await assert.rejects(history.results('bookstack', '../fixture-report'), error => error.status === 400);
  assert.equal(await history.report('bookstack', f.manifest.id), f.archived);
  const first = await history.exportReport('bookstack', f.manifest.id);
  const second = await history.exportReport('bookstack', f.manifest.id);
  assert.notEqual(first.exported, second.exported);
  assert.match(await history.report('bookstack', f.manifest.id, first.exported), /report-data/);
  assert.equal(await readFile(resolve(f.run, 'report/index.html'), 'utf8'), f.archived);
  assert.equal(await readFile(resolve(f.run, 'manifest.json'), 'utf8'), original);
  const busy = createHistoryStore({ ...f.historyOptions, isActive: () => true });
  await assert.rejects(busy.results('bookstack', f.manifest.id), error => error.status === 409);
  f.manifest.status = 'running';
  await writeFile(resolve(f.run, 'manifest.json'), JSON.stringify(f.manifest));
  assert.equal((await history.list('bookstack')).runs[0].status, 'unfinished');
  const empty = createHistoryStore({ runsRoot: resolve(f.historyOptions.runsRoot, 'missing') });
  assert.deepEqual(await empty.list('keep'), { runs: [], issues: [] });
});

test('browser reads legacy snapshots after restart and opens or downloads independent reports', async () => {
  const f = await fixture();
  const first = await startWorkbench({ historyOptions: f.historyOptions });
  await first.shutdown();
  const { url, shutdown } = await startWorkbench({ historyOptions: f.historyOptions });
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.locator('[data-app="bookstack"]').click();
    await page.locator('#open-history').click();
    await page.locator(`[data-history="${f.manifest.id}"] button`).click();
    await page.locator('#coverage-panel').waitFor();
    assert.equal(await page.locator('#test-list li').count(), 0);
    assert.match(await page.locator('#source-version-label').textContent(), /运行快照/);
    assert.equal(await page.locator('#code-lines tr').count(), 10);
    assert.equal(await page.locator('#source-tree input').count(), 0);
    await page.getByRole('button', { name: '查看本次需求快照', exact: true }).click();
    assert.equal(await page.locator('#active-file').textContent(), 'requirements/requirements.yaml');
    assert.match(await page.locator('#code-lines').textContent(), /id: ROOT/);
    assert.match(await page.locator('#source-version-label').textContent(), /运行快照/);
    await page.locator('[data-file="backend/src/slices/bookstack.ts"]').click();
    await page.locator('#result-case').selectOption('deletion');
    await page.locator('#coverage-mode').selectOption('compare');
    assert.equal(await page.locator('[data-coverage=new]').count(), 2);
    await page.screenshot({ path: resolve(tmpdir(), 'whitebox-phase6-history.png'), fullPage: true });
    await page.locator('#test-result').getByRole('button', { name: '查看本次测试快照' }).click();
    assert.equal(await page.locator('#active-file').textContent(), 'tools/whitebox-demo/tests/deletion.spec.ts');
    assert.equal(await page.locator('#source-version option[value=current]').evaluate(option => option.disabled), true);
    await page.locator('#export-report').click();
    await page.waitForFunction(() => document.getElementById('open-report').getAttribute('href')?.includes('export='));
    const href = await page.locator('#open-report').getAttribute('href');
    const download = await fetch(url + href + '&download=1');
    assert.match(download.headers.get('content-disposition'), /attachment/);
    const offline = await browser.newPage();
    await offline.goto(url + href);
    await offline.locator('#source-lines tr').first().waitFor();
    assert.equal(await offline.locator('#source-select option').count(), 1);
    assert.equal(await readFile(resolve(f.run, 'report/index.html'), 'utf8'), f.archived);
    await page.locator('#return-current').click();
    assert.equal(await page.locator('#history-banner').isVisible(), false);
    assert.equal(await page.locator('#coverage-panel').isVisible(), false);
    assert.deepEqual(errors, []);
    assert.equal((await fetch(`${url}/api/history-results?app=keep&run=${f.manifest.id}`)).status, 404);
    assert.equal((await fetch(`${url}/api/report?app=bookstack&run=../fixture-report`)).status, 400);
  } finally { await browser?.close(); await shutdown(); }
});

test('CLI report reconstruction leaves the archived report and manifest untouched', async () => {
  const f = await fixture();
  const id = 'history-cli-' + randomUUID();
  const root = resolve(repoRoot, '.whitebox-demo/runs', id);
  await cp(f.run, root, { recursive: true, errorOnExist: true });
  f.manifest.id = id;
  const manifest = JSON.stringify(f.manifest);
  await writeFile(resolve(root, 'manifest.json'), manifest);
  const { stdout } = await promisify(execFile)(process.execPath, [resolve(repoRoot, 'tools/whitebox-demo/cli.mjs'), 'report', '--run', id], { cwd: repoRoot, windowsHide: true });
  assert.match(stdout, /Unified report:/);
  assert.match(stdout.replaceAll('\\', '/'), new RegExp(`exports/${id}/`));
  assert.equal(await readFile(resolve(root, 'report/index.html'), 'utf8'), f.archived);
  assert.equal(await readFile(resolve(root, 'manifest.json'), 'utf8'), manifest);
});
