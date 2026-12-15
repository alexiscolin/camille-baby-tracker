import { FOOD_GROUPS } from '../types/food';
import type { FoodGroup, LabelIssue, Nutrients, PrintedLabel, ProductLabel, SeedUnit } from '../types/food';
import { isAllergen } from './allergens';
import type { Allergen } from './allergens';

/**
 * Trust boundary for a product's label as the photo model read it. The model transcribes: the
 * basis, 内容量 and every value as printed text with its unit. This code interprets: units and
 * counters, kJ, 未満 and Tr, the scaling to 100 g and the piece weight. Only printed values are
 * used: a nutrient the label does not print counts 0, never a guess. A table missing one of the
 * five values every Japanese label prints, printed per serving with no weight, for a powder as
 * sold, out of a plausible range, or whose energy does not match its macronutrients gives no
 * nutrients at all, with the reason: the safe direction.
 */

/** A piece weighs 0.01 g (one bolo is about 0.09 g) to 200 g: outside, it is a misread count. */
export const MIN_PIECE_GRAMS = 0.01;
export const MAX_PIECE_GRAMS = 200;
const MAX_NAME_LENGTH = 100;
const MAX_BASIS_TEXT = 40;
const MAX_BASIS_GRAMS = 1000;
const MAX_MACROS_PER_100G = 105;
/** 食塩相当量 (g) = sodium (mg) × 2.54 / 1000 (食品表示基準). */
const SALT_PER_SODIUM = 2.54;
const KJ_PER_KCAL = 4.184;
const VITAMIN_D_UG_PER_IU = 0.025;
/** Printed energy may miss 4·P + 9·F + 4·C + 2·fibre by this share (label tolerance, factors) or this many kcal (rounding). */
const ENERGY_TOLERANCE = 0.3;
const ENERGY_SLACK_KCAL = 5;

/** Plausible ceilings per 100 g: a value above one is a misread digit, not a food. */
const MAX_PER_100G: Record<keyof Nutrients, number> = {
  energyKcal: 900, proteinG: 100, fatG: 100, carbsG: 100, fiberG: 100, sugarsG: 100,
  ironMg: 50, calciumMg: 3000, zincMg: 50, sodiumMg: 30_000 / SALT_PER_SODIUM, potassiumMg: 5000,
  vitaminAUgRae: 10_000, vitaminCMg: 2000, vitaminDUg: 100, vitaminB12Ug: 100, folateUg: 3000,
};

type Canonical = 'kcal' | 'g' | 'mg' | 'ug';

/** The values the model transcribes, in the unit each is counted in (the photo schema lists the same keys). */
const VALUE_UNITS = {
  energy: 'kcal', protein: 'g', fat: 'g', carbohydrate: 'g', availableCarbs: 'g', fiber: 'g', sugars: 'g',
  salt: 'g', sodium: 'mg', iron: 'mg', calcium: 'mg', zinc: 'mg', potassium: 'mg',
  vitaminA: 'ug', vitaminC: 'mg', vitaminD: 'ug', vitaminB12: 'ug', folate: 'ug',
} as const satisfies Record<string, Canonical>;
type ValueKey = keyof typeof VALUE_UNITS;
export const LABEL_VALUES = Object.keys(VALUE_UNITS) as ValueKey[];
type Printed = Record<ValueKey, number | null>;

/** Grams in one of each printed mass unit (after NFKC, µ is μ). */
const GRAMS: Record<string, number> = { g: 1, mg: 1e-3, μg: 1e-6, mcg: 1e-6, ug: 1e-6 };
const GRAMS_IN: Record<Exclude<Canonical, 'kcal'>, number> = { g: 1, mg: 1e-3, ug: 1e-6 };
/** Counters of pieces a baby eats one by one; a bag, a pack or a box is never a piece. */
const PIECE_COUNTERS = '枚|個|粒|本|切れ|切|pieces?|pcs|biscuits?|crackers?';
const PACK_COUNTERS = '袋|包|パック|箱';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const round = (n: number, decimals: number) => Math.round(n * 10 ** decimals) / 10 ** decimals;

/**
 * Full-width digits and units to ASCII, µ to μ, lower case, no spaces; a comma before three digits
 * separates thousands (« 1,100mg »), any other between digits is a decimal comma.
 */
const normalize = (text: string) =>
  text.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
    .replace(/(\d),(\d{3})(?!\d)/g, '$1$2').replace(/(\d),(\d)/g, '$1.$2');

