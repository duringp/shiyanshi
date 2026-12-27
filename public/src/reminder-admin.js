'use strict';

// The page and its dialogs hold private member lists. Never share them across logins.
const RA_PAGES = new WeakMap();
const RA_DIALOGS = new WeakMap();
const RA_STATUS = {draft:'草稿', scheduled:'定时发布', published:'提醒中', paused:'已暂停', withdrawn:'已撤回', expired:'已到期'};
const RA_KINDS = {notice:'仅告知一次',receipt:'需要本人确认',linked:'关联待办'};
const RA_PRIORITY = {normal:'普通', important:'重要', urgent:'紧急'};
const RA_FREQUENCY = {once:'仅弹一次',daily:'每天首次登录'};
const RA_OUTCOMES = {pending:'待处理',done:'已完成',inactive:'已失效',withdrawn:'已撤回',expired:'已到期',paused:'已暂停'};
const RA_ROLE = {member:ROLE.member,assess:ROLE.assess,manager:ROLE.manager,teacher:ROLE.teacher};
const RA_PATH = '/reminders/admin';
const raAllowed = () => can('page:announcements') && can('action:announcement.create');
const raValid = s => !!s && s.owner===sessionGeneration && s.root.isConnected && RA_PAGES.get(s.root)===s && raAllowed();
const raDialogValid = d => !!d && d.form.isConnected && d.form.closest('dialog')?.open && d.s.owner===sessionGeneration && raAllowed();
const raPost = (path,data) => API.request(RA_PATH+path,{method:'POST',body:JSON.stringify(data)});
const raBtn = (label,action,cls='text-btn',id='') => `<button type="button" class="${cls}" data-ra="${action}" data-key="${esc(id)}">${label}</button>`;
const raField = (label,name,choices,selected) => `<label class="ra-field">${label}<select name="${name}">${options(choices,selected)}</select></label>`;
const raNumber = (value) => `<label class="ra-field">最多弹出次数<input name="maxShows" type="number" min="1" max="10" required value="${esc(value||3)}"></label>`;
const raTime = (label,name,value) => `<label class="ra-field">${label}<input type="datetime-local" name="${name}" value="${raBeijing(value)}"></label>`;
const raDate = value => raBeijing(value).replace('T',' ') || '—';
const raISO = value => value ? value+(value.length===16?':00':'')+'+08:00' : null;
const raWhen = n => new Date(serverNow().getTime()+n*86400000).toISOString();
function raBeijing(value) {
  const time=Date.parse(value);
  return Number.isFinite(time)?new Date(time+28800000).toISOString().slice(0,16):'';
}

function remindersPage() {
  if (!raAllowed()) return empty('无权管理登录提醒','请联系管理员。');
  if (CONFIG.mode!=='api') return empty('登录提醒','请连接实验室服务器后管理提醒。');
  const controls=raBtn(icon('refresh')+'刷新','refresh','btn')+raBtn(icon('plus')+'新建提醒','new','btn primary');
  const owner=sessionGeneration;
  Promise.resolve().then(()=>{
    const root=document.querySelector('.ra-page');
    if (!root?.isConnected || owner!==sessionGeneration || RA_PAGES.has(root)) return;
    const s={root,owner,tab:'list',filter:'',query:'',ticket:0};
    RA_PAGES.set(root,s);
    raReload(s);
  });
  return `<div class="page-fit ra-page">${heading('登录提醒','定向通知成员，跟进尚未处理的事项。',controls,'REMINDERS / 信息发布')}
    <section class="panel ra-board" aria-label="登录提醒管理"><p class="ra-loading" role="status">正在读取提醒…</p></section></div>`;
}
async function raReload(s) {
  if(!raValid(s))return;
  const ticket=++s.ticket, board=s.root.querySelector('.ra-board');
  board.setAttribute('aria-busy','true');
  try {
    const data=await API.request(RA_PATH);
    if(!raValid(s)||ticket!==s.ticket)return;
    s.data=data;
    raList(s);
  } catch(error) {
    if(raValid(s)&&ticket===s.ticket)board.innerHTML=empty('读取提醒失败',esc(error.message)+raBtn('重试','refresh'));
  } finally {
    if(raValid(s)&&ticket===s.ticket)board.removeAttribute('aria-busy');
  }
}
function raHistory(item) {return ['expired','withdrawn'].includes(item.status);}
function raList(s) {
  const past=s.tab==='history', rules=s.tab==='rules';
  const tabs=[['list','提醒管理'],['rules','自动规则'],['history','历史记录']].map(([key,label])=>
    `<button type="button" data-ra="tab" data-key="${key}" aria-pressed="${key===s.tab}">${label}</button>`).join('');
  const filters=Object.entries(RA_STATUS).filter(([status])=>raHistory({status})===past);
  s.root.querySelector('.ra-board').innerHTML=`<div class="ra-nav">
    <nav aria-label="提醒管理视图">${tabs}</nav>
    ${rules?'':`<div class="ra-filters"><input type="search" aria-label="搜索提醒" placeholder="搜索标题或正文" value="${esc(s.query)}" data-ra-search>
      <select data-ra-filter aria-label="按状态筛选">${options(filters,s.filter,'全部状态')}</select></div>`}</div>
    <div class="ra-list">${rules?raRules(s.data.rules):''}</div>`;
  if(!rules)raRows(s);
  else s.root.querySelectorAll('[data-rule]').forEach(raRuleSync);
}
function raAudienceLabel(item,data) {
  const parts=[];
  if(item.all)parts.push('全体有效成员');
  else {
    for(const role of item.roles||[])parts.push(RA_ROLE[role]||role);
    for(const id of item.groupIds||[])parts.push(data.groups.find(g=>String(g.id)===String(id))?.name||'原小组');
    if(item.memberIds?.length)parts.push('指定 '+item.memberIds.length+' 人');
  }
  if(item.excludeIds?.length)parts.push('排除 '+item.excludeIds.length+' 人');
  if(item.condition)parts.push(data.kinds[item.condition]||'按待办筛选');
  return parts.join(' · ')||'未选择接收人';
}
function raRows(s) {
  const q=s.query.trim().toLocaleLowerCase();
  const rows=s.data.items.filter(item=>raHistory(item)===(s.tab==='history') &&
    (!s.filter||s.filter===item.status) && (!q||(item.title+' '+item.body).toLocaleLowerCase().includes(q)));
  const html=rows.map(item=>{
    const editable=['draft','scheduled'].includes(item.status);
    const at=item.status==='scheduled'?'计划 '+raDate(item.publishAt):item.publishedAt?'发布 '+raDate(item.publishedAt):'创建 '+raDate(item.created);
    const button=(title,action,cls)=>raBtn(title,action,cls,item.id);
    return `<article class="ra-row">
      <div class="ra-summary">
        <div class="ra-meta"><span class="ra-state" data-status="${esc(item.status)}">${esc(RA_STATUS[item.status])}</span>
          ${item.test?'<span>自测</span>':''}<span>${esc(RA_KINDS[item.kind])}</span>
          ${item.priority!=='normal'?`<strong class="ra-emphasis">${esc(RA_PRIORITY[item.priority])}</strong>`:''}
          <time>${at}</time></div>
        <h2>${button(esc(item.title||'未命名提醒'),'detail','ra-title')}</h2>
        <p>${esc(item.body)}</p>
      </div>
      <div class="ra-notes"><span>${icon('users')}${esc(raAudienceLabel(item,s.data))}</span>
        ${item.expiresAt?`<span>${icon('clock')}至 ${raDate(item.expiresAt)}</span>`:''}</div>
      <div class="ra-actions">
        ${editable?button('编辑','edit','btn small'):button('接收进度','stats','btn small')}
        ${button('详情','detail') + button('复制','copy')}
        ${['published','scheduled'].includes(item.status)?button('暂停','pause'):item.status==='paused'?button('恢复','resume'):''}
      </div></article>`;
  }).join('');
  const noResult=s.query||s.filter||s.tab==='history';
  s.root.querySelector('.ra-list').innerHTML=html || (noResult?empty('没有符合条件的提醒','可切换状态或清空搜索条件。'):
    empty('还没有登录提醒','可以先保存草稿，核对接收名单后再发布。'+raBtn('新建提醒','new')));
}

