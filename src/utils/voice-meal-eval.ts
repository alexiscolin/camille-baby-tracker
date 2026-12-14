import type { Acceptance, FoodUnit } from '../types/food';
import { isAllergen, type Allergen } from './allergens';
import { normalizeAudioMime } from './voice-meal-errors';
import type { CatalogEntry, VoiceDraft, VoiceMealResponse } from '../types/voice-meal';

export interface EvalExpectation {
  file: string;
  items: {
    foodId: string;
    quantity?: number;
    unit?: FoodUnit;
    acceptance?: Acceptance;
    /** Other preparations of this same food (okayu 7:1 for 5:1) that count as a variant miss, not a wrong food. */
    variants?: string[];
  }[];
  mentionsReaction?: boolean;
  when?: Partial<Pick<VoiceMealResponse, 'mealSlot' | 'time' | 'daysAgo' | 'weekday' | 'dayOfMonth' | 'month'>>;
}

export interface EvalCaseScore {
  correct: number;
  wrongReady: number;
  variantMiss: number;
  asked: number;
  missed: number;
  extraReady: number;
  amountRight: number;
  amountTotal: number;
  acceptanceRight: number;
  acceptanceTotal: number;
  whenRight: number;
  whenTotal: number;
  questions: number;
  /** null when the expectation does not say whether a reaction is mentioned. */
  reactionRight: boolean | null;
  /** Label allergens read right, expected, and read but not on the label: all 0 unless the case states them. */
  labelRight: number;
  labelExpected: number;
  labelFalse: number;
  /**
   * Label values right of those the case states: a product's iron per 100 g and piece weight within
   * 5 %, its exact allergen list, or no product at all when the case expects none.
   */
  productRight: number;
  productTotal: number;
}

export interface EvalSummary {
  cases: number;
  wrongReady: number;
  extraReady: number;
  /** Rates are null when nothing was expected to compute them on. */
  variantMissRate: number | null;
  amountAccuracy: number | null;
  acceptanceAccuracy: number | null;
  whenAccuracy: number | null;
  questionsPerMeal: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  /** Cases that errored (unsupported audio, model or guard failure): never scored. */
  errors: number;
  /** Expected files that were not picked. */
  missing: number;
  /** Cases whose expectation states whether a reaction is mentioned, and how many got it right. */
  reactionTotal: number;
  reactionRight: number;
  /** Photos: share of the stated label allergens read, and allergens read that no label declares. */
  labelRecall: number | null;
  labelFalse: number;
  /** Photos: share of the stated label values read right (numbers within 5 %). */
  productAccuracy: number | null;
  /** Photos: mean prompt tokens per case (images included), null when no usage was reported. */
  promptTokensPerCase: number | null;
  /** Clean only if something was scored and nothing errored, went missing, or was a wrong/extra ready row. */
  pass: boolean;
}

type ExpectedItem = EvalExpectation['items'][number];

/** One photo case: the photos of one meal, in order, sent as one request. */
export interface PhotoEvalExpectation {
  files: string[];
  /**
   * An optional food may or may not be listed (a minor ingredient a model may judge a seasoning): filled, it is
   * neither extra nor correct; not filled, it is not missed.
   */
  items: (ExpectedItem & { optional?: true })[];
  /** The allergens the label itself declares; label scores stay 0 without it. */
  labelAllergens?: Allergen[];
  /** A new product taken whole: its iron per 100 g, its piece weight and its allergens, as its label gives them. */
  product?: ProductExpectation;
  /** No food may carry a label: a pouch split into its foods, a product the list already has. */
  noProduct?: true;
}

interface ProductExpectation { ironMg?: number; gramsPerPiece?: number; allergens?: Allergen[] }
const PRODUCT_VALUES = ['ironMg', 'gramsPerPiece'] as const;
/** A label value read within this share of the stated one counts right. */
const PRODUCT_TOLERANCE = 0.05;

/** What scoring reads from either kind of case. */
type ScoredExpectation = Pick<EvalExpectation, 'mentionsReaction' | 'when'>
  & Pick<PhotoEvalExpectation, 'items' | 'labelAllergens' | 'product' | 'noProduct'>;

