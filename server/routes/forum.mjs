import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createNotification, parseJsonSafe, recordAudit, requirePerm, requireUser } from '../auth.mjs';
import { MEDIA_DIR } from '../config.mjs';
import { forumId, getDb, getKv, nowIso, setKv, uid } from '../db.mjs';
import { HttpError, ok, readBody, readJsonBody, sanitizeExt } from '../http.mjs';
import { generateNeedDigest, getProviderRuntime } from '../llm.mjs';
import { plainExcerpt, renderMarkdown } from '../markdown.mjs';
import { invalidateBadges } from '../push.mjs';

const CATEGORIES = ['技术交流', '问题求助', '作品展示', '竞赛交流', '资料分享', '实验室日常'];
const NEED_KINDS = [
  ['tech', '技术求助'],
  ['hardware', '器材需求'],
  ['feature', '平台建议'],
  ['activity', '活动提议'],
  ['other', '其他需求'],
];
const NEED_STATES = [
  ['open', '待解决'],
  ['in_progress', '跟进中'],
  ['resolved', '已解决'],
];

const IMG_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif'];
const VID_EXTS = ['.mp4', '.mov', '.webm'];
const FILE_EXTS = ['.pdf', '.zip', '.rar', '.7z', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.c', '.h', '.py', '.json'];

function getForumSettings() {
  return getKv('forum_settings', {
    uploadsEnabled: true,
    fileLimit: 100 * 1024 * 1024,
    storageQuota: 2048 * 1024 * 1024,
    dailyLimit: 512 * 1024 * 1024,
    notice: '',
  });
}

function isUserBanned(userId) {
  const row = getDb().prepare('SELECT * FROM forum_bans WHERE member_id = ?').get(userId);
  if (!row) return null;
  if (Date.parse(row.until) <= Date.now()) {
    getDb().prepare('DELETE FROM forum_bans WHERE member_id = ?').run(userId);
    return null;
  }
  return row;
}

function serializeMedia(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    size: Number(row.size || 0),
    kind: row.kind,
    state: row.state,
    received: Number(row.received || 0),
    url: row.url || '',
    poster: row.poster || (row.kind === 'image' && row.url ? `${row.url}?thumb=1` : ''),
    playback: row.kind === 'video' && row.state === 'ready' ? row.playback || row.url : '',
    duration: row.duration ?? undefined,
    error: row.error || undefined,
    canRetry: row.state === 'failed',
    attached: Boolean(row.attached),
  };
}

function loadMediaMap(ids) {
  if (!ids.length) return new Map();
  const db = getDb();
  const rows = db
    .prepare(`SELECT * FROM forum_uploads WHERE id IN (${ids.map(() => '?').join(',')})`)
    .all(...ids);
  return new Map(rows.map((r) => [r.id, serializeMedia(r)]));
}

function serializeComment(c, user, memberMap, likeCountMap, myLikeSet, replyCountMap, mediaMap) {
  const authorName = memberMap.get(c.author_id)?.name || '成员';
  const replyToName = c.reply_to_id ? memberMap.get(c.reply_to_id)?.name || '' : '';
  return {
    id: c.id,
    parentId: c.parent_id || null,
    author: { id: c.author_id, name: authorName },
    created: c.created,
    body: c.deleted ? '' : c.body,
    html: c.deleted ? '<p>该评论已删除</p>' : c.html,
    revision: Number(c.revision || 1),
    deleted: Boolean(c.deleted),
    mine: c.author_id === user.id,
    liked: myLikeSet.has(c.id),
    likes: likeCountMap.get(c.id) || 0,
    replyCount: replyCountMap.get(c.id) || 0,
    replyTo: c.reply_to_id ? { id: c.reply_to_id, name: replyToName } : null,
    media: parseJsonSafe(c.media_ids, []).map((id) => mediaMap.get(id)).filter(Boolean),
  };
}

function serializePost(p, user, ctx) {
  const db = getDb();
  const author = ctx.memberMap.get(p.author_id);
  const mediaIds = parseJsonSafe(p.media_ids, []);
  const media = mediaIds.map((id) => ctx.mediaMap.get(id)).filter(Boolean);
  const bm = ctx.bookmarkMap.get(p.id) || null;
  const isManage = user.can('action:forum.manage') || user.isSuperadmin;
  const canWrite = user.can('action:forum.write') && !ctx.banned;

  let original = null;
  if (p.original_id) {
    const orig = db.prepare('SELECT * FROM forum_posts WHERE id = ?').get(p.original_id);
    if (!orig || orig.state === 'hidden') {
      original = { id: p.original_id, unavailable: true, author: { name: '未知' }, title: '', excerpt: '原帖已不可见' };
    } else {
      original = {
        id: orig.id,
        author: { id: orig.author_id, name: ctx.memberMap.get(orig.author_id)?.name || '成员' },
        title: orig.title || '',
        excerpt: orig.excerpt || '',
      };
    }
  }

  let need = null;
  if (p.is_need) {
    const nd = parseJsonSafe(p.need_data, {});
    const kindKey = nd.kind || 'tech';
    const stateKey = nd.status || 'open';
    const concerns = db.prepare('SELECT COUNT(*) AS c FROM forum_need_concerns WHERE post_id = ?').get(p.id).c;
    const affected = Boolean(db.prepare('SELECT 1 FROM forum_need_concerns WHERE post_id = ? AND member_id = ?').get(p.id, user.id));
    let acceptedAnswer = null;
    if (nd.accepted) {
      const ac = db.prepare('SELECT * FROM forum_comments WHERE id = ? AND deleted = 0').get(nd.accepted);
      if (ac) {
        const acMedia = loadMediaMap(parseJsonSafe(ac.media_ids, []));
        acceptedAnswer = {
          author: { id: ac.author_id, name: ctx.memberMap.get(ac.author_id)?.name || '成员' },
          html: ac.html,
          media: parseJsonSafe(ac.media_ids, []).map((id) => acMedia.get(id)).filter(Boolean),
        };
      }
    }
    let duplicate = null;
    if (nd.duplicateId) {
      const dp = db.prepare('SELECT id, title FROM forum_posts WHERE id = ?').get(nd.duplicateId);
      if (dp) duplicate = { id: dp.id, title: dp.title || dp.id };
    }
    need = {
      kind: kindKey,
      kindLabel: NEED_KINDS.find((k) => k[0] === kindKey)?.[1] || kindKey,
      status: stateKey,
      statusLabel: NEED_STATES.find((s) => s[0] === stateKey)?.[1] || stateKey,
      expected: nd.expected || '',
      due: nd.due || '',
      includeInDigest: nd.includeInDigest !== false,
      activity: p.updated || p.created,
      assignee: nd.assigneeId ? { id: nd.assigneeId, name: ctx.memberMap.get(nd.assigneeId)?.name || '成员' } : null,
      concerns,
      affected,
      canAffect: canWrite,
      canResolve: p.author_id === user.id || isManage || nd.assigneeId === user.id,
      accepted: nd.accepted || null,
      acceptedAnswer,
      duplicate,
    };
  }

  let latestReply = null;
  if (p.category === '问题求助') {
    const lr = db.prepare('SELECT body, created FROM forum_comments WHERE post_id = ? AND deleted = 0 ORDER BY created DESC LIMIT 1').get(p.id);
    if (lr) latestReply = { excerpt: plainExcerpt(lr.body, 80), created: lr.created };
  }

  return {
    id: p.id,
    title: p.title || '',
    body: p.body,
    html: p.html,
    excerpt: p.excerpt,
    category: p.category,
    tags: parseJsonSafe(p.tags, []),
    author: { id: p.author_id, name: author?.name || '成员' },
    created: p.created,
    revision: Number(p.revision || 1),
    state: p.state,
    pinned: Boolean(p.pinned),
    featured: Boolean(p.featured),
    commentsClosed: Boolean(p.comments_closed),
    visibleToAssess: Boolean(p.visible_to_assess),
    mine: p.author_id === user.id,
    canManage: isManage,
    canComment: canWrite && !p.comments_closed && p.state === 'published',
    following: ctx.followingSet.has(p.author_id),
    liked: ctx.likedPostSet.has(p.id),
    likes: ctx.postLikeCounts.get(p.id) || 0,
    comments: ctx.postCommentCounts.get(p.id) || 0,
    reposts: ctx.repostCounts.get(p.id) || 0,
    bookmarked: Boolean(bm),
    bookmark: bm,
    isDigest: Boolean(p.is_digest),
    digestSources: p.digest_sources ? parseJsonSafe(p.digest_sources, null) : undefined,
    latestReply,
    original,
    media,
    need,
  };
}

