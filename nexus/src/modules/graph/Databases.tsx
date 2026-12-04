import { useMemo, useRef, useState } from 'react';
import { uid, useStore } from '../../core/store';
import { go } from '../../core/router';
import { graph } from '../../core/userdata';
import { stamp } from '../../core/format';
import { databases, addTable, patchTable, rowTitle, toCsv, parseCsv, ensureNode, nodeForRef, TABLE_TEMPLATES, type Cell, type ColType, type Column, type Row, type Table } from '../../core/knowledge';
import { ConfirmBtn, Icon, Seg, Sheet, downloadFile, toast } from '../../ui';
import { addRefToBoard } from './Board';

const TYPES: { v: ColType; l: string }[] = [
  { v: 'text', l: 'Text' }, { v: 'number', l: 'Number' }, { v: 'date', l: 'Date' }, { v: 'select', l: 'Choice' },
  { v: 'checkbox', l: 'Checkbox' }, { v: 'url', l: 'Link' }, { v: 'relation', l: 'Relation' },
];
type Op = 'contains' | 'is' | 'gt' | 'lt' | 'empty' | 'filled';
const OPS: { v: Op; l: string }[] = [{ v: 'contains', l: 'contains' }, { v: 'is', l: 'is' }, { v: 'gt', l: 'more than' }, { v: 'lt', l: 'less than' }, { v: 'empty', l: 'is empty' }, { v: 'filled', l: 'is filled' }];

function relOptions(c: Column, tables: Table[]): { id: string; title: string }[] {
  if (c.target === 'graph') return graph.get().nodes.map((n) => ({ id: n.id, title: n.label }));
  const t = tables.find((x) => x.id === c.target);
  return t ? t.rows.map((r) => ({ id: r.id, title: rowTitle(t, r) })) : [];
}
function display(c: Column, v: Cell, tables: Table[]): string {
  if (v === null || v === undefined || v === '') return '';
  if (c.type === 'checkbox') return v ? 'Yes' : 'No';
  if (c.type === 'relation') return relOptions(c, tables).find((o) => o.id === v)?.title ?? '(missing)';
  return String(v);
}
function coerce(type: ColType, raw: string, c?: Column): Cell {
  const s = raw.trim();
  if (type === 'checkbox') return /^(1|true|yes|y|x|✓)$/i.test(s);
  if (s === '') return null;
  if (type === 'number') { const n = Number(s.replace(/,/g, '')); return Number.isFinite(n) ? n : null; }
  if (type === 'date') { const d = new Date(s); return Number.isNaN(+d) ? null : d.toISOString().slice(0, 10); }
  if (type === 'select' && c?.options && !c.options.includes(s)) return s;
  return s;
}

