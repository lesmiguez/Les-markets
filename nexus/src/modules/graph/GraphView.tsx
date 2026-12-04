import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { graph, NODE_TYPES, type GraphLink, type GraphNode, type NodeType } from '../../core/userdata';
import { uid, useStore } from '../../core/store';
import { palette, useSettings, type Palette } from '../../core/settings';
import { go } from '../../core/router';
import { stamp } from '../../core/format';
import { ConfirmBtn, Icon, Sheet, downloadFile, toast, useSize } from '../../ui';
import { Sim, type SimNode } from './sim';
import { nodeRef, resolveRef } from '../../core/knowledge';

type Shape = 'hex' | 'diamond' | 'circle' | 'square' | 'tri' | 'star' | 'tab' | 'ring';
const STYLE: Record<NodeType, { color: keyof Palette; shape: Shape; label: string }> = {
  project: { color: 'ac', shape: 'hex', label: 'Project' },
  idea: { color: 'vio', shape: 'diamond', label: 'Idea' },
  research: { color: 'blue', shape: 'circle', label: 'Research' },
  technology: { color: 'ok', shape: 'square', label: 'Technology' },
  equipment: { color: 'warn', shape: 'tri', label: 'Equipment' },
  event: { color: 'crit', shape: 'star', label: 'Event' },
  note: { color: 'tx1', shape: 'tab', label: 'Note' },
  objective: { color: 'tx0', shape: 'ring', label: 'Objective' },
};

