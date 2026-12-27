import crypto from 'node:crypto';
import {
  canManageMemberTarget,
  decryptPasswordInput,
  parseJsonSafe,
  PLAIN_ROLES,
  recordAudit,
  requirePerm,
  requireUser,
} from '../auth.mjs';
import { bumpAccessRevision, getDb, hashPassword, nowIso, uid, verifyPassword } from '../db.mjs';
import { HttpError, ok, readJsonBody } from '../http.mjs';
import { broadcastAccessRefresh } from '../push.mjs';
import { buildMemberProfile } from '../workspace.mjs';

function validatePasswordStrength(pwd) {
  if (typeof pwd !== 'string' || pwd.length < 8 || pwd.length > 64 || !/[a-z]/i.test(pwd) || !/\d/.test(pwd)) {
    throw new HttpError(400, '密码须为 8–64 位，且同时包含字母和数字');
  }
}

function hasBlockingObligations(memberId) {
  const db = getDb();
  const activeLoan = db
    .prepare("SELECT id FROM loans WHERE member_id = ? AND status IN ('待审批','待发放','使用中','待确认归还') LIMIT 1")
    .get(memberId);
  if (activeLoan) return '该成员仍有未归还或审批中的硬件借用记录';
  const now = nowIso();
  const activeLeave = db
    .prepare("SELECT id FROM leaves WHERE member_id = ? AND (status = '待审批' OR (status = '已通过' AND end > ?)) LIMIT 1")
    .get(memberId, now);
  if (activeLeave) return '该成员仍有待审批或生效中的请假记录';
  return '';
}

function directoryStatusFor(m, activeCheckinSet, onLeaveSet) {
  if (activeCheckinSet.has(m.id)) return 'here';
  if (onLeaveSet.has(m.id) || m.base_status === '离线') return 'away';
  if (m.base_status === '忙碌') return 'busy';
  return 'available';
}

