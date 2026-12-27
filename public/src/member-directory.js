'use strict';

const DIRECTORY_STATUS = {here: '在实验室', busy: '忙碌', available: '可交流', away: '离线状态'};
const DIRECTORY = {};
const DIRECTORY_BATCH = 24;
const narrowDirectory = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 760px)') : {matches: false};

function resetMemberDirectory() {
  Object.assign(DIRECTORY, {
    open: false, rows: null, loadedAt: 0, loading: false, error: '', query: '', list: 'all',
    sameGroup: false, scroll: 0, profile: null, requested: '', profileError: '', entry: '',
    shown: DIRECTORY_BATCH, positions:new Map(), postOwner:'', postOffset:0, sequence: 0, pendingStars: new Set(), editing: false,
  });
}
resetMemberDirectory();

function memberDirectoryAllowed() {
  return CONFIG.mode === 'api' && ['teacher', 'manager', 'member'].includes(me()?.role);
}

function memberHomeAction(id, fallback) {
  const target = member(id);
  return memberDirectoryAllowed() && target?.active && !target.removed && target.role !== 'assess'
    ? 'directory-open-profile' : fallback;
}

function syncMemberHomeRoute() {
  NAV = NAV.filter(item => !item.directoryOnly);
  if (memberDirectoryAllowed() && !NAV.some(item => item.id === 'member' && (!item.permission || can(item.permission)))) {
    NAV = NAV.filter(item => item.id !== 'member');
    NAV.push({id: 'member', label: '成员详情', icon: 'users', permission: '', param: 'm', directoryOnly: true});
  }
}

function canonicalMemberDetail(next) {
  const route = String(next);
  return memberDirectoryAllowed() ? route.replace(/^member-home\//, 'member/') : route;
}

function memberDirectoryTrigger() {
  return memberDirectoryAllowed()
    ? `<button type="button" class="member-directory-trigger" data-action="directory-toggle" aria-controls="member-directory" aria-expanded="${DIRECTORY.open}" aria-label="成员列表" title="成员列表">${icon('users')}<span>成员</span></button>`
    : '';
}

function directoryStatus(status) {
  const key = Object.hasOwn(DIRECTORY_STATUS, status) ? status : 'away';
  return `<span class="directory-status ${key}">${DIRECTORY_STATUS[key]}</span>`;
}

function directoryRankTitle(row) {
  if (!row.rankTitle) return '';
  return `<span class="directory-rank-title" title="${esc(row.exp)} EXP" data-rank="${esc(row.rankTitle)}">${esc(row.rankTitle)}</span>`;
}

function directoryStar(row, expanded = false) {
  const action = row.starred ? '移出常用' : '加入常用';
  return `<button type="button" class="${expanded ? 'btn directory-star-text' : 'icon-btn'} directory-star" data-action="directory-star" data-id="${esc(row.id)}" aria-pressed="${!!row.starred}" aria-label="${esc(row.name)} · ${action}" title="${action}" ${DIRECTORY.pendingStars.has(row.id) ? 'disabled' : ''}>${icon('star')}${expanded ? (row.starred ? '已加常用' : action) : ''}</button>`;
}

function directoryPanel() {
  return `<aside class="member-directory" id="member-directory" aria-labelledby="directory-title" hidden>
    <div class="directory-head">
      <div class="directory-title"><h2 id="directory-title" tabindex="-1">实验室成员</h2>
        <button type="button" class="icon-btn" data-action="directory-refresh" aria-label="刷新成员状态" title="刷新成员状态">${icon('refresh')}</button>
        <button type="button" class="icon-btn" data-action="directory-close" aria-label="关闭成员列表">${icon('close')}</button>
      </div>
      <label class="directory-search">${icon('search')}<input type="search" id="directory-search" aria-label="搜索姓名、小组或技能" placeholder="搜索姓名、小组或技能" autocomplete="off"></label>
      <div class="directory-tools">
        <div class="directory-tabs" role="group" aria-label="成员范围">
          <button type="button" data-action="directory-filter" data-id="all">全部</button>
          <button type="button" data-action="directory-filter" data-id="starred">常用</button>
          <button type="button" data-action="directory-filter" data-id="ranking">排行</button>
        </div>
        <label class="directory-group"><input type="checkbox" id="directory-group">只看同组</label>
      </div>
    </div>
    <p class="directory-count" id="directory-count" role="status"></p>
    <ul class="directory-rows" id="directory-rows"></ul>
    <div class="directory-footer">${btn(`${icon('user')} 我的详情`, 'directory-open-profile', '', `data-id="${esc(me().id)}"`)}</div>
  </aside>`;
}

function syncMemberDirectory() {
  const main = document.querySelector('.main');
  if (!main?.insertAdjacentHTML) return;
  if (!memberDirectoryAllowed()) DIRECTORY.open = false;
  let panel = document.querySelector('#member-directory');
  if (memberDirectoryAllowed() && !panel) {
    main.insertAdjacentHTML('beforeend', directoryPanel());
    panel = document.querySelector('#member-directory');
    document.querySelector('#directory-search').value = DIRECTORY.query;
    document.querySelector('#directory-group').checked = DIRECTORY.sameGroup;
    renderDirectoryRows();
  }
  if (panel) panel.hidden = !DIRECTORY.open;
  main.classList.toggle('member-directory-open', DIRECTORY.open);
  const button = document.querySelector('.member-directory-trigger');
  if (button) button.setAttribute('aria-expanded', String(DIRECTORY.open));
  // 手机打开列表时，避免焦点进入被覆盖的页面。
  const content = document.querySelector('#content');
  if (content) content.inert = DIRECTORY.open && narrowDirectory.matches;
  const mobileNav = main.querySelector('.mu-mobile-nav');
  if (mobileNav) mobileNav.inert = DIRECTORY.open && narrowDirectory.matches;
}

function replaceDirectoryRows(html) {
  const list = document.querySelector('#directory-rows');
  if (!list) return;
  list.innerHTML = html;
  list.scrollTop = DIRECTORY.scroll;
}

function filteredDirectoryRows(rows, filter, sameGroup, text) {
  const query = text.trim().normalize('NFKC').toLowerCase();
  return rows.filter(row => (filter !== 'starred' || row.starred) && (!sameGroup || row.sameGroup) &&
    (!query || [row.name, row.group, row.direction, ...(row.skills || [])].join(' ').normalize('NFKC').toLowerCase().includes(query)))
    .sort(filter === 'ranking'
      ? (a, b) => b.points - a.points || a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id)
      : (a, b) => Number(b.starred) - Number(a.starred));
}

