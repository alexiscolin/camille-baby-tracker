/**
 * How long content the form moved by script takes no tap. A pick closes the food list and scrolls
 * to its row, line or question; opening a card scrolls its bottom into view: the second tap of a
 * double tap, 150 to 350 ms after the first, lands on whatever moved under the finger.
 */
export const SETTLE_MS = 400;

/**
 * How long the meal takes no tap after what makes the entries below slide up under the finger: a
 * removal, or an answer whose card closes into a bar. The next entry's own Remove comes up in the
 * same corner, where a re-tap at 520 or 650 ms took it too. A deliberate tap on what came up takes
 * 600 ms or more (see, then aim): 700 ms costs it nothing. The panel under Photo and Dictate changing
 * (results landing where Cancel was, an error, a panel closing) moves the meal below it the same way.
 */
export const SLIDE_UP_MS = 700;

/** The holds still running on an area: the last one to end lets it go. */
const pending = new WeakMap<HTMLElement, number>();

/**
 * Holds every tap on what `area` holds for `ms` from now, through `data-settling`: the form's
 * stylesheet lets those taps fall through to nothing (.scrollArea[data-settling] > *), the area itself
 * still taking a drag to scroll. The keyboard, which nothing moves under, is never held. Holds
 * overlap: the area is let go when the last one ends, so a shorter hold started meanwhile (a scroll
 * a removal's focus move fired) never cuts a longer one short.
 */
export function holdTaps(area: HTMLElement, ms: number = SETTLE_MS): void {
  area.setAttribute('data-settling', '');
  pending.set(area, (pending.get(area) ?? 0) + 1);
  window.setTimeout(() => {
    const left = (pending.get(area) ?? 1) - 1;
    if (left > 0) {
      pending.set(area, left);
      return;
    }
    pending.delete(area);
    area.removeAttribute('data-settling');
  }, ms);
}
