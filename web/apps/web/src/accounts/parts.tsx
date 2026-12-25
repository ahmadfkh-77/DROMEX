import { useEffect, useRef, type ReactNode } from 'react';

import type { Device, PersonSummary } from './api.ts';
import { endedText, statusOf, type DeviceSignIns, type PersonStatus } from './logic.ts';

/** A screen's heading. It takes focus when the screen appears, so a screen reader starts there. */
export function Head({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [eyebrow, title]);
  return (
    <header className="page-head">
      <p className="eyebrow">{eyebrow}</p>
      <h1 ref={heading} tabIndex={-1} dir="auto">
        {title}
      </h1>
      {children}
    </header>
  );
}

const STATUS: Record<PersonStatus, string> = {
  active: 'Active',
  waiting: 'Waiting for first sign-in',
  again: 'Must sign in again',
  expired: 'Password expired',
  deactivated: 'Deactivated',
};

export function StateBadge({ person }: { person: Pick<PersonSummary, 'state' | 'firstSignInAt' | 'passwordExpired'> | 'owner' }) {
  const status = person === 'owner' ? 'active' : statusOf(person);
  return (
    <span className={`badge badge-${status}`} data-testid="state-badge">
      {STATUS[status]}
    </span>
  );
}

export const STAFF_SIGN_IN_OFF = (
  <p className="notice notice-info">
    Staff sign-in is switched off until sending records and permissions work in the apps. Only you can sign in on the apps.
  </p>
);

export function LoadFailed({ what = 'This', retry }: { what?: string; retry: () => void }) {
  return (
    <div className="notice notice-error" role="alert">
      <p>{what} could not be loaded. Check your internet. Nothing was changed.</p>
      <button type="button" className="button button-primary" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

const PLATFORM: Record<Device['platform'], string> = { android: 'Android', windows: 'Windows' };

const wasCopied = (device: Device) => device.ended?.reason === 'copied';

/** One device in a list, with its earlier sign-ins folded. `named`: also whose it is. */
export function DeviceRow({ device, earlier, named = false, remove }: DeviceSignIns & { named?: boolean; remove?: (device: Device) => void }) {
  const on = device.status === 'active';
  const copied = wasCopied(device);
  // Said on the closed line, so a warning is never hidden.
  const stopped = earlier.filter(wasCopied).length;
  return (
    <li className="person">
      <span className="person-main">
        <b dir="auto">{device.name}</b>
        <span className="help">
          {named && (
            <>
              <bdi>{device.person.isOwner ? 'You (Owner)' : device.person.name}</bdi> ·{' '}
            </>
          )}
          {PLATFORM[device.platform] ?? 'Other'} · added <When iso={device.createdAt} />
        </span>
        <span className="help">
          {on ? (
            <>
              Last connected: <When iso={device.lastUsedAt} time />
            </>
          ) : (
            endedText(device)
          )}
        </span>
      </span>
      {on ? (
        <span className="bar">
          <span className="badge badge-active">Signed in</span>
          {remove !== undefined && (
            <button type="button" className="button button-danger-outline button-small" aria-label={`Remove ${device.name}`} onClick={() => remove(device)}>
              Remove
            </button>
          )}
        </span>
      ) : (
        <span className={`badge ${copied ? 'badge-deactivated' : 'badge-ended'}`}>{copied ? 'Stopped for safety' : device.ended?.reason === 'removed' ? 'Removed' : 'Signed out'}</span>
      )}
      {earlier.length > 0 && (
        <details className="earlier">
          <summary>
            Earlier sign-ins ({earlier.length}){stopped > 0 && ` · ${stopped} stopped for safety`}
          </summary>
          <ul className="plain">
            {earlier.map((before) => (
              <li key={before.id}>
                Added <When iso={before.createdAt} /> · {endedText(before)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const DATE_TIME = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function When({ iso, time = false }: { iso: string; time?: boolean }) {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? <time dateTime={iso}>{(time ? DATE_TIME : DATE).format(date)}</time> : <>Not recorded</>;
}
