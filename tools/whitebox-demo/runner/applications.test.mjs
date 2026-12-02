import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { discover, selectedConfiguration, applications } from '../lib/applications.mjs';
import { repoRoot, toolRoot } from '../lib/config.mjs';
import { resolvePython } from '../lib/platform.mjs';
import { launch } from './process.mjs';
import { convertScript, mergeFiles } from './portable-coverage.mjs';

test('all six applications expose source and test selections',async()=>{
 for(const name of Object.keys(applications)){
  const catalog=await discover(name);assert.ok(catalog.sources.length>0);assert.ok(catalog.tests.length>0);
  const config=await selectedConfiguration(name,{sources:[catalog.sources[0]],tests:[catalog.tests[0].id]});
  assert.equal(config.cases.length,1);assert.ok(config.cases[0].sourcePath.startsWith(`applications/${name}/test/`));
 }
 await assert.rejects(()=>discover('../bookstack'),/Unknown application/);
 await assert.rejects(()=>selectedConfiguration('keep',{sources:['../bookstack/backend/src/app.ts'],tests:['bad']}),/not an application source/);
 const c=await discover('keep');await assert.rejects(()=>selectedConfiguration('keep',{sources:['frontend/app.js'],tests:[c.tests[0].id],newTests:[c.tests[0].id]}),/selected twice/);
});
test('normalized coverage merges counts and rejects different source versions',()=>{
 const f={sourcePath:'sample.py',sourceHash:'a',lines:[{line:1,hits:2},{line:2,hits:0}],branches:[]};
 assert.deepEqual(mergeFiles([{files:[f]},{files:[f]}])[0].lines,[{line:1,hits:4},{line:2,hits:0}]);
 assert.throws(()=>mergeFiles([{files:[f]},{files:[{...f,sourceHash:'b'}]}]),/different source versions/);
});
test('V8 offsets identify an unexecuted function in browser JavaScript',async()=>{
 const { chromium }=await import('@playwright/test');const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage();await page.coverage.startJSCoverage({reportAnonymousScripts:true});
  const source='function unused() { return 1; }\nfunction used() { return 2; }\nused();\n';
  await page.addScriptTag({content:source});const script=(await page.coverage.stopJSCoverage()).find(s=>s.source===source);assert.ok(script);
  const path='fixture.js';const {createHash}=await import('node:crypto');const snapshots=new Map([[path,{text:source,hash:createHash('sha256').update(source).digest('hex')}]]);
  const files=await convertScript(script,{path,source},snapshots);
  assert.equal(files[0].lines.find(l=>l.line===1).hits,0);assert.ok(files[0].lines.find(l=>l.line===3).hits>0);
 }finally{await browser.close();}
});
test('Python instrumentation captures HTTP worker branches and exits cleanly',async()=>{
 const directory=resolve(repoRoot,'.whitebox-demo/adapter-tests',randomUUID());const root=resolve(directory,'app');await mkdir(resolve(root,'backend'),{recursive:true});
 await writeFile(resolve(root,'backend/server.py'),`from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer\nclass Handler(BaseHTTPRequestHandler):\n    def do_GET(self):\n        if self.path == '/visited':\n            result = b'visited'\n        else:\n            result = b'unvisited'\n        self.send_response(200)\n        self.end_headers()\n        self.wfile.write(result)\n`);
 const python=await resolvePython();
 const handle=launch(python.command,[...python.args,resolve(toolRoot,'runner/python-entry.py'),root,directory],{logFile:resolve(directory,'server.log'),env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'},timeoutMs:15000});
 async function read(name){for(let i=0;i<150;i++){try{return JSON.parse(await readFile(resolve(directory,name),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}await delay(30);}throw new Error('Timed out: '+name);}
 try{
  const ready=await read('ready.json');await (await fetch(`http://127.0.0.1:${ready.port}/visited`)).text();await writeFile(resolve(directory,'flush'),'');
  const data=await read('python-coverage.json');const lines=data[0].lines;
  assert.ok(lines.find(l=>l.line===5).hits>0);assert.equal(lines.find(l=>l.line===7).hits,0);assert.match(data[0].sha256,/^[a-f0-9]{64}$/);
 }finally{await writeFile(resolve(directory,'shutdown'),'');const done=await handle.completion;assert.equal(done.code,0);}
});
