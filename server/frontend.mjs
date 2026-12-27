import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Script } from 'node:vm';
import { BASE_PATH, BASE_URL, PUBLIC_DIR, TRUST_PROXY } from './config.mjs';
import { MIME_TYPES } from './http.mjs';
import { publicHomepage } from './routes/homepage.mjs';
import { digest, precompress, sendText } from './transfer.mjs';

const read = (file) => readFile(path.join(PUBLIC_DIR, file), 'utf8');
const files = new Map();

function buildBasePathShim(base) {
  if (!base) return '';
  const code = `(function(){
  var B=${JSON.stringify(base)};
  window.__APP_BASE__=B;
  var RO=/^\\/(api|media|assets|src|login|events|sitemap\\.xml|robots\\.txt)(?:[/?#]|$)/;
  function P(u){
    if(typeof u!=='string'||!u)return u;
    if(u.indexOf(location.origin+'/')===0)return location.origin+P(u.slice(location.origin.length));
    if(u===B||u.indexOf(B+'/')===0)return u;
    if(u==='/'||u.indexOf('/?')===0||u.indexOf('/#')===0)return B+u;
    if(RO.test(u))return B+u;
    return u;
  }
  window.__appUrl=P;
  function H(s){
    if(typeof s!=='string'||s.indexOf('/')<0)return s;
    return s.replace(/\\b(href|src|poster|data-src)=(["'])([^"']*)\\2/gi,function(m,a,q,v){return a+'='+q+P(v)+q;});
  }
  var of=window.fetch;
  if(of)window.fetch=function(i,o){
    if(typeof i==='string')i=P(i);
    else if(i instanceof URL)i=P(i.href);
    else if(typeof Request!=='undefined'&&i instanceof Request){var nu=P(i.url);if(nu!==i.url)i=new Request(nu,i);}
    return of.call(this,i,o);
  };
  var OE=window.EventSource;
  if(OE){
    function ES(u,o){return o!==undefined?new OE(P(String(u)),o):new OE(P(String(u)));}
    ES.prototype=OE.prototype;ES.CONNECTING=OE.CONNECTING;ES.OPEN=OE.OPEN;ES.CLOSED=OE.CLOSED;
    window.EventSource=ES;
  }
  var ox=XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open=function(m,u){var a=[].slice.call(arguments);a[1]=P(String(u||''));return ox.apply(this,a);};
  var ow=window.open;
  if(ow)window.open=function(u){var a=[].slice.call(arguments);if(typeof u==='string')a[0]=P(u);return ow.apply(this,a);};
  var sa=Element.prototype.setAttribute;
  Element.prototype.setAttribute=function(n,v){
    if(/^(href|src|poster|data-src)$/i.test(String(n)))v=P(String(v));
    return sa.call(this,n,v);
  };
  var ih=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');
  if(ih&&ih.set)Object.defineProperty(Element.prototype,'innerHTML',{configurable:true,get:ih.get,set:function(v){ih.set.call(this,H(v));}});
  var ia=Element.prototype.insertAdjacentHTML;
  if(ia)Element.prototype.insertAdjacentHTML=function(p,v){return ia.call(this,p,H(v));};
  [['HTMLImageElement','src'],['HTMLAnchorElement','href'],['HTMLIFrameElement','src'],['HTMLMediaElement','src'],['HTMLVideoElement','poster'],['HTMLScriptElement','src'],['HTMLLinkElement','href'],['HTMLSourceElement','src']].forEach(function(pair){
    var C=window[pair[0]],k=pair[1],d=C&&Object.getOwnPropertyDescriptor(C.prototype,k);
    if(d&&d.set)Object.defineProperty(C.prototype,k,{configurable:true,get:d.get,set:function(v){d.set.call(this,P(String(v)));}});
  });
})();`;
  new Script(code, { filename: 'base-path-shim.js' });
  return '<script>' + code + '</script>\n';
}

