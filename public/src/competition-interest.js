'use strict';

// Only workspace eligibility authorizes a roster. The demo has no server snapshot.
function competitionEligibleIds() {
  if (CONFIG.mode === 'mock') return db.members.filter(m =>
    m.active && !m.removed && ['member','manager','teacher'].includes(m.role)).map(m => m.id);
  return db.competitionEligibleIds || [];
}
function competitionAudience() {
  return can('page:competitions') && competitionEligibleIds().includes(me()?.id);
}
function competitionOpening(c) {
  const dates = [Date.parse(c.start), Date.parse(c.end)];
  for (const s of c.stages || []) {
    if (s.opening && !s.tentative)
      dates.push(Date.parse(stageDateOnly(s.at) ? s.at+'T00:00:00+08:00' : s.at));
  }
  return Math.min(Infinity, ...dates.filter(Number.isFinite));
}
function competitionInterest(c, compact=false) {
  if (!competitionAudience()) return '';
  const now = +serverNow();
  const ids = c.interestIds || [];
  const mine = ids.includes(me().id);
  const closed = c.archived || now >= competitionOpening(c);
  const overdue = Date.parse(c.registrationEnd) < now && !closed;
  const avatars = ids.slice(0,3).map(id => avatar({id, name:member(id)?.name?.slice(0,1)})).join('');
  const label = mine ? '已有意向' : closed ? '已截止' : '想参赛';
  const name = esc(c.shortName || c.name);
  const pending = interestRequests.has(c.id);
  const title = mine ? '点击撤回意向' : closed ? '已停止征集意向' : '向实验室成员展示我的意向，仍需自行报名';
  return `<div class="ci-actions${compact?' ci-compact':''}" data-interest-for="${esc(c.id)}">
    <button type="button" class="ci-people" data-action="competition-people" data-id="${esc(c.id)}" aria-label="查看${name}的 ${ids.length} 位意向成员">
      ${avatars ? `<span class="ci-stack" aria-hidden="true">${avatars}</span>` : icon('users')}<span>${ids.length} 人</span>
    </button>
    <button type="button" class="ci-toggle" data-action="competition-interest" data-id="${esc(c.id)}" aria-pressed="${mine}" aria-busy="${pending}"
      title="${title}" aria-label="${name}，${mine?'已有意向，点击撤回':label}"${pending || (closed && !mine) ? ' disabled' : ''}>
      ${icon(mine?'check':closed?'clock':'plus')}${label}
    </button>${overdue?'<small class="ci-expired">报名已截止</small>':''}
  </div>`;
}
function competitionPeople(id) {
  requirePermission(competitionAudience());
  const c = competitionById(id);
  const members = (c.interestIds || []).map(member).filter(Boolean);
  modal('意向成员', `<div data-ci-roster="${esc(id)}"><h3>${esc(c.name)}</h3>
    <p class="ci-caption">${members.length} 人有参赛意向 · 点击成员查看其他意向</p>
    <div class="ci-roster">${members.map(m => `<button type="button" data-action="competition-person" data-id="${esc(m.id)}">
      ${avatar(m)}<span><strong>${esc(m.name)}${m.id===me().id?'（我）':''}</strong><small>${esc(m.group||'未分组')}</small></span>${icon('chevron')}
    </button>`).join('') || empty('暂无意向成员','点击“想参赛”让同伴找到你。')}</div></div>`,
    '', null, can('action:competition.view') ? btn('查看赛程','competition-detail','',`data-id="${esc(id)}"`) : '');
}
function competitionPerson(id) {
  requirePermission(competitionAudience() && competitionEligibleIds().includes(id));
  const m = member(id);
  requirePermission(m, '成员已不可见');
  const rows = db.competitions.filter(c => !c.archived && c.interestIds?.includes(id))
    .sort((a,b) => contestSeason(b)-contestSeason(a));
  modal('个人参赛意向', `<div data-ci-person="${esc(id)}">
    <div class="row">${avatar(m)}<h3>${esc(m.name)}</h3></div>
    <p class="ci-caption">${esc(m.group||'未分组')} · 全部赛季共 ${rows.length} 项意向</p>
    <div class="ci-roster">${rows.map(c=>`<button type="button" ${competitionDetailAttrs(c)}>
      ${icon('trophy')}<span><strong>${esc(c.name)}</strong><small>${esc(competitionTimeLabel(c))}</small></span>${icon('chevron')}
    </button>`).join('') || empty('暂无意向','尚未选择比赛。')}</div></div>`);
}

