/** The system's « reduce motion » setting: a jump instead of a glide, no flash. */
export const prefersReducedMotion = (): boolean =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
