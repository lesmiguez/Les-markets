import { useEffect, useRef, useState } from 'react';
import './settings.css';
import { useSettings, patchSettings, applyAppearance, HOME_MODULES, DEFAULT_SETTINGS, settings, type ThemeId, type AccentId, type Density, type SavedLocation } from '../../core/settings';
import { MODULES, FIELD_TOOLS } from '../../core/registry';
import { exportAll, importAll, resetAll, uid, idbKeys, idbDel } from '../../core/store';
import { allSources, useHealth, freshness } from '../../core/data';
import { useLocation, startGps, stopGps } from '../../core/location';
import { notifySupported, requestNotify, notify } from '../../core/watch';
import { parseCoordinate, toDD } from '../../core/geo';
import { go } from '../../core/router';
import { geocode, type Place } from '../../sources/weather';
import { Panel, Tabs, Seg, Toggle, Field, NumInput, Icon, ConfirmBtn, toast, downloadFile, Empty } from '../../ui';

const SECTIONS = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'home', label: 'Home layout' },
  { id: 'modules', label: 'Modules' },
  { id: 'locations', label: 'Locations' },
  { id: 'data', label: 'Data & refresh' },
  { id: 'providers', label: 'Data providers' },
  { id: 'notify', label: 'Notifications' },
  { id: 'backup', label: 'Backup' },
  { id: 'about', label: 'About' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

const THEMES: { id: ThemeId; name: string; desc: string; sw: string[] }[] = [
  { id: 'obsidian', name: 'Obsidian', desc: 'Graphite and cyan', sw: ['#06080b', '#151a23', '#4cc2de', '#e2e9f2'] },
  { id: 'phantom', name: 'Phantom', desc: 'Monochromatic tactical', sw: ['#070707', '#191919', '#d4d4cf', '#73736f'] },
  { id: 'signal', name: 'Signal', desc: 'Black and emerald', sw: ['#000000', '#101714', '#35d491', '#dff0e8'] },
];
const ACCENTS: { id: AccentId; label: string; color: string }[] = [
  { id: 'theme', label: 'Theme', color: 'var(--tx2)' },
  { id: 'cyan', label: 'Cyan', color: '#4cc2de' },
  { id: 'blue', label: 'Blue', color: '#5b8dee' },
  { id: 'emerald', label: 'Emerald', color: '#3fcf8e' },
  { id: 'violet', label: 'Violet', color: '#9a8af0' },
];

function Reorder<T extends { id: string }>({ items, render, onChange }: { items: T[]; render: (item: T) => React.ReactNode; onChange: (next: T[]) => void }) {
  const move = (i: number, d: number) => {
    const a = [...items];
    const j = i + d;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    onChange(a);
  };
  return (
    <div className="list">
      {items.map((it, i) => (
        <div className="li" key={it.id}>
          <span className="faint num" style={{ width: 16 }}>{i + 1}</span>
          <span className="grow">{render(it)}</span>
          <button className="ibtn" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><Icon name="chevU" /></button>
          <button className="ibtn" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><Icon name="chevD" /></button>
        </div>
      ))}
    </div>
  );
}

function Appearance() {
  const s = useSettings();
  const set = (p: Parameters<typeof patchSettings>[0]) => (patchSettings(p), applyAppearance());
  return (
    <>
      <Panel title="Theme" code="THM">
        <div className="themes">
          {THEMES.map((t) => (
            <button key={t.id} className={s.theme === t.id ? 'on' : ''} onClick={() => set({ theme: t.id, accent: 'theme' })} aria-pressed={s.theme === t.id}>
              <div className="sw">{t.sw.map((c) => <i key={c} style={{ background: c }} />)}</div>
              <b>{t.name}</b>
              <span>{t.desc}</span>
            </button>
          ))}
        </div>
      </Panel>
      <Panel title="Accent" code="ACC">
        <div className="chips">
          {ACCENTS.map((a) => (
            <button key={a.id} className={`chip ${s.accent === a.id ? 'on' : ''}`} onClick={() => set({ accent: a.id })} aria-pressed={s.accent === a.id}>
              <i style={{ background: a.color }} />
              {a.label}
            </button>
          ))}
        </div>
        <div className="src" style={{ marginTop: 8 }}>“Theme” uses the accent each theme was designed with.</div>
      </Panel>
      <Panel title="Interface" code="UI">
        <div className="col" style={{ gap: 14 }}>
          <Field label="Density"><Seg value={s.density} onChange={(v: Density) => set({ density: v })} options={['compact', 'standard', 'comfortable']} /></Field>
          <Field label="Units"><Seg value={s.units} onChange={(v) => patchSettings({ units: v })} options={[{ v: 'imperial', l: 'Imperial' }, { v: 'metric', l: 'Metric' }]} /></Field>
          <Field label="Clock"><Seg value={s.hour12 ? '12' : '24'} onChange={(v) => patchSettings({ hour12: v === '12' })} options={[{ v: '24', l: '24-hour' }, { v: '12', l: '12-hour' }]} /></Field>
          <Toggle checked={s.motion} onChange={(v) => set({ motion: v })} label="Ambient motion (radar sweep, transitions)" />
        </div>
      </Panel>
    </>
  );
}

function Home() {
  const s = useSettings();
  return (
    <>
      <Panel title="Command Center panels" code="HOM" flush>
        <Reorder
          items={s.home}
          onChange={(home) => patchSettings({ home })}
          render={(h) => <Toggle checked={h.on} onChange={(on) => patchSettings({ home: s.home.map((x) => (x.id === h.id ? { ...x, on } : x)) })} label={HOME_MODULES.find((m) => m.id === h.id)?.label ?? h.id} />}
        />
      </Panel>
      <Panel title="Favorite tools" code="FAV">
        <div className="chips">
          {FIELD_TOOLS.map((t) => {
            const on = s.favorites.includes(t.id);
            return (
              <button key={t.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => patchSettings({ favorites: on ? s.favorites.filter((x) => x !== t.id) : [...s.favorites, t.id] })}>
                {t.label}
              </button>
            );
          })}
        </div>
      </Panel>
      <div className="row"><button className="btn" onClick={() => go('command')}>View Command Center</button><span className="src">Priority indicators are edited from their panel.</span></div>
    </>
  );
}

function Modules() {
  const s = useSettings();
  const ordered = [...MODULES].sort((a, b) => (s.navOrder.indexOf(a.id) < 0 ? 99 : s.navOrder.indexOf(a.id)) - (s.navOrder.indexOf(b.id) < 0 ? 99 : s.navOrder.indexOf(b.id)));
  return (
    <Panel title="Modules & navigation order" code="MOD" flush>
      <Reorder
        items={ordered}
        onChange={(next) => patchSettings({ navOrder: next.map((m) => m.id) })}
        render={(m) => (
          <div className="row">
            <Icon name={m.icon} className="ac" />
            <span className="grow">
              <div className="t">{m.label}</div>
              <div className="m">{m.blurb}</div>
            </span>
            {m.core ? <span className="tag">core</span> : <Toggle checked={s.modules[m.id] !== false} onChange={(on) => patchSettings({ modules: { ...s.modules, [m.id]: on } })} label={<span className="sr">Enable {m.label}</span>} />}
          </div>
        )}
      />
      <div className="src" style={{ padding: '8px 10px' }}>The first four enabled modules fill the phone navigation bar; the rest open from Deck. Alt+1…0 switches modules on a keyboard.</div>
    </Panel>
  );
}

function Locations() {
  const s = useSettings();
  const { gps } = useLocation();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const add = (l: Omit<SavedLocation, 'id'>) => {
    patchSettings({ locations: [...s.locations, { ...l, id: uid() }] });
    setHits(null);
    setQ('');
    toast(`Saved ${l.name}`);
  };
  const search = async () => {
    setErr('');
    if (!q.trim()) return;
    try {
      const c = parseCoordinate(q);
      return add({ name: toDD(c.lat, c.lon, 3), lat: c.lat, lon: c.lon });
    } catch {
      /* not a coordinate: search by name */
    }
    setBusy(true);
    try {
      const r = await geocode(q.trim());
      setHits(r);
    } catch (e: any) {
      setErr(`Place search unavailable (${e.message}). Enter coordinates instead, e.g. 30.6485, -91.1565`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Panel title="Active position" code="LOC">
        <div className="col" style={{ gap: 10 }}>
          <button className={`opt ${s.activeLocation === 'gps' ? 'on' : ''}`} onClick={() => (patchSettings({ activeLocation: 'gps' }), startGps())}>
            <Icon name="locate" />
            <span className="grow">
              <div className="t">Device GPS</div>
              <div className="m">{gps.status === 'tracking' ? 'Tracking' : gps.status === 'denied' ? 'Permission denied — falls back to the first saved location' : gps.status === 'prompting' ? 'Waiting for permission / fix' : gps.status === 'unavailable' ? 'Not supported by this browser' : 'Requests permission; falls back to the first saved location'}</div>
            </span>
            {s.activeLocation === 'gps' && <Icon name="check" className="ac" />}
          </button>
          {s.locations.map((l, i) => (
            <div key={l.id} className={`opt ${s.activeLocation === l.id ? 'on' : ''}`}>
              <button className="row grow" style={{ textAlign: 'left' }} onClick={() => (patchSettings({ activeLocation: l.id }), stopGps())}>
                <Icon name="pin" />
                <span className="grow">
                  <div className="t">{l.name}{i === 0 && <span className="tag" style={{ marginLeft: 6 }}>fallback</span>}</div>
                  <div className="m num">{toDD(l.lat, l.lon, 4)}</div>
                </span>
                {s.activeLocation === l.id && <Icon name="check" className="ac" />}
              </button>
              {i > 0 && <button className="ibtn" title="Make fallback" aria-label={`Make ${l.name} the fallback`} onClick={() => patchSettings({ locations: [l, ...s.locations.filter((x) => x.id !== l.id)] })}><Icon name="chevU" /></button>}
              {s.locations.length > 1 && <button className="ibtn" aria-label={`Delete ${l.name}`} onClick={() => patchSettings({ locations: s.locations.filter((x) => x.id !== l.id), activeLocation: s.activeLocation === l.id ? 'gps' : s.activeLocation })}><Icon name="trash" /></button>}
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="Add location" code="ADD">
        <div className="row">
          <input className="inp" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void search()} placeholder="City name, or coordinates (DD, DMS, MGRS…)" aria-label="Place or coordinates" />
          <button className="btn pri" onClick={() => void search()} disabled={busy}>{busy ? '…' : 'Find'}</button>
        </div>
        {err && <div className="note warn" style={{ marginTop: 8 }}>{err}</div>}
        {hits && (hits.length ? (
          <div className="list" style={{ marginTop: 8, border: '1px solid var(--line)' }}>
            {hits.map((h) => (
              <button className="li" key={`${h.lat}${h.lon}`} onClick={() => add({ name: `${h.name}${h.admin ? ', ' + h.admin : ''}`, lat: h.lat, lon: h.lon })}>
                <span className="grow"><div className="t">{h.name}{h.admin ? `, ${h.admin}` : ''} <span className="faint">{h.country}</span></div><div className="m num">{toDD(h.lat, h.lon, 4)}</div></span>
                <Icon name="plus" />
              </button>
            ))}
          </div>
        ) : <Empty title="No places found" />)}
        <div className="src" style={{ marginTop: 8 }}>Place search: Open-Meteo Geocoding (GeoNames). Coordinates are parsed on-device.</div>
      </Panel>
    </>
  );
}

function Data() {
  const s = useSettings();
  const sources = useHealth();
  const fmt = (ms: number) => (ms >= 3600_000 ? `${+(ms / 3600_000).toFixed(1)} h` : ms >= 60_000 ? `${+(ms / 60_000).toFixed(1)} min` : `${Math.round(ms / 1000)} s`);
  return (
    <>
      <Panel title="Refresh policy" code="RFR">
        <div className="col" style={{ gap: 14 }}>
          <Toggle checked={s.autoRefresh} onChange={(v) => patchSettings({ autoRefresh: v })} label="Refresh on-screen feeds automatically" />
          <Field label="Refresh cadence" hint="Scales every feed's interval. Feeds with provider rate limits never refresh faster than their base interval allows.">
            <Seg value={String(s.refreshScale)} onChange={(v) => patchSettings({ refreshScale: +v })} options={[{ v: '1', l: 'Standard' }, { v: '2', l: 'Relaxed ×2' }, { v: '4', l: 'Data saver ×4' }]} />
          </Field>
        </div>
        <div className="src" style={{ marginTop: 10 }}>Feeds refresh only while their panel is on screen and the app is visible. Nothing is polled in the background.</div>
      </Panel>
      <Panel title="Feed intervals" code="TTL" flush>
        <div className="scroll-x">
          <table className="tbl">
            <thead><tr><th>Feed</th><th>Class</th><th className="r">Base</th><th className="r">Effective</th><th>State</th></tr></thead>
            <tbody>
              {sources.filter((x) => !/candles|history/.test(x.id)).map((src) => (
                <tr key={src.id}>
                  <td style={{ whiteSpace: 'normal' }}>{src.label}<div className="faint">{src.provider}</div></td>
                  <td>{src.kind}</td>
                  <td className="r">{fmt(src.ttl)}</td>
                  <td className="r">{fmt(src.ttl * s.refreshScale)}</td>
                  <td>{src.get().status === 'idle' && src.get().data === undefined ? <span className="faint">not loaded</span> : freshness(src, src.get()).label}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

function Providers() {
  const s = useSettings();
  const [show, setShow] = useState(false);
  return (
    <>
      <Panel title="Equity market data" code="KEY">
        <div className="note ac" style={{ marginBottom: 10 }}>
          Stock quotes are not available from any keyless public source a browser can read. Add your own free key and requests go straight from this device to the provider. Keys are stored only in this browser’s local storage and are excluded from nothing you export — remove them before sharing a backup.
        </div>
        <div className="col" style={{ gap: 12 }}>
          <Field label="Provider"><Seg value={s.equityProvider} onChange={(v) => patchSettings({ equityProvider: v })} options={[{ v: 'none', l: 'None' }, { v: 'finnhub', l: 'Finnhub' }, { v: 'twelvedata', l: 'Twelve Data' }]} /></Field>
          <Field label="Finnhub API key" hint="Real-time US quotes and the earnings calendar. finnhub.io → free tier, 60 calls/min.">
            <input className="inp" type={show ? 'text' : 'password'} autoComplete="off" value={s.keys.finnhub} onChange={(e) => patchSettings({ keys: { ...s.keys, finnhub: e.target.value.trim() } })} placeholder="not set" />
          </Field>
          <Field label="Twelve Data API key" hint="Delayed quotes (8 symbols/min on the free tier) and daily price history for charts. twelvedata.com.">
            <input className="inp" type={show ? 'text' : 'password'} autoComplete="off" value={s.keys.twelvedata} onChange={(e) => patchSettings({ keys: { ...s.keys, twelvedata: e.target.value.trim() } })} placeholder="not set" />
          </Field>
          <Toggle checked={show} onChange={setShow} label="Show keys" />
        </div>
        <div className="src" style={{ marginTop: 8 }}>These integrations follow each provider’s documented API but could not be exercised without a key during the build — treat them as unverified until you add one.</div>
      </Panel>
      <Panel title="Gateway (optional backend)" code="GTW">
        <Field label="Gateway base URL" hint="Leave empty to use the snapshot published with the app. When set, the market snapshot is read from {gateway}/markets.json. This is also the reserved integration point for Starlink dish telemetry, Meshtastic bridges and other sources a browser cannot reach.">
          <input className="inp" value={s.gatewayUrl} onChange={(e) => patchSettings({ gatewayUrl: e.target.value.trim() })} placeholder="https://your-gateway.example" inputMode="url" />
        </Field>
      </Panel>
      <Panel title="Assistant backend (optional)" code="AI">
        <Field label="Assistant endpoint" hint='POST {"messages":[{role,content}],"context":{…}} → {"reply":"…"}. Put the model API key on that server, never here. Without an endpoint the assistant panel only routes keywords to console commands.'>
          <input className="inp" value={s.aiEndpoint} onChange={(e) => patchSettings({ aiEndpoint: e.target.value.trim() })} placeholder="https://your-backend.example/assist" inputMode="url" />
        </Field>
      </Panel>
    </>
  );
}

function Notify() {
  const s = useSettings();
  const [perm, setPerm] = useState(() => (notifySupported() ? Notification.permission : 'unsupported'));
  const n = s.notify;
  const set = (p: Partial<typeof n>) => patchSettings({ notify: { ...n, ...p } });
  return (
    <Panel title="Notifications" code="NTF">
      {perm === 'unsupported' ? (
        <div className="note warn">This browser does not support notifications. On iOS, install NEXUS to the home screen first.</div>
      ) : (
        <div className="col" style={{ gap: 14 }}>
          <div className="row between">
            <span>Permission: <b className={perm === 'granted' ? 'ok' : perm === 'denied' ? 'crit' : 'warn'}>{perm}</b></span>
            {perm === 'default' && <button className="btn pri sm" onClick={async () => setPerm(await requestNotify())}>Request permission</button>}
            {perm === 'granted' && <button className="btn sm" onClick={() => notify('NEXUS test', 'Notifications are working.', 'test')}>Send test</button>}
          </div>
          {perm === 'denied' && <div className="note warn">Notifications are blocked for this site. Re-enable them in the browser’s site settings.</div>}
          <Toggle checked={n.enabled} onChange={async (v) => { if (v && perm !== 'granted') setPerm(await requestNotify()); set({ enabled: v }); }} label="Enable alert notifications" />
          <Toggle checked={n.weather} onChange={(v) => set({ weather: v })} label="Severe / Extreme NWS alerts for my location" />
          <Field label="Earthquakes at or above magnitude"><NumInput value={n.quakeMag} step={0.1} min={4.5} max={9} onChange={(v) => v !== null && set({ quakeMag: v })} /></Field>
          <Field label="Geomagnetic activity at or above Kp"><NumInput value={n.kp} step={1} min={4} max={9} onChange={(v) => v !== null && set({ kp: v })} /></Field>
        </div>
      )}
      <div className="note" style={{ marginTop: 12 }}>
        Alerts are checked while NEXUS is open. A browser app cannot monitor feeds while fully closed without a push server; that is a prepared extension point (see README → Extension points).
      </div>
    </Panel>
  );
}

function Backup() {
  const file = useRef<HTMLInputElement>(null);
  const [usage, setUsage] = useState<string>('');
  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => e.usage !== undefined && setUsage(`${(e.usage / 1048576).toFixed(1)} MB used${e.quota ? ` of ${(e.quota / 1073741824).toFixed(1)} GB available` : ''}`));
  }, []);
  const doExport = (withKeys: boolean) => {
    const data = exportAll() as any;
    if (!withKeys && data.settings) data.settings = { ...data.settings, keys: { finnhub: '', twelvedata: '' } };
    downloadFile(`nexus-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'nexus', version: 1, exported: new Date().toISOString(), data }, null, 2));
    toast(withKeys ? 'Backup exported (includes API keys)' : 'Backup exported');
  };
  const doImport = async (f: File) => {
    try {
      const j = JSON.parse(await f.text());
      if (j?.app !== 'nexus' || typeof j.data !== 'object') throw new Error('Not a NEXUS backup file');
      const done = importAll(j.data);
      applyAppearance();
      toast(`Imported ${done.length} data sets`);
    } catch (e: any) {
      toast(`Import failed: ${e.message}`, true);
    }
  };
  const clearCache = async () => {
    const keys = await idbKeys('nexus:cache:');
    await Promise.all(keys.map(idbDel));
    toast(`Cleared ${keys.length} cached feeds`);
  };
  return (
    <>
      <Panel title="Export & import" code="BAK">
        <div className="col" style={{ gap: 10 }}>
          <div className="row wrap">
            <button className="btn pri" onClick={() => doExport(false)}><Icon name="download" size={13} /> Export backup</button>
            <button className="btn" onClick={() => doExport(true)}>Export with API keys</button>
            <button className="btn" onClick={() => file.current?.click()}><Icon name="upload" size={13} /> Import backup</button>
            <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void doImport(f); e.target.value = ''; }} />
          </div>
          <div className="src">A backup holds settings, watchlists, waypoints, notes, inventory, checklists, saved calculations, reference library, equipment, the knowledge graph, network history and console history. Importing replaces the matching data sets on this device.</div>
        </div>
      </Panel>
      <Panel title="Storage" code="STO">
        <dl className="kv" style={{ marginBottom: 10 }}>
          <dt>This origin</dt><dd>{usage || 'estimate unavailable'}</dd>
          <dt>Where</dt><dd>IndexedDB + localStorage on this device only</dd>
        </dl>
        <div className="row wrap">
          <button className="btn sm" onClick={() => void clearCache()}>Clear cached feed data</button>
          <button className="btn sm" onClick={() => void navigator.storage?.persist?.().then((ok) => toast(ok ? 'Storage marked persistent' : 'Browser declined persistent storage'))}>Request persistent storage</button>
          <ConfirmBtn onConfirm={() => { patchSettings({ ...DEFAULT_SETTINGS }); applyAppearance(); toast('Settings reset'); }}>Reset settings</ConfirmBtn>
          <ConfirmBtn onConfirm={() => { resetAll(); applyAppearance(); toast('All local data erased'); }}>Erase all local data</ConfirmBtn>
        </div>
      </Panel>
    </>
  );
}

function About() {
  const [sw, setSw] = useState('checking');
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return setSw('not supported');
    void navigator.serviceWorker.getRegistration().then((r) => setSw(r?.active ? 'active — app shell available offline' : import.meta.env.DEV ? 'disabled in development' : 'not yet installed'));
  }, []);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;
  const seen = new Map<string, string>();
  for (const s of allSources()) if (!seen.has(s.provider)) seen.set(s.provider, s.home);
  return (
    <>
      <Panel title="NEXUS" code="SYS">
        <dl className="kv">
          <dt>Build</dt><dd>{__BUILD_TIME__.replace('T', ' ').slice(0, 16)}Z</dd>
          <dt>Offline shell</dt><dd>{sw}</dd>
          <dt>Installed</dt><dd>{standalone ? 'yes — running standalone' : 'no — running in a browser tab'}</dd>
          <dt>Settings</dt><dd>{(JSON.stringify(settings.get()).length / 1024).toFixed(1)} KB</dd>
        </dl>
      </Panel>
      <Panel title="Install on your phone" code="PWA">
        <ol className="steps">
          <li><b>Android (Chrome / Samsung Internet)</b> — open the menu and choose <i>Install app</i> or <i>Add to Home screen</i>.</li>
          <li><b>iPhone / iPad (Safari)</b> — tap Share, then <i>Add to Home Screen</i>.</li>
          <li><b>Desktop (Chrome / Edge)</b> — use the install icon in the address bar.</li>
        </ol>
        <div className="src">Installed, NEXUS opens fullscreen and the interface, field tools and last-known data work without a connection.</div>
      </Panel>
      <Panel title="Data sources" code="SRC" flush>
        <div className="list">
          {[...seen].map(([name, url]) => (
            <a className="li" key={name} href={url} target="_blank" rel="noreferrer"><span className="grow t">{name}</span><Icon name="ext" size={13} className="faint" /></a>
          ))}
        </div>
        <div className="src" style={{ padding: '8px 10px' }}>World geometry: Natural Earth via world-atlas. Orbital propagation: SGP4 (satellite.js). Sun and moon: computed on-device.</div>
      </Panel>
      <Panel title="Known limits" code="LIM">
        <ul className="steps">
          <li>Equity quotes, earnings and price history need your own provider key.</li>
          <li>Indices, yields, commodities and macro series are end-of-day values from a scheduled snapshot, not real-time.</li>
          <li>Starlink dish telemetry, Meshtastic radios and maritime AIS cannot be reached from a browser without a bridge; those are extension points.</li>
          <li>NWS alerts and forecasts cover the United States only.</li>
          <li>Notifications fire only while the app is open.</li>
        </ul>
      </Panel>
    </>
  );
}

declare const __BUILD_TIME__: string;

export default function Settings({ sub }: { sub: string }) {
  const id = (SECTIONS.find((x) => x.id === sub)?.id ?? 'appearance') as SectionId;
  const body = { appearance: <Appearance />, home: <Home />, modules: <Modules />, locations: <Locations />, data: <Data />, providers: <Providers />, notify: <Notify />, backup: <Backup />, about: <About /> }[id];
  return (
    <div className="cfg">
      <Tabs value={id} tabs={SECTIONS} onChange={(v) => go(`settings/${v}`, true)} />
      <nav className="cfg-nav" aria-label="Configuration sections">
        {SECTIONS.map((x) => (
          <button key={x.id} className={x.id === id ? 'on' : ''} onClick={() => go(`settings/${x.id}`, true)}>{x.label}</button>
        ))}
      </nav>
      <div className="cfg-body stack">{body}</div>
    </div>
  );
}
