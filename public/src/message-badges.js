'use strict';

// Notifications measure reading and todos measure the next business action.
// Workspace bootstraps both; background reconciliation only repaints the marks.
const MESSAGE_FEEDBACK = {
  generation: -1, timer: 0, pull: null, again: false, awaitingPush: false, snapshotAt: 0,
  lastAlert: '', shown: null, dismiss: 0, observer: null, reading: new Set(), readQueue: Promise.resolve(), todoVersion: null,
};

function messageState() {
  if (db?.notificationSummary) return db.notificationSummary;
  // Older workspaces and the offline demo still provide the existing reader counts.
  const modules = {};
  for (const row of db?.todos || []) {
    if (row.review) continue;
    const key = row.view;
    if (key) (modules[key] ||= {pending: 0}).pending++;
  }
  if (typeof reviewItems === 'function' && me() && memberCanView('review')) modules.review = {pending:reviewItems().length};
  return {unread:db?.unread_notifications || 0, modules, tabs:{}, preferences:{}};
}

function messageMarkValue(scope, key, summary) {
  if (scope === 'bell') {
    const n=(summary.unread||0)+(summary.reminders?.unread||0);
    if(!n&&summary.reminders?.pending)return {dot:true,label:'有待处理的登录提醒'};
    return {n,label:'条未读通知'};
  }
  if (scope === 'group') {
    const changed = key.split(' ').some(id => summary.modules?.[id]?.pending || summary.modules?.[id]?.unread);
    return {dot:changed, label:'有待办或更新'};
  }
  const item = (scope === 'tab' ? summary.tabs : summary.modules)?.[key];
  if (item?.pending) return {n:item.pending, label:key === 'review' ? '项待审核' : '项待处理'};
  return {dot:!!item?.unread, label:'有未读更新'};
}

function messageBadge(scope, key = '', summary = messageState()) {
  const {n, dot, label} = messageMarkValue(scope,key,summary);
  const text = n ? (n > 99 ? '99+' : n) : '';
  return '<span data-msg-scope="'+esc(scope)+'" data-msg-key="'+esc(key)+'" class="msg-badge '+(n?'msg-number':'msg-dot')+'" '+
    (n || dot ? 'role="img" aria-label="'+esc(n ? n+' '+label : label)+'"' : 'hidden')+'>'+text+'</span>';
}
function messageBellLabel(summary) {
  const n=messageMarkValue('bell','',summary).n||0;
  return '通知，'+n+' 条未读'+(summary.reminders?.pending?'，'+Number(summary.reminders.pending)+' 项登录提醒待处理':'');
}
function messageBellButton() {
  if(!can('page:notifications') && !can('action:notifications')) {
    return '<button class="icon-btn" data-action="announcement-list" aria-label="查看公告">'+icon('bell')+messageBadge('tab','dashboard.announcements')+'</button>';
  }
  return '<button class="icon-btn" data-action="notifications" data-msg-bell aria-label="'+esc(messageBellLabel(messageState()))+'">'+icon('bell')+messageBadge('bell')+'</button>';
}

function messageForumNewLink(label='社区有新帖子') {
  return btn(`${icon('chat','f-action-icon')} ${esc(label)} ${icon('arrow','f-action-icon')}`,'forum-new-posts','msg-forum-new',
    `data-msg-forum-new ${messageState().newForumPosts?'':'hidden'}`);
}

function messageRowMark(type,id,summary) {
  const row=(db?.todos || []).find(t=>t.refType===type && String(t.refId)===String(id));
  const seen = summary.unreadTargets?.[type]?.includes(String(id));
  const labels = {task:'待我提交',level:'需补交',assessment:'待确认',forum:'待跟进'};
  let label = '';
  if (row) label = row.statusLabel || (row.review ? '待我审核' : (type==='loan' ? row.title.split(' · ')[0] : labels[type] || '待我处理'));
  return {label,seen};
}
function messageTargetBadge(type,id,summary=messageState()) {
  const {label,seen}=messageRowMark(type,id,summary);
  return '<span data-msg-type="'+esc(type)+'" data-msg-id="'+esc(id)+'" class="msg-row '+(label?'msg-state':'msg-dot')+'" '+
    (label ? '' : seen ? 'role="img" aria-label="未读更新"' : 'hidden')+'>'+esc(label)+'</span>';
}

