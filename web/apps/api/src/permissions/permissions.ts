import type { Pool } from 'pg';

import { PERMISSION_KEYS } from './catalogue.ts';

/**
 * What a person may do (DEC-707, DEC-716 (3)): exactly the ticked list, and
 * nothing else. Deny by default. No app asks yet; every one that does must ask
 * {@link createPermissionCheck}, so there is one answer.
 */

export interface PermissionSet {
  /** Catalogue keys, in catalogue order. */
  permissions: string[];
  /** Until the server has a project list, a person has all projects or none (DEC-716 (5)). */
  allProjects: boolean;
}

export type PermissionError = 'unknown' | 'needs_view' | 'needs_see_prices';

const KNOWN = new Set(PERMISSION_KEYS);

/** The list as stored (catalogue order, no repeats), or why it is refused. Never throws. */
export function readPermissions(value: unknown): { ok: true; permissions: string[] } | { ok: false; error: PermissionError } {
  if (!Array.isArray(value) || value.length > PERMISSION_KEYS.length) return { ok: false, error: 'unknown' };
  if (value.some((key) => typeof key !== 'string' || !KNOWN.has(key))) return { ok: false, error: 'unknown' };
  const ticked = new Set(value as string[]);
  for (const key of ticked) {
    const [area, action] = key.split('.') as [string, string];
    if (!ticked.has(`${area}.view`)) return { ok: false, error: 'needs_view' };
    if (action === 'change_prices' && !ticked.has(`${area}.see_prices`)) return { ok: false, error: 'needs_see_prices' };
  }
  return { ok: true, permissions: PERMISSION_KEYS.filter((key) => ticked.has(key)) };
}

/** What a save adds and takes away. Narrowing projects takes something away too. */
export function comparePermissions(before: PermissionSet, after: PermissionSet) {
  const had = new Set(before.permissions);
  const has = new Set(after.permissions);
  const added = after.permissions.filter((key) => !had.has(key));
  const removed = before.permissions.filter((key) => !has.has(key));
  return {
    added,
    removed,
    changed: added.length > 0 || removed.length > 0 || before.allProjects !== after.allProjects,
    /** Ends the person's sessions (DEC-427). */
    takesAway: removed.length > 0 || (before.allProjects && !after.allProjects),
  };
}

/**
 * The one rule. `projectId` is the project the thing belongs to, or `null`
 * when it belongs to none.
 */
export function allows(set: PermissionSet, key: string, projectId: string | null): boolean {
  if (!KNOWN.has(key) || !set.permissions.includes(key)) return false;
  return projectId === null || set.allProjects;
}

/** Whether this person may do this now. Only an active, MFA-complete created person can. */
export function createPermissionCheck(pool: Pool) {
  return async function may(userId: string, key: string, projectId: string | null): Promise<boolean> {
    const { rows } = await pool.query<{ permissions: string[]; all_projects: boolean }>(
      `SELECT s.permissions, s.all_projects
         FROM dromex_person_permission_set s
         JOIN dromex_principal p ON p.user_id = s.user_id
        WHERE s.user_id = $1 AND p.status = 'active' AND p.mfa_completed_at IS NOT NULL`,
      [userId],
    );
    const row = rows[0];
    return row !== undefined && allows({ permissions: row.permissions, allProjects: row.all_projects }, key, projectId);
  };
}
