import { useMemo, useState } from 'react';
import type { Live } from '../../core/data';
import type { Loc } from '../../core/location';
import * as F from '../../core/format';
import { openDossier } from '../../core/dossier';
import { BODIES, PLANET_IDS, bodyHorizontal, bodyInfo, bodyState, compass16, darkness, decLabel, horizontal, precessJ2000, raLabel, riseTransitSet, AU_KM, type BodyId, type BodyState, type Darkness } from '../../core/planets';
import { moonPhase } from '../../core/astro';
import { STARS } from '../../core/stars';
import { lookAt, type Pass, type Sat } from '../../core/orbit';
import { ISS_ID } from '../../sources/space';
import { Panel, Seg, Toggle, Icon, Empty, useNow, useSize } from '../../ui';
import { SkyMap, pickKey, type SkyLayers, type SkyPick } from './SkyMap';
import { shortName, type PassState } from './shared';

const MIN = 60000, HOUR = 3600000;

// ── Tonight ──────────────────────────────────────────────────

interface Visibility {
  id: BodyId;
  name: string;
  /** Altitude every 10 minutes across the window. */
  alt: number[];
  /** Observable window: above 5° while the sky is dark enough for this object. */
  from?: number;
  to?: number;
  bestT?: number;
  bestAlt?: number;
  bestAz?: number;
  mag: number;
  elongation: number;
  verdict: string;
  tone: 'ok' | 'warn' | 'dim';
}
interface Tonight {
  start: number;
  end: number;
  step: number;
  sunAlt: number[];
  dark: Darkness;
  rows: Visibility[];
}

/** The 24 hours from local solar noon that contain the coming (or current) night. */
export function nightWindow(now: number, lat: number, lon: number): number {
  const shift = (lon / 15) * HOUR;
  let noon = Math.floor((now + shift) / 86400000) * 86400000 + 12 * HOUR - shift;
  if (now < noon && bodyHorizontal('sun', now, lat, lon).alt < -0.833) noon -= 86400000;
  return noon;
}

function computeTonight(now: number, lat: number, lon: number): Tonight {
  const start = nightWindow(now, lat, lon);
  const step = 10 * MIN, n = 144;
  const sunAlt: number[] = [];
  for (let i = 0; i <= n; i++) sunAlt.push(bodyHorizontal('sun', start + i * step, lat, lon).alt);
  const rows: Visibility[] = (['moon', ...PLANET_IDS] as BodyId[]).map((id) => {
    const faint = id === 'uranus' || id === 'neptune';
    // Bright planets show in civil twilight; the faint ones need real darkness.
    const sunLimit = id === 'moon' ? -0.833 : faint ? -14 : id === 'mercury' || id === 'venus' || id === 'jupiter' ? -5 : -8;
    const alt: number[] = [];
    let from: number | undefined, to: number | undefined, bestT: number | undefined, bestAlt = -90;
    for (let i = 0; i <= n; i++) {
      const t = start + i * step;
      const a = bodyHorizontal(id, t, lat, lon).alt;
      alt.push(a);
      if (a >= 5 && sunAlt[i] <= sunLimit) {
        from ??= t;
        to = t;
        if (a > bestAlt) (bestAlt = a), (bestT = t);
      }
    }
    const mid = bodyState(id, bestT ?? start + 12 * HOUR, lat, lon);
    let verdict: string, tone: Visibility['tone'];
    if (bestT === undefined) {
      tone = 'dim';
      verdict = id !== 'moon' && mid.elongation < 15 ? `Too close to the Sun (${mid.elongation.toFixed(0)}° away)` : Math.max(...alt) < 5 ? 'Stays below the horizon tonight' : 'Up only in daylight or bright twilight';
    } else {
      const when = bestT - start < 9 * HOUR ? 'evening' : bestT - start < 15 * HOUR ? 'night' : 'before dawn';
      tone = faint ? 'warn' : 'ok';
      verdict = `${faint ? (id === 'uranus' ? 'Binoculars · ' : 'Telescope · ') : ''}Best ${when}, ${compass16(mid.az)} at ${Math.round(bestAlt)}°`;
    }
    return { id, name: mid.name, alt, from, to, bestT, bestAlt: bestT === undefined ? undefined : bestAlt, bestAz: mid.az, mag: mid.mag, elongation: mid.elongation, verdict, tone };
  });
  return { start, end: start + n * step, step, sunAlt, dark: darkness(start, lat, lon), rows };
}

