import { useEffect, useState, type ComponentType } from 'react';
import './field.css';
import { FIELD_TOOLS } from '../../core/registry';
import { go } from '../../core/router';
import { patchSettings, useSettings } from '../../core/settings';
import { createStore, useStore } from '../../core/store';
import { calcs, checklists, inventory, library, notes, waypoints } from '../../core/userdata';
import { Icon, useSize } from '../../ui';
import { Bearing, Compass, Coords, Position, Waypoints } from './nav';
import { Checklists, Inventory, Library, Notes } from './record';
import { Battery, Fuel, Los, Power, Solar, Time, Units } from './calc';
import { CodecTool, HashTool, PasswordTool, QrMake, QrScan, SubnetCalc } from './datatools';
import { Combine, Decibel, Divider, Filters, Resistor, Wire } from './ee';
import { BankSim, Generator, Inverter } from './powerlab';
import { Atmos, Crosswind, FlightFuel, WindTri } from './avi';
import { Compare, Dates, Planner, Shadow } from './misc';
import { BUILTIN_CHECKLISTS, BUILTIN_LIBRARY } from './data';

const TOOLS: Record<string, ComponentType> = {
  compass: Compass, position: Position, coords: Coords, bearing: Bearing, waypoints: Waypoints, shadow: Shadow,
  notes: Notes, inventory: Inventory, checklists: Checklists, library: Library, compare: Compare,
  battery: Battery, power: Power, solar: Solar, fuel: Fuel, generator: Generator, banksim: BankSim, inverter: Inverter,
  los: Los, units: Units, time: Time, planner: Planner, dates: Dates,
  subnet: SubnetCalc, codec: CodecTool, hash: HashTool, password: PasswordTool, qr: QrMake, qrscan: QrScan,
  resistor: Resistor, divider: Divider, filters: Filters, combine: Combine, wire: Wire, decibel: Decibel,
  atmos: Atmos, crosswind: Crosswind, flightfuel: FlightFuel, windtri: WindTri,
};
const GROUPS = ['Navigate', 'Record', 'Power', 'Compute', 'Data & security', 'Electronics', 'Aviation'];
type Tool = (typeof FIELD_TOOLS)[number];

/** Extra words the launcher search matches, beyond each tool's label and group. */
const KEYWORDS: Record<string, string> = {
  compass: 'heading north magnetic', position: 'gps location altitude', coords: 'mgrs utm dms latitude longitude maidenhead', bearing: 'distance azimuth range',
  waypoints: 'places pins saved', shadow: 'sun azimuth stick north solar', notes: 'log journal', inventory: 'gear kit packing weight', checklists: 'prep list', library: 'reference manual',
  compare: 'versus side by side gear radios', battery: 'runtime amp hours ah', power: 'ohm watts volts amps', solar: 'panel charge', fuel: 'runtime gallons litres',
  generator: 'genset load surge starting watts runtime', banksim: 'battery solar simulation 24 72 hours state of charge off grid', inverter: 'ac dc efficiency draw amps',
  los: 'horizon antenna height', units: 'convert metric imperial', time: 'utc zulu epoch unix zones', planner: 'meeting time zones schedule overlap', dates: 'days between countdown add subtract week julian',
  subnet: 'ip ipv4 ipv6 cidr netmask vlsm network hosts', codec: 'base64 hex url html binary rot13 morse jwt token decode', hash: 'sha sha256 sha1 sha512 hmac crc32 checksum file verify digest',
  password: 'passphrase diceware random uuid bytes entropy secret', qr: 'qr code wifi contact vcard link generate', qrscan: 'scan camera barcode read',
  resistor: 'ohm bands color colour code tolerance', divider: 'voltage divider led resistor current', filters: 'rc rl lc cutoff reactance resonance capacitor inductor time constant',
  combine: 'series parallel resistors capacitors inductors', wire: 'awg gauge ampacity voltage drop cable', decibel: 'db dbm watts gain loss ratio',
  atmos: 'density altitude pressure true airspeed tas isa', crosswind: 'runway headwind tailwind component', flightfuel: 'endurance range reserve top of descent tod', windtri: 'great circle heading groundspeed wind correction course',
};
const recent = createStore<string[]>('field-recent', []);

