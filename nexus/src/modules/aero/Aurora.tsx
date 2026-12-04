import { useEffect, useMemo, useRef, useState } from 'react';
import { useSource, type Live } from '../../core/data';
import type { Loc } from '../../core/location';
import { palette } from '../../core/settings';
import * as F from '../../core/format';
import { subsolarPoint } from '../../core/astro';
import { darkness } from '../../core/planets';
import { distanceKm } from '../../core/geo';
import { landRings } from '../../viz/world';
import { aurora, auroraAt, outlook, solarCycle, SUVI_URL, type AuroraGrid } from '../../sources/sky';
import { kpClass, kpToG, type SpaceWx } from '../../sources/space';
import { Panel, Gate, Src, Stat, Seg, LineChart, Legend, useBp, useNow, useSize } from '../../ui';
import { geomagneticLat, rgba } from './skyutil';
import { nightWindow } from './Sky';
import { useOnDemand } from './shared';

const RAD = Math.PI / 180;
/** Lowest latitude drawn on the polar maps. */
const EDGE = 35;

function ramp(v: number): [number, number, number] {
  // green → yellow → red, the convention NOAA uses for this product.
  const stops: [number, number, number, number][] = [[0, 46, 204, 140], [35, 150, 222, 110], [60, 240, 216, 90], [100, 240, 96, 84]];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const a = stops[i - 1], b = stops[i], k = (v - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
    }
  }
  return [240, 96, 84];
}

