'use strict';
// 权限矩阵页：按左侧菜单栏分类的折叠卡片，每卡片内 列=角色、行=权限点、单元格=复选框。
// 仅系统管理员可维护（canEditRoles / canEditMatrix / canOverride 由后端 meta 返回）。

let _permMeta = null;
let _permLoading = false;
const permissionDrafts = new WeakMap();
const permissionBuiltins = new Set(['teacher', 'manager', 'member', 'assess', 'superadmin']);
const customRole = role => role && !role.builtin && !role.superadmin && !permissionBuiltins.has(role.code);
function permissionPoints(meta) {
  return (meta.groups || []).flatMap(group => group.points);
}
function permissionLock(meta, point) {
  if (point.disabled || meta.inactiveKeys?.includes(point.key)) return '暂未启用';
  if (point.locked || meta.reservedKeys?.includes(point.key)) return '仅系统管理员';
  return '';
}
function permissionWritableKeys(meta) {
  return new Set(permissionPoints(meta).filter(p => !permissionLock(meta,p)).map(p => p.key));
}
function permissionDraft() {
  if (!permissionDrafts.has(_permMeta)) permissionDrafts.set(_permMeta, {
    roles:new Map(), nav:null, saving:false, conflict:''
  });
  return permissionDrafts.get(_permMeta);
}
function permissionDraftDirty() {
  const draft = _permMeta && permissionDrafts.get(_permMeta);
  return !!(draft && (draft.roles.size || draft.nav));
}
function permissionDiscardDraft() {
  if (_permMeta) permissionDrafts.delete(_permMeta);
}
function rememberRoleBox(box) {
  if (!_permMeta?.canEditMatrix || !box || box.disabled) return;
  const {role, key} = box.dataset;
  const current = _permMeta.roles.find(r => !r.superadmin && r.code === role);
  if (!current || permissionDraft().saving) return;
  const drafts = permissionDraft().roles;
  const keys = drafts.get(role) || new Set(current.permissions);
  if (box.checked) keys.add(key);
  else keys.delete(key);
  if (keys.size === current.permissions.length && current.permissions.every(k => keys.has(k))) drafts.delete(role);
  else drafts.set(role, keys);
  const counter = document.querySelector('.perm-changes');
  if (counter) counter.textContent = permDraftSummary();
}
function permDraftSummary() {
  const draft = permissionDraft();
  return draft.roles.size ? '待保存 · ' + _permMeta.roles.filter(r => draft.roles.has(r.code)).map(r=>r.name).join('、') : '修改后请保存全部';
}
const permissionNarrow = window.matchMedia?.('(max-width: 900px)');
permissionNarrow?.addEventListener?.('change', () => {
  if (view === 'permissions' && _permMeta && document.querySelector('.perm-matrix')) render();
});
document.addEventListener('change', event => {
  if (view === 'permissions' && _permMeta && event.target.id === 'permission-role') {
    permissionDraft().activeRole = event.target.value;
    render();
    document.querySelector('#permission-role')?.focus({preventScroll:true});
    return;
  }
  if (view === 'permissions' && event.target.matches?.('.perm-matrix input[data-role]')) rememberRoleBox(event.target);
});

let _navAdmin = null; // 动态导航全量配置（仅 superadmin）

// 展开状态：按菜单分类 id 记录被"已展开"的分组；默认全折叠，持久化到 localStorage
const PERM_EXP_KEY = 'lab_perm_group_state';
let _permExpanded = null;
function permExpanded() {
  if (!_permExpanded) {
    _permExpanded = new Set();
    try {
      const stored = JSON.parse(localStorage.getItem(PERM_EXP_KEY) || '[]');
      if (Array.isArray(stored)) stored.forEach((id) => _permExpanded.add(id));
    } catch (e) {
      _permExpanded = new Set();
    }
  }
  return _permExpanded;
}
function persistExpanded() {
  localStorage.setItem(PERM_EXP_KEY, JSON.stringify([...permExpanded()]));
}

