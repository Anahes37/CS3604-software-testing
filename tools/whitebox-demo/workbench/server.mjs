import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applications, appDefinition, walk, discover } from '../lib/applications.mjs';
import { createRunManager, RunRequestError } from './runs.mjs';
import { createManualManager } from './manual.mjs';
import { listenLoopback } from '../lib/network.mjs';
import { createHistoryStore } from './history.mjs';
import { loadCustomApplications, createCustomImporter } from '../lib/custom-applications.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const labels = { bookstack: 'BookStack', prestashop: 'PrestaShop', stackoverflow: 'Stack Overflow', keep: 'Keep', '12306': '12306', ctrip: 'Ctrip' };
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/client.mjs', ['client.mjs', 'text/javascript; charset=utf-8']],
  ['/highlight.mjs', ['highlight.mjs', 'text/javascript; charset=utf-8']],
  ['/reader.css', ['reader.css', 'text/css; charset=utf-8']],
  ['/state.mjs', ['state.mjs', 'text/javascript; charset=utf-8']],
  ['/results-client.mjs', ['results-client.mjs', 'text/javascript; charset=utf-8']],
  ['/history-client.mjs', ['history-client.mjs', 'text/javascript; charset=utf-8']],
  ['/coverage-view.mjs', ['../report/view-model.mjs', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/results.css', ['results.css', 'text/css; charset=utf-8']],
]);

async function sourceCatalog(id) {
  const app = appDefinition(id);
  const files = [...new Set((await Promise.all((app.custom?.sourceDirectories ?? ['backend', 'frontend']).map(part => walk(resolve(app.root, part), { includeDist: Boolean(app.custom) })))).flat())];
  const sources = files.filter(path => /\.(ts|tsx|js|jsx|cjs|mjs|py|html|css|scss|json)$/.test(path))
    .map(path => relative(app.root, path).split(sep).join('/'));
  return { app, sources, coverableSources: sources.filter(path => /\.(ts|tsx|js|cjs|mjs|py)$/.test(path) && !path.endsWith('.d.ts')) };
}

async function testCatalog(id) {
  const { app, tests } = await discover(id);
  const paths = (await walk(resolve(app.root, app.custom?.testDirectory ?? 'test')))
    .filter(path => /\.spec\.[cm]?[jt]s$/.test(path))
    .map(path => relative(app.root, path).split(sep).join('/'));
  const files = paths.map(path => {
    const cases = tests.filter(test => test.file === path);
    const error = !cases.length ? '未发现固定标题的 test 用例；动态或参数化标题暂不支持。'
      : new Set(cases.map(test => test.id)).size !== cases.length ? '同一文件存在重复标题，暂不能唯一选择用例。' : null;
    return { path, tests: cases, error };
  });
  return { app, files };
}

async function jsonBody(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new RunRequestError(415, '请求必须使用 application/json。');
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > 131072) throw new RunRequestError(413, '评测选择过大。');
  }
  try { return JSON.parse(body); } catch { throw new RunRequestError(400, '无效的 JSON 请求。'); }
}

