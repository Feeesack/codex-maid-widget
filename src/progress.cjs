'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const io=fs.promises;
const clean=s=>String(s||'').replace(/\[([^\]]{1,200})\]\([^)]+\)/g,'$1')
  .replace(/(?:[A-Z]:\\|https?:\/\/|sk-[a-z\d_-]{12})[^\s，。；、]*/ig,'…')
  .replace(/[*\x60#]+/g,'').replace(/\s+/g,' ').trim();
function parse(line){
  if(!/task_started|turn_aborted|task_complete|task_failed|AgentMessage|agent_message|output_text|PlanUpdate|update_plan|CommandExecution|FileChange|McpToolCall/.test(line))return;
  let d;try{d=JSON.parse(line);}catch{return;}
  const at=Date.parse(d?.timestamp), p=d?.payload;
  if(!p || !Number.isFinite(at) || at>Date.now()+60000)return;
  let m=null;
  if(d.type==='event_msg'){
    if(p.type==='task_started')return {at,kind:'start',text:'已收到任务，正在处理。'};
    if(p.type==='turn_aborted'||p.type==='task_failed')return {at,kind:'stop',text:p.type==='turn_aborted'?'本轮任务已中断。':'任务出错，请回到 Codex 查看。'};
    if(p.type==='task_complete')return {at,kind:'end',text:clean(p.last_agent_message)||'本轮已结束。'};
    if(p.type==='agent_message')m=p;
    if(p.type==='item_completed'){
      if(p.item?.type==='AgentMessage')m=p.item;
      if(['CommandExecution','FileChange','McpToolCall'].includes(p.item?.type))return {at,kind:'activity'};
      if(p.item?.type==='PlanUpdate' && typeof p.item.text==='string')return {at,kind:'plan',text:clean(p.item.text)};
    }
  }else if(d.type==='response_item'){
    if(p.type==='message' && p.role==='assistant')m=p;
    if(p.type==='function_call'&&p.name==='update_plan'){
      try{
        const list=JSON.parse(p.arguments).plan,step=list.find(v=>v.status==='in_progress');
        if(step)return {at,kind:'plan',text:(list.indexOf(step)+1)+' / '+list.length+'  '+clean(step.step)};
      }catch{}
    }
  }
  if(!m || (m.phase!=null && !['commentary','final_answer'].includes(m.phase)))return;
  const text=clean(Array.isArray(m.content)?m.content.filter(v=>['Text','output_text'].includes(v?.type)).map(v=>v.text).join(' '):m.message);
  if(text && !text.startsWith('::'))return {at,kind:m.phase==='final_answer'?'final':'progress',text,id:m.id};
}
class Thread {
  constructor(){this.offset=0;this.buffer=Buffer.alloc(0);this.last=null;this.n=0;this.time=0;}
  accept(e){
    if(!e)return;
    if(e.kind==='activity'){this.time=e.at;this.n++;return;}
    if(e.kind==='end' && ['final','stop'].includes(this.last?.kind))return;
    if(this.last && ((e.id && e.id===this.last.id) || (e.kind===this.last.kind && e.text===this.last.text && Math.abs(e.at-this.last.at)<3000 && !(e.id && this.last.id))))return;
    if(e.kind==='start')this.n=0;
    if(e.kind==='end')e.kind='final';
    if(!e.text)return;
    e.text=Array.from(e.text).slice(0,e.kind==='final'?145:600).join('')+(Array.from(e.text).length>(e.kind==='final'?145:600)?'…':'');
    this.time=e.at;this.last=e;return e;
  }
  async load(file,stat){
    if(this.skip||this.offset===stat.size)return [];
    const handle=await io.open(file,'r'),fresh=!this.offset,out=[];
    try{
      if(fresh){
        const buf=Buffer.alloc(Math.min(1024*1024,stat.size));
        await handle.read(buf,0,buf.length,0);
        let nl=buf.indexOf(10);
        if(nl<0)return [];
        const meta=JSON.parse(buf.toString('utf8',0,nl).replace(/^\uFEFF/,'')).payload;
        if(meta.originator!=='Codex Desktop'||(meta.thread_source && meta.thread_source!=='user')||typeof meta.source==='object'){
          this.skip=true;return [];
        }
        this.offset=nl+1;
        // Search backwards across large tool output, then resume at exact byte offsets.
        let cursor=stat.size;
        const floor=Math.max(this.offset,stat.size-8*1024*1024);
        while(cursor>floor){
          const pos=Math.max(cursor-524288,floor),part=Buffer.alloc(cursor-pos);
          await handle.read(part,0,part.length,pos);
          if(pos===this.offset)break;
          const nl=part.indexOf(10);
          if(nl>=0 && part.toString('utf8',nl+1).split('\n').some(line=>{const e=parse(line);return e && e.kind!=='activity';})){
            this.offset=pos+nl+1;break;
          }
          cursor=pos;
          if(cursor===floor && floor>this.offset)this.offset=floor;
        }
      }
      while(this.offset<stat.size){
        const chunk=Buffer.alloc(Math.min(524288,stat.size-this.offset));
        const {bytesRead}=await handle.read(chunk,0,chunk.length,this.offset);
        if(!bytesRead)break;
        this.offset+=bytesRead;
        let buf=Buffer.concat([this.buffer,chunk.subarray(0,bytesRead)]),i=0,j;
        while((j=buf.indexOf(10,i))>=0){
          if(!this.long && j-i<1048576){
            const e=this.accept(parse(buf.toString('utf8',i,j)));if(e)out.push(e);
          }
          i=j+1;this.long=false;
        }
        this.long=this.long||buf.length-i>1048576;
        this.buffer=this.long?Buffer.alloc(0):Buffer.from(buf.subarray(i));
      }
      return fresh?out.slice(-1):out;
    }finally{await handle.close();}
  }
}

class Monitor {
  constructor(folder){this.folder=folder;this.files=new Map();this.next=0;this.seen=new Set();}
  async scan(){
    const now=Date.now(),out=[];
    if(now>=this.next){
      const files=await io.readdir(this.folder,{recursive:true});
      for(const file of files)if(/(^|[\\/])rollout-[^\\/]+\.jsonl$/i.test(file))this.seen.add(path.join(this.folder,file));
      this.next=now+3500;
    }
    for(const file of this.seen)try{
      const s=await io.lstat(file);
      if(!s.isFile()||s.isSymbolicLink())continue;
      let t=this.files.get(file);
      if(!t || s.size<t.offset){
        if(s.mtimeMs<now-86400000 && !t)continue;
        t=new Thread();this.files.set(file,t);
      }
      const updates=await t.load(file,s);
      // Collapse a same-thread start only when this task has already advanced.
      for(let i=0;i<updates.length;i++){
        const e=updates[i];
        if(e.kind==='start' && updates[i+1] && updates[i+1].kind!=='start')continue;
        if(e.at>now-3600000)out.push(e);
      }
    }catch(err){if(err.code==='ENOENT'){this.files.delete(file);this.seen.delete(file);}}
    return out.sort((a,b)=>a.at-b.at);
  }
  active(now){
    return [...this.files.values()].filter(t=>t.last && !['final','stop'].includes(t.last.kind) && now-t.time<1800000).sort((a,b)=>b.last.at-a.last.at);
  }
}
function attach({dataDir,widget,shortcut,refreshTray,visible,translate}){
  const file=path.join(dataDir,'progress-enabled');
  let on=fs.existsSync(file),monitor=null,busy=false,queue=[],showing=null,until=0,hint=0,prev='',target;
  const diag={registered:false,enabled:on,kind:'',at:0,queued:0,ack:0,received:0};
  function send(e,ops=0){
    const w=widget();if(!w||w.isDestroyed())return;
    const value=e?{kind:e.kind,text:e.text,at:e.at,ops}:null;
    diag.at=e?.at||0;diag.kind=e?.kind||'';diag.queued=queue.length;
    const key=JSON.stringify(value);
    // A newly loaded renderer may miss the first send. Retry until drawn.
    if(prev===key && target===w.webContents && (!value || diag.ack===value.at))return;
    if(target!==w.webContents || diag.at!==diag.ack || prev!==key)diag.ack=0;
    w.webContents.send('task-progress',value);
    prev=key;target=w.webContents;
  }
  async function tick(){
    if(busy)return;
    if(!on || !visible()){monitor=null;showing=null;queue=[];until=0;send(null);return;}
    busy=true;
    try{
      const current=monitor ||= new Monitor(path.join(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),'sessions'));
      const events=await current.scan();
      if(!on||monitor!==current||!visible())return;
      const now=Date.now(),active=current.active(now);
      for(const e of events){
        if(now-e.at>30000)continue;
        queue.push(e);diag.received++;
      }
      if(queue.length && now>=until){
        showing=queue.shift();
        until=now+(showing.kind==='start'?800:Math.max(4800,Math.ceil(showing.text.length/48)*4600));
      }
      if(!queue.length && now>=until){
        if(!showing || !['final','stop'].includes(showing.kind) || now-showing.at>17000)showing=active[0]?.last||null;
      }
      if(!showing && hint>now)send({kind:'ready',at:hint-4000,text:'已开启任务进度，等待新消息。'});
      else send(showing,active.find(t=>t.last===showing)?.n||0);
    }catch{diag.kind='unavailable';}finally{busy=false;}
  }
  function toggle(){
    on=!on;diag.enabled=on;queue=[];showing=null;until=0;monitor=null;hint=Date.now()+4000;
    try{if(on)fs.writeFileSync(file,'enabled');else fs.rmSync(file,{force:true});}catch{}
    if(!on)send(null);refreshTray();void tick();
  }
  try{diag.registered=shortcut.register('Control+Alt+J',toggle);}catch{diag.registered=false;}
  const timer=setInterval(tick,850);void tick();
  return {diag,toggle,close:()=>{on=false;monitor=null;clearInterval(timer);
      if(diag.registered){shortcut.unregister?.('Control+Alt+J');diag.registered=false;}
    },
    menu:()=>({label:translate(diag.registered?'任务进度 · Ctrl+Alt+J':'任务进度（快捷键被占用）'),type:'checkbox',checked:on,click:toggle})};
}
module.exports={attach,parse,Monitor,Thread};
