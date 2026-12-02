import { mkdir, readFile, writeFile, cp } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { repoRoot, toolRoot, repositoryPath } from '../lib/config.mjs';
import { walk } from '../lib/applications.mjs';
import { createPlan } from './plan.mjs';
import { buildApplication, buildCase } from './build.mjs';
import { launch, waitForReady, stopServer } from './process.mjs';
import { createCoverageContext, flushCoverage, collectCaseCoverage } from './coverage.mjs';
import { collectPortable, aggregatePortable, json } from './portable-coverage.mjs';
import { resolvePython } from '../lib/platform.mjs';
import { startCustomApplication, flushCustomPython } from './custom-runtime.mjs';
import { renderReport } from '../report/index.mjs';

const slash=s=>s.replaceAll('\\','/');
async function waitFile(path,handle,signal,timeout=20000){
 const start=Date.now();while(Date.now()-start<timeout){if(signal.aborted)throw new Error('Interrupted');try{return JSON.parse(await readFile(path,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(handle.child.exitCode!==null||handle.child.signalCode)throw new Error('Application exited; see server.log');await delay(40);
 }throw new Error('Timed out waiting for '+path);
}
function environment(){const env={...process.env};for(const k of Object.keys(env))if(k.startsWith('WHITEBOX_')||['DATABASE_URL','NODE_V8_COVERAGE','NODE_OPTIONS','LINGCORE_STATE_FILE','PORT','HOST'].includes(k))delete env[k];return env;}
async function snapshotCode(config,plan){
 for(const part of (config.project.custom?.sourceDirectories ?? ['backend','frontend']))for(const full of await walk(repositoryPath(config.project.application+'/'+part),{includeDist:Boolean(config.project.custom)})){
  if(!/\.(py|js|cjs|mjs|ts|tsx)$/.test(full))continue;
  const path=slash(relative(repoRoot,full));if(plan.manifest.sources.some(s=>s.path===path))continue;
  const text=await readFile(full,'utf8'),snapshot='snapshots/'+path;await mkdir(dirname(resolve(plan.root,snapshot)),{recursive:true});await writeFile(resolve(plan.root,snapshot),text);
  plan.manifest.sources.push({path,snapshot,sha256:createHash('sha256').update(text).digest('hex')});
 }
}
export async function runApplication(config,{signal,onUpdate,manageSignals=true,headed=false}={}){
 const plan=await createPlan(config),records=new Map();
 const save=async()=>{await json(resolve(plan.root,'manifest.json'),plan.manifest);onUpdate?.(structuredClone(plan.manifest));};
 const controller=new AbortController(),interrupt=()=>controller.abort();
 signal?.addEventListener('abort',interrupt,{once:true});if(signal?.aborted)interrupt();
 if(manageSignals){process.on('SIGINT',interrupt);process.on('SIGTERM',interrupt);}
 const project=config.project,application=repositoryPath(project.application);let build,context,python;
 plan.manifest.browserMode=headed?'headed':'headless';
 plan.manifest.coverageScope='Selected code; backend and Chromium page JavaScript; includes test setup. Python: executable line tracing; JS/TS: native V8 ranges. Browser popups/workers are outside this scope.';
 console.log('Run: '+plan.relativeRoot);
 try{
  plan.manifest.status='building';if(project.adapter==='python')python=await resolvePython();await snapshotCode(config,plan);await save();
  if(controller.signal.aborted)throw new Error('Interrupted');
  if(project.adapter==='typescript'){build=await buildApplication(config,plan,controller.signal);const backendSource=project.application+'/backend/src/app.ts';
   context=await createCoverageContext({...config,project:{...project,source:backendSource}},plan,build);
  }
  plan.manifest.status='running';await save();
  for(const item of plan.manifest.cases){
   if(controller.signal.aborted)break;
   const directory=resolve(plan.root,'cases',item.id);await mkdir(resolve(directory,'coverage/raw'),{recursive:true});
   item.status='running';item.coverage={status:'collecting'};item.startedAt=new Date().toISOString();await save();
   let server,testProcess,ready,backend,runtime;let frontendRoot=project.adapter==='typescript'?resolve(plan.root,'build/frontend/dist'):resolve(application,'frontend');
   try{
    await buildCase(config,item,directory);
    if(controller.signal.aborted)throw new Error('Interrupted');
    if(project.custom){
     runtime=await startCustomApplication(config.catalog.app,directory,{coverage:true,signal:controller.signal});
     server=runtime.handle;ready=runtime.ready;frontendRoot=runtime.frontendRoot;
    }else if(project.adapter==='python'){
     const isolated=resolve(directory,'application');await mkdir(isolated,{recursive:true});
     for(const part of ['backend','frontend'])await cp(resolve(application,part),resolve(isolated,part),{recursive:true,filter:p=>!p.split(/[\\/]/).some(n=>['__pycache__','node_modules','.data'].includes(n))});
     server=launch(python.command,[...python.args,resolve(toolRoot,'runner/python-entry.py'),isolated,directory],{cwd:isolated,env:{...environment(),PYTHONDONTWRITEBYTECODE:'1'},logFile:resolve(directory,'server.log'),timeoutMs:0});
     ready=await waitFile(resolve(directory,'ready.json'),server,controller.signal);ready.baseURL=`http://127.0.0.1:${ready.port}`;
     const health=await fetch(ready.baseURL+'/health',{signal:AbortSignal.timeout(5000)});if(!health.ok)throw new Error('Python health check failed');
    }else{
     const env={...environment(),DATABASE_URL:resolve(directory,'app.db'),LINGCORE_STATE_FILE:resolve(directory,'state.json'),NODE_V8_COVERAGE:resolve(directory,'coverage/raw'),PORT:'0',HOST:'127.0.0.1',WHITEBOX_NODE_ENTRY:resolve(application,'backend/server.cjs')};
     server=launch(process.execPath,['--enable-source-maps',project.adapter==='typescript'?build.server:resolve(toolRoot,'runner/node-entry.mjs')],{cwd:application,env,logFile:resolve(directory,'server.log'),ipc:true,timeoutMs:0});
     ready=await waitForReady(server,{signal:controller.signal,healthPath:project.adapter==='node'?'/healthz':'/api/health'});
    }
    item.backend={pid:ready.pid,port:ready.port,baseURL:ready.baseURL};await save();console.log(`Case ready: ${item.id}; ${item.title}`);
    const require=createRequire(resolve(toolRoot,'package.json'));
    testProcess=launch(process.execPath,[require.resolve('@playwright/test/cli'),'test','--config',resolve(toolRoot,'playwright.config.mjs')],{cwd:toolRoot,env:{...environment(),WHITEBOX_CASE_DIR:directory,WHITEBOX_BASE_URL:ready.baseURL,WHITEBOX_TEST_TITLE:item.title,WHITEBOX_HEADED:headed?'1':'0'},logFile:resolve(directory,'playwright.log'),signal:controller.signal,timeoutMs:90000});
    const completion=await testProcess.completion;item.process=completion;
    if(completion.reason||completion.error)throw new Error(completion.reason??completion.error);
    const execution=JSON.parse(await readFile(resolve(directory,'execution.json'),'utf8'));
    if(execution.length!==1||execution[0].title!==item.title)throw new Error('Expected exactly one matching test.');
    const result=execution[0];item.testStatus=result.status;item.status=result.status==='timedOut'?'timed-out':result.status;
    item.errors=result.errors;item.duration=result.duration;
    const report=JSON.parse(await readFile(resolve(directory,'playwright.json'),'utf8'));
    if(report.errors?.length)throw new Error('Playwright discovery error: '+JSON.stringify(report.errors));
    const results=[];const visit=suites=>{for(const s of suites??[]){for(const spec of s.specs??[])for(const test of spec.tests??[])results.push(...test.results??[]);visit(s.suites);}};visit(report.suites);
    item.attachments=results.at(-1)?.attachments??[];
    item.artifacts.execution=slash(relative(plan.root,resolve(directory,'execution.json')));item.artifacts.testResult=slash(relative(plan.root,resolve(directory,'playwright.json')));
   }catch(error){item.status=controller.signal.aborted?'interrupted':'runner-error';item.error={message:error.message};}
   finally{
    if(testProcess&&testProcess.child.exitCode===null){await testProcess.forceStop();await testProcess.completion;}
    if(server){
     try{
      if(ready){
       if(project.adapter==='python'&&runtime){await flushCustomPython(runtime,directory);}
       else if(project.adapter==='python'){await writeFile(resolve(directory,'flush'),'');await waitFile(resolve(directory,'python-coverage.json'),server,new AbortController().signal);}
       else{const ack=await flushCoverage(server);if(context){backend=(await collectCaseCoverage(context,plan,item,directory,ack)).converted.data;}}
       records.set(item.id,await collectPortable(config,plan,item,directory,{backend,python:project.adapter==='python',frontendRoot,runtimeRoot:runtime?.root}));
      }else item.coverage={status:'unavailable'};
     }catch(error){item.coverage={status:'error',error:error.message};}
     if(runtime){const stopped=await runtime.stop();item.cleanup={...stopped,backendStopped:!stopped.cleanupError&&stopped.code===0};}
     else if(project.adapter==='python'){
      await writeFile(resolve(directory,'shutdown'),'');
      let timer;const stopped=await Promise.race([server.completion,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),6000);})]);clearTimeout(timer);
      if(!stopped)await server.forceStop();const final=stopped??await server.completion;item.cleanup={...final,backendStopped:!final.cleanupError&&final.code===0};
     }else{const stopped=await stopServer(server);item.cleanup={...stopped,backendStopped:!stopped.cleanupError&&stopped.code===0};}
     if(!item.cleanup.backendStopped){item.status='runner-error';item.error={message:'Application process cleanup failed'};}
    }
    item.finishedAt=new Date().toISOString();await save();console.log(`${item.id}: ${item.status}; coverage=${item.coverage.status}`);
   }
  }
  if(controller.signal.aborted)for(const item of plan.manifest.cases)if(item.status==='not-run')item.status='interrupted';
  await aggregatePortable(plan,records);
  plan.manifest.status=controller.signal.aborted?'interrupted':plan.manifest.cases.some(c=>c.status==='runner-error'||c.coverage.status==='error')?'error':plan.manifest.cases.some(c=>c.status!=='passed')?'completed-with-failures':'completed';
 }catch(error){plan.manifest.status=controller.signal.aborted?'interrupted':'error';plan.manifest.error={message:error.message};}
 finally{
  if(controller.signal.aborted)for(const item of plan.manifest.cases)if(item.status==='not-run')item.status='interrupted';
  plan.manifest.finishedAt=new Date().toISOString();await save();
  try{const report=await renderReport(plan.root);plan.manifest.report={status:'ready',html:'report/index.html',issues:report.issues};console.log('Unified report: '+report.path);}catch(error){plan.manifest.report={status:'error',error:error.message};plan.manifest.status='error';}
  try{await save();}finally{signal?.removeEventListener('abort',interrupt);if(manageSignals){process.off('SIGINT',interrupt);process.off('SIGTERM',interrupt);}}
 }
 console.log('Result: '+plan.manifest.status);return plan;
}
