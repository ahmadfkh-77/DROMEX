/** DEC-585. A record of a sub-project is saved as "Main project · Location"; a list never shows a location alone. */
export const PLACE_SEPARATOR = ' · ';

export function placeName(mainName: string, subName: string): string {
  return `${mainName}${PLACE_SEPARATOR}${subName}`;
}

/** The two printed lines of a receipt or Delivery Authorization. Records without a sub-project print as before. */
export function printedProject(record: { projectName?: string | null; subProjectName?: string | null }): { project: string | null; location: string | null } {
  const name = record.projectName ?? null, location = record.subProjectName ?? null;
  if (!name || !location) return { project: name, location: null };
  const suffix = `${PLACE_SEPARATOR}${location}`;
  return { project: name.endsWith(suffix) ? name.slice(0, -suffix.length) : name, location };
}
