import crypto from 'node:crypto';
import { BASE_PATH, COOKIE_SECURE, SESSION_COOKIE, SESSION_TTL_MS, TRUST_PROXY } from './config.mjs';
import { ALL_PERMISSIONS, getDb, getKv, nowIso, setKv, uid } from './db.mjs';
import { HttpError } from './http.mjs';

export const PLAIN_ROLES = ['member', 'assess'];

// ── AES-256-GCM Secret Storage (SMTP password, LLM API key) ─────────────
function getSecretKey() {
  let hex = getKv('crypto_secret', '');
  if (!hex) {
    hex = crypto.randomBytes(32).toString('hex');
    setKv('crypto_secret', hex);
  }
  return crypto.createHash('sha256').update(String(hex)).digest();
}

export function encryptSecret(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getSecretKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${tag.toString('hex')}.${enc.toString('hex')}`;
}

export function decryptSecret(blob) {
  if (!blob) return '';
  try {
    const [ivHex, tagHex, encHex] = String(blob).split('.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getSecretKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

// ── RSA-OAEP Password Transport Encryption ──────────────────────────────
let _rsaCache = null;

export function getRsaKeyPair() {
  if (_rsaCache) return _rsaCache;
  let stored = getKv('rsa_keypair', null);
  if (!stored || !stored.publicKey || !stored.privateKey || !stored.kid) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    stored = {
      kid: `k_${crypto.randomBytes(6).toString('hex')}`,
      publicKey,
      privateKey,
      created: nowIso(),
    };
    setKv('rsa_keypair', stored);
  }
  _rsaCache = stored;
  return stored;
}

export function decryptPasswordInput(input) {
  if (typeof input === 'string') return input;
  if (!input || typeof input !== 'object' || input.v !== 1 || !input.payload) {
    throw new HttpError(400, '密码参数格式无效');
  }
  const kp = getRsaKeyPair();
  if (input.kid !== kp.kid) {
    // 409 without X-Recruit-State triggers frontend to refetch /api/auth/pubkey and retry once
    throw new HttpError(409, '加密密钥已更新，请重试');
  }
  let plainBuf;
  try {
    plainBuf = crypto.privateDecrypt(
      {
        key: kp.privateKey,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
      },
      Buffer.from(String(input.payload), 'base64'),
    );
  } catch {
    throw new HttpError(400, '密码解密失败，请刷新页面重试');
  }
  let parsed;
  try {
    parsed = JSON.parse(plainBuf.toString('utf8'));
  } catch {
    throw new HttpError(400, '密码密文格式错误');
  }
  if (typeof parsed.pwd !== 'string') throw new HttpError(400, '密码内容无效');
  if (parsed.t && Math.abs(Date.now() - Number(parsed.t)) > 15 * 60 * 1000) {
    throw new HttpError(400, '请求时间戳过期，请校准本地时间后重试');
  }
  return parsed.pwd;
}

// ── Cookies & Client Info ───────────────────────────────────────────────
export function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function buildSessionCookie(token, maxAgeSec) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    `Path=${BASE_PATH || '/'}`,
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (COOKIE_SECURE) parts.push('Secure');
  return parts.join('; ');
}

export function getClientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) {
    return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  }
  return String(req.socket?.remoteAddress || '127.0.0.1').replace(/^::ffff:/, '');
}

export function getClientUa(req) {
  return String(req.headers['user-agent'] || '').slice(0, 240);
}

// ── Recruit Cycle State Helper (needed by auth & recruit routes) ────────
export function computeCycleState(cycle, nowMs = Date.now()) {
  if (!cycle) return { state: 'ended', canRegister: false };
  const mode = cycle.mode || 'open';
  const opensAt = cycle.opens_at ? Date.parse(cycle.opens_at) : NaN;
  const closesAt = cycle.closes_at ? Date.parse(cycle.closes_at) : NaN;
  const endsAt = cycle.ends_at ? Date.parse(cycle.ends_at) : NaN;

  if (mode === 'ended' || (Number.isFinite(endsAt) && nowMs >= endsAt)) {
    return { state: 'ended', canRegister: false };
  }
  if (Number.isFinite(opensAt) && nowMs < opensAt) {
    return { state: 'scheduled', canRegister: false };
  }
  if (mode === 'closed' || (Number.isFinite(closesAt) && nowMs >= closesAt)) {
    return { state: 'closed', canRegister: false };
  }
  return { state: 'open', canRegister: true };
}

export function getCurrentCycle() {
  const db = getDb();
  return (
    db.prepare('SELECT * FROM recruit_cycles WHERE is_current = 1 LIMIT 1').get() ||
    db.prepare('SELECT * FROM recruit_cycles ORDER BY created DESC LIMIT 1').get() ||
    null
  );
}

// ── Member Serialization & RBAC ─────────────────────────────────────────
export function parseJsonSafe(str, fallback) {
  if (str == null || str === '') return fallback;
  if (typeof str !== 'string') return str;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

export function memberRowToClient(row) {
  if (!row) return null;
  const roles = parseJsonSafe(row.roles, [row.role]);
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    number: row.number,
    className: row.class_name || '',
    gender: row.gender || '',
    role: row.role,
    roles: Array.isArray(roles) && roles.length ? roles : [row.role],
    group: row.grp || '',
    direction: row.direction || '',
    contact: row.contact || '',
    email: row.email || '',
    emailNotifications: row.email_notifications !== 0,
    active: Boolean(row.active),
    removed: Boolean(row.removed),
    baseStatus: row.base_status || '空闲',
    note: row.note || '',
    points: Number(row.points || 0),
    exp: Number(row.exp || 0),
    bio: row.bio || '',
    skills: parseJsonSafe(row.skills, []),
    mustCompleteProfile: Boolean(row.must_complete_profile),
    mustChangePassword: Boolean(row.must_change_password),
    lastLogin: row.last_login || null,
    joined: row.joined,
    updated: row.updated,
  };
}

export function resolveMemberPermissions(memberRow) {
  if (!memberRow) return [];
  const db = getDb();
  const roleCodes = parseJsonSafe(memberRow.roles, [memberRow.role]);
  const allCodes = [...new Set([memberRow.role, ...(Array.isArray(roleCodes) ? roleCodes : [])].filter(Boolean))];
  const roleRows = db.prepare('SELECT code, superadmin, permissions FROM roles').all();
  const roleMap = new Map(roleRows.map((r) => [r.code, r]));

  let superadmin = false;
  const perms = new Set();
  for (const code of allCodes) {
    const r = roleMap.get(code);
    if (!r) continue;
    if (r.superadmin || code === 'superadmin') superadmin = true;
    for (const p of parseJsonSafe(r.permissions, [])) perms.add(p);
  }

  if (superadmin) {
    perms.add('*');
    for (const p of ALL_PERMISSIONS) perms.add(p);
    return [...perms];
  }

  for (const p of parseJsonSafe(memberRow.allowed_perms, [])) perms.add(p);
  for (const p of parseJsonSafe(memberRow.denied_perms, [])) perms.delete(p);
  return [...perms];
}

export function attachAuthContext(memberRow) {
  const perms = resolveMemberPermissions(memberRow);
  const permSet = new Set(perms);
  const client = memberRowToClient(memberRow);
  return {
    ...client,
    _row: memberRow,
    permissions: perms,
    isSuperadmin: permSet.has('*') || client.roles.includes('superadmin'),
    can(key) {
      const alias = { 'page:dashboard': 'page:workbench', 'page:login-logs': 'page:loginlogs' }[key] || key;
      return permSet.has('*') || permSet.has(alias);
    },
  };
}

export function checkAssessCycleAccess(memberRow) {
  if (!memberRow || memberRow.role !== 'assess') return;
  const db = getDb();
  const current = getCurrentCycle();
  if (!current) {
    throw new HttpError(403, '本次招新已结束，考核账号的登录通道已关闭。', { 'X-Recruit-State': 'ended' });
  }
  const latestAssess = db
    .prepare('SELECT * FROM assessments WHERE member_id = ? ORDER BY created DESC LIMIT 1')
    .get(memberRow.id);
  if (latestAssess && latestAssess.cycle_id !== current.id) {
    throw new HttpError(403, '原考核账号所属招新批次已结束。', { 'X-Recruit-State': 'previous' });
  }
  const { state } = computeCycleState(current);
  if (state === 'ended') {
    throw new HttpError(403, current.message || '本次招新已结束，考核账号的登录通道已关闭。', {
      'X-Recruit-State': 'ended',
    });
  }
}

export function createSession(memberId, req) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_MS);
  getDb()
    .prepare('INSERT INTO sessions (token, member_id, created, expires_at, ip, ua) VALUES (?, ?, ?, ?, ?, ?)')
    .run(token, memberId, now.toISOString(), expires.toISOString(), getClientIp(req), getClientUa(req));
  return token;
}

export function deleteSession(token) {
  if (!token) return;
  getDb().prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function getOptionalUser(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const db = getDb();
  const sess = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!sess) return null;
  if (Date.parse(sess.expires_at) <= Date.now()) {
    deleteSession(token);
    return null;
  }
  const memberRow = db.prepare('SELECT * FROM members WHERE id = ?').get(sess.member_id);
  if (!memberRow || !memberRow.active || memberRow.removed) {
    deleteSession(token);
    return null;
  }
  checkAssessCycleAccess(memberRow);
  return { ...attachAuthContext(memberRow), sessionToken: token };
}

export function requireUser(req) {
  const user = getOptionalUser(req);
  if (!user) throw new HttpError(401, '登录已过期，请重新登录', { 'X-Recruit-State': 'expired' });
  return user;
}

export function requirePerm(user, perm, message = '当前身份没有此操作权限') {
  if (!user || !user.can(perm)) throw new HttpError(403, message);
}

export function requireAnyPerm(user, perms, message = '当前身份没有此操作权限') {
  if (!user || !perms.some((p) => user.can(p))) throw new HttpError(403, message);
}

export function canReviewRecord(user, ownerRow, kind = 'loan') {
  if (!user || !ownerRow || user.id === ownerRow.id) return false;
  if (!user.can(kind === 'leave' ? 'page:leaves' : 'page:loans')) return false;
  if (!user.can(`action:${kind}.review`)) return false;
  return user.isSuperadmin || user.role !== 'manager' || PLAIN_ROLES.includes(ownerRow.role);
}

export function canManageMemberTarget(user, targetRow, action) {
  if (!user || !targetRow || !user.can(`action:member.${action}`)) return false;
  if (targetRow.removed && action !== 'remove') return false;
  if (targetRow.id === user.id && action !== 'update') return false;
  const targetRoles = parseJsonSafe(targetRow.roles, [targetRow.role]);
  if (targetRoles.includes('superadmin')) return user.isSuperadmin;
  return user.isSuperadmin || user.role === 'teacher' || PLAIN_ROLES.includes(targetRow.role);
}

export function authenticateBearer(req, requiredScope) {
  const auth = String(req.headers.authorization || '');
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) throw new HttpError(401, '缺少 Bearer 令牌');
  const rawToken = m[1].trim();
  const hash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const db = getDb();
  const row = db.prepare('SELECT * FROM api_tokens WHERE token_hash = ? AND active = 1').get(hash);
  if (!row) throw new HttpError(401, '令牌无效或已撤销');
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
    throw new HttpError(401, '令牌已过期');
  }
  const scopes = parseJsonSafe(row.scopes, []);
  if (requiredScope && !scopes.includes(requiredScope)) {
    throw new HttpError(403, `令牌缺少权限范围：${requiredScope}`);
  }
  const memberRow = db.prepare('SELECT * FROM members WHERE id = ? AND active = 1 AND removed = 0').get(row.member_id);
  if (!memberRow) throw new HttpError(401, '令牌所属成员已停用');
  return { token: row, user: attachAuthContext(memberRow) };
}

// ── Audit, Notifications & Points Helpers ───────────────────────────────
export function recordAudit(actorName, text, memberId = null, isPrivate = false) {
  const log = { id:uid('LOG'), actor:String(actorName || '系统'), memberId:memberId || '',
    text:String(text || ''), private:Boolean(isPrivate), at:nowIso() };
  getDb()
    .prepare('INSERT INTO operation_logs (id, actor, member_id, text, private, at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(log.id, log.actor, memberId, log.text, Number(log.private), log.at);
  return log;
}

export function createNotification({
  memberId,
  kind,
  title,
  body = '',
  refType = '',
  refId = '',
  commentId = '',
  link = '',
}) {
  if (!memberId) return null;
  const id = uid('N');
  const created = nowIso();
  getDb()
    .prepare(
      `INSERT INTO notifications (id, member_id, kind, title, body, ref_type, ref_id, comment_id, link, read, seen, inactive, created)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)`,
    )
    .run(id, memberId, kind, title, body, refType, refId, commentId, link, created);
  return { id, memberId, kind, title, body, refType, refId, commentId, link, created };
}

export function awardPoints({ memberId, points, reason, ruleKey = '', refId = '', actorId = '' }) {
  const delta = Math.round(Number(points) || 0);
  if (!memberId || delta === 0) return 0;
  const db = getDb();
  const m = db.prepare('SELECT points FROM members WHERE id = ?').get(memberId);
  if (!m) return 0;
  const next = Number(m.points || 0) + delta;
  db.prepare('UPDATE members SET points = ?, updated = ? WHERE id = ?').run(next, nowIso(), memberId);
  db.prepare(
    'INSERT INTO point_events (id, member_id, points, reason, rule_key, ref_id, actor_id, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(uid('PT'), memberId, delta, String(reason || ''), ruleKey, refId, actorId, nowIso());
  return next;
}

export function awardPointsByRule(ruleKey, memberId, { multiplier = 1, reason = '', refId = '', actorId = '' } = {}) {
  const rules = getKv('point_rules', []);
  const rule = rules.find((r) => r.key === ruleKey && r.enabled);
  if (!rule) return 0;
  const pts = Math.round(Number(rule.points || 0) * multiplier);
  if (pts === 0) return 0;
  return awardPoints({
    memberId,
    points: pts,
    reason: reason || rule.label,
    ruleKey,
    refId,
    actorId,
  });
}
