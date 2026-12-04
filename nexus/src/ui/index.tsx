import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { freshness, type Live } from '../core/data';
import { Icon } from './Icon';

export { Icon } from './Icon';
export * from './charts';

// ── Hooks ────────────────────────────────────────────────────

/** Re-render on an interval, aligned to the wall clock; paused while the tab is hidden. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, intervalMs - (Date.now() % intervalMs) + 5);
    };
    const vis = () => {
      clearTimeout(timer);
      if (!document.hidden) tick();
    };
    tick();
    document.addEventListener('visibilitychange', vis);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [intervalMs]);
  return now;
}

export type Bp = 'n' | 'm' | 'l';
const bpOf = (): Bp => (window.innerWidth >= 1100 ? 'l' : window.innerWidth >= 640 ? 'm' : 'n');
const bpSub = (fn: () => void) => {
  window.addEventListener('resize', fn);
  return () => window.removeEventListener('resize', fn);
};
/** n = closed fold / phone portrait, m = unfolded / tablet, l = desktop. */
export const useBp = (): Bp => useSyncExternalStore(bpSub, bpOf);

export function useSize<T extends HTMLElement>(): [React.RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width), h = Math.round(e.contentRect.height);
      setSize((p) => (p.w === w && p.h === h ? p : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

export const reducedMotion = () => document.documentElement.dataset.motion === 'off' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ── Panel ────────────────────────────────────────────────────

export function Fresh({ of }: { of: Live<any> | Live<any>[] }) {
  useNow(15000);
  const list = Array.isArray(of) ? of : [of];
  if (!list.length) return null;
  // Show the worst state among the feeds behind a panel.
  const order = ['err', 'stale', 'loading', 'cached', 'idle', 'delayed', 'live'];
  const fs = list.map((l) => freshness(l.src, l)).sort((a, b) => order.indexOf(a.cls) - order.indexOf(b.cls));
  let f = fs[0];
  // Several feeds, only some failed: say how many answered instead of calling the whole panel unavailable.
  const bad = fs.filter((x) => x.cls === 'err').length;
  if (bad && bad < fs.length) f = { ...f, cls: 'stale', label: `${fs.length - bad} of ${fs.length} feeds` };
  const title = list.map((l) => `${l.src.provider}: ${freshness(l.src, l).label}${l.error ? ` (${l.error})` : ''}`).join('\n');
  return (
    <span className={`fresh ${f.cls}`} title={title}>
      <i />
      {f.label}
    </span>
  );
}

interface PanelProps {
  title: string;
  code?: string;
  of?: Live<any> | Live<any>[];
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
  /** Offer a fullscreen toggle. */
  expandable?: boolean;
  onRefresh?: () => void;
  style?: CSSProperties;
  bodyStyle?: CSSProperties;
}

export function Panel({ title, code, of, actions, children, className = '', flush, expandable, onRefresh, style, bodyStyle }: PanelProps) {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [full]);
  const refresh = onRefresh ?? (of ? () => (Array.isArray(of) ? of : [of]).forEach((l) => l.refresh()) : undefined);
  return (
    <section className={`panel ${full ? 'full' : ''} ${className}`} style={style} aria-label={title}>
      <header className="panel-h">
        {code && <span className="code">{code}</span>}
        <h3>{title}</h3>
        <span className="sp" />
        {of && <Fresh of={of} />}
        {actions}
        {refresh && (
          <button className="ibtn" onClick={refresh} title="Refresh" aria-label={`Refresh ${title}`}>
            <Icon name="refresh" />
          </button>
        )}
        {expandable && (
          <button className="ibtn" onClick={() => setFull((v) => !v)} title={full ? 'Exit fullscreen' : 'Fullscreen'} aria-label={full ? 'Exit fullscreen' : `Expand ${title}`}>
            <Icon name={full ? 'collapse' : 'expand'} />
          </button>
        )}
      </header>
      <div className={`panel-b ${flush ? 'flush' : ''}`} style={bodyStyle}>
        {children}
      </div>
    </section>
  );
}

/** Loading / error / unconfigured / empty wrapper around a feed-backed view. */
export function Gate<T>({ of, children, empty, isEmpty, lines = 3 }: { of: Live<T>; children: (data: T) => ReactNode; empty?: ReactNode; isEmpty?: (d: T) => boolean; lines?: number }) {
  if (of.data === undefined) {
    if (of.status === 'unconfigured') return <div className="state"><b>Not configured</b>{of.error}</div>;
    if (of.status === 'error')
      return (
        <div className="state err">
          <b>Source unavailable</b>
          <span>{of.src.provider}: {of.error}</span>
          <button className="btn sm" onClick={of.refresh}>Retry</button>
        </div>
      );
    return (
      <div className="col" style={{ padding: 4 }} aria-busy="true" aria-label="Loading">
        {Array.from({ length: lines }, (_, i) => <div key={i} className="skel" style={{ width: `${88 - i * 17}%` }} />)}
      </div>
    );
  }
  if (isEmpty?.(of.data)) return <div className="state">{empty ?? 'No data'}</div>;
  return <>{children(of.data)}</>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="state">
      <b>{title}</b>
      {children}
    </div>
  );
}

