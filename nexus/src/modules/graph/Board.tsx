import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { uid, useStore } from '../../core/store';
import { go } from '../../core/router';
import { palette } from '../../core/settings';
import { boards, resolveRef, searchLocal, type Board, type BoardCard, type BoardLink, type Ref, type SearchResult } from '../../core/knowledge';
import { bookmarks } from '../../core/dossier';
import { notebooks } from '../../core/knowledge';
import { ConfirmBtn, Icon, Sheet, downloadFile, toast, useSize } from '../../ui';

const COLORS = ['', 'ac', 'blue', 'ok', 'warn', 'crit', 'vio'] as const;
const GRID = 16;
const MAX_IMAGE_SIDE = 1280;
const MAX_IMAGE_BYTES = 700_000;
const cssColor = (c?: string) => (c ? `var(--${c})` : 'var(--line3)');

export function newBoard(name = 'Board 1'): string {
  const id = uid();
  boards.set((s) => ({ boards: [...s.boards, { id, name, cards: [], links: [], updated: Date.now() }] }));
  return id;
}
/** Drop a reference card on the most recently used board (creating one if needed). */
export function addRefToBoard(ref: Ref): string {
  let list = boards.get().boards;
  if (!list.length) { newBoard(); list = boards.get().boards; }
  const b = [...list].sort((x, y) => y.updated - x.updated)[0];
  if (b.cards.some((c) => c.ref === ref)) return b.id;
  const n = b.cards.length;
  const k = b.view?.k ?? 1;
  const cx = b.view ? (180 - b.view.tx) / k : 0, cy = b.view ? (160 - b.view.ty) / k : 0;
  const card: BoardCard = { id: uid(), kind: 'ref', ref, x: Math.round((cx + (n % 4) * 24) / GRID) * GRID, y: Math.round((cy + (n % 4) * 24) / GRID) * GRID, w: 224, h: 96 };
  boards.set((s) => ({ boards: s.boards.map((x) => (x.id === b.id ? { ...x, cards: [...x.cards, card], updated: Date.now() } : x)) }));
  return b.id;
}

/** Point where the segment from a card's centre towards (tx, ty) leaves the card. */
function edgePoint(c: BoardCard, tx: number, ty: number): [number, number] {
  const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
  const dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const s = Math.min(dx ? c.w / 2 / Math.abs(dx) : Infinity, dy ? c.h / 2 / Math.abs(dy) : Infinity);
  return [cx + dx * s, cy + dy * s];
}

async function fileToDataUrl(f: File): Promise<{ src: string; w: number; h: number }> {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('That file is not an image this browser can read')); img.src = url; });
    let scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    for (let attempt = 0; attempt < 5; attempt++) {
      const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      cv.getContext('2d')!.drawImage(img, 0, 0, w, h);
      const src = cv.toDataURL('image/jpeg', 0.82);
      // Base64 is 4/3 the size of the bytes it encodes.
      if (src.length * 0.75 <= MAX_IMAGE_BYTES) return { src, w, h };
      scale *= 0.7;
    }
    throw new Error('Image is too large to store even after shrinking');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const t = line ? `${line} ${word}` : word;
      if (ctx.measureText(t).width > maxW && line) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}

