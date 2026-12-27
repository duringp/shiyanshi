'use strict';

// The server owns daily display claims and business completion. Never persist
// reminder text or recipient state in local/session storage.
const LOGIN_REMINDERS={
  day:null, version:null, fetch:null, serial:0, center:false, first:null, active:null,
};
function resetLoginReminders() {
  const state=LOGIN_REMINDERS;
  state.serial++;
  state.day=state.fetch=state.active=state.version=state.first=null;
  state.center=false;
}
function loginReminderAllowed() {
  return CONFIG.mode==='api' && !!sessionId && !!me() &&
    (can('page:notifications') || can('action:notifications'));
}
function loginReminderDate() {
  return serverNow().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});
}
function loginReminderReady() {
  if(!loginReminderAllowed() || document.hidden || view!==landingView() || routeParam ||
      !['dashboard','my-assessment'].includes(view) || document.querySelector('dialog[open],.sidebar.open,.qr-board'))return false;
  const u=me();
  if(u.mustChangePassword || u.mustCompleteProfile || messageState().preferences?.quiet)return false;
  if(typeof pendingScanCode==='function' && can('action:checkin.create') && pendingScanCode())return false;
  if(typeof myAssessment==='function'){
    const assessment=myAssessment();
    if(assessment&&!assessment.onboardingShown)return false;
  }
  if(document.activeElement?.closest?.('input,textarea,select,[contenteditable="true"],form'))return false;
  return !!document.querySelector('#content .page-heading,#content .mu-home-title');
}
function loginReminderCurrent(day) {
  return LOGIN_REMINDERS.day===day && day.owner===sessionGeneration && day.date===loginReminderDate();
}

// Only page entry, a gate closing or returning on a new day can schedule a popup.
// Refreshing badges during an editing session never opens a blocking dialog.
function enterLoginReminders() {
  const state=LOGIN_REMINDERS;
  if(!loginReminderAllowed())return;
  if(view==='notifications'){
    if(!state.center){
      state.center=true;
      fetchLoginReminders().catch(()=>{ /* The entry remains usable for a retry. */ });
    }
  } else state.center=false;
  if(!state.day || !loginReminderCurrent(state.day)){
    state.day={date:loginReminderDate(),owner:sessionGeneration,handled:false,busy:false};
  }
  const day=state.day;
  if(day.handled || day.busy || !loginReminderReady())return;
  day.busy=true;
  requestAnimationFrame(async()=>{
    try{
      if(!loginReminderCurrent(day) || !loginReminderReady())return;
      const result=await messageReadRequest('/reminders/claim');
      if(!loginReminderCurrent(day))return;
      day.handled=true;
      state.version=result.version;
      state.first=result.items?.[0]?.title||null;
      if(result.items?.length && loginReminderReady())openLoginReminderDialog(result,'popup');
    }catch{
      // Keep the inbox available if login is offline or was superseded.
    }finally{day.busy=false;}
  });
}
function loginReminderLabel(summary) {
  const n=Number(summary?.pending)||0;
  return n?n+' 项待处理':'查看记录';
}
function loginReminderEntry(summary=messageState()) {
  if(!loginReminderAllowed())return '';
  return `<button type="button" class="lr-entry" data-lr="list">
    <span class="lr-glyph">${icon('bell')}</span><span class="lr-entry-main"><strong>登录提醒</strong>
    <span data-lr-first>${esc(LOGIN_REMINDERS.first||'查看待办和已收到的提醒')}</span></span>
    <span class="lr-entry-count${summary.reminders?.pending?' has-pending':''}" data-lr-count>${loginReminderLabel(summary.reminders)}</span>${icon('chevron')}</button>`;
}
function paintLoginReminderEntry(summary){
  for(const el of document.querySelectorAll('[data-lr-count]')){
    el.textContent=loginReminderLabel(summary);
    el.classList.toggle('has-pending',!!summary?.pending);
  }
  for(const el of document.querySelectorAll('[data-lr-first]'))
    el.textContent=LOGIN_REMINDERS.first||'查看待办和已收到的提醒';
}
function fetchLoginReminders() {
  const state=LOGIN_REMINDERS;
  if(state.fetch)return state.fetch;
  const current=++state.serial, generation=sessionGeneration;
  const task=API.request('/reminders').then(data=>{
    if(current!==state.serial||generation!==sessionGeneration)return null;
    state.first=data.items.find(item=>item.status==='pending')?.title || null;
    state.version=data.version;
    paintLoginReminderEntry(data);
    if(data.pending!==messageState().reminders?.pending || data.unread!==messageState().reminders?.unread)
      messageRefreshSoon();
    return data;
  }).finally(()=>{if(state.fetch===task)state.fetch=null;});
  state.fetch=task;
  return task;
}
function syncLoginReminders(summary) {
  if(!loginReminderAllowed() || !summary)return;
  const state=LOGIN_REMINDERS;
  const active=state.active;
  if(active && !active.root.isConnected)state.active=null;
  const changed=state.version!==null && summary.version!==state.version;
  state.version=summary.version;
  if(changed)state.first=null;
  paintLoginReminderEntry(summary);
  if(active?.mode==='popup' && messageState().preferences?.quiet && active.root.isConnected){
    active.root.closest('dialog')?.close();
    return;
  }
  if(!changed)return;
  if((active?.root.isConnected && !active.busy && active.mode!=='preview')||view==='notifications'){
    fetchLoginReminders().then(data=>{
      if(data && loginReminderActive(active) && !active.busy && active.mode!=='preview')
        reconcileLoginReminders(active,data);
    }).catch(()=>{});
  }
}

