import { useEffect, useMemo, useRef, useState } from 'react';
import { useSource } from '../../core/data';
import { useLocation } from '../../core/location';
import { palette, useSettings } from '../../core/settings';
import { subsolarPoint, sunPosition } from '../../core/astro';
import { drapHafMHz, estimateFoF2, mufForPath } from '../../core/rf';
import { clock, dateShort, utcStamp } from '../../core/format';
import { kpClass, spaceWx, xrayClass } from '../../sources/space';
import { DRAP_IMAGES, outlook27, solarIndices } from '../../sources/signals';
import { landRings } from '../../viz/world';
import { Gate, Legend, LineChart, Panel, Seg, Src, Stat, useBp, useNow, useSize } from '../../ui';

const HF = [
  { band: '160 m', f: 1.9 }, { band: '80 m', f: 3.75 }, { band: '60 m', f: 5.36 }, { band: '40 m', f: 7.15 }, { band: '30 m', f: 10.12 },
  { band: '20 m', f: 14.2 }, { band: '17 m', f: 18.1 }, { band: '15 m', f: 21.2 }, { band: '12 m', f: 24.9 }, { band: '10 m', f: 28.5 },
];
const PATH_KM = 3000;

type Cond = 'open' | 'fair' | 'closed' | 'absorbed';
const COND: Record<Cond, { label: string; cls: string; color: string }> = {
  open: { label: 'Likely open', cls: 'ok', color: 'var(--ok)' },
  fair: { label: 'Marginal', cls: 'warn', color: 'var(--warn)' },
  closed: { label: 'Likely closed', cls: 'faint', color: 'var(--bg4)' },
  absorbed: { label: 'Absorbed', cls: 'crit', color: 'var(--crit)' },
};

/**
 * Rule-of-thumb band state. Inputs: band frequency, sun elevation at the station,
 * the 10.7 cm flux, and (for "now" only) the GOES X-ray flux and Kp.
 * These rules are stated in the panel footer. They are NOT a propagation model.
 */
export function estimateBand(f: number, elev: number, f107: number, xray: number | null, kp: number | null): { long: Cond; local: Cond; why: string } {
  const foF2 = estimateFoF2(f107, elev);
  const muf = mufForPath(foF2, PATH_KM);
  const sunUp = Math.max(0, Math.sin((elev * Math.PI) / 180));
  const haf = xray ? drapHafMHz(xray) * sunUp ** 0.75 : 0;
  let long: Cond = f <= muf * 0.85 ? 'open' : f <= muf ? 'fair' : 'closed';
  let local: Cond = f <= foF2 * 0.9 ? 'open' : f <= foF2 ? 'fair' : 'closed';
  let why = long === 'closed' ? `above the estimated ${muf.toFixed(0)} MHz limit` : long === 'fair' ? 'close to the estimated limit' : 'below the estimated limit';
  // Ordinary daytime D-layer absorption on the low bands.
  if (elev > 5 && f < 4.5) { long = 'absorbed'; if (elev > 25) local = local === 'open' ? 'fair' : local; why = 'daylight absorbs low bands — wait for dusk'; }
  else if (elev > 30 && f < 8 && long === 'open') { long = 'fair'; why = 'midday absorption weakens long paths'; }
  // Solar-flare absorption (the D-RAP relation), sunlit side only.
  if (haf > 0 && f < haf && haf >= 5) { long = 'absorbed'; local = 'absorbed'; why = `flare absorption up to about ${haf.toFixed(0)} MHz`; }
  if (kp !== null && kp >= 5 && long === 'open') { long = 'fair'; why = 'geomagnetic storm — unstable, polar paths poor'; }
  return { long, local, why };
}

