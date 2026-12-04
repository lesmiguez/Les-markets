import { useEffect, useMemo, useRef, useState } from 'react';
import { Panel, Gate, LineChart, Legend, Empty, Icon, reducedMotion } from '../../ui';
import type { Live } from '../../core/data';
import type { MarketSnapshot, Series } from '../../sources/finance';
import { TimingTag } from './parts';

const TEN: [string, string, number][] = [['GS3M', '3M', 0.25], ['GS1', '1Y', 1], ['GS2', '2Y', 2], ['GS5', '5Y', 5], ['GS10', '10Y', 10], ['GS30', '30Y', 30]];
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const label = (d: string) => `${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;

interface Frame {
  date: string;
  y: (number | null)[];
  s210: number | null;
  s3m10: number | null;
  rec: boolean;
}

function build(S: Record<string, Series>): Frame[] {
  const base = S.GS10;
  if (!base) return [];
  const maps = TEN.map(([id]) => new Map(S[id]?.obs ?? []));
  const rec = new Map(S.USREC?.obs ?? []);
  return base.obs.map(([date]) => {
    const y = maps.map((m) => m.get(date) ?? null);
    return { date, y, s210: y[4] !== null && y[2] !== null ? y[4] - y[2] : null, s3m10: y[4] !== null && y[0] !== null ? y[4] - y[0] : null, rec: rec.get(date) === 1 };
  });
}

/** Contiguous runs where a predicate holds, as x-ranges for chart shading. */
function runs(frames: Frame[], pred: (f: Frame) => boolean): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  let start: number | null = null;
  frames.forEach((f, i) => {
    const t = Date.parse(f.date + 'T00:00:00Z');
    if (pred(f) && start === null) start = t;
    if ((!pred(f) || i === frames.length - 1) && start !== null) {
      out.push({ from: start, to: t });
      start = null;
    }
  });
  return out;
}

/**
 * Yield-curve replay: scrub or play through monthly-average Treasury yields
 * and see where the curve sat relative to recessions.
 */
export function CurveLab({ snap }: { snap: Live<MarketSnapshot> }) {
  const frames = useMemo(() => (snap.data ? build(snap.data.series) : []), [snap.data]);
  const [i, setI] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const idx = i < 0 || i >= frames.length ? frames.length - 1 : i;
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  useEffect(() => {
    if (!playing) return;
    // 8 frames a second ≈ 45 s for the full history; halted when the tab is hidden.
    timer.current = setInterval(() => {
      if (document.hidden) return;
      setI((v) => {
        const cur = v < 0 ? frames.length - 1 : v;
        if (cur >= frames.length - 1) {
          setPlaying(false);
          return cur;
        }
        return cur + 1;
      });
    }, reducedMotion() ? 400 : 125);
    return () => clearInterval(timer.current);
  }, [playing, frames.length]);

  const recBands = useMemo(() => runs(frames, (f) => f.rec), [frames]);
  const invMonths = useMemo(() => frames.filter((f) => f.s3m10 !== null && f.s3m10 < 0).length, [frames]);
  const yMax = useMemo(() => Math.ceil(Math.max(1, ...frames.flatMap((x) => x.y.filter((v): v is number => v !== null)))), [frames]);
  const tag = <TimingTag k="eod" label="Monthly avg" />;
  if (snap.data && !frames.length) {
    return (
      <Panel title="Yield-curve replay" code="RT-05" className="l12" actions={<TimingTag k="na" />}>
        <Empty title="Long history not in this snapshot">The replay needs the monthly Treasury series (GS3M…GS30), which the next snapshot run will add.</Empty>
      </Panel>
    );
  }
  const f = frames[idx], last = frames[frames.length - 1];
  const play = () => {
    if (!playing && idx >= frames.length - 1) setI(0);
    setPlaying((p) => !p);
  };
  const inverted = f ? [f.s3m10 !== null && f.s3m10 < 0 ? '10Y below 3M' : null, f.s210 !== null && f.s210 < 0 ? '10Y below 2Y' : null].filter(Boolean) : [];
  const t = f ? Date.parse(f.date + 'T00:00:00Z') : 0;
  return (
    <>
      <Panel title="Yield-curve replay" code="RT-05" of={snap} className="m6 l6" actions={tag} expandable>
        <Gate of={snap}>
          {() => f && (
            <div className="col">
              <div className="row between wrap">
                <div className="row" style={{ gap: 8 }}>
                  <span className="num fin-big">{label(f.date)}</span>
                  <span className={`tag ${inverted.length ? 'crit' : 'ok'}`}>{inverted.length ? `INVERTED — ${inverted.join(', ')}` : 'NORMAL SLOPE'}</span>
                  {f.rec && <span className="tag warn">NBER RECESSION</span>}
                </div>
              </div>
              <LineChart
                series={[
                  { name: `Latest (${label(last.date)})`, color: 'dim', dashed: true, points: last.y.map((y, k) => ({ x: k, y })) },
                  { name: label(f.date), color: inverted.length ? 'crit' : 'ac', area: true, points: f.y.map((y, k) => ({ x: k, y })) },
                ]}
                height={210}
                yDomain={[0, yMax]}
                xTicks={TEN.length - 1}
                xFormat={(x) => TEN[Math.round(x)]?.[1] ?? ''}
                yFormat={(y) => y.toFixed(1)}
                ariaLabel={`Treasury yield curve for ${label(f.date)}`}
              />
              <div className="row" style={{ gap: 8 }}>
                <button className="btn sm" onClick={play} aria-label={playing ? 'Pause replay' : 'Play replay'}><Icon name={playing ? 'pause' : 'play'} size={12} /> {playing ? 'Pause' : 'Play'}</button>
                <input className="fin-scrub" type="range" min={0} max={frames.length - 1} value={idx} onChange={(e) => (setPlaying(false), setI(+e.target.value))} aria-label="Month" aria-valuetext={label(f.date)} />
                <button className="btn sm" onClick={() => (setPlaying(false), setI(-1))} disabled={idx === frames.length - 1}>Latest</button>
              </div>
              <Legend items={[{ name: label(f.date), color: inverted.length ? 'crit' : 'ac' }, { name: `Latest ${label(last.date)}`, color: 'dim' }]} />
              <div className="src">Monthly averages of constant-maturity Treasury yields, {label(frames[0].date)} – {label(last.date)}. Fixed vertical scale so the level is comparable across years.</div>
            </div>
          )}
        </Gate>
      </Panel>
      <Panel title="Curve spreads through the cycle" code="RT-06" of={snap} className="m6 l6" actions={tag} expandable>
        <Gate of={snap}>
          {() => f && (
            <div className="col">
              <LineChart
                series={[
                  { name: '10Y − 3M', color: 'ac', points: frames.map((x) => ({ x: Date.parse(x.date + 'T00:00:00Z'), y: x.s3m10 })) },
                  { name: '10Y − 2Y', color: 'blue', points: frames.map((x) => ({ x: Date.parse(x.date + 'T00:00:00Z'), y: x.s210 })) },
                ]}
                height={210}
                bands={recBands}
                mark={t}
                refs={[{ y: 0, label: 'inversion' }]}
                xFormat={(x) => String(new Date(x).getUTCFullYear())}
                yFormat={(y) => y.toFixed(1)}
                xTicks={6}
                ariaLabel="Treasury curve spreads with recession shading"
              />
              <Legend items={[{ name: `10Y − 3M ${f.s3m10 === null ? '' : (f.s3m10 * 100).toFixed(0) + ' bp'}`, color: 'ac' }, { name: `10Y − 2Y ${f.s210 === null ? '' : (f.s210 * 100).toFixed(0) + ' bp'}`, color: 'blue' }, { name: 'NBER recession', color: 'dim' }]} />
              <div className="fin-method">
                In this window the 10Y−3M spread was negative in {invMonths} of {frames.length} months, and {recBands.length} recession{recBands.length === 1 ? '' : 's'} are shaded. The vertical marker follows the replay.
              </div>
              <div className="src">Shaded bands: NBER-dated US recessions (FRED series USREC, dated after the fact). Spreads are in percentage points.</div>
            </div>
          )}
        </Gate>
      </Panel>
    </>
  );
}

/** Federal debt, shown only when the snapshot job could reach Treasury Fiscal Data. */
export function TreasuryDebt({ snap }: { snap: Live<MarketSnapshot> }) {
  const t = snap.data?.treasury;
  if (!t?.debt.length) return null;
  const last = t.debt[t.debt.length - 1], first = t.debt[0];
  const tn = (v: number) => `$${(v / 1e12).toFixed(3)} tn`;
  return (
    <Panel title="Federal debt outstanding" code="RT-07" className="l12" actions={<TimingTag k="eod" label="Daily" />}>
      <div className="fin-tiles three" style={{ marginBottom: 8 }}>
        <div className="fin-tile"><div className="lbl">Total public debt</div><div className="num fin-tile-v">{tn(last[1])}</div><div className="fin-tile-s">{last[0]}</div></div>
        <div className="fin-tile"><div className="lbl">Held by the public</div><div className="num fin-tile-v">{tn(last[2])}</div><div className="fin-tile-s">{((last[2] / last[1]) * 100).toFixed(1)}% of total</div></div>
        <div className="fin-tile"><div className="lbl">Change in window</div><div className="num fin-tile-v">{last[1] - first[1] >= 0 ? '+' : ''}{tn(last[1] - first[1]).replace('$', '$')}</div><div className="fin-tile-s">since {first[0]}</div></div>
      </div>
      <LineChart series={[{ name: 'Total public debt', area: true, points: t.debt.map((r) => ({ x: Date.parse(r[0] + 'T00:00:00Z'), y: r[1] / 1e12 })) }]} height={150} xFormat={(x) => `${MON[new Date(x).getUTCMonth()]} ’${String(new Date(x).getUTCFullYear()).slice(2)}`} yFormat={(y) => y.toFixed(1)} ariaLabel="Total public debt outstanding, trillions of dollars" />
      <div className="src">{t.source}. Trillions of US dollars.</div>
    </Panel>
  );
}
