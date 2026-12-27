'use strict';
// 通知中心：站内通知列表（分页/类型筛选）+ 已读管理（单条/全部）。

let _notifyCache = null; // {items, total, unread}

const NOTIFY_KIND_LABEL = {
  platform_update: '平台更新',
  forum_reply:'社区回复',forum_mention:'社区提及',forum_repost:'社区转发',forum_like:'社区点赞',forum_need:'社区需求进度',
  loan_apply: '借用申请', loan_reviewed: '借用审批', loan_issued: '借用发放',
  loan_return_requested: '归还申请', loan_returned: '归还验收', loan_overdue: '借用逾期',
  leave_apply: '请假申请', leave_reviewed: '请假审批',
  task_assigned: '任务指派', task_completed: '任务完成', task_scored: '任务评分', task_due: '任务到期',
  competition_published: '比赛发布', competition_deadline: '报名截止', competition_start: '开赛提醒',
  announcement_published: '公告', asset_repaired: '维修完成',
  points_changed: '积分', member_joined: '成员加入',
  task_submitted:'任务待验收', task_reviewed:'任务审核', task_rejected:'任务需修改', loan_ready:'设备待发放',
  level_submitted:'关卡待审核',level_rejected:'关卡需补做',level_passed:'关卡通过',recruit_joined:'考核领板',
  recruit_registered:'考核报名',recruit_started:'考核开始',recruit_extended:'考核延期',recruit_passed:'考核通过',recruit_failed:'考核未通过',
};
const NOTIFY_FILTERS = [
  ['', '全部'], ['platform_update', '平台更新'], ['forum','社区'], ['loan', '借用'], ['leave', '请假'], ['task', '任务'],
  ['competition', '比赛'], ['announcement', '公告'], ['asset', '资产'],
  ['points', '积分'], ['member', '成员'], ['level','技能关卡'], ['recruit','纳新考核'],
];
const NOTIFY_PAGE_SIZE = 20;
let _notifyLoading = false;
let _notifyError = "";
let _notifyFetch = 0, _notifyRecent = 0;

function _notifyKindLabel(kind) {
  return NOTIFY_KIND_LABEL[kind] || kind;
}
function notificationReadLabel(n) { return n.inactive?'流程已流转':n.read?'已读':'未读'; }
function notificationReadAttributes(snapshot) {
  return `data-through="${esc(snapshot?.readThrough || '')}" data-cursor="${esc(snapshot?.readCursor || '')}"`;
}
function _notifyIcon(kind) {
  if (kind==='platform_update') return 'history';
  if (kind.startsWith('loan') || kind.startsWith('leave')) return 'swap';
  if (kind.startsWith('task')) return 'task';
  if (kind.startsWith('competition')) return 'trophy';
  if (kind.startsWith('announcement')) return 'bell';
  if (kind.startsWith('asset')) return 'tool';
  if (kind.startsWith('points')) return 'trophy';
  return 'chat';
}

let _notifyInFlight = null;
function ensureNotify() {
  const key=JSON.stringify([sessionGeneration,sessionId,page,uxPageSize(),filter,UX.notifyRead,
    db?.notificationSummary?.inboxVersion,_notifyCache?.readThrough]);
  if(_notifyInFlight?.key===key)return _notifyInFlight.task;
  const task=fetchNotifyPage().finally(()=>{if(_notifyInFlight?.task===task)_notifyInFlight=null;});
  _notifyInFlight={key,task};
  return task;
}
async function fetchNotifyPage() {
  const type = filter || '';
  const requestedPage = page;
  const owner = sessionId;
  const read = UX.notifyRead;
  const size = uxPageSize();
  const generation = sessionGeneration;
  const request=++_notifyFetch;
  if (CONFIG.mode === 'mock') {
    const notes = (db.notifications || []).filter(n => (!type || n.kind.startsWith(type)) && (!read || n.read === (read==='1')));
    const unread = (db.unread_notifications || 0);
    const resp = { items: notes.slice((requestedPage - 1) * size, requestedPage * size), total: notes.length, unread, owner, read, pageSize:size };
    resp.page = requestedPage;
    resp.type = type;
    _notifyCache = resp;
    return _notifyCache;
  }
  const resp = await API.request(
    `/notifications?page=${requestedPage}&pageSize=${size}&read=${read}${type ? `&type=${type}` : ''}`);
  if (owner !== sessionId || generation !== sessionGeneration || request!==_notifyFetch) return null;
  resp.owner = owner;
  resp.read = read;
  resp.page = resp.page || requestedPage;
  if (view==='notifications' && page===requestedPage && filter===type && read===UX.notifyRead && size===uxPageSize()) page=resp.page;
  resp.type = type;
  _notifyCache = resp;
  return _notifyCache;
}

