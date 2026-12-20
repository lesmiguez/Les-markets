/**
 * The activity log and the patterns Home OS can honestly draw from it. Insights only appear
 * once there are at least seven days of history, and each one says what it is based on.
 */
import type { Env } from '../env';
import { formatTemp } from './store';

const DAY = 86_400_000;
export const CATEGORIES = ['access', 'alert', 'camera', 'climate', 'device', 'command', 'routine', 'system'] as const;

export async function listActivity(env: Env, opts: { category?: string; deviceId?: string; before?: number; limit?: number }) {
  let sql = 'SELECT e.*, u.name AS user_name, d.name AS device_name, d.room AS device_room FROM events e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN devices d ON d.id = e.device_id WHERE 1 = 1';
  const binds: unknown[] = [];
  if (opts.category && (CATEGORIES as readonly string[]).includes(opts.category)) { sql += ' AND e.category = ?'; binds.push(opts.category); }
  if (opts.deviceId) { sql += ' AND e.device_id = ?'; binds.push(opts.deviceId); }
  if (opts.before) { sql += ' AND e.ts < ?'; binds.push(opts.before); }
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  sql += ' ORDER BY e.ts DESC LIMIT ?';
  binds.push(limit);
  const { results } = await env.DB.prepare(sql).bind(...binds).all<any>();
  return {
    events: results.map((r) => ({ id: r.id, ts: r.ts, category: r.category, deviceId: r.device_id, deviceName: r.device_name, room: r.device_room, title: r.title, detail: r.detail, user: r.user_name, source: r.source })),
    next: results.length === limit ? results[results.length - 1].ts : null,
  };
}

interface Local { date: string; minutes: number; weekday: number }

export function localParts(ts: number, timezone: string): Local {
  let parts: Record<string, string>;
  try {
    parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(ts).map((p) => [p.type, p.value]));
  } catch {
    return localParts(ts, 'UTC');
  }
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), weekday: wd };
}

export const clock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
const round15 = (m: number) => Math.round(m / 15) * 15;

export interface Insight {
  id: string;
  title: string;
  detail: string;
  basis: string;
  suggestion?: { name: string; trigger: { type: 'time'; at: string; days: number[] }; actions: { deviceId: string; command: string; value?: unknown }[] };
}

