import {
  attachAuthContext,
  buildSessionCookie,
  checkAssessCycleAccess,
  createSession,
  decryptPasswordInput,
  deleteSession,
  getClientIp,
  getClientUa,
  getOptionalUser,
  getRsaKeyPair,
  requireUser,
} from '../auth.mjs';
import { SESSION_TTL_MS } from '../config.mjs';
import { getAccessRevision, getDb, nowIso, uid, verifyPassword } from '../db.mjs';
import { HttpError, ok, readJsonBody } from '../http.mjs';
import { issuePushTicket } from '../push.mjs';
import { buildWorkspaceSnapshot } from '../workspace.mjs';

export async function handleAuthRoutes(req, res, url, path) {
  if (path === '/health' && req.method === 'GET') {
    return ok(res, { ok: true, mode: 'full-stack-sqlite', time: nowIso() });
  }

  if (path === '/auth/pubkey' && req.method === 'GET') {
    const kp = getRsaKeyPair();
    return ok(res, { publicKey: kp.publicKey, kid: kp.kid });
  }

  if (path === '/auth/login' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const username = String(body.username || '').trim();
    const password = decryptPasswordInput(body.password);
    const ip = getClientIp(req);
    const ua = getClientUa(req);
    const db = getDb();

    const row = db
      .prepare('SELECT * FROM members WHERE LOWER(username) = LOWER(?) LIMIT 1')
      .get(username);

    const logLogin = (memberId, name, success) => {
      db.prepare(
        'INSERT INTO login_logs (id, member_id, username, name, success, ip, ua, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(uid('LOGIN'), memberId || null, username || '(空)', name || username || '(未知)', success ? 1 : 0, ip, ua, nowIso());
    };

    if (!row || !row.active || row.removed || !verifyPassword(password, row.password_hash)) {
      logLogin(row?.id, row?.name, false);
      throw new HttpError(401, '账号或密码不正确，或账号已停用');
    }

    try {
      checkAssessCycleAccess(row);
    } catch (err) {
      logLogin(row.id, row.name, false);
      throw err;
    }

    const token = createSession(row.id, req);
    db.prepare('UPDATE members SET last_login = ? WHERE id = ?').run(nowIso(), row.id);
    logLogin(row.id, row.name, true);

    return ok(
      res,
      {
        id: row.id, username: row.username, name: row.name, role: row.role, accessRevision: getAccessRevision(),
        ...(body.includeWorkspace === true ? { workspace: buildWorkspaceSnapshot(attachAuthContext(row)) } : {}),
      },
      200,
      { 'Set-Cookie': buildSessionCookie(token, Math.floor(SESSION_TTL_MS / 1000)) },
    );
  }

  if (path === '/auth/logout' && req.method === 'POST') {
    const user = getOptionalUser(req);
    if (user?.sessionToken) deleteSession(user.sessionToken);
    return ok(res, { ok: true }, 200, { 'Set-Cookie': buildSessionCookie('', 0) });
  }

  if (path === '/auth/me' && req.method === 'GET') {
    const user = requireUser(req);
    return ok(res, {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      roles: user.roles,
      accessRevision: getAccessRevision(),
    });
  }

  if (path === '/workspace' && req.method === 'GET') {
    const user = requireUser(req);
    return ok(res, buildWorkspaceSnapshot(user));
  }

  if (path === '/push/ticket' && req.method === 'GET') {
    const user = requireUser(req);
    return ok(res, issuePushTicket(user.id));
  }

  return false;
}
