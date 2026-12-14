import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SLIDE_UP_MS, holdTaps, SETTLE_MS } from './hold-taps';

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

  // A removal, or a card closing into a bar: the next entry's Remove slides up under the finger. A
  // deliberate tap on what came up takes 600 ms or more (see, then aim): 700 ms costs it nothing.
  it('should hold for 700 ms after the entries below slide up, then let go', () => {
    const area = document.createElement('div');
    holdTaps(area, SLIDE_UP_MS);
    expect(SLIDE_UP_MS).toBe(700);
    vi.advanceTimersByTime(699);
    expect(area).toHaveAttribute('data-settling');
    vi.advanceTimersByTime(1);
    expect(area).not.toHaveAttribute('data-settling');
  });

  // A shorter hold started meanwhile (a scroll a focus move fired) ends first.
  it('should never cut a longer hold short', () => {
    const area = document.createElement('div');
    holdTaps(area, SLIDE_UP_MS);
    vi.advanceTimersByTime(200);
    holdTaps(area);
    vi.advanceTimersByTime(499);
    expect(area).toHaveAttribute('data-settling');
    vi.advanceTimersByTime(1);
    expect(area).not.toHaveAttribute('data-settling');
  });

  // Whichever hold ends last ends it, the longer one's or a later move's.
  it('should hold until the latest end', () => {
    const area = document.createElement('div');
    holdTaps(area, SLIDE_UP_MS);
    vi.advanceTimersByTime(500);
    holdTaps(area);
    vi.advanceTimersByTime(399);
    expect(area).toHaveAttribute('data-settling');
    vi.advanceTimersByTime(1);
    expect(area).not.toHaveAttribute('data-settling');
  });
});
