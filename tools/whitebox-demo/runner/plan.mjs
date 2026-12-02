import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { repositoryPath, repoRoot, toolRoot } from '../lib/config.mjs';

export async function createPlan(config) {
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const root = repositoryPath(`${config.project.output}/${id}`);
  await mkdir(resolve(root, 'snapshots'), { recursive: true });
  const snapshots = new Map([
    [config.project.source, config.source],
    ...(config.project.requirements ? [[config.project.requirements, await readFile(repositoryPath(config.project.requirements), 'utf8')]] : []),
    ...(!config.project.custom ? [[`${config.project.baseline}/helpers.ts`, await readFile(repositoryPath(`${config.project.baseline}/helpers.ts`), 'utf8')]] : []),
  ]);
  for (const item of config.cases.filter((item) => item.kind !== 'planned')) {
    const path = item.sourcePath ?? (item.kind === 'baseline' ? `${config.project.baseline}/${item.file}` : `tools/whitebox-demo/tests/${item.file}`);
    if (!snapshots.has(path)) snapshots.set(path, await readFile(repositoryPath(path), 'utf8'));
  }
  for (const path of config.project.selectedSources ?? []) if(!snapshots.has(path)) snapshots.set(path,await readFile(repositoryPath(path),'utf8'));
  // Preserve local fixture/helper dependencies for error-location links.
  if(config.project.selectedSources) {
    const {walk}=await import('../lib/applications.mjs');
    for(const full of await walk(repositoryPath(`${config.project.application}/${config.project.custom?.testDirectory ?? 'test'}`))) {
      if(!/\.[cm]?[jt]s$/.test(full)) continue;
      const path=relative(repoRoot,full).replaceAll('\\','/');
      if(!snapshots.has(path))snapshots.set(path,await readFile(full,'utf8'));
    }
  }
  const sources = [];
  for (const [path, content] of snapshots) {
    const snapshot = `snapshots/${path}`;
    await mkdir(resolve(root, snapshot, '..'), { recursive: true });
    await writeFile(resolve(root, snapshot), content);
    sources.push({ path, snapshot, sha256: createHash('sha256').update(content).digest('hex') });
  }
  const version = JSON.parse(await readFile(resolve(toolRoot, 'package.json'), 'utf8')).version;
  const manifest = {
    schemaVersion: 1, id, createdAt: new Date().toISOString(), status: 'planned',
    toolVersion: version, nodeVersion: process.version,
    coverageScope: 'Full case including setup; backend only',
    configuration: { project: config.project },
    sourceHash: config.sourceHash, sources,
    cases: config.cases.map((item) => ({
      ...item, status: 'not-run', artifacts: {
        coverage: null, testResult: null, execution: null,
      },
    })),
  };
  await writeFile(resolve(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { root, manifest, relativeRoot: relative(repoRoot, root) };
}
