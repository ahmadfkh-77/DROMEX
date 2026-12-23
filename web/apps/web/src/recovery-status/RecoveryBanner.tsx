import { useEffect, useState } from 'react';

import { getRecoveryStatus } from './api.ts';
import { statusOutcome } from './machine.ts';
import { RS } from './strings.ts';

/**
 * The warning bar shown on every Owner page while a server-started recovery
 * is open (DEC-713). It says nothing when there is none, and nothing when the
 * status cannot be read: the Recovery status page itself reports a failed
 * load, and a bar that cried wolf on every network blip would be ignored.
 * It re-checks when the tab regains focus.
 */
const BAR_STYLES = `
  .recovery-bar { background: #fce8e6; color: #97190f; border-bottom: 2px solid #97190f; padding: 0.6rem 1.25rem; font-size: 0.9375rem; }
  .recovery-bar-link { color: #97190f; font-weight: 700; }
`;

export function RecoveryBanner() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let current = true;
    function check() {
      void getRecoveryStatus().then((result) => {
        if (!current) return;
        const outcome = statusOutcome(result);
        // A refusal or a failed check hides the bar: it never stays up on stale news.
        if (outcome.kind === 'open') setOpen(true);
        else setOpen(false);
      });
    }
    check();
    window.addEventListener('focus', check);
    return () => {
      current = false;
      window.removeEventListener('focus', check);
    };
  }, []);

  if (!open) return null;
  return (
    <>
      <style>{BAR_STYLES}</style>
      <div className="recovery-bar" role="status" data-testid="recovery-banner">
        <strong>{RS.bannerText}</strong>{' '}
        <a className="recovery-bar-link" href="/owner/recovery">
          {RS.bannerLink}
        </a>
      </div>
    </>
  );
}
