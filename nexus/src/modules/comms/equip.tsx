import { useMemo, useState } from 'react';
import { equipment, type EquipKind, type Equipment } from '../../core/userdata';
import { uid, useStore } from '../../core/store';
import { useSource } from '../../core/data';
import { publicIp, useLink } from '../../sources/net';
import { ConfirmBtn, Empty, Icon, Panel, Sheet, toast, useSize } from '../../ui';

interface KindDef {
  id: EquipKind;
  label: string;
  icon: string;
  tier: 1 | 2 | 3 | 4;
  fields: [key: string, label: string, placeholder: string][];
}

export const KINDS: KindDef[] = [
  { id: 'uplink-starlink', label: 'Starlink uplink', icon: 'sat', tier: 1, fields: [['model', 'Dish model', 'Standard / Mini / HP'], ['plan', 'Service plan', 'Roam'], ['power', 'Power draw', '25–40 W'], ['mount', 'Mounting', 'Tripod']] },
  { id: 'uplink-cellular', label: 'Cellular uplink', icon: 'wifi', tier: 1, fields: [['carrier', 'Carrier', ''], ['device', 'Modem / hotspot', ''], ['bands', 'Bands', 'n41, n71'], ['antenna', 'External antenna', '']] },
  { id: 'uplink-isp', label: 'Fixed ISP uplink', icon: 'link', tier: 1, fields: [['provider', 'Provider', ''], ['medium', 'Medium', 'Fiber / cable / DSL'], ['speed', 'Plan speed', '']] },
  { id: 'router', label: 'Router / gateway', icon: 'cpu', tier: 2, fields: [['model', 'Model', ''], ['lan', 'LAN subnet', '192.168.1.0/24'], ['ssid', 'SSID', ''], ['failover', 'Failover', 'WAN1 → WAN2']] },
  { id: 'cyberdeck', label: 'Cyberdeck hardware', icon: 'terminal', tier: 3, fields: [['compute', 'Compute', 'Raspberry Pi 5'], ['os', 'OS', ''], ['battery', 'Battery', ''], ['interfaces', 'Interfaces', 'USB, GPIO, RTL-SDR']] },
  { id: 'device', label: 'Other device', icon: 'box', tier: 3, fields: [['model', 'Model', ''], ['role', 'Role', '']] },
  { id: 'meshtastic', label: 'Meshtastic node', icon: 'comms', tier: 4, fields: [['longName', 'Long name', ''], ['shortName', 'Short name', '4 chars'], ['nodeId', 'Node ID', '!a1b2c3d4'], ['role', 'Role', 'CLIENT / ROUTER / TRACKER'], ['region', 'Region', 'US'], ['preset', 'Modem preset', 'LONG_FAST'], ['channel', 'Primary channel', 'LongFast'], ['slot', 'Frequency slot', '20'], ['hardware', 'Hardware model', 'Heltec V3 / T-Beam / RAK4631'], ['firmware', 'Firmware', '']] },
  { id: 'radio-gmrs', label: 'GMRS radio', icon: 'radio', tier: 4, fields: [['callsign', 'Callsign', 'WRxx000'], ['model', 'Model', ''], ['channels', 'Channels / frequencies', 'Ch 20, 462.675'], ['tone', 'CTCSS / DCS', '141.3 Hz'], ['power', 'Power', '5 W'], ['antenna', 'Antenna', '']] },
  { id: 'radio-ham', label: 'Amateur radio', icon: 'radio', tier: 4, fields: [['callsign', 'Callsign', ''], ['model', 'Model', ''], ['bands', 'Bands', '2 m / 70 cm'], ['frequencies', 'Frequencies / repeaters', '146.520 simplex'], ['tone', 'CTCSS / DCS', ''], ['power', 'Power', '50 W'], ['antenna', 'Antenna', '']] },
  { id: 'radio-other', label: 'Other radio', icon: 'radio', tier: 4, fields: [['service', 'Service', 'MURS / CB / marine'], ['model', 'Model', ''], ['frequencies', 'Frequencies', ''], ['power', 'Power', '']] },
  { id: 'sdr', label: 'SDR receiver', icon: 'cpu', tier: 4, fields: [['model', 'Model', 'RTL-SDR v4'], ['range', 'Tuning range', '24–1766 MHz'], ['software', 'Software', 'SDR++'], ['antenna', 'Antenna', '']] },
  { id: 'other', label: 'Other', icon: 'more', tier: 4, fields: [] },
];
export const kindOf = (k: EquipKind) => KINDS.find((x) => x.id === k) ?? KINDS[KINDS.length - 1];
const SELF = 'self';

