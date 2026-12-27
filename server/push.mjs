import crypto from 'node:crypto';
import { getOptionalUser } from './auth.mjs';
import { fail } from './http.mjs';

const TICKET_TTL_MS = 5 * 60 * 1000;
const _tickets = new Map(); // ticket -> { memberId, expiresAt }
const _clients = new Set(); // { res, memberId, heartbeat }

export function issuePushTicket(memberId) {
  // Prune expired tickets
  const now = Date.now();
  for (const [k, v] of _tickets) {
    if (v.expiresAt <= now) _tickets.delete(k);
  }
  const ticket = crypto.randomBytes(24).toString('hex');
  _tickets.set(ticket, { memberId, expiresAt: now + TICKET_TTL_MS });
  return { ticket, expiresIn: Math.floor(TICKET_TTL_MS / 1000) };
}

export function handleSseEvents(req, res, url) {
  const ticket = url.searchParams.get('ticket') || '';
  const entry = _tickets.get(ticket);
  let memberId = null;
  if (entry && entry.expiresAt > Date.now()) {
    memberId = entry.memberId;
  } else {
    // Also allow authenticated cookie fallback if ticket is missing
    const user = getOptionalUser(req);
    if (user) memberId = user.id;
  }
  if (!memberId) {
    return fail(res, 401, '推送票据无效或已过期');
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('event: ready\ndata: {"ok":true}\n\n');

  const client = {
    res,
    memberId,
    heartbeat: setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        cleanup();
      }
    }, 25000),
  };

  function cleanup() {
    clearInterval(client.heartbeat);
    _clients.delete(client);
  }

  _clients.add(client);
  req.on('close', cleanup);
  req.on('error', cleanup);
}

export function broadcastEvent(payload, filterFn = null) {
  const wire = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of _clients) {
    if (filterFn && !filterFn(client.memberId)) continue;
    try {
      client.res.write(wire);
    } catch {
      clearInterval(client.heartbeat);
      _clients.delete(client);
    }
  }
}

export function sendToMember(memberId, payload) {
  broadcastEvent(payload, (id) => id === memberId);
}

export function invalidateBadges(memberIds = null) {
  if (Array.isArray(memberIds)) {
    const set = new Set(memberIds);
    broadcastEvent({ type: 'badges.invalidate' }, (id) => set.has(id));
  } else {
    broadcastEvent({ type: 'badges.invalidate' });
  }
}

export function broadcastAccessRefresh(memberIds = null) {
  if (Array.isArray(memberIds)) {
    const set = new Set(memberIds);
    broadcastEvent({ type: 'access.refresh' }, (id) => set.has(id));
  } else {
    broadcastEvent({ type: 'access.refresh' });
  }
}

export function broadcastRecruitRefresh() {
  broadcastEvent({ type: 'recruit.refresh' });
}

export function closeAllSse() {
  for (const client of _clients) {
    clearInterval(client.heartbeat);
    try {
      client.res.end();
    } catch { /* ignore */ }
  }
  _clients.clear();
}
