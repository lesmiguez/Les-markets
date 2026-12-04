/**
 * Knowledge system: notebooks, canvas boards, custom databases, and a local
 * search index across everything the user has saved on this device.
 *
 * Nothing here touches the network. All stores are persisted to IndexedDB and
 * are part of export/import bundles.
 */
import { createStore, uid } from './store';
import { graph, notes, waypoints, inventory, equipment, library, checklists, type GraphNode, type NodeType } from './userdata';
import { bookmarks, entityKey, type Bookmark } from './dossier';

// ── Notebooks ────────────────────────────────────────────────
export interface Notebook {
  id: string;
  name: string;
  created: number;
}
export interface PageRevision {
  t: number;
  title: string;
  body: string;
}
export interface Page {
  id: string;
  book: string;
  title: string;
  /** Markdown. */
  body: string;
  tags: string[];
  pinned?: boolean;
  created: number;
  updated: number;
  /** A few earlier versions, newest first. */
  history: PageRevision[];
}
export const notebooks = createStore<{ books: Notebook[]; pages: Page[] }>('notebooks', { books: [], pages: [] }, {
  merge: (saved) => ({ books: Array.isArray(saved?.books) ? saved.books : [], pages: Array.isArray(saved?.pages) ? saved.pages.map((p: Page) => ({ ...p, tags: p.tags ?? [], history: p.history ?? [] })) : [] }),
});

export const MAX_REVISIONS = 8;
/** Minimum gap between automatic revisions of the same page. */
const REVISION_GAP = 10 * 60_000;

export function addNotebook(name: string): string {
  const id = uid();
  notebooks.set((s) => ({ ...s, books: [...s.books, { id, name: name.trim() || 'Notebook', created: Date.now() }] }));
  return id;
}
export function addPage(book: string, title = 'Untitled', body = ''): string {
  const id = uid();
  const t = Date.now();
  notebooks.set((s) => ({ ...s, pages: [{ id, book, title, body, tags: [], created: t, updated: t, history: [] }, ...s.pages] }));
  return id;
}
/** Update a page; keeps a revision when enough time has passed since the last one. */
export function patchPage(id: string, p: Partial<Pick<Page, 'title' | 'body' | 'tags' | 'pinned' | 'book'>>, forceRevision = false): void {
  notebooks.set((s) => ({
    ...s,
    pages: s.pages.map((pg) => {
      if (pg.id !== id) return pg;
      const now = Date.now();
      const textChanged = (p.body !== undefined && p.body !== pg.body) || (p.title !== undefined && p.title !== pg.title);
      let history = pg.history;
      const last = history[0]?.t ?? pg.created;
      if (textChanged && pg.body.trim() && (forceRevision || now - last > REVISION_GAP) && history[0]?.body !== pg.body) {
        history = [{ t: pg.updated, title: pg.title, body: pg.body }, ...history].slice(0, MAX_REVISIONS);
      }
      return { ...pg, ...p, history, updated: textChanged || p.tags ? now : pg.updated };
    }),
  }));
}
export function removePage(id: string): void {
  notebooks.set((s) => ({ ...s, pages: s.pages.filter((p) => p.id !== id) }));
}
export function removeNotebook(id: string): void {
  notebooks.set((s) => ({ books: s.books.filter((b) => b.id !== id), pages: s.pages.filter((p) => p.book !== id) }));
}

/** `[[Target]]` or `[[Target|shown text]]` → targets, in order of appearance. */
export function wikiLinks(body: string): string[] {
  const out: string[] = [];
  const re = /\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) out.push(m[1].trim());
  return out;
}
const norm = (s: string) => s.trim().toLowerCase();

