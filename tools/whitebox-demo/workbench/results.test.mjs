import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { createReportFixture } from '../report/fixture.mjs';
import { loadWorkbenchResults } from './results-model.mjs';
import { startWorkbench } from './server.mjs';
import { repoRoot } from '../lib/config.mjs';

// Recorded presentation data only. No application source or baseline tests are edited.
async function fixture() {
  const f = await createReportFixture();
  const originalFocus = f.focus;
  const focus = 'applications/keep/frontend/app.js';
  const remap = path => path === originalFocus ? focus : path.startsWith('fixture/') ? 'applications/keep/' + path.slice(8) : 'applications/keep/test/whitebox/' + path.split('/').at(-1);
  f.manifest.configuration.project.source = focus;
  f.manifest.configuration.project.application = 'applications/keep';
  f.manifest.configuration.project.selectedSources = [focus];
  f.manifest.configuration.project.requirements = remap(f.manifest.configuration.project.requirements);
  f.manifest.configuration.project.baseline = 'applications/keep/test/baseline';
  for (const source of f.manifest.sources) source.path = remap(source.path);
  for (const item of f.manifest.cases) {
    item.sourcePath = item.kind === 'baseline' ? `applications/keep/test/baseline/${item.file}` : `applications/keep/test/whitebox/${item.file}`;
    const coverage = JSON.parse(await readFile(resolve(f.root, item.artifacts.coverage), 'utf8'));
    coverage.files[0].sourcePath = focus;
    await f.put(item.artifacts.coverage, coverage);
    for (const error of item.errors) error.location.file = remap(error.location.file);
    await f.put(item.artifacts.execution, [{ title: item.title, status: item.status, duration: 10, errors: item.errors,
      steps: [{ title: 'Fixture assertion step', duration: 2, location: { file: item.sourcePath, line: 1 }, steps: [] }] }]);
  }
  for (const group of Object.values(f.manifest.coverage.groups)) {
    const coverage = JSON.parse(await readFile(resolve(f.root, group.data), 'utf8'));
    coverage.files[0].sourcePath = focus;
    await f.put(group.data, coverage);
  }
  await f.put('manifest.json', f.manifest);
  const result = { ...await loadWorkbenchResults(f.root, 'keep'), jobId: 'fixture-job' };
  const run = { id: 'fixture-job', runId: f.manifest.id, application: 'keep', status: f.manifest.status, busy: false,
    sources: ['frontend/app.js'], cases: result.model.cases.map(item => ({ ...item, file: item.testSource.path.replace('applications/keep/', '') })) };
  return { ...f, focus, result, run };
}

test('workbench results validate recorded evidence and detect changed source without modifying it', async () => {
  const f = await fixture();
  assert.equal(f.result.sourceVersions[f.focus], 'changed');
  assert.equal(f.result.model.sources[f.focus].content, f.content);
  const live = await readFile(resolve(repoRoot, 'applications/keep/frontend/app.js'), 'utf8');
  assert.notEqual(live, f.content);
  await f.put(f.manifest.cases[0].artifacts.coverage, { schemaVersion: 1, id: 'old', files: [{ sourcePath: f.focus, sourceHash: 'wrong', lines: [], branches: [] }] });
  const partial = await loadWorkbenchResults(f.root, 'keep');
  assert.equal(partial.model.cases[0].coverage, null);
  assert.match(partial.model.issues[0].message, /snapshot mismatch/);
  await assert.rejects(loadWorkbenchResults(f.root, 'ctrip'), /不属于当前应用/);
  await f.put(f.manifest.sources[0].snapshot, 'changed recorded snapshot');
  await assert.rejects(loadWorkbenchResults(f.root, 'keep'), /hash mismatch/);
  assert.equal(await readFile(resolve(repoRoot, 'applications/keep/frontend/app.js'), 'utf8'), live);
});

