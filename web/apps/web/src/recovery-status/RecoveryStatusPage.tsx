import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';

import { cancelRecovery, confirmOwner, getRecoveryStatus } from './api.ts';
import {
  applyTiming,
  cancelOutcome,
  confirmOutcome,
  normalizeCode,
  statusOutcome,
  type CancelFailureKey,
  type Notice,
} from './machine.ts';
import { RS, rateLimitedText, waitText } from './strings.ts';

/**
 * The Owner's view of a server-started recovery (approved mockup:
 * owner-recovery-status-mockup.html; DEC-583, DEC-710, DEC-713, DEC-714). It
 * shows only what the status route returns, and the only action is Cancel,
 * which needs the password and an authenticator code given again. Starting,
 * skipping and applying a recovery are typed on the server and never here.
 */

type State =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'open'; notice: Notice }
  | { kind: 'cancelled' }
  | { kind: 'ended' }
  | { kind: 'notOwner' }
  | { kind: 'failed'; key: 'loadFailed' | 'network' };

const STYLES = `
  .pill { display: inline-block; border-radius: 999px; padding: 0.1rem 0.6rem; font-size: 0.8125rem; font-weight: 700; }
  .pill.wait { background: #fff3d8; color: #714a08; }
  .pill.off { background: #fce8e6; color: #97190f; }
  .pill.on { background: #e5f3ec; color: #1b5c3b; }
  .rs-facts { display: grid; grid-template-columns: minmax(0, 14rem) minmax(0, 1fr); gap: 0.4rem 1rem; margin: 0.75rem 0; }
  .rs-facts dt { font-weight: 700; color: var(--structural-navy); }
  .rs-facts dd { margin: 0; }
  @media (max-width: 40rem) { .rs-facts { grid-template-columns: minmax(0, 1fr); gap: 0.1rem; } .rs-facts dd { margin-bottom: 0.5rem; } }
  .rs-steps { margin: 0.5rem 0 1rem; padding-left: 1.25rem; display: grid; gap: 0.3rem; }
  .rs-dialog { border: 2px solid var(--structural-navy); border-radius: 0.75rem; padding: 1.25rem; max-width: 28rem; width: calc(100% - 2rem); }
  .rs-dialog::backdrop { background: rgba(23, 33, 43, 0.55); }
  .rs-buttons { display: flex; gap: 0.5rem; flex-wrap: wrap; }
  .rs-danger { background: #fff; color: #a3201a; border: 2px solid #a3201a; }
  .rs-help { font-size: 0.875rem; color: #55616c; }
`;

