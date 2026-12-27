'use strict';
// 纳新考核：自助注册（免审核）→ 管理员确认领板并开始计时 → 48h 关卡挑战 → 定档。
// 计时起点与截止时间全部以后端为准，前端只按 serverNow() 做显示，改本地时间无效。

const RECRUIT_HOURS = 48;
const RECRUIT_TOTAL_MS = RECRUIT_HOURS * 3600 * 1000;

function myAssessment() {
  const id = me()?.id;
  return id ? (db.assessments || []).find((a) => a.memberId === id) : null;
}

function assessmentById(id) {
  return (db.assessments || []).find((a) => a.id === id);
}

function remainingMs(a) {
  if (!a || a.status !== '进行中' || !a.deadline) return null;
  return new Date(a.deadline).getTime() - serverNow().getTime();
}

function fmtRemaining(ms) {
  if (ms === null) return '—';
  if (ms <= 0) return '已到期';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const clock = [h, m, sec].map((n) => String(n).padStart(2, '0')).join(':');
  return d > 0 ? `${d} 天 ${clock}` : clock;
}

// ── 倒计时：只改一个文本节点，避免整页重渲染（保持页面稳定不刷新）──
let _countdownTimer = 0;
function stopCountdown() {
  if (_countdownTimer) {
    clearInterval(_countdownTimer);
    _countdownTimer = 0;
  }
}
function startCountdown(getDeadline) {
  stopCountdown();
  _countdownTimer = setInterval(() => {
    const el = document.querySelector('#recruit-countdown');
    if (!el) return stopCountdown();
    if (document.hidden) return;
    const ms = new Date(getDeadline()).getTime() - serverNow().getTime();
    el.textContent = fmtRemaining(ms);
    const hours = document.querySelector('#assessment-hours');
    const value = assessmentHours(ms);
    if (hours && hours.textContent !== value) hours.textContent = value;
    if (ms <= 0) stopCountdown();
    el.classList.toggle('urgent', ms > 0 && ms < 6 * 3600 * 1000);
  }, 1000);
}

// ─────────────────── 自助注册（公开页）───────────────────

function registerPage() {
  const intake = recruitAccess.current();
  if (!intake?.canRegister) return `<div class="intake-card-wrap">${recruitAccess.card(intake)}</div>`;
  const returning = recruitAccess.returning();
  const deadline = recruitAccess.dateTime(intake.closesAt);
  return `<div class="register-wrap"><div class="register-card${returning ? ' returning' : ''}">
    <div class="eyebrow">JOIN THE LAB / ${esc(intake.name || '招新报名')}</div>
    <h1>${returning ? '用原账号报名本期考核' : '注册考核账号'}</h1>
    <p class="muted">${returning ? '请用往届考核账号核验身份。报名成功后，可用原账号和密码登录，开始本期考核。' :
      '注册成功即可登录。领到开发板并由管理员确认后，开始 <b>48 小时</b>关卡挑战。'}
      ${deadline ? `<br>报名截至 ${esc(deadline)}（北京时间）。` : ''}</p>
    <div class="intake-switch">${returning ? '首次参加？<a class="intake-link" href="#register">注册新账号</a>' :
      '往届参加过考核？<a class="intake-link" href="#register/returning">用原账号报名</a>'}</div>
    <form id="register-form" novalidate>
      <input type="hidden" name="intakeId" value="${esc(intake.id || '')}">
      ${returning ? `<input type="hidden" name="returning" value="1">
      <div class="form-grid returning-fields">
        ${field('原登录账号 *', 'username', '', 30, 'autocomplete="username" autocapitalize="none" spellcheck="false"')}
        ${field('原密码 *', 'password', '', 'password', 'autocomplete="current-password"')}
        ${field('学号 *', 'number', '', 32, 'placeholder="请填写原账号登记的学号"')}
      </div>` : `<div class="form-grid">
        ${field('姓名 *', 'name', '', 40)}
        ${field('学号 *', 'number', '', 32, 'placeholder="用于核验身份"')}
        ${field('班级 *', 'className', '', 64, 'placeholder="如：计算机 2301"')}
        ${selectField('性别 *', 'gender', ['男', '女', '其他'], '男')}
        ${field('登录账号 *', 'username', '', 30, 'autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="3–30 位字母、数字或下划线"')}
        ${field('联系方式', 'contact', '', 128)}
        ${field('密码 *', 'password', '', 'password', 'autocomplete="new-password" placeholder="8–64 位，含英文字母和数字"')}
        ${field('确认密码 *', 'passwordConfirm', '', 'password', 'autocomplete="new-password"')}
        ${field('邮箱 *', 'email', '', 'email', 'autocomplete="email" placeholder="考核提醒会发到这里"')}
        ${field('技术方向', 'direction', '', 128, 'placeholder="如：嵌入式 / 视觉 / 控制"')}
      </div>`}
      <div class="form-error" id="register-error" role="alert"></div>
      <div class="row" style="margin-top:20px;gap:10px">
        <button class="btn primary" type="submit">${returning ? '确认报名' : '提交注册'}</button>
        ${btn('返回登录', 'recruit-register-back')}
      </div>
    </form>
    <p class="register-note">${returning ? '忘记原账号或密码，请联系实验室管理员。' : '请使用本人的真实姓名和学号。标有 * 的项目为必填项。'}</p>
  </div></div>`;
}