async function renderPng(b: Board): Promise<Blob | null> {
  if (!b.cards.length) return null;
  const p = palette();
  const pad = 40;
  const x0 = Math.min(...b.cards.map((c) => c.x)) - pad, y0 = Math.min(...b.cards.map((c) => c.y)) - pad;
  const x1 = Math.max(...b.cards.map((c) => c.x + c.w)) + pad, y1 = Math.max(...b.cards.map((c) => c.y + c.h)) + pad;
  const scale = Math.min(2, 4096 / Math.max(x1 - x0, y1 - y0));
  const cv = document.createElement('canvas');
  cv.width = Math.round((x1 - x0) * scale); cv.height = Math.round((y1 - y0) * scale);
  const ctx = cv.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.translate(-x0, -y0);
  ctx.fillStyle = p.bg0;
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  const col = (c?: string) => (c ? ((p as Record<string, string>)[c] ?? p.line3) : p.line3);
  const sorted = [...b.cards].sort((a, c) => +(c.kind === 'frame') - +(a.kind === 'frame'));
  for (const c of sorted.filter((x) => x.kind === 'frame')) {
    ctx.strokeStyle = col(c.color); ctx.setLineDash([6, 4]); ctx.lineWidth = 1;
    ctx.strokeRect(c.x + 0.5, c.y + 0.5, c.w, c.h);
    ctx.setLineDash([]);
    ctx.fillStyle = p.tx1; ctx.font = `600 11px ${p.mono}`;
    ctx.fillText((c.text || 'Group').toUpperCase(), c.x + 8, c.y + 16);
  }
  const byId = new Map(b.cards.map((c) => [c.id, c]));
  ctx.font = `10px ${p.mono}`;
  for (const l of b.links) {
    const a = byId.get(l.a), z = byId.get(l.b);
    if (!a || !z) continue;
    const [ax, ay] = edgePoint(a, z.x + z.w / 2, z.y + z.h / 2), [bx, by] = edgePoint(z, a.x + a.w / 2, a.y + a.h / 2);
    ctx.strokeStyle = p.tx2; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    const ang = Math.atan2(by - ay, bx - ax);
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx - 8 * Math.cos(ang - 0.4), by - 8 * Math.sin(ang - 0.4)); ctx.moveTo(bx, by); ctx.lineTo(bx - 8 * Math.cos(ang + 0.4), by - 8 * Math.sin(ang + 0.4)); ctx.stroke();
    if (l.label) { ctx.fillStyle = p.tx1; ctx.textAlign = 'center'; ctx.fillText(l.label, (ax + bx) / 2, (ay + by) / 2 - 4); ctx.textAlign = 'left'; }
  }
  for (const c of sorted.filter((x) => x.kind !== 'frame')) {
    ctx.fillStyle = p.bg1; ctx.fillRect(c.x, c.y, c.w, c.h);
    if (c.kind === 'image' && c.src) {
      const img = new Image();
      await new Promise<void>((res) => { img.onload = () => res(); img.onerror = () => res(); img.src = c.src!; });
      if (img.naturalWidth) ctx.drawImage(img, c.x, c.y, c.w, c.h);
    } else {
      const r = c.kind === 'ref' && c.ref ? resolveRef(c.ref) : null;
      ctx.save();
      ctx.beginPath(); ctx.rect(c.x, c.y, c.w, c.h); ctx.clip();
      let y = c.y + 18;
      if (c.kind === 'ref') {
        ctx.fillStyle = p.ac; ctx.font = `600 9px ${p.mono}`;
        ctx.fillText((r?.kind ?? 'missing').toUpperCase(), c.x + 10, y); y += 16;
        ctx.fillStyle = p.tx0; ctx.font = `600 13px sans-serif`;
        for (const line of wrap(ctx, r?.title ?? 'Item no longer exists', c.w - 20).slice(0, 2)) { ctx.fillText(line, c.x + 10, y); y += 17; }
        ctx.fillStyle = p.tx2; ctx.font = `11px sans-serif`;
        for (const line of wrap(ctx, r?.snippet ?? '', c.w - 20)) { ctx.fillText(line, c.x + 10, y); y += 15; }
      } else {
        ctx.fillStyle = p.tx0; ctx.font = `13px sans-serif`;
        for (const line of wrap(ctx, c.text ?? '', c.w - 20)) { ctx.fillText(line, c.x + 10, y); y += 18; }
      }
      ctx.restore();
    }
    ctx.strokeStyle = col(c.color); ctx.lineWidth = 1;
    ctx.strokeRect(c.x + 0.5, c.y + 0.5, c.w, c.h);
    if (c.color) { ctx.fillStyle = col(c.color); ctx.fillRect(c.x, c.y, 3, c.h); }
  }
  return new Promise((res) => cv.toBlob((blob) => res(blob), 'image/png'));
}

type Snap = { cards: BoardCard[]; links: BoardLink[] };
type Gesture =
  | { mode: 'pan'; sx: number; sy: number; tx: number; ty: number; moved: boolean }
  | { mode: 'pinch'; d0: number; k0: number; moved: true }
  | { mode: 'move'; sx: number; sy: number; ids: string[]; start: Map<string, { x: number; y: number }>; before: Snap; moved: boolean; id: string }
  | { mode: 'resize'; sx: number; sy: number; id: string; w: number; h: number; before: Snap; moved: boolean }
  | { mode: 'marquee'; sx: number; sy: number; moved: boolean };

