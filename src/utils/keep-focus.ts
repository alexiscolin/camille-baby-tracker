import type { MouseEvent } from 'react';

/**
 * For a button that answers while a typed amount may be pending: pressing it must not take focus
 * from the field. Leaving the field records the typed number, and an iPhone never focuses a tapped
 * button, so the answer could take the tapped button away before its tap lands. The tap decides
 * alone; keyboard focus is unaffected.
 */
export const keepFocus = (e: MouseEvent): void => e.preventDefault();
