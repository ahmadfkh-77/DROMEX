import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { confirmOwner } from '../recovery-status/api.ts';
import { confirmOutcome, normalizeCode, type ApiResult } from '../recovery-status/machine.ts';
import { Head } from './parts.tsx';
import { NO_ANSWER, SESSION_ENDED, checkReason, refusalMessage, refusedForSeconds } from './logic.ts';

/**
 * The "Confirm it is you" screen: what will happen, a reason where one is
 * kept, then the password and an authenticator code (DEC-580, DEC-710). One
 * confirmation allows one change, so both fields are emptied after every try.
 */

export interface Change {
  title: string;
  what: ReactNode;
  button: string;
  danger?: boolean;
  /** The question above the reason field, where a reason is required. */
  reason?: string;
  send: (reason: string) => Promise<ApiResult>;
  /** `false` when the answer was not what a success looks like. */
  done: (data: Record<string, unknown>) => boolean;
  /** `true` when the screen underneath shows this refusal itself. */
  handled?: (result: ApiResult) => boolean;
}

export function Confirm({ change, back }: { change: Change; back: () => void }) {
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [reasonWrong, setReasonWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lockedFor, setLockedFor] = useState(0);
  const sending = useRef(false);
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (lockedFor === 0) return;
    const timer = setTimeout(() => setLockedFor(0), lockedFor * 1000);
    return () => clearTimeout(timer);
  }, [lockedFor]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current || lockedFor > 0) return;
    const checked = change.reason === undefined ? '' : checkReason(reason);
    setReasonWrong(checked === null);
    if (checked === null) {
      reasonField.current?.focus();
      return;
    }
    const clean = normalizeCode(code);
    if (password.length === 0 || clean === null) {
      setError('Type your password and the 6 numbers from your authenticator.');
      passwordField.current?.focus();
      return;
    }

    sending.current = true;
    setBusy(true);
    setError(null);
    const answer = await confirmOwner(password, clean);
    setPassword('');
    setCode('');
    const refused = confirmOutcome(answer);
    let message: string | null = null;
    if (refused === null) {
      const result = await change.send(checked);
      const ok = (result.status === 200 || result.status === 201) && change.done(result.data);
      if (!ok && !change.handled?.(result)) {
        message = refusalMessage(result);
        setLockedFor(refusedForSeconds(result));
      }
    } else if (refused.kind === 'ended') {
      message = SESSION_ENDED;
    } else if (refused.kind === 'failed' && refused.key === 'rateLimited') {
      const seconds = refused.retryAfterSeconds ?? 900;
      setLockedFor(seconds);
      const minutes = Math.ceil(seconds / 60);
      message = `Too many wrong tries. Wait ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, then try again. Nothing was changed.`;
    } else if (refused.kind === 'failed' && refused.key === 'network') {
      message = NO_ANSWER;
    } else {
      message = 'The password or the code is wrong. Nothing was changed.';
    }
    sending.current = false;
    setBusy(false);
    setError(message);
  }

  if (busy) {
    return (
      <>
        <Head eyebrow="Please wait" title={change.title} />
        <p role="status">Saving…</p>
      </>
    );
  }

  return (
    <>
      <button type="button" className="text-button" onClick={back}>
        Back
      </button>
      <Head eyebrow="Confirm it is you" title={change.title} />
      <form className="stack" onSubmit={submit} noValidate>
        <div className="panel">
          <h2>What will happen</h2>
          {change.what}
        </div>
        {error !== null && (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        )}
        <div className="panel stack">
          {change.reason !== undefined && (
            <div className="field">
              <label htmlFor="reason">Reason</label>
              <p className="field-hint" id="reason-hint">
                {change.reason} Kept in the history.
              </p>
              <textarea
                id="reason"
                ref={reasonField}
                rows={2}
                dir="auto"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                aria-invalid={reasonWrong}
                aria-describedby={reasonWrong ? 'reason-hint reason-error' : 'reason-hint'}
              />
              {reasonWrong && (
                <p className="field-error" id="reason-error">
                  Type a short reason, on one line.
                </p>
              )}
            </div>
          )}
          <div className="field">
            <label htmlFor="confirm-password">Your password</label>
            <input id="confirm-password" ref={passwordField} type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="confirm-code">Code from your authenticator</label>
            <p className="field-hint" id="code-hint">
              Use a new code for each change.
            </p>
            <input id="confirm-code" inputMode="numeric" autoComplete="one-time-code" aria-describedby="code-hint" value={code} onChange={(event) => setCode(event.target.value)} />
          </div>
        </div>
        <div className="bar">
          <button type="submit" className={`button ${change.danger ? 'button-danger' : 'button-primary'}`} disabled={lockedFor > 0}>
            {change.button}
          </button>
          <button type="button" className="button button-quiet" onClick={back}>
            Cancel
          </button>
        </div>
      </form>
    </>
  );
}
