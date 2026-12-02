import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, symlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { startWorkbench } from './server.mjs';
import { repoRoot, toolRoot } from '../lib/config.mjs';
import { applications, discover } from '../lib/applications.mjs';

async function fixture(adapter) {
  const directory = resolve(repoRoot, '.whitebox-demo/custom-tests', randomUUID(), 'project with spaces');
  await Promise.all(['service','web','specs'].map(part => mkdir(resolve(directory, part), { recursive: true })));
  await writeFile(resolve(directory,'web/index.html'), '<h1>Custom application</h1><button>Toggle</button><p id="value">Original</p><script src="/app.js"></script>');
  await writeFile(resolve(directory,'web/app.js'), "document.querySelector('button').onclick=()=>{document.querySelector('#value').textContent='Changed';};\nfunction unused(){return 'uncovered';}\n");
  await writeFile(resolve(directory,'specs/custom.spec.ts'), `import {test,expect} from '@playwright/test';
test('Custom: open application',async({page})=>{await page.goto('/');await expect(page.getByRole('heading')).toHaveText('Custom application');});
test('Custom: toggle description',async({page})=>{await page.goto('/');await page.getByRole('button',{name:'Toggle'}).click();await expect(page.locator('#value')).toHaveText('Changed');});
test('Custom: assertion failure keeps coverage',async({page})=>{await page.goto('/');await expect(page.locator('#value')).toHaveText('Wrong',{timeout:100});});
`);
  if (adapter === 'node') {
    await symlink(resolve(toolRoot,'node_modules'),resolve(directory,'node_modules'),process.platform==='win32'?'junction':'dir');
    await writeFile(resolve(directory,'service/source.ts'), `import {createServer} from 'node:http';
import {TraceMap} from '@jridgewell/trace-mapping';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
const data: string=process.env.APP_DATA_DIR!;mkdirSync(data,{recursive:true});writeFileSync(resolve(data,'created.txt'),'isolated');
new TraceMap({version:3,sources:[],names:[],mappings:''});
createServer((request,response)=>{
 if(request.url==='/health'){response.end('healthy');return;}
 const file=request.url==='/'?'index.html':'app.js';
 response.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':'text/html');
 response.end(readFileSync(resolve('web',file)));
}).listen(Number(process.env.PORT),process.env.HOST);
`);
    await build({ entryPoints: [resolve(directory,'service/source.ts')], outfile: resolve(directory,'service/server.cjs'), platform: 'node', format: 'cjs', sourcemap: 'linked', sourcesContent: true });
  } else {
    await writeFile(resolve(directory,'service/main.py'), `import os
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
data = Path(os.environ['APP_DATA_DIR'])
data.mkdir(exist_ok=True)
(data / 'created.txt').write_text('isolated')
class Web(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(Path.cwd() / 'web'), **kwargs)
    def do_GET(self):
        if self.path == '/health':
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'healthy')
        else:
            super().do_GET()
ThreadingHTTPServer((os.environ['HOST'], int(os.environ['PORT'])), Web).serve_forever()
`);
  }
  return { directory, name: `Imported ${adapter}`, adapter,
    entry: adapter === 'node' ? 'service/server.cjs' : 'service/main.py', source: adapter === 'node' ? 'service/source.ts' : 'service/main.py',
    sourceDirectories: ['service','web'], frontendDirectory: 'web', testDirectory: 'specs', healthPath: '/health', dataEnvironment: 'APP_DATA_DIR', isolatedData: true };
}
async function post(url,path,body) {
  return fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
}
async function wait(read,predicate) {
  const deadline=Date.now()+60000;
  while(Date.now()<deadline){const value=await read();if(predicate(value))return value;await delay(40);}
  throw new Error('Timed out');
}
async function hashes(directory) {
  const {walk}=await import('../lib/applications.mjs');
  const output={};for(const file of await walk(directory,{includeDist:true}))output[file]=createHash('sha256').update(await readFile(file)).digest('hex');return output;
}

