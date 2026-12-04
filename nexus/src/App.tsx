import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MODULES, moduleById, FIELD_TOOLS, SCREENS, type ModuleDef } from './core/registry';
import { go, useRoute } from './core/router';
import { useSettings, patchSettings, applyAppearance, type ThemeId } from './core/settings';
import { useHealth, refreshAll, isStale } from './core/data';
import { useLocation, startGps } from './core/location';
import { COMMANDS } from './core/commands';
import './core/commands-extra';
import { evaluate } from './core/calc';
import { searchLocal, SEARCH_KIND_LABEL } from './core/knowledge';
import { bookmarks, recents, openDossier, closeDossier } from './core/dossier';
import { notes, waypoints, graph } from './core/userdata';
import { clock, utcClock } from './core/format';
import { useLink } from './sources/net';
import { Icon, Sheet, Toasts, useBp, useNow, toast } from './ui';
import { GUIDE, BASICS, guide } from './core/guide';
import { useStore } from './core/store';
import { logActivity } from './core/activity';

const Dossier = lazy(() => import('./dossier'));

export function enabledModules(mods: Record<string, boolean>): ModuleDef[] {
  return MODULES.filter((m) => m.core || mods[m.id] !== false);
}

class Boundary extends Component<{ children: ReactNode; name: string }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="state err" style={{ minHeight: 240 }}>
        <b>{this.props.name} failed to render</b>
        <span>{this.state.err.message}</span>
        <button className="btn sm" onClick={() => this.setState({ err: null })}>Reload module</button>
      </div>
    );
  }
}

function Clocks() {
  const now = useNow(1000);
  return (
    <div className="sb-clocks" aria-label="Clocks">
      <span className="num">{clock(now, undefined, true)}</span>
      <span className="lbl">LCL</span>
      <span className="num dim">{utcClock(now)}</span>
      <span className="lbl">UTC</span>
    </div>
  );
}

function HealthDot() {
  const sources = useHealth();
  const active = sources.filter((s) => s.get().status !== 'idle' || s.get().data !== undefined);
  const failing = active.filter((s) => s.get().status === 'error');
  const stale = active.filter((s) => s.get().status !== 'error' && isStale(s, s.get()));
  const cls = failing.length ? 'crit' : stale.length ? 'warn' : active.length ? 'ok' : 'faint';
  return (
    <button className="sb-pill" onClick={() => go('command/health')} title={`${active.length - failing.length}/${active.length} data sources healthy`} aria-label={`Data sources: ${failing.length} failing, ${stale.length} stale`}>
      <i className={`dot ${cls}`} />
      <span className="num">{active.length - failing.length}/{active.length}</span>
      <span className="lbl from-wide">SRC</span>
    </button>
  );
}

