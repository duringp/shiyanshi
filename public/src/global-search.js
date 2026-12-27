'use strict';

const SEARCH_TYPES = {
  page: {label:'页面', icon:'grid'},
  task: {label:'任务', icon:'task', pages:['task']},
  level: {label:'关卡', icon:'trophy', pages:['levels']},
  asset: {label:'设备', icon:'chip', pages:['assets']},
  member: {label:'成员', icon:'users', pages:['member']},
  competition: {label:'比赛', icon:'trophy', pages:['competitions']},
  forum: {label:'社区帖子', icon:'chat', pages:['forum'], remote:true},
  announcement: {label:'公告', icon:'bell', pages:['announcements','notifications'], remote:true},
  notification: {label:'我的通知', icon:'bell', pages:['notifications'], remote:true},
  news: {label:'实验室动态', icon:'wifi', pages:['news'], remote:true},
  loan: {label:'借用', icon:'swap', pages:['loans']},
  leave: {label:'请假', icon:'calendar', pages:['leaves']},
};

const SEARCH_PAGE_WORDS = {
  dashboard:'首页 工作台 待办', assets:'设备 器材 硬件 模块', levels:'闯关 技能挑战 技能关卡 关卡挑战',
  email:'邮件提醒 邮件通知 提醒规则 SMTP 系统设置', forum:'帖子 收藏 社区', competitions:'比赛 竞赛 报名',
  checkins:'打卡 签到 签退', profile:'账号 密码 个人资料', leaderboard:'积分 积分榜 排行榜',
  review:'待审核 待审批 待处理 审核中心 关卡审核 任务验收 借用审批 请假审批',
};

const GLOBAL_SEARCH = {
  query:'', type:'all', request:0, timer:null, loading:false, error:'',
  remote:{}, page:1, localLimit:12, rows:[], active:-1,
};
const searchDialog = () => document.querySelector('#global-search-dialog');
const searchText = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

function searchCanNavigate(id) {
  return NAV.some(item => item.id === id && (!item.permission || can(item.permission)));
}

function searchCanSee(type) {
  return type === 'page' || !!SEARCH_TYPES[type]?.pages?.some(searchCanNavigate);
}

function globalSearchReset() {
  clearTimeout(GLOBAL_SEARCH.timer);
  GLOBAL_SEARCH.controller?.abort();
  GLOBAL_SEARCH.request++;
  GLOBAL_SEARCH.query = '';
  GLOBAL_SEARCH.rows = [];
  GLOBAL_SEARCH.remote = {};
  const dialog = searchDialog();
  if (dialog?.open) dialog.close();
  if (dialog) dialog.innerHTML = '';
}

function searchWorkspaceRows() {
  const rows = [];
  const add = (type, row, title, meta, ...parts) => {
    if (!searchCanSee(type)) return;
    rows.push({type, id:row.id, title:String(title || row.id), meta:meta || '', parts:parts.filter(Boolean)});
  };
  for (const item of NAV) {
    if (!item.param && searchCanNavigate(item.id)) {
      add('page', item, pageTitle(item.id), '前往页面', item.label, SEARCH_PAGE_WORDS[item.id]);
    }
  }
  for (const task of db.tasks || []) {
    const files = [...(task.attachments || []), ...(task.media || [])].map(file => file.name).filter(Boolean);
    add('task', task, task.title, [task.id, taskStatusLabel(task.status), task.assigneeName].filter(Boolean).join(' · '),
        task.description, task.groupName, ...files);
  }
  for (const level of db.levels || []) add('level', level, level.title, level.chain, level.description, level.chapter);
  for (const assetItem of db.assets || []) {
    add('asset', assetItem, assetItem.name, [assetItem.id, assetItem.model, assetItem.status].filter(Boolean).join(' · '),
        assetItem.category, assetItem.spec, assetItem.location, assetItem.vendor);
  }
  for (const person of db.members || []) {
    if (!person.removed && (canViewFullMemberDetail(person.id) || memberHomeAction(person.id, '') === 'directory-open-profile')) {
      add('member', person, person.name, [roleLabel(person), person.group].filter(Boolean).join(' · '), person.direction);
    }
  }
  for (const competition of db.competitions || []) {
    add('competition', competition, competition.name, competition.status, competition.summary,
        competition.requirements, competition.category, competition.level, competition.organizer, competition.location);
  }
  for (const loan of db.loans || []) {
    const equipment = (loan.assetIds || []).map(id => asset(id)?.name || id).join('、');
    add('loan', loan, equipment || loan.id, loan.status, member(loan.memberId)?.name, loan.purpose, loan.project);
  }
  for (const leave of db.leaves || []) {
    const person = member(leave.memberId)?.name;
    add('leave', leave, person ? person + '的请假' : leave.id, leave.status, leave.reason);
  }
  if (CONFIG.mode === 'mock') {
    for (const item of db.announcements || []) add('announcement', item, item.title, item.author, item.content);
    for (const item of db.notifications || []) add('notification', item, item.title, '', item.body);
  }
  return rows;
}

