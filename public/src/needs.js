'use strict';

const NEEDS = {scope:'pending', q:'', kind:'', status:'', sort:'recent', items:[], offset:null, loaded:false, pending:false, error:'', token:0};
const NEED_DIGEST = {data:null, pending:false, error:''};

function needsReset(){
  Object.assign(NEEDS,{scope:'pending',q:'',kind:'',status:'',sort:'recent',items:[],offset:null,loaded:false,pending:false,error:'',token:NEEDS.token+1});
  Object.assign(NEED_DIGEST,{data:null,pending:false,error:''});
}

function needTabs(active){
  const tab=(label,section)=>`<button type="button" class="btn ${active===section?'f-selected':''}" data-action="forum-need-section" data-id="${section}" ${active===section?'aria-current="page"':''}>${label}${messageBadge('tab',section==='needs'?'forum.needs':'forum.activity')}</button>`;
  return `<nav class="need-tabs" aria-label="社区栏目">${tab('社区动态','feed')}${tab('需求板','needs')}</nav>`;
}

async function needsLoad(more=false){
  if(more && NEEDS.pending)return;
  if(!more){NEEDS.items=[];NEEDS.offset=null;}
  const token=++NEEDS.token;
  NEEDS.pending=true;NEEDS.error='';
  const moreButton=more && document.querySelector('#need-results [data-action="forum-need-more"]');
  if(moreButton){moreButton.disabled=true;moreButton.textContent='正在加载…';}
  else forumRender();
  let added=[];
  try{
    const params=new URLSearchParams({scope:NEEDS.scope,q:NEEDS.q,kind:NEEDS.kind,status:NEEDS.status,sort:NEEDS.sort,offset:more?NEEDS.offset:0});
    const data=CONFIG.mode==='mock'?{items:[],nextOffset:null}:await forumRequest('needs?'+params);
    if(token!==NEEDS.token)return;
    const known=new Set(NEEDS.items.map(row=>row.id));
    added=data.items.filter(row=>!known.has(row.id));
    NEEDS.items.push(...added);NEEDS.offset=data.nextOffset;
  }catch(error){if(token===NEEDS.token)NEEDS.error=error.message;}
  finally{
    if(token===NEEDS.token){
      NEEDS.pending=false;NEEDS.loaded=true;
      const results=document.getElementById('need-results');
      const list=results?.querySelector('.need-card-list');
      if(list && moreButton?.isConnected && !NEEDS.error){
        list.insertAdjacentHTML('beforeend',added.map(needListCard).join(''));
        if(NEEDS.offset===null)moreButton.remove();
        else {moreButton.disabled=false;moreButton.textContent='加载更多';}
      }else if(results)results.innerHTML=needResults();
    }
  }
}

function needBadge(need){return `<span class="need-status need-status-${esc(need.status||'open')}">${esc(need.statusLabel)}</span>`;}

function needCard(row, {authorLine, menu='', flags='', actions='', extras='', saved=''}={}) {
  const need=row.need||row;
  const author=authorLine||`<span class="need-byline">${esc(row.author.name)} · ${fmt(need.activity,true)}</span>`;
  const help=need.status!=='resolved' && !row.commentsClosed && !row.mine && row.author?.id!==me()?.id && (FORUM.config?.canWrite||FORUM.config?.canSubmitNeed);
  return `<article class="panel f-post community-card need-card" data-post="${esc(row.id)}">
    <header>${author}<div class="f-badges">${flags}<span>${esc(need.kindLabel)}</span>${needBadge(need)}</div>${menu}</header>
    <h2><button type="button" data-action="forum-open" data-id="${esc(row.id)}">${esc(row.title)}</button>${messageTargetBadge('forum',row.id)}</h2>
    <p class="f-excerpt">${esc(need.expected||row.excerpt)}</p>
    <div class="need-card-meta">${need.assignee?'跟进人 '+esc(need.assignee.name):''}${need.due?`<span>期望 ${esc(need.due)}</span>`:''}${typeof need.concerns==='number'?`<span>${need.concerns} 人也遇到</span>`:''}</div>
    ${extras}<footer>${actions||forumButton('评论 '+row.comments,'open',row.id)}${help?forumButton('我能帮忙','need-help',row.id,'need-help'):''}</footer>${saved}</article>`;
}

