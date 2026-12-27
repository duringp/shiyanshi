'use strict';

// 主页管理：编辑官网营销首页的文案、配图与作品集（仅 superadmin，
// 权限点 page:homepage / action:homepage.edit）。独立一页、独立拉数据（仿 permissions.js），
// 不进入 workspace 快照；保存后官网刷新即生效。
//
// 五个 tab：
//   文案  —— data-hp 文本位
//   图片  —— 固定媒体位，按「目标比例 ar + 裁切 fit + 焦点 focus + 微缩放 zoom」管理，
//            上传图片先过裁剪层（按该位 ar 出图），预览盒与官网容器共用同一套 CSS 变量
//   作品集 —— 可增删/排序/隐藏的列表（原先是写死的 work-01~08 媒体位）
//   团队   —— 老师 + 学生两组，可增删/排序/显隐、改姓名角色、上传头像与选渐变配色
//   报名材料 —— 官网「加入我们」可下载的文档列表（pdf/doc/docx），可增删/排序/显隐
// 按需打开「实时预览」iframe（官网 /?preview=1），编辑即所见。

let _hp = null;
let _hpLoading = false;
let _hpWorks = null;        // 作品集草稿（渲染与提交都以它为准）
let _hpMembers = null;      // 团队成员草稿（老师 + 学生，提交时按组内顺序记账）
let _hpDocs = null;         // 报名材料草稿（可下载文档列表）
let _hpAchievements = null; // 学术成果与精选热点草稿
let _hpInsightsCfg = null;  // 行业热点播报与 RSS 源草稿
let _hpShare = null;        // 官网分享与 SEO 配置草稿
let _hpSyncing = false;
let _hpFocusKey = null;     // 最近操作的媒体位 key，用于在预览里描边定位
let _hpPane = window.matchMedia('(min-width: 1000px)').matches;
let _hpTextPreview = false;
let _hpActiveImage = '';
let _hpDocChanged = false;
let _hpPreviewTimer;
const hpFrames = new Map();         // 预览面板开关

async function ensureHp(){if(_hp)return;return uxResource('homepage',()=>API.request('/homepage'),data=>{_hp=data;_hpWorks=(_hp.works||[]).map(w=>({...w}));_hpMembers=(_hp.members||[]).map(m=>({...m}));_hpDocs=(_hp.docs||[]).map(d=>({...d}));_hpAchievements=(_hp.achievements||[]).map(a=>({...a,tags:[...(a.tags||[])]}));_hpInsightsCfg={autoPlay:_hp.insightsConfig?.autoPlay!==false,intervalSec:Number(_hp.insightsConfig?.intervalSec||6),maxNews:Number(_hp.insightsConfig?.maxNews||12),feeds:(_hp.insightsConfig?.feeds||[]).map(f=>({...f})),lastSync:_hp.insightsConfig?.lastSync||null,envFeedCount:Number(_hp.insightsConfig?.envFeedCount||0)};_hpShare={...(_hp.share||{})};});}

function refreshHp() {
  _hp = null;
  _hpWorks = null;
  _hpMembers = null;
  _hpDocs = null;
  _hpAchievements = null;
  _hpInsightsCfg = null;
  _hpShare = null;
  delete UX.resources.homepage;
  ensureHp();
}

function homepagePage() {
  if (!_hp) {
    if(uxResourceError('homepage'))return heading('主页管理','')+uxResourceError('homepage');
    ensureHp();
    return `${heading('主页管理', '管理官网公开内容，保存后刷新官网即可查看。', '', 'HOMEPAGE / 官网内容')}<section class="panel"><div class="empty">${icon('image')}加载中…</div></section>`;
  }
  const tabs = uiTab('homepage', [
    ['texts', '文案', () => textsPanel()],
    ['images', '图片', () => imagesPanel()],
    ['works', '作品集', () => worksPanel()],
    ['team', '团队', () => membersPanel()],
    ['docs', '报名材料', () => docsPanel()],
    ['insights', '学术与热点', () => insightsPanel()],
    ['share', '分享与 SEO', () => sharePanel()],
  ]);
  return `<div class="page-fit hp-editor">${heading('主页管理', '管理官网公开内容，保存后刷新官网即可查看。', '', 'HOMEPAGE / 官网内容')}${tabs}</div>`;
}

function hpPreviewPane() {
  return `<aside class="hp-preview-pane"><div class="hp-preview-head">官网实时预览<a href="/" target="_blank" rel="noopener">打开已发布页面 ↗</a></div>
    <iframe id="hpPreview" class="hp-preview-frame" src="/?preview=1" title="官网实时预览"></iframe></aside>`;
}

function textsPanel() {
  const sections = {hero:'首页首屏', demo:'作品演示', uav:'无人机导航', build:'实物调试', works:'作品集', research:'技术方向', insights:'学术与热点', news:'动态', team:'团队', join:'加入我们'};
  const groups = new Map();
  for (const item of _hp.texts || []) {
    const name = sections[item.key.split('.')[0]] || '其他';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(item);
  }
  const body = Array.from(groups, ([title, items]) =>
    `<fieldset class="hp-copy-group"><legend>${esc(title)}</legend>${items.map(t => {
      const attrs = `class="hp-val" data-hp-key="${esc(t.key)}" maxlength="1000" aria-label="${esc(t.label)}"`;
      const mult = /subtitle|desc|body/.test(t.key) || String(t.value).length > 32;
      return `<label class="hp-row"><span class="hp-label" title="${esc(t.key)}">${esc(t.label)}</span>
        ${mult ? `<textarea ${attrs} rows="3">${esc(t.value)}</textarea>` : `<input ${attrs} value="${esc(t.value)}">`}</label>`;
    }).join('')}</fieldset>`).join('');
  return `<section class="panel"><div class="panel-head"><h2>文案</h2><div class="row">
    ${btn(_hpTextPreview ? '收起预览' : '预览', 'hp-text-preview', 'small')}
    ${btn('保存文案', 'hp-texts-save', 'primary')}</div></div>
    <div class="hp-split"><div class="hp-list">${body}</div>${_hpTextPreview ? hpPreviewPane() : ''}</div></section>`;
}

// ══════════════════ 媒体位 ══════════════════

