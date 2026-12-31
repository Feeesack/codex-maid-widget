'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createChatProject}=require('../src/chat-project.cjs'),{MemoryStore}=require('../src/chat-memory.cjs'),{createDefaultPersona}=require('../src/chat-persona.cjs'),{ChatMemoryReviews}=require('../src/chat-memory-reviews.cjs'),{ChatJournal}=require('../src/chat-journal.cjs');
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fixture(t){const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'待复核 中文 spaces ')),parentDir=path.join(sandbox,'自定义数据');fs.mkdirSync(parentDir);const project=createChatProject({parentDir,userNickname:'合成测试'}),memory=new MemoryStore({projectRoot:project.root,countTokens:Buffer.byteLength});memory.initialize({pet_name:'合成桌宠',user_nickname:'合成测试',persona:createDefaultPersona({user_nickname:'合成测试'})});const journal=new ChatJournal(project.root),reads=[],io={...fs,readFileSync(file,...args){reads.push(String(file));return fs.readFileSync(file,...args);}};const reviews=new ChatMemoryReviews({projectRoot:project.root,memory,fs:io});t.after(()=>{const target=fs.realpathSync(sandbox);assert.equal(path.dirname(target),fs.realpathSync(os.tmpdir()));assert.ok(path.basename(target).startsWith('待复核 中文 spaces '));fs.rmSync(target,{recursive:true,force:true});});return{project,memory,journal,reviews,reads};}
function report(f,taskId='synthetic-old',disposition='deferred',commit=true){
 const artifact=`memory/maintenance/results/${taskId}-extract.jsonl`,output={changes:[{module:'persona',action:'upsert',automatic:false,payload:JSON.stringify({names:{pet_name:'保留为提案的新称呼'}}),refs:['C-synthetic/M01/P01']}]};
 f.journal.write(artifact,{output});f.journal.write(`memory/maintenance/generation/${taskId}.jsonl`,{schema:'codex-maid-generation/1',id:taskId,batches:{extract:{status:'completed',artifact,outputDigest:digest(output)}}});
 f.journal.write(`memory/maintenance/reviews/${taskId}-0.jsonl`,{schema:'codex-maid-extraction-review/1',taskId,batchId:'extract',artifact,sourceWatermark:'frozen',review:[{index:0,module:'persona',disposition,reason:'stale-names'}]});
 if(commit){const state=f.memory.getState();f.memory.commitCheckpoint({taskId:`${taskId}-m0`,baseVersions:Object.fromEntries(Object.entries(state.modules).map(([key,value])=>[key,value.version])),operationWatermark:state.operationWatermark,sourceWatermark:'frozen',patches:[]});}
 return{artifact,output};
}
test('automatic processing history stays metadata-only and resolves legacy proposals without user action',t=>{
 const f=fixture(t);report(f);report(f,'synthetic-next','conflict');report(f,'synthetic-uncommitted','deferred',false);f.reads.length=0;
 const list=f.reviews.list({limit:1});assert.equal(list.total,2);assert.equal(list.nextOffset,1);assert.equal(list.items.length,1);assert.equal(list.items[0].proposal,undefined);assert.ok(f.reads.every(file=>!file.includes(path.join('maintenance','results'))));
 const read=f.reviews.read({reviewId:list.items[0].reviewId});assert.equal(read.current.names.pet_name,'合成桌宠');assert.equal(read.proposal.names.pet_name,'保留为提案的新称呼');assert.deepEqual(read.sources,['C-synthetic/M01/P01']);
 assert.deepEqual(f.reviews.summary(),{available:true,automatic:true,pending:0,deferred:0,conflicts:0,applied:0,skipped:2,normalized:0});
 assert.ok(f.reviews.list().items.every(item=>item.status==='resolved'));assert.equal(f.reviews.reconcile().resolved,0);
});
test('old dismiss clients cannot reopen or overwrite automatic decisions; reopening preserves current memory',t=>{
 const f=fixture(t);report(f);const item=f.reviews.list().items[0],head=fs.readFileSync(f.journal.file('memory/head.jsonl'));
 assert.equal(f.reviews.dismiss({reviewId:item.reviewId}).status,'resolved');assert.equal(f.reviews.dismiss({reviewId:item.reviewId}).status,'resolved');assert.deepEqual(fs.readFileSync(f.journal.file('memory/head.jsonl')),head);
 const reopened=new ChatMemoryReviews({projectRoot:f.project.root,memory:f.memory});assert.equal(reopened.list().items[0].status,'resolved');assert.equal(reopened.summary().pending,0);assert.equal(f.memory.getModule('persona').names.pet_name,'合成桌宠');
});
test('review selection rejects foreign IDs, caller paths and changed generation artifacts',t=>{
 const f=fixture(t),other=fixture(t),saved=report(f);report(other,'synthetic-other');const id=f.reviews.list().items[0].reviewId;
 assert.throws(()=>f.reviews.read({reviewId:'../memory/head.jsonl'}),{code:'CHAT_INPUT_INVALID'});assert.throws(()=>other.reviews.read({reviewId:id}),{code:'CHAT_REVIEW_MISSING'});
 f.journal.write(saved.artifact,{output:{...saved.output,changes:[]}});assert.throws(()=>f.reviews.read({reviewId:id}),{code:'CHAT_GENERATION_RESULT_CHANGED'});
});
