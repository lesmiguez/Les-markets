import { useMemo, useState } from 'react';
import './enviro.css';
import { useSource, type Live } from '../../core/data';
import { useLocation, startGps } from '../../core/location';
import { useSettings, patchSettings } from '../../core/settings';
import { go } from '../../core/router';
import { sunTimes } from '../../core/astro';
import { compassPoint, toDD } from '../../core/geo';
import * as F from '../../core/format';
import { weather, wxText, wxKind, pressureTendency, localAlerts, nwsPoint, sevClass, type Weather, type WxAlert, type WxHour } from '../../sources/weather';
import { Panel, Gate, Src, Stat, Seg, Sheet, Icon, Empty, LineChart, Legend, Tabs, useBp, useNow, type ChartSeries } from '../../ui';
import { Radar } from './Radar';
import { SunPanel, MoonPanel } from './Sky';
import { WindMap } from './WindMap';
import { Timeline } from './Timeline';
import { History } from './History';
import { Tendency, Convection, Profile, Storms } from './Atmos';

// ── Condition glyph ──────────────────────────────────────────

export function Glyph({ code, day = true, size = 22 }: { code: number; day?: boolean; size?: number }) {
  const k = wxKind(code);
  const cloud = 'M6.5 17.5h10.2a3.6 3.6 0 0 0 .5-7.16A5.4 5.4 0 0 0 6.9 11.2 3.2 3.2 0 0 0 6.500 17.500Z';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}>
      {k === 'clear' && day && <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.600l1.400 1.400M17 17l1.400 1.400M18.400 5.600 17 7M7 17l-1.400 1.400" />}
      {k === 'clear' && !day && <path d="M19 14.500A7.500 7.500 0 0 1 9.500 5 7.500 7.500 0 1 0 19 14.500Z" />}
      {k === 'cloud' && (
        <>
          {code === 2 && (day ? <path d="M15.500 6.200a3.200 3.200 0 0 1 4.300 4.300M17 2.800v1.200M21.200 7h-1.200M20.200 4l-.9.9" opacity={0.7} /> : <path d="M20.500 7.500a3.600 3.600 0 0 1-4.500-4.500 3.600 3.600 0 1 0 4.500 4.500Z" opacity={0.7} />)}
          <path d={cloud} />
        </>
      )}
      {k === 'fog' && <path d="M4 9h16M6 13h12M4 17h16M8 5h8" />}
      {k === 'rain' && (
        <>
          <path d={cloud} transform="translate(0,-3)" />
          <path d="M8.500 17.500l-1 3M12.500 17.500l-1 3M16.500 17.500l-1 3" />
        </>
      )}
      {k === 'snow' && (
        <>
          <path d={cloud} transform="translate(0,-3)" />
          <path d="M8 18.500h.01M12 18.500h.01M16 18.500h.01M10 21h.01M14 21h.01" strokeWidth={2} />
        </>
      )}
      {k === 'storm' && (
        <>
          <path d={cloud} transform="translate(0,-3)" />
          <path d="M12.500 15.500l-2.500 3.500h3l-1.500 3" />
        </>
      )}
    </svg>
  );
}

// ── Location strip ───────────────────────────────────────────

