'use strict';

const REVIEW_KINDS = {
  level_submission: {label: '关卡作品', icon: 'trophy', page: 'levels', permission: 'action:level.review'},
  task: {label: '任务验收', icon: 'task', page: 'task', permission: 'action:task.review'},
  loan: {label: '设备借用', icon: 'swap', page: 'loans', permission: 'action:loan.review'},
  leave: {label: '请假申请', icon: 'calendar', page: 'leaves', permission: 'action:leave.review'},
};

const SIDEBAR_LAYOUTS = {
  member: {
    pinned: ['dashboard', 'news', 'tasks', 'levels', 'leaderboard', 'forum'],
    groups: [
      ['daily', '实验室日常', 'calendar', ['checkins', 'leaves', 'seats', 'loans']],
      ['growth', '比赛与成长', 'trophy', ['competitions', 'recruit-ranking']],
      ['more', '更多', 'grid', ['agent', 'logs']],
    ],
  },
  assess: {
    pinned: ['my-assessment', 'levels', 'recruit-ranking'],
    groups: [['daily', '实验室', 'grid', ['forum', 'seats', 'news']]],
  },
  management: {
    pinned: ['dashboard', 'review', 'news', 'forum'],
    groups: [
      ['learning', '任务与关卡', 'task', ['tasks', 'levels']],
      ['people', '成员与考核', 'users', ['members', 'groups', 'recruit-admin', 'my-assessment', 'recruit-ranking']],
      ['daily', '设备与日常', 'chip', ['assets', 'loans', 'checkins', 'leaves', 'seats']],
      ['growth', '比赛与成长', 'trophy', ['competitions', 'leaderboard']],
      ['publishing', '信息发布', 'bell', ['announcements', 'updates', 'reminders']],
      ['settings', '系统设置', 'shield', ['email', 'permissions', 'homepage', 'login-logs', 'logs']],
      ['more', '更多', 'grid', ['agent']],
    ],
  },
};

const NAVIGATION_UI = {active: '', groupOpen: true, filter: 'all', refreshing: false, returnTo: ''};

function reviewKinds(items = NAV) {
  return Object.entries(REVIEW_KINDS).filter(([, kind]) => can(kind.permission) &&
    items.some(item => item.id === kind.page && (!item.permission || can(item.permission))));
}

function syncReviewNavigation() {
  const configured = NAV.filter(item => item.id !== 'review');
  NAV = reviewKinds(configured).length
    ? [...configured, {id: 'review', label: '待审核', icon: 'check', permission: '', param: ''}]
    : configured;
}

function reviewItems() {
  const kinds = new Set(reviewKinds().map(([id]) => id));
  if (CONFIG.mode === 'mock' && !Array.isArray(db.todos)) {
    return [['loan', db.loans, '借用审批'], ['leave', db.leaves, '请假审批']].flatMap(([type, rows, label]) =>
      kinds.has(type) ? rows.filter(row => row.status === '待审批' && canReview(row, type)).map(row => ({
        id: type + ':' + row.id, refType: type, refId: row.id, title: label + ' · ' + row.id,
        applicant: member(row.memberId)?.name, due: row.due || row.start, created: row.created,
      })) : []);
  }
  return (db.todos || []).filter(item => item.review === true && kinds.has(item.refType));
}

function sidebarLayout() {
  if (me().role === 'assess' && !memberCanView('review')) return SIDEBAR_LAYOUTS.assess;
  const manages = !memberMode() || ['review', 'permissions', 'email', 'homepage', 'login-logs', 'members',
    'groups', 'announcements', 'assets'].some(memberCanView);
  return manages ? SIDEBAR_LAYOUTS.management : SIDEBAR_LAYOUTS.member;
}

function sidebarPreferences() {
  try {
    return JSON.parse(localStorage.getItem('lab.navigation:' + sessionId)) || {};
  } catch (e) {
    return {};
  }
}

