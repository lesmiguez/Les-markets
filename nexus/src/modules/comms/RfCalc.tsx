import { useState, type ReactNode } from 'react';
import { useSettings } from '../../core/settings';
import {
  COAX, CTCSS_TONES, REPEATER_SPLITS, antennaLengths, coaxLossDb, dbmToMicrovolts, dbmToWatts, earthBulgeM, fresnelRadiusM, fsplDb, horizonKm,
  linkBudget, matchFromReturnLoss, matchFromVswr, microvoltsToDbm, radiatedPower, repeaterOffset, sMeter, totalLineLossDb, vswrFromPower, wattsToDbm, wavelengthM,
} from '../../core/rf';
import { Field, NumInput, Panel, Seg } from '../../ui';
import { fmtFreq, fmtLen } from './bands';

const KM_MI = 0.621371, M_FT = 3.28084;
const ok = (...v: (number | null)[]): boolean => v.every((x) => x !== null && Number.isFinite(x));
const fx = (v: number, dp = 1) => (Number.isFinite(v) ? v.toFixed(dp) : '∞');
const watts = (w: number) => (w >= 1000 ? `${+(w / 1000).toPrecision(3)} kW` : w >= 1 ? `${+w.toPrecision(3)} W` : w >= 1e-3 ? `${+(w * 1e3).toPrecision(3)} mW` : w >= 1e-6 ? `${+(w * 1e6).toPrecision(3)} µW` : w >= 1e-9 ? `${+(w * 1e9).toPrecision(3)} nW` : `${+(w * 1e12).toPrecision(3)} pW`);

function Out({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="kv cm-out">
      {rows.map(([k, v]) => (<span key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></span>))}
    </dl>
  );
}
const Need = () => <div className="src">Fill in every box with a positive number to see the result.</div>;

function Antenna() {
  const imp = useSettings().units === 'imperial';
  const [f, setF] = useState<number | null>(146.52);
  const [vf, setVf] = useState<number | null>(1);
  const good = ok(f, vf) && f! > 0 && vf! > 0 && vf! <= 1;
  const a = good ? antennaLengths(f!, vf!) : null;
  const L = (m: number) => fmtLen(m, imp);
  return (
    <Panel title="Wavelength & antenna lengths" code="RF-01" className="m3 l4">
      <div className="col">
        <div className="cm-form">
          <Field label="Frequency, MHz"><NumInput value={f} onChange={setF} min={0} /></Field>
          <Field label="Velocity factor" hint="1 for bare wire · ~0.95 insulated"><NumInput value={vf} onChange={setVf} min={0.3} max={1} step={0.01} /></Field>
        </div>
        {a ? (
          <>
            <Out rows={[
              ['Wavelength', L(a.lambda)],
              ['½-wave dipole, tip to tip', L(a.dipole)],
              ['Each dipole leg', L(a.dipoleLeg)],
              ['¼-wave vertical', L(a.quarterVertical)],
              ['Ground-plane radials', L(a.radial)],
              ['⅝-wave vertical', L(a.fiveEighths)],
              ['Full-wave loop', L(a.loop)],
              ['J-pole long / short', `${L(a.jpole.long)} / ${L(a.jpole.short)}`],
              ['Yagi reflector', L(a.yagi.reflector)],
              ['Yagi driven', L(a.yagi.driven)],
              ['Yagi director', L(a.yagi.director)],
              ['Yagi boom', L(a.yagi.boom)],
            ]} />
            <div className="src">Starting lengths: cut a little long and trim for lowest SWR. Dipole and verticals include the usual 5 % end-effect shortening (468/f ft rule). Yagi is a 3-element starting design.</div>
          </>
        ) : <Need />}
      </div>
    </Panel>
  );
}

