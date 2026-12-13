import { prefersReducedMotion } from './reduced-motion';

/** How long a ring lasts: the scroll settling, then its pulse; or held still. */
const RING_MS = 900;
const STILL_RING_MS = 1000;

/**
 * Rings `el` once, so the parent sees where a tap went: `data-pulse`, which the form's CSS draws as
 * a ring pulsing once the scroll has settled, or held still when the system asks for less motion (a
 * colour is not motion). A timer takes it away, as no animationend fires for a ring held still. A
 * ring already showing is left to end: a second tap during it changes nothing.
 */
export function ring(el: HTMLElement): void {
  if (el.hasAttribute('data-pulse')) return;
  const still = prefersReducedMotion();
  el.setAttribute('data-pulse', still ? 'still' : '');
  setTimeout(() => el.removeAttribute('data-pulse'), still ? STILL_RING_MS : RING_MS);
}