function loginReminderTime(value) {
  const when=new Date(value);
  if(!value||!Number.isFinite(when.getTime()))return '';
  const date=when.toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});
  const now=serverNow();
  const day=loginReminderDate()===date?'今天':
    new Date(+now+86400000).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'})===date?'明天':
    when.toLocaleDateString('zh-CN',{month:'long',day:'numeric',timeZone:'Asia/Shanghai'});
  return day+' '+when.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Shanghai'});
}
function loginReminderCaption(item) {
  if(item.status==='expired')return '已到期';
  if(item.status==='done')return item.kind==='receipt'?'已确认':item.kind==='notice'?'已读':'已处理';
  if(item.kind==='receipt')return '需要本人确认';
  if(item.kind==='notice')return '通知';
  return item.business?.review?'待我审核':'待我处理';
}
function loginReminderSource(item) {
  const title=item.business?.title, label=loginReminderCaption(item);
  if(item.condition==='post' && item.title?.includes(title))return '社区必读';
  if(title && !item.title?.includes(title) && title!==label)return title;
  return label;
}
function loginReminderActionLabel(item) {
  if(item.buttonLabel)return item.buttonLabel;
  const b=item.business;
  if(!b)return item.kind==='linked'?'去处理':'前往查看';
  return b.label||(b.review?'去审核':'去处理');
}
function loginReminderFile(file,preview) {
  const path=String(file.url||'');
  if(!/^\/media\/reminders\/[\w./-]+$/.test(path) || path.includes('..'))return '';
  const name=esc(file.name||'附件');
  const thumb=file.image?`<img alt="" src="${esc(path)}?thumb=1" loading="lazy" decoding="async">`:icon('download');
  const body=thumb+'<span>'+name+'</span>';
  if(preview)return `<span class="lr-file">${body}</span>`;
  return `<a class="lr-file" href="${esc(path)}" ${file.image?'target="_blank" rel="noopener noreferrer"':'download'}>${body}</a>`;
}
function loginReminderButton(text,act,row,style,preview=false) {
  return `<button type="button" class="btn ${style}" ${preview?'disabled':`data-lr="${act}" data-lr-id="${esc(row.id)}"`}>${esc(text)}${act==='visit'?icon('arrow'):''}</button>`;
}
function loginReminderRow(row,lead,preview=false) {
  if(preview&&row.kind!=='linked')row={...row,business:null};
  const active=row.status==='pending' || preview;
  const canVisit=active&&!!(row.business||row.target||(preview&&row.kind==='linked'));
  const files=(row.attachments||[]).map(file=>loginReminderFile(file,preview)).join('');
  const priority=({important:'重要',urgent:'紧急'})[row.priority];
  const due=loginReminderTime(row.business?.due||row.expiresAt);
  const end=loginReminderTime(row.status==='expired'?row.expiresAt:row.confirmedAt||row.completedAt);
  const time=active&&due?(row.business?.due?due+(new Date(row.business.due)<serverNow()?' 已逾期':' 截止'):'提醒至 '+due):end;
  const read=!row.readAt&&!preview&&active?'<i class="msg-dot" role="img" aria-label="未读"></i>':'';
  const stamp=row.publishedAt?loginReminderTime(row.publishedAt)+' 发布':'';
  const primary=lead?'primary':'';
  const actions=[];
  if(canVisit)
    actions.push(loginReminderButton(loginReminderActionLabel(row),'visit',row,row.kind==='receipt'?'':primary,preview));
  if(active && row.kind==='receipt')actions.push(loginReminderButton('确认收到','confirm',row,primary,preview));
  if(active && row.kind==='notice')actions.push(loginReminderButton('知道了','read',row,canVisit?'':primary,preview));
  if(active && !preview && !row.readAt && row.kind!=='notice')
    actions.unshift(`<button type="button" class="text-btn" data-lr="read" data-lr-id="${esc(row.id)}">标为已读</button>`);
  const rule=row.kind==='linked'?(row.condition==='post'?'阅读帖子后自动完成':'办理后自动停止提醒'):
    row.kind==='receipt'?'标为已读后仍需确认':'点「知道了」即为已读';
  const source=esc(loginReminderSource(row));
  const body=`<div class="lr-copy">${esc(row.body||row.business?.body||'')}</div>${files?`<div class="lr-files">${files}</div>`:''}`;
  const heading=`<span class="lr-meta"><span>${priority && active?`<b class="lr-priority ${row.priority==='urgent'?'urgent':''}">${priority}</b>`:''}${source}${!lead&&files?' · 含附件':''}</span>
    ${time?`<span class="lr-time">${icon('clock')}${esc(time)}</span>`:''}</span>
    <span class="lr-subject">${read}${esc(row.title)}</span>`;
  const content=`${body}
    <div class="lr-bottom"><small>${esc(active?rule:stamp)}${row.readAt&&active?' · 已读':''}</small>
      <div class="lr-buttons">${actions.join('')}</div></div>`;
  return `<article class="lr-row ${lead?'lr-lead':''}" data-lr-row="${esc(row.id)}">
    ${lead?`<h3>${heading}</h3>${content}`:`<details><summary><span>${heading}</span>${icon('chevron')}</summary>${content}</details>`}
    </article>`;
}
function loginReminderHeader(count,test=false) {
  const title=test?'测试提醒':count>1?'你有 '+count+' 项提醒':'登录提醒';
  return `<span class="lr-title"><small>${icon('bell')}${esc(me()?.name||'')} · 实验室提醒</small>${title}</span>`;
}
function loginReminderPreviewHTML(row) {
  return `<section class="lr-preview"><header>${loginReminderHeader(1,true)}</header>
    ${loginReminderRow({...row,status:'pending'},true,true)}
    <footer>测试预览，仅本人可见</footer></section>`;
}

