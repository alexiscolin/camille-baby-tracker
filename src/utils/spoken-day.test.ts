import { describe, it, expect } from 'vitest';
import { resolveSpokenDay } from './spoken-day';

const NOW = new Date(2026, 11, 3, 9, 0); // Thursday
type Said = Parameters<typeof resolveSpokenDay>[0];
const none: Said = { daysAgo: null, weekday: null, dayOfMonth: null, month: null, dayVague: false };
const day = (said: Partial<Said>) => resolveSpokenDay({ ...none, ...said }, NOW);

describe('resolveSpokenDay', () => {
  it('should subtract daysAgo from now', () => {
    expect(day({ daysAgo: 2 })).toBe('2026-12-01');
    expect(day({ daysAgo: 0 })).toBe('2026-12-03');
  });
  it('should take the most recent occurrence of a weekday, today included', () => {
    expect(day({ weekday: 'wednesday' })).toBe('2026-12-02');
    expect(day({ weekday: 'thursday' })).toBe('2026-12-03');
    expect(day({ weekday: 'friday' })).toBe('2026-11-27');
  });
  it('should resolve a day of month in the current month, else the previous one', () => {
    expect(day({ dayOfMonth: 2 })).toBe('2026-12-02');
    expect(day({ dayOfMonth: 3 })).toBe('2026-12-03');
    expect(day({ dayOfMonth: 5 })).toBe('2026-11-05');
  });
  it('should go back a year when the said month and day are still ahead', () => {
    expect(day({ dayOfMonth: 25, month: 12 })).toBe('2025-12-25');
    expect(day({ dayOfMonth: 25, month: 11 })).toBe('2026-11-25');
  });
  it('should be unclear for an impossible date', () => {
    expect(day({ dayOfMonth: 31, month: 11 })).toBe('unclear');
    expect(day({ dayOfMonth: 31 })).toBe('unclear'); // Nov 31 after the one-month step back
    expect(day({ dayOfMonth: 30, month: 2 })).toBe('unclear');
  });
  it('should accept fields that agree', () => {
    expect(day({ weekday: 'wednesday', dayOfMonth: 2, month: 12 })).toBe('2026-12-02');
  });
  it('should be unclear when fields disagree', () => {
    expect(day({ weekday: 'monday', dayOfMonth: 2 })).toBe('unclear');
  });
  it('should return null when no day was said', () => {
    expect(day({})).toBeNull();
  });
  it('should be unclear when the day is vague', () => {
    expect(day({ dayVague: true })).toBe('unclear');
    expect(day({ dayVague: true, daysAgo: 1 })).toBe('unclear');
  });
});
