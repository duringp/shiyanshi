'use strict';
// 邮件提醒：SMTP 配置 + 规则模板 + 发送日志。发送由后端 cron (send_reminders) 与审批回执触发。

const EMAIL_RULE_META = {
  announcement_published: { label: '新公告发布', hint: '发布公告并选择发送邮件时触发。可用变量：{title}、{content}' },
  checkin_return: { label: '22:30回宿舍与签退提醒', hint: '每天22:30，仅提醒当天已签到且尚未签退、接收邮件的成员；变量：{name}、{checkinTime}、{reminderTime}、{date}' },
  task_due: { label: '任务临近截止', hint: '任务截止前 {hours} 小时提醒负责人' },
  task_assigned: { label: '任务指派', hint: '指派/转派任务时即时发送通知邮件' },
  loan_overdue: { label: '借用已逾期', hint: '借用超过预计归还时间后提醒' },
  competition_deadline: { label: '比赛报名截止', hint: '报名截止前 {hours} 小时提醒全体成员' },
  competition_start: { label: '比赛开赛提醒', hint: '开赛前 {hours} 小时提醒全体成员' },
  leave_result: { label: '请假审批结果', hint: '审批通过/拒绝时即时发送回执' },
  loan_reviewed: { label: '借用审批结果', hint: '审批通过/拒绝时即时发送回执' },
  loan_issued: { label: '借用发放', hint: '确认发放时即时发送回执' },
  asset_repaired: { label: '维修完成', hint: '维修完成时即时通知管理人员' },
  custom: { label: '自定义', hint: '预留规则，可在模板中自行编写' },
};
const EMAIL_TIMED_RULES = new Set(['task_due', 'competition_deadline', 'competition_start']);

let _emailStatus = null;
let _emailCfg = null;
let _emailRules = null;
let _emailLogs = null;
let _emailRuleKey = '';
let _emailRuleSaving = false;
const _emailRuleDrafts = new Map();

let _emailSynced = '', _emailResult = '', _emailBusiness = '', _ruleBusiness = '';
const EMAIL_BUSINESS = {task:'任务', competition:'比赛', loan:'借用', leave:'请假', asset:'资产', level:'关卡', recruit:'纳新', checkin:'打卡', announcement:'公告'};
const emailBusiness = key => EMAIL_BUSINESS[String(key).split('_')[0]] || '其他';
function emailBusinesses(keys, selected) {
  const groups = [...new Set(keys.map(emailBusiness))];
  if (selected && !groups.includes(selected)) groups.push(selected);
  return options([['','全部业务'], ...groups.map(group => [group, group])], selected);
}
function emailReset() {
  _emailSynced = _emailResult = _emailBusiness = _ruleBusiness = '';
  _emailStatus = _emailCfg = _emailRules = _emailLogs = null;
  _emailRuleKey = '';
  _emailRuleSaving = false;
  _emailRuleDrafts.clear();
}

function _mockCfg() {
  return { smtpHost: '', smtpPort: 465, smtpUser: '', passwordSet: false, fromAddr: '', useSsl: true, enabled: false };
}
function _mockRules() {
  return Object.entries(EMAIL_RULE_META).map(([key, meta]) => ({
    key, label: meta.label, enabled: false, hoursBefore: 24, subjectTpl: '', bodyTpl: '',
  }));
}

async function ensureEmail(kind) {
  if ((kind==='cfg'&&_emailCfg)||(kind==='rules'&&_emailRules)||(kind==='logs'&&_emailLogs)) return;
  return uxResource('email-'+kind,()=>CONFIG.mode==='api'?API.request('/email/'+({cfg:'config',rules:'rules',logs:'logs'}[kind])):kind==='cfg'?_mockCfg():kind==='rules'?_mockRules():[],data=>{if(kind==='cfg')_emailCfg=data;if(kind==='rules')_emailRules=data;if(kind==='logs'){_emailLogs=data;_emailSynced=new Date().toLocaleString('zh-CN');}});
}

function emailSummary(cfg) {
  const missing = [!cfg.smtpHost && '服务器', !cfg.smtpUser && '账号', !cfg.passwordSet && '密码'].filter(Boolean);
  const test = _emailLogs.find(l=>l.ruleKey==='custom' && !l.objId && l.subject==='【具身智能实验室】邮件服务测试');
  const result = test ? new Date(test.sentAt).toLocaleString('zh-CN')+' · '+(test.ok?'发送成功':'发送失败 · '+(test.error || '没有返回失败原因')) : '最近 100 条记录中没有测试邮件';
  return `<p>${cfg.enabled?'已开启发送':'已关闭发送'} · ${missing.length ? '待补充'+missing.join('、') : '已填写必填项'}</p>
    <p class="mail-result ${test && !test.ok?'mail-error':''}">上次测试 · ${esc(result)}</p>`;
}

