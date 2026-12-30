import assert from 'node:assert/strict';
import { test } from 'node:test';

import { byDay, factsOf, isActivityPage, placeName, shownText, signsOf, startOf, whoName, type ActivityLine } from './activity.ts';

/** The clock of the reader, wherever this test runs. */
const NOW = new Date(2026, 11, 30, 8, 15);
const local = (month: number, day: number, hours: number, minutes = 0, year = 2026) => new Date(year, month - 1, day, hours, minutes).toISOString();
const line = (over: Partial<ActivityLine> = {}): ActivityLine => ({
  id: 's1', kind: 'record', at: local(12, 30, 8, 5), receivedAt: null, who: { name: 'Synthetic Owner', isOwner: true }, place: { kind: 'website', device: null }, address: null, ownDay: null,
  tag: 'Added', tone: 'good', title: 'Load LOAD-00006', sub: ['Cedar Developments', '9.000 t'], facts: [], changes: [], ...over,
});

test('the lines stand under the day they were done, in the reader’s own time', () => {
  const lines = [line(), line({ id: 's2', at: local(12, 29, 23, 59) }), line({ id: 's3', at: local(12, 28, 0) }), line({ id: 's4', at: local(12, 28, 0) }), line({ id: 's5', at: local(1, 2, 9, 0, 2025) })];
  assert.deepEqual(byDay(lines, NOW).map(({ title, lines: of }) => [title, of.length]), [
    ['Today, Wednesday 30 December', 1],
    ['Yesterday, Tuesday 29 December', 1],
    ['Monday 28 December', 2],
    ['Thursday 2 January 2025', 1],
  ]);
});

test('a value is written as a person reads it', () => {
  assert.equal(shownText('$18.00', NOW), '$18.00');
  assert.equal(shownText('', NOW), 'Nothing');
  assert.equal(shownText({ at: local(12, 29, 18, 2) }, NOW), '29 December, 18:02');
  assert.equal(shownText({ dayOf: local(12, 29, 18, 2) }, NOW), '29 December');
  assert.equal(shownText({ day: '2025-02-28' }, NOW), '28 February 2025');
  assert.equal(shownText({ day: 'odd' }, NOW), 'odd');
});

test('a load of another day, and work that came later, get a sign', () => {
  const yesterday = local(12, 29, 9);
  const other = line({ ownDay: yesterday, facts: [['Date of the load', { dayOf: yesterday }]] });
  assert.deepEqual(signsOf(other, NOW), ['Date of the load: 29 December']);
  assert.deepEqual(signsOf(line({ ownDay: local(12, 30, 0, 1), facts: [['Date of the load', { dayOf: local(12, 30, 0, 1) }]] }), NOW), []);
  assert.deepEqual(signsOf(line({ receivedAt: local(12, 30, 8, 6) }), NOW), []);
  assert.deepEqual(signsOf(line({ receivedAt: local(12, 30, 9) }), NOW), ['Came later']);
});

test('the details say when, where, and when the server heard of it', () => {
  const phone = { kind: 'device', device: 'Owner’s phone' } as const;
  assert.deepEqual(factsOf(line({ place: phone, receivedAt: local(12, 30, 8, 7), facts: [['Truck', 'DEMO-012']] }), NOW), [
    ['Done at', '30 December, 08:05'], ['Done on', 'Owner’s phone'], ['Reached the server', '30 December, 08:07'], ['Truck', 'DEMO-012'],
  ]);
  assert.deepEqual(factsOf(line({ kind: 'sign_in', address: '192.0.2.7' }), NOW), [['When', '30 December, 08:05'], ['Where', 'Website'], ['Internet address', '192.0.2.7']]);
});

test('who and where', () => {
  assert.deepEqual([whoName({ name: 'Synthetic Owner', isOwner: true }), whoName({ name: 'Sara', isOwner: false }), whoName(null)], ['Owner', 'Sara', 'Not signed in']);
  assert.deepEqual((['website', 'owner_website', 'server', 'device'] as const).map((kind) => placeName({ kind, device: null })), ['Website', 'Owner website', 'Server', 'A phone or laptop']);
});

test('the days to look at begin at midnight', () => {
  assert.equal(startOf('all', NOW), null);
  assert.equal(startOf('today', NOW), local(12, 30, 0));
  assert.equal(startOf('week', NOW), local(12, 24, 0));
});

test('an answer that is not a page of the log is refused', () => {
  const page = { lines: [line()], more: null, people: [], devices: [] };
  assert.equal(isActivityPage(page), true);
  for (const wrong of [null, {}, { ...page, lines: [{}] }, { ...page, lines: [{ ...line(), at: 'x' }] }, { ...page, lines: [{ ...line(), changes: [['a', 'b']] }] }, { ...page, more: 5 }]) assert.equal(isActivityPage(wrong), false);
});
