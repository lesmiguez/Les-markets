import { useMemo, useState } from 'react';
import { useSource } from '../../core/data';
import { useLocation } from '../../core/location';
import { bearingDeg, compassPoint, distanceKm, rad } from '../../core/geo';
import { dist, qs, speed } from '../../core/format';
import { go } from '../../core/router';
import { EPZ_INGESTION_KM, EPZ_PLUME_KM, RAD_EVENTS, downwindOffset, isDownwind, weaponEffects, zoneOf, type Zone } from '../../core/nuclear';
import { nuclearSites, type Reactor } from '../../sources/nuclear';
import { localAlerts, weather } from '../../sources/weather';
import { globeRoute } from '../../dossier/entity';
import { Panel, Seg, Icon, Empty, Src } from '../../ui';

interface Site {
  key: string;
  name: string;
  cc: string;
  lat: number;
  lon: number;
  units: Reactor[];
  /** Operating units and their combined capacity. */
  running: number;
  mw: number;
  km: number;
  brg: number;
  zone: Zone;
}

const STATUS: Record<Reactor['s'], string> = { op: 'operating', build: 'being built', paused: 'paused', shut: 'shut down' };
const RANGES = [{ v: '160', l: '100 mi' }, { v: '480', l: '300 mi' }, { v: '1600', l: '1,000 mi' }] as const;
type Range = (typeof RANGES)[number]['v'];
const YIELDS = [{ v: '15', l: '15 kt' }, { v: '100', l: '100 kt' }, { v: '300', l: '300 kt' }, { v: '800', l: '800 kt' }, { v: '1000', l: '1 Mt' }] as const;
type Yield = (typeof YIELDS)[number]['v'];

/** Units at the same place ("Farley-1", "Farley-2") become one site. */
function groupSites(plants: Reactor[], lat: number, lon: number): Site[] {
  const m = new Map<string, Site>();
  for (const p of plants) {
    const name = p.n.replace(/\s*\(.*?\)\s*$/, '').replace(/[-\s]\d+[A-Z]?$/, '').trim();
    const key = `${name}|${p.la.toFixed(1)},${p.lo.toFixed(1)}`;
    let s = m.get(key);
    if (!s) {
      const km = distanceKm(lat, lon, p.la, p.lo);
      s = { key, name, cc: p.cc, lat: p.la, lon: p.lo, units: [], running: 0, mw: 0, km, brg: bearingDeg(lat, lon, p.la, p.lo), zone: zoneOf(km) };
      m.set(key, s);
    }
    s.units.push(p);
    if (p.s === 'op') (s.running++, (s.mw += p.mw ?? 0));
  }
  return [...m.values()].sort((a, b) => a.km - b.km);
}

const ZONE_TAG: Record<Zone, { cls: string; text: string }> = {
  plume: { cls: 'crit', text: 'Inside 10-mile zone' },
  ingestion: { cls: 'warn', text: 'Inside 50-mile zone' },
  outside: { cls: '', text: 'Outside both zones' },
};

function SiteMap({ sites, rangeKm, windFrom, windKmh }: { sites: Site[]; rangeKm: number; windFrom: number | null; windKmh: number }) {
  const R = 150;
  const k = R / rangeKm;
  const pos = (s: Site) => ({ x: Math.sin(rad(s.brg)) * s.km * k, y: -Math.cos(rad(s.brg)) * s.km * k });
  const inRange = sites.filter((s) => s.km <= rangeKm * 1.02);
  // The wind travels toward the opposite of where it comes from.
  const to = windFrom === null ? null : rad(windFrom + 180);
  return (
    <svg viewBox="-170 -170 340 340" className="nk-map" role="img" aria-label={`Map of nuclear power sites within ${Math.round(rangeKm * 0.621)} miles of you`}>
      {[0.25, 0.5, 0.75, 1].map((f) => <circle key={f} r={R * f} className="nk-ring" />)}
      <line x1={-R} x2={R} className="nk-ring" />
      <line y1={-R} y2={R} className="nk-ring" />
      {(['N', 'E', 'S', 'W'] as const).map((d, i) => <text key={d} x={[0, R + 10, 0, -R - 10][i]} y={[-R - 6, 4, R + 14, 4][i]} className="nk-card">{d}</text>)}
      <text x={4} y={-R * 0.5 + 10} className="nk-scale">{qs(dist(rangeKm / 2, 0))}</text>
      <text x={4} y={-R + 10} className="nk-scale">{qs(dist(rangeKm, 0))}</text>
      <g clipPath="url(#nk-clip)">
        {inRange.filter((s) => s.running > 0).map((s) => {
          const p = pos(s);
          return (
            <g key={s.key}>
              <circle cx={p.x} cy={p.y} r={Math.max(1.5, EPZ_INGESTION_KM * k)} className="nk-z50" />
              <circle cx={p.x} cy={p.y} r={Math.max(1, EPZ_PLUME_KM * k)} className="nk-z10" />
              {to !== null && windKmh >= 3 && EPZ_INGESTION_KM * k > 6 && (
                <line x1={p.x} y1={p.y} x2={p.x + Math.sin(to) * EPZ_INGESTION_KM * k} y2={p.y - Math.cos(to) * EPZ_INGESTION_KM * k} className="nk-wind" markerEnd="url(#nk-arrow)" />
              )}
            </g>
          );
        })}
      </g>
      {inRange.map((s) => {
        const p = pos(s);
        return <rect key={s.key} x={p.x - 3} y={p.y - 3} width={6} height={6} transform={`rotate(45 ${p.x} ${p.y})`} className={`nk-site ${s.running ? 'on' : 'off'}`} />;
      })}
      {inRange.filter((s) => s.running > 0).slice(0, 4).map((s) => {
        const p = pos(s);
        return <text key={s.key} x={p.x + 7} y={p.y + 3} className="nk-label">{s.name}</text>;
      })}
      <circle r={4} className="nk-you" />
      <circle r={8} className="nk-you-ring" />
      <defs>
        <clipPath id="nk-clip"><circle r={R} /></clipPath>
        <marker id="nk-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8Z" className="nk-arrowhead" /></marker>
      </defs>
    </svg>
  );
}

