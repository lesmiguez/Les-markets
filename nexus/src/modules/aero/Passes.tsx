import { useMemo, useState } from 'react';
import type { Live } from '../../core/data';
import { useLocation } from '../../core/location';
import { lookAt, type Pass, type Sat } from '../../core/orbit';
import { compassPoint } from '../../core/geo';
import { sunPosition } from '../../core/astro';
import * as F from '../../core/format';
import type { Omm } from '../../sources/space';
import { Panel, Gate, Src, Stat, Seg, Icon, Empty, useNow } from '../../ui';
import { shortName, type PassState } from './shared';

interface Props {
  live: Live<Omm[]>;
  sats: Sat[];
  tracked: number[];
  onTrack: (ids: number[]) => void;
  state: PassState;
  minEl: number;
  setMinEl: (n: number) => void;
  onShow: (id: number) => void;
}

/** Horizon plot: north up, east right, zenith at the centre, horizon at the rim. */
function SkyPlot({ sat, pass }: { sat: Sat; pass: Pass }) {
  const { loc } = useLocation();
  const now = useNow(1000);
  const S = 220, c = S / 2, R = c - 18;
  const pt = (az: number, el: number): [number, number] => {
    const r = ((90 - Math.max(0, el)) / 90) * R;
    const a = (az * Math.PI) / 180;
    return [c + r * Math.sin(a), c - r * Math.cos(a)];
  };
  const track = useMemo(() => {
    const out: { t: number; x: number; y: number }[] = [];
    const step = Math.max(5000, (pass.end - pass.start) / 60);
    for (let t = pass.start; t <= pass.end + 1; t += step) {
      const l = lookAt(sat, t, { lat: loc.lat, lon: loc.lon, altM: loc.altitude ?? 0 });
      if (l) {
        const [x, y] = pt(l.az, l.el);
        out.push({ t, x, y });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sat, pass.start, pass.end, loc.lat, loc.lon]);
  const live = now >= pass.start && now <= pass.end ? lookAt(sat, now, { lat: loc.lat, lon: loc.lon }) : null;
  const d = track.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('');
  const [sx, sy] = pt(pass.startAz, 0), [px, py] = pt(pass.peakAz, pass.maxEl), [ex, ey] = pt(pass.endAz, 0);
  return (
    <svg viewBox={`0 0 ${S} ${S}`} className="skyplot" role="img" aria-label={`Sky track: rises ${compassPoint(pass.startAz)}, peaks ${pass.maxEl.toFixed(0)} degrees ${compassPoint(pass.peakAz)}, sets ${compassPoint(pass.endAz)}`}>
      {[0, 30, 60].map((el) => (
        <circle key={el} cx={c} cy={c} r={((90 - el) / 90) * R} className={el === 0 ? 'rim' : 'ring'} />
      ))}
      <line x1={c} y1={c - R} x2={c} y2={c + R} className="ring" />
      <line x1={c - R} y1={c} x2={c + R} y2={c} className="ring" />
      {[['N', 0], ['E', 90], ['S', 180], ['W', 270]].map(([l, az]) => {
        const a = ((az as number) * Math.PI) / 180;
        return (
          <text key={l} x={c + (R + 10) * Math.sin(a)} y={c - (R + 10) * Math.cos(a) + 3.5} textAnchor="middle" className={l === 'N' ? 'card n' : 'card'}>
            {l}
          </text>
        );
      })}
      <text x={c + 3} y={c - (R * 2) / 3 + 10} className="tick">30°</text>
      <text x={c + 3} y={c - R / 3 + 10} className="tick">60°</text>
      <path d={d} className="trk" />
      <circle cx={sx} cy={sy} r={3.5} className="p-rise" />
      <circle cx={ex} cy={ey} r={3.5} className="p-set" />
      <circle cx={px} cy={py} r={4} className="p-peak" />
      <text x={px + 7} y={py - 6} className="tick peak">{pass.maxEl.toFixed(0)}°</text>
      {live && (() => {
        const [lx, ly] = pt(live.az, live.el);
        return <circle cx={lx} cy={ly} r={5} className="p-live" />;
      })()}
    </svg>
  );
}

export function Passes({ live, sats, tracked, onTrack, state, minEl, setMinEl, onShow }: Props) {
  const now = useNow(1000);
  const { loc } = useLocation();
  const [selKey, setSelKey] = useState<string | null>(null);
  const [visOnly, setVisOnly] = useState(false);
  const upcoming = state.passes.filter((p) => p.end > now && (!visOnly || p.visible));
  const key = (p: Pass) => `${p.satId}-${Math.round(p.peak / 60000)}`;
  const sel = upcoming.find((p) => key(p) === selKey) ?? upcoming[0];
  const selSat = sel && sats.find((s) => s.id === sel.satId);
  const next = upcoming[0];
  const inProgress = next && next.start <= now;
  const sunAlt = sunPosition(now, loc.lat, loc.lon).altitude;
  const trackedSats = tracked.map((id) => sats.find((s) => s.id === id)).filter((s): s is Sat => !!s);
  const missing = tracked.filter((id) => !sats.some((s) => s.id === id));

  return (
    <div className="deck">
      <Panel title="Next pass" code="PAS-01" of={live} className="l4 m3">
        <Gate of={live}>
          {() =>
            state.computing && !state.passes.length ? (
              <Empty title="Computing passes">Scanning the next 48 hours at 30-second resolution.</Empty>
            ) : next ? (
              <div className="col">
                <div className="lbl">{shortName(next.name)}</div>
                <div className={`num countdown ${inProgress ? 'ok' : ''}`}>{inProgress ? 'IN PROGRESS' : F.countdown(next.start, now).replace('T-', '')}</div>
                <div className="stats">
                  <Stat size="sm" label="Rises" value={F.clock(next.start, undefined, true)} sub={`${compassPoint(next.startAz)} ${next.startAz.toFixed(0)}°`} />
                  <Stat size="sm" label="Max elevation" value={next.maxEl.toFixed(0)} unit="°" sub={`${compassPoint(next.peakAz)} at ${F.clock(next.peak)}`} />
                  <Stat size="sm" label="Sets" value={F.clock(next.end, undefined, true)} sub={`${compassPoint(next.endAz)} ${next.endAz.toFixed(0)}°`} />
                </div>
                <span className={`tag ${next.visible ? 'ok' : ''}`} style={{ alignSelf: 'flex-start' }}>
                  {next.visible ? 'Naked-eye candidate' : 'Not visually observable'}
                </span>
              </div>
            ) : (
              <Empty title="No passes">No tracked object rises above {minEl}° in the next 48 hours{visOnly ? ' under dark-sky conditions' : ''}.</Empty>
            )
          }
        </Gate>
      </Panel>

      <Panel title="Sky track" code="PAS-02" className="l4 m3">
        {sel && selSat ? (
          <div className="col" style={{ alignItems: 'center' }}>
            <SkyPlot sat={selSat} pass={sel} />
            <div className="src center">
              {shortName(sel.name)} · {F.stamp(sel.start)} · {F.duration(sel.end - sel.start)} · horizon view, north up
            </div>
          </div>
        ) : (
          <Empty title="No pass selected" />
        )}
      </Panel>

      <Panel title="Observer & tracking" code="PAS-03" className="l4 m6">
        <div className="col">
          <dl className="kv">
            <dt>Observer</dt>
            <dd>{loc.name} · {loc.lat.toFixed(3)}, {loc.lon.toFixed(3)}</dd>
            <dt>Position source</dt>
            <dd>{loc.source === 'gps' ? `GPS ±${Math.round(loc.accuracy ?? 0)} m` : 'saved location'}</dd>
            <dt>Sun elevation now</dt>
            <dd>{sunAlt.toFixed(1)}° {sunAlt < -6 ? '(dark)' : sunAlt < 0 ? '(twilight)' : '(daylight)'}</dd>
          </dl>
          <div className="row between wrap">
            <span className="lbl">Minimum elevation</span>
            <Seg value={String(minEl)} options={['5', '10', '20', '40'].map((v) => ({ v, l: `${v}°` }))} onChange={(v) => setMinEl(+v)} label="Minimum elevation" />
          </div>
          <div className="lbl">Tracked objects</div>
          <div className="chips">
            {trackedSats.map((s) => (
              <button key={s.id} className="chip on" onClick={() => onTrack(tracked.filter((x) => x !== s.id))} title="Stop tracking" aria-label={`Stop tracking ${s.name}`}>
                {shortName(s.name)} <Icon name="close" size={10} />
              </button>
            ))}
            {missing.map((id) => (
              <button key={id} className="chip" onClick={() => onTrack(tracked.filter((x) => x !== id))} title="Not in the current catalog">
                #{id} n/a <Icon name="close" size={10} />
              </button>
            ))}
            {!tracked.length && <span className="faint" style={{ fontSize: 'var(--fs-sm)' }}>None — add objects from the Orbit catalog.</span>}
          </div>
          <div className="note">
            “Naked-eye candidate” means the object is sunlit while the Sun is more than 6° below your horizon at the pass peak. Cloud cover and the object’s brightness are not modelled.
          </div>
        </div>
      </Panel>

      <Panel
        title="Pass schedule — 48 h"
        code="PAS-04"
        of={live}
        flush
        className="l12 m6"
        actions={
          <button className={`btn sm ${visOnly ? 'on' : ''}`} onClick={() => setVisOnly((v) => !v)} aria-pressed={visOnly}>
            Visible only
          </button>
        }
      >
        <Gate of={live}>
          {() =>
            state.computing && !state.passes.length ? (
              <Empty title="Computing passes" />
            ) : !upcoming.length ? (
              <Empty title="No passes in window">{tracked.length ? `Nothing above ${minEl}° in the next 48 hours${visOnly ? ' that is visually observable' : ''}.` : 'Track at least one object.'}</Empty>
            ) : (
              <>
                <div className="scroll-x">
                  <table className="tbl pass-tbl">
                    <thead>
                      <tr>
                        <th>Object</th>
                        <th>Rise</th>
                        <th className="r">In</th>
                        <th className="r">Max el</th>
                        <th>Track</th>
                        <th className="r from-m">Peak</th>
                        <th className="r from-m">Set</th>
                        <th className="r">Dur</th>
                        <th>Vis</th>
                      </tr>
                    </thead>
                    <tbody>
                      {upcoming.map((p) => {
                        const k = key(p);
                        const live = p.start <= now;
                        return (
                          <tr key={k} className={`click ${sel && key(sel) === k ? 'sel' : ''}`} onClick={() => setSelKey(k)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSelKey(k)}>
                            <td>
                              <button className="linkish" onClick={(e) => (e.stopPropagation(), onShow(p.satId))} title="Show on orbital display">
                                {shortName(p.name)}
                              </button>
                            </td>
                            <td>{F.dayName(p.start)} {F.clock(p.start)}</td>
                            <td className={`r ${live ? 'ok' : 'dim'}`}>{live ? 'now' : F.rel(p.start, now).replace('in ', '')}</td>
                            <td className={`r ${p.maxEl >= 60 ? 'ac' : p.maxEl >= 30 ? '' : 'dim'}`}>{p.maxEl.toFixed(0)}°</td>
                            <td className="dim">{compassPoint(p.startAz)}→{compassPoint(p.peakAz)}→{compassPoint(p.endAz)}</td>
                            <td className="r from-m">{F.clock(p.peak, undefined, true)}</td>
                            <td className="r from-m">{F.clock(p.end)}</td>
                            <td className="r">{Math.floor((p.end - p.start) / 60000)}:{String(Math.round(((p.end - p.start) % 60000) / 1000) % 60).padStart(2, '0')}</td>
                            <td>{p.visible ? <span className="tag ok">yes</span> : <span className="faint">—</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="pad row between wrap">
                  <Src of={live} />
                  <span className="src">Computed on-device (SGP4) {F.rel(state.from, now)} · local time · {upcoming.length} passes</span>
                </div>
              </>
            )
          }
        </Gate>
      </Panel>
    </div>
  );
}
