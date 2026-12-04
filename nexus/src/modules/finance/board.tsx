import { useState } from 'react';
import { Panel, Gate, Src, Sheet, Spark, Icon, Empty, LineChart, toast, useBp } from '../../ui';
import { useSource, type Live } from '../../core/data';
import { useSettings } from '../../core/settings';
import { useStore } from '../../core/store';
import { go } from '../../core/router';
import { price, pct, dirClass, DASH } from '../../core/format';
import { INSTRUMENTS, instrumentById, board, crypto, cryptoCandles, latest, type MarketSnapshot, type Series, type CryptoQuote } from '../../sources/finance';
import { periodChange } from '../../core/fin-math';
import { TimingTag, SeriesChart, fmtValue, fmtChange, dateTick } from './parts';

type Snap = Live<MarketSnapshot>;

function CryptoMini({ symbol, q }: { symbol: string; q?: CryptoQuote }) {
  const c = useSource(cryptoCandles(symbol, '1W'));
  return (
    <div className="col">
      <div className="row" style={{ gap: 8 }}>
        <span className="num fin-big">{q ? price(q.price) : DASH}</span>
        {q && <span className={`num ${dirClass(q.pct24h)}`}>{pct(q.pct24h)}</span>}
        <span className="lbl">24h · live</span>
      </div>
      <Gate of={c} isEmpty={(d) => d.length < 2}>
        {(d) => <LineChart series={[{ name: `${symbol}-USD`, area: true, points: d.map((x) => ({ x: x.t, y: x.c })) }]} height={190} xFormat={(x) => dateTick(x)} yFormat={price} ariaLabel={`${symbol} one-week price`} />}
      </Gate>
      <div className="row between wrap"><Src of={c} /><button className="btn sm" onClick={() => go('finance/crypto')}>Open crypto desk</button></div>
    </div>
  );
}

function Detail({ id, S, quotes }: { id: string; S: Record<string, Series>; quotes: Map<string, CryptoQuote> }) {
  if (id.startsWith('CB:')) return <CryptoMini key={id} symbol={id.slice(3)} q={quotes.get(id.slice(3))} />;
  const s = S[id], i = instrumentById(id);
  if (!s || !i) return <Empty title="Not in the snapshot" />;
  const rows: [string, string][] = (['1W', '1M', '3M', 'YTD', '1Y'] as const).map((p) => {
    const v = periodChange(s.obs, p, i.mode);
    return [p, v === null ? DASH : i.mode === 'diff' ? `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)} bp` : pct(v * 100)];
  });
  return (
    <div className="col">
      <SeriesChart key={id} s={s} color={i.mode === 'diff' ? 'blue' : 'ac'} />
      <div className="fin-tiles">
        {rows.map(([p, t]) => <div key={p} className="fin-tile"><div className="lbl">{p}</div><div className={`num fin-tile-v ${t.startsWith('+') ? 'up' : t.startsWith('-') || t.startsWith('−') ? 'down' : ''}`} style={{ fontSize: 13 }}>{t}</div></div>)}
      </div>
    </div>
  );
}

/**
 * The keyless board: everything NEXUS can quote without an account — index closes,
 * rates, commodities and FX from FRED (end-of-day) and live Coinbase crypto.
 */
