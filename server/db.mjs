import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  DB_PATH,
  INIT_ADMIN_EMAIL,
  INIT_ADMIN_NAME,
  INIT_ADMIN_PASSWORD,
  INIT_ADMIN_USER,
  MEDIA_DIR,
  PUBLIC_DIR,
  SEED_DEMO,
  STORAGE_DIR,
} from './config.mjs';

let _db = null;

export const ALL_NAV_ITEMS = [
  { id: 'forum', label: '实验室社区', icon: 'users', permission: 'page:forum', param: '', enabled: true },
  { id: 'dashboard', label: '工作台', icon: 'grid', permission: 'page:workbench', param: '', enabled: true },
  { id: 'members', label: '成员管理', icon: 'users', permission: 'page:members', param: '', enabled: true },
  { id: 'leaves', label: '请假管理', icon: 'calendar', permission: 'page:leaves', param: '', enabled: true },
  { id: 'assets', label: '模块管理', icon: 'chip', permission: 'page:assets', param: '', enabled: true },
  { id: 'loans', label: '借用与归还', icon: 'swap', permission: 'page:loans', param: '', enabled: true },
  { id: 'competitions', label: '比赛管理', icon: 'trophy', permission: 'page:competitions', param: '', enabled: true },
  { id: 'tasks', label: '任务看板', icon: 'task', permission: 'page:tasks', param: '', enabled: true },
  { id: 'levels', label: '技能关卡', icon: 'trophy', permission: 'page:levels', param: '', enabled: true },
  { id: 'my-assessment', label: '我的考核', icon: 'trophy', permission: 'page:recruit.mine', param: '', enabled: true },
  { id: 'recruit-ranking', label: '考核排行榜', icon: 'trophy', permission: 'page:recruit.ranking', param: '', enabled: true },
  { id: 'recruit-admin', label: '考核管理', icon: 'grid', permission: 'page:recruit.admin', param: '', enabled: true },
  { id: 'checkins', label: '实验室打卡', icon: 'pin', permission: 'page:checkins', param: '', enabled: true },
  { id: 'seats', label: '实验室大厅', icon: 'pin', permission: 'page:seats', param: '', enabled: true },
  { id: 'leaderboard', label: '积分排行', icon: 'trophy', permission: 'page:leaderboard', param: '', enabled: true },
  { id: 'agent', label: '智能体助手', icon: 'chat', permission: 'page:agent', param: '', enabled: true },
  { id: 'logs', label: '操作记录', icon: 'history', permission: 'page:logs', param: '', enabled: true },
  { id: 'profile', label: '个人中心', icon: 'user', permission: 'page:profile', param: '', enabled: true },
  { id: 'notifications', label: '通知中心', icon: 'bell', permission: 'page:notifications', param: '', enabled: true },
  { id: 'permissions', label: '权限矩阵', icon: 'shield', permission: 'page:permissions', param: '', enabled: true },
  { id: 'announcements', label: '公告管理', icon: 'bell', permission: 'page:announcements', param: '', enabled: true },
  { id: 'updates', label: '平台更新管理', icon: 'history', permission: 'action:announcement.create', param: '', enabled: true },
  { id: 'reminders', label: '登录提醒', icon: 'bell', permission: 'action:announcement.create', param: '', enabled: true },
  { id: 'news', label: '实时动态', icon: 'wifi', permission: 'page:news', param: '', enabled: true },
  { id: 'email', label: '邮件通知', icon: 'mail', permission: 'page:email', param: '', enabled: true },
  { id: 'groups', label: '小组管理', icon: 'users', permission: 'page:groups', param: '', enabled: true },
  { id: 'login-logs', label: '登录日志', icon: 'history', permission: 'page:loginlogs', param: '', enabled: true },
  { id: 'homepage', label: '主页管理', icon: 'image', permission: 'page:homepage', param: '', enabled: true },
  { id: 'member', label: '成员详情', icon: '', permission: 'page:member.detail', param: 'm', enabled: true },
  { id: 'task', label: '任务详情', icon: '', permission: 'page:tasks', param: 'TASK', enabled: true },
];

