import { afterEach, describe, expect, it, vi } from 'vitest';
import { scrollIntoArea } from './scroll-into-area';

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
    expect(scrollBy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('should lift a card cut by the bottom until it clears the edge by 16 px', () => {
    scrollIntoArea(boxed(600, 800), area(), 'nearest');
    expect(scrollBy).toHaveBeenCalledWith({ top: 116, behavior: 'smooth' });
  });

  it('should bring down a card cut by the top until it clears the edge by 16 px', () => {
    scrollIntoArea(boxed(50, 250), area(), 'nearest');
    expect(scrollBy).toHaveBeenCalledWith({ top: -66, behavior: 'smooth' });
  });

  // Its header first: what the parent reads, and taps to close it.
  it('should align a card taller than the area by its top', () => {
    scrollIntoArea(boxed(500, 1300), area(), 'nearest');
    expect(scrollBy).toHaveBeenCalledWith({ top: 384, behavior: 'smooth' });
  });

  it('should centre a card in the area', () => {
    scrollIntoArea(boxed(800, 900), area(), 'center');
    expect(scrollBy).toHaveBeenCalledWith({ top: 450, behavior: 'smooth' });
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

  it('should jump when the system asks for less motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }));
    scrollIntoArea(boxed(600, 800), area(), 'nearest');
    expect(scrollBy).toHaveBeenCalledWith({ top: 116, behavior: 'auto' });
  });
});
