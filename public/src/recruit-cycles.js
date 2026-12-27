'use strict';

// 管理页从工作区显示状态。写入前再取得最新人数，提交时携带届次与版本。
const recruitCyclePanel = (() => {
  const path = '/recruit/cycles';
  const writable = () => can('page:recruit.admin') && can('action:recruit.manage');
  const labels = {
    open: ['招新中', '开放考核账号注册，本届考核人员可以登录。'],
    closed: ['报名截止', '停止注册，已报名的本届考核人员仍可登录并继续考核。'],
    ended: ['招新结束', '考核账号已停止注册和登录，管理员仍可定档。正式成员不受影响。'],
    scheduled: ['尚未开始', '到达开始时间后，本届考核账号将开放注册和登录。'],
  };
  const dates = [['opensAt', '开放报名'], ['closesAt', '截止报名'], ['endsAt', '结束招新']];
  const timeInput = date => date ? new Date(Date.parse(date) + 8 * 3600000).toISOString().slice(0, 16) : '';
  const timeLabel = date => timeInput(date).replace('T', ' ') || '—';
  const timeISO = value => value ? value + ':00+08:00' : null;
  const metrics = items => `<dl class="rc-metrics">${items.map(([label, value]) =>
    `<div><dt>${label}</dt><dd>${esc(value ?? '—')}</dd></div>`).join('')}</dl>`;
  const checkbox = (label, name = 'confirmed') => `<label class="rc-confirm"><input type="checkbox" name="${name}" required><span>${label}</span></label>`;
  const impact = stats => metrics([['本届报名', stats.total], ['考核中', stats.running], ['未定档总数', stats.undecided], ['未归还借用单', stats.loans]]);
  const modeBtn = (label, mode, cls = '') => btn(label, 'rc-mode', cls, `data-id="${mode}"`);

  function panel() {
    const c = db.recruitCycle;
    if (!c || !can('page:recruit.admin')) return {tools: '', card: ''};
    const [label, description] = labels[c.state];
    const tools = btn(icon('book') + ' 历届档案', 'rc-archive') + btn(icon('history') + ' 操作记录', 'rc-log');
    const controls = [];
    if (writable()) {
      controls.push(btn(icon('tool') + ' 招新设置', 'rc-settings'));
      if (c.state === 'ended') {
        controls.push(modeBtn('恢复本届', 'restore'), btn(icon('plus') + ' 新建届次', 'rc-create', 'primary'));
      } else {
        controls.push(c.state === 'open' ? modeBtn('截止报名', 'closed', 'primary')
          : modeBtn(c.state === 'closed' ? '重新开放报名' : '立即开启', 'open', 'primary'));
        controls.push(modeBtn('结束招新', 'ended', 'danger'));
      }
    }
    const upcoming = dates.filter(([key]) => c.state !== 'ended' && Date.parse(c[key]) > serverNow().getTime()
      && (c.state !== 'closed' || key === 'endsAt'));
    const card = `<section class="rc-card rc-${esc(c.state)}" aria-label="本届招新">
      <div class="rc-summary">
        <div class="rc-heading"><span class="rc-status">${label}</span><h2>${esc(c.name)}</h2></div>
        <p>${description}</p>
        ${upcoming.length ? `<div class="rc-timing" title="北京时间">${upcoming.map(([key, text]) =>
          `<span>${icon('clock')}${timeLabel(c[key])} ${text}</span>`).join('')}</div>` : ''}
      </div>
      ${controls.length ? `<div class="rc-controls">${controls.join('')}</div>` : ''}
    </section>`;
    return {tools, card};
  }

  let requestId = 0;
  async function read(suffix, show, edit = false) {
    requirePermission(can('page:recruit.admin') && (!edit || writable()));
    const generation = sessionGeneration;
    const token = ++requestId;
    const dialog = document.querySelector('#modal[open] #modal-form');
    const data = await API.request(path + suffix);
    if (generation !== sessionGeneration || view !== 'recruit-admin' || token !== requestId ||
        dialog !== document.querySelector('#modal[open] #modal-form')) return;
    requirePermission(can('page:recruit.admin') && (!edit || (writable() && data.canManage)));
    if (edit && (db.recruitCycle.id !== data.current.id || db.recruitCycle.state !== data.current.state)) {
      await API.load();
      render();
      return toast('招新状态已变化，请核对后重新操作。', true);
    }
    show(data, generation);
  }

  async function submit(c, changes, generation) {
    requirePermission(writable() && generation === sessionGeneration && view === 'recruit-admin');
    const form = document.querySelector('#modal-form');
    const {id, revision, name, mode, opensAt, closesAt, endsAt, title, message, contact} = c;
    const payload = {action: 'update', id, revision, name, mode, opensAt, closesAt, endsAt, title, message, contact, ...changes};
    await API.request(path, {method: 'POST', body: JSON.stringify(payload)});
    if (generation !== sessionGeneration) return;
    if (form === document.querySelector('#modal-form')) document.querySelector('#modal')?.close();
    if (changes.action === 'create' && view === 'recruit-admin') {
      search = filter = '';
      page = 1;
    }
    try {
      await API.load();
    } catch {
      return toast('招新设置已保存，但未能刷新名单，请手动刷新。', true);
    }
    if (generation !== sessionGeneration) return;
    render();
    toast(changes.action === 'create' ? '新届次已创建，上一届已归档。' : '招新设置已更新');
  }

  // 仅清除与手动操作冲突的定时条件，保留后续的截止或结束计划。
  function modeChanges(c, mode) {
    const now = serverNow().getTime();
    const changes = {mode};
    if (mode === 'ended') return {mode, confirmEnd: true};
    if (Date.parse(c.opensAt) > now) changes.opensAt = null;
    if (mode === 'open' && Date.parse(c.closesAt) <= now) changes.closesAt = null;
    if (Date.parse(c.endsAt) <= now) changes.endsAt = null;
    return changes;
  }

  function confirmMode(c, target, generation) {
    const [title, hint] = {
      closed: ['截止报名', '停止新注册。已报名的本届考核人员仍可登录、领板并继续考核，之后可以重新开放报名。'],
      open: ['开启招新', '立即开放注册，本届考核人员可以登录。已设置的未来截止和结束时间继续生效。'],
      ended: ['结束招新', '立即停止考核账号注册和登录。已登录的考核人员下次请求时将退出，正式成员不受影响。名单、成绩与定档记录会保留。'],
      restore: ['恢复本届', '本届考核人员可以重新登录。个人考核截止时间沿用原值，需要延长时请在名单中单独延期。'],
    }[target];
    const ending = target === 'ended';
    const restoring = target === 'restore';
    const body = `<div class="rc-modal"><h3>${esc(c.name)}</h3>${impact(c.stats)}
      <p class="${ending ? 'rc-warning' : ''}">${hint}</p>
      ${restoring ? selectField('恢复范围', 'mode', [['closed', '仅恢复本届考核，继续停止报名'], ['open', '恢复本届考核，同时开放报名']], 'closed') : ''}
      ${ending ? `<p class="rc-hint">还有 ${esc(c.stats.waiting)} 人待领板。请核对进行中的考核与未归还的借用记录，结束后将暂停发板和延期。</p>
        ${checkbox('我已核对影响范围，确认结束本届招新。')}` : ''}
    </div>`;
    modal(title, body, '确认' + title, f => {
      if (ending) requirePermission(f.has('confirmed'), '请先确认结束本届招新。');
      return submit(c, modeChanges(c, restoring ? f.get('mode') : target), generation);
    });
  }

  function settings(c, create, generation) {
    const initial = create ? {name: '', mode: 'open', title: '', message: '', contact: ''} : c;
    const editable = key => create || (c.state !== 'ended' && (c.state !== 'closed' || key === 'endsAt'));
    const dateFields = dates.map(([key, label]) =>
      field(label, key, timeInput(initial[key]), 'datetime-local', editable(key) ? '' : 'readonly')).join('');
    const body = `<div class="rc-modal rc-settings">
      ${create ? `<div class="rc-warning">新建后，「${esc(c.name)}」将永久转为只读档案，不能再恢复或定档。新一届不沿用往届考核资格。</div>${impact(c.stats)}` : ''}
      ${field('招新名称 *', 'name', initial.name, 60, 'placeholder="如 2027 春季招新"')}
      <div class="rc-section">
        <div><h3>定时开关</h3><p class="rc-hint">北京时间，留空可手动操作。${create ? '不填开始时间将立即开放报名。' :
          c.state === 'ended' ? '请先恢复本届，再调整时间。' : c.state === 'closed' ? '如需重新报名，请从状态卡开放报名。' :
          '截止报名后仍可继续考核，结束招新后考核账号将无法登录。'}</p></div>
        <div class="rc-times">${dateFields}</div>
        <div class="rc-schedule-warning" hidden>${create ? '' : impact(c.stats)}${checkbox('')}</div>
      </div>
      <div class="rc-section">
        <div><h3>招新结束提示</h3><p class="rc-hint">登录和注册时展示。标题或正文留空会使用默认寄语。</p></div>
        ${field('提示标题', 'title', initial.title, 80, 'placeholder="感谢参与，期待再见"')}
        ${area('提示正文', 'message', initial.message, 'maxlength="1000" rows="4" placeholder="可在这里写下给同学们的话…"')}
        ${field('联系方式', 'contact', initial.contact, 160, 'placeholder="选填，建议使用公开邮箱"')}
        <details class="rc-example"><summary>预览结束提示</summary><div data-rc-preview></div></details>
      </div>
      ${create ? checkbox('确认归档本届并新建届次，原有名单和成绩将保留。', 'archive') : ''}
    </div>`;
    modal(create ? '新建招新届次' : '招新设置', body, create ? '归档并新建' : '保存设置', f => {
      const data = {action: create ? 'create' : 'update', mode: initial.mode};
      for (const name of ['name', 'title', 'message', 'contact']) data[name] = f.get(name).trim();
      requirePermission(data.name, '请填写招新名称。');
      if (create) requirePermission(f.has('archive'), '请确认归档本届。');
      let previous;
      for (const [key, label] of dates) {
        const value = f.get(key);
        const unchanged = !editable(key) || value === timeInput(initial[key]);
        const when = data[key] = unchanged ? initial[key] ?? null : timeISO(value);
        if (!when) continue;
        if (!unchanged) requirePermission(Date.parse(when) > serverNow().getTime(), `${label}时间需晚于现在。`);
        if (previous) requirePermission(Date.parse(when) > previous, `${label}时间需晚于前一个时间。`);
        previous = Date.parse(when);
      }
      if (!create && c.state === 'scheduled') requirePermission(data.opensAt, '要立即开放报名，请使用状态卡上的「立即开启」。');
      if (scheduleEffect(f)) requirePermission(f.has('confirmed'), '请确认新的定时安排。');
      return submit(c, data, generation);
    });

    function scheduleEffect(data) {
      const changed = key => data.get(key) && data.get(key) !== timeInput(initial[key]);
      const effects = [];
      if (!create && c.state === 'open' && changed('opensAt')) effects.push('立即暂停注册和考核账号登录，直到设定的开始时间');
      if (changed('closesAt')) effects.push('到达报名截止时间后停止新注册');
      if (changed('endsAt')) effects.push('到达招新结束时间后停止注册和考核账号登录');
      return effects.length ? '我确认' + effects.join('，') + '。' : '';
    }
    const form = document.querySelector('#modal-form');
    const preview = form.querySelector('[data-rc-preview]');
    const warning = form.querySelector('.rc-schedule-warning');
    function update(event) {
      const values = new FormData(form);
      const effect = scheduleEffect(values);
      const check = warning.querySelector('input');
      if (dates.some(([key]) => key === event?.target?.name)) check.checked = false;
      warning.hidden = !effect;
      check.disabled = warning.hidden;
      warning.querySelector('span').textContent = effect;
      if (form.querySelector('details').open) {
        const notice = {state: 'ended'};
        for (const key of ['name', 'title', 'message', 'contact']) notice[key] = values.get(key).trim();
        preview.innerHTML = recruitAccess.card(notice, true);
      }
    }
    form.addEventListener('input', update);
    form.querySelector('details').addEventListener('toggle', update);
    update();
  }

  function showLog({current, logs}) {
    const items = (logs || []).map(log => `<li><strong>${esc(log.action)}</strong>
      <p>${esc(log.detail)}</p><small>${esc(log.actor || '系统')} · ${timeLabel(log.created)}</small></li>`);
    modal('招新操作记录', `<div class="rc-modal">
      <p class="rc-hint">本届最近更新于 ${timeLabel(current.updatedAt)}，操作人 ${esc(current.updatedBy || '系统')}。下方为所有届次最近 20 条操作，均为北京时间。</p>
      ${items.length ? `<ol class="rc-log">${items.join('')}</ol>` : '暂无招新操作记录'}
    </div>`);
  }

  function archiveList({history}) {
    if (!history.length) return modal('历届招新档案', empty('暂无往届档案', '新建下一届后，本届名单与考核成绩会保存在这里。'));
    modal('历届招新档案', `<div class="rc-modal">${history.map(c => `<div class="rc-archive-head">
      <div><h3>${esc(c.name)}</h3>
        <p class="rc-hint">${labels[c.state][0]} · 报名 ${esc(c.stats.total)} 人 · 通过 ${esc(c.stats.passed)} 人</p></div>
      ${btn('查看成绩' + icon('chevron'), 'rc-detail', '', `data-id="${esc(c.id)}"`)}
    </div>`).join('')}</div>`);
  }

  function exportRows(name, rows) {
    requirePermission(can('page:recruit.admin') && can('action:export.csv'));
    const columns = ['届次', '考核单号', '名次', '姓名', '学号', '班级', '考核积分', '通过关卡', '星数', '考核状态', '档位', '评语'];
    const data = [columns, ...rows.map(r => [name, r.id, r.rank, r.name, r.number, r.className, r.score, r.passedLevels,
      r.stars, r.status, r.grade, r.opinion])];
    // 以文本导出可能被表格软件当作公式的输入，保留逗号、引号及换行。
    const cell = value => {
      const text = String(value ?? '');
      return '"' + (/^\s*[=+@-]/.test(text) ? "'" : '') + text.replace(/"/g, '""') + '"';
    };
    const csv = data.map(row => row.map(cell).join(',')).join('\r\n');
    const href = URL.createObjectURL(new Blob(['\uFEFF', csv], {type: 'text/csv;charset=utf-8'}));
    const a = document.createElement('a');
    a.href = href;
    a.download = name.replace(/[\\/:*?"<>|]/g, '_') + '-考核档案.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  function archiveDetail({cycle, assessments, rankings}, generation) {
    const byMember = new Map(rankings.map(r => [r.memberId, r]));
    const rows = assessments.map(a => ({...byMember.get(a.memberId), ...a}))
      .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
    const {total, passed, failed} = cycle.stats;
    const rate = total ? (passed * 100 / total).toFixed(1) + '%' : '—';
    const table = dataTable({rows, footer: ''}, ['名次', '姓名', '学号 / 班级', '考核积分', '通关', '考核结论'], r => [
      esc(r.rank ?? '—'), `<strong>${esc(r.name || r.memberId)}</strong>`,
      `${esc(r.number || '—')}<small class="muted"> ${esc(r.className || '')}</small>`,
      esc(r.score ?? '—'), esc(r.passedLevels ?? '—'), esc([r.status, r.grade].filter(Boolean).join(' · ')),
    ], ['暂无考核记录', '本届暂时没有报名人员。']);
    const canExport = can('action:export.csv') && rows.length;
    modal('招新档案 · ' + esc(cycle.name), `<div class="rc-modal rc-archive">
      ${metrics([['报名人数', total], ['通过', passed], ['未通过', failed], ['通过率', rate]])}
      <p class="rc-hint">按考核名次排列，未上榜人员列在末尾。通过率按报名总人数计算。</p>${table}
    </div>`, '', null, btn(icon('arrowleft') + ' 历届档案', 'rc-archive') +
      (canExport ? `<button type="button" class="btn primary" data-rc-export>${icon('download')} 导出 CSV</button>` : ''));
    document.querySelector('[data-rc-export]')?.addEventListener('click', () => {
      if (generation === sessionGeneration) exportRows(cycle.name, rows);
    });
  }

  Object.assign(window.RECRUIT_ACTIONS, {
    'rc-mode': target => read('', ({current}, generation) => confirmMode(current, target, generation), true),
    'rc-settings': () => read('', ({current}, generation) => settings(current, false, generation), true),
    'rc-create': () => read('', ({current}, generation) => settings(current, true, generation), true),
    'rc-log': () => read('', showLog),
    'rc-archive': () => read('', archiveList),
    'rc-detail': id => read('/' + encodeURIComponent(id), archiveDetail),
  });
  return panel;
})();