function hpClamp(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function hpFocusGrid(fx, fy) {
  const cells = [];
  [0, 50, 100].forEach((y) => {
    [0, 50, 100].forEach((x) => {
      const on = x === fx && y === fy ? ' active' : '';
      cells.push(`<button type="button" class="hp-focus-dot${on}" data-fx="${x}" data-fy="${y}" aria-label="焦点 ${x}% / ${y}%"></button>`);
    });
  });
  return `<span class="hp-focus-grid" role="group" aria-label="焦点位置">${cells.join('')}</span>`;
}

function hpImageCard(img) {
  const spec = img.spec || {};
  const ar = spec.ar || [4, 3];
  const min = spec.min || [800, 600];
  const isVideo = img.type === 'video';
  // 写死裁切方式的位（二维码）以 spec 为准：它的线上样式不读 --hp-fit，DB 里的旧值不可信
  const fit = spec.fitLocked ? spec.fit : img.fit === 'contain' ? 'contain' : 'cover';
  const fx = hpClamp(img.focus_x, 0, 100, 50);
  const fy = hpClamp(img.focus_y, 0, 100, 50);
  const zoom = hpClamp(img.zoom, 100, 150, 100);
  const frame = `--hp-ar:${ar[0]}/${ar[1]};--hp-fit:${fit};--hp-focus-x:${fx}%;--hp-focus-y:${fy}%;--hp-zoom:${zoom / 100}`;
  const media = !img.url
    ? '<span class="hp-thumb-empty">未上传（手机端将完整显示横版素材）</span>'
    : isVideo
      ? `<video class="hp-thumb" muted preload="metadata" src="${esc(img.url)}"></video><span class="hp-video-badge">▶ 视频</span>`
      : `<img class="hp-thumb" src="${esc(img.url)}" alt="" loading="lazy">`;
  const canCrop = !isVideo && !!img.source_url; // 只对留着原图的位开放「重新裁剪」
  return `<div class="hp-img-card" data-hp-card="${esc(img.key)}" data-fit="${fit}" data-fx="${fx}" data-fy="${fy}" data-zoom="${zoom}" data-ar-w="${ar[0]}" data-ar-h="${ar[1]}" data-min-w="${min[0]}" data-min-h="${min[1]}">
    <span class="hp-thumb-wrap" style="${frame}">${media}</span>
    <div class="hp-img-meta"><div class="row" style="gap:6px"><span class="mono">${esc(img.key)}</span><span class="badge">${isVideo ? '视频' : '图片'}${img.uploaded ? ' · 已自定义' : ''}</span></div><em class="small muted">${esc(img.label)}</em></div>
    <div class="hp-spec"><span>目标 ${ar[0]}:${ar[1]} · 建议 ≥${min[0]}×${min[1]}</span><span class="hp-see">—</span></div>
    <input class="hp-alt" data-hp-alt="${esc(img.key)}" value="${esc(img.alt)}" maxlength="200" aria-label="媒体替代文字" placeholder="描述画面，方便读屏用户理解">
    <div class="hp-frame">
      <div class="hp-frame-row"><span class="small muted hp-frame-label">裁切</span>${
        spec.fitLocked
          ? '<span class="small muted">固定「完整」· 该位不裁切</span>'
          : `<span class="hp-fit-switch"><button type="button" class="hp-fit-opt${fit === 'cover' ? ' active' : ''}" data-fit="cover">铺满</button><button type="button" class="hp-fit-opt${fit === 'contain' ? ' active' : ''}" data-fit="contain">完整</button></span>`
      }</div>
      <div class="hp-frame-row"><span class="small muted hp-frame-label">焦点</span>${hpFocusGrid(fx, fy)}</div>
      <div class="hp-frame-row"><span class="small muted hp-frame-label">缩放</span><input type="range" class="hp-zoom" min="100" max="150" step="1" value="${zoom}" aria-label="${esc(img.label)} 构图缩放"><span class="mono hp-zoom-val">${zoom}%</span></div>
    </div>
    <div class="row" style="gap:6px">${btn('应用构图', 'hp-frame-save', 'small', `data-id="${esc(img.key)}"`)}</div>
    <div class="row hp-img-btns" style="gap:6px">${btn('更换媒体', 'hp-img-upload', 'small', `data-id="${esc(img.key)}"`)}${canCrop ? btn('重新裁剪', 'hp-img-recrop', 'small', `data-id="${esc(img.key)}"`) : ''}${img.uploaded ? btn('恢复默认', 'hp-img-reset', 'small text', `data-id="${esc(img.key)}"`) : ''}</div>
  </div>`;
}

function imagesPanel() {
  const list = _hp.images || [];
  const active = list.find(img => img.key === _hpActiveImage) || list[0];
  if (!active) return '<section class="panel empty">尚无图片位置</section>';
  _hpFocusKey = active.key;
  const options = list.map(img =>
    `<option value="${esc(img.key)}" ${img === active ? 'selected' : ''}>${esc(img.label)}</option>`).join('');
  return `<section class="panel"><div class="panel-head"><h2>图片与视频</h2>
    ${btn(_hpPane ? '收起预览' : '预览官网', 'hp-pane-toggle', 'small')}</div>
    <div class="hp-split"><div class="hp-gallery">
      <label class="hp-slot">编辑位置<select id="hpSlot">${options}</select></label>
      ${hpImageCard({...active, ...hpFrames.get(active.key)})}
      <p class="muted small">图片可裁剪，视频限 40 MB。更换媒体会直接更新官网，调整焦点或缩放后请应用构图。</p>
    </div>${_hpPane ? hpPreviewPane() : ''}</div></section>`;
}

document.addEventListener('change', e => {
  if (e.target.id !== 'hpSlot') return;
  _hpActiveImage = e.target.value;
  _hpFocusKey = _hpActiveImage;
  const img = _hp.images.find(it => it.key === _hpActiveImage);
  const card = document.querySelector('.hp-img-card');
  if (!img || !card) return;
  card.outerHTML = hpImageCard({...img, ...hpFrames.get(img.key)});
  hpPreviewPost();
});

document.addEventListener('input', e => {
  const el = e.target;
  if (!el.closest('.hp-editor')) return;
  if (el.hasAttribute('data-hp-key')) {
    const t = _hp.texts.find(t => t.key === el.dataset.hpKey);
    if (t) t.value = el.value;
    _hpFocusKey = el.dataset.hpKey;
    clearTimeout(_hpPreviewTimer);
    _hpPreviewTimer = setTimeout(() => hpPreviewPost(), 180);
  }
  if (el.matches('[data-hp-alt]')) hpPaint(el.closest('.hp-img-card'));
  if (el.closest('[data-hp-work]')) hpSyncWorks();
  if (el.closest('[data-hp-member]')) hpSyncMembers();
  if (el.closest('[data-hp-doc]')) {
    hpSyncDocs();
    _hpDocChanged = true;
    const state = el.closest('[data-hp-doc]').querySelector('.hp-file-state');
    if (state) state.textContent = '待保存';
  }
});

// ══════════════════ 作品集 ══════════════════

function hpWorkRow(w, i) {
  const thumb = w.url
    ? `<img class="hp-work-thumb" src="${esc(w.url)}" alt="" loading="lazy">`
    : '<span class="hp-work-thumb hp-thumb-empty">无图<br>（官网暂不显示）</span>';
  return `<div class="hp-work" data-hp-work="${i}">
    ${thumb}
    <div class="hp-work-fields">
      <input class="hp-val" data-w-title value="${esc(w.title || '')}" maxlength="128" placeholder="作品名" aria-label="作品名">
      <input class="hp-val" data-w-tag value="${esc(w.tag || '')}" maxlength="64" placeholder="赛事标签（如 智能导航大赛）" aria-label="赛事标签">
    </div>
    <label class="hp-work-show small muted"><input type="checkbox" data-w-visible ${w.visible ? 'checked' : ''}> 显示</label>
    <div class="hp-work-ops">
      ${btn('换图', 'hp-work-img', 'small', `data-id="${i}"`)}
      ${btn('上移', 'hp-work-up', 'small', `data-id="${i}"`)}
      ${btn('下移', 'hp-work-down', 'small', `data-id="${i}"`)}
      ${w.uploaded ? btn('还原', 'hp-work-reset', 'small text', `data-id="${i}"`) : ''}
      <details class="hp-more"><summary>更多</summary>${btn('删除', 'hp-work-del', 'small text', `data-id="${i}"`)}</details>
    </div>
  </div>`;
}

function worksPanel() {
  const list = _hpWorks || [];
  const spec = _hp.workSpec || { ar: [4, 3], min: [800, 600] };
  const rows = list.length ? list.map(hpWorkRow).join('') : `<div class="empty">${icon('image')}还没有作品，点「新增作品」添加</div>`;
  return `<section class="panel"><div class="panel-head"><h2>作品集（${list.length} 条）</h2><div class="row" style="gap:6px">${btn('新增作品', 'hp-work-add', 'small')}${btn('保存作品集', 'hp-works-save', 'primary')}</div></div><div class="hp-works-head"><em class="small muted">作品格统一 ${spec.ar[0]}:${spec.ar[1]}（建议 ≥${spec.min[0]}×${spec.min[1]}），上传的图会按该比例裁剪；顺序即官网顺序，取消「显示」则官网不展示但保留条目。</em></div><div class="hp-works">${rows}</div></section>`;
}

function hpSyncWorks() {
  document.querySelectorAll('[data-hp-work]').forEach((row) => {
    const w = _hpWorks[Number(row.dataset.hpWork)];
    if (!w) return;
    w.title = row.querySelector('[data-w-title]').value;
    w.tag = row.querySelector('[data-w-tag]').value;
    w.visible = row.querySelector('[data-w-visible]').checked;
  });
}

async function saveWorks() {
  if (!_hpWorks) return false;
  hpSyncWorks();
  try {
    const res = await API.request('/homepage/works', {
      method: 'POST',
      body: JSON.stringify({
        works: _hpWorks.map((w) => ({
          id: w.id || null, title: w.title, tag: w.tag, visible: w.visible !== false,
        })),
      }),
    });
    _hpWorks = (res.works || []).map((w) => ({ ...w }));
    _hp.works = _hpWorks;
    toast('作品集已保存，官网刷新后生效');
    return true;
  } catch (e) {
    toast(e.message || '保存失败', true);
    return false;
  }
}

async function addWork() {
  hpSyncWorks();
  _hpWorks = _hpWorks || [];
  _hpWorks.push({ id: null, title: '新作品', tag: '', alt: '', url: '', uploaded: false, visible: true });
  render();
  // 新条目没有 id，先落库拿到 id 再让管理员挑图，避免"加了但传不了图"
  if (await saveWorks()) {
    refreshHp();
    toast('已新增，点「换图」上传作品图');
  }
}

function moveWork(i, delta) {
  hpSyncWorks();
  const j = i + delta;
  if (j < 0 || j >= _hpWorks.length) return;
  const [w] = _hpWorks.splice(i, 1);
  _hpWorks.splice(j, 0, w);
  render();
}

// ══════════════════ 团队成员 ══════════════════

function hpMemberColorCss(key) {
  const hit = (_hp.memberColors || []).find((c) => c.key === key);
  return hit ? hit.css : 'linear-gradient(135deg,#4D7DFF,#3DE0FF)';
}

// 与后端 _member_awards 同口径：获奖履历一行一条、去空行（预览用）
function hpAwardLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12)
    .map((s) => s.slice(0, 90));
}

function hpMemberThumb(m) {
  if (m.url) return `<img class="hp-mem-avatar" src="${esc(m.url)}" alt="" loading="lazy">`;
  const initial = (m.name || '').trim().slice(0, 1) || '?';
  return `<span class="hp-mem-avatar hp-mem-letter" style="background:${esc(hpMemberColorCss(m.color))}">${esc(initial)}</span>`;
}

