'use strict';

// Keep member filters independent of the contest list's pagination and search.
let competitionStatsState;
function competitionStatsSession() {
  return [me()?.id, sessionGeneration].join('/');
}
function competitionStatsMembers() {
  return [...new Set(competitionEligibleIds())].map(member).filter(Boolean);
}

function competitionStatsData(rows, people, filters) {
  const query = filters.query.trim().toLocaleLowerCase();
  const byId = new Map();
  for (const p of people) {
    const group = p.group || '未分组';
    if (filters.group && filters.group !== group) continue;
    if (query && !p.name.toLocaleLowerCase().includes(query)) continue;
    byId.set(p.id, { id: p.id, name: p.name, group, contests: new Set() });
  }
  // Both views use the same set of eligible IDs, even as accounts are disabled.
  const contests = rows.filter(c => !c.archived).map(c => {
    let count = 0;
    for (const id of new Set(c.interestIds || [])) {
      const person = byId.get(id);
      if (!person) continue;
      person.contests.add(c.id);
      count++;
    }
    return { id: c.id, name: c.name, label: c.shortName || c.name, count };
  });
  const ranking = [...contests].sort((a, b) => b.count - a.count);
  const max = ranking[0]?.count || 0;
  const leaders = max ? ranking.filter(c => c.count === max) : [];
  const total = contests.reduce((n, c) => n + c.count, 0);
  const interested = [...byId.values()].filter(p => p.contests.size);
  const members = filters.all ? [...byId.values()] : interested;
  members.sort((a, b) => (filters.sort === 'asc' ? 1 : -1) * (a.contests.size - b.contests.size)
    || a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id));
  return { contests, ranking, max, leaders, total, members, count: interested.length };
}

function competitionStatsSummary({ contests, count, total, leaders, max }) {
  const metrics = [
    ['赛事总数', contests.length, '场'],
    ['意向人数', count, '人'],
    ['意向人次', total, '人次'],
    ['人均意向', count ? (total / count).toFixed(1) : '—', '场'],
  ];
  return `<dl class="cs-metrics">
    ${metrics.map(([label, n, unit]) => `<div><dt>${label}</dt><dd>${n}<small>${unit}</small></dd></div>`).join('')}
    <div class="cs-leaders"><dt>热门赛事${max ? `<small>${leaders.length > 1 ? '并列 · 各 ' : ''}${max} 人</small>` : ''}</dt>
      <dd>${leaders.length ? leaders.map(c => `<button type="button" data-action="competition-people" data-id="${esc(c.id)}" title="${esc(c.name)}">${esc(c.label)}</button>`).join('') : '暂无意向'}</dd>
    </div></dl>`;
}

function competitionStatsRanking({ ranking, max }) {
  let rank;
  const bars = ranking.map((c, i) => {
    if (!i || c.count !== ranking[i - 1].count) rank = i + 1;
    const width = max ? c.count / max * 100 : 0;
    return `<button type="button" class="cs-bar${max && rank === 1 ? ' cs-first' : ''}" data-action="competition-people" data-id="${esc(c.id)}"
        title="${esc(c.name)}" aria-label="${esc(c.name)}，${c.count} 人有意向，查看完整名单">
      <span class="cs-rank">${c.count ? String(rank).padStart(2, '0') : '—'}</span>
      <span class="cs-bar-label">${esc(c.label)}</span><span class="cs-track"><i style="width:${width}%"></i></span>
      <b>${c.count}<small> 人</small></b>${icon('chevron')}
    </button>`;
  }).join('');
  return `<section class="cs-chart">
    <header class="cs-head"><h2>赛事热度</h2><span>点击查看完整名单</span></header>${bars}</section>`;
}

