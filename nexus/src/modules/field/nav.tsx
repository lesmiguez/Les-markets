import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../core/store';
import { waypoints, type Waypoint } from '../../core/userdata';
import { useLocation, startGps } from '../../core/location';
import { patchSettings, useSettings } from '../../core/settings';
import { bearingDeg, compassPoint, destination, distanceKm, norm180, norm360, toDD } from '../../core/geo';
import * as F from '../../core/format';
import { ConfirmBtn, Empty, Field, Icon, NumInput, Panel, Seg, Sheet, Stat, copyText, downloadFile, toast, useNow } from '../../ui';
import { CoordFormats, Formula, PointPicker, Result, addWaypoint, coordFormats, n, parseAny, resolvePoint, useImperial, type PointState } from './shared';

// ── Compass ──────────────────────────────────────────────────

type HeadingState =
  | { status: 'init' | 'need-permission' | 'denied' | 'unavailable'; heading: null; kind: null }
  | { status: 'active'; heading: number; kind: 'magnetic' | 'absolute' };

/** Device heading from the orientation sensor. Never synthesised: no event, no heading. */
function useHeading(): [HeadingState, () => void] {
  const [st, setSt] = useState<HeadingState>({ status: 'init', heading: null, kind: null });
  const [armed, setArmed] = useState(0);
  useEffect(() => {
    const DOE = (window as any).DeviceOrientationEvent;
    if (!DOE) {
      setSt({ status: 'unavailable', heading: null, kind: null });
      return;
    }
    if (typeof DOE.requestPermission === 'function' && armed === 0) {
      setSt({ status: 'need-permission', heading: null, kind: null });
      return;
    }
    let got = false;
    let last = 0;
    const on = (e: any) => {
      let h: number | null = null;
      let kind: 'magnetic' | 'absolute' = 'absolute';
      if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) {
        h = e.webkitCompassHeading; // iOS: already compensated for screen rotation, magnetic north
        kind = 'magnetic';
      } else if (e.absolute === true && typeof e.alpha === 'number') {
        const angle = (screen.orientation?.angle ?? (window as any).orientation ?? 0) as number;
        h = norm360(360 - e.alpha + angle);
      }
      if (h === null) return;
      got = true;
      const now = performance.now();
      if (now - last < 60) return;
      last = now;
      setSt({ status: 'active', heading: h, kind });
    };
    window.addEventListener('deviceorientationabsolute', on as EventListener);
    window.addEventListener('deviceorientation', on as EventListener);
    const t = setTimeout(() => !got && setSt({ status: 'unavailable', heading: null, kind: null }), 2500);
    return () => {
      clearTimeout(t);
      window.removeEventListener('deviceorientationabsolute', on as EventListener);
      window.removeEventListener('deviceorientation', on as EventListener);
    };
  }, [armed]);
  const request = () => {
    const DOE = (window as any).DeviceOrientationEvent;
    DOE.requestPermission()
      .then((r: string) => (r === 'granted' ? setArmed((a) => a + 1) : setSt({ status: 'denied', heading: null, kind: null })))
      .catch(() => setSt({ status: 'denied', heading: null, kind: null }));
  };
  return [st, request];
}

