'use strict';
// 行业前沿与学术热点中心（管理端内嵌 · 面向实验室全体成员）
// 支持：实时热点轮播、多分类筛选、关键词即时检索、弹窗沉浸速读、一键分享、
// 行业 RSS/Atom 多源同步（不限于学校消息），以及预留 DeepSeek API 一键生成快报与摘要。

let _newsCache = null;
let _newsMeta = null;
let _newsMetaLoading = false;
let _newsTab = 'all';
let _newsQuery = '';
let _newsIndex = 0;
let _newsLimit = 8;
let _newsPlaying = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let _newsHoverPause = false;
let _newsTimer = null;
let _newsReaderId = '';
let _newsFeedDraft = null;
let _newsSyncing = false;

const NEWS_SOURCE_LABEL = { manual: '外部收录', rss: 'RSS 订阅', crawler: '自动抓取', llm: 'DeepSeek AI' };
const NEWS_TABS = [
  ['all', '全部'],
  ['行业热点', '行业热点'],
  ['学术前沿', '学术前沿'],
  ['开源与技术', '开源与技术'],
  ['竞赛与赛事', '竞赛与赛事'],
  ['AI 快报', 'AI 快报'],
];

function _mockNews() {
  return [];
}

function newsHost(rawUrl) {
  try {
    return isHttpURL(rawUrl) ? new URL(rawUrl).hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

function newsReset() {
  clearInterval(_newsTimer);
  _newsTimer = null;
  _newsMeta = null;
  _newsMetaLoading = false;
  _newsTab = 'all';
  _newsQuery = '';
  _newsIndex = 0;
  _newsLimit = 8;
  _newsReaderId = '';
  _newsFeedDraft = null;
  _newsSyncing = false;
}

function ensureNews() {
  return uxResource(
    'news',
    () => (CONFIG.mode === 'api' ? API.request('/news') : _mockNews()),
    (data) => {
      _newsCache = Array.isArray(data) ? data : [];
    },
    { owner: 'news', cached: !!_newsCache },
  );
}

function ensureNewsMeta() {
  if (_newsMeta || _newsMetaLoading || CONFIG.mode !== 'api' || !me()) return;
  _newsMetaLoading = true;
  const gen = sessionGeneration;
  API.request('/news/meta')
    .then((meta) => {
      if (gen !== sessionGeneration) return;
      _newsMeta = meta;
      if (meta?.config?.autoPlay === false) _newsPlaying = false;
      if (view === 'news') render();
    })
    .catch(() => {})
    .finally(() => {
      if (gen === sessionGeneration) _newsMetaLoading = false;
    });
}

function newsRelTime(raw) {
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return '';
  const diffMin = Math.round((Date.now() - ms) / 60000);
  if (diffMin >= 0 && diffMin < 60) return `${diffMin || 1} 分钟前`;
  if (diffMin >= 60 && diffMin < 1440) return `${Math.floor(diffMin / 60)} 小时前`;
  if (diffMin >= 1440 && diffMin < 7 * 1440) return `${Math.floor(diffMin / 1440)} 天前`;
  return new Date(ms).toLocaleDateString('zh-CN');
}

function newsCatBadgeClass(cat) {
  if (cat === '学术前沿') return 'blue';
  if (cat === 'AI 快报') return 'purple';
  if (cat === '开源与技术') return 'green';
  if (cat === '竞赛与校园') return 'amber';
  return 'blue';
}

function newsFilteredList() {
  const list = Array.isArray(_newsCache) ? _newsCache : [];
  const q = _newsQuery.trim().toLowerCase();
  return list.filter((item) => {
    const cat = item.category || '行业热点';
    if (_newsTab !== 'all' && cat !== _newsTab) return false;
    if (!q) return true;
    const hay = [
      item.title,
      item.source,
      cat,
      item.authors,
      item.venue,
      item.summary,
      ...(Array.isArray(item.tags) ? item.tags : []),
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

function newsReadMin(text) {
  return Math.max(1, Math.ceil(String(text || '').trim().length / 320));
}

function newsScheduleTicker() {
  clearInterval(_newsTimer);
  _newsTimer = null;
  if (view !== 'news') return;
  const list = newsFilteredList();
  const modalOpen = Boolean(document.querySelector('#modal')?.open);
  const intervalSec = Math.max(3, Math.min(30, Number(_newsMeta?.config?.intervalSec || 6)));
  const ticker = document.getElementById('news-ticker');
  const bar = document.getElementById('news-ticker-bar');
  const active = _newsPlaying && !_newsHoverPause && !document.hidden && !modalOpen && list.length > 1;
  if (ticker) ticker.classList.toggle('is-paused', !_newsPlaying);
  if (bar) {
    bar.style.transition = 'none';
    bar.style.width = '0%';
    if (active && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      void bar.offsetWidth;
      bar.style.transition = `width ${intervalSec}s linear`;
      bar.style.width = '100%';
    }
  }
  if (active) {
    _newsTimer = setInterval(() => {
      if (view !== 'news' || document.hidden || document.querySelector('#modal')?.open) {
        clearInterval(_newsTimer);
        _newsTimer = null;
        return;
      }
      newsStepTicker(1);
    }, intervalSec * 1000);
  }
}

function newsPaintDynamic() {
  if (view !== 'news') return;
  const list = newsFilteredList();
  const host = document.getElementById('news-dynamic-host');
  if (!host) return;
  host.innerHTML = newsBodyHtml(list);
  newsScheduleTicker();
}

function newsStepTicker(delta) {
  const list = newsFilteredList();
  if (!list.length) return;
  _newsIndex = (_newsIndex + delta + list.length) % list.length;
  newsPaintDynamic();
}

function newsBodyHtml(list) {
  const canManage = can('action:news.manage');
  const all = Array.isArray(_newsCache) ? _newsCache : [];
  if (!list.length) {
    return `<div class="news-timeline"><div class="panel">${empty(
      _newsQuery || _newsTab !== 'all' ? '没有匹配的外部行业新闻或论文' : '暂无已抓取的外部行业资讯',
      _newsQuery || _newsTab !== 'all'
        ? btn('查看全部资讯', 'news-clear-filter')
        : canManage
          ? btn('一键启用推荐行业源并抓取', 'news-sync-all', 'primary') + btn('自动化爬虫接口说明', 'news-ingest-guide') + btn('手动录入链接', 'news-new')
          : btn('刷新动态', 'news-refresh'),
    )}</div></div>`;
  }

  _newsIndex = ((_newsIndex % list.length) + list.length) % list.length;
  const cur = list[_newsIndex];
  const curHost = newsHost(cur.url);
  const pad = (n) => String(n).padStart(2, '0');
  const lastSync = _newsMeta?.lastSync?.syncedAt;
  const syncLabel = lastSync ? `同步于 ${newsRelTime(lastSync)}` : '全网真实资讯';
  const curTags = (cur.tags || []).slice(0, 5).map((t) => `<span class="news-tag">${esc(t)}</span>`).join('');

  const tickerHtml = `<div class="news-ticker${_newsPlaying ? '' : ' is-paused'}" id="news-ticker" role="region" aria-label="行业实时热点播报">
    <div class="news-ticker-live"><span class="news-live-dot" aria-hidden="true"></span><span>实时播报</span><span class="muted" style="font-weight:400">${esc(syncLabel)}</span></div>
    <button type="button" class="news-ticker-main" data-action="news-read" data-id="${esc(cur.id)}">
      <span class="badge ${newsCatBadgeClass(cur.category)}">${esc(cur.category || '行业热点')}</span>
      <span class="news-ticker-title" id="news-ticker-title">${esc(cur.title)}</span>
      <span class="news-ticker-meta">${esc([cur.source || curHost, cur.authors, newsRelTime(cur.publishedAt)].filter(Boolean).join(' · '))}</span>
    </button>
    <div class="news-ticker-ctrl">
      <span class="news-ticker-count">${pad(_newsIndex + 1)} / ${pad(list.length)}</span>
      <button type="button" class="btn small" data-action="news-prev" aria-label="上一条">‹</button>
      <button type="button" class="btn small" data-action="news-play-toggle" aria-pressed="${_newsPlaying}" aria-label="${_newsPlaying ? '暂停自动播报' : '恢复自动播报'}">${_newsPlaying ? '暂停' : '播报'}</button>
      <button type="button" class="btn small" data-action="news-next" aria-label="下一条">›</button>
      ${isHttpURL(cur.url) ? `<a class="btn small primary" href="${esc(cur.url)}" target="_blank" rel="noopener noreferrer">原文 ↗</a>` : `<button type="button" class="btn small primary" data-action="news-read" data-id="${esc(cur.id)}">速读</button>`}
    </div>
    <div class="news-ticker-progress" aria-hidden="true"><span id="news-ticker-bar"></span></div>
  </div>`;

  const spotlightHtml = `<article class="news-spotlight">
    <div>
      <div class="news-spotlight-meta">
        <span class="badge ${newsCatBadgeClass(cur.category)}">${esc(cur.category || '行业热点')}</span>
        ${cur.pinned ? '<span class="badge amber">置顶</span>' : ''}
        <span>${esc(cur.source || curHost || NEWS_SOURCE_LABEL[cur.fetchSource] || '外部来源')}</span>
        ${cur.authors ? `<span>作者：${esc(cur.authors)}</span>` : ''}
        <span>${esc(newsRelTime(cur.publishedAt))}</span>
        <span>约 ${newsReadMin(cur.summary || cur.title)} 分钟速读</span>
      </div>
      <h3>${isHttpURL(cur.url) ? `<a href="${esc(cur.url)}" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:none">${esc(cur.title)} ↗</a>` : esc(cur.title)}</h3>
      <p>${esc(cur.summary || '点击「跳转原文」直达原始出处阅读完整内容。')}</p>
    </div>
    <div class="news-spotlight-side">
      <div class="news-spotlight-info">
        <div><strong>原始媒体：</strong>${esc(cur.source || curHost || '外部站点')}</div>
        ${cur.authors ? `<div><strong>原作者：</strong>${esc(cur.authors)}</div>` : ''}
        ${curHost ? `<div><strong>出处域名：</strong><span class="mono">${esc(curHost)}</span></div>` : ''}
        <div><strong>抓取方式：</strong>${esc(NEWS_SOURCE_LABEL[cur.fetchSource] || '自动抓取')}</div>
        ${curTags ? `<div class="news-tags">${curTags}</div>` : ''}
      </div>
      <div class="news-spotlight-actions">
        ${isHttpURL(cur.url) ? `<a class="btn small primary" href="${esc(cur.url)}" target="_blank" rel="noopener noreferrer">跳转原文 ↗</a>` : ''}
        ${btn('站内速读', 'news-read', isHttpURL(cur.url) ? 'small' : 'primary small', `data-id="${esc(cur.id)}"`)}
        ${btn('复制分享', 'news-share', 'small', `data-id="${esc(cur.id)}"`)}
      </div>
    </div>
  </article>`;

  const visible = list.slice(0, _newsLimit);
  const cardsHtml = visible
    .map((n) => {
      const host = newsHost(n.url);
      const tags = (n.tags || []).slice(0, 3).map((t) => `<span class="news-tag">${esc(t)}</span>`).join('');
      const activeCls = n.id === cur.id ? ' is-active' : '';
      const srcBadgeCls = n.fetchSource === 'rss' ? 'blue' : n.fetchSource === 'crawler' ? 'green' : n.fetchSource === 'llm' ? 'purple' : 'blue';
      return `<article class="news-card${activeCls}" data-news-id="${esc(n.id)}">
        <div class="news-head">
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <span class="badge ${newsCatBadgeClass(n.category)}">${esc(n.category || '行业热点')}</span>
            <span class="badge ${srcBadgeCls}">${esc(NEWS_SOURCE_LABEL[n.fetchSource] || '自动抓取')}</span>
            ${n.pinned ? '<span class="badge amber">置顶</span>' : ''}
            <span class="muted small">${esc([n.source || host, n.authors].filter(Boolean).join(' · '))}</span>
          </div>
          ${canManage ? `<details class="news-actions"><summary aria-label="更多操作 · ${esc(n.title)}">管理</summary>
            ${recordButton(n.pinned ? '取消置顶' : '置顶播报', 'news-pin', n.id)}
            ${recordButton('AI 提炼摘要', 'news-ai-sum', n.id)}
            ${recordButton('删除', 'news-delete', n.id)}
          </details>` : ''}
        </div>
        <h3>${isHttpURL(n.url) ? `<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>` : `<button type="button" class="news-card-title-btn" data-action="news-read" data-id="${esc(n.id)}">${esc(n.title)}</button>`}</h3>
        ${n.summary ? `<p class="muted news-summary">${esc(n.summary)}</p>` : ''}
        <div class="news-card-foot">
          <div class="news-tags">${tags || (host ? `<span class="muted small mono">${esc(host)}</span>` : `<span class="muted small">${esc(newsRelTime(n.publishedAt))}</span>`)}</div>
          <div class="news-card-ops">
            <time class="muted small" style="margin:0">${esc(newsRelTime(n.publishedAt))}</time>
            <button type="button" class="news-text-link muted-link" data-action="news-read" data-id="${esc(n.id)}">速读</button>
            ${isHttpURL(n.url) ? `<a class="news-text-link" href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">跳转原文 ↗</a>` : ''}
            <button type="button" class="news-text-link muted-link" data-action="news-share" data-id="${esc(n.id)}">分享</button>
          </div>
        </div>
      </article>`;
    })
    .join('');

  const remain = list.length - visible.length;
  const moreHtml = remain > 0
    ? `<div style="display:flex;justify-content:center;margin-top:8px">${btn(`展开更多资讯（还有 ${remain} 条）`, 'news-more')}</div>`
    : '';

  const llm = _newsMeta?.llmStatus;
  const activeFeeds = (_newsMeta?.config?.feeds || []).filter((f) => f.enabled).length + Number(_newsMeta?.envFeedCount || 0);
  const llmText = !llm
    ? '读取状态中…'
    : llm.canConfigure
      ? llm.keySet
        ? `已接入 (${esc(llm.model)}，全员共享额度)`
        : `已预留接口 (${esc(llm.model)}，管理员可点右上角配置)`
      : llm.keySet
        ? '已由实验室统一接入（可直接速读）'
        : '待系统管理员统一配置';
  const statusStrip = `<div class="news-status-strip">
    <span>共收录 <strong>${all.length}</strong> 条真实外部资讯 · 当前已启用 <strong>${activeFeeds}</strong> 个实时行业 RSS 源</span>
    <span>AI 速读服务：<strong>${llmText}</strong></span>
  </div>`;

  return `${tickerHtml}${spotlightHtml}<section class="panel" style="padding:16px"><div class="news-timeline"><div class="news-grid">${cardsHtml}</div>${moreHtml}</div></section>${statusStrip}`;
}

function newsPage() {
  ensureNews();
  ensureNewsMeta();
  if (uxResourceError('news')) return heading('行业前沿与实时热点', '') + uxResourceError('news');
  const canManage = can('action:news.manage');
  const deepSeekBtn = canManage && typeof deepSeekConfigButton === 'function' ? deepSeekConfigButton() : '';
  const actions = canManage
    ? btn(`${icon('refresh')} ${_newsSyncing ? '抓取中…' : '抓取行业源'}`, 'news-sync', 'primary') +
      btn('订阅源设置', 'news-config') +
      btn('自动化抓取接口', 'news-ingest-guide') +
      btn(`${icon('plus')} 录入链接`, 'news-new') +
      btn('AI 行业快报', 'news-ai-brief') +
      deepSeekBtn +
      btn(`${icon('refresh')} 刷新`, 'news-refresh')
    : btn(`${icon('refresh')} 刷新`, 'news-refresh');

  const head = heading(
    '行业前沿与实时热点',
    '仅收录真实外部行业新闻、论文与开源帖子（每条均带原文跳转链接），支持 RSS 自动同步与外部爬虫自动化写入。',
    actions,
    'INSIGHTS / 行业前沿',
  );

  if (!_newsCache) {
    return `${head}<section class="panel"><div class="empty">${icon('clock')}加载中…</div></section>`;
  }

  const all = _newsCache;
  const tabsHtml = NEWS_TABS.map(([key, label]) => {
    const count = key === 'all' ? all.length : all.filter((n) => (n.category || '行业热点') === key).length;
    return `<button type="button" class="news-tab${_newsTab === key ? ' active' : ''}" data-action="news-tab" data-id="${esc(key)}">${esc(label)} <span>${count}</span></button>`;
  }).join('');

  const toolbarHtml = `<div class="news-toolbar">
    <div class="news-tabs" role="tablist" aria-label="资讯分类">${tabsHtml}</div>
    <label class="news-search-box">${icon('search')}<input id="news-search-input" type="search" value="${esc(_newsQuery)}" placeholder="搜索行业新闻、论文、来源或关键词…" autocomplete="off" aria-label="筛选行业前沿资讯"></label>
  </div>`;

  const list = newsFilteredList();
  setTimeout(newsScheduleTicker, 0);
  return `<div class="page-fit news-hub">${head}${toolbarHtml}<div id="news-dynamic-host">${newsBodyHtml(list)}</div></div>`;
}

function newsOpenReader(id) {
  const list = newsFilteredList();
  const pool = list.length ? list : _newsCache || [];
  let idx = pool.findIndex((n) => n.id === id);
  if (idx < 0) return;
  _newsReaderId = id;
  if (list.length) _newsIndex = Math.max(0, list.findIndex((n) => n.id === id));
  const item = pool[idx];
  const paras = String(item.summary || '该条资讯暂无展开摘要，请点击「访问原文」阅读完整内容。')
    .split(/\r?\n+/)
    .filter(Boolean)
    .map((p) => `<p>${esc(p)}</p>`)
    .join('');
  const tags = (item.tags || []).map((t) => `<span class="news-tag">${esc(t)}</span>`).join('');
  const canManage = can('action:news.manage');

  modal(
    esc(item.title),
    `<div class="news-reader-meta">
      <span class="badge ${newsCatBadgeClass(item.category)}">${esc(item.category || '行业热点')}</span>
      <span>${esc(item.source || NEWS_SOURCE_LABEL[item.fetchSource] || '行业资讯')}</span>
      ${item.authors ? `<span>作者：${esc(item.authors)}</span>` : ''}
      ${item.venue ? `<span>载体：${esc(item.venue)}</span>` : ''}
      <span>发布：${esc(fmt(item.publishedAt, true))}</span>
      <span>第 ${idx + 1} / ${pool.length} 条 · 约 ${newsReadMin(item.summary || item.title)} 分钟速读</span>
    </div>
    <div class="news-reader-body" id="news-reader-body">${paras}</div>
    ${tags ? `<div class="news-tags" style="margin-top:12px">${tags}</div>` : ''}
    <div class="news-reader-foot">
      <div class="row" style="gap:6px">
        ${btn('‹ 上一篇', 'news-reader-prev', 'small')}
        ${btn('下一篇 ›', 'news-reader-next', 'small')}
        ${btn('复制分享摘要', 'news-share', 'small', `data-id="${esc(item.id)}"`)}
        ${btn('AI 速读提炼', 'news-reader-ai', 'small', `data-id="${esc(item.id)}"`)}
      </div>
      <div class="row" style="gap:8px">
        ${canManage ? btn(item.pinned ? '取消置顶' : '置顶播报', 'news-pin', 'small', `data-id="${esc(item.id)}"`) : ''}
        ${isHttpURL(item.url) ? `<a class="btn small primary" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">阅读原文 ↗</a>` : ''}
      </div>
    </div>`,
    '',
  );
  const dlg = document.querySelector('#modal');
  if (dlg) {
    dlg.addEventListener('close', () => {
      _newsReaderId = '';
      newsScheduleTicker();
    }, { once: true });
  }
  newsScheduleTicker();
}

function newsCopyShare(id) {
  const item = (_newsCache || []).find((n) => n.id === id);
  if (!item) return;
  const text = [
    `【${item.category || '行业前沿'}】${item.title}`,
    item.source ? `来源：${item.source}` : '',
    item.summary ? item.summary.slice(0, 180) : '',
    isHttpURL(item.url) ? `原文链接：${item.url}` : `站内直达：${location.origin}${window.__APP_BASE__ || ''}/login/#news`,
  ]
    .filter(Boolean)
    .join('\n');
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(() => toast('已复制资讯摘要，可直接粘贴到实验室群分享'))
      .catch(() => toast('复制失败，请手动复制', true));
  } else {
    toast('当前环境不支持自动剪贴板，请手动复制', true);
  }
}

function newsNew() {
  modal(
    '录入真实外部资讯链接',
    `<div class="form-grid">
      ${field('文章标题 *', 'title', '', 160)}
      ${field('原文跳转链接 *', 'url', '', 'url', 'required placeholder="https://..."')}
      ${selectField('分类', 'category', ['行业热点', '学术前沿', '开源与技术', '竞赛与赛事', 'AI 快报'], '行业热点')}
      ${field('来源媒体 / 站点', 'source', '', 40, 'placeholder="例如：量子位、IEEE Spectrum、arXiv"')}
      ${field('原作者（可选）', 'authors', '', 80, 'placeholder="原文章作者或论文第一作者"')}
      ${field('关键词（逗号分隔）', 'tags', '', 80)}
      ${field('发布时间', 'publishedAt', inputDate(Date.now()), 'datetime-local')}
    </div>
    <div style="margin-top:10px"><label class="small"><input type="checkbox" name="pinned" value="1"> 置顶到顶部播报条优先展示</label></div>
    <div class="field" style="margin-top:12px"><label>文章摘要</label><textarea name="summary" maxlength="2000" style="min-height:110px" placeholder="粘贴原文导语或摘要，方便成员先速读再点链接跳原文…"></textarea></div>`,
    '保存资讯',
    async (f) => {
      const d = {
        title: f.get('title').trim(),
        category: f.get('category') || '行业热点',
        source: f.get('source').trim(),
        authors: f.get('authors').trim(),
        tags: f.get('tags').trim(),
        url: f.get('url').trim(),
        summary: f.get('summary').trim(),
        pinned: f.get('pinned') === '1',
        publishedAt: f.get('publishedAt') ? new Date(f.get('publishedAt')).toISOString() : '',
      };
      requirePermission(d.title, '请填写文章标题');
      requirePermission(isHttpURL(d.url), '请填写有效的原文跳转链接（必须以 http:// 或 https:// 开头）');
      await API.request('/news/create', { method: 'POST', body: JSON.stringify(d) });
      _newsCache = null;
      document.querySelector('#modal')?.close();
      render();
      toast('真实外部资讯已收录');
    },
  );
}

function newsIngestGuide() {
  const base = `${location.origin}${window.__APP_BASE__ || ''}`;
  const endpoint = `${base}/api/openapi/news/ingest`;
  const listEndpoint = `${base}/api/openapi/news`;
  const sample = JSON.stringify(
    {
      items: [
        {
          title: '抓取到的真实文章标题',
          url: 'https://example.com/real-article-url',
          source: '来源媒体名（如 量子位 / arXiv）',
          authors: '原作者（选填）',
          category: '行业热点',
          tags: ['具身智能', '机器人'],
          summary: '文章导语或摘要',
          publishedAt: new Date().toISOString(),
        },
      ],
    },
    null,
    2,
  );
  const curlCmd = `curl -X POST '${endpoint}' \\\n  -H 'Authorization: Bearer <你的write:news令牌>' \\\n  -H 'Content-Type: application/json' \\\n  -d '${JSON.stringify({ items: [{ title: '文章标题', url: 'https://...', source: '媒体名', authors: '原作者', category: '行业热点', summary: '摘要' }] })}'`;
  modal(
    '自动化爬虫抓取写入接口（OpenAPI）',
    `<p class="muted small">你可以用 Python、n8n、定时脚本或任意爬虫直接调用下方接口推送全网真实新闻与帖子。服务端强制校验 <code>http(s)://</code> 原文跳转链接并自动去重（单次最多 100 条）。</p>
    <div class="field" style="margin-top:10px"><label>1. 先在「个人中心 → API 令牌」创建勾选 <code>write:news</code> 权限的令牌</label>
      <div class="row" style="gap:8px;margin-top:4px">${btn('前往创建 write:news 令牌 ↗', 'news-go-tokens', 'small primary')}</div>
    </div>
    <div class="field" style="margin-top:12px"><label>2. 推送写入接口（POST，支持单条或 items 批量）</label>
      <input class="mono" readonly value="${esc(endpoint)}" onclick="this.select()">
    </div>
    <div class="field" style="margin-top:10px"><label>3. 查询已收录列表（GET，用于爬虫增量去重）</label>
      <input class="mono" readonly value="${esc(listEndpoint)}" onclick="this.select()">
    </div>
    <div class="field" style="margin-top:10px"><label>请求体 JSON 示例</label>
      <pre class="agent-pre mono" style="max-height:170px;overflow:auto;font-size:12px">${esc(sample)}</pre>
    </div>
    <div class="field" style="margin-top:10px"><label>cURL 调用示例</label>
      <pre class="agent-pre mono" style="max-height:120px;overflow:auto;font-size:12px">${esc(curlCmd)}</pre>
    </div>`,
    '',
  );
}

function newsRenderFeedDraftRows() {
  return (_newsFeedDraft || [])
    .map(
      (f, i) => `<div class="news-feed-item" data-nf-row="${i}">
        <input type="checkbox" data-nf-on ${f.enabled ? 'checked' : ''} aria-label="启用该订阅源">
        <input data-nf-name value="${esc(f.name || '')}" maxlength="40" placeholder="媒体/站点名">
        <input data-nf-cat value="${esc(f.category || '行业热点')}" maxlength="24" placeholder="分类">
        <input data-nf-url value="${esc(f.url || '')}" maxlength="300" placeholder="https://.../rss">
        <button type="button" class="btn small text" data-action="news-feed-del" data-id="${i}">移除</button>
      </div>`,
    )
    .join('');
}

function newsSyncFeedDraftFromDom() {
  const rows = document.querySelectorAll('[data-nf-row]');
  if (!rows.length || !_newsFeedDraft) return;
  rows.forEach((row) => {
    const f = _newsFeedDraft[Number(row.dataset.nfRow)];
    if (!f) return;
    f.enabled = row.querySelector('[data-nf-on]').checked;
    f.name = row.querySelector('[data-nf-name]').value;
    f.category = row.querySelector('[data-nf-cat]').value;
    f.url = row.querySelector('[data-nf-url]').value;
  });
}

async function newsOpenConfig() {
  try {
    const meta = _newsMeta || (await API.request('/news/meta'));
    _newsMeta = meta;
    const cfg = meta.config || { autoPlay: true, intervalSec: 6, feeds: [] };
    _newsFeedDraft = (cfg.feeds || []).map((f) => ({ ...f }));
    modal(
      '行业热点订阅源与播报设置',
      `<p class="muted small">支持接入全行业科技媒体、机器人社区、arXiv 学术论文等任意 RSS / Atom 订阅源（不限于校内消息），后台每 30 分钟自动同步，也可随时手动一键拉取。</p>
      <div class="row" style="gap:16px;flex-wrap:wrap;margin-top:8px">
        <label class="small"><input type="checkbox" name="autoPlay" value="1" ${cfg.autoPlay !== false ? 'checked' : ''}> 自动轮播播报条</label>
        <label class="small">轮播间隔（秒）<input name="intervalSec" type="number" min="3" max="30" value="${Number(cfg.intervalSec || 6)}" style="width:72px;margin-left:6px"></label>
        ${btn('+ 新增自定义 RSS 源', 'news-feed-add', 'small')}
      </div>
      <div class="news-feed-editor" id="news-feed-editor">${newsRenderFeedDraftRows()}</div>`,
      '保存设置',
      async (f) => {
        newsSyncFeedDraftFromDom();
        await API.request('/news/config', {
          method: 'POST',
          body: JSON.stringify({
            autoPlay: f.get('autoPlay') === '1',
            intervalSec: Number(f.get('intervalSec') || 6),
            feeds: _newsFeedDraft,
          }),
        });
        _newsMeta = null;
        document.querySelector('#modal')?.close();
        render();
        toast('行业源与播报设置已保存');
      },
      btn('一键启用全部推荐源并立即同步', 'news-sync-all'),
    );
  } catch (e) {
    toast(e.message || '加载配置失败', true);
  }
}

async function newsSync(enableDefaults = false) {
  if (_newsSyncing) return;
  _newsSyncing = true;
  if (view === 'news') render();
  try {
    const res = await API.request('/news/sync', {
      method: 'POST',
      body: JSON.stringify({ enableDefaults }),
    });
    _newsCache = null;
    _newsMeta = null;
    document.querySelector('#modal')?.close();
    render();
    toast(
      res.feedCount
        ? `已同步 ${res.feedCount} 个行业源，新增 ${res.added} 条实时热点${res.errors?.length ? `（${res.errors.length} 个源暂不可达）` : ''}`
        : '尚未启用任何 RSS 源，请点「订阅源设置」勾选推荐行业源或添加自定义 RSS',
    );
  } catch (e) {
    toast(e.message || '同步失败', true);
  } finally {
    _newsSyncing = false;
    if (view === 'news') render();
  }
}

async function newsAiBrief() {
  try {
    toast('正在生成今日行业速读快报…');
    const data = await API.request('/news/ai-brief', { method: 'POST', body: '{}' });
    const tip =
      data.mode === 'llm'
        ? `已由 DeepSeek（${data.model}）根据最新行业热点提炼，确认后将置顶发布到「行业前沿」供全员速读。`
        : `当前未配置 DeepSeek API Key（已降级为本地结构化汇总）；点击页面右上角「DeepSeek 配置」填入密钥即可切换大模型提炼。`;
    modal(
      'AI 行业速读快报预览',
      `<p class="muted small">${esc(tip)}</p>
      <div class="field"><label>快报标题</label><input name="title" value="${esc(data.title || '')}" maxlength="120" required></div>
      <div class="field" style="margin-top:12px"><label>快报内容</label><textarea name="summary" rows="8" maxlength="2000" required>${esc(data.summary || '')}</textarea></div>`,
      '置顶发布到行业前沿',
      async (f) => {
        await API.request('/news/ai-brief', {
          method: 'POST',
          body: JSON.stringify({
            publish: true,
            title: f.get('title').trim(),
            summary: f.get('summary').trim(),
          }),
        });
        _newsCache = null;
        document.querySelector('#modal')?.close();
        render();
        toast('AI 行业快报已发布');
      },
    );
  } catch (e) {
    toast(e.message || '生成快报失败', true);
  }
}

async function newsAiSummarize(id, inReader = false) {
  try {
    toast('正在提炼速读摘要…');
    const canSave = can('action:news.manage');
    const data = await API.request('/news/ai-summarize', {
      method: 'POST',
      body: JSON.stringify({ id, save: canSave }),
    });
    if (inReader) {
      const box = document.getElementById('news-reader-body');
      if (box && data.summary) {
        box.innerHTML = data.summary
          .split(/\r?\n+/)
          .filter(Boolean)
          .map((p) => `<p>${esc(p)}</p>`)
          .join('');
      }
    }
    if (data.mode === 'llm' && canSave) {
      _newsCache = null;
      if (!inReader) render();
      toast(`已由 DeepSeek（${data.model}）更新速读摘要`);
    } else if (data.mode === 'llm') {
      toast('AI 速读提炼完成');
    } else {
      toast(typeof canConfigureDeepSeek === 'function' && canConfigureDeepSeek()
        ? '尚未配置 DeepSeek API Key，请点击右上角「DeepSeek 配置」填入密钥'
        : '实验室暂未开启 AI 速读服务，已展示原文摘要（请联系系统管理员配置）');
    }
  } catch (e) {
    toast(e.message || '摘要提炼失败', true);
  }
}

async function newsTogglePin(id) {
  await API.request(`/news/${encodeURIComponent(id)}/pin`, { method: 'POST', body: '{}' });
  _newsCache = null;
  if (document.querySelector('#modal')?.open) document.querySelector('#modal').close();
  render();
  toast('已更新置顶状态');
}

async function newsDelete(id) {
  if (!window.confirm('确认删除这条资讯？删除后无法恢复。')) return;
  await API.request(`/news/${encodeURIComponent(id)}/delete`, { method: 'POST', body: '{}' });
  _newsCache = null;
  render();
  toast('资讯已删除');
}

document.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'news-search-input') {
    _newsQuery = e.target.value || '';
    _newsIndex = 0;
    _newsLimit = 8;
    newsPaintDynamic();
  }
});

document.addEventListener('mouseover', (e) => {
  if (view === 'news' && e.target?.closest?.('#news-ticker')) {
    if (!_newsHoverPause) {
      _newsHoverPause = true;
      newsScheduleTicker();
    }
  }
});
document.addEventListener('mouseout', (e) => {
  if (view === 'news' && _newsHoverPause && !e.relatedTarget?.closest?.('#news-ticker')) {
    _newsHoverPause = false;
    newsScheduleTicker();
  }
});
document.addEventListener('keydown', (e) => {
  if (view !== 'news' || !_newsReaderId || !document.querySelector('#modal')?.open) return;
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    NEWS_ACTIONS['news-reader-prev']();
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    NEWS_ACTIONS['news-reader-next']();
  }
});