function Editor({ item, onClose }: { item: Equipment; onClose: () => void }) {
  const all = useStore(equipment);
  const [d, setD] = useState<Equipment>(item);
  const [custom, setCustom] = useState('');
  const kd = kindOf(d.kind);
  const isNew = !all.some((e) => e.id === item.id);
  const preset = new Set(kd.fields.map((f) => f[0]));
  const extra = Object.keys(d.fields).filter((k) => !preset.has(k));
  const setField = (k: string, v: string) => setD((p) => ({ ...p, fields: { ...p.fields, [k]: v } }));
  const save = () => {
    if (!d.name.trim()) return toast('Give the equipment a name', true);
    const clean: Equipment = { ...d, name: d.name.trim(), fields: Object.fromEntries(Object.entries(d.fields).filter(([, v]) => v.trim() !== '')) };
    equipment.set((p) => (isNew ? [...p, clean] : p.map((e) => (e.id === clean.id ? clean : e))));
    toast(isNew ? 'Equipment added' : 'Equipment saved');
    onClose();
  };
  const others = [{ id: SELF, name: 'This device' }, ...all.filter((e) => e.id !== d.id)];
  return (
    <Sheet title={isNew ? 'Add equipment' : 'Edit equipment'} onClose={onClose} actions={<button className="btn sm pri" onClick={save}>Save</button>}>
      <div className="col">
        <div className="fields">
          <label className="field"><span>Name</span><input className="inp" value={d.name} autoFocus={isNew} placeholder="e.g. Base node" onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
          <label className="field"><span>Type</span>
            <select className="sel" value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as EquipKind })}>
              {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
          </label>
        </div>
        {kd.fields.length > 0 && (
          <div className="fields">
            {kd.fields.map(([k, label, ph]) => (
              <label className="field" key={k}><span>{label}</span><input className="inp" value={d.fields[k] ?? ''} placeholder={ph} onChange={(e) => setField(k, e.target.value)} /></label>
            ))}
          </div>
        )}
        {extra.map((k) => (
          <div className="row" key={k}>
            <label className="field grow"><span>{k}</span><input className="inp" value={d.fields[k]} onChange={(e) => setField(k, e.target.value)} /></label>
            <button className="ibtn" style={{ alignSelf: 'flex-end' }} aria-label={`Remove ${k}`} onClick={() => setD((p) => { const f = { ...p.fields }; delete f[k]; return { ...p, fields: f }; })}><Icon name="close" /></button>
          </div>
        ))}
        <div className="row">
          <input className="inp" value={custom} placeholder="Add custom attribute (e.g. serial, IP, key slot)" aria-label="Custom attribute name" onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && custom.trim()) { setField(custom.trim(), d.fields[custom.trim()] ?? ' '); setCustom(''); } }} />
          <button className="btn" disabled={!custom.trim()} onClick={() => { setField(custom.trim(), d.fields[custom.trim()] ?? ' '); setCustom(''); }}>Add</button>
        </div>
        <label className="field"><span>Notes</span><textarea className="ta" value={d.notes} placeholder="Programming notes, location, maintenance…" onChange={(e) => setD({ ...d, notes: e.target.value })} /></label>
        <div>
          <div className="lbl" style={{ marginBottom: 6 }}>Connects to</div>
          <div className="chips">
            {others.map((o) => {
              const on = d.links.includes(o.id);
              return <button key={o.id} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setD((p) => ({ ...p, links: on ? p.links.filter((x) => x !== o.id) : [...p.links, o.id] }))}>{o.name}</button>;
            })}
          </div>
          <div className="src" style={{ marginTop: 4 }}>Links are drawn in the topology view. Unlinked gear is attached by a dashed, inferred line.</div>
        </div>
        {!isNew && <div className="row between"><span className="src">Stored on this device only.</span><ConfirmBtn onConfirm={() => { equipment.set((p) => p.filter((e) => e.id !== d.id).map((e) => ({ ...e, links: e.links.filter((l) => l !== d.id) }))); onClose(); }}>Delete</ConfirmBtn></div>}
      </div>
    </Sheet>
  );
}

