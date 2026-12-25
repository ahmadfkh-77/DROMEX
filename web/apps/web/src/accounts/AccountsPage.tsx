import { useCallback, useEffect, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';

import {
  PEOPLE_API,
  getJson,
  isAreas,
  isPerson,
  isSummary,
  personApi,
  postJson,
  type ApiResult,
  type Device,
  type Person,
  type PersonSummary,
} from './api.ts';
import type { Change } from './Confirm.tsx';
import { removeDevice, useDevices } from './DevicesPage.tsx';
import {
  NAME_TAKEN_MESSAGE,
  NAME_MESSAGE,
  PASSWORD_MESSAGES,
  SIGN_IN_NAME_MESSAGE,
  checkDraft,
  difference,
  historyText,
  onePerDevice,
  statusOf,
  summarize,
  type Area,
  type Draft,
  type DraftErrors,
} from './logic.ts';
import { PasswordOnce, PermissionEditor } from './screens.tsx';
import { OwnerFrame, useOwnerSession } from './OwnerFrame.tsx';
import { DeviceRow, Head, LoadFailed, STAFF_SIGN_IN_OFF, StateBadge, When } from './parts.tsx';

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

export interface Ticking {
  person: Person;
  ticks: Set<string>;
  all: boolean;
}

/** What is open on top of the address. */
type Step =
  | { kind: 'add'; draft: Draft; errors: DraftErrors }
  | { kind: 'ticks'; editing: Ticking }
  | { kind: 'once'; heading: string; name: string; signInName: string; password: string; again: boolean; then: () => void };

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
  const session = useOwnerSession();
  const [pathname, setPathname] = useState(window.location.pathname);
  const [step, setStep] = useState<Step | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const [flash, setFlash] = useState('');
  // Raised each time a screen is opened, so what it shows is read again.
  const [visit, setVisit] = useState(0);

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
  function showPassword(heading: string, person: Person, password: string, then: () => void, again = false) {
    setChange(null);
    setStep({ kind: 'once', heading, name: person.name, signInName: person.signInName, password, again, then });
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

  function signOutEverywhere(person: Person) {
    setChange({
      title: `Sign out ${person.name} everywhere?`,
      button: 'Sign out everywhere',
      danger: true,
      what: (
        <>
          <p>Every phone and laptop of this person is signed out at once and cannot send anything.</p>
          <p>
            Their password and authenticator stay the same, so they can sign in again. If somebody else may know the password, make a new password instead.
          </p>
        </>
      ),
      send: () => postJson(`${personApi(person.userId)}/sign-out`, {}),
      done: (data) => {
        if (personFrom(data) === null) return false;
        open(person.userId, `${person.name} was signed out everywhere.`);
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
          <p>The old password stops working at once. All their devices must sign in again. Records on them stay.</p>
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

  function resetAuthenticator(person: Person) {
    setChange({
      title: `Reset the authenticator of ${person.name}?`,
      button: 'Reset authenticator',
      reason: 'Why are you resetting it?',
      what: (
        <>
          <p>
            Their old authenticator stops working. They also get a <b>new password</b>, which you will see once.
          </p>
          <p>All their devices must sign in again. Records on them stay. You can do this once in 24 hours for each person.</p>
        </>
      ),
      send: (reason) => postJson(`${personApi(person.userId)}/authenticator`, { reason }),
      done: (data) => {
        const updated = personFrom(data);
        if (updated === null || typeof data['password'] !== 'string') return false;
        showPassword('Authenticator reset', updated, data['password'], () => open(updated.userId, 'Authenticator reset, with a new password.'), true);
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
          <p>
            They cannot sign in. <b>DROMEX locks on their devices</b> the next time each one has internet. Until then it keeps working.
          </p>
          <p>Nothing is deleted, on their device or here. You can reactivate them later.</p>
        </>
      ),
      send: (reason) => postJson(`${personApi(person.userId)}/deactivate`, { reason }),
      done: (data) => {
        if (personFrom(data) === null) return false;
        open(person.userId, 'Deactivated.');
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
            They get a <b>new password</b>, which you will see once, and connect their authenticator again when they sign in.
          </p>
          <p>They get back the permissions they had. Check them afterwards.</p>
        </>
      ),
      send: (reason) => postJson(`${personApi(person.userId)}/reactivate`, { reason }),
      done: (data) => {
        const updated = personFrom(data);
        if (updated === null || typeof data['password'] !== 'string') return false;
        showPassword('Reactivated', updated, data['password'], () => open(updated.userId, 'Reactivated with a new password.'), updated.firstSignInAt !== null);
        return true;
      },
    });
  }

  const personId = userIdOf(pathname);
  let content: ReactNode;
  if (step?.kind === 'once') {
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
        signOutEverywhere={signOutEverywhere}
        newPassword={newPassword}
        resetAuthenticator={resetAuthenticator}
        remove={(person, device) => setChange(removeDevice(device, (message) => open(person.userId, message)))}
        deactivate={deactivate}
        reactivate={reactivate}
      />
    );
  }

  return (
    <OwnerFrame current="accounts" about={{ eyebrow: 'Accounts', purpose: 'manage accounts' }} session={session} flash={flash} change={change} back={back}>
      {content}
    </OwnerFrame>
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
  const [staffOff, setStaffOff] = useState(false);
  const devices = useDevices();
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');

  const load = useCallback(async () => {
    setPeople('loading');
    const result = await getJson(PEOPLE_API);
    const list = result.data['people'];
    setPeople(result.status === 200 && Array.isArray(list) && list.every(isSummary) ? list : 'failed');
    setStaffOff(result.data['staffSignIn'] === false);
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

  /** " · 2 signed-in devices", or nothing when the devices could not be read. */
  function signedIn(userId: string): string {
    if (!Array.isArray(devices.value)) return '';
    const count = devices.value.filter((device) => device.person.id === userId && device.status === 'active').length;
    return ` · ${count} signed-in ${count === 1 ? 'device' : 'devices'}`;
  }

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
            <StateBadge person="owner" />
          </li>
          {shown.map((person) => (
            <li key={person.userId}>
              <a className="person" href={`${LIST_PATH}/${encodeURIComponent(person.userId)}`} onClick={(event) => follow(event, () => open(person.userId))}>
                <span className="person-main">
                  <b dir="auto">{person.name}</b>
                  <span className="help">
                    {person.signInName} · {person.tickCount === 0 ? 'nothing ticked' : person.tickCount === 1 ? '1 tick' : `${person.tickCount} ticks`} ·{' '}
                    {person.allProjects ? 'all projects' : 'no projects'}
                    {signedIn(person.userId)}
                  </span>
                </span>
                <StateBadge person={person} />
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
      {staffOff && STAFF_SIGN_IN_OFF}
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
        {field('signInName', 'Sign-in name', 'Short and simple, such as a first name in small English letters. The person types this in the app. It is not an email, and it cannot be changed later.', {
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

function PersonPage({
  userId,
  open,
  change,
  signOutEverywhere,
  newPassword,
  resetAuthenticator,
  remove,
  deactivate,
  reactivate,
}: {
  userId: string;
  open: (userId: string | null) => void;
  change: (person: Person) => void;
  signOutEverywhere: (person: Person) => void;
  newPassword: (person: Person) => void;
  resetAuthenticator: (person: Person) => void;
  remove: (person: Person, device: Device) => void;
  deactivate: (person: Person) => void;
  reactivate: (person: Person) => void;
}) {
  const [person, setPerson] = useState<Person | 'loading' | 'failed' | 'missing'>('loading');
  const [staffOff, setStaffOff] = useState(false);
  const areas = useAreas();
  const devices = useDevices();

  const load = useCallback(async () => {
    // Only an identifier the server could have issued goes into a request path.
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(userId)) return setPerson('missing');
    setPerson('loading');
    const result = await getJson(personApi(userId));
    if (result.status === 200 && isPerson(result.data['person'])) setPerson(result.data['person']);
    else setPerson(result.status === 404 ? 'missing' : 'failed');
    setStaffOff(result.data['staffSignIn'] === false);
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
  const status = statusOf(person);
  const off = status === 'deactivated';
  const theirs = Array.isArray(devices.value) ? devices.value.filter((device) => device.person.id === person.userId) : [];
  const ended = off ? person.history.find((entry) => entry.kind === 'deactivated') : undefined;
  const words = summarize(list, new Set(person.permissions));

  return (
    <div className="stack">
      {back}
      <Head eyebrow="Person" title={person.name}>
        <StateBadge person={person} />
      </Head>
      {staffOff && STAFF_SIGN_IN_OFF}
      {off && (
        <p className="notice notice-error">
          <span>
            {ended !== undefined && (
              <>
                Deactivated on <When iso={ended.at} />. Reason: “{ended.reason}”.{' '}
              </>
            )}
            They cannot sign in, and their app locks when it next connects. Their history is kept.
          </span>
        </p>
      )}
      {status === 'waiting' && person.passwordUseBy !== null && (
        <p className="notice notice-info">
          <span>
            Waiting for the first sign-in. The first password works for 72 hours, until <When iso={person.passwordUseBy} time />.
          </span>
        </p>
      )}
      {status === 'again' && <p className="notice notice-info">Waiting for them to sign in with the new password and connect an authenticator again.</p>}
      {status === 'expired' && (
        <p className="notice notice-warn">
          <span>
            <b>{person.firstSignInAt === null ? 'The first password' : 'The new password'} was not used within 72 hours, so it no longer works.</b> Make a new one when the person
            is ready to sign in.
          </span>
        </p>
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
            <dd>
              {person.firstSignInAt === null ? (
                'Not yet'
              ) : (
                <span>
                  <When iso={person.firstSignInAt} time />
                  {person.firstSignInDevice !== null && (
                    <>
                      {' '}
                      on <bdi>{person.firstSignInDevice}</bdi>
                    </>
                  )}
                </span>
              )}
            </dd>
          </div>
        </dl>
      </div>
      <section className="panel stack" aria-labelledby="devices">
        <h2 id="devices">Devices</h2>
        {devices.value === 'loading' && <p role="status">Loading devices…</p>}
        {devices.value === 'failed' && <LoadFailed what="The devices" retry={() => void devices.load()} />}
        {Array.isArray(devices.value) &&
          (theirs.length === 0 ? (
            <p className="help">None. A device appears here when this person signs in on it. Up to 3 at a time.</p>
          ) : (
            <ul className="people">
              {onePerDevice(theirs).map((row) => (
                <DeviceRow key={row.device.id} {...row} remove={(chosen) => remove(person, chosen)} />
              ))}
            </ul>
          ))}
      </section>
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
              {person.state === 'active' && (
                <button type="button" className="button button-quiet" onClick={() => signOutEverywhere(person)}>
                  Sign out everywhere
                </button>
              )}
              <button type="button" className={`button ${status === 'expired' ? 'button-primary' : 'button-quiet'}`} onClick={() => newPassword(person)}>
                Make a new password
              </button>
              {person.state === 'active' && (
                <button type="button" className="button button-quiet" onClick={() => resetAuthenticator(person)}>
                  Reset authenticator
                </button>
              )}
              <button type="button" className="button button-danger-outline" onClick={() => deactivate(person)}>
                Deactivate
              </button>
            </>
          )}
        </div>
        {person.state === 'active' && <p className="help">Lost their phone? Remove the device above, then reset the authenticator.</p>}
        <p className="help">An account is never deleted, so old records keep the right name.</p>
      </section>
      <section className="panel stack" aria-labelledby="history">
        <h2 id="history">History</h2>
        <ul className="plain history">
          {person.history.map((entry, index) => (
            <li key={`${entry.at}-${index}`} dir="auto">
              <When iso={entry.at} time /> · {historyText(entry)}
              {entry.reason !== null && <> · “{entry.reason}”</>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
