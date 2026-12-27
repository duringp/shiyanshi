'use strict';
// 积分中心：排行榜（周/月/累计）+ 管理侧规则配置。发放逻辑在后端流程节点完成。

let _lbCache = {};
let pointsPeriod = 'all';
let _rulesCache = null;

function _mockLeaderboard(period) {
  return {
    period,
    ranking: (db.members || [])
      .filter((m) => m.active)
      .map((m) => ({ memberId: m.id, name: m.name, group: m.group || '', points: m.points || 0 }))
      .sort((a, b) => b.points - a.points)
      .slice(0, 30),
  };
}

function ensureLeaderboard(period) {
  return uxResource('leaderboard-'+period,
    ()=>CONFIG.mode==='api'?API.request('/points/leaderboard?period='+period):_mockLeaderboard(period),
    data=>{_lbCache[period]=data;},{owner:'leaderboard',cached:!!_lbCache[period]});
}

function leaderboardPage() {
  const staffConfig = can('action:points.rules');
  const head = heading('积分排行榜', '打卡、任务评分与按时归还都会计入积分，监督成员成长。', btn(`${icon('refresh')} 刷新`, 'lb-refresh') + (can('action:points.manual') ? btn(`${icon('plus')} 手动调分`, 'points-manual', 'primary') : ''), 'POINTS / 积分中心');
  const tabs = `<div class="view-tabs">${[
    ['week', '本周'],
    ['month', '本月'],
    ['all', '累计'],
  ].map(([k, l]) => `<button class="vt ${pointsPeriod === k ? 'active' : ''}" data-action="lb-period" data-id="${k}">${l}</button>`).join('')}</div>`;
  if(uxResourceError('leaderboard-'+pointsPeriod))return head+tabs+uxResourceError('leaderboard-'+pointsPeriod);
  ensureLeaderboard(pointsPeriod);
  if (!_lbCache[pointsPeriod]) {
    return `${head}${tabs}<section class="panel"><div class="empty">${icon('clock')}加载中…</div></section>`;
  }
  const ranking = _lbCache[pointsPeriod].ranking || [];
  const podium = `<div class="lb-podium">${
    ranking.length
      ? ranking
          .slice(0, 3)
          .map(
            (r, i) =>
              `<div class="lb-top${i === 0 ? ' first' : ''}"><span class="lb-medal m${i + 1}">${Number(r.rank)||i + 1}</span><button type="button" data-action="${memberHomeAction(r.memberId, 'member-detail')}" data-id="${esc(r.memberId)}" aria-label="${esc(r.name)}的主页">${avatar(member(r.memberId) || { name: r.name })}</button><strong>${esc(r.name)}</strong><small>${esc(r.group || '—')}</small><b>${r.points}<i>分</i></b></div>`,
          )
          .join('')
      : `<div class="empty small">${icon('trophy')}暂无积分数据</div>`
  }</div>`;
  const p = paginate(ranking, typeof window !== 'undefined' && window.innerHeight < 760 ? 5 : 7);
  const rows = p.rows
    .map(
      (r, i) =>
        `<div class="lb-row${r.memberId===me()?.id?' is-me':''}"><span class="lb-rank">${Number(r.rank) || p.offset + i + 1}</span><strong>${esc(r.name)}</strong><small class="muted">${esc(r.group || '—')}</small><button class="text-btn" data-action="${memberHomeAction(r.memberId, 'member-detail')}" data-id="${esc(r.memberId)}">查看</button><span class="lb-pts">${r.points}<i>分</i></span></div>`,
    )
    .join('');
  const rankPanel = () => `${podium}<section class="panel"><div class="panel-head"><div><h2>全部排行</h2><p>${{ week: '本周', month: '本月', all: '累计' }[pointsPeriod]}积分</p></div><span class="small muted">共 ${ranking.length} 人</span></div><div class="lb-list">${rows || `<div class="empty small">${icon('users')}暂无记录</div>`}</div>${p.footer}</section>`;
  const rulesPanel = () => pointsRulesCard();
  return `<div class="page-fit">${head}${tabs}${uiTab('lb', staffConfig ? [['rank', '排行榜', rankPanel], ['rules', '积分规则', rulesPanel]] : [['rank', '排行榜', rankPanel]])}</div>`;
}