function needsPage(){
  if(!NEEDS.loaded&&!NEEDS.pending)setTimeout(()=>{if(routeParam==='needs'&&!NEEDS.loaded&&!NEEDS.pending)needsLoad();},0);
  const scopes=[['pending','待解决'],['all','全部'],['mine','我的需求']];
  const sorts=[['recent','最新更新'],['concerns','最多人遇到']];
  const kinds=FORUM.config.needKinds||[], states=FORUM.config.needStates||[];
  const form=`<form id="forum-need-filter" class="community-search need-search">
      <div class="community-search-input">${icon('search')}<input type="search" name="q" aria-label="搜索需求" maxlength="100" value="${esc(NEEDS.q)}" placeholder="搜索需求或希望获得的帮助"><button class="text-btn" type="submit">搜索</button></div>
      <details class="f-filter"><summary>${icon('filter')} 筛选</summary><div class="f-filter-body">
        <label>类别<select name="kind">${options(kinds,NEEDS.kind,'全部类别')}</select></label>
        <label>状态<select name="status">${options(states,NEEDS.status,'全部状态')}</select></label>
        <label>排序<select name="sort">${options(sorts,NEEDS.sort)}</select></label>
        <button class="btn primary" type="submit">应用筛选</button></div></details></form>`;
  return `<div class="forum-page community-feed journal-feed" data-forum-key="needs">${forumHeader()}
    <main class="need-board">${communityTools('needs',form)}
    <div class="need-scopes" aria-label="需求范围">${scopes.map(([key,label])=>forumButton(label,'need-scope',key,NEEDS.scope===key?'f-selected':'')).join('')}</div>
    <div id="need-results">${needResults()}</div></main></div>`;
}

function needListCard(row){return needCard(row,{flags:row.visibleToAssess?'<span class="f-audience-badge">含考核人员</span>':''});}
function needResults(){
  const kinds=FORUM.config.needKinds||[], states=FORUM.config.needStates||[];
  const sorts=[['recent','最新更新'],['concerns','最多人遇到']];
  const chip=(key,label)=>forumButton(esc(label)+' ×','need-clear-filter',key,'need-chip');
  const labelFor=(list,key)=>list.find(([id])=>id===key)?.[1]||key;
  const chips=[NEEDS.q&&chip('q',NEEDS.q),NEEDS.kind&&chip('kind',labelFor(kinds,NEEDS.kind)),NEEDS.status&&chip('status',labelFor(states,NEEDS.status)),NEEDS.sort!=='recent'&&chip('sort',labelFor(sorts,NEEDS.sort))].filter(Boolean).join('');
  const empty=chips?'没有符合筛选条件的需求':NEEDS.scope==='pending'?'当前没有待解决的需求':NEEDS.scope==='mine'?'你还没有发布过需求':'需求板还没有内容';
  return `${chips?`<div class="need-chips" aria-label="移除筛选条件">${chips}</div>`:''}
    <div class="need-card-list">${NEEDS.items.map(needListCard).join('')}</div>
    ${NEEDS.error?`<div class="notice" role="alert">${esc(NEEDS.error)} ${forumButton('重试','need-refresh')}</div>`:
      NEEDS.pending||!NEEDS.loaded?'<p class="f-state" role="status">正在加载需求…</p>':
      !NEEDS.items.length?`<section class="panel f-state"><h2>${empty}</h2>${chips?forumButton('清除筛选','need-clear-filter','all'):FORUM.config.canSubmitNeed?forumButton(NEEDS.scope==='all'?'发第一条需求':'发需求','need-new','','primary'):''}</section>`:''}
    ${NEEDS.offset!==null&&!NEEDS.pending?forumButton('加载更多','need-more','','f-load-more'):''}`;
}

