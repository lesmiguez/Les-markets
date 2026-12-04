import { useMemo, useRef } from 'react';
import * as R from '../../core/sim-radio';
import { Toggle } from '../../ui';
import { SimFrame, Slider, Presets, Readout, useStage, usePersist, pal, alpha, label, pointer, plot, axes, path } from './kit';

const N = 41;
interface P {
  band: string;
  f: number;
  d: number;
  ht: number;
  hr: number;
  txW: number;
  txGain: number;
  rxGain: number;
  losses: number;
  sens: number;
  k: number;
  terrain: number[];
  shape: string;
  twoRay: boolean;
}
const BANDS: { id: string; name: string; p: Partial<P>; note: string }[] = [
  { id: 'gmrs', name: 'GMRS 462', p: { f: 462.6, txW: 5, sens: -119, txGain: 2, rxGain: 2 }, note: 'Handheld, 5 W, 0.25 µV receiver' },
  { id: '2m', name: '2 m 146', p: { f: 146.52, txW: 5, sens: -119, txGain: 2, rxGain: 2 }, note: 'VHF handheld, 5 W' },
  { id: '70cm', name: '70 cm 446', p: { f: 446, txW: 5, sens: -119, txGain: 2, rxGain: 2 }, note: 'UHF handheld, 5 W' },
  { id: 'lora', name: 'LoRa 915', p: { f: 915, txW: 0.1, sens: -126, txGain: 2, rxGain: 2 }, note: '100 mW; −126 dBm ≈ SF11 / 250 kHz' },
  { id: 'wifi', name: 'Wi-Fi 2.4', p: { f: 2437, txW: 0.1, sens: -82, txGain: 3, rxGain: 3 }, note: '100 mW; −82 dBm ≈ mid-rate 802.11n' },
  { id: 'cb', name: 'CB 27', p: { f: 27.185, txW: 4, sens: -113, txGain: 0, rxGain: 0 }, note: '4 W AM, short antennas (ground wave only)' },
];
const SHAPES: Record<string, (x: number) => number> = {
  flat: () => 0,
  hill: (x) => 70 * Math.exp(-(((x - 0.5) / 0.16) ** 2)),
  ridge: (x) => 120 * Math.exp(-(((x - 0.62) / 0.05) ** 2)),
  two: (x) => 80 * Math.exp(-(((x - 0.3) / 0.07) ** 2)) + 95 * Math.exp(-(((x - 0.72) / 0.08) ** 2)),
  valley: (x) => 110 * (2 * x - 1) ** 2 + 6 * Math.sin(x * 19),
  rolling: (x) => 22 + 20 * Math.sin(x * 9) + 12 * Math.sin(x * 23 + 1) + 6 * Math.sin(x * 41),
};
const makeTerrain = (shape: string) => Array.from({ length: N }, (_, i) => Math.max(0, Math.round(SHAPES[shape](i / (N - 1)))));
const INIT: P = { band: 'gmrs', f: 462.6, d: 12, ht: 6, hr: 2, txW: 5, txGain: 2, rxGain: 2, losses: 1, sens: -119, k: 4 / 3, terrain: makeTerrain('hill'), shape: 'hill', twoRay: false };