function raRules(rules) {
  if(!rules.length)return empty('暂无可管理的自动提醒','请联系管理员分配相应的业务权限。');
  return `<form class="ra-rules">
    <div class="ra-rules-head"><div><h2>自动提醒</h2><p>按成员当前可处理的事项触发。事项办完或转交后，停止对原成员提醒。</p></div>
      <button class="btn primary" type="submit">保存规则</button></div>
    ${rules.map(rule=>`<fieldset data-rule="${esc(rule.kind)}" class="ra-rule"><legend class="ra-sr">${esc(rule.label)}</legend>
      <label class="ra-check"><input type="checkbox" name="enabled" ${rule.enabled?'checked':''}><strong>${esc(rule.label)}</strong></label>${rule.id?raBtn('接收进度','rule-stats','text-btn',rule.id):''}
      ${raField('弹出频率','frequency',Object.entries(RA_FREQUENCY),rule.frequency)}
      ${raNumber(rule.maxShows)}</fieldset>`).join('')}
    <div data-rule-error role="alert" class="form-error"></div>
  </form>`;
}
function raRuleSync(row) {
  const frequency=row.querySelector('[name=frequency]');
  frequency.disabled=!row.querySelector('[name=enabled]').checked;
  row.querySelector('[name=maxShows]').disabled=frequency.disabled||frequency.value==='once';
}
async function raSaveRules(s,form) {
  if(!raValid(s)||form.dataset.saving)return;
  const rules=[...form.querySelectorAll('[data-rule]')].map(row=>({
    kind:row.dataset.rule,enabled:row.querySelector('[name=enabled]').checked,
    frequency:row.querySelector('[name=frequency]').value,
    maxShows:row.querySelector('[name=frequency]').value==='once'?1:Number(row.querySelector('[name=maxShows]').value)||3
  }));
  form.dataset.saving='1';form.querySelector('[type=submit]').disabled=true;
  form.querySelectorAll('fieldset').forEach(el=>el.disabled=true);
  try{
    const data=await raPost('/rules',{rules});
    if(!raValid(s))return;
    s.data.rules=data.rules;s.changed=false;
    if(form.isConnected)raList(s);
    toast('自动提醒规则已保存');
  }catch(e){
    if(raValid(s)&&form.isConnected)form.querySelector('[data-rule-error]').textContent=e.message;
  }finally{
    delete form.dataset.saving;form.querySelector('[type=submit]').disabled=false;
    form.querySelectorAll('fieldset').forEach(el=>el.disabled=false);
  }
}

