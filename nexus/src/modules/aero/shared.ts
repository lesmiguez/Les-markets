import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useSource, type Live, type Source } from '../../core/data';
import { satVisual, ISS_ID } from '../../sources/space';
import { makeSat, predictPasses, type Pass, type Sat } from '../../core/orbit';
import type { Loc } from '../../core/location';

export const CSS_ID = 48274;
export const HST_ID = 20580;
const KEY = 'nexus:aero:tracked';

export function useSats() {
  const live = useSource(satVisual);
  const sats = useMemo(() => (live.data ?? []).map(makeSat).filter((x): x is Sat => !!x), [live.data]);
  return { live, sats };
}

/** Objects the pass predictor follows. A device-local preference. */
export function useTracked(): [number[], (ids: number[]) => void] {
  const [ids, setIds] = useState<number[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      if (Array.isArray(v) && v.every((x) => typeof x === 'number')) return v;
    } catch {
      /* ignore */
    }
    return [ISS_ID, CSS_ID, HST_ID];
  });
  const set = (next: number[]) => {
    setIds(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  return [ids, set];
}

export interface PassState {
  passes: Pass[];
  computing: boolean;
  /** When the prediction window starts. */
  from: number;
}

/**
 * 48-hour pass table for the tracked objects. Recomputed when the catalog,
 * the tracked set or the observer (to ~1 km) changes, and every 30 minutes —
 * never per render. Runs after paint so the tab stays responsive.
 */
export function usePasses(sats: Sat[], ids: number[], loc: Loc, minEl = 10): PassState {
  const [state, setState] = useState<PassState>({ passes: [], computing: false, from: Date.now() });
  const [bucket, setBucket] = useState(() => Math.floor(Date.now() / 1_800_000));
  useEffect(() => {
    const t = setInterval(() => setBucket(Math.floor(Date.now() / 1_800_000)), 60_000);
    return () => clearInterval(t);
  }, []);
  const lat = +loc.lat.toFixed(2), lon = +loc.lon.toFixed(2);
  const idKey = ids.join(',');
  useEffect(() => {
    const pick = sats.filter((s) => ids.includes(s.id));
    if (!pick.length) {
      setState({ passes: [], computing: false, from: Date.now() });
      return;
    }
    setState((p) => ({ ...p, computing: true }));
    let cancelled = false;
    const timer = setTimeout(() => {
      const from = Date.now();
      const all: Pass[] = [];
      for (const s of pick) all.push(...predictPasses(s, { lat, lon, altM: loc.altitude ?? 0 }, from, 48, minEl));
      all.sort((a, b) => a.start - b.start);
      if (!cancelled) setState({ passes: all, computing: false, from });
    }, 40);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sats, idKey, lat, lon, bucket, minEl]);
  return state;
}

export const shortName = (name: string) => name.replace(/\s*\((ZARYA|TIANHE)\)/, '').replace(/^CSS$/, 'TIANGONG');

const noSub = () => () => {};
/**
 * Like useSource(src, on) but does not subscribe while off. The shared scheduler
 * refreshes any source that has subscribers, so a plain disabled useSource would
 * still pull a large on-demand feed.
 */
export function useOnDemand<T>(src: Source<T>, on: boolean): Live<T> {
  const st = useSyncExternalStore(on ? src.subscribe : noSub, src.get, src.get);
  useEffect(() => {
    if (on) void src.ensure();
  }, [src, on]);
  return { ...st, src, refresh: () => void src.ensure(true), loading: st.status === 'loading' };
}