async function submitRegister(f) {
  const text = (k) => String(f.get(k) || '').trim();
  const password = String(f.get('password') || '');
  const returning = text('returning') === '1';
  const payload = {intakeId:text('intakeId'), number:text('number'), username:text('username')};
  if (returning) {
    requirePermission(payload.username && password && payload.number, '请完整填写原账号、密码和学号');
  } else {
    Object.assign(payload, registrationFields(f, text, password));
  }
  await postWithPassword(returning ? '/recruit/reapply' : '/recruit/register',
    async enc => ({...payload, password:await enc(password)}));
  history.replaceState(null, '', '#');
  if(typeof render==='function')render();else renderPublicEntry();
  const input = document.querySelector('#username');
  if (input) input.value = payload.username;
  toast(returning ? '报名成功，请使用原账号和密码登录' : '注册成功，请用刚设置的账号和密码登录');
}

function registrationFields(f, text, password) {
  const name = text('name');
  requirePermission(name, '请填写姓名');
  requirePermission(text('number'), '请填写学号');
  requirePermission(text('className'), '请填写班级');
  requirePermission(/^[\p{L}\p{N}_]{3,30}$/u.test(text('username')), '登录账号须为 3–30 位字母、数字或下划线');
  requirePermission(/^(?=.*[A-Za-z])(?=.*\p{Nd}).{8,64}$/u.test(password), '密码须为 8–64 位，至少含一个英文字母和一个数字');
  requirePermission(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text('email')), '请填写有效邮箱，以接收考核提醒');
  requirePermission(password === String(f.get('passwordConfirm') || ''), '两次输入的密码不一致');
  return {
    name, className: text('className'), gender: String(f.get('gender') || '男'),
    contact: text('contact'), email: text('email'), direction: text('direction'),
  };
}

// ─────────────────── 我的考核（考核人员）───────────────────

const RECRUIT_STAGES = ['等待领板', '关卡挑战', '入组审核'];

// 单行步骤条：左栏空间有限，带描述的三卡会被压扁裁字
function recruitSteps(activeStatus) {
  const failed = activeStatus === '未通过' || activeStatus === '已超时';
  const idx = activeStatus === '待发放' ? 0 : failed || activeStatus === '已通过' ? 2 : 1;
  return `<div class="recruit-steps">${RECRUIT_STAGES.map((title, i) => {
    const cls = i < idx ? ' done' : i === idx && !failed ? ' active' : '';
    return `<span class="recruit-step${cls}">${i < idx ? icon('check') : i + 1} ${title}</span>`;
  }).join('')}</div>`;
}

