import { useMemo } from 'react';
import * as S from '../../core/sim-solar';
import { getActiveLocation } from '../../core/location';
import { Seg } from '../../ui';
import { SimFrame, Slider, Presets, Readout, useStage, usePersist, pal, alpha, label, plot, axes, path, type Plot } from './kit';

interface P {
  lat: number;
  doy: number;
  tilt: number;
  az: number;
  kWp: number;
  derate: number;
  capWh: number;
  loadW: number;
  days: number;
  sky: string;
  view: 'day' | 'year' | 'battery';
  seeded: string;
}
const INIT: P = { lat: 30.6, doy: 172, tilt: 25, az: 180, kWp: 0.4, derate: 0.8, capWh: 1280, loadW: 45, days: 6, sky: 'mixed', view: 'day', seeded: '' };
const SKIES: Record<string, { name: string; f: (d: number) => number }> = {
  clear: { name: 'All clear', f: () => 1 },
  mixed: { name: 'Mixed', f: (d) => [1, 0.75, 0.45, 0.9, 0.3, 0.65, 1, 0.5, 0.8, 0.35][d % 10] },
  storm: { name: '3 dull days', f: (d) => (d >= 1 && d <= 3 ? 0.15 : 1) },
  overcast: { name: 'Overcast', f: () => 0.25 },
};
const DAYS = [
  { id: '80', name: 'Mar equinox' },
  { id: '172', name: 'Jun solstice' },
  { id: '266', name: 'Sep equinox' },
  { id: '355', name: 'Dec solstice' },
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateOf = (doy: number) => {
  const d = new Date(S.dayToMs(doy));
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compass = (az: number) => COMPASS[Math.round(az / 45) % 8];

function fillUnder(ctx: CanvasRenderingContext2D, p: Plot, xs: ArrayLike<number>, ys: ArrayLike<number>, color: string) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(p.x0, p.y0, p.w, p.h);
  ctx.clip();
  ctx.beginPath();
  ctx.moveTo(p.x(xs[0]), p.y(p.yd[0]));
  for (let i = 0; i < xs.length; i++) ctx.lineTo(p.x(xs[i]), p.y(ys[i]));
  ctx.lineTo(p.x(xs[xs.length - 1]), p.y(p.yd[0]));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

export default function Solar() {
  const [p, set, reset] = usePersist<P>('solar', INIT);
  const panel = useMemo(() => ({ tilt: p.tilt, azimuth: p.az }), [p.tilt, p.az]);
  const day = useMemo(() => S.dayCurve(p.lat, p.doy, panel, 10), [p.lat, p.doy, panel]);
  const year = useMemo(() => S.yearCurve(p.lat, panel, p.kWp, p.derate, 5), [p.lat, panel, p.kWp, p.derate]);
  const solstices = useMemo(() => [172, 355, 80].map((d) => S.dayCurve(p.lat, d, { tilt: 0, azimuth: 180 }, 20)), [p.lat]);
  const sky = useMemo(() => Array.from({ length: p.days }, (_, d) => (SKIES[p.sky] ?? SKIES.mixed).f(d)), [p.days, p.sky]);
  const bat = useMemo(() => S.batteryRun({ lat: p.lat, doy: p.doy, panel, kWp: p.kWp, derate: p.derate, capacityWh: p.capWh, loadW: p.loadW, startSoc: 0.8, sky }), [p.lat, p.doy, panel, p.kWp, p.derate, p.capWh, p.loadW, sky]);
  const best = useMemo(() => S.bestTilt(p.lat), [p.lat]);
  const dayKwh = day.insolation * p.kWp * p.derate;
  const peakW = Math.max(...day.poa) * p.kWp * p.derate;
  const loadKwh = (p.loadW * 24) / 1000;
  const worst = Math.min(...year.kwh), bestDay = Math.max(...year.kwh);

  const stage = useStage((ctx, w, h) => {
    const c = pal();
    ctx.fillStyle = c.bg0;
    ctx.fillRect(0, 0, w, h);
    const padL = 40, padR = 12, pw = w - padL - padR;
    if (p.view === 'day') {
      // ---------- sun path: altitude against compass bearing ----------
      const top = 24, ph = Math.max(70, (h - 24 - 30) * 0.46 - 14);
      const south = p.lat >= 0;
      // Centre the chart on the side of the sky the sun crosses.
      const xd: [number, number] = south ? [0, 360] : [-180, 180];
      const wrap = (a: number) => (south ? a : a > 180 ? a - 360 : a);
      const q = plot(padL, top, pw, ph, xd, [0, 90]);
      axes(ctx, q, { yl: 'sun height °', xt: 8, yt: 3, xf: (v) => COMPASS[(((Math.round(v / 45) % 8) + 8) % 8)] });
      const drawPath = (d: S.DayCurve, color: string, width: number, dash?: number[]) => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(q.x0, q.y0, q.w, q.h);
        ctx.clip();
        ctx.beginPath();
        let pen = false, prev = 0;
        d.alt.forEach((a, i) => {
          const x = wrap(d.az[i]);
          if (a <= 0 || (pen && Math.abs(x - prev) > 180)) { pen = false; prev = x; if (a <= 0) return; }
          if (pen) ctx.lineTo(q.x(x), q.y(a)); else ctx.moveTo(q.x(x), q.y(a));
          pen = true; prev = x;
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash ?? []);
        ctx.stroke();
        ctx.restore();
      };
      solstices.forEach((d) => drawPath(d, alpha(c.tx2, 0.55), 1, [3, 4]));
      drawPath(day, c.warn, 2);
      // Hour marks on today's path
      day.hours.forEach((hr, i) => {
        if (Math.abs(hr - Math.round(hr)) > 1e-6 || day.alt[i] <= 0 || Math.round(hr) % 3) return;
        const x = q.x(wrap(day.az[i])), y = q.y(day.alt[i]);
        ctx.fillStyle = c.warn;
        ctx.beginPath(); ctx.arc(x, y, 2.5, 0, 7); ctx.fill();
        label(ctx, `${Math.round(hr)}h`, x, y - 9, c.tx1, 'center', 9);
      });
      // Where the panel points
      const px = q.x(wrap(p.az)), py = q.y(Math.max(0, 90 - p.tilt));
      if (px >= q.x0 && px <= q.x0 + q.w) {
        ctx.strokeStyle = c.ac; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(px - 6, py); ctx.lineTo(px + 6, py); ctx.moveTo(px, py - 6); ctx.lineTo(px, py + 6); ctx.stroke();
        ctx.beginPath(); ctx.arc(px, py, 9, 0, 7); ctx.stroke();
        label(ctx, 'PANEL FACES', Math.min(q.x0 + q.w - 34, Math.max(q.x0 + 34, px)), Math.min(q.y0 + q.h - 8, py + 18), c.ac, 'center', 9);
      }
      label(ctx, `SUN PATH · ${dateOf(p.doy)} · dashed: solstices and equinox`, padL, 12, c.tx2, 'left', 9);
      // ---------- irradiance through the day ----------
      const t2 = top + ph + 40, h2 = h - t2 - 24;
      if (h2 > 40) {
        const ymax = Math.max(1100, ...day.poa) * 1.05;
        const r = plot(padL, t2, pw, h2, [0, 24], [0, ymax]);
        axes(ctx, r, { xl: 'solar time h', yl: 'W/m²', xt: 8, yt: 3 });
        fillUnder(ctx, r, day.hours, day.poa, alpha(c.warn, 0.16));
        path(ctx, r, day.hours, day.ghi, c.tx2, 1.2, [4, 3]);
        path(ctx, r, day.hours, day.poa, c.warn, 2);
        label(ctx, 'SUNLIGHT ON THE PANEL (solid) vs FLAT GROUND (dashed)', padL, t2 - 10, c.tx2, 'left', 9);
      }
    } else if (p.view === 'year') {
      const top = 26, ph = h - top - 28;
      const ymax = Math.max(bestDay, loadKwh) * 1.15 || 1;
      const q = plot(padL, top, pw, ph, [1, 361], [0, ymax]);
      axes(ctx, q, { yl: 'kWh per clear day', yt: 4, xt: 0 });
      // Month grid
      let d0 = 1;
      [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31].forEach((len, m) => {
        const x = Math.round(q.x(d0)) + 0.5;
        ctx.strokeStyle = c.line; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x, q.y0); ctx.lineTo(x, q.y0 + q.h); ctx.stroke();
        if (pw > 420 || m % 2 === 0) label(ctx, MONTHS[m], q.x(d0 + len / 2), q.y0 + q.h + 9, c.tx2, 'center', 9);
        d0 += len;
      });
      fillUnder(ctx, q, year.doy, year.kwh, alpha(c.warn, 0.16));
      path(ctx, q, year.doy, year.kwh, c.warn, 2);
      // Daily load line
      const ly = Math.round(q.y(loadKwh)) + 0.5;
      ctx.strokeStyle = c.blue; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(q.x0, ly); ctx.lineTo(q.x0 + q.w, ly); ctx.stroke();
      ctx.setLineDash([]);
      label(ctx, `LOAD ${loadKwh.toFixed(2)} kWh/day`, q.x0 + q.w - 4, ly - 8, c.blue, 'right', 9);
      // Selected day
      const sx = Math.round(q.x(p.doy)) + 0.5;
      ctx.strokeStyle = c.ac;
      ctx.beginPath(); ctx.moveTo(sx, q.y0); ctx.lineTo(sx, q.y0 + q.h); ctx.stroke();
      label(ctx, dateOf(p.doy), Math.min(q.x0 + q.w - 22, Math.max(q.x0 + 22, sx)), q.y0 + 20, c.ac, 'center', 9);
      label(ctx, 'ENERGY PER DAY THROUGH THE YEAR · cloudless sky every day', padL, 12, c.tx2, 'left', 9);
    } else {
      const top = 26, ph = Math.max(80, (h - top - 30) * 0.58);
      const tmax = p.days * 24;
      const q = plot(padL, top, pw, ph, [0, tmax], [0, 100]);
      axes(ctx, q, { yl: 'battery %', yt: 4, xt: 0 });
      // Night shading and day labels
      for (let d = 0; d < p.days; d++) {
        const x0 = q.x(d * 24), x1 = q.x(d * 24 + 24);
        ctx.strokeStyle = c.line; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(Math.round(x0) + 0.5, q.y0); ctx.lineTo(Math.round(x0) + 0.5, q.y0 + q.h); ctx.stroke();
        label(ctx, `D${d + 1} · ${Math.round(sky[d] * 100)}%`, (x0 + x1) / 2, q.y0 + q.h + 9, sky[d] < 0.4 ? c.tx1 : c.tx2, 'center', pw / p.days < 52 ? 8 : 9);
      }
      const socPct = bat.soc.map((s) => s * 100);
      const ts = bat.t.map((t) => t + 1);
      fillUnder(ctx, q, [0, ...ts], [80, ...socPct], alpha(c.ok, 0.12));
      path(ctx, q, [0, ...ts], [80, ...socPct], c.ok, 2);
      // Empty-battery hours
      ctx.fillStyle = c.crit;
      bat.soc.forEach((s, i) => { if (s <= 1e-9) ctx.fillRect(q.x(bat.t[i]), q.y0 + q.h - 3, Math.max(1, q.w / tmax), 3); });
      label(ctx, 'BATTERY CHARGE · % under each day is the share of clear-sky sun', padL, 12, c.tx2, 'left', 9);
      // PV vs load
      const t2 = top + ph + 40, h2 = h - t2 - 12;
      if (h2 > 36) {
        const ymax = Math.max(p.loadW * 1.5, ...bat.pv, 10) * 1.1;
        const r = plot(padL, t2, pw, h2, [0, tmax], [0, ymax]);
        axes(ctx, r, { yl: 'W', yt: 2, xt: 0 });
        fillUnder(ctx, r, bat.t.map((t) => t + 0.5), bat.pv, alpha(c.warn, 0.2));
        path(ctx, r, bat.t.map((t) => t + 0.5), bat.pv, c.warn, 1.5);
        const ly = Math.round(r.y(p.loadW)) + 0.5;
        ctx.strokeStyle = c.blue; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(r.x0, ly); ctx.lineTo(r.x0 + r.w, ly); ctx.stroke();
        ctx.setLineDash([]);
        label(ctx, 'PANEL OUTPUT (solid) vs LOAD (dashed)', padL, t2 - 10, c.tx2, 'left', 9);
      }
    }
  }, false);

  const seed = () => {
    const loc = getActiveLocation();
    set({ lat: Math.round(loc.lat * 10) / 10, az: loc.lat >= 0 ? 180 : 0, seeded: `${loc.name} (${loc.source === 'gps' ? 'GPS fix' : 'saved location'})` });
  };
  const autonomy = p.capWh / p.loadW;

  return (
    <SimFrame
      title="Solar energy"
      code="SIM-04"
      stage={<canvas ref={stage.ref} role="img" aria-label={`Solar ${p.view} chart. ${dayKwh.toFixed(2)} kilowatt hours on ${dateOf(p.doy)} under a clear sky.`} />}
      bar={
        <>
          <Seg value={p.view} options={[{ v: 'day', l: 'One day' }, { v: 'year', l: 'Whole year' }, { v: 'battery', l: 'Battery' }]} onChange={(view) => set({ view })} label="Chart" />
          <Presets items={DAYS} value={String(p.doy)} onPick={(id) => set({ doy: +id })} />
        </>
      }
      readout={
        <Readout
          items={[
            { k: 'This day', v: dayKwh.toFixed(2), u: 'kWh', tone: 'ac' },
            { k: 'Peak output', v: peakW >= 1000 ? (peakW / 1000).toFixed(2) : peakW.toFixed(0), u: peakW >= 1000 ? 'kW' : 'W' },
            { k: 'Peak sun hours', v: day.insolation.toFixed(2), u: 'h' },
            { k: 'Daylight', v: day.dayLength.toFixed(1), u: 'h' },
            { k: 'Noon sun height', v: day.noonAlt.toFixed(1), u: '°' },
            { k: 'Year, all clear', v: year.total >= 1000 ? (year.total / 1000).toFixed(2) : year.total.toFixed(0), u: year.total >= 1000 ? 'MWh' : 'kWh' },
            { k: 'Worst / best day', v: `${worst.toFixed(2)} / ${bestDay.toFixed(2)}`, u: 'kWh', span: true },
            { k: 'Load per day', v: loadKwh.toFixed(2), u: 'kWh', tone: dayKwh >= loadKwh ? 'ok' : 'warn' },
            { k: 'Battery alone lasts', v: autonomy.toFixed(1), u: 'h' },
            { k: 'Hours without power', v: bat.shortfallHours, u: `of ${p.days * 24}`, tone: bat.shortfallHours ? 'crit' : 'ok' },
            { k: 'Lowest charge', v: (bat.minSoc * 100).toFixed(0), u: '%', tone: bat.minSoc < 0.2 ? 'warn' : undefined },
          ]}
        />
      }
      controls={
        <>
          <Slider label="Latitude" value={p.lat} min={-70} max={70} step={0.1} unit="°" onChange={(lat) => set({ lat, seeded: '' })} fmt={(v) => `${Math.abs(v).toFixed(1)}° ${v >= 0 ? 'N' : 'S'}`} />
          <div className="lab-run">
            <button className="btn" onClick={seed}>Use my location's latitude</button>
            <button className="btn" onClick={() => set({ tilt: best, az: p.lat >= 0 ? 180 : 0 })}>Best fixed tilt ({best}°)</button>
          </div>
          <Slider label="Day of year" value={p.doy} min={1} max={365} onChange={(doy) => set({ doy })} fmt={dateOf} />
          <div className="lab-two">
            <Slider label="Panel tilt" value={p.tilt} min={0} max={90} unit="°" onChange={(tilt) => set({ tilt })} />
            <Slider label="Panel faces" value={p.az} min={0} max={359} unit="" onChange={(az) => set({ az })} fmt={(v) => `${v}° ${compass(v)}`} />
          </div>
          <div className="lab-two">
            <Slider label="Panel rating" value={p.kWp} min={0.02} max={12} log unit="kW" onChange={(kWp) => set({ kWp })} />
            <Slider label="System efficiency" value={p.derate} min={0.5} max={1} step={0.01} onChange={(derate) => set({ derate })} fmt={(v) => `${Math.round(v * 100)} %`} />
          </div>
          <div className="lab-two">
            <Slider label="Battery" value={p.capWh} min={50} max={30000} log unit="Wh" onChange={(capWh) => set({ capWh: Math.round(capWh) })} />
            <Slider label="Constant load" value={p.loadW} min={1} max={3000} log unit="W" onChange={(loadW) => set({ loadW })} />
          </div>
          <Slider label="Days to simulate" value={p.days} min={2} max={10} onChange={(days) => set({ days })} />
          <div className="lbl">Sky over those days (your assumption, not a forecast)</div>
          <Presets items={Object.entries(SKIES).map(([id, s]) => ({ id, name: s.name }))} value={p.sky} onPick={(sky) => set({ sky, view: 'battery' })} />
          <button className="btn" onClick={reset}>Reset all</button>
        </>
      }
      explain={
        <>
          <p><b>One day</b> shows the sun's track across the sky and how much sunlight lands on your panel compared with flat ground. Tilt the panel toward the sun's track and the solid curve grows.</p>
          <p><b>Whole year</b> shows the energy of a cloudless day for every date. The gap between summer and winter is what a fixed panel has to live with; the dashed line is what your load needs each day.</p>
          <p><b>Battery</b> runs the system hour by hour through several days with the sky you choose. A red strip along the bottom marks hours when the battery was empty.</p>
        </>
      }
      model="Sun position from the NEXUS astronomy core. Clear-sky direct beam: Meinel, DNI = E₀ · 0.7^(AM^0.678), air mass by Kasten–Young, E₀ = 1361 W/m² with orbital correction. Diffuse = 10 % of DNI, isotropic sky; ground albedo 0.2. Output = plane-of-array irradiance × panel rating × system efficiency. No temperature, shading, horizon or inverter clipping. Time is local solar time. Cloud is a flat multiplier per day. Battery: ideal, starts at 80 %, no charge-rate limit."
      inputs={p.seeded ? `latitude ${Math.abs(p.lat).toFixed(1)}° ${p.lat >= 0 ? 'N' : 'S'} copied from ${p.seeded}. Everything else is computed.` : undefined}
    />
  );
}
