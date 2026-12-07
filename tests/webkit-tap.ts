// Test-only: jsdom and user-event focus a pressed button the way Chrome does. WebKit never does.
import { act, fireEvent } from '@testing-library/react';

/**
 * A tap as WebKit (Safari, and every browser on an iPhone) performs it: the tapped button never
 * takes focus, and unless its mousedown default is prevented, the focused field loses focus to
 * nothing (focusout with no relatedTarget) before the click is dispatched.
 */
export function webkitTap(button: HTMLElement): void {
  if (fireEvent.mouseDown(button)) {
    const active = document.activeElement;
    if (active instanceof HTMLElement) act(() => active.blur());
  }
  fireEvent.mouseUp(button);
  fireEvent.click(button);
}
