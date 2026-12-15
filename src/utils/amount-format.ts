import type { FoodUnit, MealItem, PieceName } from '../types/food';

const FRACTIONS = [
  { value: 1 / 4, glyph: '¼' },
  { value: 1 / 3, glyph: '⅓' },
  { value: 1 / 2, glyph: '½' },
  { value: 2 / 3, glyph: '⅔' },
  { value: 3 / 4, glyph: '¾' },
] as const;

/** A piece of at least this weight is given in parts (¼ … 2), a lighter one in counts. */
const HEAVY_PIECE_GRAMS = 18;

const FRACTION_CHIPS: readonly number[] = [1 / 4, 1 / 3, 1 / 2, 3 / 4, 1, 2];
const COUNT_CHIPS: readonly number[] = [1 / 2, 1, 2, 3, 4, 5];

/** The quick amounts offered for a unit: parts of a big piece, else counts. */
export function chipsFor(unit: FoodUnit, gramsPerPiece?: number): readonly number[] {
  switch (unit) {
    case 'piece':
      return gramsPerPiece !== undefined && gramsPerPiece >= HEAVY_PIECE_GRAMS ? FRACTION_CHIPS : COUNT_CHIPS;
    case 'tsp':
      return COUNT_CHIPS;
    case 'ml':
      return [50, 100, 150, 200];
    case 'g':
      return [10, 20, 30, 50, 80];
  }
}

/** Whether two quantities are the same amount, ignoring float noise. */
export function sameQuantity(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-9;
}

/** How far a written decimal may be from a fraction to name it: 0.33 and 0.35 are ⅓, 0.4 is not. */
const SNAP_TOLERANCE = 0.02;

/**
 * A fraction written as a decimal (« un tiers d'œuf » → 0.33, « un œuf et un tiers » → 1.33), as the
 * exact one it names: the whole part plus the exact fraction. It then prints ⅓ and its chip is
 * pressed, both of which compare exactly. Any other quantity as it is.
 */
export function snapFraction(quantity: number): number {
  const whole = Math.floor(quantity);
  const fraction = FRACTIONS.find((f) => Math.abs(quantity - whole - f.value) <= SNAP_TOLERANCE);
  return fraction ? whole + fraction.value : quantity;
}

/** A quantity as a parent writes it: « 1½ », « ⅓ », « 0.4 », « 12.35 ». */
export function formatQuantity(quantity: number): string {
  const whole = Math.floor(quantity);
  const remainder = quantity - whole;
  const fraction = FRACTIONS.find((f) => Math.abs(remainder - f.value) <= 0.01);
  if (fraction) return whole === 0 ? fraction.glyph : `${whole}${fraction.glyph}`;
  return String(Number(quantity.toFixed(2)));
}

/** An amount in the food's own unit: « ⅓ egg », « 2 tsp », « 50 ml ». */
export function formatAmount(
  item: Pick<MealItem, 'quantity' | 'unit' | 'amountUnknown'>,
  pieceName?: PieceName,
): string {
  if (item.amountUnknown) return 'amount not recorded';
  const text = formatQuantity(item.quantity);
  if (item.unit !== 'piece') return `${text} ${item.unit}`;
  const name = pieceName ?? { one: 'piece', other: 'pieces' };
  return `${text} ${item.quantity > 1 ? name.other : name.one}`;
}

/** The fraction characters a parent may type or paste, and what each is. */
const TYPED_FRACTIONS: Record<string, number> = { '½': 1 / 2, '⅓': 1 / 3, '¼': 1 / 4, '⅙': 1 / 6, '¾': 3 / 4, '⅔': 2 / 3, '⅛': 1 / 8 };
const DECIMAL = /^\d*[.,]?\d+$/;
/** « 1/6 », « 3/2 », and a whole number before a proper one: « 1 1/2 ». */
const FRACTION = /^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/;
/** « ½ », « 1½ », « 2 ¼ ». */
const GLYPH = new RegExp(`^(?:(\\d+)\\s*)?([${Object.keys(TYPED_FRACTIONS).join('')}])$`, 'u');

/** What a typed text says, or null; positivity is checked by the caller. */
function typedValue(text: string): number | null {
  if (DECIMAL.test(text)) return Number(text.replace(',', '.'));
  const glyph = GLYPH.exec(text);
  if (glyph) return Number(glyph[1] ?? 0) + TYPED_FRACTIONS[glyph[2]];
  const fraction = FRACTION.exec(text);
  if (!fraction) return null;
  const [, whole, top, bottom] = fraction;
  const [n, d] = [Number(top), Number(bottom)];
  // « 1 3/2 » could be read two ways: a whole number goes only before a proper fraction.
  if (d === 0 || (whole !== undefined && n >= d)) return null;
  return Number(whole ?? 0) + n / d;
}

/**
 * A typed amount, as a parent writes it: a decimal with a comma or a point (« 0,5 », « 2 »), a
 * fraction (« 1/6 », « 1 1/2 ») or a fraction character, alone or after a whole number (« ½ »,
 * « 1½ »): what formatQuantity writes reads back. Positive, else null; so is a zero denominator
 * and anything else a reader could take two ways (« 1/2/3 », « 1.5/2 », « 1 3/2 »).
 */
export function parseQuantity(text: string): number | null {
  const value = typedValue(text.trim());
  return value !== null && Number.isFinite(value) && value > 0 ? value : null;
}
