'use strict';
// 成员独立详情页：概览来自工作区快照，作品在打开挑战记录时加载。
// 可视化图表为纯 CSS/SVG，不引入第三方库。

function _memberTasks(mid) {
  return (db.tasks || []).filter((t) => t.assigneeId === mid || t.creatorId === mid);
}

// 最近 6 个月任务分布：绿色=已完成，蓝色=其余状态（柱状 + 分割段）
function taskTrendBars(mid) {
  const tasks = _memberTasks(mid);
  const now = new Date();
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: `${d.getMonth() + 1}月`, total: 0, done: 0 });
  }
  const indexOf = (dt) => months.findIndex((x) => x.key === `${dt.getFullYear()}-${dt.getMonth()}`);
  for (const t of tasks) {
    const i = indexOf(new Date(t.created));
    if (i >= 0) months[i].total++;
    const doneAt = t.completedAt || (t.status === 'done' ? t.updated : null);
    if (doneAt) {
      const j = indexOf(new Date(doneAt));
      if (j >= 0) months[j].done++;
    }
  }
  const max = Math.max(1, ...months.map((m) => m.total));
  return `<div class="mini-bars">${months
    .map(
      (m) => `<div class="mb-col"><div class="mb-bar-wrap"><div class="mb-bar" style="height:${(m.total / max) * 100}%;${m.total ? '' : 'min-height:0'}" title="${m.label} · ${m.done}/${m.total} 完成"><i class="mb-done" style="height:${m.total ? (m.done / m.total) * 100 : 0}%"></i></div></div><span>${m.label}</span></div>`,
    )
    .join('')}</div><div class="chart-legend"><span><i style="background:var(--green)"></i>已完成</span><span><i style="background:var(--blue-600)"></i>其余</span></div>`;
}

// 近 30 天打卡热力格：1 次浅、2 次中、3+ 次深
let _trendCache = {};
const _memberChallengeCache = {};
const MEMBER_CHALLENGE_STATUS = {pending:'待审核', rejected:'待补做', passed:'已通过', done:'已通过'};

function _mockTrend(mid) {
  const total = member(mid)?.points || 0;
  const days = [];
  const now = new Date();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    days.push({ day: d.toISOString().slice(0, 10), points: i === 29 ? total : 0 });
  }
  return { total, days };
}

function ensureTrend(mid) {
  if (_trendCache[mid]) return;
  return uxResource('member-trend:' + mid, async () => {
    try {
      return CONFIG.mode === 'api' ? await API.request(`/points/trend/${encodeURIComponent(mid)}`) : _mockTrend(mid);
    } catch (e) {
      return {total:member(mid)?.points || 0, days:[], error:e.message};
    }
  }, data => { _trendCache[mid] = data; });
}

function trendBars(mid) {
  const t = _trendCache[mid];
  if(t?.error)return `<div class="state-error" role="alert">${esc(t.error)}${btn('重试','ux-trend-retry','',`data-id="${esc(mid)}"`)}</div>`;
  if (!t || !t.days || !t.days.length) return '';
  // 30 天全 0 时给可读的空态，而不是一排 2px 高的点划线
  const sum = t.days.reduce((s, d) => s + (d.points || 0), 0);
  if (!sum) return `<div class="empty small">${icon('clock')}近 30 天暂无积分变动</div>`;
  const max = Math.max(1, ...t.days.map((d) => d.points));
  return `<div class="mini-bars trend-bars">${t.days
    .map(
      (d) =>
        `<div class="mb-col" style="min-width:5px" title="${d.day} · ${d.points} 分"><div class="mb-bar-wrap"><div class="mb-bar" style="height:${(d.points / max) * 100}%;${d.points ? 'min-height:2px' : ''}"></div></div></div>`,
    )
    .join('')}</div>`;
}

