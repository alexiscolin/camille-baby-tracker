import { describe, it, expect } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { triedDates } from './tried-dates';

const day = (d: number) => Timestamp.fromDate(new Date(2026, 2, d, 12, 0));

describe('triedDates', () => {
  it('should set both dates when the food has none', () => {
    expect(triedDates({}, day(21))).toEqual({ firstTriedAt: day(21), lastTriedAt: day(21) });
  });

  it('should write nothing for a meal between the stored dates', () => {
    expect(triedDates({ firstTriedAt: day(21), lastTriedAt: day(26) }, day(23))).toEqual({});
  });

  it('should move only lastTriedAt forward for a later meal', () => {
    expect(triedDates({ firstTriedAt: day(21), lastTriedAt: day(26) }, day(28))).toEqual({ lastTriedAt: day(28) });
  });

  it('should move only firstTriedAt back for an earlier meal', () => {
    expect(triedDates({ firstTriedAt: day(21), lastTriedAt: day(26) }, day(19))).toEqual({ firstTriedAt: day(19) });
  });

  it('should fill a missing lastTriedAt from the stored firstTriedAt when the meal is earlier', () => {
    expect(triedDates({ firstTriedAt: day(26) }, day(21))).toEqual({ firstTriedAt: day(21), lastTriedAt: day(26) });
  });

  it('should set a missing lastTriedAt for a later meal', () => {
    expect(triedDates({ firstTriedAt: day(21) }, day(28))).toEqual({ lastTriedAt: day(28) });
  });

  it('should write nothing for a meal on the stored dates', () => {
    expect(triedDates({ firstTriedAt: day(21), lastTriedAt: day(26) }, day(26))).toEqual({});
  });

  it('should write nothing for a meal on the stored firstTriedAt when lastTriedAt is missing', () => {
    expect(triedDates({ firstTriedAt: day(21) }, day(21))).toEqual({});
  });
});
