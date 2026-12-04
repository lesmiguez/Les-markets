import { useMemo, useState, type ReactNode } from 'react';
import { Panel, Field, NumInput, Seg, LineChart, Legend, useBp } from '../../ui';
import type { Live } from '../../core/data';
import { go } from '../../core/router';
import { num } from '../../core/format';
import { fxPerUsd, FX_PAIRS, latest, yoy, type MarketSnapshot } from '../../sources/finance';
import * as F from '../../core/fin-math';
import { TimingTag } from './parts';

type Snap = Live<MarketSnapshot>;
const usd = (v: number, d = 0) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${num(Math.abs(v), d)}` : '—');
const pc = (v: number, d = 2) => (Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : '—');

function useNums<T extends Record<string, number>>(init: T): [T, (k: keyof T) => (v: number | null) => void, (p: Partial<T>) => void] {
  const [v, setV] = useState(init);
  return [v, (k) => (x) => x !== null && setV((s) => ({ ...s, [k]: x })), (p) => setV((s) => ({ ...s, ...p }))];
}
function Out({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  return <div className="fin-tile"><div className="lbl">{label}</div><div className={`num fin-tile-v ${tone ?? ''}`}>{value}</div>{sub !== undefined && <div className="fin-tile-s">{sub}</div>}</div>;
}
const Grid = ({ children }: { children: ReactNode }) => <div className="fin-form">{children}</div>;
const Outs = ({ children }: { children: ReactNode }) => <div className="fin-tiles three">{children}</div>;
const Note = ({ children }: { children: ReactNode }) => <div className="fin-method">{children}</div>;

function Growth({ snap }: { snap: Snap }) {
  const infl = yoy(snap.data?.series.CPIAUCSL);
  const [v, set, patch] = useNums({ start: 10000, monthly: 500, rate: 7, years: 30, infl: 2.5, step: 0 });
  const g = useMemo(() => F.compoundGrowth({ start: v.start, monthly: v.monthly, annualRate: v.rate / 100, years: v.years, inflation: v.infl / 100, contributionGrowth: v.step / 100 }), [v]);
  const end = g[g.length - 1];
  const d = F.doublingYears(v.rate / 100);
  return (
    <>
      <Grid>
        <Field label="Starting amount ($)"><NumInput value={v.start} onChange={set('start')} min={0} step={1000} /></Field>
        <Field label="Monthly contribution ($)"><NumInput value={v.monthly} onChange={set('monthly')} min={0} step={50} /></Field>
        <Field label="Annual return (%)"><NumInput value={v.rate} onChange={set('rate')} step={0.5} /></Field>
        <Field label="Years"><NumInput value={v.years} onChange={set('years')} min={1} max={80} step={1} /></Field>
        <Field label="Inflation (%)" hint={infl ? `Latest CPI y/y is ${infl.value.toFixed(1)}% (${infl.date.slice(0, 7)})` : undefined}><NumInput value={v.infl} onChange={set('infl')} step={0.1} /></Field>
        <Field label="Raise contribution each year (%)"><NumInput value={v.step} onChange={set('step')} min={0} step={0.5} /></Field>
      </Grid>
      {infl && <button className="btn sm" onClick={() => patch({ infl: +infl.value.toFixed(1) })}>Use latest CPI ({infl.value.toFixed(1)}%)</button>}
      <Outs>
        <Out label={`Balance after ${v.years} y`} value={usd(end.balance)} tone="ac" sub="nominal dollars" />
        <Out label="In today's money" value={usd(end.real)} sub={`at ${v.infl}% inflation`} />
        <Out label="You put in" value={usd(end.contributed)} sub={`growth ${usd(end.balance - end.contributed)}`} />
        <Out label="Money doubles in" value={`${d.exact.toFixed(1)} y`} sub={`rule of 72: ${d.rule72.toFixed(1)} y`} />
      </Outs>
      <LineChart series={[{ name: 'Balance', color: 'ac', area: true, points: g.map((p) => ({ x: p.year, y: p.balance })) }, { name: "Today's money", color: 'blue', points: g.map((p) => ({ x: p.year, y: p.real })) }, { name: 'Contributed', color: 'dim', dashed: true, points: g.map((p) => ({ x: p.year, y: p.contributed })) }]} height={200} xFormat={(x) => `${x.toFixed(0)}y`} yFormat={(y) => `$${num(y / 1000, 0)}k`} ariaLabel="Projected balance by year" />
      <Legend items={[{ name: 'Balance', color: 'ac' }, { name: "Today's money", color: 'blue' }, { name: 'Contributed', color: 'dim' }]} />
      <Note>Monthly compounding with end-of-month contributions at a constant return. Real markets do not deliver a constant return; this shows the arithmetic, not an expectation.</Note>
    </>
  );
}

function Loan({ snap }: { snap: Snap }) {
  const m30 = latest(snap.data?.series.MORTGAGE30US), m15 = latest(snap.data?.series.MORTGAGE15US);
  const [v, set, patch] = useNums({ amount: 300000, rate: 6.5, years: 30, extra: 0 });
  const base = useMemo(() => F.amortize(v.amount, v.rate / 100, Math.round(v.years * 12)), [v.amount, v.rate, v.years]);
  const a = useMemo(() => (v.extra > 0 ? F.amortize(v.amount, v.rate / 100, Math.round(v.years * 12), v.extra) : base), [v, base]);
  const yearly = useMemo(() => {
    const out: { x: number; bal: number; int: number; pr: number }[] = [];
    for (let y = 0; y * 12 < a.rows.length; y++) {
      const rows = a.rows.slice(y * 12, y * 12 + 12);
      out.push({ x: y + 1, bal: rows[rows.length - 1].balance, int: rows.reduce((s, r) => s + r.interest, 0), pr: rows.reduce((s, r) => s + r.principal, 0) });
    }
    return out;
  }, [a]);
  return (
    <>
      <Grid>
        <Field label="Loan amount ($)"><NumInput value={v.amount} onChange={set('amount')} min={0} step={5000} /></Field>
        <Field label="Interest rate (%)"><NumInput value={v.rate} onChange={set('rate')} min={0} step={0.125} /></Field>
        <Field label="Term (years)"><NumInput value={v.years} onChange={set('years')} min={1} max={50} step={1} /></Field>
        <Field label="Extra principal each month ($)"><NumInput value={v.extra} onChange={set('extra')} min={0} step={50} /></Field>
      </Grid>
      <div className="row wrap" style={{ gap: 6 }}>
        {m30 && <button className="btn sm" onClick={() => patch({ rate: m30.value, years: 30 })}>US 30-year average {m30.value.toFixed(2)}% ({m30.date})</button>}
        {m15 && <button className="btn sm" onClick={() => patch({ rate: m15.value, years: 15 })}>US 15-year average {m15.value.toFixed(2)}%</button>}
      </div>
      <Outs>
        <Out label="Monthly payment" value={usd(base.payment, 2)} tone="ac" sub={v.extra > 0 ? `${usd(base.payment + v.extra, 2)} with extra` : 'principal + interest'} />
        <Out label="Total interest" value={usd(a.totalInterest)} sub={v.extra > 0 ? `saves ${usd(base.totalInterest - a.totalInterest)}` : `${((a.totalInterest / v.amount) * 100).toFixed(0)}% of the loan`} />
        <Out label="Paid off in" value={`${Math.floor(a.months / 12)} y ${a.months % 12} m`} sub={v.extra > 0 ? `${base.months - a.months} months sooner` : `${a.months} payments`} />
      </Outs>
      {a.rows.length ? (
        <>
          <LineChart series={[{ name: 'Balance', color: 'ac', area: true, points: [{ x: 0, y: v.amount }, ...yearly.map((r) => ({ x: r.x, y: r.bal }))] }]} height={150} xFormat={(x) => `${x.toFixed(0)}y`} yFormat={(y) => `$${num(y / 1000, 0)}k`} ariaLabel="Remaining balance by year" />
          <div className="lbl">Each year's payments: interest vs principal</div>
          <LineChart series={[{ name: 'Interest', color: 'warn', points: yearly.map((r) => ({ x: r.x, y: r.int })) }, { name: 'Principal', color: 'ok', points: yearly.map((r) => ({ x: r.x, y: r.pr })) }]} height={120} xFormat={(x) => `${x.toFixed(0)}y`} yFormat={(y) => `$${num(y / 1000, 0)}k`} ariaLabel="Interest and principal paid per year" />
          <Legend items={[{ name: 'Interest', color: 'warn' }, { name: 'Principal', color: 'ok' }]} />
        </>
      ) : <Note>The payment does not cover the interest, so this loan never pays down.</Note>}
      <Note>Fixed-rate, level-payment loan. Taxes, insurance and fees are not included. The rate buttons are Freddie Mac weekly national averages (via FRED), not an offer.</Note>
    </>
  );
}

function Bond({ snap }: { snap: Snap }) {
  const t10 = latest(snap.data?.series.DGS10);
  const [v, set, patch] = useNums({ coupon: 4, ytm: 5, years: 10, face: 100 });
  const b = F.bondPrice({ coupon: v.coupon / 100, ytm: v.ytm / 100, years: v.years, face: v.face });
  const curve = useMemo(() => Array.from({ length: 41 }, (_, i) => {
    const y = Math.max(0.0001, v.ytm / 100 - 0.02 + i * 0.001);
    return { x: y * 100, y: F.bondPrice({ coupon: v.coupon / 100, ytm: y, years: v.years, face: v.face }).price };
  }), [v]);
  const shock = (bp: number) => F.bondPrice({ coupon: v.coupon / 100, ytm: v.ytm / 100 + bp / 1e4, years: v.years, face: v.face }).price - b.price;
  return (
    <>
      <Grid>
        <Field label="Coupon (%)"><NumInput value={v.coupon} onChange={set('coupon')} min={0} step={0.125} /></Field>
        <Field label="Yield to maturity (%)"><NumInput value={v.ytm} onChange={set('ytm')} step={0.05} /></Field>
        <Field label="Years to maturity"><NumInput value={v.years} onChange={set('years')} min={0.5} max={100} step={0.5} /></Field>
        <Field label="Face value"><NumInput value={v.face} onChange={set('face')} min={1} step={100} /></Field>
      </Grid>
      {t10 && <button className="btn sm" onClick={() => patch({ ytm: t10.value, years: 10 })}>Use 10-year Treasury yield {t10.value.toFixed(2)}% ({t10.date})</button>}
      <Outs>
        <Out label="Price" value={b.price.toFixed(3)} tone="ac" sub={b.price > v.face ? 'premium' : b.price < v.face ? 'discount' : 'par'} />
        <Out label="Modified duration" value={`${b.modified.toFixed(2)} y`} sub={`Macaulay ${b.macaulay.toFixed(2)} y`} />
        <Out label="Convexity" value={b.convexity.toFixed(1)} sub={`DV01 ${b.dv01.toFixed(4)}`} />
        <Out label="Yields +100 bp" value={shock(100).toFixed(2)} tone="crit" sub={`−100 bp: +${shock(-100).toFixed(2)}`} />
      </Outs>
      <LineChart series={[{ name: 'Price', color: 'ac', points: curve }]} height={170} mark={v.ytm} refs={[{ y: v.face, label: 'par' }]} xFormat={(x) => `${x.toFixed(1)}%`} yFormat={(y) => y.toFixed(0)} ariaLabel="Bond price as a function of yield" />
      <Note>Semi-annual coupons, priced on a coupon date (no accrued interest). The curve bends: prices rise more when yields fall than they drop when yields rise — that is convexity.</Note>
    </>
  );
}

function TBill({ snap }: { snap: Snap }) {
  const t3 = latest(snap.data?.series.DGS3MO);
  const [mode, setMode] = useState<'disc' | 'price'>('disc');
  const [v, set] = useNums({ days: 91, disc: 4.9, price: 98.77, face: 1000 });
  const t = mode === 'disc' ? F.tbill({ days: v.days, discount: v.disc / 100 }) : F.tbill({ days: v.days, price: v.price });
  return (
    <>
      <Seg value={mode} onChange={setMode} label="Known value" options={[{ v: 'disc', l: 'I know the discount rate' }, { v: 'price', l: 'I know the price' }]} />
      <Grid>
        <Field label="Days to maturity"><NumInput value={v.days} onChange={set('days')} min={1} max={364} step={1} /></Field>
        {mode === 'disc' ? <Field label="Bank discount rate (%)"><NumInput value={v.disc} onChange={set('disc')} step={0.01} /></Field> : <Field label="Price per 100"><NumInput value={v.price} onChange={set('price')} step={0.01} /></Field>}
        <Field label="Face amount ($)"><NumInput value={v.face} onChange={set('face')} min={100} step={100} /></Field>
      </Grid>
      <Outs>
        <Out label="Price per 100" value={t.price.toFixed(4)} tone="ac" sub={`pay ${usd((t.price / 100) * v.face, 2)}`} />
        <Out label="Discount rate" value={pc(t.discount, 3)} sub="360-day basis, on face" />
        <Out label="Investment yield" value={pc(t.bey, 3)} sub="365-day basis, on price" />
        <Out label="Interest earned" value={usd(v.face - (t.price / 100) * v.face, 2)} sub={`over ${v.days} days`} />
      </Outs>
      <Note>Bills are quoted on a bank-discount basis; the investment (bond-equivalent) yield is always higher because it measures the gain against what you paid.{t3 ? ` FRED's 3-month constant-maturity yield was ${t3.value.toFixed(2)}% on ${t3.date}.` : ''}</Note>
    </>
  );
}

