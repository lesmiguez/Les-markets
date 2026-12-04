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
