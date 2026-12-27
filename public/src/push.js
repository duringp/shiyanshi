'use strict';
// 实时推送（SSE）客户端：取票据 → 连 EventSource → 把事件分发给各模块。
//
// 设计要点：
//  - 这里只负责"连接与分发"，具体的本地合并/渲染由各模块自己注册（见 seats.js）
//  - 推送进程是独立小进程（lab-platform/labpush/server.py），它不在时整条链路静默降级回轮询
//  - 票据 5 分钟有效：过期前主动换票重连，避免长连接被拒后长时间收不到消息
//  - 断线退避重连；连续失败标记为"不可用"，各模块据此恢复轮询兜底

const PUSH_RETRY_MS = [2000, 4000, 8000, 15000, 30000]; // 退避到 30 秒后持续重试
const PUSH_RENEW_MS = 4 * 60 * 1000;                    // 票据 5 分钟，提前 1 分钟换票

const _pushHandlers = {};
let _es = null,
  _pushAlive = false,
  _pushTries = 0,
  _pushRetryTimer = 0,
  _pushRenewTimer = 0,
  _pushStarting = false,
  _pushEpoch = 0;

function pushOn(kind, fn) {
  (_pushHandlers[kind] = _pushHandlers[kind] || []).push(fn);
}

/* 当前推送是否连通：seats.js 用它决定轮询是"低频兜底"还是"恢复正常频率" */
function pushAlive() {
  return _pushAlive;
}

/* 推送基址：生产下发空串 = 同源（支持 BASE_PATH 子路径反代 /lab/events）；本地是 http://127.0.0.1:8002 */
function pushBase() {
  const u = db && db.push && db.push.url;
  return u ? String(u).replace(/\/+$/, '') : location.origin + (window.__APP_BASE__ || '');
}

function pushStop() {
  _pushEpoch++;
  _pushStarting=false;
  _pushTries=0;
  if (_pushRetryTimer) { clearTimeout(_pushRetryTimer); _pushRetryTimer = 0; }
  if (_pushRenewTimer) { clearTimeout(_pushRenewTimer); _pushRenewTimer = 0; }
  if (_pushAlive) { _pushAlive = false; _pushNotify(); }
  if (_es) {
    try { _es.close(); } catch (e) { /* 连接早已断开 */ }
    _es = null;
  }
}

function _pushRetry() {
  if (_pushRetryTimer) clearTimeout(_pushRetryTimer);
  const wait = PUSH_RETRY_MS[Math.min(_pushTries, PUSH_RETRY_MS.length - 1)];
  _pushTries += 1;
  _pushRetryTimer = setTimeout(() => { _pushRetryTimer = 0; pushStart(); }, wait);
}

async function pushStart() {
  /* 环境不支持 EventSource 时直接放弃、且不排重连：老浏览器重试也没用，
     而单测那种无 DOM 的 mock 环境里，残留的重连定时器会让 Node 进程迟迟不退出。 */
  if (typeof EventSource !== 'function') return;
  if (_pushStarting || _es || !me()) return;
  _pushStarting = true;
  const epoch=_pushEpoch;
  try {
    const r = await API.request('/push/ticket');
    if(epoch!==_pushEpoch)return;
    if (!r || !r.ticket) throw new Error('票据签发失败');
    const es = new EventSource(`${pushBase()}/events?ticket=${encodeURIComponent(r.ticket)}`);
    _es = es;
    const ready=()=>{if(_es===es && epoch===_pushEpoch)_pushReady();};
    es.addEventListener('ready',ready);
    es.onopen = ready;
    es.onmessage = (e) => {
      if(_es!==es || epoch!==_pushEpoch)return;
      let d = null;
      try { d = JSON.parse(e.data); } catch (err) { return; }
      if (!d || !d.type) return;
      (_pushHandlers[d.type] || []).forEach((fn) => { try { fn(d); } catch (err) { /* 单个处理器出错不影响其他 */ } });
    };
    es.onerror = () => {
      if(_es!==es || epoch!==_pushEpoch)return;
      /* 由我们自己控制重连（浏览器内建重连不会换新票据，票过期后会一直 401） */
      if (_pushAlive) { _pushAlive = false; _pushNotify(); }
      try { es.close(); } catch (err) { /* 已关闭 */ }
      if (_es === es) _es = null;
      _pushRetry();
    };
    /* 票据到期前主动换票，避免"连接还活着但票已过期"的空窗 */
    if (_pushRenewTimer) clearTimeout(_pushRenewTimer);
    _pushRenewTimer = setTimeout(() => { _pushRenewTimer = 0; pushStop(); pushStart(); }, PUSH_RENEW_MS);
  } catch (e) {
    if(epoch===_pushEpoch)_pushRetry();
  } finally {
    if(epoch===_pushEpoch)_pushStarting = false;
  }
}

function _pushReady() {
  if (!_pushAlive) {
    _pushAlive = true;
    _pushNotify();
  }
  _pushTries = 0;   // 连上了就重置退避
}

/* 通/断都要立刻通知各模块：座位页据此在「低频兜底」与「15 秒轮询」之间切换，
   否则断线后要等满一个轮询周期才发现自己该恢复轮询。 */
function _pushNotify() {
  if (typeof document !== 'undefined' && document.dispatchEvent) {
    document.dispatchEvent(new CustomEvent('labpush', { detail: { alive: _pushAlive } }));
  }
}

window.pushOn = pushOn;
window.pushAlive = pushAlive;
window.pushStart = pushStart;
window.pushStop = pushStop;