function StatusBar({ mod, onPalette, onSwipe, onHelp }: { mod: ModuleDef; onPalette: () => void; onSwipe: (dir: 1 | -1) => void; onHelp: () => void }) {
  const link = useLink();
  const { loc, gps } = useLocation();
  const touch = useRef<{ x: number; y: number } | null>(null);
  return (
    <header
      className="sb"
      onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
      onTouchEnd={(e) => {
        if (!touch.current) return;
        const dx = e.changedTouches[0].clientX - touch.current.x;
        const dy = e.changedTouches[0].clientY - touch.current.y;
        touch.current = null;
        if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 2) onSwipe(dx < 0 ? 1 : -1);
      }}
    >
      <button className="sb-brand" onClick={() => go('command')} aria-label="NEXUS command center">
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <path d="M10 1.5 17.4 5.75v8.5L10 18.5 2.6 14.25v-8.5L10 1.500Z" fill="none" stroke="var(--ac)" strokeWidth="1.2" />
          <path d="M6.500 13V7l7 6V7" fill="none" stroke="var(--tx0)" strokeWidth="1.300" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        <b>NEXUS</b>
      </button>
      <div className="sb-mod">
        <span className="code">{mod.code}</span>
        <span className="trunc">{mod.label}</span>
      </div>
      <span className="sp" />
      <Clocks />
      <button className="sb-pill" onClick={() => (gps.status === 'tracking' ? go('field/position') : (patchSettings({ activeLocation: 'gps' }), startGps()))} title={loc.source === 'gps' ? 'Device position in use' : `Using saved location: ${loc.name}. Tap to request GPS.`} aria-label="Position source">
        <Icon name="locate" size={13} className={loc.source === 'gps' ? 'ok' : gps.status === 'prompting' ? 'ac' : 'faint'} />
        <span className="lbl from-wide">{loc.source === 'gps' ? 'GPS' : 'SAVED'}</span>
      </button>
      <button className="sb-pill" onClick={() => go('comms')} title={link.online ? 'Online' : 'Offline'} aria-label={link.online ? 'Network online' : 'Network offline'}>
        <Icon name={link.online ? 'wifi' : 'wifiOff'} size={13} className={link.online ? 'ok' : 'crit'} />
        <span className={`lbl from-wide ${link.online ? '' : 'crit'}`}>{link.online ? link.effectiveType?.toUpperCase() ?? 'LINK' : 'OFFLINE'}</span>
      </button>
      <HealthDot />
      <button className="sb-pill" onClick={onHelp} aria-label="How to use this screen" title="How to use this screen">
        <b className="sb-q" aria-hidden="true">?</b>
      </button>
      <button className="sb-pill sb-k" onClick={onPalette} aria-label="Open command palette" title="Command palette (Ctrl/⌘ K)">
        <Icon name="search" size={13} />
        <kbd className="from-wide">⌘K</kbd>
      </button>
    </header>
  );
}

function Nav({ mods, active, onDeck }: { mods: ModuleDef[]; active: string; onDeck: () => void }) {
  const bp = useBp();
  const landscapePhone = typeof window !== 'undefined' && window.innerHeight < 520 && window.innerWidth > window.innerHeight;
  const rail = bp !== 'n' || landscapePhone;
  const primary = rail ? mods : mods.slice(0, 4);
  return (
    <nav className={rail ? 'nav rail' : 'nav bar'} aria-label="Modules">
      {primary.map((m) => (
        <button key={m.id} className={m.id === active ? 'on' : ''} aria-current={m.id === active ? 'page' : undefined} onClick={() => go(m.id)} title={m.label}>
          <Icon name={m.icon} size={18} />
          <span>{m.short}</span>
        </button>
      ))}
      {!rail && (
        <button className={primary.some((m) => m.id === active) ? '' : 'on'} onClick={onDeck} aria-label="All modules">
          <Icon name="grid" size={18} />
          <span>More</span>
        </button>
      )}
    </nav>
  );
}