test('browser shows coverage modes, version protection, navigation, partial data and result links', async () => {
  const f = await fixture();
  const { url, shutdown } = await startWorkbench();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/run?app=keep', route => route.fulfill({ json: { run: f.run, activeApplication: null } }));
    await page.route('**/api/results?app=keep&id=fixture-job', route => route.fulfill({ json: f.result }));
    await page.goto(url);
    await page.locator('[data-app="keep"]').click();
    await page.locator('#coverage-panel').waitFor();
    await page.waitForFunction(() => document.getElementById('active-file').textContent === 'frontend/app.js');
    assert.match(await page.locator('#coverage-warning').textContent(), /已停用覆盖/);
    assert.equal(await page.locator('[data-coverage=unknown]').count(), await page.locator('#code-lines tr').count());
    await page.locator('#source-version').selectOption('snapshot');
    assert.equal(await page.locator('#code-lines tr').count(), 10);
    assert.equal(await page.locator('[data-coverage=covered]').count(), 7);
    assert.match(await page.locator('.coverage-ranges').allTextContents().then(items => items.join('')), /范围未全命中/);
    assert.equal(await page.evaluate(() => window.__PWNED__), undefined);
    assert.match(await page.locator('#test-result').textContent(), /Expected: 1/);
    await page.getByRole('button', { name: '查看本次需求快照', exact: true }).click();
    assert.equal(await page.locator('#active-file').textContent(), 'requirements/requirements.yaml');
    assert.match(await page.locator('#source-version-label').textContent(), /运行快照/);
    assert.match(await page.locator('#code-lines').textContent(), /id: ROOT/);
    assert.equal(await page.locator('.located').getAttribute('data-line'), '1');
    assert.equal(await page.locator('#refresh-source').isDisabled(), true);
    assert.ok(await page.locator('.syntax-property').count() > 0);
    await page.getByRole('button', { name: '关闭 requirements/requirements.yaml', exact: true }).click();
    assert.equal(await page.locator('#active-file').textContent(), 'frontend/app.js');
    assert.ok(await page.locator('.syntax-keyword').count() > 0);
    for (const [width, height] of [[1440, 900], [1280, 720], [1024, 768], [1280, 600], [390, 844]]) {
      await page.setViewportSize({ width, height });
      const ratio = await page.locator('#code-scroll').evaluate(element => element.getBoundingClientRect().height / innerHeight);
      assert.ok(ratio >= 0.8, `${width}x${height}: code surface ${(ratio * 100).toFixed(1)}%`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#result-case').selectOption('deletion');
    assert.doesNotMatch(await page.locator('#test-result').textContent(), /Expected: 1/);
    await page.locator('#coverage-mode').selectOption('compare');
    assert.equal(await page.locator('[data-coverage=new]').count(), 2);
    assert.match(await page.locator('#coverage-summary').textContent(), /新增 2 行/);
    await page.locator('#next-added').click();
    assert.equal(await page.locator('.located').getAttribute('data-line'), '8');
    await page.locator('#next-added').click();
    assert.equal(await page.locator('.located').getAttribute('data-line'), '9');
    await page.locator('#next-added').click();
    assert.equal(await page.locator('.located').getAttribute('data-line'), '8');
    const beforeClick = await page.locator('#code-scroll').evaluate(element => element.scrollTop);
    await page.locator('[data-line="9"] .code-text').click();
    assert.equal(await page.locator('.located').getAttribute('data-line'), '9');
    assert.equal(await page.locator('#line-number').inputValue(), '9');
    assert.equal(await page.locator('#code-scroll').evaluate(element => element.scrollTop), beforeClick);
    await page.locator('#next-added').click();
    assert.equal(await page.locator('.located').getAttribute('data-line'), '8');
    await page.locator('[data-line="9"] .line-number').click();
    await page.locator('#coverage-mode').selectOption('baseline');
    assert.equal(await page.locator('.located').getAttribute('data-line'), '9');
    await page.locator('#next-uncovered').click();
    assert.equal(await page.locator('.located').getAttribute('data-line'), '10');
    await page.locator('#coverage-mode').selectOption('baseline');
    assert.equal(await page.locator('[data-coverage=uncovered]').count(), 3);
    await page.locator('#coverage-mode').selectOption('case');
    await page.locator('#result-case').selectOption('anonymous');
    assert.equal(await page.locator('[data-coverage=uncovered]').count(), 8);
    await page.locator('#result-case').selectOption('deletion');
    await page.locator('#test-result').getByRole('button', { name: '查看本次测试快照' }).click();
    assert.equal(await page.locator('#active-file').textContent(), 'test/whitebox/deletion.spec.ts');
    assert.match(await page.locator('#source-version-label').textContent(), /运行快照/);
    assert.equal(await page.locator('.located').getAttribute('data-line'), '1');
    assert.match(await page.locator('#coverage-message').textContent(), /不在本次覆盖采集范围/);
    await page.getByRole('button', { name: '关闭 test/whitebox/deletion.spec.ts', exact: true }).click();
    assert.equal(await page.locator('#active-file').textContent(), 'frontend/app.js');
    f.result.model.groups.baseline.status = 'partial';
    await page.locator('#reload-results').click();
    await page.waitForFunction(() => document.querySelector('#coverage-mode [value=compare]').disabled);
    await page.locator('#coverage-mode').selectOption('baseline');
    assert.equal(await page.locator('[data-coverage=unknown]').count(), 3);
    assert.equal(await page.locator('[data-coverage=covered]').count(), 5);
    assert.match(await page.locator('#coverage-warning').textContent(), /合并覆盖不完整/);
    await page.locator('#source-version').selectOption('current');
    await page.waitForFunction(() => document.getElementById('source-version-label').textContent.includes('当前源码'));
    assert.equal(await page.locator('[data-coverage=covered]').count(), 0);
    assert.match(await page.locator('#coverage-message').textContent(), /源码版本无法对应/);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.unroute('**/api/results?app=keep&id=fixture-job');
    await page.route('**/api/results?app=keep&id=fixture-job', route => route.fulfill({ status: 422, body: '结果校验失败：snapshot hash mismatch' }));
    await page.locator('#reload-results').click();
    await page.locator('#retry-results').waitFor();
    assert.equal(await page.locator('[data-coverage]').count(), 0);
    assert.equal(await page.locator('#test-result').textContent(), '');
    assert.match(await page.locator('#results-status').textContent(), /结果校验失败/);
    await page.unroute('**/api/results?app=keep&id=fixture-job');
    await page.route('**/api/results?app=keep&id=fixture-job', route => route.fulfill({ json: f.result }));
    await page.locator('#retry-results').click();
    await page.locator('#coverage-panel').waitFor();
    delete f.result.model.sources[f.result.model.requirements];
    await page.locator('#reload-results').click();
    await page.getByRole('button', { name: '需求快照不可用', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '需求快照不可用', exact: true }).isDisabled(), true);
    assert.match(await page.locator('#test-result').textContent(), /不会读取当前需求代替/);
    while (await page.locator('.close-tab').count()) await page.locator('.close-tab').first().click();
    assert.equal(await page.locator('#active-file').textContent(), '未打开文件');
    assert.equal(await page.locator('#code-scroll').isVisible(), false);
    await page.locator('[data-source="frontend/app.js"]').click();
    assert.ok(await page.locator('.syntax-keyword').count() > 0);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await shutdown(); }
});
