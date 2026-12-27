 'use strict';
// Shared interaction state is scoped to the current account and cleared at logout.
const UX = { states: {}, lists: {}, pageRows: {}, selected: new Set(), mail: '', notifyRead: '', resources: {}, modal: null };
const UX_EXPORTS = {members:'members',assets:'assets',loans:'loans',tasks:'tasks',checkins:'checkins',logs:'logs','login-logs':'loginlogs','recruit-admin':'assessments'};
const UX_SORT_VIEWS=new Set(['members','assets','loans','leaves','tasks','checkins','logs','login-logs','recruit-admin']);
function uxSortItems(items){
  const sort=UX.states[uxStateKey()]?.sort;
  if(!UX_SORT_VIEWS.has(view)||!sort)return items;
  const time=r=>Date.parse(r.created||r.at||r.joined||r.startedAt||'')||0;
  const name=r=>String(r.name||r.title||member(r.memberId||r.assigneeId)?.name||r.id||'');
  return items.slice().sort((a,b)=>sort==='name'?name(a).localeCompare(name(b),'zh-CN',{numeric:true}):sort==='oldest'?time(a)-time(b):time(b)-time(a));
}
function uxStateKey(v = view) { return `${sessionId || ''}:${v}`; }
function uxPageSize(fallback=20) {
  const saved=Number(UX.states[uxStateKey()]?.size);
  return Number.isInteger(saved)&&saved>0&&saved<=50 ? saved : Math.max(1,Number(fallback)||20);
}
function uxSaveView() {
  if (!sessionId) return;
  UX.states[uxStateKey()] = { ...UX.states[uxStateKey()], search, filter, groupFilter, page, mail:UX.mail, read:UX.notifyRead,
    ...(view==='tasks'?{taskViewMode,taskActiveMember,taskActiveGroup,taskQueryState:{...taskQueryState}}:{}) };
  try { sessionStorage.setItem('lab.ux.views:'+sessionId, JSON.stringify(UX.states)); } catch(e) {}
}
function uxRestoreView(v) {
  try { const saved=JSON.parse(sessionStorage.getItem('lab.ux.views:'+sessionId)||'{}'); Object.assign(UX.states,saved); } catch(e) {}
  const state=UX.states[uxStateKey(v)]||{};
  search=state.search||'';filter=state.filter||'';groupFilter=state.groupFilter||'';page=state.page||1;
  UX.mail=state.mail||'';UX.notifyRead=state.read||'';
  if(v==='tasks'){taskViewMode=state.taskViewMode||taskDefaultView();taskActiveMember=state.taskActiveMember||'';taskActiveGroup=state.taskActiveGroup||'';taskQueryState={q:'',status:'',priority:'',assignee:'',group:'',dueFrom:'',dueTo:'',...state.taskQueryState};}
}
function uxReset() {
  try { for(let i=sessionStorage.length-1;i>=0;i--){const key=sessionStorage.key(i);if(key?.startsWith('lab.ux.'))sessionStorage.removeItem(key);} }catch(e){}
  if(_uxScanTimer){clearInterval(_uxScanTimer);_uxScanTimer=null;}
  UX.states={};UX.lists={};UX.pageRows={};UX.resources={};UX.selected.clear();UX.mail='';UX.notifyRead='';UX.modal=null;UX.pageBaseline=null;
  taskViewMode='my';taskActiveMember='';taskActiveGroup='';taskQueryState={q:'',status:'',priority:'',assignee:'',group:'',dueFrom:'',dueTo:''};
}
function uxPageFooter(items,size,count) {
  UX.lists[view]=items;UX.pageRows[view]=items.slice((page-1)*size,page*size);
  const sort=UX_SORT_VIEWS.has(view)?`<label class="page-size">排序 <select id="list-sort" aria-label="列表排序">${options([['','默认顺序'],['newest','时间最新'],['oldest','时间最早'],['name','名称顺序']],UX.states[uxStateKey()]?.sort||'')}</select></label>`:'';
  if(!items.length)return '';
  return `<div class="pagination"><span>共 ${items.length} 条 · 第 ${page} / ${count} 页</span>${sort}<label class="page-size">每页 <select id="page-size" aria-label="每页条数">${options([...new Set([size,10,20,50])].sort((a,b)=>a-b).map(n=>[String(n),n+'条']),String(size))}</select></label><div class="row" style="gap:6px">${btn('上一页','page','small',`data-value="${page-1}" ${page===1?'disabled':''}`)}<button class="current" disabled>${page}</button>${btn('下一页','page','small',`data-value="${page+1}" ${page===count?'disabled':''}`)}</div></div>`;
}
function uxAfterRender() {
  const content=document.querySelector('#content');
  if(!content?.querySelectorAll)return;
  content.dataset.view=view;
  if(typeof memberShellSync==='function')memberShellSync();
  const kind=UX_EXPORTS[view],controls=content.querySelector('.page-heading .controls-wrap');
  if(kind&&controls&&can('action:export.csv')&&!controls.querySelector('[data-action="ux-export"]'))controls.insertAdjacentHTML('beforeend',btn('导出','ux-export','',`data-id="${kind}"`));
  for(const img of content.querySelectorAll('img')){if(img.fetchPriority!=='high'&&!img.hasAttribute('loading'))img.loading='lazy';img.decoding='async';}
  if(view==='forum'&&typeof forumEnhance==='function')forumEnhance(content);
  if(typeof communityAfterRender==='function')communityAfterRender();
  messageMounted();
  UX.pageBaseline=['permissions','email','homepage'].includes(view)?uxPageFingerprint():null;
  uxSaveView();
}
function uxResource(key,loader,setter,{owner=view,cached=false,ttl=30000}={}) {
  const state=UX.resources[key];
  if (state?.status==='pending' || state?.status==='error') return;
  if (cached && (CONFIG.mode!=='api' || Date.now()-state?.at<ttl)) return;
  const generation=sessionGeneration, param=owner===view?routeParam:'';
  const task=UX.resources[key]={status:'pending'};
  const current=()=>generation===sessionGeneration && UX.resources[key]===task;
  return Promise.resolve().then(loader).then(data=>{
    if (!current()) return;
    setter(data);
    Object.assign(task,{status:'ready',at:Date.now()});
  }).catch(e=>{
    if (!current()) return;
    if (cached && e.status!==403) Object.assign(task,{status:'ready',at:Date.now()});
    else if (!cached && owner!==view) delete UX.resources[key];
    else Object.assign(task,{status:'error',message:e.message});
  }).finally(()=>{
    if (current() && owner===view && param===routeParam && !uxPageDirty() &&
        !(cached && document.activeElement?.matches('input,textarea,select'))) render();
  });
}

