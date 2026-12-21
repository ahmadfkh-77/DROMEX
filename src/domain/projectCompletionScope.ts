import { fileSafeName } from './projectPlace';

/** Step D (completed whole-project PDF). Which places a whole-project Completed Project PDF prints, and in what order. */
export type CompletionPlaces = {
  /** Project ids in print order: locations by name, the main project's own records last (only when it holds records). */
  order: string[];
  labelOf: (projectId: string) => string;
};

type StatusRow = { name: string; status: 'active' | 'completed' };

/**
 * The whole-project PDF is offered once the main project and every location are completed. `waiting` names what is still
 * active (locations by name, the main project as "the main project") so the screen can say why the button is disabled.
 */
export function completionReadiness(main: StatusRow, locations: readonly StatusRow[]): { ready: boolean; waiting: string[] } {
  const waiting = [...locations.filter((value) => value.status !== 'completed').map((value) => value.name), ...(main.status !== 'completed' ? ['the main project'] : [])];
  return { ready: waiting.length === 0, waiting };
}

export function completionNotReadyText(waiting: readonly string[]): string {
  if (!waiting.length) return '';
  const list = waiting.length === 1 ? waiting[0] : `${waiting.slice(0, -1).join(', ')} and ${waiting[waiting.length - 1]}`;
  return `Not ready: ${list} ${waiting.length === 1 ? 'is' : 'are'} still active. Complete ${waiting.length === 1 ? 'it' : 'them'} first, or open a completed location on its own.`;
}

/** Print order of the places of a whole project: locations by name (as given), then the main project when it has records. */
export function completionPlaces(mainId: string, mainOwnLabel: string, locations: readonly { id: string; name: string }[], mainHasRecords: boolean): CompletionPlaces {
  const names = new Map(locations.map((value) => [value.id, value.name] as const));
  return { order: [...locations.map((value) => value.id), ...(mainHasRecords ? [mainId] : [])], labelOf: (id) => (id === mainId ? mainOwnLabel : names.get(id) ?? '') };
}

/**
 * File name of a completed-project PDF. A project without locations keeps `Completed-Project-<name>.pdf`; a whole project is
 * `DROMEX-Full-Project-Report-<Main>.pdf` and one location `DROMEX-Full-Project-Report-<Main>-<Location>.pdf`.
 */
export function completionFileName(project: { name: string }, nesting: { kind: 'plain' } | { kind: 'whole' } | { kind: 'location'; mainName: string }): string {
  if (nesting.kind === 'plain') return `Completed-Project-${project.name.replace(/[^a-z0-9]+/gi, '-')}.pdf`;
  if (nesting.kind === 'whole') return `DROMEX-Full-Project-Report-${fileSafeName(project.name)}.pdf`;
  return `DROMEX-Full-Project-Report-${fileSafeName(nesting.mainName)}-${fileSafeName(project.name)}.pdf`;
}
