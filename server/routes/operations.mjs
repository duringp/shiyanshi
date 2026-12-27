import {
  awardPointsByRule,
  canReviewRecord,
  createNotification,
  parseJsonSafe,
  recordAudit,
  requirePerm,
  requireUser,
} from '../auth.mjs';
import { getDb, nowIso, uid } from '../db.mjs';
import { HttpError, ok, readBody, readJsonBody, saveMediaFile } from '../http.mjs';
import { triggerEmailRule } from '../mailer.mjs';
import { invalidateBadges } from '../push.mjs';

const ASSET_IMG_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'];

function isAssetInActiveLoan(assetId) {
  const rows = getDb()
    .prepare("SELECT asset_ids FROM loans WHERE status IN ('使用中', '待确认归还')")
    .all();
  return rows.some((r) => parseJsonSafe(r.asset_ids, []).includes(assetId));
}

function getEffectiveAssetStatus(assetRow) {
  if (!assetRow) return '';
  return isAssetInActiveLoan(assetRow.id) ? '使用中' : assetRow.status;
}

function validateCompetitionPayload(body) {
  const name = String(body.name || '').trim();
  const organizer = String(body.organizer || '').trim();
  const level = String(body.level || '').trim();
  const location = String(body.location || '').trim();
  const requirements = String(body.requirements || '').trim();
  if (!name || name.length > 80) throw new HttpError(400, '比赛名称须为 1–80 字');
  if (!organizer || organizer.length > 80) throw new HttpError(400, '主办方须为 1–80 字');
  if (!['实验室', '校级', '省级', '国家级', '国际级'].includes(level)) throw new HttpError(400, '无效的比赛级别');
  if (!location || location.length > 100) throw new HttpError(400, '地点须为 1–100 字');
  if (!requirements || requirements.length > 4000) throw new HttpError(400, '参赛要求须为 1–4000 字');

  const link = String(body.link || '').trim();
  if (link && !/^https?:\/\//i.test(link)) throw new HttpError(400, '官方链接须以 http:// 或 https:// 开头');

  const seasonYear = body.seasonYear != null && body.seasonYear !== '' ? Number(body.seasonYear) : null;
  if (seasonYear !== null && (!Number.isInteger(seasonYear) || seasonYear < 1001 || seasonYear > 9999)) {
    throw new HttpError(400, '赛季年份无效');
  }
  const scheduleWindows = Array.isArray(body.scheduleWindows) ? body.scheduleWindows.slice(0, 12) : [];
  if (scheduleWindows.length && !seasonYear) throw new HttpError(400, '填写时间段时必须指定赛季年份');
  const stages = Array.isArray(body.stages) ? body.stages.slice(0, 20) : [];

  const regStart = body.registrationStart || null;
  const regEnd = body.registrationEnd || null;
  const start = body.start || null;
  const end = body.end || null;
  if (regStart && regEnd && Date.parse(regStart) >= Date.parse(regEnd)) throw new HttpError(400, '报名开始须早于报名截止');
  if (regEnd && start && Date.parse(regEnd) > Date.parse(start)) throw new HttpError(400, '报名截止不能晚于开赛时间');
  if (start && end && Date.parse(start) >= Date.parse(end)) throw new HttpError(400, '开赛时间须早于结束时间');

  return {
    name,
    shortName: String(body.shortName || '').trim().slice(0, 32),
    organizer,
    level,
    category: String(body.category || '').trim().slice(0, 40),
    seasonYear,
    registrationStart: regStart,
    registrationEnd: regEnd,
    start,
    end,
    scheduleNote: String(body.scheduleNote || '').trim().slice(0, 100),
    location,
    ownerId: String(body.ownerId || '').trim(),
    teamSize: String(body.teamSize || '').trim().slice(0, 60),
    link,
    summary: String(body.summary || '').trim().slice(0, 400),
    requirements,
    scheduleWindows,
    stages,
  };
}

export async function handleOperationRoutes(req, res, url, path) {
  const db = getDb();

  // ── ASSETS ────────────────────────────────────────────────────────────
  if (path === '/assets' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:asset.create', '没有录入模块权限');
    const body = await readJsonBody(req);
    const id = String(body.id || '').trim();
    const name = String(body.name || '').trim();
    const model = String(body.model || '').trim();
    const category = String(body.category || '').trim();
    const location = String(body.location || '').trim();
    const datasheet = String(body.datasheet || '').trim();
    if (!/^[A-Za-z0-9_-]{2,40}$/.test(id)) throw new HttpError(400, '资产编号须为 2–40 位字母、数字、横线或下划线');
    if (!name || name.length > 60) throw new HttpError(400, '模块名称须为 1–60 字');
    if (!model || model.length > 70) throw new HttpError(400, '型号须为 1–70 字');
    if (!category || category.length > 30) throw new HttpError(400, '请填写分类');
    if (!location || location.length > 60) throw new HttpError(400, '请填写存放位置');
    if (datasheet && !/^https?:\/\//i.test(datasheet)) throw new HttpError(400, '数据手册链接须为 http/https');
    if (db.prepare('SELECT 1 FROM assets WHERE id = ?').get(id)) throw new HttpError(400, '该资产编号已存在');

    db.prepare(
      `INSERT INTO assets (id, name, model, category, vendor, location, spec, datasheet, note, image, status, created)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', '空闲', ?)`,
    ).run(
      id,
      name,
      model,
      category,
      String(body.vendor || '').trim().slice(0, 60),
      location,
      String(body.spec || '').trim().slice(0, 100),
      datasheet,
      String(body.note || '').trim().slice(0, 300),
      nowIso(),
    );
    recordAudit(user.name, `录入硬件模块 ${name}（${id}）`, user.id);
    return ok(res, { id });
  }

  const assetMatch = /^\/assets\/([^/]+)\/([a-z-]+)$/.exec(path);
  if (assetMatch && req.method === 'POST') {
    const user = requireUser(req);
    const assetId = decodeURIComponent(assetMatch[1]);
    const act = assetMatch[2];
    const row = db.prepare('SELECT * FROM assets WHERE id = ?').get(assetId);
    if (!row) throw new HttpError(404, '硬件模块不存在');

    if (act === 'update') {
      requirePerm(user, 'action:asset.update', '没有编辑模块权限');
      const body = await readJsonBody(req);
      const name = String(body.name ?? row.name).trim();
      const model = String(body.model ?? row.model).trim();
      const category = String(body.category ?? row.category).trim();
      const location = String(body.location ?? row.location).trim();
      const datasheet = String(body.datasheet ?? row.datasheet).trim();
      if (!name || !model || !category || !location) throw new HttpError(400, '名称、型号、分类和位置不能为空');
      if (datasheet && !/^https?:\/\//i.test(datasheet)) throw new HttpError(400, '数据手册链接格式无效');
      db.prepare(
        'UPDATE assets SET name = ?, model = ?, category = ?, vendor = ?, location = ?, spec = ?, datasheet = ?, note = ? WHERE id = ?',
      ).run(
        name.slice(0, 60),
        model.slice(0, 70),
        category.slice(0, 30),
        String(body.vendor ?? row.vendor).trim().slice(0, 60),
        location.slice(0, 60),
        String(body.spec ?? row.spec).trim().slice(0, 100),
        datasheet,
        String(body.note ?? row.note).trim().slice(0, 300),
        assetId,
      );
      recordAudit(user.name, `编辑硬件模块 ${name}（${assetId}）`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'image') {
      requirePerm(user, 'action:asset.update', '没有上传模块图片权限');
      const { files } = await readBody(req, 12 * 1024 * 1024);
      const imgFile = files.image?.[0];
      const saved = await saveMediaFile('assets', imgFile, { allowedExts: ASSET_IMG_EXTS, maxBytes: 10 * 1024 * 1024 });
      db.prepare('UPDATE assets SET image = ? WHERE id = ?').run(saved.url, assetId);
      recordAudit(user.name, `更新硬件模块 ${row.name} 图片`, user.id);
      return ok(res, { image: saved.url });
    }

    if (act === 'maintenance') {
      requirePerm(user, 'action:asset.repair', '没有登记维修权限');
      if (getEffectiveAssetStatus(row) !== '空闲') throw new HttpError(400, '只有空闲状态的模块才能登记维修');
      const body = await readJsonBody(req);
      const desc = String(body.description || '').trim();
      if (!desc || desc.length > 200) throw new HttpError(400, '故障描述须为 1–200 字');
      db.prepare("UPDATE assets SET status = '维修中' WHERE id = ?").run(assetId);
      db.prepare("INSERT INTO maintenance (id, asset_id, description, actor, status, created) VALUES (?, ?, ?, ?, '维修中', ?)").run(
        uid('MT'),
        assetId,
        desc,
        user.name,
        nowIso(),
      );
      recordAudit(user.name, `登记模块维修：${row.name}（${desc}）`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'repair-complete') {
      requirePerm(user, 'action:asset.repair_complete', '没有完成维修权限');
      if (row.status !== '维修中') throw new HttpError(400, '该模块当前不在维修中');
      const now = nowIso();
      db.prepare("UPDATE assets SET status = '空闲' WHERE id = ?").run(assetId);
      db.prepare("UPDATE maintenance SET status = '已完成', completed = ?, completer = ? WHERE asset_id = ? AND status = '维修中'").run(
        now,
        user.name,
        assetId,
      );
      recordAudit(user.name, `完成模块维修：${row.name}`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'retire') {
      requirePerm(user, 'action:asset.retire', '没有报废模块权限');
      const st = getEffectiveAssetStatus(row);
      if (!['空闲', '维修中'].includes(st)) throw new HttpError(400, '使用中的模块不能直接报废，请先归还');
      const now = nowIso();
      db.prepare("UPDATE assets SET status = '已报废' WHERE id = ?").run(assetId);
      db.prepare("UPDATE maintenance SET status = '已报废', completed = ?, completer = ? WHERE asset_id = ? AND status = '维修中'").run(
        now,
        user.name,
        assetId,
      );
      recordAudit(user.name, `报废硬件模块 ${row.name}（${assetId}）`, user.id);
      return ok(res, { ok: true });
    }
  }

  // ── LOANS ─────────────────────────────────────────────────────────────
  if (path === '/loans' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:loan.create', '没有申请借用权限');
    const body = await readJsonBody(req);
    const assetIds = [...new Set(Array.isArray(body.assetIds) ? body.assetIds.map(String) : [])];
    const purpose = String(body.purpose || '').trim();
    const project = String(body.project || '').trim().slice(0, 60);
    const due = String(body.due || '').trim();

    if (!assetIds.length) throw new HttpError(400, '请至少选择一件硬件模块');
    if (!purpose || purpose.length > 300) throw new HttpError(400, '请填写用途说明（1–300 字）');
    if (!due || !Number.isFinite(Date.parse(due)) || Date.parse(due) <= Date.now()) {
      throw new HttpError(400, '预计归还时间必须晚于当前时间');
    }

    const myOpen = db
      .prepare("SELECT asset_ids FROM loans WHERE member_id = ? AND status IN ('待审批', '待发放')")
      .all(user.id);
    const myPendingAssets = new Set(myOpen.flatMap((r) => parseJsonSafe(r.asset_ids, [])));

    const assetNames = [];
    for (const aid of assetIds) {
      const a = db.prepare('SELECT * FROM assets WHERE id = ?').get(aid);
      if (!a) throw new HttpError(404, `模块 ${aid} 不存在`);
      if (getEffectiveAssetStatus(a) !== '空闲') throw new HttpError(400, `模块「${a.name}」当前不可借用`);
      if (myPendingAssets.has(aid)) throw new HttpError(400, `你已有针对「${a.name}」的待处理借用申请`);
      assetNames.push(a.name);
    }

    const id = uid('BR');
    const now = nowIso();
    db.prepare(
      `INSERT INTO loans (id, member_id, asset_ids, project, purpose, due, status, created)
       VALUES (?, ?, ?, ?, ?, ?, '待审批', ?)`,
    ).run(id, user.id, JSON.stringify(assetIds), project, purpose, new Date(due).toISOString(), now);

    // Notify reviewers
    const staff = db.prepare("SELECT * FROM members WHERE active = 1 AND removed = 0 AND role IN ('teacher','manager') AND id != ?").all(user.id);
    for (const s of staff) {
      createNotification({
        memberId: s.id,
        kind: 'loan_apply',
        title: `${user.name} 申请借用 ${assetNames.join('、')}`,
        body: purpose,
        refType: 'loan',
        refId: id,
        link: 'loans',
      });
    }
    invalidateBadges();
    recordAudit(user.name, `提交借用申请：${assetNames.join('、')}`, user.id);
    return ok(res, { id });
  }

  const loanMatch = /^\/loans\/([^/]+)\/([a-z-]+)$/.exec(path);
  if (loanMatch && req.method === 'POST') {
    const user = requireUser(req);
    const loanId = decodeURIComponent(loanMatch[1]);
    const act = loanMatch[2];
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
    if (!loan) throw new HttpError(404, '借用记录不存在');
    const owner = db.prepare('SELECT * FROM members WHERE id = ?').get(loan.member_id);
    const assetIds = parseJsonSafe(loan.asset_ids, []);

    if (act === 'review') {
      if (!canReviewRecord(user, owner, 'loan')) throw new HttpError(403, '没有审批此借用申请的权限');
      if (loan.status !== '待审批') throw new HttpError(400, '记录状态已改变，请刷新后重试');
      const body = await readJsonBody(req);
      const decision = String(body.decision || '');
      const opinion = String(body.opinion || '').trim().slice(0, 200);
      if (!['approve', 'reject'].includes(decision)) throw new HttpError(400, '无效的审批决定');
      if (decision === 'reject' && !opinion) throw new HttpError(400, '拒绝申请时必须填写审批意见');
      if (decision === 'approve' && Date.parse(loan.due) <= Date.now()) throw new HttpError(400, '预计归还时间已过期，无法批准');

      const nextStatus = decision === 'approve' ? '待发放' : '已拒绝';
      db.prepare('UPDATE loans SET status = ?, reviewer = ?, opinion = ?, reviewed = ? WHERE id = ?').run(
        nextStatus,
        user.id,
        opinion,
        nowIso(),
        loanId,
      );
      createNotification({
        memberId: loan.member_id,
        kind: 'loan_reviewed',
        title: `借用申请${decision === 'approve' ? '已批准，待发放' : '已拒绝'}`,
        body: opinion || (decision === 'approve' ? '请联系管理员领取硬件模块' : ''),
        refType: 'loan',
        refId: loanId,
        link: 'loans',
      });
      if (owner) triggerEmailRule('loan_reviewed', loanId, [owner], { status: nextStatus, opinion });
      invalidateBadges();
      recordAudit(user.name, `${decision === 'approve' ? '批准' : '拒绝'}了 ${owner?.name || ''} 的借用申请（${loanId}）`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'cancel') {
      requirePerm(user, 'action:loan.cancel', '没有撤销借用权限');
      if (loan.status !== '待审批') throw new HttpError(400, '只有待审批的借用申请才能撤销');
      if (loan.member_id !== user.id && !user.isSuperadmin && !['teacher', 'manager'].includes(user.role)) {
        throw new HttpError(403, '只能撤销自己的借用申请');
      }
      db.prepare("UPDATE loans SET status = '已撤销' WHERE id = ?").run(loanId);
      invalidateBadges();
      recordAudit(user.name, `撤销借用申请（${loanId}）`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'issue') {
      requirePerm(user, 'action:loan.issue', '没有发放设备权限');
      if (loan.status !== '待发放') throw new HttpError(400, '记录状态已改变，无法发放');
      if (Date.parse(loan.due) <= Date.now()) throw new HttpError(400, '预计归还时间已过期');
      for (const aid of assetIds) {
        const a = db.prepare('SELECT * FROM assets WHERE id = ?').get(aid);
        if (!a || getEffectiveAssetStatus(a) !== '空闲') {
          throw new HttpError(400, `模块「${a?.name || aid}」当前不是空闲状态，无法发放`);
        }
      }
      db.prepare("UPDATE loans SET status = '使用中', issuer = ?, issued = ? WHERE id = ?").run(user.id, nowIso(), loanId);
      createNotification({
        memberId: loan.member_id,
        kind: 'loan_issued',
        title: '借用设备已发放',
        body: `请按期于 ${loan.due.slice(0, 10)} 前归还`,
        refType: 'loan',
        refId: loanId,
        link: 'loans',
      });
      if (owner) triggerEmailRule('loan_issued', loanId, [owner], { due: loan.due.slice(0, 10) });
      invalidateBadges();
      recordAudit(user.name, `发放借用设备给 ${owner?.name || ''}（${loanId}）`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'request-return') {
      requirePerm(user, 'action:loan.request_return', '没有申请归还权限');
      if (loan.member_id !== user.id) throw new HttpError(403, '只能由借用人本人发起归还申请');
      if (loan.status !== '使用中') throw new HttpError(400, '记录状态已改变，请刷新后重试');
      db.prepare("UPDATE loans SET status = '待确认归还', return_requested = ? WHERE id = ?").run(nowIso(), loanId);
      const staff = db.prepare("SELECT id FROM members WHERE active = 1 AND removed = 0 AND role IN ('teacher','manager') AND id != ?").all(user.id);
      for (const s of staff) {
        createNotification({
          memberId: s.id,
          kind: 'loan_return_requested',
          title: `${user.name} 申请归还借用设备`,
          refType: 'loan',
          refId: loanId,
          link: 'loans',
        });
      }
      invalidateBadges();
      recordAudit(user.name, `提交设备归还申请（${loanId}）`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'receive') {
      requirePerm(user, 'action:loan.receive', '没有验收归还权限');
      if (loan.status !== '待确认归还') throw new HttpError(400, '记录状态已改变，请刷新后重试');
      const body = await readJsonBody(req);
      const damagedIds = (Array.isArray(body.damagedIds) ? body.damagedIds : []).filter((id) => assetIds.includes(id));
      const note = String(body.note || '').trim().slice(0, 200);
      if (damagedIds.length && !note) throw new HttpError(400, '勾选损坏设备时必须填写验收说明');
      const now = nowIso();
      db.prepare("UPDATE loans SET status = '已归还', receiver = ?, returned = ?, return_note = ? WHERE id = ?").run(
        user.id,
        now,
        note,
        loanId,
      );
      for (const aid of damagedIds) {
        db.prepare("UPDATE assets SET status = '维修中' WHERE id = ?").run(aid);
        db.prepare("INSERT INTO maintenance (id, asset_id, description, actor, status, created) VALUES (?, ?, ?, ?, '维修中', ?)").run(
          uid('MT'),
          aid,
          `归还验收异常：${note}`,
          user.name,
          now,
        );
      }
      const isOverdue = Date.parse(loan.due) < Date.now();
      if (!isOverdue && !damagedIds.length) {
        awardPointsByRule('loan_ontime', loan.member_id, { refId: loanId, actorId: user.id });
      } else if (isOverdue) {
        awardPointsByRule('loan_overdue', loan.member_id, { refId: loanId, actorId: user.id });
      }
      createNotification({
        memberId: loan.member_id,
        kind: 'loan_returned',
        title: '设备归还已验收',
        body: damagedIds.length ? `验收备注：${note}` : '设备完好归还，感谢配合',
        refType: 'loan',
        refId: loanId,
        link: 'loans',
      });
      invalidateBadges();
      recordAudit(user.name, `验收 ${owner?.name || ''} 归还设备（${loanId}）`, user.id);
      return ok(res, { ok: true });
    }
  }

  // ── LEAVES ────────────────────────────────────────────────────────────
  if (path === '/leaves' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:leave.create', '没有请假申请权限');
    const body = await readJsonBody(req);
    const start = String(body.start || '').trim();
    const end = String(body.end || '').trim();
    const reason = String(body.reason || '').trim();
    if (!start || !end || !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) {
      throw new HttpError(400, '请填写有效的开始和结束时间');
    }
    if (Date.parse(end) <= Date.parse(start) || Date.parse(end) <= Date.now()) {
      throw new HttpError(400, '结束时间必须晚于开始时间和当前时间');
    }
    if (!reason || reason.length > 300) throw new HttpError(400, '请假事由须为 1–300 字');
    const startIso = new Date(start).toISOString();
    const endIso = new Date(end).toISOString();
    const overlap = db
      .prepare("SELECT id FROM leaves WHERE member_id = ? AND status IN ('待审批','已通过') AND start < ? AND end > ? LIMIT 1")
      .get(user.id, endIso, startIso);
    if (overlap) throw new HttpError(400, '与你已有的请假时间段存在重叠');

    const id = uid('LVQ');
    db.prepare("INSERT INTO leaves (id, member_id, start, end, reason, status, created) VALUES (?, ?, ?, ?, ?, '待审批', ?)").run(
      id,
      user.id,
      startIso,
      endIso,
      reason,
      nowIso(),
    );
    const staff = db.prepare("SELECT id FROM members WHERE active = 1 AND removed = 0 AND role IN ('teacher','manager') AND id != ?").all(user.id);
    for (const s of staff) {
      createNotification({
        memberId: s.id,
        kind: 'leave_apply',
        title: `${user.name} 提交了请假申请`,
        body: reason,
        refType: 'leave',
        refId: id,
        link: 'leaves',
      });
    }
    invalidateBadges();
    recordAudit(user.name, `提交请假申请（${reason.slice(0, 30)}）`, user.id);
    return ok(res, { id });
  }

  const leaveMatch = /^\/leaves\/([^/]+)\/([a-z-]+)$/.exec(path);
  if (leaveMatch && req.method === 'POST') {
    const user = requireUser(req);
    const leaveId = decodeURIComponent(leaveMatch[1]);
    const act = leaveMatch[2];
    const leave = db.prepare('SELECT * FROM leaves WHERE id = ?').get(leaveId);
    if (!leave) throw new HttpError(404, '请假记录不存在');
    const owner = db.prepare('SELECT * FROM members WHERE id = ?').get(leave.member_id);

    if (act === 'review') {
      if (!canReviewRecord(user, owner, 'leave')) throw new HttpError(403, '没有审批此请假申请的权限');
      if (leave.status !== '待审批') throw new HttpError(400, '记录状态已改变，请刷新后重试');
      const body = await readJsonBody(req);
      const decision = String(body.decision || '');
      const opinion = String(body.opinion || '').trim().slice(0, 200);
      if (!['approve', 'reject'].includes(decision)) throw new HttpError(400, '无效的审批决定');
      if (decision === 'reject' && !opinion) throw new HttpError(400, '拒绝申请时必须填写审批意见');
      if (decision === 'approve' && Date.parse(leave.end) <= Date.now()) throw new HttpError(400, '请假时间已过期');

      const nextStatus = decision === 'approve' ? '已通过' : '已拒绝';
      db.prepare('UPDATE leaves SET status = ?, reviewer = ?, opinion = ?, reviewed = ? WHERE id = ?').run(
        nextStatus,
        user.id,
        opinion,
        nowIso(),
        leaveId,
      );
      createNotification({
        memberId: leave.member_id,
        kind: 'leave_reviewed',
        title: `请假申请${nextStatus}`,
        body: opinion,
        refType: 'leave',
        refId: leaveId,
        link: 'leaves',
      });
      if (owner) triggerEmailRule('leave_result', leaveId, [owner], { status: nextStatus, opinion });
      invalidateBadges();
      recordAudit(user.name, `${decision === 'approve' ? '批准' : '拒绝'}了 ${owner?.name || ''} 的请假申请`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'cancel') {
      requirePerm(user, 'action:leave.cancel', '没有撤销请假权限');
      if (leave.member_id !== user.id) throw new HttpError(403, '只能撤销自己的请假申请');
      if (leave.status !== '待审批') throw new HttpError(400, '只能撤销待审批的请假申请');
      db.prepare("UPDATE leaves SET status = '已撤销' WHERE id = ?").run(leaveId);
      invalidateBadges();
      recordAudit(user.name, '撤销请假申请', user.id);
      return ok(res, { ok: true });
    }

    if (act === 'revert') {
      requirePerm(user, 'action:leave.create', '没有销假权限');
      if (leave.member_id !== user.id) throw new HttpError(403, '只能对自己的请假销假');
      if (leave.status !== '已通过' || Date.parse(leave.end) <= Date.now()) {
        throw new HttpError(400, '仅未结束的已通过请假支持销假');
      }
      db.prepare("UPDATE leaves SET status = '已销假' WHERE id = ?").run(leaveId);
      recordAudit(user.name, '办理销假', user.id);
      return ok(res, { ok: true });
    }
  }

  // ── COMPETITIONS ──────────────────────────────────────────────────────
  if (path === '/competitions' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:competition.create', '没有创建比赛权限');
    const c = validateCompetitionPayload(await readJsonBody(req));
    const id = uid('COMP');
    const now = nowIso();
    db.prepare(
      `INSERT INTO competitions (id, name, short_name, organizer, level, category, season_year, registration_start, registration_end, start, end, schedule_note, location, owner_id, team_size, link, summary, requirements, archived, schedule_windows, stages, interest_ids, created, updated)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, '[]', ?, ?)`,
    ).run(
      id, c.name, c.shortName, c.organizer, c.level, c.category, c.seasonYear,
      c.registrationStart, c.registrationEnd, c.start, c.end, c.scheduleNote,
      c.location, c.ownerId, c.teamSize, c.link, c.summary, c.requirements,
      JSON.stringify(c.scheduleWindows), JSON.stringify(c.stages), now, now,
    );
    const activeMembers = db.prepare("SELECT id FROM members WHERE active = 1 AND removed = 0 AND role != 'assess' AND id != ?").all(user.id);
    for (const m of activeMembers) {
      createNotification({
        memberId: m.id,
        kind: 'competition_published',
        title: `新比赛发布：${c.name}`,
        body: `${c.level} · ${c.organizer}`,
        refType: 'competition',
        refId: id,
        link: 'competitions',
      });
    }
    invalidateBadges();
    recordAudit(user.name, `创建比赛：${c.name}`, user.id);
    return ok(res, { id });
  }

  const compMatch = /^\/competitions\/([^/]+)\/(update|archive|interest)$/.exec(path);
  if (compMatch && req.method === 'POST') {
    const user = requireUser(req);
    const compId = decodeURIComponent(compMatch[1]);
    const act = compMatch[2];
    const row = db.prepare('SELECT * FROM competitions WHERE id = ?').get(compId);
    if (!row) throw new HttpError(404, '比赛不存在');

    if (act === 'update') {
      requirePerm(user, 'action:competition.update', '没有编辑比赛权限');
      const c = validateCompetitionPayload(await readJsonBody(req));
      db.prepare(
        `UPDATE competitions SET name=?, short_name=?, organizer=?, level=?, category=?, season_year=?, registration_start=?, registration_end=?, start=?, end=?, schedule_note=?, location=?, owner_id=?, team_size=?, link=?, summary=?, requirements=?, schedule_windows=?, stages=?, updated=? WHERE id=?`,
      ).run(
        c.name, c.shortName, c.organizer, c.level, c.category, c.seasonYear,
        c.registrationStart, c.registrationEnd, c.start, c.end, c.scheduleNote,
        c.location, c.ownerId, c.teamSize, c.link, c.summary, c.requirements,
        JSON.stringify(c.scheduleWindows), JSON.stringify(c.stages), nowIso(), compId,
      );
      recordAudit(user.name, `更新比赛：${c.name}`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'archive') {
      requirePerm(user, 'action:competition.archive', '没有归档比赛权限');
      const body = await readJsonBody(req);
      const archived = Boolean(body.archived);
      db.prepare('UPDATE competitions SET archived = ?, updated = ? WHERE id = ?').run(archived ? 1 : 0, nowIso(), compId);
      recordAudit(user.name, `${archived ? '归档' : '取消归档'}比赛：${row.name}`, user.id);
      return ok(res, { ok: true });
    }

    if (act === 'interest') {
      requirePerm(user, 'page:competitions', '没有查看比赛权限');
      if (user.role === 'assess') throw new HttpError(403, '仅正式成员可登记参赛意向');
      const body = await readJsonBody(req);
      const interested = Boolean(body.interested);
      // Read after the last await so simultaneous signups don't overwrite each other.
      const row = db.prepare('SELECT * FROM competitions WHERE id = ?').get(compId);
      if (!row) throw new HttpError(404, '比赛不存在');
      const cur = new Set(parseJsonSafe(row.interest_ids, []));
      if (interested) {
        if (row.archived) throw new HttpError(400, '已归档比赛无法登记意向');
        const stages = parseJsonSafe(row.stages, []);
        const candidates = [row.start, row.end, ...stages.filter((s) => s.opening && !s.tentative).map((s) => (/^\d{4}-\d{2}-\d{2}$/.test(s.at) ? `${s.at}T00:00:00+08:00` : s.at))]
          .map((t) => (t ? Date.parse(t) : NaN))
          .filter(Number.isFinite);
        if (candidates.length && Date.now() >= Math.min(...candidates)) {
          throw new HttpError(400, '比赛已开始或已结束，无法新登记意向');
        }
        cur.add(user.id);
      } else {
        cur.delete(user.id);
      }
      const updated = nowIso();
      const interestIds = [...cur];
      db.prepare('UPDATE competitions SET interest_ids = ?, updated = ? WHERE id = ?').run(
        JSON.stringify(interestIds), updated, compId,
      );
      return ok(res, { interested, interestIds, patch:{ competition:{id:compId,interestIds,updated} } });
    }
  }

  return false;
}
