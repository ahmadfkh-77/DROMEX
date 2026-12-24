import { describe, expect, it } from 'vitest';

import { PERMISSION_AREAS, PERMISSION_KEYS } from '../../src/permissions/catalogue.ts';
import { allows, comparePermissions, readPermissions } from '../../src/permissions/permissions.ts';

// DEC-707 and DEC-716 (3): the tick list, its rules, and the one rule that reads it.

describe('the approved tick list', () => {
  it('has 28 areas and 116 ticks, each key once, and every area can be viewed', () => {
    expect(PERMISSION_AREAS).toHaveLength(28);
    expect(PERMISSION_KEYS).toHaveLength(116);
    expect(new Set(PERMISSION_KEYS).size).toBe(116);
    for (const area of PERMISSION_AREAS) {
      expect(area.actions[0]).toEqual({ key: `${area.id}.view`, label: 'View' });
      for (const action of area.actions) expect(action.label).toBeTruthy();
    }
  });

  it('offers nothing that is the Owner’s alone', () => {
    expect(PERMISSION_KEYS.join(' ')).not.toMatch(/account|permission|activity|audit|backup|restore|settings|security|device/);
  });
});

describe('a list of ticks', () => {
  it('is stored in catalogue order without repeats', () => {
    expect(readPermissions(['fuel.record_fill', 'fuel.view', 'projects.view', 'fuel.view'])).toEqual({
      ok: true,
      permissions: ['projects.view', 'fuel.view', 'fuel.record_fill'],
    });
    expect(readPermissions([])).toEqual({ ok: true, permissions: [] });
    expect(readPermissions([...PERMISSION_KEYS])).toEqual({ ok: true, permissions: [...PERMISSION_KEYS] });
  });

  it.each<[string, unknown]>([
    ['an unknown key', ['fuel.view', 'fuel.delete']],
    ['an Owner-only name', ['accounts.manage']],
    ['another spelling', ['Fuel.View']],
    ['a number', ['fuel.view', 1]],
    ['text instead of a list', 'fuel.view'],
    ['nothing', undefined],
    ['a list longer than the catalogue', Array.from({ length: 117 }, () => 'fuel.view')],
  ])('refuses %s', (_label, value) => {
    expect(readPermissions(value)).toEqual({ ok: false, error: 'unknown' });
  });

  it('needs View for every action, and See prices to change prices', () => {
    expect(readPermissions(['fuel.record_fill'])).toEqual({ ok: false, error: 'needs_view' });
    expect(readPermissions(['projects.view', 'company_loads.create'])).toEqual({ ok: false, error: 'needs_view' });
    expect(readPermissions(['fuel.view', 'fuel.change_prices'])).toEqual({ ok: false, error: 'needs_see_prices' });
    expect(readPermissions(['fuel.view', 'fuel.see_prices', 'fuel.change_prices'])).toMatchObject({ ok: true });
  });
});

describe('what a save changes', () => {
  const set = (permissions: string[], allProjects = false) => ({ permissions, allProjects });

  it('knows what is given, what is taken, and when nothing changed', () => {
    expect(comparePermissions(set(['fuel.view']), set(['fuel.view']))).toMatchObject({ changed: false, takesAway: false });
    expect(comparePermissions(set([]), set(['fuel.view'], true))).toEqual({
      added: ['fuel.view'],
      removed: [],
      changed: true,
      takesAway: false,
    });
    expect(comparePermissions(set(['fuel.view', 'walls.view']), set(['walls.view']))).toMatchObject({ removed: ['fuel.view'], takesAway: true });
  });

  it('counts narrowing the projects as taking something away', () => {
    expect(comparePermissions(set([], true), set([], false))).toMatchObject({ changed: true, takesAway: true });
    expect(comparePermissions(set([], false), set([], true))).toMatchObject({ changed: true, takesAway: false });
  });
});

describe('the one rule', () => {
  const held = { permissions: ['fuel.view'], allProjects: false };

  it('denies everything that is not ticked', () => {
    expect(allows(held, 'fuel.view', null)).toBe(true);
    for (const key of PERMISSION_KEYS.filter((key) => key !== 'fuel.view')) expect(allows(held, key, null), key).toBe(false);
    expect(allows({ permissions: ['accounts.manage'], allProjects: true }, 'accounts.manage', null)).toBe(false);
  });

  it('shows nothing that belongs to a project without all projects', () => {
    expect(allows(held, 'fuel.view', 'project-1')).toBe(false);
    expect(allows({ ...held, allProjects: true }, 'fuel.view', 'project-1')).toBe(true);
    expect(allows({ ...held, allProjects: true }, 'fuel.record_fill', 'project-1')).toBe(false);
  });
});
