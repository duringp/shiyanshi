import crypto from 'node:crypto';
import {
  authenticateBearer,
  awardPoints,
  createNotification,
  parseJsonSafe,
  recordAudit,
  requirePerm,
  requireUser,
} from '../auth.mjs';
import { BASE_URL, NEWS_RSS_URLS } from '../config.mjs';
import {
  DEFAULT_INDUSTRY_FEEDS,
  DEFAULT_INDUSTRY_NEWS_CONFIG,
  DEFAULT_POINT_RULES,
  getDb,
  getKv,
  nowIso,
  setKv,
  uid,
} from '../db.mjs';
import { HttpError, ok, readJsonBody } from '../http.mjs';
import {
  enforceLlmQuota,
  generateIndustryBriefingWithLlm,
  getProviderPublic,
  handleProviderAction,
  runAgentTurn,
  summarizeInsightWithLlm,
} from '../llm.mjs';
import { getEmailConfigPublic, getEmailLogs, getEmailRules, saveAndMaybeTestEmailConfig, saveEmailRules } from '../mailer.mjs';
import { invalidateBadges } from '../push.mjs';
import { buildNotificationSummary, buildTodos, isAnnouncementVisibleTo } from '../workspace.mjs';

function csvCell(v) {
  const s = String(typeof v === 'object' && v !== null ? JSON.stringify(v) : v ?? '')
    .replace(/"/g, '""')
    .replace(/^[=+@-]/, "'$&");
  return `"${s}"`;
}

function buildCsv(rows, columns) {
  const header = columns.map((c) => csvCell(c.label)).join(',');
  const body = rows.map((r) => columns.map((c) => csvCell(typeof c.get === 'function' ? c.get(r) : r[c.key])).join(','));
  return '\ufeff' + [header, ...body].join('\r\n');
}

function decodeXmlEntities(text) {
  return String(text || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/gi, '&')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getIndustryNewsConfig() {
  const raw = getKv('industry_news_config', null);
  return {
    autoPlay: raw?.autoPlay !== false,
    intervalSec: Math.max(3, Math.min(30, Number(raw?.intervalSec || DEFAULT_INDUSTRY_NEWS_CONFIG.intervalSec))),
    feeds: Array.isArray(raw?.feeds)
      ? raw.feeds.map((f, idx) => ({
          id: String(f.id || `feed-${idx + 1}`),
          name: String(f.name || '').trim().slice(0, 40),
          url: String(f.url || '').trim().slice(0, 300),
          category: String(f.category || '行业热点').trim().slice(0, 24),
          enabled: Boolean(f.enabled),
        }))
      : DEFAULT_INDUSTRY_FEEDS.map((f) => ({ ...f })),
  };
}

function collectConfiguredFeeds(overrideFeeds = null) {
  const feeds = [];
  const seen = new Set();
  const pushFeed = (url, name = '', category = '行业热点') => {
    const cleanUrl = String(url || '').trim();
    if (!/^https?:\/\//i.test(cleanUrl) || seen.has(cleanUrl)) return;
    seen.add(cleanUrl);
    let fallbackHost = 'RSS';
    try { fallbackHost = new URL(cleanUrl).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    feeds.push({
      url: cleanUrl,
      name: String(name || fallbackHost).trim().slice(0, 40),
      category: String(category || '行业热点').trim().slice(0, 24),
    });
  };
  if (Array.isArray(overrideFeeds)) {
    for (const f of overrideFeeds) {
      if (f && f.enabled !== false) pushFeed(f.url, f.name, f.category);
    }
  } else {
    for (const u of NEWS_RSS_URLS) pushFeed(u, '', '行业热点');
    const cfg = getIndustryNewsConfig();
    for (const f of cfg.feeds || []) {
      if (f && f.enabled) pushFeed(f.url, f.name, f.category);
    }
  }
  return feeds;
}

function normalizeExternalUrl(raw) {
  const s = String(raw || '').trim();
  if (!/^https?:\/\//i.test(s)) return '';
  try {
    const u = new URL(s);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) {
      if (/^(?:utm_|spm|from|ref_src|fbclid|gclid)/i.test(key)) u.searchParams.delete(key);
    }
    return u.toString().slice(0, 600);
  } catch {
    return '';
  }
}

function hostLabel(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function extractFeedAuthors(block) {
  const names = [];
  for (const m of block.matchAll(/<author(?:\s[^>]*)?>[\s\S]*?<name(?:\s[^>]*)?>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi)) {
    const n = decodeXmlEntities(m[1]).slice(0, 40);
    if (n && !names.includes(n)) names.push(n);
    if (names.length >= 4) break;
  }
  if (!names.length) {
    const creator = /<(?:dc:creator|author)(?:\s[^>]*)?>([\s\S]*?)<\/(?:dc:creator|author)>/i.exec(block);
    if (creator) {
      const n = decodeXmlEntities(creator[1]).replace(/^[^(<]*<([^>]+)>$/, '$1').trim().slice(0, 60);
      if (n) names.push(n);
    }
  }
  if (!names.length) return '';
  return names.length > 3 ? `${names.slice(0, 3).join('、')} 等` : names.join('、');
}

function insertRealNewsItem(db, item, defaultFetchSource = 'crawler') {
  const title = String(item?.title || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const url = normalizeExternalUrl(item?.url);
  if (!title) return { ok: false, reason: '缺少标题' };
  if (!url) return { ok: false, reason: '缺少有效的原文跳转链接（须以 http:// 或 https:// 开头）' };

  const exists = db.prepare('SELECT id FROM news WHERE url = ? OR title = ? LIMIT 1').get(url, title);
  if (exists) return { ok: true, skipped: true, id: exists.id };

  const now = nowIso();
  const id = uid('NEWS');
  const source = String(item?.source || hostLabel(url) || '外部来源').trim().slice(0, 40);
  const authors = String(item?.authors || item?.author || '').trim().slice(0, 80);
  const venue = String(item?.venue || hostLabel(url) || '').trim().slice(0, 80);
  const summary = String(item?.summary || item?.description || '').trim().slice(0, 2000);
  const category = String(item?.category || '行业热点').trim().slice(0, 24) || '行业热点';
  const rawTags = Array.isArray(item?.tags) ? item.tags : String(item?.tags || '').split(/[,，、]+/);
  const tags = [...new Set(rawTags.map((s) => String(s || '').trim().slice(0, 24)).filter(Boolean))].slice(0, 5);
  const fetchSource = ['rss', 'crawler', 'manual', 'llm'].includes(item?.fetchSource) ? item.fetchSource : defaultFetchSource;
  const pinned = item?.pinned ? 1 : 0;
  const publishedAt =
    item?.publishedAt && Number.isFinite(Date.parse(item.publishedAt))
      ? new Date(item.publishedAt).toISOString()
      : now;

  db.prepare(
    'INSERT INTO news (id, title, source, url, summary, fetch_source, category, tags, authors, venue, pinned, show_on_home, published_at, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
  ).run(id, title, source, url, summary, fetchSource, category, JSON.stringify(tags), authors, venue, pinned, publishedAt, now);

  return { ok: true, skipped: false, id };
}

export async function refreshRssNewsIfConfigured({ feeds: overrideFeeds = null } = {}) {
  const feeds = collectConfiguredFeeds(overrideFeeds);
  const syncedAt = nowIso();
  if (!feeds.length) return { added: 0, checked: 0, feedCount: 0, errors: [], syncedAt };
  const db = getDb();
  let added = 0;
  let checked = 0;
  const errors = [];

  for (const feed of feeds) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 12000);
      const r = await fetch(feed.url, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; EmbodiedAILabReader/1.0)',
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
        },
      });
      clearTimeout(t);
      if (!r.ok) {
        errors.push(`${feed.name}: HTTP ${r.status}`);
        continue;
      }
      const xml = await r.text();
      const itemRegex = /<(?:item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/(?:item|entry)>/gi;
      let match;
      let perFeed = 0;
      while ((match = itemRegex.exec(xml)) && perFeed < 12) {
        const block = match[1];
        const pick = (tag) => {
          const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
          return m ? decodeXmlEntities(m[1]) : '';
        };
        const title = pick('title').slice(0, 160);
        const atomLink =
          /<link[^>]+rel=["']alternate["'][^>]+href=["']([^"']+)["']/i.exec(block)?.[1] ||
          /<link[^>]+href=["']([^"']+)["']/i.exec(block)?.[1] ||
          '';
        const rawLink = pick('link') || decodeXmlEntities(atomLink) || pick('id');
        const link = normalizeExternalUrl(rawLink);
        // 严格只收录带真实原文跳转链接的帖子/新闻
        if (!title || !link) continue;

        const summary = (pick('description') || pick('summary') || pick('content:encoded') || pick('content')).slice(0, 800);
        const pubRaw = pick('pubDate') || pick('published') || pick('updated') || pick('dc:date');
        const publishedAt = pubRaw && Number.isFinite(Date.parse(pubRaw)) ? new Date(pubRaw).toISOString() : syncedAt;
        const authors = extractFeedAuthors(block);
        const tagList = [];
        for (const cm of block.matchAll(/<category(?:[^>]*term=["']([^"']+)["'][^>]*)?\/?>(?:([\s\S]*?)<\/category>)?/gi)) {
          const val = decodeXmlEntities(cm[1] || cm[2] || '').slice(0, 24);
          if (val && !tagList.includes(val) && tagList.length < 4) tagList.push(val);
        }
        checked++;
        const inserted = insertRealNewsItem(
          db,
          {
            title,
            url: link,
            source: feed.name,
            authors,
            venue: hostLabel(link),
            summary,
            category: feed.category || '行业热点',
            tags: tagList,
            publishedAt,
            fetchSource: 'rss',
          },
          'rss',
        );
        if (inserted.ok && !inserted.skipped) added++;
        perFeed++;
      }
    } catch (err) {
      errors.push(`${feed.name}: ${err?.name === 'AbortError' ? '连接超时' : err?.message || '抓取失败'}`);
    }
  }
  setKv('news_last_sync', { syncedAt, added, checked, feedCount: feeds.length, errors: errors.slice(0, 5) });
  return { added, checked, feedCount: feeds.length, errors, syncedAt };
}

export async function handleMiscRoutes(req, res, url, path) {
  const db = getDb();

  // ── NOTIFICATIONS ─────────────────────────────────────────────────────
  if (path === '/notifications/summary' && req.method === 'GET') {
    const user = requireUser(req);
    return ok(res, buildNotificationSummary(user));
  }

  if (path === '/notifications/todos' && req.method === 'GET') {
    const user = requireUser(req);
    return ok(res, { items: buildTodos(user) });
  }

  if (path === '/notifications' && req.method === 'GET') {
    const user = requireUser(req);
    const pageNum = Math.max(1, Number(url.searchParams.get('page') || 1));
    const pageSize = Math.min(50, Math.max(1, Number(url.searchParams.get('pageSize') || 20)));
    const readParam = url.searchParams.get('read');
    const typeParam = url.searchParams.get('type') || '';

    const where = ['member_id = ?'];
    const params = [user.id];
    if (readParam === '0') where.push('read = 0');
    else if (readParam === '1') where.push('read = 1');
    if (typeParam) {
      where.push('(kind = ? OR kind LIKE ?)');
      params.push(typeParam, `${typeParam}_%`);
    }

    const total = db.prepare(`SELECT COUNT(*) AS c FROM notifications WHERE ${where.join(' AND ')}`).get(...params).c;
    const unread = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE member_id = ? AND read = 0 AND inactive = 0').get(user.id).c;
    const rows = db
      .prepare(`SELECT * FROM notifications WHERE ${where.join(' AND ')} ORDER BY created DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (pageNum - 1) * pageSize);

    const now = nowIso();
    return ok(res, {
      items: rows.map((n) => ({
        id: n.id,
        kind: n.kind,
        title: n.title,
        body: n.body,
        created: n.created,
        read: Boolean(n.read),
        seen: Boolean(n.seen),
        inactive: Boolean(n.inactive),
        refType: n.ref_type || '',
        refId: n.ref_id || '',
        link: n.link || '',
      })),
      total,
      unread,
      page: pageNum,
      pageSize,
      readThrough: now,
      readCursor: rows[0]?.id || '',
    });
  }

  if (path === '/notifications/read-all' && req.method === 'POST') {
    const user = requireUser(req);
    const body = await readJsonBody(req);
    const through = String(body.through || nowIso());
    db.prepare('UPDATE notifications SET read = 1, seen = 1 WHERE member_id = ? AND created <= ?').run(user.id, through);
    db.prepare(
      'INSERT INTO notification_prefs (member_id, quiet, read_through, forum_read_ids, updated) VALUES (?, 0, ?, "[]", ?) ON CONFLICT(member_id) DO UPDATE SET read_through=excluded.read_through, updated=excluded.updated',
    ).run(user.id, through, nowIso());
    invalidateBadges([user.id]);
    return ok(res, { ok: true });
  }

  if (path === '/notifications/preferences' && req.method === 'POST') {
    const user = requireUser(req);
    const body = await readJsonBody(req);
    const quiet = body.quiet ? 1 : 0;
    db.prepare(
      'INSERT INTO notification_prefs (member_id, quiet, read_through, forum_read_ids, updated) VALUES (?, ?, "", "[]", ?) ON CONFLICT(member_id) DO UPDATE SET quiet=excluded.quiet, updated=excluded.updated',
    ).run(user.id, quiet, nowIso());
    return ok(res, { quiet: Boolean(quiet) });
  }

  if (path === '/notifications/read-target' && req.method === 'POST') {
    const user = requireUser(req);
    const body = await readJsonBody(req);
    const type = String(body.type || '');
    const id = String(body.id || '');
    const commentId = String(body.commentId || '');
    const through = String(body.through || nowIso());
    if (commentId) {
      db.prepare('UPDATE notifications SET read = 1, seen = 1 WHERE member_id = ? AND ref_type = ? AND ref_id = ? AND comment_id = ? AND created <= ?').run(
        user.id, type, id, commentId, through,
      );
    } else {
      db.prepare('UPDATE notifications SET read = 1, seen = 1 WHERE member_id = ? AND ref_type = ? AND ref_id = ? AND created <= ?').run(
        user.id, type, id, through,
      );
    }
    invalidateBadges([user.id]);
    return ok(res, { ok: true });
  }

  const notifMatch = /^\/notifications\/([^/]+)\/(read|target)$/.exec(path);
  if (notifMatch) {
    const user = requireUser(req);
    const nid = decodeURIComponent(notifMatch[1]);
    const act = notifMatch[2];
    const row = db.prepare('SELECT * FROM notifications WHERE id = ? AND member_id = ?').get(nid, user.id);
    if (!row) throw new HttpError(404, '通知不存在');

    if (act === 'read' && req.method === 'POST') {
      db.prepare('UPDATE notifications SET read = 1, seen = 1 WHERE id = ?').run(nid);
      invalidateBadges([user.id]);
      return ok(res, { ok: true });
    }

    if (act === 'target' && req.method === 'GET') {
      db.prepare('UPDATE notifications SET read = 1, seen = 1 WHERE id = ?').run(nid);
      const target = {
        type: row.ref_type || '',
        refType: row.ref_type || '',
        id: row.ref_id || '',
        refId: row.ref_id || '',
        commentId: row.comment_id || '',
        view: row.link || '',
        link: row.link || '',
        title: row.title,
        body: row.body,
      };
      if (row.ref_type === 'announcement' && row.ref_id) {
        const a = db.prepare('SELECT * FROM announcements WHERE id = ?').get(row.ref_id);
        if (a) target.announcement = { id: a.id, title: a.title, content: a.content, author: a.author_name, created: a.created, read: true };
      } else if (row.ref_type === 'update' && row.ref_id) {
        const u = db.prepare('SELECT * FROM platform_updates WHERE id = ?').get(row.ref_id);
        if (u) target.item = { id: u.id, title: u.title, body: u.body, kind: u.kind, target: u.target, publishedAt: u.published_at || u.created };
      } else if (row.ref_type === 'level_submission' && row.ref_id) {
        const s = db.prepare('SELECT * FROM level_submissions WHERE id = ?').get(row.ref_id);
        if (s) {
          target.levelId = s.level_id;
          target.memberId = s.member_id;
          target.canReview = user.can('action:level.review') && s.member_id !== user.id;
          target.review = target.canReview && s.status === 'pending';
        }
      } else if (row.ref_type === 'level' && row.ref_id) {
        target.levelId = row.ref_id;
      } else if (row.ref_type === 'assessment' && row.ref_id) {
        const a = db.prepare('SELECT * FROM assessments WHERE id = ?').get(row.ref_id);
        if (a) target.assessment = { id: a.id, memberId: a.member_id, status: a.status, deadline: a.deadline, extendMinutes: a.extend_minutes, grade: a.grade, opinion: a.opinion };
      }
      return ok(res, target);
    }
  }

  // ── POINTS ────────────────────────────────────────────────────────────
  if (path === '/points/leaderboard' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'page:leaderboard', '没有查看积分排行权限');
    const period = url.searchParams.get('period') || 'all';
    const members = db.prepare('SELECT id, name, grp, points FROM members WHERE active = 1 AND removed = 0').all();
    let ranking;
    if (period === 'all') {
      ranking = members
        .map((m) => ({ memberId: m.id, name: m.name, group: m.grp || '', points: Number(m.points || 0) }))
        .sort((a, b) => b.points - a.points);
    } else {
      const days = period === 'week' ? 7 : 30;
      const since = new Date(Date.now() - days * 86400000).toISOString();
      const sums = new Map();
      const evs = db.prepare('SELECT member_id, SUM(points) AS total FROM point_events WHERE created >= ? GROUP BY member_id').all(since);
      for (const e of evs) sums.set(e.member_id, Number(e.total || 0));
      ranking = members
        .map((m) => ({ memberId: m.id, name: m.name, group: m.grp || '', points: sums.get(m.id) || 0 }))
        .sort((a, b) => b.points - a.points);
    }
    return ok(res, {
      period,
      ranking: ranking.map((r, i) => ({ rank: i + 1, ...r })),
    });
  }

  const trendMatch = /^\/points\/trend\/([^/]+)$/.exec(path);
  if (trendMatch && req.method === 'GET') {
    const user = requireUser(req);
    const mid = decodeURIComponent(trendMatch[1]);
    if (mid !== user.id && !user.can('page:member.detail') && !user.can('page:members')) {
      throw new HttpError(403, '没有查看该成员积分趋势的权限');
    }
    const m = db.prepare('SELECT points FROM members WHERE id = ?').get(mid);
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const events = db.prepare('SELECT points, created FROM point_events WHERE member_id = ? AND created >= ? ORDER BY created ASC').all(mid, since);
    const byDay = new Map();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      byDay.set(d, 0);
    }
    for (const e of events) {
      const d = String(e.created).slice(0, 10);
      if (byDay.has(d)) byDay.set(d, byDay.get(d) + Number(e.points || 0));
    }
    return ok(res, {
      total: Number(m?.points || 0),
      days: [...byDay.entries()].map(([day, points]) => ({ day, points })),
    });
  }

  if (path === '/points/rules' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'action:points.rules', '没有查看积分规则权限');
    return ok(res, getKv('point_rules', DEFAULT_POINT_RULES));
  }

  if (path === '/points/rules/save' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:points.rules', '没有维护积分规则权限');
    const body = await readJsonBody(req);
    const rules = (Array.isArray(body.rules) ? body.rules : []).map((r) => ({
      key: String(r.key || '').trim(),
      label: String(r.label || r.key || '').trim(),
      points: Math.max(-100, Math.min(1000, Math.round(Number(r.points || 0)))),
      enabled: Boolean(r.enabled),
    }));
    setKv('point_rules', rules);
    recordAudit(user.name, '更新积分规则配置', user.id);
    return ok(res, { rules });
  }

  if (path === '/points/manual' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:points.manual', '没有手动调分权限');
    const body = await readJsonBody(req);
    const memberId = String(body.memberId || '').trim();
    const pts = Math.round(Number(body.points));
    const reason = String(body.reason || '').trim().slice(0, 100);
    if (!memberId) throw new HttpError(400, '请选择成员');
    if (!Number.isInteger(pts) || pts === 0 || pts < -100 || pts > 100) {
      throw new HttpError(400, '积分变动须为 -100 至 100 之间的非零整数');
    }
    if (!reason) throw new HttpError(400, '请填写积分变动原因');
    const target = db.prepare('SELECT id, name FROM members WHERE id = ?').get(memberId);
    if (!target) throw new HttpError(404, '成员不存在');

    const total = awardPoints({ memberId, points: pts, reason, ruleKey: 'manual', actorId: user.id });
    createNotification({
      memberId,
      kind: 'points_changed',
      title: `积分变动：${pts > 0 ? '+' : ''}${pts} 分`,
      body: reason,
      refType: 'member',
      refId: memberId,
      link: 'leaderboard',
    });
    invalidateBadges([memberId]);
    recordAudit(user.name, `手动调整 ${target.name} 积分 ${pts > 0 ? '+' : ''}${pts}（${reason}）`, user.id);
    return ok(res, { total });
  }

  // ── AI AGENT & PROVIDER (DeepSeek 配置仅系统管理员 superadmin 可访问) ────
  if (path === '/agent/provider') {
    const user = requireUser(req);
    if (!user.isSuperadmin) {
      throw new HttpError(403, '仅系统管理员可查看和修改 DeepSeek 大模型配置');
    }
    if (req.method === 'GET') return ok(res, getProviderPublic());
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await handleProviderAction(body);
      const actLabel = body.action === 'test' ? '测试 DeepSeek 连接' : body.action === 'restore' ? '恢复服务器 DeepSeek 配置' : '更新 DeepSeek 模型配置';
      recordAudit(user.name, actLabel, user.id, true);
      return ok(res, result);
    }
  }

  if (path === '/agent/conversations' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'action:agent.history', '没有查看对话记录权限');
    const rows = db
      .prepare('SELECT id, title, created, updated FROM agent_conversations WHERE member_id = ? ORDER BY updated DESC LIMIT 50')
      .all(user.id);
    return ok(res, rows);
  }

  const convMatch = /^\/agent\/conversations\/([^/]+)$/.exec(path);
  if (convMatch && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'action:agent.history', '没有查看对话记录权限');
    const cid = decodeURIComponent(convMatch[1]);
    const row = db.prepare('SELECT * FROM agent_conversations WHERE id = ? AND member_id = ?').get(cid, user.id);
    if (!row) throw new HttpError(404, '对话不存在');
    return ok(res, {
      id: row.id,
      title: row.title,
      messages: parseJsonSafe(row.messages, []),
      pendingOp: parseJsonSafe(row.pending_op, null),
    });
  }

  if (path === '/agent/chat' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:agent.chat', '没有智能体对话权限');
    enforceLlmQuota(user);
    const body = await readJsonBody(req);
    const message = String(body.message || '').trim().slice(0, 4000);
    if (!message) throw new HttpError(400, '请输入消息内容');
    const now = nowIso();
    let row = body.conversationId
      ? db.prepare('SELECT * FROM agent_conversations WHERE id = ? AND member_id = ?').get(String(body.conversationId), user.id)
      : null;
    const messages = row ? parseJsonSafe(row.messages, []) : [];
    const convId = row?.id || uid('CONV');
    const turn = await runAgentTurn(user, { id: convId, messages }, message);
    messages.push({ role: 'user', content: message });
    messages.push({ role: 'assistant', content: turn.reply });

    if (row) {
      db.prepare('UPDATE agent_conversations SET messages = ?, pending_op = ?, updated = ? WHERE id = ?').run(
        JSON.stringify(messages),
        turn.pendingOp ? JSON.stringify(turn.pendingOp) : null,
        now,
        convId,
      );
    } else {
      db.prepare(
        'INSERT INTO agent_conversations (id, member_id, title, messages, pending_op, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(convId, user.id, message.slice(0, 30), JSON.stringify(messages), turn.pendingOp ? JSON.stringify(turn.pendingOp) : null, now, now);
    }
    return ok(res, { conversationId: convId, reply: turn.reply, messages, pendingOp: turn.pendingOp });
  }

  if ((path === '/agent/confirm' || path === '/agent/cancel') && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:agent.operate', '没有智能体操作权限');
    const body = await readJsonBody(req);
    const row = db.prepare('SELECT * FROM agent_conversations WHERE id = ? AND member_id = ?').get(String(body.conversationId || ''), user.id);
    if (!row) throw new HttpError(404, '对话不存在');
    const messages = parseJsonSafe(row.messages, []);
    const pendingOp = parseJsonSafe(row.pending_op, null);
    let reply = '已取消待执行操作。';
    if (path === '/agent/confirm') {
      if (!pendingOp) throw new HttpError(400, '当前没有待确认操作');
      if (pendingOp.name === 'create_task') {
        const now = nowIso();
        const tid = uid('TASK');
        const due = new Date(Date.now() + 7 * 86400000).toISOString();
        const title = String(pendingOp.title || pendingOp.summary || '助手创建的任务').slice(0, 60);
        db.prepare(
          "INSERT INTO tasks (id, title, description, status, priority, assignee_id, creator_id, due, created, updated) VALUES (?, ?, '', 'todo', 'normal', ?, ?, ?, ?, ?)",
        ).run(tid, title, user.id, user.id, due, now, now);
        recordAudit(user.name, `通过智能体助手创建任务「${title}」`, user.id);
        reply = `已确认执行：任务「${title}」（${tid}）已创建。`;
        invalidateBadges([user.id]);
      } else {
        reply = '操作已确认完成。';
      }
    }
    messages.push({ role: 'assistant', content: reply });
    db.prepare('UPDATE agent_conversations SET messages = ?, pending_op = NULL, updated = ? WHERE id = ?').run(
      JSON.stringify(messages),
      nowIso(),
      row.id,
    );
    return ok(res, { message: reply, messages });
  }

  if (path === '/agent/memory' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'action:agent.chat', '没有智能体权限');
    return ok(res, db.prepare('SELECT key, value, updated FROM agent_memory WHERE member_id = ? ORDER BY updated DESC').all(user.id));
  }

  if (path === '/agent/memory/set' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:agent.chat', '没有智能体权限');
    const body = await readJsonBody(req);
    const key = String(body.key || '').trim().slice(0, 60);
    const value = String(body.value || '').trim().slice(0, 500);
    if (!key || !value) throw new HttpError(400, '请填写记忆键与内容');
    db.prepare(
      'INSERT INTO agent_memory (member_id, key, value, updated) VALUES (?, ?, ?, ?) ON CONFLICT(member_id, key) DO UPDATE SET value=excluded.value, updated=excluded.updated',
    ).run(user.id, key, value, nowIso());
    return ok(res, { ok: true });
  }

  if (path === '/agent/memory/delete' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:agent.chat', '没有智能体权限');
    const body = await readJsonBody(req);
    db.prepare('DELETE FROM agent_memory WHERE member_id = ? AND key = ?').run(user.id, String(body.key || ''));
    return ok(res, { ok: true });
  }

  // ── EMAIL ─────────────────────────────────────────────────────────────
  if (path === '/email/status' && req.method === 'GET') {
    requireUser(req);
    const cfg = getEmailConfigPublic();
    return ok(res, {
      enabled: cfg.enabled,
      rules: getEmailRules().map((r) => ({ key: r.key, label: r.label, enabled: r.enabled, hoursBefore: r.hoursBefore })),
    });
  }

  if (path === '/email/config' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'action:email.manage', '没有管理邮件配置权限');
    return ok(res, getEmailConfigPublic());
  }

  if (path === '/email/config/save' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:email.manage', '没有管理邮件配置权限');
    const result = await saveAndMaybeTestEmailConfig(await readJsonBody(req), user.email);
    recordAudit(user.name, '更新 SMTP 邮件服务配置', user.id, true);
    return ok(res, result);
  }

  if (path === '/email/rules' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'action:email.manage', '没有管理邮件规则权限');
    return ok(res, getEmailRules());
  }

  if (path === '/email/rules/save' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:email.manage', '没有管理邮件规则权限');
    const body = await readJsonBody(req);
    const rules = saveEmailRules(body.rules);
    recordAudit(user.name, '更新邮件提醒规则', user.id);
    return ok(res, rules);
  }

  if (path === '/email/logs' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'action:email.manage', '没有查看邮件日志权限');
    return ok(res, getEmailLogs(100));
  }

  // ── NEWS (行业前沿与学术热点中心 · 面向实验室全体成员) ─────────────────────
  if (path === '/news' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'page:news', '没有查看行业前沿与动态权限');
    const rows = db.prepare('SELECT * FROM news ORDER BY pinned DESC, published_at DESC, created DESC LIMIT 120').all();
    return ok(
      res,
      rows.map((n) => ({
        id: n.id,
        title: n.title,
        source: n.source,
        url: n.url,
        summary: n.summary,
        category: n.category || '行业热点',
        tags: parseJsonSafe(n.tags, []),
        authors: n.authors || '',
        venue: n.venue || '',
        pinned: Boolean(n.pinned),
        publishedAt: n.published_at,
        fetchSource: n.fetch_source,
      })),
    );
  }

  if (path === '/news/meta' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'page:news', '没有查看行业前沿与动态权限');
    const pubLlm = getProviderPublic();
    return ok(res, {
      config: getIndustryNewsConfig(),
      lastSync: getKv('news_last_sync', null),
      llmStatus: user.isSuperadmin
        ? { ...pubLlm, canConfigure: true }
        : { keySet: pubLlm.keySet, canConfigure: false },
      envFeedCount: NEWS_RSS_URLS.length,
      categories: ['行业热点', '学术前沿', '开源与技术', '竞赛与赛事', 'AI 快报'],
    });
  }

  if (path === '/news/config' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:news.manage', '没有管理行业热点源权限');
    const body = await readJsonBody(req);
    const cur = getIndustryNewsConfig();
    const feeds = Array.isArray(body.feeds)
      ? body.feeds
          .slice(0, 40)
          .map((f, idx) => {
            const feedUrl = String(f.url || '').trim();
            if (feedUrl && !/^https?:\/\//i.test(feedUrl)) {
              throw new HttpError(400, `订阅源链接须以 http:// 或 https:// 开头：${feedUrl}`);
            }
            return {
              id: String(f.id || uid(`feed${idx}`)),
              name: String(f.name || '').trim().slice(0, 40) || '自定义行业源',
              url: feedUrl.slice(0, 300),
              category: String(f.category || '行业热点').trim().slice(0, 24) || '行业热点',
              enabled: Boolean(f.enabled && feedUrl),
            };
          })
          .filter((f) => f.url)
      : cur.feeds;
    const next = {
      autoPlay: body.autoPlay !== false,
      intervalSec: Math.max(3, Math.min(30, Math.round(Number(body.intervalSec || cur.intervalSec || 6)))),
      feeds,
    };
    setKv('industry_news_config', next);
    recordAudit(user.name, `更新行业前沿订阅源与播报配置（已启用 ${feeds.filter((f) => f.enabled).length} 个源）`, user.id);
    return ok(res, { config: next });
  }

  if (path === '/news/create' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:news.manage', '没有发布动态权限');
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    if (!title || title.length > 160) throw new HttpError(400, '标题须为 1–160 字');
    const link = normalizeExternalUrl(body.url);
    if (!link) throw new HttpError(400, '请填写有效的原文跳转链接（必须以 http:// 或 https:// 开头）');
    const inserted = insertRealNewsItem(
      db,
      {
        title,
        url: link,
        source: body.source || hostLabel(link),
        authors: body.authors,
        venue: body.venue || hostLabel(link),
        summary: body.summary,
        category: body.category || '行业热点',
        tags: body.tags,
        pinned: Boolean(body.pinned),
        publishedAt: body.publishedAt,
        fetchSource: 'manual',
      },
      'manual',
    );
    if (!inserted.ok) throw new HttpError(400, inserted.reason || '保存失败');
    if (inserted.skipped) throw new HttpError(409, '该链接或标题的新闻已存在，无需重复录入');
    recordAudit(user.name, `录入外部行业资讯「${title}」`, user.id);
    return ok(res, { id: inserted.id });
  }

  if (path === '/llm/status' && req.method === 'GET') {
    const user = requireUser(req);
    if (!user.isSuperadmin) {
      throw new HttpError(403, '仅系统管理员可查看 DeepSeek 配置详情');
    }
    return ok(res, getProviderPublic());
  }

  if (path === '/news/sync' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:news.manage', '没有同步行业热点源权限');
    const body = await readJsonBody(req).catch(() => ({}));
    if (body.enableDefaults) {
      const cfg = getIndustryNewsConfig();
      cfg.feeds = (cfg.feeds || []).map((f) => ({ ...f, enabled: true }));
      setKv('industry_news_config', cfg);
    }
    const result = await refreshRssNewsIfConfigured();
    recordAudit(user.name, `同步行业前沿热点源（新增 ${result.added} 条）`, user.id);
    return ok(res, result);
  }

  if (path === '/news/ai-brief' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:news.manage', '没有生成 AI 行业快报权限');
    const body = await readJsonBody(req).catch(() => ({}));
    const recent = db
      .prepare('SELECT title, source, url, summary FROM news ORDER BY pinned DESC, published_at DESC LIMIT 12')
      .all();
    const brief = await generateIndustryBriefingWithLlm(recent);
    let publishedId = '';
    if (body.publish) {
      const id = uid('NEWS');
      const now = nowIso();
      const title = String(body.title || brief.title || '行业速读快报').trim().slice(0, 120);
      const summary = String(body.summary || brief.summary || '').trim().slice(0, 2000);
      const firstUrl = recent.find((r) => normalizeExternalUrl(r.url))?.url || '';
      db.prepare(
        "INSERT INTO news (id, title, source, url, summary, fetch_source, category, tags, authors, venue, pinned, show_on_home, published_at, created) VALUES (?, ?, ?, ?, ?, 'llm', 'AI 快报', ?, ?, 'AI 聚合快报', 1, 1, ?, ?)",
      ).run(
        id,
        title,
        brief.mode === 'llm' ? `DeepSeek (${brief.model})` : 'AI 聚合快报',
        firstUrl,
        summary,
        JSON.stringify(brief.tags || ['AI 快报', '行业速读']),
        brief.mode === 'llm' ? `DeepSeek · ${brief.model}` : '自动聚合摘要',
        now,
        now,
      );
      publishedId = id;
      recordAudit(user.name, `发布 AI 行业速读快报「${title}」`, user.id);
    }
    return ok(res, { ...brief, publishedId });
  }

  if (path === '/news/ai-summarize' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'page:news', '没有使用资讯速读权限');
    enforceLlmQuota(user);
    const body = await readJsonBody(req);
    let item = { title: body.title, source: body.source, summary: body.summary };
    if (body.id) {
      const row = db.prepare('SELECT * FROM news WHERE id = ?').get(String(body.id));
      if (!row) throw new HttpError(404, '资讯条目不存在');
      item = { title: row.title, source: row.source, summary: row.summary };
    }
    const result = await summarizeInsightWithLlm(item);
    if (body.id && body.save && user.can('action:news.manage') && result.mode === 'llm') {
      db.prepare('UPDATE news SET summary = ? WHERE id = ?').run(result.summary, String(body.id));
      recordAudit(user.name, `使用 DeepSeek 提炼资讯摘要（${body.id}）`, user.id);
    }
    return ok(res, result);
  }

  const newsPin = /^\/news\/([^/]+)\/pin$/.exec(path);
  if (newsPin && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:news.manage', '没有置顶动态权限');
    const id = decodeURIComponent(newsPin[1]);
    const row = db.prepare('SELECT id, pinned, title FROM news WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, '资讯不存在');
    const nextPinned = row.pinned ? 0 : 1;
    db.prepare('UPDATE news SET pinned = ? WHERE id = ?').run(nextPinned, id);
    recordAudit(user.name, `${nextPinned ? '置顶' : '取消置顶'}行业资讯「${row.title}」`, user.id);
    return ok(res, { id, pinned: Boolean(nextPinned) });
  }

  const newsDel = /^\/news\/([^/]+)\/delete$/.exec(path);
  if (newsDel && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:news.manage', '没有删除动态权限');
    const id = decodeURIComponent(newsDel[1]);
    db.prepare('DELETE FROM news WHERE id = ?').run(id);
    recordAudit(user.name, `删除行业资讯（${id}）`, user.id);
    return ok(res, { ok: true });
  }

  // ── GLOBAL SEARCH ─────────────────────────────────────────────────────
  if (path === '/search' && req.method === 'GET') {
    const user = requireUser(req);
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 100);
    const type = String(url.searchParams.get('type') || 'all');
    const pageNum = Math.max(1, Number(url.searchParams.get('page') || 1));
    const pageSize = 10;
    const offset = (pageNum - 1) * pageSize;
    const like = `%${q}%`;

    const groups = {
      forum: { items: [], hasMore: false },
      announcement: { items: [], hasMore: false },
      notification: { items: [], hasMore: false },
      news: { items: [], hasMore: false },
    };

    if (q) {
      if ((type === 'all' || type === 'forum') && user.can('page:forum')) {
        const rows = db
          .prepare(
            `SELECT p.id, p.title, p.excerpt, p.category, p.created, m.name AS author_name
             FROM forum_posts p LEFT JOIN members m ON m.id = p.author_id
             WHERE p.state = 'published' ${user.role === 'assess' ? 'AND p.visible_to_assess = 1' : ''}
               AND (p.title LIKE ? OR p.body LIKE ? OR p.tags LIKE ?)
             ORDER BY p.created DESC LIMIT ? OFFSET ?`,
          )
          .all(like, like, like, pageSize + 1, offset);
        groups.forum.hasMore = rows.length > pageSize;
        groups.forum.items = rows.slice(0, pageSize).map((r) => ({
          id: r.id,
          title: r.title || r.excerpt.slice(0, 40),
          meta: `${r.category} · ${r.author_name || '成员'}`,
          excerpt: r.excerpt.slice(0, 120),
        }));
      }

      if (type === 'all' || type === 'announcement') {
        const gRows = db.prepare('SELECT id, members FROM groups').all();
        const userGroups = new Set(gRows.filter((g) => parseJsonSafe(g.members, []).includes(user.id)).map((g) => g.id));
        const allAnns = db
          .prepare('SELECT * FROM announcements WHERE active = 1 AND (title LIKE ? OR content LIKE ?) ORDER BY created DESC')
          .all(like, like)
          .filter((a) => isAnnouncementVisibleTo(a, user, userGroups));
        groups.announcement.hasMore = allAnns.length > offset + pageSize;
        groups.announcement.items = allAnns.slice(offset, offset + pageSize).map((a) => ({
          id: a.id,
          title: a.title,
          meta: `${a.author_name} · ${a.created.slice(0, 10)}`,
          excerpt: a.content.slice(0, 120),
        }));
      }

      if ((type === 'all' || type === 'notification') && user.can('page:notifications')) {
        const rows = db
          .prepare('SELECT * FROM notifications WHERE member_id = ? AND (title LIKE ? OR body LIKE ?) ORDER BY created DESC LIMIT ? OFFSET ?')
          .all(user.id, like, like, pageSize + 1, offset);
        groups.notification.hasMore = rows.length > pageSize;
        groups.notification.items = rows.slice(0, pageSize).map((n) => ({
          id: n.id,
          title: n.title,
          meta: n.created.slice(0, 16).replace('T', ' '),
          excerpt: n.body.slice(0, 120),
        }));
      }

      if ((type === 'all' || type === 'news') && user.can('page:news')) {
        const rows = db
          .prepare('SELECT * FROM news WHERE title LIKE ? OR summary LIKE ? ORDER BY published_at DESC LIMIT ? OFFSET ?')
          .all(like, like, pageSize + 1, offset);
        groups.news.hasMore = rows.length > pageSize;
        groups.news.items = rows.slice(0, pageSize).map((n) => ({
          id: n.id,
          title: n.title,
          meta: `${n.source || '动态'} · ${n.published_at.slice(0, 10)}`,
          excerpt: n.summary.slice(0, 120),
        }));
      }
    }

    return ok(res, { groups });
  }

  const prevMatch = /^\/search\/preview\/(announcement|news)\/([^/]+)$/.exec(path);
  if (prevMatch && req.method === 'GET') {
    requireUser(req);
    const kind = prevMatch[1];
    const id = decodeURIComponent(prevMatch[2]);
    if (kind === 'announcement') {
      const a = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id);
      if (!a) throw new HttpError(404, '公告不存在');
      return ok(res, { title: a.title, body: a.content });
    }
    const n = db.prepare('SELECT * FROM news WHERE id = ?').get(id);
    if (!n) throw new HttpError(404, '动态不存在');
    return ok(res, { title: n.title, body: n.summary, url: n.url });
  }

  // ── LOGIN LOGS & API TOKENS ───────────────────────────────────────────
  if (path === '/login-logs' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'page:loginlogs', '没有查看登录日志权限');
    const rows = db.prepare('SELECT id, name, success, ip, ua, at FROM login_logs ORDER BY at DESC LIMIT 200').all();
    return ok(
      res,
      rows.map((r) => ({ id: r.id, name: r.name, success: Boolean(r.success), ip: r.ip, ua: r.ua, at: r.at })),
    );
  }

  if (path === '/tokens' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'action:token.manage', '没有管理 API 令牌权限');
    const rows = db
      .prepare('SELECT id, name, scopes, active, expires_at FROM api_tokens WHERE member_id = ? ORDER BY created DESC')
      .all(user.id);
    return ok(
      res,
      rows.map((r) => ({ id: r.id, name: r.name, scopes: parseJsonSafe(r.scopes, []), active: Boolean(r.active), expiresAt: r.expires_at })),
    );
  }

  if (path === '/tokens/create' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:token.manage', '没有创建 API 令牌权限');
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim().slice(0, 60);
    if (!name) throw new HttpError(400, '请输入令牌名称');
    const allowedScopes = ['read:assets', 'read:loans', 'read:tasks', 'read:news', 'write:news'];
    const scopes = [...new Set((Array.isArray(body.scopes) ? body.scopes : []).filter((s) => allowedScopes.includes(s)))];
    if (!scopes.length) throw new HttpError(400, '请至少选择一个权限范围');

    const rawToken = `lab_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 90 * 86400000).toISOString();
    const id = uid('TOK');
    db.prepare(
      'INSERT INTO api_tokens (id, member_id, name, token_hash, scopes, active, expires_at, created) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
    ).run(id, user.id, name, tokenHash, JSON.stringify(scopes), expiresAt, nowIso());

    const origin = BASE_URL || `http://${req.headers.host || '127.0.0.1'}`;
    const aiInstruction = [
      '你是「具身智能实验室」管理平台的外部集成客户端。',
      '认证方式：请求头携带 Authorization: Bearer <令牌>',
      '',
      '可用接口：',
      ...scopes.map((s) =>
        s === 'write:news'
          ? `- POST ${origin}/api/openapi/news/ingest  （批量/单条推送抓取的真实行业新闻，必填 title 与 http(s) url）`
          : `- GET ${origin}/api/openapi/${s.replace('read:', '')}`,
      ),
    ].join('\n');
    recordAudit(user.name, `创建 API 令牌「${name}」（${scopes.join(', ')}）`, user.id, true);
    return ok(res, { id, token: rawToken, expiresAt, aiInstruction });
  }

  const tokRevoke = /^\/tokens\/([^/]+)\/revoke$/.exec(path);
  if (tokRevoke && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:token.manage', '没有撤销 API 令牌权限');
    const id = decodeURIComponent(tokRevoke[1]);
    db.prepare('UPDATE api_tokens SET active = 0 WHERE id = ? AND member_id = ?').run(id, user.id);
    recordAudit(user.name, `撤销 API 令牌（${id}）`, user.id, true);
    return ok(res, { ok: true });
  }

  // ── OPENAPI BEARER ENDPOINTS (READ + AUTOMATION NEWS INGEST) ──────────
  if (path === '/openapi/news/ingest' && req.method === 'POST') {
    let actorName = '自动化抓取任务';
    let actorId = null;
    if (req.headers.authorization) {
      const auth = authenticateBearer(req, 'write:news');
      actorName = `爬虫令牌(${auth.token?.name || 'API'})`;
      actorId = auth.user?.id || null;
    } else {
      const user = requireUser(req);
      requirePerm(user, 'action:news.manage', '没有推送外部资讯权限');
      actorName = user.name;
      actorId = user.id;
    }
    const body = await readJsonBody(req, 5 * 1024 * 1024);
    const items = Array.isArray(body?.items) ? body.items : Array.isArray(body) ? body : [body];
    if (!items.length) throw new HttpError(400, '请提供至少一条抓取的新闻数据');
    if (items.length > 100) throw new HttpError(400, '单次最多推送 100 条资讯');

    let inserted = 0;
    let skipped = 0;
    const rejected = [];
    const ids = [];
    items.forEach((raw, idx) => {
      const r = insertRealNewsItem(db, raw, 'crawler');
      if (!r.ok) {
        rejected.push({ index: idx, title: String(raw?.title || '').slice(0, 60), reason: r.reason });
      } else if (r.skipped) {
        skipped++;
      } else {
        inserted++;
        ids.push(r.id);
      }
    });
    if (inserted > 0) {
      setKv('news_last_sync', { syncedAt: nowIso(), added: inserted, checked: items.length, feedCount: 1, errors: [] });
      recordAudit(actorName, `自动抓取写入 ${inserted} 条外部行业资讯（去重跳过 ${skipped} 条）`, actorId);
    }
    return ok(res, { inserted, skipped, rejected, ids });
  }

  if (path === '/openapi/news' && req.method === 'GET') {
    try {
      authenticateBearer(req, 'read:news');
    } catch {
      authenticateBearer(req, 'write:news');
    }
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 50)));
    const rows = db
      .prepare('SELECT id, title, source, url, authors, venue, category, tags, fetch_source, published_at, created FROM news ORDER BY published_at DESC, created DESC LIMIT ?')
      .all(limit);
    return ok(
      res,
      rows.map((r) => ({
        id: r.id,
        title: r.title,
        source: r.source,
        url: r.url,
        authors: r.authors || '',
        venue: r.venue || '',
        category: r.category || '行业热点',
        tags: parseJsonSafe(r.tags, []),
        fetchSource: r.fetch_source,
        publishedAt: r.published_at,
      })),
    );
  }

  const openMatch = /^\/openapi\/(assets|loans|tasks)$/.exec(path);
  if (openMatch && req.method === 'GET') {
    const kind = openMatch[1];
    authenticateBearer(req, `read:${kind}`);
    if (kind === 'assets') {
      return ok(res, db.prepare('SELECT id, name, model, category, vendor, location, spec, status, created FROM assets').all());
    }
    if (kind === 'loans') {
      return ok(res, db.prepare('SELECT id, member_id, asset_ids, project, purpose, due, status, created FROM loans').all().map((l) => ({
        ...l,
        assetIds: parseJsonSafe(l.asset_ids, []),
      })));
    }
    return ok(res, db.prepare('SELECT id, title, status, priority, assignee_id, due, score, created FROM tasks').all());
  }

  // ── CSV EXPORT ────────────────────────────────────────────────────────
  const expMatch = /^\/export\/([a-z]+)$/.exec(path);
  if (expMatch && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:export.csv', '没有导出数据权限');
    const kind = expMatch[1];
    const body = await readJsonBody(req);
    const includePrivate = Boolean(body.includePrivate) && user.can('action:member.update');
    const idFilter = Array.isArray(body.ids) && body.ids.length ? new Set(body.ids.map(String)) : null;
    const filterRows = (rows) => (idFilter ? rows.filter((r) => idFilter.has(String(r.id))) : rows);

    let csv = '';
    if (kind === 'members') {
      const rows = filterRows(db.prepare('SELECT * FROM members ORDER BY joined ASC').all());
      const cols = [
        { label: 'ID', key: 'id' },
        { label: '姓名', key: 'name' },
        { label: '账号', key: 'username' },
        { label: '学号', key: 'number' },
        { label: '角色', key: 'role' },
        { label: '小组', key: 'grp' },
        { label: '方向', key: 'direction' },
        { label: '积分', key: 'points' },
        ...(includePrivate ? [{ label: '联系方式', key: 'contact' }, { label: '邮箱', key: 'email' }] : []),
      ];
      csv = buildCsv(rows, cols);
    } else if (kind === 'assets') {
      csv = buildCsv(filterRows(db.prepare('SELECT * FROM assets ORDER BY created ASC').all()), [
        { label: '编号', key: 'id' }, { label: '名称', key: 'name' }, { label: '型号', key: 'model' },
        { label: '分类', key: 'category' }, { label: '位置', key: 'location' }, { label: '状态', key: 'status' },
      ]);
    } else if (kind === 'loans') {
      csv = buildCsv(filterRows(db.prepare('SELECT * FROM loans ORDER BY created DESC').all()), [
        { label: 'ID', key: 'id' }, { label: '成员ID', key: 'member_id' }, { label: '模块', key: 'asset_ids' },
        { label: '项目', key: 'project' }, { label: '用途', key: 'purpose' }, { label: '状态', key: 'status' }, { label: '应归还', key: 'due' },
      ]);
    } else if (kind === 'tasks') {
      csv = buildCsv(filterRows(db.prepare('SELECT * FROM tasks ORDER BY created DESC').all()), [
        { label: 'ID', key: 'id' }, { label: '标题', key: 'title' }, { label: '状态', key: 'status' },
        { label: '优先级', key: 'priority' }, { label: '负责人ID', key: 'assignee_id' }, { label: '评分', key: 'score' }, { label: '截止时间', key: 'due' },
      ]);
    } else if (kind === 'checkins') {
      csv = buildCsv(filterRows(db.prepare('SELECT * FROM checkins ORDER BY created DESC').all()), [
        { label: 'ID', key: 'id' }, { label: '成员ID', key: 'member_id' }, { label: '在岗', key: 'on_duty' }, { label: '打卡时间', key: 'created' }, { label: '签退时间', key: 'signout_at' },
      ]);
    } else if (kind === 'points') {
      csv = buildCsv(filterRows(db.prepare('SELECT * FROM point_events ORDER BY created DESC').all()), [
        { label: 'ID', key: 'id' }, { label: '成员ID', key: 'member_id' }, { label: '积分', key: 'points' }, { label: '原因', key: 'reason' }, { label: '时间', key: 'created' },
      ]);
    } else if (kind === 'maintenance') {
      csv = buildCsv(filterRows(db.prepare('SELECT * FROM maintenance ORDER BY created DESC').all()), [
        { label: 'ID', key: 'id' }, { label: '模块ID', key: 'asset_id' }, { label: '描述', key: 'description' }, { label: '状态', key: 'status' }, { label: '登记时间', key: 'created' },
      ]);
    } else if (kind === 'loginlogs') {
      csv = buildCsv(filterRows(db.prepare('SELECT * FROM login_logs ORDER BY at DESC').all()), [
        { label: 'ID', key: 'id' }, { label: '姓名', key: 'name' }, { label: '账号', key: 'username' }, { label: '结果', key: 'success' }, { label: 'IP', key: 'ip' }, { label: '时间', key: 'at' },
      ]);
    } else if (kind === 'logs') {
      csv = buildCsv(filterRows(db.prepare('SELECT * FROM operation_logs ORDER BY at DESC').all()), [
        { label: 'ID', key: 'id' }, { label: '操作人', key: 'actor' }, { label: '内容', key: 'text' }, { label: '时间', key: 'at' },
      ]);
    } else if (kind === 'assessments') {
      csv = buildCsv(filterRows(db.prepare('SELECT * FROM assessments ORDER BY created DESC').all()), [
        { label: 'ID', key: 'id' }, { label: '成员ID', key: 'member_id' }, { label: '状态', key: 'status' }, { label: '档位', key: 'grade' }, { label: '评语', key: 'opinion' }, { label: '截止时间', key: 'deadline' },
      ]);
    } else {
      throw new HttpError(400, `不支持导出类型：${kind}`);
    }

    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${kind}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.end(csv);
    return true;
  }

  return false;
}
