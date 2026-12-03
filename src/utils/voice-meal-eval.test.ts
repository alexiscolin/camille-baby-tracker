import { describe, it, expect } from 'vitest';
import { describeFileMismatches, evalAudioMime, parseEvalExpectations, scoreEvalCase, summarizeEval } from './voice-meal-eval';
import type { EvalCaseScore, EvalExpectation } from './voice-meal-eval';
import type { CatalogEntry, VoiceDraft, VoiceMealResponse, VoiceQuestion } from '../types/voice-meal';
import type { MealItem } from '../types/food';

const catalog: CatalogEntry[] = [
  { id: 'okayu-7x', name: 'Okayu 7:1', usageCount: 0, allergens: [] },
  { id: 'okayu-5x', name: 'Okayu 5:1', usageCount: 0, allergens: [] },
  { id: 'egg-yolk', name: 'Egg yolk', usageCount: 0, allergens: ['egg'] },
  { id: 'egg-whole-boiled', name: 'Egg, whole, boiled', usageCount: 0, allergens: ['egg'] },
  { id: 'carrot-boiled', name: 'Carrot, boiled', usageCount: 0, allergens: [] },
  { id: 'tofu-silken', name: 'Silken tofu', usageCount: 0, allergens: ['soy'] },
];

const row = (foodId: string, extra: Partial<MealItem> = {}): MealItem => ({
  foodId, name: foodId, quantity: 1, unit: 'tsp', ...extra,
});
const question = (choiceIds: string[]): VoiceQuestion => ({
  id: 'q1', heard: 'egg', amountOpen: false,
  pick: { kind: 'variant', choices: choiceIds.map((foodId) => ({ foodId, name: foodId, label: foodId })) },
});
const draft = (ready: MealItem[], questions: VoiceQuestion[] = []): VoiceDraft => ({ transcript: '', ready, questions, hints: [] });
const response = (extra: Partial<VoiceMealResponse> = {}): VoiceMealResponse => ({
  transcript: '', mealSlot: null, time: null, daysAgo: null, weekday: null, dayOfMonth: null, month: null,
  dayVague: false, multipleMeals: false, mentionsReaction: false, items: [], ...extra,
});
const expectation = (items: EvalExpectation['items'], extra: Partial<EvalExpectation> = {}): EvalExpectation => ({
  file: 'a.m4a', items, ...extra,
});

