import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import v8Coverage from '@bcoe/v8-coverage';
import v8ToIstanbul from 'v8-to-istanbul';
import coverageLibrary from 'istanbul-lib-coverage';
import reportLibrary from 'istanbul-lib-report';
import reports from 'istanbul-reports';
import { TraceMap, eachMapping } from '@jridgewell/trace-mapping';
import { repoRoot } from '../lib/config.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const slash = (value) => value.replaceAll('\\', '/');
const artifact = (plan, path) => slash(relative(plan.root, path));
const json = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n');
const logicalPath = (path) => slash(relative(repoRoot, path.startsWith('file:') ? fileURLToPath(path) : resolve(path)));

export class CoverageError extends Error {
  constructor(message) { super(message); this.kind = 'coverage-error'; }
}

export async function flushCoverage(handle, timeoutMs = 5_000) {
  const requestId = randomUUID();
  let timer;
  let listener;
  try {
    if (!handle.child.connected) throw new CoverageError('Backend IPC disconnected before coverage flush.');
    return await Promise.race([
      new Promise((resolve, reject) => {
        listener = (message) => {
          if (message?.type !== 'coverage-flushed' || message.requestId !== requestId) return;
          if (message.error) reject(new CoverageError(message.error));
          else resolve({ requestId, pid: message.pid, rawFiles: message.rawFiles });
        };
        handle.child.on('message', listener);
        timer = setTimeout(() => reject(new CoverageError('Backend coverage flush acknowledgement timed out.')), timeoutMs);
        handle.child.send({ type: 'coverage-flush', requestId }, (error) => { if (error) reject(new CoverageError(error.message)); });
      }),
      handle.completion.then(() => { throw new CoverageError('Backend exited before coverage flush acknowledgement.'); }),
    ]);
  } finally {
    clearTimeout(timer);
    if (listener) handle.child.off('message', listener);
  }
}

/** Trust the immutable build and original snapshots, never the current checkout. */
export async function createCoverageContext(config, plan, build) {
  const code = await readFile(build.server, 'utf8');
  const rawMap = await readFile(build.sourceMap, 'utf8');
  if (hash(code) !== build.serverHash || hash(rawMap) !== build.sourceMapHash) throw new CoverageError('Build or source map hash mismatch.');
  let map;
  try { map = JSON.parse(rawMap); } catch { throw new CoverageError('Invalid source map JSON.'); }
  if (map.version !== 3 || !Array.isArray(map.sources) || !map.sources.length || !Array.isArray(map.sourcesContent) || map.sourcesContent.length !== map.sources.length || !map.mappings) {
    throw new CoverageError('Source map must contain mappings and all original source contents.');
  }
  const prefix = config.project.application + '/backend/src/';
  const snapshots = new Map();
  for (const source of plan.manifest.sources.filter((source) => source.path.startsWith(prefix))) {
    const content = await readFile(resolve(plan.root, source.snapshot), 'utf8');
    if (hash(content) !== source.sha256) throw new CoverageError(`Snapshot hash mismatch: ${source.path}`);
    snapshots.set(source.path, { content, hash: source.sha256, mappedLines: new Set() });
  }
  const mapURL = pathToFileURL(build.sourceMap).href;
  const trace = new TraceMap(map, mapURL);
  // Normalize source paths before conversion so Windows paths cannot become URL schemes.
  const sourceURLs = trace.resolvedSources;
  for (let index = 0; index < sourceURLs.length; index++) {
    const path = logicalPath(sourceURLs[index]);
    if (!path.startsWith(prefix)) continue;
    const snapshot = snapshots.get(path);
    if (!snapshot || typeof map.sourcesContent[index] !== 'string' || hash(map.sourcesContent[index]) !== snapshot.hash) {
      throw new CoverageError(`Source map content differs from snapshot: ${path}`);
    }
  }
  eachMapping(trace, (mapping) => {
    if (mapping.source && mapping.originalLine) snapshots.get(logicalPath(mapping.source))?.mappedLines.add(mapping.originalLine);
  });
  for (const [path, source] of snapshots) if (!source.mappedLines.size) { if(config.project.selectedSources) snapshots.delete(path); else throw new CoverageError(`No source mappings for backend snapshot: ${path}`); }
  if (!snapshots.has(config.project.source)) throw new CoverageError('Focused source is missing from source map.');
  return { code, map: { ...map, sourceRoot: '', sources: sourceURLs }, snapshots, build, bundleURL: pathToFileURL(build.server).href, focus: config.project.source };
}