async function loadPermissionData() {
  const meta = await API.request('/permissions/meta');
  const nav = meta.isSuperadmin ? await API.request('/nav') : null;
  return {meta,nav};
}
function ensurePermMeta() {
  const prior=_permMeta;
  if (permissionDraftDirty() || (prior && permissionDraft().saving)) return;
  return uxResource('permissions',loadPermissionData,({meta,nav})=>{
    if (_permMeta!==prior || permissionDraftDirty() || (prior && permissionDraft().saving)) return;
    _permMeta = meta;
    _navAdmin = nav;
  },{owner:'permissions',cached:!!prior,ttl:15000});
}
function permissionConflict(draft) {
  if (!draft.conflict) return '';
  return `<div class="perm-conflict" role="alert">
    <span>其他管理员已修改配置。你的修改仍保留，请刷新后重新核对。</span>
    ${draft.conflict === 'roles' ? btn('合并最新权限','perm-rebase') : ''}
    ${btn('放弃本次修改并刷新','perm-reset')}
  </div>`;
}
// 只重放本地真正改过的权限点，其他项沿用最新值。角色不存在时不自动恢复。
function rebaseRoleDraft(before, after, drafts) {
  const result = new Map(), available = permissionWritableKeys(after);
  for (const [code, edited] of drafts) {
    const old = before.roles.find(r=>r.code===code);
    const fresh = after.roles.find(r=>r.code===code);
    requirePermission(old && fresh && !fresh.superadmin && fresh.name===old.name,
      '角色已删除或改名，请刷新后重新核对。');
    const selected = new Set(fresh.permissions), previous = new Set(old.permissions);
    for (const key of available) {
      if (edited.has(key) === previous.has(key)) continue;
      if (edited.has(key)) selected.add(key);
      else selected.delete(key);
    }
    if (selected.size !== fresh.permissions.length || fresh.permissions.some(key=>!selected.has(key))) result.set(code, selected);
  }
  return result;
}
async function refreshPermissionPage(merge) {
  if (!_permMeta || view!=='permissions') return;
  const old = _permMeta, draft = permissionDraft(), generation=sessionGeneration;
  if (draft.saving || (!merge && permissionDraftDirty() && !window.confirm('放弃尚未保存的修改并重新加载配置？'))) return;
  draft.saving=true;
  const panel = document.querySelector('#tab-body-perm');
  if (panel) panel.inert=true;
  try {
    const {meta,nav} = await loadPermissionData();
    if (generation !== sessionGeneration || view!=='permissions' || old!==_permMeta || draft!==permissionDraft()) return;
    const roles = merge ? rebaseRoleDraft(old,meta,draft.roles) : new Map();
    _permMeta=meta;
    _navAdmin=nav;
    Object.assign(permissionDraft(),{roles,activeRole:draft.activeRole});
    render();
    if (merge) toast(roles.size ? '已合并，核对后请再次保存。' : '最新权限已包含你的修改。');
  } finally {
    if(panel) panel.inert=false;
    draft.saving=false;
  }
}

