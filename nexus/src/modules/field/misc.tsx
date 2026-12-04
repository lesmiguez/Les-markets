import { useMemo, useState } from 'react';
import { sunPosition, sunTimes } from '../../core/astro';
import * as F from '../../core/format';
import { compassPoint } from '../../core/geo';
import { useLocation } from '../../core/location';
import { useSettings } from '../../core/settings';
import { createStore, uid, useStore } from '../../core/store';
import { equipment, inventory, waypoints } from '../../core/userdata';
import { Field, Icon, Panel, Seg, copyText } from '../../ui';
import { Num, pos, useInputs, wallToInstant } from './calc';
import { Formula, PointPicker, Result, n, resolvePoint, useImperial, type PointState } from './shared';

const DAY = 86_400_000;
const validTz = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** Hour (0–23) and weekday of an instant in a zone. */
function hourIn(t: number, tz: string) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(t);
  const g = (k: string) => p.find((x) => x.type === k)?.value ?? '';
  return { h: +g('hour'), m: +g('minute'), wd: g('weekday') };
}

// ── World time planner ───────────────────────────────────────

export function Planner() {
  const s = useSettings();
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const zones = useMemo(() => [...new Set([local, ...s.zones])].filter(validTz), [local, s.zones]);
  const [date, setDate] = useState(today);
  const [base, setBase] = useState(local);
  const [from, setFrom] = useState<number | null>(8);
  const [to, setTo] = useState<number | null>(18);
  const [sel, setSel] = useState<number | null>(null);
  const baseTz = zones.includes(base) ? base : zones[0];
  const lo = Math.min(23, Math.max(0, from ?? 8)), hi = Math.min(24, Math.max(1, to ?? 18));

  const hours = useMemo(() => Array.from({ length: 24 }, (_, h) => wallToInstant(`${date}T${String(h).padStart(2, '0')}:00`, baseTz)), [date, baseTz]);
  const cell = (t: number, tz: string) => {
    const x = hourIn(t, tz);
    const hr = x.h + x.m / 60;
    const inWin = lo < hi ? hr >= lo && hr < hi : hr >= lo || hr < hi;
    return { ...x, cls: inWin ? 'work' : hr >= 7 && hr < 22 ? 'wake' : 'night' };
  };
  const okHours = hours.map((t) => t !== null && zones.every((z) => cell(t, z).cls === 'work'));
  const anyOk = okHours.some(Boolean);
  const pick = sel !== null && hours[sel] !== null ? hours[sel] : null;
  const fmt = (t: number, tz: string) => `${F.dayName(t, tz)} ${F.dateShort(t, tz)} ${F.clock(t, tz)}`;
  const runs: string[] = [];
  for (let h = 0; h < 24; h++) {
    if (!okHours[h]) continue;
    let e = h;
    while (e + 1 < 24 && okHours[e + 1]) e++;
    runs.push(`${String(h).padStart(2, '0')}:00–${String((e + 1) % 24).padStart(2, '0')}:00`);
    h = e;
  }

  return (
    <Panel title="World time planner" code="CMP-MTG">
      <div className="col fld-gap">
        <div className="fields">
          <Field label="Date"><input className="inp" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></Field>
          <Field label="Hours shown in"><select className="sel" value={baseTz} onChange={(e) => (setBase(e.target.value), setSel(null))}>{zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}</select></Field>
          <Num label="Acceptable from (hour)" value={from} onChange={setFrom} min={0} max={23} step={1} />
          <Num label="Acceptable until (hour)" value={to} onChange={setTo} min={1} max={24} step={1} />
        </div>
        {zones.length < 2 ? <div className="note">Add more time zones in the “UTC &amp; time zones” tool to compare them here.</div> : (
          <>
            <div className="wk-plan scroll-x" role="table" aria-label="Hour-by-hour comparison across time zones">
              {zones.map((z) => (
                <div className="wk-planrow" role="row" key={z}>
                  <div className="wk-planzone" role="rowheader"><b className="trunc">{z.split('/').pop()!.replace(/_/g, ' ')}</b><span>{F.tzOffsetLabel(z, hours[12] ?? Date.now())}</span></div>
                  {hours.map((t, h) => {
                    if (t === null) return <span key={h} className="night" role="cell">–</span>;
                    const c = cell(t, z);
                    return <button key={h} role="cell" className={`${c.cls} ${okHours[h] ? 'all' : ''} ${sel === h ? 'sel' : ''}`} onClick={() => setSel(sel === h ? null : h)} aria-label={`${z} ${c.wd} ${c.h}:${String(c.m).padStart(2, '0')}`} aria-pressed={sel === h}>{c.h}{c.m ? <small>{c.m}</small> : null}</button>;
                  })}
                </div>
              ))}
            </div>
            <div className="wk-bitkey"><span><i className="pk work" /> acceptable hours</span><span><i className="pk wake" /> awake (07–22)</span><span><i className="pk night" /> night</span><span><i className="pk all" /> works for everyone</span></div>
            {anyOk
              ? <div className="note ac">Everyone is inside {String(lo).padStart(2, '0')}:00–{String(hi).padStart(2, '0')}:00 during <b>{runs.join(', ')}</b> ({baseTz.split('/').pop()!.replace(/_/g, ' ')} time). Tap an hour for the exact times.</div>
              : <div className="note warn">No hour on this date is inside {String(lo).padStart(2, '0')}:00–{String(hi).padStart(2, '0')}:00 for every zone. Widen the window, or tap the least-bad hour.</div>}
            {pick !== null && (
              <div className="fld-copyrows">
                {zones.map((z) => (
                  <button className="fld-copyrow" key={z} onClick={() => copyText(`${fmt(pick, z)} ${F.tzOffsetLabel(z, pick)}`, 'Time copied')}>
                    <span className="lbl trunc">{z.split('/').pop()!.replace(/_/g, ' ')}</span><span className="num">{fmt(pick, z)}</span><Icon name="copy" size={13} />
                  </button>
                ))}
                <button className="fld-copyrow" onClick={() => copyText(zones.map((z) => `${z}: ${fmt(pick, z)} (${F.tzOffsetLabel(z, pick)})`).join('\n'), 'All times copied')}>
                  <span className="lbl">All zones</span><span className="num">{new Date(pick).toISOString().slice(0, 16)}Z</span><Icon name="copy" size={13} />
                </button>
              </div>
            )}
          </>
        )}
        <Formula><p>Each column is one hour of the chosen date in the “hours shown in” zone; each row shows the matching local hour elsewhere, using this device’s time-zone database (daylight-saving changes included). Zones come from the list in “UTC &amp; time zones” plus this device’s zone.</p></Formula>
      </div>
    </Panel>
  );
}