function hpMemberRow(m, i) {
  const colors = _hp.memberColors || [];
  const swatches = colors
    .map((c) => `<button type="button" class="hp-color-dot${c.key === m.color ? ' active' : ''}" data-m-color="${esc(c.key)}" style="background:${c.css}" title="${esc(c.label)}" aria-label="头像配色 ${esc(c.label)}"></button>`)
    .join('');
  const teacher = m.group === 'teacher';
  return `<div class="hp-member" data-hp-member="${i}">
    ${hpMemberThumb(m)}
    <div class="hp-mem-fields">
      <div class="hp-mem-line">
        <input class="hp-val" data-m-name value="${esc(m.name || '')}" maxlength="64" placeholder="姓名" aria-label="姓名">
        <input class="hp-val" data-m-role value="${esc(m.role || '')}" maxlength="64" placeholder="${teacher ? '职务（如 指导老师 · 实验室负责人）' : '角色（如 队长 · 物联网方向）'}" aria-label="角色">
      </div>
      <textarea class="hp-val hp-bio" data-m-bio maxlength="1000" rows="2" placeholder="${teacher ? '个人介绍（显示在老师卡上）' : '个人介绍（显示在成员卡上，可留空）'}" aria-label="个人介绍">${esc(m.bio || '')}</textarea>
      <textarea class="hp-val hp-bio" data-m-awards maxlength="2000" rows="3" placeholder="获奖履历（每行一条，如：2025 全国大学生电子设计竞赛 · 国家二等奖）" aria-label="获奖履历">${esc(m.awards || '')}</textarea>
      ${teacher ? `<input class="hp-val" data-m-email value="${esc(m.email || '')}" maxlength="128" placeholder="邮箱（可留空）" aria-label="邮箱">` : ''}
      <div class="hp-mem-colors" role="group" aria-label="头像配色">${swatches}</div>
    </div>
    <label class="hp-work-show small muted"><input type="checkbox" data-m-visible ${m.visible !== false ? 'checked' : ''}> 显示</label>
    <div class="hp-work-ops">
      ${btn('换头像', 'hp-member-img', 'small', `data-id="${i}"`)}
      ${m.uploaded ? btn('还原', 'hp-member-reset', 'small text', `data-id="${i}"`) : ''}
      ${btn('上移', 'hp-member-up', 'small', `data-id="${i}"`)}
      ${btn('下移', 'hp-member-down', 'small', `data-id="${i}"`)}
      <details class="hp-more"><summary>更多</summary>${btn('删除', 'hp-member-del', 'small text', `data-id="${i}"`)}</details>
    </div>
  </div>`;
}

function hpMemberSection(title, group, rows) {
  const addAct = group === 'teacher' ? 'hp-member-add-teacher' : 'hp-member-add-student';
  const body = rows.length
    ? rows.map(([m, i]) => hpMemberRow(m, i)).join('')
    : `<div class="empty">还没有${title}，点右上「新增」添加</div>`;
  return `<div class="hp-mem-sec"><div class="hp-mem-sec-head"><h3>${title}（${rows.length}）</h3>${btn(`新增${title}`, addAct, 'small')}</div>${body}</div>`;
}

function membersPanel() {
  const list = _hpMembers || [];
  const teachers = [];
  const students = [];
  list.forEach((m, i) => (m.group === 'teacher' ? teachers : students).push([m, i]));
  return `<section class="panel"><div class="panel-head"><h2>团队成员（${list.length} 人）</h2>${btn('保存团队', 'hp-members-save', 'primary')}</div><div class="hp-works-head"><em class="small muted">老师渲染成首页上方大卡（个人介绍、获奖履历与邮箱显示在卡上），学生渲染成下方网格（个人介绍与获奖履历分两块显示：介绍折叠 2 行，履历先露 2 条，其余折进「展开」）；顺序即官网顺序，取消「显示」则不展示但保留条目。未上传头像时用「姓氏 + 渐变圆」呈现，配色可选。</em></div><div class="hp-members">${hpMemberSection('老师', 'teacher', teachers)}${hpMemberSection('学生', 'student', students)}</div></section>`;
}

function hpSyncMembers() {
  document.querySelectorAll('[data-hp-member]').forEach((row) => {
    const m = _hpMembers[Number(row.dataset.hpMember)];
    if (!m) return;
    m.name = row.querySelector('[data-m-name]').value;
    m.role = row.querySelector('[data-m-role]').value;
    const bio = row.querySelector('[data-m-bio]');
    const awards = row.querySelector('[data-m-awards]');
    const email = row.querySelector('[data-m-email]');
    if (bio) m.bio = bio.value;
    if (awards) m.awards = awards.value;
    if (email) m.email = email.value;
    m.visible = row.querySelector('[data-m-visible]').checked;
    const on = row.querySelector('.hp-color-dot.active');
    if (on) m.color = on.dataset.mColor;
  });
}

async function saveMembers() {
  if (!_hpMembers) return false;
  hpSyncMembers();
  try {
    const res = await API.request('/homepage/members', {
      method: 'POST',
      body: JSON.stringify({
        members: _hpMembers.map((m) => ({
          id: m.id || null, group: m.group, name: m.name, role: m.role, bio: m.bio,
          awards: m.awards, email: m.email, color: m.color, visible: m.visible !== false,
        })),
      }),
    });
    _hpMembers = (res.members || []).map((m) => ({ ...m }));
    _hp.members = _hpMembers;
    toast('团队已保存，官网刷新后生效');
    return true;
  } catch (e) {
    toast(e.message || '保存失败', true);
    return false;
  }
}

async function addMember(group) {
  hpSyncMembers();
  _hpMembers = _hpMembers || [];
  _hpMembers.push({
    id: null, group,
    name: group === 'teacher' ? '新老师' : '新成员',
    role: group === 'teacher' ? '指导老师' : '队员',
    bio: '', awards: '', email: '',
    color: (_hp.memberColors && _hp.memberColors[0] && _hp.memberColors[0].key) || 'blue',
    url: '', uploaded: false, visible: true,
  });
  render();
  // 新条目没有 id，先落库拿到 id 再让管理员传头像，避免"加了但传不了图"
  if (await saveMembers()) {
    refreshHp();
    toast('已新增，点「换头像」上传照片或直接改姓名');
  }
}

// 组内移动：跨过异组元素，只在同组内交换位置（老师、学生各自排序）
function moveMember(i, delta) {
  hpSyncMembers();
  if (!_hpMembers || !_hpMembers[i]) return;
  const g = _hpMembers[i].group;
  let k = i + delta;
  while (k >= 0 && k < _hpMembers.length && _hpMembers[k].group !== g) k += delta;
  if (k < 0 || k >= _hpMembers.length) return;
  const [m] = _hpMembers.splice(i, 1);
  _hpMembers.splice(k, 0, m);
  render();
}

