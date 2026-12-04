import { useMemo } from 'react';
import { useSource } from '../../core/data';
import { openDossier } from '../../core/dossier';
import { compassPoint, distanceKm, bearingDeg } from '../../core/geo';
import * as F from '../../core/format';
import { nationalAlerts, sevClass, type WxAlert } from '../../sources/weather';
import { eonet } from '../../sources/intel';
import { atmos, readTendency, type Atmos, type ProfileLevel } from '../../sources/enviro-extra';
import { Empty, Gate, Icon, LineChart, Panel, Src, Stat, useBp, useNow } from '../../ui';

const HOUR = 3600_000;

// ── Pressure tendency ────────────────────────────────────────

export function Tendency({ className }: { className?: string }) {
  const at = useSource(atmos);
  const now = useNow(60_000);
  const bp = useBp();
  return (
    <Panel title="Pressure tendency" code="ENV-TND" of={at} className={className}>
      <Gate of={at} lines={5}>
        {(a) => {
          const r = readTendency(a.hours, now);
          const win = a.hours.filter((h) => h.t >= now - 48 * HOUR && h.t <= now + 24 * HOUR);
          const sig = (v: number | null) => (v === null ? '—' : `${v > 0 ? '+' : ''}${F.pressure(v).u === 'inHg' ? (v * 0.02953).toFixed(2) : v.toFixed(1)}`);
          return (
            <>
              <div className="row between" style={{ alignItems: 'flex-start', gap: 12 }}>
                <div>
                  <div className={`atm-big ${r.cls}`}>{r.label}</div>
                  <div className="mono faint" style={{ fontSize: 10 }}>WMO-style 3-hour tendency class</div>
                </div>
                <div className="stats" style={{ flex: 1, maxWidth: 260 }}>
                  <Stat label="3 h" value={sig(r.d3)} size="sm" />
                  <Stat label="12 h" value={sig(r.d12)} size="sm" />
                  <Stat label="24 h" value={sig(r.d24)} unit={F.pressure(0).u} size="sm" />
                </div>
              </div>
              <p className="atm-read">{r.read}</p>
              <LineChart
                height={bp === 'n' ? 110 : 130}
                series={[{ name: 'Sea-level pressure', color: 'vio', points: win.map((h) => ({ x: h.t, y: h.pressure === null ? null : +F.pressure(h.pressure).v.replace(/,/g, '') })) }]}
                mark={now} xFormat={(x) => F.clock(x, a.tz)} yFormat={(y) => (F.pressure(0).u === 'inHg' ? y.toFixed(2) : y.toFixed(0))} xTicks={4} ariaLabel="Sea-level pressure, last 48 hours and next 24"
              />
              <div className="src" style={{ marginTop: 6 }}>The reading is a traditional rule of thumb from the rate of change. It is not a forecast — use the forecast panels and official warnings.</div>
              <Src of={at} />
            </>
          );
        }}
      </Gate>
    </Panel>
  );
}

// ── Convection and levels ────────────────────────────────────

const capeRead = (c: number) => (c < 100 ? ['Stable', 'ok', 'Little or no energy for thunderstorms.'] : c < 1000 ? ['Marginal', 'blue', 'Weak instability; isolated showers or storms possible with a trigger.'] : c < 2500 ? ['Moderate', 'warn', 'Enough energy for organised thunderstorms if something lifts the air.'] : c < 4000 ? ['Strong', 'crit', 'Strong instability; severe storms are possible where storms form.'] : ['Extreme', 'crit', 'Extreme instability; any storm that forms can become severe quickly.']);
const uvRead = (u: number) => (u < 3 ? ['Low', 'ok'] : u < 6 ? ['Moderate', 'blue'] : u < 8 ? ['High', 'warn'] : u < 11 ? ['Very high', 'crit'] : ['Extreme', 'crit']);

