import { useCallback, useEffect, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';

import { RecoveryBanner } from '../recovery-status/RecoveryBanner.tsx';
import {
  PEOPLE_API,
  getJson,
  isAreas,
  isPerson,
  isSummary,
  personApi,
  postJson,
  type ApiResult,
  type Person,
  type PersonSummary,
} from './api.ts';
import { Confirm, type Change } from './Confirm.tsx';
import {
  NAME_TAKEN_MESSAGE,
  NAME_MESSAGE,
  PASSWORD_MESSAGES,
  SIGN_IN_NAME_MESSAGE,
  checkDraft,
  difference,
  summarize,
  type Area,
  type Draft,
  type DraftErrors,
} from './logic.ts';
import { PasswordOnce, PermissionEditor } from './screens.tsx';
import { Head, NOT_IN_USE, StateBadge, When } from './parts.tsx';
import { ACCOUNT_STYLES } from './styles.ts';

/**
 * The Owner's Accounts screens (DEC-716, section 27): the people list at
 * `/owner/accounts`, one person at `/owner/accounts/<id>`, and the steps that
 * change them.
 *
 * Nothing here is an authorization boundary (DEC-428): the page asks the API,
 * which admits only the MFA-complete Owner and re-checks inside every change.
 *
 * A step (adding, ticking, confirming, the one-time password) lives only in
 * memory. A password is never put in the address, the history or browser
 * storage, and is dropped as soon as its screen is left.
 */

const LIST_PATH = '/owner/accounts';

type Session = 'checking' | 'signed_out' | 'not_owner' | 'failed' | 'owner';

export interface Ticking {
  person: Person;
  ticks: Set<string>;
  all: boolean;
}

/** What is open on top of the address. */
type Step =
  | { kind: 'add'; draft: Draft; errors: DraftErrors }
  | { kind: 'ticks'; editing: Ticking }
  | { kind: 'once'; heading: string; name: string; signInName: string; password: string; then: () => void };

const EMPTY_DRAFT: Draft = { name: '', signInName: '', typeOwn: false, password: '' };

function userIdOf(pathname: string): string | null {
  const rest = pathname.replace(/\/+$/, '').slice(LIST_PATH.length + 1);
  if (rest === '') return null;
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}

export function AccountsPage() {
  const [session, setSession] = useState<Session>('checking');
  const [pathname, setPathname] = useState(window.location.pathname);
  const [step, setStep] = useState<Step | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const [flash, setFlash] = useState('');
  // Raised each time a screen is opened, so what it shows is read again.
  const [visit, setVisit] = useState(0);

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

  useEffect(() => {
    const onPop = () => {
      setStep(null);
      setChange(null);
      setFlash('');
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  /** Leaving the page would lose a password that is shown once, or ticks not yet saved. */
  const unsaved =
    step?.kind === 'once' ||
    (step?.kind === 'ticks' &&
      (step.editing.all !== step.editing.person.allProjects ||
        step.editing.ticks.size !== step.editing.person.permissions.length ||
        step.editing.person.permissions.some((key) => !step.editing.ticks.has(key))));
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const open = useCallback((userId: string | null, message = '') => {
    const to = userId === null ? LIST_PATH : `${LIST_PATH}/${encodeURIComponent(userId)}`;
    if (window.location.pathname !== to) window.history.pushState(null, '', to);
    setStep(null);
    setChange(null);
    setFlash(message);
    setPathname(to);
    setVisit((count) => count + 1);
  }, []);

  /** Out of a confirmation, with the focus on the screen it came from. */
  function back() {
    setChange(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.accounts h1')?.focus());
  }

  /** A successful answer that carries the person, or `null`. */
  const personFrom = (data: Record<string, unknown>) => (isPerson(data['person']) ? data['person'] : null);

  /** After a change that leaves a password to hand over. */
  function showPassword(heading: string, person: Person, password: string, then: () => void) {
    setChange(null);
    setStep({ kind: 'once', heading, name: person.name, signInName: person.signInName, password, then });
  }

  function addPerson(draft: Draft) {
    const checked = checkDraft(draft);
    setStep({ kind: 'add', draft: checked.draft, errors: checked.errors });
    if (Object.keys(checked.errors).length > 0) return;
    const { name, signInName, typeOwn, password } = checked.draft;
    setChange({
      title: `Add ${name}?`,
      button: 'Create account',
      what: (
        <>
          <p>
            A new account with the sign-in name <b>{signInName}</b>.
          </p>
          <p>It can do nothing until you tick permissions.</p>
        </>
      ),
      send: () => postJson(PEOPLE_API, { name, signInName, ...(typeOwn ? { password } : {}) }),
      done: (data) => {
        const person = personFrom(data);
        const made = typeof data['password'] === 'string' ? data['password'] : password;
        if (person === null || made === '') return false;
        showPassword('Account created', person, made, () => {
          open(person.userId);
          // Straight to the ticks, as the mockup does.
          setStep({ kind: 'ticks', editing: { person, ticks: new Set(person.permissions), all: person.allProjects } });
        });
        return true;
      },
      handled: (result: ApiResult) => {
        const errors: DraftErrors = {};
        if (result.data['error'] === 'name_taken') errors.signInName = NAME_TAKEN_MESSAGE;
        const fields = result.data['fields'] as Record<string, string> | undefined;
        if (result.data['error'] === 'invalid_input' && fields !== undefined) {
          if (fields['name'] !== undefined) errors.name = NAME_MESSAGE;
          if (fields['signInName'] !== undefined) errors.signInName = SIGN_IN_NAME_MESSAGE;
          if (fields['password'] !== undefined) errors.password = PASSWORD_MESSAGES[fields['password']] ?? PASSWORD_MESSAGES['common']!;
        }
        if (Object.keys(errors).length === 0) return false;
        setChange(null);
        setStep({ kind: 'add', draft: checked.draft, errors });
        return true;
      },
    });
  }

  function saveTicks(editing: Ticking, areas: readonly Area[]) {
    const { person, ticks, all } = editing;
    const { given, taken } = difference(areas, { ticks: new Set(person.permissions), all: person.allProjects }, { ticks, all });
    const list = (title: string, lines: string[]) =>
      lines.length > 0 && (
        <>
          <p>
            <b>{title}</b>
          </p>
          <ul className="plain">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      );
    setChange({
      title: `Save permissions for ${person.name}?`,
      button: 'Save permissions',
      reason: 'Why are you changing this?',
      what: (
        <>
          {list('Will be allowed', given)}
          {list('Will be taken away', taken)}
          {taken.length > 0 && <p>{person.name} will be signed out everywhere.</p>}
        </>
      ),
      send: (reason) =>
        postJson(`${personApi(person.userId)}/permissions`, { version: person.version, permissions: [...ticks], allProjects: all, reason }),
      done: (data) => {
        if (personFrom(data) === null) return false;
        open(person.userId, 'Permissions saved.');
        return true;
      },
    });
  }

  function newPassword(person: Person) {
    setChange({
      title: `Make a new password for ${person.name}?`,
      button: 'Make new password',
      what: (
        <>
          <p>The old password stops working at once and they are signed out everywhere.</p>
          <p>You will see the new password once. Permissions stay the same.</p>
        </>
      ),
      send: () => postJson(`${personApi(person.userId)}/password`, {}),
      done: (data) => {
        const updated = personFrom(data);
        if (updated === null || typeof data['password'] !== 'string') return false;
        showPassword('New password', updated, data['password'], () => open(updated.userId, 'New password made.'));
        return true;
      },
    });
  }

  function deactivate(person: Person) {
    setChange({
      title: `Deactivate ${person.name}?`,
      button: 'Deactivate',
      danger: true,
      reason: 'Why are you deactivating this person?',
      what: (
        <>
          <p>They are signed out everywhere and cannot sign in.</p>
          <p>Nothing is deleted. Their old records keep their name. You can reactivate them later.</p>
        </>
      ),
      send: (reason) => postJson(`${personApi(person.userId)}/deactivate`, { reason }),
      done: (data) => {
        if (personFrom(data) === null) return false;
        open(person.userId, 'Deactivated and signed out everywhere.');
        return true;
      },
    });
  }

  function reactivate(person: Person) {
    setChange({
      title: `Reactivate ${person.name}?`,
      button: 'Reactivate',
      reason: 'Why are you reactivating this person?',
      what: (
        <>
          <p>
            They get a <b>new password</b>, which you will see once. The old one does not work again.
          </p>
          <p>They get back the permissions they had. Check them afterwards.</p>
        </>
      ),
      send: (reason) => postJson(`${personApi(person.userId)}/reactivate`, { reason }),
      done: (data) => {
        const updated = personFrom(data);
        if (updated === null || typeof data['password'] !== 'string') return false;
        showPassword('Reactivated', updated, data['password'], () => open(updated.userId, 'Reactivated with a new password.'));
        return true;
      },
    });
  }

  const personId = userIdOf(pathname);
  let content: ReactNode;
  if (session === 'checking') {
    content = <p role="status">Loading…</p>;
  } else if (session === 'signed_out') {
    content = <Gate title="Sign in required" text="Sign in as the Owner to manage accounts. Your session may have ended." />;
  } else if (session === 'not_owner') {
    content = <Gate title="Owner only" text="Only the Owner can manage accounts." />;
  } else if (session === 'failed') {
    content = <Gate title="Accounts could not be loaded" text="Nothing was changed. Try again; if it keeps failing, DROMEX may be unavailable." />;
  } else if (step?.kind === 'once') {
    content = <PasswordOnce key={step.signInName} {...step} />;
  } else if (step?.kind === 'ticks') {
    content = (
      <TicksStep
        key={step.editing.person.userId}
        editing={step.editing}
        onChange={(editing) => setStep({ kind: 'ticks', editing })}
        onSave={saveTicks}
        onLeave={() => open(step.editing.person.userId)}
      />
    );
  } else if (step?.kind === 'add') {
    content = <AddPerson step={step} cancel={() => open(null)} submit={addPerson} setDraft={(draft) => setStep({ ...step, draft })} />;
  } else if (personId === null) {
    content = <PeopleList open={open} add={() => setStep({ kind: 'add', draft: EMPTY_DRAFT, errors: {} })} />;
  } else {
    content = (
      <PersonPage
        key={`${personId}-${visit}`}
        userId={personId}
        open={open}
        change={(person) => {
          setFlash('');
          setStep({ kind: 'ticks', editing: { person, ticks: new Set(person.permissions), all: person.allProjects } });
        }}
        newPassword={newPassword}
        deactivate={deactivate}
        reactivate={reactivate}
      />
    );
  }

  return (
    <>
      <style>{ACCOUNT_STYLES}</style>
      {session === 'owner' && <RecoveryBanner />}
      <main className="accounts">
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
    </>
  );
}

function Gate({ title, text }: { title: string; text: string }) {
  return (
    <section className="gate">
      <Head eyebrow="Accounts" title={title} />
      <p>{text}</p>
      <a className="text-link" href="/">
        DROMEX Web home
      </a>
    </section>
  );
}

function LoadFailed({ retry }: { retry: () => void }) {
  return (
    <div className="notice notice-error" role="alert">
      <p>This could not be loaded. Check your internet. Nothing was changed.</p>
      <button type="button" className="button button-primary" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

/** Follows a plain click in place; a modified click opens a new tab as usual. */
function follow(event: MouseEvent, go: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  go();
}

const FILTERS = [
  ['all', 'All'],
  ['current', 'Current'],
  ['deactivated', 'Deactivated'],
] as const;

function PeopleList({ open, add }: { open: (userId: string) => void; add: () => void }) {
  const [people, setPeople] = useState<PersonSummary[] | 'loading' | 'failed'>('loading');
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');

  const load = useCallback(async () => {
    setPeople('loading');
    const result = await getJson(PEOPLE_API);
    const list = result.data['people'];
    setPeople(result.status === 200 && Array.isArray(list) && list.every(isSummary) ? list : 'failed');
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const addButton = (
    <div className="bar">
      <button type="button" className="button button-primary" onClick={add}>
        Add person
      </button>
    </div>
  );

  let body: ReactNode;
  if (people === 'loading') body = <p role="status">Loading people…</p>;
  else if (people === 'failed') body = <LoadFailed retry={() => void load()} />;
  else if (people.length === 0) {
    body = (
      <div className="panel stack">
        <h2>No people yet</h2>
        <p>Only you have an account. Add a person to give them a sign-in name and a password.</p>
        {addButton}
      </div>
    );
  } else {
    const shown = people.filter((person) => filter === 'all' || (filter === 'deactivated') === (person.state === 'deactivated'));
    body = (
      <>
        {addButton}
        <div className="bar" role="group" aria-label="Show">
          {FILTERS.map(([key, label]) => (
            <button key={key} type="button" className="button button-quiet button-small filter" aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {filter === key ? '✓ ' : ''}
              {label}
            </button>
          ))}
        </div>
        <ul className="people" aria-label="People">
          <li className="person">
            <span className="person-main">
              <b>You (Owner)</b>
              <span className="help">Everything. Cannot be changed here.</span>
            </span>
            <StateBadge state="active" />
          </li>
          {shown.map((person) => (
            <li key={person.userId}>
              <a className="person" href={`${LIST_PATH}/${encodeURIComponent(person.userId)}`} onClick={(event) => follow(event, () => open(person.userId))}>
                <span className="person-main">
                  <b dir="auto">{person.name}</b>
                  <span className="help">
                    {person.signInName} · {person.tickCount === 0 ? 'nothing ticked' : person.tickCount === 1 ? '1 tick' : `${person.tickCount} ticks`} ·{' '}
                    {person.allProjects ? 'all projects' : 'no projects'}
                  </span>
                </span>
                <StateBadge state={person.state} />
              </a>
            </li>
          ))}
        </ul>
        {shown.length === 0 && <p className="help">Nobody here.</p>}
      </>
    );
  }

  return (
    <div className="stack">
      <Head eyebrow="Accounts" title="People" />
      {NOT_IN_USE}
      {body}
    </div>
  );
}

function AddPerson({
  step,
  setDraft,
  submit,
  cancel,
}: {
  step: { draft: Draft; errors: DraftErrors };
  setDraft: (draft: Draft) => void;
  submit: (draft: Draft) => void;
  cancel: () => void;
}) {
  const { draft, errors } = step;

  function send(event: FormEvent) {
    event.preventDefault();
    submit(draft);
  }

  // Focus the first field that is wrong, each time the server or the page says so.
  useEffect(() => {
    document.querySelector<HTMLElement>('.add-form [aria-invalid="true"]')?.focus();
  }, [errors]);

  const field = (id: 'name' | 'signInName' | 'password', label: string, hint: string, extra: Record<string, unknown>) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <p className="field-hint" id={`${id}-hint`}>
        {hint}
      </p>
      <input
        id={id}
        type="text"
        autoComplete="off"
        value={draft[id]}
        onChange={(event) => setDraft({ ...draft, [id]: event.target.value })}
        aria-invalid={errors[id] !== undefined}
        aria-describedby={errors[id] === undefined ? `${id}-hint` : `${id}-hint ${id}-error`}
        {...extra}
      />
      {errors[id] !== undefined && (
        <p className="field-error" id={`${id}-error`}>
          {errors[id]}
        </p>
      )}
    </div>
  );

  return (
    <form className="add-form stack" onSubmit={send} noValidate>
      <button type="button" className="text-button" onClick={cancel}>
        Back to people
      </button>
      <Head eyebrow="Accounts" title="Add person" />
      <div className="panel stack">
        {field('name', 'Full name', 'Any language.', { dir: 'auto' })}
        {field('signInName', 'Sign-in name', 'Short and simple, such as ahmad. The person types this in the app. It is not an email, and it cannot be changed later.', {
          autoCapitalize: 'none',
          spellCheck: false,
        })}
        <fieldset>
          <legend>First password</legend>
          {[false, true].map((own) => (
            <label className="choice" key={String(own)}>
              <input type="radio" name="own" checked={draft.typeOwn === own} onChange={() => setDraft({ ...draft, typeOwn: own, password: '' })} />
              {own ? 'I will type one' : 'Make a strong password for me'}
            </label>
          ))}
        </fieldset>
        {draft.typeOwn && field('password', 'Password', 'At least 15 characters. Common passwords are refused.', { spellCheck: false })}
      </div>
      <p className="help">The new person starts with nothing ticked. You choose what they may do afterwards.</p>
      <div className="bar">
        <button type="submit" className="button button-primary">
          Continue
        </button>
        <button type="button" className="button button-quiet" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The server's list of ticks: the page keeps no copy of its own. */
function useAreas() {
  const [value, setValue] = useState<Area[] | 'loading' | 'failed'>('loading');
  const load = useCallback(async () => {
    setValue('loading');
    const result = await getJson('/api/owner/permissions');
    setValue(result.status === 200 && isAreas(result.data['areas']) ? result.data['areas'] : 'failed');
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { value, load };
}

function TicksStep({
  editing,
  onChange,
  onSave,
  onLeave,
}: {
  editing: Ticking;
  onChange: (editing: Ticking) => void;
  onSave: (editing: Ticking, areas: readonly Area[]) => void;
  onLeave: () => void;
}) {
  const areas = useAreas();
  if (areas.value === 'loading') return <p role="status">Loading permissions…</p>;
  if (areas.value === 'failed') return <LoadFailed retry={() => void areas.load()} />;
  const list = areas.value;
  return <PermissionEditor editing={editing} areas={list} onChange={onChange} onSave={() => onSave(editing, list)} onLeave={onLeave} />;
}

const HISTORY = {
  created: 'Account created',
  password_reset: 'New password made',
  deactivated: 'Deactivated',
  reactivated: 'Reactivated',
  permissions_changed: 'Permissions changed',
} as const;

function PersonPage({
  userId,
  open,
  change,
  newPassword,
  deactivate,
  reactivate,
}: {
  userId: string;
  open: (userId: string | null) => void;
  change: (person: Person) => void;
  newPassword: (person: Person) => void;
  deactivate: (person: Person) => void;
  reactivate: (person: Person) => void;
}) {
  const [person, setPerson] = useState<Person | 'loading' | 'failed' | 'missing'>('loading');
  const areas = useAreas();

  const load = useCallback(async () => {
    // Only an identifier the server could have issued goes into a request path.
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(userId)) return setPerson('missing');
    setPerson('loading');
    const result = await getJson(personApi(userId));
    if (result.status === 200 && isPerson(result.data['person'])) setPerson(result.data['person']);
    else setPerson(result.status === 404 ? 'missing' : 'failed');
  }, [userId]);
  useEffect(() => {
    void load();
  }, [load]);

  const back = (
    <a className="text-button" href={LIST_PATH} onClick={(event) => follow(event, () => open(null))}>
      Back to people
    </a>
  );

  if (person === 'missing') {
    return (
      <div className="stack">
        {back}
        <Head eyebrow="Person" title="Person not found" />
        <p>There is no person with this address.</p>
      </div>
    );
  }
  if (person === 'loading' || areas.value === 'loading') return <p role="status">Loading…</p>;
  if (person === 'failed' || areas.value === 'failed') {
    return (
      <div className="stack">
        {back}
        <LoadFailed retry={() => void Promise.all([load(), areas.load()])} />
      </div>
    );
  }

  const list = areas.value;
  const off = person.state === 'deactivated';
  const ended = off ? person.history.find((entry) => entry.kind === 'deactivated') : undefined;
  const words = summarize(list, new Set(person.permissions));

  return (
    <div className="stack">
      {back}
      <Head eyebrow="Person" title={person.name}>
        <StateBadge state={person.state} />
      </Head>
      {off ? (
        <p className="notice notice-error">
          {ended !== undefined && (
            <>
              Deactivated on <When iso={ended.at} />. Reason: “{ended.reason}”.{' '}
            </>
          )}
          They cannot sign in. Their history is kept.
        </p>
      ) : (
        NOT_IN_USE
      )}
      <div className="panel">
        <dl className="facts">
          <div>
            <dt>Sign-in name</dt>
            <dd>{person.signInName}</dd>
          </div>
          <div>
            <dt>Created</dt>
            <dd>
              <When iso={person.createdAt} />
            </dd>
          </div>
          <div>
            <dt>First sign-in</dt>
            <dd>{person.firstSignInAt === null ? 'Not yet' : <When iso={person.firstSignInAt} time />}</dd>
          </div>
        </dl>
      </div>
      <section className="panel stack" aria-labelledby="may">
        <h2 id="may">What this person may do</h2>
        {words.length === 0 ? (
          <p>
            <b>Can do nothing yet.</b> Nothing is ticked.
          </p>
        ) : (
          <>
            <ul className="plain">
              {words.map((line) => (
                <li key={line.area}>
                  <b>{line.area}:</b> {line.actions}
                  {line.pricesHidden && (
                    <>
                      . <b>Prices hidden</b>
                    </>
                  )}
                </li>
              ))}
            </ul>
            <p>
              <b>Which projects:</b> {person.allProjects ? 'all projects' : 'none, so nothing that belongs to a project is shown'}
            </p>
          </>
        )}
        {!off && (
          <div className="bar">
            <button type="button" className="button button-primary" onClick={() => change(person)}>
              Change permissions
            </button>
          </div>
        )}
      </section>
      <section className="panel stack" aria-labelledby="account">
        <h2 id="account">Account</h2>
        <div className="bar">
          {off ? (
            <button type="button" className="button button-primary" onClick={() => reactivate(person)}>
              Reactivate
            </button>
          ) : (
            <>
              <button type="button" className="button button-quiet" onClick={() => newPassword(person)}>
                Make a new password
              </button>
              <button type="button" className="button button-danger-outline" onClick={() => deactivate(person)}>
                Deactivate
              </button>
            </>
          )}
        </div>
        <p className="help">An account is never deleted, so old records keep the right name.</p>
      </section>
      <section className="panel stack" aria-labelledby="history">
        <h2 id="history">History</h2>
        <ul className="plain history">
          {person.history.map((entry, index) => (
            <li key={`${entry.at}-${index}`} dir="auto">
              <When iso={entry.at} time /> · {HISTORY[entry.kind] ?? 'Changed'}
              {entry.reason !== null && <> · “{entry.reason}”</>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