async function uploadMemberAvatar(i) {
  const m = _hpMembers[Number(i)];
  if (!m) return;
  if (!m.id) {
    if (!(await saveMembers())) return;
    refreshHp();
  }
  const file = await hpPickFile('image/*');
  if (!file) return;
  if (!/^image\//.test(file.type)) return toast('请选择图片文件', true);
  if (file.size > 25 * 1024 * 1024) return toast('原图请控制在 25MB 内（导出结果会自动压到长边 2560）', true);
  hpOpenCrop({
    key: `成员 ${m.name || ''}`.trim(),
    label: m.name,
    ar: [1, 1],
    file,
    apply: async (blob) => {
      const cur = _hpMembers[Number(i)];
      if (!cur || !cur.id) throw new Error('成员条目已变化，请刷新后重试');
      const fd = new FormData();
      fd.append('media', blob, 'avatar.webp');
      fd.append('id', cur.id);
      await API.request('/homepage/members/avatar', { method: 'POST', body: fd });
    },
  });
}

async function resetMemberAvatar(i) {
  const m = _hpMembers[Number(i)];
  if (!m || !m.id) return;
  try {
    await API.request('/homepage/members/reset', { method: 'POST', body: JSON.stringify({ id: m.id }) });
    toast('已还原为「姓氏 + 渐变圆」头像');
    refreshHp();
  } catch (e) {
    toast(e.message || '还原失败', true);
  }
}

// ══════════════════ 报名材料 ══════════════════

const hpUploadedSizes = new Map();
function hpDocRow(d, i) {
  const fileSize = Number(d.size || hpUploadedSizes.get(d.id));
  const sizeLabel = fileSize > 0 ? (fileSize >= 1048576 ? (fileSize / 1048576).toFixed(1) + ' MB' : Math.ceil(fileSize / 1024) + ' KB') : '';
  const status = !d.id || _hpDocChanged ? '待保存' : !d.uploaded ? '待上传' : d.visible === false ? '已隐藏' : '官网可见';
  const badge = d.uploaded && d.ext
    ? `<span class="hp-doc-type">${esc(d.ext)}</span>`
    : '<span class="hp-work-thumb hp-thumb-empty">未上传<br>（官网暂不显示）</span>';
  return `<div class="hp-work" data-hp-doc="${i}">
    ${badge}
    <div class="hp-work-fields">
      <div class="hp-file-info"><span class="hp-file-state">${status}</span> ${esc([d.name, sizeLabel].filter(Boolean).join(' · '))}</div>
      <input class="hp-val" data-d-title value="${esc(d.title || '')}" maxlength="128" placeholder="文档名称（如 2026 招新报名指南）" aria-label="文档名称">
      <input class="hp-val" data-d-note value="${esc(d.note || '')}" maxlength="128" placeholder="说明（可选，如 招新必读）" aria-label="说明">
    </div>
    <label class="hp-work-show small muted"><input type="checkbox" data-d-visible ${d.visible !== false ? 'checked' : ''}> 显示</label>
    <div class="hp-work-ops">
      ${btn(d.uploaded ? '换文件' : '上传文件', 'hp-doc-file', 'small', `data-id="${i}"`)}
      ${d.url ? `<a class="btn small" href="${esc(d.url)}">下载</a>` : ''}
      ${btn('上移', 'hp-doc-up', 'small', `data-id="${i}"`)}
      ${btn('下移', 'hp-doc-down', 'small', `data-id="${i}"`)}
      <details class="hp-more"><summary>更多</summary>${btn('删除', 'hp-doc-del', 'small text', `data-id="${i}"`)}</details>
    </div>
  </div>`;
}

function docsPanel() {
  const list = _hpDocs || [];
  const empty = !list.length && !_hpDocChanged;
  const rows = list.map(hpDocRow).join('');
  return `<section class="panel"><div class="panel-head"><h2>报名材料</h2>${empty ? '' : `<div class="row">${btn('新增文档', 'hp-doc-add', 'small')}${btn('保存材料', 'hp-docs-save', 'primary')}</div>`}</div>
    <div class="hp-works">${empty ? `<div class="hp-doc-empty">${icon('file')}<h3>添加报名材料</h3><p>支持 PDF、DOC、DOCX，每份不超过 20 MB。</p>${btn('新增文档', 'hp-doc-add', 'primary')}</div>`
      : `<p class="muted small">上传会立即更新文件。勾选「显示」并保存后，访客可在<a href="/#join" target="_blank" rel="noopener">官网「加入我们」</a>下载。</p>${rows}`}
    </div></section>`;
}

function hpSyncDocs() {
  document.querySelectorAll('[data-hp-doc]').forEach((row) => {
    const d = _hpDocs[Number(row.dataset.hpDoc)];
    if (!d) return;
    d.title = row.querySelector('[data-d-title]').value;
    d.note = row.querySelector('[data-d-note]').value;
    d.visible = row.querySelector('[data-d-visible]').checked;
  });
}

async function saveDocs() {
  if (!_hpDocs) return false;
  hpSyncDocs();
  try {
    const res = await API.request('/homepage/docs', {
      method: 'POST',
      body: JSON.stringify({
        docs: _hpDocs.map((d) => ({
          id: d.id || null, title: d.title, note: d.note, visible: d.visible !== false,
        })),
      }),
    });
    _hpDocs = (res.docs || []).map((d) => ({ ...d }));
    _hp.docs = _hpDocs;
    _hpDocChanged = false;
    toast('报名材料已保存，官网刷新后生效');
    return true;
  } catch (e) {
    toast(e.message || '保存失败', true);
    return false;
  }
}

async function addDoc() {
  hpSyncDocs();
  _hpDocs = _hpDocs || [];
  _hpDocs.push({ id: null, title: '新报名材料', note: '', url: '', name: '', ext: '', uploaded: false, visible: false });
  render();
  // 新条目没有 id，先落库拿到 id 再上传文件，避免"加了但传不了"
  if (await saveDocs()) {
    refreshHp();
    toast('已创建隐藏文档，请上传文件');
  }
}

function moveDoc(i, delta) {
  hpSyncDocs();
  const j = i + delta;
  if (j < 0 || j >= _hpDocs.length) return;
  _hpDocChanged = true;
  const [d] = _hpDocs.splice(i, 1);
  _hpDocs.splice(j, 0, d);
  render();
}

// 文档绝不走图片裁剪层：必须以真实文件名提交，后端按后缀白名单 + 魔数识别类型
// （统一写死成 doc.pdf 会把 docx 判成非法文件直接 400，与视频上传是同一个坑）
async function hpSendDoc(id, file) {
  const fd = new FormData();
  fd.append('media', file, file.name);
  fd.append('id', id);
  return API.request('/homepage/docs/file', { method: 'POST', body: fd });
}

async function uploadDocFile(i) {
  if (!_hpDocs || !_hpDocs[Number(i)]) return;
  if (!_hpDocs[Number(i)].id && !(await saveDocs())) return; // 落库后 _hpDocs 已是带 id 的新数组
  const cur = _hpDocs[Number(i)];
  if (!cur || !cur.id) return toast('条目已变化，请刷新后重试', true);
  const file = await hpPickFile('.pdf,.doc,.docx');
  if (!file) return;
  if (!/\.(pdf|doc|docx)$/i.test(file.name)) return toast('仅支持 pdf / doc / docx 文件', true);
  if (file.size > 20 * 1024 * 1024) return toast('文档不能超过 20MB', true);
  try {
    const uploaded = await hpSendDoc(cur.id, file);
    hpUploadedSizes.set(cur.id, file.size);
    Object.assign(cur, {name: uploaded.name, ext: uploaded.ext, url: uploaded.url, uploaded: true});
    toast(cur.visible ? '文件已更新' : '上传完成，勾选显示并保存后公开');
    render();
  } catch (e) {
    toast(e.message || '上传失败', true);
  }
}

// ══════════════════ 学术成果与行业实时热点 ══════════════════

function hpAchievementRow(a, i) {
  const kinds = _hp.achievementKinds || [
    { key: 'paper', label: '学术论文' },
    { key: 'patent', label: '发明专利' },
    { key: 'opensource', label: '开源项目' },
    { key: 'award', label: '竞赛荣誉' },
    { key: 'hotspot', label: '行业深度' },
  ];
  const opts = kinds.map((k) => `<option value="${esc(k.key)}" ${a.kind === k.key ? 'selected' : ''}>${esc(k.label)}</option>`).join('');
  const tagsStr = Array.isArray(a.tags) ? a.tags.join(', ') : String(a.tags || '');
  return `<div class="hp-ach-card" data-hp-ach="${i}">
    <div class="hp-ach-head">
      <select class="hp-val hp-ach-kind" data-a-kind aria-label="条目类型">${opts}</select>
      <input class="hp-val" data-a-title value="${esc(a.title || '')}" maxlength="120" placeholder="标题（论文题目、开源项目、奖项或行业专题）" aria-label="标题">
      <div class="hp-ach-flags">
        <label class="small muted"><input type="checkbox" data-a-featured ${a.featured ? 'checked' : ''}> 置顶播报</label>
        <label class="small muted"><input type="checkbox" data-a-visible ${a.visible !== false ? 'checked' : ''}> 展示</label>
      </div>
    </div>
    <div class="hp-ach-meta">
      <input class="hp-val" data-a-venue value="${esc(a.venue || '')}" maxlength="80" placeholder="来源 / 期刊会议 / 赛事名称" aria-label="来源">
      <input class="hp-val" data-a-authors value="${esc(a.authors || '')}" maxlength="80" placeholder="作者或团队（可选）" aria-label="作者">
      <input class="hp-val" data-a-date value="${esc(a.date || '')}" maxlength="20" placeholder="日期（如 2026-09）" aria-label="日期">
    </div>
    <div class="hp-ach-meta">
      <input class="hp-val" data-a-url value="${esc(a.url || '')}" maxlength="500" placeholder="原文 / 论文 / GitHub 链接（可选，https://…）" aria-label="原文链接">
      <input class="hp-val" data-a-tags value="${esc(tagsStr)}" maxlength="120" placeholder="关键词标签（逗号分隔，如 具身智能, SLAM, VLA）" aria-label="标签">
    </div>
    <textarea class="hp-val" data-a-summary rows="2" maxlength="1200" placeholder="速读摘要与核心亮点，访客在官网可直接快速阅读…" aria-label="摘要">${esc(a.summary || '')}</textarea>
    <div class="hp-work-ops">
      ${btn('AI 提炼摘要', 'hp-ach-ai-sum', 'small', `data-id="${i}"`)}
      ${btn('上移', 'hp-ach-up', 'small', `data-id="${i}"`)}
      ${btn('下移', 'hp-ach-down', 'small', `data-id="${i}"`)}
      ${btn('删除', 'hp-ach-del', 'small text', `data-id="${i}"`)}
    </div>
  </div>`;
}

function hpFeedRow(f, i) {
  return `<div class="hp-feed-row" data-hp-feed="${i}">
    <label class="hp-feed-on"><input type="checkbox" data-f-enabled ${f.enabled ? 'checked' : ''} aria-label="启用该源"></label>
    <input class="hp-val" data-f-name value="${esc(f.name || '')}" maxlength="40" placeholder="来源名称（如 arXiv cs.RO）" aria-label="来源名称">
    <input class="hp-val hp-feed-cat" data-f-cat value="${esc(f.category || '行业热点')}" maxlength="24" placeholder="分类标签" aria-label="分类">
    <input class="hp-val hp-feed-url" data-f-url value="${esc(f.url || '')}" maxlength="300" placeholder="RSS / Atom 订阅链接（https://…）" aria-label="订阅地址">
    ${btn('移除', 'hp-feed-del', 'small text', `data-id="${i}"`)}
  </div>`;
}

function insightsPanel() {
  const cfg = _hpInsightsCfg || { autoPlay: true, intervalSec: 6, maxNews: 12, feeds: [] };
  const list = _hpAchievements || [];
  const lastSync = cfg.lastSync;
  const llm = _hp.llmStatus || {};
  const llmNote = llm.keySet
    ? `DeepSeek 大模型已接入（模型：${llm.model || 'deepseek-chat'}，来源：${llm.keySource === 'web' ? '后台配置' : '环境变量'}）`
    : `DeepSeek 大模型接口已预留（默认 ${llm.model || 'deepseek-chat'}，暂未配置 API Key；填入密钥后可自动生成行业快报与论文速读摘要）`;
  const deepSeekBtn = typeof deepSeekConfigButton === 'function' ? deepSeekConfigButton() : '';
  const syncSummary = lastSync?.syncedAt
    ? `上次同步：${new Date(lastSync.syncedAt).toLocaleString('zh-CN')}（源 ${lastSync.feedCount || 0} 个，新增 ${lastSync.added || 0} 条${lastSync.errors?.length ? `，${lastSync.errors.length} 个源暂不可达` : ''}）`
    : '尚未手动同步行业源；勾选下方推荐源或添加自定义 RSS/Atom 链接后即可一键抓取。';
  const feedsHtml = (cfg.feeds || []).map(hpFeedRow).join('');
  const achHtml = list.map(hpAchievementRow).join('');
  return `<div class="hp-ins-stack">
    <section class="panel">
      <div class="panel-head">
        <h2>行业实时热点源与播报</h2>
        <div class="row">
          ${deepSeekBtn}
          ${btn('AI 生成行业快报', 'hp-ins-ai-brief', 'small')}
          ${btn('新增订阅源', 'hp-feed-add', 'small')}
          ${btn(_hpSyncing ? '同步中…' : '立即抓取热点', 'hp-ins-sync', 'small')}
          ${btn('一键启用推荐源并抓取', 'hp-ins-sync-all', 'small')}
          ${btn('保存播报配置', 'hp-ins-cfg-save', 'primary')}
        </div>
      </div>
      <div class="hp-ins-box">
        <p class="muted small">官网「学术成果与行业前沿」会自动汇总「实时动态」中的公开资讯与下方 RSS/Atom 订阅源，并在前台实时轮播，方便访客速读。<a href="/#insights" target="_blank" rel="noopener">查看官网专区 ↗</a></p>
        <div class="hp-sync-note small"><strong>大模型状态：</strong>${esc(llmNote)}</div>
        <div class="hp-ins-controls">
          <label class="hp-check-pill"><input type="checkbox" id="hpInsAutoPlay" ${cfg.autoPlay !== false ? 'checked' : ''}> 自动轮播行业热点</label>
          <label class="hp-inline-field">轮播间隔（秒）<input class="hp-val" id="hpInsInterval" type="number" min="3" max="30" value="${Number(cfg.intervalSec || 6)}"></label>
          <label class="hp-inline-field">官网展示最新热点数<input class="hp-val" id="hpInsMaxNews" type="number" min="3" max="30" value="${Number(cfg.maxNews || 12)}"></label>
        </div>
        <div class="hp-sync-note small muted">${esc(syncSummary)}${cfg.envFeedCount ? ` · 环境变量已配置 ${cfg.envFeedCount} 个源` : ''}</div>
        <div class="hp-feed-list">${feedsHtml || '<p class="muted small">暂无订阅源，点右上角「新增订阅源」添加 RSS/Atom 地址。</p>'}</div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>学术成果与精选专栏</h2>
        <div class="row">
          ${btn('新增成果条目', 'hp-ach-add', 'small')}
          ${btn('保存学术成果', 'hp-ach-save', 'primary')}
        </div>
      </div>
      <div class="hp-ins-box">
        <p class="muted small">录入论文、发明专利、开源项目、竞赛获奖或行业深度解读；访客可在官网按分类筛选、点击速读或一键分享单条直达链接。</p>
        <div class="hp-ach-list">${achHtml || '<p class="muted small">暂无成果条目，点击「新增成果条目」开始录入。</p>'}</div>
      </div>
    </section>
  </div>`;
}

function sharePanel() {
  const s = _hpShare || {};
  const title = s.title || '具身智能实验室 · 湖南科技学院';
  const desc = s.description || '';
  const ogImg = s.ogImage || '/assets/img/hero.webp';
  return `<section class="panel">
    <div class="panel-head">
      <h2>分享卡片与 SEO 优化</h2>
      <div class="row">
        <a class="btn small" href="/sitemap.xml" target="_blank" rel="noopener">Sitemap ↗</a>
        <a class="btn small" href="/robots.txt" target="_blank" rel="noopener">Robots ↗</a>
        <a class="btn small" href="/rss.xml" target="_blank" rel="noopener">RSS 订阅 ↗</a>
        ${btn('保存分享与 SEO', 'hp-share-save', 'primary')}
      </div>
    </div>
    <div class="hp-ins-box hp-share-grid">
      <div class="hp-share-form">
        <label class="hp-row"><span class="hp-label">站点名称（og:site_name / RSS 频道名）</span>
          <input class="hp-val" id="hpShareSiteName" value="${esc(s.siteName || '具身智能实验室')}" maxlength="60"></label>
        <label class="hp-row"><span class="hp-label">分享与搜索标题（&lt;title&gt; / og:title）</span>
          <input class="hp-val" id="hpShareTitle" value="${esc(title)}" maxlength="100"></label>
        <label class="hp-row"><span class="hp-label">分享摘要与 SEO 描述（description / og:description）</span>
          <textarea class="hp-val" id="hpShareDesc" rows="3" maxlength="300">${esc(desc)}</textarea></label>
        <label class="hp-row"><span class="hp-label">SEO 关键词（英文逗号分隔）</span>
          <input class="hp-val" id="hpShareKeywords" value="${esc(s.keywords || '')}" maxlength="300"></label>
        <label class="hp-row"><span class="hp-label">社交分享封面图路径（og:image / twitter:image，支持站内 /assets/... 或 /media/... 路径）</span>
          <input class="hp-val" id="hpShareOgImage" value="${esc(ogImg)}" maxlength="300" placeholder="/assets/img/hero.webp"></label>
      </div>
      <aside class="hp-share-preview-wrap">
        <div class="small muted" style="margin-bottom:8px">微信 / 社交媒体转发卡片预览</div>
        <div class="hp-share-card" id="hpSharePreview">
          <img src="${esc(ogImg)}" alt="分享封面预览" onerror="this.style.opacity='.25'">
          <div class="hp-share-card-body">
            <strong id="hpSharePrevTitle">${esc(title)}</strong>
            <p id="hpSharePrevDesc">${esc(desc || '请输入分享摘要…')}</p>
            <span class="small muted">${esc(location.host)} · Open Graph + JSON-LD</span>
          </div>
        </div>
        <p class="small muted" style="margin-top:12px">系统会自动按当前域名生成 Canonical、Open Graph、Twitter Card、JSON-LD 结构化数据，并提供 <code>/sitemap.xml</code>、<code>/robots.txt</code> 与 <code>/rss.xml</code>。</p>
      </aside>
    </div>
  </section>`;
}

function hpSyncAchievements() {
  document.querySelectorAll('[data-hp-ach]').forEach((row) => {
    const a = _hpAchievements && _hpAchievements[Number(row.dataset.hpAch)];
    if (!a) return;
    a.kind = row.querySelector('[data-a-kind]').value;
    a.title = row.querySelector('[data-a-title]').value;
    a.venue = row.querySelector('[data-a-venue]').value;
    a.authors = row.querySelector('[data-a-authors]').value;
    a.date = row.querySelector('[data-a-date]').value;
    a.url = row.querySelector('[data-a-url]').value;
    a.tags = row.querySelector('[data-a-tags]').value.split(/[,，、]+/).map((s) => s.trim()).filter(Boolean);
    a.summary = row.querySelector('[data-a-summary]').value;
    a.featured = row.querySelector('[data-a-featured]').checked;
    a.visible = row.querySelector('[data-a-visible]').checked;
  });
}

function hpSyncInsightsCfg() {
  if (!_hpInsightsCfg) return;
  const ap = document.getElementById('hpInsAutoPlay');
  const iv = document.getElementById('hpInsInterval');
  const mx = document.getElementById('hpInsMaxNews');
  if (ap) _hpInsightsCfg.autoPlay = ap.checked;
  if (iv) _hpInsightsCfg.intervalSec = Number(iv.value || 6);
  if (mx) _hpInsightsCfg.maxNews = Number(mx.value || 12);
  document.querySelectorAll('[data-hp-feed]').forEach((row) => {
    const f = _hpInsightsCfg.feeds[Number(row.dataset.hpFeed)];
    if (!f) return;
    f.enabled = row.querySelector('[data-f-enabled]').checked;
    f.name = row.querySelector('[data-f-name]').value;
    f.category = row.querySelector('[data-f-cat]').value;
    f.url = row.querySelector('[data-f-url]').value;
  });
}

function hpSyncShare() {
  const siteName = document.getElementById('hpShareSiteName');
  if (!siteName) return;
  _hpShare = {
    siteName: siteName.value,
    title: document.getElementById('hpShareTitle')?.value || '',
    description: document.getElementById('hpShareDesc')?.value || '',
    keywords: document.getElementById('hpShareKeywords')?.value || '',
    ogImage: document.getElementById('hpShareOgImage')?.value || '/assets/img/hero.webp',
  };
}

async function saveAchievements() {
  hpSyncAchievements();
  try {
    const res = await API.request('/homepage/achievements', {
      method: 'POST',
      body: JSON.stringify({ achievements: _hpAchievements || [] }),
    });
    _hpAchievements = (res.achievements || []).map((a) => ({ ...a, tags: [...(a.tags || [])] }));
    _hp.achievements = _hpAchievements;
    toast('学术成果与专栏已保存，官网刷新即生效');
    render();
  } catch (e) {
    toast(e.message || '保存失败', true);
  }
}

async function saveInsightsCfg() {
  hpSyncInsightsCfg();
  try {
    const res = await API.request('/homepage/insights-config', {
      method: 'POST',
      body: JSON.stringify({ insightsConfig: _hpInsightsCfg }),
    });
    _hpInsightsCfg = { ..._hpInsightsCfg, ...(res.insightsConfig || {}) };
    toast('热点播报与订阅源配置已保存');
    render();
  } catch (e) {
    toast(e.message || '保存失败', true);
  }
}

async function syncInsightsNow(enableDefaults = false) {
  if (_hpSyncing) return;
  hpSyncInsightsCfg();
  _hpSyncing = true;
  render();
  try {
    if (!enableDefaults) {
      await API.request('/homepage/insights-config', {
        method: 'POST',
        body: JSON.stringify({ insightsConfig: _hpInsightsCfg }),
      });
    }
    const res = await API.request('/homepage/insights/sync', {
      method: 'POST',
      body: JSON.stringify({ enableDefaults }),
    });
    toast(res.feedCount ? `已检查 ${res.feedCount} 个行业源，新增 ${res.added} 条实时热点` : '尚未启用任何 RSS 订阅源');
    refreshHp();
  } catch (e) {
    toast(e.message || '同步失败', true);
  } finally {
    _hpSyncing = false;
    render();
  }
}

async function saveShareCfg() {
  hpSyncShare();
  try {
    const res = await API.request('/homepage/insights-config', {
      method: 'POST',
      body: JSON.stringify({ share: _hpShare }),
    });
    _hpShare = { ...(res.share || _hpShare) };
    _hp.share = _hpShare;
    toast('分享卡片与 SEO 配置已保存，刷新官网立即生效');
    render();
  } catch (e) {
    toast(e.message || '保存失败', true);
  }
}

async function hpGenerateAiBrief() {
  try {
    toast('正在生成行业速读快报…');
    const data = await API.request('/homepage/insights/ai-brief', { method: 'POST', body: '{}' });
    const modeTip = data.mode === 'llm'
      ? `由 DeepSeek（${data.model}）生成，可直接发布到官网播报条置顶展示。`
      : `当前未配置 DeepSeek API Key（或调用降级），以下为本地结构化汇总预览；点击「DeepSeek 配置」填入密钥即可切换大模型生成。`;
    modal(
      'AI 行业速读快报预览',
      `<p class="muted small">${esc(modeTip)}</p>
      <div class="field"><label>快报标题</label><input name="title" value="${esc(data.title || '')}" maxlength="120" required></div>
      <div class="field" style="margin-top:12px"><label>快报正文</label><textarea name="summary" rows="8" maxlength="2000" required>${esc(data.summary || '')}</textarea></div>`,
      '发布到官网播报',
      async (f) => {
        await API.request('/homepage/insights/ai-brief', {
          method: 'POST',
          body: JSON.stringify({
            publish: true,
            title: f.get('title').trim(),
            summary: f.get('summary').trim(),
          }),
        });
        document.querySelector('#modal')?.close();
        toast('行业快报已置顶发布到官网');
        refreshHp();
      },
    );
  } catch (e) {
    toast(e.message || '生成快报失败', true);
  }
}

async function hpSummarizeAchievement(i) {
  hpSyncAchievements();
  const item = _hpAchievements && _hpAchievements[Number(i)];
  if (!item || !item.title.trim()) return toast('请先填写条目标题', true);
  try {
    toast('正在提炼速读摘要…');
    const data = await API.request('/homepage/insights/ai-summarize', {
      method: 'POST',
      body: JSON.stringify({ title: item.title, source: item.venue, summary: item.summary }),
    });
    item.summary = data.summary || item.summary;
    render();
    toast(data.mode === 'llm' ? `已由 DeepSeek（${data.model}）提炼摘要，点「保存学术成果」生效` : '尚未配置 DeepSeek Key，已保留本地摘要');
  } catch (e) {
    toast(e.message || '提炼失败', true);
  }
}

// ══════════════════ 裁剪层（上传即裁剪） ══════════════════

let _crop = null;

function hpCropLayout() {
  if (!_crop) return;
  const stage = document.getElementById('hpCropStage');
  const img = document.getElementById('hpCropImg');
  if (!stage || !img || !_crop.srcW) return;
  _crop.vw = stage.clientWidth;
  _crop.vh = stage.clientHeight;
  const base = Math.max(_crop.vw / _crop.srcW, _crop.vh / _crop.srcH); // cover：始终铺满取景框
  const s = base * _crop.z;
  _crop.dw = _crop.srcW * s;
  _crop.dh = _crop.srcH * s;
  _crop.s = s;
  hpCropClamp();
}

function hpCropClamp() {
  const { vw, vh, dw, dh } = _crop;
  _crop.ox = Math.min(0, Math.max(vw - dw, _crop.ox));
  _crop.oy = Math.min(0, Math.max(vh - dh, _crop.oy));
}

function hpCropPaint() {
  if (!_crop) return;
  const img = document.getElementById('hpCropImg');
  if (!img) return;
  hpCropClamp();
  img.style.width = _crop.dw + 'px';
  img.style.height = _crop.dh + 'px';
  img.style.left = _crop.ox + 'px';
  img.style.top = _crop.oy + 'px';
  const out = document.getElementById('hpCropSize');
  if (out) {
    const size = hpCropOutSize();
    out.textContent = `导出 ${size.w}×${size.h}（原图 ${_crop.srcW}×${_crop.srcH}）`;
  }
}

// 导出尺寸：严格按取景框比例算，长边 ≤2560，避免触发 10MB 上限
function hpCropOutSize() {
  const [aw, ah] = _crop.ar;
  const rectW = _crop.vw / _crop.s;
  const rectH = _crop.vh / _crop.s;
  const longEdge = Math.min(2560, Math.max(rectW, rectH));
  const landscape = rectW >= rectH;
  return {
    w: Math.max(1, Math.round(landscape ? longEdge : longEdge * (aw / ah))),
    h: Math.max(1, Math.round(landscape ? longEdge * (ah / aw) : longEdge)),
  };
}

function hpCropInit() {
  const stage = document.getElementById('hpCropStage');
  const img = document.getElementById('hpCropImg');
  if (!stage || !img) return;
  _crop.vw = stage.clientWidth;
  _crop.vh = stage.clientHeight;
  if (!img.complete || !img.naturalWidth) {
    img.addEventListener('load', () => {
      _crop.srcW = img.naturalWidth;
      _crop.srcH = img.naturalHeight;
      hpCropLayout();
      hpCropPaint();
    }, { once: true });
    return;
  }
  _crop.srcW = img.naturalWidth;
  _crop.srcH = img.naturalHeight;
  hpCropLayout();
  hpCropPaint();
}

/**
 * 打开裁剪层。opts = { key, ar:[w,h], file?, srcUrl?, apply(blob, sourceFile?) }
 * 取景框比例 = 该位的目标比例，导出即目标比例，于是线上再也不会有"被裁"这一说。
 */
function hpOpenCrop(opts) {
  const [aw, ah] = opts.ar;
  _crop = { ar: opts.ar, z: 1, ox: 0, oy: 0, s: 1, dw: 0, dh: 0, vw: 0, vh: 0, srcW: 0, srcH: 0, src: null, file: opts.file || null, drag: null };
  const url = opts.file ? URL.createObjectURL(opts.file) : opts.srcUrl;
  _crop.src = url;
  modal(
    `裁剪配图 · ${opts.label || opts.key}`,
    `<div class="hp-crop"><div class="hp-crop-stage" id="hpCropStage" style="aspect-ratio:${aw}/${ah}"><img id="hpCropImg" alt="" src="${esc(url)}"><span class="hp-crop-grid"></span></div>
    <div class="hp-crop-ctl"><label class="small muted">缩放</label><input type="range" id="hpCropZoom" min="100" max="400" value="100" aria-label="裁剪缩放"><span class="mono small" id="hpCropSize">—</span></div>
    <p class="small muted hp-crop-tip">拖动图片调整取景（滚轮或滑块缩放）· 取景框比例 ${aw}:${ah} 即该位的目标比例，导出后线上不会被再裁</p></div>`,
    '上传裁剪结果',
    async () => {
      const blob = await hpCropExport();
      if (!blob) throw new Error('裁剪失败，请重试');
      await opts.apply(blob, opts.file);
      document.querySelector('#modal').close();
      toast('已更新，官网刷新后生效');
      refreshHp();
    },
  );
  requestAnimationFrame(() => {
    hpCropInit();
    const stage = document.getElementById('hpCropStage');
    if (!stage) return;
    const slider = document.getElementById('hpCropZoom');
    if (slider) {
      slider.addEventListener('input', () => hpCropZoomTo(Number(slider.value) / 100));
      slider.value = 100;
    }
    let dragging = null;
    stage.addEventListener('pointerdown', (e) => {
      if (!_crop || !_crop.srcW) return;
      dragging = { x: e.clientX, y: e.clientY, ox: _crop.ox, oy: _crop.oy };
      stage.setPointerCapture(e.pointerId);
      stage.classList.add('dragging');
    });
    stage.addEventListener('pointermove', (e) => {
      if (!dragging || !_crop) return;
      _crop.ox = dragging.ox + (e.clientX - dragging.x);
      _crop.oy = dragging.oy + (e.clientY - dragging.y);
      hpCropPaint();
    });
    const stop = () => { dragging = null; stage.classList.remove('dragging'); };
    stage.addEventListener('pointerup', stop);
    stage.addEventListener('pointercancel', stop);
    stage.addEventListener('wheel', (e) => {
      if (!_crop || !_crop.srcW) return;
      e.preventDefault();
      hpCropZoomTo(_crop.z * (e.deltaY < 0 ? 1.08 : 1 / 1.08));
    }, { passive: false });
  });
}

// 以取景框中心为锚点缩放，手感跟常用图片编辑器一致
function hpCropZoomTo(z) {
  if (!_crop) return;
  const next = Math.min(4, Math.max(1, z));
  const cx = (_crop.vw / 2 - _crop.ox) / _crop.s;
  const cy = (_crop.vh / 2 - _crop.oy) / _crop.s;
  _crop.z = next;
  hpCropLayout();
  _crop.ox = _crop.vw / 2 - cx * _crop.s;
  _crop.oy = _crop.vh / 2 - cy * _crop.s;
  hpCropPaint();
  const slider = document.getElementById('hpCropZoom');
  if (slider) slider.value = Math.round(next * 100);
}

async function hpCropExport() {
  if (!_crop || !_crop.srcW) return null;
  const img = document.getElementById('hpCropImg');
  const rectW = _crop.vw / _crop.s;
  const rectH = _crop.vh / _crop.s;
  const { w: outW, h: outH } = hpCropOutSize();
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, -_crop.ox / _crop.s, -_crop.oy / _crop.s, rectW, rectH, 0, 0, outW, outH);
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/webp', 0.9));
  return blob && blob.size ? blob : null;
}

