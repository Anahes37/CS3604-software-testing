import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { toolRoot } from '../lib/config.mjs';
import { copyProject } from '../lib/custom-applications.mjs';
import { resolvePython } from '../lib/platform.mjs';
import { listenLoopback } from '../lib/network.mjs';
import { launch, waitForReady, stopServer } from './process.mjs';

export async function startCustomApplication(app, directory, { coverage = true, signal } = {}) {
  const root = resolve(directory, 'application');
  await mkdir(directory, { recursive: true });
  await copyProject(app.root, root);
  if (signal?.aborted) throw new Error('启动已停止。');
  const data = resolve(directory, 'data');
  await mkdir(data, { recursive: true });
  if (coverage) await mkdir(resolve(directory, 'coverage/raw'), { recursive: true });
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('WHITEBOX_') || ['DATABASE_URL','LINGCORE_STATE_FILE','NODE_OPTIONS','NODE_V8_COVERAGE','PORT','HOST','PYTHONPATH'].includes(key)) delete env[key];
  Object.assign(env, { PORT: '0', HOST: '127.0.0.1', [app.custom.dataEnvironment]: data,
    WHITEBOX_DATA_DIR: data, DATABASE_URL: resolve(data, 'app.db'), LINGCORE_STATE_FILE: resolve(data, 'state.json'),
    WHITEBOX_NODE_ENTRY: resolve(root, app.custom.entry), PYTHONDONTWRITEBYTECODE: '1' });
  if (coverage) env.NODE_V8_COVERAGE = resolve(directory, 'coverage/raw');
  let handle;
  async function stop() {
    if (!handle) return;
    if (app.adapter === 'node') return stopServer(handle);
    await writeFile(resolve(directory, 'shutdown'), '');
    const timer = setTimeout(() => void handle.forceStop(), 3000);
    try { return await handle.completion; } finally { clearTimeout(timer); }
  }
  try {
    let ready;
    if (app.adapter === 'node') {
      handle = launch(process.execPath, ['--enable-source-maps', resolve(toolRoot, 'runner/node-entry.mjs')], {
        cwd: root, env, logFile: resolve(directory, 'server.log'), ipc: true, timeoutMs: 0,
      });
      ready = await waitForReady(handle, { signal, healthPath: app.custom.healthPath, requireStatusOk: false });
    } else {
      const python = await resolvePython();
      const reservation = createServer();
      const address = await listenLoopback(reservation);
      await new Promise(done => reservation.close(done));
      env.PORT = String(address.port);
      env.WHITEBOX_CUSTOM_COVERAGE = coverage ? '1' : '0';
      env.WHITEBOX_CUSTOM_SOURCES = JSON.stringify(app.custom.sourceDirectories);
      handle = launch(python.command, [...python.args, resolve(toolRoot, 'runner/custom-python-entry.py'), root, app.custom.entry, directory], {
        cwd: root, env, logFile: resolve(directory, 'server.log'), timeoutMs: 0,
      });
      ready = { pid: handle.child.pid, port: address.port, baseURL: `http://127.0.0.1:${address.port}` };
      const deadline = Date.now() + 20000;
      let healthy = false;
      while (Date.now() < deadline) {
        if (signal?.aborted) throw new Error('启动已停止。');
        if (handle.child.exitCode !== null || handle.child.signalCode) throw new Error('应用在健康检查前退出，请查看 server.log。');
        try {
          const response = await fetch(ready.baseURL + app.custom.healthPath, { signal: AbortSignal.timeout(500) });
          if (response.ok) { healthy = true; break; }
        } catch {}
        await delay(50);
      }
      if (!healthy) throw new Error('健康检查超时，请确认应用使用 PORT、HOST 环境变量。');
    }
    return { handle, ready, root, stop, frontendRoot: resolve(root, app.custom.frontendDirectory) };
  } catch (error) { await stop(); throw error; }
}

export async function flushCustomPython(runtime, directory) {
  await writeFile(resolve(directory, 'flush'), '');
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try { return JSON.parse(await readFile(resolve(directory, 'python-coverage.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (runtime.handle.child.exitCode !== null || runtime.handle.child.signalCode) throw new Error('应用在覆盖刷新前退出。');
    await delay(30);
  }
  throw new Error('Python 覆盖刷新超时。');
}