export function RecoveryStatusPage() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [dialog, setDialog] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const heading = useRef<HTMLHeadingElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  const sequence = useRef(0);
  const busyDialog = useRef(false);
  const stateKind = useRef<State['kind']>('loading');
  stateKind.current = state.kind;

  /**
   * `quiet` is a refresh the Owner did not ask for (the tab regained focus): it
   * never replaces a cancelled result, never runs while the cancel dialog is
   * busy, and a failed one leaves what is on screen alone. A slower, older
   * answer never overwrites a newer one.
   */
  const load = useCallback(async (quiet = false) => {
    if (quiet && (busyDialog.current || stateKind.current === 'cancelled')) return { kind: 'skipped' as const };
    const mine = (sequence.current += 1);
    const outcome = statusOutcome(await getRecoveryStatus());
    if (mine !== sequence.current) return outcome;
    if (outcome.kind === 'failed' && quiet && (stateKind.current === 'open' || stateKind.current === 'none')) return outcome;
    if (outcome.kind === 'open') setState({ kind: 'open', notice: outcome.notice });
    else if (outcome.kind === 'none') setState({ kind: 'none' });
    else if (outcome.kind === 'ended') setState({ kind: 'ended' });
    else if (outcome.kind === 'notOwner') setState({ kind: 'notOwner' });
    else setState({ kind: 'failed', key: outcome.key });
    setNow(Date.now());
    return outcome;
  }, []);

  useEffect(() => {
    void load();
    const refresh = () => void load(true);
    window.addEventListener('focus', refresh);
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      window.removeEventListener('focus', refresh);
      window.clearInterval(tick);
    };
  }, [load]);

  // Focus goes back to the button once the modal dialog is gone: while it is open the page is inert.
  useEffect(() => {
    if (!dialog && returnFocus.current) {
      returnFocus.current = false;
      cancelButton.current?.focus();
    }
  }, [dialog]);

  useEffect(() => {
    if (state.kind === 'cancelled' || state.kind === 'ended') heading.current?.focus();
  }, [state.kind]);

  return (
    <>
      <style>{STYLES}</style>
      <main className="shell">
        <span className="banner" data-testid="environment-banner">
          Development preview
        </span>
        <p className="eyebrow rs-help">{RS.eyebrow}</p>
        <h1 ref={heading} tabIndex={-1}>
          {RS.title}
        </h1>

        {state.kind === 'loading' && (
          <p role="status" className="lede">
            {RS.loading}
          </p>
        )}

        {state.kind === 'failed' && (
          <div className="card">
            <p className="alert" role="alert">
              {state.key === 'network' ? RS.network : RS.loadFailed}
            </p>
            <p>
              <button type="button" onClick={() => void load()}>
                {RS.retry}
              </button>
            </p>
          </div>
        )}

        {state.kind === 'ended' && (
          <div role="status">
            <p className="lede">{RS.endedBody}</p>
            <p>
              <a className="link" href="/sign-in">
                {RS.signIn}
              </a>
            </p>
          </div>
        )}

        {state.kind === 'notOwner' && (
          <p className="alert" role="alert">
            {RS.notOwner}
          </p>
        )}

        {state.kind === 'none' && (
          <section className="card">
            <p>
              <span className="pill on">{RS.noneBadge}</span>
            </p>
            <p>{RS.noneBody}</p>
            <p className="rs-help">{RS.noneHelp}</p>
          </section>
        )}

        {state.kind === 'cancelled' && (
          <section className="card" role="status">
            <h2>{RS.cancelledTitle}</h2>
            <p>
              <span className="pill off">{RS.cancelledTitle}</span>
            </p>
            <p>{RS.cancelledBody}</p>
            <p className="rs-help">{RS.cancelledHelp}</p>
          </section>
        )}

        {state.kind === 'open' && (
          <OpenRecovery
            notice={state.notice}
            now={now}
            cancelButton={cancelButton}
            onCancel={() => setDialog(true)}
          />
        )}

        {dialog && (
          <CancelDialog
            busyFlag={busyDialog}
            onClose={() => {
              returnFocus.current = true;
              setDialog(false);
            }}
            onCancelled={() => {
              setDialog(false);
              setState({ kind: 'cancelled' });
            }}
            onEnded={() => {
              setDialog(false);
              setState({ kind: 'ended' });
            }}
            refresh={() => load()}
          />
        )}
      </main>
    </>
  );
}

