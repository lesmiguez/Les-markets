import { useMemo, useState } from 'react';
import { Panel, Gate, Src, Seg, LineChart, Legend, useSize } from '../../ui';
import { useSource } from '../../core/data';
import { price, num, compact, dirClass, pct } from '../../core/format';
import { orderBook, recentTrades, cryptoBars, GRANULARITIES, type Granularity, type OrderBook } from '../../sources/finance';
import { sma, ema, rsi } from '../../core/fin-math';
import { TimingTag, dateTick } from './parts';

/** Cumulative depth around the mid price, drawn from the bucketed level-2 book. */
function DepthChart({ book, symbol }: { book: OrderBook; symbol: string }) {
  const [ref, { w }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 190, padB = 16, padT = 8;
  const levels = useMemo(() => [...book.bids].reverse().concat(book.asks), [book]);
  const nb = book.bids.length;
  const max = Math.max(book.bids.at(-1)?.cum ?? 0, book.asks.at(-1)?.cum ?? 0) || 1;
  const x = (k: number) => (k / (levels.length - 1)) * w;
  const y = (c: number) => padT + (1 - c / max) * (H - padT - padB);
  const path = (from: number, to: number) => {
    let d = `M${x(from).toFixed(1)},${H - padB}`;
    for (let k = from; k <= to; k++) d += ` L${x(k).toFixed(1)},${y(levels[k].cum).toFixed(1)}`;
    return d + ` L${x(to).toFixed(1)},${H - padB} Z`;
  };
  const h = hover !== null ? levels[hover] : null;
  const move = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    const k = Math.round(((e.clientX - r.left) / r.width) * (levels.length - 1));
    setHover(k >= 0 && k < levels.length ? k : null);
  };
  const bidTot = book.bids.at(-1)?.cum ?? 0, askTot = book.asks.at(-1)?.cum ?? 0;
  const imb = bidTot + askTot ? (bidTot - askTot) / (bidTot + askTot) : 0;
  return (
    <div className="col">
      <div className="fin-tiles three">
        <div className="fin-tile"><div className="lbl">Mid</div><div className="num fin-tile-v">{price(book.mid)}</div><div className="fin-tile-s">spread {price(book.spread)} · {((book.spread / book.mid) * 1e4).toFixed(2)} bp</div></div>
        <div className="fin-tile"><div className="lbl">Bids within 2%</div><div className="num fin-tile-v ok">{num(bidTot, bidTot < 100 ? 2 : 0)}</div><div className="fin-tile-s">{symbol} · ${compact(bidTot * book.mid)}</div></div>
        <div className="fin-tile"><div className="lbl">Asks within 2%</div><div className="num fin-tile-v crit">{num(askTot, askTot < 100 ? 2 : 0)}</div><div className="fin-tile-s">{symbol} · ${compact(askTot * book.mid)}</div></div>
      </div>
      <div className="chart" ref={ref} style={{ height: H }} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} role="img" aria-label={`${symbol} order-book depth within 2% of the mid price`}>
        {w > 60 && (
          <svg viewBox={`0 0 ${w} ${H}`}>
            <path d={path(0, nb - 1)} fill="color-mix(in srgb, var(--ok) 22%, transparent)" stroke="var(--ok)" strokeWidth={1.2} />
            <path d={path(nb, levels.length - 1)} fill="color-mix(in srgb, var(--crit) 22%, transparent)" stroke="var(--crit)" strokeWidth={1.2} />
            <line x1={w / 2} x2={w / 2} y1={padT} y2={H - padB} stroke="var(--line3)" strokeDasharray="2 3" />
            <text x={2} y={H - 3}>{price(levels[0].price)}</text>
            <text x={w / 2} y={H - 3} textAnchor="middle">{price(book.mid)}</text>
            <text x={w - 2} y={H - 3} textAnchor="end">{price(levels[levels.length - 1].price)}</text>
            <text x={2} y={padT + 8}>{num(max, max < 100 ? 2 : 0)} {symbol}</text>
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={padT} y2={H - padB} stroke="var(--tx2)" />}
          </svg>
        )}
        {h && hover !== null && (
          <div className="tip" style={x(hover) > w / 2 ? { right: w - x(hover) + 6 } : { left: x(hover) + 6 }}>
            <div className={hover < nb ? 'up' : 'down'}>{hover < nb ? 'BID' : 'ASK'} to {price(h.price)}</div>
            <div>{num(h.cum, h.cum < 100 ? 3 : 0)} {symbol} cumulative</div>
            <div className="faint">≈ ${compact(h.cum * book.mid)} · {(((h.price - book.mid) / book.mid) * 100).toFixed(2)}% from mid</div>
          </div>
        )}
      </div>
      <div className="fin-method">
        Resting orders within 2% of the mid are <b className={imb > 0.1 ? 'ok' : imb < -0.1 ? 'crit' : ''}>{Math.abs(imb) <= 0.1 ? 'roughly balanced' : imb > 0 ? 'bid-heavy' : 'ask-heavy'}</b> ({(imb * 100).toFixed(0)}% imbalance). Resting orders can be cancelled at any moment; this is a description of the book, not a signal.
      </div>
    </div>
  );
}

