import { useSyncExternalStore } from 'react';
import { settings } from './settings';

export interface Loc {
  lat: number;
  lon: number;
  name: string;
  /** Where this position came from. */
  source: 'gps' | 'saved';
  accuracy?: number;
  altitude?: number | null;
  altitudeAccuracy?: number | null;
  heading?: number | null;
  speed?: number | null;
  time?: number;
}

export type GpsStatus = 'idle' | 'prompting' | 'tracking' | 'denied' | 'unavailable' | 'error';

interface GpsState {
  status: GpsStatus;
  fix?: Loc;
  error?: string;
}

let gps: GpsState = { status: 'idle' };
let watchId: number | null = null;
const subs = new Set<() => void>();
const locSubs = new Set<() => void>();
let lastKey = '';
let snapshot: { gps: GpsState; loc: Loc } | null = null;

function fallback(): Loc {
  const s = settings.get();
  const pick = s.locations.find((l) => l.id === s.activeLocation) ?? s.locations[0];
  return { lat: pick.lat, lon: pick.lon, name: pick.name, source: 'saved' };
}

export function getActiveLocation(): Loc {
  const s = settings.get();
  if (s.activeLocation === 'gps' && gps.fix) return gps.fix;
  return fallback();
}

function emit() {
  snapshot = null;
  subs.forEach((f) => f());
  const l = getActiveLocation();
  const key = `${l.lat.toFixed(2)},${l.lon.toFixed(2)}`;
  if (key !== lastKey) {
    lastKey = key;
    locSubs.forEach((f) => f());
  }
}

/** Fires when the active position moves by roughly a kilometre or more. */
export function onLocationChange(fn: () => void) {
  locSubs.add(fn);
  return () => locSubs.delete(fn);
}

export function startGps(): void {
  if (!('geolocation' in navigator)) {
    gps = { status: 'unavailable', error: 'Geolocation is not supported by this browser' };
    emit();
    return;
  }
  if (watchId !== null) return;
  if (gps.status !== 'tracking') gps = { ...gps, status: 'prompting' };
  emit();
  watchId = navigator.geolocation.watchPosition(
    (p) => {
      gps = {
        status: 'tracking',
        fix: {
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          name: 'Device position',
          source: 'gps',
          accuracy: p.coords.accuracy,
          altitude: p.coords.altitude,
          altitudeAccuracy: p.coords.altitudeAccuracy,
          heading: p.coords.heading,
          speed: p.coords.speed,
          time: p.timestamp,
        },
      };
      emit();
    },
    (e) => {
      const denied = e.code === e.PERMISSION_DENIED;
      gps = { status: denied ? 'denied' : 'error', fix: denied ? undefined : gps.fix, error: denied ? 'Location permission denied' : e.message || 'Position unavailable' };
      if (denied) stopGps(false);
      emit();
    },
    { enableHighAccuracy: true, maximumAge: 15_000, timeout: 30_000 },
  );
}

export function stopGps(reset = true) {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  if (reset) {
    gps = { status: 'idle' };
    emit();
  }
}

/** Start tracking without a prompt when permission was already granted. */
export async function resumeGpsIfGranted() {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    if (p?.state === 'granted') startGps();
    else if (p?.state === 'denied') {
      gps = { status: 'denied', error: 'Location permission denied' };
      emit();
    }
  } catch {
    /* Permissions API unavailable: wait for an explicit request */
  }
}

settings.subscribe(emit);

export function useLocation(): { loc: Loc; gps: GpsState } {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => (snapshot ??= { gps, loc: getActiveLocation() }),
  );
}
export const getGps = () => gps;
