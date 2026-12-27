'use strict';
// Member journeys share existing permissions and APIs; no independent business state is stored here.
const MEMBERUX={loan:null,advanced:false,refreshing:false,restore:null};
function memberReset(nextSession=null){MEMBERUX.loan=null;MEMBERUX.advanced=false;MEMBERUX.refreshing=false;MEMBERUX.restore=null;MEMBERUX.pendingRender=false;try{for(let i=sessionStorage.length-1;i>=0;i--){const key=sessionStorage.key(i);if(key?.startsWith('lab.member.loan:')&&key!=='lab.member.loan:'+nextSession)sessionStorage.removeItem(key);}}catch(e){}}
function memberMode(){return !!me()&&PLAIN_ROLES.includes(me().role)&&!can('action:member.update')&&!can('page:recruit.admin');}
function memberCanView(id){const n=NAV.find(n=>n.id===id);return !!n&&(!n.permission||can(n.permission));}
function memberLabel(id,fallback='',useMember=memberMode()){return useMember?({dashboard:'我的首页',tasks:'我的任务',leaves:'我的请假',loans:'借用设备',competitions:'比赛活动',levels:'关卡挑战',checkins:'签到与签退',logs:'我的记录',leaderboard:'成长积分',agent:'实验助手',profile:'我的资料',news:'实验室动态'}[id]||fallback):fallback;}
function memberLink(id,label,ico='arrow',cls=''){return memberCanView(id)?btn(`${icon(ico)} ${esc(label)}`,'nav',cls,`data-view="${esc(id)}"`):'';}
function memberAction(label,action,id='',ico='arrow',cls=''){return btn(`${icon(ico)} <span>${esc(label)}</span>`,'memberux-'+action,cls,`data-id="${esc(id)}"`);}
function memberDate(value=serverNow()){return new Date(value).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});}
function memberToday(){
  const record=(db.checkins||[]).filter(c=>c.memberId===me()?.id&&memberDate(c.created)===memberDate()).sort((a,b)=>Date.parse(b.created)-Date.parse(a.created))[0];
  if(me()?.role==='assess')return {state:'visitor',label:'考核学习中',hint:'按考核安排领取开发板并提交关卡作品，无需参加成员签到。',record:null};
  return !record?{state:'absent',label:'今日未签到',hint:'到实验室后，用微信、QQ或手机相机扫描现场二维码，再提交现场照片。',record:null}:record.onDuty===true?{state:'present',label:'已签到 · 在实验室',hint:`${fmt(record.created,true)} 已签到；离开实验室时记得签退。`,record}:{state:'left',label:'今日已签退',hint:'今天的到场已结束，签到记录已保留。明天到场后再扫码签到。',record};
}
function memberOwnTasks(){return (db.tasks||[]).filter(t=>t.assigneeId===me()?.id);}
function memberNextLevel(){
  if(!memberCanView('levels'))return null;
  const levels=(db.levels||[]).filter(l=>l.status==='open'&&!['passed','done','pending'].includes(l.my?.status));
  return levels.sort((a,b)=>(a.my?.status==='rejected'?-1:0)-(b.my?.status==='rejected'?-1:0)||(a.order||0)-(b.order||0))[0]||null;
}
function memberLevelGuide(block=''){
  const available=_chainList().filter(l=>l.status==='open'&&!['passed','done','pending'].includes(l.my?.status)).sort((a,b)=>(a.order||0)-(b.order||0));
  const next=available.find(l=>l.my?.status==='rejected') || available[0];
  if(block)return `<div class="mu-state-note"><strong>暂不能提交作品</strong><p>${esc(block)}。</p>${next?memberAction('先查看题目','level',next.id,'trophy','primary'):''}${btn('刷新考核状态','recruit-ranking-refresh')}</div>`;
  return `<div class="mu-state-note"><strong>${next?'建议下一步：'+esc(next.title):'当前路线暂无需要继续提交的关卡'}</strong><p>所有开放关卡都可直接上传，无需先通过上一关；连线仅供学习顺序参考。${next?'提交后等待审核，未通过时按意见补交。':'可以查看已提交作品的审核状态，或切换其他技能方向继续学习。'}</p>${next?memberAction(next.my?.status==='rejected'?'查看修改意见并补交':'查看要求并开始','level',next.id,'trophy','primary'):''}${memberAction('了解挑战流程','help','','chat')}</div>`;
}
function memberTodoLabel(t){return ({task:'继续处理任务',level:'按意见补交作品',level_submission:'审核作品',loan:t.title?.startsWith('待归还')?'查看归还安排':'查看借用进度',leave:'查看请假申请'})[t.refType||t.type]||'查看办理进度';}
function memberNotificationLabel(n){const kind=n.kind||'';return kind.startsWith('forum_')?'打开社区讨论':kind.startsWith('level_')?'查看关卡结果':kind.startsWith('task_')?'查看任务与结果':kind.startsWith('loan_')?'查看借用进度':kind.startsWith('leave_')?'查看请假进度':kind.startsWith('recruit_')?'查看考核进度':'查看详情';}
function memberWaiting(){
  const loans=(db.loans||[]).filter(l=>l.memberId===me()?.id&&['待审批','待发放','待确认归还'].includes(l.status)).map(l=>({kind:'loan',id:l.id,title:(l.assetIds||[]).map(id=>asset(id)?.name||id).join('、'),state:l.status,hint:memberLoanStep(l).text}));
  const leaves=(db.leaves||[]).filter(l=>l.memberId===me()?.id&&l.status==='待审批').map(l=>({kind:'leave',id:l.id,title:'请假申请',state:l.status,hint:'等待有审批权限的老师或负责人处理；通过后才会在对应时段显示为请假。'}));
  const tasks=memberOwnTasks().filter(t=>t.status==='submitted').map(t=>({kind:'task',id:t.id,title:t.title,state:'待审核',hint:`等待${t.reviewerName||'任务审核人'}验收；审核结果会通过站内通知告知。`}));
  const levels=(db.levels||[]).filter(l=>l.my?.status==='pending').map(l=>({kind:'level',id:l.id,title:l.title,state:'待审核',hint:'作品已提交，等待本关审核人评分；通过或需要修改时会收到通知。'}));
  return [...tasks,...levels,...loans,...leaves];
}
function memberStartGuide(){
  let hidden=false;try{hidden=localStorage.getItem('lab.member.guide:'+sessionId)==='hidden';}catch(e){}
  if(hidden)return `<div class="mu-guide-return">${memberAction('查看起步指引','guide','','book')}</div>`;
  const profile=!!(me()?.name&&me()?.direction&&me()?.email),today=memberToday(),learning=(db.levels||[]).some(l=>l.my),tasks=memberOwnTasks();
  const steps=[{done:profile,title:'完善个人资料',text:'补充方向和邮箱，让协作伙伴认识你。',action:memberLink('profile','完善资料','user')},
    today.state==='visitor'?{done:!!myAssessment()?.startedAt,title:'确认考核安排',text:'领取开发板后由管理员确认开始计时。',action:memberLink('my-assessment','查看考核','trophy')}:{done:!!today.record,title:'了解现场签到',text:'到实验室时扫码；离开时签退。未到场无需操作。',action:memberAction('查看扫码说明','scan','','grid')},
    {done:learning||tasks.some(t=>['submitted','done'].includes(t.status)),title:'开始一次实践',text:tasks.length?'查看自己的任务、验收要求，再提交成果。':'从一条技能路线开始，遇到问题可以在社区求助。',action:tasks.length?memberLink('tasks','查看我的任务','task'):memberLink('levels','选择技能路线','trophy')}];
  return `<section class="panel mu-guide"><div class="mu-section-head"><div><h2>从这里开始</h2><p>按需要完成，不影响你使用其他功能。</p></div>${memberAction('稍后再看','guide-dismiss','','close')}</div><ol class="mu-start-steps">${steps.map((s,i)=>`<li class="${s.done?'done':''}"><span class="mu-step-index">${s.done?icon('check'):i+1}</span><div><strong>${s.title}</strong><p>${esc(s.text)}</p>${s.action}</div></li>`).join('')}</ol></section>`;
}
function memberHome(){
  const today=memberToday(),todos=todoItems(),waiting=memberWaiting(),own=memberOwnTasks(),next=memberNextLevel();
  const due=todos.filter(t=>t.due&&Date.parse(t.due)<serverNow().getTime()).length;const todayDue=todos.filter(t=>t.due&&Date.parse(t.due)>=serverNow().getTime()&&memberDate(t.due)===memberDate()).length;
  const statusAction=today.state==='present'&&can('action:checkin.create')?btn(`${icon('logout')} 离开时签退`,'checkin-signout','primary'):today.state==='absent'&&can('action:checkin.create')?memberAction('查看现场扫码说明','scan','','grid','primary'):today.state==='visitor'?memberLink('my-assessment','查看考核进度','trophy','primary'):memberLink('checkins','查看到场记录','history');
  const nextTodo=todos[0];const nextAction=nextTodo?memberAction(memberTodoLabel(nextTodo),'todo',todoActionKey(nextTodo),'arrow','primary'):next?memberAction('继续技能挑战','level',next.id,'trophy','primary'):memberCanView('forum')?memberAction('向伙伴提个问题','template','question','chat','primary'):memberAction('查看使用帮助','help','','chat','primary');
  const taskRows=todos.slice(0,5).map((t,i)=>`<article class="mu-action-row"><span class="mu-row-icon">${icon(t.icon||'task')}</span><div><strong>${esc(t.title)}</strong><p>${esc(t.description||'查看要求并完成下一步')}${t.due?' · '+(Date.parse(t.due)<serverNow().getTime()?'已到截止时间':'截止 '+fmt(t.due,true)):''}</p></div>${memberAction(memberTodoLabel(t),'todo',todoActionKey(t),'arrow')}</article>`).join('');
  const waitingRows=waiting.slice(0,4).map(w=>`<article class="mu-wait-row"><div><strong>${esc(w.title)}</strong><p>${esc(w.hint)}</p></div>${badge(w.state)}${memberAction('查看进度','record',w.kind+':'+w.id,'chevron')}</article>`).join('');
  const active=own.filter(t=>['doing','todo'].includes(t.status)).sort((a,b)=>Date.parse(a.due||'9999')-Date.parse(b.due||'9999'))[0];
  return `<div class="mu-page"><div class="mu-home-title"><div class="eyebrow">MY LAB / 我的实验室</div><h1>${greetingText()}，${esc(me().name)}</h1><p>先看看今天的状态，再继续手上的事情。</p><div class="mu-home-tools">${announcementLink()}${memberAction('刷新进度','refresh','','refresh','mu-home-refresh')}</div></div>${messageForumNewLink()}<section class="mu-today"><div class="mu-status ${today.state}"><span class="mu-status-icon">${icon(today.state==='present'?'check':today.state==='left'?'logout':today.state==='visitor'?'trophy':'pin')}</span><div><span class="mu-kicker">${memberDate()} · 今日状态</span><h2>${today.label}</h2><p>${esc(today.hint)}</p></div></div><div class="mu-today-actions">${statusAction}${memberAction('遇到问题？','help','','chat')}</div></section><section class="mu-next"><div><span class="mu-kicker">${todos.length?'下一件事':'安排你自己的节奏'}</span><h2>${nextTodo?esc(nextTodo.title):next?'继续探索 · '+esc(next.title):'目前没有需要你立即处理的事项'}</h2><p>${nextTodo?esc(nextTodo.description||'打开要求，完成下一步。'):next?'按当前可用关卡继续，提交作品后等待审核评分。':'可以学习一项技能，借用设备开始实验，或到社区交流。'}</p></div>${nextAction}</section><div class="mu-metrics"><div><strong>${todos.length}</strong><span>需要我处理${due?' · '+due+'项已到期':todayDue?' · '+todayDue+'项今天截止':''}</span></div><div><strong>${waiting.length}</strong><span>等待他人处理</span></div><div><strong>${own.filter(t=>t.status==='done').length}</strong><span>我已完成的任务</span></div></div>${memberStartGuide()}<div class="mu-home-grid"><section class="panel mu-home-panel" data-msg-todos="member-list"><div class="mu-section-head"><div><h2>需要我处理</h2><p>按截止时间安排，点击即可继续。</p></div>${memberLink('tasks','我的任务','task')}</div>${taskRows||`<div class="mu-empty">${icon('check')}<strong>当前没有待办</strong><p>新任务、作品补交或设备归还安排会出现在这里。</p>${memberLink('levels','去学习一项技能','trophy')}</div>`}</section><section class="panel mu-home-panel"><div class="mu-section-head"><div><h2>我的申请与提交</h2><p>这些事项正在等待下一位处理者。</p></div></div>${waitingRows||'<div class="mu-empty"><strong>暂无等待处理的申请</strong><p>提交借用、请假或作品后，可在这里查看进度。</p></div>'}</section></div><section class="panel mu-home-panel"><div class="mu-section-head"><div><h2>继续上次进度</h2><p>任务和技能成绩分别记录，社区互动不会增加积分。</p></div></div><div class="mu-continue">${active?`<div><span class="mu-kicker">我的任务</span><h3>${esc(active.title)}</h3><p>${active.due?'截止 '+fmt(active.due,true):'打开详情，确认验收要求与材料。'}</p>${memberAction('继续这个任务','record','task:'+active.id,'task')}</div>`:''}${next?`<div><span class="mu-kicker">${esc(next.chain)}</span><h3>${esc(next.title)}</h3><p>先阅读要求与评分标准，再提交你的作品。</p>${memberAction('查看下一关','level',next.id,'trophy')}</div>`:''}${!active&&!next?'<p class="muted">还没有进行中的任务或可继续的关卡。可以联系负责人确认安排，或先分享一个想法。</p>':''}</div></section><section class="panel mu-home-panel"><div class="mu-section-head"><h2>常用入口</h2></div><div class="mu-shortcuts">${can('action:loan.create')?btn(`${icon('box')} 借用设备`,'loan-new'):''}${memberLink('leaves',can('action:leave.create')?'申请请假':'我的请假','calendar')}${memberLink('forum','与伙伴交流','chat')}${memberLink('seats','看看谁在实验室','users')}${memberLink('competitions','查看比赛活动','trophy')}${memberAction('联系负责人','contact','','user')}</div></section></div>`;
}
function memberMobileNav(active){
  if(!memberMode())return '';
  const shortcuts={
    dashboard:['首页','grid'], tasks:['任务','task'], checkins:['签到','pin'], levels:['挑战','trophy'],
    'my-assessment':['考核','grid'], 'recruit-ranking':['排名','trophy'], review:['待审核','check'],
  };
  const ids=(me().role==='assess'?['my-assessment','levels','recruit-ranking']:['dashboard','tasks','levels','checkins']).filter(memberCanView);
  if (memberCanView('review')) ids.splice(Math.min(1, ids.length), 0, 'review');
  return `<nav class="mu-mobile-nav" aria-label="常用功能">${ids.slice(0,4).map(id=>`<button type="button" data-action="nav" data-view="${id}" class="${active===id?'active':''}" ${active===id?'aria-current="page"':''}>${icon(shortcuts[id][1])}<span>${shortcuts[id][0]}</span>${messageBadge('module',id)}</button>`).join('')}</nav>`;
}
function memberShellSync(){
  const main=document.querySelector('.main');if(!main?.insertAdjacentHTML)return;
  main.classList.toggle('mu-main',memberMode());const current=main.querySelector('.mu-mobile-nav');
  if(current)current.remove();if(memberMode())main.insertAdjacentHTML('beforeend',memberMobileNav(view==='task'?'tasks':view));
  const restore=MEMBERUX.restore;if(restore&&restore.route===view+':'+routeParam){let found=false;for(const item of restore.scrolls){const el=document.querySelectorAll(item.selector)[item.index];if(el){el.scrollTop=item.top;el.scrollLeft=item.left;found=true;}}if(found||!restore.scrolls.length)MEMBERUX.restore=null;}
}
async function memberRefresh(force=false){
  if(MEMBERUX.refreshing||!me()||CONFIG.mode!=='api')return;
  const generation=sessionGeneration,route=view+':'+routeParam,version=db?.version,access=db?.accessRevision;
  const scrolls=[];for(const selector of ['.mu-page','.task-detail-page','.task-board','.ann-list','.table-wrap','.level-map-wrap'])document.querySelectorAll(selector).forEach((el,index)=>{if(el.scrollTop||el.scrollLeft)scrolls.push({selector,index,top:el.scrollTop,left:el.scrollLeft});});
  MEMBERUX.refreshing=true;
  try{await API.load();if(generation!==sessionGeneration||route!==view+':'+routeParam)return;if (db?.version!==version||db?.accessRevision!==access) MEMBERUX.pendingRender=true;if(!force&&blockIdleRefresh())return;if(force||MEMBERUX.pendingRender){MEMBERUX.pendingRender=false;if(!memberCanView(view)){render();return;}if(view==='task')_taskDetailCache=null;if(view==='notifications')_notifyCache=null;MEMBERUX.restore={route,scrolls};render();}if(force)toast('进度已更新');}
  catch(error){if(force)toast(error.message,true);}finally{if(generation===sessionGeneration)MEMBERUX.refreshing=false;}
}
setInterval(()=>{if(CONFIG.mode!=='api'||!memberMode()||['forum','seats','agent','homepage','permissions','email'].includes(view)||blockIdleRefresh())return;memberRefresh();},60000);
function memberLoanStep(l){
  const locs=[...new Set((l.assetIds||[]).map(id=>asset(id)?.location).filter(Boolean))].join('、'),person=member(l.issuer||l.reviewer)?.name;
  return ({'待审批':{title:'申请已提交，等待审批',text:'由有审批权限的老师或负责人处理。审批通过后还需要确认发放，请不要直接取走设备。',who:'下一位：老师 / 负责人'},'待发放':{title:'审批已通过，下一步领取设备',text:`请与${person||'老师或负责人'}约定领取；${locs?'设备存放位置：'+locs+'。':'具体领取地点请当面确认。'}实际领取后由管理人员确认发放。`,who:'需要你联系并领取'},'使用中':{title:overdue(l)?'已超过预计归还时间，请安排归还':'设备正在使用中',text:`预计归还 ${fmt(l.due,true)}。归还实物时提交归还申请，之后由管理人员验收。`,who:'下一步：归还实物并申请归还'},'待确认归还':{title:'归还申请已提交，等待验收',text:'请确认实物已交给老师或负责人；验收确认后才会显示已归还并恢复库存。',who:'下一位：设备验收人'},'已归还':{title:'归还已完成',text:'设备已完成验收，本次借用已结束。',who:'流程已结束'},'已拒绝':{title:'本次申请未通过',text:l.opinion||'请联系审批人了解原因，确认设备和用途后可重新申请。',who:'查看原因后再安排'},'已撤销':{title:'申请已撤销',text:'本次申请不再等待审批；仍有需要时可以重新申请。',who:'流程已结束'}})[l.status]||{title:l.status,text:'请查看下方记录确认办理情况。',who:''};
}
function memberLoanProgress(l){const s=memberLoanStep(l),stages=['申请','审批','领取','使用','归还验收'];const index=({'待审批':1,'待发放':2,'使用中':3,'待确认归还':4,'已归还':5})[l.status]??-1;return `<section class="mu-process"><ol class="mu-process-steps">${stages.map((name,i)=>`<li class="${i<index?'done':i===index?'current':''}">${i<index?icon('check'):'<span>'+(i+1)+'</span>'}${name}</li>`).join('')}</ol><strong>${esc(s.title)}</strong><p>${esc(s.text)}</p><small>${esc(s.who)}</small>${['待审批','待发放','使用中','待确认归还','已拒绝'].includes(l.status)?memberAction('联系负责人','contact','','user'):''}</section>`;}
function memberContact(){const people=(db.members||[]).filter(m=>m.active&&['teacher','manager'].includes(m.role));modal('联系老师或负责人',`<p class="mu-help-lead">请通过实验室已有工作群或当面联系，说明你正在办理的事项及记录编号。</p>${people.length?people.map(p=>`<div class="mu-contact">${avatar(p)}<div><strong>${esc(p.name)}</strong><p>${esc(roleLabel(p))}${p.group?' · '+esc(p.group):''}</p></div></div>`).join(''):'<p>当前没有可展示的负责人名单，请在实验室工作群确认对接人。</p>'}<p class="privacy-note">此处只展示已有权限可见的公开姓名和角色，不公开私人联系方式。</p>`,'',null);}
function memberScanHelp(){const s=memberToday();modal('到场扫码与离开签退',`<div class="mu-help-lead">${esc(s.label)} · ${esc(s.hint)}</div><ol class="mu-help-list"><li><strong>在实验室现场扫码</strong><p>用微信、QQ或手机相机扫描实验室屏幕上的签到码。网页内的“展示现场签到码”用于显示二维码。</p></li><li><strong>登录并提交现场照片</strong><p>扫码链接会打开签到窗口。按提示拍照并提交；定位为可选信息，二维码过期时重新扫描。</p></li><li><strong>看到成功状态后开始实验</strong><p>签到成功后可在实验室大厅选择座位。每天限签到一次。</p></li><li><strong>离开时签退</strong><p>在首页、签到页或大厅签退。22:30仍在席且接受邮件提醒的成员会收到返宿提醒。</p></li></ol>${memberLink('checkins','查看签到状态','pin')}${memberLink('seats','进入实验室大厅','users')}`,'',null);}
const MEMBER_HELP={dashboard:['从首页开始','先看今日签到状态，再处理最近到期的任务。等待别人审核的申请会单独展示，不需要反复提交。'],tasks:['完成一项任务','查看验收要求和截止时间 → 开始或继续任务 → 上传成果并提交审核 → 等待结果；需要修改时按意见补交。'],task:['任务详情怎么用','先读任务描述与示例，确认要交什么。进行中可补充成果材料，再提交审核。待审核时等待审核人处理；通过后查看成绩与总结。'],loans:['借用与归还','搜索设备并选择 → 填写用途与归还时间 → 等待审批 → 联系领取并确认发放 → 归还实物、申请归还 → 等待验收。'],levels:['开始技能挑战','先选技能方向，所有开放关卡均可直接上传，无需先通过上一关；连线仅供学习顺序参考。阅读题目与评分标准，提交说明、图片、视频或工程包。结果在站内通知中查看，未通过可按意见补交。'],forum:['在社区交流','选择提问、作品或经验模板，写清背景、现象与希望获得的帮助。支持Markdown、图片、视频和Mermaid图表；互动不增加积分。'],seats:['实验室大厅','正式成员现场扫码签到后，才能出现在座位上；点空位移动。离开时签退。考核人员以参观和了解环境为主，无需签到。'],notifications:['分清通知和待办','通知告诉你发生了什么；标为已读不会完成任务、签退或归还。点击具体记录查看当前状态，再按下一步操作。'],competitions:['了解比赛安排','查看报名截止时间、参赛要求和负责人。报名方式以比赛的官方通知为准；页面显示赛程不代表你已报名。'],profile:['维护资料与状态','完善研究方向和邮箱，便于协作和接收通知。工作状态与签到状态分别记录。API令牌位于高级功能，日常使用无需配置。'],leaves:['提交请假申请','填写起止时间与原因后等待审批。通过后仅在对应时段生效；原因与审批意见按原有权限可见。'],'my-assessment':['推进入组考核','管理员确认领板后开始考核计时。关卡按实际分数评分，通关积分按平台规则结算；是否加入实验室以最终审核结果为准。']};
function memberHelp(){const help=MEMBER_HELP[view]||['使用帮助','从首页找到当前待办和申请进度；不确定下一步时，可以联系老师或负责人确认。'];modal('使用帮助 · '+help[0],`<p class="mu-help-lead">${help[1]}</p><div class="mu-help-links">${memberLink('dashboard','回到我的首页','grid')}${me()?.role!=='assess'&&memberCanView('checkins')?memberAction('查看现场扫码说明','scan','','pin'):''}${memberAction('联系老师或负责人','contact','','user')}${can('action:forum.write')?memberAction('带着当前问题去求助','context-help','','chat'):''}</div><details class="mu-help-topics"><summary>查看其他功能说明</summary>${Object.entries(MEMBER_HELP).filter(([id])=>memberCanView(id)).map(([,v])=>`<h3>${v[0]}</h3><p>${v[1]}</p>`).join('')}</details>`,'',null);}
function memberForumTemplate(kind,context=''){
  requirePermission(memberCanView('forum')&&can('action:forum.write'),'当前账号不能发布社区内容');
  const editing=view==='forum'&&FORUM.mode==='editor'&&FORUM.editor;go('forum');if(view!=='forum')return;document.querySelector('#modal')?.close();if(!editing)forumNew();
  const templates={question:['问题求助','## 我在做什么\n\n\n## 遇到的现象\n\n\n## 已经尝试的方法\n\n\n## 希望得到的帮助\n\n'],work:['作品展示','## 作品目标\n\n\n## 实现思路\n\n\n## 演示与测试结果\n\n\n## 下一步改进\n\n'],note:['技术交流','## 这次学到了什么\n\n\n## 关键步骤\n\n\n## 踩过的坑\n\n\n## 可复现的资料\n\n']};
  const selected=templates[kind]||templates.question;
  if((FORUM.editor.body?.trim()||FORUM.editor.media?.length)&&!confirm('已有编辑内容。插入模板将替换正文，标题和附件会保留，是否继续？'))return;
  FORUM.editor.category=selected[0];FORUM.editor.body=(context?'关联内容：'+context+'\n\n':'')+selected[1];forumSaveDraft();forumRender();forumPreview();
}
function memberTaskGuidance(task,editable=true){const status=task.status;const info=status==='submitted'?['成果已提交，等待审核',`由${task.reviewerName||'指定审核人或有权限的老师'}检查验收。结果会在通知中心出现，暂时无需重复提交。`]:status==='done'?['任务已完成','可以查看审核意见和成绩，并补充完成总结，留下可复现的经验。']:status==='todo'?(editable?['先确认要求，再开始任务','阅读描述和示例；不清楚验收标准时先联系负责人。准备开始后将任务推进到进行中。']:['按要求准备成果，再提交审核','你可以直接提交本人的成果，无需先调整任务状态。不清楚验收标准时请联系负责人。']):['正在推进，准备提交成果',task.reviewOpinion?'请按审核意见修改，补充证据后重新提交。':'补充完成说明、必要的图片或视频，确认满足要求后提交审核。'];return `<div class="mu-state-note"><strong>${info[0]}</strong><p>${esc(info[1])}</p>${task.reviewOpinion?`<p>审核意见：${esc(task.reviewOpinion)}</p>`:''}${can('action:forum.write')?memberAction('带着任务去求助','context-help','task:'+task.id,'chat'):''}</div>`;}
function memberProfilePage(){const u=me(),today=memberToday();return `<div class="mu-page">${heading('我的资料','让伙伴认识你，也让任务通知和协作更顺畅。',memberAction('使用帮助','help','','chat'),'PROFILE / 我的资料')}<section class="panel mu-home-panel"><div class="row">${avatar(u)}<div><h2>${esc(u.name)}</h2><p class="muted small">${esc(roleLabel(u))}${u.group?' · '+esc(u.group):''}</p></div></div>${details([['学号 / 工号',u.number],['登录账号',u.username],['研究方向',u.direction||'尚未填写'],['邮箱',u.email||'尚未填写'],['联系方式',u.contact||'尚未填写'],['状态备注',u.note||'暂无'],['今日到场',today.label]])}<div class="controls-wrap">${can('action:profile.edit')||u.mustCompleteProfile?btn(`${icon('edit')} 编辑个人资料`,'profile-edit','primary'):''}${btn(`${icon('shield')} 修改密码`,'change-password')}${can('action:profile.status')?btn(`${icon('user')} 更新工作状态`,'status'):''}</div><p class="privacy-note">工作状态用于告诉伙伴你是否方便协作；到场与离开以扫码签到、签退为准。邮件是否接收由成员通知设置决定。</p></section><section class="panel mu-home-panel"><div class="mu-section-head"><h2>我的常用记录</h2></div><div class="mu-shortcuts">${memberLink('tasks','我的任务','task')}${memberLink('loans','设备借用','box')}${memberLink('leaves','我的请假','calendar')}${memberLink('checkins','到场记录','pin')}${memberLink('leaderboard','成长积分','trophy')}${memberLink('forum','实验室社区','chat')}</div></section>${can('action:token.manage')?`<details class="mu-advanced" id="mu-advanced-profile" ${MEMBERUX.advanced?'open':''}><summary>高级功能 · 外部工具与API令牌（日常使用无需配置）</summary><div>${MEMBERUX.advanced?tokensPanel():''}</div></details>`:''}</div>`;}
document.addEventListener('toggle',event=>{if(event.target.id!=='mu-advanced-profile')return;const open=event.target.open;if(open===MEMBERUX.advanced)return;MEMBERUX.advanced=open;if(open)event.target.querySelector('div').innerHTML=tokensPanel();},true);
function memberLoanSave(){const s=MEMBERUX.loan;if(!s)return;try{sessionStorage.setItem('lab.member.loan:'+sessionId,JSON.stringify({...s,selected:[...s.selected],saving:false}));}catch(e){}}
function memberLoanStart(preselected=''){
  requirePermission(can('action:loan.create'),'当前账号没有借用申请权限');
  if(!MEMBERUX.loan){try{const draft=JSON.parse(sessionStorage.getItem('lab.member.loan:'+sessionId)||'null');if(draft&&Array.isArray(draft.selected)&&[1,2,3].includes(draft.step))MEMBERUX.loan={...draft,selected:new Set(draft.selected),saving:false};}catch(e){}}
  if(!MEMBERUX.loan)MEMBERUX.loan={step:1,selected:new Set(),q:'',category:'',project:'',purpose:'',due:inputDate(date(7,18)),createdId:'',saving:false};
  if(preselected){MEMBERUX.loan.selected.add(preselected);MEMBERUX.loan.step=1;}
  memberLoanShow();
}
function memberLoanRows(){
  const s=MEMBERUX.loan;return withRenderIndexes(()=>(db.assets||[]).filter(a=>assetStatus(a)==='空闲'&&(!s.category||a.category===s.category)&&(!s.q||[a.name,a.model,a.category,a.spec,a.location,a.id].join(' ').toLowerCase().includes(s.q.toLowerCase()))));
}
function memberLoanCatalog(rows=memberLoanRows()){
  const s=MEMBERUX.loan;
  const card=a=>`<label class="mu-loan-option"><input type="checkbox" name="assetIds" value="${esc(a.id)}" ${s.selected.has(a.id)?'checked':''}><span><strong>${esc(a.name)}</strong><small>${esc(a.model||'型号未补充')} · ${esc(a.id)} · ${esc(a.category)}</small><em>${esc(a.spec||'查看型号与用途，确认适合当前实验。')}</em><small>存放位置：${esc(a.location||'领取时与负责人确认')}</small></span></label>`;
  const grouped=new Map();
  for (const a of rows) {
    const key=JSON.stringify([a.name,a.model,a.location]);
    if (!grouped.has(key)) grouped.set(key,[]);
    grouped.get(key).push(a);
  }
  return [...grouped.values()].map(items=>{
    if (items.length<3) return items.map(card).join('');
    const a=items[0];
    const open=items.some(item=>s.selected.has(item.id)) || s.q;
    return `<details class="loan-similar" ${open?'open':''}><summary>${esc(a.name)} · ${items.length} 件可借<small>${esc([a.model,a.location].filter(Boolean).join(' · '))}</small></summary>${items.map(card).join('')}</details>`;
  }).join('')||'<div class="mu-empty"><strong>没有匹配的可用设备</strong><p>试试型号、名称或其他分类；已借出的设备不会出现在这里。</p></div>';}