function assessmentHours(ms) {
  if (ms <= 0) return '0';
  return ms < 360000 ? '<0.1' : (ms / 3600000).toFixed(1);
}
function myAssessmentPage() {
  stopCountdown();
  recruitPushBind();
  const a = myAssessment();
  const head = heading('我的考核', '完成关卡挑战，用作品说话。倒计时以服务器时间为准。',
    (a ? btn(`${icon('shield')} 查看操作引导`, 'recruit-onboarding') : '') +
    btn(`${icon('refresh')} 刷新`, 'recruit-refresh'), 'ASSESSMENT / 纳新考核');
  if (!a) {
    return `${head}${empty('还没有考核记录', '如果你是通过纳新注册的，请用注册账号登录查看。')}`;
  }

  const isRunning = a.status === '进行中';
  const remain = remainingMs(a);
  const total = RECRUIT_TOTAL_MS + (a.extendMinutes || 0) * 60000;
  const used = a.startedAt ? serverNow().getTime() - new Date(a.startedAt).getTime() : 0;
  const pct = Math.max(0, Math.min(100, (used / total) * 100));
  const countdown = isRunning
    ? `<div class="countdown" id="recruit-countdown">${fmtRemaining(remain)}</div>`
    : `<div class="countdown idle">${esc(a.status)}</div>`;

  // 统计卡的数值位只放数字或极短值：.stat-value 是 28px 字号，塞「待发放」这类
  // 中文长词会显得笨重（工作台里该位置放的都是数字）。状态改放 foot 的徽标。
  const mineRank = (db.rankings || []).find((r) => r.memberId === me()?.id);
  const hoursLeft = isRunning ? `<span id="assessment-hours">${esc(assessmentHours(remain))}</span>` : null;
  const stats = `<div class="stats">
    ${statsCard('剩余时间', hoursLeft ?? '—', hoursLeft ? '小时' : '', 'clock', isRunning ? 'orange' : '', `<span>${a.deadline ? '截止 ' + fmt(a.deadline, true) : '等待管理员确认领板'}</span>`)}
    ${statsCard('通关进度', mineRank ? mineRank.passedLevels : 0, '关', 'trophy', '', '<span>按要求提交作品并等待审核</span>')}
    ${statsCard('考核积分', mineRank ? mineRank.score : 0, '分', 'check', 'green', `<span>${mineRank ? '排行榜第 ' + mineRank.rank + ' 名' : '通关即得分'}</span>`)}
    ${statsCard('入组审核结果', a.grade || '—', '', 'pin', a.grade ? 'green' : '', `<span>${badge(a.status)}</span>`)}
  </div>`;

  // 版面沿用工作台那套：page-fit + stats + grid-main grid-fill，
  // 面板内部各自滚动，整页正好一屏，不会往下溢出。
  // flex:none —— 不被 grid-fill 的等高拉伸压缩，否则面板内的步骤条会被裁字
  const clockPanel = `<section class="panel" style="flex:none"><div class="panel-head"><div><h2>剩余时间</h2><p>${isRunning ? '管理员确认领板后开始计时' : '尚未开始计时'}</p></div><span class="small muted">${a.deadline ? '截止 ' + fmt(a.deadline, true) : '—'}</span></div><div class="panel-body">${countdown}<div class="recruit-progress"><div class="recruit-progress-head"><span>时间进度</span><b>${Math.round(pct)}%</b></div><div class="recruit-bar"><i style="width:${pct}%"></i></div><small class="muted">${isRunning ? '已用 ' + fmtRemaining(used) + ' / 共 ' + (RECRUIT_HOURS + (a.extendMinutes || 0) / 60).toFixed(1) + ' 小时' : '管理员确认领板后开始计时'}</small></div>${recruitSteps(a.status)}</div></section>`;

  // 紧凑 chip：左栏空间有限，带两行说明的大卡会撑出面板边界（需滚动）
  const linksPanel = `<section class="panel"><div class="panel-head"><div><h2>现在可以做什么</h2><p>按顺序推进</p></div></div>
    <div class="recruit-links">
      <button class="recruit-link" data-action="nav" data-view="levels" title="${a.status === '待发放' ? '先查看关卡要求，管理员确认领板后可提交' : '查看关卡要求和提交状态'}">${icon('trophy')}<strong>关卡挑战</strong></button>
      <button class="recruit-link" data-action="nav" data-view="recruit-ranking" title="实时查看自己的排名与得分">${icon('grid')}<strong>考核排行榜</strong></button>
      <button class="recruit-link" data-action="nav" data-view="seats" title="仅供参观，熟悉实验室环境">${icon('pin')}<strong>实验室大厅</strong></button>
    </div>
  </section>`;

  const detailPanel = `<section class="panel"><div class="panel-head"><div><h2>考核详情</h2><p>关键节点一览</p></div><span class="small muted">${esc(a.id)}</span></div><div class="panel-body">${details([
    ['当前状态', a.status],
    ['计时起点', a.startedAt ? fmt(a.startedAt, true) : '未开始'],
    ['截止时间', a.deadline ? fmt(a.deadline, true) : '未开始'],
    ['累计延期', a.extendMinutes ? a.extendMinutes + ' 分钟' : '无'],
    ['领板确认人', a.confirmedBy ? member(a.confirmedBy)?.name || a.confirmedBy : '待管理员确认'],
    ['考核结果', a.grade ? `${a.status} · ${a.grade}` : a.status],
  ])}${a.opinion ? `<p class="recruit-opinion">评语：${esc(a.opinion)}</p>` : ''}<div class="recruit-notes"><strong>考核说明</strong><ul><li>按本次考核安排完成关卡，提交作品，由审核人按关卡满分直接评分。</li><li>作品成绩与通关积分分别记录；积分按当前规则结算，可能包含首通或活动奖励。</li><li>入组结果由管理员审核。通过前的成绩保留在考核榜作为历史记录，通过后新增积分只计入积分排行榜。</li></ul></div></div></section>`;

  if (isRunning && a.deadline) startCountdown(() => a.deadline);
  return `<div class="page-fit">${head}${messageViewed('assessment',a.id)}${stats}<div class="grid-main grid-fill"><div>${clockPanel}${linksPanel}</div><div>${detailPanel}</div></div></div>`;
}

