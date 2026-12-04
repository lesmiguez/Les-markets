import { useEffect, useMemo, useState } from 'react';
import './dossier.css';
import { useDossier, closeDossier, openDossier, bookmarks, toggleBookmark, entityKey, type Entity } from '../core/dossier';
import { useStore, uid } from '../core/store';
import { useSource } from '../core/data';
import { useLocation } from '../core/location';
import { graph } from '../core/userdata';
import { bearingDeg, compassPoint, distanceKm, regionOf, toDD, toMGRS } from '../core/geo';
import { sunPosition, sunTimes } from '../core/astro';
import { clock, dist, qs, rel, speed, temp, utcStamp } from '../core/format';
import { go } from '../core/router';
import { quakes, eonet, quakeEvent, naturalEvent, alertEvent } from '../sources/intel';
import { nationalAlerts, wxText } from '../sources/weather';
import { pointNow, quakeHistory, type PointNow, type QuakeHistory } from '../sources/planet';
import { countryAt } from '../viz/world';
import { MiniGlobe } from '../viz/MiniGlobe';
import { Icon, Sheet, copyText, toast, useBp, useNow } from '../ui';
import { KIND_LABEL, entityFromHistoric, entityFromIntel, globeRoute } from './entity';

const NEAR_KM = 500;

/** Entities opened from inside the dossier, so the reader can walk back. */
let trail: Entity[] = [];
function follow(from: Entity, to: Entity) {
  trail = [...trail, from].slice(-12);
  openDossier(to);
}

const fmtFact = (v: string | number) => (typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : v);

function sunState(alt: number): { label: string; cls: string } {
  if (alt > 0) return { label: `Day · sun ${alt.toFixed(0)}° up`, cls: 'warn' };
  if (alt > -6) return { label: 'Civil twilight', cls: 'ac' };
  if (alt > -12) return { label: 'Nautical twilight', cls: 'blue' };
  if (alt > -18) return { label: 'Astronomical twilight', cls: 'vio' };
  return { label: 'Night', cls: 'dim' };
}

function inGraph(e: Entity, nodes: { label: string; url?: string }[]) {
  const label = e.title.slice(0, 90);
  return nodes.some((n) => n.label === label && (n.url ?? '') === (e.url ?? ''));
}
function addToGraph(e: Entity) {
  const t = Date.now();
  const lines = [
    e.body?.slice(0, 1200) ?? e.subtitle ?? '',
    '',
    e.source ? `Source: ${e.source}` : '',
    e.time ? `Time: ${utcStamp(e.time)}` : '',
    e.lat !== undefined && e.lon !== undefined ? `Position: ${toDD(e.lat, e.lon, 3)}` : '',
    ...Object.entries(e.facts ?? {}).map(([k, v]) => `${k}: ${fmtFact(v)}`),
  ].filter((l, i) => l || i === 1);
  graph.set((prev) => ({
    ...prev,
    nodes: [...prev.nodes, { id: uid(), type: e.kind === 'place' ? 'note' : 'event', label: e.title.slice(0, 90), body: lines.join('\n').trim(), tags: ['dossier', e.kind], x: (Math.random() - 0.5) * 240, y: (Math.random() - 0.5) * 240, url: e.url, created: t, updated: t }],
  }));
  toast('Added to the knowledge graph');
}

