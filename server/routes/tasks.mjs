import {
  awardPointsByRule,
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

const TASK_FILE_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.mp4', '.mov', '.pdf', '.zip', '.rar', '.7z', '.doc', '.docx', '.txt', '.md'];
const TASK_MEDIA_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.mp4', '.mov'];

function isUserInGroup(userId, groupId) {
  if (!groupId) return false;
  const g = getDb().prepare('SELECT members FROM groups WHERE id = ?').get(groupId);
  return g ? parseJsonSafe(g.members, []).includes(userId) : false;
}

function canEditTask(user, task) {
  return (
    user.can('action:task.update') ||
    task.creator_id === user.id ||
    isUserInGroup(user.id, task.group_id)
  );
}

export async function handleTaskRoutes(req, res, url, path) {
  const db = getDb();

  // POST /tasks
  if (path === '/tasks' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:task.create', '没有创建任务权限');
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    if (!title || title.length > 60) throw new HttpError(400, '任务标题须为 1–60 字');
    const description = String(body.description || '').trim().slice(0, 500);
    const priority = ['low', 'normal', 'high', 'urgent'].includes(body.priority) ? body.priority : 'normal';
    const status = ['todo', 'doing', 'done'].includes(body.status) ? body.status : 'todo';
    const assigneeId = String(body.assigneeId || '').trim();
    const reviewerId = String(body.reviewerId || '').trim();
    const groupId = String(body.groupId || '').trim();
    const due = body.due ? new Date(body.due).toISOString() : null;
    const id = uid('TASK');
    const now = nowIso();

    db.prepare(
      `INSERT INTO tasks (id, title, description, status, priority, assignee_id, creator_id, group_id, reviewer_id, due, created, updated, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, title, description, status, priority, assigneeId, user.id, groupId, reviewerId, due, now, now, status === 'done' ? now : null);

    if (assigneeId && assigneeId !== user.id) {
      createNotification({
        memberId: assigneeId,
        kind: 'task_assigned',
        title: `收到新任务：${title}`,
        body: description,
        refType: 'task',
        refId: id,
        link: `task/${id}`,
      });
      const assignee = db.prepare('SELECT * FROM members WHERE id = ?').get(assigneeId);
      if (assignee) triggerEmailRule('task_assigned', id, [assignee], { title, due: due ? due.slice(0, 10) : '未设定' });
    }
    invalidateBadges();
    recordAudit(user.name, `创建任务：${title}`, user.id);
    return ok(res, { id });
  }

  // POST /tasks/batch
  if (path === '/tasks/batch' && req.method === 'POST') {
    const user = requireUser(req);
    requirePerm(user, 'action:task.create', '没有创建任务权限');
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    const assigneeIds = [...new Set((Array.isArray(body.assigneeIds) ? body.assigneeIds : []).map(String).filter(Boolean))];
    if (!title || title.length > 60) throw new HttpError(400, '任务标题须为 1–60 字');
    if (!assigneeIds.length) throw new HttpError(400, '请至少选择一位负责人');

    const description = String(body.description || '').trim().slice(0, 500);
    const priority = ['low', 'normal', 'high', 'urgent'].includes(body.priority) ? body.priority : 'normal';
    const reviewerId = String(body.reviewerId || '').trim();
    const groupId = String(body.groupId || '').trim();
    const due = body.due ? new Date(body.due).toISOString() : null;
    const now = nowIso();
    const ids = [];

    for (const aid of assigneeIds) {
      const id = uid('TASK');
      ids.push(id);
      db.prepare(
        `INSERT INTO tasks (id, title, description, status, priority, assignee_id, creator_id, group_id, reviewer_id, due, created, updated)
         VALUES (?, ?, ?, 'todo', ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, title, description, priority, aid, user.id, groupId, reviewerId, due, now, now);
      if (aid !== user.id) {
        createNotification({
          memberId: aid,
          kind: 'task_assigned',
          title: `收到新任务：${title}`,
          body: description,
          refType: 'task',
          refId: id,
          link: `task/${id}`,
        });
      }
    }
    invalidateBadges();
    recordAudit(user.name, `批量创建任务「${title}」（${ids.length} 人）`, user.id);
    return ok(res, { ids });
  }

  // /tasks/:id/:action
  const tMatch = /^\/tasks\/([^/]+)\/([a-z-]+)$/.exec(path);
  if (!tMatch) return false;
  const tid = decodeURIComponent(tMatch[1]);
  const act = tMatch[2];
  const user = requireUser(req);
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(tid);
  if (!task) throw new HttpError(404, '任务不存在');

  if (act === 'detail' && req.method === 'GET') {
    requirePerm(user, 'page:tasks', '没有查看任务权限');
    const members = new Map(db.prepare('SELECT id, name FROM members').all().map((m) => [m.id, m.name]));
    const groupName = task.group_id ? db.prepare('SELECT name FROM groups WHERE id = ?').get(task.group_id)?.name || '' : '';
    const logs = db
      .prepare('SELECT actor, text, at FROM operation_logs WHERE text LIKE ? ORDER BY at DESC LIMIT 30')
      .all(`%${task.title}%`)
      .map((l) => ({ actor: l.actor, text: l.text, at: l.at }));

    return ok(res, {
      task: {
        id: task.id,
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        assigneeId: task.assignee_id || '',
        assigneeName: members.get(task.assignee_id) || '',
        creatorId: task.creator_id || '',
        groupId: task.group_id || '',
        groupName,
        reviewerId: task.reviewer_id || '',
        reviewerName: members.get(task.reviewer_id) || '',
        reviewedByName: members.get(task.reviewed_by_id) || '',
        reviewedAt: task.reviewed_at || null,
        submittedAt: task.submitted_at || null,
        completedAt: task.completed_at || null,
        due: task.due || null,
        created: task.created,
        updated: task.updated,
        submission: task.submission || '',
        reviewOpinion: task.review_opinion || '',
        completionNote: task.completion_note || '',
        score: task.score ?? null,
        canDelete:
          user.can('action:task.delete') &&
          !['submitted', 'done'].includes(task.status) &&
          (user.isSuperadmin || ['teacher', 'manager'].includes(user.role) || task.creator_id === user.id),
        canAttach:
          user.can('action:task.attachment') &&
          (canEditTask(user, task) || task.assignee_id === user.id),
        media: parseJsonSafe(task.media, []),
        attachments: parseJsonSafe(task.attachments, []),
      },
      editable: canEditTask(user, task) && task.status !== 'submitted',
      logs,
    });
  }

  if (act === 'update' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const isStartOnly = Object.keys(body).length === 1 && body.status === 'doing' && task.status === 'todo' && task.assignee_id === user.id;
    if (!isStartOnly && !canEditTask(user, task)) throw new HttpError(403, '没有编辑此任务的权限');
    if (task.status === 'submitted' && body.status !== undefined) {
      throw new HttpError(400, '已提交审核的任务不能直接更改状态');
    }

    const title = body.title !== undefined ? String(body.title).trim().slice(0, 60) : task.title;
    if (!title) throw new HttpError(400, '任务标题不能为空');
    const description = body.description !== undefined ? String(body.description).trim().slice(0, 500) : task.description;
    const priority = body.priority && ['low', 'normal', 'high', 'urgent'].includes(body.priority) ? body.priority : task.priority;
    const status = body.status && ['todo', 'doing', 'done'].includes(body.status) ? body.status : task.status;
    const assigneeId = body.assigneeId !== undefined ? String(body.assigneeId || '').trim() : task.assignee_id;
    const reviewerId = body.reviewerId !== undefined ? String(body.reviewerId || '').trim() : task.reviewer_id;
    const groupId = body.groupId !== undefined ? String(body.groupId || '').trim() : task.group_id;
    const due = body.due !== undefined ? (body.due ? new Date(body.due).toISOString() : null) : task.due;
    const completionNote = body.completionNote !== undefined ? String(body.completionNote || '').trim().slice(0, 2000) : task.completion_note;
    const now = nowIso();
    const completedAt = status === 'done' ? task.completed_at || now : task.completed_at;

    db.prepare(
      `UPDATE tasks SET title=?, description=?, status=?, priority=?, assignee_id=?, reviewer_id=?, group_id=?, due=?, completion_note=?, completed_at=?, updated=? WHERE id=?`,
    ).run(title, description, status, priority, assigneeId, reviewerId, groupId, due, completionNote, completedAt, now, tid);
    invalidateBadges();
    recordAudit(user.name, `更新任务「${title}」`, user.id);
    return ok(res, { ok: true });
  }

  if (act === 'delete' && req.method === 'POST') {
    requirePerm(user, 'action:task.delete', '没有删除任务权限');
    if (['submitted', 'done'].includes(task.status)) throw new HttpError(400, '已提交或已完成的任务不能删除');
    if (!user.isSuperadmin && !['teacher', 'manager'].includes(user.role) && task.creator_id !== user.id) {
      throw new HttpError(403, '仅创建者或管理员可删除该任务');
    }
    db.prepare('DELETE FROM tasks WHERE id = ?').run(tid);
    invalidateBadges();
    recordAudit(user.name, `删除任务「${task.title}」`, user.id);
    return ok(res, { ok: true });
  }

  if (act === 'submit' && req.method === 'POST') {
    if (task.assignee_id !== user.id && !canEditTask(user, task)) {
      throw new HttpError(403, '只有任务负责人或管理员可提交成果');
    }
    if (!['todo', 'doing'].includes(task.status)) throw new HttpError(400, '当前任务状态不可提交');
    const { fields, files } = await readBody(req, 120 * 1024 * 1024);
    const submission = String(fields.submission || '').trim();
    if (!submission || submission.length > 4000) throw new HttpError(400, '提交说明须为 1–4000 字');

    const existing = parseJsonSafe(task.attachments, []);
    for (const f of files.file || []) {
      const saved = await saveMediaFile('tasks', f, { allowedExts: TASK_FILE_EXTS, maxBytes: 100 * 1024 * 1024 });
      existing.push({ name: saved.name, url: saved.url });
    }
    const now = nowIso();
    db.prepare(
      "UPDATE tasks SET status = 'submitted', submission = ?, attachments = ?, submitted_at = ?, updated = ? WHERE id = ?",
    ).run(submission, JSON.stringify(existing), now, now, tid);

    const reviewerIds = task.reviewer_id
      ? [task.reviewer_id]
      : db.prepare("SELECT id FROM members WHERE active = 1 AND removed = 0 AND role IN ('teacher','manager') AND id != ?").all(user.id).map((m) => m.id);
    for (const rid of reviewerIds) {
      createNotification({
        memberId: rid,
        kind: 'task_submitted',
        title: `${user.name} 提交了任务「${task.title}」待验收`,
        body: submission.slice(0, 120),
        refType: 'task',
        refId: tid,
        link: `task/${tid}`,
      });
    }
    invalidateBadges();
    recordAudit(user.name, `提交任务成果「${task.title}」`, user.id);
    return ok(res, { ok: true });
  }

  if (act === 'review' && req.method === 'POST') {
    requirePerm(user, 'action:task.review', '没有任务验收权限');
    if (task.status !== 'submitted') throw new HttpError(400, '该任务尚未提交审核');
    if (task.assignee_id && task.assignee_id === user.id && !user.isSuperadmin) {
      throw new HttpError(403, '不能验收自己负责的任务');
    }
    if (task.reviewer_id && task.reviewer_id !== user.id && !user.isSuperadmin) {
      throw new HttpError(403, '该任务已指定其他验收人');
    }
    const body = await readJsonBody(req);
    const decision = String(body.decision || '');
    const opinion = String(body.opinion || '').trim().slice(0, 2000);
    if (!['approve', 'reject'].includes(decision)) throw new HttpError(400, '无效的验收决定');
    if (decision === 'reject' && !opinion) throw new HttpError(400, '退回任务时请填写修改意见');
    let score = null;
    if (decision === 'approve' && body.score != null && body.score !== '') {
      const s = Number(body.score);
      if (!Number.isInteger(s) || s < 1 || s > 5) throw new HttpError(400, '评分须为 1–5 整数');
      score = s;
    }

    const now = nowIso();
    const nextStatus = decision === 'approve' ? 'done' : 'doing';
    db.prepare(
      'UPDATE tasks SET status=?, reviewed_by_id=?, reviewed_at=?, review_opinion=?, score=?, completed_at=?, updated=? WHERE id=?',
    ).run(nextStatus, user.id, now, opinion, score, nextStatus === 'done' ? now : task.completed_at, now, tid);

    if (nextStatus === 'done' && task.assignee_id) {
      awardPointsByRule('task_complete', task.assignee_id, {
        multiplier: score || 3,
        reason: `完成任务：${task.title}`,
        refId: tid,
        actorId: user.id,
      });
    }
    if (task.assignee_id) {
      createNotification({
        memberId: task.assignee_id,
        kind: decision === 'approve' ? 'task_reviewed' : 'task_rejected',
        title: `任务「${task.title}」${decision === 'approve' ? '验收通过' : '已退回修改'}`,
        body: opinion,
        refType: 'task',
        refId: tid,
        link: `task/${tid}`,
      });
    }
    invalidateBadges();
    recordAudit(user.name, `${decision === 'approve' ? '验收通过' : '退回'}任务「${task.title}」`, user.id);
    return ok(res, { ok: true });
  }

  if (act === 'score' && req.method === 'POST') {
    requirePerm(user, 'action:task.score', '没有任务评分权限');
    if (task.status !== 'done') throw new HttpError(400, '仅已完成的任务可评分');
    if (task.score != null) throw new HttpError(400, '该任务已评过分');
    const body = await readJsonBody(req);
    const score = Number(body.score);
    if (!Number.isInteger(score) || score < 1 || score > 5) throw new HttpError(400, '评分须为 1–5 整数');
    db.prepare('UPDATE tasks SET score = ?, updated = ? WHERE id = ?').run(score, nowIso(), tid);
    if (task.assignee_id) {
      awardPointsByRule('task_complete', task.assignee_id, {
        multiplier: score,
        reason: `任务评分：${task.title}（${score}星）`,
        refId: tid,
        actorId: user.id,
      });
      createNotification({
        memberId: task.assignee_id,
        kind: 'task_scored',
        title: `任务「${task.title}」获得 ${score} 星评分`,
        refType: 'task',
        refId: tid,
        link: `task/${tid}`,
      });
    }
    invalidateBadges();
    recordAudit(user.name, `为任务「${task.title}」评定 ${score} 星`, user.id);
    return ok(res, { ok: true });
  }

  if (act === 'attachment' && req.method === 'POST') {
    requirePerm(user, 'action:task.attachment', '没有上传任务附件权限');
    if (!canEditTask(user, task) && task.assignee_id !== user.id) throw new HttpError(403, '无权上传此任务附件');
    const { files } = await readBody(req, 120 * 1024 * 1024);
    const list = parseJsonSafe(task.attachments, []);
    for (const f of files.file || []) {
      const saved = await saveMediaFile('tasks', f, { allowedExts: TASK_FILE_EXTS, maxBytes: 100 * 1024 * 1024 });
      list.push({ name: saved.name, url: saved.url });
    }
    db.prepare('UPDATE tasks SET attachments = ?, updated = ? WHERE id = ?').run(JSON.stringify(list), nowIso(), tid);
    recordAudit(user.name, `上传任务附件「${task.title}」`, user.id);
    return ok(res, { attachments: list });
  }

  if (act === 'image' && req.method === 'POST') {
    if (!canEditTask(user, task)) throw new HttpError(403, '无权上传任务示例媒体');
    const { files } = await readBody(req, 120 * 1024 * 1024);
    const list = parseJsonSafe(task.media, []);
    for (const f of files.file || []) {
      const saved = await saveMediaFile('tasks', f, { allowedExts: TASK_MEDIA_EXTS, maxBytes: 100 * 1024 * 1024 });
      list.push({ name: saved.name, url: saved.url });
    }
    db.prepare('UPDATE tasks SET media = ?, updated = ? WHERE id = ?').run(JSON.stringify(list), nowIso(), tid);
    recordAudit(user.name, `上传任务示例媒体「${task.title}」`, user.id);
    return ok(res, { media: list });
  }

  return false;
}
