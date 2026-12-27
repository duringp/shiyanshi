import { notModified, sendText } from './transfer.mjs';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { MAX_UPLOAD_BYTES, MEDIA_DIR } from './config.mjs';

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

export class HttpError extends Error {
  constructor(status, message, extraHeaders = {}) {
    super(message);
    this.status = status;
    this.extraHeaders = extraHeaders;
  }
}

export function ok(res, data = { ok: true }, status = 200, extraHeaders = {}) {
  const body = JSON.stringify({ data: res.workspaceSync ? res.workspaceSync(data) : data });
  return sendText(res, body, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  }, status);
}

export function fail(res, status, message, extraHeaders = {}) {
  const body = JSON.stringify({ message: String(message || '请求失败') });
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

export async function readRawBody(req, maxBytes = MAX_UPLOAD_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new HttpError(413, `请求体超出大小限制（最大 ${Math.round(maxBytes / 1048576)}MB）`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  const raw = await readRawBody(req, maxBytes);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw new HttpError(400, '请求体不是有效的 JSON 格式');
  }
}

// RFC 7578 binary-safe multipart/form-data parser
export async function readMultipartBody(req, maxBytes = MAX_UPLOAD_BYTES + 2 * 1024 * 1024) {
  const ct = String(req.headers['content-type'] || '');
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(ct);
  if (!m) throw new HttpError(400, '无效的 multipart/form-data 请求');
  const boundary = m[1] || m[2];
  const raw = await readRawBody(req, maxBytes);

  const fields = {};
  const files = {};
  const addField = (k, v) => {
    if (!Object.hasOwn(fields, k)) fields[k] = v;
    else if (Array.isArray(fields[k])) fields[k].push(v);
    else fields[k] = [fields[k], v];
  };
  const addFile = (k, f) => {
    if (!Object.hasOwn(files, k)) files[k] = [f];
    else files[k].push(f);
  };

  const delim = Buffer.from(`--${boundary}`);
  const crlf2 = Buffer.from('\r\n\r\n');
  let pos = raw.indexOf(delim);
  while (pos !== -1) {
    pos += delim.length;
    if (raw[pos] === 0x2d && raw[pos + 1] === 0x2d) break; // -- closing boundary
    if (raw[pos] === 0x0d && raw[pos + 1] === 0x0a) pos += 2;
    const nextPos = raw.indexOf(delim, pos);
    if (nextPos === -1) break;

    let partEnd = nextPos;
    if (raw[partEnd - 2] === 0x0d && raw[partEnd - 1] === 0x0a) partEnd -= 2;

    const headerEnd = raw.indexOf(crlf2, pos);
    if (headerEnd === -1 || headerEnd > partEnd) {
      pos = nextPos;
      continue;
    }

    const headerStr = raw.subarray(pos, headerEnd).toString('utf8');
    const bodyBuf = raw.subarray(headerEnd + 4, partEnd);
    const headers = {};
    for (const line of headerStr.split('\r\n')) {
      const idx = line.indexOf(':');
      if (idx > 0) headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
    const disp = headers['content-disposition'] || '';
    const nameMatch = /name="([^"]+)"/.exec(disp);
    if (nameMatch) {
      const fieldName = nameMatch[1];
      const fnStar = /filename\*=UTF-8''([^;\r\n]+)/i.exec(disp);
      const fnPlain = /filename="([^"]*)"/.exec(disp);
      if (fnStar || fnPlain) {
        let filename = fnStar ? decodeURIComponent(fnStar[1]) : fnPlain[1];
        try {
          // Handle browsers that send UTF-8 filenames raw
          filename = path.basename(filename || 'upload.bin');
        } catch {
          filename = 'upload.bin';
        }
        addFile(fieldName, {
          name: filename,
          type: headers['content-type'] || 'application/octet-stream',
          size: bodyBuf.length,
          buffer: bodyBuf,
        });
      } else {
        addField(fieldName, bodyBuf.toString('utf8'));
      }
    }
    pos = nextPos;
  }

  return { fields, files };
}

export async function readBody(req, maxBytes = MAX_UPLOAD_BYTES) {
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (ct.includes('multipart/form-data')) {
    return { isMultipart: true, ...(await readMultipartBody(req, maxBytes)) };
  }
  return { isMultipart: false, fields: await readJsonBody(req), files: {} };
}

export function sanitizeExt(filename, allowedExts) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (!ext || !/^\.[a-z0-9]{1,8}$/.test(ext)) {
    throw new HttpError(400, '不支持的文件扩展名');
  }
  if (allowedExts && !allowedExts.includes(ext)) {
    throw new HttpError(400, `不支持的文件类型：${ext}`);
  }
  return ext;
}

export async function saveMediaFile(category, file, { allowedExts, maxBytes = MAX_UPLOAD_BYTES, keepSubpath = '' } = {}) {
  if (!file || !file.buffer || !file.buffer.length) {
    throw new HttpError(400, '请选择要上传的文件');
  }
  if (file.size > maxBytes) {
    throw new HttpError(413, `文件超过大小限制（最大 ${Math.round(maxBytes / 1048576)}MB）`);
  }
  const ext = sanitizeExt(file.name, allowedExts);
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const sub = keepSubpath ? path.join(category, keepSubpath, ym) : path.join(category, ym);
  const absDir = path.join(MEDIA_DIR, sub);
  await fsp.mkdir(absDir, { recursive: true });
  const id = crypto.randomBytes(10).toString('hex');
  const diskName = `${id}${ext}`;
  const absPath = path.join(absDir, diskName);
  await fsp.writeFile(absPath, file.buffer);
  const relUrl = `/media/${sub.split(path.sep).join('/')}/${diskName}`;
  return {
    id,
    name: file.name,
    ext: ext.slice(1).toUpperCase(),
    size: file.size,
    url: relUrl,
    absPath,
    mime: MIME_TYPES[ext] || file.type || 'application/octet-stream',
  };
}

export async function streamFile(req, res, filePath, { cacheControl = 'no-cache', downloadName = '' } = {}) {
  let info;
  try {
    info = await fsp.stat(filePath);
    if (info.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      info = await fsp.stat(filePath);
    }
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }

  const ext = path.extname(filePath).toLowerCase();
  const headers = {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
  };
  if (!cacheControl.includes('no-store')) {
    headers.ETag = 'W/"' + info.size + '-' + info.mtimeMs + '"';
    if (notModified(req, res, headers)) return true;
    if (!req.headers.range && !downloadName && ['.css','.js','.mjs','.html','.json','.svg'].includes(ext)) {
      delete headers['Accept-Ranges'];
      await sendText(res, await fsp.readFile(filePath), headers);
      return true;
    }
  }
  if (downloadName) {
    headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`;
  }

  let start = 0;
  let end = info.size - 1;
  let status = 200;
  if (req.headers.range && info.size > 0) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    if (m) {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), end) : end;
      if (start > end || start >= info.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${info.size}` });
        res.end();
        return true;
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
    }
  }

  headers['Content-Length'] = info.size === 0 ? 0 : end - start + 1;
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || info.size === 0) {
    res.end();
    return true;
  }
  const stream = fs.createReadStream(filePath, { start, end });
  stream.on('error', () => {
    if (!res.writableEnded) res.end();
  });
  stream.pipe(res);
  return true;
}

export function resolveSafe(baseDir, rawRelPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawRelPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const resolved = path.resolve(baseDir, '.' + (decoded.startsWith('/') ? decoded : '/' + decoded));
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}
