import { serveFrontend } from './server/frontend.mjs';
import http from 'node:http';
import path from 'node:path';
import {
  BASE_PATH,
  BASE_URL,
  DB_PATH,
  HOST,
  INIT_ADMIN_USER,
  MEDIA_DIR,
  PORT,
  PUBLIC_DIR,
  SEED_DEMO,
  STORAGE_DIR,
  TRUST_PROXY,
} from './server/config.mjs';
import { buildWorkspaceSnapshot } from './server/workspace.mjs';
import { closeDb, getDb, getAccessRevision } from './server/db.mjs';
import { getOptionalUser, getRsaKeyPair } from './server/auth.mjs';
import { fail, HttpError, resolveSafe, streamFile } from './server/http.mjs';
import { closeAllSse, handleSseEvents } from './server/push.mjs';
import { handleAuthRoutes } from './server/routes/auth.mjs';
import { handleHomepageRoutes } from './server/routes/homepage.mjs';
import { handleMemberRoutes } from './server/routes/members.mjs';
import { handleOperationRoutes } from './server/routes/operations.mjs';
import { handleTaskRoutes } from './server/routes/tasks.mjs';
import { handleLevelRoutes } from './server/routes/levels.mjs';
import { handleRecruitRoutes } from './server/routes/recruit.mjs';
import { handleCheckinSeatRoutes } from './server/routes/checkins_seats.mjs';
import { handleForumRoutes } from './server/routes/forum.mjs';
import { handleAdminRoutes } from './server/routes/admin.mjs';
import { handleMiscRoutes, refreshRssNewsIfConfigured } from './server/routes/misc.mjs';

// Initialize SQLite schema, defaults, and RSA keypair at boot
getDb();
getRsaKeyPair();
refreshRssNewsIfConfigured().catch(() => {});
setInterval(() => refreshRssNewsIfConfigured().catch(() => {}), 30 * 60 * 1000).unref();

const ROUTE_HANDLERS = [
  handleAuthRoutes,
  handleHomepageRoutes,
  handleMemberRoutes,
  handleOperationRoutes,
  handleTaskRoutes,
  handleLevelRoutes,
  handleRecruitRoutes,
  handleCheckinSeatRoutes,
  handleForumRoutes,
  handleAdminRoutes,
  handleMiscRoutes,
];

function checkSameOrigin(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  if (req.headers.authorization) return; // Bearer token API clients
  const origin = req.headers.origin;
  if (!origin) return;
  const host = (TRUST_PROXY && req.headers['x-forwarded-host']) || req.headers.host || '';
  const proto = (TRUST_PROXY && req.headers['x-forwarded-proto']) || 'http';
  const expected = `${proto}://${host}`;
  if (origin === expected) return;
  if (BASE_URL && origin === BASE_URL) return;
  // Also accept matching host regardless of http/https behind TLS-terminating proxy
  try {
    if (new URL(origin).host === host) return;
  } catch { /* reject below */ }
  throw new HttpError(403, '跨站请求来源被拒绝');
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const rawPathname = url.pathname;
    const pathname = BASE_PATH && rawPathname.startsWith(BASE_PATH + '/')
      ? rawPathname.slice(BASE_PATH.length)
      : BASE_PATH && rawPathname === BASE_PATH
        ? '/'
        : rawPathname;

    // 1. Real-time SSE stream
    if (pathname === '/events' && req.method === 'GET') {
      return handleSseEvents(req, res, url);
    }

    // 2. REST API
    if (pathname.startsWith('/api/')) {
      checkSameOrigin(req);
      // Opt-in only: keep standalone API clients' response contracts unchanged.
      const owner = req.headers['x-workspace-owner'];
      if (owner && req.method==='POST') {
        const user = getOptionalUser(req);
        if (!user || user.id !== owner) throw new HttpError(401, '账号已切换，请重新登录');
        if (req.headers['x-workspace-sync']==='1') {
          res.workspaceSync = result => {
            const accessRevision = getAccessRevision();
            if (result?.patch && String(accessRevision)===req.headers['x-access-revision']) {
              return { owner, accessRevision, patch:result.patch };
            }
            const current = getOptionalUser(req);
            if (!current || current.id!==owner) throw new HttpError(401, '登录已过期，请重新登录');
            return { owner, workspace:buildWorkspaceSnapshot(current) };
          };
        }
      }
      const apiPath = pathname.slice(4); // strip '/api'
      for (const handler of ROUTE_HANDLERS) {
        const handled = await handler(req, res, url, apiPath);
        if (handled !== false) return;
      }
      return fail(res, 404, `未找到接口：${req.method} ${pathname}`);
    }

    // Only GET/HEAD for static & media resources
    if (!['GET', 'HEAD'].includes(req.method)) {
      return fail(res, 405, 'Method not allowed');
    }

    // 3. Server-stored media files (/media/...)
    if (pathname.startsWith('/media/')) {
      const relMedia = pathname.slice('/media'.length);
      const isPublic = relMedia.startsWith('/public/');
      if (!isPublic) {
        const user = getOptionalUser(req);
        if (!user) return fail(res, 401, '访问私有媒体需要先登录');
      }
      const storageTarget = resolveSafe(MEDIA_DIR, relMedia);
      if (!storageTarget) return fail(res, 403, 'Forbidden');
      const cacheControl = isPublic ? 'public, max-age=86400' : 'private, no-store';
      if (await streamFile(req, res, storageTarget, { cacheControl })) return;

      // Fallback for bundled public default homepage media in public/media/public/...
      if (isPublic) {
        const bundledTarget = resolveSafe(PUBLIC_DIR, pathname);
        if (bundledTarget && (await streamFile(req, res, bundledTarget, { cacheControl }))) return;
      }
      return fail(res, 404, '媒体文件不存在');
    }

    // 4. Static frontend files (public/)
    if (await serveFrontend(req, res, pathname)) return;
    const staticTarget = resolveSafe(PUBLIC_DIR, pathname);
    if (!staticTarget) return fail(res, 403, 'Forbidden');
    const isImmutable = pathname.includes('-opt-') || pathname.startsWith('/src/vendor/');
    const cacheControl = isImmutable ? 'public, max-age=604800' : 'no-cache';
    if (await streamFile(req, res, staticTarget, { cacheControl })) return;
    return fail(res, 404, '文件不存在');
  } catch (err) {
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    if (err instanceof HttpError) {
      return fail(res, err.status, err.message, err.extraHeaders);
    }
    console.error('[server error]', req.method, req.url, err);
    return fail(res, 500, err?.message || '服务器内部错误');
  }
});

server.listen(PORT, HOST, () => {
  console.log(
    [
      `具身智能实验室 · 完整全栈服务已启动`,
      `  官网首页：http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/`,
      `  管理平台：http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/login/`,
      `  招新报名：http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/login/#register`,
      `  实时推送：http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/events`,
      `  数据库文件：${DB_PATH}`,
      `  媒体存储目录：${STORAGE_DIR}`,
      `  初始管理员账号：${INIT_ADMIN_USER}${SEED_DEMO ? '（已启用 SEED_DEMO 示例数据）' : '（纯净初始化数据库）'}`,
    ].join('\n'),
  );
});

function shutdown(sig) {
  console.log(`\n收到 ${sig}，正在安全关闭服务...`);
  closeAllSse();
  server.close(() => {
    closeDb();
    process.exit(0);
  });
  setTimeout(() => {
    closeDb();
    process.exit(0);
  }, 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