function Timeline({ data, now, onPick }: { data: Tonight; now: number; onPick: (id: BodyId, t?: number) => void }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const W = Math.max(280, size.w), L = 62, rowH = 21, top = 16;
  const H = top + data.rows.length * rowH + 6;
  const x = (t: number) => L + ((t - data.start) / (data.end - data.start)) * (W - L - 4);
  // Sky-brightness bands from the Sun's altitude.
  const bands: { a: number; b: number; cls: string }[] = [];
  const cls = (alt: number) => (alt > -0.833 ? 'day' : alt > -6 ? 'civ' : alt > -12 ? 'nau' : alt > -18 ? 'ast' : 'ngt');
  let a = 0;
  for (let i = 1; i <= data.sunAlt.length; i++) {
    if (i === data.sunAlt.length || cls(data.sunAlt[i]) !== cls(data.sunAlt[a])) {
      bands.push({ a: data.start + a * data.step, b: data.start + Math.min(i, data.sunAlt.length - 1) * data.step, cls: cls(data.sunAlt[a]) });
      a = i;
    }
  }
  const ticks: number[] = [];
  for (let t = Math.ceil(data.start / (3 * HOUR)) * 3 * HOUR; t < data.end; t += 3 * HOUR) ticks.push(t);
  const runs = (r: Visibility, test: (alt: number, i: number) => boolean) => {
    const out: [number, number][] = [];
    let s = -1;
    r.alt.forEach((v, i) => {
      const ok = test(v, i);
      if (ok && s < 0) s = i;
      if ((!ok || i === r.alt.length - 1) && s >= 0) (out.push([s, ok ? i : i - 1]), (s = -1));
    });
    return out;
  };
  return (
    <div ref={ref} className="sky-tl">
      <svg width={W} height={H} role="img" aria-label="Visibility timeline for tonight">
        {bands.map((b, i) => <rect key={i} className={`tl-${b.cls}`} x={x(b.a)} y={top - 3} width={Math.max(0, x(b.b) - x(b.a))} height={H - top + 3} />)}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={top - 3} y2={H} className="tl-tick" />
            <text x={x(t)} y={9} className="tl-h" textAnchor="middle">{F.clock(t).slice(0, 5)}</text>
          </g>
        ))}
        {data.rows.map((r, i) => {
          const y = top + i * rowH + rowH / 2;
          const color = bodyInfo(r.id).color;
          return (
            <g key={r.id} className="tl-row" onClick={() => onPick(r.id, r.bestT)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onPick(r.id, r.bestT)} aria-label={`${r.name}: ${r.verdict}`}>
              <rect x={0} y={y - rowH / 2} width={W} height={rowH} fill="transparent" />
              <text x={0} y={y + 3} className={`tl-n ${r.tone}`}>{r.name}</text>
              {runs(r, (v) => v > 0).map(([s, e]) => <line key={`u${s}`} x1={x(data.start + s * data.step)} x2={x(data.start + e * data.step)} y1={y} y2={y} stroke={color} strokeWidth={1.5} opacity={0.35} />)}
              {r.from !== undefined && r.to !== undefined && <line x1={x(r.from)} x2={Math.max(x(r.to), x(r.from) + 2)} y1={y} y2={y} stroke={color} strokeWidth={6} strokeLinecap="butt" />}
              {r.bestT !== undefined && <circle cx={x(r.bestT)} cy={y} r={2} className="tl-best" />}
            </g>
          );
        })}
        {now >= data.start && now <= data.end && <line x1={x(now)} x2={x(now)} y1={top - 5} y2={H} className="tl-now" />}
      </svg>
      <div className="tl-key">
        <span><i className="tl-day" />day</span><span><i className="tl-civ" />twilight</span><span><i className="tl-ngt" />dark</span>
        <span><b className="thin" />above horizon</span><span><b className="thick" />worth looking</span><span><b className="now" />now</span>
      </div>
    </div>
  );
}