export function DepthPanel({ symbol }: { symbol: string }) {
  const book = useSource(orderBook(symbol));
  return (
    <Panel title={`${symbol}-USD order-book depth`} code="CR-03" of={book} actions={<TimingTag k="rt" label="Snapshot" />} expandable>
      <Gate of={book}>{(b) => <DepthChart book={b} symbol={symbol} />}</Gate>
      <Src of={book} />
    </Panel>
  );
}

export function TapePanel({ symbol }: { symbol: string }) {
  const tr = useSource(recentTrades(symbol));
  return (
    <Panel title={`${symbol}-USD trade tape`} code="CR-04" of={tr} flush actions={<TimingTag k="rt" />}>
      <Gate of={tr} isEmpty={(d) => !d.length}>
        {(d) => {
          const buy = d.filter((t) => t.side === 'buy').reduce((a, t) => a + t.size, 0), all = d.reduce((a, t) => a + t.size, 0);
          const big = Math.max(...d.map((t) => t.size));
          return (
            <>
              <div className="fin-tape" role="table" aria-label="Most recent trades">
                {d.slice(0, 40).map((t) => (
                  <div key={t.id} className="fin-tape-r" role="row">
                    <span className="faint">{new Date(t.time).toLocaleTimeString('en-US', { hour12: false })}</span>
                    <span className={t.side === 'buy' ? 'up' : 'down'}>{price(t.price)}</span>
                    <span className="r">{num(t.size, t.size < 1 ? 5 : 3)}</span>
                    <i style={{ width: `${Math.max(2, (t.size / big) * 100)}%`, background: `var(${t.side === 'buy' ? '--ok' : '--crit'})` }} />
                  </div>
                ))}
              </div>
              <div className="pad">
                <div className="src">Last {d.length} trades: {all ? ((buy / all) * 100).toFixed(0) : 0}% of volume was taker buying (green), the rest taker selling (red). Bar length is trade size relative to the largest shown. Times are device-local.</div>
              </div>
            </>
          );
        }}
      </Gate>
      <div className="pad" style={{ paddingTop: 0 }}><Src of={tr} /></div>
    </Panel>
  );
}

const G_OPTS = GRANULARITIES.map((g) => g.v);

