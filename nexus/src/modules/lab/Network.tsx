import { useMemo, useRef, useState } from 'react';
import * as N from '../../core/sim-net';
import { equipment } from '../../core/userdata';
import { Seg } from '../../ui';
import { SimFrame, Slider, Readout, useStage, usePersist, pal, alpha, label, pointer, plot, axes, path } from './kit';

interface P {
  n: number;
  radius: number;
  seed: number;
  mode: 'break' | 'route';
  source: 'random' | 'mine';
}
const INIT: P = { n: 28, radius: 0.27, seed: 3, mode: 'break', source: 'random' };
const SPAN_KM = 10; // the square is drawn as 10 km across

/** The user's saved equipment and its links, laid out on a ring. Real names, simulated failures. */
function fromEquipment(): N.Net | null {
  const items = equipment.get();
  if (items.length < 2) return null;
  const idx = new Map(items.map((e, i) => [e.id, i]));
  const nodes: N.NetNode[] = items.map((e, i) => {
    const a = (i / items.length) * 2 * Math.PI - Math.PI / 2;
    return { id: i, x: 0.5 + 0.38 * Math.cos(a), y: 0.5 + 0.38 * Math.sin(a), label: e.name };
  });
  const seen = new Set<string>(), links: N.NetLink[] = [];
  items.forEach((e, i) => e.links.forEach((id) => {
    const j = idx.get(id);
    if (j === undefined || j === i) return;
    const k = `${Math.min(i, j)}-${Math.max(i, j)}`;
    if (!seen.has(k)) { seen.add(k); links.push({ a: Math.min(i, j), b: Math.max(i, j) }); }
  }));
  return { nodes, links };
}