// ─────────────────── 首次登录引导 ───────────────────

const RECRUIT_ONBOARDING = [
  ['认识你的界面', '你现在的身份是「考核人员」，只会看到考核相关的入口，界面更干净。',
    ['左侧菜单：我的考核、关卡挑战、考核排行榜、实验室大厅', '顶栏铃铛：考核提醒与结果通知都会出现在这里', '右上角头像：修改资料与密码']],
  ['看懂倒计时', '首页顶部就是你剩下的时间，它按服务器时间计算，改本机时间不会变多。',
    ['管理员确认你领到开发板的那一刻，48 小时开始', '剩余 6 小时内倒计时会转为警示色', '到期未完成审核的记录会按既有规则结算为「已超时」']],
  ['完成关卡挑战', '领板确认前可先看题目。管理员确认领板并开始计时后，可提交作品图片或视频。',
    ['提交后状态变为待审核', '被驳回可以修改后重新提交', '每关按实际分数评分，提交时无需选择档位；是否入组以最终审核结果为准']],
  ['参观与排名', '座位图只是让新人熟悉实验室环境；你不需要打卡，成长直接体现在排行榜上。',
    ['实验室大厅：能看到谁在实验室、在做什么，但仅供参观', '考核人员不参与打卡，不用刷码到岗', '考核积分按当前积分规则累计；关卡成绩、积分和入组审核结果分别展示']],
];

let _onboardingStep = 0;