// ── Date tools ───────────────────────────────────────────────

const parseDay = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
};
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const longDay = (t: number) => new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
/** Calendar difference in whole years, months and days (a ≤ b). */
export function ymd(a: number, b: number) {
  const A = new Date(a), B = new Date(b);
  let y = B.getUTCFullYear() - A.getUTCFullYear(), m = B.getUTCMonth() - A.getUTCMonth(), d = B.getUTCDate() - A.getUTCDate();
  if (d < 0) {
    m--;
    d += new Date(Date.UTC(B.getUTCFullYear(), B.getUTCMonth(), 0)).getUTCDate();
  }
  if (m < 0) {
    y--;
    m += 12;
  }
  return { y, m, d };
}
/** Monday–Friday days in [a, b). */
export function weekdaysBetween(a: number, b: number) {
  const days = Math.round((b - a) / DAY);
  const full = Math.floor(days / 7);
  let c = full * 5;
  for (let i = 0; i < days % 7; i++) {
    const wd = new Date(a + (full * 7 + i) * DAY).getUTCDay();
    if (wd !== 0 && wd !== 6) c++;
  }
  return c;
}
function isoWeek(t: number) {
  const d = new Date(t);
  const day = (d.getUTCDay() + 6) % 7;
  const thu = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3);
  const y = new Date(thu).getUTCFullYear();
  return { y, w: Math.floor((thu - Date.UTC(y, 0, 4)) / (7 * DAY) + 0.5) + 1 };
}