function hpPickFile(accept) {
  return new Promise((res) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => res(input.files[0] || null);
    input.click();
  });
}

// ══════════════════ 实时预览 ══════════════════

function hpPreviewHint(show) {
  const pane = document.querySelector('.hp-preview-pane');
  if (!pane) return;
  const tip = pane.querySelector('.hp-preview-tip');
  if (!show) {
    if (tip) tip.remove();
    return;
  }
  if (tip) return;
  const html = '<p class="small muted hp-preview-tip">本地开发环境里同源托管的是管理端自身（官网静态站由生产 nginx 提供），这里显示的不是官网；预览效果请在生产环境的管理端查看。</p>';
  const head = pane.querySelector('.hp-preview-head');
  if (head) head.insertAdjacentHTML('afterend', html);
  else pane.insertAdjacentHTML('afterbegin', html);
}

function hpPreviewPost(extra) {
  const frame = document.getElementById('hpPreview');
  if (!_hp || !frame || !frame.contentWindow) return;
  const images = {};
  (_hp.images || []).forEach((img) => {
    img = {...img, ...hpFrames.get(img.key)};
    const card = document.querySelector(`.hp-img-card[data-hp-card="${img.key}"]`);
    images[img.key] = {
      type: img.type,
      url: img.url,
      alt: img.alt,
      fit: card ? card.dataset.fit : img.fit,
      focus_x: card ? Number(card.dataset.fx) : img.focus_x,
      focus_y: card ? Number(card.dataset.fy) : img.focus_y,
      zoom: card ? Number(card.dataset.zoom) : img.zoom,
    };
  });
  const text = Object.fromEntries((_hp.texts || []).map(t => [t.key, t.value]));
  document.querySelectorAll('.hp-val[data-hp-key]').forEach((i) => {
    text[i.dataset.hpKey] = i.value;
  });
  const works = (_hpWorks || []).filter(w => w.visible !== false).map((w) => ({ url: w.url, title: w.title, tag: w.tag, alt: w.alt, visible: w.visible }));
  // 团队：与公开接口同构，color 解析成渐变 CSS、initial 缺失时取姓名首字
  if (_hpMembers) hpSyncMembers();
  const members = { teachers: [], students: [] };
  (_hpMembers || []).forEach((m) => {
    if (m.visible === false) return;
    (m.group === 'teacher' ? members.teachers : members.students).push({
      name: m.name, role: m.role, bio: m.bio, awards: hpAwardLines(m.awards), email: m.email,
      initial: (m.name || '').trim().slice(0, 1),
      color: hpMemberColorCss(m.color), avatar: m.url || '', alt: m.alt || m.name,
    });
  });
  // 报名材料：与公开接口同构，只带「可见 + 已上传」的条目
  if (_hpDocs) hpSyncDocs();
  const docs = (_hpDocs || [])
    .filter((d) => d.uploaded && d.url && d.visible !== false)
    .map((d) => ({ url: d.url, name: d.name, title: d.title, ext: d.ext, note: d.note }));
  frame.contentWindow.postMessage({ type: 'hp-preview', images, text, works, members, docs, focusKey: _hpFocusKey, ...(extra || {}) }, location.origin);
}



