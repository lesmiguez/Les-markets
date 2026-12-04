import { useEffect, useMemo, useRef, useState } from 'react';
import { palette, useSettings } from '../../core/settings';
import { bearingDeg, compassPoint, distanceKm } from '../../core/geo';
import * as F from '../../core/format';
import { go } from '../../core/router';
import { Seg, reducedMotion, useSize } from '../../ui';

/**
 * Proximity radar: every blip is a real, sourced object plotted at its true
 * bearing and great-circle distance from the active position. Nothing is
 * simulated — with no data the scope is empty and says so.
 */
export interface Contact {
  id: string;
  kind: 'quake' | 'weather' | 'disaster' | 'orbital' | 'launch' | 'waypoint';
  label: string;
  detail: string;
  lat: number;
  lon: number;
  time?: number;
  /** 1–4, drives blip size. */
  weight: number;
  route: string;
  source: string;
}

export const KINDS: { id: Contact['kind']; label: string; tone: 'warn' | 'blue' | 'crit' | 'vio' | 'ac' | 'ok' }[] = [
  { id: 'quake', label: 'Seismic', tone: 'warn' },
  { id: 'weather', label: 'Wx alerts', tone: 'blue' },
  { id: 'disaster', label: 'Natural', tone: 'crit' },
  { id: 'orbital', label: 'Orbital', tone: 'vio' },
  { id: 'launch', label: 'Launch', tone: 'ac' },
  { id: 'waypoint', label: 'Waypoints', tone: 'ok' },
];

type Range = '500' | '2500' | 'global';
const MAX_KM = 20015;
const LOG_MIN = 100;