function showOnboardingStep() {
  const [title, text, tips] = RECRUIT_ONBOARDING[_onboardingStep];
  const last = _onboardingStep === RECRUIT_ONBOARDING.length - 1;
  const dots = RECRUIT_ONBOARDING.map((_, i) => `<span class="onb-dot${i === _onboardingStep ? ' on' : ''}"></span>`).join('');
  modal(
    `第 ${_onboardingStep + 1} / ${RECRUIT_ONBOARDING.length} 步 · ${title}`,
    `<div class="onb-body"><p>${text}</p><ul class="onb-tips">${tips.map((t) => `<li>${t}</li>`).join('')}</ul><div class="onb-dots">${dots}</div></div>`,
    '',
    null,
    btn(last ? '我明白了，开始挑战' : '下一步', last ? 'recruit-onb-done' : 'recruit-onb-next', 'primary'),
  );
}

function recruitOnboardingGate() {
  const a = myAssessment();
  if (!a || a.onboardingShown) return;
  _onboardingStep = 0;
  showOnboardingStep();
}

async function onboardingNext() {
  if (_onboardingStep < RECRUIT_ONBOARDING.length - 1) {
    _onboardingStep += 1;
    showOnboardingStep();
  }
}

async function onboardingDone() {
  await API.request('/recruit/onboarding', { method: 'POST', body: '{}' });
  const a = myAssessment();
  if (a) a.onboardingShown = true;
  document.querySelector('#modal')?.close();
  toast('引导已关闭，随时可在「我的考核」页重新打开');
}

// ─────────────────── 考核管理（管理员）───────────────────

function recruitAdminPage() {
  recruitPushBind();
  const all = (db.assessments || []).slice().sort((x, y) => {
    const rank = (a) => (a.status === '待发放' ? 0 : a.status === '进行中' ? 1 : 2);
    return rank(x) - rank(y) || String(x.deadline || x.created).localeCompare(String(y.deadline || y.created));
  });
  const waiting = all.filter((a) => a.status === '待发放');
  const running = all.filter((a) => a.status === '进行中');
  const done = all.filter((a) => !['待发放', '进行中'].includes(a.status));
  const urgent = running.filter((a) => {
    const r = remainingMs(a);
    return r !== null && r < 6 * 3600 * 1000;
  });

  const cycle = recruitCyclePanel();
  const canIssue = !['ended', 'scheduled'].includes(db.recruitCycle?.state);
  const head = heading('考核管理', '确认领板后开始 48 小时计时，到期自动标记为已超时。',
    cycle.tools + btn(`${icon('refresh')} 刷新`, 'recruit-refresh'), 'ASSESSMENTS / 纳新考核');

  const stats = `<div class="recruit-status-filters" role="group" aria-label="按考核状态筛选">${[
    ['待发放','待发放',waiting.length], ['进行中','计时中',running.length], ['即将到期','不足 6 小时',urgent.length],
    ['已定档','已结束',done.length], ['','全部',all.length],
  ].map(([id,label,count]) => `<button type="button" data-action="recruit-filter" data-id="${id}" aria-pressed="${(filter || '') === id}"><span>${label}</span><strong>${count}</strong></button>`).join('')}</div>`;

  const subset = filter === '即将到期' ? urgent : filter === '已定档' ? done : all.filter(a => !filter || a.status === filter);
  const visible = subset.filter(a => {
    const m = member(a.memberId);
    return matches(a.id,m?.name,m?.number,m?.className,a.opinion);
  });
  const p = paginate(visible);
  const rows = dataTable(
    p,
    ['学生', '学号 / 班级', '状态', '剩余时间', '领板确认', '操作'],
    (a) => {
      const m = member(a.memberId);
      const remain = remainingMs(a);
      const isUrgent = remain !== null && remain < 6 * 3600 * 1000;
      const ops = [];
      if (canIssue && can('action:recruit.confirm') && a.status === '待发放') ops.push(recordButton('确认领板', 'recruit-confirm', a.id));
      if (['进行中', '已超时'].includes(a.status)) {
        if (canIssue && can('action:recruit.extend')) ops.push(recordButton('延期', 'recruit-extend', a.id));
        if (can('action:recruit.decide')) ops.push(recordButton('定档', 'recruit-decide', a.id));
      }
      if (!ops.length) ops.push(`<span class="muted small">${a.status === '待发放' && !canIssue ? '暂停发放' : ['已通过','未通过'].includes(a.status) ? '已结束' : '仅查看'}</span>`);
      return [
        `<strong>${esc(m?.name || a.memberId)}</strong><small class="mono muted"> ${esc(a.id)}</small>${messageTargetBadge('assessment',a.id)}`,
        `${esc(m?.number || '—')}<small class="muted"> ${esc(m?.className || '')}</small>`,
        badge(a.grade ? `${a.status} · ${a.grade}` : a.status),
        a.status === '进行中'
          ? `<span class="${isUrgent ? 'recruit-urgent' : ''}">${fmtRemaining(remain)}</span>`
          : '<span class="muted">—</span>',
        a.deviceNote ? esc(a.deviceNote) : (a.confirmedBy ? '<span class="muted">已确认 · 无备注</span>' : '<span class="muted">未确认</span>'),
        `<div class="row" style="gap:4px;flex-wrap:wrap">${ops.join('')}</div>`,
      ];
    },
    ['暂无考核记录', canIssue ? '成员自助注册后会自动出现在这里。' : '本届尚无符合条件的考核记录。'],
  );

  return `<div class="page-fit recruit-admin-page">${head}${cycle.card}${stats}<section class="panel"><div class="panel-head"><h2>考核名单 <span>${visible.length} 人</span></h2><span class="small muted">默认待发放优先，计时中按剩余时间排序</span></div>${toolbar('搜索学生、学号、班级或考核单号…',['待发放','进行中','即将到期','已通过','未通过','已超时','已定档'].map(s=>[s,s==='已定档'?'已结束':s]))}${rows}</section></div>`;
}

