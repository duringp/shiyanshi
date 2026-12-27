'use strict';
// 关卡系统前端：技能进度图 + 关卡网格 + 详情（任务/通关墙/提交/审核/配置）。
// 数据来自 workspace 的 levels（快照）+ /levels/<id>/detail（详情）。

const LEVEL_CHAINS = ['51单片机', '物联网', '电赛', '无人机', '嵌入式', '其他'];
const LEVEL_STATUS = [['open', '开放'], ['closed', '已关闭']];
let _levelDetail = null;
let _levelDetailPending = false;

// 流程画布交互状态（全局场景，声明置于顶部避免 TDZ 问题）
let _drag = null;          // {mode, id, startX, startY, ox, oy, moved}
let _connDraft = null;     // 拖拽连线中的预览线 {fromId, x, y}
let _justDragged = false;  // 拖拽结束后抑制紧随其后的点击
let _sinkUntil = 0;        // 手势结束后吞掉点击的时间窗（毫秒时间戳）

const _murl = (u) => (u || '').startsWith('/') ? u : '/' + (u || '#');
const _isImg = (a) => /\.(jpg|jpeg|png|gif|webp|avif)$/i.test((a && (a.name || a.url)) || '');
const _isVid = (a) => /\.(mp4|mov)$/i.test((a && (a.name || a.url)) || '');

// ── 技能关卡选关路径（技能线 tab + 节点进阶图）──

let _levelChain = '';
let levelListMode = null;
function levelListHTML() {
  const entries = _chainList().slice().sort((a,b)=>(a.order||0)-(b.order||0));
  return `<ol class="level-list">${entries.map((l,i)=>{
    const state = l.status === 'closed' ? '已关闭' :
      ({done:'已通过', passed:'已通过', pending:'待审核', rejected:'待补交'}[l.my?.status] || '可挑战');
    return `<li><button data-action="level-open" data-id="${esc(l.id)}"><span class="lv-index">${String(i+1).padStart(2,'0')}</span><span><small>${esc(l.chapter || l.chain)}</small><strong>${esc(l.title)}${messageTargetBadge('level',l.id)}${l.my?.id?messageTargetBadge('level_submission',l.my.id):''}</strong></span><span>${state} ${icon('chevron')}</span></button></li>`;
  }).join('')}</ol>`;
}
let _lvFlowDirty = false;      // 画布是否有未保存的拖拽/连线改动
let _flowEdit = false;         // 是否处于编辑模式（可拖拽/连线/加节点）
const _flowPos = {};           // id -> {x,y}（拖拽暂存，保存时才落库）

function _chainList() {
  return (db.levels || []).filter((l) => l.chain === _levelChain);
}

function _lvNode(id) {
  return (db.levels || []).find((l) => l.id === id) || null;
}

let _progressRows = null;
let _progressOpen = false;
let _progressLevel = "";
let _progressPending = false;
let _progressError = '';
let _progressRequest = 0;
let _progressTask = null;
function levelsPage() {
  if (me()?.role === 'assess' && typeof recruitPushBind === 'function') recruitPushBind();
  if (_progressOpen) return levelProgressPage();
  const canManage = can('action:level.manage');
  const chains = [...new Set((db.levels || []).map((l) => l.chain))];
  if (!_levelChain || !chains.includes(_levelChain)) _levelChain = chains[0] || '';
  const tabs = chains.length
    ? `<div class="view-tabs" role="tablist">${chains.map((c) => `<button class="vt ${_levelChain === c ? 'active' : ''}" data-action="level-chain" data-id="${esc(c)}" role="tab" aria-selected="${_levelChain === c}">${esc(c)}</button>`).join('')}</div>`
    : '';
  const actions = ((canManage || can('action:level.review')) ? btn('学员完成情况', 'level-progress') : '') + (canManage ? btn(`${icon('play')} 默认示例视频`, 'level-demo-default') + btn(`${icon('plus')} 新建关卡`, 'level-new', 'primary') : '') + (can('action:level.review') ? btn(`${icon('shield')} 审核`, 'level-review-center') : '');
  const listMode = !_flowEdit && (levelListMode ?? window.matchMedia('(max-width: 900px)').matches);
  const switchLayout = !_flowEdit && chains.length ? btn(listMode?'查看地图':'关卡列表','lv-layout-switch','small') : '';
  const meta = `<div class="chain-meta">${switchLayout}<span class="large">${esc(_levelChain)}</span><small class="muted">已通过 ${_chainList().filter((l) => l.my && ['passed', 'done'].includes(l.my.status)).length} / ${_chainList().length} 关</small></div>`;
  const block = levelSubmissionBlock();
  const howTo = block
    ? '可先查看任意开放关卡的题目。打开关卡详情可查看当前提交状态。'
    : '选择技能方向，任意开放关卡均可查看要求并提交作品，无需先通过上一关。';
  return `<div class="page-fit">${heading(memberMode()?'技能挑战':'技能关卡', `${canManage?'管理关卡连线与布局。连线表示建议学习顺序，不限制上传。':howTo}当前技能线：${esc(_levelChain)||'—'}`, actions, 'LEVELS / 技能关卡')}${tabs}${meta}${!canManage?memberLevelGuide(block):''}<div class="level-map-wrap${listMode?' is-list':''}">${_levelChain ? (listMode ? levelListHTML() : flowCanvas()) : empty('暂无技能线', '管理员发布关卡后这里会出现进阶路径。')}</div></div>`;
}

// 卡片静态口径：宽 150、高 88（外部流经 margin-left）
const LV_W = 150, LV_H = 76;

function _lvPos(l) {
  return _flowPos[l.id] || { x: l.posX || 0, y: l.posY || 0 };
}

// 四边占位坐标（连线的起终点用卡片中心，表现为视觉上的圆点）
function _lvPort(l, side) {
  const p = _lvPos(l);
  const cx = p.x + LV_W / 2, cy = p.y + LV_H / 2;
  return {
    T: [cx, p.y], B: [cx, p.y + LV_H], L: [p.x, cy], R: [p.x + LV_W, cy],
  }[side];
}

function flowCanvas() {
  const list = _chainList();
  if (!list.length) return empty('该技能线暂无关卡', '管理员发布关卡后即可开始进阶。');
  const canManage = can('action:level.manage');
  // 画布尺寸：按每个节点的坐标 + 卡片尺寸计算，右下留白
  const xs = list.map((l) => _lvPos(l).x), ys = list.map((l) => _lvPos(l).y);
  const W = Math.max(720, Math.max(...xs) + LV_W + 40), H = Math.max(460, Math.max(...ys) + LV_H + 40);

  const nodes = list.map((l) => {
    const p = _lvPos(l);
    const flags = messageTargetBadge('level',l.id)+(l.my?.id?messageTargetBadge('level_submission',l.my.id):'');
    const doneSt = l.my && ['passed', 'done'].includes(l.my.status);
    const cls = doneSt ? 'done' : l.my && l.my.status === 'pending' ? 'pending' : l.status === 'closed' ? 'lock' : 'active';
    if (!canManage) {
      return `<button class="lv-flow-node ${cls}" data-action="level-open" data-id="${esc(l.id)}" data-lvid="${esc(l.id)}" style="left:${p.x}px;top:${p.y}px" title="${esc(l.title)}">
        <span class="n-cap">${esc(l.title)}${flags}</span><span class="n-sub">${l.status === 'closed' ? '已关闭' : l.chapter}</span><i class="chp chp-${l.chapter}"></i></button>`;
    }
    // 管理态 + 编辑态才显示四边端口；查看态不渲染端口（消除误点）
    // L/R 表示链路的前后关系（L=前置，R=后续），T/B 只用于换方向新建
    const prevLv = _lvNode(l.requirePassId);
    const nextLv = _lvNode(l.flowNextId);
    const portBtn = (side, show, title) =>
      `<span class="lv-port lv-port${side} ${show ? 'minus' : 'add'}" data-flow-side="${side}" data-id="${esc(l.id)}" data-flow-action="${show ? 'del' : 'add'}" title="${esc(title)}">${show ? '−' : '＋'}</span>`;
    const ports = (_flowEdit && canManage)
      ? `${portBtn('L', !!prevLv, prevLv ? `断开前置「${prevLv.title}」` : '在左侧新建前置关卡')}
         ${portBtn('T', false, '在上方新建前置关卡')}
         ${portBtn('B', false, '在下方新建后续关卡')}
         ${portBtn('R', !!nextLv, nextLv ? `断开后续「${nextLv.title}」` : '在右侧新建后续关卡')}`
      : '';
    return `<button class="lv-flow-node ${cls}${_flowEdit ? ' edit' : ''}" data-action="level-open" data-id="${esc(l.id)}" data-lvid="${esc(l.id)}" style="left:${p.x}px;top:${p.y}px" title="${esc(l.title)}">
      ${ports}
      <span class="n-cap">${esc(l.title)}${flags}</span><span class="n-sub">${l.status === 'closed' ? '已关闭' : l.chapter}</span><i class="chp chp-${l.chapter}"></i>${nextLv ? '<i class="lv-nextdot"></i>' : ''}</button>`;
  }).join('');

  const editbar = canManage
    ? `<div class="lv-flow-tools">${btn(_flowEdit ? '完成' : '编辑布局', 'lv-flow-toggle', _flowEdit ? 'primary' : '')}${_flowEdit ? `${btn('重排', 'lv-flow-auto')}${_lvFlowDirty ? btn('保存布局', 'lv-flow-save', 'primary') : ''}` : ''}</div>`
    : '';
  return `<div class="lv-flow${_flowEdit ? ' editing' : ''}">
    ${editbar}
    ${_flowEdit ? `<div class="lv-flow-hint">${icon('move')} 拖动卡片调整位置 · 拖动卡片右侧圆点拖到另一张卡片，形成「本关 → 下一关」的顺序 · ＋ 在对应方向新建关卡（左/上=前置，右/下=后续，自动连线） · − 断开已有连线</div>` : ''}
    <div class="lv-flow-canvas" style="width:${W}px;height:${H}px">
      <svg class="lv-flow-edges" width="${W}" height="${H}"><defs><marker id="arrowLvF" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="#7c8aa5"/></marker></defs>${_lvEdges()}${_connLine()}</svg>
      <div class="lv-flow-nodes">${nodes}</div>
    </div>
  </div>`;
}