// ══════════════════ 预览盒绘制 ══════════════════

function hpPaint(card) {
  const wrap = card.querySelector('.hp-thumb-wrap');
  if (wrap) {
    wrap.style.setProperty('--hp-fit', card.dataset.fit);
    wrap.style.setProperty('--hp-focus-x', card.dataset.fx + '%');
    wrap.style.setProperty('--hp-focus-y', card.dataset.fy + '%');
    wrap.style.setProperty('--hp-zoom', String(Number(card.dataset.zoom) / 100));
  }
  card.querySelectorAll('.hp-fit-opt').forEach((b) => b.classList.toggle('active', b.dataset.fit === card.dataset.fit));
  card.querySelectorAll('.hp-focus-dot').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.fx) === Number(card.dataset.fx) && Number(b.dataset.fy) === Number(card.dataset.fy));
  });
  const val = card.querySelector('.hp-zoom-val');
  if (val) val.textContent = card.dataset.zoom + '%';
  hpSee(card);
  _hpFocusKey = card.dataset.hpCard;
  hpFrames.set(_hpFocusKey, {
    fit: card.dataset.fit, focus_x: Number(card.dataset.fx), focus_y: Number(card.dataset.fy),
    zoom: Number(card.dataset.zoom), alt: card.querySelector('.hp-alt').value,
  });
  clearTimeout(_hpPreviewTimer);
  _hpPreviewTimer = setTimeout(() => hpPreviewPost(), 70);
}

