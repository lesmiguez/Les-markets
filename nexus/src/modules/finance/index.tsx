import { useEffect, useMemo, useState } from 'react';
import './finance.css';
import { Panel, Gate, Src, Seg, Sheet, Icon, Empty, toast, useNow, LineChart, Legend, Spark, Gauge, ConfirmBtn, Fresh } from '../../ui';
import { useSource, getJSON, type Live } from '../../core/data';
import { go } from '../../core/router';
import { useSettings, patchSettings } from '../../core/settings';
import { useStore, uid } from '../../core/store';
import { price, pct, signed, num, compact, dirClass, rel, stamp, countdown, DASH } from '../../core/format';
import { snapshot, latest, yoy, sentiment, usSession, crypto, cryptoCandles, watchlists, equities, equityHistory, earnings, type MarketSnapshot, type Series, type Range, type CryptoQuote, type EquityBoard } from '../../sources/finance';
import { Board } from './board';
import { Analytics, Regime } from './analytics';
import { CurveLab, TreasuryDebt } from './curve';
import { DepthPanel, TapePanel, IndicatorPanel } from './depth';
import { Models } from './models';
import { Portfolio } from './portfolio';
import { Schedule } from './sched';
import { TimingTag, TimingLegend, SeriesChart, SeriesTable, CandleChart, Tile, fmtValue, fmtChange, valueAt, isoDaysAgo, yoySeries, diffSeries, periodLabel, dateTick, type Timing } from './parts';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'watch', label: 'Board' },
  { id: 'analytics', label: 'Analytics' },
  { id: 'rates', label: 'Rates' },
  { id: 'cmdty', label: 'Commodities' },
  { id: 'crypto', label: 'Crypto' },
  { id: 'macro', label: 'Macro' },
  { id: 'cal', label: 'Calendar' },
  { id: 'models', label: 'Models' },
  { id: 'portfolio', label: 'Paper portfolio' },
] as const;
type TabId = (typeof TABS)[number]['id'];

type Snap = Live<MarketSnapshot>;

/** The snapshot file is static; warn when the job has not run recently. */
function SnapshotAge({ snap }: { snap: Snap }) {
  if (!snap.data) return null;
  const age = Date.now() - snap.data.generated;
  return (
    <div className={`src ${age > 3 * 86400_000 ? 'warn' : ''}`}>
      SNAPSHOT BUILT {stamp(snap.data.generated)} ({rel(snap.data.generated)})
      {age > 3 * 86400_000 && ' — the snapshot job has not run for several days'}
      {snap.data.errors?.length ? ` · ${snap.data.errors.length} series kept from an earlier run` : ''}
    </div>
  );
}

// ── Overview ─────────────────────────────────────────────────

function SessionBanner() {
  const now = useNow(1000);
  const s = usSession(now);
  const cls = s.state === 'open' ? 'ok' : s.state === 'closed' ? 'faint' : 'blue';
  return (
    <div className="fin-session">
      <span className={`fin-lamp ${cls}`} aria-hidden="true" />
      <div className="grow">
        <div className="row" style={{ gap: 8 }}>
          <b className={cls === 'faint' ? '' : cls}>US EQUITIES — {s.label.toUpperCase()}</b>
          <span className="tag">NYSE / NASDAQ</span>
        </div>
        <div className="src">Computed on-device from exchange calendar rules (09:30–16:00 ET, weekends, scheduled holidays). Early closes and unscheduled halts are not modelled.</div>
      </div>
      <div className="right">
        <div className="lbl">{s.nextLabel}</div>
        <div className="num fin-big">{countdown(s.next, now).replace(/^T-/, '')}</div>
        <div className="src">{stamp(s.next, 'America/New_York')} ET</div>
      </div>
    </div>
  );
}

function SentimentPanel({ snap }: { snap: Snap }) {
  const [open, setOpen] = useState(false);
  const s = useMemo(() => sentiment(snap.data), [snap.data]);
  return (
    <Panel title="Risk appetite" code="FIN-03" of={snap} actions={<TimingTag k="eod" />}>
      <Gate of={snap}>
        {() =>
          !s ? (
            <Empty title="Insufficient history">The composite needs VIX, S&amp;P 500 or high-yield spread history in the snapshot.</Empty>
          ) : (
            <div className="col">
              <div className="row" style={{ gap: 14, alignItems: 'center' }}>
                <Gauge value={s.score} color={s.score < 45 ? 'crit' : s.score > 55 ? 'ok' : 'blue'} size={104}>
                  <div>
                    <div className="num" style={{ fontSize: 24 }}>{s.score.toFixed(0)}</div>
                    <div className="lbl">/ 100</div>
                  </div>
                </Gauge>
                <div className="grow">
                  <div className="fin-big">{s.label}</div>
                  <div className="src">0 = fear · 100 = greed · equal-weight mean of {s.parts.length} components · market data as of {s.asOf}</div>
                </div>
              </div>
              <div className="fin-parts">
                {s.parts.map((p) => (
                  <div key={p.id}>
                    <div className="row between">
                      <span className="lbl">{p.label}</span>
                      <span className="num">{p.score.toFixed(0)}</span>
                    </div>
                    <div className="meter"><i style={{ width: `${p.score}%`, background: p.score < 45 ? 'var(--crit)' : p.score > 55 ? 'var(--ok)' : 'var(--blue)' }} /></div>
                    <div className="src">{p.reading}</div>
                    {open && <div className="fin-method">{p.method}</div>}
                  </div>
                ))}
              </div>
              <button className="btn sm" onClick={() => setOpen((v) => !v)} aria-expanded={open}>{open ? 'Hide methodology' : 'Show methodology'}</button>
              <div className="note">This is NEXUS’s own composite computed from FRED series. It is not the CNN Fear &amp; Greed Index or any third-party product, and it is not investment advice.</div>
            </div>
          )
        }
      </Gate>
    </Panel>
  );
}

