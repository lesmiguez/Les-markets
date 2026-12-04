import { settings } from './settings';

/** Display formatting. Adapters store SI/metric; conversion happens here. */

const imp = () => settings.get().units === 'imperial';
export const DASH = '—';
const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function num(v: number | null | undefined, dp = 0): string {
  return ok(v) ? v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }) : DASH;
}
export function compact(v: number | null | undefined): string {
  if (!ok(v)) return DASH;
  const a = Math.abs(v);
  if (a >= 1e12) return (v / 1e12).toFixed(2) + 'T';
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return v.toFixed(0);
}
export function price(v: number | null | undefined): string {
  if (!ok(v)) return DASH;
  const a = Math.abs(v);
  return num(v, a >= 1000 ? 2 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6);
}
export function pct(v: number | null | undefined, dp = 2): string {
  return ok(v) ? `${v > 0 ? '+' : ''}${v.toFixed(dp)}%` : DASH;
}
export function signed(v: number | null | undefined, dp = 2): string {
  return ok(v) ? `${v > 0 ? '+' : ''}${num(v, dp)}` : DASH;
}
export const dirClass = (v: number | null | undefined) => (!ok(v) || v === 0 ? 'dim' : v > 0 ? 'up' : 'down');

export interface Q {
  v: string;
  u: string;
}
const q = (v: number | null | undefined, dp: number, u: string): Q => ({ v: num(v, dp), u });
export const qs = (x: Q) => `${x.v} ${x.u}`;

export const temp = (c: number | null | undefined, dp = 0): Q => (imp() ? q(ok(c) ? (c * 9) / 5 + 32 : c, dp, '°F') : q(c, dp, '°C'));
export const speed = (kmh: number | null | undefined, dp = 0): Q => (imp() ? q(ok(kmh) ? kmh * 0.621371 : kmh, dp, 'mph') : q(kmh, dp, 'km/h'));
export const dist = (km: number | null | undefined, dp?: number): Q => {
  if (!ok(km)) return { v: DASH, u: imp() ? 'mi' : 'km' };
  const v = imp() ? km * 0.621371 : km;
  return q(v, dp ?? (v < 10 ? 2 : v < 100 ? 1 : 0), imp() ? 'mi' : 'km');
};
export const len = (m: number | null | undefined, dp = 0): Q => (imp() ? q(ok(m) ? m * 3.28084 : m, dp, 'ft') : q(m, dp, 'm'));
export const pressure = (hpa: number | null | undefined): Q => (imp() ? q(ok(hpa) ? hpa * 0.0295299830714 : hpa, 2, 'inHg') : q(hpa, 1, 'hPa'));
export const precip = (mm: number | null | undefined): Q => (imp() ? q(ok(mm) ? mm / 25.4 : mm, 2, 'in') : q(mm, 1, 'mm'));
export const visibility = (m: number | null | undefined): Q => (imp() ? q(ok(m) ? m / 1609.344 : m, 1, 'mi') : q(ok(m) ? m / 1000 : m, 1, 'km'));

const pad = (n: number) => String(n).padStart(2, '0');

export function clock(t: number | Date, tz?: string, withSec = false): string {
  const o: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: settings.get().hour12, timeZone: tz };
  if (withSec) o.second = '2-digit';
  try {
    return new Intl.DateTimeFormat('en-US', o).format(t).replace(/^24/, '00');
  } catch {
    return DASH;
  }
}
export function utcClock(t: number | Date, withSec = true): string {
  const d = new Date(t);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${withSec ? ':' + pad(d.getUTCSeconds()) : ''}`;
}
export function dateShort(t: number | Date, tz?: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', timeZone: tz }).format(t).toUpperCase();
  } catch {
    return DASH;
  }
}
export function dayName(t: number | Date, tz?: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz }).format(t).toUpperCase();
}
export function stamp(t: number | Date | undefined | null, tz?: string): string {
  if (t === undefined || t === null || Number.isNaN(+new Date(t))) return DASH;
  return `${dateShort(t, tz)} ${clock(t, tz)}`;
}
export function utcStamp(t: number | Date | undefined | null): string {
  if (t === undefined || t === null || Number.isNaN(+new Date(t))) return DASH;
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${utcClock(d, false)}Z`;
}
/** "12m ago" / "in 3h". */
export function rel(t: number | Date | undefined | null, now = Date.now()): string {
  if (t === undefined || t === null) return DASH;
  const d = +new Date(t) - now;
  const a = Math.abs(d);
  const s = a < 60e3 ? `${Math.round(a / 1e3)}s` : a < 3600e3 ? `${Math.round(a / 60e3)}m` : a < 86400e3 ? `${Math.round(a / 3600e3)}h` : `${Math.round(a / 86400e3)}d`;
  return d > 0 ? `in ${s}` : `${s} ago`;
}
/** T-minus style countdown: "T-02:14:09" or "T+00:03:11". */
export function countdown(t: number, now = Date.now()): string {
  const d = t - now;
  let s = Math.floor(Math.abs(d) / 1000);
  const days = Math.floor(s / 86400);
  s -= days * 86400;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `T${d >= 0 ? '-' : '+'}${days ? days + 'd ' : ''}${pad(h)}:${pad(m)}:${pad(sec)}`;
}
export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${pad(m)}m` : `${m}m ${pad(s % 60)}s`;
}
export function tzOffsetLabel(tz: string, t = Date.now()): string {
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(t).find((x) => x.type === 'timeZoneName');
    return p?.value.replace('GMT', 'UTC') ?? '';
  } catch {
    return '';
  }
}
