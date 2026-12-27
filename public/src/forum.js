'use strict';
// Community content is paged separately. Only backend-sanitized Markdown HTML enters rich content containers.
const FORUM={config:null,configPending:false,configError:'',items:[],loaded:false,pending:false,publishing:false,error:'',cursor:null,feed:'latest',q:'',category:'',tag:'',type:'',author:'',scope:'posts',from:'',to:'',mode:'feed',detail:null,comments:[],commentCursor:null,replies:{},editor:null,profile:null,request:0,timer:null,uploads:new Map(),previewTimer:null};
const forumDiscussion = {composeOpen:false, commentSaving:false, reply:null, loading:new Set()};
const forumKey=()=>`lab.forum.draft:${sessionId}:${FORUM.editor?.id||(FORUM.editor?.need?'need-new':'new')}`;
const forumRequest=(path,data,options={})=>API.request('/forum/'+path,data===undefined?options:{...options,method:'POST',body:JSON.stringify(data)});
function forumButton(label,action,id='',cls=''){
  const names={like:'like','comment-like':'like',bookmark:'bookmark',repost:'repost',reply:'reply',copy:'link',edit:'edit','comment-edit':'edit',delete:'trash','comment-delete':'trash',report:'flag','manage-post':'shield',moderation:'shield',back:'arrowleft',new:'edit','need-new':'plus',publish:'send',refresh:'refresh',more:'down',replies:'down','replies-more':'down','comments-more':'chat','save-draft':'save','media-retry':'refresh','config-retry':'refresh','upload-pause':'pause','upload-remove':'close',clear:'close',connections:'users','connections-next':'chevron','resolve-report':'check',ban:'shield',unban:'check'};
  let name=names[action];if(action==='open')name=label.startsWith('评论')?'chat':'arrow';if(action==='follow')name=label.startsWith('取消')?'usercheck':'userplus';
  if(action==='format')name={heading:'heading',code:'code',mermaid:'diagram',link:'link',image:'image',bold:'bold',list:'list',quote:'quote',table:'table',mention:'at'}[id];
  const toggle=['like','comment-like','bookmark'].includes(action),selected=toggle&&(label.startsWith('已赞')||label==='已收藏');
  if(selected&&!cls.includes('f-selected'))cls+=' f-selected';
  const content=name&&!label.includes('<svg')?icon(name,'f-action-icon')+`<span class="f-action-label">${label}</span>`:label;
  return btn(content,'forum-'+action,cls,`data-id="${esc(id)}" ${action==='open'&&label.startsWith('评论')?'data-discussion="true"':''} ${toggle?`aria-pressed="${selected}"`:''} ${['open','copy','refresh'].includes(action)?`aria-label="${esc(label)}" title="${esc(label)}"`:''}`);
}
const forumStateLabel=s=>({uploading:'上传中',queued:'等待后台处理',processing:'后台处理中',ready:'已就绪',failed:'处理失败',cancelled:'已取消'}[s]||s);
function forumReset(nextSession=null){
  forumLikesPending.clear();
  needsReset();
  if(typeof communityReset==='function')communityReset();
  if(typeof bookmarksReset==='function')bookmarksReset();
  if(typeof resetForumRichText==='function')resetForumRichText();
  for(const xhr of FORUM.uploads.values())xhr.abort();FORUM.uploads.clear();clearTimeout(FORUM.timer);FORUM.timer=0;forumPollToken++;clearTimeout(FORUM.previewTimer);
  Object.assign(FORUM,{config:null,configPending:false,configError:'',items:[],loaded:false,pending:false,error:'',cursor:null,feed:'latest',q:'',category:'',tag:'',type:'',author:'',scope:'posts',from:'',to:'',mode:'feed',detail:null,comments:[],commentCursor:null,replies:{},editor:null,profile:null,request:FORUM.request+1});
  Object.assign(FORUM,{detailPending:false,publishing:false,commentBody:'',commentKey:null,commentMedia:[],moderation:null});
  resetForumDiscussion();
  try{for(let i=sessionStorage.length-1;i>=0;i--){const key=sessionStorage.key(i);const keep=nextSession&&(key?.startsWith(`lab.forum.draft:${nextSession}:`)||key?.startsWith(`lab.forum.comment:${nextSession}:`));if(key?.startsWith('lab.forum.')&&!keep)sessionStorage.removeItem(key);}}catch(e){}
}
function resetForumDiscussion() {
  Object.assign(forumDiscussion,{composeOpen:false,commentSaving:false,reply:null,loading:new Set()});
}
function forumRender(){if(view==='forum'){if(typeof communityBeforeRender==='function')communityBeforeRender();render();}}
function forumEnsure(){
  if(CONFIG.mode==='mock'){FORUM.config||={categories:['技术交流','问题求助','作品展示','竞赛交流','资料分享','实验室日常'],topics:[],canWrite:false,canManage:false,notice:'社区发帖需要连接后端，演示模式只展示入口。'};return;}
  if(FORUM.config||FORUM.configPending||FORUM.configError)return;
  FORUM.configPending=true;const generation=sessionGeneration;
  forumRequest('config').then(data=>{if(generation===sessionGeneration)FORUM.config=data;}).catch(e=>{if(generation===sessionGeneration)FORUM.configError=e.message;}).finally(()=>{if(generation===sessionGeneration){FORUM.configPending=false;forumRender();if(FORUM.mode==='editor')forumPreview();}});
}
async function forumLoad(more=false){
  if(!more&&typeof COMMUNITY!=='undefined'){COMMUNITY.resetFeed=true;COMMUNITY.searchDraft=null;}
  if(CONFIG.mode==='mock'){FORUM.items=[];FORUM.loaded=true;FORUM.pending=false;forumRender();return;}
  if(FORUM.pending&&more)return;
  const token=++FORUM.request;FORUM.pending=true;FORUM.error='';
  if(!more){FORUM.cursor=null;FORUM.items=[];}
  const query=new URLSearchParams();
  for(const key of ['feed','q','category','tag','type','author','scope','from','to'])if(FORUM[key])query.set(key,FORUM[key]);
  if(more&&FORUM.cursor)query.set(FORUM.scope==='comments'?'offset':'cursor',FORUM.cursor);
  const newFeed=FORUM.feed==='unseen' && FORUM.scope==='posts';
  let displayed=[],added=[];
  const list=more && document.querySelector('.journal-feed .f-post-list');
  const button=list?.parentElement?.querySelector('[data-action="forum-more"]');
  if(button){button.disabled=true;button.textContent='正在加载…';}
  else forumRender();
  try{
    let path='posts?'+query;
    if(FORUM.feed==='bookmarks'){const params=new URLSearchParams({q:BOOKMARKS.q,folder:BOOKMARKS.folder,status:BOOKMARKS.status,sort:BOOKMARKS.sort});if(more&&FORUM.cursor)params.set('cursor',FORUM.cursor);path='bookmarks?'+params;}
    const data=await forumRequest(path);
    if(token!==FORUM.request)return;
    if(FORUM.feed==='bookmarks')BOOKMARKS.total=data.total||0;
    const seen=new Set(FORUM.items.map(p=>p.id));added=data.items.filter(p=>!seen.has(p.id));FORUM.items.push(...added);
    FORUM.cursor=data.hasMore?(data.nextCursor??data.nextOffset):null;FORUM.loaded=true;
    if(newFeed)displayed=data.items.map(p=>p.id);
  }catch(e){if(token===FORUM.request){FORUM.error=e.message;FORUM.loaded=true;}}
  finally{if(token===FORUM.request){
    FORUM.pending=false;
    if(!button || !communityAppendRows(list,added))forumRender();
    forumPoll();
    if(view==='forum'&&FORUM.mode==='feed'&&document.querySelector('.journal-feed'))forumAcknowledgeNewPosts(displayed);
  }}
}
function forumAcknowledgeNewPosts(ids){
  if(ids.length && CONFIG.mode==='api' && !document.hidden)
    messageReadRequest('/forum/posts/read-feed',{ids}).then(messageRefreshSoon).catch(()=>{});
}
function forumHeader(){return communityHeader();}

function forumPage(){
  forumEnsure();
  if(routeParam?.startsWith('F-')&&FORUM.detail?.id!==routeParam&&!FORUM.detailPending&&!FORUM.error&&FORUM.mode!=='editor'){
    const id=routeParam, request=FORUM.request;
    setTimeout(()=>{if(view==='forum' && routeParam===id && request===FORUM.request)forumOpen(id);},0);return forumHeader()+'<section class="panel f-state">正在打开帖子…</section>';
  }
  if(FORUM.configError)return forumHeader()+`<section class="panel f-state" role="alert">${esc(FORUM.configError)}${forumButton('重试','config-retry')}</section>`;
  if(!FORUM.config)return forumHeader()+'<section class="panel f-state">正在连接社区…</section>';
  if(routeParam==='needs'&&FORUM.mode!=='editor')return needsPage();
  if(routeParam==='need-digests')return needDigestPage();
  if(routeParam==='saved'&&FORUM.feed!=='bookmarks'){setTimeout(bookmarksEnter,0);return forumHeader()+'<div class="f-state">正在读取我的收藏…</div>';}
  if(FORUM.mode==='editor')return forumEditorPage();
  if(FORUM.mode==='detail')return forumDetailPage();
  if(FORUM.mode==='moderation')return forumModerationPage();
  if(!FORUM.loaded&&!FORUM.pending)setTimeout(()=>{
    if(view==='forum'&&FORUM.mode==='feed'&&!FORUM.loaded&&!FORUM.pending)forumLoad();
  },0);
  return communityFeedPage();
}