/** Close price with moving averages, volume bars and RSI — all computed on-device from exchange candles. */
export function IndicatorPanel({ symbol }: { symbol: string }) {
  const [g, setG] = useState<Granularity>('1h');
  const [show, setShow] = useState({ sma: true, ema: true });
  const bars = useSource(cryptoBars(symbol, g));
  const sec = GRANULARITIES.find((x) => x.v === g)!.sec;
  const xf = (x: number) => (sec < 86400 ? new Date(x).toLocaleString('en-US', sec < 3600 * 6 ? { hour: '2-digit', minute: '2-digit', hour12: false } : { month: 'short', day: '2-digit' }) : dateTick(x, true));
  return (
    <Panel title={`${symbol}-USD technical view`} code="CR-05" of={bars} className="l12" actions={<TimingTag k="rt" />} expandable>
      <div className="row between wrap" style={{ marginBottom: 6 }}>
        <Seg value={g} options={G_OPTS} onChange={setG} label="Candle size" />
        <div className="chips">
          <button className={`chip ${show.sma ? 'on' : ''}`} aria-pressed={show.sma} onClick={() => setShow((s) => ({ ...s, sma: !s.sma }))}>SMA 20</button>
          <button className={`chip ${show.ema ? 'on' : ''}`} aria-pressed={show.ema} onClick={() => setShow((s) => ({ ...s, ema: !s.ema }))}>EMA 50</button>
        </div>
      </div>
      <Gate of={bars} isEmpty={(d) => d.length < 20} empty="Coinbase returned too few candles at this size.">
        {(d) => {
          const c = d.map((b) => b.c);
          const s20 = sma(c, 20), e50 = ema(c, 50), r14 = rsi(c, 14);
          const pts = (v: (number | null)[]) => d.map((b, i) => ({ x: b.t, y: v[i] }));
          const lastR = r14.at(-1) ?? null;
          const lastS = s20.at(-1) ?? null, lastE = e50.at(-1) ?? null, last = c.at(-1)!;
          return (
            <div className="col">
              <div className="row wrap" style={{ gap: 10 }}>
                <span className="num fin-big">{price(last)}</span>
                <span className={`num ${dirClass(last - c[0])}`}>{pct((last / c[0] - 1) * 100)}</span>
                <span className="lbl">over {d.length} × {g}</span>
              </div>
              <LineChart
                series={[
                  { name: 'Close', color: 'ac', area: true, points: pts(c) },
                  ...(show.sma ? [{ name: 'SMA 20', color: 'warn', points: pts(s20) }] : []),
                  ...(show.ema ? [{ name: 'EMA 50', color: 'vio', points: pts(e50) }] : []),
                ]}
                height={210}
                xFormat={xf}
                yFormat={price}
                ariaLabel={`${symbol} close with moving averages`}
              />
              <Legend items={[{ name: 'Close', color: 'ac' }, ...(show.sma ? [{ name: `SMA 20 ${lastS === null ? '' : price(lastS)}`, color: 'warn' }] : []), ...(show.ema ? [{ name: `EMA 50 ${lastE === null ? '' : price(lastE)}`, color: 'vio' }] : [])]} />
              <div className="lbl">Volume ({symbol} per candle)</div>
              <LineChart series={[{ name: 'Volume', bars: true, points: d.map((b) => ({ x: b.t, y: b.v })), barColor: () => 'blue' }]} height={70} yTicks={1} xFormat={xf} yFormat={(y) => compact(y)} yDomain={[0, 'auto']} ariaLabel="Volume per candle" />
              <div className="row between">
                <span className="lbl">RSI 14</span>
                <span className={`num ${lastR === null ? '' : lastR > 70 ? 'warn' : lastR < 30 ? 'blue' : ''}`}>{lastR === null ? '—' : lastR.toFixed(1)}{lastR !== null && (lastR > 70 ? ' · above 70' : lastR < 30 ? ' · below 30' : '')}</span>
              </div>
              <LineChart series={[{ name: 'RSI 14', color: 'blue', points: pts(r14) }]} height={80} yTicks={2} yDomain={[0, 100]} refs={[{ y: 70 }, { y: 30 }]} xFormat={xf} yFormat={(y) => y.toFixed(0)} ariaLabel="Relative strength index" />
              <div className="fin-method">
                {lastS !== null && <>Price is {last >= lastS ? 'above' : 'below'} its 20-period average{lastE !== null ? <> and {last >= lastE ? 'above' : 'below'} its 50-period exponential average</> : null}. </>}
                Indicators are arithmetic on past candles — SMA is a plain mean, EMA weights recent candles more, RSI (Wilder) compares average gains with average losses. They describe what has happened and do not predict.
              </div>
            </div>
          );
        }}
      </Gate>
      <Src of={bars} />
    </Panel>
  );
}
