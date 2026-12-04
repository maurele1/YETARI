import { localClock } from '../rules/rule-values';

export interface HoursRow {
  weekday: number;
  opens: string;
  closes: string;
}

export interface ExceptionRow {
  date: string;
  closed: boolean;
  opens: string | null;
  closes: string | null;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAYS_PER_WEEK = 7; // not-a-rule: calendar
const MINUTES_PER_HOUR = 60; // not-a-rule: calendar
const DAY_MS = 86_400_000; // not-a-rule: calendar

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h as number) * MINUTES_PER_HOUR + (m as number);
};

export const isHhmm = (s: unknown): s is string => typeof s === 'string' && HHMM.test(s);
export const isLocalDate = (s: unknown): s is string => typeof s === 'string' && DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** Local calendar date "YYYY-MM-DD" in a time zone. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

function inWindow(minutes: number, opens: string, closes: string): 'today' | 'overnightTail' | null {
  const start = toMinutes(opens);
  const end = toMinutes(closes);
  if (start < end) return minutes >= start && minutes < end ? 'today' : null;
  // Overnight (e.g. 18:00 → 02:00): open after `opens` today; the early part belongs to the previous day.
  if (minutes >= start) return 'today';
  if (minutes < end) return 'overnightTail';
  return null;
}

/**
 * Whether a store is open at `at` (§16.3): weekly hours in local time, holiday
 * or exceptional hours for the local date replacing the weekly ones. Overnight
 * ranges (closes < opens) continue after midnight.
 */
export function isOpenAt(hours: readonly HoursRow[], exceptions: readonly ExceptionRow[], at: Date, timeZone: string): boolean {
  const { weekday, minutes } = localClock(at, timeZone);
  const today = localDate(at, timeZone);
  const yesterday = localDate(new Date(at.getTime() - DAY_MS), timeZone);
  const previousWeekday = weekday === 1 ? DAYS_PER_WEEK : weekday - 1;

  const rangesFor = (date: string, wd: number): Array<{ opens: string; closes: string }> => {
    const ex = exceptions.find((e) => e.date === date);
    if (ex) return ex.closed || !ex.opens || !ex.closes ? [] : [{ opens: ex.opens, closes: ex.closes }];
    return hours.filter((h) => h.weekday === wd);
  };

  if (rangesFor(today, weekday).some((r) => inWindow(minutes, r.opens, r.closes) === 'today')) return true;
  // Tail of yesterday's overnight range.
  return rangesFor(yesterday, previousWeekday).some((r) => toMinutes(r.closes) < toMinutes(r.opens) && minutes < toMinutes(r.closes));
}
