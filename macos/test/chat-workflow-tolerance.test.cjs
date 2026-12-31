'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createChatProject}=require('../src/chat-project.cjs'),{createConversation}=require('../src/chat-archive.cjs');
const {MemoryStore}=require('../src/chat-memory.cjs'),{createDefaultPersona}=require('../src/chat-persona.cjs');
const {ChatWorkflow,normalizeMemoryView}=require('../src/chat-workflow.cjs');
const measure=text=>Buffer.byteLength(text,'utf8');
function fixture(t){
 const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'增量事实 中文 spaces ')),parentDir=path.join(sandbox,'自定义数据');fs.mkdirSync(parentDir);
 const project=createChatProject({parentDir,userNickname:'合成测试'}),memory=new MemoryStore({projectRoot:project.root,countTokens:measure});
 memory.initialize({pet_name:'合成桌宠',user_nickname:'合成测试',persona:createDefaultPersona({user_nickname:'合成测试'})});
 t.after(()=>{const target=fs.realpathSync(sandbox);assert.equal(path.dirname(target),fs.realpathSync(os.tmpdir()));assert.ok(path.basename(target).startsWith('增量事实 中文 spaces '));fs.rmSync(target,{recursive:true,force:true});});
 return{project,memory};
}
test('view display repairs use the exact active snapshot and retain complete required boundaries',()=>{
 const entries=[{id:'F-item',rev:2,kind:'fact',content:'当前版本明确事实。'},{id:'V-boundary',rev:1,kind:'boundary',content:'工作时不要催促，紧急情况例外。'}];
 const bare=[{text:'当前事实的压缩表达。',refs:['F-item'],kind:'fact'}];
 const before=JSON.stringify(bare),result=normalizeMemoryView(bare,entries);
 assert.deepEqual(result,[{text:'当前事实的压缩表达。',refs:['F-item@2'],kind:'fact'},{text:entries[1].content,refs:['V-boundary@1'],kind:'boundary'}]);assert.equal(JSON.stringify(bare),before);
 for(const refs of [['F-item@1'],['F-invented@1']]){
  const repaired=normalizeMemoryView([{text:'旧或无来源的模型表达。',refs,kind:'fact'}],entries);
  assert.deepEqual(repaired,entries.map(entry=>({kind:entry.kind,text:entry.content,refs:[`${entry.id}@${entry.rev}`]})));
  assert.ok(repaired.every(segment=>segment.text!=='旧或无来源的模型表达。'));
 }
 const boundary=normalizeMemoryView([{text:'不要催促。',refs:['V-boundary@1'],kind:'boundary'}],entries);assert.equal(boundary[0].text,entries[1].content);
 const noRefs=normalizeMemoryView([{text:'没有来源的凭空推断。',refs:[],kind:'fact'}],entries);assert.deepEqual(noRefs,entries.map(entry=>({kind:entry.kind,text:entry.content,refs:[`${entry.id}@${entry.rev}`]})));
 const mixed=normalizeMemoryView([{text:'混合的模型压缩表达。',refs:['F-item@2','V-boundary@1'],kind:'fact'}],entries);assert.deepEqual(mixed,noRefs);
 assert.deepEqual(normalizeMemoryView([{text:'没有来源的凭空推断。',refs:[],kind:'fact'}],[]),[]);
});