export function Src({ of }: { of: Live<any> | Live<any>[] }) {
  const list = Array.isArray(of) ? of : [of];
  const seen = new Set<string>();
  return (
    <div className="src">
      SOURCE{' '}
      {list.filter((l) => !seen.has(l.src.provider) && seen.add(l.src.provider)).map((l, i) => (
        <span key={l.src.id}>
          {i > 0 && ' · '}
          <a href={l.src.home} target="_blank" rel="noreferrer">{l.src.provider}</a>
        </span>
      ))}
    </div>
  );
}

// ── Readouts & controls ──────────────────────────────────────

export function Stat({ label, value, unit, sub, tone, size }: { label: string; value: ReactNode; unit?: string; sub?: ReactNode; tone?: string; size?: 'big' | 'sm' }) {
  return (
    <div className={`stat ${size ?? ''}`}>
      <div className="lbl">{label}</div>
      <div className={`v ${tone ?? ''}`}>
        {value}
        {unit && <small>{unit}</small>}
      </div>
      {sub !== undefined && <div className="s">{sub}</div>}
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (T | { v: T; l: string })[]; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => {
        const v = typeof o === 'string' ? o : o.v;
        const l = typeof o === 'string' ? o : o.l;
        return (
          <button key={v} className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onChange(v)}>
            {l}
          </button>
        );
      })}
    </div>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: readonly { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} className={t.id === value ? 'on' : ''} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="tog">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <i />
      <span>{label}</span>
    </label>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <em className="src" style={{ fontStyle: 'normal' }}>{hint}</em>}
    </label>
  );
}

/** Numeric input that tolerates intermediate text while typing. */
export function NumInput({ value, onChange, step, min, max, placeholder }: { value: number | null; onChange: (v: number | null) => void; step?: number; min?: number; max?: number; placeholder?: string }) {
  const [txt, setTxt] = useState(value === null || Number.isNaN(value) ? '' : String(value));
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      setTxt(value === null || Number.isNaN(value) ? '' : String(value));
    }
  }, [value]);
  return (
    <input
      className="inp"
      inputMode="decimal"
      type="number"
      step={step ?? 'any'}
      min={min}
      max={max}
      placeholder={placeholder}
      value={txt}
      onChange={(e) => {
        setTxt(e.target.value);
        const v = e.target.value === '' ? null : Number(e.target.value);
        last.current = v;
        onChange(v !== null && Number.isFinite(v) ? v : null);
      }}
    />
  );
}

// ── Sheet ────────────────────────────────────────────────────

export function Sheet({ title, onClose, children, actions, wide }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', esc, true);
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => {
      window.removeEventListener('keydown', esc, true);
      prev?.focus?.();
    };
  }, [onClose]);
  const down = (e: React.PointerEvent) => {
    drag.current = { y: e.clientY, dy: 0 };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (!drag.current || !ref.current) return;
    drag.current.dy = Math.max(0, e.clientY - drag.current.y);
    ref.current.style.transform = `translateY(${drag.current.dy}px)`;
  };
  const up = () => {
    if (!drag.current || !ref.current) return;
    const dy = drag.current.dy;
    drag.current = null;
    if (dy > 90) onClose();
    else ref.current.style.transform = '';
  };
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} style={wide ? { maxWidth: 860 } : undefined}>
        <div className="sheet-grab" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        <div className="sheet-h">
          <h3 className="trunc">{title}</h3>
          {actions}
          <button className="ibtn" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <div className="sheet-b">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

// ── Toasts ───────────────────────────────────────────────────

interface ToastMsg {
  id: number;
  text: string;
  err?: boolean;
}
let toasts: ToastMsg[] = [];
const toastSubs = new Set<() => void>();
let toastId = 0;
export function toast(text: string, err = false) {
  const t = { id: ++toastId, text, err };
  toasts = [...toasts, t];
  toastSubs.forEach((f) => f());
  setTimeout(() => {
    toasts = toasts.filter((x) => x !== t);
    toastSubs.forEach((f) => f());
  }, err ? 5000 : 2600);
}
export function Toasts() {
  const list = useSyncExternalStore(
    (fn) => {
      toastSubs.add(fn);
      return () => toastSubs.delete(fn);
    },
    () => toasts,
  );
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.err ? 'err' : ''}`}>{t.text}</div>
      ))}
    </div>
  );
}

export async function copyText(text: string, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(what);
  } catch {
    toast('Clipboard unavailable', true);
  }
}

export function downloadFile(name: string, content: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Two-step destructive button: first tap arms, second confirms. */
export function ConfirmBtn({ onConfirm, children, className = 'btn sm danger' }: { onConfirm: () => void; children: ReactNode; className?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button className={className} onClick={() => (armed ? (setArmed(false), onConfirm()) : setArmed(true))}>
      {armed ? 'Confirm?' : children}
    </button>
  );
}
