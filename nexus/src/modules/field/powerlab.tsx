import { useMemo, useState } from 'react';
import * as E from '../../core/engineering';
import { Field, Icon, NumInput, Panel, Seg, Toggle } from '../../ui';
import { LineChart, Legend } from '../../ui/charts';
import { Num, Pick, pos, useInputs } from './calc';
import { Formula, Result, SavedCalcs, hm, n, useImperial } from './shared';

const GAL = 3.785411784;

// ── Generator sizing & runtime ───────────────────────────────

const PRESETS: Omit<E.Load, 'qty' | 'on'>[] = [
  { name: 'Refrigerator', watts: 700, surge: 2200 },
  { name: 'Chest freezer', watts: 500, surge: 1500 },
  { name: 'Sump pump ½ hp', watts: 1050, surge: 2150 },
  { name: 'Well pump ½ hp', watts: 1000, surge: 2100 },
  { name: 'Window AC 10k BTU', watts: 1200, surge: 3600 },
  { name: 'Furnace blower ⅓ hp', watts: 700, surge: 1400 },
  { name: 'Microwave 1000 W', watts: 1500, surge: 1500 },
  { name: 'LED lights (10)', watts: 100, surge: 100 },
  { name: 'Router + modem', watts: 25, surge: 25 },
  { name: 'Starlink dish', watts: 75, surge: 100 },
  { name: 'Laptop', watts: 65, surge: 65 },
  { name: 'Phone charger', watts: 15, surge: 15 },
  { name: 'CPAP', watts: 60, surge: 60 },
  { name: 'Space heater', watts: 1500, surge: 1500 },
];

