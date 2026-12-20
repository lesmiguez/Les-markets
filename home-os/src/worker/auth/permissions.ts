import type { Role } from '../env';
import { HttpError } from '../http';

/**
 * What each household role may do.
 * - control.basic: lights, plugs, climate
 * - control.access: locks and garage doors
 */
export type Permission =
  | 'view'
  | 'control.basic'
  | 'control.access'
  | 'view.cameras'
  | 'view.activity'
  | 'routines.manage'
  | 'household.manage';

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: ['view', 'control.basic', 'control.access', 'view.cameras', 'view.activity', 'routines.manage', 'household.manage'],
  member: ['view', 'control.basic', 'control.access', 'view.cameras', 'view.activity', 'routines.manage'],
  guest: ['view', 'control.basic'],
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function require(role: Role, permission: Permission): void {
  if (!can(role, permission)) throw new HttpError(403, 'Your role in this household does not allow that.', 'forbidden');
}

export function permissionsFor(role: Role): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

/** Commands that act on doors need access control, and a passkey check when the household requires it. */
export const ACCESS_COMMANDS = new Set(['lock', 'unlock', 'open', 'close']);
export const SENSITIVE_COMMANDS = new Set(['unlock', 'open']);