export interface LinkTarget {
  kind: 'page' | 'node';
  id: string;
  title: string;
  route: string;
}
/** Resolve a wiki-link title against notebook pages first, then graph nodes. */
export function resolveLink(title: string): LinkTarget | null {
  const t = norm(title);
  const pg = notebooks.get().pages.find((p) => norm(p.title) === t);
  if (pg) return { kind: 'page', id: pg.id, title: pg.title, route: `graph/notes/${pg.id}` };
  const n = graph.get().nodes.find((x) => norm(x.label) === t);
  if (n) return { kind: 'node', id: n.id, title: n.label, route: `graph/node/${n.id}` };
  return null;
}
/** Every page and node title, for `[[` autocomplete. */
export function linkCandidates(): LinkTarget[] {
  return [
    ...notebooks.get().pages.map((p) => ({ kind: 'page' as const, id: p.id, title: p.title, route: `graph/notes/${p.id}` })),
    ...graph.get().nodes.map((n) => ({ kind: 'node' as const, id: n.id, title: n.label, route: `graph/node/${n.id}` })),
  ];
}
/** Pages whose body links to the given title. */
export function backlinks(title: string, exceptId?: string): Page[] {
  const t = norm(title);
  if (!t) return [];
  return notebooks.get().pages.filter((p) => p.id !== exceptId && wikiLinks(p.body).some((l) => norm(l) === t));
}

// ── Canvas boards ────────────────────────────────────────────
export type CardKind = 'text' | 'frame' | 'image' | 'ref';
export interface BoardCard {
  id: string;
  kind: CardKind;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  /** Accent token name: ac, blue, ok, warn, crit, vio. */
  color?: string;
  /** Image data URL (downscaled on import). */
  src?: string;
  /** Reference to another local item, see Ref. */
  ref?: string;
}
export interface BoardLink {
  id: string;
  a: string;
  b: string;
  label?: string;
}
export interface Board {
  id: string;
  name: string;
  cards: BoardCard[];
  links: BoardLink[];
  view?: { k: number; tx: number; ty: number };
  updated: number;
}
export const boards = createStore<{ boards: Board[] }>('boards', { boards: [] }, {
  merge: (saved) => ({ boards: Array.isArray(saved?.boards) ? saved.boards : [] }),
});

// ── Custom databases ─────────────────────────────────────────
export type ColType = 'text' | 'number' | 'date' | 'select' | 'checkbox' | 'url' | 'relation';
export interface Column {
  id: string;
  name: string;
  type: ColType;
  /** select: allowed values. */
  options?: string[];
  /** relation: a table id, or 'graph' for knowledge-graph nodes. */
  target?: string;
}
export type Cell = string | number | boolean | null;
export interface Row {
  id: string;
  cells: Record<string, Cell>;
  created: number;
  updated: number;
}
export interface Table {
  id: string;
  name: string;
  columns: Column[];
  rows: Row[];
  created: number;
}
export const databases = createStore<{ tables: Table[] }>('databases', { tables: [] }, {
  merge: (saved) => ({ tables: Array.isArray(saved?.tables) ? saved.tables : [] }),
});

/** First text-like column is the row's display title. */
export function rowTitle(t: Table, r: Row): string {
  const c = t.columns.find((x) => x.type === 'text') ?? t.columns[0];
  const v = c ? r.cells[c.id] : null;
  return v === null || v === undefined || v === '' ? 'Untitled' : String(v);
}

