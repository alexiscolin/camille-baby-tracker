import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdTaps, SETTLE_MS } from './hold-taps';

describe('holdTaps', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('should hold for 400 ms, then let go', () => {
    const area = document.createElement('div');
    holdTaps(area);
    expect(SETTLE_MS).toBe(400);
    vi.advanceTimersByTime(399);
    expect(area).toHaveAttribute('data-settling');
    vi.advanceTimersByTime(1);
    expect(area).not.toHaveAttribute('data-settling');
  });

  // A second move restarts the hold: the content moved again under the finger.
  it('should hold 400 ms from the last move', () => {
    const area = document.createElement('div');
    holdTaps(area);
    vi.advanceTimersByTime(300);
    holdTaps(area);
    vi.advanceTimersByTime(399);
    expect(area).toHaveAttribute('data-settling');
    vi.advanceTimersByTime(1);
    expect(area).not.toHaveAttribute('data-settling');
  });
});
