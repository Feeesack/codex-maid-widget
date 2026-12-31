'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createChatProject}=require('../src/chat-project.cjs'),{createConversation}=require('../src/chat-archive.cjs');
const {MemoryStore}=require('../src/chat-memory.cjs'),{createDefaultPersona}=require('../src/chat-persona.cjs');
const {ChatWorkflow,prepareExtractionChanges}=require('../src/chat-workflow.cjs');
const measure=text=>Buffer.byteLength(text,'utf8');
function fixture(t){
 const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'证据 隔离 spaces ')),parentDir=path.join(sandbox,'自定义数据');fs.mkdirSync(parentDir);
 const project=createChatProject({parentDir,userNickname:'合成测试'}),memory=new MemoryStore({projectRoot:project.root,countTokens:measure,resolveSource:resolver});
 memory.initialize({pet_name:'测试桌宠',user_nickname:'合成测试',persona:createDefaultPersona({user_nickname:'合成测试'})});
 t.after(()=>{const target=fs.realpathSync(sandbox);assert.equal(path.dirname(target),fs.realpathSync(os.tmpdir()));assert.ok(path.basename(target).startsWith('证据 隔离 spaces '));fs.rmSync(target,{recursive:true,force:true});});
 return{project,memory,baseline:memory.getState()};
}
const ref=i=>`C-synthetic/M0${i}/P01`;
function change(module,id,kind,certainty='supported',refs=[ref(1)],automatic=true){return{module,action:'upsert',automatic,refs,payload:JSON.stringify({entry:{id,kind,certainty,content:'仅用于隔离测试的合成条目。'}})};}
function resolver(source){const index=Number(source.messageId.slice(1));return{verified:true,eventId:`event-${index}`,originalTurnId:`turn-${index}`,complete:true,localDate:index<3?'2026-10-28':'2026-10-29',at:`2026-10-${index<3?'28':'29'}T12:0${index}:00+08:00`};}
function commit(f,prepared,id='synthetic-evidence'){
 return f.memory.commitCheckpoint({taskId:id,baseVersions:Object.fromEntries(Object.entries(f.baseline.modules).map(([key,value])=>[key,value.version])),operationWatermark:f.baseline.operationWatermark,sourceWatermark:'synthetic-fixed-source',patches:prepared.patches});
}
test('real evidence contracts accept cross-turn support and downgrade a one-turn impression locally',t=>{
 const f=fixture(t),prepared=prepareExtractionChanges([
  change('userView','V-supported','impression','supported',[ref(3),ref(1),ref(2)]),
  change('persona','P-tentative','growth','supported',[ref(2)]),
  change('facts','F-fact','fact','supported',[ref(1)])
 ],f.baseline,{resolveSource:resolver});
 assert.equal(prepared.patches[0].originalTurnId,'turn-3');assert.equal(prepared.patches[0].payload.entry.certainty,'supported');
 assert.equal(prepared.patches[1].payload.entry.certainty,'tentative');assert.equal(prepared.patches[2].payload.entry.certainty,'supported');
 assert.deepEqual(prepared.review,[{index:1,module:'persona',disposition:'normalized',reason:'insufficient-independent-evidence'}]);
 commit(f,prepared);assert.equal(f.memory.getModule('userView').entries[0].certainty,'supported');
});
test('automatic core and incomplete proposals remain review candidates while unrelated facts commit',t=>{
 const f=fixture(t),changes=[change('persona','P-core','core'),change('userView','V-incomplete','habit','tentative',[ref(2)]),change('facts','F-valid','fact','explicit')],original=JSON.stringify(changes);
 const prepared=prepareExtractionChanges(changes,f.baseline,{resolveSource:source=>({...resolver(source),complete:source.messageId!=='M02'})});
 assert.equal(JSON.stringify(changes),original);assert.equal(prepared.patches.length,1);assert.equal(prepared.patches[0].module,'facts');
 assert.deepEqual(prepared.review.map(value=>value.reason),['protected-persona-core','incomplete-original-turn']);
 commit(f,prepared);assert.equal(f.memory.getModule('persona').entries.length,0);assert.equal(f.memory.getModule('facts').entries.length,1);
});
test('existing growth usage and shared per-turn budget defer overflow without weakening direct store guards',t=>{
 const f=fixture(t),changes=[change('persona','P-one','growth','tentative'),change('userView','V-two','habit','tentative'),change('persona','P-three','growth','tentative')];
 const prepared=prepareExtractionChanges(changes,f.baseline,{resolveSource:resolver,automaticGrowthUsage:()=>2});
 assert.equal(prepared.patches.length,1);assert.equal(prepared.review.length,2);assert.ok(prepared.review.every(value=>value.reason==='original-turn-growth-limit'));
 const invalid=prepareExtractionChanges([change('facts','F-invalid','fact')],f.baseline,{resolveSource:()=>false});assert.equal(invalid.patches.length,0);assert.equal(invalid.review[0].reason,'unresolved-proposed-source');
 assert.throws(()=>prepareExtractionChanges([change('facts','F-io','fact')],f.baseline,{resolveSource:()=>{throw Object.assign(Error('storage failure'),{code:'EIO'});}}),{code:'EIO'});
});
test('automatic naming proposals cannot block facts or become explicit requests',t=>{
 const f=fixture(t),changes=[{module:'persona',action:'upsert',automatic:true,payload:JSON.stringify({names:{pet_name:'模型建议的新称呼'}}),refs:[ref(1)]},change('facts','F-naming-fact','fact','explicit')];
 const prepared=prepareExtractionChanges(changes,f.baseline,{resolveSource:resolver});
 assert.equal(prepared.patches.length,1);assert.deepEqual(prepared.review,[{index:0,module:'persona',disposition:'deferred',reason:'protected-persona-names'}]);
 commit(f,prepared);assert.equal(f.memory.getModule('persona').names.pet_name,'测试桌宠');assert.equal(f.memory.getModule('facts').entries.length,1);assert.equal(changes[0].automatic,true);
});
test('conflicting target identities are rejected and an excluded top-level target stays deferred',t=>{
 const f=fixture(t),conflict=change('facts','F-b','fact','explicit');conflict.payload=JSON.stringify({id:'F-a',entry:JSON.parse(conflict.payload).entry});
 const invalid=prepareExtractionChanges([conflict],f.baseline,{resolveSource:resolver});assert.equal(invalid.patches.length,0);assert.equal(invalid.review[0].reason,'invalid-proposal-format');
 f.baseline.modules.userView.exclusions.push({entryId:'V-excluded'});
 const excluded={module:'userView',action:'upsert',automatic:true,refs:[ref(1)],payload:JSON.stringify({id:'V-excluded',entry:{kind:'impression',certainty:'tentative',content:'合成的已排除推断。'}})};
 const prepared=prepareExtractionChanges([excluded,change('facts','F-remaining','fact','explicit')],f.baseline,{resolveSource:resolver});
 assert.equal(prepared.patches.length,1);assert.equal(prepared.review[0].reason,'excluded-source-or-entry');
});
test('completed failed-batch artifacts resume without another extraction and retain review receipts across a commit crash',async t=>{
 const f=fixture(t),requests=[],history={close(){},resolveReference:()=>false,syncIndex:async()=>({status:'ready'})};
 f.memory.save({module:'persona',baseVersion:1,operationId:'synthetic-baseline-save',action:'upsert',payload:{names:{pet_name:'测试桌宠'}}});
 const conversation=createConversation({root:f.project.root,startedAt:'2026-10-29T12:00:00+08:00',timezone:'Asia/Shanghai',nativeThreadId:'synthetic-native'});
 const runtime={readOwnThread:async(threadId,input)=>input?{threadId,sourceRecoveryVerified:true,complete:true,nextCursor:null,data:[{id:'synthetic-turn',status:'completed',fullItems:true,items:[{id:'synthetic-user',turnId:'synthetic-turn',role:'user',contentComplete:true,content:[{text:'这是隔离合成资料，保留明确事实并避免把推断写为核心。'}]}]}]}:{status:'idle'},
  generate:async input=>{const data=JSON.parse(input.input);requests.push(data);let output;
   if(data.sources){const refs=[data.sources[0].ref];output={changes:[change('persona','P-model-core','core','supported',refs),change('facts','F-retained','fact','explicit',refs)],summary:{text:'合成资料摘要。',guide:'回查来源。',entries:[{text:'明确事实。',refs}]}};}
   else if(data.leaf)output={text:'合成简要索引。',guide:'回查L1。',entries:[{text:'明确事实。',refs:[data.leaf.ref]}]};
   else if(data.entries)output={segments:[]};else if(data.latest)output={text:'合成交接。',refs:[data.latest.at(-1).ref]};else throw Error('Unexpected synthetic request');
   return{status:'completed',finalText:JSON.stringify(output)};
  }};
 const make=()=>new ChatWorkflow({projectRoot:f.project.root,memory:f.memory,countTokens:measure,runtime,history});let workflow=make();
 const input={conversation,cutoffTurnId:'synthetic-turn',terminal:'completed',window:160000},commitCheckpoint=f.memory.commitCheckpoint.bind(f.memory);let mode='evidence';
 f.memory.commitCheckpoint=patch=>{if(mode==='evidence'){mode='commit-crash';throw Object.assign(Error('synthetic local evidence rejection'),{code:'MEMORY_EVIDENCE'});}const result=commitCheckpoint(patch);if(mode==='commit-crash'){mode='normal';throw Error('synthetic crash after durable commit');}return result;};
 await assert.rejects(workflow.checkpoint(input),{code:'MEMORY_EVIDENCE'});
 const failed=workflow.status();assert.equal(failed.memoryProgress.resultRetained,true);assert.equal(failed.memoryProgress.localValidation,'evidence-failed');assert.equal(failed.recovery.canRetry,false);
 const batch=Object.values(workflow.generator.task(failed.id).batches).find(value=>value.status==='completed'),bytes=fs.readFileSync(workflow.journal.file(batch.artifact));
 fs.writeFileSync(workflow.journal.file(batch.artifact),'{}\n');assert.equal(workflow.status().memoryProgress.resultRetained,false);fs.writeFileSync(workflow.journal.file(batch.artifact),bytes);
 await assert.rejects(workflow.checkpoint(input),/crash after durable commit/);
 // A legacy completed proposal at a different memory watermark must never
 // replace the batch bound by the committed review receipt.
 const current=workflow.generator.task(failed.id),actualId=workflow.status().memoryProgress.batchId,staleId=actualId.replace(/-\d+$/,'-0'),stale={...current.batches[actualId],artifact:'memory/maintenance/synthetic-stale-output.jsonl'};
 assert.notEqual(actualId,staleId);delete stale.outputDigest;
 const staleArtifact=JSON.parse(bytes);staleArtifact.output.summary.text='STALE SYNTHETIC SUMMARY';workflow.journal.write(stale.artifact,staleArtifact);
 current.batches={[staleId]:stale,...current.batches};workflow.generator.journal.write(`memory/maintenance/generation/${failed.id}.jsonl`,current);workflow=make();
 const result=await workflow.checkpoint(input);assert.equal(result.state,'startup-ready');assert.equal(requests.filter(value=>value.sources).length,1);
 assert.deepEqual(fs.readFileSync(workflow.journal.file(batch.artifact)),bytes);assert.equal(f.memory.getModule('facts').entries.length,1);assert.equal(f.memory.getModule('persona').entries.length,0);
 assert.deepEqual(workflow.status().memoryReview,{available:true,automatic:true,deferred:0,normalized:0,conflicts:0,pending:0,applied:1,skipped:1});
 assert.equal(workflow.status().completed['memory-0'].batchId,actualId);assert.notEqual(workflow.tree.read(result.tree.leaf).content.text,'STALE SYNTHETIC SUMMARY');
 const validation=workflow.status().completed['memory-0'].validation,review=workflow.journal.read(validation.reviewPath);assert.equal(review.artifact,batch.artifact);assert.equal(review.review[0].reason,'protected-persona-core');
 assert.ok(!JSON.stringify(review).includes('仅用于隔离测试'));const count=requests.length;await workflow.checkpoint(input);assert.equal(requests.length,count);
});

