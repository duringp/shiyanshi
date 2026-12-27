'use strict';
const BOOKMARKS={folders:null,pending:false,error:'',folder:'all',status:'all',sort:'saved',q:'',draftQ:null,total:0,version:0,task:null,busy:new Set()};
function bookmarksReset(){Object.assign(BOOKMARKS,{folders:null,pending:false,error:'',folder:'all',status:'all',sort:'saved',q:'',draftQ:null,total:0,version:0,task:null,busy:new Set()});}
function bookmarksInvalidate(){BOOKMARKS.folders=null;BOOKMARKS.error='';BOOKMARKS.version++;}
function bookmarksEnsure(){
  if(BOOKMARKS.folders)return Promise.resolve();
  if(BOOKMARKS.pending)return BOOKMARKS.task;
  const generation=sessionGeneration,version=BOOKMARKS.version;BOOKMARKS.pending=true;BOOKMARKS.error='';
  BOOKMARKS.task=(async()=>{
    try{const data=await forumRequest('bookmarks/folders');if(generation===sessionGeneration&&version===BOOKMARKS.version)BOOKMARKS.folders=data;}
    catch(error){if(generation===sessionGeneration&&version===BOOKMARKS.version)BOOKMARKS.error=error.message;}
    finally{if(generation===sessionGeneration){BOOKMARKS.pending=false;BOOKMARKS.task=null;forumRender();}}
  })();
  return BOOKMARKS.task;
}
function bookmarksEnter(){
  bookmarksInvalidate();
  Object.assign(BOOKMARKS,{folder:'all',status:'all',sort:'saved',q:'',draftQ:null,folders:null,error:''});
  Object.assign(FORUM,{feed:'bookmarks',q:'',category:'',tag:'',type:'',author:'',profile:null,scope:'posts',from:'',to:''});
  COMMUNITY.searchDraft=null;clearTimeout(FORUM.timer);FORUM.mode='feed';routeParam='saved';history.replaceState(null,'','#forum/saved');return forumLoad();
}
function bookmarksToolbar(){
  if(!BOOKMARKS.folders&&!BOOKMARKS.pending&&!BOOKMARKS.error)bookmarksEnsure();
  const folders=BOOKMARKS.folders?.items||[],data=BOOKMARKS.folders;
  const active=!!BOOKMARKS.q||BOOKMARKS.folder!=='all'||BOOKMARKS.status!=='all'||BOOKMARKS.sort!=='saved';
  const folder=folders.find(f=>f.id===BOOKMARKS.folder);
  return `<section class="bookmarks-toolbar"><div class="bookmarks-title"><div><h2>${icon('bookmark')} 我的收藏${data?' · '+esc(data.total):''}</h2><p>${esc(folder?.name||'全部收藏夹')} · 备注仅自己可见</p></div><div>${btn('返回社区','forum-feed','',`data-id="latest"`)}${btn('新建收藏夹','bookmark-folder-new')}${btn('管理收藏夹','bookmark-folders')}</div></div>${BOOKMARKS.error?`<p class="notice" role="alert">${esc(BOOKMARKS.error)}${btn('重试','bookmark-retry')}</p>`:''}<form id="bookmark-search" class="bookmarks-search"><input name="q" type="search" maxlength="100" placeholder="搜索收藏的帖子、作者或个人备注" aria-label="搜索我的收藏" value="${esc(BOOKMARKS.draftQ??BOOKMARKS.q)}"><button class="btn" type="submit">${icon('search')} 搜索</button></form><details class="bookmark-refine" ${active||!window.matchMedia('(max-width:760px)').matches?'open':''}><summary>收藏夹、状态与排序</summary><div class="bookmarks-filters"><label>收藏夹<select id="bookmark-folder" aria-label="收藏夹">${options([['all','全部收藏夹'],...folders.map(f=>[f.id,f.name+'（'+f.count+'）'])],BOOKMARKS.folder)}</select></label><label>状态<select id="bookmark-status" aria-label="收藏状态">${options([['all','全部状态'],['available','可访问'],['unavailable','已失效']],BOOKMARKS.status)}</select></label><label>排序<select id="bookmark-sort" aria-label="收藏排序">${options([['saved','最近收藏'],['published','最近发布']],BOOKMARKS.sort)}</select></label></div></details><div class="bookmarks-summary"><span>${data?(active?'符合条件 '+BOOKMARKS.total+' 条':'按收藏时间排序'):'正在读取收藏夹…'}</span><div>${active?btn('清除收藏筛选','bookmark-clear'):''}${data?.unavailable?btn('清理失效收藏（'+data.unavailable+'）','bookmark-cleanup'):''}</div></div></section>`;
}
function bookmarkSummary(p){
  if(!p.bookmarked)return '';
  const b=p.bookmark;
  return `<div class="bookmark-summary"><div><small>${b?'收藏于 '+esc(fmt(b.savedAt,true))+' · '+esc(b.folderName):'已加入我的收藏'}</small>${b?.note?`<p>${esc(b.note)}</p>`:''}</div>${btn('整理收藏','bookmark-edit','',`data-id="${esc(p.id)}"`)}</div>`;
}
function bookmarkUnavailableCard(p){return `<article class="panel f-post bookmark-unavailable" data-post="${esc(p.id)}"><h2>${icon('bookmark')} 原帖暂不可访问</h2><p>原帖可能已删除、隐藏或不再对你开放。收藏时间和个人备注仍保留。</p>${bookmarkSummary(p)}<footer>${forumButton('移除收藏','bookmark',p.id)}</footer></article>`;}
async function bookmarkToggle(id){
  if(BOOKMARKS.busy.has(id))return;
  const p=forumFindPost(id);requirePermission(p,'帖子不存在');const enabled=!p.bookmarked,generation=sessionGeneration;
  BOOKMARKS.busy.add(id);
  try{
    const data=await forumRequest('posts/'+id+'/reaction/bookmark',{enabled});
    if(generation!==sessionGeneration)return;
    for(const item of FORUM.items)if(item.id===id)Object.assign(item,data);
    if(FORUM.detail?.id===id)Object.assign(FORUM.detail,{...data,need:FORUM.detail.need||data.need});
    if(FORUM.feed==='bookmarks'&&!enabled){FORUM.items=FORUM.items.filter(item=>item.id!==id);BOOKMARKS.total=Math.max(0,BOOKMARKS.total-1);}
    bookmarksInvalidate();
    if(data.unavailable&&FORUM.mode==='detail'){FORUM.detail=null;FORUM.comments=[];FORUM.error='原帖暂不可访问，已移除你的收藏';}
    forumRender();toast(enabled?'已加入默认收藏夹，可点“整理收藏”添加备注':'已取消收藏');
    if(FORUM.feed==='bookmarks'&&FORUM.mode==='feed'&&!FORUM.items.length&&FORUM.cursor)await forumLoad(true);
  }finally{if(generation===sessionGeneration)BOOKMARKS.busy.delete(id);}
}
async function bookmarkOrganize(id){
  await bookmarksEnsure();if(!BOOKMARKS.folders&&!BOOKMARKS.error)await bookmarksEnsure();requirePermission(BOOKMARKS.folders,'收藏夹读取失败，请重试');
  const p=forumFindPost(id);requirePermission(p?.bookmarked,'这条收藏已被移除');const b=p.bookmark||{};
  modal('整理收藏',`<p class="privacy-note">收藏夹和备注仅自己可见，不会通知作者。</p>${selectField('收藏夹','folderId',BOOKMARKS.folders.items.map(f=>[f.id,f.name]),b.folderId||'default')}${area('个人备注（选填）','note',b.note||'','maxlength="500" placeholder="例如：下次调试PID时参考第三节"')}`,'保存',async form=>{
    const data=await forumRequest('bookmarks/'+id,{folderId:form.get('folderId'),note:form.get('note')||''});
    for(const item of FORUM.items)if(item.id===id)Object.assign(item,data);
    if(FORUM.detail?.id===id)Object.assign(FORUM.detail,data);
    document.querySelector('#modal').close();bookmarksInvalidate();
    if(FORUM.feed==='bookmarks'&&FORUM.mode==='feed')await forumLoad();else forumRender();
    toast('收藏夹和备注已保存');
  });
}
async function bookmarkFolders(){
  await bookmarksEnsure();if(!BOOKMARKS.folders&&!BOOKMARKS.error)await bookmarksEnsure();requirePermission(BOOKMARKS.folders,'收藏夹读取失败，请重试');
  modal('管理收藏夹',`<p class="privacy-note">删除自建收藏夹会把内容移回默认收藏夹，保留收藏时间和备注。</p>${BOOKMARKS.folders.items.map(f=>`<div class="bookmark-folder-row"><div><strong>${esc(f.name)}</strong><small>${f.count} 条收藏</small></div>${f.id!=='default'?btn('重命名','bookmark-folder-edit','',`data-id="${esc(f.id)}"`)+btn('删除','bookmark-folder-delete','danger',`data-id="${esc(f.id)}"`):'<small>系统默认</small>'}</div>`).join('')}`,'',null,btn('新建收藏夹','bookmark-folder-new'));
}
function bookmarkFolderForm(id=''){
  const folder=BOOKMARKS.folders?.items.find(f=>f.id===id);
  modal(id?'重命名收藏夹':'新建收藏夹',field('收藏夹名称','name',folder?.name||'','text','required maxlength="60" placeholder="例如：电赛资料、待读文章"'),'保存',async form=>{
    const data=await forumRequest(id?'bookmarks/folders/'+id:'bookmarks/folders',{name:form.get('name'),...(id?{action:'rename'}:{})});
    if(id)bookmarkSyncFolder(id,data.name);
    document.querySelector('#modal').close();bookmarksInvalidate();
    if(FORUM.feed==='bookmarks')await forumLoad();else forumRender();toast('收藏夹已保存');
  });
}
function bookmarkSyncFolder(id,name,nextId=id){
  for(const p of [...FORUM.items,FORUM.detail])if(p?.bookmark?.folderId===id)Object.assign(p.bookmark,{folderId:nextId,folderName:name});
}
async function bookmarkFolderDelete(id){
  if(!confirm('删除这个收藏夹？其中的收藏会移回默认收藏夹，备注保持不变。'))return;
  await forumRequest('bookmarks/folders/'+id,{action:'delete'});bookmarkSyncFolder(id,'默认收藏夹','default');document.querySelector('#modal')?.close();if(BOOKMARKS.folder===id)BOOKMARKS.folder='default';bookmarksInvalidate();
  await forumLoad();toast('收藏夹已删除，内容已移回默认收藏夹');
}
Object.assign(window.FORUM_ACTIONS,{
  'forum-bookmark':bookmarkToggle,
  'bookmark-edit':bookmarkOrganize,
  'bookmark-folders':bookmarkFolders,
  'bookmark-folder-new':()=>bookmarkFolderForm(),
  'bookmark-folder-edit':bookmarkFolderForm,
  'bookmark-folder-delete':bookmarkFolderDelete,
  'bookmark-retry':()=>{bookmarksInvalidate();return bookmarksEnsure();},
  'bookmark-clear':()=>{Object.assign(BOOKMARKS,{q:'',draftQ:null,folder:'all',status:'all',sort:'saved'});return forumLoad();},
  'bookmark-cleanup':async()=>{if(!confirm('清理全部失效收藏？只移除你自己的收藏记录及备注，不会删除任何原帖。'))return;const data=await forumRequest('bookmarks/cleanup',{});bookmarksInvalidate();await forumLoad();toast('已清理 '+data.removed+' 条失效收藏');}
});
document.addEventListener('submit',async event=>{if(event.target.id!=='bookmark-search')return;event.preventDefault();BOOKMARKS.q=String(new FormData(event.target).get('q')||'');BOOKMARKS.draftQ=null;await forumLoad();});
document.addEventListener('input',event=>{if(event.target.closest?.('#bookmark-search'))BOOKMARKS.draftQ=event.target.value;});
document.addEventListener('change',event=>{const key=({'bookmark-folder':'folder','bookmark-status':'status','bookmark-sort':'sort'})[event.target.id];if(key){BOOKMARKS[key]=event.target.value;BOOKMARKS.draftQ=null;forumLoad();}});
