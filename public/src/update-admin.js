'use strict';

const UPDATE_ADMIN_STATUS = {draft:'草稿',scheduled:'定时发布',published:'已发布',withdrawn:'已撤回'};
const UPDATE_ADMIN_MODES = {draft:'保存草稿',now:'立即发布',scheduled:'定时发布'};
const UPDATE_ADMIN_HINT = {
  feature:'上线后 14 天内，成员首次回到首页时提示一次，通知中心保留记录。',
  improvement:'通知中心显示未读提醒，不在首页展示。',
  fix:'仅收录到更新历史，不产生未读提醒。'
};

// Keep admin-only results scoped to this render. Never reuse them for another login.
const updateAdminLists = new WeakMap();
let updateAdminTimer;
function updateAdminAllowed() {
  return can('page:announcements') && can('action:announcement.create');
}
function updateAdminTime(value) {
  const stamp=Date.parse(value);
  return Number.isFinite(stamp) ? new Date(stamp+8*3600000).toISOString().slice(0,16) : '';
}
function updateAdminScope(item) {
  if (item.scope==='members') return '指定成员 · '+item.memberIds.length+' 人';
  if (item.scope==='group') return (db.groups||[]).find(g=>g.id===item.groupId)?.name || '指定小组';
  return '全体成员';
}
function updatesPage() {
  if (!updateAdminAllowed()) return empty('无权管理平台更新','请联系管理员。');
  if (CONFIG.mode==='mock') return empty('平台更新管理','请连接实验室服务器后发布更新。');
  const controls=btn(icon('refresh')+'刷新','update-admin-refresh')+btn(icon('plus')+'新建更新','update-admin-new','primary');
  const owner=sessionGeneration;
  Promise.resolve().then(()=>{
    const root=document.querySelector('.ua-page');
    if (owner===sessionGeneration && root && !updateAdminLists.has(root)) updateAdminReload(root);
  });
  return `<div class="page-fit ua-page">
    ${heading('平台更新管理','向成员介绍新功能，查看阅读和体验情况。',controls,'UPDATES / 信息发布')}
    <section class="panel ua-board" aria-label="平台更新列表"><p class="ua-loading" role="status">正在读取平台更新…</p></section></div>`;
}

async function updateAdminReload(root) {
  const panel=root.querySelector('.ua-board');
  const state={filter:updateAdminLists.get(root)?.filter||'',items:[],owner:sessionGeneration};
  updateAdminLists.set(root,state);
  const valid=()=>root.isConnected && state.owner===sessionGeneration && updateAdminLists.get(root)===state;
  panel.setAttribute('aria-busy','true');
  clearTimeout(updateAdminTimer);
  try {
    const result=await API.request('/updates');
    if (!valid() || !updateAdminAllowed()) return;
    state.items=result.items;
    updateAdminList(root);
    const next=Math.min(...state.items.filter(r=>r.status==='scheduled').map(r=>Date.parse(r.publishAt)));
    if (Number.isFinite(next)) {
      const wait=Math.max(2000,Math.min(86400000,next-serverNow().getTime()+500));
      updateAdminTimer=setTimeout(()=>{ if (valid() && updateAdminAllowed()) updateAdminReload(root); },wait);
    }
  } catch (error) {
    if (valid()) panel.innerHTML=empty('无法读取平台更新',esc(error.message)+btn('重新加载','update-admin-refresh'));
  } finally {
    if (valid()) panel.removeAttribute('aria-busy');
  }
}
function updateAdminList(root) {
  const {filter,items}=updateAdminLists.get(root);
  const tabs=[['','全部'],...Object.entries(UPDATE_ADMIN_STATUS)].map(([id,label])=>{
    const total=id?items.filter(r=>r.status===id).length:items.length;
    return `<button type="button" data-action="update-admin-filter" data-id="${id}" aria-pressed="${filter===id}">${label}<small>${total}</small></button>`;
  }).join('');
  const rows=items.filter(item=>!filter || filter===item.status).map(item=>{
    const scheduled=item.status==='scheduled';
    const editable=scheduled || item.status==='draft';
    const at=updateAdminTime(scheduled?item.publishAt:item.publishedAt);
    const action=(label,name)=>recordButton(label,'update-admin-'+name,item.id);
    return `<article class="ua-item">
      <div class="ua-main">
        <div class="ua-meta"><span class="ua-status ua-${esc(item.status)}">${esc(UPDATE_ADMIN_STATUS[item.status])}</span>
          <span>${esc(updateKindLabel(item.kind))}</span>
          ${at?`<time datetime="${at}+08:00">${scheduled?'计划于 ':''}${at.replace('T',' ')}</time>`:''}</div>
        <h2><button data-action="update-admin-detail" data-id="${esc(item.id)}" type="button">${esc(item.title)}</button></h2>
        <p>${esc(item.body)}</p>
      </div>
      <div class="ua-audience"><span>${icon('users')}${esc(updateAdminScope(item))}</span><span>${icon('link')}${esc(UPDATE_TARGETS[item.target])}</span></div>
      <div class="ua-actions">
        ${editable?action('编辑','edit'):action('查看统计','stats')}
        ${item.status==='published'?action('撤回','withdraw'):action('详情','detail')}
      </div>
    </article>`;
  }).join('');
  root.querySelector('.ua-board').innerHTML=`<nav class="ua-tabs" aria-label="按发布状态筛选">${tabs}</nav>
    <div class="ua-list">${rows || (items.length?empty('暂无此状态的更新','切换筛选查看其他更新。'):empty('还没有平台更新','点击「新建更新」起草第一条新功能介绍。'))}</div>`;
}

