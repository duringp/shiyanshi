import assert from 'node:assert/strict';

export async function performanceChecks(browser, base, check) {
  await check('入口打包、压缩协商、ETag 和官网内联配置', async () => {
    const login = await fetch(base + '/login/');
    const html = await login.text();
    const urls = [...html.matchAll(/"(\/src\/(?:entry|workspace)\.[a-f0-9]+\.(?:js|css))"/g)].map(
      (m) => m[1],
    );
    assert.equal(urls.length, 4);
    for (const path of urls) {
      const url = base + path;
      const r = await fetch(url, { headers: { 'Accept-Encoding': 'br' } });
      assert.equal(r.headers.get('content-encoding'), 'br');
      assert.match(r.headers.get('cache-control'), /immutable/);
      const text = await r.text();
      const gz = await fetch(url, { headers: { 'Accept-Encoding': 'br;q=0, gzip' } });
      assert.equal(gz.headers.get('content-encoding'), 'gzip');
      assert.ok(text === (await gz.text()));
      const head = await fetch(url, { method: 'HEAD', headers: { 'Accept-Encoding': 'identity' } });
      assert.equal(+head.headers.get('content-length'), Buffer.byteLength(text));
      const conditional = await fetch(url, { headers: { 'If-None-Match': r.headers.get('etag') } });
      assert.equal(conditional.status, 304);
    }
    const home = await (await fetch(base)).text();
    const inline = JSON.parse(home.match(/id="hp-bootstrap">([\s\S]*?)<\/script>/)[1]);
    const { data } = await (await fetch(base + '/api/homepage/public')).json();
    assert.deepEqual(inline, data);
  });

  const p = await browser.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.setDefaultTimeout(5000);
  try {
    await p.goto(base + '/login/');
    await p.fill('#username', 'teacher');
    await p.fill('#password', 'Lab@123456');
    await p.click('#login-form button[type=submit]');
    await p.waitForSelector('#content');
    await check('预取复用、缓存重验证与身份校验', async () => {
      const hits = [];
      p.on('request', (req) => {
        if (req.url() === base + '/api/news') hits.push(req.url());
      });
      await p.evaluate(() => {
        const link = document.querySelector('.sidebar [data-view="news"]');
        link.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      });
      await p.waitForFunction(() => _newsCache !== null);
      assert.equal(
        await p.evaluate(() => {
          go('news');
          return !!document.querySelector('.news-timeline');
        }),
        true,
      );
      assert.equal(hits.length, 1);
      await p.evaluate(() => {
        go('dashboard');
        UX.resources.news.at = 0;
        go('news');
      });
      await p.waitForFunction(() => UX.resources.news.status === 'ready');
      assert.equal(hits.length, 2);
      const invalid = await p.request.post(base + '/api/members/me/status', {
        headers: { 'X-Workspace-Owner': 'different-account' },
        data: { status: '忙碌' },
      });
      assert.equal(invalid.status(), 401);
      const response = await p.request.get(base + '/api/workspace', {
        headers: { 'Accept-Encoding': 'gzip' },
      });
      assert.equal(response.headers()['cache-control'], 'no-store');
      assert.equal(response.headers()['content-encoding'], 'gzip');
    });

    await check('状态立即反馈、失败保留草稿、重试成功和日志一致', async () => {
      await p.route(
        '**/api/members/me/status',
        (route) => route.fulfill({ status: 503, json: { message: '测试保存失败' } }),
        { times: 1 },
      );
      const result = await p.evaluate(() => {
        go('profile');
        statusForm();
        const before = me().baseStatus,
          next = before === '忙碌' ? '空闲' : '忙碌';
        document.querySelector('#f-status').value = next;
        document.querySelector('#f-note').value = '回滚验证';
        document.querySelector('#modal-form').requestSubmit();
        return { before, next, immediate: me().baseStatus, closed: !document.querySelector('#modal').open };
      });
      assert.equal(result.immediate, result.next);
      assert.ok(result.closed);
      await p.waitForSelector('#modal[open] #modal-error:not(:empty)');
      assert.equal(await p.evaluate(() => me().baseStatus), result.before);
      assert.equal(await p.inputValue('#f-note'), '回滚验证');
      await p.click('#modal-form button[type=submit]');
      await p.waitForFunction(() => statusSaving === null);
      assert.equal(
        await p.evaluate(async () => {
          const snapshot = await API.request('/workspace');
          return (
            db.logs[0].id === snapshot.logs[0].id &&
            snapshot.members.find((m) => m.id === sessionId).note === '回滚验证'
          );
        }),
        true,
      );
    });

    await check('意向和点赞失败回滚、重复点击去重与退出清理', async () => {
      let posts = 0;
      await p.route('**/api/**/interest', (route) => {
        posts++;
        return route.fulfill({ status: 503, json: { message: '模拟失败' } });
      });
      await p.route('**/api/forum/posts/*/reaction/like', (route) => {
        posts++;
        return route.fulfill({ status: 503, json: { message: '模拟失败' } });
      });
      const checks = await p.evaluate(async () => {
        const c = db.competitions[0],
          had = c.interestIds.includes(sessionId);
        const update = competitionSetInterest(c.id);
        const changed = c.interestIds.includes(sessionId) !== had;
        await competitionSetInterest(c.id);
        await update.catch(() => {});
        const reverted = c.interestIds.includes(sessionId) === had;
        const feed = await forumRequest('posts?feed=latest');
        FORUM.items = feed.items;
        const post = FORUM.items[0],
          count = post.likes,
          liked = post.liked;
        const like = forumLike(post.id);
        const pressed = post.liked !== liked;
        await forumLike(post.id);
        await like.catch(() => {});
        const rolledBack = post.likes === count && post.liked === liked;
        await API.logout();
        return [
          changed,
          reverted,
          pressed,
          rolledBack,
          !_newsCache && !Object.keys(UX.resources).length && !FORUM.items.length,
        ];
      });
      assert.deepEqual(checks, [true, true, true, true, true]);
      assert.equal(posts, 2);
      assert.deepEqual(errors, []);
    });
  } finally {
    await p.close();
  }
}
