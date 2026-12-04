/** Text/byte encodings, hashing (Web Crypto) and secure random generation. All on-device. */

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
export const toBytes = (s: string) => enc.encode(s);
export function fromBytes(b: Uint8Array): string {
  try {
    return dec.decode(b);
  } catch {
    throw new Error('Result is not valid UTF-8 text (binary data)');
  }
}

export const hexOf = (b: Uint8Array, sep = '') => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(sep);
export function hexToBytes(s: string): Uint8Array {
  const h = s.replace(/0x/gi, '').replace(/[\s:,-]/g, '');
  if (h.length % 2 || /[^0-9a-f]/i.test(h)) throw new Error('Hex needs an even number of 0-9 / a-f digits');
  return Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
}
export function b64Of(b: Uint8Array, url = false): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  const out = btoa(s);
  return url ? out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : out;
}
export function b64ToBytes(s: string): Uint8Array {
  let t = s.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (/[^A-Za-z0-9+/=]/.test(t)) throw new Error('Not Base64: unexpected characters');
  t = t.replace(/=+$/, '');
  if (t.length % 4 === 1) throw new Error('Not Base64: wrong length');
  t += '='.repeat((4 - (t.length % 4)) % 4);
  return Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
}

const MORSE: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  0: '-----', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....', 6: '-....', 7: '--...', 8: '---..', 9: '----.',
  '.': '.-.-.-', ',': '--..--', '?': '..--..', "'": '.----.', '!': '-.-.--', '/': '-..-.', '(': '-.--.', ')': '-.--.-', '&': '.-...', ':': '---...', ';': '-.-.-.', '=': '-...-', '+': '.-.-.', '-': '-....-', '_': '..--.-', '"': '.-..-.', '$': '...-..-', '@': '.--.-.',
};
const UNMORSE = Object.fromEntries(Object.entries(MORSE).map(([k, v]) => [v, k]));
const ENT: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const UNENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', deg: '°', hellip: '…', mdash: '—', ndash: '–', euro: '€', pound: '£', yen: '¥', cent: '¢', trade: '™', micro: 'µ', times: '×', divide: '÷' };

export const CODECS = ['base64', 'base64url', 'hex', 'url', 'html', 'binary', 'rot13', 'morse'] as const;
export type Codec = (typeof CODECS)[number];
export const CODEC_LABEL: Record<Codec, string> = { base64: 'Base64', base64url: 'Base64URL', hex: 'Hex', url: 'URL (percent)', html: 'HTML entities', binary: 'Binary', rot13: 'ROT13', morse: 'Morse' };

export function encodeText(kind: Codec, s: string): string {
  switch (kind) {
    case 'base64': return b64Of(toBytes(s));
    case 'base64url': return b64Of(toBytes(s), true);
    case 'hex': return hexOf(toBytes(s), ' ');
    case 'url': return encodeURIComponent(s);
    case 'html': return s.replace(/[&<>"']/g, (c) => ENT[c]).replace(/[ -￿]/g, (c) => `&#${c.charCodeAt(0)};`);
    case 'binary': return Array.from(toBytes(s), (b) => b.toString(2).padStart(8, '0')).join(' ');
    case 'rot13': return rot13(s);
    case 'morse': return s.toUpperCase().trim().split(/\s+/).map((w) => Array.from(w).map((c) => { if (!MORSE[c]) throw new Error(`No Morse code for "${c}"`); return MORSE[c]; }).join(' ')).join(' / ');
  }
}
export function decodeText(kind: Codec, s: string): string {
  switch (kind) {
    case 'base64': case 'base64url': return fromBytes(b64ToBytes(s));
    case 'hex': return fromBytes(hexToBytes(s));
    case 'url': try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { throw new Error('Malformed percent-encoding'); }
    case 'html': return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : UNENT[e] ?? m));
    case 'binary': {
      const t = s.replace(/\s/g, '');
      if (/[^01]/.test(t) || t.length % 8) throw new Error('Binary needs groups of eight 0/1 digits');
      return fromBytes(Uint8Array.from(t.match(/.{8}/g) ?? [], (x) => parseInt(x, 2)));
    }
    case 'rot13': return rot13(s);
    case 'morse': return s.trim().split(/\s*[/|]\s*|\s{3,}/).map((w) => w.trim().split(/\s+/).filter(Boolean).map((c) => { const k = c.replace(/[·•]/g, '.').replace(/[–—_]/g, '-'); if (!UNMORSE[k]) throw new Error(`Unknown Morse symbol "${c}"`); return UNMORSE[k]; }).join('')).join(' ');
  }
}
export const rot13 = (s: string) => s.replace(/[a-z]/gi, (c) => String.fromCharCode(((c.charCodeAt(0) & 31) + 12) % 26 + 1 + (c.charCodeAt(0) & 96)));