function forumMedia(m,editing=false){
  const busy=['queued','processing','uploading'].includes(m.state);
  if(editing)return `<div class="f-upload" data-upload-id="${esc(m.id)}"><div><strong>${esc(m.name)}</strong><small>${Math.round(m.size/1024)}KB · <span class="f-upload-label">${esc(m.localError||forumStateLabel(m.state))}</span></small><progress max="${m.size||1}" value="${m.received||0}"></progress></div><div class="f-upload-actions">${m.state==='uploading'?`<label class="btn small">${icon('upload')} 继续上传<input type="file" hidden data-forum-resume="${esc(m.id)}"></label>${forumButton('暂停','upload-pause',m.id,'small')}`:''}${m.state==='failed'&&m.kind!=='file'?forumButton('重试处理','media-retry',m.id,'small'):''}${forumButton('移除','upload-remove',m.id,'small danger')}</div></div>`;
  if(m.kind==='image'&&m.state==='ready')return `<button class="f-image" type="button" data-action="task-lightbox" data-url="${esc(m.url)}"><img src="${esc(m.poster||m.url)}" loading="lazy" decoding="async" alt="${esc(m.name)}"></button>`;
  if(m.kind==='video'&&m.state==='ready'&&m.playback)return `<figure class="f-video"><video controls preload="none" playsinline poster="${esc(m.poster)}" src="${esc(m.playback)}"></video><figcaption>${esc(m.name)} · ${Math.round(m.duration)}秒</figcaption></figure>`;
  return `<div class="f-file" ${busy && m.id ? `data-forum-media-id="${esc(m.id)}"` : ''}>${icon(m.kind==='video'?'play':'file')}<div><strong>${esc(m.name)}</strong><small>${busy?esc(forumStateLabel(m.state)):m.state==='failed'?esc(m.error||'当前无法预览'):Math.round(m.size/1024)+'KB'}</small></div>${m.url?`<a class="btn small" href="${esc(m.url)}" download rel="noopener">${icon('download')} ${m.kind==='file'?'下载文件':'下载原件'}</a>`:''}${m.canRetry?forumButton('重试处理','media-retry',m.id,'small'):''}</div>`;
}
function forumAudienceField(id, visible = false, canIncludeAssess = true) {
  const choices = [['members', '仅正式成员'], ['assess', '正式成员和考核人员']];
  return `<label class="f-audience">可见范围<select id="${id}" name="audience" aria-label="可见范围" ${canIncludeAssess ? '' : 'disabled'}>
    ${options(choices, visible && canIncludeAssess ? 'assess' : 'members')}</select>
    ${canIncludeAssess ? '' : '<small>转发沿用原帖的可见范围上限</small>'}
  </label>`;
}
function forumPostCard(p,detail=false,layout=''){
  if(p.unavailable)return bookmarkUnavailableCard(p);
  const authorButton=p.isDigest?`<div class="f-author">${icon('file')}<span><strong>DeepSeek 需求助手</strong><small>${fmt(p.created,true)}</small></span></div>`:`<button class="f-author" data-action="${memberHomeAction(p.author.id, 'forum-profile')}" data-id="${esc(p.author.id)}">${avatar(member(p.author.id)||{name:p.author.name,id:p.author.id})}<span><strong>${esc(p.author.name)}</strong><small>${fmt(p.created,true)}${p.revision>1?' · 已编辑':''}</small></span></button>`;
  const canWrite=FORUM.config?.canWrite!==false;
  const manage=p.canManage?forumButton(p.state==='hidden'?'恢复显示':'隐藏内容','manage-post',p.id):'';
  const ownerActions=p.mine?((p.need?FORUM.config?.canSubmitNeed:canWrite)?forumButton('编辑','edit',p.id):'')+forumButton('删除','delete',p.id,'danger')
    :(canWrite&&!p.isDigest?forumButton(p.following?'取消关注':'关注作者','follow',p.author.id):'')+forumButton('举报','report',p.id);
  const menu=`<details class="f-menu"><summary aria-label="帖子操作">${icon('more')}</summary><div>
    ${forumButton('复制链接','copy',p.id)}${detail?forumButton('刷新','refresh'):''}${canWrite&&!p.isDigest?forumButton('转发 '+p.reposts,'repost',p.id):''}${ownerActions}${manage}</div></details>`;
  const flags=(p.pinned?badge('置顶'):'')+(p.featured?badge('精选'):'')+(p.state==='draft'?badge('草稿'):'')
    +(p.visibleToAssess?'<span class="f-audience-badge">含考核人员</span>':p.mine?'<span>仅正式成员</span>':'');
  const actions=(canWrite?forumButton((p.liked?'已赞':'点赞')+' '+p.likes,'like',p.id,p.liked?'f-selected':''):'')+forumButton('评论 '+p.comments,'open',p.id)
    +forumButton(p.bookmarked?'已收藏':'收藏','bookmark',p.id,p.bookmarked?'f-selected':'');
  const attachments=detail?forumFooterMedia(p):p.media;
  const extras=(p.tags.length?`<div class="f-tags">${p.tags.map(t=>forumButton('#'+esc(t)+'#','topic',t)).join('')}</div>`:'')
    +(attachments.length?`<div class="f-media">${detail?attachments.map(m=>forumMedia(m)).join(''):communityFeedMedia(p)}</div>`:'');
  const saved=bookmarkSummary(p);
  if(p.need&&!detail&&layout!=='lead')return needCard(p,{authorLine:authorButton,menu,flags,actions,extras,saved});
  const repost=p.original?`<div class="f-repost">${p.original.unavailable?'<span>原帖已删除或不可见</span>':`<strong>${esc(p.original.author.name)}：${esc(p.original.title)}</strong><p>${esc(p.original.excerpt)}</p>${forumButton('查看原帖','open',p.original.id)}`}</div>`:'';
  if(layout)return communityJournalPost(p,layout,{author:authorButton,menu,flags,actions,repost});
  const type=communityPostType(p);
  return `<article class="panel f-post ${detail?'community-article':'community-card'}" data-post="${esc(p.id)}">
    <header>${authorButton}<div class="f-badges">${flags}<span>${p.need?'需求':esc(p.category)}</span>${!detail&&type!=='动态'?`<span class="community-kind">${esc(type)}</span>`:''}</div>${menu}</header>
    ${detail?messageViewed('forum',p.id):messageTargetBadge('forum',p.id)}${p.title?`<h2>${detail?esc(p.title):`<button data-action="forum-open" data-id="${esc(p.id)}">${esc(p.title)}</button>`}</h2>`:''}
    ${detail?needDetails(p)+`<div class="f-markdown">${p.html}</div>`:`<p class="f-excerpt">${esc(p.excerpt||'查看分享内容')}</p>`}${extras}
    ${repost}
    <footer>${actions}${detail?'':forumButton('查看全文','open',p.id,'community-full')}</footer>${saved}</article>`;
}
async function forumOpen(id,commentId='',jumpDiscussion=false){
  if(jumpDiscussion&&FORUM.mode==='detail'&&FORUM.detail?.id===id){forumFocusDiscussion();return true;}
  communityRememberOrigin();
  if(typeof commentId!=='string')commentId='';
  if(FORUM.mode!=='detail'||FORUM.detail?.id!==id){
    FORUM.commentMedia=[];FORUM.commentKey=null;
    resetForumDiscussion();
  }else{
    forumDiscussion.loading=new Set();
  }
  const token=++FORUM.request;FORUM.pending=false;FORUM.mode='detail';FORUM.detail=null;FORUM.detailPending=true;FORUM.error='';FORUM.comments=[];FORUM.replies={};FORUM.commentCursor=null;
  FORUM.commentBody=sessionStorage.getItem('lab.forum.comment:'+sessionId+':'+id)||'';
  routeParam=id;history.replaceState(null,'','#forum/'+id);forumRender();
  try{
    const path='posts/'+encodeURIComponent(id);
    const [data,comments]=await Promise.all([forumRequest(path),forumRequest(path+'/comments')]);
    if(token!==FORUM.request || view!=='forum' || routeParam!==id || FORUM.mode!=='detail')return false;
    FORUM.detail=data;
    FORUM.comments=comments.items;FORUM.commentCursor=comments.nextAfter;
    if(commentId){
      const context=await forumRequest('comments/'+commentId+'/context');if(token!==FORUM.request || view!=='forum' || routeParam!==id || FORUM.mode!=='detail')return false;
      if(context.postId!==id || (context.reply||context.root)?.deleted)throw new Error('这条回复已不可见');
      const listedRoot=FORUM.comments.find(c=>c.id===context.root.id);
      if(listedRoot)Object.assign(listedRoot,context.root);
      else FORUM.comments.unshift(context.root);
      if(context.reply)FORUM.replies[context.root.id]={items:[context.reply],contextOnly:context.root.replyCount>1};
    }
    forumPoll();
    return view==='forum' && routeParam===id;
  }catch(e){if(token===FORUM.request)FORUM.error=e.message;return false;}
  finally{if(token===FORUM.request){FORUM.detailPending=false;forumRender();
    if(view==='forum'&&routeParam===id&&!FORUM.error&&messageState().newForumPosts&&document.querySelector('.community-article'))forumAcknowledgeNewPosts([id]);
    if(commentId||jumpDiscussion)setTimeout(()=>{
    if(token===FORUM.request&&view==='forum'&&routeParam===id)communityScrollTo(commentId?'comment-'+commentId:'forum-discussion');
  },50);}}
}
// Every visible batch, including paged replies, shares one status request.
let forumPollToken=0;
function forumPendingMedia(){
  const sources=FORUM.mode==='detail'
    ? [FORUM.detail,...FORUM.comments,...Object.values(FORUM.replies||{}).flatMap(r=>r.items||[])]
    : FORUM.items;
  return sources.flatMap(p=>p?.media||[]).filter(m=>m.id && ['processing','queued'].includes(m.state));
}
function forumPoll(delay=10000,offset=0){
  clearTimeout(FORUM.timer);FORUM.timer=0;
  const poll=++forumPollToken, generation=sessionGeneration, request=FORUM.request;
  const mode=FORUM.mode, route=routeParam, id=FORUM.detail?.id;
  const current=()=>poll===forumPollToken && request===FORUM.request && generation===sessionGeneration
    && view==='forum' && route===routeParam && mode===FORUM.mode && !document.hidden
    && (mode==='detail'?id && id===FORUM.detail?.id && route===id:mode==='feed' && (!route || route==='saved'));
  if(!current() || CONFIG.mode!=='api' || !forumPendingMedia().length)return;
  FORUM.timer=setTimeout(async()=>{
    if(!current())return;
    const pending=forumPendingMedia();
    const ids=[...new Set(pending.map(m=>String(m.id)))];
    if(!ids.length){FORUM.timer=0;return;}
    const start=offset%ids.length;
    const batch=ids.slice(start,start+100);
    try {
      const data=await forumRequest('media/status?ids='+batch.map(encodeURIComponent).join(','));
      if(!current())return;
      const fresh=new Map(data.map(m=>[String(m.id),m]));
      const changed=new Set();
      for(const item of pending){
        const update=fresh.get(String(item.id));
        if(!update)continue;
        if(update.state!==item.state)changed.add(String(item.id));
        Object.assign(item,update);
      }
      if(changed.size && mode==='feed')forumRender();
      else if(changed.size){
        // Replace only the placeholder, never an already playing sibling video.
        for(const el of document.querySelectorAll('[data-forum-media-id]')){
          const key=el.dataset.forumMediaId;
          if(changed.has(key))el.outerHTML=forumMedia(fresh.get(key));
        }
      }
      // The endpoint omits attachments that are no longer visible.
      if(current() && (fresh.size || batch.length < ids.length))forumPoll(10000,start+batch.length);
      else if(current())FORUM.timer=0;
    }catch(e){
      if(current())forumPoll(Math.min(60000,Math.max(10000,delay*2)),start);
    }
  },delay);
}
document.addEventListener('visibilitychange',()=>{
  if(view==='forum')forumPoll(200);
});
async function forumMoreComments(){
  const postId=FORUM.detail?.id, token=FORUM.request, cursor=FORUM.commentCursor;
  if(!postId || !cursor || forumDiscussion.loading.has('comments'))return;
  const loading=forumDiscussion.loading;
  loading.add('comments');
  try{
    const data=await forumRequest('posts/'+postId+'/comments?after='+encodeURIComponent(cursor));
    if(view!=='forum' || FORUM.mode!=='detail' || token!==FORUM.request || postId!==FORUM.detail?.id || postId!==routeParam)return;
    FORUM.comments.push(...data.items);
    FORUM.commentCursor=data.nextAfter;
    forumRender();forumPoll();
  }finally{loading.delete('comments');}
}
function forumCanComment() {
  return FORUM.detail?.canComment && !FORUM.detail.commentsClosed;
}