function raAttachments(files,editable=false) {
  return files.map((file,i)=>{
    const safe=/^\/media\/reminders\/[A-Za-z0-9/_-]+\.[A-Za-z0-9]+$/.test(file.url);
    const label=(file.image&&safe?`<img loading="lazy" decoding="async" src="${esc(file.url)}" alt="">`:icon('file'))+
      `<span>${esc(file.name)}</span>`;
    return `<div class="ra-file">${safe?`<a href="${esc(file.url)}" target="_blank" rel="noopener" ${file.image?'':'download'}>${label}</a>`:label}
      ${editable?raBtn('移除','remove-file','text-btn',i):''}</div>`;
  }).join('');
}

function raModal(s,title,body,submit,cb,footer='') {
  if(!raValid(s)||document.querySelector('#modal').open)return;
  let dialog;
  modal(title,body,submit,null,footer);
  const form=document.querySelector('#modal-form');
  dialog={s,form};
  RA_DIALOGS.set(form,dialog);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    event.stopPropagation();
    if(cb)raBusy(dialog,()=>cb(dialog));
  });
  return dialog;
}
function raError(d,message) {
  if(!raDialogValid(d))return;
  const node=d.form.querySelector('#modal-error');
  node.textContent=message;
  if(message){node.tabIndex=-1;node.focus();}
}
async function raBusy(d,action) {
  if(!raDialogValid(d)||d.busy)return;
  d.busy=true;
  raError(d,'');
  const fields=[...d.form.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')];
  d.form.setAttribute('aria-busy','true');
  try{
    const task=action();
    for(const el of fields)el.disabled=true;
    await task;
  }catch(e){raError(d,e.message);}
  finally{
    d.busy=false;d.form.removeAttribute('aria-busy');
    for(const el of fields)el.disabled=false;
  }
}
async function raDone(d,message) {
  if(d.s.owner!==sessionGeneration||!raAllowed())return;
  if(raDialogValid(d)){
    if(typeof uxClearDraft==='function')uxClearDraft();
    d.form.closest('dialog').close();
  }
  toast(message);
  const current=RA_PAGES.get(document.querySelector('.ra-page'));
  if(current){
    current.tab='list';current.filter='';current.query='';
    await raReload(current);
  }
}
function raEditor(s,item,copy=false) {
  const data=s.data;
  const prior=item||{};
  const editing=item&&!copy;
  const kind=prior.kind||'notice';
  const conditions=Object.entries(data.kinds);
  const roles=(prior.roles||[]);
  const groups=(prior.groupIds||[]).map(String);
  const include=new Set(prior.memberIds),exclude=new Set(prior.excludeIds);
  const checkbox=(type,id,label,selected)=>`<label class="ra-check"><input type="checkbox" name="${type}-${esc(id)}" value="${esc(id)}" data-${type} ${selected?'checked':''}>${esc(label)}</label>`;
  const people=data.people.map(m=>{
    const action=exclude.has(m.id)?'exclude':include.has(m.id)?'include':'';
    return `<label class="ra-person" data-match="${esc([m.name,m.id,m.group,m.number].join(' ').toLowerCase())}">
      <span>${esc(m.name)}<small>${esc([m.group||'未分组',m.number||m.id].join(' · '))}</small></span>
      <select name="person-${esc(m.id)}" data-person="${esc(m.id)}">${options([['','按范围'],['include','单独加入'],['exclude','排除']],action)}</select></label>`;
  }).join('');
  const mode=editing&&prior.status==='scheduled'?'scheduled':'now';
  const priority=data.canUrgent?RA_PRIORITY:{normal:'普通',important:'重要'};
  if(editing&&((prior.priority==='urgent'&&!data.canUrgent)||(prior.email&&!data.canEmail))){
    toast('缺少该提醒所需的紧急提醒或邮件管理权限，可复制后另行创建。',true);
    return;
  }
  const expires=editing?prior.expiresAt:raWhen(7);
  const formBody=`<div class="ra-editor">
    <div class="ra-main">
      <section><h3>提醒内容</h3>
        <div class="ra-pair">${raField('提醒方式','kind',Object.entries(RA_KINDS),kind)}
          ${raField('重要程度','priority',Object.entries(priority),prior.priority||'normal')}</div>
        <p data-urgent-note hidden>仅用于紧急事项。每位发布人 24 小时内最多发布 3 条紧急提醒。</p>
        <label class="ra-field">标题<input type="text" name="title" required maxlength="96" value="${esc(prior.title)}" placeholder="例如，补交循迹小车演示视频"></label>
        <label class="ra-field">正文<textarea name="description" maxlength="2000" rows="4" required placeholder="说明需要完成的事情、要求和时间。">${esc(prior.body)}</textarea></label>
        <div class="ra-variables"><span>插入变量</span>${['姓名',...(can('page:recruit.admin')?['剩余天数']:[]),
          ...(can('page:levels')?['已通过关卡数']:[]),'事项'].map(v=>raBtn(v,'variable','text-btn',v)).join('')}</div>
        <div class="ra-pair">
          ${raField('站内入口','target',Object.entries(UPDATE_TARGETS),prior.target||'')}
          <label class="ra-field">按钮文字<input type="text" name="buttonLabel" maxlength="20" value="${esc(prior.buttonLabel)}" placeholder="使用默认文字"></label></div>
        <div class="ra-files"></div><input type="text" hidden readonly name="attachmentIds">
        <div class="ra-upload"><label class="btn small">${icon('upload')}图片或附件<input name="files" type="file" multiple accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.zip,.txt"></label>
          <small>图片、PDF、ZIP 或 TXT，每个最多 10 MB，最多 5 个</small></div>
      </section>
      <section><h3>接收对象</h3>
        <div class="ra-segments"><label class="ra-check"><input type="checkbox" name="everyone" ${prior.all?'checked':''}>全体有效成员</label>
          ${raBtn('选择正式成员','formal') + raBtn('清空选择','clear')}</div>
        <div data-ranges>
          <div class="ra-segments">${Object.entries(RA_ROLE).map(([id,v])=>checkbox('role',id,v,roles.includes(id))).join('')}</div>
          ${data.groups.length?`<details><summary>指定小组 <small data-group-count></small></summary>
            <div class="ra-segments">${data.groups.map(g=>checkbox('group',g.id,g.name,groups.includes(String(g.id)))).join('')}</div></details>`:''}
        </div>
        <details data-people><summary>指定成员或排除个人 <small data-person-count></small></summary>
          <input type="search" aria-label="搜索成员" placeholder="姓名、学号、小组或成员编号" data-ra-lookup>
          <div class="ra-people">${people}<p>没有匹配的成员</p></div>
        </details>
        <p>身份、小组与单独加入的人合并去重，排除优先。正式成员含普通成员、负责人和指导老师。</p>
        <div class="ra-pair">
          ${raField('业务条件','condition',[['','不限制业务条件'],...conditions],prior.condition||'')}
          ${raField('具体事项','refId',[],'')}
        </div>
        <p data-ra-kind-hint></p>
      </section>
      <section><h3>生效时间 <small>北京时间</small></h3>
        <div class="ra-pair">${raField('发布方式','mode',[['now','立即发布'],['scheduled','定时发布']],mode)}
          ${raTime('发布时间','publishAt',editing?prior.publishAt:'')}
          ${raTime('提醒截止时间','expiresAt',expires)}</div>
        <div class="ra-pair">${raField('弹出频率','frequency',Object.entries(RA_FREQUENCY),prior.frequency||'daily')}
          ${raNumber(prior.maxShows)}</div>
        ${data.canEmail?`<label class="ra-check"><input type="checkbox" name="email" ${editing&&prior.email?'checked':''}>截止前 24 小时内，给未处理成员补发一次邮件</label>
        <p>仅重要或紧急提醒可用，遵循成员的邮件订阅设置。</p>`:''}
      </section>
    </div>
    <aside>
      <h3>成员视角预览</h3><div data-ra-preview></div>
      <div class="ra-preview-actions">${raBtn('核对名单','estimate','btn small')+raBtn('发给自己测试','test','btn small')}</div>
      <div data-ra-estimate aria-live="polite"></div>
      <div data-ra-tested hidden></div>
    </aside>
  </div>`;
  const dialog=raModal(s,editing?'编辑登录提醒':copy?'复制登录提醒':'新建登录提醒',formBody,
    mode==='scheduled'?'确认定时发布':'确认发布',d=>raSave(d,false),raBtn('保存草稿','draft','btn'));
  if(!dialog)return;
  Object.assign(dialog,{item:editing?item:null,files:[...(prior.attachments||[])],active:'description',ref:prior.refId||''});
  dialog.form.querySelector('.ra-files').innerHTML=raAttachments(dialog.files,true);
  const form=dialog.form;
  form.addEventListener('focusin',e=>{
    if(['title','description'].includes(e.target.name))dialog.active=e.target.name;
  });
  form.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&!e.isComposing&&e.target.tagName==='INPUT')e.preventDefault();
  });
  form.addEventListener('input',e=>{
    if(e.target.type==='file')return;
    if(e.target.matches('[data-ra-lookup]')){
      const q=e.target.value.trim().toLowerCase();
      for(const row of form.querySelectorAll('[data-match]'))row.hidden=!row.dataset.match.includes(q);
    }else raSync(dialog);
  });
  form.addEventListener('click',e=>{
    if(e.target.closest('[data-action=ux-draft-restore]'))requestAnimationFrame(()=>raSync(dialog));
  });
  raSync(dialog);
  if(typeof UX!=='undefined'&&UX.modal)UX.modal.initial=JSON.stringify(uxFormValues(form));
}