function Horizon() {
  const imp = useSettings().units === 'imperial';
  const [h1, setH1] = useState<number | null>(imp ? 30 : 9);
  const [h2, setH2] = useState<number | null>(imp ? 6 : 2);
  const [k, setK] = useState<'1' | '1.33' | '0.67'>('1.33');
  const [f, setF] = useState<number | null>(146.52);
  const kk = k === '1.33' ? 4 / 3 : k === '0.67' ? 2 / 3 : 1;
  const good = ok(h1, h2) && h1! >= 0 && h2! >= 0;
  const m1 = (h1 ?? 0) / (imp ? M_FT : 1), m2 = (h2 ?? 0) / (imp ? M_FT : 1);
  const d1 = horizonKm(m1, kk), d2 = horizonKm(m2, kk), tot = d1 + d2;
  const D = (km: number) => (imp ? `${(km * KM_MI).toFixed(1)} mi` : `${km.toFixed(1)} km`);
  const hu = imp ? 'ft' : 'm';
  const fz = good && ok(f) && f! > 0 && tot > 0 ? fresnelRadiusM(f!, tot / 2, tot / 2) : null;
  return (
    <Panel title="Radio horizon & line of sight" code="RF-02" className="m3 l4">
      <div className="col">
        <div className="cm-form">
          <Field label={`Antenna A height, ${hu}`}><NumInput value={h1} onChange={setH1} min={0} /></Field>
          <Field label={`Antenna B height, ${hu}`}><NumInput value={h2} onChange={setH2} min={0} /></Field>
          <Field label="Frequency, MHz" hint="for the Fresnel zone"><NumInput value={f} onChange={setF} min={0} /></Field>
          <Field label="Atmosphere (k-factor)"><Seg value={k} onChange={setK} options={[{ v: '0.67', l: '⅔' }, { v: '1', l: '1' }, { v: '1.33', l: '4⁄3' }]} label="k-factor" /></Field>
        </div>
        {good ? (
          <>
            <Out rows={[
              ['Horizon from A', D(d1)],
              ['Horizon from B', D(d2)],
              ['Maximum line-of-sight path', <b key="t" className="ac">{D(tot)}</b>],
              ...(fz !== null ? ([
                ['Fresnel zone radius, mid-path', fmtLen(fz, imp)],
                ['Keep clear (60 %)', fmtLen(fz * 0.6, imp)],
                ['Earth bulge, mid-path', fmtLen(earthBulgeM(tot / 2, tot / 2, kk), imp)],
              ] as [string, ReactNode][]) : []),
            ]} />
            <div className="src">Smooth earth, no hills or buildings. k = 4⁄3 is the standard atmosphere (radio bends slightly past the visible horizon); k = 1 is the geometric horizon; ⅔ is a pessimistic value used for microwave links. Real VHF/UHF range is usually shorter in terrain.</div>
          </>
        ) : <Need />}
      </div>
    </Panel>
  );
}

