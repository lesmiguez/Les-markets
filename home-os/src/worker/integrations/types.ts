/**
 * The contract every integration implements. Home OS never talks to a vendor directly
 * outside an integration module, and the app only offers a command when the device's
 * own API reports it.
 */
import type { Env } from '../env';

export type DeviceKind =
  | 'light' | 'switch' | 'lock' | 'garage' | 'thermostat' | 'camera' | 'doorbell'
  | 'contact' | 'motion' | 'leak' | 'smoke' | 'co' | 'sensor';

export type CommandName =
  | 'on' | 'off' | 'setLevel' | 'lock' | 'unlock' | 'open' | 'close'
  | 'setMode' | 'setHeat' | 'setCool' | 'setRange' | 'liveStream';

/** Temperatures are always Celsius here; the app converts for display. */
export interface DeviceState {
  power?: 'on' | 'off';
  level?: number;
  lock?: 'locked' | 'unlocked' | 'jammed' | 'unknown';
  door?: 'open' | 'closed' | 'opening' | 'closing' | 'unknown';
  contact?: 'open' | 'closed';
  motion?: 'active' | 'inactive';
  water?: 'wet' | 'dry';
  smoke?: 'detected' | 'clear' | 'tested';
  co?: 'detected' | 'clear' | 'tested';
  temperature?: number;
  humidity?: number;
  mode?: string;
  hvac?: 'heating' | 'cooling' | 'idle' | 'off' | 'fan';
  heatSetpoint?: number;
  coolSetpoint?: number;
  eco?: boolean;
  battery?: number;
}

export interface DeviceMeta {
  modes?: string[];
  minSetpoint?: number;
  maxSetpoint?: number;
  /** Camera live view the browser can play; absent when the API offers none. */
  liveStream?: 'webrtc';
  /** Short notes the app shows to explain a limitation. */
  notes?: string[];
}

export interface NormalizedDevice {
  externalId: string;
  name: string;
  room?: string | null;
  kind: DeviceKind;
  /** true / false when the service reports connectivity; null when it doesn't say. */
  online: boolean | null;
  state: DeviceState;
  /** Field -> time (ms) the service says the value was reported. Missing = not reported with a time. */
  reported: Partial<Record<keyof DeviceState, number>>;
  commands: CommandName[];
  meta: DeviceMeta;
}

export interface DeviceEvent {
  externalId: string;
  ts: number;
  category: 'camera' | 'access' | 'alert';
  title: string;
}

/** A past event an integration can supply, e.g. the demo's sample history. */
export interface HistoryEvent {
  externalId: string | null;
  ts: number;
  category: 'access' | 'alert' | 'camera' | 'climate' | 'device' | 'command' | 'routine' | 'system';
  field?: string;
  value?: string;
  title: string;
}

export interface IntegrationContext {
  env: Env;
  /** Decrypted credentials (tokens). */
  creds: any;
  /** Non-secret per-integration state. */
  state: any;
  saveCreds(creds: any): Promise<void>;
  saveState(state: any): Promise<void>;
  /** Counts one call against this integration's monthly API usage. */
  countCall(n?: number): Promise<void>;
}

export interface StreamAnswer {
  answerSdp: string;
  mediaSessionId: string;
  expiresAt: number;
}

export interface Integration {
  id: string;
  name: string;
  summary: string;
  /** 'oauth' connects with the vendor's sign-in; 'link' only links out; 'builtin' needs nothing. */
  connection: 'oauth' | 'link' | 'builtin';
  /** Facts about cost or limits the app shows next to the integration. */
  notes: string[];
  /** Only integrations whose server settings are present are offered. */
  isAvailable(env: Env): boolean;
  /** Minimum time between background reads while someone has the app open. */
  pollIntervalMs: number;
  authorizeUrl?(env: Env, redirectUri: string, state: string): string;
  exchangeCode?(env: Env, code: string, redirectUri: string): Promise<any>;
  /** Called once after connecting, e.g. to pick the location. */
  onConnected?(ctx: IntegrationContext): Promise<void>;
  listDevices(ctx: IntegrationContext): Promise<NormalizedDevice[]>;
  /** Reads one device, used to confirm a command quickly. Falls back to listDevices when absent. */
  readDevice?(ctx: IntegrationContext, externalId: string): Promise<NormalizedDevice | null>;
  execute(ctx: IntegrationContext, device: NormalizedDevice, command: CommandName, value?: unknown): Promise<void>;
  startStream?(ctx: IntegrationContext, externalId: string, offerSdp: string): Promise<StreamAnswer>;
  extendStream?(ctx: IntegrationContext, externalId: string, mediaSessionId: string): Promise<{ expiresAt: number }>;
  stopStream?(ctx: IntegrationContext, externalId: string, mediaSessionId: string): Promise<void>;
  /** A link for 'link' integrations. */
  linkUrl?: string;
  /** Sample history written once when the integration is first connected (demo only). */
  sampleHistory?(now: number): HistoryEvent[];
}

export class IntegrationError extends Error {
  constructor(message: string, public reconnect = false, public status = 502) {
    super(message);
  }
}

/** What a command is expected to change, so Home OS can confirm it actually happened. */
export function expectationFor(command: CommandName, value: unknown): { field: keyof DeviceState; value: unknown } | null {
  switch (command) {
    case 'on': return { field: 'power', value: 'on' };
    case 'off': return { field: 'power', value: 'off' };
    case 'setLevel': return { field: 'level', value: Number(value) };
    case 'lock': return { field: 'lock', value: 'locked' };
    case 'unlock': return { field: 'lock', value: 'unlocked' };
    case 'open': return { field: 'door', value: 'open' };
    case 'close': return { field: 'door', value: 'closed' };
    case 'setMode': return { field: 'mode', value: String(value) };
    case 'setHeat': return { field: 'heatSetpoint', value: Number(value) };
    case 'setCool': return { field: 'coolSetpoint', value: Number(value) };
    case 'setRange': return { field: 'heatSetpoint', value: Number((value as any)?.heat) };
    default: return null;
  }
}

export function matchesExpectation(state: DeviceState, exp: { field: keyof DeviceState; value: unknown }): boolean {
  const actual = state[exp.field];
  if (typeof exp.value === 'number' && typeof actual === 'number') return Math.abs(actual - exp.value) < 0.3 || (exp.field === 'level' && Math.abs(actual - exp.value) <= 2);
  return actual === exp.value;
}
