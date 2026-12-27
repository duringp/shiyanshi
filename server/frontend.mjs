import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Script } from 'node:vm';
import { PUBLIC_DIR } from './config.mjs';
import { MIME_TYPES } from './http.mjs';
import { publicHomepage } from './routes/homepage.mjs';
import { digest, precompress, sendText } from './transfer.mjs';

const read = (file) => readFile(path.join(PUBLIC_DIR, file), 'utf8');
const files = new Map();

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
function homepage() {
  // Recompute the public shape so timed recruitment changes don't depend on a write.
  const json = JSON.stringify(publicHomepage()).replaceAll('<', '\\u003c');
  if (lastHome?.json !== json) {
    const html = home.replace(
      '<script src="/assets/site.',
      (match) => '<script type="application/json" id="hp-bootstrap">' + json + '</script>\n' + match,
    );
    lastHome = { json, file: documentFile(html) };
  }
  return lastHome.file;
}

export async function serveFrontend(req, res, pathname) {
  let file = files.get(pathname);
  if (['/login', '/login/', '/login/index.html'].includes(pathname)) file = login;
  if (pathname === '/' || pathname === '/index.html') file = await homepage();
  if (!file) return false;
  await sendText(res, file.variants.identity, { ...file.headers }, 200, file.variants);
  return true;
}
