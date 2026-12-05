import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import './intel.css';
import { CATS, SIGNIFICANCE_RULES, useIntel, type IntelCat, type IntelEvent } from '../../sources/intel';
import { countryCentroid } from '../../viz/world';
import { freshness, type Live } from '../../core/data';
import { useLocation } from '../../core/location';
import { useStore } from '../../core/store';
import { useSource } from '../../core/data';
import { openDossier, useDossier, recents, entityKey } from '../../core/dossier';
import { REGIONS, distanceKm } from '../../core/geo';
import { dist, qs, rel, utcStamp } from '../../core/format';
import { go } from '../../core/router';
import { aurora, stormTracks } from '../../sources/planet';
import { entityFromIntel, placeEntity, parseGlobeRoute, KIND_LABEL } from '../../dossier/entity';
import { Panel, Seg, Icon, Empty, Stat, Src, useNow, useSize } from '../../ui';
import { WorldMap, type Marker } from './WorldMap';
import { Globe } from './Globe';
import { Timeline, REPLAY_TRAIL } from './Timeline';
import { applyFilters, catDef, catOn, catVar, CAT_SHAPE, DEFAULT_FILTERS, filters, RECENCY, SIG_LABEL, sigClass, type IntelFilters, type Shape } from './filters';

const ROW_CAP = 150;

function Glyph({ shape, color }: { shape: Shape; color: string }) {
  const d: Record<Shape, string> = {
    circle: 'M5 1.2a3.800 3.800 0 1 0 0 7.600a3.800 3.800 0 1 0 0-7.600Z',
    ring: 'M5 1.2a3.800 3.800 0 1 0 0 7.600a3.800 3.800 0 1 0 0-7.600Z',
    diamond: 'M5 .8 9.200 5 5 9.200 .8 5Z',
    square: 'M1.500 1.500h7v7h-7Z',
    tri: 'M5 1 9.200 8.500H.8Z',
    cross: 'M1.500 1.500l7 7M8.500 1.500l-7 7',
  };
  const solid = shape !== 'ring' && shape !== 'cross';
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ flex: 'none' }}>
      <path d={d[shape]} fill={solid ? color : 'none'} fillOpacity={0.35} stroke={color} strokeWidth={shape === 'cross' ? 1.800 : 1.200} strokeLinecap="round" />
    </svg>
  );
}

function Pips({ sig }: { sig: number }) {
  return (
    <span className={`pips ${sigClass(sig)}`} role="img" aria-label={`Significance ${sig} of 4, ${SIG_LABEL[sig]}`}>
      {[1, 2, 3, 4].map((n) => <i key={n} className={n <= sig ? 'on' : ''} />)}
    </span>
  );
}

const patch = (p: Partial<IntelFilters>) => filters.set((f) => ({ ...f, ...p }));

