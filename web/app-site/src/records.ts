import { APP_CALLS, NOT_ON_THE_WEBSITE, type RecordClass } from '../../apps/api/src/app-site/calls';
import { answerOf } from './server';
import { holdAfterClick } from './waiting';

/**
 * The record classes of the app, as the website has them. A screen calls them
 * as on the phone. The server does the work, with the app's own classes and its
 * own database, and gives the same answer.
 */

const LEFT_OUT = { dromexLeftOut: true };
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

async function ask(recordClass: string, method: string, args: unknown[]): Promise<unknown> {
  const data = await answerOf('POST', '/api/app/call', {
    id: crypto.randomUUID(),
    recordClass,
    method,
    // JSON has no word for something that was left out.
    args: args.map((arg) => (arg === undefined ? LEFT_OUT : arg)),
    timeZone: timeZone(),
  });
  return data['result'];
}

const NO_CLOUD = { configured: false, signedIn: false, email: null, emailVerified: false, deviceId: '', pendingCount: 0, lastSyncAt: null, lastError: null, phase: 'not_configured' };

type Records = new (...ignored: unknown[]) => Record<string, (...args: unknown[]) => Promise<unknown>>;

export function recordsOf(name: string): Records {
  const methods: readonly string[] = Object.hasOwn(APP_CALLS, name) ? APP_CALLS[name as RecordClass] : [];
  const Records = class {} as unknown as Records;
  for (const method of methods) Records.prototype[method] = (...args: unknown[]) => holdAfterClick(`${name}.${method}`, ask(name, method, args));
  // The old cloud of the phone is switched off, and is asked for its state when the app starts.
  if (name === 'CloudRepository') Records.prototype['getSnapshot'] = () => Promise.resolve(NO_CLOUD);
  for (const [call, reason] of Object.entries(NOT_ON_THE_WEBSITE)) {
    const [other, method] = call.split('.');
    if (other === name && method !== undefined) Records.prototype[method] = () => Promise.reject(new Error(reason));
  }
  return Records;
}