// Only warm the hovered destination. Most pages already live in the workspace snapshot.
let navWarmTimer;
function warmNavigation(event) {
  const button=event.target.closest?.('.sidebar [data-action="nav"][data-view]');
  if (!button || (event.type==='pointerenter' && event.target!==button)) return;
  clearTimeout(navWarmTimer);
  const generation=sessionGeneration, target=button.dataset.view;
  navWarmTimer=setTimeout(()=>{
    if (generation!==sessionGeneration || !button.isConnected || target===view ||
        document.hidden || navigator.connection?.saveData || CONFIG.mode!=='api' || !me()) return;
    const item=routeItem(target);
    if (!item || (item.permission && !can(item.permission))) return;
    if (target==='news') ensureNews();
    if (target==='leaderboard') ensureLeaderboard(pointsPeriod);
    if (target==='permissions') ensurePermMeta();
    if (target==='forum') forumEnsure();
  },80);
}
document.addEventListener('pointerenter',warmNavigation,true);
document.addEventListener('focusin',warmNavigation);
for (const type of ['pointerleave','focusout']) document.addEventListener(type,event=>{
  if (event.target.matches?.('.sidebar [data-action="nav"]')) clearTimeout(navWarmTimer);
},true);
function uxResourceError(key) {
  const state=UX.resources[key];
  return state?.status==='error'?`<section class="panel state-error" role="alert"><p>${esc(state.message||'读取失败')}</p>${btn('重试','ux-resource-retry','',`data-id="${esc(key)}"`)}</section>`:'';
}
function uxThumbnail(url,alt='现场照片') {
  const safe=String(url||'');
  if(!safe.startsWith('/media/'))return `<img src="${esc(safe)}" alt="${esc(alt)}" loading="lazy" decoding="async">`;
  return `<img src="${esc(safe+(safe.includes('?')?'&':'?')+'thumb=1')}" alt="${esc(alt)}" loading="lazy" decoding="async">`;
}
function todoActionKey(t) {
  return t.id || JSON.stringify([t.view,t.title,t.description]);
}
function openTodoByKey(id) {
  const row=todoItems().find(t=>todoActionKey(t)===id);
  if(!row){toast('这项待办已经处理或转交');return false;}
  return uxOpenTarget(row);
}
function uxTodoPanel(all=false) {
  const rows=todoItems();
  return `<section class="panel" data-msg-todos="${all?'all':'summary'}"><div class="panel-head"><h2>我的待办 <span>${rows.length}</span></h2>${!all?btn('全部待办','ux-todos'):''}</div><div class="todo-list">${(all?rows:rows.slice(0,6)).map(t=>`<div class="todo"><span class="todo-icon orange">${icon(t.icon||'task')}</span><div>${stack(t.title,esc(t.description||''))}<small class="muted">${t.due?'截止 '+fmt(t.due,true):t.created?'等待处理 · '+fmt(t.created,true):'待处理'}</small></div>${btn(memberTodoLabel(t),'ux-todo-open','small',`data-id="${esc(todoActionKey(t))}"`)}</div>`).join('')||empty('全部已处理','暂无需要你处理的任务和申请。')}</div></section>`;
}
function uxNavigate(v) {
  const item=NAV.find(n=>n.id===v.split('/')[0]);
  requirePermission(item&&(!item.permission||can(item.permission)),'你已没有查看该页面的权限');
  return go(v);
}
async function uxOpenTarget(t) {
  if(!t)return false;
  const type=t.type||t.refType,id=String(t.refId||t.id||'');
  const generation=sessionGeneration;
  try {
    if(type==='update')return await openPlatformUpdate(id,t.item);
    if(type==='announcement'){
      if(document.querySelector('#modal')?.open && !uxCloseModal())return false;
      return await openAnnouncement(id,t.announcement);
    }
    const pages={forum:'forum',forum_report:'forum',task:'task/'+id,level_submission:'levels',level:'levels',
      loan:'loans',leave:'leaves',asset:'assets',competition:'competitions',member:'member/'+id,
      assessment:can('page:recruit.admin')?'recruit-admin':'my-assessment'};
    const collection={loan:'loans',leave:'leaves',competition:'competitions',asset:'assets'}[type];
    if(collection && t.record?.id===id){
      const items=db[collection] ||= [];
      const index=items.findIndex(row=>row.id===id);
      if(index<0)items.push(t.record);
      else if(type==='competition') items[index]={...t.record,interestIds:items[index].interestIds||[]};
      else items[index]=t.record;
    }
    const dest=pages[type]||t.view||t.link||'notifications';
    if(type==='task')_taskDetailCache=null;
    if(type==='level'||type==='level_submission')_levelDetail=null;
    const ownAssessment=type==='assessment' && t.assessment?.memberId===me()?.id;
    if(ownAssessment && !NAV.some(n=>n.id===dest && (!n.permission||can(n.permission)))){
      // A newly admitted member can still read their own result after leaving the candidate menu.
      if(document.querySelector('#modal')?.open && !uxCloseModal())return false;
    }else if(!uxNavigate(dest))return false;
    if(type==='forum')return await forumOpen(id,t.commentId);
    if(type==='forum_report'){
      await forumModeration(id);
      const row=[...document.querySelectorAll('.f-report[data-report]')].find(el=>el.dataset.report===id);
      if(row)row.scrollIntoView({block:'center'});
      return !!row;
    }
    if(type==='task')return await ensureTaskDetail(id) && generation===sessionGeneration && view==='task' && routeParam===id;
    if(type==='level_submission'){
      if(t.memberId!==me()?.id && (t.canReview||t.review)){
        if(!await openLevelProgress(t.levelId) || view!=='levels' || sessionGeneration!==generation)return false;
        return levelProgressRecord(t.levelId+':'+t.memberId)!==false;
      }
      return await levelOpen(t.levelId);
    }
    if(type==='level')return await levelOpen(t.levelId||id);
    if(type==='loan'){loanDetail(id);return true;}
    if(type==='leave'){leaveDetail(id);return true;}
    if(type==='asset'){assetDetail(id);return true;}
    if(type==='competition'){competitionDetail(id);return true;}
    if(type==='member')return true;
    if(type==='assessment'){
      const a=t.assessment||(db.assessments||[]).find(a=>a.id===id);
      requirePermission(a,'考核记录已删除');
      const confirm=a.status==='待发放'&&can('action:recruit.confirm')?recordButton('确认领板','recruit-confirm',id):'';
      modal('考核记录 · '+esc(id),messageViewed('assessment',id)+details([['状态',a.status],['截止时间',a.deadline?fmt(a.deadline,true):'未开始'],['累计延期',a.extendMinutes||0],['定档',a.grade||'未定档'],['审核意见',a.opinion||'—']]),'',null,confirm);
      return true;
    }
    if(t.title)modal(esc(t.title),`<p>${esc(t.body||'相关页面已打开')}</p>`,'',null,'');
    return true;
  }catch(e){if(generation===sessionGeneration)modal('无法打开记录',`<p>${esc(e.message||'记录已删除或权限已变更')}</p>`,'',null,'');return false;}
}
function uxMailToolbar() {
  if(!can('action:member.update'))return '';
  return `<div class="toolbar member-bulk"><label>邮件通知 <select id="member-mail-filter">${options([['','全部'],['yes','接收邮件'],['no','不接收邮件']],UX.mail)}</select></label>${btn('勾选本页','ux-select-page')}${UX.selected.size?`${btn('清空勾选','ux-select-clear')}<span>已选 ${UX.selected.size} 人</span>${btn('批量接收邮件','ux-mail-on')}${btn('批量不接收邮件','ux-mail-off')}`:''}</div>`;
}
function uxMemberCheckbox(m) { return editableMember(m)&&can('action:member.update')?`<input type="checkbox" data-member-select="${esc(m.id)}" aria-label="选择${esc(m.name)}" ${UX.selected.has(m.id)?'checked':''}>`:''; }
function uxBatchMail(enabled) {
  const rows=[...UX.selected].map(id=>member(id)).filter(Boolean);
  requirePermission(rows.length,'请先勾选成员');
  requirePermission(rows.length<=200,'一次最多设置200名成员，请分批处理');
  modal(enabled?'批量恢复邮件通知':'批量关闭邮件通知',`<p>将为以下 ${rows.length} 名成员${enabled?'恢复':'关闭'}自动邮件通知：</p><ul class="selection-list">${rows.map(m=>`<li>${esc(m.name)} · ${esc(m.number)}</li>`).join('')}</ul><p class="muted">账号和站内通知保留，操作将写入记录。</p>`,'确认设置',async()=>{
    if(CONFIG.mode==='api')await API.request('/members/email-preferences',{method:'POST',body:JSON.stringify({memberIds:rows.map(m=>m.id),emailNotifications:enabled})});
    else for(const m of rows)m.emailNotifications=enabled;
    if(CONFIG.mode==='api')await API.load();UX.selected.clear();document.querySelector('#modal').close();render();toast('已更新 '+rows.length+' 名成员');
  });
}
function uxExport(kind) {
  requirePermission(can('action:export.csv'));
  const list=UX_EXPORTS[view]===kind?UX.lists[view]:null;
  const count=list?.length||0;
  modal('导出数据',`<p>请选择导出范围，导出会遵守当前账号权限。</p><div class="field"><label>范围</label><select name="scope"><option value="filtered" ${!list?'disabled':''}>当前筛选（${count} 条）</option><option value="all" ${!list?'selected':''}>全部记录</option></select></div>${kind==='members'&&can('action:member.update')?'<label class="check-label"><input type="checkbox" name="includePrivate"> 包含邮箱及联系方式（默认不导出）</label>':''}`,'确认导出',async f=>{
    const body={includePrivate:!!f.get('includePrivate')};if(f.get('scope')==='filtered')body.ids=(list||[]).map(r=>r.id);
    if(CONFIG.mode==='mock'){toast('演示模式不导出服务器数据');return;}
    const resp=await fetch('/api/export/'+kind,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!resp.ok){const error=await resp.json().catch(()=>({}));throw new Error(error.message||'导出失败，请重试');}
    const url=URL.createObjectURL(await resp.blob());const a=document.createElement('a');a.href=url;a.download=kind+'-'+new Date().toISOString().slice(0,10)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    document.querySelector('#modal').close();toast('导出完成');
  });
}
// Drafts use an explicit allow-list. Credentials, tokens, SMTP configuration and files are never persisted.
const UX_DRAFT_FIELDS=new Set(['name','number','group','direction','contact','email','title','description','note','opinion','reason','submission','completionNote','purpose','start','end','due','score','decision']);
function uxFormValues(form,safe=false) {
  const out={};if(!form?.elements)return out;
  for(const el of form.elements){if(el.type==='file'){if(!safe&&el.name)out[el.name]=[...(el.queuedFiles||el.files||[])].map(f=>f.name+':'+f.size);continue;}if(!el.name||el.type==='password'||el.type==='hidden'||(safe&&!UX_DRAFT_FIELDS.has(el.name)))continue;out[el.name]=el.type==='checkbox'?el.checked:el.value;}
  return out;
}
function uxModalDirty(){const f=document.querySelector('#modal-form');return !!(UX.modal&&f&&JSON.stringify(uxFormValues(f))!==UX.modal.initial);}
function uxConfirmClose(){return !uxModalDirty()||typeof window.confirm!=='function'||window.confirm('有尚未保存的内容，确定关闭吗？文字草稿会保留，附件需要重新选择。');}
function uxCloseModal(){if(!uxConfirmClose())return false;document.querySelector('#modal')?.close();return true;}
function uxPrepareModal() {
  const d=document.querySelector('#modal'),f=d?.querySelector?.('#modal-form');if(!f||typeof f.querySelector!=='function'||typeof f.querySelectorAll!=='function')return;
  const hasSecret=!!f.querySelector('input[type="password"], [name*="token" i], [name*="smtp" i]');
  for(const field of f.querySelectorAll('.field')) {
    const el=field.querySelector('input,select,textarea'),label=field.querySelector('label');
    if(!el)continue;
    if(!el.id)el.id='field-'+el.name;
    if(label&&!label.htmlFor)label.htmlFor=el.id;
    if(el.maxLength>0&&!field.querySelector('.field-hint'))field.insertAdjacentHTML('beforeend',`<small class="field-hint">最多 ${el.maxLength} 字${el.required?' · 必填':''}</small>`);
  }
  const initial=JSON.stringify(uxFormValues(f));let hash=2166136261;for(const c of initial)hash=Math.imul(hash^c.charCodeAt(0),16777619);
  const key=`lab.ux.draft:${sessionId}:${view}:${d.querySelector('h2')?.textContent}:${hash>>>0}`;
  UX.modal={key,initial,eligible:!hasSecret&&!!f.querySelector('button[type=submit]')};
  if(UX.modal.eligible){try{const draft=JSON.parse(sessionStorage.getItem(key)||'null');if(draft&&Date.now()-draft.at<86400000)f.querySelector('.modal-body')?.insertAdjacentHTML('afterbegin',`<div class="notice draft-notice">有未保存的文字草稿。${btn('恢复草稿','ux-draft-restore')}${btn('丢弃草稿','ux-draft-discard')}</div>`);}catch(e){}}
  if(!d.dataset.draftBound){d.dataset.draftBound='1';d.addEventListener('cancel',e=>{if(!uxConfirmClose())e.preventDefault();});}
  const first=f.querySelector('input:not([type=file]):not([type=hidden]),select,textarea');first?.focus?.();
}
function uxClearDraft(key=UX.modal?.key){if(key)try{sessionStorage.removeItem(key);}catch(e){}}
function uxRestoreDraft(){try{const draft=JSON.parse(sessionStorage.getItem(UX.modal.key)||'null');if(!draft)return;const form=document.querySelector('#modal-form');for(const [name,value]of Object.entries(draft.values)){if(!UX_DRAFT_FIELDS.has(name))continue;const el=form.elements.namedItem(name);if(el&&el.type!=='password'&&el.type!=='file')el.value=value;}document.querySelector('.draft-notice')?.remove();toast('文字草稿已恢复，附件请重新选择');}catch(e){toast('草稿不可用');}}
function uxUploadState(sent,total,processing=false) {
  const d=document.querySelector('#modal-form');if(!d?.querySelector)return;
  let box=d.querySelector('.upload-status');if(!box){d.querySelector('.modal-body')?.insertAdjacentHTML('beforeend','<div class="upload-status" role="status" aria-live="polite"></div>');box=d.querySelector('.upload-status');}
  if(box)box.innerHTML=processing?'上传完成，服务器正在处理，请勿重复提交…':`正在上传 ${total?Math.min(100,Math.round(sent/total*100)):0}%<progress max="${total||1}" value="${sent}"></progress>`;
}
function uxUpload(url,init,signal,timeout) {
  return new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open(init.method||'POST',url);xhr.withCredentials=true;xhr.timeout=timeout;
    for(const [k,v]of Object.entries(init.headers||{}))xhr.setRequestHeader(k,v);
    xhr.upload.onprogress=e=>uxUploadState(e.loaded,e.lengthComputable?e.total:0);
    xhr.upload.onload=()=>uxUploadState(1,1,true);
    xhr.onload=()=>{signal.removeEventListener('abort',abort);resolve({status:xhr.status,ok:xhr.status>=200&&xhr.status<300,headers:{get:name=>xhr.getResponseHeader(name)},json:async()=>JSON.parse(xhr.responseText)});};
    xhr.onerror=()=>{const box=document.querySelector('.upload-status');if(box)box.textContent='上传失败，表单文字仍保留，请检查连接后重试';reject(new Error('上传连接失败，请保留表单后重试'));};xhr.ontimeout=xhr.onabort=()=>{const box=document.querySelector('.upload-status');if(box)box.textContent='连接已中断，请先确认服务端结果再重试';const e=new Error('timeout');e.name='AbortError';reject(e);};
    function abort(){xhr.abort();}signal.addEventListener('abort',abort,{once:true});xhr.send(init.body);
  });
}
window.UX_ACTIONS={
  'ux-resource-retry':key=>{delete UX.resources[key];render();},'ux-todos':()=>modal('我的待办',uxTodoPanel(true),'',null,''),
  'ux-todo-open':openTodoByKey,'ux-export':uxExport,
  'ux-select-page':()=>{for(const m of UX.pageRows.members||[])if(editableMember(m))UX.selected.add(m.id);render();},
  'ux-select-clear':()=>{UX.selected.clear();render();},'ux-mail-on':()=>uxBatchMail(true),'ux-mail-off':()=>uxBatchMail(false),
  'ux-draft-restore':uxRestoreDraft,'ux-draft-discard':()=>{uxClearDraft();document.querySelector('.draft-notice')?.remove();}
};
document.addEventListener('change',e=>{
  const id=e.target.id;
  if(id==='list-sort'){UX.states[uxStateKey()]={...UX.states[uxStateKey()],sort:e.target.value};page=1;render();}
  if(id==='page-size'){UX.states[uxStateKey()]={...UX.states[uxStateKey()],size:Number(e.target.value)};page=1;_notifyCache=null;uxSaveView();render();}
  if(id==='member-mail-filter'){UX.mail=e.target.value;page=1;render();}
  if(id==='notify-read-filter'){UX.notifyRead=e.target.value;page=1;_notifyCache=null;render();}
  if(e.target.dataset?.memberSelect){if(e.target.checked)UX.selected.add(e.target.dataset.memberSelect);else UX.selected.delete(e.target.dataset.memberSelect);render();}
});
document.addEventListener('input',e=>{
  if(!e.target.closest?.('#modal-form')||!UX.modal?.eligible)return;
  try{sessionStorage.setItem(UX.modal.key,JSON.stringify({at:Date.now(),values:uxFormValues(document.querySelector('#modal-form'),true)}));}catch(e){}
});
document.addEventListener('error',e=>{const img=e.target;if(img?.tagName!=='IMG'||!img.closest?.('#content,#modal')||img.closest('.f-markdown'))return;const text=document.createElement('span');text.className='image-fallback';text.textContent='图片暂不可用';img.replaceWith(text);},true);
window.addEventListener('beforeunload',e=>{if(uxModalDirty()||uxPageDirty()){e.preventDefault();e.returnValue='';}});

