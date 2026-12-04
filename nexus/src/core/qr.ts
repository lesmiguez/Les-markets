/**
 * QR Code generator (ISO/IEC 18004 Model 2), written for NEXUS.
 * Byte mode with UTF-8, versions 1–40, error-correction levels L/M/Q/H,
 * Reed–Solomon over GF(256) and all eight mask patterns with penalty scoring.
 * Pure functions, no dependencies.
 */

export type Ecc = 'L' | 'M' | 'Q' | 'H';
export interface Qr {
  version: number;
  ecc: Ecc;
  mask: number;
  size: number;
  /** Row-major; true = dark module. */
  modules: boolean[][];
  /** Bytes of payload encoded. */
  bytes: number;
}

const ECC_ORDER: Ecc[] = ['L', 'M', 'Q', 'H'];
const FORMAT_BITS: Record<Ecc, number> = { L: 1, M: 0, Q: 3, H: 2 };

// Error-correction codewords per block, index [ecc][version].
const ECC_PER_BLOCK: Record<Ecc, number[]> = {
  L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
// Number of error-correction blocks, index [ecc][version].
const NUM_BLOCKS: Record<Ecc, number[]> = {
  L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};

/** Data + error-correction modules available in a version, excluding function patterns. */
export function rawDataModules(ver: number): number {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const n = Math.floor(ver / 7) + 2;
    r -= (25 * n - 10) * n - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}
/** Data codewords (bytes) a version/level can hold, including mode and length headers. */
export function dataCodewords(ver: number, ecc: Ecc): number {
  return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ecc][ver] * NUM_BLOCKS[ecc][ver];
}
/** Maximum payload bytes in byte mode. */
export function byteCapacity(ver: number, ecc: Ecc): number {
  const bits = dataCodewords(ver, ecc) * 8 - 4 - (ver <= 9 ? 8 : 16);
  return Math.max(0, Math.floor(bits / 8));
}

// ── GF(256) arithmetic, polynomial 0x11D ──
function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}
export function rsDivisor(degree: number): number[] {
  const res = new Array<number>(degree).fill(0);
  res[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      res[j] = gfMul(res[j], root);
      if (j + 1 < degree) res[j] ^= res[j + 1];
    }
    root = gfMul(root, 2);
  }
  return res;
}
export function rsRemainder(data: number[], divisor: number[]): number[] {
  const res = divisor.map(() => 0);
  for (const b of data) {
    const f = b ^ (res.shift() as number);
    res.push(0);
    divisor.forEach((c, i) => (res[i] ^= gfMul(c, f)));
  }
  return res;
}

function alignmentPositions(ver: number): number[] {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2;
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
  const res = [6];
  for (let pos = ver * 4 + 17 - 7; res.length < n; pos -= step) res.splice(1, 0, pos);
  return res;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Penalty score of a finished symbol (lower is better); the four rules of the standard. */
export function penalty(m: boolean[][]): number {
  const size = m.length;
  let score = 0;
  const finder = (h: number[]) => {
    // h: last 7 run lengths, h[0] most recent. Looks for 1:1:3:1:1 dark-light pattern with 4-light margin.
    const n = h[1];
    const core = n > 0 && h[2] === n && h[3] === n * 3 && h[4] === n && h[5] === n;
    return (core && h[0] >= n * 4 && h[6] >= n ? 1 : 0) + (core && h[6] >= n * 4 && h[0] >= n ? 1 : 0);
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let a = 0; a < size; a++) {
      let color = false, run = 0;
      const hist = [0, 0, 0, 0, 0, 0, 0];
      const push = (r: number) => {
        if (hist[0] === 0) r += size; // light border before the first run
        hist.pop();
        hist.unshift(r);
      };
      for (let b = 0; b < size; b++) {
        const v = pass === 0 ? m[a][b] : m[b][a];
        if (v === color) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score++;
        } else {
          push(run);
          if (!color) score += finder(hist) * 40;
          color = v;
          run = 1;
        }
      }
      // terminate the line: treat the border as light
      if (color) {
        push(run);
        run = 0;
      }
      run += size;
      push(run);
      score += finder(hist) * 40;
    }
  }
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) score += 3;
  let dark = 0;
  for (const row of m) for (const c of row) if (c) dark++;
  const total = size * size;
  score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

export interface QrOptions {
  ecc?: Ecc;
  /** Force a version (1–40); otherwise the smallest that fits. */
  version?: number;
  /** Force a mask (0–7); otherwise the lowest-penalty mask. */
  mask?: number;
  /** Raise the error-correction level when it fits in the chosen version at no size cost. */
  boost?: boolean;
}

const utf8 = (s: string) => Array.from(new TextEncoder().encode(s));

