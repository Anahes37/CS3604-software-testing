// Six-application integration audit; --headed additionally opens real Chromium windows.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { applications, discover, walk, builtinApplicationIds } from '../lib/applications.mjs';
import { repoRoot } from '../lib/config.mjs';
import { startWorkbench } from '../workbench/server.mjs';

const headed = process.argv.includes('--headed');
const root = resolve(repoRoot, '.whitebox-demo/compatibility', `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
await mkdir(root, { recursive: true });
const output = { createdAt: new Date().toISOString(), headed, scope: 'Two baseline cases grouped as baseline/demo in headless batch, one headed case, frontend/backend coverage, manual UI, results/history/report, cleanup; not the full business suite.', applications: [] };
async function fingerprints() {
  const values = {};
  for (const application of builtinApplicationIds) {
    for (const part of ['backend', 'frontend', 'test', 'requirements']) {
      for (const path of await walk(resolve(repoRoot, 'applications', application, part))) {
        if (!/\.(?:[cm]?[jt]sx?|py|html|css|json|ya?ml|md)$/.test(path)) continue;
        values[relative(repoRoot, path)] = createHash('sha256').update(await readFile(path)).digest('hex');
      }
    }
  }
  return values;
}
const before = await fingerprints();
const { url, shutdown } = await startWorkbench();
const browser = await chromium.launch({ headless: true });
async function get(path) {
  const response = await fetch(url + path);
  assert.equal(response.status, 200, `${path}: ${await response.clone().text()}`);
  return response.json();
}
async function post(path, body) {
  const response = await fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(response.status, 202, `${path}: ${await response.clone().text()}`);
  return response.json();
}
async function wait(read, predicate, timeout = 150000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const value = await read(); if (predicate(value)) return value; await delay(100); }
  throw new Error('Timed out waiting for integration state');
}
try {
  for (const application of builtinApplicationIds) {
    const row = { application, checks: [], runs: [] };
    output.applications.push(row);
    let manual;
    try {
      console.log(`AUDIT ${application}: manual start and browser load`);
      const catalog = await discover(application);
      const sources = [applications[application].source,
        applications[application].adapter === 'typescript' ? 'frontend/src/main.tsx' : 'frontend/app.js'];
      if (application === 'keep') sources.unshift('backend/server.cjs');
      const selectedSources = [...new Set(sources)];
      const listed = await get(`/api/tests?app=${application}`);
      assert.ok(listed.files.flatMap(file => file.tests).length >= 2);
      await post('/api/manual/start', { application });
      manual = await wait(() => get('/api/manual').then(data => data.session), value => value.status !== 'starting');
      assert.equal(manual.status, 'ready', JSON.stringify(manual));
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.goto(manual.url);
        await page.waitForFunction(() => document.body.innerText.trim().length > 30);
        await page.screenshot({ path: resolve(root, `${application}-manual.png`), fullPage: true });
        assert.deepEqual(errors, []);
        row.manual = { url: manual.url, directory: manual.directory, title: await page.title() };
      } finally { await page.close(); }
      row.checks.push('manual UI');
      for (const mode of headed ? ['headless', 'headed'] : ['headless']) {
        console.log(`AUDIT ${application}: ${mode} evaluation with frontend/backend coverage`);
        const tests = catalog.tests.slice(0, mode === 'headed' ? 1 : 2).map((item, index) => ({ id: item.id, kind: index ? 'demo' : 'baseline' }));
        await post('/api/runs', { application, sources: selectedSources, tests, headed: mode === 'headed' });
        const run = await wait(() => get(`/api/run?app=${application}`).then(data => data.run), value => value && !value.busy);
        const manifest = JSON.parse(await readFile(resolve(repoRoot, run.directory, 'manifest.json'), 'utf8'));
        const record = { mode, id: manifest.id, status: run.status, sources: selectedSources, cases: [] };
        row.runs.push(record);
        assert.ok(['completed', 'completed-with-failures'].includes(run.status), JSON.stringify(run));
        assert.equal(manifest.browserMode, mode);
        for (const item of manifest.cases) {
          assert.ok(['passed', 'failed'].includes(item.status));
          assert.equal(item.coverage.status, 'collected');
          assert.deepEqual(item.coverage.missingSources, []);
          assert.equal(item.cleanup.backendStopped, true);
          assert.notEqual(item.backend.baseURL, manual.url);
          await assert.rejects(fetch(item.backend.baseURL));
          const coverage = JSON.parse(await readFile(resolve(repoRoot, run.directory, item.artifacts.coverage), 'utf8'));
          record.cases.push({ id: item.id, title: item.title, status: item.status,
            error: item.errors?.[0]?.message?.replace(/\u001b\[[0-9;]*m/g, ''),
            files: coverage.files.map(file => ({ path: file.sourcePath, lines: file.lines.length, hit: file.lines.filter(line => line.hits > 0).length, ranges: file.branches.length })) });
          for (const source of selectedSources) {
            const file = coverage.files.find(file => file.sourcePath === `applications/${application}/${source}`);
            assert.ok(file?.lines.length > 0, `No line data: ${source}`);
            assert.ok(file.lines.some(line => line.hits > 0), `No hits: ${source}`);
          }
        }
        const results = await get(`/api/results?app=${application}&id=${run.id}`);
        assert.equal(results.model.cases.length, tests.length);
        const archived = await get(`/api/history-results?app=${application}&run=${run.runId}`);
        assert.equal(archived.model.cases.length, tests.length);
        const report = await fetch(`${url}/api/report?app=${application}&run=${run.runId}`);
        assert.equal(report.status, 200);
        assert.match(await report.text(), /<!doctype html>/i);
        const groups = manifest.coverage.groups;
        assert.equal(groups.all.status, 'complete');
        if (mode === 'headless') {
          assert.equal(groups.baseline.status, 'complete');
          assert.equal(groups.demos.status, 'complete');
          const baseline = JSON.parse(await readFile(resolve(repoRoot, run.directory, groups.baseline.data), 'utf8'));
          const demo = JSON.parse(await readFile(resolve(repoRoot, run.directory, groups.demos.data), 'utf8'));
          record.newLines = demo.files.reduce((count, file) => {
            const old = new Map(baseline.files.find(item => item.sourcePath === file.sourcePath)?.lines.map(line => [line.line, line.hits]));
            return count + file.lines.filter(line => line.hits > 0 && !(old.get(line.line) > 0)).length;
          }, 0);
        }
        assert.equal((await get('/api/manual')).session.status, 'ready');
        assert.equal((await fetch(manual.url)).status, 200);
        row.checks.push(`${mode} execution / coverage / merge / history / report / cleanup`);
      }
      await post('/api/manual/stop', { id: manual.id });
      await assert.rejects(fetch(manual.url));
      row.checks.push('manual port released');
      row.compatible = true;
    } catch (error) {
      row.compatible = false; row.error = error.stack;
      console.error(`AUDIT ${application}: ${error.message}`);
      if (manual?.id) await post('/api/manual/stop', { id: manual.id }).catch(() => {});
    }
    await writeFile(resolve(root, 'summary.json'), JSON.stringify(output, null, 2));
  }
} finally {
  await browser.close(); await shutdown();
  output.sourcesAndTestsUnchanged = JSON.stringify(await fingerprints()) === JSON.stringify(before);
  output.finishedAt = new Date().toISOString();
  await writeFile(resolve(root, 'summary.json'), JSON.stringify(output, null, 2));
}
console.log(`AUDIT SUMMARY: ${relative(repoRoot, root)}/summary.json`);
console.log(output.applications.map(row => `${row.application}: ${row.compatible ? 'COMPATIBLE' : row.error}`).join('\n'));
if (!output.sourcesAndTestsUnchanged || output.applications.some(row => !row.compatible)) process.exitCode = 1;
