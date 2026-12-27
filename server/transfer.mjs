import { createHash } from 'node:crypto';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { promisify } from 'node:util';

const br = promisify(brotliCompress);
const gz = promisify(gzip);

export function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 24);
}

function encoding(req, length) {
  if (length < 1024) return 'identity';
  const weights = new Map();
  for (const item of (req.headers['accept-encoding'] || '').toLowerCase().split(',')) {
    const [name, q = '1'] = item.trim().split(/\s*;\s*q\s*=\s*/);
    weights.set(name, Number(q));
  }
  const quality = (name) => weights.get(name) ?? weights.get('*') ?? 0;
  const best = quality('br') >= quality('gzip') ? 'br' : 'gzip';
  return quality(best) > 0 && quality(best) >= (weights.get('identity') ?? 0) ? best : 'identity';
}

async function compress(body, name, quality) {
  if (name === 'br') return br(body, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } });
  if (name === 'gzip') return gz(body, { level: quality });
  return body;
}

// Shared immutable assets are compressed once. Dynamic JSON uses the async pool at low cost.
export async function precompress(body) {
  const [brotli, gzip] = await Promise.all([compress(body, 'br', 5), compress(body, 'gzip', 6)]);
  return { identity: body, br: brotli, gzip };
}

export function notModified(req, res, headers) {
  const tag = headers.ETag?.replace(/^W\//, '');
  if (
    !tag ||
    !req.headers['if-none-match']
      ?.split(',')
      .some((v) => v.trim() === '*' || v.trim().replace(/^W\//, '') === tag)
  )
    return false;
  res.writeHead(304, headers);
  res.end();
  return true;
}

export async function sendText(res, body, headers, status = 200, variants = null) {
  const req = res.req;
  headers.Vary = 'Accept-Encoding';
  if (notModified(req, res, headers)) return;
  let name = encoding(req, Buffer.byteLength(body));
  let bytes;
  try {
    bytes = variants ? variants[name] : await compress(body, name, 3);
  } catch {
    name = 'identity';
    bytes = body;
  }
  if (res.destroyed) return;
  if (name !== 'identity') headers['Content-Encoding'] = name;
  headers['Content-Length'] = Buffer.byteLength(bytes);
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' ? undefined : bytes);
}