function updateAdminPreview(item) {
  return `<div class="ua-preview">
    ${updatePreview(item)}
    <div class="ua-preview-text"><small>${esc(updateKindLabel(item.kind))}</small>
    <strong>${esc(item.title||'在这里预览更新标题')}</strong>
    <p>${esc(item.body||'用一两句话说明成员可以做什么。')}</p>
    ${item.target?`<span>${esc(UPDATE_TARGETS[item.target])} ${icon('arrow')}</span>`:''}</div></div>`;
}
function updateAdminDetail(item) {
  const audience=item.scope==='members'
    ? item.memberIds.map(id=>member(id)?.name || id).join('、') : updateAdminScope(item);
  modal('更新详情',`${updateAdminPreview(item)}
    ${details([['发布状态',UPDATE_ADMIN_STATUS[item.status]],['可见范围',audience],
      ['功能入口',UPDATE_TARGETS[item.target]],['发布时间（北京时间）',updateAdminTime(item.publishedAt||item.publishAt).replace('T',' ')||'尚未设置']])}`);
}

function updateAdminForm(item,root) {
  const mode=item?.status==='scheduled'?'scheduled':'draft';
  const groups=(db.groups||[]).map(g=>[g.id,g.name]);
  const people=db.members.filter(m=>m.active && !m.removed);
  const selected=new Set(item?.memberIds);
  const audience=people.map(m=>`<label><input type="checkbox" name="uaMember-${esc(m.id)}" data-ua-member value="${esc(m.id)}" ${selected.has(m.id)?'checked':''}>
    <span>${esc(m.name)}</span><small>${esc(m.group||'未分组')} · ${esc(m.id)}</small></label>`).join('');
  const content=`<div class="ua-editor">
    <div class="ua-compose">
      ${field('更新标题 *','title',item?.title,'text','maxlength="96" placeholder="例如，看看谁也想参加这场比赛"')}
      ${area('更新说明 *','body',item?.body,'maxlength="2000" placeholder="介绍新功能的用途和使用方法"')}
      <div class="form-grid">
        ${selectField('更新类型','kind',Object.keys(UPDATE_ADMIN_HINT).map(k=>[k,updateKindLabel(k)]),item?.kind||'feature')}
        ${selectField('功能入口','target',Object.entries(UPDATE_TARGETS),item?.target||'')}
      </div>
      <div class="ua-hint" role="status"></div>
      <div class="form-grid">
        ${selectField('可见范围','scope',[['all','全体成员'],['group','指定小组'],['members','指定成员']],item?.scope||'all')}
        ${selectField('发布方式','mode',Object.entries(UPDATE_ADMIN_MODES),mode)}
      </div>
      <div data-ua-group hidden>${selectField('接收小组','groupId',[['','请选择小组'],...groups],item?.groupId||'')}</div>
      <div data-ua-people hidden>
        <div class="ua-picker-label"><label for="ua-search">选择成员</label><span aria-live="polite"></span></div>
        <input type="search" id="ua-search" placeholder="搜索姓名、小组或成员编号">
        <div class="ua-members">${audience}<p>没有符合条件的成员</p></div>
      </div>
      <div data-ua-time hidden>${field('发布时间（北京时间）','publishAt',updateAdminTime(item?.publishAt),'datetime-local')}</div>
    </div>
    <aside><h3>成员视角预览</h3><div data-ua-preview></div>
      <p>仅对有权访问对应功能的成员可见。发布后可撤回，内容不可修改。</p></aside>
  </div>`;
  modal(item?'编辑平台更新':'新建平台更新',content,UPDATE_ADMIN_MODES[mode],f=>updateAdminSave(f,item,root));
  const form=document.querySelector('#modal-form');
  const editor=form.querySelector('.ua-editor');
  if (!editor) return;
  function sync() {
    const {title,body,kind,target,scope,mode,publishAt,groupId}=form.elements;
    editor.querySelector('[data-ua-group]').hidden=scope.value!=='group';
    groupId.required=scope.value==='group';
    groupId.disabled=!groupId.required;
    editor.querySelector('[data-ua-people]').hidden=scope.value!=='members';
    editor.querySelector('[data-ua-time]').hidden=mode.value!=='scheduled';
    publishAt.required=mode.value==='scheduled';
    publishAt.disabled=!publishAt.required;
    editor.querySelector('.ua-picker-label span').textContent='已选 '+editor.querySelectorAll('[data-ua-member]:checked').length+' 人';
    editor.querySelector('.ua-hint').textContent=UPDATE_ADMIN_HINT[kind.value];
    editor.querySelector('[data-ua-preview]').innerHTML=updateAdminPreview({title:title.value.trim(),body:body.value.trim(),kind:kind.value,target:target.value});
    form.querySelector('[type=submit]').textContent=UPDATE_ADMIN_MODES[mode.value];
  }
  editor.addEventListener('input',e=>{
    if (e.target.id!=='ua-search') return sync();
    const text=e.target.value.trim().toLowerCase();
    for (const label of editor.querySelectorAll('.ua-members label')) label.hidden=!label.textContent.toLowerCase().includes(text);
  });
  editor.querySelector('#ua-search').addEventListener('keydown',e=>{
    if (e.key==='Enter' && !e.isComposing) e.preventDefault();
  });
  form.addEventListener('click',e=>{
    if (e.target.closest('[data-action=ux-draft-restore]')) requestAnimationFrame(sync);
  });
  sync();
}