/** Magnitude against time for the catalogued M5.5+ events around a point. */
function HistoryPlot({ h, mark }: { h: QuakeHistory; mark?: { time: number; mag: number } }) {
  const W = 320, H = 96, L = 22, B = 14;
  const t0 = h.since, t1 = Date.now();
  const lo = 5.5, hi = Math.max(8, Math.ceil(Math.max(...h.major.map((q) => q.mag), mark?.mag ?? 0) * 2) / 2);
  const X = (t: number) => L + ((t - t0) / (t1 - t0)) * (W - L - 4);
  const Y = (m: number) => H - B - ((Math.max(lo, m) - lo) / (hi - lo)) * (H - B - 6);
  const years: number[] = [];
  for (let y = 1980; y <= new Date(t1).getUTCFullYear(); y += 10) years.push(y);
  const mags: number[] = [];
  for (let m = 6; m <= hi; m += 1) mags.push(m);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="dos-plot" role="img" aria-label={`Magnitude over time for ${h.major.length} catalogued earthquakes of magnitude 5.5 or greater`}>
      {mags.map((m) => (
        <g key={m}>
          <line x1={L} x2={W - 4} y1={Y(m)} y2={Y(m)} className="g" />
          <text x={L - 4} y={Y(m) + 3} textAnchor="end">M{m}</text>
        </g>
      ))}
      {years.map((y) => (
        <text key={y} x={X(Date.UTC(y, 0, 1))} y={H - 3} textAnchor="middle">{y}</text>
      ))}
      {h.major.map((q) => (
        <line key={q.id} x1={X(q.time)} x2={X(q.time)} y1={H - B} y2={Y(q.mag)} className={q.mag >= 7 ? 'hi' : 'm'} />
      ))}
      {mark && mark.time >= t0 && (
        <g>
          <line x1={X(mark.time)} x2={X(mark.time)} y1={H - B} y2={Y(mark.mag)} className="cur" />
          <circle cx={X(mark.time)} cy={Y(mark.mag)} r={3} className="cur" />
        </g>
      )}
    </svg>
  );
}

function History({ e }: { e: Entity }) {
  const auto = e.kind === 'quake';
  const [want, setWant] = useState(auto);
  const [h, setH] = useState<QuakeHistory | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!want || e.lat === undefined || e.lon === undefined) return;
    let live = true;
    setErr('');
    quakeHistory(e.lat, e.lon).then((r) => live && setH(r), (x) => live && setErr(String(x?.message ?? x)));
    return () => {
      live = false;
    };
  }, [want, e.lat, e.lon]);
  if (e.lat === undefined || e.lon === undefined) return null;
  const mag = typeof e.meta?.mag === 'number' ? e.meta.mag : undefined;
  const years = h ? (Date.now() - h.since) / (365.25 * 86400_000) : 0;
  const rank = h && mag !== undefined && mag >= 5.5 ? h.major.filter((q) => q.mag > mag && `q-${q.id}` !== e.id).length + 1 : null;
  return (
    <section className="dos-sec">
      <h4>Seismic history · {qs(dist(300, 0))} radius</h4>
      {!want ? (
        <button className="btn sm" onClick={() => setWant(true)}><Icon name="download" size={12} /> Load USGS catalogue since 1976</button>
      ) : err ? (
        <div className="note warn">Catalogue unavailable: {err} <button className="btn sm" onClick={() => (setWant(false), setTimeout(() => setWant(true)))}>Retry</button></div>
      ) : !h ? (
        <div className="col" aria-busy="true"><div className="skel" style={{ width: '70%' }} /><div className="skel" style={{ width: '90%', height: 60 }} /></div>
      ) : (
        <>
          <div className="dos-stats">
            <div><b className="num">{h.count45.toLocaleString()}</b><span>M4.5+ since 1976</span></div>
            <div><b className="num">{h.major.length}{h.major.length >= h.cap ? '+' : ''}</b><span>M5.5+</span></div>
            <div><b className="num">{h.count45 ? (h.count45 / years).toFixed(h.count45 / years < 10 ? 1 : 0) : '0'}</b><span>M4.5+ per year</span></div>
            <div><b className="num">{h.major[0] ? `M${h.major[0].mag.toFixed(1)}` : '—'}</b><span>largest</span></div>
          </div>
          {h.major.length > 0 ? <HistoryPlot h={h} mark={mag !== undefined && e.time ? { time: e.time, mag } : undefined} /> : <div className="src">NO M5.5+ EVENT IS CATALOGUED WITHIN THIS RADIUS SINCE 1976.</div>}
          {rank !== null && h.major.length < h.cap && (
            <div className="note ac">This event ranks #{rank} of the {Math.max(h.major.length, rank)} M5.5+ earthquakes recorded within {qs(dist(300, 0))} since 1976.</div>
          )}
          {mag !== undefined && mag < 5.5 && h.count45 > 0 && (
            <div className="note">At M{mag.toFixed(1)}, this is below the M5.5 events plotted. The area averages {(h.count45 / years).toFixed(1)} M4.5+ events a year.</div>
          )}
          {h.major.length > 0 && (
            <div className="list dos-list">
              {h.major.slice(0, 5).map((q) => (
                <button key={q.id} className="li" onClick={() => follow(e, entityFromHistoric(q))}>
                  <b className="num warn" style={{ width: 38 }}>M{q.mag.toFixed(1)}</b>
                  <span className="grow trunc">{q.place}</span>
                  <span className="num faint">{new Date(q.time).getUTCFullYear()}</span>
                </button>
              ))}
            </div>
          )}
          <div className="src">SOURCE <a href="https://earthquake.usgs.gov/fdsnws/event/1/" target="_blank" rel="noreferrer noopener">USGS ComCat catalogue</a> · retrieved {rel(h.fetchedAt)}</div>
        </>
      )}
    </section>
  );
}