function raPayload(form,files,asDraft=false) {
  const v=name=>form.elements.namedItem(name);
  const all=v('everyone').checked;
  const checked=type=>all?[]:Array.from(form.querySelectorAll('[data-'+type+']:checked'),box=>box.value);
  const memberIds=[],excludeIds=[];
  for(const sel of form.querySelectorAll('[data-person]')){
    if(sel.value==='exclude')excludeIds.push(sel.dataset.person);
    if(sel.value==='include'&&!all)memberIds.push(sel.dataset.person);
  }
  const kind=v('kind').value;
  const frequency=kind==='notice'?'once':v('frequency').value;
  const mode=asDraft?'draft':v('mode').value;
  const target=kind==='linked'?'':v('target').value;
  return {title:v('title').value.trim(),body:v('description').value.trim(),kind,priority:v('priority').value,
    all,roles:checked('role'),groupIds:checked('group'),memberIds,excludeIds,
    condition:v('condition').value,refId:v('refId').value,
    target,buttonLabel:kind==='linked'||target?v('buttonLabel').value.trim():'',
    frequency,maxShows:frequency==='once'?1:Number(v('maxShows').value),
    mode,publishAt:mode==='scheduled'?raISO(v('publishAt').value):null,expiresAt:raISO(v('expiresAt').value),
    email:!!v('email')?.checked&&v('priority').value!=='normal',attachments:files};
}
function raPreview(row) {
  const desc={linked:'办完后自动停止提醒',receipt:'需要本人明确确认收到',notice:'只弹一次，可在通知中心回看'};
  const heading=`<div class="ra-meta">${icon('bell')}${esc(RA_PRIORITY[row.priority])} · ${esc(RA_KINDS[row.kind])}</div>`;
  if(typeof loginReminderRow==='function'){
    const preview={...row,title:row.title||'待填写标题',body:row.body||'正文和变量将在这里展示。',
      business:row.kind==='linked'?{label:'去处理'}:null,status:'pending'};
    return `<section class="lr-preview ra-live"><header>${heading}</header>${loginReminderRow(preview,true,true)}</section>`;
  }
  return `<div class="ra-sample">
    ${heading}
    <strong>${esc(row.title||'待填写标题')}</strong><p>${esc(row.body||'正文和变量将在这里展示。')}</p>
    <small>${esc(desc[row.kind])}</small>
    ${row.kind==='linked'||row.target?`<span>${esc(row.buttonLabel||(row.kind==='linked'?'去处理':'前往查看'))} ${icon('arrow')}</span>`:''}
    ${row.kind!=='linked'?`<span>${row.kind==='receipt'?'确认收到':'知道了'}</span>`:''}
  </div>`;
}
function raSync(d) {
  const f=d.form, v=f.elements, data=d.s.data;
  const linked=v.kind.value==='linked', notice=v.kind.value==='notice';
  const choices=data.choices[v.condition.value];
  if(d.condition!==v.condition.value){
    const list=(choices||[]).map(x=>[String(x.id),x.title]);
    if(d.ref&&!list.some(([id])=>id===String(d.ref)))list.push([String(d.ref),'原事项不可用，请重新选择']);
    v.refId.innerHTML=options(list,String(d.ref),['level_open','post'].includes(v.condition.value)?'请选择具体事项':'全部符合条件的事项');
    d.condition=v.condition.value;d.ref='';
  }
  v.refId.closest('label').hidden=!choices;
  v.target.closest('label').hidden=linked;
  v.buttonLabel.closest('label').hidden=!linked&&!v.target.value;
  v.attachmentIds.value=d.files.map(file=>file.id).join(',');
  f.querySelector('[data-urgent-note]').hidden=v.priority.value!=='urgent';
  v.condition.required=linked;v.refId.required=['level_open','post'].includes(v.condition.value);
  v.publishAt.closest('label').hidden=v.mode.value!=='scheduled';
  v.publishAt.required=v.mode.value==='scheduled';v.expiresAt.required=true;
  v.frequency.closest('label').hidden=notice;
  v.maxShows.closest('label').hidden=notice||v.frequency.value==='once';
  v.maxShows.disabled=notice||v.frequency.value==='once';
  if(v.email){
    v.email.disabled=v.priority.value==='normal';
    if(v.email.disabled)v.email.checked=false;
  }
  f.querySelector('[data-ranges]').hidden=v.everyone.checked;
  const groupCount=f.querySelector('[data-group-count]');
  const p=raPayload(f,d.files);
  if(groupCount)groupCount.textContent=p.groupIds.length?'已选 '+p.groupIds.length+' 组':'';
  f.querySelector('[data-person-count]').textContent='加入 '+p.memberIds.length+' 人 · 排除 '+p.excludeIds.length+' 人';
  f.querySelector('[data-ra-kind-hint]').textContent=linked?'系统按当前待办匹配。办完后自动停止提醒，点击入口不会标记完成。':'仅向满足所选条件的成员发送。';
  f.querySelector('[type=submit]').textContent=p.mode==='scheduled'?'确认定时发布':'确认发布';
  f.querySelector('[data-ra-preview]').innerHTML=raPreview(p);
  f.querySelector('[data-ra-tested]').hidden=true;
  f.querySelector('[data-ra-estimate]').innerHTML=`<p>${esc(raAudienceLabel(p,data))}</p><p>核对名单可查看实际入选成员、个性化内容和排除原因。</p>`;
}

