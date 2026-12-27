'use strict';
// workspace.nav 决定各业务页面的访问；待审核入口由已授权的业务页面组合。
function routeItem(id) {
  // 全部菜单关闭时仍保留系统管理员恢复导航的入口。
  return NAV.find(item => item.id === id) ||
    (id === 'permissions' && can('*') ? {id, label:'权限管理', permission:'page:permissions'} : null);
}
const pageTitle = (v) => v === 'no-access' ? '暂无可用页面' : memberLabel(v,routeItem(v)?.label || v);
function go(next, fromHistory = false) {
  next = canonicalMemberDetail(next);
  if(typeof forumBeforeLeave==='function'&&!forumBeforeLeave(next))return;
  if(!uxConfirmPageLeave())return;
  if (document.querySelector('#modal')?.open && !uxCloseModal()) return;
  uxSaveView();
  const [base, param] = String(next).split('/');
  const item = routeItem(base);
  if (!item) return;
  if (item.param) {
    // 参数子页：如 #member/m3（param 为前缀，渲染器必须已注册）
    if (!param || !param.startsWith(item.param) || !Object.hasOwn(PAGE_RENDERERS, base)) return;
    if (item.permission && !can(item.permission)) return;
    view = base;
    routeParam = param;
  } else {
    if (item.permission && !can(item.permission)) return;
    view = base;
    routeParam = base === 'forum' && (['saved','needs','need-digests'].includes(param) || param?.startsWith('F-')) ? param : '';
  }
  const hash = '#' + base + (routeParam ? '/' + routeParam : '');
  if (typeof location === 'undefined' || location.hash !== hash) {
    if (!fromHistory && typeof history.pushState === 'function' && !recruitAccess.registering()) {
      history.pushState(null, '', hash);
    } else history.replaceState(null, '', hash);
  }
  if (view !== 'member') DIRECTORY.entry = '';
  if (NAVIGATION_UI.returnTo !== next) NAVIGATION_UI.returnTo = '';
  if (document.querySelector('.sidebar.open')) setMobileMenu(false);
  uxRestoreView(view);
  if (view === 'forum' && routeParam.startsWith('F-')) forumOpen(routeParam);
  else {
    if (view==='forum' && ['needs','need-digests'].includes(routeParam)) {
      FORUM.mode='feed';FORUM.editor=null;FORUM.request++;FORUM.pending=false;FORUM.detailPending=false;FORUM.error='';
    }
    render();
  }
  if (view==='competitions') refreshCompetitionPage();
  const content = document.querySelector('#content');
  if (content) content.scrollTop = 0;
  window.scrollTo(0, 0);
  // 键盘可达性：切页后焦点落到页面标题，屏幕阅读器/键盘用户不再"切页后不知道自己在哪"
  const h = document.querySelector('.page-heading h1');
  if (h) {
    h.setAttribute('tabindex', '-1');
    h.focus({ preventScroll: true });
  }
  return true;
}
// 抽成独立片段：shell() 组装全量，render() 增量路径原位替换，两处共用同一模板避免双写漂移
function crumbHtml() {
  // 详情子页（params）→ 父菜单高亮；同时作为顶栏返回目标
  const subNav = { member: 'members', task: 'tasks' };
  const parent = subNav[view];
  const backTo = NAVIGATION_UI.returnTo && memberCanView('review') ? 'review' : parent && memberCanView(parent) ? parent : '';
  return backTo
    ? `<button class="back-link" data-action="nav" data-view="${backTo}" aria-label="返回${esc(pageTitle(backTo) || '上级')}">${icon('arrow', 'back-arrow')} ${esc(pageTitle(backTo) || '返回')}</button><span class="home-label">/</span><span>${esc(pageTitle(view))}</span>`
    : `<span class="home-label">实验室管理</span><span class="home-label">/</span><span>${esc(pageTitle(view))}</span>`;
}
function topActionsHtml(u) {
  return `<button type="button" class="global-search-trigger" data-action="global-search-open" aria-label="全局搜索" aria-keyshortcuts="Control+K Meta+K" title="全局搜索 · Ctrl 或 ⌘ + K">${icon('search')}<span>搜索</span><kbd>Ctrl K</kbd></button>${memberDirectoryTrigger()}<button type="button" class="mu-help-button" data-action="memberux-help" aria-label="查看当前页面使用帮助">${icon('chat')}<span>使用帮助</span></button>${messageBellButton()}<span class="divider"></span><button class="row" data-action="nav" data-view="profile" style="gap:10px" aria-label="打开个人中心">${avatar(u)}<span class="profile-name">${esc(u.name)}<small>${roleLabel(u)}</small></span>${icon('down')}</button><button class="icon-btn" data-action="logout" aria-label="退出登录" title="退出登录">${icon('logout')}</button>`;
}
function shell() {
  const u = me();
  // 详情子页（params）→ 父菜单高亮；同时作为顶栏返回目标
  const subNav = { member: 'members', task: 'tasks' };
  const activeNav = subNav[view] || view;
  return `<div class="overlay" data-action="close-menu"></div><aside class="sidebar" id="main-sidebar"><div class="brand"><div class="brandmark">${labMark()}</div><div><strong>具身智能 <span style="font-weight:400">实验室</span></strong><small>管理平台</small></div></div><div class="nav-label">WORKSPACE · 工作空间</div><nav class="nav" aria-label="主导航">${navHtml(activeNav)}</nav><div class="sidebar-bottom"><div class="sidebar-footer"><span>具身智能实验室 © 2026</span><span>v1.0</span></div></div></div></aside><main class="main"><header class="topbar"><div class="row"><button class="icon-btn mobile-menu" data-action="menu" aria-label="打开导航" aria-controls="main-sidebar" aria-expanded="false">${icon('menu')}</button><div class="breadcrumb">${crumbHtml()}</div></div><div class="top-actions">${topActionsHtml(u)}</div></header><div class="content" id="content">${renderView()}</div></main>`;
}
function dashboard() {
  if(memberMode())return memberHome();
  const people = db.members.filter((m) => m.active),
    assets = countStatuses(db.assets, assetStatus),
    members = countStatuses(people, memberStatus);
  const available = assets['空闲'] || 0,
    using = assets['使用中'] || 0,
    repair = assets['维修中'] || 0,
    retired = assets['已报废'] || 0,
    total = db.assets.length;
  const free = members['空闲'] || 0,
    busy = members['忙碌'] || 0,
    leave = members['请假'] || 0,
    offline = members['离线'] || 0,
    late = db.loans.filter(overdue).length;
  const usage = Math.round(percentage(using, total - retired)),
    todos = todoItems();
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
  const dashCount = vh < 760 ? 3 : vh < 1000 ? 4 : 5; // 工作台单列/表格显示条数
  const today = serverNow().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  const active = [];
  for (const l of db.loans) {
    if (!isActiveLoan(l)) continue;
    for (const id of l.assetIds) {
      if (asset(id)) active.push({l,id});
      if (active.length===dashCount) break;
    }
    if (active.length===dashCount) break;
  }
  const statsRow = `<div class="stats">${statsCard('实验室成员', people.length, '人', 'users', '', `<span class="mini-tag">${free} 人空闲</span><span>${busy} 忙碌 · ${leave} 请假 · ${offline} 离线</span>`, 'members')}${statsCard('硬件模块', total, '件', 'chip', 'purple', `<span>${new Set(db.assets.map((a) => a.category)).size} 个分类</span><span>·</span><span>${new Set(db.assets.map((a) => a.model)).size} 种型号</span>`, 'assets')}${statsCard('可用模块', available, '件', 'box', 'green', `<span class="mini-tag">随时可借用</span><span>${using} 件使用中</span>`, 'assets')}${statsCard('待处理事项', canApprove() ? pendingCount() : db.loans.filter((l) => l.memberId === me().id && l.status === '待审批').length, '项', 'clock', 'orange', `<span style="color:${late ? '#cf8a43' : '#8992a4'}">${late} 笔借用已逾期</span><span>·</span><span>${repair} 件维修中</span>`, 'loans')}</div>`;
  const memberPanel = `<section class="panel"><div class="panel-head"><h2>成员状态 <span>${people.length} 位成员</span></h2><div class="legend"><span><i style="background:var(--green)"></i>空闲</span><span><i style="background:var(--blue-600)"></i>忙碌</span><span><i style="background:var(--orange)"></i>请假</span></div></div><div class="member-grid">${people.slice(0, dashCount).map(memberCard).join('')}</div><div class="panel-foot"><span><span class="dot" style="width:4px;height:4px"></span> &nbsp;状态根据当前记录计算</span><button class="text-btn" data-action="nav" data-view="members">查看全部成员 ${icon('arrow')}</button></div></section>`;
  const loanPanel = `<section class="panel"><div class="panel-head"><div><h2>正在使用的模块</h2><p>追踪设备去向，让每一件硬件都有记录</p></div><button class="text-btn" data-action="nav" data-view="loans">全部记录 ${icon('chevron')}</button></div><div class="table-wrap"><table><thead><tr><th>模块 / 型号</th><th>使用者</th><th>预计归还</th><th>状态</th></tr></thead><tbody>${active
    .map(({l,id}) => {
        const a = asset(id);
        return `<tr><td><button class="row" style="text-align:left;padding:0" data-action="asset-detail" data-id="${a.id}">${assetIcon(a)}<span><strong>${esc(a.name)}</strong><small class="mono">${esc(a.id)}</small></span></button></td><td>${esc(member(l.memberId)?.name)}</td><td style="color:${overdue(l) ? 'var(--red-400)' : 'inherit'}">${fmt(l.due)}</td><td>${badge(overdue(l) ? '逾期' : l.status)}</td></tr>`;
      })
    .join('')}</tbody></table>${!active.length ? empty('暂无借出模块', '当前所有可用设备均已归还。') : ''}</div></section>`;
  const usagePanel = () => `<section class="panel"><div class="panel-head"><h2>模块使用概况</h2><span class="small muted">共 ${total} 件</span></div><div class="utilization"><div class="donut" style="background:conic-gradient(var(--blue-600) 0 ${percentage(using, total)}%,var(--green) ${percentage(using, total)}% ${percentage(using + available, total)}%,var(--orange) ${percentage(using + available, total)}% ${percentage(using + available + repair, total)}%,#e2e2e0 0)"><div class="donut-label"><strong>${usage}<span style="display:inline;font-size:17px;color:#33363c">%</span></strong><span>在册资产使用率</span></div></div><div class="chart-legend">${[
    ['使用中', using, 'var(--blue-600)'],
    ['空闲', available, 'var(--green)'],
    ['维修中', repair, 'var(--orange)'],
    ['已报废', retired, '#e2e2e0'],
  ]
    .map(([s, n, c]) => `<div><i style="background:${c}"></i>${s}<b>${n}</b></div>`)
    .join('')}</div></div><div class="usage-bottom"><span>设备可借用率（含全部资产）</span><strong>${Math.round(percentage(available, total))}% 可借用 ${icon('check')}</strong></div></section>`;
  const legacyTodoPanel = () => `<section class="panel"><div class="panel-head"><h2>${canApprove() ? '待办提醒' : '我的提醒'} <span>${todos.length}</span></h2><button class="text-btn" data-action="nav" data-view="notifications">查看全部</button></div><div class="todo-list">${
    todos
      .slice(0, 4)
      .map(
        (t) =>
          `<div class="todo"><span class="todo-icon ${t.orange ? 'orange' : ''}">${icon(t.icon)}</span><div>${stack(t.title, t.description)}</div><button class="arrow" data-action="nav" data-view="${t.view}" aria-label="查看${esc(t.title)}">${icon('chevron')}</button></div>`,
      )
      .join('') || empty('暂无待办', '可以专注于你的实验了。')
  }</div></section>`;
  const activityPanel = () => `<section class="panel"><div class="panel-head"><h2>最近动态</h2><span class="small muted">实验室足迹</span></div><div class="activity">${
    visibleLogs()
      .slice(0, 4)
      .map((l) => `<div class="activity-item">${esc(l.actor)} · ${esc(l.text)}<small>${fmt(l.at, true)}</small></div>`)
      .join('') || '<span class="small muted">暂无动态</span>'
  }</div></section>`;
  const hi = greetingText();
  return `<div class="page-fit">${heading(`${hi}，${esc(me().name)}`, `今天是 ${today}，一起让实验室高效运转。`, announcementLink() + (can('action:leave.create') ? btn(`${icon('calendar')} 申请请假`, 'leave-new') : '') + (can('action:loan.create') ? btn(`${icon('plus')} 借用模块`, 'loan-new', 'primary') : ''), 'LAB OVERVIEW / 实验室概览')}${statsRow}<div class="grid-main grid-fill"><div>${memberPanel}${loanPanel}</div><div>${uiTab('dash', [
    ['usage', '使用概况', usagePanel],
    ['todo', '我的待办', () => uxTodoPanel()],
    ['activity', '最近动态', activityPanel],
  ], 'todo')}</div></div></div>`;
}
// 按服务器时间返回问候语（未校准到服务器时回退本地时间）
function greetingText() {
  const h = serverNow().getHours();
  if (h < 5) return '凌晨好';
  if (h < 9) return '早上好';
  if (h < 12) return '上午好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}
function renderView() {
  if (view === 'no-access') return empty('暂无可用页面',can('*') ? '请在权限管理中重新启用导航。' : '请联系管理员开通页面权限。') +
    (can('*') ? btn('管理导航','nav','primary','data-view="permissions"') : btn('重新加载','reload'));
  const fn = Object.hasOwn(PAGE_RENDERERS, view) ? PAGE_RENDERERS[view] : null;
  return fn ? withRenderIndexes(()=>fn(routeParam)) : empty('页面不存在', '请从导航选择页面。');
}
function render() {
  const root = document.querySelector('#app');
  if (me()) {
    syncReviewNavigation();
    syncMemberHomeRoute();
    const current = routeItem(view);
    if ((view === 'review' || Array.isArray(db?.nav)) && (!current || (current.permission && !can(current.permission))) &&
        (view !== 'no-access' || landingView() !== view)) {
      view = landingView();
      routeParam = '';
      history.replaceState(null, '', '#' + view);
    }
  }
  // 未登录时除了登录页，还允许进入自助注册页（纳新免审核，见 recruit.js）
  const registering = !me() && recruitAccess.registering();
  // 增量路径：shell 已挂载且仍在登录态 → 只重绘内容区，并原位刷新导航/面包屑/顶栏动作区。
  // 100+ 处动作后的 render() 由此不再整页 innerHTML：侧栏/顶栏不闪动、不丢滚动与焦点。
  // 用 dataset.shell 做标记（首次全量渲染后打上；登出/注册页清除）。
  if (me() && !registering && root.dataset && root.dataset.shell === '1') {
    updateShell();
    return;
  }
  root.innerHTML = me() ? shell() : registering ? registerPage() : loginPage();
  if (!me()) recruitAccess.mount();
  // dataset 缺失（极简 DOM 垫片）时打不了标记，后续 render() 自然退回全量路径
  if (root.dataset) {
    if (me()) root.dataset.shell = '1';
    else delete root.dataset.shell;
  }
  syncNavigationAccessibility();
  uxAfterRender();
  syncMemberDirectory();
}
// 增量刷新 shell 的动态部分；三块 chrome 任一找不到（异常 DOM / 测试垫片）就退回整页渲染
function updateShell() {
  const root = document.querySelector('#app');
  if (!root || !root.dataset || root.dataset.shell !== '1') return render();
  const content = document.querySelector('#content'),
    crumbEl = document.querySelector('.breadcrumb'),
    navEl = document.querySelector('.nav'),
    actionsEl = document.querySelector('.top-actions');
  if (!content || !crumbEl || !navEl || !actionsEl) {
    root.innerHTML = shell();
    syncNavigationAccessibility();
    syncMemberDirectory();
    return;
  }
  const u = me();
  const subNav = { member: 'members', task: 'tasks' };
  const oldDetail = view === 'member' ? content.querySelector('.member-detail-layout') : null;
  const detailScroll = oldDetail?.dataset.member === routeParam ? oldDetail.scrollTop : 0;
  content.innerHTML = renderView();
  if (detailScroll) {
    const detail = content.querySelector('.member-detail-layout');
    if (detail) detail.scrollTop = detailScroll;
  }
  crumbEl.innerHTML = crumbHtml();
  const navScroll = navEl.scrollTop;
  navEl.innerHTML = navHtml(subNav[view] || view);
  navEl.scrollTop = navScroll;
  actionsEl.innerHTML = topActionsHtml(u);
  syncNavigationAccessibility();
  uxAfterRender();
  syncMemberDirectory();
}
// 登录后的落地页：优先工作台，其次考核首页（考核人员没有工作台权限，首页就是「我的考核」），
// 再退到当前身份可见的第一页
function landingView() {
  const usable = (n) => !n.param && (!n.permission || can(n.permission));
  for (const id of ['dashboard', 'my-assessment']) {
    if (NAV.some((n) => n.id === id && usable(n))) return id;
  }
  return NAV.find(usable)?.id || 'no-access';
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-action]');
  if (!b) return;
  try {
    await action(b.dataset.action, b);
  } catch (err) {
    if (err.recruitState && !me()) return;
    toast(err.message, true);
  }
});
document.addEventListener('submit', async (e) => {
  const formId = e.target.getAttribute ? e.target.getAttribute('id') : e.target.id;
  const login = formId === 'login-form';
  const register = formId === 'register-form';
  if (!login && !register && (formId !== 'modal-form' || !modalSubmit)) return;
  e.preventDefault();
  const button = e.target.querySelector('button[type=submit]'),
    label = button.innerHTML;
  button.disabled = true;
  button.textContent = login ? '正在登录…' : register ? '正在提交…' : '正在保存…';
  try {
    const draftKey = UX.modal?.key;
    const form = new FormData(e.target);
    if (login) {
      await API.login(form.get('username').trim(), form.get('password'));
      go(landingView(), true);
      checkFirstLoginGates();
      maybeOpenScannedCheckin(); // 扫码进来但未登录：登录后直接接着打卡
    } else if (register) {
      await submitRegister(form); // 纳新自助注册（recruit.js）
    } else { await modalSubmit(form); uxClearDraft(draftKey); }
  } catch (err) {
    if ((login || register) && recruitAccess.denied(err, register)) return;
    if (err.recruitState && !me()) return;
    const box = login ? '#login-error' : register ? '#register-error' : '#modal-error';
    const errorBox = document.querySelector(box);
    if (errorBox) { errorBox.textContent = err.message; errorBox.setAttribute?.('tabindex','-1'); errorBox.focus?.(); }
    else toast(err.message, true);
  } finally {
    button.disabled = false;
    button.innerHTML = label;
  }
});
async function action(type, b) {
  if (type.startsWith('global-search-')) return globalSearchAction(type, b);
  if (type.startsWith('directory-')) return memberDirectoryAction(type, b);
  if (type === 'navigation-group') return toggleSidebarGroup(b);
  if (type.startsWith('review-')) return reviewQueueAction(type, b);
  if (type === 'fill-account') {
    // mock 演示：仅填入账号，密码由用户手动输入（不在页面里预置明文密码）
    document.querySelector('#username').value = b.dataset.value;
    document.querySelector('#password').focus();
    return;
  }
  if (type === 'nav') {
    go(b.dataset.view);
    return;
  }
  if (type === 'logout') {
    await API.logout();
    render();
    return;
  }
  if (type === 'menu') {
    setMobileMenu(true);
    return;
  }
  if (type === 'close-menu') {
    setMobileMenu(false);
    return;
  }
  return handleAction(type, b);
}
async function init(identity, prepared) {
  captureScanCode(); // 扫码进入：先收起 ?c=（此时可能还没登录）
  try {
    await API.load(identity, prepared);
    if (me()) {
      syncReviewNavigation();
      syncMemberHomeRoute();
    }
    const requested = location.hash.slice(1);
    const route = canonicalMemberDetail(requested);
    const [base, param] = route.split('/');
    const item = routeItem(base);
    const reachable = item && (!item.permission || can(item.permission));
    if (reachable && !item.param) {
      view = base;
      routeParam = param || '';
    } else if (reachable && item.param && param?.startsWith(item.param) && Object.hasOwn(PAGE_RENDERERS, base)) {
      view = base;
      routeParam = param;
      if (route !== requested) history.replaceState(null, '', '#' + route);
    } else {
      view = landingView();
      routeParam = '';
      if (me() && requested && requested !== view) history.replaceState(null,'','#' + view); // 无 hash 或无权限：落到当前身份可见的第一页
    }
    uxRestoreView(view);
    render();
    checkFirstLoginGates();
    maybeOpenScannedCheckin();
  } catch (e) {
    document.querySelector('#app').innerHTML =
      `<div class="loading"><h2>暂时无法读取数据</h2><p style="margin:15px">${esc(e.message)}</p>${btn('重试', 'reload')}${CONFIG.mode === 'mock' ? btn('恢复演示数据', 'reset') : ''}</div>`;
  }
}
// 首次登录强制完善资料；管理员重置密码后提醒改密（叠加时资料完成后连弹改密框）
function checkFirstLoginGates() {
  const u = me();
  if (u?.mustCompleteProfile && typeof completeProfileModal === 'function') {
    completeProfileModal();
  } else if (u?.mustChangePassword && typeof changePasswordModal === 'function') {
    changePasswordModal(true);
  } else if (typeof recruitOnboardingGate === 'function') {
    recruitOnboardingGate(); // 考核人员首次登录：逐屏操作引导（recruit.js）
  }
}
window.addEventListener('hashchange', () => {
  if (!me()) {
    render();
    return;
  }
  if (!go(location.hash.slice(1) || landingView(), true)) {
    // 浏览器已改了地址，用户取消离开表单时让地址与内容保持一致。
    history.replaceState(null, '', '#' + view + (routeParam ? '/' + routeParam : ''));
  }
});

