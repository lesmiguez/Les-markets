import { createStore } from './store';

/**
 * User-owned data. Every store here is persisted to IndexedDB, hydrated
 * before first render, and included in export/import bundles. Defined
 * centrally so lazily loaded modules, the terminal and the command palette
 * all see the same state.
 */

export interface Waypoint {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** metres */
  alt?: number | null;
  note?: string;
  created: number;
}
export const waypoints = createStore<Waypoint[]>('waypoints', []);

export interface Note {
  id: string;
  title: string;
  body: string;
  tags: string[];
  pinned?: boolean;
  created: number;
  updated: number;
}
export const notes = createStore<Note[]>('notes', []);

export interface InventoryItem {
  id: string;
  name: string;
  category: string;
  qty: number;
  unit?: string;
  weightG?: number | null;
  location?: string;
  note?: string;
  /** ISO date. */
  expires?: string;
  packed?: boolean;
}
export const inventory = createStore<InventoryItem[]>('inventory', []);

export interface Checklist {
  id: string;
  name: string;
  builtin?: boolean;
  items: { id: string; text: string }[];
}
/** Custom lists and tick state; built-in list definitions live with the Field module. */
export const checklists = createStore<{ custom: Checklist[]; done: Record<string, Record<string, boolean>> }>('checklists', { custom: [], done: {} });

export interface SavedCalc {
  id: string;
  tool: string;
  label: string;
  inputs: Record<string, number | string | null>;
  result: string;
  created: number;
}
export const calcs = createStore<SavedCalc[]>('calcs', []);

export interface LibraryEntry {
  id: string;
  title: string;
  category: string;
  body: string;
  updated: number;
}
export const library = createStore<LibraryEntry[]>('library', []);

export type EquipKind = 'uplink-starlink' | 'uplink-cellular' | 'uplink-isp' | 'router' | 'meshtastic' | 'radio-gmrs' | 'radio-ham' | 'radio-other' | 'sdr' | 'cyberdeck' | 'device' | 'other';
export interface Equipment {
  id: string;
  name: string;
  kind: EquipKind;
  notes: string;
  /** Free-form attributes: callsign, frequency, node id, region, power… */
  fields: Record<string, string>;
  /** Ids of equipment this item connects to (drawn in the topology view). */
  links: string[];
}
export const equipment = createStore<Equipment[]>('equipment', []);

export const NODE_TYPES = ['project', 'idea', 'research', 'technology', 'equipment', 'event', 'note', 'objective'] as const;
export type NodeType = (typeof NODE_TYPES)[number];
export interface GraphNode {
  id: string;
  type: NodeType;
  label: string;
  body: string;
  tags: string[];
  x: number;
  y: number;
  pinned?: boolean;
  /** Neighbours hidden until expanded. */
  collapsed?: boolean;
  url?: string;
  created: number;
  updated: number;
}
export interface GraphLink {
  id: string;
  a: string;
  b: string;
  label: string;
}
export const graph = createStore<{ nodes: GraphNode[]; links: GraphLink[]; seeded?: boolean }>('graph', { nodes: [], links: [] });

export const termHistory = createStore<string[]>('term-history', []);