export const PERMISSION_GROUPS = [
  {
    name: '页面访问',
    points: [
      { key: 'page:workbench', label: '工作台' },
      { key: 'page:forum', label: '实验室社区' },
      { key: 'page:members', label: '成员管理' },
      { key: 'page:member.detail', label: '成员详情' },
      { key: 'page:leaves', label: '请假管理' },
      { key: 'page:assets', label: '模块管理' },
      { key: 'page:loans', label: '借用与归还' },
      { key: 'page:competitions', label: '比赛管理' },
      { key: 'page:tasks', label: '任务看板' },
      { key: 'page:levels', label: '技能关卡' },
      { key: 'page:recruit.mine', label: '我的考核' },
      { key: 'page:recruit.ranking', label: '考核排行榜' },
      { key: 'page:recruit.admin', label: '考核管理' },
      { key: 'page:checkins', label: '实验室打卡' },
      { key: 'page:seats', label: '实验室大厅' },
      { key: 'page:leaderboard', label: '积分排行' },
      { key: 'page:agent', label: '智能体助手' },
      { key: 'page:logs', label: '操作记录' },
      { key: 'page:profile', label: '个人中心' },
      { key: 'page:notifications', label: '通知中心' },
      { key: 'page:permissions', label: '权限矩阵' },
      { key: 'page:announcements', label: '公告管理' },
      { key: 'page:news', label: '实时动态' },
      { key: 'page:email', label: '邮件通知' },
      { key: 'page:groups', label: '小组管理' },
      { key: 'page:loginlogs', label: '登录日志' },
      { key: 'page:homepage', label: '主页管理' },
    ],
  },
  {
    name: '成员与硬件',
    points: [
      { key: 'action:profile.edit', label: '编辑个人资料' },
      { key: 'action:profile.status', label: '更新在岗状态' },
      { key: 'action:member.create', label: '新建成员' },
      { key: 'action:member.update', label: '编辑成员' },
      { key: 'action:member.active', label: '启停成员' },
      { key: 'action:member.remove', label: '移除成员' },
      { key: 'action:member.reset_password', label: '重置密码' },
      { key: 'action:asset.create', label: '录入模块' },
      { key: 'action:asset.update', label: '编辑模块' },
      { key: 'action:asset.repair', label: '登记维修' },
      { key: 'action:asset.repair_complete', label: '完成维修' },
      { key: 'action:asset.retire', label: '报废模块' },
      { key: 'action:loan.create', label: '发起借用' },
      { key: 'action:loan.cancel', label: '撤销借用' },
      { key: 'action:loan.review', label: '审批借用' },
      { key: 'action:loan.issue', label: '发放设备' },
      { key: 'action:loan.request_return', label: '申请归还' },
      { key: 'action:loan.receive', label: '验收归还' },
      { key: 'action:leave.create', label: '发起请假' },
      { key: 'action:leave.cancel', label: '撤销请假' },
      { key: 'action:leave.review', label: '审批请假' },
    ],
  },
  {
    name: '任务、比赛与关卡',
    points: [
      { key: 'action:competition.view', label: '查看比赛' },
      { key: 'action:competition.create', label: '创建比赛' },
      { key: 'action:competition.update', label: '编辑比赛' },
      { key: 'action:competition.archive', label: '归档比赛' },
      { key: 'action:task.create', label: '创建任务' },
      { key: 'action:task.update', label: '编辑任务' },
      { key: 'action:task.delete', label: '删除任务' },
      { key: 'action:task.review', label: '验收任务' },
      { key: 'action:task.score', label: '任务评分' },
      { key: 'action:task.attachment', label: '上传任务附件' },
      { key: 'action:level.manage', label: '管理关卡' },
      { key: 'action:level.review', label: '审核关卡作品' },
      { key: 'action:recruit.manage', label: '管理招新批次' },
      { key: 'action:recruit.confirm', label: '确认发放考核板' },
      { key: 'action:recruit.extend', label: '延长考核期限' },
      { key: 'action:recruit.decide', label: '考核定档' },
    ],
  },
  {
    name: '社区、大厅与积分',
    points: [
      { key: 'action:forum.write', label: '社区发帖评论' },
      { key: 'action:forum.manage', label: '社区内容管理' },
      { key: 'action:checkin.create', label: '实验室打卡签退' },
      { key: 'action:checkin.qrcode', label: '查看签到二维码' },
      { key: 'action:checkin.refresh', label: '刷新打卡记录' },
      { key: 'action:seats.move', label: '大厅选座移动' },
      { key: 'action:seats.status', label: '更新大厅状态与形象' },
      { key: 'action:seats.bubble', label: '发送气泡' },
      { key: 'action:seats.chat', label: '大厅聊天' },
      { key: 'action:seats.manage', label: '管理大厅布局与聊天' },
      { key: 'action:points.rules', label: '维护积分规则' },
      { key: 'action:points.manual', label: '手动加减积分' },
    ],
  },
  {
    name: '通知、助手与系统',
    points: [
      { key: 'action:notifications', label: '通知中心' },
      { key: 'action:announcement.create', label: '发布公告/更新/提醒' },
      { key: 'action:announcement.update', label: '管理公告' },
      { key: 'action:group.manage', label: '管理小组' },
      { key: 'action:group.members', label: '维护小组成员' },
      { key: 'action:news.manage', label: '管理实时动态' },
      { key: 'action:email.manage', label: '管理邮件配置与规则' },
      { key: 'action:homepage.edit', label: '编辑官网主页' },
      { key: 'action:agent.chat', label: '智能体对话' },
      { key: 'action:agent.history', label: '查看对话记录' },
      { key: 'action:agent.operate', label: '智能体代办操作' },
      { key: 'action:export.csv', label: '导出 CSV 数据' },
      { key: 'action:token.manage', label: '管理 API 令牌' },
      { key: 'action:manage.permissions', label: '维护权限矩阵与配置' },
      { key: 'action:manage.override', label: '成员权限特例' },
    ],
  },
];

export const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.points.map((p) => p.key));

const MEMBER_PERMS = [
  'page:workbench', 'page:forum', 'page:profile', 'page:loans', 'page:leaves', 'page:tasks',
  'page:levels', 'page:recruit.ranking', 'page:checkins', 'page:seats', 'page:competitions',
  'page:agent', 'page:logs', 'page:member.detail', 'page:leaderboard', 'page:news', 'page:notifications',
  'action:profile.edit', 'action:profile.status', 'action:notifications',
  'action:forum.write',
  'action:loan.create', 'action:loan.cancel', 'action:loan.request_return',
  'action:leave.create', 'action:leave.cancel',
  'action:task.create', 'action:task.update', 'action:task.delete', 'action:task.attachment',
  'action:checkin.create', 'action:checkin.refresh',
  'action:seats.move', 'action:seats.status', 'action:seats.bubble', 'action:seats.chat',
  'action:competition.view', 'action:agent.chat', 'action:agent.history', 'action:token.manage',
];

const ASSESS_PERMS = [
  'page:recruit.mine', 'page:levels', 'page:recruit.ranking', 'page:forum', 'page:seats',
  'page:profile', 'page:notifications',
  'action:profile.edit', 'action:notifications',
  'action:forum.write', 'action:seats.chat',
];

const MANAGER_PERMS = [
  ...new Set([
    ...MEMBER_PERMS,
    'page:members', 'page:assets', 'page:recruit.admin', 'page:announcements', 'page:groups',
    'page:email', 'page:loginlogs', 'page:homepage',
    'action:member.create', 'action:member.update', 'action:member.active', 'action:member.reset_password',
    'action:asset.create', 'action:asset.update', 'action:asset.repair', 'action:asset.repair_complete', 'action:asset.retire',
    'action:loan.review', 'action:loan.issue', 'action:loan.receive',
    'action:leave.review',
    'action:competition.create', 'action:competition.update', 'action:competition.archive',
    'action:task.review', 'action:task.score',
    'action:level.manage', 'action:level.review',
    'action:recruit.manage', 'action:recruit.confirm', 'action:recruit.extend', 'action:recruit.decide',
    'action:checkin.qrcode', 'action:seats.manage',
    'action:forum.manage',
    'action:points.rules', 'action:points.manual',
    'action:announcement.create', 'action:announcement.update',
    'action:group.manage', 'action:group.members',
    'action:news.manage', 'action:email.manage', 'action:homepage.edit',
    'action:agent.operate', 'action:export.csv',
  ]),
];

export const DEFAULT_POINT_RULES = [
  { key: 'checkin_daily', label: '每日实验室打卡', points: 2, enabled: true },
  { key: 'task_complete', label: '完成任务（乘以评分）', points: 10, enabled: true },
  { key: 'level_score', label: '技能关卡通关（满分换算）', points: 20, enabled: true },
  { key: 'level_first_bonus', label: '技能关卡首通奖励', points: 10, enabled: true },
  { key: 'loan_ontime', label: '器材按时完好归还', points: 2, enabled: true },
  { key: 'loan_overdue', label: '器材逾期归还扣分', points: -5, enabled: true },
];

