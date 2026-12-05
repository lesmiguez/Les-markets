import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export interface ModuleDef {
  id: string;
  label: string;
  short: string;
  code: string;
  icon: string;
  blurb: string;
  /** Cannot be disabled. */
  core?: boolean;
  view: LazyExoticComponent<ComponentType<{ sub: string }>>;
}

export const MODULES: ModuleDef[] = [
  { id: 'command', label: 'Command Center', short: 'Home', code: 'CMD', icon: 'command', blurb: 'Situational awareness', core: true, view: lazy(() => import('../modules/command')) },
  { id: 'intel', label: 'Global Intelligence', short: 'World', code: 'INT', icon: 'intel', blurb: 'World monitoring map', view: lazy(() => import('../modules/intel')) },
  { id: 'enviro', label: 'Environmental', short: 'Weather', code: 'ENV', icon: 'enviro', blurb: 'Weather, radar, sky', view: lazy(() => import('../modules/enviro')) },
  { id: 'aero', label: 'Aerospace & Orbital', short: 'Space', code: 'ORB', icon: 'sat', blurb: 'Satellites, launches, space weather', view: lazy(() => import('../modules/aero')) },
  { id: 'finance', label: 'Financial Intelligence', short: 'Markets', code: 'FIN', icon: 'finance', blurb: 'Rates, indices, crypto', view: lazy(() => import('../modules/finance')) },
  { id: 'comms', label: 'Communications & Network', short: 'Network', code: 'COM', icon: 'comms', blurb: 'Link diagnostics, radio', view: lazy(() => import('../modules/comms')) },
  { id: 'field', label: 'Field Operations', short: 'Tools', code: 'FLD', icon: 'field', blurb: 'Navigation and calculators', view: lazy(() => import('../modules/field')) },
  { id: 'graph', label: 'Knowledge System', short: 'Knowledge', code: 'PIN', icon: 'graph', blurb: 'Graph, notebooks, bookmarks, search', view: lazy(() => import('../modules/graph')) },
  { id: 'lab', label: 'Simulation Laboratory', short: 'Lab', code: 'SIM', icon: 'cpu', blurb: 'Interactive simulations', view: lazy(() => import('../modules/lab')) },
  { id: 'system', label: 'System', short: 'System', code: 'SYS', icon: 'eye', blurb: 'Activity, briefing, health', view: lazy(() => import('../modules/system')) },
  { id: 'terminal', label: 'Terminal', short: 'Console', code: 'TRM', icon: 'terminal', blurb: 'Command console', view: lazy(() => import('../modules/terminal')) },
  { id: 'settings', label: 'Configuration', short: 'Settings', code: 'CFG', icon: 'settings', blurb: 'Themes, data, backup', core: true, view: lazy(() => import('../modules/settings')) },
];

export const moduleById = (id: string) => MODULES.find((m) => m.id === id);

