import { awardPointsByRule, parseJsonSafe, recordAudit, requirePerm, requireUser } from '../auth.mjs';
import { BASE_URL } from '../config.mjs';
import { DEFAULT_SEAT_LAYOUT, getDb, getKv, nowIso, setKv, uid } from '../db.mjs';
import { HttpError, ok, readBody, readJsonBody, saveMediaFile } from '../http.mjs';
import { broadcastEvent, invalidateBadges } from '../push.mjs';
import { getCurrentCheckinCode, qrSvgDataUri, verifyCheckinCode } from '../qr.mjs';
import { getSeatChatUnreadCount } from '../workspace.mjs';

const CHECKIN_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'];
const CHAR_WHITELIST = {
  skin: ['#f6d0ac', '#eec096', '#d8a377', '#c08a5e'],
  hairStyle: ['flat', 'cap', 'bob', 'spike'],
  hairColor: ['#3a3f46', '#6a5a41', '#2e3648', '#1b1d21'],
  top: ['#243E70', '#6f7c8c', '#3e6b5a', '#96603a', '#6a4a7f'],
  chair: ['#9aa0a8', '#6d747d', '#b9a68a', '#c3c7cd'],
  prop: ['none', 'pc', 'wrench', 'book'],
};

function shanghaiDay(isoOrDate) {
  return new Date(isoOrDate).toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
}