export function Board({ snap }: { snap: Snap }) {
  const bp = useBp();
  const wide = bp !== 'n';
  const st = useSettings();
  const live = useSource(crypto);
  const pinned = useStore(board);
  const [sel, setSel] = useState<string | null>(null);
  const [pick, setPick] = useState(false);
  const [edit, setEdit] = useState(false);
  const S = snap.data?.series ?? {};
  const quotes = new Map((live.data ?? []).map((q) => [q.symbol, q]));
  const name = (id: string) => (id.startsWith('CB:') ? `${id.slice(3)}-USD` : instrumentById(id)?.short ?? id);
  const current = sel && pinned.includes(sel) ? sel : bp === 'n' ? null : pinned[0] ?? null;
  const move = (id: string, d: -1 | 1) => board.set((cur) => {
    const i = cur.indexOf(id), j = i + d;
    if (j < 0 || j >= cur.length) return cur;
    const n = [...cur];
    [n[i], n[j]] = [n[j], n[i]];
    return n;
  });
  const toggle = (id: string) => board.set((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= 24 ? (toast('The board holds up to 24 rows', true), cur) : [...cur, id]));
  const catalogue = [...new Set(INSTRUMENTS.map((i) => i.cls))].map((cls) => ({ cls, items: INSTRUMENTS.filter((i) => i.cls === cls && S[i.id]).map((i) => i.id) }));
  catalogue.push({ cls: 'Crypto', items: st.cryptos.map((c) => `CB:${c}`) });

  const table = (
    <Panel title="Market board" code="WL-00" of={snap} className="l7" flush actions={<button className={`btn sm ${edit ? 'on' : ''}`} onClick={() => setEdit((v) => !v)}>{edit ? 'Done' : 'Edit'}</button>}>
      <div className="scroll-x">
        <table className="tbl fin-tbl">
          <thead><tr><th>Instrument</th><th className="r">Last</th><th className="r">Chg</th>{wide && <th>Trend</th>}<th>Timing</th>{edit && <th aria-label="Edit" />}</tr></thead>
          <tbody>
            {pinned.map((id, k) => {
              const isC = id.startsWith('CB:');
              const q = isC ? quotes.get(id.slice(3)) : undefined;
              const s = isC ? undefined : S[id];
              const p = latest(s);
              const c = fmtChange(s, p);
              return (
                <tr key={id} className={`click ${current === id ? 'sel' : ''}`} onClick={() => !edit && setSel(id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSel(id)}>
                  <td className="fin-name" title={s?.name}>{name(id)}</td>
                  {isC ? (
                    q ? <><td className="r">{price(q.price)}</td><td className={`r ${dirClass(q.pct24h)}`}>{pct(q.pct24h)}</td>{wide && <td className="faint">24h</td>}<td><TimingTag k="rt" /></td></> : <><td colSpan={wide ? 3 : 2} className="faint">{live.loading ? 'loading…' : 'no response'}</td><td><TimingTag k="na" /></td></>
                  ) : s && p ? (
                    <><td className="r">{fmtValue(s, p.value)}</td><td className={`r ${c.cls}`}>{c.text}</td>{wide && <td><Spark values={s.obs.slice(-60).map((o) => o[1])} width={56} height={16} color={instrumentById(id)?.mode === 'diff' ? 'blue' : undefined} /></td>}<td><TimingTag k="eod" label={`EOD ${p.date.slice(5)}`} /></td></>
                  ) : (
                    <><td colSpan={wide ? 3 : 2} className="faint">{snap.data ? 'not in snapshot' : 'loading…'}</td><td><TimingTag k="na" /></td></>
                  )}
                  {edit && (
                    <td className="r" style={{ whiteSpace: 'nowrap' }}>
                      <button className="ibtn" disabled={k === 0} aria-label={`Move ${name(id)} up`} onClick={() => move(id, -1)}><Icon name="chevU" size={12} /></button>
                      <button className="ibtn" disabled={k === pinned.length - 1} aria-label={`Move ${name(id)} down`} onClick={() => move(id, 1)}><Icon name="chevD" size={12} /></button>
                      <button className="ibtn" aria-label={`Remove ${name(id)}`} onClick={() => toggle(id)}><Icon name="close" size={12} /></button>
                    </td>
                  )}
                </tr>
              );
            })}
            {!pinned.length && <tr><td colSpan={6} className="faint center">Empty board — add instruments below.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="pad col">
        <div className="row between wrap">
          <button className="btn pri sm" onClick={() => setPick(true)}><Icon name="plus" size={11} /> Add instruments</button>
          <span className="src">No account or key needed. The date in each tag is that row's last published close; crypto rows are live.</span>
        </div>
        <Src of={snap} />
      </div>
    </Panel>
  );
  return (
    <>
      {table}
      {bp !== 'n' && (
        <Panel title={current ? name(current) : 'Detail'} code="WL-0D" className="l5" actions={current ? <TimingTag k={current.startsWith('CB:') ? 'rt' : 'eod'} /> : undefined} expandable>
          {current ? <Detail id={current} S={S} quotes={quotes} /> : <Empty title="Select a row" />}
        </Panel>
      )}
      {bp === 'n' && current && (
        <Sheet title={name(current)} onClose={() => setSel(null)}><Detail id={current} S={S} quotes={quotes} /></Sheet>
      )}
      {pick && (
        <Sheet title="Add to the board" onClose={() => setPick(false)}>
          <div className="col">
            {catalogue.filter((g) => g.items.length).map((g) => (
              <div key={g.cls}>
                <div className="lbl" style={{ marginBottom: 4 }}>{g.cls}{g.cls === 'Crypto' ? ' — live' : ' — end-of-day'}</div>
                <div className="chips">
                  {g.items.map((id) => <button key={id} className={`chip ${pinned.includes(id) ? 'on' : ''}`} aria-pressed={pinned.includes(id)} onClick={() => toggle(id)}>{name(id)}</button>)}
                </div>
              </div>
            ))}
            <div className="src">This is every instrument NEXUS can price without an account. Individual stocks are not on the list because no free, keyless source serves them to a browser. More crypto pairs can be added on the Crypto tab.</div>
          </div>
        </Sheet>
      )}
    </>
  );
}
