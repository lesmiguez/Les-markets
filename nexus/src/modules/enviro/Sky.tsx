import { useMemo } from 'react';
import { moonPhase, moonPosition, moonTimes, nextPhase, sunPosition, sunTimes } from '../../core/astro';
import { clock, duration, num, rel, stamp, dateShort, dist, qs } from '../../core/format';
import { compassPoint } from '../../core/geo';
import { Panel, Stat, useNow } from '../../ui';

/** Sun and moon panels. Everything here is computed on-device (core/astro). */

/** Local midnight (start of the calendar day) in a named zone. */
export function tzDayStart(t: number, tz?: string): number {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false }).formatToParts(t).map((x) => [x.type, x.value]));
    const secs = (+p.hour % 24) * 3600 + +p.minute * 60 + +p.second;
    return t - secs * 1000 - (t % 1000);
  } catch {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return +d;
  }
}

const Computed = () => <div className="src">COMPUTED ON-DEVICE · Meeus/SunCalc formulation · ±1 min rise/set · works offline</div>;
const tm = (t: number | undefined, tz?: string) => (t === undefined || Number.isNaN(t) ? '—' : clock(t, tz));

export function SunPanel({ lat, lon, tz, className }: { lat: number; lon: number; tz?: string; className?: string }) {
  const now = useNow(60_000);
  const day0 = tzDayStart(now, tz);
  const st = useMemo(() => sunTimes(day0 + 12 * 3600_000, lat, lon), [day0, lat, lon]);
  const pos = sunPosition(now, lat, lon);
  const W = 300, H = 104, padB = 14;
  const arc = useMemo(() => {
    const pts: { x: number; alt: number }[] = [];
    for (let m = 0; m <= 1440; m += 15) pts.push({ x: (m / 1440) * W, alt: sunPosition(day0 + m * 60_000, lat, lon).altitude });
    return pts;
  }, [day0, lat, lon]);
  const maxAlt = Math.max(20, ...arc.map((p) => p.alt));
  const minAlt = Math.min(-20, ...arc.map((p) => p.alt));
  const y = (alt: number) => 6 + (1 - (alt - minAlt) / (maxAlt - minAlt)) * (H - padB - 6);
  const x = (t: number) => ((t - day0) / 86400_000) * W;
  const d = arc.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${y(p.alt).toFixed(1)}`).join('');
  const horizon = y(0);
  const band = (a: number | undefined, b: number | undefined, op: number) => {
    const x0 = a === undefined ? 0 : Math.max(0, x(a)), x1 = b === undefined ? W : Math.min(W, x(b));
    return x1 > x0 ? <rect x={x0} y={6} width={x1 - x0} height={H - padB - 6} fill="var(--ac)" opacity={op} /> : null;
  };
  const polar = st.sunrise === undefined || st.sunset === undefined;
  const state = pos.altitude > 0 ? 'Day' : pos.altitude > -6 ? 'Civil twilight' : pos.altitude > -12 ? 'Nautical twilight' : pos.altitude > -18 ? 'Astronomical twilight' : 'Night';
  return (
    <Panel title="Sun" code="ENV-SOL" className={className} actions={<span className="fresh live"><i />computed</span>}>
      <svg className="sky-arc" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Sun altitude through the day; currently ${pos.altitude.toFixed(0)} degrees`}>
        {!polar && (
          <>
            {band(st.astroDawn, st.astroDusk, 0.035)}
            {band(st.nauticalDawn, st.nauticalDusk, 0.035)}
            {band(st.civilDawn, st.civilDusk, 0.04)}
            {band(st.sunrise, st.sunset, 0.05)}
          </>
        )}
        <line x1={0} x2={W} y1={horizon} y2={horizon} stroke="var(--line3)" strokeWidth={1} />
        <path d={d} fill="none" stroke="var(--ac)" strokeWidth={1.4} />
        {[0, 6, 12, 18, 24].map((h) => (
          <g key={h}>
            <line x1={(h / 24) * W} x2={(h / 24) * W} y1={H - padB} y2={H - padB + 3} stroke="var(--line3)" />
            <text x={(h / 24) * W} y={H - 2} textAnchor={h === 0 ? 'start' : h === 24 ? 'end' : 'middle'} className="sky-t">{String(h % 24).padStart(2, '0')}</text>
          </g>
        ))}
        <text x={W - 2} y={horizon - 3} textAnchor="end" className="sky-t">HORIZON</text>
        {now >= day0 && now <= day0 + 86400_000 && (
          <>
            <line x1={x(now)} x2={x(now)} y1={6} y2={H - padB} stroke="var(--tx2)" strokeDasharray="2 3" />
            <circle cx={x(now)} cy={y(pos.altitude)} r={4} fill={pos.altitude > 0 ? 'var(--warn)' : 'var(--bg0)'} stroke="var(--warn)" strokeWidth={1.4} />
          </>
        )}
      </svg>
      <div className="stats" style={{ marginTop: 10 }}>
        <Stat size="sm" label="Sunrise" value={tm(st.sunrise, tz)} />
        <Stat size="sm" label="Sunset" value={tm(st.sunset, tz)} />
        <Stat size="sm" label="Solar noon" value={tm(st.solarNoon, tz)} />
        <Stat size="sm" label="Day length" value={st.dayLength >= 86400_000 ? '24h' : st.dayLength <= 0 ? '0h' : duration(st.dayLength)} />
        <Stat size="sm" label="Azimuth" value={`${pos.azimuth.toFixed(0)}°`} unit={compassPoint(pos.azimuth)} />
        <Stat size="sm" label="Altitude" value={`${pos.altitude.toFixed(1)}°`} sub={state} />
      </div>
      {polar && <div className="note" style={{ marginTop: 8 }}>{st.dayLength > 0 ? 'Polar day — the sun does not set today.' : 'Polar night — the sun does not rise today.'}</div>}
      <hr className="hr" />
      <dl className="kv">
        <dt>Civil dawn / dusk</dt><dd>{tm(st.civilDawn, tz)} / {tm(st.civilDusk, tz)}</dd>
        <dt>Nautical dawn / dusk</dt><dd>{tm(st.nauticalDawn, tz)} / {tm(st.nauticalDusk, tz)}</dd>
        <dt>Astro dawn / dusk</dt><dd>{tm(st.astroDawn, tz)} / {tm(st.astroDusk, tz)}</dd>
        <dt>Golden hour</dt><dd>until {tm(st.goldenEnd, tz)} · from {tm(st.golden, tz)}</dd>
      </dl>
      <div style={{ marginTop: 8 }}><Computed /></div>
    </Panel>
  );
}

