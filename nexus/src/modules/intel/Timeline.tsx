import { useEffect, useMemo, useRef, useState } from 'react';
import type { IntelEvent } from '../../sources/intel';
import { utcStamp, rel } from '../../core/format';
import { Icon, reducedMotion } from '../../ui';
import { sigClass } from './filters';

export const REPLAY_SPAN = 7 * 86400_000;
/** Events stay on the globe for this long behind the replay cursor. */
export const REPLAY_TRAIL = 24 * 3600_000;
const BUCKETS = 56; // 3-hour bins over 7 days

interface Props {
  /** Events already narrowed by the layer / region / significance filters. */
  events: IntelEvent[];
  now: number;
  /** Replay cursor, or null for the live picture. */
  asOf: number | null;
  onChange(asOf: number | null): void;
}

/**
 * Seven-day activity histogram that doubles as a replay control: drag across it to move
 * the cursor, press play to watch the week unfold. Bars count published events only.
 */
export function Timeline({ events, now, asOf, onChange }: Props) {
  const start = now - REPLAY_SPAN;
  const ref = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const bins = useMemo(() => {
    const out = Array.from({ length: BUCKETS }, () => ({ n: 0, sig: 0 }));
    for (const e of events) {
      if (e.time < start || e.time > now) continue;
      const i = Math.min(BUCKETS - 1, Math.floor(((e.time - start) / REPLAY_SPAN) * BUCKETS));
      out[i].n++;
      if (e.sig > out[i].sig) out[i].sig = e.sig;
    }
    return out;
  }, [events, start, now]);
  const max = Math.max(1, ...bins.map((b) => b.n));
  const total = bins.reduce((a, b) => a + b.n, 0);

  const cursor = useRef(asOf);
  cursor.current = asOf;
  useEffect(() => {
    if (!playing) return;
    // One week in ~24 s; a coarse step keeps redraws (and battery use) low.
    const step = REPLAY_SPAN / 160;
    const id = setInterval(() => {
      const next = (cursor.current ?? start) + step;
      if (next >= now) {
        setPlaying(false);
        onChange(null);
      } else onChange(next);
    }, reducedMotion() ? 450 : 150);
    return () => clearInterval(id);
  }, [playing, start, now]);

  const at = (clientX: number) => {
    const b = ref.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - b.left) / b.width));
    onChange(f > 0.992 ? null : start + f * REPLAY_SPAN);
  };
  const drag = useRef(false);
  const frac = asOf === null ? 1 : (asOf - start) / REPLAY_SPAN;
  const days = Array.from({ length: 7 }, (_, i) => new Date(start + (i + 0.5) * 86400_000).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }).toUpperCase());

  return (
    <div className="intel-tl">
      <div className="intel-tl-h">
        <button
          className="ibtn"
          aria-label={playing ? 'Pause replay' : 'Replay the last seven days'}
          title={playing ? 'Pause' : 'Replay the last 7 days'}
          onClick={() => {
            if (!playing && asOf === null) onChange(start);
            setPlaying((x) => !x);
          }}
        >
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <div className="grow" style={{ minWidth: 0 }}>
          {asOf === null ? (
            <span className="lbl">Last 7 days · {total} events · drag to replay</span>
          ) : (
            <span className="lbl warn">Replay · {utcStamp(asOf)} · {rel(asOf, now)} · trailing 24 h shown</span>
          )}
        </div>
        {asOf !== null && (
          <button className="btn sm pri" onClick={() => (setPlaying(false), onChange(null))}>Live</button>
        )}
      </div>
      <div
        className="intel-tl-bars"
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label="Replay position within the last seven days"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(frac * 100)}
        aria-valuetext={asOf === null ? 'Live' : utcStamp(asOf)}
        onPointerDown={(e) => {
          drag.current = true;
          setPlaying(false);
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          at(e.clientX);
        }}
        onPointerMove={(e) => drag.current && at(e.clientX)}
        onPointerUp={() => (drag.current = false)}
        onPointerCancel={() => (drag.current = false)}
        onKeyDown={(e) => {
          const step = REPLAY_SPAN / BUCKETS;
          if (e.key === 'ArrowLeft') onChange(Math.max(start, (asOf ?? now) - step));
          else if (e.key === 'ArrowRight') { const n = (asOf ?? now) + step; onChange(n >= now ? null : n); }
          else if (e.key === 'End' || e.key === 'Escape') onChange(null);
          else if (e.key === 'Home') onChange(start);
          else return;
          e.preventDefault();
        }}
      >
        {bins.map((b, i) => (
          <i key={i} className={`${sigClass(b.sig)} ${asOf !== null && (i + 1) / BUCKETS > frac ? 'off' : ''}`} style={{ height: b.n ? `${Math.max(8, (b.n / max) * 100)}%` : '2px' }} />
        ))}
        <span className="intel-tl-cur" style={{ left: `${frac * 100}%` }} />
      </div>
      <div className="intel-tl-days">{days.map((d, i) => <span key={i}>{d}</span>)}</div>
    </div>
  );
}
