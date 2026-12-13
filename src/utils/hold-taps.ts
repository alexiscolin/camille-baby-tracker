/**
 * How long content the form moved by script takes no tap. A pick closes the food list and scrolls
 * to its row, line or question; opening a card scrolls its bottom into view: the second tap of a
 * double tap, 150 to 350 ms after the first, lands on whatever moved under the finger.
 */
export const SETTLE_MS = 400;

const timers = new WeakMap<HTMLElement, number>();

/**
 * Holds every tap on what `area` holds for SETTLE_MS from now, through `data-settling`: the form's
 * stylesheet lets those taps fall through to nothing (.scrollArea[data-settling] > *), the area itself
 * still taking a drag to scroll. The keyboard, which nothing moves under, is never held.
 */
export function holdTaps(area: HTMLElement): void {
  area.setAttribute('data-settling', '');
  window.clearTimeout(timers.get(area));
  timers.set(area, window.setTimeout(() => {
    timers.delete(area);
    area.removeAttribute('data-settling');
  }, SETTLE_MS));
}
