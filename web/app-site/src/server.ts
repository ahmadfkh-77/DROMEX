/**
 * The website's only line to the server. The cookie of the sign-in is httpOnly:
 * it travels by itself and is never readable here. Nothing is kept in the
 * browser, and nothing that is asked or answered is written in its console.
 */

export interface Reply {
  status: number;
  data: Record<string, unknown>;
  retryAfter: string | null;
}

const LONGEST_MS = 60_000;

/** `status: 0`: no answer arrived. */
export async function request(method: 'GET' | 'POST', path: string, body?: unknown, lastWords = false): Promise<Reply> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), LONGEST_MS);
  try {
    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: stop.signal,
      // The page is closing: the browser still sends this, if it is small.
      keepalive: lastWords,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    // Something between the browser and the server answered, not the server.
    if (data === null) return { status: response.ok ? 0 : response.status, data: {}, retryAfter: null };
    return { status: response.status, data, retryAfter: response.headers.get('retry-after') };
  } catch {
    return { status: 0, data: {}, retryAfter: null };
  } finally {
    clearTimeout(timer);
  }
}

/** Shows the sign-in page over the app, and goes on when the person is back. Set by the start page. */
let signInAgain: () => Promise<void> = () => Promise.reject(new Error('Sign in first.'));
export const onSignedOut = (action: () => Promise<void>) => {
  signInAgain = action;
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** How long it waits before it asks once more, when no answer came or the server is starting. */
const AGAIN_AFTER_MS = [1_000, 3_000, 8_000];
const NOT_THERE = new Set([0, 502, 503, 504]);
const NO_CONNECTION = 'There is no connection to the DROMEX server. Check the internet and try again.';

/** The things that are being asked now. While one is on its way, the page asks before it closes. */
let onTheWay = 0;
export const isAsking = () => onTheWay > 0;

/** Asks until there is an answer. The same question may arrive twice, so it must have a name of its own or be harmless. */
export async function answerOf(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Record<string, unknown>> {
  onTheWay += 1;
  try {
    for (let tried = 0; ; tried += 1) {
      const reply = await request(method, path, body);
      if (reply.status === 200) return reply.data;
      if (reply.status === 422 && typeof reply.data['message'] === 'string') throw new Error(reply.data['message']);
      if (reply.status === 401) {
        await signInAgain();
        tried = -1;
        continue;
      }
      if (reply.status === 403) throw new Error('You are not allowed to do this.');
      if (reply.status === 413) throw new Error('This is too large to save.');
      if (!NOT_THERE.has(reply.status)) throw new Error('The server could not finish this. Look whether it was saved before you try again.');
      const wait = AGAIN_AFTER_MS[tried];
      if (wait === undefined) throw new Error(NO_CONNECTION);
      await pause(wait);
    }
  } finally {
    onTheWay -= 1;
  }
}