function recruitConfirmModal(id) {
  requirePermission(can('action:recruit.confirm'));
  const a = assessmentById(id);
  const m = a && member(a.memberId);
  modal(
    '确认领板 · 开始计时',
    `<div class="notice">确认 ${esc(m?.name || '')} 已现场领到开发板。确认瞬间即写入 48 小时计时起点，学生端倒计时立刻开始。</div>
     <div class="form-grid" style="margin-top:14px">
       ${field('发放设备备注', 'deviceNote', '', 128, 'placeholder="如：STM32F407 探索板 ×1"')}
       ${field('关联借用单号', 'deviceLoan', '', 32, 'placeholder="可选，P2 自动生成"')}
     </div>`,
    '确认领板并开始计时',
    async (f) => {
      await API.request(`/recruit/${id}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ deviceNote: f.get('deviceNote').trim(), deviceLoan: f.get('deviceLoan').trim() }),
      });
      await API.load();
      document.querySelector('#modal')?.close();
      render();
      toast('已确认领板，48 小时计时开始');
    },
  );
}

function recruitExtendModal(id) {
  requirePermission(can('action:recruit.extend'));
  const a = assessmentById(id);
  modal(
    '延长考核时间',
    `<div class="notice">进行中的考核从原截止时间顺延，已超时的从现在起增加可用时间，最少 30 分钟。当前剩余：<b>${fmtRemaining(remainingMs(a))}</b></div>
     <div class="form-grid" style="margin-top:14px">${field('延长分钟数（30～10080）*', 'minutes', 30, 'number', 'min="30" max="10080" step="1" required')}</div>`,
    '确认延长',
    async (f) => {
      await API.request(`/recruit/${id}/extend`, { method: 'POST', body: JSON.stringify({ minutes: Number(f.get('minutes')) }) });
      await API.load();
      document.querySelector('#modal')?.close();
      render();
      toast('已延长考核时间');
    },
  );
}

function recruitDecideModal(id) {
  requirePermission(can('action:recruit.decide'));
  const a = assessmentById(id);
  const m = a && member(a.memberId);
  if (!a) return toast('考核单已更新，请刷新后重试', true);
  const generation = sessionGeneration;
  modal(
    '考核定档',
    `<div class="notice">对 ${esc(m?.name || '')}（${esc(a?.id || '')}）给出考核结论。提交后会通知本人，定档后不能再次提交。</div>
     <div class="form-grid" style="margin-top:14px">
       ${selectField('结论 *', 'decision', [['pass', '通过'], ['fail', '未通过']], 'pass')}
       ${selectField('通过档位 *', 'grade', ['一档', '二档', '三档'], '二档')}
     </div>
     <div class="field full" style="margin-top:14px"><label for="f-opinion">评语</label><textarea id="f-opinion" name="opinion" maxlength="256" placeholder="会展示给学生"></textarea></div><output class="decision-summary" aria-live="polite"></output>`,
    '提交定档',
    async (f) => {
      if (generation !== sessionGeneration) return;
      const decision = String(f.get('decision'));
      requirePermission(['pass','fail'].includes(decision), '请选择结论');
      requirePermission(decision !== 'pass' || ['一档','二档','三档'].includes(f.get('grade')), '通过时请选择档位');
      await API.request(`/recruit/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, grade: decision === 'pass' ? String(f.get('grade')) : '', opinion: f.get('opinion').trim() }),
      });
      if (generation !== sessionGeneration) return;
      await API.load();
      if (generation !== sessionGeneration) return;
      document.querySelector('#modal')?.close();
      render();
      toast('定档完成');
    },
  );
  const form = document.querySelector('#modal-form');
  const output = form?.querySelector?.('.decision-summary');
  if (!output) return;
  const {decision, grade, opinion} = form.elements;
  function update() {
    const pass = decision.value === 'pass';
    grade.disabled = !pass;
    grade.required = pass;
    grade.closest('.field').hidden = !pass;
    opinion.placeholder = pass ? '可填写成长建议，会展示给学生' : '建议说明未通过原因，会展示给学生';
    output.textContent = pass ? `通过 · ${grade.value}，考核成员将转为正式成员，当前成绩保留。` : '未通过 · 不设置档位，结论和评语将归档。';
    form.querySelector('[type="submit"]').textContent = pass ? `确认通过 · ${grade.value}` : '确认未通过';
  }
  form.addEventListener('change',update);
  update();
}