export async function readRawCoverage(context, directory, expectedPid) {
  if (!Number.isInteger(expectedPid) || expectedPid < 1) throw new CoverageError('Expected backend PID is missing.');
  const names = (await readdir(directory)).filter((name) => /^coverage-.*\.json$/.test(name)).sort();
  if (!names.length) throw new CoverageError('No raw V8 coverage was written.');
  const processes = [];
  for (const name of names) {
    if (!name.startsWith(`coverage-${expectedPid}-`)) throw new CoverageError(`Coverage belongs to a different process: ${name}`);
    const data = JSON.parse(await readFile(resolve(directory, name), 'utf8'));
    const scripts = data.result?.filter((script) => script.url === context.bundleURL);
    if (!scripts?.length || scripts.length !== 1 || !scripts[0].functions?.length) throw new CoverageError(`Backend bundle missing from raw V8 coverage: ${name}`);
    for (const fn of scripts[0].functions) for (const range of fn.ranges) {
      if (!Number.isInteger(range.count) || range.count < 0 || range.startOffset < 0 || range.endOffset > context.code.length || range.endOffset < range.startOffset) throw new CoverageError('Invalid V8 execution range.');
    }
    processes.push({ result: scripts });
  }
  return { processes, rawFiles: names.sort() };
}

/** Convert the merged ranges first, so aggregates retain V8's range structure. */
export async function convertCoverage(context, processes, id) {
  if (!processes.length) throw new CoverageError('Cannot convert missing coverage to zero coverage.');
  const merged = v8Coverage.mergeProcessCovs(structuredClone(processes));
  const script = merged.result.find((item) => item.url === context.bundleURL);
  if (!script) throw new CoverageError('Merged coverage has no backend bundle.');
  const converter = v8ToIstanbul(context.build.server, 0, { source: context.code, sourceMap: { sourcemap: context.map } });
  await converter.load();
  converter.applyCoverage(script.functions);
  const converted = converter.toIstanbul();
  const istanbul = {};
  for (const [file, data] of Object.entries(converted)) {
    const path = logicalPath(file);
    const source = context.snapshots.get(path);
    if (!source) continue;
    data.path = path;
    // v8-to-istanbul creates a statement for every source line. Restrict the
    // denominator to original lines that actually have generated-code mappings.
    for (const key of Object.keys(data.statementMap)) {
      if (!source.mappedLines.has(data.statementMap[key].start.line)) {
        delete data.statementMap[key]; delete data.s[key];
      }
    }
    istanbul[path] = data;
  }
  for (const path of context.snapshots.keys()) if (!istanbul[path]) throw new CoverageError(`Missing converted backend source: ${path}`);
  const coverageMap = coverageLibrary.createCoverageMap(istanbul);
  const files = coverageMap.files().sort().map((path) => {
    const coverage = coverageMap.fileCoverageFor(path);
    const source = context.snapshots.get(path);
    const branches = Object.entries(coverage.branchMap).flatMap(([key, branch]) => branch.locations.map((location, index) => ({
      id: `${branch.type}:${branch.loc.start.line}:${branch.loc.start.column}:${branch.loc.end.line}:${branch.loc.end.column}:${location.start.line}:${location.start.column}:${location.end.line}:${location.end.column}:${index}`,
      line: location.start.line, location, hits: coverage.b[key][index], collector: 'v8-to-istanbul-range',
    })));
    return {
      schemaVersion: 1, caseId: id, sourcePath: path, sourceHash: source.hash,
      lines: Object.entries(coverage.getLineCoverage()).map(([line, hits]) => ({ line: Number(line), hits })),
      branches, summary: coverage.toSummary().toJSON(),
    };
  });
  return { coverageMap, data: { schemaVersion: 1, id, collector: 'node-v8 + v8-to-istanbul',
    lineSemantics: 'Original lines with generated-code source mappings; not AST statement coverage.',
    branchSemantics: 'V8/Istanbul ranges; not a claim of complete source-language condition coverage.',
    files, summary: coverageMap.getCoverageSummary().toJSON() } };
}

