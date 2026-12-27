'use strict';

const TASK_STATUSES = [
  ['todo', '待办'],
  ['doing', '进行中'],
  ['submitted', '待审核'],
  ['done', '已完成'],
];
const TASK_PRIORITIES = [
  ['low', '低'],
  ['normal', '普通'],
  ['high', '高'],
  ['urgent', '紧急'],
];
const TASK_VIEWS = [
  ['my', '我的任务'],
  ['board', '看板模式'],
  ['member', '按成员'],
  ['group', '按小组'],
  ['query', '查询'],
];
let taskViewMode = 'my';
let taskActiveMember = '';
let taskActiveGroup = '';
let taskQueryState = { q: '', status: '', priority: '', assignee: '', group: '', dueFrom: '', dueTo: '' };
let _boardExpanded = Object.create(null); // 看板列：展开到更多卡片
let _taskRowsExpanded = Object.create(null); // 成员/小组子列表：展开到更多
const BOARD_COL_LIMIT = typeof window !== 'undefined' && window.innerHeight < 740 ? 3 : 4;
const BOARD_COL_EXPAND = 8;

function taskPriorityColor(p) {
  return { low: '', normal: '', high: 'orange', urgent: 'red' }[p] || '';
}
function taskPriorityLabel(p) {
  return (TASK_PRIORITIES.find(([k]) => k === p) || ['', '普通'])[1];
}
function taskStatusLabel(s) {
  return (TASK_STATUSES.find(([k]) => k === s) || ['', s])[1];
}
function taskAssigneeName(id) {
  return member(id)?.name || '待分配';
}

function isSuperadmin() {
  const m = me();
  return !!(m && Array.isArray(m.roles) && m.roles.includes('superadmin'));
}

// 系统管理员不显示「我的任务」栏，默认全量看板
function taskViewsForUser() {
  if(typeof memberMode==='function'&&memberMode())return TASK_VIEWS.filter(([k])=>['my','group','query'].includes(k)).map(([k,label])=>[k,k==='group'?'我的小组':k==='query'?'查找可见任务':label]);
  return isSuperadmin() ? TASK_VIEWS.filter(([k]) => k !== 'my') : TASK_VIEWS;
}
function taskDefaultView() {
  return isSuperadmin() ? 'board' : 'my';
}

// 审核人：可选老师/负责人/系统管理员，默认系统管理员
function taskReviewerPool() {
  return (db.members || []).filter(
    (m) => m.active && (m.role === 'teacher' || m.role === 'manager' || (Array.isArray(m.roles) && m.roles.includes('superadmin'))),
  );
}
function taskDefaultReviewerId() {
  const pool = taskReviewerPool();
  const sup = pool.find((m) => Array.isArray(m.roles) && m.roles.includes('superadmin')) || pool.find((m) => m.role === 'superadmin');
  return sup ? sup.id : (pool[0]?.id || '');
}
function taskReviewerSelect(current = '') {
  const pool = taskReviewerPool();
  return selectField('审核人', 'reviewerId', [['', '不指定'], ...pool.map((m) => [m.id, m.name])], current || taskDefaultReviewerId());
}

function taskByStatus(status) {
  return (db.tasks || []).filter((t) => t.status === status);
}
function taskScope(){return (db.tasks||[]).filter(t=>taskViewMode==='my'?t.assigneeId===me()?.id:taskViewMode==='query'?matchTaskQuery(t):taskViewMode==='member'?!!taskActiveMember&&t.assigneeId===taskActiveMember:taskViewMode==='group'?!!taskActiveGroup&&t.groupId===taskActiveGroup:true);}

function tasksPage() {
  // 按当前登录身份修正默认栏（superadmin 无「我的任务」）
  if (!taskViewsForUser().some(([k]) => k === taskViewMode)) taskViewMode = taskDefaultView();
  if(taskViewMode==='group'&&memberMode()){const groups=(db.groups||[]).filter(g=>g.members?.includes(me()?.id));if(!groups.some(g=>g.id===taskActiveGroup))taskActiveGroup=groups[0]?.id||'';}
  const scoped=taskScope();
  const counts={todo:0,doing:0,submitted:0,done:0};
  for(const task of scoped)counts[task.status]=(counts[task.status]||0)+1;
  const total=scoped.length;
  const tabs = `<div class="view-tabs" role="tablist">${taskViewsForUser().map(
    ([k, label]) => `<button class="vt ${taskViewMode === k ? 'active' : ''}" data-action="task-view" data-id="${k}" role="tab" aria-selected="${taskViewMode === k}">${label}</button>`,
  ).join('')}</div>`;
  const createBtns = can('action:task.create')
    ? btn(`${icon('users')} 批量布置`, 'task-batch-new') + btn(`${icon('plus')} 新建任务`, 'task-new', 'primary')
    : '';
  const body =
    taskViewMode === 'my' ? myView(scoped) :
    taskViewMode === 'board' ? boardCols(scoped) :
    taskViewMode === 'member' ? memberView() :
    taskViewMode === 'group' ? groupView() : taskQueryView(scoped);
  UX.lists.tasks=scoped;
  const summary=total ? `${total} 件任务 · ${counts.done} 件已完成 · ${Math.round(percentage(counts.done,total))}% 完成率`
    : memberMode()?'查看任务要求、提交成果和审核结果。':'布置任务，跟进进度并审核成果。';
  return `<div class="page-fit task-workspace">${heading(memberMode()?'我的任务':'任务看板',summary,createBtns,'TASKS / 任务进度')}<section class="panel task-board">${tabs}${body}</section></div>`;
}

// ── 我的任务：仅看板列渲染自己负责的任务 ──

function myView(list=taskScope()) {
  if(!list.length)return `<div class="mu-empty">${icon('task')}<strong>当前没有分配给你的任务</strong><p>新任务会出现在这里。可以查看所属小组的任务，或联系负责人确认安排。</p><div class="controls-wrap">${memberAction('联系负责人','contact','','user')}${memberLink('levels','先学习一项技能','trophy')}</div></div>`;
  return boardCols(list);
}