export function Generator() {
  const imp = useImperial();
  const [loads, setLoads] = useState<E.Load[]>([
    { ...PRESETS[0], qty: 1, on: true },
    { ...PRESETS[7], qty: 1, on: true },
    { ...PRESETS[8], qty: 1, on: true },
  ]);
  const [i, set, load] = useInputs({ rated: 3500 as number | null, fuel: 'gasoline' as string, tank: 4 as number | null, headroom: 20 as number | null });
  const fuel = (i.fuel in E.FUELS ? i.fuel : 'gasoline') as E.FuelKind;
  const size = useMemo(() => E.generatorSizing(loads, (i.headroom ?? 20) / 100), [loads, i.headroom]);
  const tankL = pos(i.tank) ? (imp ? i.tank * GAL : i.tank) : null;
  const burn = pos(i.rated) && size.running > 0 ? E.generatorBurn(i.rated, size.running, fuel) : null;
  const upd = (k: number, p: Partial<E.Load>) => setLoads((l) => l.map((x, j) => (j === k ? { ...x, ...p } : x)));
  const vol = (l: number) => (imp ? l / GAL : l);
  const over = pos(i.rated) && size.running > i.rated;
  const surgeOver = pos(i.rated) && !over && size.starting > i.rated * 1.25;
  return (
    <div className="stack">
      <Panel title="Generator load list" code="PWR-GEN" flush>
        <div className="wk-loads">
          <div className="wk-load head"><span /><span>Appliance</span><span className="r">Run W</span><span className="r">Start W</span><span className="r">Qty</span><span /></div>
          {loads.map((l, k) => (
            <div className={`wk-load ${l.on ? '' : 'off'}`} key={k}>
              <button className={`fld-check ${l.on ? 'on' : ''}`} role="checkbox" aria-checked={l.on} aria-label={`Include ${l.name}`} onClick={() => upd(k, { on: !l.on })}><Icon name="check" size={14} /></button>
              <input className="inp" value={l.name} onChange={(e) => upd(k, { name: e.target.value })} aria-label="Appliance name" />
              <NumInput value={l.watts} onChange={(v) => upd(k, { watts: v ?? 0, surge: Math.max(l.surge, v ?? 0) })} min={0} />
              <NumInput value={l.surge} onChange={(v) => upd(k, { surge: v ?? 0 })} min={0} />
              <NumInput value={l.qty} onChange={(v) => upd(k, { qty: v ?? 0 })} min={0} step={1} />
              <button className="ibtn" aria-label={`Remove ${l.name}`} onClick={() => setLoads((x) => x.filter((_, j) => j !== k))}><Icon name="close" size={13} /></button>
            </div>
          ))}
        </div>
        <div className="fld-toolbar foot">
          <select className="sel grow" value="" onChange={(e) => { const p = PRESETS[+e.target.value]; if (p) setLoads((l) => [...l, { ...p, qty: 1, on: true }]); }} aria-label="Add a typical appliance">
            <option value="">Add a typical appliance…</option>
            {PRESETS.map((p, k) => <option key={p.name} value={k}>{p.name} — {p.watts} W / {p.surge} W start</option>)}
          </select>
          <button className="btn" onClick={() => setLoads((l) => [...l, { name: 'Custom load', watts: 100, surge: 100, qty: 1, on: true }])}><Icon name="plus" size={12} /> Custom</button>
        </div>
      </Panel>
      <Panel title="Sizing & runtime" code="PWR-RUN">
        <div className="col fld-gap">
          <Result rows={[
            { label: 'Running load', value: n(size.running, 0), unit: 'W', tone: 'ac' },
            { label: 'Starting peak', value: n(size.starting, 0), unit: 'W', sub: 'running + largest motor surge' },
            { label: 'Generator to buy', value: `≥ ${n(Math.ceil(size.recommended / 100) * 100, 0)}`, unit: 'W', sub: `${i.headroom ?? 20}% headroom on running load` },
          ]} />
          <div className="fields">
            <Num label="Generator rated output (W)" value={i.rated} onChange={(v) => set('rated', v)} min={0} hint="Continuous (running) rating, not peak" />
            <Pick label="Fuel" value={fuel} onChange={(v) => set('fuel', v)} options={(Object.keys(E.FUELS) as E.FuelKind[]).map((f) => ({ v: f, l: E.FUELS[f].l }))} />
            <Num label={`Tank size (${imp ? 'US gal' : 'L'})`} value={i.tank} onChange={(v) => set('tank', v)} min={0} step={0.1} />
            <Num label="Headroom (%)" value={i.headroom} onChange={(v) => set('headroom', v)} min={0} max={100} />
          </div>
          {over && <div className="note warn"><b className="crit">Overloaded.</b> The running load is {n((size.running / i.rated!) * 100, 0)}% of the rated output. Switch loads off or use a larger generator.</div>}
          {surgeOver && <div className="note warn">The starting peak ({n(size.starting, 0)} W) is well above the rated output. Most generators allow a brief surge of about 10–25%; start the largest motor first with other loads off, or size up.</div>}
          {burn && tankL !== null && !over && (
            <Result rows={[
              { label: 'Runtime per tank', value: hm(tankL / burn.lph), tone: 'ac', sub: `at ${n(burn.loadFraction * 100, 0)}% load` },
              { label: 'Fuel burn', value: n(vol(burn.lph), 2), unit: imp ? 'gal/h' : 'L/h', sub: `full load ${n(vol(burn.fullLph), 2)} ${imp ? 'gal/h' : 'L/h'}` },
              { label: 'Fuel for 24 h', value: n(vol(burn.lph * 24), 1), unit: imp ? 'gal' : 'L', sub: `${n(burn.kWhPerL * (imp ? GAL : 1), 1)} kWh per ${imp ? 'gal' : 'L'}` },
            ]} />
          )}
          <SavedCalcs tool="generator" inputs={{ ...i, loads: JSON.stringify(loads) }} result={`${n(size.running, 0)} W running${burn && tankL ? ` · ${hm(tankL / burn.lph)} per tank` : ''}`} onLoad={(s) => { load(s); try { if (typeof s.loads === 'string') setLoads(JSON.parse(s.loads)); } catch { /* keep current list */ } }} valid={size.running > 0} />
          <Formula>
            <p><b>Sizing.</b> Running watts are summed. Starting watts add only the single largest motor surge, on the assumption that motors do not all start at the same instant. Appliance figures are typical nameplate values — read the label on your own equipment.</p>
            <p><b>Fuel.</b> Full-load burn = rated kW ÷ (fuel energy × efficiency), using {E.FUELS.gasoline.kWhPerL} kWh/L and {E.FUELS.gasoline.eff * 100}% for gasoline, {E.FUELS.diesel.kWhPerL} kWh/L and {E.FUELS.diesel.eff * 100}% for diesel, {E.FUELS.propane.kWhPerL} kWh/L and {E.FUELS.propane.eff * 100}% for propane. Burn is modelled as linear with load down to 30% of the full-load rate at no load, typical of fixed-speed sets; inverter generators do better at light load.</p>
            <p>Manufacturer runtime figures (usually at 25% or 50% load) are more reliable than this estimate when you have them. Never run a generator indoors or near openings — carbon monoxide kills.</p>
          </Formula>
        </div>
      </Panel>
    </div>
  );
}

