import { readFile, writeFile, mkdir, realpath, stat, cp, symlink, lstat } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { repoRoot } from './config.mjs';

export const registryFile = resolve(repoRoot, '.whitebox-demo/custom-applications.json');
export function within(root, path) {
  const local = relative(root, path);
  return !isAbsolute(local) && local !== '..' && !local.startsWith(`..${sep}`);
}
export function localPath(value, label) {
  if (typeof value !== 'string' || !value || value.includes('\\') || isAbsolute(value) || /^[A-Za-z]:/.test(value) || value.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`${label} 必须是项目内使用 / 分隔的相对路径。`);
  }
  return value;
}
export async function validateCustom(input) {
  if (!input || typeof input.directory !== 'string' || !isAbsolute(input.directory)) throw new Error('请输入本机项目的绝对目录路径。');
  const root = await realpath(input.directory);
  if (!(await stat(root)).isDirectory()) throw new Error('项目路径必须是目录。');
  if (!['node', 'python'].includes(input.adapter)) throw new Error('仅支持 Node.js 或 Python 单服务。');
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 80) throw new Error('应用名称需为 1–80 个字符。');
  const entry = localPath(input.entry, '启动入口');
  if (!(input.adapter === 'node' ? /\.[cm]?js$/ : /\.py$/).test(entry)) throw new Error('Node 入口需为已构建的 .js/.cjs/.mjs，Python 入口需为 .py。');
  const sourceDirectories = input.sourceDirectories;
  if (!Array.isArray(sourceDirectories) || !sourceDirectories.length || sourceDirectories.length > 10) throw new Error('请选择 1–10 个源码目录。');
  sourceDirectories.forEach(value => localPath(value, '源码目录'));
  const frontendDirectory = localPath(input.frontendDirectory, '前端静态文件目录');
  const testDirectory = localPath(input.testDirectory, '测试目录');
  const source = localPath(input.source, '默认覆盖文件');
  if (!/\.(?:[cm]?js|tsx?|py)$/.test(source) || source.endsWith('.d.ts')) throw new Error('默认覆盖文件需为 JS、TS 或 Python 源码。');
  const requirements = input.requirements ? localPath(input.requirements, '需求文件') : null;
  const healthPath = input.healthPath || '/health';
  if (typeof healthPath !== 'string' || !/^\/(?!\/)[^?#\s]*$/.test(healthPath) || healthPath.includes('..')) throw new Error('健康检查路径需为 /health 形式的本地 URL 路径。');
  const dataEnvironment = input.dataEnvironment || 'WHITEBOX_DATA_DIR';
  if (!/^[A-Z][A-Z0-9_]*$/.test(dataEnvironment) || ['PORT','HOST','PATH','HOME','USERPROFILE','HOMEPATH','CODEX_HOME','SYSTEMROOT','COMSPEC','TEMP','TMP','NODE_ENV','NODE_OPTIONS','NODE_V8_COVERAGE','PYTHONPATH','PYTHONHOME','WHITEBOX_PYTHON','DATABASE_URL','LINGCORE_STATE_FILE','LD_PRELOAD','LD_LIBRARY_PATH','DYLD_INSERT_LIBRARIES','DYLD_LIBRARY_PATH'].includes(dataEnvironment) || (dataEnvironment.startsWith('WHITEBOX_') && dataEnvironment !== 'WHITEBOX_DATA_DIR')) throw new Error('数据目录环境变量名称无效或占用了系统／工具变量。');
  if (input.isolatedData !== true) throw new Error('请确认应用通过指定环境变量保存数据，且无需外部数据库或其他服务。');
  for (const [path, directory] of [[entry,false],[source,false],[frontendDirectory,true],[testDirectory,true],...sourceDirectories.map(path => [path,true]),...(requirements ? [[requirements,false]] : [])]) {
    const full = await realpath(resolve(root, path));
    if (!within(root, full)) throw new Error(`路径不能指向项目外部：${path}`);
    if ((await stat(full)).isDirectory() !== directory) throw new Error(`文件或目录类型不符：${path}`);
  }
  if (![source,entry].every(file => sourceDirectories.some(path => file.startsWith(path + '/')))) throw new Error('默认覆盖文件与启动入口需位于所选源码目录中。');
  return { root, name: input.name.trim(), adapter: input.adapter, custom: {
    entry, sourceDirectories: [...new Set(sourceDirectories)], frontendDirectory, testDirectory, source, requirements, healthPath, dataEnvironment,
    originalRoot: root, importedAt: new Date().toISOString(),
  } };
}

export async function loadCustomApplications(applications, file = registryFile) {
  let records;
  try { records = JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return; throw new Error(`自有应用登记文件无法读取：${error.message}`); }
  if (!Array.isArray(records)) throw new Error('自有应用登记文件格式错误。');
  for (const record of records) {
    if (!/^\.whitebox-imports\/[0-9a-f-]{36}$/.test(record.id) || !record.custom || !['node','python'].includes(record.adapter)) throw new Error('自有应用登记记录无效。');
    applications[record.id] = { adapter: record.adapter, source: record.custom.source, label: record.name, custom: record.custom };
  }
}

const excluded = new Set(['node_modules','.git','.whitebox-demo','.whitebox-imports','.data','data','__pycache__','.venv','venv','.env']);
export async function copyProject(from, to) {
  // Do not follow arbitrary file/directory links from an imported project.
  await cp(from, to, { recursive: true, filter: async path => {
    const parts = relative(from, path).split(sep);
    if (parts.some(part => excluded.has(part) || part.startsWith('.env.'))) return false;
    return !(await lstat(path)).isSymbolicLink();
  } });
  // Dependencies are reused read-only by convention; no package install or copies.
  const dependency = resolve(from, 'node_modules');
  try {
    if ((await stat(dependency)).isDirectory()) await symlink(await realpath(dependency), resolve(to, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
}

export function createCustomImporter(applications, { file = registryFile } = {}) {
  let busy = false, closing = false, controller, pending;
  const importer = async input => {
    if (closing) throw new Error('工作台正在停止。');
    if (busy) throw new Error('另一个应用正在检查，请稍后再试。');
    busy = true;
    controller = new AbortController();
    let finish; pending = new Promise(done => { finish = done; });
    try {
      const checked = await validateCustom(input);
      const id = `.whitebox-imports/${randomUUID()}`;
      const root = resolve(repoRoot, 'applications', id);
      await mkdir(dirname(root), { recursive: true });
      await copyProject(checked.root, root);
      const app = { ...checked, root, name: id, source: checked.custom.source };
      const { discoverCustomTests } = await import('./custom-discovery.mjs');
      const tests = await discoverCustomTests(app);
      if (!tests.length || new Set(tests.map(test => test.id)).size !== tests.length) throw new Error(`未找到可唯一执行的固定标题 Playwright 测试。导入副本保留在 ${root}`);
      const { startCustomApplication } = await import('../runner/custom-runtime.mjs');
      const directory = resolve(repoRoot, '.whitebox-demo/import-checks', id.split('/')[1]);
      await mkdir(directory, { recursive: true });
      let runtime;
      try { runtime = await startCustomApplication(app, directory, { coverage: false, signal: controller.signal }); }
      catch (error) { throw new Error(`接入启动检查失败：${error.message}；日志：${directory}`); }
      finally { if (runtime) await runtime.stop(); }
      if (controller.signal.aborted) throw new Error('接入检查已停止。');
      let records = [];
      try { records = JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      const record = { id, name: checked.name, adapter: checked.adapter, custom: checked.custom };
      await mkdir(dirname(file), { recursive: true });
      const temp = file + '.' + randomUUID() + '.tmp';
      await writeFile(temp, JSON.stringify([...records, record], null, 2));
      const { rename } = await import('node:fs/promises'); await rename(temp, file);
      applications[id] = { adapter: checked.adapter, source: checked.custom.source, label: checked.name, custom: checked.custom };
      return { id, name: checked.name, directory: `applications/${id}`, tests: tests.length,
        message: '接入检查通过。已创建独立项目副本；后续使用副本，原目录不改写。依赖目录仍引用原项目，请保留原依赖。' };
    } finally { busy = false; finish(); }
  };
  importer.close = async () => { closing = true; controller?.abort(); await pending; };
  return importer;
}