// ── Selected object ──────────────────────────────────────────

function BodyReadout({ id, t, loc, onCentre }: { id: BodyId; t: number; loc: Loc; onCentre: () => void }) {
  const b = bodyState(id, t, loc.lat, loc.lon);
  const rs = useMemo(() => riseTransitSet(id, Math.floor(t / (10 * MIN)) * 10 * MIN, loc.lat, loc.lon), [id, Math.floor(t / (10 * MIN)), loc.lat, loc.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const up = b.alt > 0;
  const dist = id === 'moon' ? `${F.num(b.dist * AU_KM)} km` : `${b.dist.toFixed(id === 'sun' ? 4 : 3)} AU`;
  const phase = id === 'moon' ? moonPhase(t) : null;
  const facts: Record<string, string | number> = {
    Altitude: `${b.alt.toFixed(1)}°`,
    Azimuth: `${b.az.toFixed(1)}° ${compass16(b.az)}`,
    'Right ascension': raLabel(b.ra),
    Declination: decLabel(b.dec),
    Distance: dist,
    'Light time': b.lightSec < 120 ? `${b.lightSec.toFixed(1)} s` : `${(b.lightSec / 60).toFixed(1)} min`,
    ...(id === 'sun' ? {} : { Magnitude: b.mag.toFixed(1), 'Angle from Sun': `${b.elongation.toFixed(1)}°`, Illuminated: `${Math.round(b.illum * 100)}%` }),
  };
  return (
    <>
      <div className="row between" style={{ marginBottom: 8 }}>
        <div>
          <div className="sky-name"><i style={{ background: bodyInfo(id).color }} />{b.name}</div>
          <div className={`lbl ${up ? 'ok' : ''}`}>{up ? `Up · ${compass16(b.az)} · ${Math.round(b.alt)}° high` : 'Below the horizon'}{phase ? ` · ${phase.name}` : ''}</div>
        </div>
        <div className="row">
          <button className="btn sm" onClick={onCentre}><Icon name="target" size={12} /> Centre</button>
          <button
            className="btn sm"
            onClick={() => openDossier({ id, kind: 'body', title: b.name, subtitle: `Computed position for ${loc.name}`, time: t, source: 'NEXUS on-device ephemeris (JPL approximate elements)', facts, meta: { ra: +b.ra.toFixed(3), dec: +b.dec.toFixed(3) } })}
          >Dossier</button>
        </div>
      </div>
      <dl className="kv sky-kv">
        {Object.entries(facts).map(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={`${k}v`} className="num">{v}</dd>])}
        <dt>{rs.alwaysUp ? 'Rise / set' : 'Next rise'}</dt><dd className="num">{rs.alwaysUp ? 'does not set' : rs.alwaysDown ? 'does not rise' : rs.rise ? F.clock(rs.rise) : '—'}</dd>
        {!rs.alwaysUp && !rs.alwaysDown && <><dt>Next set</dt><dd className="num">{rs.set ? F.clock(rs.set) : '—'}</dd></>}
        <dt>Highest</dt><dd className="num">{F.clock(rs.transit)} at {rs.transitAlt.toFixed(0)}°</dd>
      </dl>
    </>
  );
}

function StarReadout({ index, t, loc, onCentre }: { index: number; t: number; loc: Loc; onCentre: () => void }) {
  const s = STARS[index];
  const p = precessJ2000(s.ra, s.dec, t);
  const h = horizontal(p.ra, p.dec, t, loc.lat, loc.lon);
  const colour = s.bv < 0 ? 'blue-white' : s.bv < 0.4 ? 'white' : s.bv < 0.9 ? 'yellow-white' : s.bv < 1.4 ? 'orange' : 'red-orange';
  return (
    <>
      <div className="row between" style={{ marginBottom: 8 }}>
        <div>
          <div className="sky-name">{s.name ?? 'Unnamed star'}</div>
          <div className="lbl">Star · magnitude {s.mag.toFixed(2)} · {colour}</div>
        </div>
        <button className="btn sm" onClick={onCentre}><Icon name="target" size={12} /> Centre</button>
      </div>
      <dl className="kv sky-kv">
        <dt>Altitude</dt><dd className="num">{h.alt.toFixed(1)}°</dd>
        <dt>Azimuth</dt><dd className="num">{h.az.toFixed(1)}° {compass16(h.az)}</dd>
        <dt>Right ascension</dt><dd className="num">{raLabel(p.ra)}</dd>
        <dt>Declination</dt><dd className="num">{decLabel(p.dec)}</dd>
        <dt>Rank</dt><dd className="num">#{index + 1} brightest in the catalogue</dd>
      </dl>
    </>
  );
}

function SatReadout({ sat, t, loc, onCentre, onShow }: { sat: Sat; t: number; loc: Loc; onCentre: () => void; onShow: () => void }) {
  const l = lookAt(sat, t, { lat: loc.lat, lon: loc.lon });
  return (
    <>
      <div className="row between" style={{ marginBottom: 8 }}>
        <div>
          <div className="sky-name">{shortName(sat.name)}</div>
          <div className={`lbl ${l && l.el > 0 ? 'ok' : ''}`}>Satellite · {l && l.el > 0 ? 'above your horizon' : 'below your horizon'}</div>
        </div>
        <div className="row">
          <button className="btn sm" onClick={onCentre}><Icon name="target" size={12} /> Centre</button>
          <button className="btn sm" onClick={onShow}>Orbit</button>
        </div>
      </div>
      {l && (
        <dl className="kv sky-kv">
          <dt>Elevation</dt><dd className="num">{l.el.toFixed(1)}°</dd>
          <dt>Azimuth</dt><dd className="num">{l.az.toFixed(1)}° {compass16(l.az)}</dd>
          <dt>Range</dt><dd className="num">{F.num(l.rangeKm)} km</dd>
          <dt>Elements epoch</dt><dd className="num">{F.rel(sat.epoch)}</dd>
        </dl>
      )}
    </>
  );
}

// ── Tab ──────────────────────────────────────────────────────

export function Sky({ loc, sats, satsLive, tracked, passes, onShowSat }: { loc: Loc; sats: Sat[]; satsLive: Live<unknown>; tracked: number[]; passes: PassState; onShowSat: (id: number) => void }) {
  const now = useNow(15000);
  const [offset, setOffset] = useState(0);
  const t = now + offset * MIN;
  const [pick, setPick] = useState<SkyPick | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const [layers, setLayers] = useState<SkyLayers>({ lines: true, names: true, grid: false, ecliptic: true, sats: true });
  const [showLayers, setShowLayers] = useState(false);
  const bucket = Math.floor(now / (10 * MIN));
  const lat = +loc.lat.toFixed(3), lon = +loc.lon.toFixed(3);
  const tonight = useMemo(() => computeTonight(bucket * 10 * MIN, lat, lon), [bucket, lat, lon]);
  const satIds = useMemo(() => [...new Set([ISS_ID, ...tracked])], [tracked]);
  const centre = () => setFocusTick((n) => n + 1);
  const select = (p: SkyPick | null, at?: number) => {
    setPick(p);
    if (at !== undefined) setOffset(Math.round((at - Date.now()) / (10 * MIN)) * 10);
    if (p) setTimeout(centre, 0);
  };

  const moon = moonPhase(now);
  const moonRS = useMemo(() => riseTransitSet('moon', tonight.start, lat, lon), [tonight.start, lat, lon]);
  const d = tonight.dark;
  const iss: Pass | undefined = passes.passes.find((p) => p.satId === ISS_ID && p.visible && p.end > now);
  const issAny: Pass | undefined = passes.passes.find((p) => p.satId === ISS_ID && p.end > now);
  const visible = tonight.rows.filter((r) => r.id !== 'moon' && r.from !== undefined);
  const selSat = pick?.kind === 'sat' ? sats.find((s) => s.id === pick.id) : undefined;

  return (
    <div className="deck sky">
      <Panel
        title="Sky chart"
        code="SKY-01"
        className="m6 l7 globe-panel"
        flush
        expandable
        actions={<><span className="tag">computed</span><button className={`ibtn ${showLayers ? 'on' : ''}`} onClick={() => setShowLayers((v) => !v)} aria-label="Chart layers" aria-expanded={showLayers}><Icon name="layers" /></button></>}
      >
        <SkyMap lat={loc.lat} lon={loc.lon} t={t} sats={sats} satIds={satIds} layers={layers} pick={pick} onPick={(p) => setPick(p)} focusTick={focusTick} />
        {showLayers && (
          <div className="sky-layers">
            <Toggle checked={layers.lines} onChange={(v) => setLayers({ ...layers, lines: v })} label="Constellation figures" />
            <Toggle checked={layers.names} onChange={(v) => setLayers({ ...layers, names: v })} label="Names" />
            <Toggle checked={layers.ecliptic} onChange={(v) => setLayers({ ...layers, ecliptic: v })} label="Ecliptic (path of the Sun and planets)" />
            <Toggle checked={layers.grid} onChange={(v) => setLayers({ ...layers, grid: v })} label="Altitude / azimuth grid" />
            <Toggle checked={layers.sats} onChange={(v) => setLayers({ ...layers, sats: v })} label="Tracked satellites" />
          </div>
        )}
        <div className="sky-time">
          <div className="row between">
            <span className="num sky-clock">{F.stamp(t)}{offset === 0 ? '' : ` · ${offset > 0 ? '+' : '−'}${F.duration(Math.abs(offset) * MIN)}`}</span>
            <div className="row">
              <button className="btn sm" onClick={() => setOffset((o) => Math.max(-1440, o - 60))} aria-label="One hour earlier">−1h</button>
              <button className={`btn sm ${offset === 0 ? 'pri' : ''}`} onClick={() => setOffset(0)}>Now</button>
              <button className="btn sm" onClick={() => setOffset((o) => Math.min(1440, o + 60))} aria-label="One hour later">+1h</button>
            </div>
          </div>
          <input type="range" min={-1440} max={1440} step={10} value={offset} onChange={(e) => setOffset(+e.target.value)} aria-label="Time offset from now, minutes" />
        </div>
        <div className="src" style={{ padding: '0 10px 8px' }}>
          Positions computed on this device for {loc.name} ({loc.source === 'gps' ? 'GPS' : 'saved location'}). Drag to look around, pinch or scroll to zoom, tap an object. Stars: Hipparcos / Yale bright-star data via d3-celestial.
          {satsLive.status === 'error' && !sats.length ? ' Satellites are not shown: orbital elements are unavailable.' : ''}
        </div>
      </Panel>

      <div className="stack m6 l5">
        <Panel title="Selected" code="SKY-02">
          {!pick && <Empty title="Nothing selected">Tap a star, planet or satellite on the chart, or a row in the timeline.</Empty>}
          {pick?.kind === 'body' && <BodyReadout key={pickKey(pick)} id={pick.id} t={t} loc={loc} onCentre={centre} />}
          {pick?.kind === 'star' && <StarReadout index={pick.index} t={t} loc={loc} onCentre={centre} />}
          {pick?.kind === 'sat' && (selSat ? <SatReadout sat={selSat} t={t} loc={loc} onCentre={centre} onShow={() => onShowSat(selSat.id)} /> : <Empty title="Satellite not in the catalogue" />)}
        </Panel>

        <Panel title="Tonight" code="SKY-03" actions={<span className="tag">computed</span>}>
          <div className="sky-sum">
            {d.minSunAlt > -0.833 ? (
              <b className="warn">The Sun does not set in the next 24 hours.</b>
            ) : d.astroDusk !== undefined && d.astroDawn !== undefined ? (
              <b>Fully dark {F.clock(d.astroDusk)} – {F.clock(d.astroDawn)} <span className="dim">({F.duration(d.astroDawn - d.astroDusk)})</span></b>
            ) : d.minSunAlt > -18 ? (
              <b className="warn">No full darkness tonight — the Sun only reaches {d.minSunAlt.toFixed(0)}°.</b>
            ) : (
              <b>Dark all through this window.</b>
            )}
            <span>
              {visible.length ? `${visible.filter((v) => v.tone === 'ok').map((v) => v.name).join(', ') || 'No naked-eye planets'} visible${visible.some((v) => v.tone === 'warn') ? `; ${visible.filter((v) => v.tone === 'warn').map((v) => v.name).join(' and ')} with optics` : ''}.` : 'No planets are well placed tonight.'}
            </span>
          </div>
          <dl className="kv sky-kv">
            <dt>Sunset</dt><dd className="num">{d.sunset ? F.clock(d.sunset) : '—'}</dd>
            <dt>Civil / nautical dusk</dt><dd className="num">{d.civilDusk ? F.clock(d.civilDusk) : '—'} / {d.nauticalDusk ? F.clock(d.nauticalDusk) : '—'}</dd>
            <dt>Nautical / civil dawn</dt><dd className="num">{d.nauticalDawn ? F.clock(d.nauticalDawn) : '—'} / {d.civilDawn ? F.clock(d.civilDawn) : '—'}</dd>
            <dt>Sunrise</dt><dd className="num">{d.sunrise ? F.clock(d.sunrise) : '—'}</dd>
            <dt>Moon</dt><dd>{moon.name} · {Math.round(moon.fraction * 100)}% lit</dd>
            <dt>Moonrise / set</dt><dd className="num">{moonRS.alwaysUp ? 'up all night' : moonRS.alwaysDown ? 'not up' : `${moonRS.rise ? F.clock(moonRS.rise) : '—'} / ${moonRS.set ? F.clock(moonRS.set) : '—'}`}</dd>
            <dt>Space Station</dt>
            <dd>
              {!sats.length ? <span className="dim">orbital elements unavailable</span>
                : iss ? <button className="lnk" onClick={() => select({ kind: 'sat', id: ISS_ID }, iss.peak)}>visible pass {F.clock(iss.start)}, up to {Math.round(iss.maxEl)}°</button>
                : issAny ? <span className="dim">next pass {F.clock(issAny.start)} — not visible (daylight or in shadow)</span>
                : <span className="dim">{passes.computing ? 'computing…' : 'no pass above 10° in 48 h'}</span>}
            </dd>
          </dl>
        </Panel>
      </div>

      <Panel title="What is up, and when" code="SKY-04" className="m6 l12" actions={<span className="tag">computed</span>}>
        <Timeline data={tonight} now={now} onPick={(id, at) => select({ kind: 'body', id }, at)} />
        <div className="list sky-rows">
          {tonight.rows.map((r) => (
            <button key={r.id} className={`li ${pick?.kind === 'body' && pick.id === r.id ? 'cur' : ''}`} onClick={() => select({ kind: 'body', id: r.id }, r.bestT)}>
              <i className="sky-dot" style={{ background: bodyInfo(r.id).color }} />
              <span className="grow">
                <span className="t">{r.name} <span className="faint num">mag {r.mag.toFixed(1)}</span></span>
                <span className={`m ${r.tone}`}>{r.verdict}{r.from !== undefined && r.to !== undefined ? ` · ${F.clock(r.from)}–${F.clock(r.to)}` : ''}</span>
              </span>
              <Icon name="chevR" size={13} className="faint" />
            </button>
          ))}
        </div>
        <div className="src" style={{ marginTop: 8 }}>
          “Worth looking” means at least 5° above a flat horizon with the sky dark enough for that object. Weather, hills and city lights are not accounted for. Tap a row to jump the chart to its best time.
        </div>
      </Panel>
    </div>
  );
}

export { BODIES };
export type { BodyState };
