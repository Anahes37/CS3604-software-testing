import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import v8ToIstanbul from 'v8-to-istanbul';
import { TraceMap, eachMapping } from '@jridgewell/trace-mapping';
import { repoRoot } from '../lib/config.mjs';
import { within } from '../lib/custom-applications.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const slash=s=>s.replaceAll('\\','/');
export const json=(path,data)=>writeFile(path,JSON.stringify(data,null,2)+'\n');
export async function verifiedSnapshots(plan){
 const snapshots=new Map();
 for(const item of plan.manifest.sources){const text=await readFile(resolve(plan.root,item.snapshot),'utf8');if(hash(text)!==item.sha256)throw new Error('Snapshot changed: '+item.path);snapshots.set(item.path,{text,hash:item.sha256});}
 return snapshots;
}
/** Convert native V8 offsets, optionally through a build source map. */
export async function convertScript(script,{path,source,map,mapPath},snapshots){
 if(!source)throw new Error('V8 script text missing: '+path);
 let sourceMap, mappedLines;
 if(map){
  const trace=new TraceMap(map,pathToFileURL(mapPath).href);mappedLines=new Map();
  const originals=trace.resolvedSources.map((url,index)=>{
   const full=fileURLToPath(url);const logical=slash(relative(repoRoot,full));const saved=snapshots.get(logical);
   if(saved&&hash(map.sourcesContent[index])!==saved.hash)throw new Error('Source map differs from snapshot: '+logical);
   return url;
  });
  eachMapping(trace,m=>{if(m.source&&m.originalLine){const p=slash(relative(repoRoot,fileURLToPath(m.source)));if(!mappedLines.has(p))mappedLines.set(p,new Set());mappedLines.get(p).add(m.originalLine);}});
  sourceMap={sourcemap:{...map,sourceRoot:'',sources:originals}};
 }else if(snapshots.has(path)&&snapshots.get(path).hash!==hash(source))throw new Error('Served source differs from snapshot: '+path);
 const converter=v8ToIstanbul(path,0,{source,...(sourceMap?{sourceMap}:{})});await converter.load();converter.applyCoverage(script.functions);
 return Object.entries(converter.toIstanbul()).flatMap(([file,data])=>{
  const logical=snapshots.has(file)?file:slash(relative(repoRoot,file.startsWith('file:')?fileURLToPath(file):resolve(file)));
  const saved=snapshots.get(logical);if(!saved)return [];
  const lines=new Map();
  for(const [id,loc] of Object.entries(data.statementMap))for(let line=loc.start.line;line<=loc.end.line;line++){
   if(mappedLines&&!mappedLines.get(logical)?.has(line))continue;
   lines.set(line,Math.max(lines.get(line)??0,data.s[id]));
  }
  return [{sourcePath:logical,sourceHash:saved.hash,lines:[...lines].sort((a,b)=>a[0]-b[0]).map(([line,hits])=>({line,hits})),
   branches:Object.entries(data.branchMap).flatMap(([id,branch])=>branch.locations.map((loc,i)=>({id:`${branch.type}:${JSON.stringify(loc)}:${i}`,line:loc.start.line,hits:data.b[id][i],collector:'v8-range'})))}];
 });
}
export function mergeFiles(records){
 const files=new Map();
 for(const record of records)for(const file of record.files){
  let merged=files.get(file.sourcePath);
  if(!merged){merged={sourcePath:file.sourcePath,sourceHash:file.sourceHash,lines:new Map(),branches:new Map()};files.set(file.sourcePath,merged);}
  if(merged.sourceHash!==file.sourceHash)throw new Error('Cannot merge different source versions');
  for(const line of file.lines)merged.lines.set(line.line,(merged.lines.get(line.line)??0)+line.hits);
  for(const branch of file.branches){const old=merged.branches.get(branch.id);merged.branches.set(branch.id,{...branch,hits:(old?.hits??0)+branch.hits});}
 }
 return [...files.values()].map(f=>({...f,lines:[...f.lines].sort((a,b)=>a[0]-b[0]).map(([line,hits])=>({line,hits})),branches:[...f.branches.values()]}));
}
export async function collectPortable(config,plan,item,directory,{backend,python,frontendRoot,runtimeRoot}={}){
 const snapshots=await verifiedSnapshots(plan);const records=[];
 const logical = full => runtimeRoot && within(runtimeRoot,full) ? config.project.application+'/'+slash(relative(runtimeRoot,full)) : slash(relative(repoRoot,full));
 const relocateMap = (map,mapPath) => {
  if(!config.project.custom)return map;
  const trace=new TraceMap(map,pathToFileURL(mapPath).href);
  const sources=trace.resolvedSources.map(url=>{
   const full=fileURLToPath(url);
   const original=config.project.custom.originalRoot;
   const path=runtimeRoot&&within(runtimeRoot,full)?resolve(repoRoot,config.project.application,relative(runtimeRoot,full))
    : within(original,full)?resolve(repoRoot,config.project.application,relative(original,full)):full;
   return pathToFileURL(path).href;
  });
  return {...map,sourceRoot:'',sources,sourcesContent:sources.map((url,index)=>map.sourcesContent?.[index]??snapshots.get(slash(relative(repoRoot,fileURLToPath(url))))?.text)};
 };
 if(backend) records.push(backend);
 if(python){const files=JSON.parse(await readFile(resolve(directory,'python-coverage.json'),'utf8'));records.push({files:files.map(f=>{
  const path=config.project.application+'/'+f.path,saved=snapshots.get(path);if(!saved||saved.hash!==f.sha256)throw new Error('Python snapshot mismatch: '+path);
  return {sourcePath:path,sourceHash:saved.hash,lines:f.lines,branches:[]};
 })});}
 if(config.project.adapter==='node'){
  for(const name of await readdir(resolve(directory,'coverage/captured'))){
   const raw=JSON.parse(await readFile(resolve(directory,'coverage/captured',name),'utf8'));
   for(const script of raw.result??[]){if(!script.url.startsWith('file:'))continue;
    const full=fileURLToPath(script.url),path=logical(full);
    if(!snapshots.has(path)||!path.startsWith(config.project.application+'/')||(!config.project.custom&&!path.startsWith(config.project.application+'/backend/')))continue;
    const source=await readFile(full,'utf8');let map,mapPath;
    const mapName=/\/\/# sourceMappingURL=([^\s]+)\s*$/.exec(source)?.[1];
    if(config.project.custom&&mapName){mapPath=resolve(full,'..',mapName);if(!within(runtimeRoot,mapPath))throw new Error('Source map escapes application');map=relocateMap(JSON.parse(await readFile(mapPath,'utf8')),mapPath);}
    records.push({files:await convertScript(script,{path,source,map,mapPath},snapshots)});
   }
  }
 }
 const browser=JSON.parse(await readFile(resolve(directory,'browser-v8.json'),'utf8'));
 for(const script of browser){
  if(!script.url.startsWith(item.backend.baseURL+'/'))continue;
  const url=new URL(script.url);const local=decodeURIComponent(url.pathname).replace(/^\//,'');
  if(local.split('/').includes('..'))throw new Error('Invalid script URL');
  const built=resolve(frontendRoot,local);let source;
  if(!within(frontendRoot,built))throw new Error('Browser script escapes frontend directory');
  try {source=await readFile(built,'utf8');}catch{continue;}
  if(source!==script.source)throw new Error('Browser script differs from build: '+script.url);
  const mapName=/\/\/# sourceMappingURL=([^\s]+)\s*$/.exec(source)?.[1];
  let map,mapPath;
  if(mapName){mapPath=resolve(built,'..',mapName);if(config.project.custom&&!within(runtimeRoot,mapPath))throw new Error('Source map escapes application');map=relocateMap(JSON.parse(await readFile(mapPath,'utf8')),mapPath);}
  const path=config.project.application+'/'+(config.project.custom?.frontendDirectory??'frontend')+'/'+local;
  records.push({files:await convertScript(script,{path,source,map,mapPath},snapshots)});
 }
 const files=mergeFiles(records).filter(f=>config.project.selectedSources.includes(f.sourcePath));
 const missing=config.project.selectedSources.filter(p=>!files.some(f=>f.sourcePath===p));
 const data={schemaVersion:1,id:item.id,collector:'native-v8 / browser-v8 / python-line-trace',files,missingSources:missing};
 await mkdir(resolve(directory,'coverage'),{recursive:true});await json(resolve(directory,'coverage/data.json'),data);
 item.artifacts.coverage=slash(relative(plan.root,resolve(directory,'coverage/data.json')));
 item.coverage={status:'collected',missingSources:missing};return data;
}
export async function aggregatePortable(plan,records){
 const groups={};await mkdir(resolve(plan.root,'coverage'),{recursive:true});
 for(const [name,wanted] of Object.entries({baseline:plan.manifest.cases.filter(c=>c.kind==='baseline'),all:plan.manifest.cases,demos:plan.manifest.cases.filter(c=>c.kind==='demo')})){
  const included=wanted.filter(c=>records.has(c.id)),excluded=wanted.filter(c=>!records.has(c.id));
  const partial=included.some(c=>!['passed','failed'].includes(c.status)||records.get(c.id).missingSources?.length);
  const status=!included.length?'unavailable':excluded.length||partial?'partial':'complete';
  const data={schemaVersion:1,id:name,files:mergeFiles(included.map(c=>records.get(c.id)))};
  const path=`coverage/${name}.json`;await json(resolve(plan.root,path),data);
  groups[name]={status,included:included.map(c=>c.id),excluded:excluded.map(c=>({id:c.id})),data:path};
 }
 plan.manifest.coverage={status:groups.all.status,groups};await json(resolve(plan.root,'coverage/summary.json'),plan.manifest.coverage);
}
