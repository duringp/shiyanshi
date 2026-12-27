import {
  createNotification,
  parseJsonSafe,
  recordAudit,
  requireAnyPerm,
  requirePerm,
  requireUser,
} from '../auth.mjs';
import {
  ALL_NAV_ITEMS,
  bumpAccessRevision,
  DEFAULT_REMINDER_AUTO_RULES,
  getDb,
  getKv,
  nowIso,
  PERMISSION_GROUPS,
  setKv,
  uid,
} from '../db.mjs';
import { HttpError, ok, readBody, readJsonBody, saveMediaFile } from '../http.mjs';
import { triggerEmailRule } from '../mailer.mjs';
import { broadcastAccessRefresh, invalidateBadges } from '../push.mjs';
import { isAnnouncementVisibleTo, isUpdateVisibleTo } from '../workspace.mjs';

const REMINDER_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf', '.zip', '.txt'];
const REMINDER_KINDS = {
  profile_incomplete: '资料未完善',
  task_due: '任务即将截止',
  loan_overdue: '设备借用逾期',
  level_open: '指定关卡未通关',
  post: '阅读指定社区帖子',
};

function buildPermissionsMeta(user) {
  const db = getDb();
  const roleRows = db.prepare('SELECT * FROM roles ORDER BY builtin DESC, code ASC').all();
  const members = db.prepare('SELECT role, roles FROM members WHERE removed = 0').all();
  const countByRole = new Map();
  for (const m of members) {
    const set = new Set([m.role, ...parseJsonSafe(m.roles, [])]);
    for (const c of set) countByRole.set(c, (countByRole.get(c) || 0) + 1);
  }
  return {
    isSuperadmin: user.isSuperadmin,
    canEditMatrix: user.isSuperadmin || user.can('action:manage.permissions'),
    canEditRoles: user.isSuperadmin || user.can('action:manage.permissions'),
    canOverride: user.isSuperadmin || user.can('action:manage.override'),
    inactiveKeys: [],
    reservedKeys: ['action:manage.permissions'],
    groups: PERMISSION_GROUPS,
    roles: roleRows.map((r) => ({
      code: r.code,
      name: r.name,
      builtin: Boolean(r.builtin),
      superadmin: Boolean(r.superadmin),
      revision: Number(r.revision || 1),
      memberCount: countByRole.get(r.code) || 0,
      permissions: parseJsonSafe(r.permissions, []),
    })),
  };
}

function resolveReminderTargets(payload) {
  const db = getDb();
  const members = db.prepare('SELECT * FROM members WHERE active = 1 AND removed = 0').all();
  const groups = db.prepare('SELECT id, members FROM groups').all();
  const groupMap = new Map(groups.map((g) => [g.id, new Set(parseJsonSafe(g.members, []))]));

  const roles = new Set(Array.isArray(payload.roles) ? payload.roles : []);
  const groupIds = Array.isArray(payload.groupIds) ? payload.groupIds : [];
  const memberIds = new Set(Array.isArray(payload.memberIds) ? payload.memberIds : []);
  const excludeIds = new Set(Array.isArray(payload.excludeIds) ? payload.excludeIds : []);

  return members.filter((m) => {
    if (excludeIds.has(m.id)) return false;
    if (payload.all) return true;
    if (memberIds.has(m.id)) return true;
    if (roles.has(m.role)) return true;
    for (const gid of groupIds) {
      if (groupMap.get(gid)?.has(m.id)) return true;
    }
    return false;
  });
}

function interpolateReminder(text, member) {
  const db = getDb();
  const passed = db.prepare("SELECT COUNT(*) AS c FROM level_submissions WHERE member_id = ? AND status IN ('passed','done')").get(member.id).c;
  const assess = db.prepare('SELECT deadline FROM assessments WHERE member_id = ? ORDER BY created DESC LIMIT 1').get(member.id);
  const daysLeft = assess?.deadline ? Math.max(0, Math.ceil((Date.parse(assess.deadline) - Date.now()) / 86400000)) : 0;
  return String(text || '')
    .replace(/\{姓名\}/g, member.name || '')
    .replace(/\{剩余天数\}/g, String(daysLeft))
    .replace(/\{已通过关卡数\}/g, String(passed))
    .replace(/\{事项\}/g, '待办事项');
}

function serializeReminderForUser(rem, delivery, member) {
  const attachments = parseJsonSafe(rem.attachments, []);
  const item = {
    id: rem.id,
    title: interpolateReminder(rem.title, member),
    body: interpolateReminder(rem.body, member),
    kind: rem.kind,
    priority: rem.priority,
    status: delivery?.status || 'pending',
    condition: rem.condition || '',
    target: rem.target || '',
    buttonLabel: rem.button_label || '',
    publishedAt: rem.published_at || rem.created,
    expiresAt: rem.expires_at || null,
    readAt: delivery?.read_at || null,
    confirmedAt: delivery?.confirmed_at || null,
    completedAt: delivery?.completed_at || null,
    test: Boolean(rem.test),
    attachments,
    business: null,
  };
  if (rem.condition === 'post' && rem.ref_id) {
    item.business = { refType: 'forum', refId: rem.ref_id, label: '查看帖子' };
  } else if (rem.condition === 'level_open' && rem.ref_id) {
    item.business = { refType: 'level', refId: rem.ref_id, levelId: rem.ref_id, label: '前往关卡' };
  } else if (rem.condition === 'profile_incomplete') {
    item.business = { view: 'profile', label: '去完善资料' };
  }
  return item;
}

function syncReminderDeliveries(reminderId, payload) {
  const db = getDb();
  const targets = resolveReminderTargets(payload);
  const stmt = db.prepare(
    "INSERT OR IGNORE INTO reminder_deliveries (reminder_id, member_id, status, show_count, mail_status) VALUES (?, ?, 'pending', 0, ?)",
  );
  for (const m of targets) {
    stmt.run(reminderId, m.id, payload.email ? 'queued' : 'disabled');
  }
  return targets;
}

