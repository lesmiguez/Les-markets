import { useMemo, useState, type ReactNode } from 'react';
import { patchSettings, useSettings } from '../../core/settings';
import { useLocation } from '../../core/location';
import { sunPosition, sunTimes } from '../../core/astro';
import * as F from '../../core/format';
import { Field, Icon, NumInput, Panel, Seg, Toggle, copyText, toast, useNow } from '../../ui';
import { Formula, Result, SavedCalcs, hm, n, sig, useImperial, type Inputs } from './shared';

// ── Shared helpers ───────────────────────────────────────────

export function useInputs<T extends Inputs>(def: T) {
  const [v, setV] = useState<T>(def);
  const set = <K extends keyof T>(k: K, val: T[K]) => setV((p) => ({ ...p, [k]: val }));
  /** Load saved inputs; unknown keys are ignored, missing keys keep their current value. */
  const load = (i: Inputs) => setV((p) => ({ ...p, ...Object.fromEntries(Object.entries(i).filter(([k]) => k in def)) }) as T);
  return [v, set, load] as const;
}
export function Num({ label, value, onChange, hint, ...rest }: { label: string; value: number | null; onChange: (v: number | null) => void; hint?: string; step?: number; min?: number; max?: number; placeholder?: string }) {
  return (
    <Field label={label} hint={hint}>
      <NumInput value={value} onChange={onChange} {...rest} />
    </Field>
  );
}
export function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { v: T; l: string }[]; onChange: (v: T) => void }) {
  return (
    <Field label={label}>
      <select className="sel" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
    </Field>
  );
}
export const pos = (v: number | null): v is number => v !== null && Number.isFinite(v) && v > 0;
const FT = 0.3048, MI = 1.609344, GAL = 3.785411784;

// ── Battery runtime ──────────────────────────────────────────

const CHEM = {
  lifepo4: { l: 'LiFePO₄', dod: 90, k: 1.05, v: 12.8, maxC: 1 },
  liion: { l: 'Li-ion (NMC)', dod: 85, k: 1.05, v: 14.4, maxC: 1 },
  agm: { l: 'AGM lead-acid', dod: 50, k: 1.15, v: 12, maxC: 0.25 },
  flooded: { l: 'Flooded lead-acid', dod: 50, k: 1.25, v: 12, maxC: 0.2 },
} as const;
type Chem = keyof typeof CHEM;

