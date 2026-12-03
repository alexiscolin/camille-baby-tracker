import type { Acceptance, FoodUnit } from '../types/food';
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
  /** Clean only if something was scored and nothing errored, went missing, or was a wrong/extra ready row. */
  pass: boolean;
}

type ExpectedItem = EvalExpectation['items'][number];

/** A food the draft fills without asking which one: a ready row, or the food behind a « how much? » question. */
interface FilledFood { foodId: string; quantity?: number; unit?: FoodUnit; acceptance?: Acceptance }

function filledFoods(draft: VoiceDraft): FilledFood[] {
  const settledByQuestion = draft.questions.flatMap((q): FilledFood[] => (q.food && !q.pick
    ? [{ foodId: q.food.foodId, acceptance: q.acceptance }]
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
 * acceptance are scored on exactly matched foods only.
 */
export function scoreEvalCase(
  expected: EvalExpectation,
  res: VoiceMealResponse,
  draft: VoiceDraft,
  catalog: CatalogEntry[],
): EvalCaseScore {
  const score: EvalCaseScore = {
    correct: 0, wrongReady: 0, variantMiss: 0, asked: 0, missed: 0, extraReady: 0,
    amountRight: 0, amountTotal: 0, acceptanceRight: 0, acceptanceTotal: 0, whenRight: 0, whenTotal: 0,
    questions: draft.questions.length, reactionRight: null,
  };

  const unmatchedRows: FilledFood[] = filledFoods(draft);
  let unmatchedExpected: ExpectedItem[] = [];

  for (const item of expected.items) {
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
      if (r.acceptance === item.acceptance) score.acceptanceRight++;
    }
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

export function summarizeEval(
  scores: EvalCaseScore[],
  latenciesMs: number[],
  problems: { errors?: number; missing?: number } = {},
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
    pass: scores.length > 0 && errors === 0 && missing === 0 && wrongReady === 0 && extraReady === 0,
  };
}

/** Parses expectations.json, throwing one clear message when the shape is wrong. */
export function parseEvalExpectations(text: string): EvalExpectation[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('expectations.json is not valid JSON');
  }
  if (!Array.isArray(parsed)) throw new Error('expectations.json must be an array');
  parsed.forEach((entry: unknown, i) => {
    const e = entry as { file?: unknown; items?: unknown } | null;
    const where = `expectations.json entry ${i + 1}`;
    if (!e || typeof e.file !== 'string') throw new Error(`${where}: "file" must be a string`);
    if (!Array.isArray(e.items)) throw new Error(`${where} (${e.file}): "items" must be an array`);
    e.items.forEach((item: unknown, j) => {
      const it = item as { foodId?: unknown; variants?: unknown } | null;
      if (!it || typeof it.foodId !== 'string') {
        throw new Error(`${where} (${e.file}): item ${j + 1} needs a string "foodId"`);
      }
      const { variants } = it;
      if (variants !== undefined && !(Array.isArray(variants) && variants.every((v) => typeof v === 'string'))) {
        throw new Error(`${where} (${e.file}): item ${j + 1} "variants" must be a list of food ids`);
      }
    });
  });
  return parsed as EvalExpectation[];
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
