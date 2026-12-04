import { useEffect, useMemo, useRef, useState } from 'react';
import type { Loc } from '../../core/location';
import { palette } from '../../core/settings';
import * as F from '../../core/format';
import { openDossier } from '../../core/dossier';
import { BODIES, EARTH_COLOR, PERIOD_DAYS, PLANET_IDS, bodyInfo, bodyState, compass16, heliocentric, type BodyId, type PlanetId } from '../../core/planets';
import { Panel, Seg, Icon, reducedMotion, useNow, useSize } from '../../ui';
import { rgba } from './skyutil';

const DAY = 86400000;
type Scale = 'inner' | 'outer' | 'all';
const ALL: PlanetId[] = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
const colorOf = (id: PlanetId) => (id === 'earth' ? EARTH_COLOR : bodyInfo(id).color);
const nameOf = (id: PlanetId) => (id === 'earth' ? 'Earth' : bodyInfo(id).name);

/** Top-down solar system from real orbital elements. A model of where things are, not a telemetry feed. */
export function Planets({ loc }: { loc: Loc }) {
  const now = useNow(60000);
  const [days, setDays] = useState(0);
  const [scale, setScale] = useState<Scale>('inner');
  const [sel, setSel] = useState<PlanetId>('mars');
  const [playing, setPlaying] = useState(false);
  const t = now + days * DAY;
  const [wrap, size] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const hits = useRef<{ x: number; y: number; id: PlanetId }[]>([]);

  // Orbit outlines: one revolution of each planet, sampled from the same elements.
  const yearBucket = Math.floor(t / (365 * DAY));
  const orbits = useMemo(() => {
    const at = yearBucket * 365 * DAY;
    return ALL.map((id) => {
      const pts: [number, number][] = [];
      for (let i = 0; i <= 96; i++) {
        const p = heliocentric(id, at + (i / 96) * PERIOD_DAYS[id] * DAY);
        pts.push([p.x, p.y]);
      }
      return { id, pts };
    });
  }, [yearBucket]);

  useEffect(() => {
    if (!playing) return;
    if (reducedMotion()) return setPlaying(false);
    let raf = 0, last = performance.now();
    const rate = scale === 'inner' ? 20 : 240; // days of model time per second
    const tick = (ts: number) => {
      const dt = Math.min(0.1, (ts - last) / 1000);
      last = ts;
      setDays((d) => {
        const n = d + rate * dt;
        if (n > 3650) {
          setPlaying(false);
          return 3650;
        }
        return n;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, scale]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !size.w || !size.h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = size.w * dpr;
    cv.height = size.h * dpr;
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const P = palette();
    const W = size.w, H = size.h, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 18;
    const maxAu = scale === 'inner' ? 1.75 : 31;
    // "All" compresses distance with a square root so the inner planets stay readable.
    const rad = (au: number) => (scale === 'all' ? Math.sqrt(au / 31) : au / maxAu) * R;
    const xy = (x: number, y: number): [number, number] => {
      const au = Math.hypot(x, y) || 1e-9;
      const k = rad(au) / au;
      return [cx + x * k, cy - y * k];
    };
    g.clearRect(0, 0, W, H);

    // Distance rings
    g.font = `400 9px ${P.mono}`;
    g.textAlign = 'left';
    for (const au of scale === 'inner' ? [0.5, 1, 1.5] : scale === 'outer' ? [10, 20, 30] : [1, 5, 10, 20, 30]) {
      g.strokeStyle = P.line;
      g.setLineDash([2, 4]);
      g.beginPath();
      g.arc(cx, cy, rad(au), 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = P.tx3;
      g.fillText(`${au} AU`, cx + 3, cy - rad(au) - 3);
    }
    // Direction of the March equinox (the zero of ecliptic longitude)
    g.strokeStyle = P.line2;
    g.beginPath();
    g.moveTo(cx + R - 12, cy);
    g.lineTo(cx + R + 6, cy);
    g.stroke();
    g.fillStyle = P.tx3;
    g.textAlign = 'right';
    g.fillText('♈ 0°', cx + R + 6, cy - 5);

    const shown = ALL.filter((id) => (scale === 'inner' ? PERIOD_DAYS[id] < 700 : true));
    const found: typeof hits.current = [];
    const earth = heliocentric('earth', t);
    const [ex, ey] = xy(earth.x, earth.y);

    for (const o of orbits) {
      if (!shown.includes(o.id)) continue;
      g.strokeStyle = rgba(colorOf(o.id), o.id === sel ? 0.75 : 0.32);
      g.lineWidth = o.id === sel ? 1.25 : 1;
      g.beginPath();
      o.pts.forEach(([x, y], i) => {
        const [sx, sy] = xy(x, y);
        if (i) g.lineTo(sx, sy);
        else g.moveTo(sx, sy);
      });
      g.stroke();
    }

    // Sun
    g.fillStyle = BODIES[0].color;
    g.beginPath();
    g.arc(cx, cy, 5, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = rgba(BODIES[0].color, 0.4);
    g.beginPath();
    g.arc(cx, cy, 9, 0, Math.PI * 2);
    g.stroke();

    // Sight line from Earth to the selected planet
    if (sel !== 'earth' && shown.includes(sel)) {
      const p = heliocentric(sel, t);
      const [px, py] = xy(p.x, p.y);
      g.strokeStyle = rgba(P.ac, 0.7);
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(ex, ey);
      g.lineTo(px, py);
      g.stroke();
      g.setLineDash([]);
    }

    g.textAlign = 'left';
    for (const id of shown) {
      const p = heliocentric(id, t);
      const [x, y] = xy(p.x, p.y);
      g.fillStyle = colorOf(id);
      g.beginPath();
      g.arc(x, y, id === 'jupiter' || id === 'saturn' ? 5 : id === 'earth' ? 4 : 3.5, 0, Math.PI * 2);
      g.fill();
      if (id === sel) {
        g.strokeStyle = P.ac;
        g.lineWidth = 1;
        g.beginPath();
        g.arc(x, y, 9, 0, Math.PI * 2);
        g.stroke();
      }
      g.fillStyle = id === sel || id === 'earth' ? P.tx0 : P.tx1;
      g.font = `500 10px ${P.mono}`;
      const lx = x > cx ? x + 9 : x - 9;
      g.textAlign = x > cx ? 'left' : 'right';
      g.fillText(nameOf(id).toUpperCase(), lx, y + 3);
      found.push({ x, y, id });
    }
    hits.current = found;
  }, [size, t, scale, sel, orbits]);

  const tap = (e: React.PointerEvent) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    let best: PlanetId | null = null, bd = 28;
    for (const h of hits.current) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (d < bd) (bd = d), (best = h.id);
    }
    if (best) setSel(best);
  };

  const rows = useMemo(() => PLANET_IDS.map((id) => bodyState(id, t, loc.lat, loc.lon)), [Math.floor(t / 600000), loc.lat, loc.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const sun = useMemo(() => bodyState('sun', t, loc.lat, loc.lon), [Math.floor(t / 600000), loc.lat, loc.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = sel === 'earth' ? null : rows.find((r) => r.id === sel)!;
  const earthR = useMemo(() => {
    const e = heliocentric('earth', t);
    return Math.hypot(e.x, e.y, e.z);
  }, [Math.floor(t / 600000)]); // eslint-disable-line react-hooks/exhaustive-deps
  const side = (id: BodyId, ra: number) => {
    // East of the Sun → evening sky; west → morning sky.
    const d = ((ra - sun.ra + 540) % 360) - 180;
    return id === 'sun' ? '' : d > 0 ? 'evening sky' : 'morning sky';
  };

  return (
    <div className="deck sky">
      <Panel title="Solar system" code="PLN-01" className="m6 l7 globe-panel" flush expandable actions={<><span className="tag">computed model</span></>}>
        <div className="orrery-top">
          <Seg value={scale} onChange={(v) => (setScale(v), v === 'inner' && PERIOD_DAYS[sel] > 700 && setSel('mars'))} label="Scale" options={[{ v: 'inner', l: 'Inner' }, { v: 'outer', l: 'Outer' }, { v: 'all', l: 'All · compressed' }]} />
        </div>
        <div className="sky-stage orrery" ref={wrap}>
          <canvas ref={canvas} style={{ width: '100%', height: '100%' }} onPointerUp={tap} role="img" aria-label={`Top-down view of the solar system on ${F.dateShort(t)}`} />
          <div className="globe-hud tl">
            <div className="lbl">Viewed from above the Sun’s north pole</div>
            <div className="hud-v num">{scale === 'all' ? 'DISTANCES COMPRESSED (√)' : 'TO SCALE'} · SIZES NOT TO SCALE</div>
          </div>
        </div>
        <div className="sky-time">
          <div className="row between">
            <span className="num sky-clock">{F.dateShort(t)} {new Date(t).getFullYear()}{Math.abs(days) < 0.5 ? ' · today' : ` · ${days > 0 ? '+' : '−'}${Math.abs(days) >= 365 ? `${(Math.abs(days) / 365.25).toFixed(1)} y` : `${Math.round(Math.abs(days))} d`}`}</span>
            <div className="row">
              <button className="btn sm" onClick={() => setPlaying((p) => !p)} aria-pressed={playing}><Icon name={playing ? 'pause' : 'play'} size={12} /> {playing ? 'Pause' : 'Run'}</button>
              <button className={`btn sm ${Math.abs(days) < 0.5 ? 'pri' : ''}`} onClick={() => (setPlaying(false), setDays(0))}>Today</button>
            </div>
          </div>
          <input type="range" min={-3650} max={3650} step={1} value={Math.round(days)} onChange={(e) => (setPlaying(false), setDays(+e.target.value))} aria-label="Date offset in days" />
        </div>
        <div className="src" style={{ padding: '0 10px 8px' }}>
          A model computed on this device from JPL approximate orbital elements (valid 1800–2050). It shows where the planets are; it is not spacecraft or observatory telemetry.
        </div>
      </Panel>

      <div className="stack m6 l5">
        <Panel title={sel === 'earth' ? 'Earth' : cur!.name} code="PLN-02" actions={<span className="tag">computed</span>}>
          {sel === 'earth' || !cur ? (
            <dl className="kv sky-kv">
              <dt>Distance from Sun</dt><dd className="num">{earthR.toFixed(4)} AU</dd>
              <dt>Sunlight takes</dt><dd className="num">{((earthR * 149597870.7) / 299792.458 / 60).toFixed(2)} min</dd>
              <dt>Orbital period</dt><dd className="num">365.26 d</dd>
            </dl>
          ) : (
            <>
              <div className="row between" style={{ marginBottom: 8 }}>
                <div className={`lbl ${cur.alt > 0 ? 'ok' : ''}`}>{cur.alt > 0 ? `In your sky now · ${compass16(cur.az)} · ${Math.round(cur.alt)}° high` : 'Below your horizon now'}</div>
                <button className="btn sm" onClick={() => openDossier({ id: cur.id, kind: 'body', title: cur.name, subtitle: `Computed for ${F.dateShort(t)}`, time: t, source: 'NEXUS on-device ephemeris (JPL approximate elements)', facts: { 'Distance from Earth': `${cur.dist.toFixed(3)} AU`, 'Distance from Sun': `${cur.sunDist.toFixed(3)} AU`, Magnitude: cur.mag.toFixed(1), 'Angle from Sun': `${cur.elongation.toFixed(1)}°` } })}>Dossier</button>
              </div>
              <dl className="kv sky-kv">
                <dt>From Earth</dt><dd className="num">{cur.dist.toFixed(3)} AU · {F.num(cur.dist * 149.5978707, 1)} M km</dd>
                <dt>From Sun</dt><dd className="num">{cur.sunDist.toFixed(3)} AU</dd>
                <dt>Light time to Earth</dt><dd className="num">{cur.lightSec < 3600 ? `${(cur.lightSec / 60).toFixed(1)} min` : `${(cur.lightSec / 3600).toFixed(2)} h`}</dd>
                <dt>Angle from Sun</dt><dd className="num">{cur.elongation.toFixed(1)}° · {side(cur.id, cur.ra)}</dd>
                <dt>Brightness</dt><dd className="num">mag {cur.mag.toFixed(1)}</dd>
                <dt>Disc lit</dt><dd className="num">{Math.round(cur.illum * 100)}%</dd>
                <dt>Orbital period</dt><dd className="num">{PERIOD_DAYS[cur.id as PlanetId] > 800 ? `${(PERIOD_DAYS[cur.id as PlanetId] / 365.256).toFixed(2)} y` : `${PERIOD_DAYS[cur.id as PlanetId].toFixed(1)} d`}</dd>
              </dl>
            </>
          )}
        </Panel>
        <Panel title="Planets" code="PLN-03" flush>
          <div className="scroll-x">
            <table className="tbl">
              <thead><tr><th>Planet</th><th className="r">From Earth</th><th className="r">Light</th><th className="r">Mag</th><th>Where</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={`click ${sel === r.id ? 'sel' : ''}`} onClick={() => (setSel(r.id as PlanetId), scale === 'inner' && PERIOD_DAYS[r.id as PlanetId] > 700 && setScale('all'))} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSel(r.id as PlanetId)}>
                    <td><i className="sky-dot" style={{ background: bodyInfo(r.id).color }} /> {r.name}</td>
                    <td className="r">{r.dist.toFixed(2)} AU</td>
                    <td className="r">{r.lightSec < 3600 ? `${(r.lightSec / 60).toFixed(0)} m` : `${(r.lightSec / 3600).toFixed(1)} h`}</td>
                    <td className="r">{r.mag.toFixed(1)}</td>
                    <td className={r.elongation < 15 ? 'faint' : ''}>{r.elongation < 15 ? 'near the Sun' : side(r.id, r.ra)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}