Object.assign(window.UX_ACTIONS,{
  'ux-task-retry':id=>{_taskDetailCache=null;return ensureTaskDetail(id);},
  'ux-agent-retry':async()=>{try{await _agentLoadConvs();render();}catch(e){toast(e.message,true);}}
});

document.addEventListener('invalid',e=>{const el=e.target;if(el?.setAttribute){el.setAttribute('aria-invalid','true');el.addEventListener('input',()=>el.removeAttribute('aria-invalid'),{once:true});}},true);
document.addEventListener('submit',e=>{
  const f=e.target;if(f?.id!=='modal-form')return;
  const start=f.elements.namedItem('start'),end=f.elements.namedItem('end');
  if(start?.value&&end?.value&&Date.parse(start.value)>Date.parse(end.value)){
    e.preventDefault();e.stopImmediatePropagation();
    const error=f.querySelector('#modal-error');if(error)error.textContent='结束时间不能早于开始时间';end.focus();
  }
},true);

let _uxScanTimer=null;
async function uxScanValidity(code){
  if(_uxScanTimer){clearInterval(_uxScanTimer);_uxScanTimer=null;}
  const box=document.querySelector('#scan-validity');if(!box)return;
  try{
    const response=CONFIG.mode==='mock'?{remainingSeconds:180}:await API.request('/checkins/scan-status',{method:'POST',body:JSON.stringify({code})});
    const end=Date.now()+response.remainingSeconds*1000;
    const tick=()=>{const el=document.querySelector('#scan-validity');if(!el){clearInterval(_uxScanTimer);_uxScanTimer=null;return;}const left=Math.max(0,Math.ceil((end-Date.now())/1000));el.textContent=left?'签到码剩余有效时间：'+left+'秒，请拍照后提交。':'签到码已过期，请扫描现场最新二维码重新打开。';const submit=document.querySelector('#modal-form button[type=submit]');if(submit)submit.disabled=!left;if(!left){clearInterval(_uxScanTimer);_uxScanTimer=null;}};
    tick();if(response.remainingSeconds>0)_uxScanTimer=setInterval(tick,1000);
  }catch(e){box.textContent='暂时无法确认签到码有效期，提交时仍会校验；如提示过期请重新扫码。';}
}

