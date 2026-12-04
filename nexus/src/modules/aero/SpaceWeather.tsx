import { useState } from 'react';
import type { Live } from '../../core/data';
import * as F from '../../core/format';
import { xrayClass, kpToG, kpClass, type SpaceWx } from '../../sources/space';
import { Panel, Gate, Src, Stat, LineChart, Legend, Gauge, Icon, useNow } from '../../ui';

const SCALE_TEXT: Record<string, string[]> = {
  R: ['None', 'Minor', 'Moderate', 'Strong', 'Severe', 'Extreme'],
  S: ['None', 'Minor', 'Moderate', 'Strong', 'Severe', 'Extreme'],
  G: ['None', 'Minor', 'Moderate', 'Strong', 'Severe', 'Extreme'],
};
const SCALE_NAME = { R: 'Radio blackout', S: 'Solar radiation', G: 'Geomagnetic storm' } as const;
const scaleTone = (n: number | null) => (n === null ? 'dim' : n >= 3 ? 'crit' : n >= 1 ? 'warn' : 'ok');

function ScaleTile({ k, v }: { k: 'R' | 'S' | 'G'; v: number | null }) {
  return (
    <div className={`scale-tile ${scaleTone(v)}`}>
      <div className="scale-k num">
        {k}
        {v ?? '—'}
      </div>
      <div className="lbl">{SCALE_NAME[k]}</div>
      <div className="scale-t">{v === null ? 'no data' : SCALE_TEXT[k][v] ?? ''}</div>
      <div className="scale-bar" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => <i key={n} className={v !== null && v >= n ? 'on' : ''} />)}
      </div>
    </div>
  );
}

const hhmm = (t: number) => F.utcClock(t, false);
const dayHour = (t: number) => `${F.dateShort(t, 'UTC')} ${String(new Date(t).getUTCHours()).padStart(2, '0')}Z`;

