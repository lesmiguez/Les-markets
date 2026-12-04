import { createStore, useStore } from './store';

export type ThemeId = 'obsidian' | 'phantom' | 'signal';
export type AccentId = 'theme' | 'cyan' | 'blue' | 'emerald' | 'violet';
export type Density = 'compact' | 'standard' | 'comfortable';
export type Units = 'imperial' | 'metric';

export interface SavedLocation {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

export interface HomeModule {
  id: string;
  on: boolean;
}

export interface Settings {
  theme: ThemeId;
  accent: AccentId;
  density: Density;
  units: Units;
  hour12: boolean;
  motion: boolean;
  /** Saved places; the first entry is the fallback when GPS is unavailable. */
  locations: SavedLocation[];
  /** 'gps' follows the device when permitted, otherwise a saved location id. */
  activeLocation: string;
  /** Multiplier applied to every source's refresh interval (0.5 = twice as often). */
  refreshScale: number;
  autoRefresh: boolean;
  modules: Record<string, boolean>;
  home: HomeModule[];
  priorities: string[];
  favorites: string[];
  navOrder: string[];
  notify: { enabled: boolean; weather: boolean; quakeMag: number; kp: number };
  /** User-supplied keys for optional providers. Stored on this device only. */
  keys: { finnhub: string; twelvedata: string };
  equityProvider: 'none' | 'finnhub' | 'twelvedata';
  /** Optional self-hosted gateway for sources a browser cannot reach directly. */
  gatewayUrl: string;
  aiEndpoint: string;
  zones: string[];
  cryptos: string[];
}

export const HOME_MODULES: { id: string; label: string }[] = [
  { id: 'briefing', label: 'Briefing' },
  { id: 'launcher', label: 'Screens' },
  { id: 'radar', label: 'Proximity radar' },
  { id: 'priority', label: 'Priority indicators' },
  { id: 'position', label: 'Position & link' },
  { id: 'weather', label: 'Local weather' },
  { id: 'alerts', label: 'Active warnings' },
  { id: 'intel', label: 'Intelligence highlights' },
  { id: 'markets', label: 'Market status' },
  { id: 'space', label: 'Space weather' },
  { id: 'health', label: 'Source health' },
  { id: 'tools', label: 'Favorite tools' },
];

export const DEFAULT_SETTINGS: Settings = {
  theme: 'obsidian',
  accent: 'theme',
  density: 'standard',
  units: 'imperial',
  hour12: false,
  motion: true,
  locations: [{ id: 'zachary', name: 'Zachary, LA', lat: 30.6485, lon: -91.1565 }],
  activeLocation: 'gps',
  refreshScale: 1,
  autoRefresh: true,
  modules: {},
  home: HOME_MODULES.map((m) => ({ id: m.id, on: true })),
  priorities: ['wx-temp', 'wx-alerts', 'kp', 'quake', 'btc', 'ust10', 'net', 'iss'],
  favorites: ['compass', 'coords', 'bearing', 'waypoints', 'battery', 'los'],
  navOrder: [],
  notify: { enabled: false, weather: true, quakeMag: 6.5, kp: 7 },
  keys: { finnhub: '', twelvedata: '' },
  equityProvider: 'none',
  gatewayUrl: '',
  aiEndpoint: '',
  zones: ['UTC', 'America/Chicago', 'America/New_York', 'Europe/London', 'Asia/Tokyo'],
  cryptos: ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'LINK'],
};

export const settings = createStore<Settings>('settings', DEFAULT_SETTINGS, {
  sync: true,
  merge: (saved, initial) => {
    const s = { ...initial, ...saved, notify: { ...initial.notify, ...saved.notify }, keys: { ...initial.keys, ...saved.keys } } as Settings;
    // New home modules introduced by an update are appended, not lost.
    const known = new Set(s.home.map((h) => h.id));
    HOME_MODULES.forEach((m, i) => {
      if (!known.has(m.id)) s.home.splice(Math.min(i, s.home.length), 0, { id: m.id, on: true });
    });
    s.home = s.home.filter((h) => HOME_MODULES.some((m) => m.id === h.id));
    if (!s.locations?.length) s.locations = initial.locations;
    return s;
  },
});

export const useSettings = () => useStore(settings);
export function patchSettings(p: Partial<Settings>) {
  settings.set((s) => ({ ...s, ...p }));
}

export function applyAppearance(s: Settings = settings.get()) {
  const el = document.documentElement;
  el.dataset.theme = s.theme;
  el.dataset.density = s.density;
  if (s.accent === 'theme') delete el.dataset.accent;
  else el.dataset.accent = s.accent;
  el.dataset.motion = s.motion ? 'on' : 'off';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', getComputedStyle(el).getPropertyValue('--bg0').trim() || '#06080b');
}

/** Resolved CSS colour tokens for canvas renderers. */
export function palette() {
  const cs = getComputedStyle(document.documentElement);
  const g = (n: string) => cs.getPropertyValue(n).trim();
  return {
    bg0: g('--bg0'), bg1: g('--bg1'), bg2: g('--bg2'), bg3: g('--bg3'), bg4: g('--bg4'),
    line: g('--line'), line2: g('--line2'), line3: g('--line3'),
    tx0: g('--tx0'), tx1: g('--tx1'), tx2: g('--tx2'), tx3: g('--tx3'),
    ac: g('--ac'), acDim: g('--ac-dim'), blue: g('--blue'), ok: g('--ok'), vio: g('--vio'), warn: g('--warn'), crit: g('--crit'),
    mono: g('--f-mono'),
  };
}
export type Palette = ReturnType<typeof palette>;
