import { settings } from './settings';
import { localAlerts } from '../sources/weather';
import { quakes } from '../sources/intel';
import { spaceWx } from '../sources/space';

/**
 * Foreground notifications. A browser cannot poll while NEXUS is closed
 * without a push server, so these fire only while the app is open (or
 * installed and running in the background on platforms that allow it).
 * Extension point: a push backend can call the same `notify`.
 */
const seen = new Set<string>();
let primed = false;

export const notifySupported = () => typeof Notification !== 'undefined';

export async function requestNotify(): Promise<NotificationPermission | 'unsupported'> {
  if (!notifySupported()) return 'unsupported';
  return Notification.permission === 'default' ? Notification.requestPermission() : Notification.permission;
}

export function notify(title: string, body: string, tag: string) {
  if (!notifySupported() || Notification.permission !== 'granted') return;
  try {
    navigator.serviceWorker?.ready.then((r) => r.showNotification(title, { body, tag, icon: `${import.meta.env.BASE_URL}icons/icon-192.png` })).catch(() => new Notification(title, { body, tag }));
  } catch {
    /* ignore */
  }
}

function check() {
  const n = settings.get().notify;
  const fire = (id: string, title: string, body: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    if (primed && n.enabled) notify(title, body, id);
  };
  if (n.weather) for (const a of localAlerts.get().data?.alerts ?? []) if (a.severity === 'Extreme' || a.severity === 'Severe') fire(`wx-${a.id}`, a.event, a.headline);
  for (const q of quakes.get().data ?? []) if (q.mag >= n.quakeMag) fire(`q-${q.id}`, `M${q.mag.toFixed(1)} earthquake`, q.place);
  const kp = spaceWx.get().data?.kpNow;
  if (kp !== null && kp !== undefined && kp >= n.kp) fire(`kp-${Math.floor(Date.now() / (3 * 3600_000))}`, `Geomagnetic storm — Kp ${kp.toFixed(1)}`, 'Planetary K index has reached your alert threshold.');
}

let unsub: (() => void)[] = [];
function sync() {
  const on = settings.get().notify.enabled;
  if (on && !unsub.length) {
    // Subscribing registers a watcher, so the scheduler keeps these feeds fresh on every screen.
    unsub = [localAlerts, quakes, spaceWx].map((s) => (void s.ensure(), s.subscribe(check)));
    setTimeout(() => {
      check();
      primed = true;
    }, 20_000);
  } else if (!on && unsub.length) {
    unsub.forEach((u) => u());
    unsub = [];
    primed = false;
  }
}

export function startWatchers() {
  sync();
  settings.subscribe(sync);
}