// ─────────────────── 考核排行榜 ───────────────────

function rankingRefresh() {
  return API.load().then(() => {
    render();
    if (view === 'levels' && _levelDetail?.level && document.querySelector('#modal[open] .lv-detail')) {
      levelDetailModal(_levelDetail.level.id);
    }
  }).catch((e) => toast(e.message, true));
}

// ── 推送：管理员确认领板/延期/定档后，学生端与考核管理页即时重拉快照 ──
// 推送进程不在线时静默失效，靠页面上的「刷新」按钮兜底（与座位模块同一套降级策略）。
let _recruitPushBound = false;
function recruitPushBind() {
  if (_recruitPushBound || typeof pushOn !== 'function') return;
  _recruitPushBound = true;
  pushOn('recruit.refresh', () => {
    if (['my-assessment', 'recruit-admin', 'recruit-ranking'].includes(view) || (view === 'levels' && me()?.role === 'assess')) {
      rankingRefresh();
    }
  });
}

function recruitRankingPage() {
  recruitPushBind();
  const rows = db.rankings || [];
  const meId = me()?.id;
  const pos = rows.findIndex(r => r.memberId === meId);
  const mine = rows[pos];
  const head = heading('考核排行榜', '保留考核期间的成绩与排名。通过入组后，历史成绩继续展示，之后新增的闯关积分只计入积分排行榜。',
    btn(`${icon('refresh')} 刷新`, 'recruit-ranking-refresh'), 'RANKING / 纳新考核');
  if (!rows.length) {
    return `<div class="page-fit">${head}${empty('还没有参与者', '考核人员注册后会自动出现在榜单里。')}</div>`;
  }

  const passedTotal = rows.reduce((n, r) => n + (r.passedLevels || 0), 0);
  const gap = pos > 0 ? Math.max(0, rows[pos - 1].score - mine.score) : 0;
  const distance = pos === 0 ? '目前第一名' : gap ? `距上一名 ${gap} 分` : '与上一名同分';
  const stats = `<div class="recruit-position"><div>${mine
    ? `<strong>我的排名 · 第 ${esc(mine.rank)} 名</strong><span>${esc(mine.score)} 分 · 通关 ${esc(mine.passedLevels)} 关 · ${distance}</span>`
    : '<strong>考核概况</strong>'}</div>
    <span>${rows.length} 人参与 · 共通关 ${passedTotal} 次 · 榜首 ${esc(rows[0].score)} 分</span></div>`;

  // 榜单沿用积分排行榜那套 lb-podium / lb-list 样式，两个榜单观感保持一致，
  // 名次用平台的方角数字牌而不是奖牌表情，避免与整体视觉语言冲突。
  const podium = `<div class="lb-podium">${rows
    .slice(0, 3)
    .map((r, i) => `<div class="lb-top${i === 0 ? ' first' : ''}${r.memberId === meId ? ' is-me' : ''}"><span class="lb-rank">${r.rank}</span>${avatar(member(r.memberId) || { name: r.name })}<strong>${esc(r.name)}</strong><small>${esc(r.className || '—')}${r.historical?' · 已通过 · 历史成绩':''}</small><b>${r.score}<i>分</i></b></div>`)
    .join('')}</div>`;

  const p = paginate(rows, typeof window !== 'undefined' && window.innerHeight < 760 ? 5 : 7);
  const list = p.rows
    .map((r) => `<div class="lb-row${r.memberId === meId ? ' is-me' : ''}"><span class="lb-rank">${r.rank}</span><strong>${esc(r.name)}</strong><small class="muted" ${r.historical?`title="历史成绩统计至 ${esc(fmt(r.scoreUntil,true))}"`:''}>${esc(r.className || '—')} · 通关 ${r.passedLevels} 关${r.historical?' · 已通过 · 历史成绩':''}</small><span class="lb-pts">${r.score}<i>分</i></span></div>`)
    .join('');

  return `<div class="page-fit recruit-ranking">${head}${stats}${podium}<section class="panel"><div class="panel-head"><div><h2>全部排行</h2><p>按考核积分排序；已通过成员保留截至通过时的成绩，后续积分不计入本榜。</p></div><span class="small muted">共 ${rows.length} 人</span></div><div class="lb-list">${list || `<div class="empty small">${icon('trophy')}暂无记录</div>`}</div>${p.footer}</section></div>`;
}

window.registerPage = registerPage;
window.recruitRankingPage = recruitRankingPage;
window.submitRegister = submitRegister;
window.recruitOnboardingGate = recruitOnboardingGate;
window.RECRUIT_ACTIONS = {
  'recruit-status-retry': () => recruitAccess.refresh(),
  'recruit-register-open': () => {
    location.hash = 'register';
  },
  'recruit-register-back': () => {
    history.replaceState(null, '', '#');
    if(typeof render==='function')render();else renderPublicEntry();
  },
  'recruit-filter': id => { filter = id || ''; page = 1; render(); },
  'recruit-refresh': async () => {
    await API.load();
    render();
    toast('已刷新');
  },
  'recruit-onboarding': () => {
    _onboardingStep = 0;
    showOnboardingStep();
  },
  'recruit-onb-next': onboardingNext,
  'recruit-onb-done': onboardingDone,
  'recruit-confirm': recruitConfirmModal,
  'recruit-extend': recruitExtendModal,
  'recruit-decide': recruitDecideModal,
  'recruit-ranking-refresh': rankingRefresh,
};
