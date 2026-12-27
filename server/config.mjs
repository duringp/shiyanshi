import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

// Load local .env if present (without overriding existing process.env)
function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!Object.hasOwn(process.env, key)) process.env[key] = val;
  }
}
loadDotEnv();

export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const STORAGE_DIR = path.resolve(ROOT_DIR, process.env.STORAGE_DIR || 'storage');
export const MEDIA_DIR = path.join(STORAGE_DIR, 'media');
export const DB_PATH = path.resolve(ROOT_DIR, process.env.DB_PATH || process.env.DATABASE_PATH || path.join(STORAGE_DIR, 'lab.sqlite'));

export const HOST = process.env.HOST || '127.0.0.1';
export const PORT = Number(process.env.PORT || 4188);
const rawBasePath = String(process.env.APP_BASE_PATH || process.env.BASE_PATH || '').trim();
export const BASE_PATH = rawBasePath && rawBasePath !== '/' ? '/' + rawBasePath.replace(/^\/+|\/+$/g, '') : '';
const rawBaseUrl = String(process.env.BASE_URL || '').trim().replace(/\/+$/, '');
const rawPublicOrigin = String(process.env.PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
export const BASE_URL = rawBaseUrl || (rawPublicOrigin ? `${rawPublicOrigin}${BASE_PATH}` : '');
export const COOKIE_SECURE = process.env.COOKIE_SECURE === '1' || process.env.COOKIE_SECURE === 'true';
export const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';
export const SESSION_COOKIE = process.env.SESSION_COOKIE || 'lab_session';
export const SESSION_TTL_MS = Number(process.env.SESSION_TTL_DAYS || 14) * 86400 * 1000;

export const INIT_ADMIN_USER = process.env.INIT_ADMIN_USER || 'teacher';
export const INIT_ADMIN_PASSWORD = process.env.INIT_ADMIN_PASSWORD || 'Lab@123456';
export const INIT_ADMIN_NAME = process.env.INIT_ADMIN_NAME || '系统管理员';
export const INIT_ADMIN_EMAIL = process.env.INIT_ADMIN_EMAIL || '';
export const SEED_DEMO = process.env.SEED_DEMO === '1' || process.env.SEED_DEMO === 'true';

export const LLM_API_URL = process.env.LLM_API_URL || process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
export const LLM_API_KEY = process.env.LLM_API_KEY || process.env.DEEPSEEK_API_KEY || '';
export const LLM_MODEL = process.env.LLM_MODEL || process.env.DEEPSEEK_MODEL || 'deepseek-chat';
export const LLM_RATE_LIMIT_PER_10M = Math.max(1, Number(process.env.LLM_RATE_LIMIT_PER_10M || 20));
export const NEWS_RSS_URLS = (process.env.NEWS_RSS_URLS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export const CHECKIN_CODE_TTL_SEC = Number(process.env.CHECKIN_CODE_TTL_SEC || 180);
export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_MB || 100) * 1024 * 1024;