function Now() {
  const sw = useSource(spaceWx);
  const si = useSource(solarIndices);
  const { loc } = useLocation();
  const now = useNow(60000);
  const f107 = si.data?.f107 ?? sw.data?.f107 ?? null;
  const day = si.data?.days[si.data.days.length - 1];
  const elev = sunPosition(now, loc.lat, loc.lon).altitude;
  const foF2 = f107 !== null ? estimateFoF2(f107, elev) : null;
  const xr = sw.data?.xrayNow ?? null;
  const kp = sw.data?.kpNow ?? null;
  const sc = sw.data?.scales;
  return (
    <Panel title="Propagation now" code="COM-P1" className="m6 l12" of={[si, sw]}>
      <div className="col">
        <div className="stats">
          <Stat label="Solar flux (F10.7)" value={f107 ?? '—'} unit="sfu" tone={f107 === null ? undefined : f107 >= 150 ? 'ok' : f107 >= 100 ? 'blue' : 'warn'} sub={f107 === null ? 'unavailable' : f107 >= 150 ? 'high — upper HF bands favoured' : f107 >= 100 ? 'moderate' : 'low — upper HF bands quiet'} />
          <Stat label="Sunspot number" value={day?.ssn ?? '—'} sub={day ? `daily value, ${day.date}` : 'unavailable'} />
          <Stat label="Planetary Kp" value={kp !== null ? kp.toFixed(1) : '—'} tone={kpClass(kp)} sub={kp === null ? 'unavailable' : kp >= 5 ? 'storm — HF unsettled' : kp >= 4 ? 'active' : 'quiet'} />
          <Stat label="X-ray level" value={xrayClass(xr)} tone={xr !== null && xr >= 1e-4 ? 'crit' : xr !== null && xr >= 1e-5 ? 'warn' : undefined} sub={xr !== null && xr >= 1e-5 ? 'flare — sunlit HF fading' : 'no flare fading'} />
          <Stat label="Protons ≥10 MeV" value={si.data?.proton10 != null ? (si.data.proton10 < 10 ? si.data.proton10.toFixed(2) : si.data.proton10.toFixed(0)) : '—'} unit="pfu" tone={(si.data?.proton10 ?? 0) >= 10 ? 'warn' : undefined} sub={(si.data?.proton10 ?? 0) >= 10 ? 'polar paths absorbed' : 'below storm level (10)'} />
          <Stat label="NOAA scales" value={sc ? `R${sc.R ?? '–'} S${sc.S ?? '–'} G${sc.G ?? '–'}` : '—'} size="sm" sub="radio blackout · radiation · geomagnetic" />
        </div>
        <div className="src">MEASURED — the six values above are published by NOAA SWPC (10.7 cm flux from Penticton, GOES X-ray and proton sensors, planetary Kp). Sun elevation at {loc.name}: {elev.toFixed(0)}° (computed).</div>
        {foF2 !== null && (
          <div className="cm-est">
            <span className="tag warn">estimated from solar indices</span>
            <span>Critical frequency overhead ≈ <b>{foF2.toFixed(1)} MHz</b></span>
            <span>Highest usable for a {PATH_KM.toLocaleString()} km hop ≈ <b>{mufForPath(foF2, PATH_KM).toFixed(0)} MHz</b></span>
            {xr !== null && drapHafMHz(xr) >= 5 && <span>Flare absorption up to ≈ <b>{drapHafMHz(xr).toFixed(0)} MHz</b> under the sun</span>}
          </div>
        )}
        <Src of={[si, sw]} />
      </div>
    </Panel>
  );
}