function CompassCard({ heading, target }: { heading: number | null; target: number | null }) {
  // Accumulate rotation so the card takes the short way round through north.
  const rot = useRef(0);
  const h = heading ?? 0;
  rot.current += norm180(-h - rot.current);
  const ticks = [];
  for (let d = 0; d < 360; d += 5) {
    const major = d % 30 === 0, mid = d % 10 === 0;
    ticks.push(<line key={d} x1="100" y1={major ? 13 : mid ? 15 : 17} x2="100" y2="21" transform={`rotate(${d} 100 100)`} className={major ? 'maj' : ''} />);
  }
  const labels = [];
  for (let d = 0; d < 360; d += 30) {
    const card = d % 90 === 0;
    labels.push(
      <text key={d} x="100" y={card ? 40 : 34} transform={`rotate(${d} 100 100)`} className={card ? (d === 0 ? 'card north' : 'card') : 'deg'} textAnchor="middle">
        {card ? 'NESW'[d / 90] : d / 10}
      </text>,
    );
  }
  return (
    <svg viewBox="0 0 200 200" className={`fld-compass ${heading === null ? 'idle' : ''}`} role="img" aria-label={heading === null ? 'Compass card, no heading available' : `Heading ${Math.round(heading)} degrees`}>
      <circle cx="100" cy="100" r="96" className="ring" />
      <circle cx="100" cy="100" r="62" className="ring inner" />
      <g style={{ transform: `rotate(${rot.current}deg)`, transformOrigin: '100px 100px' }} className="card-g">
        {ticks}
        {labels}
        {target !== null && (
          <g transform={`rotate(${target} 100 100)`} className="tgt">
            <path d="M100 24 106 38H94Z" />
            <line x1="100" y1="38" x2="100" y2="62" />
          </g>
        )}
      </g>
      <path d="M100 2 105 12H95Z" className="lubber" />
      <line x1="100" y1="72" x2="100" y2="128" className="cross" />
      <line x1="72" y1="100" x2="128" y2="100" className="cross" />
    </svg>
  );
}

