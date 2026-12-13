/** Elements being focused by focusQuietly, for as long as their focus events run. */
const quiet = new WeakSet<Element>();

/**
 * Focuses `el` from script, without scrolling: a field that opens something when the user focuses
 * it (a suggestion list) can tell this focus apart (focusedQuietly) and leave it closed.
 */
export function focusQuietly(el: HTMLElement) {
  quiet.add(el);
  try {
    el.focus({ preventScroll: true });
  } finally {
    quiet.delete(el);
  }
}

/** Whether `el` is being focused by focusQuietly, rather than by the user. Read in its focus handler. */
export const focusedQuietly = (el: Element): boolean => quiet.has(el);
