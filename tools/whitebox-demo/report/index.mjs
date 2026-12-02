import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { buildReportModel } from './model.mjs';
export function embeddedJson(data) { return JSON.stringify(data).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029'); }
export async function renderReport(root, { outputDirectory = resolve(root, 'report'), exclusive = false } = {}) {
  const model = await buildReportModel(root);
  const here = dirname(fileURLToPath(import.meta.url));
  const [css, script] = await Promise.all([readFile(resolve(here,'style.css'),'utf8'),build({entryPoints:[resolve(here,'client.mjs')],bundle:true,write:false,format:'iife',target:'es2022'})]);
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>白盒测试覆盖</title><style>${css}</style><body><header><h1>代码覆盖与自动测试结果</h1><p id="run-info"></p></header><div id="issues"></div><div class="workspace"><aside><h2>测试用例</h2><nav id="case-list"></nav><p id="scope">覆盖包含用例准备阶段，仅采集后端。</p></aside><main><div class="toolbar"><select id="mode"><option value="case">单个测试</option><option value="baseline">已有测试合并</option><option value="compare">新增测试对比</option><option value="all">全部测试合并</option></select><select id="source-select"></select><input id="line-number" type="number" min="1" placeholder="行号"><button id="jump">定位</button><button id="next-new">定位新增行</button></div><p id="coverage-summary"></p><p id="lesson"></p><p>绿色：已覆盖　蓝色：新增覆盖　红色：未覆盖　灰色：非统计行　斜纹：数据不足</p><p>“范围未全命中”根据 V8 范围计数自动计算，不等同于完整条件/分支覆盖。</p><div class="source-scroll"><table><thead><tr><th>行</th><th>命中</th><th>源码快照</th><th>范围</th></tr></thead><tbody id="source-lines"></tbody></table></div><h3>源文件快照</h3><div id="reference-links"></div></main><aside><h2>自动测试结果</h2><div id="test-result"></div></aside></div><dialog id="snapshot-dialog"><button id="close-snapshot">关闭</button><h3 id="snapshot-title"></h3><pre id="snapshot-content"></pre></dialog><script id="report-data" type="application/json">${embeddedJson(model)}</script><script>${script.outputFiles[0].text.replaceAll('</script','<\\/script')}</script></body></html>`;
  await mkdir(outputDirectory,{recursive:true}); const path=resolve(outputDirectory,'index.html'); await writeFile(path,html,{flag:exclusive?'wx':'w'}); return {path,issues:model.issues};
}