function needEditorPage(editor, attachmentInput){
  const need=editor.need;
  const kinds=(FORUM.config.needKinds||[]).map(([key,label])=>`<label><input type="radio" name="needKind" value="${esc(key)}" ${key===need.kind?'checked':''}><span>${esc(label)}</span></label>`).join('');
  return `<div class="forum-page f-editor need-compose" data-forum-key="editor:${esc(editor.id||'need-new')}">
    <header class="community-write-heading page-heading">${forumButton('返回','back')}<h1>${editor.id?'编辑需求':'发需求'}</h1></header>
    <form id="forum-editor-form">
      <label>遇到了什么问题？<input id="forum-title" name="title" required maxlength="120" placeholder="例如，STM32F407 读不到传感器数据" value="${esc(editor.title)}"></label>
      <div id="need-similar" aria-live="polite" hidden></div>
      <label>希望得到什么帮助？<textarea id="forum-need-expected" required maxlength="500" rows="3" placeholder="例如，想找一份可运行的 SPI 示例，最好附接线说明。">${esc(need.expected)}</textarea></label>
      <fieldset class="need-kinds"><legend>需求类别</legend>${kinds}</fieldset>
      ${attachmentInput}<div id="forum-upload-list">${editor.media.map(m=>forumMedia(m,true)).join('')}</div>
      <details class="need-extra" ${editor.body||need.due||editor.tags.length?'open':''}><summary>补充背景、日期和话题</summary><div>
        <label>问题背景及已尝试的方法（Markdown）<textarea id="forum-body" name="body" rows="6" maxlength="30000" placeholder="可以粘贴代码或 Mermaid 流程图">${esc(editor.body)}</textarea></label>
        <details><summary>预览正文</summary><div id="forum-preview" class="f-markdown"></div></details>
        <label>期望解决日期<input type="date" id="forum-need-due" value="${esc(need.due||'')}"></label>
        <label>话题<input id="forum-tags" maxlength="250" value="${esc(editor.tags.join(','))}" placeholder="多个话题用逗号分隔"></label></div></details>
      <div class="need-publish-options">${forumAudienceField('forum-audience',editor.visibleToAssess===true)}
        <label class="need-check"><input id="forum-need-include" aria-describedby="need-consent" type="checkbox" ${need.includeInDigest?'checked':''}>允许纳入同一可见范围的 AI 简报</label></div>
      <p class="need-consent" id="need-consent">勾选后，DeepSeek 可根据标题、正文节选、求助内容、进度与采纳的回复节选生成摘要，按原可见范围发布。请勿填写敏感信息。取消勾选仍可发布需求。</p>
      <div id="forum-editor-error" role="alert"></div>
      <footer class="need-submit-bar"><small id="community-draft-status" role="status">${communityDraftLabel()}</small><button class="btn primary" type="submit">${icon('send')} ${editor.id?'保存修改':'发布需求'}</button></footer>
    </form></div>`;
}

let similarTimer;
function suggestNeeds(input) {
  clearTimeout(similarTimer);
  const box=document.getElementById('need-similar'), editor=FORUM.editor;
  if(!box||!editor?.need)return;
  const q=input.value.trim();
  box.hidden=true;box.replaceChildren();
  if(q.length<2||CONFIG.mode==='mock')return;
  similarTimer=setTimeout(async()=>{
    try {
      const data=await forumRequest('needs/similar?'+new URLSearchParams({q,exclude:editor.id}));
      if(!box.isConnected||input.value.trim()!==q||FORUM.editor!==editor||!data.items.length)return;
      box.innerHTML='<strong>可能相关的需求</strong>'+data.items.map(row=>`<a href="#forum/${encodeURIComponent(row.id)}" target="_blank" rel="noopener">${esc(row.title)} ${needBadge(row)}</a>`).join('');
      box.hidden=false;
    } catch { /* Suggestions are optional while writing. */ }
  },450);
}

function invalidateNeedLists(){
  NEEDS.token++;NEEDS.pending=false;NEEDS.loaded=false;FORUM.loaded=false;
  COMMUNITY.railRequest=null;
}

