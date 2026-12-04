import { useMemo, useState } from 'react';
import { useSource } from '../../core/data';
import * as F from '../../core/format';
import { wxText } from '../../sources/weather';
import { climate, type ClimateDay } from '../../sources/enviro-extra';
import { Gate, Legend, LineChart, Panel, Seg, Src, Stat, useBp, type ChartSeries } from '../../ui';

/**
 * The last 92 days at this location. That window is the longest history the free
 * forecast service returns, so every "record" here is a record *within the window*.
 */

type Metric = 'tmax' | 'tmin' | 'precip' | 'gust' | 'sun';
const METRICS: { v: Metric; l: string }[] = [{ v: 'tmax', l: 'High' }, { v: 'tmin', l: 'Low' }, { v: 'precip', l: 'Rain' }, { v: 'gust', l: 'Gust' }, { v: 'sun', l: 'Sun' }];
const fmt: Record<Metric, (v: number | null) => string> = {
  tmax: (v) => F.qs(F.temp(v)), tmin: (v) => F.qs(F.temp(v)), precip: (v) => F.qs(F.precip(v)), gust: (v) => F.qs(F.speed(v)), sun: (v) => (v === null ? '—' : `${v.toFixed(1)} h`),
};
// Colour ramp per metric: [low colour, high colour] mixed by rank within the window.
const RAMP: Record<Metric, [string, string]> = { tmax: ['var(--blue)', 'var(--crit)'], tmin: ['var(--blue)', 'var(--warn)'], precip: ['var(--bg3)', 'var(--blue)'], gust: ['var(--bg3)', 'var(--ac)'], sun: ['var(--bg3)', 'var(--warn)'] };