test('a safe pre-dispatch maintenance timeout is claimed once for automatic recovery',t=>{
 const f=fixture(t),workflow=new ChatWorkflow({projectRoot:f.project.root,memory:f.memory,countTokens:measure,runtime:{generate:async()=>{throw Error('unused')},},history:{close(){},resolveReference:()=>false,syncIndex:async()=>({status:'ready'})}});
 const id='synthetic-timeout-recovery';workflow.generator.begin({id,sourceWatermark:'synthetic-source',operationWatermark:f.memory.getState().operationWatermark});
 const ledger=workflow.generator.task(id);ledger.batches['view-persona-6-0']={stage:'memory',status:'failed',attempts:1,artifact:null};workflow.generator.journal.write(`memory/maintenance/generation/${id}.jsonl`,ledger);
 workflow.journal.write('memory/maintenance/workflow.jsonl',{schema:'codex-maid-workflow/1',id,state:'failed',stage:'memory',reason:'TIMEOUT',completed:{archive:{},'memory-0':{},'memory-1':{}},memoryProgress:{completed:2,total:2}});
 assert.equal(workflow.claimAutomaticRecovery(),true);assert.equal(workflow.claimAutomaticRecovery(),false);assert.equal(workflow.journal.read('memory/maintenance/workflow.jsonl').automaticRecoveryAttempted,true);
});

