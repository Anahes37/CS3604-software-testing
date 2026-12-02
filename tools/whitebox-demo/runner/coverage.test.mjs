import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { build as esbuild } from 'esbuild';
import { repoRoot } from '../lib/config.mjs';
import { launch, requireSuccess, stopServer } from './process.mjs';
import { createCoverageContext, readRawCoverage, convertCoverage, writeCoverageReport, coverageDifference, aggregateCoverage, flushCoverage } from './coverage.mjs';

const sha = (value) => createHash('sha256').update(value).digest('hex');
const slash = (value) => value.replaceAll('\\', '/');
const original = `type Flag = boolean;
// This comment is not executable.
export function choose(flag: Flag) {
  if (flag) {
    return 'selected';
  }
  return 'other';
}

console.log(choose(process.env.VARIANT === 'yes'));
`;

async function fixture() {
  const root = resolve(repoRoot, '.whitebox-demo/coverage-tests', randomUUID());
  const application = resolve(root, 'fixture');
  const source = resolve(application, 'backend/src/sample.ts');
  const snapshot = 'snapshots/sample.ts';
  const server = resolve(root, 'build/server.mjs');
  for (const directory of [dirname(source), dirname(server), resolve(root, 'snapshots')]) await mkdir(directory, { recursive: true });
  await writeFile(source, original);
  await writeFile(resolve(root, snapshot), original);
  await esbuild({ entryPoints: [source], outfile: server, bundle: true, platform: 'node', format: 'esm', sourcemap: 'linked', sourcesContent: true });
  const sourceMap = server + '.map';
  const built = { server, sourceMap, serverHash: sha(await readFile(server)), sourceMapHash: sha(await readFile(sourceMap)) };
  const path = slash(relative(repoRoot, source));
  const config = { project: { application: slash(relative(repoRoot, application)), source: path } };
  const plan = { root, manifest: { sources: [{ path, snapshot, sha256: sha(original) }], cases: [] } };
  const context = await createCoverageContext(config, plan, built);
  return { root, source, path, config, plan, built, context };
}

async function executeFixture(f, variant, id) {
  const rawDirectory = resolve(f.root, id, 'raw');
  await mkdir(rawDirectory, { recursive: true });
  const handle = launch(process.execPath, [f.built.server], {
    cwd: repoRoot, env: { ...process.env, NODE_V8_COVERAGE: rawDirectory, VARIANT: variant },
    logFile: resolve(f.root, id, 'node.log'),
  });
  await requireSuccess(handle, 'Coverage fixture');
  const raw = await readRawCoverage(f.context, rawDirectory, handle.child.pid);
  return { ...raw, converted: await convertCoverage(f.context, raw.processes, id), rawDirectory, pid: handle.child.pid };
}

test('real V8 data maps TS branches, ignores type/comment lines, and merges execution gaps', async () => {
  const f = await fixture();
  const no = await executeFixture(f, 'no', 'baseline');
  const yes = await executeFixture(f, 'yes', 'addition');
  const lines = new Map(no.converted.data.files[0].lines.map((line) => [line.line, line.hits]));
  assert.equal(lines.has(1), false, 'Type-only lines must not inflate the denominator');
  assert.equal(lines.has(2), false, 'Comment-only lines must not inflate the denominator');
  assert.equal(lines.has(9), false, 'Blank lines must not inflate the denominator');
  assert.equal(lines.get(5), 0);
  assert.ok(lines.get(7) > 0);
  const diff = coverageDifference(no.converted.data, yes.converted.data);
  assert.ok(diff[0].newlyExecutedLines.includes(5));
  const combined = await convertCoverage(f.context, [...no.processes, ...yes.processes], 'combined');
  const mergedLines = new Map(combined.data.files[0].lines.map((line) => [line.line, line.hits]));
  assert.ok(mergedLines.get(5) > 0 && mergedLines.get(7) > 0);
  assert.deepEqual(coverageDifference(combined.data, no.converted.data)[0].newlyExecutedLines, []);
});