export function SpaceWeather({ live }: { live: Live<SpaceWx> }) {
  const now = useNow(30_000);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="deck">
      <Panel title="NOAA space weather scales" code="SWX-01" of={live} className="l7 m6">
        <Gate of={live}>
          {(s) => (
            <div className="col">
              <div className="scale-row">
                <ScaleTile k="R" v={s.scales.R} />
                <ScaleTile k="S" v={s.scales.S} />
                <ScaleTile k="G" v={s.scales.G} />
              </div>
              {s.scales.forecast.length > 0 && (
                <div className="scroll-x">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Forecast (UTC day)</th>
                        <th className="r">R1–R2 / R3+</th>
                        <th className="r">S1+</th>
                        <th className="r">G scale</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.scales.forecast.map((d) => (
                        <tr key={d.date}>
                          <td>{d.date}</td>
                          <td className="r">{d.R ?? '—'}</td>
                          <td className="r">{d.S ?? '—'}</td>
                          <td className={`r ${scaleTone(d.G)}`}>{d.G === null ? '—' : `G${d.G}`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {s.missing.length > 0 && (
                <div className="note warn">
                  Partial data this cycle — SWPC products that did not load: {s.missing.join(', ')}. Affected readouts show “—”.
                </div>
              )}
              <div className="row between wrap">
                <Src of={live} />
                <span className="src">Scales issued {s.scales.updated ? F.rel(s.scales.updated, now) : '—'}</span>
              </div>
            </div>
          )}
        </Gate>
      </Panel>

      <Panel title="Solar wind & flux" code="SWX-02" of={live} className="l5 m6">
        <Gate of={live}>
          {(s) => {
            const bz = s.mag.bz;
            return (
              <div className="row" style={{ gap: 14, alignItems: 'center' }}>
                <Gauge value={s.kpNow} min={0} max={9} size={104} color={kpClass(s.kpNow)}>
                  <div>
                    <div className="lbl">Kp</div>
                    <div className={`num ${kpClass(s.kpNow)}`} style={{ fontSize: 24, lineHeight: 1.1 }}>{s.kpNow === null ? '—' : s.kpNow.toFixed(2)}</div>
                    <div className="lbl">{s.kpNow === null ? '' : kpToG(s.kpNow) ? `G${kpToG(s.kpNow)}` : 'quiet'}</div>
                  </div>
                </Gauge>
                <div className="stats grow">
                  <Stat size="sm" label="Wind speed" value={F.num(s.wind.speed)} unit="km/s" sub={s.wind.t ? F.rel(s.wind.t, now) : undefined} tone={s.wind.speed !== null && s.wind.speed >= 600 ? 'warn' : ''} />
                  <Stat size="sm" label="IMF Bz" value={bz === null ? '—' : F.signed(bz, 0)} unit="nT" sub={bz === null ? undefined : bz < 0 ? 'southward' : 'northward'} tone={bz !== null && bz <= -10 ? 'warn' : ''} />
                  <Stat size="sm" label="IMF Bt" value={F.num(s.mag.bt)} unit="nT" />
                  <Stat size="sm" label="X-ray now" value={xrayClass(s.xrayNow)} tone={s.xrayNow !== null && s.xrayNow >= 1e-5 ? 'warn' : ''} sub="GOES 0.1–0.8 nm" />
                  <Stat size="sm" label="F10.7" value={F.num(s.f107)} unit="sfu" />
                </div>
              </div>
            );
          }}
        </Gate>
      </Panel>

      <Panel title="Planetary K index" code="SWX-03" of={live} className="l6 m6" expandable>
        <Gate of={live} isEmpty={(s) => !s.kp.length} empty="Kp history did not load this cycle.">
          {(s) => {
            const lastObs = s.kp.at(-1)?.t ?? 0;
            const fc = s.kpForecast.filter((p) => p.t > lastObs);
            const lastFc = fc.at(-1)?.t ?? lastObs;
            // One bar series keeps bar widths uniform; the forecast span is shaded instead.
            const pts = [...s.kp, ...fc].map((p) => ({ x: p.t, y: p.kp }));
            return (
              <div className="col">
                <LineChart
                  height={170}
                  series={[{ name: 'Kp', bars: true, color: 'ok', barColor: (y) => (y >= 7 ? 'crit' : y >= 5 ? 'warn' : y >= 4 ? 'blue' : 'ok'), points: pts }]}
                  yDomain={[0, 9]}
                  yTicks={3}
                  xFormat={(x) => dayHour(x) + (x > lastObs ? ' · forecast' : '')}
                  yFormat={(y) => y.toFixed(y % 1 ? 2 : 0)}
                  refs={[{ y: 5, label: 'G1 storm threshold', color: 'warn' }]}
                  bands={fc.length ? [{ from: lastObs + 5400_000, to: lastFc + 5400_000 }] : undefined}
                  ariaLabel="Planetary K index, observed and forecast"
                />
                <div className="row between wrap">
                  <Legend items={[{ name: 'Quiet', color: 'ok' }, { name: 'Active (4)', color: 'blue' }, { name: 'Storm (5–6)', color: 'warn' }, { name: 'Severe (7+)', color: 'crit' }]} />
                  <span className="src">3-hourly · shaded span = SWPC forecast ({fc.length} intervals)</span>
                </div>
              </div>
            );
          }}
        </Gate>
      </Panel>

      <Panel title="GOES X-ray flux" code="SWX-04" of={live} className="l6 m6" expandable>
        <Gate of={live} isEmpty={(s) => !s.xray.length} empty="X-ray flux did not load this cycle.">
          {(s) => (
            <div className="col">
              <LineChart
                height={170}
                log
                series={[{ name: 'Flux 0.1–0.8 nm', color: 'vio', area: true, points: s.xray.map((p) => ({ x: p.t, y: p.flux })) }]}
                yDomain={[1e-8, 1e-3]}
                yTicks={5}
                xFormat={(x) => hhmm(x) + 'Z'}
                yFormat={(y) => ({ '-8': 'A', '-7': 'B', '-6': 'C', '-5': 'M', '-4': 'X' } as Record<string, string>)[String(Math.round(Math.log10(y)))] ?? xrayClass(y)}
                refs={[{ y: 1e-5, label: 'M-class', color: 'warn' }, { y: 1e-4, label: 'X-class', color: 'crit' }]}
                ariaLabel="GOES long-channel X-ray flux, last six hours, logarithmic"
              />
              <div className="row between wrap">
                <span className="src">6-hour window · log scale · W/m²</span>
                <span className="src">Now {xrayClass(s.xrayNow)} ({s.xrayNow?.toExponential(2) ?? '—'})</span>
              </div>
            </div>
          )}
        </Gate>
      </Panel>

      <Panel title="Solar flares — 7 days" code="SWX-05" of={live} flush className="l5 m6">
        <Gate of={live} isEmpty={(s) => !s.flares.length} empty="No flares listed in the last 7 days (or the product did not load).">
          {(s) => {
            const big = s.flares.filter((f) => /^[MX]/.test(f.cls));
            const rows = (big.length >= 3 ? big : s.flares).slice(0, 12);
            return (
              <>
                <div className="scroll-x">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Class</th>
                        <th>Peak (UTC)</th>
                        <th className="r">Duration</th>
                        <th className="r">Age</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((f) => (
                        <tr key={f.begin}>
                          <td className={f.cls[0] === 'X' ? 'crit' : f.cls[0] === 'M' ? 'warn' : ''}>{f.cls}</td>
                          <td>{F.utcStamp(f.max)}</td>
                          <td className="r">{f.end ? `${Math.round((f.end - f.begin) / 60000)} min` : 'ongoing'}</td>
                          <td className="r dim">{F.rel(f.max, now)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="pad src">
                  {big.length >= 3 ? `Showing M- and X-class events (${big.length} of ${s.flares.length} flares).` : `${s.flares.length} flares listed; ${big.length} at M-class or above.`}
                </div>
              </>
            );
          }}
        </Gate>
      </Panel>

      <Panel title="SWPC alerts, watches, warnings" code="SWX-06" of={live} flush className="l7 m6">
        <Gate of={live} isEmpty={(s) => !s.alerts.length} empty="No current SWPC bulletins (or the product did not load).">
          {(s) => (
            <div className="list scroll-y" style={{ maxHeight: 420 }}>
              {s.alerts.map((a) => {
                const isOpen = open === a.id;
                const tone = /^(ALERT|CONTINUED ALERT)/.test(a.title) ? 'warn' : /^(WARNING|EXTENDED WARNING)/.test(a.title) ? 'blue' : /^WATCH/.test(a.title) ? 'vio' : '';
                return (
                  <div key={a.id} className="swpc-alert">
                    <button className="li" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : a.id)}>
                      <span className={`tag ${tone}`}>{a.code}</span>
                      <div className="grow">
                        <div className="t">{a.title}</div>
                        <div className="m">{F.utcStamp(a.time)} · {F.rel(a.time, now)}</div>
                      </div>
                      <Icon name={isOpen ? 'chevU' : 'chevD'} size={13} className="faint" />
                    </button>
                    {isOpen && <pre className="swpc-body">{a.body}</pre>}
                  </div>
                );
              })}
            </div>
          )}
        </Gate>
        {live.data === undefined && live.status !== 'error' ? null : <div className="pad"><Src of={live} /></div>}
      </Panel>
    </div>
  );
}
