import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseJsonSafe, recordAudit, requirePerm, requireUser } from '../auth.mjs';
import { NEWS_RSS_URLS, PUBLIC_DIR } from '../config.mjs';
import {
  DEFAULT_ACHIEVEMENTS,
  DEFAULT_INSIGHTS_CONFIG,
  DEFAULT_INSIGHTS_FEEDS,
  DEFAULT_SHARE_CONFIG,
  getDb,
  getKv,
  nowIso,
  setKv,
  uid,
} from '../db.mjs';
import { HttpError, ok, readBody, readJsonBody, saveMediaFile } from '../http.mjs';
import {
  generateIndustryBriefingWithLlm,
  getProviderPublic,
  summarizeInsightWithLlm,
} from '../llm.mjs';
import { refreshRssNewsIfConfigured } from './misc.mjs';
import { buildPublicRecruitStatus } from './recruit.mjs';

const ACHIEVEMENT_KINDS = [
  { key: 'paper', label: '学术论文' },
  { key: 'patent', label: '发明专利' },
  { key: 'opensource', label: '开源项目' },
  { key: 'award', label: '竞赛荣誉' },
  { key: 'hotspot', label: '行业深度' },
];

const MEMBER_COLORS = [
  { key: 'blue', label: '蔚蓝渐变', css: 'linear-gradient(135deg,#4D7DFF,#3DE0FF)' },
  { key: 'amber', label: '琥珀暖光', css: 'linear-gradient(135deg,#4D7DFF,#C97A2E)' },
  { key: 'cyan', label: '冰蓝星河', css: 'linear-gradient(135deg,#3DE0FF,#4D7DFF)' },
  { key: 'violet', label: '星云紫蓝', css: 'linear-gradient(135deg,#7B5CD9,#4D7DFF)' },
  { key: 'sunset', label: '日落金橙', css: 'linear-gradient(135deg,#C97A2E,#FFA657)' },
  { key: 'aurora', label: '极光青紫', css: 'linear-gradient(135deg,#3DE0FF,#7B5CD9)' },
];

const TEXT_LABELS = {
  'hero.title': '首屏主标题',
  'demo.title': '展示区A 标题',
  'demo.subtitle': '展示区A 副标题',
  'demo.cards.1': '展示卡片 1 标签',
  'demo.cards.2': '展示卡片 2 标签',
  'demo.cards.3': '展示卡片 3 标签',
  'demo.cards.4': '展示卡片 4 标签',
  'demo.cards.5': '展示卡片 5 标签',
  'uav.title': '无人机板块标题',
  'uav.subtitle': '无人机板块副标题',
  'uav.tag': '无人机卡片标签',
  'build.title': '实物制作板块标题',
  'build.tag': '实物制作卡片标签',
  'works.title': '作品集标题',
  'works.subtitle': '作品集副标题',
  'research.title': '技术方向标题',
  'research.subtitle': '技术方向副标题',
  'insights.title': '学术成果与行业前沿标题',
  'insights.subtitle': '学术成果与行业前沿副标题',
  'news.title': '最新动态标题',
  'news.subtitle': '最新动态副标题',
  'team.title': '团队板块标题',
  'team.subtitle': '团队板块副标题',
  'join.title': '加入我们标题',
  'join.subtitle': '加入我们副标题',
  'join.cta': '联系按钮文案',
  'join.email': '联系邮箱',
  'join.docs': '报名材料区标题',
};