export const TABLE_TEMPLATES: { name: string; blurb: string; columns: Omit<Column, 'id'>[] }[] = [
  { name: 'Contacts', blurb: 'People, callsigns and how to reach them', columns: [{ name: 'Name', type: 'text' }, { name: 'Callsign', type: 'text' }, { name: 'Phone', type: 'text' }, { name: 'Role', type: 'select', options: ['Family', 'Friend', 'Work', 'Emergency'] }, { name: 'Last contact', type: 'date' }, { name: 'Notes', type: 'text' }] },
  { name: 'Equipment log', blurb: 'Maintenance and test history for your gear', columns: [{ name: 'Item', type: 'text' }, { name: 'Date', type: 'date' }, { name: 'Action', type: 'select', options: ['Tested', 'Charged', 'Repaired', 'Replaced', 'Inspected'] }, { name: 'Hours', type: 'number' }, { name: 'OK', type: 'checkbox' }, { name: 'Notes', type: 'text' }] },
  { name: 'Frequencies', blurb: 'Your own channel plan', columns: [{ name: 'Label', type: 'text' }, { name: 'MHz', type: 'number' }, { name: 'Mode', type: 'select', options: ['FM', 'AM', 'SSB', 'CW', 'Digital', 'LoRa'] }, { name: 'Tone / code', type: 'text' }, { name: 'Licence needed', type: 'checkbox' }, { name: 'Notes', type: 'text' }] },
  { name: 'Reading list', blurb: 'Sources to read, with status', columns: [{ name: 'Title', type: 'text' }, { name: 'Link', type: 'url' }, { name: 'Status', type: 'select', options: ['To read', 'Reading', 'Done'] }, { name: 'Added', type: 'date' }, { name: 'Notes', type: 'text' }] },
];

export function addTable(name: string, columns: Omit<Column, 'id'>[] = [{ name: 'Name', type: 'text' }]): string {
  const id = uid();
  databases.set((s) => ({ tables: [...s.tables, { id, name: name.trim() || 'Table', columns: columns.map((c) => ({ ...c, id: uid() })), rows: [], created: Date.now() }] }));
  return id;
}
export function patchTable(id: string, fn: (t: Table) => Table): void {
  databases.set((s) => ({ tables: s.tables.map((t) => (t.id === id ? fn(t) : t)) }));
}

// ── CSV ──────────────────────────────────────────────────────
export function toCsv(rows: (string | number | boolean | null | undefined)[][]): string {
  const esc = (v: string | number | boolean | null | undefined) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(esc).join(',')).join('\r\n');
}
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
      } else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      out.push(row); row = [];
    } else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); out.push(row); }
  return out.filter((r) => r.some((c) => c.trim() !== ''));
}

// ── References: one item, many views ─────────────────────────
/**
 * A reference names a local item without copying it:
 *   page:<pageId> · bookmark:<kind>:<id> · row:<tableId>:<rowId> · note:<noteId> · node:<nodeId>
 * Graph nodes carry it in `url` as `nexus:<ref>`, canvas cards in `ref`.
 */
export type Ref = string;
export interface Resolved {
  ref: Ref;
  kind: 'page' | 'bookmark' | 'row' | 'note' | 'node';
  title: string;
  snippet: string;
  route: string;
  nodeType: NodeType;
}
const clip = (s: string, n = 160) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

export function resolveRef(ref: Ref): Resolved | null {
  const [kind, a, ...rest] = ref.split(':');
  if (kind === 'page') {
    const p = notebooks.get().pages.find((x) => x.id === a);
    return p ? { ref, kind, title: p.title, snippet: clip(p.body), route: `graph/notes/${p.id}`, nodeType: 'research' } : null;
  }
  if (kind === 'bookmark') {
    const id = rest.join(':');
    const b = bookmarks.get().find((x) => x.kind === a && x.id === id);
    return b ? { ref, kind, title: b.title, snippet: clip(b.note || b.subtitle || b.body || ''), route: `graph/bookmarks/${encodeURIComponent(entityKey(b))}`, nodeType: 'event' } : null;
  }
  if (kind === 'row') {
    const t = databases.get().tables.find((x) => x.id === a);
    const r = t?.rows.find((x) => x.id === rest[0]);
    return t && r ? { ref, kind, title: rowTitle(t, r), snippet: clip(`${t.name} · ${t.columns.slice(1, 4).map((c) => r.cells[c.id]).filter((v) => v !== null && v !== undefined && v !== '').join(' · ')}`), route: `graph/db/${t.id}/${r.id}`, nodeType: 'note' } : null;
  }
  if (kind === 'note') {
    const n = notes.get().find((x) => x.id === a);
    return n ? { ref, kind, title: n.title || 'Untitled note', snippet: clip(n.body), route: 'field/notes', nodeType: 'note' } : null;
  }
  if (kind === 'node') {
    const n = graph.get().nodes.find((x) => x.id === a);
    return n ? { ref, kind, title: n.label, snippet: clip(n.body), route: `graph/node/${n.id}`, nodeType: n.type } : null;
  }
  return null;
}
export const bookmarkRef = (b: Pick<Bookmark, 'kind' | 'id'>): Ref => `bookmark:${b.kind}:${b.id}`;
export const nodeRef = (n: Pick<GraphNode, 'url'>): Ref | null => (n.url?.startsWith('nexus:') ? n.url.slice(6) : null);
export const nodeForRef = (ref: Ref): GraphNode | undefined => graph.get().nodes.find((n) => n.url === `nexus:${ref}`);

