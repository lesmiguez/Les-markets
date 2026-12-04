import { useEffect, useMemo, useState } from 'react';
import './intel.css';
import { CATS, SIGNIFICANCE_RULES, useIntel, type IntelCat, type IntelEvent } from '../../sources/intel';
import { countryCentroid } from '../../viz/world';
import { freshness, type Live } from '../../core/data';
import { useLocation, type Loc } from '../../core/location';
import { useStore, uid } from '../../core/store';
import { graph } from '../../core/userdata';
import { REGIONS, bearingDeg, compassPoint, distanceKm, toDD, toMGRS } from '../../core/geo';
import { dist, qs, rel, stamp, utcStamp } from '../../core/format';
import { go } from '../../core/router';
import { Panel, Seg, Sheet, Icon, Empty, Stat, Src, toast, useNow, useSize } from '../../ui';
import { WorldMap, type Marker } from './WorldMap';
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

function isSaved(e: IntelEvent, nodes: { label: string; url?: string; type: string }[]) {
  const label = e.title.slice(0, 90);
  return nodes.some((n) => n.type === 'event' && n.label === label && (n.url ?? '') === (e.url ?? ''));
}

function saveToGraph(e: IntelEvent) {
  const g = graph.get();
  if (isSaved(e, g.nodes)) return toast('Already in the graph');
  const t = Date.now();
  const lines = [
    e.detail?.slice(0, 1200) ?? '',
    '',
    `Source: ${e.source}`,
    `Event time: ${utcStamp(e.time)}`,
    e.lat !== undefined && e.lon !== undefined ? `Position: ${toDD(e.lat, e.lon, 3)}` : '',
    `Significance: ${e.sig}/4 (${SIG_LABEL[e.sig]})`,
  ].filter((l, i) => l || i === 1);
  graph.set((prev) => ({
    ...prev,
    nodes: [
      ...prev.nodes,
      { id: uid(), type: 'event', label: e.title.slice(0, 90), body: lines.join('\n').trim(), tags: ['intel', e.cat], x: (Math.random() - 0.5) * 240, y: (Math.random() - 0.5) * 240, url: e.url, created: t, updated: t },
    ],
  }));
  toast('Saved to intelligence network');
}