function Returns() {
  const [v, set] = useNums({ begin: 10000, end: 18500, years: 6, nominal: 7, infl: 3 });
  const c = F.cagr(v.begin, v.end, v.years), r = F.realRate(v.nominal / 100, v.infl / 100);
  return (
    <>
      <div className="lbl">Growth rate between two values</div>
      <Grid>
        <Field label="Starting value"><NumInput value={v.begin} onChange={set('begin')} min={0} /></Field>
        <Field label="Ending value"><NumInput value={v.end} onChange={set('end')} min={0} /></Field>
        <Field label="Years"><NumInput value={v.years} onChange={set('years')} min={0.1} step={0.5} /></Field>
      </Grid>
      <Outs>
        <Out label="CAGR" value={pc(c)} tone="ac" sub="compound annual growth" />
        <Out label="Total return" value={pc(v.end / v.begin - 1, 1)} sub={`${(v.end / v.begin).toFixed(2)}× the start`} />
        <Out label="Doubling time" value={c > 0 ? `${F.doublingYears(c).exact.toFixed(1)} y` : '—'} sub={c > 0 ? `rule of 72: ${F.doublingYears(c).rule72.toFixed(1)} y` : 'needs growth'} />
      </Outs>
      <div className="lbl" style={{ marginTop: 6 }}>Real return after inflation</div>
      <Grid>
        <Field label="Nominal return (%)"><NumInput value={v.nominal} onChange={set('nominal')} step={0.25} /></Field>
        <Field label="Inflation (%)"><NumInput value={v.infl} onChange={set('infl')} step={0.1} /></Field>
      </Grid>
      <Outs>
        <Out label="Real return" value={pc(r)} tone="ac" sub="Fisher: (1+n)/(1+i) − 1" />
        <Out label="Simple subtraction" value={pc(v.nominal / 100 - v.infl / 100)} sub={`off by ${((v.nominal / 100 - v.infl / 100 - r) * 1e4).toFixed(0)} bp`} />
      </Outs>
    </>
  );
}

