import type { ComponentType } from 'react';
import './field.css';
import { FIELD_TOOLS } from '../../core/registry';
import { go } from '../../core/router';
import { patchSettings, useSettings } from '../../core/settings';
import { useStore } from '../../core/store';
import { calcs, checklists, inventory, library, notes, waypoints } from '../../core/userdata';
import { Icon, useSize } from '../../ui';
import { Bearing, Compass, Coords, Position, Waypoints } from './nav';
import { Checklists, Inventory, Library, Notes } from './record';
import { Battery, Fuel, Los, Power, Solar, Time, Units } from './calc';
import { BUILTIN_CHECKLISTS, BUILTIN_LIBRARY } from './data';

const TOOLS: Record<string, ComponentType> = {
  compass: Compass, position: Position, coords: Coords, bearing: Bearing, waypoints: Waypoints,
  notes: Notes, inventory: Inventory, checklists: Checklists, library: Library,
  battery: Battery, power: Power, solar: Solar, fuel: Fuel,
  los: Los, units: Units, time: Time,
};
const GROUPS = ['Navigate', 'Record', 'Power', 'Compute'];
type Tool = (typeof FIELD_TOOLS)[number];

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
  const favs = s.favorites.map((id) => FIELD_TOOLS.find((t) => t.id === id)).filter((t): t is Tool => !!t);
  const toggleFav = (id: string) => patchSettings({ favorites: s.favorites.includes(id) ? s.favorites.filter((f) => f !== id) : [...s.favorites, id] });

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
      <div className="fld-group">
        <div className="lbl">Favourites</div>
        {favs.length ? <div className="fld-tiles">{favs.map((t) => tile(t, `f-${t.id}`))}</div> : <div className="fld-hint">Star a tool to pin it here.</div>}
      </div>
      {GROUPS.map((g) => (
        <div className="fld-group" key={g}>
          <div className="lbl">{g}</div>
          <div className="fld-tiles">{FIELD_TOOLS.filter((t) => t.group === g).map((t) => tile(t, t.id))}</div>
        </div>
      ))}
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