async function raUpload(d,input) {
  const pending=Array.from(input.files);
  input.value='';
  if(!pending.length)return;
  requirePermission(d.files.length+pending.length<=5,'最多添加 5 个附件。');
  requirePermission(pending.every(file=>/\.(jpe?g|png|gif|webp|pdf|zip|txt)$/i.test(file.name)&&file.size&&file.size<=10485760),
    '请选择非空图片、PDF、ZIP 或 TXT 文件，每个最多 10 MB。');
  try{
    for(const file of pending){
      if(!raDialogValid(d))return;
      const body=new FormData();
      body.append('file',file);
      const item=await API.request(RA_PATH+'/upload',{method:'POST',body});
      if(!raDialogValid(d))return;
      d.files.push(item);
      d.form.querySelector('.ra-files').innerHTML=raAttachments(d.files,true);
      raSync(d);
    }
  }finally{
    d.form.querySelector('.upload-status')?.remove();
  }
}
function raPick(d,action) {
  const form=d.form;
  form.elements.everyone.checked=false;
  for(const box of form.querySelectorAll('[data-role]'))box.checked=action==='formal'&&box.value!=='assess';
  if(action==='clear'){
    for(const box of form.querySelectorAll('[data-group]'))box.checked=false;
    for(const sel of form.querySelectorAll('[data-person]'))sel.value='';
  }
  raSync(d);
}
function raVariable(d,key) {
  const el=d.form.elements.namedItem(d.active);
  const text='{'+key+'}';
  requirePermission(el.value.length+text.length-(el.selectionEnd-el.selectionStart)<=el.maxLength,'输入内容过长，请先缩短文字。');
  el.setRangeText(text,el.selectionStart,el.selectionEnd,'end');
  el.focus();
  el.dispatchEvent(new Event('input',{bubbles:true}));
}
function raEstimate(data) {
  const rows=data.rows.map(m=>`<li><div><b>${esc(m.name)}</b> · ${esc(m.group||'未分组')} · ${esc(RA_ROLE[m.role]||m.role)}
    ${m.eligible?`<details><summary>预览个人内容</summary><strong>${esc(m.title)}</strong><p>${esc(m.body)}</p></details>`:''}</div>
    <span>${m.eligible?'入选':esc(m.reason||'已排除')}</span></li>`).join('');
  return `<div class="ra-estimate">
    <strong>已选 ${esc(data.selected)} 人，预计提醒 ${esc(data.eligible)} 人</strong>
    ${rows?`<ul>${rows}</ul>`:'<p>请选择接收对象。</p>'}
    <p>定时发布按生效时的实际情况筛选。</p></div>`;
}
async function raCheck(d,p) {
  const result=await raPost('/preview',p);
  if(!raDialogValid(d))return;
  d.form.querySelector('[data-ra-estimate]').innerHTML=raEstimate(result);
  const first=result.rows.find(m=>m.eligible);
  if(first)d.form.querySelector('[data-ra-preview]').innerHTML=
    `<p class="ra-personalized">以 ${esc(first.name)} 为例</p>`+raPreview({...p,title:first.title,body:first.body});
  return result;
}
async function raTest(d) {
  const p=raPayload(d.form,d.files);
  requirePermission(p.title&&p.body,'请先填写标题和正文。');
  const row=await raPost('/test',p);
  if(!raDialogValid(d))return;
  const box=d.form.querySelector('[data-ra-tested]');
  box.innerHTML=`<h3>仅自己可见的测试</h3>${typeof window.loginReminderPreviewHTML==='function'?
    window.loginReminderPreviewHTML(row):raPreview({...p,title:row.title,body:row.body})}`;
  box.hidden=false;
  box.scrollIntoView({block:'nearest'});
}
async function raSave(d,draft) {
  const p=raPayload(d.form,d.files,draft);
  requirePermission(p.title&&p.body,'请填写标题和正文。');
  if(!draft){
    const publish=p.mode==='scheduled'?Date.parse(p.publishAt):serverNow().getTime();
    requirePermission(p.mode!=='scheduled'||publish>serverNow().getTime(),'请设置晚于当前时间的发布时间。');
    requirePermission(Date.parse(p.expiresAt)>publish,'截止时间须晚于发布时间。');
    const estimate=await raCheck(d,p);
    if(!estimate)return;
    requirePermission(estimate.selected>0,'请选择接收成员，然后重新核对名单。');
    requirePermission(p.mode==='scheduled'||estimate.eligible>0,'当前没有符合条件的成员，请调整提醒范围。');
    const verb=p.mode==='scheduled'?'定时发布':'立即发布';
    const count=`选中 ${estimate.selected} 人，预计提醒 ${estimate.eligible} 人。`;
    const note=(p.priority==='urgent'?'此提醒标为紧急。':'')+(p.email?'已开启临期邮件提醒。':'');
    if(!confirm(`确认${verb}「${p.title}」？\n${count}${note}`))return;
  }
  if(!raDialogValid(d))return;
  if(d.item)p.revision=d.item.revision;
  await raPost(d.item?'/'+encodeURIComponent(d.item.id):'',p);
  await raDone(d,{scheduled:'定时提醒已安排',draft:'提醒草稿已保存',now:'登录提醒已发布'}[p.mode]);
}

