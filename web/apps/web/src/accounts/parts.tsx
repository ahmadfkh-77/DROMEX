import { useEffect, useRef, type ReactNode } from 'react';

import type { PersonState } from './api.ts';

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

const STATE: Record<PersonState, string> = { active: 'Active', waiting: 'Waiting for first sign-in', deactivated: 'Deactivated' };

export function StateBadge({ state }: { state: PersonState }) {
  return (
    <span className={`badge badge-${state}`} data-testid="state-badge">
      {STATE[state]}
    </span>
  );
}

export const NOT_IN_USE = (
  <p className="notice notice-info">Not in use yet. People cannot sign in until the phone and Windows apps have a sign-in. You can prepare accounts here.</p>
);

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const DATE_TIME = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function When({ iso, time = false }: { iso: string; time?: boolean }) {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? <time dateTime={iso}>{(time ? DATE_TIME : DATE).format(date)}</time> : <>Not recorded</>;
}
