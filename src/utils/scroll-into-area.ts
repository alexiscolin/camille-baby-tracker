import { scrollBehavior } from './reduced-motion';
import { holdTaps } from './hold-taps';

/** Room kept between what is brought into view and the area's edges: the fade above Save is this tall. */
const MARGIN_PX = 16;

/**
 * How far an area showing `box` scrolls for `card` to show inside it, clear of its edges, moving it
 * only as far as needed; a card taller than the area by its top (its header).
 */
export function nearestDelta(card: DOMRect, box: DOMRect): number {
  const top = box.top + MARGIN_PX;
  const bottom = box.bottom - MARGIN_PX;
  if (card.top < top || card.height > bottom - top) return card.top - top;
  return card.bottom > bottom ? card.bottom - bottom : 0;
}

/**
 * Scrolls `area` alone so `el` shows inside it, clear of its edges. `nearest` moves it only as far
 * as needed, and aligns a card taller than the area by its top (its header); `center` centres it.
 * Never `scrollIntoView`, which scrolls every ancestor too: in the installed app on iOS it pans the
 * page itself and leaves a gap under the sheet. Smooth, unless the system asks for less motion.
 * When it moves, the area takes no tap for a moment (holdTaps): what lands under the finger is not
 * what the finger was on.
 */
export function scrollIntoArea(el: HTMLElement, area: HTMLElement, block: 'nearest' | 'center'): void {
  const box = area.getBoundingClientRect();
  const card = el.getBoundingClientRect();
  const delta = block === 'center' ? (card.top + card.bottom - box.top - box.bottom) / 2 : nearestDelta(card, box);
  const moves = delta < 0 ? area.scrollTop > 0 : delta > 0 && area.scrollTop + area.clientHeight < area.scrollHeight;
  if (moves) holdTaps(area);
  // jsdom has no scrollBy.
  area.scrollBy?.({ top: delta, behavior: scrollBehavior() });
}