function emailLogRows() {
  const rows = _emailLogs.filter(l=>(!_emailResult || (l.ok?'ok':'failed')===_emailResult) &&
    (!_emailBusiness || emailBusiness(l.ruleKey)===_emailBusiness));
  if (!rows.length) {
    if (_emailResult || _emailBusiness) return empty('没有符合条件的发送记录', btn('清除筛选','email-clear-filters','small'));
    const config = !_emailCfg.enabled || !_emailCfg.smtpHost || !_emailCfg.smtpUser || !_emailCfg.passwordSet;
    const message = config ? '邮件发送已关闭或配置不完整' : _emailRules.some(r=>r.enabled) ? '已启用提醒，近期没有发送记录' : '还没有启用提醒规则';
    return empty('暂无发送记录', message+btn(config?'检查配置':'查看提醒规则','ui-tab','small',`data-tabs="email" data-id="${config?'cfg':'rules'}"`));
  }
  return rows.map(l=>{
    const label = _emailRules.find(r=>r.key===l.ruleKey)?.label || l.ruleKey;
    return `<div class="activity-item"><strong>${esc(l.recipient)}</strong> · ${esc(l.subject || label)}
      <small>${esc(label)} · ${new Date(l.sentAt).toLocaleString('zh-CN')} · ${l.ok?'成功':`<b class="mail-error">失败 · ${esc(l.error || '没有返回失败原因')}</b>`}</small></div>`;
  }).join('');
}

function emailLogCard() {
  return `<section class="panel"><div class="panel-head"><div><h2>发送日志</h2>
    <p>最近 100 条 · ${_emailRules.filter(r=>r.enabled).length} 条规则已启用</p><p>同步于 ${esc(_emailSynced)}</p></div>
    ${btn('刷新','email-refresh','small')}</div>
    <div class="toolbar mail-filters"><select id="email-log-result" aria-label="发送结果">${options([['','全部结果'],['failed','失败'],['ok','成功']],_emailResult)}</select>
    <select id="email-log-business" aria-label="发送业务">${emailBusinesses(_emailLogs.map(l=>l.ruleKey),_emailBusiness)}</select></div>
    <div id="email-log-rows" class="panel-body full-log" aria-live="polite">${emailLogRows()}</div></section>`;
}

function emailRulePreview(rule) {
  const target = {task_due:'任务负责人',task_overdue:'任务负责人',task_assigned:'任务受指派人',loan_overdue:'借用人',loan_reviewed:'借用人',loan_issued:'借用人',leave_result:'请假申请人',level_submitted:'关卡审核人员',checkin_return:'当天签到但未签退的成员'}[rule.key]
    || (rule.key.startsWith('recruit_') ? '对应考核成员' : '按业务触发时的收件范围确定');
  return `<strong>模板预览 · ${esc(target)}</strong><p>${esc(rule.subjectTpl || '未填写标题')}</p><p>${esc(rule.bodyTpl || '未填写正文')}</p>`;
}

function emailRuleEditor(saved) {
  const rule = {...saved, ..._emailRuleDrafts.get(saved.key)};
  const hasHours = EMAIL_TIMED_RULES.has(rule.key);
  const hint = (EMAIL_RULE_META[rule.key]?.hint || '').replace('{hours}', rule.hoursBefore);
  return `<article class="rule-editor">
    <header class="email-rule-heading">
      <div><h3 tabindex="-1">${esc(rule.label)}</h3>${hint ? `<p>${esc(hint)}</p>` : ''}</div>
      <label class="check-label"><input type="checkbox" data-email-field="enabled" ${rule.enabled ? 'checked' : ''} ${_emailRuleSaving ? 'disabled' : ''}> 启用</label>
    </header>
    <fieldset class="email-rule-fields${hasHours ? ' has-hours' : ''}" ${_emailRuleSaving ? 'disabled' : ''}>
      <div class="field">
        <label for="email-rule-subject">标题模板</label>
        <input id="email-rule-subject" data-email-field="subjectTpl" value="${esc(rule.subjectTpl)}" maxlength="200" placeholder="例如：任务【{title}】即将截止">
      </div>
      ${hasHours ? `<div class="field email-rule-hours">
        <label for="email-rule-hours">提前提醒（小时）</label>
        <input id="email-rule-hours" type="number" data-email-field="hoursBefore" min="1" max="720" value="${esc(rule.hoursBefore)}">
      </div>` : ''}
      <div class="field email-rule-message">
        <label for="email-rule-body">正文模板</label>
        <div class="email-rule-body-wrap" data-value="${esc(rule.bodyTpl)}">
          <textarea id="email-rule-body" data-email-field="bodyTpl" rows="4" maxlength="2000" placeholder="例如：{name}，你好…">
${esc(rule.bodyTpl)}</textarea>
        </div>
        <p class="email-template-hint">保留模板中的花括号变量，例如 {name} 和 {title}，发送时会填入对应内容。</p>
      </div>
    </fieldset>
    <div id="email-preview">${emailRulePreview(rule)}</div>
  </article>`;
}