export default function BoardView({ boardId }: { boardId: string }) {
  const s = useStore(boards);
  const board = s.boards.find((b) => b.id === boardId) ?? [...s.boards].sort((a, b) => b.updated - a.updated)[0];
  const [stageRef, size] = useSize<HTMLDivElement>();
  const layer = useRef<HTMLDivElement>(null);
  const view = useRef({ k: 1, tx: 0, ty: 0 });
  const [zoom, setZoom] = useState(100);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [selLink, setSelLink] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [tool, setTool] = useState<'pan' | 'select' | 'connect'>('pan');
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [snap, setSnap] = useState(true);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [menu, setMenu] = useState(false);
  const [picker, setPicker] = useState(false);
  const undo = useRef<Snap[]>([]);
  const redo = useRef<Snap[]>([]);
  const [, bump] = useState(0);
  const imgInput = useRef<HTMLInputElement>(null);
  const jsonInput = useRef<HTMLInputElement>(null);
  const id = board?.id;

  const applyView = useCallback(() => {
    const { k, tx, ty } = view.current;
    if (layer.current) layer.current.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`;
    const st = stageRef.current;
    if (st) { st.style.backgroundSize = `${GRID * 2 * k}px ${GRID * 2 * k}px`; st.style.backgroundPosition = `${tx}px ${ty}px`; }
    setZoom(Math.round(k * 100));
  }, [stageRef]);

  const saveView = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const persistView = () => {
    clearTimeout(saveView.current);
    saveView.current = setTimeout(() => {
      const v = { ...view.current };
      boards.set((st) => ({ boards: st.boards.map((b) => (b.id === id ? { ...b, view: v } : b)) }));
    }, 500);
  };
  useEffect(() => () => clearTimeout(saveView.current), []);

  /** Change the board. `record` pushes the previous state onto the undo stack. */
  const change = useCallback((fn: (b: Board) => Partial<Board>, record = true) => {
    boards.set((st) => ({
      boards: st.boards.map((b) => {
        if (b.id !== id) return b;
        if (record) { undo.current = [...undo.current.slice(-59), { cards: b.cards, links: b.links }]; redo.current = []; }
        return { ...b, ...fn(b), updated: Date.now() };
      }),
    }));
    bump((n) => n + 1);
  }, [id]);
  const pushUndo = (before: Snap) => { undo.current = [...undo.current.slice(-59), before]; redo.current = []; bump((n) => n + 1); };
  const doUndo = () => {
    const prev = undo.current.pop();
    if (!prev || !board) return;
    redo.current.push({ cards: board.cards, links: board.links });
    change(() => prev, false);
    setSel(new Set()); setEditing(null);
  };
  const doRedo = () => {
    const next = redo.current.pop();
    if (!next || !board) return;
    undo.current.push({ cards: board.cards, links: board.links });
    change(() => next, false);
    setSel(new Set()); setEditing(null);
  };

  const fit = useCallback(() => {
    const st = stageRef.current;
    const b = boards.get().boards.find((x) => x.id === id);
    if (!st || !b) return;
    const cw = st.clientWidth, ch = st.clientHeight;
    if (!b.cards.length) { view.current = { k: 1, tx: cw / 2, ty: ch / 2 }; return applyView(); }
    const x0 = Math.min(...b.cards.map((c) => c.x)), y0 = Math.min(...b.cards.map((c) => c.y));
    const x1 = Math.max(...b.cards.map((c) => c.x + c.w)), y1 = Math.max(...b.cards.map((c) => c.y + c.h));
    const k = Math.max(0.15, Math.min(1.25, Math.min((cw - 48) / (x1 - x0), (ch - 48) / (y1 - y0))));
    view.current = { k, tx: cw / 2 - ((x0 + x1) / 2) * k, ty: ch / 2 - ((y0 + y1) / 2) * k };
    applyView();
    persistView();
  }, [id, applyView, stageRef]); // eslint-disable-line

  // Switching boards restores that board's saved view (or fits it).
  const inited = useRef('');
  useEffect(() => {
    if (!id || !size.w || inited.current === id) return;
    inited.current = id;
    undo.current = []; redo.current = [];
    setSel(new Set()); setSelLink(null); setEditing(null); setConnectFrom(null);
    const b = boards.get().boards.find((x) => x.id === id);
    if (b?.view) { view.current = { ...b.view }; applyView(); } else fit();
  }, [id, size.w, applyView, fit]);

  const toWorld = (cx: number, cy: number) => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: (cx - r.left - view.current.tx) / view.current.k, y: (cy - r.top - view.current.ty) / view.current.k };
  };
  const local = (e: { clientX: number; clientY: number }) => { const r = stageRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const zoomAt = (x: number, y: number, k: number) => {
    const nk = Math.max(0.15, Math.min(3, k));
    const wx = (x - view.current.tx) / view.current.k, wy = (y - view.current.ty) / view.current.k;
    view.current = { k: nk, tx: x - wx * nk, ty: y - wy * nk };
    applyView(); persistView();
  };
  const centreWorld = () => { const st = stageRef.current!; return { x: (st.clientWidth / 2 - view.current.tx) / view.current.k, y: (st.clientHeight / 2 - view.current.ty) / view.current.k }; };
  const q = (v: number) => (snap ? Math.round(v / GRID) * GRID : Math.round(v));

  const addCard = (c: Partial<BoardCard> & { kind: BoardCard['kind'] }, at?: { x: number; y: number }) => {
    const w = c.w ?? (c.kind === 'frame' ? 320 : 208), h = c.h ?? (c.kind === 'frame' ? 224 : 96);
    const p = at ?? centreWorld();
    const n = board?.cards.length ?? 0;
    const card: BoardCard = { id: uid(), x: q(p.x - w / 2 + (at ? 0 : (n % 5) * GRID)), y: q(p.y - h / 2 + (at ? 0 : (n % 5) * GRID)), w, h, ...c };
    change((b) => ({ cards: [...b.cards, card] }));
    setSel(new Set([card.id])); setSelLink(null);
    return card.id;
  };
  const remove = (ids: Set<string>) => {
    if (!ids.size) return;
    change((b) => ({ cards: b.cards.filter((c) => !ids.has(c.id)), links: b.links.filter((l) => !ids.has(l.a) && !ids.has(l.b)) }));
    setSel(new Set()); setEditing(null);
  };
  const duplicate = () => {
    if (!board || !sel.size) return;
    const map = new Map<string, string>();
    const copies = board.cards.filter((c) => sel.has(c.id)).map((c) => { const nid = uid(); map.set(c.id, nid); return { ...c, id: nid, x: c.x + GRID * 2, y: c.y + GRID * 2 }; });
    const links = board.links.filter((l) => map.has(l.a) && map.has(l.b)).map((l) => ({ ...l, id: uid(), a: map.get(l.a)!, b: map.get(l.b)! }));
    change((b) => ({ cards: [...b.cards, ...copies], links: [...b.links, ...links] }));
    setSel(new Set(copies.map((c) => c.id)));
  };

  // ── Pointer handling ───────────────────────────────────────
  const ptr = useRef(new Map<number, { x: number; y: number }>());
  const gs = useRef<Gesture | null>(null);
  const lastTap = useRef({ t: 0, id: '' });

  const down = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('textarea, input, .bd-noptr') || !board) return;
    const p = local(e);
    ptr.current.set(e.pointerId, p);
    stageRef.current!.setPointerCapture(e.pointerId);
    if (ptr.current.size === 2) {
      const [a, b] = [...ptr.current.values()];
      // A second finger cancels whatever the first one started.
      const g = gs.current;
      if (g && (g.mode === 'move' || g.mode === 'resize') && g.moved) change(() => g.before, false);
      setMarquee(null);
      gs.current = { mode: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), k0: view.current.k, moved: true };
      return;
    }
    const before = { cards: board.cards, links: board.links };
    const handle = t.closest<HTMLElement>('[data-handle]');
    const cardEl = t.closest<HTMLElement>('[data-card]');
    if (handle && cardEl) {
      const c = board.cards.find((x) => x.id === cardEl.dataset.card)!;
      gs.current = { mode: 'resize', sx: p.x, sy: p.y, id: c.id, w: c.w, h: c.h, before, moved: false };
      return;
    }
    if (cardEl && tool !== 'connect') {
      const cid = cardEl.dataset.card!;
      let ids = sel.has(cid) ? [...sel] : [cid];
      // A frame carries the cards whose centre sits inside it.
      const extra = new Set(ids);
      for (const fid of ids) {
        const f = board.cards.find((c) => c.id === fid);
        if (f?.kind !== 'frame') continue;
        for (const c of board.cards) if (c.kind !== 'frame' && c.x + c.w / 2 > f.x && c.x + c.w / 2 < f.x + f.w && c.y + c.h / 2 > f.y && c.y + c.h / 2 < f.y + f.h) extra.add(c.id);
      }
      ids = [...extra];
      gs.current = { mode: 'move', sx: p.x, sy: p.y, ids, start: new Map(board.cards.filter((c) => extra.has(c.id)).map((c) => [c.id, { x: c.x, y: c.y }])), before, moved: false, id: cid };
      return;
    }
    if (!cardEl && (tool === 'select' || e.shiftKey)) { gs.current = { mode: 'marquee', sx: p.x, sy: p.y, moved: false }; return; }
    gs.current = { mode: 'pan', sx: p.x, sy: p.y, tx: view.current.tx, ty: view.current.ty, moved: false };
  };

  const move = (e: React.PointerEvent) => {
    const g = gs.current;
    if (!g || !ptr.current.has(e.pointerId)) return;
    const p = local(e);
    ptr.current.set(e.pointerId, p);
    if (g.mode === 'pinch') {
      if (ptr.current.size < 2) return;
      const [a, b] = [...ptr.current.values()];
      return zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, g.k0 * (Math.hypot(a.x - b.x, a.y - b.y) / (g.d0 || 1)));
    }
    if (!g.moved && Math.hypot(p.x - g.sx, p.y - g.sy) < 5) return;
    g.moved = true;
    const k = view.current.k;
    if (g.mode === 'pan') { view.current = { k, tx: g.tx + p.x - g.sx, ty: g.ty + p.y - g.sy }; applyView(); }
    else if (g.mode === 'move') {
      const dx = (p.x - g.sx) / k, dy = (p.y - g.sy) / k;
      // Snap the grabbed card; the rest keep their offset from it.
      const lead = g.start.get(g.id)!;
      const ox = q(lead.x + dx) - lead.x, oy = q(lead.y + dy) - lead.y;
      change((b) => ({ cards: b.cards.map((c) => { const st = g.start.get(c.id); return st ? { ...c, x: st.x + ox, y: st.y + oy } : c; }) }), false);
    } else if (g.mode === 'resize') {
      const dx = (p.x - g.sx) / k, dy = (p.y - g.sy) / k;
      change((b) => ({ cards: b.cards.map((c) => (c.id === g.id ? { ...c, w: Math.max(96, q(g.w + dx)), h: Math.max(48, q(g.h + dy)) } : c)) }), false);
    } else if (g.mode === 'marquee') {
      setMarquee({ x: Math.min(g.sx, p.x), y: Math.min(g.sy, p.y), w: Math.abs(p.x - g.sx), h: Math.abs(p.y - g.sy) });
    }
  };

  const up = (e: React.PointerEvent) => {
    const g = gs.current;
    const p = ptr.current.get(e.pointerId);
    ptr.current.delete(e.pointerId);
    if (!g || !board) return;
    if (g.mode === 'pinch') { if (ptr.current.size < 2) gs.current = null; return; }
    gs.current = null;
    const t = e.target as HTMLElement;
    if (g.mode === 'pan' && g.moved) return persistView();
    if ((g.mode === 'move' || g.mode === 'resize') && g.moved) return pushUndo(g.before);
    if (g.mode === 'marquee') {
      if (g.moved && p) {
        const a = toWorld(Math.min(g.sx, p.x) + stageRef.current!.getBoundingClientRect().left, Math.min(g.sy, p.y) + stageRef.current!.getBoundingClientRect().top);
        const k = view.current.k;
        const w = Math.abs(p.x - g.sx) / k, h = Math.abs(p.y - g.sy) / k;
        setSel(new Set(board.cards.filter((c) => c.x < a.x + w && c.x + c.w > a.x && c.y < a.y + h && c.y + c.h > a.y).map((c) => c.id)));
      } else setSel(new Set());
      setMarquee(null);
      return;
    }
    // A tap.
    const cid = g.mode === 'move' ? g.id : '';
    const now = performance.now();
    const dbl = now - lastTap.current.t < 340 && lastTap.current.id === cid;
    lastTap.current = { t: dbl ? 0 : now, id: cid };
    const linkEl = (document.elementFromPoint(e.clientX, e.clientY) as Element | null)?.closest?.('[data-link]') as HTMLElement | SVGElement | null;
    if (tool === 'connect') {
      const el = (t.closest('[data-card]') ?? document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-card]')) as HTMLElement | null;
      const target = el?.dataset.card;
      if (!target) return setConnectFrom(null);
      if (!connectFrom) return setConnectFrom(target);
      if (connectFrom !== target && !board.links.some((l) => (l.a === connectFrom && l.b === target) || (l.a === target && l.b === connectFrom))) {
        const lid = uid();
        change((b) => ({ links: [...b.links, { id: lid, a: connectFrom, b: target }] }));
        setSelLink(lid); setSel(new Set());
      }
      return setConnectFrom(null);
    }
    if (cid) {
      setSelLink(null);
      if (dbl) {
        const c = board.cards.find((x) => x.id === cid);
        if (c?.kind === 'ref' && c.ref) { const r = resolveRef(c.ref); if (r) go(r.route); return; }
        if (c?.kind !== 'image') setEditing(cid);
        return setSel(new Set([cid]));
      }
      if (e.shiftKey || e.ctrlKey || e.metaKey || tool === 'select') return setSel((prev) => { const n = new Set(prev); n.has(cid) ? n.delete(cid) : n.add(cid); return n; });
      return setSel(new Set([cid]));
    }
    if (linkEl) { setSelLink((linkEl as HTMLElement).dataset.link ?? linkEl.getAttribute('data-link')); setSel(new Set()); return; }
    setEditing(null); setSelLink(null);
    if (dbl && p) {
      const w = toWorld(e.clientX, e.clientY);
      const nid = addCard({ kind: 'text', text: '' }, w);
      setEditing(nid);
      return;
    }
    setSel(new Set());
  };

  const wheel = useCallback((e: WheelEvent) => {
    if ((e.target as HTMLElement).closest('textarea')) return;
    e.preventDefault();
    const r = stageRef.current!.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > Math.abs(e.deltaX) * 2) zoomAt(e.clientX - r.left, e.clientY - r.top, view.current.k * Math.exp(-e.deltaY * 0.0016));
    else { view.current = { ...view.current, tx: view.current.tx - e.deltaX, ty: view.current.ty - e.deltaY }; applyView(); persistView(); }
  }, [applyView]); // eslint-disable-line
  useEffect(() => {
    const st = stageRef.current;
    st?.addEventListener('wheel', wheel, { passive: false });
    return () => st?.removeEventListener('wheel', wheel);
  }, [wheel, stageRef, id]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '') || document.querySelector('.sheet')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); }
      else if (mod && e.key.toLowerCase() === 'a' && board) { e.preventDefault(); setSel(new Set(board.cards.map((c) => c.id))); }
      else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (sel.size) { e.preventDefault(); remove(sel); }
        else if (selLink) { e.preventDefault(); change((b) => ({ links: b.links.filter((l) => l.id !== selLink) })); setSelLink(null); }
      } else if (e.key === 'Escape') { setSel(new Set()); setSelLink(null); setConnectFrom(null); setEditing(null); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const byId = useMemo(() => new Map((board?.cards ?? []).map((c) => [c.id, c])), [board?.cards]);

  if (!board) {
    return (
      <div className="state" style={{ minHeight: 320 }}>
        <b>Canvas</b>
        An endless board for arranging thoughts: text cards, pictures, your saved pages and bookmarks, and arrows between them.
        <button className="btn pri sm" onClick={() => go(`graph/canvas/${newBoard()}`)}><Icon name="plus" size={13} />Create a board</button>
      </div>
    );
  }

  const one = sel.size === 1 ? byId.get([...sel][0]) : undefined;
  const link = selLink ? board.links.find((l) => l.id === selLink) : undefined;
  const sorted = [...board.cards].sort((a, b) => +(b.kind === 'frame') - +(a.kind === 'frame'));
  const onImage = async (f: File) => {
    try {
      const { src, w, h } = await fileToDataUrl(f);
      const cw = Math.min(320, w), chh = Math.round((cw / w) * h);
      addCard({ kind: 'image', src, w: cw, h: chh, text: f.name });
    } catch (e: any) { toast(e.message, true); }
  };
  const onJson = async (f: File) => {
    try {
      const j = JSON.parse(await f.text());
      const src = j.board ?? j;
      if (!Array.isArray(src.cards)) throw new Error('not a board file');
      const nid = uid();
      const cards: BoardCard[] = src.cards.filter((c: any) => c && typeof c.id === 'string' && ['text', 'frame', 'image', 'ref'].includes(c.kind) && [c.x, c.y, c.w, c.h].every(Number.isFinite)).map((c: any) => ({ id: c.id, kind: c.kind, x: c.x, y: c.y, w: c.w, h: c.h, text: c.text === undefined ? undefined : String(c.text), color: COLORS.includes(c.color) ? c.color : undefined, src: typeof c.src === 'string' && c.src.startsWith('data:image/') ? c.src : undefined, ref: typeof c.ref === 'string' ? c.ref : undefined }));
      const ids = new Set(cards.map((c) => c.id));
      const links: BoardLink[] = (Array.isArray(src.links) ? src.links : []).filter((l: any) => l && ids.has(l.a) && ids.has(l.b)).map((l: any) => ({ id: String(l.id ?? uid()), a: l.a, b: l.b, label: l.label ? String(l.label) : undefined }));
      boards.set((st) => ({ boards: [...st.boards, { id: nid, name: `${String(src.name ?? 'Imported')}`, cards, links, updated: Date.now() }] }));
      go(`graph/canvas/${nid}`);
      toast(`Imported ${cards.length} cards`);
    } catch (e: any) { toast(`Import failed: ${e.message}`, true); }
  };

  return (
    <div className="bd">
      <div className="bd-bar">
        <select className="sel bd-pick" value={board.id} aria-label="Board" onChange={(e) => go(`graph/canvas/${e.target.value}`)}>
          {s.boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <button className="btn sm pri" onClick={() => setEditing(addCard({ kind: 'text', text: '' }))}><Icon name="plus" size={13} />Text</button>
        <button className="btn sm" onClick={() => addCard({ kind: 'frame', text: 'Group' })}>Frame</button>
        <button className="btn sm" onClick={() => imgInput.current?.click()}>Image</button>
        <button className="btn sm" onClick={() => setPicker(true)}>Saved item</button>
        <span className="bd-sep" />
        <button className={`btn sm ${tool === 'connect' ? 'on' : ''}`} aria-pressed={tool === 'connect'} onClick={() => { setTool(tool === 'connect' ? 'pan' : 'connect'); setConnectFrom(one?.id ?? null); }}><Icon name="link" size={13} />Connect</button>
        <button className={`btn sm ${tool === 'select' ? 'on' : ''}`} aria-pressed={tool === 'select'} title="Drag to box-select; tap cards to add them (Shift-drag on a keyboard)" onClick={() => setTool(tool === 'select' ? 'pan' : 'select')}>Select</button>
        <button className={`btn sm ${snap ? 'on' : ''}`} aria-pressed={snap} onClick={() => setSnap(!snap)}>Snap</button>
        <span className="bd-sep" />
        <button className="ibtn" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!undo.current.length} onClick={doUndo}><Icon name="chevL" /></button>
        <button className="ibtn" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!redo.current.length} onClick={doRedo}><Icon name="chevR" /></button>
        <button className="ibtn" aria-label="Fit board to view" title="Fit to view" onClick={fit}><Icon name="expand" /></button>
        <button className="ibtn" aria-label="Board menu" title="Board menu" onClick={() => setMenu(true)}><Icon name="more" /></button>
        <input ref={imgInput} type="file" accept="image/*" className="hide" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImage(f); e.target.value = ''; }} />
        <input ref={jsonInput} type="file" accept="application/json,.json" className="hide" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onJson(f); e.target.value = ''; setMenu(false); }} />
      </div>
      <div className={`bd-stage tool-${tool}`} ref={stageRef} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} role="application" aria-label={`Canvas board ${board.name} with ${board.cards.length} cards`}>
        <div className="bd-layer" ref={layer}>
          <svg className="bd-links" width="1" height="1" aria-hidden="true">
            <defs><marker id="bd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 10 5 0 10z" fill="context-stroke" /></marker></defs>
            {board.links.map((l) => {
              const a = byId.get(l.a), b = byId.get(l.b);
              if (!a || !b) return null;
              const [ax, ay] = edgePoint(a, b.x + b.w / 2, b.y + b.h / 2), [bx, by] = edgePoint(b, a.x + a.w / 2, a.y + a.h / 2);
              const on = l.id === selLink;
              return (
                <g key={l.id} className={on ? 'on' : ''}>
                  <line x1={ax} y1={ay} x2={bx} y2={by} className="hit" data-link={l.id} />
                  <line x1={ax} y1={ay} x2={bx} y2={by} className="vis" markerEnd="url(#bd-arrow)" />
                  {l.label && <text x={(ax + bx) / 2} y={(ay + by) / 2 - 5} textAnchor="middle">{l.label}</text>}
                </g>
              );
            })}
          </svg>
          {sorted.map((c) => {
            const r = c.kind === 'ref' && c.ref ? resolveRef(c.ref) : null;
            const on = sel.has(c.id);
            return (
              <div key={c.id} data-card={c.id} className={`bd-card k-${c.kind} ${on ? 'on' : ''} ${connectFrom === c.id ? 'src' : ''}`} style={{ left: c.x, top: c.y, width: c.w, height: c.h, ['--cc' as string]: cssColor(c.color) }}>
                {c.kind === 'frame' && (editing === c.id
                  ? <input className="bd-ftitle" autoFocus value={c.text ?? ''} aria-label="Frame title" onChange={(e) => change((b) => ({ cards: b.cards.map((x) => (x.id === c.id ? { ...x, text: e.target.value } : x)) }), false)} onBlur={() => setEditing(null)} onKeyDown={(e) => e.key === 'Enter' && setEditing(null)} />
                  : <span className="bd-ftitle">{c.text || 'Group'}</span>)}
                {c.kind === 'text' && (editing === c.id
                  ? <textarea autoFocus value={c.text ?? ''} aria-label="Card text" placeholder="Type…" onChange={(e) => change((b) => ({ cards: b.cards.map((x) => (x.id === c.id ? { ...x, text: e.target.value } : x)) }), false)} onBlur={() => setEditing(null)} />
                  : <div className="bd-text">{c.text || <span className="faint">Double-tap to write</span>}</div>)}
                {c.kind === 'image' && c.src && <img src={c.src} alt={c.text ?? 'Image'} draggable={false} />}
                {c.kind === 'ref' && (
                  <div className="bd-ref">
                    <span className="tag ac">{r?.kind ?? 'missing'}</span>
                    <div className="t">{r?.title ?? 'This item no longer exists'}</div>
                    {r?.snippet && <div className="m">{r.snippet}</div>}
                  </div>
                )}
                {on && sel.size === 1 && <i className="bd-handle" data-handle="1" aria-hidden="true" />}
              </div>
            );
          })}
        </div>
        {marquee && <div className="bd-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
        {!board.cards.length && <div className="bd-empty state"><b>Empty board</b>Double-tap anywhere to write a card, or use the buttons above.</div>}
        {tool === 'connect' && <div className="gr-hint warn bd-noptr">{connectFrom ? 'CONNECT — tap the card to point at' : 'CONNECT — tap the first card'}<button className="btn sm" onClick={() => { setTool('pan'); setConnectFrom(null); }}>Done</button></div>}
        {tool === 'select' && <div className="gr-hint bd-noptr">SELECT — drag a box or tap cards · {sel.size} selected<button className="btn sm" onClick={() => setTool('pan')}>Done</button></div>}
        <div className="bd-zoom bd-noptr">
          <button className="ibtn" aria-label="Zoom in" onClick={() => zoomAt(size.w / 2, size.h / 2, view.current.k * 1.25)}><Icon name="plus" /></button>
          <span className="num">{zoom}%</span>
          <button className="ibtn" aria-label="Zoom out" onClick={() => zoomAt(size.w / 2, size.h / 2, view.current.k / 1.25)}><Icon name="minus" /></button>
        </div>
      </div>
      {(sel.size > 0 || link) && (
        <div className="bd-selbar">
          {link ? (
            <>
              <span className="lbl">Arrow</span>
              <input className="inp" value={link.label ?? ''} placeholder="Label (optional)" aria-label="Arrow label" onChange={(e) => change((b) => ({ links: b.links.map((l) => (l.id === link.id ? { ...l, label: e.target.value || undefined } : l)) }), false)} />
              <button className="btn sm" onClick={() => change((b) => ({ links: b.links.map((l) => (l.id === link.id ? { ...l, a: l.b, b: l.a } : l)) }))}><Icon name="swap" size={12} />Reverse</button>
              <button className="btn sm danger" onClick={() => { change((b) => ({ links: b.links.filter((l) => l.id !== link.id) })); setSelLink(null); }}>Delete</button>
            </>
          ) : (
            <>
              <span className="lbl">{sel.size === 1 ? one?.kind === 'ref' ? 'Saved item' : one?.kind : `${sel.size} cards`}</span>
              <div className="bd-colors" role="group" aria-label="Card colour">
                {COLORS.map((c) => <button key={c || 'none'} aria-label={c ? `Colour ${c}` : 'No colour'} className={one && (one.color ?? '') === c ? 'on' : ''} style={{ background: c ? `var(--${c})` : 'var(--bg3)' }} onClick={() => change((b) => ({ cards: b.cards.map((x) => (sel.has(x.id) ? { ...x, color: c || undefined } : x)) }))} />)}
              </div>
              <span className="grow" />
              {one && one.kind !== 'image' && one.kind !== 'ref' && <button className="btn sm" onClick={() => setEditing(one.id)}><Icon name="edit" size={12} />Edit</button>}
              {one?.kind === 'ref' && one.ref && resolveRef(one.ref) && <button className="btn sm" onClick={() => go(resolveRef(one.ref!)!.route)}>Open<Icon name="chevR" size={12} /></button>}
              <button className="btn sm" onClick={duplicate}>Duplicate</button>
              <button className="btn sm danger" onClick={() => remove(sel)}>Delete</button>
            </>
          )}
        </div>
      )}
      {picker && <RefPicker onClose={() => setPicker(false)} onPick={(ref) => { if (board.cards.some((c) => c.ref === ref)) toast('That item is already on this board'); else addCard({ kind: 'ref', ref, w: 224, h: 96 }); setPicker(false); }} />}
      {menu && (
        <Sheet title="Board" onClose={() => setMenu(false)}>
          <div className="col">
            <label className="field"><span>Name</span><input className="inp" value={board.name} onChange={(e) => boards.set((st) => ({ boards: st.boards.map((b) => (b.id === board.id ? { ...b, name: e.target.value } : b)) }))} /></label>
            <dl className="kv"><dt>Cards</dt><dd>{board.cards.length}</dd><dt>Arrows</dt><dd>{board.links.length}</dd><dt>Stored pictures</dt><dd>{(board.cards.reduce((n, c) => n + (c.src?.length ?? 0) * 0.75, 0) / 1024).toFixed(0)} KB</dd></dl>
            <div className="row wrap">
              <button className="btn" onClick={() => { go(`graph/canvas/${newBoard(`Board ${s.boards.length + 1}`)}`); setMenu(false); }}><Icon name="plus" size={13} />New board</button>
              <button className="btn" onClick={async () => { const blob = await renderPng(board); if (!blob) return toast('Nothing to export yet', true); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `${board.name.replace(/[^\w-]+/g, '-') || 'board'}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000); }}><Icon name="download" size={13} />Export PNG</button>
              <button className="btn" onClick={() => downloadFile(`${board.name.replace(/[^\w-]+/g, '-') || 'board'}.json`, JSON.stringify({ board: { name: board.name, cards: board.cards, links: board.links } }, null, 2))}><Icon name="download" size={13} />Export JSON</button>
              <button className="btn" onClick={() => jsonInput.current?.click()}><Icon name="upload" size={13} />Import JSON</button>
            </div>
            <ConfirmBtn className="btn danger" onConfirm={() => { boards.set((st) => ({ boards: st.boards.filter((b) => b.id !== board.id) })); setMenu(false); go('graph/canvas', true); }}>Delete this board</ConfirmBtn>
            <div className="src">Drag the background to move around · pinch or scroll to zoom · drag a card to move it · double-tap a card to edit · double-tap empty space for a new card · pictures are shrunk to at most {MAX_IMAGE_SIDE}px and stored on this device.</div>
          </div>
        </Sheet>
      )}
    </div>
  );
}