export default function Network() {
  const [p, set, reset] = usePersist<P>('network', INIT);
  const [, bump] = useState(0);
  const mine = useMemo(() => (p.source === 'mine' ? fromEquipment() : null), [p.source]);
  const base = useMemo(() => mine ?? N.randomNet(p.n, p.radius, p.seed), [mine, p.n, p.radius, p.seed]);
  // Failures live on a working copy so "repair" can restore the original.
  const net = useRef<N.Net>(base);
  const baseRef = useRef<N.Net | null>(null);
  const ends = useRef<[number, number]>([0, 1]);
  if (baseRef.current !== base) {
    baseRef.current = base;
    net.current = { nodes: base.nodes.map((n) => ({ ...n })), links: base.links.map((l) => ({ ...l })) };
    // Route between the two nodes furthest apart.
    let best = -1;
    base.nodes.forEach((a, i) => base.nodes.forEach((b, j) => { const d = Math.hypot(a.x - b.x, a.y - b.y); if (j > i && d > best) { best = d; ends.current = [i, j]; } }));
  }
  const g = net.current;
  const comp = N.components(g);
  const crit = N.criticals(g);
  const route = N.shortestPath(g, ends.current[0], ends.current[1]);
  const perc = useMemo(() => N.percolation(base, 24, 5), [base]);
  const upNodes = g.nodes.filter((n) => !n.down).length;
  const upLinks = g.links.filter((l) => !l.down && !g.nodes[l.a].down && !g.nodes[l.b].down).length;
  const cutFrac = base.links.length ? 1 - upLinks / base.links.length : 0;
  const giant = upNodes ? comp.largest / g.nodes.length : 0;
  const half = perc.find((x) => x.giant < 0.5)?.removed ?? 1;
  const geo = useRef({ x0: 0, y0: 0, s: 1 });
  const pick = useRef(0);

  const stage = useStage((ctx, w, h) => {
    const c = pal();
    ctx.fillStyle = c.bg0;
    ctx.fillRect(0, 0, w, h);
    const side = w > h * 1.25;
    const chartW = side ? Math.min(300, w * 0.34) : w - 56, chartH = side ? Math.min(210, h * 0.42) : Math.max(64, h * 0.2);
    const gw = side ? w - chartW - 60 : w, gh = side ? h : h - chartH - 50;
    const s = Math.min(gw, gh) - 36, x0 = (gw - s) / 2, y0 = (gh - s) / 2 + 10;
    geo.current = { x0, y0, s };
    const X = (n: N.NetNode) => x0 + n.x * s, Y = (n: N.NetNode) => y0 + n.y * s;
    const onRoute = new Set<string>();
    route?.path.forEach((id, i) => { if (i) onRoute.add(`${Math.min(id, route.path[i - 1])}-${Math.max(id, route.path[i - 1])}`); });
    const palette = [c.ac, c.blue, c.vio, c.ok, c.warn];
    const order = comp.sizes.map((sz, i) => [sz, i]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
    const colorOf = (i: number) => (g.nodes[i].down ? c.tx3 : palette[Math.min(palette.length - 1, order.indexOf(comp.comp[i]))]);
    for (const l of g.links) {
      const a = g.nodes[l.a], b = g.nodes[l.b], k = `${l.a}-${l.b}`;
      const dead = l.down || a.down || b.down;
      ctx.beginPath(); ctx.moveTo(X(a), Y(a)); ctx.lineTo(X(b), Y(b));
      if (dead) { ctx.strokeStyle = alpha(c.crit, l.down ? 0.55 : 0.2); ctx.setLineDash([2, 5]); ctx.lineWidth = 1; }
      else if (onRoute.has(k)) { ctx.strokeStyle = c.tx0; ctx.setLineDash([]); ctx.lineWidth = 3; }
      else if (crit.bridges.has(k)) { ctx.strokeStyle = c.warn; ctx.setLineDash([]); ctx.lineWidth = 2; }
      else { ctx.strokeStyle = alpha(colorOf(l.a), 0.45); ctx.setLineDash([]); ctx.lineWidth = 1; }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    g.nodes.forEach((n, i) => {
      const x = X(n), y = Y(n), end = i === ends.current[0] || i === ends.current[1];
      const r = end ? 7 : 5;
      ctx.fillStyle = n.down ? c.bg0 : colorOf(i);
      ctx.strokeStyle = n.down ? c.crit : crit.nodes.has(i) ? c.warn : c.bg0;
      ctx.lineWidth = n.down || crit.nodes.has(i) ? 2 : 1;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
      if (n.down) { ctx.beginPath(); ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y + 3); ctx.moveTo(x + 3, y - 3); ctx.lineTo(x - 3, y + 3); ctx.stroke(); }
      if (end) { ctx.strokeStyle = c.tx0; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, r + 4, 0, 7); ctx.stroke(); label(ctx, i === ends.current[0] ? 'FROM' : 'TO', x, y - r - 12, c.tx0, 'center', 9); }
      if (n.label) label(ctx, n.label.slice(0, 16), x, y + r + 9, c.tx1, 'center', 9);
    });
    label(ctx, p.mode === 'break' ? 'TAP A LINK OR NODE TO BREAK IT · tap again to repair' : 'TAP TWO NODES TO ROUTE BETWEEN THEM', 10, 12, c.tx2, 'left', 9);
    // Percolation curve
    const qx = side ? gw + 40 : 40, qy = side ? 34 : h - chartH - 30;
    const q = plot(qx, qy, chartW, chartH, [0, 100], [0, 100]);
    axes(ctx, q, { xl: '% of links cut at random', xt: 4, yt: 2 });
    path(ctx, q, perc.map((x) => x.removed * 100), perc.map((x) => x.giant * 100), c.ac, 1.8);
    ctx.fillStyle = c.tx0;
    ctx.beginPath(); ctx.arc(q.x(cutFrac * 100), q.y(giant * 100), 4, 0, 7); ctx.fill();
    label(ctx, 'YOU', Math.min(q.x0 + q.w - 14, q.x(cutFrac * 100) + 8), Math.max(q.y0 + 8, q.y(giant * 100) - 9), c.tx0, 'left', 9);
    label(ctx, '% STILL IN THE BIGGEST GROUP', qx, qy - 10, c.tx2, 'left', 9);
  }, false);

  const onTap = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = pointer(e), { x0, y0, s } = geo.current;
    let bestN = -1, dN = 18;
    g.nodes.forEach((n, i) => { const d = Math.hypot(x0 + n.x * s - pt.x, y0 + n.y * s - pt.y); if (d < dN) { dN = d; bestN = i; } });
    if (p.mode === 'route') {
      if (bestN < 0) return;
      ends.current[pick.current] = bestN;
      pick.current = 1 - pick.current;
      return bump((n) => n + 1);
    }
    if (bestN >= 0 && dN < 11) { g.nodes[bestN].down = !g.nodes[bestN].down; return bump((n) => n + 1); }
    let bestL = -1, dL = 12;
    g.links.forEach((l, i) => {
      const ax = x0 + g.nodes[l.a].x * s, ay = y0 + g.nodes[l.a].y * s, bx = x0 + g.nodes[l.b].x * s, by = y0 + g.nodes[l.b].y * s;
      const t = Math.max(0, Math.min(1, ((pt.x - ax) * (bx - ax) + (pt.y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
      const d = Math.hypot(ax + t * (bx - ax) - pt.x, ay + t * (by - ay) - pt.y);
      if (d < dL) { dL = d; bestL = i; }
    });
    if (bestL >= 0) g.links[bestL].down = !g.links[bestL].down;
    else if (bestN >= 0) g.nodes[bestN].down = !g.nodes[bestN].down;
    bump((n) => n + 1);
  };
  const repair = () => { g.nodes.forEach((n) => (n.down = false)); g.links.forEach((l) => (l.down = false)); bump((n) => n + 1); };
  const randomCut = () => {
    const live = g.links.filter((l) => !l.down);
    if (live.length) live[Math.floor(Math.random() * live.length)].down = true;
    bump((n) => n + 1);
  };
  const attack = () => {
    const deg = g.nodes.map(() => 0);
    g.links.forEach((l) => { if (!l.down && !g.nodes[l.a].down && !g.nodes[l.b].down) { deg[l.a]++; deg[l.b]++; } });
    let best = -1;
    g.nodes.forEach((n, i) => { if (!n.down && (best < 0 || deg[i] > deg[best])) best = i; });
    if (best >= 0) g.nodes[best].down = true;
    bump((n) => n + 1);
  };
  const haveGear = equipment.get().length >= 2;
  const avgDeg = upNodes ? (2 * upLinks) / upNodes : 0;

  return (
    <SimFrame
      title="Network resilience"
      code="SIM-10"
      stage={<canvas ref={stage.ref} onPointerDown={onTap} role="img" aria-label={`Network of ${g.nodes.length} nodes in ${comp.sizes.length} connected groups. ${crit.bridges.size} links and ${crit.nodes.size} nodes are single points of failure.`} />}
      bar={
        <>
          <Seg value={p.mode} options={[{ v: 'break', l: 'Break things' }, { v: 'route', l: 'Pick route ends' }]} onChange={(mode) => set({ mode })} label="Tap action" />
          <div className="lab-run">
            <button className="btn" onClick={randomCut}>Random link failure</button>
            <button className="btn" onClick={attack}>Knock out busiest node</button>
            <button className="btn pri" onClick={repair}>Repair all</button>
          </div>
        </>
      }
      readout={
        <Readout
          items={[
            { k: 'Separate groups', v: comp.sizes.length, tone: comp.sizes.length > 1 ? 'crit' : 'ok' },
            { k: 'In biggest group', v: `${(giant * 100).toFixed(0)} %`, tone: giant < 0.5 ? 'crit' : giant < 1 ? 'warn' : 'ok' },
            { k: 'Nodes up', v: upNodes, u: `of ${g.nodes.length}` },
            { k: 'Links up', v: upLinks, u: `of ${g.links.length}` },
            { k: 'Weak links', v: crit.bridges.size, tone: crit.bridges.size ? 'warn' : 'ok' },
            { k: 'Weak nodes', v: crit.nodes.size, tone: crit.nodes.size ? 'warn' : 'ok' },
            { k: 'Route', v: route ? `${route.hops} hops` : 'NO PATH', u: route && !mine ? `${(route.length * SPAN_KM).toFixed(1)} km` : '', tone: route ? 'ac' : 'crit' },
            { k: 'Links per node', v: avgDeg.toFixed(1) },
            { k: 'Falls apart near', v: `${(half * 100).toFixed(0)} %`, u: 'links cut' },
          ]}
        />
      }
      controls={
        <>
          <Seg value={p.source} options={[{ v: 'random', l: 'Random network' }, { v: 'mine', l: 'My equipment' }]} onChange={(source) => set({ source })} label="Network" />
          {p.source === 'mine' && !mine && <p className="lab-hint">{haveGear ? 'Could not read your equipment.' : 'You need at least two saved equipment items with links between them (Network → Equipment). Showing a random network instead.'}</p>}
          {!mine && (
            <>
              <Slider label="Nodes" value={p.n} min={6} max={60} onChange={(n) => set({ n })} />
              <Slider label="Link reach" value={p.radius} min={0.12} max={0.5} step={0.01} onChange={(radius) => set({ radius })} fmt={(v) => `${(v * SPAN_KM).toFixed(1)} km`} />
              <button className="btn" onClick={() => set({ seed: p.seed + 1 })}>New random layout</button>
            </>
          )}
          <button className="btn" onClick={reset}>Reset all</button>
          <p className="lab-hint"><b style={{ color: 'var(--warn)' }}>Amber</b> links and rings are single points of failure: lose one and part of the network is cut off. Add reach until none are left.</p>
        </>
      }
      explain={
        <>
          <p>Each dot is a station (a radio, a router, a mesh node). A line means two stations can talk directly. Messages hop along lines; the thick white line is the shortest route between FROM and TO.</p>
          <p>Break links and nodes and watch the route bend around the damage, until there is no way through and the network splits into coloured islands.</p>
          <p>The curve shows the average result of cutting links at random. It stays high, then drops off a cliff: networks do not fade gradually, they hold and then fall apart. More links per node moves the cliff to the right.</p>
        </>
      }
      model={`Random geometric graph: nodes scattered in a ${SPAN_KM} km square, linked when closer than the reach. Shortest route by Dijkstra on straight-line length. Weak links and nodes are bridges and articulation points (Tarjan). Curve: largest connected share after removing links in random order, mean of 24 shuffles of the undamaged network. No traffic, capacity, radio propagation or terrain: a link either exists or does not.`}
      inputs={mine ? `node names and links copied from your ${g.nodes.length} saved equipment items. Their positions on the ring and every failure shown are simulated; nothing here reflects whether your equipment is working.` : undefined}
    />
  );
}