const IMAGE_SPECS = {
  'hero.portrait': { label: '手机端 Hero 竖版素材', ar: [9, 16], min: [720, 1280] },
  'work-05': { label: '展示卡片 1（主演示）', ar: [16, 10], min: [1200, 750] },
  'demo-flight-ctrl': { label: '展示卡片 2（飞控/小车）', ar: [3, 4], min: [800, 1066] },
  'demo-iot': { label: '展示卡片 3（物联网/机械臂）', ar: [3, 4], min: [800, 1066] },
  'demo-edc': { label: '展示卡片 4（电赛作品）', ar: [16, 10], min: [1200, 750] },
  'demo-car': { label: '展示卡片 5（无人机/小车）', ar: [3, 4], min: [800, 1066] },
  'uav-nav': { label: '无人机自主导航大图', ar: [16, 9], min: [1280, 720] },
  build: { label: '从想法到实物大图', ar: [16, 9], min: [1280, 720] },
  'news-1': { label: '动态配图 1', ar: [4, 3], min: [800, 600] },
  'news-2': { label: '动态配图 2', ar: [4, 3], min: [800, 600] },
  'news-3': { label: '动态配图 3', ar: [4, 3], min: [800, 600] },
  join: { label: '加入我们配图', ar: [4, 3], min: [800, 600] },
  qrcode: { label: '招新群二维码', ar: [1, 1], min: [400, 400], fitLocked: true, fit: 'contain' },
};

const IMG_VIDEO_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.mp4', '.webm', '.mov'];
const IMG_ONLY_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'];
const DOC_EXTS = ['.pdf', '.doc', '.docx'];

function colorCss(key) {
  return MEMBER_COLORS.find((c) => c.key === key)?.css || MEMBER_COLORS[0].css;
}

function ensureHomepageExtras(hp) {
  if (!Array.isArray(hp.achievements)) {
    hp.achievements = DEFAULT_ACHIEVEMENTS.map((a) => ({ ...a, tags: [...a.tags] }));
  }
  const rawCfg = hp.insightsConfig || {};
  hp.insightsConfig = {
    autoPlay: rawCfg.autoPlay !== false,
    intervalSec: Math.max(3, Math.min(30, Number(rawCfg.intervalSec || DEFAULT_INSIGHTS_CONFIG.intervalSec))),
    maxNews: Math.max(3, Math.min(30, Number(rawCfg.maxNews || DEFAULT_INSIGHTS_CONFIG.maxNews))),
    feeds: Array.isArray(rawCfg.feeds)
      ? rawCfg.feeds.map((f, idx) => ({
          id: String(f.id || `feed-${idx + 1}`),
          name: String(f.name || '').trim().slice(0, 40),
          url: String(f.url || '').trim().slice(0, 300),
          category: String(f.category || '行业热点').trim().slice(0, 24),
          enabled: Boolean(f.enabled),
        }))
      : DEFAULT_INSIGHTS_FEEDS.map((f) => ({ ...f })),
  };
  hp.share = {
    ...DEFAULT_SHARE_CONFIG,
    ...(hp.share || {}),
  };
  return hp;
}

function getHomepageData() {
  return ensureHomepageExtras(getKv('homepage_data', { text: {}, images: {}, works: [], members: [], docs: [] }));
}

function buildPublicInsights(hp) {
  const db = getDb();
  const cfg = hp.insightsConfig || DEFAULT_INSIGHTS_CONFIG;
  const maxNews = Math.max(3, Math.min(30, Number(cfg.maxNews || 12)));
  const newsRows = db
    .prepare(
      'SELECT id, title, source, url, summary, fetch_source, category, tags, pinned, published_at FROM news WHERE show_on_home = 1 ORDER BY pinned DESC, published_at DESC, created DESC LIMIT ?',
    )
    .all(maxNews);
  const news = newsRows.map((n) => ({
    id: n.id,
    title: n.title,
    source: n.source || (n.fetch_source === 'rss' ? '行业源' : '实验室资讯'),
    url: n.url || '',
    summary: n.summary || '',
    category: n.category || '行业热点',
    tags: parseJsonSafe(n.tags, []),
    pinned: Boolean(n.pinned),
    fetchSource: n.fetch_source || 'manual',
    publishedAt: n.published_at,
  }));
  const achievements = (hp.achievements || [])
    .filter((a) => a && a.visible !== false && a.title)
    .map((a) => ({
      id: a.id,
      kind: ACHIEVEMENT_KINDS.some((k) => k.key === a.kind) ? a.kind : 'paper',
      title: a.title || '',
      venue: a.venue || '',
      authors: a.authors || '',
      date: a.date || '',
      summary: a.summary || '',
      url: a.url || '',
      tags: Array.isArray(a.tags) ? a.tags.slice(0, 5) : [],
      featured: Boolean(a.featured),
    }));
  const lastSync = getKv('news_last_sync', null);
  const activeFeedCount = (cfg.feeds || []).filter((f) => f.enabled).length + NEWS_RSS_URLS.length;
  return {
    achievements,
    news,
    config: {
      autoPlay: cfg.autoPlay !== false,
      intervalSec: Math.max(3, Math.min(30, Number(cfg.intervalSec || 6))),
      maxNews,
      lastSync: lastSync?.syncedAt || '',
      activeFeedCount,
    },
  };
}

