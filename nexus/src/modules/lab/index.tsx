import { lazy, Suspense, type ReactNode } from 'react';
import './lab.css';
import { go } from '../../core/router';

interface SimDef {
  id: string;
  code: string;
  name: string;
  cat: string;
  blurb: string;
  glyph: ReactNode;
  view: React.LazyExoticComponent<() => ReactNode>;
}
const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, vectorEffect: 'non-scaling-stroke' as const };
const D = { ...S, opacity: 0.45, strokeDasharray: '2 3' };

export const SIMS: SimDef[] = [
  { id: 'orbit', code: 'SIM-01', name: 'Orbital mechanics', cat: 'Space', blurb: 'Launch a spacecraft around a to-scale Earth. Change speed, fire burns, fly a Hohmann transfer.', view: lazy(() => import('./Orbit')),
    glyph: <><circle cx="40" cy="30" r="9" {...S} /><ellipse cx="52" cy="30" rx="34" ry="19" {...D} /><circle cx="86" cy="30" r="2.2" fill="currentColor" /></> },
  { id: 'nbody', code: 'SIM-02', name: 'N-body gravity', cat: 'Space', blurb: 'Many bodies pulling on each other: the figure-eight, Lagrange points, gravity assists.', view: lazy(() => import('./NBody')),
    glyph: <><path d="M20 30c10-22 30-22 40 0s30 22 40 0c-10-22-30-22-40 0s-30 22-40 0Z" {...D} /><circle cx="20" cy="30" r="3" fill="currentColor" /><circle cx="60" cy="30" r="3" fill="currentColor" /><circle cx="100" cy="30" r="3" fill="currentColor" /></> },
  { id: 'radio', code: 'SIM-03', name: 'Radio link', cat: 'Signals', blurb: 'Will two radios reach each other over this terrain? Path loss, Fresnel zone, diffraction, link budget.', view: lazy(() => import('./Radio')),
    glyph: <><path d="M6 52l22-8 16 4 14-22 14 20 18-6 24 12" {...S} /><path d="M10 34 110 30" {...D} /><ellipse cx="60" cy="32" rx="50" ry="7" {...D} /><path d="M10 50V34M110 54V30" {...S} /></> },
  { id: 'solar', code: 'SIM-04', name: 'Solar energy', cat: 'Power', blurb: 'Sun path, panel angle and a battery over several days, for any latitude and date.', view: lazy(() => import('./Solar')),
    glyph: <><path d="M8 50h104" {...S} /><path d="M12 50C30 4 90 4 108 50" {...D} /><circle cx="76" cy="19" r="5" {...S} /><path d="M46 50l18-12 4 12" {...S} /></> },
  { id: 'growth', code: 'SIM-05', name: 'Compound growth', cat: 'Money', blurb: 'Thousands of possible futures for a savings plan, and why the order of good and bad years matters.', view: lazy(() => import('./Growth')),
    glyph: <><path d="M8 52C50 50 80 40 112 6" {...S} /><path d="M8 52C50 51 84 46 112 28" {...D} /><path d="M8 52c40 0 76-2 104-8" {...D} /></> },
  { id: 'flight', code: 'SIM-06', name: 'Gliding flight', cat: 'Flight', blurb: 'How far can it glide? Drag polar, best-glide speed, wind and the slow phugoid oscillation.', view: lazy(() => import('./Flight')),
    glyph: <><path d="M8 12c18 10 30-2 46 10s30 2 58 30" {...S} /><path d="M8 52h104" {...D} /><path d="M50 18l10 4-9 3" {...S} /></> },
  { id: 'pendulum', code: 'SIM-07', name: 'Double pendulum', cat: 'Physics', blurb: 'Two pendulums that start a hair apart and end up nowhere near each other. Chaos, drawn.', view: lazy(() => import('./Pendulum')),
    glyph: <><path d="M60 6 44 28 70 44" {...S} /><path d="M60 6 46 27 76 40" {...D} /><circle cx="44" cy="28" r="3" fill="currentColor" /><circle cx="70" cy="44" r="3" fill="currentColor" /><path d="M40 6h40" {...S} /></> },
  { id: 'waves', code: 'SIM-08', name: 'Wave interference', cat: 'Physics', blurb: 'A ripple tank: two or more sources, a double slit, and the pattern where waves add and cancel.', view: lazy(() => import('./Waves')),
    glyph: <><circle cx="40" cy="30" r="8" {...D} /><circle cx="40" cy="30" r="18" {...D} /><circle cx="40" cy="30" r="28" {...D} /><circle cx="80" cy="30" r="8" {...S} /><circle cx="80" cy="30" r="18" {...S} /><circle cx="80" cy="30" r="28" {...S} /></> },
  { id: 'lorenz', code: 'SIM-09', name: 'Lorenz attractor', cat: 'Physics', blurb: 'The three-equation weather model that gave us the butterfly effect. Rotate it in 3D.', view: lazy(() => import('./Lorenz')),
    glyph: <><path d="M60 30c-10-20-36-20-38 0s24 24 38 0 36-22 38-2-26 24-38 2Z" {...S} /><path d="M60 30c-6-12-26-12-28 0s18 14 28 0 26-13 28-1-18 14-28 1Z" {...D} /></> },
  { id: 'network', code: 'SIM-10', name: 'Network resilience', cat: 'Signals', blurb: 'Cut links and kill nodes in a mesh. See what stays connected and where the weak points are.', view: lazy(() => import('./Network')),
    glyph: <><path d="M16 14 44 30 30 50M44 30l32-14 24 20-26 14-30-20M76 16l-2 34" {...S} /><circle cx="16" cy="14" r="3" fill="currentColor" /><circle cx="44" cy="30" r="3" fill="currentColor" /><circle cx="30" cy="50" r="3" fill="currentColor" /><circle cx="76" cy="16" r="3" fill="currentColor" /><circle cx="100" cy="36" r="3" fill="currentColor" /><circle cx="74" cy="50" r="3" fill="currentColor" /></> },
];

function Home() {
  const item = (s: SimDef) => (
    <button key={s.id} className="lab-item" onClick={() => go(`lab/${s.id}`)}>
      <svg className="g" viewBox="0 0 120 60" preserveAspectRatio="xMidYMid meet" aria-hidden="true">{s.glyph}</svg>
      <div><em className="code">{s.code} · {s.cat.toUpperCase()}</em><b>{s.name}</b><span>{s.blurb}</span></div>
    </button>
  );
  return (
    <div className="lab-home">
      <div className="lab-lede">
        <h2>Simulation laboratory</h2>
        <p>Working models you can push around. Everything here is calculated on this device from physics and the numbers you set — <b className="warn">none of it is live data</b>.</p>
      </div>
      <div className="lab-list">{SIMS.map(item)}</div>
    </div>
  );
}

export default function Lab({ sub }: { sub: string }) {
  const id = sub.split('/')[0];
  const sim = SIMS.find((s) => s.id === id);
  if (!id) return <Home />;
  if (!sim)
    return (
      <div className="state" style={{ minHeight: 240 }}>
        <b>No simulation called “{id}”</b>
        <button className="btn sm" onClick={() => go('lab')}>All simulations</button>
      </div>
    );
  const View = sim.view;
  return (
    <Suspense fallback={<div className="state" style={{ minHeight: 240 }}><b>Loading {sim.name}</b><div className="skel" style={{ width: 120 }} /></div>}>
      <View key={sim.id} />
    </Suspense>
  );
}