async function ensureRules(){if(_rulesCache)return;return uxResource('point-rules',()=>CONFIG.mode==='api'?API.request('/points/rules'):[],data=>{_rulesCache=data;});}

function pointsExample(key, points, enabled) {
  if (!enabled) return '已停用，不计分';
  if (points === '' || !Number.isInteger(Number(points))) return '请填写整数';
  const value = Number(points);
  if (key === 'level_score') return `成绩 8 分 × ${value} = ${8 * value} 积分`;
  if (key === 'task_complete') return `任务评分 4 × ${value} = ${4 * value} 积分`;
  if (key === 'level_first_bonus') return `普通关 ${value} 积分 · 活动关 ${value * 2} 积分`;
  return `每次 ${value > 0 ? '+' : ''}${value} 积分`;
}

function pointsRulesCard() {
  if(uxResourceError('point-rules'))return uxResourceError('point-rules');
  if (!_rulesCache) {
    ensureRules();
    return '<div class="state-loading" role="status">正在读取积分规则…</div>';
  }
  const rows = _rulesCache
    .map(
      (r) =>
        `<div class="rule-row"><div><strong>${esc(r.label)}</strong><small class="muted">${esc(({level_score:'实际成绩 × 倍率；默认1分成绩=1积分',task_complete:'任务审核分（1～5分）× 单位积分',level_first_bonus:'首个通过奖励；活动关卡翻倍'})[r.key] || '每次满足条件时结算单位积分')}</small><output class="points-example">${pointsExample(r.key,r.points,r.enabled)}</output></div><div class="row" style="gap:10px"><label class="small muted">${r.key==='level_score'?'倍率':'分值'} <input type="number" class="rule-points" data-key="${esc(r.key)}" min="${r.key==='level_score'?0:-100}" max="1000" value="${r.points}" style="width:64px"></label><label class="check-label"><input type="checkbox" class="rule-enable" data-key="${esc(r.key)}" ${r.enabled ? 'checked' : ''}> 启用</label></div></div>`,
    )
    .join('');
  return `<section class="panel points-rules"><div class="panel-head"><div><h2>积分规则</h2><p class="points-changes" role="status">尚未修改 · 保存后生效</p></div>${btn('保存规则', 'rule-save', 'primary')}</div><div class="rule-list">${rows}</div></section>`;
}

function lbPeriod(mode) {
  pointsPeriod = ['week', 'month', 'all'].includes(mode) ? mode : 'all';
  render();
}

async function rulesSave() {
  requirePermission(Array.isArray(_rulesCache), '积分规则尚未加载，请刷新后重试');
  const generation=sessionGeneration;
  const rules = _rulesCache.map((r) => {
    const input=document.querySelector(`.rule-points[data-key="${r.key}"]`);
    const raw=input?.value ?? String(r.points);
    const points=Number(raw);
    requirePermission(String(raw).trim()!=='' && Number.isInteger(points) && points>=(r.key==='level_score'?0:-100) && points<=1000,
      `${r.label}的分值必须是 ${r.key==='level_score'?0:-100} 到 1000 之间的整数`);
    return {...r, points, enabled: document.querySelector(`.rule-enable[data-key="${r.key}"]`)?.checked ?? r.enabled};
  });
  if (CONFIG.mode === 'api') {
    const data=await API.request('/points/rules/save', { method: 'POST', body: JSON.stringify({ rules }) });
    if(generation!==sessionGeneration)return;
    requirePermission(Array.isArray(data?.rules), '保存响应异常，请刷新核对规则');
    _rulesCache = data.rules;
  } else {
    _rulesCache = rules;
  }
  render();
  toast('积分规则已保存');
}

function signedAdjustment(amount, direction) {
  const value = Number(amount);
  if (!Number.isInteger(value) || value < 1 || value > 100 || !['plus','minus'].includes(direction)) return 0;
  return direction === 'minus' ? -value : value;
}

