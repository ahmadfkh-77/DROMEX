import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Device, PersonSummary } from './api.ts';
import { checkDraft, checkReason, difference, endedText, historyText, onePerDevice, refusalMessage, statusOf, summarize, toggleTick, type Area } from './logic.ts';

const AREAS: Area[] = [
  {
    id: 'fuel',
    label: 'Fuel',
    actions: [
      { key: 'fuel.view', label: 'View' },
      { key: 'fuel.record_fill', label: 'Record fill' },
      { key: 'fuel.see_prices', label: 'See prices' },
      { key: 'fuel.change_prices', label: 'Change prices' },
    ],
  },
];
const list = (ticks: Set<string>) => [...ticks].sort();

test('ticking an action also ticks what it needs', () => {
  assert.deepEqual(list(toggleTick(new Set(), 'fuel.record_fill', true)), ['fuel.record_fill', 'fuel.view']);
  assert.deepEqual(list(toggleTick(new Set(), 'fuel.change_prices', true)), ['fuel.change_prices', 'fuel.see_prices', 'fuel.view']);
});

test('unticking View or See prices takes away what depends on it, and nothing else', () => {
  const all = new Set(['fuel.view', 'fuel.see_prices', 'fuel.change_prices', 'walls.view']);
  assert.deepEqual(list(toggleTick(all, 'fuel.view', false)), ['walls.view']);
  assert.deepEqual(list(toggleTick(all, 'fuel.see_prices', false)), ['fuel.view', 'walls.view']);
  assert.equal(all.size, 4);
});

test('a difference names what is given and taken, projects included', () => {
  assert.deepEqual(
    difference(AREAS, { ticks: new Set(['fuel.view']), all: true }, { ticks: new Set(['fuel.view', 'fuel.record_fill']), all: false }),
    { given: ['Fuel: Record fill'], taken: ['All projects'] },
  );
});

test('the summary says when prices are hidden', () => {
  assert.deepEqual(summarize(AREAS, new Set(['fuel.view'])), [{ area: 'Fuel', actions: 'view', pricesHidden: true }]);
  assert.deepEqual(summarize(AREAS, new Set()), []);
});

test('a draft is cleaned and every wrong field is named', () => {
  const good = checkDraft({ name: '  سامر حداد ', signInName: ' Clerk.K ', typeOwn: false, password: '' });
  assert.deepEqual([good.draft.name, good.draft.signInName, good.errors], ['سامر حداد', 'clerk.k', {}]);
  const bad = checkDraft({ name: 'a', signInName: 'a..b', typeOwn: true, password: 'short' });
  assert.deepEqual(Object.keys(bad.errors), ['name', 'signInName', 'password']);
});

test('a reason is one line of 3 to 500 characters', () => {
  assert.equal(checkReason('  Left  '), 'Left');
  for (const value of ['ab', 'a\nb c', 'x'.repeat(501), 'safe\u202Eevil']) assert.equal(checkReason(value), null);
});

test('only a known refusal says nothing was changed', () => {
  assert.match(refusalMessage({ status: 409, data: { error: 'changed_elsewhere' }, retryAfter: null }), /another window/);
  assert.match(refusalMessage({ status: 0, data: {}, retryAfter: null }), /check the history/);
  assert.doesNotMatch(refusalMessage({ status: 500, data: { error: 'internal_error' }, retryAfter: null }), /Nothing was changed/);
});

test('a person is shown as waiting, expired, waiting again, active or deactivated', () => {
  const status = (state: PersonSummary['state'], firstSignInAt: string | null, passwordExpired = false) =>
    statusOf({ state, firstSignInAt, passwordExpired } as PersonSummary);
  assert.equal(status('waiting', null), 'waiting');
  assert.equal(status('waiting', '2026-12-23T08:15:00.000Z'), 'again');
  assert.equal(status('active', '2026-12-23T08:15:00.000Z'), 'active');
  assert.equal(status('deactivated', null), 'deactivated');
  // An expired password comes first: nobody can sign in until there is a new one.
  assert.equal(status('waiting', '2026-12-23T08:15:00.000Z', true), 'expired');
  assert.equal(status('active', '2026-12-23T08:15:00.000Z', true), 'expired');
});