document.addEventListener('input',event=>{if(event.target.id==='forum-title'&&FORUM.editor?.need)suggestNeeds(event.target);});
document.addEventListener('change',event=>{
  if(event.target.name==='needKind'&&FORUM.editor?.need){FORUM.editor.need.kind=event.target.value;forumSaveDraft();}
});

function needDetails(post){
  const need=post.need;
  if(!need)return '';
  return `<section class="need-detail" aria-label="需求进度"><div class="need-card-meta"><strong>${esc(need.kindLabel)}</strong>${needBadge(need)}
    ${need.due?`<span>期望 ${esc(need.due)}</span>`:''}<span>${need.assignee?'跟进 '+esc(need.assignee.name):'未认领'}</span></div>
    <p><strong>希望得到的帮助</strong><br>${esc(need.expected)}</p>
    ${need.acceptedAnswer?`<section class="need-answer"><h3>${icon('check')} 已采纳回复 <small>${esc(need.acceptedAnswer.author.name)}</small></h3><div class="f-markdown">${need.acceptedAnswer.html}</div><div class="f-media">${need.acceptedAnswer.media.map(m=>forumMedia(m)).join('')}</div></section>`:''}
    ${need.duplicate?`<p>已关联同类需求 ${forumButton(esc(need.duplicate.title),'open',need.duplicate.id)}</p>`:''}
    <div class="need-tools">${post.mine?forumButton('查看我的需求','need-mine'):''}${need.canAffect?`<button type="button" class="btn ${need.affected?'f-selected':''}" data-action="forum-need-affect" aria-pressed="${need.affected}">${icon('users')} 我也遇到 · ${need.concerns}</button>`:`<span>${need.concerns} 人也遇到</span>`}
      ${need.canResolve?(need.status==='resolved'?forumButton('重新打开','need-reopen'):forumButton('标为已解决','need-resolve')):''}
      ${need.accepted?forumButton('查看已采纳回复','discussion-context',post.id+':'+need.accepted):''}
      ${post.canManage?forumButton('安排跟进','need-assign')+forumButton('关联同类需求','need-duplicate'):''}
    </div></section>`;
}

async function changeNeed(action, fields={}){
  const id=FORUM.detail?.id;
  if(!id)return;
  const token=FORUM.request;
  const data=await forumRequest('needs/'+id+'/update',{action,...fields});
  invalidateNeedLists();
  if(FORUM.request===token&&FORUM.detail?.id===id){FORUM.detail=data;forumRender();}
}

function digestTime(value){
  if(!value)return '';
  return new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));
}

async function needDigestLoad(){
  if(NEED_DIGEST.pending)return;
  const session=sessionGeneration;
  NEED_DIGEST.pending=true;NEED_DIGEST.error='';forumRender();
  try{const data=await forumRequest('need-digests');if(session===sessionGeneration)NEED_DIGEST.data=data;}
  catch(error){if(session===sessionGeneration)NEED_DIGEST.error=error.message;}
  finally{if(session===sessionGeneration){NEED_DIGEST.pending=false;forumRender();}}
}

function canConfigureDeepSeek(){
  const u=me();
  return !!(u && Array.isArray(u.roles) && u.roles.includes('superadmin'));
}