export default function Nuclear() {
  const { loc } = useLocation();
  const src = useSource(nuclearSites);
  const wx = useSource(weather);
  const al = useSource(localAlerts);
  const [range, setRange] = useState<Range>('160');
  const [kt, setKt] = useState<Yield>('100');
  const [miles, setMiles] = useState('10');

  const sites = useMemo(() => (src.data ? groupSites(src.data.plants, loc.lat, loc.lon) : []), [src.data, loc.lat, loc.lon]);
  const live = sites.filter((s) => s.running > 0);
  const nearest = live[0];
  const wind = wx.data?.current ?? null;
  const windFrom = wind ? wind.dir : null;
  const windKmh = wind ? wind.wind : 0;
  const off = (s: Site) => (windFrom === null ? null : downwindOffset((s.brg + 180) % 360, windFrom));
  const down = (s: Site) => {
    const o = off(s);
    return o !== null && isDownwind(o, windKmh);
  };
  const rad_ = al.data?.alerts.filter((a) => RAD_EVENTS.test(a.event)) ?? [];

  const dKm = Math.max(0, +miles || 0) * 1.609344;
  const effects = weaponEffects(+kt);

  return (
    <div className="deck nk">
      <div className="nk-head">
        <button className="btn sm" onClick={() => go('intel')}><Icon name="chevL" size={13} /> World</button>
        <h2>Nuclear awareness</h2>
      </div>

      <div className="m6 l12">
        <Panel title="In plain words" code="NUK-00" of={[src, wx, al]}>
          {!src.data ? (
            <Empty title={src.error ? 'The reactor list could not be loaded' : 'Loading the reactor list…'}>{src.error ?? ''}</Empty>
          ) : (
            <div className="nk-sum">
              {rad_.length > 0 ? (
                rad_.map((a) => <p key={a.id} className="nk-alert"><b>{a.event}.</b> {a.headline} <a href={a.url} target="_blank" rel="noreferrer">Read the official notice</a></p>)
              ) : al.data && !al.data.covered ? (
                <p className="faint">Official warnings shown here come from the US National Weather Service, which does not cover this location.</p>
              ) : al.data ? (
                <p><span className="tag ok">No warning</span> No nuclear, radiological or civil-emergency warning is in effect for {loc.name}, according to the National Weather Service.</p>
              ) : (
                <p className="faint">{al.error ? 'The official warning feed did not answer, so warnings cannot be shown right now.' : 'Checking official warnings…'}</p>
              )}
              {nearest ? (
                <>
                  <p>
                    The closest working nuclear power plant is <b>{nearest.name}</b>, {qs(dist(nearest.km))} to your {compassPoint(nearest.brg)}.{' '}
                    {nearest.zone === 'plume' && 'You are inside its 10-mile emergency zone, where officials plan for sheltering or evacuation.'}
                    {nearest.zone === 'ingestion' && 'You are inside its 50-mile zone, where officials would check food and water, but outside the 10-mile zone.'}
                    {nearest.zone === 'outside' && 'You are outside both of its emergency planning zones.'}
                  </p>
                  <p>
                    {wind === null
                      ? wx.error ? 'Wind is unavailable right now, so the downwind check cannot be shown.' : 'Checking the wind…'
                      : windKmh < 3
                        ? 'The air is nearly still right now, so it has no clear direction.'
                        : down(nearest)
                          ? `Right now the wind (from the ${compassPoint(windFrom!)} at ${qs(speed(windKmh))}) is blowing from that plant toward you.`
                          : `Right now the wind (from the ${compassPoint(windFrom!)} at ${qs(speed(windKmh))}) is not blowing from that plant toward you.`}
                  </p>
                </>
              ) : (
                <p>No working nuclear power plant is in the reactor list.</p>
              )}
              <p className="faint">This is everyday reference information. A plant being nearby is normal and is not a warning. In a real emergency, follow local officials and emergency alerts.</p>
            </div>
          )}
        </Panel>
      </div>

      <div className="m6 l6">
        <Panel title="Plants around you" code="NUK-01" of={src} flush>
          {src.data ? (
            <>
              <div className="nk-range"><span>Show plants within</span><Seg value={range} options={RANGES} onChange={setRange} label="Map range" /></div>
              <SiteMap sites={sites} rangeKm={+range} windFrom={windFrom} windKmh={windKmh} />
              <div className="nk-legend">
                <span><i className="nk-k you" /> You</span>
                <span><i className="nk-k on" /> Working plant</span>
                <span><i className="nk-k off" /> Shut down or not yet running</span>
                <span><i className="nk-k z10" /> 10-mile zone</span>
                <span><i className="nk-k z50" /> 50-mile zone</span>
                {wind && windKmh >= 3 && <span><i className="nk-k wind" /> Where the wind is going now</span>}
              </div>
              <div className="src" style={{ padding: '6px 10px' }}>THE ARROWS SHOW THE SURFACE WIND AT YOUR LOCATION THIS HOUR. THEY ARE NOT A FORECAST OF WHERE A RELEASE WOULD GO.</div>
            </>
          ) : (
            <Empty title={src.error ? 'Unavailable' : 'Loading…'}>{src.error ?? ''}</Empty>
          )}
        </Panel>
      </div>

      <div className="m6 l6">
        <Panel title="Nearest plants" code="NUK-02" of={src} flush>
          <div className="nk-list">
            {sites.slice(0, 10).map((s) => (
              <button key={s.key} className="nk-row" onClick={() => go(globeRoute(s.lat, s.lon))} title="Show on the globe">
                <div className="nk-row-a">
                  <b>{s.name}</b>
                  <span className="faint">{s.cc} · {s.running ? `${s.running} working reactor${s.running > 1 ? 's' : ''} · ${s.mw.toLocaleString()} MW` : STATUS[s.units[0].s]}</span>
                  <span className="nk-tags">
                    {s.running > 0 && s.zone !== 'outside' && <span className={`tag ${ZONE_TAG[s.zone].cls}`}>{ZONE_TAG[s.zone].text}</span>}
                    {s.running > 0 && s.km <= 320 && down(s) && <span className="tag warn">Wind is coming from here</span>}
                  </span>
                </div>
                <div className="nk-row-b">
                  <b className="num">{qs(dist(s.km))}</b>
                  <span className="faint">{compassPoint(s.brg)}</span>
                </div>
              </button>
            ))}
            {src.data && !sites.length && <Empty title="No sites in the list" />}
          </div>
          {src.data && (
            <div style={{ padding: '6px 10px' }}>
              <Src of={src} />
              <div className="src">LIST LAST EDITED {src.data.datasetUpdated}.</div>
              <div className="src">STATUS CAN BE OUT OF DATE AFTER THAT. POWER PLANTS ONLY — NO MILITARY OR RESEARCH SITES.</div>
            </div>
          )}
        </Panel>
      </div>

      <div className="m6 l12">
        <Panel title="What-if calculator" code="NUK-03" actions={<span className="nk-simtag">Simulation · not a prediction</span>}>
          <p className="nk-p">This is a physics calculator, like the ones in the Lab. Pick a weapon size and how far away it is. It shows which effects would reach that far. It uses no live data and says nothing about whether anything will happen.</p>
          <div className="nk-form">
            <label>
              <span>Size</span>
              <Seg value={kt} options={YIELDS} onChange={setKt} label="Weapon yield" />
            </label>
            <label>
              <span>Miles from you</span>
              <input className="inp" inputMode="decimal" value={miles} onChange={(e) => setMiles(e.target.value)} aria-label="Distance in miles" />
            </label>
          </div>
          <div className="nk-fx">
            {effects.map((e) => {
              const hit = dKm <= e.km;
              return (
                <div key={e.id} className={`nk-fx-row ${hit ? 'hit' : ''}`}>
                  <div>
                    <b>{e.label}</b>
                    <span className="faint">{e.plain}</span>
                  </div>
                  <div className="nk-fx-r">
                    <b className="num">{(e.km * 0.621371).toFixed(1)} mi</b>
                    <span className={`tag ${hit ? 'crit' : 'ok'}`}>{hit ? 'Reaches you' : 'Does not reach'}</span>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="src">AIR BURST, FLAT GROUND, CLEAR WEATHER. CUBE-ROOT SCALING FROM GLASSTONE &amp; DOLAN (1977); EXPECT ±20%. FALLOUT IS NOT MODELLED: IT DEPENDS ON BURST HEIGHT AND WINDS ALOFT AND CAN TRAVEL MUCH FARTHER.</p>
        </Panel>
      </div>

      <div className="m6 l12 nk-foot">
        <b>What this screen cannot do.</b> There is no public live feed of nuclear threats, missile launches or radiation levels that a web page can read, so none is shown and nothing here is invented. This screen shows where power plants are, the official planning distances around them, today's wind, and official US warnings if any are issued.
      </div>
    </div>
  );
}