function Deck({ mods, active, onClose }: { mods: ModuleDef[]; active: string; onClose: () => void }) {
  return (
    <Sheet title="All screens" onClose={onClose}>
      <div className="deck-grid">
        {mods.map((m) => (
          <button key={m.id} className={m.id === active ? 'on' : ''} onClick={() => (go(m.id), onClose())}>
            <Icon name={m.icon} size={20} />
            <b>{m.label}</b>
            <span>{m.blurb}</span>
            <i className="code">{m.code}</i>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

interface PItem {
  id: string;
  title: string;
  hint: string;
  icon: string;
  keys?: string;
  run(): void;
}

function Palette({ mods, onClose }: { mods: ModuleDef[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const items = useMemo<PItem[]>(() => {
    const themes: ThemeId[] = ['obsidian', 'phantom', 'signal'];
    const out: PItem[] = [
      ...mods.map((m) => ({ id: `m-${m.id}`, title: m.label, hint: 'Module', icon: m.icon, keys: `${m.short} ${m.blurb}`, run: () => go(m.id) })),
      ...SCREENS.filter((x) => mods.some((m) => m.id === x.route.split('/')[0])).map((x) => ({ id: `v-${x.route}`, title: x.label, hint: 'Screen', icon: x.icon, keys: x.keys, run: () => go(x.route) })),
      ...FIELD_TOOLS.map((t) => ({ id: `t-${t.id}`, title: t.label, hint: 'Field tool', icon: t.icon, keys: t.group, run: () => go(`field/${t.id}`) })),
      { id: 'a-refresh', title: 'Refresh all data', hint: 'Action', icon: 'refresh', run: () => void refreshAll().then((r) => toast(`${r.filter((x) => x.status !== 'error').length}/${r.length} sources refreshed`)) },
      { id: 'a-gps', title: 'Use device position (GPS)', hint: 'Action', icon: 'locate', run: () => (patchSettings({ activeLocation: 'gps' }), startGps()) },
      ...themes.map((t) => ({ id: `th-${t}`, title: `Theme: ${t[0].toUpperCase()}${t.slice(1)}`, hint: 'Appearance', icon: 'eye', run: () => (patchSettings({ theme: t, accent: 'theme' }), applyAppearance()) })),
      ...COMMANDS.filter((c) => !['clear', 'help', 'open', 'theme'].includes(c.name)).map((c) => ({ id: `c-${c.name}`, title: `> ${c.name}`, hint: c.desc, icon: 'terminal', keys: (c.aliases ?? []).join(' '), run: () => go(`terminal/${c.name}`) })),
      ...bookmarks.get().map((b) => ({ id: `b-${b.kind}-${b.id}`, title: b.title, hint: `Bookmark · ${b.kind}`, icon: 'star', keys: (b.tags ?? []).join(' '), run: () => openDossier(b) })),
      ...recents.get().slice(0, 15).map((b) => ({ id: `r-${b.kind}-${b.id}`, title: b.title, hint: `Recent · ${b.kind}`, icon: 'clock', run: () => openDossier(b) })),
      ...notes.get().slice(0, 200).map((n) => ({ id: `n-${n.id}`, title: n.title || 'Untitled note', hint: 'Note', icon: 'note', keys: `${n.tags.join(' ')} ${n.body.slice(0, 200)}`, run: () => go(`field/notes`) })),
      ...waypoints.get().map((w) => ({ id: `w-${w.id}`, title: w.name, hint: 'Waypoint', icon: 'pin', keys: w.note ?? '', run: () => go('field/waypoints') })),
      ...graph.get().nodes.map((n) => ({ id: `g-${n.id}`, title: n.label, hint: `Graph · ${n.type}`, icon: 'graph', keys: n.tags.join(' '), run: () => go(`graph/${n.id}`) })),
    ];
    return out;
  }, [mods]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [...items.filter((i) => i.id.startsWith('r-')).slice(0, 4), ...items.filter((i) => !/^[nwgbr]-/.test(i.id))].slice(0, 40);
    const extra: PItem[] = [];
    // "> command" runs it in the console; arithmetic is answered in place.
    if (q.trim().startsWith('>') && q.trim().length > 1) extra.push({ id: 'x-run', title: `Run “${q.trim().slice(1).trim()}” in the console`, hint: 'Console', icon: 'terminal', run: () => go(`terminal/${encodeURIComponent(q.trim().slice(1).trim())}`) });
    // Everything saved on this device: notes, pages, bookmarks, table rows, gear…
    const local: PItem[] = [];
    if (t.length >= 2) for (const r of searchLocal(t, 12)) local.push({ id: `s-${r.kind}-${r.id}`, title: r.title, hint: `${SEARCH_KIND_LABEL[r.kind]}${r.snippet ? ` · ${r.snippet.slice(0, 40)}` : ''}`, icon: 'note', run: () => go(r.route) });
    if (/[\d)][\s]*[-+*/^%!]|\w\(/.test(q)) {
      try {
        const v = evaluate(q);
        if (Number.isFinite(v)) {
          const txt = String(Number.isInteger(v) ? v : +v.toPrecision(12));
          extra.push({ id: 'x-calc', title: `= ${txt}`, hint: 'Calculator · Enter copies', icon: 'calc', run: () => void navigator.clipboard?.writeText(txt).then(() => toast(`Copied ${txt}`)) });
        }
      } catch {
        /* not arithmetic */
      }
    }
    const words = t.split(/\s+/);
    const matched = items
      .map((i) => {
        const hay = `${i.title} ${i.hint} ${i.keys ?? ''}`.toLowerCase();
        if (!words.every((w) => hay.includes(w))) return null;
        return { i, score: (i.title.toLowerCase().startsWith(t) ? 0 : i.title.toLowerCase().includes(t) ? 1 : 2) + (i.id.startsWith('m-') ? 0 : 0.5) };
      })
      .filter((x): x is { i: PItem; score: number } => !!x)
      .sort((a, b) => a.score - b.score)
      .slice(0, 30)
      .map((x) => x.i);
    return [...extra, ...matched, ...local].reduce<PItem[]>((acc, i) => (acc.some((x) => x.title === i.title) ? acc : (acc.push(i), acc)), []);
  }, [q, items]);
  useEffect(() => setSel(0), [q]);
  useEffect(() => void listRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }), [sel]);
  const run = (i?: PItem) => {
    if (!i) return;
    onClose();
    i.run();
  };
  return (
    <div className="scrim pal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pal" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="pal-in">
          <Icon name="search" />
          <input
            autoFocus
            value={q}
            placeholder="Search screens, tools, your notes… or type 2+2, or > command"
            aria-label="Search commands"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(shown.length - 1, s + 1)));
              else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
              else if (e.key === 'Enter') run(shown[sel]);
              else if (e.key === 'Escape') onClose();
            }}
          />
          <button className="ibtn" onClick={onClose} aria-label="Close palette"><Icon name="close" /></button>
        </div>
        <div className="pal-list" ref={listRef} role="listbox">
          {shown.map((i, n) => (
            <button key={i.id} role="option" aria-selected={n === sel} className={n === sel ? 'on' : ''} onMouseEnter={() => setSel(n)} onClick={() => run(i)}>
              <Icon name={i.icon} size={15} />
              <span className="trunc">{i.title}</span>
              <em className="trunc">{i.hint}</em>
            </button>
          ))}
          {!shown.length && <div className="state">No match for “{q}”</div>}
        </div>
      </div>
    </div>
  );
}