export function Convection({ className }: { className?: string }) {
  const at = useSource(atmos);
  const now = useNow(60_000);
  const bp = useBp();
  return (
    <Panel title="Instability & levels" code="ENV-CNV" of={at} className={className}>
      <Gate of={at} lines={5}>
        {(a) => {
          const cur = [...a.hours].reverse().find((h) => h.t <= now) ?? a.hours[0];
          const next = a.hours.filter((h) => h.t >= now && h.t <= now + 48 * HOUR);
          const peak = next.reduce<typeof cur | null>((m, h) => (h.cape !== null && (!m || h.cape > (m.cape ?? -1)) ? h : m), null);
          const [cl, cc, ct] = capeRead(cur.cape ?? 0);
          const uvPeak = a.hours.filter((h) => h.t >= now - 12 * HOUR && h.t <= now + 24 * HOUR).reduce((m, h) => Math.max(m, h.uv ?? 0), 0);
          const [ul, uc] = uvRead(cur.uv ?? 0);
          const hasCape = a.hours.some((h) => h.cape !== null);
          return (
            <>
              {hasCape ? (
                <>
                  <div className="row between" style={{ alignItems: 'flex-start', gap: 12 }}>
                    <div>
                      <div className={`atm-big ${cc}`}>{cl}</div>
                      <div className="mono faint" style={{ fontSize: 10 }}>Convective energy now</div>
                    </div>
                    <div className="stats" style={{ flex: 1, maxWidth: 280 }}>
                      <Stat label="CAPE" value={F.num(cur.cape)} unit="J/kg" size="sm" tone={cc} />
                      <Stat label="Lifted idx" value={cur.li === null ? '—' : cur.li.toFixed(1)} size="sm" tone={cur.li !== null && cur.li < -4 ? 'warn' : undefined} />
                      <Stat label="CIN" value={cur.cin === null ? '—' : F.num(cur.cin)} unit="J/kg" size="sm" />
                    </div>
                  </div>
                  <p className="atm-read">{ct}{peak && peak.cape !== null && peak.cape > Math.max(250, (cur.cape ?? 0) * 1.3) ? ` Peak in the next 48 h: ${F.num(peak.cape)} J/kg around ${F.dayName(peak.t, a.tz)} ${F.clock(peak.t, a.tz)}.` : ''}</p>
                  <LineChart
                    height={bp === 'n' ? 96 : 110}
                    series={[{ name: 'CAPE', color: 'warn', area: true, points: a.hours.filter((h) => h.t >= now - 24 * HOUR && h.t <= now + 72 * HOUR).map((h) => ({ x: h.t, y: h.cape })) }]}
                    mark={now} xFormat={(x) => `${F.dayName(x, a.tz).slice(0, 3)} ${F.clock(x, a.tz)}`} yFormat={(y) => F.num(y)} yDomain={[0, 'auto']} xTicks={3} refs={[{ y: 1000, label: 'moderate' }, { y: 2500, label: 'strong' }]} ariaLabel="CAPE, last day and next three days"
                  />
                </>
              ) : (
                <Empty title="No instability fields">The model did not return CAPE for this location.</Empty>
              )}
              <dl className="kv" style={{ marginTop: 10 }}>
                <dt>Freezing level</dt><dd>{cur.freezing === null ? '—' : <>{F.qs(F.len(cur.freezing))} <span className="faint">above sea level</span></>}</dd>
                <dt>UV index</dt><dd>{cur.uv === null ? '—' : <><span className={uc}>{cur.uv.toFixed(1)} {ul}</span> <span className="faint">peak {uvPeak.toFixed(1)}</span></>}</dd>
                <dt>Ground surface</dt><dd>{cur.soilT === null ? '—' : F.qs(F.temp(cur.soilT))}{cur.soilT !== null && cur.soilT <= 0 && <span className="blue"> · frozen</span>}</dd>
                <dt>Topsoil moisture</dt><dd>{cur.soilM === null ? '—' : `${(cur.soilM * 100).toFixed(0)}% by volume`}</dd>
                <dt>Visibility</dt><dd>{F.qs(F.visibility(cur.vis))}</dd>
              </dl>
              <div className="src" style={{ marginTop: 8 }}>CAPE: energy available to a rising air parcel. Lifted index below −4 and low CIN mean storms form more easily. Model values, not soundings.</div>
            </>
          );
        }}
      </Gate>
    </Panel>
  );
}

// ── Vertical profile (skew-T style) ──────────────────────────