function notificationsPage() {
  const reminders=typeof loginReminderEntry==='function'?loginReminderEntry():'';
  const type = filter || '';
  if (!_notifyCache || _notifyCache.owner !== sessionId || _notifyCache.read !== UX.notifyRead || (_notifyCache.pageSize || 20) !== uxPageSize() || _notifyCache.page !== page || _notifyCache.type !== type) {
    if (!_notifyLoading && !_notifyError) {
      _notifyLoading = true;
      const generation = sessionGeneration;
      ensureNotify().catch(e => { if (generation === sessionGeneration) _notifyError = e.message; }).finally(() => {
        if (generation === sessionGeneration) { _notifyLoading = false; if(view==='notifications') _refreshNotifyUi(); }
      });
    }
    if (_notifyError) return heading('通知中心',esc(_notifyError),btn('重试','notifications-refresh'))+reminders;
    return `${heading('通知中心', '查看审批、任务与社区进展。标为已读只改变阅读状态，具体事项仍需按流程完成。', '', 'NOTIFICATIONS / 消息中心')}<section class="panel">${reminders}<div class="empty">${icon('bell')}加载中…</div></section>`;
  }
  const { items = [], total = 0, unread = 0 } = _notifyCache;
  const count = Math.max(1, Math.ceil(total / uxPageSize()));
  const tabs = `<div class="toolbar" style="border-top:0"><select id="filter" aria-label="类型筛选" style="max-width:180px">${options(
    NOTIFY_FILTERS.map(([v, l]) => [v, l]), filter, '')}</select><select id="notify-read-filter" aria-label="阅读状态">${options([['','全部阅读状态'],['0','未读'],['1','已读']],UX.notifyRead)}</select><span class="small muted" style="margin-left:auto">当前 ${total} 条 · 全部未读 ${unread} 条</span></div>`;
  const list = items.length
    ? items
        .map(
          (n) => `<article class="panel ann-card notification-row ${n.read ? '' : 'is-unread'}"><div class="ann-head"><div class="row" style="gap:9px;min-width:0"><span class="hardware-icon" style="width:30px;height:30px">${icon(_notifyIcon(n.kind))}</span><div style="min-width:0"><h3>${n.read ? '' : '<i class="msg-dot" role="img" aria-label="未读"></i>'}${esc(n.title)}</h3><small class="muted">${esc(_notifyKindLabel(n.kind))} · ${fmt(n.created, true)} · ${notificationReadLabel(n)}</small></div></div></div>${n.body ? `<div class="ann-body">${esc(n.body)}</div>` : ''}<div class="ann-foot">${recordButton(memberNotificationLabel(n), 'notification-open', n.id)}${n.read ? '' : recordButton('标为已读', 'notification-read', n.id)}</div></article>`,
        )
        .join('')
    : type || UX.notifyRead
      ? empty('没有符合条件的通知', '切换类型或阅读状态，查看其他消息。'+btn('清除筛选','notifications-clear','small'))
      : empty('暂无通知', '审批结果、任务与社区互动会显示在这里。'+btn('刷新通知','notifications-refresh','small'));
  const pager = `<div class="pagination"><span>第 ${page} / ${count} 页</span><label>每页 <select id="page-size">${options([10,20,50].map(n=>[String(n),n+'条']),String(uxPageSize()))}</select></label><div class="row">${btn('上一页','page','small',`data-value="${page-1}" ${page===1?'disabled':''}`)}${btn('下一页','page','small',`data-value="${page+1}" ${page===count?'disabled':''}`)}</div></div>`;
  const state=messageState();
  const controls=btn('免打扰','notification-quiet','msg-quiet',`data-msg-quiet aria-pressed="${!!state.preferences?.quiet}" title="暂停页面消息弹出，保留未读与待办提示"`) +
    (unread && (CONFIG.mode==='mock' || _notifyCache.readThrough)
      ? btn(`${icon('check')} ${reminders?'普通通知全部已读':'全部标为已读'}`, 'notification-read-all', 'primary', notificationReadAttributes(_notifyCache))
      : '') + btn(`${icon('refresh')} 刷新`, 'notifications-refresh');
  return `<div class="page-fit">${heading('通知中心', '查看审批、任务与社区进展。标记已读后，待办会保留到办理完成。', controls, 'NOTIFICATIONS / 消息中心')}<section class="panel">${reminders}${tabs}<div class="ann-list">${list}</div>${total ? pager : ''}</section></div>`;
}