// 近 30 天打卡热力：周一列对齐 + 月份刻度（周列布局，1 次浅、2 次中、3+ 次深）
function checkinHeat(mid) {
  const counts = new Map();
  for (const c of db.checkins || []) {
    if (c.memberId !== mid) continue;
    const k = new Date(c.created).toDateString();
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const winStart = new Date(today);
  winStart.setDate(winStart.getDate() - 29); // 30 天窗口起点，之前的日期隐藏（不是灰格）
  const start = new Date(today);
  start.setDate(start.getDate() - 29);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // 起点对齐到所在周的周一
  const weeks = [];
  const marks = [];
  for (let ws = new Date(start); ws <= today; ws.setDate(ws.getDate() + 7)) {
    const cells = [];
    let mark = '';
    for (let i = 0; i < 7; i++) {
      const d = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + i);
      if (d > today || d < winStart) {
        cells.push('<span class="heat-cell off"></span>');
        continue;
      }
      if (d.getDate() === 1) mark = `${d.getMonth() + 1}月`;
      const n = counts.get(d.toDateString()) || 0;
      cells.push(
        `<span class="heat-cell${n ? ' on' + (n > 2 ? 3 : n) : ''}" title="${d.getMonth() + 1}/${d.getDate()} · 打卡 ${n} 次">${n || ''}</span>`,
      );
    }
    weeks.push(`<div class="heat-week">${cells.join('')}</div>`);
    marks.push(mark);
  }
  const labels = marks.map((mk, i) => (mk ? `<b style="grid-column:${i + 2};grid-row:1">${mk}</b>` : '')).join('');
  const wd = ['一', '', '三', '', '五', '', ''].map((t) => `<span>${t}</span>`).join('');
  // 周列定宽 22px，月份刻度与热力格共用同一套列模板，保证上下严格对齐
  return `<div class="heatmap-wrap"><div class="heat-months" style="grid-template-columns:20px repeat(${weeks.length},22px)"><span></span>${labels}</div><div class="heat-grid" style="grid-template-columns:20px repeat(${weeks.length},22px)"><div class="heat-wd">${wd}</div><div class="heatmap" style="grid-template-columns:repeat(${weeks.length},22px)">${weeks.join('')}</div></div></div>`;
}

function memberDetailLayout(mid, head, stats, tabs, side, tabId = 'member-detail') {
  // 详情资料异步到达前保留请求的公开分区，避免覆盖原有返回位置。
  if (typeof requestAnimationFrame === 'function' && DIRECTORY.postOwner === mid && UI_TAB_STATE[tabId] === 'posts' && tabs.some(([key]) => key === 'posts')) {
    requestAnimationFrame(() => {
      const layout = document.querySelector('.member-detail-layout');
      if (layout?.dataset.member !== mid || UI_TAB_STATE[tabId] !== 'posts') return;
      const scroll = layout.scrollHeight > layout.clientHeight ? layout : document.querySelector('#content');
      if (scroll) scroll.scrollTop = DIRECTORY.postOffset || 0;
      DIRECTORY.postOwner = '';
    });
  }
  return `<div class="member-detail-layout" data-member="${esc(mid)}">${head}${stats}<div class="member-detail-columns"><div>${uiTab(tabId, tabs)}</div><aside class="people-profile">${side}</aside></div></div>`;
}

function canViewFullMemberDetail(mid) {
  return me()?.id === mid || (can('page:member.detail') &&
    (['teacher', 'manager'].includes(me()?.role) || can('page:members')));
}