function CellInput({ c, v, tables, onChange, bare }: { c: Column; v: Cell; tables: Table[]; onChange: (v: Cell) => void; bare?: boolean }) {
  const cls = bare ? 'db-in' : c.type === 'select' || c.type === 'relation' ? 'sel' : 'inp';
  if (c.type === 'checkbox') return <input type="checkbox" className="db-chk" checked={!!v} aria-label={c.name} onChange={(e) => onChange(e.target.checked)} />;
  if (c.type === 'select') {
    const opts = c.options ?? [];
    return (
      <select className={cls} value={v === null || v === undefined ? '' : String(v)} aria-label={c.name} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">—</option>
        {opts.map((o) => <option key={o} value={o}>{o}</option>)}
        {typeof v === 'string' && v && !opts.includes(v) && <option value={v}>{v}</option>}
      </select>
    );
  }
  if (c.type === 'relation') {
    return (
      <select className={cls} value={v === null || v === undefined ? '' : String(v)} aria-label={c.name} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">—</option>
        {relOptions(c, tables).map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
      </select>
    );
  }
  return (
    <input className={cls} type={c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : c.type === 'url' ? 'url' : 'text'} inputMode={c.type === 'number' ? 'decimal' : undefined} step="any"
      value={v === null || v === undefined ? '' : String(v)} aria-label={c.name} placeholder={c.type === 'url' ? 'https://…' : ''}
      onChange={(e) => onChange(c.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value || null)} />
  );
}

function ColumnsSheet({ t, tables, onClose }: { t: Table; tables: Table[]; onClose: () => void }) {
  const set = (id: string, p: Partial<Column>) => patchTable(t.id, (x) => ({ ...x, columns: x.columns.map((c) => (c.id === id ? { ...c, ...p } : c)) }));
  const move = (i: number, d: number) => patchTable(t.id, (x) => { const a = [...x.columns]; const j = i + d; if (j < 0 || j >= a.length) return x; [a[i], a[j]] = [a[j], a[i]]; return { ...x, columns: a }; });
  return (
    <Sheet title="Columns" onClose={onClose}>
      <div className="col">
        {t.columns.map((c, i) => (
          <div className="db-col" key={c.id}>
            <div className="row">
              <input className="inp" value={c.name} aria-label="Column name" onChange={(e) => set(c.id, { name: e.target.value })} />
              <select className="sel" style={{ width: 120 }} value={c.type} aria-label="Column type" onChange={(e) => set(c.id, { type: e.target.value as ColType, target: e.target.value === 'relation' ? c.target ?? 'graph' : undefined })}>
                {TYPES.map((x) => <option key={x.v} value={x.v}>{x.l}</option>)}
              </select>
              <button className="ibtn" disabled={i === 0} aria-label="Move left" onClick={() => move(i, -1)}><Icon name="chevU" /></button>
              <button className="ibtn" disabled={i === t.columns.length - 1} aria-label="Move right" onClick={() => move(i, 1)}><Icon name="chevD" /></button>
            </div>
            {c.type === 'select' && <input className="inp" value={(c.options ?? []).join(', ')} placeholder="Choices, comma separated" aria-label="Choices" onChange={(e) => set(c.id, { options: e.target.value.split(',').map((o) => o.trim()).filter(Boolean) })} />}
            {c.type === 'relation' && (
              <select className="sel" value={c.target ?? 'graph'} aria-label="Related to" onChange={(e) => set(c.id, { target: e.target.value })}>
                <option value="graph">Knowledge graph nodes</option>
                {tables.map((x) => <option key={x.id} value={x.id}>Table: {x.name}</option>)}
              </select>
            )}
            {t.columns.length > 1 && <ConfirmBtn onConfirm={() => patchTable(t.id, (x) => ({ ...x, columns: x.columns.filter((k) => k.id !== c.id), rows: x.rows.map((r) => { const cells = { ...r.cells }; delete cells[c.id]; return { ...r, cells }; }) }))}>Delete column and its values</ConfirmBtn>}
          </div>
        ))}
        <button className="btn pri" onClick={() => patchTable(t.id, (x) => ({ ...x, columns: [...x.columns, { id: uid(), name: `Column ${x.columns.length + 1}`, type: 'text' }] }))}><Icon name="plus" size={13} />Add column</button>
        <div className="src">The first text column is used as each row’s title. Changing a column’s type keeps the stored values.</div>
      </div>
    </Sheet>
  );
}

function RowDetail({ t, r, tables }: { t: Table; r: Row; tables: Table[] }) {
  const set = (cid: string, v: Cell) => patchTable(t.id, (x) => ({ ...x, rows: x.rows.map((row) => (row.id === r.id ? { ...row, cells: { ...row.cells, [cid]: v }, updated: Date.now() } : row)) }));
  const ref = `row:${t.id}:${r.id}`;
  const node = nodeForRef(ref);
  return (
    <div className="col">
      {t.columns.map((c) => (
        <label className="field" key={c.id}><span>{c.name}</span>
          <div className="row">
            <CellInput c={c} v={r.cells[c.id] ?? null} tables={tables} onChange={(v) => set(c.id, v)} />
            {c.type === 'url' && typeof r.cells[c.id] === 'string' && /^https?:\/\//.test(r.cells[c.id] as string) && <a className="ibtn" href={r.cells[c.id] as string} target="_blank" rel="noreferrer noopener" aria-label="Open link"><Icon name="ext" /></a>}
            {c.type === 'relation' && r.cells[c.id] && <button className="ibtn" aria-label="Open related item" onClick={() => go(c.target === 'graph' ? `graph/node/${r.cells[c.id]}` : `graph/db/${c.target}/${r.cells[c.id]}`)}><Icon name="chevR" /></button>}
          </div>
        </label>
      ))}
      <div className="row wrap">
        <button className="btn sm" onClick={() => { const id = node?.id ?? ensureNode(ref); if (id) { toast(node ? 'Already on the graph' : 'Added to the graph'); go(`graph/node/${id}`); } }}><Icon name="graph" size={12} />{node ? 'Show on graph' : 'Add to graph'}</button>
        <button className="btn sm" onClick={() => { const id = addRefToBoard(ref); toast('Added to the canvas'); go(`graph/canvas/${id}`); }}>Add to canvas</button>
      </div>
      <div className="row between">
        <span className="src">CREATED {stamp(r.created)} · UPDATED {stamp(r.updated)}</span>
        <ConfirmBtn onConfirm={() => { patchTable(t.id, (x) => ({ ...x, rows: x.rows.filter((row) => row.id !== r.id) })); go(`graph/db/${t.id}`, true); }}>Delete row</ConfirmBtn>
      </div>
    </div>
  );
}

function importCsvInto(t: Table, text: string): { added: number; newCols: number } {
  const rows = parseCsv(text);
  if (rows.length < 1) throw new Error('The file has no rows');
  const head = rows[0].map((h) => h.trim());
  const cols = [...t.columns];
  let newCols = 0;
  const map = head.map((h) => {
    let c = cols.find((x) => x.name.trim().toLowerCase() === h.toLowerCase());
    if (!c) { c = { id: uid(), name: h || `Column ${cols.length + 1}`, type: 'text' }; cols.push(c); newCols++; }
    return c;
  });
  const now = Date.now();
  const added: Row[] = rows.slice(1).map((r) => ({ id: uid(), created: now, updated: now, cells: Object.fromEntries(map.map((c, i) => [c.id, coerce(c.type, r[i] ?? '', c)])) }));
  patchTable(t.id, (x) => ({ ...x, columns: cols, rows: [...x.rows, ...added] }));
  return { added: added.length, newCols };
}

/** Guess column types from the values of a CSV that becomes a new table. */
function tableFromCsv(name: string, text: string): string {
  const rows = parseCsv(text);
  if (rows.length < 1) throw new Error('The file has no rows');
  const body = rows.slice(1);
  const columns: Omit<Column, 'id'>[] = rows[0].map((h, i) => {
    const vals = body.map((r) => (r[i] ?? '').trim()).filter(Boolean);
    const type: ColType = !vals.length ? 'text' : vals.every((v) => /^-?[\d,]*\.?\d+$/.test(v)) ? 'number' : vals.every((v) => /^\d{4}-\d{2}-\d{2}/.test(v)) ? 'date' : vals.every((v) => /^https?:\/\//.test(v)) ? 'url' : vals.every((v) => /^(true|false|yes|no)$/i.test(v)) ? 'checkbox' : 'text';
    return { name: h.trim() || `Column ${i + 1}`, type };
  });
  // The title column must be text.
  if (columns[0]) columns[0].type = 'text';
  const id = addTable(name, columns);
  importCsvInto(databases.get().tables.find((t) => t.id === id)!, text);
  return id;
}

export default function Databases({ tableId, rowId, width }: { tableId: string; rowId: string; width: number }) {
  const s = useStore(databases);
  const t = s.tables.find((x) => x.id === tableId);
  const wide = width >= 900;
  const twoPane = width >= 640;
  const [view, setView] = useState<'grid' | 'cards'>('grid');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ col: string; dir: 1 | -1 } | null>(null);
  const [filter, setFilter] = useState<{ col: string; op: Op; val: string } | null>(null);
  const [cols, setCols] = useState(false);
  const [menu, setMenu] = useState(false);
  const [newName, setNewName] = useState('');
  const csvInto = useRef<HTMLInputElement>(null);
  const csvNew = useRef<HTMLInputElement>(null);

  const rows = useMemo(() => {
    if (!t) return [];
    const text = q.trim().toLowerCase();
    let out = t.rows.filter((r) => !text || t.columns.some((c) => display(c, r.cells[c.id] ?? null, s.tables).toLowerCase().includes(text)));
    if (filter) {
      const c = t.columns.find((x) => x.id === filter.col);
      if (c) {
        const fv = filter.val.trim().toLowerCase();
        out = out.filter((r) => {
          const raw = r.cells[c.id] ?? null;
          const d = display(c, raw, s.tables).toLowerCase();
          if (filter.op === 'empty') return d === '' || raw === false;
          if (filter.op === 'filled') return d !== '' && raw !== false;
          if (filter.op === 'contains') return d.includes(fv);
          if (filter.op === 'is') return d === fv;
          const a = c.type === 'number' ? Number(raw) : c.type === 'date' ? Date.parse(String(raw)) : NaN;
          const b = c.type === 'date' ? Date.parse(filter.val) : Number(filter.val);
          if (Number.isNaN(a) || Number.isNaN(b)) return filter.op === 'gt' ? d > fv : d < fv;
          return filter.op === 'gt' ? a > b : a < b;
        });
      }
    }
    if (sort) {
      const c = t.columns.find((x) => x.id === sort.col);
      if (c) {
        out = [...out].sort((a, b) => {
          const x = a.cells[c.id] ?? null, y = b.cells[c.id] ?? null;
          const ex = x === null || x === '', ey = y === null || y === '';
          if (ex || ey) return +ex - +ey; // empties last, whichever direction
          if (c.type === 'number' || c.type === 'checkbox') return (Number(x) - Number(y)) * sort.dir;
          return display(c, x, s.tables).localeCompare(display(c, y, s.tables), undefined, { numeric: true }) * sort.dir;
        });
      }
    }
    return out;
  }, [t, s.tables, q, sort, filter]);

  const row = t?.rows.find((r) => r.id === rowId);
  const addRow = () => {
    if (!t) return;
    const id = uid();
    const now = Date.now();
    patchTable(t.id, (x) => ({ ...x, rows: [...x.rows, { id, cells: {}, created: now, updated: now }] }));
    go(`graph/db/${t.id}/${id}`);
  };
  const setCell = (rid: string, cid: string, v: Cell) => t && patchTable(t.id, (x) => ({ ...x, rows: x.rows.map((r) => (r.id === rid ? { ...r, cells: { ...r.cells, [cid]: v }, updated: Date.now() } : r)) }));
  const readFile = (f: File, fn: (text: string) => void) => void f.text().then((text) => { try { fn(text); } catch (e: any) { toast(`Import failed: ${e.message}`, true); } });

  const tableList = (
    <div className="db-tables">
      <div className="lbl" style={{ padding: '10px 10px 6px' }}>Tables · {s.tables.length}</div>
      <div className="list">
        {s.tables.map((x) => (
          <button key={x.id} className={`li nb-row ${x.id === tableId ? 'cur' : ''}`} onClick={() => go(`graph/db/${x.id}`)}>
            <Icon name="grid" size={14} className="faint" />
            <span className="grow t trunc">{x.name}</span><span className="num faint">{x.rows.length}</span>
          </button>
        ))}
      </div>
      <div className="col" style={{ padding: 10, gap: 8 }}>
        <div className="row">
          <input className="inp" value={newName} placeholder="New table name" aria-label="New table name" onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && newName.trim()) { go(`graph/db/${addTable(newName)}`); setNewName(''); } }} />
          <button className="btn pri" disabled={!newName.trim()} onClick={() => { go(`graph/db/${addTable(newName)}`); setNewName(''); }}>Create</button>
        </div>
        <button className="btn sm" onClick={() => csvNew.current?.click()}><Icon name="upload" size={12} />New table from a CSV file</button>
        <input ref={csvNew} type="file" accept=".csv,text/csv" className="hide" onChange={(e) => { const f = e.target.files?.[0]; if (f) readFile(f, (text) => { const id = tableFromCsv(f.name.replace(/\.csv$/i, ''), text); toast('Table created from CSV'); go(`graph/db/${id}`); }); e.target.value = ''; }} />
        <div className="lbl" style={{ marginTop: 6 }}>Start from a template</div>
        {TABLE_TEMPLATES.map((tp) => (
          <button key={tp.name} className="db-tpl" onClick={() => go(`graph/db/${addTable(tp.name, tp.columns)}`)}>
            <b>{tp.name}</b><span>{tp.blurb}</span>
          </button>
        ))}
      </div>
    </div>
  );

  if (!t) {
    return (
      <div className={`db ${twoPane ? 'two' : ''}`}>
        {tableList}
        {twoPane && <div className="state" style={{ minHeight: 280 }}><b>Your own tables</b>Keep structured lists — contacts, channel plans, maintenance logs — with the columns you choose. Pick a table, start from a template, or bring in a CSV file.</div>}
      </div>
    );
  }

  const sortBy = (cid: string) => setSort((p) => (p?.col === cid ? (p.dir === 1 ? { col: cid, dir: -1 } : null) : { col: cid, dir: 1 }));
  const fc = filter ? t.columns.find((c) => c.id === filter.col) : undefined;

  return (
    <div className={`db ${twoPane ? 'two' : ''}`}>
      {twoPane && tableList}
      <div className="db-main">
        <div className="db-bar">
          {!twoPane && <button className="ibtn" aria-label="Back to tables" onClick={() => go('graph/db')}><Icon name="chevL" /></button>}
          <input className="nb-title" value={t.name} aria-label="Table name" onChange={(e) => patchTable(t.id, (x) => ({ ...x, name: e.target.value }))} />
          <Seg value={view} onChange={setView} label="View" options={[{ v: 'grid', l: 'Grid' }, { v: 'cards', l: 'Cards' }]} />
          <button className="btn sm pri" onClick={addRow}><Icon name="plus" size={13} />Row</button>
          <button className="ibtn" aria-label="Table menu" title="Columns, import, export" onClick={() => setMenu(true)}><Icon name="more" /></button>
        </div>
        <div className="db-filter">
          <div className="gr-search" style={{ flex: '1 1 140px' }}><Icon name="search" size={14} /><input className="inp" value={q} placeholder="Find in table" aria-label="Find in table" onChange={(e) => setQ(e.target.value)} /></div>
          <select className="sel" style={{ width: 'auto', maxWidth: 130 }} value={filter?.col ?? ''} aria-label="Filter column" onChange={(e) => setFilter(e.target.value ? { col: e.target.value, op: filter?.op ?? 'contains', val: filter?.val ?? '' } : null)}>
            <option value="">No filter</option>
            {t.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {filter && (
            <>
              <select className="sel" style={{ width: 'auto' }} value={filter.op} aria-label="Filter condition" onChange={(e) => setFilter({ ...filter, op: e.target.value as Op })}>
                {OPS.filter((o) => (o.v !== 'gt' && o.v !== 'lt') || fc?.type === 'number' || fc?.type === 'date').map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
              </select>
              {filter.op !== 'empty' && filter.op !== 'filled' && <input className="inp" style={{ width: 110 }} type={fc?.type === 'date' ? 'date' : 'text'} value={filter.val} placeholder="value" aria-label="Filter value" onChange={(e) => setFilter({ ...filter, val: e.target.value })} />}
            </>
          )}
          <span className="src num">{rows.length}/{t.rows.length}</span>
        </div>
        {!t.rows.length ? (
          <div className="state" style={{ minHeight: 200 }}><b>No rows yet</b><button className="btn pri sm" onClick={addRow}>Add the first row</button><button className="btn sm" onClick={() => setCols(true)}>Edit columns</button></div>
        ) : view === 'grid' ? (
          <div className="db-grid">
            <table className="tbl">
              <thead>
                <tr>
                  {t.columns.map((c) => (
                    <th key={c.id} className={c.type === 'number' ? 'r' : ''}>
                      <button onClick={() => sortBy(c.id)} title={`Sort by ${c.name}`}>{c.name}{sort?.col === c.id && <span className="ac"> {sort.dir === 1 ? '▲' : '▼'}</span>}</button>
                    </th>
                  ))}
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={r.id === rowId ? 'sel' : ''}>
                    {t.columns.map((c) => <td key={c.id} className={c.type === 'number' ? 'r' : ''}><CellInput bare c={c} v={r.cells[c.id] ?? null} tables={s.tables} onChange={(v) => setCell(r.id, c.id, v)} /></td>)}
                    <td><button className="ibtn" aria-label={`Open ${rowTitle(t, r)}`} onClick={() => go(`graph/db/${t.id}/${r.id}`)}><Icon name="chevR" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <div className="state" style={{ minHeight: 100 }}><b>No rows match</b></div>}
          </div>
        ) : (
          <div className="db-cards">
            {rows.map((r) => (
              <button key={r.id} className={`db-card ${r.id === rowId ? 'on' : ''}`} onClick={() => go(`graph/db/${t.id}/${r.id}`)}>
                <b className="trunc">{rowTitle(t, r)}</b>
                {t.columns.slice(1).filter((c) => display(c, r.cells[c.id] ?? null, s.tables) && !(c.type === 'checkbox' && !r.cells[c.id])).slice(0, 5).map((c) => (
                  <div key={c.id}><span className="lbl">{c.name}</span><span className="trunc">{c.type === 'checkbox' ? '✓' : display(c, r.cells[c.id] ?? null, s.tables)}</span></div>
                ))}
              </button>
            ))}
            {!rows.length && <div className="state" style={{ minHeight: 100 }}><b>No rows match</b></div>}
          </div>
        )}
      </div>
      {wide && row && <aside className="db-side"><div className="row between" style={{ marginBottom: 8 }}><span className="lbl">Row</span><button className="ibtn" aria-label="Close row" onClick={() => go(`graph/db/${t.id}`, true)}><Icon name="close" /></button></div><RowDetail key={row.id} t={t} r={row} tables={s.tables} /></aside>}
      {!wide && row && <Sheet title={rowTitle(t, row)} onClose={() => go(`graph/db/${t.id}`, true)}><RowDetail key={row.id} t={t} r={row} tables={s.tables} /></Sheet>}
      {cols && <ColumnsSheet t={t} tables={s.tables.filter((x) => x.id !== t.id)} onClose={() => setCols(false)} />}
      {menu && (
        <Sheet title="Table" onClose={() => setMenu(false)}>
          <div className="col">
            <dl className="kv"><dt>Rows</dt><dd>{t.rows.length}</dd><dt>Columns</dt><dd>{t.columns.length}</dd><dt>Created</dt><dd>{stamp(t.created)}</dd></dl>
            <div className="row wrap">
              <button className="btn" onClick={() => { setMenu(false); setCols(true); }}><Icon name="edit" size={13} />Edit columns</button>
              <button className="btn" onClick={() => downloadFile(`${t.name.replace(/[^\w-]+/g, '-') || 'table'}.csv`, toCsv([t.columns.map((c) => c.name), ...t.rows.map((r) => t.columns.map((c) => (c.type === 'relation' ? display(c, r.cells[c.id] ?? null, s.tables) : r.cells[c.id] ?? '')))]), 'text/csv')}><Icon name="download" size={13} />Export CSV</button>
              <button className="btn" onClick={() => csvInto.current?.click()}><Icon name="upload" size={13} />Import CSV rows</button>
              <input ref={csvInto} type="file" accept=".csv,text/csv" className="hide" onChange={(e) => { const f = e.target.files?.[0]; if (f) readFile(f, (text) => { const r = importCsvInto(t, text); toast(`Added ${r.added} rows${r.newCols ? ` and ${r.newCols} new columns` : ''}`); }); e.target.value = ''; setMenu(false); }} />
            </div>
            <div className="src">CSV import matches columns by their header name and adds any that are missing. Rows are added; nothing is overwritten.</div>
            <ConfirmBtn className="btn danger" onConfirm={() => { databases.set((st) => ({ tables: st.tables.filter((x) => x.id !== t.id) })); setMenu(false); go('graph/db', true); }}>Delete this table</ConfirmBtn>
          </div>
        </Sheet>
      )}
    </div>
  );
}
