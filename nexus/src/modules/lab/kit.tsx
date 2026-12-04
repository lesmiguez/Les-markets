import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { palette, type Palette } from '../../core/settings';
import { go } from '../../core/router';
import { Icon, reducedMotion, useBp } from '../../ui';

/* ---------- theme-aware canvas colours ---------- */
let palKey = '';
let palCache: Palette | null = null;
export function pal(): Palette {
  const d = document.documentElement.dataset;
  const k = `${d.theme}|${d.accent}`;
  if (!palCache || k !== palKey) {
    palCache = palette();
    palKey = k;
  }
  return palCache;
}
export const seriesColors = (p: Palette) => [p.ac, p.blue, p.ok, p.warn, p.crit, p.vio];
export const alpha = (hex: string, a: number) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex.trim());
  return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : hex;
};

/* ---------- canvas stage ---------- */
export type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number, dt: number) => void;

/**
 * A canvas that sizes itself, caps the pixel ratio, and animates only while it is
 * running, on screen and the tab is visible. When paused it redraws after every render.
 */
export function useStage(draw: Draw, running: boolean) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const size = useRef({ w: 0, h: 0 });
  const visible = useRef(true);
  const [, bump] = useState(0);

  const paint = (dt: number) => {
    const c = ref.current;
    if (!c || !size.current.w) return;
    const ctx = c.getContext('2d')!;
    const dpr = c.width / size.current.w;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawRef.current(ctx, size.current.w, size.current.h, dt);
  };

  useLayoutEffect(() => {
    const c = ref.current!;
    const ro = new ResizeObserver(() => {
      const r = c.getBoundingClientRect();
      const w = Math.round(r.width), h = Math.round(r.height);
      if (!w || !h) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      size.current = { w, h };
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      paint(0);
      bump((n) => n + 1);
    });
    ro.observe(c);
    const io = new IntersectionObserver(([e]) => (visible.current = e.isIntersecting));
    io.observe(c);
    return () => (ro.disconnect(), io.disconnect());
  }, []);

  useEffect(() => {
    if (!running) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (visible.current && !document.hidden) paint(dt);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  // Paused: any state change repaints once.
  useEffect(() => {
    if (!running) paint(0);
  });

  return { ref, redraw: () => paint(0), size };
}

/** Pointer position in canvas CSS pixels. */
export const pointer = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};

/** Animations start paused when the user or the OS asks for reduced motion. */
export const startRunning = () => !reducedMotion();

/* ---------- persisted parameters ---------- */
export function usePersist<T extends object>(key: string, initial: T): [T, (p: Partial<T>) => void, () => void] {
  const full = `nexus:lab:${key}`;
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(full);
      return raw ? { ...initial, ...JSON.parse(raw) } : initial;
    } catch {
      return initial;
    }
  });
  const set = (p: Partial<T>) =>
    setV((old) => {
      const next = { ...old, ...p };
      try {
        localStorage.setItem(full, JSON.stringify(next));
      } catch {
        /* storage full or blocked: parameters just are not remembered */
      }
      return next;
    });
  return [v, set, () => set(initial)];
}

/* ---------- controls ---------- */
export function Slider({ label, value, min, max, step = 1, unit = '', onChange, fmt, log }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void; fmt?: (v: number) => string; log?: boolean }) {
  const toPos = (v: number) => (log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min));
  const fromPos = (p: number) => (log ? min * (max / min) ** p : min + p * (max - min));
  const snap = (v: number) => Math.min(max, Math.max(min, log ? +v.toPrecision(3) : Math.round(v / step) * step));
  const shown = fmt ? fmt(value) : log ? String(+value.toPrecision(3)) : String(+value.toFixed(step < 1 ? Math.min(4, Math.ceil(-Math.log10(step))) : 0));
  return (
    <label className="sl">
      <span>{label}</span>
      <b className="num">{shown}{unit && <small>{unit}</small>}</b>
      <input type="range" min={0} max={1000} value={Math.round(toPos(value) * 1000)} onChange={(e) => onChange(snap(fromPos(+e.target.value / 1000)))} aria-label={label} aria-valuetext={`${shown} ${unit}`} />
    </label>
  );
}

