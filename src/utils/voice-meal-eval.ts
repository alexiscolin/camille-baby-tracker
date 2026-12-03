import type { Acceptance, FoodUnit, MealItem } from '../types/food';
import { normalizeAudioMime } from './voice-meal-errors';
import type { CatalogEntry, VoiceDraft, VoiceMealResponse } from '../types/voice-meal';

export interface EvalExpectation {
  file: string;
  items: { foodId: string; quantity?: number; unit?: FoodUnit; acceptance?: Acceptance }[];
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
  /** Rates are null when nothing was expected to compute them on. */
  variantMissRate: number | null;
  amountAccuracy: number | null;
  acceptanceAccuracy: number | null;
  whenAccuracy: number | null;
  questionsPerMeal: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  pass: boolean;
}

type ExpectedItem = EvalExpectation['items'][number];

const family = (id: string) => id.split('-')[0];

/** Same food family (okayu-7x / okayu-5x) and neither carries an allergen. */
function isVariant(a: string, b: string, catalog: CatalogEntry[]): boolean {
  if (family(a) !== family(b)) return false;
  const free = (id: string) => catalog.find((c) => c.id === id)?.allergens.length === 0;
  return free(a) && free(b);
}

/**
 * Scores one case. Expected foods are matched in order: an exact ready row, then
 * a ready row of another food (variant miss or wrong food), then a question that
 * offers it (asked), else missed. Ready rows nothing expected accounts for are
 * extra. Amount and acceptance are scored on exactly matched rows only.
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

  const unmatchedRows: MealItem[] = [...draft.ready];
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
    const at = unmatchedRows.findIndex((r) => isVariant(r.foodId, item.foodId, catalog));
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

const rate = (right: number, total: number): number | null => (total === 0 ? null : right / total);

/** Nearest-rank percentile; 0 for an empty list. */
function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

const sum = (scores: EvalCaseScore[], key: keyof EvalCaseScore) =>
  scores.reduce((n, s) => n + (typeof s[key] === 'number' ? (s[key] as number) : 0), 0);

export function summarizeEval(scores: EvalCaseScore[], latenciesMs: number[]): EvalSummary {
  const wrongReady = sum(scores, 'wrongReady');
  const expectedFoods = sum(scores, 'correct') + wrongReady + sum(scores, 'variantMiss') + sum(scores, 'asked') + sum(scores, 'missed');
  return {
    cases: scores.length,
    wrongReady,
    variantMissRate: rate(sum(scores, 'variantMiss'), expectedFoods),
    amountAccuracy: rate(sum(scores, 'amountRight'), sum(scores, 'amountTotal')),
    acceptanceAccuracy: rate(sum(scores, 'acceptanceRight'), sum(scores, 'acceptanceTotal')),
    whenAccuracy: rate(sum(scores, 'whenRight'), sum(scores, 'whenTotal')),
    questionsPerMeal: scores.length === 0 ? 0 : sum(scores, 'questions') / scores.length,
    p50LatencyMs: percentile(latenciesMs, 0.5),
    p95LatencyMs: percentile(latenciesMs, 0.95),
    pass: wrongReady === 0 && sum(scores, 'extraReady') === 0,
  };
}