function digestReadiness(ready){
  return ready?'已接入管理员配置的 DeepSeek 服务，全员与定时任务均可正常使用。':
    '尚未配置 DeepSeek 密钥。可以保存排期，生成预览和自动发布需要密钥。'+(canConfigureDeepSeek()?'请点击上方「DeepSeek 配置」填入密钥。':'请联系系统管理员配置。');
}
function needDigestPage(){
  const data=NEED_DIGEST.data;
  if(!data&&!NEED_DIGEST.pending&&!NEED_DIGEST.error)setTimeout(()=>{if(routeParam==='need-digests'&&!NEED_DIGEST.data)needDigestLoad();},0);
  const tool=forumButton('返回社区管理','moderation')+deepSeekConfigButton();
  const rows=data?.runs.map(run=>`<article class="need-run"><div><strong>${digestTime(run.end)} · ${run.assess?'含考核同学':'正式成员'}</strong>
    <span>${esc(run.label)}${run.attempts?' · 执行 '+run.attempts+' 次':''}</span>
    ${run.error?`<small class="muted">${esc(run.error)}${run.retryAt?' · 下次重试 '+digestTime(run.retryAt):''}</small>`:''}</div>
    <div class="need-tools">${run.postId?forumButton('查看简报','open',run.postId):''}${run.state==='failed'&&data.enabled?forumButton('安排重试','need-digest-retry',run.id):''}</div></article>`).join('');
  return `<div class="forum-page" data-forum-key="need-digests"><div class="page-heading community-heading"><div><h1>AI 需求简报</h1><p>按北京时间定时整理需求，并发布到社区。</p></div><div class="controls-wrap">${tool}</div></div>
    <main class="need-board">${NEED_DIGEST.error?`<p class="notice" role="alert">${esc(NEED_DIGEST.error)} ${forumButton('重试','need-digest-reload')}</p>`:!data?'<p class="f-state" role="status">正在读取简报设置…</p>':`
    <section class="panel need-settings"><h2>自动发布设置</h2><p>${data.nextRun?'下次发布时间 '+digestTime(data.nextRun)+'（北京时间）':'自动发布已暂停'}</p>
    <div id="need-digest-llm-status" class="notice" role="status">${digestReadiness(data.llmReady)}</div>
    <form id="forum-need-digest-form"><div class="need-settings-grid">
      <label class="need-check"><input name="enabled" type="checkbox" ${data.enabled?'checked':''}>启用自动发布</label>
      <label>发布时间<input name="time" type="time" value="${esc(data.time)}" required></label>
      <label class="need-check"><input name="assessEdition" type="checkbox" ${data.assessEdition?'checked':''}>同时发布考核版</label></div>
      <fieldset><legend>每周发布日</legend><div class="need-settings-week">${['周一','周二','周三','周四','周五','周六','周日'].map((d,i)=>`<label class="need-check"><input name="weekdays" value="${i}" type="checkbox" ${data.weekdays.includes(i)?'checked':''}>${d}</label>`).join('')}</div></fieldset>
      <div class="need-tools"><button type="submit" class="btn primary">${icon('save')} 保存设置</button>${[["formal","预览正式版"],["assess","预览考核版"]].map(([id,label])=>btn(label,"forum-need-digest-preview","",`data-id="${id}" aria-describedby="need-digest-llm-status" ${data.llmReady?"":"disabled"}`)).join("")}</div>
      <div id="forum-need-digest-error" role="alert"></div></form></section>
    <section class="panel need-settings"><div class="row between"><h2>发布记录</h2>${forumButton('刷新记录','need-digest-reload')}</div>${rows||'<p class="muted">暂无运行记录。</p>'}</section>`}</main></div>`;
}

function deepSeekConfigButton(){
  return canConfigureDeepSeek()?btn(`${icon('tool')} DeepSeek 配置`,'forum-llm-config'):'';
}

function providerRequest(data){
  return API.request('/agent/provider',data===undefined?{}:{method:'POST',body:JSON.stringify(data),timeout:25000});
}

function providerPayload(values, action){
  return {action,revision:Number(values.get('revision')),baseUrl:values.get('baseUrl'),
    model:values.get('model'),apiKey:values.get('apiKey')};
}

function providerSaved(data, message){
  const dialog=document.querySelector('#modal');
  const secret=dialog?.querySelector('#deepseek-key');
  if(secret){secret.value='';dialog.close();}
  if(NEED_DIGEST.data)NEED_DIGEST.data.llmReady=data.keySet;
  const notice=document.querySelector('#need-digest-llm-status');
  if(notice){
    notice.textContent=digestReadiness(data.keySet);
    for(const btn of document.querySelectorAll('[data-action=forum-need-digest-preview]'))btn.disabled=!data.keySet;
  }
  toast(message);
}

