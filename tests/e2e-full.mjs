import { performanceChecks } from './p0-p1.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME_PATH =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TEST_PORT = Number(process.env.TEST_PORT || 4288);
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

// Minimal valid 1x1 PNG bytes
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/api/health`);
      if (r.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server did not start on ${url} within ${timeoutMs}ms`);
}

function startServer(storageDir) {
  const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(TEST_PORT),
      STORAGE_DIR: storageDir,
      DB_PATH: path.join(storageDir, 'lab.sqlite'),
      SEED_DEMO: '0',
      INIT_ADMIN_USER: 'teacher',
      INIT_ADMIN_PASSWORD: 'Lab@123456',
      BASE_URL,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => (logs += d.toString()));
  child.stderr.on('data', (d) => (logs += d.toString()));
  return { child, getLogs: () => logs };
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      resolve();
    }, 4000);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

const tempStorage = await fsp.mkdtemp(path.join(os.tmpdir(), 'lab-e2e-'));
const originalHpBackup = await fsp.readFile(path.join(ROOT, 'public/data/homepage.json'), 'utf8');
let srv = startServer(tempStorage);
let browser;

const checks = [];
const pageErrors = [];
const badResponses = [];
const externalRequests = [];

async function check(name, fn) {
  try {
    await fn();
    checks.push({ name, passed: true });
    console.log('PASS', name);
  } catch (err) {
    checks.push({ name, passed: false, error: err?.stack || err?.message || String(err) });
    console.log('FAIL', name, '->', err?.message || err);
  }
}

