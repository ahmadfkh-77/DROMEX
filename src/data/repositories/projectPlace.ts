import type { SQLiteDatabase } from 'expo-sqlite';

import { familyIdOfKey } from '../../domain/companyTotals';
import { placeName, type ProjectFamily } from '../../domain/projectPlace';

/**
 * DEC-585. SQL for the name to show for a row of `projects` aliased `alias`: "Main · Location" for a sub-project,
 * the plain name otherwise. NULL when the alias is an unmatched LEFT JOIN, like `alias.name`.
 */
export const projectNameSql = (alias: string) =>
  `CASE WHEN ${alias}.parent_project_id IS NULL THEN ${alias}.name ELSE (SELECT m.name FROM projects m WHERE m.id = ${alias}.parent_project_id) || ' · ' || ${alias}.name END`;

export type RecordProject = { projectName: string; subProjectName: string | null };

/**
 * DEC-585. The project a record is being saved on. A project with sub-projects takes no new record itself: the
 * sub-project must be named. A record already saved on the main project (General) may keep it when corrected,
 * so pass its stored id as `previousProjectId`.
 */
export async function resolveRecordProject(db: SQLiteDatabase, projectId: string, previousProjectId?: string | null): Promise<RecordProject> {
  const row = await db.getFirstAsync<{ name: string; main_name: string | null; subs: number }>(
    `SELECT p.name, m.name main_name, EXISTS(SELECT 1 FROM projects s WHERE s.parent_project_id = p.id AND s.is_archived = 0) subs
     FROM projects p LEFT JOIN projects m ON m.id = p.parent_project_id WHERE p.id = ?`, projectId);
  if (!row) throw new Error('Project was not found.');
  if (row.subs && projectId !== previousProjectId) throw new Error(`Choose the sub-project of "${row.name}".`);
  return row.main_name == null ? { projectName: row.name, subProjectName: null } : { projectName: placeName(row.main_name, row.name), subProjectName: row.name };
}

/** 'own' = the project's own records only (today's behaviour); 'family' = R1, the main project and its locations. */
export type ProjectScope = 'own' | 'family';

/**
 * Step D, R1. The condition on `column` (a record's project_id) for a project's records. 'family' keeps the project itself
 * and its non-archived sub-projects: one IN over `projects`, never a JOIN that can repeat a record and never a name match.
 * A sub-project has no children, so its family is itself. Bind `params` in place of the condition's placeholders.
 */
export function projectScopeSql(column: string, projectId: string, scope: ProjectScope = 'family'): { sql: string; params: string[] } {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/.test(column)) throw new Error('Invalid column name.');
  return scope === 'own'
    ? { sql: `${column} = ?`, params: [projectId] }
    : { sql: `${column} IN (SELECT id FROM projects WHERE id = ? OR (parent_project_id = ? AND is_archived = 0))`, params: [projectId, projectId] };
}

/**
 * Step D (D4). The condition on `column` for a totals project key: one project (`= ?`, as before), or a whole project's family
 * (`familyProjectKey` in domain/companyTotals.ts), through projectScopeSql. Pushes its parameters onto `params`.
 */
export function projectKeyCondition(column: string, projectKey: string, params: unknown[]): string {
  const main = familyIdOfKey(projectKey);
  const condition = projectScopeSql(column, main ?? projectKey, main ? 'family' : 'own');
  params.push(...condition.params);
  return condition.sql;
}

/**
 * Step D, R1. The family of `projectId`. Opened on a main project with sub-projects: the main project and its non-archived
 * locations in project order (name, then creation). Opened on a sub-project or a project without sub-projects: itself only,
 * named as lists show it ("Main · Sub" for a sub-project).
 */
export async function projectFamily(db: SQLiteDatabase, projectId: string): Promise<ProjectFamily> {
  const row = await db.getFirstAsync<{ id: string; name: string }>(`SELECT p.id, ${projectNameSql('p')} name FROM projects p WHERE p.id = ?`, projectId);
  if (!row) throw new Error('Project was not found.');
  const locations = await db.getAllAsync<{ id: string; name: string }>(
    'SELECT id, name FROM projects WHERE parent_project_id = ? AND is_archived = 0 ORDER BY name COLLATE NOCASE, rowid', projectId);
  return { main: { id: row.id, name: row.name }, locations: locations.map(location => ({ id: location.id, name: location.name })), isWhole: locations.length > 0 };
}