function memberDetailPage(mid) {
  const m = member(mid);
  if (!m) return `${empty('成员不存在', '该成员可能已被删除。')}<div class="controls-wrap">${memberDirectoryAllowed() ? directoryDetailBack() : btn('返回成员列表', 'nav', '', 'data-view="members"')}</div>`;
  const fromDirectory = memberHomeAction(mid, '') === 'directory-open-profile';
  if (!canViewFullMemberDetail(mid)) {
    if (fromDirectory) return directoryMemberDetail(mid);
    return `${empty('没有权限查看', '仅管理角色或本人可查看成员详情。')}<div class="controls-wrap">${btn('返回成员列表', 'nav', '', 'data-view="members"')}</div>`;
  }
  const self = me().id === mid;
  const directoryProfile = fromDirectory ? directoryMemberData(mid) : null;
  const canEdit = editableMember(m);
  const canManage = can('action:manage.override');
  const groups = db.groups || [];
  const g = groups.find((x) => (x.members || []).includes(mid));
  const tasks = _memberTasks(mid);
  const done = tasks.filter((t) => t.status === 'done').length;
  const loans = (db.loans || []).filter((l) => l.memberId === mid);
  const checkins = (db.checkins || []).filter((c) => c.memberId === mid);

  // 成长档案（头衔/标章/技能线/近期通过记录）：本人直接用快照，他人走接口缓存
  const mdata = _memberProfileCached(mid);
  const growth = mdata && directoryProfile?.rankProgress && directoryProfile.exp >= mdata.exp
    ? {...mdata, exp: directoryProfile.exp, rankProgress: directoryProfile.rankProgress} : mdata;
  const actions = [
    fromDirectory && (!memberCanView('members') || DIRECTORY.entry === mid)
      ? directoryDetailBack() : btn('返回成员列表', 'nav', '', 'data-view="members"'),
    ...(directoryProfile ? [directoryDetailAction(directoryProfile)] : []),
    ...(canEdit ? [btn('编辑成员', 'member-edit', '', `data-id="${m.id}"`)] : []),
    ...(canManageMember(m, 'active') ? [btn(m.active ? '停用成员' : '启用成员', 'member-toggle', m.active ? 'danger' : '', `data-id="${m.id}"`)] : []),
    ...(canManage && !self ? [btn('角色与权限', 'member-override', '', `data-id="${m.id}"`)] : []),
    ...(canManageMember(m, 'reset_password') ? [btn('重置密码', 'member-reset-password', 'danger', `data-id="${m.id}"`)] : []),
  ];
  const joined = m.joined ? ' · 加入 ' + fmt(m.joined) : '';
  const head = heading(esc(m.name), `${esc(roleLabel(m))} · ${esc(g?.name || m.group || '未分组')}${esc(joined)}`, actions.join(''), '成员详情');
  const stats = `<div class="stats">${statsCard('参与任务', tasks.length, '件', 'task', '', `<span>${done} 件已完成</span><span>·</span><span>${tasks.length - done} 件推进中</span>`)}${statsCard('完成任务', done, '件', 'check', 'green', `<span>${Math.round(percentage(done, tasks.length || 1))}% 完成率</span>`)}${statsCard('借用记录', loans.length, '笔', 'swap', 'blue', `<span>${loans.filter((l) => ['使用中', '待确认归还'].includes(l.status)).length} 笔进行中</span>`)}${statsCard('累计打卡', checkins.length, '次', 'pin', 'purple', `<span>${new Set(checkins.map((c) => new Date(c.created).toDateString())).size} 天到场</span>`)}</div>`;
  // 积分口径统一：右上角同时给「累计」与「近 30 天」两个数（接口 total 本来就有，之前只展示了累计还标成 30 天）
  const trend = _trendCache[mid];
  const trendSum = trend && Array.isArray(trend.days) ? trend.days.reduce((s, d) => s + (d.points || 0), 0) : null;
  const pointsTotal = trend && trend.total != null ? trend.total : m.points || 0;
  const pointsMeta = trendSum == null ? `累计 ${pointsTotal} 分` : `累计 ${pointsTotal} 分 · 近 30 天 ${trendSum > 0 ? '+' : ''}${trendSum}`;
  const charts = () => `<div class="chart-duo"><section class="panel"><div class="panel-head"><div><h2>任务趋势</h2><p>最近 6 个月任务分布</p></div><span class="small muted">${done}/${tasks.length} 完成</span></div><div class="chart-body">${tasks.length ? taskTrendBars(mid) : `<div class="empty small">${icon('task')}暂无任务记录</div>`}</div></section><section class="panel"><div class="panel-head"><div><h2>积分</h2></div><span class="small muted" style="white-space:nowrap">${pointsMeta}</span></div><div class="chart-body">${_trendCache[mid] ? trendBars(mid) : (ensureTrend(mid), `<span class="muted small">${icon('clock')} 加载中…</span>`)}</div></section></div><section class="panel"><div class="panel-head"><div><h2>到场热力</h2><p>近 30 天实验室打卡</p></div><span class="small muted">${checkins.filter((c) => { const d = new Date(c.created); const n = new Date(); return n - d < 30 * 86400000; }).length} 次</span></div><div class="chart-body">${checkinHeat(mid)}</div></section>`;
  const side = `<details class="panel profile-panel" ${narrowDirectory.matches ? '' : 'open'}><summary class="row member-profile-head">${avatar(m)}<h2>基本资料</h2>${directoryProfile ? directoryRankTitle(directoryProfile) : ''}${badge(m.active === false ? '已停用' : memberStatus(m))}</summary>${details([
    ['学号 / 工号', m.number],
    ['登录账号', self || can('page:members') ? m.username : '—'],
    ['所属小组', g ? `${g.name}（${g.memberCount}/${g.capacity} 人）` : m.group || '未分组'],
    ['研究方向', m.direction || '—'],
    ['联系方式', self || can('page:members') ? m.contact || '—' : '—'],
    ['邮箱', m.email || '—'],
    ['状态备注', m.note || self || can('page:members') ? m.note || '—' : '—'],
    ['最近更新', m.updated ? fmt(m.updated, true) : '—'],
  ])}${directoryProfile ? directoryDetailIntro(directoryProfile) : ''}</details>`;
  const tasksPanel = () => `<section class="panel"><div class="panel-head"><div><h2>任务</h2><p>负责与创建的任务</p></div><button class="text-btn" data-action="nav" data-view="tasks">任务看板 ${icon('arrow')}</button></div><div class="member-task-list">${tasks.length ? tasks.slice().sort(compareMemberTasks).map(memberTaskMiniRow).join('') : `<div class="empty small">${icon('task')}暂无任务</div>`}</div></section>`;
  const loansPanel = () => memberLoansPanel(loans, m);
  const logsPanel = () => memberActivityPanel(visibleLogs().filter(l => l.memberId === mid), m);
  const achievementsPanel = () => `<section class="panel"><div class="panel-head"><div><h2>成长档案</h2><p>水平 · 荣誉标章 · 技能线 · 通过记录</p></div></div><div class="chart-body">${growth ? memberGrowthPanel(growth) : `<div class="empty small">${icon('trophy')}读取成长档案中…</div>`}</div></section>`;
  _ensureMemberProfile(mid);
  return memberDetailLayout(mid, head, stats, [
    ['overview', '数据概览', () => memberChallengeSummary(mdata?.error ? null : mdata, mid) + charts()],
    ['challenges', '关卡挑战', () => memberChallengePanel(mid)],
    ['achievements', '成长', achievementsPanel],
    ['tasks', '任务', tasksPanel],
    ['loans', '借用', loansPanel],
    ['logs', '操作记录', logsPanel],
    ...(directoryProfile ? [
      ['showcase', '展示作品', () => directoryDetailWorks(directoryProfile)],
      ['posts', '社区帖子', () => directoryDetailPosts(directoryProfile)],
    ] : []),
  ], side);
}

