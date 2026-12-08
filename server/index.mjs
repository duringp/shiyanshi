import { join, dirname } from 'node:path';
import { createApp } from './app.mjs';
import { pruneBackups } from './store.mjs';

process.umask(0o077);
const keep = Number(process.env.BACKUP_KEEP || 14);
if (!Number.isInteger(keep) || keep < 1) throw new Error('BACKUP_KEEP 必须是正整数');
const { server, store } = createApp();
if (!store.read().members.length) {
  store.close();
  throw new Error('尚未初始化老师账号，请先运行 npm run init-admin');
}
const host = process.env.HOST || '127.0.0.1', port = Number(process.env.PORT || 4173);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  store.close();
  throw new Error('PORT 必须是 0–65535 的整数');
}
let activeBackup = null;
async function backup() {
  if (activeBackup) return activeBackup;
  activeBackup = (async () => {
    try {
      store.cleanup();
      const directory = join(dirname(store.path), 'backups');
      await store.backup(join(directory, `lab-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`));
      console.log('数据库备份完成并通过完整性检查');
      // 仅在新备份校验通过后清理旧备份。
      const removed = pruneBackups(directory, keep);
      if (removed.length) console.log(`已清理 ${removed.length} 份过期自动备份，保留最新 ${keep} 份`);
    } catch (error) { console.error('数据库备份失败', error.code || error.message); }
    finally { activeBackup = null; }
  })();
  return activeBackup;
}
server.listen(port, host, () => { console.log(`芯栈 Lab 已启动：http://${host}:${port}`); void backup(); });
const timer = setInterval(backup, 86400000); timer.unref();
let shuttingDown = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(timer);
  setTimeout(() => process.exit(1), 10000).unref();
  server.closeIdleConnections?.();
  const closing = new Promise(resolve => server.close(resolve));
  Promise.all([closing, Promise.resolve(activeBackup)]).finally(() => {
    try { store.close(); } finally { process.exit(0); }
  });
});
