import { useEffect, useMemo, useState, type ReactNode } from 'react';
import './command.css';
import '../system/system.css';
import { useBriefing } from '../system/useBriefing';
import { BriefLine } from '../system/BriefLine';
import { MODULES } from '../../core/registry';
import { useSource, useHealth, freshness, refreshAll, type Live } from '../../core/data';
import { useSettings, patchSettings, HOME_MODULES } from '../../core/settings';
import { useLocation, startGps } from '../../core/location';
import { useStore } from '../../core/store';
import { waypoints } from '../../core/userdata';
import { go } from '../../core/router';
import { FIELD_TOOLS } from '../../core/registry';
import * as F from '../../core/format';
import { toDD, toMGRS, toMaidenhead, regionOf } from '../../core/geo';
import { makeSat, positionAt, predictPasses, type Pass } from '../../core/orbit';
import { weather, localAlerts, nationalAlerts, wxText, pressureTendency, sevClass } from '../../sources/weather';
import { spaceWx, satVisual, launches, ISS_ID, xrayClass, kpClass } from '../../sources/space';
import { quakes, eonet, newsWorld, techNews, quakeEvent, naturalEvent, alertEvent, articleEvent, storyEvent, CATS, type IntelEvent } from '../../sources/intel';
import { snapshot, crypto, latest, usSession, sentiment } from '../../sources/finance';
import { useLink, publicIp } from '../../sources/net';
import { Panel, Gate, Stat, Icon, Sheet, Toggle, Spark, Src, Empty, useNow, useBp, toast } from '../../ui';
import { Radar, type Contact } from './Radar';
import { INDICATORS, indicatorById, type Ctx, type Need } from './indicators';

function useNextIssPass(enabled: boolean, lat: number, lon: number): { pass: Pass | null | undefined; iss: ReturnType<typeof makeSat> } {
  const cat = useSource(satVisual, enabled);
  const iss = useMemo(() => {
    const o = cat.data?.find((x) => x.NORAD_CAT_ID === ISS_ID);
    return o ? makeSat(o) : null;
  }, [cat.data]);
  const key = `${lat.toFixed(1)},${lon.toFixed(1)}`;
  const tick = useNow(10 * 60_000);
  const pass = useMemo(() => {
    if (!iss) return undefined;
    const ps = predictPasses(iss, { lat, lon }, Date.now() - 10 * 60_000, 48, 10);
    return ps.find((p) => p.end > Date.now()) ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iss, key, tick]);
  return { pass, iss };
}

function Tile({ label, value, unit, sub, tone, feed, onClick }: { label: string; value: string; unit?: string; sub?: string; tone?: string; feed?: Live<any>; onClick: () => void }) {
  const f = feed ? freshness(feed.src, feed) : null;
  const flag = f && (f.cls === 'stale' || f.cls === 'err' || f.cls === 'cached') ? f.cls : '';
  return (
    <button className={`tile ${flag}`} onClick={onClick} title={feed ? `${feed.src.provider} · ${f!.label}` : 'Computed on-device'}>
      <span className="lbl trunc">{label}</span>
      <span className={`v num ${tone ?? ''}`}>
        {value}
        {unit && <small>{unit}</small>}
      </span>
      <span className="s trunc">{flag ? `${f!.label}${sub ? ' · ' + sub : ''}` : sub ?? ' '}</span>
    </button>
  );
}