function shapePath(ctx: CanvasRenderingContext2D, s: Shape, x: number, y: number, r: number) {
  ctx.beginPath();
  const poly = (n: number, rot: number, rr = r) => {
    for (let i = 0; i < n; i++) {
      const a = rot + (i * 2 * Math.PI) / n;
      const px = x + rr * Math.cos(a), py = y + rr * Math.sin(a);
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath();
  };
  if (s === 'hex') poly(6, Math.PI / 6, r * 1.08);
  else if (s === 'diamond') poly(4, 0, r * 1.15);
  else if (s === 'square') poly(4, Math.PI / 4, r * 1.15);
  else if (s === 'tri') poly(3, -Math.PI / 2, r * 1.25);
  else if (s === 'tab') ctx.rect(x - r, y - r * 0.72, r * 2, r * 1.44);
  else if (s === 'star') {
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 ? r * 0.55 : r * 1.25;
      const px = x + rr * Math.cos(a), py = y + rr * Math.sin(a);
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath();
  } else ctx.arc(x, y, r, 0, Math.PI * 2);
}

const STARTER: { label: string; type: NodeType; body: string }[] = [
  { label: 'NEXUS cyberdeck', type: 'project', body: 'Starter node. Rename it, rewrite it, or clear the starter set from the graph menu.' },
  { label: 'Starlink uplink', type: 'technology', body: 'Primary broadband uplink. Record dish model, mounting and power draw here.' },
  { label: 'Meshtastic mesh', type: 'technology', body: 'Off-grid LoRa text mesh. Track node placement and channel plan.' },
  { label: 'Field kit', type: 'equipment', body: 'Portable kit: radios, power, shelter. Link inventory items and checklists.' },
  { label: 'Grid-down comms plan', type: 'objective', body: 'Define primary, alternate, contingency and emergency (PACE) channels.' },
  { label: 'Portable power budget', type: 'research', body: 'Watt-hour budget across battery, solar and generator sources.' },
];
const STARTER_LINKS: [number, number, string][] = [[0, 1, 'uses'], [0, 2, 'uses'], [0, 3, 'deploys with'], [4, 2, 'depends on'], [4, 1, 'depends on'], [5, 3, 'sizes'], [5, 1, 'powers']];

function seedGraph() {
  const t = Date.now();
  const nodes: GraphNode[] = STARTER.map((s, i) => ({ id: uid(), type: s.type, label: s.label, body: s.body, tags: ['starter'], x: Math.cos(i) * 90, y: Math.sin(i) * 90, created: t, updated: t }));
  const links: GraphLink[] = STARTER_LINKS.map(([a, b, label]) => ({ id: uid(), a: nodes[a].id, b: nodes[b].id, label }));
  graph.set({ nodes, links, seeded: true });
}

const touch = (n: GraphNode, p: Partial<GraphNode>): GraphNode => ({ ...n, ...p, updated: Date.now() });
function patchNode(id: string, p: Partial<GraphNode>) {
  graph.set((g) => ({ ...g, nodes: g.nodes.map((n) => (n.id === id ? touch(n, p) : n)) }));
}
function patchLink(id: string, p: Partial<GraphLink>) {
  graph.set((g) => ({ ...g, links: g.links.map((l) => (l.id === id ? { ...l, ...p } : l)) }));
}
function removeNode(id: string) {
  graph.set((g) => ({ ...g, nodes: g.nodes.filter((n) => n.id !== id), links: g.links.filter((l) => l.a !== id && l.b !== id) }));
}
function removeLink(id: string) {
  graph.set((g) => ({ ...g, links: g.links.filter((l) => l.id !== id) }));
}
function addNode(p: Partial<GraphNode>, linkTo?: string): string {
  const t = Date.now();
  const n: GraphNode = { id: uid(), type: 'idea', label: 'New node', body: '', tags: [], x: 0, y: 0, created: t, updated: t, ...p };
  graph.set((g) => ({ ...g, nodes: [...g.nodes, n], links: linkTo ? [...g.links, { id: uid(), a: linkTo, b: n.id, label: '' }] : g.links }));
  return n.id;
}

interface View {
  k: number;
  tx: number;
  ty: number;
}
type Sel = { kind: 'node'; id: string } | { kind: 'link'; id: string } | null;

/** Shortest chain of relationships between two nodes (links are walked in either direction). */
function shortestPath(links: GraphLink[], from: string, to: string, allowed: Set<string>): { nodes: string[]; links: Set<string> } | null {
  if (from === to) return { nodes: [from], links: new Set() };
  const prev = new Map<string, { node: string; link: string }>();
  const seen = new Set([from]);
  let frontier = [from];
  while (frontier.length) {
    const next: string[] = [];
    for (const cur of frontier) {
      for (const l of links) {
        const other = l.a === cur ? l.b : l.b === cur ? l.a : null;
        if (!other || seen.has(other) || !allowed.has(other)) continue;
        seen.add(other);
        prev.set(other, { node: cur, link: l.id });
        if (other === to) {
          const nodes = [to];
          const used = new Set<string>();
          let at = to;
          while (at !== from) { const p = prev.get(at)!; used.add(p.link); nodes.unshift(p.node); at = p.node; }
          return { nodes, links: used };
        }
        next.push(other);
      }
    }
    frontier = next;
  }
  return null;
}

const MM = { w: 104, h: 76, pad: 6 };

export default function GraphView({ nodeId: sub }: { nodeId: string }) {
  const g = useStore(graph);
  const s = useSettings();
  const [wrapRef, size] = useSize<HTMLDivElement>();
  const [rootRef, rootSize] = useSize<HTMLDivElement>();
  const wide = rootSize.w >= 760;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef(new Sim()).current;
  const view = useRef<View>({ k: 1, tx: 0, ty: 0 });
  const raf = useRef(0);
  const pal = useRef<Palette | null>(null);
  const [sel, setSel] = useState<Sel>(null);
  const [hidden, setHidden] = useState<Set<NodeType>>(new Set());
  const [tag, setTag] = useState('');
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState<string | null>(null);
  const [linkFrom, setLinkFrom] = useState<string | null | undefined>(undefined); // undefined = off, null = awaiting source
  const [sheet, setSheet] = useState(false);
  const [menu, setMenu] = useState(false);
  const [note, setNote] = useState(() => g.nodes.some((n) => n.tags.includes('starter')) && !sessionStorage.getItem('nexus:graph-note'));
  const fitted = useRef(false);
  /** Re-fit once the layout has settled (first load, seed, import, auto-layout). */
  const autoFit = useRef(true);
  // Path finding: undefined = off, null = awaiting the first node.
  const [pathFrom, setPathFrom] = useState<string | null | undefined>(undefined);
  const [path, setPath] = useState<{ nodes: string[]; links: Set<string> } | null>(null);
  const mmBox = useRef<{ x: number; y: number; s: number; x0: number; y0: number } | null>(null);
  const state = useRef({ g, sel, visible: new Set<string>(), matches: new Set<string>(), linkFrom, hiddenCount: new Map<string, number>(), path: null as { nodes: string[]; links: Set<string> } | null, pathFrom: undefined as string | null | undefined });

  // First run: seed a small, clearly labelled starter set.
  useEffect(() => {
    if (!g.nodes.length && !g.seeded) {
      seedGraph();
      autoFit.current = true;
      setNote(true);
    }
  }, []); // eslint-disable-line

  const degree = useMemo(() => {
    const d = new Map<string, number>();
    for (const l of g.links) {
      d.set(l.a, (d.get(l.a) ?? 0) + 1);
      d.set(l.b, (d.get(l.b) ?? 0) + 1);
    }
    return d;
  }, [g.links]);
  const tags = useMemo(() => [...new Set(g.nodes.flatMap((n) => n.tags))].sort(), [g.nodes]);

  const { visible, hiddenCount } = useMemo(() => {
    const vis = new Set<string>();
    for (const n of g.nodes) if (!hidden.has(n.type) && (!tag || n.tags.includes(tag))) vis.add(n.id);
    if (focus && vis.has(focus)) {
      const keep = new Set([focus]);
      for (const l of g.links) {
        if (l.a === focus) keep.add(l.b);
        if (l.b === focus) keep.add(l.a);
      }
      for (const id of [...vis]) if (!keep.has(id)) vis.delete(id);
    }
    // A collapsed node hides the neighbours that hang off it alone.
    const hc = new Map<string, number>();
    for (const n of g.nodes) {
      if (!n.collapsed || !vis.has(n.id)) continue;
      for (const l of g.links) {
        const other = l.a === n.id ? l.b : l.b === n.id ? l.a : null;
        if (other && (degree.get(other) ?? 0) === 1 && vis.has(other) && other !== focus) {
          vis.delete(other);
          hc.set(n.id, (hc.get(n.id) ?? 0) + 1);
        }
      }
    }
    return { visible: vis, hiddenCount: hc };
  }, [g, hidden, tag, focus, degree]);

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    const m = new Set<string>();
    if (t) for (const n of g.nodes) if (`${n.label} ${n.tags.join(' ')} ${n.body}`.toLowerCase().includes(t)) m.add(n.id);
    return m;
  }, [q, g.nodes]);

  state.current = { g, sel, visible, matches, linkFrom, hiddenCount, path, pathFrom };

  // ── Rendering ──────────────────────────────────────────────
  const draw = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d')!;
    const p = (pal.current ??= palette());
    const st = state.current;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.width / dpr, h = cv.height / dpr;
    const { k, tx, ty } = view.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Reference grid: anchors the eye while panning.
    const step = 48 * k;
    if (step > 14) {
      ctx.strokeStyle = p.line;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = ((tx % step) + step) % step; x < w; x += step) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, h); }
      for (let y = ((ty % step) + step) % step; y < h; y += step) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(w, Math.round(y) + 0.5); }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const selId = st.sel?.kind === 'node' ? st.sel.id : null;
    const near = new Set<string>();
    if (selId) for (const l of st.g.links) { if (l.a === selId) near.add(l.b); if (l.b === selId) near.add(l.a); }
    const onPath = new Set(st.path?.nodes ?? []);
    const dimOthers = !!selId || st.matches.size > 0 || onPath.size > 0;
    const labelAlpha = Math.max(0, Math.min(1, (k - 0.42) / 0.3));

    ctx.font = `10px ${p.mono}`;
    ctx.textAlign = 'center';
    for (const l of st.g.links) {
      if (!st.visible.has(l.a) || !st.visible.has(l.b)) continue;
      const a = sim.nodes.get(l.a), b = sim.nodes.get(l.b);
      if (!a || !b) continue;
      const inPath = !!st.path?.links.has(l.id);
      const hot = inPath || (selId && (l.a === selId || l.b === selId)) || (st.sel?.kind === 'link' && st.sel.id === l.id);
      const ax = a.x * k + tx, ay = a.y * k + ty, bx = b.x * k + tx, by = b.y * k + ty;
      ctx.strokeStyle = inPath ? p.warn : hot ? p.ac : p.line3;
      ctx.globalAlpha = hot ? 0.95 : dimOthers ? 0.3 : 0.75;
      ctx.lineWidth = inPath ? 2.2 : hot ? 1.5 : 1;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      // Direction tick near the target.
      const ang = Math.atan2(by - ay, bx - ax);
      const hx = bx - Math.cos(ang) * (b.r * k + 5), hy = by - Math.sin(ang) * (b.r * k + 5);
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(hx - Math.cos(ang - 0.42) * 6, hy - Math.sin(ang - 0.42) * 6);
      ctx.moveTo(hx, hy);
      ctx.lineTo(hx - Math.cos(ang + 0.42) * 6, hy - Math.sin(ang + 0.42) * 6);
      ctx.stroke();
      if (l.label && (hot || labelAlpha > 0.75)) {
        ctx.globalAlpha = hot ? 1 : labelAlpha * 0.7;
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        const tw = ctx.measureText(l.label).width + 6;
        ctx.fillStyle = p.bg0;
        ctx.fillRect(mx - tw / 2, my - 6, tw, 12);
        ctx.fillStyle = hot ? p.ac : p.tx2;
        ctx.fillText(l.label, mx, my + 3.5);
      }
    }
    ctx.globalAlpha = 1;

    for (const n of st.g.nodes) {
      if (!st.visible.has(n.id)) continue;
      const sn = sim.nodes.get(n.id);
      if (!sn) continue;
      const x = sn.x * k + tx, y = sn.y * k + ty;
      if (x < -60 || y < -60 || x > w + 60 || y > h + 60) continue;
      const r = Math.max(3.5, sn.r * Math.min(1.5, Math.max(0.55, k)));
      const sty = STYLE[n.type] ?? STYLE.note;
      const col = p[sty.color] as string;
      const isSel = n.id === selId;
      const isMatch = st.matches.has(n.id);
      const isPath = onPath.has(n.id);
      const lit = isSel || near.has(n.id) || isMatch || isPath || !dimOthers;
      ctx.globalAlpha = lit ? 1 : 0.28;
      if (isSel || isMatch || isPath || st.linkFrom === n.id || st.pathFrom === n.id) {
        ctx.strokeStyle = st.linkFrom === n.id || isPath || st.pathFrom === n.id ? p.warn : isSel ? p.ac : p.tx0;
        ctx.lineWidth = 1;
        ctx.setLineDash(isMatch && !isSel ? [3, 3] : []);
        ctx.beginPath(); ctx.arc(x, y, r + 7, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
      shapePath(ctx, sty.shape, x, y, r);
      ctx.fillStyle = p.bg1;
      ctx.fill();
      ctx.globalAlpha = lit ? 0.22 : 0.08;
      ctx.fillStyle = col;
      ctx.fill();
      ctx.globalAlpha = lit ? 1 : 0.28;
      ctx.strokeStyle = col;
      ctx.lineWidth = isSel ? 2 : 1.3;
      ctx.stroke();
      if (sty.shape === 'ring') { ctx.beginPath(); ctx.arc(x, y, r * 0.45, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill(); }
      if (n.pinned) { ctx.fillStyle = p.tx0; ctx.fillRect(x + r * 0.7, y - r - 3, 3, 3); }
      // A small corner tick marks nodes that stand for another saved item (page, bookmark, row).
      if (n.url?.startsWith('nexus:')) { ctx.strokeStyle = p.tx0; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - r - 4, y - r + 2); ctx.lineTo(x - r - 4, y - r - 4); ctx.lineTo(x - r + 2, y - r - 4); ctx.stroke(); }
      const hc = st.hiddenCount.get(n.id);
      if (hc) {
        ctx.font = `9px ${p.mono}`;
        ctx.fillStyle = p.warn;
        ctx.fillText(`+${hc}`, x + r + 9, y - r);
        ctx.font = `10px ${p.mono}`;
      }
      const la = isSel || near.has(n.id) || isMatch || isPath ? 1 : labelAlpha * (lit ? 1 : 0.4);
      if (la > 0.05) {
        ctx.globalAlpha = la;
        ctx.fillStyle = isSel ? p.tx0 : p.tx1;
        const text = n.label.length > 26 ? n.label.slice(0, 25) + '…' : n.label;
        ctx.fillText(text, x, y + r + 13);
      }
    }
    ctx.globalAlpha = 1;

    // Mini-map: every visible node and the part of the graph currently on screen.
    mmBox.current = null;
    const vis = [...sim.nodes.values()].filter((n) => st.visible.has(n.id));
    if (vis.length >= 4 && w > 300 && h > 240) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const n of vis) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
      // Include the viewport so the frame never falls outside the map.
      const vx0 = -tx / k, vy0 = -ty / k, vx1 = (w - tx) / k, vy1 = (h - ty) / k;
      const bx0 = Math.min(x0, vx0), bx1 = Math.max(x1, vx1), by0 = Math.min(y0, vy0), by1 = Math.max(y1, vy1);
      const sc = Math.min((MM.w - MM.pad * 2) / Math.max(1, bx1 - bx0), (MM.h - MM.pad * 2) / Math.max(1, by1 - by0));
      const ox = w - MM.w - 6, oy = 6;
      const mx = (x: number) => ox + MM.pad + (x - bx0) * sc + ((MM.w - MM.pad * 2) - (bx1 - bx0) * sc) / 2;
      const my = (y: number) => oy + MM.pad + (y - by0) * sc + ((MM.h - MM.pad * 2) - (by1 - by0) * sc) / 2;
      ctx.fillStyle = p.bg1;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(ox, oy, MM.w, MM.h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = p.line2;
      ctx.lineWidth = 1;
      ctx.strokeRect(ox + 0.5, oy + 0.5, MM.w - 1, MM.h - 1);
      for (const n of vis) {
        const gn = st.g.nodes.find((x) => x.id === n.id);
        ctx.fillStyle = onPath.has(n.id) ? p.warn : n.id === selId ? p.tx0 : (p[(STYLE[gn?.type ?? 'note'] ?? STYLE.note).color] as string);
        ctx.fillRect(Math.round(mx(n.x)) - 1, Math.round(my(n.y)) - 1, n.id === selId ? 4 : 3, n.id === selId ? 4 : 3);
      }
      ctx.strokeStyle = p.ac;
      ctx.strokeRect(Math.round(mx(vx0)) + 0.5, Math.round(my(vy0)) + 0.5, Math.max(4, (vx1 - vx0) * sc), Math.max(4, (vy1 - vy0) * sc));
      mmBox.current = { x: ox, y: oy, s: sc, x0: bx0 - ((MM.w - MM.pad * 2) - (bx1 - bx0) * sc) / 2 / sc - MM.pad / sc, y0: by0 - ((MM.h - MM.pad * 2) - (by1 - by0) * sc) / 2 / sc - MM.pad / sc };
    }
  }, [sim]);

  const fitRef = useRef<() => void>(() => undefined);
  const persistTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const persist = useCallback(() => {
    clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => {
      graph.set((prev) => {
        let changed = false;
        const nodes = prev.nodes.map((n) => {
          const sn = sim.nodes.get(n.id);
          if (!sn) return n;
          const x = Math.round(sn.x * 10) / 10, y = Math.round(sn.y * 10) / 10;
          if (x === n.x && y === n.y) return n;
          changed = true;
          return { ...n, x, y };
        });
        return changed ? { ...prev, nodes } : prev;
      });
    }, 700);
  }, [sim]);

  const kick = useCallback(() => {
    if (raf.current) return;
    const frame = () => {
      raf.current = 0;
      const st = state.current;
      const moving = sim.step(st.visible, st.g.links.map((l) => [l.a, l.b] as [string, string]));
      draw();
      if (moving && !document.hidden) raf.current = requestAnimationFrame(frame);
      else {
        persist();
        if (autoFit.current && sim.nodes.size && !sim.active) { autoFit.current = false; fitRef.current(); }
      }
    };
    raf.current = requestAnimationFrame(frame);
  }, [sim, draw, persist]);
  useEffect(() => () => { cancelAnimationFrame(raf.current); raf.current = 0; clearTimeout(persistTimer.current); }, []);

  // Reconcile the store with the simulation: new nodes get a sensible position.
  useEffect(() => {
    const ids = new Set(g.nodes.map((n) => n.id));
    for (const id of [...sim.nodes.keys()]) if (!ids.has(id)) sim.nodes.delete(id);
    let added = 0;
    for (const n of g.nodes) {
      const r = (n.type === 'project' ? 10 : 7.5) + Math.min(6, (degree.get(n.id) ?? 0) * 0.9);
      const ex = sim.nodes.get(n.id);
      if (ex) {
        ex.r = r;
        ex.pinned = !!n.pinned;
        continue;
      }
      let x = n.x, y = n.y;
      if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) {
        const l = g.links.find((k) => (k.a === n.id && sim.nodes.has(k.b)) || (k.b === n.id && sim.nodes.has(k.a)));
        const anchor = l ? sim.nodes.get(l.a === n.id ? l.b : l.a)! : null;
        const ang = Math.random() * Math.PI * 2;
        const rad = anchor ? 70 : 60 + Math.random() * 110;
        x = (anchor?.x ?? 0) + Math.cos(ang) * rad;
        y = (anchor?.y ?? 0) + Math.sin(ang) * rad;
      }
      sim.nodes.set(n.id, { id: n.id, x, y, vx: 0, vy: 0, r, pinned: !!n.pinned });
      added++;
    }
    if (added) sim.reheat(added > 3 ? 0.9 : 0.45);
    kick();
  }, [g.nodes, g.links, degree, sim, kick]);

  useEffect(() => { sim.reheat(0.3); kick(); }, [visible, sim, kick]);
  useEffect(() => { kick(); }, [sel, matches, linkFrom, path, pathFrom, kick]);
  // A path is only meaningful while both ends still exist.
  useEffect(() => { if (path && path.nodes.some((id) => !g.nodes.some((n) => n.id === id))) setPath(null); }, [g.nodes, path]);
  // Nodes that stand for another saved item follow that item's title.
  useEffect(() => {
    const stale = g.nodes.filter((n) => { const ref = nodeRef(n); const r = ref ? resolveRef(ref) : null; return r && r.title !== n.label; });
    if (stale.length) graph.set((p) => ({ ...p, nodes: p.nodes.map((n) => { const ref = nodeRef(n); const r = ref ? resolveRef(ref) : null; return r && r.title !== n.label ? { ...n, label: r.title } : n; }) }));
  }, []); // eslint-disable-line
  useEffect(() => { pal.current = null; const t = setTimeout(kick, 60); return () => clearTimeout(t); }, [s.theme, s.accent, kick]);

  const fit = useCallback((ids?: Set<string>) => {
    const use = [...sim.nodes.values()].filter((n) => (ids ?? state.current.visible).has(n.id));
    if (!use.length || !size.w) return;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const n of use) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y); }
    // Labels are centred under each node and can be ~80 px wide either side; the legend sits at the bottom.
    const box = wrapRef.current;
    const cw = box?.clientWidth || size.w, ch = box?.clientHeight || size.h;
    const mxp = 84, top = 34, bottom = cw < 520 ? 96 : 64;
    const k = Math.max(0.25, Math.min(1.6, Math.min((cw - mxp * 2) / Math.max(60, x1 - x0), (ch - top - bottom) / Math.max(60, y1 - y0))));
    view.current = { k, tx: cw / 2 - ((x0 + x1) / 2) * k, ty: top + (ch - top - bottom) / 2 - ((y0 + y1) / 2) * k };
    kick();
  }, [sim, size.w, size.h, kick]);
  fitRef.current = () => fit();

  const centre = useCallback((id: string) => {
    const n = sim.nodes.get(id);
    // Read the live box: selecting on narrow layouts opens the card and shrinks the canvas.
    const box = wrapRef.current;
    const cw = box?.clientWidth || size.w, ch = box?.clientHeight || size.h;
    if (!n || !cw) return;
    const k = Math.max(view.current.k, 0.9);
    view.current = { k, tx: cw / 2 - n.x * k, ty: ch / 2 - n.y * k };
    kick();
  }, [sim, size.w, size.h, kick]);

  // Canvas backing store follows its container.
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !size.w) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(size.w * dpr);
    cv.height = Math.round(size.h * dpr);
    if (!fitted.current && sim.nodes.size) {
      fitted.current = true;
      // Let the layout relax briefly before the first fit when it was just seeded.
      fit();
    }
    kick();
  }, [size.w, size.h, sim, fit, kick]);

  // Deep link: #/graph/<nodeId>
  useEffect(() => {
    if (sub && g.nodes.some((n) => n.id === sub)) {
      setSel({ kind: 'node', id: sub });
      setTimeout(() => centre(sub), 80);
    }
  }, [sub, size.w]); // eslint-disable-line

  // ── Pointer interaction ────────────────────────────────────
  const ptr = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ mode: 'pan' | 'node' | 'pinch'; id?: string; sx: number; sy: number; moved: boolean; t: number; d0?: number; k0?: number; wx?: number; wy?: number } | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number; id?: string }>({ t: 0, x: 0, y: 0 });

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const toWorld = (x: number, y: number) => ({ x: (x - view.current.tx) / view.current.k, y: (y - view.current.ty) / view.current.k });
  const hitNode = (x: number, y: number): SimNode | null => {
    const { k, tx, ty } = view.current;
    let best: SimNode | null = null, bd = Infinity;
    for (const n of sim.nodes.values()) {
      if (!state.current.visible.has(n.id)) continue;
      const d = Math.hypot(n.x * k + tx - x, n.y * k + ty - y);
      const reach = Math.max(14, n.r * k + 7);
      if (d < reach && d < bd) { best = n; bd = d; }
    }
    return best;
  };
  const hitLink = (x: number, y: number): GraphLink | null => {
    const { k, tx, ty } = view.current;
    for (const l of state.current.g.links) {
      const a = sim.nodes.get(l.a), b = sim.nodes.get(l.b);
      if (!a || !b || !state.current.visible.has(l.a) || !state.current.visible.has(l.b)) continue;
      const ax = a.x * k + tx, ay = a.y * k + ty, bx = b.x * k + tx, by = b.y * k + ty;
      const len2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len2));
      if (Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y) < 7) return l;
    }
    return null;
  };
  const zoomAt = (x: number, y: number, k: number) => {
    const v = view.current;
    const nk = Math.max(0.2, Math.min(3.2, k));
    const w = toWorld(x, y);
    view.current = { k: nk, tx: x - w.x * nk, ty: y - w.y * nk };
    kick();
  };

  const inMiniMap = (x: number, y: number) => { const m = mmBox.current; return !!m && x >= m.x && x <= m.x + MM.w && y >= m.y && y <= m.y + MM.h; };
  const miniMapGo = (x: number, y: number) => {
    const m = mmBox.current;
    if (!m) return;
    const wx = m.x0 + (x - m.x) / m.s, wy = m.y0 + (y - m.y) / m.s;
    const box = wrapRef.current;
    const cw = box?.clientWidth || size.w, ch = box?.clientHeight || size.h;
    view.current = { ...view.current, tx: cw / 2 - wx * view.current.k, ty: ch / 2 - wy * view.current.k };
    kick();
  };

  const onTap = (x: number, y: number) => {
    if (inMiniMap(x, y)) return miniMapGo(x, y);
    const n = hitNode(x, y);
    const now = performance.now();
    const dbl = now - lastTap.current.t < 320 && Math.hypot(lastTap.current.x - x, lastTap.current.y - y) < 24 && lastTap.current.id === n?.id;
    lastTap.current = { t: dbl ? 0 : now, x, y, id: n?.id };
    if (pathFrom !== undefined) {
      if (!n) return;
      if (pathFrom === null) { setPath(null); return setPathFrom(n.id); }
      const found = shortestPath(g.links, pathFrom, n.id, visible);
      setPath(found);
      if (!found) toast('No chain of relationships connects those two', true);
      setPathFrom(undefined);
      return;
    }
    if (linkFrom !== undefined) {
      if (!n) return;
      if (linkFrom === null) return setLinkFrom(n.id);
      if (linkFrom === n.id) return setLinkFrom(null);
      const exists = g.links.find((l) => (l.a === linkFrom && l.b === n.id) || (l.a === n.id && l.b === linkFrom));
      if (exists) {
        toast('Those nodes are already linked');
        setSel({ kind: 'link', id: exists.id });
      } else {
        const id = uid();
        graph.set((p) => ({ ...p, links: [...p.links, { id, a: linkFrom, b: n.id, label: '' }] }));
        setSel({ kind: 'link', id });
        if (!wide) setSheet(true);
        toast('Relationship created — add a label');
      }
      setLinkFrom(undefined);
      return;
    }
    if (dbl) {
      if (n) setFocus((f) => (f === n.id ? null : n.id));
      else {
        const w = toWorld(x, y);
        const id = addNode({ x: w.x || 0.1, y: w.y || 0.1 });
        setSel({ kind: 'node', id });
        if (!wide) setSheet(true);
      }
      return;
    }
    if (n) return setSel({ kind: 'node', id: n.id });
    const l = hitLink(x, y);
    setSel(l ? { kind: 'link', id: l.id } : null);
  };

  const down = (e: React.PointerEvent) => {
    const p = local(e);
    ptr.current.set(e.pointerId, p);
    canvasRef.current!.setPointerCapture(e.pointerId);
    if (ptr.current.size === 2) {
      const [a, b] = [...ptr.current.values()];
      if (gesture.current?.mode === 'node' && gesture.current.id) { const n = sim.nodes.get(gesture.current.id); if (n) n.held = false; }
      gesture.current = { mode: 'pinch', sx: 0, sy: 0, moved: true, t: 0, d0: Math.hypot(a.x - b.x, a.y - b.y), k0: view.current.k };
      return;
    }
    const n = inMiniMap(p.x, p.y) ? null : hitNode(p.x, p.y);
    gesture.current = { mode: n ? 'node' : 'pan', id: n?.id, sx: p.x, sy: p.y, moved: false, t: performance.now(), wx: view.current.tx, wy: view.current.ty };
  };
  const move = (e: React.PointerEvent) => {
    const gs = gesture.current;
    if (!gs || !ptr.current.has(e.pointerId)) return;
    const p = local(e);
    ptr.current.set(e.pointerId, p);
    if (gs.mode === 'pinch' && ptr.current.size >= 2) {
      const [a, b] = [...ptr.current.values()];
      zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, gs.k0! * (Math.hypot(a.x - b.x, a.y - b.y) / (gs.d0 || 1)));
      return;
    }
    if (!gs.moved && Math.hypot(p.x - gs.sx, p.y - gs.sy) < 5) return;
    gs.moved = true;
    if (gs.mode === 'node' && gs.id) {
      const n = sim.nodes.get(gs.id);
      if (n) {
        const w = toWorld(p.x, p.y);
        n.x = w.x; n.y = w.y; n.held = true;
        sim.reheat(0.25);
        kick();
      }
    } else if (gs.mode === 'pan') {
      view.current = { ...view.current, tx: gs.wx! + (p.x - gs.sx), ty: gs.wy! + (p.y - gs.sy) };
      kick();
    }
  };
  const up = (e: React.PointerEvent) => {
    const gs = gesture.current;
    const p = ptr.current.get(e.pointerId);
    ptr.current.delete(e.pointerId);
    if (!gs) return;
    if (gs.mode === 'pinch') {
      if (ptr.current.size < 2) gesture.current = null;
      return;
    }
    gesture.current = null;
    if (!gs.moved && p) return onTap(p.x, p.y);
    if (gs.mode === 'node' && gs.id) {
      const n = sim.nodes.get(gs.id);
      if (n) {
        n.held = false;
        n.pinned = true;
        // Dropping a node pins it where you put it.
        patchNode(gs.id, { pinned: true, x: Math.round(n.x * 10) / 10, y: Math.round(n.y * 10) / 10 });
        setSel({ kind: 'node', id: gs.id });
      }
    }
  };
  const wheel = useCallback((e: WheelEvent) => {
    e.preventDefault();
    const r = canvasRef.current!.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, view.current.k * Math.exp(-e.deltaY * 0.0016));
  }, []); // eslint-disable-line
  useEffect(() => {
    const cv = canvasRef.current;
    cv?.addEventListener('wheel', wheel, { passive: false });
    return () => cv?.removeEventListener('wheel', wheel);
  }, [wheel]);

  // ── Actions ────────────────────────────────────────────────
  const relayout = () => {
    const ns = [...sim.nodes.values()];
    ns.forEach((n, i) => {
      const a = (i / ns.length) * Math.PI * 2;
      const rad = 40 + ns.length * 9;
      n.x = Math.cos(a) * rad; n.y = Math.sin(a) * rad; n.vx = 0; n.vy = 0; n.pinned = false;
    });
    graph.set((p) => ({ ...p, nodes: p.nodes.map((n) => (n.pinned ? { ...n, pinned: false } : n)) }));
    sim.reheat(1);
    autoFit.current = true;
    kick();
    toast('Layout recomputed · pins released');
  };
  const fileRef = useRef<HTMLInputElement>(null);
  const importFile = async (f: File) => {
    try {
      const j = JSON.parse(await f.text());
      const src = j.graph ?? j;
      if (!Array.isArray(src.nodes) || !Array.isArray(src.links)) throw new Error('not a graph file');
      const t = Date.now();
      const nodes: GraphNode[] = src.nodes.filter((n: any) => n && typeof n.id === 'string' && typeof n.label === 'string').map((n: any) => ({
        id: n.id, type: NODE_TYPES.includes(n.type) ? n.type : 'note', label: n.label, body: String(n.body ?? ''), tags: Array.isArray(n.tags) ? n.tags.map(String) : [],
        x: +n.x || 0, y: +n.y || 0, pinned: !!n.pinned, collapsed: !!n.collapsed, url: n.url ? String(n.url) : undefined, created: +n.created || t, updated: +n.updated || t,
      }));
      const ids = new Set(nodes.map((n) => n.id));
      const links: GraphLink[] = src.links.filter((l: any) => l && ids.has(l.a) && ids.has(l.b)).map((l: any) => ({ id: String(l.id ?? uid()), a: l.a, b: l.b, label: String(l.label ?? '') }));
      sim.nodes.clear();
      graph.set({ nodes, links, seeded: true });
      setSel(null);
      fitted.current = false;
      autoFit.current = true;
      toast(`Imported ${nodes.length} nodes, ${links.length} links`);
    } catch (e: any) {
      toast(`Import failed: ${e.message}`, true);
    }
  };

  const selNode = sel?.kind === 'node' ? g.nodes.find((n) => n.id === sel.id) : undefined;
  const selLink = sel?.kind === 'link' ? g.links.find((l) => l.id === sel.id) : undefined;
  useEffect(() => { if (sel && !selNode && !selLink) setSel(null); }, [sel, selNode, selLink]);
  const top = useMemo(() => {
    let best: GraphNode | undefined, bd = 0;
    for (const n of g.nodes) { const d = degree.get(n.id) ?? 0; if (d > bd) { bd = d; best = n; } }
    return best ? `${best.label} (${bd})` : '—';
  }, [g.nodes, degree]);
  const select = (id: string) => { setSel({ kind: 'node', id }); if (!visible.has(id)) { setFocus(null); setHidden(new Set()); setTag(''); } setTimeout(() => centre(id), 60); };
  const matchList = [...matches];
  const cycle = useRef(0);

  const inspector = selNode ? (
    <NodeInspector key={selNode.id} node={selNode} g={g} hiddenCount={hiddenCount.get(selNode.id) ?? 0} focused={focus === selNode.id} onSelect={select}
      onSelectLink={(id) => setSel({ kind: 'link', id })} onFocus={() => setFocus((f) => (f === selNode.id ? null : selNode.id))}
      onLink={() => { setLinkFrom(selNode.id); setSheet(false); }} onPath={() => { setPath(null); setPathFrom(selNode.id); setSheet(false); }} onAddLinked={() => { const id = addNode({ type: selNode.type === 'project' ? 'objective' : 'idea' }, selNode.id); setSel({ kind: 'node', id }); }}
      onDelete={() => { removeNode(selNode.id); setSheet(false); }} />
  ) : selLink ? (
    <LinkInspector key={selLink.id} link={selLink} g={g} onSelect={select} onDelete={() => { removeLink(selLink.id); setSheet(false); }} />
  ) : null;

  return (
    <div className={`gr ${wide ? 'wide' : ''}`} ref={rootRef}>
      <div className="gr-stage">
        <div className="gr-bar">
          <div className="gr-search">
            <Icon name="search" size={14} />
            <input className="inp" value={q} placeholder="Search nodes" aria-label="Search nodes" onChange={(e) => { setQ(e.target.value); cycle.current = 0; }}
              onKeyDown={(e) => { if (e.key === 'Enter' && matchList.length) { select(matchList[cycle.current++ % matchList.length]); } }} />
            {q && <span className="num faint">{matches.size}</span>}
            {q && <button className="ibtn" aria-label="Clear search" onClick={() => setQ('')}><Icon name="close" size={13} /></button>}
          </div>
          <button className="btn sm pri" onClick={() => { const c = toWorld(size.w / 2, size.h / 2); const id = addNode({ x: c.x + (Math.random() - 0.5) * 60 || 1, y: c.y + (Math.random() - 0.5) * 60 || 1 }); setSel({ kind: 'node', id }); if (!wide) setSheet(true); }}>
            <Icon name="plus" size={13} />Node
          </button>
          <button className={`btn sm ${linkFrom !== undefined ? 'on' : ''}`} onClick={() => setLinkFrom(linkFrom === undefined ? (selNode ? selNode.id : null) : undefined)} aria-pressed={linkFrom !== undefined}>
            <Icon name="link" size={13} />Link
          </button>
          <button className="ibtn" title="Fit to view" aria-label="Fit to view" onClick={() => fit()}><Icon name="expand" /></button>
          <button className="ibtn" title="Graph menu" aria-label="Graph menu" onClick={() => setMenu(true)}><Icon name="more" /></button>
        </div>
        <div className="gr-canvas" ref={wrapRef}>
          <canvas ref={canvasRef} style={{ width: size.w, height: size.h, cursor: linkFrom !== undefined || pathFrom !== undefined ? 'crosshair' : 'grab' }} role="img" aria-label={`Knowledge graph with ${g.nodes.length} nodes and ${g.links.length} relationships`}
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
          {!g.nodes.length && (
            <div className="gr-empty state">
              <b>Graph is empty</b>
              Double-tap the canvas or use “Node” to create your first item.
              <button className="btn sm" onClick={() => { seedGraph(); fitted.current = false; autoFit.current = true; }}>Load starter set</button>
            </div>
          )}
          {linkFrom !== undefined && (
            <div className="gr-hint warn">
              {linkFrom === null ? 'LINK MODE — tap the source node' : `LINK MODE — tap the target for “${g.nodes.find((n) => n.id === linkFrom)?.label ?? ''}”`}
              <button className="btn sm" onClick={() => setLinkFrom(undefined)}>Cancel</button>
            </div>
          )}
          {pathFrom !== undefined && (
            <div className="gr-hint warn">
              {pathFrom === null ? 'PATH — tap the first node' : `PATH — tap the node to reach from “${g.nodes.find((n) => n.id === pathFrom)?.label ?? ''}”`}
              <button className="btn sm" onClick={() => setPathFrom(undefined)}>Cancel</button>
            </div>
          )}
          {path && pathFrom === undefined && linkFrom === undefined && (
            <div className="gr-hint warn">
              <span className="trunc">PATH · {path.nodes.length - 1} step{path.nodes.length === 2 ? '' : 's'} · {path.nodes.map((id) => g.nodes.find((n) => n.id === id)?.label).join(' → ')}</span>
              <button className="btn sm" onClick={() => setPath(null)}>Clear</button>
            </div>
          )}
          {focus && linkFrom === undefined && pathFrom === undefined && !path && (
            <div className="gr-hint">
              FOCUS — {g.nodes.find((n) => n.id === focus)?.label} and neighbours
              <button className="btn sm" onClick={() => setFocus(null)}>Show all</button>
            </div>
          )}
          {note && linkFrom === undefined && pathFrom === undefined && !path && !focus && (
            <div className="gr-hint">
              Starter set loaded (tagged “starter”). Edit it freely or clear it from the menu.
              <button className="btn sm" onClick={() => { setNote(false); sessionStorage.setItem('nexus:graph-note', '1'); }}>Dismiss</button>
            </div>
          )}
          <div className="gr-legend">
            {NODE_TYPES.map((t) => {
              const n = g.nodes.filter((x) => x.type === t).length;
              return (
                <button key={t} className={hidden.has(t) ? 'off' : ''} aria-pressed={!hidden.has(t)} title={`${hidden.has(t) ? 'Show' : 'Hide'} ${STYLE[t].label} nodes`}
                  onClick={() => setHidden((h) => { const s2 = new Set(h); s2.has(t) ? s2.delete(t) : s2.add(t); return s2; })}>
                  <i style={{ background: `var(--${STYLE[t].color === 'tx0' ? 'tx0' : STYLE[t].color === 'tx1' ? 'tx1' : STYLE[t].color})` }} />
                  {STYLE[t].label}<span className="num">{n}</span>
                </button>
              );
            })}
          </div>
          <div className="gr-zoom">
            <button className="ibtn" aria-label="Zoom in" onClick={() => zoomAt(size.w / 2, size.h / 2, view.current.k * 1.3)}><Icon name="plus" /></button>
            <button className="ibtn" aria-label="Zoom out" onClick={() => zoomAt(size.w / 2, size.h / 2, view.current.k / 1.3)}><Icon name="minus" /></button>
          </div>
        </div>
        <div className="gr-foot">
          <span className="num">{g.nodes.length}</span><span className="lbl">nodes</span>
          <span className="num">{g.links.length}</span><span className="lbl">links</span>
          <span className="lbl from-m">most connected</span><span className="trunc from-m dim">{top}</span>
          <span className="grow" />
          {tags.length > 0 && (
            <select className="sel gr-tag" value={tag} aria-label="Filter by tag" onChange={(e) => setTag(e.target.value)}>
              <option value="">All tags</option>
              {tags.map((t) => <option key={t} value={t}>#{t}</option>)}
            </select>
          )}
          {visible.size !== g.nodes.length && <span className="tag warn">{visible.size} shown</span>}
        </div>
        {!wide && (selNode || selLink) && linkFrom === undefined && pathFrom === undefined && (
          <div className="gr-card">
            <div className="grow">
              <div className="lbl">{selNode ? STYLE[selNode.type].label : 'Relationship'}</div>
              <div className="trunc t">{selNode ? selNode.label : `${g.nodes.find((n) => n.id === selLink!.a)?.label} → ${g.nodes.find((n) => n.id === selLink!.b)?.label}`}</div>
            </div>
            {selNode && <button className="ibtn" aria-label="Link from this node" onClick={() => setLinkFrom(selNode.id)}><Icon name="link" /></button>}
            {selNode && <button className={`ibtn ${focus === selNode.id ? 'on' : ''}`} aria-label="Focus neighbourhood" onClick={() => setFocus((f) => (f === selNode.id ? null : selNode.id))}><Icon name="target" /></button>}
            <button className="btn sm pri" onClick={() => setSheet(true)}>Inspect</button>
            <button className="ibtn" aria-label="Deselect" onClick={() => setSel(null)}><Icon name="close" /></button>
          </div>
        )}
      </div>
      {wide && (
        <aside className="gr-side" aria-label="Inspector">
          {inspector ?? (
            <div className="state" style={{ minHeight: 220 }}>
              <b>Inspector</b>
              Select a node or relationship.
              <span className="faint">Drag to move and pin · double-tap a node to focus its neighbourhood · double-tap empty space to create.</span>
            </div>
          )}
        </aside>
      )}
      {!wide && sheet && inspector && <Sheet title={selNode ? 'Node' : 'Relationship'} onClose={() => setSheet(false)}>{inspector}</Sheet>}
      {menu && (
        <Sheet title="Graph" onClose={() => setMenu(false)}>
          <div className="col">
            <dl className="kv">
              <dt>Nodes</dt><dd>{g.nodes.length}</dd>
              <dt>Relationships</dt><dd>{g.links.length}</dd>
              <dt>Most connected</dt><dd>{top}</dd>
              <dt>Pinned</dt><dd>{g.nodes.filter((n) => n.pinned).length}</dd>
              <dt>Storage</dt><dd>IndexedDB · this device</dd>
            </dl>
            <div className="row wrap">
              <button className="btn" onClick={() => { relayout(); setMenu(false); }}><Icon name="refresh" size={13} />Auto-layout</button>
              <button className="btn" onClick={() => { fit(); setMenu(false); }}><Icon name="expand" size={13} />Fit to view</button>
              <button className="btn" onClick={() => { setPath(null); setPathFrom(selNode ? selNode.id : null); setMenu(false); }}><Icon name="target" size={13} />Find path</button>
              <button className="btn" onClick={() => downloadFile(`nexus-graph-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ graph: { nodes: g.nodes, links: g.links } }, null, 2))}><Icon name="download" size={13} />Export JSON</button>
              <button className="btn" onClick={() => fileRef.current?.click()}><Icon name="upload" size={13} />Import JSON</button>
              <input ref={fileRef} type="file" accept="application/json,.json" className="hide" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; setMenu(false); }} />
            </div>
            <div className="note warn">Import replaces the current graph. Export first if you want to keep it.</div>
            <div className="row wrap">
              {g.nodes.some((n) => n.tags.includes('starter')) && (
                <ConfirmBtn className="btn danger" onConfirm={() => { const ids = new Set(g.nodes.filter((n) => n.tags.includes('starter')).map((n) => n.id)); graph.set((p) => ({ ...p, seeded: true, nodes: p.nodes.filter((n) => !ids.has(n.id)), links: p.links.filter((l) => !ids.has(l.a) && !ids.has(l.b)) })); setMenu(false); }}>Remove starter set</ConfirmBtn>
              )}
              <ConfirmBtn className="btn danger" onConfirm={() => { graph.set({ nodes: [], links: [], seeded: true }); setSel(null); setFocus(null); setMenu(false); }}>Clear graph</ConfirmBtn>
            </div>
            <div className="src">Corner tick on a node = it stands for a saved page, bookmark or table row. Gestures: drag node = move and pin · drag background = pan · wheel / pinch = zoom · double-tap node = focus neighbourhood · double-tap background = new node.</div>
          </div>
        </Sheet>
      )}
    </div>
  );
}

function NodeInspector({ node, g, hiddenCount, focused, onSelect, onSelectLink, onFocus, onLink, onPath, onAddLinked, onDelete }: {
  node: GraphNode; g: { nodes: GraphNode[]; links: GraphLink[] }; hiddenCount: number; focused: boolean;
  onSelect: (id: string) => void; onSelectLink: (id: string) => void; onFocus: () => void; onLink: () => void; onPath: () => void; onAddLinked: () => void; onDelete: () => void;
}) {
  const ref = nodeRef(node);
  const linked = ref ? resolveRef(ref) : null;
  const [tags, setTags] = useState(node.tags.join(', '));
  const rels = g.links.filter((l) => l.a === node.id || l.b === node.id);
  const leaves = rels.filter((l) => g.links.filter((k) => k.a === (l.a === node.id ? l.b : l.a) || k.b === (l.a === node.id ? l.b : l.a)).length === 1).length;
  return (
    <div className="col gr-insp">
      <div className="row">
        <span className={`tag`} style={{ color: `var(--${STYLE[node.type].color})`, borderColor: `var(--${STYLE[node.type].color})` }}>{STYLE[node.type].label}</span>
        {node.pinned && <span className="tag">pinned</span>}
        <span className="grow" />
        {node.type === 'event' && node.url && <a className="btn sm" href={node.url} target="_blank" rel="noreferrer">Source<Icon name="ext" size={12} /></a>}
      </div>
      <label className="field"><span>Label</span>
        <input className="inp" value={node.label} readOnly={!!linked} title={linked ? 'The label follows the linked item' : undefined} autoFocus={node.label === 'New node'} onFocus={(e) => node.label === 'New node' && e.target.select()} onChange={(e) => patchNode(node.id, { label: e.target.value })} />
      </label>
      <div className="fields">
        <label className="field"><span>Type</span>
          <select className="sel" value={node.type} onChange={(e) => patchNode(node.id, { type: e.target.value as NodeType })}>
            {NODE_TYPES.map((t) => <option key={t} value={t}>{STYLE[t].label}</option>)}
          </select>
        </label>
        <label className="field"><span>Tags (comma separated)</span>
          <input className="inp" value={tags} placeholder="comms, power" onChange={(e) => { setTags(e.target.value); patchNode(node.id, { tags: [...new Set(e.target.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))] }); }} />
        </label>
      </div>
      <label className="field"><span>Notes</span>
        <textarea className="ta" value={node.body} rows={5} placeholder="What is this, why does it matter, what is the next step?" onChange={(e) => patchNode(node.id, { body: e.target.value })} />
      </label>
      {ref ? (
        <div className="gr-linked">
          <div className="lbl">Stands for a saved {ref.split(':')[0]}</div>
          {linked ? (
            <button className="row" onClick={() => go(linked.route)}>
              <span className="grow"><div className="t trunc">{linked.title}</div>{linked.snippet && <div className="m">{linked.snippet}</div>}</span>
              <Icon name="chevR" />
            </button>
          ) : <div className="m">The original item was deleted. This node keeps its own notes.</div>}
        </div>
      ) : (
        <label className="field"><span>Link (URL)</span>
          <div className="row">
            <input className="inp" value={node.url ?? ''} inputMode="url" placeholder="https://…" onChange={(e) => patchNode(node.id, { url: e.target.value.trim() || undefined })} />
            {node.url && /^https?:\/\//.test(node.url) && <a className="ibtn" href={node.url} target="_blank" rel="noreferrer" aria-label="Open link"><Icon name="ext" /></a>}
          </div>
        </label>
      )}
      <div className="row wrap">
        <button className="btn sm" onClick={onAddLinked}><Icon name="plus" size={12} />Linked node</button>
        <button className="btn sm" onClick={onLink}><Icon name="link" size={12} />Link to…</button>
        <button className="btn sm" onClick={onPath}><Icon name="target" size={12} />Path to…</button>
        <button className={`btn sm ${focused ? 'on' : ''}`} onClick={onFocus}><Icon name="target" size={12} />{focused ? 'Unfocus' : 'Focus'}</button>
        <button className={`btn sm ${node.pinned ? 'on' : ''}`} onClick={() => patchNode(node.id, { pinned: !node.pinned })}><Icon name="pin" size={12} />{node.pinned ? 'Unpin' : 'Pin'}</button>
        {(leaves > 0 || node.collapsed) && (
          <button className={`btn sm ${node.collapsed ? 'on' : ''}`} onClick={() => patchNode(node.id, { collapsed: !node.collapsed })}>
            <Icon name={node.collapsed ? 'chevD' : 'chevU'} size={12} />{node.collapsed ? `Expand${hiddenCount ? ` (${hiddenCount})` : ''}` : `Collapse (${leaves})`}
          </button>
        )}
      </div>
      <div>
        <div className="lbl" style={{ marginBottom: 4 }}>Relationships · {rels.length}</div>
        {!rels.length && <div className="faint mono" style={{ fontSize: 'var(--fs-sm)' }}>None yet. Use “Link to…” or “Linked node”.</div>}
        <div className="list gr-rels">
          {rels.map((l) => {
            const out = l.a === node.id;
            const other = g.nodes.find((n) => n.id === (out ? l.b : l.a));
            return (
              <div className="li" key={l.id}>
                <span className="mono faint" title={out ? 'outgoing' : 'incoming'}>{out ? '→' : '←'}</span>
                <div className="grow">
                  <button className="t trunc gr-nb" onClick={() => other && onSelect(other.id)}>{other?.label ?? 'missing node'}</button>
                  <input className="inp gr-rel" value={l.label} placeholder="relationship label" aria-label="Relationship label" onChange={(e) => patchLink(l.id, { label: e.target.value })} />
                </div>
                <button className="ibtn" aria-label="Inspect relationship" onClick={() => onSelectLink(l.id)}><Icon name="chevR" /></button>
                <button className="ibtn" aria-label="Remove relationship" onClick={() => removeLink(l.id)}><Icon name="close" size={13} /></button>
              </div>
            );
          })}
        </div>
      </div>
      <div className="row between">
        <span className="src">CREATED {stamp(node.created)} · UPDATED {stamp(node.updated)}</span>
        <ConfirmBtn onConfirm={onDelete}>Delete</ConfirmBtn>
      </div>
      {node.type === 'event' && <button className="btn sm" onClick={() => go('intel')}>Open Global Intelligence</button>}
    </div>
  );
}

function LinkInspector({ link, g, onSelect, onDelete }: { link: GraphLink; g: { nodes: GraphNode[] }; onSelect: (id: string) => void; onDelete: () => void }) {
  const a = g.nodes.find((n) => n.id === link.a), b = g.nodes.find((n) => n.id === link.b);
  return (
    <div className="col gr-insp">
      <span className="tag ac" style={{ alignSelf: 'flex-start' }}>Relationship</span>
      <div className="gr-pair">
        <button className="btn" onClick={() => a && onSelect(a.id)}><span className="trunc">{a?.label ?? '—'}</span></button>
        <Icon name="chevR" />
        <button className="btn" onClick={() => b && onSelect(b.id)}><span className="trunc">{b?.label ?? '—'}</span></button>
      </div>
      <label className="field"><span>Label</span>
        <input className="inp" value={link.label} autoFocus placeholder="depends on, part of, informs…" onChange={(e) => patchLink(link.id, { label: e.target.value })} />
      </label>
      <div className="row between">
        <button className="btn sm" onClick={() => patchLink(link.id, { a: link.b, b: link.a })}><Icon name="swap" size={12} />Reverse direction</button>
        <ConfirmBtn onConfirm={onDelete}>Delete</ConfirmBtn>
      </div>
    </div>
  );
}
