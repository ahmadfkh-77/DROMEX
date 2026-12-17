import type {CompanyTotalsRecord} from '../data/repositories/CompanyTotalsRepository';
import {unitTotals} from './projectTotalsPdf';

/**
 * Project Totals PDF, day grouping (Owner-approved mockup output/pdf-day-grouping-mockup.html). The loads of a record section
 * are shown under a band per calendar day: the weekday and date, the number of loads and the day total per unit. Units are
 * never added together. Grouping changes only how the rows are laid out; the records, their order and the section total stay
 * as they are. The day is the record's recorded date in the phone's own time zone (the same day the rows already print).
 */
export type DayGroup = {day: string; label: string; records: CompanyTotalsRecord[]; totals: ReturnType<typeof unitTotals>};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (value: number) => String(value).padStart(2, '0');

/** "2026-10-19" for a recorded timestamp, in the phone's time zone; an unreadable value falls back to its first ten characters. */
export function recordDayKey(raw: string): string {
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? raw.slice(0, 10) : `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** "Mon 19 Oct 2026" for a YYYY-MM-DD day key; a key that is not a date is printed as it is. */
export function dayBandLabel(day: string): string {
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  if (!year || !month || !dayOfMonth) return day;
  const date = new Date(year, month - 1, dayOfMonth);
  return `${WEEKDAYS[date.getDay()]} ${dayOfMonth} ${MONTHS[month - 1]} ${year}`;
}

/** The records grouped by day, days oldest first; within a day the records keep the order they were given in. Days with no record do not appear. */
export function groupRecordsByDay(records: readonly CompanyTotalsRecord[]): DayGroup[] {
  const byDay = new Map<string, CompanyTotalsRecord[]>();
  for (const record of records) {
    const day = recordDayKey(record.snapshot.recordedAt);
    const list = byDay.get(day) ?? [];
    list.push(record);
    byDay.set(day, list);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, own]) => ({day, label: dayBandLabel(day), records: own, totals: unitTotals(own)}));
}
