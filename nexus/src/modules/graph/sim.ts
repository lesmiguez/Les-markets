/**
 * Minimal force simulation: pairwise repulsion, link springs, weak gravity,
 * collision, velocity damping and alpha cooling. It reports when it has
 * settled so the render loop can stop and the device can idle.
 */
export interface SimNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  pinned: boolean;
  /** Held by the pointer. */
  held?: boolean;
}

export const ALPHA_MIN = 0.012;

export class Sim {
  nodes = new Map<string, SimNode>();
  alpha = 0;

  reheat(a = 0.6) {
    this.alpha = Math.max(this.alpha, a);
  }
  get active() {
    return this.alpha > ALPHA_MIN;
  }

  /** Advance one tick over the visible subset. Returns true while still moving. */
  step(visible: Set<string>, links: [string, string][]): boolean {
    if (!this.active) return false;
    const ns: SimNode[] = [];
    for (const n of this.nodes.values()) if (visible.has(n.id)) ns.push(n);
    const a = this.alpha;
    const REP = 9000;
    for (let i = 0; i < ns.length; i++) {
      const p = ns[i];
      for (let j = i + 1; j < ns.length; j++) {
        const q = ns[j];
        let dx = p.x - q.x, dy = p.y - q.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) {
          dx = (Math.random() - 0.5) * 2;
          dy = (Math.random() - 0.5) * 2;
          d2 = dx * dx + dy * dy + 0.01;
        }
        if (d2 > 360_000) continue;
        const d = Math.sqrt(d2);
        let f = (REP / d2) * a;
        const min = p.r + q.r + 10;
        if (d < min) f += ((min - d) / d) * 0.5;
        const fx = (dx / d) * f, fy = (dy / d) * f;
        p.vx += fx; p.vy += fy;
        q.vx -= fx; q.vy -= fy;
      }
      p.vx -= p.x * 0.008 * a;
      p.vy -= p.y * 0.008 * a;
    }
    for (const [ia, ib] of links) {
      const p = this.nodes.get(ia), q = this.nodes.get(ib);
      if (!p || !q || !visible.has(ia) || !visible.has(ib)) continue;
      const dx = q.x - p.x, dy = q.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - 150) / d) * 0.09 * a;
      p.vx += dx * f; p.vy += dy * f;
      q.vx -= dx * f; q.vy -= dy * f;
    }
    for (const n of ns) {
      if (n.pinned || n.held) {
        n.vx = 0; n.vy = 0;
        continue;
      }
      n.vx *= 0.8; n.vy *= 0.8;
      const sp = Math.hypot(n.vx, n.vy);
      if (sp > 28) { n.vx = (n.vx / sp) * 28; n.vy = (n.vy / sp) * 28; }
      n.x += n.vx; n.y += n.vy;
    }
    this.alpha *= 0.985;
    return this.active;
  }
}