function memberChallengeSummary(data, mid, note = '') {
  return `<section class="panel member-challenge-summary">
    <div class="panel-head"><h2>关卡挑战</h2>${mid ? btn('查看作品完成情况', 'member-challenge-records', 'small', `data-id="${esc(mid)}"`) : ''}</div>
    <div class="member-challenge-metrics">
      <div><strong>${data?.passCount ?? '—'}</strong><span>已通关（关）</span></div>
      <div><strong>${data?.scoreTotal ?? '—'}</strong><span>关卡总得分（分）</span></div>
      ${data?.pendingCount != null ? `<div><strong>${data.pendingCount}</strong><span>待审核</span></div><div><strong>${data.rejectedCount}</strong><span>待补做</span></div>` : ''}
    </div>${note}
  </section>`;
}

function memberChallengePanel(mid) {
  const key = 'member-challenges:' + mid;
  const data = _memberChallengeCache[mid];
  if (!data) {
    uxResource(key, () => CONFIG.mode === 'api'
      ? API.request('/levels/member/' + encodeURIComponent(mid) + '/records')
      : {items:[], passCount:0, scoreTotal:0, pendingCount:0, rejectedCount:0},
    result => { _memberChallengeCache[mid] = result; });
    return uxResourceError(key) || '<div class="panel state-loading" role="status">正在读取关卡挑战记录…</div>';
  }
  if (!data.items.length) {
    const hint = mid === me().id ? '提交关卡作品后，这里会显示审核状态和得分。' : '该成员提交作品后，可在这里跟进审核状态和得分。';
    const link = mid === me().id && can('page:levels') ? btn('查看关卡', 'nav', 'small', 'data-view="levels"') : '';
    return memberChallengeSummary(data, null, `<div class="people-empty"><span>${hint}</span>${link}${btn('刷新', 'member-challenge-refresh', 'small', `data-id="${esc(mid)}"`)}</div>`);
  }
  const rows = data.items.map(record => {
    const passed = ['passed', 'done'].includes(record.status);
    return `<article class="member-challenge-row">
      <div><h3>${esc(record.levelTitle)}</h3><p>${esc(record.chain)} · 提交于 ${fmt(record.submittedAt, true)}</p></div>
      <span class="member-challenge-status status-${esc(record.status)}">${MEMBER_CHALLENGE_STATUS[record.status] || '已提交'}${passed ? ` · ${record.score} / ${record.scoreLimit} 分` : ''}</span>
      ${btn('查看作品', 'member-challenge-work', 'small', `data-id="${esc(record.id)}" data-mid="${esc(mid)}"`)}
    </article>`;
  }).join('');
  return memberChallengeSummary(data) + `<section class="panel member-challenge-list">
    <div class="panel-head"><div><h2>作品完成情况</h2><p>共 ${data.items.length} 条可查看记录</p></div>${btn('刷新', 'member-challenge-refresh', 'small', `data-id="${esc(mid)}"`)}</div>
    ${rows || empty('暂无可查看的关卡作品', '提交或审核作品后，可在这里查看对应记录。')}
  </section>`;
}