/** One-line plain description of the current screen, until dismissed. */
function Intro({ mod, onHelp }: { mod: ModuleDef; onHelp: () => void }) {
  const g = useStore(guide);
  const entry = GUIDE[mod.id];
  if (!entry || g.hidden[mod.id]) return null;
  return (
    <div className="intro" role="note">
      <p>{entry.what}</p>
      <button className="btn sm" onClick={onHelp}>How to use</button>
      <button className="ibtn" aria-label="Hide this tip" onClick={() => guide.set((v) => ({ ...v, hidden: { ...v.hidden, [mod.id]: true } }))}><Icon name="close" size={14} /></button>
    </div>
  );
}

function Help({ mod, mods, onClose }: { mod: ModuleDef; mods: ModuleDef[]; onClose: () => void }) {
  const [id, setId] = useState(mod.id);
  const cur = mods.find((m) => m.id === id) ?? mod;
  const entry = GUIDE[cur.id];
  return (
    <Sheet title="How to use NEXUS" onClose={onClose}>
      <div className="help">
        <div className="chips" role="tablist" aria-label="Screen">
          {mods.map((m) => (
            <button key={m.id} role="tab" aria-selected={m.id === id} className={`chip ${m.id === id ? 'on' : ''}`} onClick={() => setId(m.id)}>{m.short}</button>
          ))}
        </div>
        <h3>{cur.label}</h3>
        {entry && (
          <>
            <p className="help-what">{entry.what}</p>
            <div className="lbl">Things to try</div>
            <ol>{entry.tips.map((t) => <li key={t}>{t}</li>)}</ol>
          </>
        )}
        {cur.id !== mod.id && <button className="btn pri" onClick={() => (go(cur.id), onClose())}>Open {cur.short}</button>}
        <div className="lbl" style={{ marginTop: 16 }}>The basics</div>
        <ul>{BASICS.map((t) => <li key={t}>{t}</li>)}</ul>
        <button className="btn sm" onClick={() => (guide.set((v) => ({ ...v, hidden: {} })), toast('Screen tips are showing again'))}>Show the tips on every screen again</button>
      </div>
    </Sheet>
  );
}

