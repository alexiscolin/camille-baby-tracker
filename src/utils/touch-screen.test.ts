import { afterEach, describe, expect, it, vi } from 'vitest';
import { touchScreen } from './touch-screen';

const pointer = (coarse: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: coarse && query === '(pointer: coarse)' }));

describe('touchScreen', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should tell a finger from a mouse', () => {
    pointer(true);
    expect(touchScreen()).toBe(true);
    pointer(false);
    expect(touchScreen()).toBe(false);
  });

  // jsdom has no matchMedia: nothing to read is a mouse and a keyboard.
  it('should be false where the pointer cannot be read', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(touchScreen()).toBe(false);
  });
});
