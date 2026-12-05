import { FOOD_GROUPS } from '../types/food';
import type { FoodGroup, Nutrients, ProductLabel } from '../types/food';
import { isAllergen } from './allergens';
import type { Allergen } from './allergens';

/**
 * Trust boundary for a product's label as the photo model read it. The model copies the printed
 * numbers and their basis; this code does every conversion. Only printed values are used: a
 * nutrient the label does not print counts 0, never a guess. A label missing one of the five
 * values every Japanese label must print, printed per serving with no weight, or with any value
 * out of a plausible range, gives no nutrients at all: the safe direction.
 */

const MAX_NAME_LENGTH = 100;
const MAX_BASIS_GRAMS = 1000;
const MIN_PIECE_GRAMS = 0.1;
const MAX_PIECE_GRAMS = 200;
const MAX_MACROS_PER_100G = 105;
/** 食塩相当量 is sodium × 2.54. */
const SALT_PER_SODIUM = 2.54;

/** Plausible ceilings per 100 g: a value above one is a misread digit, not a food. */
const MAX_PER_100G: Record<keyof Nutrients, number> = {
  energyKcal: 900, proteinG: 100, fatG: 100, carbsG: 100, fiberG: 100, sugarsG: 100,
  ironMg: 50, calciumMg: 3000, zincMg: 50, sodiumMg: 30_000 / SALT_PER_SODIUM, potassiumMg: 5000,
  vitaminAUgRae: 10_000, vitaminCMg: 2000, vitaminDUg: 100, vitaminB12Ug: 100, folateUg: 3000,
};

/** The printed values the model returns, each null when the label does not print it (the photo schema lists the same). */
export const LABEL_VALUES = [
  'energyKcal', 'proteinG', 'fatG', 'carbohydrateG', 'availableCarbsG', 'fiberG', 'sugarsG', 'saltG',
  'ironMg', 'calciumMg', 'zincMg', 'potassiumMg', 'vitaminAUg', 'vitaminCMg', 'vitaminDUg', 'vitaminB12Ug', 'folateUg',
] as const;
type Printed = Record<(typeof LABEL_VALUES)[number], number | null>;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** A positive finite number, else null. `undefined` and `null` both mean « not printed ». */
function positive(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

/** The printed values, or null when one of them is not a number ≥ 0 (a wrong type is not « not printed »). */
function readPrinted(raw: Record<string, unknown>): Printed | null {
  const printed = {} as Printed;
  for (const key of LABEL_VALUES) {
    const v = raw[key];
    if (v === null || v === undefined) printed[key] = null;
    else if (typeof v === 'number' && Number.isFinite(v) && v >= 0) printed[key] = v;
    else return null;
  }
  return printed;
}

function toNutrients(raw: Record<string, unknown>, basis: number | null): Nutrients | null {
  if (basis === null || basis > MAX_BASIS_GRAMS) return null;
  const p = readPrinted(raw);
  if (!p) return null;
  const carbs = p.availableCarbsG ?? (p.carbohydrateG === null ? null : Math.max(0, p.carbohydrateG - (p.fiberG ?? 0)));
  if (p.energyKcal === null || p.proteinG === null || p.fatG === null || carbs === null || p.saltG === null) return null;

  const per100 = (v: number | null) => round2(((v ?? 0) * 100) / basis);
  const nutrients: Nutrients = {
    energyKcal: per100(p.energyKcal), proteinG: per100(p.proteinG), fatG: per100(p.fatG), carbsG: per100(carbs),
    fiberG: per100(p.fiberG), sugarsG: per100(p.sugarsG), ironMg: per100(p.ironMg), calciumMg: per100(p.calciumMg),
    zincMg: per100(p.zincMg), sodiumMg: round2((p.saltG * 100 * 1000) / basis / SALT_PER_SODIUM),
    potassiumMg: per100(p.potassiumMg), vitaminAUgRae: per100(p.vitaminAUg), vitaminCMg: per100(p.vitaminCMg),
    vitaminDUg: per100(p.vitaminDUg), vitaminB12Ug: per100(p.vitaminB12Ug), folateUg: per100(p.folateUg),
  };
  const outOfRange = (Object.keys(MAX_PER_100G) as (keyof Nutrients)[]).some((k) => nutrients[k] > MAX_PER_100G[k]);
  const macros = nutrients.proteinG + nutrients.fatG + nutrients.carbsG + nutrients.fiberG;
  return outOfRange || macros > MAX_MACROS_PER_100G ? null : nutrients;
}

function pieceWeight(basis: number | null, pieces: number | null): number | null {
  if (basis === null || pieces === null || basis > MAX_BASIS_GRAMS) return null;
  const grams = round2(basis / pieces);
  return grams >= MIN_PIECE_GRAMS && grams <= MAX_PIECE_GRAMS ? grams : null;
}

/** The product a label describes, or null when the block is not a product (no valid group or allergen list). */
export function parseProductLabel(raw: unknown): ProductLabel | null {
  if (!isRecord(raw)) return null;
  const { group, allergens, nameJa } = raw;
  if (typeof group !== 'string' || !(FOOD_GROUPS as readonly string[]).includes(group)) return null;
  if (!Array.isArray(allergens)) return null;
  const basis = positive(raw.basisGrams);
  const name = typeof nameJa === 'string' ? nameJa.trim().slice(0, MAX_NAME_LENGTH) : '';
  return {
    ...(name ? { nameJa: name } : {}),
    group: group as FoodGroup,
    allergens: [...new Set(allergens.filter((a): a is Allergen => typeof a === 'string' && isAllergen(a)))],
    nutrients: toNutrients(raw, basis),
    gramsPerPiece: pieceWeight(basis, positive(raw.piecesInBasis)),
  };
}
