/**
 * Which backups are kept (DEC-720): all of the last two days, the last one of
 * each of 30 days, and the last one of each of 12 months. Days and months are
 * those of UTC. The laptop does the same with its own
 * (`web/vps/laptop/DROMEX-Backups.ps1`).
 */

const ALL_FOR = 2 * 24 * 60 * 60 * 1000;
const DAYS = 30;
const MONTHS = 12;

const NAME = /^dromex-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.backup$/;

/** dromex-20261227T103005Z.backup */
export const nameOfBackup = (madeAt: Date) => `dromex-${madeAt.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z.backup`;

/** Null for a file that is no backup of the server. */
export function momentOf(name: string): Date | null {
  const parts = NAME.exec(name)?.slice(1);
  if (parts === undefined) return null;
  const [year, month, day, hour, minute, second] = parts;
  const moment = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
  return Number.isNaN(moment.getTime()) || nameOfBackup(moment) !== name ? null : moment;
}

/** Newest first. Leaves out everything that is no backup. */
export const newestFirst = (names: readonly string[]) => names.filter((name) => momentOf(name) !== null).sort().reverse();

/**
 * The time is taken from the newest backup and not from the clock, and only
 * days that have a backup count. So a long pause, or a clock that is wrong,
 * never empties the folder.
 */
export function backupsToDelete(names: readonly string[]): string[] {
  const backups = newestFirst(names);
  if (backups.length === 0) return [];
  const newest = momentOf(backups[0]!)!.getTime();
  const days = new Set<string>();
  const months = new Set<string>();
  const firstOf = (seen: Set<string>, what: string, most: number) => {
    if (seen.has(what)) return false;
    seen.add(what);
    return seen.size <= most;
  };
  return backups.filter((name) => {
    const ofDay = firstOf(days, name.slice(7, 15), DAYS);
    const ofMonth = firstOf(months, name.slice(7, 13), MONTHS);
    return !ofDay && !ofMonth && newest - momentOf(name)!.getTime() > ALL_FOR;
  });
}
