'use strict';

// December of the previous year is the first column of a preparation season.
function competitionClock(value) {
  if (stageDateOnly(value)) return value;
  const ms=typeof value==='number'?value:Date.parse(value);
  return Number.isFinite(ms)?new Date(ms+8*3600000).toISOString().slice(0,16):'';
}
function defaultCompetitionYear() {
  const today=competitionClock(+serverNow());
  return +today.slice(0,4)+(today.slice(5,7)==='12'?1:0);
}
function contestSeason(c) {
  const dated=c.start || c.stages?.find(s=>s.opening)?.at || c.end || c.registrationEnd || c.registrationStart || c.stages?.[0]?.at || c.created;
  return c.seasonYear || +competitionClock(dated).slice(0,4) || defaultCompetitionYear();
}
function competitionSeasons() {
  return [...new Set(db.competitions.map(contestSeason).concat(defaultCompetitionYear()))].sort((a,b)=>b-a);
}
function competitionState() {
  return UX.states[uxStateKey('competitions')] ||= {};
}
function competitionYear() {
  const year=competitionState().year;
  return competitionSeasons().includes(year) ? year : defaultCompetitionYear();
}
function competitionSwitch(mode) {
  competitionState().mode=mode;
  page=1;
  render();
  document.querySelector('.ca-tabs [aria-pressed="true"]')?.focus({preventScroll:true});
}
document.addEventListener('change', e=>{
  if (e.target.id!=='ca-season') return;
  competitionState().year=Number(e.target.value);
  page=1;
  search=filter=groupFilter='';
  render();
  document.querySelector('#ca-season')?.focus({preventScroll:true});
});
function competitionsPage() {
  const year=competitionYear(), allowed=competitionAudience();
  const tabs=[['calendar','年度赛历'],['list','比赛列表']];
  if (allowed) tabs.push(['stats','意向统计']);
  const selected=competitionState().mode;
  const mode=tabs.some(([id])=>id===selected)?selected:'calendar';
  const season=db.competitions.filter(c=>contestSeason(c)===year);
  const rows=season.filter(c=>!c.archived);
  const title=memberMode()?'比赛活动':'比赛管理';
  const options=competitionSeasons().map(y=>`<option ${y===year?'selected':''} value="${y}">${y} 赛季</option>`).join('');
  const controls=`<button type="button" data-action="competition-refresh" class="btn ca-refresh" aria-label="刷新比赛与参赛意向" title="刷新比赛与参赛意向">${icon('refresh')}</button>
    ${can('action:competition.create')?btn(icon('plus')+'新增比赛','competition-new','primary','aria-label="新增比赛"'):''}`;
  const nav=tabs.map(([id,label])=>`<button type="button" class="vt${mode===id?' active':''}" data-action="competition-view" data-id="${id}" aria-pressed="${mode===id}">${label}</button>`).join('');
  const body=mode==='list'?competitionList(season):mode==='stats'?competitionStats(rows,year):competitionCalendar(rows,year);
  return `<div class="page-fit competition-workspace ca-page ca-mode-${mode}">
    <header class="ca-header">
      <div class="ca-year">
        <h1 aria-label="${title} · ${year} 赛季">${year}</h1>${icon('down')}
        <select aria-label="选择赛季" id="ca-season">${options}</select>
      </div>
      <nav class="ca-tabs view-tabs" aria-label="比赛视图">${nav}</nav>
      <div class="ca-tools">${controls}</div>
    </header>${body}</div>`;
}
function calendarMonth(value,year) {
  return (+value.slice(0,4)-year)*12 + Number(value.slice(5,7));
}
function calendarPosition(date,year) {
  const days=new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7),0)).getUTCDate();
  return calendarMonth(date,year)+(+date.slice(8,10)-.5)/days;
}
function calendarEvents(c,year) {
  const points=competitionStages(c).map(s=>{
    const date=competitionClock(s.at);
    const kind=s.tentative?'plan':Date.parse(s.at)===Date.parse(c.registrationEnd)?'deadline':'day';
    return {month:calendarMonth(date,year),pos:calendarPosition(date,year),date,kind,
      label:s.title, detail:date.replace('T',' ')+'  '+s.title+(s.tentative?'（计划）':'')};
  }).filter(s=>s.month>=0 && s.month<=12);
  const windows=(c.scheduleWindows||[]).map(w=>{
    const month=calendarMonth(w.from,year), end=calendarMonth(w.to,year);
    const range=month===end?+(w.from.slice(-2))+' 月':+(w.from.slice(-2))+'–'+(+w.to.slice(-2))+' 月';
    return {month,end,pos:month,kind:w.kind,label:w.label,range,detail:range+' · '+w.label+(w.kind==='estimate'?'（参考）':'（已公布范围）')};
  }).filter(w=>w.month>=0 && w.end>=w.month && w.end<=12);
  return [...windows,...points].sort((a,b)=>a.pos-b.pos);
}
// Group crowded day markers in the same month and stack intersecting ranges.
function calendarLanes(events) {
  const marks=[];
  for (const e of events) {
    const group=e.date && marks.find(m=>m.date && m.month===e.month && m.kind===e.kind);
    if (group) {
      group.items.push(e);
      group.pos=group.items.reduce((n,t)=>n+t.pos,0)/group.items.length;
      group.detail+='\n'+e.detail;
    } else marks.push({...e,items:[e]});
  }
  const ends=[];
  for (const m of marks) {
    let i=ends.findIndex(end=>end<m.month);
    if (i<0) i=ends.length;
    ends[i]=m.end??m.month;
    m.lane=i;
  }
  return {marks,lines:Math.max(1,ends.length)};
}
function calendarContest(c,index=0) {
  const status=competitionStatus(c);
  const label=status==='时间待公布' && c.scheduleWindows?.length ?
    (c.scheduleWindows.some(x=>x.kind==='confirmed')?'日期待定':'参考赛程') : status;
  return `<button type="button" class="ca-name" ${competitionDetailAttrs(c)} title="${esc(c.name)}">
    <span class="ca-index" aria-hidden="true">${String(index+1).padStart(2,'0')}</span><span><strong>${esc(c.shortName||c.name)}</strong>
    <small>${esc(c.level||'赛事')}<i>·</i><span class="${status==='报名中'?'ca-open':''}">${label}</span></small></span>${messageTargetBadge('competition',c.id)}</button>`;
}
function calendarMark(c,m,lines) {
  const isDate=!!m.date;
  const count=m.items.length;
  const day=isDate?Number(m.date.slice(8,10)):'';
  const label=count>1?count+' 项':m.kind==='deadline'?day+' 日截止':isDate?day+' 日':m.label;
  const width=isDate?0:m.end-m.month+1;
  const inside=!isDate;
  const left=m.pos+width>9;
  const attr=`style="--offset:${100*m.pos/13}%;--width:${100*width/13}%;--y:${(m.lane+.5)*100/lines}%"`;
  return `<button type="button" ${competitionDetailAttrs(c)}
    class="ca-mark ca-${m.kind}${isDate?' ca-dot':''}${left?' ca-left':''}${inside?' ca-inside':''}"
    ${attr} aria-label="${esc((c.shortName||c.name)+' · '+m.detail)}">
    <span class="ca-glyph"></span><span class="ca-tag">${esc(label)}</span>
    <span class="ca-pop" role="tooltip">${esc(m.detail)}</span></button>`;
}
function calendarChart(schedule,year) {
  const today=competitionClock(+serverNow());
  const pos=calendarPosition(today,year);
  const active=pos>=0 && pos<13;
  const months=Array.from({length:13},(_,i)=>{
    const number=String(i||12).padStart(2,'0'), y=i?year:year-1;
    return `<time class="${i===Math.floor(pos)?'ca-current':''}" datetime="${y}-${number}" aria-label="${y} 年 ${i||12} 月">${number}</time>`;
  }).join('');
  const grid=schedule.map(({c,events},index)=>{
    const {marks,lines}=calendarLanes(events);
    const connected=marks.length>1 && lines===1 && marks.every(m=>m.date);
    const guide=connected?`<span class="ca-guide" style="left:${100*marks[0].pos/13}%;right:${100-100*marks.at(-1).pos/13}%"></span>`:'';
    return `<div class="ca-row">
      ${calendarContest(c,index)}
      <div class="ca-track" style="--lines:${lines}">${guide}${marks.map(m=>calendarMark(c,m,lines)).join('')||'<span class="ca-unknown">赛程待公布</span>'}</div>
      ${competitionInterest(c,true)}
    </div>`;
  }).join('');
  return `<div class="ca-chart ${competitionAudience()?'':'ca-readonly'}">
    <div class="ca-column"><span>比赛名称</span><div class="ca-axis">
      <div class="ca-quarters"><span>${year-1}</span>${['Q1','Q2','Q3','Q4'].map(q=>`<span>${q}</span>`).join('')}</div>
      <div class="ca-months">${months}</div></div>${competitionAudience()?'<span>参赛意向</span>':''}</div>
    <div class="ca-plot">${active?`<span class="ca-now" style="--today:${100*pos/13}" aria-label="今天 ${today.slice(0,10)}"></span>`:''}${grid}</div>
  </div>`;
}
function calendarAgenda(schedule,year) {
  const groups=new Map();
  for (const [index,{c,events}] of schedule.entries()) {
    const months=new Set(events.map(e=>e.month));
    if (!months.size) months.add(13);
    for (const m of months) {
      const items=events.filter(e=>e.month===m);
      const entry=`<article class="ca-entry">
        ${calendarContest(c,index)}
        <button type="button" ${competitionDetailAttrs(c)} class="ca-agenda-detail">
          ${items.map(e=>`<span><i class="ca-${e.kind}"></i>${esc(e.detail.replace(year+'-','').replace((year-1)+'-',''))}</span>`).join('')||'赛程待公布'}
        </button>${competitionInterest(c)}</article>`;
      if (!groups.has(m)) groups.set(m,[]);
      groups.get(m).push(entry);
    }
  }
  return `<div class="ca-agenda">${[...groups].sort(([a],[b])=>a-b).map(([m,items])=>
    `<section data-month="${m}">
      <h3 aria-label="${m===13?'时间待公布':(m?year:year-1)+' 年 '+(m||12)+' 月'}">${m===13?'待定':`
        <small>${m?year:year-1}</small>${String(m||12).padStart(2,'0')}<span>月</span>`}</h3>
      <div>${items.join('')}</div></section>`).join('')}</div>`;
}
function competitionCalendar(rows,year) {
  const schedule=rows.map(c=>({c,events:calendarEvents(c,year)}))
    .sort((a,b)=>(a.events[0]?.pos??99)-(b.events[0]?.pos??99) || a.c.name.localeCompare(b.c.name,'zh-CN'));
  const audience=competitionAudience();
  const mine=rows.filter(c=>c.interestIds?.includes(me().id)).length;
  const metrics=[['全年赛事',rows.length],['报名中',rows.filter(c=>competitionStatus(c)==='报名中').length]];
  if (audience) metrics.push(['意向成员',new Set(rows.flatMap(c=>c.interestIds||[])).size],['我的意向',mine]);
  const info=metrics.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');
  const legend=[['day','已公布日期'],['confirmed','已公布范围'],['estimate','参考月份'],['deadline','报名截止'],['plan','计划节点']];
  const urgent=rows.filter(c=>competitionStatus(c)==='报名中' && c.registrationEnd)
    .sort((a,b)=>Date.parse(a.registrationEnd)-Date.parse(b.registrationEnd))[0];
  const month=calendarMonth(competitionClock(+serverNow()),year);
  const notice=urgent?`<button type="button" class="ca-notice" ${competitionDetailAttrs(urgent)}>
    <span>${esc(urgent.shortName||urgent.name)} 报名截止</span>
    <time datetime="${esc(urgent.registrationEnd)}">${competitionClock(urgent.registrationEnd).slice(5).replace('-','/').replace('T',' ')}</time>${icon('chevron')}</button>`:'';
  return `<section class="ca-sheet" aria-label="全年赛程">
      <div class="ca-overview"><dl class="ca-summary">${info}</dl>${notice}</div>
      ${schedule.length?calendarChart(schedule,year)+calendarAgenda(schedule,year):empty('本赛季暂无比赛','切换赛季查看其他比赛。')}
      <div class="ca-legend">${legend.map(([key,text])=>`<span><i class="ca-${key}"></i>${text}</span>`).join('')}${month>=0 && month<=12?'<span class="ca-legend-today"><i></i>今天</span>':''}</div>
      <p class="ca-foot">参考月份与计划节点仅供备赛，不触发提醒。${audience?'参赛意向对实验室成员可见，可随时撤回。正式报名请按主办方通知办理。':''}</p>
    </section>`;
}