function Position() {
  const [v, set] = useNums({ account: 25000, risk: 1, entry: 100, stop: 95, target: 115 });
  const p = F.positionSize({ account: v.account, riskPct: v.risk, entry: v.entry, stop: v.stop, target: v.target });
  return (
    <>
      <Grid>
        <Field label="Account size ($)"><NumInput value={v.account} onChange={set('account')} min={0} step={1000} /></Field>
        <Field label="Risk per trade (%)"><NumInput value={v.risk} onChange={set('risk')} min={0} step={0.25} /></Field>
        <Field label="Entry price"><NumInput value={v.entry} onChange={set('entry')} min={0} /></Field>
        <Field label="Stop price"><NumInput value={v.stop} onChange={set('stop')} min={0} /></Field>
        <Field label="Target price"><NumInput value={v.target} onChange={set('target')} min={0} /></Field>
      </Grid>
      <Outs>
        <Out label="Position size" value={`${num(p.units, p.units < 10 ? 3 : 0)} units`} tone="ac" sub={`${usd(p.notional)} notional`} />
        <Out label="Amount at risk" value={usd(p.riskAmount, 2)} sub={`${usd(p.perUnit, 2)} per unit to the stop`} />
        <Out label="Reward : risk" value={p.rr === null ? '—' : `${p.rr.toFixed(2)} : 1`} tone={p.rr !== null && p.rr < 1 ? 'warn' : ''} sub={p.breakevenWinRate === null ? '' : `break-even win rate ${(p.breakevenWinRate * 100).toFixed(0)}%`} />
        <Out label="Share of account" value={v.account ? pc(p.notional / v.account, 0) : '—'} tone={p.notional > v.account ? 'crit' : ''} sub={p.notional > v.account ? 'exceeds the account — needs leverage' : 'of account deployed'} />
      </Outs>
      <Note>Units = (account × risk %) ÷ |entry − stop|. A stop is not a guarantee: gaps and slippage can make the realised loss larger.</Note>
    </>
  );
}