function SkewT({ levels, elevation }: { levels: ProfileLevel[]; elevation: number }) {
  const W = 320, H = 300, L = 34, R = 62, T = 10, B = 22;
  const pTop = 180, pBot = 1050;
  const y = (p: number) => T + ((Math.log(p) - Math.log(pTop)) / (Math.log(pBot) - Math.log(pTop))) * (H - T - B);
  const tMin = -40, tMax = 40, skew = 0.85; // °C across the bottom edge; isotherms lean right with height
  const pw = W - L - R;
  const x = (t: number, p: number) => L + ((t - tMin) / (tMax - tMin)) * pw + (y(pBot) - y(p)) * skew;
  const path = (get: (l: ProfileLevel) => number | null) => levels.filter((l) => get(l) !== null).map((l, i) => `${i ? 'L' : 'M'}${x(get(l)!, l.hpa).toFixed(1)},${y(l.hpa).toFixed(1)}`).join('');
  const isobars = [1000, 850, 700, 500, 300, 200];
  const isotherms = [-100, -80, -60, -40, -20, 0, 20, 40];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="skewt" role="img" aria-label="Vertical temperature and dew point profile">
      <defs><clipPath id="skclip"><rect x={L} y={T} width={pw} height={H - T - B} /></clipPath></defs>
      <rect x={L} y={T} width={pw} height={H - T - B} fill="var(--bg0)" stroke="var(--line2)" />
      <g clipPath="url(#skclip)">
        {isotherms.map((t) => <line key={t} x1={x(t, pBot)} y1={y(pBot)} x2={x(t, pTop)} y2={y(pTop)} stroke={t === 0 ? 'var(--blue)' : 'var(--line2)'} strokeDasharray={t === 0 ? '4 3' : undefined} opacity={t === 0 ? 0.8 : 1} />)}
        {isobars.map((p) => <line key={p} x1={L} x2={L + pw} y1={y(p)} y2={y(p)} stroke="var(--line)" />)}
        <path d={path((l) => l.dew)} fill="none" stroke="var(--ok)" strokeWidth={1.6} />
        <path d={path((l) => l.temp)} fill="none" stroke="var(--warn)" strokeWidth={1.8} />
        {levels.map((l) => l.temp !== null && <circle key={l.hpa} cx={x(l.temp, l.hpa)} cy={y(l.hpa)} r={1.8} fill="var(--warn)" />)}
      </g>
      {isobars.map((p) => <text key={p} x={L - 4} y={y(p) + 3} textAnchor="end" className="tl-date">{p}</text>)}
      {[-40, -20, 0, 20, 40].map((t) => <text key={t} x={x(t, pBot)} y={H - 8} textAnchor="middle" className="tl-date">{F.temp(t).v}°</text>)}
      {/* wind by level */}
      {levels.map((l) => {
        if (l.wind === null || l.dir === null) return null;
        const cx = W - R + 14, cy = y(l.hpa);
        const r = (l.dir * Math.PI) / 180;
        // Arrow points the way the wind blows TO (meteorological direction is FROM).
        const dx = -Math.sin(r) * 8, dy = Math.cos(r) * 8;
        return (
          <g key={l.hpa}>
            <line x1={cx - dx} y1={cy - dy} x2={cx + dx} y2={cy + dy} stroke="var(--ac)" strokeWidth={1.3} />
            <circle cx={cx + dx} cy={cy + dy} r={1.9} fill="var(--ac)" />
            <text x={cx + 13} y={cy + 3} className="tl-date">{F.speed(l.wind).v}</text>
          </g>
        );
      })}
      <text x={W - R + 6} y={T + 2} className="tl-date">WIND {F.speed(0).u}</text>
      <text x={L} y={T - 2} className="tl-date">hPa</text>
      {elevation > 300 && <text x={L + 4} y={y(1000) - 3} className="tl-date">surface {Math.round(elevation)} m</text>}
    </svg>
  );
}