export async function handleMemberRoutes(req, res, url, path) {
  const db = getDb();

  // POST /members (create member)
  if (path === '/members' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:member.create', '没有新建成员权限');
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    const number = String(body.number || '').trim();
    const username = String(body.username || '').trim();
    const role = String(body.role || 'member').trim();
    const group = String(body.group || '').trim();
    const direction = String(body.direction || '').trim();
    const contact = String(body.contact || '').trim();
    const email = String(body.email || '').trim();
    const emailNotifications = body.emailNotifications !== false ? 1 : 0;
    const password = decryptPasswordInput(body.password);

    if (!name || name.length > 30) throw new HttpError(400, '姓名长度须为 1–30 字');
    if (!number || number.length > 30) throw new HttpError(400, '学号/工号长度须为 1–30 字');
    if (!/^[A-Za-z0-9_]{3,30}$/.test(username)) throw new HttpError(400, '账号须为 3–30 位字母、数字或下划线');
    if (!['teacher', 'manager', 'member', 'assess'].includes(role)) throw new HttpError(400, '无效的角色类型');
    if (!user.isSuperadmin && user.role !== 'teacher' && role !== 'member') {
      throw new HttpError(403, '仅指导老师或系统管理员可创建非普通成员角色');
    }
    if (role !== 'assess' && (!group || group.length > 40)) throw new HttpError(400, '请填写所属小组（不超过 40 字）');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, '邮箱格式无效');
    validatePasswordStrength(password);

    const dup = db
      .prepare('SELECT id FROM members WHERE LOWER(username) = LOWER(?) OR number = ? LIMIT 1')
      .get(username, number);
    if (dup) throw new HttpError(400, '账号或学号已存在');

    const id = uid('m');
    const now = nowIso();
    db.prepare(
      `INSERT INTO members (id, username, password_hash, name, number, role, roles, grp, direction, contact, email, email_notifications, active, base_status, joined, updated)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '空闲', ?, ?)`,
    ).run(id, username, hashPassword(password), name, number, role, JSON.stringify([role]), group, direction, contact, email, emailNotifications, now, now);

    recordAudit(user.name, `新建成员 ${name}（${username}）`, user.id);
    return ok(res, { id });
  }

  // POST /members/me/update
  if (path === '/members/me/update' && req.method === 'POST') {
    const user = requireUser(req);
    if (!user.can('action:profile.edit') && !user.mustCompleteProfile) {
      throw new HttpError(403, '没有编辑个人资料权限');
    }
    const body = await readJsonBody(req);
    const name = String(body.name ?? user.name).trim();
    const number = String(body.number ?? user.number).trim();
    const direction = String(body.direction ?? user.direction).trim().slice(0, 80);
    const contact = String(body.contact ?? user.contact).trim().slice(0, 60);
    const email = String(body.email ?? user.email).trim().slice(0, 120);

    if (!name || name.length > 30) throw new HttpError(400, '姓名长度须为 1–30 字');
    if (!number || number.length > 30) throw new HttpError(400, '学号/工号无效');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, '邮箱格式无效');
    const dup = db.prepare('SELECT id FROM members WHERE number = ? AND id != ?').get(number, user.id);
    if (dup) throw new HttpError(400, '该学号已被其他账号使用');

    db.prepare(
      'UPDATE members SET name = ?, number = ?, direction = ?, contact = ?, email = ?, must_complete_profile = 0, updated = ? WHERE id = ?',
    ).run(name, number, direction, contact, email, nowIso(), user.id);
    recordAudit(name, '更新个人资料', user.id);
    return ok(res, { ok: true });
  }

  // POST /members/me/password
  if (path === '/members/me/password' && req.method === 'POST') {
    const user = requireUser(req);
    const body = await readJsonBody(req);
    const oldPwd = decryptPasswordInput(body.oldPassword);
    const newPwd = decryptPasswordInput(body.newPassword);
    const confirmPwd = body.confirmPassword !== undefined ? decryptPasswordInput(body.confirmPassword) : newPwd;

    if (!verifyPassword(oldPwd, user._row.password_hash)) {
      throw new HttpError(400, '原密码不正确');
    }
    if (newPwd !== confirmPwd) throw new HttpError(400, '两次输入的新密码不一致');
    validatePasswordStrength(newPwd);

    db.prepare('UPDATE members SET password_hash = ?, must_change_password = 0, updated = ? WHERE id = ?').run(
      hashPassword(newPwd),
      nowIso(),
      user.id,
    );
    recordAudit(user.name, '修改登录密码', user.id, true);
    return ok(res, { ok: true });
  }

  // POST /members/me/status
  if (path === '/members/me/status' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:profile.status', '没有修改在岗状态权限');
    const body = await readJsonBody(req);
    const status = String(body.status || '').trim();
    const note = String(body.note || '').trim().slice(0, 60);
    if (!['空闲', '忙碌', '离线'].includes(status)) throw new HttpError(400, '无效的状态值');
    const updated = nowIso();
    db.prepare('UPDATE members SET base_status = ?, note = ?, updated = ? WHERE id = ?').run(status, note, updated, user.id);
    const log = recordAudit(user.name, `更新状态为「${status}」${note ? `（${note}）` : ''}`, user.id);
    return ok(res, { ok:true, patch:{ member:{id:user.id,baseStatus:status,note,updated}, log } });
  }

  // POST /members/email-preferences
  if (path === '/members/email-preferences' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:member.update', '没有修改成员邮件偏好权限');
    const body = await readJsonBody(req);
    const ids = Array.isArray(body.memberIds) ? body.memberIds.slice(0, 200) : [];
    const enabled = body.emailNotifications ? 1 : 0;
    const stmt = db.prepare('UPDATE members SET email_notifications = ?, updated = ? WHERE id = ?');
    const now = nowIso();
    for (const id of ids) stmt.run(enabled, now, String(id));
    recordAudit(user.name, `批量${enabled ? '开启' : '关闭'} ${ids.length} 位成员的邮件通知`, user.id);
    return ok(res, { updated: ids.length });
  }

  // GET /members/directory
  if (path === '/members/directory' && req.method === 'GET') {
    const user = requireUser(req);
    if (user.role === 'assess' && !user.isSuperadmin) {
      throw new HttpError(403, '仅正式成员可查看成员目录');
    }
    const now = nowIso();
    const members = db
      .prepare("SELECT * FROM members WHERE active = 1 AND removed = 0 AND role IN ('teacher','manager','member') ORDER BY points DESC, joined ASC")
      .all();
    const onDutyIds = new Set(db.prepare('SELECT member_id FROM checkins WHERE on_duty = 1').all().map((r) => r.member_id));
    const onLeaveIds = new Set(
      db.prepare("SELECT member_id FROM leaves WHERE status = '已通过' AND start <= ? AND end >= ?").all(now, now).map((r) => r.member_id),
    );
    const starredIds = new Set(db.prepare('SELECT target_id FROM member_stars WHERE member_id = ?').all(user.id).map((r) => r.target_id));

    const items = members.map((m) => {
      const profile = buildMemberProfile(m.id);
      return {
        id: m.id,
        name: m.name,
        group: m.grp || '',
        direction: m.direction || '',
        role: m.role,
        skills: parseJsonSafe(m.skills, []),
        points: Number(m.points || 0),
        exp: profile.exp,
        rankTitle: profile.rankTitle,
        rankProgress: profile.rankProgress,
        status: directoryStatusFor(m, onDutyIds, onLeaveIds),
        starred: starredIds.has(m.id),
        sameGroup: Boolean(user.group && m.grp && user.group === m.grp),
        own: m.id === user.id,
      };
    });
    return ok(res, { items });
  }

  // GET/POST /members/me/homepage-settings
  if (path === '/members/me/homepage-settings') {
    const user = requireUser(req);
    const passedSubs = db
      .prepare(
        `SELECT s.id, l.title, l.chain, s.score
         FROM level_submissions s JOIN levels l ON l.id = s.level_id
         WHERE s.member_id = ? AND s.status IN ('passed', 'done')
         ORDER BY s.score DESC, s.reviewed_at DESC`,
      )
      .all(user.id);

    if (req.method === 'GET') {
      return ok(res, {
        bio: user._row.bio || '',
        skills: parseJsonSafe(user._row.skills, []),
        workIds: parseJsonSafe(user._row.featured_work_ids, []),
        maxWorks: 6,
        works: passedSubs.map((w) => ({ id: w.id, title: w.title, chain: w.chain, score: Number(w.score || 0) })),
      });
    }
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const bio = String(body.bio || '').trim().slice(0, 300);
      const skills = [...new Set((Array.isArray(body.skills) ? body.skills : []).map((s) => String(s).trim().slice(0, 24)).filter(Boolean))].slice(0, 8);
      const validIds = new Set(passedSubs.map((w) => w.id));
      const workIds = [...new Set((Array.isArray(body.workIds) ? body.workIds : []).filter((id) => validIds.has(id)))].slice(0, 6);
      db.prepare('UPDATE members SET bio = ?, skills = ?, featured_work_ids = ?, updated = ? WHERE id = ?').run(
        bio,
        JSON.stringify(skills),
        JSON.stringify(workIds),
        nowIso(),
        user.id,
      );
      return ok(res, { ok: true });
    }
  }

  // Match /members/:id/:action
  const mMatch = /^\/members\/([^/]+)\/([a-z-]+)$/.exec(path);
  if (!mMatch) return false;
  const targetId = decodeURIComponent(mMatch[1]);
  const action = mMatch[2];
  const user = requireUser(req);
  const target = db.prepare('SELECT * FROM members WHERE id = ?').get(targetId);
  if (!target) throw new HttpError(404, '成员不存在');

  if (action === 'homepage' && req.method === 'GET') {
    if (user.role === 'assess' && !user.isSuperadmin && targetId !== user.id) {
      throw new HttpError(403, '仅正式成员可查看成员主页');
    }
    const now = nowIso();
    const onDuty = Boolean(db.prepare('SELECT 1 FROM checkins WHERE member_id = ? AND on_duty = 1').get(targetId));
    const onLeave = Boolean(
      db.prepare("SELECT 1 FROM leaves WHERE member_id = ? AND status = '已通过' AND start <= ? AND end >= ?").get(targetId, now, now),
    );
    const starred = Boolean(db.prepare('SELECT 1 FROM member_stars WHERE member_id = ? AND target_id = ?').get(user.id, targetId));
    const profile = buildMemberProfile(targetId);
    const featuredIds = parseJsonSafe(target.featured_work_ids, []);
    const subs = db
      .prepare(
        `SELECT s.*, l.title, l.chain, l.score_limit
         FROM level_submissions s JOIN levels l ON l.id = s.level_id
         WHERE s.member_id = ? AND s.status IN ('passed', 'done')
         ORDER BY s.score DESC, s.reviewed_at DESC`,
      )
      .all(targetId);
    const chosenSubs = featuredIds.length
      ? featuredIds.map((id) => subs.find((s) => s.id === id)).filter(Boolean)
      : subs.slice(0, 6);
    const posts = db
      .prepare(
        `SELECT p.id, p.title, p.created, p.category, p.excerpt,
                (SELECT COUNT(*) FROM forum_comments c WHERE c.post_id = p.id AND c.deleted = 0) AS comment_count
         FROM forum_posts p WHERE p.author_id = ? AND p.state = 'published' AND p.is_digest = 0
         ORDER BY p.created DESC LIMIT 10`,
      )
      .all(targetId);
    const postCount = db
      .prepare("SELECT COUNT(*) AS c FROM forum_posts WHERE author_id = ? AND state = 'published' AND is_digest = 0")
      .get(targetId).c;

    return ok(res, {
      id: target.id,
      name: target.name,
      role: target.role,
      group: target.grp || '',
      direction: target.direction || '',
      status: directoryStatusFor(target, onDuty ? new Set([targetId]) : new Set(), onLeave ? new Set([targetId]) : new Set()),
      own: target.id === user.id,
      starred,
      bio: target.bio || '',
      skills: parseJsonSafe(target.skills, []),
      points: Number(target.points || 0),
      exp: profile.exp,
      rankTitle: profile.rankTitle,
      rankProgress: profile.rankProgress,
      passCount: profile.passCount,
      postCount,
      works: chosenSubs.map((w) => ({
        title: w.title,
        chain: w.chain,
        score: Number(w.score || 0),
        scoreLimit: Number(w.score_limit || 100),
        note: w.note || '',
        media: parseJsonSafe(w.media, []),
      })),
      posts: posts.map((p) => ({
        id: p.id,
        title: p.title || p.excerpt.slice(0, 40),
        created: p.created,
        category: p.category,
        commentCount: Number(p.comment_count || 0),
        excerpt: p.excerpt,
      })),
    });
  }

  if (action === 'star' && req.method === 'POST') {
    if (targetId === user.id) throw new HttpError(400, '不能收藏自己的主页');
    const body = await readJsonBody(req);
    const starred = Boolean(body.starred);
    if (starred) {
      db.prepare('INSERT OR IGNORE INTO member_stars (member_id, target_id, created) VALUES (?, ?, ?)').run(
        user.id,
        targetId,
        nowIso(),
      );
    } else {
      db.prepare('DELETE FROM member_stars WHERE member_id = ? AND target_id = ?').run(user.id, targetId);
    }
    return ok(res, { starred });
  }

  if (action === 'update' && req.method === 'POST') {
    if (!canManageMemberTarget(user, target, 'update')) throw new HttpError(403, '没有编辑该成员的权限');
    const body = await readJsonBody(req);
    const name = String(body.name ?? target.name).trim();
    const number = String(body.number ?? target.number).trim();
    const username = String(body.username ?? target.username).trim();
    const nextRole = String(body.role ?? target.role).trim();
    const group = String(body.group ?? target.grp).trim();
    const direction = String(body.direction ?? target.direction).trim();
    const contact = String(body.contact ?? target.contact).trim();
    const email = String(body.email ?? target.email).trim();
    const emailNotifications = body.emailNotifications !== undefined ? (body.emailNotifications ? 1 : 0) : target.email_notifications;

    if (!name || name.length > 30) throw new HttpError(400, '姓名长度须为 1–30 字');
    if (!number || number.length > 30) throw new HttpError(400, '学号/工号无效');
    if (!/^[A-Za-z0-9_]{3,30}$/.test(username)) throw new HttpError(400, '账号格式无效');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, '邮箱格式无效');
    const dup = db
      .prepare('SELECT id FROM members WHERE (LOWER(username) = LOWER(?) OR number = ?) AND id != ? LIMIT 1')
      .get(username, number, targetId);
    if (dup) throw new HttpError(400, '账号或学号已被其他成员使用');

    let finalRole = target.role;
    let finalRoles = parseJsonSafe(target.roles, [target.role]);
    let roleChanged = false;
    if (nextRole !== target.role) {
      if (targetId === user.id) throw new HttpError(403, '不能修改自己的角色');
      if (!user.isSuperadmin && user.role !== 'teacher') throw new HttpError(403, '仅指导老师或系统管理员可变更成员角色');
      if (!['teacher', 'manager', 'member', 'assess'].includes(nextRole)) throw new HttpError(400, '无效角色');
      finalRole = nextRole;
      finalRoles = [nextRole, ...finalRoles.filter((r) => !['teacher', 'manager', 'member', 'assess'].includes(r))];
      roleChanged = true;
    }

    db.prepare(
      `UPDATE members SET name = ?, number = ?, username = ?, role = ?, roles = ?, grp = ?, direction = ?, contact = ?, email = ?, email_notifications = ?, updated = ? WHERE id = ?`,
    ).run(name, number, username, finalRole, JSON.stringify(finalRoles), group, direction, contact, email, emailNotifications, nowIso(), targetId);

    if (roleChanged) {
      bumpAccessRevision();
      broadcastAccessRefresh([targetId]);
    }
    recordAudit(user.name, `更新成员 ${name} 信息`, user.id);
    return ok(res, { ok: true });
  }

  if (action === 'active' && req.method === 'POST') {
    if (!canManageMemberTarget(user, target, 'active')) throw new HttpError(403, '没有启停该成员的权限');
    const body = await readJsonBody(req);
    const active = Boolean(body.active);
    if (!active) {
      const reason = hasBlockingObligations(targetId);
      if (reason) throw new HttpError(400, reason);
      db.prepare('DELETE FROM sessions WHERE member_id = ?').run(targetId);
    }
    db.prepare('UPDATE members SET active = ?, updated = ? WHERE id = ?').run(active ? 1 : 0, nowIso(), targetId);
    bumpAccessRevision();
    broadcastAccessRefresh([targetId]);
    recordAudit(user.name, `${active ? '启用' : '停用'}成员 ${target.name}`, user.id);
    return ok(res, { ok: true });
  }

  if (action === 'remove' && req.method === 'POST') {
    if (!canManageMemberTarget(user, target, 'remove')) throw new HttpError(403, '没有移除/恢复该成员的权限');
    const body = await readJsonBody(req);
    const removed = Boolean(body.removed);
    if (removed) {
      const reason = hasBlockingObligations(targetId);
      if (reason) throw new HttpError(400, reason);
      db.prepare('DELETE FROM sessions WHERE member_id = ?').run(targetId);
      db.prepare('UPDATE members SET removed = 1, active = 0, updated = ? WHERE id = ?').run(nowIso(), targetId);
    } else {
      db.prepare('UPDATE members SET removed = 0, active = 1, updated = ? WHERE id = ?').run(nowIso(), targetId);
    }
    bumpAccessRevision();
    broadcastAccessRefresh([targetId]);
    recordAudit(user.name, `${removed ? '移除' : '恢复'}成员 ${target.name}`, user.id);
    return ok(res, { ok: true });
  }

  if (action === 'reset-password' && req.method === 'POST') {
    if (!canManageMemberTarget(user, target, 'reset_password')) throw new HttpError(403, '没有重置该成员密码的权限');
    const tempPwd = `Lab@${crypto.randomBytes(4).toString('hex')}`;
    db.prepare('UPDATE members SET password_hash = ?, must_change_password = 1, updated = ? WHERE id = ?').run(
      hashPassword(tempPwd),
      nowIso(),
      targetId,
    );
    db.prepare('DELETE FROM sessions WHERE member_id = ?').run(targetId);
    recordAudit(user.name, `重置成员 ${target.name} 的登录密码`, user.id, true);
    return ok(res, { password: tempPwd });
  }

  return false;
}
