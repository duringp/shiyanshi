'use strict';
// 实时动态：AI/具身智能领域资讯时间线（RSS 抓取/手动录入/LLM 摘要）。

let _newsCache = null;

const NEWS_SOURCE_LABEL = { manual: '手动', rss: 'RSS', llm: 'AI 摘要' };

function _mockNews() {
  const now = new Date();
  return [
    { id: 'NEWS-DEMO-1', title: '实验室入选校级大学生创新训练计划', source: '实验室动态', url: '', summary: '围绕具身智能方向开展项目研究，物联网/电子设计/智能导航三大方向同步推进。', publishedAt: new Date(now - 2 * 86400000).toISOString(), fetchSource: 'manual' },
    { id: 'NEWS-DEMO-2', title: '2026 年全国大学生电子设计竞赛校赛报名启动', source: '竞赛通知', url: '', summary: '有意参赛的同学请在报名截止前完成组队并提交项目方向。', publishedAt: new Date(now - 5 * 86400000).toISOString(), fetchSource: 'manual' },
  ];
}

function ensureNews() {
  return uxResource('news',()=>CONFIG.mode==='api'?API.request('/news'):_mockNews(),
    data=>{_newsCache=data;},{owner:'news',cached:!!_newsCache});
}

function newsDateHeading(item, previous, offset) {
  const title = dayDivider(item.publishedAt, previous?.publishedAt);
  if (!offset || !title) return title;
  const prior = _newsCache[offset - 1];
  return prior && !dayDivider(item.publishedAt, prior.publishedAt)
    ? title.replace('</h3>', ' <small>接上页</small></h3>') : title;
}

function newsPage() {
  ensureNews();
  if(uxResourceError('news'))return heading('实验室动态','')+uxResourceError('news');
  const canManage = can('action:news.manage');
  const head = heading('实时动态', '汇聚 AI 与具身智能领域资讯，同步展示至官网「学术成果与行业前沿」专区。', canManage ? btn(`${icon('plus')} 录入动态`, 'news-new', 'primary') + btn(`${icon('refresh')} 同步行业源`, 'news-sync') + btn(`${icon('refresh')} 刷新`, 'news-refresh') : btn(`${icon('refresh')} 刷新`, 'news-refresh'), 'NEWS / 实时跟进');
  if (!_newsCache) return `${head}<section class="panel"><div class="empty">${icon('clock')}加载中…</div></section>`;
  const p = paginate(_newsCache, 5);
  const timeline = p.rows
    .map(
      (n,i) => `${newsDateHeading(n,p.rows[i-1],i===0 ? p.offset : 0)}<article class="news-card"><div class="news-head"><div class="row" style="gap:8px;flex-wrap:wrap"><span class="badge ${(NEWS_SOURCE_LABEL[n.fetchSource] === 'RSS' ? 'blue' : n.fetchSource === 'llm' ? 'purple' : 'green')}">${esc(NEWS_SOURCE_LABEL[n.fetchSource] || '动态')}</span>${n.category ? `<span class="badge">${esc(n.category)}</span>` : ''}${n.pinned ? `<span class="badge amber">置顶</span>` : ''}${n.showOnHome !== false ? `<span class="muted small">官网同步</span>` : ''}${n.source ? `<span class="muted small">${esc(n.source)}</span>` : ''}</div>${canManage ? `<details class="news-actions"><summary aria-label="更多操作 · ${esc(n.title)}">更多</summary>${recordButton('删除', 'news-delete', n.id)}</details>` : ''}</div><h3>${isHttpURL(n.url) ? `<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>` : esc(n.title)}</h3>${n.summary ? `<p class="muted news-summary">${esc(n.summary)}</p>` : ''}<time class="muted small">${new Date(n.publishedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}</time></article>`,
    )
    .join('');
  return `<div class="page-fit">${head}<section class="panel"><div class="news-timeline">${timeline || empty('暂无动态', canManage ? btn('录入第一条动态','news-new') : btn('刷新动态','news-refresh'))}</div>${p.footer}</section></div>`;
}

function newsNew() {
  modal(
    '录入动态',
    `<div class="form-grid">${field('标题 *', 'title', '', 120)}${field('来源', 'source', '', 40)}${field('分类标签', 'category', '行业热点', 24)}${field('关键词（逗号分隔）', 'tags', '', 80)}${field('原文链接', 'url', '', 'url', 'placeholder="https://…"')}${field('发布时间', 'publishedAt', inputDate(0, 9), 'datetime-local')}</div><div class="row" style="gap:16px;margin-top:12px"><label class="small"><input type="checkbox" name="showOnHome" value="1" checked> 同步到官网行业热点播报</label><label class="small"><input type="checkbox" name="pinned" value="1"> 置顶播报</label></div><div class="field" style="margin-top:14px"><label>摘要</label><textarea name="summary" maxlength="2000" style="min-height:100px"></textarea></div>`,
    '保存',
    async (f) => {
      const d = {
        title: f.get('title').trim(),
        source: f.get('source').trim(),
        category: (f.get('category') || '').trim() || '行业热点',
        tags: (f.get('tags') || '').trim(),
        url: f.get('url').trim(),
        summary: f.get('summary').trim(),
        showOnHome: f.get('showOnHome') === '1',
        pinned: f.get('pinned') === '1',
        publishedAt: f.get('publishedAt') ? new Date(f.get('publishedAt')).toISOString() : '',
      };
      requirePermission(d.title, '请填写标题');
      requirePermission(!d.url || isHttpURL(d.url), '链接只支持 http/https');
      await API.request('/news/create', { method: 'POST', body: JSON.stringify(d) });
      _newsCache = null;
      document.querySelector('#modal')?.close();
      render();
      toast('动态已录入');
    },
  );
}

async function newsSync() {
  try {
    const res = await API.request('/news/sync', { method: 'POST', body: '{}' });
    _newsCache = null;
    render();
    toast(res.feedCount ? `已同步 ${res.feedCount} 个行业源，新增 ${res.added} 条动态` : '尚未启用 RSS 订阅源，请前往「主页管理 → 学术与热点」开启');
  } catch (e) {
    toast(e.message || '同步失败', true);
  }
}

async function newsDelete(id) {
  if (!window.confirm('确认删除这条动态？删除后无法恢复。')) return;
  await API.request(`/news/${encodeURIComponent(id)}/delete`, { method: 'POST', body: '{}' });
  _newsCache = null;
  render();
  toast('动态已删除');
}

window.newsPage = newsPage;
window.NEWS_ACTIONS = {
  'news-new': newsNew,
  'news-sync': newsSync,
  'news-delete': newsDelete,
  'news-refresh': () => { _newsCache = null; render(); },
};