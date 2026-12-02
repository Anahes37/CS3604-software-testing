import { readFile } from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

export const toolRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const repoRoot = resolve(toolRoot, '../..');

export function repositoryPath(value) {
  const path = resolve(repoRoot, value);
  const local = relative(repoRoot, path);
  if (isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`)) throw new Error(`Path escapes repository: ${value}`);
  return path;
}

export async function loadConfiguration() {
  const project = JSON.parse(await readFile(resolve(toolRoot, 'config/project.json'), 'utf8'));
  const cases = JSON.parse(await readFile(resolve(toolRoot, 'config/cases.json'), 'utf8'));
  if (project.schemaVersion !== 1 || !Array.isArray(cases)) throw new Error('Unsupported configuration.');
  if (new Set(cases.map((item) => item.id)).size !== cases.length) throw new Error('Duplicate case ID.');
  for (const key of ['application', 'source', 'requirements', 'baseline', 'output']) repositoryPath(project[key]);
  const source = await readFile(repositoryPath(project.source), 'utf8');
  await readFile(repositoryPath(project.requirements), 'utf8');
  for (const item of cases) {
    if (!/^[a-z0-9-]+$/.test(item.id) || !['baseline', 'demo', 'planned'].includes(item.kind)) throw new Error(`Invalid case: ${item.id}`);
    if (item.kind !== 'planned') {
      const path = item.kind === 'baseline' ? repositoryPath(`${project.baseline}/${item.file}`) : resolve(toolRoot, 'tests', item.file);
      const testSource = await readFile(path, 'utf8');
      if (!testSource.includes(`test("${item.title}"`) && !testSource.includes(`test('${item.title}'`)) throw new Error(`Test title not found: ${item.title}`);
    }
  }
  return { project, cases, source, sourceHash: createHash('sha256').update(source).digest('hex') };
}