// 动态导航配置区：调整菜单启用/顺序/标题（仅 superadmin），保存后刷新生效
function navChanges(items) {
  return items.filter((item,i) => ['id','label','permission','enabled'].some(key => item[key]!==_navAdmin[i]?.[key]));
}
function navPreviewItems(items, role) {
  const keys = new Set(role?.permissions || []);
  const has = key => !role || role.superadmin || keys.has(key);
  const routes = items.filter(n => n.enabled && (!n.permission.trim() || has(n.permission.trim())) &&
    (!['updates','reminders'].includes(n.id) || (has('page:announcements') && has('action:announcement.create'))));
  const visible = routes.filter(n => !n.param && !['profile','notifications','review'].includes(n.id));
  if (!role || typeof SIDEBAR_LAYOUTS==='undefined') return visible;
  const review = Object.values(REVIEW_KINDS).some(kind=>has(kind.permission) && routes.some(n=>n.id===kind.page));
  if (review) visible.push({id:'review',label:'待审核'});
  const basic = ['member','assess'].includes(role.code) && !has('action:member.update') && !has('page:recruit.admin');
  const manages = !basic || visible.some(n=>['review','permissions','email','homepage','login-logs',
    'members','groups','announcements','assets'].includes(n.id));
  const layout = role.code==='assess' && !review ? SIDEBAR_LAYOUTS.assess :
    manages ? SIDEBAR_LAYOUTS.management : SIDEBAR_LAYOUTS.member;
  const ids = new Set([...layout.pinned,...layout.groups.flatMap(g=>g[3])]);
  const ordered = [
    ...layout.pinned.map(id=>visible.find(n=>n.id===id)).filter(Boolean),
    ...layout.groups.flatMap(g=>visible.filter(n=>g[3].includes(n.id))),
    ...visible.filter(n=>!ids.has(n.id))
  ];
  return ordered.map(n=>({...n,label:n.id==='leaderboard' && layout===SIDEBAR_LAYOUTS.member ? '积分榜' :
    memberLabel(n.id,n.label || n.id,basic)}));
}
function navPreview(items, code) {
  const role = _permMeta.roles.find(r=>r.code===code);
  const visible = navPreviewItems(items,role);
  const changes = navChanges(items);
  return `<div class="nav-preview-links">${visible.map(n=>`<span>${esc(n.label || n.id)}</span>`).join('') || '该角色没有可见的侧栏入口'}</div>
    <div class="nav-change-note" role="status">${changes.length ? `${changes.length} 项变化 · ${changes.map(n=>esc(n.label || n.id)).join('、')}` : '尚未修改导航'}</div>`;
}
function navAdminSection() {
  if (!_navAdmin) return '';
  const draft = permissionDraft();
  const items = draft.nav || _navAdmin;
  const permissions = permissionPoints(_permMeta).filter(p=>!p.disabled && !_permMeta.inactiveKeys?.includes(p.key));
  const options = [{key:'',label:'登录可见'},...permissions];
  function permissionOptions(selected) {
    // 旧数据中的失效权限必须明确修正，不能在修改其他导航时被静默改成公开入口。
    const unknown = options.some(p=>p.key===selected) ? '' :
      `<option selected disabled value="${esc(selected)}">请重新选择 · ${esc(selected)}</option>`;
    return unknown + options.map(p=>`<option value="${esc(p.key)}"${selected===p.key?' selected':''}>${esc(p.label)}${p.key?' · '+esc(p.key):''}</option>`).join('');
  }
  const rows = items.map((n,i)=>`<div class="nav-row" data-idx="${i}">
    <span class="mono nav-id">${i+1} · ${esc(n.id)}</span>
    <input class="nav-label" value="${esc(n.label)}" maxlength="32" aria-label="${esc(n.id)} 菜单标题">
    <select class="nav-perm" aria-label="${esc(n.id)} 权限点">${permissionOptions(n.permission)}</select>
    <span class="nav-param mono">${esc(n.param || '—')}</span>
    <label class="check-label"><input type="checkbox" class="nav-enable" ${n.enabled ? 'checked' : ''}> 启用</label>
    <div class="row nav-sort">
      <button class="text-btn" data-action="nav-up" data-id="${esc(n.id)}" ${i===0?'disabled':''}>上移</button>
      <button class="text-btn" data-action="nav-down" data-id="${esc(n.id)}" ${i===items.length-1?'disabled':''}>下移</button>
      <input aria-label="${esc(n.id)} 目标序号" class="nav-place" type="number" min="1" max="${items.length}" value="${i+1}">
      <button class="text-btn" data-action="nav-place" data-id="${esc(n.id)}">移至此处</button>
    </div></div>`).join('');
  return `<section class="panel nav-admin-panel" ${draft.saving?'inert aria-busy="true"':''}>
    <div class="panel-head"><div><h2>导航配置</h2><p>调整标题、可见范围和顺序，保存后生效。</p></div>${btn('保存导航配置','nav-save','primary')}</div>
    ${permissionConflict(draft)}
    <details class="nav-preview" ${draft.previewOpen?'open':''}>
      <summary>预览菜单与改动</summary>
      <label>按角色查看 <select id="nav-preview-role"><option value="">全部启用的菜单</option>
        ${_permMeta.roles.map(r=>`<option value="${esc(r.code)}" ${r.code===draft.previewRole?'selected':''}>${esc(r.name)}</option>`).join('')}</select></label>
      <div id="nav-preview-result">${navPreview(items,draft.previewRole)}</div>
      <p>按单个已保存角色估算，附加角色未合并基础类别。个人中心、通知中心和子页不显示在侧栏。置顶项顺序及部分成员菜单标题固定。</p>
    </details>
    <div class="nav-admin-head"><span>路由</span><span>菜单标题</span><span>权限点</span><span>子页前缀</span><span>状态</span><span>调整顺序</span></div>
    <div class="nav-admin">${rows}<p class="privacy-note">更新与登录提醒还需要公告管理页和发布公告权限。</p></div>
  </section>`;
}
document.addEventListener('input', e=>{
  if (view!=='permissions' || !_navAdmin || !_permMeta ||
      !e.target.matches?.('.nav-admin .nav-label,.nav-admin .nav-perm,.nav-admin .nav-enable,#nav-preview-role')) return;
  const draft=permissionDraft(), rows=currentNavRows();
  if (draft.saving) return;
  draft.nav=navChanges(rows).length ? rows : null;
  draft.previewRole=document.querySelector('#nav-preview-role')?.value || '';
  const preview=document.querySelector('#nav-preview-result');
  if (preview) preview.innerHTML=navPreview(rows,draft.previewRole);
});


