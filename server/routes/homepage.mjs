import fsp from 'node:fs/promises';
import path from 'node:path';
import { recordAudit, requirePerm, requireUser } from '../auth.mjs';
import { PUBLIC_DIR } from '../config.mjs';
import { DEFAULT_SHARE_CONFIG, getKv, setKv, uid } from '../db.mjs';
import { HttpError, ok, readBody, readJsonBody, saveMediaFile } from '../http.mjs';
import { buildPublicRecruitStatus } from './recruit.mjs';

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

function getHomepageData() {
  const hp = getKv('homepage_data', { text: {}, images: {}, works: [], members: [], docs: [] });
  hp.share = { ...DEFAULT_SHARE_CONFIG, ...(hp.share || {}) };
  return hp;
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
  // Public endpoint for official landing page
  if (routePath === '/homepage/public' && req.method === 'GET') {
    return ok(res, publicHomepage());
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

  if (routePath === '/homepage/share' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const s = body.share || body || {};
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
    await persistHomepage(hp);
    recordAudit(user.name, '更新官网分享卡片与 SEO 配置', user.id);
    return ok(res, { share: hp.share });
  }

  return false;
}