export async function writeCoverageReport(context, converted, directory) {
  await mkdir(directory, { recursive: true });
  const reportContext = reportLibrary.createContext({
    dir: directory, coverageMap: converted.coverageMap,
    sourceFinder: (file) => {
      const source = context.snapshots.get(slash(file)) ?? context.snapshots.get(logicalPath(file));
      if (!source) throw new CoverageError(`Report requested source outside snapshots: ${file}`);
      return source.content;
    },
  });
  for (const format of ['json', 'json-summary', 'html']) reports.create(format).execute(reportContext);
  await json(resolve(directory, 'data.json'), converted.data);
}

export async function collectCaseCoverage(context, plan, item, directory, acknowledgement) {
  if (acknowledgement.pid !== item.backend?.pid) throw new CoverageError('Flush acknowledgement belongs to a different backend.');
  // Recheck build integrity; a changed bundle must not be attributed to old snapshots.
  if (hash(await readFile(context.build.server)) !== context.build.serverHash || hash(await readFile(context.build.sourceMap)) !== context.build.sourceMapHash) throw new CoverageError('Build changed during test execution.');
  const raw = await readRawCoverage(context, resolve(directory, 'coverage/captured'), item.backend.pid);
  if (!Array.isArray(acknowledgement.rawFiles) || JSON.stringify(raw.rawFiles) !== JSON.stringify([...acknowledgement.rawFiles].sort())) throw new CoverageError('Captured files do not match the flush acknowledgement.');
  const converted = await convertCoverage(context, raw.processes, item.id);
  const report = resolve(directory, 'coverage/report');
  await writeCoverageReport(context, converted, report);
  await json(resolve(directory, 'coverage/capture.json'), { ...acknowledgement, rawFiles: raw.rawFiles, serverHash: context.build.serverHash });
  item.coverage = { status: 'collected', rawFiles: raw.rawFiles.length, summary: converted.data.summary };
  item.artifacts.coverage = artifact(plan, resolve(report, 'data.json'));
  item.artifacts.coverageHtml = artifact(plan, resolve(report, 'index.html'));
  return { ...raw, converted };
}

export function coverageDifference(baseline, added) {
  const prior = new Map(baseline.files.map((file) => [file.sourcePath, file]));
  return added.files.map((file) => {
    const old = prior.get(file.sourcePath);
    if (!old || old.sourceHash !== file.sourceHash) throw new CoverageError('Cannot compare coverage from different source snapshots.');
    const oldLines = new Set(old.lines.filter((line) => line.hits > 0).map((line) => line.line));
    const oldBranches = new Set(old.branches.filter((branch) => branch.hits > 0).map((branch) => branch.id));
    return { sourcePath: file.sourcePath,
      newlyExecutedLines: file.lines.filter((line) => line.hits > 0 && !oldLines.has(line.line)).map((line) => line.line),
      newlyExecutedRanges: file.branches.filter((branch) => branch.hits > 0 && !oldBranches.has(branch.id)).map((branch) => branch.id),
    };
  });
}

