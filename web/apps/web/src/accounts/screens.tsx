import { useEffect, useState } from 'react';

import type { Ticking } from './AccountsPage.tsx';
import { difference, toggleTick, type Area } from './logic.ts';
import { Head } from './parts.tsx';

/** The two larger steps: the one-time password and the ticks. */

export function PasswordOnce({
  heading,
  name,
  signInName,
  password,
  again = false,
  then,
}: {
  heading: string;
  name: string;
  signInName: string;
  password: string;
  /** They had an authenticator, and connect one again. */
  again?: boolean;
  then: () => void;
}) {
  const [given, setGiven] = useState(false);
  const [copied, setCopied] = useState('');

  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied('Copied. Paste it only where you need it.');
    } catch {
      setCopied('Could not copy. Write it down.');
    }
  }

  return (
    <div className="stack">
      <Head eyebrow={heading} title={`Password for ${name}`} />
      <p className="notice notice-warn">You see this password only now. It works for 72 hours. If it is lost or not used in time, make a new one.</p>
      <div className="panel stack">
        <dl className="facts">
          <div>
            <dt>Sign-in name</dt>
            <dd>{signInName}</dd>
          </div>
        </dl>
        <p className="one-time" data-testid="one-time-password">
          {password}
        </p>
        <div className="bar">
          <button type="button" className="button button-quiet" onClick={() => void copy()}>
            Copy password
          </button>
          <span role="status" className="help">
            {copied}
          </span>
        </div>
        <p>
          Give it to them in person or by a call. Do not leave it in a chat.
          {again && <> They connect their authenticator again when they sign in.</>}
        </p>
      </div>
      <label className="choice">
        <input type="checkbox" checked={given} onChange={(event) => setGiven(event.target.checked)} />I have written it down or given it to them
      </label>
      <div className="bar">
        <button type="button" className="button button-primary" disabled={!given} onClick={then}>
          Done
        </button>
      </div>
    </div>
  );
}

const PHONE = '(max-width: 47.5em)';

/** On a phone each area folds; on a wider screen each is one row. */
function usePhone(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches);
  useEffect(() => {
    const media = window.matchMedia(PHONE);
    const update = () => setPhone(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return phone;
}

export function PermissionEditor({
  editing,
  areas,
  onChange,
  onSave,
  onLeave,
}: {
  editing: Ticking;
  areas: readonly Area[];
  onChange: (editing: Ticking) => void;
  onSave: () => void;
  onLeave: () => void;
}) {
  const { person, ticks, all } = editing;
  const phone = usePhone();
  const [leaving, setLeaving] = useState(false);
  const saved = new Set(person.permissions);
  const { given, taken } = difference(areas, { ticks: saved, all: person.allProjects }, { ticks, all });
  const changes = given.length + taken.length;

  if (leaving) {
    return (
      <div className="stack">
        <Head eyebrow="Permissions" title="Leave without saving?" />
        <p>
          {changes} {changes === 1 ? 'change' : 'changes'} for {person.name} will be lost.
        </p>
        <div className="bar">
          <button type="button" className="button button-primary" onClick={() => setLeaving(false)}>
            Keep editing
          </button>
          <button type="button" className="button button-danger-outline" onClick={onLeave}>
            Leave without saving
          </button>
        </div>
      </div>
    );
  }

  const boxes = (area: Area) => (
    <div className="ticks">
      {area.actions.map(({ key, label }) => (
        <label key={key} className={ticks.has(key) === saved.has(key) ? 'choice' : 'choice changed'}>
          <input type="checkbox" checked={ticks.has(key)} onChange={(event) => onChange({ ...editing, ticks: toggleTick(ticks, key, event.target.checked) })} />
          {label}
        </label>
      ))}
    </div>
  );

  return (
    <div className="stack">
      <button type="button" className="text-button" onClick={() => (changes === 0 ? onLeave() : setLeaving(true))}>
        Back to {person.name}
      </button>
      <Head eyebrow="Permissions" title={person.name} />
      <div className="panel stack">
        <fieldset>
          <legend>Projects</legend>
          {[false, true].map((value) => (
            <label className="choice" key={String(value)}>
              <input type="radio" name="projects" checked={all === value} onChange={() => onChange({ ...editing, all: value })} />
              {value ? 'All projects, new ones too' : 'No projects'}
            </label>
          ))}
        </fieldset>
        <p className="help">Choosing single projects comes later, when your projects are on the server.</p>
      </div>
      <div>
        <h2>What may this person do?</h2>
        <p className="help">Nothing is allowed until you tick it. Ticking an action also ticks View. Changes are marked yellow.</p>
      </div>
      {areas.map((area) =>
        phone ? (
          <details key={area.id} className="area-fold">
            <summary>
              <span>{area.label}</span>
              <span className="help">
                {area.actions.filter((action) => ticks.has(action.key)).length} of {area.actions.length}
              </span>
            </summary>
            {boxes(area)}
          </details>
        ) : (
          <div key={area.id} className="area-row" role="group" aria-label={area.label}>
            <h3>{area.label}</h3>
            {boxes(area)}
          </div>
        ),
      )}
      <div className="owner-only">
        <h3>Yours only, can never be ticked</h3>
        <p>Accounts, permissions, activity log, backups and restores, company, PDF and system settings.</p>
      </div>
      <div className="save-bar">
        <b role="status">{changes === 0 ? 'No changes' : `${changes} ${changes === 1 ? 'change' : 'changes'} not saved`}</b>
        <span className="bar">
          <button type="button" className="button button-quiet" disabled={changes === 0} onClick={() => onChange({ person, ticks: saved, all: person.allProjects })}>
            Undo
          </button>
          <button type="button" className="button button-primary" disabled={changes === 0} onClick={onSave}>
            Review and save
          </button>
        </span>
      </div>
    </div>
  );
}