function forumReplyForm(c, draft) {
  const context = c.body.trim().replace(/\s+/g,' ').slice(0,100) || '图片评论';
  return `<form class="f-inline-reply" id="forum-reply-form">
    <label class="f-sr-only" for="forum-reply">回复 ${esc(c.author.name)}</label>
    <blockquote>${esc(context)}</blockquote>
    <textarea id="forum-reply" name="body" maxlength="3000" rows="2" placeholder="回复 ${esc(c.author.name)}…" ${draft.saving?'readonly':''} required>${esc(draft.body)}</textarea>
    <div class="f-compose-actions">${forumButton('取消','reply-cancel',c.id)}<button class="btn primary" type="submit" ${draft.saving?'disabled':''}>发表回复</button></div>
    <p class="f-comment-error" role="alert">${esc(draft.error||'')}</p>
  </form>`;
}

function forumComment(c,child=false){
  const post = FORUM.detail;
  const replyDraft = forumDiscussion.reply;
  const replying = !c.deleted && forumCanComment() && replyDraft?.commentId===c.id;
  const thread = !child && FORUM.replies[c.id];
  const threadId = 'replies-'+c.id;
  const threadToggle = !child && c.replyCount ? `<button type="button" class="btn f-thread-toggle" data-action="forum-replies" data-id="${esc(c.id)}"
    aria-expanded="${!!thread}" aria-controls="${esc(threadId)}">${icon('down','f-action-icon')}${thread?'收起回复':'展开 '+c.replyCount+' 条回复'}</button>`:'';
  const mine = c.mine && !c.deleted ? `<details class="f-menu f-comment-menu">
    <summary aria-label="更多评论操作" title="更多评论操作">${icon('more')}</summary>
    <div>${forumButton('编辑','comment-edit',c.id)}${forumButton('删除','comment-delete',c.id,'danger')}</div>
  </details>`:'';
  const actions = c.deleted ? '' : [
    forumCanComment() && forumButton('回复','reply',c.id),
    FORUM.config?.canWrite && forumButton((c.liked?'已赞':'点赞')+(c.likes?' '+c.likes:''),'comment-like',c.id),
    post.need?.canResolve && post.need.accepted!==c.id && forumButton('采纳并解决','need-accept',c.id)
  ].filter(Boolean).join('');
  const accepted = !c.deleted && post.need?.accepted===c.id;
  const owner = !c.deleted && c.author.id===post.author.id;
  const published = esc(c.created||'');
  return `<article class="f-comment${child?' f-child':''}${c.deleted?' f-comment-deleted':''}" id="comment-${esc(c.id)}" tabindex="-1">
    <header>
      ${!c.deleted ? messageViewed('forum',post.id,c.id) : ''}
      <span class="f-comment-avatar" aria-hidden="true">${avatar(c.author)}</span>
      <div class="f-comment-byline">
        <button type="button" class="f-author" data-action="${memberHomeAction(c.author.id, 'forum-profile')}" data-id="${esc(c.author.id)}"><strong>${esc(c.author.name)}</strong></button>
        ${owner ? '<span class="f-comment-owner">楼主</span>' : ''}
        ${c.replyTo ? `<span class="f-reply-to">回复 <strong>${esc(c.replyTo.name)}</strong></span>` : ''}
        ${accepted ? '<span class="need-status need-status-resolved">已采纳</span>' : ''}
      </div>
      <time datetime="${published}">${fmt(c.created,true)}</time>
    </header>
    <div class="f-markdown">${c.html}</div>
    ${c.media.length ? `<div class="f-media">${c.media.map(m=>forumMedia(m)).join('')}</div>` : ''}
    ${actions||threadToggle||mine ? `<footer>${actions}${threadToggle}${mine}</footer>` : ''}
    ${replying ? forumReplyForm(c,replyDraft) : ''}
    ${threadToggle ? `<div class="f-reply-thread" id="${esc(threadId)}" ${thread?'':'hidden'}>
      ${thread ? thread.items.map(r=>forumComment(r,true)).join('') : ''}
      ${thread?.contextOnly ? forumButton('查看全部回复','replies-full',c.id) : thread?.nextAfter ? forumButton('更多回复','replies-more',c.id) : ''}
    </div>` : ''}
  </article>`;
}

function forumCommentComposer() {
  const text = FORUM.commentBody || '';
  const hasDraft = text.trim() || FORUM.commentMedia?.length;
  return `<div class="f-comment-compose">
    <button type="button" class="btn f-comment-compose-toggle" data-action="forum-comment-compose" aria-expanded="${forumDiscussion.composeOpen}" aria-controls="forum-comment-form">
      ${icon('edit','f-action-icon')}<span>${hasDraft?'继续写评论':'写评论…'}</span>
    </button>
    <form id="forum-comment-form" ${forumDiscussion.composeOpen?'':'hidden'}>
      <label class="f-sr-only" for="forum-comment-body">评论内容</label>
      <textarea id="forum-comment-body" name="body" maxlength="3000" rows="3" placeholder="写下你的想法，支持 Markdown…" ${forumDiscussion.commentSaving?'readonly':''}>${esc(text)}</textarea>
      <div id="forum-comment-files">${(FORUM.commentMedia||[]).map(m=>forumMedia(m,true)).join('')}</div>
      <div class="f-compose-actions">
        <label class="btn f-comment-image-picker">${icon('image')} 添加图片<input class="f-sr-only" id="forum-comment-image" type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple></label>
        <button type="button" class="btn" data-action="forum-comment-compose">收起</button>
        <button class="btn primary" type="submit" ${forumDiscussion.commentSaving?'disabled':''}>发表评论</button>
      </div>
      <p id="forum-comment-error" class="f-comment-error" role="alert"></p>
    </form>
  </div>`;
}

