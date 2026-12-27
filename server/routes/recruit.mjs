import {
  computeCycleState,
  createNotification,
  decryptPasswordInput,
  getCurrentCycle,
  recordAudit,
  requirePerm,
  requireUser,
} from '../auth.mjs';
import { bumpAccessRevision, getDb, hashPassword, nowIso, uid, verifyPassword } from '../db.mjs';
import { HttpError, ok, readJsonBody } from '../http.mjs';
import { broadcastAccessRefresh, broadcastRecruitRefresh, invalidateBadges } from '../push.mjs';
import { buildRecruitRankings } from '../workspace.mjs';

function cycleStats(cycleId) {
  const db = getDb();
  const rows = db.prepare('SELECT status, member_id FROM assessments WHERE cycle_id = ?').all(cycleId);
  const memberIds = rows.map((r) => r.member_id);
  let loans = 0;
  if (memberIds.length) {
    loans = db
      .prepare(
        `SELECT COUNT(*) AS c FROM loans WHERE member_id IN (${memberIds.map(() => '?').join(',')}) AND status IN ('待审批','待发放','使用中','待确认归还')`,
      )
      .get(...memberIds).c;
  }
  return {
    total: rows.length,
    waiting: rows.filter((r) => r.status === '待发放').length,
    running: rows.filter((r) => r.status === '进行中').length,
    undecided: rows.filter((r) => ['待发放', '进行中', '已超时'].includes(r.status)).length,
    loans,
    passed: rows.filter((r) => r.status === '已通过').length,
    failed: rows.filter((r) => r.status === '未通过').length,
  };
}

function serializeCycleDetail(cycle) {
  const { state } = computeCycleState(cycle);
  return {
    id: cycle.id,
    revision: Number(cycle.revision || 1),
    name: cycle.name,
    state,
    mode: cycle.mode,
    opensAt: cycle.opens_at || null,
    closesAt: cycle.closes_at || null,
    endsAt: cycle.ends_at || null,
    title: cycle.title || '',
    message: cycle.message || '',
    contact: cycle.contact || '',
    updatedAt: cycle.updated_at,
    updatedBy: cycle.updated_by || '',
    stats: cycleStats(cycle.id),
  };
}

export function buildPublicRecruitStatus() {
  const cur = getCurrentCycle();
  if (!cur) {
    return {
      id: '',
      name: '具身智能实验室',
      state: 'ended',
      canRegister: false,
      revision: 1,
      opensAt: null,
      closesAt: null,
      endsAt: null,
      title: '感谢参与，期待再见',
      message: '当前暂无开放中的招新批次。',
      contact: '',
    };
  }
  const { state, canRegister } = computeCycleState(cur);
  return {
    id: cur.id,
    name: cur.name,
    state,
    canRegister,
    revision: Number(cur.revision || 1),
    opensAt: cur.opens_at || null,
    closesAt: cur.closes_at || null,
    endsAt: cur.ends_at || null,
    title: cur.title || '',
    message: cur.message || '',
    contact: cur.contact || '',
  };
}