export const blank = (kind: EquipKind = 'meshtastic'): Equipment => ({ id: uid(), name: '', kind, notes: '', fields: {}, links: [] });

function Capabilities() {
  const bt = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  const serial = typeof navigator !== 'undefined' && 'serial' in navigator;
  const usb = typeof navigator !== 'undefined' && 'usb' in navigator;
  const row = (label: string, ok: boolean) => (<><dt>{label}</dt><dd className={ok ? 'ok' : 'faint'}>{ok ? 'available in this browser' : 'not available'}</dd></>);
  return (
    <Panel title="Hardware interfaces" code="COM-E2" className="m6 l4">
      <div className="col">
        <dl className="kv">
          {row('Web Bluetooth', bt)}
          {row('Web Serial', serial)}
          {row('WebUSB', usb)}
          <dt>Secure context</dt><dd className={window.isSecureContext ? 'ok' : 'warn'}>{window.isSecureContext ? 'yes' : 'no — required for device APIs'}</dd>
        </dl>
        <div className="note">
          Capability detection only. NEXUS does not open a connection to any radio in this build: Meshtastic profiles here are records you enter by hand. Live node lists, telemetry and messaging over BLE or serial are a prepared extension point (the Meshtastic protobuf client would attach to these profiles), not an implemented feature.
        </div>
        <div className="src">Web Bluetooth and Web Serial exist in Chromium browsers on Android, ChromeOS and desktop; not in Safari or Firefox.</div>
      </div>
    </Panel>
  );
}

