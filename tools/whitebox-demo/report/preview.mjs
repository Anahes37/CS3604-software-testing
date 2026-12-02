import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export async function renderPlanPreview(config, plan) {
  const rows = config.source.split(/\r?\n/).map((line, index) => `<tr id="L${index + 1}"><td>${index + 1}</td><td><pre>${escape(line || ' ')}</pre></td></tr>`).join('');
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>测试运行计划</title><style>body{font:15px system-ui;margin:24px;color:#233247}main{display:grid;grid-template-columns:300px 1fr;gap:20px}article{overflow:auto;max-height:80vh;background:#f4f6f9}pre{font:13px/1.6 Consolas,monospace;margin:0}td{padding:1px 10px;vertical-align:top}li{margin:12px 0}.notice{background:#fff0cf;padding:14px}</style><h1>测试运行计划</h1><p class="notice">尚未执行测试，没有覆盖或测试结果。灰色源码不代表零覆盖。</p><main><aside><h2>测试清单</h2><ul>${plan.manifest.cases.map((item) => `<li>${escape(item.title)}<br><small>${escape(item.kind)} · not-run</small></li>`).join('')}</ul><p>Run: ${escape(plan.manifest.id)}</p><p>SHA-256: ${escape(config.sourceHash)}</p></aside><article><table>${rows}</table></article></main></html>`;
  const directory = resolve(plan.root, 'report'); await mkdir(directory, { recursive: true });
  const path = resolve(directory, 'index.html'); await writeFile(path, html); return path;
}
