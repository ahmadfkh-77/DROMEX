import type { ApiResult } from './machine.ts';

/**
 * Same-origin JSON requests for the Recovery status screen. The session
 * cookie is httpOnly and travels automatically. Nothing is written to browser
 * storage, and request bodies (the password and code) are never logged.
 * `status: 0` means the request never completed.
 */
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

export const getRecoveryStatus = () => request('GET', '/api/owner/recovery/lost');

export const confirmOwner = (password: string, code: string) => request('POST', '/api/owner/confirmation', { password, code });

export const cancelRecovery = () => request('POST', '/api/owner/recovery/lost/cancel', {});