export function publicHomepage() {
  return buildPublicShape(getHomepageData());
}

function buildPublicShape(hp) {
  const images = {};
  for (const [k, v] of Object.entries(hp.images || {})) {
    if (!v?.url) continue;
    images[k] = {
      type: v.type || 'image',
      url: v.url,
      alt: v.alt || '',
      fit: v.fit || 'cover',
      focus_x: Number(v.focus_x ?? 50),
      focus_y: Number(v.focus_y ?? 50),
      zoom: Number(v.zoom ?? 100),
    };
  }
  const works = (hp.works || [])
    .filter((w) => w.visible !== false && w.url)
    .map((w) => ({
      url: w.url,
      title: w.title || '',
      tag: w.tag || '',
      alt: w.alt || w.title || '',
    }));
  const mapPerson = (m) => ({
    name: m.name || '',
    role: m.role || '',
    bio: m.bio || '',
    awards: String(m.awards || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12),
    email: m.email || '',
    initial: (m.name || '员').slice(0, 1),
    color: colorCss(m.color),
    avatar: m.url || '',
    alt: m.alt || m.name || '',
  });
  const visibleMembers = (hp.members || []).filter((m) => m.visible !== false);
  const docs = (hp.docs || [])
    .filter((d) => d.visible !== false && d.url)
    .map((d) => ({
      url: d.url,
      name: d.name || d.title || 'download',
      title: d.title || d.name || '点击下载',
      ext: d.ext || '',
      note: d.note || '',
    }));

  return {
    text: { ...(hp.text || {}) },
    images,
    works,
    members: {
      teachers: visibleMembers.filter((m) => m.group === 'teacher').map(mapPerson),
      students: visibleMembers.filter((m) => m.group !== 'teacher').map(mapPerson),
    },
    docs,
    insights: buildPublicInsights(hp),
    share: { ...DEFAULT_SHARE_CONFIG, ...(hp.share || {}) },
    recruit: buildPublicRecruitStatus(),
  };
}