export async function computeInsights(env: Env, timezone: string, unit: 'F' | 'C'): Promise<{ ready: boolean; daysOfHistory: number; insights: Insight[] }> {
  const now = Date.now();
  const first = await env.DB.prepare("SELECT MIN(ts) AS t FROM events WHERE category != 'system'").first<any>();
  const days = first?.t ? Math.floor((now - first.t) / DAY) : 0;
  if (days < 7) return { ready: false, daysOfHistory: days, insights: [] };

  const since = now - 14 * DAY;
  const { results } = await env.DB.prepare('SELECT e.ts, e.category, e.device_id, e.field, e.value, e.source, d.name, d.commands FROM events e LEFT JOIN devices d ON d.id = e.device_id WHERE e.ts > ? ORDER BY e.ts').bind(since).all<any>();
  const insights: Insight[] = [];
  const sources = (rows: any[]) => [...new Set(rows.map((r) => r.source))].join(' and ');

  // When each lock is usually first unlocked on weekdays.
  const unlocks = results.filter((r) => r.field === 'lock' && r.value === 'unlocked' && r.name);
  for (const deviceId of new Set(unlocks.map((r) => r.device_id))) {
    const rows = unlocks.filter((r) => r.device_id === deviceId);
    const firstByDay = new Map<string, number>();
    for (const r of rows) {
      const l = localParts(r.ts, timezone);
      if (l.weekday === 0 || l.weekday === 6) continue;
      if (!firstByDay.has(l.date) || firstByDay.get(l.date)! > l.minutes) firstByDay.set(l.date, l.minutes);
    }
    const mins = [...firstByDay.values()];
    if (mins.length >= 5 && spread(mins) <= 120) {
      insights.push({ id: `first-unlock:${deviceId}`, title: `${rows[0].name} is usually first unlocked around ${clock(round15(median(mins)))} on weekdays`, detail: `Seen on ${mins.length} weekdays, between ${clock(Math.min(...mins))} and ${clock(Math.max(...mins))}.`, basis: `From ${sources(rows)} over the last ${Math.min(days, 14)} days` });
    }
  }

  // Garage use.
  const garageOpens = results.filter((r) => r.field === 'door' && r.value === 'open' && r.ts > now - 7 * DAY);
  if (garageOpens.length) {
    insights.push({ id: 'garage-week', title: `The garage opened ${garageOpens.length} time${garageOpens.length === 1 ? '' : 's'} in the last 7 days`, detail: `About ${Math.round(garageOpens.length / 7 * 10) / 10} a day.`, basis: `From ${sources(garageOpens)}` });
  }

  // Camera activity.
  const cam = results.filter((r) => r.category === 'camera' && r.ts > now - 7 * DAY);
  if (cam.length >= 5) {
    const hours = new Array(24).fill(0);
    for (const r of cam) hours[Math.floor(localParts(r.ts, timezone).minutes / 60)]++;
    const peak = hours.indexOf(Math.max(...hours));
    insights.push({ id: 'camera-week', title: `${cam.length} camera events in the last 7 days`, detail: `Busiest between ${clock(peak * 60)} and ${clock((peak + 1) * 60)}.`, basis: `From ${sources(cam)}` });
  }

  // A heat setpoint that is changed by hand at about the same time most nights: offer a routine.
  const heat = results.filter((r) => r.field === 'heatSetpoint' && r.device_id && r.name);
  for (const deviceId of new Set(heat.map((r) => r.device_id))) {
    const rows = heat.filter((r) => r.device_id === deviceId);
    const byValue = new Map<string, { days: Set<string>; mins: number[] }>();
    for (const r of rows) {
      const l = localParts(r.ts, timezone);
      const g = byValue.get(r.value) || { days: new Set(), mins: [] };
      g.days.add(l.date); g.mins.push(l.minutes); byValue.set(r.value, g);
    }
    for (const [value, g] of byValue) {
      if (g.days.size >= 5 && spread(g.mins) <= 90) {
        const at = clock(round15(median(g.mins)));
        const commands: string[] = JSON.parse(rows[0].commands || '[]');
        insights.push({
          id: `heat-routine:${deviceId}:${value}`,
          title: `Heat is set to ${formatTemp(Number(value), unit)} around ${at} most nights`,
          detail: `Changed by hand on ${g.days.size} of the last ${Math.min(days, 14)} days. A routine could do it for you.`,
          basis: `From ${sources(rows)}`,
          suggestion: commands.includes('setHeat') ? { name: `Evening heat ${formatTemp(Number(value), unit)}`, trigger: { type: 'time', at, days: [0, 1, 2, 3, 4, 5, 6] }, actions: [{ deviceId, command: 'setHeat', value: Number(value) }] } : undefined,
        });
      }
    }
  }

  // A light turned off late most nights.
  const offs = results.filter((r) => r.field === 'power' && r.value === 'off' && r.name);
  for (const deviceId of new Set(offs.map((r) => r.device_id))) {
    const rows = offs.filter((r) => r.device_id === deviceId);
    const late = rows.map((r) => ({ r, l: localParts(r.ts, timezone) })).filter(({ l }) => l.minutes >= 22 * 60 || l.minutes < 60);
    const nights = new Set(late.map(({ l }) => l.date));
    if (nights.size >= 5) {
      const mins = late.map(({ l }) => (l.minutes < 60 ? l.minutes + 1440 : l.minutes));
      const at = clock(round15(median(mins)) % 1440);
      const commands: string[] = JSON.parse(rows[0].commands || '[]');
      insights.push({
        id: `late-off:${deviceId}`,
        title: `${rows[0].name} is turned off around ${at} most nights`,
        detail: `Seen on ${nights.size} nights. A routine could turn it off for you.`,
        basis: `From ${sources(rows)}`,
        suggestion: commands.includes('off') ? { name: `${rows[0].name} off at night`, trigger: { type: 'time', at, days: [0, 1, 2, 3, 4, 5, 6] }, actions: [{ deviceId, command: 'off' }] } : undefined,
      });
    }
  }

  return { ready: true, daysOfHistory: days, insights };
}