test('a device that ended says why, and when if it is known', () => {
  const text = (reason: string, at: string | null = '2026-12-24T12:00:00.000Z') => endedText({ ended: { reason, at } } as Device);
  assert.equal(text('removed'), 'Removed by you on 24 Dec 2026');
  assert.equal(text('signed_out'), 'Signed out on 24 Dec 2026');
  assert.equal(text('copied'), 'Stopped on 24 Dec 2026. An old copy of its sign-in was used, so someone may have copied it.');
  assert.equal(text('unused'), 'Stopped on 24 Dec 2026. It was not used for 180 days.');
  assert.equal(text('password_changed'), 'New password on 24 Dec 2026');
  assert.equal(text('authenticator_replaced'), 'Authenticator reset on 24 Dec 2026');
  assert.equal(text('deactivated'), 'Deactivated on 24 Dec 2026');
  assert.equal(text('signed_out_everywhere'), 'Signed out everywhere on 24 Dec 2026');
  assert.equal(text('permissions_changed'), 'Permissions taken away on 24 Dec 2026');
  assert.equal(text('sign_in_again', null), 'Must sign in again');
  // A reason this page does not know yet is not guessed.
  assert.equal(text('something_new', null), 'Must sign in again');
});

test('each device is listed once, with its earlier sign-ins folded under the newest one', () => {
  const device = (id: string, status: string, more: Partial<Device> = {}) =>
    ({ id, status, platform: 'android', name: 'Site phone', person: { id: 'p1', name: 'Sample Clerk', isOwner: false }, ...more }) as Device;
  const rows = (...devices: Device[]) => onePerDevice(devices).map((row) => [row.device.id, ...row.earlier.map((earlier) => earlier.id)].join(' < '));

  // Newest first, as the server lists them.
  assert.deepEqual(rows(device('3', 'active'), device('2', 'invalidated'), device('1', 'revoked')), ['3 < 2 < 1']);
  assert.deepEqual(rows(device('2', 'invalidated'), device('1', 'revoked')), ['2 < 1']);
  // Another person, another kind of device, or another name is another device.
  assert.deepEqual(
    rows(
      device('4', 'active'),
      device('3', 'revoked', { person: { id: 'p2', name: 'Sample Clerk', isOwner: false } }),
      device('2', 'revoked', { platform: 'windows' }),
      device('1', 'revoked', { name: 'Site phone 2' }),
    ),
    ['4', '3', '2', '1'],
  );
  // Two that are both signed in are never folded together, nor one that stopped after the signed-in one was added.
  assert.deepEqual(rows(device('3', 'active'), device('2', 'active'), device('1', 'revoked')), ['3 < 1', '2']);
  assert.deepEqual(rows(device('3', 'revoked'), device('2', 'active'), device('1', 'revoked')), ['3', '2 < 1']);
  assert.deepEqual(rows(), []);
});

test('a history line names the device, and an unknown kind is not guessed', () => {
  assert.equal(historyText({ kind: 'first_sign_in', device: 'Clerk phone' }), 'First sign-in finished on Clerk phone');
  assert.equal(historyText({ kind: 'created', device: null }), 'Account created');
  assert.equal(historyText({ kind: 'signed_out_everywhere', device: null }), 'Signed out everywhere');
  assert.equal(historyText({ kind: 'something_new' as 'created', device: null }), 'Changed');
});

test('a reset that came too soon says when to try again', () => {
  const answer = { status: 409, data: { error: 'authenticator_reset_recently', retryAt: '2026-12-26T09:40:00.000Z' }, retryAfter: null };
  assert.match(refusalMessage(answer), /^This person’s authenticator was already reset in the last 24 hours\. Try again 26 Dec 2026 at \d\d:40\. Nothing was changed\.$/);
  assert.match(refusalMessage({ ...answer, data: { error: 'authenticator_reset_recently' } }), /Try again tomorrow\. Nothing was changed\.$/);
});
