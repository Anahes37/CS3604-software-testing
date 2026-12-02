import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
export async function writeGuide(root,result){
 const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
 await writeFile(resolve(root,'README.md'),`# 简化版课堂复现\n\n运行：${result.runId}\n\n自动结果：${result.passed} 通过，${result.failed} 失败。\n\n打开 [统一报告](index.html) 或 [截图流程](walkthrough.html)。原始运行产物位于 ${result.runRoot}。\n\n${result.screenshots.map((s,i)=>`${i+1}. [${s.title}](${s.file})`).join('\n')}\n\n本流程只展示真实覆盖与自动测试结果，不进行业务分块或人工预期登记。旧复现包保留为历史记录。\n`);
 await writeFile(resolve(root,'walkthrough.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>课堂复现</title><style>body{font:16px system-ui;max-width:1500px;margin:30px auto;background:#eef3f9}img{width:100%;border:1px solid #aab9cc}section{margin:30px 0}</style><h1>覆盖与自动测试结果</h1><p><a href="index.html">打开离线报告</a></p>${result.screenshots.map(s=>`<section><h2>${escape(s.title)}</h2><img src="${escape(s.file)}"></section>`).join('')}</html>`);
}
