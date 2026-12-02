import test from 'node:test';
import assert from 'node:assert/strict';
import { pythonCandidates, resolvePython, npmInstallInvocation } from './platform.mjs';
import { createServer } from 'node:http';
import { listenLoopback } from './network.mjs';
import { EventEmitter } from 'node:events';

test('random HTTP ports are browser-safe and occupied ports are retried without a probe race', async () => {
  const server = createServer((request, response) => response.end('ok'));
  const address = await listenLoopback(server);
  try {
    assert.ok(address.port >= 20000);
    assert.equal(await fetch(`http://127.0.0.1:${address.port}`).then(r => r.text()), 'ok');
  } finally { server.closeAllConnections(); await new Promise(done => server.close(done)); }
  const fake = new EventEmitter();
  fake.address = () => ({ port: 23456 });
  let attempts = 0;
  await listenLoopback(fake, { listen: () => {
    queueMicrotask(() => { attempts++; if (attempts === 1) fake.emit('error', Object.assign(new Error('occupied'), { code: 'EADDRINUSE' })); else fake.emit('listening'); });
  } });
  assert.equal(attempts, 2);
  assert.equal(fake.listenerCount('error'), 0);
});

test('Python discovery supports python3 on macOS/Linux and the Windows py launcher', async () => {
  for (const platform of ['darwin', 'linux']) {
    assert.equal(pythonCandidates({ platform, env: {} })[0].command, 'python3');
    const seen = [];
    const python = await resolvePython({ platform, env: {}, probe: async (command, args) => {
      seen.push(command); assert.ok(args.includes('-c'));
      return { stdout: JSON.stringify({ executable: '/path with spaces/python3', version: [3, 12, 0], sqlite: '3' }) };
    } });
    assert.deepEqual(seen, ['python3']);
    assert.equal(python.command, '/path with spaces/python3');
  }
  const seen = [];
  const python = await resolvePython({ platform: 'win32', env: {}, probe: async (command, args) => {
    seen.push(command);
    if (command === 'python') throw new Error('not installed');
    assert.equal(args[0], '-3');
    return { stdout: JSON.stringify({ executable: 'C:\\Python Path\\python.exe', version: [3, 12, 0], sqlite: '3' }) };
  } });
  assert.deepEqual(seen, ['python', 'py']);
  assert.equal(python.command, 'C:\\Python Path\\python.exe');
});

test('explicit Python paths fail clearly without silently using a different interpreter', async () => {
  let count = 0;
  await assert.rejects(resolvePython({ env: { WHITEBOX_PYTHON: '/custom/python' }, probe: async command => {
    count++; assert.equal(command, '/custom/python'); throw new Error('sqlite3 missing');
  } }), /sqlite3 missing/);
  assert.equal(count, 1);
  await assert.rejects(resolvePython({ env: { WHITEBOX_PYTHON: '/custom/python' }, probe: async () => ({ stdout: JSON.stringify({ executable: '/custom/python', version: [2, 7, 18], sqlite: '3' }) }) }), /Python 3.8\+/);
});

test('npm installer invokes fixed arguments on all platforms without shell-quoting repository paths', () => {
  for (const platform of ['darwin', 'linux']) {
    assert.deepEqual(npmInstallInvocation({ platform, env: {} }), { command: 'npm', args: ['ci', '--include=dev', '--include=optional'] });
  }
  assert.deepEqual(npmInstallInvocation({ platform: 'win32', env: {} }), { command: 'cmd.exe', args: ['/d', '/s', '/c', 'npm.cmd ci --include=dev --include=optional'] });
  const npm = npmInstallInvocation({ platform: 'win32', env: { npm_execpath: 'C:\\Program Files\\nodejs\\npm-cli.js' } });
  assert.equal(npm.command, process.execPath);
  assert.equal(npm.args[0], 'C:\\Program Files\\nodejs\\npm-cli.js');
});