function buildPostContext(posts, user) {
  const db = getDb();
  const memberRows = db.prepare('SELECT id, name FROM members').all();
  const memberMap = new Map(memberRows.map((m) => [m.id, m]));
  const mediaIds = [...new Set(posts.flatMap((p) => parseJsonSafe(p.media_ids, [])))];
  const mediaMap = loadMediaMap(mediaIds);
  const followingSet = new Set(db.prepare('SELECT followee_id FROM forum_follows WHERE follower_id = ?').all(user.id).map((r) => r.followee_id));
  const likedPostSet = new Set(
    db.prepare("SELECT target_id FROM forum_likes WHERE target_type = 'post' AND member_id = ?").all(user.id).map((r) => r.target_id),
  );
  const postLikeCounts = new Map(
    db.prepare("SELECT target_id, COUNT(*) AS c FROM forum_likes WHERE target_type = 'post' GROUP BY target_id").all().map((r) => [r.target_id, r.c]),
  );
  const postCommentCounts = new Map(
    db.prepare('SELECT post_id, COUNT(*) AS c FROM forum_comments WHERE deleted = 0 GROUP BY post_id').all().map((r) => [r.post_id, r.c]),
  );
  const repostCounts = new Map(
    db.prepare("SELECT original_id, COUNT(*) AS c FROM forum_posts WHERE original_id IS NOT NULL AND state = 'published' GROUP BY original_id").all().map((r) => [r.original_id, r.c]),
  );
  const folders = new Map(
    db.prepare('SELECT id, name FROM forum_bookmark_folders WHERE member_id = ?').all(user.id).map((f) => [f.id, f.name]),
  );
  const bookmarkMap = new Map(
    db
      .prepare('SELECT * FROM forum_bookmarks WHERE member_id = ?')
      .all(user.id)
      .map((b) => [
        b.post_id,
        {
          folderId: b.folder_id || 'default',
          folderName: b.folder_id === 'default' ? '默认收藏夹' : folders.get(b.folder_id) || '默认收藏夹',
          savedAt: b.saved_at,
          note: b.note || '',
        },
      ]),
  );
  return { memberMap, mediaMap, followingSet, likedPostSet, postLikeCounts, postCommentCounts, repostCounts, bookmarkMap, banned: Boolean(isUserBanned(user.id)) };
}

function buildDigestState() {
  const db = getDb();
  const cfg = getKv('need_digest_config', { enabled: false, time: '20:00', weekdays: [0, 3, 6], assessEdition: false });
  const runs = db.prepare('SELECT * FROM forum_digest_runs ORDER BY id DESC LIMIT 20').all().map((r) => ({
    id: r.id,
    end: r.end_at,
    assess: Boolean(r.assess),
    label: r.label,
    state: r.state,
    attempts: Number(r.attempts || 1),
    error: r.error || undefined,
    retryAt: r.retry_at || undefined,
    postId: r.post_id || null,
  }));
  return {
    enabled: Boolean(cfg.enabled),
    time: cfg.time || '20:00',
    weekdays: Array.isArray(cfg.weekdays) ? cfg.weekdays : [0, 3, 6],
    assessEdition: Boolean(cfg.assessEdition),
    nextRun: cfg.enabled ? new Date(Date.now() + 86400000).toISOString() : null,
    llmReady: Boolean(getProviderRuntime().apiKey),
    runs,
  };
}