/** A printed value in its canonical unit: null when not printed, 'bad' when it cannot be one number. */
function readValue(raw: unknown, key: ValueKey): number | null | 'bad' {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? raw : 'bad';
  if (typeof raw !== 'string') return 'bad';
  const t = normalize(raw);
  if (t === '' || /^[-ー―‐−]+$/.test(t)) return null;
  if (/^(tr\.?|trace|微量|痕跡)$/.test(t) || t.includes('未満') || t.startsWith('<')) return 0;
  if (/\d[〜~\-–—−]\d/.test(t)) return 'bad';
  const canonical: Canonical = VALUE_UNITS[key];
  if (canonical === 'kcal') {
    const kcal = /(\d+(?:\.\d+)?)kcal/.exec(t);
    if (kcal) return Number(kcal[1]);
    const kj = /(\d+(?:\.\d+)?)kj/.exec(t);
    if (kj) return Number(kj[1]) / KJ_PER_KCAL;
    const bare = /^(\d+(?:\.\d+)?)$/.exec(t);
    return bare ? Number(bare[1]) : 'bad';
  }
  // The whole text is the value: « 31% » or « 0.68mg相当 » is not one.
  const m = /^(\d+(?:\.\d+)?)(mg|μg|mcg|ug|g|iu)?$/.exec(t);
  if (!m) return 'bad';
  const value = Number(m[1]);
  const unit = m[2];
  if (!unit) return value;
  if (unit === 'iu') {
    if (key === 'vitaminD') return value * VITAMIN_D_UG_PER_IU;
    // Vitamin A in IU depends on its source (retinol or carotene): not counted rather than guessed.
    return key === 'vitaminA' ? null : 'bad';
  }
  return (value * GRAMS[unit]) / GRAMS_IN[canonical];
}

/** Every value, or 'bad' when one of them cannot be read. */
function readValues(raw: Record<string, unknown>): Printed | 'bad' {
  const printed = {} as Printed;
  for (const key of LABEL_VALUES) {
    const v = readValue(raw[key], key);
    if (v === 'bad') return 'bad';
    printed[key] = v;
  }
  return printed;
}

