import {
  awardPointsByRule,
  createNotification,
  parseJsonSafe,
  recordAudit,
  requireAnyPerm,
  requirePerm,
  requireUser,
} from '../auth.mjs';
import { getDb, getKv, nowIso, setKv, uid } from '../db.mjs';
import { HttpError, ok, readBody, readJsonBody, saveMediaFile } from '../http.mjs';
import { triggerEmailRule } from '../mailer.mjs';
import { invalidateBadges } from '../push.mjs';
import { buildMemberProfile } from '../workspace.mjs';

const SUB_EXTS = ['.mp4', '.mov', '.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf', '.zip'];
const VIDEO_EXTS = ['.mp4', '.mov', '.webm'];

function parseLevelPayloadAndVideo(bodyResult) {
  let payload = bodyResult.fields;
  if (bodyResult.isMultipart && typeof bodyResult.fields.payload === 'string') {
    try {
      payload = JSON.parse(bodyResult.fields.payload);
    } catch {
      throw new HttpError(400, '关卡参数 JSON 无效');
    }
  }
  const demoVideo = bodyResult.files?.demoVideo?.[0] || null;
  return { payload, demoVideo };
}

function getEffectiveDemo(levelRow) {
  const globalDemo = getKv('level_demo_global', { mode: 'default', version: '1', custom: null, fallback: null });
  const fallback = globalDemo.mode === 'custom' ? globalDemo.custom : globalDemo.fallback || null;
  if (!levelRow) return { ...globalDemo, demo: fallback };
  const mode = levelRow.demo_mode || 'default';
  const custom = parseJsonSafe(levelRow.demo_custom, null);
  const demo = mode === 'off' ? null : mode === 'custom' ? custom : fallback;
  return {
    mode,
    version: levelRow.demo_version || '1',
    custom,
    fallback,
    demo,
  };
}