function messageViewed(type,id,comment='') {
  if (!id) return '';
  return '<span class="msg-read-marker" aria-hidden="true" data-msg-read="'+esc(type)+'" data-msg-id="'+esc(id)+'" data-msg-comment="'+esc(comment)+'" data-msg-through="'+esc(messageState().readThrough || '')+'"></span>';
}

function messageReadRequest(path,body={}) {
  const m=MESSAGE_FEEDBACK,generation=sessionGeneration;
  const write=m.readQueue.then(()=>{
    if(generation!==sessionGeneration)throw new Error('账号已切换，请重新打开消息');
    return API.request(path,{method:'POST',body:JSON.stringify(body)});
  });
  m.readQueue=write.catch(()=>{});
  return write;
}

function messageVisibleTarget(el) {
  const {msgRead:type,msgId:id,msgComment:commentId,msgThrough:through}=el.dataset;
  const state=messageState();
  const unread = commentId ? state.unreadComments?.[id]?.includes(commentId) :
    type==='forum' && state.unreadPosts ? state.unreadPosts.includes(id) : state.unreadTargets?.[type]?.includes(id);
  const dialog=document.querySelector('#modal[open]');
  if (!unread || !through || document.hidden || !el.isConnected || (dialog && !dialog.contains(el)) || CONFIG.mode!=='api') return;
  const key=JSON.stringify([type,id,commentId,through]);
  if (MESSAGE_FEEDBACK.reading.has(key)) return;
  MESSAGE_FEEDBACK.reading.add(key);
  const generation=sessionGeneration;
  // Several comment headings can enter the viewport together. Serialize cursor writes
  // so a burst of intersections does not compete for the same reader's records.
  messageReadRequest('/notifications/read-target',{type,id,commentId,through})
    .then(()=>{if(generation===sessionGeneration)messageRefreshSoon();})
    .catch(error=>{
      if(generation!==sessionGeneration)return;
      MESSAGE_FEEDBACK.reading.delete(key);
      if(el.dataset.msgRetried || error.status===403 || error.status===404)return;
      el.dataset.msgRetried='1';
      setTimeout(()=>{
        if(el.isConnected && generation===sessionGeneration && !document.hidden){
          MESSAGE_FEEDBACK.observer?.unobserve(el);MESSAGE_FEEDBACK.observer?.observe(el);
        }
      },750);
    });
}

function messageObserve() {
  const m=MESSAGE_FEEDBACK;
  if (typeof IntersectionObserver!=='function' || !document.querySelectorAll) return;
  if (!m.observer) m.observer=new IntersectionObserver(entries=>{
    for (const item of entries) if(item.isIntersecting) messageVisibleTarget(item.target);
  });
  m.observer.disconnect();
  for(const el of document.querySelectorAll('[data-msg-read]')) m.observer.observe(el);
}

