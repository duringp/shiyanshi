'use strict';
// 配置、公共工具与数据操作
// 普通接口 10s；带文件的请求（关卡作品/任务附件/主页媒体）要传大文件 + 服务端转码，
// 10s 必然超时（曾导致「提交请求超时，请检查服务器连接」，而服务端其实还在处理）。
const CONFIG = { mode: 'api', API_BASE_URL: '/api', timeout: 10000, uploadTimeout: 300000 };
const DB_KEY = 'xinzhan.lab.demo.v1',
  SESSION_KEY = 'xinzhan.lab.session.v1';
const ROLE = { teacher: '指导老师', manager: '负责人', member: '普通成员', assess: '考核人员' };
// 非管理角色：考核人员与普通成员同档（负责人都能管理与审批），
// 区别只是准入阶段 —— 定档通过后 role 就地转成 member，是同一套成员体系
const PLAIN_ROLES = ['member', 'assess'];
const PAGE_SIZE = typeof window !== 'undefined' && window.innerHeight
  ? Math.max(10, Math.min(30, Math.floor((window.innerHeight - 300) / 44)))
  : 12;
// 动态导航：API 模式下由后端 workspace.nav 下发（已按当前用户权限过滤）；mock 用默认兜底
// 每个页面模块的渲染函数通过 registerRenderer(id, fn) 注册，前端不硬编码菜单。
let NAV = [];
const DEFAULT_NAV = [
  { id: 'forum', label: '实验室社区', icon: 'users', permission: 'page:forum', param: '' },
  { id: 'dashboard', label: '工作台', icon: 'grid', permission: 'page:workbench', param: '' },
  { id: 'members', label: '成员管理', icon: 'users', permission: 'page:members', param: '' },
  { id: 'leaves', label: '请假管理', icon: 'calendar', permission: 'page:leaves', param: '' },
  { id: 'assets', label: '模块管理', icon: 'chip', permission: 'page:assets', param: '' },
  { id: 'loans', label: '借用与归还', icon: 'swap', permission: 'page:loans', param: '' },
  { id: 'competitions', label: '比赛管理', icon: 'trophy', permission: 'page:competitions', param: '' },
  { id: 'tasks', label: '任务看板', icon: 'task', permission: 'page:tasks', param: '' },
  { id: 'levels', label: '技能关卡', icon: 'trophy', permission: 'page:levels', param: '' },
  { id: 'my-assessment', label: '我的考核', icon: 'trophy', permission: 'page:recruit.mine', param: '' },
  { id: 'recruit-ranking', label: '考核排行榜', icon: 'trophy', permission: 'page:recruit.ranking', param: '' },
  { id: 'recruit-admin', label: '考核管理', icon: 'grid', permission: 'page:recruit.admin', param: '' },
  { id: 'checkins', label: '实验室打卡', icon: 'pin', permission: 'page:checkins', param: '' },
  { id: 'seats', label: '实验室大厅', icon: 'pin', permission: 'page:seats', param: '' },
  { id: 'leaderboard', label: '积分排行', icon: 'trophy', permission: 'page:leaderboard', param: '' },
  { id: 'agent', label: '智能体助手', icon: 'chat', permission: 'page:agent', param: '' },
  { id: 'logs', label: '操作记录', icon: 'history', permission: 'page:logs', param: '' },
  { id: 'profile', label: '个人中心', icon: 'user', permission: 'page:profile', param: '' },
  { id: 'notifications', label: '通知中心', icon: 'bell', permission: 'page:notifications', param: '' },
  { id: 'permissions', label: '权限矩阵', icon: 'shield', permission: 'page:permissions', param: '' },
  { id: 'announcements', label: '公告管理', icon: 'bell', permission: 'page:announcements', param: '' },
  { id: 'updates', label: '平台更新管理', icon: 'history', permission: 'action:announcement.create', param: '' },
  { id: 'reminders', label: '登录提醒', icon: 'bell', permission: 'action:announcement.create', param: '' },
  { id: 'news', label: '行业前沿', icon: 'wifi', permission: 'page:news', param: '' },
  { id: 'email', label: '邮件通知', icon: 'mail', permission: 'page:email', param: '' },
  { id: 'groups', label: '小组管理', icon: 'users', permission: 'page:groups', param: '' },
  { id: 'login-logs', label: '登录日志', icon: 'history', permission: 'page:loginlogs', param: '' },
  { id: 'homepage', label: '主页管理', icon: 'image', permission: 'page:homepage', param: '' },
  { id: 'member', label: '成员详情', icon: '', permission: 'page:member.detail', param: 'm' },
  { id: 'task', label: '任务详情', icon: '', permission: 'page:tasks', param: 'TASK' },
];
const PAGE_RENDERERS = {};
function registerRenderer(id, renderer) {
  PAGE_RENDERERS[id] = renderer;
}
const CATEGORIES = ['开发板', '单板计算机', '传感器', '通信模块', '执行器', '调试工具', '其他'];

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const date = (days = 0, hour = 10) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};
const fmt = (v, time = false) =>
  v
    ? new Date(v).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        ...(time ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
      })
    : '—';
