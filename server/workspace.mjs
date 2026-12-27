import {
  canReviewRecord,
  computeCycleState,
  getCurrentCycle,
  memberRowToClient,
  parseJsonSafe,
  PLAIN_ROLES,
} from './auth.mjs';
import { ALL_NAV_ITEMS, getAccessRevision, getDb, getKv, nowIso } from './db.mjs';

const RANK_LADDER = [
  { exp: 0, title: '萌新探索者' },
  { exp: 100, title: '电路学徒' },
  { exp: 300, title: '嵌入式工匠' },
  { exp: 600, title: '系统架构师' },
  { exp: 1000, title: '赛场先锋' },
  { exp: 1600, title: '具身大师' },
];

export function computeRankProgress(exp) {
  const val = Math.max(0, Number(exp || 0));
  let cur = RANK_LADDER[0];
  let next = null;
  for (let i = 0; i < RANK_LADDER.length; i++) {
    if (val >= RANK_LADDER[i].exp) {
      cur = RANK_LADDER[i];
      next = RANK_LADDER[i + 1] || null;
    }
  }
  if (!next) {
    return { exp: val, title: cur.title, nextExp: null, nextTitle: '', left: 0, pct: 100 };
  }
  const span = Math.max(1, next.exp - cur.exp);
  const pct = Math.min(100, Math.max(0, Math.round(((val - cur.exp) / span) * 100)));
  return { exp: val, title: cur.title, nextExp: next.exp, nextTitle: next.title, left: Math.max(0, next.exp - val), pct };
}

export function buildMemberProfile(memberId) {
  const db = getDb();
  const m = db.prepare('SELECT * FROM members WHERE id = ?').get(memberId);
  const levels = db.prepare('SELECT * FROM levels ORDER BY ord ASC, created ASC').all();
  const levelMap = new Map(levels.map((l) => [l.id, l]));
  const subs = db
    .prepare('SELECT * FROM level_submissions WHERE member_id = ? ORDER BY COALESCE(reviewed_at, submitted_at) DESC')
    .all(memberId);

  const passed = subs.filter((s) => s.status === 'passed' || s.status === 'done');
  const pendingCount = subs.filter((s) => s.status === 'pending').length;
  const rejectedCount = subs.filter((s) => s.status === 'rejected').length;
  const stars = passed.reduce((a, b) => a + Number(b.stars || 0), 0);
  const scoreTotal = passed.reduce((a, b) => a + Number(b.score || 0), 0);
  const firstPassCount = passed.filter((s) => s.first_pass).length;

  const chains = {};
  const chainsProgress = {};
  for (const l of levels) {
    chainsProgress[l.chain] ||= { total: 0 };
    chainsProgress[l.chain].total += 1;
    chains[l.chain] ||= 0;
  }
  for (const s of passed) {
    const l = levelMap.get(s.level_id);
    if (l) chains[l.chain] = (chains[l.chain] || 0) + 1;
  }

  const exp = Math.max(Number(m?.exp || 0), scoreTotal + stars * 15 + firstPassCount * 30);
  const rankProgress = computeRankProgress(exp);

  const badges = [
    { title: '初出茅庐', desc: '通过第 1 个技能关卡', earned: passed.length >= 1, tier: 1 },
    { title: '连战连捷', desc: '累计通过 3 个技能关卡', earned: passed.length >= 3, tier: 2 },
    { title: '首通先锋', desc: '获得任意关卡首个通关', earned: firstPassCount >= 1, tier: 2 },
    { title: '满星达人', desc: '累计获得 10 颗星', earned: stars >= 10, tier: 3 },
  ];

  const recent = passed.slice(0, 8).map((s) => {
    const l = levelMap.get(s.level_id);
    return {
      levelId: s.level_id,
      title: l?.title || s.level_id,
      chain: l?.chain || '',
      chapter: l?.chapter || '',
      score: Number(s.score || 0),
      stars: Number(s.stars || 0),
      reviewedAt: s.reviewed_at || s.submitted_at,
    };
  });

  return {
    exp,
    rankTitle: rankProgress.title,
    rankProgress,
    passCount: passed.length,
    stars,
    scoreTotal,
    firstPassCount,
    pendingCount,
    rejectedCount,
    chains,
    chainsProgress,
    badges,
    recent,
  };
}

