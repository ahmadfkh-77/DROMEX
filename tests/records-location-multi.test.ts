import { describe, expect, it } from 'vitest';

import { inLocationsScope, locationsSelectionLabel, normalizeLocationIds } from '../src/domain/projectLoadRecords';
import { MAIN_OWN_RECORDS_LABEL, type ProjectFamily } from '../src/domain/projectPlace';

/** DEC-600. The tick-box Location drop-down of Load History and Fuel history, opened from Records. */
const family: ProjectFamily = { main: { id: 'main', name: 'Towers' }, locations: [{ id: 'a', name: 'Block A' }, { id: 'b', name: 'Block B' }], isWhole: true };

describe('Records Location drop-down (DEC-600)', () => {
  it('treats nothing ticked and every box ticked the same: all locations', () => {
    expect(normalizeLocationIds(family, [])).toEqual([]);
    expect(normalizeLocationIds(family, ['main', 'b', 'a'])).toEqual([]);
    expect(normalizeLocationIds(family, ['b', 'a', 'gone'])).toEqual(['a', 'b']);
    expect(normalizeLocationIds(family, ['main', 'a'])).toEqual(['a', 'main']);
  });

  it('keeps the whole family for all locations and only the ticked ones otherwise, by project id', () => {
    const records = ['main', 'a', 'b', 'other', null].map((projectId) => ({ projectId }));
    const kept = (ids: string[]) => records.filter((record) => inLocationsScope(record, family, ids)).map((record) => record.projectId);
    expect(kept([])).toEqual(['main', 'a', 'b']);
    expect(kept(['a', 'b', 'main'])).toEqual(['main', 'a', 'b']);
    expect(kept(['b'])).toEqual(['b']);
    expect(kept(['a', 'main'])).toEqual(['main', 'a']);
  });

  it('labels the closed drop-down', () => {
    expect(locationsSelectionLabel(family, [])).toEqual({ label: 'All locations', detail: null });
    expect(locationsSelectionLabel(family, ['b'])).toEqual({ label: 'Block B', detail: null });
    expect(locationsSelectionLabel(family, ['b', 'a'])).toEqual({ label: 'Block A, Block B', detail: '2 of 3 locations' });
    expect(locationsSelectionLabel(family, ['main'])).toEqual({ label: MAIN_OWN_RECORDS_LABEL, detail: null });
  });
});