test('custom import checks paths and startup, preserves projects, supports Node maps/Python coverage and history', {timeout:120000}, async()=>{
  const file=resolve(repoRoot,'.whitebox-demo/custom-tests',randomUUID(),'registry.json');
  const service=await startWorkbench({customOptions:{file}});
  const ids=[];
  try {
    for(const adapter of ['node','python']){
      const input=await fixture(adapter),before=await hashes(input.directory);
      for(const body of [{...input,entry:'../outside.js'},{...input,isolatedData:false},{...input,dataEnvironment:'PORT'}])assert.equal((await post(service.url,'/api/applications/import',body)).status,400);
      const response=await post(service.url,'/api/applications/import',input);
      assert.equal(response.status,202,await response.clone().text());
      const imported=await response.json();ids.push(imported.id);
      assert.equal(imported.tests,3);
      assert.ok((await fetch(service.url+'/api/applications').then(r=>r.json())).applications.some(app=>app.id===imported.id&&app.custom));
      const catalog=await discover(imported.id);
      const runResponse=await post(service.url,'/api/runs',{application:imported.id,headed:process.env.WHITEBOX_TEST_CUSTOM_HEADED==='1',sources:[input.source,'web/app.js'],tests:catalog.tests.map((test,index)=>({id:test.id,kind:index?'demo':'baseline'}))});
      assert.equal(runResponse.status,202);
      const run=await wait(()=>fetch(`${service.url}/api/run?app=${encodeURIComponent(imported.id)}`).then(r=>r.json()).then(d=>d.run),run=>run&&!run.busy);
      assert.equal(run.status,'completed-with-failures',JSON.stringify(run));
      assert.deepEqual(run.cases.map(test=>test.status),['passed','passed','failed']);
      const manifest=JSON.parse(await readFile(resolve(repoRoot,run.directory,'manifest.json'),'utf8'));
      assert.equal(manifest.coverage.groups.all.status,'complete');
      for(const item of manifest.cases){assert.equal(item.cleanup.backendStopped,true);assert.deepEqual(item.coverage.missingSources,[]);}
      const results=await fetch(`${service.url}/api/results?app=${encodeURIComponent(imported.id)}&id=${run.id}`);
      assert.equal(results.status,200,await results.clone().text());
      const model=(await results.json()).model;
      assert.equal(model.requirements,null);
      assert.ok(model.cases[2].images.length>0);
      assert.ok(model.cases[0].coverage.files.some(file=>file.sourcePath.endsWith(input.source)&&file.lines.some(line=>line.hits>0)));
      const manual=await post(service.url,'/api/manual/start',{application:imported.id}).then(r=>r.json());
      const ready=await wait(()=>fetch(service.url+'/api/manual').then(r=>r.json()).then(d=>d.session),value=>value.status!=='starting');
      assert.equal(ready.status,'ready',JSON.stringify(ready));
      assert.equal((await fetch(ready.url)).status,200);
      assert.notEqual(ready.url,manifest.cases[0].backend.baseURL);
      await post(service.url,'/api/manual/stop',{id:manual.id});
      await assert.rejects(fetch(ready.url));
      assert.deepEqual(await hashes(input.directory),before);
      const restored=await startWorkbench({customOptions:{file}});
      try {
        assert.ok((await fetch(restored.url+'/api/applications').then(r=>r.json())).applications.some(app=>app.id===imported.id));
        assert.equal((await fetch(`${restored.url}/api/history-results?app=${encodeURIComponent(imported.id)}&run=${run.runId}`)).status,200);
      } finally {await restored.shutdown();}
    }
  }finally{await service.shutdown();for(const id of ids)delete applications[id];}
});

test('browser registers an application and imports tests from a configured directory', {timeout:60000}, async()=>{
  const input=await fixture('node');
  const file=resolve(repoRoot,'.whitebox-demo/custom-tests',randomUUID(),'registry.json');
  const {url,shutdown}=await startWorkbench({customOptions:{file}});
  const browser=await chromium.launch();let id;
  try {
    const page=await browser.newPage();await page.goto(url);
    await page.locator('#add-application').click();
    for(const [key,value] of Object.entries(input)){
      if(key==='isolatedData')await page.locator('[name=isolatedData]').check();
      else if(key==='adapter')await page.locator('[name=adapter]').selectOption(value);
      else await page.locator(`#application-form [name=${key}]`).fill(Array.isArray(value)?value.join(','):value);
    }
    await page.locator('#check-application').click();
    await page.waitForFunction(()=>document.getElementById('application-import-status').textContent.includes('接入检查通过'));
    await page.locator('#close-application-dialog').click();
    const card=page.getByRole('button',{name:/Imported node/});id=await card.getAttribute('data-app');await card.click();
    await page.locator('#open-import').click();await page.locator('input[value="specs/custom.spec.ts"]').check();await page.locator('#confirm-import').click();
    assert.equal(await page.locator('#test-list li').count(),3);
    await page.getByRole('button',{name:'查看源码',exact:true}).first().click();
    await page.waitForFunction(()=>document.getElementById('code-lines').textContent.includes('Custom: open application'));
    assert.match(await page.locator('#code-lines').textContent(),/Custom: open application/);
  }finally{await browser.close();await shutdown();if(id)delete applications[id];}
});

test('failed startup is not registered and reports logs without modifying the original project', {timeout:30000}, async()=>{
  const input=await fixture('node');
  await writeFile(resolve(input.directory,input.entry),"throw new Error('custom startup failed');");
  const before=await hashes(input.directory);
  const file=resolve(repoRoot,'.whitebox-demo/custom-tests',randomUUID(),'registry.json');
  const {url,shutdown}=await startWorkbench({customOptions:{file}});
  try {
    const count=Object.keys(applications).length;
    const response=await post(url,'/api/applications/import',input);
    assert.equal(response.status,400);
    assert.match(await response.text(),/接入启动检查失败/);
    assert.equal(Object.keys(applications).length,count);
    await assert.rejects(readFile(file),{code:'ENOENT'});
    assert.deepEqual(await hashes(input.directory),before);
  }finally{await shutdown();}
});
