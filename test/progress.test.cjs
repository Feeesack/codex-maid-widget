const {Monitor,Thread,parse}=require('../src/progress.cjs');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),os=require('node:os');
require('node:test')('reads progress across long output, partial records and concurrent threads', async () => {
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'progress-test-'));
 const line=(type,payload)=>JSON.stringify({type,timestamp:new Date().toISOString(),payload})+'\n';
 const head=line('session_meta',{originator:'Codex Desktop',thread_source:'user'});
 const item=line('event_msg',{type:'item_completed',item:{type:'AgentMessage',phase:'commentary',id:'42',content:[{type:'Text',text:'正在处理'}]}});
 const msg=(text,id)=>line('response_item',{type:'message',phase:'commentary',role:'assistant',id,content:[{type:'output_text',text}]});
 const a=path.join(tmp,'rollout-a.jsonl'),b=path.join(tmp,'rollout-b.jsonl');
 try{
   fs.writeFileSync(a,head+item+msg('正在处理','42')+line('response_item',{type:'function_call_output',output:'x'.repeat(2600000)}));
   fs.writeFileSync(b,head);
   const m=new Monitor(tmp);
   assert.deepEqual((await m.scan()).map(e=>e.text),['正在处理']);
   const partial=Buffer.from(msg('新的进度','43'));
   fs.appendFileSync(a,partial.subarray(0,-7));
   assert.equal((await m.scan()).length,0);
   fs.appendFileSync(a,partial.subarray(-7));
   fs.appendFileSync(a,item+msg('正在处理','42')+msg('连续更新','44'));
   fs.appendFileSync(b,line('event_msg',{type:'agent_message',phase:'commentary',message:'另一任务'}));
   assert.deepEqual((await m.scan()).map(e=>e.text).sort(),['新的进度','正在处理','连续更新','另一任务'].sort());
   fs.appendFileSync(a,line('event_msg',{type:'task_complete',last_agent_message:'已完成'}));
   assert.equal((await m.scan())[0].kind,'final');
   assert.equal(m.active(Date.now())[0].last.text,'另一任务');
   assert.equal(parse(line('response_item',{type:'message',role:'user',content:[{type:'output_text',text:'ignore'}]})),undefined);
   console.log('PASS long output, incremental split, parallel threads, dedupe, filtering and completion');
 }finally{fs.unlinkSync(a);fs.unlinkSync(b);fs.rmdirSync(tmp);}
});