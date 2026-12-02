import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { repoRoot } from '../lib/config.mjs';

/** Test-only recorded-artifact fixture. Never used by production report generation. */
export async function createReportFixture() {
  const root = resolve(repoRoot, '.whitebox-demo/report-tests', randomUUID());
  const focus = 'fixture/backend/src/sample.ts';
  const requirements = 'fixture/requirements/requirements.yaml';
  const content = [
    '// Presentation test fixture, not collected application coverage.',
    'const allViewed = [];', 'const recentlyViewed = allViewed.slice(0, 10);',
    'const favorites = [];', 'const favoriteKeys = new Set();',
    'const recentWithoutFavoriteDuplicates = recentlyViewed.filter(item => !favoriteKeys.has(item.id));',
    '// Not a statistical line.', 'function deleteShelf() {', '  return true; }',
    'const literal = "</script><script>window.__PWNED__=1</script><img src=x onerror=window.__PWNED__=2>";',
  ].join('\n');
  const hash = createHash('sha256').update(content).digest('hex');
  const manifest = {
    schemaVersion: 1, id: 'fixture-report', status: 'completed-with-failures', createdAt: '2026-12-02T00:00:00Z', sourceHash: hash, toolVersion: 'test',
    configuration: { project: { source: focus, requirements, baseline: 'fixture/test/baseline' } },
    sources: [], cases: [], coverage: { groups: {} },
  };
  const put = async (path, value) => {
    await mkdir(dirname(resolve(root, path)), { recursive: true });
    await writeFile(resolve(root, path), typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  };
  const snapshot = async (path, text) => {
    const file = 'snapshots/' + path;
    await put(file, text);
    manifest.sources.push({ path, snapshot: file, sha256: createHash('sha256').update(text).digest('hex') });
  };
  await snapshot(focus, content);
  await snapshot(requirements, 'id: ROOT\nchildren:\n- id: REQ-7.1\n  description: My Recently Viewed contains at most ten records.');
  await snapshot('fixture/test/baseline/helpers.ts', '// Fixture helper snapshot');
  function coverage(id, deleted = false, anonymous = false) {
    return { schemaVersion: 1, id, files: [{ sourcePath: focus, sourceHash: hash,
      lines: [2, 3, 4, 5, 6, 8, 9, 10].map((line) => ({ line, hits: anonymous ? 0 : line < 8 || deleted && line < 10 ? 1 : 0 })),
      branches: [{ id: 'a', line: 6, hits: anonymous ? 0 : 1 }, { id: 'b', line: 6, hits: 0 }] }] };
  }
  for (const [id, kind, title, anonymous] of [
    ['old', 'baseline', 'Fixture old scenario', false], ['retention', 'demo', 'Fixture retention', false],
    ['deletion', 'demo', 'Fixture deletion', true], ['anonymous', 'demo', 'Fixture anonymous', true],
  ]) {
    const file = id + '.spec.ts';
    const path = kind === 'baseline' ? `fixture/test/baseline/${file}` : `tools/whitebox-demo/tests/${file}`;
    await snapshot(path, `test("${title}", async () => {});`);
    const data = coverage(id, id === 'deletion', id === 'anonymous');
    const status = id === 'retention' ? 'failed' : 'passed';
    const artifacts = { coverage: `cases/${id}/coverage.json`, execution: `cases/${id}/execution.json` };
    await put(artifacts.coverage, data);
    const errors = status === 'failed' ? [{ message: 'Expected: 1\nReceived: 0', location: { file: path, line: 1 } }] : [];
    await put(artifacts.execution, [{ title, status, duration: 10, errors, steps: [] }]);
    manifest.cases.push({ id, kind, title, file, status, errors, coverage: { status: 'collected' }, artifacts });
  }
  for (const group of ['baseline', 'all', 'demos']) {
    const path = `coverage/${group}.json`;
    await put(path, coverage(group, group !== 'baseline'));
    manifest.coverage.groups[group] = { status: 'complete', included: group === 'baseline' ? ['old'] : group === 'all' ? manifest.cases.map((item) => item.id) : ['retention', 'deletion', 'anonymous'], excluded: [], data: path };
  }
  await put('manifest.json', manifest);
  return { root, manifest, focus, content, put };
}