// 复用未变化的行，收藏导致重新排序时只移动对应节点。
function reconcileDirectoryRows(rows, more) {
  const list = document.getElementById('directory-rows');
  if (!list) return;
  const existing = new Map([...list.querySelectorAll('[data-directory-row]')].map(node => [node.dataset.directoryRow, node]));
  list.querySelector('.directory-more')?.remove();
  list.querySelector('.directory-empty')?.remove();
  rows.forEach(({id, html}, index) => {
    let node = existing.get(id);
    existing.delete(id);
    if (!node || node._html !== html) {
      const item = document.createElement('li');
      item.dataset.directoryRow = id;
      item.className = 'directory-row' + (view === 'member' && routeParam === id ? ' selected' : '');
      item.innerHTML = html;
      item._html = html;
      if (node) node.replaceWith(item);
      node = item;
    }
    if (list.children[index] !== node) list.insertBefore(node, list.children[index] || null);
  });
  existing.forEach(node => node.remove());
  if (more) list.insertAdjacentHTML('beforeend', `<li class="directory-more">${btn('加载更多成员', 'directory-more', 'small')}</li>`);
  list.scrollTop = DIRECTORY.scroll;
}

function renderDirectoryRows() {
  const count = document.querySelector('#directory-count');
  if (!count) return;
  document.querySelectorAll('[data-action="directory-filter"]').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.id === DIRECTORY.list)));
  if (DIRECTORY.error) {
    count.textContent = DIRECTORY.error;
    if (!DIRECTORY.rows) replaceDirectoryRows(`<li class="directory-empty">${btn('重试', 'directory-refresh')}</li>`);
    return;
  }
  if (!DIRECTORY.rows) {
    count.textContent = '正在读取成员…';
    return;
  }
  const ranked = DIRECTORY.list === 'ranking';
  const rows = filteredDirectoryRows(DIRECTORY.rows, DIRECTORY.list, DIRECTORY.sameGroup, DIRECTORY.query);
  count.textContent = DIRECTORY.loading ? '正在刷新成员…' : `${rows.length} 位成员${ranked ? ' · 按累计积分排序' : ''}`;
  let rank = 0;
  if (!rows.length) {
    const message = DIRECTORY.list === 'starred' && !DIRECTORY.query.trim() && !DIRECTORY.sameGroup ? '暂无常用成员' : '没有匹配的成员';
    return replaceDirectoryRows(`<li class="directory-empty">${message}</li>`);
  }
  reconcileDirectoryRows(rows.slice(0, DIRECTORY.shown).map((row, index) => {
    if (ranked && (index === 0 || row.points !== rows[index - 1].points)) rank = index + 1;
    const current = view === 'member' && routeParam === row.id;
    return {id: String(row.id), html: `
      <button type="button" class="directory-person" data-action="directory-open-profile" data-id="${esc(row.id)}" ${current ? 'aria-current="true"' : ''}>
        ${ranked ? `<span class="directory-place" aria-label="第 ${rank} 名">${rank}</span>` : ''}${avatar(row)}
        <span class="directory-person-name"><strong>${esc(row.name)}${row.own ? ' · 我' : ''}</strong>
          <span class="directory-person-meta">${directoryRankTitle(row)}<small>${esc(row.group || row.direction || row.role)}</small></span></span>
        <span class="directory-person-stat">${ranked ? `<strong>${esc(row.points)} <small>分</small></strong>` : ''}${directoryStatus(row.status)}</span>
      </button>${row.own ? '' : directoryStar(row)}
    `};
  }), rows.length > DIRECTORY.shown);
}