test('report uses the source snapshot after the checkout changes', async () => {
  const f = await fixture();
  const no = await executeFixture(f, 'no', 'baseline');
  await writeFile(f.source, 'throw new Error("CURRENT_CHANGED");');
  const context = await createCoverageContext(f.config, f.plan, f.built);
  const report = resolve(f.root, 'html');
  await writeCoverageReport(context, no.converted, report);
  const htmlFiles = (await readdir(report, { recursive: true })).filter((file) => file.endsWith('.html'));
  const html = (await Promise.all(htmlFiles.map((file) => readFile(resolve(report, file), 'utf8')))).join('');
  assert.ok(html.includes('selected'));
  assert.equal(html.includes('CURRENT_CHANGED'), false);
});

test('missing raw data, a different PID, altered snapshots and broken maps fail explicitly', async () => {
  const f = await fixture();
  const no = await executeFixture(f, 'no', 'baseline');
  const empty = resolve(f.root, 'empty');
  await mkdir(empty);
  await assert.rejects(readRawCoverage(f.context, empty, no.pid), /No raw V8 coverage/);
  await assert.rejects(readRawCoverage(f.context, no.rawDirectory, no.pid + 1), /different process/);
  await assert.rejects(convertCoverage(f.context, [], 'absent'), /missing coverage/);
  const snapshot = resolve(f.root, f.plan.manifest.sources[0].snapshot);
  await writeFile(snapshot, 'altered');
  await assert.rejects(createCoverageContext(f.config, f.plan, f.built), /Snapshot hash mismatch/);
  await writeFile(snapshot, original);
  const oldMap = await readFile(f.built.sourceMap);
  await writeFile(f.built.sourceMap, '{}');
  await assert.rejects(createCoverageContext(f.config, f.plan, f.built), /hash mismatch/);
  const badBuild = { ...f.built, sourceMapHash: sha('{}') };
  await assert.rejects(createCoverageContext(f.config, f.plan, badBuild), /Source map must contain/);
  const altered = JSON.parse(oldMap.toString());
  altered.sourcesContent[0] = '// wrong source';
  const alteredMap = JSON.stringify(altered);
  await writeFile(f.built.sourceMap, alteredMap);
  await assert.rejects(createCoverageContext(f.config, f.plan, { ...f.built, sourceMapHash: sha(alteredMap) }), /differs from snapshot/);
  await writeFile(f.built.sourceMap, oldMap);
  await writeFile(f.built.server, '// build changed');
  await assert.rejects(createCoverageContext(f.config, f.plan, f.built), /hash mismatch/);
});

test('partial baseline is disclosed and failed assertions retain their real coverage', async () => {
  const f = await fixture();
  const no = await executeFixture(f, 'no', 'baseline');
  const yes = await executeFixture(f, 'yes', 'addition');
  f.plan.manifest.cases = [
    { id: 'baseline', kind: 'baseline', title: 'baseline', status: 'passed', coverage: { status: 'collected' }, artifacts: {} },
    { id: 'missing', kind: 'baseline', title: 'missing', status: 'passed', coverage: { status: 'error' }, artifacts: {} },
    { id: 'addition', kind: 'demo', title: 'addition', status: 'failed', coverage: { status: 'collected' }, artifacts: {} },
  ];
  await aggregateCoverage(f.context, f.plan, new Map([['baseline', no], ['addition', yes]]));
  const summary = JSON.parse(await readFile(resolve(f.root, 'coverage/summary.json'), 'utf8'));
  assert.equal(summary.groups.baseline.status, 'partial');
  assert.deepEqual(summary.groups.baseline.included, ['baseline']);
  assert.equal(summary.groups.all.status, 'partial');
  assert.ok(summary.groups.all.included.includes('addition'));
  assert.equal(summary.differences[0].status, 'unavailable');
  assert.equal(summary.differences[0].files, null);
});

test('flush requires an acknowledgement matching the request ID', async () => {
  const f = await fixture();
  const script = `process.on('message',m=>{if(m.type==='shutdown')process.exit(0);else process.send({type:'coverage-flushed',requestId:'wrong',pid:process.pid});});`;
  const handle = launch(process.execPath, ['-e', script], { ipc: true, timeoutMs: 0, logFile: resolve(f.root, 'ipc.log') });
  try { await assert.rejects(flushCoverage(handle, 250), /acknowledgement timed out/); }
  finally { await stopServer(handle); }
});