function Budget() {
  const imp = useSettings().units === 'imperial';
  const [p, setP] = useState<number | null>(5);
  const [f, setF] = useState<number | null>(462.5625);
  const [d, setD] = useState<number | null>(5);
  const [gt, setGt] = useState<number | null>(2.15);
  const [lt, setLt] = useState<number | null>(0.5);
  const [gr, setGr] = useState<number | null>(2.15);
  const [lr, setLr] = useState<number | null>(0.5);
  const [sens, setSens] = useState<number | null>(-119);
  const [extra, setExtra] = useState<number | null>(0);
  const good = ok(p, f, d, gt, lt, gr, lr, sens) && p! > 0 && f! > 0 && d! > 0;
  const km = (d ?? 0) / (imp ? KM_MI : 1);
  const b = good ? linkBudget({ txDbm: wattsToDbm(p!), txGain: gt!, txLoss: lt!, rxGain: gr!, rxLoss: lr!, mhz: f!, km, sensDbm: sens!, extraLoss: extra ?? 0 }) : null;
  const rp = good ? radiatedPower(p!, gt!, lt!) : null;
  const du = imp ? 'mi' : 'km';
  return (
    <Panel title="Path loss & link budget" code="RF-03" className="m6 l8">
      <div className="col">
        <div className="cm-form wide">
          <Field label="Transmit power, W"><NumInput value={p} onChange={setP} min={0} /></Field>
          <Field label="Frequency, MHz"><NumInput value={f} onChange={setF} min={0} /></Field>
          <Field label={`Distance, ${du}`}><NumInput value={d} onChange={setD} min={0} /></Field>
          <Field label="TX antenna gain, dBi" hint="dipole 2.15 · rubber duck ≈ −3"><NumInput value={gt} onChange={setGt} /></Field>
          <Field label="TX feed-line loss, dB"><NumInput value={lt} onChange={setLt} min={0} /></Field>
          <Field label="RX antenna gain, dBi"><NumInput value={gr} onChange={setGr} /></Field>
          <Field label="RX feed-line loss, dB"><NumInput value={lr} onChange={setLr} min={0} /></Field>
          <Field label="RX sensitivity, dBm" hint="FM handheld ≈ −119 · LoRa SF12 ≈ −137"><NumInput value={sens} onChange={setSens} /></Field>
          <Field label="Extra loss, dB" hint="trees, walls, terrain — your estimate"><NumInput value={extra} onChange={setExtra} min={0} /></Field>
        </div>
        {b && rp ? (
          <>
            <div className="cm-budget">
              <div><span className="lbl">Margin</span><b className={b.marginDb >= 10 ? 'ok' : b.marginDb >= 0 ? 'warn' : 'crit'}>{b.marginDb >= 0 ? '+' : ''}{fx(b.marginDb)} dB</b><span className="src">{b.marginDb >= 20 ? 'Solid link' : b.marginDb >= 10 ? 'Workable, some fade allowance' : b.marginDb >= 0 ? 'Marginal — will drop out with fading' : 'Below sensitivity — no link'}</span></div>
              <div><span className="lbl">Signal at receiver</span><b>{fx(b.rxDbm)} dBm</b><span className="src">{sMeter(b.rxDbm, f! >= 30)} · {dbmToMicrovolts(b.rxDbm).toPrecision(3)} µV</span></div>
            </div>
            <Out rows={[
              ['EIRP', `${fx(b.eirpDbm)} dBm · ${watts(rp.eirpW)}`],
              ['ERP (dipole reference)', watts(rp.erpW)],
              ['Free-space path loss', `${fx(fsplDb(f!, km))} dB`],
              ['Total path loss', `${fx(b.pathLossDb)} dB`],
              ['Free-space range at 0 dB margin', imp ? `${Math.round(b.maxKm * KM_MI).toLocaleString()} mi` : `${Math.round(b.maxKm).toLocaleString()} km`],
            ]} />
            <div className="src">Free-space model: the best case with a clear, unobstructed path. It ignores the horizon, ground reflection, terrain and buildings, which usually cost tens of dB near the ground — check the horizon calculator and add your own extra loss. A margin of 10–20 dB is the usual planning target.</div>
          </>
        ) : <Need />}
      </div>
    </Panel>
  );
}

function MatchCalc() {
  const [mode, setMode] = useState<'vswr' | 'rl' | 'pwr'>('vswr');
  const [v, setV] = useState<number | null>(1.5);
  const [rl, setRl] = useState<number | null>(14);
  const [fw, setFw] = useState<number | null>(50);
  const [rf, setRf] = useState<number | null>(2);
  let m = null as ReturnType<typeof matchFromVswr> | null;
  if (mode === 'vswr' && ok(v) && v! >= 1) m = matchFromVswr(v!);
  if (mode === 'rl' && ok(rl) && rl! > 0) m = matchFromReturnLoss(rl!);
  if (mode === 'pwr' && ok(fw, rf) && fw! > 0 && rf! >= 0 && rf! < fw!) m = matchFromVswr(vswrFromPower(fw!, rf!));
  return (
    <Panel title="SWR · return loss · mismatch" code="RF-04" className="m3 l4">
      <div className="col">
        <Seg value={mode} onChange={setMode} options={[{ v: 'vswr', l: 'From SWR' }, { v: 'rl', l: 'Return loss' }, { v: 'pwr', l: 'Watts' }]} label="Input type" />
        <div className="cm-form">
          {mode === 'vswr' && <Field label="SWR (x : 1)"><NumInput value={v} onChange={setV} min={1} step={0.1} /></Field>}
          {mode === 'rl' && <Field label="Return loss, dB"><NumInput value={rl} onChange={setRl} min={0} /></Field>}
          {mode === 'pwr' && (<>
            <Field label="Forward power, W"><NumInput value={fw} onChange={setFw} min={0} /></Field>
            <Field label="Reflected power, W"><NumInput value={rf} onChange={setRf} min={0} /></Field>
          </>)}
        </div>
        {m ? (
          <>
            <Out rows={[
              ['SWR', <b key="s" className={m.vswr <= 1.5 ? 'ok' : m.vswr <= 2 ? 'blue' : m.vswr <= 3 ? 'warn' : 'crit'}>{fx(m.vswr, 2)} : 1</b>],
              ['Return loss', `${fx(m.returnLossDb)} dB`],
              ['Reflection coefficient', fx(m.gamma, 3)],
              ['Power reflected', `${fx(m.reflectedPct)} %`],
              ['Mismatch loss', `${fx(m.mismatchLossDb, 2)} dB`],
            ]} />
            <div className="src">{m.vswr <= 1.5 ? 'Excellent match.' : m.vswr <= 2 ? 'Fine for almost any radio.' : m.vswr <= 3 ? 'Usable; many radios start reducing power above 2:1.' : 'Poor — fix the antenna or use a tuner before transmitting at full power.'} Measured at the radio end of a lossy cable, SWR looks better than it is at the antenna.</div>
          </>
        ) : <Need />}
      </div>
    </Panel>
  );
}