function _markRead(nid) {
  const hit = (_notifyCache?.items || []).find((n) => n.id === nid);
  if (hit && !hit.read) { hit.read = true; _notifyCache.unread = Math.max(0, (_notifyCache.unread || 0) - 1); }
}

// 本地同步快照里的通知与未读数，不重拉 workspace
function _syncLocalRead(nid, wasUnread = false) {
  const hit = (db.notifications || []).find((n) => n.id === nid);
  if (hit && (!hit.read || wasUnread)) {
    hit.read = true;
    if ((db.unread_notifications || 0) > 0) db.unread_notifications -= 1;
  } else if (!hit && wasUnread) {
    db.unread_notifications = Math.max(0, (db.unread_notifications || 0) - 1);
  }
}
function _refreshBell() { messagePaint(); }
function _refreshNotifyUi() {
  if(view==='notifications') {
    const content=document.querySelector('#content');
    if(content?.querySelector) {
      const scroll=content.querySelector('.ann-list')?.scrollTop || 0;
      const focus=content.contains(document.activeElement) ? document.activeElement : null;
      const action=focus?.dataset?.action, id=focus?.dataset?.id;
      content.innerHTML=notificationsPage();
      const list=content.querySelector('.ann-list'); if(list)list.scrollTop=scroll;
      if(focus?.id)content.querySelector('#'+CSS.escape(focus.id))?.focus({preventScroll:true});
      if(focus?.dataset?.lr==='list')content.querySelector('[data-lr="list"]')?.focus({preventScroll:true});
      if(action) [...content.querySelectorAll('[data-action]')].find(b=>b.dataset.action===action && b.dataset.id===id)?.focus({preventScroll:true});
    }
  }
  const box=document.querySelector('[data-msg-dropdown] .msg-dropdown-list');
  if(box) box.innerHTML=notificationRecentRows(db.notifications || []);
}
function notificationRecentRows(items) {
  const rows=items.slice(0,6);
  return rows.map(n=>`<div class="todo"><span class="todo-icon">${icon(_notifyIcon(n.kind))}</span><div>${stack(n.title, _notifyKindLabel(n.kind)+' · '+fmt(n.created,true)+' · '+notificationReadLabel(n))}</div><div class="row" style="gap:6px;margin-left:auto">${n.read?'':recordButton('标为已读','notification-read',n.id)}${recordButton('查看','notification-open',n.id)}</div></div>`).join('') || empty('暂无消息','个人通知将在这里显示。');
}
async function notificationRecentLoad() {
  if(CONFIG.mode==='mock') return;
  if(typeof loginReminderEntry==='function'){
    const panel=document.querySelector('[data-msg-dropdown]');
    if(panel && !panel.querySelector('[data-lr="list"]')){
      panel.insertAdjacentHTML('afterbegin',loginReminderEntry());
      const mark=document.querySelector('#modal [data-action="notification-read-all"]');
      if(mark)mark.textContent='普通通知全部已读';
    }
  }
  const generation=sessionGeneration, token=++_notifyRecent;
  try {
    const data=await API.request('/notifications?page=1&pageSize=6');
    if(generation!==sessionGeneration || token!==_notifyRecent) return;
    db.notifications=data.items;
    const box=document.querySelector('[data-msg-dropdown]');
    if(!box) return;
    box.querySelector('.msg-dropdown-list').innerHTML=notificationRecentRows(data.items);
    const all=document.querySelector('#modal [data-action="notification-read-all"]');
    if(all){
      all.disabled=!data.unread || !data.readThrough;
      all.dataset.through=data.readThrough || '';
      all.dataset.cursor=data.readCursor || '';
    }
  } catch(e) {
    if(generation===sessionGeneration && token===_notifyRecent) {
      const box=document.querySelector('[data-msg-dropdown] .msg-dropdown-list');
      if(box) {
        box.innerHTML='<p role="status">'+esc(e.message)+'</p>'+btn('重试','notification-recent');
        const all=document.querySelector('#modal [data-action="notification-read-all"]');
        if(all)all.disabled=true;
      }
    }
  }
}

function messageInboxUpdated(previous,current) {
  if(!previous || (previous.inboxVersion===current.inboxVersion && previous.unread===current.unread && previous.todoVersion===current.todoVersion)) return;
  if(document.querySelector('[data-msg-dropdown]')) notificationRecentLoad();
  if(view==='notifications' && !_notifyLoading) {
    const generation=sessionGeneration;
    ensureNotify().then(data=>{if(data && generation===sessionGeneration && view==='notifications') _refreshNotifyUi();}).catch(()=>{});
  } else {
    _notifyCache=null;
    if(_notifyLoading)++_notifyFetch;
  }
}

