import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { repoRoot, toolRoot } from '../lib/config.mjs';
import { launch } from '../runner/process.mjs';
import { writeGuide } from './guide.mjs';

const id=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
const root=resolve(repoRoot,'.whitebox-demo/rehearsals',id);
await mkdir(resolve(root,'screenshots'),{recursive:true});
const summary={id,status:'running',screenshots:[]};
let runId;
if(process.argv[2]==='--run'&&/^[A-Za-z0-9_-]+$/.test(process.argv[3]??'')) runId=process.argv[3];
else if(process.argv.length>2) throw new Error('Usage: rehearsal/run.mjs [--run <run-id>]');
else {
 const env={...process.env};delete env.NODE_V8_COVERAGE;delete env.NODE_OPTIONS;
 const handle=launch(process.execPath,[resolve(toolRoot,'cli.mjs'),'run'],{cwd:repoRoot,env,logFile:resolve(root,'run.log'),timeoutMs:180000});
 handle.child.stdout.on('data',data=>process.stdout.write(data));
 handle.child.stderr.on('data',data=>process.stderr.write(data));
 const completion=await handle.completion;assert.equal(completion.code,1,'The retention assertion should fail.');
 const log=await readFile(resolve(root,'run.log'),'utf8');
 runId=/Run: \.whitebox-demo[\\/]runs[\\/]([A-Za-z0-9_-]+)/.exec(log)?.[1];
}
assert.ok(runId,'No run found');
const runRoot=resolve(repoRoot,'.whitebox-demo/runs',runId);
const manifest=JSON.parse(await readFile(resolve(runRoot,'manifest.json'),'utf8'));
assert.equal(manifest.cases.filter(c=>c.status==='passed').length,7);
assert.equal(manifest.cases.filter(c=>c.status==='failed').length,1);
assert.ok(manifest.cases.every(c=>c.coverage.status==='collected'&&c.cleanup.backendStopped));
summary.runId=runId;summary.runRoot=relative(root,runRoot).replaceAll('\\','/');
await copyFile(resolve(runRoot,'report/index.html'),resolve(root,'index.html'));
const browser=await chromium.launch({headless:true});
try {
 const page=await browser.newPage({viewport:{width:1800,height:1100},deviceScaleFactor:1});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(pathToFileURL(resolve(root,'index.html')).href);
 async function shot(name,title){await page.screenshot({path:resolve(root,'screenshots',name+'.png'),fullPage:true});summary.screenshots.push({file:'screenshots/'+name+'.png',title});console.log('Screenshot: '+name);}
 await shot('01-automatic-failure','新增测试：自动断言失败，覆盖没有增量');
 assert.match(await page.locator('#test-result').innerText(),/Expected/);
 await page.getByRole('button',{name:'打开测试源码'}).click();await shot('02-test-source','失败测试源码与真实断言');await page.locator('#close-snapshot').click();
 const requirement=manifest.configuration.project.requirements;
 await page.locator('#reference-links').getByRole('button',{name:requirement,exact:true}).click();await shot('03-requirements','需求原文快照');await page.locator('#close-snapshot').click();
 await page.locator('[data-case="favorite-open"]').click();await shot('04-existing-result','原有测试的自动通过结果');
 await page.locator('#mode').selectOption('baseline');await shot('05-baseline','已有测试合并覆盖');
 await page.locator('[data-case="shelf-delete-control"]').click();await page.locator('#mode').selectOption('compare');
 assert.ok(await page.locator('tr.new').count()>0);await page.locator('#next-new').click();await shot('06-new-lines','新增测试自动计算的覆盖增量');
 await page.locator('[data-case="anonymous-home"]').click();await page.locator('#mode').selectOption('case');await shot('07-anonymous','匿名用例的单测试覆盖与自动结果');
 await page.locator('[data-case="recent-retains-favorite"]').click();await page.locator('#mode').selectOption('compare');
 await page.locator('#line-number').fill('211');await page.locator('#jump').click();await shot('08-line-location','通过行号定位源码，未配置业务分块');
 const failed=manifest.cases.find(c=>c.status==='failed');
 for(const [i,image] of (await page.locator('#test-result img').all()).entries()) {await image.screenshot({path:resolve(root,'screenshots',`09-failure-${i+1}.png`)});summary.screenshots.push({file:`screenshots/09-failure-${i+1}.png`,title:'Playwright 自动保留的失败页面'});}
 assert.deepEqual(errors,[]);summary.status='completed';summary.passed=7;summary.failed=1;summary.failedCase=failed.id;
}finally{await browser.close();await writeFile(resolve(root,'summary.json'),JSON.stringify(summary,null,2)+'\n');}
await writeGuide(root,summary);
console.log('Rehearsal: '+root);