/** Moon disc with the lit limb drawn from the illuminated fraction. */
export function MoonDisc({ fraction, waxing, south, size = 84 }: { fraction: number; waxing: boolean; south?: boolean; size?: number }) {
  const r = size / 2 - 2;
  const k = Math.max(0, Math.min(1, fraction));
  const rx = Math.max(0.01, r * Math.abs(2 * k - 1));
  // Right semicircle (lit limb) closed by the terminator ellipse.
  const lit = `M0,${-r}A${r},${r} 0 0 1 0,${r}A${rx},${r} 0 0 ${k > 0.5 ? 1 : 0} 0,${-r}Z`;
  const flip = waxing !== !!south ? 1 : -1;
  return (
    <svg width={size} height={size} viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`} role="img" aria-label={`Moon ${Math.round(k * 100)} percent illuminated, ${waxing ? 'waxing' : 'waning'}`} style={{ flex: 'none' }}>
      <circle r={r} fill="var(--bg3)" stroke="var(--line3)" strokeWidth={1} />
      <path d={lit} fill="var(--tx0)" opacity={0.88} transform={`scale(${flip},1)`} />
      <circle r={r} fill="none" stroke="var(--line3)" strokeWidth={1} />
    </svg>
  );
}

export function MoonPanel({ lat, lon, tz, className }: { lat: number; lon: number; tz?: string; className?: string }) {
  const now = useNow(60_000);
  const day0 = tzDayStart(now, tz);
  const ph = moonPhase(now);
  const pos = moonPosition(now, lat, lon);
  const mt = useMemo(() => moonTimes(day0, lat, lon), [day0, lat, lon]);
  const hour = Math.floor(now / 3600_000);
  const nextNew = useMemo(() => nextPhase(hour * 3600_000, 0), [hour]);
  const nextFull = useMemo(() => nextPhase(hour * 3600_000, 0.5), [hour]);
  const waxing = ph.phase < 0.5;
  return (
    <Panel title="Moon" code="ENV-LUN" className={className} actions={<span className="fresh live"><i />computed</span>}>
      <div className="row" style={{ gap: 14, alignItems: 'center' }}>
        <MoonDisc fraction={ph.fraction} waxing={waxing} south={lat < 0} />
        <div className="grow">
          <div className="lbl">Phase</div>
          <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 500 }}>{ph.name}</div>
          <div className="mono dim" style={{ fontSize: 'var(--fs-sm)', marginTop: 2 }}>{(ph.fraction * 100).toFixed(0)}% illuminated · {waxing ? 'waxing' : 'waning'}</div>
          <div className="meter" style={{ marginTop: 8 }} title="Position in the synodic month"><i style={{ width: `${ph.phase * 100}%` }} /></div>
          <div className="mono faint" style={{ fontSize: 'var(--fs-xs)', marginTop: 3 }}>day {ph.ageDays.toFixed(1)} of 29.5</div>
        </div>
      </div>
      <div className="stats" style={{ marginTop: 12 }}>
        <Stat size="sm" label="Moonrise" value={mt.rise ? clock(mt.rise, tz) : '—'} sub={mt.alwaysUp ? 'up all day' : mt.alwaysDown ? 'down all day' : mt.rise ? undefined : 'none today'} />
        <Stat size="sm" label="Moonset" value={mt.set ? clock(mt.set, tz) : '—'} sub={mt.set || mt.alwaysUp || mt.alwaysDown ? undefined : 'none today'} />
        <Stat size="sm" label="Azimuth" value={`${pos.azimuth.toFixed(0)}°`} unit={compassPoint(pos.azimuth)} />
        <Stat size="sm" label="Altitude" value={`${pos.altitude.toFixed(1)}°`} sub={pos.altitude > 0 ? 'above horizon' : 'below horizon'} />
      </div>
      <hr className="hr" />
      <dl className="kv">
        <dt>Next full moon</dt><dd>{Number.isNaN(nextFull) ? '—' : `${dateShort(nextFull, tz)} · ${rel(nextFull, now)}`}</dd>
        <dt>Next new moon</dt><dd>{Number.isNaN(nextNew) ? '—' : `${dateShort(nextNew, tz)} · ${rel(nextNew, now)}`}</dd>
        <dt>Distance</dt><dd>{qs(dist(pos.distanceKm, 0))} <span className="faint">({num(pos.distanceKm / 384400 * 100, 1)}% of mean)</span></dd>
      </dl>
      <div style={{ marginTop: 8 }}><Computed /></div>
    </Panel>
  );
}
