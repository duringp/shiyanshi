'use strict';
function competitionPhase(c,now=Date.now()) {
  const start=Date.parse(c.start),end=Date.parse(c.end);
  const opens=Date.parse(c.registrationStart),deadline=Date.parse(c.registrationEnd);
  const status=c.archived?'已归档':now>end?'已结束':now>=start?'进行中':
    now<opens?'未开放':now<=deadline || (now>=opens && !c.registrationEnd)?'报名中':
    now<start?'准备中':'时间待公布';
  const weight={'报名中':0,'进行中':1,'准备中':2,'未开放':3,'时间待公布':4,'已结束':5,'已归档':6}[status];
  const order={'报名中':deadline,'未开放':opens,'进行中':end,'准备中':start,'已结束':-end,'已归档':-end}[status];
  return {c,now,start,end,opens,deadline,status,weight,order:Number.isFinite(order)?order:Infinity};
}
function competitionStatus(c) {
  return competitionPhase(c).status;
}
function competitionBadge(c,status=competitionStatus(c)) {
  return badge(status)+messageTargetBadge('competition',c.id);
}
function countdownText(diff) {
  if(diff<=0)return '不足 1 分钟';
  const minutes=Math.floor(diff/60000),hours=Math.floor(minutes/60),days=Math.floor(hours/24);
  if(days)return `${days} 天${hours%24?' '+hours%24+' 小时':''}`;
  if(hours)return `${hours} 小时${minutes%60?' '+minutes%60+' 分':''}`;
  return minutes?`${minutes} 分钟`:'不足 1 分钟';
}
function countdownBadge(c, phase=competitionPhase(c)) {
  const {status,start,end,opens,deadline,now}=phase;
  const target={'报名中':['报名截止',deadline],'未开放':['开放报名',opens],
    '准备中':['开赛',start],'进行中':['比赛结束',end]}[status];
  if(!target || !Number.isFinite(target[1]))return '';
  const left=target[1]-now;
  const urgent=status==='报名中' && left<3*86400000;
  return `<span class="cd-badge${urgent?' urgent':''}">${icon('clock')} 距${target[0]} ${countdownText(left)}</span>`;
}
function stageDateOnly(at) {
  return /^\d{4}-\d{2}-\d{2}$/.test(at);
}
// A date-only stage stays current throughout its calendar day in local time.
function stageTime(at, endOfDay=false) {
  if (!stageDateOnly(at)) return Date.parse(at);
  return Date.parse(at + (endOfDay ? 'T23:59:59.999' : 'T00:00:00'));
}
function fullDate(v) {
  if (!v) return '待公布';
  if (stageDateOnly(v)) return v.replaceAll('-', '/');
  return new Date(v).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
function competitionTimeLabel(c) {
  if (c.start && c.end) return `${fullDate(c.start)} — ${fmt(c.end, true)}`;
  if (c.start) return `${fullDate(c.start)} 开赛`;
  if (c.end) return `${fullDate(c.end)} 结束`;
  return c.scheduleNote || '待公布';
}
function competitionById(id) {
  const c = db.competitions.find((c) => c.id === id);
  requirePermission(c, '比赛记录不存在');
  return c;
}
function upcomingCompetitions() {
  const now=Date.now();
  return db.competitions
    .map(c=>competitionPhase(c,now))
    .filter(p=>!p.c.archived && p.status!=='已结束' && (p.c.start || p.deadline>=now))
    .sort((a,b)=>a.weight-b.weight || a.order-b.order)
    .map(p=>p.c);
}
function competitionDetailAttrs(c) {
  return can('action:competition.view') ? `data-action="competition-detail" data-id="${esc(c.id)}"` : 'disabled';
}
function competitionArchiveButton(c) {
  return c && can('action:competition.archive')
    ? btn(c.archived ? '恢复展示' : '归档比赛', 'competition-archive', c.archived ? '' : 'danger', `data-id="${esc(c.id)}"`)
    : '';
}
function competitionOverview() {
  if (!can('page:competitions')) return '';
  const upcoming = upcomingCompetitions();
  return `<section class="panel"><div class="panel-head"><div><h2>${icon('trophy')} 近期比赛 <span>${upcoming.length} 场</span></h2><p>关注赛程与报名截止时间，提前安排项目进度</p></div><button class="text-btn" data-action="nav" data-view="competitions">全部比赛 ${icon('chevron')}</button></div><div class="competition-overview">${
    upcoming
      .slice(0, 3)
      .map(c=>{
        const day=new Date(c.start || c.registrationEnd);
        const info=[c.start && fmt(c.start)+' 开赛',c.registrationEnd && fmt(c.registrationEnd,true)+' 报名截止'].filter(Boolean);
        return `<button class="competition-brief" ${competitionDetailAttrs(c)}><span class="contest-date"><b>${day.getDate()}</b><small>${day.getMonth()+1} 月</small></span><span class="stack" style="text-align:left;flex:1;min-width:0"><strong>${esc(c.name)}</strong><small class="muted">${info.join(' · ')}</small></span>${countdownBadge(c)}${competitionBadge(c)}</button>`;
      })
      .join('') || empty('暂无近期比赛', '管理人员可在比赛管理中录入赛事。')
  }</div></section>`;
}
function competitionList(rows) {
  const now=Date.now();
  const all=rows.map(c=>competitionPhase(c,now));
  const choices=['','报名中','进行中','未开放','准备中','时间待公布','已结束','已归档'];
  const counts=new Map([['',all.length]]);
  for(const phase of all)counts.set(phase.status,(counts.get(phase.status)||0)+1);
  const list=all.filter(({c,status})=>
    (!filter || status===filter) && (!groupFilter || c.level===groupFilter) &&
    (!search || matches(c.name,c.shortName,c.organizer,c.location,member(c.ownerId)?.name)))
    .sort((a,b)=>a.weight-b.weight || a.order-b.order);
  const p=paginate(list,typeof window!=='undefined' && window.innerHeight<860?2:4);
  const chips=choices.filter(key=>!key || counts.has(key) || filter===key).map(key=>
    `<button type="button" data-action="competition-status" data-id="${key}" aria-pressed="${filter===key}">${key||'全部'} <b>${counts.get(key)||0}</b></button>`).join('');
  return `<section class="panel"><nav class="competition-switch" aria-label="比赛状态">${chips}</nav>
    <div class="toolbar"><div class="search-field">${icon('search')}<input id="search" aria-label="搜索比赛" placeholder="比赛、主办方、地点或负责人" value="${esc(search)}"></div>
      <select id="group-filter" aria-label="比赛级别">${options(['实验室','校级','省级','国家级','国际级'],groupFilter,'全部级别')}</select>${search||filter||groupFilter?btn('重置筛选','clear-filter','text-btn'):''}</div>
    <div class="competition-cards">${
    p.rows
      .map(phase => {
        const {c,status}=phase;
        const next=competitionStages(c).find(s=>stageTime(s.at,true)>=now);
        const nextLabel=next ? `下一节点：${next.title} · ${fullDate(next.at)}` :
          (c.stages?.length || status==='已结束' ? '所有计划节点时间已到' : '流程待公布');
        return `<article class="contest-card" data-phase="${status}"><div class="row between"><span class="contest-category">${icon('trophy')} ${esc(c.level)} · ${esc(c.category)}</span><div class="row" style="gap:8px;flex-wrap:wrap">${countdownBadge(c,phase)}${competitionBadge(c,status)}</div></div><h2>${esc(c.name)}</h2><p class="contest-summary">${esc(c.summary || '查看比赛详情，了解完整安排。')}</p><div class="contest-meta"><div>${icon('calendar')}<span>比赛时间<strong>${esc(competitionTimeLabel(c))}</strong></span></div><div>${icon('clock')}<span>报名截止<strong>${fullDate(c.registrationEnd)}</strong></span></div><div>${icon('users')}<span>比赛负责人<strong>${esc(member(c.ownerId)?.name || '待指定')} · ${esc(c.teamSize || '不限')}</strong></span></div></div><div class="contest-next"><span class="dot" style="background:${next ? 'var(--blue-600)' : '#8a8b90'}"></span><span>${esc(nextLabel)}</span></div>${competitionInterest(c)}<div class="row between"><span class="small muted">${esc(c.location)}</span><div style="flex-shrink:0">${can('action:competition.view') ? recordButton(`查看赛程 ${icon('chevron')}`, 'competition-detail', c.id) : ''}${competitionArchiveButton(c)}${can('action:competition.update') ? recordButton('编辑', 'competition-edit', c.id) : ''}</div></div></article>`;
      })
      .join('') || empty('暂无匹配的比赛', can('action:competition.create')?'调整筛选条件，或新增比赛记录。':'可以调整筛选条件；新的比赛安排发布后会显示在这里。')
  }</div>${p.footer}</section>`;
}
function competitionStages(c) {
  const milestones=[['报名开始',c.registrationStart],['报名截止',c.registrationEnd],['比赛开始',c.start],['比赛结束',c.end]];
  const stages=[...(c.stages||[])];
  for(const [title,at] of milestones){
    if(!at)continue;
    const sameTime=stages.find(s=>!stageDateOnly(s.at) && Date.parse(s.at)===Date.parse(at));
    if(!sameTime)stages.push({title,at,description:''});
    else if(sameTime.title!==title){
      const index=stages.indexOf(sameTime);
      stages[index]={...sameTime,title:title+' · '+sameTime.title};
    }
  }
  return stages.sort((a,b)=>stageTime(a.at)-stageTime(b.at));
}
function competitionDetail(id) {
  requirePermission(can('action:competition.view'));
  const c=competitionById(id);
  const stages=competitionStages(c);
  const now=Date.now();
  modal(
    '比赛详情',
    `${messageViewed('competition',c.id)}<div class="row between" style="margin-bottom:12px"><span class="contest-category">${icon('trophy')} ${esc(c.level)} · ${esc(c.category)}</span><div class="row" style="gap:8px">${countdownBadge(c)}${competitionBadge(c)}</div></div><h1 style="font-size:23px;line-height:1.5">${esc(c.name)}</h1><p class="small muted" style="line-height:1.9;margin-top:10px">${esc(c.summary)}</p>${details(
      [
        ['主办方', c.organizer],
        ['负责人', member(c.ownerId)?.name || '待指定'],
        ['比赛地点', c.location],
        ['组队要求', c.teamSize || '不限'],
        ['报名截止', fullDate(c.registrationEnd)],
        ['赛程说明', c.scheduleNote || competitionTimeLabel(c)],
      ],
    )}<div data-ci-detail="${esc(c.id)}">${competitionInterest(c)}</div>
    ${competitionAudience()?'<p class="ci-hint">点击后，实验室成员可看到你的姓名与组别。意向可撤回，正式报名请通过主办方渠道办理。</p>':''}
    ${(c.scheduleWindows||[]).length ? `<div class="ci-windows">${c.scheduleWindows.map(w=>`<p>${esc(w.label)} · ${esc(w.from)}${w.to===w.from?'':' 至 '+esc(w.to)} · ${w.kind==='estimate'?'参考':'已公布范围'}</p>`).join('')}</div>`:''}
    ${c.link && isHttpURL(c.link) ? `<p style="margin-bottom:20px"><a class="btn primary" href="${esc(c.link)}" target="_blank" rel="noopener noreferrer">官方通知 / 比赛官网 ↗</a></p>` : ''}<h2 style="margin:24px 0 18px">比赛流程</h2><div class="contest-timeline">${stages.map((s, i) => {
      const past=stageTime(s.at,true)<now;
      const label=past ? '计划时间已到' : stageDateOnly(s.at) && stageTime(s.at)<=now ? '今日' : '待进行';
      return `<div class="stage-item ${past ? 'past' : ''}"><span class="stage-number">${i + 1}</span><div><div class="row between" style="gap:8px"><strong>${esc(s.title)}</strong><small>${s.tentative?'计划 · ':''}${label}</small></div><time>${fullDate(s.at)}</time><p>${esc(s.description)}</p></div></div>`;
    }).join('') || '<p class="small muted">流程待公布</p>'}</div>${c.requirements?`<h2 class="contest-guide-label">参赛须知</h2><div class="contest-requirements">${esc(c.requirements).replace(/\n/g, '<br>')}</div>`:''}<p class="privacy-note">流程标签只表示计划时间是否已到，不代表实际任务已完成。正式安排以主办方通知为准。</p>`,
    '',
    null,
    competitionArchiveButton(c) + (can('action:competition.update') ? btn('编辑比赛', 'competition-edit', '', `data-id="${esc(id)}"`) : ''),
  );
}
function competitionWindowFields(period = {}) {
  const id = uid('period');
  return `<div class="contest-month-row">
    <div class="row between"><strong class="small">月份区间</strong><button class="icon-btn" type="button" data-action="competition-window-remove" aria-label="移除此区间">${icon('close')}</button></div>
    <div class="form-grid">
      <div class="field"><label>赛段名称 *<input id="${id}-label" name="windowLabel" required maxlength="32" placeholder="例如：湖南省赛" value="${esc(period.label)}"></label></div>
      <div class="field"><label>时间依据<select id="${id}-kind" name="windowKind">${options([['estimate','备赛参考'],['confirmed','已公布范围']],period.kind || 'estimate')}</select></label></div>
      <div class="field"><label>起始月 *<input id="${id}-from" type="month" name="windowFrom" required placeholder="YYYY-MM" value="${esc(period.from)}"></label></div>
      <div class="field"><label>结束月（同月可留空）<input id="${id}-to" type="month" name="windowTo" placeholder="YYYY-MM" value="${esc(period.to===period.from?'':period.to)}"></label></div>
    </div>
  </div>`;
}
function stageFields(stage = { title: '', at: '', description: '' }) {
  const id=uid('stage');
  const local=stage.at ? (stageDateOnly(stage.at) ? stage.at : inputDate(stage.at)) : '';
  const types=[['confirmed','已公布节点'],['opening','正式开赛'],['tentative','计划节点']];
  let selected=stage.opening?'opening':stage.tentative?'tentative':'confirmed';
  // Never convert an imported tentative opening into a cutoff on an unrelated edit.
  if(stage.opening && stage.tentative){
    selected='tentativeOpening';
    types.push([selected,'计划开赛（待确认）']);
  }
  return `<div class="stage-form-row"><div class="row between"><strong class="small">流程节点</strong><button class="icon-btn" type="button" data-action="competition-stage-remove" aria-label="移除此流程节点">${icon('close')}</button></div>
    <div class="form-grid"><div class="field"><label>节点名称 *<input id="${id}-title" name="stageTitle" aria-label="节点名称" value="${esc(stage.title)}" required maxlength="50" placeholder="例如：作品提交"></label></div>
    <div class="field"><label>节点类型<select id="${id}-kind" name="stageKind">${options(types,selected)}</select></label></div>
    <div class="field"><label>节点日期 *<input id="${id}-date" type="date" aria-label="节点日期" name="stageDate" required value="${local.slice(0,10)}"></label></div>
    <div class="field"><label>节点时刻（选填）<input id="${id}-time" type="time" aria-label="节点时刻" name="stageTime" value="${local.slice(11)}"></label></div>
    <div class="field full"><label>节点说明<input id="${id}-description" name="stageDescription" aria-label="节点说明" value="${esc(stage.description)}" maxlength="200" placeholder="该阶段需要准备或完成的事项"></label></div></div></div>`;
}
function competitionForm(id) {
  requirePermission(can(id ? 'action:competition.update' : 'action:competition.create'));
  const c = id ? competitionById(id) : null;
  const times={registrationStart:'报名开始',registrationEnd:'报名截止',start:'比赛开始',end:'比赛结束'};
  const keys=Object.keys(times);
  const today=new Date();
  const season=c ? c.seasonYear ?? '' : typeof competitionYear==='function' ? competitionYear() :
    today.getFullYear() + Number(today.getMonth()===11);
  modal(
    c ? '编辑比赛' : '新增比赛',
    `<div class="contest-editor"><p class="contest-date-preview" role="status"></p><h3>比赛信息</h3><div class="form-grid">${fields(c, { name: ['比赛名称 *', 80], organizer: ['主办方 *', 80] })}${selectField('比赛级别', 'level', ['实验室', '校级', '省级', '国家级', '国际级'], c?.level || '校级')}${field('比赛方向', 'category', c?.category || '具身智能', 40)}</div>
      <section class="contest-season">
        <h3>年度赛历</h3>
        <div class="form-grid">
          ${field('赛季年份','seasonYear',season,'number','min="1001" max="9999" step="1" placeholder="例如：2027"')}
          ${field('赛事简称','shortName',c?.shortName || '','text','maxlength="32" placeholder="在时间线和统计中显示"')}
        </div>
        <div class="row between contest-section-heading"><h3>月份区间（选填）</h3>${btn(`${icon('plus')} 添加区间`, 'competition-window-add', 'small')}</div>
        <p class="privacy-note">每个赛季从上年 12 月至当年 12 月。可为校赛、省赛等分别添加区间，最多 12 个。月份区间仅用于赛历展示，不触发提醒。</p>
        <div id="contest-windows">${(c?.scheduleWindows || []).map(competitionWindowFields).join('')}</div>
      </section>
      <h3>报名与比赛时间</h3>
      <p class="privacy-note">未公布的时间可留空，不会触发对应提醒。只填报名截止时间时，系统会在截止前显示“报名中”。</p>
      <div class="form-grid">${keys.map(key=>field(times[key],key,c?.[key]?inputDate(c[key]):'','datetime-local')).join('')}
      ${area('赛程说明','scheduleNote',c?.scheduleNote||'','maxlength="100" rows="2" placeholder="例如：省赛预计 9 月，具体时间待公布"')}</div>
      <h3>参赛设置</h3><div class="form-grid">${field('比赛地点 *', 'location', c?.location || '', 100)}${selectField(
      '比赛负责人',
      'ownerId',
      [['', '待指定'], ...db.members.filter(m=>m.active || m.id===c?.ownerId).map(m=>[m.id,m.name])],
      c ? c.ownerId || '' : me().id,
    )}${area('参赛须知 *','requirements',c?.requirements||'','maxlength="4000" placeholder="参赛资格、交付材料、评分规则和注意事项"')}</div>
      <details class="contest-extra" ${c?'open':''}><summary>组队、官方通知与简介（选填）</summary><div class="form-grid">${fields(c, { teamSize: ['组队要求', 'text', 'maxlength="60" placeholder="例如：2–4 人 / 队"'], link: ['官方通知链接', 'url', 'placeholder="https://…"'] })}${area('比赛简介', 'summary', c?.summary || '', 400)}</div></details><div class="row between" style="margin:24px 0 12px"><h3>比赛流程（选填）</h3>${btn(`${icon('plus')} 添加节点`, 'competition-stage-add', 'small')}</div>
      <p class="privacy-note">报名与比赛时间会自动显示，可另加最多 20 个节点。将已确认的首场比赛标为“正式开赛”后，到时停止新增意向。只填日期时，按北京时间当天起算。“计划节点”不影响意向。</p>
      <div id="stage-fields">${(c?.stages || []).map(stageFields).join('')}</div></div>`,
    '保存比赛',
    async (f) => {
      const data = cleanFields(Object.fromEntries([...f].filter(([k]) => !k.startsWith('stage') && !k.startsWith('window'))));
      const check=(key,valid,message)=>{
        if(valid)return;
        const field=document.querySelector(`.contest-editor [name="${key}"]`);
        const extra=field?.closest('details');
        if(extra)extra.open=true;
        field?.focus();
        requirePermission(false,message);
      };
      for(const [key,label] of Object.entries({name:'比赛名称',organizer:'主办方',location:'比赛地点',requirements:'参赛须知'}))
        check(key,data[key],'请填写'+label);
      const year = data.seasonYear ? Number(data.seasonYear) : null;
      check('seasonYear',year===null || (Number.isInteger(year) && year>=1001 && year<=9999),'请填写四位赛季年份');
      check('shortName',(data.shortName || '').length<=32,'赛事简称最多 32 字');
      data.seasonYear=year;
      const labels=f.getAll('windowLabel'), froms=f.getAll('windowFrom'), tos=f.getAll('windowTo'), kinds=f.getAll('windowKind');
      requirePermission(labels.length<=12,'最多添加 12 个月份区间');
      check('seasonYear',!labels.length || year,'添加月份区间后请填写赛季年份');
      const month=/^\d{4}-(0[1-9]|1[0-2])$/;
      data.scheduleWindows=labels.map((text,i)=>{
        const label=text.trim(),from=froms[i],to=tos[i] || from,kind=kinds[i];
        requirePermission(label && label.length<=32 && ['estimate','confirmed'].includes(kind),`请检查第 ${i+1} 个区间的名称与时间依据`);
        requirePermission(month.test(from) && month.test(to) && from<=to,`请检查“${label}”的起止月份`);
        requirePermission(from>=`${year-1}-12` && to<=`${year}-12`,`“${label}”的月份应在 ${year-1} 年 12 月至 ${year} 年 12 月之间`);
        return {from,to,label,kind};
      });
      let previous;
      for(const key of keys){
        if(!data[key]){data[key]=null;continue;}
        check(key,Number.isFinite(Date.parse(data[key])),'请检查'+times[key]+'时间');
        data[key]=new Date(data[key]).toISOString();
        if(previous){
          const allowEqual=previous==='registrationEnd' && key==='start';
          check(key,allowEqual?data[key]>=data[previous]:data[key]>data[previous],
            times[key]+'时间'+(allowEqual?'不能早于':'必须晚于')+times[previous]);
        }
        previous=key;
      }
      check('scheduleNote',(data.scheduleNote || '').length<=100,'赛程说明最多 100 字');
      check('link',!data.link||isHttpURL(data.link),'官方通知链接只支持 http 或 https');
      requirePermission(!data.ownerId || member(data.ownerId), '请选择有效负责人');
      const titles = f.getAll('stageTitle'),
        dates = f.getAll('stageDate'),
        clocks = f.getAll('stageTime'),
        descriptions = f.getAll('stageDescription'),
        stageKinds = f.getAll('stageKind');
      requirePermission(titles.length <= 20, '最多添加 20 个节点');
      data.stages = titles
        .map((title, i) => {
          requirePermission(title.trim(), '流程节点名称不能为空');
          const at = clocks[i] ? dates[i]+'T'+clocks[i] : dates[i];
          requirePermission(Number.isFinite(stageTime(at)), '请检查流程节点日期');
          const stage={ title: title.trim(), at: clocks[i] ? new Date(at).toISOString() : at, description: descriptions[i].trim() };
          if(stageKinds[i]==='opening' || stageKinds[i]==='tentativeOpening')stage.opening=true;
          if(stageKinds[i]==='tentative' || stageKinds[i]==='tentativeOpening')stage.tentative=true;
          return stage;
        })
        .sort((a, b) => stageTime(a.at) - stageTime(b.at));
      await save(
        c ? `/competitions/${id}/update` : '/competitions',
        data,
        () => {
          if (c) Object.assign(c, data, { updated: new Date().toISOString() });
          else db.competitions.push({ ...data, id: uid('COMP'), archived: false, created: new Date().toISOString() });
          audit(`${c ? '更新' : '新增'}比赛 ${data.name}`);
        },
        '比赛安排已保存',
      );
    },
    competitionArchiveButton(c),
  );
  const form=document.querySelector('.contest-editor');
  if(!form?.addEventListener)return;
  const inputs=keys.map(key=>form.querySelector(`[name="${key}"]`));
  const seasonInput=form.querySelector('[name="seasonYear"]');
  function updateMonths(){
    const rows=form.querySelectorAll('.contest-month-row');
    seasonInput.required=rows.length>0;
    const year=seasonInput.valueAsNumber;
    const valid=Number.isInteger(year) && year>=1001 && year<=9999;
    for(const row of rows){
      const first=row.querySelector('[name="windowFrom"]');
      const last=row.querySelector('[name="windowTo"]');
      first.min=valid?`${year-1}-12`:'';
      first.max=last.max=valid?`${year}-12`:'';
      last.min=first.value || first.min;
    }
  }
  function preview(){
    const [a,b,c,d]=inputs.map(input=>input.value.replace('T',' '));
    const range=(start,end)=>start || end ? `${start||'待公布'} 至 ${end||'待公布'}` : '时间待公布';
    form.querySelector('.contest-date-preview').textContent=`报名 ${range(a,b)}　·　比赛 ${range(c,d)}`;
  }
  form.addEventListener('invalid',e=>{
    const extra=e.target.closest('details');if(extra)extra.open=true;
  },true);
  form.addEventListener('input',preview);
  form.addEventListener('change',preview);
  form.addEventListener('change',updateMonths);
  updateMonths();
  preview();
}
async function competitionAction(type, b) {
  const id = b.dataset.id;
  if(type==='competition-interest') return competitionSetInterest(id);
  if(type==='competition-people') return competitionPeople(id);
  if(type==='competition-person') return competitionPerson(id);
  if(type==='competition-refresh') return refreshCompetitionPage(true);
  if(type==='competition-view') return competitionSwitch(id);
  if(type.startsWith('competition-stats-')) return competitionStatsAction(type,b);
  if(type==='competition-status'){
    filter=id || ''; page=1; render();
    const selected=document.querySelector('.competition-switch [aria-pressed=true]');
    selected?.focus({preventScroll:true});
    selected?.scrollIntoView({block:'nearest',inline:'nearest'});
    return;
  }
  if (type === 'competition-window-add' || type === 'competition-window-remove') {
    const windows=document.querySelector('#contest-windows');
    if(type==='competition-window-add'){
      requirePermission(windows.childElementCount<12,'最多添加 12 个月份区间');
      windows.insertAdjacentHTML('beforeend',competitionWindowFields());
      windows.lastElementChild.querySelector('input').focus();
    } else {
      b.closest('.contest-month-row').remove();
      document.querySelector('[data-action="competition-window-add"]').focus();
    }
    windows.dispatchEvent(new Event('change',{bubbles:true}));
    return;
  }
  if (type === 'competition-stage-add') {
    requirePermission(document.querySelectorAll('.stage-form-row').length < 20, '最多添加 20 个节点');
    document.querySelector('#stage-fields').insertAdjacentHTML('beforeend', stageFields());
    document.querySelector('#stage-fields').lastElementChild.querySelector('input').focus();
    return;
  }
  if (type === 'competition-stage-remove') {
    b.closest('.stage-form-row').remove();
    return;
  }
  if (type === 'competition-archive') {
    requirePermission(can('action:competition.archive'));
    const c = competitionById(id);
    return confirmation(
      c.archived ? '恢复比赛展示' : '归档比赛',
      c.archived
        ? '恢复后这场比赛会重新出现在近期比赛与统计中。'
        : '归档后不再出现在近期比赛中，完整赛程与参赛须知仍可按“已归档”筛选查看。',
      `/competitions/${id}/archive`,
      { archived: !c.archived },
      () => {
        c.archived = !c.archived;
        audit(`${c.archived ? '归档' : '恢复'}比赛 ${c.name}`);
      },
    );
  }
}