export async function handleForumRoutes(req, res, url, routePath) {
  if (!routePath.startsWith('/forum')) return false;
  const db = getDb();
  const user = requireUser(req);
  requirePerm(user, 'page:forum', '没有访问实验室社区权限');

  // GET /forum/config
  if (routePath === '/forum/config' && req.method === 'GET') {
    const tagCounts = new Map();
    const posts = db.prepare("SELECT tags FROM forum_posts WHERE state = 'published'").all();
    for (const p of posts) {
      for (const t of parseJsonSafe(p.tags, [])) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
    const topics = [...tagCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([name, count]) => ({ name, count }));
    const settings = getForumSettings();
    const banned = isUserBanned(user.id);
    return ok(res, {
      categories: CATEGORIES,
      topics,
      canWrite: user.can('action:forum.write') && !banned,
      canManage: user.can('action:forum.manage') || user.isSuperadmin,
      canSubmitNeed: user.can('action:forum.write') && !banned,
      notice: settings.notice || '',
      needKinds: NEED_KINDS,
      needStates: NEED_STATES,
    });
  }

  // POST /forum/preview
  if (routePath === '/forum/preview' && req.method === 'POST') {
    const body = await readJsonBody(req);
    return ok(res, { html: renderMarkdown(String(body.body || '').slice(0, 30000)) });
  }

  // POST /forum/posts/read-feed
  if (routePath === '/forum/posts/read-feed' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
    const pref = db.prepare('SELECT forum_read_ids FROM notification_prefs WHERE member_id = ?').get(user.id);
    const merged = [...new Set([...parseJsonSafe(pref?.forum_read_ids, []), ...ids])].slice(-200);
    db.prepare(
      'INSERT INTO notification_prefs (member_id, quiet, read_through, forum_read_ids, updated) VALUES (?, 0, "", ?, ?) ON CONFLICT(member_id) DO UPDATE SET forum_read_ids=excluded.forum_read_ids, updated=excluded.updated',
    ).run(user.id, JSON.stringify(merged), nowIso());
    invalidateBadges([user.id]);
    return ok(res, { ok: true });
  }

  // GET /forum/posts
  if (routePath === '/forum/posts' && req.method === 'GET') {
    const feed = url.searchParams.get('feed') || 'latest';
    const q = (url.searchParams.get('q') || '').trim();
    const category = (url.searchParams.get('category') || '').trim();
    const tag = (url.searchParams.get('tag') || '').trim();
    const type = (url.searchParams.get('type') || '').trim();
    const author = (url.searchParams.get('author') || '').trim();
    const scope = url.searchParams.get('scope') || 'posts';
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    const pageSize = 15;

    if (scope === 'comments' || feed === 'mine-comments') {
      const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
      const where = ['c.deleted = 0'];
      const params = [];
      if (feed === 'mine-comments') {
        where.push('c.author_id = ?');
        params.push(user.id);
      }
      if (q) {
        where.push('c.body LIKE ?');
        params.push(`%${q}%`);
      }
      if (author) {
        where.push('c.author_id = ?');
        params.push(author);
      }
      const rows = db
        .prepare(
          `SELECT c.id, c.post_id, c.body, c.author_id, p.title AS post_title, m.name AS author_name
           FROM forum_comments c
           JOIN forum_posts p ON p.id = c.post_id
           LEFT JOIN members m ON m.id = c.author_id
           WHERE ${where.join(' AND ')} ORDER BY c.created DESC LIMIT ? OFFSET ?`,
        )
        .all(...params, pageSize + 1, offset);
      const hasMore = rows.length > pageSize;
      return ok(res, {
        items: rows.slice(0, pageSize).map((r) => ({
          id: r.id,
          postId: r.post_id,
          postTitle: r.post_title || '帖子',
          body: plainExcerpt(r.body, 160),
          author: { id: r.author_id, name: r.author_name || '成员' },
        })),
        hasMore,
        nextOffset: hasMore ? offset + pageSize : null,
      });
    }

    const offset = Math.max(0, Number(url.searchParams.get('cursor') || url.searchParams.get('offset') || 0));
    const where = [];
    const params = [];
    if (feed === 'hidden') {
      requirePerm(user, 'action:forum.manage', '没有查看隐藏帖子权限');
      where.push("state = 'hidden'");
    } else if (feed === 'mine') {
      where.push("author_id = ? AND state IN ('published', 'draft')");
      params.push(user.id);
    } else {
      where.push("state = 'published'");
    }
    if (user.role === 'assess' && !user.isSuperadmin) {
      where.push('(visible_to_assess = 1 OR author_id = ?)');
      params.push(user.id);
    }
    if (feed === 'following') {
      const fids = db.prepare('SELECT followee_id FROM forum_follows WHERE follower_id = ?').all(user.id).map((r) => r.followee_id);
      if (!fids.length) return ok(res, { items: [], hasMore: false, nextCursor: null });
      where.push(`author_id IN (${fids.map(() => '?').join(',')})`);
      params.push(...fids);
    }
    if (feed === 'unseen') {
      const pref = db.prepare('SELECT forum_read_ids FROM notification_prefs WHERE member_id = ?').get(user.id);
      const seen = parseJsonSafe(pref?.forum_read_ids, []);
      if (seen.length) {
        where.push(`id NOT IN (${seen.map(() => '?').join(',')})`);
        params.push(...seen);
      }
    }
    if (category) {
      if (category === 'AI 需求简报') where.push('is_digest = 1');
      else {
        where.push('category = ?');
        params.push(category);
      }
    }
    if (q) {
      where.push('(title LIKE ? OR body LIKE ? OR tags LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (author) {
      where.push('author_id = ?');
      params.push(author);
    }
    if (from) {
      where.push('created >= ?');
      params.push(`${from}T00:00:00.000Z`);
    }
    if (to) {
      where.push('created <= ?');
      params.push(`${to}T23:59:59.999Z`);
    }

    const orderBy = feed === 'hot' ? 'pinned DESC, featured DESC, updated DESC' : 'pinned DESC, created DESC';
    let rows = db.prepare(`SELECT * FROM forum_posts WHERE ${where.join(' AND ')} ORDER BY ${orderBy}`).all(...params);
    if (tag) rows = rows.filter((p) => parseJsonSafe(p.tags, []).includes(tag));

    const ctx = buildPostContext(rows, user);
    let serialized = rows.map((p) => serializePost(p, user, ctx));
    if (type) serialized = serialized.filter((p) => p.media.some((m) => m.kind === type));
    if (feed === 'hot') {
      serialized.sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.likes * 2 + b.comments * 3) - (a.likes * 2 + a.comments * 3));
    }

    const slice = serialized.slice(offset, offset + pageSize);
    const hasMore = serialized.length > offset + pageSize;
    return ok(res, { items: slice, hasMore, nextCursor: hasMore ? String(offset + pageSize) : null });
  }

  // POST /forum/posts/create & /forum/needs/create
  if ((routePath === '/forum/posts/create' || routePath === '/forum/needs/create') && req.method === 'POST') {
    requirePerm(user, 'action:forum.write', '没有发帖权限');
    const ban = isUserBanned(user.id);
    if (ban) throw new HttpError(403, `当前处于禁言状态（至 ${ban.until.slice(0, 16)}）：${ban.reason}`);
    const body = await readJsonBody(req);
    const reqKey = body.requestKey ? String(body.requestKey) : null;
    if (reqKey) {
      const existing = db.prepare('SELECT id FROM forum_posts WHERE request_key = ?').get(reqKey);
      if (existing) return ok(res, { id: existing.id });
    }
    const isNeed = routePath === '/forum/needs/create';
    const title = String(body.title || '').trim().slice(0, 120);
    const rawBody = String(body.body || '').trim().slice(0, 30000);
    const originalId = body.originalId ? String(body.originalId) : null;
    if (!originalId && !title && !rawBody) throw new HttpError(400, '请输入帖子内容');
    if (isNeed && (!title || !String(body.expected || '').trim())) throw new HttpError(400, '请填写需求标题和期望结果');

    const category = isNeed ? '问题求助' : String(body.category || CATEGORIES[0]).trim();
    const tags = [...new Set((Array.isArray(body.tags) ? body.tags : []).map((t) => String(t).trim().slice(0, 24)).filter(Boolean))].slice(0, 8);
    const state = body.state === 'draft' ? 'draft' : 'published';
    const visibleToAssess = user.role === 'assess' || body.visibleToAssess ? 1 : 0;
    const mediaIds = Array.isArray(body.mediaIds) ? body.mediaIds.map(String) : [];
    const html = renderMarkdown(rawBody);
    const excerpt = plainExcerpt(rawBody);
    const id = forumId();
    const now = nowIso();
    const needData = isNeed
      ? JSON.stringify({
          kind: String(body.kind || 'tech'),
          status: 'open',
          expected: String(body.expected || '').trim().slice(0, 500),
          due: String(body.due || '').trim(),
          includeInDigest: body.includeInDigest !== false,
          assigneeId: '',
          accepted: null,
          duplicateId: null,
        })
      : null;

    db.prepare(
      `INSERT INTO forum_posts (id, author_id, title, body, html, excerpt, category, tags, revision, state, pinned, featured, comments_closed, visible_to_assess, original_id, media_ids, is_need, need_data, is_digest, request_key, created, updated)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0, 0, 0, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    ).run(id, user.id, title, rawBody, html, excerpt, category, JSON.stringify(tags), state, visibleToAssess, originalId, JSON.stringify(mediaIds), isNeed ? 1 : 0, needData, reqKey, now, now);

    if (mediaIds.length) {
      db.prepare(`UPDATE forum_uploads SET attached = 1 WHERE id IN (${mediaIds.map(() => '?').join(',')}) AND member_id = ?`).run(...mediaIds, user.id);
    }
    if (originalId) {
      const orig = db.prepare('SELECT author_id, title FROM forum_posts WHERE id = ?').get(originalId);
      if (orig && orig.author_id !== user.id) {
        createNotification({ memberId: orig.author_id, kind: 'forum_repost', title: `${user.name} 转发了你的帖子`, body: title || excerpt.slice(0, 80), refType: 'forum', refId: id, link: `forum/${id}` });
      }
    }
    invalidateBadges();
    return ok(res, { id });
  }

  // ── CHUNKED UPLOADS & MEDIA STATUS ────────────────────────────────────
  if (routePath === '/forum/uploads/init' && req.method === 'POST') {
    requirePerm(user, 'action:forum.write', '没有上传附件权限');
    const settings = getForumSettings();
    if (!settings.uploadsEnabled) throw new HttpError(403, '社区附件上传已暂时关闭');
    const body = await readJsonBody(req);
    const name = path.basename(String(body.name || 'file.bin'));
    const size = Math.max(0, Math.round(Number(body.size || 0)));
    if (size <= 0 || size > settings.fileLimit) {
      throw new HttpError(413, `文件大小超出限制（最大 ${Math.round(settings.fileLimit / 1048576)}MB）`);
    }
    const ext = sanitizeExt(name, [...IMG_EXTS, ...VID_EXTS, ...FILE_EXTS]);
    const kind = IMG_EXTS.includes(ext) ? 'image' : VID_EXTS.includes(ext) ? 'video' : 'file';
    const id = crypto.randomBytes(10).toString('hex');
    const ym = nowIso().slice(0, 7).replace('-', '');
    const relPath = path.join('forum', ym, `${id}${ext}`);
    const absPath = path.join(MEDIA_DIR, relPath);
    await fsp.mkdir(path.dirname(absPath), { recursive: true });
    await fsp.writeFile(absPath, Buffer.alloc(0));
    const urlPath = `/media/${relPath.split(path.sep).join('/')}`;

    db.prepare(
      `INSERT INTO forum_uploads (id, member_id, name, size, kind, state, received, path, url, attached, for_need, created)
       VALUES (?, ?, ?, ?, ?, 'uploading', 0, ?, ?, 0, ?, ?)`,
    ).run(id, user.id, name, size, kind, absPath, urlPath, body.forNeed ? 1 : 0, nowIso());
    return ok(res, serializeMedia(db.prepare('SELECT * FROM forum_uploads WHERE id = ?').get(id)));
  }

  const upMatch = /^\/forum\/uploads\/([^/]+)\/(chunk|complete|abort|retry)$/.exec(routePath);
  if (upMatch) {
    const upId = decodeURIComponent(upMatch[1]);
    const act = upMatch[2];
    const row = db.prepare('SELECT * FROM forum_uploads WHERE id = ?').get(upId);
    if (!row) throw new HttpError(404, '上传记录不存在');
    if (row.member_id !== user.id && !user.can('action:forum.manage')) throw new HttpError(403, '无权操作该上传');

    if (act === 'chunk' && req.method === 'GET') {
      return ok(res, serializeMedia(row));
    }
    if (act === 'chunk' && req.method === 'POST') {
      const { fields, files } = await readBody(req, 10 * 1024 * 1024);
      const offset = Math.max(0, Number(fields.offset || 0));
      const chunkFile = files.chunk?.[0];
      if (!chunkFile) throw new HttpError(400, '缺少分片数据');
      const fh = await fsp.open(row.path, 'r+');
      try {
        await fh.write(chunkFile.buffer, 0, chunkFile.buffer.length, offset);
      } finally {
        await fh.close();
      }
      const nextReceived = Math.max(Number(row.received || 0), offset + chunkFile.buffer.length);
      db.prepare('UPDATE forum_uploads SET received = ? WHERE id = ?').run(nextReceived, upId);
      return ok(res, serializeMedia(db.prepare('SELECT * FROM forum_uploads WHERE id = ?').get(upId)));
    }
    if (act === 'complete' && req.method === 'POST') {
      db.prepare("UPDATE forum_uploads SET state = 'ready', received = size WHERE id = ?").run(upId);
      return ok(res, serializeMedia(db.prepare('SELECT * FROM forum_uploads WHERE id = ?').get(upId)));
    }
    if (act === 'abort' && req.method === 'POST') {
      db.prepare("UPDATE forum_uploads SET state = 'cancelled' WHERE id = ?").run(upId);
      try { fs.unlinkSync(row.path); } catch { /* ignore */ }
      return ok(res, { ok: true });
    }
    if (act === 'retry' && req.method === 'POST') {
      db.prepare("UPDATE forum_uploads SET state = 'ready', error = '' WHERE id = ?").run(upId);
      return ok(res, serializeMedia(db.prepare('SELECT * FROM forum_uploads WHERE id = ?').get(upId)));
    }
  }

  if (routePath === '/forum/media/status' && req.method === 'GET') {
    const ids = (url.searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 100);
    if (!ids.length) return ok(res, []);
    const map = loadMediaMap(ids);
    return ok(res, ids.map((id) => map.get(id)).filter(Boolean));
  }

  // ── BOOKMARKS & FOLDERS ───────────────────────────────────────────────
  if (routePath === '/forum/bookmarks/folders') {
    if (req.method === 'GET') {
      const bms = db.prepare('SELECT * FROM forum_bookmarks WHERE member_id = ?').all(user.id);
      const posts = new Map(db.prepare('SELECT id, state FROM forum_posts').all().map((p) => [p.id, p]));
      const unavailable = bms.filter((b) => !posts.has(b.post_id) || posts.get(b.post_id).state !== 'published').length;
      const custom = db.prepare('SELECT * FROM forum_bookmark_folders WHERE member_id = ? ORDER BY created ASC').all(user.id);
      const counts = new Map();
      for (const b of bms) {
        const fid = b.folder_id || 'default';
        counts.set(fid, (counts.get(fid) || 0) + 1);
      }
      return ok(res, {
        total: bms.length,
        unavailable,
        items: [
          { id: 'default', name: '默认收藏夹', count: counts.get('default') || 0 },
          ...custom.map((f) => ({ id: f.id, name: f.name, count: counts.get(f.id) || 0 })),
        ],
      });
    }
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim().slice(0, 60);
      if (!name) throw new HttpError(400, '请输入收藏夹名称');
      const id = uid('fld');
      db.prepare('INSERT INTO forum_bookmark_folders (id, member_id, name, created) VALUES (?, ?, ?, ?)').run(id, user.id, name, nowIso());
      return ok(res, { id, name });
    }
  }

  const fldMatch = /^\/forum\/bookmarks\/folders\/([^/]+)$/.exec(routePath);
  if (fldMatch && req.method === 'POST') {
    const fid = decodeURIComponent(fldMatch[1]);
    const body = await readJsonBody(req);
    const row = db.prepare('SELECT * FROM forum_bookmark_folders WHERE id = ? AND member_id = ?').get(fid, user.id);
    if (!row) throw new HttpError(404, '收藏夹不存在');
    if (body.action === 'delete') {
      db.prepare("UPDATE forum_bookmarks SET folder_id = 'default' WHERE member_id = ? AND folder_id = ?").run(user.id, fid);
      db.prepare('DELETE FROM forum_bookmark_folders WHERE id = ?').run(fid);
      return ok(res, { ok: true });
    }
    const name = String(body.name || '').trim().slice(0, 60);
    if (!name) throw new HttpError(400, '收藏夹名称不能为空');
    db.prepare('UPDATE forum_bookmark_folders SET name = ? WHERE id = ?').run(name, fid);
    return ok(res, { id: fid, name });
  }

  if (routePath === '/forum/bookmarks/cleanup' && req.method === 'POST') {
    const bms = db.prepare('SELECT post_id FROM forum_bookmarks WHERE member_id = ?').all(user.id);
    const liveIds = new Set(db.prepare("SELECT id FROM forum_posts WHERE state = 'published'").all().map((p) => p.id));
    let removed = 0;
    const del = db.prepare('DELETE FROM forum_bookmarks WHERE member_id = ? AND post_id = ?');
    for (const b of bms) {
      if (!liveIds.has(b.post_id)) {
        del.run(user.id, b.post_id);
        removed++;
      }
    }
    return ok(res, { removed });
  }

  if (routePath === '/forum/bookmarks' && req.method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const folder = url.searchParams.get('folder') || 'all';
    const status = url.searchParams.get('status') || 'all';
    const sort = url.searchParams.get('sort') || 'saved';
    const offset = Math.max(0, Number(url.searchParams.get('cursor') || 0));
    const pageSize = 15;

    let bms = db.prepare('SELECT * FROM forum_bookmarks WHERE member_id = ? ORDER BY saved_at DESC').all(user.id);
    if (folder !== 'all') bms = bms.filter((b) => (b.folder_id || 'default') === folder);
    const postRows = db.prepare('SELECT * FROM forum_posts').all();
    const postMap = new Map(postRows.map((p) => [p.id, p]));
    const ctx = buildPostContext(postRows, user);

    let items = bms.map((b) => {
      const p = postMap.get(b.post_id);
      const bmInfo = ctx.bookmarkMap.get(b.post_id);
      if (!p || p.state !== 'published') {
        return { id: b.post_id, unavailable: true, bookmarked: true, bookmark: bmInfo };
      }
      return serializePost(p, user, ctx);
    });

    if (status === 'available') items = items.filter((i) => !i.unavailable);
    else if (status === 'unavailable') items = items.filter((i) => i.unavailable);
    if (q) {
      items = items.filter(
        (i) =>
          (i.title || '').toLowerCase().includes(q) ||
          (i.excerpt || '').toLowerCase().includes(q) ||
          (i.bookmark?.note || '').toLowerCase().includes(q),
      );
    }
    if (sort === 'published') items.sort((a, b) => Date.parse(b.created || 0) - Date.parse(a.created || 0));

    const slice = items.slice(offset, offset + pageSize);
    const hasMore = items.length > offset + pageSize;
    return ok(res, { total: items.length, items: slice, hasMore, nextCursor: hasMore ? String(offset + pageSize) : null });
  }

  const bmPostMatch = /^\/forum\/bookmarks\/([^/]+)$/.exec(routePath);
  if (bmPostMatch && req.method === 'POST') {
    const postId = decodeURIComponent(bmPostMatch[1]);
    const body = await readJsonBody(req);
    const folderId = String(body.folderId || 'default');
    const note = String(body.note || '').trim().slice(0, 500);
    const now = nowIso();
    db.prepare(
      'INSERT INTO forum_bookmarks (member_id, post_id, folder_id, note, saved_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(member_id, post_id) DO UPDATE SET folder_id=excluded.folder_id, note=excluded.note',
    ).run(user.id, postId, folderId, note, now);
    const folderName = folderId === 'default'
      ? '默认收藏夹'
      : db.prepare('SELECT name FROM forum_bookmark_folders WHERE id = ? AND member_id = ?').get(folderId, user.id)?.name || '默认收藏夹';
    return ok(res, { bookmarked: true, bookmark: { folderId, folderName, savedAt: now, note } });
  }

  // ── NEEDS BOARD & DIGESTS ─────────────────────────────────────────────
  if (routePath === '/forum/needs/similar' && req.method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim();
    const exclude = url.searchParams.get('exclude') || '';
    if (q.length < 2) return ok(res, { items: [] });
    const rows = db
      .prepare("SELECT id, title, need_data FROM forum_posts WHERE is_need = 1 AND state = 'published' AND title LIKE ? AND id != ? ORDER BY created DESC LIMIT 5")
      .all(`%${q}%`, exclude);
    return ok(
      res,
      {
        items: rows.map((r) => {
          const nd = parseJsonSafe(r.need_data, {});
          const st = nd.status || 'open';
          return { id: r.id, title: r.title, status: st, statusLabel: NEED_STATES.find((s) => s[0] === st)?.[1] || st };
        }),
      },
    );
  }

  if (routePath === '/forum/needs' && req.method === 'GET') {
    const scope = url.searchParams.get('scope') || 'pending';
    const q = (url.searchParams.get('q') || '').trim();
    const kind = url.searchParams.get('kind') || '';
    const status = url.searchParams.get('status') || '';
    const sort = url.searchParams.get('sort') || 'recent';
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 15)));

    let rows = db
      .prepare(
        `SELECT * FROM forum_posts WHERE is_need = 1 AND state = 'published' ${
          user.role === 'assess' && !user.isSuperadmin ? 'AND (visible_to_assess = 1 OR author_id = ?)' : ''
        } ORDER BY updated DESC`,
      )
      .all(...(user.role === 'assess' && !user.isSuperadmin ? [user.id] : []));

    const ctx = buildPostContext(rows, user);
    let items = rows.map((p) => serializePost(p, user, ctx));
    if (scope === 'pending') items = items.filter((p) => p.need?.status !== 'resolved');
    else if (scope === 'mine') items = items.filter((p) => p.mine || p.need?.assignee?.id === user.id);
    if (kind) items = items.filter((p) => p.need?.kind === kind);
    if (status) items = items.filter((p) => p.need?.status === status);
    if (q) items = items.filter((p) => p.title.includes(q) || p.body.includes(q) || (p.need?.expected || '').includes(q));
    if (sort === 'concerns') items.sort((a, b) => (b.need?.concerns || 0) - (a.need?.concerns || 0));

    const slice = items.slice(offset, offset + limit);
    const nextOffset = items.length > offset + limit ? offset + limit : null;
    return ok(res, { items: slice, nextOffset });
  }

  const needUpd = /^\/forum\/needs\/([^/]+)\/update$/.exec(routePath);
  if (needUpd && req.method === 'POST') {
    const pid = decodeURIComponent(needUpd[1]);
    const p = db.prepare('SELECT * FROM forum_posts WHERE id = ? AND is_need = 1').get(pid);
    if (!p) throw new HttpError(404, '需求帖不存在');
    const body = await readJsonBody(req);
    const nd = parseJsonSafe(p.need_data, {});
    const isManage = user.can('action:forum.manage') || user.isSuperadmin;
    const now = nowIso();

    if (body.action) {
      if (body.action === 'affect') {
        if (body.enabled) {
          db.prepare('INSERT OR IGNORE INTO forum_need_concerns (post_id, member_id, created) VALUES (?, ?, ?)').run(pid, user.id, now);
        } else {
          db.prepare('DELETE FROM forum_need_concerns WHERE post_id = ? AND member_id = ?').run(pid, user.id);
        }
      } else if (body.action === 'resolve') {
        if (p.author_id !== user.id && !isManage && nd.assigneeId !== user.id) throw new HttpError(403, '无权标记该需求已解决');
        nd.status = 'resolved';
        if (body.commentId) nd.accepted = String(body.commentId);
      } else if (body.action === 'reopen') {
        if (p.author_id !== user.id && !isManage && nd.assigneeId !== user.id) throw new HttpError(403, '无权重开该需求');
        nd.status = 'open';
      } else if (body.action === 'assign') {
        if (!isManage) throw new HttpError(403, '需要社区管理权限才能指派跟进人');
        nd.assigneeId = String(body.memberId || '').trim();
        if (nd.assigneeId && nd.status === 'open') nd.status = 'in_progress';
        if (nd.assigneeId && nd.assigneeId !== user.id) {
          createNotification({ memberId: nd.assigneeId, kind: 'forum_need', title: `需求已指派给你：${p.title}`, refType: 'forum', refId: pid, link: `forum/${pid}` });
        }
      } else if (body.action === 'duplicate') {
        if (!isManage) throw new HttpError(403, '需要社区管理权限');
        nd.duplicateId = String(body.targetId || '').trim() || null;
      }
      db.prepare('UPDATE forum_posts SET need_data = ?, updated = ? WHERE id = ?').run(JSON.stringify(nd), now, pid);
      invalidateBadges();
      const refreshed = db.prepare('SELECT * FROM forum_posts WHERE id = ?').get(pid);
      return ok(res, serializePost(refreshed, user, buildPostContext([refreshed], user)));
    }

    // Full edit of need post
    if (p.author_id !== user.id && !isManage) throw new HttpError(403, '无权编辑此需求');
    const title = String(body.title ?? p.title).trim().slice(0, 120);
    const rawBody = String(body.body ?? p.body).trim().slice(0, 30000);
    nd.kind = body.kind || nd.kind || 'tech';
    nd.expected = String(body.expected ?? nd.expected ?? '').trim().slice(0, 500);
    nd.due = String(body.due ?? nd.due ?? '').trim();
    nd.includeInDigest = body.includeInDigest !== false;
    db.prepare(
      'UPDATE forum_posts SET title=?, body=?, html=?, excerpt=?, tags=?, visible_to_assess=?, media_ids=?, need_data=?, revision=revision+1, updated=? WHERE id=?',
    ).run(
      title, rawBody, renderMarkdown(rawBody), plainExcerpt(rawBody),
      JSON.stringify(Array.isArray(body.tags) ? body.tags : parseJsonSafe(p.tags, [])),
      body.visibleToAssess ? 1 : 0,
      JSON.stringify(Array.isArray(body.mediaIds) ? body.mediaIds : parseJsonSafe(p.media_ids, [])),
      JSON.stringify(nd), now, pid,
    );
    return ok(res, { id: pid });
  }

  if (routePath === '/forum/need-digests') {
    requirePerm(user, 'action:forum.manage', '没有管理需求简报权限');
    if (req.method === 'GET') return ok(res, buildDigestState());
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.action === 'preview') {
        const gen = await generateNeedDigest(Boolean(body.assess));
        return ok(res, { title: gen.title, html: renderMarkdown(gen.body) });
      }
      if (body.action === 'retry') {
        const gen = await generateNeedDigest(false);
        const now = nowIso();
        const postId = forumId();
        db.prepare(
          `INSERT INTO forum_posts (id, author_id, title, body, html, excerpt, category, tags, revision, state, visible_to_assess, is_need, is_digest, digest_sources, created, updated)
           VALUES (?, ?, ?, ?, ?, ?, 'AI 需求简报', '["需求简报"]', 1, 'published', 0, 0, 1, ?, ?, ?)`,
        ).run(postId, user.id, gen.title, gen.body, renderMarkdown(gen.body), plainExcerpt(gen.body), JSON.stringify(gen.sources), now, now);
        db.prepare("UPDATE forum_digest_runs SET state='done', post_id=?, error='' WHERE id=?").run(postId, Number(body.id));
        return ok(res, buildDigestState());
      }
      const nextCfg = {
        enabled: Boolean(body.enabled),
        time: String(body.time || '20:00'),
        weekdays: Array.isArray(body.weekdays) ? body.weekdays.map(Number) : [0, 3, 6],
        assessEdition: Boolean(body.assessEdition),
      };
      setKv('need_digest_config', nextCfg);
      return ok(res, buildDigestState());
    }
  }

  // ── REPORTS & MODERATION ──────────────────────────────────────────────
  if (routePath === '/forum/reports' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const postId = String(body.postId || '').trim();
    const reason = String(body.reason || '').trim().slice(0, 500);
    if (!postId || !reason) throw new HttpError(400, '请填写举报原因');
    const id = uid('REP');
    db.prepare('INSERT INTO forum_reports (id, post_id, member_id, reason, resolved, created) VALUES (?, ?, ?, ?, 0, ?)').run(
      id, postId, user.id, reason, nowIso(),
    );
    invalidateBadges();
    return ok(res, { id });
  }

  if (routePath === '/forum/moderation') {
    requirePerm(user, 'action:forum.manage', '没有社区管理权限');
    if (req.method === 'GET') {
      const settings = getForumSettings();
      const reserved = db.prepare("SELECT COALESCE(SUM(size), 0) AS s FROM forum_uploads WHERE state != 'cancelled'").get().s;
      const members = new Map(db.prepare('SELECT id, name FROM members').all().map((m) => [m.id, m.name]));
      const reports = db
        .prepare('SELECT * FROM forum_reports WHERE resolved = 0 ORDER BY created DESC')
        .all()
        .map((r) => ({ id: r.id, postId: r.post_id, reason: r.reason, user: { id: r.member_id, name: members.get(r.member_id) || '成员' } }));
      const now = nowIso();
      const bans = db
        .prepare('SELECT * FROM forum_bans WHERE until > ? ORDER BY until DESC')
        .all(now)
        .map((b) => ({ member: { id: b.member_id, name: members.get(b.member_id) || '成员' }, until: b.until, reason: b.reason }));
      return ok(res, {
        storage: {
          reserved: Number(reserved || 0),
          quota: Number(settings.storageQuota),
          fileLimit: Number(settings.fileLimit),
          dailyLimit: Number(settings.dailyLimit),
          uploadsEnabled: Boolean(settings.uploadsEnabled),
        },
        reports,
        bans,
      });
    }
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const act = body.action;
      if (['hide', 'restore', 'pin', 'feature', 'closeComments'].includes(act)) {
        const pid = String(body.postId || '');
        if (act === 'hide') db.prepare("UPDATE forum_posts SET state = 'hidden' WHERE id = ?").run(pid);
        else if (act === 'restore') db.prepare("UPDATE forum_posts SET state = 'published' WHERE id = ?").run(pid);
        else if (act === 'pin') db.prepare('UPDATE forum_posts SET pinned = ? WHERE id = ?').run(body.enabled ? 1 : 0, pid);
        else if (act === 'feature') db.prepare('UPDATE forum_posts SET featured = ? WHERE id = ?').run(body.enabled ? 1 : 0, pid);
        else if (act === 'closeComments') db.prepare('UPDATE forum_posts SET comments_closed = ? WHERE id = ?').run(body.enabled ? 1 : 0, pid);
      } else if (act === 'resolve') {
        db.prepare('UPDATE forum_reports SET resolved = 1, resolved_by = ?, resolved_reason = ? WHERE id = ?').run(
          user.id, String(body.reason || '').slice(0, 500), String(body.reportId || ''),
        );
      } else if (act === 'ban') {
        const hours = Math.max(1, Math.min(720, Math.round(Number(body.hours || 24))));
        const until = new Date(Date.now() + hours * 3600000).toISOString();
        db.prepare(
          'INSERT INTO forum_bans (member_id, until, reason, actor_id, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT(member_id) DO UPDATE SET until=excluded.until, reason=excluded.reason',
        ).run(String(body.memberId || ''), until, String(body.reason || '').slice(0, 500), user.id, nowIso());
      } else if (act === 'unban') {
        db.prepare('DELETE FROM forum_bans WHERE member_id = ?').run(String(body.memberId || ''));
      } else if (act === 'settings') {
        const cur = getForumSettings();
        setKv('forum_settings', {
          ...cur,
          uploadsEnabled: Boolean(body.uploadsEnabled),
          fileLimit: Math.max(1, Math.min(100, Number(body.fileLimitMB || 100))) * 1048576,
          storageQuota: Math.max(64, Math.min(4096, Number(body.storageQuotaMB || 2048))) * 1048576,
          dailyLimit: Math.max(1, Math.min(4096, Number(body.dailyLimitMB || 512))) * 1048576,
        });
      }
      invalidateBadges();
      recordAudit(user.name, `社区管理操作：${act}`, user.id);
      return ok(res, { ok: true });
    }
  }

  // ── FORUM MEMBER PROFILES & FOLLOWS ───────────────────────────────────
  const fmConn = /^\/forum\/members\/([^/]+)\/connections$/.exec(routePath);
  if (fmConn && req.method === 'GET') {
    const mid = decodeURIComponent(fmConn[1]);
    const list = url.searchParams.get('list') || 'followers';
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    const limit = 20;
    const rows =
      list === 'following'
        ? db.prepare('SELECT m.id, m.name FROM forum_follows f JOIN members m ON m.id = f.followee_id WHERE f.follower_id = ? LIMIT ? OFFSET ?').all(mid, limit + 1, offset)
        : db.prepare('SELECT m.id, m.name FROM forum_follows f JOIN members m ON m.id = f.follower_id WHERE f.followee_id = ? LIMIT ? OFFSET ?').all(mid, limit + 1, offset);
    const hasMore = rows.length > limit;
    return ok(res, { items: rows.slice(0, limit), hasMore, nextOffset: offset + limit });
  }

  const fmMatch = /^\/forum\/members\/([^/]+)$/.exec(routePath);
  if (fmMatch) {
    const mid = decodeURIComponent(fmMatch[1]);
    const m = db.prepare('SELECT id, name FROM members WHERE id = ?').get(mid);
    if (!m) throw new HttpError(404, '成员不存在');
    if (req.method === 'GET') {
      const posts = db.prepare("SELECT COUNT(*) AS c FROM forum_posts WHERE author_id = ? AND state = 'published'").get(mid).c;
      const followers = db.prepare('SELECT COUNT(*) AS c FROM forum_follows WHERE followee_id = ?').get(mid).c;
      const followingCount = db.prepare('SELECT COUNT(*) AS c FROM forum_follows WHERE follower_id = ?').get(mid).c;
      return ok(res, { member: { id: m.id, name: m.name }, posts, followers, followingCount });
    }
    if (req.method === 'POST') {
      if (mid === user.id) throw new HttpError(400, '不能关注自己');
      const body = await readJsonBody(req);
      if (body.enabled) {
        db.prepare('INSERT OR IGNORE INTO forum_follows (follower_id, followee_id, created) VALUES (?, ?, ?)').run(user.id, mid, nowIso());
      } else {
        db.prepare('DELETE FROM forum_follows WHERE follower_id = ? AND followee_id = ?').run(user.id, mid);
      }
      return ok(res, { following: Boolean(body.enabled) });
    }
  }

  // ── COMMENTS STANDALONE ENDPOINTS ─────────────────────────────────────
  const cmtMatch = /^\/forum\/comments\/([^/]+)\/(context|update|delete|like)$/.exec(routePath);
  if (cmtMatch) {
    const cid = decodeURIComponent(cmtMatch[1]);
    const act = cmtMatch[2];
    const c = db.prepare('SELECT * FROM forum_comments WHERE id = ?').get(cid);
    if (!c) throw new HttpError(404, '评论不存在');
    const memberMap = new Map(db.prepare('SELECT id, name FROM members').all().map((m) => [m.id, m]));
    const likeCounts = new Map(db.prepare("SELECT target_id, COUNT(*) AS c FROM forum_likes WHERE target_type = 'comment' GROUP BY target_id").all().map((r) => [r.target_id, r.c]));
    const myLikes = new Set(db.prepare("SELECT target_id FROM forum_likes WHERE target_type = 'comment' AND member_id = ?").all(user.id).map((r) => r.target_id));
    const replyCounts = new Map(db.prepare('SELECT parent_id, COUNT(*) AS c FROM forum_comments WHERE parent_id IS NOT NULL GROUP BY parent_id').all().map((r) => [r.parent_id, r.c]));

    if (act === 'context' && req.method === 'GET') {
      const rootRow = c.parent_id ? db.prepare('SELECT * FROM forum_comments WHERE id = ?').get(c.parent_id) || c : c;
      const mediaMap = loadMediaMap([...parseJsonSafe(rootRow.media_ids, []), ...parseJsonSafe(c.media_ids, [])]);
      return ok(res, {
        postId: c.post_id,
        root: serializeComment(rootRow, user, memberMap, likeCounts, myLikes, replyCounts, mediaMap),
        reply: c.parent_id ? serializeComment(c, user, memberMap, likeCounts, myLikes, replyCounts, mediaMap) : null,
      });
    }
    if (act === 'update' && req.method === 'POST') {
      if (c.author_id !== user.id && !user.can('action:forum.manage')) throw new HttpError(403, '无权编辑他人评论');
      const body = await readJsonBody(req);
      const raw = String(body.body || '').trim().slice(0, 3000);
      if (!raw) throw new HttpError(400, '评论内容不能为空');
      const html = renderMarkdown(raw);
      db.prepare('UPDATE forum_comments SET body = ?, html = ?, revision = revision + 1, updated = ? WHERE id = ?').run(raw, html, nowIso(), cid);
      const updated = db.prepare('SELECT * FROM forum_comments WHERE id = ?').get(cid);
      const mediaMap = loadMediaMap(parseJsonSafe(updated.media_ids, []));
      return ok(res, serializeComment(updated, user, memberMap, likeCounts, myLikes, replyCounts, mediaMap));
    }
    if (act === 'delete' && req.method === 'POST') {
      if (c.author_id !== user.id && !user.can('action:forum.manage')) throw new HttpError(403, '无权删除他人评论');
      const hasReplies = db.prepare('SELECT 1 FROM forum_comments WHERE parent_id = ? LIMIT 1').get(cid);
      if (hasReplies) db.prepare('UPDATE forum_comments SET deleted = 1 WHERE id = ?').run(cid);
      else db.prepare('DELETE FROM forum_comments WHERE id = ?').run(cid);
      return ok(res, { ok: true });
    }
    if (act === 'like' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.enabled) {
        db.prepare("INSERT OR IGNORE INTO forum_likes (target_type, target_id, member_id, created) VALUES ('comment', ?, ?, ?)").run(cid, user.id, nowIso());
      } else {
        db.prepare("DELETE FROM forum_likes WHERE target_type = 'comment' AND target_id = ? AND member_id = ?").run(cid, user.id);
      }
      const likes = db.prepare("SELECT COUNT(*) AS c FROM forum_likes WHERE target_type = 'comment' AND target_id = ?").get(cid).c;
      return ok(res, { liked: Boolean(body.enabled), likes });
    }
  }

  // ── SINGLE POST ROUTES (/forum/posts/:id/...) ─────────────────────────
  const postReact = /^\/forum\/posts\/([^/]+)\/reaction\/(like|bookmark)$/.exec(routePath);
  if (postReact && req.method === 'POST') {
    const pid = decodeURIComponent(postReact[1]);
    const kind = postReact[2];
    const body = await readJsonBody(req);
    const enabled = Boolean(body.enabled);
    const now = nowIso();
    const post = db.prepare('SELECT * FROM forum_posts WHERE id = ?').get(pid);

    if (kind === 'like') {
      if (!post) throw new HttpError(404, '帖子不存在');
      if (enabled) {
        db.prepare("INSERT OR IGNORE INTO forum_likes (target_type, target_id, member_id, created) VALUES ('post', ?, ?, ?)").run(pid, user.id, now);
        if (post.author_id !== user.id) {
          createNotification({ memberId: post.author_id, kind: 'forum_like', title: `${user.name} 赞了你的帖子`, body: post.title || post.excerpt.slice(0, 60), refType: 'forum', refId: pid, link: `forum/${pid}` });
          invalidateBadges([post.author_id]);
        }
      } else {
        db.prepare("DELETE FROM forum_likes WHERE target_type = 'post' AND target_id = ? AND member_id = ?").run(pid, user.id);
      }
      const likes = db.prepare("SELECT COUNT(*) AS c FROM forum_likes WHERE target_type = 'post' AND target_id = ?").get(pid).c;
      return ok(res, { liked: enabled, likes });
    }

    if (enabled) {
      db.prepare(
        "INSERT OR IGNORE INTO forum_bookmarks (member_id, post_id, folder_id, note, saved_at) VALUES (?, ?, 'default', '', ?)",
      ).run(user.id, pid, now);
      return ok(res, { bookmarked: true, bookmark: { folderId: 'default', folderName: '默认收藏夹', savedAt: now, note: '' } });
    }
    db.prepare('DELETE FROM forum_bookmarks WHERE member_id = ? AND post_id = ?').run(user.id, pid);
    return ok(res, { bookmarked: false, bookmark: null });
  }

  const postMatch = /^\/forum\/posts\/([^/]+)(?:\/(update|delete|comments))?$/.exec(routePath);
  if (postMatch) {
    const pid = decodeURIComponent(postMatch[1]);
    const act = postMatch[2] || '';
    const post = db.prepare('SELECT * FROM forum_posts WHERE id = ?').get(pid);
    if (!post) throw new HttpError(404, '帖子不存在');
    if (post.state === 'hidden' && !user.can('action:forum.manage') && !user.isSuperadmin && post.author_id !== user.id) {
      throw new HttpError(404, '帖子不可见');
    }

    if (!act && req.method === 'GET') {
      return ok(res, serializePost(post, user, buildPostContext([post], user)));
    }

    if (act === 'update' && req.method === 'POST') {
      if (post.author_id !== user.id && !user.can('action:forum.manage') && !user.isSuperadmin) {
        throw new HttpError(403, '无权编辑他人帖子');
      }
      const body = await readJsonBody(req);
      const title = String(body.title ?? post.title).trim().slice(0, 120);
      const rawBody = String(body.body ?? post.body).trim().slice(0, 30000);
      const category = String(body.category ?? post.category).trim();
      const tags = Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim().slice(0, 24)).filter(Boolean).slice(0, 8) : parseJsonSafe(post.tags, []);
      const state = body.state === 'draft' ? 'draft' : 'published';
      const visibleToAssess = body.visibleToAssess !== undefined ? (body.visibleToAssess ? 1 : 0) : post.visible_to_assess;
      const mediaIds = Array.isArray(body.mediaIds) ? body.mediaIds.map(String) : parseJsonSafe(post.media_ids, []);

      db.prepare(
        'UPDATE forum_posts SET title=?, body=?, html=?, excerpt=?, category=?, tags=?, state=?, visible_to_assess=?, media_ids=?, revision=revision+1, updated=? WHERE id=?',
      ).run(title, rawBody, renderMarkdown(rawBody), plainExcerpt(rawBody), category, JSON.stringify(tags), state, visibleToAssess, JSON.stringify(mediaIds), nowIso(), pid);
      if (mediaIds.length) {
        db.prepare(`UPDATE forum_uploads SET attached = 1 WHERE id IN (${mediaIds.map(() => '?').join(',')}) AND member_id = ?`).run(...mediaIds, user.id);
      }
      return ok(res, { id: pid });
    }

    if (act === 'delete' && req.method === 'POST') {
      if (post.author_id !== user.id && !user.can('action:forum.manage') && !user.isSuperadmin) {
        throw new HttpError(403, '无权删除他人帖子');
      }
      db.prepare('DELETE FROM forum_comments WHERE post_id = ?').run(pid);
      db.prepare('DELETE FROM forum_posts WHERE id = ?').run(pid);
      return ok(res, { ok: true });
    }

    if (act === 'comments' && req.method === 'GET') {
      const parent = url.searchParams.get('parent') || '';
      const after = url.searchParams.get('after') || '';
      const pageSize = 20;
      const offset = Math.max(0, Number(after || 0));
      const rows = parent
        ? db.prepare('SELECT * FROM forum_comments WHERE post_id = ? AND parent_id = ? ORDER BY created ASC, id ASC LIMIT ? OFFSET ?').all(pid, parent, pageSize + 1, offset)
        : db.prepare('SELECT * FROM forum_comments WHERE post_id = ? AND parent_id IS NULL ORDER BY created ASC, id ASC LIMIT ? OFFSET ?').all(pid, pageSize + 1, offset);
      const hasMore = rows.length > pageSize;
      const slice = rows.slice(0, pageSize);
      const memberMap = new Map(db.prepare('SELECT id, name FROM members').all().map((m) => [m.id, m]));
      const likeCounts = new Map(db.prepare("SELECT target_id, COUNT(*) AS c FROM forum_likes WHERE target_type = 'comment' GROUP BY target_id").all().map((r) => [r.target_id, r.c]));
      const myLikes = new Set(db.prepare("SELECT target_id FROM forum_likes WHERE target_type = 'comment' AND member_id = ?").all(user.id).map((r) => r.target_id));
      const replyCounts = new Map(db.prepare('SELECT parent_id, COUNT(*) AS c FROM forum_comments WHERE post_id = ? AND parent_id IS NOT NULL GROUP BY parent_id').all(pid).map((r) => [r.parent_id, r.c]));
      const mediaMap = loadMediaMap([...new Set(slice.flatMap((c) => parseJsonSafe(c.media_ids, [])))]);

      return ok(res, {
        items: slice.map((c) => serializeComment(c, user, memberMap, likeCounts, myLikes, replyCounts, mediaMap)),
        nextAfter: hasMore ? String(offset + pageSize) : null,
      });
    }

    if (act === 'comments' && req.method === 'POST') {
      requirePerm(user, 'action:forum.write', '没有评论权限');
      if (isUserBanned(user.id)) throw new HttpError(403, '当前处于禁言状态');
      if (post.comments_closed) throw new HttpError(400, '该帖子已关闭评论');
      const body = await readJsonBody(req);
      const reqKey = body.requestKey ? String(body.requestKey) : null;
      const memberMap = new Map(db.prepare('SELECT id, name FROM members').all().map((m) => [m.id, m]));
      const raw = String(body.body || '').trim().slice(0, 3000);
      if (!raw) throw new HttpError(400, '请输入评论内容');

      let parentId = null;
      let replyToId = null;
      if (body.replyId) {
        const targetC = db.prepare('SELECT * FROM forum_comments WHERE id = ? AND post_id = ?').get(String(body.replyId), pid);
        if (targetC) {
          parentId = targetC.parent_id || targetC.id;
          replyToId = targetC.author_id;
        }
      }
      const mediaIds = Array.isArray(body.mediaIds) ? body.mediaIds.map(String) : [];
      const cid = uid('CMT');
      const now = nowIso();
      db.prepare(
        'INSERT INTO forum_comments (id, post_id, parent_id, reply_to_id, author_id, body, html, revision, deleted, media_ids, request_key, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)',
      ).run(cid, pid, parentId, replyToId, user.id, raw, renderMarkdown(raw), JSON.stringify(mediaIds), reqKey, now, now);
      db.prepare('UPDATE forum_posts SET updated = ? WHERE id = ?').run(now, pid);
      if (mediaIds.length) {
        db.prepare(`UPDATE forum_uploads SET attached = 1 WHERE id IN (${mediaIds.map(() => '?').join(',')}) AND member_id = ?`).run(...mediaIds, user.id);
      }

      const notifyRecipient = replyToId || post.author_id;
      if (notifyRecipient && notifyRecipient !== user.id) {
        createNotification({
          memberId: notifyRecipient,
          kind: 'forum_reply',
          title: `${user.name} 回复了你`,
          body: plainExcerpt(raw, 100),
          refType: 'forum',
          refId: pid,
          commentId: cid,
          link: `forum/${pid}`,
        });
        invalidateBadges([notifyRecipient]);
      }

      const createdRow = db.prepare('SELECT * FROM forum_comments WHERE id = ?').get(cid);
      const mediaMap = loadMediaMap(mediaIds);
      return ok(res, serializeComment(createdRow, user, memberMap, new Map(), new Set(), new Map(), mediaMap));
    }
  }

  return false;
}
