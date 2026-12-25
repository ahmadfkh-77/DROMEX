/**
 * Same-origin JSON requests and response shapes for the Owner's Accounts
 * screens (DEC-716, section 27). The session cookie travels automatically and
 * is never readable here; nothing is written to browser storage. `status: 0`
 * means the request never completed (offline, DNS, reset connection).
 *
 * A body can carry a password or a code, so nothing here logs one.
 */

import type { ApiResult } from '../recovery-status/machine.ts';
import type { Area } from './logic.ts';

export type { ApiResult };

async function request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<ApiResult> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) } : {}),
    });
  } catch {
    return { status: 0, data: {}, retryAfter: null };
  }
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown> | null;
  return {
    status: response.status,
    data: typeof data === 'object' && data !== null && !Array.isArray(data) ? data : {},
    retryAfter: response.headers.get('retry-after'),
  };
}

export const getJson = (path: string) => request('GET', path);
export const postJson = (path: string, body?: unknown) => request('POST', path, body);

export const PEOPLE_API = '/api/owner/people';
export const personApi = (userId: string) => `${PEOPLE_API}/${encodeURIComponent(userId)}`;

export const DEVICES_API = '/api/owner/devices';

export type PersonState = 'waiting' | 'active' | 'deactivated';

export interface PersonSummary {
  userId: string;
  name: string;
  signInName: string;
  state: PersonState;
  createdAt: string;
  firstSignInAt: string | null;
  firstSignInDevice: string | null;
  /** Until when a password the Owner made works, or `null` once it was used. */
  passwordUseBy: string | null;
  passwordExpired: boolean;
  tickCount: number;
  allProjects: boolean;
}

export interface HistoryEntry {
  kind:
    | 'created'
    | 'password_reset'
    | 'authenticator_reset'
    | 'first_sign_in'
    | 'authenticator_connected'
    | 'device_added'
    | 'own_password'
    | 'signed_out_everywhere'
    | 'deactivated'
    | 'reactivated'
    | 'permissions_changed';
  at: string;
  byName: string;
  reason: string | null;
  /** The name of the device it was done on, for what the person did themselves. */
  device: string | null;
}

export interface Person extends PersonSummary {
  version: number;
  permissions: string[];
  history: HistoryEntry[];
}

export interface Device {
  id: string;
  platform: 'android' | 'windows';
  name: string;
  createdAt: string;
  lastUsedAt: string;
  status: string;
  /** Why and when it stopped, or `null` while it is signed in. */
  ended: { reason: string; at: string | null } | null;
  person: { id: string; name: string; isOwner: boolean };
}

// Anything missing or malformed is treated as an unexpected response rather than trusted.

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const texts = (value: Record<string, unknown>, ...keys: string[]) => keys.every((key) => typeof value[key] === 'string');

export function isSummary(value: unknown): value is PersonSummary {
  return (
    record(value) &&
    texts(value, 'userId', 'name', 'signInName', 'state', 'createdAt') &&
    typeof value['tickCount'] === 'number' &&
    typeof value['passwordExpired'] === 'boolean' &&
    typeof value['allProjects'] === 'boolean'
  );
}

export function isPerson(value: unknown): value is Person {
  return (
    isSummary(value) &&
    typeof (value as unknown as Person).version === 'number' &&
    Array.isArray((value as unknown as Person).permissions) &&
    Array.isArray((value as unknown as Person).history)
  );
}

export function isDevice(value: unknown): value is Device {
  return (
    record(value) &&
    texts(value, 'id', 'platform', 'name', 'createdAt', 'lastUsedAt', 'status') &&
    (value['ended'] === null || (record(value['ended']) && texts(value['ended'], 'reason'))) &&
    record(value['person']) &&
    texts(value['person'], 'id', 'name') &&
    typeof value['person']['isOwner'] === 'boolean'
  );
}

export function isAreas(value: unknown): value is Area[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((area) => record(area) && texts(area, 'id', 'label') && Array.isArray(area['actions']) && area['actions'].every((action) => record(action) && texts(action, 'key', 'label')))
  );
}