function LocationStrip({ wx }: { wx: Live<Weather> }) {
  const s = useSettings();
  const { loc, gps } = useLocation();
  const now = useNow(30_000);
  const tz = wx.data?.tz;
  const gpsNote = s.activeLocation === 'gps' && loc.source !== 'gps'
    ? gps.status === 'denied' ? 'Location permission denied — using saved fallback'
      : gps.status === 'prompting' ? 'Waiting for device position — showing saved fallback'
      : gps.status === 'unavailable' ? 'Geolocation not supported — using saved fallback'
      : gps.status === 'error' ? `${gps.error ?? 'Position unavailable'} — using saved fallback`
      : 'Device position not requested — using saved fallback'
    : null;
  return (
    <section className="env-loc" aria-label="Location">
      <div className="env-loc-main">
        <Icon name="locate" className={loc.source === 'gps' ? 'ok' : 'faint'} />
        <div className="grow">
          <div className="row" style={{ gap: 8 }}>
            <h2 className="trunc">{loc.source === 'gps' ? wx.data ? 'Device position' : loc.name : loc.name}</h2>
            <span className={`tag ${loc.source === 'gps' ? 'ok' : ''}`}>{loc.source === 'gps' ? `GPS ±${Math.round(loc.accuracy ?? 0)} m` : 'Saved'}</span>
          </div>
          <div className="mono faint env-loc-meta">
            {toDD(loc.lat, loc.lon, 4)}
            {wx.data && <> · {F.qs(F.len(wx.data.elevation))} · {F.clock(now, tz)} {wx.data.tzAbbr}</>}
          </div>
        </div>
      </div>
      <div className="chips scroll env-loc-pick" role="group" aria-label="Choose location">
        <button className={`chip ${s.activeLocation === 'gps' ? 'on' : ''}`} onClick={() => (patchSettings({ activeLocation: 'gps' }), startGps())}>
          <Icon name="locate" size={11} /> Device GPS
        </button>
        {s.locations.map((l) => (
          <button key={l.id} className={`chip ${s.activeLocation === l.id ? 'on' : ''}`} onClick={() => patchSettings({ activeLocation: l.id })}>{l.name}</button>
        ))}
        <button className="chip" onClick={() => go('settings/locations')}><Icon name="edit" size={11} /> Manage</button>
      </div>
      {gpsNote && <div className="note warn env-loc-note">{gpsNote}</div>}
    </section>
  );
}

// ── Current conditions ───────────────────────────────────────

function Current({ wx, className }: { wx: Live<Weather>; className?: string }) {
  return (
    <Panel title="Current conditions" code="ENV-NOW" of={wx} className={className}>
      <Gate of={wx} lines={4}>
        {(w) => {
          const c = w.current;
          const t = F.temp(c.temp);
          const today = w.daily.find((d) => d.t <= c.t + 12 * 3600_000 && d.t > c.t - 24 * 3600_000) ?? w.daily[0];
          return (
            <>
              <div className="env-now">
                <div className="env-now-t">
                  <span className="num">{t.v}</span>
                  <small>{t.u}</small>
                </div>
                <div className="grow">
                  <div className="row ac" style={{ gap: 8 }}>
                    <Glyph code={c.code} day={c.isDay} size={28} />
                    <span className="env-now-c">{wxText(c.code)}</span>
                  </div>
                  <div className="mono dim" style={{ fontSize: 'var(--fs-sm)', marginTop: 4 }}>
                    Feels {F.qs(F.temp(c.feels))}
                    {today && <> · H {F.temp(today.tmax).v}° L {F.temp(today.tmin).v}°</>}
                  </div>
                  <div className="mono faint" style={{ fontSize: 'var(--fs-xs)', marginTop: 2 }}>valid {F.clock(c.t, w.tz)} {w.tzAbbr}</div>
                </div>
              </div>
              <div className="stats" style={{ marginTop: 12 }}>
                <Stat size="sm" label="Humidity" value={c.rh} unit="%" />
                <Stat size="sm" label="Dew point" value={F.temp(c.dew).v} unit={F.temp(c.dew).u} />
                <Stat size="sm" label="Cloud" value={c.cloud} unit="%" />
                <Stat size="sm" label="Visibility" value={F.visibility(c.vis).v} unit={F.visibility(c.vis).u} />
                <Stat size="sm" label="UV index" value={c.uv === null ? '—' : c.uv.toFixed(1)} tone={c.uv !== null && c.uv >= 8 ? 'crit' : c.uv !== null && c.uv >= 6 ? 'warn' : ''} />
                <Stat size="sm" label="Precip (1h)" value={F.precip(c.precip).v} unit={F.precip(c.precip).u} />
              </div>
              <div className="note" style={{ marginTop: 10 }}>Model analysis for this grid point ({F.qs(F.len(w.elevation))} elevation), not a station observation.</div>
              <div style={{ marginTop: 6 }}><Src of={wx} /></div>
            </>
          );
        }}
      </Gate>
    </Panel>
  );
}

