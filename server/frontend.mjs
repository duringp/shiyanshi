import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Script } from 'node:vm';
import { BASE_URL, PUBLIC_DIR, TRUST_PROXY } from './config.mjs';
import { MIME_TYPES } from './http.mjs';
import { publicHomepage } from './routes/homepage.mjs';
import { digest, precompress, sendText } from './transfer.mjs';

const read = (file) => readFile(path.join(PUBLIC_DIR, file), 'utf8');
const files = new Map();

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escXml(v) {
  return escHtml(v).replace(/'/g, '&apos;');
}

function resolveOrigin(req) {
  if (BASE_URL) return BASE_URL;
  const proto = String((TRUST_PROXY && req.headers['x-forwarded-proto']) || 'http').split(',')[0].trim();
  const host = String((TRUST_PROXY && req.headers['x-forwarded-host']) || req.headers.host || '127.0.0.1').split(',')[0].trim();
  return `${proto}://${host}`.replace(/\/+$/, '');
}

function absUrl(origin, target) {
  const s = String(target || '').trim();
  if (!s) return `${origin}/assets/img/hero.webp`;
  if (/^https?:\/\//i.test(s)) return s;
  return `${origin}${s.startsWith('/') ? '' : '/'}${s.replace(/^\.\//, '')}`;
}

async function asset(name, ext, text) {
  const hash = digest(text);
  const url = (name === 'site' ? '/assets/' : '/src/') + name + '.' + hash + ext;
  files.set(url, {
    variants: await precompress(Buffer.from(text)),
    headers: {
      'Content-Type': MIME_TYPES[ext],
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: 'W/"' + hash + '"',
      'X-Content-Type-Options': 'nosniff',
    },
  });
  return url;
}

// The HTML remains the source of truth for script order. Keep seed.js mock-only.
async function bundle(html, name) {
  for (const ext of ['.css', '.js']) {
    const js = ext === '.js';
    const tags = js
      ? /<script defer src="(\/src\/[\w-]+\.js)(?:\?[^"]*)?"><\/script>/g
      : /<link rel="stylesheet" href="(\/src\/[\w-]+\.css)(?:\?[^"]*)?"\s*\/>/g;
    const matches = [...html.matchAll(tags)].filter((m) => m[1] !== '/src/seed.js');
    if (!matches.length) throw Error('Missing ' + name + ext + ' sources');
    const parts = await Promise.all(
      matches.map(async ([, file]) => '/* ' + file + ' */\n' + (await read(file))),
    );
    const source = parts.join(js ? '\n;\n' : '\n');
    if (js) new Script(source, { filename: name + ext });
    const url = await asset(name, ext, source);
    const tag = js
      ? '<script defer src="' + url + '"></script>'
      : '<link rel="stylesheet" href="' + url + '" />';
    html = html.replace(tags, (original, file) =>
      file === '/src/seed.js' ? original : file === matches[0][1] ? tag : '',
    );
  }
  return html;
}

async function documentFile(html) {
  return {
    variants: await precompress(Buffer.from(html)),
    headers: {
      'Content-Type': MIME_TYPES['.html'],
      'Cache-Control': 'no-cache',
      ETag: 'W/"' + digest(html) + '"',
      'X-Content-Type-Options': 'nosniff',
    },
  };
}