function memberChallengeWork(mid, id) {
  const record = _memberChallengeCache[mid]?.items.find(row => row.id === id);
  if (!record) return;
  const passed = ['passed', 'done'].includes(record.status);
  modal(esc(record.levelTitle), `<div class="member-challenge-work">
    ${details([['技能线', record.chain], ['状态', MEMBER_CHALLENGE_STATUS[record.status]],
      ['得分', passed ? `${record.score} / ${record.scoreLimit} 分` : '—'],
      ['提交时间', fmt(record.submittedAt, true)], ['审核时间', record.reviewedAt ? fmt(record.reviewedAt, true) : '—']])}
    ${record.note ? `<section><h3>作品说明</h3><p>${esc(record.note)}</p></section>` : ''}
    ${record.media?.length ? `<section><h3>作品附件</h3>${_fileRow(record.media)}</section>` : ''}
    ${record.opinion ? `<section><h3>审核意见</h3><p>${esc(record.opinion)}</p></section>` : ''}
  </div>`);
}

// 成员成长档案缓存与异步加载（本人走快照，他人走 /levels/member/<mid>/profile）
const _achCache = {};
function _memberProfileCached(mid) {
  if (mid === me().id && db.myProfile) return db.myProfile;
  return _achCache[mid] || null;
}
function _ensureMemberProfile(mid) {
  if (!window.memberProfile || _memberProfileCached(mid)) return;
  return uxResource('member-growth:' + mid, () => memberProfile(mid), data => {
    _achCache[mid] = data;
  });
}

function compareMemberTasks(a, b) {
  const priority = task => task.status === 'done' ? 3 : task.status === 'submitted' ? 2 : task.status === 'doing' && task.reviewOpinion ? 0 : 1;
  const due = task => Date.parse(task.due) || Number.MAX_SAFE_INTEGER;
  return priority(a) - priority(b) || due(a) - due(b) || Date.parse(b.updated) - Date.parse(a.updated);
}

function memberTaskMiniRow(t) {
  const info = [t.groupName, t.due && '截止 ' + fmt(t.due), t.id].filter(Boolean).join(' · ');
  return `<button type="button" class="people-task" data-action="task-detail" data-id="${esc(t.id)}">
    <span>${stack(t.title, info)}</span>${badge(t.status === 'doing' && t.reviewOpinion ? '待补交' : taskStatusLabel(t.status))}${t.score ? `<span class="score-chip">${esc(t.score)}/5</span>` : ''}${icon('arrow')}
  </button>`;
}

function memberLoansPanel(loans, m) {
  const active = new Set(['待审批','待发放','使用中','待确认归还','逾期']);
  const current = loans.filter(l => active.has(l.status));
  const history = loans.filter(l => !active.has(l.status));
  const row = l => `<article class="people-loan">
    <div><strong>${(l.assetIds || []).map(id => esc(asset(id)?.name || id)).join('、') || '—'}</strong>
      <small>${l.due ? '预计归还 ' + fmt(l.due, true) : '未设归还日'} · ${fmt(l.issued || l.created)} 借用</small></div>
    ${badge(l.status)}${recordButton('详情','loan-detail',l.id)}
  </article>`;
  return `<section class="panel"><div class="panel-head"><h2>借用记录 · ${loans.length}</h2>
    ${can('page:loans') ? btn('查看借用页', 'member-loans', 'small', `data-id="${esc(m.id)}"`) : ''}</div>
    ${current.map(row).join('') || '<p class="people-empty">暂无进行中的借用</p>'}
    ${history.length ? `<details class="people-history"><summary>历史借还（${history.length}）</summary>${history.map(row).join('')}</details>` : ''}
  </section>`;
}

