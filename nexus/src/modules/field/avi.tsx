import { useState } from 'react';
import * as E from '../../core/engineering';
import { bearingDeg, compassPoint, distanceKm } from '../../core/geo';
import { useLocation } from '../../core/location';
import { useStore } from '../../core/store';
import { waypoints } from '../../core/userdata';
import { Field, NumInput, Panel, Seg } from '../../ui';
import { Num, pos, useInputs } from './calc';
import { Formula, PointPicker, Result, SavedCalcs, hm, n, resolvePoint, type PointState } from './shared';

const NM = 1.852;
/** Shown on every aviation tool. */
function NotForFlight() {
  return <div className="wk-simtag warn">PLANNING AID ONLY — not for flight planning or operational use. Use the aircraft’s approved performance data and an official weather briefing.</div>;
}
const fin = (v: number | null): v is number => v !== null && Number.isFinite(v);
const hdg = (d: number) => String(Math.round(((d % 360) + 360) % 360) || 360).padStart(3, '0');

// ── Altitude & airspeed ──────────────────────────────────────

export function Atmos() {
  const [i, set, load] = useInputs({ elev: 5000 as number | null, alt: 30.12 as number | null, altUnit: 'inHg' as string, oat: 28 as number | null, dew: null as number | null, cas: 110 as number | null });
  const qnh = pos(i.alt) ? (i.altUnit === 'inHg' ? E.inHgToHpa(i.alt) : i.alt) : null;
  const ok = fin(i.elev) && qnh !== null && qnh > 850 && qnh < 1090 && fin(i.oat);
  const pa = ok ? E.pressureAltitudeFt(i.elev!, qnh!) : null;
  const da = pa !== null ? E.densityAltitudeFt(pa, i.oat!, fin(i.dew) ? Math.min(i.dew, i.oat!) : undefined) : null;
  const tas = pa !== null && pos(i.cas) ? E.trueAirspeedKt(i.cas, pa, i.oat!) : null;
  return (
    <Panel title="Density altitude & true airspeed" code="AVN-ATM">
      <div className="col fld-gap">
        <NotForFlight />
        <div className="fields">
          <Num label="Field elevation / altitude (ft)" value={i.elev} onChange={(v) => set('elev', v)} />
          <Field label="Altimeter setting">
            <div className="fld-unit">
              <NumInput value={i.alt} onChange={(v) => set('alt', v)} step={0.01} />
              <Seg value={i.altUnit as 'inHg' | 'hPa'} options={['inHg', 'hPa']} onChange={(v) => (set('altUnit', v), set('alt', v === 'hPa' ? 1013 : 29.92))} label="Altimeter unit" />
            </div>
          </Field>
          <Num label="Outside air temperature (°C)" value={i.oat} onChange={(v) => set('oat', v)} />
          <Num label="Dew point (°C)" value={i.dew} onChange={(v) => set('dew', v)} placeholder="optional" hint="Adds the effect of humidity" />
          <Num label="Calibrated airspeed (kt)" value={i.cas} onChange={(v) => set('cas', v)} min={0} />
        </div>
        {pa !== null && da ? (
          <>
            <Result rows={[
              { label: 'Density altitude', value: n(da.da, 0), unit: 'ft', tone: da.da - i.elev! > 3000 ? 'warn' : 'ac', sub: `${da.da >= i.elev! ? '+' : '−'}${n(Math.abs(da.da - i.elev!), 0)} ft vs field · rule of thumb ${n(da.rule, 0)} ft` },
              { label: 'Pressure altitude', value: n(pa, 0), unit: 'ft', sub: `ISA ${n(E.isaTempC(pa), 1)} °C · deviation ${da.isaDev >= 0 ? '+' : ''}${n(da.isaDev, 1)} °C` },
              { label: 'Air density', value: n(da.rho, 3), unit: 'kg/m³', sub: `${n(da.sigma * 100, 0)}% of sea-level standard` },
            ]} />
            {tas && <Result rows={[
              { label: 'True airspeed', value: n(tas.tas, 0), unit: 'kt', tone: 'ac', sub: `${n(((tas.tas - i.cas!) / i.cas!) * 100, 1)}% above calibrated` },
              { label: 'Mach', value: n(tas.mach, 3) },
            ]} />}
            {da.da - i.elev! > 3000 && <div className="note warn">Density altitude is more than 3,000 ft above the field. Expect a markedly longer take-off roll and weaker climb — consult the aircraft’s performance charts.</div>}
          </>
        ) : <div className="note">{qnh !== null && (qnh <= 850 || qnh >= 1090) ? 'Altimeter setting is outside the plausible range (25.1–32.2 inHg / 850–1090 hPa).' : 'Enter elevation, altimeter setting and temperature.'}</div>}
        <SavedCalcs tool="atmos" inputs={i} result={da ? `DA ${n(da.da, 0)} ft${tas ? ` · TAS ${n(tas.tas, 0)} kt` : ''}` : ''} onLoad={load} valid={!!da} />
        <Formula>
          <p>Pressure altitude = elevation + 145,366 × (1 − (QNH / 1013.25)^0.190284). Density altitude is the height in the International Standard Atmosphere with the same air density, ρ from the ideal-gas law (moist air when a dew point is given, Tetens vapour pressure).</p>
          <p>Rule of thumb shown for comparison: PA + 118.8 ft per °C above ISA. True airspeed uses the compressible pitot relation from calibrated airspeed; instrument and position error are not included (IAS ≈ CAS is assumed).</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── Crosswind ────────────────────────────────────────────────

export function Crosswind() {
  const [i, set, load] = useInputs({ rwy: 13 as number | null, dir: 170 as number | null, spd: 14 as number | null, gust: null as number | null, limit: 15 as number | null });
  const ok = fin(i.rwy) && i.rwy >= 1 && i.rwy <= 36 && fin(i.dir) && i.dir >= 0 && i.dir <= 360 && fin(i.spd) && i.spd >= 0;
  const rwyDeg = ok ? Math.round(i.rwy!) * 10 : 0;
  const w = ok ? E.windComponents(rwyDeg, i.dir!, i.spd!) : null;
  const g = ok && pos(i.gust) ? E.windComponents(rwyDeg, i.dir!, i.gust) : null;
  const recip = ok ? ((Math.round(i.rwy!) + 17) % 36) + 1 : 0;
  const better = w && w.headwind < 0;
  const rad = (d: number) => (d * Math.PI) / 180;
  // Diagram: north up. Wind arrow points the way the wind blows (from → towards centre).
  const wx = Math.sin(rad(i.dir ?? 0)), wy = -Math.cos(rad(i.dir ?? 0));
  return (
    <Panel title="Crosswind component" code="AVN-XWD">
      <div className="col fld-gap">
        <NotForFlight />
        <div className="fields">
          <Num label="Runway number (1–36)" value={i.rwy} onChange={(v) => set('rwy', v)} min={1} max={36} step={1} />
          <Num label="Wind from (° magnetic)" value={i.dir} onChange={(v) => set('dir', v)} min={0} max={360} step={10} />
          <Num label="Wind speed (kt)" value={i.spd} onChange={(v) => set('spd', v)} min={0} />
          <Num label="Gust (kt)" value={i.gust} onChange={(v) => set('gust', v)} min={0} placeholder="optional" />
          <Num label="Your crosswind limit (kt)" value={i.limit} onChange={(v) => set('limit', v)} min={0} hint="Aircraft demonstrated value or personal limit" />
        </div>
        {w ? (
          <div className="wk-xw">
            <svg viewBox="-100 -100 200 200" className="wk-xwsvg" role="img" aria-label={`Runway ${hdg(rwyDeg).slice(0, 2)}, wind from ${hdg(i.dir!)} at ${i.spd} knots`}>
              <circle r="92" fill="none" stroke="var(--line2)" />
              {[0, 90, 180, 270].map((a) => <text key={a} x={Math.sin(rad(a)) * 82} y={-Math.cos(rad(a)) * 82 + 3} textAnchor="middle" className="c">{['N', 'E', 'S', 'W'][a / 90]}</text>)}
              <g transform={`rotate(${rwyDeg})`}>
                <rect x="-11" y="-62" width="22" height="124" fill="var(--bg3)" stroke="var(--tx2)" />
                <line x1="0" y1="-50" x2="0" y2="50" stroke="var(--tx1)" strokeDasharray="7 7" />
                <text x="0" y="56" textAnchor="middle" className="r">{String(Math.round(i.rwy!)).padStart(2, '0')}</text>
                <text x="0" y="-48" textAnchor="middle" className="r" transform="rotate(180 0 -52)">{String(recip).padStart(2, '0')}</text>
                <path d="M0 78 L-5 90 L5 90 Z" fill="var(--ac)" />
              </g>
              <g>
                <line x1={wx * 88} y1={wy * 88} x2={wx * 26} y2={wy * 26} stroke="var(--warn)" strokeWidth="2.5" />
                <path d={`M${wx * 20} ${wy * 20} L${wx * 34 - wy * 6} ${wy * 34 + wx * 6} L${wx * 34 + wy * 6} ${wy * 34 - wx * 6} Z`} fill="var(--warn)" />
              </g>
            </svg>
            <div className="col fld-gap-s" style={{ minWidth: 0 }}>
              <Result rows={[
                { label: 'Crosswind', value: n(Math.abs(w.crosswind), 0), unit: 'kt', tone: pos(i.limit) && Math.abs(g?.crosswind ?? w.crosswind) > i.limit ? 'crit' : 'ac', sub: `${Math.abs(w.crosswind) < 0.5 ? 'none' : w.crosswind > 0 ? 'from the right' : 'from the left'}${g ? ` · gusting ${n(Math.abs(g.crosswind), 0)}` : ''}` },
                { label: w.headwind >= 0 ? 'Headwind' : 'Tailwind', value: n(Math.abs(w.headwind), 0), unit: 'kt', tone: w.headwind < 0 ? 'warn' : '', sub: g ? `gusting ${n(Math.abs(g.headwind), 0)}` : `${n(Math.abs(w.angle), 0)}° off the runway` },
              ]} />
              {better && <div className="note warn">This is a tailwind. Runway {String(recip).padStart(2, '0')} has the same crosswind with a {n(-w.headwind, 0)} kt headwind.</div>}
              {pos(i.limit) && Math.abs(g?.crosswind ?? w.crosswind) > i.limit && <div className="note warn"><b className="crit">Above your limit</b> of {i.limit} kt{g && Math.abs(w.crosswind) <= i.limit ? ' in the gusts' : ''}.</div>}
            </div>
          </div>
        ) : <div className="note">Enter the runway number, wind direction and speed.</div>}
        <SavedCalcs tool="crosswind" inputs={i} result={w ? `RWY ${String(Math.round(i.rwy!)).padStart(2, '0')}: ${n(Math.abs(w.crosswind), 0)} kt cross, ${n(w.headwind, 0)} kt head` : ''} onLoad={load} valid={!!w} />
        <Formula><p>Crosswind = wind speed × sin(angle); headwind = wind speed × cos(angle), where angle is the wind direction minus the runway heading (runway number × 10°). Runway numbers and tower/ATIS winds are both magnetic; METAR winds are true — apply variation before comparing. The diagram shows north up, the aircraft landing in the direction of the blue marker.</p></Formula>
      </div>
    </Panel>
  );
}

// ── Fuel, endurance, descent ─────────────────────────────────

export function FlightFuel() {
  const [i, set, load] = useInputs({ fuel: 40 as number | null, burn: 8.5 as number | null, reserve: 45 as number | null, gs: 115 as number | null, dist: 250 as number | null, lose: 6000 as number | null, mode: 'angle' as string, angle: 3 as number | null, fpm: 500 as number | null, dgs: 120 as number | null });
  const en = pos(i.fuel) && pos(i.burn) && fin(i.reserve) && pos(i.gs) ? E.endurance(i.fuel, i.burn, Math.max(0, i.reserve), i.gs) : null;
  const trip = en && pos(i.dist) ? { h: i.dist / i.gs!, fuel: (i.dist / i.gs!) * i.burn! } : null;
  const tod = pos(i.lose) && pos(i.dgs) && (i.mode === 'angle' ? pos(i.angle) && i.angle < 30 : pos(i.fpm)) ? E.topOfDescent(i.lose, i.dgs, i.mode === 'angle' ? { angleDeg: i.angle! } : { fpm: i.fpm! }) : null;
  return (
    <div className="stack">
      <Panel title="Fuel & endurance" code="AVN-FUL">
        <div className="col fld-gap">
          <NotForFlight />
          <div className="fields">
            <Num label="Usable fuel (gal or L)" value={i.fuel} onChange={(v) => set('fuel', v)} min={0} />
            <Num label="Burn per hour (same unit)" value={i.burn} onChange={(v) => set('burn', v)} min={0} step={0.1} />
            <Num label="Reserve (min)" value={i.reserve} onChange={(v) => set('reserve', v)} min={0} hint="e.g. 30 day VFR, 45 night / IFR (US)" />
            <Num label="Groundspeed (kt)" value={i.gs} onChange={(v) => set('gs', v)} min={0} />
            <Num label="Trip distance (NM)" value={i.dist} onChange={(v) => set('dist', v)} min={0} placeholder="optional" />
          </div>
          {en ? (
            <>
              <Result rows={[
                { label: 'Endurance to reserve', value: hm(en.availH), tone: 'ac', sub: `${hm(en.totalH)} to dry tanks` },
                { label: 'Range to reserve', value: n(en.rangeNm, 0), unit: 'NM', sub: `${n(en.rangeNm * NM, 0)} km · no-wind groundspeed as entered` },
                { label: 'Reserve fuel', value: n(en.reserveFuel, 1), sub: `${i.reserve} min at cruise burn` },
              ]} />
              {trip && <Result rows={[
                { label: 'Trip time', value: hm(trip.h) },
                { label: 'Trip fuel', value: n(trip.fuel, 1), sub: `${n(i.fuel! - trip.fuel, 1)} left on landing` },
                { label: 'Margin over reserve', value: n(i.fuel! - trip.fuel - en.reserveFuel, 1), tone: i.fuel! - trip.fuel - en.reserveFuel < 0 ? 'crit' : 'ok', sub: i.fuel! - trip.fuel - en.reserveFuel < 0 ? 'not enough fuel' : `${hm((i.fuel! - trip.fuel - en.reserveFuel) / i.burn!)} extra` },
              ]} />}
            </>
          ) : <div className="note">Enter usable fuel, burn rate and groundspeed.</div>}
          <SavedCalcs tool="flightfuel" inputs={i} result={en ? `${hm(en.availH)} · ${n(en.rangeNm, 0)} NM` : ''} onLoad={load} valid={!!en} />
          <Formula><p>Endurance = usable fuel ÷ burn rate. Range = (endurance − reserve) × groundspeed. A single cruise burn rate is used — taxi, climb and descent are not modelled separately, so add an allowance for them.</p></Formula>
        </div>
      </Panel>
      <Panel title="Top of descent" code="AVN-TOD">
        <div className="col fld-gap">
          <div className="fields">
            <Num label="Altitude to lose (ft)" value={i.lose} onChange={(v) => set('lose', v)} min={0} />
            <Num label="Groundspeed in descent (kt)" value={i.dgs} onChange={(v) => set('dgs', v)} min={0} />
          </div>
          <Seg value={i.mode as 'angle' | 'fpm'} onChange={(v) => set('mode', v)} label="Descent defined by" options={[{ v: 'angle', l: 'Angle' }, { v: 'fpm', l: 'Rate' }]} />
          <div className="fields">
            {i.mode === 'angle' ? <Num label="Descent angle (°)" value={i.angle} onChange={(v) => set('angle', v)} min={0.5} max={10} step={0.5} /> : <Num label="Descent rate (ft/min)" value={i.fpm} onChange={(v) => set('fpm', v)} min={0} step={50} />}
          </div>
          {tod ? <Result rows={[
            { label: 'Start descent', value: n(tod.nm, 1), unit: 'NM out', tone: 'ac', sub: `${n(tod.minutes, 1)} min before the fix` },
            { label: 'Rate', value: n(tod.fpm, 0), unit: 'ft/min', sub: `${n(tod.angle, 1)}° path` },
            { label: '3-to-1 check', value: n((i.lose! / 1000) * 3, 1), unit: 'NM', sub: 'altitude in thousands × 3' },
          ]} /> : <div className="note">Enter altitude to lose and groundspeed.</div>}
          <Formula><p>Distance = altitude ÷ tan(angle), with 6,076 ft per nautical mile. Rate = groundspeed × 101.27 × tan(angle) — for 3° that is about groundspeed × 5. Wind changes groundspeed and therefore the rate needed.</p></Formula>
        </div>
      </Panel>
    </div>
  );
}

// ── Great circle + wind triangle ─────────────────────────────

export function WindTri() {
  const { loc } = useLocation();
  const wps = useStore(waypoints);
  const [from, setFrom] = useState<PointState>({ src: 'here', wp: '', text: '' });
  const [to, setTo] = useState<PointState>({ src: 'typed', wp: '', text: '29.9934, -90.2580' });
  const [i, set, load] = useInputs({ tas: 115 as number | null, wdir: 240 as number | null, wspd: 18 as number | null, burn: 8.5 as number | null, variation: 0 as number | null });
  const a = resolvePoint(from, loc, wps).point, b = resolvePoint(to, loc, wps).point;
  const leg = a && b ? { km: distanceKm(a.lat, a.lon, b.lat, b.lon), course: bearingDeg(a.lat, a.lon, b.lat, b.lon) } : null;
  const tri = leg && pos(i.tas) && fin(i.wdir) && fin(i.wspd) && i.wspd >= 0 ? E.windTriangle(leg.course, i.tas, i.wdir, i.wspd) : undefined;
  const nm = leg ? leg.km / NM : 0;
  const hours = tri ? nm / tri.groundspeed : null;
  return (
    <Panel title="Route leg & wind triangle" code="AVN-NAV">
      <div className="col fld-gap">
        <NotForFlight />
        <PointPicker label="From" value={from} onChange={setFrom} />
        <PointPicker label="To" value={to} onChange={setTo} />
        <div className="fields">
          <Num label="True airspeed (kt)" value={i.tas} onChange={(v) => set('tas', v)} min={0} />
          <Num label="Wind from (° true)" value={i.wdir} onChange={(v) => set('wdir', v)} min={0} max={360} />
          <Num label="Wind speed (kt)" value={i.wspd} onChange={(v) => set('wspd', v)} min={0} />
          <Num label="Magnetic variation (° east +)" value={i.variation} onChange={(v) => set('variation', v)} hint="West is negative. From a current chart." />
          <Num label="Fuel burn per hour" value={i.burn} onChange={(v) => set('burn', v)} min={0} placeholder="optional" />
        </div>
        {leg && leg.km > 0.05 ? (
          <>
            <Result rows={[
              { label: 'Distance', value: n(nm, 1), unit: 'NM', sub: `${n(leg.km, 1)} km · ${n(leg.km / 1.609344, 1)} mi` },
              { label: 'True course', value: `${hdg(leg.course)}°`, sub: `${compassPoint(leg.course)} · initial great-circle bearing` },
            ]} />
            {tri ? <Result rows={[
              { label: 'Heading to fly', value: `${hdg(tri.heading)}° T`, tone: 'ac', sub: `${hdg(tri.heading - (i.variation ?? 0))}° M · correction ${tri.wca >= 0 ? 'right' : 'left'} ${n(Math.abs(tri.wca), 0)}°` },
              { label: 'Groundspeed', value: n(tri.groundspeed, 0), unit: 'kt', sub: `${tri.groundspeed >= i.tas! ? 'tailwind' : 'headwind'} ${n(Math.abs(tri.groundspeed - i.tas!), 0)} kt` },
              { label: 'Time en route', value: hm(hours), sub: pos(i.burn) && hours !== null ? `${n(hours * i.burn, 1)} fuel at cruise burn` : undefined },
            ]} /> : tri === null ? <div className="note warn">The wind is too strong for this airspeed to hold the course or make headway.</div> : <div className="note">Enter true airspeed and wind for heading and time.</div>}
            {nm > 300 && <div className="src">On long legs the great-circle course changes along the way; the bearing shown is at the departure point.</div>}
          </>
        ) : <div className="note">Choose two different points.</div>}
        <SavedCalcs tool="windtri" inputs={i} result={tri && leg ? `${n(nm, 0)} NM · HDG ${hdg(tri.heading)} · GS ${n(tri.groundspeed, 0)} kt` : ''} onLoad={load} valid={!!tri} />
        <Formula>
          <p>Distance and course: great-circle (haversine) on a spherical Earth. Wind correction angle = asin(wind speed × sin(wind direction − course) ÷ TAS). Groundspeed = TAS·cos(WCA) − wind speed × cos(wind direction − course). Magnetic heading = true heading − easterly variation.</p>
          <p>Winds aloft forecasts are given in degrees true. Climb and descent segments are not modelled.</p>
        </Formula>
      </div>
    </Panel>
  );
}