export function buildRecruitRankings(cycleId = null) {
  const db = getDb();
  const targetCycle = cycleId
    ? db.prepare('SELECT * FROM recruit_cycles WHERE id = ?').get(cycleId)
    : getCurrentCycle();
  if (!targetCycle) return [];

  const assessments = db
    .prepare('SELECT * FROM assessments WHERE cycle_id = ?')
    .all(targetCycle.id);
  const memberIds = assessments.map((a) => a.member_id);
  if (!memberIds.length) return [];

  const members = db.prepare('SELECT * FROM members').all();
  const memberMap = new Map(members.map((m) => [m.id, m]));
  const subs = db.prepare("SELECT * FROM level_submissions WHERE status IN ('passed', 'done')").all();
  const subsByMember = new Map();
  for (const s of subs) {
    if (!subsByMember.has(s.member_id)) subsByMember.set(s.member_id, []);
    subsByMember.get(s.member_id).push(s);
  }

  const rows = assessments.map((a) => {
    const m = memberMap.get(a.member_id);
    const list = (subsByMember.get(a.member_id) || []).filter((s) => {
      if (!a.deadline) return true;
      return !s.submitted_at || Date.parse(s.submitted_at) <= Date.parse(a.deadline) + 60000;
    });
    const score = list.reduce((acc, s) => acc + Number(s.score || 0), 0);
    const stars = list.reduce((acc, s) => acc + Number(s.stars || 0), 0);
    return {
      memberId: a.member_id,
      name: m?.name || '',
      number: m?.number || '',
      className: m?.class_name || '',
      score,
      passedLevels: list.length,
      stars,
      historical: Boolean(cycleId && !targetCycle.is_current),
      scoreUntil: a.deadline || null,
    };
  });

  rows.sort((a, b) => b.score - a.score || b.passedLevels - a.passedLevels || b.stars - a.stars);
  return rows.map((r, i) => ({ rank: i + 1, ...r }));
}

export function isAnnouncementVisibleTo(ann, user, userGroupIds) {
  if (!ann.active) return false;
  if (ann.scope === 'all' || !ann.scope) return true;
  if (ann.scope === 'group') return userGroupIds.has(ann.group_id);
  if (ann.scope === 'members') {
    const ids = parseJsonSafe(ann.member_ids, []);
    return ids.includes(user.id);
  }
  return true;
}

export function isUpdateVisibleTo(upd, user, userGroupIds) {
  if (upd.status !== 'published') return false;
  if (upd.scope === 'all' || !upd.scope) return true;
  if (upd.scope === 'group') return userGroupIds.has(upd.group_id);
  if (upd.scope === 'members') return parseJsonSafe(upd.member_ids, []).includes(user.id);
  return true;
}