function memberActivityPanel(logs, member) {
  const days = new Map();
  for (const log of logs.slice(0, 50)) {
    const day = fmt(log.at);
    if (!days.has(day)) days.set(day, []);
    const groups = days.get(day);
    const summary = [log.actor !== member.name ? log.actor : '', log.text].filter(Boolean).join(' · ');
    const last = groups.at(-1);
    if (last?.summary === summary) last.times.push(log.at);
    else groups.push({summary, times:[log.at]});
  }
  const items = Array.from(days, ([day, groups]) => `<h3>${day}</h3>${groups.map(g => {
    const first = `<strong>${esc(g.summary)}</strong><time>${fmt(g.times[0], true)}</time>`;
    return g.times.length === 1 ? `<div>${first}</div>` : `<details><summary>${first} · ${g.times.length} 次</summary>${g.times.slice(1).map(at => `<time>${fmt(at, true)}</time>`).join('')}</details>`;
  }).join('')}`).join('');
  return `<section class="panel"><div class="panel-head"><h2>近期操作</h2></div><div class="people-log">${items || '暂无操作记录'}</div></section>`;
}

function memberGrowthPanel(data) {
  if (data.error) return achievementsHTML(data);
  const badges = data.badges || [];
  const earned = badges.filter(b => b.earned);
  const remaining = b => (b.progress?.total || 0) - (b.progress?.chain || 0);
  const started = badges.filter(b => !b.earned && b.progress?.chain > 0).sort((a,b) => remaining(a)-remaining(b));
  const locked = badges.filter(b => !b.earned && !started.includes(b));
  const next = started[0];
  const summary = `<p class="people-milestone">已通过 ${data.passCount || 0} 关 · 累计 ${data.scoreTotal || 0} 分 · 首次通过 ${data.firstPassCount || 0} 关</p>`;
  return `<div class="ach-grid">${levelRankCard(data, summary)}
    <section class="panel ach-panel"><div class="panel-head"><h2>荣誉标章 · ${earned.length} / ${badges.length}</h2></div>
      <div class="ach-body">
        ${next ? `<p class="people-milestone">再通过 ${remaining(next)} 关可点亮「${esc(next.title)}」</p>` : ''}
        ${_badgeWall(earned)}
        ${started.length ? `<details class="people-history" open><summary>进行中 · ${started.length}</summary>${_badgeWall(started)}</details>` : ''}
        ${locked.length ? `<details class="people-history"><summary>其他未解锁标章 · ${locked.length}</summary>${_badgeWall(locked)}</details>` : ''}
      </div></section>
    <section class="panel ach-panel"><div class="panel-head"><h2>技能线进度</h2></div><div class="ach-body">${_skillsRows(data)}</div></section>
    <section class="panel ach-panel"><div class="panel-head"><h2>近期通过记录</h2></div><div class="ach-body">${_recentList(data.recent)}</div></section></div>`;
}

window.MEMBER_ACTIONS = {
  'member-loans': id => {
    if (!can('page:loans') || !canViewFullMemberDetail(id)) return;
    go('loans');
    if (view !== 'loans') return;
    search = member(id)?.name || '';
    filter = '';
    page = 1;
    render();
  },
  'member-detail': (id) => { UI_TAB_STATE['member-detail'] = view === 'forum' && DIRECTORY.postOwner === id ? 'posts' : 'overview'; go('member/' + id); },
  'member-challenge-records': (id) => {
    if (view === 'member' && routeParam === id) {
      const tab = document.querySelector('[data-tabs="member-detail"][data-id="challenges"]');
      if (tab) { switchUiTab(tab); tab.focus(); }
    } else {
      UI_TAB_STATE['member-detail'] = 'challenges';
      go('member/' + id);
    }
  },
  'member-challenge-work': (id, button) => memberChallengeWork(button.dataset.mid, id),
  'member-challenge-refresh': mid => { delete _memberChallengeCache[mid]; render(); },
};
window.memberDetailPage = memberDetailPage;
