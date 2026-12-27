'use strict';

let _lastGps = null;

function _position(pos) {
  return { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
}

// 位置（可选）：先试高精度 8s，失败再退到网络定位 15s；两段都失败也不阻断打卡。
function getLocation() {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('当前浏览器不支持定位'));
      return;
    }
    const ask = (high, done, failed) =>
      navigator.geolocation.getCurrentPosition(done, failed, {
        enableHighAccuracy: high,
        timeout: high ? 8000 : 15000,
        maximumAge: 10 * 60 * 1000,
      });
    ask(true, (pos) => resolve(_position(pos)), () =>
      ask(false, (pos) => resolve(_position(pos)), () => reject(new Error('未取到位置，不影响打卡'))),
    );
  });
}

function buildCheckinBody(photo, code, gps) {
  const form = new FormData();
  form.append('photo', photo);
  form.append('code', String(code || '').trim().toUpperCase());
  if (gps && gps.latitude != null && gps.longitude != null) {
    form.append('latitude', String(gps.latitude));
    form.append('longitude', String(gps.longitude));
  }
  return form;
}

function _placeText(c) {
  return c.latitude != null && c.longitude != null
    ? `${icon('pin')} ${c.latitude.toFixed(4)}, ${c.longitude.toFixed(4)}`
    : `${icon('pin')} 未记录位置`;
}

function checkinsPage() {
  const meId = me().id;
  const isStaff = can('*') || (can('page:checkins') && ['teacher','manager'].includes(me().role));
  const records = (db.checkins || []).filter(c => isStaff || c.memberId === meId);
  const list = records
    .filter(
      (c) =>
        !search ||
        matches(
          isStaff ? member(c.memberId)?.name || '' : '',
          c.latitude ?? '',
          c.longitude ?? '',
          fmt(c.created, true),
        ),
    )
    .filter((c) => !filter || c.memberId === filter)
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
  const p = paginate(list, typeof window !== 'undefined' && window.innerHeight < 800 ? 4 : 8);
  const today = memberToday();
  /* 我自己的在席状态：onDuty 由后端按 signout_at 判定；签退后座位上的小人会消失 */
  const myToday = today.record;
  const actionBtn = !myToday
    ? ''
    : myToday.onDuty === true
      ? btn(`${icon('logout')} 离开时签退`, 'checkin-signout','primary')
      : '<span class="badge green">今日已签退</span>';
  const qrBtn = can('action:checkin.qrcode') ? btn(`${icon('grid')} 展示现场签到码`, 'checkin-qr') : '';
  const scanned = pendingScanCode();
  const next = !can('action:checkin.create') ? '' : myToday ? actionBtn : scanned && today.state !== 'visitor'
    ? btn('提交现场照片', 'checkin-new', 'primary') : memberAction('怎样扫码签到？','scan','','grid');
  const hint = !can('action:checkin.create') ? '当前账号可查看签到记录。' : !myToday && scanned && today.state !== 'visitor'
    ? '已取得签到码，请尽快提交现场照片。过期后请重新扫码。' : today.hint;
  const now = new Date();
  const monthly = list.reduce((n, c) => {
    const date = new Date(c.created);
    return n + Number(date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear());
  }, 0);
  const memberOptions = isStaff ? [...new Set(records.map(c => c.memberId))].map(id => [id, member(id)?.name || id]) : [];
  return `<div class="page-fit people-attendance">
    ${heading(memberMode() ? '签到与签退' : '实验室打卡', isStaff ? '查看成员签到与签退记录。' : can('action:checkin.create') ? '每天记录一次到场，离开前请签退。' : '查看我的到场记录。', qrBtn, 'CHECK-IN / 到场签到')}
    <section class="people-today">
      <div><strong>${esc(today.label)}</strong><p>${esc(hint)}</p></div>${next}
    </section>
    <details class="people-counts"><summary>${isStaff ? '到场记录' : '我的记录'} · 本月 ${monthly} 次 · 共 ${list.length} 次</summary>
      <p>按当前筛选统计。现场照片供管理人员核验，定位为选填。${today.state === 'present' ? '22:30 仍在席且已开启邮件通知的成员会收到返宿提醒。' : ''}</p>
    </details>
    <section class="panel"><div class="toolbar">
      <div class="search-field">${icon('search')}<input aria-label="搜索打卡记录" id="search" placeholder="${isStaff ? '搜索成员、时间…' : '搜索时间…'}" value="${esc(search)}"></div>
      ${isStaff ? `<select aria-label="成员筛选" id="filter">${options(memberOptions, filter, '全部成员')}</select>` : ''}
      ${can('action:checkin.refresh')?btn('刷新','checkin-refresh','text-btn'):''}
    </div><div class="checkin-grid">${
      p.rows.length ? p.rows.map(c => {
        const url = c.photo?.startsWith('/') ? c.photo : (c.photo ? '/' + c.photo : '');
        const name = isStaff ? member(c.memberId)?.name || c.memberId : '我';
        const photo = url ? uxThumbnail(url,'打卡现场照片').replace('<img ', '<img width="320" height="200" fetchpriority="low" ') : icon('pin');
        return `<figure class="checkin-card">
          <button type="button" class="checkin-photo" data-action="task-lightbox" data-url="${esc(url)}" aria-label="查看${esc(name)}的打卡原图" ${url ? '' : 'disabled'}>${photo}</button>
          <figcaption><strong>${esc(name)}</strong><small>${fmt(c.created, true)}</small><small class="muted">${_placeText(c)}</small></figcaption>
        </figure>`;
      }).join('') : empty('暂无打卡记录', filter || search ? '请尝试其他筛选条件。' : isStaff ? '目前还没有成员打卡。' : '到场后扫描现场二维码开始。')
    }</div>${p.footer}</section>
  </div>`;
}