const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const dateLabel = (d: ClimateDay) => new Date(d.t).toLocaleDateString(undefined, { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
const shortDate = (d: ClimateDay) => new Date(d.t).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric' });

function Calendar({ days, metric, sel, onSel }: { days: ClimateDay[]; metric: Metric; sel: number; onSel: (i: number) => void }) {
  const vals = days.map((d) => d[metric]);
  const have = vals.filter((v): v is number => v !== null);
  const lo = Math.min(...have), hi = Math.max(...have);
  const first = new Date(days[0].t).getUTCDay();
  const weeks = Math.ceil((first + days.length) / 7);
  const cell = 15, gap = 2, top = 14, left = 14;
  const W = left + weeks * (cell + gap), H = top + 7 * (cell + gap);
  const months: { x: number; label: string }[] = [];
  days.forEach((d, i) => {
    const dt = new Date(d.t);
    if (dt.getUTCDate() === 1 || i === 0) months.push({ x: left + Math.floor((first + i) / 7) * (cell + gap), label: dt.toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short' }).toUpperCase() });
  });
  return (
    <div className="scroll-x hist-cal">
      <svg width={W} height={H} role="grid" aria-label={`Daily ${METRICS.find((m) => m.v === metric)!.l} for the last ${days.length} days`}>
        {months.map((m, i) => (i && m.x - months[i - 1].x < 30 ? null : <text key={m.x} x={m.x} y={9} className="tl-date">{m.label}</text>))}
        {[1, 3, 5].map((r) => <text key={r} x={0} y={top + r * (cell + gap) + 11} className="tl-date">{DOW[r]}</text>)}
        {days.map((d, i) => {
          const v = vals[i];
          const col = Math.floor((first + i) / 7), row = (first + i) % 7;
          const k = v === null || hi === lo ? 0 : (v - lo) / (hi - lo);
          const [a, b] = RAMP[metric];
          return (
            <rect
              key={d.date} role="gridcell" tabIndex={0} aria-label={`${dateLabel(d)}: ${fmt[metric](v)}`}
              x={left + col * (cell + gap)} y={top + row * (cell + gap)} width={cell} height={cell}
              fill={v === null ? 'var(--bg2)' : `color-mix(in srgb, ${b} ${Math.round(k * 100)}%, ${a})`}
              opacity={v === null ? 0.5 : metric === 'tmax' || metric === 'tmin' ? 0.92 : 0.25 + 0.75 * k}
              stroke={i === sel ? 'var(--tx0)' : i === days.length - 1 ? 'var(--ac)' : 'none'} strokeWidth={i === sel ? 1.5 : 1}
              style={{ cursor: 'pointer' }}
              onClick={() => onSel(i)} onKeyDown={(e) => e.key === 'Enter' && onSel(i)}
            />
          );
        })}
      </svg>
      <div className="hist-ramp">
        <span className="num">{fmt[metric](lo)}</span>
        <i style={{ background: `linear-gradient(90deg, ${RAMP[metric][0]}, ${RAMP[metric][1]})` }} />
        <span className="num">{fmt[metric](hi)}</span>
      </div>
    </div>
  );
}

function pick(days: ClimateDay[], k: keyof ClimateDay, best: 'max' | 'min'): ClimateDay | null {
  let out: ClimateDay | null = null;
  for (const d of days) {
    const v = d[k] as number | null;
    if (v === null) continue;
    if (!out || (best === 'max' ? v > (out[k] as number) : v < (out[k] as number))) out = d;
  }
  return out;
}
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

export function History({ className }: { className?: string }) {
  const cl = useSource(climate);
  const bp = useBp();
  const [metric, setMetric] = useState<Metric>('tmax');
  const [sel, setSel] = useState(-1);

  const a = useMemo(() => {
    const all = cl.data?.days ?? [];
    if (all.length < 8) return null;
    // The last entry is today and still incomplete: it is shown but excluded from records.
    const past = all.slice(0, -1), today = all[all.length - 1];
    const wet = past.filter((d) => (d.precip ?? 0) >= 1);
    const total = past.reduce((s, d) => s + (d.precip ?? 0), 0);
    let dry = 0;
    for (let i = past.length - 1; i >= 0 && (past[i].precip ?? 0) < 1; i--) dry++;
    let longestDry = 0, run = 0;
    for (const d of past) (run = (d.precip ?? 0) < 1 ? run + 1 : 0), (longestDry = Math.max(longestDry, run));
    const mean = (k: 'tmax' | 'tmin', list: ClimateDay[]) => {
      const v = list.map((d) => d[k]).filter((x): x is number => x !== null);
      return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
    };
    const last7 = past.slice(-7), prev30 = past.slice(-37, -7);
    const rankHigh = today.tmax !== null ? past.filter((d) => d.tmax !== null && d.tmax > today.tmax!).length + 1 : null;
    const rankLow = today.tmin !== null ? past.filter((d) => d.tmin !== null && d.tmin < today.tmin!).length + 1 : null;
    const frost = past.filter((d) => d.tmin !== null && d.tmin <= 0).length;
    return {
      all, past, today, wet: wet.length, total, dry, longestDry, frost,
      warm: pick(past, 'tmax', 'max'), cold: pick(past, 'tmin', 'min'), wettest: pick(past, 'precip', 'max'), windiest: pick(past, 'gust', 'max'), sunniest: pick(past, 'sun', 'max'),
      mean7: mean('tmax', last7), mean30: mean('tmax', prev30), meanHigh: mean('tmax', past), meanLow: mean('tmin', past), rankHigh, rankLow,
    };
  }, [cl.data]);

  const series: ChartSeries[] = useMemo(() => {
    if (!a) return [];
    const dp = (v: number | null) => (v === null ? null : +F.temp(v, 1).v.replace(/,/g, ''));
    return [
      { name: 'High', color: 'warn', points: a.all.map((d) => ({ x: d.t, y: dp(d.tmax) })) },
      { name: 'Low', color: 'blue', points: a.all.map((d) => ({ x: d.t, y: dp(d.tmin) })) },
    ];
  }, [a]);
  const rain: ChartSeries[] = useMemo(() => (a ? [{ name: 'Precipitation', color: 'blue', bars: true, points: a.all.map((d) => ({ x: d.t, y: d.precip === null ? null : +F.precip(d.precip).v }) ) }] : []), [a]);

  const d = a && sel >= 0 ? a.all[sel] : a?.today;
  const xf = (x: number) => new Date(x).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric' });

  return (
    <>
      <Panel title={`Last ${cl.data?.window ?? 92} days`} code="ENV-HST" of={cl} className={className ?? 'm6 l7'} actions={<Seg value={metric} onChange={setMetric} label="Metric" options={METRICS} />}>
        <Gate of={cl} lines={6} isEmpty={(x) => x.days.length < 8}>
          {(c) => (
            <>
              <Calendar days={c.days} metric={metric} sel={sel < 0 ? c.days.length - 1 : sel} onSel={setSel} />
              {d && (
                <div className="hist-day">
                  <div className="row between" style={{ marginBottom: 6 }}>
                    <b className="num">{dateLabel(d).toUpperCase()}</b>
                    <span className="tag">{d === a?.today ? 'Today · incomplete' : wxText(d.code)}</span>
                  </div>
                  <div className="stats">
                    <Stat label="High" value={F.temp(d.tmax).v} unit={F.temp(d.tmax).u} size="sm" />
                    <Stat label="Low" value={F.temp(d.tmin).v} unit={F.temp(d.tmin).u} size="sm" />
                    <Stat label="Rain" value={F.precip(d.precip).v} unit={F.precip(d.precip).u} size="sm" />
                    <Stat label="Peak gust" value={F.speed(d.gust).v} unit={F.speed(d.gust).u} size="sm" />
                    <Stat label="Sunshine" value={d.sun === null ? '—' : d.sun.toFixed(1)} unit="h" size="sm" />
                  </div>
                </div>
              )}
              <div style={{ marginTop: 10 }}>
                <Src of={cl} />
                <div className="src">Each square is one day; brighter means more. The outlined square is today. Tap a day for its values.</div>
              </div>
            </>
          )}
        </Gate>
      </Panel>

      <Panel title="Records in the window" code="ENV-REC" of={cl} className="m6 l5">
        <Gate of={cl} lines={5} isEmpty={() => !a}>
          {() =>
            a && (
              <>
                <dl className="kv hist-rec">
                  <dt>Warmest day</dt><dd>{a.warm ? <>{F.qs(F.temp(a.warm.tmax))} <span className="faint">{shortDate(a.warm)}</span></> : '—'}</dd>
                  <dt>Coldest night</dt><dd>{a.cold ? <>{F.qs(F.temp(a.cold.tmin))} <span className="faint">{shortDate(a.cold)}</span></> : '—'}</dd>
                  <dt>Wettest day</dt><dd>{a.wettest && (a.wettest.precip ?? 0) > 0 ? <>{F.qs(F.precip(a.wettest.precip))} <span className="faint">{shortDate(a.wettest)}</span></> : 'no measurable rain'}</dd>
                  <dt>Strongest gust</dt><dd>{a.windiest ? <>{F.qs(F.speed(a.windiest.gust))} <span className="faint">{shortDate(a.windiest)}</span></> : '—'}</dd>
                  <dt>Sunniest day</dt><dd>{a.sunniest ? <>{a.sunniest.sun!.toFixed(1)} h <span className="faint">{shortDate(a.sunniest)}</span></> : '—'}</dd>
                  <dt>Total rain</dt><dd>{F.qs(F.precip(a.total))} <span className="faint">{a.wet} wet days</span></dd>
                  <dt>Dry spell now</dt><dd>{a.dry} d <span className="faint">longest {a.longestDry} d</span></dd>
                  <dt>Frost nights</dt><dd>{a.frost}</dd>
                  <dt>Mean high / low</dt><dd>{F.temp(a.meanHigh).v}° / {F.qs(F.temp(a.meanLow))}</dd>
                </dl>
                <div className="note" style={{ marginTop: 10 }}>
                  {a.rankHigh !== null && <div>Today’s forecast high of {F.qs(F.temp(a.today.tmax))} would be the <b>{ordinal(a.rankHigh)} warmest</b> of the last {a.past.length} days.</div>}
                  {a.rankLow !== null && <div>Today’s low of {F.qs(F.temp(a.today.tmin))} would be the <b>{ordinal(a.rankLow)} coldest</b>.</div>}
                  {a.mean7 !== null && a.mean30 !== null && (
                    <div>
                      The last 7 days averaged {F.qs(F.temp(a.mean7))} for highs — {Math.abs(a.mean7 - a.mean30) < 0.5 ? 'about the same as' : <b>{F.temp(Math.abs(a.mean7 - a.mean30) + (F.temp(0).u === '°F' ? -160 / 9 : 0), 1).v}° {a.mean7 > a.mean30 ? 'warmer' : 'cooler'} than</b>} the 30 days before.
                    </div>
                  )}
                </div>
                <div className="src" style={{ marginTop: 8 }}>“Record” means within these {a.past.length} days only. Longer climate history is not available from a keyless source this app can reach.</div>
              </>
            )
          }
        </Gate>
      </Panel>

      <Panel title="Temperature range" code="ENV-RNG" of={cl} className="m6 l7">
        <Gate of={cl} lines={5} isEmpty={() => !a}>
          {() => (
            <>
              <LineChart series={series} height={bp === 'n' ? 150 : 180} xFormat={xf} yFormat={(y) => `${Math.round(y)}°`} xTicks={bp === 'n' ? 3 : 6} ariaLabel="Daily high and low temperature" />
              <Legend items={[{ name: `High ${F.temp(0).u}`, color: 'warn' }, { name: 'Low', color: 'blue' }]} />
            </>
          )}
        </Gate>
      </Panel>
      <Panel title="Daily precipitation" code="ENV-PCP" of={cl} className="m6 l5">
        <Gate of={cl} lines={5} isEmpty={() => !a}>
          {() => <LineChart series={rain} height={bp === 'n' ? 130 : 180} xFormat={xf} yFormat={(y) => `${y}`} yDomain={[0, 'auto']} xTicks={3} ariaLabel={`Daily precipitation in ${F.precip(0).u}`} />}
        </Gate>
        <div className="src" style={{ marginTop: 6 }}>Units: {F.precip(0).u} per day · model analysis, not a rain gauge</div>
      </Panel>
    </>
  );
}