function emailRuleWorkspace() {
  const rules = _emailRules.filter(r=>!_ruleBusiness || emailBusiness(r.key)===_ruleBusiness);
  const current = rules.find(rule => rule.key === _emailRuleKey) || rules[0];
  if (!current) return empty('暂无邮件提醒规则', btn('刷新','email-refresh'));
  _emailRuleKey = current.key;
  return `<div class="email-rule-picker field">
    <label for="email-rule-picker">选择提醒规则</label>
    <select id="email-rule-picker">${options(rules.map(rule => [rule.key, rule.label+(rule.enabled?' · 已启用':' · 已关闭')]), current.key)}</select>
  </div>
  <nav class="email-rule-nav" aria-label="提醒规则">${rules.map(rule =>
    `<button type="button" class="email-rule-choice" data-action="email-select-rule" data-id="${esc(rule.key)}" aria-current="${rule.key === current.key ? 'true' : 'false'}">${esc(rule.label)}<small>${rule.enabled?'已启用':'已关闭'}</small></button>`
  ).join('')}</nav>
  ${emailRuleEditor(current)}`;
}

const emailRuleStatus = () => _emailRuleDrafts.size
  ? `${_emailRuleDrafts.size} 条规则有未保存修改`
  : `共 ${_emailRules?.length || 0} 条规则 · 已启用 ${_emailRules?.filter(r=>r.enabled).length || 0} 条`;

function emailReadOnly() {
  if (!_emailStatus) {
    uxResource('email-status', () => CONFIG.mode === 'api'
      ? API.request('/email/status') : {enabled:false, rules:_mockRules()},
    data => { _emailStatus = data; });
  }
  const head = heading('邮件提醒', '查看邮件发送开关与提醒规则。需要调整时请联系管理员。',
    btn(`${icon('refresh')} 刷新`, 'email-refresh'), 'EMAIL / 通知中心');
  const error = uxResourceError('email-status');
  if (error) return head + error;
  if (!_emailStatus) return head + `<section class="panel"><div class="empty">${icon('clock')}加载中…</div></section>`;
  const {enabled, rules} = _emailStatus;
  const timing = r => EMAIL_TIMED_RULES.has(r.key) ? `提前 ${esc(r.hoursBefore)} 小时`
    : r.key === 'checkin_return' ? '每日 22:30' : '按业务规则';
  return head + `<section class="panel"><div class="panel-head"><div><h2>提醒规则</h2>
    <p>${enabled ? '已开启邮件发送' : '已关闭邮件发送，已启用的规则也不会发送邮件'}</p></div></div>
    ${dataTable(paginate(rules), ['业务','规则','提醒时间','状态'],
      r => [esc(emailBusiness(r.key)),esc(r.label),timing(r),r.enabled?'已启用':'已停用'],
      ['暂无规则','管理员配置后将在此显示。'])}</section>`;
}