async function checkinNow() {
  requirePermission(can('action:checkin.create'));
  _lastGps = null;
  const scanned = pendingScanCode();
  const codeStatus = scanned
    ? `<div class="gps-status ok">${icon('check')}<span>已扫码：<b class="mono">${esc(scanned)}</b></span></div>`
    : `<div class="gps-status">${icon('grid')}<span>还没扫码：请扫实验室屏幕上的二维码，或手动输入 8 位签到码</span></div>`;
  modal(
    '实验室打卡',
    `<div class="notice">用微信 / QQ 的「扫一扫」或手机相机扫描实验室屏幕上的签到二维码，再拍一张现场照片。位置是可选信息，取不到也能打卡。</div><div class="field" style="margin-bottom:16px"><label>签到码 *</label>${codeStatus}<input name="code" id="checkin-code" value="${esc(scanned)}" maxlength="8" autocomplete="off" spellcheck="false" placeholder="8 位签到码" style="margin-top:8px;text-transform:uppercase"></div><div id="scan-validity" class="notice" role="status">正在确认签到码有效期…</div><div class="field" style="margin-bottom:16px"><label>现场照片 *（≤ 8MB）</label><input type="file" name="photo" id="checkin-photo" accept="image/*" capture="environment" required></div><div class="field"><label>位置（可选）</label><div id="gps-status" class="gps-status">${icon('clock')}<span>正在尝试获取…</span></div></div>`,
    '确认打卡',
    async (f) => {
      const photo = f.get('photo') || document.querySelector('#checkin-photo')?.files?.[0];
      requirePermission(photo && photo.name, '请选择现场照片');
      requirePermission(photo.size <= 8 * 1024 * 1024, '照片不能超过 8MB');
      const code = String(f.get('code') || '').trim();
      requirePermission(code, '请先扫描现场二维码，或手动输入签到码');
      await API.request('/checkins', { method: 'POST', body: buildCheckinBody(photo, code, _lastGps) });
      clearScanCode();
      audit(_lastGps ? `扫码打卡 · ${_lastGps.latitude.toFixed(4)}, ${_lastGps.longitude.toFixed(4)}` : '扫码打卡');
      await API.load();
      document.querySelector('#modal')?.close();
      render();
      toast('打卡成功');
    },
  );
  uxScanValidity(scanned);
  // 位置异步获取，不阻塞弹窗；失败只提示，不影响提交
  getLocation()
    .then((gps) => {
      _lastGps = gps;
      const el = document.querySelector('#gps-status');
      if (el) {
        el.innerHTML = `${icon('check')}<span>已记录位置：${gps.latitude.toFixed(4)}, ${gps.longitude.toFixed(4)}</span>`;
        el.classList.add('ok');
      }
    })
    .catch((err) => {
      const el = document.querySelector('#gps-status');
      if (el) {
        el.innerHTML = `${icon('close')}<span>${esc(err.message)}</span>`;
        el.classList.add('err');
      }
    });
}