function PolarMap({ g: grid, south, loc, t }: { g: AuroraGrid; south: boolean; loc: Loc; t: number }) {
  const [wrap, size] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = canvas.current;
    const s = Math.min(size.w, size.h);
    if (!cv || s < 40) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = s * dpr;
    cv.height = s * dpr;
    const ctx = cv.getContext('2d')!;
    const P = palette();
    const lon0 = loc.lon;
    const sun = subsolarPoint(t);
    const sSin = Math.sin(sun.lat * RAD), sCos = Math.cos(sun.lat * RAD);

    // Raster layer: one lookup per pixel, at most 420 px across, then scaled.
    const N = Math.min(420, Math.round(s * dpr));
    const off = document.createElement('canvas');
    off.width = off.height = N;
    const o = off.getContext('2d')!;
    const img = o.createImageData(N, N);
    const c = N / 2, R = N / 2 - 1;
    const sample = (lat: number, lon: number) => {
      const lo = ((lon % 360) + 360) % 360, la = lat + 90;
      const l0 = Math.floor(lo), a0 = Math.max(0, Math.min(179, Math.floor(la)));
      const fl = lo - l0, fa = la - a0, l1 = (l0 + 1) % 360;
      const v = (l: number, a: number) => grid.grid[l * 181 + a] ?? 0;
      return v(l0, a0) * (1 - fl) * (1 - fa) + v(l1, a0) * fl * (1 - fa) + v(l0, a0 + 1) * (1 - fl) * fa + v(l1, a0 + 1) * fl * fa;
    };
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const dx = (x - c) / R, dy = (y - c) / R, rr = Math.hypot(dx, dy);
        if (rr > 1) continue;
        const lat = (south ? -1 : 1) * (90 - rr * (90 - EDGE));
        const lon = lon0 + Math.atan2(south ? -dx : dx, dy) / RAD;
        const day = Math.sin(lat * RAD) * sSin + Math.cos(lat * RAD) * sCos * Math.cos((lon - sun.lon) * RAD) > 0;
        const v = sample(lat, lon);
        const i = (y * N + x) * 4;
        if (v >= 0.5) {
          const [r, g, b] = ramp(v);
          img.data[i] = r;
          img.data[i + 1] = g;
          img.data[i + 2] = b;
          img.data[i + 3] = Math.min(235, (0.03 + v / 45) * 255) * (day ? 0.4 : 1);
        } else if (day) {
          // Daylight: aurora cannot be seen here whatever the probability.
          img.data[i] = 242;
          img.data[i + 1] = 193;
          img.data[i + 2] = 78;
          img.data[i + 3] = 16;
        }
      }
    }
    o.putImageData(img, 0, 0);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, s, s);
    const cx = s / 2, cy = s / 2, Rs = s / 2 - 1;
    const proj = (lat: number, lon: number): [number, number] => {
      const r = ((90 - Math.abs(lat)) / (90 - EDGE)) * Rs, th = (lon - lon0) * RAD;
      return [cx + (south ? -1 : 1) * r * Math.sin(th), cy + r * Math.cos(th)];
    };
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, Rs, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = P.bg0;
    ctx.fillRect(0, 0, s, s);
    // Land
    ctx.fillStyle = P.bg2;
    ctx.strokeStyle = P.line3;
    ctx.lineWidth = 0.75;
    for (const ring of landRings) {
      if (!ring.some(([, la]) => (south ? la < -EDGE + 8 : la > EDGE - 8))) continue;
      ctx.beginPath();
      ring.forEach(([lo, la], i) => {
        const [x, y] = proj(south ? Math.min(la, -1) : Math.max(la, 1), lo);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.drawImage(off, 0, 0, s, s);
    // Graticule
    ctx.strokeStyle = rgba(P.tx2, 0.28);
    ctx.fillStyle = P.tx2;
    ctx.font = `400 9px ${P.mono}`;
    for (const la of [40, 50, 60, 70, 80]) {
      ctx.beginPath();
      ctx.arc(cx, cy, ((90 - la) / (90 - EDGE)) * Rs, 0, Math.PI * 2);
      ctx.stroke();
      if (la < 80) ctx.fillText(`${la}°`, cx + 3, cy - ((90 - la) / (90 - EDGE)) * Rs + 10);
    }
    for (let lo = 0; lo < 360; lo += 30) {
      const [x, y] = proj(south ? -EDGE : EDGE, lo), [x2, y2] = proj(south ? -85 : 85, lo);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = P.line3;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, Rs, 0, Math.PI * 2);
    ctx.stroke();
    // Observer: on the map if within range, otherwise a tick on the rim along their meridian.
    const mine = south ? loc.lat < 0 : loc.lat >= 0;
    if (mine) {
      const inRange = Math.abs(loc.lat) >= EDGE;
      const [x, y] = inRange ? proj(loc.lat, loc.lon) : [cx, cy + Rs - 6];
      ctx.strokeStyle = P.ok;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (inRange) ctx.arc(x, y, 5, 0, Math.PI * 2);
      else {
        ctx.moveTo(x - 5, y - 4);
        ctx.lineTo(x, y + 4);
        ctx.lineTo(x + 5, y - 4);
      }
      ctx.stroke();
      ctx.fillStyle = P.ok;
      ctx.font = `600 9px ${P.mono}`;
      ctx.textAlign = 'center';
      ctx.fillText(inRange ? 'YOU' : `YOU · ${Math.abs(loc.lat).toFixed(0)}°${loc.lat < 0 ? 'S' : 'N'}, OFF MAP`, x, y - 9);
      ctx.textAlign = 'left';
    }
  }, [size, grid, south, loc.lat, loc.lon, t]);
  return (
    <div className="polar" ref={wrap}>
      <canvas ref={canvas} style={{ width: Math.min(size.w, size.h) || '100%', height: Math.min(size.w, size.h) || '100%' }} role="img" aria-label={`${south ? 'Southern' : 'Northern'} hemisphere aurora probability map, peak ${south ? grid.maxS : grid.maxN} percent`} />
      <span className="polar-tag lbl">{south ? 'South' : 'North'} · peak {south ? grid.maxS : grid.maxN}%</span>
    </div>
  );
}

interface Reading {
  overhead: number;
  /** Strongest probability within 8° poleward of the observer, ±20° of longitude. */
  near: number;
  /** Closest point with ≥10 % probability. */
  nearestKm: number | null;
  nearestLat: number | null;
}