function Detail({ e, loc, onCentre, now }: { e: IntelEvent; loc: Loc; onCentre?: () => void; now: number }) {
  const g = useStore(graph);
  const located = e.lat !== undefined && e.lon !== undefined;
  const saved = isSaved(e, g.nodes);
  let mgrs = '';
  if (located) {
    try {
      mgrs = toMGRS(e.lat!, e.lon!, 3);
    } catch {
      /* outside UTM latitudes */
    }
  }
  const d = located ? distanceKm(loc.lat, loc.lon, e.lat!, e.lon!) : null;
  const b = located ? bearingDeg(loc.lat, loc.lon, e.lat!, e.lon!) : null;
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row wrap" style={{ gap: 6 }}>
        <span className="tag" style={{ color: catVar(e.cat), borderColor: 'var(--line3)' }}>{catDef(e.cat).label}</span>
        <span className={`tag ${sigClass(e.sig) === 'faint' ? '' : sigClass(e.sig)}`}>SIG {e.sig} · {SIG_LABEL[e.sig]}</span>
        <span className="sp grow" />
        <Pips sig={e.sig} />
      </div>
      <h4 className="intel-h">{e.title}</h4>
      {e.detail && <div className="intel-detail">{e.detail}</div>}
      <dl className="kv">
        <dt>{e.time > now ? 'Scheduled' : 'Event time'}</dt>
        <dd>{utcStamp(e.time)}</dd>
        <dt>Local</dt>
        <dd>{stamp(e.time)} · {rel(e.time, now)}</dd>
        <dt>Source</dt>
        <dd>{e.source}</dd>
        {located ? (
          <>
            <dt>Position</dt>
            <dd>{toDD(e.lat!, e.lon!, 3)}{mgrs && <><br /><span className="faint">{mgrs}</span></>}</dd>
            <dt>From {loc.source === 'gps' ? 'you' : loc.name}</dt>
            <dd>{qs(dist(d))} · {b!.toFixed(0)}° {compassPoint(b!)}</dd>
          </>
        ) : (
          <>
            <dt>Position</dt>
            <dd className="faint">Not published by source — list only</dd>
          </>
        )}
        {e.region && (<><dt>Region</dt><dd>{e.region}</dd></>)}
        {Object.entries(e.meta ?? {}).map(([k, v]) => (
          <span key={k} style={{ display: 'contents' }}>
            <dt>{k.replace(/_/g, ' ')}</dt>
            <dd>{typeof v === 'number' ? v.toLocaleString() : v}</dd>
          </span>
        ))}
      </dl>
      <div className="note">
        <span className="lbl">Significance rule · {catDef(e.cat).label}</span>
        <div className="mono" style={{ fontSize: 'var(--fs-sm)', marginTop: 3 }}>{SIGNIFICANCE_RULES[e.cat]}</div>
      </div>
      <div className="row wrap">
        {e.url && (
          <a className="btn pri" href={e.url} target="_blank" rel="noreferrer noopener">
            <Icon name="ext" size={13} /> Open source
          </a>
        )}
        {located && onCentre && (
          <button className="btn" onClick={onCentre}>
            <Icon name="target" size={13} /> Centre on map
          </button>
        )}
        <button className={`btn ${saved ? 'on' : ''}`} onClick={() => (saved ? go('graph') : saveToGraph(e))}>
          <Icon name={saved ? 'check' : 'graph'} size={13} /> {saved ? 'In graph' : 'Save to graph'}
        </button>
      </div>
    </div>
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

export default function Intel(_: { sub: string }) {
  const [rootRef, size] = useSize<HTMLDivElement>();
  const { events, feeds } = useIntel(true, countryCentroid);
  const { loc } = useLocation();
  const f = useStore(filters);
  const now = useNow(60_000);
  const [text, setText] = useState('');
  const [selId, setSelId] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [focus, setFocus] = useState<{ lat: number; lon: number; n: number } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const wide = size.w >= 620;

  // `events` is rebuilt on every render; key the derived data on what actually changes.
  const dataKey = feeds.map((x) => `${x.updatedAt ?? 0}:${x.status === 'ok' ? 1 : 0}`).join('|');
  const meKey = `${loc.lat.toFixed(2)},${loc.lon.toFixed(2)}`;
  const res = useMemo(() => applyFilters(events, f, loc, text, now), [dataKey, f, meKey, text, now]);
  const markers = useMemo<Marker[]>(
    () => res.shown.filter((e) => e.lat !== undefined && e.lon !== undefined).map((e) => ({ id: e.id, lat: e.lat!, lon: e.lon!, cat: e.cat, sig: e.sig, title: e.title, time: e.time })),
    [res],
  );
  const sel = useMemo(() => (selId ? events.find((e) => e.id === selId) ?? null : null), [selId, dataKey]);
  const me = useMemo(() => ({ lat: loc.lat, lon: loc.lon, gps: loc.source === 'gps' }), [meKey, loc.source]);
  useEffect(() => setShowAll(false), [f, text]);

  const pick = (id: string) => {
    setSelId(id);
    if (!wide) setSheet(true);
  };
  const centre = (e: IntelEvent) => {
    if (e.lat === undefined || e.lon === undefined) return;
    setFocus((p) => ({ lat: e.lat!, lon: e.lon!, n: (p?.n ?? 0) + 1 }));
    setSheet(false);
    document.getElementById('intel-map')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const loading = feeds.some((x) => x.data === undefined && (x.status === 'loading' || x.status === 'idle'));
  const healthy = feeds.filter((x) => x.data !== undefined && x.status !== 'error').length;
  const significant = res.shown.filter((e) => e.sig >= 3).length;
  const nearest = useMemo(() => {
    let best: { e: IntelEvent; d: number } | null = null;
    for (const e of res.shown) {
      if (e.lat === undefined || e.lon === undefined || e.time > now) continue;
      const d = distanceKm(loc.lat, loc.lon, e.lat, e.lon);
      if (!best || d < best.d) best = { e, d };
    }
    return best;
  }, [res, meKey]);
  const rows = showAll ? res.shown : res.shown.slice(0, ROW_CAP);
  const geoFeeds = feeds.slice(0, 3);

  const picture = (
    <Panel title="Picture" code="INT-03">
      <div className="stats">
        <Stat size="sm" label="In view" value={res.shown.length} sub={`${markers.length} plotted`} />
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

  const inspector = (
    <Panel title="Inspector" code="INT-04" actions={sel ? <button className="ibtn" onClick={() => setSelId(null)} aria-label="Clear selection"><Icon name="close" /></button> : undefined}>
      {sel ? <Detail e={sel} loc={loc} now={now} onCentre={() => centre(sel)} /> : <Empty title="No event selected">Tap a marker or a row to inspect it.</Empty>}
    </Panel>
  );

  return (
    <div className={`intel ${wide ? 'wide' : ''}`} ref={rootRef}>
      <div className="intel-main">
        <div id="intel-map">
          <Panel title="World monitor" code="INT-01" of={geoFeeds} flush expandable onRefresh={() => feeds.forEach((x) => x.refresh())}>
            <WorldMap markers={markers} selected={selId} onSelect={pick} me={me} focus={focus} />
            <div className="intel-legend">
              <span><i className="lg-me" /> {loc.source === 'gps' ? 'GPS position' : `Saved: ${loc.name}`}</span>
              <span><i className="lg-night" /> Night</span>
              <span><i className="lg-sun" /> Subsolar point</span>
              <span className="faint">Marker size = significance</span>
            </div>
          </Panel>
        </div>
        <FilterBar f={f} counts={res.counts} text={text} setText={setText} unlocated={res.unlocated} />
        {!wide && picture}
        <Panel
          title="Event stream"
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
          ) : (
            <Empty title="Nothing matches">Widen the recency window, lower the significance floor or enable more layers.</Empty>
          )}
          {res.shown.length > rows.length && (
            <div className="intel-more">
              <span className="src">SHOWING {rows.length} OF {res.shown.length}</span>
              <button className="btn sm" onClick={() => setShowAll(true)}>Show all</button>
            </div>
          )}
          <div style={{ padding: '6px 10px', borderTop: '1px solid var(--line)' }}><Src of={feeds} /></div>
        </Panel>
        {!wide && <Feeds feeds={feeds} />}
      </div>
      {wide && (
        <aside className="intel-side">
          {picture}
          {inspector}
          <Feeds feeds={feeds} />
        </aside>
      )}
      {!wide && sheet && sel && (
        <Sheet title={catDef(sel.cat).label} onClose={() => setSheet(false)}>
          <Detail e={sel} loc={loc} now={now} onCentre={() => centre(sel)} />
        </Sheet>
      )}
    </div>
  );
}
