import test from 'node:test';
import assert from 'node:assert/strict';
import { createReportFixture } from './fixture.mjs';
import { buildReportModel, runArtifact } from './model.mjs';
import { embeddedJson, renderReport } from './index.mjs';
import { classifyLine, canCompare } from './view-model.mjs';
test('coverage distinguishes old, new, uncovered and missing data',()=>{
 const current={lines:[{line:1,hits:1},{line:2,hits:1},{line:3,hits:0}]},baseline={lines:[{line:1,hits:1},{line:2,hits:0},{line:3,hits:0}]};
 assert.deepEqual([1,2,3,4].map(line=>classifyLine({mode:'compare',current,baseline,line}).status),['old','new','uncovered','neutral']);
 assert.equal(classifyLine({mode:'compare',current,baseline:null,line:1}).status,'unknown');
 assert.equal(classifyLine({mode:'case',current,line:3,partial:true}).status,'unknown');
});
test('report reads automatic errors and rejects changed snapshots',async()=>{
 const f=await createReportFixture();const m=await buildReportModel(f.root);
 assert.equal(m.cases.find(c=>c.id==='retention').errors[0].message,'Expected: 1\nReceived: 0');
 assert.equal('definitions' in m,false);assert.equal('blocks' in m,false);
 assert.equal(canCompare(m,m.cases.find(c=>c.id==='retention')),true);
 m.groups.baseline.status='partial';assert.equal(canCompare(m,m.cases.find(c=>c.id==='retention')),false);
 await renderReport(f.root);
 await f.put(f.manifest.sources[0].snapshot,'changed');await assert.rejects(()=>buildReportModel(f.root),/hash mismatch/);
});
test('report confines artifacts and escapes embedded source',()=>{
 assert.throws(()=>runArtifact('C:/run','../secret'),/escapes/);
 assert.equal(embeddedJson({text:'</script>'}).includes('</script>'),false);
});