test('tree output failure gets one phase-specific automatic recovery claim',t=>{
 const f=fixture(t),workflow=new ChatWorkflow({projectRoot:f.project.root,memory:f.memory,countTokens:measure,runtime:{generate:async()=>{throw Error('unused')},},history:{close(){},resolveReference:()=>false,syncIndex:async()=>({status:'ready'})}});
 const id='synthetic-tree-recovery';workflow.generator.begin({id,sourceWatermark:'synthetic-source',operationWatermark:f.memory.getState().operationWatermark});
 const ledger=workflow.generator.task(id);ledger.batches['prime-synthetic']={stage:'tree',status:'invalid-output',attempts:1,artifact:null};workflow.generator.journal.write(`memory/maintenance/generation/${id}.jsonl`,ledger);
 workflow.journal.write('memory/maintenance/workflow.jsonl',{schema:'codex-maid-workflow/1',id,state:'failed',stage:'tree',reason:'CHAT_GENERATION_OUTPUT_BUDGET',completed:{archive:{},memory:true}});
 assert.equal(workflow.claimAutomaticRecovery(),true);assert.equal(workflow.claimAutomaticRecovery(),false);assert.equal(workflow.journal.read('memory/maintenance/workflow.jsonl').automaticRecoveryKey,'CHAT_GENERATION_OUTPUT_BUDGET:tree:prime-synthetic');
});