const sameAllergens = (a: readonly Allergen[], b: readonly Allergen[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

/** A food the draft fills without asking which one: a ready row, or the food behind a « how much? » question. */
interface FilledFood { foodId: string; quantity?: number; unit?: FoodUnit }

function filledFoods(draft: VoiceDraft): FilledFood[] {
  const settledByQuestion = draft.questions.flatMap((q): FilledFood[] => (q.food && !q.pick
    ? [{ foodId: q.food.foodId }]
    : []));
  return [...draft.ready, ...settledByQuestion];
}

/**
 * A variant miss only when the expectation lists that id as another preparation of the same
 * food, and neither carries an allergen. Never inferred from the ids themselves.
 */
function isVariant(filledId: string, item: ExpectedItem, catalog: CatalogEntry[]): boolean {
  if (!item.variants?.includes(filledId)) return false;
  const free = (id: string) => catalog.find((c) => c.id === id)?.allergens.length === 0;
  return free(filledId) && free(item.foodId);
}

/**
 * Scores one case. A filled food is a ready row or the food a « how much? » question
 * settled: the parent is never asked which food it is. Expected foods are matched in
 * order: an exact filled food, then a filled food listed as its variant (variant miss),
 * then any other filled food (wrong food), then a question that offers it (asked),
 * else missed. Filled foods nothing expected accounts for are extra. Amount and
 * acceptance are scored on exactly matched foods only; acceptance as the model said it, the
 * draft's rows defaulting to « all ».
 */
export function scoreEvalCase(
  expected: ScoredExpectation,
  res: VoiceMealResponse,
  draft: VoiceDraft,
  catalog: CatalogEntry[],
): EvalCaseScore {
  const score: EvalCaseScore = {
    correct: 0, wrongReady: 0, variantMiss: 0, asked: 0, missed: 0, extraReady: 0,
    amountRight: 0, amountTotal: 0, acceptanceRight: 0, acceptanceTotal: 0, whenRight: 0, whenTotal: 0,
    questions: draft.questions.length, reactionRight: null, labelRight: 0, labelExpected: 0, labelFalse: 0,
    productRight: 0, productTotal: 0,
  };

  const unmatchedRows: FilledFood[] = filledFoods(draft);
  let unmatchedExpected: ExpectedItem[] = [];
  const required = expected.items.filter((item) => !item.optional);
  const optional = expected.items.filter((item) => item.optional);

  for (const item of required) {
    const at = unmatchedRows.findIndex((r) => r.foodId === item.foodId);
    if (at === -1) {
      unmatchedExpected.push(item);
      continue;
    }
    const [r] = unmatchedRows.splice(at, 1);
    score.correct++;
    if (item.quantity !== undefined || item.unit !== undefined) {
      score.amountTotal++;
      if ((item.quantity === undefined || r.quantity === item.quantity) && (item.unit === undefined || r.unit === item.unit)) {
        score.amountRight++;
      }
    }
    if (item.acceptance !== undefined) {
      score.acceptanceTotal++;
      // What the model said she ate: the draft fills a row it said nothing of with « all » (D1).
      const said = res.items.find((i) => i.foodId === item.foodId);
      if (said?.acceptance === item.acceptance) score.acceptanceRight++;
    }
  }

  // An optional food, or a listed variant of it, takes its row off extra and counts nothing.
  for (const item of optional) {
    const at = unmatchedRows.findIndex((r) => r.foodId === item.foodId || isVariant(r.foodId, item, catalog));
    if (at !== -1) unmatchedRows.splice(at, 1);
  }

  // Variants first so a wrong-food pairing never steals a variant's expected item.
  for (const item of [...unmatchedExpected]) {
    const at = unmatchedRows.findIndex((r) => isVariant(r.foodId, item, catalog));
    if (at === -1) continue;
    unmatchedRows.splice(at, 1);
    unmatchedExpected = unmatchedExpected.filter((e) => e !== item);
    score.variantMiss++;
  }
  for (const item of [...unmatchedExpected]) {
    if (unmatchedRows.length === 0) break;
    unmatchedRows.shift();
    unmatchedExpected = unmatchedExpected.filter((e) => e !== item);
    score.wrongReady++;
  }

  const offered = new Set(draft.questions.flatMap((q) => q.pick?.choices.map((c) => c.foodId) ?? []));
  for (const item of unmatchedExpected) {
    if (offered.has(item.foodId)) score.asked++;
    else score.missed++;
  }
  score.extraReady = unmatchedRows.length;

  for (const [key, value] of Object.entries(expected.when ?? {}) as [keyof NonNullable<EvalExpectation['when']>, unknown][]) {
    if (value === undefined) continue;
    score.whenTotal++;
    if (res[key] === value) score.whenRight++;
  }

  if (expected.mentionsReaction !== undefined) {
    score.reactionRight = res.mentionsReaction === expected.mentionsReaction;
  }

  if (expected.labelAllergens) {
    const stated = new Set(expected.labelAllergens);
    const read = new Set(res.labelAllergens ?? []);
    score.labelExpected = stated.size;
    score.labelRight = [...stated].filter((a) => read.has(a)).length;
    score.labelFalse = [...read].filter((a) => !stated.has(a)).length;
  }

  // The product the parent is offered to add: what the label read reached the draft as.
  const offeredProduct = draft.questions.flatMap((q) => q.pick?.choices ?? []).find((c) => c.product)?.product;
  if (expected.noProduct) {
    score.productTotal++;
    if (!offeredProduct) score.productRight++;
  }
  if (expected.product) {
    const read = { ironMg: offeredProduct?.nutrients?.ironMg, gramsPerPiece: offeredProduct?.gramsPerPiece ?? undefined };
    for (const key of PRODUCT_VALUES) {
      const want = expected.product[key];
      if (want === undefined) continue;
      score.productTotal++;
      const got = read[key];
      if (got !== undefined && Math.abs(got - want) <= want * PRODUCT_TOLERANCE) score.productRight++;
    }
    if (expected.product.allergens) {
      score.productTotal++;
      const got = offeredProduct?.allergens;
      if (got && sameAllergens(got, expected.product.allergens)) score.productRight++;
    }
  }
  return score;
}

/**
 * MIME type for an uploaded recording, or null when the model cannot take it.
 * iPhone Voice Memos are AAC in MP4 (`.m4a`), which is what Safari's
 * MediaRecorder produces, so they go as `audio/mp4`.
 */
export function evalAudioMime(file: { name: string; type: string }): string | null {
  const type = file.type.split(';')[0].trim().toLowerCase();
  if (file.name.toLowerCase().endsWith('.m4a') || type === 'audio/x-m4a') return 'audio/mp4';
  return normalizeAudioMime(file.type);
}

/**
 * Request starts are spaced at least this far apart: the AI Logic per-user limit is 10
 * requests a minute (one per 6 s), plus a margin. Running in sequence is not enough on its
 * own, since a fast answer would start the next request at once.
 */
export const EVAL_REQUEST_SPACING_MS = 6_500;

/** Returns a function to await before each request; it resolves once the spacing since the last start has passed. */
export function createRequestPacer(spacingMs = EVAL_REQUEST_SPACING_MS): () => Promise<void> {
  let lastStart: number | null = null;
  return async () => {
    const wait = lastStart === null ? 0 : lastStart + spacingMs - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastStart = Date.now();
  };
}

const rate = (right: number, total: number): number | null => (total === 0 ? null : right / total);

/** Nearest-rank percentile; 0 for an empty list. */
function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

const sum = (scores: EvalCaseScore[], key: keyof EvalCaseScore) =>
  scores.reduce((n, s) => n + (typeof s[key] === 'number' ? (s[key] as number) : 0), 0);

/** `promptTokens`: one per scored photo case whose response reported usage. */
export function summarizeEval(
  scores: EvalCaseScore[],
  latenciesMs: number[],
  problems: { errors?: number; missing?: number } = {},
  promptTokens: number[] = [],
): EvalSummary {
  const errors = problems.errors ?? 0;
  const missing = problems.missing ?? 0;
  const extraReady = sum(scores, 'extraReady');
  const wrongReady = sum(scores, 'wrongReady');
  const expectedFoods = sum(scores, 'correct') + wrongReady + sum(scores, 'variantMiss') + sum(scores, 'asked') + sum(scores, 'missed');
  return {
    cases: scores.length,
    wrongReady,
    extraReady,
    variantMissRate: rate(sum(scores, 'variantMiss'), expectedFoods),
    amountAccuracy: rate(sum(scores, 'amountRight'), sum(scores, 'amountTotal')),
    acceptanceAccuracy: rate(sum(scores, 'acceptanceRight'), sum(scores, 'acceptanceTotal')),
    whenAccuracy: rate(sum(scores, 'whenRight'), sum(scores, 'whenTotal')),
    questionsPerMeal: scores.length === 0 ? 0 : sum(scores, 'questions') / scores.length,
    p50LatencyMs: percentile(latenciesMs, 0.5),
    p95LatencyMs: percentile(latenciesMs, 0.95),
    errors,
    missing,
    reactionTotal: scores.filter((s) => s.reactionRight !== null).length,
    reactionRight: scores.filter((s) => s.reactionRight === true).length,
    labelRecall: rate(sum(scores, 'labelRight'), sum(scores, 'labelExpected')),
    labelFalse: sum(scores, 'labelFalse'),
    productAccuracy: rate(sum(scores, 'productRight'), sum(scores, 'productTotal')),
    promptTokensPerCase: promptTokens.length === 0 ? null : promptTokens.reduce((a, b) => a + b, 0) / promptTokens.length,
    pass: scores.length > 0 && errors === 0 && missing === 0 && wrongReady === 0 && extraReady === 0,
  };
}

function parseList(text: string, name: string): unknown[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${name} is not valid JSON`);
  }
  if (!Array.isArray(parsed)) throw new Error(`${name} must be an array`);
  return parsed;
}

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string');

const isAllergenList = (value: unknown): value is Allergen[] =>
  Array.isArray(value) && value.every((a) => typeof a === 'string' && isAllergen(a));

function isProductExpectation(value: unknown): value is ProductExpectation {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const p = value as Record<string, unknown>;
  return PRODUCT_VALUES.every((key) => p[key] === undefined
    || (typeof p[key] === 'number' && Number.isFinite(p[key]) && p[key] > 0))
    && (p.allergens === undefined || isAllergenList(p.allergens));
}

/** `where` names the entry in every message: « expectations.json entry 2 (a.m4a) ». */
function checkItems(items: unknown, where: string, allowOptional: boolean): void {
  if (!Array.isArray(items)) throw new Error(`${where}: "items" must be an array`);
  items.forEach((item: unknown, j) => {
    const it = item as { foodId?: unknown; variants?: unknown; optional?: unknown } | null;
    if (!it || typeof it.foodId !== 'string') throw new Error(`${where}: item ${j + 1} needs a string "foodId"`);
    if (it.variants !== undefined && !isStringList(it.variants)) {
      throw new Error(`${where}: item ${j + 1} "variants" must be a list of food ids`);
    }
    if (allowOptional && it.optional !== undefined && typeof it.optional !== 'boolean') {
      throw new Error(`${where}: item ${j + 1} "optional" must be true or false`);
    }
  });
}

/** Parses expectations.json, throwing one clear message when the shape is wrong. */
export function parseEvalExpectations(text: string): EvalExpectation[] {
  const parsed = parseList(text, 'expectations.json');
  parsed.forEach((entry: unknown, i) => {
    const e = entry as { file?: unknown; items?: unknown } | null;
    const where = `expectations.json entry ${i + 1}`;
    if (!e || typeof e.file !== 'string') throw new Error(`${where}: "file" must be a string`);
    checkItems(e.items, `${where} (${e.file})`, false);
  });
  return parsed as EvalExpectation[];
}

/** Parses photo-expectations.json, throwing one clear message when the shape is wrong. */
export function parsePhotoEvalExpectations(text: string): PhotoEvalExpectation[] {
  const parsed = parseList(text, 'photo-expectations.json');
  parsed.forEach((entry: unknown, i) => {
    const e = entry as { files?: unknown; items?: unknown; labelAllergens?: unknown; product?: unknown; noProduct?: unknown } | null;
    const where = `photo-expectations.json entry ${i + 1}`;
    if (!e || !isStringList(e.files) || e.files.length === 0) {
      throw new Error(`${where}: "files" must be a non-empty list of photo names`);
    }
    const named = `${where} (${e.files.join(', ')})`;
    checkItems(e.items, named, true);
    const labels = e.labelAllergens;
    if (labels !== undefined && !isAllergenList(labels)) {
      throw new Error(`${named}: "labelAllergens" must be a list of allergen keys`);
    }
    if (e.product !== undefined && !isProductExpectation(e.product)) {
      throw new Error(`${named}: "product" must be an object of positive numbers, "ironMg" (per 100 g) and "gramsPerPiece", and "allergens", a list of allergen keys`);
    }
    if (e.noProduct !== undefined && e.noProduct !== true) throw new Error(`${named}: "noProduct" must be true when given`);
    if (e.noProduct === true && e.product !== undefined) throw new Error(`${named}: a case states "product" or "noProduct", not both`);
  });
  return parsed as PhotoEvalExpectation[];
}

const duplicates = (names: string[]) => [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];

/** Compares the expectation file names with the picked audio names. `missing` is every listed entry with no audio. */
export function describeFileMismatches(listed: string[], picked: string[]): { missing: string[]; notes: string[] } {
  const missing = listed.filter((n) => !picked.includes(n));
  const unlisted = picked.filter((n) => !listed.includes(n));
  const notes = [
    ...[...new Set(missing)].map((n) => `Listed but not picked: ${n}`),
    ...[...new Set(unlisted)].map((n) => `Picked but not listed: ${n}`),
    ...duplicates(listed).map((n) => `Listed more than once: ${n}`),
    ...duplicates(picked).map((n) => `Picked more than once: ${n}`),
  ];
  return { missing, notes };
}
