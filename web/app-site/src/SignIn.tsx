/**
 * Signing in on the website: email address and password, then the code of the
 * authenticator. The server decides everything. Passwords and codes are only in
 * the fields, and are cleared as soon as they are used.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { codeOutcome, normalizeCode, passwordOutcome, type FailureKey } from '../../apps/web/src/signin/machine';
import { SIGNIN_STRINGS as T } from '../../apps/web/src/signin/strings';
import icon from '../../../assets/dromex-icon.png';
import { request } from './server';

const STYLE = `
.sign{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;overflow:auto;background:#F5F2EC;color:#17212B;user-select:text;-webkit-user-select:text;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
.sign.over{background:rgba(8,45,97,.72)}
.sign main{width:min(420px,100%);box-sizing:border-box;background:#FFF;border:1px solid #DDD7CC;border-radius:19px;padding:28px;margin:auto}
.sign img{width:64px;height:64px;border-radius:14px;display:block;margin-bottom:16px}
.sign h1{margin:0 0 6px;font-size:26px;font-weight:900;color:#173F67}
.sign p{margin:0 0 16px;font-size:14px;line-height:21px;color:#65717D;overflow-wrap:anywhere}
.sign label{display:block;margin-bottom:14px;font-size:13px;font-weight:800;color:#17212B}
.sign input{display:block;width:100%;box-sizing:border-box;margin-top:6px;min-height:50px;padding:0 14px;border:1px solid #B9B2A5;border-radius:13px;font:inherit;font-size:16px;font-weight:400;background:#FFF;color:#17212B}
.sign input.code{font-size:22px;letter-spacing:6px;text-align:center}
.sign button{width:100%;min-height:52px;border:0;border-radius:13px;background:#C84B31;color:#FFF;font:inherit;font-size:16px;font-weight:900;cursor:pointer}
.sign button.plain{margin-top:10px;background:none;color:#173F67;font-size:14px;font-weight:800}
.sign button:disabled{opacity:.55;cursor:default}
.sign .problem{margin-bottom:16px;padding:12px 14px;border:1px solid #B3261E;border-radius:13px;background:#FDF0EF;color:#8C1D18;font-weight:700}`;

export function Words({ title, text, action, onPress }: { title: string; text: string; action: string; onPress: () => void }) {
  return (
    <div className="sign">
      <style>{STYLE}</style>
      <main>
        <img src={icon} alt="" />
        <h1>{title}</h1>
        <p>{text}</p>
        <button type="button" onClick={onPress}>
          {action}
        </button>
      </main>
    </div>
  );
}

export function SignIn({ again = false, onSignedIn }: { again?: boolean; onSignedIn: () => void }) {
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [email, setEmail] = useState('');
  const [problem, setProblem] = useState<FailureKey | 'missingFields' | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const secret = useRef<HTMLInputElement>(null);

  useEffect(() => {
    (step === 'password' && email === '' ? field : secret).current?.focus();
  }, [step, problem, busy, email]);
  useEffect(() => {
    if (seconds <= 0) return;
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  const take = () => {
    const value = secret.current?.value ?? '';
    if (secret.current !== null) secret.current.value = '';
    return value;
  };
  const say = (key: FailureKey | 'missingFields', wait: number | null = null) => {
    setProblem(key);
    setSeconds(wait ?? 0);
  };

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || seconds > 0) return;
    if (step === 'password') {
      const typed = (field.current?.value ?? '').trim();
      const password = take();
      setEmail(typed);
      if (typed === '' || password === '') return say('missingFields');
      setProblem(null);
      setBusy(true);
      const outcome = passwordOutcome(await request('POST', '/api/auth/sign-in/email', { email: typed, password }));
      setBusy(false);
      if (outcome.kind === 'mfa') return setStep('code');
      // Signed in in another window meanwhile.
      if (outcome.key === 'alreadySignedIn') return onSignedIn();
      return say(outcome.key, outcome.retryAfterSeconds);
    }
    const code = normalizeCode(take());
    if (code === null) return say('codeFormat');
    setProblem(null);
    setBusy(true);
    const outcome = codeOutcome(await request('POST', '/api/auth/two-factor/verify-totp', { code }));
    setBusy(false);
    if (outcome.kind === 'signedIn') return onSignedIn();
    return say(outcome.key, outcome.retryAfterSeconds);
  }

  const password = step === 'password';
  return (
    <div className={again ? 'sign over' : 'sign'} role={again ? 'dialog' : undefined} aria-modal={again || undefined}>
      <style>{STYLE}</style>
      <main>
        <img src={icon} alt="" />
        <h1>{password ? T.signInTitle : T.codeTitle}</h1>
        <p>{!password ? T.codeIntro(email) : again ? 'You were signed out. Sign in again to go on. What you typed is still here.' : T.signInIntro}</p>
        {problem === null ? null : (
          <p className="problem" role="alert">
            {T.failures[problem]}
            {seconds > 0 ? ` ${T.retryIn(seconds)}` : ''}
          </p>
        )}
        <form key={step} onSubmit={(event) => void onSubmit(event)} noValidate aria-busy={busy}>
          {password ? (
            <label>
              {T.emailLabel}
              <input ref={field} name="email" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} dir="ltr" maxLength={320} defaultValue={email} />
            </label>
          ) : null}
          <label>
            {password ? T.passwordLabel : T.codeLabel}
            {password ? (
              <input ref={secret} name="password" type="password" autoComplete="current-password" maxLength={128} />
            ) : (
              <input ref={secret} className="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={12} dir="ltr" />
            )}
          </label>
          <button type="submit" disabled={busy || seconds > 0}>
            {password ? (busy ? T.checking : T.continue) : busy ? T.verifying : T.verify}
          </button>
          {password ? null : (
            <button
              type="button"
              className="plain"
              onClick={() => {
                setStep('password');
                setProblem(null);
              }}
            >
              {T.startOver}
            </button>
          )}
        </form>
      </main>
    </div>
  );
}