export interface Jwt { header: unknown; payload: Record<string, unknown>; signature: string; alg?: string; expires?: number; issued?: number; notBefore?: number }
/** Decode (NOT verify) a JSON Web Token. The signature is not checked. */
export function decodeJwt(token: string): Jwt {
  const p = token.trim().split('.');
  if (p.length !== 3) throw new Error('A JWT has three dot-separated parts');
  const part = (s: string, name: string) => {
    try {
      return JSON.parse(fromBytes(b64ToBytes(s)));
    } catch {
      throw new Error(`The ${name} is not Base64URL-encoded JSON`);
    }
  };
  const header = part(p[0], 'header'), payload = part(p[1], 'payload');
  const t = (k: string) => (typeof payload?.[k] === 'number' ? payload[k] * 1000 : undefined);
  return { header, payload, signature: p[2], alg: header?.alg, expires: t('exp'), issued: t('iat'), notBefore: t('nbf') };
}

export const HASHES = ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'] as const;
export type HashAlg = (typeof HASHES)[number];
const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
export async function digest(alg: HashAlg, data: Uint8Array | string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest(alg, buf(typeof data === 'string' ? toBytes(data) : data)));
}
export async function hmac(alg: HashAlg, key: Uint8Array | string, data: Uint8Array | string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', buf(typeof key === 'string' ? toBytes(key) : key), { name: 'HMAC', hash: alg }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, buf(typeof data === 'string' ? toBytes(data) : data)));
}
/** CRC-32 (IEEE 802.3), as used by zip/png. Not cryptographic. */
export function crc32(data: Uint8Array): number {
  let c = ~0;
  for (const b of data) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
/** Compare two digests typed in any common form (case, spaces, colons, hex or Base64 ignored for hex). */
export const sameDigest = (a: string, b: string) => {
  const norm = (s: string) => s.trim().toLowerCase().replace(/^(sha-?\d+|md5)[:=\s]+/, '').replace(/[\s:-]/g, '');
  return norm(a).length > 0 && norm(a) === norm(b);
};

// ── Secure random ──
/** Uniform integer in [0, n) by rejection sampling — no modulo bias. */
export function randomInt(n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > 2 ** 32) throw new Error('range must be 1…2^32');
  const limit = Math.floor(2 ** 32 / n) * n;
  const a = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(a);
    if (a[0] < limit) return a[0] % n;
  }
}
export function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}
export function uuidV4(): string {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = hexOf(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const CHARSETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.<>/?~',
} as const;
export type CharClass = keyof typeof CHARSETS;
const AMBIGUOUS = /[Il1O0o|`'"]/g;

export interface PasswordOpts { length: number; classes: CharClass[]; noAmbiguous?: boolean; requireEach?: boolean }
export function passwordAlphabet(o: Pick<PasswordOpts, 'classes' | 'noAmbiguous'>): string {
  return o.classes.map((c) => (o.noAmbiguous ? CHARSETS[c].replace(AMBIGUOUS, '') : CHARSETS[c])).join('');
}
export function generatePassword(o: PasswordOpts): { value: string; bits: number; alphabet: number } {
  const alpha = passwordAlphabet(o);
  if (!alpha) throw new Error('Choose at least one character set');
  if (o.length < 4 || o.length > 256) throw new Error('Length must be 4–256');
  const sets = o.classes.map((c) => (o.noAmbiguous ? CHARSETS[c].replace(AMBIGUOUS, '') : CHARSETS[c]));
  for (;;) {
    let v = '';
    for (let i = 0; i < o.length; i++) v += alpha[randomInt(alpha.length)];
    // Rejecting whole candidates keeps the distribution uniform over the accepted set.
    if (!o.requireEach || sets.every((s) => Array.from(v).some((ch) => s.includes(ch)))) return { value: v, bits: o.length * Math.log2(alpha.length), alphabet: alpha.length };
  }
}
export function generatePassphrase(words: string[], count: number, sep = '-', opts: { capitalize?: boolean; digit?: boolean } = {}): { value: string; bits: number } {
  if (count < 2 || count > 20) throw new Error('Use 2–20 words');
  const picked = Array.from({ length: count }, () => words[randomInt(words.length)]).map((w) => (opts.capitalize ? w[0].toUpperCase() + w.slice(1) : w));
  let bits = count * Math.log2(words.length);
  if (opts.digit) {
    picked[randomInt(count)] += String(randomInt(10));
    bits += Math.log2(10) + Math.log2(count);
  }
  return { value: picked.join(sep), bits };
}
/** Plain-language strength band for an entropy figure, with offline-attack time at a stated guess rate. */
export function strength(bits: number, guessesPerSecond = 1e10): { label: string; tone: string; seconds: number } {
  const seconds = 2 ** (bits - 1) / guessesPerSecond;
  const label = bits < 40 ? 'Weak' : bits < 60 ? 'Fair' : bits < 80 ? 'Strong' : 'Very strong';
  return { label, tone: bits < 40 ? 'crit' : bits < 60 ? 'warn' : 'ok', seconds };
}
