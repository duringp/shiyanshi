'use strict';
// 登录页左栏的机甲骑士：纯 SVG + CSS 动画，持续持剑奔跑；点击触发一次挥刀，把词斩成两半。
// 头沿用品牌标里的机甲头多边形（此处不带徽章底）。词库用于点击反馈。
function mechaKnight() {
  // 登山版场景：折角山体 + 远山 + 雪冠 + 之字形山道 + 脚下岩台 + 滚落碎石 + 飘雪。
  // 机甲贴坡站立、上半身独立前倾、高抬膝步态；挥刀斩字与词库保持不变，无刀光残影。
  return `<button type="button" class="mecha" data-action="mecha-slash" aria-label="点击让机甲挥刀斩断阻碍"><svg viewBox="0 0 320 200" aria-hidden="true"><defs><clipPath id="mkCutA"><polygon points="64.2 -11 399.8 207 508.8 39.2 173.2 -178.8"/></clipPath><clipPath id="mkCutB"><polygon points="64.2 -11 399.8 207 290.8 374.8 -45.2 156.8"/></clipPath></defs><path class="mk-far2" d="M-5 140 L52 116 L110 138 L160 120 L210 136 L266 114"/><path class="mk-far" d="M-5 120 L38 92 L80 124 L128 98 L176 126 L224 102 L268 118"/><path class="mk-hill" d="M0 205 L96 186 L128 170 L152 162 L208 136 L262 106 L300 72 L320 86 L320 205 Z"/><path class="mk-facet" d="M262 106 L300 72 L320 86 L320 112 L285 118 Z"/><path class="mk-ridge" d="M0 205 L96 186 L128 170 L152 162 L208 136 L262 106 L300 72 L320 86"/><path class="mk-snow" d="M274 99 L284 92 L296 84 L305 89 L293 94 L280 102 Z"/><path class="mk-trail-path" d="M60 197 L110 183 L100 176 L140 162 L130 155 L168 143 L160 136 L220 115 L250 101"/><g transform="rotate(-15 140 164) translate(-21 -12)"><path class="mk-track s1" d="M88 158 l5 2 l-2 4 z"/><path class="mk-track s2" d="M70 170 l4 2 l-1 3 z"/><path class="mk-track s3" d="M104 146 l4 2 l-2 3 z"/></g><g transform="rotate(-9 140 164) translate(-21 -12)"><g class="mk-body"><g class="mk-leg-b"><rect class="mk-plate" x="143" y="130" width="14" height="26" rx="6"/><g class="mk-shin-b"><rect class="mk-plate2" x="144" y="152" width="12" height="20" rx="5"/><rect class="mk-deep" x="141" y="169" width="20" height="7" rx="3.5"/></g></g><g class="mk-lean" transform="rotate(16 160 124)"><path class="mk-plate" d="M136 90H184L180 120H140Z"/><path class="mk-deep" d="M140 120H180L177 132H143Z"/><rect class="mk-plate" x="126" y="88" width="20" height="17" rx="7"/><rect class="mk-plate" x="174" y="88" width="20" height="17" rx="7"/><rect class="mk-plate2" x="146" y="86" width="28" height="6" rx="3"/><path class="mk-acc mk-core" d="M160 97L167 104L160 111L153 104Z"/><rect class="mk-deep" x="152" y="80" width="16" height="12" rx="4"/><g class="mk-head" transform="translate(114.4 20.25) scale(1.9) rotate(-10 24 23)"><path class="h-face" d="M18 12.5H30L35 17.5V26.5L30.5 33.5H17.5L13 26.5V17.5Z"/><path class="h-face2" d="M13 24.6 35 22.6V26.5L30.5 33.5H17.5L13 26.5Z"/><path class="h-visor" d="M13 20.6 35 18.6V22.6L13 24.6Z"/><path class="h-acc" d="M15.2 21.2 32.8 19.7V22.5L15.2 24Z"/><path class="h-s-acc" d="M24 12.6V19.4" stroke-width="1.2" stroke-linecap="round" opacity=".5"/><path class="h-s-visor" d="M20.5 29.8H27.5" stroke-width="1.2" stroke-linecap="round" opacity=".25"/><path class="h-s-antenna" d="M30 12.6 33.6 8.7" stroke-width="1.5" stroke-linecap="round"/><circle class="h-acc" cx="34.2" cy="8" r="1.7"/></g><g class="mk-arm-l"><rect class="mk-plate" x="132" y="98" width="12" height="22" rx="6"/><g class="mk-fore-l"><rect class="mk-plate2" x="133" y="118" width="11" height="18" rx="5"/><circle class="mk-deep" cx="138.5" cy="137" r="6"/></g></g><g class="mk-arm-r"><rect class="mk-plate" x="176" y="98" width="12" height="22" rx="6"/><g class="mk-fore-r"><rect class="mk-plate2" x="177" y="118" width="11" height="18" rx="5"/><g class="mk-sword"><rect class="mk-deep" x="179" y="129" width="7" height="13" rx="3.5"/><path class="mk-s-acc" d="M174.3 133.2L190.7 140.8" stroke-width="4.5" stroke-linecap="round"/><path class="mk-blade" d="M179.6 135.65L185.4 138.35L208.7 80.8Z"/><path class="mk-s-face" d="M182.5 137L208.7 80.8" stroke-width="1.2" opacity=".75"/><path class="mk-s-face mk-glint" d="M182.5 137L188.4 124.3" stroke-width="2.6" stroke-linecap="round" opacity="0"/></g><circle class="mk-deep" cx="182.5" cy="137" r="6"/></g></g></g><rect class="mk-plate" x="141" y="128" width="38" height="5" rx="2.5"/><g class="mk-leg-f"><rect class="mk-plate" x="163" y="130" width="14" height="26" rx="6"/><g class="mk-shin-f"><rect class="mk-plate2" x="164" y="152" width="12" height="20" rx="5"/><rect class="mk-deep" x="161" y="169" width="20" height="7" rx="3.5"/></g></g></g></g><path class="mk-rock" d="M119 169 L135 169 L133 162 L121 162 Z"/><path class="mk-hi" d="M121 163 L133 163"/><path class="mk-rock" d="M144 167 L161 167 L158 159 L147 160 Z"/><path class="mk-hi" d="M147 161 L158 161"/><path class="mk-rock" d="M113 172 L124 172 L122 167 L114 168 Z"/><path class="mk-hi" d="M114 168.5 L122 168.5"/><g class="mk-flakes" aria-hidden="true"><circle class="mk-flake" cx="30" cy="34" r="2" style="animation-delay:-.4s"/><circle class="mk-flake b" cx="58" cy="12" r="1.6" style="animation-delay:-2.1s"/><circle class="mk-flake" cx="86" cy="46" r="2.2" style="animation-delay:-3.3s;animation-duration:7.2s"/><circle class="mk-flake b" cx="118" cy="20" r="1.5" style="animation-delay:-.9s;animation-duration:5.8s"/><circle class="mk-flake" cx="146" cy="54" r="2.4" style="animation-delay:-4.6s"/><circle class="mk-flake b" cx="176" cy="26" r="1.7" style="animation-delay:-1.6s"/><circle class="mk-flake" cx="204" cy="60" r="2" style="animation-delay:-5.2s;animation-duration:7.6s"/><circle class="mk-flake b" cx="232" cy="16" r="1.5" style="animation-delay:-2.8s"/><circle class="mk-flake" cx="260" cy="44" r="2.2" style="animation-delay:-3.9s"/><circle class="mk-flake b" cx="288" cy="24" r="1.8" style="animation-delay:-5.8s;animation-duration:6.2s"/><circle class="mk-flake" cx="200" cy="82" r="1.6" style="animation-delay:-.2s"/><circle class="mk-flake b" cx="150" cy="72" r="1.5" style="animation-delay:-6.1s"/></g><g class="mk-words" aria-hidden="true"><g class="mk-cut-a" clip-path="url(#mkCutA)"><text class="mk-word" x="232" y="112" text-anchor="middle">困难</text></g><g class="mk-cut-b" clip-path="url(#mkCutB)"><text class="mk-word" x="232" y="112" text-anchor="middle">困难</text></g><path class="mk-cutline" d="M185.9 54L278.1 114"/></g></svg></button>`;
}
function loginPage() {
  return `<div class="login"><section class="login-art"><div class="login-top"><img class="login-school-logo" src="/assets/img/school-logo.png" alt="湖南科技学院"><div class="brand"><div class="brandmark">${labMark()}</div><div><strong>具身智能 <span style="font-weight:400">实验室</span></strong><small>EMBODIED AI LAB</small></div></div></div><div class="login-copy"><div class="eyebrow">让科技有温度</div><h1>去够那些，<br>够不着的想法。</h1><p>每一行代码都在靠近明天，<br>每一次焊接都在点亮灵感。<br>探索没有边界，未来可以亲手发生。</p></div>${mechaKnight()}<blockquote class="login-quote"><p>山的魅力是从两个方位感受到的：一是从平原上远远地看山，再就是站在山顶上。</p><cite>—— 刘慈欣《山》</cite></blockquote><div class="login-art-footer">具身智能实验室 &nbsp; / &nbsp; 管理平台</div></section><section class="login-form-wrap"><form class="login-form" id="login-form"><div class="eyebrow">WELCOME BACK</div><h1>欢迎回到实验室</h1><p>登录你的账号，开始今天的探索。</p><div class="field"><label for="username">账号</label><input id="username" name="username" autocomplete="username" placeholder="请输入账号" required value=""></div><div class="field"><label for="password">密码</label><input id="password" name="password" type="password" autocomplete="current-password" placeholder="请输入密码" required value=""></div><div class="row between small muted" style="margin-bottom:20px"><span>${icon('shield')} &nbsp;实验室统一工作台</span><span>${CONFIG.mode === 'mock' ? '本地演示版' : '云端登录'}</span></div><button class="btn primary" type="submit">登录工作台 ${icon('arrow')}</button><div class="form-error" id="login-error" role="alert"></div><div id="recruit-entry" aria-live="polite">${recruitAccess.entry()}</div>${CONFIG.mode === 'mock' ? `<div class="test-accounts"><p>选择测试身份，自动填入账号</p><div class="account-buttons"><button type="button" data-action="fill-account" data-value="teacher">指导老师</button><button type="button" data-action="fill-account" data-value="manager">负责人</button><button type="button" data-action="fill-account" data-value="member">普通成员</button></div><small>初始测试账号密码：<span class="mono">Lab@123456</span></small></div><p class="login-caption">当前为前端演示，数据仅保存在此浏览器。<br>新成员请使用管理员创建的账号和密码。<br>阿里云后端尚未连接。</p>` : ''}</form></section></div>`;
}
// —— shell 的三块动态 chrome（面包屑 / 导航 / 顶栏动作区）——
// 登录页机甲骑士：每次点击换下一个词，由 CSS 的 .slashing 播放一次挥刀斩字。
const MECHA_WORDS = ['困难', '懒惰', '命运', '他者', '过去', '压力'];
let mechaWordIdx = 0;
function mechaSlash(b) {
  const svg = b.querySelector('svg');
  if (!svg || svg.classList.contains('slashing')) return;
  const word = MECHA_WORDS[mechaWordIdx++ % MECHA_WORDS.length];
  svg.querySelectorAll('.mk-word').forEach((t) => {
    t.textContent = word;
  });
  svg.classList.add('slashing');
  const done = () => svg.classList.remove('slashing');
  svg.querySelector('.mk-arm-r').addEventListener('animationend', done, { once: true });
  // prefers-reduced-motion 下动画不播放、animationend 永不触发，兜底摘类防止点击永久失效
  setTimeout(done, 900);
}