function MiniCrypto({ live }: { live: Live<CryptoQuote[]> }) {
  return (
    <Panel title="Crypto spot" code="FIN-05" of={live} actions={<TimingTag k="rt" />} flush>
      <Gate of={live}>
        {(d) => (
          <table className="tbl fin-tbl">
            <tbody>
              {d.slice(0, 5).map((q) => (
                <tr key={q.symbol} className="click" onClick={() => go(`finance/crypto`)}>
                  <td>{q.symbol}-USD</td>
                  <td className="r">{price(q.price)}</td>
                  <td className={`r ${dirClass(q.pct24h)}`}>{pct(q.pct24h)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Gate>
    </Panel>
  );
}

function Overview({ snap }: { snap: Snap }) {
  const [sel, setSel] = useState('SP500');
  const cq = useSource(crypto);
  const S = snap.data?.series ?? {};
  const key = (id: string, label: string, tab: TabId) => {
    const s = S[id];
    const p = latest(s);
    const c = fmtChange(s, p);
    return <Tile key={id} label={label} value={fmtValue(s, p?.value)} cls="" sub={<><span className={c.cls}>{c.text}</span> · {p ? p.date.slice(5) : 'no data'}</>} onClick={() => go(`finance/${tab}`)} />;
  };
  return (
    <div className="deck">
      <div className="l12"><SessionBanner /></div>
      <Panel title="Major indices" code="FIN-01" of={snap} className="m6 l7" flush actions={<TimingTag k="eod" />}>
        <Gate of={snap}>
          {() => (
            <>
              <SeriesTable rows={[S.SP500, S.NASDAQCOM, S.DJIA, S.VIXCLS]} selected={sel} onSelect={setSel} nameWidth={150} />
              <div className="pad">
                <SeriesChart key={sel} s={S[sel]} color={sel === 'VIXCLS' ? 'warn' : 'ac'} />
                <div className="src">Index levels are daily closes republished by FRED (S&amp;P Dow Jones Indices, Nasdaq, CBOE). Intraday index values are not available without a licensed feed.</div>
              </div>
            </>
          )}
        </Gate>
      </Panel>
      <div className="stack m6 l5">
        <SentimentPanel snap={snap} />
        <Panel title="Key levels" code="FIN-04" of={snap} actions={<TimingTag k="eod" />}>
          <Gate of={snap}>
            {() => (
              <div className="fin-tiles">
                {key('DGS2', 'UST 2Y', 'rates')}
                {key('DGS10', 'UST 10Y', 'rates')}
                {key('T10Y2Y', '10Y − 2Y', 'rates')}
                {key('DFF', 'Fed funds', 'rates')}
                {key('DCOILWTICO', 'WTI crude', 'cmdty')}
                {key('DHHNGSP', 'Henry Hub', 'cmdty')}
                {key('DTWEXBGS', 'Dollar index', 'cmdty')}
                {key('BAMLH0A0HYM2', 'HY spread', 'rates')}
              </div>
            )}
          </Gate>
        </Panel>
        <MiniCrypto live={cq} />
      </div>
      <Panel title="Data timing classes" code="FIN-00" className="l12">
        <TimingLegend />
        <SnapshotAge snap={snap} />
        <Src of={[snap, cq]} />
      </Panel>
    </div>
  );
}

// ── Rates ────────────────────────────────────────────────────

const TENORS: [string, string][] = [['DGS1MO', '1M'], ['DGS3MO', '3M'], ['DGS6MO', '6M'], ['DGS1', '1Y'], ['DGS2', '2Y'], ['DGS5', '5Y'], ['DGS7', '7Y'], ['DGS10', '10Y'], ['DGS20', '20Y'], ['DGS30', '30Y']];

function Rates({ snap }: { snap: Snap }) {
  const [sel, setSel] = useState('DGS10');
  const S = snap.data?.series ?? {};
  const curve = useMemo(() => {
    const ref = S.DGS10?.obs.at(-1)?.[0];
    if (!ref) return null;
    const at = (date: string) => TENORS.map(([id], i) => ({ x: i, y: valueAt(S[id], date)?.[1] ?? null }));
    const m1 = isoDaysAgo(ref, 30), y1 = isoDaysAgo(ref, 365);
    return { ref, m1: valueAt(S.DGS10, m1)?.[0] ?? m1, y1: valueAt(S.DGS10, y1)?.[0] ?? y1, now: at(ref), month: at(m1), year: at(y1) };
  }, [snap.data]);
  const spread = (id: string, label: string) => {
    const p = latest(S[id]);
    const inv = p ? p.value < 0 : false;
    return (
      <Tile label={label} value={p ? `${p.value >= 0 ? '+' : ''}${(p.value * 100).toFixed(0)} bp` : DASH} cls={inv ? 'crit' : 'ok'} sub={p ? <>{inv ? 'INVERTED' : 'normal slope'} · {p.date}</> : 'no data'} onClick={() => setSel(id)} on={sel === id}>
        <Spark values={(S[id]?.obs ?? []).slice(-120).map((o) => o[1])} width={120} height={18} color={inv ? 'crit' : 'blue'} />
      </Tile>
    );
  };
  return (
    <div className="deck">
      <Panel title="Treasury yield curve" code="RT-01" of={snap} className="m6 l7" actions={<TimingTag k="eod" />} expandable>
        <Gate of={snap}>
          {() =>
            curve ? (
              <div className="col">
                <LineChart
                  series={[
                    { name: `1Y ago (${curve.y1})`, color: 'dim', points: curve.year, dashed: true },
                    { name: `1M ago (${curve.m1})`, color: 'blue', points: curve.month, dashed: true },
                    { name: `Latest (${curve.ref})`, color: 'ac', points: curve.now },
                  ]}
                  height={220}
                  xTicks={TENORS.length - 1}
                  xFormat={(x) => TENORS[Math.round(x)]?.[1] ?? ''}
                  yFormat={(y) => y.toFixed(2)}
                  ariaLabel="Treasury par yield curve: latest, one month ago, one year ago"
                />
                <Legend items={[{ name: `Latest ${curve.ref}`, color: 'ac' }, { name: `1M ago ${curve.m1}`, color: 'blue' }, { name: `1Y ago ${curve.y1}`, color: 'dim' }]} />
                <div className="src">Constant-maturity Treasury yields, percent. Tenors are spaced evenly, not by time to maturity.</div>
              </div>
            ) : (
              <Empty title="No curve">Treasury series are missing from the snapshot.</Empty>
            )
          }
        </Gate>
      </Panel>
      <div className="stack m6 l5">
        <Panel title="Curve spreads & policy" code="RT-02" of={snap} actions={<TimingTag k="eod" />}>
          <Gate of={snap}>
            {() => (
              <div className="fin-tiles two">
                {spread('T10Y2Y', '10Y − 2Y')}
                {spread('T10Y3M', '10Y − 3M')}
                <Tile label="Effective fed funds" value={fmtValue(S.DFF, latest(S.DFF)?.value)} sub={latest(S.DFF)?.date ?? 'no data'} onClick={() => setSel('DFF')} on={sel === 'DFF'} />
                <Tile label="High-yield OAS" value={fmtValue(S.BAMLH0A0HYM2, latest(S.BAMLH0A0HYM2)?.value)} sub={<><span className={fmtChange(S.BAMLH0A0HYM2, latest(S.BAMLH0A0HYM2)).cls}>{fmtChange(S.BAMLH0A0HYM2, latest(S.BAMLH0A0HYM2)).text}</span> · {latest(S.BAMLH0A0HYM2)?.date}</>} onClick={() => setSel('BAMLH0A0HYM2')} on={sel === 'BAMLH0A0HYM2'} />
              </div>
            )}
          </Gate>
          <div className="src" style={{ marginTop: 8 }}>A negative spread means short maturities yield more than long ones (inverted curve).</div>
        </Panel>
        <Panel title={`History — ${S[sel]?.name ?? sel}`} code="RT-03" of={snap} actions={<TimingTag k="eod" />}>
          <Gate of={snap}>{() => <SeriesChart key={sel} s={S[sel]} color="blue" zero={sel.startsWith('T10Y')} />}</Gate>
        </Panel>
      </div>
      <CurveLab snap={snap} />
      <TreasuryDebt snap={snap} />
      <Panel title="Yields by tenor" code="RT-04" of={snap} className="l12" flush actions={<TimingTag k="eod" />}>
        <Gate of={snap}>
          {() => (
            <div className="scroll-x">
              <table className="tbl fin-tbl">
                <thead>
                  <tr><th>Tenor</th><th className="r">Yield</th><th className="r">1D</th><th className="r">1M ago</th><th className="r">Δ 1M</th><th className="r">1Y ago</th><th className="r">Δ 1Y</th><th>120 obs</th><th>As of</th></tr>
                </thead>
                <tbody>
                  {TENORS.map(([id, t]) => {
                    const s = S[id];
                    const p = latest(s);
                    if (!s || !p) return <tr key={id}><td>{t}</td><td colSpan={8} className="faint">not in snapshot</td></tr>;
                    const m = valueAt(s, isoDaysAgo(p.date, 30)), y = valueAt(s, isoDaysAgo(p.date, 365));
                    const bp = (a: number | undefined) => (a === undefined ? DASH : `${p.value - a >= 0 ? '+' : ''}${((p.value - a) * 100).toFixed(0)}`);
                    const c = fmtChange(s, p);
                    return (
                      <tr key={id} className={`click ${sel === id ? 'sel' : ''}`} onClick={() => setSel(id)}>
                        <td>{t}</td>
                        <td className="r">{p.value.toFixed(2)}%</td>
                        <td className={`r ${c.cls}`}>{c.text}</td>
                        <td className="r dim">{m ? m[1].toFixed(2) : DASH}</td>
                        <td className={`r ${m ? dirClass(p.value - m[1]) : 'dim'}`}>{bp(m?.[1])}</td>
                        <td className="r dim">{y ? y[1].toFixed(2) : DASH}</td>
                        <td className={`r ${y ? dirClass(p.value - y[1]) : 'dim'}`}>{bp(y?.[1])}</td>
                        <td><Spark values={s.obs.slice(-120).map((o) => o[1])} width={64} height={16} color="blue" /></td>
                        <td className="faint">{p.date}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Gate>
        <div className="pad"><Src of={snap} /></div>
      </Panel>
    </div>
  );
}

// ── Commodities & FX ─────────────────────────────────────────

function Commodities({ snap }: { snap: Snap }) {
  const [sel, setSel] = useState('DCOILWTICO');
  const S = snap.data?.series ?? {};
  const brentWti = (() => {
    const b = latest(S.DCOILBRENTEU), w = latest(S.DCOILWTICO);
    return b && w && b.date === w.date ? b.value - w.value : null;
  })();
  return (
    <div className="deck">
      <div className="stack m6 l5">
        <Panel title="Energy" code="CM-01" of={snap} flush actions={<TimingTag k="eod" />}>
          <Gate of={snap}>{() => <SeriesTable rows={[S.DCOILWTICO, S.DCOILBRENTEU, S.DHHNGSP, S.GASREGW, S.DDFUELUSGULF, S.DJFUELUSGULF, S.DPROPANEMBTX].filter(Boolean)} selected={sel} onSelect={setSel} nameWidth={170} />}</Gate>
          {brentWti !== null && <div className="pad src">BRENT − WTI SPREAD {signed(brentWti, 2)} $/bbl (same-day closes)</div>}
        </Panel>
        <Panel title="Dollar & FX reference" code="CM-02" of={snap} flush actions={<TimingTag k="eod" />}>
          <Gate of={snap}>{() => <SeriesTable rows={[S.DTWEXBGS, S.DEXUSEU, S.DEXUSUK, S.DEXJPUS, S.DEXCAUS, S.DEXSZUS, S.DEXUSAL, S.DEXCHUS, S.DEXMXUS].filter(Boolean)} selected={sel} onSelect={setSel} nameWidth={170} />}</Gate>
          <div className="pad src">FX rates are the Federal Reserve H.10 noon buying rates, published with a lag of up to a week — reference values, not tradable quotes.</div>
        </Panel>
      </div>
      <div className="stack m6 l7">
        <Panel title={`History — ${S[sel]?.name ?? sel}`} code="CM-03" of={snap} actions={<TimingTag k="eod" />} expandable>
          <Gate of={snap}>{() => <SeriesChart key={sel} s={S[sel]} height={240} color={sel.startsWith('DEX') || sel === 'DTWEXBGS' ? 'vio' : 'warn'} />}</Gate>
        </Panel>
        <Panel title="Industrial metals & grains" code="CM-04" of={snap} flush actions={<TimingTag k="eod" label="Monthly avg" />}>
          <Gate of={snap}>{() => <SeriesTable rows={[S.PCOPPUSDM, S.PALUMUSDM, S.PWHEAMTUSDM, S.PMAIZMTUSDM].filter(Boolean)} selected={sel} onSelect={setSel} nameWidth={170} />}</Gate>
          <div className="pad src">Monthly average global prices in US dollars per metric ton (IMF, via FRED), published weeks after the month ends. Gold and silver are not shown: no free source permits republishing those quotes, and NEXUS does not substitute an ETF for a metal price.</div>
        </Panel>
        <div className="pad"><SnapshotAge snap={snap} /><Src of={snap} /></div>
      </div>
    </div>
  );
}

// ── Crypto ───────────────────────────────────────────────────

const C_RANGES: Range[] = ['1D', '1W', '1M', '1Y'];

function CryptoChart({ symbol }: { symbol: string }) {
  const [range, setRange] = useState<Range>('1W');
  const [mode, setMode] = useState<'CANDLE' | 'LINE'>('CANDLE');
  const c = useSource(cryptoCandles(symbol, range));
  return (
    <Panel title={`${symbol}-USD`} code="CR-02" of={c} actions={<TimingTag k="rt" />} expandable>
      <div className="row between wrap" style={{ marginBottom: 6 }}>
        <Seg value={range} options={C_RANGES} onChange={setRange} label="Range" />
        <Seg value={mode} options={['CANDLE', 'LINE'] as const} onChange={setMode} label="Chart type" />
      </div>
      <Gate of={c} isEmpty={(d) => d.length < 2} empty="Coinbase returned no candles for this range.">
        {(d) => {
          const first = d[0].o, last = d[d.length - 1].c;
          return (
            <>
              <div className="row" style={{ gap: 8, marginBottom: 4 }}>
                <span className="num fin-big">{price(last)}</span>
                <span className={`num ${dirClass(last - first)}`}>{pct(((last - first) / first) * 100)}</span>
                <span className="lbl">over {range} · {d.length} bars</span>
              </div>
              {mode === 'CANDLE' ? (
                <CandleChart candles={d} fmt={price} />
              ) : (
                <LineChart series={[{ name: `${symbol}-USD`, points: d.map((x) => ({ x: x.t, y: x.c })), area: true }]} height={220} xFormat={(x) => (range === '1D' ? new Date(x).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }) : dateTick(x, range === '1Y'))} yFormat={price} />
              )}
            </>
          );
        }}
      </Gate>
      <Src of={c} />
    </Panel>
  );
}

function Crypto() {
  const s = useSettings();
  const live = useSource(crypto);
  const [sel, setSel] = useState(s.cryptos[0] ?? 'BTC');
  const [add, setAdd] = useState('');
  const [busy, setBusy] = useState(false);
  const current = s.cryptos.includes(sel) ? sel : s.cryptos[0];
  const addSymbol = async () => {
    const sym = add.trim().toUpperCase();
    if (!/^[A-Z0-9]{2,10}$/.test(sym)) return toast('Enter a ticker such as BTC or AVAX', true);
    if (s.cryptos.includes(sym)) return toast(`${sym} is already listed`, true);
    if (s.cryptos.length >= 12) return toast('List is limited to 12 pairs', true);
    setBusy(true);
    try {
      // Only pairs Coinbase actually quotes are accepted.
      const j = await getJSON(`https://api.exchange.coinbase.com/products/${sym}-USD/stats`, { timeout: 10000 });
      if (!Number.isFinite(+j.last)) throw new Error('no quote');
      patchSettings({ cryptos: [...s.cryptos, sym] });
      setAdd('');
      setSel(sym);
      toast(`${sym}-USD added`);
    } catch {
      toast(`Coinbase has no ${sym}-USD market (or it is unreachable)`, true);
    } finally {
      setBusy(false);
    }
  };
  const bySym = new Map((live.data ?? []).map((q) => [q.symbol, q]));
  return (
    <div className="deck">
      <Panel title="Spot market" code="CR-01" of={live} className="m6 l6" flush actions={<TimingTag k="rt" />}>
        <Gate of={live}>
          {() => (
            <div className="scroll-x">
              <table className="tbl fin-tbl">
                <thead>
                  <tr><th>Pair</th><th className="r">Last</th><th className="r">24h</th><th className="r">High</th><th className="r">Low</th><th className="r">Vol 24h</th><th aria-label="Remove" /></tr>
                </thead>
                <tbody>
                  {s.cryptos.map((sym) => {
                    const q = bySym.get(sym);
                    return (
                      <tr key={sym} className={`click ${current === sym ? 'sel' : ''}`} onClick={() => setSel(sym)}>
                        <td>{sym}-USD</td>
                        {q ? (
                          <>
                            <td className="r">{price(q.price)}</td>
                            <td className={`r ${dirClass(q.pct24h)}`}>{pct(q.pct24h)}</td>
                            <td className="r dim">{price(q.high24h)}</td>
                            <td className="r dim">{price(q.low24h)}</td>
                            <td className="r dim" title={`${num(q.volume24h, 2)} ${sym}`}>${compact(q.volume24h * q.price)}</td>
                          </>
                        ) : (
                          <td colSpan={5} className="faint">unavailable — no response for this pair</td>
                        )}
                        <td className="r">
                          <button className="ibtn" aria-label={`Remove ${sym}`} onClick={(e) => { e.stopPropagation(); if (s.cryptos.length > 1) patchSettings({ cryptos: s.cryptos.filter((x) => x !== sym) }); else toast('Keep at least one pair', true); }}>
                            <Icon name="close" size={12} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Gate>
        <form className="row pad" onSubmit={(e) => { e.preventDefault(); void addSymbol(); }}>
          <input className="inp" value={add} onChange={(e) => setAdd(e.target.value.toUpperCase())} placeholder="Add pair — e.g. AVAX" aria-label="Crypto ticker to add" maxLength={10} autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
          <button className="btn pri" disabled={busy || !add.trim()}>{busy ? 'Checking…' : 'Add'}</button>
        </form>
        <div className="pad" style={{ paddingTop: 0 }}>
          <div className="src">Last trade and rolling 24-hour statistics on Coinbase USD pairs. Volume is base-asset volume × last price. Prices on other venues differ.</div>
          <Src of={live} />
        </div>
      </Panel>
      <div className="m6 l6">{current && <CryptoChart key={current} symbol={current} />}</div>
      {current && <div className="m6 l7"><DepthPanel key={current} symbol={current} /></div>}
      {current && <div className="m6 l5"><TapePanel key={current} symbol={current} /></div>}
      {current && <IndicatorPanel key={`i${current}`} symbol={current} />}
    </div>
  );
}

// ── Watchlists ───────────────────────────────────────────────

function SymbolSheet({ symbol, board, onClose }: { symbol: string; board?: EquityBoard; onClose: () => void }) {
  const h = useSource(equityHistory(symbol));
  const q = board?.quotes[symbol];
  return (
    <Sheet title={symbol} onClose={onClose} actions={<TimingTag k={!q ? 'na' : board!.timing === 'real-time' ? 'rt' : 'dl'} />}>
      {q ? (
        <dl className="kv" style={{ marginBottom: 12 }}>
          <dt>Last</dt><dd>{price(q.price)}</dd>
          <dt>Change</dt><dd className={dirClass(q.chg)}>{signed(q.chg)} ({pct(q.pct)})</dd>
          <dt>Open</dt><dd>{price(q.open)}</dd>
          <dt>Day range</dt><dd>{price(q.low)} – {price(q.high)}</dd>
          <dt>Prev close</dt><dd>{price(q.prevClose)}</dd>
          <dt>Quote time</dt><dd>{q.time ? stamp(q.time) : DASH}</dd>
          <dt>Provider</dt><dd>{board!.provider}</dd>
        </dl>
      ) : (
        <div className="note" style={{ marginBottom: 12 }}>No quote for {symbol}. {board ? 'The provider did not return this symbol.' : 'No equity data provider is connected.'}</div>
      )}
      <div className="lbl" style={{ marginBottom: 4 }}>Daily history</div>
      <Gate of={h} isEmpty={(d) => d.length < 2} empty="No history returned.">
        {(d) => <LineChart series={[{ name: symbol, points: d.map((c) => ({ x: c.t, y: c.c })), area: true }]} height={180} xFormat={(x) => dateTick(x, true)} yFormat={price} />}
      </Gate>
      {h.data && <div className="row" style={{ marginTop: 6 }}><TimingTag k="dl" /><Fresh of={h} /></div>}
    </Sheet>
  );
}

function Watch({ snap }: { snap: Snap }) {
  const lists = useStore(watchlists);
  const s = useSettings();
  const eq = useSource(equities);
  const [active, setActive] = useState(lists[0]?.id ?? '');
  const [edit, setEdit] = useState(false);
  const [add, setAdd] = useState('');
  const [detail, setDetail] = useState<string | null>(null);
  const list = lists.find((l) => l.id === active) ?? lists[0];
  // The quote source keys its cache on the symbol set; nudge it when lists change.
  useEffect(() => void equities.ensure(), [lists, s.equityProvider, s.keys.finnhub, s.keys.twelvedata]);

  const update = (id: string, fn: (symbols: string[]) => string[]) => watchlists.set((all) => all.map((l) => (l.id === id ? { ...l, symbols: fn(l.symbols) } : l)));
  const addSymbol = () => {
    if (!list) return;
    const syms = add.toUpperCase().split(/[\s,]+/).filter(Boolean);
    const bad = syms.filter((x) => !/^[A-Z][A-Z0-9.\-]{0,9}$/.test(x));
    if (!syms.length || bad.length) return toast(`Not a valid ticker: ${bad.join(', ') || 'empty'}`, true);
    const fresh = syms.filter((x) => !list.symbols.includes(x));
    if (!fresh.length) return toast('Already in this list', true);
    update(list.id, (cur) => [...cur, ...fresh]);
    setAdd('');
  };
  const move = (sym: string, d: -1 | 1) => list && update(list.id, (cur) => {
    const i = cur.indexOf(sym), j = i + d;
    if (j < 0 || j >= cur.length) return cur;
    const n = [...cur];
    [n[i], n[j]] = [n[j], n[i]];
    return n;
  });
  const newList = () => {
    const id = uid();
    watchlists.set((all) => [...all, { id, name: `List ${all.length + 1}`, symbols: [] }]);
    setActive(id);
    setEdit(true);
  };
  const board = eq.data;
  const timing: Timing = !board ? 'na' : board.timing === 'real-time' ? 'rt' : 'dl';
  return (
    <div className="deck">
      <Board snap={snap} />
      <div className="fin-opt-h l12"><span className="lbl">Optional — individual stocks</span><span className="src">{s.equityProvider === 'none' ? 'Needs a free key of your own from a quote provider. Everything above works without one.' : 'Using your own provider key.'}</span></div>
      <Panel title="Equity watchlists" code="WL-01" of={eq} className="l8 fin-opt" flush actions={<TimingTag k={timing} />}>
        <div className="fin-lists">
          <div className="chips scroll" style={{ margin: 0, padding: 0 }}>
            {lists.map((l) => (
              <button key={l.id} className={`chip ${l.id === list?.id ? 'on' : ''}`} onClick={() => setActive(l.id)}>{l.name} <span className="faint">{l.symbols.length}</span></button>
            ))}
            <button className="chip" onClick={newList} aria-label="New watchlist"><Icon name="plus" size={11} /> New</button>
          </div>
          {list && <button className={`btn sm ${edit ? 'on' : ''}`} onClick={() => setEdit((v) => !v)}>{edit ? 'Done' : 'Edit'}</button>}
        </div>
        {!list ? (
          <Empty title="No watchlists"><button className="btn pri" onClick={newList}>Create a watchlist</button></Empty>
        ) : (
          <>
            {edit && (
              <div className="row pad wrap" style={{ borderBottom: '1px solid var(--line)' }}>
                <input className="inp grow" style={{ minWidth: 140 }} value={list.name} maxLength={28} aria-label="Watchlist name" onChange={(e) => watchlists.set((all) => all.map((l) => (l.id === list.id ? { ...l, name: e.target.value } : l)))} />
                <ConfirmBtn onConfirm={() => { watchlists.set((all) => all.filter((l) => l.id !== list.id)); setEdit(false); }}>Delete list</ConfirmBtn>
              </div>
            )}
            {eq.status === 'unconfigured' && (
              <div className="pad">
                <div className="note warn">
                  <b>Equity quotes unavailable.</b> {eq.error} Symbols below are saved and will populate as soon as a provider is connected.
                  <div style={{ marginTop: 8 }}><button className="btn pri sm" onClick={() => go('settings/providers')}>Open data providers</button></div>
                </div>
              </div>
            )}
            {eq.status === 'error' && !board && <div className="pad"><div className="note warn">Provider error: {eq.error} <button className="btn sm" onClick={eq.refresh}>Retry</button></div></div>}
            <div className="scroll-x">
              <table className="tbl fin-tbl">
                <thead>
                  <tr><th>Symbol</th><th className="r">Last</th><th className="r">Chg</th><th className="r">%</th><th className="r">Open</th><th className="r">High</th><th className="r">Low</th><th className="r">Prev</th>{edit && <th aria-label="Edit" />}</tr>
                </thead>
                <tbody>
                  {list.symbols.map((sym, i) => {
                    const q = board?.quotes[sym];
                    return (
                      <tr key={sym} className="click" onClick={() => !edit && setDetail(sym)}>
                        <td>{sym}</td>
                        {q ? (
                          <>
                            <td className="r">{price(q.price)}</td>
                            <td className={`r ${dirClass(q.chg)}`}>{signed(q.chg)}</td>
                            <td className={`r ${dirClass(q.pct)}`}>{pct(q.pct)}</td>
                            <td className="r dim">{price(q.open)}</td>
                            <td className="r dim">{price(q.high)}</td>
                            <td className="r dim">{price(q.low)}</td>
                            <td className="r dim">{price(q.prevClose)}</td>
                          </>
                        ) : (
                          <td colSpan={7} className="faint">{board ? (board.failed.includes(sym) ? 'no quote returned by provider' : 'pending') : eq.loading ? 'loading…' : 'UNAVAILABLE'}</td>
                        )}
                        {edit && (
                          <td className="r" style={{ whiteSpace: 'nowrap' }}>
                            <button className="ibtn" disabled={i === 0} aria-label={`Move ${sym} up`} onClick={() => move(sym, -1)}><Icon name="chevU" size={12} /></button>
                            <button className="ibtn" disabled={i === list.symbols.length - 1} aria-label={`Move ${sym} down`} onClick={() => move(sym, 1)}><Icon name="chevD" size={12} /></button>
                            <button className="ibtn" aria-label={`Remove ${sym}`} onClick={() => update(list.id, (cur) => cur.filter((x) => x !== sym))}><Icon name="close" size={12} /></button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {!list.symbols.length && <tr><td colSpan={9} className="faint center">Empty list — add a ticker below.</td></tr>}
                </tbody>
              </table>
            </div>
            <form className="row pad" onSubmit={(e) => { e.preventDefault(); addSymbol(); }}>
              <input className="inp" value={add} onChange={(e) => setAdd(e.target.value.toUpperCase())} placeholder="Add tickers — e.g. AMD, BRK.B" aria-label="Tickers to add" autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
              <button className="btn pri" disabled={!add.trim()}>Add</button>
            </form>
          </>
        )}
      </Panel>
      <Panel title="Quote source" code="WL-02" className="l4 fin-opt">
        <dl className="kv">
          <dt>Provider</dt><dd>{s.equityProvider === 'none' ? 'none connected' : s.equityProvider === 'finnhub' ? 'Finnhub' : 'Twelve Data'}</dd>
          <dt>Timing</dt><dd>{board ? board.timing : DASH}</dd>
          <dt>Symbols tracked</dt><dd>{new Set(lists.flatMap((l) => l.symbols)).size}</dd>
          <dt>Not returned</dt><dd>{board?.failed.length ? board.failed.join(', ') : board ? 'none' : DASH}</dd>
        </dl>
        <div className="hr" />
        <div className="src" style={{ lineHeight: 1.6 }}>
          Stock and ETF quotes need your own free API key; requests go straight from this device to the provider. Finnhub: real-time US quotes, 60 calls/min, no price history. Twelve Data: delayed quotes plus daily history, 8 symbols per minute. Index ETFs (SPY, QQQ, IWM) are funds, not the indices themselves — index closes are on the Overview tab.
        </div>
        <button className="btn sm" style={{ marginTop: 8 }} onClick={() => go('settings/providers')}>Configure provider</button>
      </Panel>
      {detail && <SymbolSheet symbol={detail} board={board} onClose={() => setDetail(null)} />}
    </div>
  );
}

// ── Macro ────────────────────────────────────────────────────

function Macro({ snap }: { snap: Snap }) {
  const [sel, setSel] = useState('UNRATE');
  const S = snap.data?.series ?? {};
  const derived = useMemo(() => {
    const d: Record<string, Series | undefined> = {
      UNRATE: S.UNRATE,
      'CPIAUCSL:yoy': yoySeries(S.CPIAUCSL, 'CPI inflation, year over year'),
      'PCEPILFE:yoy': yoySeries(S.PCEPILFE, 'Core PCE inflation, year over year'),
      'PAYEMS:chg': diffSeries(S.PAYEMS, 'Nonfarm payrolls, monthly change', 'thousands'),
      ICSA: S.ICSA,
      UMCSENT: S.UMCSENT,
      MORTGAGE30US: S.MORTGAGE30US,
      A191RL1Q225SBEA: S.A191RL1Q225SBEA,
      DFF: S.DFF,
    };
    return d;
  }, [snap.data]);
  const tiles: { id: string; label: string; fmt: (v: number) => string; delta: (chg: number) => string; bars?: boolean; goodDown?: boolean }[] = [
    { id: 'UNRATE', label: 'Unemployment', fmt: (v) => `${v.toFixed(1)}%`, delta: (c) => `${signed(c, 1)} pt`, goodDown: true },
    { id: 'CPIAUCSL:yoy', label: 'CPI YoY', fmt: (v) => `${v.toFixed(1)}%`, delta: (c) => `${signed(c, 2)} pt`, goodDown: true },
    { id: 'PCEPILFE:yoy', label: 'Core PCE YoY', fmt: (v) => `${v.toFixed(1)}%`, delta: (c) => `${signed(c, 2)} pt`, goodDown: true },
    { id: 'PAYEMS:chg', label: 'Payrolls Δ', fmt: (v) => `${v > 0 ? '+' : ''}${num(v, 0)}K`, delta: (c) => `${signed(c, 0)}K vs prior`, bars: true },
    { id: 'ICSA', label: 'Initial claims', fmt: (v) => `${num(v / 1000, 0)}K`, delta: (c) => `${signed(c / 1000, 0)}K`, goodDown: true },
    { id: 'UMCSENT', label: 'Consumer sentiment', fmt: (v) => v.toFixed(1), delta: (c) => signed(c, 1) },
    { id: 'MORTGAGE30US', label: '30Y mortgage', fmt: (v) => `${v.toFixed(2)}%`, delta: (c) => `${signed(c * 100, 0)} bp`, goodDown: true },
    { id: 'A191RL1Q225SBEA', label: 'Real GDP (QoQ ann.)', fmt: (v) => `${v.toFixed(1)}%`, delta: (c) => `${signed(c, 1)} pt`, bars: true },
    { id: 'DFF', label: 'Fed funds (eff.)', fmt: (v) => `${v.toFixed(2)}%`, delta: (c) => `${signed(c * 100, 0)} bp` },
  ];
  const active = tiles.find((t) => t.id === sel) ?? tiles[0];
  const cpi = yoy(S.CPIAUCSL);
  return (
    <div className="deck">
      <Regime snap={snap} />
      <Panel title="Economic indicators" code="MC-01" of={snap} className="m6 l7" actions={<TimingTag k="eod" label="Periodic" />}>
        <Gate of={snap}>
          {() => (
            <div className="fin-tiles three">
              {tiles.map((t) => {
                const s = derived[t.id];
                const p = latest(s);
                const tone = !p || p.chg === null || p.chg === 0 || t.goodDown === undefined ? 'dim' : (p.chg < 0) === t.goodDown ? 'ok' : 'crit';
                return (
                  <Tile key={t.id} label={t.label} value={p ? t.fmt(p.value) : DASH} on={sel === t.id} onClick={() => setSel(t.id)} sub={p && s ? <><span className={t.goodDown === undefined ? dirClass(p.chg) : tone}>{p.chg === null ? DASH : t.delta(p.chg)}</span> · {periodLabel(s, p.date)}</> : 'not in snapshot'}>
                    <Spark values={(s?.obs ?? []).slice(-36).map((o) => o[1])} width={110} height={18} color="blue" />
                  </Tile>
                );
              })}
            </div>
          )}
        </Gate>
        <div className="src" style={{ marginTop: 8 }}>
          Latest published reading and the change from the prior period. Inflation rates are computed here as the 12-month change of the index level{cpi ? ` (CPI ${cpi.value.toFixed(2)}% for ${cpi.date.slice(0, 7)})` : ''}; payrolls as the month-over-month difference. Releases are revised after first publication.
        </div>
      </Panel>
      <div className="stack m6 l5">
        <Panel title={derived[active.id]?.name ?? active.label} code="MC-02" of={snap} actions={<TimingTag k="eod" label="Periodic" />} expandable>
          <Gate of={snap}>{() => <SeriesChart key={active.id} s={derived[active.id]} height={220} color="blue" bars={active.bars} zero={active.bars} />}</Gate>
        </Panel>
        <div className="pad"><SnapshotAge snap={snap} /><Src of={snap} /></div>
      </div>
    </div>
  );
}

// ── Calendar ─────────────────────────────────────────────────

const MAJOR = /employment situation|consumer price|gross domestic|personal income|producer price|retail|fomc|h\.15|unemployment insurance|consumer sentiment|industrial production|housing starts|job openings|construction spending|trade in goods/i;

function Calendar({ snap }: { snap: Snap }) {
  const s = useSettings();
  const er = useSource(earnings);
  const [all, setAll] = useState(false);
  const cal = snap.data?.calendar;
  const today = new Date().toISOString().slice(0, 10);
  const groups = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of cal ?? []) {
      if (r.date < today || (!all && !MAJOR.test(r.name))) continue;
      m.set(r.date, [...(m.get(r.date) ?? []), r.name]);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(0, 30);
  }, [cal, all, today]);
  return (
    <div className="deck">
      <Schedule snap={snap} />
      <Panel title={cal ? 'Economic releases' : 'Exact release dates — optional'} code="CL-01" of={snap} className="m6 l6" actions={<TimingTag k={cal ? 'eod' : 'na'} label={cal ? 'Scheduled' : undefined} />}>
        <Gate of={snap}>
          {() =>
            cal ? (
              <div className="col">
                <Seg value={all ? 'ALL' : 'MAJOR'} options={['MAJOR', 'ALL'] as const} onChange={(v) => setAll(v === 'ALL')} label="Release filter" />
                {groups.length ? groups.map(([date, names]) => (
                  <div key={date} className="fin-cal">
                    <div className="num">{date}<span className="lbl"> {new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}</span></div>
                    <ul>{names.map((n) => <li key={n}>{n}</li>)}</ul>
                  </div>
                )) : <Empty title="Nothing scheduled">No releases match in the published window.</Empty>}
                <div className="src">Release dates from the FRED release calendar as of the last snapshot. Times of day are not provided by this source.</div>
              </div>
            ) : (
              <div className="col">
                <div className="note warn">
                  <b>Agency-confirmed release dates are not loaded.</b> The rule-based schedule above needs nothing. Exact dates come from the FRED release calendar, which requires a free API key that must not be shipped in browser code. To add it:
                  <ol className="fin-steps">
                    <li>Request a free key at fred.stlouisfed.org → My Account → API Keys.</li>
                    <li>Add it to this repository as an Actions secret named <code>FRED_API_KEY</code>.</li>
                    <li>Re-run the snapshot workflow; the calendar is then published with the market snapshot.</li>
                  </ol>
                </div>
                <div className="src">Without it NEXUS shows only the conventions above, labelled as conventions.</div>
              </div>
            )
          }
        </Gate>
      </Panel>
      <Panel title="Earnings — watchlist symbols" code="CL-02" of={er} className="m6 l6" flush actions={<TimingTag k={er.data ? 'rt' : 'na'} label={er.data ? 'Scheduled' : undefined} />}>
        {er.status === 'unconfigured' ? (
          <div className="pad">
            <div className="note warn">
              <b>Earnings calendar unavailable.</b> {er.error}
              <div style={{ marginTop: 8 }}><button className="btn pri sm" onClick={() => go('settings/providers')}>Open data providers</button></div>
            </div>
            {s.equityProvider === 'twelvedata' && <div className="src" style={{ marginTop: 6 }}>Twelve Data’s free tier does not include an earnings calendar; a Finnhub key can be added alongside it.</div>}
          </div>
        ) : (
          <Gate of={er} isEmpty={(d) => !d.length} empty="No watchlist company reports in the next 30 days.">
            {(d) => (
              <div className="scroll-x">
                <table className="tbl fin-tbl">
                  <thead><tr><th>Date</th><th>Symbol</th><th>When</th><th className="r">EPS est.</th><th className="r">EPS act.</th></tr></thead>
                  <tbody>
                    {d.map((e) => (
                      <tr key={e.date + e.symbol}>
                        <td>{e.date}</td>
                        <td>{e.symbol}</td>
                        <td className="dim">{e.hour === 'bmo' ? 'before open' : e.hour === 'amc' ? 'after close' : e.hour || DASH}</td>
                        <td className="r">{e.epsEstimate === null ? DASH : e.epsEstimate.toFixed(2)}</td>
                        <td className="r">{e.epsActual === null ? DASH : e.epsActual.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Gate>
        )}
      </Panel>
    </div>
  );
}

// ── Module ───────────────────────────────────────────────────

export default function Finance({ sub }: { sub: string }) {
  const snap = useSource(snapshot);
  const tab: TabId = (TABS.find((t) => t.id === sub.split('/')[0])?.id ?? 'overview') as TabId;
  return (
    <div className="fin">
      <div className="fin-keys" role="tablist" aria-label="Financial terminal sections">
        {TABS.map((t, i) => (
          <button key={t.id} role="tab" aria-selected={t.id === tab} className={t.id === tab ? 'on' : ''} onClick={() => go(`finance/${t.id}`, true)}>
            <kbd>F{i + 1}</kbd>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'overview' && <Overview snap={snap} />}
      {tab === 'watch' && <Watch snap={snap} />}
      {tab === 'analytics' && <Analytics snap={snap} />}
      {tab === 'models' && <Models snap={snap} sub={sub.split('/')[1] ?? ''} />}
      {tab === 'portfolio' && <Portfolio snap={snap} />}
      {tab === 'rates' && <Rates snap={snap} />}
      {tab === 'cmdty' && <Commodities snap={snap} />}
      {tab === 'crypto' && <Crypto />}
      {tab === 'macro' && <Macro snap={snap} />}
      {tab === 'cal' && <Calendar snap={snap} />}
    </div>
  );
}
