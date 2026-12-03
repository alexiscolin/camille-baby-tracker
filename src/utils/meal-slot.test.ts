import { describe, it, expect } from 'vitest';
import { slotForTime } from './meal-slot';

describe('slotForTime', () => {
  it.each([
    ['07:30', 'breakfast'],
    ['09:59', 'breakfast'],
    ['10:00', 'lunch'],
    ['13:59', 'lunch'],
    ['14:00', 'snack'],
    ['16:59', 'snack'],
    ['17:00', 'dinner'],
    ['23:30', 'dinner'],
    ['00:30', 'breakfast'],
  ])('should map %s to %s', (time, slot) => {
    expect(slotForTime(time)).toBe(slot);
  });
});
