import { useEffect, useMemo, useState } from 'react';
import { Panel, Gate, Seg, Field, NumInput, LineChart, Legend, Empty, ConfirmBtn, Icon, toast, useBp } from '../../ui';
import { useSource, type Live } from '../../core/data';
import { useSettings } from '../../core/settings';
import { useStore } from '../../core/store';
import { num, pct, dirClass } from '../../core/format';
import { INSTRUMENTS, instrumentById, crypto, cryptoCandles, portfolio, type MarketSnapshot, type CryptoQuote, type Holding } from '../../sources/finance';
import { backtest, type Obs } from '../../core/fin-math';
import { TimingTag, dateTick, type Timing } from './parts';

type Snap = Live<MarketSnapshot>;
const usd = (v: number, d = 2) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${num(Math.abs(v), d)}` : '—');
const COLORS = ['--ac', '--blue', '--ok', '--warn', '--vio', '--crit', '--tx2', '--tx3'];

export interface Quote {
  price: number;
  /** ISO date for end-of-day rows; empty for live rows. */
  date: string;
  timing: Timing;
  name: string;
}
/** Latest price for every keyless instrument: FRED closes (end-of-day) and Coinbase spot (live). */
export function useQuotes(snap: Snap, live: Live<CryptoQuote[]>): Record<string, Quote> {
  return useMemo(() => {
    const out: Record<string, Quote> = {};
    for (const i of INSTRUMENTS) {
      const o = snap.data?.series[i.id]?.obs.at(-1);
      if (o) out[i.id] = { price: o[1], date: o[0], timing: 'eod', name: i.short };
    }
    for (const q of live.data ?? []) out[`CB:${q.symbol}`] = { price: q.price, date: '', timing: 'rt', name: `${q.symbol}-USD` };
    return out;
  }, [snap.data, live.data]);
}

/** Daily closes for each held instrument; crypto history is fetched on demand from Coinbase. */
function useHistories(ids: string[], snap: Snap): Record<string, Obs[]> {
  const [cb, setCb] = useState<Record<string, Obs[]>>({});
  const cryptoIds = ids.filter((id) => id.startsWith('CB:')).sort().join(',');
  useEffect(() => {
    let dead = false;
    const syms = cryptoIds ? cryptoIds.split(',') : [];
    void Promise.all(syms.map(async (id) => {
      const st = await cryptoCandles(id.slice(3), '1Y').ensure();
      return [id, (st.data ?? []).map((c) => [new Date(c.t).toISOString().slice(0, 10), c.c] as Obs)] as const;
    })).then((rows) => !dead && setCb(Object.fromEntries(rows)));
    return () => { dead = true; };
  }, [cryptoIds]);
  return useMemo(() => {
    const out: Record<string, Obs[]> = {};
    for (const id of ids) out[id] = id.startsWith('CB:') ? cb[id] ?? [] : snap.data?.series[id]?.obs ?? [];
    return out;
  }, [ids.join(','), cb, snap.data]);
}

function Donut({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (total <= 0) return null;
  const R = 44, r = 28;
  let a0 = -Math.PI / 2;
  const arcs = parts.filter((p) => p.value > 0).map((p) => {
    const a1 = a0 + (p.value / total) * Math.PI * 2 - 0.0001;
    const pt = (rad: number, ang: number) => `${(50 + rad * Math.cos(ang)).toFixed(2)},${(50 + rad * Math.sin(ang)).toFixed(2)}`;
    const big = a1 - a0 > Math.PI ? 1 : 0;
    const d = `M${pt(R, a0)} A${R},${R} 0 ${big} 1 ${pt(R, a1)} L${pt(r, a1)} A${r},${r} 0 ${big} 0 ${pt(r, a0)} Z`;
    a0 = a1 + 0.0001;
    return <path key={p.label} d={d} fill={`var(${p.color})`}><title>{p.label}: {((p.value / total) * 100).toFixed(1)}%</title></path>;
  });
  return (
    <div className="fin-donut">
      <svg viewBox="0 0 100 100" role="img" aria-label="Allocation by holding">{arcs}</svg>
      <ul>
        {parts.filter((p) => p.value > 0).map((p) => (
          <li key={p.label}><i style={{ background: `var(${p.color})` }} /><span className="grow trunc">{p.label}</span><span className="num">{((p.value / total) * 100).toFixed(1)}%</span></li>
        ))}
      </ul>
    </div>
  );
}

function AddHolding({ quotes, cash }: { quotes: Record<string, Quote>; cash: number }) {
  const s = useSettings();
  const options = [...INSTRUMENTS.filter((i) => i.investable && quotes[i.id]).map((i) => i.id), ...s.cryptos.map((c) => `CB:${c}`).filter((id) => quotes[id])];
  const [picked, setId] = useState('');
  // Quotes arrive after first paint; fall back to the first priced instrument until one is chosen.
  const id = options.includes(picked) ? picked : options[0] ?? '';
  const [amount, setAmount] = useState<number>(1000);
  const q = quotes[id];
  const buy = () => {
    if (!q || !(amount > 0)) return;
    if (amount > cash + 0.005) return toast(`Only ${usd(cash)} of paper cash is available`, true);
    const units = amount / q.price;
    portfolio.set((p) => {
      const cur = p.holdings.find((h) => h.id === id);
      const holdings = cur
        ? p.holdings.map((h) => (h.id === id ? { ...h, units: h.units + units, cost: (h.cost * h.units + amount) / (h.units + units) } : h))
        : [...p.holdings, { id, units, cost: q.price, added: Date.now() }];
      return { ...p, cash: p.cash - amount, holdings };
    });
    toast(`Paper-bought ${num(units, units < 10 ? 4 : 2)} ${q.name} at ${usd(q.price)}`);
  };
  if (!options.length) return <Empty title="No prices loaded yet" />;
  return (
    <div className="col">
      <div className="fin-form">
        <Field label="Instrument">
          <select className="sel" value={id} onChange={(e) => setId(e.target.value)}>
            {options.map((o) => <option key={o} value={o}>{quotes[o].name} — {quotes[o].timing === 'rt' ? 'live' : `close ${quotes[o].date}`}</option>)}
          </select>
        </Field>
        <Field label="Amount to buy ($)"><NumInput value={amount} onChange={(v) => v !== null && setAmount(v)} min={0} step={100} /></Field>
      </div>
      <div className="row between wrap">
        <span className="src">{q ? `≈ ${num(amount / q.price, amount / q.price < 10 ? 4 : 2)} units at ${usd(q.price)} · paper cash ${usd(cash)}` : ''}</span>
        <button className="btn pri" onClick={buy} disabled={!q || !(amount > 0)}>Paper buy</button>
      </div>
      <div className="src">Index and commodity rows are bought at the last published close as if the index itself could be held — a proxy for a fund that tracks it, without that fund's fees or tracking error.</div>
    </div>
  );
}

function Rebalance({ rows, cash, total }: { rows: { h: Holding; q: Quote | undefined; value: number }[]; cash: number; total: number }) {
  const p = useStore(portfolio);
  const tgt = (id: string) => p.targets[id] ?? 0;
  const sum = rows.reduce((a, r) => a + tgt(r.h.id), 0);
  const set = (id: string) => (v: number | null) => portfolio.set((s) => ({ ...s, targets: { ...s.targets, [id]: Math.max(0, v ?? 0) } }));
  const equal = () => portfolio.set((s) => ({ ...s, targets: Object.fromEntries(rows.map((r) => [r.h.id, +(100 / rows.length).toFixed(1)])) }));
  const current = () => portfolio.set((s) => ({ ...s, targets: Object.fromEntries(rows.map((r) => [r.h.id, +((r.value / total) * 100).toFixed(1)])) }));
  return (
    <div className="col">
      <div className="row wrap" style={{ gap: 6 }}>
        <button className="btn sm" onClick={equal}>Equal weights</button>
        <button className="btn sm" onClick={current}>Copy current mix</button>
        <span className={`src ${sum > 100.05 ? 'warn' : ''}`}>targets total {sum.toFixed(1)}% · cash {(100 - sum).toFixed(1)}%</span>
      </div>
      <div className="scroll-x">
        <table className="tbl fin-tbl">
          <thead><tr><th>Holding</th><th className="r">Now</th><th className="r">Target %</th><th className="r">Trade</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const delta = (tgt(r.h.id) / 100) * total - r.value;
              return (
                <tr key={r.h.id}>
                  <td>{r.q?.name ?? r.h.id}</td>
                  <td className="r">{((r.value / total) * 100).toFixed(1)}%</td>
                  <td className="r" style={{ width: 86 }}><NumInput value={tgt(r.h.id)} onChange={set(r.h.id)} min={0} max={100} step={1} /></td>
                  <td className={`r ${Math.abs(delta) < 1 ? 'dim' : delta > 0 ? 'up' : 'down'}`}>{Math.abs(delta) < 1 ? 'hold' : `${delta > 0 ? 'buy' : 'sell'} ${usd(Math.abs(delta), 0)}`}</td>
                </tr>
              );
            })}
            <tr><td>Cash</td><td className="r">{((cash / total) * 100).toFixed(1)}%</td><td className="r">{(100 - sum).toFixed(1)}</td><td className="r dim">{usd(((100 - sum) / 100) * total - cash, 0)}</td></tr>
          </tbody>
        </table>
      </div>
      <div className="src">A what-if: these are the trades that would move today's mix to your targets. Nothing is executed.</div>
    </div>
  );
}

function Backtest({ rows, hist, total }: { rows: { h: Holding; q: Quote | undefined; value: number }[]; hist: Record<string, Obs[]>; total: number }) {
  const p = useStore(portfolio);
  const [reb, setReb] = useState<'0' | '21' | '63'>('0');
  const useTargets = rows.some((r) => (p.targets[r.h.id] ?? 0) > 0);
  const res = useMemo(() => backtest(rows.map((r) => ({ obs: hist[r.h.id] ?? [], weight: useTargets ? p.targets[r.h.id] ?? 0 : r.value / total })), +reb), [rows.map((r) => r.h.id + r.value.toFixed(0)).join(), hist, reb, p.targets]);
  if (!res) return <Empty title="Not enough shared history">A backtest needs at least two dates on which every holding has a price.</Empty>;
  return (
    <div className="col">
      <div className="row between wrap">
        <span className="lbl">{useTargets ? 'Target weights' : 'Current weights'} · rebalance</span>
        <Seg value={reb} onChange={setReb} label="Rebalance frequency" options={[{ v: '0', l: 'Never' }, { v: '21', l: '~Monthly' }, { v: '63', l: '~Quarterly' }]} />
      </div>
      <div className="fin-tiles three">
        <div className="fin-tile"><div className="lbl">Total return</div><div className={`num fin-tile-v ${dirClass(res.totalReturn)}`}>{pct(res.totalReturn * 100)}</div><div className="fin-tile-s">{res.dates[0]} → {res.dates.at(-1)}</div></div>
        <div className="fin-tile"><div className="lbl">Annualised</div><div className="num fin-tile-v">{pct(res.cagr * 100)}</div><div className="fin-tile-s">volatility {(res.vol * 100).toFixed(1)}%</div></div>
        <div className="fin-tile"><div className="lbl">Worst drawdown</div><div className="num fin-tile-v crit">{(res.maxDrawdown * 100).toFixed(1)}%</div><div className="fin-tile-s">{res.rebalances} rebalances</div></div>
      </div>
      <LineChart series={[{ name: 'Portfolio (start = 100)', area: true, points: res.dates.map((d, i) => ({ x: Date.parse(d + 'T00:00:00Z'), y: res.value[i] })) }]} height={170} refs={[{ y: 100 }]} xFormat={(x) => dateTick(x, true)} yFormat={(y) => y.toFixed(0)} ariaLabel="Backtested portfolio value" />
      <div className="note warn">
        Read this as arithmetic on the past, not as evidence of what will happen. It uses only the {res.dates.length} dates all holdings share, ignores fees, taxes, dividends, spreads and the fact that an index cannot be bought directly, and a window this short can make almost any mix look good or bad.
      </div>
    </div>
  );
}

export function Portfolio({ snap }: { snap: Snap }) {
  const bp = useBp();
  const live = useSource(crypto);
  const p = useStore(portfolio);
  const quotes = useQuotes(snap, live);
  const [view, setView] = useState<'hold' | 'mix' | 'plan' | 'test'>('hold');
  const rows = p.holdings.map((h) => ({ h, q: quotes[h.id], value: quotes[h.id] ? h.units * quotes[h.id].price : 0 }));
  const invested = rows.reduce((a, r) => a + r.value, 0);
  const cost = p.holdings.reduce((a, h) => a + h.units * h.cost, 0);
  const total = invested + p.cash;
  const hist = useHistories(p.holdings.map((h) => h.id), snap);
  const history = useMemo(() => {
    if (!rows.length) return [];
    const maps = rows.map((r) => new Map(hist[r.h.id] ?? []));
    const dates = (hist[rows[0].h.id] ?? []).map((o) => o[0]).filter((d) => maps.every((m) => m.has(d)));
    return dates.map((d) => ({ x: Date.parse(d + 'T00:00:00Z'), y: p.cash + rows.reduce((a, r, i) => a + r.h.units * maps[i].get(d)!, 0) }));
  }, [hist, p.cash, rows.map((r) => r.h.id + r.h.units).join()]);
  const sell = (h: Holding) => {
    const q = quotes[h.id];
    if (!q) return toast('No current price for this holding', true);
    portfolio.set((s) => ({ ...s, cash: s.cash + h.units * q.price, holdings: s.holdings.filter((x) => x.id !== h.id) }));
    toast(`Paper-sold ${q.name} for ${usd(h.units * q.price)}`);
  };
  const paper = <span className="tag warn">PAPER</span>;

  const summary = (
    <div className="fin-tiles three">
      <div className="fin-tile"><div className="lbl">Total value</div><div className="num fin-tile-v ac">{usd(total)}</div><div className="fin-tile-s">paper money</div></div>
      <div className="fin-tile"><div className="lbl">Invested</div><div className="num fin-tile-v">{usd(invested)}</div><div className={`fin-tile-s ${dirClass(invested - cost)}`}>{cost ? `${invested - cost >= 0 ? '+' : '−'}${usd(Math.abs(invested - cost))} (${pct(((invested - cost) / cost) * 100)})` : 'nothing held'}</div></div>
      <div className="fin-tile"><div className="lbl">Cash</div><div className="num fin-tile-v">{usd(p.cash)}</div><div className="fin-tile-s">{total ? ((p.cash / total) * 100).toFixed(0) : 0}% of total</div></div>
    </div>
  );
  const holdings = (
    <Panel title="Paper holdings" code="PF-01" className="l7" flush actions={paper}>
      <div className="pad">{summary}</div>
      {rows.length ? (
        <div className="scroll-x">
          <table className="tbl fin-tbl">
            <thead><tr><th>Holding</th><th className="r">Units</th><th className="r">Price</th><th className="r">Value</th><th className="r">P/L</th><th>Timing</th><th aria-label="Sell" /></tr></thead>
            <tbody>
              {rows.map((r) => {
                const pl = r.q ? (r.q.price - r.h.cost) * r.h.units : NaN;
                return (
                  <tr key={r.h.id}>
                    <td>{r.q?.name ?? instrumentById(r.h.id)?.short ?? r.h.id}</td>
                    <td className="r">{num(r.h.units, r.h.units < 10 ? 4 : 2)}</td>
                    <td className="r">{r.q ? usd(r.q.price) : '—'}</td>
                    <td className="r">{r.q ? usd(r.value) : '—'}</td>
                    <td className={`r ${dirClass(pl)}`}>{Number.isFinite(pl) ? `${pl >= 0 ? '+' : '−'}${usd(Math.abs(pl))}` : '—'}</td>
                    <td>{r.q ? <TimingTag k={r.q.timing} label={r.q.timing === 'eod' ? r.q.date : undefined} /> : <TimingTag k="na" />}</td>
                    <td className="r"><button className="ibtn" aria-label={`Sell all ${r.q?.name ?? r.h.id}`} title="Sell all at the current price" onClick={() => sell(r.h)}><Icon name="close" size={12} /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="No holdings yet">You start with $10,000 of paper cash. Buy something below to see how it would have behaved.</Empty>
      )}
      <div className="pad col">
        <AddHolding quotes={quotes} cash={p.cash} />
        <div className="row wrap" style={{ gap: 6 }}>
          <button className="btn sm" onClick={() => (portfolio.set((s) => ({ ...s, cash: s.cash + 10000 })), toast('Added $10,000 of paper cash'))}>Add $10,000 paper cash</button>
          <ConfirmBtn onConfirm={() => (portfolio.reset(), toast('Paper portfolio reset'))}>Reset portfolio</ConfirmBtn>
        </div>
      </div>
    </Panel>
  );
  const mix = (
    <Panel title="Allocation & value" code="PF-02" actions={paper}>
      {total > 0 ? (
        <div className="col">
          <Donut parts={[...rows.map((r, i) => ({ label: r.q?.name ?? r.h.id, value: r.value, color: COLORS[i % (COLORS.length - 1)] })), { label: 'Cash', value: p.cash, color: '--line3' }]} />
          {history.length > 2 ? (
            <>
              <div className="lbl">Value if today's holdings had been held throughout</div>
              <LineChart series={[{ name: 'Value', area: true, points: history }]} height={150} xFormat={(x) => dateTick(x, true)} yFormat={(y) => `$${num(y / 1000, 1)}k`} ariaLabel="Hypothetical portfolio value history" />
              <div className="src">Today's unit counts multiplied by each past daily close, on the {history.length} dates every holding has a price. Hypothetical — not a record of what you owned.</div>
            </>
          ) : rows.length ? <div className="src">Loading price history for the holdings…</div> : null}
        </div>
      ) : <Empty title="Empty portfolio" />}
    </Panel>
  );
  const plan = <Panel title="Rebalance what-if" code="PF-03" actions={paper}>{rows.length ? <Rebalance rows={rows} cash={p.cash} total={total} /> : <Empty title="Nothing to rebalance" />}</Panel>;
  const test = <Panel title="Backtest of the mix" code="PF-04" className="l12" actions={<TimingTag k="eod" label="Historical" />} expandable>{rows.length ? <Gate of={snap}>{() => <Backtest rows={rows} hist={hist} total={invested || 1} />}</Gate> : <Empty title="Add holdings first" />}</Panel>;

  if (bp === 'n') {
    return (
      <div className="deck">
        <Seg value={view} onChange={setView} label="Portfolio view" options={[{ v: 'hold', l: 'Holdings' }, { v: 'mix', l: 'Mix' }, { v: 'plan', l: 'Rebalance' }, { v: 'test', l: 'Backtest' }]} />
        {view === 'hold' ? holdings : view === 'mix' ? mix : view === 'plan' ? plan : test}
        <div className="src">A simulation with paper money, stored only on this device. Nothing here is connected to a broker, an exchange or a real account.</div>
      </div>
    );
  }
  return (
    <div className="deck">
      {holdings}
      <div className="stack l5">{mix}{plan}</div>
      {test}
      <div className="src l12">A simulation with paper money, stored only on this device. Nothing here is connected to a broker, an exchange or a real account.</div>
    </div>
  );
}