const wholeCount = (text: string | undefined) => {
  const n = Number(text);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * The basis as printed: its grams or ml, its piece count when it gives one (« 1袋(3.4g・2枚) » →
 * 3.4 g, 2), and whether it is one bag or pack. A prepared column's basis is its ml when it gives
 * both (« 粉末13g(調乳液100ml)当たり »): the values are for the prepared food.
 */
function readBasis(raw: unknown, prepared: boolean): { amount: number | null; ml: boolean; pieces: number | null; pack: boolean } {
  if (typeof raw !== 'string') return { amount: null, ml: false, pieces: null, pack: false };
  const t = normalize(raw);
  const ml = /(\d+(?:\.\d+)?)ml/.exec(t);
  const amount = (prepared ? ml : null) ?? /(\d+(?:\.\d+)?)(ml|g)(?![a-z])/.exec(t);
  const pieces = new RegExp(`(\\d+(?:\\.\\d+)?)(?:${PIECE_COUNTERS})`).exec(t);
  return {
    amount: amount ? Number(amount[1]) : null,
    ml: amount !== null && (amount === ml || amount[2] === 'ml'),
    pieces: pieces ? wholeCount(pieces[1]) : null,
    pack: new RegExp(PACK_COUNTERS).test(t),
  };
}

const PIECES = `(?:${PIECE_COUNTERS})(?:入り?)?`;
const PACKS = `(?:${PACK_COUNTERS})(?:入り?)?`;

/**
 * The weight of one piece from 内容量: « 40g(2枚入×12袋) » → 40 g / 24; « 3.4g×12袋(24枚) » →
 * 40.8 g / 24. Null without grams and a piece count, and when the count may be per bag or in all
 * (« 40g(12袋、1袋あたり2枚) »): a piece weighed 12 times too much is worse than none. A piece
 * never weighs more than the bag it comes in.
 */
/** « 2枚×12袋 » or « 12袋×2枚 »: the pieces in one bag, and the bags. */
function bagsOfPieces(t: string): { perBag: number; bags: number } | null {
  const piecesFirst = new RegExp(`(\\d+)${PIECES}[×x*](\\d+)${PACKS}`).exec(t);
  if (piecesFirst) return { perBag: Number(piecesFirst[1]), bags: Number(piecesFirst[2]) };
  const bagsFirst = new RegExp(`(\\d+)${PACKS}[×x*](\\d+)${PIECES}`).exec(t);
  return bagsFirst ? { perBag: Number(bagsFirst[2]), bags: Number(bagsFirst[1]) } : null;
}

function contentPieceGrams(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const t = normalize(raw);
  const bag = new RegExp(`(\\d+(?:\\.\\d+)?)g[×x*](\\d+)${PACKS}`).exec(t);
  const bagGrams = bag ? Number(bag[1]) : null;
  const first = /(\d+(?:\.\d+)?)g(?![a-z])/.exec(t);
  const total = bag ? Number(bag[1]) * Number(bag[2]) : first ? Number(first[1]) : null;
  if (total === null) return null;
  const perPack = bagsOfPieces(t);
  const counts = [...t.matchAll(new RegExp(`(\\d+(?:\\.\\d+)?)(?:${PIECE_COUNTERS})`, 'g'))];
  const single = counts.length === 1 ? wholeCount(counts[0][1]) : null;
  // One count of pieces beside bags says pieces in all only when a bag's weight can check it.
  const pieces = perPack ? perPack.perBag * perPack.bags
    : new RegExp(PACK_COUNTERS).test(t) && bagGrams === null ? null : single;
  if (!pieces) return null;
  const grams = total / pieces;
  return bagGrams !== null && grams > bagGrams ? null : grams;
}

const inPieceRange = (g: number | null): g is number => g !== null && g >= MIN_PIECE_GRAMS && g <= MAX_PIECE_GRAMS;

/** An approximate (約) or ranged number on a pack: never read as printed. */
const approximate = (normalized: string) => normalized.includes('約') || /\d[〜~\-–—−]\d/.test(normalized);

/**
 * One container of a pack, from its 内容量: « 70g » → 70; « 15g×8個 » → one unit of 15 g (`units`).
 * ml counts as g. Null for an approximate (約), ranged or missing weight: never a number not printed.
 */
export function packGrams(content: unknown): { grams: number; units: boolean } | null {
  if (typeof content !== 'string') return null;
  const t = normalize(content);
  if (approximate(t)) return null;
  const unit = /(?<![\d.a-z])(\d+(?:\.\d+)?)(?:g|ml)[×x*]\d+/.exec(t);
  if (unit && Number(unit[1]) > 0) return { grams: Number(unit[1]), units: true };
  const whole = /(?<![\d.a-z])(\d+(?:\.\d+)?)(?:g|ml)(?![a-z])/.exec(t);
  return whole && Number(whole[1]) > 0 ? { grams: Number(whole[1]), units: false } : null;
}

/** A pack holds at most this many portions: more is a misread number, or a bag of pieces. */
const MAX_PACK_PORTIONS = 50;
/** Counters of a pack's portions: frozen blocks, cubes, jars, meals, bags. */
const PORTION_COUNTERS = '個|ブロック|キューブ|食|袋|パック|本|カップ|cubes?|blocks?|portions?|servings?|pouches?|jars?|cups?';

/**
 * How many portions a pack holds, from its 内容量: 「90g（6ブロック）」, 「6個入」, 「2食入り」,
 * 「15g×6個」 → 6, 6, 2, 6. Null for one portion, for two different counts (「3袋(1袋あたり6個)」:
 * per bag or in all cannot be told), and for an approximate, ranged or decimal count (「約6個」,
 * 「1.5個」): never a count not printed.
 */
export function packPortionCount(content: unknown): number | null {
  if (typeof content !== 'string') return null;
  const t = normalize(content);
  if (approximate(t)) return null;
  const counts = [...t.matchAll(new RegExp(`(?<![\\d.])(\\d+)(?:${PORTION_COUNTERS})`, 'g'))].map((m) => Number(m[1]));
  const count = counts[0];
  if (count === undefined || counts.some((n) => n !== count)) return null;
  return count >= 2 && count <= MAX_PACK_PORTIONS ? count : null;
}

/** A unit weight written weight first, its count after: 「15g×6個」, 「15gx6」. */
const WEIGHT_TIMES_COUNT = /(?<![\d.a-z])(\d+(?:\.\d+)?)(?:g|ml)[×x*](\d+)(?![\d.])/;
/** A unit weight written count first: 「6個×15g」, 「2x100g」. */
const COUNT_TIMES_WEIGHT = new RegExp(`(?<![\\d.])(\\d+)(?:${PORTION_COUNTERS})?[×x*](\\d+(?:\\.\\d+)?)(?:g|ml)(?![a-z])`);

/**
 * One portion of a pack of portions, and how many it holds, from its 内容量. Its own weight only when
 * written as a product, either way round (「15g×6個」, 「6個×15g」); else the printed total over the
 * printed count (「90g（6ブロック）」 → 15). A weight beside a count is a total, however small
 * (「15g（6ブロック）」 → 2.5): whether it is one block's cannot be told. Null with no count, one of one
 * (「70g×1袋」 is a container), or a number not printed exactly.
 */
export function packPortion(content: unknown): { grams: number; count: number } | null {
  if (typeof content !== 'string') return null;
  const t = normalize(content);
  if (approximate(t)) return null;
  const portion = (grams: number, count: number) =>
    (grams > 0 && count >= 2 && count <= MAX_PACK_PORTIONS ? { grams, count } : null);
  const weightFirst = WEIGHT_TIMES_COUNT.exec(t);
  if (weightFirst) return portion(Number(weightFirst[1]), Number(weightFirst[2]));
  const countFirst = COUNT_TIMES_WEIGHT.exec(t);
  if (countFirst) return portion(Number(countFirst[2]), Number(countFirst[1]));
  const read = packGrams(t);
  const count = packPortionCount(t);
  return read && count !== null ? { grams: read.grams / count, count } : null;
}

/** Pieces in one bag: the basis's when it is for one bag (« 1袋(3.4g・2枚)あたり »), else 内容量's. */
function piecesInBag(basis: { pieces: number | null; pack: boolean }, content: unknown): number | null {
  if (basis.pack && basis.pieces !== null) return basis.pieces;
  return typeof content === 'string' ? bagsOfPieces(normalize(content))?.perBag ?? null : null;
}

/** Energy within tolerance of what its macronutrients give (current factors, or 4 kcal for all carbohydrate). */
function energyMatches(p: Printed, carbs: number): boolean {
  const protein = p.protein ?? 0;
  const fat = p.fat ?? 0;
  const fiber = p.fiber ?? 0;
  const energy = p.energy ?? 0;
  const expected = [
    4 * protein + 9 * fat + 4 * carbs + 2 * fiber,
    4 * protein + 9 * fat + 4 * (p.carbohydrate ?? carbs + fiber),
  ];
  return expected.some((e) => Math.abs(energy - e) <= Math.max(ENERGY_TOLERANCE * Math.max(energy, e), ENERGY_SLACK_KCAL));
}

/** Fibre, sugars and 糖質 are parts of 炭水化物: none can be more. */
function partsFit(p: Printed): boolean {
  if (p.carbohydrate === null) return true;
  const total = p.carbohydrate + 0.05;
  return [p.fiber, p.sugars, p.availableCarbs].every((part) => part === null || part <= total);
}

type Reading = { nutrients: Nutrients; printed: Omit<PrintedLabel, 'basis'> } | { issue: LabelIssue };

function toNutrients(p: Printed, basis: number | null): Reading {
  const carbs = p.availableCarbs ?? (p.carbohydrate === null ? null : Math.max(0, p.carbohydrate - (p.fiber ?? 0)));
  const salt = p.salt ?? (p.sodium === null ? null : (p.sodium * SALT_PER_SODIUM) / 1000);
  if (p.energy === null || p.protein === null || p.fat === null || carbs === null || salt === null) return { issue: 'unreadable' };
  if (basis === null) return { issue: 'no-weight' };
  if (basis > MAX_BASIS_GRAMS || !partsFit(p) || !energyMatches(p, carbs)) return { issue: 'unreadable' };

  const per100 = (v: number | null) => ((v ?? 0) * 100) / basis;
  const raw: Nutrients = {
    energyKcal: per100(p.energy), proteinG: per100(p.protein), fatG: per100(p.fat), carbsG: per100(carbs),
    fiberG: per100(p.fiber), sugarsG: per100(p.sugars), ironMg: per100(p.iron), calciumMg: per100(p.calcium),
    zincMg: per100(p.zinc), sodiumMg: p.sodium !== null ? per100(p.sodium) : (per100(salt) * 1000) / SALT_PER_SODIUM,
    potassiumMg: per100(p.potassium), vitaminAUgRae: per100(p.vitaminA), vitaminCMg: per100(p.vitaminC),
    vitaminDUg: per100(p.vitaminD), vitaminB12Ug: per100(p.vitaminB12), folateUg: per100(p.folate),
  };
  const keys = Object.keys(MAX_PER_100G) as (keyof Nutrients)[];
  if (keys.some((k) => raw[k] > MAX_PER_100G[k])) return { issue: 'unreadable' };
  if (raw.proteinG + raw.fatG + raw.carbsG + raw.fiberG > MAX_MACROS_PER_100G) return { issue: 'unreadable' };
  const nutrients = Object.fromEntries(keys.map((k) => [k, round(raw[k], 2)])) as unknown as Nutrients;
  return {
    nutrients,
    printed: {
      energyKcal: round(p.energy, 2), ironMg: round(p.iron ?? 0, 3), calciumMg: round(p.calcium ?? 0, 3),
      vitaminDUg: round(p.vitaminD ?? 0, 3),
    },
  };
}

/** The allergen declaration: null when it was not on the photos (not a list), never read as none. */
function readAllergens(raw: unknown): Allergen[] | null {
  if (!Array.isArray(raw)) return null;
  return [...new Set(raw.filter((a): a is Allergen => typeof a === 'string' && isAllergen(a)))];
}

/** A product's label as the photo model transcribed it, checked and converted; null when the block is not a product. */
export function parseProductLabel(raw: unknown): ProductLabel | null {
  if (!isRecord(raw)) return null;
  const group = raw.group;
  if (typeof group !== 'string' || !(FOOD_GROUPS as readonly string[]).includes(group)) return null;

  const basis = readBasis(raw.basis, raw.prepared === true);
  const contentGrams = basis.ml ? null : contentPieceGrams(raw.content);
  // A basis of pieces printed without grams (« 1枚あたり ») weighs what 内容量 gives a piece.
  const basisGrams = basis.amount ?? (basis.pieces !== null && contentGrams !== null ? basis.pieces * contentGrams : null);
  const fromBasis = !basis.ml && basis.amount !== null && basis.pieces !== null ? basis.amount / basis.pieces : null;
  // A piece never weighs more than the one bag the basis is for (« 1袋(3.4g)当たり »).
  const fitsBag = (g: number | null) => (g !== null && basis.pack && basis.amount !== null && g > basis.amount ? null : g);
  const pieceGrams = basis.ml ? null : fromBasis ?? fitsBag(contentGrams);
  const gramsPerPiece = inPieceRange(pieceGrams) ? round(pieceGrams, 3) : null;
  const unit: SeedUnit | undefined = basis.ml ? 'ml' : gramsPerPiece !== null ? 'piece' : undefined;
  const piecesPerPack = gramsPerPiece === null ? null : piecesInBag(basis, raw.content);

  const values = readValues(raw);
  const nothingPrinted = values !== 'bad' && LABEL_VALUES.every((k) => values[k] === null);
  const reading: Reading = values === 'bad' ? { issue: 'unreadable' }
    : nothingPrinted ? { issue: 'no-table' }
      : raw.needsPreparing === true && raw.prepared !== true ? { issue: 'powder' }
        : toNutrients(values, basisGrams);

  const nameJa = typeof raw.nameJa === 'string' ? raw.nameJa.trim().slice(0, MAX_NAME_LENGTH) : '';
  const allergens = readAllergens(raw.allergens);
  const label: ProductLabel = {
    ...(nameJa ? { nameJa } : {}),
    group: group as FoodGroup,
    // Seen live: a photo of the front alone read as « no allergens ». The allergen box sits beside
    // the nutrition table on the back: without the table, an empty list is not knowledge.
    allergens: nothingPrinted && allergens?.length === 0 ? null : allergens,
    nutrients: 'nutrients' in reading ? reading.nutrients : null,
    ...(unit ? { unit } : {}),
    gramsPerPiece,
    ...(piecesPerPack ? { piecesPerPack } : {}),
  };
  if ('issue' in reading) return { ...label, issue: reading.issue };
  const basisText = typeof raw.basis === 'string' ? raw.basis.trim().slice(0, MAX_BASIS_TEXT) : '';
  return { ...label, printed: { basis: basisText, ...reading.printed } };
}