function renderPublicEntry() {
  const root = document.getElementById('app');
  root.innerHTML = recruitAccess.registering() ? registerPage() : loginPage();
  recruitAccess.mount();
}

function warmLogin() {
  if (document.hidden || !document.getElementById('login-form') || navigator.connection?.saveData) return;
  preparePubKey();
  for (const item of document.getElementById('workspace-assets').content.children) {
    const url = item.getAttribute('src') || item.getAttribute('href');
    if (url?.startsWith('/src/workspace.')) {
      fetch(url,{priority:'low',cache:'force-cache'}).catch(()=>{});
    }
  }
}

function loadWorkspaceAssets() {
  const template = document.getElementById('workspace-assets');
  const loading = [];
  for (const item of template.content.children) {
    const script = item.tagName === 'SCRIPT';
    if (script && CONFIG.mode !== 'mock' && item.getAttribute('src').startsWith('/src/seed.js')) continue;
    const el = document.createElement(script ? 'script' : 'link');
    loading.push(new Promise((resolve, reject) => {
      el.onload = resolve;
      el.onerror = () => reject(new Error('部分页面资源未能加载，请检查网络后重试。'));
    }));
    if (script) {
      // async=false 保持动作注册顺序，同时允许并行下载。
      el.async = false;
      el.src = item.getAttribute('src');
    } else {
      el.rel = 'stylesheet';
      el.href = item.getAttribute('href');
    }
    document.head.append(el);
  }
  return Promise.all(loading);
}

