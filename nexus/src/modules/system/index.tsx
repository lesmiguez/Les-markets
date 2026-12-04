import { useEffect, useMemo, useRef, useState } from 'react';
import './system.css';
import { go } from '../../core/router';
import { useActivity, getCounters, sessionStart, type Activity, type ActivityKind } from '../../core/activity';
import { useHealth, freshness, refreshAll } from '../../core/data';
import { exportAll } from '../../core/store';
import { useStore } from '../../core/store';
import { recents, bookmarks, openDossier } from '../../core/dossier';
import { useLocation } from '../../core/location';
import * as F from '../../core/format';
import { useLink } from '../../sources/net';
import { Panel, Tabs, Stat, Icon, Empty, useNow, useSize, copyText, toast, reducedMotion } from '../../ui';
import { palette } from '../../core/settings';
import { useBriefing } from './useBriefing';
import { BriefLine } from './BriefLine';

const TABS = [
  { id: 'briefing', label: 'Briefing' },
  { id: 'activity', label: 'Activity' },
  { id: 'sources', label: 'Sources' },
  { id: 'device', label: 'Device' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const LEVEL = ['', 'blue', 'warn', 'crit'];

function Briefing() {
  const b = useBriefing();
  const [basis, setBasis] = useState(false);
  const sections = ['Changes', 'Here', 'Planet', 'Space', 'Markets', 'Sky'] as const;
  const text = () => [`NEXUS BRIEFING ${F.stamp(b.now)}`, ...sections.flatMap((s) => { const li = b.items.filter((x) => x.section === s); return li.length ? [``, s.toUpperCase(), ...li.map((x) => `- ${x.text}`)] : []; })].join('\n');
  return (
    <div className="deck sys">
      <Panel title="Situation" code="BRF" className="m6 l12" of={b.feeds}>
        <div className={`brief-head ${LEVEL[b.head.level]}`}>
          <b>{b.head.text}</b>
          <span>{b.loaded} of {b.feeds.length} feeds in · {b.pending ? `${b.pending} still loading` : 'complete'} · built on this device by fixed rules, no AI</span>
        </div>
        <div className="row wrap" style={{ gap: 6, marginTop: 10 }}>
          <button className="btn pri sm" onClick={() => (b.markRead(), toast('Marked as read — next time you will see what changed'))}><Icon name="check" size={12} /> Mark as read</button>
          <button className="btn sm" onClick={() => setBasis((v) => !v)} aria-pressed={basis}>{basis ? 'Hide' : 'Show'} basis</button>
          <button className="btn sm" onClick={() => void copyText(text()).then(() => toast('Briefing copied'))}><Icon name="copy" size={12} /> Copy</button>
          <button className="btn sm" onClick={() => refreshAll()}><Icon name="refresh" size={12} /> Refresh feeds</button>
        </div>
        <div className="src" style={{ marginTop: 8 }}>{b.prev ? `Last marked read ${F.rel(b.prev.t, b.now)}.` : 'Mark it as read and NEXUS will tell you what changed next time.'}</div>
      </Panel>
      {sections.map((s) => {
        const li = b.items.filter((x) => x.section === s);
        if (!li.length) return null;
        return (
          <Panel key={s} title={s === 'Changes' ? 'Since you last looked' : s} code={s.slice(0, 3).toUpperCase()} className={s === 'Changes' ? 'm6 l12' : 'm3 l4'} flush>
            <div className="brief-list">{li.map((it) => <BriefLine key={it.id} it={it} showBasis={basis} />)}</div>
          </Panel>
        );
      })}
    </div>
  );
}

const KIND_COLOR: Record<ActivityKind, string> = { fetch: 'ok', error: 'crit', nav: 'ac', save: 'vio', system: 'tx2', sensor: 'blue', user: 'ac' };

/** Real request activity over the last 10 minutes: one tick per event, height = duration. */
function Pulse({ log }: { log: Activity[] }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const cv = useRef<HTMLCanvasElement>(null);
  const now = useNow(reducedMotion() ? 5000 : 1000);
  useEffect(() => {
    const c = cv.current;
    if (!c || !size.w) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const W = size.w, Hh = 96;
    c.width = W * dpr; c.height = Hh * dpr;
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const p = palette();
    g.clearRect(0, 0, W, Hh);
    const span = 10 * 60_000;
    g.strokeStyle = p.line; g.lineWidth = 1; g.font = '9px JetBrains Mono, monospace'; g.fillStyle = p.tx3;
    for (let m = 0; m <= 10; m += 2) {
      const x = W - (m * 60_000 / span) * W;
      g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, Hh - 12); g.stroke();
      g.fillText(m ? `-${m}m` : 'now', Math.max(2, Math.min(W - 22, x - 10)), Hh - 2);
    }
    g.beginPath(); g.moveTo(0, Hh - 12.5); g.lineTo(W, Hh - 12.5); g.stroke();
    for (const a of log) {
      const age = now - a.t;
      if (age > span) break;
      const x = W - (age / span) * W;
      const col = a.kind === 'error' ? p.crit : a.kind === 'fetch' ? p.ok : a.kind === 'save' ? p.vio : p.ac;
      if (a.kind === 'fetch' || a.kind === 'error') {
        const h = Math.max(6, Math.min(Hh - 18, Math.log10(Math.max(10, a.ms ?? 400)) / 4 * (Hh - 18)));
        g.strokeStyle = col; g.globalAlpha = Math.max(0.35, 1 - age / span); g.lineWidth = 2;
        g.beginPath(); g.moveTo(x, Hh - 13); g.lineTo(x, Hh - 13 - h); g.stroke();
      } else {
        g.fillStyle = col; g.globalAlpha = Math.max(0.35, 1 - age / span);
        g.fillRect(x - 1.5, Hh - 11, 3, 3);
      }
    }
    g.globalAlpha = 1;
  }, [log, now, size.w]);
  return <div ref={ref} className="pulse"><canvas ref={cv} style={{ width: '100%', height: 96 }} role="img" aria-label="Request activity over the last ten minutes" /></div>;
}

function ActivityTab() {
  const log = useActivity();
  const now = useNow(1000);
  const [kind, setKind] = useState<ActivityKind | 'all'>('all');
  const c = getCounters();
  const shown = kind === 'all' ? log : log.filter((a) => a.kind === kind);
  const fetches = log.filter((a) => a.kind === 'fetch' && a.ms !== undefined);
  const med = fetches.length ? [...fetches].map((a) => a.ms!).sort((x, y) => x - y)[Math.floor(fetches.length / 2)] : null;
  return (
    <div className="deck sys">
      <Panel title="Request activity — last 10 minutes" code="ACT" className="m6 l8">
        <Pulse log={log} />
        <div className="legend" style={{ marginTop: 6 }}>
          <span><i style={{ background: 'var(--ok)' }} />data received (height = time taken)</span>
          <span><i style={{ background: 'var(--crit)' }} />failed request</span>
          <span><i style={{ background: 'var(--ac)' }} />your actions</span>
        </div>
        <div className="src" style={{ marginTop: 6 }}>Every mark is something this app actually did. Nothing is animated for effect.</div>
      </Panel>
      <Panel title="Session" code="SES" className="m6 l4">
        <div className="stats">
          <Stat label="Uptime" value={F.duration(now - sessionStart)} />
          <Stat label="Requests" value={c.fetches} sub={`${c.errors} failed`} tone={c.errors ? 'warn' : undefined} />
          <Stat label="Median reply" value={med === null ? F.DASH : Math.round(med)} unit={med === null ? undefined : 'ms'} />
          <Stat label="Screens opened" value={c.navs} />
        </div>
      </Panel>
      <Panel title="Event log" code="LOG" className="m6 l12" flush actions={<button className="btn sm" onClick={() => void copyText(log.map((a) => `${new Date(a.t).toISOString()} ${a.kind} ${a.subject} ${a.text}`).join('\n')).then(() => toast('Log copied'))}>Copy</button>}>
        <div className="chips" style={{ padding: '8px 10px' }}>
          {(['all', 'fetch', 'error', 'nav', 'user', 'save'] as const).map((k) => (
            <button key={k} className={`chip ${kind === k ? 'on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{k === 'fetch' ? 'data' : k === 'nav' ? 'screens' : k === 'user' ? 'opened' : k === 'save' ? 'saved' : k === 'error' ? 'errors' : 'all'}</button>
          ))}
        </div>
        {shown.length ? (
          <div className="log" role="log">
            {shown.slice(0, 200).map((a) => (
              <div key={a.id} className="log-li">
                <span className="num faint">{F.clock(a.t, undefined, true)}</span>
                <i className={`dot ${KIND_COLOR[a.kind]}`} />
                <span className="grow">{a.text}</span>
                {a.ms !== undefined && <span className="num faint">{a.ms} ms</span>}
              </div>
            ))}
          </div>
        ) : <Empty title="Nothing logged yet" />}
      </Panel>
    </div>
  );
}

function Sources() {
  const sources = useHealth();
  const log = useActivity();
  useNow(5000);
  const lastMs = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of log) if (a.kind === 'fetch' && a.ms !== undefined && !m.has(a.subject)) m.set(a.subject, a.ms);
    return m;
  }, [log]);
  const active = sources.filter((s) => s.get().status !== 'idle' || s.get().data !== undefined);
  const idle = sources.length - active.length;
  return (
    <div className="deck sys">
      <Panel title="Data sources" code="SRC" className="m6 l12" flush actions={<button className="btn sm" onClick={() => refreshAll()}><Icon name="refresh" size={12} /> Refresh all</button>}>
        <div className="scroll-x">
          <table className="tbl">
            <thead><tr><th>Source</th><th>State</th><th>Last success</th><th className="r">Reply</th><th>Next check</th><th /></tr></thead>
            <tbody>
              {active.map((s) => {
                const st = s.get();
                const f = freshness(s, st);
                return (
                  <tr key={s.id}>
                    <td style={{ whiteSpace: 'normal', minWidth: 150 }}>{s.label}<div className="faint">{s.provider}</div>{st.status === 'error' && <div className="crit" style={{ whiteSpace: 'normal' }}>{st.error}</div>}</td>
                    <td><span className={`fresh ${f.cls}`}><i />{f.label}</span></td>
                    <td className="num">{st.updatedAt ? F.rel(st.updatedAt) : F.DASH}</td>
                    <td className="r num">{lastMs.has(s.id) ? `${lastMs.get(s.id)} ms` : F.DASH}</td>
                    <td className="num">{st.status === 'error' && st.nextRetry > Date.now() ? `retry ${F.countdown(st.nextRetry)}` : s.watchers() ? (st.updatedAt ? F.countdown(st.updatedAt + s.ttl) : 'now') : 'when opened'}</td>
                    <td><button className="ibtn" aria-label={`Refresh ${s.label}`} onClick={() => void s.ensure(true)}><Icon name="refresh" size={13} /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="src" style={{ padding: '8px 10px' }}>{idle} more source{idle === 1 ? '' : 's'} not used yet this session. A source is only contacted while a screen that needs it is open.</div>
      </Panel>
    </div>
  );
}

interface Cap { name: string; ok: boolean | 'ask'; note: string }
function capabilities(): Cap[] {
  const n = navigator as any;
  let gl = false;
  try { gl = !!document.createElement('canvas').getContext('webgl'); } catch { /* none */ }
  return [
    { name: 'Works offline (service worker)', ok: 'serviceWorker' in navigator, note: 'App shell and last data kept on the device' },
    { name: 'Location', ok: 'geolocation' in navigator ? 'ask' : false, note: 'Asks permission the first time' },
    { name: 'Compass / motion sensors', ok: 'DeviceOrientationEvent' in window ? 'ask' : false, note: 'Phones only; iPhone asks permission' },
    { name: '3D graphics (WebGL)', ok: gl, note: 'Used by the globe' },
    { name: 'Notifications', ok: 'Notification' in window ? 'ask' : false, note: 'Only while NEXUS is open' },
    { name: 'Camera barcode scanning', ok: 'BarcodeDetector' in window, note: 'QR scanner; not in every browser' },
    { name: 'Secure random and hashing', ok: !!globalThis.crypto?.subtle, note: 'Password generator, hashes' },
    { name: 'Connection details', ok: !!n.connection, note: 'Chromium browsers only' },
    { name: 'Battery level', ok: 'getBattery' in navigator, note: 'Chromium browsers only' },
    { name: 'Bluetooth radios', ok: 'bluetooth' in navigator, note: 'Detected only; no radio link is implemented' },
    { name: 'Share sheet', ok: 'share' in navigator, note: 'Send text to other apps' },
  ];
}

function Device() {
  const [est, setEst] = useState<{ usage?: number; quota?: number }>({});
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [caches_, setCaches] = useState<number | null>(null);
  const [bat, setBat] = useState<{ level: number; charging: boolean } | null>(null);
  const link = useLink();
  const { loc, gps } = useLocation();
  const rec = useStore(recents);
  const bms = useStore(bookmarks);
  const sizes = useMemo(() => Object.entries(exportAll() as Record<string, unknown>).map(([k, v]) => ({ k, bytes: JSON.stringify(v ?? null).length, n: Array.isArray(v) ? v.length : null })).sort((a, b) => b.bytes - a.bytes), []);
  useEffect(() => {
    void navigator.storage?.estimate?.().then(setEst);
    void navigator.storage?.persisted?.().then(setPersisted);
    void (async () => { try { let n = 0; for (const k of await caches.keys()) n += (await (await caches.open(k)).keys()).length; setCaches(n); } catch { setCaches(null); } })();
    let b: any; const upd = () => b && setBat({ level: b.level, charging: b.charging });
    void (navigator as any).getBattery?.().then((x: any) => { b = x; upd(); x.addEventListener('levelchange', upd); x.addEventListener('chargingchange', upd); });
    return () => { b?.removeEventListener('levelchange', upd); b?.removeEventListener('chargingchange', upd); };
  }, []);
  const max = Math.max(1, ...sizes.map((s) => s.bytes));
  const mb = (b?: number) => (b === undefined ? F.DASH : b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1048576).toFixed(1)} MB`);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;
  return (
    <div className="deck sys">
      <Panel title="This device" code="DEV" className="m3 l4">
        <dl className="kv">
          <dt>Installed</dt><dd>{standalone ? 'yes, running as an app' : 'no, running in a browser tab'}</dd>
          <dt>Connection</dt><dd>{link.online ? `online${link.effectiveType ? ` · ${link.effectiveType}` : ''}` : 'offline'}</dd>
          <dt>Position</dt><dd>{loc.source === 'gps' ? `GPS ±${Math.round(loc.accuracy ?? 0)} m` : `saved: ${loc.name}`}{gps.status === 'denied' ? ' (GPS denied)' : ''}</dd>
          <dt>Battery</dt><dd>{bat ? `${Math.round(bat.level * 100)}%${bat.charging ? ' · charging' : ''}` : 'not reported by this browser'}</dd>
          <dt>Screen</dt><dd className="num">{window.innerWidth}×{window.innerHeight} @{devicePixelRatio}x</dd>
          <dt>Processor threads</dt><dd className="num">{navigator.hardwareConcurrency ?? F.DASH}</dd>
        </dl>
      </Panel>
      <Panel title="Storage on this device" code="STO" className="m3 l4">
        <div className="stats">
          <Stat label="Used" value={mb(est.usage)} sub={est.quota ? `of ${mb(est.quota)} allowed` : undefined} />
          <Stat label="Offline files" value={caches_ ?? F.DASH} sub={persisted === null ? undefined : persisted ? 'protected from cleanup' : 'browser may clear if space is low'} />
        </div>
        <div className="bars">
          {sizes.slice(0, 9).map((s) => (
            <div key={s.k} className="bar-row">
              <span>{s.k}{s.n !== null ? ` · ${s.n}` : ''}</span>
              <i><b style={{ width: `${Math.max(2, (s.bytes / max) * 100)}%` }} /></i>
              <span className="num">{s.bytes > 10240 ? `${(s.bytes / 1024).toFixed(0)} KB` : `${s.bytes} B`}</span>
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 8 }}><button className="btn sm" onClick={() => go('settings/backup')}>Backup and storage settings</button></div>
      </Panel>
      <Panel title="What this browser can do" code="CAP" className="m6 l4" flush>
        <div className="list">
          {capabilities().map((c) => (
            <div className="li" key={c.name}>
              <i className={`dot ${c.ok === true ? 'ok' : c.ok === 'ask' ? 'blue' : 'faint'}`} />
              <span className="grow"><div className="t">{c.name}</div><div className="m">{c.note}</div></span>
              <span className={`tag ${c.ok === true ? 'ok' : ''}`}>{c.ok === true ? 'available' : c.ok === 'ask' ? 'on request' : 'not available'}</span>
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="Recently opened" code="REC" className="m6 l12" flush>
        {rec.length ? (
          <div className="list">
            {rec.slice(0, 12).map((r) => (
              <button className="li" key={`${r.kind}${r.id}`} onClick={() => openDossier(r)}>
                <span className="tag">{r.kind}</span>
                <span className="grow trunc">{r.title}</span>
                <span className="num faint">{F.rel(r.openedAt)}</span>
              </button>
            ))}
          </div>
        ) : <Empty title="Nothing opened yet">Tap an earthquake, alert or satellite anywhere in NEXUS and it will be listed here.</Empty>}
        <div className="src" style={{ padding: '8px 10px' }}>{bms.length} bookmark{bms.length === 1 ? '' : 's'} saved.</div>
      </Panel>
    </div>
  );
}

export default function System({ sub }: { sub: string }) {
  const id = (TABS.find((t) => t.id === sub)?.id ?? 'briefing') as TabId;
  return (
    <div>
      <Tabs value={id} tabs={TABS} onChange={(v) => go(`system/${v}`, true)} />
      {id === 'briefing' && <Briefing />}
      {id === 'activity' && <ActivityTab />}
      {id === 'sources' && <Sources />}
      {id === 'device' && <Device />}
    </div>
  );
}