function rememberDirectoryScroll() {
  if (DIRECTORY.open) DIRECTORY.scroll = document.querySelector('#directory-rows')?.scrollTop || 0;
}

async function loadMemberDirectory() {
  if (DIRECTORY.loading || !memberDirectoryAllowed()) return;
  const generation = sessionGeneration;
  rememberDirectoryScroll();
  DIRECTORY.loading = true;
  DIRECTORY.error = '';
  renderDirectoryRows();
  try {
    const response = await API.request('/members/directory');
    if (generation !== sessionGeneration) return;
    DIRECTORY.rows = response.items;
    DIRECTORY.loadedAt = Date.now();
    const selected = DIRECTORY.profile && DIRECTORY.rows.find(row => row.id === DIRECTORY.profile.id);
    if (selected) {
      updateDirectoryRank(DIRECTORY.profile, selected);
      if (routeParam === selected.id) renderDirectoryDetail();
    }
  } catch (error) {
    if (generation === sessionGeneration) DIRECTORY.error = error.message || '成员列表暂时无法加载';
  } finally {
    if (generation === sessionGeneration) {
      DIRECTORY.loading = false;
      renderDirectoryRows();
    }
  }
}

function updateDirectoryRank(target, source) {
  const {points, exp, rankTitle, rankProgress} = source;
  Object.assign(target, {points, exp, rankTitle, rankProgress});
}

function invalidateDirectoryRanking(mid) {
  DIRECTORY.loadedAt = 0;
  if (DIRECTORY.requested === mid) {
    DIRECTORY.sequence++;
    DIRECTORY.requested = '';
    DIRECTORY.profile = null;
  }
  if (DIRECTORY.open) loadMemberDirectory();
}

function showMemberDirectory(open, restoreFocus = true) {
  if (!memberDirectoryAllowed()) return;
  rememberDirectoryScroll();
  DIRECTORY.open = open;
  syncMemberDirectory();
  if (open) {
    renderDirectoryRows();
    if (!DIRECTORY.rows || Date.now() - DIRECTORY.loadedAt > 60_000) loadMemberDirectory();
    document.querySelector(narrowDirectory.matches ? '#directory-title' : '#directory-search')?.focus({preventScroll: true});
  } else if (restoreFocus) document.querySelector('.member-directory-trigger')?.focus();
}

function directoryDetailBack() {
  return btn(`${icon('arrow', 'back-arrow')} 返回成员列表`, 'directory-show');
}

function directoryDetailAction(person) {
  return person.own ? btn('编辑展示', 'directory-edit') : directoryStar(person, true);
}

function directoryMemberData(id) {
  if (DIRECTORY.requested !== id) loadMemberHome(id);
  return DIRECTORY.profile?.id === id ? DIRECTORY.profile : null;
}

function directoryDetailIntro(person) {
  return `${person.bio ? `<p class="directory-detail-bio">${esc(person.bio)}</p>` : ''}
    ${person.skills.length ? `<div class="directory-detail-skills">${person.skills.map(skill => `<span>${esc(skill)}</span>`).join('')}</div>` : ''}`;
}

