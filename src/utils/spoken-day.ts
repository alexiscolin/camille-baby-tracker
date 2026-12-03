import { format, subDays, subMonths, subYears, startOfDay, isAfter } from 'date-fns';
import type { VoiceMealResponse, Weekday } from '../types/voice-meal';

type SpokenDay = Pick<VoiceMealResponse, 'daysAgo' | 'weekday' | 'dayOfMonth' | 'month' | 'dayVague'>;

/** Index matches Date#getDay (Sunday = 0). */
const WEEKDAY_INDEX: Record<Weekday, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};

const toKey = (d: Date) => format(d, 'yyyy-MM-dd');

/** A date built from parts that rolled over (31 Feb becomes 3 Mar) is not a real date. */
function realDate(year: number, monthIndex: number, dayOfMonth: number): Date | null {
  const d = new Date(year, monthIndex, dayOfMonth);
  return d.getMonth() === monthIndex && d.getDate() === dayOfMonth ? d : null;
}

function fromWeekday(weekday: Weekday, today: Date): string {
  const back = (today.getDay() - WEEKDAY_INDEX[weekday] + 7) % 7;
  return toKey(subDays(today, back));
}

/** The most recent such date not after today, or null when it does not exist. */
function fromDayOfMonth(dayOfMonth: number, month: number | null, today: Date): string | null {
  const monthIndex = month === null ? today.getMonth() : month - 1;
  const first = realDate(today.getFullYear(), monthIndex, dayOfMonth);
  if (!first) return null;
  if (!isAfter(first, today)) return toKey(first);
  const earlier = month === null ? subMonths(first, 1) : subYears(first, 1);
  // Moving back must land on the same day number (31 Dec -> 31 Nov is not a date).
  return earlier.getDate() === dayOfMonth ? toKey(earlier) : null;
}

/**
 * Computes the spoken day on the device (the model never does).
 * `yyyy-MM-dd` in local time, 'unclear' when vague, impossible or contradictory,
 * null when no day was said.
 */
export function resolveSpokenDay(said: SpokenDay, now: Date): string | 'unclear' | null {
  if (said.dayVague) return 'unclear';
  const today = startOfDay(now);
  const candidates: (string | null)[] = [];
  if (said.daysAgo !== null) candidates.push(toKey(subDays(today, said.daysAgo)));
  if (said.weekday !== null) candidates.push(fromWeekday(said.weekday, today));
  if (said.dayOfMonth !== null) candidates.push(fromDayOfMonth(said.dayOfMonth, said.month, today));
  if (candidates.length === 0) return null;
  const [first] = candidates;
  return first !== null && candidates.every((c) => c === first) ? first : 'unclear';
}
