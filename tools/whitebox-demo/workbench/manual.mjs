import { randomUUID } from 'node:crypto';
import { mkdir, cp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { appDefinition } from '../lib/applications.mjs';
import { repoRoot, toolRoot } from '../lib/config.mjs';
import { buildApplication } from '../runner/build.mjs';
import { launch, waitForReady, stopServer } from '../runner/process.mjs';
import { startCustomApplication } from '../runner/custom-runtime.mjs';
import { resolvePython } from '../lib/platform.mjs';
import { RunRequestError } from './runs.mjs';

/** Manual sessions never enter the automatic coverage/history pipeline. */
export function createManualManager() {
  let job = null, closing = false;
  const summary = () => job ? { id: job.id, application: job.application, status: job.status,
    url: job.status === 'ready' ? job.url : null, directory: job.directory, error: job.error ?? null } : null;
  async function cleanup(current) {
    if (current.runtime) { await current.runtime.stop(); return; }
    if (!current.handle) return;
    if (current.adapter === 'python') {
      await writeFile(resolve(current.root, 'shutdown'), '');
      const timer = setTimeout(() => void current.handle.forceStop(), 3000);
      try { await current.handle.completion; } finally { clearTimeout(timer); }
    } else await stopServer(current.handle);
  }
  async function prepare(current, app) {
    try {
      await mkdir(current.root, { recursive: true });
      const signal = current.controller.signal;
      const env = { ...process.env };
      for (const key of Object.keys(env)) if (key.startsWith('WHITEBOX_') || ['DATABASE_URL', 'LINGCORE_STATE_FILE', 'NODE_V8_COVERAGE', 'NODE_OPTIONS', 'PORT', 'HOST'].includes(key)) delete env[key];
      let entry;
      if (app.adapter === 'typescript') {
        const build = await buildApplication({ project: { application: `applications/${current.application}`, name: current.application } },
          { root: current.root, manifest: { sources: [] } }, signal);
        entry = build.server;
      }
      if (signal.aborted) throw new Error('手动应用启动已停止。');
      if (app.custom) {
        current.runtime = await startCustomApplication(app, current.root, { coverage: false, signal });
        current.handle = current.runtime.handle; current.url = current.runtime.ready.baseURL;
      } else if (app.adapter === 'python') {
        const python = await resolvePython();
        const isolated = resolve(current.root, 'application');
        for (const part of ['backend', 'frontend']) await cp(resolve(app.root, part), resolve(isolated, part), {
          recursive: true, filter: path => !path.split(/[\\/]/).some(name => ['__pycache__', 'node_modules', '.data', 'data'].includes(name)),
        });
        if (signal.aborted) throw new Error('手动应用启动已停止。');
        current.handle = launch(python.command, [...python.args, resolve(toolRoot, 'runner/python-entry.py'), isolated, current.root],
          { cwd: isolated, env: { ...env, PYTHONDONTWRITEBYTECODE: '1', WHITEBOX_MANUAL: '1' }, logFile: resolve(current.root, 'server.log'), timeoutMs: 0 });
        const deadline = Date.now() + 20000;
        let ready;
        while (!ready) {
          if (signal.aborted) throw new Error('手动应用启动已停止。');
          if (Date.now() > deadline || current.handle.child.exitCode !== null) throw new Error('手动应用启动失败，请查看 server.log。');
          try { ready = JSON.parse(await readFile(resolve(current.root, 'ready.json'), 'utf8')); }
          catch (error) { if (error.code !== 'ENOENT') throw error; await delay(40); }
        }
        current.url = `http://127.0.0.1:${ready.port}`;
        const health = await fetch(current.url + '/health', { signal: AbortSignal.timeout(5000) });
        if (!health.ok) throw new Error('手动应用健康检查失败。');
      } else {
        current.handle = launch(process.execPath, [entry ?? resolve(toolRoot, 'runner/node-entry.mjs')], {
          cwd: app.root, env: { ...env, DATABASE_URL: resolve(current.root, 'app.db'), LINGCORE_STATE_FILE: resolve(current.root, 'state.json'),
            PORT: '0', HOST: '127.0.0.1', WHITEBOX_NODE_ENTRY: resolve(app.root, 'backend/server.cjs') },
          ipc: true, logFile: resolve(current.root, 'server.log'), timeoutMs: 0,
        });
        current.url = (await waitForReady(current.handle, { signal, healthPath: app.adapter === 'node' ? '/healthz' : '/api/health' })).baseURL;
      }
      if (signal.aborted) throw new Error('手动应用启动已停止。');
      current.status = 'ready';
      current.handle.completion.then(result => {
        if (current.status === 'ready') { current.status = 'error'; current.error = `应用进程已退出（${result.code ?? result.reason}）。`; }
      });
    } catch (error) {
      current.error = error.message;
      await cleanup(current);
      current.status = current.controller.signal.aborted ? 'stopped' : 'error';
    }
  }
  return {
    current: summary,
    start(input) {
      if (closing) throw new RunRequestError(503, '工作台正在停止。');
      let app;
      try { app = appDefinition(input?.application); } catch { throw new RunRequestError(400, '请选择有效的应用。'); }
      if (job && ['starting', 'ready', 'stopping'].includes(job.status)) throw new RunRequestError(409, '已有手动应用会话，请先停止。');
      const id = randomUUID(), directory = `.whitebox-demo/manual/${id}`;
      job = { id, application: input.application, adapter: app.adapter, directory, root: resolve(repoRoot, directory), status: 'starting', controller: new AbortController() };
      job.prepared = prepare(job, app);
      return summary();
    },
    async stop(id) {
      if (!job || job.id !== id) throw new RunRequestError(409, '手动会话已改变，请刷新状态。');
      const current = job;
      if (current.stopped) { await current.stopped; return summary(); }
      current.status = 'stopping'; current.controller.abort();
      current.stopped = (async () => { await current.prepared; await cleanup(current); current.status = 'stopped'; })();
      await current.stopped;
      return summary();
    },
    async close() { closing = true; if (job) await this.stop(job.id); },
  };
}
