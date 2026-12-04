import { useMemo, useState } from 'react';
import type { Live } from '../../core/data';
import { useLocation } from '../../core/location';
import { positionAt, lookAt, sunlit, type Pass, type Sat } from '../../core/orbit';
import { compassPoint, toDD } from '../../core/geo';
import * as F from '../../core/format';
import { countryAt } from '../../viz/world';
import { satStarlink, ISS_ID, type Launch, type Omm } from '../../sources/space';
import { makeSat } from '../../core/orbit';
import { Panel, Gate, Src, Stat, Icon, Empty, Sheet, LineChart, useNow, useBp } from '../../ui';
import { Globe, type GlobePad } from './Globe';
import { shortName, useOnDemand } from './shared';

interface Props {
  live: Live<Omm[]>;
  sats: Sat[];
  selected: number | null;
  onSelect: (id: number | null) => void;
  tracked: number[];
  onTrack: (ids: number[]) => void;
  passes: Pass[];
  launches: Launch[] | undefined;
}

function SatReadout({ sat, live, nextPass, tracked, onTrack }: { sat: Sat; live: Live<Omm[]>; nextPass?: Pass; tracked: boolean; onTrack: () => void }) {
  const now = useNow(1000);
  const { loc } = useLocation();
  const p = positionAt(sat, now);
  // Country lookup is a point-in-polygon scan; 5 s granularity is plenty.
  const over = useOver(p?.lat ?? 0, p?.lon ?? 0, Math.floor(now / 5000) + sat.id);
  if (!p) return <Empty title="Propagation failed">The element set for this object could not be propagated (possibly decayed).</Empty>;
  const look = lookAt(sat, now, { lat: loc.lat, lon: loc.lon, altM: loc.altitude ?? 0 });
  const lit = sunlit(p.eci, now);
  const ageH = (now - sat.epoch) / 3600_000;
  const alt = F.dist(p.altKm, 0), spd = F.speed(p.speed * 3600, 0);
  return (
    <div className="col">
      <div className="sat-pos">
        <div>
          <div className="lbl">Latitude</div>
          <div className="num big">{Math.abs(p.lat).toFixed(3)}°{p.lat >= 0 ? 'N' : 'S'}</div>
        </div>
        <div>
          <div className="lbl">Longitude</div>
          <div className="num big">{Math.abs(p.lon).toFixed(3)}°{p.lon >= 0 ? 'E' : 'W'}</div>
        </div>
      </div>
      <div className="row wrap" style={{ gap: 5 }}>
        <span className="tag ac">{over}</span>
        <span className={`tag ${lit ? 'warn' : ''}`}>{lit ? 'In sunlight' : 'In eclipse'}</span>
        {look && <span className={`tag ${look.el > 0 ? 'ok' : ''}`}>{look.el > 0 ? 'Above your horizon' : 'Below horizon'}</span>}
      </div>
      <div className="stats">
        <Stat size="sm" label="Altitude" value={alt.v} unit={alt.u} />
        <Stat size="sm" label="Speed" value={spd.v} unit={spd.u} />
        <Stat size="sm" label="Period" value={sat.periodMin.toFixed(1)} unit="min" />
        <Stat size="sm" label="Inclination" value={sat.inclination.toFixed(2)} unit="°" />
      </div>
      <hr className="hr" style={{ margin: '2px 0' }} />
      <dl className="kv">
        <dt>From {loc.source === 'gps' ? 'your position' : loc.name}</dt>
        <dd>{look ? `az ${look.az.toFixed(1)}° ${compassPoint(look.az)} · el ${look.el.toFixed(1)}°` : '—'}</dd>
        <dt>Slant range</dt>
        <dd>{look ? F.qs(F.dist(look.rangeKm, 0)) : '—'}</dd>
        <dt>Next pass ≥10°</dt>
        <dd>{nextPass ? `${F.stamp(nextPass.start)} · ${F.rel(nextPass.start, now)} · max ${nextPass.maxEl.toFixed(0)}°` : tracked ? 'none in 48 h' : 'not tracked'}</dd>
        <dt>NORAD ID</dt>
        <dd>{sat.id}</dd>
        <dt>Element set age</dt>
        <dd className={ageH > 72 ? 'warn' : ''}>{ageH < 1 ? `${Math.round(ageH * 60)} min` : ageH < 48 ? `${ageH.toFixed(1)} h` : `${(ageH / 24).toFixed(1)} d`}</dd>
      </dl>
      <div className="row between wrap">
        <button className={`btn sm ${tracked ? 'on' : ''}`} onClick={onTrack} aria-pressed={tracked}>
          <Icon name={tracked ? 'check' : 'plus'} size={12} /> {tracked ? 'Tracked for passes' : 'Track passes'}
        </button>
        <span className="src">SGP4 on-device · 1 Hz</span>
      </div>
      <Src of={live} />
    </div>
  );
}