test('five batches with mixed proposal problems, restart, and invalid tail references complete without losing valid changes',async t=>{
 const f=fixture(t),requests=[],history={close(){},resolveReference:()=>false,syncIndex:async()=>({status:'ready'})};
 f.memory.save({module:'persona',baseVersion:1,operationId:'synthetic-manual-names',action:'upsert',payload:{names:{pet_name:'手动保存的名字'}}});
 const conversation=createConversation({root:f.project.root,startedAt:'2026-10-29T10:00:00+08:00',timezone:'Asia/Shanghai',nativeThreadId:'synthetic-five-batches'});
 let firstRef;
 const entry=(id,content,refs,extra={})=>({module:'facts',action:'upsert',automatic:true,refs,payload:JSON.stringify({entry:{id,kind:'fact',certainty:'explicit',content,...extra}})});
 const runtime={readOwnThread:async(threadId,input)=>input?{threadId,sourceRecoveryVerified:true,complete:true,nextCursor:null,data:Array.from({length:6},(_,index)=>({id:`five-turn-${index}`,status:'completed',fullItems:true,items:[{id:`five-user-${index}`,turnId:`five-turn-${index}`,role:'user',contentComplete:true,content:[{text:String(index).repeat(4800)}]}]}))}:{status:'idle'},
  generate:async input=>{const data=JSON.parse(input.input);requests.push(data);let output;
   if(data.sources){const batch=requests.filter(value=>value.sources).length,refs=[data.sources.at(-1).ref];firstRef??=data.sources[0].ref;let changes;
    if(batch===1)changes=[entry('F-progress','早期事实。',[firstRef]),entry('F-conflicted','原来的明确版本。',[firstRef]),{module:'persona',action:'upsert',automatic:true,refs:[firstRef],payload:JSON.stringify({entry:{id:'P-core','kind':'core',certainty:'supported',content:'不能直接改成核心的人设推断。'}})}];
    else if(batch===2)changes=[entry('F-progress','后续更新事实。',refs)];
    else if(batch===3)changes=[entry('F-conflicted','同源但不同结论，待核对。',[firstRef])];
    else if(batch===4)changes=[{module:'persona',action:'upsert',automatic:false,refs:[firstRef],payload:JSON.stringify({names:{pet_name:'历史中的另一个名字'}})},entry('F-progress','进一步补充的事实。',refs)];
    else changes=[{module:'facts',action:'upsert',automatic:true,refs,payload:'{ invalid synthetic payload'},{...entry('F-missing','不存在的目标。',refs),action:'correct'},entry('F-bad-time','格式待核对。',refs,{valid_from:'不是实际时间'}),entry('F-final','最后一批明确事实。',refs)];
    output={changes,summary:{text:'最后更新的合成摘要。',guide:'',entries:[{text:'模型给出了错误来源的概述，不能作为事实。',refs:['C-unowned/M999/P01']}]}};
   }else if(data.entries)output={segments:[{kind:'fact',text:'不可注入的未知引用表达。',refs:['F-invented@99']}]};
   else if(data.leaf)output={text:'原模型摘要。',guide:'',entries:[{text:'原模型引用不属于直接子节点。',refs:['C-unowned/M999/P01']}]};
   else if(data.latest)output={text:'原模型交接。',refs:['C-unowned/M999/P01']};else throw Error('Unexpected synthetic stage');
   return{status:'completed',finalText:JSON.stringify(output)};
  }};
 const make=()=>new ChatWorkflow({projectRoot:f.project.root,memory:f.memory,countTokens:measure,runtime,history});let workflow=make();
 const input={conversation,cutoffTurnId:'five-turn-5',terminal:'completed',window:160000},commit=f.memory.commitCheckpoint.bind(f.memory);let interrupt=true;
 f.memory.commitCheckpoint=patch=>{if(interrupt&&patch.taskId.endsWith('-m3')){interrupt=false;throw Object.assign(Error('synthetic external CAS interruption'),{code:'MEMORY_STALE'});}return commit(patch);};
 await assert.rejects(workflow.checkpoint(input),{code:'MEMORY_STALE'});assert.equal(workflow.status().memoryProgress.total,5);assert.equal(workflow.status().memoryProgress.completed,3);
 const task=workflow.generator.task(workflow.status().id),retained=Object.values(task.batches).filter(value=>value.artifact).map(value=>({path:value.artifact,bytes:fs.readFileSync(workflow.journal.file(value.artifact))}));assert.equal(requests.filter(value=>value.sources).length,4);
 workflow=make();const result=await workflow.checkpoint(input);assert.equal(result.state,'startup-ready');assert.equal(requests.filter(value=>value.sources).length,5);
 assert.equal(f.memory.getModule('persona').names.pet_name,'手动保存的名字');const facts=f.memory.getModule('facts').entries;assert.equal(facts.find(entry=>entry.id==='F-progress').content,'进一步补充的事实。');assert.ok(facts.some(entry=>entry.id==='F-final'));
 const conflict=facts.find(entry=>entry.id==='F-conflicted');assert.equal(conflict.status,'active');assert.equal(conflict.content,'原来的明确版本。');assert.equal(f.memory.filterEvidence(`${conflict.id}@${conflict.rev}`).allowed,true);
 const reviews=workflow.reviews.list();assert.equal(reviews.total,11);assert.deepEqual(workflow.status().memoryReview,{available:true,automatic:true,pending:0,deferred:0,conflicts:0,applied:5,skipped:6,normalized:0});
 const read=workflow.reviews.read({reviewId:reviews.items.find(item=>item.reason==='stale-entry-evidence').reviewId});assert.equal(read.current.entry.content,'原来的明确版本。');assert.equal(read.resolution,'kept-current');assert.equal(read.status,'resolved');
 for(const artifact of retained)assert.deepEqual(fs.readFileSync(workflow.journal.file(artifact.path)),artifact.bytes);
 assert.equal(workflow.status().localFallbacks.leaf,'source-navigation');assert.equal(workflow.status().localFallbacks.handoff,'source-navigation');assert.doesNotMatch(result.startup.content,/提案待复核|手工核对/);assert.match(result.startup.content,/导航不代表完整语义概述/);
 workflow.confirmSwitch({taskId:result.taskId,newThreadId:'synthetic-after-five',operationWatermark:result.startup.operationWatermark});assert.equal(workflow.status().state,'completed');const count=requests.length;await workflow.checkpoint(input);assert.equal(requests.length,count);assert.equal(make().reviews.list().total,11);
});
test('three source batches update an earlier explicit fact, repair harmless view/guide output locally, and finish all stages',async t=>{
 const f=fixture(t),requests=[],history={close(){},resolveReference:()=>false,syncIndex:async()=>({status:'ready'})};
 const conversation=createConversation({root:f.project.root,startedAt:'2026-10-29T10:00:00+08:00',timezone:'Asia/Shanghai',nativeThreadId:'synthetic-three-batches'});
 const runtime={readOwnThread:async(threadId,input)=>input?{threadId,sourceRecoveryVerified:true,complete:true,nextCursor:null,data:[1,2,3].map(index=>({id:`synthetic-turn-${index}`,status:'completed',fullItems:true,items:[{id:`synthetic-user-${index}`,clientId:`client-${index}`,turnId:`synthetic-turn-${index}`,role:'user',contentComplete:true,content:[{text:String(index).repeat(5000)}]}]}))}:{status:'idle'},
  generate:async input=>{const data=JSON.parse(input.input);requests.push(data);let output;
   if(data.sources){const index=Number(/\/M(\d+)/.exec(data.sources[0].ref)[1]),refs=[data.sources[0].ref];output={changes:[{module:'facts',action:'upsert',automatic:true,payload:JSON.stringify({entry:{id:index===2?'F-other':'F-progress',kind:'plan',certainty:'explicit',content:index===3?'事项进入后续阶段。':index===2?'另一项明确事实。':'事项处于早期阶段。',event_status:'in_progress'}}),refs}],summary:{text:index===3&&!input.instructions.includes('上一次最终JSON')?'x'.repeat(19000):'这段聊天保留了事项最新进展。',guide:'',entries:[{text:'事项进入后续阶段。',refs}]}};}
   else if(data.entries)output={segments:[{kind:'fact',text:'最新事项阶段。',refs:['F-progress']}]};
   else if(data.leaf)output={text:'事项进展索引。',guide:'',entries:[{text:'详情见完整L1。',refs:[data.leaf.ref]}]};
   else if(data.latest)output={text:'交接最新事项进展。',refs:[data.latest.at(-1).ref]};else throw Error('Unexpected isolated request');
   return{status:'completed',finalText:JSON.stringify(output)};
  }};
 const make=()=>new ChatWorkflow({projectRoot:f.project.root,memory:f.memory,countTokens:measure,runtime,history});let workflow=make();
 const input={conversation,cutoffTurnId:'synthetic-turn-3',terminal:'completed',window:160000,clientOperations:new Map([['client-3',{kind:'send',delivered:true,turnId:'synthetic-turn-3',observedAt:'2026-10-29T12:00:00+08:00'}]])};
 const commit=f.memory.commitCheckpoint.bind(f.memory);let injected=true;
 f.memory.commitCheckpoint=patch=>{if(injected&&patch.taskId.endsWith('-m2')){injected=false;throw Object.assign(Error('synthetic legacy stale boundary'),{code:'MEMORY_STALE'});}return commit(patch);};
 await assert.rejects(workflow.checkpoint(input),{code:'MEMORY_STALE'});
 const failed=workflow.status();assert.equal(failed.memoryProgress.completed,2);assert.equal(failed.memoryProgress.total,3);assert.equal(requests.filter(value=>value.sources).length,4);
 assert.ok(failed.memoryProgress.batchId.endsWith('-repair'));assert.equal(failed.memoryProgress.phase,'completed');assert.equal(failed.memoryProgress.resultRetained,true);assert.equal(failed.memoryProgress.localValidation,'commit-failed');
 const ledger=workflow.generator.task(failed.id),artifacts=Object.values(ledger.batches).filter(batch=>batch.artifact).map(batch=>({path:batch.artifact,bytes:fs.readFileSync(workflow.journal.file(batch.artifact))}));
 workflow=make();const done=await workflow.checkpoint(input);assert.equal(done.state,'startup-ready');assert.equal(requests.filter(value=>value.sources).length,4);
 const fact=f.memory.getModule('facts').entries.find(entry=>entry.id==='F-progress');assert.equal(fact.rev,2);assert.equal(fact.content,'事项进入后续阶段。');assert.equal(fact.sources[0].messageId,'M000003');
 assert.deepEqual(workflow.status().memoryReview,{available:true,automatic:true,deferred:0,normalized:0,conflicts:0,pending:0,applied:3,skipped:0});for(const artifact of artifacts)assert.deepEqual(fs.readFileSync(workflow.journal.file(artifact.path)),artifact.bytes);
 assert.ok(f.memory.getModule('facts').preinput.segments.some(segment=>segment.refs.includes('F-progress@2')));
 const leaf=workflow.tree.read(done.tree.leaf);assert.ok(leaf.content.guide.trim());
 workflow.confirmSwitch({taskId:done.taskId,newThreadId:'synthetic-foreground-next',operationWatermark:done.startup.operationWatermark});assert.equal(workflow.status().state,'completed');
 const count=requests.length;await workflow.checkpoint(input);assert.equal(requests.length,count);
});