// 预计可见比例 = min(素材比例, 容器比例) / max(…)：cover 下正好等于画面保留的面积占比
function hpSee(card) {
  const out = card.querySelector('.hp-see');
  if (!out) return;
  const el = card.querySelector('.hp-thumb');
  const nw = (el && (el.naturalWidth || el.videoWidth)) || 0;
  const nh = (el && (el.naturalHeight || el.videoHeight)) || 0;
  if (!nw || !nh) {
    out.textContent = '预计可见 —';
    out.classList.remove('warn');
    return;
  }
  const tooSmall = Math.min(nw / Number(card.dataset.minW), nh / Number(card.dataset.minH)) < 1;
  if (card.dataset.fit === 'contain') {
    out.textContent = `素材 ${nw}×${nh} · 完整显示`;
    out.classList.toggle('warn', tooSmall);
    return;
  }
  const mediaAr = nw / nh;
  const boxAr = Number(card.dataset.arW) / Number(card.dataset.arH);
  const pct = Math.round((Math.min(mediaAr, boxAr) / Math.max(mediaAr, boxAr)) * 100);
  out.textContent = `素材 ${nw}×${nh} · 可见 ${pct}%`;
  out.classList.toggle('warn', pct < 85 || tooSmall);
}

// 缩略图尺寸就绪后算可见比例：load 不冒泡，必须用捕获阶段委托；
// 缓存命中的图片同样会派发 load，无需额外初扫。
['load', 'loadedmetadata'].forEach((evt) => {
  document.addEventListener(
    evt,
    (e) => {
      const el = e.target;
      // 预览 iframe 也是靠 load 事件触发首帧同步（每次重建都会重新触发）
      if (el && el.id === 'hpPreview') {
        // 本地开发时后端同源托管的是管理端自身（官网静态站由生产 nginx 的 location = / 提供），
        // 这里认一下 window.CONFIG 给出提示，免得把管理端页面当成"官网预览坏了"
        let selfApp = false;
        try {
          selfApp = !!(el.contentWindow && el.contentWindow.CONFIG);
        } catch (err) {
          selfApp = false; // 跨源读不到 = 它确实不是本项目页面
        }
        hpPreviewHint(selfApp);
        hpPreviewPost();
        return;
      }
      if (!el || !el.classList || !el.classList.contains('hp-thumb')) return;
      const card = el.closest('.hp-img-card');
      if (card) hpSee(card);
    },
    true,
  );
});

// 构图控件交互（顶层委托一次，与 click/submit 委托对称；页面重建后仍生效）
document.addEventListener('click', (e) => {
  if (!e.target || !e.target.closest) return;
  const card = e.target.closest('.hp-img-card');
  if (!card) return;
  const fitBtn = e.target.closest('.hp-fit-opt');
  if (fitBtn) {
    card.dataset.fit = fitBtn.dataset.fit;
    hpPaint(card);
    return;
  }
  const dot = e.target.closest('.hp-focus-dot');
  if (dot) {
    card.dataset.fx = dot.dataset.fx;
    card.dataset.fy = dot.dataset.fy;
    hpPaint(card);
  }
});

document.addEventListener('input', (e) => {
  const s = e.target && e.target.closest ? e.target.closest('.hp-zoom') : null;
  if (!s) return;
  const card = s.closest('.hp-img-card');
  if (!card) return;
  card.dataset.zoom = s.value;
  hpPaint(card);
});

// 团队成员：点头像配色即时切换（并同步草稿与左侧圆形预览），改姓名即时更新姓氏占位
document.addEventListener('click', (e) => {
  const dot = e.target && e.target.closest ? e.target.closest('.hp-color-dot') : null;
  if (!dot) return;
  const row = dot.closest('.hp-member');
  if (!row) return;
  row.querySelectorAll('.hp-color-dot').forEach((b) => b.classList.toggle('active', b === dot));
  const m = _hpMembers && _hpMembers[Number(row.dataset.hpMember)];
  if (m) m.color = dot.dataset.mColor;
  const thumb = row.querySelector('.hp-mem-letter');
  if (thumb) thumb.style.background = hpMemberColorCss(dot.dataset.mColor);
});

document.addEventListener('input', (e) => {
  if (e.target && ['hpShareTitle', 'hpShareDesc', 'hpShareOgImage'].includes(e.target.id)) {
    const t = document.getElementById('hpSharePrevTitle');
    const d = document.getElementById('hpSharePrevDesc');
    const img = document.querySelector('#hpSharePreview img');
    if (t) t.textContent = document.getElementById('hpShareTitle')?.value || '具身智能实验室';
    if (d) d.textContent = document.getElementById('hpShareDesc')?.value || '请输入分享摘要…';
    if (img && e.target.id === 'hpShareOgImage') {
      img.style.opacity = '1';
      img.src = e.target.value || '/assets/img/hero.webp';
    }
    return;
  }
  const inp = e.target && e.target.closest ? e.target.closest('[data-m-name]') : null;
  if (!inp) return;
  const row = inp.closest('.hp-member');
  if (!row) return;
  const m = _hpMembers && _hpMembers[Number(row.dataset.hpMember)];
  if (m) m.name = inp.value;
  const thumb = row.querySelector('.hp-mem-letter');
  if (thumb) thumb.textContent = inp.value.trim().slice(0, 1) || '?';
});