function messagePaint() {
  if(!document.querySelectorAll || !db) return;
  const state=messageState();
  if(typeof syncPlatformUpdates==='function')syncPlatformUpdates(state);
  if(typeof syncLoginReminders==='function')syncLoginReminders(state.reminders);
  for(const el of document.querySelectorAll('[data-msg-scope]')) {
    const mark=messageMarkValue(el.dataset.msgScope,el.dataset.msgKey,state);
    const number=mark.n || 0;
    el.classList.toggle('msg-number',!!number);
    el.classList.toggle('msg-dot',!number);
    el.hidden=!number && !mark.dot;
    const text=number ? number>99?'99+':String(number) : '';
    if(el.textContent!==text)el.textContent=text;
    if(el.hidden) {el.removeAttribute('role');el.removeAttribute('aria-label');}
    else {el.setAttribute('role','img');el.setAttribute('aria-label',number?number+' '+mark.label:mark.label);}
  }
  for(const el of document.querySelectorAll('[data-msg-type]')) {
    const {label,seen}=messageRowMark(el.dataset.msgType,el.dataset.msgId,state);
    el.classList.toggle('msg-state',!!label);
    el.classList.toggle('msg-dot',!label);
    el.hidden=!label && !seen;
    if(el.textContent!==label)el.textContent=label;
    if(seen && !label){el.setAttribute('aria-label','未读更新');el.setAttribute('role','img');}
    else {el.removeAttribute('aria-label');el.removeAttribute('role');}
  }
  const unread=String(state.unread || 0);
  for(const el of document.querySelectorAll('[data-msg-unread]')) if(el.textContent!==unread)el.textContent=unread;
  for(const el of document.querySelectorAll('[data-msg-quiet]')) el.setAttribute('aria-pressed',String(!!state.preferences?.quiet));
  for(const el of document.querySelectorAll('[data-msg-bell]')) el.setAttribute('aria-label',messageBellLabel(state));
  for(const el of document.querySelectorAll('[data-msg-forum-new]')) el.hidden=!state.newForumPosts;
}

function messagePopup(alert) {
  const m=MESSAGE_FEEDBACK;
  if (!alert || document.hidden || view==='notifications' || document.querySelector('[data-msg-dropdown],#modal[open] [data-lr-area]')) return;
  const now=typeof serverNow==='function'?serverNow().getTime():Date.now();
  if(now-Date.parse(alert.created)>120000)return;
  const id=String(alert.refId || '').split('@')[0];
  const current=[...document.querySelectorAll('[data-msg-read]')].find(el=>el.dataset.msgId===id && el.dataset.msgRead===alert.refType);
  if(current) {
    const container=current.closest('dialog')?.querySelector('.modal-body') || document.querySelector('#content .community-article, #content .task-detail-page, #content');
    if(container && !container.querySelector('.msg-inline')) {
      const link=document.createElement('button');
      link.type='button';link.className='btn msg-inline';link.dataset.action='notification-open';
      container.prepend(link);
    }
    const link=container?.querySelector('.msg-inline');
    if(link){link.dataset.id=alert.id;link.textContent=alert.title+' · 查看新进展';}
    return;
  }
  if(messageState().preferences?.quiet) return;
  const host=document.querySelector('#toasts');
  if (!host?.appendChild) return;
  const newPopup=!m.shown?.isConnected;
  if(newPopup) {
    m.shown=document.createElement('div');
    m.shown.className='toast msg-popup';
    m.shown.innerHTML='<span></span><button type="button" class="text-btn" data-action="notification-open">查看</button><button type="button" class="toast-close" aria-label="关闭消息提示">'+icon('close')+'</button>';
    m.shown.querySelector('.toast-close').onclick=()=>m.shown?.remove();
    host.appendChild(m.shown);
  }
  const count=Number(m.shown.dataset.total || 0)+1;
  const sameKind=m.shown.dataset.kind===alert.kind;
  m.shown.dataset.total=count;
  m.shown.dataset.kind=newPopup || sameKind ? alert.kind : '';
  m.shown.querySelector('span').textContent=newPopup?alert.title:count+' 条'+(sameKind?_notifyKindLabel(alert.kind):'新提醒')+'，最新：'+alert.title;
  const action=m.shown.querySelector('[data-action]');
  action.dataset.id=alert.id;action.textContent=newPopup?'查看':'查看最新';
  clearTimeout(m.dismiss);
  m.dismiss=setTimeout(()=>m.shown?.remove(),8000);
}

