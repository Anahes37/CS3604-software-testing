import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';

export class ProcessFailure extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}

export function launch(command, args, { cwd, env, logFile, ipc = false, signal, timeoutMs = 120_000 } = {}) {
  const log = createWriteStream(logFile);
  const child = spawn(command, args, {
    cwd, env: env ?? process.env, windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe', ...(ipc ? ['ipc'] : [])],
  });
  let spawnError;
  let reason;
  let cleanupError;
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  child.once('error', (error) => { spawnError = error; });
  // Always resolve completion; callers can clean up before interpreting errors.
  const completion = new Promise((resolve) => child.once('close', async (code, exitSignal) => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    log.end();
    await finished(log).catch(() => {});
    resolve({ code, signal: exitSignal, error: spawnError?.message, reason, cleanupError });
  }));
  child.once('exit', () => {
    // Descendants may inherit pipe handles if OS tree termination is denied.
    const drain = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, 1_000);
    drain.unref();
    child.once('close', () => clearTimeout(drain));
  });
  const forceStop = async () => {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    if (process.platform === 'win32') {
      const failure = await new Promise((resolve) => {
        const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        killer.stderr.on('data', (chunk) => { stderr += chunk; });
        const limit = setTimeout(() => { killer.kill(); resolve('taskkill timed out'); }, 5_000);
        killer.once('error', (error) => { clearTimeout(limit); resolve(error.message); });
        killer.once('close', (code) => { clearTimeout(limit); resolve(code === 0 ? null : `taskkill exit ${code}: ${stderr.trim()}`); });
      });
      if (failure && child.exitCode === null && child.signalCode === null) {
        cleanupError = `Process-tree cleanup could not be confirmed: ${failure}`;
        child.kill('SIGKILL');
      }
    } else {
      try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
        if (error.code !== 'ESRCH') { cleanupError = error.message; child.kill('SIGKILL'); }
      }
    }
  };
  const abort = () => { reason = 'interrupted'; void forceStop(); };
  const timer = timeoutMs > 0 ? setTimeout(() => { reason = 'timeout'; void forceStop(); }, timeoutMs) : undefined;
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  return { child, completion, forceStop };
}

export async function requireSuccess(handle, label) {
  const result = await handle.completion;
  if (result.reason || result.error || result.code !== 0) {
    throw new ProcessFailure(`${label}: ${result.reason ?? result.error ?? `exit ${result.code}`}`, result.reason ?? 'process-error');
  }
  return result;
}

export async function waitForReady(handle, { signal, timeoutMs = 20_000, healthPath = '/api/health', requireStatusOk = healthPath === '/api/health' } = {}) {
  let listener;
  let timer;
  let abort;
  try {
    const message = await Promise.race([
      new Promise((resolve, reject) => {
        listener = (value) => { if (value?.type === 'ready') resolve(value); };
        handle.child.on('message', listener);
        timer = setTimeout(() => reject(new ProcessFailure('Backend startup timed out', 'startup-timeout')), timeoutMs);
        abort = () => reject(new ProcessFailure('Backend startup interrupted', 'interrupted'));
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
      }),
      handle.completion.then((result) => { throw new ProcessFailure(`Backend exited before ready: ${JSON.stringify(result)}`, 'startup-error'); }),
    ]);
    const baseURL = `http://127.0.0.1:${message.port}`;
    const response = await fetch(`${baseURL}${healthPath}`, { signal: AbortSignal.any([AbortSignal.timeout(5_000), ...(signal ? [signal] : [])]) });
    if (!response.ok || (requireStatusOk && (await response.json()).status !== 'ok')) throw new ProcessFailure('Backend health check failed', 'startup-error');
    return { ...message, baseURL };
  } finally {
    clearTimeout(timer);
    if (listener) handle.child.off('message', listener);
    if (abort) signal?.removeEventListener('abort', abort);
  }
}

export async function stopServer(handle) {
  if (handle.child.connected) {
    try { handle.child.send({ type: 'shutdown' }, () => {}); } catch {}
  }
  let timer;
  const stopped = await Promise.race([
    handle.completion.then(() => true),
    new Promise((resolve) => { timer = setTimeout(() => resolve(false), 3_000); }),
  ]);
  clearTimeout(timer);
  if (!stopped) await handle.forceStop();
  return handle.completion;
}