function buildAdminShape(hp) {
  const textKeys = [...new Set([...Object.keys(TEXT_LABELS), ...Object.keys(hp.text || {})])];
  const texts = textKeys.map((key) => ({
    key,
    label: TEXT_LABELS[key] || key,
    value: hp.text?.[key] ?? '',
  }));

  const imageKeys = [...new Set([...Object.keys(IMAGE_SPECS), ...Object.keys(hp.images || {})])];
  const images = imageKeys.map((key) => {
    const cur = hp.images?.[key] || {};
    const spec = IMAGE_SPECS[key] || { label: key, ar: [4, 3], min: [800, 600] };
    return {
      key,
      label: spec.label || key,
      type: cur.type || 'image',
      url: cur.url || '',
      source_url: cur.source_url || null,
      alt: cur.alt || '',
      uploaded: Boolean(cur.url),
      fit: cur.fit || spec.fit || 'cover',
      focus_x: Number(cur.focus_x ?? 50),
      focus_y: Number(cur.focus_y ?? 50),
      zoom: Number(cur.zoom ?? 100),
      spec: {
        ar: spec.ar || [4, 3],
        min: spec.min || [800, 600],
        ...(spec.fitLocked ? { fitLocked: true, fit: spec.fit || 'contain' } : {}),
      },
    };
  });

  return {
    texts,
    images,
    workSpec: { ar: [4, 3], min: [800, 600] },
    works: (hp.works || []).map((w) => ({
      id: w.id,
      title: w.title || '',
      tag: w.tag || '',
      alt: w.alt || w.title || '',
      url: w.url || '',
      uploaded: Boolean(w.url),
      visible: w.visible !== false,
    })),
    memberColors: MEMBER_COLORS,
    members: (hp.members || []).map((m) => ({
      id: m.id,
      group: m.group === 'teacher' ? 'teacher' : 'student',
      name: m.name || '',
      role: m.role || '',
      bio: m.bio || '',
      awards: String(m.awards || ''),
      email: m.email || '',
      color: m.color || 'blue',
      url: m.url || '',
      alt: m.alt || m.name || '',
      uploaded: Boolean(m.url),
      visible: m.visible !== false,
    })),
    docs: (hp.docs || []).map((d) => ({
      id: d.id,
      title: d.title || '',
      note: d.note || '',
      url: d.url || '',
      name: d.name || '',
      ext: d.ext || '',
      size: Number(d.size || 0),
      uploaded: Boolean(d.url),
      visible: d.visible !== false,
    })),
    achievementKinds: ACHIEVEMENT_KINDS,
    achievements: (hp.achievements || []).map((a) => ({
      id: a.id,
      kind: ACHIEVEMENT_KINDS.some((k) => k.key === a.kind) ? a.kind : 'paper',
      title: a.title || '',
      venue: a.venue || '',
      authors: a.authors || '',
      date: a.date || '',
      summary: a.summary || '',
      url: a.url || '',
      tags: Array.isArray(a.tags) ? a.tags : [],
      featured: Boolean(a.featured),
      visible: a.visible !== false,
    })),
    insightsConfig: {
      ...(hp.insightsConfig || DEFAULT_INSIGHTS_CONFIG),
      lastSync: getKv('news_last_sync', null),
      envFeedCount: NEWS_RSS_URLS.length,
    },
    llmStatus: getProviderPublic(),
    share: { ...DEFAULT_SHARE_CONFIG, ...(hp.share || {}) },
  };
}

async function persistHomepage(hp) {
  setKv('homepage_data', hp);
  // Also mirror public snapshot to public/data/homepage.json for easy static backup
  try {
    const pub = buildPublicShape(hp);
    delete pub.recruit;
    await fsp.mkdir(path.join(PUBLIC_DIR, 'data'), { recursive: true });
    await fsp.writeFile(path.join(PUBLIC_DIR, 'data', 'homepage.json'), JSON.stringify({ data: pub }, null, 2));
  } catch { /* non-fatal */ }
}