export function Compass() {
  const [st, request] = useHeading();
  const { loc } = useLocation();
  const wps = useStore(waypoints);
  const [wpId, setWpId] = useState('');
  const wp = wps.find((w) => w.id === wpId);
  const brg = wp ? bearingDeg(loc.lat, loc.lon, wp.lat, wp.lon) : null;
  const rng = wp ? distanceKm(loc.lat, loc.lon, wp.lat, wp.lon) : null;
  const moving = loc.source === 'gps' && (loc.speed ?? 0) > 0.7 && loc.heading !== null && loc.heading !== undefined && !Number.isNaN(loc.heading);
  const heading = st.status === 'active' ? st.heading : null;
  const turn = heading !== null && brg !== null ? norm180(brg - heading) : null;
  return (
    <div className="stack">
      <Panel title="Compass" code="FLD-CMP">
        <div className="fld-compass-wrap">
          <CompassCard heading={heading} target={brg} />
          <div className="fld-compass-read">
            {heading !== null ? (
              <>
                <div className="num big">{String(Math.round(heading) % 360).padStart(3, '0')}°</div>
                <div className="lbl">{compassPoint(heading)} · {st.kind === 'magnetic' ? 'magnetic' : 'device absolute'}</div>
              </>
            ) : (
              <>
                <div className="num big faint">---°</div>
                <div className="lbl">{st.status === 'init' ? 'waiting for sensor' : st.status === 'need-permission' ? 'permission required' : st.status === 'denied' ? 'permission denied' : 'no heading sensor'}</div>
              </>
            )}
          </div>
        </div>
        {st.status === 'need-permission' && (
          <button className="btn pri lg" style={{ width: '100%', marginTop: 10 }} onClick={request}>
            <Icon name="field" size={14} /> Enable compass sensor
          </button>
        )}
        {(st.status === 'unavailable' || st.status === 'denied') && (
          <div className="note warn" style={{ marginTop: 10 }}>
            {st.status === 'denied'
              ? 'Motion & orientation access was denied. Allow it in the browser’s site settings, then reopen this tool.'
              : 'This device or browser is not reporting an absolute orientation heading (common on desktops and on browsers that withhold the magnetometer). The card is shown north-up and is not a live heading.'}
            {' '}
            {moving ? 'GPS course over ground is shown below while you are moving.' : 'With a GPS fix, course over ground appears below once you are moving.'}
          </div>
        )}
        <div className="stats" style={{ marginTop: 12 }}>
          <Stat size="sm" label="GPS course" value={moving ? `${Math.round(loc.heading!)}°` : '—'} sub={moving ? `${compassPoint(loc.heading!)} · ${F.qs(F.speed((loc.speed ?? 0) * 3.6, 1))}` : loc.source === 'gps' ? 'stationary' : 'no GPS fix'} />
          <Stat size="sm" label="Bearing to target" value={brg !== null ? `${brg.toFixed(0)}°` : '—'} sub={brg !== null ? `${compassPoint(brg)} true` : 'select a waypoint'} tone={brg !== null ? 'ac' : ''} />
          <Stat size="sm" label="Range" value={rng !== null ? F.dist(rng).v : '—'} unit={rng !== null ? F.dist(rng).u : undefined} sub={wp?.name ?? ''} />
          <Stat size="sm" label="Turn" value={turn !== null ? `${Math.abs(turn).toFixed(0)}° ${turn >= 0 ? 'R' : 'L'}` : '—'} sub={turn !== null ? (Math.abs(turn) < 5 ? 'on bearing' : '') : 'needs live heading'} tone={turn !== null && Math.abs(turn) < 5 ? 'ok' : ''} />
        </div>
        <Field label="Steer to waypoint">
          <select className="sel" value={wpId} onChange={(e) => setWpId(e.target.value)}>
            <option value="">{wps.length ? 'None' : 'No waypoints saved'}</option>
            {wps.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </Field>
        <Formula>
          <p>Heading comes from the browser’s orientation sensor: <b>webkitCompassHeading</b> on iOS (magnetic north) or an <b>absolute</b> DeviceOrientation event elsewhere (360° − alpha, corrected for screen rotation). Relative orientation events are ignored because they are not referenced to north.</p>
          <p>Magnetic declination is <b>not</b> applied. Bearings to waypoints are true great-circle bearings from the active position, so on a magnetic heading the two differ by your local declination. Keep the device flat and away from metal; calibrate by moving it in a figure-eight.</p>
          <p>GPS course is the direction of travel reported by the receiver and is only meaningful above walking pace.</p>
        </Formula>
      </Panel>
    </div>
  );
}

// ── GPS position ─────────────────────────────────────────────

export function Position() {
  const { loc, gps } = useLocation();
  const s = useSettings();
  const now = useNow(1000);
  const [name, setName] = useState('');
  const fix = loc.source === 'gps';
  const age = fix && loc.time ? now - loc.time : null;
  const hasAlt = loc.altitude !== null && loc.altitude !== undefined;
  return (
    <div className="stack">
      <Panel
        title="Position"
        code="FLD-POS"
        actions={<span className={`tag ${fix ? 'ok' : gps.status === 'denied' || gps.status === 'error' ? 'crit' : 'warn'}`}>{fix ? 'GPS fix' : gps.status === 'prompting' ? 'acquiring' : 'saved location'}</span>}
      >
        {!fix && (
          <div className="note warn" style={{ marginBottom: 10 }}>
            Showing the saved location <b>{loc.name}</b>, not a device fix.
            {gps.status === 'denied' && ' Location permission is denied for this site — allow it in the browser’s site settings.'}
            {gps.status === 'unavailable' && ' This browser has no geolocation support.'}
            {gps.status === 'error' && ` Last error: ${gps.error}.`}
            {gps.status === 'prompting' && ' Waiting for the receiver…'}
          </div>
        )}
        {(!fix || s.activeLocation !== 'gps') && gps.status !== 'unavailable' && (
          <button className="btn pri lg" style={{ width: '100%', marginBottom: 10 }} onClick={() => (patchSettings({ activeLocation: 'gps' }), startGps())}>
            <Icon name="locate" size={14} /> {gps.status === 'prompting' ? 'Acquiring…' : 'Use device GPS'}
          </button>
        )}
        <CoordFormats lat={loc.lat} lon={loc.lon} />
        <div className="stats" style={{ marginTop: 12 }}>
          <Stat size="sm" label="Accuracy" value={fix ? `±${F.len(loc.accuracy ?? null).v}` : '—'} unit={fix ? F.len(0).u : undefined} sub={fix ? 'horizontal, 68%' : 'no fix'} tone={fix && (loc.accuracy ?? 999) <= 15 ? 'ok' : fix && (loc.accuracy ?? 0) > 100 ? 'warn' : ''} />
          <Stat size="sm" label="Altitude" value={hasAlt ? F.len(loc.altitude!).v : '—'} unit={hasAlt ? F.len(0).u : undefined} sub={hasAlt ? (loc.altitudeAccuracy ? `±${F.qs(F.len(loc.altitudeAccuracy))} · WGS84` : 'WGS84 ellipsoid') : fix ? 'not reported' : 'no fix'} />
          <Stat size="sm" label="Speed" value={fix && loc.speed !== null && loc.speed !== undefined ? F.speed(loc.speed * 3.6, 1).v : '—'} unit={fix && loc.speed !== null && loc.speed !== undefined ? F.speed(0).u : undefined} sub={fix && (loc.speed === null || loc.speed === undefined) ? 'not reported' : ''} />
          <Stat size="sm" label="Course" value={fix && loc.heading !== null && loc.heading !== undefined && !Number.isNaN(loc.heading) && (loc.speed ?? 0) > 0.3 ? `${Math.round(loc.heading)}°` : '—'} sub={fix && (loc.speed ?? 0) <= 0.3 ? 'stationary' : ''} />
          <Stat size="sm" label="Fix age" value={age !== null ? `${Math.max(0, Math.round(age / 1000))}` : '—'} unit={age !== null ? 's' : undefined} tone={age !== null && age > 60_000 ? 'warn' : ''} sub={fix && loc.time ? F.utcClock(loc.time) + 'Z' : ''} />
        </div>
        <hr className="hr" />
        <div className="row">
          <input className="inp grow" placeholder="Waypoint name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Waypoint name" />
          <button className="btn pri" onClick={() => (addWaypoint(name || `Mark ${F.utcClock(Date.now(), false)}Z`, loc.lat, loc.lon, fix ? loc.altitude : null, fix ? `GPS ±${Math.round(loc.accuracy ?? 0)} m` : `Saved location: ${loc.name}`), setName(''))}>
            <Icon name="pin" size={13} /> Mark here
          </button>
        </div>
        <Formula>
          <p>Position, accuracy, altitude, speed and course are exactly what the browser’s Geolocation API reports; fields the device does not supply are shown as “—”. Accuracy is the receiver’s own 68% horizontal estimate.</p>
          <p>Altitude is height above the WGS84 ellipsoid on most devices, which can differ from mean-sea-level elevation by tens of metres. UTM/MGRS are computed on WGS84; UTM is undefined beyond 80°S / 84°N.</p>
        </Formula>
      </Panel>
    </div>
  );
}

// ── Coordinate converter ─────────────────────────────────────

const SAMPLES = ['30.6485, -91.1565', '30°38′54.6″N 91°09′23.4″W', '15R 676648 3392091', '18S UJ 23394 07395', 'EM40kp'];

export function Coords() {
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const { loc } = useLocation();
  const parsed = useMemo(() => {
    if (!text.trim()) return null;
    try {
      return { ok: parseAny(text) };
    } catch (e: any) {
      return { err: String(e.message) };
    }
  }, [text]);
  const p = parsed && 'ok' in parsed ? parsed.ok : null;
  return (
    <div className="stack">
      <Panel title="Coordinate converter" code="FLD-CRD">
        <Field label="Coordinate in any format">
          <input className="inp" value={text} onChange={(e) => setText(e.target.value)} placeholder="DD · DMS · DDM · UTM · MGRS · Maidenhead" autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
        </Field>
        <div className="chips" style={{ margin: '8px 0' }}>
          <button className="chip" onClick={() => setText(toDD(loc.lat, loc.lon, 6))}>Active position</button>
          {SAMPLES.map((s) => <button key={s} className="chip" onClick={() => setText(s)} title="Example">{s}</button>)}
        </div>
        {parsed && 'err' in parsed && <div className="note warn">{parsed.err}</div>}
        {!parsed && <Empty title="Awaiting input">Type or paste a coordinate — the format is detected automatically.</Empty>}
        {p && (
          <>
            <div className="row between" style={{ marginBottom: 6 }}>
              <span className="tag ac">read as {p.format}</span>
              <span className="src">
                {F.qs(F.dist(distanceKm(loc.lat, loc.lon, p.lat, p.lon)))} at {bearingDeg(loc.lat, loc.lon, p.lat, p.lon).toFixed(0)}° from active position
              </span>
            </div>
            <CoordFormats lat={p.lat} lon={p.lon} />
            <div className="row" style={{ marginTop: 10 }}>
              <input className="inp grow" placeholder="Waypoint name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Waypoint name" />
              <button className="btn pri" onClick={() => (addWaypoint(name || text.trim().slice(0, 24), p.lat, p.lon, null, `Entered as ${p.format}: ${text.trim()}`), setName(''))}>
                <Icon name="pin" size={13} /> Save
              </button>
              <button className="btn" onClick={() => copyText(coordFormats(p.lat, p.lon).map((r) => `${r.label} ${r.value}`).join('\n'), 'All formats copied')}>Copy all</button>
            </div>
          </>
        )}
        <Formula>
          <p>All conversions use the WGS84 ellipsoid. UTM uses the standard transverse-Mercator series (scale 0.9996) including the Norway and Svalbard zone exceptions; MGRS truncates (never rounds) to the 1 m square; Maidenhead is the 6-character locator.</p>
          <p>Parsing a truncated MGRS or a Maidenhead locator returns the <b>centre</b> of the referenced square. Accepted DMS/DDM input needs N/S and E/W letters, before or after each part.</p>
        </Formula>
      </Panel>
    </div>
  );
}

// ── Bearing & distance ───────────────────────────────────────

export function Bearing() {
  const imp = useImperial();
  const { loc } = useLocation();
  const wps = useStore(waypoints);
  const [mode, setMode] = useState<'between' | 'project'>('between');
  const [from, setFrom] = useState<PointState>({ src: 'here', wp: '', text: '' });
  const [to, setTo] = useState<PointState>({ src: wps.length ? 'wp' : 'typed', wp: wps[0]?.id ?? '', text: '' });
  const [brg, setBrg] = useState<number | null>(90);
  const [range, setRange] = useState<number | null>(10);
  const [name, setName] = useState('');
  const a = resolvePoint(from, loc, wps);
  const b = resolvePoint(to, loc, wps);
  const unit = imp ? 'mi' : 'km';
  const toKm = (v: number) => (imp ? v / 0.621371 : v);
  let body;
  if (mode === 'between') {
    if (a.point && b.point) {
      const d = distanceKm(a.point.lat, a.point.lon, b.point.lat, b.point.lon);
      const init = bearingDeg(a.point.lat, a.point.lon, b.point.lat, b.point.lon);
      const back = bearingDeg(b.point.lat, b.point.lon, a.point.lat, a.point.lon);
      const mid = destination(a.point.lat, a.point.lon, init, d / 2);
      body = (
        <>
          <Result
            rows={[
              { label: 'Distance', value: F.dist(d).v, unit: F.dist(d).u, tone: 'ac', sub: `${n(d, 2)} km · ${n(d * 0.621371, 2)} mi · ${n(d / 1.852, 2)} nmi` },
              { label: 'Initial bearing', value: `${init.toFixed(1)}°`, sub: `${compassPoint(init)} true` },
              { label: 'Back bearing', value: `${back.toFixed(1)}°`, sub: `${compassPoint(back)} true, from the far end` },
            ]}
          />
          <dl className="kv" style={{ marginTop: 10 }}>
            <dt>Midpoint</dt>
            <dd>
              <button className="fld-plain num" onClick={() => copyText(toDD(mid[0], mid[1], 5), 'Midpoint copied')}>{toDD(mid[0], mid[1], 5)}</button>
            </dd>
            <dt>Reciprocal of initial</dt>
            <dd>{norm360(init + 180).toFixed(1)}°</dd>
          </dl>
        </>
      );
    } else body = <Empty title="Two points needed">{a.error ?? b.error}</Empty>;
  } else if (a.point && brg !== null && range !== null && range >= 0) {
    const [la, lo] = destination(a.point.lat, a.point.lon, brg, toKm(range));
    body = (
      <>
        <div className="lbl" style={{ marginBottom: 6 }}>Destination</div>
        <CoordFormats lat={la} lon={lo} />
        <div className="row" style={{ marginTop: 10 }}>
          <input className="inp grow" placeholder="Waypoint name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Waypoint name" />
          <button className="btn pri" onClick={() => (addWaypoint(name || `${brg.toFixed(0)}° / ${range} ${unit}`, la, lo, null, `Projected ${range} ${unit} at ${brg}° from ${a.point!.label}`), setName(''))}>
            <Icon name="pin" size={13} /> Save
          </button>
        </div>
      </>
    );
  } else body = <Empty title="Inputs needed">{a.error ?? 'Enter a bearing and a distance'}</Empty>;
  return (
    <div className="stack">
      <Panel title="Bearing & distance" code="FLD-BRG" actions={<Seg value={mode} onChange={setMode} options={[{ v: 'between', l: 'Between' }, { v: 'project', l: 'Project' }]} label="Mode" />}>
        <div className="stack">
          <PointPicker label="From" value={from} onChange={setFrom} />
          {mode === 'between' ? (
            <PointPicker label="To" value={to} onChange={setTo} />
          ) : (
            <div className="fields">
              <Field label="Bearing (° true)"><NumInput value={brg} onChange={setBrg} min={0} max={360} /></Field>
              <Field label={`Distance (${unit})`}><NumInput value={range} onChange={setRange} min={0} /></Field>
            </div>
          )}
          {mode === 'between' && (
            <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => (setFrom(to), setTo(from))}>
              <Icon name="swap" size={12} /> Swap
            </button>
          )}
          <hr className="hr" style={{ margin: 0 }} />
          {body}
        </div>
        <Formula>
          <p>Great-circle (shortest path) on a sphere of mean radius 6,371.0088 km: haversine distance, forward azimuth for the initial bearing, and the direct solution for a projected point. Error against the WGS84 ellipsoid is at most about 0.3%.</p>
          <p>Bearings are <b>true</b>, not magnetic. On long legs the bearing changes along the route, so the back bearing is not simply the initial bearing ± 180°.</p>
        </Formula>
      </Panel>
    </div>
  );
}