function directoryDetailWorks(person) {
  const works = person.works.map((work, i) => `<article class="member-challenge-row">
    <div><h3>${esc(work.title)}</h3><p>${esc(work.chain)}</p></div>
    <span class="member-challenge-status status-passed">已通过 · ${work.score} / ${work.scoreLimit} 分</span>
    ${btn('查看作品', 'directory-work', 'small', `data-id="${i}"`)}
  </article>`).join('');
  return `<section class="panel member-challenge-list">
    <div class="panel-head"><div><h2>作品完成情况</h2><p>共 ${person.works.length} 项展示作品</p></div></div>
    ${works || empty('暂无展示作品', person.own ? '通过关卡后，在编辑展示中选出希望公开的作品。' : '成员可以从已通过的关卡中选择作品公开展示。')}
  </section>`;
}

function directoryDetailPosts(person) {
  const posts = person.posts.map(post => `<button type="button" class="directory-detail-post" data-action="directory-post" data-id="${esc(post.id)}">
    <span class="directory-post-meta"><time>${fmt(post.created)}</time>${post.category ? `<span>${esc(post.category)}</span>` : ''}${post.commentCount != null ? `<span>${esc(post.commentCount)} 条回复</span>` : ''}</span>
    <strong>${esc(post.title)}</strong>${post.excerpt && post.excerpt !== post.title ? `<small>${esc(post.excerpt)}</small>` : ''}
  </button>`).join('');
  return `<section class="panel">
    <div class="panel-head"><h2>社区帖子</h2>${posts ? btn('进入社区作者页', 'directory-forum', 'small', `data-id="${esc(person.id)}"`) : ''}</div>
    ${posts ? `<div class="directory-detail-posts">${posts}</div>` : empty('暂无可展示的帖子', '')}
  </section>`;
}

function directoryMemberDetail(id) {
  const person = directoryMemberData(id);
  const back = directoryDetailBack();
  if (!person) {
    const head = heading(esc(member(id)?.name || '成员详情'), '', back, '成员详情');
    const content = DIRECTORY.profileError
      ? `${empty('无法加载成员详情', esc(DIRECTORY.profileError))}${btn('重试', 'directory-retry')}`
      : '<div class="panel state-loading" role="status">正在加载成员详情…</div>';
    return `<div class="member-detail-layout" data-member="${esc(id)}">${head}${content}</div>`;
  }
  const header = heading(esc(person.name), [person.role, person.group || '未分组'].map(esc).join(' · '),
    back + directoryDetailAction(person), '成员详情');
  const stats = `<div class="stats directory-detail-stats">
    ${statsCard('累计积分', person.points, '分', 'trophy', '', '')}
    ${statsCard('已通关', person.passCount, '关', 'check', 'green', '')}
    ${statsCard('公开帖子', person.postCount, '篇', 'chat', '', '')}
  </div>`;
  const side = `<details class="panel profile-panel" ${narrowDirectory.matches ? '' : 'open'}>
    <summary class="row member-profile-head">${avatar(person)}<h2>基本资料</h2>${directoryRankTitle(person)}${directoryStatus(person.status)}</summary>
    ${details([['所属小组', person.group || '—'], ['研究方向', person.direction || '—']])}
    ${directoryDetailIntro(person)}
  </details>`;
  const overview = () => `<section class="panel member-challenge-summary">
    <div class="panel-head"><h2>关卡挑战</h2>${btn('查看作品完成情况','ui-tab','small','data-tabs="member-directory-detail" data-id="challenges"')}</div>
    <div class="member-challenge-metrics"><div><strong>${person.passCount}</strong><span>已通关（关）</span></div>
    <div><strong>${person.works.length}</strong><span>展示作品（项）</span></div></div>
  </section>`;
  return memberDetailLayout(id, header, stats, [
    ['overview', '数据概览', overview],
    ['challenges', '关卡挑战', () => directoryDetailWorks(person)],
    ['achievements', '成长', () => levelRankCard(person)],
    ['posts', '社区帖子', () => directoryDetailPosts(person)],
  ], side, 'member-directory-detail');
}

function renderDirectoryDetail() {
  if (view === 'member') render();
}