function FilterBar({ f, counts, text, setText, unlocated }: { f: IntelFilters; counts: Record<IntelCat, number>; text: string; setText: (s: string) => void; unlocated: number }) {
  const allOn = CATS.every((c) => catOn(f, c.id));
  const dirty = !allOn || f.region !== 'all' || f.recency !== DEFAULT_FILTERS.recency || f.minSig !== 1 || !!text;
  return (
    <Panel
      title="Layers & filters"
      code="INT-02"
      actions={dirty ? <button className="btn sm" onClick={() => (filters.set({ ...DEFAULT_FILTERS, sort: f.sort }), setText(''))}>Reset</button> : undefined}
    >
      <div className="col" style={{ gap: 10 }}>
        <div className="chips" role="group" aria-label="Category layers">
          {CATS.map((c) => {
            const on = catOn(f, c.id);
            return (
              <button key={c.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => patch({ cats: { ...f.cats, [c.id]: !on } })} title={SIGNIFICANCE_RULES[c.id]} style={on ? { color: 'var(--tx0)', borderColor: 'var(--line3)', background: 'var(--bg3)' } : undefined}>
                <Glyph shape={CAT_SHAPE[c.id]} color={on ? catVar(c.id) : 'var(--tx3)'} />
                {c.label}
                <span className="num faint">{counts[c.id]}</span>
              </button>
            );
          })}
          <button className="chip" onClick={() => patch({ cats: allOn ? Object.fromEntries(CATS.map((c) => [c.id, false])) : {} })}>{allOn ? 'None' : 'All'}</button>
        </div>
        <div className="intel-filters">
          <label className="field">
            <span>Region</span>
            <select className="sel" value={f.region} onChange={(e) => patch({ region: e.target.value })}>
              <option value="all">Worldwide</option>
              <option value="near">Near me</option>
              {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          {f.region === 'near' && (
            <label className="field">
              <span>Radius</span>
              <select className="sel" value={f.radiusKm} onChange={(e) => patch({ radiusKm: +e.target.value })}>
                {[100, 250, 500, 1000, 2500, 5000].map((r) => <option key={r} value={r}>{qs(dist(r, 0))}</option>)}
              </select>
            </label>
          )}
          <div className="field">
            <span>Recency</span>
            <Seg value={f.recency} options={RECENCY} onChange={(v) => patch({ recency: v })} label="Recency" />
          </div>
          <div className="field">
            <span>Min. significance</span>
            <Seg value={String(f.minSig) as '1' | '2' | '3' | '4'} options={[{ v: '1', l: '1+' }, { v: '2', l: '2+' }, { v: '3', l: '3+' }, { v: '4', l: '4' }]} onChange={(v) => patch({ minSig: +v as 1 | 2 | 3 | 4 })} label="Minimum significance" />
          </div>
          <label className="field intel-search">
            <span>Search</span>
            <input className="inp" type="search" value={text} placeholder="Title, source, text" onChange={(e) => setText(e.target.value)} />
          </label>
        </div>
        {unlocated > 0 && <div className="src">{unlocated} ITEMS WITHOUT A POSITION ARE HIDDEN BY THE REGION FILTER (HEADLINES AND ADVISORIES CARRY NO COORDINATES).</div>}
      </div>
    </Panel>
  );
}

function Row({ e, sel, onPick, now }: { e: IntelEvent; sel: boolean; onPick: () => void; now: number }) {
  const located = e.lat !== undefined && e.lon !== undefined;
  return (
    <button className={`li intel-row ${sel ? 'cur' : ''}`} onClick={onPick} aria-current={sel ? 'true' : undefined}>
      <span className="intel-bar" style={{ background: catVar(e.cat) }} />
      <div className="grow">
        <div className="t intel-title">{e.title}</div>
        <div className="m row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span style={{ color: catVar(e.cat) }}>{catDef(e.cat).label.toUpperCase()}</span>
          <span>{rel(e.time, now)}</span>
          <span className="from-m">{utcStamp(e.time)}</span>
          <span className="trunc" style={{ maxWidth: 150 }}>{e.source}</span>
          {!located && <span className="faint" title="No coordinates published — list only">NO FIX</span>}
        </div>
      </div>
      <Pips sig={e.sig} />
    </button>
  );
}

function Feeds({ feeds }: { feeds: Live<any>[] }) {
  useNow(30_000);
  return (
    <Panel title="Feeds" code="INT-05" onRefresh={() => feeds.forEach((f) => f.refresh())}>
      <div className="col" style={{ gap: 8 }}>
        <div className="intel-feeds">
          {feeds.map((f) => {
            const fr = freshness(f.src, f);
            const n = Array.isArray(f.data) ? f.data.length : f.data?.recent?.length ?? f.data?.alerts?.length ?? null;
            return (
              <div key={f.src.id} className="intel-feed">
                <div className="grow">
                  <div className="row" style={{ gap: 6 }}>
                    <span className={`fresh ${fr.cls}`}><i /></span>
                    <span className="trunc" style={{ fontSize: 'var(--fs-sm)' }}>{f.src.label}</span>
                    {n !== null && <span className="num faint" style={{ fontSize: 'var(--fs-xs)' }}>{n}</span>}
                  </div>
                  <div className="src trunc">
                    <a href={f.src.home} target="_blank" rel="noreferrer noopener">{f.src.provider}</a>
                  </div>
                  {f.status === 'error' && <div className="src crit" style={{ whiteSpace: 'normal' }}>{f.error}</div>}
                </div>
                <span className={`fresh ${fr.cls}`} style={{ flex: 'none' }}>{fr.label}</span>
                <button className="ibtn" onClick={f.refresh} disabled={f.loading} aria-label={`Retry ${f.src.label}`} title={f.src.note ?? 'Refresh'}>
                  <Icon name="refresh" />
                </button>
              </div>
            );
          })}
        </div>
        <div className="note">
          <b className="lbl">Coverage limits</b>
          <div style={{ marginTop: 3 }}>
            Maritime shows NWS marine and coastal products only. Live vessel positions (AIS) and Cloudflare Radar traffic data need keyed or server-side access and are not included. Aircraft tracking lives in the Orbital module. Headlines and vulnerability entries carry no coordinates, so they appear in the list but not on the map.
          </div>
        </div>
      </div>
    </Panel>
  );
}

const ll = (lat: number, lon: number) => `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;

function Recents() {
  const list = useStore(recents);
  const now = useNow(60_000);
  return (
    <Panel title="Recently opened" code="INT-04" flush>
      {list.length ? (
        <div className="list">
          {list.slice(0, 7).map((r) => (
            <button key={entityKey(r)} className="li" onClick={() => openDossier(r)}>
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="t trunc" style={{ display: 'block', fontSize: 'var(--fs-sm)' }}>{r.title}</span>
                <span className="m">{KIND_LABEL[r.kind]} · opened {rel(r.openedAt, now)}</span>
              </span>
              <Icon name="chevR" size={12} className="faint" />
            </button>
          ))}
        </div>
      ) : (
        <Empty title="Nothing opened yet">Tap a marker or a row. Its dossier opens with location, nearby events and history.</Empty>
      )}
    </Panel>
  );
}

const Nuclear = lazy(() => import('./Nuclear'));

export default function Intel({ sub }: { sub: string }) {
  return sub === 'nuclear' ? <Suspense fallback={null}><Nuclear /></Suspense> : <IntelMain sub={sub} />;
}

function IntelMain({ sub }: { sub: string }) {
  const [rootRef, size] = useSize<HTMLDivElement>();
  const { events, feeds } = useIntel(true, countryCentroid);
  const { loc } = useLocation();
  const f = useStore(filters);
  const now = useNow(60_000);
  const open = useDossier();
  const [text, setText] = useState('');
  const [focus, setFocus] = useState<{ lat: number; lon: number; n: number } | null>(null);
  const [place, setPlace] = useState<{ lat: number; lon: number } | null>(null);
  const [asOf, setAsOf] = useState<number | null>(null);
  const [noGl, setNoGl] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const wide = size.w >= 620;
  const globe = f.view === 'globe' && !noGl;
  const au = useSource(aurora, globe && f.aurora);
  const tr = useSource(stormTracks, f.tracks);

  // `events` is rebuilt on every render; key the derived data on what actually changes.
  const dataKey = feeds.map((x) => `${x.updatedAt ?? 0}:${x.status === 'ok' ? 1 : 0}`).join('|');
  const meKey = `${loc.lat.toFixed(2)},${loc.lon.toFixed(2)}`;
  const res = useMemo(() => applyFilters(events, f, loc, text, now), [dataKey, f, meKey, text, now]);
  // Replay narrows the picture to the 24 hours behind the cursor.
  const shown = useMemo(() => (asOf === null ? res.shown : res.shown.filter((e) => e.time <= asOf && e.time > asOf - REPLAY_TRAIL)), [res, asOf]);
  const located = useMemo(() => res.shown.filter((e) => e.lat !== undefined && e.lon !== undefined), [res]);
  const markers = useMemo<Marker[]>(
    () =>
      shown
        .filter((e) => e.lat !== undefined && e.lon !== undefined)
        .map((e) => ({
          id: e.id, lat: e.lat!, lon: e.lon!, cat: e.cat, sig: e.sig, title: e.title, time: e.time,
          mag: typeof e.meta?.magnitude === 'number' ? e.meta.magnitude : undefined,
          alpha: asOf === null ? 1 : 1 - 0.7 * Math.min(1, (asOf - e.time) / REPLAY_TRAIL),
        })),
    [shown, asOf],
  );
  const selId = open?.id ?? null;
  const me = useMemo(() => ({ lat: loc.lat, lon: loc.lon, gps: loc.source === 'gps' }), [meKey, loc.source]);
  useEffect(() => setShowAll(false), [f, text]);

  // Deep link: #/intel/@lat,lon flies the globe there and drops a pin.
  useEffect(() => {
    const at = parseGlobeRoute(sub);
    if (!at) return;
    setPlace(at);
    setFocus((p) => ({ ...at, n: (p?.n ?? 0) + 1 }));
    go('intel', true);
    document.getElementById('intel-map')?.scrollIntoView({ block: 'start' });
  }, [sub]);

  const pick = (id: string) => {
    const e = events.find((x) => x.id === id);
    if (e) openDossier(entityFromIntel(e));
  };

  const loading = feeds.some((x) => x.data === undefined && (x.status === 'loading' || x.status === 'idle'));
  const healthy = feeds.filter((x) => x.data !== undefined && x.status !== 'error').length;
  const significant = shown.filter((e) => e.sig >= 3).length;
  const nearest = useMemo(() => {
    let best: { e: IntelEvent; d: number } | null = null;
    for (const e of shown) {
      if (e.lat === undefined || e.lon === undefined || e.time > now) continue;
      const d = distanceKm(loc.lat, loc.lon, e.lat, e.lon);
      if (!best || d < best.d) best = { e, d };
    }
    return best;
  }, [shown, meKey]);
  const rows = showAll ? shown : shown.slice(0, ROW_CAP);
  const geoFeeds = feeds.slice(0, 3);
  const tracks = f.tracks ? tr.data ?? [] : [];
  const openTracks = tracks.filter((t) => t.open).length;

  const picture = (
    <Panel title="Picture" code="INT-03">
      <div className="stats">
        <Stat size="sm" label="In view" value={shown.length} sub={`${markers.length} plotted`} />
        <Stat size="sm" label="Sig 3+" value={significant} tone={significant ? 'warn' : ''} sub="by fixed rules" />
        <Stat size="sm" label="Feeds" value={`${healthy}/${feeds.length}`} tone={healthy === feeds.length ? 'ok' : 'warn'} sub={loading ? 'acquiring' : 'responding'} />
        <Stat size="sm" label="Nearest" value={nearest ? dist(nearest.d).v : '—'} unit={nearest ? dist(nearest.d).u : undefined} sub={nearest ? catDef(nearest.e.cat).label : 'no located events'} />
      </div>
      {nearest && (
        <button className="li intel-near" onClick={() => pick(nearest.e.id)}>
          <Icon name="target" size={13} className="ac" />
          <span className="trunc grow" style={{ fontSize: 'var(--fs-sm)' }}>{nearest.e.title}</span>
          <Icon name="chevR" size={12} className="faint" />
        </button>
      )}
    </Panel>
  );

  const placeChip = place && (
    <div className="intel-place">
      <button className="grow" onClick={() => openDossier(placeEntity(place.lat, place.lon))}>
        <Icon name="target" size={13} className="ac" />
        <span className="num">{ll(place.lat, place.lon)}</span>
        <b>Inspect place</b>
      </button>
      <button onClick={() => setPlace(null)} aria-label="Clear picked place"><Icon name="close" size={13} /></button>
    </div>
  );

  return (
    <div className={`intel ${wide ? 'wide' : ''}`} ref={rootRef}>
      <div className="intel-main">
        <div id="intel-map">
          <Panel
            title={wide ? 'Planetary monitor' : 'Earth'}
            code="INT-01"
            of={geoFeeds}
            flush
            expandable
            onRefresh={() => feeds.forEach((x) => x.refresh())}
            actions={<Seg value={globe ? 'globe' : 'map'} options={[{ v: 'globe', l: 'Globe' }, { v: 'map', l: 'Chart' }]} onChange={(v) => (setNoGl(false), patch({ view: v }))} label="Display" />}
          >
            {globe ? (
              <Globe
                markers={markers}
                selected={selId}
                onSelect={pick}
                me={me}
                focus={focus}
                time={asOf ?? now}
                aurora={f.aurora ? au.data ?? null : null}
                zones={f.zones}
                tracks={tracks}
                place={place}
                onPlace={(lat, lon) => setPlace({ lat, lon })}
                onUnavailable={() => setNoGl(true)}
              >
                {placeChip}
              </Globe>
            ) : (
              <WorldMap markers={markers} selected={selId} onSelect={pick} me={me} focus={focus} />
            )}
            {noGl && f.view === 'globe' && <div className="src" style={{ padding: '4px 10px' }}>WEBGL IS NOT AVAILABLE IN THIS BROWSER — SHOWING THE FLAT CHART INSTEAD.</div>}
            <Timeline events={located} now={now} asOf={asOf} onChange={setAsOf} />
            <div className="intel-layers">
              {globe && (
                <>
                  <button className={`chip ${f.aurora ? 'on' : ''}`} aria-pressed={f.aurora} onClick={() => patch({ aurora: !f.aurora })} title={aurora.note}>
                    Aurora
                    {f.aurora && <span className="num faint">{au.data ? `max ${au.data.max}%` : au.status === 'error' ? 'unavailable' : 'loading'}</span>}
                  </button>
                  <button className={`chip ${f.zones ? 'on' : ''}`} aria-pressed={f.zones} onClick={() => patch({ zones: !f.zones })} title="Nominal 15° solar time zones. Political zone boundaries differ.">Time zones</button>
                </>
              )}
              <button className={`chip ${f.tracks ? 'on' : ''}`} aria-pressed={f.tracks} onClick={() => patch({ tracks: !f.tracks })} title={stormTracks.note}>
                Storm tracks
                {f.tracks && <span className="num faint">{tr.data ? `${openTracks} active · ${tracks.length - openTracks} ended` : tr.status === 'error' ? 'unavailable' : '…'}</span>}
              </button>
              <button className="chip" onClick={() => go('intel/nuclear')} title="Nuclear power plants near you, emergency zones and wind">Nuclear near me ›</button>
            </div>
            <div className="intel-legend">
              <span><i className="lg-me" /> {loc.source === 'gps' ? 'GPS position' : `Saved: ${loc.name}`}</span>
              <span><i className="lg-sun" /> Subsolar point</span>
              {globe ? <span className="faint">Quake size = magnitude · drag, pinch, double-tap to fly</span> : <span><i className="lg-night" /> Night</span>}
              {globe && f.zones && <span className="faint">Bands = nominal 15° zones, not political boundaries</span>}
              {globe && f.aurora && au.data && <span className="faint">Aurora = OVATION forecast for {utcStamp(au.data.forecast)}{au.data.edgeN !== null ? ` · 10% line near ${au.data.edgeN}°N` : ''}</span>}
            </div>
          </Panel>
        </div>
        <FilterBar f={f} counts={res.counts} text={text} setText={setText} unlocated={res.unlocated} />
        {!wide && picture}
        <Panel
          title={asOf === null ? 'Event stream' : 'Event stream · replay'}
          code="INT-06"
          flush
          actions={<Seg value={f.sort} options={[{ v: 'recent', l: 'Recent' }, { v: 'sig', l: 'Signif.' }]} onChange={(v) => patch({ sort: v })} label="Sort order" />}
        >
          {rows.length ? (
            <div className="list" role="list">
              {rows.map((e) => <Row key={e.id} e={e} sel={e.id === selId} onPick={() => pick(e.id)} now={now} />)}
            </div>
          ) : loading ? (
            <div className="col" style={{ padding: 12 }} aria-busy="true">
              {[80, 64, 72, 50].map((w) => <div key={w} className="skel" style={{ width: `${w}%` }} />)}
            </div>
          ) : healthy === 0 ? (
            <div className="state err"><b>No feed is responding</b><span>{navigator.onLine ? 'Every source failed — see Feeds for the individual errors.' : 'Device is offline and nothing is cached yet.'}</span></div>
          ) : asOf !== null ? (
            <Empty title="Nothing in this 24-hour window">Move the replay cursor, or press Live.</Empty>
          ) : (
            <Empty title="Nothing matches">Widen the recency window, lower the significance floor or enable more layers.</Empty>
          )}
          {shown.length > rows.length && (
            <div className="intel-more">
              <span className="src">SHOWING {rows.length} OF {shown.length}</span>
              <button className="btn sm" onClick={() => setShowAll(true)}>Show all</button>
            </div>
          )}
          <div style={{ padding: '6px 10px', borderTop: '1px solid var(--line)' }}><Src of={feeds} /></div>
        </Panel>
        {!wide && <Recents />}
        {!wide && <Feeds feeds={[...feeds, tr, ...(f.aurora ? [au] : [])]} />}
      </div>
      {wide && (
        <aside className="intel-side">
          {picture}
          <Recents />
          <Feeds feeds={[...feeds, tr, ...(f.aurora ? [au] : [])]} />
        </aside>
      )}
    </div>
  );
}