/** Field tools, addressable as #/field/<id>; listed here so the palette and favourites work before the module loads. */
export const FIELD_TOOLS: { id: string; label: string; icon: string; group: string }[] = [
  { id: 'compass', label: 'Compass', icon: 'field', group: 'Navigate' },
  { id: 'position', label: 'GPS position', icon: 'locate', group: 'Navigate' },
  { id: 'coords', label: 'Coordinate converter', icon: 'swap', group: 'Navigate' },
  { id: 'bearing', label: 'Bearing & distance', icon: 'target', group: 'Navigate' },
  { id: 'waypoints', label: 'Waypoints', icon: 'pin', group: 'Navigate' },
  { id: 'notes', label: 'Notes', icon: 'note', group: 'Record' },
  { id: 'inventory', label: 'Equipment inventory', icon: 'box', group: 'Record' },
  { id: 'checklists', label: 'Preparedness checklists', icon: 'list', group: 'Record' },
  { id: 'library', label: 'Reference library', icon: 'book', group: 'Record' },
  { id: 'battery', label: 'Battery runtime', icon: 'bolt', group: 'Power' },
  { id: 'power', label: 'Electrical power', icon: 'power', group: 'Power' },
  { id: 'solar', label: 'Solar charging', icon: 'sun', group: 'Power' },
  { id: 'fuel', label: 'Fuel runtime', icon: 'fuel', group: 'Power' },
  { id: 'los', label: 'Radio line of sight', icon: 'radio', group: 'Compute' },
  { id: 'units', label: 'Unit conversion', icon: 'calc', group: 'Compute' },
  { id: 'time', label: 'UTC & time zones', icon: 'clock', group: 'Compute' },
  { id: 'shadow', label: 'Sun compass & shadow', icon: 'sun', group: 'Navigate' },
  { id: 'compare', label: 'Equipment comparison', icon: 'layers', group: 'Record' },
  { id: 'generator', label: 'Generator sizing', icon: 'fuel', group: 'Power' },
  { id: 'banksim', label: 'Battery bank simulator', icon: 'bolt', group: 'Power' },
  { id: 'inverter', label: 'Inverter draw', icon: 'power', group: 'Power' },
  { id: 'planner', label: 'World time planner', icon: 'grid', group: 'Compute' },
  { id: 'dates', label: 'Date calculator', icon: 'clock', group: 'Compute' },
  { id: 'subnet', label: 'Subnet calculator', icon: 'graph', group: 'Data & security' },
  { id: 'codec', label: 'Encode / decode', icon: 'swap', group: 'Data & security' },
  { id: 'hash', label: 'Hash & checksum', icon: 'shield', group: 'Data & security' },
  { id: 'password', label: 'Password generator', icon: 'shield', group: 'Data & security' },
  { id: 'qr', label: 'QR code maker', icon: 'grid', group: 'Data & security' },
  { id: 'qrscan', label: 'QR scanner', icon: 'eye', group: 'Data & security' },
  { id: 'resistor', label: 'Resistor colour code', icon: 'cpu', group: 'Electronics' },
  { id: 'divider', label: 'Voltage divider & LED', icon: 'cpu', group: 'Electronics' },
  { id: 'filters', label: 'RC / RL / LC', icon: 'cpu', group: 'Electronics' },
  { id: 'combine', label: 'Series & parallel', icon: 'cpu', group: 'Electronics' },
  { id: 'wire', label: 'Wire gauge (AWG)', icon: 'link', group: 'Electronics' },
  { id: 'decibel', label: 'dB & dBm', icon: 'calc', group: 'Electronics' },
  { id: 'atmos', label: 'Density altitude & TAS', icon: 'plane', group: 'Aviation' },
  { id: 'crosswind', label: 'Crosswind', icon: 'wind', group: 'Aviation' },
  { id: 'flightfuel', label: 'Fuel & descent', icon: 'fuel', group: 'Aviation' },
  { id: 'windtri', label: 'Route leg & wind', icon: 'plane', group: 'Aviation' },
];