export async function handleCheckinSeatRoutes(req, res, url, path) {
  const db = getDb();

  // ── CHECK-INS ─────────────────────────────────────────────────────────
  if (path === '/checkins/code' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'action:checkin.qrcode', '没有查看签到二维码权限');
    const { code, secondsLeft } = getCurrentCheckinCode();
    const origin = BASE_URL || `http://${req.headers.host || '127.0.0.1'}`;
    const scanUrl = `${origin}/login/?c=${code}#checkins`;
    return ok(res, {
      code,
      secondsLeft,
      qr: qrSvgDataUri(scanUrl),
    });
  }

  if (path === '/checkins/scan-status' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:checkin.create', '没有打卡权限');
    const body = await readJsonBody(req);
    const check = verifyCheckinCode(body.code);
    return ok(res, { remainingSeconds: check.remainingSeconds });
  }

  if (path === '/checkins/signout' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:checkin.create', '没有签退权限');
    const now = nowIso();
    db.prepare('UPDATE checkins SET on_duty = 0, signout_at = ? WHERE member_id = ? AND on_duty = 1').run(now, user.id);
    db.prepare('DELETE FROM seat_presence WHERE member_id = ?').run(user.id);
    broadcastEvent({ type: 'seat.refresh' });
    recordAudit(user.name, '实验室签退', user.id);
    return ok(res, { ok: true });
  }

  if (path === '/checkins' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:checkin.create', '没有实验室打卡权限');
    const { fields, files } = await readBody(req, 10 * 1024 * 1024);
    const code = String(fields.code || '').trim().toUpperCase();
    const check = verifyCheckinCode(code);
    if (!check.valid) throw new HttpError(400, '签到码无效或已过期，请扫描或输入最新签到码');

    const today = shanghaiDay(Date.now());
    const recent = db.prepare('SELECT created FROM checkins WHERE member_id = ? ORDER BY created DESC LIMIT 5').all(user.id);
    if (recent.some((r) => shanghaiDay(r.created) === today)) {
      throw new HttpError(400, '今日已经完成过打卡');
    }

    const photoFile = files.photo?.[0];
    const saved = await saveMediaFile('checkins', photoFile, { allowedExts: CHECKIN_EXTS, maxBytes: 8 * 1024 * 1024 });
    const lat = fields.latitude !== undefined && fields.latitude !== '' ? Number(fields.latitude) : null;
    const lng = fields.longitude !== undefined && fields.longitude !== '' ? Number(fields.longitude) : null;
    const id = uid('CHECK');
    const now = nowIso();
    db.prepare(
      'INSERT INTO checkins (id, member_id, photo, code, latitude, longitude, on_duty, created) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
    ).run(id, user.id, saved.url, code, Number.isFinite(lat) ? lat : null, Number.isFinite(lng) ? lng : null, now);

    awardPointsByRule('checkin_daily', user.id, { reason: '每日实验室打卡', refId: id, actorId: user.id });
    broadcastEvent({ type: 'seat.refresh' });
    recordAudit(user.name, '完成实验室打卡', user.id);
    return ok(res, { id, photo: saved.url });
  }

  // ── SEATS & LOBBY CHAT ────────────────────────────────────────────────
  if (path === '/seats/layout' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'page:seats', '没有查看实验室大厅权限');
    const now = nowIso();
    db.prepare('DELETE FROM seat_bubbles WHERE expires_at <= ?').run(now);
    return ok(res, {
      layout: getKv('seat_layout', DEFAULT_SEAT_LAYOUT),
      presence: db.prepare('SELECT member_id, row, col FROM seat_presence').all().map((p) => ({ memberId: p.member_id, row: p.row, col: p.col })),
      statuses: db.prepare('SELECT member_id, status_key, text FROM seat_statuses').all().map((s) => ({ memberId: s.member_id, statusKey: s.status_key, text: s.text || '' })),
      characters: db.prepare('SELECT member_id, parts FROM seat_characters').all().map((c) => ({ memberId: c.member_id, parts: parseJsonSafe(c.parts, {}) })),
      bubbles: db.prepare('SELECT member_id, text, expires_at FROM seat_bubbles').all().map((b) => ({ memberId: b.member_id, text: b.text, expiresAt: b.expires_at })),
      unread: getSeatChatUnreadCount(user.id),
    });
  }

  if (path === '/seats/layout/save' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:seats.manage', '没有管理大厅布局权限');
    const body = await readJsonBody(req);
    const rows = Math.round(Number(body.rows));
    const cols = Math.round(Number(body.cols));
    if (!Number.isInteger(rows) || rows < 3 || rows > 40 || !Number.isInteger(cols) || cols < 3 || cols > 40) {
      throw new HttpError(400, '网格行列数须在 3–40 之间');
    }
    if (!Array.isArray(body.grid) || body.grid.length !== rows || body.grid.some((r) => typeof r !== 'string' || r.length !== cols)) {
      throw new HttpError(400, '网格数据尺寸与行列数不匹配');
    }
    const layout = {
      id: String(body.id || 'room-1'),
      name: String(body.name || '具身智能实验室').trim().slice(0, 60),
      rows,
      cols,
      grid: body.grid,
      labels: body.labels && typeof body.labels === 'object' ? body.labels : {},
      owners: body.owners && typeof body.owners === 'object' ? body.owners : {},
      updated: nowIso(),
    };
    setKv('seat_layout', layout);
    // Remove presence on tiles that are no longer workstations
    const presences = db.prepare('SELECT member_id, row, col FROM seat_presence').all();
    const del = db.prepare('DELETE FROM seat_presence WHERE member_id = ?');
    for (const p of presences) {
      if (layout.grid[p.row]?.[p.col] !== 'w') del.run(p.member_id);
    }
    broadcastEvent({ type: 'seat.refresh' });
    recordAudit(user.name, `保存实验室大厅布局（${rows}×${cols}）`, user.id);
    return ok(res, { ok: true });
  }

  if (path === '/seats/move' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:seats.move', '没有大厅选座权限');
    const onDuty = db.prepare('SELECT 1 FROM checkins WHERE member_id = ? AND on_duty = 1 LIMIT 1').get(user.id);
    if (!onDuty) throw new HttpError(400, '请先完成今日实验室打卡后再入座');
    const body = await readJsonBody(req);
    const row = Math.round(Number(body.row));
    const col = Math.round(Number(body.col));
    const layout = getKv('seat_layout', DEFAULT_SEAT_LAYOUT);
    if (layout.grid?.[row]?.[col] !== 'w') throw new HttpError(400, '请选择有效的工位');
    const occ = db.prepare('SELECT member_id FROM seat_presence WHERE row = ? AND col = ? AND member_id != ?').get(row, col, user.id);
    if (occ) throw new HttpError(400, '该工位已被其他成员占用');

    db.prepare(
      'INSERT INTO seat_presence (member_id, row, col, updated) VALUES (?, ?, ?, ?) ON CONFLICT(member_id) DO UPDATE SET row=excluded.row, col=excluded.col, updated=excluded.updated',
    ).run(user.id, row, col, nowIso());
    broadcastEvent({ type: 'seat.move', memberId: user.id, row, col });
    return ok(res, { row, col });
  }

  if (path === '/seats/status' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:seats.status', '没有更新大厅状态权限');
    const body = await readJsonBody(req);
    const statusKey = String(body.statusKey || 'work');
    if (!['work', 'debug', 'meeting', 'rest', 'out', 'custom'].includes(statusKey)) {
      throw new HttpError(400, '无效的状态类型');
    }
    const text = String(body.text || '').trim().slice(0, 30);
    if (statusKey === 'custom' && !text) throw new HttpError(400, '自定义状态请填写文案');
    db.prepare(
      'INSERT INTO seat_statuses (member_id, status_key, text, updated) VALUES (?, ?, ?, ?) ON CONFLICT(member_id) DO UPDATE SET status_key=excluded.status_key, text=excluded.text, updated=excluded.updated',
    ).run(user.id, statusKey, text, nowIso());
    broadcastEvent({ type: 'seat.status', memberId: user.id, statusKey, text });
    return ok(res, { ok: true });
  }

  if (path === '/seats/bubble' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:seats.bubble', '没有发送气泡权限');
    const body = await readJsonBody(req);
    const text = String(body.text || '').trim().slice(0, 50);
    if (!text) throw new HttpError(400, '请输入气泡内容');
    const expiresAt = new Date(Date.now() + 15000).toISOString();
    db.prepare(
      'INSERT INTO seat_bubbles (member_id, text, expires_at, updated) VALUES (?, ?, ?, ?) ON CONFLICT(member_id) DO UPDATE SET text=excluded.text, expires_at=excluded.expires_at, updated=excluded.updated',
    ).run(user.id, text, expiresAt, nowIso());
    broadcastEvent({ type: 'seat.bubble', memberId: user.id, text, expiresAt });
    return ok(res, { expiresAt });
  }

  if (path === '/seats/character' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:seats.status', '没有修改人物形象权限');
    const body = await readJsonBody(req);
    const raw = body.parts || {};
    const parts = {
      skin: CHAR_WHITELIST.skin.includes(raw.skin) ? raw.skin : CHAR_WHITELIST.skin[0],
      hairStyle: CHAR_WHITELIST.hairStyle.includes(raw.hairStyle) ? raw.hairStyle : CHAR_WHITELIST.hairStyle[0],
      hairColor: CHAR_WHITELIST.hairColor.includes(raw.hairColor) ? raw.hairColor : CHAR_WHITELIST.hairColor[0],
      top: CHAR_WHITELIST.top.includes(raw.top) ? raw.top : CHAR_WHITELIST.top[0],
      chair: CHAR_WHITELIST.chair.includes(raw.chair) ? raw.chair : CHAR_WHITELIST.chair[0],
      prop: CHAR_WHITELIST.prop.includes(raw.prop) ? raw.prop : 'none',
      glasses: Boolean(raw.glasses),
    };
    db.prepare(
      'INSERT INTO seat_characters (member_id, parts, updated) VALUES (?, ?, ?) ON CONFLICT(member_id) DO UPDATE SET parts=excluded.parts, updated=excluded.updated',
    ).run(user.id, JSON.stringify(parts), nowIso());
    broadcastEvent({ type: 'seat.char', memberId: user.id, parts });
    return ok(res, { parts });
  }

  if (path === '/seats/chat' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'page:seats', '没有查看大厅聊天权限');
    const before = url.searchParams.get('before') || '';
    const limit = 30;
    let rows;
    if (before) {
      const anchor = db.prepare('SELECT created FROM seat_chat WHERE id = ?').get(before);
      rows = anchor
        ? db.prepare('SELECT id, member_id, text, created FROM seat_chat WHERE deleted = 0 AND created < ? ORDER BY created DESC LIMIT ?').all(anchor.created, limit + 1)
        : [];
    } else {
      rows = db.prepare('SELECT id, member_id, text, created FROM seat_chat WHERE deleted = 0 ORDER BY created DESC LIMIT ?').all(limit + 1);
    }
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit).reverse();
    return ok(res, {
      messages: pageRows.map((m) => ({ id: m.id, memberId: m.member_id, text: m.text, created: m.created })),
      hasMore,
    });
  }

  if (path === '/seats/chat/send' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:seats.chat', '没有发送大厅聊天权限');
    const body = await readJsonBody(req);
    const text = String(body.text || '').trim().slice(0, 200);
    if (!text) throw new HttpError(400, '请输入消息内容');
    const id = uid('CHAT');
    const created = nowIso();
    db.prepare('INSERT INTO seat_chat (id, member_id, text, deleted, created) VALUES (?, ?, ?, 0, ?)').run(id, user.id, text, created);
    db.prepare(
      'INSERT INTO seat_chat_reads (member_id, last_read_id, updated) VALUES (?, ?, ?) ON CONFLICT(member_id) DO UPDATE SET last_read_id=excluded.last_read_id, updated=excluded.updated',
    ).run(user.id, id, created);

    const message = { id, memberId: user.id, text, created };
    broadcastEvent({ type: 'chat.new', message });
    if (body.bubble && user.can('action:seats.bubble')) {
      const expiresAt = new Date(Date.now() + 15000).toISOString();
      const bText = text.slice(0, 50);
      db.prepare(
        'INSERT INTO seat_bubbles (member_id, text, expires_at, updated) VALUES (?, ?, ?, ?) ON CONFLICT(member_id) DO UPDATE SET text=excluded.text, expires_at=excluded.expires_at, updated=excluded.updated',
      ).run(user.id, bText, expiresAt, created);
      broadcastEvent({ type: 'seat.bubble', memberId: user.id, text: bText, expiresAt });
    }
    invalidateBadges();
    return ok(res, message);
  }

  if (path === '/seats/chat/read' && req.method === 'POST') {
    const user = requireUser(req);
    const body = await readJsonBody(req);
    const through = String(body.through || '').trim();
    if (through) {
      db.prepare(
        'INSERT INTO seat_chat_reads (member_id, last_read_id, updated) VALUES (?, ?, ?) ON CONFLICT(member_id) DO UPDATE SET last_read_id=excluded.last_read_id, updated=excluded.updated',
      ).run(user.id, through, nowIso());
    }
    return ok(res, { unread: getSeatChatUnreadCount(user.id) });
  }

  const chatDelMatch = /^\/seats\/chat\/([^/]+)\/delete$/.exec(path);
  if (chatDelMatch && req.method === 'POST') {
    const user = requireUser(req);
    const cid = decodeURIComponent(chatDelMatch[1]);
    const row = db.prepare('SELECT * FROM seat_chat WHERE id = ?').get(cid);
    if (!row) throw new HttpError(404, '消息不存在');
    if (row.member_id !== user.id && !user.can('action:seats.manage')) {
      throw new HttpError(403, '无权撤回他人消息');
    }
    db.prepare('UPDATE seat_chat SET deleted = 1 WHERE id = ?').run(cid);
    broadcastEvent({ type: 'chat.del', id: cid });
    invalidateBadges();
    return ok(res, { ok: true });
  }

  return false;
}
