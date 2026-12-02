import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { launch, waitForReady, stopServer } from './process.mjs';
import { repoRoot } from '../lib/config.mjs';

async function directory() {
  const path = resolve(repoRoot, '.whitebox-demo', 'lifecycle-tests', randomUUID());
  await mkdir(path, { recursive: true });
  return path;
}

test('readiness health check and graceful IPC shutdown release the port', async () => {
  const dir = await directory();
  const script = `const http=require('node:http'); const server=http.createServer((q,s)=>{s.setHeader('content-type','application/json');s.end(JSON.stringify({status:'ok'}));}).listen(0,'127.0.0.1',()=>process.send({type:'ready',port:server.address().port,pid:process.pid})); process.on('message',m=>{if(m.type==='shutdown')server.close(()=>process.exit(0));});`;
  const handle = launch(process.execPath, ['-e', script], { ipc: true, timeoutMs: 0, logFile: resolve(dir, 'server.log') });
  let url;
  try { url = (await waitForReady(handle)).baseURL; }
  finally { assert.equal((await stopServer(handle)).code, 0); }
  await assert.rejects(fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1_000) }));
});

async function terminatedTree(reason) {
  const dir = await directory();
  const controller = new AbortController();
  // The grandchild holds a TCP listener. A closed port proves tree cleanup, not just parent exit.
  const grandchild = `const http=require('node:http'); const s=http.createServer().listen(0,'127.0.0.1',()=>console.log(s.address().port)); setInterval(()=>{},1000);`;
  const script = `const {spawn}=require('node:child_process'); const c=spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:['ignore','pipe','inherit']}); c.stdout.on('data',d=>console.log(String(d).trim())); setInterval(()=>{},1000);`;
  const logFile = resolve(dir, 'tree.log');
  const handle = launch(process.execPath, ['-e', script], {
    signal: controller.signal, timeoutMs: reason === 'timeout' ? 2_000 : 0, logFile,
  });
  let port;
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      port = Number((await readFile(logFile, 'utf8').catch(() => '')).trim());
      if (port) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(port, 'Grandchild should start');
    if (reason === 'interrupted') controller.abort();
    const result = await handle.completion;
    assert.equal(result.reason, reason);
    await assert.rejects(fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(1_000) }));
  } finally { await handle.forceStop(); }
}

test('timeout terminates the process tree', { timeout: 15_000 }, () => terminatedTree('timeout'));
test('abort terminates the process tree', { timeout: 15_000 }, () => terminatedTree('interrupted'));