export function buildTodos(user) {
  const db = getDb();
  const members = db.prepare('SELECT * FROM members').all();
  const memberMap = new Map(members.map((m) => [m.id, m]));
  const assets = db.prepare('SELECT id, name FROM assets').all();
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const todos = [];

  // Loans needing review / issue / receive or overdue
  const loans = db.prepare('SELECT * FROM loans').all();
  for (const l of loans) {
    const owner = memberMap.get(l.member_id);
    const assetIds = parseJsonSafe(l.asset_ids, []);
    const names = assetIds.map((id) => assetMap.get(id)?.name || id).join('、');
    if (l.status === '待审批' && canReviewRecord(user, owner, 'loan')) {
      todos.push({
        id: `loan:${l.id}`,
        refType: 'loan',
        refId: l.id,
        review: true,
        view: 'loans',
        title: `${owner?.name || '成员'} · 模块借用申请`,
        description: names,
        applicant: owner?.name || '',
        icon: 'swap',
        due: l.due,
        created: l.created,
      });
    } else if (l.status === '待发放' && user.can('action:loan.issue')) {
      todos.push({
        id: `loan-issue:${l.id}`,
        refType: 'loan',
        refId: l.id,
        review: false,
        view: 'loans',
        title: `${owner?.name || '成员'} · 待发放设备`,
        description: names,
        icon: 'swap',
        due: l.due,
        created: l.created,
      });
    } else if (l.status === '待确认归还' && user.can('action:loan.receive')) {
      todos.push({
        id: `loan-recv:${l.id}`,
        refType: 'loan',
        refId: l.id,
        review: false,
        view: 'loans',
        title: `${owner?.name || '成员'} · 待验收归还`,
        description: names,
        icon: 'swap',
        due: l.due,
        created: l.created,
      });
    }
    if (['使用中', '待确认归还'].includes(l.status) && Date.parse(l.due) < Date.now()) {
      if (l.member_id === user.id || user.can('action:loan.review') || user.can('action:loan.receive')) {
        todos.push({
          id: `loan-overdue:${l.id}`,
          refType: 'loan',
          refId: l.id,
          review: false,
          view: 'loans',
          title: '模块借用已逾期',
          description: `${owner?.name || '成员'} · ${names}`,
          icon: 'clock',
          orange: true,
          due: l.due,
          created: l.created,
        });
      }
    }
  }

  // Leaves needing review
  const leaves = db.prepare("SELECT * FROM leaves WHERE status = '待审批'").all();
  for (const l of leaves) {
    const owner = memberMap.get(l.member_id);
    if (canReviewRecord(user, owner, 'leave')) {
      todos.push({
        id: `leave:${l.id}`,
        refType: 'leave',
        refId: l.id,
        review: true,
        view: 'leaves',
        title: `${owner?.name || '成员'} · 请假申请`,
        description: l.reason,
        applicant: owner?.name || '',
        icon: 'calendar',
        orange: true,
        due: l.start,
        created: l.created,
      });
    }
  }

  // Tasks submitted awaiting review & my open tasks
  const tasks = db.prepare("SELECT * FROM tasks WHERE status != 'done'").all();
  for (const t of tasks) {
    const assignee = memberMap.get(t.assignee_id);
    if (t.status === 'submitted' && user.can('action:task.review') && t.assignee_id !== user.id) {
      if (!t.reviewer_id || t.reviewer_id === user.id || user.isSuperadmin) {
        todos.push({
          id: `task-review:${t.id}`,
          refType: 'task',
          refId: t.id,
          review: true,
          view: `task/${t.id}`,
          title: `任务验收 · ${t.title}`,
          description: t.submission || t.description,
          applicant: assignee?.name || '',
          icon: 'task',
          due: t.due,
          created: t.submitted_at || t.updated,
        });
      }
    } else if (t.assignee_id === user.id && ['todo', 'doing'].includes(t.status)) {
      todos.push({
        id: `task-mine:${t.id}`,
        refType: 'task',
        refId: t.id,
        review: false,
        view: `task/${t.id}`,
        title: t.title,
        description: t.description,
        statusLabel: t.status === 'todo' ? '待开始' : '进行中',
        icon: 'task',
        orange: Boolean(t.due && Date.parse(t.due) < Date.now()),
        due: t.due,
        created: t.created,
      });
    }
  }

  // Level submissions awaiting review
  if (user.can('action:level.review')) {
    const pendingSubs = db
      .prepare(
        `SELECT s.*, l.title AS level_title, l.reviewers AS level_reviewers
         FROM level_submissions s JOIN levels l ON l.id = s.level_id
         WHERE s.status = 'pending'`,
      )
      .all();
    for (const s of pendingSubs) {
      if (s.member_id === user.id) continue;
      const reviewers = parseJsonSafe(s.level_reviewers, []);
      const canRev =
        user.isSuperadmin ||
        user.can('action:level.manage') ||
        !reviewers.length ||
        reviewers.some((r) => (r.memberId || r.id) === user.id);
      if (canRev) {
        const owner = memberMap.get(s.member_id);
        todos.push({
          id: `level_submission:${s.level_id}:${s.member_id}`,
          refType: 'level_submission',
          refId: s.id,
          levelId: s.level_id,
          memberId: s.member_id,
          canReview: true,
          review: true,
          view: 'levels',
          title: `关卡作品 · ${s.level_title}`,
          description: s.note || '',
          applicant: owner?.name || '',
          icon: 'trophy',
          created: s.submitted_at,
        });
      }
    }
  }

  // Assigned open needs in forum
  const assignedNeeds = db
    .prepare("SELECT * FROM forum_posts WHERE is_need = 1 AND state = 'published'")
    .all();
  for (const p of assignedNeeds) {
    const need = parseJsonSafe(p.need_data, {});
    if (need.status !== 'resolved' && need.assigneeId === user.id) {
      todos.push({
        id: `forum-need:${p.id}`,
        refType: 'forum',
        refId: p.id,
        review: false,
        view: `forum/${p.id}`,
        title: p.title || '待跟进需求',
        description: need.expected || p.excerpt,
        statusLabel: '待跟进',
        icon: 'chat',
        due: need.due || null,
        created: p.created,
      });
    }
  }

  return todos;
}