export default function Radio() {
  const [p, set, reset] = usePersist<P>('radio', INIT);
  const terrain = p.terrain.length === N ? p.terrain : makeTerrain('hill');
  const res = useMemo(() => R.analysePath({ dKm: p.d, terrain, htM: p.ht, hrM: p.hr, k: p.k }, p.f), [p.d, terrain, p.ht, p.hr, p.k, p.f]);
  const tr = R.twoRayGain(p.d, p.ht, p.hr, p.f);
  const useTwoRay = p.twoRay && res.lineOfSight && res.diffraction === 0;
  const bud = R.linkBudget({ txW: p.txW, txGain: p.txGain, rxGain: p.rxGain, lossesDb: p.losses, sensDbm: p.sens, dKm: p.d, fMHz: p.f, diffraction: res.diffraction, extra: useTwoRay ? -tr : 0 });
  const horizon = R.radioHorizon(p.ht, p.k) + R.radioHorizon(p.hr, p.k);
  const geo = useRef({ top: 0, ph: 0, x0: 0, pw: 0, ymax: 1 });
  const sculpt = useRef(false);

  const stage = useStage((ctx, w, h) => {
    const c = pal();
    ctx.fillStyle = c.bg0;
    ctx.fillRect(0, 0, w, h);
    const padL = 38, padR = 12;
    // ---------- profile ----------
    const top = 26, ph = Math.max(90, h * 0.56 - top), pw = w - padL - padR;
    const dx = p.d / (N - 1);
    const f1 = res.ground.map((_, i) => (i === 0 || i === N - 1 ? 0 : R.fresnelRadius(i * dx, p.d - i * dx, p.f)));
    const ymax = Math.max(...res.ground, ...res.ray.map((y, i) => y + f1[i])) * 1.12 + 5;
    const ymin = Math.min(0, ...res.ray.map((y, i) => y - f1[i])) - 2;
    geo.current = { top, ph, x0: padL, pw, ymax };
    const pl = plot(padL, top, pw, ph, [0, p.d], [ymin, ymax]);
    axes(ctx, pl, { xl: 'distance km', yl: 'height m', xt: 6, yt: 4 });
    const xs = res.ground.map((_, i) => i * dx);
    // Fresnel zone
    ctx.save();
    ctx.beginPath();
    ctx.rect(pl.x0, pl.y0, pl.w, pl.h);
    ctx.clip();
    ctx.beginPath();
    xs.forEach((x, i) => (i ? ctx.lineTo(pl.x(x), pl.y(res.ray[i] + f1[i])) : ctx.moveTo(pl.x(x), pl.y(res.ray[i]))));
    for (let i = N - 1; i >= 0; i--) ctx.lineTo(pl.x(xs[i]), pl.y(res.ray[i] - f1[i]));
    ctx.closePath();
    ctx.fillStyle = alpha(c.ac, 0.1);
    ctx.fill();
    ctx.strokeStyle = alpha(c.ac, 0.5);
    ctx.lineWidth = 1;
    ctx.stroke();
    // 60 % clearance line
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    xs.forEach((x, i) => (i ? ctx.lineTo(pl.x(x), pl.y(res.ray[i] - 0.6 * f1[i])) : ctx.moveTo(pl.x(x), pl.y(res.ray[i]))));
    ctx.stroke();
    ctx.setLineDash([]);
    // Terrain (earth bulge included)
    ctx.beginPath();
    ctx.moveTo(pl.x(0), pl.y(ymin));
    xs.forEach((x, i) => ctx.lineTo(pl.x(x), pl.y(res.ground[i])));
    ctx.lineTo(pl.x(p.d), pl.y(ymin));
    ctx.closePath();
    ctx.fillStyle = c.bg3;
    ctx.fill();
    ctx.strokeStyle = c.tx2;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    xs.forEach((x, i) => (i ? ctx.lineTo(pl.x(x), pl.y(res.ground[i])) : ctx.moveTo(pl.x(x), pl.y(res.ground[i]))));
    ctx.stroke();
    // Where terrain enters the zone
    ctx.strokeStyle = c.crit;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 1; i < N - 1; i++) {
      const bad = res.ground[i] > res.ray[i] - 0.6 * f1[i], badNext = res.ground[i + 1] > res.ray[i + 1] - 0.6 * f1[i + 1];
      if (bad && badNext && i + 1 < N - 1) { ctx.moveTo(pl.x(xs[i]), pl.y(res.ground[i])); ctx.lineTo(pl.x(xs[i + 1]), pl.y(res.ground[i + 1])); }
    }
    ctx.stroke();
    // Direct ray
    ctx.strokeStyle = res.lineOfSight ? c.ok : c.crit;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(pl.x(0), pl.y(res.ray[0]));
    ctx.lineTo(pl.x(p.d), pl.y(res.ray[N - 1]));
    ctx.stroke();
    ctx.restore();
    // Masts
    ctx.strokeStyle = c.tx0;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pl.x(0) + 1, pl.y(res.ground[0])); ctx.lineTo(pl.x(0) + 1, pl.y(res.ray[0]));
    ctx.moveTo(pl.x(p.d) - 1, pl.y(res.ground[N - 1])); ctx.lineTo(pl.x(p.d) - 1, pl.y(res.ray[N - 1]));
    ctx.stroke();
    label(ctx, 'TX', pl.x(0) + 6, pl.y(res.ray[0]) - 8, c.tx0, 'left', 9);
    label(ctx, 'RX', pl.x(p.d) - 6, pl.y(res.ray[N - 1]) - 8, c.tx0, 'right', 9);
    // Diffraction edges
    res.edges.forEach((e, i) => {
      const x = pl.x(e.dKm), y = pl.y(res.ground[e.index]);
      ctx.fillStyle = c.warn;
      ctx.beginPath();
      ctx.moveTo(x, y - 9); ctx.lineTo(x - 4, y - 16); ctx.lineTo(x + 4, y - 16);
      ctx.fill();
      label(ctx, `${i === 0 ? 'EDGE' : 'SUB'} −${e.loss.toFixed(1)} dB`, Math.max(pl.x0 + 40, Math.min(pl.x0 + pl.w - 40, x)), Math.max(pl.y0 + 8, y - 23), c.warn, 'center', 9);
    });
    label(ctx, 'PATH PROFILE · drag the ground to reshape it', padL, 12, c.tx2, 'left', 9);
    // ---------- received power vs distance ----------
    const t2 = top + ph + 50, h2 = h - t2 - 26;
    if (h2 > 50) {
      const dmax = Math.max(p.d * 2, 2);
      const ds: number[] = [], fs: number[] = [], two: number[] = [];
      const base = R.wattsToDbm(p.txW) + p.txGain + p.rxGain - p.losses;
      for (let i = 1; i <= 400; i++) {
        const d = (dmax * i) / 400;
        ds.push(d);
        fs.push(base - R.fspl(d, p.f));
        two.push(base - R.fspl(d, p.f) + R.twoRayGain(d, p.ht, p.hr, p.f));
      }
      const lo = Math.min(p.sens - 12, bud.rxDbm - 8), hi = Math.max(fs[4] + 6, p.sens + 30);
      const q = plot(padL, t2, pw, h2, [0, dmax], [lo, hi]);
      axes(ctx, q, { xl: 'distance km', yl: 'received dBm', xt: 6, yt: 4 });
      ctx.fillStyle = alpha(c.crit, 0.08);
      ctx.fillRect(q.x0, q.y(p.sens), q.w, q.y0 + q.h - q.y(p.sens));
      path(ctx, q, [0, dmax], [p.sens, p.sens], c.crit, 1, [4, 3]);
      label(ctx, 'RECEIVER SENSITIVITY', q.x0 + q.w - 4, q.y(p.sens) + 8, c.crit, 'right', 9);
      path(ctx, q, ds, two, alpha(c.vio, 0.9), 1);
      path(ctx, q, ds, fs, c.ac, 1.5);
      const mx = q.x(p.d), my = Math.max(q.y0, Math.min(q.y0 + q.h, q.y(bud.rxDbm)));
      ctx.strokeStyle = c.tx2;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(mx, q.y0); ctx.lineTo(mx, q.y0 + q.h);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = bud.margin >= 10 ? c.ok : bud.margin >= 0 ? c.warn : c.crit;
      ctx.beginPath();
      ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
      ctx.fill();
      label(ctx, `THIS LINK ${bud.rxDbm.toFixed(1)} dBm`, mx + 8, my - 9, c.tx0, mx > q.x0 + q.w * 0.6 ? 'right' : 'left', 9);
      label(ctx, 'SIGNAL VS DISTANCE · cyan free space · violet with ground reflection', padL, t2 - 12, c.tx2, 'left', 9);
    }
  }, false);

  const edit = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = pointer(e), g = geo.current;
    if (y < g.top || y > g.top + g.ph) return;
    const i = Math.round(((x - g.x0) / g.pw) * (N - 1));
    if (i < 1 || i > N - 2) return;
    // Convert the pointer height back to terrain height (remove earth bulge).
    const dx = p.d / (N - 1);
    const ymin = Math.min(0, ...res.ray) - 2;
    const hgt = ymin + ((g.top + g.ph - y) / g.ph) * (g.ymax - ymin) - R.earthBulge(i * dx, p.d - i * dx, p.k);
    const next = terrain.slice();
    const v = Math.max(0, Math.round(hgt));
    next[i] = v;
    // Soften neighbours so a drag makes hills, not spikes.
    for (const j of [i - 1, i + 1]) if (j > 0 && j < N - 1) next[j] = Math.round((next[j] + v) / 2);
    set({ terrain: next, shape: 'custom' });
  };

  const verdict = bud.margin >= 10 ? { t: 'Solid link', tone: 'ok' as const } : bud.margin >= 0 ? { t: 'Marginal — expect dropouts', tone: 'warn' as const } : { t: 'No link', tone: 'crit' as const };
  const band = BANDS.find((b) => b.id === p.band);

  return (
    <SimFrame
      title="Radio link"
      code="SIM-03"
      stage={<canvas ref={stage.ref} onPointerDown={(e) => { sculpt.current = true; e.currentTarget.setPointerCapture(e.pointerId); edit(e); }} onPointerMove={(e) => sculpt.current && edit(e)} onPointerUp={() => (sculpt.current = false)} onPointerCancel={() => (sculpt.current = false)} aria-label="Terrain profile with line of sight and Fresnel zone, and received signal against distance" />}
      bar={<>
        <Presets items={BANDS} value={p.band} onPick={(id) => set({ ...BANDS.find((b) => b.id === id)!.p, band: id })} />
        <Presets items={Object.keys(SHAPES).map((s) => ({ id: s, name: s === 'two' ? 'Two ridges' : s[0].toUpperCase() + s.slice(1) }))} value={p.shape} onPick={(s) => set({ terrain: makeTerrain(s), shape: s })} />
      </>}
      readout={<Readout items={[
        { k: 'Verdict', v: verdict.t, tone: verdict.tone, span: true },
        { k: 'Margin', v: `${bud.margin >= 0 ? '+' : ''}${bud.margin.toFixed(1)}`, u: 'dB', tone: verdict.tone },
        { k: 'Received', v: bud.rxDbm.toFixed(1), u: 'dBm' },
        { k: 'Free-space loss', v: bud.fspl.toFixed(1), u: 'dB' },
        { k: 'Diffraction loss', v: bud.diffraction.toFixed(1), u: 'dB', tone: bud.diffraction > 0 ? 'warn' : undefined },
        { k: 'Fresnel clearance', v: `${Math.round(Math.max(-9.99, Math.min(9.99, res.clearance)) * 100)}`, u: '% of F1', tone: res.clearance >= 0.6 ? 'ok' : res.clearance > 0 ? 'warn' : 'crit' },
        { k: 'Line of sight', v: res.lineOfSight ? 'Yes' : 'Blocked', tone: res.lineOfSight ? 'ok' : 'crit' },
        { k: 'EIRP', v: bud.eirp.toFixed(1), u: 'dBm' },
        { k: 'Radio horizon', v: horizon.toFixed(1), u: 'km', tone: horizon < p.d ? 'warn' : undefined },
        { k: 'Wavelength', v: R.wavelength(p.f) >= 1 ? R.wavelength(p.f).toFixed(2) : (R.wavelength(p.f) * 100).toFixed(1), u: R.wavelength(p.f) >= 1 ? 'm' : 'cm' },
        { k: 'Ground reflection', v: `${tr >= 0 ? '+' : ''}${tr.toFixed(1)}`, u: 'dB', tone: useTwoRay ? 'ac' : undefined },
      ]} />}
      controls={<>
        {band && <p className="lab-hint">{band.name}: {band.note}.</p>}
        <Slider label="Frequency" value={p.f} min={3} max={6000} log unit="MHz" fmt={(v) => String(+v.toPrecision(4))} onChange={(v) => set({ f: v, band: 'custom' })} />
        <Slider label="Path length" value={p.d} min={0.2} max={120} log unit="km" fmt={(v) => String(+v.toPrecision(3))} onChange={(v) => set({ d: v })} />
        <div className="lab-two">
          <Slider label="TX antenna height" value={p.ht} min={1} max={100} log unit="m" fmt={(v) => String(+v.toPrecision(2))} onChange={(v) => set({ ht: +v.toPrecision(2) })} />
          <Slider label="RX antenna height" value={p.hr} min={1} max={100} log unit="m" fmt={(v) => String(+v.toPrecision(2))} onChange={(v) => set({ hr: +v.toPrecision(2) })} />
        </div>
        <Slider label="Transmit power" value={p.txW} min={0.01} max={100} log unit="W" fmt={(v) => `${+v.toPrecision(2)} (${R.wattsToDbm(v).toFixed(0)} dBm)`} onChange={(v) => set({ txW: +v.toPrecision(2), band: 'custom' })} />
        <div className="lab-two">
          <Slider label="TX antenna gain" value={p.txGain} min={-3} max={24} step={0.5} unit="dBi" onChange={(v) => set({ txGain: v })} />
          <Slider label="RX antenna gain" value={p.rxGain} min={-3} max={24} step={0.5} unit="dBi" onChange={(v) => set({ rxGain: v })} />
        </div>
        <div className="lab-two">
          <Slider label="Cable & connector loss" value={p.losses} min={0} max={12} step={0.5} unit="dB" onChange={(v) => set({ losses: v })} />
          <Slider label="Receiver sensitivity" value={p.sens} min={-140} max={-60} unit="dBm" onChange={(v) => set({ sens: v, band: 'custom' })} />
        </div>
        <Slider label="Earth-radius factor k" value={p.k} min={0.5} max={3} step={0.01} fmt={(v) => v.toFixed(2)} onChange={(v) => set({ k: v })} />
        <p className="lab-hint">k = 1.33 is the standard atmosphere, which bends radio slightly around the curve of the Earth. Lower values mean less bending.</p>
        <Toggle checked={p.twoRay} onChange={(v) => set({ twoRay: v })} label="Count ground reflection in the budget (clear paths only)" />
        <button className="btn sm" onClick={reset}>Restore defaults</button>
      </>}
      explain={<>
        <p><b>Top:</b> a side view of the ground between two radios. The straight line is the direct path. Radio needs more than a thin line — it needs the cyan lens-shaped <b>Fresnel zone</b> mostly clear. Ground poking above the dashed line (60 % of the zone) starts to cost signal; ground above the solid line blocks line of sight and the signal has to bend over the edge.</p>
        <p><b>Bottom:</b> how signal fades with distance. Where the dot sits above the red band, the receiver can hear it; the gap is the <b>margin</b>.</p>
        <p>Drag the ground to build a hill, then raise an antenna and watch the margin recover. Height usually beats power: doubling power buys 3 dB, clearing a ridge can buy 20.</p>
      </>}
      model="Free-space loss (Friis). Terrain blocking: knife-edge diffraction J(ν) from ITU-R P.526, Deygout method with one principal and up to two secondary edges. Earth curvature via the effective-radius factor k. Ground reflection: flat-earth two-ray with reflection coefficient −1. Not modelled: foliage, buildings, rain, multipath fading, ionospheric skip (HF/CB), antenna patterns, noise floor. A real link needs 10–20 dB of margin."
    />
  );
}