// 扫了码但还没登录：登录成功后自动接着完成打卡
function maybeOpenScannedCheckin() {
  const code = pendingScanCode();
  if (!code || !me() || !can('action:checkin.create')) return;
  // 有强制弹窗（完善资料 / 首次改密）时先让路，签到码继续保存在当前会话中
  if (document.querySelector('#modal')?.open) return;
  const today = new Date().toDateString();
  const mine = (db.checkins || []).find((c) => c.memberId === me().id && new Date(c.created).toDateString() === today);
  go('checkins');
  if (mine) {
    clearScanCode();
    toast(mine.onDuty ? '今天已经打卡过了，明天再来' : '今天已签退，明天再来');
    return;
  }
  checkinNow();
}

// ── 管理端：实验室屏幕上的签到二维码（全屏展示 + 到点自动换码）──
let _qrTimer = null;
let _qrLeft = 0;

async function checkinQrBoard() {
  requirePermission(can('action:checkin.qrcode'));
  const d = document.createElement('dialog');
  d.className = 'qr-board';
  d.setAttribute('aria-label', '实验室签到二维码');
  d.innerHTML = `<div class="qr-board-inner"><div class="qr-board-head"><div><h2>实验室签到二维码</h2><p class="muted">成员用微信 / QQ「扫一扫」或手机相机扫描后打开打卡窗口。</p></div><button class="icon-btn" data-action="checkin-qr-close" aria-label="关闭二维码">${icon('close')}</button></div><div class="qr-board-body"><div class="qr-holder">${icon('clock')}<span class="muted">加载中…</span></div><div class="qr-code-text"><span class="mono" id="qr-code-value">————</span><small id="qr-countdown">正在取码…</small></div></div></div>`;
  d.addEventListener('close', () => {
    if (_qrTimer) {
      clearInterval(_qrTimer);
      _qrTimer = null;
    }
    d.remove();
  });
  document.body.append(d);
  d.showModal();
  await _qrRefresh();
  _qrTimer = setInterval(_qrTick, 1000);
}

async function _qrRefresh() {
  try {
    const info = await API.request('/checkins/code');
    _qrLeft = info.secondsLeft;
    const holder = document.querySelector('.qr-holder');
    if (holder) holder.innerHTML = `<img src="${esc(info.qr)}" alt="签到二维码">`;
    const value = document.querySelector('#qr-code-value');
    if (value) value.textContent = info.code;
  } catch (e) {
    _qrLeft = 15;
    const holder = document.querySelector('.qr-holder');
    if (holder) holder.innerHTML = `<span class="muted">${esc(e.message || '取码失败')}</span>`;
  }
}

function _qrTick() {
  _qrLeft -= 1;
  const el = document.querySelector('#qr-countdown');
  if (_qrLeft <= 0) {
    if (el) el.textContent = '正在换码…';
    _qrRefresh();
    return;
  }
  if (el) el.textContent = `${_qrLeft} 秒后自动换码`;
}

function checkinQrClose() {
  const d = document.querySelector('.qr-board');
  if (d) d.close();
}

async function checkinSignout() {
  requirePermission(can('action:checkin.create'));
  modal(
    '离开实验室前签退',
    '<p style="line-height:1.9;font-size:13px">签退后今天不能再打卡，你在实验室座位图上的小人会立刻消失。确定离开实验室吗？</p>',
    '确认签退',
    async () => {
      await API.request('/checkins/signout', { method: 'POST' });
      audit('签退 · 离开实验室');
      await API.load();
      document.querySelector('#modal')?.close();
      render();
      toast('已签退，座位上的小人已消失');
    },
  );
}

async function checkinRefresh() {
  requirePermission(can('action:checkin.refresh'));
  await API.load();
  render();
  toast('已刷新');
}

window.checkinsPage = checkinsPage;
window.captureScanCode = captureScanCode;
window.maybeOpenScannedCheckin = maybeOpenScannedCheckin;
window.CHECKIN_ACTIONS = {
  'checkin-new': checkinNow,
  'checkin-signout': checkinSignout,
  'checkin-done': () => toast('今天已签退，明天再来'),
  'checkin-refresh': checkinRefresh,
  'checkin-qr': checkinQrBoard,
  'checkin-qr-close': checkinQrClose,
};