// ── 画布交互：卡片拖动 / 圆点连线 / 定点新增 ──
const _DRAG_BIND = (e) => {
  const t = e.target;
  const port = t.closest('.lv-port');
  const node = t.closest('.lv-flow-node');
  if (!node) return;
  if (!_flowEdit) return;      // 查看模式不干预，点击卡片照常打开详情
  const lv = _lvNode(node.dataset.id);
  if (!lv) return;
  _justDragged = false;        // 新一轮手势开始，允许后续点击（消除拖拽后的误抑制）
  _drag = { id: lv.id, startX: e.clientX, startY: e.clientY, moved: false };
  if (port) {
    _drag.mode = 'conn';
    _connDraft = { fromId: lv.id, x: e.clientX, y: e.clientY };
  } else {
    _drag.mode = 'move';
    _drag.ox = _lvPos(lv).x;
    _drag.oy = _lvPos(lv).y;
  }
  document.addEventListener('pointermove', _flowMove, { passive: false });
  document.addEventListener('pointerup', _flowUp);
  document.addEventListener('pointercancel', _flowCancel);
};

function _flowCanvasPoint(clientX, clientY) {
  const c = document.querySelector('.lv-flow-canvas');
  if (!c) return { x: 0, y: 0 };
  const r = c.getBoundingClientRect();
  return { x: clientX - r.left + c.scrollLeft, y: clientY - r.top + c.scrollTop };
}

function _flowMove(e) {
  if (!_drag) return;
  e.preventDefault();
  if (Math.abs(e.clientX - _drag.startX) + Math.abs(e.clientY - _drag.startY) < 5) return;
  _drag.moved = true;
  if (_drag.mode === 'conn' && _connDraft) {
    const p = _flowCanvasPoint(e.clientX, e.clientY);
    _connDraft.x = p.x; _connDraft.y = p.y;
    _renderEdges();
  } else if (_drag.mode === 'move') {
    const dx = e.clientX - _drag.startX, dy = e.clientY - _drag.startY;
    const p = { x: Math.max(0, _drag.ox + dx), y: Math.max(0, _drag.oy + dy) };
    _flowPos[_drag.id] = p;
    _lvFlowDirty = true;
    const el = document.querySelector(`.lv-flow-node[data-lvid="${_drag.id}"]`);
    if (el) { el.style.left = p.x + 'px'; el.style.top = p.y + 'px'; }
    _renderEdges();
  }
}

function _flowUp(e) {
  if (!_drag) return;
  if (_drag.moved && _drag.mode === 'conn' && _connDraft) {
    const t = document.elementFromPoint(e.clientX, e.clientY);
    const target = t && t.closest ? t.closest('.lv-flow-node') : null;
    if (target && target.dataset.id !== _drag.id) {
      levelConnect(_drag.id, target.dataset.id); // 连线：拖拽起点成为落点关卡的前置
    }
    _connDraft = null;
  }
  _cleanDrag();
}

function _flowCancel() { _connDraft = null; _cleanDrag(); }

let _justDraggedTimer = 0;
function _cleanDrag() {
  if (_drag && _drag.moved) {
    _justDragged = true;
    // 拖拽结束的短窗口内吞掉全部后续点击（含浏览器合成出的双击第二击）
    _sinkUntil = Date.now() + 250;
  }
  const redraw = _drag && _lvFlowDirty;
  _drag = null;
  document.removeEventListener('pointermove', _flowMove);
  document.removeEventListener('pointerup', _flowUp);
  document.removeEventListener('pointercancel', _flowCancel);
  if (redraw) render();
}

// 边：前置 → 后续（箭头指向下一关）；同一前置的多个后续在源头纵向错位
function _lvEdges() {
  const list = _chainList();
  const fan = {};
  list.forEach((l) => { if (l.requirePassId && _lvNode(l.requirePassId)) (fan[l.requirePassId] = fan[l.requirePassId] || []).push(l.id); });
  return list.filter((l) => l.requirePassId && _lvNode(l.requirePassId)).map((l) => {
    const p = _lvNode(l.requirePassId);
    const kids = fan[l.requirePassId] || [];
    const idx = Math.max(0, kids.indexOf(l.id));
    const spread = Math.min(24, Math.max(0, (kids.length - 1) * 12));
    const off = spread === 0 ? 0 : -spread / 2 + (spread * idx) / (kids.length - 1);
    const a = _lvPort(p, 'R');
    const b = _lvPort(l, 'L');
    b[1] += off;
    const meDone = l.my && ['passed', 'done'].includes(l.my.status);
    const green = meDone && p.my && ['passed', 'done'].includes(p.my.status);
    const cx = (a[0] + b[0]) / 2;
    return `<path d="M${a[0]} ${a[1]} C${cx} ${a[1]}, ${cx} ${b[1]}, ${b[0]} ${b[1]}" fill="none" style="stroke:${green ? 'var(--green)' : '#7c8aa5'}" stroke-width="2.5" opacity="${meDone ? 1 : .8}" stroke-dasharray="${green ? '0' : '6 4'}" marker-end="url(#arrowLvF)" stroke-linecap="round"/>`;
  }).join('');
}

function _renderEdges() {
  const svg = document.querySelector('.lv-flow-edges');
  if (!svg) return;
  const W = svg.getAttribute('width') || 720, H = svg.getAttribute('height') || 460;
  svg.innerHTML = `<defs><marker id="arrowLvF" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto"><path d="M0 0 L9 4.5 L0 9 Z" fill="#7c8aa5"/></marker></defs>${_lvEdges()}${_connLine()}`;
}

// 新建关卡（含方向默认位置）＋ 自动连线：左/上=成为本关的前置，右/下=成为本关的后续
function _levelNewAt(side, id) {
  const lv = _lvNode(id);
  if (!lv) return;
  const p = _lvPos(lv);
  let x = p.x, y = p.y;
  if (side === 'R') x = p.x + LV_W + 26;
  else if (side === 'B') y = p.y + LV_H + 26;
  else if (side === 'L') x = Math.max(0, p.x - LV_W - 26);
  else if (side === 'T') y = Math.max(0, p.y - LV_H - 26);
  // 目标格若已被同链其他卡片占用，向下逐格避让，避免新建卡与已有卡重叠
  const taken = (tx, ty) => _chainList().some((o) => {
    const q = _lvPos(o);
    return Math.abs(q.x - tx) < LV_W / 2 && Math.abs(q.y - ty) < LV_H / 2;
  });
  for (let i = 0; i < 20 && taken(x, y); i++) y += LV_H + 26;
  _flowEdit = true;
  const asPrev = side === 'L' || side === 'T';
  levelForm(null, {
    x, y, chain: lv.chain, chapter: lv.chapter,
    // 作为前置：承接本关原有的前置，创建后再把本关接到新关之后
    linkTo: asPrev ? (lv.requirePassId || '') : lv.id,
    prevOf: asPrev ? lv.id : '',
  });
}

// 拖拽连线：from → target（from 成为 target 的前置）
function levelConnect(fromId, targetId) {
  return API.request(`/levels/${targetId}/connect`, { method: 'POST', body: JSON.stringify({ targetId: fromId }) })
    .then(() => { _levelDetail = null; return API.load(); })
    .then(() => { render(); toast('已连接'); })
    .catch((err) => { toast(err && err.message ? err.message.replace('Bad Request: ', '') : '连线失败', true); });
}

function _flowLayoutAuto() {
  // 清除临时摆放后请求后端自动布局（重排 = 重置坐标）
  return API.request('/levels/positions', {
    method: 'POST',
    body: JSON.stringify({ positions: (db.levels || []).map((l) => ({ id: l.id, x: 0, y: 0 })) }),
  }).then(() => { Object.keys(_flowPos).forEach((k) => delete _flowPos[k]); return API.load(); }).then(() => { render(); toast('已重排，保存后生效'); });
}

function _flowSave() {
  const items = Object.entries(_flowPos).map(([id, p]) => ({ id, x: p.x, y: p.y }));
  if (!items.length) { toast('没有需要保存的改动'); return; }
  API.request('/levels/positions', { method: 'POST', body: JSON.stringify({ positions: items }) })
    .then(() => { _lvFlowDirty = false; Object.keys(_flowPos).forEach((k) => delete _flowPos[k]); return API.load(); })
    .then(() => { render(); toast('布局已保存'); });
}

function _connLine() {
  if (!_connDraft) return '';
  const f = _lvNode(_connDraft.fromId);
  if (!f) return '';
  const [x1, y1] = _lvPort(f, 'R');
  const x2 = _connDraft.x, y2 = _connDraft.y;
  const cx = (x1 + x2) / 2;
  return `<path d="M${x1} ${y1} C${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" fill="none" style="stroke:var(--blue-600)" stroke-width="2" stroke-dasharray="5 4" opacity=".85" stroke-linecap="round" marker-end="url(#arrowLvF)"/>`;
}

function levelStatusChip(s) {
  return { pending: badge('待审核'), pass: badge('已通过'), done: badge('已通过'), reject: badge('未通过') }[s] || '';
}

// ── 详情 ──

