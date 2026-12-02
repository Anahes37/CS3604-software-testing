import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { repoRoot, toolRoot } from './lib/config.mjs';
import { requireNode, resolvePython, npmInstallInvocation } from './lib/platform.mjs';

async function run(command, args, cwd) {
  const child = spawn(command, args, { cwd, stdio: 'inherit', windowsHide: true });
  await new Promise((accept, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => code === 0 ? accept() : reject(new Error(`${command}: ${signal ?? code}`)));
  });
}
async function check() {
  requireNode();
  console.log(`Node ${process.version}; ${process.platform}/${process.arch}`);
  const python = await resolvePython();
  console.log(`Python ${python.version.join('.')} (${python.command}); SQLite ${python.sqlite}`);
  const require = createRequire(resolve(toolRoot, 'package.json'));
  for (const dependency of ['esbuild', '@playwright/test', 'v8-to-istanbul']) require.resolve(dependency);
  for (const app of ['bookstack', 'prestashop', 'stackoverflow']) {
    const appRequire = createRequire(resolve(repoRoot, 'applications', app, 'package.json'));
    for (const dependency of ['express', 'better-sqlite3', 'vite']) appRequire.resolve(dependency);
    const Database = appRequire('better-sqlite3');
    const database = new Database(':memory:');
    try { database.prepare('SELECT 1').get(); } finally { database.close(); }
    console.log(`${app}: dependencies and native SQLite OK`);
  }
  const { chromium } = await import('@playwright/test');
  await access(chromium.executablePath());
  const browser = await chromium.launch({ headless: true });
  try { const page = await browser.newPage(); await page.setContent('<h1>Environment OK</h1>'); }
  finally { await browser.close(); }
  console.log('Chromium headless launch OK. Headed mode additionally requires a desktop display.');
}
try {
  requireNode();
  const options = process.argv.slice(2);
  if (options.some(value => !['--check', '--with-deps'].includes(value)) || (options.includes('--check') && options.includes('--with-deps'))) {
    throw new Error('Usage: node tools/whitebox-demo/setup.mjs [--check | --with-deps]');
  }
  if (!options.includes('--check')) {
    // Check Python before changing any installed packages.
    await resolvePython();
    const npm = npmInstallInvocation();
    for (const directory of [toolRoot, ...['bookstack', 'prestashop', 'stackoverflow'].map(app => resolve(repoRoot, 'applications', app))]) {
      console.log(`Installing locked dependencies: ${directory}`);
      await run(npm.command, npm.args, directory);
    }
    const require = createRequire(resolve(toolRoot, 'package.json'));
    await run(process.execPath, [require.resolve('@playwright/test/cli'), 'install', ...(options.includes('--with-deps') ? ['--with-deps'] : []), 'chromium'], toolRoot);
  }
  await check();
  console.log('Ready: node tools/whitebox-demo/cli.mjs serve --port 4100');
} catch (error) { console.error(error.message); process.exitCode = 1; }