function OpenRecovery({
  notice,
  now,
  cancelButton,
  onCancel,
}: {
  notice: Notice;
  now: number;
  cancelButton: React.RefObject<HTMLButtonElement | null>;
  onCancel: () => void;
}) {
  const timing = applyTiming(notice, now);
  const applying = notice.state === 'applying';
  const alert = applying ? RS.alertApplying : notice.waitSkipped ? RS.alertSkipped : RS.alertWaiting;
  const badge = applying ? (
    <span className="pill wait">{RS.badgeApplying}</span>
  ) : timing.kind === 'now' ? (
    <span className="pill off">{RS.badgeNow}</span>
  ) : (
    <span className="pill wait">{RS.badgeWaiting}</span>
  );

  return (
    <section className="card" data-testid="recovery-open">
      <p className="alert" role="alert">
        {alert}
      </p>
      <p>{badge}</p>
      <dl className="rs-facts">
        <dt>{RS.startedLabel}</dt>
        <dd>
          <time dateTime={notice.startedAt}>{formatTime(notice.startedAt)}</time> {RS.serverTime}
        </dd>
        <dt>{RS.earliestLabel}</dt>
        <dd>
          {timing.kind === 'now' ? (
            RS.now
          ) : (
            <>
              <time dateTime={notice.notBefore}>{formatTime(notice.notBefore)}</time> {RS.serverTime},{' '}
              {waitText(timing.hours, timing.minutes)}
            </>
          )}
        </dd>
        <dt>{RS.skippedLabel}</dt>
        <dd>{notice.waitSkipped ? RS.yes : RS.no}</dd>
      </dl>

      <h2>{RS.doNothingTitle}</h2>
      <ol className="rs-steps">
        {RS.doNothingSteps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>

      {applying ? (
        <p className="rs-help">{RS.applyingHelp}</p>
      ) : (
        <>
          <div className="rs-buttons form">
            <button type="button" className="rs-danger" ref={cancelButton} onClick={onCancel}>
              {RS.cancelButton}
            </button>
          </div>
          <p className="rs-help">{notice.waitSkipped ? RS.skippedHelp : RS.cancelHelp}</p>
        </>
      )}
    </section>
  );
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';
}

function CancelDialog({
  onClose,
  onCancelled,
  onEnded,
  refresh,
  busyFlag,
}: {
  busyFlag: React.MutableRefObject<boolean>;
  onClose: () => void;
  onCancelled: () => void;
  onEnded: () => void;
  refresh: () => Promise<{ kind: string; notice?: Notice }>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ key: CancelFailureKey; retryAfterSeconds: number | null } | null>(null);
  const titleId = useId();
  const errorId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (element !== null && !element.open) element.showModal();
    passwordField.current?.focus();
  }, []);

  const ready = password.length > 0 && normalizeCode(code) !== null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const clean = normalizeCode(code);
    if (submitting.current || password.length === 0 || clean === null) return;
    submitting.current = true;
    busyFlag.current = true;
    setBusy(true);
    setError(null);
    const confirmed = confirmOutcome(await confirmOwner(password, clean));
    // The password and code are never kept past the request.
    setPassword('');
    setCode('');
    if (confirmed !== null) {
      finish(confirmed);
      return;
    }
    const result = cancelOutcome(await cancelRecovery());
    if (result.kind === 'cancelled') {
      submitting.current = false;
      busyFlag.current = false;
      onCancelled();
      return;
    }
    if (result.kind === 'failed' && result.key === 'nothingToCancel') {
      // The page refreshes; a recovery that is now being applied is said so.
      const latest = await refresh();
      finish({
        kind: 'failed',
        key: latest.kind === 'open' && latest.notice?.state === 'applying' ? 'applying' : 'nothingToCancel',
        retryAfterSeconds: null,
      });
      return;
    }
    finish(result);
  }

  function finish(outcome: { kind: 'ended' } | { kind: 'failed'; key: CancelFailureKey; retryAfterSeconds: number | null } | { kind: 'cancelled' }) {
    submitting.current = false;
    busyFlag.current = false;
    setBusy(false);
    if (outcome.kind === 'ended') onEnded();
    else if (outcome.kind === 'failed') setError({ key: outcome.key, retryAfterSeconds: outcome.retryAfterSeconds });
  }

  const message =
    error === null ? null : error.key === 'rateLimited' ? rateLimitedText(error.retryAfterSeconds) : RS.failures[error.key];

  return (
    <dialog ref={dialog} className="rs-dialog" aria-labelledby={titleId} onCancel={(event) => { if (busy) event.preventDefault(); else onClose(); }}>
      <form className="form" onSubmit={submit} noValidate>
        <h2 id={titleId}>{RS.dialogTitle}</h2>
        <p className="rs-help">{RS.dialogBody}</p>
        <label>
          {RS.passwordLabel}
          <input
            ref={passwordField}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={busy}
            aria-describedby={message === null ? undefined : errorId}
          />
        </label>
        <label>
          {RS.codeLabel}
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            disabled={busy}
            aria-describedby={message === null ? undefined : errorId}
          />
        </label>
        {message !== null && (
          <p className="alert" role="alert" id={errorId}>
            {message}
          </p>
        )}
        <div className="rs-buttons">
          <button type="submit" disabled={!ready || busy} aria-busy={busy}>
            {busy ? RS.confirming : RS.confirmButton}
          </button>
          <button type="button" className="secondary" onClick={onClose} disabled={busy}>
            {RS.keepButton}
          </button>
        </div>
        <p className="rs-help">{RS.dialogFoot}</p>
      </form>
    </dialog>
  );
}