window.newsReset = newsReset;
window.newsPage = newsPage;
window.NEWS_ACTIONS = {
  'news-new': newsNew,
  'news-ingest-guide': newsIngestGuide,
  'news-go-tokens': () => {
    document.querySelector('#modal')?.close();
    go('profile');
  },
  'news-config': newsOpenConfig,
  'news-sync': () => newsSync(false),
  'news-sync-all': () => newsSync(true),
  'news-ai-brief': newsAiBrief,
  'news-ai-sum': (id) => newsAiSummarize(id, false),
  'news-reader-ai': (id) => newsAiSummarize(id, true),
  'news-pin': newsTogglePin,
  'news-delete': newsDelete,
  'news-read': newsOpenReader,
  'news-share': newsCopyShare,
  'news-tab': (tab) => {
    _newsTab = tab || 'all';
    _newsIndex = 0;
    _newsLimit = 8;
    render();
  },
  'news-clear-filter': () => {
    _newsTab = 'all';
    _newsQuery = '';
    _newsIndex = 0;
    render();
  },
  'news-prev': () => newsStepTicker(-1),
  'news-next': () => newsStepTicker(1),
  'news-play-toggle': () => {
    _newsPlaying = !_newsPlaying;
    newsPaintDynamic();
  },
  'news-more': () => {
    _newsLimit += 8;
    newsPaintDynamic();
  },
  'news-reader-prev': () => {
    const list = newsFilteredList();
    if (list.length < 2) return;
    const idx = Math.max(0, list.findIndex((n) => n.id === _newsReaderId));
    const prev = list[(idx - 1 + list.length) % list.length];
    if (prev) newsOpenReader(prev.id);
  },
  'news-reader-next': () => {
    const list = newsFilteredList();
    if (list.length < 2) return;
    const idx = Math.max(0, list.findIndex((n) => n.id === _newsReaderId));
    const next = list[(idx + 1) % list.length];
    if (next) newsOpenReader(next.id);
  },
  'news-feed-add': () => {
    newsSyncFeedDraftFromDom();
    _newsFeedDraft = _newsFeedDraft || [];
    _newsFeedDraft.push({ id: '', name: '', category: '行业热点', url: '', enabled: true });
    const host = document.getElementById('news-feed-editor');
    if (host) host.innerHTML = newsRenderFeedDraftRows();
  },
  'news-feed-del': (i) => {
    newsSyncFeedDraftFromDom();
    if (_newsFeedDraft) _newsFeedDraft.splice(Number(i), 1);
    const host = document.getElementById('news-feed-editor');
    if (host) host.innerHTML = newsRenderFeedDraftRows();
  },
  'news-refresh': () => {
    _newsCache = null;
    _newsMeta = null;
    render();
  },
};
