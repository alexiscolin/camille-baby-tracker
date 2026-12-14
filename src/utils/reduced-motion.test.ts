import { afterEach, describe, expect, it, vi } from 'vitest';
import { prefersReducedMotion } from './reduced-motion';

const reducing = (reduce: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query === '(prefers-reduced-motion: reduce)' }));

describe('reduced motion', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should read the system\'s setting', () => {
    reducing(false);
    expect(prefersReducedMotion()).toBe(false);
    reducing(true);
    expect(prefersReducedMotion()).toBe(true);
  });

  // jsdom has no matchMedia: nothing to read is no request for less motion.
  it('should ask for no less motion where the preference cannot be read', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(prefersReducedMotion()).toBe(false);
  });
});