/** Put a local item on the graph as a linked node. Returns the existing node when already present. */
export function ensureNode(ref: Ref): string | null {
  const ex = nodeForRef(ref);
  if (ex) return ex.id;
  const r = resolveRef(ref);
  if (!r) return null;
  const t = Date.now();
  const id = uid();
  const node: GraphNode = { id, type: r.nodeType, label: r.title, body: '', tags: [r.kind], x: 0, y: 0, url: `nexus:${ref}`, created: t, updated: t };
  graph.set((g) => {
    const links = [...g.links];
    // A page brings its wiki-links with it when the other end is already on the graph.
    if (r.kind === 'page') {
      const pg = notebooks.get().pages.find((p) => `page:${p.id}` === ref);
      for (const title of wikiLinks(pg?.body ?? '')) {
        const target = resolveLink(title);
        const other = target?.kind === 'node' ? g.nodes.find((n) => n.id === target.id) : target ? g.nodes.find((n) => n.url === `nexus:page:${target.id}`) : undefined;
        if (other && !links.some((l) => l.a === id && l.b === other.id)) links.push({ id: uid(), a: id, b: other.id, label: 'links to' });
      }
    }
    return { ...g, nodes: [...g.nodes, node], links };
  });
  return id;
}

// ── Local search ─────────────────────────────────────────────
export type SearchKind = 'note' | 'page' | 'node' | 'bookmark' | 'waypoint' | 'inventory' | 'equipment' | 'library' | 'checklist' | 'row';
export interface SearchResult {
  kind: SearchKind;
  id: string;
  title: string;
  /** Text around the first match, or the start of the item. */
  snippet: string;
  /** Hash route (without the leading #/) that opens the item. */
  route: string;
  score: number;
}
export const SEARCH_KIND_LABEL: Record<SearchKind, string> = {
  page: 'Notebook pages', note: 'Notes', node: 'Graph nodes', bookmark: 'Bookmarks', row: 'Database rows',
  waypoint: 'Waypoints', inventory: 'Inventory', equipment: 'Equipment', library: 'Reference library', checklist: 'Checklists',
};

interface Doc {
  kind: SearchKind;
  id: string;
  title: string;
  text: string;
  route: string;
  /** Recency, for tie-breaking. */
  t: number;
}

/** Lower-case, strip diacritics, split on anything that is not a letter or digit. */
export function tokenize(s: string): string[] {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 0);
}