describe('scoreEvalCase', () => {
  it('should count an exact ready row as correct', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'carrot-boiled' }]), response(), draft([row('carrot-boiled')]), catalog);
    expect(s).toMatchObject({ correct: 1, wrongReady: 0, variantMiss: 0, asked: 0, missed: 0, extraReady: 0 });
  });

  it('should count okayu-7x for okayu-5x as a variant miss, not a wrong food', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'okayu-5x' }]), response(), draft([row('okayu-7x')]), catalog);
    expect(s).toMatchObject({ variantMiss: 1, wrongReady: 0, correct: 0, missed: 0 });
  });

  it('should count egg-yolk for egg-whole-boiled as wrong because of the allergen', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'egg-whole-boiled' }]), response(), draft([row('egg-yolk')]), catalog);
    expect(s).toMatchObject({ wrongReady: 1, variantMiss: 0, correct: 0, extraReady: 0 });
  });

  it('should count an unrelated ready row for another expected food as wrong', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'carrot-boiled' }]), response(), draft([row('tofu-silken')]), catalog);
    expect(s).toMatchObject({ wrongReady: 1, missed: 0 });
  });

  it('should count an expected food offered among a question choices as asked', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'egg-whole-boiled' }]), response(), draft([], [question(['egg-yolk', 'egg-whole-boiled'])]), catalog);
    expect(s).toMatchObject({ asked: 1, missed: 0, wrongReady: 0, questions: 1 });
  });

  it('should count an expected food with no row and no question as missed', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'carrot-boiled' }]), response(), draft([]), catalog);
    expect(s).toMatchObject({ missed: 1, asked: 0 });
  });

  it('should count a hallucinated ready row as extraReady', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'carrot-boiled' }]), response(), draft([row('carrot-boiled'), row('tofu-silken')]), catalog);
    expect(s).toMatchObject({ correct: 1, extraReady: 1, wrongReady: 0 });
  });

  it('should score amount and acceptance only on correct rows', () => {
    const s = scoreEvalCase(
      expectation([
        { foodId: 'carrot-boiled', quantity: 2, unit: 'tsp', acceptance: 'all' },
        { foodId: 'okayu-5x', quantity: 1, unit: 'g', acceptance: 'half' },
      ]),
      response(),
      draft([row('carrot-boiled', { quantity: 2, unit: 'tsp', acceptance: 'most' }), row('okayu-7x', { quantity: 1, unit: 'g', acceptance: 'half' })]),
      catalog,
    );
    expect(s).toMatchObject({ amountRight: 1, amountTotal: 1, acceptanceRight: 0, acceptanceTotal: 1 });
  });

  it('should treat a wrong unit as a wrong amount', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'carrot-boiled', quantity: 2, unit: 'g' }]), response(), draft([row('carrot-boiled', { quantity: 2, unit: 'tsp' })]), catalog);
    expect(s).toMatchObject({ amountRight: 0, amountTotal: 1 });
  });

  it('should compare when fields on the raw response, one count per field given', () => {
    const s = scoreEvalCase(
      expectation([], { when: { daysAgo: 1, mealSlot: 'dinner' } }),
      response({ daysAgo: 1, mealSlot: 'lunch' }),
      draft([]),
      catalog,
    );
    expect(s).toMatchObject({ whenRight: 1, whenTotal: 2 });
  });

  it('should not count when fields that were not given', () => {
    const s = scoreEvalCase(expectation([]), response({ daysAgo: 1 }), draft([]), catalog);
    expect(s).toMatchObject({ whenRight: 0, whenTotal: 0 });
  });

  it('should report whether the mentioned reaction matches', () => {
    expect(scoreEvalCase(expectation([], { mentionsReaction: true }), response({ mentionsReaction: false }), draft([]), catalog).reactionRight).toBe(false);
    expect(scoreEvalCase(expectation([], { mentionsReaction: false }), response(), draft([]), catalog).reactionRight).toBe(true);
    expect(scoreEvalCase(expectation([]), response(), draft([]), catalog).reactionRight).toBeNull();
  });
});

const score = (extra: Partial<EvalCaseScore> = {}): EvalCaseScore => ({
  correct: 0, wrongReady: 0, variantMiss: 0, asked: 0, missed: 0, extraReady: 0,
  amountRight: 0, amountTotal: 0, acceptanceRight: 0, acceptanceTotal: 0, whenRight: 0, whenTotal: 0,
  questions: 0, reactionRight: null, ...extra,
});