const marker = '<template id="workspace-assets">';
const [entry, workspace] = (await read('login/index.html')).split(marker);
const login = await documentFile(
  (await bundle(entry, 'entry')) + marker + (await bundle(workspace, 'workspace')),
);
let home = await read('index.html');
for (const [file] of home.matchAll(/\/assets\/site-opt-[\da-f]+\.(?:js|css)/g)) {
  home = home.replaceAll(file, await asset('site', path.extname(file), await read(file)));
}
let lastHome;
function applySeoAndShare(template, pub, origin) {
  const share = pub.share || {};
  const title = share.title || '具身智能实验室 · 湖南科技学院';
  const description = share.description || '具身智能实验室官方主页，汇聚学术成果与行业实时热点。';
  const keywords = share.keywords || '具身智能实验室,机器人,行业热点,学术成果';
  const siteName = share.siteName || '具身智能实验室';
  const pageUrl = `${origin}/`;
  const ogImage = absUrl(origin, share.ogImage || '/assets/img/hero.webp');

  const ldItems = [
    ...(pub.insights?.news || []).slice(0, 6).map((n) => ({
      '@type': 'NewsArticle',
      headline: n.title,
      description: n.summary || n.title,
      datePublished: n.publishedAt,
      url: n.url || `${origin}/#insight=${encodeURIComponent(n.id)}`,
      publisher: { '@type': 'Organization', name: n.source || siteName },
    })),
    ...(pub.insights?.achievements || []).slice(0, 6).map((a) => ({
      '@type': 'CreativeWork',
      name: a.title,
      description: a.summary || a.title,
      url: a.url || `${origin}/#insight=${encodeURIComponent(a.id)}`,
    })),
  ];

  const ldJson = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'ResearchOrganization',
        name: siteName,
        url: pageUrl,
        description,
        logo: absUrl(origin, '/assets/img/school-badge.png'),
      },
      {
        '@type': 'WebSite',
        name: title,
        url: pageUrl,
        description,
      },
      ...(ldItems.length
        ? [
            {
              '@type': 'ItemList',
              name: '学术成果与行业实时热点',
              itemListElement: ldItems.map((item, idx) => ({
                '@type': 'ListItem',
                position: idx + 1,
                item,
              })),
            },
          ]
        : []),
    ],
  }).replaceAll('<', '\\u003c');

  const extraHead = [
    `<meta property="og:site_name" content="${escHtml(siteName)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escHtml(title)}">`,
    `<meta name="twitter:description" content="${escHtml(description)}">`,
    `<meta name="twitter:image" content="${escHtml(ogImage)}">`,
    `<link rel="canonical" href="${escHtml(pageUrl)}">`,
    `<link rel="alternate" type="application/rss+xml" title="${escHtml(siteName)} · 学术成果与行业前沿" href="${escHtml(origin)}/rss.xml">`,
    `<script type="application/ld+json">${ldJson}</script>`,
  ].join('\n');

  return template
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escHtml(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escHtml(description)}">`)
    .replace(/<meta name="keywords" content="[^"]*">/, `<meta name="keywords" content="${escHtml(keywords)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${escHtml(title)}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${escHtml(description)}">`)
    .replace(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${escHtml(pageUrl)}">`)
    .replace(/<meta property="og:image" content="[^"]*">/, `<meta property="og:image" content="${escHtml(ogImage)}">`)
    .replace('</head>', `${extraHead}\n</head>`);
}

function homepage(req) {
  // Recompute the public shape so timed recruitment changes and live news updates stay fresh.
  const origin = resolveOrigin(req);
  const pub = publicHomepage();
  const json = JSON.stringify(pub).replaceAll('<', '\\u003c');
  const cacheKey = `${origin}\n${json}`;
  if (lastHome?.cacheKey !== cacheKey) {
    const html = applySeoAndShare(home, pub, origin).replace(
      '<script src="/assets/site.',
      (match) => '<script type="application/json" id="hp-bootstrap">' + json + '</script>\n' + match,
    );
    lastHome = { cacheKey, file: documentFile(html) };
  }
  return lastHome.file;
}

function buildRobots(origin) {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /login/',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

function buildSitemap(origin) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    { loc: `${origin}/`, changefreq: 'daily', priority: '1.0' },
    { loc: `${origin}/rss.xml`, changefreq: 'hourly', priority: '0.7' },
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map(
      (u) =>
        `  <url><loc>${escXml(u.loc)}</loc><lastmod>${today}</lastmod><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`,
    ),
    '</urlset>',
    '',
  ].join('\n');
}

function buildRss(origin) {
  const pub = publicHomepage();
  const share = pub.share || {};
  const title = share.title || '具身智能实验室';
  const desc = share.description || '学术成果与行业实时热点';
  const items = [];
  for (const n of pub.insights?.news || []) {
    items.push({
      guid: n.id,
      title: `[${n.category || '行业热点'}] ${n.title}`,
      link: n.url || `${origin}/#insight=${encodeURIComponent(n.id)}`,
      description: n.summary || n.title,
      author: n.source || share.siteName || '具身智能实验室',
      pubDate: Number.isFinite(Date.parse(n.publishedAt)) ? new Date(n.publishedAt).toUTCString() : new Date().toUTCString(),
    });
  }
  for (const a of pub.insights?.achievements || []) {
    const parsedDate = a.date && Number.isFinite(Date.parse(a.date)) ? new Date(a.date) : new Date();
    items.push({
      guid: a.id,
      title: `[成果] ${a.title}`,
      link: a.url || `${origin}/#insight=${encodeURIComponent(a.id)}`,
      description: [a.venue, a.authors, a.summary].filter(Boolean).join(' · '),
      author: a.authors || share.siteName || '具身智能实验室',
      pubDate: parsedDate.toUTCString(),
    });
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    '  <channel>',
    `    <title>${escXml(title)} · 学术成果与行业前沿</title>`,
    `    <link>${escXml(origin)}/</link>`,
    `    <description>${escXml(desc)}</description>`,
    '    <language>zh-CN</language>',
    ...items.slice(0, 40).map(
      (it) =>
        `    <item><guid isPermaLink="false">${escXml(it.guid)}</guid><title>${escXml(it.title)}</title><link>${escXml(it.link)}</link><description>${escXml(it.description)}</description><author>${escXml(it.author)}</author><pubDate>${escXml(it.pubDate)}</pubDate></item>`,
    ),
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

export async function serveFrontend(req, res, pathname) {
  if (pathname === '/robots.txt') {
    const text = buildRobots(resolveOrigin(req));
    await sendText(res, text, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    return true;
  }
  if (pathname === '/sitemap.xml') {
    const text = buildSitemap(resolveOrigin(req));
    await sendText(res, text, {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    return true;
  }
  if (pathname === '/rss.xml') {
    const text = buildRss(resolveOrigin(req));
    await sendText(res, text, {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });
    return true;
  }
  let file = files.get(pathname);
  if (['/login', '/login/', '/login/index.html'].includes(pathname)) file = login;
  if (pathname === '/' || pathname === '/index.html') file = await homepage(req);
  if (!file) return false;
  await sendText(res, file.variants.identity, { ...file.headers }, 200, file.variants);
  return true;
}