export function encodeQr(input: string | Uint8Array | number[], opts: QrOptions = {}): Qr {
  const data = typeof input === 'string' ? utf8(input) : Array.from(input);
  let ecc: Ecc = opts.ecc ?? 'M';
  let ver = opts.version ?? 0;
  if (ver) {
    if (ver < 1 || ver > 40 || !Number.isInteger(ver)) throw new Error('Version must be 1–40');
    if (data.length > byteCapacity(ver, ecc)) throw new Error(`Too much data for version ${ver}-${ecc} (${data.length} bytes, capacity ${byteCapacity(ver, ecc)})`);
  } else {
    for (ver = 1; ver <= 40 && data.length > byteCapacity(ver, ecc); ver++);
    if (ver > 40) throw new Error(`Too much data for a QR code at level ${ecc} (${data.length} bytes, maximum ${byteCapacity(40, ecc)})`);
  }
  if (opts.boost) for (const e of ECC_ORDER.slice(ECC_ORDER.indexOf(ecc) + 1)) if (data.length <= byteCapacity(ver, e)) ecc = e;

  // ── Bit stream: mode 0100, length, payload, terminator, padding ──
  const bits: number[] = [];
  const put = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  put(4, 4);
  put(data.length, ver <= 9 ? 8 : 16);
  for (const b of data) put(b, 8);
  const capBits = dataCodewords(ver, ecc) * 8;
  put(0, Math.min(4, capBits - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capBits; pad ^= 0xec ^ 0x11) put(pad, 8);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) codewords.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  // ── Split into blocks, add Reed–Solomon, interleave ──
  const nBlocks = NUM_BLOCKS[ecc][ver];
  const eccLen = ECC_PER_BLOCK[ecc][ver];
  const rawCw = Math.floor(rawDataModules(ver) / 8);
  const nShort = nBlocks - (rawCw % nBlocks);
  const shortLen = Math.floor(rawCw / nBlocks);
  const div = rsDivisor(eccLen);
  const blocks: number[][] = [];
  for (let i = 0, k = 0; i < nBlocks; i++) {
    const dat = codewords.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1));
    k += dat.length;
    const ec = rsRemainder(dat, div);
    if (i < nShort) dat.push(0); // placeholder, skipped when interleaving
    blocks.push(dat.concat(ec));
  }
  const all: number[] = [];
  for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => {
    if (i !== shortLen - eccLen || j >= nShort) all.push(b[i]);
  });

  // ── Function patterns ──
  const size = ver * 4 + 17;
  const m: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fn: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const setFn = (x: number, y: number, dark: boolean) => {
    m[y][x] = dark;
    fn[y][x] = true;
  };
  for (let i = 0; i < size; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }
  const finderAt = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      const x = cx + dx, y = cy + dy;
      if (x >= 0 && x < size && y >= 0 && y < size) setFn(x, y, d !== 2 && d !== 4);
    }
  };
  finderAt(3, 3);
  finderAt(size - 4, 3);
  finderAt(3, size - 4);
  const align = alignmentPositions(ver);
  align.forEach((ax, i) => align.forEach((ay, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFn(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const drawFormat = (mask: number) => {
    const d = (FORMAT_BITS[ecc] << 3) | mask;
    let rem = d;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const b = ((d << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((b >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) setFn(8, i, bit(i));
    setFn(8, 7, bit(6));
    setFn(8, 8, bit(7));
    setFn(7, 8, bit(8));
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, bit(i));
    setFn(8, size - 8, true);
  };
  drawFormat(0); // reserves the format area
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const b = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((b >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3), c = Math.floor(i / 3);
      setFn(a, c, dark);
      setFn(c, a, dark);
    }
  }

  // ── Data placement in the zig-zag ──
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j;
      const upward = ((right + 1) & 2) === 0;
      const y = upward ? size - 1 - vert : vert;
      if (!fn[y][x] && i < all.length * 8) {
        m[y][x] = ((all[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
        i++;
      }
    }
  }

  // ── Masking ──
  const applyMask = (k: number) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[k](x, y)) m[y][x] = !m[y][x];
  };
  let mask = opts.mask ?? -1;
  if (mask < 0 || mask > 7) {
    let best = Infinity;
    for (let k = 0; k < 8; k++) {
      applyMask(k);
      drawFormat(k);
      const p = penalty(m);
      if (p < best) {
        best = p;
        mask = k;
      }
      applyMask(k); // undo (XOR)
    }
  }
  applyMask(mask);
  drawFormat(mask);
  return { version: ver, ecc, mask, size, modules: m, bytes: data.length };
}

/** SVG markup with a quiet zone; one path, crisp edges. */
export function qrSvg(qr: Qr, opts: { border?: number; dark?: string; light?: string } = {}): string {
  const b = opts.border ?? 4;
  const parts: string[] = [];
  qr.modules.forEach((row, y) => row.forEach((on, x) => on && parts.push(`M${x + b},${y + b}h1v1h-1z`)));
  const n = qr.size + b * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="${opts.light ?? '#fff'}"/><path d="${parts.join('')}" fill="${opts.dark ?? '#000'}"/></svg>`;
}

// ── Payload builders for common QR content types ──
const wifiEsc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
export const qrPayload = {
  wifi: (ssid: string, password: string, auth: 'WPA' | 'WEP' | 'nopass', hidden = false) => `WIFI:T:${auth};S:${wifiEsc(ssid)};${auth === 'nopass' ? '' : `P:${wifiEsc(password)};`}${hidden ? 'H:true;' : ''};`,
  geo: (lat: number, lon: number) => `geo:${lat.toFixed(6)},${lon.toFixed(6)}`,
  contact: (c: { name: string; phone?: string; email?: string; org?: string; note?: string }) =>
    ['BEGIN:VCARD', 'VERSION:3.0', `FN:${c.name}`, `N:${c.name.split(' ').slice(-1)[0]};${c.name.split(' ').slice(0, -1).join(' ')};;;`, c.org ? `ORG:${c.org}` : '', c.phone ? `TEL:${c.phone}` : '', c.email ? `EMAIL:${c.email}` : '', c.note ? `NOTE:${c.note}` : '', 'END:VCARD'].filter(Boolean).join('\n'),
};