export function Profile({ className }: { className?: string }) {
  const at = useSource(atmos);
  return (
    <Panel title="Vertical profile" code="ENV-PRF" of={at} className={className}>
      <Gate of={at} lines={8}>
        {(a: Atmos) =>
          a.profile.length < 3 ? (
            <Empty title="Profile unavailable">The model did not return pressure-level values for this request.</Empty>
          ) : (
            <div className="prf">
              <SkewT levels={a.profile} elevation={a.elevation} />
              <div className="scroll-x prf-tbl">
                <table className="tbl">
                  <thead><tr><th>hPa</th><th className="r">Height</th><th className="r">Temp</th><th className="r">Dew</th><th className="r">RH</th><th className="r">Wind</th></tr></thead>
                  <tbody>
                    {[...a.profile].reverse().map((l) => (
                      <tr key={l.hpa}>
                        <td>{l.hpa}</td>
                        <td className="r">{F.qs(F.len(l.z))}</td>
                        <td className="r">{F.temp(l.temp).v}°</td>
                        <td className="r dim">{F.temp(l.dew).v}°</td>
                        <td className="r dim">{l.rh === null ? '—' : `${Math.round(l.rh)}%`}</td>
                        <td className="r">{l.dir === null ? '—' : `${compassPoint(l.dir)} ${F.speed(l.wind).v}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="src" style={{ marginTop: 6 }}>
                  VALID {F.utcStamp(a.profileT)} · {a.profile.length} model pressure levels. Orange is temperature, green is dew point; where they touch the air is saturated (cloud). Isotherms lean right, as on a skew-T. This is a model column, not a weather-balloon sounding, and has too few levels to show thin inversions.
                </div>
              </div>
            </div>
          )
        }
      </Gate>
    </Panel>
  );
}

// ── Tropical and severe storms ───────────────────────────────

const STORM_RE = /hurricane|tropical|typhoon|cyclone|storm surge|tornado|severe thunderstorm|extreme wind/i;
const TROP_RE = /hurricane|tropical|typhoon|cyclone|storm surge/i;

export function Storms({ lat, lon, className }: { lat: number; lon: number; className?: string }) {
  const na = useSource(nationalAlerts);
  const eo = useSource(eonet);
  const now = useNow(60_000);
  const storms = useMemo(() => (eo.data ?? []).filter((e) => e.kind === 'severeStorms').map((e) => ({ e, km: distanceKm(lat, lon, e.lat, e.lon), brg: bearingDeg(lat, lon, e.lat, e.lon) })).sort((a, b) => a.km - b.km), [eo.data, lat, lon]);
  const alerts = useMemo(() => {
    const groups = new Map<string, { event: string; n: number; worst: WxAlert; trop: boolean; nearest: number | null }>();
    for (const a of na.data ?? []) {
      if (!STORM_RE.test(a.event)) continue;
      const km = a.lat !== undefined && a.lon !== undefined ? distanceKm(lat, lon, a.lat, a.lon) : null;
      const g = groups.get(a.event);
      if (!g) groups.set(a.event, { event: a.event, n: 1, worst: a, trop: TROP_RE.test(a.event), nearest: km });
      else (g.n++, (g.nearest = km === null ? g.nearest : g.nearest === null ? km : Math.min(g.nearest, km)));
    }
    return [...groups.values()].sort((a, b) => +b.trop - +a.trop || (a.nearest ?? 1e9) - (b.nearest ?? 1e9));
  }, [na.data, lat, lon]);
  const loading = (na.loading && !na.data) || (eo.loading && !eo.data);
  const failed = na.status === 'error' && eo.status === 'error' && !na.data && !eo.data;
  return (
    <Panel title="Tropical & severe storms" code="ENV-STM" of={[na, eo]} className={className} flush>
      {failed ? (
        <div className="state err"><b>Source unavailable</b><span>{na.error}</span><button className="btn sm" onClick={() => (na.refresh(), eo.refresh())}>Retry</button></div>
      ) : loading ? (
        <div className="state"><div className="skel" style={{ width: 160 }} /><div className="skel" style={{ width: 110 }} /></div>
      ) : !storms.length && !alerts.length ? (
        <div className="state"><Icon name="shield" className="ok" size={22} /><b className="ok">Nothing tracked</b>No open tropical or severe-storm events in NASA EONET and no tornado, severe-thunderstorm or tropical products in the national NWS feed.</div>
      ) : (
        <div className="list">
          {storms.map(({ e, km, brg }) => (
            <button
              key={e.id} className="li"
              onClick={() => openDossier({ id: e.id, kind: 'storm', title: e.title, subtitle: 'Severe storm tracked by NASA EONET', time: e.time, lat: e.lat, lon: e.lon, source: 'NASA EONET', url: e.url, facts: { 'Last position': `${e.lat.toFixed(1)}, ${e.lon.toFixed(1)}`, ...(e.magnitude !== null ? { Intensity: `${e.magnitude} ${e.unit ?? ''}` } : {}) } })}
            >
              <Icon name="wind" className="vio" />
              <div className="grow">
                <div className="t">{e.title}</div>
                <div className="m">{F.qs(F.dist(km))} {compassPoint(brg)} · {e.magnitude !== null ? `${e.magnitude} ${e.unit ?? ''} · ` : ''}position {F.rel(e.time, now)}</div>
              </div>
              <Icon name="chevR" className="faint" size={13} />
            </button>
          ))}
          {alerts.map((g) => (
            <button
              key={g.event} className="li"
              onClick={() => openDossier({ id: g.worst.id, kind: 'alert', title: g.worst.event, subtitle: g.worst.area, time: g.worst.sent, lat: g.worst.lat, lon: g.worst.lon, source: 'NOAA / National Weather Service', url: g.worst.url, body: [g.worst.headline, g.worst.description, g.worst.instruction].filter(Boolean).join('\n\n'), facts: { Severity: g.worst.severity, Urgency: g.worst.urgency, Certainty: g.worst.certainty, Issuer: g.worst.sender } })}
            >
              <Icon name="alert" className={sevClass(g.worst.severity)} />
              <div className="grow">
                <div className="t">{g.event} <span className="tag">{g.n}</span></div>
                <div className="m trunc">{g.nearest !== null ? `nearest ${F.qs(F.dist(g.nearest))} · ` : ''}{g.worst.area}</div>
              </div>
              <Icon name="chevR" className="faint" size={13} />
            </button>
          ))}
        </div>
      )}
      <div style={{ padding: '6px 10px 8px' }}>
        <Src of={[na, eo]} />
        <div className="src">EONET lists named storms worldwide with their last reported position. NWS products cover the United States. Official forecasts: nhc.noaa.gov.</div>
      </div>
    </Panel>
  );
}
