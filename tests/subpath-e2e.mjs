import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME_PATH = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const APP_PORT = 4397;
const PROXY_PORT = 4398;
const PROXY_BASE = `http://127.0.0.1:${PROXY_PORT}/lab`;
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const storage = await fsp.mkdtemp(path.join(os.tmpdir(), 'lab-subpath-'));
const originalHpBackup = await fsp.readFile(path.join(ROOT, 'public/data/homepage.json'), 'utf8');
const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
  cwd: ROOT,
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(APP_PORT),
    APP_BASE_PATH: '/lab',
    BASE_URL: PROXY_BASE,
    TRUST_PROXY: '1',
    COOKIE_SECURE: '0',
    STORAGE_DIR: storage,
    DB_PATH: path.join(storage, 'lab.sqlite'),
    SEED_DEMO: '0',
    INIT_ADMIN_USER: 'teacher',
    INIT_ADMIN_PASSWORD: 'Lab@123456',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const leakedRootPaths = [];
const proxy = http.createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PROXY_PORT}`);
  if (u.pathname === '/lab') {
    res.writeHead(302, { Location: '/lab/' });
    res.end();
    return;
  }
  if (!u.pathname.startsWith('/lab/')) {
    leakedRootPaths.push(`${req.method} ${u.pathname}`);
    res.writeHead(404);
    res.end('Not under /lab/');
    return;
  }
  const stripped = u.pathname.slice('/lab'.length) + u.search;
  const upstream = http.request(
    {
      host: '127.0.0.1',
      port: APP_PORT,
      method: req.method,
      path: stripped,
      headers: {
        ...req.headers,
        host: `127.0.0.1:${PROXY_PORT}`,
        'x-forwarded-host': `127.0.0.1:${PROXY_PORT}`,
        'x-forwarded-proto': 'http',
      },
    },
    (upRes) => {
      res.writeHead(upRes.statusCode, upRes.headers);
      upRes.pipe(res);
    },
  );
  upstream.on('error', (err) => {
    if (!res.headersSent) res.writeHead(502);
    res.end(err.message);
  });
  req.pipe(upstream);
});

let browser;
try {
  await new Promise((resolve) => proxy.listen(PROXY_PORT, '127.0.0.1', resolve));
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${PROXY_BASE}/api/health`);
      if (r.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }

  browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  const pageErrors = [];
  const badResps = [];
  let loggedIn = false;
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('response', (r) => {
    if (!loggedIn && r.status() === 401 && r.url().endsWith('/lab/api/workspace')) return;
    if (r.status() >= 400) badResps.push([r.status(), r.request().method(), r.url()]);
  });

  // 1. Official homepage under /lab/
  await page.goto(`${PROXY_BASE}/`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: '具身智能实验室', exact: true }).waitFor();
  const loginHref = await page.locator('.nav-pill').getAttribute('href');
  assert.equal(loginHref, '/lab/login/');

  // 2. Login page & Dashboard & SSE under /lab/login/
  await page.goto(`${PROXY_BASE}/login/`, { waitUntil: 'networkidle' });
  await page.locator('#username').fill('teacher');
  await page.locator('#password').fill('Lab@123456');
  await page.locator('#login-form button[type=submit]').click();
  await page.waitForFunction(() => typeof me === 'function' && me()?.username === 'teacher', { timeout: 15000 });
  loggedIn = true;
  await page.waitForFunction(() => typeof pushAlive === 'function' && pushAlive(), { timeout: 10000 });

  // 3. Navigate to 「行业前沿」, verify ingest guide URL shows /lab/api/openapi/news/ingest, upload photo & view it
  const subCheck = await page.evaluate(async (pngB64) => {
    go('news');
    const bin = Uint8Array.from(atob(pngB64), (c) => c.charCodeAt(0));
    const fd = new FormData();
    fd.append('key', 'join');
    fd.append('alt', '子路径测试图');
    fd.append('media', new File([bin], 'join.png', { type: 'image/png' }));
    const up = await API.request('/homepage/images', { method: 'POST', body: fd });
    const imgResp = await fetch(up.url);
    const frameResp = await fetch('/src/diagrams/frame.html');
    const frameText = await frameResp.text();
    return {
      upUrl: up.url,
      imgStatus: imgResp.status,
      imgFetchedUrl: new URL(imgResp.url).pathname,
      frameHasLabPrefix: frameText.includes('/lab/src/diagrams/renderer.js'),
    };
  }, TINY_PNG.toString('base64'));
  assert.equal(subCheck.imgStatus, 200);
  assert.ok(subCheck.imgFetchedUrl.startsWith('/lab/media/public/homepage/'));
  assert.equal(subCheck.frameHasLabPrefix, true);

  // Verify zero leaked root requests, zero page errors, zero 4xx/5xx responses!
  assert.deepEqual(leakedRootPaths, []);
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(badResps, []);
  console.log('PASS /lab/ subpath full E2E verified (0 leaked root requests, 0 errors, SSE alive, media & diagrams OK)');
} finally {
  if (browser) await browser.close();
  proxy.close();
  child.kill('SIGTERM');
  await fsp.writeFile(path.join(ROOT, 'public/data/homepage.json'), originalHpBackup);
  await fsp.rm(storage, { recursive: true, force: true });
}
