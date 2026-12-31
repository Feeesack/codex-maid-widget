'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createChatProject}=require('../src/chat-project.cjs'),{createConversation}=require('../src/chat-archive.cjs');
const {MemoryStore}=require('../src/chat-memory.cjs'),{createDefaultPersona}=require('../src/chat-persona.cjs');
const {ChatWorkflow}=require('../src/chat-workflow.cjs'),{sourceBatchesAsync}=require('../src/chat-summary.cjs');
const {LIMITS}=require('../src/chat-policy.cjs');
const measure=text=>Buffer.byteLength(text,'utf8');
function fixture(t,source='合成资料中的条件与后续仍需保留。',behavior){
 const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'挂件 分页隔离 ')),parentDir=path.join(sandbox,'自定义数据 中文 spaces');fs.mkdirSync(parentDir);
 const project=createChatProject({parentDir,userNickname:'隔离测试'}),memory=new MemoryStore({projectRoot:project.root,fs,countTokens:measure});
 memory.initialize({pet_name:'合成桌宠',user_nickname:'隔离测试',persona:createDefaultPersona({user_nickname:'隔离测试'})});
 const f={sandbox,project,memory,measure,requests:[],history:{close(){},resolveReference:()=>false,syncIndex:async()=>({status:'ready'})}};
 f.runtime={readOwnThread:async(threadId,input)=>input?{threadId,sourceRecoveryVerified:true,complete:true,nextCursor:null,data:[{id:'synthetic-turn',status:'completed',fullItems:true,items:[{id:'synthetic-user',turnId:'synthetic-turn',role:'user',contentComplete:true,content:[{text:source}]}]}]}:{status:'idle'},
  generate:async input=>{const data=JSON.parse(input.input);f.requests.push({input,data});if(behavior){const override=await behavior(input,data,f);if(override)return override;}
   let output;if(Array.isArray(data.sources))output={changes:[],maintenanceSignals:[],summary:{text:'保留合成原文与条件。',guide:'回查完整原文。',entries:[{text:'后续未知，不推断完成。',refs:[data.sources[0].ref]}]}};
   else if(data.leaf)output={text:'合成摘要的精简索引。',guide:'查阅原始L1。',entries:[{text:'条件仍有效。',refs:[data.leaf.ref]}]};
   else if(Array.isArray(data.children))output={text:'合成父层摘要。',guide:'查阅各直接子节点。',entries:data.children.map(c=>({text:'子摘要条件保留。',refs:[c.ref]}))};
   else if(Array.isArray(data.latest))output={text:'合成近期交接。',refs:[data.latest.at(-1).ref]};
   else if(Array.isArray(data.entries))output={segments:[]};
   else throw Error('Unexpected isolated generation shape');
   return {status:'completed',finalText:JSON.stringify(output)};
  }};
 f.make=()=>new ChatWorkflow({projectRoot:project.root,runtime:f.runtime,memory,fs,countTokens:measure,history:f.history});f.workflow=f.make();
 f.conversation=createConversation({root:project.root,startedAt:'2026-10-30T14:00:00+08:00',timezone:'Asia/Shanghai',nativeThreadId:'synthetic-thread'});
 f.input={conversation:f.conversation,cutoffTurnId:'synthetic-turn',terminal:'completed',window:160000};
 t.after(()=>{const target=fs.realpathSync(sandbox),parent=fs.realpathSync(os.tmpdir());assert.equal(path.dirname(target),parent);assert.ok(path.basename(target).startsWith('挂件 分页隔离 '));fs.rmSync(target,{recursive:true,force:true});});
 return f;
}
function plannedJob(f,id='synthetic-plan'){
 f.workflow.generator.begin({id,sourceWatermark:'synthetic-fingerprint',operationWatermark:f.memory.getState().operationWatermark});
 const job={schema:'codex-maid-workflow/1',id,state:'running',stage:'memory',completed:{archive:{sourceFingerprint:'synthetic-fingerprint'}}};
 f.workflow.journal.write('memory/maintenance/workflow.jsonl',job);return job;
}
test('small source pages use a durable 6144-unit plan before dispatch and expose actual batch phases',async t=>{
 const observed=[];const f=fixture(t,'合成边界和末尾更正。'.repeat(900),(input,data,value)=>{
  if(data.sources){const status=value.workflow.status();observed.push(status.memoryProgress);assert.equal(status.memoryPlan.version,2);assert.equal(status.memoryProgress.phase,'preparing');
   input.onEvent({type:'locator',threadId:'synthetic-maintenance',turnId:'synthetic-native-turn',requestId:input.requestId});
   const generating=value.workflow.status().memoryProgress;assert.equal(generating.phase,'generating');assert.equal(typeof generating.startedAt,'number');assert.ok(generating.elapsedMs>=0);
  }
 });
 const result=await f.workflow.checkpoint(f.input),status=f.workflow.status();assert.equal(result.state,'startup-ready');
 assert.equal(status.memoryPlan.sourceLimit,6144);assert.ok(status.memoryPlan.batchCount>1);assert.equal(status.timePolicy,'until-stopped');
 assert.equal(status.memoryProgress.completed,status.memoryPlan.batchCount);assert.equal(status.memoryProgress.current,status.memoryPlan.batchCount);assert.equal(status.memoryProgress.phase,'completed');
 assert.equal(observed.length,status.memoryPlan.batchCount);assert.ok(observed.every((p,i)=>p.current===i+1&&p.completed===i&&p.total===observed.length));
 const extractionIds=Object.keys(f.workflow.generator.task(result.taskId).batches).filter(id=>id.startsWith('extract-'));assert.ok(extractionIds.every(id=>/^extract-v2-\d+-\d+$/.test(id)));
 assert.ok(Array.from({length:status.memoryPlan.batchCount},(_,i)=>f.memory.operationReceipt(`${result.taskId}-m${i}`)).every(Boolean));
});
test('a 1 MiB UTF8 source adapts pages to the 96-call and retained token budgets without native I/O',async t=>{
 const source='汉'.repeat(Math.floor(LIMITS.bytes/3)),f=fixture(t,source);
 assert.ok(measure(source)<=LIMITS.bytes);const result=await f.workflow.checkpoint(f.input),status=f.workflow.status(),ledger=f.workflow.generator.task(result.taskId);
 assert.ok(status.memoryPlan.sourceLimit>6144&&status.memoryPlan.sourceLimit<=18000);assert.ok(status.memoryPlan.batchCount+12<=96);
 assert.ok(ledger.used.calls<=96);assert.ok(ledger.used.input<=3000000);assert.ok(ledger.used.output<=640000);
 assert.ok(status.memoryPlan.outputLimit<=LIMITS.node-80*16-256);assert.equal(status.memoryProgress.completed,status.memoryPlan.batchCount);
 const pages=f.requests.filter(r=>r.data.sources);assert.equal(pages.length,status.memoryPlan.batchCount);assert.ok(pages.every(r=>r.input.maxOutputTokens===status.memoryPlan.outputLimit));
 assert.equal(pages.flatMap(r=>r.data.sources).map(p=>p.text).join(''),source);
});
test('a saved v2 plan and completed extraction survive reopening without recalculation or another paid request',async t=>{
 const f=fixture(t),commit=f.memory.commitCheckpoint.bind(f.memory);let first=true;
 f.memory.commitCheckpoint=input=>{if(first){first=false;throw Error('synthetic durable commit boundary');}return commit(input);};
 await assert.rejects(f.workflow.checkpoint(f.input),/durable commit boundary/);
 const failed=f.workflow.status(),plan=structuredClone(failed.memoryPlan),paid=f.requests.filter(r=>r.data.sources).length;
 f.workflow=f.make();const job=f.workflow.journal.read('memory/maintenance/workflow.jsonl'),ledger=f.workflow.generator.task(job.id);
 ledger.used.output+=1000;f.workflow.generator.journal.write(`memory/maintenance/generation/${job.id}.jsonl`,ledger);
 const unchanged=await f.workflow._memoryBatches(job,[{ref:`${f.conversation.conversationId}/M000001/P01`,text:'合成资料中的条件与后续仍需保留。'}],plan.sourceFingerprint);assert.deepEqual(unchanged.plan,plan);
 const done=await f.workflow.checkpoint(f.input);assert.equal(done.state,'startup-ready');assert.deepEqual(f.workflow.status().memoryPlan,plan);assert.equal(f.requests.filter(r=>r.data.sources).length,paid);
 const total=f.requests.length;await f.workflow.checkpoint(f.input);assert.equal(f.requests.length,total);
});
test('legacy interrupted-only extraction can switch to v2 without removing earlier reserves or its archive',async t=>{
 let interrupt=true;const f=fixture(t,'合成原文。',(_input,data)=>{if(interrupt&&data.sources){interrupt=false;return {status:'interrupted'};}});
 await assert.rejects(f.workflow.checkpoint(f.input));const job=f.workflow.journal.read('memory/maintenance/workflow.jsonl'),ledger=f.workflow.generator.task(job.id),id=Object.keys(ledger.batches)[0],oldId=id.replace('extract-v2-','extract-');
 ledger.batches[oldId]=ledger.batches[id];delete ledger.batches[id];delete job.memoryPlan;delete job.memoryProgress;
 f.workflow.generator.journal.write(`memory/maintenance/generation/${job.id}.jsonl`,ledger);f.workflow.journal.write('memory/maintenance/workflow.jsonl',job);
 const original=structuredClone(ledger.batches[oldId]),used=structuredClone(ledger.used),archive=fs.readFileSync(f.workflow.journal.file(job.completed.archive.relativePath));
 const done=await f.workflow.checkpoint(f.input),after=f.workflow.generator.task(job.id);
 assert.equal(done.state,'startup-ready');assert.equal(f.workflow.status().memoryPlan.version,2);assert.deepEqual(after.batches[oldId],original);assert.ok(after.used.calls>used.calls&&after.used.output>used.output);
 assert.deepEqual(fs.readFileSync(f.workflow.journal.file(job.completed.archive.relativePath)),archive);assert.ok(f.memory.operationReceipt(`${job.id}-m0`));
});
test('unknown legacy execution fixes the original pagination and never replays it',async t=>{
 const f=fixture(t,'合成未知派发。',(_input,data)=>data.sources?{status:'unknown'}:null);
 await assert.rejects(f.workflow.checkpoint(f.input),{code:'CHAT_EXECUTION_UNKNOWN'});const job=f.workflow.journal.read('memory/maintenance/workflow.jsonl'),ledger=f.workflow.generator.task(job.id),id=Object.keys(ledger.batches)[0];
 ledger.batches[id.replace('extract-v2-','extract-')]=ledger.batches[id];delete ledger.batches[id];delete job.memoryPlan;delete job.memoryProgress;
 f.workflow.generator.journal.write(`memory/maintenance/generation/${job.id}.jsonl`,ledger);f.workflow.journal.write('memory/maintenance/workflow.jsonl',job);
 const count=f.requests.length;await assert.rejects(f.workflow.checkpoint(f.input),{code:'CHAT_EXECUTION_UNKNOWN'});
 assert.equal(f.requests.length,count);assert.equal(f.workflow.status().memoryPlan.version,1);assert.equal(f.workflow.status().memoryPlan.sourceLimit,18000);
});
test('legacy partial work keeps per-request output fingerprints and reuses completed pages',async t=>{
 let rejectSecond=true,memoryRequests=0;const f=fixture(t,'A'.repeat(22000),(_input,data)=>{if(data.sources&&++memoryRequests===2&&rejectSecond){rejectSecond=false;throw Object.assign(Error('synthetic pre-dispatch failure'),{executionState:'not-executed',code:'CHAT_SYNTHETIC_REJECTED'});}});
 const original=f.workflow._memoryBatches.bind(f.workflow);
 f.workflow._memoryBatches=async(job,parts,fingerprint)=>{if(!job.memoryPlan){const batches=await sourceBatchesAsync(parts,{countTokens:measure,limit:18000});job.memoryPlan={version:1,sourceLimit:18000,batchCount:batches.length,outputLimit:6000,sourceFingerprint:fingerprint};}return original(job,parts,fingerprint);};
 await assert.rejects(f.workflow.checkpoint(f.input),{code:'CHAT_SYNTHETIC_REJECTED'});
 const job=f.workflow.journal.read('memory/maintenance/workflow.jsonl'),oldPlan=job.memoryPlan;delete job.memoryPlan;f.workflow.journal.write('memory/maintenance/workflow.jsonl',job);
 f.workflow=f.make();const done=await f.workflow.checkpoint(f.input);assert.equal(done.state,'startup-ready');assert.equal(f.workflow.status().memoryPlan.version,1);
 const requests=f.requests.filter(r=>r.data.sources);assert.equal(requests.length,oldPlan.batchCount+1);assert.equal(requests.at(-1).input.maxOutputTokens,6000);
 assert.deepEqual(requests.at(-1).data,requests[1].data);assert.equal(f.workflow.status().memoryProgress.completed,oldPlan.batchCount);
});
test('plan baselines reject source changes and never migrate already committed memory to v2',async t=>{
 const f=fixture(t),job=plannedJob(f),parts=[{ref:'C-synthetic/M01/P01',text:'synthetic'}];
 const first=await f.workflow._memoryBatches(job,parts,'synthetic-fingerprint');assert.equal(first.plan.version,2);
 await assert.rejects(f.workflow._memoryBatches(job,parts,'changed-fingerprint'),{code:'CHAT_MEMORY_PLAN_CHANGED'});
 delete job.memoryPlan;job.completed['memory-0']={batchId:'extract-0-1'};
 const legacy=await f.workflow._memoryBatches(job,parts,'synthetic-fingerprint');assert.equal(legacy.plan.version,1);
});
test('active view progress uses its own native turn and pauses its observed elapsed time',t=>{
 const f=fixture(t),job=plannedJob(f),ledger=f.workflow.generator.task(job.id);
 job.memoryProgress={current:1,total:1,completed:1,batchId:'extract-v2-0-1'};
 ledger.batches['extract-v2-0-1']={stage:'memory',status:'completed',startedAt:1000,finishedAt:1200};
 ledger.batches['view-facts-1-0']={stage:'memory',status:'inflight',startedAt:2000,locator:{turnId:'synthetic-view-turn'}};
 f.workflow.generator.journal.write(`memory/maintenance/generation/${job.id}.jsonl`,ledger);f.workflow.journal.write('memory/maintenance/workflow.jsonl',job);f.workflow.clock=()=>5000;
 const active=f.workflow.status().memoryProgress;assert.equal(active.step,'views');assert.equal(active.phase,'generating');assert.equal(active.completed,1);assert.equal(active.startedAt,2000);assert.equal(active.elapsedMs,3000);
 f.workflow.stop();f.workflow.clock=()=>9000;const paused=f.workflow.status();assert.equal(paused.state,'paused');assert.equal(paused.memoryProgress.elapsedMs,3000);
});