function rewriteStaticHtml(html, base) {
  if (!base) return html;
  const shim = buildBasePathShim(base);
  return html
    .replace('<head>', '<head>\n' + shim)
    .replace(/\b(href|src)=(["'])(\/(?:login|assets|src|media|sitemap\.xml|robots\.txt)(?:[/?#][^"']*)?|\/)\2/gi, (m, a, q, v) => {
      if (v === base || v.startsWith(base + '/')) return m;
      return `${a}=${q}${base}${v}${q}`;
    });
}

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
  return `${proto}://${host}${BASE_PATH}`.replace(/\/+$/, '');
}

function absUrl(origin, target) {
  const s = String(target || '').trim();
  if (!s) return `${origin}/assets/img/hero.webp`;
  if (/^https?:\/\//i.test(s)) return s;
  return `${origin}${s.startsWith('/') ? '' : '/'}${s.replace(/^\.\//, '')}`;
}

async function asset(name, ext, text) {
  const hash = digest(text);
  const internalUrl = (name === 'site' ? '/assets/' : '/src/') + name + '.' + hash + ext;
  files.set(internalUrl, {
    variants: await precompress(Buffer.from(text)),
    headers: {
      'Content-Type': MIME_TYPES[ext],
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: 'W/"' + hash + '"',
      'X-Content-Type-Options': 'nosniff',
    },
  });
  return BASE_PATH + internalUrl;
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
const loginHtml = rewriteStaticHtml(
  (await bundle(entry, 'entry')) + marker + (await bundle(workspace, 'workspace')),
  BASE_PATH,
);
const login = await documentFile(loginHtml);
const diagramFrame = BASE_PATH
  ? await documentFile(
      (await read('src/diagrams/frame.html')).replaceAll('src="/src/', `src="${BASE_PATH}/src/`),
    )
  : null;
let home = await read('index.html');
for (const [file] of home.matchAll(/\/assets\/site-opt-[\da-f]+\.(?:js|css)/g)) {
  home = home.replaceAll(file, await asset('site', path.extname(file), await read(file)));
}
home = rewriteStaticHtml(home, BASE_PATH);
let lastHome;
function applySeoAndShare(template, pub, origin) {
  const share = pub.share || {};
  const title = share.title || '具身智能实验室 · 湖南科技学院';
  const description = share.description || '湖南科技学院具身智能实验室官方主页——以赛促学、软硬结合，深耕物联网、电子设计与无人机智能导航三大赛道。';
  const keywords = share.keywords || '具身智能实验室,湖南科技学院,电子设计竞赛,物联网竞赛,智能导航大赛,无人机,嵌入式';
  const siteName = share.siteName || '具身智能实验室';
  const pageUrl = `${origin}/`;
  const ogImage = absUrl(origin, share.ogImage || '/assets/img/hero.webp');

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
    ],
  }).replaceAll('<', '\\u003c');

  const extraHead = [
    `<meta property="og:site_name" content="${escHtml(siteName)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escHtml(title)}">`,
    `<meta name="twitter:description" content="${escHtml(description)}">`,
    `<meta name="twitter:image" content="${escHtml(ogImage)}">`,
    `<link rel="canonical" href="${escHtml(pageUrl)}">`,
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
  // Recompute the public shape so timed recruitment changes don't depend on a write.
  const origin = resolveOrigin(req);
  const pub = publicHomepage();
  const json = JSON.stringify(pub).replaceAll('<', '\\u003c');
  const cacheKey = `${origin}\n${json}`;
  if (lastHome?.cacheKey !== cacheKey) {
    const html = applySeoAndShare(home, pub, origin).replace(
      `<script src="${BASE_PATH}/assets/site.`,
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
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `  <url><loc>${escXml(origin)}/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>`,
    '</urlset>',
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
  let file = files.get(pathname);
  if (['/login', '/login/', '/login/index.html'].includes(pathname)) file = login;
  if (pathname === '/src/diagrams/frame.html' && diagramFrame) file = diagramFrame;
  if (pathname === '/' || pathname === '/index.html') file = await homepage(req);
  if (!file) return false;
  await sendText(res, file.variants.identity, { ...file.headers }, 200, file.variants);
  return true;
}