function ensureLevelDetail(lid) {
  if (_levelDetail?.level?.id === lid) return Promise.resolve(true);
  const generation=sessionGeneration;
  const current=()=>_levelDetailWanted===lid && sessionGeneration===generation;
  _levelDetail = null;
  _levelDetailPending = true;
  return Promise.resolve()
    .then(() => (CONFIG.mode === 'api' ? API.request(`/levels/${lid}/detail`) : { level: findLevel(lid) || null, wall: [], tasks: [] }))
    .then((d) => { if(!current())return false; _levelDetail = d;return d.level?.id===lid; })
    .catch((err) => { if(current())_levelDetail = { level: null, error: err.message };return false; })
    .finally(() => { if(current())_levelDetailPending = false; });
}

// 快速连点不同关卡时的竞态：只渲染最后想看的那个（_levelDetailWanted），
// 旧关卡的在飞请求完成后检查目标是否已变，变了就让位给新目标
let _levelDetailWanted = null;
function levelOpen(lid) {
  _levelDetailWanted = lid;
  modal('关卡详情', `<div class="empty">${icon('clock')}加载中…</div>`, '', null, '');
  return ensureLevelDetail(lid).then(loaded => {
    if (_levelDetailWanted!==lid || !document.querySelector('#modal')?.open) return false;
    if(!loaded && !_levelDetail?.error) return false;
    levelDetailModal(lid);
    return loaded;
  });
}

function _wallBox(w) {
  const img = (w.media || []).filter(_isImg).slice(0, 3);
  const vids = (w.media || []).filter(_isVid).slice(0, 1);
  const thumbs = img.map((m) => `<button class="media-img" data-action="task-lightbox" data-url="${esc(_murl(m.url))}" >${uxThumbnail(_murl(m.url),m.name||'作品图片')}</button>`).join('');
  return `<div class="wall-box"><div class="row"><strong>${esc(w.memberName)}</strong><small class="muted">${w.score} 分${w.featured ? ' · 精选' : ''}${w.firstPass ? ' · 首次通过' : ''}</small></div><div class="wall-media">${thumbs}${vids.map((m) => `<video class="lv-video" src="${esc(_murl(m.url))}" controls preload="none" ${m.poster?`poster="${esc(_murl(m.poster))}"`:''} playsinline title="${esc(m.name || '')}"></video>`).join('')}</div>${w.opinion ? `<small class="muted">${esc(w.opinion)}</small>` : ''}</div>`;
}

// 附件条目：图片走灯箱、视频可播放、其余（Keil 工程 zip / pdf）给可点的下载条目。
// 此前只渲染图片与视频，学生交的工程包在界面上完全不出现。
function _fileChip(m) {
  const url = esc(_murl(m.url));
  if (_isImg(m)) {
    return `<button class="media-img" data-action="task-lightbox" data-url="${url}" title="${esc(m.name || '')}">${uxThumbnail(_murl(m.url),m.name||'作品图片')}</button>`;
  }
  if (_isVid(m)) {
    // 审核/通过墙里的播放器：固定成可操作的尺寸。原来只给 64px 高，
    // 竖屏视频（手机拍摄 720×1280）会被压成 36px 宽，控制条根本点不到。
    // 单件审核预载元数据。通关墙的多个视频由 _wallBox 按需加载。
    return `<video class="lv-video" src="${url}" controls preload="metadata" ${m.poster?`poster="${esc(_murl(m.poster))}"`:''} playsinline title="${esc(m.name || '')}"></video>`;
  }
  return `<a class="lv-file-chip" href="${url}" target="_blank" rel="noopener" title="${esc(m.name || '')}">${icon('file')}<span>${esc(m.name || '附件')}</span></a>`;
}

// 提交时附带的文件列表（没有附件返回空串）
function _fileRow(media) {
  return (media && media.length) ? `<div class="wall-media">${media.map(_fileChip).join('')}</div>` : '';
}

function levelSubmissionBlock() {
  const a = typeof myAssessment === 'function' ? myAssessment() : null;
  const isCandidate = me()?.role === 'assess';
  if (!a) return isCandidate ? '未找到考核记录，请联系负责人确认领板后再提交作品' : '';
  const now = serverNow().getTime();
  const start = Date.parse(a.startedAt);
  const end = Date.parse(a.deadline);
  if (a.status === '未通过') return '本次考核已结束，无法再提交作品';
  if (a.status === '已超时' || (a.status === '进行中' && end <= now)) {
    return '考核已截止，无法再提交作品。如需补做，请联系负责人延期';
  }
  if (isCandidate && (!['进行中', '已通过'].includes(a.status) || !Number.isFinite(start) || start > now || !Number.isFinite(end))) {
    return '请领取开发板并由管理员确认领板后，再提交关卡作品';
  }
  return '';
}

function levelDetailModal(lid) {
  _levelDetailWanted = lid;
  if (_levelDetailPending) {
    modal('关卡详情', `<div class="empty">${icon('clock')}加载中…</div>`, '', null, '');
    return;
  }
  if (_levelDetail?.error) {
    modal('关卡加载失败', `<div class="notice">${esc(_levelDetail.error)}</div>`, '', null, btn('重试', 'level-retry', '', `data-id="${esc(lid)}"`));
    return;
  }
  if (!_levelDetail || _levelDetail.level?.id !== lid) {
    levelOpen(lid);
    return;
  }
  const { level, wall = [], tasks = [], error } = _levelDetail;
  if (!level) {
    modal('关卡详情', `<p class="muted">${esc(error || '关卡不存在')}</p>`, '', null, '');
    return;
  }
  const canManage = can('action:level.manage');
  const canReview = can('action:level.review');
  const mine = level.my;
  // Learning order does not gate submissions; closed levels/assessments still do.
  const block = levelSubmissionBlock();
  const submitBtn = !block && level.status === 'open' && (!mine || mine.status === 'rejected' || mine.status === 'pending')
    ? (mine ? (mine.status === 'pending' ? '' : btn('重新提交', 'level-submit', 'primary', `data-id="${level.id}"`)) : btn('提交完成成果', 'level-submit', 'primary', `data-id="${level.id}"`))
    : '';
  const closedBox = block
    ? `<section class="lv-sec"><div class="notice">${esc(block)}。</div></section>`
    : '';
  const infoRows = [
    ['技能线', level.chain],
    ['章节', level.chapter],
    ['满分', `${level.scoreLimit} 分`],
    ['通过人数', `${level.passedCount} 人`],
    ['审核人', level.reviewers.map((r) => r.name).join('、') || '具有关卡审核权限的负责人'],
    ['状态', level.status === 'open' ? '开放中' : '已关闭'],
  ];
  const briefBox = level.description
    ? `<section class="lv-sec"><div class="sub-head"><strong>题目要求</strong><small>${esc(level.chapter)} · 满分 ${level.scoreLimit}</small></div>${level.description.length>200 ? `<details class="record-history"><summary>展开完整要求</summary><div class="lv-brief">${esc(level.description)}</div></details>` : `<div class="lv-brief">${esc(level.description)}</div>`}</section>`
    : '';
  const prep = `<section class="lv-prepare" aria-label="提交材料示例">
    <strong>${level.requireVideo ? '本关必交演示视频，请单独上传' : '有演示视频？请和工程包分开上传'}</strong>
    <p>视频放进 ZIP 后，审核人需要先下载解压。按题目要求准备材料即可。</p>
    <div class="lv-examples">
      <span>${icon('play')}<b>演示视频.mp4</b>网页播放</span>
      <span>${icon('box')}<b>工程源码.zip</b>下载解压</span>
      <span>${icon('file')}<b>实验报告.pdf</b>按需附上</span>
    </div>
  </section>`;
  const myBox = mine ? `<div class="wall-box ${mine.status}"><strong>我的进度 · ${mine.status==='pending'?'待审核':mine.status==='rejected'?'待补做':`${mine.score} / ${level.scoreLimit} 分`}</strong>${mine.note?`<p>${esc(mine.note)}</p>`:''}${mine.opinion?`<div class="notice">审核意见 / 失败测试点：${esc(mine.opinion)}</div>`:''}${_fileRow(mine.media)}</div>` : '';
  // 待审核：审核人在关卡详情里直接看作品并处理，不必先盲选成员再打分
  const taskRows = tasks.length
    ? tasks.map((t) => `<div class="todo"><span class="todo-icon ${t.status === 'done' ? '' : 'orange'}">${icon('task')}</span><div>${stack(t.title, `${t.id} · ${t.assigneeName || '待分配'}${t.score ? ' · ' + t.score + '分' : ''}`)}${(t.media && t.media.length) ? `<div class="lv-task-thumbs">${t.media.filter(_isImg).slice(0, 2).map((m) => `<button class="media-img" data-action="task-lightbox" data-url="${esc(_murl(m.url))}" style="width:52px;height:40px;background-image:url('${esc(_murl(m.url))}')" title="${esc(m.name)}"></button>`).join('')}</div>` : ''}</div>${can('page:tasks') ? recordButton('详情', 'task-detail', t.id) : ''}</div>`).join('')
    : '<div class="empty small">${icon}按上方题目要求提交本关成果；另行布置的关联任务会显示在这里。</div>'.replace('${icon}', icon('task'));
  const manageBox = canManage
    ? `<section class="lv-sec"><div class="sub-head"><strong>关卡配置</strong><span class="small muted">满分 / 视频要求 / 审核人</span></div><div class="row" style="gap:8px;margin-top:10px">${btn('编辑信息', 'level-edit', '', `data-id="${level.id}"`)}${btn('挂接任务', 'level-link-task', '', `data-id="${level.id}"`)}${btn('增删审核人', 'level-reviewers', '', `data-id="${level.id}"`)}${level.status === 'open' ? btn('关闭', 'level-toggle', '', `data-id="${level.id}"`) : btn('开放', 'level-toggle', '', `data-id="${level.id}"`)}${btn('删除', 'level-delete', 'danger', `data-id="${level.id}"`)}</div></section>`
    : '';
  const reviewRow = canReview
    ? `<section class="lv-sec"><div class="row between"><strong>待我审核</strong>${btn('去审核', 'level-review-center', '', `data-id="${esc(level.id)}"`)}</div></section>`
    : '';
  const guide = block ? '可以先阅读题目、评分标准和已通过的作品。'
    : '任意开放关卡都可直接上传，无需先通过上一关。阅读题目与评分标准 → 准备作品和测试证据 → 提交审核 → 等待结果或按意见补交。关卡成绩与通关积分分别记录。';
  modal(
    `关卡 · ${esc(level.title)}`,
    `<div class="lv-detail">${messageViewed('level',lid)}${mine?messageViewed('level_submission',mine.id):''}${briefBox}${closedBox}${myBox}${submitBtn ? `<div class="lv-sec">${submitBtn}</div>` : ''}${prep}${details(infoRows)}${!canManage?`<div class="mu-state-note"><strong>完成这关的步骤</strong><p>${guide}</p>${can('action:forum.write')?memberAction('带着这关去求助','context-help','level:'+level.id,'chat'):''}</div>`:''}${manageBox}<section class="lv-sec"><div class="sub-head"><strong>关卡任务</strong><small>${tasks.length} 件</small></div>${taskRows}</section><section class="lv-sec">${(canManage || canReview) ? btn(`学员完成情况 · 已通过 ${wall.length} 人`, 'level-progress', '', `data-id="${level.id}"`) : `<span>已通过 ${wall.length} 人</span>`}</section>${reviewRow}</div>`,
    '',
    null,
    '',
  );
}