function navHtml(active) {
  const layout = sidebarLayout();
  const {pinned, groups} = layout;
  const available = NAV.filter(item => !item.param && !['profile', 'notifications'].includes(item.id) &&
    (!item.permission || can(item.permission)));
  const favorites = pinned.map(id => available.find(item => item.id === id)).filter(Boolean);
  const groupedIds = new Set([...pinned, ...groups.flatMap(group => group[3])]);
  const fallback = available.filter(item => !groupedIds.has(item.id));
  const sections = groups.map(([id, title, ico, pages]) =>
    [id, title, ico, available.filter(item => pages.includes(item.id))]);
  const more = sections.find(([id]) => id === 'more');
  if (more) more[3].push(...fallback);
  else if (fallback.length) sections.push(['more', '更多', 'grid', fallback]);

  if (NAVIGATION_UI.active !== active) {
    NAVIGATION_UI.active = active;
    NAVIGATION_UI.groupOpen = true;
  }
  const prefs = sidebarPreferences();
  const summary = messageState();
  const link = item => {
    const label = item.id === 'leaderboard' && layout === SIDEBAR_LAYOUTS.member ? '积分榜' : pageTitle(item.id);
    return `<button type="button" class="sidebar-link${active === item.id ? ' active' : ''}" data-action="nav" data-view="${esc(item.id)}" ${active === item.id ? 'aria-current="page"' : ''}>${icon(item.icon)}<span>${esc(label)}</span>${messageBadge('module',item.id,summary)}</button>`;
  };
  const grouped = sections.filter(section => section[3].length).map(([id, title, ico, items]) => {
    const current = items.some(item => item.id === active);
    const open = current ? NAVIGATION_UI.groupOpen : prefs[id] === true;
    return `<div class="sidebar-section${current ? ' current' : ''}"><button type="button" class="sidebar-disclosure" data-action="navigation-group" data-group="${id}" aria-expanded="${open}" aria-controls="sidebar-${id}">${icon(ico)}<span>${title}</span>${messageBadge('group',items.map(i=>i.id).join(' '),summary)}${icon('chevron', 'sidebar-caret')}</button><div class="sidebar-section-items" id="sidebar-${id}" ${open ? '' : 'hidden'}>${items.map(link).join('')}</div></div>`;
  }).join('');
  return `${favorites.length ? `<div class="sidebar-favorites">${favorites.map(link).join('')}</div>` : ''}${grouped}`;
}

function toggleSidebarGroup(button) {
  const id = button.dataset.group;
  const next = button.getAttribute('aria-expanded') !== 'true';
  button.setAttribute('aria-expanded', String(next));
  document.getElementById('sidebar-' + id).hidden = !next;
  if (button.closest('.sidebar-section').classList.contains('current')) NAVIGATION_UI.groupOpen = next;
  try {
    const prefs = sidebarPreferences();
    prefs[id] = next;
    localStorage.setItem('lab.navigation:' + sessionId, JSON.stringify(prefs));
  } catch (e) {}
}