// 分组渲染完全由后端 /permissions/meta 的 groups（rbac_defs.PERMISSION_GROUPS）驱动，
// 前端只提供图标映射；新增权限点只改后端即可出现在矩阵。
const ICON_BY_GROUP = {
  框架: 'grid', 成员: 'users', 公告: 'bell', 动态: 'wifi', '资产/借用': 'chip', 请假: 'calendar',
  任务: 'task', 打卡: 'pin', 比赛: 'trophy', 积分: 'trophy', 智能体: 'chat', 日志: 'history',
  邮件: 'mail', 系统: 'shield',
};

function _roleCell(r, point, checked, canEditMatrix) {
  const lock = permissionLock(_permMeta,point);
  if (r.superadmin) return '<td class="perm-cell perm-super" aria-label="系统管理员有该权限">✓</td>';
  if (lock) return `<td class="perm-cell perm-readonly" title="${lock}" aria-label="${lock}">—</td>`;
  return `<td class="perm-cell"><input type="checkbox" aria-label="${esc(r.name)} · ${esc(point.label)}" data-role="${esc(r.code)}" data-key="${esc(point.key)}" ${checked ? 'checked' : ''} ${canEditMatrix ? '' : 'disabled'}></td>`;
}
function permissionGroupButtons(role,group,editable) {
  const attr = `data-id="${esc(group.name)}" data-role="${esc(role.code)}"`;
  const name = esc(role.name) + ' · ' + esc(group.name);
  return `<td class="perm-group-scope">${editable && !role.superadmin ?
    `<button type="button" class="perm-g-check" data-action="perm-group-check" ${attr} aria-label="${name} · 全选">全选</button>
     <button type="button" class="perm-g-check" data-action="perm-group-clear" ${attr} aria-label="${name} · 清空">清空</button>` : ''}</td>`;
}

function permissionsPage() {
  if(uxResourceError('permissions'))return heading('权限配置','')+uxResourceError('permissions');
  ensurePermMeta();
  if (!_permMeta) {
    return `${heading('权限矩阵', '按左侧菜单栏分类配置菜单、页面与按键权限。', '', 'PERMISSIONS / 权限配置')}<section class="panel"><div class="empty">${icon('shield')}加载中…</div></section>`;
  }
  const canEditMatrix = !!_permMeta.canEditMatrix;
  const canEditRoles = !!_permMeta.canEditRoles;
  const allRoles = _permMeta.roles || [];
  function matrixPanel() {
    const expanded = permExpanded();
    const draft = permissionDraft();
    const narrow = permissionNarrow?.matches && allRoles.length > 1;
    const current = allRoles.find(r=>r.code === draft.activeRole) || allRoles.find(r=>!r.superadmin) || allRoles[0];
    const roles = narrow ? [current] : allRoles;
    const picker = narrow ? `<label class="permission-role">查看角色<select id="permission-role">${allRoles.map(r=>
      `<option value="${esc(r.code)}" ${current===r?'selected':''}>${esc(r.name)}${draft.roles.has(r.code) ? ' · 已修改' : ''}</option>`).join('')}</select></label>` : '';
    const selected = new Map(roles.map(r=>[r.code,draft.roles.get(r.code) || new Set(r.permissions)]));

    const headActions = (canEditMatrix ? btn('保存全部', 'perm-save-all', 'primary') : '') +
      btn(expanded.size ? `${icon('chevron')} 全部折叠` : `${icon('down')} 全部展开`, 'perm-expand-all', '') +
      (canEditRoles ? btn(`${icon('plus')} 新增角色`, 'perm-role-new', '') : '');

    // 单一表头：角色列；超管列显示"全量"，自定义角色列带 改名/删除
    const roleHead = `<th class="perm-col-name">权限点</th>${roles
      .map(
        (r) => `<th class="perm-col-role"><span class="perm-col-role-name">${esc(r.name)}</span>${
          r.superadmin ? '<span class="perm-super-tag">全量</span>'
            : canEditRoles && customRole(r)
              ? `<span class="perm-col-actions"><button class="icon-btn perm-col-icon" data-action="perm-role-rename" data-id="${esc(r.code)}" aria-label="重命名 ${esc(r.name)}">${icon('tool')}</button><button class="icon-btn perm-col-icon" data-action="perm-role-delete" data-id="${esc(r.code)}" aria-label="删除 ${esc(r.name)}">${icon('close')}</button></span>`
              : ''
        }</th>`,
      )
      .join('')}`;

    const groups = (_permMeta.groups || [])
      .map((g) => {
        const name = g.name;
        const batch = canEditMatrix && roles.some(r=>!r.superadmin) && g.points.some(p=>!permissionLock(_permMeta,p));
        const open = expanded.has(name);
        return `<tbody class="perm-g-body ${open ? '' : 'collapsed'}" data-group="${esc(name)}">
    <tr data-group-head="${esc(name)}"><td class="perm-g-head-cell" colspan="${roles.length + 1}">
      <button type="button" class="perm-g-head" data-action="perm-group-toggle" data-id="${esc(name)}" aria-expanded="${open}">
        <span class="perm-g-icon">${icon(ICON_BY_GROUP[name] || 'shield')}</span>
        <span class="perm-g-name">${esc(name)}</span>
        <span class="perm-g-meta">${g.points.length} 项权限</span>
        <span class="perm-g-chev">${icon('chevron')}</span>
      </button>
    </td></tr>
    ${open && batch ? `<tr class="perm-batch"><td class="perm-point">仅更改本列</td>${roles.map(r=>permissionGroupButtons(r,g,batch)).join('')}</tr>` : ''}
    ${(open ? g.points : [])
      .map(point => `<tr class="perm-g-detail"><td class="perm-point"><span>${esc(point.label)}</span><small class="mono">${esc(point.key)}</small>${permissionLock(_permMeta,point) ? `<small class="perm-lock">${permissionLock(_permMeta,point)}</small>` : ''}</td>${roles
        .map((r) => _roleCell(r, point, selected.get(r.code).has(point.key), canEditMatrix))
        .join('')}</tr>`)
      .join('')}
</tbody>`;
      })
      .join('');

    return `<section class="panel permission-panel" ${draft.saving?'inert aria-busy="true"':''}>
      <div class="panel-head"><span class="small perm-changes" role="status">${canEditMatrix?esc(permDraftSummary()):'展开分组查看各角色的权限。'}</span><div class="perm-controls">${headActions}</div></div>
      ${permissionConflict(draft)}
      <div class="perm-note muted small">系统管理员拥有全部权限。批量操作仅影响所在列的当前分组。业务范围仍受成员身份和记录归属限制。${canEditMatrix?'可在成员详情中指派自定义角色。':''}</div>
      ${picker}<div class="table-wrap perm-wrap"><table class="perm-matrix" style="--perm-columns:${roles.length}" aria-label="角色权限矩阵"><thead><tr>${roleHead}</tr></thead>${groups}</table></div></section>`;
  }
  const content = _permMeta.isSuperadmin
    ? uiTab('perm', [['matrix', '权限矩阵', matrixPanel], ['nav', '导航配置', () => navAdminSection()]])
    : matrixPanel();
  return `<div class="page-fit">${heading('权限矩阵', '按模块管理各角色可见的页面和可执行的操作。', '', 'PERMISSIONS / 权限配置')}${content}</div>`;
}

