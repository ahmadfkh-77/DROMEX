import { expect, type Page, type Route } from '@playwright/test';

/**
 * Shared by the tests of the Owner's screens: a synthetic API at the browser's
 * network layer. No server, account, session, or credential exists, and every
 * name and value is invented.
 */

export const OWNER = { user: { id: 'owner_synthetic', name: 'Synthetic Owner', email: 'owner@example.test' }, isOwner: true };

export interface Call {
  method: string;
  path: string;
  body: unknown;
}
type Response = { status?: number; body: unknown; headers?: Record<string, string> };
export type Responders = Record<string, Response | ((call: Call) => Response)>;

export async function stubApi(page: Page, extra: Responders): Promise<Call[]> {
  const responders: Responders = {
    'GET /api/session': { body: OWNER },
    'GET /api/owner/recovery/lost': { body: { recovery: null } },
    'POST /api/owner/confirmation': { body: { confirmed: true } },
    ...extra,
  };
  const calls: Call[] = [];
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request();
    const call = { method: request.method(), path: new URL(request.url()).pathname, body: request.method() === 'POST' ? request.postDataJSON() : undefined };
    calls.push(call);
    const entry = responders[`${call.method} ${call.path}`];
    const response = typeof entry === 'function' ? entry(call) : entry;
    if (response === undefined) return route.fulfill({ status: 404, json: { error: 'not_found' } });
    return route.fulfill({ status: response.status ?? 200, json: response.body, headers: response.headers });
  });
  return calls;
}

export const posts = (calls: Call[]) => calls.filter((call) => call.method === 'POST');
export const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

export async function confirm(page: Page, button: string, reason?: string): Promise<void> {
  if (reason !== undefined) await page.getByLabel('Reason').fill(reason);
  await page.getByLabel('Your password').fill('a-synthetic-owner-password');
  await page.getByLabel('Code from your authenticator').fill('123 456');
  await page.getByRole('button', { name: button, exact: true }).click();
}

export async function nothingKept(page: Page, ...secrets: string[]): Promise<void> {
  const kept = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state, location.href]));
  for (const secret of secrets) expect(kept).not.toContain(secret);
}

/** A device as the server lists it (device-registry.ts). */
export function device(overrides: Record<string, unknown> = {}) {
  return {
    id: '7',
    platform: 'android',
    name: 'Samsung A34',
    createdAt: '2026-12-23T08:15:00.000Z',
    lastUsedAt: '2026-12-24T15:40:00.000Z',
    expiresAt: '2027-06-22T15:40:00.000Z',
    status: 'active',
    revokedReason: null,
    ended: null,
    person: { id: 'p_ahmad', name: 'Synthetic Ahmad', isOwner: false },
    ...overrides,
  };
}

export const ended = (reason: string, at: string | null = '2026-12-24T12:00:00.000Z', overrides: Record<string, unknown> = {}) =>
  device({ status: 'revoked', ended: { reason, at }, ...overrides });
