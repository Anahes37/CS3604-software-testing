import { readdir, readFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { repoRoot, repositoryPath } from './config.mjs';

export const applications = {
  bookstack: { adapter: 'typescript', source: 'backend/src/slices/bookstack.ts' },
  prestashop: { adapter: 'typescript', source: 'backend/src/slices/store.ts' },
  stackoverflow: { adapter: 'typescript', source: 'backend/src/api/state.ts' },
  keep: { adapter: 'node', source: 'frontend/app.js' },
  '12306': { adapter: 'python', source: 'backend/app.py' },
  ctrip: { adapter: 'python', source: 'backend/app.py' },
};
export const builtinApplicationIds = Object.freeze(Object.keys(applications));
export async function walk(root, { includeDist = false } = {}) {
  const result=[];
  for(const item of await readdir(root,{withFileTypes:true})) {
    if(['node_modules','.data','data','__pycache__','reference','.git','.whitebox-demo','.venv','venv'].includes(item.name) || (!includeDist && item.name === 'dist')) continue;
    const path=resolve(root,item.name);
    if(item.isDirectory()) result.push(...await walk(path, { includeDist })); else if(item.isFile()) result.push(path);
  }
  return result.sort();
}
export function appDefinition(name) {
  if(!Object.hasOwn(applications,name)) throw new Error(`Unknown application: ${name}. Choose ${Object.keys(applications).join(', ')}`);
  return {...applications[name],name,root:repositoryPath('applications/'+name)};
}
export async function discover(name) {
  const app=appDefinition(name);
  if(app.custom) {
    const { discoverCustomTests } = await import('./custom-discovery.mjs');
    const files=[...new Set((await Promise.all(app.custom.sourceDirectories.map(path=>walk(resolve(app.root,path),{includeDist:true})))).flat())];
    return {app,sources:files.filter(path=>/\.(ts|tsx|js|cjs|mjs|py)$/.test(path)&&!path.endsWith('.d.ts')).map(path=>relative(app.root,path).replaceAll('\\','/')),tests:await discoverCustomTests(app)};
  }
  const files=await walk(app.root);
  const sources=files.filter(p=>/\.(ts|tsx|js|cjs|mjs|py)$/.test(p)&&/[/\\](backend|frontend)[/\\]/.test(p)&&!p.endsWith('.d.ts')).map(p=>relative(app.root,p).replaceAll('\\','/'));
  const tests=[];
  for(const path of files.filter(p=>/[/\\]test[/\\]/.test(p)&&/\.spec\.[cm]?[jt]s$/.test(p))) {
    const content=await readFile(path,'utf8');
    // Literal-title discovery is intentionally conservative; never execute source during listing.
    for(const match of content.matchAll(/\btest(?:\.(?:only|skip|fixme))?\s*\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1\s*,/g)) {
      const title=match[2].replace(/\\(['"\\])/g,'$1');
      const file=relative(app.root,path).replaceAll('\\','/');
      tests.push({id:createHash('sha256').update(file+'\0'+title).digest('hex').slice(0,12),file,title});
    }
  }
  return {app,sources,tests};
}
export async function selectedConfiguration(name,{sources=[],tests=[],newTests=[]}={}) {
  const catalog=await discover(name), app=catalog.app;
  if(!sources.length) throw new Error('Select code with --source <application-relative-file>; use list --app '+name+' to inspect choices.');
  if(!tests.length&&!newTests.length) throw new Error('Select tests with --test <id|file> or --new-test <id|file>.');
  for(const source of sources) if(!catalog.sources.includes(source)) throw new Error(`Code is not an application source: ${source}`);
  const choose=(selectors,kind)=>selectors.flatMap(selector=>{
    const found=catalog.tests.filter(t=>t.id===selector||t.file===selector||t.file===`test/baseline/${selector}`);
    if(!found.length) throw new Error(`No discovered literal-title test matches: ${selector}`);
    return found.map(t=>({...t,kind,sourcePath:`applications/${name}/${t.file}`,file:t.file.replace(/^test\/baseline\//,'')}));
  });
  const cases=[...choose(tests,'baseline'),...choose(newTests,'demo')];
  if(new Set(cases.map(c=>c.id)).size!==cases.length) throw new Error('A test cannot be selected twice or be both existing and new.');
  const base=`applications/${name}`;
  const project={schemaVersion:1,application:base,source:`${base}/${sources[0]}`,selectedSources:sources.map(s=>`${base}/${s}`),requirements:app.custom ? (app.custom.requirements ? `${base}/${app.custom.requirements}` : null) : `${base}/requirements/requirements.yaml`,baseline:app.custom ? `${base}/${app.custom.testDirectory}` : `${base}/test/baseline`,output:'.whitebox-demo/runs',adapter:app.adapter,name,...(app.custom?{custom:app.custom}:{})};
  const source=await readFile(repositoryPath(project.source),'utf8');
  return {project,cases,source,sourceHash:createHash('sha256').update(source).digest('hex'),catalog};
}