function searchExcerpt(value, terms) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  const normalized = searchText(text);
  const match = terms.map(term => normalized.indexOf(term)).filter(index => index >= 0);
  const start = match.length ? Math.max(0, Math.min(...match) - 28) : 0;
  return (start ? '…' : '') + text.slice(start, start + 135) + (text.length > start + 135 ? '…' : '');
}

function searchLocalMatches(query, type) {
  const terms = query.split(' ').slice(0, 8);
  return searchWorkspaceRows().filter(row => type === 'all' || row.type === type).flatMap(row => {
    const title = searchText(row.title), id = searchText(row.id);
    const searchable = searchText([row.title, row.id, row.meta, ...row.parts].join(' '));
    if (!terms.every(term => searchable.includes(term))) return [];
    const score = title === query || id === query ? 4 : title.startsWith(query) ? 3 : title.includes(query) ? 2 : 1;
    const excerpt = row.parts.find(part => terms.some(term => searchText(part).includes(term))) || row.parts[0];
    return [{...row, score, excerpt:searchExcerpt(excerpt, terms)}];
  }).sort((a,b) => b.score - a.score || a.title.localeCompare(b.title, 'zh-CN'));
}

function searchEmphasis(value) {
  const raw = String(value || '');
  const terms = GLOBAL_SEARCH.query.split(' ').slice(0,8).filter(Boolean).sort((a,b) => b.length-a.length);
  if (!terms.length) return esc(raw);
  const pattern = new RegExp(terms.map(s => s.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  let html = '', end = 0;
  for (const match of raw.matchAll(pattern)) {
    html += esc(raw.slice(end, match.index)) + '<mark>' + esc(match[0]) + '</mark>';
    end = match.index + match[0].length;
  }
  return html + esc(raw.slice(end));
}

function renderGlobalSearch() {
  const host = document.querySelector('#global-search-results');
  if (!host) return;
  const {query,type,loading,error,remote,localLimit} = GLOBAL_SEARCH;
  const local = query ? searchLocalMatches(query,type) : [];
  GLOBAL_SEARCH.rows = [];
  GLOBAL_SEARCH.active = -1;
  const group = kind => {
    const meta = SEARCH_TYPES[kind];
    const matches = [...local.filter(row => row.type === kind), ...(remote[kind]?.items || []).map(row => ({...row,type:kind}))];
    if (!matches.length) return '';
    const limit = type === 'all' ? 3 : meta.remote && CONFIG.mode === 'api' ? matches.length : localLimit;
    const hasMore = matches.length > limit || remote[kind]?.hasMore;
    const rows = matches.slice(0, limit).map(hit => {
      const index = GLOBAL_SEARCH.rows.push(hit) - 1;
      return `<button class="global-search-result" id="global-search-hit-${index}" type="button" data-action="global-search-hit" data-id="${index}">
        ${icon(meta.icon)}<span><strong>${searchEmphasis(hit.title)}</strong>
          ${hit.meta ? `<small>${esc(hit.meta)}</small>` : ''}
          ${hit.excerpt ? `<span class="global-search-excerpt">${searchEmphasis(hit.excerpt)}</span>` : ''}
        </span>${icon('chevron')}</button>`;
    }).join('');
    const more = hasMore
      ? btn(type === 'all' ? '查看全部' + meta.label : '加载更多', type === 'all' ? 'global-search-type' : 'global-search-more', 'small', `data-id="${kind}" ${loading && type !== 'all' ? 'disabled' : ''}`)
      : '';
    return `<section class="global-search-group"><h3>${meta.label}</h3>${rows}${more}</section>`;
  };
  const output = query ? Object.keys(SEARCH_TYPES).filter(kind => type === 'all' || kind === type).map(group).join('') : '';
  const count = GLOBAL_SEARCH.rows.length;
  host.innerHTML = output + (loading ? '<p class="global-search-message">正在搜索历史记录…</p>' : '') +
    (error ? `<p class="global-search-message" role="alert">${esc(error)} ${btn('重试', 'global-search-retry', 'small')}</p>` : '') +
    (!output && !loading && !error ? `<p class="global-search-message">${query ? '没有找到匹配内容。试试名称、编号或更短的关键词。' : '可搜索任务标题、设备型号、成员姓名、关卡和社区内容。'}</p>` : '');
  const status = document.querySelector('#global-search-status');
  if (status) status.textContent = count ? `显示 ${count} 条结果` : loading ? '正在搜索' : query && !error ? '无匹配结果' : '';
}

async function loadGlobalSearch(page = 1) {
  const state = GLOBAL_SEARCH;
  const token = state.request;
  const generation = sessionGeneration;
  try {
    const params = new URLSearchParams({q: state.query, type: state.type, page: String(page)});
    const controller = state.controller = new AbortController();
    const data = await API.request('/search?' + params, {signal:controller.signal});
    if (token !== state.request || generation !== sessionGeneration) return;
    for (const [kind, group] of Object.entries(data.groups || {})) {
      if (!searchCanSee(kind)) continue;
      const previous = page > 1 ? state.remote[kind]?.items || [] : [];
      const seen = new Set(previous.map(item => item.id));
      state.remote[kind] = {items:[...previous, ...group.items.filter(item => !seen.has(item.id))], hasMore:group.hasMore};
    }
    state.page = page;
  } catch (error) {
    if (token === state.request && generation === sessionGeneration) state.error = error.message || '搜索失败，请重试';
  } finally {
    if (token === state.request && generation === sessionGeneration) {
      state.loading = false;
      renderGlobalSearch();
    }
  }
}

function beginGlobalSearch(value, type = GLOBAL_SEARCH.type) {
  const state = GLOBAL_SEARCH;
  clearTimeout(state.timer);
  state.controller?.abort();
  state.request++;
  state.query = searchText(value).slice(0,100);
  state.type = type;
  state.remote = {};
  state.error = '';
  state.page = 1;
  state.localLimit = 12;
  state.loading = CONFIG.mode === 'api' && !!state.query &&
    (type === 'all' ? Object.keys(SEARCH_TYPES).some(key => SEARCH_TYPES[key].remote && searchCanSee(key)) : !!SEARCH_TYPES[type]?.remote);
  if (state.loading) state.timer = setTimeout(loadGlobalSearch, 260);
  renderGlobalSearch();
  const results = document.querySelector('#global-search-results');
  if (results) results.scrollTop = 0;
}

function openGlobalSearch() {
  const dialog = searchDialog();
  if (!me() || !dialog || document.querySelector('#modal')?.open) return;
  if (dialog.open) { document.querySelector('#global-search-input')?.focus(); return; }
  dialog.innerHTML = `<div class="global-search-head"><h2 id="global-search-heading">全局搜索</h2>
    <button type="button" class="icon-btn" aria-label="关闭全局搜索" data-action="global-search-close">${icon('close')}</button></div>
    <form id="global-search-form" class="global-search-form" role="search">
      <label class="global-search-box">${icon('search')}<input type="search" id="global-search-input" autocomplete="off" maxlength="100" placeholder="搜索名称、编号或关键词" aria-label="关键词"></label>
      <select id="global-search-type" aria-label="内容类型">${options([['all','全部类型'],...Object.entries(SEARCH_TYPES).filter(([kind]) => searchCanSee(kind)).map(([kind,item]) => [kind,item.label])], 'all')}</select>
    </form>
    <p id="global-search-status" class="global-search-status" role="status"></p><div id="global-search-results" class="global-search-results"></div>`;
  dialog.showModal();
  dialog.addEventListener('close', () => {
    if (!dialog.open) globalSearchReset();
  }, {once:true});
  beginGlobalSearch('', 'all');
  document.querySelector('#global-search-input').focus();
}

async function openGlobalSearchHit(index) {
  const hit = GLOBAL_SEARCH.rows[index];
  if (!hit || !searchCanSee(hit.type)) return;
  globalSearchReset();
  if (hit.type === 'page') return go(hit.id);
  if (hit.type === 'announcement' || hit.type === 'news') {
    const item = CONFIG.mode === 'api'
      ? await API.request('/search/preview/' + hit.type + '/' + encodeURIComponent(hit.id))
      : {title:hit.title, body:(db.announcements || []).find(a => a.id === hit.id)?.content || hit.excerpt};
    const link = isHttpURL(item.url) ? `<a class="btn" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">打开原文</a>` : '';
    return modal(esc(item.title), `<article class="ann-body">${esc(item.body)}</article>`, '', null, link);
  }
  if (hit.type === 'notification') {
    if (CONFIG.mode !== 'api') return modal(esc(hit.title), `<p>${esc(hit.excerpt)}</p>`);
    const target = await API.request('/notifications/' + encodeURIComponent(hit.id) + '/target');
    return uxOpenTarget(target);
  }
  if (hit.type === 'member' && memberHomeAction(hit.id, '') === 'directory-open-profile') return openDirectoryProfile(hit.id);
  if (hit.type === 'member' || hit.type === 'task') return go(hit.type + '/' + hit.id);
  if (hit.type === 'forum') {
    if (view !== 'forum') go('forum');
    if (view === 'forum') return forumOpen(hit.id);
    return;
  }
  const destination = {
    asset:['assets', assetDetail], level:['levels', levelOpen],
    competition:['competitions', competitionDetail], loan:['loans', loanDetail], leave:['leaves', leaveDetail],
  }[hit.type];
  if (!destination) return;
  const [page, detail] = destination;
  if (view !== page) go(page);
  if (view === page) return detail(hit.id);
}

function globalSearchAction(type, button) {
  const state = GLOBAL_SEARCH;
  if (type === 'global-search-open') return openGlobalSearch();
  if (type === 'global-search-close') return searchDialog()?.close();
  if (type === 'global-search-hit') return openGlobalSearchHit(Number(button.dataset.id));
  if (type === 'global-search-type') {
    document.querySelector('#global-search-type').value = button.dataset.id;
    return beginGlobalSearch(state.query, button.dataset.id);
  }
  if (type === 'global-search-retry' || type === 'global-search-more') {
    if (state.loading) return;
    if (type === 'global-search-more' && !state.remote[state.type]?.hasMore) {
      state.localLimit += 12;
      return renderGlobalSearch();
    }
    state.error = '';
    state.loading = true;
    renderGlobalSearch();
    return loadGlobalSearch(state.type === 'all' || !state.remote[state.type] ? 1 : state.page + 1);
  }
}

document.addEventListener('input', event => {
  if (event.target.id === 'global-search-input' && !event.isComposing) beginGlobalSearch(event.target.value);
});
document.addEventListener('compositionend', event => {
  if (event.target.id === 'global-search-input') beginGlobalSearch(event.target.value);
});
document.addEventListener('change', event => {
  if (event.target.id === 'global-search-type') beginGlobalSearch(GLOBAL_SEARCH.query, event.target.value);
});
document.addEventListener('submit', event => {
  if (event.target.id !== 'global-search-form') return;
  event.preventDefault();
  document.querySelector('#global-search-hit-' + Math.max(0, GLOBAL_SEARCH.active))?.click();
});
document.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.key === 'Escape' && searchDialog()?.open) {
    event.preventDefault();
    globalSearchReset();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && me() && !document.querySelector('#modal')?.open) {
    event.preventDefault();
    openGlobalSearch();
  }
  if (event.target.id !== 'global-search-input' || !['ArrowDown','ArrowUp'].includes(event.key)) return;
  const count = GLOBAL_SEARCH.rows.length;
  if (!count) return;
  event.preventDefault();
  GLOBAL_SEARCH.active = (GLOBAL_SEARCH.active + (event.key === 'ArrowDown' ? 1 : GLOBAL_SEARCH.active < 0 ? 0 : -1) + count) % count;
  document.querySelector('.global-search-result.is-active')?.classList.remove('is-active');
  const active = document.querySelector('#global-search-hit-' + GLOBAL_SEARCH.active);
  active?.classList.add('is-active');
  active?.scrollIntoView({block:'nearest'});
  const status = document.querySelector('#global-search-status');
  if (status) status.textContent = `第 ${GLOBAL_SEARCH.active + 1} 条，共 ${count} 条 · ${GLOBAL_SEARCH.rows[GLOBAL_SEARCH.active].title}`;
});
