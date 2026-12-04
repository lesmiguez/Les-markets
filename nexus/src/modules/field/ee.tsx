import { useMemo, useState } from 'react';
import * as E from '../../core/engineering';
import { Field, NumInput, Panel, Seg } from '../../ui';
import { Num, pos, useInputs } from './calc';
import { Formula, Result, SavedCalcs, n, sig, useImperial } from './shared';

const ohm = (v: number) => `${E.eng(v)}Ω`;

// ── Resistor colour code ─────────────────────────────────────

const DIGITS = E.BAND_COLORS.slice(0, 10);
const DEFAULTS: Record<number, E.Band[]> = {
  4: ['yellow', 'violet', 'red', 'gold'],
  5: ['brown', 'black', 'black', 'brown', 'brown'],
  6: ['brown', 'black', 'black', 'brown', 'brown', 'brown'],
};

export function Resistor() {
  const [count, setCount] = useState<'4' | '5' | '6'>('4');
  const [bands, setBands] = useState<E.Band[]>(DEFAULTS[4]);
  const [sel, setSel] = useState(0);
  const [target, setTarget] = useState<number | null>(null);
  const nDig = bands.length === 4 ? 2 : 3;
  const role = (i: number) => (i < nDig ? 'digit' : i === nDig ? 'multiplier' : i === nDig + 1 ? 'tolerance' : 'tempco');
  const options = (i: number): readonly E.Band[] => (role(i) === 'digit' ? DIGITS : role(i) === 'multiplier' ? E.BAND_COLORS : role(i) === 'tolerance' ? E.TOL_BANDS : E.TEMPCO_BANDS);
  const r = useMemo(() => {
    try {
      return E.resistorFromBands(bands);
    } catch (e: any) {
      return { err: e.message as string };
    }
  }, [bands]);
  const change = (c: '4' | '5' | '6') => (setCount(c), setBands(DEFAULTS[+c]), setSel(0));
  const fromValue = (ohms: number) => {
    // Choose bands for a value: digits from the mantissa, multiplier from the exponent.
    const d = nDig;
    const exp = Math.floor(Math.log10(ohms)) - (d - 1);
    const mant = Math.round(ohms / 10 ** exp);
    const digits = String(mant).padStart(d, '0').slice(0, d).split('').map((x) => E.BAND_COLORS[+x]);
    const mult: E.Band | undefined = exp === -1 ? 'gold' : exp === -2 ? 'silver' : exp >= 0 && exp <= 9 ? E.BAND_COLORS[exp] : undefined;
    if (!mult) return;
    setBands((b) => [...digits, mult, ...b.slice(d + 1)] as E.Band[]);
  };
  const x0 = 62, step = bands.length === 4 ? 34 : bands.length === 5 ? 28 : 24;
  return (
    <Panel title="Resistor colour code" code="EE-RES">
      <div className="col fld-gap">
        <Seg value={count} onChange={change} label="Number of bands" options={[{ v: '4', l: '4 bands' }, { v: '5', l: '5 bands' }, { v: '6', l: '6 bands' }]} />
        <svg className="wk-res" viewBox="0 0 280 74" role="group" aria-label="Resistor. Tap a band to change its colour.">
          <line x1="0" y1="37" x2="280" y2="37" stroke="var(--tx3)" strokeWidth="3" />
          <rect x="40" y="12" width="200" height="50" rx="14" fill="#cdb38a" stroke="var(--line3)" />
          {bands.map((b, i) => {
            const x = i >= nDig + 1 ? 240 - 22 - (bands.length - 1 - i) * step : x0 + i * step;
            return (
              <g key={i} onClick={() => setSel(i)} style={{ cursor: 'pointer' }} role="button" aria-label={`Band ${i + 1}: ${b} (${role(i)})`} aria-pressed={sel === i} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSel(i)}>
                <rect x={x} y="12" width="12" height="50" fill={E.BAND_HEX[b]} />
                {sel === i && <rect x={x - 3} y="6" width="18" height="62" fill="none" stroke="var(--ac)" strokeWidth="1.5" />}
              </g>
            );
          })}
        </svg>
        <div>
          <div className="lbl" style={{ marginBottom: 6 }}>Band {sel + 1} · {role(sel)}</div>
          <div className="wk-swatches">
            {options(sel).map((c) => (
              <button key={c} className={bands[sel] === c ? 'on' : ''} aria-pressed={bands[sel] === c} onClick={() => (setBands((b) => b.map((x, i) => (i === sel ? c : x))), setSel(Math.min(bands.length - 1, sel + 1)))}>
                <i style={{ background: E.BAND_HEX[c] }} />{c}
              </button>
            ))}
          </div>
        </div>
        {'err' in r ? <div className="note warn">{r.err}</div> : (
          <Result rows={[
            { label: 'Resistance', value: E.eng(r.ohms), unit: 'Ω', tone: 'ac', sub: `±${r.tolerance}%` },
            { label: 'Range', value: `${E.eng(r.ohms * (1 - r.tolerance / 100))}– ${E.eng(r.ohms * (1 + r.tolerance / 100))}`, unit: 'Ω' },
            ...(r.tempco !== undefined ? [{ label: 'Temp. coefficient', value: r.tempco, unit: 'ppm/K' }] : []),
          ]} />
        )}
        <div className="fields">
          <Field label="Find bands for a value (Ω)" hint="Sets the digit and multiplier bands.">
            <NumInput value={target} onChange={(v) => (setTarget(v), v && v >= 0.01 && v < 1e12 && fromValue(v))} min={0} placeholder="e.g. 4700" />
          </Field>
          {target && target > 0 && <Field label="Nearest standard values"><div className="wk-inline num">E12 {ohm(E.nearestE(target, 12))} · E24 {ohm(E.nearestE(target, 24))}</div></Field>}
        </div>
        <Formula>
          <p>IEC 60062. Digits 0–9 run black, brown, red, orange, yellow, green, blue, violet, grey, white. Value = digits × multiplier; gold ×0.1 and silver ×0.01.</p>
          <p>Read from the end with the bands grouped closest together; the tolerance band is usually spaced apart. Real resistor colours fade and vary — confirm with a meter when it matters.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── Divider & LED ────────────────────────────────────────────

export function Divider() {
  const [i, set, load] = useInputs({ vin: 12 as number | null, r1: 10000 as number | null, r2: 4700 as number | null, rl: null as number | null, vs: 5 as number | null, vf: 2 as number | null, ma: 15 as number | null, count: 1 as number | null });
  const d = pos(i.vin) && pos(i.r1) && pos(i.r2) ? E.dividerOut(i.vin, i.r1, i.r2, pos(i.rl) ? i.rl : Infinity) : null;
  const led = useMemo(() => {
    if (!pos(i.vs) || !pos(i.vf) || !pos(i.ma) || !pos(i.count)) return null;
    try {
      return E.ledResistor(i.vs, i.vf, i.ma, Math.round(i.count));
    } catch (e: any) {
      return { err: e.message as string };
    }
  }, [i]);
  return (
    <div className="stack">
      <Panel title="Voltage divider" code="EE-DIV">
        <div className="col fld-gap">
          <div className="fields">
            <Num label="Input voltage (V)" value={i.vin} onChange={(v) => set('vin', v)} min={0} />
            <Num label="R1 — top (Ω)" value={i.r1} onChange={(v) => set('r1', v)} min={0} />
            <Num label="R2 — bottom (Ω)" value={i.r2} onChange={(v) => set('r2', v)} min={0} />
            <Num label="Load across R2 (Ω)" value={i.rl} onChange={(v) => set('rl', v)} min={0} placeholder="none" hint="Leave empty for no load" />
          </div>
          {d ? (
            <>
              <Result rows={[
                { label: 'Output', value: sig(d.vout, 4), unit: 'V', tone: 'ac', sub: pos(i.rl) ? `unloaded ${sig(d.unloaded, 4)} V` : `${sig((d.vout / i.vin!) * 100, 3)}% of input` },
                { label: 'Current', value: E.eng(d.current, 3), unit: 'A' },
                { label: 'Dissipated', value: E.eng(d.power, 3), unit: 'W' },
              ]} />
              {pos(i.rl) && Math.abs(d.vout - d.unloaded) / d.unloaded > 0.05 && <div className="note warn">The load pulls the output {sig(((d.unloaded - d.vout) / d.unloaded) * 100, 2)}% below the unloaded value. Use lower resistor values or a buffer for a stiffer output.</div>}
            </>
          ) : <div className="note">Enter the input voltage and both resistors.</div>}
          <SavedCalcs tool="divider" inputs={i} result={d ? `${sig(d.vout, 4)} V out` : ''} onLoad={load} valid={!!d} />
          <Formula><p>Vout = Vin × R2′ / (R1 + R2′), where R2′ is R2 in parallel with the load. Current and power are for the whole string. Resistor tolerance is not included.</p></Formula>
        </div>
      </Panel>
      <Panel title="LED series resistor" code="EE-LED">
        <div className="col fld-gap">
          <div className="fields">
            <Num label="Supply voltage (V)" value={i.vs} onChange={(v) => set('vs', v)} min={0} />
            <Num label="LED forward voltage (V)" value={i.vf} onChange={(v) => set('vf', v)} min={0} step={0.1} hint="Red ≈ 2.0 · green ≈ 2.2 · blue/white ≈ 3.2" />
            <Num label="LED current (mA)" value={i.ma} onChange={(v) => set('ma', v)} min={0} />
            <Num label="LEDs in series" value={i.count} onChange={(v) => set('count', v)} min={1} step={1} />
          </div>
          {led && 'err' in led ? <div className="note warn">{led.err}</div> : led ? (
            <Result rows={[
              { label: 'Use resistor', value: E.eng(led.standard), unit: 'Ω', tone: 'ac', sub: `exact ${sig(led.r, 4)} Ω · next E24 value up` },
              { label: 'Actual current', value: sig(led.actualmA, 3), unit: 'mA' },
              { label: 'Resistor power', value: E.eng(led.powerStd, 3), unit: 'W', sub: `use ≥ ${led.powerStd * 2 <= 0.125 ? '⅛' : led.powerStd * 2 <= 0.25 ? '¼' : led.powerStd * 2 <= 0.5 ? '½' : led.powerStd * 2 <= 1 ? '1' : Math.ceil(led.powerStd * 2)} W` },
            ]} />
          ) : <div className="note">Enter supply, forward voltage and current.</div>}
          <Formula><p>R = (Vsupply − n·Vf) / I. The next standard E24 value at or above R is chosen so the LED never exceeds the design current. Pick a resistor rated for at least twice the dissipated power. Forward voltage varies between parts — check the data sheet.</p></Formula>
        </div>
      </Panel>
    </div>
  );
}

// ── RC / RL / reactance / resonance ──────────────────────────

const UNITS_C = [{ v: '1e-12', l: 'pF' }, { v: '1e-9', l: 'nF' }, { v: '1e-6', l: 'µF' }, { v: '1e-3', l: 'mF' }] as const;
const UNITS_L = [{ v: '1e-9', l: 'nH' }, { v: '1e-6', l: 'µH' }, { v: '1e-3', l: 'mH' }, { v: '1', l: 'H' }] as const;
const UNITS_F = [{ v: '1', l: 'Hz' }, { v: '1e3', l: 'kHz' }, { v: '1e6', l: 'MHz' }] as const;

function Scaled({ label, value, unit, units, onValue, onUnit }: { label: string; value: number | null; unit: string; units: readonly { v: string; l: string }[]; onValue: (v: number | null) => void; onUnit: (u: string) => void }) {
  return (
    <Field label={label}>
      <div className="fld-unit">
        <NumInput value={value} onChange={onValue} min={0} />
        <select className="sel wk-unit" value={unit} onChange={(e) => onUnit(e.target.value)} aria-label={`${label} unit`}>
          {units.map((u) => <option key={u.v} value={u.v}>{u.l}</option>)}
        </select>
      </div>
    </Field>
  );
}

export function Filters() {
  const [i, set, load] = useInputs({ r: 1000 as number | null, c: 100 as number | null, cu: '1e-9' as string, l: 10 as number | null, lu: '1e-3' as string, f: 1 as number | null, fu: '1e3' as string });
  const C = pos(i.c) ? i.c * +i.cu : null, L = pos(i.l) ? i.l * +i.lu : null, F = pos(i.f) ? i.f * +i.fu : null;
  const R = pos(i.r) ? i.r : null;
  const hz = (v: number) => `${E.eng(v)}Hz`;
  const sec = (v: number) => `${E.eng(v, 3)}s`;
  return (
    <Panel title="RC · RL · reactance · resonance" code="EE-RLC">
      <div className="col fld-gap">
        <div className="fields">
          <Num label="Resistance R (Ω)" value={i.r} onChange={(v) => set('r', v)} min={0} />
          <Scaled label="Capacitance C" value={i.c} unit={i.cu} units={UNITS_C} onValue={(v) => set('c', v)} onUnit={(u) => set('cu', u)} />
          <Scaled label="Inductance L" value={i.l} unit={i.lu} units={UNITS_L} onValue={(v) => set('l', v)} onUnit={(u) => set('lu', u)} />
          <Scaled label="Frequency f" value={i.f} unit={i.fu} units={UNITS_F} onValue={(v) => set('f', v)} onUnit={(u) => set('fu', u)} />
        </div>
        <div className="scroll-x">
          <table className="tbl fld-tbl">
            <thead><tr><th>Quantity</th><th>Needs</th><th className="r">Value</th></tr></thead>
            <tbody>
              <tr><td>RC time constant τ = RC</td><td className="faint">R, C</td><td className="r">{R && C ? sec(R * C) : '—'}</td></tr>
              <tr><td>RC charge to 99% (≈ 4.6 τ)</td><td className="faint">R, C</td><td className="r">{R && C ? sec(R * C * 4.605) : '—'}</td></tr>
              <tr><td>RC −3 dB cutoff = 1 / 2πRC</td><td className="faint">R, C</td><td className="r ac">{R && C ? hz(E.rcCutoff(R, C)) : '—'}</td></tr>
              <tr><td>RL time constant τ = L / R</td><td className="faint">R, L</td><td className="r">{R && L ? sec(L / R) : '—'}</td></tr>
              <tr><td>RL −3 dB cutoff = R / 2πL</td><td className="faint">R, L</td><td className="r ac">{R && L ? hz(E.rlCutoff(R, L)) : '—'}</td></tr>
              <tr><td>Capacitive reactance X<sub>C</sub> = 1 / 2πfC</td><td className="faint">f, C</td><td className="r">{F && C ? ohm(E.xC(F, C)) : '—'}</td></tr>
              <tr><td>Inductive reactance X<sub>L</sub> = 2πfL</td><td className="faint">f, L</td><td className="r">{F && L ? ohm(E.xL(F, L)) : '—'}</td></tr>
              <tr><td>LC resonance = 1 / 2π√(LC)</td><td className="faint">L, C</td><td className="r ac">{L && C ? hz(E.resonance(L, C)) : '—'}</td></tr>
              <tr><td>Series RLC quality factor Q = √(L/C) / R</td><td className="faint">R, L, C</td><td className="r">{R && L && C ? sig(Math.sqrt(L / C) / R, 3) : '—'}</td></tr>
              <tr><td>RC low-pass gain at f</td><td className="faint">R, C, f</td><td className="r">{R && C && F ? `${sig(-10 * Math.log10(1 + (F / E.rcCutoff(R, C)) ** 2), 3)} dB` : '—'}</td></tr>
            </tbody>
          </table>
        </div>
        <SavedCalcs tool="filters" inputs={i} result={R && C ? `fc ${hz(E.rcCutoff(R, C))}` : L && C ? `f0 ${hz(E.resonance(L, C))}` : ''} onLoad={load} valid={!!(R || C || L)} />
        <Formula><p>Ideal components: no series resistance in the inductor or capacitor, no source or load impedance. First-order filters roll off at 20 dB per decade beyond the cutoff.</p></Formula>
      </div>
    </Panel>
  );
}

// ── Series / parallel ────────────────────────────────────────

export function Combine() {
  const [kind, setKind] = useState<'R' | 'C' | 'L'>('R');
  const [text, setText] = useState('100, 220, 470');
  const vals = useMemo(() => {
    const mult: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, R: 1 };
    const out: number[] = [];
    for (const tok of text.split(/[\s,;]+/).filter(Boolean)) {
      const m = /^(\d*\.?\d+)\s*([pnuµmkKMGR]?)(\d*)$/.exec(tok);
      if (!m) return { err: `Cannot read “${tok}”. Use numbers with an optional suffix: 4.7k, 100n, 2M2.` };
      const v = m[3] ? parseFloat(`${m[1]}.${m[3]}`) : parseFloat(m[1]);
      out.push(v * (mult[m[2]] ?? 1));
    }
    return { v: out };
  }, [text]);
  const unit = kind === 'R' ? 'Ω' : kind === 'C' ? 'F' : 'H';
  const v = 'v' in vals ? vals.v.filter((x) => x > 0) : [];
  const ser = kind === 'C' ? E.parallelSum(v) : E.seriesSum(v);
  const par = kind === 'C' ? E.seriesSum(v) : E.parallelSum(v);
  return (
    <Panel title="Series & parallel" code="EE-NET">
      <div className="col fld-gap">
        <Seg value={kind} onChange={setKind} label="Component" options={[{ v: 'R', l: 'Resistors' }, { v: 'C', l: 'Capacitors' }, { v: 'L', l: 'Inductors' }]} />
        <Field label={`Values (${unit})`} hint="Separate with commas or spaces. Suffixes p n µ m k M work: 4.7k, 100n, 2M2.">
          <input className="inp" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} autoCapitalize="none" aria-label="Component values" />
        </Field>
        {'err' in vals ? <div className="note warn">{vals.err}</div> : v.length ? (
          <Result rows={[
            { label: 'In series', value: E.eng(ser), unit, tone: 'ac', sub: `${v.length} components` },
            { label: 'In parallel', value: E.eng(par), unit, tone: 'ac' },
          ]} />
        ) : <div className="note">Enter two or more values.</div>}
        {kind === 'R' && v.length > 0 && <div className="src">Nearest E24 value — series: {ohm(E.nearestE(ser))} · parallel: {ohm(E.nearestE(par))}</div>}
        <Formula><p>Resistors and inductors add in series; in parallel 1/total = Σ 1/value. Capacitors are the reverse: they add in parallel and combine reciprocally in series. Inductors are assumed not to couple magnetically.</p></Formula>
      </div>
    </Panel>
  );
}

