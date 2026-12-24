import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkDraft, checkReason, difference, refusalMessage, summarize, toggleTick, type Area } from './logic.ts';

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
  const good = checkDraft({ name: '  أحمد خليل ', signInName: ' Ahmad.K ', typeOwn: false, password: '' });
  assert.deepEqual([good.draft.name, good.draft.signInName, good.errors], ['أحمد خليل', 'ahmad.k', {}]);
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