// ── 提交 / 审核人 / 配置 ──

function levelSubmit(lid) {
  const block = levelSubmissionBlock();
  requirePermission(!block, block);
  const level = _levelDetail?.level?.id === lid ? _levelDetail.level : findLevel(lid);
  requirePermission(level, '未找到关卡，请刷新后重试');
  const retained = (level.my?.media || []).filter(_isVid);
  const needVideo = level.requireVideo && !retained.length;
  const files = [];
  const hasVideo = () => retained.length > 0 || files.some(_isVid);
  const submit = async (values) => {
    const blocked = levelSubmissionBlock();
    requirePermission(!blocked, blocked);
    const note = (values.get('note') || '').trim();
    requirePermission(!needVideo || hasVideo(), '本关必须单独添加 MP4 或 MOV 演示视频');
    requirePermission(files.length || note, '请添加附件或填写说明');
    const body = new FormData();
    body.append('note', note);
    for (const file of files) body.append('file', file);
    batch.disabled = true;
    get('#lv-note').readOnly = true;
    pausePlayers();
    try {
      const resp = await API.request(`/levels/${lid}/submit`, { method: 'POST', body });
      files.length = 0;
      if (picker.isConnected) dialog.close();
      _levelDetail = null;
      invalidateProfile();
      try {
        await API.load();
        render();
      } catch {
        toast('作品已提交，进度刷新失败，请稍后刷新页面', true);
        return;
      }
      toast(resp?.notice || '已提交，等待审核');
    } finally {
      batch.disabled = false;
      get('#lv-note').readOnly = false;
      form.querySelector('.upload-status')?.remove();
    }
  };
  modal(`提交成果 <small class="lv-submit-title">${esc(level.title)}</small>`,
    `<fieldset id="lv-file-batch" aria-label="提交材料">
      <div class="lv-video-box">
        <div class="lv-video-intro">
          <div class="lv-video-copy">
            <div class="lv-video-head"><strong>演示视频</strong>${level.requireVideo ? '<span class="lv-mandatory">必交</span>' : ''}
              <span class="lv-playable">${icon('play')}网页可播放</span></div>
            <p><b>视频请单独上传，别放进 ZIP。</b><br>审核人可以直接在网页上播放。</p>
            ${retained.length ? `<p class="lv-retained">${icon('check')}已保留上次提交的 ${retained.length} 个视频，无需重复上传。</p>` : ''}
            <div class="lv-video-actions">
              <button type="button" class="btn primary" id="lv-video-add">${icon('upload')}<span>添加演示视频</span></button>
              <small>MP4 / MOV</small>
            </div>
            <input type="file" id="lv-video-file" accept=".mp4,.mov,video/mp4,video/quicktime" multiple hidden>
          </div>
          <div class="lv-demo" hidden>
            <video playsinline preload="none" aria-label="关卡示例视频"></video>
            <button type="button" aria-label="播放关卡示例视频">${icon('play')}播放示例<small></small></button>
          </div>
        </div>
        <div id="lv-video-list" role="list" aria-label="待提交的演示视频"></div>
      </div>
      <div class="lv-attachments">
        <div><strong>工程与其他附件</strong><p>代码和工程可以打包成 ZIP，图片、PDF 可直接添加。</p></div>
        <button type="button" class="btn" id="lv-file-add">${icon('plus')}<span>添加附件</span></button>
        <input type="file" name="file" id="lv-file" multiple accept=".jpg,.jpeg,.png,.gif,.webp,.pdf,.zip" hidden>
      </div>
      <div id="lv-file-list" role="list" aria-label="待提交附件"></div>
      <div id="lv-zip-warning" role="status" hidden>
        <div><strong>压缩包里有演示视频吗？</strong><p>包里的视频无法在线播放。请解压后单独添加视频，工程包可以保留。</p></div>
        <button type="button" class="btn" id="lv-video-extra">补充视频</button>
      </div>
      <div id="lv-file-error" role="alert"></div>
      <div class="lv-file-meta"><span>单个文件最多 100 MB</span><span id="lv-file-status" role="status"></span></div>
    </fieldset>
    <div class="field lv-note"><label for="lv-note">完成说明</label>
      <textarea name="note" id="lv-note" maxlength="512" rows="2" placeholder="${needVideo ? '可补充测试过程或运行结果' : '可填写测试结果，也可以只提交说明'}"></textarea>
    </div>`,
    '提交审核', submit, '<span class="lv-submit-hint" role="status"></span>');
  if (modalSubmit !== submit) return;

  const picker = document.querySelector('#lv-file');
  const form = picker.form;
  const dialog = picker.closest('dialog');
  const get = selector => form.querySelector(selector);
  const batch = get('#lv-file-batch');
  const videoPicker = get('#lv-video-file');
  const addVideo = get('#lv-video-add');
  const addFile = get('#lv-file-add');
  const error = get('#lv-file-error');
  const example = get('.lv-demo');
  const sample = example.querySelector('video');
  const sampleButton = example.querySelector('button');
  let demoReady = false;
  picker.queuedFiles = files; // Both pickers share the draft's attachment queue.
  const pausePlayers = () => batch.querySelectorAll('video').forEach(v => v.pause());
  sampleButton.addEventListener('click', async () => {
    sampleButton.hidden = true;
    sample.controls = true;
    try {
      await sample.play();
    } catch {
      sample.controls = false;
      sampleButton.hidden = false;
      if (!example.hidden && dialog.open) error.textContent = '示例暂时无法播放，仍可添加你的视频。';
    }
  });
  sample.addEventListener('ended', () => {
    sample.controls = false;
    sampleButton.hidden = false;
  });
  const refresh = () => {
    const videos = files.filter(_isVid).length;
    const missing = needVideo && !videos;
    const other = files.length - videos;
    const zip = files.some(file => /\.zip$/i.test(file.name));
    example.hidden = !demoReady || hasVideo();
    if (example.hidden) sample.pause();
    get('#lv-zip-warning').hidden = !zip || hasVideo();
    addVideo.querySelector('span').textContent = hasVideo() ? '继续添加视频' : '添加演示视频';
    addFile.querySelector('span').textContent = other ? '继续添加附件' : '添加附件';
    get('#lv-file-status').textContent = files.length ? `已选 ${videos} 个视频 · ${other} 个附件` : '可分次添加';
    get('.lv-submit-hint').textContent = missing ? '请先添加演示视频' : '';
    get('button[type=submit]').disabled = !!missing || (!files.length && !get('#lv-note').value.trim());
    get('#modal-error').textContent = '';
  };

  // Keep existing video elements intact when an unrelated attachment changes.
  const appendFile = file => {
    files.push(file);
    const video = _isVid(file);
    const list = get(video ? '#lv-video-list' : '#lv-file-list');
    const row = document.createElement('div');
    row.setAttribute('role', 'listitem');
    row.className = video ? 'lv-preview-row' : 'lv-attachment-row';
    const size = file.size < 1048576 ? `${Math.ceil(file.size / 1024)} KB` : `${(file.size / 1048576).toFixed(1)} MB`;
    const archive = /\.zip$/i.test(file.name);
    row.innerHTML = `<div class="lv-upload-info">${icon(video ? 'play' : archive ? 'box' : 'file')}
      <span>${esc(file.name)}</span><small>${size}${archive ? ' · 下载解压' : ''}</small>
      <button type="button" class="text-btn" aria-label="移除 ${esc(file.name)}">移除</button></div>`;
    if (video) {
      const player = document.createElement('video');
      player.controls = true;
      player.playsInline = true;
      player.preload = 'metadata';
      player.setAttribute('aria-label', '预览 ' + file.name);
      player.addEventListener('play', () => {
        for (const other of batch.querySelectorAll('video')) if (other !== player) other.pause();
      });
      player.addEventListener('error', () => {
        if (!player.hasAttribute('src')) return;
        player.hidden = true;
        const hint = document.createElement('p');
        hint.className = 'lv-preview-fallback';
        hint.textContent = '当前浏览器无法预览此视频。请确认原片可播放，建议导出为 H.264 编码的 MP4。';
        row.append(hint);
      }, { once: true });
      player.src = URL.createObjectURL(file);
      row.append(player);
    }
    row.querySelector('button').addEventListener('click', () => {
      files.splice(files.indexOf(file), 1);
      releasePreview(row);
      row.remove();
      error.textContent = '';
      refresh();
      (video ? addVideo : addFile).focus({preventScroll:true});
      if (!get('#lv-zip-warning').hidden) get('#lv-zip-warning').scrollIntoView({block:'nearest'});
    });
    list.append(row);
  };
  function releasePreview(row) {
    const player = row.querySelector('video');
    if (!player) return;
    player.pause();
    URL.revokeObjectURL(player.src);
    player.removeAttribute('src');
    player.load();
  }
  function onClose() {
    // modal() may have queued the previous detail dialog's close event.
    if (dialog.open && picker.isConnected) return;
    dialog.removeEventListener('close', onClose);
    pausePlayers();
    batch.querySelectorAll('.lv-preview-row').forEach(releasePreview);
    files.length = 0;
  }
  dialog.addEventListener('close', onClose);
  addFile.addEventListener('click', () => picker.click());
  addVideo.addEventListener('click', () => videoPicker.click());
  get('#lv-video-extra').addEventListener('click', () => videoPicker.click());
  get('#lv-note').addEventListener('input', refresh);
  // The shared draft restorer fills the textarea without dispatching input.
  get('[data-action="ux-draft-restore"]')?.addEventListener('click', () => setTimeout(refresh, 0));
  for (const input of [videoPicker, picker]) {
    input.addEventListener('change', () => {
      const errors = [];
      const before = files.length;
      for (const file of input.files) {
        if (file.size > 100 * 1024 * 1024) errors.push(`「${file.name}」超过 100 MB`);
        else if (!file.size) errors.push(`「${file.name}」是空文件`);
        else if (input === videoPicker && !_isVid(file)) errors.push('请直接选择 MP4 或 MOV 视频。工程包请在下方添加。');
        else if (!/\.(jpe?g|png|gif|webp|pdf|zip|mp4|mov)$/i.test(file.name)) errors.push(`不支持「${file.name}」的文件类型`);
        else appendFile(file);
      }
      input.value = '';
      error.textContent = errors.join('。');
      refresh();
      const warning = get('#lv-zip-warning');
      const added = files.slice(before);
      const target = errors.length ? error : !warning.hidden ? warning :
        added.some(_isVid) ? get('#lv-video-list').lastElementChild : get('#lv-file-list').lastElementChild;
      target?.scrollIntoView({block:'nearest'});
    });
  }
  refresh();
  // 每次打开提交弹窗都读取当前配置，不能沿用已缓存的关卡详情。
  if (!retained.length && CONFIG.mode === 'api') {
    API.request(`/levels/${lid}/demo`, { cache: 'no-store' }).then(({demo}) => {
      if (!demo || !picker.isConnected || !dialog.open) return;
      sample.poster = demo.poster;
      sample.src = demo.url;
      example.querySelector('small').textContent = levelDemoTime(demo.seconds);
      demoReady = true;
      example.hidden = hasVideo();
    }).catch(() => {
      if (picker.isConnected && dialog.open) error.textContent = '示例暂时无法加载，仍可正常提交。';
    });
  }
  addVideo.focus({preventScroll:true});
  dialog.scrollTop = 0;
}