function collect(): Doc[] {
  const docs: Doc[] = [];
  for (const n of notes.get()) docs.push({ kind: 'note', id: n.id, title: n.title || 'Untitled note', text: `${n.body} ${n.tags.join(' ')}`, route: 'field/notes', t: n.updated });
  const nb = notebooks.get();
  const bookName = new Map(nb.books.map((b) => [b.id, b.name]));
  for (const p of nb.pages) docs.push({ kind: 'page', id: p.id, title: p.title || 'Untitled', text: `${p.body} ${p.tags.join(' ')} ${bookName.get(p.book) ?? ''}`, route: `graph/notes/${p.id}`, t: p.updated });
  for (const n of graph.get().nodes) docs.push({ kind: 'node', id: n.id, title: n.label, text: `${n.body} ${n.tags.join(' ')} ${n.type}`, route: `graph/node/${n.id}`, t: n.updated });
  for (const b of bookmarks.get()) docs.push({ kind: 'bookmark', id: entityKey(b), title: b.title, text: `${b.subtitle ?? ''} ${b.note ?? ''} ${(b.tags ?? []).join(' ')} ${b.kind} ${b.source ?? ''} ${b.body ?? ''} ${Object.values(b.facts ?? {}).join(' ')}`, route: `graph/bookmarks/${encodeURIComponent(entityKey(b))}`, t: b.savedAt });
  for (const w of waypoints.get()) docs.push({ kind: 'waypoint', id: w.id, title: w.name, text: `${w.note ?? ''} ${w.lat.toFixed(4)} ${w.lon.toFixed(4)}`, route: 'field/waypoints', t: w.created });
  for (const i of inventory.get()) docs.push({ kind: 'inventory', id: i.id, title: i.name, text: `${i.category} ${i.location ?? ''} ${i.note ?? ''}`, route: 'field/inventory', t: 0 });
  for (const e of equipment.get()) docs.push({ kind: 'equipment', id: e.id, title: e.name, text: `${e.kind} ${e.notes} ${Object.entries(e.fields).map(([k, v]) => `${k} ${v}`).join(' ')}`, route: 'comms/equipment', t: 0 });
  for (const l of library.get()) docs.push({ kind: 'library', id: l.id, title: l.title, text: `${l.category} ${l.body}`, route: 'field/library', t: l.updated });
  for (const c of checklists.get().custom) docs.push({ kind: 'checklist', id: c.id, title: c.name, text: c.items.map((i) => i.text).join(' · '), route: 'field/checklists', t: 0 });
  for (const t of databases.get().tables) {
    for (const r of t.rows) docs.push({ kind: 'row', id: `${t.id}:${r.id}`, title: rowTitle(t, r), text: `${t.name} ${t.columns.map((c) => { const v = r.cells[c.id]; return v === null || v === undefined || typeof v === 'boolean' ? '' : String(v); }).join(' ')}`, route: `graph/db/${t.id}/${r.id}`, t: r.updated });
  }
  return docs;
}

interface Index {
  docs: Doc[];
  /** token → doc index → weight (title hits weigh more). */
  post: Map<string, Map<number, number>>;
  /** Sorted vocabulary, for prefix lookups. */
  vocab: string[];
}
let index: Index | null = null;
let watching = false;

function build(): Index {
  const docs = collect();
  const post = new Map<string, Map<number, number>>();
  const add = (tok: string, i: number, w: number) => {
    let m = post.get(tok);
    if (!m) post.set(tok, (m = new Map()));
    m.set(i, (m.get(i) ?? 0) + w);
  };
  docs.forEach((d, i) => {
    for (const t of tokenize(d.title)) add(t, i, 4);
    const seen = new Map<string, number>();
    for (const t of tokenize(d.text)) seen.set(t, (seen.get(t) ?? 0) + 1);
    // Dampened term frequency: the tenth mention matters less than the first.
    for (const [t, n] of seen) add(t, i, 1 + Math.log(n));
  });
  return { docs, post, vocab: [...post.keys()].sort() };
}

function ensureIndex(): Index {
  if (!watching) {
    watching = true;
    // Any change to any indexed store marks the index stale; it is rebuilt on the next search.
    for (const s of [notes, notebooks, graph, bookmarks, waypoints, inventory, equipment, library, checklists, databases]) s.subscribe(() => { index = null; });
  }
  return (index ??= build());
}