let taskSection = {key:'',status:''};
function boardCols(list) {
  const byStatus=new Map(TASK_STATUSES.map(([key])=>[key,[]]));
  for(const item of list)byStatus.get(item.status)?.push(item);
  const key=sessionGeneration+':'+taskViewMode;
  const reviewReady=can('action:task.review') && byStatus.get('submitted').some(t=>
    t.assigneeId!==me()?.id && (!t.reviewerId || t.reviewerId===me()?.id));
  const first=reviewReady?'submitted':['doing','todo','submitted','done'].find(id=>byStatus.get(id).length) || 'todo';
  const selected=taskSection.key===key ? taskSection.status : first;
  const filters=TASK_STATUSES.map(([id,label])=>`<button type="button" data-action="task-section" data-id="${id}"
    aria-pressed="${id===selected}">${label}<span>${byStatus.get(id).length}</span></button>`).join('');
  return `<nav class="task-switch" aria-label="按状态查看任务">${filters}</nav><div class="task-board-cols">${
    TASK_STATUSES.map(([status, label]) => {
      const col=byStatus.get(status);
      const updated=new Map(col.map(t=>[t,Date.parse(t.updated)||0]));
      col.sort((a,b)=>updated.get(b)-updated.get(a));
      const limit=Number(_boardExpanded[status]) || BOARD_COL_LIMIT;
      const shown=col.slice(0,limit), hidden=col.length-shown.length;
      const more=col.length>BOARD_COL_LIMIT ? `<button class="task-col-more" data-action="task-col-more"
        data-id="${status}" data-limit="${hidden?limit+BOARD_COL_EXPAND:0}">${hidden?`加载更多 · 还剩 ${hidden} 件`:'收起'}</button>`:'';
      return `<div class="task-col${selected===status?' is-current':''}" data-status="${status}">
        <div class="task-col-head"><strong>${label}</strong><small>${col.length} 件</small></div>
        <div class="task-col-body">${shown.map(taskCard).join('') || empty(`暂无${label}任务`,({todo:'新分配的任务会显示在这里。',doing:'开始处理后，在这里跟进进度。',submitted:'已提交的成果会在这里等待审核。',done:'在这里回顾已完成的任务。'})[status])}</div>${more}</div>`;
    }).join('')
  }</div>`;
}
function boardView(){return boardCols(db.tasks||[]);}

function taskCanDelete(t) {
  if (!can('action:task.delete') || ['submitted','done'].includes(t.status)) return false;
  return t.canDelete ?? (t.creatorId===me()?.id || isSuperadmin() || ['teacher','manager'].includes(me()?.role));
}
function taskCanAttach(t, editable) {
  if (!can('action:task.attachment')) return false;
  return t.canAttach ?? (editable || t.creatorId===me()?.id || t.assigneeId===me()?.id);
}
function taskCard(t) {
  const g = t.groupName ? `<span class="small muted">${icon('users')} ${esc(t.groupName)}</span>` : '';
  const mine = t.assigneeId === me()?.id;
  const groupMine=!!(t.groupId&&(db.groups||[]).find(g=>g.id===t.groupId)?.members?.includes(me()?.id));
  const canEdit=can('action:task.update')||groupMine;
  const canSubmit = (mine||groupMine||can('action:task.update')) && ['todo','doing'].includes(t.status);
  const canReview = can('action:task.review') && t.status === 'submitted'&&t.assigneeId!==me()?.id&&(!t.reviewerId||t.reviewerId===me()?.id);
  const flow = `${canSubmit ? recordButton('提交成果', 'task-submit', t.id) : ''}${canReview ? recordButton('审核', 'task-review', t.id) : ''}`;
  return `<article class="task-card" data-id="${esc(t.id)}"><div class="row between"><span class="mono" style="font-size:11px;color:var(--muted)">${esc(t.id)}</span><span class="badge ${taskPriorityColor(t.priority)}">${taskPriorityLabel(t.priority)}</span></div><h4>${esc(t.title)}${messageTargetBadge('task',t.id)}</h4>${t.description ? `<p class="muted small" style="line-height:1.6">${esc(t.description)}</p>` : ''}<div class="row between" style="margin-top:10px"><span class="small muted">${icon('users')} ${esc(taskAssigneeName(t.assigneeId))}</span>${t.due ? `<span class="small muted">${icon('clock')} ${fmt(t.due, true)}</span>` : ''}</div>${t.reviewerName ? `<div class="small muted" style="margin-top:8px">${icon('shield')} 审核人 · ${esc(t.reviewerName)}</div>` : ''}${g ? `<div class="task-card-group">${icon('users')} ${esc(t.groupName)}</div>` : ''}<div class="task-card-foot">${flow}${recordButton('详情', 'task-detail', t.id)}${canEdit&&t.status!=='submitted'?recordButton('调整状态','task-move',t.id)+recordButton('编辑','task-edit',t.id):''}${taskCanDelete(t)?recordButton('删除','task-delete',t.id):''}</div></article>`;
}

// ── 按成员视图 ──