function raDetail(s,item) {
  const data=s.data,person=id=>data.people.find(m=>m.id===id)?.name||id;
  const names=ids=>(ids||[]).map(person).join('、');
  const target=item.condition&&item.refId?data.choices[item.condition]?.find(x=>String(x.id)===String(item.refId))?.title:'';
  const body=`<section class="ra-detail">${raPreview({...item,attachments:[]})}
    ${raAttachments(item.attachments||[])}
    ${details([['当前状态',RA_STATUS[item.status]],['接收范围',raAudienceLabel(item,data)],
      ['单独加入',names(item.memberIds)||'无'],['排除成员',names(item.excludeIds)||'无'],
      ['具体事项',target||data.kinds[item.condition]||'不限'],
      ['操作入口',item.kind==='linked'?'对应待办':UPDATE_TARGETS[item.target]||'无'],
      ['提醒频率',item.frequency==='once'?'仅一次':'每天首次登录，最多弹出 '+item.maxShows+' 次'],
      ['发布时间',raDate(item.publishedAt||item.publishAt)],['提醒截止',raDate(item.expiresAt)],
      ['临期邮件',item.email?'已启用':'不发送']])}
    <div class="ra-ops">${raOps(item)}</div>
  </section>`;
  const dialog=raModal(s,'提醒详情',body);
  if(dialog)dialog.item=item;
}
function raOps(item) {
  const active=item.status==='published',paused=item.status==='paused',scheduled=item.status==='scheduled';
  const op=(label,action,cls='btn small')=>raBtn(label,action,cls,item.id);
  return ((active||paused||scheduled||item.status==='expired')?op('延长时间','extend'):'')+
    (active?op('仅催办未处理成员','nudge'):'')+
    (active||scheduled?op('暂停','pause'):paused?op('恢复','resume'):'')+
    (active||paused||scheduled?op('撤回','withdraw','btn small danger'):'');
}

