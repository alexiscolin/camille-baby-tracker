import { describe, it, expect } from 'vitest';
import { fitsFood } from './voice-meal-amount';

describe('fitsFood', () => {
  it('should count pieces of a product read from its label: the amount is asked, not refused', () => {
    expect(fitsFood('piece', { fromLabel: true })).toBe(true);
  });

  it('should still refuse pieces of a seed food without a piece weight', () => {
    expect(fitsFood('piece', { seed: true })).toBe(false);
  });
});