const REF_KINDS = new Set(['page', 'bookmark', 'row', 'note', 'node']);
const toRef = (r: SearchResult): Ref => (r.kind === 'bookmark' ? `bookmark:${r.id}` : `${r.kind}:${r.id}`);

function RefPicker({ onPick, onClose }: { onPick: (ref: Ref) => void; onClose: () => void }) {
  const [qv, setQv] = useState('');
  const nb = useStore(notebooks);
  const bm = useStore(bookmarks);
  const results = useMemo(() => searchLocal(qv, 40).filter((r) => REF_KINDS.has(r.kind)), [qv]);
  const recent: { ref: Ref; kind: string; title: string }[] = useMemo(() => [
    ...[...nb.pages].sort((a, b) => b.updated - a.updated).slice(0, 6).map((p) => ({ ref: `page:${p.id}`, kind: 'page', title: p.title })),
    ...bm.slice(0, 6).map((b) => ({ ref: `bookmark:${b.kind}:${b.id}`, kind: 'bookmark', title: b.title })),
  ], [nb.pages, bm]);
  return (
    <Sheet title="Add a saved item" onClose={onClose}>
      <div className="col">
        <div className="gr-search"><Icon name="search" size={14} /><input className="inp" autoFocus value={qv} placeholder="Search pages, bookmarks, notes, rows, graph nodes" aria-label="Search saved items" onChange={(e) => setQv(e.target.value)} /></div>
        <div className="list">
          {qv.trim()
            ? results.map((r) => <button key={`${r.kind}${r.id}`} className="li" onClick={() => onPick(toRef(r))}><span className="tag">{r.kind}</span><span className="grow"><div className="t trunc">{r.title}</div><div className="m trunc">{r.snippet}</div></span><Icon name="plus" /></button>)
            : recent.map((r) => <button key={r.ref} className="li" onClick={() => onPick(r.ref)}><span className="tag">{r.kind}</span><span className="grow t trunc">{r.title}</span><Icon name="plus" /></button>)}
        </div>
        {qv.trim() && !results.length && <div className="src">Nothing saved matches “{qv}”.</div>}
        {!qv.trim() && !recent.length && <div className="src">Nothing saved yet. Write a notebook page or bookmark an event, then add it here. The card stays linked to the original — it is not a copy.</div>}
      </div>
    </Sheet>
  );
}
