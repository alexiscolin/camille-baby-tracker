import { afterEach, describe, expect, it, vi } from 'vitest';
import { revealDelta, scrollIntoArea } from './scroll-into-area';

/** An element whose box on screen is `top`–`bottom` (jsdom lays nothing out). */
function boxed(top: number, bottom: number): HTMLElement {
  const el = document.createElement('div');
  el.getBoundingClientRect = () => ({ top, bottom, height: bottom - top, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) });
  return el;
}

describe('scrollIntoArea', () => {
  const scrollBy = vi.fn();
  // The scroll area of a sheet whose visible part runs from 100 to 700.
  const area = () => {
    const el = boxed(100, 700);
    el.scrollBy = scrollBy as unknown as HTMLElement['scrollBy'];
    return el;
  };

  afterEach(() => {
    scrollBy.mockReset();
    vi.unstubAllGlobals();
  });

  it('should leave a card already in view where it is', () => {
    scrollIntoArea(boxed(200, 400), area(), 'nearest');
    expect(scrollBy).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });

  it('should lift a card cut by the bottom until it clears the edge by 16 px', () => {
    scrollIntoArea(boxed(600, 800), area(), 'nearest');
    expect(scrollBy).toHaveBeenCalledWith({ top: 116, behavior: 'auto' });
  });

  it('should bring down a card cut by the top until it clears the edge by 16 px', () => {
    scrollIntoArea(boxed(50, 250), area(), 'nearest');
    expect(scrollBy).toHaveBeenCalledWith({ top: -66, behavior: 'auto' });
  });

  // Its header first: what the parent reads, and taps to close it.
  it('should align a card taller than the area by its top', () => {
    scrollIntoArea(boxed(500, 1300), area(), 'nearest');
    expect(scrollBy).toHaveBeenCalledWith({ top: 384, behavior: 'auto' });
  });

  it('should centre a card in the area', () => {
    scrollIntoArea(boxed(800, 900), area(), 'center');
    expect(scrollBy).toHaveBeenCalledWith({ top: 450, behavior: 'auto' });
  });

  // The content moves under the finger: what lands there is held a moment (see holdTaps).
  describe('the hold on its taps', () => {
    /** The area scrolled `top` down its content `height` tall, `client` of it in view. */
    const scrolled = (top: number, client = 600, height = 2000) => {
      const el = area();
      el.scrollTop = top;
      Object.defineProperty(el, 'clientHeight', { value: client });
      Object.defineProperty(el, 'scrollHeight', { value: height });
      return el;
    };

    it('should hold the area when it moves', () => {
      const el = scrolled(0);
      scrollIntoArea(boxed(600, 800), el, 'nearest');
      expect(el).toHaveAttribute('data-settling');
    });

    it('should not hold an area left where it is', () => {
      const el = scrolled(0);
      scrollIntoArea(boxed(200, 400), el, 'nearest');
      expect(el).not.toHaveAttribute('data-settling');
    });

    // Already at its top, or at its end: asked to go further, nothing moves.
    it('should not hold an area that cannot go further', () => {
      const top = scrolled(0);
      scrollIntoArea(boxed(50, 250), top, 'nearest');
      expect(top).not.toHaveAttribute('data-settling');
      const end = scrolled(1400);
      scrollIntoArea(boxed(600, 800), end, 'nearest');
      expect(end).not.toHaveAttribute('data-settling');
    });
  });

  // A glide still running past the hold carried what lay between under the finger: every reveal
  // jumps, so the hold runs from where it stopped.
  it('should jump, never glide, whatever the system asks', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    scrollIntoArea(boxed(600, 800), area(), 'nearest');
    expect(scrollBy).toHaveBeenCalledWith({ top: 116, behavior: 'auto' });
  });
});

describe('revealDelta', () => {
  const rect = (top: number, bottom: number) => boxed(top, bottom).getBoundingClientRect();
  // The area shows 100 to 700: 116 to 684 clear of its edges.
  const box = rect(100, 700);

  it('should not move for a part in view already', () => {
    expect(revealDelta(rect(300, 400), rect(200, 240), box)).toBe(0);
  });

  it('should bring a part cut by the bottom into view, only as far as needed', () => {
    expect(revealDelta(rect(600, 720), rect(400, 440), box)).toBe(36);
  });

  // The food's name stays on screen: what is still cut below, the parent scrolls to.
  it('should stop where the header would leave the view, the part left cut', () => {
    expect(revealDelta(rect(650, 900), rect(200, 240), box)).toBe(84);
  });

  it('should not move a header already at the top', () => {
    expect(revealDelta(rect(650, 900), rect(110, 150), box)).toBe(0);
  });
});