function uxPageFingerprint(){
  const content=document.querySelector('#content');if(!content?.querySelectorAll)return '';
  return JSON.stringify([...content.querySelectorAll('input,textarea,select')].filter(e=>!e.closest('.toolbar,.pagination,.email-rules,.nav-preview,.nav-place')).map(e=>[e.name||e.id,e.type==='checkbox'?e.checked:e.value]));
}
function uxPageDirty(){
  if (!me() || !['email','homepage','permissions'].includes(view)) return false;
  if (view === 'permissions' && typeof permissionDraftDirty==='function' && permissionDraftDirty()) return true;
  if (view === 'email' && _emailRuleDrafts.size) return true;
  return UX.pageBaseline != null && UX.pageBaseline !== uxPageFingerprint();
}
function uxConfirmPageLeave(){
  if(!uxPageDirty())return true;
  if(typeof window.confirm==='function'&&!window.confirm('此页有尚未保存的设置，确定离开吗？'))return false;
  if(view==='permissions'&&typeof permissionDiscardDraft==='function')permissionDiscardDraft();
  return true;
}

Object.assign(window.UX_ACTIONS,{
  'ux-trend-retry':mid=>{delete _trendCache[mid];return ensureTrend(mid);},
  'ux-profile-retry':async mid=>{delete _pdats[mid];delete _achCache[mid];await _ensureMemberProfile(mid);render();}
});
