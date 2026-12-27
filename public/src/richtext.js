'use strict';
// Optional enhancements for sanitized forum HTML. The SPA itself stays build-free.
// Mermaid is a pinned, self-hosted renderer loaded only in a sandbox when a diagram is visible.
const RICH={frame:null,ready:null,resolveReady:null,pending:new Map(),cache:new Map(),urls:new Map(),observed:new Set(),serial:0,generation:0,queue:Promise.resolve(),observer:null};
function resetForumRichText(){
  RICH.generation++;RICH.frame?.remove();RICH.frame=null;RICH.ready=null;RICH.resolveReady=null;
  for(const task of RICH.pending.values()){clearTimeout(task.timer);task.reject(Error('会话已更改'));}RICH.pending.clear();
  for(const url of RICH.urls.values())URL.revokeObjectURL(url);RICH.urls.clear();RICH.cache.clear();RICH.observer?.disconnect();RICH.observer=null;RICH.observed.clear();RICH.queue=Promise.resolve();
}
function richRenderer(){
  if(RICH.ready)return RICH.ready;
  RICH.ready=new Promise((resolve,reject)=>{
    const frame=document.createElement('iframe');RICH.frame=frame;frame.className='rt-renderer';frame.title='图表后台渲染';frame.tabIndex=-1;frame.setAttribute('aria-hidden','true');frame.setAttribute('sandbox','allow-scripts');frame.src='/src/diagrams/frame.html?v=1';
    const timer=setTimeout(()=>{if(RICH.frame===frame){frame.remove();RICH.frame=null;RICH.ready=null;}reject(Error('图表组件加载失败，可重试'));},15000);
    RICH.resolveReady=()=>{clearTimeout(timer);resolve(frame);};document.body.append(frame);
  });
  return RICH.ready;
}
window.addEventListener('message',event=>{
  if(!RICH.frame||event.source!==RICH.frame.contentWindow||event.origin!=='null')return;
  if(event.data?.type==='lab-diagram-ready'){RICH.resolveReady?.();return;}
  if(event.data?.type!=='lab-diagram-result')return;
  const task=RICH.pending.get(event.data.id);if(!task)return;RICH.pending.delete(event.data.id);clearTimeout(task.timer);
  if(typeof event.data.svg==='string'&&event.data.svg.length<=3000000)task.resolve(event.data.svg);else task.reject(Error(event.data.error||'图表处理失败'));
});
function richDiagram(source){
  if(RICH.cache.has(source))return RICH.cache.get(source);
  const generation=RICH.generation;
  const work=RICH.queue.catch(()=>{}).then(async()=>{
    if(generation!==RICH.generation)throw Error('会话已更改');
    const frame=await richRenderer();if(generation!==RICH.generation)throw Error('会话已更改');
    return new Promise((resolve,reject)=>{
      const id='r'+(++RICH.serial);const timer=setTimeout(()=>{RICH.pending.delete(id);reject(Error('图表处理超时，可简化后重试'));},12000);
      RICH.pending.set(id,{resolve,reject,timer});frame.contentWindow.postMessage({type:'lab-diagram-render',id,source},'*');
    });
  });
  RICH.queue=work.catch(()=>{});RICH.cache.set(source,work);if(RICH.cache.size>40)RICH.cache.delete(RICH.cache.keys().next().value);
  work.catch(()=>{if(RICH.cache.get(source)===work)RICH.cache.delete(source);});return work;
}
function richButtonLabel(button,text,done=false){const name=done?'check':{copy:'copy',zoom:'expand',retry:'refresh'}[button.dataset.richAction];button.innerHTML=name?icon(name,'rt-control-icon'):'';const label=document.createElement('span');label.textContent=text;button.append(label);}
function richButton(text,action){const button=document.createElement('button');button.type='button';button.dataset.richAction=action;richButtonLabel(button,text);return button;}
function richHighlight(code,language){
  if(!/^(c|cpp|c\+\+|h|javascript|js|typescript|ts|python|py|json|bash|sh|shell|sql|java|css)$/.test(language))return;
  const source=code.textContent;if(source.length>30000)return;
  const pattern=/\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:if|else|for|while|return|break|continue|switch|case|default|void|int|float|double|char|bool|const|static|unsigned|struct|typedef|enum|include|define|class|public|private|new|this|import|from|def|async|await|try|except|catch|finally|raise|with|as|pass|lambda|let|var|function|export|true|false|null|None|True|False|SELECT|FROM|WHERE|JOIN|INSERT|UPDATE|DELETE|CREATE|TABLE|AND|OR|IN|AS|LIMIT|ORDER|BY)\b|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)\b/g;
  const result=document.createDocumentFragment();let end=0;
  for(const match of source.matchAll(pattern)){
    result.append(document.createTextNode(source.slice(end,match.index)));const span=document.createElement('span');span.textContent=match[0];
    span.className=/^(\/\/|\/\*|#)/.test(match[0])?'rt-comment':/^["'`]/.test(match[0])?'rt-string':/^\d/.test(match[0])?'rt-number':'rt-keyword';result.append(span);end=match.index+match[0].length;
  }
  result.append(document.createTextNode(source.slice(end)));code.replaceChildren(result);
}
function richDiagramBlock(pre,source){
  const block=document.createElement('figure');block.className='rt-block rt-diagram';
  const bar=document.createElement('div');bar.className='rt-code-bar';const label=document.createElement('span');label.textContent='Mermaid 图表';bar.append(label,richButton('复制源码','copy'));
  const preview=document.createElement('div');preview.className='rt-diagram-preview';preview.setAttribute('role','status');preview.textContent='图表将在滚动到这里时生成…';
  const details=document.createElement('details');details.className='rt-source';const summary=document.createElement('summary');summary.textContent='查看图表源码';details.append(summary);pre.replaceWith(block);details.append(pre);block.append(bar,preview,details);
  const render=async()=>{
    if(!block.isConnected)return;preview.textContent='正在生成图表…';block.dataset.diagramState='pending';
    try{
      if(source.length>12000)throw Error('图表超过12000字，请拆分成较小的图表');
      const svg=await richDiagram(source);if(!block.isConnected)return;
      const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));const image=document.createElement('img');image.src=url;image.alt='Mermaid 图表，支持放大查看';image.className='rt-diagram-image';
      preview.replaceChildren(image);RICH.urls.set(block,url);block.dataset.diagramState='ready';preview.removeAttribute('role');bar.append(richButton('放大查看','zoom'));
    }catch(error){if(!block.isConnected)return;block.dataset.diagramState='error';preview.textContent=error.message;preview.append(richButton('重试','retry'));details.open=true;}
  };
  block.richRender=render;
  if(typeof IntersectionObserver==='function'){
    RICH.observer||=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){RICH.observer.unobserve(entry.target);RICH.observed.delete(entry.target);entry.target.richRender?.();}},{rootMargin:'150px'});
    RICH.observer.observe(block);RICH.observed.add(block);
  }else render();
}
function forumEnhance(root){
  if(!root?.querySelectorAll)return;
  for(const [node,url]of RICH.urls)if(!node.isConnected){URL.revokeObjectURL(url);RICH.urls.delete(node);}
  for(const node of RICH.observed)if(!node.isConnected){RICH.observer?.unobserve(node);RICH.observed.delete(node);}
  const areas=[...(root.matches?.('.f-markdown')?[root]:[]),...root.querySelectorAll('.f-markdown')];
  for(const area of areas){
    if(typeof forumEnhancePictures==='function')forumEnhancePictures(area);
    if(typeof forumSiteIcon==='function')for(const img of area.querySelectorAll('img'))forumSiteIcon(img);
    for(const pre of area.querySelectorAll('pre')){
      if(pre.dataset.rich)continue;pre.dataset.rich='1';const code=pre.querySelector('code');if(!code)continue;
      const language=(code.className.match(/\blanguage-([^\s]+)/)?.[1]||'text').toLowerCase();
      if(language==='mermaid'){richDiagramBlock(pre,code.textContent);continue;}
      const block=document.createElement('div');block.className='rt-block rt-code';const bar=document.createElement('div');bar.className='rt-code-bar';const label=document.createElement('span');label.textContent=language==='text'?'代码':language;bar.append(label,richButton('复制代码','copy'));pre.replaceWith(block);block.append(bar,pre);richHighlight(code,language);
    }
    for(const table of area.querySelectorAll('table'))if(!table.parentElement.classList.contains('rt-table')){const wrap=document.createElement('div');wrap.className='rt-table';wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','表格，可横向滚动');table.replaceWith(wrap);wrap.append(table);}
    for(const li of area.querySelectorAll('li')){
      if(li.classList.contains('rt-task'))continue;const text=(li.firstElementChild?.tagName==='P'?li.firstElementChild:li).firstChild;
      if(text?.nodeType!==3||!/^\[[ xX]\]\s/.test(text.textContent))continue;
      const done=/^\[[xX]\]/.test(text.textContent);text.textContent=text.textContent.replace(/^\[[ xX]\]\s/,'');const mark=document.createElement('span');mark.className='rt-task-mark'+(done?' done':'');mark.textContent=done?'✓':'';mark.setAttribute('role','img');mark.setAttribute('aria-label',done?'已完成':'未完成');li.classList.add('rt-task');li.prepend(mark);
    }
  }
}
async function richCopy(text){
  if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);return;}
  const box=document.createElement('textarea');box.value=text;box.style.position='fixed';box.style.opacity='0';document.body.append(box);box.select();const copied=document.execCommand('copy');box.remove();if(!copied)throw Error('复制失败，请选中代码手动复制');
}
document.addEventListener('click',async event=>{
  const button=event.target.closest?.('[data-rich-action]');if(!button)return;
  const action=button.dataset.richAction,block=button.closest('.rt-block');
  try{
    if(action==='copy'){await richCopy(block.querySelector('pre code').textContent);richButtonLabel(button,'已复制',true);setTimeout(()=>{if(button.isConnected)richButtonLabel(button,block.classList.contains('rt-diagram')?'复制源码':'复制代码');},1600);}
    if(action==='retry')await block.richRender?.();
    if(action==='zoom'){
      const url=RICH.urls.get(block);if(!url)return;
      modal('流程图',`<div class="rt-zoom-viewer"><div class="rt-zoom-tools"><button type="button" data-rich-action="zoom-in">${icon('zoomin')} 放大</button><button type="button" data-rich-action="zoom-out">${icon('zoomout')} 缩小</button><button type="button" data-rich-action="zoom-fit">${icon('expand')} 适应宽度</button></div><div class="rt-zoom-canvas"><img src="${esc(url)}" alt="放大的流程图"></div></div>`,'',null);
    }
    if(action.startsWith('zoom-')){const image=button.closest('.rt-zoom-viewer')?.querySelector('img');if(!image)return;const scale=action==='zoom-fit'?100:Math.max(50,Math.min(400,(Number(image.dataset.scale)||100)+(action==='zoom-in'?25:-25)));image.dataset.scale=String(scale);image.style.width=scale+'%';}
  }catch(error){toast(error.message,true);}
});