const RA_MAIL={pending:'待发送',sending:'发送中',sent:'已发送',failed:'发送失败',skipped:'已跳过',queued:'已排队',disabled:'未启用'};
function raPendingLogin(row,item) {
  const start=Date.parse(item.publishedAt);
  return !row.shownAt&&!row.visitedAt&&!row.readAt&&Number.isFinite(start)&&(!row.lastLogin||Date.parse(row.lastLogin)<start);
}
function raRowStatus(item,row) {
  if(row.status!=='done')return RA_OUTCOMES[row.status]||'—';
  return item.kind==='notice'?'已知会':item.kind==='receipt'?'已确认':'已完成';
}
function raStatsHTML(item,rows,automatic) {
  const count=fn=>rows.filter(fn).length;
  const total=rows.length,seen=count(r=>r.shownAt),pending=count(r=>r.status==='pending');
  const metric=(label,value)=>`<div><span>${label}</span><strong>${value} <small>人</small></strong></div>`;
  const progress=metric('应接收',total)+metric('未登录',count(r=>raPendingLogin(r,item)))+
    metric('已弹出',seen)+metric('已读',count(r=>r.readAt))+metric('已前往',count(r=>r.visitedAt))+
    metric('已确认',count(r=>r.confirmedAt))+metric('已完成',count(r=>r.completedAt))+metric('仍待处理',pending);
  const record=row=>`<li><div class="ra-record">
      <strong>${esc(row.name)}</strong><span>${esc(row.group||'未分组')} · ${esc(RA_ROLE[row.role]||row.role)} · ${esc(row.id)}</span>
      <b>${raPendingLogin(row,item)&&row.status==='pending'?'未登录':esc(raRowStatus(item,row))}</b>
    </div>
    <div class="ra-meta"><span>弹出 ${esc(row.showCount||0)} 次</span><span>最近提醒 ${raDate(row.shownAt)}</span>
      ${row.remaining>1?`<span>余 ${esc(row.remaining)} 项</span>`:''}
      ${row.readAt?'<span>已读</span>':''}${row.visitedAt?'<span>已前往</span>':''}
      ${row.confirmedAt?'<span>确认 '+raDate(row.confirmedAt)+'</span>':''}
      ${row.completedAt?'<span>完成 '+raDate(row.completedAt)+'</span>':''}
      ${row.mailStatus?`<span>邮件 · ${esc(RA_MAIL[row.mailStatus]||row.mailStatus)}</span>`:''}</div></li>`;
  return `<section class="ra-stats"><h3>${esc(item.title)}</h3>
    <div class="ra-metrics">${progress}</div>
    <p>未登录按发布时间与最近登录时间判断。点击入口不等于办结，以下时间均为北京时间。</p>
    <div class="ra-ops">${automatic?'':raOps(item)}${can('action:export.csv')?raBtn(icon('download')+'导出明细','export','btn small'):''}</div>
    ${total?`<div class="ra-filters">
        <input type="search" data-receipt-search placeholder="搜索姓名、小组或成员编号" aria-label="搜索进度名单">
        <select data-receipt-status aria-label="筛选接收情况">
          ${options([['pending','待处理'],['absent','未登录'],['seen','已弹出'],['visited','已前往'],['done','已完成']],'','全部成员')}
        </select><span data-receipt-count role="status">${total} 人</span>
      </div><ul>${rows.map(record).join('')}</ul>`:empty('暂无接收记录','接收成员产生记录后会在这里显示。')}
  </section>`;
}
function raFilterStats(d){
  if(!raDialogValid(d))return;
  const query=d.form.querySelector('[data-receipt-search]').value.trim().toLowerCase();
  const filter=d.form.querySelector('[data-receipt-status]').value;
  const fields={pending:r=>r.status==='pending',absent:r=>raPendingLogin(r,d.item),seen:r=>r.shownAt,
    visited:r=>r.visitedAt,done:r=>r.status==='done'};
  let count=0;
  d.form.querySelectorAll('.ra-stats li').forEach((li,index)=>{
    const r=d.rows[index];
    li.hidden=!!(filter&&!fields[filter](r))||![r.id,r.name,r.group].join(' ').toLowerCase().includes(query);
    if(!li.hidden)count++;
  });
  d.form.querySelector('[data-receipt-count]').textContent=count+' 人';
}
function raCSV(item,rows) {
  const matrix=[['成员编号','姓名','小组','身份','状态','最近登录','最近弹出','弹出次数','已读时间','访问时间','确认时间','完成时间','邮件'],
    ...rows.map(row=>[row.id,row.name,row.group,RA_ROLE[row.role],raRowStatus(item,row),raDate(row.lastLogin),
      raDate(row.shownAt),row.showCount||0,raDate(row.readAt),raDate(row.visitedAt),raDate(row.confirmedAt),
      raDate(row.completedAt),RA_MAIL[row.mailStatus]||row.mailStatus])];
  function cell(value) {
    const text=String(value??'').replace(/[\r\n\t]/g,' ');
    return '"'+(/^\s*[=+\-@＝＋－＠]/.test(text)?"'":'')+text.replaceAll('"','""')+'"';
  }
  return '\uFEFF'+matrix.map(row=>row.map(cell).join(',')).join('\r\n');
}
function raExport(d) {
  requirePermission(raDialogValid(d)&&can('action:export.csv'));
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([raCSV(d.item,d.rows)],{type:'text/csv;charset=utf-8'}));
  link.download='登录提醒进度-'+raBeijing(serverNow().toISOString()).slice(0,10)+'.csv';
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}

