import type { SQLiteDatabase } from 'expo-sqlite';

import { placeName } from '../../domain/projectPlace';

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
