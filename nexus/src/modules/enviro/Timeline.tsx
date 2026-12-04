import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSource } from '../../core/data';
import { moonPhase, sunPosition, sunTimes } from '../../core/astro';
import { compassPoint } from '../../core/geo';
import * as F from '../../core/format';
import { localAlerts, sevClass, wxText, type WxAlert } from '../../sources/weather';
import { atmos, type Atmos, type AtmosHour } from '../../sources/enviro-extra';
import { Gate, Panel, Src, useNow, useSize } from '../../ui';
import { tzDayStart } from './Sky';

/**
 * One aligned strip from 3 days back to 7 days ahead. Everything left of "now" is model
 * analysis, everything right of it is forecast; the boundary is drawn.
 */

const HOUR = 3600_000;
const ROWS = { head: 26, sky: 12, temp: 74, precip: 40, wind: 46, pres: 42, cloud: 30, alert: 13 };
const GAP = 8;

type Light = 'day' | 'civil' | 'nautical' | 'astro' | 'night';
const lightOf = (alt: number): Light => (alt > -0.833 ? 'day' : alt > -6 ? 'civil' : alt > -12 ? 'nautical' : alt > -18 ? 'astro' : 'night');
const LIGHT_LABEL: Record<Light, string> = { day: 'Daylight', civil: 'Civil twilight', nautical: 'Nautical twilight', astro: 'Astronomical twilight', night: 'Night' };
const LIGHT_FILL: Record<Light, string> = { day: 'var(--warn)', civil: 'color-mix(in srgb, var(--warn) 55%, var(--blue))', nautical: 'var(--blue)', astro: 'color-mix(in srgb, var(--blue) 45%, var(--bg0))', night: 'var(--bg3)' };

function MoonGlyph({ phase, x, y, r = 5 }: { phase: number; x: number; y: number; r?: number }) {
  // Lit limb is a semicircle; the terminator is an ellipse whose width follows the phase.
  const waxing = phase < 0.5;
  const k = Math.cos(phase * 2 * Math.PI); // 1 new … −1 full
  const rx = Math.abs(k) * r;
  const lit = `M${x},${y - r} A${r},${r} 0 0 ${waxing ? 1 : 0} ${x},${y + r} A${rx},${r} 0 0 ${(k > 0) === waxing ? 0 : 1} ${x},${y - r}Z`;
  return (
    <g>
      <circle cx={x} cy={y} r={r} fill="var(--bg3)" stroke="var(--line3)" strokeWidth={0.6} />
      <path d={lit} fill="var(--tx1)" />
    </g>
  );
}

