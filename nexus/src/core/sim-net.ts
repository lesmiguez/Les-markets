/** Network resilience on an undirected graph: connectivity, shortest paths, single points of failure. */
import { mulberry32 } from './sim-growth';

export interface NetNode {
  id: number;
  x: number;
  y: number;
  label?: string;
  down?: boolean;
}
export interface NetLink {
  a: number;
  b: number;
  down?: boolean;
}
export interface Net {
  nodes: NetNode[];
  links: NetLink[];
}

/** Random geometric graph: nodes scattered in the unit square, linked when closer than `radius`. */
export function randomNet(n: number, radius: number, seed: number): Net {
  const rnd = mulberry32(seed);
  const nodes: NetNode[] = [];
  let guard = 0;
  while (nodes.length < n && guard++ < n * 200) {
    const x = 0.05 + rnd() * 0.9, y = 0.05 + rnd() * 0.9;
    if (nodes.every((m) => Math.hypot(m.x - x, m.y - y) > 0.45 / Math.sqrt(n))) nodes.push({ id: nodes.length, x, y });
  }
  const links: NetLink[] = [];
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) if (Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y) < radius) links.push({ a: i, b: j });
  return { nodes, links };
}

const alive = (net: Net) => net.links.filter((l) => !l.down && !net.nodes[l.a].down && !net.nodes[l.b].down);
function adjacency(net: Net): number[][] {
  const adj: number[][] = net.nodes.map(() => []);
  for (const l of alive(net)) { adj[l.a].push(l.b); adj[l.b].push(l.a); }
  return adj;
}

/** Component id per node (−1 for nodes that are down) and component sizes. */
export function components(net: Net): { comp: number[]; sizes: number[]; largest: number } {
  const adj = adjacency(net), comp = net.nodes.map(() => -1), sizes: number[] = [];
  net.nodes.forEach((nd, i) => {
    if (nd.down || comp[i] >= 0) return;
    const id = sizes.length, stack = [i];
    let size = 0;
    comp[i] = id;
    while (stack.length) {
      const u = stack.pop()!;
      size++;
      for (const v of adj[u]) if (comp[v] < 0) { comp[v] = id; stack.push(v); }
    }
    sizes.push(size);
  });
  return { comp, sizes, largest: sizes.length ? Math.max(...sizes) : 0 };
}

/** Dijkstra by Euclidean link length. Returns node ids from src to dst, or null if unreachable. */
export function shortestPath(net: Net, src: number, dst: number): { path: number[]; length: number; hops: number } | null {
  if (net.nodes[src]?.down || net.nodes[dst]?.down) return null;
  const adj = adjacency(net), n = net.nodes.length;
  const dist = new Array<number>(n).fill(Infinity), prev = new Array<number>(n).fill(-1), done = new Array<boolean>(n).fill(false);
  dist[src] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || u === dst) break;
    done[u] = true;
    for (const v of adj[u]) {
      const d = dist[u] + Math.hypot(net.nodes[u].x - net.nodes[v].x, net.nodes[u].y - net.nodes[v].y);
      if (d < dist[v]) { dist[v] = d; prev[v] = u; }
    }
  }
  if (dist[dst] === Infinity) return null;
  const path = [dst];
  while (path[0] !== src) path.unshift(prev[path[0]]);
  return { path, length: dist[dst], hops: path.length - 1 };
}

/** Bridges (links whose loss splits the network) and articulation points (nodes whose loss does). */
export function criticals(net: Net): { bridges: Set<string>; nodes: Set<number> } {
  const adj = adjacency(net), n = net.nodes.length;
  const disc = new Array<number>(n).fill(-1), low = new Array<number>(n).fill(0);
  const bridges = new Set<string>(), nodes = new Set<number>();
  let time = 0;
  const dfs = (root: number) => {
    // Iterative DFS to stay safe on large graphs.
    const stack: { u: number; parent: number; i: number; children: number }[] = [{ u: root, parent: -1, i: 0, children: 0 }];
    disc[root] = low[root] = time++;
    while (stack.length) {
      const f = stack[stack.length - 1];
      if (f.i < adj[f.u].length) {
        const v = adj[f.u][f.i++];
        if (v === f.parent) continue;
        if (disc[v] >= 0) low[f.u] = Math.min(low[f.u], disc[v]);
        else {
          disc[v] = low[v] = time++;
          f.children++;
          stack.push({ u: v, parent: f.u, i: 0, children: 0 });
        }
      } else {
        stack.pop();
        const p = stack[stack.length - 1];
        if (p) {
          low[p.u] = Math.min(low[p.u], low[f.u]);
          if (low[f.u] > disc[p.u]) bridges.add(`${Math.min(p.u, f.u)}-${Math.max(p.u, f.u)}`);
          if (p.parent !== -1 && low[f.u] >= disc[p.u]) nodes.add(p.u);
        } else if (f.children > 1) nodes.add(f.u);
      }
    }
  };
  for (let i = 0; i < n; i++) if (!net.nodes[i].down && disc[i] < 0) dfs(i);
  return { bridges, nodes };
}

/**
 * Percolation curve: remove links in random order and record the largest connected
 * share of nodes, averaged over `trials`. Returns [fraction removed, giant share] pairs.
 */
export function percolation(net: Net, trials = 20, seed = 1): { removed: number; giant: number }[] {
  const base = net.links.filter((l) => !net.nodes[l.a].down && !net.nodes[l.b].down);
  const N = net.nodes.filter((n) => !n.down).length || 1, steps = 20;
  const acc = new Array<number>(steps + 1).fill(0);
  const rnd = mulberry32(seed);
  for (let t = 0; t < trials; t++) {
    const order = base.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    for (let s = 0; s <= steps; s++) {
      const cut = new Set(order.slice(0, Math.round((s / steps) * order.length)));
      const sub: Net = { nodes: net.nodes, links: base.filter((_, i) => !cut.has(i)).map((l) => ({ a: l.a, b: l.b })) };
      acc[s] += components(sub).largest / N;
    }
  }
  return acc.map((v, s) => ({ removed: s / steps, giant: v / trials }));
}