// ── Battery bank simulator ───────────────────────────────────

const PROFILES: Record<string, { l: string; f: (h: number) => number }> = {
  flat: { l: 'Constant', f: () => 1 },
  evening: { l: 'Evening peak', f: (h) => (h >= 17 && h < 23 ? 2.2 : h >= 7 && h < 17 ? 0.8 : 0.5) },
  day: { l: 'Daytime work', f: (h) => (h >= 8 && h < 18 ? 1.8 : 0.4) },
  night: { l: 'Overnight only', f: (h) => (h >= 20 || h < 6 ? 2.4 : 0) },
};

export function BankSim() {
  const [i, set, load] = useInputs({ capWh: 1280 as number | null, soc: 100 as number | null, floor: 10 as number | null, avgLoad: 60 as number | null, profile: 'evening' as string, panel: 200 as number | null, psh: 4.5 as number | null, derate: 75 as number | null, hours: '48' as string, start: 18 as number | null, eff: 92 as number | null });
  const [solarOn, setSolarOn] = useState(true);
  const prof = PROFILES[i.profile] ?? PROFILES.flat;
  const sim = useMemo(() => {
    if (!pos(i.capWh) || i.avgLoad === null || i.avgLoad < 0 || i.soc === null || i.floor === null) return null;
    const raw = Array.from({ length: 24 }, (_, h) => prof.f(h));
    const mean = raw.reduce((a, b) => a + b, 0) / 24;
    const loadByHour = raw.map((x) => (x / mean) * i.avgLoad!);
    const eff = Math.min(100, Math.max(50, i.eff ?? 92)) / 100;
    return { loadByHour, s: E.simulateBank({ capacityWh: i.capWh, startSoc: Math.min(100, Math.max(0, i.soc)), minSocPct: Math.min(90, Math.max(0, i.floor)), hoursTotal: +i.hours, startHour: Math.min(23, Math.max(0, Math.floor(i.start ?? 0))), loadByHour, panelW: solarOn ? i.panel ?? 0 : 0, peakSunHours: i.psh ?? 0, derate: (i.derate ?? 75) / 100, sunrise: 6.5, sunset: 18.5, chargeEff: eff, dischargeEff: eff }) };
  }, [i, solarOn, prof]);
  const s = sim?.s;
  const startH = Math.floor(i.start ?? 0);
  const bands = useMemo(() => {
    const out: { from: number; to: number }[] = [];
    const total = +i.hours;
    for (let d = -1; d * 24 < total + 24; d++) {
      const from = d * 24 + 18.5 - startH, to = d * 24 + 30.5 - startH;
      if (to > 0 && from < total) out.push({ from: Math.max(0, from), to: Math.min(total, to) });
    }
    return out;
  }, [i.hours, startH]);
  const clock = (x: number) => `${String(Math.floor((startH + x) % 24)).padStart(2, '0')}:00`;
  return (
    <Panel title="Battery bank simulator" code="PWR-SIM">
      <div className="col fld-gap">
        <div className="wk-simtag">SIMULATION — an energy-balance model from the numbers below, not a measurement of any battery.</div>
        <div className="fields">
          <Num label="Usable bank size (Wh)" value={i.capWh} onChange={(v) => set('capWh', v)} min={0} hint="Ah × volts. 100 Ah at 12.8 V = 1280 Wh" />
          <Num label="Starting charge (%)" value={i.soc} onChange={(v) => set('soc', v)} min={0} max={100} />
          <Num label="Cut-off charge (%)" value={i.floor} onChange={(v) => set('floor', v)} min={0} max={90} hint="LiFePO₄ ≈ 10 · lead-acid ≈ 50" />
          <Num label="Average load (W)" value={i.avgLoad} onChange={(v) => set('avgLoad', v)} min={0} />
          <Pick label="Load pattern" value={i.profile} onChange={(v) => set('profile', v)} options={Object.entries(PROFILES).map(([v, p]) => ({ v, l: p.l }))} />
          <Num label="Start at hour (0–23)" value={i.start} onChange={(v) => set('start', v)} min={0} max={23} step={1} />
        </div>
        <Toggle checked={solarOn} onChange={setSolarOn} label="Include solar charging" />
        {solarOn && (
          <div className="fields">
            <Num label="Solar array (W)" value={i.panel} onChange={(v) => set('panel', v)} min={0} />
            <Num label="Peak sun hours / day" value={i.psh} onChange={(v) => set('psh', v)} min={0} step={0.1} />
            <Num label="Array derate (%)" value={i.derate} onChange={(v) => set('derate', v)} min={10} max={100} hint="Heat, angle, dirt, controller" />
            <Num label="Charge / discharge efficiency (%)" value={i.eff} onChange={(v) => set('eff', v)} min={50} max={100} />
          </div>
        )}
        <Seg value={i.hours as '24' | '48' | '72'} onChange={(v) => set('hours', v)} label="Duration" options={[{ v: '24', l: '24 h' }, { v: '48', l: '48 h' }, { v: '72', l: '72 h' }]} />
        {s ? (
          <>
            <Result rows={[
              s.firstEmpty !== null ? { label: 'Runs out after', value: hm(s.firstEmpty), tone: 'crit', sub: `at ${clock(s.firstEmpty)} · ${n(s.unservedWh, 0)} Wh of load not served` } : { label: 'Outcome', value: 'Holds', tone: 'ok', sub: `never below ${n(s.minSoc, 0)}%` },
              { label: 'Charge at end', value: n(s.endSoc, 0), unit: '%', tone: s.endSoc >= (i.soc ?? 0) - 1 ? 'ok' : 'warn', sub: s.endSoc >= (i.soc ?? 0) - 1 ? 'sustainable at this load' : 'declining — will not last indefinitely' },
              { label: 'Energy', value: n(s.loadWh, 0), unit: 'Wh used', sub: `${n(s.solarWh, 0)} Wh solar${s.wastedWh > 1 ? ` · ${n(s.wastedWh, 0)} Wh unused (bank full)` : ''}` },
            ]} />
            <LineChart
              height={170}
              ariaLabel="Simulated state of charge over time"
              yDomain={[0, 100]}
              xTicks={6}
              xFormat={(x) => `+${Math.round(x)}h`}
              yFormat={(y) => `${Math.round(y)}%`}
              bands={bands}
              refs={[{ y: i.floor ?? 0, label: 'cut-off', color: 'crit' }]}
              series={[{ name: 'State of charge', color: 'ac', area: true, points: s.hours.map((x, k) => ({ x, y: s.soc[k] })) }]}
            />
            <LineChart
              height={110}
              ariaLabel="Simulated solar input and load"
              xTicks={6}
              xFormat={(x) => `+${Math.round(x)}h`}
              yFormat={(y) => `${Math.round(y)} W`}
              yDomain={[0, 'auto']}
              bands={bands}
              series={[{ name: 'Solar', color: 'warn', area: true, points: s.hours.map((x, k) => ({ x, y: s.solarW[k] })) }, { name: 'Load', color: 'blue', points: s.hours.map((x, k) => ({ x, y: s.loadW[k] })) }]}
            />
            <Legend items={[{ name: 'State of charge', color: 'ac' }, { name: 'Solar input', color: 'warn' }, { name: 'Load', color: 'blue' }]} />
            <div className="src">Shaded bands are night (18:30–06:30 in the model). Time axis starts at {clock(0)}.</div>
          </>
        ) : <div className="note">Enter the bank size and load.</div>}
        <SavedCalcs tool="banksim" inputs={i} result={s ? (s.firstEmpty !== null ? `empty after ${hm(s.firstEmpty)}` : `holds · ends at ${n(s.endSoc, 0)}%`) : ''} onLoad={load} valid={!!s} />
        <Formula>
          <p>Energy balance in 15-minute steps. Solar power follows a half-sine between 06:30 and 18:30 scaled so each day delivers array watts × peak sun hours × derate. Surplus charges the bank at the stated efficiency; shortfall is drawn from it at the same efficiency until the cut-off level.</p>
          <p>Not modelled: clouds, temperature, charge-rate limits and taper near full, Peukert losses, self-discharge and inverter idle draw. Real results are usually a little worse than this.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── Inverter ─────────────────────────────────────────────────

export function Inverter() {
  const [i, set, load] = useInputs({ ac: 800 as number | null, eff: 90 as number | null, idle: 15 as number | null, battV: 12.8 as number | null, capAh: 200 as number | null, dod: 80 as number | null, rating: 1500 as number | null });
  const r = i.ac !== null && i.ac >= 0 && pos(i.eff) && pos(i.battV) ? E.inverterDraw(i.ac, Math.min(100, i.eff), i.idle ?? 0, i.battV) : null;
  const hours = r && pos(i.capAh) && pos(i.dod) && r.dcW > 0 ? (i.capAh * i.battV! * Math.min(100, i.dod)) / 100 / r.dcW : null;
  const fuse = r ? [30, 40, 50, 60, 80, 100, 125, 150, 175, 200, 250, 300, 350, 400, 500].find((f) => f >= r.amps * 1.25) : undefined;
  const gauge = r ? E.gaugeForDrop(r.amps, 1.5, i.battV!, 2) : null;
  return (
    <Panel title="Inverter load" code="PWR-INV">
      <div className="col fld-gap">
        <div className="fields">
          <Num label="AC load (W)" value={i.ac} onChange={(v) => set('ac', v)} min={0} />
          <Num label="Inverter efficiency (%)" value={i.eff} onChange={(v) => set('eff', v)} min={1} max={100} hint="85–95 typical at moderate load" />
          <Num label="Idle (no-load) draw (W)" value={i.idle} onChange={(v) => set('idle', v)} min={0} />
          <Num label="Battery voltage (V)" value={i.battV} onChange={(v) => set('battV', v)} min={0} step={0.1} />
          <Num label="Battery capacity (Ah)" value={i.capAh} onChange={(v) => set('capAh', v)} min={0} />
          <Num label="Usable depth (%)" value={i.dod} onChange={(v) => set('dod', v)} min={1} max={100} />
          <Num label="Inverter rating (W)" value={i.rating} onChange={(v) => set('rating', v)} min={0} />
        </div>
        {r ? (
          <>
            <Result rows={[
              { label: 'Battery current', value: n(r.amps, 1), unit: 'A', tone: 'ac', sub: `${n(r.dcW, 0)} W from the battery` },
              { label: 'Runtime', value: hm(hours), sub: hours !== null ? `${n((i.capAh! * i.battV! * i.dod!) / 100, 0)} Wh usable` : 'enter capacity' },
              { label: 'Lost as heat', value: n(r.lossW, 0), unit: 'W', sub: `${n(r.overallEff, 0)}% overall` },
            ]} />
            <dl className="kv fld-kv">
              <dt>Fuse / breaker</dt><dd>{fuse ? `${fuse} A (≥ 125% of continuous current)` : 'above 500 A — split the load'}</dd>
              <dt>Battery cable</dt><dd>{gauge !== null ? `${E.awgLabel(gauge)} AWG or larger for a 1.5 m run at ≤ 2% drop` : 'larger than 4/0 AWG — raise system voltage'}</dd>
              <dt>Daily idle cost</dt><dd>{n((i.idle ?? 0) * 24, 0)} Wh if left on with no load</dd>
            </dl>
            {pos(i.rating) && i.ac! > i.rating && <div className="note warn">The load exceeds the inverter’s continuous rating.</div>}
            {r.amps > 150 && <div className="note warn">Over 150 A on a {n(i.battV!, 0)} V system needs very heavy cable. A 24 V or 48 V bank carries the same power at half or a quarter of the current.</div>}
          </>
        ) : <div className="note">Enter the AC load, efficiency and battery voltage.</div>}
        <SavedCalcs tool="inverter" inputs={i} result={r ? `${n(r.amps, 1)} A · ${hm(hours)}` : ''} onLoad={load} valid={!!r} />
        <Formula><p>DC power = AC load ÷ efficiency + idle draw. Current = DC power ÷ battery voltage. Runtime = usable Wh ÷ DC power. Fuse is the next standard size at or above 125% of the continuous current; cable is sized for voltage drop and ampacity over a 1.5 m one-way run. Battery voltage sags under load, which raises the real current slightly.</p></Formula>
      </div>
    </Panel>
  );
}
