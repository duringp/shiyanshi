'use strict';

// Internal destinations only. Never turn release text into a URL or an action name.
const UPDATE_TARGETS = Object.freeze({
  '':'无跳转入口', 'competition-calendar':'年度赛历', 'competition-stats':'意向统计',
  competitions:'比赛列表', tasks:'任务看板', levels:'技能关卡', checkins:'实验室打卡',
  seats:'实验室大厅', forum:'实验室社区', loans:'借用设备', leaves:'请假管理',
  agent:'智能体助手', profile:'个人中心', leaderboard:'积分排行',
});
function updateKindLabel(kind) {
  return ({feature:'新功能', improvement:'体验优化', fix:'问题修复'})[kind] || '平台更新';
}
function updatePreview(item) {
  const calendar=['competitions','competition-calendar'].includes(item.target);
  const icons={tasks:'task',levels:'trophy',checkins:'pin',seats:'grid',forum:'users',loans:'swap',
    leaves:'calendar',agent:'chat',profile:'user',leaderboard:'trophy'};
  if (calendar) return '<div aria-hidden="true" class="up-art up-timeline"><b>04</b><b>05</b><b>06</b><b>07</b><i></i><i></i><i></i></div>';
  if (item.target==='competition-stats') return '<div aria-hidden="true" class="up-art up-bars"><i></i><i></i><i></i><i></i><i></i></div>';
  return `<div aria-hidden="true" class="up-art up-icon">${icon(icons[item.target] || 'history')}</div>`;
}
function updateDestination(target) {
  if (!target || !Object.hasOwn(UPDATE_TARGETS,target)) return '';
  if (target==='competition-stats' && !competitionAudience()) return '';
  const pageId=target.startsWith('competition-')?'competitions':target;
  return memberCanView(pageId)?pageId:'';
}
function updatePrimary(item) {
  const id=`data-id="${esc(item.id)}"`;
  if(!updateDestination(item.target)) return btn('查看详情','update-detail','primary',id);
  const label=item.target==='competition-calendar'?'打开赛历':'打开'+UPDATE_TARGETS[item.target];
  return btn(esc(label)+' '+icon('arrow'),'update-visit','primary',id);
}
function updateHistoryButton() {
  if(CONFIG.mode!=='api')return '';
  const n=Number(messageState().updates?.unread)||0;
  return btn('平台更新'+(n?' · '+n:''),'update-history');
}
function updateBanner(items) {
  const first=items[0], count=items.length;
  const action=count>1?btn('查看全部更新','update-history','primary'):updatePrimary(first);
  const text=count>1?items.slice(0,3).map(item=>item.title).join('、'):first.body;
  return `<section class="up-banner" aria-label="平台更新" role="region">
    ${updatePreview(first)}
    <div class="up-copy"><div class="up-kind">新功能 <time>${esc(fmt(first.publishedAt))}</time></div>
      <h2>${count>1?'有 '+count+' 项新功能上线':esc(first.title)}</h2>
      <p>${esc(text)}</p>
    </div>
    <div class="up-actions">${action}${count>1?'':recordButton('知道了','update-read',first.id)}</div>
    <button type="button" class="up-close icon-btn" data-action="update-fold" aria-label="收起并保留未读" title="收起并保留未读">${icon('close')}</button>
  </section>`;
}

// Freeze candidates at sign-in. Later publications update the bell only, so an
// active work session never acquires a new banner in the middle of a task.
let updateSession;
function resetUpdateSession() {
  updateSession=null;
}
function homeUpdateAnchor() {
  if (view!==landingView() || document.hidden || document.querySelector('dialog[open]')) return null;
  if (me()?.mustChangePassword || me()?.mustCompleteProfile) return null;
  return document.querySelector('#content .mu-home-title, #content .page-heading');
}
function paintUpdateBanner(state) {
  const anchor=homeUpdateAnchor();
  const existing=document.querySelector('.up-banner');
  const key=state.visible.map(item=>item.id).join(',');
  if(existing && existing.dataset.updates!==key) existing.remove();
  if(!key || !anchor || existing?.isConnected) return;
  anchor.insertAdjacentHTML('afterend',updateBanner(state.visible));
  anchor.nextElementSibling.dataset.updates=key;
}
function syncPlatformUpdates(summary) {
  if(CONFIG.mode!=='api' || !summary.updates || !me())return;
  if(!updateSession || updateSession.owner!==sessionGeneration) {
    updateSession={owner:sessionGeneration,visible:[],busy:false,
      candidates:summary.preferences?.quiet?[]:summary.updates.pending || []};
  }
  const state=updateSession;
  const allowed=new Set(summary.updates.unreadIds || []);
  const keep=item=>!summary.preferences?.quiet && allowed.has(item.id);
  state.visible=view===landingView()?state.visible.filter(keep):[];
  state.candidates=state.candidates.filter(keep);
  paintUpdateBanner(state);
  if(!state.candidates.length || state.busy)return;
  state.busy=true;
  requestAnimationFrame(async()=>{
    if(updateSession!==state || !homeUpdateAnchor() || !state.candidates.length){state.busy=false;return;}
    try{
      const result=await messageReadRequest('/updates/shown',{ids:state.candidates.map(t=>t.id)});
      if(state!==updateSession || state.owner!==sessionGeneration)return;
      const claimed=new Set(result.ids);
      state.visible=state.candidates.filter(item=>claimed.has(item.id));
      state.candidates=[];
      paintUpdateBanner(state);
    } catch {
      // Offline or temporarily unavailable. Leave unread notices in the inbox.
    } finally {state.busy=false;}
  });
}
function resumePlatformUpdates() {
  if(updateSession && !document.hidden && db)syncPlatformUpdates(messageState());
}
document.addEventListener('visibilitychange',resumePlatformUpdates);
document.addEventListener('close',resumePlatformUpdates,true);

