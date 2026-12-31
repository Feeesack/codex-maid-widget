'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto'),{EventEmitter}=require('node:events');
const schema={type:'object',properties:{ok:{type:'boolean'}},required:['ok'],additionalProperties:false};
for(const variant of ['..','../macos']){
 const {ChatRuntime}=require(path.join(__dirname,variant,'src/chat-runtime.cjs'));
 const {ChatGeneration}=require(path.join(__dirname,variant,'src/chat-generation.cjs'));
 const {RECOVERY_SCENARIOS}=require(path.join(__dirname,variant,'src/chat-transport.cjs'));
 function fixture(t){
  // Both the runtime and every dependency receive explicit synthetic roots.
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'maid-quota-中文 space ')),root=path.join(base,'项目'),home=path.join(base,'隔离 Codex'),data=path.join(base,'自定义数据');
  for(const p of [root,home,data])fs.mkdirSync(p);
  const executable=path.join(base,'synthetic native.exe');fs.writeFileSync(executable,'synthetic native executable');
  const digest=createHash('sha256').update(fs.readFileSync(executable)).digest('hex'),written=[];let thread=0,child;
  const runtime=new ChatRuntime({projectRoot:root,dataDir:data,codexHome:home,codexPath:executable,timeoutMs:25,
   env:{PATH:'',HOME:home,USERPROFILE:home,CODEX_HOME:home},resolveExecutable:async()=>executable,
   admitNative:async()=>({executableSha256:digest,cliVersion:'synthetic-cli',schemaFingerprint:'a'.repeat(64),catalogPath:path.join(data,'synthetic-catalog.json'),models:[{model:'gpt-6.1-sol',nominal:272000,percent:95}],
    proof:{revision:10,cliVersion:'synthetic-cli',executableSha256:digest,schemaFingerprint:'a'.repeat(64),catalogSha256:null,verifiedAt:Date.now()-1,expiresAt:Date.now()+60000,
     checks:Object.fromEntries([...RECOVERY_SCENARIOS,'effectiveWindow','effort','context','failed','interrupted','controlledTool','imageDelivered','globalToolsSuppressed'].map(key=>[key,true]))}}),
   spawn:()=>{
    const process=new EventEmitter();child=process;process.stdout=new EventEmitter();process.stdout.setEncoding=()=>{};process.stderr=new EventEmitter();process.stdin=new EventEmitter();process.stdin.destroy=()=>{};process.kill=()=>{};
    const emit=value=>process.stdout.emit('data',JSON.stringify(value)+'\n');
    process.stdin.write=(text,callback)=>{
     const message=JSON.parse(text);written.push(message);callback?.();let result={};
     if(message.method==='account/rateLimits/read')return true; // A real endpoint can stall independently of turn generation.
     if(message.method==='account/read')result={account:{type:'chatgpt',planType:'synthetic'}};
     else if(message.method==='config/read')result={config:{}};
     else if(message.method==='model/list')result={data:[{model:'gpt-6.1-sol',id:'gpt-6.1-sol',supportedReasoningEfforts:[{reasoningEffort:'medium'}]}]};
     else if(message.method==='thread/start')result={thread:{id:'synthetic-thread-'+(++thread),cwd:root,createdAt:1}};
     else if(message.method==='thread/read')result={thread:{id:message.params.threadId,cwd:root,status:{type:'idle'}}};
     else if(message.method==='turn/start'){
      const threadId=message.params.threadId,turn={id:'synthetic-turn-'+thread,status:'inProgress'};result={turn};
      setTimeout(()=>{emit({method:'item/completed',params:{threadId,turnId:turn.id,item:{type:'agentMessage',id:'synthetic-answer-'+thread,phase:'final_answer',text:'{"ok":true}'}}});emit({method:'turn/completed',params:{threadId,turn:{...turn,status:'completed'}}});},1);
     }
     if(message.id!==undefined)queueMicrotask(()=>emit({id:message.id,result}));return true;
    };return process;
   }});
  t.after(()=>{runtime.close();fs.rmSync(base,{recursive:true,force:true});});
  return {root,runtime,written,get child(){return child;}};
 }
 test(variant+': required extraction, views, tree and handoff all dispatch while the unrelated quota endpoint is stalled',async t=>{
  const f=fixture(t),worker=new ChatGeneration({projectRoot:f.root,runtime:f.runtime,countTokens:text=>Buffer.byteLength(text)});worker.begin({id:'checkpoint',sourceWatermark:'synthetic-source'});
  for(const [batchId,stage]of [['extract','memory'],['view-persona','memory'],['view-user','memory'],['view-facts','memory'],['parent','tree'],['handoff','handoff'],['validation','validate'],['load','load']]){
   assert.equal((await worker.request({taskId:'checkpoint',batchId,stage,instructions:'Synthetic checkpoint.',input:'Synthetic only.',outputSchema:schema,maxOutputTokens:100})).output.ok,true);
  }
  assert.equal(f.written.filter(message=>message.method==='account/rateLimits/read').length,0);
  assert.equal(f.written.filter(message=>message.method==='turn/start').length,8);assert.equal(worker.task('checkpoint').used.calls,8);assert.equal(f.runtime.generationDispatchGuards.size,0);
 });
 test(variant+': the existing pre-dispatch quota TIMEOUT resumes once without replaying completed extraction',async t=>{
  const f=fixture(t),generate=f.runtime.generate.bind(f.runtime),worker=new ChatGeneration({projectRoot:f.root,runtime:f.runtime,countTokens:text=>Buffer.byteLength(text)});worker.begin({id:'checkpoint',sourceWatermark:'synthetic-source'});
  const request={taskId:'checkpoint',batchId:'extract',stage:'memory',instructions:'Synthetic only.',input:'Synthetic only.',outputSchema:schema,maxOutputTokens:100};
  await worker.request(request);
  f.runtime.generate=options=>generate({...options,mandatoryMaintenance:false});
  await assert.rejects(worker.request({...request,batchId:'view-persona'}),{code:'TIMEOUT',executionState:'not-executed'});
  const failed=worker.task('checkpoint').batches['view-persona'];assert.equal(failed.status,'failed');assert.equal(failed.rpcMethod,'account/rateLimits/read');assert.ok(failed.locator.threadId);assert.equal(failed.locator.turnId,undefined);
  f.runtime.generate=generate;
  assert.equal((await worker.request(request)).reused,true);
  assert.equal((await worker.request({...request,batchId:'view-persona'})).output.ok,true);
  assert.equal(f.written.filter(message=>message.method==='turn/start').length,2);assert.equal(worker.task('checkpoint').batches['view-persona'].attempts,2);assert.equal(worker.task('checkpoint').used.calls,3);
 });
 test(variant+': required maintenance honors a fresh local exhausted observation and retains capacity and native dispatch guards',async t=>{
  const f=fixture(t);await f.runtime.start();const controller=new AbortController(),options={mandatoryMaintenance:true,waitForCompletion:true,signal:controller.signal,input:'Synthetic only.',outputSchema:schema,maxOutputTokens:100};
  f.runtime.lastQuota={scope:`${f.runtime.quotaScope}:${f.runtime.authRevision}`,observedAt:Date.now(),windowId:`300:${Math.floor(Date.now()/1000)+3600}`,remaining:0,weekBlocked:false};
  await assert.rejects(f.runtime.generate(options),{code:'CHAT_QUOTA_EXHAUSTED',executionState:'not-executed'});assert.equal(f.written.filter(message=>message.method==='turn/start').length,0);
  f.runtime.lastQuota=null;f.runtime.options.beforeDispatch=()=>{throw Object.assign(Error('Synthetic newer save'),{code:'CHAT_CONTEXT_CHANGED'});};
  await assert.rejects(f.runtime.generate(options),{code:'CHAT_CONTEXT_CHANGED',executionState:'not-executed'});assert.equal(f.written.filter(message=>message.method==='turn/start').length,0);
  f.runtime.options.beforeDispatch=undefined;const capacity=f.runtime._capacity;f.runtime._capacity=()=>{throw Object.assign(Error('Synthetic capacity'),{code:'CHAT_HANDOFF_REQUIRED'});};
  await assert.rejects(f.runtime.generate(options),{code:'CHAT_HANDOFF_REQUIRED',executionState:'not-executed'});f.runtime._capacity=capacity;assert.equal(f.written.filter(message=>message.method==='turn/start').length,0);
 });
 test(variant+': ordinary sends and dreams keep their quota preflight and cannot opt in through public send options',async t=>{
  const f=fixture(t);await f.runtime.start();const thread=await f.runtime.startThread();
  await assert.rejects(f.runtime.send(thread.threadId,{text:'Synthetic ordinary send.',mandatoryMaintenance:true}),{code:'TIMEOUT',executionState:'not-executed'});
  const controller=new AbortController();
  for(const options of [{mandatoryMaintenance:'true',signal:controller.signal,waitForCompletion:true},{mandatoryMaintenance:true,signal:controller.signal},{mandatoryMaintenance:true,purpose:'dream',signal:controller.signal}])await assert.rejects(f.runtime.generate(options),{code:'INVALID_MAINTENANCE_POLICY',executionState:'not-executed'});
  assert.equal(f.written.filter(message=>message.method==='turn/start').length,0);assert.equal(f.written.filter(message=>message.method==='account/rateLimits/read').length,1);
 });
}