function Launcher({ active, rail }: { active: string; rail: boolean }) {
  const s = useSettings();
  const counts: Record<string, number> = {
    waypoints: useStore(waypoints).length,
    notes: useStore(notes).length,
    inventory: useStore(inventory).length,
    checklists: BUILTIN_CHECKLISTS.length + useStore(checklists).custom.length,
    library: BUILTIN_LIBRARY.length + useStore(library).length,
  };
  const saved = useStore(calcs);
  const rec = useStore(recent);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const byId = (id: string) => FIELD_TOOLS.find((t) => t.id === id);
  const favs = s.favorites.map(byId).filter((t): t is Tool => !!t);
  const recents = rec.map(byId).filter((t): t is Tool => !!t && !s.favorites.includes(t.id)).slice(0, rail ? 4 : 6);
  const toggleFav = (id: string) => patchSettings({ favorites: s.favorites.includes(id) ? s.favorites.filter((f) => f !== id) : [...s.favorites, id] });
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length
    ? FIELD_TOOLS.map((t) => {
        const hay = `${t.label} ${t.id} ${KEYWORDS[t.id] ?? ''} ${t.group}`.toLowerCase();
        const parts = hay.split(/[^a-z0-9]+/);
        // Whole word beats start-of-word beats anywhere; every search word must match somewhere.
        const score = words.reduce((sum, w) => (sum < 0 || !hay.includes(w) ? -1 : sum + (parts.includes(w) ? 3 : parts.some((x) => x.startsWith(w)) ? 2 : 1)), 0);
        return { t, score };
      }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.t)
    : [];

  const tile = (t: Tool, key: string) => {
    const fav = s.favorites.includes(t.id);
    const c = counts[t.id] ?? saved.filter((x) => x.tool === t.id).length;
    return (
      <div className={`fld-tile ${active === t.id ? 'on' : ''}`} key={key}>
        <button className="fld-tile-main" onClick={() => go(`field/${t.id}`)} aria-current={active === t.id ? 'page' : undefined}>
          <Icon name={t.icon} size={rail ? 15 : 18} />
          <span className="trunc">{t.label}</span>
          {c > 0 && <span className="fld-count num">{c}</span>}
        </button>
        <button className={`fld-star ${fav ? 'on' : ''}`} onClick={() => toggleFav(t.id)} aria-pressed={fav} aria-label={`${fav ? 'Remove' : 'Add'} ${t.label} ${fav ? 'from' : 'to'} favourites`} title={fav ? 'Remove from favourites' : 'Add to favourites'}>
          <Icon name="star" size={14} />
        </button>
      </div>
    );
  };

  return (
    <nav className={`fld-launch ${rail ? 'rail' : ''}`} aria-label="Field tools">
      <div className="fld-search">
        <Icon name="search" size={14} />
        <input className="inp" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${FIELD_TOOLS.length} tools…`} aria-label="Search field tools"
          onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) { go(`field/${hits[0].id}`); setQ(''); } else if (e.key === 'Escape') setQ(''); }} />
        {q && <button className="ibtn" onClick={() => setQ('')} aria-label="Clear search"><Icon name="close" /></button>}
      </div>
      {words.length ? (
        <div className="fld-group">
          <div className="lbl">{hits.length} match{hits.length === 1 ? '' : 'es'}</div>
          {hits.length ? <div className="fld-tiles">{hits.map((t) => tile(t, `q-${t.id}`))}</div> : <div className="fld-hint">No tool matches “{q}”. Try a broader word, such as “ip”, “battery” or “time”.</div>}
        </div>
      ) : (
        <>
          <div className="fld-group">
            <div className="lbl">Favourites</div>
            {favs.length ? <div className="fld-tiles">{favs.map((t) => tile(t, `f-${t.id}`))}</div> : <div className="fld-hint">Star a tool to pin it here.</div>}
          </div>
          {recents.length > 0 && (
            <div className="fld-group">
              <div className="lbl">Recent</div>
              {rail
                ? <div className="fld-tiles">{recents.map((t) => tile(t, `r-${t.id}`))}</div>
                : <div className="fld-recent">{recents.map((t) => <button key={t.id} onClick={() => go(`field/${t.id}`)}><Icon name={t.icon} size={13} /> {t.label}</button>)}</div>}
            </div>
          )}
          {GROUPS.map((g) => {
            const list = FIELD_TOOLS.filter((t) => t.group === g);
            if (!rail) return (
              <div className="fld-group" key={g}>
                <div className="lbl">{g}<span className="fld-n num">{list.length}</span></div>
                <div className="fld-tiles">{list.map((t) => tile(t, t.id))}</div>
              </div>
            );
            const isOpen = open[g] ?? (!active || list.some((t) => t.id === active));
            return (
              <div className="fld-group" key={g}>
                <button className="fld-fold" onClick={() => setOpen((p) => ({ ...p, [g]: !isOpen }))} aria-expanded={isOpen}>
                  <Icon name={isOpen ? 'chevD' : 'chevR'} size={12} /><span>{g}</span><i /><span className="num">{list.length}</span>
                </button>
                {isOpen && <div className="fld-tiles">{list.map((t) => tile(t, t.id))}</div>}
              </div>
            );
          })}
        </>
      )}
      <div className="fld-hint">All field tools run on this device and work offline. Records are stored locally in this browser.</div>
    </nav>
  );
}

export default function FieldModule({ sub }: { sub: string }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const id = sub.split('/')[0];
  const tool = FIELD_TOOLS.find((t) => t.id === id);
  const View = tool ? TOOLS[tool.id] : undefined;
  const wide = size.w >= 760;
  const unknown = !!id && !tool;
  useEffect(() => {
    if (tool) recent.set((p) => (p[0] === tool.id ? p : [tool.id, ...p.filter((x) => x !== tool.id)].slice(0, 8)));
  }, [tool]);

  const body = View && tool ? (
    <section className="fld-tool" aria-label={tool.label}>
      {!wide && (
        <header className="fld-head">
          <button className="btn" onClick={() => go('field')} aria-label="Back to field tools">
            <Icon name="chevL" size={13} /> Tools
          </button>
          <span className="fld-head-t trunc">
            <Icon name={tool.icon} size={14} /> {tool.label}
          </span>
        </header>
      )}
      <View key={tool.id} />
    </section>
  ) : null;

  return (
    <div className={`fld ${wide ? 'wide' : ''}`} ref={ref}>
      {wide ? (
        <>
          <Launcher active={id} rail />
          <div className="fld-main">
            {body ?? (
              <div className="state fld-pick">
                <b>{unknown ? `Unknown tool “${id}”` : 'Field operations'}</b>
                Select a tool from the list.
              </div>
            )}
          </div>
        </>
      ) : (
        body ?? (
          <>
            {unknown && <div className="note warn fld-unknown">Unknown tool “{id}”. Choose one below.</div>}
            <Launcher active="" rail={false} />
          </>
        )
      )}
    </div>
  );
}