export function Battery() {
  const [i, set, load] = useInputs({ chem: 'lifepo4' as string, capUnit: 'Ah' as string, cap: 100 as number | null, volts: 12.8 as number | null, loadUnit: 'W' as string, load: 60 as number | null, dod: 90 as number | null, eff: 90 as number | null, peukert: 0 as number | null, k: 1.05 as number | null, rateH: 20 as number | null });
  const chem = CHEM[(i.chem in CHEM ? i.chem : 'lifepo4') as Chem];
  const preset = (c: Chem) => (set('chem', c), set('dod', CHEM[c].dod), set('k', CHEM[c].k), set('volts', CHEM[c].v));

  const r = useMemo(() => {
    if (!pos(i.cap) || !pos(i.volts) || !pos(i.load) || !pos(i.dod) || !pos(i.eff)) return null;
    const ah = i.capUnit === 'Ah' ? i.cap : i.cap / i.volts;
    const wh = ah * i.volts;
    const loadW = i.loadUnit === 'W' ? i.load : i.load * i.volts;
    const drawW = loadW / (i.eff / 100);
    const amps = drawW / i.volts;
    const dod = Math.min(i.dod, 100) / 100;
    const simple = (wh * dod) / drawW;
    let hours = simple;
    const usePk = !!i.peukert && pos(i.k) && pos(i.rateH);
    if (usePk) hours = i.rateH! * Math.pow(ah / (amps * i.rateH!), i.k!) * dod;
    return { ah, wh, usable: wh * dod, loadW, drawW, amps, c: amps / ah, hours, simple, usePk };
  }, [i]);

  return (
    <Panel title="Battery runtime" code="PWR-BAT">
      <div className="col fld-gap">
        <Seg value={i.chem as Chem} options={(Object.keys(CHEM) as Chem[]).map((c) => ({ v: c, l: CHEM[c].l }))} onChange={preset} label="Chemistry preset" />
        <div className="fields">
          <Field label="Capacity">
            <div className="fld-unit">
              <NumInput value={i.cap} onChange={(v) => set('cap', v)} min={0} />
              <Seg value={i.capUnit as 'Ah' | 'Wh'} options={['Ah', 'Wh']} onChange={(v) => set('capUnit', v)} label="Capacity unit" />
            </div>
          </Field>
          <Num label="Nominal voltage (V)" value={i.volts} onChange={(v) => set('volts', v)} min={0} step={0.1} />
          <Field label="Load">
            <div className="fld-unit">
              <NumInput value={i.load} onChange={(v) => set('load', v)} min={0} />
              <Seg value={i.loadUnit as 'W' | 'A'} options={['W', 'A']} onChange={(v) => set('loadUnit', v)} label="Load unit" />
            </div>
          </Field>
          <Num label="Usable depth of discharge (%)" value={i.dod} onChange={(v) => set('dod', v)} min={1} max={100} />
          <Num label="System efficiency (%)" value={i.eff} onChange={(v) => set('eff', v)} min={1} max={100} hint="Inverter / converter / wiring. 100 for direct DC." />
        </div>
        <Toggle checked={!!i.peukert} onChange={(v) => set('peukert', v ? 1 : 0)} label="Apply Peukert correction" />
        {!!i.peukert && (
          <div className="fields">
            <Num label="Peukert exponent k" value={i.k} onChange={(v) => set('k', v)} min={1} max={1.6} step={0.01} />
            <Num label="Capacity rating period (h)" value={i.rateH} onChange={(v) => set('rateH', v)} min={1} hint="Usually the 20-hour rate" />
          </div>
        )}
        {r ? (
          <>
            <Result
              rows={[
                { label: 'Runtime', value: hm(r.hours), tone: 'ac', sub: r.usePk ? `without Peukert: ${hm(r.simple)}` : 'to the selected depth of discharge' },
                { label: 'Usable energy', value: n(r.usable, 0), unit: 'Wh', sub: `of ${n(r.wh, 0)} Wh · ${n(r.ah, 1)} Ah` },
                { label: 'Battery current', value: n(r.amps, 1), unit: 'A', sub: `${n(r.drawW, 0)} W drawn · ${n(r.c, 2)} C` },
              ]}
            />
            {r.c > chem.maxC && <div className="note warn">Discharge rate {n(r.c, 2)} C is above the typical continuous limit for {chem.l} (~{chem.maxC} C). Expect voltage sag, reduced capacity or BMS cut-off; check the battery's data sheet.</div>}
          </>
        ) : (
          <div className="note">Enter capacity, voltage and load to calculate runtime.</div>
        )}
        <SavedCalcs tool="battery" inputs={i} result={r ? `${hm(r.hours)} · ${n(r.usable, 0)} Wh usable` : ''} onLoad={load} valid={!!r} />
        <Formula>
          <p>Energy (Wh) = Ah × V. Battery draw = load ÷ efficiency. Runtime = Wh × DoD ÷ draw.</p>
          <p>Peukert: t = H × (C ÷ (I × H))<sup>k</sup> × DoD, where C is rated Ah at the H-hour rate and I is battery current. It matters most for lead-acid under heavy loads.</p>
          <p>Presets are typical planning values (LiFePO₄ 90 % DoD, k≈1.05; Li-ion 85 %, k≈1.05; AGM 50 %, k≈1.15; flooded 50 %, k≈1.25). Cold temperatures, age and high discharge rates reduce real capacity. This is an estimate, not a measurement of your battery.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── Electrical power ─────────────────────────────────────────

/** Copper resistance, ohms per 1000 ft at 20 °C, and NEC 60 °C ampacity. */
export const AWG: { g: string; ohm: number; amp: number }[] = [
  { g: '22', ohm: 16.14, amp: 3 }, { g: '20', ohm: 10.15, amp: 5 }, { g: '18', ohm: 6.385, amp: 7 }, { g: '16', ohm: 4.016, amp: 10 },
  { g: '14', ohm: 2.525, amp: 15 }, { g: '12', ohm: 1.588, amp: 20 }, { g: '10', ohm: 0.9989, amp: 30 }, { g: '8', ohm: 0.6282, amp: 40 },
  { g: '6', ohm: 0.3951, amp: 55 }, { g: '4', ohm: 0.2485, amp: 70 }, { g: '2', ohm: 0.1563, amp: 95 }, { g: '1', ohm: 0.1239, amp: 110 },
  { g: '1/0', ohm: 0.0983, amp: 125 }, { g: '2/0', ohm: 0.0779, amp: 145 }, { g: '3/0', ohm: 0.0618, amp: 165 }, { g: '4/0', ohm: 0.049, amp: 195 },
];
const FUSES = [1, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 100, 125, 150, 175, 200, 250, 300];

/** Solve Ohm's law from any two of V, I, R, P. Returns null unless exactly two are given. */
export function ohm(v: number | null, i: number | null, r: number | null, p: number | null): { v: number; i: number; r: number; p: number } | null {
  const has = [v, i, r, p].filter((x) => x !== null && Number.isFinite(x)).length;
  if (has !== 2) return null;
  let V = v, I = i, R = r, P = p;
  if (V !== null && I !== null) (R = V / I), (P = V * I);
  else if (V !== null && R !== null) (I = V / R), (P = (V * V) / R);
  else if (V !== null && P !== null) (I = P / V), (R = (V * V) / P);
  else if (I !== null && R !== null) (V = I * R), (P = I * I * R);
  else if (I !== null && P !== null) (V = P / I), (R = P / (I * I));
  else if (R !== null && P !== null) (V = Math.sqrt(P * R)), (I = Math.sqrt(P / R));
  const out = { v: V!, i: I!, r: R!, p: P! };
  return Object.values(out).every((x) => Number.isFinite(x) && x >= 0) ? out : null;
}

export function Power() {
  const imp = useImperial();
  const [o, setO] = useState<{ v: number | null; i: number | null; r: number | null; p: number | null }>({ v: 12, i: 5, r: null, p: null });
  const solved = ohm(o.v, o.i, o.r, o.p);
  const filled = Object.values(o).filter((x) => x !== null).length;

  const [w, set, load] = useInputs({ sysV: 12 as number | null, amps: 20 as number | null, len: (imp ? 15 : 5) as number | null, lenUnit: (imp ? 'ft' : 'm') as string, awg: '10' as string, limit: 3 as number | null });
  const wire = useMemo(() => {
    if (!pos(w.sysV) || !pos(w.amps) || !pos(w.len) || !pos(w.limit)) return null;
    const ft = w.lenUnit === 'ft' ? w.len : w.len / FT;
    const calc = (ohmK: number) => (2 * ft * ohmK * w.amps!) / 1000;
    const g = AWG.find((x) => x.g === w.awg) ?? AWG[6];
    const drop = calc(g.ohm);
    const pct = (drop / w.sysV) * 100;
    const min = AWG.find((x) => (calc(x.ohm) / w.sysV!) * 100 <= w.limit! && x.amp >= w.amps!);
    const fuse = FUSES.find((f) => f >= w.amps! * 1.25);
    return { g, drop, pct, ok: pct <= w.limit, min, fuse, loss: drop * w.amps, endV: w.sysV - drop, over: w.amps > g.amp, fuseOver: fuse !== undefined && fuse > g.amp };
  }, [w]);

  return (
    <>
      <Panel title="Ohm's law" code="PWR-OHM" actions={<button className="btn sm" onClick={() => setO({ v: null, i: null, r: null, p: null })}>Clear</button>}>
        <div className="col fld-gap">
          <div className="fields">
            <Num label="Voltage (V)" value={o.v} onChange={(v) => setO({ ...o, v })} min={0} />
            <Num label="Current (A)" value={o.i} onChange={(i) => setO({ ...o, i })} min={0} />
            <Num label="Resistance (Ω)" value={o.r} onChange={(r) => setO({ ...o, r })} min={0} />
            <Num label="Power (W)" value={o.p} onChange={(p) => setO({ ...o, p })} min={0} />
          </div>
          {solved ? (
            <Result rows={[{ label: 'Voltage', value: sig(solved.v, 4), unit: 'V', tone: o.v === null ? 'ac' : '' }, { label: 'Current', value: sig(solved.i, 4), unit: 'A', tone: o.i === null ? 'ac' : '' }, { label: 'Resistance', value: sig(solved.r, 4), unit: 'Ω', tone: o.r === null ? 'ac' : '' }, { label: 'Power', value: sig(solved.p, 4), unit: 'W', tone: o.p === null ? 'ac' : '' }]} />
          ) : (
            <div className={`note ${filled > 2 ? 'warn' : ''}`}>{filled > 2 ? 'Enter exactly two values — clear the others. The remaining two are calculated.' : 'Enter any two values; the other two are calculated.'}</div>
          )}
          <Formula>
            <p>V = I × R · P = V × I = I² × R = V² ÷ R. Valid for DC and for resistive AC loads (power factor 1).</p>
          </Formula>
        </div>
      </Panel>

      <Panel title="DC wire voltage drop" code="PWR-WIRE" className="fld-mt">
        <div className="col fld-gap">
          <div className="fields">
            <Num label="System voltage (V)" value={w.sysV} onChange={(v) => set('sysV', v)} min={0} />
            <Num label="Load current (A)" value={w.amps} onChange={(v) => set('amps', v)} min={0} />
            <Field label="One-way length">
              <div className="fld-unit">
                <NumInput value={w.len} onChange={(v) => set('len', v)} min={0} />
                <Seg value={w.lenUnit as 'ft' | 'm'} options={['ft', 'm']} onChange={(v) => set('lenUnit', v)} label="Length unit" />
              </div>
            </Field>
            <Pick label="Wire gauge (AWG)" value={w.awg} onChange={(v) => set('awg', v)} options={AWG.map((x) => ({ v: x.g, l: `${x.g} AWG · ${x.amp} A` }))} />
            <Num label="Allowed drop (%)" value={w.limit} onChange={(v) => set('limit', v)} min={0.1} step={0.5} />
          </div>
          {wire ? (
            <>
              <Result
                rows={[
                  { label: 'Voltage drop', value: n(wire.pct, 2), unit: '%', tone: wire.ok ? 'ok' : 'crit', sub: `${wire.ok ? 'PASS' : 'FAIL'} vs ${w.limit} % limit` },
                  { label: 'Drop', value: n(wire.drop, 2), unit: 'V', sub: `${n(wire.endV, 2)} V at the load` },
                  { label: 'Wire loss', value: n(wire.loss, 1), unit: 'W', sub: 'dissipated as heat' },
                  { label: 'Suggested fuse', value: wire.fuse ?? '—', unit: wire.fuse ? 'A' : undefined, sub: '≥ 125 % of load' },
                ]}
              />
              {wire.over && <div className="note warn">{n(w.amps, 0)} A exceeds the {wire.g.amp} A reference ampacity of {wire.g.g} AWG. Use heavier wire regardless of voltage drop.</div>}
              {!wire.over && wire.fuseOver && <div className="note warn">A {wire.fuse} A fuse is above the {wire.g.amp} A reference ampacity of {wire.g.g} AWG. The fuse protects the wire: use heavier wire or a fuse no larger than the wire rating.</div>}
              <div className="note">{wire.min ? `Smallest gauge meeting ${w.limit} % and ampacity for this run: ${wire.min.g} AWG.` : `No single conductor up to 4/0 AWG meets ${w.limit} % for this run — shorten it, raise system voltage or parallel conductors.`}</div>
            </>
          ) : (
            <div className="note">Enter voltage, current and length.</div>
          )}
          <SavedCalcs tool="power" inputs={w} result={wire ? `${wire.g.g} AWG · ${n(wire.pct, 2)} % drop · ${wire.ok ? 'pass' : 'fail'}` : ''} onLoad={load} valid={!!wire} />
          <Formula>
            <p>Drop (V) = 2 × one-way length × Ω per unit length × current. The factor 2 covers the positive and return conductors.</p>
            <p>Copper resistance at 20 °C (e.g. 10 AWG = 0.9989 Ω / 1000 ft); resistance rises about 0.39 % per °C. Reference ampacity is the NEC 60 °C column (18–22 AWG are typical chassis-wiring values). Fuse hint is the next standard size at or above 125 % of load current and must never exceed the wire rating.</p>
            <p>3 % is a common design limit; aim for 1 % between a charge source and the battery. This is a planning aid, not an electrical code determination.</p>
          </Formula>
        </div>
      </Panel>
    </>
  );
}

// ── Solar charging ───────────────────────────────────────────

/** Clear-sky insolation on a horizontal surface for the local day containing `t`, in kWh/m² (= peak sun hours). */
export function clearSkyPsh(t: number, lat: number, lon: number): number {
  const noon = sunTimes(t, lat, lon).solarNoon;
  const step = 5 * 60_000;
  let kwh = 0;
  for (let k = -144; k < 144; k++) {
    const alt = sunPosition(noon + k * step + step / 2, lat, lon).altitude;
    if (alt <= 0) continue;
    const z = 90 - alt;
    const am = 1 / (Math.cos((z * Math.PI) / 180) + 0.50572 * Math.pow(96.07995 - z, -1.6364)); // Kasten–Young
    const direct = 1.353 * Math.pow(0.7, Math.pow(am, 0.678)); // Meinel, kW/m²
    kwh += direct * 1.1 * Math.sin((alt * Math.PI) / 180) * (step / 3_600_000);
  }
  return kwh;
}

export function Solar() {
  const { loc } = useLocation();
  const [i, set, load] = useInputs({ panelW: 100 as number | null, count: 1 as number | null, psh: 4.5 as number | null, loss: 20 as number | null, ctrl: 'mppt' as string, battAh: 100 as number | null, battV: 12.8 as number | null, refill: 50 as number | null, loadWh: 0 as number | null });
  const [est, setEst] = useState<{ v: number; where: string } | null>(null);
  const ctrlEff = i.ctrl === 'mppt' ? 0.95 : 0.75;

  const r = useMemo(() => {
    if (!pos(i.panelW) || !pos(i.count) || !pos(i.psh) || i.loss === null || i.loss < 0 || i.loss >= 100) return null;
    const arr = i.panelW * i.count;
    const daily = arr * i.psh * (1 - i.loss / 100) * ctrlEff;
    const net = daily - (i.loadWh ?? 0);
    const battWh = pos(i.battAh) && pos(i.battV) ? i.battAh * i.battV : null;
    const need = battWh !== null && pos(i.refill) ? (battWh * Math.min(i.refill, 100)) / 100 : null;
    const peakA = pos(i.battV) ? (arr * (1 - i.loss / 100) * ctrlEff) / i.battV : null;
    return { arr, daily, net, battWh, need, days: need !== null && net > 0 ? need / net : null, sunHours: need !== null ? (need / daily) * i.psh : null, peakA, ah: pos(i.battV) ? daily / i.battV : null };
  }, [i, ctrlEff]);

  const estimate = () => {
    const v = clearSkyPsh(Date.now(), loc.lat, loc.lon);
    setEst({ v, where: loc.name });
  };

  return (
    <Panel title="Solar charging" code="PWR-SOL">
      <div className="col fld-gap">
        <div className="fields">
          <Num label="Panel rating (W)" value={i.panelW} onChange={(v) => set('panelW', v)} min={0} />
          <Num label="Panels" value={i.count} onChange={(v) => set('count', v)} min={1} step={1} />
          <Num label="Peak sun hours / day" value={i.psh} onChange={(v) => set('psh', v)} min={0} step={0.1} />
          <Num label="System losses (%)" value={i.loss} onChange={(v) => set('loss', v)} min={0} max={99} hint="Heat, dirt, wiring, angle. 15–25 typical." />
          <Field label="Charge controller">
            <Seg value={i.ctrl as 'mppt' | 'pwm'} options={[{ v: 'mppt', l: 'MPPT' }, { v: 'pwm', l: 'PWM' }]} onChange={(v) => set('ctrl', v)} label="Controller type" />
          </Field>
          <Num label="Battery capacity (Ah)" value={i.battAh} onChange={(v) => set('battAh', v)} min={0} />
          <Num label="Battery voltage (V)" value={i.battV} onChange={(v) => set('battV', v)} min={0} step={0.1} />
          <Num label="Charge to replace (%)" value={i.refill} onChange={(v) => set('refill', v)} min={0} max={100} hint="Share of capacity to put back" />
          <Num label="Daily load while charging (Wh)" value={i.loadWh} onChange={(v) => set('loadWh', v)} min={0} />
        </div>
        <div className="fld-est">
          <button className="btn" onClick={estimate}>
            <Icon name="sun" size={13} /> Clear-sky estimate for today
          </button>
          {est && (
            <span className="fld-small">
              ≈ <b className="num">{n(est.v, 1)} h</b> at {est.where}{' '}
              <button className="btn sm" onClick={() => (set('psh', +est.v.toFixed(1)), toast('Peak sun hours applied'))}>Use</button>
            </span>
          )}
        </div>
        {est && <div className="note warn">Rough upper bound: cloudless sky, flat panel, sea level, computed from today's sun path at the active position. Real harvest is lower with cloud, haze or shading; a well-tilted panel can do better in winter. No weather data is used.</div>}
        {r ? (
          <>
            <Result
              rows={[
                { label: 'Daily harvest', value: n(r.daily, 0), unit: 'Wh', tone: 'ac', sub: r.ah !== null ? `≈ ${n(r.ah, 1)} Ah at ${i.battV} V` : `${n(r.arr, 0)} W array` },
                { label: 'Time to recharge', value: r.days === null ? '—' : r.days < 1 ? `${n(r.sunHours, 1)} sun-h` : `${n(r.days, 1)} d`, sub: r.need === null ? 'enter battery details' : r.net <= 0 ? 'load exceeds harvest' : `${n(r.need, 0)} Wh to replace` },
                { label: 'Peak charge current', value: n(r.peakA, 1), unit: 'A', sub: 'at full sun, after losses' },
                { label: 'Net after load', value: n(r.net, 0), unit: 'Wh/d', tone: r.net < 0 ? 'crit' : '' },
              ]}
            />
            {r.net <= 0 && <div className="note warn">Daily load meets or exceeds harvest: the battery will not recharge. Add panel area or reduce load.</div>}
          </>
        ) : (
          <div className="note">Enter panel rating, peak sun hours and losses.</div>
        )}
        <SavedCalcs tool="solar" inputs={i} result={r ? `${n(r.daily, 0)} Wh/day${r.days !== null ? ` · ${n(r.days, 1)} d to recharge` : ''}` : ''} onLoad={load} valid={!!r} />
        <Formula>
          <p>Daily harvest (Wh) = panel W × panels × peak sun hours × (1 − losses) × controller factor.</p>
          <p>Controller factor: MPPT ≈ 0.95. PWM ≈ 0.75 because it holds a nominal-12 V panel (Vmp ≈ 18 V) at battery voltage; the exact figure depends on the panel/battery voltage ratio.</p>
          <p>A peak sun hour is 1 kWh/m² of insolation. The clear-sky estimate integrates Meinel's direct-beam model (1.353 × 0.7^(AM^0.678) kW/m², +10 % diffuse) over today's sun altitude from the built-in solar ephemeris for a horizontal panel. Charge acceptance tapers near full, so the last 10–20 % takes longer than calculated.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── Fuel runtime ─────────────────────────────────────────────

/** Litres per hour per rated kW = a + b × load fraction. Typical portable/standby sets; estimates only. */
const GEN = {
  gasoline: { l: 'Gasoline', a: 0.18, b: 0.4 },
  diesel: { l: 'Diesel', a: 0.08, b: 0.22 },
  propane: { l: 'Propane (liquid)', a: 0.2, b: 0.55 },
} as const;
type GenFuel = keyof typeof GEN;

export function Fuel() {
  const imp = useImperial();
  const [i, set, load] = useInputs({ mode: 'rate' as string, vol: (imp ? 'gal' : 'L') as string, tank: (imp ? 5 : 20) as number | null, rate: (imp ? 0.5 : 2) as number | null, fuel: 'gasoline' as string, kw: 5 as number | null, loadPct: 50 as number | null, reserve: 10 as number | null, hours: 24 as number | null });
  const u = i.vol === 'gal' ? 'gal' : 'L';
  const k = u === 'gal' ? GAL : 1;
  const r = useMemo(() => {
    if (!pos(i.tank) || i.reserve === null || i.reserve < 0 || i.reserve >= 100) return null;
    let rate: number; // in the selected volume unit per hour
    let kwOut: number | null = null;
    if (i.mode === 'gen') {
      if (!pos(i.kw) || i.loadPct === null || i.loadPct < 0) return null;
      const g = GEN[(i.fuel in GEN ? i.fuel : 'gasoline') as GenFuel];
      rate = (i.kw * (g.a + (g.b * Math.min(i.loadPct, 110)) / 100)) / k;
      kwOut = (i.kw * i.loadPct) / 100;
    } else {
      if (!pos(i.rate)) return null;
      rate = i.rate;
    }
    const usable = i.tank * (1 - i.reserve / 100);
    const hours = usable / rate;
    return { rate, usable, hours, need: pos(i.hours) ? i.hours * rate : null, kwOut, kwh: kwOut !== null ? kwOut * hours : null };
  }, [i, k]);

  return (
    <Panel title="Fuel runtime" code="PWR-FUEL">
      <div className="col fld-gap">
        <div className="row wrap fld-gap-s">
          <Seg value={i.mode as 'rate' | 'gen'} options={[{ v: 'rate', l: 'Known burn rate' }, { v: 'gen', l: 'Generator estimate' }]} onChange={(v) => set('mode', v)} label="Mode" />
          <Seg value={u} options={['gal', 'L']} onChange={(v) => set('vol', v)} label="Volume unit" />
        </div>
        <div className="fields">
          <Num label={`Fuel on hand (${u})`} value={i.tank} onChange={(v) => set('tank', v)} min={0} />
          {i.mode === 'rate' ? (
            <Num label={`Burn rate (${u}/h)`} value={i.rate} onChange={(v) => set('rate', v)} min={0} step={0.1} />
          ) : (
            <>
              <Pick label="Fuel" value={i.fuel as GenFuel} onChange={(v) => set('fuel', v)} options={(Object.keys(GEN) as GenFuel[]).map((g) => ({ v: g, l: GEN[g].l }))} />
              <Num label="Generator rating (kW)" value={i.kw} onChange={(v) => set('kw', v)} min={0} step={0.5} />
              <Num label="Average load (%)" value={i.loadPct} onChange={(v) => set('loadPct', v)} min={0} max={110} step={5} />
            </>
          )}
          <Num label="Reserve to keep (%)" value={i.reserve} onChange={(v) => set('reserve', v)} min={0} max={99} />
          <Num label="Hours required" value={i.hours} onChange={(v) => set('hours', v)} min={0} />
        </div>
        {r ? (
          <>
            <Result
              rows={[
                { label: 'Runtime', value: hm(r.hours), tone: 'ac', sub: `${n(r.usable, 1)} ${u} usable after reserve` },
                { label: 'Burn rate', value: n(r.rate, 2), unit: `${u}/h`, sub: i.mode === 'gen' ? 'estimated' : 'as entered' },
                { label: `Fuel for ${i.hours ?? '—'} h`, value: n(r.need, 1), unit: u, tone: r.need !== null && r.need > r.usable ? 'warn' : '', sub: r.need !== null ? (r.need > r.usable ? `short by ${n(r.need - r.usable, 1)} ${u}` : `${n(r.usable - r.need, 1)} ${u} spare`) : undefined },
                ...(r.kwh !== null ? [{ label: 'Energy delivered', value: n(r.kwh, 1), unit: 'kWh', sub: `${n(r.kwOut, 1)} kW average` }] : []),
              ]}
            />
            {i.mode === 'gen' && <div className="note warn">Estimate from a typical consumption curve, not from your generator. Actual burn varies ±25 % or more with engine size, age, altitude and load profile. Use the manufacturer's figures or a measured burn rate when you have them.</div>}
          </>
        ) : (
          <div className="note">Enter fuel on hand and a burn rate or generator size.</div>
        )}
        <SavedCalcs tool="fuel" inputs={i} result={r ? `${hm(r.hours)} at ${n(r.rate, 2)} ${u}/h` : ''} onLoad={load} valid={!!r} />
        <Formula>
          <p>Runtime = fuel × (1 − reserve) ÷ burn rate. Fuel for N hours = N × burn rate.</p>
          <p>Generator estimate: L/h = rated kW × (a + b × load fraction), with a/b = 0.18/0.40 gasoline, 0.08/0.22 diesel, 0.20/0.55 propane. These are fitted to commonly published consumption tables (e.g. a 5 kW gasoline set at half load ≈ 0.5 gal/h; a 20 kW diesel set at full load ≈ 1.6 gal/h). 1 US gal = 3.785 L.</p>
          <p>Store fuel in approved containers away from living space; run engines outdoors only.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── Radio line of sight ──────────────────────────────────────

const FREQS = [
  { l: 'FRS/GMRS 462.6', f: 462.6 }, { l: '2 m 146.52', f: 146.52 }, { l: '70 cm 446.0', f: 446 }, { l: 'MURS 151.94', f: 151.94 },
  { l: 'LoRa 915 (US)', f: 906.875 }, { l: 'Marine 16 156.8', f: 156.8 }, { l: 'Wi-Fi 2.4 GHz', f: 2437 }, { l: 'Wi-Fi 5.8 GHz', f: 5800 },
];

export function Los() {
  const imp = useImperial();
  const [i, set, load] = useInputs({ hUnit: (imp ? 'ft' : 'm') as string, dUnit: (imp ? 'mi' : 'km') as string, h1: (imp ? 6 : 2) as number | null, h2: (imp ? 30 : 10) as number | null, freq: 462.6 as number | null, dist: null as number | null });
  const hk = i.hUnit === 'ft' ? FT : 1, dk = i.dUnit === 'mi' ? MI : 1;
  const r = useMemo(() => {
    if (i.h1 === null || i.h2 === null || i.h1 < 0 || i.h2 < 0) return null;
    const m1 = i.h1 * hk, m2 = i.h2 * hk;
    const r1 = 4.12 * Math.sqrt(m1), r2 = 4.12 * Math.sqrt(m2);
    const radio = r1 + r2, optical = 3.57 * (Math.sqrt(m1) + Math.sqrt(m2));
    const d = pos(i.dist) ? i.dist * dk : radio;
    const link = pos(i.freq) && d > 0 ? { fresnel: 8.657 * Math.sqrt(d / (i.freq / 1000)), fspl: 20 * Math.log10(d) + 20 * Math.log10(i.freq) + 32.45, bulge: ((d / 2) * (d / 2)) / (12.74 * (4 / 3)), lambda: 299.792458 / i.freq } : null;
    return { r1, r2, radio, optical, d, link, typed: pos(i.dist), within: d <= radio + 1e-9 };
  }, [i, hk, dk]);
  const D = (km: number) => n(km / dk, 1);
  const H = (m: number) => n(m / hk, 1);

  return (
    <Panel title="Radio line of sight" code="CMP-LOS">
      <div className="col fld-gap">
        <div className="row wrap fld-gap-s">
          <Seg value={i.hUnit as 'ft' | 'm'} options={['ft', 'm']} onChange={(v) => set('hUnit', v)} label="Height unit" />
          <Seg value={i.dUnit as 'mi' | 'km'} options={['mi', 'km']} onChange={(v) => set('dUnit', v)} label="Distance unit" />
        </div>
        <div className="fields">
          <Num label={`Antenna 1 height (${i.hUnit})`} value={i.h1} onChange={(v) => set('h1', v)} min={0} />
          <Num label={`Antenna 2 height (${i.hUnit})`} value={i.h2} onChange={(v) => set('h2', v)} min={0} />
          <Num label="Frequency (MHz)" value={i.freq} onChange={(v) => set('freq', v)} min={0} />
          <Num label={`Path length (${i.dUnit})`} value={i.dist} onChange={(v) => set('dist', v)} min={0} placeholder="blank = max LOS" hint="For Fresnel and path loss" />
        </div>
        <div className="chips fld-chips flat">
          {FREQS.map((f) => (
            <button key={f.l} className={`chip ${i.freq === f.f ? 'on' : ''}`} onClick={() => set('freq', f.f)}>{f.l}</button>
          ))}
        </div>
        {r ? (
          <>
            <Result
              rows={[
                { label: 'Radio horizon (total)', value: D(r.radio), unit: i.dUnit, tone: 'ac', sub: `${D(r.r1)} + ${D(r.r2)} ${i.dUnit}` },
                { label: 'Optical horizon', value: D(r.optical), unit: i.dUnit, sub: 'geometric, no refraction' },
                ...(r.link
                  ? [
                      { label: 'Fresnel radius (mid-path)', value: H(r.link.fresnel), unit: i.hUnit, sub: `60 % clearance: ${H(r.link.fresnel * 0.6)} ${i.hUnit}` },
                      { label: 'Free-space path loss', value: n(r.link.fspl, 1), unit: 'dB', sub: `over ${D(r.d)} ${i.dUnit} · λ ${n(r.link.lambda, 2)} m` },
                      { label: 'Earth bulge (mid-path)', value: H(r.link.bulge), unit: i.hUnit, sub: 'k = 4/3' },
                    ]
                  : []),
              ]}
            />
            {r.typed && <div className={`note ${r.within ? 'ac' : 'warn'}`}>{r.within ? `${D(r.d)} ${i.dUnit} is inside the smooth-earth radio horizon.` : `${D(r.d)} ${i.dUnit} is beyond the smooth-earth radio horizon (${D(r.radio)} ${i.dUnit}). Expect heavy diffraction loss unless terrain or height helps.`}</div>}
            <div className="note">Smooth-earth geometry only. Terrain, buildings and vegetation are not modelled; no claim is made about whether a specific link will work.</div>
          </>
        ) : (
          <div className="note">Enter both antenna heights.</div>
        )}
        <SavedCalcs tool="los" inputs={i} result={r ? `${D(r.radio)} ${i.dUnit} radio horizon${r.link ? ` · FSPL ${n(r.link.fspl, 1)} dB` : ''}` : ''} onLoad={load} valid={!!r} />
        <Formula>
          <p>Radio horizon d (km) = 4.12 × (√h₁ + √h₂), heights in metres — standard atmosphere, effective earth radius factor k = 4/3. Optical horizon uses 3.57.</p>
          <p>First Fresnel zone radius at mid-path r (m) = 8.657 × √(d km ÷ f GHz); keep at least 60 % of it clear of obstructions.</p>
          <p>FSPL (dB) = 20 log₁₀(d km) + 20 log₁₀(f MHz) + 32.45. Earth bulge at mid-path (m) = (d/2)² ÷ (12.74 × k).</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── Unit conversion ──────────────────────────────────────────

type UnitDef = { id: string; l: string; f: number };
const UNITS: Record<string, { l: string; units: UnitDef[]; from?: string; to?: string }> = {
  length: { l: 'Length', from: 'mi', to: 'km', units: [{ id: 'mm', l: 'millimetre', f: 0.001 }, { id: 'cm', l: 'centimetre', f: 0.01 }, { id: 'm', l: 'metre', f: 1 }, { id: 'km', l: 'kilometre', f: 1000 }, { id: 'in', l: 'inch', f: 0.0254 }, { id: 'ft', l: 'foot', f: 0.3048 }, { id: 'yd', l: 'yard', f: 0.9144 }, { id: 'mi', l: 'statute mile', f: 1609.344 }, { id: 'nmi', l: 'nautical mile', f: 1852 }] },
  mass: { l: 'Mass', from: 'lb', to: 'kg', units: [{ id: 'g', l: 'gram', f: 0.001 }, { id: 'kg', l: 'kilogram', f: 1 }, { id: 't', l: 'tonne', f: 1000 }, { id: 'oz', l: 'ounce', f: 0.028349523125 }, { id: 'lb', l: 'pound', f: 0.45359237 }, { id: 'st', l: 'stone', f: 6.35029318 }, { id: 'ton', l: 'US short ton', f: 907.18474 }] },
  temperature: { l: 'Temperature', from: '°F', to: '°C', units: [{ id: '°C', l: 'Celsius', f: 1 }, { id: '°F', l: 'Fahrenheit', f: 1 }, { id: 'K', l: 'kelvin', f: 1 }] },
  speed: { l: 'Speed', from: 'mph', to: 'km/h', units: [{ id: 'm/s', l: 'metre / second', f: 1 }, { id: 'km/h', l: 'kilometre / hour', f: 1 / 3.6 }, { id: 'mph', l: 'mile / hour', f: 0.44704 }, { id: 'kn', l: 'knot', f: 1852 / 3600 }, { id: 'ft/s', l: 'foot / second', f: 0.3048 }] },
  pressure: { l: 'Pressure', from: 'inHg', to: 'hPa', units: [{ id: 'hPa', l: 'hectopascal / mbar', f: 100 }, { id: 'kPa', l: 'kilopascal', f: 1000 }, { id: 'inHg', l: 'inch of mercury', f: 3386.389 }, { id: 'mmHg', l: 'mm of mercury', f: 133.322387 }, { id: 'psi', l: 'pound / sq inch', f: 6894.757293 }, { id: 'bar', l: 'bar', f: 100000 }, { id: 'atm', l: 'atmosphere', f: 101325 }] },
  volume: { l: 'Volume', from: 'gal', to: 'L', units: [{ id: 'mL', l: 'millilitre', f: 0.001 }, { id: 'L', l: 'litre', f: 1 }, { id: 'm³', l: 'cubic metre', f: 1000 }, { id: 'fl oz', l: 'US fluid ounce', f: 0.0295735295625 }, { id: 'cup', l: 'US cup', f: 0.2365882365 }, { id: 'qt', l: 'US quart', f: 0.946352946 }, { id: 'gal', l: 'US gallon', f: 3.785411784 }, { id: 'imp gal', l: 'imperial gallon', f: 4.54609 }, { id: 'ft³', l: 'cubic foot', f: 28.316846592 }] },
  area: { l: 'Area', from: 'acre', to: 'ha', units: [{ id: 'm²', l: 'square metre', f: 1 }, { id: 'ha', l: 'hectare', f: 10000 }, { id: 'km²', l: 'square kilometre', f: 1e6 }, { id: 'ft²', l: 'square foot', f: 0.09290304 }, { id: 'acre', l: 'acre', f: 4046.8564224 }, { id: 'mi²', l: 'square mile', f: 2589988.110336 }] },
  energy: { l: 'Energy', from: 'kWh', to: 'MJ', units: [{ id: 'J', l: 'joule', f: 1 }, { id: 'kJ', l: 'kilojoule', f: 1000 }, { id: 'MJ', l: 'megajoule', f: 1e6 }, { id: 'Wh', l: 'watt-hour', f: 3600 }, { id: 'kWh', l: 'kilowatt-hour', f: 3.6e6 }, { id: 'kcal', l: 'kilocalorie', f: 4184 }, { id: 'BTU', l: 'BTU (IT)', f: 1055.05585262 }] },
  power: { l: 'Power', from: 'hp', to: 'kW', units: [{ id: 'W', l: 'watt', f: 1 }, { id: 'kW', l: 'kilowatt', f: 1000 }, { id: 'hp', l: 'horsepower (mech.)', f: 745.69987158 }, { id: 'BTU/h', l: 'BTU / hour', f: 0.29307107 }, { id: 'dBm', l: 'dBm', f: 1 }] },
  data: { l: 'Data', from: 'GB', to: 'GiB', units: [{ id: 'bit', l: 'bit', f: 0.125 }, { id: 'B', l: 'byte', f: 1 }, { id: 'kB', l: 'kilobyte (10³)', f: 1e3 }, { id: 'MB', l: 'megabyte (10⁶)', f: 1e6 }, { id: 'GB', l: 'gigabyte (10⁹)', f: 1e9 }, { id: 'TB', l: 'terabyte (10¹²)', f: 1e12 }, { id: 'KiB', l: 'kibibyte (2¹⁰)', f: 1024 }, { id: 'MiB', l: 'mebibyte (2²⁰)', f: 1048576 }, { id: 'GiB', l: 'gibibyte (2³⁰)', f: 1073741824 }, { id: 'TiB', l: 'tebibyte (2⁴⁰)', f: 1099511627776 }] },
  angle: { l: 'Angle', from: '°', to: 'mil', units: [{ id: '°', l: 'degree', f: 1 }, { id: 'rad', l: 'radian', f: 180 / Math.PI }, { id: 'grad', l: 'gradian', f: 0.9 }, { id: 'mil', l: 'NATO mil (6400)', f: 0.05625 }, { id: '′', l: 'arcminute', f: 1 / 60 }, { id: '″', l: 'arcsecond', f: 1 / 3600 }, { id: 'turn', l: 'turn', f: 360 }] },
};

/** Convert between two units of one category. Returns NaN for impossible values. */
export function convert(cat: string, v: number, from: string, to: string): number {
  const c = UNITS[cat];
  if (!c) return NaN;
  if (cat === 'temperature') {
    const k = from === '°C' ? v + 273.15 : from === '°F' ? ((v - 32) * 5) / 9 + 273.15 : v;
    if (k < 0) return NaN;
    return to === '°C' ? k - 273.15 : to === '°F' ? ((k - 273.15) * 9) / 5 + 32 : k;
  }
  const a = c.units.find((u) => u.id === from), b = c.units.find((u) => u.id === to);
  if (!a || !b) return NaN;
  // dBm is logarithmic: go through watts.
  const base = a.id === 'dBm' ? Math.pow(10, v / 10) / 1000 : v * a.f;
  return b.id === 'dBm' ? (base > 0 ? 10 * Math.log10(base * 1000) : NaN) : base / b.f;
}

export function Units() {
  const [cat, setCat] = useState('length');
  const [val, setVal] = useState<number | null>(1);
  const [from, setFrom] = useState('mi');
  const [to, setTo] = useState('km');
  const c = UNITS[cat];
  const pick = (id: string) => {
    setCat(id);
    setFrom(UNITS[id].from ?? UNITS[id].units[0].id);
    setTo(UNITS[id].to ?? UNITS[id].units[1].id);
  };
  const out = val === null ? NaN : convert(cat, val, from, to);
  const fmt = (x: number) => (cat === 'temperature' || from === 'dBm' || to === 'dBm' ? sig(x, 6) : sig(x, 7));
  const line = `${val ?? ''} ${from} = ${fmt(out)} ${to}`;
  return (
    <Panel title="Unit conversion" code="CMP-UNIT">
      <div className="col fld-gap">
        <div className="chips fld-chips flat" role="group" aria-label="Category">
          {Object.entries(UNITS).map(([id, u]) => (
            <button key={id} className={`chip ${cat === id ? 'on' : ''}`} aria-pressed={cat === id} onClick={() => pick(id)}>{u.l}</button>
          ))}
        </div>
        <div className="fld-conv">
          <Num label="Value" value={val} onChange={setVal} />
          <Pick label="From" value={from} onChange={setFrom} options={c.units.map((u) => ({ v: u.id, l: `${u.id} — ${u.l}` }))} />
          <button className="ibtn fld-swap" onClick={() => (setFrom(to), setTo(from))} aria-label="Swap units" title="Swap">
            <Icon name="swap" />
          </button>
          <Pick label="To" value={to} onChange={setTo} options={c.units.map((u) => ({ v: u.id, l: `${u.id} — ${u.l}` }))} />
        </div>
        <button className="fld-answer" onClick={() => Number.isFinite(out) && copyText(line, 'Result copied')} title="Copy result">
          <span className="num">{Number.isFinite(out) ? fmt(out) : '—'}</span>
          <small>{to}</small>
          <Icon name="copy" size={14} />
        </button>
        {val !== null && !Number.isFinite(out) && <div className="note warn">{cat === 'temperature' ? 'Below absolute zero.' : 'No finite result for this value.'}</div>}
        <table className="tbl fld-tbl">
          <tbody>
            {c.units.filter((u) => u.id !== from).map((u) => {
              const x = val === null ? NaN : convert(cat, val, from, u.id);
              return (
                <tr key={u.id} className={`click ${u.id === to ? 'sel' : ''}`} onClick={() => setTo(u.id)}>
                  <td className="dim">{u.l}</td>
                  <td className="r">{Number.isFinite(x) ? fmt(x) : '—'}</td>
                  <td>{u.id}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Formula>
          <p>Exact definitions are used where they exist (inch = 25.4 mm, pound = 0.45359237 kg, nautical mile = 1852 m, US gallon = 231 in³). Volumes are US customary unless marked imperial. Data units distinguish decimal (kB, MB) from binary (KiB, MiB). dBm = 10 log₁₀(mW). Results show up to 7 significant figures.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── UTC & time zones ─────────────────────────────────────────

/** Offset of `tz` from UTC at instant `t`, in ms (positive east). */
export function tzOffsetMs(t: number, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(t).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
}
/** Instant for a wall-clock time ("YYYY-MM-DDTHH:mm[:ss]") in `tz`. */
export function wallToInstant(wall: string, tz: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(wall);
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  try {
    let t = guess - tzOffsetMs(guess, tz);
    t = guess - tzOffsetMs(t, tz);
    return t;
  } catch {
    return null;
  }
}
const pad = (x: number, w = 2) => String(x).padStart(w, '0');
const wallIn = (t: number, tz: string) => {
  const d = new Date(t + tzOffsetMs(t, tz));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
export const julianDay = (t: number) => t / 86_400_000 + 2440587.5;
export const dayOfYear = (t: number) => Math.floor((t - Date.UTC(new Date(t).getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
function isoWeek(t: number) {
  const d = new Date(t);
  const day = (d.getUTCDay() + 6) % 7;
  const thu = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3);
  const y = new Date(thu).getUTCFullYear();
  return { y, w: Math.floor((thu - Date.UTC(y, 0, 4)) / (7 * 86_400_000) + 0.5) + 1 };
}
const validTz = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
const ALL_ZONES: string[] = (() => {
  try {
    return ['UTC', ...(Intl as any).supportedValuesOf('timeZone')];
  } catch {
    return ['UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu', 'Europe/London', 'Europe/Berlin', 'Europe/Moscow', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Sydney'];
  }
})();

function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <button className="fld-copyrow" onClick={() => copyText(value, `${label} copied`)} title={`Copy ${label}`}>
      <span className="lbl">{label}</span>
      <span className="num">{value}</span>
      <Icon name="copy" size={13} />
    </button>
  );
}

export function Time() {
  const s = useSettings();
  const now = useNow(1000);
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const zones = s.zones.filter(validTz);
  const [add, setAdd] = useState('');
  const [wall, setWall] = useState(() => wallIn(Date.now(), local));
  const [fromTz, setFromTz] = useState(local);
  const [epoch, setEpoch] = useState('');
  const d = new Date(now);
  const wk = isoWeek(now);

  const inst = wallToInstant(wall, fromTz);
  const convZones = [...new Set(['UTC', local, ...zones])].filter((z) => z !== fromTz);
  const dayDiff = (t: number, tz: string) => {
    const a = wallIn(t, tz).slice(0, 10), b = wall.slice(0, 10);
    return a === b ? '' : a > b ? ' +1 d' : ' −1 d';
  };

  const ep = useMemo((): { t: number; note: string } | { err: string } | null => {
    const x = epoch.trim();
    if (!x) return null;
    if (/^-?\d+(\.\d+)?$/.test(x)) {
      const v = Number(x);
      const ms = Math.abs(v) >= 1e11 ? v : v * 1000;
      return Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? { t: ms, note: Math.abs(v) >= 1e11 ? 'read as milliseconds' : 'read as seconds' } : { err: 'Out of range' };
    }
    const t = Date.parse(x);
    return Number.isFinite(t) ? { t, note: /z|[+-]\d{2}:?\d{2}$/i.test(x) ? 'read as ISO 8601' : 'no offset given — read as device local time' } : { err: 'Enter Unix seconds, milliseconds or an ISO 8601 date-time' };
  }, [epoch]);

  const zoneRow = (tz: string, removable: boolean): ReactNode => (
    <div className="li fld-zone" key={tz}>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="t trunc">{tz.replace(/_/g, ' ')}</div>
        <div className="m">{F.tzOffsetLabel(tz, now)} · {F.dateShort(now, tz)}</div>
      </div>
      <b className="num fld-clock">{F.clock(now, tz, true)}</b>
      {removable && (
        <button className="ibtn" onClick={() => patchSettings({ zones: s.zones.filter((z) => z !== tz) })} aria-label={`Remove ${tz}`}>
          <Icon name="close" />
        </button>
      )}
    </div>
  );

  return (
    <>
      <Panel title="Coordinated Universal Time" code="CMP-UTC">
        <div className="fld-utc">
          <div className="num big">{F.utcClock(now, true)}<small>Z</small></div>
          <div className="dim num">{d.toISOString().slice(0, 10)} · day {dayOfYear(now)} · week {wk.y}-W{pad(wk.w)}</div>
        </div>
        <div className="fld-copyrows">
          <CopyRow label="ISO 8601" value={`${d.toISOString().slice(0, 19)}Z`} />
          <CopyRow label="Unix epoch" value={String(Math.floor(now / 1000))} />
          <CopyRow label="Julian date" value={julianDay(now).toFixed(5)} />
          <CopyRow label="DTG" value={`${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}Z ${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }).toUpperCase()} ${String(d.getUTCFullYear()).slice(2)}`} />
        </div>
      </Panel>

      <Panel title="Zones" code={`${zones.length}`} flush className="fld-mt">
        <div className="list">
          {!zones.includes(local) && zoneRow(local, false)}
          {zones.map((z) => zoneRow(z, true))}
        </div>
        <div className="fld-toolbar foot">
          <select className="sel grow" value={add} onChange={(e) => setAdd(e.target.value)} aria-label="Zone to add">
            <option value="">Add a time zone…</option>
            {ALL_ZONES.filter((z) => !s.zones.includes(z)).map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
          </select>
          <button className="btn pri" disabled={!add} onClick={() => (patchSettings({ zones: [...s.zones, add] }), setAdd(''))}>
            <Icon name="plus" size={13} /> Add
          </button>
        </div>
      </Panel>

      <Panel title="Convert a time" code="CMP-TZ" className="fld-mt">
        <div className="col fld-gap">
          <div className="fields">
            <Field label="Date and time">
              <input className="inp" type="datetime-local" value={wall} onChange={(e) => setWall(e.target.value)} />
            </Field>
            <Pick label="In zone" value={fromTz} onChange={setFromTz} options={[...new Set([local, 'UTC', ...zones, fromTz])].map((z) => ({ v: z, l: z.replace(/_/g, ' ') }))} />
          </div>
          <div className="row fld-gap-s">
            <button className="btn sm" onClick={() => setWall(wallIn(Date.now(), fromTz))}>Now</button>
          </div>
          {inst === null ? (
            <div className="note warn">Enter a valid date and time.</div>
          ) : (
            <dl className="kv fld-kv">
              {convZones.map((z) => (
                <div key={z} style={{ display: 'contents' }}>
                  <dt>{z.replace(/_/g, ' ')}</dt>
                  <dd className="num">{F.clock(inst, z)}{dayDiff(inst, z)} · {F.tzOffsetLabel(z, inst)}</dd>
                </div>
              ))}
              <dt>Unix epoch</dt>
              <dd className="num">{Math.floor(inst / 1000)}</dd>
            </dl>
          )}
        </div>
      </Panel>

      <Panel title="Epoch ↔ ISO" code="CMP-EPOCH" className="fld-mt">
        <div className="col fld-gap">
          <div className="row fld-gap-s">
            <input className="inp grow" placeholder="1700000000 or 2026-01-15T18:30:00Z" value={epoch} onChange={(e) => setEpoch(e.target.value)} aria-label="Epoch or ISO date-time" autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
            <button className="btn" onClick={() => setEpoch(String(Math.floor(Date.now() / 1000)))}>Now</button>
          </div>
          {ep === null ? (
            <div className="note">Enter Unix seconds, milliseconds or an ISO 8601 date-time.</div>
          ) : 'err' in ep ? (
            <div className="note warn">{ep.err}</div>
          ) : (
            <>
              <div className="fld-copyrows">
                <CopyRow label="ISO 8601 UTC" value={new Date(ep.t).toISOString().replace('.000Z', 'Z')} />
                <CopyRow label="Unix seconds" value={String(Math.floor(ep.t / 1000))} />
                <CopyRow label="Unix ms" value={String(Math.round(ep.t))} />
                <CopyRow label={`Local (${local})`} value={`${F.dateShort(ep.t, local)} ${F.clock(ep.t, local, true)} ${F.tzOffsetLabel(local, ep.t)}`} />
                <CopyRow label="Julian date" value={julianDay(ep.t).toFixed(5)} />
                <CopyRow label="Day of year (UTC)" value={`${dayOfYear(ep.t)} of ${new Date(ep.t).getUTCFullYear()}`} />
              </div>
              <div className="src">{ep.note}</div>
            </>
          )}
          <Formula>
            <p>Julian date = Unix ms ÷ 86 400 000 + 2 440 587.5 (UTC, ignoring leap seconds). Day of year and ISO week are computed in UTC. Zone offsets and daylight-saving rules come from this device's time-zone database; the clock is the device clock and is not checked against a time server.</p>
          </Formula>
        </div>
      </Panel>
    </>
  );
}