/** Loopback workbench; execution writes only new isolated run directories. */
export async function startWorkbench({ port = 0, historyOptions = {}, customOptions = {} } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('端口必须是 0–65535 的整数。');
  await loadCustomApplications(applications, customOptions.file);
  const importApplication = createCustomImporter(applications, customOptions);
  const runs = createRunManager();
  const manual = createManualManager();
  const history = createHistoryStore({ ...historyOptions, isActive: (application, id) => {
    const current = runs.current(application).run;
    return current?.runId === id && current.busy;
  } });
  const server = createServer(async (request, response) => {
    const send = (status, type, body, headers = {}) => {
      response.writeHead(status, {
        'Content-Type': type, 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        ...headers,
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    };
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      const origin = `http://127.0.0.1:${server.address().port}`;
      if (request.headers.host !== new URL(origin).host) return send(403, 'text/plain; charset=utf-8', '仅允许本地工作台地址。');
      if (request.method === 'POST' && ['/api/runs', '/api/stop', '/api/report', '/api/manual/start', '/api/manual/stop', '/api/applications/import'].includes(url.pathname)) {
        if (request.headers.origin && request.headers.origin !== origin) return send(403, 'text/plain; charset=utf-8', '请从本地工作台提交评测。');
        const body = await jsonBody(request);
        if (url.pathname === '/api/applications/import') {
          try { return send(202, 'application/json; charset=utf-8', JSON.stringify(await importApplication(body))); }
          catch (error) { throw new RunRequestError(400, error.message); }
        }
        const result = url.pathname === '/api/manual/start' ? manual.start(body) : url.pathname === '/api/manual/stop' ? await manual.stop(body?.id) : url.pathname === '/api/runs' ? await runs.start(body) : url.pathname === '/api/stop' ? runs.stop(body?.id) : await history.exportReport(body?.application, body?.runId);
        return send(202, 'application/json; charset=utf-8', JSON.stringify(result));
      }
      if (!['GET', 'HEAD'].includes(request.method)) {
        response.setHeader('Allow', 'GET, HEAD');
        return send(405, 'text/plain; charset=utf-8', '不支持此请求方法。');
      }
      if (url.pathname === '/api/manual') return send(200, 'application/json; charset=utf-8', JSON.stringify({ session: manual.current() }));
      if (url.pathname === '/api/applications') {
        await loadCustomApplications(applications, customOptions.file);
        return send(200, 'application/json; charset=utf-8', JSON.stringify({
          applications: Object.entries(applications).map(([id, app]) => ({
            id, name: app.label ?? labels[id] ?? id, adapter: app.adapter, root: `applications/${id}`, source: app.source,
            custom: Boolean(app.custom), testDirectory: app.custom?.testDirectory ?? 'test',
          })),
        }));
      }
      if (url.pathname === '/api/run') {
        const id = url.searchParams.get('app');
        if (!Object.hasOwn(applications, id)) return send(400, 'text/plain; charset=utf-8', '请选择有效的应用。');
        return send(200, 'application/json; charset=utf-8', JSON.stringify(runs.current(id)));
      }
      if (url.pathname === '/api/results') {
        const id = url.searchParams.get('app');
        if (!Object.hasOwn(applications, id)) return send(400, 'text/plain; charset=utf-8', '请选择有效的应用。');
        const result = await runs.results(id, url.searchParams.get('id'));
        return send(200, 'application/json; charset=utf-8', JSON.stringify(result));
      }
      if (url.pathname === '/api/history') {
        return send(200, 'application/json; charset=utf-8', JSON.stringify(await history.list(url.searchParams.get('app'))));
      }
      if (url.pathname === '/api/history-results') {
        const result = await history.results(url.searchParams.get('app'), url.searchParams.get('run'));
        return send(200, 'application/json; charset=utf-8', JSON.stringify(result));
      }
      if (url.pathname === '/api/report') {
        const id = url.searchParams.get('run');
        const html = await history.report(url.searchParams.get('app'), id, url.searchParams.get('export'));
        return send(200, 'text/html; charset=utf-8', html, {
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'none'; sandbox allow-scripts",
          ...(url.searchParams.get('download') === '1' ? { 'Content-Disposition': `attachment; filename="whitebox-${id}.html"` } : {}),
        });
      }
      if (['/api/sources', '/api/source', '/api/tests', '/api/test-source'].includes(url.pathname)) {
        const id = url.searchParams.get('app');
        if (!Object.hasOwn(applications, id)) return send(400, 'text/plain; charset=utf-8', '请选择有效的应用。');
        const isTest = url.pathname.startsWith('/api/test');
        const catalog = isTest ? await testCatalog(id) : await sourceCatalog(id);
        const { app } = catalog;
        if (url.pathname === '/api/tests') {
          return send(200, 'application/json; charset=utf-8', JSON.stringify({ application: id, files: catalog.files }));
        }
        const sources = isTest ? catalog.files.map(file => file.path) : catalog.sources;
        if (url.pathname === '/api/sources') {
          return send(200, 'application/json; charset=utf-8', JSON.stringify({ application: id, sources, coverableSources: catalog.coverableSources }));
        }
        const path = url.searchParams.get('path');
        if (!sources.includes(path)) return send(404, 'text/plain; charset=utf-8', isTest ? '文件不在当前应用的测试文件目录中。' : '文件不在当前应用的源码目录中。');
        // Do not follow a file link outside the selected application.
        const root = await realpath(app.root);
        const full = await realpath(resolve(app.root, path));
        const local = relative(root, full);
        if (isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`)) {
          return send(403, 'text/plain; charset=utf-8', '文件不在当前应用的源码目录中。');
        }
        const content = await readFile(full, 'utf8');
        return send(200, 'application/json; charset=utf-8', JSON.stringify({ application: id, path, content }));
      }
      const asset = assets.get(url.pathname);
      if (!asset) return send(404, 'text/plain; charset=utf-8', '未找到资源。');
      send(200, asset[1], await readFile(resolve(here, asset[0])));
    } catch (error) {
      if (error instanceof RunRequestError) return send(error.status, 'text/plain; charset=utf-8', error.message);
      send(500, 'text/plain; charset=utf-8', '工作台加载失败，请重试。');
    }
  });
  await listenLoopback(server, { port });
  const shutdown = async () => {
    await Promise.all([runs.close(), manual.close(), importApplication.close()]);
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  };
  server.on('close', () => { void runs.close(); void manual.close(); void importApplication.close(); });
  return { server, url: `http://127.0.0.1:${server.address().port}`, shutdown };
}

export async function serveWorkbench(args = []) {
  if (args.length && (args.length !== 2 || args[0] !== '--port' || !/^\d+$/.test(args[1]))) {
    throw new Error('用法：serve [--port <0–65535>]');
  }
  const { server, url, shutdown } = await startWorkbench({ port: args.length ? Number(args[1]) : 0 });
  console.log(`白盒测试工作台：${url}`);
  console.log('请在浏览器中打开此地址；按 Ctrl+C 停止。');
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    console.log('正在停止评测并清理进程…');
    try { await shutdown(); }
    finally {process.off('SIGINT', stop);process.off('SIGTERM', stop);}
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  return server;
}