export function getSeatChatUnreadCount(userId) {
  const db = getDb();
  const readRow = db.prepare('SELECT last_read_id FROM seat_chat_reads WHERE member_id = ?').get(userId);
  if (!readRow?.last_read_id) {
    return db.prepare('SELECT COUNT(*) AS c FROM seat_chat WHERE deleted = 0 AND member_id != ?').get(userId).c;
  }
  const anchor = db.prepare('SELECT created FROM seat_chat WHERE id = ?').get(readRow.last_read_id);
  if (!anchor) return 0;
  return db
    .prepare('SELECT COUNT(*) AS c FROM seat_chat WHERE deleted = 0 AND member_id != ? AND created > ?')
    .get(userId, anchor.created).c;
}

export function buildNotificationSummary(user, prebuiltTodos = null) {
  const db = getDb();
  const now = nowIso();
  const prefs = db.prepare('SELECT * FROM notification_prefs WHERE member_id = ?').get(user.id);
  const quiet = Boolean(prefs?.quiet);
  const readThrough = prefs?.read_through && prefs.read_through > now ? prefs.read_through : now;

  const allNotifs = db
    .prepare('SELECT * FROM notifications WHERE member_id = ? ORDER BY created DESC LIMIT 200')
    .all(user.id);
  const unreadNotifs = allNotifs.filter((n) => !n.read && !n.inactive);

  const unreadTargets = {};
  const unreadPosts = new Set();
  const unreadComments = {};
  for (const n of unreadNotifs) {
    if (n.ref_type && n.ref_id) {
      unreadTargets[n.ref_type] ||= [];
      if (!unreadTargets[n.ref_type].includes(n.ref_id)) unreadTargets[n.ref_type].push(n.ref_id);
      if (n.ref_type === 'forum') {
        unreadPosts.add(n.ref_id);
        if (n.comment_id) {
          unreadComments[n.ref_id] ||= [];
          if (!unreadComments[n.ref_id].includes(n.comment_id)) unreadComments[n.ref_id].push(n.comment_id);
        }
      }
    }
  }

  // Unread announcements
  const groups = db.prepare('SELECT id, members FROM groups').all();
  const userGroupIds = new Set(groups.filter((g) => parseJsonSafe(g.members, []).includes(user.id)).map((g) => g.id));
  const anns = db.prepare('SELECT * FROM announcements WHERE active = 1').all();
  const unreadAnns = anns.filter(
    (a) => isAnnouncementVisibleTo(a, user, userGroupIds) && !parseJsonSafe(a.reads, []).includes(user.id),
  ).length;

  // Seat chat unread
  const seatChatUnread = getSeatChatUnreadCount(user.id);

  // Forum unseen posts & open reports
  const forumReadIds = new Set(parseJsonSafe(prefs?.forum_read_ids, []));
  const recentPosts = db
    .prepare(
      `SELECT id, author_id, is_need FROM forum_posts WHERE state = 'published' ${
        user.role === 'assess' ? 'AND visible_to_assess = 1' : ''
      } ORDER BY created DESC LIMIT 20`,
    )
    .all();
  const newForumPosts = recentPosts.some((p) => p.author_id !== user.id && !forumReadIds.has(p.id));
  const openReports = user.can('action:forum.manage')
    ? db.prepare('SELECT COUNT(*) AS c FROM forum_reports WHERE resolved = 0').get().c
    : 0;

  // Platform updates pending/unread
  const updates = db.prepare("SELECT * FROM platform_updates WHERE status = 'published' ORDER BY published_at DESC").all();
  const updReads = new Map(
    db
      .prepare('SELECT * FROM platform_update_reads WHERE member_id = ?')
      .all(user.id)
      .map((r) => [r.update_id, r]),
  );
  const visibleUpdates = updates.filter((u) => isUpdateVisibleTo(u, user, userGroupIds));
  const unreadUpdateItems = visibleUpdates.filter((u) => !updReads.get(u.id)?.read_at);
  const pendingUpdates = visibleUpdates
    .filter((u) => !updReads.get(u.id)?.shown && !updReads.get(u.id)?.read_at)
    .slice(0, 3)
    .map((u) => ({
      id: u.id,
      title: u.title,
      body: u.body,
      kind: u.kind,
      target: u.target,
      publishedAt: u.published_at || u.created,
    }));

  // Login reminders pending/unread
  const remStats = db
    .prepare(
      `SELECT COUNT(*) AS pending,
              SUM(CASE WHEN d.read_at IS NULL THEN 1 ELSE 0 END) AS unread
       FROM reminder_deliveries d
       JOIN login_reminders r ON r.id = d.reminder_id
       WHERE d.member_id = ? AND d.status = 'pending' AND r.status = 'published'
         AND (r.expires_at IS NULL OR r.expires_at > ?)`,
    )
    .get(user.id, now);

  const todos = prebuiltTodos || buildTodos(user);
  const reviewPending = todos.filter((t) => t.review === true).length;
  const countByRef = (rt, isRev = null) =>
    todos.filter((t) => t.refType === rt && (isRev === null || Boolean(t.review) === isRev)).length;
  const unreadByPrefix = (prefix) => unreadNotifs.filter((n) => n.kind.startsWith(prefix)).length;

  const latestRaw = unreadNotifs[0] || null;
  const latestAlert = latestRaw
    ? {
        id: latestRaw.id,
        kind: latestRaw.kind,
        title: latestRaw.title,
        created: latestRaw.created,
        refType: latestRaw.ref_type || '',
        refId: latestRaw.comment_id ? `${latestRaw.ref_id}@${latestRaw.comment_id}` : latestRaw.ref_id || '',
      }
    : null;

  const modules = {
    review: { pending: reviewPending, unread: 0 },
    tasks: { pending: countByRef('task'), unread: unreadByPrefix('task_') },
    loans: { pending: countByRef('loan'), unread: unreadByPrefix('loan_') },
    leaves: { pending: countByRef('leave'), unread: unreadByPrefix('leave_') },
    levels: { pending: countByRef('level_submission'), unread: unreadByPrefix('level_') },
    forum: { pending: countByRef('forum') + openReports, unread: unreadByPrefix('forum_') },
    seats: { pending: 0, unread: seatChatUnread },
    announcements: { pending: 0, unread: unreadAnns },
  };

  const tabs = {
    'dashboard.announcements': { pending: 0, unread: unreadAnns },
    'seats.chat': { pending: 0, unread: seatChatUnread },
    'forum.activity': { pending: 0, unread: unreadByPrefix('forum_') },
    'forum.needs': { pending: countByRef('forum'), unread: unreadNotifs.filter((n) => n.kind === 'forum_need').length },
    'forum.moderation': { pending: openReports, unread: 0 },
  };

  const inboxVersion = `${unreadNotifs.length}:${allNotifs[0]?.id || ''}:${readThrough}`;
  const todoVersion = `${todos.length}:${todos.map((t) => t.id).join(',')}`;
  const remVersion = `${remStats?.pending || 0}:${remStats?.unread || 0}`;

  return {
    owner: user.id,
    unread: unreadNotifs.length,
    readThrough,
    inboxVersion,
    todoVersion,
    newForumPosts,
    preferences: { quiet },
    modules,
    tabs,
    unreadTargets,
    unreadPosts: [...unreadPosts],
    unreadComments,
    latestAlert,
    updates: {
      unread: unreadUpdateItems.length,
      unreadIds: unreadUpdateItems.map((u) => u.id),
      pending: pendingUpdates,
    },
    reminders: {
      unread: Number(remStats?.unread || 0),
      pending: Number(remStats?.pending || 0),
      version: remVersion,
    },
  };
}

