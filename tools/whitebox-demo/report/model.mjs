import { readFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';

export function runArtifact(root, path) {
  if (typeof path !== 'string' || !path) throw new Error('Missing report artifact path.');
  const full = resolve(root, path);
  const local = relative(root, full);
  if (isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`)) throw new Error(`Report artifact escapes its run: ${path}`);
  return full;
}

export async function buildReportModel(root) {
  const manifest = JSON.parse(await readFile(resolve(root, 'manifest.json'), 'utf8'));
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.sources) || !Array.isArray(manifest.cases)) throw new Error('Unsupported run manifest.');
  const sources = {};
  for (const source of manifest.sources) {
    const content = await readFile(runArtifact(root, source.snapshot), 'utf8');
    const hash = createHash('sha256').update(content).digest('hex');
    if (hash !== source.sha256 || sources[source.path]) throw new Error(`Report snapshot hash mismatch or duplicate: ${source.path}`);
    sources[source.path] = { path: source.path, hash, content };
  }
  const project = manifest.configuration.project;
  if (!sources[project.source] || sources[project.source].hash !== manifest.sourceHash) throw new Error('Trusted focused source snapshot is missing.');
  const issues = [];
  const load = async (path, label, validate) => {
    if (!path) return null;
    try {
      const data = JSON.parse(await readFile(runArtifact(root, path), 'utf8'));
      validate(data);
      return data;
    } catch (error) { issues.push({ label, message: error.message }); return null; }
  };
  const validateCoverage = (data) => {
    if (data.schemaVersion !== 1 || !Array.isArray(data.files)) throw new Error('Invalid coverage artifact.');
    for (const file of data.files) {
      if (!sources[file.sourcePath] || sources[file.sourcePath].hash !== file.sourceHash) throw new Error(`Coverage snapshot mismatch: ${file.sourcePath}`);
      if (!Array.isArray(file.lines) || !Array.isArray(file.branches) || new Set(file.lines.map((line) => line.line)).size !== file.lines.length) throw new Error('Invalid coverage line map.');
      for (const line of file.lines) if (!Number.isInteger(line.line) || line.line < 1 || line.line > sources[file.sourcePath].content.split(/\r?\n/).length || !Number.isInteger(line.hits) || line.hits < 0) throw new Error('Invalid mapped line or hit count.');
      for (const branch of file.branches) if (!Number.isInteger(branch.line) || branch.line < 1 || !Number.isInteger(branch.hits) || branch.hits < 0 || typeof branch.id !== 'string') throw new Error('Invalid range coverage.');
    }
  };
  const cases = [];
  for (const item of manifest.cases) {
    const coverage = await load(item.coverage?.status === 'collected' ? item.artifacts?.coverage : null, `${item.id}: coverage`, (data) => {
      validateCoverage(data);
      if (data.id !== item.id) throw new Error('Coverage belongs to a different test.');
    });
    const execution = await load(item.artifacts?.execution, `${item.id}: execution`, (data) => {
      if (!Array.isArray(data)) throw new Error('Invalid automatic test result.');
    });
    const path = item.sourcePath ?? (item.kind === 'baseline' ? `${project.baseline}/${item.file}` : `tools/whitebox-demo/tests/${item.file}`);
    const testSource = sources[path];
    const titleLine = testSource?.content.split(/\r?\n/).findIndex((line) => line.includes(item.title));
    const images = [];
    for (const attachment of item.attachments ?? []) {
      if (attachment.contentType !== 'image/png' || !attachment.path) continue;
      try {
        const normalized = attachment.path.replaceAll('\\', '/');
        const offset = normalized.indexOf(`cases/${item.id}/`);
        const path = offset >= 0 ? normalized.slice(offset) : attachment.path;
        images.push({ name: attachment.name, data: 'data:image/png;base64,' + (await readFile(runArtifact(root, path))).toString('base64') });
      } catch (error) { issues.push({ label: item.id + ': image', message: error.message }); }
    }
    cases.push({ id: item.id, kind: item.kind, title: item.title, status: item.status,
      coverageStatus: item.coverage?.status ?? 'unavailable', coverage,
      error: item.error?.message ?? item.coverage?.error ?? null,
      errors: item.errors ?? execution?.[0]?.errors ?? [], steps: execution?.[0]?.steps ?? [],
      duration: item.duration ?? execution?.[0]?.duration ?? null, images,
      testSource: testSource ? { path, line: titleLine >= 0 ? titleLine + 1 : 1 } : null });
  }
  const groups = {};
  for (const name of ['baseline', 'all', 'demos']) {
    const group = manifest.coverage?.groups?.[name];
    const data = await load(['complete', 'partial'].includes(group?.status) ? group.data : null, `${name}: merged coverage`, (data) => {
      validateCoverage(data);
      if (data.id !== name) throw new Error('Merged coverage belongs to a different group.');
    });
    groups[name] = { status: data ? group.status : 'unavailable', included: group?.included ?? [], excluded: group?.excluded ?? [], data };
  }
  return { schemaVersion: 1, run: { id: manifest.id, status: manifest.status, createdAt: manifest.createdAt,
    sourceHash: manifest.sourceHash, toolVersion: manifest.toolVersion, error: manifest.error?.message ?? null }, focus: project.source,
    requirements: project.requirements, selectedSources: project.selectedSources, scope: manifest.coverageScope, sources, cases, groups, issues };
}
