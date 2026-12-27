'use strict';
const PATHS = {
  trophy: 'M8 3h8v7a4 4 0 0 1-8 0V3ZM8 5H4v3a4 4 0 0 0 4 4M16 5h4v3a4 4 0 0 1-4 4M12 14v6M8 21h8',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.87M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  chip: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3',
  calendar: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2M8 14h2M14 14h2M8 18h2',
  swap: 'M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4',
  history: 'M3 11a9 9 0 1 1 2.5 7M3 4v7h7M12 7v5l3 2',
  user: 'M20 21a8 8 0 0 0-16 0M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4',
  chevron: 'm9 5 7 7-7 7',
  down: 'm6 9 6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  arrow: 'M5 12h14m-5-5 5 5-5 5',
  clock: 'M12 8v4l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  check: 'm5 12 4 4L19 6',
  star: 'm12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4L2.8 9.7l6.4-.9z',
  close: 'm6 6 12 12M6 18 18 6',
  logout: 'M9 4H4v16h5M9 12h12m-4-4 4 4-4 4',
  menu: 'M3 6h18M3 12h18M3 18h18',
  box: 'm3 7 9-5 9 5v10l-9 5-9-5V7Zm0 0 9 5 9-5M12 12v10M7 4l10 6',
  tool: 'm14 6 4 4M14 6a6 6 0 0 0-7 7l-5 5 4 4 5-5a6 6 0 0 0 7-7M14 6l4-4 4 4-4 4',
  wifi: 'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8 16a6 6 0 0 1 8 0M12 20h.01',
  file: 'M14 2H4v20h16V8l-6-6Zm0 0v6h6M8 13h8M8 17h6',
  book: 'M12 5c-3-2-6-2-10-1v16c4-1 7-1 10 1m0-16c3-2 6-2 10-1v16c-4-1-7-1-10 1V5Z',
  image: 'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm4 2.5h.01M5 19l4.5-6 3.5 4 2.5-3L20 15',
  refresh: 'M20 7a9 9 0 0 0-15-2L2 8m0-6v6h6M4 17a9 9 0 0 0 15 2l3-3m0 6v-6h-6',
  shield: 'm12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6l9-4Zm-4 10 3 3 5-6',
  pin: 'M12 22s-8-7-8-12a8 8 0 1 1 16 0c0 5-8 12-8 12zM12 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  task: 'M9 4h6v16H9zM3 9h6m0 6h6m6-6v12',
  chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  like: 'M7 10v12H3V10h4Zm0 0 4-8a3 3 0 0 1 3 3l-1 5h6a2 2 0 0 1 2 2.3l-1 7A3 3 0 0 1 17 22H7',
  bookmark: 'M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z',
  repost: 'm17 2 4 4-4 4M3 11V8a2 2 0 0 1 2-2h16M7 22l-4-4 4-4m14-1v3a2 2 0 0 1-2 2H3',
  reply: 'm9 6-6 6 6 6M3 12h11a7 7 0 0 1 7 7',
  edit: 'm16 3 5 5M4 16 16 4a3 3 0 0 1 4 4L8 20l-5 1 1-5Z',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  link: 'm10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 1 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  userplus: 'M16 21a7 7 0 0 0-14 0M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M19 8v6m-3-3h6',
  usercheck: 'M16 21a7 7 0 0 0-14 0M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0m3 4 2 2 4-5',
  flag: 'M4 22V3m0 1c5-4 9 4 16 0v11c-7 4-11-4-16 0',
  save: 'M5 3h12l4 4v14H3V3h2Zm2 0v6h10V3M7 21v-8h10v8',
  filter: 'M3 4h18l-7 8v7l-4 2v-9L3 4Z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v6h16v-6',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5',
  arrowleft: 'M19 12H5m6-6-6 6 6 6',
  send: 'm22 2-7 20-4-9L2 9 22 2Zm0 0L11 13',
  pause: 'M7 4h3v16H7zM14 4h3v16h-3z',
  play: 'm8 4 12 8-12 8V4Z',
  copy: 'M9 9h12v12H9V9ZM5 15H3V3h12v2',
  zoomin: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0M6 10h8m-4-4v8',
  zoomout: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0M6 10h8',
  expand: 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5',
  code: 'm8 7-5 5 5 5m8-10 5 5-5 5M14 4l-4 16',
  heading: 'M5 4v16M19 4v16M5 12h14',
  diagram: 'M9 2h6v5H9V2ZM2 17h6v5H2v-5Zm14 0h6v5h-6v-5ZM12 7v5M5 17v-5h14v5',
  bold: 'M6 3h7a4.5 4.5 0 0 1 0 9H6V3Zm0 9h8a4.5 4.5 0 0 1 0 9H6v-9Z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  quote: 'M3 5h7v8H5c0 3 2 4 4 5M14 5h7v8h-5c0 3 2 4 4 5',
  table: 'M3 3h18v18H3V3Zm0 6h18M9 3v18M3 15h18',
  at: 'M16 8v6a2 2 0 0 0 4 0v-3a8 8 0 1 0-3 6M16 11a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  mail: 'M3 4h18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 3.5V19h18V7.5l-6.4 5.2a3 3 0 0 1-5.2 0L3 7.5Z',
};
function icon(name, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${PATHS[name] || PATHS.chip}"/></svg>`;
}
// 品牌标「战术机甲」：48×48 徽章式标记（石墨灰底 + 白色多边形机甲头 + 琥珀斜切光带护目镜 + 右上天线）。
// 自带底色与渐变，与 PATHS 里 24×24 的线性图标不是一套体系，故单独渲染。
// 渐变 id 每次调用都不同，避免同页多处品牌标产生重复 id。
let _labMarkSeq = 0;
function labMark(cls = '') {
  const gid = 'labMarkBg' + ++_labMarkSeq;
  return `<svg class="${cls}" viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="4" y1="2" x2="44" y2="46"><stop offset="0" stop-color="#3A3F46"/><stop offset="1" stop-color="#1B1E23"/></linearGradient></defs><rect width="48" height="48" rx="13" fill="url(#${gid})"/><path d="M18 12.5H30L35 17.5V26.5L30.5 33.5H17.5L13 26.5V17.5Z" fill="#F4F5F7"/><path d="M13 24.6 35 22.6V26.5L30.5 33.5H17.5L13 26.5Z" fill="#D8DADD"/><path d="M13 20.6 35 18.6V22.6L13 24.6Z" fill="#22262B"/><path d="M15.2 21.2 32.8 19.7V22.5L15.2 24Z" fill="#E0A24A"/><path d="M24 12.6V19.4" stroke="#E0A24A" stroke-width="1.2" stroke-linecap="round" opacity=".5"/><path d="M20.5 29.8H27.5" stroke="#22262B" stroke-width="1.2" stroke-linecap="round" opacity=".25"/><path d="M30 12.6 33.6 8.7" stroke="#F4F5F7" stroke-width="1.5" stroke-linecap="round"/><circle cx="34.2" cy="8" r="1.7" fill="#E0A24A"/></svg>`;
}
function badge(s) {
  const colors = {
    报名中: 'green',
    进行中: 'blue',
    准备中: 'orange',
    未开放: 'purple',
    空闲: 'green',
    使用中: 'blue',
    忙碌: 'blue',
    请假: 'orange',
    离线: '',
    维修中: 'orange',
    已报废: '',
    待审批: 'orange',
    已通过: 'green',
    待发放: 'purple',
    待确认归还: 'purple',
    已归还: 'green',
    已拒绝: 'red',
    已撤销: '',
    待办: '',
    待审核: 'orange',
    逾期: 'red',
    已完成: 'green',
    已停用: '',
  };
  return `<span class="badge ${colors[s] || ''}">${esc(s)}</span>`;
}
// 头像配色按成员 id 稳定哈希：同一个人在任何页面/排序下颜色一致（此前用数组下标，快照重排会"换色"）。
// 兜底对象（如排行榜 {name}）没有 id 时退回按名字哈希，避免全员同色
function avatar(m) {
  const seedKey = String(m?.id || m?.name || '');
  const seed = seedKey ? [...seedKey].reduce((s, c) => s + c.charCodeAt(0), 0) : 0;
  return `<span class="avatar a${seed % 5}">${esc(m?.name?.slice(-2) || '未知')}</span>`;
}
function assetIcon(a) {
  return `<span class="hardware-icon ${a.category === '通信模块' ? 'comm' : a.category === '传感器' ? 'sensor' : ''}">${icon(a.category === '通信模块' ? 'wifi' : a.category === '调试工具' ? 'tool' : 'chip')}</span>`;
}
function btn(text, action, cls = '', extra = '') {
  return `<button type="button" class="btn ${cls}" data-action="${action}" ${extra}>${text}</button>`;
}
function empty(title = '暂无记录', description = '调整筛选条件，或新增一条记录。') {
  return `<div class="empty">${icon('box')}<strong>${title}</strong>${description}</div>`;
}
// 错误提示停留 8s 且带关闭键（报错看不完就消失等于没提示）；普通提示 4s。error 走 role=alert 强提醒
function toast(message, error = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' error' : '');
  el.textContent = message;
  const close = () => el.remove();
  document.querySelector('#toasts').append(el);
  setTimeout(close, error ? 8000 : 4000);
  // 关闭键只 enrich 真实 DOM：极简垫片（测试环境）的 createElement 没有 setAttribute/querySelector，
  // 抛错会打断调用方的异常流程 —— 降级为纯文本提示
  try {
    el.setAttribute('role', error ? 'alert' : 'status');
    el.innerHTML = `<span class="toast-msg"></span><button type="button" class="toast-close" aria-label="关闭提示">${icon('close')}</button>`;
    el.querySelector('.toast-msg').textContent = message;
    el.querySelector('.toast-close').addEventListener('click', close);
  } catch (e) { /* 垫片环境保持纯文本 */ }
}
function heading(title, subtitle, buttons = '', eyebrow = '') {
  return `<div class="page-heading"><div>${eyebrow ? `<div class="eyebrow">${eyebrow}</div>` : ''}<h1>${title}</h1><p>${subtitle}</p></div><div class="controls-wrap">${buttons}</div></div>`;
}
function statsCard(title, value, unit, ico, color, foot, view = '') {
  const inner = `<div class="stat-top"><span>${title}</span><span class="stat-icon ${color}">${icon(ico)}</span></div><div class="stat-value">${value}<small>${unit}</small></div><div class="stat-foot">${foot}</div>`;
  const clickable = view && can('page:' + view);
  return clickable
    ? `<button class="stat" data-action="nav" data-view="${view}" aria-label="查看${esc(title)}">${inner}</button>`
    : `<div class="stat">${inner}</div>`;
}
function options(values, selected = '', all = '') {
  return (
    (all ? `<option value="">${all}</option>` : '') +
    values
      .map((x) => {
        const [value, label] = Array.isArray(x) ? x : [x, x];
        return `<option value="${esc(value)}" ${selected === value ? 'selected' : ''}>${esc(label)}</option>`;
      })
      .join('')
  );
}
function toolbar(placeholder, statuses, groups = [], groupLabel = '分类') {
  return `<div class="toolbar"><div class="search-field">${icon('search')}<input aria-label="搜索" id="search" placeholder="${placeholder}" value="${esc(search)}"></div><select aria-label="状态筛选" id="filter">${options(statuses, filter, '全部状态')}</select>${groups.length ? `<select aria-label="${esc(groupLabel)}" id="group-filter">${options(groups, groupFilter, groupLabel==='排序'?'最近提交':'全部分类')}</select>` : ''}<button class="text-btn" data-action="clear-filter">重置筛选</button></div>`;
}
function paginate(items, perPage = PAGE_SIZE) {
  if(typeof uxSortItems==='function')items=uxSortItems(items);
  const size = typeof uxPageSize === 'function' ? uxPageSize(perPage) : perPage;
  const count = Math.max(1, Math.ceil(items.length / size));
  page = Math.max(1, Math.min(page, count));
  return { offset:(page-1)*size, size, rows: items.slice((page - 1) * size, page * size),
    footer: typeof uxPageFooter === 'function' ? uxPageFooter(items,size,count) : '' };
}
// 标签页切换（一屏放不下时按 tab 分区）：uiTab(id, [[key, label, fn], ...], initialKey)
const UI_TAB_FNS = Object.create(null);
const UI_TAB_STATE = Object.create(null);
function uiTab(id, items, initialKey) {
  UI_TAB_FNS[id] = items;
  if (!(id in UI_TAB_STATE)) UI_TAB_STATE[id] = initialKey || (items[0] && items[0][0]);
  return uiTabShell(id);
}
function uiTabRender(id) {
  const items = UI_TAB_FNS[id] || [];
  const active = UI_TAB_STATE[id];
  const hit = items.find(([k]) => k === active) || items[0];
  return hit ? hit[2]() : '';
}
function uiTabShell(id) {
  const items = UI_TAB_FNS[id] || [];
  const active = UI_TAB_STATE[id];
  return `<div class="tab-panel"><div class="view-tabs" role="tablist">${items
    .map(([k, label]) => `<button class="vt ${k === active ? 'active' : ''}" data-action="ui-tab" data-tabs="${id}" data-id="${k}" role="tab" aria-selected="${k === active}">${label}</button>`)
    .join('')}</div><div class="tab-body" id="tab-body-${id}">${uiTabRender(id)}</div></div>`;
}
function switchUiTab(button) {
  if(typeof uxConfirmPageLeave==='function'&&!uxConfirmPageLeave())return;
  const id = button.dataset.tabs;
  if (!id || !UI_TAB_FNS[id]) return;
  UI_TAB_STATE[id] = button.dataset.id;
  const body = document.querySelector(`#tab-body-${id}`);
  if (body) body.innerHTML = uiTabRender(id);
  document.querySelectorAll(`[data-action="ui-tab"][data-tabs="${id}"]`).forEach((b) => {
    const on = b.dataset.id === UI_TAB_STATE[id];
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  if(typeof uxPageFingerprint==='function')UX.pageBaseline=uxPageFingerprint();
}
function details(entries) {
  return `<dl class="detail-grid">${entries.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v ?? '—')}</dd></div>`).join('')}</dl>`;
}
function field(label, name, value = '', type = 'text', extra = '') {
  if (typeof type === 'number') {
    extra = `maxlength="${type}" ${extra}`.trim();
    type = 'text';
  }
  return control(label, name, `<input id="f-${name}" name="${name}" type="${type}" value="${esc(value)}" ${fieldAttrs(label, extra)}>`);
}
function selectField(label, name, values, selected = '') {
  return control(label, name, `<select id="f-${name}" name="${name}">${options(values, selected)}</select>`);
}
function area(label, name, value = '', extra = '') {
  return control(label, name, `<textarea id="f-${name}" name="${name}" ${fieldAttrs(label, extra)}>${esc(value)}</textarea>`, true);
}
let modalSubmit = null;
function modal(title, body, submit = '', callback = null, footer = '') {
  const d = document.querySelector('#modal');
  if (d.open && typeof uxConfirmClose === 'function' && !uxConfirmClose()) return;
  if (d.open) d.close();
  d.classList?.remove('review-dialog');
  modalSubmit = callback;
  d.innerHTML = `<div class="modal-header"><h2 id="modal-title">${title}</h2><button type="button" class="icon-btn" data-action="modal-close" aria-label="关闭弹窗">${icon('close')}</button></div><form id="modal-form"><div class="modal-body">${body}<div class="form-error" id="modal-error" role="alert"></div></div><div class="modal-footer">${footer}${btn(submit ? '取消' : '关闭', 'modal-close')}${submit ? `<button type="submit" class="btn primary">${submit}</button>` : ''}</div></form>`;
  d.showModal();
  messageObserve();
  if (typeof uxPrepareModal === 'function') uxPrepareModal();
}
async function save(path, payload, callback, message = '已保存') {
  await API.mutate(path, payload, callback);
  document.querySelector('#modal').close();
  render();
  // 会话过期时 API.mutate 内部 401 已切回登录页，不能再弹"已保存"
  if (me()) toast(message);
}
function confirmation(title, description, path, payload, callback, label = '确认') {
  modal(title, `<p style="line-height:1.9;font-size:13px">${esc(description)}</p>`, label, () => save(path, payload, callback, '操作成功'));
}
function memberCard(m) {
  return `<button class="member-card" data-action="member-detail" data-id="${m.id}"><div class="row" style="gap:9px">${avatar(m)}<div><strong>${esc(m.name)}</strong><small>${roleLabel(m)}</small></div></div><div class="member-card-bottom">${badge(memberStatus(m))}<span>${esc(m.group)}</span></div></button>`;
}

function recordButton(label, action, id) {
  const neutral = /^(详情|查看|查看赛程)/.test(label) ? ' muted-text' : '';
  return `<button class="text-btn${neutral}" data-action="${action}" data-id="${esc(id)}">${label}</button>`;
}
function dataTable(p, columns, row, emptyText = []) {
  return `<div class="table-wrap"><table class="data-table"><thead><tr>${columns.map((label) => `<th>${label}</th>`).join('')}</tr></thead><tbody>${p.rows
    .map(
      (item) =>
        `<tr>${row(item)
          .map((cell,index) => (Array.isArray(cell) ? `<td data-label="${esc(columns[index])}" ${cell[1]}>${cell[0]}</td>` : `<td data-label="${esc(columns[index])}">${cell}</td>`))
          .join('')}</tr>`,
    )
    .join('')}</tbody></table>${p.rows.length ? '' : empty(...emptyText)}</div>${p.footer}`;
}

function control(label, name, input, full = false) {
  return `<div class="field${full ? ' full' : ''}"><label for="f-${name}">${label}</label>${input}</div>`;
}
function fieldAttrs(label, extra) {
  const attrs = typeof extra === 'number' ? `maxlength="${extra}"` : extra;
  return (label.endsWith('*') && !/\brequired\b/.test(attrs) ? 'required ' : '') + attrs;
}

function stack(title, subtitle) {
  return `<strong>${esc(title)}</strong><small>${esc(subtitle)}</small>`;
}

// 中文输入法合成期间不重绘输入框；确认输入后再刷新结果。
let searchComposing = false,
  searchTimer = null;
function applySearch(input) {
  if (!input || input.id !== 'search') return;
  search = input.value;
  const position = input.selectionStart;
  page = 1;
  const content = document.querySelector('#content');
  if (!content) return;
  content.innerHTML = renderView();
  const replacement = document.querySelector('#search');
  if (replacement) {
    replacement.focus();
    replacement.setSelectionRange(position, position);
  }
}
document.addEventListener('compositionstart', (e) => {
  if (e.target.id === 'search') {
    searchComposing = true;
    clearTimeout(searchTimer);
  }
});
document.addEventListener('compositionend', (e) => {
  if (e.target.id === 'search') {
    searchComposing = false;
    clearTimeout(searchTimer);
    applySearch(e.target);
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'search' || e.isComposing || searchComposing) return;
  clearTimeout(searchTimer);
  const input = e.target;
  searchTimer = setTimeout(() => {
    if (input.isConnected) applySearch(input);
  }, 180);
});
function syncNavigationAccessibility() {
  const aside = document.querySelector('.sidebar');
  if (!aside) return;
  const mobile = window.matchMedia('(max-width:700px)').matches,
    open = !!aside.classList?.contains('open');
  aside.inert = mobile && !open;
  const trigger = document.querySelector('[data-action="menu"]');
  if (trigger && typeof trigger.setAttribute === 'function') trigger.setAttribute('aria-expanded', String(open));
  if (!mobile) {
    aside.classList?.remove('open');
    document.querySelector('.overlay')?.classList?.remove('open');
  }
}
function setMobileMenu(open) {
  document.querySelector('.sidebar')?.classList.toggle('open', open);
  document.querySelector('.overlay')?.classList.toggle('open', open);
  syncNavigationAccessibility();
  if (open) document.querySelector('.nav button.active')?.focus();
  else document.querySelector('[data-action="menu"]')?.focus();
}
window.addEventListener('resize', syncNavigationAccessibility);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.querySelector('.sidebar.open')) setMobileMenu(false);
});
document.addEventListener('change', (e) => {
  if (e.target.id !== 'show-new-password') return;
  for (const name of ['newPassword', 'confirmPassword']) {
    const input = document.querySelector(`[name="${name}"]`);
    if (input) input.type = e.target.checked ? 'text' : 'password';
  }
});
function memberStatusSummary() {
  const active = db.members.filter((m) => m.active),
    // 已移除（软删除）的成员不计入「全部成员」，与列表默认口径一致（可在「已移除」筛选里查看恢复）
    visible = db.members.filter((m) => !m.removed),
    counts = countStatuses(active, memberStatus);
  return `<div class="member-status-summary">${[
    ['', '全部成员', visible.length, 'users'],
    ['空闲', '当前空闲', counts['空闲'] || 0, 'check'],
    ['忙碌', '正在忙碌', counts['忙碌'] || 0, 'chip'],
    ['请假', '请假中', counts['请假'] || 0, 'calendar'],
  ]
    .map(
      ([value, label, count, ico]) =>
        `<button class="member-status-tile ${filter === value ? 'selected' : ''}" data-action="member-quick-filter" data-value="${value}" aria-pressed="${filter === value}"><span class="stat-icon ${value === '空闲' ? 'green' : value === '请假' ? 'orange' : ''}">${icon(ico)}</span><span><small>${label}</small><b>${count}<i>人</i></b></span>${icon('chevron')}</button>`,
    )
    .join('')}</div>`;
}

// 一组同源字段只声明名称与约束，取值、必填和 HTML 转义共用 field。
function fields(record, spec) {
  return Object.entries(spec)
    .map(([name, [label, ...attrs]]) => field(label, name, record?.[name] || '', ...attrs))
    .join('');
}