async function loadMemberHome(id, focusTitle = true) {
  const sequence = ++DIRECTORY.sequence;
  const generation = sessionGeneration;
  DIRECTORY.requested = id;
  DIRECTORY.profile = null;
  DIRECTORY.profileError = '';
  try {
    const data = await API.request('/members/' + encodeURIComponent(id) + '/homepage');
    if (sessionGeneration !== generation || DIRECTORY.sequence !== sequence) return;
    const row = DIRECTORY.rows?.find(row => row.id === id);
    if (row) {
      rememberDirectoryScroll();
      updateDirectoryRank(row, data);
      renderDirectoryRows();
    }
    DIRECTORY.profile = row && DIRECTORY.pendingStars.has(id) ? {...data, starred: row.starred} : data;
  } catch (error) {
    if (sessionGeneration !== generation || DIRECTORY.sequence !== sequence) return;
    DIRECTORY.profileError = error.message;
  }
  if (view === 'member' && routeParam === id) {
    renderDirectoryDetail();
    if (focusTitle && !(DIRECTORY.open && narrowDirectory.matches)) document.querySelector('.member-detail-layout .page-heading h1')?.focus({preventScroll: true});
  }
}

function openDirectoryProfile(id) {
  requirePermission(memberDirectoryAllowed(), '需要正式成员身份');
  rememberDirectoryScroll();
  const previousEntry = DIRECTORY.entry;
  DIRECTORY.entry = id;
  if (DIRECTORY.postOwner === id && view === 'forum') {
    UI_TAB_STATE['member-detail'] = 'posts';
    UI_TAB_STATE['member-directory-detail'] = 'posts';
  }
  go('member/' + id);
  if (view !== 'member' || routeParam !== id) {
    DIRECTORY.entry = previousEntry;
    return;
  }
  if (narrowDirectory.matches && DIRECTORY.open) showMemberDirectory(false, false);
  renderDirectoryRows();
  document.querySelector('.member-detail-layout .page-heading h1')?.focus({preventScroll: true});
}

async function toggleDirectoryStar(id) {
  const row = DIRECTORY.rows?.find(row => row.id === id);
  const profile = DIRECTORY.profile?.id === id ? DIRECTORY.profile : null;
  const person = row || profile;
  if (!person || person.own || DIRECTORY.pendingStars.has(id)) return;
  const generation = sessionGeneration;
  DIRECTORY.pendingStars.add(id);
  try {
    const data = await API.request('/members/' + encodeURIComponent(id) + '/star', {
      method: 'POST', body: JSON.stringify({starred: !person.starred}),
    });
    if (generation !== sessionGeneration) return;
    rememberDirectoryScroll();
    for (const record of [DIRECTORY.rows?.find(row => row.id === id), DIRECTORY.profile]) {
      if (record?.id === id) record.starred = data.starred;
    }
    toast(data.starred ? '已加入常用成员' : '已移出常用成员');
  } finally {
    if (generation === sessionGeneration) {
      DIRECTORY.pendingStars.delete(id);
      const hadFocus = document.activeElement?.dataset.action === 'directory-star';
      const focusOnProfile = hadFocus && document.activeElement.classList.contains('directory-star-text');
      renderDirectoryRows();
      const button = document.querySelector('#content .directory-star-text');
      if (button?.dataset.id === id && DIRECTORY.profile?.id === id) {
        button.outerHTML = directoryStar(DIRECTORY.profile, true);
      }
      if (hadFocus) {
        const scope = document.querySelector(focusOnProfile ? '#content' : '#member-directory');
        const next = [...(scope?.querySelectorAll('.directory-star') || [])].find(button => button.dataset.id === id);
        (next || document.querySelector('[data-action="directory-filter"][aria-pressed="true"]'))?.focus({preventScroll: true});
      }
    }
  }
}