// 撤销授权时失效旧请求和私有缓存。仅导航顺序或授予权限变化时保留编辑中的草稿。
function accessChanged(reduced) {
  if (!permissionDraftDirty() && !(_permMeta && permissionDraft().saving)) {
    delete UX.resources.permissions;
    _permMeta=null;
    _navAdmin=null;
  }
  syncReviewNavigation();
  syncMemberHomeRoute();
  const item = routeItem(view);
  const lost = !item || (item.permission && !can(item.permission));
  if (reduced || lost) {
    resetPrivateState(sessionId);
    render();
    checkFirstLoginGates();
    return;
  }
  globalSearchReset();
  _taskDetailCache = null;
  if (!uxPageDirty()) render();
}
let checkingAccess = false, recheckAccess = false;
async function refreshAccess() {
  if (CONFIG.mode !== 'api' || !me() || !db?.accessRevision || document.hidden) return;
  if (checkingAccess) { recheckAccess = true; return; }
  checkingAccess = true;
  const generation = sessionGeneration;
  try {
    const identity = await API.request('/auth/me?access=1');
    if (generation !== sessionGeneration) return;
    if (identity.id !== sessionId || identity.accessRevision !== db?.accessRevision) {
      await API.load(identity);
      if (!me() || generation !== sessionGeneration) render();
    }
  } catch (error) {
    if (error.status === 401 && generation === sessionGeneration) { clearAccount(); render(); }
    // 离线时保留当前视图，下一次恢复可见或定时检查会重试。
  } finally {
    checkingAccess = false;
    if (recheckAccess) { recheckAccess = false; refreshAccess(); }
  }
}
if (typeof pushOn === 'function') pushOn('access.refresh', refreshAccess);
document.addEventListener('visibilitychange', refreshAccess);
setInterval(refreshAccess, 60000);