export function Radar({ contacts, lat, lon, hidden, onToggle }: { contacts: Contact[]; lat: number; lon: number; hidden: string[]; onToggle: (kind: string) => void }) {
  const s = useSettings();
  const [wrap, size] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [range, setRange] = useState<Range>('global');
  const [sel, setSel] = useState<string | null>(null);
  const imperial = s.units === 'imperial';

  const plotted = useMemo(() => {
    const frac = (d: number) => {
      if (range === 'global') return d <= LOG_MIN ? (d / LOG_MIN) * 0.12 : 0.12 + (0.88 * Math.log(d / LOG_MIN)) / Math.log(MAX_KM / LOG_MIN);
      return d / +range;
    };
    return contacts
      .filter((c) => !hidden.includes(c.kind))
      .map((c) => {
        const d = distanceKm(lat, lon, c.lat, c.lon);
        return { c, d, b: bearingDeg(lat, lon, c.lat, c.lon), f: frac(d) };
      })
      .filter((p) => p.f <= 1)
      .sort((a, b) => a.d - b.d);
  }, [contacts, hidden, lat, lon, range]);

  const rings = useMemo(() => {
    if (range === 'global') return [100, 1000, 5000, MAX_KM].map((km) => ({ km, f: km <= LOG_MIN ? 0.12 : 0.12 + (0.88 * Math.log(km / LOG_MIN)) / Math.log(MAX_KM / LOG_MIN) }));
    const max = +range;
    return [0.25, 0.5, 0.75, 1].map((f) => ({ km: max * f, f }));
  }, [range]);

  const state = useRef({ plotted, rings, sel, imperial });
  state.current = { plotted, rings, sel, imperial };

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || size.w < 40) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const side = Math.min(size.w, size.h || size.w);
    cv.width = Math.round(size.w * dpr);
    cv.height = Math.round(side * dpr);
    cv.style.height = `${side}px`;
    const ctx = cv.getContext('2d')!;
    const p = palette();
    const tones: Record<string, string> = { warn: p.warn, blue: p.blue, crit: p.crit, vio: p.vio, ac: p.ac, ok: p.ok };
    const kindTone = Object.fromEntries(KINDS.map((k) => [k.id, tones[k.tone]]));
    const still = reducedMotion();
    let raf = 0;
    let last = 0;

    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden || t - last < (still ? 1000 : 50)) return;
      last = t;
      const { plotted: pts, rings: rg, sel: selected, imperial: imp } = state.current;
      const W = size.w, H = side, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 18;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // Scope face
      const face = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
      face.addColorStop(0, p.bg2);
      face.addColorStop(1, p.bg1);
      ctx.fillStyle = face;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();

      ctx.lineWidth = 1;
      ctx.font = `9px ${p.mono}`;
      ctx.textBaseline = 'middle';
      for (const r of rg) {
        ctx.strokeStyle = r.f === 1 ? p.line3 : p.line2;
        ctx.setLineDash(r.f === 1 ? [] : [2, 4]);
        ctx.beginPath();
        ctx.arc(cx, cy, R * r.f, 0, Math.PI * 2);
        ctx.stroke();
        const v = imp ? r.km * 0.621371 : r.km;
        const label = `${v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k' : Math.round(v)}`;
        ctx.fillStyle = p.tx3;
        ctx.textAlign = 'left';
        ctx.fillText(label, cx + 4, cy - R * r.f + 7);
      }
      ctx.setLineDash([]);
      ctx.strokeStyle = p.line;
      for (let a = 0; a < 360; a += 30) {
        const rad = (a * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(cx + Math.sin(rad) * R * 0.12, cy - Math.cos(rad) * R * 0.12);
        ctx.lineTo(cx + Math.sin(rad) * R, cy - Math.cos(rad) * R);
        ctx.stroke();
      }
      ctx.strokeStyle = p.line3;
      for (let a = 0; a < 360; a += 10) {
        const rad = (a * Math.PI) / 180, len = a % 30 === 0 ? 6 : 3;
        ctx.beginPath();
        ctx.moveTo(cx + Math.sin(rad) * R, cy - Math.cos(rad) * R);
        ctx.lineTo(cx + Math.sin(rad) * (R + len), cy - Math.cos(rad) * (R + len));
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = p.tx1;
      ctx.font = `500 10px ${p.mono}`;
      ([['N', 0], ['E', 90], ['S', 180], ['W', 270]] as const).forEach(([l, a]) => {
        const rad = (a * Math.PI) / 180;
        ctx.fillText(l, cx + Math.sin(rad) * (R + 12), cy - Math.cos(rad) * (R + 12));
      });

      // Sweep
      const sweep = still ? -1 : ((t / 7000) % 1) * Math.PI * 2;
      if (!still && 'createConicGradient' in ctx) {
        const g = ctx.createConicGradient(sweep - Math.PI / 2, cx, cy);
        g.addColorStop(0, 'transparent');
        g.addColorStop(0.86, 'transparent');
        g.addColorStop(1, p.ac + '2e');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = p.ac + 'aa';
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.sin(sweep) * R, cy - Math.cos(sweep) * R);
        ctx.stroke();
      }

      // Contacts
      for (const pt of pts) {
        const rad = (pt.b * Math.PI) / 180;
        const x = cx + Math.sin(rad) * R * pt.f, y = cy - Math.cos(rad) * R * pt.f;
        const col = kindTone[pt.c.kind];
        // Brighten as the sweep passes, then decay.
        let glow = 1;
        if (sweep >= 0) {
          const behind = (((sweep - rad) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
          glow = 0.45 + 0.55 * Math.max(0, 1 - behind / (Math.PI * 1.2));
        }
        const r = 1.6 + pt.c.weight * 0.9;
        ctx.globalAlpha = glow;
        ctx.fillStyle = col;
        ctx.beginPath();
        if (pt.c.kind === 'orbital') {
          ctx.moveTo(x, y - r - 1); ctx.lineTo(x + r + 1, y); ctx.lineTo(x, y + r + 1); ctx.lineTo(x - r - 1, y); ctx.closePath();
        } else if (pt.c.kind === 'waypoint' || pt.c.kind === 'launch') {
          ctx.rect(x - r, y - r, r * 2, r * 2);
        } else ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        if (pt.c.weight >= 3) {
          ctx.globalAlpha = glow * 0.5;
          ctx.strokeStyle = col;
          ctx.beginPath();
          ctx.arc(x, y, r + 4, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        if (pt.c.id === selected) {
          ctx.strokeStyle = p.tx0;
          ctx.strokeRect(x - r - 5, y - r - 5, (r + 5) * 2, (r + 5) * 2);
          ctx.strokeStyle = p.tx2;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(x, y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // Own position
      ctx.fillStyle = p.tx0;
      ctx.beginPath();
      ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = p.ac;
      ctx.beginPath();
      ctx.arc(cx, cy, 6, 0, Math.PI * 2);
      ctx.stroke();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [size.w, size.h, s.theme, s.accent, s.motion]);

  const pick = (e: React.PointerEvent) => {
    const rect = canvas.current!.getBoundingClientRect();
    const W = rect.width, H = rect.height, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 18;
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    let best: { id: string; d: number } | null = null;
    for (const pt of plotted) {
      const rad = (pt.b * Math.PI) / 180;
      const d = Math.hypot(cx + Math.sin(rad) * R * pt.f - px, cy - Math.cos(rad) * R * pt.f - py);
      if (d < 24 && (!best || d < best.d)) best = { id: pt.c.id, d };
    }
    setSel(best?.id ?? null);
  };

  const chosen = plotted.find((p) => p.c.id === sel);
  const counts = Object.fromEntries(KINDS.map((k) => [k.id, contacts.filter((c) => c.kind === k.id).length]));
  const nearest = plotted[0];

  return (
    <div className="radar">
      <div className="radar-top">
        <Seg value={range} onChange={setRange} label="Radar range" options={[{ v: '500', l: imperial ? '310 mi' : '500 km' }, { v: '2500', l: imperial ? '1.5k mi' : '2.5k km' }, { v: 'global', l: 'Global' }]} />
        <span className="lbl num">{plotted.length} in range</span>
      </div>
      <div ref={wrap} className="radar-scope">
        <canvas ref={canvas} onPointerDown={pick} style={{ width: '100%', touchAction: 'manipulation' }} role="img" aria-label={`Proximity radar with ${plotted.length} contacts in range`} />
      </div>
      <div className="chips scroll" style={{ marginTop: 6 }}>
        {KINDS.map((k) => (
          <button key={k.id} className={`chip ${hidden.includes(k.id) ? '' : 'on'}`} onClick={() => onToggle(k.id)} aria-pressed={!hidden.includes(k.id)}>
            <i className={k.tone} style={{ background: `var(--${k.tone})` }} />
            {k.label} <span className="num">{counts[k.id]}</span>
          </button>
        ))}
      </div>
      <div className="radar-read">
        {chosen ? (
          <button className="radar-sel" onClick={() => go(chosen.c.route)}>
            <div className="trunc"><b>{chosen.c.label}</b></div>
            <div className="m num">
              {F.qs(F.dist(chosen.d))} · {chosen.b.toFixed(0)}° {compassPoint(chosen.b)}
              {chosen.c.time ? ` · ${F.rel(chosen.c.time)}` : ''} · {chosen.c.source}
            </div>
            <div className="m trunc">{chosen.c.detail}</div>
          </button>
        ) : contacts.length === 0 ? (
          <div className="m">No contacts — waiting for feeds. The scope plots only sourced objects.</div>
        ) : nearest ? (
          <div className="m">
            Nearest: <span className="dim">{nearest.c.label}</span> · <span className="num">{F.qs(F.dist(nearest.d))} {compassPoint(nearest.b)}</span>. Tap a contact for detail.
          </div>
        ) : (
          <div className="m">Nothing inside this range. Widen the range to see more.</div>
        )}
      </div>
    </div>
  );
}