function Options({ snap }: { snap: Snap }) {
  const t3 = latest(snap.data?.series.DGS3MO), vix = latest(snap.data?.series.VIXCLS), spx = latest(snap.data?.series.SP500);
  const [v, set, patch] = useNums({ spot: 100, strike: 105, days: 45, vol: 25, rate: 4.5, q: 0 });
  const o = F.blackScholes({ spot: v.spot, strike: v.strike, years: v.days / 365, vol: v.vol / 100, rate: v.rate / 100, q: v.q / 100 });
  const payoff = useMemo(() => Array.from({ length: 61 }, (_, i) => {
    const s = v.spot * (0.7 + i * 0.01);
    return { x: s, call: Math.max(0, s - v.strike) - o.call, put: Math.max(0, v.strike - s) - o.put, now: F.blackScholes({ spot: s, strike: v.strike, years: v.days / 365, vol: v.vol / 100, rate: v.rate / 100, q: v.q / 100 }).call - o.call };
  }), [v, o.call, o.put]);
  return (
    <>
      <div className="note warn">A theoretical model, not a quote. Black–Scholes assumes constant volatility, no early exercise and continuous trading; real option prices differ.</div>
      <Grid>
        <Field label="Underlying price"><NumInput value={v.spot} onChange={set('spot')} min={0} /></Field>
        <Field label="Strike"><NumInput value={v.strike} onChange={set('strike')} min={0} /></Field>
        <Field label="Days to expiry"><NumInput value={v.days} onChange={set('days')} min={0} step={1} /></Field>
        <Field label="Volatility (% a year)"><NumInput value={v.vol} onChange={set('vol')} min={0} step={1} /></Field>
        <Field label="Risk-free rate (%)"><NumInput value={v.rate} onChange={set('rate')} step={0.1} /></Field>
        <Field label="Dividend yield (%)"><NumInput value={v.q} onChange={set('q')} min={0} step={0.1} /></Field>
      </Grid>
      <div className="row wrap" style={{ gap: 6 }}>
        {t3 && <button className="btn sm" onClick={() => patch({ rate: t3.value })}>Rate = 3-month Treasury {t3.value.toFixed(2)}%</button>}
        {vix && spx && <button className="btn sm" onClick={() => patch({ spot: +spx.value.toFixed(0), strike: Math.round(spx.value / 50) * 50, vol: vix.value })}>S&amp;P 500 close {num(spx.value, 0)} with VIX {vix.value.toFixed(1)}</button>}
      </div>
      <Outs>
        <Out label="Call value" value={o.call.toFixed(3)} tone="ok" sub={`delta ${o.callDelta.toFixed(3)} · theta ${o.callTheta.toFixed(3)}/day`} />
        <Out label="Put value" value={o.put.toFixed(3)} tone="crit" sub={`delta ${o.putDelta.toFixed(3)} · theta ${o.putTheta.toFixed(3)}/day`} />
        <Out label="Gamma" value={o.gamma.toFixed(4)} sub="delta change per 1.00 move" />
        <Out label="Vega" value={o.vega.toFixed(3)} sub="per 1 vol point" />
        <Out label="Rho (call / put)" value={`${o.callRho.toFixed(3)} / ${o.putRho.toFixed(3)}`} sub="per 1 rate point" />
        <Out label="Break-even at expiry" value={`${(v.strike + o.call).toFixed(2)} / ${(v.strike - o.put).toFixed(2)}`} sub="call / put" />
      </Outs>
      <LineChart series={[{ name: 'Long call at expiry', color: 'ok', points: payoff.map((p) => ({ x: p.x, y: p.call })) }, { name: 'Long put at expiry', color: 'crit', points: payoff.map((p) => ({ x: p.x, y: p.put })) }, { name: 'Call value today', color: 'ac', dashed: true, points: payoff.map((p) => ({ x: p.x, y: p.now })) }]} height={190} mark={v.spot} refs={[{ y: 0 }]} xFormat={(x) => x.toFixed(0)} yFormat={(y) => y.toFixed(1)} ariaLabel="Profit and loss by underlying price" />
      <Legend items={[{ name: 'Long call at expiry', color: 'ok' }, { name: 'Long put at expiry', color: 'crit' }, { name: 'Call P/L today', color: 'ac' }]} />
    </>
  );
}