/** Screens inside modules, so search can jump straight to them. `keys` are extra words people might type. */
export const SCREENS: { route: string; label: string; icon: string; keys: string }[] = [
  { route: 'system', label: 'Briefing — what matters now', icon: 'eye', keys: 'summary today news changes' },
  { route: 'system/activity', label: 'Activity log', icon: 'eye', keys: 'requests history what is it doing' },
  { route: 'system/sources', label: 'Source health', icon: 'eye', keys: 'data feeds status' },
  { route: 'system/device', label: 'Device and storage', icon: 'cpu', keys: 'capabilities sensors space battery' },
  { route: 'intel/nuclear', label: 'Nuclear near me', icon: 'intel', keys: 'nuclear threat reactor power plant radiation fallout emergency zone' },
  { route: 'aero/sky', label: 'Star map — your sky now', icon: 'sat', keys: 'stars constellations night' },
  { route: 'aero/planets', label: 'Planets tonight', icon: 'sat', keys: 'mars jupiter venus saturn solar system rise set' },
  { route: 'aero/aurora', label: 'Aurora forecast', icon: 'sat', keys: 'northern lights' },
  { route: 'aero/passes', label: 'Space Station passes', icon: 'sat', keys: 'iss overhead visible' },
  { route: 'aero/launches', label: 'Rocket launches', icon: 'sat', keys: 'countdown spacex' },
  { route: 'aero/spacewx', label: 'Space weather', icon: 'sat', keys: 'solar flare kp storm' },
  { route: 'enviro/wind', label: 'Wind map', icon: 'enviro', keys: 'gusts flow' },
  { route: 'enviro/timeline', label: 'Weather timeline', icon: 'enviro', keys: 'hourly forecast twilight' },
  { route: 'enviro/atmosphere', label: 'Atmosphere', icon: 'enviro', keys: 'pressure humidity air' },
  { route: 'enviro/history', label: 'Weather history', icon: 'enviro', keys: 'past climate records' },
  { route: 'finance/watch', label: 'Price board', icon: 'finance', keys: 'watchlist quotes' },
  { route: 'finance/analytics', label: 'Market analytics', icon: 'finance', keys: 'heatmap correlation regime' },
  { route: 'finance/rates', label: 'Interest rates', icon: 'finance', keys: 'treasury yield curve' },
  { route: 'finance/crypto', label: 'Crypto', icon: 'finance', keys: 'bitcoin ethereum order book' },
  { route: 'finance/macro', label: 'Economy', icon: 'finance', keys: 'inflation jobs gdp' },
  { route: 'finance/models', label: 'Money calculators', icon: 'finance', keys: 'loan mortgage savings retirement' },
  { route: 'finance/portfolio', label: 'Paper portfolio (pretend money)', icon: 'finance', keys: 'practice trading simulation' },
  { route: 'comms/spectrum', label: 'Radio spectrum chart', icon: 'comms', keys: 'frequency bands' },
  { route: 'comms/calc', label: 'Radio calculators', icon: 'comms', keys: 'antenna horizon link budget' },
  { route: 'comms/propagation', label: 'Radio propagation', icon: 'comms', keys: 'hf muf conditions' },
  { route: 'comms/monitor', label: 'Connection monitor', icon: 'comms', keys: 'latency ping internet' },
  { route: 'graph/notes', label: 'Notebooks', icon: 'note', keys: 'write pages wiki' },
  { route: 'graph/canvas', label: 'Canvas board', icon: 'graph', keys: 'whiteboard cards' },
  { route: 'graph/bookmarks', label: 'Bookmarks', icon: 'star', keys: 'saved' },
  { route: 'graph/db', label: 'My tables', icon: 'graph', keys: 'database lists spreadsheet' },
  { route: 'graph/search', label: 'Search my notes', icon: 'search', keys: 'find' },
  { route: 'lab/orbit', label: 'Sim: Orbital mechanics', icon: 'cpu', keys: 'spacecraft hohmann' },
  { route: 'lab/nbody', label: 'Sim: N-body gravity', icon: 'cpu', keys: 'planets three body' },
  { route: 'lab/radio', label: 'Sim: Radio link', icon: 'cpu', keys: 'terrain fresnel' },
  { route: 'lab/solar', label: 'Sim: Solar energy', icon: 'cpu', keys: 'panel battery sun' },
  { route: 'lab/growth', label: 'Sim: Compound growth', icon: 'cpu', keys: 'savings monte carlo' },
  { route: 'lab/flight', label: 'Sim: Gliding flight', icon: 'cpu', keys: 'glide aircraft' },
  { route: 'lab/pendulum', label: 'Sim: Double pendulum', icon: 'cpu', keys: 'chaos' },
  { route: 'lab/waves', label: 'Sim: Wave interference', icon: 'cpu', keys: 'ripple double slit' },
  { route: 'lab/lorenz', label: 'Sim: Lorenz attractor', icon: 'cpu', keys: 'butterfly chaos' },
  { route: 'lab/network', label: 'Sim: Network resilience', icon: 'cpu', keys: 'mesh nodes' },
];