// presetMid / presetDecision：从「待审核」区块点进来时预选成员与决策，省掉盲选步骤
function levelReviewForm(lid, presetMid = '', presetDecision = 'pass', presetRecordId = '') {
  const lv = findLevel(lid);
  requirePermission(lv, '关卡不存在');
  const members = (db.members || []).filter((m) => m.active);
  const mid = presetMid || (members[0] && members[0].id) || '';
  // 固定弹窗打开时看到的记录，避免期间刷新列表后把评分交给同一成员的新一届作品。
  const recordIds = new Map((_progressRows || []).filter(r => r.levelId === lid && r.id).map(r => [r.memberId, r.id]));
  if (presetMid && presetRecordId) recordIds.set(presetMid, presetRecordId);
  const before=levelProgressRows().filter(r=>r.status==='pending'&&r.canReview&&r.memberId!==me().id);
  const oldIndex=Math.max(0,before.findIndex(r=>r.levelId===lid&&r.memberId===mid));
  modal(
    presetDecision === 'reject' ? '驳回作品' : '审核作品',
    `${levelReviewQuestion(lv)}<div class="field"><label>选择成员</label><select name="memberId" id="lv-rv-mid">${members.map((m) => `<option value="${esc(m.id)}"${m.id === mid ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div><div class="form-grid" style="margin-top:14px">${selectField('决策', 'decision', [['pass', '通过'], ['reject', '未通过']], presetDecision)}${field('得分', 'score', Math.floor((lv?.scoreLimit || 100) * 0.8), 'number', `min="0" max="${lv?.scoreLimit || 100}"`)}</div><label class="check-label" style="margin-top:12px"><input type="checkbox" name="featured"> 精选作品（上榜置顶）</label><div class="field" style="margin-top:12px"><label>审核意见 / 失败测试点 / 整改要求</label><textarea placeholder="逐项说明得分、未通过测试点及补做要求" name="opinion" maxlength="2000" style="min-height:80px"></textarea></div>`,
    '确认',
    async (f) => {
      const decision = f.get('decision');
      const payload = { memberId: f.get('memberId'), decision, featured: !!f.get('featured'), opinion: f.get('opinion') };
      payload.recordId = recordIds.get(payload.memberId) || '';
      if (decision === 'pass') payload.score = Number(f.get('score') || 0);
      await API.request(`/levels/${lid}/review`, { method: 'POST', body: JSON.stringify(payload) });
      _levelDetail = null;
      invalidateProfile();
      if (decision === 'pass') invalidateDirectoryRanking(payload.memberId);
      await API.load();
      document.querySelector('#modal')?.close();
      render();
      if (_progressOpen) {
        await openLevelProgress(_progressLevel,true);
        const next=levelProgressRows().filter(r=>r.status==='pending'&&r.canReview&&r.memberId!==me().id);
        if(next.length){const row=next[Math.min(oldIndex,next.length-1)];levelProgressRecord(row.levelId+':'+row.memberId);}
      }
      toast(decision === 'pass' ? '已通过并打分' : '已标记未通过');
    },
  );
}

function levelReviewCenter(id = '') {
  return openLevelProgress(id);
}
function levelDemoTime(seconds) {
  const n = Math.max(0, Math.round(seconds || 0));
  return n ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` : '';
}

function levelDemoFields(global) {
  return `<fieldset id="lv-demo-editor" disabled>
    <div class="lv-demo-heading">
      <label for="lv-demo-mode">${global ? '默认播放内容' : '本关示例视频'}</label>
      <select id="lv-demo-mode">
        <option value="default">${global ? '内置流水灯示例' : '跟随全局默认'}</option>
        <option value="custom">${global ? '自定义视频' : '本关独立视频'}</option>
        <option value="off">不展示示例</option>
      </select>
    </div>
    <p class="lv-demo-scope">${global ? '仅影响选择「跟随全局默认」的关卡，独立设置的关卡不受影响。' : '只改变成员提交时看到的示例，不影响是否必交视频。'}</p>
    <div class="lv-demo-preview">
      <video controls playsinline preload="metadata" hidden aria-label="预览示例视频"></video>
      <div class="lv-demo-tools">
        <strong id="lv-demo-name" role="status">正在读取设置…</strong>
        <small id="lv-demo-summary"></small>
        <div class="lv-demo-buttons">
          <button type="button" class="btn" id="lv-demo-choose">${icon('upload')}<span>上传视频</span></button>
          <button type="button" class="text-btn" id="lv-demo-remove" hidden>删除视频</button>
        </div>
      </div>
    </div>
    <input type="checkbox" name="demoChanged" hidden>
    <input type="file" name="demoVideo" id="lv-demo-picker" accept=".mp4,.mov,video/mp4,video/quicktime" hidden>
    <div id="lv-demo-error" role="alert"></div>
  </fieldset>`;
}

// 全局设置、新建关卡、编辑关卡共用。文件只在点击保存后上传。
function mountLevelDemoEditor(id, global = false) {
  const box = document.querySelector('#lv-demo-editor');
  if (!box?.querySelector) return;
  const dialog = box.closest('dialog');
  const form = box.form;
  const get = selector => box.querySelector(selector);
  const mode = get('#lv-demo-mode');
  const picker = get('#lv-demo-picker');
  const preview = get('video');
  const summary = get('#lv-demo-summary');
  const choose = get('#lv-demo-choose');
  const remove = get('#lv-demo-remove');
  const error = get('#lv-demo-error');
  const changed = get('[name=demoChanged]');
  let config = null;
  let nextUrl = '';
  let deleted = false;
  let previousMode = '';
  const clearFile = () => {
    if (nextUrl) URL.revokeObjectURL(nextUrl);
    nextUrl = '';
    picker.value = '';
  };
  const draw = () => {
    const custom = !deleted && config.custom;
    const file = picker.files[0];
    const local = file && {url: nextUrl, name: file.name};
    const active = mode.value === 'custom' ? local || custom : mode.value === 'off' ? null : config.fallback;
    changed.checked = mode.value !== config.mode || deleted || !!file;
    error.textContent = '';
    preview.pause();
    preview.hidden = !active;
    if (active) {
      preview.poster = active.poster || '';
      preview.src = active.url;
    } else {
      preview.removeAttribute('src');
      preview.removeAttribute('poster');
      preview.load();
    }
    get('#lv-demo-name').textContent = active?.name || (mode.value === 'custom' ? '请选择演示视频' :
      mode.value === 'off' ? '成员将看不到示例' : '全局默认已关闭');
    const duration = levelDemoTime(active?.seconds);
    const state = deleted ? '保存后将删除原视频' : file ? '待保存 · 将自动生成封面' :
      custom && mode.value !== 'custom' ? '已保留自定义视频，可随时切回' : 'MP4 / MOV · 最多 100 MB';
    summary.textContent = (duration ? duration + ' · ' : '') + state;
    choose.querySelector('span').textContent = file || custom ? '更换视频' : '上传视频';
    remove.hidden = !file && !config.custom;
    remove.textContent = file ? '取消选择' : deleted ? '撤销删除' : '删除视频';
    remove.classList.toggle('lv-demo-delete', !!custom && !file);
  };
  preview.addEventListener('error', () => {
    if (!preview.hasAttribute('src')) return;
    error.textContent = picker.files.length ? '当前浏览器无法预览，保存时会转换为 MP4。如处理失败，将保留原设置。' : '视频预览加载失败，请重新打开或更换视频。';
  });
  choose.addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => {
    const file = picker.files[0];
    if (!file) return;
    const invalid = !/\.(mp4|mov)$/i.test(file.name) || !file.size || file.size > 100 * 1024 * 1024;
    if (nextUrl) URL.revokeObjectURL(nextUrl);
    nextUrl = '';
    if (invalid) {
      picker.value = '';
      mode.value = previousMode || config.mode;
      draw();
      error.textContent = '请选择非空且不超过 100 MB 的 MP4 或 MOV 视频。';
      return;
    }
    if (!previousMode) previousMode = mode.value;
    nextUrl = URL.createObjectURL(file);
    deleted = false;
    mode.value = 'custom';
    draw();
  });
  mode.addEventListener('change', () => {
    if (mode.value !== 'custom' && nextUrl) {
      if (!window.confirm('切换后将取消刚选择的视频，确定切换吗？')) {
        mode.value = 'custom';
        return;
      }
      clearFile();
      previousMode = '';
    }
    if (mode.value === 'custom') deleted = false;
    draw();
  });
  remove.addEventListener('click', () => {
    if (nextUrl) {
      clearFile();
      mode.value = previousMode || config.mode;
      previousMode = '';
    } else if (deleted) {
      deleted = false;
      mode.value = previousMode || config.mode;
      previousMode = '';
    } else {
      deleted = true;
      previousMode = mode.value;
      if (mode.value === 'custom') mode.value = 'default';
    }
    draw();
  });
  function onClose() {
    if (dialog.open && box.isConnected) return;
    dialog.removeEventListener('close', onClose);
    preview.pause();
    preview.removeAttribute('src');
    preview.load();
    clearFile();
  }
  dialog.addEventListener('close', onClose);
  const path = id ? `/levels/${id}/demo` : '/levels/demo';
  API.request(path, {cache:'no-store'}).then(result => {
    if (!box.isConnected || !dialog.open) return;
    config = global || id ? result : {mode:'default', fallback:result.demo, version:''};
    if (global && Number.isInteger(result.inheritedCount)) {
      const scope = get('.lv-demo-scope');
      const exceptions = result.exceptions || [];
      scope.textContent = `保存后，${result.inheritedCount} 个关卡将沿用这里的设置。${exceptions.length ? '' : '没有独立设置的关卡。'}`;
      if (exceptions.length) scope.insertAdjacentHTML('afterend', `<details class="record-history"><summary>不受影响的关卡 · ${exceptions.length} 个</summary>
        ${exceptions.map(item=>`<p>${esc(item.title)} · ${item.mode==='custom'?'独立视频':'不展示示例'}</p>`).join('')}</details>`);
    }
    mode.value = config.mode;
    box.disabled = false;
    draw();
  }).catch(() => {
    get('#lv-demo-name').textContent = '读取失败';
    error.textContent = '请重新打开设置后再修改示例视频。';
  });
  return async (path, fields) => {
    if (global) requirePermission(config, '请等待示例视频设置加载完成');
    const file = picker.files[0];
    if (config && (global || changed.checked)) {
      requirePermission(mode.value !== 'custom' || file || (config.custom && !deleted), '请先添加示例视频');
      Object.assign(fields, {demoMode:mode.value, deleteDemo:deleted, demoVersion:config.version});
    }
    let body = JSON.stringify(fields);
    if (file) {
      const upload = new FormData();
      upload.append('payload', body);
      upload.append('demoVideo', file);
      body = upload;
    }
    preview.pause();
    box.disabled = true;
    try {
      return await API.request(path, {method:'POST', body});
    } finally {
      box.disabled = !config;
      form.querySelector('.upload-status')?.remove();
    }
  };
}

function levelDefaultDemoForm() {
  let saveDemo;
  const submit = async () => {
    const editor = document.querySelector('#lv-demo-editor');
    await saveDemo('/levels/demo', {});
    if (editor.isConnected) editor.closest('dialog').close();
    toast('默认示例已更新，成员下次打开提交窗口即可看到');
  };
  modal('默认示例视频', levelDemoFields(true), '保存设置', submit);
  if (modalSubmit === submit) saveDemo = mountLevelDemoEditor(null, true);
}

function levelForm(id = null, preset = null) {
  const lv = id ? (_levelDetail?.level?.id === id ? _levelDetail.level : findLevel(id)) : null;
  const chain = lv?.chain || preset?.chain || '51单片机';
  const chapter = lv?.chapter || preset?.chapter || '基础';
  let saveDemo;
  modal(
    id ? '编辑关卡' : '新建关卡',
    `<div class="form-section-heading"><span>01</span><h3>关卡信息</h3></div><div class="form-grid">${field('关卡名称 *', 'title', lv?.title || '', 60)}${selectField('技能线', 'chain', LEVEL_CHAINS.map((c) => [c, c]), chain)}${selectField('章节', 'chapter', [['基础', '基础'], ['进阶', '进阶'], ['大师', '大师']], chapter)}${field('满分 / 每关分数（可后台改）', 'scoreLimit', lv?.scoreLimit ?? 100, 'number', 'min="1" max="1000"')}${selectField('状态', 'status', LEVEL_STATUS, lv?.status || 'open')}
      </div><div class="form-section-heading"><span>02</span><h3>提交要求与示例</h3></div><div class="form-grid">
      <label class="check-label lv-require-video"><input type="checkbox" name="requireVideo"${lv?.requireVideo ? ' checked' : ''}>
        <span><strong>必须提交演示视频</strong><small>开启后，成员须单独提交 MP4 或 MOV。补交时可沿用已有视频。</small></span>
      </label>
      ${levelDemoFields(false)}
      <div class="field" style="grid-column:1/-1"><label>关卡说明</label><textarea name="description" maxlength="2000" style="min-height:90px">${esc(lv?.description || '')}</textarea></div></div>
      <div class="form-section-heading"><span>03</span><h3>审核安排</h3></div>
      <p class="privacy-note">${lv?.reviewers?.length ? '指定审核人 ' + lv.reviewers.map(r=>esc(r.name)).join('、') : '具有审核权限的负责人均可审核。'} 保存后可在关卡详情中调整审核人。</p>`,
    id ? '保存' : '创建',
    async (f) => {
      const data = {
        title: f.get('title').trim(), chain: f.get('chain'), chapter: f.get('chapter'),
        scoreLimit: Number(f.get('scoreLimit') || 100),
        status: f.get('status'), description: f.get('description'), requireVideo: f.has('requireVideo'),
      };
      requirePermission(data.title, '请填写关卡名称');
      const editor = document.querySelector('#lv-demo-editor');
      let nid = id;
      if (id) {
        await saveDemo(`/levels/${id}/update`, data);
      } else {
        if (preset) {
          data.pos = { x: preset.x ?? 0, y: preset.y ?? 0 };
          data.linkTo = preset.linkTo || '';
        }
        const r = await saveDemo('/levels/create', data);
        nid = r && r.id;   // API.request 已解包 data.data
        // 作为某关的前置新建：创建后把该关接到新关之后
        if (nid && preset?.prevOf) {
          await API.request(`/levels/${preset.prevOf}/connect`, { method: 'POST', body: JSON.stringify({ targetId: nid }) });
        }
      }
      await API.load();
      _levelDetail = null;
      if (editor.isConnected) editor.closest('dialog').close();
      render();
      toast(id ? '关卡已更新' : '关卡已创建');
    },
  );
  saveDemo = mountLevelDemoEditor(id);
}

function levelLinkTask(lid) {
  const linked = new Set(((db.levels || []).find((l) => l.id === lid)?.tasksLink) || []);
  const freeTasks = (db.tasks || []).filter((t) => !linked.has(t.id));
  modal(
    '挂接关卡任务',
    `<div class="notice">把已有任务挂到本关，任务提交/审核沿用任务系统。</div><div class="field" style="margin-top:14px"><label>选择任务</label><select name="taskId">${freeTasks.map((t) => `<option value="${esc(t.id)}">${esc(t.id)} · ${esc(t.title)}</option>`).join('') || '<option value="">暂无可挂任务（先到任务看板创建）</option>'}</select></div><div class="field" style="margin-top:12px">${selectField('类型', 'kind', [['main', '主线'], ['bonus', '加分']], 'main')}</div>`,
    '挂接',
    async (f) => {
      const taskId = f.get('taskId');
      requirePermission(taskId, '请选择任务');
      await API.request(`/levels/${lid}/tasks`, { method: 'POST', body: JSON.stringify({ taskId, kind: f.get('kind') }) });
      _levelDetail = null;
      await API.load();
      document.querySelector('#modal')?.close();
      render();
      toast('任务已挂接');
    },
  );
}

function levelReviewers(lid) {
  const lv = findLevel(lid);
  const list = lv?.reviewers || [];
  const memberIds = list.map((r) => r.memberId);
  modal(
    '关卡审核人',
    `<div class="sub-head"><strong>当前审核人</strong><small>${list.length} 人</small></div><div style="margin:10px 0">${list.map((r) => `<div class="row between"><span>${esc(r.name)}</span><button class="text-btn danger-text" data-action="level-reviewer-remove" data-id="${esc(lv.id)}:${esc(r.memberId)}">移除</button></div>`).join('') || '<div class="empty small">${icon}暂无审核人</div>'.replace('${icon}', icon('shield'))}</div><div class="field" style="margin-top:14px"><label>新增审核人</label><select id="lv-rv-add" name="memberId">${((db.members || []).filter((m) => m.active && !memberIds.includes(m.id))).map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('') || '<option value="">无可用成员</option>'}</select></div>`,
    '添加',
    async (f) => {
      const mid = f.get('memberId');
      requirePermission(mid, '请选择成员');
      await API.request(`/levels/${lid}/reviewers`, { method: 'POST', body: JSON.stringify({ memberId: mid }) });
      _levelDetail = null;
      await API.load();
      document.querySelector('#modal')?.close();
      render();
      toast('审核人已添加');
    },
  );
  // 「移除」按钮复用 data-action 委托，在 FORM_ACTIONS 注册
}

function findLevel(id) {
  return (db.levels || []).find((l) => l.id === id) || null;
}

const LEVELS_ACTIONS = {
  'lv-layout-switch': () => {
    levelListMode = !document.querySelector('.level-map-wrap.is-list');
    render();
  },
  'level-chain': (c) => {
    _levelChain = c;
    _lvFlowDirty = false;
    Object.keys(_flowPos).forEach((k) => delete _flowPos[k]);
    _connDraft = null;
    _flowEdit = false;
    render();
  },
  'lv-flow-toggle': () => { _flowEdit = !_flowEdit; render(); },
  'lv-flow-auto': () => _flowLayoutAuto(),
  'lv-flow-save': () => _flowSave(),
  'level-open': (id) => levelDetailModal(id),
  'level-demo-default': () => levelDefaultDemoForm(),
  'level-new': () => levelForm(),
  'level-edit': (id) => levelForm(id),
  'level-delete': (id) => confirmation('删除关卡', '确认删除该关卡？相关提交通过记录将一并删除。', `/levels/${id}/delete`, {}, () => { _levelDetail = null; }),
  'level-toggle': (id) => API.request(`/levels/${id}/update`, { method: 'POST', body: JSON.stringify({ status: findLevel(id)?.status === 'open' ? 'closed' : 'open' }) }).then(async () => { _levelDetail = null; await API.load(); render(); }),
  'level-submit': (id) => levelSubmit(id),
  'level-review': (id, b) => levelReviewForm(id, b?.dataset?.mid, b?.dataset?.decision, b?.dataset?.recordId),
  'level-review-center': (id) => levelReviewCenter(id),
  'level-link-task': (id) => levelLinkTask(id),
  'level-reviewers': (id) => levelReviewers(id),
  'level-reviewer-remove': (payload) => {
    const [lid, mid] = String(payload).split(':');
    return API.request(`/levels/${lid}/reviewers/${mid}`, { method: 'POST', body: JSON.stringify({}) }).then(async () => { _levelDetail = null; await API.load(); render(); toast('审核人已移除'); });
  },
};
window.LEVELS_ACTIONS = LEVELS_ACTIONS;
window.levelsPage = levelsPage;

// 画布拖拽/点击协调。
// 关键：app.js 的全局 `[data-action]` 委托挂在 document 的冒泡阶段；
// 若在同一节点用 stopPropagation() 是拦不住它的（同节点监听器照常执行），
// 因此这里用 **捕获阶段** + stopImmediatePropagation，先于 app.js 吃掉画布内的点击。
function _swallowClick(e) {
  e.preventDefault();
  e.stopImmediatePropagation();
}

document.addEventListener('pointerdown', (e) => {
  if (!document.querySelector('.lv-flow-canvas')) return;
  if (e.target.closest('.lv-flow-node, .lv-port')) _DRAG_BIND(e);
});

document.addEventListener('click', (e) => {
  const canvas = e.target.closest ? e.target.closest('.lv-flow-canvas') : null;
  const node = e.target.closest ? e.target.closest('.lv-flow-node') : null;
  if (!canvas && !node) return;
  // 拖拽落定后的余波（含合成出的双击第二击）：只吞这一次，不打开详情
  if (_sinkUntil > Date.now()) {
    _sinkUntil = 0;
    _justDragged = false;
    _swallowClick(e);
    return;
  }
  if (!_flowEdit) return;         // 查看态：不干预，交给 app.js 打开关卡详情
  _swallowClick(e);               // 编辑态：画布内点击一律不进详情
  if (!node) return;
  const port = e.target.closest('.lv-port');
  if (!port) return;
  const side = port.dataset.flowSide, id = port.dataset.id;
  if (port.dataset.flowAction === 'del') {
    // L：断开本关的前置（清掉自己的 require_pass）；R：断开本关的后续（清掉后续的 require_pass）
    const target = side === 'R'
      ? (db.levels || []).find((l) => l.id !== id && l.requirePassId === id)?.id
      : id;
    if (!target) { toast('未找到对应连线', true); return; }
    API.request(`/levels/${target}/connect`, { method: 'POST', body: JSON.stringify({ targetId: '' }) })
      .then(async () => { _levelDetail = null; await API.load(); render(); toast('已断开连线'); })
      .catch((err) => toast(err && err.message ? err.message.replace('Bad Request: ', '') : '断开失败', true));
  } else {
    _levelNewAt(side, id);
  }
}, true);

// ── 成长档案（成员详情「成长」区 / 全局共用）──

const _pdats = {};

function invalidateProfile(mid) {
  for (const cache of [_pdats, _achCache, _memberChallengeCache]) {
    if (mid) delete cache[mid];
    else for (const key of Object.keys(cache)) delete cache[key];
  }
}
window.invalidateProfile = invalidateProfile;

function memberProfile(mid, force) {
  if (!force && _pdats[mid]) return Promise.resolve(_pdats[mid]);
  if (mid === me()?.id && db.myProfile) {
    _pdats[mid] = db.myProfile;
    return Promise.resolve(db.myProfile);
  }
  if (CONFIG.mode !== 'api') return Promise.resolve(_degradedProfile(mid));
  const generation = sessionGeneration;
  return API.request(`/levels/member/${encodeURIComponent(mid)}/profile`)
    .catch(e => ({..._degradedProfile(mid), memberId:mid, error:e.message}))
    .then(data => {
      if (generation === sessionGeneration) _pdats[mid] = data;
      return data;
    });
}

function _degradedProfile(mid) {
  // 接口不可用时的兜底：只展示头衔与近期通过记录，徽章隐藏
  const m = member(mid);
  const mine = mid === me()?.id ? (db.levels || []).filter((l) => l.my && ['passed', 'done'].includes(l.my.status)) : [];
  return {
    exp: m?.exp ?? 0, rankTitle: rankTitle(m?.exp ?? 0), passCount: mine.length,
    stars: mine.reduce((s, l) => s + (l.my?.stars || 0), 0),
    scoreTotal: mine.reduce((s, l) => s + (l.my?.score || 0), 0), chains: {}, firstPassCount: 0,
    badges: [], recent: mine.map((l) => ({ levelId: l.id, title: l.title, chain: l.chain,
      chapter: l.chapter, score: l.my?.score || 0, stars: l.my?.stars || 0 })).slice(0, 6),
  };
}

const FALLBACK_RANK_TIERS = [[0, '学员'], [200, '工匠'], [600, '专家'], [1500, '大师']];

function localRankProgress(value) {
  const exp = Math.max(0, Number(value) || 0);
  const nextIndex = FALLBACK_RANK_TIERS.findIndex(([threshold]) => exp < threshold);
  if (nextIndex < 0) return {exp, title: FALLBACK_RANK_TIERS.at(-1)[1], nextExp: null, pct: 100};
  const [threshold, title] = FALLBACK_RANK_TIERS[nextIndex - 1];
  const [nextExp, nextTitle] = FALLBACK_RANK_TIERS[nextIndex];
  return {exp, title, nextExp, nextTitle, left: nextExp - exp,
    pct: Math.floor((exp - threshold) * 100 / (nextExp - threshold))};
}

function rankTitle(exp) {
  return localRankProgress(exp).title;
}

function levelRankCard(pd, summary = '') {
  const rank = pd.rankProgress || localRankProgress(pd.exp);
  const pct = Math.max(0, Math.min(100, Number(rank.pct) || 0));
  const description = rank.nextExp == null ? '已达成最高水平' : `距${esc(rank.nextTitle)}还差 ${esc(rank.left)} EXP`;
  return `<section class="panel ach-panel">
    <div class="panel-head"><div><h2>水平 · 经验值</h2><p>累计 ${esc(rank.exp)} EXP</p></div><span class="rank-chip">${esc(rank.title)}</span></div>
    <div class="ach-body"><div class="exp-line">
      <span class="exp-pct">${pct}%</span><div class="exp-track" role="progressbar" aria-label="当前段位进度" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>
      <small class="muted">${description}</small>
    </div>${summary}</div>
  </section>`;
}

function _badgeWall(badges) {
  if (!Array.isArray(badges) || !badges.length) return '<div class="empty small">暂未获得荣誉标章，完成关卡即可点亮。</div>';
  return `<div class="bdg-grid">${badges.map((b) => `<span class="bdg-tile${b.earned ? ' earned' : ''}${b.tier ? ' tier' + b.tier : ''}" title="${esc(b.desc)}">${icon(b.earned ? 'trophy' : 'lock')}<i>${esc(b.title)}</i></span>`).join('')}</div>`;
}

function _skillsRows(pd) {
  const chains = new Set([...(db.levels || []).map((l) => l.chain), ...Object.keys(pd.chainsProgress || {})]);
  const rows = [...chains].map((c) => {
    const ls = (db.levels || []).filter((l) => l.chain === c);
    const done = pd.chains?.[c] || 0;
    const total = (pd.chainsProgress?.[c]?.total ?? ls.length) || 1;
    return `<div class="skill-row"><span class="skill-name">${esc(c)}</span><div class="skill-track"><span style="width:${Math.round((done / Math.max(total, 1)) * 100)}%"></span></div><small class="muted">${done} / ${total} 关${done >= total && total ? ' · 已完成本线' : ''}</small></div>`;
  });
  return rows.join('');
}

function _recentList(recent) {
  if(!recent?.length)return '<div class="empty small">暂无通过记录</div>';
  return `<div class="rec-list">${recent.map(r=>`<div class="rec-item"><span class="score-chip">${r.score} 分</span><div>${stack(r.title,esc(r.chain))}</div><small class="muted">${r.reviewedAt?fmt(r.reviewedAt,true):''}</small></div>`).join('')}</div>`;
}

function achievementsHTML(pd) {
  if(pd?.error)return `<div class="state-error" role="alert">${esc(pd.error)}${btn('重试','ux-profile-retry','',`data-id="${esc(pd.memberId)}"`)}</div>`;
  if (!pd) return `<div class="empty">${icon('trophy')}暂无成长档案</div>`;
  const summary = `<div class="job-sum"><span><b>${pd.passCount || 0}</b><small>通过</small></span><span><b>${pd.scoreTotal || 0}</b><small>累计得分</small></span><span><b>${pd.firstPassCount || 0}</b><small>首次通过</small></span></div>`;
  return `<div class="ach-grid">${levelRankCard(pd, summary)}<section class="panel ach-panel"><div class="panel-head"><div><h2>荣誉标章</h2><p>按技能线与累计掌握度点亮</p></div></div><div class="ach-body">${_badgeWall(pd.badges)}</div></section><section class="panel ach-panel"><div class="panel-head"><div><h2>技能线进度</h2><p>各技能线通过进度</p></div></div><div class="ach-body">${_skillsRows(pd)}</div></section><section class="panel ach-panel"><div class="panel-head"><div><h2>近期通过记录</h2><p>最近完成的关卡</p></div></div><div class="ach-body">${_recentList(pd.recent)}</div></section></div>`;
}

window.memberProfile = memberProfile;
window.achievementsHTML = achievementsHTML;
window.rankTitle = rankTitle;

let _reviewKey = '';
// 全局接口只传有成果的行，保留旧响应与单关接口的返回格式。
function expandLevelProgress(data) {
  const items = data.items || [];
  if (!Array.isArray(data.members) || !Array.isArray(data.levels)) return items;
  const submitted = new Map(items.map(row=>[row.levelId+':'+row.memberId,row]));
  return data.levels.flatMap(level => data.members.map(member =>
    submitted.get(level.levelId+':'+member.memberId) ||
    {...member,...level,status:'not_submitted',score:0,media:[]}
  ));
}

function levelProgressRows() {
  let rows = (_progressRows||[]).filter(r => (!_progressLevel || r.levelId === _progressLevel) && (!filter || r.status === filter) && (!search || `${r.memberName} ${r.memberId} ${r.levelTitle} ${r.chain}`.toLowerCase().includes(search.toLowerCase())));
  rows.sort(groupFilter === 'score' ? (a,b)=>b.score-a.score : groupFilter === 'name' ? (a,b)=>a.memberName.localeCompare(b.memberName, 'zh-CN') : (a,b)=>String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')));
  return rows;
}

function levelProgressPage() {
  const head = heading('学员完成情况', '按成员、关卡或技能线搜索，可筛选状态并按得分或提交时间排序。', btn('返回技能关卡', 'level-progress-back') + btn(_progressPending?'加载中…':'刷新', 'level-progress-refresh', '', _progressPending?'disabled':''));
  const state = _progressError ? `<div class="notice" role="alert">${esc(_progressError)} ${btn('重试', 'level-progress-refresh')}</div>` : _progressPending ? '<div class="notice" role="status">正在加载审核与完成情况…</div>' : '';
  if (!_progressRows) return `<div class="page-fit">${head}${state}</div>`;
  const labels = {not_submitted:'未提交', pending:'待审核', rejected:'未通过', passed:'已通过', done:'已通过'};
  const rows = levelProgressRows();
  const counts = countStatuses(_progressRows, r=>r.status);
  const summary = `<div class="progress-overview"><strong>${counts.pending||0} 份待审核</strong><span>已通过 ${(counts.passed||0)+(counts.done||0)} 份</span><span>未提交 ${counts.not_submitted||0} 项</span></div>`;
  const p = paginate(rows);
  return `<div class="page-fit">${head}${state}${summary}<section class="panel">${toolbar('搜索成员 / 关卡 / 技能线', Object.entries(labels), [['time','最近提交'],['score','得分从高到低'],['name','成员姓名']], '排序')}${_progressLevel ? `<div class="notice">当前关卡：${esc(findLevel(_progressLevel)?.title || '')} ${btn('查看全部关卡', 'level-progress')}</div>` : ''}${dataTable(p, ['成员','关卡 / 技能线','状态','得分','提交时间','操作'], r => [esc(r.memberName)+messageTargetBadge('level_submission',r.id), stack(r.levelTitle, esc(r.chain)), esc(labels[r.status] || r.status), r.score, r.submittedAt ? fmt(r.submittedAt,true) : '—', r.status === 'not_submitted' ? '—' : btn('查看成果', 'level-progress-record', '', `data-id="${r.levelId}:${r.memberId}"`)], ['暂无记录','调整搜索或筛选条件。'])}</section></div>`;
}
function openLevelProgress(id = '', preserve = false) {
  id = typeof id === 'string' ? id : '';
  if (_progressPending && _progressLevel === id && !preserve) return _progressTask;
  document.querySelector('#modal')?.close();
  _progressOpen = true; _progressLevel = id;
  if(!preserve){search='';filter='';groupFilter='';page=1;_progressRows=null;}
  const request = ++_progressRequest, generation = sessionGeneration;
  const scroll=document.querySelector('.table-wrap')?.scrollTop||0;
  _progressPending = true; _progressError = '';
  render();
  const current = () => request === _progressRequest && generation === sessionGeneration && _progressOpen;
  _progressTask = (async () => {
    try {
      const data = await API.request('/levels/progress'+(id?'?levelId='+encodeURIComponent(id):'?compact=1'));
      if (!current()) return false;
      _progressRows = expandLevelProgress(data);
      return true;
    } catch (e) {
      if (current()) _progressError = e.message || '加载失败，请重试';
      return false;
    } finally {
      if (current()) {
        _progressPending = false; _progressTask = null;
        if (view === 'levels') {
          render();
          const table=document.querySelector('.table-wrap');if(preserve&&table)table.scrollTop=scroll;
        }
      }
    }
  })();
  return _progressTask;
}
function levelReviewQuestion(level) {
  if (!level) return '';
  const description = level.description?.trim();
  const source = description?.match(/^原题[：:]\s*(https?:\/\/[^\s<>"']+)\s*$/m)?.[1];
  return `<details class="review-question">
    <summary>题目原文与评分要求 <small>满分 ${esc(level.scoreLimit)} 分</small></summary>
    ${source ? `<a class="btn small" href="${esc(source)}" target="_blank" rel="noopener noreferrer">打开比赛原题</a>` : ''}
    <div class="lv-brief">${esc(description || '这个关卡还没有填写题目说明。')}</div>
  </details>`;
}

function levelProgressRecord(key) {
  const rows=levelProgressRows().filter(r=>r.status!=='not_submitted');
  const r=rows.find(r=>`${r.levelId}:${r.memberId}`===key);if(!r)return false;
  _reviewKey=key;
  const index=rows.indexOf(r);
  const list=rows.map((row,i)=>`<button type="button" class="review-list-item ${i===index?'active':''}" data-action="level-progress-record" data-id="${row.levelId}:${row.memberId}"><strong>${esc(row.memberName)}</strong><small>${esc(row.levelTitle)} · ${row.status==='pending'?'待审核':row.score+'分'}</small></button>`).join('');
  const nav=`<div class="row">${btn('上一条','level-progress-record','',`data-id="${index>0?rows[index-1].levelId+':'+rows[index-1].memberId:''}" ${index===0?'disabled':''}`)}<span>${index+1} / ${rows.length}</span>${btn('下一条','level-progress-record','',`data-id="${index<rows.length-1?rows[index+1].levelId+':'+rows[index+1].memberId:''}" ${index===rows.length-1?'disabled':''}`)}</div>`;
  const memberLink = can('page:member.detail') || r.memberId === me().id
    ? btn('查看该成员的挑战记录', 'member-challenge-records', 'small', `data-id="${esc(r.memberId)}"`)
    : '';
  modal(`${esc(r.memberName)} · ${esc(r.levelTitle)}`,`<div class="review-workspace">${messageViewed('level_submission',r.id)}<nav class="review-list" aria-label="成果列表">${list}</nav><section class="review-detail">${nav}${levelReviewQuestion(findLevel(r.levelId))}<div class="review-work-meta"><strong>${r.status==='pending'?'待审核':r.status==='rejected'?'待补做':r.score+'分'}</strong>${memberLink}</div>${r.note?`<p>${esc(r.note)}</p>`:''}${_fileRow(r.media)}${r.opinion?`<div class="notice">审核意见 / 失败测试点：${esc(r.opinion)}</div>`:''}${r.canReview&&r.status==='pending'&&r.memberId!==me().id?`<div class="row review-buttons">${btn('评分通过','level-review','primary',`data-id="${r.levelId}" data-mid="${r.memberId}" data-record-id="${esc(r.id)}" data-decision="pass"`)}${btn('驳回补做','level-review','',`data-id="${r.levelId}" data-mid="${r.memberId}" data-record-id="${esc(r.id)}" data-decision="reject"`)}</div>`:''}</section></div>`,'',null,'');
  document.querySelector('#modal')?.classList?.add('review-dialog');
}
Object.assign(window.LEVELS_ACTIONS, {
  'level-retry': id => { _levelDetail = null; return levelOpen(id); },
  'level-progress': id => openLevelProgress(id),
  'level-progress-refresh': () => openLevelProgress(_progressLevel,true),
  'level-progress-back': () => { _progressOpen = false; _progressRequest++; _progressPending=false; _progressTask=null; _progressError=''; search=''; filter=''; groupFilter=''; page=1; render(); },
  'level-progress-record': levelProgressRecord,
});
