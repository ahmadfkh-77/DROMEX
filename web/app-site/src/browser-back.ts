import { useEffect, useRef } from 'react';

/**
 * The Back button of the browser goes back inside the app, and leaves the
 * website only from Home. For that, every screen but Home stands on one extra
 * step in the browser's own history.
 */
export function useBrowserBack(atHome: boolean, back: () => void): void {
  const latest = useRef({ atHome, back });
  latest.current = { atHome, back };
  useEffect(() => {
    const inside = (window.history.state as { dromex?: boolean } | null)?.dromex === true;
    if (!atHome && !inside) window.history.pushState({ dromex: true }, '');
  });
  useEffect(() => {
    const onBack = () => {
      if (!latest.current.atHome) latest.current.back();
    };
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, []);
}