export function Dates() {
  const [a, setA] = useState(today);
  const [b, setB] = useState(() => isoDay(parseDay(today())! + 90 * DAY));
  const [start, setStart] = useState(today);
  const [i, set] = useInputs({ amount: 30 as number | null, unit: 'days' as string, dir: 'add' as string });
  const ta = parseDay(a), tb = parseDay(b), ts = parseDay(start);
  const diff = ta !== null && tb !== null ? { days: Math.round((tb - ta) / DAY), lo: Math.min(ta, tb), hi: Math.max(ta, tb) } : null;
  const parts = diff ? ymd(diff.lo, diff.hi) : null;
  const shifted = useMemo(() => {
    if (ts === null || i.amount === null || !Number.isFinite(i.amount)) return null;
    const k = Math.round(i.amount) * (i.dir === 'add' ? 1 : -1);
    const d = new Date(ts);
    if (i.unit === 'days') return ts + k * DAY;
    if (i.unit === 'weeks') return ts + k * 7 * DAY;
    if (i.unit === 'weekdays') {
      let t = ts, left = Math.abs(k);
      if (left > 100_000) return null;
      while (left > 0) {
        t += Math.sign(k) * DAY;
        const wd = new Date(t).getUTCDay();
        if (wd !== 0 && wd !== 6) left--;
      }
      return t;
    }
    // months / years: clamp to the last day of the target month
    const months = i.unit === 'years' ? k * 12 : k;
    const first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
    const last = new Date(Date.UTC(new Date(first).getUTCFullYear(), new Date(first).getUTCMonth() + 1, 0)).getUTCDate();
    return Date.UTC(new Date(first).getUTCFullYear(), new Date(first).getUTCMonth(), Math.min(d.getUTCDate(), last));
  }, [ts, i.amount, i.unit, i.dir]);
  const info = (t: number) => {
    const y = new Date(t).getUTCFullYear();
    const doy = Math.round((t - Date.UTC(y, 0, 1)) / DAY) + 1;
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const w = isoWeek(t);
    return { doy, left: (leap ? 366 : 365) - doy, week: `${w.y}-W${String(w.w).padStart(2, '0')}`, jd: t / DAY + 2440587.5, leap };
  };
  const ia = ta !== null ? info(ta) : null;
  return (
    <div className="stack">
      <Panel title="Days between dates" code="CMP-DIF">
        <div className="col fld-gap">
          <div className="fields">
            <Field label="From"><input className="inp" type="date" value={a} onChange={(e) => setA(e.target.value)} /></Field>
            <Field label="To"><input className="inp" type="date" value={b} onChange={(e) => setB(e.target.value)} /></Field>
          </div>
          {diff && parts ? (
            <Result rows={[
              { label: diff.days < 0 ? 'Days ago' : 'Days', value: n(Math.abs(diff.days), 0), tone: 'ac', sub: `${parts.y ? `${parts.y} y ` : ''}${parts.m ? `${parts.m} mo ` : ''}${parts.d} d · end date not counted` },
              { label: 'Weeks', value: `${Math.floor(Math.abs(diff.days) / 7)} w ${Math.abs(diff.days) % 7} d`, sub: `${n(Math.abs(diff.days) * 24, 0)} hours` },
              { label: 'Weekdays (Mon–Fri)', value: n(weekdaysBetween(diff.lo, diff.hi), 0), sub: 'public holidays not removed' },
            ]} />
          ) : <div className="note">Choose two dates.</div>}
          {ta !== null && ia && (
            <dl className="kv">
              <dt>{isoDay(ta)}</dt><dd>{longDay(ta)}</dd>
              <dt>Day of year</dt><dd>{ia.doy} · {ia.left} left{ia.leap ? ' · leap year' : ''}</dd>
              <dt>ISO week</dt><dd>{ia.week}</dd>
              <dt>Julian day (00:00 UTC)</dt><dd>{ia.jd.toFixed(1)}</dd>
            </dl>
          )}
        </div>
      </Panel>
      <Panel title="Add or subtract time" code="CMP-ADD">
        <div className="col fld-gap">
          <div className="fields">
            <Field label="Start date"><input className="inp" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
            <Num label="Amount" value={i.amount} onChange={(v) => set('amount', v)} min={0} step={1} />
            <Field label="Unit"><select className="sel" value={i.unit} onChange={(e) => set('unit', e.target.value)}>{['days', 'weekdays', 'weeks', 'months', 'years'].map((u) => <option key={u}>{u}</option>)}</select></Field>
          </div>
          <Seg value={i.dir as 'add' | 'sub'} onChange={(v) => set('dir', v)} label="Direction" options={[{ v: 'add', l: 'After' }, { v: 'sub', l: 'Before' }]} />
          {shifted !== null && ts !== null ? (
            <Result rows={[
              { label: 'Result', value: isoDay(shifted), tone: 'ac', sub: longDay(shifted) },
              { label: 'Calendar days', value: n(Math.abs(shifted - ts) / DAY, 0), sub: `ISO week ${info(shifted).week} · day ${info(shifted).doy}` },
            ]} />
          ) : <div className="note">Enter a start date and an amount.</div>}
          <Formula><p>Dates are treated as plain calendar days (no time of day, no time zone), in the proleptic Gregorian calendar. Adding months or years keeps the day of the month, clamped to the last day when the target month is shorter (31 Jan + 1 month = 28/29 Feb). Weekdays skip Saturdays and Sundays only — public holidays vary by country and are not removed.</p></Formula>
        </div>
      </Panel>
    </div>
  );
}

