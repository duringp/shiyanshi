import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { HttpError, check, mutate, workspaceFor, validatePassword } from './domain.mjs';
import { openStore, hashPassword, verifyPassword, tokenHash } from './store.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const staticPaths = new Set(['/index.html', '/src/core.js', '/src/ui.js', '/src/features.js', '/src/competitions.js', '/src/app.js', '/src/styles.css']);
const writes = /^\/(?:members|assets|loans|leaves|competitions)(?:\/[A-Za-z0-9_-]+\/(?:update|status|active|maintenance|repair-complete|retire|review|issue|cancel|request-return|receive|archive))?$/;
const cookieName = 'lab_session';
const sessionLifetime = 12 * 60 * 60 * 1000;
const dummyHash = hashPassword(randomBytes(32).toString('hex'));
const bodyLimit = 64 * 1024;
// 不能用 for await 读取：中途抛错会销毁请求流，剩余数据无人读取，响应发不出去，连接挂到 requestTimeout。
// 出错时只摘掉监听器、保持流动，让剩余数据被丢弃，413 / 415 可以立即送达；排空时间受 requestTimeout 限制。
function body(req, allowEmptyWithoutType = false) {
  const contentType = req.headers['content-type']?.split(';')[0].trim().toLowerCase() || '';
  const hasJsonType = contentType === 'application/json';
  if (!hasJsonType && !(allowEmptyWithoutType && !contentType)) return Promise.reject(new HttpError(415, '请求必须使用 JSON'));
  if (Number(req.headers['content-length']) > bodyLimit) return Promise.reject(new HttpError(413, '请求内容过大'));
  return new Promise((resolve, reject) => {
    let size = 0, settled = false; const chunks = [];
    const settle = (error, value) => {
      if (settled) return;
      settled = true;
      req.off('data', onData); req.off('end', onEnd); req.off('error', onError);
      if (error) { req.resume(); reject(error); } else resolve(value);
    };
    const onData = chunk => {
      if (!chunk.length) return;
      if (!hasJsonType) return settle(new HttpError(415, '请求必须使用 JSON'));
      size += chunk.length;
      if (size > bodyLimit) return settle(new HttpError(413, '请求内容过大'));
      chunks.push(chunk);
    };
    const onEnd = () => {
      let value;
      try { value = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; }
      catch { return settle(new HttpError(400, 'JSON 格式无效')); }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return settle(new HttpError(400, '请求必须是 JSON 对象'));
      settle(null, value);
    };
    const onError = error => settle(error);
    req.on('data', onData); req.on('end', onEnd); req.on('error', onError);
  });
}
function normalizeIp(raw) {
  if (typeof raw !== 'string') return '';
  const value = raw.trim();
  if (!value || value.length > 64) return '';
  if (/^::ffff:/i.test(value)) {
    const v4 = value.slice(7);
    if (isIP(v4) === 4) return v4;
  }
  return isIP(value) ? value.toLowerCase() : '';
}
// 仅在 TRUST_PROXY=1 时采用反向代理覆盖写入的 X-Real-IP；直连部署时客户端可伪造该头，必须忽略。
function clientAddress(req, trustProxy) {
  const forwarded = trustProxy ? normalizeIp(req.headers['x-real-ip']) : '';
  return forwarded || normalizeIp(req.socket?.remoteAddress) || 'unknown';
}
function tokens(req) {
  const prefix = `${cookieName}=`, list = [];
  for (const part of (req.headers.cookie || '').split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(prefix)) continue;
    const value = trimmed.slice(prefix.length);
    if (value && !list.includes(value)) {
      list.push(value);
      if (list.length >= 8) break;
    }
  }
  return list;
}
export function createApp({ store = openStore(), publicOrigin = process.env.PUBLIC_ORIGIN || '', production = process.env.NODE_ENV === 'production', basePath = process.env.APP_BASE_PATH || '/', trustProxy = process.env.TRUST_PROXY === '1' } = {}) {
  if (publicOrigin) {
    let parsedOrigin;
    try { parsedOrigin = new URL(publicOrigin); } catch { parsedOrigin = null; }
    check(parsedOrigin && parsedOrigin.origin === publicOrigin && ['http:', 'https:'].includes(parsedOrigin.protocol),
      production ? '生产环境必须配置 HTTPS 的 PUBLIC_ORIGIN' : 'PUBLIC_ORIGIN 格式无效');
  }
  if (production) check(publicOrigin.startsWith('https://'), '生产环境必须配置 HTTPS 的 PUBLIC_ORIGIN');
  check(/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(basePath), 'APP_BASE_PATH 格式无效');
  const secure = publicOrigin.startsWith('https://');
  const sessionCookie = value => `${cookieName}=${value}; Path=${basePath}; HttpOnly; SameSite=Strict; Max-Age=${value ? sessionLifetime / 1000 : 0}${secure ? '; Secure' : ''}`;
  const authenticate = (req, db) => {
    const now = Date.now();
    const stmt = store.sql.prepare('SELECT member_id FROM sessions WHERE token_hash=? AND expires>?');
    for (const secret of tokens(req)) {
      const row = stmt.get(tokenHash(secret), now);
      const user = row && db.members.find(m => m.id === row.member_id && m.active);
      if (user) return user;
    }
    throw new HttpError(401, '登录已过期，请重新登录');
  };
  // 失败计数持久保存在 login_attempts，15 分钟固定窗口，重启后不能绕过。
  const attemptWindow = 900000;
  const enforceLimit = (res, limits) => {
    store.sql.prepare('DELETE FROM login_attempts WHERE expires<=?').run(Date.now());
    for (const [key, max] of limits) {
      const row = store.sql.prepare('SELECT count FROM login_attempts WHERE key=?').get(key);
      if (row?.count >= max) { res.setHeader('Retry-After', String(attemptWindow / 1000)); throw new HttpError(429, '尝试次数过多，请 15 分钟后再试'); }
    }
  };
  const recordFailure = keys => {
    const now = Date.now(), expires = now + attemptWindow;
    const stmt = store.sql.prepare('INSERT INTO login_attempts VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN login_attempts.expires<=? THEN 1 ELSE login_attempts.count+1 END, expires=CASE WHEN login_attempts.expires<=? THEN excluded.expires ELSE login_attempts.expires END');
    for (const key of keys) stmt.run(key, expires, now, now);
  };
  const clearFailures = key => store.sql.prepare('DELETE FROM login_attempts WHERE key=?').run(key);
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const send = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
    try {
      check(typeof req.url === 'string' && req.url.startsWith('/') && !req.url.startsWith('//'), '请求地址无效', 400);
      let parsed;
      try {
        parsed = new URL(req.url, 'http://localhost');
        decodeURIComponent(parsed.pathname);
      } catch { throw new HttpError(400, '请求地址无效'); }
      check(parsed.origin === 'http://localhost', '请求地址无效', 400);
      const path = parsed.pathname;
      if (!path.startsWith('/api/')) {
        check(['GET', 'HEAD'].includes(req.method), '请求方法不支持', 405);
        if (path === '/src/seed.js') {
          // 正式站点不分发演示账号及示例业务数据。
          res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }); res.end(req.method === 'HEAD' ? '' : "'use strict';"); return;
        }
        const assetPath = path === '/' ? '/index.html' : path;
        check(staticPaths.has(assetPath), '文件不存在', 404);
        const bytes = await readFile(root + assetPath.slice(1));
        res.writeHead(200, { 'Content-Type': assetPath.endsWith('.css') ? 'text/css; charset=utf-8' : assetPath.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : bytes); return;
      }
      const route = path.slice(4);
      if (route === '/health' && ['GET', 'HEAD'].includes(req.method)) { store.sql.prepare('SELECT 1').get(); send(200, { data: { ok: true } }); return; }
      check(['GET', 'POST'].includes(req.method), '请求方法不支持', 405);
      let data;
      if (req.method === 'POST') {
        check(req.headers['x-lab-request'] === '1', '请求校验失败，请刷新页面', 403);
        const expected = publicOrigin || `http://${req.headers.host}`;
        if (!publicOrigin) check(/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(req.headers.host || ''), '请配置 PUBLIC_ORIGIN 后访问服务器', 403);
        check(!req.headers.origin || req.headers.origin === expected, '不允许跨站写入', 403);
        check(!req.headers['sec-fetch-site'] || ['same-origin', 'none'].includes(req.headers['sec-fetch-site']), '不允许跨站写入', 403);
        data = await body(req, route === '/auth/logout');
      }
      if (route === '/auth/login' && req.method === 'POST') {
        check(typeof data.username === 'string' && data.username.length <= 30 && typeof data.password === 'string' && data.password.length <= 64, '账号或密码格式无效');
        const keys = [`user:${data.username.toLowerCase()}`, `ip:${clientAddress(req, trustProxy)}`];
        enforceLimit(res, [[keys[0], 10], [keys[1], 60]]);
        const db = store.read(), user = db.members.find(m => m.username === data.username && m.active);
        const credential = user && store.sql.prepare('SELECT password_hash FROM credentials WHERE member_id=?').get(user.id);
        const valid = verifyPassword(data.password, credential?.password_hash || dummyHash);
        if (!user || !credential || !valid) {
          recordFailure(keys);
          throw new HttpError(401, '账号或密码不正确，或账号已停用');
        }
        clearFailures(keys[0]);
        const secret = randomBytes(32).toString('hex');
        store.transaction(() => {
          const now = Date.now();
          store.sql.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
          const del = store.sql.prepare('DELETE FROM sessions WHERE token_hash=?');
          for (const old of tokens(req)) del.run(tokenHash(old));
          store.sql.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash(secret), user.id, now + sessionLifetime);
        });
        res.setHeader('Set-Cookie', sessionCookie(secret)); send(200, { data: { id: user.id } }); return;
      }
      if (route === '/auth/logout' && req.method === 'POST') {
        const del = store.sql.prepare('DELETE FROM sessions WHERE token_hash=?');
        for (const secret of tokens(req)) del.run(tokenHash(secret));
        res.setHeader('Set-Cookie', sessionCookie('')); send(200, { data: { ok: true } }); return;
      }
      if (req.method === 'GET') {
        const db = store.read(), user = authenticate(req, db);
        if (route === '/auth/me') send(200, { data: { id: user.id } });
        else if (route === '/workspace') send(200, { data: workspaceFor(db, user) });
        else throw new HttpError(404, '接口不存在');
        return;
      }
      // 先鉴权并校验路由与权限，再进行昂贵的密码派生。写入时在事务内重新读取并校验。
      const actor = authenticate(req, store.read());
      check(route === '/auth/password' || writes.test(route), '接口不存在', 404);
      let passwordHash, verifiedHash;
      if (route === '/auth/password') {
        const key = `pwd:${actor.id}`;
        enforceLimit(res, [[key, 5]]);
        check(typeof data.currentPassword === 'string' && data.currentPassword.length > 0 && data.currentPassword.length <= 64, '请填写当前密码');
        validatePassword(data.password);
        // 在事务外校验当前密码：失败计数不会被事务回滚，也不在持有写锁时做密码派生。
        verifiedHash = store.sql.prepare('SELECT password_hash FROM credentials WHERE member_id=?').get(actor.id)?.password_hash;
        if (!verifiedHash || !verifyPassword(data.currentPassword, verifiedHash)) { recordFailure([key]); throw new HttpError(400, '当前密码不正确'); }
        clearFailures(key);
        passwordHash = hashPassword(data.password);
      } else if (route === '/members') {
        check(['teacher', 'manager'].includes(actor.role), '没有创建账号权限', 403);
        validatePassword(data.password);
        passwordHash = hashPassword(data.password);
      }
      const result = store.transaction(() => {
        const db = store.read(), user = authenticate(req, db);
        if (route === '/auth/password') {
          // 校验后密码若被并发修改，拒绝覆盖。
          const current = store.sql.prepare('SELECT password_hash FROM credentials WHERE member_id=?').get(user.id)?.password_hash;
          check(user.id === actor.id && current === verifiedHash, '密码已被修改，请重新登录后再试', 409);
          store.setPassword(user.id, passwordHash); store.revoke(user.id); return { ok: true };
        }
        const { response, revokeId } = mutate(db, user, route, data);
        if (route === '/members') store.setPassword(response.id, passwordHash);
        if (revokeId) store.revoke(revokeId);
        store.write(db); return response;
      });
      if (route === '/auth/password') res.setHeader('Set-Cookie', sessionCookie(''));
      send(200, { data: result });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error('服务处理失败', error.code || error.name);
      if (!res.headersSent) send(status, { message: status === 500 ? '服务器暂时无法完成操作，请稍后重试' : error.message });
      else res.end();
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return { server, store };
}