function Welcome({ onClose, onHelp }: { onClose: () => void; onHelp: () => void }) {
  const done = () => (guide.set((v) => ({ ...v, welcomed: true })), onClose());
  return (
    <Sheet title="Welcome to NEXUS" onClose={done}>
      <div className="help">
        <p className="help-what">NEXUS is one place to check what is going on: weather, a live globe of world events, the sky, markets and your internet connection, plus tools, a notebook and science simulations that work offline.</p>
        <ol>
          <li><b>Look around.</b> The bar at the bottom switches screens. Tapping things is safe — nothing here sends messages or spends money.</li>
          <li><b>Set your place.</b> Weather and alerts start at Zachary, Louisiana. Tap “Use my location” below to use your phone’s GPS instead.</li>
          <li><b>Find anything.</b> Tap the magnifying glass at the top and type what you want, like “planets”, “password” or “loan”.</li>
          <li><b>Stuck?</b> Tap the <b>?</b> at the top of any screen. It explains that screen in plain words.</li>
        </ol>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn pri" onClick={() => (patchSettings({ activeLocation: 'gps' }), startGps(), done())}>Use my location</button>
          <button className="btn" onClick={() => (done(), go('settings/locations'))}>Pick a city</button>
          <button className="btn" onClick={() => (done(), onHelp())}>Show me how</button>
          <button className="btn" onClick={done}>Just start</button>
        </div>
      </div>
    </Sheet>
  );
}

export default function App() {
  const s = useSettings();
  const route = useRoute();
  const [palette, setPalette] = useState(false);
  const [deck, setDeck] = useState(false);
  const [help, setHelp] = useState(false);
  const g = useStore(guide);
  const mods = useMemo(() => {
    const en = enabledModules(s.modules);
    const order = s.navOrder;
    return [...en].sort((a, b) => (order.indexOf(a.id) < 0 ? 99 : order.indexOf(a.id)) - (order.indexOf(b.id) < 0 ? 99 : order.indexOf(b.id)));
  }, [s.modules, s.navOrder]);
  const mod = mods.find((m) => m.id === route.module) ?? moduleById('command')!;

  useEffect(() => applyAppearance(s), [s.theme, s.accent, s.density, s.motion]);
  useEffect(() => {
    if (!mods.some((m) => m.id === route.module)) go('command', true);
  }, [route.module, mods]);
  useEffect(() => {
    document.title = `NEXUS · ${mod.short}`;
    logActivity('nav', mod.id, `Opened ${mod.label}`);
  }, [mod]);
  // Moving to another screen puts the dossier away, so it never sits on top of the new one.
  const firstNav = useRef(true);
  useEffect(() => {
    if (firstNav.current) firstNav.current = false;
    else closeDossier();
  }, [route.module]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '');
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        setPalette(true);
      } else if (e.altKey && /^[0-9]$/.test(e.key)) {
        const m = mods[(+e.key + 9) % 10];
        if (m) (e.preventDefault(), go(m.id));
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [mods]);

  const cycle = (dir: 1 | -1) => {
    const i = mods.findIndex((m) => m.id === mod.id);
    go(mods[(i + dir + mods.length) % mods.length].id);
  };
  const View = mod.view;
  return (
    <div className="app">
      <StatusBar mod={mod} onPalette={() => setPalette(true)} onSwipe={cycle} onHelp={() => setHelp(true)} />
      <Intro mod={mod} onHelp={() => setHelp(true)} />
      <Nav mods={mods} active={mod.id} onDeck={() => setDeck(true)} />
      <main className="main" id="main" key={mod.id}>
        <Boundary name={mod.label}>
          <Suspense fallback={<div className="state" style={{ minHeight: 200 }}><b>Loading {mod.label}</b><div className="skel" style={{ width: 120 }} /></div>}>
            <View sub={route.sub} />
          </Suspense>
        </Boundary>
      </main>
      {deck && <Deck mods={mods} active={mod.id} onClose={() => setDeck(false)} />}
      {palette && <Palette mods={mods} onClose={() => setPalette(false)} />}
      {help && <Help mod={mod} mods={mods} onClose={() => setHelp(false)} />}
      {!g.welcomed && !help && <Welcome onClose={() => undefined} onHelp={() => setHelp(true)} />}
      <Suspense fallback={null}><Dossier /></Suspense>
      <Toasts />
    </div>
  );
}