function loginReminderActive(active) {
  return !!active && LOGIN_REMINDERS.active===active && active.owner===sessionGeneration &&
    active.root.isConnected && active.root.closest('dialog')?.open;
}
function loginReminderRender(active) {
  if(!loginReminderActive(active))return;
  const root=active.root, list=active.mode==='list';
  const pending=active.rows.filter(row=>row.status==='pending');
  const rows=list && active.pendingOnly ? pending : active.rows;
  const controls=list?`<div class="lr-toggle" role="group" aria-label="提醒范围">
    <button type="button" data-lr="pending" aria-pressed="${active.pendingOnly}">待处理 ${pending.length}</button>
    <button type="button" data-lr="all" aria-pressed="${!active.pendingOnly}">全部记录</button></div>`:'';
  const body=rows.map((row,i)=>loginReminderRow(row,i===0,active.mode==='preview')).join('');
  const opened=Array.from(root.querySelectorAll('details[open]'),d=>d.closest('[data-lr-row]').dataset.lrRow);
  const focused=root.contains(document.activeElement)?document.activeElement.dataset:null;
  const scroller=root.closest('.modal-body'),offset=scroller.scrollTop;
  root.innerHTML=controls+(body||`<div class="lr-empty">${icon('check')}${active.pendingOnly?'暂时没有待处理的提醒':'暂无登录提醒记录'}</div>`);
  for(const d of root.querySelectorAll('details'))if(opened.includes(d.closest('[data-lr-row]').dataset.lrRow))d.open=true;
  if(focused)Array.from(root.querySelectorAll('button')).find(b=>b.dataset.lr===focused.lr&&b.dataset.lrId===focused.lrId)?.focus({preventScroll:true});
  scroller.scrollTop=offset;
}
function openLoginReminderDialog(data,mode) {
  const list=mode==='list',preview=mode==='preview';
  const title=list?'登录提醒':loginReminderHeader(Number(data.pending)||data.items.length,preview);
  const footer=list?'<span class="lr-hint">标为已读后，待办仍需处理</span>':
    preview?'<span class="lr-hint">测试预览，不计入接收进度</span>':
    `<button type="button" class="text-btn" data-lr="list">${data.more?'另有 '+Number(data.more)+' 项，':''}查看全部提醒</button>`;
  modal(title,`<section data-lr-area="${mode}" aria-live="polite"></section>`,'',null,footer);
  const root=document.querySelector('#modal [data-lr-area]');
  if(!root)return;
  if(mode==='popup'){
    const later=root.closest('dialog').querySelector('.modal-footer [data-action="modal-close"]');
    later.removeAttribute('data-action');
    later.dataset.lr='dismiss';
    later.textContent='今天不再弹出';
  }
  const active={mode,root,owner:sessionGeneration,rows:data.items,more:Number(data.more)||0,pendingOnly:list&&data.items.some(r=>r.status==='pending'),busy:false};
  LOGIN_REMINDERS.active=active;
  loginReminderRender(active);
}
function previewLoginReminder(row) {
  if(!row || document.querySelector('dialog[open]'))return false;
  openLoginReminderDialog({items:[{...row,status:'pending',test:true}]},'preview');
  return true;
}
window.loginReminderPreviewHTML=loginReminderPreviewHTML;
window.previewLoginReminder=previewLoginReminder;

