import crypto from 'node:crypto';
import { CHECKIN_CODE_TTL_SEC } from './config.mjs';
import { getKv } from './db.mjs';

// ── Rolling Check-in Code Engine ────────────────────────────────────────
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function codeForSlot(slot) {
  const secret = getKv('checkin_secret', 'lab-checkin-secret');
  const digest = crypto.createHmac('sha256', String(secret)).update(String(slot)).digest();
  let out = '';
  for (let i = 0; i < 8; i++) out += ALPHABET[digest[i] % ALPHABET.length];
  return out;
}

export function getCurrentCheckinCode(nowMs = Date.now()) {
  const ttlMs = CHECKIN_CODE_TTL_SEC * 1000;
  const slot = Math.floor(nowMs / ttlMs);
  const code = codeForSlot(slot);
  const nextSlotMs = (slot + 1) * ttlMs;
  const secondsLeft = Math.max(1, Math.ceil((nextSlotMs - nowMs) / 1000));
  return { code, secondsLeft, slot };
}

export function verifyCheckinCode(inputCode, nowMs = Date.now()) {
  const clean = String(inputCode || '').trim().toUpperCase();
  if (!clean) return { valid: false, remainingSeconds: 0 };
  const ttlMs = CHECKIN_CODE_TTL_SEC * 1000;
  const graceMs = 60 * 1000;
  const slot = Math.floor(nowMs / ttlMs);
  const curCode = codeForSlot(slot);
  if (clean === curCode) {
    const remainingSeconds = Math.max(1, Math.ceil(((slot + 1) * ttlMs - nowMs) / 1000));
    return { valid: true, remainingSeconds };
  }
  const prevCode = codeForSlot(slot - 1);
  const elapsedInSlot = nowMs - slot * ttlMs;
  if (clean === prevCode && elapsedInSlot <= graceMs) {
    const remainingSeconds = Math.max(1, Math.ceil((graceMs - elapsedInSlot) / 1000));
    return { valid: true, remainingSeconds };
  }
  return { valid: false, remainingSeconds: 0 };
}

// ── Pure-JS ISO/IEC 18004 QR Code Generator (ECC Level L, Versions 1-6) ──
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const rem = new Uint8Array(ecLen);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let i = 0; i < ecLen; i++) rem[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return rem;
}

// Version specs (ECC Level L, single block for v1-v5, 2 blocks for v6)
const QR_VERSIONS = [
  null,
  { size: 21, dataBytes: 19, ecPerBlock: 7, blocks: 1, align: [] },
  { size: 25, dataBytes: 34, ecPerBlock: 10, blocks: 1, align: [6, 18] },
  { size: 29, dataBytes: 55, ecPerBlock: 15, blocks: 1, align: [6, 22] },
  { size: 33, dataBytes: 80, ecPerBlock: 20, blocks: 1, align: [6, 26] },
  { size: 37, dataBytes: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
  { size: 41, dataBytes: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] },
];

function buildQrMatrix(text) {
  const payload = Buffer.from(String(text), 'utf8');
  let ver = 1;
  while (ver < QR_VERSIONS.length && payload.length + 2 > QR_VERSIONS[ver].dataBytes) ver++;
  if (ver >= QR_VERSIONS.length) ver = QR_VERSIONS.length - 1;
  const spec = QR_VERSIONS[ver];
  const bytes = payload.subarray(0, spec.dataBytes - 2);

  // Encode byte mode (0100), 8-bit length, payload, terminator, pad
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = spec.dataBytes * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    codewords.push(b);
  }
  const pads = [0xec, 0x11];
  let pi = 0;
  while (codewords.length < spec.dataBytes) codewords.push(pads[pi++ % 2]);

  // Split into blocks & interleave
  const blockLen = spec.dataBytes / spec.blocks;
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = codewords.slice(b * blockLen, (b + 1) * blockLen);
    dataBlocks.push(slice);
    ecBlocks.push(Array.from(rsRemainder(slice, spec.ecPerBlock)));
  }
  const finalBytes = [];
  for (let i = 0; i < blockLen; i++) for (const blk of dataBlocks) finalBytes.push(blk[i]);
  for (let i = 0; i < spec.ecPerBlock; i++) for (const blk of ecBlocks) finalBytes.push(blk[i]);

  const n = spec.size;
  const mat = Array.from({ length: n }, () => new Int8Array(n)); // 0=unset, 1=dark, -1=light
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));
  const setFunc = (r, c, dark) => {
    if (r >= 0 && r < n && c >= 0 && c < n) {
      mat[r][c] = dark ? 1 : -1;
      isFunc[r][c] = 1;
    }
  };

  // Finder patterns + separators
  const drawFinder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const dark =
          r >= 0 && r <= 6 && c >= 0 && c <= 6 &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setFunc(r0 + r, c0 + c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Alignment patterns
  for (const r of spec.align) {
    for (const c of spec.align) {
      if (isFunc[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }
  // Dark module
  setFunc(n - 8, 8, true);

  // Reserve format info areas
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunc[8][n - 1 - i] = 1;
    isFunc[n - 1 - i][8] = 1;
  }

  // Place data bits (mask 0: (r + c) % 2 === 0)
  const bitStream = [];
  for (const b of finalBytes) for (let i = 7; i >= 0; i--) bitStream.push((b >> i) & 1);
  let bitIdx = 0;
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (isFunc[r][c]) continue;
        const bit = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
        const masked = bit ^ ((r + c) % 2 === 0 ? 1 : 0);
        mat[r][c] = masked ? 1 : -1;
      }
    }
    upward = !upward;
  }

  // Format bits for ECC Level L (01) + Mask 0 (000) -> 01000 -> BCH+XOR = 0x77c4 (111011111000100)
  const fmtBits = 0x77c4;
  for (let i = 0; i < 15; i++) {
    const dark = ((fmtBits >> (14 - i)) & 1) === 1;
    if (i < 6) mat[8][i] = dark ? 1 : -1;
    else if (i === 6) mat[8][7] = dark ? 1 : -1;
    else if (i === 7) mat[8][8] = dark ? 1 : -1;
    else if (i === 8) mat[7][8] = dark ? 1 : -1;
    else mat[14 - i][8] = dark ? 1 : -1;

    if (i < 8) mat[n - 1 - i][8] = dark ? 1 : -1;
    else mat[8][n - 15 + i] = dark ? 1 : -1;
  }

  return mat;
}

export function qrSvgDataUri(text) {
  const mat = buildQrMatrix(text);
  const n = mat.length;
  const quiet = 4;
  const total = n + quiet * 2;
  let pathD = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c] === 1) {
        pathD += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${pathD}" fill="#181c24"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}
