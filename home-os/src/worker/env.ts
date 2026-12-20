export interface Env {
  DB: D1Database;
  HUB: DurableObjectNamespace;
  ASSETS: Fetcher;
  DEMO_MODE?: string;
  SETUP_CODE?: string;
  ENCRYPTION_KEY?: string;
  SMARTTHINGS_CLIENT_ID?: string;
  SMARTTHINGS_CLIENT_SECRET?: string;
  NEST_PROJECT_ID?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  NEST_PUBSUB_TOKEN?: string;
}

export type Role = 'owner' | 'member' | 'guest';

export interface User {
  id: string;
  name: string;
  role: Role;
  webauthn_user_id: string;
  created_at: number;
}

export interface Household {
  name: string;
  temp_unit: 'F' | 'C';
  timezone: string;
  require_passkey_for_access: number;
}