async function deepSeekConfig(){
  requirePermission(canConfigureDeepSeek(),'仅系统管理员可配置 DeepSeek 大模型');
  const config=await providerRequest();
  const label=config.keyNeedsReplacement?'密钥无法读取，请输入新密钥。':config.keySet
    ?`密钥已配置，来源为${config.keySource==='web'?'管理员后台设置':'服务器环境变量'}。`:'当前尚未配置 API 密钥。';
  const bases=config.allowedBaseUrls.map(url=>[url,url]);
  const models=(config.recommendedModels||['deepseek-chat','deepseek-reasoner']).map(m=>`<option value="${esc(m)}">`).join('');
  modal('DeepSeek 配置（仅管理员）',`<p class="muted">仅系统管理员可配置；保存后，系统内所有成员使用智能体助手、行业前沿 AI 速读及社区需求简报时，均统一调用此处配置的 DeepSeek 额度（API 密钥仅加密保存在服务端，不对任何成员暴露）。</p>
    <div class="field"><label for="deepseek-base">API 地址</label><select id="deepseek-base" name="baseUrl">${options(bases,config.baseUrl)}</select></div>
    <div class="field"><label for="deepseek-model">模型名称</label><input id="deepseek-model" name="model" list="deepseek-models" value="${esc(config.model)}" maxlength="128" required><datalist id="deepseek-models">${models}</datalist><small class="muted">推荐：deepseek-chat（V3 通用对话/速读）或 deepseek-reasoner（R1 深度推理）</small></div>
    <div class="field"><label for="deepseek-key">API 密钥</label><input id="deepseek-key" name="apiKey" type="password" autocomplete="new-password" maxlength="128" placeholder="${config.keySet?'留空保留当前密钥（切换 API 地址需重填）':'输入你的 sk-... DeepSeek API Key'}" aria-describedby="deepseek-key-status">
    <small id="deepseek-key-status" class="muted">${label}</small></div>
    <input type="hidden" name="revision" value="${config.revision}"><div id="deepseek-test-status" role="status"></div>`,
    '保存配置',async values=>{const data=await providerRequest(providerPayload(values,'save'));providerSaved(data,'DeepSeek 配置已保存，已对全系统成员生效');},
    btn('测试连接','forum-llm-test')+(config.hasOverride?btn('恢复服务器配置','forum-llm-restore') : ''));
  const input=document.querySelector('#deepseek-key');
  if(input)input.closest('dialog').addEventListener('close',()=>{input.value='';},{once:true});
}