export const DEFAULT_EMAIL_RULES = [
  { key: 'announcement_published', label: '新公告发布通知', enabled: false, hoursBefore: 0, subjectTpl: '【实验室公告】{title}', bodyTpl: '实验室发布了新公告：{title}\n\n{content}' },
  { key: 'task_assigned', label: '任务指派通知', enabled: false, hoursBefore: 0, subjectTpl: '【新任务】{title}', bodyTpl: '你有一项新任务：{title}，截止时间：{due}' },
  { key: 'task_due', label: '任务即将截止提醒', enabled: false, hoursBefore: 24, subjectTpl: '【任务提醒】{title} 即将截止', bodyTpl: '任务「{title}」将在 {hours} 小时后截止，请及时提交。' },
  { key: 'task_overdue', label: '任务逾期提醒', enabled: false, hoursBefore: 0, subjectTpl: '【任务逾期】{title}', bodyTpl: '任务「{title}」已超过截止时间，请尽快处理。' },
  { key: 'loan_reviewed', label: '借用审批结果', enabled: false, hoursBefore: 0, subjectTpl: '【借用审批】{status}', bodyTpl: '你的硬件借用申请已{status}。{opinion}' },
  { key: 'loan_issued', label: '设备已发放通知', enabled: false, hoursBefore: 0, subjectTpl: '【设备发放】借用已出库', bodyTpl: '你借用的硬件模块已发放，请于 {due} 前归还。' },
  { key: 'loan_overdue', label: '借用逾期提醒', enabled: false, hoursBefore: 0, subjectTpl: '【借用逾期】请尽快归还硬件', bodyTpl: '你借用的硬件模块已逾期，请尽快在系统申请归还。' },
  { key: 'leave_result', label: '请假审批结果', enabled: false, hoursBefore: 0, subjectTpl: '【请假审批】{status}', bodyTpl: '你的请假申请已{status}。{opinion}' },
  { key: 'competition_deadline', label: '比赛报名截止提醒', enabled: false, hoursBefore: 48, subjectTpl: '【比赛报名提醒】{name}', bodyTpl: '比赛「{name}」报名即将截止。' },
  { key: 'competition_start', label: '比赛开赛提醒', enabled: false, hoursBefore: 24, subjectTpl: '【比赛开赛提醒】{name}', bodyTpl: '比赛「{name}」即将开始，请做好准备。' },
  { key: 'asset_repaired', label: '设备维修完成', enabled: false, hoursBefore: 0, subjectTpl: '【设备恢复】{name}', bodyTpl: '硬件模块「{name}」已维修完成，现已恢复可借用状态。' },
  { key: 'level_submitted', label: '关卡作品待审核', enabled: false, hoursBefore: 0, subjectTpl: '【关卡审核】{title}', bodyTpl: '{member} 提交了关卡「{title}」的作品，请审核。' },
  { key: 'checkin_return', label: '实验室在岗提醒', enabled: false, hoursBefore: 0, subjectTpl: '【打卡提醒】记得签退', bodyTpl: '离开实验室时请记得在平台完成签退。' },
];

export const DEFAULT_REMINDER_AUTO_RULES = [
  { id: 'rule-profile', kind: 'profile_incomplete', label: '个人资料未完善', enabled: true, frequency: 'daily', maxShows: 3 },
  { id: 'rule-task-due', kind: 'task_due', label: '有即将截止的任务', enabled: true, frequency: 'daily', maxShows: 3 },
  { id: 'rule-loan-overdue', kind: 'loan_overdue', label: '有已逾期的设备借用', enabled: true, frequency: 'daily', maxShows: 5 },
  { id: 'rule-level-open', kind: 'level_open', label: '有可挑战的新关卡', enabled: false, frequency: 'once', maxShows: 1 },
];

export const DEFAULT_SEAT_LAYOUT = {
  id: 'room-1',
  name: '具身智能实验室',
  rows: 6,
  cols: 10,
  grid: [
    'ss......ss',
    '.ww....ww.',
    '.ww....ww.',
    '..........',
    '.ww....ww.',
    'd...tt...#',
  ],
  labels: { '1-1': 'A1', '1-2': 'A2', '1-7': 'B1', '1-8': 'B2', '2-1': 'A3', '2-2': 'A4', '2-7': 'B3', '2-8': 'B4' },
  owners: {},
  updated: new Date().toISOString(),
};

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(password), salt, 64);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  const derived = crypto.scryptSync(String(password), salt, expected.length);
  return crypto.timingSafeEqual(derived, expected);
}

export function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