// 权限矩阵折叠 / 全选工具
function toggleGroup(id) {
  const s = permExpanded();
  s.has(id) ? s.delete(id) : s.add(id);
  persistExpanded();
  const scroller=document.querySelector('.perm-wrap');
  const top=scroller?.scrollTop || 0, left=scroller?.scrollLeft || 0;
  render();
  const updated=document.querySelector('.perm-wrap');
  if(updated){
    updated.scrollTop=top;updated.scrollLeft=left;
    updated.querySelector(`.perm-g-head[data-id="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
  }
}
function expandAll(open) {
  const s = permExpanded();
  if (open) (_permMeta.groups || []).forEach((g) => s.add(g.name));
  else s.clear();
  persistExpanded();
  render();
}
function checkGroup(id, role, checked) {
  if (!role || !_permMeta?.canEditMatrix || permissionDraft().saving) return;
  const rows = document.querySelectorAll(`tbody[data-group="${CSS.escape(id)}"] input[data-role="${CSS.escape(role)}"]:not([disabled])`);
  rows.forEach(box=>{box.checked=checked;rememberRoleBox(box);});
}

async function saveAll() {
  const meta = _permMeta;
  const panel = document.querySelector('.permission-panel')?.closest('.tab-panel,.page-fit');
  if (!meta?.canEditMatrix || !panel || view!=='permissions') return;
  const draft = permissionDraft();
  if (draft.saving) return;
  if (!draft.roles.size) { toast('当前没有需要保存的修改'); return; }
  const generation = sessionGeneration;
  const current = () => generation === sessionGeneration && _permMeta === meta && permissionDraft()===draft;
  const available = permissionWritableKeys(meta);
  const roles = [...draft.roles].map(([code,keys])=>{
    const role = meta.roles.find(r=>r.code===code && !r.superadmin);
    requirePermission(role && role.revision,'角色信息已变化，请刷新后重试');
    return {code,revision:role.revision, permissions:[...keys].filter(k=>available.has(k))};
  });
  draft.saving = true;
  panel.inert = true;
  try {
    const latest = await API.request('/permissions/grant', {method:'POST',body:JSON.stringify({roles})});
    if (!current()) return;
    _permMeta = latest;
    permissionDraft().activeRole = draft.activeRole;
    if (view==='permissions') render();
    toast(`已保存 ${roles.length} 个角色的权限`);
  } catch (error) {
    if (!current()) return;
    if (error.status===409) draft.conflict='roles';
    throw error;
  } finally {
    draft.saving=false;
    panel.inert=false;
    if (current() && view==='permissions') render();
  }
  try { await API.load(); }
  catch { if (sessionGeneration===generation) toast('权限已保存，工作区刷新失败，请手动刷新。',true); return; }
  if (sessionGeneration===generation && view==='permissions') render();
}

// 保存成功即关闭原弹窗，后台刷新失败不允许重复提交已生效的操作。
async function permissionSubmit(path,payload,message,method='POST') {
  const generation = sessionGeneration;
  const form = document.querySelector('#modal-form');
  try {
    await API.request(path,{method,body:JSON.stringify(payload)});
  } catch (error) {
    if (error.status===409) {
      error.message += path.startsWith('/permissions/members/') ?
        '。修改仍保留在这里，请关闭后重新打开「角色与权限」核对。' :
        '。修改仍保留在这里，请关闭并刷新权限矩阵后核对。';
    }
    throw error;
  }
  if (generation!==sessionGeneration) return;
  if (form===document.querySelector('#modal-form')) document.querySelector('#modal')?.close();
  _permMeta=null;
  _navAdmin=null;
  try {
    await API.load();
    if (generation===sessionGeneration) toast(message);
  } catch {
    if (generation===sessionGeneration) toast(message+'，工作区刷新失败，请手动刷新。',true);
  } finally {
    if (generation===sessionGeneration) render();
  }
}

function roleNew() {
  if (permissionDraftDirty()) { toast('请先保存权限修改，再管理角色。',true); return; }
  modal(
    '新增角色',
    `<div class="form-grid">${field('角色编码 *', 'code', '', 31, 'placeholder="小写字母开头，2 至 31 位，支持数字和下划线"')}${field('角色名称 *', 'name', '', 64)}</div><p class="privacy-note">创建后在矩阵中勾选权限，再到成员详情指派角色。成员会保留原类别权限。</p>`,
    '创建',
    f => permissionSubmit('/permissions/roles',
      { code: f.get('code').trim(), name: f.get('name').trim() }, '角色已创建'),
  );
}

function roleRename(code) {
  if (permissionDraftDirty()) { toast('请先保存权限修改，再管理角色。',true); return; }
  const r = _permMeta.roles.find(x=>x.code===code);
  requirePermission(customRole(r),'内置角色不可重命名');
  modal(
    '重命名角色',
    `<div class="form-grid">${field('角色名称 *', 'name', r.name, 64)}</div>`,
    '保存',
    f => permissionSubmit(`/permissions/roles/${encodeURIComponent(code)}/rename`,
      {name: f.get('name').trim(),revision:r.revision}, '已重命名'),
  );
}

function roleDelete(code) {
  if (permissionDraftDirty()) { toast('请先保存权限修改，再管理角色。',true); return; }
  const r = _permMeta.roles.find(x=>x.code===code);
  requirePermission(customRole(r),'内置角色不可删除');
  requirePermission(!r.memberCount,`仍有 ${r.memberCount} 位成员使用此角色，请先在成员详情解除指派。`);
  modal(
    '删除角色',
    `<p>确认删除自定义角色「${esc(r.name)}」吗？已使用的角色无法删除。</p>`,
    '删除',
    () => permissionSubmit(`/permissions/roles/${encodeURIComponent(code)}`,{revision:r.revision}, '角色已删除','DELETE'),
  );
}

// 成员详情可以直接进入此弹窗，不复用权限页可能缺失或已过期的元数据。
let permissionMemberRequest = 0;
async function memberOverride(mid) {
  const generation = sessionGeneration, ticket = ++permissionMemberRequest;
  const owner=view, param=routeParam, path='/permissions/members/'+encodeURIComponent(mid);
  const current=()=>generation===sessionGeneration && ticket===permissionMemberRequest && owner===view && param===routeParam;
  // 先读取含全部角色版本的成员快照。加载可选角色期间若发生变更，提交会触发版本冲突。
  const cur = await API.request(path);
  if (!current()) return;
  const meta = await API.request('/permissions/meta');
  if (!current()) return;
  requirePermission(meta.canOverride);
  const person = member(mid), name=esc(person?.name || mid);
  const title = `角色与权限 · ${name}`;
  if (cur.isSuperadmin) {
    modal(title, '<p>系统管理员拥有全部权限，无需指派附加角色或设置个人覆盖。</p>');
    return;
  }
  const custom = meta.roles.filter(customRole);
  const base = meta.roles.find(r=>r.code===cur.baseRole);
  requirePermission(base && cur.roles.every(code=>custom.some(r=>r.code===code)),
    '成员类别或附加角色已变更，请重新打开后核对。');
  const available=permissionWritableKeys(meta);
  const assigned = new Set(cur.roles);
  const allowed = new Set(cur.allowed), denied = new Set(cur.denied);
  const roleChoices = custom.map(r=>`<label class="check-label">
    <input type="checkbox" name="role:${esc(r.code)}" ${assigned.has(r.code)?'checked':''}>${esc(r.name)}
  </label>`).join('');
  const groups=meta.groups.map(group=>{
    const count=group.points.filter(p=>allowed.has(p.key)||denied.has(p.key)).length;
    return `<details class="override-group" ${count?'open':''}>
      <summary>${esc(group.name)}<span class="override-summary"></span></summary>
      ${group.points.map(point=>{
        const key=point.key,lock=permissionLock(meta,point);
        return `<div class="override-point" data-point="${esc(key)}">
          <div class="override-name">${esc(point.label)}<small>${esc(key)}</small></div>
          ${lock ? `<span class="override-lock">${lock}</span>` :
            `<select name="choice:${esc(key)}" aria-label="${esc(point.label)}">
              <option value="">继承</option>
              <option value="allow" ${allowed.has(key)?'selected':''}>允许</option>
              <option value="deny" ${denied.has(key)?'selected':''}>拒绝</option>
             </select><span class="override-result"></span>`}
        </div>`;
      }).join('')}</details>`;
  }).join('');
  const body = `<div class="member-permissions">
    <div class="override-roles">
      <strong>基础类别 · ${esc(base.name)}</strong>
      <p>始终继承基础类别。附加角色合并权限，个人允许或拒绝优先生效。</p>
      <div class="override-choices">${roleChoices || '<span>还没有自定义角色，可在权限矩阵中创建。</span>'}</div>
    </div>
    <div class="override-toolbar">
      <input type="search" placeholder="搜索权限名称或编码" aria-label="搜索权限名称或编码">
      <strong role="status"></strong>
    </div>
    <div class="override-groups">${groups}<p class="muted" hidden>无匹配权限</p></div>
    <p class="privacy-note">预览仅统计生效的权限点，具体操作还受成员身份和记录归属限制。</p>
  </div>`;
  modal(title,body,'保存角色与权限',f=>{
    const roles = custom.filter(r=>f.has('role:'+r.code)).map(r=>r.code);
    const payload = {roles,revision:cur.revision,allowed:[],denied:[]};
    for (const key of available) {
      const choice = f.get('choice:'+key);
      if (choice==='allow') payload.allowed.push(key);
      if (choice==='deny') payload.denied.push(key);
    }
    return permissionSubmit(path+'/grant',payload,'成员角色与权限已保存');
  });
  const root=document.querySelector('#modal .member-permissions');
  if (!root) return;
  const sections=[...root.querySelectorAll('.override-group')];
  function preview() {
    const inherited=new Set(base.permissions);
    for(const role of custom) {
      if (root.querySelector(`input[name="role:${CSS.escape(role.code)}"]`)?.checked)
        role.permissions.forEach(key=>inherited.add(key));
    }
    let granted=0, overrides=0;
    for (const group of sections) {
      let changes=0;
      for (const row of group.querySelectorAll('[data-point]')) {
        const choice=row.querySelector('select')?.value;
        if (choice===undefined) continue;
        const enabled=choice ? choice==='allow' : inherited.has(row.dataset.point);
        if (choice) changes++;
        if (enabled) granted++;
        const result=row.querySelector('.override-result');
        result.classList.toggle('granted',enabled);
        result.textContent=enabled?'生效':'无权限';
      }
      overrides+=changes;
      group.querySelector('.override-summary').textContent=changes?`${changes} 项覆盖`:'全部继承';
    }
    root.querySelector('[role="status"]').textContent=`${granted} 项生效 · ${overrides} 项覆盖`;
  }
  root.addEventListener('change',preview);
  const search=root.querySelector('[type=search]');
  let prior;
  search.addEventListener('input',()=>{
    const term=search.value.trim().toLowerCase();
    if (term && !prior) prior=new Set(sections.filter(g=>g.open));
    for(const group of sections) {
      let matches=0;
      for (const row of group.querySelectorAll('[data-point]')) {
        row.hidden=!row.querySelector('.override-name').textContent.toLowerCase().includes(term);
        if(!row.hidden) matches++;
      }
      group.hidden=matches===0;
      group.open=term ? !!matches : prior?.has(group) || false;
    }
    if (!term) prior=null;
    root.querySelector('.override-groups p').hidden=sections.some(g=>!g.hidden);
    root.querySelector('.override-groups').scrollTop=0;
  });
  preview();
}

// ── 导航配置（动态路由管理）──
function currentNavRows() {
  const source = permissionDraft().nav || _navAdmin;
  const elements = [...document.querySelectorAll('.nav-admin .nav-row')];
  requirePermission(source?.length && elements.length===source.length, '导航列表已变化，请刷新后重试');
  return source.map((n,i)=>({
    id:n.id, icon:n.icon, param:n.param, order:i,
    label:elements[i].querySelector('.nav-label').value,
    permission:elements[i].querySelector('.nav-perm').value,
    enabled:elements[i].querySelector('.nav-enable').checked,
  }));
}
function navMove(id, dir) {
  if (permissionDraft().saving) return;
  const rows=currentNavRows();
  const i=rows.findIndex(n=>n.id===id), j=i+dir;
  if(i<0 || j<0 || j>=rows.length)return;
  rows.splice(j,0,rows.splice(i,1)[0]);
  const draft=permissionDraft();
  draft.nav=navChanges(rows).length ? rows : null;
  draft.previewOpen=!!document.querySelector('.nav-preview')?.open;
  const before=document.querySelector('.nav-admin')?.scrollTop || 0;
  render();
  const panel=document.querySelector('.nav-admin');
  if(panel) {
    panel.scrollTop=before;
    const moved=panel.querySelector(`.nav-row[data-idx="${j}"]`);
    moved?.scrollIntoView({block:'nearest'});
    moved?.querySelector('.nav-place')?.focus({preventScroll:true});
  }
}
async function navSave() {
  const draft=permissionDraft(), meta=_permMeta, generation=sessionGeneration;
  if (draft.saving || !meta.isSuperadmin || view!=='permissions') return;
  const items=currentNavRows();
  const revision=_navAdmin[0]?.revision;
  requirePermission(revision,'导航已变化，请刷新后再操作。');
  const panel=document.querySelector('.nav-admin-panel')?.closest('.tab-panel,.page-fit');
  if (!panel) return;
  const current = () => generation===sessionGeneration && _permMeta===meta && permissionDraft()===draft;
  draft.saving=true;
  panel.inert=true;
  try {
    const result=await API.request('/nav/save', { method:'POST', body:JSON.stringify({items,revision}) });
    if (!current()) return;
    _navAdmin=result.items;
    draft.nav=null;
    draft.conflict='';
    toast('导航配置已保存并生效');
  } catch(error) {
    if(!current()) return;
    if(error.status===409) draft.conflict='nav';
    throw error;
  } finally {
    draft.saving=false;
    panel.inert=false;
    if(current() && view==='permissions') render();
  }
  try { await API.load(); }
  catch { if (sessionGeneration===generation) toast('导航已保存，工作区刷新失败，请手动刷新。',true); return; }
  if(current() && view==='permissions')render();
}

window.permissionsPage = permissionsPage;
window.PERMISSION_ACTIONS = {
  'perm-save-all': saveAll,
  'perm-role-new': roleNew,
  'perm-role-rename': (code) => roleRename(code),
  'perm-role-delete': (code) => roleDelete(code),
  'member-override': (mid) => memberOverride(mid),
  'perm-group-toggle': (id) => toggleGroup(id),
  'perm-expand-all': () => expandAll(permExpanded().size === 0),
  'perm-group-check': (id,b) => checkGroup(id,b.dataset.role,true),
  'perm-group-clear': (id,b) => checkGroup(id,b.dataset.role,false),
  'perm-reset': () => refreshPermissionPage(false),
  'perm-rebase': () => refreshPermissionPage(true),
  'nav-place': id => {
    const rows=permissionDraft().nav || _navAdmin;
    const i=rows.findIndex(n=>n.id===id);
    const n=Number(document.querySelector(`.nav-row[data-idx="${i}"] .nav-place`)?.value);
    requirePermission(Number.isInteger(n) && n>0 && n<=rows.length, `目标序号应在 1 到 ${rows.length} 之间`);
    navMove(id,n-1-i);
  },
  'nav-up': (id) => navMove(id, -1),
  'nav-down': (id) => navMove(id, 1),
  'nav-save': navSave,
};
