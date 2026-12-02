import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { startWorkbench } from './server.mjs';
import { createWorkspace, selectApplication } from './state.mjs';
import { readFile } from 'node:fs/promises';
import { appDefinition, discover } from '../lib/applications.mjs';
import { resolve } from 'node:path';

test('test catalog uses CLI discovery for all apps and confines source reads', async () => {
  const { server, url } = await startWorkbench();
  try {
    const { applications } = await (await fetch(`${url}/api/applications`)).json();
    for (const app of applications.filter(app => !app.custom)) {
      const { files, application } = await (await fetch(`${url}/api/tests?app=${app.id}`)).json();
      assert.equal(application, app.id);
      assert.deepEqual(files.flatMap(file => file.tests), (await discover(app.id)).tests);
      assert.ok(files.length > 0);
      const path = files[0].path;
      const before = await readFile(resolve(appDefinition(app.id).root, path), 'utf8');
      const response = await fetch(`${url}/api/test-source?app=${app.id}&path=${encodeURIComponent(path)}`);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).content, before);
      assert.equal(await readFile(resolve(appDefinition(app.id).root, path), 'utf8'), before);
    }
    for (const path of ['../ctrip/test/baseline/REQ-1.1.spec.ts', 'backend/server.cjs', 'test/baseline/helpers.ts', 'test/missing.spec.ts']) {
      assert.equal((await fetch(`${url}/api/test-source?app=keep&path=${encodeURIComponent(path)}`)).status, 404);
    }
    assert.equal((await fetch(`${url}/api/tests?app=invalid`)).status, 400);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('browser imports, deduplicates, groups, selects and removes tests without running them', async () => {
  const { server, url } = await startWorkbench();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.locator('[data-app="keep"]').click();
    assert.equal(await page.locator('#test-list li').count(), 0);
    await page.locator('#open-import').click();
    await page.locator('#import-files input').first().waitFor();
    // Import both cases in a real file, assigned to the new-test group.
    await page.locator('input[value="test/baseline/REQ-1.1.spec.ts"]').check();
    await page.locator('#import-kind').selectOption('demo');
    await page.locator('#confirm-import').click();
    assert.equal(await page.locator('#test-list li').count(), 2);
    assert.deepEqual(await page.locator('#test-list select').evaluateAll(nodes => nodes.map(node => node.value)), ['demo', 'demo']);
    await page.locator('#test-list input').first().check();
    assert.equal(await page.locator('#selected-test-count').textContent(), '已选 1 个');
    await page.locator('#test-list select').first().selectOption('baseline');
    await page.locator('#test-list button').filter({ hasText: '查看源码' }).first().click();
    await page.waitForFunction(() => document.getElementById('active-file').textContent === 'test/baseline/REQ-1.1.spec.ts');
    assert.match(await page.locator('#code-lines').textContent(), /Open the workspace/);
    await page.locator('#open-import').click();
    await page.locator('input[value="test/baseline/REQ-1.1.spec.ts"]').check();
    await page.locator('#confirm-import').click();
    assert.match(await page.locator('#test-message').textContent(), /跳过 2 个重复/);
    assert.equal(await page.locator('#test-list li').count(), 2);
    assert.equal(await page.locator('#test-list select').first().inputValue(), 'baseline');
    assert.equal(await page.locator('#test-list input').first().isChecked(), true);
    await page.locator('#select-all-tests').check();
    assert.equal(await page.locator('#selected-test-count').textContent(), '已选 2 个');
    await page.locator('#test-list input').first().uncheck();
    assert.equal(await page.locator('#select-all-tests').evaluate(node => node.indeterminate), true);
    await page.locator('#remove-selected').click();
    assert.equal(await page.locator('#test-list li').count(), 1);
    assert.equal(await page.locator('#selected-test-count').textContent(), '已选 0 个');
    await page.locator('#test-list button').filter({ hasText: /^移除$/ }).click();
    assert.equal(await page.locator('#test-list li').count(), 0);
    assert.equal(await page.locator('#tests-empty').isVisible(), true);
    assert.equal(await page.locator('#run-status').textContent(), '未运行');
    // Explain unsupported files and recover a failed catalog request.
    const data = await (await fetch(`${url}/api/tests?app=keep`)).json();
    await page.route('**/api/tests?app=keep', route => route.fulfill({ json: { ...data, files: [...data.files,
      { path: 'test/dynamic.spec.ts', tests: [], error: '未发现固定标题的 test 用例；动态或参数化标题暂不支持。' }] } }));
    await page.locator('#open-import').click();
    const invalid = page.locator('input[value="test/dynamic.spec.ts"]');
    await invalid.waitFor();
    assert.equal(await invalid.isDisabled(), true);
    assert.match(await page.locator('.invalid-file').textContent(), /动态或参数化标题暂不支持/);
    await page.locator('#close-import').click();
    await page.unroute('**/api/tests?app=keep');
    await page.route('**/api/tests?app=keep', route => route.fulfill({ status: 503, body: '目录暂不可用' }));
    await page.locator('#open-import').click();
    await page.locator('#retry-tests').waitFor();
    assert.match(await page.locator('#import-status').textContent(), /目录暂不可用/);
    await page.unroute('**/api/tests?app=keep');
    await page.locator('#retry-tests').click();
    await page.locator('input[value="test/baseline/REQ-1.1.spec.ts"]').check();
    await page.locator('input[value="test/baseline/REQ-2.1.spec.ts"]').check();
    await page.locator('#confirm-import').click();
    assert.ok(await page.locator('#test-list li').count() > 2);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole('button', { name: '切换应用' }).click();
    await page.locator('[data-app="ctrip"]').click();
    assert.equal(await page.locator('#test-list li').count(), 0);
    assert.equal(await page.locator('#file-tabs button').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('source API reads both sides of every app and rejects paths outside the source catalog', async () => {
  const { server, url } = await startWorkbench();
  try {
    const { applications } = await (await fetch(`${url}/api/applications`)).json();
    for (const app of applications.filter(app => !app.custom)) {
      const { sources } = await (await fetch(`${url}/api/sources?app=${app.id}`)).json();
      assert.ok(sources.length > 0);
      assert.ok(sources.every(path => !/(node_modules|dist|__pycache__|\.data)\//.test(path)));
      for (const side of ['backend/', 'frontend/']) {
        const path = sources.find(path => path.startsWith(side) && /\.(ts|js|py|cjs)$/.test(path));
        assert.ok(path, `${app.id} ${side}`);
        const response = await fetch(`${url}/api/source?app=${app.id}&path=${encodeURIComponent(path)}`);
        assert.equal(response.status, 200);
        const data = await response.json();
        assert.equal(data.application, app.id);
        assert.equal(data.path, path);
        assert.equal(data.content, await readFile(resolve(appDefinition(app.id).root, path), 'utf8'));
      }
    }
    for (const path of ['../ctrip/backend/app.py', 'backend/../../ctrip/backend/app.py', 'test/baseline/helpers.ts', 'backend/app.db', 'C:/Windows/win.ini']) {
      assert.equal((await fetch(`${url}/api/source?app=keep&path=${encodeURIComponent(path)}`)).status, 404);
    }
    assert.equal((await fetch(`${url}/api/sources?app=invalid`)).status, 400);
    assert.equal((await fetch(`${url}/api/source?app=keep`)).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

async function clickSource(page, path) {
  const parts = path.split('/');
  let prefix = '';
  for (const part of parts.slice(0, -1)) {
    prefix += part;
    const folder = page.locator(`[data-directory="${prefix}"]`);
    if (!(await folder.evaluate(node => node.open))) await folder.locator(':scope > summary').click();
    prefix += '/';
  }
  await page.locator(`[data-source="${path}"]`).click();
  await page.waitForFunction(path => document.getElementById('active-file').textContent === path, path);
}

test('browser browses six apps, switches files, locates lines and discards stale source responses', async () => {
  const { server, url } = await startWorkbench();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    const { applications } = await (await fetch(`${url}/api/applications`)).json();
    for (const app of applications.filter(app => !app.custom)) {
      await page.locator(`[data-app="${app.id}"]`).click();
      await page.locator('[data-source]').first().waitFor({ state: 'attached' });
      const { sources } = await (await fetch(`${url}/api/sources?app=${app.id}`)).json();
      const paths = ['backend/', 'frontend/'].map(side => sources.find(path => path.startsWith(side) && /\.(ts|js|py|cjs)$/.test(path)));
      for (const path of paths) {
        await clickSource(page, path);
        const text = await readFile(resolve(appDefinition(app.id).root, path), 'utf8');
        const lines = text.split(/\r?\n/);
        assert.equal(await page.locator('#code-lines tr').count(), lines.length);
        assert.equal(await page.locator('#code-lines .code-text').first().textContent(), lines[0] || ' ');
        await page.locator('#line-number').fill(String(lines.length));
        await page.getByRole('button', { name: '定位', exact: true }).click();
        assert.equal(await page.locator('.located').getAttribute('data-line'), String(lines.length));
        assert.ok(await page.locator('#code-scroll').evaluate(node => node.scrollHeight <= node.clientHeight || node.scrollTop > 0));
      }
      await page.locator('#file-tabs button').first().click();
      assert.equal(await page.locator('#active-file').textContent(), paths[0]);
      assert.equal(await page.locator('.located').count(), 0);
      assert.equal(await page.locator('#test-count').textContent(), '0 个用例');
      await page.getByRole('button', { name: '切换应用' }).click();
      assert.equal(await page.locator('#code-lines tr').count(), 0);
      assert.equal(await page.locator('#file-tabs button').count(), 0);
    }
    // A delayed file response from the previous workspace must not enter the new one.
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    let received;
    const requested = new Promise(resolve => { received = resolve; });
    await page.route('**/api/source?app=keep&**', async route => {
      received();
      await delayed;
      await route.fulfill({ json: { application: 'keep', path: 'frontend/app.js', content: 'STALE CONTENT' } });
    });
    await page.locator('[data-app="keep"]').click();
    await page.locator('[data-source="frontend/app.js"]').click();
    await requested;
    await page.getByRole('button', { name: '切换应用' }).click();
    await page.locator('[data-app="ctrip"]').click();
    release();
    await clickSource(page, 'backend/app.py');
    assert.doesNotMatch(await page.locator('#code-lines').textContent(), /STALE CONTENT/);
    // Long lines stay inside the code scroller; source text cannot become markup.
    const longLine = '<script>window.__SOURCE_EXECUTED__=true</script> 中文 ' + '很长的源码'.repeat(300);
    await page.route('**/api/source?app=ctrip&path=frontend%2Fapp.js', route => route.fulfill({
      json: { application: 'ctrip', path: 'frontend/app.js', content: longLine + '\n第二行' },
    }));
    await clickSource(page, 'frontend/app.js');
    assert.equal(await page.locator('.code-text').first().textContent(), longLine);
    assert.equal(await page.evaluate(() => window.__SOURCE_EXECUTED__), undefined);
    assert.ok(await page.locator('#code-scroll').evaluate(node => node.scrollWidth > node.clientWidth));
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('workbench serves the six-app catalog and only its own assets', async () => {
  const { server, url } = await startWorkbench();
  try {
    const response = await fetch(`${url}/api/applications`);
    assert.equal(response.status, 200);
    const { applications } = await response.json();
    assert.ok(applications.length >= 6);
    assert.equal(new Set(applications.map(app => app.id)).size, applications.length);
    for (const path of ['/', '/client.mjs', '/state.mjs', '/style.css']) {
      assert.equal((await fetch(url + path)).status, 200);
    }
    assert.equal((await fetch(`${url}/api/applications`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${url}/package.json`)).status, 404);
    assert.equal((await fetch(`${url}/applications/keep/backend/server.cjs`)).status, 404);
    const old = selectApplication(applications, 'keep');
    old.openFiles.push('frontend/app.js');
    old.activeFile = 'frontend/app.js';
    old.tests.push({ id: 'old-test' });
    old.selectedTestIds.push('old-test');
    old.run = { status: 'completed', id: 'old-run' };
    old.coverage = { files: [] };
    const next = selectApplication(applications, 'ctrip');
    assert.deepEqual(next, createWorkspace(applications.find(app => app.id === 'ctrip')));
    assert.deepEqual(selectApplication(applications, 'keep').tests, []);
    assert.throws(() => selectApplication(applications, '../keep'), /有效/);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('browser selects every application, resets the workspace and recovers catalog loading', async () => {
  const { server, url } = await startWorkbench();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.locator('.application-card').first().waitFor();
    assert.ok(await page.locator('.application-card').count() >= 6);
    const ids = await page.locator('.application-card').evaluateAll(cards => cards.map(card => card.dataset.app));
    for (const id of ids) {
      await page.locator(`[data-app="${id}"]`).click();
      assert.equal(await page.locator('#workspace').isVisible(), true);
      assert.equal(await page.locator('#application-root').textContent(), `applications/${id}`);
      assert.equal(await page.locator('#test-count').textContent(), '0 个用例');
      assert.equal(await page.locator('#test-list > *').count(), 0);
      assert.equal(await page.locator('#active-file').textContent(), '未打开文件');
      assert.equal(await page.locator('#run-status').textContent(), '未运行');
      await page.getByRole('button', { name: '切换应用' }).click();
      assert.equal(await page.locator('#workspace').isVisible(), false);
    }
    await page.route('**/api/applications', route => route.fulfill({ status: 503, body: 'unavailable' }));
    await page.reload();
    await page.locator('#retry').waitFor();
    assert.match(await page.locator('#catalog-status').textContent(), /应用加载失败/);
    await page.unroute('**/api/applications');
    await page.getByRole('button', { name: '重新加载' }).click();
    await page.locator('.application-card').first().waitFor();
    assert.equal(await page.locator('.application-card').count(), 6);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.locator('[data-app="keep"]').click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