export async function handleLevelRoutes(req, res, url, path) {
  const db = getDb();

  // GET / POST /levels/demo (global demo config)
  if (path === '/levels/demo') {
    const user = requireUser(req);
    requirePerm(user, 'action:level.manage', '没有管理关卡权限');
    const globalDemo = getKv('level_demo_global', { mode: 'default', version: '1', custom: null, fallback: null });
    if (req.method === 'GET') {
      const levels = db.prepare('SELECT title, demo_mode FROM levels').all();
      const inheritedCount = levels.filter((l) => !l.demo_mode || l.demo_mode === 'default').length;
      const exceptions = levels
        .filter((l) => l.demo_mode === 'custom' || l.demo_mode === 'off')
        .map((l) => ({ title: l.title, mode: l.demo_mode }));
      return ok(res, {
        ...globalDemo,
        demo: globalDemo.mode === 'custom' ? globalDemo.custom : globalDemo.fallback || null,
        inheritedCount,
        exceptions,
      });
    }
    if (req.method === 'POST') {
      const parsed = parseLevelPayloadAndVideo(await readBody(req, 110 * 1024 * 1024));
      let custom = globalDemo.custom;
      if (parsed.payload.deleteDemo) custom = null;
      if (parsed.demoVideo) {
        const saved = await saveMediaFile('levels', parsed.demoVideo, { allowedExts: VIDEO_EXTS, maxBytes: 100 * 1024 * 1024 });
        custom = { url: saved.url, name: saved.name };
      }
      const next = {
        mode: ['default', 'custom', 'off'].includes(parsed.payload.demoMode) ? parsed.payload.demoMode : globalDemo.mode,
        version: String(Number(globalDemo.version || 1) + 1),
        custom,
        fallback: globalDemo.fallback || null,
      };
      setKv('level_demo_global', next);
      recordAudit(user.name, '更新全局关卡示例视频配置', user.id);
      return ok(res, { ok: true });
    }
  }

  // POST /levels/create
  if (path === '/levels/create' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:level.manage', '没有创建关卡权限');
    const { payload, demoVideo } = parseLevelPayloadAndVideo(await readBody(req, 110 * 1024 * 1024));
    const title = String(payload.title || '').trim();
    if (!title || title.length > 60) throw new HttpError(400, '关卡名称须为 1–60 字');
    const chain = String(payload.chain || '嵌入式').trim();
    const chapter = String(payload.chapter || '基础').trim();
    const scoreLimit = Math.max(1, Math.min(1000, Math.round(Number(payload.scoreLimit || 100))));
    const status = payload.status === 'closed' ? 'closed' : 'open';
    const description = String(payload.description || '').trim().slice(0, 2000);
    const requireVideo = payload.requireVideo ? 1 : 0;
    const posX = Number(payload.pos?.x || 0);
    const posY = Number(payload.pos?.y || 0);
    const requirePassId = String(payload.linkTo || '').trim();
    const ord = db.prepare('SELECT COUNT(*) AS c FROM levels').get().c + 1;

    let demoCustom = null;
    if (demoVideo) {
      const saved = await saveMediaFile('levels', demoVideo, { allowedExts: VIDEO_EXTS, maxBytes: 100 * 1024 * 1024 });
      demoCustom = { url: saved.url, name: saved.name };
    }
    const demoMode = ['default', 'custom', 'off'].includes(payload.demoMode)
      ? payload.demoMode
      : demoCustom
        ? 'custom'
        : 'default';

    const id = uid('LV');
    db.prepare(
      `INSERT INTO levels (id, title, chain, chapter, ord, pos_x, pos_y, require_pass_id, flow_next_id, score_limit, status, description, require_video, demo_mode, demo_version, demo_custom, created)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, '1', ?, ?)`,
    ).run(
      id, title, chain, chapter, ord, posX, posY, requirePassId, scoreLimit, status, description, requireVideo,
      demoMode, demoCustom ? JSON.stringify(demoCustom) : null, nowIso(),
    );
    if (requirePassId) {
      db.prepare('UPDATE levels SET flow_next_id = ? WHERE id = ?').run(id, requirePassId);
    }
    recordAudit(user.name, `创建技能关卡「${title}」`, user.id);
    return ok(res, { id });
  }

  // POST /levels/positions
  if (path === '/levels/positions' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:level.manage', '没有调整关卡布局权限');
    const body = await readJsonBody(req);
    const stmt = db.prepare('UPDATE levels SET pos_x = ?, pos_y = ? WHERE id = ?');
    for (const pos of Array.isArray(body.positions) ? body.positions : []) {
      stmt.run(Number(pos.x || 0), Number(pos.y || 0), String(pos.id));
    }
    return ok(res, { ok: true });
  }

  // GET /levels/progress
  if (path === '/levels/progress' && req.method === 'GET') {
    const user = requireUser(req);
    requireAnyPerm(user, ['action:level.manage', 'action:level.review'], '没有查看关卡进度权限');
    const levelId = url.searchParams.get('levelId') || '';
    const compact = url.searchParams.get('compact') === '1';

    const levels = levelId
      ? db.prepare('SELECT * FROM levels WHERE id = ?').all(levelId)
      : db.prepare('SELECT * FROM levels ORDER BY ord ASC, created ASC').all();
    const levelMap = new Map(levels.map((l) => [l.id, l]));
    const members = db.prepare('SELECT id, name FROM members WHERE active = 1 AND removed = 0 ORDER BY joined ASC').all();
    const memberMap = new Map(members.map((m) => [m.id, m.name]));

    const subs = levelId
      ? db.prepare('SELECT * FROM level_submissions WHERE level_id = ? ORDER BY submitted_at DESC').all(levelId)
      : db.prepare('SELECT * FROM level_submissions ORDER BY submitted_at DESC').all();

    const canRevLevel = (l, memberId) => {
      if (!user.can('action:level.review') || memberId === user.id) return false;
      const revs = parseJsonSafe(l?.reviewers, []);
      return user.isSuperadmin || user.can('action:level.manage') || !revs.length || revs.some((r) => (r.memberId || r.id) === user.id);
    };

    const items = subs.map((s) => {
      const l = levelMap.get(s.level_id);
      return {
        id: s.id,
        levelId: s.level_id,
        levelTitle: l?.title || s.level_id,
        chain: l?.chain || '',
        memberId: s.member_id,
        memberName: memberMap.get(s.member_id) || s.member_id,
        status: s.status,
        score: Number(s.score || 0),
        submittedAt: s.submitted_at,
        note: s.note || '',
        opinion: s.opinion || '',
        media: parseJsonSafe(s.media, []),
        canReview: canRevLevel(l, s.member_id),
      };
    });

    if (compact) {
      return ok(res, {
        items,
        members: members.map((m) => ({ memberId: m.id, memberName: m.name })),
        levels: levels.map((l) => ({ levelId: l.id, levelTitle: l.title, chain: l.chain })),
      });
    }
    return ok(res, { items });
  }

  // GET /levels/member/:mid/profile & /records
  const memMatch = /^\/levels\/member\/([^/]+)\/(profile|records)$/.exec(path);
  if (memMatch && req.method === 'GET') {
    const user = requireUser(req);
    const mid = decodeURIComponent(memMatch[1]);
    if (mid !== user.id && !user.can('page:member.detail') && !user.can('page:members') && !user.can('action:level.review')) {
      throw new HttpError(403, '没有查看该成员关卡档案的权限');
    }
    if (memMatch[2] === 'profile') {
      return ok(res, buildMemberProfile(mid));
    }
    const levels = new Map(db.prepare('SELECT id, title, chain, score_limit FROM levels').all().map((l) => [l.id, l]));
    const subs = db
      .prepare('SELECT * FROM level_submissions WHERE member_id = ? ORDER BY submitted_at DESC')
      .all(mid);
    const items = subs.map((s) => {
      const l = levels.get(s.level_id);
      return {
        id: s.id,
        levelTitle: l?.title || s.level_id,
        chain: l?.chain || '',
        status: s.status,
        score: Number(s.score || 0),
        scoreLimit: Number(l?.score_limit || 100),
        submittedAt: s.submitted_at,
        reviewedAt: s.reviewed_at || null,
        note: s.note || '',
        media: parseJsonSafe(s.media, []),
        opinion: s.opinion || '',
      };
    });
    const passed = items.filter((i) => i.status === 'passed' || i.status === 'done');
    return ok(res, {
      items,
      passCount: passed.length,
      scoreTotal: passed.reduce((a, b) => a + b.score, 0),
      pendingCount: items.filter((i) => i.status === 'pending').length,
      rejectedCount: items.filter((i) => i.status === 'rejected').length,
    });
  }

  // Remove reviewer: POST /levels/:lid/reviewers/:mid
  const revDelMatch = /^\/levels\/([^/]+)\/reviewers\/([^/]+)$/.exec(path);
  if (revDelMatch && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:level.manage', '没有管理审核人权限');
    const lid = decodeURIComponent(revDelMatch[1]);
    const mid = decodeURIComponent(revDelMatch[2]);
    const level = db.prepare('SELECT * FROM levels WHERE id = ?').get(lid);
    if (!level) throw new HttpError(404, '关卡不存在');
    const next = parseJsonSafe(level.reviewers, []).filter((r) => (r.memberId || r.id) !== mid);
    db.prepare('UPDATE levels SET reviewers = ? WHERE id = ?').run(JSON.stringify(next), lid);
    return ok(res, { ok: true });
  }

  // /levels/:lid/:action
  const lvMatch = /^\/levels\/([^/]+)\/([a-z-]+)$/.exec(path);
  if (!lvMatch) return false;
  const lid = decodeURIComponent(lvMatch[1]);
  const act = lvMatch[2];
  const user = requireUser(req);
  const level = db.prepare('SELECT * FROM levels WHERE id = ?').get(lid);
  if (!level) throw new HttpError(404, '关卡不存在');

  if (act === 'detail' && req.method === 'GET') {
    requirePerm(user, 'page:levels', '没有查看关卡权限');
    const members = new Map(db.prepare('SELECT id, name FROM members').all().map((m) => [m.id, m.name]));
    const subs = db.prepare('SELECT * FROM level_submissions WHERE level_id = ? ORDER BY featured DESC, score DESC, reviewed_at DESC').all(lid);
    const passed = subs.filter((s) => s.status === 'passed' || s.status === 'done');
    const mySub = subs.find((s) => s.member_id === user.id) || null;
    const taskIds = parseJsonSafe(level.tasks_link, []);
    const tasks = taskIds
      .map((tid) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(tid))
      .filter(Boolean)
      .map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        assigneeName: members.get(t.assignee_id) || '',
        score: t.score ?? null,
        media: parseJsonSafe(t.media, []),
      }));

    return ok(res, {
      level: {
        id: level.id,
        title: level.title,
        chain: level.chain,
        chapter: level.chapter,
        order: Number(level.ord || 0),
        posX: Number(level.pos_x || 0),
        posY: Number(level.pos_y || 0),
        requirePassId: level.require_pass_id || null,
        flowNextId: level.flow_next_id || null,
        scoreLimit: Number(level.score_limit || 100),
        status: level.status,
        description: level.description,
        requireVideo: Boolean(level.require_video),
        passedCount: passed.length,
        tasksLink: taskIds,
        reviewers: parseJsonSafe(level.reviewers, []).map((r) => ({
          memberId: r.memberId || r.id,
          name: members.get(r.memberId || r.id) || r.name || '',
        })),
        my: mySub
          ? {
              id: mySub.id,
              status: mySub.status,
              score: Number(mySub.score || 0),
              stars: Number(mySub.stars || 0),
              note: mySub.note || '',
              opinion: mySub.opinion || '',
              media: parseJsonSafe(mySub.media, []),
            }
          : null,
      },
      wall: passed.map((s) => ({
        memberName: members.get(s.member_id) || '成员',
        score: Number(s.score || 0),
        featured: Boolean(s.featured),
        firstPass: Boolean(s.first_pass),
        opinion: s.opinion || '',
        media: parseJsonSafe(s.media, []),
      })),
      pending: subs
        .filter((s) => s.status === 'pending')
        .map((s) => ({
          id: s.id,
          memberId: s.member_id,
          memberName: members.get(s.member_id) || '成员',
          note: s.note || '',
          media: parseJsonSafe(s.media, []),
          submittedAt: s.submitted_at,
        })),
      tasks,
    });
  }

  if (act === 'demo' && req.method === 'GET') {
    return ok(res, getEffectiveDemo(level));
  }

  if (act === 'update' && req.method === 'POST') {
    requirePerm(user, 'action:level.manage', '没有编辑关卡权限');
    const { payload, demoVideo } = parseLevelPayloadAndVideo(await readBody(req, 110 * 1024 * 1024));
    const title = payload.title !== undefined ? String(payload.title).trim().slice(0, 60) : level.title;
    if (!title) throw new HttpError(400, '关卡名称不能为空');
    const chain = payload.chain !== undefined ? String(payload.chain).trim() : level.chain;
    const chapter = payload.chapter !== undefined ? String(payload.chapter).trim() : level.chapter;
    const scoreLimit = payload.scoreLimit !== undefined ? Math.max(1, Math.min(1000, Math.round(Number(payload.scoreLimit)))) : level.score_limit;
    const status = payload.status !== undefined ? (payload.status === 'closed' ? 'closed' : 'open') : level.status;
    const description = payload.description !== undefined ? String(payload.description).trim().slice(0, 2000) : level.description;
    const requireVideo = payload.requireVideo !== undefined ? (payload.requireVideo ? 1 : 0) : level.require_video;

    let demoCustom = parseJsonSafe(level.demo_custom, null);
    let demoMode = level.demo_mode || 'default';
    let demoVersion = level.demo_version || '1';
    if (payload.deleteDemo) demoCustom = null;
    if (demoVideo) {
      const saved = await saveMediaFile('levels', demoVideo, { allowedExts: VIDEO_EXTS, maxBytes: 100 * 1024 * 1024 });
      demoCustom = { url: saved.url, name: saved.name };
      demoVersion = String(Number(demoVersion || 1) + 1);
    }
    if (['default', 'custom', 'off'].includes(payload.demoMode)) demoMode = payload.demoMode;

    db.prepare(
      `UPDATE levels SET title=?, chain=?, chapter=?, score_limit=?, status=?, description=?, require_video=?, demo_mode=?, demo_version=?, demo_custom=? WHERE id=?`,
    ).run(title, chain, chapter, scoreLimit, status, description, requireVideo, demoMode, demoVersion, demoCustom ? JSON.stringify(demoCustom) : null, lid);
    recordAudit(user.name, `更新关卡「${title}」`, user.id);
    return ok(res, { ok: true });
  }

  if (act === 'delete' && req.method === 'POST') {
    requirePerm(user, 'action:level.manage', '没有删除关卡权限');
    db.prepare('UPDATE levels SET require_pass_id = "" WHERE require_pass_id = ?').run(lid);
    db.prepare('UPDATE levels SET flow_next_id = "" WHERE flow_next_id = ?').run(lid);
    db.prepare('DELETE FROM level_submissions WHERE level_id = ?').run(lid);
    db.prepare('DELETE FROM levels WHERE id = ?').run(lid);
    recordAudit(user.name, `删除关卡「${level.title}」`, user.id);
    return ok(res, { ok: true });
  }

  if (act === 'connect' && req.method === 'POST') {
    requirePerm(user, 'action:level.manage', '没有调整关卡连线权限');
    const body = await readJsonBody(req);
    const fromId = String(body.targetId || '').trim();
    if (fromId === lid) throw new HttpError(400, '不能将关卡连接到自身');
    if (level.require_pass_id) {
      db.prepare('UPDATE levels SET flow_next_id = "" WHERE id = ? AND flow_next_id = ?').run(level.require_pass_id, lid);
    }
    db.prepare('UPDATE levels SET require_pass_id = ? WHERE id = ?').run(fromId, lid);
    if (fromId) {
      db.prepare('UPDATE levels SET flow_next_id = ? WHERE id = ?').run(lid, fromId);
    }
    return ok(res, { ok: true });
  }

  if (act === 'submit' && req.method === 'POST') {
    requirePerm(user, 'page:levels', '没有提交关卡作品权限');
    if (level.status !== 'open') throw new HttpError(400, '该关卡当前已关闭提交');
    if (level.require_pass_id) {
      const pre = db
        .prepare("SELECT 1 FROM level_submissions WHERE level_id = ? AND member_id = ? AND status IN ('passed', 'done') LIMIT 1")
        .get(level.require_pass_id, user.id);
      if (!pre) throw new HttpError(400, '请先通过前置关卡后再提交');
    }

    const { fields, files } = await readBody(req, 120 * 1024 * 1024);
    const note = String(fields.note || '').trim().slice(0, 512);
    const media = [];
    for (const f of files.file || []) {
      const saved = await saveMediaFile('levels', f, { allowedExts: SUB_EXTS, maxBytes: 100 * 1024 * 1024 });
      media.push({ url: saved.url, name: saved.name });
    }
    if (level.require_video && !media.some((m) => /\.(mp4|mov|webm)$/i.test(m.url))) {
      throw new HttpError(400, '该关卡要求上传演示视频');
    }

    const existing = db.prepare('SELECT id FROM level_submissions WHERE level_id = ? AND member_id = ?').get(lid, user.id);
    const now = nowIso();
    const subId = existing?.id || uid('LS');
    if (existing) {
      db.prepare(
        "UPDATE level_submissions SET status='pending', note=?, media=?, opinion='', submitted_at=?, reviewed_at=NULL WHERE id=?",
      ).run(note, JSON.stringify(media), now, subId);
    } else {
      db.prepare(
        "INSERT INTO level_submissions (id, level_id, member_id, status, score, stars, featured, first_pass, note, media, submitted_at) VALUES (?, ?, ?, 'pending', 0, 0, 0, 0, ?, ?, ?)",
      ).run(subId, lid, user.id, note, JSON.stringify(media), now);
    }

    const reviewers = parseJsonSafe(level.reviewers, []);
    const notifyIds = reviewers.length
      ? reviewers.map((r) => r.memberId || r.id)
      : db.prepare("SELECT id FROM members WHERE active = 1 AND removed = 0 AND role IN ('teacher','manager') AND id != ?").all(user.id).map((m) => m.id);
    for (const rid of notifyIds) {
      if (rid === user.id) continue;
      createNotification({
        memberId: rid,
        kind: 'level_submitted',
        title: `${user.name} 提交了关卡「${level.title}」作品`,
        body: note,
        refType: 'level_submission',
        refId: subId,
        link: 'levels',
      });
    }
    const staffRows = notifyIds.length
      ? db.prepare(`SELECT * FROM members WHERE id IN (${notifyIds.map(() => '?').join(',')})`).all(...notifyIds)
      : [];
    triggerEmailRule('level_submitted', subId, staffRows, { member: user.name, title: level.title });
    invalidateBadges();
    recordAudit(user.name, `提交关卡作品「${level.title}」`, user.id);
    return ok(res, { id: subId });
  }

  if (act === 'review' && req.method === 'POST') {
    requirePerm(user, 'action:level.review', '没有关卡审核权限');
    const body = await readJsonBody(req);
    const memberId = String(body.memberId || '').trim();
    const decision = String(body.decision || '');
    const opinion = String(body.opinion || '').trim().slice(0, 1000);
    const featured = body.featured ? 1 : 0;
    if (!['pass', 'reject'].includes(decision)) throw new HttpError(400, '无效的审核结果');
    if (memberId === user.id && !user.isSuperadmin) throw new HttpError(403, '不能审核自己的提交');

    const sub = body.recordId
      ? db.prepare('SELECT * FROM level_submissions WHERE id = ?').get(String(body.recordId))
      : db.prepare('SELECT * FROM level_submissions WHERE level_id = ? AND member_id = ?').get(lid, memberId);
    if (!sub) throw new HttpError(404, '未找到对应的关卡提交记录');

    const now = nowIso();
    if (decision === 'reject') {
      db.prepare("UPDATE level_submissions SET status='rejected', opinion=?, reviewer_id=?, reviewed_at=? WHERE id=?").run(
        opinion,
        user.id,
        now,
        sub.id,
      );
      createNotification({
        memberId: sub.member_id,
        kind: 'level_rejected',
        title: `关卡「${level.title}」作品被退回`,
        body: opinion,
        refType: 'level',
        refId: lid,
        link: 'levels',
      });
    } else {
      const limit = Number(level.score_limit || 100);
      const score = Math.max(0, Math.min(limit, Math.round(Number(body.score ?? limit))));
      const ratio = score / Math.max(1, limit);
      const stars = ratio >= 0.95 ? 3 : ratio >= 0.8 ? 2 : 1;
      const priorPassed = db
        .prepare("SELECT COUNT(*) AS c FROM level_submissions WHERE level_id = ? AND status IN ('passed','done') AND id != ?")
        .get(lid, sub.id).c;
      const firstPass = priorPassed === 0 ? 1 : 0;

      db.prepare(
        "UPDATE level_submissions SET status='passed', score=?, stars=?, featured=?, first_pass=?, opinion=?, reviewer_id=?, reviewed_at=? WHERE id=?",
      ).run(score, stars, featured, firstPass, opinion, user.id, now, sub.id);

      // Update member exp & points
      const expGain = score + stars * 15 + (firstPass ? 30 : 0);
      db.prepare('UPDATE members SET exp = exp + ?, updated = ? WHERE id = ?').run(expGain, now, sub.member_id);
      awardPointsByRule('level_score', sub.member_id, {
        multiplier: ratio,
        reason: `通关技能关卡：${level.title}（${score}分）`,
        refId: sub.id,
        actorId: user.id,
      });
      if (firstPass) {
        awardPointsByRule('level_first_bonus', sub.member_id, {
          reason: `首通奖励：${level.title}`,
          refId: sub.id,
          actorId: user.id,
        });
      }
      createNotification({
        memberId: sub.member_id,
        kind: 'level_passed',
        title: `恭喜通关「${level.title}」（${score}分 · ${stars}星）`,
        body: opinion,
        refType: 'level',
        refId: lid,
        link: 'levels',
      });
    }
    invalidateBadges();
    recordAudit(user.name, `审核关卡「${level.title}」作品（${decision === 'pass' ? '通过' : '退回'}）`, user.id);
    return ok(res, { ok: true });
  }

  if (act === 'tasks' && req.method === 'POST') {
    requirePerm(user, 'action:level.manage', '没有关联关卡任务权限');
    const body = await readJsonBody(req);
    const taskId = String(body.taskId || '').trim();
    if (!taskId) throw new HttpError(400, '请选择要关联的任务');
    const cur = parseJsonSafe(level.tasks_link, []);
    if (!cur.includes(taskId)) cur.push(taskId);
    db.prepare('UPDATE levels SET tasks_link = ? WHERE id = ?').run(JSON.stringify(cur), lid);
    return ok(res, { ok: true });
  }

  if (act === 'reviewers' && req.method === 'POST') {
    requirePerm(user, 'action:level.manage', '没有指定关卡审核人权限');
    const body = await readJsonBody(req);
    const mid = String(body.memberId || '').trim();
    const m = db.prepare('SELECT id, name FROM members WHERE id = ?').get(mid);
    if (!m) throw new HttpError(404, '成员不存在');
    const cur = parseJsonSafe(level.reviewers, []);
    if (!cur.some((r) => (r.memberId || r.id) === mid)) cur.push({ memberId: m.id, name: m.name });
    db.prepare('UPDATE levels SET reviewers = ? WHERE id = ?').run(JSON.stringify(cur), lid);
    return ok(res, { ok: true });
  }

  return false;
}