describe('summarizeEval', () => {
  it('should pass when there is no wrong or extra ready row', () => {
    const s = summarizeEval([score({ correct: 2, questions: 1 }), score({ asked: 1, questions: 1 })], [100, 200]);
    expect(s).toMatchObject({ cases: 2, wrongReady: 0, pass: true, questionsPerMeal: 1 });
  });

  it('should fail on one wrong ready row', () => {
    expect(summarizeEval([score({ wrongReady: 1 })], [100]).pass).toBe(false);
  });

  it('should fail on one extra ready row', () => {
    expect(summarizeEval([score({ extraReady: 1 })], [100]).pass).toBe(false);
  });

  it('should compute rates over expected foods and given fields', () => {
    const s = summarizeEval(
      [score({ correct: 3, variantMiss: 1, amountRight: 1, amountTotal: 2, acceptanceRight: 1, acceptanceTotal: 1, whenRight: 1, whenTotal: 4 })],
      [100],
    );
    expect(s.variantMissRate).toBe(0.25);
    expect(s.amountAccuracy).toBe(0.5);
    expect(s.acceptanceAccuracy).toBe(1);
    expect(s.whenAccuracy).toBe(0.25);
  });

  it('should return null rates when nothing was expected', () => {
    const s = summarizeEval([score()], [100]);
    expect(s.variantMissRate).toBeNull();
    expect(s.amountAccuracy).toBeNull();
  });

  it('should compute nearest-rank percentiles', () => {
    const s = summarizeEval([score()], [400, 100, 300, 200, 1000]);
    expect(s.p50LatencyMs).toBe(300);
    expect(s.p95LatencyMs).toBe(1000);
  });

  it('should not pass with no cases', () => {
    expect(summarizeEval([], [])).toMatchObject({ cases: 0, questionsPerMeal: 0, p50LatencyMs: 0, p95LatencyMs: 0, pass: false });
  });

  it('should not pass when a case errored, even if the scored ones are clean', () => {
    const s = summarizeEval([score({ correct: 1 })], [100], { errors: 1, missing: 0 });
    expect(s).toMatchObject({ errors: 1, wrongReady: 0, pass: false });
  });

  it('should not pass when an expected file was not picked', () => {
    const s = summarizeEval([score({ correct: 1 })], [100], { errors: 0, missing: 2 });
    expect(s).toMatchObject({ missing: 2, pass: false });
  });

  it('should default errors and missing to zero', () => {
    expect(summarizeEval([score({ correct: 1 })], [100])).toMatchObject({ errors: 0, missing: 0, pass: true });
  });

  it('should count reaction results over the cases that state one', () => {
    const s = summarizeEval([score({ reactionRight: true }), score({ reactionRight: false }), score()], [1, 2, 3]);
    expect(s).toMatchObject({ reactionRight: 1, reactionTotal: 2 });
  });
});

describe('parseEvalExpectations', () => {
  it('should parse a valid list', () => {
    const list = parseEvalExpectations('[{"file":"a.m4a","items":[{"foodId":"carrot-boiled"}]}]');
    expect(list).toHaveLength(1);
  });

  it.each([
    ['not json', 'nope'],
    ['not an array', '{"file":"a"}'],
    ['entry without file', '[{"items":[]}]'],
    ['entry without items array', '[{"file":"a.m4a"}]'],
    ['item without foodId', '[{"file":"a.m4a","items":[{"quantity":1}]}]'],
  ])('should reject %s with one clear message', (_name, text) => {
    expect(() => parseEvalExpectations(text)).toThrow(/expectations\.json/);
  });
});

describe('describeFileMismatches', () => {
  it('should report listed-but-not-picked, picked-but-not-listed and duplicates', () => {
    const r = describeFileMismatches(['a.m4a', 'b.m4a', 'b.m4a'], ['a.m4a', 'c.m4a', 'c.m4a']);
    expect(r.missing).toEqual(['b.m4a', 'b.m4a']);
    expect(r.notes).toEqual(expect.arrayContaining([
      'Listed but not picked: b.m4a',
      'Picked but not listed: c.m4a',
      'Listed more than once: b.m4a',
      'Picked more than once: c.m4a',
    ]));
  });

  it('should report nothing when the sets match', () => {
    expect(describeFileMismatches(['a'], ['a'])).toEqual({ missing: [], notes: [] });
  });
});

describe('evalAudioMime', () => {
  it('should send .m4a files as audio/mp4 whatever the browser reports', () => {
    expect(evalAudioMime({ name: 'Memo.M4A', type: '' })).toBe('audio/mp4');
    expect(evalAudioMime({ name: 'memo', type: 'audio/x-m4a' })).toBe('audio/mp4');
  });

  it('should normalise other supported types', () => {
    expect(evalAudioMime({ name: 'a.webm', type: 'audio/webm;codecs=opus' })).toBe('audio/webm');
  });

  it('should return null for unsupported types', () => {
    expect(evalAudioMime({ name: 'a.txt', type: 'text/plain' })).toBeNull();
  });
});