/** Tokens in the vocabulary that start with `prefix` (binary search on the sorted list). */
function prefixed(vocab: string[], prefix: string, cap = 60): string[] {
  let lo = 0, hi = vocab.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (vocab[mid] < prefix) lo = mid + 1; else hi = mid;
  }
  const out: string[] = [];
  for (let i = lo; i < vocab.length && out.length < cap && vocab[i].startsWith(prefix); i++) out.push(vocab[i]);
  return out;
}

function snippetFor(d: Doc, terms: string[]): string {
  const text = d.text.replace(/\s+/g, ' ').trim();
  const low = text.toLowerCase();
  let at = -1;
  for (const t of terms) {
    const i = low.indexOf(t);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return text.slice(0, 140) + (text.length > 140 ? '…' : '');
  const start = Math.max(0, at - 40);
  return (start > 0 ? '…' : '') + text.slice(start, start + 150) + (start + 150 < text.length ? '…' : '');
}

/**
 * Search everything stored on this device. Every query word must match (as a whole
 * word or a prefix); results are ranked by where and how often they match.
 */
export function searchLocal(query: string, limit = 30): SearchResult[] {
  const terms = [...new Set(tokenize(query))];
  if (!terms.length) return [];
  const ix = ensureIndex();
  let scores: Map<number, number> | null = null;
  for (const term of terms) {
    const hit = new Map<number, number>();
    for (const tok of prefixed(ix.vocab, term)) {
      // An exact word beats a prefix of a longer word.
      const factor = tok === term ? 1 : 0.6;
      for (const [i, w] of ix.post.get(tok)!) hit.set(i, Math.max(hit.get(i) ?? 0, w * factor));
    }
    if (!scores) scores = hit;
    else {
      const next = new Map<number, number>();
      for (const [i, w] of scores) { const h = hit.get(i); if (h !== undefined) next.set(i, w + h); }
      scores = next;
    }
    if (!scores.size) return [];
  }
  const phrase = terms.length > 1 ? terms.join(' ') : '';
  const out: SearchResult[] = [];
  for (const [i, raw] of scores!) {
    const d = ix.docs[i];
    let score = raw;
    const title = d.title.toLowerCase();
    if (phrase && title.includes(phrase)) score += 6;
    else if (phrase && d.text.toLowerCase().includes(phrase)) score += 2;
    if (title === query.trim().toLowerCase()) score += 8;
    out.push({ kind: d.kind, id: d.id, title: d.title, snippet: snippetFor(d, terms), route: d.route, score: Math.round(score * 100) / 100 });
  }
  const recency = new Map(ix.docs.map((d) => [`${d.kind}:${d.id}`, d.t]));
  out.sort((a, b) => b.score - a.score || (recency.get(`${b.kind}:${b.id}`) ?? 0) - (recency.get(`${a.kind}:${a.id}`) ?? 0));
  return out.slice(0, limit);
}

/** Number of items the search covers, per kind. */
export function searchStats(): Record<SearchKind, number> {
  const out = { note: 0, page: 0, node: 0, bookmark: 0, waypoint: 0, inventory: 0, equipment: 0, library: 0, checklist: 0, row: 0 } as Record<SearchKind, number>;
  for (const d of ensureIndex().docs) out[d.kind]++;
  return out;
}

// ── Whole knowledge base export / import ─────────────────────
export interface KnowledgeBundle {
  app: 'nexus-knowledge';
  version: 1;
  exported: string;
  graph: ReturnType<typeof graph.get>;
  notebooks: ReturnType<typeof notebooks.get>;
  boards: ReturnType<typeof boards.get>;
  databases: ReturnType<typeof databases.get>;
  bookmarks: Bookmark[];
}
export function exportKnowledge(): KnowledgeBundle {
  return { app: 'nexus-knowledge', version: 1, exported: new Date().toISOString(), graph: graph.get(), notebooks: notebooks.get(), boards: boards.get(), databases: databases.get(), bookmarks: bookmarks.get() };
}
/** Merge a bundle into this device: items with the same id are replaced, everything else is kept. */
export function importKnowledge(j: any): { added: number; replaced: number } {
  if (j?.app !== 'nexus-knowledge' || typeof j !== 'object') throw new Error('Not a NEXUS knowledge file');
  let added = 0, replaced = 0;
  const mergeById = <T extends { id: string }>(cur: T[], inc: unknown, key: (x: T) => string = (x) => x.id): T[] => {
    if (!Array.isArray(inc)) return cur;
    const map = new Map(cur.map((x) => [key(x), x]));
    for (const x of inc as T[]) {
      if (!x || typeof (x as any).id !== 'string') continue;
      if (map.has(key(x))) replaced++; else added++;
      map.set(key(x), x);
    }
    return [...map.values()];
  };
  if (j.graph) {
    graph.set((g) => {
      const nodes = mergeById(g.nodes, j.graph.nodes);
      const ids = new Set(nodes.map((n) => n.id));
      return { ...g, seeded: true, nodes, links: mergeById(g.links, j.graph.links).filter((l) => ids.has(l.a) && ids.has(l.b)) };
    });
  }
  if (j.notebooks) notebooks.set((s) => ({ books: mergeById(s.books, j.notebooks.books), pages: mergeById(s.pages, j.notebooks.pages).map((p) => ({ ...p, tags: p.tags ?? [], history: p.history ?? [] })) }));
  if (j.boards) boards.set((s) => ({ boards: mergeById(s.boards, j.boards.boards) }));
  if (j.databases) databases.set((s) => ({ tables: mergeById(s.tables, j.databases.tables) }));
  if (j.bookmarks) bookmarks.set((s) => mergeById(s, j.bookmarks, (b) => entityKey(b)));
  return { added, replaced };
}

const mdEscape = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
/** One Markdown document holding the readable parts of the knowledge base. */
export function knowledgeMarkdown(): string {
  const out: string[] = [`# NEXUS knowledge base`, '', `Exported ${new Date().toISOString()}`, ''];
  const nb = notebooks.get();
  for (const b of nb.books) {
    out.push(`# Notebook: ${b.name}`, '');
    for (const p of nb.pages.filter((x) => x.book === b.id)) out.push(`## ${p.title}`, p.tags.length ? `Tags: ${p.tags.map((t) => `#${t}`).join(' ')}` : '', '', p.body, '');
  }
  const g = graph.get();
  if (g.nodes.length) {
    out.push('# Graph', '');
    const label = new Map(g.nodes.map((n) => [n.id, n.label]));
    for (const n of g.nodes) {
      out.push(`## ${n.label}`, `*${n.type}*${n.tags.length ? ` · ${n.tags.map((t) => `#${t}`).join(' ')}` : ''}`, '', n.body, '');
      const rel = g.links.filter((l) => l.a === n.id).map((l) => `- ${l.label || 'related to'} → [[${label.get(l.b)}]]`);
      if (rel.length) out.push(...rel, '');
    }
  }
  const bm = bookmarks.get();
  if (bm.length) {
    out.push('# Bookmarks', '');
    for (const b of bm) out.push(`- **${b.title}** (${b.kind}${b.time ? `, ${new Date(b.time).toISOString().slice(0, 16)}Z` : ''})${b.url ? ` — ${b.url}` : ''}${b.note ? `\n  ${b.note}` : ''}`);
    out.push('');
  }
  for (const t of databases.get().tables) {
    out.push(`# Table: ${t.name}`, '', `| ${t.columns.map((c) => mdEscape(c.name)).join(' | ')} |`, `| ${t.columns.map(() => '---').join(' | ')} |`);
    for (const r of t.rows) out.push(`| ${t.columns.map((c) => { const v = r.cells[c.id]; return v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : mdEscape(String(v)); }).join(' | ')} |`);
    out.push('');
  }
  return out.join('\n');
}

// Stores created outside the boot path miss the boot-time hydration pass.
export const knowledgeReady: Promise<unknown> = Promise.all([notebooks.hydrate(), boards.hydrate(), databases.hydrate()]);