function CoaxCalc() {
  const imp = useSettings().units === 'imperial';
  const [id, setId] = useState('lmr400');
  const [len, setLen] = useState<number | null>(imp ? 50 : 15);
  const [f, setF] = useState<number | null>(146.52);
  const [sw, setSw] = useState<number | null>(1.5);
  const [p, setP] = useState<number | null>(50);
  const c = COAX.find((x) => x.id === id) ?? COAX[0];
  const good = ok(len, f, sw, p) && len! > 0 && f! > 0 && sw! >= 1 && p! > 0;
  const metres = (len ?? 0) / (imp ? M_FT : 1);
  const matched = good ? coaxLossDb(c, f!, metres) : 0;
  const total = good ? totalLineLossDb(matched, sw!) : 0;
  const out = good ? p! * 10 ** (-total / 10) : 0;
  return (
    <Panel title="Coax loss" code="RF-05" className="m3 l4">
      <div className="col">
        <div className="cm-form">
          <Field label="Cable">
            <select className="sel" value={id} onChange={(e) => setId(e.target.value)}>{COAX.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          </Field>
          <Field label={`Length, ${imp ? 'ft' : 'm'}`}><NumInput value={len} onChange={setLen} min={0} /></Field>
          <Field label="Frequency, MHz"><NumInput value={f} onChange={setF} min={0} /></Field>
          <Field label="SWR at antenna"><NumInput value={sw} onChange={setSw} min={1} step={0.1} /></Field>
          <Field label="Power in, W"><NumInput value={p} onChange={setP} min={0} /></Field>
        </div>
        {good ? (
          <>
            <Out rows={[
              ['Matched loss', `${fx(matched, 2)} dB`],
              ['Extra loss from SWR', `${fx(total - matched, 2)} dB`],
              ['Total loss', <b key="t" className={total <= 1 ? 'ok' : total <= 3 ? 'warn' : 'crit'}>{fx(total, 2)} dB</b>],
              ['Power reaching antenna', `${watts(out)} (${fx((out / p!) * 100, 0)} %)`],
              ['Electrical ¼ wave in this cable', fmtLen(wavelengthM(f!) * 0.25 * c.vf, imp)],
            ]} />
            <div className="src">{c.name}: {c.z} Ω, velocity factor {c.vf}. {c.note} Loss model fitted to typical maker tables — treat as ±10 %; old or wet cable is worse.</div>
          </>
        ) : <Need />}
      </div>
    </Panel>
  );
}

function Levels() {
  const [mode, setMode] = useState<'dbm' | 'w' | 'uv'>('dbm');
  const [v, setV] = useState<number | null>(-73);
  const pick = (m: typeof mode) => { setMode(m); setV(m === 'dbm' ? -73 : m === 'w' ? 5 : 50); };
  const dbm = !ok(v) ? null : mode === 'dbm' ? v! : mode === 'w' ? (v! > 0 ? wattsToDbm(v!) : null) : v! > 0 ? microvoltsToDbm(v!) : null;
  return (
    <Panel title="dBm · watts · microvolts" code="RF-06" className="m3 l4">
      <div className="col">
        <Seg value={mode} onChange={pick} options={[{ v: 'dbm', l: 'dBm' }, { v: 'w', l: 'Watts' }, { v: 'uv', l: 'µV' }]} label="Input unit" />
        <div className="cm-form">
          <Field label={mode === 'dbm' ? 'Level, dBm' : mode === 'w' ? 'Power, W' : 'Voltage, µV (50 Ω)'}><NumInput value={v} onChange={setV} /></Field>
        </div>
        {dbm !== null ? (
          <>
            <Out rows={[
              ['dBm', fx(dbm, 2)],
              ['dBW', fx(dbm - 30, 2)],
              ['Power', watts(dbmToWatts(dbm))],
              ['Voltage into 50 Ω', dbmToMicrovolts(dbm) >= 1e6 ? `${(dbmToMicrovolts(dbm) / 1e6).toPrecision(3)} V` : `${dbmToMicrovolts(dbm).toPrecision(3)} µV`],
              ['S-meter, HF', sMeter(dbm)],
              ['S-meter, VHF/UHF', sMeter(dbm, true)],
            ]} />
            <div className="src">S9 is defined as −73 dBm (50 µV) below 30 MHz and −93 dBm (5 µV) above, 6 dB per S-unit (IARU Region 1 R.1). Real S-meters are rarely this accurate.</div>
          </>
        ) : <Need />}
      </div>
    </Panel>
  );
}

function Repeater() {
  const [f, setF] = useState<number | null>(146.94);
  const r = ok(f) ? repeaterOffset(f!) : null;
  const [tone, setTone] = useState<number | null>(100);
  const nearest = ok(tone) ? CTCSS_TONES.reduce((a, b) => (Math.abs(b - tone!) < Math.abs(a - tone!) ? b : a)) : null;
  return (
    <Panel title="Repeater offset & tone" code="RF-07" className="m3 l4">
      <div className="col">
        <div className="cm-form">
          <Field label="Repeater output, MHz" hint="the frequency you listen on"><NumInput value={f} onChange={setF} min={0} /></Field>
          <Field label="CTCSS tone, Hz"><NumInput value={tone} onChange={setTone} min={0} /></Field>
        </div>
        {ok(f) && (r ? (
          <Out rows={[
            ['Band', r.band],
            ['Shift', <b key="s" className="ac">{r.shift} {fmtFreq(Math.abs(r.inputMHz - f!))}</b>],
            ['You transmit on', fmtFreq(r.inputMHz)],
            ['Convention', <span key="c" style={{ fontFamily: 'var(--f-ui)' }}>{r.rule}</span>],
          ]} />
        ) : (
          <div className="note">No standard US repeater split covers {fmtFreq(f!)}. Bands with conventions: {REPEATER_SPLITS.map((b) => b.band).join(', ')}.</div>
        ))}
        {nearest !== null && (
          <div className="src">{Math.abs(nearest - tone!) < 0.05 ? `${nearest.toFixed(1)} Hz is a standard CTCSS tone (${CTCSS_TONES.indexOf(nearest) + 1} of ${CTCSS_TONES.length}).` : `${tone} Hz is not a standard tone — the nearest is ${nearest.toFixed(1)} Hz.`}</div>
        )}
        <div className="src">This is the usual convention, not a database lookup: individual repeaters can differ, and the tone is set by each repeater owner. Confirm with your local coordinator or a repeater directory.</div>
      </div>
    </Panel>
  );
}

export function CalcTab() {
  return (
    <div className="deck">
      <Budget />
      <Horizon />
      <Antenna />
      <CoaxCalc />
      <MatchCalc />
      <Levels />
      <Repeater />
      <Panel title="About these calculators" code="RF-00" className="m3 l4">
        <div className="col">
          <div className="note">Everything here is arithmetic done on this device from standard formulas — it works offline and nothing is looked up. Results are planning figures, not measurements.</div>
          <div className="src">Formulas: wavelength c/f · free-space loss 20 log d + 20 log f + 32.45 dB · radio horizon √(2·k·R·h) · Fresnel radius 17.32 √(d₁d₂ / f·D) · SWR = (1+|Γ|)/(1−|Γ|). References: ARRL Antenna Book, ITU-R P.525 and P.526.</div>
        </div>
      </Panel>
    </div>
  );
}