function WindRose({ dir, size = 132 }: { dir: number; size?: number }) {
  const r = size / 2 - 14;
  const ticks = Array.from({ length: 36 }, (_, i) => i * 10);
  return (
    <svg width={size} height={size} viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`} role="img" aria-label={`Wind from ${compassPoint(dir)}, ${Math.round(dir)} degrees`} style={{ flex: 'none' }}>
      <circle r={r} fill="var(--bg0)" stroke="var(--line2)" />
      <circle r={r * 0.55} fill="none" stroke="var(--line)" />
      {ticks.map((a) => {
        const major = a % 90 === 0, mid = a % 30 === 0;
        const l = major ? 7 : mid ? 5 : 3;
        return <line key={a} x1={0} y1={-r} x2={0} y2={-r + l} stroke={major ? 'var(--tx1)' : 'var(--line3)'} transform={`rotate(${a})`} />;
      })}
      {(['N', 'E', 'S', 'W'] as const).map((p, i) => {
        const a = (i * 90 * Math.PI) / 180;
        return <text key={p} x={Math.sin(a) * (r + 8)} y={-Math.cos(a) * (r + 8) + 3} textAnchor="middle" className="env-rose-t" fill={p === 'N' ? 'var(--ac)' : 'var(--tx2)'}>{p}</text>;
      })}
      {/* Arrow flies downwind: tail on the bearing the wind comes from. */}
      <g transform={`rotate(${dir})`} style={{ transition: 'transform 0.6s ease' }}>
        <circle cx={0} cy={-r} r={3} fill="var(--ac)" />
        <line x1={0} y1={-r + 4} x2={0} y2={r * 0.5} stroke="var(--ac)" strokeWidth={1.6} />
        <path d={`M0,${r * 0.72}L-5.500,${r * 0.42}L5.500,${r * 0.42}Z`} fill="var(--ac)" />
      </g>
      <circle r={2} fill="var(--tx0)" />
    </svg>
  );
}

function Wind({ wx, className }: { wx: Live<Weather>; className?: string }) {
  return (
    <Panel title="Wind" code="ENV-WND" of={wx} className={className}>
      <Gate of={wx}>
        {(w) => {
          const c = w.current;
          const sp = F.speed(c.wind), gu = F.speed(c.gust);
          const next = w.hourly.filter((h) => h.t > c.t && h.t <= c.t + 12 * 3600_000);
          const peak = next.reduce<WxHour | null>((a, h) => (!a || h.gust > a.gust ? h : a), null);
          return (
            <div className="env-wind">
              <WindRose dir={c.dir} />
              <div className="col grow" style={{ gap: 8 }}>
                <Stat label="Speed" value={sp.v} unit={sp.u} />
                <Stat size="sm" label="Gusts" value={gu.v} unit={gu.u} tone={c.gust >= 62 ? 'crit' : c.gust >= 40 ? 'warn' : ''} />
                <Stat size="sm" label="From" value={compassPoint(c.dir)} unit={`${Math.round(c.dir)}°`} />
                {peak && <div className="mono faint" style={{ fontSize: 'var(--fs-xs)' }}>12h peak gust {F.qs(F.speed(peak.gust))} at {F.clock(peak.t, w.tz)}</div>}
              </div>
            </div>
          );
        }}
      </Gate>
    </Panel>
  );
}

const imp = (units: string) => units === 'imperial';
const cv = {
  temp: (c: number, u: string) => (imp(u) ? (c * 9) / 5 + 32 : c),
  speed: (k: number, u: string) => (imp(u) ? k * 0.621371 : k),
  press: (h: number, u: string) => (imp(u) ? h * 0.0295299830714 : h),
  precip: (m: number, u: string) => (imp(u) ? m / 25.4 : m),
};

function Pressure({ wx, className }: { wx: Live<Weather>; className?: string }) {
  const s = useSettings();
  return (
    <Panel title="Pressure" code="ENV-BAR" of={wx} className={className}>
      <Gate of={wx}>
        {(w) => {
          const c = w.current;
          const p = F.pressure(c.pressure);
          const t = pressureTendency(w.pressureTrend3h);
          const past = w.hourly.filter((h) => h.t >= c.t - 24 * 3600_000 && h.t <= c.t + 6 * 3600_000 && Number.isFinite(h.pressure));
          const d = w.pressureTrend3h;
          return (
            <>
              <div className="row between" style={{ alignItems: 'flex-end' }}>
                <Stat label="Sea level" value={p.v} unit={p.u} />
                <div className="right">
                  <div className={`row ${t.cls}`} style={{ gap: 4, justifyContent: 'flex-end' }}>
                    <Icon name={d === null || Math.abs(d) < 1 ? 'minus' : d > 0 ? 'chevU' : 'chevD'} size={13} />
                    <span className="lbl" style={{ color: 'inherit' }}>{t.label}</span>
                  </div>
                  <div className="mono dim" style={{ fontSize: 'var(--fs-sm)' }}>{d === null ? '—' : `${F.signed(d, 1)} hPa / 3 h`}</div>
                </div>
              </div>
              <div style={{ marginTop: 8 }}>
                <LineChart
                  height={92}
                  ariaLabel="Barograph, last 24 hours"
                  series={[{ name: 'MSL pressure', color: 'vio', area: true, points: past.map((h) => ({ x: h.t, y: cv.press(h.pressure, s.units) })) }]}
                  xFormat={(x) => F.clock(x, w.tz)}
                  yFormat={(y) => y.toFixed(imp(s.units) ? 2 : 0)}
                  mark={c.t}
                  yTicks={2}
                  xTicks={3}
                />
              </div>
              <div className="row between mono faint" style={{ fontSize: 'var(--fs-xs)', marginTop: 4 }}>
                <span>barograph −24 h → +6 h forecast</span>
                <span>station {F.qs(F.pressure(c.surfacePressure))}</span>
              </div>
            </>
          );
        }}
      </Gate>
    </Panel>
  );
}

// ── Trend charts ─────────────────────────────────────────────

type Metric = 'temp' | 'pressure' | 'wind' | 'precip';
type Span = '24h' | '48h' | '7d';
const SPANS: Record<Span, [number, number]> = { '24h': [-12, 24], '48h': [-24, 48], '7d': [-24, 168] };
const METRICS: { v: Metric; l: string }[] = [{ v: 'temp', l: 'Temp' }, { v: 'pressure', l: 'Pressure' }, { v: 'wind', l: 'Wind' }, { v: 'precip', l: 'Precip' }];

function TrendChart({ w, metric, span, lat, lon, height }: { w: Weather; metric: Metric; span: Span; lat: number; lon: number; height: number }) {
  const s = useSettings();
  const u = s.units;
  const now = w.current.t;
  const [a, b] = SPANS[span];
  const from = now + a * 3600_000, to = now + b * 3600_000;
  const hours = useMemo(() => w.hourly.filter((h) => h.t >= from && h.t <= to), [w, from, to]);
  const bands = useMemo(() => {
    const out: { from: number; to: number }[] = [];
    for (let t = from - 86400_000; t <= to + 86400_000; t += 86400_000) {
      const today = sunTimes(t, lat, lon), next = sunTimes(t + 86400_000, lat, lon);
      if (today.sunset !== undefined && next.sunrise !== undefined && next.sunrise > today.sunset) out.push({ from: today.sunset, to: next.sunrise });
    }
    return out;
  }, [from, to, lat, lon]);
  const xf = (x: number) => (span === '7d' ? `${F.dayName(x, w.tz)} ${F.clock(x, w.tz)}` : `${F.dayName(x, w.tz)} ${F.clock(x, w.tz)}`);
  const pts = (f: (h: WxHour) => number | null) => hours.map((h) => ({ x: h.t, y: f(h) }));
  let series: ChartSeries[];
  let yf: (y: number) => string;
  let extra: Partial<React.ComponentProps<typeof LineChart>> = {};
  let title: string;
  let unit: string;
  if (metric === 'temp') {
    unit = imp(u) ? '°F' : '°C';
    title = 'Temperature & dew point';
    series = [
      { name: 'Temp', color: 'warn', area: true, points: pts((h) => cv.temp(h.temp, u)) },
      { name: 'Dew pt', color: 'blue', dashed: true, points: pts((h) => cv.temp(h.dew, u)) },
    ];
    yf = (y) => `${y.toFixed(0)}°`;
    const frz = imp(u) ? 32 : 0;
    if (hours.some((h) => cv.temp(h.temp, u) <= frz + 6)) extra.refs = [{ y: frz, label: 'FREEZING', color: 'blue' }];
  } else if (metric === 'pressure') {
    unit = imp(u) ? 'inHg' : 'hPa';
    title = 'Sea-level pressure';
    series = [{ name: 'MSL', color: 'vio', area: true, points: pts((h) => cv.press(h.pressure, u)) }];
    yf = (y) => y.toFixed(imp(u) ? 2 : 0);
  } else if (metric === 'wind') {
    unit = imp(u) ? 'mph' : 'km/h';
    title = 'Wind speed & gusts';
    series = [
      { name: 'Gust', color: 'dim', dashed: true, points: pts((h) => cv.speed(h.gust, u)) },
      { name: 'Wind', color: 'ac', area: true, points: pts((h) => cv.speed(h.wind, u)) },
    ];
    yf = (y) => y.toFixed(0);
    extra.yDomain = [0, 'auto'];
  } else {
    unit = '%';
    title = 'Precip probability';
    series = [{ name: 'PoP', color: 'blue', bars: true, points: pts((h) => h.pop) }];
    yf = (y) => `${y.toFixed(0)}%`;
    extra.yDomain = [0, 100];
  }
  const fut = hours.filter((h) => h.t > now);
  const total = fut.reduce((x, h) => x + (h.precip || 0), 0);
  return (
    <div className="env-chart">
      <div className="row between" style={{ marginBottom: 4 }}>
        <span className="lbl">{title} <span className="faint">· {unit}</span></span>
        {series.length > 1 && <Legend items={series.map((x) => ({ name: x.name, color: x.color }))} />}
        {metric === 'precip' && <span className="mono faint" style={{ fontSize: 'var(--fs-xs)' }}>fcst total {F.qs(F.precip(total))}</span>}
      </div>
      <LineChart series={series} height={height} xFormat={xf} yFormat={yf} mark={now} bands={bands} xTicks={span === '7d' ? 4 : 3} ariaLabel={title} {...extra} />
    </div>
  );
}

function Trends({ wx, className }: { wx: Live<Weather>; className?: string }) {
  const bp = useBp();
  const { loc } = useLocation();
  const [span, setSpan] = useState<Span>('48h');
  const [metric, setMetric] = useState<Metric>('temp');
  return (
    <Panel title="Atmospheric trends" code="ENV-TRD" of={wx} className={className} expandable actions={bp === 'n' ? undefined : <Seg value={span} options={['24h', '48h', '7d'] as const} onChange={setSpan} label="Chart range" />}>
      <Gate of={wx} lines={5}>
        {(w) =>
          bp === 'n' ? (
            <>
              <div className="row between wrap" style={{ marginBottom: 8, gap: 6 }}>
                <Seg value={metric} options={METRICS} onChange={setMetric} label="Chart metric" />
                <Seg value={span} options={['24h', '48h', '7d'] as const} onChange={setSpan} label="Chart range" />
              </div>
              <TrendChart w={w} metric={metric} span={span} lat={loc.lat} lon={loc.lon} height={170} />
              <div className="src" style={{ marginTop: 6 }}>Shaded bands = night (computed) · dashed vertical = now · drag to inspect</div>
            </>
          ) : (
            <>
              <div className="env-charts">
                {METRICS.map((m) => <TrendChart key={m.v} w={w} metric={m.v} span={span} lat={loc.lat} lon={loc.lon} height={150} />)}
              </div>
              <div className="src" style={{ marginTop: 6 }}>Shaded bands = night (computed) · dashed vertical = now · hover to inspect · past hours are model analysis</div>
            </>
          )
        }
      </Gate>
    </Panel>
  );
}

// ── Hourly & daily ───────────────────────────────────────────

function isDayAt(t: number, w: Weather): boolean {
  for (const d of w.daily) if (t >= d.sunrise && t < d.sunset) return true;
  return false;
}

function Hourly({ wx, className }: { wx: Live<Weather>; className?: string }) {
  return (
    <Panel title="Next 24 hours" code="ENV-HRS" of={wx} className={className} flush>
      <Gate of={wx}>
        {(w) => {
          const hrs = w.hourly.filter((h) => h.t > w.current.t - 3600_000).slice(0, 25);
          return (
            <div className="env-hours" tabIndex={0} aria-label="Hourly forecast, scroll horizontally">
              {hrs.map((h, i) => (
                <div key={h.t} className={`env-hour ${i === 0 ? 'now' : ''}`}>
                  <span className="lbl">{i === 0 ? 'NOW' : F.clock(h.t, w.tz)}</span>
                  <span className="dim"><Glyph code={h.code} day={isDayAt(h.t, w)} size={20} /></span>
                  <span className="num env-hour-t">{F.temp(h.temp).v}°</span>
                  <span className={`num env-hour-p ${h.pop !== null && h.pop >= 50 ? 'blue' : 'faint'}`}>{h.pop === null ? '—' : `${h.pop}%`}</span>
                  <span className="env-hour-w faint">
                    <svg width="10" height="10" viewBox="-5 -5 10 10" style={{ transform: `rotate(${h.dir + 180}deg)` }} aria-hidden="true"><path d="M0,-4L3,3L0,1.500L-3,3Z" fill="currentColor" /></svg>
                    <span className="num">{F.speed(h.wind).v}</span>
                  </span>
                </div>
              ))}
            </div>
          );
        }}
      </Gate>
    </Panel>
  );
}

function Daily({ wx, className }: { wx: Live<Weather>; className?: string }) {
  return (
    <Panel title="Extended forecast" code="ENV-EXT" of={wx} className={className} flush>
      <Gate of={wx} lines={6}>
        {(w) => {
          const days = w.daily.filter((d) => d.sunset > w.current.t - 6 * 3600_000).slice(0, 8);
          const lo = Math.min(...days.map((d) => d.tmin)), hi = Math.max(...days.map((d) => d.tmax));
          const span = hi - lo || 1;
          return (
            <div className="env-days">
              {days.map((d, i) => (
                <div key={d.t} className="env-day">
                  <span className="env-day-n"><b>{i === 0 && d.sunrise < w.current.t + 12 * 3600_000 && d.sunset > w.current.t - 12 * 3600_000 ? 'TODAY' : F.dayName(d.sunrise, w.tz)}</b><i className="faint">{F.dateShort(d.sunrise, w.tz)}</i></span>
                  <span className="dim" title={wxText(d.code)}><Glyph code={d.code} size={20} /></span>
                  <span className={`num env-day-p ${d.pop !== null && d.pop >= 50 ? 'blue' : 'faint'}`}>{d.pop === null ? '—' : `${d.pop}%`}</span>
                  <span className="num dim right">{F.temp(d.tmin).v}°</span>
                  <span className="env-range" aria-hidden="true"><i style={{ left: `${((d.tmin - lo) / span) * 100}%`, right: `${((hi - d.tmax) / span) * 100}%` }} /></span>
                  <span className="num">{F.temp(d.tmax).v}°</span>
                  <span className="env-day-x mono faint from-m">{compassPoint(d.dir)} {F.speed(d.wind).v} g{F.speed(d.gust).v} · UV {d.uv === null ? '—' : d.uv.toFixed(0)} · {F.precip(d.precip).v}{F.precip(d.precip).u}</span>
                </div>
              ))}
              <div className="src" style={{ padding: '6px 10px' }}>PoP = max hourly precipitation probability · range bars share one scale across the period</div>
            </div>
          );
        }}
      </Gate>
    </Panel>
  );
}

// ── NWS alerts and narrative ─────────────────────────────────

function Alerts({ className }: { className?: string }) {
  const al = useSource(localAlerts);
  const now = useNow(60_000);
  const [open, setOpen] = useState<WxAlert | null>(null);
  const tz = useSource(weather).data?.tz;
  return (
    <Panel title="Severe weather alerts" code="ENV-ALR" of={al} className={className} flush>
      <Gate of={al}>
        {(d) =>
          !d.covered ? (
            <Empty title="Outside NWS coverage">The National Weather Service issues alerts for the United States and its territories only. No alert feed is available for this position.</Empty>
          ) : !d.alerts.length ? (
            <div className="state"><Icon name="shield" className="ok" size={22} /><b className="ok">No active alerts</b>No watches, warnings or advisories are in effect for this point.</div>
          ) : (
            <div className="list">
              {d.alerts.map((a) => (
                <button key={a.id} className={`li env-alert ${sevClass(a.severity)}`} onClick={() => setOpen(a)}>
                  <Icon name="alert" className={sevClass(a.severity)} />
                  <div className="grow">
                    <div className="t">{a.event}</div>
                    <div className="m trunc">{a.severity} · {a.ends ? `until ${F.stamp(a.ends, tz)}` : 'no end time'} · {a.sender}</div>
                  </div>
                  <Icon name="chevR" className="faint" size={13} />
                </button>
              ))}
            </div>
          )
        }
      </Gate>
      <div style={{ padding: '6px 10px 8px' }}><Src of={al} /></div>
      {open && (
        <Sheet title={open.event} onClose={() => setOpen(null)} wide>
          <div className="row wrap" style={{ gap: 6, marginBottom: 10 }}>
            <span className={`tag ${sevClass(open.severity)}`}>{open.severity}</span>
            {open.urgency && <span className="tag">Urgency {open.urgency}</span>}
            {open.certainty && <span className="tag">Certainty {open.certainty}</span>}
          </div>
          <p style={{ fontWeight: 500, marginBottom: 10 }}>{open.headline}</p>
          <dl className="kv" style={{ marginBottom: 10 }}>
            <dt>Issued</dt><dd>{F.stamp(open.sent, tz)} · {F.rel(open.sent, now)}</dd>
            <dt>Onset</dt><dd>{F.stamp(open.onset, tz)}</dd>
            <dt>Ends</dt><dd>{open.ends ? `${F.stamp(open.ends, tz)} · ${F.rel(open.ends, now)}` : '—'}</dd>
            <dt>Issuer</dt><dd>{open.sender}</dd>
          </dl>
          <div className="lbl" style={{ marginBottom: 4 }}>Area</div>
          <p className="dim" style={{ marginBottom: 10 }}>{open.area}</p>
          {open.description && (<><div className="lbl" style={{ marginBottom: 4 }}>Description</div><pre className="env-pre">{open.description}</pre></>)}
          {open.instruction && (<><div className="lbl" style={{ margin: '10px 0 4px' }}>Instructions</div><pre className="env-pre note warn">{open.instruction}</pre></>)}
          <div className="src" style={{ marginTop: 10 }}>SOURCE <a href={open.url} target="_blank" rel="noreferrer">alerts.weather.gov</a> · NOAA / National Weather Service</div>
        </Sheet>
      )}
    </Panel>
  );
}

function Nws({ className }: { className?: string }) {
  const pt = useSource(nwsPoint);
  const [tab, setTab] = useState<'forecast' | 'afd'>('forecast');
  const tz = useSource(weather).data?.tz;
  return (
    <Panel title="NWS forecast office" code="ENV-NWS" of={pt} className={`${className ?? ''} env-nws`} expandable>
      <Gate of={pt} lines={5}>
        {(d) =>
          !d.covered ? (
            <Empty title="Outside NWS coverage">NWS forecasts and discussions are published for the United States and its territories only.</Empty>
          ) : (
            <>
              <div style={{ marginBottom: 8 }}><Seg value={tab} options={[{ v: 'forecast', l: 'Forecast' }, { v: 'afd', l: 'Discussion' }]} onChange={setTab} label="NWS product" /></div>
              <div className="row wrap mono faint" style={{ fontSize: 'var(--fs-xs)', gap: 10, marginBottom: 8 }}>
                <span>OFFICE <span className="ac">{d.office ?? '—'}</span></span>
                {d.place && <span>GRID POINT NEAR <span className="dim">{d.place}</span></span>}
                {d.zone && <span>ZONE <span className="dim">{d.zone}</span></span>}
              </div>
              {tab === 'forecast' ? (
                d.periods.length ? (
                  <div className="env-periods">
                    {d.periods.map((p) => (
                      <div key={p.start} className="env-period">
                        <div className="row between">
                          <b>{p.name}</b>
                          <span className={`num ${p.isDay ? 'warn' : 'blue'}`}>{p.temp}°{p.unit}</span>
                        </div>
                        <div className="mono faint" style={{ fontSize: 'var(--fs-xs)' }}>{p.short}{p.wind ? ` · ${p.wind}` : ''}{p.pop ? ` · PoP ${p.pop}%` : ''}</div>
                        <p className="dim">{p.detail}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Empty title="Forecast not published">The office returned no forecast periods for this grid point.</Empty>
                )
              ) : d.discussion ? (
                <>
                  <div className="mono faint" style={{ fontSize: 'var(--fs-xs)', marginBottom: 6 }}>AREA FORECAST DISCUSSION · issued {F.stamp(d.discussion.issued, tz)} · {F.rel(d.discussion.issued)} · expand panel for full-screen reading</div>
                  <pre className="env-pre env-afd" tabIndex={0}>{d.discussion.text.trim()}</pre>
                </>
              ) : (
                <Empty title="No discussion available">The forecast office has not published an Area Forecast Discussion, or it could not be retrieved.</Empty>
              )}
              <div style={{ marginTop: 8 }}><Src of={pt} /></div>
            </>
          )
        }
      </Gate>
    </Panel>
  );
}

// ── Module ───────────────────────────────────────────────────

const TABS = [
  { id: 'now', label: 'Now' },
  { id: 'wind', label: 'Wind' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'atmosphere', label: 'Atmosphere' },
  { id: 'history', label: 'History' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export default function Enviro({ sub }: { sub: string }) {
  const wx = useSource(weather);
  const { loc } = useLocation();
  const tz = wx.data?.tz;
  const tab: TabId = TABS.some((t) => t.id === sub) ? (sub as TabId) : 'now';
  return (
    <>
      <Tabs value={tab} tabs={TABS} onChange={(t) => go(t === 'now' ? 'enviro' : `enviro/${t}`)} />
      <div className="deck env">
        <LocationStrip wx={wx} />
        {tab === 'now' && (
          <>
            <Current wx={wx} className="m6 l5" />
            <Wind wx={wx} className="m3 l3" />
            <Pressure wx={wx} className="m3 l4" />
            <Alerts className="m6 l4" />
            <Trends wx={wx} className="m6 l8" />
            <Hourly wx={wx} className="m6 l12" />
            <Radar lat={loc.lat} lon={loc.lon} tz={tz} className="m6 l6" />
            <Daily wx={wx} className="m6 l6" />
            <SunPanel lat={loc.lat} lon={loc.lon} tz={tz} className="m3 l4" />
            <MoonPanel lat={loc.lat} lon={loc.lon} tz={tz} className="m3 l4" />
            <Nws className="m6 l4" />
          </>
        )}
        {tab === 'wind' && (
          <>
            <WindMap lat={loc.lat} lon={loc.lon} className="m6 l8 wnd-panel" />
            <Wind wx={wx} className="m3 l4" />
            <Storms lat={loc.lat} lon={loc.lon} className="m3 l4" />
          </>
        )}
        {tab === 'timeline' && (
          <>
            <Timeline lat={loc.lat} lon={loc.lon} className="m6 l12" />
            <SunPanel lat={loc.lat} lon={loc.lon} tz={tz} className="m3 l6" />
            <MoonPanel lat={loc.lat} lon={loc.lon} tz={tz} className="m3 l6" />
          </>
        )}
        {tab === 'atmosphere' && (
          <>
            <Tendency className="m6 l6" />
            <Convection className="m6 l6" />
            <Profile className="m6 l8" />
            <Storms lat={loc.lat} lon={loc.lon} className="m6 l4" />
          </>
        )}
        {tab === 'history' && <History />}
      </div>
    </>
  );
}