function Bands() {
  const sw = useSource(spaceWx);
  const si = useSource(solarIndices);
  const { loc } = useLocation();
  const now = useNow(5 * 60000);
  const bp = useBp();
  const f107 = si.data?.f107 ?? sw.data?.f107 ?? null;
  const hours = useMemo(() => {
    const h0 = Math.floor(now / 3600000) * 3600000;
    return Array.from({ length: 24 }, (_, i) => h0 + i * 3600000);
  }, [now]);
  if (f107 === null) {
    return (
      <Panel title="HF band outlook" code="COM-P2" className="m6 l7" of={[si, sw]}>
        <Gate of={si}>{() => <div className="note">The solar flux value is unavailable, so no estimate is shown.</div>}</Gate>
      </Panel>
    );
  }
  const elevNow = sunPosition(now, loc.lat, loc.lon).altitude;
  const xr = sw.data?.xrayNow ?? null, kp = sw.data?.kpNow ?? null;
  return (
    <Panel title="HF band outlook" code="COM-P2" className="m6 l7" of={[si, sw]} flush>
      <div className="pad row wrap" style={{ gap: 8 }}>
        <span className="tag warn">estimated from solar indices</span>
        <span className="src">Not a measurement or an official forecast — a rule-of-thumb read for {loc.name}.</span>
      </div>
      {bp === 'n' ? (
        <div className="cm-bandlist">
          <div className="src">Each strip is the next 24 hours for long-distance contacts, starting {clock(hours[0])}.</div>
          {HF.map((b) => {
            const e = estimateBand(b.f, elevNow, f107, xr, kp);
            return (
              <div key={b.band}>
                <div className="row between"><span><b>{b.band}</b> <span className="faint mono">{b.f} MHz</span></span><b className={COND[e.long].cls}>{COND[e.long].label}</b></div>
                <div className="row between faint" style={{ fontSize: 'var(--fs-xs)' }}><span>{e.why}</span><span>regional: <span className={COND[e.local].cls}>{COND[e.local].label.toLowerCase()}</span></span></div>
                <div className="cm-strip" role="img" aria-label={`${b.band} hourly estimate`}>
                  {hours.map((t) => <i key={t} style={{ background: COND[estimateBand(b.f, sunPosition(t, loc.lat, loc.lon).altitude, f107, null, null).long].color }} />)}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
      <div className="scroll-x">
        <table className="tbl cm-bands">
          <thead>
            <tr><th>Band</th><th>Long distance now</th><th>Regional now</th><th>Next 24 h, long distance <span className="faint">({clock(hours[0])} → )</span></th></tr>
          </thead>
          <tbody>
            {HF.map((b) => {
              const e = estimateBand(b.f, elevNow, f107, xr, kp);
              return (
                <tr key={b.band}>
                  <td><b>{b.band}</b> <span className="faint">{b.f} MHz</span></td>
                  <td><span className={COND[e.long].cls}>{COND[e.long].label}</span><div className="faint cm-why">{e.why}</div></td>
                  <td className={COND[e.local].cls}>{COND[e.local].label}</td>
                  <td>
                    <div className="cm-strip" role="img" aria-label={`${b.band} hourly estimate`}>
                      {hours.map((t) => {
                        const c = estimateBand(b.f, sunPosition(t, loc.lat, loc.lon).altitude, f107, null, null).long;
                        return <i key={t} style={{ background: COND[c].color }} title={`${clock(t)} — ${COND[c].label}`} />;
                      })}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
      <div className="pad col" style={{ gap: 6 }}>
        <div className="cm-sp-key">{(Object.keys(COND) as Cond[]).map((c) => <span key={c}><i style={{ background: COND[c].color }} />{COND[c].label}</span>)}</div>
        <div className="src">
          HOW THIS IS WORKED OUT · (1) Overhead critical frequency foF2 is estimated from today’s 10.7 cm flux and the sun’s height at your location. (2) “Long distance” assumes one {PATH_KM.toLocaleString()} km hop: open below 85 % of foF2 × the secant factor, marginal up to 100 %, closed above. (3) “Regional” (straight-up NVIS, to ~400 km) needs the band below foF2. (4) Bands under 4.5 MHz are marked absorbed in daylight. (5) Now-columns also apply NOAA’s flare-absorption relation to the live X-ray flux and downgrade when Kp ≥ 5. The 24 h strip uses rules 1–4 only with today’s flux.
        </div>
        <div className="src">Real conditions depend on season, the far end of the path, sporadic-E and storms. Listen on the band — or to WWV on 5/10/15/20 MHz — before trusting this.</div>
      </div>
    </Panel>
  );
}

function GreyLine() {
  const { loc } = useLocation();
  const now = useNow(60000);
  const [box, size] = useSize<HTMLDivElement>();
  const cv = useRef<HTMLCanvasElement>(null);
  const theme = useSettings().theme;
  const sub = subsolarPoint(now);
  useEffect(() => {
    const c = cv.current;
    const W = Math.round(size.w);
    if (!c || W < 100) return;
    const H = Math.round(W / 2), dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = W * dpr; c.height = H * dpr; c.style.height = `${H}px`;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const p = palette();
    const X = (lon: number) => ((lon + 180) / 360) * W, Y = (lat: number) => ((90 - lat) / 180) * H;
    g.fillStyle = p.bg2; g.fillRect(0, 0, W, H);
    g.fillStyle = p.tx3; g.beginPath();
    for (const r of landRings) { r.forEach(([lo, la], i) => (i ? g.lineTo(X(lo), Y(la)) : g.moveTo(X(lo), Y(la)))); g.closePath(); }
    g.fill();
    // Shade by sun altitude on a 2° grid.
    const d = (sub.lat * Math.PI) / 180, step = 1, cw = (step / 360) * W + 0.6, ch = (step / 180) * H + 0.6;
    for (let la = -90; la < 90; la += step) {
      const ph = ((la + step / 2) * Math.PI) / 180;
      for (let lo = -180; lo < 180; lo += step) {
        const hA = ((lo + step / 2 - sub.lon) * Math.PI) / 180;
        const alt = (Math.asin(Math.sin(ph) * Math.sin(d) + Math.cos(ph) * Math.cos(d) * Math.cos(hA)) * 180) / Math.PI;
        if (alt > 6) continue;
        if (alt > -6) { g.globalAlpha = 0.42; g.fillStyle = p.warn; }
        else { g.globalAlpha = alt > -12 ? 0.5 : 0.78; g.fillStyle = p.bg0; }
        g.fillRect(X(lo), Y(la + step), cw, ch);
      }
    }
    g.globalAlpha = 1;
    g.strokeStyle = p.line2; g.lineWidth = 0.5; g.beginPath();
    for (let lo = -120; lo <= 120; lo += 60) { g.moveTo(X(lo), 0); g.lineTo(X(lo), H); }
    for (const la of [-60, -30, 0, 30, 60]) { g.moveTo(0, Y(la)); g.lineTo(W, Y(la)); }
    g.stroke();
    g.fillStyle = p.warn; g.beginPath(); g.arc(X(sub.lon), Y(sub.lat), 5, 0, 7); g.fill();
    g.strokeStyle = p.ac; g.lineWidth = 1.5; g.beginPath(); g.arc(X(loc.lon), Y(loc.lat), 5, 0, 7); g.stroke();
    g.beginPath(); g.moveTo(X(loc.lon) - 9, Y(loc.lat)); g.lineTo(X(loc.lon) + 9, Y(loc.lat)); g.moveTo(X(loc.lon), Y(loc.lat) - 9); g.lineTo(X(loc.lon), Y(loc.lat) + 9); g.stroke();
  }, [size.w, now, loc.lat, loc.lon, sub.lat, sub.lon, theme]);
  const elev = sunPosition(now, loc.lat, loc.lon).altitude;
  const inGrey = Math.abs(elev) <= 6;
  return (
    <Panel title="Grey line" code="COM-P3" className="m6 l5" flush>
      <div ref={box}><canvas ref={cv} style={{ display: 'block', width: '100%' }} role="img" aria-label="World map showing day, night and the twilight grey line" /></div>
      <div className="pad col" style={{ gap: 6 }}>
        <div className="row wrap between">
          <div><span className="lbl">You are </span><b className={inGrey ? 'warn' : ''}>{inGrey ? 'on the grey line now' : elev > 0 ? 'in daylight' : 'in darkness'}</b> <span className="faint mono">sun {elev.toFixed(0)}°</span></div>
          <span className="faint mono">{utcStamp(now)}</span>
        </div>
        <Legend items={[{ name: 'Grey line (sun within 6° of the horizon)', color: 'warn' }, { name: 'Sun overhead', color: 'warn' }, { name: 'You', color: 'ac' }]} />
        <div className="src">COMPUTED ON-DEVICE from the sun’s position — works offline. Along the amber band the absorbing D layer has faded while the F layer is still charged, so low-band (160–40 m) signals often travel unusually far between places that are both on the line. A tendency, not a guarantee.</div>
      </div>
    </Panel>
  );
}

function Drap() {
  const [which, setWhich] = useState<'global' | 'f05'>('global');
  const [state, setState] = useState<'load' | 'ok' | 'err'>('load');
  // Bust the browser cache at most every 5 minutes.
  const stampKey = Math.floor(useNow(60000) / 300000);
  return (
    <Panel title="D-region absorption" code="COM-P4" className="m6 l6" flush actions={<Seg value={which} onChange={(v) => { setWhich(v); setState('load'); }} options={[{ v: 'global', l: 'Affected freq' }, { v: 'f05', l: 'At 5 MHz' }]} label="Map" />}>
      <div className="cm-drap">
        {state !== 'err' ? (
          <img key={which} src={`${DRAP_IMAGES[which]}?t=${stampKey}`} alt="NOAA D-RAP global absorption map" loading="lazy" onLoad={() => setState('ok')} onError={() => setState('err')} />
        ) : (
          <div className="pad note">The NOAA map image could not be loaded (offline, or the product is unavailable). Nothing is shown in its place.</div>
        )}
      </div>
      <div className="pad col" style={{ gap: 6 }}>
        <div className="src">NOAA SWPC D-RAP model image, shown unmodified — the validity time is printed on the map. It maps where solar X-rays and protons are absorbing HF signals: colour means signal loss; an all-dark map means no unusual absorption. {state === 'load' ? 'Loading…' : ''}</div>
        <div className="src">SOURCE <a href="https://www.swpc.noaa.gov/products/d-region-absorption-predictions-d-rap" target="_blank" rel="noreferrer">NOAA Space Weather Prediction Center — D-RAP</a></div>
      </div>
    </Panel>
  );
}

function Outlook() {
  const o = useSource(outlook27);
  const si = useSource(solarIndices);
  const now = Date.now();
  return (
    <Panel title="Solar flux — last 30 days and 27-day outlook" code="COM-P5" className="m6 l6" of={[o, si]}>
      <Gate of={o}>
        {(d) => {
          const past = (si.data?.days ?? []).filter((x) => x.f107 !== null).map((x) => ({ x: Date.parse(x.date + 'T12:00:00Z'), y: x.f107 }));
          return (
            <div className="col">
              <LineChart
                height={150}
                series={[
                  { name: 'Observed F10.7', color: 'ac', points: past },
                  { name: 'NOAA outlook', color: 'warn', dashed: true, points: d.days.map((x) => ({ x: x.t + 12 * 3600000, y: x.f107 })) },
                ]}
                mark={now}
                xFormat={(x) => dateShort(x)}
                yFormat={(y) => y.toFixed(0)}
                ariaLabel="10.7 centimetre solar flux, observed and forecast"
              />
              <Legend items={[{ name: 'Observed (daily)', color: 'ac' }, { name: 'NOAA 27-day outlook', color: 'warn' }]} />
              <div className="lbl">Largest expected Kp each day</div>
              <LineChart
                height={90}
                series={[{ name: 'Kp', color: 'ok', bars: true, barColor: (y) => (y >= 5 ? 'crit' : y >= 4 ? 'warn' : 'ok'), points: d.days.map((x) => ({ x: x.t + 12 * 3600000, y: x.kp })) }]}
                yDomain={[0, 9]}
                refs={[{ y: 5, label: 'storm', color: 'crit' }]}
                xFormat={(x) => dateShort(x)}
                yFormat={(y) => y.toFixed(0)}
                ariaLabel="Forecast largest daily Kp index"
              />
              <div className="src">Higher flux lifts the upper HF bands (15–10 m); days with Kp 5 or more are usually poor on HF, especially over polar routes. NOAA forecaster outlook{d.issued ? `, issued ${utcStamp(d.issued)}` : ''}; revised weekly and less certain further out.</div>
              <Src of={[o, si]} />
            </div>
          );
        }}
      </Gate>
    </Panel>
  );
}

export function PropagationTab() {
  return (
    <div className="deck">
      <Now />
      <Bands />
      <GreyLine />
      <Drap />
      <Outlook />
    </div>
  );
}
