import { describe, expect, it } from 'vitest';
import { foodHint } from './food-hint';

describe('foodHint', () => {
  it('should show the age floor and the note when the baby is under the floor', () => {
    expect(foodHint({ minAgeMonths: 12, note: 'N.' }, 9, false)).toBe('From 12 months. N.');
  });

  it('should show the age floor alone when there is no note', () => {
    expect(foodHint({ minAgeMonths: 12 }, 9, false)).toBe('From 12 months.');
  });

  it('should show nothing once the baby has reached the floor and it is not a first try', () => {
    expect(foodHint({ minAgeMonths: 12, note: 'N.' }, 12, false)).toBeNull();
  });

  it('should show the note alone on a first try once the floor is reached', () => {
    expect(foodHint({ minAgeMonths: 12, note: 'N.' }, 12, true)).toBe('N.');
  });

  it('should show the note on a first try when the age is unknown', () => {
    expect(foodHint({ note: 'N.' }, undefined, true)).toBe('N.');
  });

  it('should show no floor hint when the age is unknown', () => {
    expect(foodHint({ minAgeMonths: 12 }, undefined, false)).toBeNull();
  });

  it('should show nothing for a food without a seed', () => {
    expect(foodHint(undefined, 9, true)).toBeNull();
  });
});
