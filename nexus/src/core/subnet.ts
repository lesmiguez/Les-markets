/** IPv4 / IPv6 subnet arithmetic. Addresses are BigInt internally so both families share the code. */

export interface Subnet {
  family: 4 | 6;
  /** The address as typed (host bits kept). */
  address: string;
  prefix: number;
  network: string;
  /** IPv4 broadcast, or the last address of an IPv6 prefix. */
  last: string;
  mask: string;
  wildcard?: string;
  firstHost: string;
  lastHost: string;
  /** Total addresses in the block. */
  size: bigint;
  /** Addresses assignable to hosts (IPv4 excludes network and broadcast above /31). */
  hosts: bigint;
  /** Classification such as "Private (RFC 1918)". */
  scope: string;
  bits: number;
  value: bigint;
  networkValue: bigint;
}

const BITS = { 4: 32, 6: 128 } as const;

export function parseV4(s: string): bigint {
  const p = s.trim().split('.');
  if (p.length !== 4) throw new Error('IPv4 needs four numbers, e.g. 192.168.1.10');
  let v = 0n;
  for (const part of p) {
    if (!/^\d{1,3}$/.test(part) || +part > 255) throw new Error(`"${part}" is not a number from 0 to 255`);
    v = (v << 8n) | BigInt(+part);
  }
  return v;
}
export function formatV4(v: bigint): string {
  return [24n, 16n, 8n, 0n].map((s) => String((v >> s) & 255n)).join('.');
}
export function parseV6(input: string): bigint {
  let s = input.trim().toLowerCase().replace(/%.*$/, '');
  if (!s.includes(':')) throw new Error('Not an IPv6 address');
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const v4 = parseV4(tail[1]);
    s = s.slice(0, -tail[1].length) + `${((v4 >> 16n) & 0xffffn).toString(16)}:${(v4 & 0xffffn).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) throw new Error('"::" may appear only once');
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 1) throw new Error('IPv6 needs eight 16-bit groups (or "::" to stand for zeros)');
  const groups = [...head, ...new Array<string>(halves.length === 2 ? fill : 0).fill('0'), ...rest];
  let v = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) throw new Error(`"${g}" is not a hexadecimal group`);
    v = (v << 16n) | BigInt(parseInt(g, 16));
  }
  return v;
}
/** RFC 5952 canonical form: lowercase, longest zero run (≥2 groups) compressed. */
export function formatV6(v: bigint): string {
  const g: string[] = [];
  for (let i = 7; i >= 0; i--) g.push(((v >> BigInt(i * 16)) & 0xffffn).toString(16));
  let best = -1, bestLen = 0;
  for (let i = 0; i < 8; ) {
    if (g[i] !== '0') { i++; continue; }
    let j = i;
    while (j < 8 && g[j] === '0') j++;
    if (j - i > bestLen && j - i >= 2) { best = i; bestLen = j - i; }
    i = j;
  }
  if (best < 0) return g.join(':');
  return `${g.slice(0, best).join(':')}::${g.slice(best + bestLen).join(':')}`;
}
export const formatAddr = (v: bigint, family: 4 | 6) => (family === 4 ? formatV4(v) : formatV6(v));

const maskOf = (prefix: number, bits: number) => (prefix === 0 ? 0n : ((1n << BigInt(prefix)) - 1n) << BigInt(bits - prefix));

function scopeV4(v: bigint): string {
  const inNet = (cidr: string) => {
    const [a, p] = cidr.split('/');
    const m = maskOf(+p, 32);
    return (v & m) === (parseV4(a) & m);
  };
  const table: [string, string][] = [
    ['10.0.0.0/8', 'Private (RFC 1918)'], ['172.16.0.0/12', 'Private (RFC 1918)'], ['192.168.0.0/16', 'Private (RFC 1918)'],
    ['127.0.0.0/8', 'Loopback'], ['169.254.0.0/16', 'Link-local (APIPA)'], ['100.64.0.0/10', 'Carrier-grade NAT (RFC 6598)'],
    ['224.0.0.0/4', 'Multicast'], ['240.0.0.0/4', 'Reserved'], ['0.0.0.0/8', '"This network"'],
    ['192.0.2.0/24', 'Documentation (TEST-NET-1)'], ['198.51.100.0/24', 'Documentation (TEST-NET-2)'], ['203.0.113.0/24', 'Documentation (TEST-NET-3)'], ['198.18.0.0/15', 'Benchmarking (RFC 2544)'],
  ];
  return table.find(([c]) => inNet(c))?.[1] ?? 'Public (globally routable)';
}
function scopeV6(v: bigint): string {
  const inNet = (addr: string, p: number) => {
    const m = maskOf(p, 128);
    return (v & m) === (parseV6(addr) & m);
  };
  if (v === 0n) return 'Unspecified';
  if (v === 1n) return 'Loopback';
  const table: [string, number, string][] = [
    ['fe80::', 10, 'Link-local'], ['fc00::', 7, 'Unique local (private, RFC 4193)'], ['ff00::', 8, 'Multicast'],
    ['2001:db8::', 32, 'Documentation'], ['::ffff:0:0', 96, 'IPv4-mapped'], ['64:ff9b::', 96, 'NAT64'], ['2002::', 16, '6to4'], ['2000::', 3, 'Global unicast'],
  ];
  return table.find(([a, p]) => inNet(a, p))?.[2] ?? 'Reserved';
}

/** Accepts "192.168.1.10/24", "192.168.1.10 255.255.255.0", "10.0.0.1" (→ /32) or "2001:db8::1/64". */
export function parseSubnet(input: string): Subnet {
  const s = input.trim();
  if (!s) throw new Error('Enter an address, e.g. 192.168.1.10/24');
  const m = /^(\S+?)(?:\s*\/\s*(\d{1,3})|\s+(\d+\.\d+\.\d+\.\d+))?$/.exec(s);
  if (!m) throw new Error('Use address/prefix, e.g. 192.168.1.10/24');
  const family: 4 | 6 = m[1].includes(':') ? 6 : 4;
  const bits = BITS[family];
  const value = family === 4 ? parseV4(m[1]) : parseV6(m[1]);
  let prefix: number = bits;
  if (m[2] !== undefined) prefix = +m[2];
  else if (m[3] !== undefined) {
    if (family === 6) throw new Error('Use a /prefix with IPv6');
    const mv = parseV4(m[3]);
    const inv = ~mv & 0xffffffffn;
    if ((inv & (inv + 1n)) !== 0n) throw new Error('Mask bits must be contiguous, e.g. 255.255.255.0');
    prefix = 32 - inv.toString(2).replace(/^0+$/, '').length;
  }
  if (prefix > bits) throw new Error(`Prefix must be 0–${bits}`);
  return describe(value, prefix, family, m[1]);
}

export function describe(value: bigint, prefix: number, family: 4 | 6, address = formatAddr(value, family)): Subnet {
  const bits = BITS[family];
  const mask = maskOf(prefix, bits);
  const all = (1n << BigInt(bits)) - 1n;
  const net = value & mask;
  const last = net | (~mask & all);
  const size = 1n << BigInt(bits - prefix);
  const p2p = family === 4 && prefix >= 31;
  const firstHost = family === 6 || p2p ? net : net + 1n;
  const lastHost = family === 6 || p2p ? last : last - 1n;
  return {
    family, address, prefix, bits, value, networkValue: net,
    network: formatAddr(net, family), last: formatAddr(last, family),
    mask: formatAddr(mask, family), wildcard: family === 4 ? formatV4(~mask & all) : undefined,
    firstHost: formatAddr(firstHost, family), lastHost: formatAddr(lastHost, family),
    size, hosts: family === 6 || p2p ? size : size - 2n,
    scope: family === 4 ? scopeV4(value) : scopeV6(value),
  };
}

/** Split a block into equal subnets of `newPrefix` (at most `limit` returned). */
export function splitSubnet(sn: Subnet, newPrefix: number, limit = 256): { total: bigint; subnets: Subnet[] } {
  if (newPrefix < sn.prefix || newPrefix > sn.bits) throw new Error(`New prefix must be between /${sn.prefix} and /${sn.bits}`);
  const total = 1n << BigInt(newPrefix - sn.prefix);
  const step = 1n << BigInt(sn.bits - newPrefix);
  const out: Subnet[] = [];
  for (let i = 0n; i < total && out.length < limit; i++) out.push(describe(sn.networkValue + i * step, newPrefix, sn.family));
  return { total, subnets: out };
}

export interface VlsmRow { name: string; need: number; subnet?: Subnet; error?: string }
/** Variable-length allocation (IPv4): largest requirement first, each gets the smallest block that fits. */
export function vlsm(sn: Subnet, needs: { name: string; hosts: number }[]): { rows: VlsmRow[]; free: bigint } {
  if (sn.family !== 4) throw new Error('VLSM planning is for IPv4 blocks');
  const end = sn.networkValue + sn.size;
  let cursor = sn.networkValue;
  const order = needs.map((n, i) => ({ ...n, i })).sort((a, b) => b.hosts - a.hosts);
  const rows: VlsmRow[] = new Array(needs.length);
  for (const n of order) {
    let hostBits = 2;
    while ((1 << hostBits) - 2 < n.hosts && hostBits < 32) hostBits++;
    const size = 1n << BigInt(hostBits);
    const start = (cursor + size - 1n) / size * size;
    if (n.hosts < 1) rows[n.i] = { name: n.name, need: n.hosts, error: 'needs at least 1 host' };
    else if (start + size > end) rows[n.i] = { name: n.name, need: n.hosts, error: 'does not fit in the remaining space' };
    else {
      rows[n.i] = { name: n.name, need: n.hosts, subnet: describe(start, 32 - hostBits, 4) };
      cursor = start + size;
    }
  }
  return { rows, free: end - cursor };
}

/** Binary string of the address with the network/host boundary, for the bit map. */
export function bitString(sn: Subnet): string {
  return sn.value.toString(2).padStart(sn.bits, '0');
}