// ── 扫码签到 ────────────────────────────────────────────────────────────
// 成员用微信 / QQ「扫一扫」或手机相机扫实验室屏幕上的签到二维码，链接形如：
//   https://wuyuan.me/?c=ABCD1234#checkins
// 网页自己调不了摄像头（微信/QQ 内置浏览器不给 getUserMedia），所以扫码动作交给
// 外部扫码能力，平台只负责：接收 ?c= → 打卡时带上签到码 → 后端校验时间窗。
// 位置从"硬门槛"降级为可选信息（内置浏览器与国内桌面浏览器常常取不到）。
const CHECKIN_CODE_KEY = 'lab.checkin.code';
const CHECKIN_CODE_TTL = 15 * 60 * 1000; // 扫到的码最多在本地留 15 分钟（服务端窗口更短）

function _saveScanCode(code) {
  try {
    sessionStorage.setItem(CHECKIN_CODE_KEY, JSON.stringify({ code: String(code).toUpperCase(), at: Date.now() }));
  } catch (e) {
    /* 隐私模式写不了 sessionStorage：降级为手动输入 */
  }
}

function pendingScanCode() {
  try {
    const raw = sessionStorage.getItem(CHECKIN_CODE_KEY);
    if (!raw) return '';
    const saved = JSON.parse(raw);
    if (!saved || !saved.code || Date.now() - saved.at > CHECKIN_CODE_TTL) {
      sessionStorage.removeItem(CHECKIN_CODE_KEY);
      return '';
    }
    return saved.code;
  } catch (e) {
    return '';
  }
}