function emailPage() {
  if (!can('action:email.manage')) {
    if (_emailCfg || _emailRules || _emailLogs) emailReset();
    return emailReadOnly();
  }
  _emailStatus = null;
  ensureEmail('cfg');
  ensureEmail('rules');
  ensureEmail('logs');
  const canManage = can('action:email.manage');
  const head = heading('邮件提醒', '配置 SMTP 并设定提醒规则，临期任务、逾期借用与比赛报名自动发信。', canManage ? btn(`${icon('refresh')} 刷新`, 'email-refresh') : '', 'EMAIL / 通知中心');
  const failure=['cfg','rules','logs'].map(k=>uxResourceError('email-'+k)).join('');
  if(failure)return head+failure;
  if (!_emailCfg || !_emailRules || !_emailLogs) return `${head}<section class="panel"><div class="empty">${icon('clock')}加载中…</div></section>`;
  const f = _emailCfg;
  const cfgCard = `<section class="panel"><div class="panel-head"><div><h2>SMTP 配置</h2>${emailSummary(f)}</div>${canManage ? btn('保存配置', 'email-save-config', 'primary') : ''}</div><div class="panel-body"><div class="form-grid">${field('服务器地址', 'smtpHost', f.smtpHost || '', 'text', 'placeholder="smtp.example.com"')}${field('端口', 'smtpPort', f.smtpPort || 465, 'number')}${field('账号', 'smtpUser', f.smtpUser || '', '', 'autocomplete="off"')}${field(f.passwordSet ? '密码（留空不改）' : '密码', 'password', '', 'password', 'autocomplete="new-password"')}${field('发件人地址', 'fromAddr', f.fromAddr || '', 'email')}<div class="field"><label>加密方式</label><select name="useSsl"><option value="1" ${f.useSsl ? 'selected' : ''}>SSL（推荐）</option><option value="0" ${!f.useSsl ? 'selected' : ''}>STARTTLS</option></select></div><label class="check-label" style="align-self:end"><input type="checkbox" name="enabled" ${f.enabled ? 'checked' : ''}> 启用发送</label></div><p class="privacy-note">密码使用签名加密保存，不落明文。保存时可勾选“发送测试邮件”验证配置。</p></div></section>`;
  const rulesCard = `<section class="panel email-rules">
    <div class="panel-head"><div><h2>提醒规则</h2><p id="email-rule-status" role="status">${emailRuleStatus()}</p></div>${canManage ? btn(_emailRuleSaving ? '保存中…' : '保存规则', 'email-save-rules', 'primary', _emailRuleSaving || !_emailRuleDrafts.size ? 'disabled' : '') : ''}</div>
    <div class="toolbar mail-filters"><select id="email-rule-business" aria-label="规则业务">${emailBusinesses(_emailRules.map(r=>r.key),_ruleBusiness)}</select></div>
    <div class="email-rule-scroll"><div id="email-rule-workspace" class="email-rule-workspace">${emailRuleWorkspace()}</div></div>
  </section>`;
  const testBtn = canManage ? `<label class="check-label" style="margin-top:10px"><input type="checkbox" id="email-send-test"> 保存并发送测试邮件</label>` : '';
  const noEmail = (db.members || []).filter((m) => m.active && !m.email).length;
  const tip = noEmail ? `<div class="notice">${icon('bell')} 有 ${noEmail} 位在职成员尚未填写邮箱，不会收到提醒邮件。请成员在"个人中心"或管理员在"成员管理"中补填。</div>` : '';
  const cfgTab = () => tip + cfgCard + testBtn;
  const rulesTab = () => rulesCard;
  const logsTab = emailLogCard;
  return `<div class="page-fit email-page">${head}${uiTab('email', [
    ['cfg', 'SMTP 配置', cfgTab],
    ['rules', '提醒规则', rulesTab],
    ['logs', '发送日志', logsTab],
  ])}</div>`;
}

function emailSelectRule(key, fromPicker = false) {
  if (!_emailRules?.some(rule => rule.key === key) || key === _emailRuleKey) return;
  _emailRuleKey = key;
  const workspace = document.querySelector('#email-rule-workspace');
  if (!workspace) return;
  workspace.innerHTML = emailRuleWorkspace();
  if (!fromPicker) workspace.parentElement.scrollTop = 0;
  const focus = workspace.querySelector(fromPicker ? '#email-rule-picker' : '.email-rule-heading h3');
  focus?.focus({preventScroll: true});
}

document.addEventListener('change', event => {
  const {id,value} = event.target;
  if (id==='email-rule-business') {
    _ruleBusiness=value;
    document.querySelector('#email-rule-workspace').innerHTML=emailRuleWorkspace();
  }
  if (id==='email-log-result' || id==='email-log-business') {
    if (id==='email-log-result') _emailResult=value;
    else _emailBusiness=value;
    document.querySelector('#email-log-rows').innerHTML=emailLogRows();
  }
  if (event.target.id === 'email-rule-picker') emailSelectRule(event.target.value, true);
});

