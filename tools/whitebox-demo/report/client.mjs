import { sourceCoverage, canCompare, classifyLine, lineStatistics } from './view-model.mjs';
const model=JSON.parse(document.querySelector('#report-data').textContent);
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
let selected=model.cases.find(c=>c.status==='failed')??model.cases[0];
let source=model.focus;
function snapshot(path,line=1){const data=model.sources[path];if(!data)return; $('snapshot-title').textContent=path+':'+line;const box=$('snapshot-content');box.replaceChildren();data.content.split(/\r?\n/).forEach((text,i)=>{const n=el('div',`${i+1}  ${text}`,i+1===line?'selected':'');box.append(n);if(i+1===line)setTimeout(()=>n.scrollIntoView({block:'center'}),0);});$('snapshot-dialog').showModal();}
function link(path,line=1,label=path){const b=el('button',label);b.onclick=()=>snapshot(path,line);return b;}
function location(loc){if(!loc?.file)return null;const path=Object.keys(model.sources).find(p=>loc.file.replaceAll('\\','/').endsWith(p));return path?link(path,loc.line??1,`${path}:${loc.line??1}`):el('span',`${loc.file}:${loc.line??1}`);}
function render(){
 $('case-list').replaceChildren(...model.cases.map(c=>{const b=el('button',`${c.kind==='baseline'?'已有':'新增'} · ${c.status}\n${c.title}`,c===selected?'selected':'');b.dataset.case=c.id;b.onclick=()=>{selected=c;if($('mode').value==='compare'&&!canCompare(model,c))$('mode').value='case';render();};return b;}));
 $('mode').querySelector('[value=compare]').disabled=!canCompare(model,selected);
 const mode=$('mode').value;const base=sourceCoverage(model.groups.baseline?.data,source);
 const group=mode==='baseline'?model.groups.baseline:mode==='all'?model.groups.all:null;
 const current=sourceCoverage(group?group.data:selected?.coverage,source);
 const options={mode,line:0,current,baseline:base,partial:group?.status==='partial'};
 if(mode==='compare'&&!canCompare(model,selected))options.current=null;
 const lines=model.sources[source].content.split(/\r?\n/), stats=lineStatistics(options,lines.length);
 $('coverage-summary').textContent=`覆盖 ${stats.covered}/${stats.total} 行；新增 ${stats.added} 行；数据不足 ${stats.unknown} 行`;
 $('lesson').textContent=`自动测试结果：${selected?.status??'无'}。覆盖与测试结果分别展示；覆盖不代表断言通过。`;
 $('source-lines').replaceChildren(...lines.map((text,i)=>{const state=classifyLine({...options,line:i+1});const tr=el('tr',null,state.status);tr.id='line-'+(i+1);tr.dataset.line=i+1;tr.append(el('td',i+1),el('td',mode==='compare'?`${state.oldHits??'—'} / ${state.newHits??'—'}`:state.hits??'—'),el('td',text,'code'));
 const ranges=current?.branches.filter(b=>b.line===i+1)??[];const badge=el('td',ranges.length&&ranges.some(b=>b.hits===0)?'范围未全命中':'');badge.title=ranges.map(b=>`${b.id}: ${b.hits}`).join('\n');tr.append(badge);return tr;}));
 const result=$('test-result');result.replaceChildren(el('h3',selected?.title),el('strong',selected?.status),el('p',`耗时 ${selected?.duration??'—'} ms`));
 if(selected?.testSource)result.append(link(selected.testSource.path,selected.testSource.line,'打开测试源码'));
 if(selected?.error)result.append(el('pre',selected.error));
 for(const error of selected?.errors??[]){result.append(el('pre',(error.message??error.stack??String(error)).replace(/\u001b\[[0-9;]*m/g,'')));const l=location(error.location);if(l)result.append(l);}
 const steps=(entries,parent)=>{for(const step of entries){const d=el('details');d.append(el('summary',`${step.title} (${step.duration??0} ms)`));const l=location(step.location);if(l)d.append(l);if(step.error)d.append(el('pre',step.error.message));steps(step.steps??[],d);parent.append(d);}};steps(selected?.steps??[],result);
 for(const image of selected?.images??[]){const img=el('img');img.src=image.data;img.alt=image.name;result.append(img);}
 $('reference-links').replaceChildren(...Object.keys(model.sources).map(p=>link(p)));
}
for(const [path] of Object.entries(model.sources).filter(([p])=>model.selectedSources ? model.selectedSources.includes(p) : model.cases.some(c=>sourceCoverage(c.coverage,p))||p===model.focus)){const option=el('option',path);option.value=path;$('source-select').append(option);}
$('source-select').value=source;$('source-select').onchange=e=>{source=e.target.value;render();};$('mode').onchange=render;
function jump(line){document.getElementById('line-'+line)?.scrollIntoView({block:'center'});}
$('jump').onclick=()=>jump(Number($('line-number').value));$('next-new').onclick=()=>document.querySelector('tr.new')?.scrollIntoView({block:'center'});
$('close-snapshot').onclick=()=>$('snapshot-dialog').close();$('run-info').textContent=`${model.run.id} · ${model.run.status}`;$('issues').textContent=model.issues.map(i=>`${i.label}: ${i.message}`).join('\n');
$('mode').value=canCompare(model,selected)?'compare':'case';render();

if(model.scope&&document.getElementById('scope'))$('scope').textContent=model.scope;