function raManage(s,item,action) {
  const config={
    pause:['暂停提醒','暂停期间不再弹出，已有记录保留。'],
    resume:['恢复提醒','仅对仍符合条件且未处理的成员恢复提醒。'],
    nudge:['催办未处理成员','仅提醒仍需办理的成员。每条提醒每天最多催办一次。'],
    withdraw:['撤回提醒','撤回后不再向成员展示。接收记录会保留，无法恢复。'],
    extend:['延长时间','新的截止时间必须晚于原截止时间。']
  }[action];
  const field=action==='extend'?raTime('新的截止时间（北京时间）','expiresAt',new Date(Math.max(Date.parse(item.expiresAt),+serverNow())+86400000).toISOString()):'';
  raModal(s,config[0],`<section class="ra-confirm"><h3>${esc(item.title)}</h3><p>${config[1]}</p>${field}</section>`,'确认'+config[0],async d=>{
    const p={revision:item.revision};
    if(action==='extend'){
      p.expiresAt=raISO(d.form.elements.expiresAt.value);
      requirePermission(Date.parse(p.expiresAt)>Date.parse(item.expiresAt),'新截止时间必须晚于原截止时间。');
    }
    const result=await raPost('/'+encodeURIComponent(item.id)+'/'+action,p);
    await raDone(d,action==='nudge'?'已安排催办 '+result.nudged+' 人':{pause:'已暂停',resume:'已恢复',withdraw:'已撤回',extend:'已延长提醒时间'}[action]);
  });
}
async function raAction(button) {
  const form=button.closest('form');
  const d=RA_DIALOGS.get(form);
  const s=RA_PAGES.get(d?document.querySelector('.ra-page'):button.closest('.ra-page'));
  if(d?(!raDialogValid(d)||d.busy):!raValid(s))return;
  const {ra:act,key}=button.dataset;
  if(act==='tab'||act==='refresh'){
    if(s.root.querySelector('[data-saving]')||!s.data&&act==='tab')return;
    if(s.changed&&!confirm('自动提醒规则尚未保存，确定放弃修改？'))return;
    s.changed=false;
    if(act==='refresh')return raReload(s);
    s.tab=key;s.filter='';s.query='';raList(s);return;
  }
  if(act==='export')return raExport(d);
  if(act==='estimate')return raBusy(d,()=>raCheck(d,raPayload(form,d.files)));
  if(act==='test')return raBusy(d,()=>raTest(d));
  if(act==='draft')return raBusy(d,()=>raSave(d,true));
  if(act==='clear'||act==='formal')return raPick(d,act);
  if(act==='variable')return raVariable(d,key);
  if(act==='remove-file'){
    d.files.splice(Number(key),1);
    form.querySelector('.ra-files').innerHTML=raAttachments(d.files,true);
    raSync(d);return;
  }
  if(!raValid(s)||!s.data)return;
  if(act==='new')return raEditor(s);
  if(act==='stats'||act==='rule-stats'){
    if(button.disabled)return;
    button.disabled=true;
    try{
      const result=await API.request(RA_PATH+'/'+encodeURIComponent(key)+'/stats');
      if(!raValid(s)||!button.isConnected)return;
      const box=raModal(s,'接收进度',raStatsHTML(result.item,result.rows,act==='rule-stats'));
      if(box)Object.assign(box,{item:result.item,rows:result.rows});
    }finally{button.disabled=false;}
    return;
  }
  const item=d?.item||s.data.items.find(r=>String(r.id)===key);
  requirePermission(item,'提醒状态已变化，请刷新后重试。');
  if(act==='edit'||act==='copy')return raEditor(s,item,act==='copy');
  if(act==='detail')return raDetail(s,item);
  if(['pause','resume','extend','nudge','withdraw'].includes(act)){
    if(d)d.form.closest('dialog').close();
    raManage(s,item,act);
  }
}
document.addEventListener('click',e=>{
  const button=e.target.closest?.('button[data-ra]');
  if(!button)return;
  const owner=sessionGeneration;
  raAction(button).catch(error=>{
    if(owner!==sessionGeneration)return;
    const d=RA_DIALOGS.get(button.closest('form'));
    if(raDialogValid(d))raError(d,error.message);
    else toast(error.message,true);
  });
});
document.addEventListener('input',e=>{
  if(e.target.matches?.('[data-receipt-search],[data-receipt-status]')){
    raFilterStats(RA_DIALOGS.get(e.target.form));return;
  }
  if(!e.target.matches?.('[data-ra-search]'))return;
  const s=RA_PAGES.get(e.target.closest('.ra-page'));
  if(raValid(s)){s.query=e.target.value;raRows(s);}
});
document.addEventListener('change',e=>{
  if(e.target.matches?.('.ra-editor input[type=file]')){
    const d=RA_DIALOGS.get(e.target.form);
    raBusy(d,()=>raUpload(d,e.target));return;
  }
  const s=RA_PAGES.get(e.target.closest?.('.ra-page'));
  if(!raValid(s))return;
  if(e.target.matches('[data-ra-filter]')){s.filter=e.target.value;raRows(s);}
  const rule=e.target.closest('[data-rule]');
  if(rule){raRuleSync(rule);s.changed=true;}
});
document.addEventListener('submit',e=>{
  if(!e.target.matches?.('.ra-rules'))return;
  e.preventDefault();raSaveRules(RA_PAGES.get(e.target.closest('.ra-page')),e.target);
});