function PriorityEditor({ onClose }: { onClose: () => void }) {
  const s = useSettings();
  const move = (id: string, d: number) => {
    const a = [...s.priorities];
    const i = a.indexOf(id), j = i + d;
    if (i < 0 || j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    patchSettings({ priorities: a });
  };
  const groups = [...new Set(INDICATORS.map((i) => i.group))];
  return (
    <Sheet title="Priority indicators" onClose={onClose}>
      <div className="lbl" style={{ marginBottom: 6 }}>Shown, in order</div>
      <div className="list" style={{ border: '1px solid var(--line)', marginBottom: 12 }}>
        {s.priorities.map((id, i) => {
          const ind = indicatorById(id);
          if (!ind) return null;
          return (
            <div className="li" key={id}>
              <span className="grow t">{ind.label}</span>
              <button className="ibtn" disabled={i === 0} onClick={() => move(id, -1)} aria-label={`Move ${ind.label} up`}><Icon name="chevU" /></button>
              <button className="ibtn" disabled={i === s.priorities.length - 1} onClick={() => move(id, 1)} aria-label={`Move ${ind.label} down`}><Icon name="chevD" /></button>
              <button className="ibtn" onClick={() => patchSettings({ priorities: s.priorities.filter((x) => x !== id) })} aria-label={`Remove ${ind.label}`}><Icon name="close" /></button>
            </div>
          );
        })}
        {!s.priorities.length && <Empty title="None selected" />}
      </div>
      {groups.map((g) => (
        <div key={g} style={{ marginBottom: 10 }}>
          <div className="lbl" style={{ marginBottom: 6 }}>{g}</div>
          <div className="col" style={{ gap: 8 }}>
            {INDICATORS.filter((i) => i.group === g).map((i) => (
              <Toggle key={i.id} label={i.label} checked={s.priorities.includes(i.id)} onChange={(on) => patchSettings({ priorities: on ? [...s.priorities, i.id] : s.priorities.filter((x) => x !== i.id) })} />
            ))}
          </div>
        </div>
      ))}
    </Sheet>
  );
}

const SPAN: Record<string, string> = {
  briefing: 'm6 l7 fill', launcher: 'm6 l5 fill',
  radar: 'm6 l5 hero', priority: 'm6 l7', position: 'm3 l3', weather: 'm3 l4', alerts: 'm6 l4', intel: 'm6 l4', markets: 'm3 l4', space: 'm3 l4', health: 'm6 l8', tools: 'm6 l4',
};

function BriefPanel() {
  const b = useBriefing();
  const top = b.items.filter((x) => x.level > 0).slice(0, 5);
  const rest = b.items.filter((x) => x.level === 0 && (x.id === 'wx-now' || x.id === 'session' || x.id === 'sun')).slice(0, Math.max(0, 4 - top.length));
  return (
    <Panel title="Briefing" code="BRF" of={b.feeds} flush>
      <div style={{ padding: '10px 10px 8px' }}>
        <div className={`brief-head ${['', 'blue', 'warn', 'crit'][b.head.level]}`}>
          <b>{b.head.text}</b>
          <span>{b.loaded} of {b.feeds.length} feeds in · fixed rules, no AI</span>
        </div>
      </div>
      <div className="brief-list">{[...top, ...rest].map((it) => <BriefLine key={it.id} it={it} />)}</div>
      <div className="row" style={{ padding: '8px 10px', gap: 6 }}>
        <button className="btn sm pri" onClick={() => go('system')}>Full briefing</button>
        <button className="btn sm" onClick={() => (b.markRead(), toast('Marked as read'))}>Mark as read</button>
      </div>
    </Panel>
  );
}

function Launcher() {
  const s = useSettings();
  const mods = MODULES.filter((m) => m.id !== 'command' && (m.core || s.modules[m.id] !== false));
  return (
    <Panel title="Screens" code="NAV">
      <div className="launch">
        {mods.map((m) => (
          <button key={m.id} onClick={() => go(m.id)}>
            <Icon name={m.icon} size={18} />
            <b>{m.short}</b>
            <span>{m.blurb}</span>
          </button>
        ))}
      </div>
    </Panel>
  );
}

export default function Command({ sub }: { sub: string }) {
  const s = useSettings();
  const bp = useBp();
  const now = useNow(1000);
  const slow = useNow(15_000);
  const { loc, gps } = useLocation();
  const link = useLink();
  const wps = useStore(waypoints);
  const [editing, setEditing] = useState(false);
  const [hidden, setHidden] = useState<string[]>([]);
  const on = (id: string) => s.home.find((h) => h.id === id)?.on !== false;

  // Subscribe only to the feeds the enabled panels and chosen indicators use.
  const needs = useMemo(() => new Set<Need>(s.priorities.flatMap((id) => indicatorById(id)?.needs ?? [])), [s.priorities]);
  const showPri = on('priority');
  const need = (n: Need, ...panels: string[]) => (showPri && needs.has(n)) || panels.some(on);
  const wx = useSource(weather, need('wx', 'weather'));
  const al = useSource(localAlerts, need('alerts', 'alerts', 'weather'));
  const sw = useSource(spaceWx, need('space', 'space', 'alerts'));
  const qk = useSource(quakes, need('quakes', 'radar', 'intel', 'alerts'));
  const sn = useSource(snapshot, need('snap', 'markets'));
  const cr = useSource(crypto, need('crypto', 'markets'));
  const la = useSource(launches, need('launches', 'radar'));
  const eo = useSource(eonet, on('radar') || on('intel'));
  const na = useSource(nationalAlerts, on('radar') || on('intel'));
  const nw = useSource(newsWorld, on('intel'));
  const hn = useSource(techNews, on('intel'));
  const ip = useSource(publicIp, on('position') && link.online);
  const { pass, iss } = useNextIssPass(need('sats', 'radar'), loc.lat, loc.lon);

  useEffect(() => {
    if (sub === 'health') document.getElementById('cmd-health')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [sub]);

  const ctx: Ctx = { now, loc, link, wx, alerts: al, space: sw, quakes: qk, snap: sn, crypto: cr, launches: la, nextPass: pass };

  const contacts = useMemo<Contact[]>(() => {
    const out: Contact[] = [];
    const t = Date.now();
    for (const q of qk.data ?? []) if (t - q.time < 3 * 86400_000) out.push({ id: `q${q.id}`, kind: 'quake', label: `M${q.mag.toFixed(1)} ${q.place}`, detail: `Depth ${q.depth.toFixed(0)} km`, lat: q.lat, lon: q.lon, time: q.time, weight: q.mag >= 6.5 ? 4 : q.mag >= 5.5 ? 3 : q.mag >= 4.5 ? 2 : 1, route: 'intel', source: 'USGS' });
    for (const e of eo.data ?? []) out.push({ id: `e${e.id}`, kind: 'disaster', label: e.title, detail: e.kindLabel, lat: e.lat, lon: e.lon, time: e.time, weight: e.kind === 'severeStorms' ? 3 : e.kind === 'wildfires' ? 1 : 2, route: 'intel', source: 'NASA EONET' });
    for (const a of na.data ?? []) if (a.lat !== undefined && a.lon !== undefined) out.push({ id: `a${a.id}`, kind: 'weather', label: a.event, detail: a.area, lat: a.lat, lon: a.lon, time: a.sent, weight: a.severity === 'Extreme' ? 4 : 3, route: 'intel', source: 'NWS' });
    for (const l of la.data ?? []) if (l.lat !== null && l.lon !== null && l.net > t - 3600_000 && l.net < t + 7 * 86400_000) out.push({ id: `l${l.id}`, kind: 'launch', label: l.name, detail: `${l.pad} · ${l.status}`, lat: l.lat, lon: l.lon, time: l.net, weight: l.net - t < 86400_000 ? 3 : 2, route: 'aero', source: 'Launch Library 2' });
    for (const w of wps) out.push({ id: `w${w.id}`, kind: 'waypoint', label: w.name, detail: w.note ?? 'Saved waypoint', lat: w.lat, lon: w.lon, weight: 2, route: 'field/waypoints', source: 'local' });
    if (iss) {
      const p = positionAt(iss, t);
      if (p) out.push({ id: 'iss', kind: 'orbital', label: 'ISS ground point', detail: `Altitude ${F.num(p.altKm)} km · SGP4 from CelesTrak elements`, lat: p.lat, lon: p.lon, weight: 3, route: 'aero', source: 'CelesTrak' });
    }
    return out;
    // `slow` advances the ISS and ages contacts without re-running every second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qk.data, eo.data, na.data, la.data, wps, iss, slow]);

  const highlights = useMemo<IntelEvent[]>(() => {
    const ev: IntelEvent[] = [];
    qk.data?.forEach((x) => ev.push(quakeEvent(x)));
    eo.data?.forEach((x) => ev.push(naturalEvent(x)));
    na.data?.forEach((x) => ev.push(alertEvent(x)));
    const t = Date.now();
    const ranked = ev.filter((e) => e.sig >= 3 && t - e.time < 2 * 86400_000).sort((a, b) => b.sig - a.sig || b.time - a.time).slice(0, 4);
    const wire = [...(nw.data ?? []).slice(0, 3).map((a) => articleEvent(a, 'world')), ...(hn.data ?? []).slice().sort((a, b) => b.score - a.score).slice(0, 2).map(storyEvent)];
    return [...ranked, ...wire];
  }, [qk.data, eo.data, na.data, nw.data, hn.data]);

  const warnings = useMemo(() => {
    const w: { id: string; cls: string; title: string; sub: string; route: string }[] = [];
    al.data?.alerts.forEach((a) => w.push({ id: a.id, cls: sevClass(a.severity), title: a.event, sub: `${a.severity} · until ${F.stamp(a.ends)} · NWS`, route: 'enviro' }));
    const sc = sw.data?.scales;
    if (sc) (['G', 'S', 'R'] as const).forEach((k) => (sc[k] ?? 0) > 0 && w.push({ id: `sw${k}`, cls: (sc[k] ?? 0) >= 3 ? 'crit' : 'warn', title: `${k}${sc[k]} ${k === 'G' ? 'geomagnetic storm' : k === 'S' ? 'solar radiation storm' : 'radio blackout'}`, sub: 'NOAA SWPC scale in effect', route: 'aero' }));
    qk.data?.filter((q) => q.mag >= 6 && Date.now() - q.time < 86400_000).forEach((q) => w.push({ id: q.id, cls: q.mag >= 7 ? 'crit' : 'warn', title: `M${q.mag.toFixed(1)} earthquake`, sub: `${q.place} · ${F.rel(q.time)} · USGS`, route: 'intel' }));
    return w;
  }, [al.data, sw.data, qk.data]);

  const panels: Record<string, () => ReactNode> = {
    briefing: () => <BriefPanel />,
    launcher: () => <Launcher />,
    radar: () => (
      <Panel title="Proximity radar" code="RDR" of={[qk, eo, na]} expandable>
        <Radar contacts={contacts} lat={loc.lat} lon={loc.lon} hidden={hidden} onToggle={(k) => setHidden((h) => (h.includes(k) ? h.filter((x) => x !== k) : [...h, k]))} />
      </Panel>
    ),
    priority: () => (
      <Panel title="Priority indicators" code="PRI" actions={<button className="ibtn" onClick={() => setEditing(true)} aria-label="Edit priority indicators" title="Choose indicators"><Icon name="edit" /></button>} flush>
        {s.priorities.length ? (
          <div className="tiles">
            {s.priorities.map((id) => {
              const ind = indicatorById(id);
              if (!ind) return null;
              const r = ind.read(ctx);
              return <Tile key={id} label={ind.label} {...r} onClick={() => go(ind.route)} />;
            })}
          </div>
        ) : (
          <Empty title="No indicators selected"><button className="btn sm" onClick={() => setEditing(true)}>Choose indicators</button></Empty>
        )}
      </Panel>
    ),
    position: () => (
      <Panel title="Position & link" code="POS">
        <div className="row between" style={{ marginBottom: 8 }}>
          <span className={`tag ${loc.source === 'gps' ? 'ok' : ''}`}>{loc.source === 'gps' ? `GPS ±${Math.round(loc.accuracy ?? 0)} m` : 'Saved location'}</span>
          {loc.source !== 'gps' && (
            <button className="btn sm pri" onClick={() => (patchSettings({ activeLocation: 'gps' }), startGps())} disabled={gps.status === 'prompting'}>
              <Icon name="locate" size={12} /> {gps.status === 'prompting' ? 'Requesting' : 'Use GPS'}
            </button>
          )}
        </div>
        {gps.status === 'denied' && <div className="note warn" style={{ marginBottom: 8 }}>Location permission is denied. Using {loc.name}. Allow location for this site in browser settings to use the device position.</div>}
        <dl className="kv">
          <dt>Place</dt><dd>{loc.name}</dd>
          <dt>Lat / Lon</dt><dd>{toDD(loc.lat, loc.lon, 5)}</dd>
          <dt>MGRS</dt><dd>{Math.abs(loc.lat) < 80 ? toMGRS(loc.lat, loc.lon, 4) : F.DASH}</dd>
          <dt>Grid</dt><dd>{toMaidenhead(loc.lat, loc.lon)}</dd>
          {loc.altitude !== undefined && loc.altitude !== null && <><dt>Altitude</dt><dd>{F.qs(F.len(loc.altitude))}</dd></>}
          <dt>Region</dt><dd>{regionOf(loc.lat, loc.lon)}</dd>
          <dt>Link</dt><dd className={link.online ? 'ok' : 'crit'}>{link.online ? 'ONLINE' : 'OFFLINE'}{link.effectiveType ? ` · ${link.effectiveType}` : ''}</dd>
          <dt>Public IP</dt><dd>{ip.data?.ip ?? (link.online ? (ip.status === 'error' ? 'unavailable' : '…') : 'offline')}</dd>
        </dl>
      </Panel>
    ),
    weather: () => (
      <Panel title="Local weather" code="WX" of={wx}>
        <Gate of={wx}>
          {(w) => {
            const t = pressureTendency(w.pressureTrend3h);
            const next = w.hourly.filter((h) => h.t >= Date.now() - 3600_000).slice(0, 24);
            return (
              <button className="wx" onClick={() => go('enviro')} aria-label="Open environmental module">
                <div className="row between">
                  <Stat size="big" label={loc.name} value={F.temp(w.current.temp).v} unit={F.temp(0).u} sub={`${wxText(w.current.code)} · feels ${F.temp(w.current.feels).v}°`} />
                  <Spark values={next.map((h) => h.temp)} width={bp === 'n' ? 96 : 120} height={38} color="ac" fill />
                </div>
                <div className="stats" style={{ marginTop: 10 }}>
                  <Stat size="sm" label="Wind" value={F.speed(w.current.wind).v} unit={F.speed(0).u} sub={`gust ${F.speed(w.current.gust).v}`} />
                  <Stat size="sm" label="Pressure" value={F.pressure(w.current.pressure).v} unit={F.pressure(0).u} sub={<span className={t.cls}>{t.label}</span>} />
                  <Stat size="sm" label="Humidity" value={String(w.current.rh)} unit="%" sub={`dew ${F.temp(w.current.dew).v}°`} />
                </div>
              </button>
            );
          }}
        </Gate>
      </Panel>
    ),
    alerts: () => (
      <Panel title="Active warnings" code="WRN" of={[al, sw, qk]} flush>
        {warnings.length ? (
          <div className="list">
            {warnings.slice(0, 6).map((w) => (
              <button className="li" key={w.id} onClick={() => go(w.route)}>
                <Icon name="alert" className={w.cls} />
                <span className="grow">
                  <div className={`t ${w.cls}`}>{w.title}</div>
                  <div className="m trunc">{w.sub}</div>
                </span>
              </button>
            ))}
          </div>
        ) : al.data || sw.data || qk.data ? (
          <div className="state">
            <b className="ok">No active warnings</b>
            <span>
              {al.data ? (al.data.covered ? 'NWS: none for this location' : 'NWS: location not covered') : 'NWS: pending'} · SWPC scales {sw.data ? 'quiet' : 'pending'} · no M6+ in 24 h
            </span>
          </div>
        ) : (
          <Gate of={al}>{() => null}</Gate>
        )}
      </Panel>
    ),
    intel: () => (
      <Panel title="Intelligence highlights" code="INT" of={[qk, eo, na, nw, hn]} flush>
        {highlights.length ? (
          <div className="list">
            {highlights.map((e) => {
              const c = CATS.find((x) => x.id === e.cat)!;
              return (
                <button className="li" key={e.id} onClick={() => go('intel')}>
                  <span className="grow">
                    <div className="t hl">{e.title}</div>
                    <div className="m"><span style={{ color: `var(--${c.color})` }}>{c.label}</span> · {F.rel(e.time)} · {e.source}{e.sig >= 3 ? ` · SIG ${e.sig}` : ''}</div>
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <Gate of={qk}>{() => <Empty title="Nothing significant in the last 48 h" />}</Gate>
        )}
      </Panel>
    ),
    markets: () => {
      const ses = usSession(now);
      const se = sentiment(sn.data);
      const rows = [['SP500', 'S&P 500'], ['NASDAQCOM', 'NASDAQ'], ['VIXCLS', 'VIX'], ['DGS10', 'UST 10Y'], ['DCOILWTICO', 'WTI']] as const;
      return (
        <Panel title="Market status" code="MKT" of={[sn, cr]} flush>
          <button className="mk" onClick={() => go('finance')} aria-label="Open financial module">
            <div className="row between" style={{ padding: '8px 10px', borderBottom: '1px solid var(--line)' }}>
              <span className={`tag ${ses.state === 'open' ? 'ok' : ''}`}>US {ses.label}</span>
              <span className="lbl num">{ses.nextLabel} {F.rel(ses.next, now)}</span>
            </div>
            <table className="tbl">
              <tbody>
                {rows.map(([id, name]) => {
                  const p = latest(sn.data?.series[id]);
                  const pctUnit = sn.data?.series[id]?.unit === '%';
                  return (
                    <tr key={id}>
                      <td>{name}</td>
                      <td className="r">{p ? F.num(p.value, 2) : F.DASH}</td>
                      <td className={`r ${p ? F.dirClass(pctUnit ? p.chg : p.pct) : 'dim'}`}>{p ? (pctUnit ? F.signed(p.chg, 2) : F.pct(p.pct)) : sn.status === 'error' ? 'n/a' : '…'}</td>
                      <td className="r faint">{p ? `EOD ${p.date.slice(5)}` : ''}</td>
                    </tr>
                  );
                })}
                {(cr.data ?? []).slice(0, 2).map((q) => (
                  <tr key={q.symbol}>
                    <td>{q.symbol}</td>
                    <td className="r">{F.price(q.price)}</td>
                    <td className={`r ${F.dirClass(q.pct24h)}`}>{F.pct(q.pct24h)}</td>
                    <td className="r ok">LIVE</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {se && <div className="m" style={{ padding: '6px 10px' }}>Risk appetite {se.score.toFixed(0)}/100 · {se.label} <span className="faint">(NEXUS composite, as of {se.asOf})</span></div>}
            {sn.status === 'error' && !sn.data && <div className="m warn" style={{ padding: '6px 10px' }}>{sn.error}</div>}
          </button>
        </Panel>
      );
    },
    space: () => (
      <Panel title="Space weather" code="SWX" of={sw}>
        <Gate of={sw}>
          {(d) => (
            <button className="wx" onClick={() => go('aero')} aria-label="Open aerospace module">
              <div className="scales">
                {(['R', 'S', 'G'] as const).map((k) => (
                  <div key={k} className={`scale ${(d.scales[k] ?? 0) >= 3 ? 'crit' : (d.scales[k] ?? 0) > 0 ? 'warn' : ''}`}>
                    <b>{k}{d.scales[k] ?? '–'}</b>
                    <span>{k === 'R' ? 'Radio' : k === 'S' ? 'Radiation' : 'Geomag'}</span>
                  </div>
                ))}
              </div>
              <div className="stats" style={{ marginTop: 10 }}>
                <Stat size="sm" label="Kp" value={d.kpNow?.toFixed(1) ?? F.DASH} tone={kpClass(d.kpNow)} sub={<Spark values={d.kp.slice(-16).map((k) => k.kp)} width={64} height={14} color="ac" />} />
                <Stat size="sm" label="Solar wind" value={F.num(d.wind.speed)} unit="km/s" sub={`Bz ${d.mag.bz ?? F.DASH} nT`} />
                <Stat size="sm" label="X-ray" value={xrayClass(d.xrayNow)} sub={`F10.7 ${d.f107 ?? F.DASH}`} />
              </div>
            </button>
          )}
        </Gate>
      </Panel>
    ),
    health: () => <Health />,
    tools: () => (
      <Panel title="Favorite tools" code="FLD" actions={<button className="ibtn" onClick={() => go('field')} aria-label="All field tools"><Icon name="grid" /></button>}>
        {s.favorites.length ? (
          <div className="tools">
            {s.favorites.map((id) => {
              const t = FIELD_TOOLS.find((x) => x.id === id);
              return t ? (
                <button key={id} onClick={() => go(`field/${id}`)}>
                  <Icon name={t.icon} size={18} />
                  <span>{t.label}</span>
                </button>
              ) : null;
            })}
          </div>
        ) : (
          <Empty title="No favorites">Star tools in Field Operations to pin them here.</Empty>
        )}
        <div className="src" style={{ marginTop: 8 }}>Field tools work offline.</div>
      </Panel>
    ),
  };

  const zones = s.zones.filter((z) => z !== 'UTC').slice(0, bp === 'n' ? 0 : bp === 'm' ? 3 : 5);
  return (
    <div>
      <div className="cmd-time">
        <div className="big">
          <span className="num t">{F.clock(now, undefined, true)}</span>
          <span className="lbl">{F.dayName(now)} {F.dateShort(now)} · LOCAL {F.tzOffsetLabel(Intl.DateTimeFormat().resolvedOptions().timeZone, now)}</span>
        </div>
        <div className="z">
          <span className="num">{F.utcClock(now)}</span>
          <span className="lbl">UTC · {new Date(now).toISOString().slice(0, 10)}</span>
        </div>
        {zones.map((z) => (
          <div className="z" key={z}>
            <span className="num">{F.clock(now, z)}</span>
            <span className="lbl">{z.split('/').pop()!.replace(/_/g, ' ')}</span>
          </div>
        ))}
        <span className="grow" />
        <button className="btn sm" onClick={() => go('settings/home')} title="Reorder or hide panels">
          <Icon name="settings" size={12} /> Layout
        </button>
      </div>
      <div className="deck cmd">
        {s.home.filter((h) => h.on && panels[h.id]).map((h) => (
          <div key={h.id} className={SPAN[h.id] ?? ''} id={h.id === 'health' ? 'cmd-health' : undefined}>
            {panels[h.id]()}
          </div>
        ))}
        {!s.home.some((h) => h.on) && <Empty title="All panels are hidden"><button className="btn sm" onClick={() => go('settings/home')}>Configure layout</button></Empty>}
      </div>
      {editing && <PriorityEditor onClose={() => setEditing(false)} />}
      <div className="src" style={{ padding: '0 10px 14px' }}>{HOME_MODULES.length} panels available · build {__BUILD_TIME__.slice(0, 16).replace('T', ' ')}Z</div>
    </div>
  );
}

function Health() {
  const all = useHealth();
  useNow(15_000);
  const active = all.filter((x) => x.get().status !== 'idle' || x.get().data !== undefined);
  return (
    <Panel title="System & data sources" code="SYS" onRefresh={() => void refreshAll()} flush expandable>
      {active.length ? (
        <div className="scroll-x">
          <table className="tbl">
            <thead>
              <tr><th>Feed</th><th>State</th><th className="from-m">Provider</th><th className="r">Last good</th></tr>
            </thead>
            <tbody>
              {active.map((src) => {
                const st = src.get();
                const f = freshness(src, st);
                return (
                  <tr key={src.id} className="click" onClick={() => void src.ensure(true)} title={`${src.note ?? ''}${st.error ? `\nLast error: ${st.error}` : ''}\nTap to refresh`}>
                    <td style={{ whiteSpace: 'normal' }}>{src.label}</td>
                    <td><span className={`fresh ${f.cls}`}><i />{st.status === 'error' && st.data === undefined ? st.error?.slice(0, 28) : f.label}</span></td>
                    <td className="from-m faint" style={{ whiteSpace: 'normal' }}>{src.provider}</td>
                    <td className="r faint">{st.updatedAt ? F.clock(st.updatedAt, undefined, true) : F.DASH}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="No feeds queried yet" />
      )}
      <div className="src" style={{ padding: '6px 10px' }}>Live = fetched this session within its freshness window · Cached = last good copy from this device · Stale = past 3× its window</div>
    </Panel>
  );
}

declare const __BUILD_TIME__: string;