// 当前考核人员可能停留在排行、关卡或大厅。收到招新变更时共享消息轮询验证会话。
if (typeof pushOn === 'function') pushOn('recruit.refresh', () => {
  if (me()?.role === 'assess') messageRefreshSoon();
});

// 页面渲染器注册（静态 map：路由/菜单的可见性、顺序由后端 nav 维护，渲染函数在此登记）
registerRenderer('dashboard', dashboard);
registerRenderer('competitions', competitionsPage);
registerRenderer('members', membersPage);
registerRenderer('assets', assetsPage);
registerRenderer('loans', loansPage);
registerRenderer('leaves', leavesPage);
registerRenderer('tasks', tasksPage);
registerRenderer('levels', levelsPage);
registerRenderer('my-assessment', myAssessmentPage);
registerRenderer('recruit-ranking', recruitRankingPage);
registerRenderer('recruit-admin', recruitAdminPage);
registerRenderer('checkins', checkinsPage);
registerRenderer('seats', seatsPage);
registerRenderer('leaderboard', leaderboardPage);
registerRenderer('agent', agentPage);
registerRenderer('logs', logsPage);
registerRenderer('profile', profilePage);
registerRenderer('permissions', permissionsPage);
registerRenderer('announcements', announcementsPage);
registerRenderer('updates', () => updatesPage());
registerRenderer('reminders', () => remindersPage());
registerRenderer('email', emailPage);
registerRenderer('notifications', notificationsPage);
registerRenderer('news', newsPage);
registerRenderer('forum', forumPage);
registerRenderer('groups', groupsPage);
registerRenderer('login-logs', loginLogsPage);
registerRenderer('member', memberDetailPage);
registerRenderer('task', taskDetailPage);
registerRenderer('homepage', homepagePage);