async function updateAdminSave(form,item,root) {
  const scope=form.get('scope'), mode=form.get('mode');
  const payload={
    title:form.get('title').trim(),body:form.get('body').trim(),
    kind:form.get('kind'),target:form.get('target'),scope,mode,
    groupId:scope==='group'?form.get('groupId'):'',
    memberIds:scope==='members'?[...form].filter(([k])=>k.startsWith('uaMember-')).map(([,v])=>v):[]
  };
  requirePermission(payload.title && payload.body,'请填写更新标题和说明。');
  requirePermission(scope!=='members' || payload.memberIds.length,'请至少选择一位成员。');
  if (mode==='scheduled') {
    const when=form.get('publishAt');
    payload.publishAt=when+(when.length===16?':00':'')+'+08:00';
    requirePermission(Date.parse(payload.publishAt)>serverNow().getTime(),'请设置晚于当前时间的发布时间。');
  }
  const path=item?'/updates/'+encodeURIComponent(item.id):'/updates';
  const notice={draft:'已保存草稿',now:'平台更新已发布',scheduled:'已安排定时发布'};
  await updateAdminWrite(root,path,{method:item?'PATCH':'POST',body:JSON.stringify(payload)},notice[mode]);
}

async function updateAdminWrite(root,path,options,notice) {
  requirePermission(updateAdminAllowed() && updateAdminLists.get(root)?.owner===sessionGeneration);
  const dialog=document.querySelector('#modal'), form=dialog.querySelector('form');
  const owner=sessionGeneration;
  await API.request(path,options);
  if (owner!==sessionGeneration) return;
  if (dialog.querySelector('form')===form) dialog.close();
  toast(notice);
  const current=document.querySelector('.ua-page');
  if (current && updateAdminAllowed()) {
    const state=updateAdminLists.get(current);
    if (state) state.filter='';
    await updateAdminReload(current);
  }
}

