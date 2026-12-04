import { Fragment, useMemo, useState } from 'react';
import { Panel, Gate, Seg, LineChart, Legend, Empty, useBp } from '../../ui';
import type { Live } from '../../core/data';
import { DASH } from '../../core/format';
import { INSTRUMENTS, instrumentById, latest, yoy, type Instrument, type MarketSnapshot, type Series } from '../../sources/finance';
import { alignedChanges, correlation, drawdowns, periodChange, rebase, type PerfPeriod } from '../../core/fin-math';
import { TimingTag, fmtValue, dateTick, isoDaysAgo } from './parts';

type Snap = Live<MarketSnapshot>;
const PERIODS: PerfPeriod[] = ['1D', '1W', '1M', '3M', 'YTD', '1Y'];
const PALETTE = ['ac', 'blue', 'ok', 'warn', 'vio', 'crit', 'dim'];

/** Diverging cell colour: green/red tint scaled by magnitude against a full-scale value. */
function tint(v: number | null, full: number, invert = false): React.CSSProperties {
  if (v === null || !Number.isFinite(v)) return { color: 'var(--tx3)' };
  const a = Math.min(1, Math.abs(v) / full);
  const up = invert ? v < 0 : v > 0;
  return { background: `color-mix(in srgb, var(${up ? '--ok' : '--crit'}) ${Math.round(a * 62)}%, transparent)`, color: a > 0.55 ? 'var(--tx0)' : 'var(--tx1)' };
}

function cell(i: Instrument, s: Series | undefined, p: PerfPeriod): { text: string; v: number | null; full: number } {
  if (!s) return { text: DASH, v: null, full: 1 };
  // Monthly series cannot express a 1-day or 1-week change.
  if (s.freq !== 'D' && (p === '1D' || p === '1W')) return { text: '·', v: null, full: 1 };
  const v = periodChange(s.obs, p, i.mode);
  if (v === null) return { text: DASH, v: null, full: 1 };
  const scale = { '1D': 1, '1W': 2, '1M': 4, '3M': 7, YTD: 12, '1Y': 15 }[p];
  if (i.mode === 'diff') return { text: `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)}`, v, full: (scale * 8) / 100 };
  return { text: `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}`, v, full: scale / 100 };
}