// Only cancel a write's fallback after a newer snapshot. SSE invalidations and polling keep their own timer.
let writeBadgeTimer, writeBadgeSequence;
function messageAfterWrite() {
  clearTimeout(writeBadgeTimer);
  writeBadgeSequence=workspaceRequest;
  writeBadgeTimer=setTimeout(messageRefresh,160);
}
function messageSnapshot(next,previous) {
  if (next.notificationSummary && workspaceRequest>writeBadgeSequence) clearTimeout(writeBadgeTimer);
  const incoming=next.notificationSummary,prior=previous?.notificationSummary;
  if(incoming && prior && MESSAGE_FEEDBACK.generation===sessionGeneration && prior.readThrough>incoming.readThrough){
    next.notificationSummary=prior;next.unread_notifications=prior.unread;next.todos=previous.todos;
    next.notifications=previous.notifications;
    next.unread_announcements=previous.unread_announcements;
    next.seatChatUnread=previous.seatChatUnread;
  } else {
    MESSAGE_FEEDBACK.todoVersion=incoming?.todoVersion || null;
    MESSAGE_FEEDBACK.snapshotAt=incoming && typeof incoming.unread==='number'?Date.now():0;
    if(incoming && prior && incoming.inboxVersion!==prior.inboxVersion)_notifyCache=null;
  }
}

// Freshen the active queue without disturbing open forms, scroll position, or the rest of the dashboard.
function messageReplaceSection(current,fresh) {
  if(!current || !fresh)return;
  const position=current.scrollTop;
  const oldList=current.querySelector('ul,.todo-list');
  const listPosition=oldList?.scrollTop || 0;
  const active=current.contains(document.activeElement) ? document.activeElement.dataset : null;
  current.replaceWith(fresh);
  fresh.scrollTop=position;
  const list=fresh.querySelector('ul,.todo-list');if(list)list.scrollTop=listPosition;
  if(active) [...fresh.querySelectorAll('button')].find(el=>
    el.dataset.action===active.action && el.dataset.id===active.id && el.dataset.kind===active.kind)?.focus({preventScroll:true});
}
function messageTodoSurfaces() {
  const template=document.createElement('template');
  const queue=document.querySelector('.review-queue-panel');
  if(view==='review' && queue){
    template.innerHTML=reviewPage();
    messageReplaceSection(queue,template.content.querySelector('.review-queue-panel'));
  }
  if(view==='dashboard' && document.querySelector('.mu-next')) {
    template.innerHTML=memberHome();
    for(const selector of ['.mu-next','.mu-metrics > div:first-child','[data-msg-todos="member-list"]'])
      messageReplaceSection(document.querySelector(selector),template.content.querySelector(selector));
  }
  for(const panel of document.querySelectorAll('[data-msg-todos="summary"],[data-msg-todos="all"]')){
    template.innerHTML=uxTodoPanel(panel.dataset.msgTodos==='all');
    messageReplaceSection(panel,template.content.firstElementChild);
  }
}
async function messageSyncTodos(version,generation) {
  const m=MESSAGE_FEEDBACK;
  if(!version || version===m.todoVersion)return;
  const result=await API.request('/notifications/todos');
  if(generation!==sessionGeneration || db?.notificationSummary?.todoVersion!==version || !Array.isArray(result.items))return;
  db.todos=result.items;m.todoVersion=version;
  messageTodoSurfaces();messagePaint();
}

