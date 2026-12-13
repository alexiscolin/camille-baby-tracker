import type { MouseEvent } from 'react';

/**
 * For a button that answers while an amount typed in its own picker or question (its scope, the
 * nearest `data-focus-scope`) may be pending: pressing it must not take focus from that field.
 * Leaving the field records the typed number, and an iPhone never focuses a tapped button, so the
 * answer could take the tapped button away before its tap lands. The tap decides alone. A field
 * outside the scope (another row's) is not this tap's to decide: it is left as any tap leaves it,
 * recording its amount first. Keyboard focus is unaffected.
 */
export const keepFocus = (e: MouseEvent<Element>): void => {
  if (e.currentTarget.closest('[data-focus-scope]')?.contains(document.activeElement)) e.preventDefault();
};