export function forumId() {
  return `F-${crypto.randomBytes(10).toString('hex')}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function getDb() {
  if (_db) return _db;
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  _db = new DatabaseSync(DB_PATH);
  _db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
  initSchema(_db);
  initDefaults(_db);
  if (SEED_DEMO) seedDemoData(_db);
  return _db;
}

export function closeDb() {
  if (_db) {
    _db.close();
    _db = null;
  }
}

export function getKv(key, fallback = null) {
  const row = getDb().prepare('SELECT value FROM kv_settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return fallback;
  }
}

export function setKv(key, value) {
  getDb()
    .prepare(
      'INSERT INTO kv_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    )
    .run(key, JSON.stringify(value), nowIso());
}

export function bumpAccessRevision() {
  const cur = Number(getKv('access_revision', 1)) || 1;
  const next = cur + 1;
  setKv('access_revision', next);
  return next;
}

export function getAccessRevision() {
  return Number(getKv('access_revision', 1)) || 1;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS kv_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS roles (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      builtin INTEGER NOT NULL DEFAULT 0,
      superadmin INTEGER NOT NULL DEFAULT 0,
      permissions TEXT NOT NULL DEFAULT '[]',
      revision INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      number TEXT UNIQUE NOT NULL,
      class_name TEXT NOT NULL DEFAULT '',
      gender TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'member',
      roles TEXT NOT NULL DEFAULT '["member"]',
      allowed_perms TEXT NOT NULL DEFAULT '[]',
      denied_perms TEXT NOT NULL DEFAULT '[]',
      perm_revision INTEGER NOT NULL DEFAULT 1,
      grp TEXT NOT NULL DEFAULT '',
      direction TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      email_notifications INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      removed INTEGER NOT NULL DEFAULT 0,
      base_status TEXT NOT NULL DEFAULT '空闲',
      note TEXT NOT NULL DEFAULT '',
      points INTEGER NOT NULL DEFAULT 0,
      exp INTEGER NOT NULL DEFAULT 0,
      bio TEXT NOT NULL DEFAULT '',
      skills TEXT NOT NULL DEFAULT '[]',
      featured_work_ids TEXT NOT NULL DEFAULT '[]',
      must_complete_profile INTEGER NOT NULL DEFAULT 0,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      last_login TEXT,
      joined TEXT NOT NULL,
      updated TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS member_stars (
      member_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      created TEXT NOT NULL,
      PRIMARY KEY (member_id, target_id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      created TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      ua TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_member ON sessions(member_id);

    CREATE TABLE IF NOT EXISTS login_logs (
      id TEXT PRIMARY KEY,
      member_id TEXT,
      username TEXT NOT NULL,
      name TEXT NOT NULL,
      success INTEGER NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      ua TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_login_logs_at ON login_logs(at DESC);

    CREATE TABLE IF NOT EXISTS operation_logs (
      id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      member_id TEXT,
      text TEXT NOT NULL,
      private INTEGER NOT NULL DEFAULT 0,
      at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_op_logs_at ON operation_logs(at DESC);

    CREATE TABLE IF NOT EXISTS api_tokens (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      name TEXT NOT NULL,
      token_hash TEXT UNIQUE NOT NULL,
      scopes TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      model TEXT NOT NULL,
      category TEXT NOT NULL,
      vendor TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL,
      spec TEXT NOT NULL DEFAULT '',
      datasheet TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      image TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '空闲',
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS maintenance (
      id TEXT PRIMARY KEY,
      asset_id TEXT NOT NULL,
      description TEXT NOT NULL,
      actor TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT '维修中',
      created TEXT NOT NULL,
      completed TEXT,
      completer TEXT
    );

    CREATE TABLE IF NOT EXISTS loans (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      asset_ids TEXT NOT NULL,
      project TEXT NOT NULL DEFAULT '',
      purpose TEXT NOT NULL,
      due TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT '待审批',
      created TEXT NOT NULL,
      reviewer TEXT,
      opinion TEXT NOT NULL DEFAULT '',
      reviewed TEXT,
      issuer TEXT,
      issued TEXT,
      return_requested TEXT,
      receiver TEXT,
      returned TEXT,
      return_note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS leaves (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      start TEXT NOT NULL,
      end TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT '待审批',
      created TEXT NOT NULL,
      reviewer TEXT,
      opinion TEXT NOT NULL DEFAULT '',
      reviewed TEXT
    );

    CREATE TABLE IF NOT EXISTS competitions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL DEFAULT '',
      organizer TEXT NOT NULL,
      level TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      season_year INTEGER,
      registration_start TEXT,
      registration_end TEXT,
      start TEXT,
      end TEXT,
      schedule_note TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL,
      owner_id TEXT NOT NULL DEFAULT '',
      team_size TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      requirements TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0,
      schedule_windows TEXT NOT NULL DEFAULT '[]',
      stages TEXT NOT NULL DEFAULT '[]',
      interest_ids TEXT NOT NULL DEFAULT '[]',
      created TEXT NOT NULL,
      updated TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      priority TEXT NOT NULL DEFAULT 'normal',
      assignee_id TEXT NOT NULL DEFAULT '',
      creator_id TEXT NOT NULL,
      group_id TEXT NOT NULL DEFAULT '',
      reviewer_id TEXT NOT NULL DEFAULT '',
      reviewed_by_id TEXT NOT NULL DEFAULT '',
      due TEXT,
      created TEXT NOT NULL,
      updated TEXT NOT NULL,
      submitted_at TEXT,
      reviewed_at TEXT,
      completed_at TEXT,
      submission TEXT NOT NULL DEFAULT '',
      review_opinion TEXT NOT NULL DEFAULT '',
      completion_note TEXT NOT NULL DEFAULT '',
      score INTEGER,
      media TEXT NOT NULL DEFAULT '[]',
      attachments TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS levels (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      chain TEXT NOT NULL,
      chapter TEXT NOT NULL,
      ord INTEGER NOT NULL DEFAULT 0,
      pos_x REAL NOT NULL DEFAULT 0,
      pos_y REAL NOT NULL DEFAULT 0,
      require_pass_id TEXT NOT NULL DEFAULT '',
      flow_next_id TEXT NOT NULL DEFAULT '',
      score_limit INTEGER NOT NULL DEFAULT 100,
      status TEXT NOT NULL DEFAULT 'open',
      description TEXT NOT NULL DEFAULT '',
      require_video INTEGER NOT NULL DEFAULT 0,
      tasks_link TEXT NOT NULL DEFAULT '[]',
      reviewers TEXT NOT NULL DEFAULT '[]',
      demo_mode TEXT NOT NULL DEFAULT 'default',
      demo_version TEXT NOT NULL DEFAULT '',
      demo_custom TEXT,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS level_submissions (
      id TEXT PRIMARY KEY,
      level_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      score INTEGER NOT NULL DEFAULT 0,
      stars INTEGER NOT NULL DEFAULT 0,
      featured INTEGER NOT NULL DEFAULT 0,
      first_pass INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      opinion TEXT NOT NULL DEFAULT '',
      media TEXT NOT NULL DEFAULT '[]',
      reviewer_id TEXT NOT NULL DEFAULT '',
      submitted_at TEXT NOT NULL,
      reviewed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_level_sub_lm ON level_submissions(level_id, member_id);

    CREATE TABLE IF NOT EXISTS recruit_cycles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'open',
      revision INTEGER NOT NULL DEFAULT 1,
      opens_at TEXT,
      closes_at TEXT,
      ends_at TEXT,
      title TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      is_current INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recruit_cycle_logs (
      id TEXT PRIMARY KEY,
      cycle_id TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      actor TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assessments (
      id TEXT PRIMARY KEY,
      cycle_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT '待发放',
      started_at TEXT,
      deadline TEXT,
      extend_minutes INTEGER NOT NULL DEFAULT 0,
      confirmed_by TEXT NOT NULL DEFAULT '',
      device_note TEXT NOT NULL DEFAULT '',
      device_loan TEXT NOT NULL DEFAULT '',
      grade TEXT NOT NULL DEFAULT '',
      opinion TEXT NOT NULL DEFAULT '',
      onboarding_shown INTEGER NOT NULL DEFAULT 0,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS checkins (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      photo TEXT NOT NULL,
      code TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      on_duty INTEGER NOT NULL DEFAULT 1,
      signout_at TEXT,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS seat_presence (
      member_id TEXT PRIMARY KEY,
      row INTEGER NOT NULL,
      col INTEGER NOT NULL,
      updated TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS seat_statuses (
      member_id TEXT PRIMARY KEY,
      status_key TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      updated TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS seat_characters (
      member_id TEXT PRIMARY KEY,
      parts TEXT NOT NULL,
      updated TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS seat_bubbles (
      member_id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      updated TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS seat_chat (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      text TEXT NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS seat_chat_reads (
      member_id TEXT PRIMARY KEY,
      last_read_id TEXT NOT NULL,
      updated TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS point_events (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      points INTEGER NOT NULL,
      reason TEXT NOT NULL,
      rule_key TEXT NOT NULL DEFAULT '',
      ref_id TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_conversations (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      title TEXT NOT NULL,
      messages TEXT NOT NULL DEFAULT '[]',
      pending_op TEXT,
      created TEXT NOT NULL,
      updated TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_memory (
      member_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated TEXT NOT NULL,
      PRIMARY KEY (member_id, key)
    );

    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      capacity INTEGER NOT NULL DEFAULT 20,
      leader_id TEXT NOT NULL DEFAULT '',
      members TEXT NOT NULL DEFAULT '[]',
      note TEXT NOT NULL DEFAULT '',
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      scope TEXT NOT NULL DEFAULT 'all',
      group_id TEXT NOT NULL DEFAULT '',
      member_ids TEXT NOT NULL DEFAULT '[]',
      reads TEXT NOT NULL DEFAULT '[]',
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      ref_type TEXT NOT NULL DEFAULT '',
      ref_id TEXT NOT NULL DEFAULT '',
      comment_id TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      read INTEGER NOT NULL DEFAULT 0,
      seen INTEGER NOT NULL DEFAULT 0,
      inactive INTEGER NOT NULL DEFAULT 0,
      created TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notif_member ON notifications(member_id, created DESC);

    CREATE TABLE IF NOT EXISTS notification_prefs (
      member_id TEXT PRIMARY KEY,
      quiet INTEGER NOT NULL DEFAULT 0,
      read_through TEXT NOT NULL DEFAULT '',
      forum_read_ids TEXT NOT NULL DEFAULT '[]',
      updated TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_updates (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'feature',
      target TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      scope TEXT NOT NULL DEFAULT 'all',
      group_id TEXT NOT NULL DEFAULT '',
      member_ids TEXT NOT NULL DEFAULT '[]',
      publish_at TEXT,
      published_at TEXT,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_update_reads (
      update_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      shown INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      visited_at TEXT,
      PRIMARY KEY (update_id, member_id)
    );

    CREATE TABLE IF NOT EXISTS login_reminders (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'notice',
      priority TEXT NOT NULL DEFAULT 'normal',
      status TEXT NOT NULL DEFAULT 'draft',
      revision INTEGER NOT NULL DEFAULT 1,
      is_all INTEGER NOT NULL DEFAULT 0,
      roles TEXT NOT NULL DEFAULT '[]',
      group_ids TEXT NOT NULL DEFAULT '[]',
      member_ids TEXT NOT NULL DEFAULT '[]',
      exclude_ids TEXT NOT NULL DEFAULT '[]',
      condition TEXT NOT NULL DEFAULT '',
      ref_id TEXT NOT NULL DEFAULT '',
      target TEXT NOT NULL DEFAULT '',
      button_label TEXT NOT NULL DEFAULT '',
      frequency TEXT NOT NULL DEFAULT 'once',
      max_shows INTEGER NOT NULL DEFAULT 3,
      publish_at TEXT,
      published_at TEXT,
      expires_at TEXT,
      email INTEGER NOT NULL DEFAULT 0,
      attachments TEXT NOT NULL DEFAULT '[]',
      test INTEGER NOT NULL DEFAULT 0,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reminder_deliveries (
      reminder_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      shown_at TEXT,
      show_count INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      visited_at TEXT,
      confirmed_at TEXT,
      completed_at TEXT,
      mail_status TEXT,
      PRIMARY KEY (reminder_id, member_id)
    );

    CREATE TABLE IF NOT EXISTS email_logs (
      id TEXT PRIMARY KEY,
      rule_key TEXT NOT NULL,
      obj_id TEXT,
      recipient TEXT NOT NULL,
      subject TEXT NOT NULL,
      ok INTEGER NOT NULL,
      error TEXT,
      sent_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS news (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      fetch_source TEXT NOT NULL DEFAULT 'manual',
      published_at TEXT NOT NULL,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forum_posts (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      html TEXT NOT NULL,
      excerpt TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '技术交流',
      tags TEXT NOT NULL DEFAULT '[]',
      revision INTEGER NOT NULL DEFAULT 1,
      state TEXT NOT NULL DEFAULT 'published',
      pinned INTEGER NOT NULL DEFAULT 0,
      featured INTEGER NOT NULL DEFAULT 0,
      comments_closed INTEGER NOT NULL DEFAULT 0,
      visible_to_assess INTEGER NOT NULL DEFAULT 0,
      original_id TEXT,
      media_ids TEXT NOT NULL DEFAULT '[]',
      is_need INTEGER NOT NULL DEFAULT 0,
      need_data TEXT,
      is_digest INTEGER NOT NULL DEFAULT 0,
      digest_sources TEXT,
      request_key TEXT UNIQUE,
      created TEXT NOT NULL,
      updated TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_forum_posts_created ON forum_posts(created DESC);

    CREATE TABLE IF NOT EXISTS forum_comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      parent_id TEXT,
      reply_to_id TEXT,
      author_id TEXT NOT NULL,
      body TEXT NOT NULL,
      html TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      deleted INTEGER NOT NULL DEFAULT 0,
      media_ids TEXT NOT NULL DEFAULT '[]',
      request_key TEXT UNIQUE,
      created TEXT NOT NULL,
      updated TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_forum_comments_post ON forum_comments(post_id, created ASC);

    CREATE TABLE IF NOT EXISTS forum_likes (
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      created TEXT NOT NULL,
      PRIMARY KEY (target_type, target_id, member_id)
    );

    CREATE TABLE IF NOT EXISTS forum_follows (
      follower_id TEXT NOT NULL,
      followee_id TEXT NOT NULL,
      created TEXT NOT NULL,
      PRIMARY KEY (follower_id, followee_id)
    );

    CREATE TABLE IF NOT EXISTS forum_bookmark_folders (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      name TEXT NOT NULL,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forum_bookmarks (
      member_id TEXT NOT NULL,
      post_id TEXT NOT NULL,
      folder_id TEXT NOT NULL DEFAULT 'default',
      note TEXT NOT NULL DEFAULT '',
      saved_at TEXT NOT NULL,
      PRIMARY KEY (member_id, post_id)
    );

    CREATE TABLE IF NOT EXISTS forum_uploads (
      id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      name TEXT NOT NULL,
      size INTEGER NOT NULL,
      kind TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'uploading',
      received INTEGER NOT NULL DEFAULT 0,
      path TEXT NOT NULL,
      url TEXT NOT NULL DEFAULT '',
      poster TEXT NOT NULL DEFAULT '',
      playback TEXT NOT NULL DEFAULT '',
      duration REAL,
      error TEXT NOT NULL DEFAULT '',
      attached INTEGER NOT NULL DEFAULT 0,
      for_need INTEGER NOT NULL DEFAULT 0,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forum_reports (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      resolved INTEGER NOT NULL DEFAULT 0,
      resolved_by TEXT,
      resolved_reason TEXT,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forum_bans (
      member_id TEXT PRIMARY KEY,
      until TEXT NOT NULL,
      reason TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      created TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forum_need_concerns (
      post_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      created TEXT NOT NULL,
      PRIMARY KEY (post_id, member_id)
    );

    CREATE TABLE IF NOT EXISTS forum_digest_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      end_at TEXT NOT NULL,
      assess INTEGER NOT NULL DEFAULT 0,
      label TEXT NOT NULL,
      state TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 1,
      error TEXT NOT NULL DEFAULT '',
      retry_at TEXT,
      post_id TEXT,
      created TEXT NOT NULL
    );
  `);

  const ensureColumn = (table, column, definition) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };
  ensureColumn('news', 'category', "TEXT NOT NULL DEFAULT '行业热点'");
  ensureColumn('news', 'tags', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('news', 'pinned', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('news', 'show_on_home', 'INTEGER NOT NULL DEFAULT 1');
}

function initDefaults(db) {
  // 1. Built-in roles
  const insertRole = db.prepare(
    'INSERT OR IGNORE INTO roles (code, name, builtin, superadmin, permissions, revision) VALUES (?, ?, ?, ?, ?, 1)',
  );
  insertRole.run('superadmin', '系统管理员', 1, 1, JSON.stringify(['*', ...ALL_PERMISSIONS]));
  insertRole.run('teacher', '指导老师', 1, 0, JSON.stringify(ALL_PERMISSIONS));
  insertRole.run('manager', '负责人', 1, 0, JSON.stringify(MANAGER_PERMS));
  insertRole.run('member', '普通成员', 1, 0, JSON.stringify(MEMBER_PERMS));
  insertRole.run('assess', '考核人员', 1, 0, JSON.stringify(ASSESS_PERMS));

  // 2. Initial superadmin account (clean DB has ONLY this admin account by default)
  const memberCount = db.prepare('SELECT COUNT(*) AS c FROM members').get().c;
  if (memberCount === 0) {
    const now = nowIso();
    db.prepare(
      `INSERT INTO members (
        id, username, password_hash, name, number, role, roles, grp, direction, email, active, base_status, joined, updated
      ) VALUES (?, ?, ?, ?, ?, 'teacher', ?, '实验室管理', '实验室管理', ?, 1, '空闲', ?, ?)`,
    ).run(
      'm1',
      INIT_ADMIN_USER,
      hashPassword(INIT_ADMIN_PASSWORD),
      INIT_ADMIN_NAME,
      'ADMIN001',
      JSON.stringify(['superadmin', 'teacher']),
      INIT_ADMIN_EMAIL,
      now,
      now,
    );
  }

  // 3. Default KV settings
  const ensureKv = (key, val) => {
    const row = db.prepare('SELECT 1 FROM kv_settings WHERE key = ?').get(key);
    if (!row) {
      db.prepare('INSERT INTO kv_settings (key, value, updated_at) VALUES (?, ?, ?)').run(
        key,
        JSON.stringify(val),
        nowIso(),
      );
    }
  };

  ensureKv('access_revision', 1);
  ensureKv('nav_admin', { revision: 1, items: ALL_NAV_ITEMS.map((item, idx) => ({ ...item, order: idx + 1 })) });
  ensureKv('seat_layout', DEFAULT_SEAT_LAYOUT);
  ensureKv('point_rules', DEFAULT_POINT_RULES);
  ensureKv('email_rules', DEFAULT_EMAIL_RULES);
  ensureKv('email_config', {
    smtpHost: '',
    smtpPort: 465,
    smtpUser: '',
    passwordEnc: '',
    fromAddr: '',
    useSsl: true,
    enabled: false,
  });
  ensureKv('forum_settings', {
    uploadsEnabled: true,
    fileLimit: 100 * 1024 * 1024,
    storageQuota: 2048 * 1024 * 1024,
    dailyLimit: 512 * 1024 * 1024,
    notice: '',
  });
  ensureKv('need_digest_config', {
    enabled: false,
    time: '20:00',
    weekdays: [0, 3, 6],
    assessEdition: false,
  });
  ensureKv('reminder_auto_rules', DEFAULT_REMINDER_AUTO_RULES);
  ensureKv('level_demo_global', { mode: 'default', version: '1', custom: null, fallback: null });
  ensureKv('checkin_secret', crypto.randomBytes(32).toString('hex'));
  ensureKv('crypto_secret', crypto.randomBytes(32).toString('hex'));

  // 4. Default homepage CMS snapshot (loaded from public/data/homepage.json)
  if (!db.prepare('SELECT 1 FROM kv_settings WHERE key = ?').get('homepage_data')) {
    const snapPath = path.join(PUBLIC_DIR, 'data', 'homepage.json');
    let raw = { text: {}, images: {}, works: [], members: { teachers: [], students: [] }, docs: [] };
    if (fs.existsSync(snapPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
        raw = parsed.data || parsed;
      } catch { /* fallback to empty */ }
    }
    const normalized = normalizeHomepageInit(raw);
    ensureKv('homepage_data', normalized);
    ensureKv('homepage_defaults', normalized);
  }

  // 5. Default recruit cycle (1 open cycle so registration works cleanly when desired)
  const cycleCount = db.prepare('SELECT COUNT(*) AS c FROM recruit_cycles').get().c;
  if (cycleCount === 0) {
    const now = nowIso();
    db.prepare(
      `INSERT INTO recruit_cycles (id, name, mode, revision, title, message, contact, is_current, updated_at, updated_by, created)
       VALUES (?, ?, 'open', 1, ?, ?, ?, 1, ?, ?, ?)`,
    ).run(
      'CYCLE-1',
      '2026 招新考核',
      '感谢参与，期待再见',
      '本次招新已结束，感谢你的关注与支持，期待下一次与你相遇。',
      '',
      now,
      INIT_ADMIN_NAME,
      now,
    );
  }
}

export const DEFAULT_INSIGHTS_FEEDS = [
  { id: 'feed-arxiv-ro', name: 'arXiv 机器人前沿 (cs.RO)', url: 'https://rss.arxiv.org/rss/cs.RO', category: '学术论文', enabled: false },
  { id: 'feed-arxiv-cv', name: 'arXiv 视觉感知 (cs.CV)', url: 'https://rss.arxiv.org/rss/cs.CV', category: '学术论文', enabled: false },
  { id: 'feed-ieee-robotics', name: 'IEEE Spectrum Robotics', url: 'https://spectrum.ieee.org/feeds/topic/robotics.rss', category: '行业热点', enabled: false },
  { id: 'feed-hf-blog', name: 'Hugging Face 技术博客', url: 'https://huggingface.co/blog/feed.xml', category: '开源生态', enabled: false },
  { id: 'feed-ros', name: 'ROS 社区动态', url: 'https://discourse.ros.org/latest.rss', category: '开源生态', enabled: false },
  { id: 'feed-jiqizhixin', name: '机器之心行业资讯', url: 'https://www.jiqizhixin.com/rss', category: '行业热点', enabled: false },
];

export const DEFAULT_ACHIEVEMENTS = [
  {
    id: 'ach-iot-award',
    kind: 'award',
    title: '第十届湖南省大学生物联网应用创新设计竞赛 · 技能赛双项省级一等奖',
    venue: '湖南省大学生物联网应用创新设计竞赛',
    authors: '具身智能实验室物联网竞赛队',
    date: '2026-09',
    summary: '实验室两支参赛队伍围绕多传感器采集、低功耗通信与边缘侧实时联动完成全链路工程落地，在现场答辩与实测环节斩获两项省级一等奖。',
    url: '',
    tags: ['物联网', '边缘计算', '省级一等奖'],
    featured: true,
    visible: true,
  },
  {
    id: 'ach-uav-slam',
    kind: 'opensource',
    title: '四旋翼无人机视觉惯性导航与自主避障实验基线',
    venue: '智能导航大赛 · 实验室开源技术沉淀',
    authors: '无人机自主导航方向',
    date: '2026-08',
    summary: '整合飞控 PID 调参、SLAM 建图定位、局部轨迹规划与视觉目标识别链路，支持从仿真环境联调到真实室内定点巡航与穿障任务复现。',
    url: '',
    tags: ['无人机', 'SLAM', '自主导航'],
    featured: true,
    visible: true,
  },
  {
    id: 'ach-vla-edge',
    kind: 'paper',
    title: '具身操作中的多模态感知与轻量化边缘推理综述笔记',
    venue: '实验室学术研读 · 具身智能与边缘计算专题',
    authors: '智能感知与边缘智能方向',
    date: '2026-07',
    summary: '系统梳理视觉语言动作模型（VLA）与轻量化视觉检测网络在嵌入式计算板卡上的部署策略，重点对比端侧时延、模型量化精度与机械臂闭环控制频率。',
    url: '',
    tags: ['具身智能', 'VLA', '边缘推理'],
    featured: true,
    visible: true,
  },
  {
    id: 'ach-edc-guide',
    kind: 'hotspot',
    title: '电子设计竞赛与机器人系统工程化备赛清单',
    venue: '行业赛事与工程风向',
    authors: '嵌入式与硬件设计方向',
    date: '2026-06',
    summary: '针对 STM32 / TI MCU 实时控制、电源完整性、高频信号采样与机电联调痛点，沉淀标准化原理图核查、焊接测试与赛场应急排错指南。',
    url: '',
    tags: ['电赛', '嵌入式', '硬件工程'],
    featured: false,
    visible: true,
  },
];

export const DEFAULT_INSIGHTS_CONFIG = {
  autoPlay: true,
  intervalSec: 6,
  maxNews: 12,
  feeds: DEFAULT_INSIGHTS_FEEDS,
};

export const DEFAULT_SHARE_CONFIG = {
  title: '具身智能实验室 · 湖南科技学院',
  description: '湖南科技学院具身智能实验室官方主页：深耕物联网、电子设计与无人机智能导航三大赛道，汇聚实验室学术成果与具身智能行业实时热点。',
  keywords: '具身智能实验室,湖南科技学院,具身智能,机器人,行业实时热点,学术成果,电子设计竞赛,物联网竞赛,无人机导航',
  ogImage: '/assets/img/hero.webp',
  siteName: '具身智能实验室',
};

function normalizeHomepageInit(raw) {
  const colorPalette = [
    { key: 'blue', label: '蔚蓝渐变', css: 'linear-gradient(135deg,#4D7DFF,#3DE0FF)' },
    { key: 'amber', label: '琥珀暖光', css: 'linear-gradient(135deg,#4D7DFF,#C97A2E)' },
    { key: 'cyan', label: '冰蓝星河', css: 'linear-gradient(135deg,#3DE0FF,#4D7DFF)' },
    { key: 'violet', label: '星云紫蓝', css: 'linear-gradient(135deg,#7B5CD9,#4D7DFF)' },
    { key: 'sunset', label: '日落金橙', css: 'linear-gradient(135deg,#C97A2E,#FFA657)' },
    { key: 'aurora', label: '极光青紫', css: 'linear-gradient(135deg,#3DE0FF,#7B5CD9)' },
  ];
  const colorKeyFor = (css) => colorPalette.find((c) => c.css === css)?.key || 'blue';
  const images = {};
  for (const [k, v] of Object.entries(raw.images || {})) {
    images[k] = {
      type: v.type || 'image',
      url: v.url || '',
      source_url: v.source_url || null,
      alt: v.alt || '',
      uploaded: Boolean(v.url),
      fit: v.fit || 'cover',
      focus_x: Number(v.focus_x ?? 50),
      focus_y: Number(v.focus_y ?? 50),
      zoom: Number(v.zoom ?? 100),
    };
  }
  const works = (raw.works || []).map((w, i) => ({
    id: w.id || `work-${i + 1}`,
    title: w.title || '',
    tag: w.tag || '',
    alt: w.alt || w.title || '',
    url: w.url || '',
    uploaded: Boolean(w.url),
    visible: w.visible !== false,
  }));
  const members = [];
  for (const t of raw.members?.teachers || []) {
    members.push({
      id: t.id || `teacher-${members.length + 1}`,
      group: 'teacher',
      name: t.name || '',
      role: t.role || '',
      bio: t.bio || '',
      awards: Array.isArray(t.awards) ? t.awards.join('\n') : String(t.awards || ''),
      email: t.email || '',
      color: colorKeyFor(t.color),
      url: t.avatar || t.url || '',
      alt: t.alt || t.name || '',
      uploaded: Boolean(t.avatar || t.url),
      visible: t.visible !== false,
    });
  }
  for (const s of raw.members?.students || []) {
    members.push({
      id: s.id || `student-${members.length + 1}`,
      group: 'student',
      name: s.name || '',
      role: s.role || '',
      bio: s.bio || '',
      awards: Array.isArray(s.awards) ? s.awards.join('\n') : String(s.awards || ''),
      email: s.email || '',
      color: colorKeyFor(s.color),
      url: s.avatar || s.url || '',
      alt: s.alt || s.name || '',
      uploaded: Boolean(s.avatar || s.url),
      visible: s.visible !== false,
    });
  }
  const docs = (raw.docs || []).map((d, i) => ({
    id: d.id || `doc-${i + 1}`,
    title: d.title || d.name || '',
    note: d.note || '',
    url: d.url || '',
    name: d.name || '',
    ext: d.ext || path.extname(d.name || d.url || '').replace('.', '').toUpperCase(),
    size: Number(d.size || 0),
    uploaded: Boolean(d.url),
    visible: d.visible !== false,
  }));
  const achievements = Array.isArray(raw.achievements) && raw.achievements.length
    ? raw.achievements
    : DEFAULT_ACHIEVEMENTS.map((a) => ({ ...a, tags: [...a.tags] }));
  const insightsConfig = raw.insightsConfig
    ? {
        autoPlay: raw.insightsConfig.autoPlay !== false,
        intervalSec: Number(raw.insightsConfig.intervalSec || 6),
        maxNews: Number(raw.insightsConfig.maxNews || 12),
        feeds: Array.isArray(raw.insightsConfig.feeds)
          ? raw.insightsConfig.feeds
          : DEFAULT_INSIGHTS_FEEDS.map((f) => ({ ...f })),
      }
    : {
        ...DEFAULT_INSIGHTS_CONFIG,
        feeds: DEFAULT_INSIGHTS_FEEDS.map((f) => ({ ...f })),
      };
  const share = {
    ...DEFAULT_SHARE_CONFIG,
    ...(raw.share || {}),
  };
  return {
    text: { ...(raw.text || {}) },
    images,
    works,
    members,
    docs,
    achievements,
    insightsConfig,
    share,
  };
}

export function seedDemoData(db = getDb()) {
  if (db.prepare('SELECT COUNT(*) AS c FROM members').get().c > 1) return;
  const now = nowIso();
  const addMember = db.prepare(
    `INSERT OR IGNORE INTO members (id, username, password_hash, name, number, role, roles, grp, direction, email, active, base_status, joined, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '空闲', ?, ?)`,
  );
  addMember.run('m2', 'manager', hashPassword('Lab@123456'), '林致远', '20240002', 'manager', '["manager"]', '嵌入式组', '嵌入式系统', 'manager@lab.local', now, now);
  addMember.run('m3', 'member', hashPassword('Lab@123456'), '周明轩', '20250003', 'member', '["member"]', '视觉导航组', '机器视觉', 'member@lab.local', now, now);

  db.prepare(
    `INSERT OR IGNORE INTO groups (id, name, capacity, leader_id, members, note, created) VALUES (?, ?, 20, ?, ?, ?, ?)`,
  ).run('G-1', '系统研发组', 'm2', JSON.stringify(['m2', 'm3']), '负责嵌入式与平台开发', now);

  db.prepare(
    `INSERT OR IGNORE INTO assets (id, name, model, category, vendor, location, spec, status, created) VALUES (?, ?, ?, ?, ?, ?, ?, '空闲', ?)`,
  ).run('EM-001', 'STM32F407 开发板', 'STM32F407VET6', '开发板', 'ST', 'A柜-1层', '168MHz Cortex-M4', now);
  db.prepare(
    `INSERT OR IGNORE INTO assets (id, name, model, category, vendor, location, spec, status, created) VALUES (?, ?, ?, ?, ?, ?, ?, '空闲', ?)`,
  ).run('EM-002', 'ESP32-S3 物联网开发板', 'ESP32-S3-WROOM', '通信模块', 'Espressif', 'A柜-2层', 'Wi-Fi + BLE 5.0', now);

  db.prepare(
    `INSERT OR IGNORE INTO levels (id, title, chain, chapter, ord, pos_x, pos_y, require_pass_id, flow_next_id, score_limit, status, description, reviewers, created)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 100, 'open', ?, ?, ?)`,
  ).run('LV-1', '点亮第一盏 LED', '嵌入式', '基础', 1, 60, 80, '', 'LV-2', '完成电路连接与 GPIO 闪烁程序并录屏提交。', JSON.stringify([{ memberId: 'm1', name: INIT_ADMIN_NAME }]), now);
  db.prepare(
    `INSERT OR IGNORE INTO levels (id, title, chain, chapter, ord, pos_x, pos_y, require_pass_id, flow_next_id, score_limit, status, description, reviewers, created)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 100, 'open', ?, ?, ?)`,
  ).run('LV-2', '串口通信与按键控制', '嵌入式', '基础', 2, 320, 80, 'LV-1', '', '实现 UART 双向通信与按键中断防抖。', JSON.stringify([{ memberId: 'm1', name: INIT_ADMIN_NAME }]), now);
}
