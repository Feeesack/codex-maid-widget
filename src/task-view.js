
;(()=>{
  const bubble=$('bubble'), panel=document.createElement('div');
  panel.id='task-panel';
  panel.innerHTML='<header><span class="brand-mark"><img src="../assets/codex-mark.svg" alt=""></span><b></b><small></small></header><div id="task-copy"></div><div id="task-info"></div>';
  panel.hidden=true;bubble.appendChild(panel);
  const label=panel.querySelector('b'),stamp=panel.querySelector('small'),body=$('task-copy'),info=$('task-info');
  let pending=null,event=null,pages=[],cursor=0,next=0,last=0;
  function draw(){
    body.textContent=pages[cursor]||'';
    info.textContent=[event.ops?t('{count} 次操作',{count:event.ops}):'Ctrl + Alt + J',pages.length>1?(cursor+1)+' / '+pages.length:''].filter(Boolean).join('  ·  ');
    window.maid.taskSeen(event.at);
  }
  function display(value){
    pending=value;
    if(!value || miniChat?.isExpanded){
      if(!panel.hidden){
        bubble.classList.remove('task-on');panel.hidden=true;event=null;pages=[];body.textContent='';
        reveal();
      }
      return;
    }
    if(event && value.at===event.at && value.text===event.text){event=value;draw();return;}
    event=value;clearTimeout(hideTimer);
    bubble.classList.add('task-on');panel.hidden=false;setBubbleVisible(true);
    label.textContent=({start:t('开始处理'),progress:t('任务进度'),plan:t('当前步骤'),final:t('已回复'),stop:t('已停止'),ready:t('任务进度')})[event.kind]||t('任务进度');
    stamp.textContent=new Date(event.at).toLocaleTimeString(locale(),{hour:'2-digit',minute:'2-digit',hour12:false});
    pages=[];cursor=0;
    let part='';
    for(const ch of Array.from(value.text)){
      body.textContent=part+ch;
      if(body.scrollHeight>body.clientHeight+1 && part){pages.push(part);part=ch;}
      else part+=ch;
    }
    if(part)pages.push(part);draw();next=Date.now()+4400;
  }
  setInterval(()=>{
    if(miniChat?.isExpanded){
      if(event)display(pending);
      return;
    }
    if(!event && pending)display(pending);
    if(!event || panel.hidden)return;
    if(pages.length>1 && Date.now()>=next){cursor=(cursor+1)%pages.length;draw();next=Date.now()+4400;}
  },300);
  window.maid.onTask(display);
})();
