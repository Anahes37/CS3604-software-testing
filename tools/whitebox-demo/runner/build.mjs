import { createRequire, isBuiltin } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { repositoryPath, repoRoot, toolRoot } from '../lib/config.mjs';
import { launch, requireSuccess } from './process.mjs';

export async function buildApplication(config, plan, signal) {
  const { build } = await import('esbuild');
  const application = repositoryPath(config.project.application);
  const appRequire = createRequire(resolve(application, 'package.json'));
  for (const name of ['express', 'better-sqlite3', 'vite']) {
    try { appRequire.resolve(name); } catch { throw new Error(`Missing application dependency ${name}. Run npm ci --include=dev --include=optional in ${application}.`); }
  }
  const frontend = resolve(application, 'frontend');
  const output = resolve(plan.root, 'build');
  await mkdir(output, { recursive: true });
  const vite = resolve(dirname(appRequire.resolve('vite/package.json')), 'bin/vite.js');
  await requireSuccess(launch(process.execPath, [vite, 'build', '--logLevel', 'warn', ...(config.project.selectedSources ? ['--sourcemap'] : []), '--outDir', resolve(output, 'frontend/dist')], {
    cwd: frontend, logFile: resolve(plan.root, 'build-frontend.log'), signal,
  }), 'Frontend build');
  if (signal.aborted) throw new Error('Build interrupted');
  const appFile = resolve(application, 'backend/src/app.ts');
  let entry = (await readFile(resolve(toolRoot, 'runner/server-entry.ts'), 'utf8'))
    .replace('__WHITEBOX_NETWORK__', resolve(toolRoot, 'lib/network.mjs').replaceAll('\\', '/'))
    .replace('__WHITEBOX_APP__', appFile.replaceAll('\\', '/'))
    .replace('__WHITEBOX_DB__', resolve(application, 'backend/src/kernel/db.ts').replaceAll('\\', '/'));
  if(config.project.name === 'stackoverflow') {
    entry = entry.replace("import { openDatabase }", "import { createDatabaseClient as openDatabase }")
      .replace('/kernel/db.ts', '/db/client.ts')
      .replace("const app = createApp(db);", `db.exec(${JSON.stringify(await readFile(resolve(application,'backend/src/db/tables/001_app_state.sql'),'utf8'))});\nconst app = createApp(db);`);
  }
  const result = await build({
    stdin: { contents: entry, sourcefile: 'whitebox-server-entry.ts', resolveDir: application, loader: 'ts' },
    absWorkingDir: repoRoot, bundle: true, platform: 'node', format: 'esm', target: 'node22',
    outfile: resolve(output, 'backend/src/server.mjs'), sourcemap: 'linked', sourcesContent: true, metafile: true,
    plugins: [{ name: 'runner-environment', setup(builder) {
      builder.onResolve({ filter: /network\.mjs$/ }, args => {
        if (args.path === resolve(toolRoot, 'lib/network.mjs').replaceAll('\\', '/')) {
          return { path: pathToFileURL(resolve(toolRoot, 'lib/network.mjs')).href, external: true };
        }
      });
      builder.onResolve({ filter: /^[^./]|^@/ }, (args) => {
        if (isAbsolute(args.path)) return;
        if (isBuiltin(args.path)) return { path: args.path, external: true };
        if (args.kind === 'entry-point') return;
        return { path: pathToFileURL(appRequire.resolve(args.path)).href, external: true };
      });
    } }],
  });
  await writeFile(resolve(output, 'metafile.json'), JSON.stringify(result.metafile, null, 2));
  // Record every backend input, not only the focused source file.
  for (const input of Object.keys(result.metafile.inputs).filter((path) => !path.includes('whitebox-server-entry'))) {
    const full = resolve(repoRoot, input);
    const path = relative(repoRoot, full).replaceAll('\\', '/');
    const content = await readFile(full);
    const sha256 = createHash('sha256').update(content).digest('hex');
    const existing = plan.manifest.sources.find((source) => source.path === path);
    if (existing && existing.sha256 !== sha256) throw new Error(`Source changed during build: ${path}`);
    if (!existing) {
      const snapshot = `snapshots/${path}`;
      await mkdir(dirname(resolve(plan.root, snapshot)), { recursive: true });
      await writeFile(resolve(plan.root, snapshot), content);
      plan.manifest.sources.push({ path, snapshot, sha256 });
    }
  }
  const server = resolve(output, 'backend/src/server.mjs');
  const sourceMap = server + '.map';
  const sha256 = (value) => createHash('sha256').update(value).digest('hex');
  const built = { server, sourceMap, serverHash: sha256(await readFile(server)), sourceMapHash: sha256(await readFile(sourceMap)) };
  plan.manifest.build = { ...built, server: relative(plan.root, server).replaceAll('\\', '/'), sourceMap: relative(plan.root, sourceMap).replaceAll('\\', '/') };
  return built;
}

export async function buildCase(config, item, directory) {
  const { build } = await import('esbuild');
  const source = item.sourcePath ? repositoryPath(item.sourcePath) : item.kind === 'baseline'
    ? repositoryPath(`${config.project.baseline}/${item.file}`)
    : resolve(toolRoot, 'tests', item.file);
  const file = resolve(directory, 'suite', `${item.id}.spec.mjs`);
  await build({
    entryPoints: [source], outfile: file, bundle: true, platform: 'node', format: 'esm',
    sourcemap: 'linked', sourcesContent: true,
    plugins: [{ name: 'shared-playwright-runtime', setup(builder) {
      builder.onResolve({ filter: /^@playwright\/test$/ }, (args) => config.project.selectedSources && !args.importer.endsWith('browser-fixture.mjs')
        ? {path: resolve(toolRoot,'runner/browser-fixture.mjs')}
        : { path: import.meta.resolve('@playwright/test'), external: true });
    } }],
  });
  return file;
}