function reconcileLoginReminders(active,data) {
  if(!loginReminderActive(active))return;
  if(active.mode==='popup'){
    // Do not inject newly delivered messages into an already-open popup.
    const ids=new Set(active.rows.map(r=>r.id));
    active.rows=data.items.filter(r=>ids.has(r.id)&&r.status==='pending');
    if(!active.rows.length){uxCloseModal();return;}
    const dialog=active.root.closest('dialog');
    const count=Number(data.pending)||active.rows.length;
    active.more=Math.max(0,count-active.rows.length);
    dialog.querySelector('#modal-title').innerHTML=loginReminderHeader(count);
    dialog.querySelector('[data-lr="list"]').textContent=(active.more?'另有 '+active.more+' 项，':'')+'查看全部提醒';
  }else active.rows=data.items;
  loginReminderRender(active);
}
async function loginReminderVisit(row) {
  const b=row.business;
  if(b){
    if(['profile','checkins','my-assessment'].includes(b.view))return uxNavigate(b.view);
    if(['level','level_submission','forum','forum_report','task','loan','leave','assessment'].includes(b.refType) &&
        /^[\w-]+$/.test(String(b.refId||'')))return uxOpenTarget(b);
  }else{
    const dest=updateDestination(row.target);
    if(dest){
      if(!go(dest))return false;
      if(dest==='competitions')competitionSwitch(({'competition-calendar':'calendar','competition-stats':'stats'})[row.target]||'list');
      return true;
    }
  }
  throw new Error('该页面已不可用，或你没有访问权限');
}
async function loginReminderAction(button){
  if(!loginReminderAllowed()||button.disabled)return;
  const state=LOGIN_REMINDERS,active=state.active,owner=sessionGeneration;
  const action=button.dataset.lr;
  const dialog=button.closest('dialog');
  const current=()=>owner===sessionGeneration && button.isConnected && (dialog?dialog.open:!document.querySelector('dialog[open]'));
  if(action==='list'){
    const fromPopup=loginReminderActive(active);
    if(fromPopup && active.busy)return;
    if(fromPopup)active.busy=true;
    button.disabled=true;
    try{
      const data=await fetchLoginReminders();
      if(data && current())openLoginReminderDialog(data,'list');
    }catch(e){if(current())toast(e.message||'暂时无法加载，请重试');}
    finally{
      button.disabled=false;
      if(fromPopup)active.busy=false;
    }
    return;
  }
  if(!loginReminderActive(active)||active.busy||active.mode==='preview')return;
  if(action==='pending'||action==='all'){
    active.pendingOnly=action==='pending';
    loginReminderRender(active);
    active.root.closest('.modal-body').scrollTop=0;
    return;
  }
  const row=active.rows.find(r=>String(r.id)===button.dataset.lrId);
  if(action==='dismiss'){
    if(active.mode!=='popup')return;
  }else if(!row||row.test||!['read','visit','confirm'].includes(action)||
      (action==='confirm' && row.kind!=='receipt'))return;
  active.busy=button.disabled=true;
  const error=dialog.querySelector('#modal-error');
  error.textContent='';
  try{
    if(action==='dismiss'){
      await messageReadRequest('/reminders/dismiss');
      if(loginReminderActive(active))uxCloseModal();
      return;
    }
    const updated=await messageReadRequest('/reminders/'+encodeURIComponent(row.id)+'/'+action);
    if(owner!==sessionGeneration)return;
    state.first=null;
    state.serial++;
    state.fetch=null;
    messageRefreshSoon();
    if(!loginReminderActive(active))return;
    // A successful visit can archive a notice before its destination opens.
    if(action==='visit' && await loginReminderVisit(updated.status==='done'?row:updated))return;
    const items=active.rows.map(r=>r===row?updated:r);
    reconcileLoginReminders(active,{items,pending:active.more+items.filter(r=>r.status==='pending').length});
    if(action==='confirm' && owner===sessionGeneration)toast('已确认收到');
  }catch(e){
    if(!loginReminderActive(active))return;
    error.textContent=e.message||'操作失败，请稍后重试';
    fetchLoginReminders().then(data=>{
      if(data && loginReminderActive(active) && !active.busy)reconcileLoginReminders(active,data);
    }).catch(()=>{});
  }finally{active.busy=button.disabled=false;}
}
document.addEventListener('click',event=>{
  const button=event.target.closest?.('button[data-lr]');
  if(button)loginReminderAction(button);
});
document.addEventListener('close',event=>{
  if(event.target.id!=='modal'||event.target.open)return;
  LOGIN_REMINDERS.active=null;
  enterLoginReminders();
},true);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)enterLoginReminders();});
window.addEventListener('focus',enterLoginReminders);
window.addEventListener('online',enterLoginReminders);