async function messageRefresh() {
  const m=MESSAGE_FEEDBACK, generation=sessionGeneration;
  if (!db || !sessionId || document.hidden || CONFIG.mode!=='api') return;
  if (m.pull) {m.again=true;return m.pull;}
  const task=(async()=>{
    do {
      m.again=false;
      const data=await API.request('/notifications/summary');
      if(generation!==sessionGeneration || !db) return;
      if(!data || typeof data.unread!=='number') return;
      if(data.owner && data.owner!==sessionId) {
        resetPrivateState(data.owner);
        sessionId=null;db=null;
        await init();
        return;
      }
      if(data.readThrough && data.readThrough < (db.notificationSummary?.readThrough || '')) continue;
      const previous=db.notificationSummary;
      db.notificationSummary=data;db.unread_notifications=data.unread;
      db.unread_announcements=data.tabs?.['dashboard.announcements']?.unread || 0;
      db.seatChatUnread=data.tabs?.['seats.chat']?.unread || 0;
      const alert=data.latestAlert;
      if(alert && m.lastAlert && (alert.created+'|'+alert.id)>m.lastAlert) messagePopup(alert);
      if(alert && (alert.created+'|'+alert.id)>m.lastAlert) m.lastAlert=alert.created+'|'+alert.id;
      if(!m.lastAlert) m.lastAlert=data.readThrough+'|';
      if(m.shown?.isConnected && (data.preferences?.quiet || m.shown.querySelector('[data-action]')?.dataset.id!==alert?.id))m.shown.remove();
      messagePaint();
      if(typeof messageInboxUpdated==='function') messageInboxUpdated(previous,data);
      await messageSyncTodos(data.todoVersion,generation);
    } while(m.again && generation===sessionGeneration && !document.hidden);
  })().catch(()=>{ /* Keep the last successful counters on a temporary disconnect. */ });
  m.pull=task;
  try {await task;}
  finally {
    if(generation===sessionGeneration && m.pull===task) {m.pull=null;messageSchedule();}
  }
}

function messageSchedule(delay) {
  const m=MESSAGE_FEEDBACK;
  clearTimeout(m.timer);
  if(CONFIG.mode!=='api' || !sessionId || document.visibilityState!=='visible') return;
  m.timer=setTimeout(messageRefresh,delay ?? (pushAlive()?90000:20000));
}
function messageRefreshSoon() {clearTimeout(writeBadgeTimer);messageSchedule(130);}
function messageMounted() {
  if(!me() || !document.querySelectorAll) return;
  if(MESSAGE_FEEDBACK.generation!==sessionGeneration){
    MESSAGE_FEEDBACK.generation=sessionGeneration;
    const s=messageState();
    MESSAGE_FEEDBACK.lastAlert=s.latestAlert?s.latestAlert.created+'|'+s.latestAlert.id:s.readThrough?s.readThrough+'|':'';
    const fresh=db.notificationSummary && (!s.owner || s.owner===sessionId) &&
      Date.now()-MESSAGE_FEEDBACK.snapshotAt < 5000;
    MESSAGE_FEEDBACK.awaitingPush=!!fresh && !pushAlive();
    if(CONFIG.mode==='api')pushStart();
    if(fresh)messageSchedule();
    else messageRefreshSoon();
  }
  messagePaint();
  messageObserve();
  if(typeof enterLoginReminders==='function')enterLoginReminders();
}
function messageReset() {
  clearTimeout(writeBadgeTimer);
  if(typeof resetLoginReminders==='function')resetLoginReminders();
  const m=MESSAGE_FEEDBACK;
  clearTimeout(m.timer);clearTimeout(m.dismiss);m.shown?.remove();m.observer?.disconnect();
  Object.assign(m,{generation:-1,timer:0,pull:null,again:false,awaitingPush:false,snapshotAt:0,lastAlert:'',shown:null,dismiss:0,readQueue:Promise.resolve(),todoVersion:null});
  m.reading.clear();
}
function messageWake() {if(!document.hidden){messageRefreshSoon();messageObserve();}else clearTimeout(MESSAGE_FEEDBACK.timer);}
document.addEventListener('visibilitychange',messageWake);
document.addEventListener('labpush',event=>{
  const m=MESSAGE_FEEDBACK;
  const firstConnection=m.awaitingPush && event.detail?.alive && Date.now()-m.snapshotAt<5000;
  m.awaitingPush=false;
  // Keep the initial fallback timer. Explicit invalidations always wake immediately.
  if(!firstConnection)messageWake();
});
window.addEventListener('focus',messageWake);
window.addEventListener('online',messageWake);
document.addEventListener('close',event=>{
  if(event.target.id==='modal'){messageObserve();if(view==='seats')seatObserveChat();}
},true);
pushOn('badges.invalidate',messageRefreshSoon);