function line(hours: AtmosHour[], get: (h: AtmosHour) => number | null, X: (i: number) => number, Y: (v: number) => number): string {
  let d = '', pen = false;
  hours.forEach((h, i) => {
    const v = get(h);
    if (v === null) return void (pen = false);
    d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`;
    pen = true;
  });
  return d;
}
const extent = (hours: AtmosHour[], ...gets: ((h: AtmosHour) => number | null)[]): [number, number] => {
  let lo = Infinity, hi = -Infinity;
  for (const h of hours) for (const g of gets) {
    const v = g(h);
    if (v !== null) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  }
  return Number.isFinite(lo) ? [lo, hi === lo ? lo + 1 : hi] : [0, 1];
};

function Strip({ a, alerts, lat, lon, now, onPick }: { a: Atmos; alerts: WxAlert[]; lat: number; lon: number; now: number; onPick: (i: number) => void }) {
  const [wrap, size] = useSize<HTMLDivElement>();
  const scroller = useRef<HTMLDivElement>(null);
  const hours = a.hours;
  const n = hours.length;
  const fit = size.w > 0 && size.w / n >= 4;
  const pxh = fit ? size.w / n : 7;
  const W = n * pxh;
  // When the strip scrolls, the cursor is the fixed centre line and scrolling scrubs.
  const pad = fit ? 0 : size.w / 2;
  const [cur, setCur] = useState(-1);
  const nowIdx = useMemo(() => {
    let k = 0;
    hours.forEach((h, i) => h.t <= now && (k = i));
    return k;
  }, [hours, now]);
  const idx = cur < 0 ? nowIdx : cur;
  useEffect(() => onPick(idx), [idx]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (!fit && scroller.current && size.w) scroller.current.scrollLeft = (nowIdx + 0.5) * pxh;
  }, [fit, size.w > 0, n]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeAlerts = alerts.filter((x) => (x.ends ?? Infinity) > hours[0].t && (x.onset ?? x.sent) < hours[n - 1].t).slice(0, 4);
  const yTemp = ROWS.head + ROWS.sky + GAP;
  const yPrecip = yTemp + ROWS.temp + GAP;
  const yWind = yPrecip + ROWS.precip + GAP;
  const yPres = yWind + ROWS.wind + GAP;
  const yCloud = yPres + ROWS.pres + GAP;
  const yAlert = yCloud + ROWS.cloud + GAP;
  const H = yAlert + Math.max(1, activeAlerts.length) * ROWS.alert + 4;

  const X = (i: number) => (i + 0.5) * pxh;
  const xt = (t: number) => ((t - hours[0].t) / HOUR + 0.5) * pxh;
  const scale = (lo: number, hi: number, top: number, h: number) => (v: number) => top + h - 3 - ((v - lo) / (hi - lo)) * (h - 8);

  const g = useMemo(() => {
    const [t0, t1] = extent(hours, (h) => h.temp, (h) => h.dew);
    const yT = scale(t0, t1, yTemp, ROWS.temp);
    const pMax = Math.max(2, ...hours.map((h) => h.precip ?? 0));
    const [, w1] = extent(hours, (h) => h.gust, (h) => h.wind);
    const yW = scale(0, Math.max(20, w1), yWind, ROWS.wind);
    const [p0, p1] = extent(hours, (h) => h.pressure);
    const yP = scale(p0 - 1, p1 + 1, yPres, ROWS.pres);
    // Light bands: merge consecutive hours of the same class.
    const light: { from: number; to: number; k: Light }[] = [];
    hours.forEach((h, i) => {
      const k = lightOf(sunPosition(h.t + HOUR / 2, lat, lon).altitude);
      const last = light[light.length - 1];
      if (last && last.k === k) last.to = i + 1;
      else light.push({ from: i, to: i + 1, k });
    });
    // Local days
    const days: { t: number; i: number }[] = [];
    let d0 = tzDayStart(hours[0].t, a.tz);
    while (d0 < hours[n - 1].t) {
      if (d0 >= hours[0].t - HOUR) days.push({ t: d0, i: (d0 - hours[0].t) / HOUR });
      d0 = tzDayStart(d0 + 26 * HOUR, a.tz);
    }
    const gustArea = (() => {
      const top = line(hours, (h) => h.gust, X, yW);
      if (!top) return '';
      return `${top}L${X(n - 1).toFixed(1)},${yWind + ROWS.wind - 3}L${X(0).toFixed(1)},${yWind + ROWS.wind - 3}Z`;
    })();
    return {
      yT, yW, yP, pMax, light, days, gustArea, t0, t1, p0, p1, w1: Math.max(20, w1),
      temp: line(hours, (h) => h.temp, X, yT), dew: line(hours, (h) => h.dew, X, yT),
      wind: line(hours, (h) => h.wind, X, yW), pres: line(hours, (h) => h.pressure, X, yP),
      freezeY: t0 < 0 && t1 > 0 ? yT(0) : null,
    };
  }, [hours, lat, lon, pxh, a.tz]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickAt = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect();
    setCur(Math.max(0, Math.min(n - 1, Math.floor((clientX - r.left) / pxh))));
  };
  const cx = X(idx);
  const labels: [number, string][] = [[yTemp, 'TEMP · DEW'], [yPrecip, 'PRECIP'], [yWind, 'WIND · GUST'], [yPres, 'PRESSURE'], [yCloud, 'CLOUD H/M/L'], [yAlert, 'ALERTS']];

  return (
    <div className="tl" ref={wrap}>
      <div
        className={`tl-scroll ${fit ? 'fit' : ''}`} ref={scroller}
        onScroll={fit ? undefined : (e) => setCur(Math.max(0, Math.min(n - 1, Math.floor(e.currentTarget.scrollLeft / pxh))))}
      >
        <svg
          width={W + pad * 2} height={H} role="img" aria-label="Ten-day environmental timeline" style={{ display: 'block' }}
          onPointerMove={fit ? (e) => pickAt(e.clientX, e.currentTarget.querySelector('g')!) : undefined}
          onPointerDown={fit ? (e) => pickAt(e.clientX, e.currentTarget.querySelector('g')!) : undefined}
        >
          <g transform={`translate(${pad},0)`}>
            <rect x={0} y={0} width={W} height={H} fill="transparent" />
            {/* past / forecast shading */}
            <rect x={0} y={ROWS.head} width={xt(now)} height={H - ROWS.head} fill="var(--bg1)" opacity={0.55} />
            {/* day separators and headers */}
            {g.days.map((d) => {
              const x = d.i * pxh;
              const mp = moonPhase(d.t + 12 * HOUR);
              const wide = pxh * 24 > 96;
              return (
                <g key={d.t}>
                  <line x1={x} x2={x} y1={0} y2={H} stroke="var(--line2)" />
                  <text x={x + 5} y={11} className="tl-day">{F.dayName(d.t + 12 * HOUR, a.tz).toUpperCase()}</text>
                  <text x={x + 5} y={21} className="tl-date">{F.dateShort(d.t + 12 * HOUR, a.tz)}</text>
                  {wide && <MoonGlyph phase={mp.phase} x={x + pxh * 24 - 10} y={12} />}
                </g>
              );
            })}
            {/* light band */}
            {g.light.map((b) => <rect key={b.from} x={b.from * pxh} y={ROWS.head} width={(b.to - b.from) * pxh} height={ROWS.sky} fill={LIGHT_FILL[b.k]} opacity={b.k === 'day' ? 0.85 : 0.9} />)}
            {/* sunrise / sunset ticks */}
            {g.days.map((d) => {
              const st = sunTimes(d.t + 12 * HOUR, lat, lon);
              return [st.sunrise, st.sunset].map((t, k) => (t && t > hours[0].t && t < hours[n - 1].t ? <line key={`${d.t}${k}`} x1={xt(t) - pxh / 2} x2={xt(t) - pxh / 2} y1={ROWS.head - 3} y2={ROWS.head + ROWS.sky + 3} stroke="var(--tx0)" strokeWidth={1} /> : null));
            })}
            {/* temperature */}
            {g.freezeY !== null && <line x1={0} x2={W} y1={g.freezeY} y2={g.freezeY} stroke="var(--blue)" strokeDasharray="2 4" opacity={0.7} />}
            <path d={g.dew} fill="none" stroke="var(--ok)" strokeWidth={1} opacity={0.75} />
            <path d={g.temp} fill="none" stroke="var(--warn)" strokeWidth={1.5} />
            {/* precipitation */}
            {hours.map((h, i) => {
              const v = h.precip ?? 0;
              if (v <= 0) return null;
              const hh = Math.max(1.5, (v / g.pMax) * (ROWS.precip - 6));
              return <rect key={h.t} x={i * pxh + 0.5} y={yPrecip + ROWS.precip - 3 - hh} width={Math.max(1, pxh - 1)} height={hh} fill="var(--blue)" />;
            })}
            <path d={line(hours, (h) => h.pop, X, (v) => yPrecip + ROWS.precip - 3 - (v / 100) * (ROWS.precip - 6))} fill="none" stroke="var(--tx2)" strokeWidth={0.8} strokeDasharray="1 3" />
            {/* wind */}
            <path d={g.gustArea} fill="var(--ac)" opacity={0.14} />
            <path d={g.wind} fill="none" stroke="var(--ac)" strokeWidth={1.4} />
            {/* pressure */}
            <path d={g.pres} fill="none" stroke="var(--vio)" strokeWidth={1.4} />
            {/* cloud layers */}
            {(['cloudHigh', 'cloudMid', 'cloudLow'] as const).map((k, r) =>
              hours.map((h, i) => {
                const v = h[k];
                return v === null || v < 5 ? null : <rect key={`${k}${h.t}`} x={i * pxh} y={yCloud + r * 10} width={pxh + 0.3} height={9} fill="var(--tx1)" opacity={(v / 100) * 0.75} />;
              }),
            )}
            {/* alerts */}
            {activeAlerts.length === 0 && <text x={xt(now) + 34} y={yAlert + 10} className="tl-date">none in effect</text>}
            {activeAlerts.map((al, r) => {
              const x0 = Math.max(0, xt(al.onset ?? al.sent) - pxh / 2), x1 = Math.min(W, al.ends ? xt(al.ends) - pxh / 2 : W);
              return (
                <g key={al.id}>
                  <rect x={x0} y={yAlert + r * ROWS.alert} width={Math.max(3, x1 - x0)} height={ROWS.alert - 3} fill={`var(--${sevClass(al.severity)})`} opacity={0.3} />
                  <rect x={x0} y={yAlert + r * ROWS.alert} width={2} height={ROWS.alert - 3} fill={`var(--${sevClass(al.severity)})`} />
                  <text x={x0 + 5} y={yAlert + r * ROWS.alert + 8} className="tl-alert">{al.event}</text>
                </g>
              );
            })}
            {/* now marker */}
            <line x1={xt(now) - pxh / 2} x2={xt(now) - pxh / 2} y1={ROWS.head - 6} y2={H} stroke="var(--tx0)" strokeDasharray="3 3" />
            <text x={xt(now) - pxh / 2 + 4} y={H - 3} className="tl-now">NOW</text>
            {/* cursor (fit mode only; the scrolling mode uses a fixed centre line) */}
            {fit && idx !== nowIdx && <line x1={cx} x2={cx} y1={ROWS.head} y2={H} stroke="var(--ac)" />}
          </g>
        </svg>
      </div>
      {!fit && <div className="tl-centre" aria-hidden="true" />}
      <div className="tl-labels" aria-hidden="true">
        {labels.map(([y, t]) => <span key={t} style={{ top: y + 1 }}>{t}</span>)}
      </div>
      <div className="tl-scale mono" aria-hidden="true">
        <span style={{ top: yTemp }}>{F.temp(g.t1).v}°</span>
        <span style={{ top: yTemp + ROWS.temp - 11 }}>{F.temp(g.t0).v}°</span>
        <span style={{ top: yWind }}>{F.speed(g.w1).v}</span>
        <span style={{ top: yPres }}>{F.pressure(g.p1 + 1).v}</span>
        <span style={{ top: yPres + ROWS.pres - 11 }}>{F.pressure(g.p0 - 1).v}</span>
      </div>
    </div>
  );
}

export function Timeline({ lat, lon, className }: { lat: number; lon: number; className?: string }) {
  const at = useSource(atmos);
  const al = useSource(localAlerts);
  const now = useNow(60_000);
  const [i, setI] = useState(0);
  const h = at.data?.hours[i];
  const tz = at.data?.tz;
  const sun = h ? sunPosition(h.t + HOUR / 2, lat, lon) : null;
  const light = sun ? lightOf(sun.altitude) : null;
  const past = h ? h.t + HOUR <= now : false;
  return (
    <Panel title="Environmental timeline" code="ENV-TML" of={[at, al]} className={className} flush expandable>
      <Gate of={at} lines={8} isEmpty={(d) => !d.hours.length}>
        {(a) => (
          <>
            <Strip a={a} alerts={al.data?.alerts ?? []} lat={lat} lon={lon} now={now} onPick={setI} />
            {h && (
              <div className="tl-read">
                <div className="tl-read-h">
                  <b className="num">{F.dayName(h.t, tz).toUpperCase()} {F.dateShort(h.t, tz)} · {F.clock(h.t, tz)}</b>
                  <span className={`tag ${past ? '' : 'ac'}`}>{past ? 'Model analysis' : h.t <= now ? 'Current hour' : 'Forecast'}</span>
                  <span className="faint mono">{F.rel(h.t, now)}</span>
                </div>
                <dl className="tl-grid">
                  <div><dt>Sky</dt><dd>{wxText(h.code)}</dd></div>
                  <div><dt>Temp</dt><dd className="num">{F.qs(F.temp(h.temp))} <span className="faint">dew {F.temp(h.dew).v}°</span></dd></div>
                  <div><dt>Precip</dt><dd className="num">{F.qs(F.precip(h.precip))}{h.pop !== null && <span className="faint"> · {h.pop}%</span>}</dd></div>
                  <div><dt>Wind</dt><dd className="num">{h.dir !== null ? compassPoint(h.dir) : ''} {F.qs(F.speed(h.wind))} <span className="faint">G {F.speed(h.gust).v}</span></dd></div>
                  <div><dt>Pressure</dt><dd className="num">{F.qs(F.pressure(h.pressure))}</dd></div>
                  <div><dt>Cloud</dt><dd className="num">{h.cloud ?? '—'}% <span className="faint">H{h.cloudHigh ?? '—'} M{h.cloudMid ?? '—'} L{h.cloudLow ?? '—'}</span></dd></div>
                  <div><dt>Light</dt><dd>{light ? LIGHT_LABEL[light] : '—'} <span className="faint num">{sun ? `sun ${sun.altitude.toFixed(0)}°` : ''}</span></dd></div>
                  <div><dt>Moon</dt><dd>{moonPhase(h.t).name} <span className="faint num">{Math.round(moonPhase(h.t).fraction * 100)}%</span></dd></div>
                </dl>
              </div>
            )}
            <div className="tl-key">
              {(['day', 'civil', 'nautical', 'astro', 'night'] as Light[]).map((k) => <span key={k}><i style={{ background: LIGHT_FILL[k] }} />{LIGHT_LABEL[k]}</span>)}
              <span><i style={{ background: 'var(--warn)', height: 2 }} />Temp</span>
              <span><i style={{ background: 'var(--ok)', height: 2 }} />Dew point</span>
              <span><i style={{ background: 'var(--blue)' }} />Precip · dotted = chance</span>
              <span><i style={{ background: 'var(--ac)', height: 2 }} />Wind · shaded = gust</span>
              <span><i style={{ background: 'var(--vio)', height: 2 }} />Pressure</span>
            </div>
            <div style={{ padding: '0 10px 8px' }}>
              <Src of={[at, al]} />
              <div className="src">Left of NOW is model analysis for the past 3 days, not station observations · light bands, sunrise/sunset ticks and moon phase computed on-device · {a.hours.length} hours</div>
            </div>
          </>
        )}
      </Gate>
    </Panel>
  );
}