export function buildWorkspaceSnapshot(user) {
  const db = getDb();
  const now = nowIso();

  // Publish any scheduled updates or reminders whose publish_at has arrived
  db.prepare("UPDATE platform_updates SET status = 'published', published_at = COALESCE(published_at, ?) WHERE status = 'scheduled' AND publish_at IS NOT NULL AND publish_at <= ?").run(now, now);
  db.prepare("UPDATE login_reminders SET status = 'published', published_at = COALESCE(published_at, ?) WHERE status = 'scheduled' AND publish_at IS NOT NULL AND publish_at <= ?").run(now, now);
  db.prepare("UPDATE login_reminders SET status = 'expired' WHERE status = 'published' AND expires_at IS NOT NULL AND expires_at <= ?").run(now);

  // Members
  const memberRows = db.prepare('SELECT * FROM members ORDER BY joined ASC').all();
  const memberMap = new Map(memberRows.map((m) => [m.id, m]));
  const members = memberRows.map(memberRowToClient);

  // Groups
  const groupRows = db.prepare('SELECT * FROM groups ORDER BY created ASC').all();
  const groups = groupRows.map((g) => {
    const memberIds = parseJsonSafe(g.members, []);
    return {
      id: g.id,
      name: g.name,
      capacity: Number(g.capacity || 20),
      leaderId: g.leader_id || '',
      leaderName: memberMap.get(g.leader_id)?.name || '',
      members: memberIds,
      memberCount: memberIds.length,
      note: g.note || '',
    };
  });
  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const userGroupIds = new Set(groups.filter((g) => g.members.includes(user.id)).map((g) => g.id));

  // Assets & Maintenance
  const assets = db
    .prepare('SELECT * FROM assets ORDER BY created ASC')
    .all()
    .map((a) => ({
      id: a.id,
      name: a.name,
      model: a.model,
      category: a.category,
      vendor: a.vendor,
      location: a.location,
      spec: a.spec,
      datasheet: a.datasheet,
      note: a.note,
      image: a.image,
      status: a.status,
      created: a.created,
    }));

  const maintenance = db
    .prepare('SELECT * FROM maintenance ORDER BY created DESC')
    .all()
    .map((m) => ({
      id: m.id,
      assetId: m.asset_id,
      description: m.description,
      actor: m.actor,
      status: m.status,
      created: m.created,
      completed: m.completed || null,
      completer: m.completer || null,
    }));

  // Loans
  const canSeeAllLoans = user.isSuperadmin || ['teacher', 'manager'].includes(user.role) || user.can('action:loan.review') || user.can('action:loan.issue') || user.can('action:loan.receive');
  const loanRows = canSeeAllLoans
    ? db.prepare('SELECT * FROM loans ORDER BY created DESC').all()
    : db.prepare('SELECT * FROM loans WHERE member_id = ? ORDER BY created DESC').all(user.id);
  const loans = loanRows.map((l) => ({
    id: l.id,
    memberId: l.member_id,
    assetIds: parseJsonSafe(l.asset_ids, []),
    project: l.project,
    purpose: l.purpose,
    due: l.due,
    status: l.status,
    created: l.created,
    reviewer: l.reviewer || null,
    opinion: l.opinion || '',
    reviewed: l.reviewed || null,
    issuer: l.issuer || null,
    issued: l.issued || null,
    returnRequested: l.return_requested || null,
    receiver: l.receiver || null,
    returned: l.returned || null,
    returnNote: l.return_note || '',
  }));

  // Leaves
  const canSeeAllLeaves = user.isSuperadmin || ['teacher', 'manager'].includes(user.role) || user.can('action:leave.review');
  const leaveRows = canSeeAllLeaves
    ? db.prepare('SELECT * FROM leaves ORDER BY created DESC').all()
    : db.prepare('SELECT * FROM leaves WHERE member_id = ? ORDER BY created DESC').all(user.id);
  const leaves = leaveRows.map((l) => ({
    id: l.id,
    memberId: l.member_id,
    start: l.start,
    end: l.end,
    reason: l.reason,
    status: l.status,
    created: l.created,
    reviewer: l.reviewer || null,
    opinion: l.opinion || '',
    reviewed: l.reviewed || null,
  }));

  // Operation logs
  const logs = db
    .prepare('SELECT * FROM operation_logs ORDER BY at DESC LIMIT 300')
    .all()
    .map((l) => ({
      id: l.id,
      actor: l.actor,
      memberId: l.member_id || '',
      text: l.text,
      private: Boolean(l.private),
      at: l.at,
    }));

  // Competitions
  const competitions = db
    .prepare('SELECT * FROM competitions ORDER BY created DESC')
    .all()
    .map((c) => ({
      id: c.id,
      name: c.name,
      shortName: c.short_name || '',
      organizer: c.organizer,
      level: c.level,
      category: c.category || '',
      seasonYear: c.season_year ?? null,
      registrationStart: c.registration_start || null,
      registrationEnd: c.registration_end || null,
      start: c.start || null,
      end: c.end || null,
      scheduleNote: c.schedule_note || '',
      location: c.location,
      ownerId: c.owner_id || '',
      teamSize: c.team_size || '',
      link: c.link || '',
      summary: c.summary || '',
      requirements: c.requirements,
      archived: Boolean(c.archived),
      scheduleWindows: parseJsonSafe(c.schedule_windows, []),
      stages: parseJsonSafe(c.stages, []),
      interestIds: parseJsonSafe(c.interest_ids, []),
      created: c.created,
      updated: c.updated,
    }));
  const competitionEligibleIds = members
    .filter((m) => m.active && !m.removed && m.role !== 'assess')
    .map((m) => m.id);

  // Tasks
  const tasks = db
    .prepare('SELECT * FROM tasks ORDER BY created DESC')
    .all()
    .map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      status: t.status,
      priority: t.priority,
      assigneeId: t.assignee_id || '',
      creatorId: t.creator_id || '',
      groupId: t.group_id || '',
      groupName: groupMap.get(t.group_id)?.name || '',
      reviewerId: t.reviewer_id || '',
      reviewerName: memberMap.get(t.reviewer_id)?.name || '',
      reviewedByName: memberMap.get(t.reviewed_by_id)?.name || '',
      due: t.due || null,
      created: t.created,
      updated: t.updated,
      submittedAt: t.submitted_at || null,
      reviewedAt: t.reviewed_at || null,
      completedAt: t.completed_at || null,
      submission: t.submission || '',
      reviewOpinion: t.review_opinion || '',
      completionNote: t.completion_note || '',
      score: t.score ?? null,
      media: parseJsonSafe(t.media, []),
      attachments: parseJsonSafe(t.attachments, []),
      canDelete:
        user.can('action:task.delete') &&
        !['submitted', 'done'].includes(t.status) &&
        (user.isSuperadmin || ['teacher', 'manager'].includes(user.role) || t.creator_id === user.id),
      canAttach:
        user.can('action:task.attachment') &&
        (user.isSuperadmin || ['teacher', 'manager'].includes(user.role) || t.creator_id === user.id || t.assignee_id === user.id || (t.group_id && userGroupIds.has(t.group_id))),
    }));

  // Levels
  const levelRows = db.prepare('SELECT * FROM levels ORDER BY ord ASC, created ASC').all();
  const allLevelSubs = db.prepare('SELECT * FROM level_submissions ORDER BY submitted_at DESC').all();
  const passedByLevel = new Map();
  const mySubByLevel = new Map();
  for (const s of allLevelSubs) {
    if (s.status === 'passed' || s.status === 'done') {
      passedByLevel.set(s.level_id, (passedByLevel.get(s.level_id) || 0) + 1);
    }
    if (s.member_id === user.id && !mySubByLevel.has(s.level_id)) {
      mySubByLevel.set(s.level_id, {
        id: s.id,
        status: s.status,
        score: Number(s.score || 0),
        stars: Number(s.stars || 0),
        note: s.note || '',
        opinion: s.opinion || '',
        media: parseJsonSafe(s.media, []),
      });
    }
  }
  const levels = levelRows.map((l) => ({
    id: l.id,
    title: l.title,
    chain: l.chain,
    chapter: l.chapter,
    order: Number(l.ord || 0),
    posX: Number(l.pos_x || 0),
    posY: Number(l.pos_y || 0),
    requirePassId: l.require_pass_id || null,
    flowNextId: l.flow_next_id || null,
    scoreLimit: Number(l.score_limit || 100),
    status: l.status || 'open',
    description: l.description || '',
    requireVideo: Boolean(l.require_video),
    passedCount: passedByLevel.get(l.id) || 0,
    tasksLink: parseJsonSafe(l.tasks_link, []),
    reviewers: parseJsonSafe(l.reviewers, []).map((r) => ({
      memberId: r.memberId || r.id,
      name: memberMap.get(r.memberId || r.id)?.name || r.name || '',
    })),
    my: mySubByLevel.get(l.id) || null,
  }));

  // Recruit cycle, assessments, rankings
  const curCycle = getCurrentCycle();
  const cycleState = computeCycleState(curCycle);
  const recruitCycle = curCycle
    ? {
        id: curCycle.id,
        name: curCycle.name,
        state: cycleState.state,
        opensAt: curCycle.opens_at || null,
        closesAt: curCycle.closes_at || null,
        endsAt: curCycle.ends_at || null,
      }
    : null;

  // Auto-mark overdue running assessments
  db.prepare("UPDATE assessments SET status = '已超时' WHERE status = '进行中' AND deadline IS NOT NULL AND deadline < ?").run(now);
  const assessments = (curCycle
    ? db.prepare('SELECT * FROM assessments WHERE cycle_id = ? ORDER BY created DESC').all(curCycle.id)
    : db.prepare('SELECT * FROM assessments ORDER BY created DESC').all()
  ).map((a) => ({
    id: a.id,
    memberId: a.member_id,
    status: a.status,
    startedAt: a.started_at || null,
    deadline: a.deadline || null,
    extendMinutes: Number(a.extend_minutes || 0),
    confirmedBy: a.confirmed_by || null,
    deviceNote: a.device_note || '',
    grade: a.grade || '',
    opinion: a.opinion || '',
    onboardingShown: Boolean(a.onboarding_shown),
    created: a.created,
  }));
  const rankings = buildRecruitRankings(curCycle?.id || null);

  // Check-ins
  const checkins = db
    .prepare('SELECT * FROM checkins ORDER BY created DESC LIMIT 300')
    .all()
    .map((c) => ({
      id: c.id,
      memberId: c.member_id,
      created: c.created,
      onDuty: Boolean(c.on_duty),
      photo: c.photo,
      latitude: c.latitude ?? null,
      longitude: c.longitude ?? null,
    }));

  // Seats
  const seatLayout = getKv('seat_layout', null);
  const seatPresence = db.prepare('SELECT member_id, row, col FROM seat_presence').all().map((p) => ({
    memberId: p.member_id,
    row: p.row,
    col: p.col,
  }));
  const seatStatuses = db.prepare('SELECT member_id, status_key, text FROM seat_statuses').all().map((s) => ({
    memberId: s.member_id,
    statusKey: s.status_key,
    text: s.text || '',
  }));
  const seatCharacters = db.prepare('SELECT member_id, parts FROM seat_characters').all().map((c) => ({
    memberId: c.member_id,
    parts: parseJsonSafe(c.parts, {}),
  }));
  // Clean expired bubbles
  db.prepare('DELETE FROM seat_bubbles WHERE expires_at <= ?').run(now);
  const seatBubbles = db.prepare('SELECT member_id, text, expires_at FROM seat_bubbles').all().map((b) => ({
    memberId: b.member_id,
    text: b.text,
    expiresAt: b.expires_at,
  }));
  const seatChatUnread = getSeatChatUnreadCount(user.id);

  // Announcements
  const annRows = db.prepare('SELECT * FROM announcements ORDER BY pinned DESC, created DESC').all();
  const canManageAnn = user.can('action:announcement.create') || user.can('action:announcement.update') || user.can('page:announcements');
  const announcements = annRows
    .filter((a) => canManageAnn || isAnnouncementVisibleTo(a, user, userGroupIds))
    .map((a) => {
      const reads = parseJsonSafe(a.reads, []);
      return {
        id: a.id,
        title: a.title,
        content: a.content,
        author: a.author_name || memberMap.get(a.author_id)?.name || '系统',
        created: a.created,
        pinned: Boolean(a.pinned),
        active: Boolean(a.active),
        read: reads.includes(user.id),
        scope: a.scope || 'all',
        groupId: a.group_id || '',
        memberIds: parseJsonSafe(a.member_ids, []),
      };
    });
  const unreadAnnouncements = announcements.filter((a) => a.active && !a.read).length;

  // Notifications & todos
  const notifications = db
    .prepare('SELECT * FROM notifications WHERE member_id = ? ORDER BY created DESC LIMIT 50')
    .all(user.id)
    .map((n) => ({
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
    }));
  const todos = buildTodos(user);
  const notificationSummary = buildNotificationSummary(user, todos);

  // Dynamic Nav filtered by enabled & current user permissions
  const navConfig = getKv('nav_admin', { revision: 1, items: ALL_NAV_ITEMS });
  const nav = (navConfig.items || ALL_NAV_ITEMS)
    .filter((n) => n.enabled !== false && (!n.permission || user.can(n.permission)))
    .sort((a, b) => Number(a.order || 0) - Number(b.order || 0))
    .map((n) => ({
      id: n.id,
      label: n.label,
      icon: n.icon || '',
      permission: n.permission || '',
      param: n.param || '',
    }));

  return {
    version: 1,
    server_time: now,
    accessRevision: getAccessRevision(),
    member: { id: user.id },
    permissions: user.permissions,
    nav,
    push: { url: '' },
    members,
    assets,
    loans,
    leaves,
    maintenance,
    logs,
    competitions,
    competitionEligibleIds,
    tasks,
    checkins,
    levels,
    myProfile: buildMemberProfile(user.id),
    assessments,
    rankings,
    recruitCycle,
    seatLayout,
    seatPresence,
    seatCharacters,
    seatStatuses,
    seatBubbles,
    seatChatUnread,
    groups,
    announcements,
    unread_announcements: unreadAnnouncements,
    notifications,
    unread_notifications: notificationSummary.unread,
    todos,
    notificationSummary,
  };
}