function memberLoanFilter(){const rows=memberLoanRows();const catalog=document.querySelector('#mu-loan-catalog');if(catalog)catalog.innerHTML=memberLoanCatalog(rows);const count=document.querySelector('#mu-loan-count');if(count)count.textContent=`找到 ${rows.length} 件可用设备 · 已选择 ${MEMBERUX.loan.selected.size} 件`;memberLoanSave();}
function memberLoanShow(){
  const s=MEMBERUX.loan;if(!s)return;memberLoanSave();const current=document.querySelector('#modal');if(current?.open){if(!current.querySelector('[data-member-loan]')&&!uxConfirmClose())return;current.close();}
  const stages=`<div class="mu-loan-stage">${['选择设备','填写用途','核对提交'].map((x,i)=>i+1===s.step?`<strong>${i+1}. ${x}</strong>`:`<span>${i+1}. ${x}</span>`).join('')}</div>`;
  const selection=[...s.selected].map(id=>asset(id)).filter(Boolean);
  let body='';
  if(s.step===1){const rows=memberLoanRows();const categories=withRenderIndexes(()=>[...new Set((db.assets||[]).filter(a=>assetStatus(a)==='空闲').map(a=>a.category))]);body=`<p class="mu-help-lead">搜索名称、型号或用途，选择本次需要借用的具体设备。审批通过并发放后才算借到。</p><div class="mu-loan-search"><input type="search" id="mu-loan-search" aria-label="搜索可借设备" placeholder="例如：ESP32、温湿度、电机…" value="${esc(s.q)}"><select id="mu-loan-category" aria-label="设备分类">${options(categories.map(c=>[c,c]),s.category,'全部分类')}</select></div><p id="mu-loan-count" class="mu-loan-count">找到 ${rows.length} 件可用设备 · 已选择 ${s.selected.size} 件</p><div id="mu-loan-catalog" class="mu-loan-catalog">${memberLoanCatalog(rows)}</div><p class="privacy-note">同型号的多个编号代表不同实物。切换筛选不会丢失已选设备。</p>`;}
  if(s.step===2)body=`<div class="mu-loan-summary">已选 ${selection.length} 件：${selection.map(a=>esc(a.name)+'（'+esc(a.id)+'）').join('、')}</div><div class="mu-loan-fields form-grid">${field('关联项目（选填）','project',s.project,'text','maxlength="60" placeholder="例如：循迹小车"')}${field('预计归还时间 *','due',s.due,'datetime-local','required')}${area('借用用途 *','purpose',s.purpose,'required maxlength="300" placeholder="例如：测试温湿度采集与Wi-Fi上报，预计使用两天"')}</div><p class="privacy-note">如不清楚设备能否满足需求，先联系老师或负责人确认，避免重复申请。</p>`;
  if(s.step===3)body=`<div class="mu-loan-review"><div><small>借用设备</small>${selection.map(a=>`${esc(a.name)} · ${esc(a.model||a.id)}<br><small>存放位置：${esc(a.location||'领取时确认')}</small>`).join('')}</div><div><small>预计归还</small>${esc(new Date(s.due).toLocaleString('zh-CN'))}</div><div><small>用途${s.project?' / 项目':''}</small>${esc(s.purpose)}${s.project?'<br>'+esc(s.project):''}</div></div><div class="notice">提交后等待老师或负责人审批。通过后联系领取，实际发放后才会显示“使用中”。</div><label class="check-label"><input type="checkbox" name="loanConfirm" required style="width:auto"> 我已核对设备和归还时间，并会在领取前等待审批。</label>`;
  modal('借用设备 · 第 '+s.step+' / 3 步',`<div data-member-loan="${s.step}">${stages}${body}</div>`,s.step===3?(s.createdId?'恢复申请进度':'确认提交申请'):'下一步',async f=>{
    if(s.step===1){requirePermission(s.selected.size,'请先选择至少一件设备');s.step=2;memberLoanShow();return;}
    if(s.step===2){s.project=String(f.get('project')||'').trim();s.purpose=String(f.get('purpose')||'').trim();s.due=String(f.get('due')||'');requirePermission(s.purpose,'请填写借用用途');requirePermission(Number.isFinite(Date.parse(s.due))&&Date.parse(s.due)>serverNow().getTime(),'预计归还时间需要晚于现在');s.step=3;memberLoanShow();return;}
    requirePermission(f.get('loanConfirm'),'请先核对并勾选确认');if(s.saving)return;s.saving=true;
    try{
      const data={assetIds:[...s.selected],project:s.project,purpose:s.purpose,due:new Date(s.due).toISOString()};
      if(!s.createdId){requirePermission(data.assetIds.every(id=>asset(id)&&assetStatus(asset(id))==='空闲'),'所选设备状态已变化，请返回第一步重新选择');requirePermission(!(db.loans||[]).some(l=>l.memberId===me().id&&['待审批','待发放'].includes(l.status)&&l.assetIds.some(id=>s.selected.has(id))),'其中有设备已在你的待审批或待领取申请中，请先查看借用记录');
        if(CONFIG.mode==='api'){const response=await API.request('/loans',{method:'POST',body:JSON.stringify(data)});s.createdId=response.id;memberLoanSave();}else{s.createdId=uid('BR');await API.mutate('/loans',data,()=>db.loans.push({...data,id:s.createdId,memberId:me().id,status:'待审批',created:new Date().toISOString()}));}}
      if(CONFIG.mode==='api')await API.load();const id=s.createdId;MEMBERUX.loan=null;sessionStorage.removeItem('lab.member.loan:'+sessionId);document.querySelector('#modal')?.close();render();
      const loan=(db.loans||[]).find(l=>l.id===id);modal('借用申请已提交',`${loan?memberLoanProgress(loan):'<div class="mu-process"><strong>申请已提交，等待老师或负责人审批</strong><p>在“借用设备”中查看进度；不要重复提交同一申请。</p></div>'}<p class="muted small">借用单号：${esc(id)}</p>`,'',null,memberAction('查看这份申请','record','loan:'+id,'arrow')+memberLink('loans','我的借用记录','history'));
    }catch(error){if(!error.status&&!s.createdId)error.message+='；若连接中断，请先在借用记录核对是否已提交，避免重复申请。';throw error;}finally{s.saving=false;memberLoanSave();}
  },s.step>1&&!s.createdId?memberAction('上一步','loan-back','','arrowleft'):'');
}
document.addEventListener('input',event=>{
  const s=MEMBERUX.loan;if(!s||!event.target.closest?.('[data-member-loan]'))return;
  if(event.target.id==='mu-loan-search'){s.q=event.target.value;memberLoanFilter();}
  if(['project','purpose','due'].includes(event.target.name)){s[event.target.name]=event.target.value;memberLoanSave();}
});
document.addEventListener('change',event=>{
  const s=MEMBERUX.loan;if(!s||!event.target.closest?.('[data-member-loan]'))return;
  if(event.target.id==='mu-loan-category'){s.category=event.target.value;memberLoanFilter();}
  if(event.target.name==='assetIds'){event.target.checked?s.selected.add(event.target.value):s.selected.delete(event.target.value);const count=document.querySelector('#mu-loan-count');if(count)count.textContent=`找到 ${memberLoanRows().length} 件可用设备 · 已选择 ${s.selected.size} 件`;memberLoanSave();}
});
window.MEMBERUX_ACTIONS={
  'memberux-refresh':()=>memberRefresh(true),
  'memberux-scan':memberScanHelp,'memberux-help':memberHelp,'memberux-contact':memberContact,
  'memberux-guide':()=>{try{localStorage.removeItem('lab.member.guide:'+sessionId);}catch(e){}render();},
  'memberux-guide-dismiss':()=>{try{localStorage.setItem('lab.member.guide:'+sessionId,'hidden');}catch(e){}render();},
  'memberux-todo':openTodoByKey,
  'memberux-record':id=>{const [type,...rest]=id.split(':');return uxOpenTarget({type,id:rest.join(':')});},
  'memberux-level':id=>{requirePermission(memberCanView('levels'));go('levels');return levelOpen(id);},
  'memberux-template':id=>memberForumTemplate(id),
  'memberux-task-start':async id=>{const t=(db.tasks||[]).find(t=>t.id===id);requirePermission(t&&t.status==='todo'&&(t.assigneeId===me().id||!!(t.groupId&&(db.groups||[]).find(g=>g.id===t.groupId)?.members?.includes(me().id))),'当前任务不能由你开始');await API.mutate('/tasks/'+id+'/update',{status:'doing'},()=>{t.status='doing';});_taskDetailCache=null;uxNavigate('task/'+id);},
  'memberux-loan-back':()=>{if(MEMBERUX.loan&&!MEMBERUX.loan.saving){MEMBERUX.loan.step=Math.max(1,MEMBERUX.loan.step-1);memberLoanShow();}},
  'memberux-context-help':id=>{const current=id||((view==='task'?'task:':'')+routeParam);const [type,...rest]=current.split(':');const key=rest.join(':');const item=type==='task'?(db.tasks||[]).find(t=>t.id===key):type==='level'?(db.levels||[]).find(l=>l.id===key):null;memberForumTemplate('question',item?`${item.title}（${item.id}）\n${location.origin}/index.html#${type==='task'?'task/'+key:'levels'}`:memberLabel(view,pageTitle(view)));}
};