export function EquipmentTab() {
  const list = useStore(equipment);
  const [edit, setEdit] = useState<Equipment | null>(null);
  const [kind, setKind] = useState<EquipKind>('meshtastic');
  const groups = KINDS.map((k) => ({ k, items: list.filter((e) => e.kind === k.id) })).filter((g) => g.items.length);
  return (
    <div className="deck">
      <Panel title="Equipment profiles" code="COM-E1" className="m6 l8" flush actions={<span className="num faint" style={{ fontSize: 10 }}>{list.length}</span>}>
        <div className="pad row" style={{ borderBottom: '1px solid var(--line)' }}>
          <select className="sel" value={kind} aria-label="Equipment type" onChange={(e) => setKind(e.target.value as EquipKind)}>
            {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
          <button className="btn pri" onClick={() => setEdit(blank(kind))}><Icon name="plus" size={13} />Add</button>
        </div>
        {!list.length && <Empty title="No equipment configured">Add your uplinks, routers, mesh nodes and radios. Profiles feed the topology view and stay on this device.</Empty>}
        {groups.map(({ k, items }) => (
          <div key={k.id}>
            <div className="lbl cm-group">{k.label} · {items.length}</div>
            <div className="list">
              {items.map((e) => {
                const summary = k.fields.map(([key]) => e.fields[key]).filter(Boolean).slice(0, 4).join(' · ');
                return (
                  <button className="li" key={e.id} onClick={() => setEdit(e)}>
                    <Icon name={k.icon} className="faint" />
                    <div className="grow">
                      <div className="t trunc">{e.name}</div>
                      <div className="m trunc">{summary || e.notes || 'No attributes recorded'}</div>
                    </div>
                    {e.links.length > 0 && <span className="tag">{e.links.length} link{e.links.length > 1 ? 's' : ''}</span>}
                    <Icon name="chevR" className="faint" />
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </Panel>
      <Capabilities />
      {edit && <Editor item={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

// ── Topology ─────────────────────────────────────────────────

interface TNode {
  id: string;
  name: string;
  sub: string;
  icon: string;
  tier: number;
  state: 'ok' | 'down' | 'unknown';
  x: number;
  y: number;
}
interface TEdge {
  a: string;
  b: string;
  inferred: boolean;
}

export function TopologyTab({ onAdd }: { onAdd: () => void }) {
  const list = useStore(equipment);
  const link = useLink();
  const ip = useSource(publicIp);
  const [ref, size] = useSize<HTMLDivElement>();
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<Equipment | null>(null);

  const { nodes, edges, height } = useMemo(() => {
    const w = Math.max(280, size.w);
    const raw: Omit<TNode, 'x' | 'y'>[] = [
      { id: 'net', name: 'Internet', sub: link.online && ip.data ? 'reachable' : link.online ? 'not verified' : 'unreachable', icon: 'intel', tier: 0, state: link.online && ip.data && !ip.cached ? 'ok' : link.online ? 'unknown' : 'down' },
      ...list.map((e) => ({ id: e.id, name: e.name, sub: kindOf(e.kind).label, icon: kindOf(e.kind).icon, tier: kindOf(e.kind).tier, state: 'unknown' as const })),
      { id: SELF, name: 'This device', sub: link.online ? `online${link.effectiveType ? ' · ' + link.effectiveType : ''}` : 'offline', icon: 'terminal', tier: 3, state: link.online ? 'ok' : 'down' },
    ];
    const ids = new Set(raw.map((n) => n.id));
    const tierOf = new Map(raw.map((n) => [n.id, n.tier]));
    const seen = new Set<string>();
    const es: TEdge[] = [];
    const add = (a: string, b: string, inferred: boolean) => {
      const k = [a, b].sort().join('|');
      if (a === b || seen.has(k) || !ids.has(a) || !ids.has(b)) return;
      seen.add(k);
      es.push({ a, b, inferred });
    };
    for (const e of list) for (const l of e.links) add(e.id, l, false);
    const linkedToTier = (id: string, tiers: number[]) => es.some((x) => (x.a === id && tiers.includes(tierOf.get(x.b)!)) || (x.b === id && tiers.includes(tierOf.get(x.a)!)));
    const up = raw.filter((n) => n.tier === 1), rt = raw.filter((n) => n.tier === 2);
    for (const u of up) add('net', u.id, true);
    if (!up.length) (rt.length ? rt : [{ id: SELF }]).forEach((n) => add('net', n.id, true));
    for (const u of up) if (!linkedToTier(u.id, [2, 3])) (rt.length ? rt : [{ id: SELF }]).forEach((n) => add(u.id, n.id, true));
    for (const r of rt) if (!linkedToTier(r.id, [3])) add(r.id, SELF, true);
    for (const n of raw) if ((n.tier === 4 || (n.tier === 3 && n.id !== SELF)) && !es.some((x) => x.a === n.id || x.b === n.id)) add(SELF, n.id, true);

    const tiers = [0, 1, 2, 3, 4].map((t) => raw.filter((n) => n.tier === t)).filter((t) => t.length);
    const perRow = Math.max(1, Math.floor(w / 118));
    let y = 44;
    const out: TNode[] = [];
    for (const t of tiers) {
      // "This device" sits in the middle of its tier.
      const sorted = [...t].sort((a, b) => (a.id === SELF ? -1 : b.id === SELF ? 1 : 0));
      if (sorted[0]?.id === SELF && sorted.length > 2) sorted.splice(Math.floor(sorted.length / 2), 0, sorted.shift()!);
      for (let i = 0; i < sorted.length; i += perRow) {
        const row = sorted.slice(i, i + perRow);
        row.forEach((n, j) => out.push({ ...n, x: (w * (j + 1)) / (row.length + 1), y }));
        y += 92;
      }
      y += 6;
    }
    return { nodes: out, edges: es, height: y - 30 };
  }, [list, size.w, link.online, link.effectiveType, ip.data, ip.cached]);

  const pos = new Map(nodes.map((n) => [n.id, n]));
  const picked = sel ? pos.get(sel) : undefined;
  const eq = list.find((e) => e.id === sel);
  const colour = (s: TNode['state']) => (s === 'ok' ? 'var(--ok)' : s === 'down' ? 'var(--crit)' : 'var(--tx2)');

  return (
    <div className="deck">
      <Panel title="Network topology" code="COM-T1" className="m6 l8" expandable flush>
        <div ref={ref} className="cm-topo">
          {size.w > 0 && (
            <svg width={size.w} height={height} role="img" aria-label="Topology of configured communications equipment">
              {edges.map((e) => {
                const a = pos.get(e.a)!, b = pos.get(e.b)!;
                const hot = sel === e.a || sel === e.b;
                const my = (a.y + b.y) / 2;
                return <path key={e.a + e.b} d={`M${a.x},${a.y}C${a.x},${my} ${b.x},${my} ${b.x},${b.y}`} fill="none" stroke={hot ? 'var(--ac)' : 'var(--line3)'} strokeWidth={hot ? 1.5 : 1} strokeDasharray={e.inferred ? '3 4' : undefined} />;
              })}
              {nodes.map((n) => (
                <g key={n.id} transform={`translate(${n.x},${n.y})`} className="cm-node" role="button" tabIndex={0} aria-label={`${n.name}, ${n.sub}`} onClick={() => setSel(n.id === sel ? null : n.id)} onKeyDown={(e) => e.key === 'Enter' && setSel(n.id)}>
                  <rect x={-52} y={-24} width={104} height={48} rx={2} fill="var(--bg2)" stroke={n.id === sel ? 'var(--ac)' : n.id === SELF ? 'var(--line3)' : 'var(--line2)'} strokeDasharray={n.state === 'unknown' && n.id !== 'net' ? '2 2' : undefined} />
                  <circle cx={-42} cy={-14} r={3} fill={n.state === 'unknown' ? 'none' : colour(n.state)} stroke={colour(n.state)} />
                  <text y={-4} textAnchor="middle" className="cm-nn">{n.name.length > 15 ? n.name.slice(0, 14) + '…' : n.name}</text>
                  <text y={11} textAnchor="middle" className="cm-ns">{n.sub.length > 19 ? n.sub.slice(0, 18) + '…' : n.sub}</text>
                </g>
              ))}
            </svg>
          )}
        </div>
        <div className="pad col">
          <div className="legend">
            <span style={{ color: 'var(--ok)' }}><i />measured online</span>
            <span style={{ color: 'var(--crit)' }}><i />offline</span>
            <span style={{ color: 'var(--tx2)' }}><i />configured · state unknown</span>
            <span style={{ color: 'var(--line3)' }}><i style={{ background: 'none', borderTop: '1px dashed currentColor' }} />inferred link</span>
          </div>
          {!list.length && (
            <div className="row wrap between">
              <span className="src">Only this device and the internet are shown. Add your uplinks, routers, mesh nodes and radios to build the map.</span>
              <button className="btn sm pri" onClick={onAdd}><Icon name="plus" size={12} />Add equipment</button>
            </div>
          )}
          <div className="src">NEXUS can verify only this browser’s own link. Every other node is a record you configured — its live state is unknown until a hardware bridge is connected.</div>
        </div>
      </Panel>
      <Panel title={picked ? picked.name : 'Node detail'} code="COM-T2" className="m6 l4">
        {!picked && <Empty title="Select a node">Tap a node in the topology to see its profile.</Empty>}
        {picked?.id === 'net' && (
          <dl className="kv">
            <dt>State</dt><dd className={picked.state === 'ok' ? 'ok' : picked.state === 'down' ? 'crit' : ''}>{picked.sub}</dd>
            <dt>Evidence</dt><dd>{ip.data && !ip.cached ? `echo service answered · ${ip.data.ip}` : link.online ? 'device reports online; no echo yet' : 'device reports offline'}</dd>
          </dl>
        )}
        {picked?.id === SELF && (
          <dl className="kv">
            <dt>Link</dt><dd className={link.online ? 'ok' : 'crit'}>{link.online ? 'online' : 'offline'}</dd>
            <dt>Effective type</dt><dd>{link.effectiveType ?? 'not exposed'}</dd>
            <dt>Downlink est.</dt><dd>{link.downlink !== undefined ? `${link.downlink} Mbps` : 'not exposed'}</dd>
            <dt>Public address</dt><dd>{ip.data?.ip ?? '—'}</dd>
            <dt>Platform</dt><dd>{(navigator as any).userAgentData?.platform ?? navigator.platform ?? '—'}</dd>
          </dl>
        )}
        {eq && (
          <div className="col">
            <dl className="kv">
              <dt>Type</dt><dd>{kindOf(eq.kind).label}</dd>
              <dt>Live state</dt><dd className="faint">unknown — no hardware bridge</dd>
              {Object.entries(eq.fields).map(([k, v]) => (<span key={k} style={{ display: 'contents' }}><dt>{kindOf(eq.kind).fields.find((f) => f[0] === k)?.[1] ?? k}</dt><dd>{v}</dd></span>))}
              <dt>Links</dt><dd>{eq.links.map((l) => (l === SELF ? 'This device' : list.find((e) => e.id === l)?.name)).filter(Boolean).join(', ') || 'none configured'}</dd>
            </dl>
            {eq.notes && <div className="note">{eq.notes}</div>}
            <button className="btn sm" onClick={() => setEdit(eq)}><Icon name="edit" size={12} />Edit profile</button>
          </div>
        )}
      </Panel>
      {edit && <Editor item={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