export async function handleHomepageRoutes(req, res, url, routePath) {
  // Public endpoints for official landing page
  if (routePath === '/homepage/public' && req.method === 'GET') {
    return ok(res, publicHomepage());
  }

  if (routePath === '/homepage/insights' && req.method === 'GET') {
    const hp = getHomepageData();
    return ok(res, { ...buildPublicInsights(hp), updatedAt: nowIso() }, 200, { 'Cache-Control': 'no-store' });
  }

  if (!routePath.startsWith('/homepage')) return false;
  const user = requireUser(req);
  requirePerm(user, 'action:homepage.edit', '没有主页编辑权限');
  const hp = getHomepageData();
  const defaults = getKv('homepage_defaults', hp);

  if (routePath === '/homepage' && req.method === 'GET') {
    return ok(res, buildAdminShape(hp));
  }

  if (routePath === '/homepage/texts' && req.method === 'POST') {
    const body = await readJsonBody(req);
    hp.text ||= {};
    for (const [k, v] of Object.entries(body.values || {})) {
      hp.text[k] = String(v ?? '').slice(0, 500);
    }
    await persistHomepage(hp);
    recordAudit(user.name, '更新官网主页文案', user.id);
    return ok(res, { ok: true });
  }

  if (routePath === '/homepage/frame' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const key = String(body.key || '');
    hp.images ||= {};
    hp.images[key] ||= { type: 'image', url: '', alt: '', uploaded: false };
    hp.images[key].fit = body.fit === 'contain' ? 'contain' : 'cover';
    hp.images[key].focus_x = Math.max(0, Math.min(100, Math.round(Number(body.focus_x ?? 50))));
    hp.images[key].focus_y = Math.max(0, Math.min(100, Math.round(Number(body.focus_y ?? 50))));
    hp.images[key].zoom = Math.max(100, Math.min(150, Math.round(Number(body.zoom ?? 100))));
    if (body.alt !== undefined) hp.images[key].alt = String(body.alt || '').slice(0, 120);
    await persistHomepage(hp);
    return ok(res, { ok: true });
  }

  if (routePath === '/homepage/images' && req.method === 'POST') {
    const { fields, files } = await readBody(req, 110 * 1024 * 1024);
    const key = String(fields.key || '');
    if (!key) throw new HttpError(400, '缺少媒体槽位 key');
    const mediaFile = files.media?.[0];
    const sourceFile = files.source?.[0] || null;
    const saved = await saveMediaFile('public', mediaFile, {
      keepSubpath: 'homepage',
      allowedExts: IMG_VIDEO_EXTS,
      maxBytes: 100 * 1024 * 1024,
    });
    let sourceUrl = hp.images?.[key]?.source_url || null;
    const isVideo = /\.(mp4|webm|mov)$/i.test(saved.url);
    if (isVideo) {
      sourceUrl = null;
    } else if (sourceFile && sourceFile.size > 0) {
      const savedSrc = await saveMediaFile('public', sourceFile, {
        keepSubpath: 'homepage/source',
        allowedExts: IMG_ONLY_EXTS,
        maxBytes: 25 * 1024 * 1024,
      });
      sourceUrl = savedSrc.url;
    }

    hp.images ||= {};
    hp.images[key] = {
      ...(hp.images[key] || { fit: 'cover', focus_x: 50, focus_y: 50, zoom: 100 }),
      type: isVideo ? 'video' : 'image',
      url: saved.url,
      source_url: sourceUrl,
      alt: fields.alt !== undefined ? String(fields.alt || '').slice(0, 120) : hp.images[key]?.alt || '',
      uploaded: true,
    };
    await persistHomepage(hp);
    recordAudit(user.name, `替换官网媒体「${key}」`, user.id);
    return ok(res, { url: saved.url, source_url: sourceUrl, type: hp.images[key].type });
  }

  if (routePath === '/homepage/images/reset' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const key = String(body.key || '');
    hp.images ||= {};
    if (defaults.images?.[key]) {
      hp.images[key] = { ...defaults.images[key] };
    } else {
      hp.images[key] = { type: 'image', url: '', source_url: null, alt: '', uploaded: false, fit: 'cover', focus_x: 50, focus_y: 50, zoom: 100 };
    }
    await persistHomepage(hp);
    recordAudit(user.name, `恢复官网媒体默认图「${key}」`, user.id);
    return ok(res, { ok: true });
  }

  if (routePath === '/homepage/works' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const oldMap = new Map((hp.works || []).map((w) => [w.id, w]));
    hp.works = (Array.isArray(body.works) ? body.works : []).map((w) => {
      const old = w.id ? oldMap.get(w.id) : null;
      const id = w.id || uid('work');
      return {
        id,
        title: String(w.title || '').trim().slice(0, 60),
        tag: String(w.tag || '').trim().slice(0, 40),
        alt: String(w.alt || w.title || old?.alt || '').trim().slice(0, 80),
        url: old?.url || w.url || '',
        uploaded: Boolean(old?.url || w.url),
        visible: w.visible !== false,
      };
    });
    await persistHomepage(hp);
    recordAudit(user.name, '保存官网作品集列表', user.id);
    return ok(res, { works: hp.works });
  }

  if (routePath === '/homepage/works/image' && req.method === 'POST') {
    const { fields, files } = await readBody(req, 20 * 1024 * 1024);
    const id = String(fields.id || '');
    const work = (hp.works || []).find((w) => w.id === id);
    if (!work) throw new HttpError(404, '作品项不存在');
    const saved = await saveMediaFile('public', files.media?.[0], {
      keepSubpath: 'homepage/works',
      allowedExts: IMG_ONLY_EXTS,
      maxBytes: 15 * 1024 * 1024,
    });
    work.url = saved.url;
    work.uploaded = true;
    await persistHomepage(hp);
    recordAudit(user.name, `上传官网作品配图「${work.title}」`, user.id);
    return ok(res, { url: saved.url });
  }

  if (routePath === '/homepage/works/reset' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const work = (hp.works || []).find((w) => w.id === body.id);
    if (!work) throw new HttpError(404, '作品项不存在');
    const def = (defaults.works || []).find((w) => w.id === work.id);
    work.url = def?.url || '';
    work.uploaded = Boolean(work.url);
    await persistHomepage(hp);
    return ok(res, { ok: true });
  }

  if (routePath === '/homepage/members' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const oldMap = new Map((hp.members || []).map((m) => [m.id, m]));
    hp.members = (Array.isArray(body.members) ? body.members : []).map((m) => {
      const old = m.id ? oldMap.get(m.id) : null;
      const id = m.id || uid('person');
      const awards = Array.isArray(m.awards) ? m.awards.join('\n') : String(m.awards || '');
      return {
        id,
        group: m.group === 'teacher' ? 'teacher' : 'student',
        name: String(m.name || '').trim().slice(0, 40),
        role: String(m.role || '').trim().slice(0, 60),
        bio: String(m.bio || '').trim().slice(0, 500),
        awards: awards.slice(0, 2000),
        email: String(m.email || '').trim().slice(0, 120),
        color: MEMBER_COLORS.some((c) => c.key === m.color) ? m.color : old?.color || 'blue',
        url: old?.url || m.url || '',
        alt: String(m.alt || m.name || old?.alt || '').trim().slice(0, 60),
        uploaded: Boolean(old?.url || m.url),
        visible: m.visible !== false,
      };
    });
    await persistHomepage(hp);
    recordAudit(user.name, '保存官网团队展示列表', user.id);
    return ok(res, { members: hp.members });
  }

  if (routePath === '/homepage/members/avatar' && req.method === 'POST') {
    const { fields, files } = await readBody(req, 15 * 1024 * 1024);
    const id = String(fields.id || '');
    const person = (hp.members || []).find((m) => m.id === id);
    if (!person) throw new HttpError(404, '团队成员项不存在');
    const saved = await saveMediaFile('public', files.media?.[0], {
      keepSubpath: 'homepage/avatars',
      allowedExts: IMG_ONLY_EXTS,
      maxBytes: 10 * 1024 * 1024,
    });
    person.url = saved.url;
    person.uploaded = true;
    await persistHomepage(hp);
    recordAudit(user.name, `上传官网团队成员头像「${person.name}」`, user.id);
    return ok(res, { url: saved.url });
  }

  if (routePath === '/homepage/members/reset' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const person = (hp.members || []).find((m) => m.id === body.id);
    if (!person) throw new HttpError(404, '团队成员项不存在');
    const def = (defaults.members || []).find((m) => m.id === person.id);
    person.url = def?.url || '';
    person.uploaded = Boolean(person.url);
    await persistHomepage(hp);
    return ok(res, { ok: true });
  }

  if (routePath === '/homepage/docs' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const oldMap = new Map((hp.docs || []).map((d) => [d.id, d]));
    hp.docs = (Array.isArray(body.docs) ? body.docs : []).map((d) => {
      const old = d.id ? oldMap.get(d.id) : null;
      const id = d.id || uid('doc');
      return {
        id,
        title: String(d.title || '').trim().slice(0, 60),
        note: String(d.note || '').trim().slice(0, 120),
        url: old?.url || d.url || '',
        name: old?.name || d.name || '',
        ext: old?.ext || d.ext || '',
        size: Number(old?.size || d.size || 0),
        uploaded: Boolean(old?.url || d.url),
        visible: d.visible !== false,
      };
    });
    await persistHomepage(hp);
    recordAudit(user.name, '保存官网报名材料列表', user.id);
    return ok(res, { docs: hp.docs });
  }

  if (routePath === '/homepage/docs/file' && req.method === 'POST') {
    const { fields, files } = await readBody(req, 25 * 1024 * 1024);
    const id = String(fields.id || '');
    const doc = (hp.docs || []).find((d) => d.id === id);
    if (!doc) throw new HttpError(404, '报名材料项不存在');
    const saved = await saveMediaFile('public', files.media?.[0], {
      keepSubpath: 'homepage/docs',
      allowedExts: DOC_EXTS,
      maxBytes: 20 * 1024 * 1024,
    });
    doc.url = saved.url;
    doc.name = saved.name;
    doc.ext = saved.ext;
    doc.size = saved.size;
    doc.uploaded = true;
    await persistHomepage(hp);
    recordAudit(user.name, `上传官网报名材料「${saved.name}」`, user.id);
    return ok(res, { name: saved.name, ext: saved.ext, url: saved.url });
  }

  if (routePath === '/homepage/achievements' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const list = Array.isArray(body.achievements) ? body.achievements : [];
    hp.achievements = list.slice(0, 60).map((a) => {
      const link = String(a.url || '').trim();
      if (link && !/^https?:\/\//i.test(link) && !link.startsWith('/')) {
        throw new HttpError(400, '成果链接须以 http://、https:// 或 / 开头');
      }
      const rawTags = Array.isArray(a.tags) ? a.tags : String(a.tags || '').split(/[,，、]+/);
      return {
        id: String(a.id || uid('ach')),
        kind: ACHIEVEMENT_KINDS.some((k) => k.key === a.kind) ? a.kind : 'paper',
        title: String(a.title || '').trim().slice(0, 120),
        venue: String(a.venue || '').trim().slice(0, 80),
        authors: String(a.authors || '').trim().slice(0, 80),
        date: String(a.date || '').trim().slice(0, 20),
        summary: String(a.summary || '').trim().slice(0, 1200),
        url: link.slice(0, 500),
        tags: [...new Set(rawTags.map((s) => String(s || '').trim().slice(0, 20)).filter(Boolean))].slice(0, 5),
        featured: Boolean(a.featured),
        visible: a.visible !== false,
      };
    });
    await persistHomepage(hp);
    recordAudit(user.name, `保存官网学术与热点专栏（共 ${hp.achievements.length} 条）`, user.id);
    return ok(res, { achievements: hp.achievements });
  }

  if (routePath === '/homepage/insights-config' && req.method === 'POST') {
    const body = await readJsonBody(req);
    if (body.insightsConfig && typeof body.insightsConfig === 'object') {
      const c = body.insightsConfig;
      const feeds = Array.isArray(c.feeds)
        ? c.feeds
            .slice(0, 30)
            .map((f, idx) => {
              const feedUrl = String(f.url || '').trim();
              if (feedUrl && !/^https?:\/\//i.test(feedUrl)) {
                throw new HttpError(400, `订阅源链接须以 http:// 或 https:// 开头：${feedUrl}`);
              }
              return {
                id: String(f.id || uid(`feed${idx}`)),
                name: String(f.name || '').trim().slice(0, 40) || '自定义订阅源',
                url: feedUrl.slice(0, 300),
                category: String(f.category || '行业热点').trim().slice(0, 24) || '行业热点',
                enabled: Boolean(f.enabled && feedUrl),
              };
            })
            .filter((f) => f.url)
        : hp.insightsConfig.feeds;
      hp.insightsConfig = {
        autoPlay: c.autoPlay !== false,
        intervalSec: Math.max(3, Math.min(30, Math.round(Number(c.intervalSec || 6)))),
        maxNews: Math.max(3, Math.min(30, Math.round(Number(c.maxNews || 12)))),
        feeds,
      };
    }
    if (body.share && typeof body.share === 'object') {
      const s = body.share;
      const ogImage = String(s.ogImage || '').trim();
      if (ogImage && !/^https?:\/\//i.test(ogImage) && !ogImage.startsWith('/')) {
        throw new HttpError(400, '分享封面图须为站内路径（以 / 开头）或 http(s) 链接');
      }
      hp.share = {
        title: String(s.title || DEFAULT_SHARE_CONFIG.title).trim().slice(0, 100),
        description: String(s.description || DEFAULT_SHARE_CONFIG.description).trim().slice(0, 300),
        keywords: String(s.keywords || DEFAULT_SHARE_CONFIG.keywords).trim().slice(0, 300),
        ogImage: ogImage || DEFAULT_SHARE_CONFIG.ogImage,
        siteName: String(s.siteName || DEFAULT_SHARE_CONFIG.siteName).trim().slice(0, 60),
      };
    }
    await persistHomepage(hp);
    recordAudit(user.name, '更新官网行业热点播报与分享 SEO 配置', user.id);
    return ok(res, { insightsConfig: hp.insightsConfig, share: hp.share });
  }

  if (routePath === '/homepage/insights/sync' && req.method === 'POST') {
    const body = await readJsonBody(req);
    if (body.enableDefaults) {
      hp.insightsConfig.feeds = (hp.insightsConfig.feeds || []).map((f) => ({ ...f, enabled: true }));
      await persistHomepage(hp);
    }
    const result = await refreshRssNewsIfConfigured();
    recordAudit(user.name, `同步官网行业实时热点（新增 ${result.added} 条）`, user.id);
    return ok(res, { ...result, insights: buildPublicInsights(hp) });
  }

  if (routePath === '/homepage/insights/ai-brief' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const insights = buildPublicInsights(hp);
    const sourceItems = [
      ...insights.news.map((n) => ({ title: n.title, source: n.source, summary: n.summary })),
      ...insights.achievements.map((a) => ({ title: a.title, source: a.venue || '实验室成果', summary: a.summary })),
    ];
    const brief = await generateIndustryBriefingWithLlm(sourceItems);
    let publishedId = '';
    if (body.publish) {
      const db = getDb();
      const id = uid('NEWS');
      const now = nowIso();
      const title = String(body.title || brief.title || '行业速读快报').trim().slice(0, 120);
      const summary = String(body.summary || brief.summary || '').trim().slice(0, 2000);
      db.prepare(
        "INSERT INTO news (id, title, source, url, summary, fetch_source, category, tags, pinned, show_on_home, published_at, created) VALUES (?, ?, ?, '', ?, 'llm', 'AI 快报', ?, 1, 1, ?, ?)",
      ).run(id, title, brief.mode === 'llm' ? `DeepSeek · ${brief.model}` : '实验室速读快报', summary, JSON.stringify(brief.tags || ['AI 快报', '具身智能']), now, now);
      publishedId = id;
      recordAudit(user.name, `发布官网行业速读快报「${title}」`, user.id);
    }
    return ok(res, { ...brief, publishedId });
  }

  if (routePath === '/homepage/insights/ai-summarize' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = await summarizeInsightWithLlm(body);
    return ok(res, result);
  }

  return false;
}