// auth-entry.js 在工作区脚本与样式就绪后启动 init()。


function resetPrivateState(nextSession=null) {
  if(typeof resetUpdateSession==='function')resetUpdateSession();
  messageReset();
  interestRequests.clear();
  _newsCache=null;
  if(typeof newsReset==='function')newsReset();
  NAVIGATION_UI.reviewLimit=30;
  announcementListRequest++;
  globalSearchReset();
  resetMemberDirectory();
  Object.assign(NAVIGATION_UI, {active: '', groupOpen: true, filter: 'all', refreshing: false, returnTo: ''});
  if(typeof memberReset==='function')memberReset(nextSession);
  if(typeof forumReset==='function')forumReset(nextSession);
  document.querySelector('#toasts')?.replaceChildren?.();
  uxReset();
  sessionGeneration += 1;
  if (typeof pushStop === 'function') pushStop();
  _notifyCache = null; _notifyError = ''; _notifyLoading = false;
  _levelDetail = null; _levelDetailWanted = null; _levelDetailPending = false;
  _progressRows = null; _progressOpen = false; _progressLevel = '';
  _progressRequest++; _progressPending = false; _progressTask = null; _progressError = '';
  _agentConvs = []; _agentActiveId = null; _agentMessages = []; _agentPending = null; _agentMemory = null;
  emailReset(); _rulesCache = null;
  _permMeta = null; _navAdmin = null; _permLoading = false;
  _hp = null; _hpLoading = false; _hpWorks = null; _hpMembers = null; _hpDocs = null;
  _loginLogsCache = null; _tokenCache = null; _lastToken = ''; _lastAi = '';
  _taskDetailCache = null; _taskDetailPending = false;
  _seatChat = []; _seatChatLoaded = false; _seatChatHasMore = false; _seatEdit = null;
  _seatReader?.disconnect();clearTimeout(_seatReadTimer);_seatReadCursor='';_seatReadPending=false;
  levelListMode=null;
  seatZoomed=false;
  _seatRoomSig = ''; _seatChatSig = ''; _seatGridSig = '';
  if (_seatTimer) { clearInterval(_seatTimer); _seatTimer = null; }
  delete UI_TAB_STATE['member-detail'];
  stopCountdown();
  for (const cache of [_pdats, _achCache, _memberChallengeCache, _trendCache, _lbCache]) {
    for (const key of Object.keys(cache)) delete cache[key];
  }
  const dialog = document.querySelector('#modal');
  if (dialog?.open) dialog.close();
  if (dialog) dialog.innerHTML = '';
  if (_qrTimer) { clearInterval(_qrTimer); _qrTimer = null; }
  if (typeof document.querySelectorAll === 'function') {
    for (const board of document.querySelectorAll('.qr-board')) board.remove();
  }
  modalSubmit = null;
  search = ''; filter = ''; groupFilter = ''; page = 1;
}
