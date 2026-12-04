import { useMemo, useState } from 'react';
import { useStore, uid } from '../../core/store';
import { checklists, inventory, library, notes, type Checklist, type InventoryItem, type LibraryEntry, type Note } from '../../core/userdata';
import { go } from '../../core/router';
import { rel } from '../../core/format';
import { ConfirmBtn, Empty, Field, Icon, NumInput, Panel, Sheet, copyText, downloadFile, toast } from '../../ui';
import { BUILTIN_CHECKLISTS, BUILTIN_LIBRARY, INVENTORY_CATEGORIES } from './data';
import { n, useImperial } from './shared';

const DAY = 86_400_000;

// ── Notes ────────────────────────────────────────────────────

const parseTags = (s: string) => [...new Set(s.split(/[,\s]+/).map((t) => t.replace(/^#/, '').trim().toLowerCase()).filter(Boolean))];

export function Notes() {
  const all = useStore(notes);
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('');
  const cur = all.find((x) => x.id === sel);

  const tags = useMemo(() => [...new Set(all.flatMap((x) => x.tags))].sort(), [all]);
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return all
      .filter((x) => (!tag || x.tags.includes(tag)) && (!k || `${x.title}\n${x.body}\n${x.tags.join(' ')}`.toLowerCase().includes(k)))
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated);
  }, [all, q, tag]);

  const create = () => {
    const note: Note = { id: uid(), title: '', body: '', tags: tag ? [tag] : [], created: Date.now(), updated: Date.now() };
    notes.set((p) => [note, ...p]);
    setSel(note.id);
  };
  const patch = (id: string, c: Partial<Note>) => notes.set((p) => p.map((x) => (x.id === id ? { ...x, ...c, updated: Date.now() } : x)));

  if (cur) return <NoteEditor key={cur.id} note={cur} patch={(c) => patch(cur.id, c)} close={() => setSel(null)} remove={() => (notes.set((p) => p.filter((x) => x.id !== cur.id)), setSel(null))} />;

  return (
    <Panel title="Notes" code={`${all.length}`} flush>
      <div className="fld-toolbar">
        <input className="inp grow" type="search" placeholder="Search notes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search notes" />
        <button className="btn pri" onClick={create}>
          <Icon name="plus" size={13} /> New
        </button>
      </div>
      {tags.length > 0 && (
        <div className="chips fld-chips">
          <button className={`chip ${tag === '' ? 'on' : ''}`} onClick={() => setTag('')}>All</button>
          {tags.map((t) => (
            <button key={t} className={`chip ${tag === t ? 'on' : ''}`} onClick={() => setTag(tag === t ? '' : t)}>#{t}</button>
          ))}
        </div>
      )}
      {shown.length === 0 ? (
        <Empty title={all.length ? 'No matching notes' : 'No notes yet'}>{all.length ? 'Change the search or tag filter.' : 'Notes are stored on this device only and work offline.'}</Empty>
      ) : (
        <div className="list">
          {shown.map((x) => (
            <button className="li" key={x.id} onClick={() => setSel(x.id)}>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="t trunc">
                  {x.pinned && <Icon name="pin" size={12} className="ac" />} {x.title || 'Untitled'}
                </div>
                <div className="m trunc">{x.body.replace(/\s+/g, ' ').slice(0, 120) || 'Empty'}</div>
                <div className="m">
                  {rel(x.updated)}
                  {x.tags.map((t) => <span key={t} className="tag fld-tag">#{t}</span>)}
                </div>
              </div>
              <Icon name="chevR" size={14} className="dim" />
            </button>
          ))}
        </div>
      )}
    </Panel>
  );
}

function NoteEditor({ note, patch, close, remove }: { note: Note; patch: (c: Partial<Note>) => void; close: () => void; remove: () => void }) {
  const [tagText, setTagText] = useState(note.tags.join(' '));
  return (
    <Panel
      title="Note"
      code={`saved ${rel(note.updated)}`}
      actions={
        <button className={`ibtn ${note.pinned ? 'on' : ''}`} onClick={() => patch({ pinned: !note.pinned })} aria-label={note.pinned ? 'Unpin note' : 'Pin note'} aria-pressed={!!note.pinned} title="Pin">
          <Icon name="pin" />
        </button>
      }
    >
      <div className="col fld-gap">
        <input className="inp fld-title" placeholder="Title" value={note.title} onChange={(e) => patch({ title: e.target.value })} aria-label="Note title" autoFocus={!note.title && !note.body} />
        <textarea className="ta fld-body" placeholder="Write here. Changes save automatically." value={note.body} onChange={(e) => patch({ body: e.target.value })} aria-label="Note body" />
        <Field label="Tags" hint="Separate with spaces or commas">
          <input className="inp" placeholder="comms route medical" value={tagText} onChange={(e) => (setTagText(e.target.value), patch({ tags: parseTags(e.target.value) }))} autoCapitalize="none" autoCorrect="off" />
        </Field>
        <div className="fld-toolbar foot">
          <button className="btn" onClick={close}>
            <Icon name="chevL" size={13} /> All notes
          </button>
          <button className="btn" onClick={() => copyText(`${note.title}\n\n${note.body}`.trim(), 'Note copied')}>
            <Icon name="copy" size={13} /> Copy
          </button>
          <span className="grow" />
          <ConfirmBtn onConfirm={remove} className="btn danger">Delete</ConfirmBtn>
        </div>
      </div>
    </Panel>
  );
}

// ── Inventory ────────────────────────────────────────────────

const OZ = 28.349523125;
type ExpState = 'expired' | 'soon' | 'ok' | 'none';
export function expiryState(expires: string | undefined, now: number): { state: ExpState; days: number } {
  if (!expires) return { state: 'none', days: 0 };
  const t = Date.parse(`${expires}T00:00:00`);
  if (!Number.isFinite(t)) return { state: 'none', days: 0 };
  // Whole calendar days from today (device local) to the expiry date; the item is good through that date.
  const days = Math.round((t - new Date(now).setHours(0, 0, 0, 0)) / DAY);
  return { state: days < 0 ? 'expired' : days <= 30 ? 'soon' : 'ok', days };
}
const csvCell = (v: unknown) => {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function Inventory() {
  const all = useStore(inventory);
  const imp = useImperial();
  const [cat, setCat] = useState('');
  const [flag, setFlag] = useState<'' | 'unpacked' | 'expiring'>('');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<InventoryItem | 'new' | null>(null);
  const now = Date.now();

  const cats = useMemo(() => [...new Set(all.map((x) => x.category))].sort(), [all]);
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return all
      .filter((x) => (!cat || x.category === cat) && (!k || `${x.name} ${x.location ?? ''} ${x.note ?? ''}`.toLowerCase().includes(k)))
      .filter((x) => (flag === 'unpacked' ? !x.packed : flag === 'expiring' ? ['expired', 'soon'].includes(expiryState(x.expires, now).state) : true))
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  }, [all, cat, q, flag, now]);

  const wt = (g: number) => (imp ? (g / OZ >= 16 ? `${n(g / OZ / 16, 2)} lb` : `${n(g / OZ, 1)} oz`) : g >= 1000 ? `${n(g / 1000, 2)} kg` : `${n(g, 0)} g`);
  const sum = (items: InventoryItem[]) => items.reduce((a, x) => a + (x.weightG ?? 0) * x.qty, 0);
  const expiring = all.filter((x) => ['expired', 'soon'].includes(expiryState(x.expires, now).state)).length;
  const packed = all.filter((x) => x.packed);

  const exportCsv = () => {
    const head = ['name', 'category', 'qty', 'unit', 'weight_g_each', 'weight_g_total', 'location', 'expires', 'packed', 'note'];
    const rows = all.map((x) => [x.name, x.category, x.qty, x.unit, x.weightG, x.weightG !== undefined && x.weightG !== null ? x.weightG * x.qty : '', x.location, x.expires, x.packed ? 'yes' : 'no', x.note].map(csvCell).join(','));
    downloadFile(`nexus-inventory-${new Date().toISOString().slice(0, 10)}.csv`, [head.join(','), ...rows].join('\r\n'), 'text/csv');
  };

  return (
    <>
      <Panel title="Equipment inventory" code={`${all.length} items`} flush>
        <div className="fld-summary">
          <div><span className="lbl">Total weight</span><b className="num">{wt(sum(all))}</b></div>
          <div><span className="lbl">Packed</span><b className="num">{packed.length}/{all.length}</b><span className="fld-small dim num">{wt(sum(packed))}</span></div>
          <div><span className="lbl">Expiring</span><b className={`num ${expiring ? 'warn' : ''}`}>{expiring}</b></div>
        </div>
        <div className="fld-toolbar">
          <input className="inp grow" type="search" placeholder="Search items" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search inventory" />
          <button className="btn pri" onClick={() => setEdit('new')}>
            <Icon name="plus" size={13} /> Add
          </button>
        </div>
        <div className="chips fld-chips">
          <button className={`chip ${!cat && !flag ? 'on' : ''}`} onClick={() => (setCat(''), setFlag(''))}>All</button>
          <button className={`chip ${flag === 'unpacked' ? 'on' : ''}`} onClick={() => setFlag(flag === 'unpacked' ? '' : 'unpacked')}>Not packed</button>
          <button className={`chip ${flag === 'expiring' ? 'on' : ''}`} onClick={() => setFlag(flag === 'expiring' ? '' : 'expiring')}>Expiring</button>
          {cats.map((c) => (
            <button key={c} className={`chip ${cat === c ? 'on' : ''}`} onClick={() => setCat(cat === c ? '' : c)}>{c}</button>
          ))}
        </div>
        {shown.length === 0 ? (
          <Empty title={all.length ? 'No matching items' : 'Inventory is empty'}>{all.length ? 'Change the search or filters.' : 'Add equipment to track quantity, weight, location and expiry dates.'}</Empty>
        ) : (
          <div className="list">
            {shown.map((x) => {
              const e = expiryState(x.expires, now);
              return (
                <div className="li fld-inv" key={x.id}>
                  <button className={`fld-check ${x.packed ? 'on' : ''}`} role="checkbox" aria-checked={!!x.packed} aria-label={`${x.name} packed`} onClick={() => inventory.set((p) => p.map((y) => (y.id === x.id ? { ...y, packed: !y.packed } : y)))}>
                    {x.packed && <Icon name="check" size={14} />}
                  </button>
                  <button className="grow fld-plain" onClick={() => setEdit(x)} title="Edit item">
                    <div className="t trunc">
                      {x.name} <span className="dim num">× {x.qty}{x.unit ? ` ${x.unit}` : ''}</span>
                    </div>
                    <div className="m trunc">
                      {x.category}
                      {x.location ? ` · ${x.location}` : ''}
                      {x.weightG ? ` · ${wt(x.weightG * x.qty)}` : ''}
                    </div>
                  </button>
                  {e.state === 'expired' && <span className="tag crit">Expired</span>}
                  {e.state === 'soon' && <span className="tag warn">{e.days === 0 ? 'Expires today' : `${e.days} d left`}</span>}
                  {e.state === 'ok' && <span className="tag">{x.expires}</span>}
                </div>
              );
            })}
          </div>
        )}
        <div className="fld-toolbar foot">
          <button className="btn" onClick={exportCsv} disabled={!all.length}>
            <Icon name="download" size={13} /> CSV
          </button>
          <button className="btn" onClick={() => inventory.set((p) => p.map((x) => ({ ...x, packed: false })))} disabled={!packed.length}>Unpack all</button>
          <span className="grow" />
          <span className="dim fld-small">Shown {shown.length} · {wt(sum(shown))}</span>
        </div>
      </Panel>
      {edit && <ItemForm item={edit === 'new' ? null : edit} imp={imp} defaultCat={cat} close={() => setEdit(null)} />}
    </>
  );
}

function ItemForm({ item, imp, defaultCat, close }: { item: InventoryItem | null; imp: boolean; defaultCat: string; close: () => void }) {
  const [name, setName] = useState(item?.name ?? '');
  const [category, setCategory] = useState(item?.category ?? (defaultCat || 'Other'));
  const [qty, setQty] = useState<number | null>(item?.qty ?? 1);
  const [unit, setUnit] = useState(item?.unit ?? '');
  const [weight, setWeight] = useState<number | null>(item?.weightG !== undefined && item?.weightG !== null ? +(imp ? item.weightG / OZ : item.weightG).toFixed(2) : null);
  const [location, setLocation] = useState(item?.location ?? '');
  const [expires, setExpires] = useState(item?.expires ?? '');
  const [note, setNote] = useState(item?.note ?? '');
  const cats = [...new Set([...INVENTORY_CATEGORIES, category])];
  const save = () => {
    if (!name.trim()) return toast('Name is required', true);
    const next: InventoryItem = {
      id: item?.id ?? uid(),
      name: name.trim(),
      category,
      qty: Math.max(0, qty ?? 0),
      unit: unit.trim() || undefined,
      weightG: weight === null ? undefined : +(imp ? weight * OZ : weight).toFixed(1),
      location: location.trim() || undefined,
      expires: expires || undefined,
      note: note.trim() || undefined,
      packed: item?.packed ?? false,
    };
    inventory.set((p) => (item ? p.map((x) => (x.id === item.id ? next : x)) : [next, ...p]));
    toast(item ? 'Item updated' : 'Item added');
    close();
  };
  return (
    <Sheet
      title={item ? 'Edit item' : 'Add item'}
      onClose={close}
      actions={
        <>
          {item && <ConfirmBtn onConfirm={() => (inventory.set((p) => p.filter((x) => x.id !== item.id)), close())} className="btn danger">Delete</ConfirmBtn>}
          <button className="btn pri" onClick={save}>Save</button>
        </>
      }
    >
      <div className="col fld-gap">
        <Field label="Name">
          <input className="inp" value={name} onChange={(e) => setName(e.target.value)} placeholder="Handheld radio" autoFocus={!item} />
        </Field>
        <div className="fields">
          <Field label="Category">
            <select className="sel" value={category} onChange={(e) => setCategory(e.target.value)}>
              {cats.map((c) => <option key={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="Quantity">
            <NumInput value={qty} onChange={setQty} min={0} step={1} />
          </Field>
          <Field label="Unit">
            <input className="inp" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="ea, gal, box" />
          </Field>
          <Field label={`Weight each (${imp ? 'oz' : 'g'})`}>
            <NumInput value={weight} onChange={setWeight} min={0} step={imp ? 0.1 : 1} />
          </Field>
          <Field label="Location">
            <input className="inp" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Truck, go-bag, shelf B" />
          </Field>
          <Field label="Expires">
            <input className="inp" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </Field>
        </div>
        <Field label="Note">
          <textarea className="ta" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

// ── Checklists ───────────────────────────────────────────────

export function Checklists() {
  const st = useStore(checklists);
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<Checklist | 'new' | null>(null);
  const lists = [...BUILTIN_CHECKLISTS, ...st.custom];
  const cur = lists.find((l) => l.id === open);
  const count = (l: Checklist) => l.items.filter((i) => st.done[l.id]?.[i.id]).length;

  if (cur) {
    const done = st.done[cur.id] ?? {};
    const c = count(cur);
    const toggle = (itemId: string) => checklists.set((p) => ({ ...p, done: { ...p.done, [cur.id]: { ...(p.done[cur.id] ?? {}), [itemId]: !p.done[cur.id]?.[itemId] } } }));
    return (
      <>
        <Panel title={cur.name} code={`${c}/${cur.items.length}`} flush>
          <div className="fld-progress">
            <div className="meter"><i style={{ width: `${cur.items.length ? (c / cur.items.length) * 100 : 0}%` }} /></div>
            <span className="num">{cur.items.length ? Math.round((c / cur.items.length) * 100) : 0}%</span>
          </div>
          {cur.items.length === 0 ? (
            <Empty title="No items">Edit this list to add items.</Empty>
          ) : (
            <div className="list">
              {cur.items.map((i) => (
                <button className={`li fld-item ${done[i.id] ? 'done' : ''}`} key={i.id} role="checkbox" aria-checked={!!done[i.id]} onClick={() => toggle(i.id)}>
                  <span className={`fld-check ${done[i.id] ? 'on' : ''}`}>{done[i.id] && <Icon name="check" size={14} />}</span>
                  <span className="grow t">{i.text}</span>
                </button>
              ))}
            </div>
          )}
          <div className="fld-toolbar foot">
            <button className="btn" onClick={() => setOpen(null)}>
              <Icon name="chevL" size={13} /> All lists
            </button>
            {!cur.builtin && <button className="btn" onClick={() => setEdit(cur)}><Icon name="edit" size={13} /> Edit</button>}
            <button className="btn" onClick={() => copyText(`${cur.name}\n${cur.items.map((i) => `[${done[i.id] ? 'x' : ' '}] ${i.text}`).join('\n')}`, 'Checklist copied')}>
              <Icon name="copy" size={13} /> Copy
            </button>
            <span className="grow" />
            <ConfirmBtn onConfirm={() => checklists.set((p) => ({ ...p, done: { ...p.done, [cur.id]: {} } }))}>Reset</ConfirmBtn>
          </div>
        </Panel>
        {cur.builtin && <div className="note fld-mt">Built-in list — general preparedness guidance, not a substitute for local emergency-management instructions. Create your own list to customise.</div>}
        {edit && <ListForm list={edit === 'new' ? null : edit} close={() => setEdit(null)} onDelete={() => setOpen(null)} />}
      </>
    );
  }

  const row = (l: Checklist) => {
    const c = count(l);
    return (
      <button className="li" key={l.id} onClick={() => setOpen(l.id)}>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="t trunc">{l.name}</div>
          <div className="meter fld-meter"><i style={{ width: `${l.items.length ? (c / l.items.length) * 100 : 0}%` }} /></div>
        </div>
        <span className={`num fld-small ${c === l.items.length && c > 0 ? 'ok' : 'dim'}`}>{c}/{l.items.length}</span>
        <Icon name="chevR" size={14} className="dim" />
      </button>
    );
  };
  return (
    <>
      <Panel title="Built-in checklists" code={`${BUILTIN_CHECKLISTS.length}`} flush>
        <div className="list">{BUILTIN_CHECKLISTS.map(row)}</div>
      </Panel>
      <Panel
        title="My checklists"
        code={`${st.custom.length}`}
        flush
        className="fld-mt"
        actions={
          <button className="btn sm pri" onClick={() => setEdit('new')}>
            <Icon name="plus" size={12} /> New
          </button>
        }
      >
        {st.custom.length === 0 ? <Empty title="No custom lists">Create a list with one item per line.</Empty> : <div className="list">{st.custom.map(row)}</div>}
      </Panel>
      {edit && <ListForm list={edit === 'new' ? null : edit} close={() => setEdit(null)} onDelete={() => setOpen(null)} />}
    </>
  );
}

function ListForm({ list, close, onDelete }: { list: Checklist | null; close: () => void; onDelete: () => void }) {
  const [name, setName] = useState(list?.name ?? '');
  const [text, setText] = useState(list?.items.map((i) => i.text).join('\n') ?? '');
  const save = () => {
    if (!name.trim()) return toast('Name is required', true);
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    // Keep the id (and therefore tick state) of items whose text is unchanged.
    const old = new Map((list?.items ?? []).map((i) => [i.text, i.id]));
    const items = lines.map((t) => {
      const id = old.get(t) ?? uid();
      old.delete(t);
      return { id, text: t };
    });
    const next: Checklist = { id: list?.id ?? uid(), name: name.trim(), items };
    checklists.set((p) => ({ ...p, custom: list ? p.custom.map((l) => (l.id === list.id ? next : l)) : [...p.custom, next] }));
    toast(list ? 'Checklist updated' : 'Checklist created');
    close();
  };
  const remove = () => {
    if (!list) return;
    checklists.set((p) => {
      const done = { ...p.done };
      delete done[list.id];
      return { custom: p.custom.filter((l) => l.id !== list.id), done };
    });
    onDelete();
    close();
  };
  return (
    <Sheet
      title={list ? 'Edit checklist' : 'New checklist'}
      onClose={close}
      actions={
        <>
          {list && <ConfirmBtn onConfirm={remove} className="btn danger">Delete</ConfirmBtn>}
          <button className="btn pri" onClick={save}>Save</button>
        </>
      }
    >
      <div className="col fld-gap">
        <Field label="Name">
          <input className="inp" value={name} onChange={(e) => setName(e.target.value)} placeholder="Boat pre-departure" autoFocus={!list} />
        </Field>
        <Field label="Items" hint="One item per line">
          <textarea className="ta" rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Life jackets aboard\nDrain plug in\nFuel checked'} />
        </Field>
      </div>
    </Sheet>
  );
}

// ── Reference library ────────────────────────────────────────

type Ref = { id: string; title: string; category: string; body: string; builtin: boolean; updated?: number };

export function Library() {
  const mine = useStore(library);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<LibraryEntry | 'new' | null>(null);
  const all: Ref[] = useMemo(() => [...mine.map((e) => ({ ...e, builtin: false })), ...BUILTIN_LIBRARY.map((e) => ({ ...e, builtin: true }))], [mine]);
  const cur = all.find((e) => e.id === open);
  const k = q.trim().toLowerCase();
  const shown = k ? all.filter((e) => `${e.title}\n${e.category}\n${e.body}`.toLowerCase().includes(k)) : all;

  if (cur) {
    const own = mine.find((e) => e.id === cur.id);
    return (
      <>
        <Panel title={cur.title} code={cur.builtin ? 'built-in' : cur.category}>
          <pre className="fld-ref">{cur.body}</pre>
          <div className="fld-toolbar foot">
            <button className="btn" onClick={() => setOpen(null)}>
              <Icon name="chevL" size={13} /> Library
            </button>
            <button className="btn" onClick={() => copyText(cur.body, 'Reference copied')}>
              <Icon name="copy" size={13} /> Copy
            </button>
            {cur.id === 'phonetic' && <button className="btn" onClick={() => go('comms/reference')}>Comms reference <Icon name="chevR" size={13} /></button>}
            {cur.id === 'units' && <button className="btn" onClick={() => go('field/units')}>Converter <Icon name="chevR" size={13} /></button>}
            <span className="grow" />
            {own && <button className="btn" onClick={() => setEdit(own)}><Icon name="edit" size={13} /> Edit</button>}
          </div>
        </Panel>
        {edit && <EntryForm entry={edit === 'new' ? null : edit} close={() => setEdit(null)} onDelete={() => setOpen(null)} />}
      </>
    );
  }

  const row = (e: Ref) => (
    <button className="li" key={e.id} onClick={() => setOpen(e.id)}>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="t trunc">{e.title}</div>
        <div className="m trunc">{e.category}{e.updated ? ` · ${rel(e.updated)}` : ''}</div>
      </div>
      {e.builtin && <span className="tag">Built-in</span>}
      <Icon name="chevR" size={14} className="dim" />
    </button>
  );
  const own = shown.filter((e) => !e.builtin), built = shown.filter((e) => e.builtin);
  return (
    <>
      <Panel title="Reference library" code={`${all.length}`} flush>
        <div className="fld-toolbar">
          <input className="inp grow" type="search" placeholder="Search titles and text" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search library" />
          <button className="btn pri" onClick={() => setEdit('new')}>
            <Icon name="plus" size={13} /> New
          </button>
        </div>
        <div className="fld-sub">My entries</div>
        {own.length === 0 ? <Empty title={mine.length ? 'No matching entries' : 'No personal entries'}>{mine.length ? 'Change the search.' : 'Save procedures, frequencies, contacts or manuals as text. Stored on this device only.'}</Empty> : <div className="list">{own.map(row)}</div>}
        <div className="fld-sub">Built-in references</div>
        {built.length === 0 ? <Empty title="No matching references">Change the search.</Empty> : <div className="list">{built.map(row)}</div>}
      </Panel>
      {edit && <EntryForm entry={edit === 'new' ? null : edit} close={() => setEdit(null)} onDelete={() => setOpen(null)} />}
    </>
  );
}

function EntryForm({ entry, close, onDelete }: { entry: LibraryEntry | null; close: () => void; onDelete: () => void }) {
  const [title, setTitle] = useState(entry?.title ?? '');
  const [category, setCategory] = useState(entry?.category ?? 'General');
  const [body, setBody] = useState(entry?.body ?? '');
  const save = () => {
    if (!title.trim()) return toast('Title is required', true);
    const next: LibraryEntry = { id: entry?.id ?? uid(), title: title.trim(), category: category.trim() || 'General', body, updated: Date.now() };
    library.set((p) => (entry ? p.map((e) => (e.id === entry.id ? next : e)) : [next, ...p]));
    toast(entry ? 'Entry updated' : 'Entry saved');
    close();
  };
  return (
    <Sheet
      title={entry ? 'Edit entry' : 'New library entry'}
      onClose={close}
      wide
      actions={
        <>
          {entry && <ConfirmBtn onConfirm={() => (library.set((p) => p.filter((e) => e.id !== entry.id)), onDelete(), close())} className="btn danger">Delete</ConfirmBtn>}
          <button className="btn pri" onClick={save}>Save</button>
        </>
      }
    >
      <div className="col fld-gap">
        <div className="fields">
          <Field label="Title">
            <input className="inp" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!entry} />
          </Field>
          <Field label="Category">
            <input className="inp" value={category} onChange={(e) => setCategory(e.target.value)} />
          </Field>
        </div>
        <Field label="Text">
          <textarea className="ta" rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
