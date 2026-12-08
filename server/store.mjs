import { DatabaseSync, backup } from 'node:sqlite';
import { mkdirSync, chmodSync, readdirSync, unlinkSync, renameSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { emptyWorkspace, initialTeacher, check } from './domain.mjs';

export const tokenHash = value => createHash('sha256').update(value).digest('hex');
function removeSqliteFiles(basePath) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try { unlinkSync(basePath + suffix); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
// 备份过程中崩溃会留下 <名称>.sqlite.tmp-<pid>-<毫秒时间戳>[-wal|-shm|-journal]。
// 只删除时间戳早于 maxAge 的，避免误删另一个进程（如手动备份）正在写入的临时文件。
const tempBackupPattern = /\.sqlite\.tmp-\d+-(\d+)(?:-wal|-shm|-journal)?$/;
export function removeStaleTempBackups(directory, { now = Date.now(), maxAge = 3600000 } = {}) {
  let names;
  try { names = readdirSync(directory); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const stale = names.filter(name => { const match = tempBackupPattern.exec(name); return match && now - Number(match[1]) > maxAge; });
  for (const name of stale) {
    try { unlinkSync(join(directory, name)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return stale;
}
// 只清理自动备份（文件名含 ISO 时间，字典序即时间序），保留最新 keep 份；手动备份不动。
export function pruneBackups(directory, keep, prefix = 'lab-') {
  check(Number.isInteger(keep) && keep >= 1, 'BACKUP_KEEP 必须是正整数', 500);
  let names;
  try { names = readdirSync(directory); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const stale = names.filter(name => name.startsWith(prefix) && name.endsWith('.sqlite')).sort().reverse().slice(keep);
  for (const name of stale) removeSqliteFiles(join(directory, name));
  removeStaleTempBackups(directory);
  return stale;
}
export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 }).toString('hex')}`;
}
export function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split(':');
  if (parts.length !== 2 || !/^[0-9a-f]{32}$/i.test(parts[0]) || !/^[0-9a-f]{128}$/i.test(parts[1])) return false;
  const actual = scryptSync(password, parts[0], 64, { N: 32768, maxmem: 64 * 1024 * 1024 });
  const expected = Buffer.from(parts[1], 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function openStore(filename = process.env.DATABASE_PATH || 'data/lab.sqlite') {
  const path = resolve(filename);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(path);
  chmodSync(path, 0o600);
  sql.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS credentials (member_id TEXT PRIMARY KEY, password_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_member ON sessions(member_id);
    CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);`);
  const store = {
    sql, path,
    read() {
      const row = sql.prepare('SELECT body FROM workspace WHERE id=1').get();
      if (!row) return emptyWorkspace();
      const data = JSON.parse(row.body);
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('数据库工作空间格式损坏');
      data.competitions ??= []; data.revision ??= 0;
      if (!['members', 'assets', 'loans', 'leaves', 'maintenance', 'logs', 'competitions'].every(k => Array.isArray(data[k]))) {
        throw new Error('数据库工作空间格式损坏');
      }
      return data;
    },
    write(db) { sql.prepare('INSERT INTO workspace(id,body) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(JSON.stringify(db)); },
    transaction(fn) {
      sql.exec('BEGIN IMMEDIATE');
      try { const result = fn(); sql.exec('COMMIT'); return result; }
      catch (error) { try { sql.exec('ROLLBACK'); } catch {} throw error; }
    },
    cleanup(now = Date.now()) {
      sql.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
      sql.prepare('DELETE FROM login_attempts WHERE expires<=?').run(now);
    },
    setPassword(memberId, hash) { sql.prepare('INSERT INTO credentials VALUES(?,?) ON CONFLICT(member_id) DO UPDATE SET password_hash=excluded.password_hash').run(memberId, hash); },
    revoke(memberId) { sql.prepare('DELETE FROM sessions WHERE member_id=?').run(memberId); },
    initialize(options) {
      const teacher = initialTeacher(options), hash = hashPassword(options.password);
      return store.transaction(() => {
        const db = store.read(); check(db.members.length === 0, '数据库已经初始化，拒绝覆盖现有账号', 409);
        db.members.push(teacher); store.write(db); store.setPassword(teacher.id, hash); return teacher;
      });
    },
    async backup(destination) {
      const target = resolve(destination);
      const temp = `${target}.tmp-${process.pid}-${Date.now()}`;
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      try {
        await backup(sql, temp);
        chmodSync(temp, 0o600);
        const copy = new DatabaseSync(temp);
        try {
          copy.exec('PRAGMA journal_mode=DELETE');
          check(Object.values(copy.prepare('PRAGMA integrity_check').get())[0] === 'ok', '备份完整性检查失败', 500);
        }
        finally { copy.close(); }
        renameSync(temp, target);
        return target;
      } catch (error) {
        try { removeSqliteFiles(temp); } catch {}
        throw error;
      }
    },
    close() { sql.close(); },
  };
  return store;
}