function forumDiscussionSection(post) {
  const status = post.commentsClosed ? '<p class="f-discussion-status">本帖已关闭评论</p>'
    : forumCanComment() ? forumCommentComposer() : '<p class="f-discussion-status">当前账号不能发表评论</p>';
  return `<section class="panel f-discussion" id="forum-discussion" aria-labelledby="forum-discussion-heading">
    <h2 id="forum-discussion-heading">一起讨论 <span>${post.comments} 条</span></h2>
    ${status}
    <div class="f-comments" id="forum-comment-list" role="group" tabindex="-1" aria-label="评论列表">
      ${FORUM.comments.map(c=>forumComment(c)).join('')||'<p class="f-comments-empty">还没有评论。</p>'}
    </div>
    ${FORUM.commentCursor?forumButton('更多评论','comments-more','','f-comments-more'):''}
  </section>`;
}
function forumDetailPage(){
  if(FORUM.detailPending)return forumHeader()+'<div class="f-state">正在加载讨论…</div>';
  if(FORUM.error)return forumHeader()+`<section class="panel f-state">${esc(FORUM.error)}${forumButton('重试','open',routeParam)}${forumButton('返回社区','back')}</section>`;
  const p=FORUM.detail;if(!p)return forumHeader();
  return `<div class="forum-page f-detail" data-forum-key="detail:${esc(p.id)}">${forumHeader()}<div class="community-reading"><div class="community-reading-main">${forumPostCard(p,true)}${forumDiscussionSection(p)}</div><aside class="community-toc" id="community-toc" hidden></aside></div>${communityMobileReader()}</div>`;
}
function forumSaveDraft(){
  if(!FORUM.editor)return;
  const e=FORUM.editor;
  const savedAt=Date.now();
  try{sessionStorage.setItem(forumKey(),JSON.stringify({...e,savedAt,media:e.media.map(m=>{const {file,xhr,transient,...safe}=m;return safe;})}));e.savedAt=savedAt;COMMUNITY.draftSaved=true;}catch(error){COMMUNITY.draftSaved=false;}communityApplyEditor();
}
function forumNew(isNeed=false){
  communityRememberOrigin();
  FORUM.request++;FORUM.pending=false;
  const draftId=isNeed?'need-new':'new';
  let saved=null;try{saved=JSON.parse(sessionStorage.getItem(`lab.forum.draft:${sessionId}:${draftId}`)||'null');}catch(e){}
  FORUM.editor=saved||{id:'',title:'',body:'',category:'技术交流',tags:[],media:[],requestKey:crypto.randomUUID(),revision:1,state:'draft',visibleToAssess:false,...(isNeed?{need:{kind:FORUM.config.needKinds?.[0]?.[0]||'tech',expected:'',due:'',includeInDigest:true}}:{})};COMMUNITY.editorMode='auto';COMMUNITY.draftSaved=null;
  FORUM.mode='editor';routeParam='';history.replaceState(null,'','#forum');forumRender();forumPreview();
}
async function forumEdit(id){
  const data=await forumRequest('posts/'+id);requirePermission(data.mine);
  let saved=null;try{saved=JSON.parse(sessionStorage.getItem(`lab.forum.draft:${sessionId}:${id}`)||'null');}catch(e){}
  if(saved&&saved.revision!==data.revision){toast('服务器内容已有更新，旧草稿已保留；请复制旧内容再合并',true);}
  FORUM.editor=saved&&saved.revision===data.revision
    ? {...saved,state:data.state,visibleToAssess:saved.visibleToAssess ?? data.visibleToAssess}
    : {id:data.id,title:data.title,body:data.body,category:data.category,tags:data.tags,media:data.media,requestKey:crypto.randomUUID(),revision:data.revision,state:data.state,visibleToAssess:data.visibleToAssess,need:data.need||null};
  COMMUNITY.editorMode='auto';COMMUNITY.draftSaved=null;
  FORUM.mode='editor';forumRender();forumPreview();
}
function forumEditorPage(){
  const e=FORUM.editor;if(!e)return forumHeader();
  const attachmentInput=`<label class="btn forum-attach-picker">${icon('upload')} ${e.need?'加截图 / 文件':'添加文件'}<input type="file" id="forum-files" multiple accept=".jpg,.jpeg,.png,.gif,.webp,.mp4,.mov,.mkv,.avi,.webm,.m4v,.flv,.wmv,.3gp,.ts,.pdf,.zip,.txt,.md,.csv,.c,.h,.py,.json,.ino"></label>`;
  if(e.need)return needEditorPage(e,attachmentInput);
  const attachments=e.media.filter(m=>m.kind!=='image');
  const submitLabel=e.state==='published'?'保存修改':'发布帖子';
  const tools=[['H','heading'],['粗体','bold'],['列表','list'],['引用','quote'],['代码','code'],['流程图','mermaid'],['链接','link'],['图片链接','image'],['表格','table'],['@成员','mention']];
  return `<div class="forum-page f-editor" data-forum-key="editor:${esc(e.id||'new')}">${forumHeader()}${communityEditorControls()}<details class="community-templates"><summary>需要一个写作起点？选择模板</summary><div class="mu-template-picker">${memberAction('问题求助','template','question','chat')}${memberAction('作品分享','template','work','image')}${memberAction('经验记录','template','note','file')}</div></details><form id="forum-editor-form"><div class="f-editor-meta"><label>标题（可选）<input id="forum-title" name="title" maxlength="120" value="${esc(e.title)}" placeholder="给这份分享一个名字…"></label><label>版块<select id="forum-category" name="category">${options(FORUM.config.categories.map(c=>[c,c]),e.category)}</select></label></div>${forumAudienceField('forum-audience',e.visibleToAssess===true)}
    <div class="f-editor-tools">${forumPicturePicker()}${tools.map(([label,id])=>forumButton(label==='H'?'标题':label,'format',id)).join('')}</div>
    <div class="f-editor-columns"><label class="f-editor-source"><span class="f-picture-hint"><strong>Markdown 正文</strong><span id="forum-image-hint" role="status">${forumPictureHint(e)}</span></span>
      <textarea id="forum-body" aria-describedby="forum-image-hint" name="body" maxlength="30000" placeholder="写下你在做什么、遇到什么现象、已经尝试了什么。也可以先选择上方模板；支持 Markdown、代码和流程图。">${esc(e.body)}</textarea></label><section class="f-editor-preview"><strong>预览</strong><div id="forum-preview" class="f-markdown"><p class="muted">编辑后将在这里显示效果</p></div></section></div>
    <section id="forum-image-list" aria-label="图片管理">${forumPictureList(e)}</section>
    <label>话题（逗号分隔，最多10个）<input id="forum-tags" name="tags" maxlength="250" value="${esc(e.tags.join(','))}" placeholder="电赛,物联网,STM32"></label>
    <details class="f-attachments" ${attachments.length?'open':''}><summary>视频和资料附件 <span id="forum-attachment-count">${attachments.length?attachments.length+' 个附件':'按需添加'}</span></summary><div class="row between"><strong>添加视频、PDF 或压缩包</strong>${attachmentInput}</div><p class="muted">选中的图片会插入正文。图片≤10MB，视频≤100MB/10分钟，其他文件≤50MB。最多9张图片、3个视频、5个文件。${esc(FORUM.config.notice)}</p><div id="forum-upload-list">${attachments.map(m=>forumMedia(m,true)).join('')}</div></details><div id="forum-editor-error" role="alert"></div><div class="f-compose-actions">${e.state==='published'?forumButton('保存本地草稿','local-draft'):forumButton('保存草稿到服务器','save-draft')}<button class="btn primary" type="submit">${icon('send')} ${submitLabel}</button></div></form></div>`;
}
async function forumPreview(){
  const body=FORUM.editor?.body;if(body===undefined)return;const editor=FORUM.editor;
  try{
    const data=await forumRequest('preview',{body});
    if(FORUM.editor!==editor||editor.body!==body)return;
    const target=document.querySelector('#forum-preview');
    if(target){
      forumRenderPreview(target,data.html);
      if(typeof forumEnhance==='function')forumEnhance(target);
    }
  }catch(e){
    if(FORUM.editor!==editor||editor.body!==body)return;
    const target=document.querySelector('#forum-preview');if(target)target.textContent=e.message;
  }
}
const forumFileBatches=new WeakMap();
const forumMediaRemoving=new Set();
async function forumAddFiles(inputFiles, position, resume=null){
  const editor=FORUM.editor;
  if(!editor||FORUM.publishing)return;
  const files=Array.from(inputFiles);
  const isImage=file=>/\.(png|jpe?g|gif|webp)$/i.test(file.name);
  const pictures=!editor.need && files.some(isImage);
  const anchor={pos:position ?? document.querySelector('#forum-body')?.selectionStart ?? editor.body.length};
  if(!forumImageAnchors.has(editor))forumImageAnchors.set(editor,new Set());
  const anchors=forumImageAnchors.get(editor);
  // Capture positions immediately, but process consecutive pastes in the order they arrived.
  const previous=pictures && Array.from(anchors).at(-1);
  let finish;
  if(pictures){
    anchor.done=new Promise(resolve=>{finish=resolve;});
    anchors.add(anchor);
    forumRefreshPictureHint(editor);
  }
  forumFileBatches.set(editor,(forumFileBatches.get(editor)||0)+1);
  try{
    if(previous)await previous.done;
    for(const file of files){
      if(FORUM.editor!==editor)break;
      if(!resume && pictures && isImage(file) && editor.media.filter(m=>m.kind==='image').length>=9){
        toast('每篇帖子最多 9 张图片，请先删除不需要的图片',true);
        continue;
      }
      await forumUpload(file,resume,false,anchor);
    }
  }finally{
    anchors.delete(anchor);
    if(pictures)forumRefreshPictureHint(editor);
    finish?.();
    forumFileBatches.set(editor,forumFileBatches.get(editor)-1);
  }
}
async function forumPublish(state='published'){
  if(FORUM.publishing)return;
  const editor=FORUM.editor;requirePermission(editor,'编辑内容不存在');
  if(editor.need){
    const form=document.querySelector('#forum-editor-form');
    if(form){
      for(const field of form.querySelectorAll('[required]')){
        field.setCustomValidity(field.value.trim()?'':'请填写这一项');
      }
      if(!form.reportValidity())return;
    }
    state='published';
  }
  requirePermission(!(state==='draft'&&editor.state==='published'),'已发布帖子请保存修改；临时修改可保存到本地草稿');
  requirePermission(!forumFileBatches.get(editor)&&!editor.media.some(m=>m.state==='uploading'),'请等待上传完成，或移除尚未上传的文件');
  requirePermission(!editor.media.some(m=>forumMediaRemoving.has(m.id)),'正在移除附件，请稍后再保存');
  FORUM.publishing=true;
  const buttons=[...document.querySelectorAll('[data-action="forum-publish"], [data-action="forum-save-draft"], #forum-editor-form button[type="submit"]')];
  const labels=buttons.map(button=>button.innerHTML);for(const button of buttons){button.disabled=true;button.textContent=state==='draft'?'正在保存草稿…':editor.state==='published'?'正在保存修改…':'正在发布…';}
  const payload={title:editor.title,body:editor.body,category:editor.category,tags:editor.tags,requestKey:editor.requestKey,revision:editor.revision,state,visibleToAssess:editor.visibleToAssess===true,mediaIds:forumOrderedMedia(editor).map(m=>m.id)};
  try{
    const path=editor.need?(editor.id?'needs/'+editor.id+'/update':'needs/create'):(editor.id?'posts/'+editor.id+'/update':'posts/create');
    if(editor.need)Object.assign(payload,{kind:editor.need.kind,expected:editor.need.expected,due:editor.need.due||'',includeInDigest:editor.need.includeInDigest});
    const data=await forumRequest(path,payload);
    if(editor.need)invalidateNeedLists();
    sessionStorage.removeItem(forumKey());COMMUNITY.scrolls.delete('editor:'+(editor.id||(editor.need?'need-new':'new')));FORUM.editor=null;FORUM.loaded=false;toast(state==='draft'?'草稿已保存':editor.state==='published'?'修改已保存':editor.need?'需求已提交':'发布成功');await forumOpen(data.id);
  }catch(e){const error=document.querySelector('#forum-editor-error');if(error){error.textContent=e.message;error.setAttribute('tabindex','-1');error.focus();}else toast(e.message,true);}
  finally{FORUM.publishing=false;buttons.forEach((button,i)=>{button.disabled=false;button.innerHTML=labels[i];});}
}
function forumUpdateUpload(item){
  forumSaveDraft();
  const card=document.querySelector(`[data-upload-id="${item.id}"]`);
  if(card){const progress=card.querySelector('progress');if(progress)progress.value=item.transient??item.received;const label=card.querySelector('.f-upload-label');if(label)label.textContent=item.localError||`${forumStateLabel(item.state)} · ${Math.min(100,Math.round((item.transient??item.received)/item.size*100))}%`;}
}
async function forumFingerprint(file){
  const bytes=new Uint8Array(await new Blob([file.slice(0,65536),file.slice(Math.max(0,file.size-65536)),String(file.size)]).arrayBuffer());
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
}
function forumChunk(item,blob){
  const generation=sessionGeneration;
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();FORUM.uploads.set(item.id,xhr);xhr.open('POST','/api/forum/uploads/'+item.id+'/chunk');xhr.withCredentials=true;xhr.timeout=120000;
    xhr.upload.onprogress=e=>{item.transient=Math.min(item.size,item.received+e.loaded);forumUpdateUpload(item);};
    xhr.onload=()=>{FORUM.uploads.delete(item.id);let data;try{data=JSON.parse(xhr.responseText);}catch(e){return reject(new Error('上传响应异常，请续传'));}
      if(generation!==sessionGeneration)return reject(new Error('登录状态已变化'));
      if(xhr.status===401){API.request('/auth/me').catch(()=>{});return reject(new Error('登录已过期，请重新登录'));}
      if(xhr.status>=200&&xhr.status<300)resolve(data.data);else reject(new Error(data.message||'上传失败，请重试'));
    };
    xhr.onerror=xhr.ontimeout=()=>{FORUM.uploads.delete(item.id);reject(new Error('连接中断，进度已保留，可继续上传'));};
    xhr.onabort=()=>{FORUM.uploads.delete(item.id);reject(new Error('上传已暂停，可重新选择文件继续'));};
    const form=new FormData();form.append('offset',String(item.received));form.append('chunk',blob,'chunk.bin');xhr.send(form);
  });
}
async function forumUpload(file,item=null,comment=false,anchor=null){
  const generation=sessionGeneration;
  const editor=FORUM.editor;
  const target=comment?(FORUM.commentMedia||=[]):editor?.media;requirePermission(target,'请先打开编辑器');
  const active=()=>generation===sessionGeneration && (comment?FORUM.commentMedia===target:FORUM.editor===editor);
  const refresh=()=>{
    if(!comment){forumRefreshMedia(editor);return;}
    const container=document.querySelector('#forum-comment-files');
    if(container)container.innerHTML=target.map(m=>forumMedia(m,true)).join('');
  };
  try{
    const fingerprint=await forumFingerprint(file);
    if(!active())return;
    if(item){requirePermission(!FORUM.uploads.has(item.id),'文件已经在上传中');requirePermission(item.name===file.name&&item.size===file.size&&(!item.fingerprint||item.fingerprint===fingerprint),'请选择原来同一个文件，或移除后重新上传');Object.assign(item,await forumRequest('uploads/'+item.id+'/chunk'));}
    else{item=await forumRequest('uploads/init',{name:file.name,size:file.size,forNeed:!!(comment?FORUM.detail?.need:FORUM.editor?.need)});item.fingerprint=fingerprint;target.push(item);}
    if(!active()||!target.includes(item))return;
    item.localError='';
    if(!comment && item.kind!=='image'){const section=document.querySelector('.f-attachments');if(section)section.open=true;}
    refresh();
    while(item.received<file.size){
      const result=await forumChunk(item,file.slice(item.received,item.received+5*1024*1024));
      if(!active()||!target.includes(item))return;
      Object.assign(item,result);delete item.transient;forumUpdateUpload(item);
    }
    Object.assign(item,await forumRequest('uploads/'+item.id+'/complete',{}));item.localError='';
    if(!active()||!target.includes(item))return;
    if(anchor && !editor?.need && item.kind==='image')forumInsertPicture(item,anchor);
    refresh();forumSaveDraft();
  }catch(e){if(!active())return;if(item){delete item.transient;item.localError=e.message;forumUpdateUpload(item);}else toast(e.message,true);}
}
function forumFindPost(id){return FORUM.detail?.id===id?FORUM.detail:FORUM.items.find(p=>p.id===id);}
function forumFindComment(id){return [...FORUM.comments,...Object.values(FORUM.replies).flatMap(r=>r.items)].find(c=>c.id===id);}
const forumLikesPending=new Set();
async function forumLike(id,comment=false) {
  const action=comment?'forum-comment-like':'forum-like';
  const key=action+':'+id, generation=sessionGeneration;
  if (forumLikesPending.has(key)) return;
  const rows=()=>comment ? [forumFindComment(id)].filter(Boolean)
    : [...new Set([...FORUM.items,FORUM.detail].filter(item=>item?.id===id))];
  const source=comment?forumFindComment(id):forumFindPost(id);
  requirePermission(source,'内容不存在');
  const enabled=!source.liked;
  const previous=rows().map(row=>[row,{liked:row.liked,likes:row.likes}]);
  function paint(row,busy) {
    if (!row || view!=='forum') return;
    for (const button of document.querySelectorAll('[data-action="'+action+'"]')) {
      if (button.dataset.id!==id) continue;
      button.classList.toggle('f-selected',!!row.liked);
      button.setAttribute('aria-pressed',String(!!row.liked));
      button.setAttribute('aria-busy',String(busy));
      const label=button.querySelector('.f-action-label');
      if (label) label.textContent=(row.liked?'已赞':'点赞')+(comment&&!row.likes?'':' '+row.likes);
    }
  }
  forumLikesPending.add(key);
  try {
    const pending={liked:enabled,likes:Math.max(0,Number(source.likes||0)+(enabled?1:-1))};
    for (const [row] of previous) Object.assign(row,pending);
    paint(source,true);
    const path=comment?'comments/'+id+'/like':'posts/'+id+'/reaction/like';
    const data=await forumRequest(path,{enabled},{refreshBadges:false,headers:{'X-Workspace-Owner':sessionId}});
    if (generation===sessionGeneration) for (const row of rows()) Object.assign(row,data);
  } catch(error) {
    if (generation===sessionGeneration) for (const [row,before] of previous) Object.assign(row,before);
    throw error;
  } finally {
    if (generation===sessionGeneration) {
      forumLikesPending.delete(key);
      paint(rows()[0],false);
    }
  }
}
async function forumBookmark(id){
  const p=forumFindPost(id);requirePermission(p,'帖子不存在');const data=await forumRequest('posts/'+id+'/reaction/bookmark',{enabled:!p.bookmarked});
  for(const item of FORUM.items)if(item.id===id)Object.assign(item,data);if(FORUM.detail?.id===id){const need=FORUM.detail.need;Object.assign(FORUM.detail,data);if(need)FORUM.detail.need=need;}forumRender();
}
function forumBack(){
  const fromNeed=FORUM.mode==='editor'?!!FORUM.editor?.need:FORUM.mode==='detail'&&!!FORUM.detail?.need;
  const list=COMMUNITY.origin ?? (fromNeed?'needs':FORUM.feed==='bookmarks'?'saved':'');
  COMMUNITY.origin=null;
  if(FORUM.mode==='editor'){forumSaveDraft();FORUM.editor=null;}
  clearTimeout(FORUM.timer);FORUM.timer=0;FORUM.mode='feed';routeParam=list;FORUM.error='';FORUM.detailPending=false;FORUM.request++;FORUM.pending=false;history.replaceState(null,'','#forum'+(routeParam?'/'+routeParam:''));forumRender();
}
function forumFocusDiscussion(compose=false) {
  const form=document.querySelector('#forum-comment-form');
  const input=form?.querySelector('textarea');
  if(input && forumCanComment() && (compose || forumDiscussion.composeOpen || FORUM.commentBody?.trim() || FORUM.commentMedia?.length)) {
    if(form.hidden)forumToggleCommentComposer();
    if(!form.hidden){input.scrollIntoView({block:'center'});input.focus({preventScroll:true});return;}
  }
  communityScrollTo('forum-discussion');
}
function forumToggleCommentComposer() {
  const form = document.querySelector('#forum-comment-form');
  const trigger = document.querySelector('.f-comment-compose-toggle');
  if(!form || !trigger || forumDiscussion.commentSaving)return;
  forumDiscussion.composeOpen = !forumDiscussion.composeOpen;
  form.hidden = !forumDiscussion.composeOpen;
  trigger.setAttribute('aria-expanded',String(forumDiscussion.composeOpen));
  trigger.querySelector('span').textContent = FORUM.commentBody?.trim()||FORUM.commentMedia?.length ? '继续写评论' : '写评论…';
  if(forumDiscussion.composeOpen){
    form.querySelector('textarea').focus();
  }else{
    trigger.focus({preventScroll:true});
  }
}
function forumReply(id){
  const c=forumFindComment(id);
  requirePermission(c && !c.deleted && forumCanComment(),'当前无法回复该评论');
  const previous = forumDiscussion.reply;
  if(previous?.saving)return;
  if(previous?.commentId!==id){
    if(previous?.body.trim()&&!confirm('切换回复对象会放弃当前回复。确定切换？'))return;
    forumDiscussion.reply={commentId:id,body:''};
    forumRender();
  }
  document.querySelector('#forum-reply')?.focus();
}
function forumCancelReply(id){
  if(forumDiscussion.reply?.saving)return;
  forumDiscussion.reply=null;
  forumRender();
  document.getElementById('comment-'+id)?.querySelector('footer [data-action=forum-reply]')?.focus({preventScroll:true});
}
async function forumPublishReply(form){
  const draft = forumDiscussion.reply;
  if(!draft || draft.saving)return;
  requirePermission(forumCanComment(),'当前无法回复该评论');
  const post = FORUM.detail;
  const generation = sessionGeneration;
  const body = String(new FormData(form).get('body')||'').trim();
  requirePermission(body,'请填写回复内容');
  const submit = form.querySelector('button[type=submit]');
  const textarea = form.querySelector('textarea');
  const errorBox = form.querySelector('[role=alert]');
  draft.key ||= crypto.randomUUID();
  draft.saving = submit.disabled = textarea.readOnly = true;
  draft.error = errorBox.textContent = '';
  try{
    const result = await forumRequest('posts/'+post.id+'/comments',{body,replyId:draft.commentId,requestKey:draft.key});
    if(generation!==sessionGeneration || forumDiscussion.reply!==draft)return;
    forumDiscussion.reply=null;
    if(view!=='forum'||FORUM.mode!=='detail'||FORUM.detail?.id!==post.id)return;
    const root = FORUM.comments.find(c=>c.id===result.parentId);
    if(!root){await forumOpen(post.id,result.id);return;}
    const thread = FORUM.replies[root.id] ||= {items:[],contextOnly:!!root.replyCount};
    if(!thread.items.some(c=>c.id===result.id)){
      root.replyCount = (root.replyCount || 0) + 1;
      FORUM.detail.comments++;
      thread.items.push(result);
    }
    forumRender();
    communityScrollTo('comment-'+result.id);
  }catch(error){
    if(generation===sessionGeneration&&forumDiscussion.reply===draft){
      draft.error=error.message;
      const current = document.querySelector('#forum-reply-form [role=alert]');
      if(current)current.textContent=draft.error;
    }
  }finally{
    draft.saving=submit.disabled=textarea.readOnly=false;
    if(forumDiscussion.reply===draft){
      const current=document.querySelector('#forum-reply-form');
      if(current){
        current.querySelector('button[type=submit]').disabled=false;
        current.querySelector('textarea').readOnly=false;
      }
    }
  }
}
async function forumCommentEdit(id){
  const c=forumFindComment(id);requirePermission(c?.mine);
  const postId=FORUM.detail.id, generation=sessionGeneration;
  modal('编辑评论',`<textarea name="body" maxlength="3000" rows="5">${esc(c.body)}</textarea>`,'保存',async f=>{
    const updated=await forumRequest('comments/'+id+'/update',{body:f.get('body'),revision:c.revision});
    if(generation!==sessionGeneration)return;
    document.querySelector('#modal').close();
    if(view!=='forum'||FORUM.mode!=='detail'||FORUM.detail?.id!==postId)return;
    const current=forumFindComment(id);
    if(current){
      Object.assign(current,updated);
      forumRender();
      document.getElementById('comment-'+id)?.focus({preventScroll:true});
    }
  });
}
async function forumReplies(id,mode='toggle'){
  const root = FORUM.comments.find(c=>c.id===id);
  const previous = FORUM.replies[id];
  if(!root || !FORUM.detail)return;
  const draft = forumDiscussion.reply;
  if(mode==='toggle'&&previous){
    if(previous.items.some(c=>c.id===draft?.commentId)){
      if(draft.saving)return;
      if(draft.body.trim()&&!confirm('收起讨论会放弃当前回复。确定收起？'))return;
      forumDiscussion.reply=null;
    }
    delete FORUM.replies[id];
    forumRender();
    document.getElementById('comment-'+id)?.querySelector('.f-thread-toggle')?.focus({preventScroll:true});
    return;
  }
  if(mode==='more'&&!previous?.nextAfter)return;
  const loading = forumDiscussion.loading;
  if(loading.has(id))return;
  loading.add(id);
  const postId = FORUM.detail.id, token = FORUM.request;
  const cursor = mode==='more' ? '&after='+encodeURIComponent(previous.nextAfter) : '';
  try{
    const data = await forumRequest('posts/'+postId+'/comments?parent='+encodeURIComponent(id)+cursor);
    if(view!=='forum'||FORUM.mode!=='detail'||token!==FORUM.request||FORUM.replies[id]!==previous)return;
    const items = new Map([...(previous?.items||[]),...data.items].map(c=>[c.id,c]));
    FORUM.replies[id]={...data,items:[...items.values()].sort((a,b)=>a.created.localeCompare(b.created)||a.id.localeCompare(b.id))};
    forumRender();forumPoll();
    const parent = document.getElementById('comment-'+id);
    if(mode==='toggle')parent?.querySelector('.f-thread-toggle')?.focus({preventScroll:true});
    else{
      const fresh = data.items.find(c=>!previous?.items.some(item=>item.id===c.id));
      if(fresh)communityScrollTo('comment-'+fresh.id);
    }
  }finally{
    loading.delete(id);
  }
}
function forumReport(id){
  modal('举报内容',`<p class="muted">请说明具体问题，管理员将核查处理。</p><textarea name="reason" maxlength="500" rows="5" required></textarea>`,'提交举报',async f=>{await forumRequest('reports',{postId:id,reason:f.get('reason')});document.querySelector('#modal').close();toast('举报已提交');});
}
async function forumModeration(reportId=''){
  const generation=sessionGeneration;
  const data=await forumRequest('moderation'+(reportId?'?reportId='+encodeURIComponent(reportId):''));
  if(generation!==sessionGeneration || view!=='forum')return false;
  FORUM.moderation=data;FORUM.mode='moderation';routeParam='';history.replaceState(null,'','#forum');forumRender();
}
function forumModerationPage(){
  const data=FORUM.moderation||{reports:[],bans:[]};
  const digest=me()?.role!=='assess'?forumButton('AI 需求简报','need-digest-settings'):'';
  const store=data.storage||{};const storage=`<section class="panel f-discussion"><h2>附件存储设置</h2><p>已预占 ${Math.round((store.reserved||0)/1048576)}MB / ${Math.round((store.quota||0)/1048576)}MB；原片及播放版本均计入预算。</p><form id="forum-storage-form" class="form-grid"><label>单文件上限（MB，最多100）<input type="number" name="fileLimitMB" min="1" max="100" value="${Math.round((store.fileLimit||104857600)/1048576)}" required></label><label>社区总预算（MB）<input type="number" name="storageQuotaMB" min="64" max="4096" value="${Math.round((store.quota||536870912)/1048576)}" required></label><label>每人日额度（MB）<input type="number" name="dailyLimitMB" min="1" max="4096" value="${Math.round((store.dailyLimit||209715200)/1048576)}" required></label><label><input type="checkbox" name="uploadsEnabled" ${store.uploadsEnabled!==false?'checked':''}> 允许新附件上传</label><input name="reason" maxlength="500" placeholder="调整原因" required><button class="btn primary" type="submit">保存存储设置</button></form></section>`;
  return `<div class="forum-page">${forumHeader()}${forumButton('返回社区','back')}${digest}${storage}<section class="panel f-discussion"><h2>待处理举报</h2>${data.reports.map(r=>`<div class="f-report" data-report="${esc(r.id)}"><strong>${esc(r.user.name)}</strong><p>${esc(r.reason)}</p>${forumButton('查看帖子','open',r.postId)}${forumButton('处理并结案','resolve-report',r.id)}</div>`).join('')||'<p class="muted">暂无待处理举报</p>'}</section><section class="panel f-discussion"><h2>社区禁言</h2>${forumButton('设置禁言','ban')}<p class="muted">只限制社区互动，不影响签到或其他业务。</p>${data.bans.map(b=>`<p>${esc(b.member.name)} · 至 ${fmt(b.until,true)} · ${esc(b.reason)} ${forumButton('解除','unban',b.member.id)}</p>`).join('')}</section></div>`;
}
function forumManagePost(id){
  const p=forumFindPost(id);requirePermission(p);
  modal('管理帖子',`<div class="field"><label>操作<select name="action">${options([['hide','隐藏'],['restore','恢复显示'],['pin','置顶'],['feature','精选'],['closeComments','关闭评论']],p.state==='hidden'?'restore':'hide')}</select></label></div><label><input type="checkbox" name="enabled" checked> 开启（取消勾选表示取消置顶/精选/关闭评论）</label><textarea name="reason" maxlength="500" rows="4" required placeholder="请填写管理原因"></textarea>`,'确认',async f=>{
    await forumRequest('moderation',{action:f.get('action'),enabled:!!f.get('enabled'),postId:id,reason:f.get('reason')});document.querySelector('#modal').close();FORUM.loaded=false;forumBack();
  });
}
window.FORUM_ACTIONS={
  'forum-connections':async value=>{
    const [id,list]=value.split(':');let offset=0;
    const show=async()=>{const data=await forumRequest('members/'+id+'/connections?list='+list+'&offset='+offset);modal(list==='followers'?'粉丝':'关注',data.items.map(u=>`<p>${forumButton(u.name,'profile',u.id)}</p>`).join('')||'<p>暂无成员</p>','',null,data.hasMore?forumButton('下一页','connections-next'): '');FORUM.connectionNext=data.hasMore?()=>{offset=data.nextOffset;return show();}:null;};await show();
  },
  'forum-connections-next':()=>FORUM.connectionNext?.(),
  'forum-config-retry':()=>{FORUM.configError='';FORUM.config=null;forumRender();},
  'forum-new':()=>forumNew(),'forum-publish':()=>forumPublish(),'forum-edit':forumEdit,'forum-open':(id,button)=>forumOpen(id,'',button?.dataset?.discussion==='true'),'forum-back':forumBack,'forum-preview':forumPreview,
  'forum-feed':id=>{if(id==='bookmarks')return bookmarksEnter();FORUM.feed=id;FORUM.author='';FORUM.profile=null;FORUM.mode='feed';FORUM.scope=id==='mine-comments'?'comments':'posts';FORUM.loaded=false;routeParam='';history.replaceState(null,'','#forum');forumLoad();},
  'forum-refresh':()=>{COMMUNITY.railRequest=null;return FORUM.mode==='detail'?forumOpen(FORUM.detail?.id||routeParam):forumLoad();},'forum-more':()=>forumLoad(true),
  'forum-clear':()=>{Object.assign(FORUM,{q:'',category:'',tag:'',type:'',author:'',profile:null,scope:'posts',from:'',to:'',feed:'latest'});forumBack();forumLoad();},
  'forum-category':id=>{FORUM.category=id;forumBack();forumLoad();},
  'forum-topic':id=>{FORUM.tag=id;FORUM.feed='latest';forumBack();forumLoad();},
  'forum-like':id=>forumLike(id),'forum-bookmark':forumBookmark,
  'forum-profile':async id=>{document.querySelector('#modal')?.close();Object.assign(FORUM,{q:'',tag:'',category:'',type:'',scope:'posts',from:'',to:''});FORUM.profile=await forumRequest('members/'+id);FORUM.author=id;FORUM.feed='latest';forumBack();await forumLoad();},
  'forum-follow':async id=>{const p=FORUM.items.find(p=>p.author.id===id)||FORUM.detail;const data=await forumRequest('members/'+id,{enabled:!p?.following});for(const row of FORUM.items)if(row.author.id===id)row.following=data.following;if(FORUM.detail?.author.id===id)FORUM.detail.following=data.following;forumRender();},
  'forum-delete':async id=>{if(!confirm('删除这条帖子？其他成员将无法查看。'))return;await forumRequest('posts/'+id+'/delete',{});invalidateNeedLists();forumBack();},
  'forum-copy':async id=>{await navigator.clipboard.writeText(location.origin+'/index.html#forum/'+id);toast('链接已复制');},
  'forum-repost':id=>{
    const key=crypto.randomUUID();
    const origin=FORUM.detail?.id===id?FORUM.detail:FORUM.items.find(p=>p.id===id);
    modal('转发帖子',`${forumAudienceField('forum-repost-audience',false,origin?.visibleToAssess===true)}<textarea name="body" maxlength="3000" rows="5" placeholder="说说你的想法…"></textarea>`,'转发',async f=>{
      const p=await forumRequest('posts/create',{body:f.get('body'),originalId:id,requestKey:key,state:'published',visibleToAssess:f.get('audience')==='assess'});
      document.querySelector('#modal').close();await forumOpen(p.id);
    });
  },
  'forum-report':forumReport,'forum-reply':forumReply,'forum-comment-edit':forumCommentEdit,
  'forum-comment-compose':forumToggleCommentComposer,'forum-reply-cancel':forumCancelReply,
  'forum-comment-delete':async id=>{if(!confirm('删除你的评论？已有回复会保留。'))return;await forumRequest('comments/'+id+'/delete',{});await forumOpen(FORUM.detail.id);},
  'forum-comment-like':id=>forumLike(id,true),
  'forum-replies':id=>forumReplies(id),'forum-replies-more':id=>forumReplies(id,'more'),'forum-replies-full':id=>forumReplies(id,'full'),
  'forum-comments-more':forumMoreComments,
  'forum-save-draft':()=>forumPublish('draft'),
  'forum-format':id=>{
    if(id==='mermaid'){const box=document.querySelector('#forum-body');box.setRangeText('\n```mermaid\nflowchart TD\n    A[开始] --> B{条件满足？}\n    B -->|是| C[执行任务]\n    B -->|否| D[调整方案]\n    D --> B\n    C --> E[完成]\n```\n',box.selectionStart,box.selectionEnd,'end');box.dispatchEvent(new Event('input',{bubbles:true}));box.focus();return;}
    if(id==='mention'){modal('提及成员',`<select name="memberId">${options((db.members||[]).filter(m=>m.active).map(m=>[m.id,m.name]),'')}</select>`,'插入',f=>{document.querySelector('#modal').close();const box=document.querySelector('#forum-body');box.setRangeText('@{'+f.get('memberId')+'} ',box.selectionStart,box.selectionEnd,'end');box.dispatchEvent(new Event('input',{bubbles:true}));});return;}
    const patterns={heading:['## ',''],bold:['**','**'],list:['- ',''],quote:['> ',''],code:['\n```c\n','\n```\n'],link:['[','](https://example.com)'],image:['![','](https://example.com/image.png)'],table:['\n| 项目 | 说明 |\n| --- | --- |\n| ',' |  |\n']};
    const box=document.querySelector('#forum-body');const [before,after]=patterns[id]||['',''];const selected=box.value.slice(box.selectionStart,box.selectionEnd)||'内容';box.setRangeText(before+selected+after,box.selectionStart,box.selectionEnd,'end');box.dispatchEvent(new Event('input',{bubbles:true}));box.focus();
  },
  'forum-upload-pause':id=>FORUM.uploads.get(id)?.abort(),
  'forum-upload-remove':async id=>{
    const editor=FORUM.mode==='editor'?FORUM.editor:null;
    const media=editor?.media||FORUM.commentMedia||[];
    const item=media.find(m=>m.id===id);if(!item||FORUM.publishing||forumMediaRemoving.has(id))return;
    if(editor&&!editor.need&&item.kind==='image'&&forumPictureHasOtherReferences(editor,item)){
      toast('正文中还有指向这张图片的自定义链接，请先移除链接再删除图片',true);return;
    }
    FORUM.uploads.get(id)?.abort();
    if(!item.attached){
      forumMediaRemoving.add(id);
      try{await forumRequest('uploads/'+id+'/abort',{});}catch(e){toast(e.message,true);return;}
      finally{forumMediaRemoving.delete(id);}
    }
    if(!media.includes(item)||(editor?FORUM.editor!==editor:media!==FORUM.commentMedia))return;
    if(editor&&!editor.need&&item.kind==='image')forumRemovePictureRefs(editor,item);
    media.splice(media.indexOf(item),1);
    if(editor){forumSaveDraft();forumRefreshMedia(editor);return;}
    const container=document.querySelector('#forum-comment-files');if(container)container.innerHTML=media.map(m=>forumMedia(m,true)).join('');
  },
  'forum-media-retry':async id=>{
    const data=await forumRequest('uploads/'+id+'/retry',{});
    toast('已加入后台处理队列');
    if(FORUM.mode==='detail')await forumOpen(FORUM.detail.id);
    else if(FORUM.mode==='editor'){
      const item=FORUM.editor?.media.find(m=>m.id===id);
      if(item){Object.assign(item,data);forumRefreshMedia(FORUM.editor);forumSaveDraft();}
    }
  },
  'forum-moderation':forumModeration,'forum-manage-post':forumManagePost,
  'forum-resolve-report':id=>modal('处理举报','<textarea name="reason" maxlength="500" rows="4" required placeholder="处理结论"></textarea>','结案',async f=>{await forumRequest('moderation',{action:'resolve',reportId:id,reason:f.get('reason')});document.querySelector('#modal').close();await forumModeration();}),
  'forum-ban':()=>modal('设置社区禁言',`<select name="memberId">${options((db.members||[]).filter(m=>m.active&&m.id!==sessionId).map(m=>[m.id,m.name]),'')}</select><label>小时数<input type="number" name="hours" value="24" min="1" max="720" required></label><textarea name="reason" maxlength="500" rows="4" required placeholder="禁言原因"></textarea>`,'确认禁言',async f=>{await forumRequest('moderation',{action:'ban',memberId:f.get('memberId'),hours:Number(f.get('hours')),reason:f.get('reason')});document.querySelector('#modal').close();await forumModeration();}),
  'forum-unban':id=>modal('解除禁言','<textarea name="reason" maxlength="500" rows="3" required placeholder="解除原因"></textarea>','确认',async f=>{await forumRequest('moderation',{action:'unban',memberId:id,reason:f.get('reason')});document.querySelector('#modal').close();await forumModeration();})
};
document.addEventListener('input',e=>{
  if(e.target.id==='forum-reply'&&forumDiscussion.reply)forumDiscussion.reply.body=e.target.value;
  if(e.target.id==='forum-comment-body'&&FORUM.detail){FORUM.commentBody=e.target.value;try{sessionStorage.setItem('lab.forum.comment:'+sessionId+':'+FORUM.detail.id,e.target.value);}catch(error){}}
  if(e.target.closest?.('#forum-editor-form')&&FORUM.editor){
    const map={'forum-title':'title','forum-body':'body','forum-category':'category','forum-tags':'tags'};const key=map[e.target.id];
    if(e.target.required)e.target.setCustomValidity('');
    if(FORUM.editor.need&&e.target.id==='forum-need-expected'){FORUM.editor.need.expected=e.target.value;forumSaveDraft();}
    if(key==='body')forumPictureBodyChange(FORUM.editor,e.target.value);
    if(key){FORUM.editor[key]=key==='tags'?e.target.value.split(/[,，]/).map(x=>x.trim()).filter(Boolean):e.target.value;forumSaveDraft();}
    if(key==='body'){forumSyncPictures(FORUM.editor);clearTimeout(FORUM.previewTimer);FORUM.previewTimer=setTimeout(forumPreview,400);}
  }
});
document.addEventListener('change',async e=>{
  try{
    if(e.target.id==='forum-category'&&FORUM.editor){if(FORUM.editor.need)FORUM.editor.need.kind=e.target.value;else FORUM.editor.category=e.target.value;forumSaveDraft();}
    if(FORUM.editor?.need&&['forum-need-due','forum-need-include'].includes(e.target.id)){
      if(e.target.id==='forum-need-due')FORUM.editor.need.due=e.target.value;else FORUM.editor.need.includeInDigest=e.target.checked;
      forumSaveDraft();
    }
    if(e.target.id==='forum-audience'&&FORUM.editor){FORUM.editor.visibleToAssess=e.target.value==='assess';forumSaveDraft();}
    if(e.target.id==='forum-files'||e.target.id==='forum-inline-files'){const files=Array.from(e.target.files);e.target.value='';await forumAddFiles(files);}
    if(e.target.dataset?.forumResume){const media=[...(FORUM.editor?.media||[]),...(FORUM.commentMedia||[])];const item=media.find(m=>m.id===e.target.dataset.forumResume);if(item&&e.target.files[0]){
      if(e.target.closest('#forum-comment-files'))await forumUpload(e.target.files[0],item,true);
      else await forumAddFiles([e.target.files[0]],undefined,item);
    }}
    if(e.target.id==='forum-comment-image')for(const file of e.target.files)await forumUpload(file,null,true);
  }catch(error){toast(error.message,true);}
});
document.addEventListener('submit',async e=>{
  if(!['forum-editor-form','forum-search','forum-comment-form','forum-reply-form','forum-storage-form'].includes(e.target.id))return;e.preventDefault();
  try{
    if(e.target.id==='forum-reply-form'){await forumPublishReply(e.target);return;}
    if(e.target.id==='forum-storage-form'){const f=new FormData(e.target);const payload={action:'settings',reason:f.get('reason'),uploadsEnabled:!!f.get('uploadsEnabled')};for(const key of ['fileLimitMB','storageQuotaMB','dailyLimitMB'])payload[key]=Number(f.get(key));await forumRequest('moderation',payload);FORUM.config=await forumRequest('config');toast('存储设置已保存');await forumModeration();return;}
    if(e.target.id==='forum-editor-form'){await forumPublish();return;}
    if(e.target.id==='forum-search'){
      const form=new FormData(e.target);for(const key of ['q','scope','category','type','from','to'])FORUM[key]=String(form.get(key)||'');
      requirePermission(!FORUM.from||!FORUM.to||FORUM.from<=FORUM.to,'结束日期不能早于开始日期');await forumLoad();return;
    }
    if(forumDiscussion.commentSaving || !forumCanComment())return;
    const postId=FORUM.detail.id, generation=sessionGeneration;
    const button=e.target.querySelector('button[type=submit]');
    const textarea=e.target.querySelector('textarea');
    forumDiscussion.commentSaving=button.disabled=textarea.readOnly=true;
    try{
      requirePermission(!(FORUM.commentMedia||[]).some(m=>m.state==='uploading'),'请等待图片上传完成');
      const body=new FormData(e.target).get('body');FORUM.commentKey||=crypto.randomUUID();
      const key=FORUM.commentKey;
      const created=await forumRequest('posts/'+postId+'/comments',{body,mediaIds:(FORUM.commentMedia||[]).map(m=>m.id),requestKey:key});
      if(generation!==sessionGeneration)return;
      try{sessionStorage.removeItem('lab.forum.comment:'+sessionId+':'+postId);}catch(error){}
      if(FORUM.commentKey!==key)return;
      FORUM.commentKey=null;FORUM.commentMedia=[];FORUM.commentBody='';forumDiscussion.composeOpen=false;
      if(view==='forum'&&FORUM.mode==='detail'&&routeParam===postId)await forumOpen(postId,created.id);
    }finally{
      button.disabled=textarea.readOnly=false;
      if(generation===sessionGeneration&&routeParam===postId){
        forumDiscussion.commentSaving=false;
        const current=document.querySelector('#forum-comment-form button[type=submit]');
        if(current)current.disabled=false;
        const input=document.querySelector('#forum-comment-body');
        if(input)input.readOnly=false;
      }
    }
  }catch(error){const box=e.target.querySelector('[role=alert]');if(box?.isConnected)box.textContent=error.message;else toast(error.message,true);}
});
document.addEventListener('click',e=>{
  for(const menu of document.querySelectorAll('.f-comment-menu[open]')){
    if(!menu.contains(e.target)||e.target.closest('[data-action=forum-comment-edit],[data-action=forum-comment-delete]'))menu.open=false;
  }
});
document.addEventListener('paste',e=>{if(e.target.id==='forum-body'||e.target.id==='forum-need-expected'){const files=[...(e.clipboardData?.files||[])].filter(f=>f.type.startsWith('image/'));if(files.length){e.preventDefault();forumAddFiles(files);}}});
document.addEventListener('play',e=>{if(e.target.tagName==='VIDEO')for(const v of document.querySelectorAll('.forum-page video'))if(v!==e.target)v.pause();},true);
function forumSiteIcon(img){
  if(img.dataset.siteIcon)return false;
  try{
    const source=new URL(img.src);
    if(!['www.google.com','google.com'].includes(source.hostname)||source.pathname!=='/s2/favicons')return false;
    const value=source.searchParams.get('domain')||source.searchParams.get('domain_url');if(!value)return false;
    const target=new URL(value.includes('://')?value:'https://'+value);
    if(!['http:','https:'].includes(target.protocol)||target.username||target.password||target.port)return false;
    const replacement=document.createElement('img');replacement.alt=img.alt;replacement.width=20;replacement.height=20;replacement.loading='eager';replacement.decoding='async';replacement.dataset.siteIcon=target.hostname;replacement.dataset.originalIcon=img.src;replacement.referrerPolicy='no-referrer';replacement.src='https://'+target.hostname+'/favicon.ico?lab-icon=1';img.replaceWith(replacement);return true;
  }catch(error){return false;}
}
document.addEventListener('error',e=>{
  const img=e.target;if(!img.matches?.('.f-markdown img'))return;
  if(forumSiteIcon(img))return;
  if(img.dataset.siteIcon){const badge=document.createElement('a');badge.href=img.dataset.originalIcon;badge.target='_blank';badge.rel='noopener noreferrer';badge.referrerPolicy='no-referrer';badge.className='f-site-icon';badge.textContent=img.dataset.siteIcon.replace(/^www\./,'').slice(0,1).toUpperCase();badge.title=img.dataset.siteIcon+' · 网站图标暂不可用，点击查看原图';img.replaceWith(badge);return;}
  const fallback=document.createElement('span');fallback.className='f-image-error';fallback.append(document.createTextNode('图片加载失败：'));
  const link=document.createElement('a');link.href=img.src;link.target='_blank';link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';link.textContent=img.alt||'查看原图';fallback.append(link);
  (img.closest('.f-inline-picture > button')||img).replaceWith(fallback);
},true);
window.addEventListener('beforeunload',e=>{if(FORUM.uploads.size){e.preventDefault();e.returnValue='';}});

function forumBeforeLeave(next){const [page,subpage]=String(next).split('/');if(view!=='forum'||(page==='forum'&&!subpage))return true;if(FORUM.mode==='editor')forumSaveDraft();if(FORUM.uploads.size&&!confirm('有文件正在上传，离开会暂停上传。确定离开吗？'))return false;for(const xhr of FORUM.uploads.values())xhr.abort();clearTimeout(FORUM.timer);FORUM.timer=0;forumPollToken++;return true;}