const inputDate = (v) => {
  const d = new Date(v);
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
// 服务器时间校准：workspace 的 server_time 与本地时钟差（毫秒）；mock/未下发时为 0（回退本地时间）
let serverOffset = 0;
function serverNow() {
  return new Date(Date.now() + serverOffset);
}
function requirePermission(test, message = '当前身份没有此操作权限') {
  if (!test) throw new Error(message);
}
function ensureState(record, states) {
  requirePermission(states.includes(record.status), '记录状态已改变，请刷新后重试');
}

function percentage(value, total) {
  return total > 0 ? (value / total) * 100 : 0;
}
function countStatuses(items, status) {
  const counts = Object.create(null);
  for (const item of items) {
    const key = status(item);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}
function cleanFields(input, keys = Object.keys(input)) {
  return Object.fromEntries(keys.map((key) => [key, String(input[key] ?? '').trim()]));
}
function isHttpURL(value) {
  return /^https?:\/\//i.test(value);
}

let db,
  sessionId = null,
  view = 'dashboard',
  routeParam = '',
  search = '',
  filter = '',
  groupFilter = '',
  page = 1;
// ── 密码传输加密（RSA-OAEP / Web Crypto）：登录与改密请求在浏览器内先加密，F12 抓包只见密文 ──
let _pubKey = null; // { kid, key: CryptoKey }
async function fetchPubKey() {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), CONFIG.timeout);
  try {
    const r = await fetch(`${CONFIG.API_BASE_URL}/auth/pubkey`, { credentials: 'include', signal: controller.signal });
    const data = await r.json();
    const pem = data?.data?.publicKey || '',
      kid = data?.data?.kid || '';
    if (!pem || !kid || !crypto?.subtle) return null;
    const der = Uint8Array.from(atob(pem.replace(/-----(?:BEGIN|END) PUBLIC KEY-----|\s+/g, '')), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
    return { kid, key };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
let pendingPubKey;
function preparePubKey() {
  if (_pubKey) return Promise.resolve(_pubKey);
  return pendingPubKey ??= fetchPubKey().then(key => _pubKey = key).finally(()=>{pendingPubKey=null;});
}
async function encryptPassword(pwd) {
  // 非 HTTPS（无 crypto.subtle）或公钥拉取失败时回退明文，后端兼容两种格式
  if (CONFIG.mode !== 'api' || !crypto?.subtle) return pwd;
  if (!_pubKey) await preparePubKey();
  if (!_pubKey) {
    console.warn('[crypto] 公钥不可用，密码按明文提交');
    return pwd;
  }
  const plain = new TextEncoder().encode(JSON.stringify({ t: Date.now(), pwd }));
  const sealed = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, _pubKey.key, plain);
  let bin = '';
  const bytes = new Uint8Array(sealed);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { v: 1, kid: _pubKey.kid, payload: btoa(bin) };
}
async function postWithPassword(path, build) {
  // 密码相关请求：公钥已轮换（后端 409）时重取公钥自动重试一次
  const send = async () =>
    API.request(path, { method: 'POST', body: JSON.stringify(await build((p) => encryptPassword(p))) });
  try {
    return await send();
  } catch (e) {
    if (e.status === 409 && !e.recruitState) {
      _pubKey = null;
      return await send();
    }
    throw e;
  }
}

let sessionGeneration = 0, workspaceRequest = 0;
function clearAccount(nextId = null) {
  if (typeof recruitAccess !== 'undefined') recruitAccess.reset();
  if (typeof resetPrivateState === 'function') resetPrivateState(nextId);
  else sessionGeneration++;
  sessionId = null;
  db = null;
  NAV = DEFAULT_NAV;
  serverOffset = 0;
}
const API = {
  async request(path, options = {}) {
    // 单独拆出 timeout：它是本封装自己的选项，不能透传给 fetch。
    const { timeout: override, signal, refreshBadges = true, ...init } = options;
    const generation = sessionGeneration;
    const isForm = init.body instanceof FormData;
    const timeout = override ?? (isForm ? CONFIG.uploadTimeout : CONFIG.timeout);
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), timeout);
    const cancel = () => controller.abort();
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, {once:true});
    try {
      const transport = isForm && typeof XMLHttpRequest !== 'undefined' && typeof uxUpload === 'function'
        ? (url, opts) => uxUpload(url, opts, controller.signal, timeout) : fetch;
      const r = await transport(CONFIG.API_BASE_URL + path, {
        ...init,
        credentials: 'include',
        headers: isForm ? (init.headers || {}) : { 'Content-Type': 'application/json', ...init.headers },
        signal: controller.signal,
      });
      const data = await r.json().catch(() => null);
      if (generation !== sessionGeneration) throw new Error('登录状态已变化，请重试');
      if (!r.ok) {
        const err = new Error(data?.message || `请求失败（${r.status}）`);
        err.status = r.status;
        err.recruitState = r.headers?.get?.('X-Recruit-State');
        throw err;
      }
      if (data === null) throw new Error('接口未返回有效 JSON 数据');
      if (refreshBadges && init.method && !['GET','HEAD'].includes(init.method.toUpperCase()) &&
          !path.startsWith('/auth/') && typeof messageAfterWrite === 'function') messageAfterWrite();
      return data.data ?? data;
    } catch (e) {
      if (e.name === 'AbortError') {
        // 上传类请求超时：服务端可能仍在转码/落盘，刷新关卡详情确认后再决定要不要重提
        throw new Error(isForm
          ? '上传超时：请先刷新相关记录确认是否已提交成功，再决定是否重试，避免重复提交'
          : '请求超时，请检查服务器连接');
      }
      if (e.status === 409 && !e.recruitState) _pubKey = null; // 公钥已轮换：下次加密前自动重取
      const publicEntry = path === '/auth/login' || ['/recruit/register','/recruit/reapply','/recruit/status'].includes(path);
      // 上传开始时已认证，但处理文件期间可能恰好结束招新，最终保存会返回 403。
      const closedDuringRequest = e.status === 403 && e.recruitState === 'ended' && me()?.role === 'assess';
      if (!publicEntry && (e.status === 401 || closedDuringRequest)) {
        // 会话过期/失效：清除本地会话回登录页（登录失败 401 是密码错误，不跳转）
        clearAccount();
        if (e.recruitState && e.recruitState !== 'expired') {
          if (typeof clearScanCode === 'function') clearScanCode();
          if (typeof location !== 'undefined') history.replaceState(null, '', '#');
          recruitAccess.denied(e);
        }
        if (typeof render === 'function') render();
      }
      throw e;
    } finally {
      signal?.removeEventListener('abort', cancel);
      clearTimeout(timer);
    }
  },
  async load(identity, prepared) {
    if (CONFIG.mode === 'api') {
      const sequence = ++workspaceRequest;
      let generation = sessionGeneration;
      const stale = () => sequence !== workspaceRequest || generation !== sessionGeneration;
      try {
        const initial = prepared && await prepared;
        if (initial?.error) throw initial.error;
        const data = initial?.data || await this.request('/workspace');
        if (stale()) return;
        const current = identity || {id: sessionId || data?.member?.id};
        requirePermission(current?.id && data?.member?.id, '无法确认当前账号，请重新登录');
        if (current.id !== sessionId) {
          const switching = !!sessionId;
          clearAccount(current.id);
          generation = sessionGeneration;
          if (switching && typeof render === 'function') render();
        }
        // 浏览器中另一标签页可在两次请求之间切换账号。权限及个人数据只能属于当前会话。
        const owners = [data?.member?.id, data?.notificationSummary?.owner].filter(Boolean);
        if (owners.some(id => id !== current.id)) {
          clearAccount();
          if (typeof render === 'function') render();
          throw new Error('账号已切换，请重新加载工作台');
        }
        const previousAccess = db?.accessRevision;
        const previousPermissions = db?.permissions || [], previousRole = me()?.role;
        applySnapshot(data, true);
        sessionId = current.id;
        if (previousAccess && data.accessRevision && previousAccess !== data.accessRevision &&
            typeof accessChanged === 'function') accessChanged(previousRole !== me()?.role || previousPermissions.some(key => !can(key)));
      } catch (error) {
        if (error.status === 401) {
          if (!stale()) clearAccount();
          return;
        }
        throw error;
      }
      return;
    }
    const raw = localStorage.getItem(DB_KEY),
      snapshot = raw ? JSON.parse(raw) : seed();
    validateSnapshot(snapshot);
    const migrated = !Array.isArray(snapshot.competitions);
    if (migrated) snapshot.competitions = seedCompetitions();
    if (!raw || migrated) localStorage.setItem(DB_KEY, JSON.stringify(snapshot));
    applySnapshot(snapshot);
    sessionId = sessionStorage.getItem(SESSION_KEY);
  },
  authenticate(username, password) {
    return postWithPassword('/auth/login', async enc => ({username, password: await enc(password), includeWorkspace:true}));
  },
  async login(username, password) {
    if (CONFIG.mode === 'api') {
      const result = await this.authenticate(username, password);
      await this.load(result, result.workspace && {data:result.workspace});
      return;
    }
    const m = db.members.find((x) => x.username === username && x.active);
    const credential = m && db.credentials?.[m.id];
    const valid = !!m && (credential ? await verifyCredential(password, credential) : password === 'Lab@123456');
    if (!valid) throw new Error('账号或密码不正确，或账号已停用');
    sessionStorage.setItem(SESSION_KEY, m.id);
    sessionId = m.id;
  },
  async mutate(path, payload, localAction) {
    if (CONFIG.mode === 'api') {
      const owner=sessionId, generation=sessionGeneration, sequence=workspaceRequest;
      const result = await this.request(path, {
        method:'POST', body:JSON.stringify(payload), refreshBadges:false,
        headers:{'X-Workspace-Owner':owner,'X-Workspace-Sync':'1','X-Access-Revision':String(db.accessRevision)},
      });
      if (generation!==sessionGeneration || sessionId!==owner) throw new Error('登录状态已变化');
      if (result.owner && result.owner!==owner) {
        clearAccount();
        render();
        throw new Error('账号已切换，请重新登录');
      }
      // A concurrent refresh/write may have overtaken this response. Reconcile from the server.
      if (sequence===workspaceRequest && result.owner===owner) {
        if (result.workspace) return this.load({id:owner},{data:result.workspace});
        if (result.accessRevision===db.accessRevision && applyMutationPatch(result.patch)) {
          workspaceRequest++;
          return;
        }
      }
      await this.load();
      return;
    }
    const backup = JSON.stringify(db);
    try {
      localAction();
      localStorage.setItem(DB_KEY, JSON.stringify(db));
    } catch (e) {
      applySnapshot(JSON.parse(backup), true);
      throw e;
    }
  },
  async logout() {
    if (CONFIG.mode === 'api') {
      await this.request('/auth/logout', { method: 'POST' });
      clearAccount();
    } else if (typeof resetPrivateState === 'function') resetPrivateState();
    sessionStorage.removeItem(SESSION_KEY);
    sessionId = null;
  },
};
function applyMutationPatch(patch) {
  if (patch?.member?.id===sessionId && patch.log) {
    Object.assign(me(),patch.member);
    db.logs=[patch.log,...db.logs.filter(row=>row.id!==patch.log.id)].slice(0,300);
    lastStatusSignature=statusSignature();
    invalidateDirectoryRanking(sessionId);
    return true;
  }
  if (patch?.competition && Array.isArray(patch.competition.interestIds)) {
    const row=db.competitions.find(c=>c.id===patch.competition.id);
    if (!row) return false;
    Object.assign(row,patch.competition);
    return true;
  }
  return false;
}
function me() {
  const current=db && member(sessionId);
  return current?.active ? current : undefined;
}
// mock 演示数据用的角色→权限映射（API 模式以后端 workspace.permissions 为准，不进此分支）
const MOCK_MEMBER_PERMS = [
  'page:forum','action:forum.write',
  'page:workbench', 'page:profile', 'page:loans', 'page:leaves', 'page:tasks', 'page:checkins',
  'page:competitions', 'page:agent', 'page:logs', 'page:member.detail', 'page:leaderboard',
  'action:profile.edit', 'action:profile.status', 'action:notifications',
  'action:loan.create', 'action:loan.cancel', 'action:loan.request_return',
  'action:leave.create', 'action:leave.cancel',
  'action:task.create', 'action:task.update', 'action:task.delete', 'action:task.attachment',
  'action:checkin.create', 'action:checkin.refresh',
  'action:competition.view', 'action:agent.chat', 'action:agent.history',
  'action:token.manage', 'page:news',
  'page:notifications',
];
const MOCK_STAFF_ADDS = [
  'action:forum.manage',
  'page:members', 'page:assets',
  'action:member.create', 'action:member.update', 'action:member.active',
  'action:asset.create', 'action:asset.update', 'action:asset.repair',
  'action:asset.repair_complete', 'action:asset.retire',
  'action:loan.review', 'action:loan.issue', 'action:loan.receive',
  'action:leave.review',
  'action:competition.create', 'action:competition.update', 'action:competition.archive',
  'action:task.score', 'action:points.rules', 'action:points.manual',
  'page:email', 'action:email.manage',
  'action:agent.operate',
  'action:token.manage', 'page:news', 'action:news.manage',
  // 兼容旧测试直接断言的管理权限字面量
  'manageCompetitions', 'manageAssets', 'manageMembers', 'approve',
];
function mockPermissions(role) {
  const base = [...MOCK_MEMBER_PERMS];
  if (role === 'teacher' || role === 'manager') base.push(...MOCK_STAFF_ADDS);
  if (role === 'teacher') base.push('assignRoles');
  return base;
}
// 路由 id 与权限点命名不一致的别名：导航守卫/菜单渲染共用 can()，统一在此归一
const PAGE_KEY_ALIAS = { 'page:dashboard': 'page:workbench', 'page:login-logs': 'page:loginlogs' };
function can(permission) {
  const key = PAGE_KEY_ALIAS[permission] || permission;
  if (Array.isArray(db?.permissions)) return db.permissions.includes(key);
  // mock：按当前登录成员的 role 推导（演示与既有测试）
  const role = me()?.role;
  return !!role && mockPermissions(role).includes(key);
}
function hasOperationAction(kind) {
  return kind === 'leave' ? can('action:leave.review') :
    ['review', 'issue', 'receive'].some(action => can('action:loan.' + action));
}
function canApprove() {
  return (can('page:loans') && hasOperationAction('loan')) ||
    (can('page:leaves') && hasOperationAction('leave'));
}
function roleLabel(m) {
  if (!m) return '—';
  if (Array.isArray(m.roles) && m.roles.includes('superadmin')) return '系统管理员';
  return ROLE[m.role] || '普通成员';
}
// 索引仅在一次同步渲染内共享。操作提交、换用户或时间变化时不复用旧状态。
let renderIndexes = null;
function withRenderIndexes(draw) {
  if (renderIndexes) return draw();
  renderIndexes = {};
  try { return draw(); } finally { renderIndexes = null; }
}
function member(id) {
  if (!renderIndexes) return db.members.find(x => x.id === id);
  renderIndexes.people ??= new Map(db.members.map(m => [m.id,m]));
  return renderIndexes.people.get(id);
}
function asset(id) {
  if (!renderIndexes) return db.assets.find(x => x.id === id);
  renderIndexes.assets ??= new Map(db.assets.map(a => [a.id,a]));
  return renderIndexes.assets.get(id);
}
function activeLoan(id) {
  if (!renderIndexes) return db.loans.find(l => isActiveLoan(l) && l.assetIds.includes(id));
  if (!renderIndexes.loans) {
    const byAsset = new Map();
    for (const loan of db.loans) if (isActiveLoan(loan)) {
      for (const key of loan.assetIds) if (!byAsset.has(key)) byAsset.set(key,loan);
    }
    renderIndexes.loans = byAsset;
  }
  return renderIndexes.loans.get(id);
}
function assetStatus(a) {
  return activeLoan(a.id) ? '使用中' : a.status;
}
function memberStatus(m) {
  const now = Date.now();
  const active = l => l.status === '已通过' && Date.parse(l.start) <= now && Date.parse(l.end) >= now;
  if (!renderIndexes) return db.leaves.some(l => l.memberId===m.id && active(l)) ? '请假' : m.baseStatus;
  renderIndexes.leave ??= new Set(db.leaves.filter(active).map(l=>l.memberId));
  return renderIndexes.leave.has(m.id) ? '请假' : m.baseStatus;
}
function overdue(l) {
  return isActiveLoan(l) && Date.parse(l.due) < Date.now();
}
function audit(text, memberId = me().id) {
  // API 模式下操作日志由后端生成（OperationLog），本地不再双写，避免与后端审计歧义
  if (CONFIG.mode !== 'mock') return;
  db.logs.push({ id: uid('LOG'), actor: me().name, text, memberId, at: new Date().toISOString() });
}
function pendingCount() {
  return db.loans.filter((l) => needsLoanReview(l)).length + db.leaves.filter((l) => l.status === '待审批' && canReview(l, 'leave')).length;
}
function canReview(r, kind = 'loan') {
  const user = me();
  if (!user || !r?.memberId || user.id === r.memberId) return false;
  if (!can(kind === 'leave' ? 'page:leaves' : 'page:loans') || !can('action:' + kind + '.review')) return false;
  return user.role !== 'manager' || PLAIN_ROLES.includes(member(r.memberId)?.role);
}
function canViewOperations(kind) {
  if (!can(kind === 'leave' ? 'page:leaves' : 'page:loans')) return false;
  return can('*') || ['teacher', 'manager'].includes(me()?.role) || hasOperationAction(kind);
}
function canViewLoan(l) {
  return l.memberId === me()?.id || canViewOperations('loan');
}
function canViewLeave(l) {
  return l.memberId === me()?.id || canViewOperations('leave');
}
function canLoanStep(l, action) {
  if (!can('action:loan.' + action) || !canViewLoan(l)) return false;
  if (action === 'issue') return l.status === '待发放';
  if (action === 'receive') return l.status === '待确认归还';
  if (action === 'cancel') return l.status === '待审批' &&
    (l.memberId === me()?.id || can('*') || ['teacher', 'manager'].includes(me()?.role));
  return action === 'request_return' && l.status === '使用中' && l.memberId === me()?.id;
}
function isStaffView() {
  return can('*') || (can('page:logs') && ['manager','teacher'].includes(me()?.role));
}
function visibleLogs() {
  return db.logs
    .filter((l) => isStaffView() || l.memberId === me().id || !l.private)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
function todoItems() {
  if (Array.isArray(db?.todos)) return db.todos;
  const tasks = [];
  for (const l of db.loans) {
    if (needsLoanReview(l))
      tasks.push({
        title: `${member(l.memberId)?.name} · ${l.status === '待审批' ? '模块借用申请' : l.status}`,
        description: l.assetIds.map((id) => asset(id)?.name).join('、'),
        icon: 'swap',
        view: 'loans',
      });
    if (overdue(l) && canViewLoan(l))
      tasks.push({
        title: '模块借用已逾期',
        description: `${member(l.memberId)?.name} · ${fmt(l.due)} 应归还`,
        icon: 'clock',
        view: 'loans',
        orange: true,
      });
  }
  for (const l of db.leaves)
    if (l.status === '待审批' && canReview(l, 'leave'))
      tasks.push({
        title: `${member(l.memberId)?.name} · 请假申请`,
        description: `${fmt(l.start)} — ${fmt(l.end)}`,
        icon: 'calendar',
        view: 'leaves',
        orange: true,
      });
  return tasks;
}
function canAssignMemberRole() {
  return can('*') || me()?.role === 'teacher';
}
function canManageMember(m, action) {
  if (!m || !can('action:member.' + action) || (m.removed && action !== 'remove')) return false;
  if (m.id === me()?.id && action !== 'update') return false;
  if (m.roles?.includes('superadmin')) return can('*');
  return canAssignMemberRole() || PLAIN_ROLES.includes(m.role);
}
function editableMember(m) {
  return canManageMember(m, 'update');
}
function getLoan(id) {
  const l = db.loans.find((x) => x.id === id);
  requirePermission(l, '借用记录不存在');
  requirePermission(canViewLoan(l));
  return l;
}
function getLeave(id) {
  const l = db.leaves.find((x) => x.id === id);
  requirePermission(l, '请假记录不存在');
  requirePermission(canViewLeave(l));
  return l;
}

// 所有加载、同步和失败回滚使用同一入口，保持编辑回调引用的记录对象有效。
const RECORD_COLLECTIONS = ['members', 'assets', 'loans', 'leaves', 'maintenance', 'logs', 'competitions', 'tasks', 'checkins'];
function validateSnapshot(snapshot) {
  requirePermission(
    typeof snapshot?.version === 'number' && RECORD_COLLECTIONS.filter((key) => key !== 'competitions').every((key) => Array.isArray(snapshot[key])),
    '演示数据格式无效，请刷新或恢复演示数据',
  );
}
function applySnapshot(snapshot, exact = false) {
  validateSnapshot(snapshot);
  requirePermission(Array.isArray(snapshot.competitions), '比赛数据格式无效');
  const next = { ...snapshot };
  for (const key of RECORD_COLLECTIONS) {
    const existing = new Map((db?.[key] || []).map((record) => [record.id, record]));
    next[key] = snapshot[key].map((source) => {
      // Database workflow labels and member-facing stages have different names.
      // Normalize at the API boundary so all lists, actions and progress cards agree.
      const record=key==='loans'?{...source,status:({'已批准':'待发放','归还申请中':'待确认归还','已完成':'已归还','已取消':'已撤销'})[source.status]||source.status,
        ...(Object.hasOwn(source,'received')?{returned:source.returned??source.received}:{}),
        ...(Object.hasOwn(source,'note')?{returnNote:source.returnNote??source.note}:{})}:
        key==='leaves' && source.status==='已批准' ? {...source,status:'已通过'} :
        key==='assets' && source.status==='报废' ? {...source,status:'已报废'} : source;
      const current = existing.get(record.id);
      if (!current) return record;
      // 默认只合并/覆盖，不删除后端漏发的字段（保留旧值，避免 UI 依赖处显示异常）；
      // exact（失败回滚）必须精确还原，否则失败操作留下的脏字段会一直留在内存里
      if (exact) for (const field of Object.keys(current)) if (!Object.hasOwn(record, field)) delete current[field];
      return Object.assign(current, record);
    });
  }
  if(typeof messageSnapshot==='function') messageSnapshot(next,db);
  db = next;
  serverOffset = snapshot.server_time ? new Date(snapshot.server_time).getTime() - Date.now() : 0;
  if (typeof statusSignature === 'function') lastStatusSignature=statusSignature();
  // 动态导航：后端下发（已按权限过滤）优先，否则用默认兜底（mock 演示）
  NAV = Array.isArray(snapshot.nav) ? snapshot.nav : CONFIG.mode==='mock' ? DEFAULT_NAV : [];
}
function isActiveLoan(loan) {
  return ['使用中', '待确认归还'].includes(loan.status);
}
function needsLoanReview(loan) {
  return (loan.status === '待审批' && canReview(loan, 'loan')) ||
    canLoanStep(loan, 'issue') || canLoanStep(loan, 'receive');
}
function reviewRequest(record, data, approvedStatus, expires, message, kind = 'loan') {
  requirePermission(canReview(record, kind));
  ensureState(record, ['待审批']);
  requirePermission(['approve', 'reject'].includes(data.decision));
  requirePermission(data.decision !== 'approve' || Date.parse(expires) > Date.now(), message);
  Object.assign(record, {
    status: data.decision === 'approve' ? approvedStatus : '已拒绝',
    reviewer: me().id,
    opinion: data.opinion,
    reviewed: new Date().toISOString(),
  });
}