function clearScanCode() {
  try {
    sessionStorage.removeItem(CHECKIN_CODE_KEY);
  } catch (e) {
    /* 忽略 */
  }
}

// 读取扫码链接上的 ?c= 并存起来，同时抹掉地址栏参数（避免刷新或转发把旧码带出去）
function captureScanCode() {
  if (typeof location === 'undefined') return pendingScanCode();
  const hit = /[?&]c=([A-Za-z0-9]{4,16})(?:&|$)/.exec(location.search || '');
  if (hit) {
    _saveScanCode(hit[1]);
    try {
      history.replaceState(null, '', location.pathname + location.hash);
    } catch (e) {
      /* 个别内置浏览器限制 replaceState：留着参数也不影响打卡 */
    }
  }
  return pendingScanCode();
}

async function bootEntry() {
  captureScanCode();
  const root = document.getElementById('app');
  const controller = new AbortController();
  const opts = {signal:controller.signal};
  const failed = error => {
    controller.abort();
    root.innerHTML = '<div class="entry-retry" role="alert"><h2>暂时无法进入工作台</h2><p>'+esc(error.message)+'</p><button type="button" class="btn primary">重新加载</button></div>';
    root.querySelector('button').onclick = () => location.reload();
  };
  const enter = async identity => {
    controller.abort();
    recruitAccess.reset();
    root.innerHTML = '<div class="entry-progress" role="status"><strong>正在打开工作台</strong><progress aria-label="加载工作区"></progress></div>';
    try {
      // 先取得同一会话的快照，资源下载与服务端工作并行。出错交给原有 401 / 重试处理。
      const prepared = identity?.workspace ? {data:identity.workspace}
        : identity ? API.request('/workspace').then(data=>({data}),error=>({error})) : null;
      await loadWorkspaceAssets();
      await init(identity, prepared);
    } catch (error) { failed(error); }
  };
  if (CONFIG.mode === 'mock') return enter();
  try {
    const workspace = await API.request('/workspace');
    return enter({id:workspace.member.id,workspace});
  } catch (error) {
    if (error.status !== 401) return failed(error);
  }
  renderPublicEntry();
  if (window.requestIdleCallback) requestIdleCallback(warmLogin,{timeout:1000});
  else setTimeout(warmLogin,100);
  window.addEventListener('hashchange', renderPublicEntry, opts);
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    if (b.dataset.action==='mecha-slash') mechaSlash(b);
    if (b.dataset.action==='recruit-register-open') location.hash='register';
    if (b.dataset.action==='recruit-status-retry') recruitAccess.refresh();
    if (b.dataset.action==='recruit-register-back') {
      history.replaceState(null,'','#');
      renderPublicEntry();
    }
  }, opts);
  let sending=false;
  root.addEventListener('submit',async e=>{
    e.preventDefault();
    if (sending) return;
    const form=e.target, login=form.id==='login-form', button=form.querySelector('button[type=submit]');
    const original=button.innerHTML, data=new FormData(form);
    sending=true;
    button.disabled=true;
    button.textContent=login?'正在登录…':'正在提交…';
    try {
      if (login) {
        const user=await API.authenticate(data.get('username').trim(),data.get('password'));
        if (recruitAccess.registering()) history.replaceState(null,'','#');
        await enter(user);
      } else await submitRegister(data);
    } catch (error) {
      if (recruitAccess.denied(error, !login)) return;
      const box=form.querySelector('[role=alert]');
      if (box) { box.textContent=error.message; box.scrollIntoView({block:'nearest'}); }
    } finally {
      sending=false;
      button.disabled=false;
      button.innerHTML=original;
    }
  },opts);
}
document.addEventListener('DOMContentLoaded',bootEntry,{once:true});
