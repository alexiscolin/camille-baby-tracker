// Test-only: jsdom lays nothing out and has no scrollBy, so a scroll is read from the calls made.

export interface ScrollCall {
  /** The card brought into view: the last element measured before the area scrolled. */
  target: Element | null;
  /** The element scrolled. */
  area: Element;
  options: ScrollToOptions | undefined;
}

/**
 * Records every `scrollBy` on an element, with the card scrollIntoArea measured last (the area
 * first, then the card). `restore` puts jsdom back as it was.
 */
export function watchScrolls(): { calls: ScrollCall[]; restore: () => void } {
  const calls: ScrollCall[] = [];
  const measure = Element.prototype.getBoundingClientRect;
  const measured: Element[] = [];
  Element.prototype.getBoundingClientRect = function (this: Element) {
    measured.push(this);
    return measure.call(this);
  };
  Object.defineProperty(Element.prototype, 'scrollBy', {
    configurable: true,
    value(this: Element, options?: ScrollToOptions) {
      calls.push({ target: measured.at(-1) ?? null, area: this, options });
    },
  });
  return {
    calls,
    restore: () => {
      Element.prototype.getBoundingClientRect = measure;
      Reflect.deleteProperty(Element.prototype, 'scrollBy');
    },
  };
}
