'use strict';
// Community presentation only: all permissions, content and writes use the existing forum API.
const COMMUNITY={scrolls:new Map(),resetFeed:false,editorMode:'auto',draftSaved:null,searchDraft:null,origin:null,railRequest:null};
function communityReset(){COMMUNITY.scrolls.clear();COMMUNITY.resetFeed=false;COMMUNITY.editorMode='auto';COMMUNITY.draftSaved=null;COMMUNITY.searchDraft=null;COMMUNITY.origin=null;COMMUNITY.railRequest=null;}
function communityBeforeRender(){const box=document.querySelector('.forum-page[data-forum-key]');if(box?.dataset?.forumKey)COMMUNITY.scrolls.set(box.dataset.forumKey,{top:box.scrollTop,left:box.scrollLeft});}
function communityHeader(){
  if(FORUM.mode==='editor')return `<div class="page-heading community-heading community-write-heading"><div>${forumButton('返回社区','back')}<span class="community-mode-title">${FORUM.editor?.need?(FORUM.editor.id?'编辑需求':'提交需求'):FORUM.editor?.state==='published'?'编辑帖子':FORUM.editor?.id?'继续草稿':'写一份分享'}</span></div><div class="controls-wrap">${forumButton(FORUM.editor?.state==='published'?'保存修改':FORUM.editor?.need?'提交需求':'发布帖子','publish','','primary')}</div></div>`;
  if(FORUM.mode==='detail')return `<div class="page-heading community-heading community-read-heading"><div>${forumButton(COMMUNITY.origin==='needs'?'返回需求板':COMMUNITY.origin==='saved'?'返回收藏':COMMUNITY.origin==='need-digests'?'返回简报记录':'返回社区','back')}<span class="community-mode-title">实验室社区</span></div><div class="controls-wrap">${forumButton('评论','open',FORUM.detail?.id||routeParam)}${forumButton('刷新','refresh')}</div></div>`;
  const publishActions=[
    FORUM.config?.canWrite && forumButton('写帖子','new'),
    FORUM.config?.canSubmitNeed && forumButton('发需求','need-new')
  ].filter(Boolean).join('');
  const publish=publishActions ? `<details class="community-mine journal-publish"><summary>${icon('plus')} 发布</summary><div>${publishActions}</div></details>` : '';
  return `<div class="page-heading community-heading community-home-heading"><h1>实验室社区</h1><div class="controls-wrap"><details class="community-mine"><summary>${icon('user')} <span>我的社区</span> ${icon('down')}</summary><div>${[['following','我的关注'],['bookmarks','我的收藏'],['mine','我的帖子'],['mine-comments','我的评论']].map(([id,label])=>forumButton(label,'feed',id)).join('')}${FORUM.config?.canManage?forumButton('社区管理'+messageBadge('tab','forum.moderation'),'moderation'):''}</div></details>${publish}</div></div>`;
}
function communityFeedPage(){
  const categories=[...FORUM.config.categories,'AI 需求简报'];
  const feeds=[['latest','最新'],['hot','热门'],['following','关注'],['bookmarks','收藏'],['mine','我的帖子'],['mine-comments','我的评论']];
  if(FORUM.feed==='unseen')feeds.splice(1,0,['unseen','新帖子']);
  if(FORUM.config.canManage)feeds.push(['hidden','隐藏内容']);
  const personal=feeds.find(([id])=>id===FORUM.feed)?.[1]||'最新';
  const filter=COMMUNITY.searchDraft||FORUM;
  const search=`<form id="forum-search" class="community-search journal-search">
    <div class="community-search-input">${icon('search')}<input name="q" type="search" maxlength="100" placeholder="搜索问题、作品、作者或资料" value="${esc(filter.q)}" aria-label="社区搜索"><button type="submit" class="text-btn">搜索</button></div>
    <div class="journal-filters"><label>信息流排序与范围<select id="community-feed">${options(feeds,FORUM.feed)}</select></label>
    <label>版块<select name="category">${options(categories.map(c=>[c,c]),filter.category,'全部版块')}</select></label>
    <label>搜索范围<select name="scope">${options([['posts','帖子'],['comments','评论']],filter.scope)}</select></label>
    <label>内容类型<select name="type">${options([['video','视频'],['image','图片'],['file','资源文件']],filter.type,'全部类型')}</select></label>
    <label>从<input type="date" name="from" value="${esc(filter.from)}"></label><label>至<input type="date" name="to" value="${esc(filter.to)}"></label></div>
    <div class="journal-filter-actions">${forumButton('刷新','refresh','','community-refresh')}<button class="btn primary" type="submit">应用筛选</button></div></form>`;
  const selected=FORUM.q||FORUM.tag||FORUM.category||FORUM.author||FORUM.type||FORUM.from||FORUM.to||FORUM.feed!=='latest'||FORUM.scope==='comments';
  const context=selected?`<div class="community-context"><span>${esc([FORUM.feed!=='latest'?personal:'',FORUM.scope==='comments'?'评论搜索':'',FORUM.q?'“'+FORUM.q+'”':'',FORUM.category,FORUM.tag?'#'+FORUM.tag+'#':'',FORUM.type,FORUM.author?'作者：'+(FORUM.profile?.member?.name||member(FORUM.author)?.name||FORUM.author):'',FORUM.from,FORUM.to].filter(Boolean).join(' · '))}</span>${forumButton('清除筛选','clear')}</div>`:'';
  const profile=FORUM.profile?`<section class="panel f-profile"><h2>${esc(FORUM.profile.member.name)}</h2><p>${FORUM.profile.posts} 帖子 · ${forumButton(FORUM.profile.followers+' 粉丝','connections',FORUM.profile.member.id+':followers')} ${forumButton(FORUM.profile.followingCount+' 关注','connections',FORUM.profile.member.id+':following')}</p></section>`:'';
  const saved=FORUM.feed==='bookmarks';
  const home=!selected && FORUM.loaded && !FORUM.error && (!FORUM.pending || FORUM.items.length>0);
  const lead=home ? communityLead() : null;
  const cover=lead ? forumPostCard(lead,false,'lead') : '';
  const cards=FORUM.items.filter(p=>p!==lead).map(communityFeedRow).join('');
  const toolbar=saved?needTabs('feed')+bookmarksToolbar():communityTools('feed',search)+communityCategoryBar(categories)+messageForumNewLink('有新帖子 · 查看')+context+profile;
  const sectionTitle=cover && cards ? '<h2 class="journal-section-title">最新讨论</h2>' : '';
  const rail=FORUM.feed==='bookmarks'?'':communityRail(lead);
  return `<div class="forum-page community-feed journal-feed" data-forum-key="feed">${forumHeader()}${toolbar}${cover}<div class="f-layout ${rail?'has-rail':''}"><main class="f-main">${sectionTitle}<div class="f-post-list">${cards}</div>${FORUM.pending||!FORUM.loaded?'<div class="f-state" role="status">正在加载讨论…</div>':FORUM.error?`<div class="notice" role="alert">${esc(FORUM.error)}${forumButton('重试','refresh')}</div>`:!FORUM.items.length?`<section class="panel f-state"><h2>${FORUM.feed==='bookmarks'?'这里还没有符合条件的收藏':selected?'没有找到符合条件的内容':'从一次真实的分享开始'}</h2><p>${FORUM.feed==='bookmarks'?'可以调整收藏夹、状态或关键词，或回到信息流收藏有用的帖子。':selected?'试试其他关键词，或清除筛选查看全部讨论。':'调试中的问题、作品的过程、刚发现的资料，都值得分享。'}</p>${FORUM.feed==='bookmarks'?(BOOKMARKS.q||BOOKMARKS.folder!=='all'||BOOKMARKS.status!=='all'?btn('查看全部收藏','bookmark-clear'):forumButton('去看最新讨论','clear')):selected?forumButton('查看全部','clear'):FORUM.config.canWrite?forumButton('写一份分享','new','','primary'):''}</section>`:''}${FORUM.cursor&&!FORUM.pending?forumButton('加载更多','more','','f-load-more'):FORUM.loaded&&FORUM.items.length?'<p class="community-feed-end">已看到当前列表的全部内容</p>':''}</main>${rail}</div></div>`;
}
// Preserve server order within priority groups and never duplicate the lead.
function communityLead(){
  const candidates=FORUM.items.slice(0,20).filter(p=>!p.unavailable && p.state==='published');
  return candidates.find(p=>p.featured && Date.now()-Date.parse(p.created)<=30*86400000)
    || candidates.find(p=>p.pinned) || candidates[0];
}
function communityFeedRow(p){
  const saved=FORUM.feed==='bookmarks';
  return FORUM.scope==='comments'?
    `<article class="panel f-post community-comment-result"><small>${esc(p.author.name)} · 评论了 ${esc(p.postTitle)}</small><p>${esc(p.body)}</p>${forumButton('查看这条讨论','discussion-context',p.postId+':'+p.id)}</article>`:
    forumPostCard(p, false, saved?'':'row');
}
function communityAppendRows(list,rows){
  if(!list?.isConnected || !list.insertAdjacentHTML)return false;
  const more=list.parentElement.querySelector('[data-action="forum-more"]');
  if(!more || FORUM.error)return false;
  if(rows.length && !list.childElementCount && document.querySelector('.journal-lead')){
    list.insertAdjacentHTML('beforebegin','<h2 class="journal-section-title">最新讨论</h2>');
  }
  list.insertAdjacentHTML('beforeend',rows.map(communityFeedRow).join(''));
  if(!FORUM.cursor)more.outerHTML='<p class="community-feed-end" role="status">已看到当前列表的全部内容</p>';
  else {more.disabled=false;more.textContent='加载更多';}
  return true;
}
function communityTools(active, form){
  const open=active==='feed' && COMMUNITY.searchDraft;
  return `<div class="journal-toolbar">${needTabs(active)}<details class="journal-disclosure" ${open?'open':''}><summary>${icon('search')} <span>搜索与筛选</span></summary><div class="journal-tools-panel">${form}</div></details></div>`;
}
function communityCategoryBar(categories){
  const links = ['',...categories].map(category=>{
    const active = FORUM.category===category;
    return btn(esc(category||'全部'),'forum-category',active?'active':'',
      `data-id="${esc(category)}" aria-pressed="${active}"`);
  });
  const menu=`<label class="journal-category-menu">全部分类 ${icon('down')}<select aria-label="全部分类" id="journal-category-select">${options([['','全部版块'],...categories.map(c=>[c,c])],FORUM.category)}</select></label>`;
  return `<div class="journal-category-strip"><nav class="community-categories journal-categories" aria-label="帖子版块">${links.join('')}</nav>${menu}</div>`;
}
document.addEventListener('change',event=>{
  if(event.target.id==='journal-category-select')window.FORUM_ACTIONS['forum-category'](event.target.value);
});
function communityCover(p){
  return p.media?.find(m=>m.state==='ready' &&
    ((m.kind==='image' && (m.poster||m.url)) || (m.kind==='video' && m.poster && m.playback)));
}
function communityJournalPost(p, layout, parts){
  const lead=layout==='lead', cover=communityCover(p);
  const title=p.title || (p.excerpt||'').slice(0,48) || '查看分享';
  const question=p.category==='问题求助';
  const answer=question && !p.need && p.latestReply;
  const summary=p.need?.expected || answer?.excerpt || (p.title?p.excerpt:'');
  const extras=p.media.filter(m=>m!==cover);
  const video=cover?.kind==='video';
  const image=cover ? `<button type="button" class="journal-cover${video?' journal-video':''}"
    ${video?`data-action="forum-open" data-id="${esc(p.id)}" aria-label="打开帖子播放视频"`:
      `data-action="task-lightbox" data-url="${esc(cover.url||cover.poster)}" aria-label="放大帖子图片"`}>
    <img src="${esc(cover.poster||cover.url)}" alt="${esc(cover.name)}" ${lead?'loading="eager" fetchpriority="high"':'loading="lazy"'} decoding="async">
    ${video?`<span>${icon('play')} ${Math.round(cover.duration||0)} 秒</span>`:''}</button>` : '';
  const status=p.need ? needBadge(p.need) : question ? `<span class="journal-question">${esc(communityPostType(p))}</span>` : '';
  const tags=(p.tags||[]).map(t=>forumButton('#'+esc(t),'topic',t)).join('');
  return `<article class="f-post community-card journal-post journal-${layout}${image?' journal-illustrated':lead?' journal-text':''}" data-post="${esc(p.id)}">
    <div class="journal-type"><span>${esc(p.need?.kindLabel||p.category)}</span>${status}${parts.flags}${parts.menu}</div>
    <h2><button type="button" data-action="forum-open" data-id="${esc(p.id)}">${esc(title)}</button>${messageTargetBadge('forum',p.id)}</h2>
    ${image}${summary?`<p class="f-excerpt">${answer?.excerpt?'<b>最新回复</b> ':''}${esc(summary)}</p>`:''}
    ${extras.length?`<div class="f-media">${communityFeedMedia({...p,media:extras})}</div>`:''}
    ${parts.repost}<div class="journal-byline">${parts.author}${p.latestReply?.created?`<small>最近回复 ${fmt(p.latestReply.created,true)}</small>`:''}${tags?`<div class="f-tags">${tags}</div>`:''}</div>
    <footer>${parts.actions}</footer></article>`;
}
function communityRail(lead){
  const topics=(FORUM.config.topics||[]).slice(0,6);
  const featured=FORUM.scope==='posts'?FORUM.items.filter(p=>p!==lead&&p.featured&&p.state==='published').slice(0,3):[];
  if(CONFIG.mode==='mock'&&!featured.length&&!topics.length)return '';
  return `<aside class="community-rail"><section><div class="need-rail-heading"><h2>待解决的需求</h2>${forumButton('查看全部','need-pending')}</div><div id="need-rail-items" aria-live="polite">正在加载…</div></section>
    ${featured.length?`<section><h2>当前列表精选</h2>${featured.map(p=>`<button class="community-rail-post" data-action="forum-open" data-id="${esc(p.id)}"><strong>${esc(p.title||p.excerpt.slice(0,55))}</strong></button>`).join('')}</section>`:''}
    ${topics.length?`<section><h2>社区话题</h2><div class="f-topics">${topics.map(t=>forumButton('#'+esc(t.name)+'# · '+t.count,'topic',t.name)).join('')}</div></section>`:''}</aside>`;
}
async function communityFillRail(){
  const box=document.querySelector('#need-rail-items');
  if(!box||!box.getClientRects().length)return;
  const now=Date.now();
  if(!COMMUNITY.railRequest||now-COMMUNITY.railRequest.time>60000){
    const promise=CONFIG.mode==='mock'?Promise.resolve({items:[]}):forumRequest('needs?scope=pending&sort=recent&limit=3');
    COMMUNITY.railRequest={time:now,promise};
  }
  const request=COMMUNITY.railRequest;
  try{
    const {items}=await request.promise;
    if(!box.isConnected||COMMUNITY.railRequest!==request)return;
    if(!items.length){
      const section=box.closest('section'), rail=section.parentElement;
      section.hidden=true;
      if(rail.children.length===1){rail.hidden=true;rail.parentElement.classList.remove('has-rail');}
      return;
    }
    box.innerHTML=items.map(p=>`<button class="community-rail-post" data-action="forum-open" data-id="${esc(p.id)}"><strong>${esc(p.title)}</strong><small>${esc(p.excerpt)}</small></button>`).join('')||'当前没有待解决的需求';
  }catch{
    if(box.isConnected)box.innerHTML=forumButton('重新加载','need-rail-retry');
  }
}
function communityRememberOrigin(){
  const key=document.querySelector('.forum-page[data-forum-key]')?.dataset.forumKey;
  if(key==='feed')COMMUNITY.origin=FORUM.feed==='bookmarks'?'saved':'';
  else if(key==='needs'||key==='need-digests')COMMUNITY.origin=key;
}
function communityPostType(p){return p.category==='问题求助'?(p.commentsClosed?'讨论已关闭':p.comments?'已有讨论':'等待回复'):p.media?.some(m=>m.kind==='video')?'视频作品':p.category==='资料分享'?'资料':p.excerpt?.length>=300?'文章':'动态';}
function communityFeedMedia(p){
  const media=p.media||[],video=media.find(m=>m.kind==='video'&&m.state==='ready'&&m.playback);
  if(video)return `<button type="button" class="community-video-cover" data-action="forum-open" data-id="${esc(p.id)}" aria-label="打开帖子播放视频">${video.poster?`<img src="${esc(video.poster)}" alt="${esc(video.name)}" loading="lazy">`:''}<span>${icon('play')} 播放视频 · ${Math.round(video.duration||0)}秒</span></button>${media.length>1?forumButton('查看全部 '+media.length+' 个附件','open',p.id,'small'):''}`;
  return media.slice(0,3).map(m=>forumMedia(m)).join('')+(media.length>3?forumButton('另有 '+(media.length-3)+' 个附件','open',p.id,'small'):'');
}
function communityScrollTo(id){
  const discussion = id==='forum-discussion';
  const target = document.getElementById(discussion?'forum-comment-list':id);
  if(!target)return;
  target.scrollIntoView({block:'start',behavior:'auto'});
  if(discussion||target.classList.contains('f-comment'))target.focus({preventScroll:true});
}
function communityMobileReader(){return `<nav class="community-reader-bar" aria-label="帖子操作">${forumButton('返回','back')}${forumButton('评论 '+(FORUM.detail?.comments||0),'open',FORUM.detail?.id||routeParam)}${FORUM.detail?forumButton(FORUM.detail.bookmarked?'已收藏':'收藏','bookmark',FORUM.detail.id,FORUM.detail.bookmarked?'f-selected':''):''}<button type="button" class="btn" data-action="menu">${icon('menu')} 导航</button></nav>`;}
function communityAfterRender(){
  const main=document.querySelector('.main');if(!main)return;
  main.classList.toggle('community-active',view==='forum');main.classList.toggle('community-focus',view==='forum'&&['detail','editor'].includes(FORUM.mode));
  if(view!=='forum')return;
  const box=document.querySelector('.forum-page[data-forum-key]');if(!box)return;
  if(box.dataset.forumKey==='feed'&&COMMUNITY.resetFeed){COMMUNITY.scrolls.delete('feed');COMMUNITY.resetFeed=false;}
  const saved=COMMUNITY.scrolls.get(box.dataset.forumKey);if(saved){box.scrollTop=saved.top;box.scrollLeft=saved.left;}
  if(box.dataset.forumKey==='feed'){
    if(FORUM.loaded && !FORUM.pending && !FORUM.timer)forumPoll();
    communityFillRail();
    const categories=box.querySelector('.journal-categories');
    const selected=categories?.querySelector('[aria-pressed="true"]');
    if(selected && selected.offsetLeft+selected.offsetWidth>categories.clientWidth)
      categories.scrollLeft=selected.offsetLeft+selected.offsetWidth-categories.clientWidth+8;
  }
  if(FORUM.mode==='detail'){
    if(FORUM.detail?.digestSources){
      const links=box.querySelectorAll('.community-article>.f-markdown a[href^="#forum/"]');
      for(const link of links){
        const title=FORUM.detail.digestSources[link.getAttribute('href').slice(7)];
        if(title)link.textContent=title;
        else link.replaceWith(document.createTextNode('原需求已不可见'));
      }
    }
    const headings=[...box.querySelectorAll('.f-post>.f-markdown h1,.f-post>.f-markdown h2,.f-post>.f-markdown h3')].slice(0,80),toc=box.querySelector('#community-toc');
    if(toc){toc.hidden=headings.length<2;box.querySelector('.community-reading')?.classList.toggle('has-toc',headings.length>=2);if(headings.length>=2){toc.innerHTML=`<details data-layout="${innerWidth<=1050?'compact':'wide'}" ${innerWidth>1050?'open':''}><summary>文章目录 ${icon('down')}</summary><nav aria-label="文章目录">${headings.map((h,i)=>{h.id='community-heading-'+i;return `<button type="button" data-action="forum-toc" data-id="${h.id}" class="depth-${h.tagName.toLowerCase()}">${esc(h.textContent)}</button>`;}).join('')}</nav>${forumButton('跳转评论区','toc','forum-discussion')}</details>`;}}
  }
  if(FORUM.mode==='editor')communityApplyEditor();
}
function communityDraftLabel(){
  if(COMMUNITY.draftSaved===false)return '浏览器草稿未保存，请复制正文备份';
  const at=FORUM.editor?.savedAt;
  if(!Number.isFinite(at))return '文字自动保存到当前标签页';
  const when=new Date(at);
  return '浏览器草稿已保存 · '+(when.toDateString()===new Date().toDateString()?'':when.toLocaleDateString('zh-CN')+' ')+when.toLocaleTimeString('zh-CN',{hour12:false});
}
function communityEditorControls(){return `<div class="community-writing-status"><span id="community-draft-status" role="status">${communityDraftLabel()}</span><span id="community-char-count">${FORUM.editor?.body?.length||0} / 30000 字</span></div><div class="community-editor-modes" aria-label="编辑器布局">${[['write','写作'],['preview','预览'],['split','分栏']].map(([id,label])=>`<button type="button" data-action="forum-editor-mode" data-id="${id}">${label}</button>`).join('')}</div>`;}
function communityApplyEditor(){
  const root=document.querySelector('.f-editor');if(!root)return;
  let mode=COMMUNITY.editorMode;if(mode==='auto')mode=innerWidth>900&&FORUM.editor?.body?.trim()?'split':'write';if(innerWidth<=760&&mode==='split')mode='write';
  root.dataset.editorMode=mode;root.querySelectorAll('[data-action=forum-editor-mode]').forEach(b=>{b.classList.toggle('active',b.dataset.id===mode);b.setAttribute('aria-pressed',String(b.dataset.id===mode));});
  const count=root.querySelector('#community-char-count');if(count)count.textContent=(FORUM.editor?.body?.length||0)+' / 30000 字';
  const status=root.querySelector('#community-draft-status');if(status)status.textContent=communityDraftLabel();
}
Object.assign(window.FORUM_ACTIONS,{
  'forum-need-pending':()=>{Object.assign(NEEDS,{scope:'pending',q:'',kind:'',status:'',sort:'recent',loaded:false});go('forum/needs');},
  'forum-need-rail-retry':()=>{COMMUNITY.railRequest=null;return communityFillRail();},
  'forum-toc':communityScrollTo,
  'forum-new-posts':()=>{
    if(!messageState().newForumPosts || !go('forum'))return;
    Object.assign(FORUM,{mode:'feed',feed:'unseen',scope:'posts',q:'',category:'',tag:'',type:'',author:'',from:'',to:'',profile:null});
    return forumLoad();
  },
  'forum-discussion-context':value=>{const [post,...comment]=value.split(':');return forumOpen(post,comment.join(':'));},
  'forum-editor-mode':mode=>{COMMUNITY.editorMode=['write','preview','split'].includes(mode)?mode:'write';communityApplyEditor();if(mode!=='write')forumPreview();},
  'forum-local-draft':()=>{forumSaveDraft();toast(COMMUNITY.draftSaved?'修改已保存在本浏览器，发布内容保持原样':'草稿未能保存，请复制正文备份',!COMMUNITY.draftSaved);}
});
document.addEventListener('scroll',e=>{const box=e.target;if(view==='forum'&&box.matches?.('.forum-page[data-forum-key]'))COMMUNITY.scrolls.set(box.dataset.forumKey,{top:box.scrollTop,left:box.scrollLeft});},true);
function communitySearchDraft(target){const form=target.closest?.('#forum-search');if(form){const data=new FormData(form);COMMUNITY.searchDraft=Object.fromEntries(['q','scope','category','type','from','to'].map(k=>[k,String(data.get(k)||'')]));}}
document.addEventListener('input',e=>{communitySearchDraft(e.target);if(e.target.closest?.('#forum-editor-form'))communityApplyEditor();});
document.addEventListener('change',e=>{communitySearchDraft(e.target);if(e.target.id==='community-feed')FORM_ACTIONS['forum-feed'](e.target.value);});
window.addEventListener('resize',()=>{if(view!=='forum')return;if(document.querySelector('#need-rail-items'))communityFillRail();if(FORUM.mode==='editor')communityApplyEditor();const toc=document.querySelector('#community-toc details');if(toc){const layout=innerWidth<=1050?'compact':'wide';if(toc.dataset.layout!==layout){toc.open=layout==='wide';toc.dataset.layout=layout;}}});