function updateAdminStats(item,data) {
  const metric=(label,n)=> {
    const pct=Math.round(percentage(n,data.total)*10)/10;
    return `<div><span>${label}</span><strong>${n} <small>人</small></strong>
      <progress aria-label="${label}占比" value="${pct}" max="100"></progress><em>${data.total?pct+'%':'—'}</em></div>`;
  };
  const unread=data.unreadMembers.map(m=>`<li>${avatar(m)}<span>${esc(m.name)}</span><small>${esc(m.group||'未分组')} · ${esc(m.id)}</small></li>`).join('');
  return `<section class="ua-stats"><h3>${esc(item.title)}</h3>
    <p>${esc(updateAdminScope(item))} · 覆盖 <b>${data.total}</b> 人</p>
    <div class="ua-metrics">
      ${data.read===null?'':metric('已读',data.read)}
      ${item.target?metric('点击体验',data.visits):''}
    </div>
    <p>${data.read===null?'问题修复仅保留历史记录，不统计阅读情况。':''}
    ${item.target?'体验率按点击功能入口的成员占覆盖人数的比例计算，每人只计一次。':'这条更新没有设置功能入口。'}</p>
    ${data.read===null?'':`<h4>未读成员 · ${data.unreadMembers.length} 人</h4>
      ${unread?`<ul>${unread}</ul>`:`<p>${data.total?'所有接收成员均已读。':'暂无接收成员。'}</p>`}`}
  </section>`;
}
async function updateAdminAction(type,button) {
  requirePermission(updateAdminAllowed());
  const root=button.closest('.ua-page');
  const state=updateAdminLists.get(root);
  requirePermission(state && state.owner===sessionGeneration,'请刷新后重试。');
  const id=button.dataset.id;
  if (type==='update-admin-refresh') return updateAdminReload(root);
  if (type==='update-admin-new') return updateAdminForm(null,root);
  if (type==='update-admin-filter') {
    state.filter=id;
    updateAdminList(root);
    root.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
    return;
  }
  const item=state.items.find(row=>row.id===id);
  requirePermission(item,'请刷新后重试。');
  const path='/updates/'+encodeURIComponent(id);
  if (type==='update-admin-detail') return updateAdminDetail(item);
  if (type==='update-admin-edit') return updateAdminForm(item,root);
  if (type==='update-admin-withdraw') {
    return modal('撤回平台更新',`<p class="ua-confirm">确定撤回「${esc(item.title)}」？撤回后，成员将无法再看到这条更新。已产生的统计记录会保留。</p>`,
      '确认撤回',()=>updateAdminWrite(root,path+'/withdraw',{method:'POST'},'平台更新已撤回'));
  }
  if (type==='update-admin-stats') {
    const data=await API.request(path+'/stats');
    if (button.isConnected && state.owner===sessionGeneration && !document.querySelector('#modal').open) {
      modal('更新统计',updateAdminStats(item,data));
    }
  }
}