async function notificationRead(id, silent=false) {
  const generation=sessionGeneration;
  if(CONFIG.mode==='api') await messageReadRequest('/notifications/'+encodeURIComponent(id)+'/read');
  if(generation!==sessionGeneration) return;
  const wasUnread=!!_notifyCache?.items?.find(n=>n.id===id && !n.read);
  _markRead(id);_syncLocalRead(id,wasUnread);
  if(UX.notifyRead==='0') _notifyCache=null;
  if(CONFIG.mode==='api') await messageRefresh();
  if(generation!==sessionGeneration)return;
  _refreshBell();
  if(!silent){_refreshNotifyUi();toast('已标记为已读');}
}

async function notificationOpen(id) {
  const n=(_notifyCache?.items || []).find(n=>n.id===id) || (db.notifications || []).find(n=>n.id===id);
  const generation=sessionGeneration;
  let target;
  try {
    target=CONFIG.mode==='api'?await API.request('/notifications/'+encodeURIComponent(id)+'/target'):{type:n?.refType,id:n?.refId,view:n?.link};
    if(generation!==sessionGeneration)return;
    const opened=await uxOpenTarget(target);
    if(opened===false || generation!==sessionGeneration)return;
  } catch(e) { if(generation===sessionGeneration) modal('无法打开通知','<p>'+esc(e.message)+'</p>','',null,''); return; }
  if(!n?.read || (n.inactive && !n.seen)) await notificationRead(id,true);
}

async function notificationReadAll(_id,button) {
  const generation=sessionGeneration;
  const {through,cursor}=button?.dataset || {};
  if(CONFIG.mode==='api') {
    if(!through) throw new Error('未能获取消息时间，请刷新后重试');
    await messageReadRequest('/notifications/read-all',cursor?{through,cursor}:{through});
  }
  if(sessionGeneration!==generation) return;
  const oldEnough=n=>!through || !n.created || Date.parse(n.created)<=Date.parse(through);
  if(CONFIG.mode==='mock'){
    for(const n of db.notifications || []) if(oldEnough(n)) n.read=true;
    db.unread_notifications=(db.notifications || []).filter(n=>!n.read).length;
  }
  _notifyCache=null;
  if(CONFIG.mode==='api') {
    const recent=_notifyRecent;
    await messageRefresh();
    if(generation!==sessionGeneration)return;
    if(view==='notifications' && !_notifyCache && !_notifyLoading) await ensureNotify();
    if(generation!==sessionGeneration)return;
    if(document.querySelector('[data-msg-dropdown]') && recent===_notifyRecent) await notificationRecentLoad();
    if(generation!==sessionGeneration)return;
  }
  _refreshBell();_refreshNotifyUi();
  toast(CONFIG.mode==='api'?'普通通知已标为已读，登录提醒保持不变':'已标记本次看到的全部通知');
}
async function notificationQuiet(_id,button) {
  const generation=sessionGeneration, quiet=!messageState().preferences?.quiet;
  if(button)button.disabled=true;
  try {
    if(CONFIG.mode==='api') {
      await messageReadRequest('/notifications/preferences',{quiet});
      if(generation!==sessionGeneration)return;
      await messageRefresh();
    } else db.notificationSummary={...messageState(),preferences:{quiet}};
    if(generation!==sessionGeneration)return;
    messagePaint(); if(quiet)MESSAGE_FEEDBACK.shown?.remove();
    toast(quiet?'已暂停消息弹出，未读和待办仍显示':'已恢复消息弹出');
  } finally {if(button)button.disabled=false;}
}

function notifyRefresh(includeReminders=false) {
  _notifyError = "";
  _notifyCache = null;
  if(includeReminders && view==='notifications' && typeof loginReminderAllowed==='function' && loginReminderAllowed()){
    fetchLoginReminders().catch(()=>{ /* The reminder list has its own retry entry. */ });
  }
  render();
}

window.notificationsPage = notificationsPage;
window.NOTIFY_ACTIONS = {
  'notification-read': id=>notificationRead(id),
  'notification-quiet': notificationQuiet,
  'notification-recent': notificationRecentLoad,
  'notification-open': notificationOpen,
  'notification-read-all': notificationReadAll,
  'notifications-clear': () => { filter=''; UX.notifyRead=''; page=1; notifyRefresh(); },
  'notifications-refresh': () => notifyRefresh(true),
};