export async function aggregateCoverage(context, plan, collected) {
  const directory = resolve(plan.root, 'coverage');
  await mkdir(directory, { recursive: true });
  const selected = plan.manifest.cases.filter((item) => item.status !== 'not-selected');
  const eligible = (item) => collected.has(item.id) && ['passed', 'failed', 'timed-out'].includes(item.status);
  const groups = {};
  for (const [name, wanted] of Object.entries({ baseline: selected.filter((item) => item.kind === 'baseline'), all: selected, demos: selected.filter((item) => item.kind === 'demo') })) {
    const included = wanted.filter(eligible);
    const excluded = wanted.filter((item) => !eligible(item)).map((item) => ({ id: item.id, testStatus: item.status, coverageStatus: item.coverage?.status ?? 'missing' }));
    const partialExecutions = included.filter((item) => item.status === 'timed-out').map((item) => item.id);
    const status = !included.length ? 'unavailable' : excluded.length || partialExecutions.length ? 'partial' : 'complete';
    groups[name] = { status, included: included.map((item) => item.id), excluded, partialExecutions };
    if (included.length) {
      const converted = await convertCoverage(context, included.flatMap((item) => collected.get(item.id).processes), name);
      await writeCoverageReport(context, converted, resolve(directory, name));
      groups[name].summary = converted.data.summary;
      groups[name].data = artifact(plan, resolve(directory, name, 'data.json'));
      groups[name].html = artifact(plan, resolve(directory, name, 'index.html'));
      groups[name].converted = converted;
    }
  }
  const differences = selected.filter((item) => item.kind === 'demo').map((item) => ({
    caseId: item.id,
    status: groups.baseline.status === 'complete' && eligible(item) ? 'available' : 'unavailable',
    files: groups.baseline.status === 'complete' && eligible(item) ? coverageDifference(groups.baseline.converted.data, collected.get(item.id).converted.data) : null,
  }));
  for (const group of Object.values(groups)) delete group.converted;
  const summary = { schemaVersion: 1, scope: 'selected-cases', groups, differences,
    notSelected: plan.manifest.cases.filter((item) => item.status === 'not-selected').map((item) => item.id),
    note: 'Only valid, executed cases are merged. Failed assertions retain coverage. Missing collection is not zero. Range coverage does not establish assertion coverage.' };
  await json(resolve(directory, 'summary.json'), summary);
  const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const link = (path) => escape(relative(directory, resolve(plan.root, path)).replaceAll('\\', '/'));
  await writeFile(resolve(directory, 'index.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>后端行覆盖报告</title><style>body{font:16px system-ui;margin:32px;max-width:1100px}td,th{padding:8px;border:1px solid #ccc}table{border-collapse:collapse}small{color:#555}</style><h1>后端覆盖报告</h1><p>完整用例覆盖（包含准备）。源码来自运行快照；范围覆盖不代表断言验证。</p><h2>合并报告</h2><ul>${Object.entries(groups).map(([name, group]) => `<li>${group.html ? `<a href="${link(group.html)}">${name}</a>` : name}: ${group.status}; included=${group.included.length}, excluded=${group.excluded.length}</li>`).join('')}</ul><h2>单测试</h2><table><tr><th>测试</th><th>执行状态</th><th>覆盖采集</th></tr>${selected.map((item) => `<tr><td>${item.artifacts.coverageHtml ? `<a href="${link(item.artifacts.coverageHtml)}">${escape(item.title)}</a>` : escape(item.title)}</td><td>${escape(item.status)}</td><td>${escape(item.coverage?.status ?? 'missing')}</td></tr>`).join('')}</table><h2>新增测试相对基线：聚焦文件新增命中行</h2><ul>${differences.map((diff) => `<li>${escape(diff.caseId)}: ${diff.status === 'available' ? escape(JSON.stringify(diff.files.find((file) => file.sourcePath === context.focus)?.newlyExecutedLines ?? [])) : 'unavailable（没有完整基线或该用例无有效采集）'}</li>`).join('')}</ul><p><a href="summary.json">机器可读摘要与范围差异</a></p></html>`);
  plan.manifest.coverage = { status: groups.all.status, groups, summary: 'coverage/summary.json', html: 'coverage/index.html' };
}
