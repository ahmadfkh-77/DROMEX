import { useEffect, useState, type ReactNode } from 'react';

import { RecoveryBanner } from '../recovery-status/RecoveryBanner.tsx';
import { getJson } from './api.ts';
import { Confirm, type Change } from './Confirm.tsx';
import { Head } from './parts.tsx';
import { ACCOUNT_STYLES } from './styles.ts';

/**
 * What the Owner's pages share: who is asking, the menu between the pages, the
 * line that says what was done, and the "Confirm it is you" screen on top.
 *
 * Nothing here is an authorization boundary (DEC-428): the page asks the API,
 * which admits only the MFA-complete Owner and re-checks inside every change.
 */

export type OwnerSession = 'checking' | 'signed_out' | 'not_owner' | 'failed' | 'owner';

export function useOwnerSession(): OwnerSession {
  const [session, setSession] = useState<OwnerSession>('checking');
  useEffect(() => {
    let live = true;
    void getJson('/api/session').then((result) => {
      if (!live) return;
      if (result.status === 200) setSession(result.data.isOwner === true ? 'owner' : 'not_owner');
      else setSession(result.status === 401 ? 'signed_out' : 'failed');
    });
    return () => {
      live = false;
    };
  }, []);
  return session;
}

/** Only the pages that exist. Overview and the activity log join when they are built. */
const PAGES = [
  ['devices', 'Devices', '/owner/devices'],
  ['accounts', 'Accounts', '/owner/accounts'],
  ['recovery', 'Recovery status', '/owner/recovery'],
] as const;

export function OwnerFrame({
  current,
  about,
  session,
  flash,
  change,
  back,
  children,
}: {
  current: 'devices' | 'accounts';
  /** What the page is for, as in "Sign in as the Owner to manage accounts." */
  about: { eyebrow: string; purpose: string };
  session: OwnerSession;
  flash: string;
  change: Change | null;
  back: () => void;
  children: ReactNode;
}) {
  let content = children;
  if (session === 'checking') {
    content = <p role="status">Loading…</p>;
  } else if (session === 'signed_out') {
    content = <Gate eyebrow={about.eyebrow} title="Sign in required" text={`Sign in as the Owner to ${about.purpose}. Your session may have ended.`} />;
  } else if (session === 'not_owner') {
    content = <Gate eyebrow={about.eyebrow} title="Owner only" text={`Only the Owner can ${about.purpose}.`} />;
  } else if (session === 'failed') {
    content = (
      <Gate eyebrow={about.eyebrow} title={`${about.eyebrow} could not be loaded`} text="Nothing was changed. Try again; if it keeps failing, DROMEX may be unavailable." />
    );
  }

  return (
    <>
      <style>{ACCOUNT_STYLES}</style>
      {session === 'owner' && <RecoveryBanner />}
      <div className={session === 'owner' ? 'accounts owner-columns' : 'accounts'}>
        {session === 'owner' && (
          <nav className="owner-menu" aria-label="Owner">
            {PAGES.map(([id, label, href]) => (
              <a key={id} href={href} aria-current={id === current ? 'page' : undefined}>
                {label}
              </a>
            ))}
          </nav>
        )}
        <main>
          <span className="banner" data-testid="environment-banner">
            Development preview
          </span>
          <p className="live" role="status" aria-live="polite">
            {flash}
          </p>
          {change !== null && <Confirm key={change.title} change={change} back={back} />}
          {/* The screen underneath stays, hidden, so going back keeps what was there. */}
          <div hidden={change !== null}>{content}</div>
        </main>
      </div>
    </>
  );
}

function Gate({ eyebrow, title, text }: { eyebrow: string; title: string; text: string }) {
  return (
    <section className="gate">
      <Head eyebrow={eyebrow} title={title} />
      <p>{text}</p>
      <a className="text-link" href="/">
        DROMEX Web home
      </a>
    </section>
  );
}