function reviewPage() {
  const rows = reviewItems();
  const categories = reviewKinds();
  const selected = categories.some(([id]) => id === NAVIGATION_UI.filter) ? NAVIGATION_UI.filter : 'all';
  const counts=countStatuses(rows,row=>row.refType);
  const shown = selected === 'all' ? rows : rows.filter(row => row.refType === selected);
  const filters = [['all', {label: '全部'}], ...categories].map(([id, kind]) => {
    const count = id === 'all' ? rows.length : (counts[id]||0);
    return `<button type="button" class="review-queue-filter" aria-pressed="${selected === id}" data-action="review-filter" data-kind="${id}">${kind.label}<span>${count}</span></button>`;
  }).join('');
  const refresh = btn(`${icon('refresh')} ${NAVIGATION_UI.refreshing ? '刷新中…' : '刷新'}`, 'review-refresh', '', NAVIGATION_UI.refreshing ? 'disabled' : '');
  const limit=NAVIGATION_UI.reviewLimit||30;
  const list = shown.slice(0,limit).map(row => {
    const kind = REVIEW_KINDS[row.refType];
    const title = row.refType === 'task' || row.refType === 'level_submission' ? row.title.replace(/^[^·]+ · /, '') : row.title;
    const age = Math.floor((serverNow().getTime()-Date.parse(row.created))/3600000);
    const submitted = row.created ? (age>=24?'等待 '+Math.floor(age/24)+' 天':age>=1?'等待 '+age+' 小时':'提交于 '+fmt(row.created,true)) : '';
    const actionLabel = {task:'验收任务',leave:'审批请假',loan:'审核借用',level_submission:'查看作品'}[row.refType];
    const meta = [kind.label, row.applicant, submitted].filter(Boolean).map(esc).join(' · ');
    const description = row.refType === 'task' || row.refType === 'loan' ? row.description : '';
    return `<li class="review-queue-item"><div class="review-queue-icon">${icon(kind.icon)}</div><div class="review-queue-text"><strong>${esc(title)}</strong><small>${meta}</small>${description ? `<p>${esc(description)}</p>` : ''}</div>${btn(`${actionLabel} ${icon('arrow')}`, 'review-open', 'review-queue-open', `data-id="${esc(row.id)}" aria-label="查看并审核 ${esc(title)}"`)}</li>`;
  }).join('');
  return `<div class="review-queue-page">${heading('待审核', '查看当前账号可以处理的作品、任务和申请。', refresh)}<section class="panel review-queue-panel"><div class="review-queue-filters" role="group" aria-label="按审核类型筛选">${filters}</div>${list ? `<ul class="review-queue-list">${list}${shown.length>limit?`<li class="queue-next">${btn('继续查看 · 还剩 '+(shown.length-limit)+' 项','review-more')}</li>`:''}</ul>` : empty(selected === 'all' ? '暂无待审核事项' : '这一类暂无待审核事项', '新的待审核事项会显示在这里。')}</section></div>`;
}

async function openReviewItem(id) {
  const row = reviewItems().find(item => item.id === id);
  requirePermission(row, '该记录已处理或当前账号无权审核，请刷新列表');
  if (row.refType === 'loan' || row.refType === 'leave') {
    return reviewForm(row.refType, row.refId, row);
  }
  const target = row.refType === 'task' ? 'task/' + row.refId : 'levels';
  NAVIGATION_UI.returnTo = target;
  go(target);
  if (row.refType !== 'level_submission' || view !== 'levels') return;
  const generation = sessionGeneration;
  const loaded = await openLevelProgress(row.levelId);
  if (!loaded || generation !== sessionGeneration || view !== 'levels' || NAVIGATION_UI.returnTo !== target) return;
  const record = levelProgressRows().find(item => item.levelId === row.levelId && item.memberId === row.memberId);
  requirePermission(record?.canReview && record.status === 'pending', '这份作品已处理或权限已变更');
  levelProgressRecord(row.levelId + ':' + row.memberId);
}

async function reviewQueueAction(type, button) {
  if (type === 'review-open') return openReviewItem(button.dataset.id);
  if (type === 'review-more') {
    const list=document.querySelector('.review-queue-list');
    const offset=list?.scrollTop || 0;
    NAVIGATION_UI.reviewLimit=(NAVIGATION_UI.reviewLimit||30)+30;
    render();
    const next=document.querySelector('.review-queue-list');
    if(next)next.scrollTop=offset;
    return;
  }
  if (type === 'review-filter') {
    NAVIGATION_UI.reviewLimit=30;
    const kind = button.dataset.kind;
    NAVIGATION_UI.filter = kind;
    render();
    document.querySelector('.review-queue-filter[aria-pressed="true"]')?.focus({preventScroll: true});
  }
  if (type === 'review-refresh' && !NAVIGATION_UI.refreshing) {
    const generation = sessionGeneration;
    NAVIGATION_UI.refreshing = true;
    render();
    try {
      await API.load();
    } finally {
      if (generation === sessionGeneration) {
        NAVIGATION_UI.refreshing = false;
        if (view === 'review') {
          render();
          document.querySelector('[data-action="review-refresh"]')?.focus({preventScroll: true});
        }
      }
    }
  }
}

registerRenderer('review', reviewPage);