document.addEventListener('input', event => {
  const input = event.target;
  const field = input.dataset?.emailField;
  if (!field || !input.closest('.rule-editor') || _emailRuleSaving) return;
  const saved = _emailRules?.find(rule => rule.key === _emailRuleKey);
  if (!saved) return;
  const value = input.type === 'checkbox' ? input.checked : input.value;
  const draft = {..._emailRuleDrafts.get(saved.key)};
  if (value === saved[field] || (field === 'hoursBefore' && value === String(saved[field]))) delete draft[field];
  else draft[field] = value;
  if (Object.keys(draft).length) _emailRuleDrafts.set(saved.key, draft);
  else _emailRuleDrafts.delete(saved.key);
  document.querySelector('#email-preview').innerHTML=emailRulePreview({...saved,...draft});
  if (field === 'bodyTpl') input.parentElement.dataset.value = input.value;
  document.querySelector('#email-rule-status').textContent = emailRuleStatus();
  const save = document.querySelector('[data-action="email-save-rules"]');
  if (save) save.disabled = !_emailRuleDrafts.size;
});

async function emailSaveConfig() {
  requirePermission(can('action:email.manage'));
  const q = (s) => document.querySelector(s)?.value ?? '';
  const payload = {
    smtpHost: q('[name="smtpHost"]').trim(),
    smtpPort: Number(q('[name="smtpPort"]')) || 465,
    smtpUser: q('[name="smtpUser"]').trim(),
    fromAddr: q('[name="fromAddr"]').trim(),
    useSsl: q('[name="useSsl"]') === '1',
    enabled: !!document.querySelector('[name="enabled"]')?.checked,
    sendTest: !!document.querySelector('#email-send-test')?.checked,
  };
  const pw = q('[name="password"]');
  if (pw) payload.password = pw;
  if (CONFIG.mode === 'api') {
    const generation = sessionGeneration;
    let response;
    try {
      response = await API.request('/email/config/save', { method: 'POST', body: JSON.stringify(payload) });
    } catch (error) {
      if (generation===sessionGeneration && payload.sendTest && error.message.startsWith('配置已保存，但测试发送失败')) {
        _emailCfg=_emailLogs=null;
        if (view==='email') render();
      }
      throw error;
    }
    if (generation!==sessionGeneration) return;
    if (response.testSent) _emailCfg=_emailLogs=null;
    else _emailCfg=response;
  } else {
    _emailCfg = { ..._emailCfg, ...payload, passwordSet: !!pw };
  }
  render();
  toast(CONFIG.mode==='mock' ? '演示配置已保存，未实际发信' : payload.sendTest ? '配置已保存，测试邮件已发送（请在收件箱查收）' : '配置已保存');
}

async function emailSaveRules() {
  requirePermission(can('action:email.manage'));
  if (_emailRuleSaving || !_emailRuleDrafts.size) return;
  const rules = Array.from(_emailRuleDrafts, ([key, fields]) => {
    const patch = {key, ...fields};
    if ('hoursBefore' in fields) {
      const hours = Number(fields.hoursBefore);
      const label = _emailRules.find(rule => rule.key === key)?.label;
      requirePermission(Number.isInteger(hours) && hours >= 1 && hours <= 720, `${label}的提前时间须为 1 至 720 小时`);
      patch.hoursBefore = hours;
    }
    return patch;
  });
  const generation = sessionGeneration;
  _emailRuleSaving = true;
  render();
  try {
    const saved = CONFIG.mode === 'api'
      ? await API.request('/email/rules/save', {method: 'POST', body: JSON.stringify({rules})})
      : _emailRules.map(rule => ({...rule, ...rules.find(patch => patch.key === rule.key)}));
    if (generation !== sessionGeneration) return;
    _emailRules = saved;
    _emailRuleDrafts.clear();
    toast('提醒规则已保存');
  } finally {
    if (generation === sessionGeneration) {
      _emailRuleSaving = false;
      if (view === 'email') render();
    }
  }
}

const EMAIL_ACTIONS = {
  'email-clear-filters': () => { _emailResult=_emailBusiness=''; render(); },
  'email-refresh': () => {
    if(!uxConfirmPageLeave()) return;
    _ruleBusiness='';
    _emailStatus = _emailCfg = _emailRules = _emailLogs = null;
    render();
  },
  'email-save-config': emailSaveConfig,
  'email-save-rules': emailSaveRules,
  'email-select-rule': key => emailSelectRule(key),
};
window.EMAIL_ACTIONS = EMAIL_ACTIONS;
window.emailPage = emailPage;