function Fx({ snap }: { snap: Snap }) {
  const rates = fxPerUsd(snap.data);
  const list = ['USD', ...FX_PAIRS.map((p) => p.ccy).filter((c) => rates[c])];
  const [amt, setAmt] = useState<number>(100);
  const [from, setFrom] = useState('USD');
  const [to, setTo] = useState('EUR');
  const ok = rates[from] && rates[to];
  const out = ok ? (amt / rates[from].rate) * rates[to].rate : NaN;
  const date = [rates[from]?.date, rates[to]?.date].filter(Boolean).sort()[0];
  if (list.length < 2) return <Note>FX reference rates are not in the current snapshot.</Note>;
  return (
    <>
      <Grid>
        <Field label="Amount"><NumInput value={amt} onChange={(x) => x !== null && setAmt(x)} min={0} /></Field>
        <Field label="From"><select className="sel" value={from} onChange={(e) => setFrom(e.target.value)}>{list.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="To"><select className="sel" value={to} onChange={(e) => setTo(e.target.value)}>{list.map((c) => <option key={c}>{c}</option>)}</select></Field>
      </Grid>
      <button className="btn sm" onClick={() => (setFrom(to), setTo(from))}>Swap</button>
      <Outs>
        <Out label={`${num(amt, 2)} ${from} =`} value={`${num(out, out < 10 ? 4 : 2)} ${to}`} tone="ac" sub={ok ? `1 ${from} = ${((1 / rates[from].rate) * rates[to].rate).toFixed(4)} ${to}` : ''} />
      </Outs>
      <div className="scroll-x">
        <table className="tbl fin-tbl">
          <thead><tr><th>Currency</th><th className="r">Per 1 USD</th><th className="r">USD per 1</th><th>As of</th></tr></thead>
          <tbody>{FX_PAIRS.filter((p) => rates[p.ccy]).map((p) => <tr key={p.ccy}><td>{p.ccy} <span className="faint">{p.name}</span></td><td className="r">{rates[p.ccy].rate.toFixed(4)}</td><td className="r">{(1 / rates[p.ccy].rate).toFixed(4)}</td><td className="faint">{rates[p.ccy].date}</td></tr>)}</tbody>
        </table>
      </div>
      <Note>Federal Reserve H.10 noon buying rates via FRED — end-of-day reference rates{date ? ` (oldest used: ${date})` : ''}, published with a lag of several days. A bank or card will apply its own rate and fees.</Note>
    </>
  );
}

function Retire() {
  const [v, set] = useNums({ start: 1000000, spend: 40000, ret: 5, infl: 2.5, years: 35 });
  const r = useMemo(() => F.retirementDrawdown({ start: v.start, annualWithdrawal: v.spend, annualReturn: v.ret / 100, inflation: v.infl / 100, years: v.years }), [v]);
  const bad = useMemo(() => F.retirementDrawdown({ start: v.start, annualWithdrawal: v.spend, annualReturn: v.ret / 100 - 0.02, inflation: v.infl / 100, years: v.years }), [v]);
  return (
    <>
      <Grid>
        <Field label="Starting balance ($)"><NumInput value={v.start} onChange={set('start')} min={0} step={10000} /></Field>
        <Field label="First-year spending ($)"><NumInput value={v.spend} onChange={set('spend')} min={0} step={1000} /></Field>
        <Field label="Annual return (%)"><NumInput value={v.ret} onChange={set('ret')} step={0.25} /></Field>
        <Field label="Inflation (%)"><NumInput value={v.infl} onChange={set('infl')} step={0.1} /></Field>
        <Field label="Years"><NumInput value={v.years} onChange={set('years')} min={1} max={70} step={1} /></Field>
      </Grid>
      <Outs>
        <Out label="Withdrawal rate" value={v.start ? pc(v.spend / v.start, 1) : '—'} tone="ac" sub="first year, of the balance" />
        <Out label="Money lasts" value={r.depletedYear === null ? `${v.years}+ years` : `${r.depletedYear} years`} tone={r.depletedYear === null ? 'ok' : 'crit'} sub={r.depletedYear === null ? `ends with ${usd(r.path[r.path.length - 1].balance)}` : 'runs out'} />
        <Out label="If returns are 2 pt lower" value={bad.depletedYear === null ? `${v.years}+ years` : `${bad.depletedYear} years`} tone={bad.depletedYear === null ? 'ok' : 'warn'} sub={`at ${(v.ret - 2).toFixed(2)}% a year`} />
      </Outs>
      <LineChart series={[{ name: `${v.ret}% return`, color: 'ac', area: true, points: r.path.map((p) => ({ x: p.year, y: p.balance })) }, { name: `${(v.ret - 2).toFixed(1)}% return`, color: 'warn', dashed: true, points: bad.path.map((p) => ({ x: p.year, y: p.balance })) }]} height={190} xFormat={(x) => `${x.toFixed(0)}y`} yFormat={(y) => `$${num(y / 1000, 0)}k`} yDomain={[0, 'auto']} ariaLabel="Balance during retirement" />
      <Legend items={[{ name: `${v.ret}% return`, color: 'ac' }, { name: `${(v.ret - 2).toFixed(1)}% return`, color: 'warn' }]} />
      <Note>Spending rises with inflation each year and is taken at the start of the year; returns are constant. Real returns vary year to year, and a bad early stretch does more damage than this smooth path shows.</Note>
    </>
  );
}

const MODELS = [
  { id: 'growth', label: 'Compound growth', blurb: 'Savings with contributions and inflation', C: Growth },
  { id: 'loan', label: 'Loan & mortgage', blurb: 'Payment, schedule, extra payments', C: Loan },
  { id: 'bond', label: 'Bond pricing', blurb: 'Price, yield, duration, convexity', C: Bond },
  { id: 'tbill', label: 'Treasury bill', blurb: 'Discount rate ↔ price ↔ yield', C: TBill },
  { id: 'returns', label: 'Returns', blurb: 'CAGR, doubling time, real return', C: Returns },
  { id: 'position', label: 'Position size', blurb: 'Risk per trade, reward : risk', C: Position },
  { id: 'options', label: 'Option model', blurb: 'Black–Scholes value and Greeks', C: Options },
  { id: 'fx', label: 'Currency', blurb: 'Convert at Fed reference rates', C: Fx },
  { id: 'retire', label: 'Retirement drawdown', blurb: 'How long savings last', C: Retire },
] as const;

export function Models({ snap, sub }: { snap: Snap; sub: string }) {
  const bp = useBp();
  const cur = MODELS.find((m) => m.id === sub);
  const pick = (id: string) => go(`finance/models/${id}`, true);
  const list = (
    <div className="list">
      {MODELS.map((m) => (
        <button key={m.id} className={`li ${cur?.id === m.id ? 'sel' : ''}`} onClick={() => pick(m.id)}>
          <span className="grow"><div className="t">{m.label}</div><div className="fin-tile-s">{m.blurb}</div></span>
        </button>
      ))}
    </div>
  );
  const active = cur ?? MODELS[0];
  const body = (
    <Panel title={active.label} code="MD-02" className="m4 l8" actions={<TimingTag k="na" label="Calculator" />}>
      <div className="col fin-model"><active.C snap={snap} /></div>
    </Panel>
  );
  if (bp === 'n') {
    // Closed phone: a launcher list, then one calculator per screen with a back control.
    if (!cur) return <div className="deck"><Panel title="Calculators & models" code="MD-01" flush>{list}</Panel><div className="src">Everything here is computed on this device. Where a button offers a live figure, it comes from the FRED snapshot and shows its date.</div></div>;
    return (
      <div className="deck">
        <button className="btn sm" style={{ justifySelf: 'start' }} onClick={() => go('finance/models', true)}>‹ All calculators</button>
        {body}
      </div>
    );
  }
  return (
    <div className="deck">
      <Panel title="Calculators & models" code="MD-01" className="m2 l4" flush>{list}</Panel>
      {body}
    </div>
  );
}
