import { describe, expect, it } from 'vitest';
import tokens from '../index.css?raw';
import amountPicker from './AmountPicker.module.css?raw';
import photoLine from './EventModal/PhotoLineCard.module.css?raw';
import mealFields from './EventModal.module.css?raw';

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(sheet: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`).exec(sheet);
  if (!match) throw new Error(`no rule ${selector}`);
  return match[1];
}

/** A light-theme token's value, from the first `:root` (the dark one comes after, in its media query). */
function lightToken(name: string): string {
  const match = new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(tokens);
  if (!match) throw new Error(`no token ${name}`);
  return match[1];
}

/** WCAG contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// A chosen chip says so by its ring as much as by its fill: the ring must stand out from the fill
// and from the card (3:1, WCAG 1.4.11). --color-meal on --color-meal-bg is 2.1:1 in light theme;
// in dark theme --color-meal-strong is --color-meal, so the dark ring is unchanged.
describe('a selected chip', () => {
  it('should have a light-theme ring of at least 3:1 against its fill and the card', () => {
    const ring = lightToken('--color-meal-strong');
    expect(contrast(ring, lightToken('--color-meal-bg'))).toBeGreaterThanOrEqual(3);
    expect(contrast(ring, lightToken('--color-surface'))).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ['an amount chip', amountPicker, ".chip[aria-pressed='true']"],
    ['a photo line\'s amount chip', photoLine, ".chip[aria-pressed='true']"],
    ['a variant', mealFields, ".variant[aria-pressed='true']"],
  ])('should ring %s in the strong meal green', (_, sheet, selector) => {
    expect(rule(sheet, selector)).toMatch(/box-shadow:\s*inset 0 0 0 2px var\(--color-meal-strong\)/);
  });

  it('should border a photo line\'s chosen Refused in the strong meal green', () => {
    expect(rule(photoLine, ".outcome[aria-pressed='true']")).toMatch(/border-color:\s*var\(--color-meal-strong\)/);
  });
});