// ── Wire gauge ───────────────────────────────────────────────

const GAUGES = [-3, -2, -1, 0, 1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24];

export function Wire() {
  const imp = useImperial();
  const [i, set, load] = useInputs({ volts: 12 as number | null, amps: 20 as number | null, len: 10 as number | null, maxDrop: 3 as number | null, temp: 20 as number | null });
  const lenM = pos(i.len) ? (imp ? i.len * 0.3048 : i.len) : null;
  const ok = pos(i.volts) && pos(i.amps) && lenM !== null && pos(i.maxDrop);
  const pick = ok ? E.gaugeForDrop(i.amps!, lenM!, i.volts!, i.maxDrop!) : null;
  const pd = ok && pick !== null ? E.voltageDrop(pick, i.amps!, lenM!, i.volts!, i.temp ?? 20) : null;
  return (
    <Panel title="Wire gauge & voltage drop" code="EE-AWG" flush>
      <div className="col fld-gap" style={{ padding: 10 }}>
        <div className="fields">
          <Num label="System voltage (V)" value={i.volts} onChange={(v) => set('volts', v)} min={0} />
          <Num label="Current (A)" value={i.amps} onChange={(v) => set('amps', v)} min={0} />
          <Num label={`One-way length (${imp ? 'ft' : 'm'})`} value={i.len} onChange={(v) => set('len', v)} min={0} hint="Drop is calculated over the round trip" />
          <Num label="Allowed drop (%)" value={i.maxDrop} onChange={(v) => set('maxDrop', v)} min={0.1} step={0.5} hint="3% is a common target; 10% for non-critical loads" />
          <Num label="Conductor temperature (°C)" value={i.temp} onChange={(v) => set('temp', v)} />
        </div>
        {ok ? (pick !== null && pd ? (
          <Result rows={[
            { label: 'Smallest suitable wire', value: `${E.awgLabel(pick)} AWG`, tone: 'ac', sub: `${n(E.awgAreaMm2(pick), 2)} mm² copper` },
            { label: 'Voltage drop', value: n(pd.drop, 2), unit: 'V', sub: `${n(pd.percent, 2)}% · ${n(pd.atLoad, 2)} V at the load` },
            { label: 'Lost as heat', value: n(pd.loss, 1), unit: 'W' },
          ]} />
        ) : <div className="note warn">No single conductor up to 4/0 AWG meets this. Shorten the run, raise the voltage, lower the current or run parallel conductors.</div>) : <div className="note">Enter voltage, current and length.</div>}
        <SavedCalcs tool="wire" inputs={i} result={pick !== null && pd ? `${E.awgLabel(pick)} AWG · ${n(pd.percent, 1)}% drop` : ''} onLoad={load} valid={pick !== null} />
      </div>
      <div className="scroll-x">
        <table className="tbl">
          <thead><tr><th>AWG</th><th className="r">mm²</th><th className="r">Ω / km</th><th className="r">Ampacity</th><th className="r">Drop</th><th className="r">%</th></tr></thead>
          <tbody>
            {GAUGES.map((g) => {
              const amp = E.AMPACITY_75C[g] ?? E.CHASSIS_AMPS[g];
              const d = ok ? E.voltageDrop(g, i.amps!, lenM!, i.volts!, i.temp ?? 20) : null;
              const over = ok && amp < i.amps!;
              const bad = d && d.percent > i.maxDrop!;
              return (
                <tr key={g} className={g === pick ? 'sel' : ''}>
                  <td>{E.awgLabel(g)}</td>
                  <td className="r">{n(E.awgAreaMm2(g), 2)}</td>
                  <td className="r">{n(E.awgOhmPerM(g, i.temp ?? 20) * 1000, 2)}</td>
                  <td className={`r ${over ? 'crit' : ''}`}>{amp} A{E.AMPACITY_75C[g] === undefined ? '*' : ''}</td>
                  <td className="r">{d ? `${n(d.drop, 2)} V` : '—'}</td>
                  <td className={`r ${bad ? 'warn' : d ? 'ok' : ''}`}>{d ? n(d.percent, 1) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div style={{ padding: 10 }}>
        <Formula>
          <p>Drop = I × R, with R for the out-and-back length. Copper resistivity 1.724×10⁻⁸ Ω·m at 20 °C, +0.393% per °C. Diameter from the AWG definition d = 0.127 mm × 92^((36−n)/39).</p>
          <p>Ampacity for 14 AWG and larger is NEC Table 310.16, 75 °C copper, up to three conductors in a raceway at 30 °C ambient. Values marked * (16 AWG and smaller) are common chassis-wiring guidance, not code values. Bundling, heat, insulation type and local electrical code can all require a larger wire — this is a sizing aid, not a substitute for the code.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── Decibels ─────────────────────────────────────────────────

export function Decibel() {
  const [i, set, load] = useInputs({ dbm: 37 as number | null, z: 50 as number | null, p1: 5 as number | null, p2: 50 as number | null, gains: '-1.5, 6, -0.5' as string });
  const w = i.dbm !== null && Number.isFinite(i.dbm) ? E.dbmToW(i.dbm) : null;
  const chain = i.gains.split(/[\s,;]+/).filter(Boolean).map(Number);
  const chainOk = chain.every(Number.isFinite);
  const total = chainOk ? chain.reduce((a, b) => a + b, 0) : null;
  return (
    <Panel title="Decibels & RF power" code="EE-DB">
      <div className="col fld-gap">
        <div className="fields">
          <Num label="Power (dBm)" value={i.dbm} onChange={(v) => set('dbm', v)} />
          <Field label="Power (W)"><NumInput value={w !== null ? +w.toPrecision(5) : null} onChange={(v) => set('dbm', v && v > 0 ? +E.wToDbm(v).toFixed(3) : null)} min={0} /></Field>
          <Num label="Impedance (Ω)" value={i.z} onChange={(v) => set('z', v)} min={0} />
        </div>
        {w !== null && pos(i.z) && (
          <Result rows={[
            { label: 'Power', value: E.eng(w), unit: 'W', tone: 'ac', sub: `${sig(i.dbm!, 4)} dBm · ${sig(i.dbm! - 30, 4)} dBW` },
            { label: 'Voltage', value: E.eng(E.wToVrms(w, i.z)), unit: 'V rms', sub: `${E.eng(E.wToVrms(w, i.z) * Math.SQRT2)}V peak` },
            { label: 'Current', value: E.eng(Math.sqrt(w / i.z)), unit: 'A rms' },
          ]} />
        )}
        <div className="fields">
          <Num label="Power in (W)" value={i.p1} onChange={(v) => set('p1', v)} min={0} />
          <Num label="Power out (W)" value={i.p2} onChange={(v) => set('p2', v)} min={0} />
        </div>
        {pos(i.p1) && pos(i.p2) && <Result rows={[{ label: i.p2 >= i.p1 ? 'Gain' : 'Loss', value: sig(E.dbPower(i.p2 / i.p1), 4), unit: 'dB', tone: 'ac', sub: `×${sig(i.p2 / i.p1, 4)} power · ×${sig(Math.sqrt(i.p2 / i.p1), 4)} voltage` }]} />}
        <Field label="Link chain (dB)" hint="Add gains and losses in order: cable −1.5, antenna +6, connector −0.5 …">
          <input className="inp" value={i.gains} onChange={(e) => set('gains', e.target.value)} spellCheck={false} aria-label="Gains and losses in dB" />
        </Field>
        {total !== null && w !== null ? (
          <Result rows={[{ label: 'Net', value: `${total >= 0 ? '+' : ''}${sig(total, 4)}`, unit: 'dB' }, { label: 'Result', value: sig(i.dbm! + total, 4), unit: 'dBm', tone: 'ac', sub: `${E.eng(E.dbmToW(i.dbm! + total))}W` }]} />
        ) : !chainOk ? <div className="note warn">The chain must be numbers separated by commas.</div> : null}
        <SavedCalcs tool="decibel" inputs={i} result={w !== null ? `${sig(i.dbm!, 4)} dBm = ${E.eng(w)}W` : ''} onLoad={load} valid={w !== null} />
        <Formula>
          <p>dB = 10·log₁₀(P₂/P₁) for power, 20·log₁₀(V₂/V₁) for voltage in equal impedances. dBm is power relative to 1 mW: P(W) = 10^(dBm/10) / 1000. V<sub>rms</sub> = √(P·Z).</p>
          <p>Handy anchors: +3 dB ≈ ×2 power, +10 dB = ×10, 0 dBm = 1 mW, 30 dBm = 1 W, 37 dBm ≈ 5 W.</p>
        </Formula>
      </div>
    </Panel>
  );
}