function _taskCountBy(fn) {
  const counts = new Map();
  for (const t of db.tasks || []) {
    const key = fn(t);
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function memberView() {
  const counts = _taskCountBy((t) => t.assigneeId);
  const list = db.members
    .filter((m) => m.active)
    .map((m) => ({ m, n: counts.get(m.id) || 0 }))
    .sort((a, b) => b.n - a.n);
  const p = paginate(list, 12);
  const cards = p.rows
    .map(
      ({ m, n }) =>
        `<button class="member-task-card ${taskActiveMember === m.id ? 'active' : ''}" data-action="task-member" data-id="${m.id}">${avatar(m)}<strong>${esc(m.name)}</strong><small>${n} 件任务</small>${n ? `<b class="count-chip">${n}</b>` : ''}</button>`,
    )
    .join('');
  const active = taskActiveMember ? member(taskActiveMember) : null;
  const rows = active ? memberTaskRows(active) : '';
  return `<div class="member-task-grid">${cards || empty('暂无成员', '先创建成员账号。')}</div>${p.footer}${rows}`;
}

function memberTaskRows(m, label = `「${m.name}」的任务`) {
  const list = (db.tasks || [])
    .filter((t) => t.assigneeId === m.id)
    .sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
  const limit = _taskRowsExpanded[m.id] ? 10 : 4;
  const shown = list.slice(0, limit);
  const hidden = list.length - shown.length;
  const more = hidden > 0 ? `<button class="task-col-more" data-action="task-rows-more" data-id="${m.id}">还有 ${hidden} 件 · ${_taskRowsExpanded[m.id] ? '收起' : '展开'}</button>` : '';
  return `<div class="sub-view"><div class="sub-head"><strong>${esc(label)}</strong><small>${list.length} 件</small><button class="text-btn" data-action="task-clear" data-id="">收起</button></div><div class="member-task-list">${shown.map(taskMiniRow).join('') || empty('暂无任务', '给这位成员指派一个任务吧。')}</div>${more}</div>`;
}

// ── 按小组视图 ──

function groupView() {
  const counts = _taskCountBy((t) => t.groupId);
  const groups = (db.groups || []).filter(g=>!memberMode()||g.members?.includes(me()?.id));
  const p = paginate(groups, 8);
  const cards = p.rows
    .map((g) => {
      const n = counts.get(g.id) || 0;
      return `<button class="group-task-card ${taskActiveGroup === g.id ? 'active' : ''}" data-action="task-group" data-id="${g.id}"><span class="group-avatar">${icon('users')}</span><div><strong>${esc(g.name)}</strong><small>${g.memberCount} 人 · ${n} 件任务</small></div>${n ? `<b class="count-chip">${n}</b>` : ''}</button>`;
    })
    .join('');
  const active = taskActiveGroup ? (db.groups || []).find((g) => g.id === taskActiveGroup) : null;
  let rows = '';
  if (active) {
    const list = (db.tasks || []).filter((t) => t.groupId === active.id).sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
    const limit = _taskRowsExpanded['g:' + active.id] ? 10 : 4;
    const shown = list.slice(0, limit);
    const hidden = list.length - shown.length;
    const more = hidden > 0 ? `<button class="task-col-more" data-action="task-rows-more" data-id="g:${active.id}">还有 ${hidden} 件 · ${_taskRowsExpanded['g:' + active.id] ? '收起' : '展开'}</button>` : '';
    rows = `<div class="sub-view"><div class="sub-head"><strong>「${esc(active.name)}」的任务</strong><small>${list.length} 件</small><button class="text-btn" data-action="task-clear" data-id="">收起</button></div><div class="member-task-list">${shown.map(taskMiniRow).join('') || empty('暂无小组任务', memberMode()?'当前小组没有可见任务，请与负责人确认安排。':'新建任务时可指派给小组。')}</div>${more}<p class="privacy-note">小组任务的本组成员均可推进完成。</p></div>`;
  }
  return `<div class="member-task-grid">${cards || empty('暂未加入小组', memberMode()?'需要小组协作时，请联系负责人安排加入。':'可在小组管理中创建小组并分配成员。')}</div>${p.footer}${rows}`;
}

function taskMiniRow(t) {
  return `<div class="todo"><span class="todo-icon ${t.status === 'done' ? '' : 'orange'}">${icon(t.status === 'done' ? 'check' : 'clock')}</span><div>${messageTargetBadge('task',t.id)}${stack(t.title, `${t.id}${t.assigneeId ? ' · ' + taskAssigneeName(t.assigneeId) : ''}${t.due ? ' · 截止 ' + fmt(t.due) : ''}`)}</div><div class="row" style="gap:6px">${t.score ? `<span class="score-chip">${t.score}/5</span>` : ''}${badge(taskStatusLabel(t.status))}${recordButton('查看', 'task-detail', t.id)}</div></div>`;
}

// ── 任务详情页（#task/TASK-xxx） ──

let _taskDetailCache = null;
let _taskDetailPending = false;
let _taskDetailRequest = null;

function ensureTaskDetail(tid) {
  if (_taskDetailCache?.task?.id === tid) return Promise.resolve(true);
  const generation=sessionGeneration;
  if (_taskDetailRequest?.id===tid && _taskDetailRequest.generation===generation) return _taskDetailRequest.promise;
  const request={id:tid,generation};
  _taskDetailRequest=request;
  _taskDetailCache = null;
  _taskDetailPending = true;
  request.promise=Promise.resolve().then(async () => {
    if (CONFIG.mode === 'api') {
      return API.request(`/tasks/${encodeURIComponent(tid)}/detail`);
    } else {
      const t = (db.tasks || []).find((x) => x.id === tid);
      return t
        ? {
            task: {
              ...t,
              attachments: t.attachments || [],
              assigneeName: taskAssigneeName(t.assigneeId),
              groupName: (db.groups || []).find((g) => g.id === t.groupId)?.name || '',
            },
            editable:
              can('action:task.update') ||
              !!(t.groupId && (db.groups || []).find((g) => g.id === t.groupId)?.members?.includes(me().id)),
            logs: visibleLogs().filter((l) => l.text && l.text.includes(tid)),
          }
        : { task: null, error: '任务不存在或已被删除。' };
    }
  }).catch(err => ({task:null,error:err.message})).then(data => {
    if (_taskDetailRequest!==request || generation!==sessionGeneration) return false;
    _taskDetailCache = {...data, requestedId:tid};
    _taskDetailPending = false;
    _taskDetailRequest = null;
    if (view==='task' && routeParam===tid) render();
    return data.task?.id===tid;
  });
  return request.promise;
}

function _taskDueText(t) {
  if (!t.due) return { text: '无截止时间', ok: true };
  const diff = Date.parse(t.due) - Date.now();
  if (t.status === 'done') return { text: `${fmt(t.due, true)} 截止`, ok: true };
  if (diff <= 0) return { text: `已于 ${fmt(t.due, true)} 截止 · 逾期`, ok: false };
  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  if (days > 0) return { text: `还剩 ${days} 天 ${hours} 小时`, ok: true };
  return { text: `还剩 ${hours} 小时 ${Math.floor((diff % 3600000) / 60000)} 分`, ok: true };
}

function _mediaUrl(a) {
  return (a.url || '').startsWith('/') ? a.url : '/' + a.url;
}
function _isImage(a) {
  return /\.(jpg|jpeg|png|gif|webp|avif)$/i.test(a.name || a.url || '');
}
function _isVideo(a) {
  return /\.(mp4|mov)$/i.test(a.name || a.url || '');
}

// 媒体墙：任务详情核心区 —— 图片网格（点击放大）+ 视频内嵌直接播放
function taskMediaWall(task, editable) {
  const atts = task.attachments || [];
  const videos = atts.filter(_isVideo);
  const images = atts.filter(_isImage);
  const other = atts.filter((a) => !_isVideo(a) && !_isImage(a));
  const uploadBtn = taskCanAttach(task, editable)
    ? btn(`${icon('plus')} 上传图片/视频`, 'task-attachment', 'primary', `data-id="${esc(task.id)}"`)
    : '';
  if (!atts.length) return '';
  const videoHtml = videos
    .map((v) => `<div class="media-video"><video src="${esc(_mediaUrl(v))}" controls preload="none" playsinline></video><small>${esc(v.name)}</small></div>`)
    .join('');
  const imgHtml = images
    .map((a) => `<button class="media-img" data-action="task-lightbox" data-url="${esc(_mediaUrl(a))}" title="${esc(a.name)}" >${uxThumbnail(_mediaUrl(a),a.name||'成果图片')}</button>`)
    .join('');
  const otherHtml = other
    .map((a) => `<a class="att-card att-file" href="${esc(_mediaUrl(a))}" target="_blank" rel="noopener">${icon('file')}<small>${esc(a.name)}</small></a>`)
    .join('');
  return `<section class="panel media-wall"><div class="panel-head"><div><h2>媒体墙</h2><p>${videos.length} 个视频 · ${images.length} 张图片${other.length ? ` · ${other.length} 个文件` : ''}，视频直接播放、图片点击放大</p></div>${uploadBtn}</div><div class="media-scroll">${videoHtml ? `<div class="media-videos">${videoHtml}</div>` : ''}${imgHtml ? `<div class="media-imgs">${imgHtml}</div>` : ''}${otherHtml ? `<div class="media-others">${otherHtml}</div>` : ''}</div></section>`;
}

// 任务示例图/示例视频（发布者提供）：展示与上传
function taskMediaGallery(task, editable) {
  const media = task.media || [];
  const imgs = media.filter(_isImage);
  const vids = media.filter(_isVideo);
  if (!media.length && !editable) return '';
  const upload = editable ? btn(`${icon('plus')} 上传示例`, 'task-image', '', `data-id="${esc(task.id)}"`) : '';
  const thumbs = imgs.map((m) => `<button class="media-img" data-action="task-lightbox" data-url="${esc(_mediaUrl(m))}" title="${esc(m.name)}" >${uxThumbnail(_mediaUrl(m),m.name||'任务示例')}</button>`).join('');
  const vh = vids.map((m) => `<div class="media-video"><video src="${esc(_mediaUrl(m))}" controls preload="none" playsinline style="height:96px"></video></div>`).join('');
  return `<section class="panel task-media-gallery"><div class="panel-head"><div><h2>任务示例</h2><p>任务示意图 / 发布者提供的示例（点击放大）</p></div>${upload}</div><div class="media-scroll">${thumbs}${vh}</div></section>`;
}

function taskLightbox(url) {
  const u = (url || '').startsWith('/') ? url : '/' + url;
  modal('媒体预览', `<div class="lightbox"><img src="${esc(u)}" alt="任务媒体"></div>`, '', null, '');
}

let taskDetailTabId='';
function taskMaterials(task,editable) {
  const hasExamples=!!task.media?.length, hasFiles=!!task.attachments?.length;
  const addExample=editable && !hasExamples?btn('上传示例','task-image','',`data-id="${esc(task.id)}"`):'';
  const addFile=taskCanAttach(task,editable) && !hasFiles?btn('添加材料','task-attachment','',`data-id="${esc(task.id)}"`):'';
  const controls=addExample||addFile?`<div class="task-material-actions"><span>任务材料</span>${addExample}${addFile}</div>`:'';
  return controls+(hasExamples?taskMediaGallery(task,editable):'')+(hasFiles?taskMediaWall(task,editable):'');
}
function taskDetailPage(tid) {
  const head = `${heading(memberMode()?'任务详情':`<span class="mono" style="font-size:15px;font-weight:500;color:var(--muted)">${esc(tid)}</span>`, memberMode()?'查看要求、准备成果，再跟进审核结果。':'', btn(memberMode()?'返回我的任务':'返回任务看板', 'nav', '', 'data-view="tasks"'), 'TASK / 任务详情')}`;
  if (!tid) return head + empty('任务不存在', '返回任务看板选择其他任务。');
  if(_taskDetailCache?.error && _taskDetailCache.requestedId===tid)return head+empty('任务暂不可用',_taskDetailCache.error)+btn('重试','ux-task-retry','',`data-id="${esc(tid)}"`);
  if (!_taskDetailCache || _taskDetailCache.task?.id !== tid || _taskDetailPending) {
    if (!_taskDetailCache || _taskDetailCache.task?.id !== tid) ensureTaskDetail(tid);
    return head + `<section class="panel"><div class="empty">${icon('clock')}加载中…</div></section>`;
  }
  const { task, editable, logs, error } = _taskDetailCache;
  if (!task) return head + empty('任务不存在', error || '可能已被删除，返回任务看板。');
  const due = _taskDueText(task);

  const scoreArea =
    task.status === 'done'
      ? task.score
        ? `<span class="score-chip" style="font-size:15px">${task.score}/5</span><small class="muted" style="margin-left:6px">已计入负责人积分</small>`
        : can('action:task.score')
          ? `<span class="score-picker">${[1, 2, 3, 4, 5].map((n) => `<button class="star" data-action="task-score" data-id="${esc(task.id)}:${n}" title="评 ${n} 分" aria-label="评 ${n} 分">${n}</button>`).join('')}<small class="muted" style="margin-left:4px">评分计入负责人积分</small></span>`
          : ''
      : '';
  const mine = task.assigneeId === me()?.id;
  const groupMine=!!(task.groupId&&(db.groups||[]).find(g=>g.id===task.groupId)?.members?.includes(me()?.id));
  const canSubmitWork=mine||groupMine||can('action:task.update');
  const submitBtn = canSubmitWork && (task.status === 'doing' || (task.status==='todo'&&(!memberMode()||!editable)))
    ? btn('提交成果', 'task-submit', 'primary', `data-id="${esc(task.id)}"`)
    : '';
  const reviewBtn = can('action:task.review') && task.status === 'submitted'&&!mine&&(!task.reviewerId||task.reviewerId===me()?.id)
    ? btn('审核', 'task-review', 'primary', `data-id="${esc(task.id)}"`)
    : '';
  // 待审核任务由审核决定去向，隐藏移动/编辑
  const canMoveEdit = editable && task.status !== 'submitted';
  const actions = (memberMode()&&(mine||groupMine)&&editable&&task.status==='todo'?memberAction('开始这个任务','task-start',task.id,'play','primary'):'') + submitBtn + reviewBtn + (canMoveEdit ? btn(memberMode()?'调整状态':'移动', 'task-move', '', `data-id="${esc(task.id)}"`) + btn('编辑', 'task-edit', '', `data-id="${esc(task.id)}"`) : '') +
    (taskCanDelete(task) ? btn('删除', 'task-delete', 'danger', `data-id="${esc(task.id)}"`) : '');
  const info = details([
    ['状态', taskStatusLabel(task.status)],
    ['优先级', taskPriorityLabel(task.priority)],
    ['负责人', taskAssigneeName(task.assigneeId)],
    ['小组', task.groupName || '—'],
    ['创建人', member(task.creatorId)?.name || '—'],
    ['截止时间', fmt(task.due, true)],
    ['审核人', task.reviewerName || '—'],
    ['提交时间', task.submittedAt ? fmt(task.submittedAt, true) : '—'],
    ['审核人（实审）', task.reviewedByName || '—'],
    ['审核时间', task.reviewedAt ? fmt(task.reviewedAt, true) : '—'],
    ['完成时间', task.completedAt ? fmt(task.completedAt, true) : '—'],
    ['创建时间', fmt(task.created, true)],
  ]);
  const subPanel = () => `<section class="panel"><div class="panel-head"><div><h2>提交与审核</h2><p>负责人提交的作业与老师审核结果</p></div></div><div class="panel-body">${task.submission ? `<div class="field"><label>提交内容</label><p class="note-text">${esc(task.submission).replace(/\n/g, '<br>')}</p></div>` : `<p class="muted small">${task.status === 'submitted' ? '已提交，等待老师审核。' : '尚未提交作业，负责人可在进行中提交。'}</p>`}${task.reviewOpinion ? `<div class="field" style="margin-top:14px"><label>审核意见</label><p class="note-text">${esc(task.reviewOpinion).replace(/\n/g, '<br>')}</p></div>` : ''}${task.reviewedByName ? `<p class="muted small" style="margin-top:14px">审核人：${esc(task.reviewedByName)}${task.reviewedAt ? ' · ' + fmt(task.reviewedAt, true) : ''}</p>` : ''}</div></section>`;
  const notePanel = () => `<section class="panel"><div class="panel-head"><div><h2>完成总结</h2><p>完成情况、成果与遗留问题</p></div>${editable ? btn(task.completionNote ? '编辑' : '填写总结', 'task-note', '', `data-id="${esc(task.id)}"`) : ''}</div><div class="panel-body">${task.completionNote ? `<p class="note-text">${esc(task.completionNote).replace(/\n/g, '<br>')}</p>` : `<p class="muted small">${task.status === 'done' ? '已完成，可填写总结归档。' : '尚未填写，任务完成后补充。'}</p>`}</div></section>`;
  const logPanel = () => `<section class="panel"><div class="panel-head"><div><h2>操作时间线</h2><p>记录状态变化、成果提交和审核进度</p></div></div><div class="panel-body"><div class="full-log">${(logs || []).map((l) => `<div class="activity-item"><strong>${esc(l.actor || '系统')}</strong> · ${esc(l.text)}<small>${fmt(l.at, true)}</small></div>`).join('') || `<p class="muted small">还没有操作记录。后续的提交与审核会按时间显示在这里。</p>`}</div></div></section>`;
  if (taskDetailTabId !== tid) {
    taskDetailTabId=tid;
    delete UI_TAB_STATE['task-detail'];
  }
  const infoPanel = () => `<section class="panel"><div class="panel-head"><div><h2>基本信息</h2><p>任务关键字段一览</p></div></div><div class="panel-body">${info}</div></section>`;
  return `<div class="page-fit task-detail-page">${head}<section class="panel task-detail-head"><div class="row" style="gap:10px;flex-wrap:wrap">${badge(taskStatusLabel(task.status))}${badge(taskPriorityLabel(task.priority))}${scoreArea}</div><h1 style="font-size:22px;margin:12px 0 6px">${esc(task.title)}${messageViewed('task',task.id)}</h1><p class="muted small">${due.ok ? '' : `<b style="color:var(--red-400)">`}${task.due && due.ok && task.status!=='done'?esc(fmt(task.due,true))+' · ':''}${due.text}${due.ok ? '' : '</b>'}</p>${task.description ? `<p class="task-desc">${esc(task.description).replace(/\n/g, '<br>')}</p>` : ''}${memberMode()?memberTaskGuidance(task,editable):''}<div class="task-detail-actions">${actions}</div></section>${uiTab('task-detail', [
    ['info', '基本信息', infoPanel],
    ['sub', '提交与审核', subPanel],
    ['note', '总结', notePanel],
    ['log', '动态', logPanel],
  ], task.submission || task.reviewOpinion || task.status==='submitted'?'sub':task.status==='done'?'note':'info')}${taskMaterials(task,editable)}</div>`;
}

function taskNoteForm(tid) {
  const cache = _taskDetailCache;
  modal(
    '完成总结',
    `<div class="field"><label>总结内容（可填写完成情况、成果与遗留问题）</label><textarea name="completionNote" maxlength="2000" style="min-height:150px">${esc((cache?.task?.completionNote || ''))}</textarea></div>`,
    '保存',
    async (f) => {
      await API.request(`/tasks/${tid}/update`, { method: 'POST', body: JSON.stringify({ completionNote: f.get('completionNote') || '' }) });
      audit(`填写任务总结 · ${tid}`);
      await API.load();
      _taskDetailCache = null;
      document.querySelector('#modal')?.close();
      render();
      toast('完成总结已保存');
    },
  );
}

function taskAttachmentForm(tid) {
  const detail=_taskDetailCache;
  requirePermission(detail?.task?.id===tid && taskCanAttach(detail.task,detail.editable));
  modal(
    '上传任务材料',
    `<div class="notice">支持图片 / 视频 / 文档，单文件 ≤ 100MB，可按住 Ctrl 一次选多个。材料用于完成留档。</div><div class="field" style="margin-top:18px"><label>选择文件 *</label><input type="file" name="file" id="task-file" multiple accept=".jpg,.jpeg,.png,.gif,.webp,.avif,.mp4,.mov,.pdf,.zip,.rar,.7z,.doc,.docx,.txt,.md"></div>`,
    '上传',
    async (f) => {
      const files = taskFiles('task-file');
      requirePermission(files.length, '请选择文件');
      for (const file of files) requirePermission(file.size <= 100 * 1024 * 1024, `「${file.name}」超过 100MB`);
      const fd = new FormData();
      for (const file of files) fd.append('file', file);
      const resp = await API.request(`/tasks/${tid}/attachment`, { method: 'POST', body: fd });
      audit(`上传任务附件 · ${files.map((x) => x.name).join('、')}`);
      await API.load();
      _taskDetailCache = null;
      document.querySelector('#modal')?.close();
      render();
      toast(resp?.notice || (files.length > 1 ? `已上传 ${files.length} 个附件` : '附件已上传'));
    },
  );
  bindTaskFiles('task-file');
}

// ── 查询视图：本地过滤 + 表格分页 ──

function matchTaskQuery(t) {
  const s = taskQueryState;
  if (s.q) {
    const hay = `${t.title} ${t.id} ${t.description || ''} ${taskAssigneeName(t.assigneeId)}`.toLowerCase();
    if (!hay.includes(s.q.toLowerCase())) return false;
  }
  if (s.status && t.status !== s.status) return false;
  if (s.priority && t.priority !== s.priority) return false;
  if (s.assignee && t.assigneeId !== s.assignee) return false;
  if (s.group && t.groupId !== s.group) return false;
  if (s.dueFrom && Date.parse(t.due) < Date.parse(s.dueFrom)) return false;
  if (s.dueTo && Date.parse(t.due) > Date.parse(s.dueTo) + 86399999) return false;
  return true;
}

function taskQueryView(scoped=taskScope()) {
  const list = scoped.slice().sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
  const p = paginate(list, 8);
  const table = dataTable(
    p,
    ['编号', '标题', '负责人', '小组', '状态', '优先级', '截止', '操作'],
    (t) => [
      esc(t.id),
      esc(t.title),
      taskAssigneeName(t.assigneeId) || '—',
      t.groupName || '—',
      badge(taskStatusLabel(t.status)),
      `<span class="badge ${taskPriorityColor(t.priority)}">${taskPriorityLabel(t.priority)}</span>`,
      t.due ? fmt(t.due, true) : '—',
      recordButton('详情', 'task-detail', t.id),
    ],
    ['暂无匹配任务', '调整筛选条件后重试。'],
  );
  const form = `<div class="query-form"><div class="field" style="min-width:200px"><label>关键词</label><input name="tq" id="f-tq" value="${esc(taskQueryState.q)}" placeholder="标题 / 编号 / 负责人"></div>${selectField('状态', 'tq-status', TASK_STATUSES, taskQueryState.status)}${selectField('优先级', 'tq-priority', TASK_PRIORITIES, taskQueryState.priority)}${selectField('负责人', 'tq-assignee', [['', '全部'], ...db.members.filter((m) => m.active).map((m) => [m.id, m.name])], taskQueryState.assignee)}${selectField('小组', 'tq-group', [['', '全部'], ...(db.groups || []).map((g) => [g.id, g.name])], taskQueryState.group)}<div class="field"><label>截止区间</label><div class="row" style="gap:8px"><input type="date" name="tq-from" id="f-tq-from" value="${esc(taskQueryState.dueFrom)}"><input type="date" name="tq-to" id="f-tq-to" value="${esc(taskQueryState.dueTo)}"></div></div></div><div class="row" style="gap:8px;margin-top:12px">${btn('查询', 'task-query-apply', 'primary')}${btn('重置', 'task-query-reset')}</div>`;
  return `<div class="sub-view"><div class="sub-head"><strong>任务查询</strong><small>${list.length} 条结果</small></div>${form}<div class="query-result">${table}</div></div>`;
}

// ── 批量布置：同一任务为多位成员各建一条 ──

function taskBatchForm() {
  const groups = db.groups || [];
  const members = db.members.filter((m) => m.active);
  const pick = members
    .map((m) => `<label class="asset-option"><span>${esc(m.name)} · ${roleLabel(m)}</span><span style="margin-left:auto"><input type="checkbox" name="assigneeIds" value="${esc(m.id)}"></span></label>`)
    .join('');
  modal(
    '批量布置任务',
    `<div class="form-grid">${field('任务标题 *', 'title', '', 60)}${area('任务描述', 'description', '', 500)}${selectField('优先级', 'priority', TASK_PRIORITIES, 'normal')}<div class="field"><label>截止时间</label><input type="datetime-local" name="due"></div>${selectField('所属小组（可选）', 'groupId', [['', '不指派小组'], ...groups.map((g) => [g.id, `${g.name}（${g.memberCount}人）`])], '')}${taskReviewerSelect('')}</div><div class="field" style="margin-top:14px"><label>指派成员 *（为每位成员各建一条任务）</label><div class="asset-picker">${pick || empty('暂无成员', '先创建成员账号。')}</div></div>`,
    '批量布置',
    async (f) => {
      const data = Object.fromEntries(f);
      requirePermission(data.title && data.title.trim(), '请填写任务标题');
      const ids = (f.getAll('assigneeIds') || []).filter(Boolean);
      requirePermission(ids.length > 0, '请至少选择一位成员');
      const payload = {
        title: data.title.trim(),
        description: data.description,
        priority: data.priority,
        reviewerId: data.reviewerId || '',
        groupId: data.groupId || '',
        due: data.due ? new Date(data.due).toISOString() : null,
        assigneeIds: ids,
      };
      await API.request('/tasks/batch', { method: 'POST', body: JSON.stringify(payload) });
      audit(`批量布置任务 · ${payload.title.slice(0, 20)} · ${ids.length} 人`);
      await API.load();
      document.querySelector('#modal').close();
      render();
      toast(`已为 ${ids.length} 位成员布置任务`);
    },
  );
}

// ── 提交作业 ──

// Use the same queuedFiles convention as level submissions for draft protection.
// Previews are local to this dialog and never written to browser storage.
function bindTaskFiles(id) {
  const input=document.querySelector('#'+id);
  if(!input?.addEventListener)return;
  const dialog=input.closest('dialog');
  const videos=dialog.querySelector('#task-submit-video');
  input.insertAdjacentHTML('afterend','<div class="task-file-preview"></div><small class="task-file-note" role="status"></small>');
  const list=input.nextElementSibling, note=list.nextElementSibling;
  const urls=new Map();
  const files=input.queuedFiles=[];
  function release(file){
    if(urls.has(file)){ URL.revokeObjectURL(urls.get(file)); urls.delete(file); }
  }
  function paint(){
    list.replaceChildren();
    for(const file of files){
      const row=document.createElement('div');
      const oversize=file.size>100*1024*1024;
      row.className='task-file-item';
      row.innerHTML=`<span>${esc(file.name)} · ${(file.size/1048576).toFixed(1)} MB ${oversize?' · 超过 100 MB，请移除':''}</span>
        <button type="button" class="text-btn" aria-label="移除 ${esc(file.name)}">移除</button>`;
      row.querySelector('button').onclick=()=>{
        files.splice(files.indexOf(file),1); release(file); paint();
      };
      if(!oversize && _isVideo(file) && typeof URL.createObjectURL==='function'){
        if(!urls.has(file))urls.set(file,URL.createObjectURL(file));
        const video=document.createElement('video');
        video.src=urls.get(file);video.controls=true;video.playsInline=true;video.preload='metadata';
        video.onerror=()=>{if(video.isConnected)video.replaceWith('浏览器无法预览此视频，仍可上传原文件。');};
        row.append(video);
      }
      list.append(row);
    }
    const archive=files.some(f=>/\.(zip|7z|rar)$/i.test(f.name));
    note.textContent=files.length?`已选 ${files.length} 个文件${archive && !files.some(_isVideo)?'。视频请单独添加，便于老师在线播放。':''}`:'';
  }
  for(const picker of [input,videos].filter(Boolean)){
    picker.addEventListener('change',()=>{
      for(const file of picker.files)if(!files.some(f=>f.name===file.name && f.size===file.size && f.lastModified===file.lastModified))files.push(file);
      picker.value='';
      paint();
    });
  }
  dialog.addEventListener('close',()=>{for(const file of files)release(file);},{once:true});
}
function taskFiles(id) {
  const picker=document.querySelector('#'+id);
  return [...(picker?.queuedFiles || picker?.files || [])];
}

function taskSubmitForm(tid) {
  const t = (db.tasks || []).find((x) => x.id === tid);
  requirePermission(t, '任务不存在');
  modal(
    '提交作业',
    `${details([['任务', t.title], ['负责人', taskAssigneeName(t.assigneeId) || '—'], ['审核人', t.reviewerName || '—']])}<div class="field" style="margin-top:18px"><label>提交内容 *（成果、进展、链接等）</label><textarea name="submission" maxlength="4000" style="min-height:150px"></textarea></div><div class="field" style="margin-top:14px"><label for="task-submit-video">演示视频（可选）</label><small>直接添加 MP4 或 MOV，审核时可在线播放。单个文件不超过 100 MB。</small><input type="file" id="task-submit-video" multiple accept=".mp4,.mov"></div><div class="field task-file-field"><label for="task-submit-file">图片、文档或工程包（可选，单个 ≤100 MB）</label><input type="file" name="file" id="task-submit-file" multiple accept=".jpg,.jpeg,.png,.gif,.webp,.avif,.mp4,.mov,.pdf,.zip,.rar,.7z,.doc,.docx,.txt,.md"></div><p class="privacy-note">提交后任务进入「待审核」列，由老师审核通过并打分，或退回修改后重新提交。</p>`,
    '提交审核',
    async (f) => {
      const submission = (f.get('submission') || '').trim();
      requirePermission(submission, '请填写提交内容');
      const files = taskFiles('task-submit-file');
      for (const file of files) requirePermission(file.size <= 100 * 1024 * 1024, `「${file.name}」超过 100MB`);
      const fd = new FormData();
      fd.append('submission', submission);
      for (const file of files) fd.append('file', file);
      let resp;
      try {resp = await API.request(`/tasks/${tid}/submit`, { method:'POST',body:fd });}
      catch(error){document.querySelector('#modal .upload-status')?.remove();throw error;}
      audit(`提交作业 · ${tid}${files.length ? ` · 附件 ${files.map((x) => x.name).join('、')}` : ''}`);
      await API.load();
      _taskDetailCache = null;
      document.querySelector('#modal').close();
      render();
      toast(resp?.notice || '已提交，等待老师审核');
    },
  );
  bindTaskFiles('task-submit-file');
}

// ── 审核：通过并打分 / 退回 ──

function taskReviewForm(tid) {
  const t = (db.tasks || []).find((x) => x.id === tid);
  requirePermission(t, '任务不存在');
  const submission = t.submission
    ? `<div class="review-box"><label>提交内容</label><p class="note-text">${esc(t.submission).replace(/\n/g, '<br>')}</p></div>`
    : '';
  modal(
    '审核任务',
    `${details([['任务', t.title], ['负责人', taskAssigneeName(t.assigneeId) || '—'], ['提交时间', t.submittedAt ? fmt(t.submittedAt, true) : '—']])}${submission}<div class="field" style="margin-top:18px"><label>审核决策 *</label><select name="decision" id="f-decision"><option value="approve">通过并打分</option><option value="reject">退回修改</option></select></div><div class="field" id="score-field" style="margin-top:14px"><label>评分 *</label><div class="score-picker" style="font-size:20px">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star" data-rv="${n}" title="评 ${n} 分">${n}</button>`).join('')}</div><input type="hidden" name="score" value="3"></div><div class="field" id="opinion-field" style="margin-top:14px;display:none"><label>退回意见 *</label><textarea name="opinion" maxlength="2000" style="min-height:90px"></textarea></div>`,
    '确认审核',
    async (f) => {
      const decision = f.get('decision');
      const opinion = (f.get('opinion') || '').trim();
      if (decision === 'reject') requirePermission(opinion, '退回时请填写审核意见');
      const score = Number(f.get('score') || 3);
      const payload = { decision, opinion, score: decision === 'approve' ? score : null };
      await API.request(`/tasks/${tid}/review`, { method: 'POST', body: JSON.stringify(payload) });
      audit(`审核任务 · ${tid} · ${decision === 'approve' ? `通过 ${score} 分` : '退回'}`);
      await API.load();
      _taskDetailCache = null;
      document.querySelector('#modal').close();
      render();
      toast(decision === 'approve' ? '已通过并打分，积分已发放' : '已退回，成员可修改后重新提交');
    },
  );
  // 决策联动：退回时切换为意见必填
  const d = document.querySelector('#modal');
  if (d) {
    const sel = d.querySelector('#f-decision');
    if (sel) {
      sel.addEventListener('change', () => {
        const reject = sel.value === 'reject';
        const sf = d.querySelector('#score-field');
        if (sf) sf.style.display = reject ? 'none' : '';
        const of = d.querySelector('#opinion-field');
        if (of) of.style.display = reject ? '' : 'none';
      });
    }
    d.querySelectorAll('.star[data-rv]').forEach((b) =>
      b.addEventListener('click', () => {
        d.querySelectorAll('.star').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        const h = d.querySelector('[name="score"]');
        if (h) h.value = b.dataset.rv;
      }),
    );
  }
}

// ── 表单与操作 ──

function taskForm(id) {
  const t = id ? (db.tasks || []).find((x) => x.id === id) : null;
  requirePermission(!id || t, '任务不存在');
  const groups = db.groups || [];
  const isSubmitted = t?.status === 'submitted';
  // 待审核状态只能由「提交作业」进入，编辑表单不允许直接选
  const statusSelect = isSubmitted
    ? `<div class="field"><label>看板列</label><select name="status" disabled><option value="submitted" selected>待审核</option></select></div>`
    : selectField('看板列', 'status', TASK_STATUSES.filter(([k]) => k !== 'submitted'), t?.status || 'todo');
  modal(
    id ? '编辑任务' : '新建任务',
    `<div class="form-grid task-create">
      ${field('任务标题 *','title',t?.title || '',60)}
      ${selectField('负责人','assigneeId',[['','待分配'], ...db.members.filter(m=>m.active).map(m=>[m.id,m.name])],t?.assigneeId||'')}
      ${field('截止时间','due',t?.due?inputDate(t.due):'','datetime-local')}
      ${taskReviewerSelect(t?.reviewerId || '')}
      ${area('任务描述与交付要求','description',t?.description || '',500)}
      </div><details class="task-options" ${id?'open':''}><summary>看板列、优先级与小组</summary>
      <div class="form-grid">${statusSelect}${selectField('优先级','priority',TASK_PRIORITIES,t?.priority || 'normal')}
      ${selectField('所属小组（可选）','groupId',[['','不指派小组'],...groups.map(g=>[g.id,`${g.name}（${g.memberCount}人）`])],t?.groupId||'')}</div>
      <p class="privacy-note">小组任务的组内成员都能编辑与推进。</p></details>`,
    id ? '保存修改' : '创建任务',
    async (f) => {
      const data = Object.fromEntries(f);
      requirePermission(data.title && data.title.trim(), '请填写任务标题');
      const payload = {
        title: data.title.trim(),
        description: data.description,
        priority: data.priority,
        assigneeId: data.assigneeId || '',
        reviewerId: data.reviewerId || '',
        groupId: data.groupId || '',
        due: data.due ? new Date(data.due).toISOString() : null,
      };
      if (!isSubmitted) payload.status = data.status;
      const boardScroll=[...document.querySelectorAll('.task-col-body')].map(el=>el.scrollTop);
      let createdId;
      if (id) {
        await API.request(`/tasks/${id}/update`, { method: 'POST', body: JSON.stringify(payload) });
        audit(`更新任务 ${t.id} ${payload.title.slice(0, 20)}`);
      } else {
        createdId=(await API.request('/tasks', { method: 'POST', body: JSON.stringify(payload) }))?.id;
        audit(`创建任务 ${payload.title.slice(0, 20)}`);
      }
      await API.load();
      _taskDetailCache = null;
      document.querySelector('#modal').close();
      render();
      if (view==='tasks' && createdId && ['board','my'].includes(taskViewMode)) {
        const card=document.querySelector(`.task-card[data-id="${CSS.escape(createdId)}"]`);
        if(card){
          TASK_ACTIONS['task-section'](card.closest('.task-col').dataset.status);
          document.querySelectorAll('.task-col-body').forEach((el,i)=>{if(!el.contains(card))el.scrollTop=boardScroll[i]||0;});
          card.scrollIntoView({block:'nearest'});
          card.classList.add('task-newly-created');
        }
      }
      toast(id ? '任务已更新' : '任务已创建');
    },
  );
}

function taskMove(id) {
  const t = (db.tasks || []).find((x) => x.id === id);
  requirePermission(t, '任务不存在');
  // 待审核状态只能由「提交作业」进入，移动目标排除 submitted
  const next = TASK_STATUSES.filter(([k]) => k !== 'submitted' && k !== t.status)
    .map(([k, l]) => `<option value="${k}">${l}</option>`)
    .join('');
  modal(
    '移动任务到',
    `${details([['当前状态', taskStatusLabel(t.status)], ['任务', t.title]])}<div class="field" style="margin-top:18px"><label>目标列 *</label><select name="status">${next}</select><span class="hint" id="move-hint"></span></div><div class="field" style="margin-top:14px"><label>完成总结（移动到“已完成”时填写，可跳过）</label><textarea name="completionNote" maxlength="2000" style="min-height:90px;opacity:.4">${esc(t.completionNote || '')}</textarea></div>`,
    '确认移动',
    async (f) => {
      const status = f.get('status');
      requirePermission(status && status !== t.status, '请选择不同的目标列');
      const payload = { status };
      if (status === 'done') payload.completionNote = (f.get('completionNote') || '').trim();
      await API.request(`/tasks/${id}/update`, { method: 'POST', body: JSON.stringify(payload) });
      audit(`任务 ${t.id} 状态 → ${taskStatusLabel(status)}`);
      await API.load();
      _taskDetailCache = null;
      document.querySelector('#modal').close();
      render();
      toast(`已移到「${taskStatusLabel(status)}」${status === 'done' ? '，可到详情页上传材料' : ''}`);
    },
  );
  // 目标列联动：仅勾选"已完成"时高亮总结输入
  const statusEl = document.querySelector('[name="status"]');
  if (statusEl) {
    statusEl.addEventListener('change', () => {
      const done = statusEl.value === 'done';
      const area = statusEl.closest('form')?.querySelector('[name="completionNote"]');
      document.querySelector('#move-hint').textContent = done ? '任务将标记完成，可在详情页补充材料。' : '';
      if (area) area.style.opacity = done ? 1 : 0.4;
    });
  }
}

function taskDeleteConfirm(id) {
  const t = (db.tasks || []).find((x) => x.id === id);
  requirePermission(t, '任务不存在');
  requirePermission(taskCanDelete(t));
  confirmation(
    '删除任务',
    `确认删除「${t.title}」？此操作不可恢复。`,
    `/tasks/${id}/delete`,
    {},
    () => {
      audit(`删除任务 ${t.id} ${t.title.slice(0, 20)}`);
      _taskDetailCache = null;
    },
  );
}

// 把三个函数挂到全局给 app.js 和 FORM_ACTIONS 用
async function scoreTask(tid, score) {
  if (!(score >= 1 && score <= 5)) return;
  if (CONFIG.mode === 'api') {
    await API.request(`/tasks/${tid}/score`, { method: 'POST', body: JSON.stringify({ score }) });
    await API.load();
  } else {
    const t = (db.tasks || []).find((x) => x.id === tid);
    if (t) t.score = score;
    audit(`任务评分 · ${tid} ${score} 分`);
    localStorage.setItem(DB_KEY, JSON.stringify(db));
  }
  _taskDetailCache = null;
  render();
  toast('评分已提交，积分已发放');
}

const TASK_ACTIONS = {
  'task-new': () => taskForm(null),
  'task-batch-new': () => taskBatchForm(),
  'task-submit': taskSubmitForm,
  'task-review': taskReviewForm,
  'task-edit': taskForm,
  'task-move': taskMove,
  'task-delete': taskDeleteConfirm,
  'task-detail': (id) => go('task/' + id),
  'task-lightbox': (id, button) => taskLightbox(button?.dataset.url || id),
  'task-note': taskNoteForm,
  'task-attachment': taskAttachmentForm,
  'task-image': (tid) => {
    modal(
      '上传任务示例',
      `<div class="notice">上传任务示意图或示例视频（图片/视频，单文件 ≤100MB，可多选），用于帮助学生理解任务。</div><div class="field" style="margin-top:14px"><label>选择文件 *</label><input type="file" name="file" id="task-image-file" multiple accept=".jpg,.jpeg,.png,.gif,.webp,.mp4,.mov"></div>`,
      '上传',
      async (f) => {
        const files = taskFiles('task-image-file');
        requirePermission(files.length, '请选择文件');
        for (const file of files) requirePermission(file.size <= 100 * 1024 * 1024, `「${file.name}」超过 100MB`);
        const fd = new FormData();
        for (const file of files) fd.append('file', file);
        const resp = await API.request(`/tasks/${tid}/image`, { method: 'POST', body: fd });
        audit(`上传任务示例 · ${files.map((x) => x.name).join('、')}`);
        await API.load();
        _taskDetailCache = null;
        document.querySelector('#modal')?.close();
        render();
        toast(resp?.notice || '示例已上传');
      },
    );
    bindTaskFiles('task-image-file');
  },
  'task-score': (payload) => {
    const [tid, score] = String(payload).split(':');
    scoreTask(tid, Number(score));
  },
  'task-view': (mode) => {
    taskViewMode = taskViewsForUser().some(([k]) => k === mode) ? mode : taskDefaultView();
    render();
  },
  'task-query-apply': () => {
    const read = (name) => document.querySelector(`[name="${name}"]`)?.value || '';
    taskQueryState = {
      q: read('tq'),
      status: read('tq-status'),
      priority: read('tq-priority'),
      assignee: read('tq-assignee'),
      group: read('tq-group'),
      dueFrom: read('tq-from'),
      dueTo: read('tq-to'),
    };
    page = 1;
    render();
  },
  'task-query-reset': () => {
    taskQueryState = { q: '', status: '', priority: '', assignee: '', group: '', dueFrom: '', dueTo: '' };
    page = 1;
    render();
  },
  'task-member': (mid) => {
    taskActiveMember = taskActiveMember === mid ? '' : mid;
    taskActiveGroup = '';
    render();
  },
  'task-group': (gid) => {
    taskActiveGroup = taskActiveGroup === gid ? '' : gid;
    taskActiveMember = '';
    render();
  },
  'task-section': (status) => {
    if(!TASK_STATUSES.some(([id])=>id===status))return;
    taskSection={key:sessionGeneration+':'+taskViewMode,status};
    for(const button of document.querySelectorAll('[data-action="task-section"]'))
      button.setAttribute('aria-pressed',String(button.dataset.id===status));
    for(const col of document.querySelectorAll('.task-col'))col.classList.toggle('is-current',col.dataset.status===status);
  },
  'task-col-more': (key,button) => {
    const scroll=[...document.querySelectorAll('.task-col-body')].map(box=>box.scrollTop);
    _boardExpanded[key] = Number(button?.dataset.limit)||0;
    render();
    document.querySelectorAll('.task-col-body').forEach((el,i)=>el.scrollTop=scroll[i]||0);
    document.querySelector(`.task-col[data-status="${key}"] .task-col-more`)?.focus({preventScroll:true});
  },
  'task-rows-more': (key) => {
    _taskRowsExpanded[key] = !_taskRowsExpanded[key];
    render();
  },
  'task-clear': () => {
    taskActiveMember = '';
    taskActiveGroup = '';
    _taskRowsExpanded = Object.create(null);
    render();
  },
};
window.TASK_ACTIONS = TASK_ACTIONS;
window.tasksPage = tasksPage;
window.taskDetailPage = taskDetailPage;