try {
  await waitForServer(BASE_URL);
  await fsp.mkdir(path.join(ROOT, 'test-results'), { recursive: true });

  browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });

  const createTrackedContext = async (viewport = { width: 1440, height: 1000 }) => {
    const ctx = await browser.newContext({ viewport });
    await ctx.route('**/*', async (route) => {
      const u = route.request().url();
      if (!u.startsWith(BASE_URL) && !u.startsWith('data:') && !u.startsWith('blob:')) {
        externalRequests.push(u);
        return route.abort();
      }
      return route.continue();
    });
    return ctx;
  };

  const ctx = await createTrackedContext();
  const page = await ctx.newPage();
  let trackBadResponses = true;
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('response', (r) => {
    if (trackBadResponses && r.status() >= 400) {
      badResponses.push([r.status(), r.request().method(), r.url()]);
    }
  });

  // ── 1. Public Homepage & Media Range ──────────────────────────────────
  await check('官网首页加载、公开接口与媒体资源无报错', async () => {
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    assert.match(await page.title(), /具身智能/);
    await page.getByRole('heading', { name: '具身智能实验室', exact: true }).waitFor();
    const pubResp = await page.request.get(`${BASE_URL}/api/homepage/public`);
    assert.equal(pubResp.status(), 200);
    const pubJson = await pubResp.json();
    assert.equal(pubJson.data.recruit.state, 'open');
    await page.screenshot({ path: path.join(ROOT, 'test-results/home-desktop.png') });
  });

  await check('HTTP 206 视频分段请求（hero.mp4 & classroom.mp4）', async () => {
    for (const vp of ['/assets/video/hero.mp4', '/assets/video/classroom.mp4']) {
      const r = await page.request.get(`${BASE_URL}${vp}`, { headers: { Range: 'bytes=0-1023' } });
      assert.equal(r.status(), 206);
      assert.equal((await r.body()).length, 1024);
    }
  });

  await check('手机端官网无横向溢出', async () => {
    const mCtx = await createTrackedContext({ width: 390, height: 844 });
    const mPage = await mCtx.newPage();
    await mPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await mPage.waitForTimeout(600);
    assert.ok(await mPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await mPage.screenshot({ path: path.join(ROOT, 'test-results/home-mobile.png') });
    await mCtx.close();
  });

  // ── 2. Auth, RSA-OAEP & All 29 Routes Smoke Test ──────────────────────
  await check('登录页渲染、RSA公钥接口与错误密码拒绝', async () => {
    trackBadResponses = false;
    await page.goto(`${BASE_URL}/login/`, { waitUntil: 'networkidle' });
    const pub = await (await page.request.get(`${BASE_URL}/api/auth/pubkey`)).json();
    assert.match(pub.data.publicKey, /BEGIN PUBLIC KEY/);
    await page.locator('#username').fill('teacher');
    await page.locator('#password').fill('wrong-password');
    await page.locator('#login-form button[type=submit]').click();
    await page.waitForTimeout(350);
    assert.match(await page.locator('#login-error').innerText(), /不正确/);
    trackBadResponses = true;
  });

  await check('管理员 RSA-OAEP 加密登录、动态工作区加载与 SSE 连通', async () => {
    await page.locator('#password').fill('Lab@123456');
    await page.locator('#login-form button[type=submit]').click();
    await page.waitForFunction(() => typeof me === 'function' && me()?.username === 'teacher', { timeout: 15000 });
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => CONFIG.mode), 'api');
    assert.equal(await page.evaluate(() => db.members.length), 1); // Clean DB: only initial admin!
    // Trigger pushStart and confirm SSE stream opens
    await page.evaluate(() => typeof pushStart === 'function' && pushStart());
    await page.waitForFunction(() => typeof pushAlive === 'function' && pushAlive() === true, { timeout: 8000 });
    await page.screenshot({ path: path.join(ROOT, 'test-results/admin-dashboard.png') });
  });

  const navRoutes = await page.evaluate(() =>
    NAV.filter((n) => !n.param).map((n) => ({ id: n.id, label: n.label })),
  );
  assert.ok(navRoutes.length >= 25, `Expected >=25 routes, got ${navRoutes.length}`);

  for (const r of navRoutes) {
    await check(`页面巡检：${r.label} (${r.id})`, async () => {
      const beforeErr = pageErrors.length;
      const beforeBad = badResponses.length;
      await page.evaluate((id) => go(id), r.id);
      await page.waitForTimeout(400);
      assert.equal(await page.evaluate(() => view), r.id);
      assert.equal(pageErrors.length, beforeErr, pageErrors.slice(beforeErr).join('; '));
      assert.equal(badResponses.length, beforeBad, JSON.stringify(badResponses.slice(beforeBad)));
      const textLen = await page.evaluate(() => document.querySelector('#content')?.innerText?.length || 0);
      assert.ok(textLen > 10, `Empty content on ${r.id}`);
      if (r.id === 'forum') await page.screenshot({ path: path.join(ROOT, 'test-results/admin-forum.png') });
      if (r.id === 'seats') await page.screenshot({ path: path.join(ROOT, 'test-results/admin-seats.png') });
      if (r.id === 'homepage') await page.screenshot({ path: path.join(ROOT, 'test-results/admin-homepage.png') });
    });
  }

  // ── 3. Members, Directory, Star, RBAC & Server-Side AuthZ ─────────────
  let qaMemberId;
  await check('新建成员、成员目录、成员主页、收藏与个人简介设置', async () => {
    qaMemberId = await page.evaluate(async () => {
      await API.mutate('/members', {
        name: '测试成员',
        number: '20260001',
        username: 'qa_member',
        role: 'member',
        group: '视觉组',
        direction: 'SLAM',
        contact: '13800001111',
        email: 'qa@lab.local',
        emailNotifications: true,
        password: await encryptPassword('Member@123'),
      });
      const m = db.members.find((x) => x.username === 'qa_member');
      const dir = await API.request('/members/directory');
      if (!dir.items.some((i) => i.id === m.id)) throw new Error('directory missing member');
      const hp = await API.request(`/members/${m.id}/homepage`);
      if (hp.name !== '测试成员') throw new Error('homepage mismatch');
      const star = await API.request(`/members/${m.id}/star`, { method: 'POST', body: JSON.stringify({ starred: true }) });
      if (!star.starred) throw new Error('star failed');
      await API.request('/members/me/homepage-settings', {
        method: 'POST',
        body: JSON.stringify({ bio: '实验室导师简介', skills: ['STM32', 'ROS2'], workIds: [] }),
      });
      return m.id;
    });
    assert.ok(qaMemberId);
  });

  // ── 4. Assets (Real Form Submission w/ name="id"!) & Photo Upload ─────
  await check('器材录入真实表单提交（验证 form.id 遮蔽修复）与器材照片上传至服务器', async () => {
    await page.evaluate(() => {
      go('assets');
      assetForm();
    });
    await page.locator('#modal [name="id"]').fill('EM-101');
    await page.locator('#modal [name="name"]').fill('大疆 Robomaster 电机');
    await page.locator('#modal [name="model"]').fill('M3508');
    await page.locator('#modal [name="location"]').fill('B柜-2层');
    await page.locator('#modal-form button[type=submit]').click();
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => asset('EM-101')?.status), '空闲');

    const imgUrl = await page.evaluate(async (pngB64) => {
      const bin = Uint8Array.from(atob(pngB64), (c) => c.charCodeAt(0));
      const fd = new FormData();
      fd.append('image', new File([bin], 'motor.png', { type: 'image/png' }));
      const r = await API.request('/assets/EM-101/image', { method: 'POST', body: fd });
      return r.image;
    }, TINY_PNG.toString('base64'));
    assert.match(imgUrl, /^\/media\/assets\//);
    const imgResp = await page.request.get(`${BASE_URL}${imgUrl}`);
    assert.equal(imgResp.status(), 200);
  });

  // ── 5. Multi-User Context: Loans State Machine, Leaves & RBAC 403 ─────
  const memberCtx = await createTrackedContext();
  const memberPage = await memberCtx.newPage();
  await memberPage.goto(`${BASE_URL}/login/`, { waitUntil: 'networkidle' });
  await memberPage.locator('#username').fill('qa_member');
  await memberPage.locator('#password').fill('Member@123');
  await memberPage.locator('#login-form button[type=submit]').click();
  await memberPage.waitForFunction(() => typeof me === 'function' && me()?.username === 'qa_member', { timeout: 15000 });

  await check('普通成员服务端 RBAC 拦截（拒绝访问权限矩阵/主页管理/邮件配置）', async () => {
    const blocked = await memberPage.evaluate(async () => {
      const out = [];
      for (const p of ['/permissions/meta', '/homepage', '/email/config']) {
        try {
          await API.request(p);
          out.push(false);
        } catch (e) {
          out.push(e.status === 403);
        }
      }
      return out;
    });
    assert.deepEqual(blocked, [true, true, true]);
  });

  await check('借用完整状态机（成员申请→老师审批→发放→归还申请→验收）及请假销假', async () => {
    const loanId = await memberPage.evaluate(async () => {
      const due = new Date(Date.now() + 3 * 86400000).toISOString();
      const r = await API.request('/loans', {
        method: 'POST',
        body: JSON.stringify({ assetIds: ['EM-101'], due, project: '视觉云台', purpose: '联调测试' }),
      });
      return r.id;
    });
    await page.evaluate(async (id) => {
      await API.mutate(`/loans/${id}/review`, { decision: 'approve', opinion: '同意借用' });
      await API.mutate(`/loans/${id}/issue`, {});
    }, loanId);
    assert.equal(await page.evaluate(() => assetStatus(asset('EM-101'))), '使用中');

    await memberPage.evaluate(async (id) => {
      await API.mutate(`/loans/${id}/request-return`, {});
    }, loanId);
    await page.evaluate(async (id) => {
      await API.mutate(`/loans/${id}/receive`, { damagedIds: [], note: '完好归还' });
    }, loanId);
    assert.equal(await page.evaluate((id) => getLoan(id).status, loanId), '已归还');
    assert.equal(await page.evaluate(() => assetStatus(asset('EM-101'))), '空闲');

    // Leave create -> approve -> revert
    await memberPage.evaluate(async () => {
      await API.mutate('/leaves', {
        start: new Date(Date.now() + 3600000).toISOString(),
        end: new Date(Date.now() + 7200000).toISOString(),
        reason: '参加答辩',
      });
    });
    await page.evaluate(async () => {
      await API.load();
      const lv = db.leaves[0];
      await API.mutate(`/leaves/${lv.id}/review`, { decision: 'approve', opinion: '准假' });
    });
    await memberPage.evaluate(async () => {
      await API.load();
      await API.mutate(`/leaves/${db.leaves[0].id}/revert`, {});
    });
    assert.equal(await memberPage.evaluate(() => db.leaves[0].status), '已销假');
  });

  // ── 6. Competitions, Tasks & Levels ───────────────────────────────────
  await check('比赛创建/参赛意向 + 任务创建/附件/提交/验收 + 关卡创建/提交/审核', async () => {
    await page.evaluate(async (mid) => {
      const startDate = new Date(Date.now() + 30 * 86400000);
      const endDate = new Date(Date.now() + 34 * 86400000);
      const year = startDate.getUTCFullYear();
      const ym = startDate.toISOString().slice(0, 7);
      const ymd = startDate.toISOString().slice(0, 10);
      await API.mutate('/competitions', {
        name: `${year} 全国大学生电子设计竞赛`,
        organizer: '教育部',
        level: '国家级',
        seasonYear: year,
        start: startDate.toISOString(),
        end: endDate.toISOString(),
        location: '线上+线下',
        requirements: '3人一队',
        scheduleWindows: [{ from: ym, to: ym, label: '备赛期', kind: 'confirmed' }],
        stages: [{ title: '正式开赛', at: ymd, description: '四天三夜', opening: true }],
      });
      const compId = db.competitions[0].id;
      await API.mutate(`/competitions/${compId}/interest`, { interested: true });

      const t = await API.request('/tasks', {
        method: 'POST',
        body: JSON.stringify({ title: 'IMU 滤波驱动', description: '卡尔曼滤波实现', priority: 'high', assigneeId: mid, status: 'todo' }),
      });
      await API.load();
      const lv1 = await API.request('/levels/create', {
        method: 'POST',
        body: JSON.stringify({ title: 'PWM 呼吸灯', chain: '嵌入式', chapter: '基础', scoreLimit: 100, status: 'open', description: 'PWM输出测试' }),
      });
      const lv2 = await API.request('/levels/create', {
        method: 'POST',
        body: JSON.stringify({ title: 'PID 电机调速', chain: '嵌入式', chapter: '进阶', scoreLimit: 100, status: 'open', description: '闭环PID', linkTo: lv1.id }),
      });
      return { compId, taskId: t.id, lv1: lv1.id, lv2: lv2.id };
    }, qaMemberId);

    // Member submits task & level with file
    await memberPage.evaluate(async (pngB64) => {
      await API.load();
      const bin = Uint8Array.from(atob(pngB64), (c) => c.charCodeAt(0));
      const tid = db.tasks[0].id;
      const fdT = new FormData();
      fdT.append('submission', '已完成卡尔曼滤波驱动并测试通过');
      fdT.append('file', new File([bin], 'wave.png', { type: 'image/png' }));
      await API.request(`/tasks/${tid}/submit`, { method: 'POST', body: fdT });

      const lid = db.levels[0].id;
      const fdL = new FormData();
      fdL.append('note', 'PWM 实测波形');
      fdL.append('file', new File([bin], 'led.png', { type: 'image/png' }));
      await API.request(`/levels/${lid}/submit`, { method: 'POST', body: fdL });
    }, TINY_PNG.toString('base64'));

    // Teacher reviews task & level
    const reviewOk = await page.evaluate(async (mid) => {
      await API.load();
      const tid = db.tasks[0].id;
      await API.request(`/tasks/${tid}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'approve', opinion: '完成度高', score: 5 }),
      });
      const detail = await API.request(`/tasks/${tid}/detail`);
      const lid = db.levels[0].id;
      await API.request(`/levels/${lid}/review`, {
        method: 'POST',
        body: JSON.stringify({ memberId: mid, decision: 'pass', score: 96, featured: true, opinion: '波形平滑', recordId: '' }),
      });
      const prog = await API.request('/levels/progress?compact=1');
      const prof = await API.request(`/levels/member/${mid}/profile`);
      return detail.task.status === 'done' && prog.items.length >= 1 && prof.passCount === 1 && prof.firstPassCount === 1;
    }, qaMemberId);
    assert.equal(reviewOk, true);
  });

  // ── 7. Dynamic QR Check-in, Seats & Live SSE Chat Push ────────────────
  await check('动态二维码生成、打卡传图、入座与跨浏览器 SSE 实时推送', async () => {
    // Prepare memberPage to listen for SSE chat.new
    await memberPage.evaluate(() => {
      window.__sseReceived = [];
      pushOn('chat.new', (ev) => window.__sseReceived.push(ev.message.text));
      pushStart();
    });
    await memberPage.waitForFunction(() => pushAlive() === true, { timeout: 8000 });

    const qrInfo = await page.evaluate(async () => await API.request('/checkins/code'));
    assert.match(qrInfo.code, /^[A-Z0-9]{8}$/);
    assert.match(qrInfo.qr, /^data:image\/svg\+xml;base64,/);
    assert.ok(qrInfo.secondsLeft > 0);

    await memberPage.evaluate(async ({ code, pngB64 }) => {
      const st = await API.request('/checkins/scan-status', { method: 'POST', body: JSON.stringify({ code }) });
      if (st.remainingSeconds <= 0) throw new Error('scan-status invalid');
      const bin = Uint8Array.from(atob(pngB64), (c) => c.charCodeAt(0));
      const fd = new FormData();
      fd.append('code', code);
      fd.append('photo', new File([bin], 'checkin.png', { type: 'image/png' }));
      await API.request('/checkins', { method: 'POST', body: fd });
      await API.request('/seats/move', { method: 'POST', body: JSON.stringify({ row: 1, col: 1 }) });
      await API.mutate('/seats/status', { statusKey: 'debug', text: '调参中' });
      await API.mutate('/seats/bubble', { text: '有人带逻辑分析仪吗' });
    }, { code: qrInfo.code, pngB64: TINY_PNG.toString('base64') });

    // Teacher sends lobby chat -> memberPage MUST receive it via live SSE!
    await page.evaluate(async () => {
      await API.request('/seats/chat/send', { method: 'POST', body: JSON.stringify({ text: 'SSE实时推送验证成功', bubble: true }) });
    });
    await memberPage.waitForFunction(() => window.__sseReceived.includes('SSE实时推送验证成功'), { timeout: 6000 });

    // Sign out removes seat presence
    await memberPage.evaluate(async () => {
      await API.request('/checkins/signout', { method: 'POST' });
    });
    const layoutAfter = await page.evaluate(() => API.request('/seats/layout'));
    assert.equal(layoutAfter.presence.some((p) => p.memberId === qaMemberId), false);
  });

  // ── 8. Forum, Chunked Image Upload, Needs, Bookmarks, Digest ──────────
  await check('实验室社区（分片上传图片、发帖、评论回复、收藏夹、需求板、AI简报预览）', async () => {
    const forumResult = await page.evaluate(async (pngB64) => {
      const bin = Uint8Array.from(atob(pngB64), (c) => c.charCodeAt(0));
      const init = await API.request('/forum/uploads/init', {
        method: 'POST',
        body: JSON.stringify({ name: 'board.png', size: bin.length, forNeed: false }),
      });
      const form = new FormData();
      form.append('offset', '0');
      form.append('chunk', new Blob([bin]), 'chunk.bin');
      const chunkResp = await fetch(`/api/forum/uploads/${init.id}/chunk`, {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
      if (!chunkResp.ok) throw new Error('chunk upload failed');
      const done = await API.request(`/forum/uploads/${init.id}/complete`, { method: 'POST', body: '{}' });
      if (!/^\/media\/forum\//.test(done.url)) throw new Error('bad forum media url: ' + done.url);

      const post = await API.request('/forum/posts/create', {
        method: 'POST',
        body: JSON.stringify({
          title: 'STM32 CAN 总线经验总结',
          body: `![接线图](${done.url} "75%")\n\n\`\`\`mermaid\ngraph LR\nA-->B\n\`\`\``,
          category: '技术交流',
          tags: ['STM32', 'CAN'],
          state: 'published',
          visibleToAssess: true,
          mediaIds: [done.id],
        }),
      });
      const detail = await API.request(`/forum/posts/${post.id}`);
      const cmt = await API.request(`/forum/posts/${post.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: '写得很清晰！' }),
      });
      await API.request(`/forum/posts/${post.id}/reaction/like`, { method: 'POST', body: JSON.stringify({ enabled: true }) });

      // Bookmark & custom folder
      const fld = await API.request('/forum/bookmarks/folders', { method: 'POST', body: JSON.stringify({ name: '电赛干货' }) });
      await API.request(`/forum/bookmarks/${post.id}`, { method: 'POST', body: JSON.stringify({ folderId: fld.id, note: '必看' }) });
      const bms = await API.request('/forum/bookmarks?folder=' + fld.id);

      // Need board & AI digest preview
      const need = await API.request('/forum/needs/create', {
        method: 'POST',
        body: JSON.stringify({
          title: '申请添置示波器探头',
          body: '现有探头不足',
          kind: 'hardware',
          expected: '新增 4 根 100MHz 探头',
          includeInDigest: true,
          visibleToAssess: false,
        }),
      });
      await API.request(`/forum/needs/${need.id}/update`, { method: 'POST', body: JSON.stringify({ action: 'affect', enabled: true }) });
      const digestPreview = await API.request('/forum/need-digests', { method: 'POST', body: JSON.stringify({ action: 'preview', assess: false }) });

      return {
        hasImg: detail.html.includes(done.url) && detail.html.includes('title="75%"'),
        hasMermaid: detail.html.includes('language-mermaid'),
        cmtId: cmt.id,
        bmCount: bms.total,
        digestOk: digestPreview.html.includes(need.id),
        mediaUrl: done.url,
      };
    }, TINY_PNG.toString('base64'));
    assert.equal(forumResult.hasImg, true);
    assert.equal(forumResult.hasMermaid, true);
    assert.equal(forumResult.bmCount, 1);
    assert.equal(forumResult.digestOk, true);
    assert.equal((await page.request.get(`${BASE_URL}${forumResult.mediaUrl}`)).status(), 200);
  });

  // ── 9. Recruit Register, Confirm, Extend, Decide, Cycles ──────────────
  await check('招新报名注册、发板、延期、通过转正与批次管理', async () => {
    const r = await page.evaluate(async () => {
      const reg = await API.request('/recruit/register', {
        method: 'POST',
        body: JSON.stringify({
          name: '新生甲',
          number: '20269999',
          className: '智能2601',
          gender: '男',
          username: 'qa_recruit',
          contact: '13900001111',
          email: 'newbie@lab.local',
          direction: '无人机',
          password: await encryptPassword('Newbie@123'),
        }),
      });
      await API.load();
      const assess = db.assessments.find((a) => a.memberId === reg.id);
      await API.request(`/recruit/${assess.id}/confirm`, { method: 'POST', body: JSON.stringify({ deviceNote: 'F103开发板', deviceLoan: '' }) });
      await API.request(`/recruit/${assess.id}/extend`, { method: 'POST', body: JSON.stringify({ minutes: 120 }) });
      await API.request(`/recruit/${assess.id}/decide`, { method: 'POST', body: JSON.stringify({ decision: 'pass', grade: '一档', opinion: '表现优秀' }) });
      await API.load();
      const m = db.members.find((x) => x.id === reg.id);
      const cycles = await API.request('/recruit/cycles');
      return { role: m.role, cycleTotal: cycles.current.stats.total, passed: cycles.current.stats.passed };
    });
    assert.equal(r.role, 'member');
    assert.equal(r.cycleTotal, 1);
    assert.equal(r.passed, 1);
  });

  // ── 10. Updates, Reminders, Announcements, Groups, Search, Agent, Tokens, Export
  await check('公告、小组、平台更新、登录提醒、全局搜索、智能体、令牌与导出全链路', async () => {
    const resObj = await page.evaluate(async (pngB64) => {
      await API.request('/groups/create', { method: 'POST', body: JSON.stringify({ name: '飞控研发组', capacity: 15, leaderId: 'm1', note: 'UAV' }) });
      await API.request('/announcements/create', { method: 'POST', body: JSON.stringify({ title: '实验室安全须知', content: '离开请断电', pinned: true, scope: 'all' }) });
      await API.request('/updates', { method: 'POST', body: JSON.stringify({ title: 'v2.0 全栈上线', body: '支持实时推送与SQLite存储', kind: 'feature', target: 'forum', scope: 'all', mode: 'now' }) });

      const bin = Uint8Array.from(atob(pngB64), (c) => c.charCodeAt(0));
      const rfd = new FormData();
      rfd.append('file', new File([bin], 'rem.png', { type: 'image/png' }));
      const remFile = await API.request('/reminders/admin/upload', { method: 'POST', body: rfd });
      await API.request('/reminders/admin', {
        method: 'POST',
        body: JSON.stringify({
          title: '欢迎 {姓名}',
          body: '请确认收到安全通知',
          kind: 'receipt',
          priority: 'important',
          all: true,
          mode: 'now',
          attachments: [remFile],
        }),
      });
      const claimed = await API.request('/reminders/claim', { method: 'POST', body: '{}' });
      if (claimed.items[0]) {
        await API.request(`/reminders/${claimed.items[0].id}/confirm`, { method: 'POST', body: '{}' });
      }

      // News + Global Search
      await API.request('/news/create', { method: 'POST', body: JSON.stringify({ title: '机器人竞赛获奖捷报', source: '官微', summary: '斩获省一等奖' }) });
      const srch = await API.request('/search?q=' + encodeURIComponent('实验室安全') + '&type=all&page=1');

      // Agent chat + confirm create task
      const chat = await API.request('/agent/chat', { method: 'POST', body: JSON.stringify({ message: '创建任务：整理示波器探头' }) });
      await API.request('/agent/confirm', { method: 'POST', body: JSON.stringify({ conversationId: chat.conversationId }) });

      // API Token + OpenAPI Bearer read
      const tok = await API.request('/tokens/create', { method: 'POST', body: JSON.stringify({ name: '自动化脚本', scopes: ['read:assets'] }) });
      const openResp = await fetch('/api/openapi/assets', { headers: { Authorization: `Bearer ${tok.token}` } });
      const openData = await openResp.json();

      // CSV export
      const expResp = await fetch('/api/export/assets', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ includePrivate: false }) });
      const csvText = await expResp.text();

      return {
        remUrlOk: /^\/media\/reminders\//.test(remFile.url),
        claimedCount: claimed.items.length,
        searchHits: srch.groups.announcement.items.length,
        agentPending: Boolean(chat.pendingOp),
        openAssets: openData.data.length,
        csvHasAsset: csvText.includes('EM-101'),
      };
    }, TINY_PNG.toString('base64'));
    assert.deepEqual(resObj, {
      remUrlOk: true,
      claimedCount: 1,
      searchHits: 1,
      agentPending: true,
      openAssets: 1,
      csvHasAsset: true,
    });
  });

  // ── 11. Homepage CMS Photo Upload, Live Public Update & Reset ─────────
  let uploadedHpUrl = '';
  await check('官网主页管理：文案修改、照片上传至服务器存储目录与恢复默认', async () => {
    uploadedHpUrl = await page.evaluate(async (pngB64) => {
      await API.request('/homepage/texts', { method: 'POST', body: JSON.stringify({ values: { 'hero.title': '自建服务器测试标题' } }) });
      const bin = Uint8Array.from(atob(pngB64), (c) => c.charCodeAt(0));
      const fd = new FormData();
      fd.append('key', 'join');
      fd.append('alt', '自建服务器实拍');
      fd.append('media', new File([bin], 'join-new.png', { type: 'image/png' }));
      fd.append('source', new File([bin], 'join-orig.png', { type: 'image/png' }));
      const up = await API.request('/homepage/images', { method: 'POST', body: fd });
      return up.url;
    }, TINY_PNG.toString('base64'));
    assert.match(uploadedHpUrl, /^\/media\/public\/homepage\//);

    const visitor = await browser.newPage();
    await visitor.goto(BASE_URL, { waitUntil: 'networkidle' });
    await visitor.getByRole('heading', { name: '自建服务器测试标题', exact: true }).waitFor();
    assert.equal((await visitor.request.get(`${BASE_URL}${uploadedHpUrl}`)).status(), 200);
    await visitor.close();

    // Verify permissions matrix, email config/rules, points rules/manual, and homepage reset
    const extraOk = await page.evaluate(async (mid) => {
      await API.request('/permissions/roles', { method: 'POST', body: JSON.stringify({ code: 'qa_role', name: '验收角色' }) });
      const meta = await API.request('/permissions/meta');
      const role = meta.roles.find((r) => r.code === 'qa_role');
      await API.request('/permissions/grant', {
        method: 'POST',
        body: JSON.stringify({ roles: [{ code: 'qa_role', revision: role.revision, permissions: ['page:workbench'] }] }),
      });
      await API.request('/email/config/save', {
        method: 'POST',
        body: JSON.stringify({ smtpHost: 'smtp.example.test', smtpPort: 465, smtpUser: 'lab@example.test', fromAddr: 'lab@example.test', useSsl: true, enabled: false, sendTest: false }),
      });
      const rules = await API.request('/email/rules');
      await API.request('/email/rules/save', { method: 'POST', body: JSON.stringify({ rules: [{ key: rules[0].key, enabled: true }] }) });
      const ptRules = await API.request('/points/rules');
      await API.request('/points/rules/save', { method: 'POST', body: JSON.stringify({ rules: ptRules }) });
      await API.request('/points/manual', { method: 'POST', body: JSON.stringify({ memberId: mid, points: 5, reason: 'E2E奖励' }) });
      const trend = await API.request(`/points/trend/${mid}`);
      const lb = await API.request('/points/leaderboard?period=all');
      return trend.total >= 5 && lb.ranking.length >= 1;
    }, qaMemberId);
    assert.equal(extraOk, true);
  });

  // ── 11b. Academic & Live Industry Hotspots Hub + RSS Sync + Share/SEO ──
  await check('官网学术成果与行业实时热点专区、RSS 同步、速读弹窗与分享 SEO', async () => {
    // Spin up a local mock RSS server so CI tests never depend on external internet
    const rssServer = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Embodied AI Test Feed</title>
          <item>
            <title>具身智能 VLA 模型端侧部署新进展 &amp; 开源基准发布</title>
            <link>https://example.org/embodied-vla-2026</link>
            <description><![CDATA[新一代视觉语言动作模型将端侧推理延迟降低至 18ms，开源仿真与真机测评工具链已上线。]]></description>
            <category>具身智能</category>
            <category>VLA</category>
            <pubDate>${new Date().toUTCString()}</pubDate>
          </item>
        </channel></rss>`);
    });
    await new Promise((resolve) => rssServer.listen(0, '127.0.0.1', resolve));
    const rssPort = rssServer.address().port;
    try {
      const adminRes = await page.evaluate(async (feedUrl) => {
        const achRes = await API.request('/homepage/achievements', {
          method: 'POST',
          body: JSON.stringify({
            achievements: [
              {
                id: 'ach-e2e-paper',
                kind: 'paper',
                title: '轻量级双目 SLAM 与四旋翼自主避障实测论文',
                venue: 'ICRA Workshop 2026',
                authors: '具身智能实验室团队',
                date: '2026-10',
                summary: '提出低功耗嵌入式视觉惯性里程计算法，在板载计算平台上实现 60Hz 闭环避障控制。',
                url: 'https://example.org/paper-slam',
                tags: ['SLAM', '无人机'],
                featured: true,
                visible: true,
              },
            ],
          }),
        });
        await API.request('/homepage/insights-config', {
          method: 'POST',
          body: JSON.stringify({
            insightsConfig: {
              autoPlay: true,
              intervalSec: 5,
              maxNews: 12,
              feeds: [{ id: 'feed-e2e', name: '具身前沿测试源', url: feedUrl, category: '行业热点', enabled: true }],
            },
            share: {
              title: '具身智能实验室 · 学术与热点专线',
              description: '实时掌握具身智能行业前沿动态与实验室最新科研成果。',
              keywords: '具身智能,行业热点,科研成果',
              ogImage: '/assets/img/hero.webp',
              siteName: '具身智能实验室',
            },
          }),
        });
        const syncRes = await API.request('/homepage/insights/sync', { method: 'POST', body: '{}' });
        return { achCount: achRes.achievements.length, syncAdded: syncRes.added, feedCount: syncRes.feedCount };
      }, `http://127.0.0.1:${rssPort}/feed.xml`);
      assert.equal(adminRes.achCount, 1);
      assert.equal(adminRes.feedCount, 1);
      assert.equal(adminRes.syncAdded, 1);

      // Verify SEO/Share HTML headers, sitemap, robots, RSS
      const [homeHtml, robotsTxt, sitemapXml, rssXml, insApi] = await Promise.all([
        fetch(BASE_URL).then((r) => r.text()),
        fetch(`${BASE_URL}/robots.txt`).then((r) => r.text()),
        fetch(`${BASE_URL}/sitemap.xml`).then((r) => r.text()),
        fetch(`${BASE_URL}/rss.xml`).then((r) => r.text()),
        fetch(`${BASE_URL}/api/homepage/insights`).then((r) => r.json()),
      ]);
      assert.match(homeHtml, /<title>具身智能实验室 · 学术与热点专线<\/title>/);
      assert.match(homeHtml, /property="og:site_name" content="具身智能实验室"/);
      assert.match(homeHtml, /name="twitter:card" content="summary_large_image"/);
      assert.match(homeHtml, /application\/ld\+json/);
      assert.match(robotsTxt, /Sitemap: .*\/sitemap\.xml/);
      assert.match(sitemapXml, /<urlset[\s\S]*\/rss\.xml/);
      assert.match(rssXml, /具身智能 VLA 模型端侧部署新进展/);
      assert.ok(insApi.data.news.some((n) => n.title.includes('VLA 模型端侧部署新进展')));

      // Verify interactive broadcast player, filter, search, reader modal & deep link
      const vCtx = await createTrackedContext();
      const vp = await vCtx.newPage();
      await vp.goto(BASE_URL, { waitUntil: 'networkidle' });
      await vp.locator('#insights').scrollIntoViewIfNeeded();
      await vp.waitForFunction(() => document.querySelectorAll('#insGrid .ins-card').length >= 2);
      const beforeTitle = await vp.locator('#insTickerTitle').textContent();
      await vp.locator('#insNext').click();
      await vp.waitForTimeout(200);
      const afterTitle = await vp.locator('#insTickerTitle').textContent();
      assert.notEqual(beforeTitle, afterTitle);
      await vp.locator('#insSearch').fill('SLAM');
      assert.equal(await vp.locator('#insGrid .ins-card').count(), 1);
      await vp.locator('#insGrid [data-ins-open]').first().click();
      await vp.waitForSelector('#insightReader[open]');
      assert.match(await vp.locator('#insReaderTitle').textContent(), /SLAM/);
      await vp.locator('#insReaderClose').click();
      assert.equal(await vp.locator('#insightReader[open]').count(), 0);
      await vp.screenshot({ path: path.join(ROOT, 'test-results/home-insights.png') });

      // Deep link directly opens the article reader modal (same-document hashchange + fresh navigation)
      await vp.goto(`${BASE_URL}/#insight=ach-e2e-paper`, { waitUntil: 'networkidle' });
      await vp.waitForSelector('#insightReader[open]');
      assert.match(await vp.locator('#insReaderTitle').textContent(), /轻量级双目 SLAM/);
      await vCtx.close();

      // Verify DeepSeek reserved API interfaces (status, fallback, mock DeepSeek /chat/completions test/save/brief/summarize/restore)
      const mockLlmServer = http.createServer(async (req, res) => {
        if (req.url === '/chat/completions' && req.method === 'POST') {
          let raw = '';
          for await (const ch of req) raw += ch;
          const body = JSON.parse(raw || '{}');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'cmpl-mock',
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: `DeepSeek(${body.model}) 速读提炼：端侧 VLA 推理压低至 18ms，双目 SLAM 实现 60Hz 闭环避障。`,
                  },
                },
              ],
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
      await new Promise((resolve) => mockLlmServer.listen(0, '127.0.0.1', resolve));
      const llmPort = mockLlmServer.address().port;
      try {
        const llmChecks = await page.evaluate(async (mockBase) => {
          const st0 = await API.request('/llm/status');
          const fbBrief = await API.request('/homepage/insights/ai-brief', { method: 'POST', body: '{}' });
          const prov0 = await API.request('/agent/provider');
          const testOk = await API.request('/agent/provider', {
            method: 'POST',
            body: JSON.stringify({ action: 'test', revision: prov0.revision, baseUrl: mockBase, model: 'deepseek-chat', apiKey: 'sk-test-key' }),
          });
          const saved = await API.request('/agent/provider', {
            method: 'POST',
            body: JSON.stringify({ action: 'save', revision: prov0.revision, baseUrl: mockBase, model: 'deepseek-chat', apiKey: 'sk-test-key' }),
          });
          const aiBrief = await API.request('/homepage/insights/ai-brief', { method: 'POST', body: JSON.stringify({ publish: true }) });
          const aiSum = await API.request('/homepage/insights/ai-summarize', {
            method: 'POST',
            body: JSON.stringify({ title: '测试论文', source: 'arXiv', summary: '原始摘要' }),
          });
          await API.request('/agent/provider', {
            method: 'POST',
            body: JSON.stringify({ action: 'restore', revision: saved.revision }),
          });
          return {
            hasCaps: Array.isArray(st0.capabilities) && st0.capabilities.includes('insights.brief'),
            fbMode: fbBrief.mode,
            testOk: Boolean(testOk.ok),
            savedKeySet: Boolean(saved.keySet),
            aiBriefMode: aiBrief.mode,
            aiBriefPublished: Boolean(aiBrief.publishedId),
            aiSumMode: aiSum.mode,
            aiSumHasText: aiSum.summary.includes('DeepSeek(deepseek-chat)'),
          };
        }, `http://127.0.0.1:${llmPort}`);
        assert.deepEqual(llmChecks, {
          hasCaps: true,
          fbMode: 'fallback',
          testOk: true,
          savedKeySet: true,
          aiBriefMode: 'llm',
          aiBriefPublished: true,
          aiSumMode: 'llm',
          aiSumHasText: true,
        });
      } finally {
        mockLlmServer.close();
      }

      // Verify mobile layout with new insights section has zero horizontal overflow
      const mvCtx = await createTrackedContext({ width: 390, height: 844 });
      const mvp = await mvCtx.newPage();
      await mvp.goto(BASE_URL, { waitUntil: 'networkidle' });
      await mvp.locator('#insights').scrollIntoViewIfNeeded();
      assert.ok(await mvp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await mvCtx.close();
    } finally {
      rssServer.close();
    }
  });

  // ── 12. Mobile Login Layout Check ─────────────────────────────────────
  await check('手机端登录页面无横向溢出', async () => {
    const mCtx = await createTrackedContext({ width: 390, height: 844 });
    const mPage = await mCtx.newPage();
    await mPage.goto(`${BASE_URL}/login/`, { waitUntil: 'networkidle' });
    await mPage.locator('#username').waitFor();
    assert.ok(await mPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await mPage.screenshot({ path: path.join(ROOT, 'test-results/mobile-login.png') });
    await mCtx.close();
  });

  await performanceChecks(browser, BASE_URL, check);
  await memberCtx.close();
  await ctx.close();

  // ── 13. Server Restart SQLite & Photo Disk Persistence Verification ───
  await check('服务重启后 SQLite 业务数据与上传照片完整持久化', async () => {
    await stopServer(srv.child);
    srv = startServer(tempStorage);
    await waitForServer(BASE_URL);

    // Uploaded homepage photo still served 200 after restart!
    const photoResp = await fetch(`${BASE_URL}${uploadedHpUrl}`);
    assert.equal(photoResp.status, 200);

    // Login again and verify SQLite records persisted across restart
    const ctx2 = await createTrackedContext();
    const p2 = await ctx2.newPage();
    await p2.goto(`${BASE_URL}/login/`, { waitUntil: 'networkidle' });
    await p2.locator('#username').fill('teacher');
    await p2.locator('#password').fill('Lab@123456');
    await p2.locator('#login-form button[type=submit]').click();
    await p2.waitForFunction(() => typeof me === 'function' && me()?.username === 'teacher', { timeout: 15000 });
    const persisted = await p2.evaluate(() => ({
      hasAsset: db.assets.some((a) => a.id === 'EM-101'),
      hasMember: db.members.some((m) => m.username === 'qa_member'),
      hasRecruit: db.members.some((m) => m.username === 'qa_recruit' && m.role === 'member'),
      hasComp: db.competitions.length >= 1,
      hasTask: db.tasks.some((t) => t.title === '整理示波器探头'),
      hasLevel: db.levels.length >= 2,
    }));
    assert.deepEqual(persisted, {
      hasAsset: true,
      hasMember: true,
      hasRecruit: true,
      hasComp: true,
      hasTask: true,
      hasLevel: true,
    });
    await ctx2.close();
  });

  await fsp.writeFile(
    path.join(ROOT, 'test-results/e2e-full.json'),
    JSON.stringify({ time: new Date().toISOString(), checks, pageErrors, badResponses, externalRequests }, null, 2),
  );

  const failed = checks.filter((c) => !c.passed);
  console.log(`\nSummary: ${checks.length - failed.length}/${checks.length} passed, ${pageErrors.length} pageErrors, ${badResponses.length} badResponses, ${externalRequests.length} externalRequests`);
  if (failed.length || pageErrors.length || badResponses.length || externalRequests.length) {
    if (pageErrors.length) console.log('PAGE ERRORS:', pageErrors);
    if (badResponses.length) console.log('BAD RESPONSES:', badResponses);
    if (externalRequests.length) console.log('EXTERNAL REQUESTS:', externalRequests);
    process.exitCode = 1;
  }
} finally {
  if (browser) await browser.close();
  await stopServer(srv.child);
  await fsp.writeFile(path.join(ROOT, 'public/data/homepage.json'), originalHpBackup);
  await fsp.rm(tempStorage, { recursive: true, force: true });
}