Object.assign(window.FORUM_ACTIONS,{
  'forum-llm-config':deepSeekConfig,
  'forum-llm-test':async (_id,button)=>{
    requirePermission(canConfigureDeepSeek(),'仅系统管理员可测试 DeepSeek 连接');
    const form=button.closest('#modal-form');
    if(!form.reportValidity())return;
    const box=form.querySelector('#deepseek-test-status');
    const submit=form.querySelector('button[type="submit"]');
    button.disabled=submit.disabled=true;box.textContent='正在测试连接…';
    try{await providerRequest(providerPayload(new FormData(form),'test'));box.textContent='连接成功。当前输入的设置可以保存。';}
    catch(error){box.textContent=error.message;}
    finally{button.disabled=submit.disabled=false;}
  },
  'forum-llm-restore':async (_id,button)=>{
    requirePermission(canConfigureDeepSeek(),'仅系统管理员可恢复 DeepSeek 配置');
    if(!confirm('恢复后将使用服务器环境中的 DeepSeek 配置。确定恢复？'))return;
    const form=button.closest('#modal-form');
    button.disabled=true;
    try{const data=await providerRequest({action:'restore',revision:Number(new FormData(form).get('revision'))});providerSaved(data,'已恢复服务器配置');}
    finally{button.disabled=false;}
  },
  'forum-need-section':section=>{
    if(section==='feed'&&FORUM.feed==='bookmarks'){FORUM.feed='latest';FORUM.loaded=false;}
    go(section==='feed'?'forum':'forum/'+section);
  },
  'forum-need-scope':scope=>{NEEDS.scope=scope;NEEDS.status='';return needsLoad();},
  'forum-need-mine':()=>{Object.assign(NEEDS,{scope:'mine',q:'',kind:'',status:'',sort:'recent',loaded:false});go('forum/needs');},
  'forum-need-clear-filter':key=>{
    if(key==='all')Object.assign(NEEDS,{q:'',kind:'',status:'',sort:'recent'});
    else if(['q','kind','status','sort'].includes(key))NEEDS[key]=key==='sort'?'recent':'';
    return needsLoad();
  },
  'forum-need-refresh':()=>needsLoad(),
  'forum-need-more':()=>needsLoad(true),
  'forum-need-new':()=>forumNew(true),
  'forum-need-affect':()=>changeNeed('affect',{enabled:!FORUM.detail.need.affected}),
  'forum-need-resolve':()=>changeNeed('resolve'),
  'forum-need-reopen':()=>changeNeed('reopen'),
  'forum-need-accept':id=>changeNeed('resolve',{commentId:id}),
  'forum-need-assign':()=>{
    const post=FORUM.detail;
    const people=(db.members||[]).filter(m=>m.active&&(post.visibleToAssess||m.role!=='assess'||m.id===post.author.id));
    modal('安排跟进',`<label>跟进人<select name="memberId">${options(people.map(m=>[m.id,m.name]),post.need.assignee?.id||'','暂不分派')}</select></label>`,
      '保存',async form=>{await changeNeed('assign',{memberId:form.get('memberId')});document.querySelector('#modal').close();});
  },
  'forum-need-duplicate':()=>modal('关联同类需求',`<label>原需求链接或编号<input name="target" maxlength="350" placeholder="留空可解除关联" value="${esc(FORUM.detail.need.duplicate?.id||'')}"></label>`,
    '保存',async form=>{const target=form.get('target').trim();const id=target.match(/F-[a-f0-9]{20}$/)?.[0];
      requirePermission(!target||id,'请输入有效的需求链接或编号');await changeNeed('duplicate',{targetId:id||''});document.querySelector('#modal').close();}),
  'forum-need-help':async id=>{
    const generation=sessionGeneration;
    if(!await forumOpen(id) || generation!==sessionGeneration || FORUM.detail?.id!==id || view!=='forum' || routeParam!==id)return;
    forumFocusDiscussion(true);
  },
  'forum-need-digest-settings':()=>{NEED_DIGEST.data=null;NEED_DIGEST.error='';go('forum/need-digests');},
  'forum-need-digest-reload':()=>needDigestLoad(),
  'forum-need-digest-retry':async id=>{NEED_DIGEST.data=await forumRequest('need-digests',{action:'retry',id:Number(id)});forumRender();toast('已安排重试');},
  'forum-need-digest-preview':async (id,button)=>{
    const session=sessionGeneration;button.disabled=true;
    try{
      const data=await forumRequest('need-digests',{action:'preview',assess:id==='assess'},{timeout:70000});
      if(view!=='forum'||routeParam!=='need-digests'||session!==sessionGeneration)return;
      if(data.error)throw new Error(data.error);
      modal(esc(data.title||'简报预览'),data.html?`<div class="f-markdown">${data.html}</div>`:'<p>这期暂无可汇总的需求。</p>');
    }finally{button.disabled=!NEED_DIGEST.data?.llmReady;}
  },
});

document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!['forum-need-filter','forum-need-digest-form'].includes(form.id))return;
  event.preventDefault();
  const values=new FormData(form);
  if(form.id==='forum-need-filter'){
    for(const key of ['q','kind','status','sort'])NEEDS[key]=String(values.get(key)||'');
    if(NEEDS.scope==='pending'&&NEEDS.status==='resolved')NEEDS.scope='all';
    await needsLoad();return;
  }
  const button=form.querySelector('button[type="submit"]');button.disabled=true;
  const session=sessionGeneration;
  try{
    const data=await forumRequest('need-digests',{time:values.get('time'),weekdays:values.getAll('weekdays').map(Number),
      enabled:values.has('enabled'),assessEdition:values.has('assessEdition')});
    if(session!==sessionGeneration)return;
    NEED_DIGEST.data=data;forumRender();toast('简报设置已保存');
  }catch(error){form.querySelector('[role="alert"]').textContent=error.message;}
  finally{button.disabled=false;}
});