function useOver(lat: number, lon: number, bucket: number): string {
  return useMemo(() => {
    const c = countryAt(lat, lon);
    return c ? `Over ${c}` : 'Over open ocean / ice';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bucket]);
}

function Catalog({ sats, selected, onSelect, tracked }: { sats: Sat[]; selected: number | null; onSelect: (id: number) => void; tracked: number[] }) {
  const [q, setQ] = useState('');
  const [upOnly, setUpOnly] = useState(false);
  const now = useNow(5000);
  const { loc } = useLocation();
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return sats
      .filter((s) => !t || s.name.toLowerCase().includes(t) || String(s.id).includes(t))
      .map((s) => ({ s, look: lookAt(s, now, { lat: loc.lat, lon: loc.lon }), p: positionAt(s, now) }))
      .filter((r) => !upOnly || (r.look?.el ?? -90) > 0)
      .sort((a, b) => (b.look?.el ?? -90) - (a.look?.el ?? -90));
  }, [sats, q, upOnly, now, loc.lat, loc.lon]);
  const up = useMemo(() => sats.filter((s) => (lookAt(s, now, { lat: loc.lat, lon: loc.lon })?.el ?? -90) > 0).length, [sats, now, loc.lat, loc.lon]);
  return (
    <div className="col" style={{ gap: 0 }}>
      <div className="row" style={{ padding: 8, borderBottom: '1px solid var(--line)' }}>
        <input className="inp" placeholder={`Search ${sats.length} objects by name or NORAD ID`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search satellites" />
        <button className={`btn ${upOnly ? 'on' : ''}`} onClick={() => setUpOnly((v) => !v)} aria-pressed={upOnly} title="Only objects above your horizon now">
          {up} up
        </button>
      </div>
      <div className="scroll-y cat-list">
        {rows.length === 0 && <Empty title="No objects match" />}
        {rows.slice(0, 120).map(({ s, look, p }) => (
          <button key={s.id} className={`li ${s.id === selected ? 'sel' : ''}`} onClick={() => onSelect(s.id)}>
            <i className={`dot ${(look?.el ?? -90) > 0 ? 'ok' : 'faint'}`} />
            <div className="grow">
              <div className="t trunc">
                {s.name} {tracked.includes(s.id) && <span className="tag ac" style={{ marginLeft: 4 }}>trk</span>}
              </div>
              <div className="m">
                #{s.id} · {p ? `${F.num(p.altKm, 0)} km` : '—'} · i {s.inclination.toFixed(1)}°
              </div>
            </div>
            <div className="right num" style={{ fontSize: 'var(--fs-sm)' }}>
              <div className={(look?.el ?? -90) > 0 ? 'ok' : 'faint'}>{look ? `${look.el.toFixed(0)}° el` : '—'}</div>
              <div className="faint">{look ? `${compassPoint(look.az)} ${look.az.toFixed(0)}°` : ''}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function Starlink({ on, setOn, plot, setPlot }: { on: boolean; setOn: (v: boolean) => void; plot: boolean; setPlot: (v: boolean) => void }) {
  const live = useOnDemand(satStarlink, on);
  const stats = useMemo(() => {
    if (!live.data) return null;
    const bins = new Map<number, number>();
    const shells = new Map<string, number>();
    let newest = 0;
    for (const o of live.data) {
      const n = (o.MEAN_MOTION * 2 * Math.PI) / 86400;
      const alt = Math.cbrt(398600.4418 / (n * n)) - 6378.137;
      const b = Math.round(alt / 10) * 10;
      if (b >= 200 && b <= 700) bins.set(b, (bins.get(b) ?? 0) + 1);
      const inc = o.INCLINATION;
      const shell = inc < 40 ? '33°' : inc < 48 ? '43°' : inc < 60 ? '53°' : inc < 80 ? '70°' : '97.6° polar';
      shells.set(shell, (shells.get(shell) ?? 0) + 1);
      newest = Math.max(newest, Date.parse(o.EPOCH + 'Z'));
    }
    const hist = [...bins.entries()].sort((a, b) => a[0] - b[0]).map(([x, y]) => ({ x, y }));
    return { total: live.data.length, hist, shells: [...shells.entries()].sort((a, b) => b[1] - a[1]), newest };
  }, [live.data]);
  return (
    <Panel title="Starlink constellation" code="ORB-05" of={on ? live : undefined}>
      {!on ? (
        <div className="col">
          <p className="dim" style={{ fontSize: 'var(--fs-sm)' }}>
            Catalogued Starlink satellites with current orbital elements. This is the public orbit catalog, not service status — SpaceX publishes no machine-readable service-status feed, and dish telemetry is only reachable from a device on your Starlink LAN.
          </p>
          <div className="row between wrap">
            <span className="src">Download is several MB; cached for 12 h.</span>
            <button className="btn pri" onClick={() => setOn(true)}>
              <Icon name="download" size={13} /> Load elements
            </button>
          </div>
        </div>
      ) : (
        <Gate of={live}>
          {() =>
            stats && (
              <div className="col">
                <div className="stats">
                  <Stat label="Objects in catalog" value={F.num(stats.total)} />
                  <Stat label="Newest element set" value={F.rel(stats.newest)} size="sm" />
                </div>
                <div className="lbl">Count by mean altitude (10 km bins)</div>
                <LineChart height={120} series={[{ name: 'Satellites', color: 'blue', bars: true, points: stats.hist }]} xFormat={(x) => `${x.toFixed(0)} km`} yFormat={(y) => F.num(y)} yDomain={[0, 'auto']} xTicks={4} ariaLabel="Starlink satellites by altitude" />
                <div className="row wrap" style={{ gap: 5 }}>
                  {stats.shells.map(([k, v]) => (
                    <span key={k} className="tag">
                      {k} · {F.num(v)}
                    </span>
                  ))}
                </div>
                <div className="row between wrap">
                  <button className={`btn sm ${plot ? 'on' : ''}`} aria-pressed={plot} onClick={() => setPlot(!plot)}>
                    <Icon name="layers" size={12} /> {plot ? 'Plotted on display' : 'Plot on display'}
                  </button>
                  <Src of={live} />
                </div>
              </div>
            )
          }
        </Gate>
      )}
    </Panel>
  );
}

export function Orbit({ live, sats, selected, onSelect, tracked, onTrack, passes, launches }: Props) {
  const bp = useBp();
  const { loc } = useLocation();
  const [flat, setFlat] = useState(false);
  const [follow, setFollow] = useState(false);
  const [recenter, setRecenter] = useState(0);
  const [zoom, setZoom] = useState<{ n: number; dir: 1 | -1 }>({ n: 0, dir: 1 });
  const [slOn, setSlOn] = useState(false);
  const [slPlot, setSlPlot] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const sl = useOnDemand(satStarlink, slOn);
  const swarm = useMemo(() => (slOn && slPlot && sl.data ? sl.data.map(makeSat).filter((x): x is Sat => !!x) : undefined), [slOn, slPlot, sl.data]);
  const pads = useMemo<GlobePad[]>(() => {
    const now = Date.now();
    const seen = new Set<string>();
    return (launches ?? [])
      .filter((l) => l.lat !== null && l.lon !== null && l.net > now - 3600_000 && l.net < now + 14 * 86400_000)
      .filter((l) => !seen.has(`${l.lat},${l.lon}`) && seen.add(`${l.lat},${l.lon}`))
      .map((l) => ({ lat: l.lat!, lon: l.lon!, name: l.pad }));
  }, [launches]);
  const iss = sats.find((s) => s.id === ISS_ID);
  const sel = selected !== null ? sats.find((s) => s.id === selected) : undefined;
  const toggleTrack = (id: number) => onTrack(tracked.includes(id) ? tracked.filter((x) => x !== id) : [...tracked, id]);
  const nextFor = (id: number) => passes.find((p) => p.satId === id && p.end > Date.now());
  const observer = useMemo(() => ({ lat: loc.lat, lon: loc.lon }), [loc.lat, loc.lon]);
  const focus = sel ?? iss;

  return (
    <div className="deck">
      <Panel
        title="Orbital display"
        code="ORB-01"
        of={live}
        flush
        expandable
        className="l8 m6 globe-panel"
        actions={
          <span className="tag from-m" title="Objects propagated each second">
            {sats.length} obj
          </span>
        }
      >
        <Gate of={live} lines={5}>
          {() => (
            <div className="globe-stage">
              <Globe sats={sats} swarm={swarm} selected={selected} onSelect={onSelect} observer={observer} pads={pads} flat={flat} follow={follow} recenter={recenter} zoomCmd={zoom} />
              <div className="globe-hud tl">
                <div className="lbl">{focus ? shortName(focus.name) : '—'}</div>
                {focus && <HudLine sat={focus} />}
              </div>
              <div className="globe-ctl" role="toolbar" aria-label="Display controls">
                <button className={`ibtn ${flat ? 'on' : ''}`} onClick={() => setFlat((v) => !v)} title={flat ? 'Globe view' : 'Flat chart'} aria-label="Toggle flat chart" aria-pressed={flat}>
                  <Icon name={flat ? 'intel' : 'layers'} />
                </button>
                <button className={`ibtn ${follow ? 'on' : ''}`} onClick={() => setFollow((v) => !v)} title="Keep the tracked object centred" aria-label="Follow tracked object" aria-pressed={follow} disabled={flat}>
                  <Icon name="target" />
                </button>
                <button className="ibtn" onClick={() => (setFollow(false), setRecenter((n) => n + 1))} title="Centre on my position" aria-label="Centre on my position" disabled={flat}>
                  <Icon name="locate" />
                </button>
                <button className="ibtn" onClick={() => setZoom((z) => ({ n: z.n + 1, dir: 1 }))} aria-label="Zoom in" disabled={flat}>
                  <Icon name="plus" />
                </button>
                <button className="ibtn" onClick={() => setZoom((z) => ({ n: z.n + 1, dir: -1 }))} aria-label="Zoom out" disabled={flat}>
                  <Icon name="minus" />
                </button>
              </div>
              <div className="globe-legend" aria-hidden="true">
                <span><i className="k k-iss" />tracked</span>
                <span><i className="k k-lit" />sunlit</span>
                <span><i className="k k-ecl" />eclipsed</span>
                <span><i className="k k-pad" />launch site</span>
                <span><i className="k k-you" />you</span>
                <span><i className="k k-sun" />sub-solar</span>
              </div>
              <button className="btn sm globe-cat only-n" onClick={() => setCatalogOpen(true)}>
                <Icon name="list" size={12} /> Catalog
              </button>
            </div>
          )}
        </Gate>
      </Panel>

      <div className="aero-side l4 m6">
        <Panel title="ISS — live state" code="ORB-02" of={live}>
          <Gate of={live}>{() => (iss ? <SatReadout sat={iss} live={live} nextPass={nextFor(ISS_ID)} tracked={tracked.includes(ISS_ID)} onTrack={() => toggleTrack(ISS_ID)} /> : <Empty title="ISS not in catalog">The current element file does not list object 25544.</Empty>)}</Gate>
        </Panel>
        <Panel
          title={sel && sel.id !== ISS_ID ? shortName(sel.name) : 'Selected object'}
          code="ORB-03"
          actions={sel ? <button className="ibtn" onClick={() => onSelect(null)} aria-label="Clear selection"><Icon name="close" /></button> : undefined}
        >
          {sel && sel.id !== ISS_ID ? (
            <SatReadout sat={sel} live={live} nextPass={nextFor(sel.id)} tracked={tracked.includes(sel.id)} onTrack={() => toggleTrack(sel.id)} />
          ) : (
            <Empty title={sel ? 'ISS selected' : 'No object selected'}>{sel ? 'Its state is shown in the ISS panel.' : 'Tap a point on the display or pick one from the catalog.'}</Empty>
          )}
        </Panel>
      </div>

      <Panel title="Object catalog" code="ORB-04" of={live} flush className="l7 m6 from-m">
        <Gate of={live}>{() => <Catalog sats={sats} selected={selected} onSelect={onSelect} tracked={tracked} />}</Gate>
      </Panel>
      <div className="l5 m6">
        <Starlink on={slOn} setOn={setSlOn} plot={slPlot} setPlot={setSlPlot} />
      </div>

      {catalogOpen && bp === 'n' && (
        <Sheet title="Object catalog" onClose={() => setCatalogOpen(false)}>
          <div style={{ margin: -12 }}>
            <Catalog sats={sats} selected={selected} onSelect={(id) => (onSelect(id), setCatalogOpen(false))} tracked={tracked} />
          </div>
        </Sheet>
      )}
    </div>
  );
}

function HudLine({ sat }: { sat: Sat }) {
  const now = useNow(1000);
  const p = positionAt(sat, now);
  if (!p) return null;
  return (
    <div className="num hud-v">
      {toDD(p.lat, p.lon, 2)}
      <span className="faint"> · {F.num(p.altKm, 0)} km · {F.utcClock(now)}Z</span>
    </div>
  );
}