export function RunBar({ running, onRun, onStep, onReset, children }: { running: boolean; onRun: (r: boolean) => void; onStep?: () => void; onReset: () => void; children?: ReactNode }) {
  return (
    <div className="lab-run">
      <button className="btn pri" onClick={() => onRun(!running)} aria-pressed={running}><Icon name={running ? 'pause' : 'play'} size={12} />{running ? 'Pause' : 'Run'}</button>
      {onStep && <button className="btn" onClick={onStep} disabled={running}>Step</button>}
      <button className="btn" onClick={onReset}><Icon name="refresh" size={12} />Reset</button>
      {children}
    </div>
  );
}

export function Presets<T extends string>({ items, value, onPick }: { items: { id: T; name: string }[]; value?: T; onPick: (id: T) => void }) {
  return (
    <div className="chips scroll" role="group" aria-label="Presets">
      {items.map((p) => <button key={p.id} className={`chip ${p.id === value ? 'on' : ''}`} aria-pressed={p.id === value} onClick={() => onPick(p.id)}>{p.name}</button>)}
    </div>
  );
}

export interface RoItem { k: string; v: ReactNode; u?: string; tone?: 'ok' | 'warn' | 'crit' | 'ac' | 'blue'; span?: boolean }
export function Readout({ items }: { items: RoItem[] }) {
  return (
    <dl className="lab-ro">
      {items.map((i) => (
        <div key={i.k} style={i.span ? { gridColumn: 'span 2' } : undefined}>
          <dt>{i.k}</dt>
          <dd className={`num ${i.tone ?? ''}`}>{i.v}{i.u && <small>{i.u}</small>}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ---------- frame ---------- */
export function SimFrame({ title, code, stage, bar, readout, controls, explain, model, inputs }: { title: string; code: string; stage: ReactNode; bar?: ReactNode; readout?: ReactNode; controls: ReactNode; explain: ReactNode; model: string; inputs?: string }) {
  const bp = useBp();
  const [open, setOpen] = useState(false);
  const wide = bp !== 'n';
  const head = (
    <header className="lab-head">
      <button className="ibtn" onClick={() => go('lab')} aria-label="Back to all simulations"><Icon name="chevL" /></button>
      <span className="code">{code}</span>
      <h2>{title}</h2>
      <span className="lab-sim-tag" title="Everything on this screen is computed from the model and the numbers you set. It is not a measurement.">Simulation · not telemetry</span>
    </header>
  );
  const about = (
    <section className="lab-about">
      <div className="lbl">What you are seeing</div>
      <div className="lab-explain">{explain}</div>
      <div className="lbl">Model</div>
      <p className="src">{model}</p>
      {inputs && <p className="src"><b>Real inputs:</b> {inputs}</p>}
    </section>
  );
  if (wide)
    return (
      <div className="lab-sim wide">
        <div className="lab-main">
          {head}
          <div className="lab-stage">{stage}</div>
          {bar && <div className="lab-bar">{bar}</div>}
        </div>
        <aside className="lab-side">
          {readout && <section><div className="lbl">Readout</div>{readout}</section>}
          <section><div className="lbl">Controls</div><div className="lab-ctl">{controls}</div></section>
          {about}
        </aside>
      </div>
    );
  return (
    <div className="lab-sim">
      {head}
      <div className="lab-stage">{stage}</div>
      {bar && <div className="lab-bar">{bar}</div>}
      {readout && <div className="lab-pad">{readout}</div>}
      <div className={`lab-drawer ${open ? 'open' : ''}`}>
        <button className="lab-drawer-h" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          <Icon name="filter" size={13} />
          <span>Controls</span>
          <Icon name={open ? 'chevU' : 'chevD'} size={13} />
        </button>
        {open && <div className="lab-ctl">{controls}</div>}
      </div>
      {about}
    </div>
  );
}

/* ---------- small drawing helpers ---------- */
export function grid(ctx: CanvasRenderingContext2D, w: number, h: number, step: number, color: string) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = (w / 2) % step; x < w; x += step) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, h); }
  for (let y = (h / 2) % step; y < h; y += step) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(w, Math.round(y) + 0.5); }
  ctx.stroke();
}
export function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign = 'left', size = 10) {
  ctx.font = `500 ${size}px ${pal().mono}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}
/** "Nice" tick values covering [min, max]. */
export function ticks(min: number, max: number, count = 5): number[] {
  const span = max - min || 1, raw = span / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(+v.toPrecision(12));
  return out;
}
/** Plot area helper for canvas charts. */
export function plot(x0: number, y0: number, w: number, h: number, xd: [number, number], yd: [number, number]) {
  return {
    x: (v: number) => x0 + ((v - xd[0]) / (xd[1] - xd[0])) * w,
    y: (v: number) => y0 + h - ((v - yd[0]) / (yd[1] - yd[0])) * h,
    ix: (px: number) => xd[0] + ((px - x0) / w) * (xd[1] - xd[0]),
    iy: (py: number) => yd[0] + ((y0 + h - py) / h) * (yd[1] - yd[0]),
    x0, y0, w, h, xd, yd,
  };
}
export type Plot = ReturnType<typeof plot>;
export function axes(ctx: CanvasRenderingContext2D, p: Plot, o: { xl?: string; yl?: string; xf?: (v: number) => string; yf?: (v: number) => string; xt?: number; yt?: number } = {}) {
  const c = pal();
  ctx.lineWidth = 1;
  ctx.strokeStyle = c.line;
  ctx.beginPath();
  for (const v of ticks(p.yd[0], p.yd[1], o.yt ?? 4)) {
    const y = Math.round(p.y(v)) + 0.5;
    ctx.moveTo(p.x0, y); ctx.lineTo(p.x0 + p.w, y);
    label(ctx, (o.yf ?? String)(v), p.x0 - 4, y, c.tx2, 'right', 9);
  }
  for (const v of ticks(p.xd[0], p.xd[1], o.xt ?? 5)) {
    const x = Math.round(p.x(v)) + 0.5;
    ctx.moveTo(x, p.y0); ctx.lineTo(x, p.y0 + p.h);
    label(ctx, (o.xf ?? String)(v), x, p.y0 + p.h + 9, c.tx2, 'center', 9);
  }
  ctx.stroke();
  ctx.strokeStyle = c.line3;
  ctx.strokeRect(Math.round(p.x0) + 0.5, Math.round(p.y0) + 0.5, Math.round(p.w), Math.round(p.h));
  if (o.xl) label(ctx, o.xl, p.x0 + p.w, p.y0 + p.h + 21, c.tx3, 'right', 9);
  if (o.yl) label(ctx, o.yl, p.x0 + 4, p.y0 + 8, c.tx3, 'left', 9);
}
export function path(ctx: CanvasRenderingContext2D, p: Plot, xs: ArrayLike<number>, ys: ArrayLike<number>, color: string, width = 1.5, dash?: number[]) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(p.x0, p.y0, p.w, p.h);
  ctx.clip();
  ctx.beginPath();
  let pen = false;
  for (let i = 0; i < xs.length; i++) {
    const y = ys[i];
    if (!Number.isFinite(y)) { pen = false; continue; }
    if (pen) ctx.lineTo(p.x(xs[i]), p.y(y)); else ctx.moveTo(p.x(xs[i]), p.y(y));
    pen = true;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash ?? []);
  ctx.stroke();
  ctx.restore();
}
export const fmtSI = (v: number, digits = 3) => {
  const a = Math.abs(v);
  if (a >= 1e9) return `${+(v / 1e9).toPrecision(digits)}B`;
  if (a >= 1e6) return `${+(v / 1e6).toPrecision(digits)}M`;
  if (a >= 1e3) return `${+(v / 1e3).toPrecision(digits)}k`;
  return `${+v.toPrecision(digits)}`;
};
export const fmtDur = (s: number) => {
  if (!Number.isFinite(s)) return '∞';
  if (s < 120) return `${s.toFixed(1)} s`;
  if (s < 7200) return `${(s / 60).toFixed(1)} min`;
  if (s < 172800) return `${(s / 3600).toFixed(2)} h`;
  return `${(s / 86400).toFixed(2)} d`;
};