// ── Waypoints ────────────────────────────────────────────────

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

function toGpx(list: Waypoint[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="NEXUS" xmlns="http://www.topografix.com/GPX/1/1">\n${list
    .map((w) => `  <wpt lat="${w.lat.toFixed(7)}" lon="${w.lon.toFixed(7)}">${w.alt !== null && w.alt !== undefined ? `<ele>${w.alt.toFixed(1)}</ele>` : ''}<time>${new Date(w.created).toISOString()}</time><name>${esc(w.name)}</name>${w.note ? `<desc>${esc(w.note)}</desc>` : ''}</wpt>`)
    .join('\n')}\n</gpx>\n`;
}

function parseImport(text: string): Omit<Waypoint, 'id'>[] {
  const t = text.trim();
  const valid = (lat: number, lon: number) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  if (t.startsWith('<')) {
    const doc = new DOMParser().parseFromString(t, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('File is not valid GPX');
    return [...doc.querySelectorAll('wpt')].flatMap((el, i) => {
      const lat = Number(el.getAttribute('lat')), lon = Number(el.getAttribute('lon'));
      if (!valid(lat, lon)) return [];
      const ele = el.querySelector('ele')?.textContent;
      const time = Date.parse(el.querySelector('time')?.textContent ?? '');
      return [{ name: el.querySelector('name')?.textContent?.trim() || `Imported ${i + 1}`, lat, lon, alt: ele && Number.isFinite(+ele) ? +ele : null, note: el.querySelector('desc')?.textContent ?? undefined, created: Number.isFinite(time) ? time : Date.now() }];
    });
  }
  const j = JSON.parse(t);
  const arr: any[] = Array.isArray(j) ? j : Array.isArray(j.waypoints) ? j.waypoints : [];
  return arr.flatMap((w, i) => {
    const lat = Number(w.lat ?? w.latitude), lon = Number(w.lon ?? w.lng ?? w.longitude);
    if (!valid(lat, lon)) return [];
    return [{ name: String(w.name ?? `Imported ${i + 1}`), lat, lon, alt: Number.isFinite(+w.alt) && w.alt !== null ? +w.alt : null, note: w.note ? String(w.note) : undefined, created: Number.isFinite(+w.created) ? +w.created : Date.now() }];
  });
}

function WaypointForm({ wp, onClose }: { wp: Waypoint | null; onClose: () => void }) {
  const { loc } = useLocation();
  const [name, setName] = useState(wp?.name ?? '');
  const [coord, setCoord] = useState(wp ? toDD(wp.lat, wp.lon, 6) : toDD(loc.lat, loc.lon, 6));
  const [alt, setAlt] = useState<number | null>(wp?.alt ?? null);
  const [note, setNote] = useState(wp?.note ?? '');
  let parsed: { lat: number; lon: number; format: string } | null = null, err = '';
  try {
    parsed = parseAny(coord);
  } catch (e: any) {
    err = e.message;
  }
  const save = () => {
    if (!parsed) return;
    if (wp) waypoints.set((l) => l.map((x) => (x.id === wp.id ? { ...x, name: name.trim() || x.name, lat: parsed!.lat, lon: parsed!.lon, alt, note: note || undefined } : x)));
    else addWaypoint(name, parsed.lat, parsed.lon, alt, note || undefined);
    onClose();
  };
  return (
    <Sheet title={wp ? 'Edit waypoint' : 'New waypoint'} onClose={onClose}>
      <div className="stack">
        <Field label="Name"><input className="inp" value={name} onChange={(e) => setName(e.target.value)} placeholder="Camp, cache, trailhead…" autoFocus={!wp} /></Field>
        <Field label="Coordinate (any format)" hint={parsed ? `Read as ${parsed.format} → ${toDD(parsed.lat, parsed.lon, 6)}` : err}>
          <input className="inp" value={coord} onChange={(e) => setCoord(e.target.value)} autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
        </Field>
        <div className="row">
          <button className="btn sm" onClick={() => setCoord(toDD(loc.lat, loc.lon, 6))}><Icon name="locate" size={12} /> Active position</button>
          <span className="src">{loc.source === 'gps' ? `GPS ±${Math.round(loc.accuracy ?? 0)} m` : `saved: ${loc.name}`}</span>
        </div>
        <Field label="Altitude (m, optional)"><NumInput value={alt} onChange={setAlt} /></Field>
        <Field label="Note"><textarea className="ta" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <button className="btn pri lg" onClick={save} disabled={!parsed}>{wp ? 'Save changes' : 'Save waypoint'}</button>
      </div>
    </Sheet>
  );
}

export function Waypoints() {
  const list = useStore(waypoints);
  const { loc } = useLocation();
  const [sort, setSort] = useState<'dist' | 'name' | 'date'>('dist');
  const [edit, setEdit] = useState<Waypoint | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const r = list.filter((w) => !t || `${w.name} ${w.note ?? ''}`.toLowerCase().includes(t)).map((w) => ({ w, d: distanceKm(loc.lat, loc.lon, w.lat, w.lon), b: bearingDeg(loc.lat, loc.lon, w.lat, w.lon) }));
    r.sort((x, y) => (sort === 'dist' ? x.d - y.d : sort === 'name' ? x.w.name.localeCompare(y.w.name) : y.w.created - x.w.created));
    return r;
  }, [list, loc.lat, loc.lon, sort, q]);
  const onImport = async (f: File | undefined) => {
    if (!f) return;
    try {
      const items = parseImport(await f.text());
      if (!items.length) throw new Error('No waypoints found in file');
      const have = new Set(list.map((w) => `${w.name}|${w.lat.toFixed(6)}|${w.lon.toFixed(6)}`));
      const fresh = items.filter((w) => !have.has(`${w.name}|${w.lat.toFixed(6)}|${w.lon.toFixed(6)}`));
      waypoints.set((l) => [...fresh.map((w, i) => ({ ...w, id: `${Date.now().toString(36)}${i.toString(36)}${Math.random().toString(36).slice(2, 5)}` })), ...l]);
      toast(`${fresh.length} imported${items.length - fresh.length ? `, ${items.length - fresh.length} duplicates skipped` : ''}`);
    } catch (e: any) {
      toast(`Import failed: ${e.message}`, true);
    }
    if (file.current) file.current.value = '';
  };
  return (
    <div className="stack">
      <Panel
        title={`Waypoints · ${list.length}`}
        code="FLD-WPT"
        flush
        actions={
          <button className="btn sm pri" onClick={() => setEdit('new')}>
            <Icon name="plus" size={12} /> New
          </button>
        }
      >
        <div className="fld-toolbar">
          <input className="inp grow" placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter waypoints" />
          <Seg value={sort} onChange={setSort} options={[{ v: 'dist', l: 'Near' }, { v: 'name', l: 'A–Z' }, { v: 'date', l: 'New' }]} label="Sort" />
        </div>
        {!list.length ? (
          <Empty title="No waypoints">Mark your position from the GPS tool, convert a coordinate, or add one here. Stored on this device only.</Empty>
        ) : !rows.length ? (
          <Empty title="No match" />
        ) : (
          <div className="list">
            {rows.map(({ w, d, b }) => (
              <div key={w.id} className={`fld-wp ${open === w.id ? 'open' : ''}`}>
                <button className="li" onClick={() => setOpen(open === w.id ? null : w.id)} aria-expanded={open === w.id}>
                  <Icon name="pin" size={15} className="ac" />
                  <div className="grow">
                    <div className="t trunc">{w.name}</div>
                    <div className="m trunc">{toDD(w.lat, w.lon, 5)}{w.note ? ` · ${w.note}` : ''}</div>
                  </div>
                  <div className="right">
                    <div className="num">{F.qs(F.dist(d))}</div>
                    <div className="m num">{b.toFixed(0)}° {compassPoint(b)}</div>
                  </div>
                </button>
                {open === w.id && (
                  <div className="fld-wp-detail">
                    <CoordFormats lat={w.lat} lon={w.lon} />
                    <dl className="kv" style={{ margin: '8px 0' }}>
                      {w.alt !== null && w.alt !== undefined && (<><dt>Altitude</dt><dd>{F.qs(F.len(w.alt))}</dd></>)}
                      <dt>Created</dt><dd>{F.utcStamp(w.created)}</dd>
                      {w.note && (<><dt>Note</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{w.note}</dd></>)}
                    </dl>
                    <div className="row wrap">
                      <button className="btn sm" onClick={() => setEdit(w)}><Icon name="edit" size={12} /> Edit</button>
                      <a className="btn sm" href={`https://www.openstreetmap.org/?mlat=${w.lat}&mlon=${w.lon}#map=14/${w.lat}/${w.lon}`} target="_blank" rel="noreferrer"><Icon name="ext" size={12} /> OSM</a>
                      <a className="btn sm" href={`geo:${w.lat},${w.lon}?q=${w.lat},${w.lon}(${encodeURIComponent(w.name)})`}><Icon name="ext" size={12} /> Maps app</a>
                      <span className="grow" />
                      <ConfirmBtn onConfirm={() => (waypoints.set((l) => l.filter((x) => x.id !== w.id)), setOpen(null))}>Delete</ConfirmBtn>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="fld-toolbar foot">
          <button className="btn sm" disabled={!list.length} onClick={() => downloadFile(`nexus-waypoints-${new Date().toISOString().slice(0, 10)}.gpx`, toGpx(list), 'application/gpx+xml')}><Icon name="download" size={12} /> GPX</button>
          <button className="btn sm" disabled={!list.length} onClick={() => downloadFile(`nexus-waypoints-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(list, null, 2))}><Icon name="download" size={12} /> JSON</button>
          <button className="btn sm" onClick={() => file.current?.click()}><Icon name="upload" size={12} /> Import</button>
          <input ref={file} type="file" accept=".gpx,.json,application/json,application/gpx+xml,text/xml" className="sr" aria-label="Import GPX or JSON" onChange={(e) => void onImport(e.target.files?.[0])} />
          <span className="grow" />
          <span className="src">range/bearing from {loc.source === 'gps' ? 'GPS fix' : loc.name}</span>
        </div>
      </Panel>
      {edit && <WaypointForm wp={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
