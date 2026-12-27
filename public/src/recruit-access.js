'use strict';

// 访客与退出工作台后的登录页共用状态。只替换招新区域，保留正在输入的账号、密码。
const recruitAccess = (() => {
  const endedTitle = '感谢参与，期待再见';
  const endedMessage = '本次招新已结束，考核账号的登录通道也已关闭。感谢你把时间和热情投入这段探索。无论结果如何，都愿这段经历能为你的下一次尝试添一份底气。\n\n山高路远，探索不止。期待下一次与你相遇。';
  const known = ['open','scheduled','closed','ended'];
  const returning = () => location.hash === '#register/returning';
  const registering = () => typeof location !== 'undefined' && (location.hash === '#register' || returning());
  const homepage = '<a class="intake-link" href="/">了解实验室 <span aria-hidden="true">↗</span></a>';
  let status = null, active = false, timer, sequence = 0, pendingNotice = null;

  function current() {
    return CONFIG.mode === 'mock' ? {state:'open', canRegister:true} : status;
  }
  function dateTime(value) {
    if (!value || !Number.isFinite(Date.parse(value))) return '';
    return new Date(value).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', month:'long', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false});
  }
  function summary(data) {
    switch (data?.state) {
      case 'closed': return ['本期报名已截止', '已报名的同学仍可登录，继续完成考核。'];
      case 'scheduled': return ['本期招新尚未开始', dateTime(data.opensAt) ? dateTime(data.opensAt) + ' 开放报名（北京时间），期待你的加入。' : '请留意实验室后续的招新通知。'];
      case 'ended': return ['本期招新已结束', '感谢你的关注与支持，期待下一次与你相遇。'];
      case 'unavailable': return ['暂时无法获取招新安排', '请稍后重试。'];
      default: return ['正在查询招新安排…', ''];
    }
  }
  function entry() {
    const data = current();
    if (data?.canRegister) return '<div class="register-entry">还没有账号？<button type="button" class="text-btn" data-action="recruit-register-open">注册参加纳新考核</button></div>';
    const [title, message] = summary(data);
    return `<div class="intake-banner"><strong>${esc(title)}</strong>
      ${data?.state === 'unavailable' ? btn('重试', 'recruit-status-retry') : data ? homepage : ''}
      ${message ? `<p>${esc(message)}</p>` : ''}
    </div>`;
  }
  function card(data, preview = false) {
    const [heading, detail] = summary(data);
    const ended = data?.state === 'ended', previous = data?.state === 'previous';
    const title = ended ? data.title || endedTitle : previous ? '上期招新已结束' : heading;
    const message = ended ? data.message || endedMessage : previous ? data.message || '原考核账号的登录通道已关闭。感谢你的参与。' : detail;
    const action = previous && data.canRegister ? '<a class="intake-link" href="#register/returning">报名本期考核 ↗</a>'
      : data?.state === 'unavailable' ? btn('重试', 'recruit-status-retry') : homepage;
    return `<article class="intake-card">
      <div class="intake-brand">${labMark()}<span>${esc(data?.name || '具身智能实验室')}</span></div>
      <h2>${esc(title)}</h2>
      ${message ? `<p class="intake-message">${esc(message.replace(/\n具身智能实验室\s*$/, ''))}</p>` : ''}
      ${data?.contact ? `<p class="intake-contact">${esc(data.contact)}</p>` : ''}
      ${ended || previous ? '<p class="intake-sign">具身智能实验室</p>' : ''}
      ${preview ? '' : `<div class="intake-actions">${btn('返回登录','recruit-register-back','primary')}${action}</div>`}
    </article>`;
  }
  function showNotice() {
    if (!pendingNotice) return;
    const error = pendingNotice;
    pendingNotice = null;
    const previous = error.recruitState === 'previous';
    const data = { ...(previous || status?.state === error.recruitState ? status : {}), state:error.recruitState, message:error.message };
    if (previous) data.name = '';
    const password = document.querySelector('#password');
    if (password) password.value = '';
    const dialog = document.createElement('dialog');
    dialog.className = 'intake-dialog';
    dialog.setAttribute('aria-labelledby','intake-heading');
    dialog.innerHTML = card(data);
    dialog.querySelector('h2').id = 'intake-heading';
    dialog.querySelector('button').removeAttribute('data-action');
    dialog.addEventListener('click', e => {
      if (e.target.closest('a,button')) dialog.close();
    });
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    document.body.append(dialog);
    dialog.showModal();
  }
  function paint(data) {
    const before = status;
    status = data;
    if (registering()) {
      // 同一期继续填写时不丢草稿；截止或切换批次时移除旧表单。
      if (data?.canRegister && before?.canRegister && before.id === data.id) return;
      const root = document.getElementById('app');
      if (root && !me()) root.innerHTML = registerPage();
    } else {
      const host = document.getElementById('recruit-entry');
      if (host) host.innerHTML = entry();
    }
  }
  function schedule() {
    clearTimeout(timer);
    if (!active || document.hidden) return;
    const now = Date.now();
    const times = [status?.opensAt, status?.closesAt, status?.endsAt].map(Date.parse).filter(time => time > now);
    timer = setTimeout(refresh, Math.min(status?.state === 'unavailable' ? 15000 : 90000, ...times.map(time => time - now + 500)));
  }
  async function refresh() {
    if (!active) return;
    clearTimeout(timer);
    const ticket = ++sequence;
    try {
      const data = await API.request('/recruit/status', {cache:'no-store', timeout:4000});
      if (ticket !== sequence) return;
      if (!known.includes(data?.state)) throw new Error('招新状态不可用');
      if (!status || data.revision !== status.revision || data.state !== status.state || data.id !== status.id) paint(data);
    } catch {
      if (ticket === sequence && !status) paint({state:'unavailable'});
    } finally {
      if (ticket === sequence) {
        schedule();
        showNotice();
      }
    }
  }
  function mount() {
    if (CONFIG.mode !== 'api' || typeof document.getElementById !== 'function') return;
    if (!active) {
      active = true;
      refresh();
    }
  }
  function reset() {
    active = false;
    pendingNotice = status = null;
    sequence++;
    clearTimeout(timer);
    document.querySelector('.intake-dialog')?.remove?.();
  }
  // 登录失败、旧会话失效、填写报名表期间状态变化分别由服务器明确标识。
  function denied(error, form = false) {
    if (!error.recruitState) return false;
    if (form) {
      paint(known.includes(error.recruitState) ? {state:error.recruitState} : null);
      if (error.recruitState === 'changed') toast('招新批次已更新，请核对本期信息后重新填写。');
    } else {
      pendingNotice = error;
      if (active && (status?.state === error.recruitState || (error.recruitState === 'previous' && status?.canRegister))) showNotice();
    }
    if (active) refresh();
    return true;
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
    else clearTimeout(timer);
  });
  window.addEventListener('pageshow', e => { if (e.persisted) refresh(); });
  return {current, registering, returning, dateTime, entry, card, mount, refresh, reset, denied};
})();