// ── Sun compass & shadow ─────────────────────────────────────

export function Shadow() {
  const { loc } = useLocation();
  const wps = useStore(waypoints);
  const imp = useImperial();
  const [pt, setPt] = useState<PointState>({ src: 'here', wp: '', text: '' });
  const [mode, setMode] = useState<'now' | 'pick'>('now');
  const [wall, setWall] = useState(() => {
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 16);
  });
  const [height, setHeight] = useState<number | null>(imp ? 6 : 1.8);
  const [tick, setTick] = useState(() => Date.now());
  const p = resolvePoint(pt, loc, wps).point;
  const t = mode === 'now' ? tick : new Date(wall).getTime();
  const ok = !!p && Number.isFinite(t);
  const sun = ok ? sunPosition(t, p.lat, p.lon) : null;
  const up = !!sun && sun.altitude > 0.5;
  const shadowDir = sun ? (sun.azimuth + 180) % 360 : 0;
  const ratio = sun && up ? 1 / Math.tan((sun.altitude * Math.PI) / 180) : null;
  const u = imp ? 'ft' : 'm';
  const rad = (d: number) => (d * Math.PI) / 180;
  const sx = Math.sin(rad(sun?.azimuth ?? 0)), sy = -Math.cos(rad(sun?.azimuth ?? 0));
  const shLen = ratio !== null ? Math.min(78, 14 + 16 * ratio) : 0;
  const day = useMemo(() => {
    if (!ok || !p) return [];
    const st = sunTimes(t, p.lat, p.lon);
    const d0 = new Date(t);
    d0.setHours(0, 0, 0, 0);
    const rows = [];
    for (let h = 0; h < 24; h++) {
      const tt = d0.getTime() + h * 3_600_000;
      const s = sunPosition(tt, p.lat, p.lon);
      if (s.altitude > 0) rows.push({ t: tt, az: s.azimuth, alt: s.altitude });
    }
    return [{ st }, rows] as const;
  }, [ok, p?.lat, p?.lon, Math.floor(t / 3_600_000)]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = day.length ? day[1] : [];
  const st = day.length ? day[0].st : null;

  return (
    <Panel title="Sun compass & shadow" code="NAV-SUN">
      <div className="col fld-gap">
        <PointPicker label="Location" value={pt} onChange={setPt} />
        <div className="fld-toolbar">
          <Seg value={mode} onChange={(v) => (setMode(v), setTick(Date.now()))} label="Time" options={[{ v: 'now', l: 'Now' }, { v: 'pick', l: 'Choose time' }]} />
          {mode === 'now' && <button className="btn" onClick={() => setTick(Date.now())}><Icon name="refresh" size={13} /> Update</button>}
        </div>
        <div className="fields">
          {mode === 'pick' && <Field label="Date & time (this device’s zone)"><input className="inp" type="datetime-local" value={wall} onChange={(e) => setWall(e.target.value)} /></Field>}
          <Num label={`Object height (${u})`} value={height} onChange={setHeight} min={0} step={0.1} />
        </div>
        {sun ? (
          <div className="wk-xw">
            <svg viewBox="-100 -100 200 200" className="wk-xwsvg" role="img" aria-label={up ? `Sun at ${Math.round(sun.azimuth)} degrees, shadow points ${Math.round(shadowDir)} degrees` : 'Sun below the horizon'}>
              <circle r="92" fill="none" stroke="var(--line2)" />
              {Array.from({ length: 36 }, (_, k) => <line key={k} x1={Math.sin(rad(k * 10)) * 92} y1={-Math.cos(rad(k * 10)) * 92} x2={Math.sin(rad(k * 10)) * (k % 9 === 0 ? 84 : 88)} y2={-Math.cos(rad(k * 10)) * (k % 9 === 0 ? 84 : 88)} stroke="var(--line3)" />)}
              {[0, 90, 180, 270].map((a) => <text key={a} x={Math.sin(rad(a)) * 74} y={-Math.cos(rad(a)) * 74 + 4} textAnchor="middle" className={a === 0 ? 'c n' : 'c'}>{['N', 'E', 'S', 'W'][a / 90]}</text>)}
              {up && (
                <>
                  <line x1="0" y1="0" x2={-sx * shLen} y2={-sy * shLen} stroke="var(--tx2)" strokeWidth="5" strokeLinecap="round" opacity="0.7" />
                  <line x1="0" y1="0" x2={sx * 60} y2={sy * 60} stroke="var(--warn)" strokeDasharray="3 4" />
                  <circle cx={sx * 66} cy={sy * 66} r="7" fill="var(--warn)" />
                </>
              )}
              <circle r="4" fill="var(--ac)" />
            </svg>
            <div className="col fld-gap-s" style={{ minWidth: 0 }}>
              {up ? (
                <Result rows={[
                  { label: 'Shadow points', value: `${Math.round(shadowDir)}°`, tone: 'ac', sub: `${compassPoint(shadowDir)} · true bearing` },
                  { label: 'Sun', value: `${Math.round(sun.azimuth)}°`, sub: `${compassPoint(sun.azimuth)} · ${n(sun.altitude, 1)}° above horizon` },
                  { label: 'Shadow length', value: pos(height) && ratio !== null ? n(height * ratio, ratio > 20 ? 0 : 1) : '—', unit: u, sub: ratio !== null ? `${n(ratio, 2)} × object height` : undefined },
                ]} />
              ) : <div className="note warn">The sun is below the horizon here at this time ({n(sun.altitude, 1)}°) — there is no shadow to use.</div>}
              {up && <div className="note">Stand a straight stick upright. Its shadow points to <b>{Math.round(shadowDir)}° true</b>; turn {Math.round((360 - shadowDir) % 360)}° clockwise from the shadow to face true north.</div>}
              {st && <div className="src">{st.sunrise ? `Sunrise ${F.clock(st.sunrise)} · ` : ''}{st.solarNoon ? `solar noon ${F.clock(st.solarNoon)} · ` : ''}{st.sunset ? `sunset ${F.clock(st.sunset)}` : ''} (device time zone)</div>}
            </div>
          </div>
        ) : <div className="note">Choose a location and a valid time.</div>}
        {rows.length > 0 && (
          <div className="scroll-x">
            <table className="tbl">
              <thead><tr><th>Time</th><th className="r">Sun bearing</th><th className="r">Elevation</th><th className="r">Shadow to</th><th className="r">Length ×</th></tr></thead>
              <tbody>{rows.map((r) => <tr key={r.t} className={Math.abs(r.t - t) < 1_800_000 ? 'sel' : ''}><td>{F.clock(r.t)}</td><td className="r">{Math.round(r.az)}° {compassPoint(r.az)}</td><td className="r">{n(r.alt, 1)}°</td><td className="r">{Math.round((r.az + 180) % 360)}°</td><td className="r">{r.alt > 1 ? n(1 / Math.tan(rad(r.alt)), 2) : '—'}</td></tr>)}</tbody>
            </table>
          </div>
        )}
        <Formula>
          <p>Computed on this device from the date, time and coordinates — no sensor is read. Solar position uses a low-precision astronomical series (about ±0.3°); atmospheric refraction is not applied, which matters only when the sun is within a few degrees of the horizon. Shadow length = height ÷ tan(elevation) on level ground.</p>
          <p>Bearings are true, not magnetic. A shadow-stick reading is only as good as your clock and position: one minute of clock error shifts the bearing by roughly 0.25° at mid-latitudes, more near solar noon in the tropics.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── Equipment comparison ─────────────────────────────────────

interface CmpItem { id: string; name: string; attrs: Record<string, string> }
interface CmpState { items: CmpItem[]; rows: string[] }
const compare = createStore<CmpState>('field-compare', { items: [], rows: ['Weight', 'Power', 'Cost', 'Notes'] });
const numOf = (s: string | undefined) => {
  const m = /-?\d[\d,]*\.?\d*/.exec(s ?? '');
  return m ? Number(m[0].replace(/,/g, '')) : null;
};

export function Compare() {
  const st = useStore(compare);
  const inv = useStore(inventory);
  const eq = useStore(equipment);
  const [row, setRow] = useState('');
  const full = st.items.length >= 4;
  const addItem = (it: Omit<CmpItem, 'id'>) =>
    compare.set((p) => (p.items.length >= 4 ? p : { items: [...p.items, { ...it, id: uid() }], rows: [...p.rows, ...Object.keys(it.attrs).filter((k) => !p.rows.includes(k))] }));
  const importId = (v: string) => {
    const [kind, id] = v.split(':');
    if (kind === 'inv') {
      const x = inv.find((i) => i.id === id);
      if (!x) return;
      const a: Record<string, string> = { Category: x.category, Quantity: `${x.qty}${x.unit ? ` ${x.unit}` : ''}` };
      if (x.weightG) {
        a.Weight = `${x.weightG} g`;
        if (x.qty > 1) a['Total weight'] = `${x.weightG * x.qty} g`;
      }
      if (x.location) a.Location = x.location;
      if (x.expires) a.Expires = x.expires;
      if (x.note) a.Notes = x.note;
      addItem({ name: x.name, attrs: a });
    } else {
      const x = eq.find((i) => i.id === id);
      if (!x) return;
      const a: Record<string, string> = { Kind: x.kind };
      for (const [k, val] of Object.entries(x.fields)) if (val) a[k.charAt(0).toUpperCase() + k.slice(1)] = val;
      if (x.notes) a.Notes = x.notes;
      addItem({ name: x.name, attrs: a });
    }
  };
  const setCell = (id: string, k: string, v: string) => compare.set((p) => ({ ...p, items: p.items.map((i) => (i.id === id ? { ...i, attrs: { ...i.attrs, [k]: v } } : i)) }));
  const addRow = () => {
    const r = row.trim();
    if (r && !st.rows.includes(r)) compare.set((p) => ({ ...p, rows: [...p.rows, r] }));
    setRow('');
  };
  const text = () => [['', ...st.items.map((i) => i.name)], ...st.rows.map((r) => [r, ...st.items.map((i) => i.attrs[r] ?? '')])].map((l) => l.join('\t')).join('\n');

  return (
    <Panel title="Equipment comparison" code="REC-CMP">
      <div className="col fld-gap">
        <div className="fld-toolbar">
          <button className="btn" disabled={full} onClick={() => addItem({ name: `Item ${st.items.length + 1}`, attrs: {} })}><Icon name="plus" size={13} /> Blank item</button>
          {(inv.length > 0 || eq.length > 0) && (
            <select className="sel" disabled={full} value="" onChange={(e) => e.target.value && importId(e.target.value)} aria-label="Add from saved equipment" style={{ maxWidth: 220 }}>
              <option value="">Add from saved…</option>
              {inv.length > 0 && <optgroup label="Inventory">{inv.map((i) => <option key={i.id} value={`inv:${i.id}`}>{i.name}</option>)}</optgroup>}
              {eq.length > 0 && <optgroup label="Comms equipment">{eq.map((i) => <option key={i.id} value={`eq:${i.id}`}>{i.name}</option>)}</optgroup>}
            </select>
          )}
          {st.items.length > 0 && <button className="btn" onClick={() => copyText(text(), 'Table copied')}><Icon name="copy" size={13} /> Copy table</button>}
          {st.items.length > 0 && <button className="btn" onClick={() => compare.set((p) => ({ ...p, items: [] }))}><Icon name="trash" size={13} /> Clear</button>}
        </div>
        {st.items.length === 0 ? (
          <div className="note">Compare two to four items side by side. Add blank items and type their details, or pull items from your inventory and comms equipment lists. Imported copies are independent — editing here does not change the original record.</div>
        ) : (
          <div className="scroll-x">
            <table className="tbl wk-cmp" style={{ minWidth: 150 + st.items.length * 150 }}>
              <thead>
                <tr>
                  <th />
                  {st.items.map((i) => (
                    <th key={i.id}>
                      <div className="wk-cmphead">
                        <input className="inp" value={i.name} aria-label="Item name" onChange={(e) => compare.set((p) => ({ ...p, items: p.items.map((x) => (x.id === i.id ? { ...x, name: e.target.value } : x)) }))} />
                        <button className="ibtn" aria-label={`Remove ${i.name}`} onClick={() => compare.set((p) => ({ ...p, items: p.items.filter((x) => x.id !== i.id) }))}><Icon name="close" /></button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {st.rows.map((r) => {
                  const nums = st.items.map((i) => numOf(i.attrs[r]));
                  const valid = nums.filter((x): x is number => x !== null);
                  const cmp = valid.length >= 2 && valid.length === st.items.filter((i) => (i.attrs[r] ?? '').trim()).length && Math.min(...valid) !== Math.max(...valid);
                  return (
                    <tr key={r}>
                      <td className="wk-cmprow"><span className="trunc">{r}</span><button className="ibtn" aria-label={`Remove row ${r}`} onClick={() => compare.set((p) => ({ ...p, rows: p.rows.filter((x) => x !== r) }))}><Icon name="close" size={11} /></button></td>
                      {st.items.map((i, k) => (
                        <td key={i.id} className={cmp && nums[k] === Math.min(...valid) ? 'lo' : cmp && nums[k] === Math.max(...valid) ? 'hi' : ''}>
                          <input className="inp" value={i.attrs[r] ?? ''} aria-label={`${r} for ${i.name}`} onChange={(e) => setCell(i.id, r, e.target.value)} />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {st.items.length > 0 && (
          <>
            <div className="fld-toolbar">
              <input className="inp" style={{ maxWidth: 220 }} placeholder="New row, e.g. Battery life" value={row} onChange={(e) => setRow(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addRow()} aria-label="New comparison row" />
              <button className="btn" onClick={addRow} disabled={!row.trim()}><Icon name="plus" size={13} /> Add row</button>
            </div>
            <div className="wk-bitkey"><span><i className="pk lo" /> lowest number in the row</span><span><i className="pk hi" /> highest</span></div>
            <div className="src">Numbers are read from the start of each cell and compared as typed — keep units the same across a row (the tool does not convert g to kg). Lowest/highest is marked, not “best”: lower is better for weight and cost, higher for runtime.</div>
          </>
        )}
        {st.items.length === 1 && <div className="note">Add at least one more item to compare.</div>}
      </div>
    </Panel>
  );
}