function View({ e }: { e: Entity }) {
  const { loc } = useLocation();
  const now = useNow(30_000);
  const marks = useStore(bookmarks);
  const g = useStore(graph);
  const q = useSource(quakes);
  const n = useSource(eonet);
  const w = useSource(nationalAlerts);
  const located = e.lat !== undefined && e.lon !== undefined;
  const [pt, setPt] = useState<PointNow | null>(null);
  const [ptErr, setPtErr] = useState(false);
  useEffect(() => {
    setPt(null);
    setPtErr(false);
    if (!located) return;
    let live = true;
    pointNow(e.lat!, e.lon!).then((r) => live && setPt(r), () => live && setPtErr(true));
    return () => {
      live = false;
    };
  }, [e.lat, e.lon]);

  const mark = marks.find((b) => entityKey(b) === entityKey(e));
  const saved = inGraph(e, g.nodes);
  const nearby = useMemo(() => {
    if (!located) return [];
    const all = [...(q.data ?? []).map(quakeEvent), ...(n.data ?? []).map(naturalEvent), ...(w.data ?? []).map(alertEvent)];
    return all
      .filter((x) => x.lat !== undefined && x.lon !== undefined && x.id !== e.id)
      .map((x) => ({ x, d: distanceKm(e.lat!, e.lon!, x.lat!, x.lon!) }))
      .filter((x) => x.d <= NEAR_KM)
      .sort((a, b) => a.d - b.d)
      .slice(0, 8);
  }, [e.id, q.updatedAt, n.updatedAt, w.updatedAt]);

  let mgrs = '';
  if (located) {
    try {
      mgrs = toMGRS(e.lat!, e.lon!, 4);
    } catch {
      /* polar */
    }
  }
  const d = located ? distanceKm(loc.lat, loc.lon, e.lat!, e.lon!) : null;
  const b = located ? bearingDeg(loc.lat, loc.lon, e.lat!, e.lon!) : null;
  const sun = located ? sunPosition(now, e.lat!, e.lon!) : null;
  const st = located ? sunTimes(now, e.lat!, e.lon!) : null;
  const tz = pt?.tz;
  const zoneByLon = located ? Math.round(e.lon! / 15) : 0;
  const solar = located ? new Date(now + (e.lon! / 15) * 3600_000).toISOString().slice(11, 16) : '';
  const country = located ? countryAt(e.lat!, e.lon!) : undefined;
  const dots = useMemo(() => nearby.map((x) => ({ lat: x.x.lat!, lon: x.x.lon! })), [nearby]);

  return (
    <div className="dos">
      <div className="row wrap" style={{ gap: 6 }}>
        <span className="tag ac">{KIND_LABEL[e.kind]}</span>
        {e.source && <span className="tag">{e.source}</span>}
        {e.meta?.historic && <span className="tag warn">Archive record</span>}
        {mark && <span className="tag ok">Bookmarked</span>}
      </div>
      <h3 className="dos-title">{e.title}</h3>
      {e.subtitle && <p className="dos-sub">{e.subtitle}</p>}
      {e.time !== undefined && (
        <div className="dos-time num">
          {utcStamp(e.time)} · {rel(e.time, now)}
          {tz && <> · {clock(e.time, tz)} {pt!.tzAbbr} local</>}
        </div>
      )}

      <div className="dos-actions">
        <button className={`btn ${mark ? 'on' : 'pri'}`} aria-pressed={!!mark} onClick={() => toast(toggleBookmark(e) ? 'Bookmarked' : 'Bookmark removed')}>
          <Icon name="star" size={13} /> {mark ? 'Saved' : 'Bookmark'}
        </button>
        {located && (
          <button className="btn" onClick={() => go(globeRoute(e.lat!, e.lon!))}>
            <Icon name="intel" size={13} /> Globe
          </button>
        )}
        <button className={`btn ${saved ? 'on' : ''}`} onClick={() => (saved ? go('graph') : addToGraph(e))}>
          <Icon name={saved ? 'check' : 'graph'} size={13} /> {saved ? 'In graph' : 'To graph'}
        </button>
        {located && (
          <button className="btn" onClick={() => void copyText(toDD(e.lat!, e.lon!, 5), 'Coordinates copied')}>
            <Icon name="copy" size={13} /> Coords
          </button>
        )}
        {e.url && (
          <a className="btn" href={e.url} target="_blank" rel="noreferrer noopener">
            <Icon name="ext" size={13} /> Source
          </a>
        )}
      </div>

      {mark && (
        <label className="field">
          <span>Your note</span>
          <textarea className="ta" rows={2} value={mark.note ?? ''} placeholder="Why this matters to you" onChange={(ev) => bookmarks.set((list) => list.map((x) => (entityKey(x) === entityKey(e) ? { ...x, note: ev.target.value } : x)))} />
        </label>
      )}

      {located && (
        <section className="dos-sec dos-loc">
          <div className="dos-globe">
            <MiniGlobe lat={e.lat!} lon={e.lon!} from={loc} dots={dots} time={now} height={148} />
          </div>
          <dl className="kv">
            <dt>Position</dt>
            <dd>{toDD(e.lat!, e.lon!, 4)}{mgrs && <><br /><span className="faint">{mgrs}</span></>}</dd>
            <dt>Where</dt>
            <dd>{country ?? 'Open water'} · {regionOf(e.lat!, e.lon!)}</dd>
            <dt>From {loc.source === 'gps' ? 'you' : loc.name}</dt>
            <dd>{qs(dist(d))} · {b!.toFixed(0)}° {compassPoint(b!)}</dd>
            <dt>Local time</dt>
            <dd>
              {tz ? <>{clock(now, tz)} {pt!.tzAbbr}<br /><span className="faint">{tz}</span></> : ptErr ? <>≈ UTC{zoneByLon >= 0 ? '+' : ''}{zoneByLon} <span className="faint">(by longitude)</span></> : <span className="faint">resolving…</span>}
            </dd>
            <dt>Solar time</dt>
            <dd>{solar} <span className="faint">mean, from longitude</span></dd>
            <dt>Sun</dt>
            <dd className={sunState(sun!.altitude).cls}>{sunState(sun!.altitude).label}</dd>
            {st && (st.sunrise || st.sunset) ? (
              <>
                <dt>Rise / set</dt>
                <dd>{st.sunrise ? clock(st.sunrise, tz ?? 'UTC') : '—'} / {st.sunset ? clock(st.sunset, tz ?? 'UTC') : '—'}{!tz && ' UTC'}</dd>
              </>
            ) : st ? (
              <>
                <dt>Rise / set</dt>
                <dd>{st.dayLength > 0 ? 'Sun does not set today' : 'Sun does not rise today'}</dd>
              </>
            ) : null}
            {pt && pt.tempC !== null && (
              <>
                <dt>There now</dt>
                <dd>{qs(temp(pt.tempC))} · {wxText(pt.code)}{pt.windKmh !== null && <><br /><span className="faint">wind {qs(speed(pt.windKmh))} from {compassPoint(pt.windDir ?? 0)}</span></>}</dd>
              </>
            )}
            {pt?.elevation !== null && pt?.elevation !== undefined && e.kind === 'place' && (
              <>
                <dt>Elevation</dt>
                <dd>{Math.round(pt.elevation).toLocaleString()} m <span className="faint">model terrain</span></dd>
              </>
            )}
          </dl>
          {pt && <div className="src">TIME ZONE AND CONDITIONS <a href="https://open-meteo.com/" target="_blank" rel="noreferrer noopener">Open-Meteo</a> · SUN AND DISTANCES COMPUTED ON-DEVICE</div>}
        </section>
      )}
      {!located && <div className="note">The source publishes no coordinates for this item, so there is no map position, local time or nearby context.</div>}

      {e.facts && Object.keys(e.facts).length > 0 && (
        <section className="dos-sec">
          <h4>Facts</h4>
          <dl className="kv">
            {Object.entries(e.facts).map(([k, v]) => (
              <span key={k} style={{ display: 'contents' }}>
                <dt>{k}</dt>
                <dd>{fmtFact(v)}</dd>
              </span>
            ))}
          </dl>
        </section>
      )}

      {e.body && e.body !== e.subtitle && (
        <section className="dos-sec">
          <h4>Report</h4>
          <div className="dos-body">{e.body}</div>
        </section>
      )}

      {located && (
        <section className="dos-sec">
          <h4>Nearby now · within {qs(dist(NEAR_KM, 0))}</h4>
          {nearby.length ? (
            <div className="list dos-list">
              {nearby.map(({ x, d: dd }) => (
                <button key={x.id} className="li" onClick={() => follow(e, entityFromIntel(x))}>
                  <span className="grow">
                    <span className="t trunc" style={{ display: 'block' }}>{x.title}</span>
                    <span className="m">{rel(x.time, now)} · {x.source}</span>
                  </span>
                  <span className="num faint" style={{ whiteSpace: 'nowrap' }}>{qs(dist(dd))}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="src">{q.data || n.data || w.data ? 'NO EARTHQUAKE, NATURAL EVENT OR US WEATHER ALERT IN THE LOADED FEEDS IS THIS CLOSE.' : 'FEEDS NOT LOADED YET.'}</div>
          )}
        </section>
      )}

      {(e.kind === 'quake' || e.kind === 'place' || e.kind === 'event' || e.kind === 'storm') && <History e={e} />}
    </div>
  );
}

/** Global dossier: a bottom sheet on a narrow screen, a docked side panel on a wide one. */
export default function Dossier() {
  const e = useDossier();
  const bp = useBp();
  useEffect(() => {
    if (!e) trail = [];
  }, [e]);
  useEffect(() => {
    if (!e || bp === 'n') return;
    const esc = (ev: KeyboardEvent) => ev.key === 'Escape' && closeDossier();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [e, bp]);
  if (!e) return null;
  const back = trail.length ? (
    <button
      className="ibtn"
      aria-label="Back to the previous item"
      title={`Back to ${trail[trail.length - 1].title}`}
      onClick={() => {
        const prev = trail[trail.length - 1];
        trail = trail.slice(0, -1);
        openDossier(prev);
      }}
    >
      <Icon name="chevL" />
    </button>
  ) : undefined;
  if (bp === 'n') {
    return (
      <Sheet title={`Dossier · ${KIND_LABEL[e.kind]}`} onClose={closeDossier} actions={back}>
        <View key={entityKey(e)} e={e} />
      </Sheet>
    );
  }
  return (
    <aside className="dos-drawer" aria-label={`Dossier: ${e.title}`}>
      <header>
        {back}
        <span className="code">DSR</span>
        <b className="grow trunc">Dossier · {KIND_LABEL[e.kind]}</b>
        <button className="ibtn" onClick={closeDossier} aria-label="Close dossier"><Icon name="close" /></button>
      </header>
      <div className="dos-scroll">
        <View key={entityKey(e)} e={e} />
      </div>
    </aside>
  );
}