function competitionStatsMatrix({ ranking: contests, members, count }, filters) {
  const title = `<header class="cs-head"><h2>成员参赛分布</h2><span aria-live="polite">${filters.all ? '全部' : '有意向'} · ${members.length} 人</span></header>`;
  if (!members.length) {
    const message = filters.query.trim() || filters.group ? '没有符合条件的成员，请调整姓名或组别。'
      : filters.all ? '本赛季暂无可显示的成员。' : '还没有人表达参赛意向。可切换至全部成员。';
    return `<section class="cs-matrix">${title}<p class="cs-empty">${message}</p></section>`;
  }
  const columns = contests.map(c => `<th scope="col"><button type="button" data-action="competition-people" data-id="${esc(c.id)}"
    title="${esc(c.name)}" aria-label="查看${esc(c.name)}完整名单">${esc(c.label)}</button></th>`).join('');
  const body = members.map(person => {
    const cells = contests.map(c => person.contests.has(c.id)
      ? `<td class="cs-yes"><span class="cs-check" role="img" aria-label="有意向"></span><span class="cs-mobile-label">${esc(c.label)}</span></td>`
      : '<td class="cs-no"><span role="img" aria-label="未选择">·</span></td>').join('');
    return `<tr><th scope="row"><button type="button" data-action="competition-person" data-id="${esc(person.id)}">
      <strong>${esc(person.name)}</strong><small>${esc(person.group)}</small>
      </button></th>${cells}<td class="cs-sum">${person.contests.size}<small> 场</small></td></tr>`;
  }).join('');
  return `<section class="cs-matrix">${title}
    <div class="cs-grid" tabindex="0" role="region" aria-label="参赛意向明细">
      <table aria-label="成员参赛分布，${count} 人有意向" style="--cs-columns:${contests.length}">
        <thead><tr><th scope="col">成员 / 组别</th>${columns}<th scope="col">合计</th></tr></thead>
        <tbody>${body}</tbody></table>
    </div></section>`;
}

function competitionStatsOutput(rows, people, filters) {
  const data = competitionStatsData(rows, people, filters);
  return competitionStatsSummary(data) + (data.contests.length
    ? `<div class="cs-panels">${competitionStatsRanking(data)}${competitionStatsMatrix(data, filters)}</div>`
    : '<p class="cs-empty">当前赛季暂无未归档的赛事。</p>');
}

function competitionStats(rows, year) {
  const session = competitionStatsSession();
  if (competitionStatsState?.session !== session || competitionStatsState.year !== year) {
    competitionStatsState = { session, year, query: '', group: '', all: false, sort: 'desc' };
  }
  const filters = competitionStatsState;
  filters.ids = new Set(rows.map(c => c.id));
  const people = competitionStatsMembers();
  const groups = [...new Set(people.map(p => p.group || '未分组'))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  if (!groups.includes(filters.group)) filters.group = '';
  return `<section class="cs-view" aria-label="${esc(year)} 年参赛意向统计">
    <div class="cs-controls">
      <label class="cs-search">${icon('search')}<input type="search" data-cs-filter="query" value="${esc(filters.query)}" placeholder="搜索成员姓名" aria-label="搜索成员姓名"></label>
      <select data-cs-filter="group" aria-label="按组别筛选">${options(groups, filters.group, '全部组别')}</select>
      <select data-cs-filter="sort" aria-label="按成员意向数量排序">${options([['desc','意向从多到少'],['asc','意向从少到多']], filters.sort)}</select>
      <div class="cs-mode" role="group" aria-label="成员显示范围">
        <button type="button" data-action="competition-stats-scope" data-id="interested" aria-pressed="${!filters.all}">有意向</button>
        <button type="button" data-action="competition-stats-scope" data-id="all" aria-pressed="${filters.all}">全部成员</button>
      </div>
    </div>
    <div class="cs-output">${competitionStatsOutput(rows, people, filters)}</div>
    <p class="cs-note">意向人数按成员去重，人次按每人选择的比赛数累计。人均意向只统计已选择比赛的成员。</p>
  </section>`;
}

// Refresh the charts only, preserving focus, cursor and text composition.
function competitionStatsRefresh(root) {
  const state = competitionStatsState;
  if (!root || state?.session !== competitionStatsSession()) return;
  const rows = db.competitions.filter(c => state.ids.has(c.id));
  root.querySelector('.cs-output').innerHTML = competitionStatsOutput(rows, competitionStatsMembers(), state);
}
function competitionStatsAction(type, b) {
  if (type !== 'competition-stats-scope') return;
  const root = b.closest('.cs-view');
  if (!root || competitionStatsState?.session !== competitionStatsSession()) return;
  competitionStatsState.all = b.dataset.id === 'all';
  root.querySelectorAll('.cs-mode button').forEach(btn => btn.setAttribute('aria-pressed', String(btn === b)));
  competitionStatsRefresh(root);
}
function competitionStatsChange(e) {
  const field = e.target.dataset?.csFilter;
  if (!field || e.isComposing) return;
  const root = e.target.closest('.cs-view');
  if (!root || competitionStatsState?.session !== competitionStatsSession()) return;
  if (!['query', 'group', 'sort'].includes(field) || competitionStatsState[field] === e.target.value) return;
  competitionStatsState[field] = e.target.value;
  competitionStatsRefresh(root);
}
for (const event of ['input', 'change', 'compositionend']) {
  document.addEventListener(event, competitionStatsChange);
}