async function editMemberHome() {
  if (!DIRECTORY.profile?.own || DIRECTORY.editing) return;
  const generation = sessionGeneration;
  const id = routeParam;
  DIRECTORY.editing = true;
  try {
    const data = await API.request('/members/me/homepage-settings');
    if (generation !== sessionGeneration || view !== 'member' || routeParam !== id) return;
    const selected = new Set(data.workIds);
    const works = data.works.map(work => `<label class="member-showcase-option">
      <input type="checkbox" name="work" value="${esc(work.id)}" ${selected.has(work.id) ? 'checked' : ''}>
      <span><strong>${esc(work.title)}</strong><small>${esc(work.chain)} · ${work.score} 分</small></span></label>`).join('');
    modal('编辑展示资料', `
      ${area('自我介绍', 'bio', data.bio, 'maxlength="300"')}
      ${field('技能标签（用逗号分隔，最多 8 个）', 'skills', data.skills.join('，'), 'text', 'maxlength="200"')}
      <fieldset class="member-showcase-options"><legend>选择展示作品（最多 ${data.maxWorks} 项）</legend>
        ${works || '<p class="muted">通过关卡后就可以在这里选择作品。</p>'}</fieldset>`,
    '保存展示', async form => {
      const skills = [...new Set(String(form.get('skills') || '').split(/[,，]/).map(skill => skill.trim()).filter(Boolean))];
      const workIds = form.getAll('work');
      requirePermission(skills.length <= 8 && skills.every(skill => skill.length <= 24), '最多填写 8 个技能标签，每个最多 24 字');
      requirePermission(workIds.length <= data.maxWorks, `最多展示 ${data.maxWorks} 项作品`);
      await API.request('/members/me/homepage-settings', {
        method: 'POST', body: JSON.stringify({bio: String(form.get('bio') || ''), skills, workIds}),
      });
      if (generation !== sessionGeneration) return;
      document.querySelector('#modal')?.close();
      const row = DIRECTORY.rows?.find(row => row.id === id);
      if (row) row.skills = skills;
      renderDirectoryRows();
      await loadMemberHome(id, false);
      document.querySelector('[data-action="directory-edit"]')?.focus();
      toast('展示资料已更新');
    });
  } finally {
    if (generation === sessionGeneration) DIRECTORY.editing = false;
  }
}

async function memberDirectoryAction(type, button) {
  const id = button.dataset.id;
  switch (type) {
    case 'directory-toggle': return showMemberDirectory(!DIRECTORY.open);
    case 'directory-show': return showMemberDirectory(true);
    case 'directory-close': return showMemberDirectory(false);
    case 'directory-refresh': return loadMemberDirectory();
    case 'directory-retry': {
      const pending = loadMemberHome(routeParam);
      renderDirectoryDetail();
      return pending;
    }
    case 'directory-more': {
      rememberDirectoryScroll();
      const first = DIRECTORY.shown;
      DIRECTORY.shown += DIRECTORY_BATCH;
      renderDirectoryRows();
      document.querySelectorAll('#directory-rows .directory-person')[first]?.focus({preventScroll:true});
      return;
    }
    case 'directory-filter':
      rememberDirectoryScroll();
      DIRECTORY.positions.set(DIRECTORY.list, [DIRECTORY.scroll, DIRECTORY.shown]);
      DIRECTORY.list = id;
      [DIRECTORY.scroll, DIRECTORY.shown] = DIRECTORY.positions.get(id) || [0, DIRECTORY_BATCH];
      if (id === 'ranking' && Date.now() - DIRECTORY.loadedAt > 60_000) loadMemberDirectory();
      return renderDirectoryRows();
    case 'directory-open-profile': return openDirectoryProfile(id);
    case 'directory-star': return toggleDirectoryStar(id);
    case 'directory-edit': return editMemberHome();
    case 'directory-work': {
      const work = DIRECTORY.profile?.works[Number(id)];
      if (work) modal(esc(work.title), `<p class="small muted">${esc(work.chain)} · ${work.score} / ${work.scoreLimit} 分</p>${work.note ? `<p class="directory-detail-bio">${esc(work.note)}</p>` : ''}${_fileRow(work.media)}`);
      return;
    }
    case 'directory-forum':
      showMemberDirectory(false, false);
      go('forum');
      if (view === 'forum') return FORUM_ACTIONS['forum-profile'](id);
      return;
    case 'directory-post': {
      const layout = document.querySelector('.member-detail-layout');
      DIRECTORY.postOwner = layout?.dataset.member || '';
      DIRECTORY.postOffset = layout?.scrollTop || document.querySelector('#content')?.scrollTop || 0;
      showMemberDirectory(false, false);
      go('forum');
      if (view === 'forum') return forumOpen(id);
    }
  }
}

document.addEventListener('input', event => {
  if (event.target.id !== 'directory-search') return;
  DIRECTORY.query = event.target.value;
  DIRECTORY.scroll = 0;
  DIRECTORY.positions.clear();
  DIRECTORY.shown = DIRECTORY_BATCH;
  renderDirectoryRows();
});
document.addEventListener('change', event => {
  if (event.target.id !== 'directory-group') return;
  DIRECTORY.sameGroup = event.target.checked;
  DIRECTORY.scroll = 0;
  DIRECTORY.positions.clear();
  DIRECTORY.shown = DIRECTORY_BATCH;
  renderDirectoryRows();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && DIRECTORY.open && !document.querySelector('dialog[open]') &&
      !document.querySelector('.sidebar.open')) showMemberDirectory(false);
});
narrowDirectory.addEventListener?.('change', syncMemberDirectory);