export async function handleRecruitRoutes(req, res, url, path) {
  const db = getDb();

  // Public: GET /recruit/status
  if (path === '/recruit/status' && req.method === 'GET') {
    return ok(res, buildPublicRecruitStatus());
  }

  // Public: POST /recruit/register
  if (path === '/recruit/register' && req.method === 'POST') {
    const cur = getCurrentCycle();
    const { state, canRegister } = computeCycleState(cur);
    if (!cur || !canRegister) {
      throw new HttpError(403, '当前不在开放报名时段', { 'X-Recruit-State': state });
    }
    const body = await readJsonBody(req);
    if (body.intakeId && body.intakeId !== cur.id) {
      throw new HttpError(409, '招新批次已更新，请核对后重新提交', { 'X-Recruit-State': 'changed' });
    }
    const username = String(body.username || '').trim();
    const name = String(body.name || '').trim();
    const number = String(body.number || '').trim();
    const className = String(body.className || '').trim();
    const gender = String(body.gender || '').trim();
    const contact = String(body.contact || '').trim();
    const email = String(body.email || '').trim();
    const direction = String(body.direction || '').trim();
    const password = decryptPasswordInput(body.password);

    if (!/^[A-Za-z0-9_]{3,30}$/.test(username)) throw new HttpError(400, '账号须为 3–30 位字母、数字或下划线');
    if (typeof password !== 'string' || password.length < 8 || password.length > 64 || !/[a-z]/i.test(password) || !/\d/.test(password)) {
      throw new HttpError(400, '密码须为 8–64 位，且同时包含字母和数字');
    }
    if (!name || !number || !className || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw new HttpError(400, '请完整填写姓名、学号、班级和有效邮箱');
    }

    const dup = db.prepare('SELECT id FROM members WHERE LOWER(username) = LOWER(?) OR number = ? LIMIT 1').get(username, number);
    if (dup) throw new HttpError(400, '账号或学号已存在');

    const memberId = uid('m');
    const assessId = uid('A');
    const now = nowIso();
    db.prepare(
      `INSERT INTO members (id, username, password_hash, name, number, class_name, gender, role, roles, grp, direction, contact, email, active, base_status, joined, updated)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'assess', '["assess"]', '纳新考核', ?, ?, ?, 1, '空闲', ?, ?)`,
    ).run(memberId, username, hashPassword(password), name, number, className, gender, direction, contact, email, now, now);

    db.prepare(
      "INSERT INTO assessments (id, cycle_id, member_id, status, onboarding_shown, created) VALUES (?, ?, ?, '待发放', 0, ?)",
    ).run(assessId, cur.id, memberId, now);

    const staff = db.prepare("SELECT id FROM members WHERE active = 1 AND removed = 0 AND role IN ('teacher','manager')").all();
    for (const s of staff) {
      createNotification({
        memberId: s.id,
        kind: 'recruit_registered',
        title: `新报名：${name}（${className}）`,
        body: `学号 ${number} · 意向方向：${direction || '未填'}`,
        refType: 'assessment',
        refId: assessId,
        link: 'recruit-admin',
      });
    }
    invalidateBadges();
    broadcastRecruitRefresh();
    return ok(res, { id: memberId, assessmentId: assessId });
  }

  // Public: POST /recruit/reapply (returning candidate from earlier cycle)
  if (path === '/recruit/reapply' && req.method === 'POST') {
    const cur = getCurrentCycle();
    const { state, canRegister } = computeCycleState(cur);
    if (!cur || !canRegister) {
      throw new HttpError(403, '当前不在开放报名时段', { 'X-Recruit-State': state });
    }
    const body = await readJsonBody(req);
    if (body.intakeId && body.intakeId !== cur.id) {
      throw new HttpError(409, '招新批次已更新，请重新提交', { 'X-Recruit-State': 'changed' });
    }
    const username = String(body.username || '').trim();
    const number = String(body.number || '').trim();
    const password = decryptPasswordInput(body.password);

    const existing = db
      .prepare('SELECT * FROM members WHERE LOWER(username) = LOWER(?) AND number = ? LIMIT 1')
      .get(username, number);
    if (!existing || !verifyPassword(password, existing.password_hash)) {
      throw new HttpError(401, '账号、学号或密码不匹配');
    }
    if (existing.role !== 'assess') throw new HttpError(400, '该账号已是实验室正式成员，请直接登录');
    const already = db.prepare('SELECT id FROM assessments WHERE cycle_id = ? AND member_id = ?').get(cur.id, existing.id);
    if (already) throw new HttpError(400, '你已报名本期考核，请直接登录');

    const now = nowIso();
    const assessId = uid('A');
    db.prepare("UPDATE members SET active = 1, removed = 0, updated = ? WHERE id = ?").run(now, existing.id);
    db.prepare(
      "INSERT INTO assessments (id, cycle_id, member_id, status, onboarding_shown, created) VALUES (?, ?, ?, '待发放', 0, ?)",
    ).run(assessId, cur.id, existing.id, now);
    broadcastRecruitRefresh();
    return ok(res, { id: existing.id, assessmentId: assessId });
  }

  // POST /recruit/onboarding
  if (path === '/recruit/onboarding' && req.method === 'POST') {
    const user = requireUser(req);
    db.prepare('UPDATE assessments SET onboarding_shown = 1 WHERE member_id = ?').run(user.id);
    return ok(res, { ok: true });
  }

  // GET / POST /recruit/cycles
  if (path === '/recruit/cycles') {
    const user = requireUser(req);
    requirePerm(user, 'page:recruit.admin', '没有考核管理权限');
    if (req.method === 'GET') {
      const cur = getCurrentCycle();
      const logs = cur
        ? db.prepare('SELECT action, detail, actor, created FROM recruit_cycle_logs WHERE cycle_id = ? ORDER BY created DESC LIMIT 50').all(cur.id)
        : [];
      const history = db
        .prepare('SELECT * FROM recruit_cycles WHERE is_current = 0 ORDER BY created DESC')
        .all()
        .map((c) => {
          const st = cycleStats(c.id);
          return { id: c.id, name: c.name, state: computeCycleState(c).state, stats: { total: st.total, passed: st.passed } };
        });
      return ok(res, {
        canManage: user.can('action:recruit.manage'),
        current: cur ? serializeCycleDetail(cur) : null,
        logs,
        history,
      });
    }

    if (req.method === 'POST') {
      requirePerm(user, 'action:recruit.manage', '没有管理招新批次权限');
      const body = await readJsonBody(req);
      const cur = getCurrentCycle();
      if (cur && body.revision !== undefined && Number(body.revision) !== Number(cur.revision)) {
        throw new HttpError(409, '批次信息已被他人更新，请刷新后重试');
      }
      const action = body.action === 'create' ? 'create' : 'update';
      const name = String(body.name || '').trim();
      if (!name || name.length > 60) throw new HttpError(400, '批次名称须为 1–60 字');
      const mode = ['open', 'closed', 'ended'].includes(body.mode) ? body.mode : 'open';
      const opensAt = body.opensAt || null;
      const closesAt = body.closesAt || null;
      const endsAt = body.endsAt || null;
      const title = String(body.title || '').trim().slice(0, 80);
      const message = String(body.message || '').trim().slice(0, 1000);
      const contact = String(body.contact || '').trim().slice(0, 200);
      const now = nowIso();

      if (action === 'create') {
        db.prepare('UPDATE recruit_cycles SET is_current = 0').run();
        const newId = uid('CYCLE');
        db.prepare(
          `INSERT INTO recruit_cycles (id, name, mode, revision, opens_at, closes_at, ends_at, title, message, contact, is_current, updated_at, updated_by, created)
           VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        ).run(newId, name, mode, opensAt, closesAt, endsAt, title, message, contact, now, user.name, now);
        db.prepare('INSERT INTO recruit_cycle_logs (id, cycle_id, action, detail, actor, created) VALUES (?, ?, ?, ?, ?, ?)').run(
          uid('CL'), newId, '创建批次', `新建批次「${name}」`, user.name, now,
        );
        recordAudit(user.name, `创建招新批次「${name}」`, user.id);
      } else {
        if (!cur) throw new HttpError(404, '当前没有招新批次');
        db.prepare(
          `UPDATE recruit_cycles SET name=?, mode=?, revision=revision+1, opens_at=?, closes_at=?, ends_at=?, title=?, message=?, contact=?, updated_at=?, updated_by=? WHERE id=?`,
        ).run(name, mode, opensAt, closesAt, endsAt, title, message, contact, now, user.name, cur.id);
        db.prepare('INSERT INTO recruit_cycle_logs (id, cycle_id, action, detail, actor, created) VALUES (?, ?, ?, ?, ?, ?)').run(
          uid('CL'), cur.id, mode === 'ended' ? '结束招新' : '更新配置', `批次「${name}」模式设为 ${mode}`, user.name, now,
        );
        if (mode === 'ended') {
          // Revoke active sessions of assess users in this cycle
          const assessMembers = db.prepare("SELECT id FROM members WHERE role = 'assess'").all();
          const delSess = db.prepare('DELETE FROM sessions WHERE member_id = ?');
          for (const am of assessMembers) delSess.run(am.id);
        }
        recordAudit(user.name, `更新招新批次「${name}」`, user.id);
      }

      broadcastRecruitRefresh();
      invalidateBadges();
      return ok(res, { ok: true });
    }
  }

  // GET /recruit/cycles/:id
  const cycMatch = /^\/recruit\/cycles\/([^/]+)$/.exec(path);
  if (cycMatch && req.method === 'GET') {
    const user = requireUser(req);
    requirePerm(user, 'page:recruit.admin', '没有考核管理权限');
    const cid = decodeURIComponent(cycMatch[1]);
    const cycle = db.prepare('SELECT * FROM recruit_cycles WHERE id = ?').get(cid);
    if (!cycle) throw new HttpError(404, '招新批次不存在');
    const members = new Map(db.prepare('SELECT id, name, number, class_name FROM members').all().map((m) => [m.id, m]));
    const assessments = db
      .prepare('SELECT * FROM assessments WHERE cycle_id = ? ORDER BY created DESC')
      .all(cid)
      .map((a) => {
        const m = members.get(a.member_id);
        return {
          id: a.id,
          memberId: a.member_id,
          name: m?.name || '',
          number: m?.number || '',
          className: m?.class_name || '',
          status: a.status,
          grade: a.grade || '',
          opinion: a.opinion || '',
        };
      });
    const st = cycleStats(cid);
    return ok(res, {
      cycle: { id: cycle.id, name: cycle.name, stats: { total: st.total, passed: st.passed, failed: st.failed } },
      assessments,
      rankings: buildRecruitRankings(cid),
    });
  }

  // POST /recruit/:id/(confirm|extend|decide)
  const actMatch = /^\/recruit\/([^/]+)\/(confirm|extend|decide)$/.exec(path);
  if (actMatch && req.method === 'POST') {
    const user = requireUser(req);
    const aid = decodeURIComponent(actMatch[1]);
    const act = actMatch[2];
    const row = db.prepare('SELECT * FROM assessments WHERE id = ?').get(aid);
    if (!row) throw new HttpError(404, '考核记录不存在');
    const candidate = db.prepare('SELECT * FROM members WHERE id = ?').get(row.member_id);
    const body = await readJsonBody(req);

    if (act === 'confirm') {
      requirePerm(user, 'action:recruit.confirm', '没有确认发板权限');
      if (row.status !== '待发放') throw new HttpError(400, '该考核记录已确认发板');
      const now = new Date();
      const deadline = new Date(now.getTime() + 48 * 3600 * 1000).toISOString();
      db.prepare(
        "UPDATE assessments SET status='进行中', started_at=?, deadline=?, confirmed_by=?, device_note=?, device_loan=? WHERE id=?",
      ).run(now.toISOString(), deadline, user.id, String(body.deviceNote || '').trim().slice(0, 200), String(body.deviceLoan || '').trim().slice(0, 100), aid);
      createNotification({
        memberId: row.member_id,
        kind: 'recruit_started',
        title: '考核开发板已确认发放，计时开始',
        body: `考核截止时间：${deadline.slice(0, 16).replace('T', ' ')}`,
        refType: 'assessment',
        refId: aid,
        link: 'my-assessment',
      });
      invalidateBadges();
      broadcastRecruitRefresh();
      recordAudit(user.name, `确认发放考核板给 ${candidate?.name || ''}`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'extend') {
      requirePerm(user, 'action:recruit.extend', '没有延期考核权限');
      const minutes = Math.round(Number(body.minutes));
      if (!Number.isFinite(minutes) || minutes < 30 || minutes > 10080) {
        throw new HttpError(400, '延期时长须在 30 至 10080 分钟之间');
      }
      const baseMs = row.deadline ? Date.parse(row.deadline) : Date.now();
      const nextDeadline = new Date(baseMs + minutes * 60000).toISOString();
      const nextStatus = row.status === '已超时' && Date.parse(nextDeadline) > Date.now() ? '进行中' : row.status;
      db.prepare('UPDATE assessments SET deadline = ?, extend_minutes = extend_minutes + ?, status = ? WHERE id = ?').run(
        nextDeadline,
        minutes,
        nextStatus,
        aid,
      );
      createNotification({
        memberId: row.member_id,
        kind: 'recruit_extended',
        title: `考核时间已延长 ${minutes} 分钟`,
        body: `新截止时间：${nextDeadline.slice(0, 16).replace('T', ' ')}`,
        refType: 'assessment',
        refId: aid,
        link: 'my-assessment',
      });
      invalidateBadges();
      broadcastRecruitRefresh();
      recordAudit(user.name, `为 ${candidate?.name || ''} 延长考核 ${minutes} 分钟`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'decide') {
      requirePerm(user, 'action:recruit.decide', '没有考核定档权限');
      const decision = String(body.decision || '');
      const grade = decision === 'pass' ? String(body.grade || '二档').trim() : '';
      const opinion = String(body.opinion || '').trim().slice(0, 500);
      if (!['pass', 'fail'].includes(decision)) throw new HttpError(400, '无效的定档决定');

      const nextStatus = decision === 'pass' ? '已通过' : '未通过';
      db.prepare('UPDATE assessments SET status = ?, grade = ?, opinion = ? WHERE id = ?').run(nextStatus, grade, opinion, aid);

      if (decision === 'pass' && candidate) {
        db.prepare("UPDATE members SET role = 'member', roles = '[\"member\"]', updated = ? WHERE id = ?").run(nowIso(), candidate.id);
        bumpAccessRevision();
        broadcastAccessRefresh([candidate.id]);
      }
      createNotification({
        memberId: row.member_id,
        kind: decision === 'pass' ? 'recruit_passed' : 'recruit_failed',
        title: decision === 'pass' ? `恭喜通过纳新考核（${grade}）` : '本次纳新考核未通过',
        body: opinion,
        refType: 'assessment',
        refId: aid,
        link: decision === 'pass' ? 'dashboard' : 'my-assessment',
      });
      invalidateBadges();
      broadcastRecruitRefresh();
      recordAudit(user.name, `对 ${candidate?.name || ''} 定档：${nextStatus}${grade ? `（${grade}）` : ''}`, user.id);
      return ok(res, { ok: true });
    }
  }

  return false;
}