function pointsManualForm() {
  const generation = sessionGeneration;
  const candidates = (db.members || []).filter(m => m.active);
  const label = m => [m.name, m.number, m.group].filter(Boolean).join(' · ');
  modal('手动调分', `<div class="form-grid points-adjust">
    ${field('快速查找', 'lookup', '', 'search', 'placeholder="姓名、学号或小组" autocomplete="off"')}
    ${selectField('成员 *', 'memberId', [['','请选择成员'], ...candidates.map(m => [m.id,label(m)])], '')}
    <fieldset class="points-direction"><legend>调整方向</legend>
      <label><input type="radio" name="direction" value="plus" checked>加分</label>
      <label><input type="radio" name="direction" value="minus">扣分</label>
    </fieldset>
    ${field('分值 *', 'points', '', 'number', 'min="1" max="100" step="1" inputmode="numeric" placeholder="1 至 100 的整数"')}
    ${area('调分原因 *', 'reason', '', 'maxlength="100" placeholder="请填写本次调整的具体原因"')}
    <output class="full points-preview" aria-live="polite"></output></div>`, '确认调分',
    async f => {
      if (generation !== sessionGeneration) return;
      const memberId = f.get('memberId');
      const points = signedAdjustment(f.get('points'), f.get('direction'));
      const reason = String(f.get('reason') || '').trim();
      requirePermission(candidates.some(m => m.id === memberId), '请选择成员');
      requirePermission(points !== 0, '请填写 1 至 100 的整数');
      requirePermission(reason, '请填写调分原因');
      const result = await API.request('/points/manual', {method:'POST',body:JSON.stringify({memberId,points,reason})});
      if (generation !== sessionGeneration) return;
      _lbCache = {};
      if (document.querySelector('#modal-form') === form) document.querySelector('#modal')?.close();
      await API.load();
      if (generation !== sessionGeneration) return;
      render();
      toast(result?.total != null ? `调分成功，当前累计 ${result.total} 分` : '调分成功');
    });
  const form = document.querySelector('#modal-form');
  const output = form?.querySelector?.('.points-preview');
  if (!output) return;
  const {memberId,lookup,points,direction} = form.elements;
  memberId.required = true;
  function update(event) {
    if (event?.target === lookup) {
      const query = lookup.value.trim().toLowerCase();
      const matches = candidates.filter(m => label(m).toLowerCase().includes(query));
      memberId.innerHTML = options(matches.map(m => [m.id,label(m)]), '', matches.length ? '请选择成员' : '没有匹配的成员');
      if (matches.length === 1) memberId.value = matches[0].id;
    }
    const m = candidates.find(item => item.id === memberId.value);
    const delta = signedAdjustment(points.value, direction.value);
    const before = m?.points ?? _lbCache.all?.ranking?.find(row => row.memberId === m?.id)?.points;
    const labelText = direction.value === 'minus' ? '扣分' : '加分';
    form.querySelector('[type="submit"]').textContent = '确认' + labelText;
    output.textContent = !m ? '选择成员后可预览累计积分变化。' : !delta ? '请输入 1 至 100 的整数。'
      : `${m.name} · ${delta > 0 ? '+' : ''}${delta} 分` + (before == null ? ' · 当前累计未知' : ` · 累计 ${before} → ${Number(before)+delta} 分`);
  }
  form.addEventListener('input', update);
  update();
}

document.addEventListener('input', event => {
  const panel = event.target.closest?.('.points-rules');
  if (!panel || !_rulesCache) return;
  const originals = new Map(_rulesCache.map(r => [r.key,r]));
  let count = 0;
  panel.querySelectorAll('.rule-row').forEach(row => {
    const input = row.querySelector('.rule-points');
    const enabled = row.querySelector('.rule-enable').checked;
    const key = input.dataset.key;
    const old = originals.get(key);
    const changed = !old || old.enabled !== enabled || input.value !== String(old.points);
    if (changed) count++;
    row.classList.toggle('points-changed',changed);
    row.querySelector('.points-example').textContent = pointsExample(key,input.value,enabled);
  });
  panel.querySelector('.points-changes').textContent = count ? `已修改 ${count} 项 · 保存后生效` : '尚未修改 · 保存后生效';
});

const POINTS_ACTIONS = {
  'lb-period': lbPeriod,
  'lb-refresh': () => {
    _lbCache = {};
    render();
  },
  'rule-save': rulesSave,
  'points-manual': pointsManualForm,
};
window.POINTS_ACTIONS = POINTS_ACTIONS;
window.leaderboardPage = leaderboardPage;