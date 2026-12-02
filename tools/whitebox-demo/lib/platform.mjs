import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export function pythonCandidates({ platform = process.platform, env = process.env } = {}) {
  if (env.WHITEBOX_PYTHON) return [{ command: env.WHITEBOX_PYTHON, args: [] }];
  return platform === 'win32'
    ? [{ command: 'python', args: [] }, { command: 'py', args: ['-3'] }, { command: 'python3', args: [] }]
    : [{ command: 'python3', args: [] }, { command: 'python', args: [] }];
}

/** Probe the interpreter once per caller, including SQLite; never invoke a shell. */
export async function resolvePython({ platform = process.platform, env = process.env, probe = exec } = {}) {
  const errors = [];
  for (const candidate of pythonCandidates({ platform, env })) {
    try {
      const { stdout } = await probe(candidate.command, [...candidate.args, '-c',
        'import sys, sqlite3, json; print(json.dumps({"executable":sys.executable,"version":list(sys.version_info[:3]),"sqlite":sqlite3.sqlite_version}))'],
      { env, windowsHide: true, timeout: 10000, maxBuffer: 65536 });
      const info = JSON.parse(stdout.trim());
      if (info.version[0] !== 3 || info.version[1] < 8) throw new Error('Python 3.8+ required');
      if (!info.executable || !info.sqlite) throw new Error('Missing executable or SQLite');
      // Use the resolved absolute executable, including when discovered via py -3.
      return { command: info.executable, args: [], version: info.version, sqlite: info.sqlite };
    } catch (error) { errors.push(`${candidate.command}: ${error.message}`); }
  }
  throw new Error(`找不到带 sqlite3 的 Python 3.8+。请安装完整 Python，或设置 WHITEBOX_PYTHON 为解释器路径。\n${errors.join('\n')}`);
}

export function requireNode() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 12)) throw new Error('Node.js 22.12+ is required.');
}

export function npmInstallInvocation({ platform = process.platform, env = process.env } = {}) {
  const args = ['ci', '--include=dev', '--include=optional'];
  if (env.npm_execpath?.endsWith('npm-cli.js')) return { command: process.execPath, args: [env.npm_execpath, ...args] };
  if (platform === 'win32') return { command: env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', 'npm.cmd ci --include=dev --include=optional'] };
  return { command: 'npm', args };
}