// ══════════════════ 动作 ══════════════════

async function saveTexts() {
  const values = {};
  document.querySelectorAll('.hp-val[data-hp-key]').forEach((i) => {
    values[i.dataset.hpKey] = i.value;
  });
  try {
    await API.request('/homepage/texts', { method: 'POST', body: JSON.stringify({ values }) });
    toast('文案已保存，官网刷新后生效');
    refreshHp();
  } catch (e) {
    toast(e.message || '保存失败', true);
  }
}

async function uploadMedia(key) {
  const img = (_hp.images || []).find((x) => x.key === key) || {};
  const spec = img.spec || { ar: [4, 3] };
  const file = await hpPickFile('image/*,video/*');
  if (!file) return;
  // 部分安卓浏览器不给视频填 type（空串或 application/octet-stream），
  // 只看 file.type 会把视频误判成图片送进裁剪层，这里按后缀兜底。
  const isVideo = /^video\//.test(file.type)
    || (!/^image\//.test(file.type) && /\.(mp4|webm)$/i.test(file.name));
  if (isVideo) {
    if (file.size > 40 * 1024 * 1024) return toast('视频不能超过 40MB', true);
    if (!/\.(mp4|webm)$/i.test(file.name)) return toast('视频仅支持 mp4 / webm', true);
    return hpSendMedia(key, file, null, file.name);
  }
  if (!/^image\//.test(file.type)) return toast('请选择图片或视频文件', true);
  if (file.size > 25 * 1024 * 1024) return toast('原图请控制在 25MB 内（导出结果会自动压到长边 2560）', true);
  hpOpenCrop({ key, label: img.label, ar: spec.ar, file, apply: (blob) => hpSendMedia(key, blob, file) });
}

// 用后台留着的那张原图重新取景，不必再让管理员翻本地文件
function recropImage(key) {
  const img = (_hp.images || []).find((x) => x.key === key);
  if (!img) return;
  if (!img.source_url) return toast('这一位当时没留原图，请用「更换媒体」重新选图', true);
  const spec = img.spec || { ar: [4, 3] };
  hpOpenCrop({ key, label: img.label, ar: spec.ar, srcUrl: img.source_url, apply: (blob) => hpSendMedia(key, blob, null) });
}

// name 必须带上真实文件名：后端按后缀白名单识别视频（.mp4/.webm），
// 统一写死成 media.webp 会让视频被判成「仅支持 mp4 / webm」直接 400。
async function hpSendMedia(key, blob, sourceFile, name) {
  const altEl = document.querySelector(`[data-hp-alt="${key}"]`);
  const fd = new FormData();
  fd.append('media', blob, name || 'media.webp');
  fd.append('key', key);
  fd.append('alt', (altEl && altEl.value) || '');
  if (sourceFile) fd.append('source', sourceFile); // 原图另存，供日后「重新裁剪」
  await API.request('/homepage/images', { method: 'POST', body: fd });
  hpFrames.delete(key);
}

async function resetImage(key) {
  try {
    await API.request('/homepage/images/reset', { method: 'POST', body: JSON.stringify({ key }) });
    hpFrames.delete(key);
    toast('已恢复默认图片');
    refreshHp();
  } catch (e) {
    toast(e.message || '重置失败', true);
  }
}

async function saveFrame(key) {
  const card = document.querySelector(`.hp-img-card[data-hp-card="${key}"]`);
  if (!card) return;
  const body = {
    key,
    fit: card.dataset.fit,
    focus_x: Number(card.dataset.fx),
    focus_y: Number(card.dataset.fy),
    zoom: Number(card.dataset.zoom),
    alt: card.querySelector('.hp-alt').value,
  };
  try {
    await API.request('/homepage/frame', { method: 'POST', body: JSON.stringify(body) });
    hpFrames.delete(key);
    toast('构图已应用，官网刷新后生效');
    refreshHp();
  } catch (e) {
    toast(e.message || '保存失败', true);
  }
}

async function uploadWorkImage(i) {
  const w = _hpWorks[Number(i)];
  if (!w) return;
  if (!w.id) {
    // 新条目先落库（拿到 id 才能挂图），成功后再挑文件
    if (!(await saveWorks())) return;
    refreshHp();
  }
  const file = await hpPickFile('image/*');
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) return toast('原图请控制在 25MB 内', true);
  const spec = _hp.workSpec || { ar: [4, 3] };
  hpOpenCrop({
    key: `作品 ${w.title || ''}`.trim(),
    label: w.title,
    ar: spec.ar,
    file,
    apply: async (blob) => {
      const cur = _hpWorks[Number(i)];
      if (!cur || !cur.id) throw new Error('作品条目已变化，请刷新后重试');
      const fd = new FormData();
      fd.append('media', blob, 'work.webp');
      fd.append('id', cur.id);
      await API.request('/homepage/works/image', { method: 'POST', body: fd });
    },
  });
}

async function resetWorkImage(i) {
  const w = _hpWorks[Number(i)];
  if (!w || !w.id) return;
  try {
    await API.request('/homepage/works/reset', { method: 'POST', body: JSON.stringify({ id: w.id }) });
    toast('已还原为默认图');
    refreshHp();
  } catch (e) {
    toast(e.message || '还原失败', true);
  }
}

window.HOMEPAGE_ACTIONS = {
  'hp-texts-save': () => saveTexts(),
  'hp-img-upload': (key) => uploadMedia(key),
  'hp-img-recrop': (key) => recropImage(key),
  'hp-img-reset': (key) => resetImage(key),
  'hp-frame-save': (key) => saveFrame(key),
  'hp-text-preview': () => {
    _hpTextPreview = !_hpTextPreview;
    _hpFocusKey = _hp.texts[0]?.key;
    render();
  },
  'hp-pane-toggle': () => {
    _hpPane = !_hpPane;
    render();
  },
  'hp-works-save': () => saveWorks().then((okDone) => okDone && refreshHp()),
  'hp-work-add': () => addWork(),
  'hp-work-up': (i) => moveWork(Number(i), -1),
  'hp-work-down': (i) => moveWork(Number(i), 1),
  'hp-work-img': (i) => uploadWorkImage(i),
  'hp-work-reset': (i) => resetWorkImage(i),
  'hp-work-del': (i) => {
    hpSyncWorks();
    _hpWorks.splice(Number(i), 1);
    render();
    toast('已移除，点「保存作品集」生效');
  },
  'hp-members-save': () => saveMembers().then((done) => done && refreshHp()),
  'hp-member-add-teacher': () => addMember('teacher'),
  'hp-member-add-student': () => addMember('student'),
  'hp-member-up': (i) => moveMember(Number(i), -1),
  'hp-member-down': (i) => moveMember(Number(i), 1),
  'hp-member-img': (i) => uploadMemberAvatar(i),
  'hp-member-reset': (i) => resetMemberAvatar(i),
  'hp-member-del': (i) => {
    hpSyncMembers();
    _hpMembers.splice(Number(i), 1);
    render();
    toast('已移除，点「保存团队」生效');
  },
  'hp-docs-save': () => saveDocs().then((done) => done && refreshHp()),
  'hp-doc-add': () => addDoc(),
  'hp-doc-up': (i) => moveDoc(Number(i), -1),
  'hp-doc-down': (i) => moveDoc(Number(i), 1),
  'hp-doc-file': (i) => uploadDocFile(i),
  'hp-doc-del': (i) => {
    hpSyncDocs();
    _hpDocs.splice(Number(i), 1);
    _hpDocChanged = true;
    render();
    toast('已移除，点「保存报名材料」生效');
  },
  'hp-ach-add': () => {
    hpSyncAchievements();
    _hpAchievements = _hpAchievements || [];
    _hpAchievements.unshift({
      id: '',
      kind: 'paper',
      title: '',
      venue: '',
      authors: '',
      date: new Date().toISOString().slice(0, 7),
      summary: '',
      url: '',
      tags: ['具身智能'],
      featured: true,
      visible: true,
    });
    render();
  },
  'hp-ach-up': (i) => {
    hpSyncAchievements();
    const idx = Number(i);
    if (idx <= 0 || idx >= _hpAchievements.length) return;
    const [row] = _hpAchievements.splice(idx, 1);
    _hpAchievements.splice(idx - 1, 0, row);
    render();
  },
  'hp-ach-down': (i) => {
    hpSyncAchievements();
    const idx = Number(i);
    if (idx < 0 || idx >= _hpAchievements.length - 1) return;
    const [row] = _hpAchievements.splice(idx, 1);
    _hpAchievements.splice(idx + 1, 0, row);
    render();
  },
  'hp-ach-del': (i) => {
    hpSyncAchievements();
    _hpAchievements.splice(Number(i), 1);
    render();
    toast('已移除，点「保存学术成果」生效');
  },
  'hp-ach-save': () => saveAchievements(),
  'hp-ach-ai-sum': (i) => hpSummarizeAchievement(i),
  'hp-ins-ai-brief': () => hpGenerateAiBrief(),
  'hp-feed-add': () => {
    hpSyncInsightsCfg();
    _hpInsightsCfg.feeds.push({ id: '', name: '', url: '', category: '行业热点', enabled: true });
    render();
  },
  'hp-feed-del': (i) => {
    hpSyncInsightsCfg();
    _hpInsightsCfg.feeds.splice(Number(i), 1);
    render();
  },
  'hp-ins-cfg-save': () => saveInsightsCfg(),
  'hp-ins-sync': () => syncInsightsNow(false),
  'hp-ins-sync-all': () => syncInsightsNow(true),
  'hp-share-save': () => saveShareCfg(),
};

window.homepagePage = homepagePage;