export async function handleAdminRoutes(req, res, url, path) {
  const db = getDb();

  // ── PERMISSIONS & NAV ─────────────────────────────────────────────────
  if (path === '/permissions/meta' && req.method === 'GET') {
    const user = requireUser(req);
    requireAnyPerm(user, ['page:permissions', 'action:manage.permissions'], '没有查看权限矩阵权限');
    return ok(res, buildPermissionsMeta(user));
  }

  if (path === '/permissions/grant' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:manage.permissions', '没有修改权限矩阵权限');
    const body = await readJsonBody(req);
    const updates = Array.isArray(body.roles) ? body.roles : [];
    for (const item of updates) {
      const existing = db.prepare('SELECT * FROM roles WHERE code = ?').get(String(item.code || ''));
      if (!existing) throw new HttpError(404, `角色 ${item.code} 不存在`);
      if (existing.superadmin) continue;
      if (item.revision !== undefined && Number(item.revision) !== Number(existing.revision)) {
        throw new HttpError(409, `角色「${existing.name}」已被他人修改，请刷新后重试`);
      }
      db.prepare('UPDATE roles SET permissions = ?, revision = revision + 1 WHERE code = ?').run(
        JSON.stringify(Array.isArray(item.permissions) ? item.permissions : []),
        existing.code,
      );
    }
    bumpAccessRevision();
    broadcastAccessRefresh();
    recordAudit(user.name, '更新角色权限矩阵', user.id);
    return ok(res, buildPermissionsMeta(user));
  }

  if (path === '/permissions/roles' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:manage.permissions', '没有创建角色权限');
    const body = await readJsonBody(req);
    const code = String(body.code || '').trim();
    const name = String(body.name || '').trim().slice(0, 40);
    if (!/^[a-z0-9_-]{2,32}$/.test(code)) throw new HttpError(400, '角色代码须为 2–32 位小写字母、数字、下划线或短横线');
    if (!name) throw new HttpError(400, '请输入角色名称');
    if (db.prepare('SELECT 1 FROM roles WHERE code = ?').get(code)) throw new HttpError(409, '角色代码已存在');
    db.prepare("INSERT INTO roles (code, name, builtin, superadmin, permissions, revision) VALUES (?, ?, 0, 0, '[]', 1)").run(code, name);
    bumpAccessRevision();
    recordAudit(user.name, `创建自定义角色「${name}」（${code}）`, user.id);
    return ok(res, { code, name });
  }

  const roleRen = /^\/permissions\/roles\/([^/]+)\/rename$/.exec(path);
  if (roleRen && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:manage.permissions', '没有重命名角色权限');
    const code = decodeURIComponent(roleRen[1]);
    const existing = db.prepare('SELECT * FROM roles WHERE code = ?').get(code);
    if (!existing) throw new HttpError(404, '角色不存在');
    const body = await readJsonBody(req);
    if (body.revision !== undefined && Number(body.revision) !== Number(existing.revision)) {
      throw new HttpError(409, '角色已被修改，请刷新后重试');
    }
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) throw new HttpError(400, '角色名称不能为空');
    db.prepare('UPDATE roles SET name = ?, revision = revision + 1 WHERE code = ?').run(name, code);
    bumpAccessRevision();
    return ok(res, { ok: true });
  }

  const roleDel = /^\/permissions\/roles\/([^/]+)$/.exec(path);
  if (roleDel && req.method === 'DELETE') {
    const user = requireUser(req);
    requirePerm(user, 'action:manage.permissions', '没有删除角色权限');
    const code = decodeURIComponent(roleDel[1]);
    const existing = db.prepare('SELECT * FROM roles WHERE code = ?').get(code);
    if (!existing) throw new HttpError(404, '角色不存在');
    if (existing.builtin || existing.superadmin) throw new HttpError(400, '内置角色不能删除');
    const body = await readJsonBody(req);
    if (body.revision !== undefined && Number(body.revision) !== Number(existing.revision)) {
      throw new HttpError(409, '角色已被修改，请刷新后重试');
    }
    const members = db.prepare('SELECT role, roles FROM members WHERE removed = 0').all();
    if (members.some((m) => m.role === code || parseJsonSafe(m.roles, []).includes(code))) {
      throw new HttpError(400, '仍有成员正在使用该角色，无法删除');
    }
    db.prepare('DELETE FROM roles WHERE code = ?').run(code);
    bumpAccessRevision();
    return ok(res, { ok: true });
  }

  const memPermGet = /^\/permissions\/members\/([^/]+)$/.exec(path);
  if (memPermGet && req.method === 'GET') {
    const user = requireUser(req);
    requireAnyPerm(user, ['action:manage.override', 'action:manage.permissions'], '没有查看成员权限特例权限');
    const mid = decodeURIComponent(memPermGet[1]);
    const m = db.prepare('SELECT * FROM members WHERE id = ?').get(mid);
    if (!m) throw new HttpError(404, '成员不存在');
    const roles = parseJsonSafe(m.roles, [m.role]);
    return ok(res, {
      isSuperadmin: roles.includes('superadmin'),
      baseRole: m.role,
      roles,
      allowed: parseJsonSafe(m.allowed_perms, []),
      denied: parseJsonSafe(m.denied_perms, []),
      revision: Number(m.perm_revision || 1),
    });
  }

  const memPermSet = /^\/permissions\/members\/([^/]+)\/grant$/.exec(path);
  if (memPermSet && req.method === 'POST') {
    const user = requireUser(req);
    requireAnyPerm(user, ['action:manage.override', 'action:manage.permissions'], '没有修改成员权限特例权限');
    const mid = decodeURIComponent(memPermSet[1]);
    const m = db.prepare('SELECT * FROM members WHERE id = ?').get(mid);
    if (!m) throw new HttpError(404, '成员不存在');
    const body = await readJsonBody(req);
    if (body.revision !== undefined && Number(body.revision) !== Number(m.perm_revision || 1)) {
      throw new HttpError(409, '成员权限已被修改，请刷新后重试');
    }
    const roles = Array.isArray(body.roles) && body.roles.length ? [...new Set(body.roles.map(String))] : parseJsonSafe(m.roles, [m.role]);
    const allowed = Array.isArray(body.allowed) ? [...new Set(body.allowed.map(String))] : [];
    const denied = Array.isArray(body.denied) ? [...new Set(body.denied.map(String))] : [];
    const baseRole = roles.find((r) => ['teacher', 'manager', 'member', 'assess'].includes(r)) || m.role;
    db.prepare('UPDATE members SET role=?, roles=?, allowed_perms=?, denied_perms=?, perm_revision=perm_revision+1, updated=? WHERE id=?').run(
      baseRole, JSON.stringify(roles), JSON.stringify(allowed), JSON.stringify(denied), nowIso(), mid,
    );
    bumpAccessRevision();
    broadcastAccessRefresh([mid]);
    recordAudit(user.name, `更新成员 ${m.name} 权限特例`, user.id);
    return ok(res, { ok: true });
  }

  if (path === '/nav' && req.method === 'GET') {
    const user = requireUser(req);
    if (!user.isSuperadmin && !user.can('action:manage.permissions')) throw new HttpError(403, '仅系统管理员可维护导航');
    const navCfg = getKv('nav_admin', { revision: 1, items: ALL_NAV_ITEMS.map((n, i) => ({ ...n, order: i + 1 })) });
    const rev = Number(navCfg.revision || 1);
    return ok(
      res,
      (navCfg.items || ALL_NAV_ITEMS).map((item, idx) => ({
        ...item,
        order: Number(item.order ?? idx + 1),
        enabled: item.enabled !== false,
        revision: rev,
      })),
    );
  }

  if (path === '/nav/save' && req.method === 'POST') {
    const user = requireUser(req);
    if (!user.isSuperadmin && !user.can('action:manage.permissions')) throw new HttpError(403, '仅系统管理员可维护导航');
    const body = await readJsonBody(req);
    const cur = getKv('nav_admin', { revision: 1, items: ALL_NAV_ITEMS });
    if (body.revision !== undefined && Number(body.revision) !== Number(cur.revision || 1)) {
      throw new HttpError(409, '导航配置已被他人更新，请刷新后重试');
    }
    const nextRev = Number(cur.revision || 1) + 1;
    const items = (Array.isArray(body.items) ? body.items : []).map((it, idx) => ({
      id: String(it.id),
      label: String(it.label || it.id).trim().slice(0, 30),
      icon: String(it.icon || ''),
      permission: String(it.permission || ''),
      param: String(it.param || ''),
      order: Number(it.order ?? idx + 1),
      enabled: it.enabled !== false,
      revision: nextRev,
    }));
    setKv('nav_admin', { revision: nextRev, items });
    bumpAccessRevision();
    broadcastAccessRefresh();
    recordAudit(user.name, '更新平台动态导航配置', user.id);
    return ok(res, { items });
  }

  // ── ANNOUNCEMENTS ─────────────────────────────────────────────────────
  if (path === '/announcements' && req.method === 'GET') {
    const user = requireUser(req);
    const pageNum = Math.max(1, Number(url.searchParams.get('page') || 1));
    const pageSize = Math.min(50, Math.max(1, Number(url.searchParams.get('pageSize') || 20)));
    const groups = db.prepare('SELECT id, members FROM groups').all();
    const userGroups = new Set(groups.filter((g) => parseJsonSafe(g.members, []).includes(user.id)).map((g) => g.id));
    const rows = db
      .prepare('SELECT * FROM announcements WHERE active = 1 ORDER BY pinned DESC, created DESC')
      .all()
      .filter((a) => isAnnouncementVisibleTo(a, user, userGroups));
    const slice = rows.slice((pageNum - 1) * pageSize, pageNum * pageSize);
    return ok(res, {
      announcements: slice.map((a) => ({ id: a.id, title: a.title, author: a.author_name, created: a.created })),
      total: rows.length,
      page: pageNum,
    });
  }

  if (path === '/announcements/create' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:announcement.create', '没有发布公告权限');
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    const content = String(body.content || '').trim();
    if (!title || title.length > 80) throw new HttpError(400, '公告标题须为 1–80 字');
    if (!content || content.length > 5000) throw new HttpError(400, '公告内容须为 1–5000 字');
    const scope = ['all', 'group', 'members'].includes(body.scope) ? body.scope : 'all';
    const groupId = scope === 'group' ? String(body.groupId || '') : '';
    const memberIds = scope === 'members' && Array.isArray(body.memberIds) ? body.memberIds.map(String) : [];
    const id = uid('ANN');
    const now = nowIso();
    db.prepare(
      `INSERT INTO announcements (id, title, content, author_id, author_name, pinned, active, scope, group_id, member_ids, reads, created)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
    ).run(id, title, content, user.id, user.name, body.pinned ? 1 : 0, scope, groupId, JSON.stringify(memberIds), JSON.stringify([user.id]), now);

    // Notify recipients
    let recipients = db.prepare('SELECT * FROM members WHERE active = 1 AND removed = 0').all();
    if (scope === 'group' && groupId) {
      const g = db.prepare('SELECT members FROM groups WHERE id = ?').get(groupId);
      const set = new Set(parseJsonSafe(g?.members, []));
      recipients = recipients.filter((m) => set.has(m.id));
    } else if (scope === 'members') {
      const set = new Set(memberIds);
      recipients = recipients.filter((m) => set.has(m.id));
    }
    for (const m of recipients) {
      if (m.id === user.id) continue;
      createNotification({
        memberId: m.id,
        kind: 'announcement_published',
        title: `新公告：${title}`,
        body: content.slice(0, 120),
        refType: 'announcement',
        refId: id,
        link: 'dashboard',
      });
    }
    triggerEmailRule('announcement_published', id, recipients, { title, content });
    invalidateBadges();
    recordAudit(user.name, `发布公告「${title}」`, user.id);
    return ok(res, { id });
  }

  const annMatch = /^\/announcements\/([^/]+)(?:\/(read|update))?$/.exec(path);
  if (annMatch) {
    const user = requireUser(req);
    const aid = decodeURIComponent(annMatch[1]);
    const act = annMatch[2] || '';
    const a = db.prepare('SELECT * FROM announcements WHERE id = ?').get(aid);
    if (!a) throw new HttpError(404, '公告不存在');

    if (!act && req.method === 'GET') {
      const reads = parseJsonSafe(a.reads, []);
      if (!reads.includes(user.id)) {
        reads.push(user.id);
        db.prepare('UPDATE announcements SET reads = ? WHERE id = ?').run(JSON.stringify(reads), aid);
      }
      return ok(res, {
        announcement: { id: a.id, title: a.title, content: a.content, author: a.author_name, created: a.created, read: true },
      });
    }

    if (act === 'read' && req.method === 'POST') {
      const reads = parseJsonSafe(a.reads, []);
      if (!reads.includes(user.id)) {
        reads.push(user.id);
        db.prepare('UPDATE announcements SET reads = ? WHERE id = ?').run(JSON.stringify(reads), aid);
      }
      invalidateBadges([user.id]);
      return ok(res, { ok: true });
    }

    if (act === 'update' && req.method === 'POST') {
      requireAnyPerm(user, ['action:announcement.update', 'action:announcement.create'], '没有修改公告权限');
      const body = await readJsonBody(req);
      if (Object.keys(body).length === 1 && body.active !== undefined) {
        db.prepare('UPDATE announcements SET active = ? WHERE id = ?').run(body.active ? 1 : 0, aid);
      } else {
        const title = String(body.title ?? a.title).trim().slice(0, 80);
        const content = String(body.content ?? a.content).trim().slice(0, 5000);
        const pinned = body.pinned !== undefined ? (body.pinned ? 1 : 0) : a.pinned;
        const scope = body.scope || a.scope;
        const groupId = scope === 'group' ? String(body.groupId ?? a.group_id) : '';
        const memberIds = scope === 'members' ? JSON.stringify(Array.isArray(body.memberIds) ? body.memberIds : parseJsonSafe(a.member_ids, [])) : '[]';
        db.prepare('UPDATE announcements SET title=?, content=?, pinned=?, scope=?, group_id=?, member_ids=? WHERE id=?').run(
          title, content, pinned, scope, groupId, memberIds, aid,
        );
      }
      invalidateBadges();
      recordAudit(user.name, `更新公告「${a.title}」`, user.id);
      return ok(res, { ok: true });
    }
  }

  // ── GROUPS ────────────────────────────────────────────────────────────
  if (path === '/groups/create' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:group.manage', '没有创建小组权限');
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) throw new HttpError(400, '请输入小组名称');
    const capacity = Math.max(1, Math.min(200, Math.round(Number(body.capacity || 20))));
    const leaderId = String(body.leaderId || '').trim();
    const note = String(body.note || '').trim().slice(0, 300);
    const id = uid('G');
    const members = leaderId ? [leaderId] : [];
    db.prepare('INSERT INTO groups (id, name, capacity, leader_id, members, note, created) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      id, name, capacity, leaderId, JSON.stringify(members), note, nowIso(),
    );
    recordAudit(user.name, `创建小组「${name}」`, user.id);
    return ok(res, { id });
  }

  const grpMatch = /^\/groups\/([^/]+)\/(update|members|delete)$/.exec(path);
  if (grpMatch && req.method === 'POST') {
    const user = requireUser(req);
    const gid = decodeURIComponent(grpMatch[1]);
    const act = grpMatch[2];
    const g = db.prepare('SELECT * FROM groups WHERE id = ?').get(gid);
    if (!g) throw new HttpError(404, '小组不存在');

    if (act === 'update') {
      requirePerm(user, 'action:group.manage', '没有编辑小组权限');
      const body = await readJsonBody(req);
      const name = String(body.name ?? g.name).trim().slice(0, 40);
      if (!name) throw new HttpError(400, '小组名称不能为空');
      const capacity = Math.max(1, Math.min(200, Math.round(Number(body.capacity ?? g.capacity))));
      const leaderId = String(body.leaderId ?? g.leader_id).trim();
      const note = String(body.note ?? g.note).trim().slice(0, 300);
      db.prepare('UPDATE groups SET name=?, capacity=?, leader_id=?, note=? WHERE id=?').run(name, capacity, leaderId, note, gid);
      recordAudit(user.name, `更新小组「${name}」`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'members') {
      requireAnyPerm(user, ['action:group.members', 'action:group.manage'], '没有维护小组成员权限');
      const body = await readJsonBody(req);
      const ids = [...new Set((Array.isArray(body.memberIds) ? body.memberIds : []).map(String))];
      if (ids.length > Number(g.capacity || 20)) throw new HttpError(400, `成员人数超过上限（${g.capacity}人）`);
      db.prepare('UPDATE groups SET members = ? WHERE id = ?').run(JSON.stringify(ids), gid);
      recordAudit(user.name, `调整小组「${g.name}」成员（${ids.length}人）`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'delete') {
      requirePerm(user, 'action:group.manage', '没有删除小组权限');
      db.prepare('DELETE FROM groups WHERE id = ?').run(gid);
      recordAudit(user.name, `删除小组「${g.name}」`, user.id);
      return ok(res, { ok: true });
    }
  }

  // ── PLATFORM UPDATES ──────────────────────────────────────────────────
  if (path === '/updates' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'action:announcement.create', '没有查看更新管理权限');
    const items = db.prepare('SELECT * FROM platform_updates ORDER BY created DESC').all().map((u) => ({
      id: u.id,
      title: u.title,
      body: u.body,
      kind: u.kind,
      target: u.target,
      status: u.status,
      scope: u.scope,
      groupId: u.group_id,
      memberIds: parseJsonSafe(u.member_ids, []),
      publishAt: u.publish_at,
      publishedAt: u.published_at,
    }));
    return ok(res, { items });
  }

  if (path === '/updates' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:announcement.create', '没有创建平台更新权限');
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim().slice(0, 80);
    const content = String(body.body || '').trim().slice(0, 4000);
    if (!title || !content) throw new HttpError(400, '请填写更新标题和内容');
    const kind = ['feature', 'improvement', 'fix'].includes(body.kind) ? body.kind : 'feature';
    const target = String(body.target || '').trim();
    const scope = ['all', 'group', 'members'].includes(body.scope) ? body.scope : 'all';
    const mode = ['draft', 'now', 'scheduled'].includes(body.mode) ? body.mode : 'draft';
    const status = mode === 'now' ? 'published' : mode === 'scheduled' ? 'scheduled' : 'draft';
    const now = nowIso();
    const id = uid('UPD');

    db.prepare(
      `INSERT INTO platform_updates (id, title, body, kind, target, status, scope, group_id, member_ids, publish_at, published_at, created)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, title, content, kind, target, status, scope,
      scope === 'group' ? String(body.groupId || '') : '',
      JSON.stringify(scope === 'members' && Array.isArray(body.memberIds) ? body.memberIds : []),
      mode === 'scheduled' ? body.publishAt || null : null,
      status === 'published' ? now : null,
      now,
    );

    if (status === 'published') {
      const members = db.prepare('SELECT id FROM members WHERE active = 1 AND removed = 0').all();
      for (const m of members) {
        createNotification({
          memberId: m.id,
          kind: 'platform_update',
          title: `平台更新：${title}`,
          body: content.slice(0, 120),
          refType: 'update',
          refId: id,
          link: target || 'dashboard',
        });
      }
      invalidateBadges();
    }
    recordAudit(user.name, `创建平台更新「${title}」（${status}）`, user.id);
    return ok(res, { id });
  }

  if (path === '/updates/shown' && req.method === 'POST') {
    const user = requireUser(req);
    const body = await readJsonBody(req);
    const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
    const claimed = [];
    for (const id of ids) {
      const existing = db.prepare('SELECT shown, read_at FROM platform_update_reads WHERE update_id = ? AND member_id = ?').get(id, user.id);
      if (!existing || (!existing.shown && !existing.read_at)) {
        db.prepare(
          'INSERT INTO platform_update_reads (update_id, member_id, shown) VALUES (?, ?, 1) ON CONFLICT(update_id, member_id) DO UPDATE SET shown = 1',
        ).run(id, user.id);
        claimed.push(id);
      }
    }
    return ok(res, { ids: claimed });
  }

  const updMatch = /^\/updates\/([^/]+)(?:\/(read|visit|withdraw|stats))?$/.exec(path);
  if (updMatch) {
    const user = requireUser(req);
    const id = decodeURIComponent(updMatch[1]);
    const act = updMatch[2] || '';
    const u = db.prepare('SELECT * FROM platform_updates WHERE id = ?').get(id);
    if (!u) throw new HttpError(404, '更新记录不存在');

    if (!act && req.method === 'GET') {
      return ok(res, {
        item: { id: u.id, title: u.title, body: u.body, kind: u.kind, target: u.target, publishedAt: u.published_at || u.created },
      });
    }

    if (!act && req.method === 'PATCH') {
      requirePerm(user, 'action:announcement.create', '没有编辑更新权限');
      const body = await readJsonBody(req);
      const mode = body.mode || u.status;
      const status = mode === 'now' ? 'published' : mode === 'scheduled' ? 'scheduled' : 'draft';
      const now = nowIso();
      db.prepare(
        'UPDATE platform_updates SET title=?, body=?, kind=?, target=?, status=?, scope=?, group_id=?, member_ids=?, publish_at=?, published_at=COALESCE(published_at, ?) WHERE id=?',
      ).run(
        String(body.title ?? u.title).trim().slice(0, 80),
        String(body.body ?? u.body).trim().slice(0, 4000),
        body.kind || u.kind,
        body.target ?? u.target,
        status,
        body.scope || u.scope,
        body.scope === 'group' ? String(body.groupId || '') : '',
        JSON.stringify(body.scope === 'members' && Array.isArray(body.memberIds) ? body.memberIds : []),
        mode === 'scheduled' ? body.publishAt || null : null,
        status === 'published' ? now : null,
        id,
      );
      invalidateBadges();
      return ok(res, { ok: true });
    }

    if (act === 'read' && req.method === 'POST') {
      const now = nowIso();
      db.prepare(
        'INSERT INTO platform_update_reads (update_id, member_id, shown, read_at) VALUES (?, ?, 1, ?) ON CONFLICT(update_id, member_id) DO UPDATE SET shown=1, read_at=COALESCE(read_at, excluded.read_at)',
      ).run(id, user.id, now);
      invalidateBadges([user.id]);
      return ok(res, { ok: true });
    }

    if (act === 'visit' && req.method === 'POST') {
      const now = nowIso();
      db.prepare(
        'INSERT INTO platform_update_reads (update_id, member_id, shown, read_at, visited_at) VALUES (?, ?, 1, ?, ?) ON CONFLICT(update_id, member_id) DO UPDATE SET shown=1, read_at=COALESCE(read_at, excluded.read_at), visited_at=excluded.visited_at',
      ).run(id, user.id, now, now);
      invalidateBadges([user.id]);
      return ok(res, { ok: true });
    }

    if (act === 'withdraw' && req.method === 'POST') {
      requirePerm(user, 'action:announcement.create', '没有撤回更新权限');
      db.prepare("UPDATE platform_updates SET status = 'withdrawn' WHERE id = ?").run(id);
      invalidateBadges();
      return ok(res, { ok: true });
    }

    if (act === 'stats' && req.method === 'GET') {
      requirePerm(user, 'action:announcement.create', '没有查看统计权限');
      const members = db.prepare('SELECT id, name, grp FROM members WHERE active = 1 AND removed = 0').all();
      const groups = db.prepare('SELECT id, members FROM groups').all();
      const reads = new Map(db.prepare('SELECT * FROM platform_update_reads WHERE update_id = ?').all(id).map((r) => [r.member_id, r]));
      const targets = members.filter((m) => {
        const ug = new Set(groups.filter((g) => parseJsonSafe(g.members, []).includes(m.id)).map((g) => g.id));
        return isUpdateVisibleTo({ ...u, status: 'published' }, { id: m.id }, ug);
      });
      const readCount = targets.filter((m) => reads.get(m.id)?.read_at).length;
      const visits = targets.filter((m) => reads.get(m.id)?.visited_at).length;
      const unreadMembers = targets.filter((m) => !reads.get(m.id)?.read_at).map((m) => ({ id: m.id, name: m.name, group: m.grp || '' }));
      return ok(res, {
        total: targets.length,
        read: u.kind === 'fix' ? null : readCount,
        visits,
        unreadMembers,
      });
    }
  }

  // ── LOGIN REMINDERS (USER + ADMIN) ────────────────────────────────────
  if (path === '/reminders' && req.method === 'GET') {
    const user = requireUser(req);
    const now = nowIso();
    const rows = db
      .prepare(
        `SELECT r.*, d.status AS d_status, d.shown_at, d.show_count, d.read_at, d.visited_at, d.confirmed_at, d.completed_at
         FROM reminder_deliveries d JOIN login_reminders r ON r.id = d.reminder_id
         WHERE d.member_id = ? AND r.status = 'published' AND (r.expires_at IS NULL OR r.expires_at > ?)
         ORDER BY r.published_at DESC`,
      )
      .all(user.id, now);
    const items = rows.map((r) => serializeReminderForUser(r, { status: r.d_status, read_at: r.read_at, confirmed_at: r.confirmed_at, completed_at: r.completed_at }, user));
    const pending = items.filter((i) => i.status === 'pending').length;
    const unread = items.filter((i) => !i.readAt && i.status === 'pending').length;
    return ok(res, { version: `${pending}:${unread}`, pending, unread, items });
  }

  if (path === '/reminders/claim' && req.method === 'POST') {
    const user = requireUser(req);
    const now = nowIso();
    const rows = db
      .prepare(
        `SELECT r.*, d.status AS d_status, d.shown_at, d.show_count, d.read_at, d.visited_at, d.confirmed_at, d.completed_at
         FROM reminder_deliveries d JOIN login_reminders r ON r.id = d.reminder_id
         WHERE d.member_id = ? AND d.status = 'pending' AND r.status = 'published'
           AND (r.expires_at IS NULL OR r.expires_at > ?)
           AND d.show_count < r.max_shows
         ORDER BY CASE r.priority WHEN 'urgent' THEN 0 WHEN 'important' THEN 1 ELSE 2 END, r.published_at DESC`,
      )
      .all(user.id, now);
    const toShow = rows.slice(0, 3);
    for (const r of toShow) {
      db.prepare('UPDATE reminder_deliveries SET shown_at = ?, show_count = show_count + 1 WHERE reminder_id = ? AND member_id = ?').run(
        now, r.id, user.id,
      );
    }
    const items = toShow.map((r) => serializeReminderForUser(r, { status: r.d_status, read_at: r.read_at, confirmed_at: r.confirmed_at, completed_at: r.completed_at }, user));
    return ok(res, { version: `${rows.length}:${items.length}`, pending: rows.length, more: Math.max(0, rows.length - items.length), items });
  }

  if (path === '/reminders/dismiss' && req.method === 'POST') {
    requireUser(req);
    return ok(res, { ok: true });
  }

  // Admin reminder routes
  if (path === '/reminders/admin' && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'action:announcement.create', '没有管理登录提醒权限');
    const groups = db.prepare('SELECT id, name FROM groups ORDER BY created ASC').all();
    const people = db.prepare('SELECT id, name, grp AS "group", number FROM members WHERE active = 1 AND removed = 0 ORDER BY joined ASC').all();
    const levels = db.prepare("SELECT id, title FROM levels WHERE status = 'open'").all();
    const posts = db.prepare("SELECT id, title FROM forum_posts WHERE state = 'published' ORDER BY created DESC LIMIT 30").all();
    const items = db.prepare('SELECT * FROM login_reminders ORDER BY created DESC').all().map((r) => ({
      id: r.id,
      revision: Number(r.revision || 1),
      title: r.title,
      body: r.body,
      kind: r.kind,
      priority: r.priority,
      status: r.status,
      all: Boolean(r.is_all),
      roles: parseJsonSafe(r.roles, []),
      groupIds: parseJsonSafe(r.group_ids, []),
      memberIds: parseJsonSafe(r.member_ids, []),
      excludeIds: parseJsonSafe(r.exclude_ids, []),
      condition: r.condition,
      refId: r.ref_id,
      target: r.target,
      buttonLabel: r.button_label,
      frequency: r.frequency,
      maxShows: Number(r.max_shows || 3),
      publishAt: r.publish_at,
      publishedAt: r.published_at,
      expiresAt: r.expires_at,
      email: Boolean(r.email),
      attachments: parseJsonSafe(r.attachments, []),
      test: Boolean(r.test),
      created: r.created,
    }));
    return ok(res, {
      canUrgent: user.isSuperadmin || user.role === 'teacher',
      canEmail: user.can('action:email.manage') || user.isSuperadmin,
      kinds: REMINDER_KINDS,
      choices: { level_open: levels, post: posts.map((p) => ({ id: p.id, title: p.title || p.id })) },
      groups,
      people,
      rules: getKv('reminder_auto_rules', DEFAULT_REMINDER_AUTO_RULES),
      items,
    });
  }

  if (path === '/reminders/admin/rules' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:announcement.create', '没有维护提醒规则权限');
    const body = await readJsonBody(req);
    const cur = getKv('reminder_auto_rules', DEFAULT_REMINDER_AUTO_RULES);
    const map = new Map(cur.map((r) => [r.kind, { ...r }]));
    for (const p of Array.isArray(body.rules) ? body.rules : []) {
      const target = map.get(p.kind);
      if (!target) continue;
      target.enabled = Boolean(p.enabled);
      target.frequency = p.frequency === 'daily' ? 'daily' : 'once';
      target.maxShows = Math.max(1, Math.min(30, Math.round(Number(p.maxShows || 3))));
    }
    const rules = [...map.values()];
    setKv('reminder_auto_rules', rules);
    return ok(res, { rules });
  }

  if (path === '/reminders/admin/upload' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:announcement.create', '没有上传提醒附件权限');
    const { files } = await readBody(req, 12 * 1024 * 1024);
    const f = files.file?.[0];
    const saved = await saveMediaFile('reminders', f, { allowedExts: REMINDER_EXTS, maxBytes: 10 * 1024 * 1024 });
    const isImage = /\.(jpg|jpeg|png|gif|webp)$/i.test(saved.url);
    return ok(res, { id: saved.id, name: saved.name, url: saved.url, image: isImage });
  }

  if (path === '/reminders/admin/preview' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:announcement.create', '没有预览提醒权限');
    const body = await readJsonBody(req);
    const targets = resolveReminderTargets(body);
    return ok(res, {
      selected: targets.length,
      eligible: targets.length,
      rows: targets.slice(0, 50).map((m) => ({
        name: m.name,
        group: m.grp || '',
        role: m.role,
        eligible: true,
        title: interpolateReminder(body.title, m),
        body: interpolateReminder(body.body, m),
      })),
    });
  }

  if (path === '/reminders/admin/test' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:announcement.create', '没有测试提醒权限');
    const body = await readJsonBody(req);
    const fake = {
      id: uid('REM-TEST'),
      title: String(body.title || '测试提醒'),
      body: String(body.body || ''),
      kind: body.kind || 'notice',
      priority: body.priority || 'normal',
      condition: body.condition || '',
      ref_id: body.refId || '',
      target: body.target || '',
      button_label: body.buttonLabel || '',
      published_at: nowIso(),
      expires_at: body.expiresAt || null,
      attachments: JSON.stringify(Array.isArray(body.attachments) ? body.attachments : []),
      test: 1,
    };
    return ok(res, serializeReminderForUser(fake, { status: 'pending' }, user));
  }

  if (path === '/reminders/admin' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:announcement.create', '没有创建登录提醒权限');
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim().slice(0, 96);
    const content = String(body.body || '').trim().slice(0, 2000);
    if (!title || !content) throw new HttpError(400, '请填写提醒标题和正文');
    const mode = ['draft', 'now', 'scheduled'].includes(body.mode) ? body.mode : 'draft';
    const status = mode === 'now' ? 'published' : mode === 'scheduled' ? 'scheduled' : 'draft';
    const id = uid('REM');
    const now = nowIso();
    db.prepare(
      `INSERT INTO login_reminders (id, title, body, kind, priority, status, revision, is_all, roles, group_ids, member_ids, exclude_ids, condition, ref_id, target, button_label, frequency, max_shows, publish_at, published_at, expires_at, email, attachments, test, created)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    ).run(
      id, title, content, body.kind || 'notice', body.priority || 'normal', status,
      body.all ? 1 : 0, JSON.stringify(body.roles || []), JSON.stringify(body.groupIds || []),
      JSON.stringify(body.memberIds || []), JSON.stringify(body.excludeIds || []),
      body.condition || '', body.refId || '', body.target || '', String(body.buttonLabel || '').slice(0, 20),
      body.frequency || 'once', Math.max(1, Number(body.maxShows || 3)),
      mode === 'scheduled' ? body.publishAt || null : null,
      status === 'published' ? now : null,
      body.expiresAt || null,
      body.email ? 1 : 0,
      JSON.stringify(Array.isArray(body.attachments) ? body.attachments : []),
      now,
    );
    if (status === 'published') {
      syncReminderDeliveries(id, body);
      invalidateBadges();
    }
    recordAudit(user.name, `创建登录提醒「${title}」`, user.id);
    return ok(res, { id });
  }

  const remAdminMatch = /^\/reminders\/admin\/([^/]+)(?:\/(pause|resume|withdraw|nudge|extend|stats))?$/.exec(path);
  if (remAdminMatch) {
    const user = requireUser(req);
    requirePerm(user, 'action:announcement.create', '没有管理登录提醒权限');
    const rid = decodeURIComponent(remAdminMatch[1]);
    const act = remAdminMatch[2] || '';
    const rem = db.prepare('SELECT * FROM login_reminders WHERE id = ?').get(rid);

    if (act === 'stats' && req.method === 'GET') {
      if (!rem) {
        // Could be auto-rule id
        const autoRule = getKv('reminder_auto_rules', DEFAULT_REMINDER_AUTO_RULES).find((r) => r.id === rid);
        if (!autoRule) throw new HttpError(404, '提醒不存在');
        return ok(res, { item: { id: autoRule.id, title: autoRule.label, kind: 'linked', status: autoRule.enabled ? 'published' : 'paused', revision: 1, publishedAt: null, expiresAt: null }, rows: [] });
      }
      const rows = db
        .prepare(
          `SELECT d.*, m.name, m.grp, m.role, m.last_login
           FROM reminder_deliveries d JOIN members m ON m.id = d.member_id
           WHERE d.reminder_id = ? ORDER BY m.joined ASC`,
        )
        .all(rid)
        .map((r) => ({
          id: r.member_id,
          name: r.name,
          group: r.grp || '',
          role: r.role,
          status: r.status,
          lastLogin: r.last_login,
          shownAt: r.shown_at,
          showCount: Number(r.show_count || 0),
          remaining: Math.max(0, Number(rem.max_shows || 3) - Number(r.show_count || 0)),
          readAt: r.read_at,
          visitedAt: r.visited_at,
          confirmedAt: r.confirmed_at,
          completedAt: r.completed_at,
          mailStatus: r.mail_status,
        }));
      return ok(res, {
        item: { id: rem.id, title: rem.title, kind: rem.kind, status: rem.status, revision: rem.revision, publishedAt: rem.published_at, expiresAt: rem.expires_at },
        rows,
      });
    }

    if (!rem) throw new HttpError(404, '提醒不存在');
    const body = await readJsonBody(req);
    if (body.revision !== undefined && Number(body.revision) !== Number(rem.revision)) {
      throw new HttpError(409, '提醒已被他人修改，请刷新后重试');
    }

    if (!act && req.method === 'POST') {
      const mode = body.mode || rem.status;
      const status = mode === 'now' ? 'published' : mode === 'scheduled' ? 'scheduled' : 'draft';
      const now = nowIso();
      db.prepare(
        `UPDATE login_reminders SET title=?, body=?, kind=?, priority=?, status=?, revision=revision+1, is_all=?, roles=?, group_ids=?, member_ids=?, exclude_ids=?, condition=?, ref_id=?, target=?, button_label=?, frequency=?, max_shows=?, publish_at=?, published_at=COALESCE(published_at, ?), expires_at=?, email=?, attachments=? WHERE id=?`,
      ).run(
        String(body.title ?? rem.title).trim().slice(0, 96),
        String(body.body ?? rem.body).trim().slice(0, 2000),
        body.kind || rem.kind, body.priority || rem.priority, status,
        body.all ? 1 : 0, JSON.stringify(body.roles || []), JSON.stringify(body.groupIds || []),
        JSON.stringify(body.memberIds || []), JSON.stringify(body.excludeIds || []),
        body.condition || '', body.refId || '', body.target || '', String(body.buttonLabel || '').slice(0, 20),
        body.frequency || 'once', Math.max(1, Number(body.maxShows || 3)),
        mode === 'scheduled' ? body.publishAt || null : null,
        status === 'published' ? now : null,
        body.expiresAt || null,
        body.email ? 1 : 0,
        JSON.stringify(Array.isArray(body.attachments) ? body.attachments : []),
        rid,
      );
      if (status === 'published') syncReminderDeliveries(rid, body);
      invalidateBadges();
      return ok(res, { ok: true });
    }

    if (act === 'pause') {
      db.prepare("UPDATE login_reminders SET status='paused', revision=revision+1 WHERE id=?").run(rid);
      invalidateBadges();
      return ok(res, { ok: true });
    }
    if (act === 'resume') {
      db.prepare("UPDATE login_reminders SET status='published', revision=revision+1 WHERE id=?").run(rid);
      invalidateBadges();
      return ok(res, { ok: true });
    }
    if (act === 'withdraw') {
      db.prepare("UPDATE login_reminders SET status='withdrawn', revision=revision+1 WHERE id=?").run(rid);
      db.prepare("UPDATE reminder_deliveries SET status='withdrawn' WHERE reminder_id=? AND status='pending'").run(rid);
      invalidateBadges();
      return ok(res, { ok: true });
    }
    if (act === 'nudge') {
      const info = db.prepare("UPDATE reminder_deliveries SET show_count = 0 WHERE reminder_id = ? AND status = 'pending'").run(rid);
      db.prepare('UPDATE login_reminders SET revision=revision+1 WHERE id=?').run(rid);
      invalidateBadges();
      return ok(res, { nudged: Number(info.changes || 0) });
    }
    if (act === 'extend') {
      if (!body.expiresAt) throw new HttpError(400, '请指定新的过期时间');
      db.prepare("UPDATE login_reminders SET expires_at=?, status='published', revision=revision+1 WHERE id=?").run(body.expiresAt, rid);
      invalidateBadges();
      return ok(res, { ok: true });
    }
  }

  // User reminder actions: /reminders/:id/(read|visit|confirm)
  const remUserMatch = /^\/reminders\/([^/]+)\/(read|visit|confirm)$/.exec(path);
  if (remUserMatch && req.method === 'POST') {
    const user = requireUser(req);
    const rid = decodeURIComponent(remUserMatch[1]);
    const act = remUserMatch[2];
    const rem = db.prepare('SELECT * FROM login_reminders WHERE id = ?').get(rid);
    if (!rem) throw new HttpError(404, '提醒不存在');
    const now = nowIso();
    if (act === 'read') {
      const done = rem.kind === 'notice';
      db.prepare(
        `UPDATE reminder_deliveries SET read_at = COALESCE(read_at, ?), status = CASE WHEN ? THEN 'done' ELSE status END, completed_at = CASE WHEN ? THEN COALESCE(completed_at, ?) ELSE completed_at END WHERE reminder_id = ? AND member_id = ?`,
      ).run(now, done ? 1 : 0, done ? 1 : 0, now, rid, user.id);
    } else if (act === 'visit') {
      db.prepare('UPDATE reminder_deliveries SET read_at = COALESCE(read_at, ?), visited_at = ? WHERE reminder_id = ? AND member_id = ?').run(
        now, now, rid, user.id,
      );
    } else if (act === 'confirm') {
      db.prepare(
        "UPDATE reminder_deliveries SET read_at = COALESCE(read_at, ?), confirmed_at = ?, completed_at = ?, status = 'done' WHERE reminder_id = ? AND member_id = ?",
      ).run(now, now, now, rid, user.id);
    }
    const deliv = db.prepare('SELECT * FROM reminder_deliveries WHERE reminder_id = ? AND member_id = ?').get(rid, user.id);
    invalidateBadges([user.id]);
    return ok(res, serializeReminderForUser(rem, deliv, user));
  }

  return false;
}