function Heatmap({ S, picked, toggle }: { S: Record<string, Series>; picked: string[]; toggle: (id: string) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, Instrument[]>();
    for (const i of INSTRUMENTS) if (S[i.id]) m.set(i.cls, [...(m.get(i.cls) ?? []), i]);
    return [...m];
  }, [S]);
  return (
    <div className="scroll-x">
      <table className="tbl fin-tbl fin-heat">
        <thead>
          <tr><th>Instrument</th><th className="r">Last</th>{PERIODS.map((p) => <th key={p} className="r">{p}</th>)}</tr>
        </thead>
        <tbody>
          {groups.map(([cls, list]) => (
            <Fragment key={cls}>
              <tr className="fin-grp"><td colSpan={2 + PERIODS.length}>{cls}{list[0].mode === 'diff' ? ' — change in basis points' : ' — change in percent'}</td></tr>
              {list.map((i) => (
                <tr key={i.id} className={`click ${picked.includes(i.id) ? 'sel' : ''}`} onClick={() => toggle(i.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && toggle(i.id)} title={S[i.id].name}>
                  <td className="fin-name">{i.short}</td>
                  <td className="r">{fmtValue(S[i.id], latest(S[i.id])?.value)}</td>
                  {PERIODS.map((p) => {
                    const c = cell(i, S[i.id], p);
                    // For spreads and volatility a rise is the risk-off direction.
                    return <td key={p} className="r fin-hc" style={tint(c.v, c.full, i.cls === 'Credit' || i.cls === 'Volatility')}>{c.text}</td>;
                  })}
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const C_RANGES = [{ v: '1M', d: 31 }, { v: '3M', d: 92 }, { v: '6M', d: 183 }, { v: '1Y', d: 366 }, { v: '2Y', d: 740 }] as const;

function Compare({ S, picked, toggle }: { S: Record<string, Series>; picked: string[]; toggle: (id: string) => void }) {
  const [range, setRange] = useState<string>('6M');
  const days = C_RANGES.find((r) => r.v === range)!.d;
  const usable = picked.filter((id) => S[id] && instrumentById(id)?.mode === 'pct');
  const lines = useMemo(() => {
    const ref = usable.map((id) => S[id].obs.at(-1)![0]).sort().at(-1);
    if (!ref) return [];
    const from = isoDaysAgo(ref, days);
    return usable.map((id, k) => {
      const r = rebase(S[id].obs, from);
      return { id, name: instrumentById(id)!.short, color: PALETTE[k % PALETTE.length], last: r.at(-1)?.[1] ?? null, points: r.map(([d, v]) => ({ x: Date.parse(d + 'T00:00:00Z'), y: v })) };
    });
  }, [S, usable.join(','), days]);
  const options = INSTRUMENTS.filter((i) => i.mode === 'pct' && S[i.id]);
  return (
    <div className="col">
      <div className="chips">
        {options.map((i) => (
          <button key={i.id} className={`chip ${picked.includes(i.id) ? 'on' : ''}`} aria-pressed={picked.includes(i.id)} onClick={() => toggle(i.id)}>{i.short}</button>
        ))}
      </div>
      <div className="row between wrap">
        <span className="lbl">Rebased to 100 at the start of the window</span>
        <Seg value={range} options={C_RANGES.map((r) => r.v as string)} onChange={setRange} label="Window" />
      </div>
      {lines.length ? (
        <>
          <LineChart series={lines} height={230} xFormat={(x) => dateTick(x, days > 400)} yFormat={(y) => y.toFixed(0)} refs={[{ y: 100 }]} ariaLabel="Relative performance, rebased to 100" />
          <Legend items={lines.map((l) => ({ name: `${l.name} ${l.last === null ? '' : (l.last - 100 >= 0 ? '+' : '') + (l.last - 100).toFixed(1) + '%'}`, color: l.color }))} />
        </>
      ) : (
        <Empty title="Nothing selected">Pick two or more instruments above.</Empty>
      )}
      <div className="src">Price-like series only; yields and spreads are excluded because rebasing a rate is not a return. End-of-day values from FRED.</div>
    </div>
  );
}

const WINDOWS = [{ v: '30', l: '30d' }, { v: '60', l: '60d' }, { v: '120', l: '120d' }, { v: '250', l: '250d' }] as const;
const CORR_DEFAULT = ['SP500', 'NASDAQ100', 'VIXCLS', 'DGS10', 'DFII10', 'BAMLH0A0HYM2', 'DCOILWTICO', 'DHHNGSP', 'DTWEXBGS', 'DEXUSEU', 'DEXJPUS'];

function Correlation({ S }: { S: Record<string, Series> }) {
  const [win, setWin] = useState<string>('60');
  const [hot, setHot] = useState<[number, number] | null>(null);
  const ids = CORR_DEFAULT.filter((id) => S[id]?.freq === 'D');
  const m = useMemo(() => ids.map((a) => ids.map((b) => {
    if (a === b) return { r: 1, n: 0 };
    const c = alignedChanges(S[a].obs, S[b].obs, instrumentById(a)!.mode, instrumentById(b)!.mode, +win);
    return { r: correlation(c.x, c.y), n: c.x.length };
  })), [S, win]);
  const h = hot ? { a: instrumentById(ids[hot[0]])!, b: instrumentById(ids[hot[1]])!, ...m[hot[0]][hot[1]] } : null;
  const word = (r: number) => (Math.abs(r) < 0.2 ? 'no meaningful relationship' : `${Math.abs(r) < 0.5 ? 'weak' : Math.abs(r) < 0.75 ? 'moderate' : 'strong'} ${r > 0 ? 'positive' : 'negative'} relationship`);
  return (
    <div className="col">
      <div className="row between wrap">
        <span className="lbl">Correlation of daily changes</span>
        <Seg value={win} options={WINDOWS} onChange={setWin} label="Rolling window" />
      </div>
      <div className="scroll-x">
        <div className="fin-corr" style={{ gridTemplateColumns: `72px repeat(${ids.length}, minmax(30px, 1fr))` }} role="table" aria-label="Correlation matrix">
          <span />
          {ids.map((id) => <span key={id} className="fin-corr-h" title={S[id].name}>{instrumentById(id)!.short.replace(/ .*/, '').slice(0, 5)}</span>)}
          {ids.map((a, i) => (
            <Fragment key={a}>
              <span className="fin-corr-r" title={S[a].name}>{instrumentById(a)!.short}</span>
              {ids.map((b, j) => {
                const r = m[i][j].r;
                return (
                  <button key={a + b} className={`fin-corr-c ${hot && hot[0] === i && hot[1] === j ? 'on' : ''}`} style={i === j ? { color: 'var(--tx3)' } : tint(Number.isFinite(r) ? r : null, 1)} onClick={() => setHot(i === j ? null : [i, j])} aria-label={`${a} vs ${b}: ${Number.isFinite(r) ? r.toFixed(2) : 'n/a'}`}>
                    {i === j ? '—' : Number.isFinite(r) ? (r * 100).toFixed(0) : '·'}
                  </button>
                );
              })}
            </Fragment>
          ))}
        </div>
      </div>
      <div className="fin-method">
        {h
          ? <><b>{h.a.short} vs {h.b.short}:</b> ρ = {Number.isFinite(h.r) ? h.r.toFixed(2) : 'n/a'} over {h.n} shared sessions — {Number.isFinite(h.r) ? word(h.r) : 'not enough overlapping data'}.</>
          : 'Tap a cell for the pair. Cells show ρ × 100: green moves together, red moves opposite.'}
      </div>
      <div className="src">Pearson correlation of day-over-day changes (percent for prices, points for yields and spreads) on the dates both series have. Correlation describes the window only; it is not a forecast.</div>
    </div>
  );
}

function Drawdown({ S }: { S: Record<string, Series> }) {
  const options = INSTRUMENTS.filter((i) => i.investable && S[i.id]);
  const [id, setId] = useState('SP500');
  const s = S[id] ?? S[options[0]?.id];
  const dd = useMemo(() => (s ? drawdowns(s.obs) : null), [s]);
  if (!s || !dd) return <Empty title="No series" />;
  return (
    <div className="col">
      <select className="sel" value={s.id} onChange={(e) => setId(e.target.value)} aria-label="Instrument">
        {options.map((i) => <option key={i.id} value={i.id}>{S[i.id].name}</option>)}
      </select>
      <div className="fin-tiles three">
        <div className="fin-tile"><div className="lbl">Now vs peak</div><div className={`num fin-tile-v ${dd.current < -0.0005 ? 'crit' : 'ok'}`}>{(dd.current * 100).toFixed(1)}%</div><div className="fin-tile-s">peak {dd.peakDate}</div></div>
        <div className="fin-tile"><div className="lbl">Deepest in window</div><div className="num fin-tile-v crit">{(dd.max * 100).toFixed(1)}%</div><div className="fin-tile-s">{dd.maxDate || 'none'}</div></div>
        <div className="fin-tile"><div className="lbl">Window</div><div className="num fin-tile-v">{s.obs.length}</div><div className="fin-tile-s">obs from {s.obs[0][0]}</div></div>
      </div>
      <LineChart series={[{ name: 'Drawdown', color: 'crit', area: true, points: dd.series.map(([d, v]) => ({ x: Date.parse(d + 'T00:00:00Z'), y: v * 100 })) }]} height={170} xFormat={(x) => dateTick(x, true)} yFormat={(y) => `${y.toFixed(0)}%`} yDomain={['auto', 0]} ariaLabel={`${s.name} drawdown from prior peak`} />
      <div className="src">Decline from the highest close seen so far inside the snapshot window ({s.obs[0][0]} onward). Earlier peaks are outside the data and are not counted.</div>
    </div>
  );
}

export function Analytics({ snap }: { snap: Snap }) {
  const bp = useBp();
  const [view, setView] = useState<'heat' | 'compare' | 'corr' | 'dd'>('heat');
  const [picked, setPicked] = useState<string[]>(['SP500', 'NASDAQ100', 'DCOILWTICO', 'DTWEXBGS']);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(-7)));
  const S = snap.data?.series ?? {};
  const tag = <TimingTag k="eod" />;
  const heat = (
    <Panel title="Cross-asset performance" code="AN-01" of={snap} className="l7" flush actions={tag} expandable>
      <Gate of={snap}>{() => <Heatmap S={S} picked={picked} toggle={toggle} />}</Gate>
      <div className="pad"><div className="src">Tap a row to add it to the comparison. “·” means the series is monthly, so short periods do not apply. Colour scale widens with the period.</div></div>
    </Panel>
  );
  const compare = <Panel title="Relative strength" code="AN-02" of={snap} actions={tag} expandable><Gate of={snap}>{() => <Compare S={S} picked={picked} toggle={toggle} />}</Gate></Panel>;
  const corr = <Panel title="Correlation matrix" code="AN-03" of={snap} className="l12" actions={tag} expandable><Gate of={snap}>{() => <Correlation S={S} />}</Gate></Panel>;
  const dd = <Panel title="Drawdown" code="AN-04" of={snap} actions={tag}><Gate of={snap}>{() => <Drawdown S={S} />}</Gate></Panel>;
  if (bp === 'n') {
    // One instrument per screen on a closed phone; a thumb-reach switcher picks it.
    return (
      <div className="deck">
        <Seg value={view} onChange={setView} label="Analytics view" options={[{ v: 'heat', l: 'Heat' }, { v: 'compare', l: 'Compare' }, { v: 'corr', l: 'Corr' }, { v: 'dd', l: 'Drawdown' }]} />
        {view === 'heat' ? heat : view === 'compare' ? compare : view === 'corr' ? corr : dd}
      </div>
    );
  }
  return (
    <div className="deck">
      {heat}
      <div className="stack l5">{compare}{dd}</div>
      {corr}
    </div>
  );
}

// ── Macro regime (rule-based) ────────────────────────────────

interface Reading {
  area: string;
  state: string;
  tone: 'ok' | 'warn' | 'crit' | 'blue' | '';
  evidence: string;
  rule: string;
}

function yoyAt(s: Series | undefined, back: number): number | null {
  if (!s) return null;
  const step = s.freq === 'Q' ? 4 : 12;
  const i = s.obs.length - 1 - back;
  const base = s.obs[i - step]?.[1];
  return i >= 0 && base ? ((s.obs[i][1] - base) / base) * 100 : null;
}

/** Each line is one published series compared with a fixed threshold; the thresholds are stated. */
export function regimeReadings(snap: MarketSnapshot): Reading[] {
  const S = snap.series;
  const out: Reading[] = [];
  const f = (v: number, d = 1) => v.toFixed(d);
  const un = S.UNRATE?.obs.map((o) => o[1]) ?? [];
  if (un.length >= 15) {
    const avg3 = (un.at(-1)! + un.at(-2)! + un.at(-3)!) / 3;
    const lows: number[] = [];
    for (let i = 2; i < un.length; i++) lows.push((un[i] + un[i - 1] + un[i - 2]) / 3);
    const low12 = Math.min(...lows.slice(-13, -1));
    const gap = avg3 - low12;
    out.push({ area: 'Labour', state: gap >= 0.5 ? 'Deteriorating' : gap >= 0.3 ? 'Softening' : 'Stable', tone: gap >= 0.5 ? 'crit' : gap >= 0.3 ? 'warn' : 'ok', evidence: `Unemployment 3-mo avg ${f(avg3, 2)}% is ${f(gap, 2)} pt above its 12-month low`, rule: 'Sahm-style gap: ≥ 0.50 pt deteriorating, ≥ 0.30 pt softening, otherwise stable.' });
  }
  const gdp = latest(S.A191RL1Q225SBEA);
  if (gdp) out.push({ area: 'Growth', state: gdp.value < 0 ? 'Contracting' : gdp.value < 1 ? 'Stalling' : gdp.value < 3 ? 'Expanding' : 'Strong', tone: gdp.value < 0 ? 'crit' : gdp.value < 1 ? 'warn' : 'ok', evidence: `Real GDP ${gdp.value >= 0 ? '+' : ''}${f(gdp.value)}% annualised (${gdp.date.slice(0, 7)})`, rule: 'Latest quarterly real GDP growth: < 0 contracting, < 1 stalling, < 3 expanding, otherwise strong.' });
  const core = yoy(S.PCEPILFE), coreAgo = yoyAt(S.PCEPILFE, 6);
  if (core) {
    const d = coreAgo === null ? 0 : core.value - coreAgo;
    out.push({ area: 'Inflation', state: `${core.value > 3 ? 'High' : core.value > 2.3 ? 'Above target' : core.value >= 1.7 ? 'Near target' : 'Below target'}${Math.abs(d) >= 0.2 ? (d > 0 ? ', rising' : ', falling') : ''}`, tone: core.value > 3 ? 'crit' : core.value > 2.3 ? 'warn' : 'ok', evidence: `Core PCE ${f(core.value)}% y/y${coreAgo === null ? '' : ` vs ${f(coreAgo)}% six months earlier`}`, rule: 'Core PCE y/y against the Fed’s 2% goal: > 3 high, > 2.3 above target, 1.7–2.3 near target. “Rising/falling” needs a 0.2 pt move in six months.' });
  }
  const ff = latest(S.DFF) ?? latest(S.FEDFUNDS);
  if (ff && core) {
    const real = ff.value - core.value;
    out.push({ area: 'Policy', state: real > 1.5 ? 'Restrictive' : real > 0.5 ? 'Mildly restrictive' : real > -0.5 ? 'Neutral' : 'Accommodative', tone: real > 1.5 ? 'warn' : real > -0.5 ? '' : 'blue', evidence: `Fed funds ${f(ff.value, 2)}% − core PCE ${f(core.value)}% = real policy rate ${real >= 0 ? '+' : ''}${f(real)}%`, rule: 'Effective fed funds minus core PCE y/y: > 1.5 restrictive, > 0.5 mildly restrictive, within ±0.5 neutral, below accommodative.' });
  }
  const s3 = latest(S.T10Y3M), s2 = latest(S.T10Y2Y);
  if (s3 || s2) {
    const inv = [s3 && s3.value < 0 ? '10Y−3M' : null, s2 && s2.value < 0 ? '10Y−2Y' : null].filter(Boolean);
    out.push({ area: 'Yield curve', state: inv.length === 2 ? 'Inverted' : inv.length ? `Partly inverted (${inv[0]})` : 'Positive slope', tone: inv.length === 2 ? 'crit' : inv.length ? 'warn' : 'ok', evidence: `10Y−3M ${s3 ? (s3.value * 100).toFixed(0) + ' bp' : 'n/a'} · 10Y−2Y ${s2 ? (s2.value * 100).toFixed(0) + ' bp' : 'n/a'}`, rule: 'Sign of the two standard Treasury spreads. An inverted curve has preceded past US recessions, with long and variable lags.' });
  }
  const hy = S.BAMLH0A0HYM2?.obs.map((o) => o[1]) ?? [];
  if (hy.length > 120) {
    const v = hy.at(-1)!;
    const p = (hy.filter((x) => x <= v).length / hy.length) * 100;
    out.push({ area: 'Credit', state: p > 85 ? 'Wide for this window' : p > 60 ? 'Above typical' : 'Calm', tone: p > 85 ? 'warn' : p > 60 ? 'warn' : 'ok', evidence: `High-yield spread ${f(v, 2)}% — ${f(p, 0)}th percentile of the last ${hy.length} sessions`, rule: 'Percentile of the ICE BofA high-yield spread within the snapshot window: above 85 is wide for this window, above 60 above typical, otherwise calm. It is relative to the last two years only, not to history.' });
  }
  const bs = S.WALCL?.obs ?? [];
  if (bs.length > 14) {
    const ch = (bs.at(-1)![1] / bs.at(-14)![1] - 1) * 100;
    out.push({ area: 'Fed balance sheet', state: ch > 0.5 ? 'Expanding' : ch < -0.5 ? 'Shrinking' : 'Flat', tone: ch > 0.5 ? 'blue' : '', evidence: `Total assets $${(bs.at(-1)![1] / 1e6).toFixed(2)} tn, ${ch >= 0 ? '+' : ''}${f(ch)}% over 13 weeks`, rule: '13-week change in Federal Reserve total assets: beyond ±0.5% counts as expanding or shrinking.' });
  }
  return out;
}

export function Regime({ snap }: { snap: Snap }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Panel title="Macro regime — rule-based summary" code="MC-00" of={snap} className="l12" actions={<TimingTag k="eod" label="Periodic" />}>
      <Gate of={snap}>
        {(d) => {
          const rows = regimeReadings(d);
          if (!rows.length) return <Empty title="Not enough series" />;
          return (
            <div className="fin-regime">
              {rows.map((r) => (
                <button key={r.area} className={open === r.area ? 'on' : ''} onClick={() => setOpen(open === r.area ? null : r.area)} aria-expanded={open === r.area}>
                  <span className="lbl">{r.area}</span>
                  <b className={r.tone}>{r.state}</b>
                  <span className="fin-tile-s">{r.evidence}</span>
                  {open === r.area && <span className="fin-method">{r.rule}</span>}
                </button>
              ))}
            </div>
          );
        }}
      </Gate>
      <div className="src" style={{ marginTop: 8 }}>Each line compares one published series with a fixed threshold — tap a line to read the rule. This is a description of the latest data, not a forecast or advice.</div>
    </Panel>
  );
}