function read(g: AuroraGrid, lat: number, lon: number): Reading {
  const pole = lat >= 0 ? 1 : -1;
  let near = 0, nearestKm: number | null = null, nearestLat: number | null = null;
  for (let dl = -40; dl <= 40; dl += 2) {
    for (let la = Math.round(lat); pole > 0 ? la <= 88 : la >= -88; la += pole) {
      const v = auroraAt(g, la, lon + dl);
      if (Math.abs(dl) <= 20 && Math.abs(la - lat) <= 8) near = Math.max(near, v);
      if (v >= 10) {
        const km = distanceKm(lat, lon, la, lon + dl);
        if (nearestKm === null || km < nearestKm) (nearestKm = km), (nearestLat = la);
        break;
      }
    }
  }
  return { overhead: auroraAt(g, lat, lon), near, nearestKm, nearestLat };
}

function verdict(r: Reading, darkTonight: boolean, sunUp: boolean): { text: string; tone: string } {
  if (!darkTonight) return { tone: 'dim', text: 'Not visible: the sky does not get dark enough at your location tonight.' };
  const when = sunUp ? ' once it is dark, if this level holds' : '';
  if (r.overhead >= 50) return { tone: 'ok', text: `Likely overhead${when}. Look up, away from lights.` };
  if (r.overhead >= 15) return { tone: 'ok', text: `Possible overhead${when}. Find a dark spot with an open sky.` };
  if (r.near >= 30) return { tone: 'warn', text: `May be visible low on the ${r.nearestLat !== null && r.nearestLat < 0 ? 'southern' : 'northern'} horizon${when}.` };
  if (r.near >= 10) return { tone: 'warn', text: `A slight chance low on the poleward horizon${when}, under dark, clear skies.` };
  return { tone: 'dim', text: 'Not expected at your location in the next hour.' };
}

