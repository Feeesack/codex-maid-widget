'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const schema={type:'object',properties:{text:{type:'string'}},required:['text'],additionalProperties:false};
for(const folder of ['src','macos/src']){
 const {ChatGeneration}=require('../'+folder+'/chat-generation.cjs');
 function setup(t,runtime,limits={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'maid-time-隔离 '));
  const worker=new ChatGeneration({projectRoot:root,runtime,countTokens:text=>Buffer.byteLength(text),limits});worker.begin({id:'task',sourceWatermark:'synthetic-source'});
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return {worker,input:{taskId:'task',batchId:'one',stage:'memory',instructions:'Synthetic data only.',input:'Synthetic.',outputSchema:schema,maxOutputTokens:100}};
 }
 test(folder+': accepted maintenance has no automatic timer and elapsed time does not reset or bypass the call budget',async t=>{
  let resolve,received,calls=0,elapsed=0;
  const {worker,input}=setup(t,{generate:async value=>{calls++;received=value;if(calls===1)return new Promise(done=>{resolve=done;});return {status:'completed',finalText:'{"text":"second"}'};}},{calls:2});
  worker.monotonic=()=>elapsed;
  const originalTimeout=global.setTimeout,originalClear=global.clearTimeout,scheduled=[];
  global.setTimeout=(callback,delay)=>{const handle={callback,delay,unref(){return this;}};scheduled.push(handle);return handle;};global.clearTimeout=()=>{};
  try{
   const pending=worker.request(input);await Promise.resolve();assert.equal(received.waitForCompletion,true);assert.equal(received.signal.aborted,false);assert.equal(scheduled.length,0);
   elapsed=1500000;assert.equal(received.signal.aborted,false);resolve({status:'completed',finalText:'{"text":"completed after extended work"}'});
   assert.equal((await pending).output.text,'completed after extended work');assert.equal(worker.task('task').used.activeMs,1500000);assert.equal(worker.task('task').timePolicy,'until-stopped');
   assert.equal((await worker.request({...input,batchId:'two'})).output.text,'second');assert.equal(calls,2);
   await assert.rejects(worker.request({...input,batchId:'three'}),{code:'CHAT_GENERATION_TASK_BUDGET'});assert.equal(calls,2);assert.equal(worker.task('task').used.activeMs,1500000);
  }finally{global.setTimeout=originalTimeout;global.clearTimeout=originalClear;}
 });
 test(folder+': user stop still interrupts unlimited maintenance and permits only a terminal-confirmed resume',async t=>{
  let inputSignal,elapsed=0,calls=0;
  const {worker,input}=setup(t,{generate:value=>{calls++;inputSignal=value.signal;value.onEvent({type:'locator',threadId:'synthetic-thread',turnId:'synthetic-turn',requestId:value.requestId});return new Promise(resolve=>value.signal.addEventListener('abort',()=>resolve({status:'interrupted',threadId:'synthetic-thread',turnId:'synthetic-turn',requestId:value.requestId}),{once:true}));}});
  worker.monotonic=()=>elapsed;const pending=worker.request(input);await Promise.resolve();elapsed=180000;worker.stop();
  await assert.rejects(pending,{code:'CHAT_GENERATION_INTERRUPTED'});assert.equal(inputSignal.aborted,true);assert.equal(worker.task('task').batches.one.status,'interrupted');assert.equal(worker.task('task').used.activeMs,180000);
  worker.resume();worker.runtime.generate=async()=>{calls++;return {status:'completed',finalText:'{"text":"resumed"}'};};assert.equal((await worker.request(input)).output.text,'resumed');assert.equal(calls,2);assert.equal(worker.task('task').used.calls,2);
 });
 test(folder+': unlimited waiting never authorizes replay after a connection loss',async t=>{
  let calls=0;const {worker,input}=setup(t,{generate:async value=>{calls++;assert.equal(value.waitForCompletion,true);value.onEvent({type:'locator',threadId:'synthetic-thread',turnId:'synthetic-turn',requestId:value.requestId});throw Object.assign(Error('Synthetic disconnect'),{code:'DISCONNECTED',executionState:'unknown'});}});
  await assert.rejects(worker.request(input),{executionState:'unknown'});await assert.rejects(worker.request(input),{code:'CHAT_EXECUTION_UNKNOWN'});assert.equal(calls,1);assert.equal(worker.task('task').batches.one.status,'unknown');
 });
}
