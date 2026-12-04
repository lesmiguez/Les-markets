/// <reference lib="webworker" />
/** N-body integration off the main thread. The page asks for a batch of steps per frame and gets the new state back. */
import { advance, energy, type System, type Body } from '../../core/sim-nbody';

let sys: System = { G: 1, soft: 0, bodies: [] };
let t = 0;

const snapshot = (id: number, ms: number, steps: number) => {
  const n = sys.bodies.length, buf = new Float64Array(n * 4);
  sys.bodies.forEach((b, i) => { buf[i * 4] = b.x; buf[i * 4 + 1] = b.y; buf[i * 4 + 2] = b.vx; buf[i * 4 + 3] = b.vy; });
  (self as unknown as DedicatedWorkerGlobalScope).postMessage({ type: 'state', id, buf, t, energy: energy(sys), ms, steps }, [buf.buffer]);
};

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.type === 'init') {
    sys = m.sys as System;
    t = 0;
    snapshot(m.id, 0, 0);
  } else if (m.type === 'add') {
    sys.bodies.push(m.body as Body);
    snapshot(m.id, 0, 0);
  } else if (m.type === 'advance') {
    const t0 = performance.now();
    // Work in chunks so a slow device still returns within a frame or so.
    let done = 0;
    while (done < m.steps) {
      const chunk = Math.min(50, m.steps - done);
      advance(sys, m.dt, chunk);
      done += chunk;
      if (performance.now() - t0 > 12) break;
    }
    t += done * m.dt;
    snapshot(m.id, performance.now() - t0, done);
  }
};