export function Aurora({ loc, swx }: { loc: Loc; swx: Live<SpaceWx> }) {
  const bp = useBp();
  const now = useNow(60000);
  const au = useSource(aurora);
  const [hemi, setHemi] = useState<'N' | 'S'>(loc.lat >= 0 ? 'N' : 'S');
  const [showCycle, setShowCycle] = useState(false);
  const cyc = useOnDemand(solarCycle, showCycle);
  const out = useSource(outlook);
  const [img, setImg] = useState<'idle' | 'loading' | 'ok' | 'err'>('idle');
  const [fullText, setFullText] = useState(false);

  const gm = geomagneticLat(loc.lat, loc.lon);
  const dk = useMemo(() => darkness(nightWindow(now, loc.lat, loc.lon), loc.lat, loc.lon), [Math.floor(now / 600000), loc.lat, loc.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const darkTonight = dk.minSunAlt < -10;
  const sunUp = dk.sunset !== undefined && now < dk.sunset;
  const kpNow = swx.data?.kpNow ?? null;
  const kpNext = useMemo(() => {
    const f = (swx.data?.kpForecast ?? []).filter((k) => k.t > now - 3 * 3600_000 && k.t < now + 24 * 3600_000);
    return f.length ? f.reduce((a, b) => (b.kp > a.kp ? b : a)) : null;
  }, [swx.data, Math.floor(now / 600000)]); // eslint-disable-line react-hooks/exhaustive-deps
  // Rule of thumb: the auroral oval's equatorward edge sits near 66.5° − 2·Kp geomagnetic latitude,
  // and a display can be seen low on the horizon from roughly 8° further away.
  const kpOver = (66.5 - Math.abs(gm)) / 2, kpHoriz = (66.5 - 8 - Math.abs(gm)) / 2;
  const kpNeed = (k: number) => (k > 9 ? 'beyond the scale (Kp tops out at 9)' : k <= 0 ? 'any activity' : `Kp ${Math.ceil(k * 3) / 3 >= 9 ? 9 : (Math.ceil(k * 3) / 3).toFixed(1).replace('.0', '')}+`);

  return (
    <div className="deck sky">
      <Panel title="Aurora — next hour" code="AUR-01" of={au} className="m6 l7" expandable actions={bp === 'n' ? <Seg value={hemi} onChange={setHemi} label="Hemisphere" options={[{ v: 'N', l: 'North' }, { v: 'S', l: 'South' }]} /> : undefined}>
        <Gate of={au}>
          {(g) => {
            const r = read(g, loc.lat, loc.lon);
            const v = verdict(r, darkTonight, sunUp);
            return (
              <>
                <div className={`aur-verdict ${v.tone}`}>{v.text}</div>
                <div className={`polar-pair ${bp === 'n' ? 'one' : ''}`}>
                  {(bp !== 'n' || hemi === 'N') && <PolarMap g={g} south={false} loc={loc} t={now} />}
                  {(bp !== 'n' || hemi === 'S') && <PolarMap g={g} south loc={loc} t={now} />}
                </div>
                <div className="aur-key">
                  <span className="aur-ramp" aria-hidden="true" /><span>10%</span><span>50%</span><span>90% chance of aurora overhead</span>
                  <span><i className="aur-day" />daylight</span>
                </div>
                <div className="stats" style={{ marginTop: 12 }}>
                  <Stat label="Overhead, your location" value={r.overhead} unit="%" tone={r.overhead >= 15 ? 'ok' : undefined} />
                  <Stat label="Nearest 10% zone" value={r.nearestKm === null ? '—' : F.dist(r.nearestKm).v} unit={r.nearestKm === null ? undefined : F.dist(r.nearestKm).u} sub={r.nearestLat === null ? 'none on your side of the pole' : `at ${Math.abs(r.nearestLat)}°${r.nearestLat < 0 ? 'S' : 'N'}`} />
                  <Stat label="Valid for" value={F.clock(g.forecast)} sub={`from solar wind at ${F.clock(g.observed)}`} />
                </div>
                <div className="src" style={{ marginTop: 10 }}>
                  Maps are centred on each pole with your meridian pointing down. The colour is the probability of visible aurora directly overhead; a display can also be seen low on the horizon from several hundred kilometres away. Cloud and city lights are not included.
                </div>
                <Src of={au} />
              </>
            );
          }}
        </Gate>
      </Panel>

      <div className="stack m6 l5">
        <Panel title="Your odds" code="AUR-02" of={swx}>
          <div className="stats">
            <Stat label="Kp now" value={kpNow === null ? '—' : kpNow.toFixed(1)} tone={kpClass(kpNow)} sub={kpNow === null ? 'unavailable' : kpToG(kpNow) ? `G${kpToG(kpNow)} storm` : 'quiet to unsettled'} />
            <Stat label="Peak Kp, next 24 h" value={kpNext ? kpNext.kp.toFixed(1) : '—'} tone={kpNext ? kpClass(kpNext.kp) : undefined} sub={kpNext ? `forecast for ${F.clock(kpNext.t)}` : 'forecast unavailable'} />
            <Stat label="Geomagnetic latitude" value={`${Math.abs(gm).toFixed(1)}°`} sub={gm < 0 ? 'south' : 'north'} />
          </div>
          <dl className="kv sky-kv" style={{ marginTop: 12 }}>
            <dt>Overhead here needs</dt><dd>{kpNeed(kpOver)}</dd>
            <dt>On the horizon needs</dt><dd>{kpNeed(kpHoriz)}</dd>
            <dt>Dark enough tonight</dt><dd>{darkTonight ? (dk.nauticalDusk && dk.nauticalDawn ? `${F.clock(dk.nauticalDusk)} – ${F.clock(dk.nauticalDawn)}` : 'yes') : 'no'}</dd>
          </dl>
          <div className="src" style={{ marginTop: 8 }}>
            The Kp thresholds are a rule of thumb (oval edge ≈ 66.5° − 2 × Kp geomagnetic latitude, dipole model), not a NOAA product. Kp and its forecast: NOAA SWPC.
          </div>
        </Panel>

        <Panel title="NOAA 3-day forecast" code="AUR-03" of={out}>
          <Gate of={out}>
            {(o) => {
              const geo = o.text.split(/\nB\. /)[0];
              return (
                <>
                  <div className="lbl">Issued {o.issued}</div>
                  <pre className="aur-text">{fullText ? o.text : geo}</pre>
                  <button className="btn sm" onClick={() => setFullText((v) => !v)}>{fullText ? 'Geomagnetic section only' : 'Show radiation and radio sections'}</button>
                </>
              );
            }}
          </Gate>
        </Panel>
      </div>

      <Panel title="Solar cycle" code="AUR-04" of={showCycle ? cyc : undefined} className="m6 l7">
        {!showCycle ? (
          <div className="row between wrap">
            <span className="dim" style={{ maxWidth: 420 }}>Monthly sunspot numbers for the last two cycles with the official prediction. More sunspots mean more flares and more aurora.</span>
            <button className="btn" onClick={() => setShowCycle(true)}>Load chart · 0.5 MB</button>
          </div>
        ) : (
          <Gate of={cyc}>
            {(c) => {
              const last = c.observed[c.observed.length - 1];
              return (
                <>
                  <LineChart
                    height={170}
                    ariaLabel="Monthly sunspot number, observed and predicted"
                    xFormat={(x) => String(new Date(x).getUTCFullYear())}
                    xTicks={6}
                    mark={now}
                    series={[
                      { name: 'Observed', color: 'warn', area: true, points: c.observed.map((o) => ({ x: o.t, y: o.ssn })) },
                      { name: 'Predicted', color: 'ac', dashed: true, points: c.predicted.map((p) => ({ x: p.t, y: p.ssn })) },
                      { name: 'Range high', color: 'tx2', dashed: true, points: c.predicted.map((p) => ({ x: p.t, y: p.hi })) },
                      { name: 'Range low', color: 'tx2', dashed: true, points: c.predicted.map((p) => ({ x: p.t, y: p.lo })) },
                    ]}
                  />
                  <Legend items={[{ name: 'Observed monthly mean', color: 'warn' }, { name: 'NOAA/NASA prediction', color: 'ac' }, { name: 'Prediction range', color: 'tx2' }]} />
                  {last && <div className="src" style={{ marginTop: 6 }}>Latest month {new Date(last.t).toISOString().slice(0, 7)}: sunspot number {last.ssn.toFixed(0)}{last.f107 ? `, 10.7 cm radio flux ${last.f107.toFixed(0)} sfu` : ''}.</div>}
                  <Src of={cyc} />
                </>
              );
            }}
          </Gate>
        )}
      </Panel>

      <Panel title="The Sun now" code="AUR-05" className="m6 l5">
        {img === 'idle' ? (
          <div className="row between wrap">
            <span className="dim" style={{ maxWidth: 360 }}>Latest extreme-ultraviolet image of the Sun from the GOES weather satellite. Bright areas are active regions; dark patches are coronal holes.</span>
            <button className="btn" onClick={() => setImg('loading')}>Load image · 0.7 MB</button>
          </div>
        ) : (
          <>
            {img === 'err' ? (
              <div className="state err" style={{ minHeight: 120 }}><b>Image unavailable</b><button className="btn sm" onClick={() => setImg('loading')}>Retry</button></div>
            ) : (
              <img className="suvi" src={`${SUVI_URL}?t=${Math.floor(now / 600000)}`} alt="Sun in extreme ultraviolet, 195 ångström, from GOES SUVI" onLoad={() => setImg('ok')} onError={() => setImg('err')} />
            )}
            {img === 'loading' && <div className="lbl">Loading…</div>}
            <div className="src" style={{ marginTop: 6 }}>GOES SUVI 195 Å, latest frame published by NOAA SWPC. The capture time is printed on the image itself.</div>
          </>
        )}
      </Panel>
    </div>
  );
}