const interestRequests = new Set();
let competitionRefreshTask = null;
function competitionRepaint() {
  const dialog = document.querySelector('#modal[open]');
  const scroll = ['.ca-page','.competition-cards','.cs-grid','#content'].map(s=>[s,document.querySelector(s)?.scrollTop||0]);
  const active = document.activeElement;
  const key = active?.dataset?.action;
  const id = active?.dataset?.id;
  const row = active?.closest('[data-month]')?.dataset.month;
  if (view==='competitions') {
    render();
    for (const [sel,top] of scroll) {
      const scroller = document.querySelector(sel);
      if (scroller) scroller.scrollTop=top;
    }
  }
  const detail = dialog?.querySelector('[data-ci-detail]');
  if (detail) {
    const c = db.competitions.find(x=>x.id===detail.dataset.ciDetail);
    detail.innerHTML = c ? competitionInterest(c) : '';
  }
  if (dialog?.querySelector('[data-ci-roster],[data-ci-person]')) {
    const rosterId=dialog.querySelector('[data-ci-roster]')?.dataset.ciRoster;
    const personId=dialog.querySelector('[data-ci-person]')?.dataset.ciPerson;
    if (!competitionAudience() || (personId && !competitionEligibleIds().includes(personId))) dialog.close();
    else if (rosterId) competitionPeople(rosterId);
    else competitionPerson(personId);
  }
  if (key && !active.isConnected) {
    const target=[...(dialog||document).querySelectorAll('[data-action]')].find(el =>
      el.dataset.action===key && el.dataset.id===id && el.closest('[data-month]')?.dataset.month===row && el.getClientRects().length);
    target?.focus({preventScroll:true});
  }
}
async function competitionSetInterest(id) {
  requirePermission(competitionAudience());
  if (interestRequests.has(id)) return;
  const c=competitionById(id);
  const user=me().id, generation=sessionGeneration;
  const interested=!c.interestIds?.includes(user);
  requirePermission(!interested || (!c.archived && +serverNow()<competitionOpening(c)), '比赛已开始或归档，不能新增意向');
  const active=()=>generation===sessionGeneration && me()?.id===user;
  const before=c.interestIds || [];
  const pending=interested ? [...before,user] : before.filter(id=>id!==user);
  interestRequests.add(id);
  try {
    if (CONFIG.mode==='api') {
      c.interestIds=pending;
      for (const el of document.querySelectorAll('[data-interest-for]')) {
        if (el.dataset.interestFor===id) el.outerHTML=competitionInterest(c,el.classList.contains('ci-compact'));
      }
    }
    await API.mutate('/competitions/'+encodeURIComponent(id)+'/interest',{interested},()=>{c.interestIds=pending;});
    if (active()) toast(interested ? '已记录参赛意向，正式报名请走主办方渠道。' : '已撤回参赛意向');
  } catch(error) {
    if (active() && c.interestIds===pending) c.interestIds=before;
    throw error;
  } finally {
    if (active()) {
      interestRequests.delete(id);
      competitionRepaint();
    }
  }
}
async function refreshCompetitionPage(manual=false) {
  if (view!=='competitions' || interestRequests.size || !me() || CONFIG.mode!=='api') return;
  if (competitionRefreshTask) return competitionRefreshTask;
  const generation=sessionGeneration;
  const before=db.competitions;
  competitionRefreshTask=API.load().then(()=>{
    if (generation!==sessionGeneration || view!=='competitions' || !me() || interestRequests.size || db.competitions===before) return;
    if (!can('page:competitions')) { go(landingView()); return; }
    if (!manual && document.activeElement?.matches('input,select,textarea') && !document.querySelector('#modal[open]')) return;
    competitionRepaint();
    if (manual) toast('已更新赛程和意向');
  }).catch(e=>{ if (generation===sessionGeneration && view==='competitions') toast(e.message,true); })
    .finally(()=>{ competitionRefreshTask=null; });
  return competitionRefreshTask;
}
document.addEventListener('visibilitychange', ()=>{
  if (!document.hidden && view==='competitions') refreshCompetitionPage();
});