function dismissUpdateBanner() {
  if(updateSession)updateSession.visible=[];
  document.querySelector('.up-banner')?.remove();
}
async function openPlatformUpdate(id,item) {
  const generation=sessionGeneration;
  if(!item)({item}=await API.request('/updates/'+encodeURIComponent(id)));
  if(generation!==sessionGeneration || !item || item.id!==id)return false;
  if(document.querySelector('#modal')?.open && !uxCloseModal())return false;
  const action=updateDestination(item.target)?updatePrimary(item):'';
  modal('平台更新',`<article class="up-detail">${updatePreview(item)}
    <div class="up-kind">${esc(updateKindLabel(item.kind))} <time>${esc(fmt(item.publishedAt,true))}</time></div>
    <h2>${esc(item.title)}</h2><p>${esc(item.body)}</p></article>`, '', null, action);
  return true;
}
async function updateHistory(n=1) {
  if(document.querySelector('#modal')?.open && !uxCloseModal())return;
  dismissUpdateBanner();
  if(memberCanView('notifications')) {
    if(!go('notifications'))return;
    filter='platform_update'; UX.notifyRead=''; page=1; notifyRefresh();
    return;
  }
  // Accounts with inbox actions but no notification page still have a history.
  const generation=sessionGeneration;
  const data=await API.request('/notifications?type=platform_update&pageSize=10&page='+n);
  if(generation!==sessionGeneration || document.querySelector('dialog[open]'))return;
  const rows=data.items.map(item=>`<button type="button" class="up-record" data-action="update-detail" data-id="${esc(item.refId)}">
    <strong>${esc(item.title)}</strong><small>${item.read?'已读':'未读'} · ${esc(fmt(item.created))}</small></button>`).join('');
  const pager=(n>1?recordButton('上一页','update-history',n-1):'')+(data.total>n*10?recordButton('下一页','update-history',n+1):'');
  modal('平台更新',rows||empty('暂无更新','功能发布后会在这里显示。'),'',null,pager);
}
async function platformUpdateAction(type,button) {
  if(type==='update-history')return updateHistory(+button.dataset.id||1);
  if(type==='update-fold') {
    dismissUpdateBanner();
    document.querySelector('[data-msg-bell]')?.focus({preventScroll:true});
    toast('已收起，可在铃铛里的「平台更新」查看');
    return;
  }
  const generation=sessionGeneration, id=button.dataset.id;
  const path='/updates/'+encodeURIComponent(id);
  button.disabled=true;
  try {
    if(type==='update-visit') {
      const {item}=await API.request(path);
      if(generation!==sessionGeneration || !button.isConnected)return;
      const dest=updateDestination(item.target);
      requirePermission(dest,'该功能暂不可用，请刷新后重试');
      if(!go(dest))return;
      if(dest==='competitions'){
        competitionSwitch(({'competition-calendar':'calendar','competition-stats':'stats'})[item.target]||'list');
      }
    } else if(type==='update-detail') {
      if(!await openPlatformUpdate(id))return;
    } else if(type!=='update-read')return;
    if(generation!==sessionGeneration)return;
    await messageReadRequest(path+(type==='update-visit'?'/visit':'/read'));
    if(generation!==sessionGeneration)return;
    dismissUpdateBanner();
    if(type==='update-read')document.querySelector('[data-msg-bell]')?.focus({preventScroll:true});
    await messageRefresh();
  } finally {button.disabled=false;}
}
