import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  createRequestPacer, describeFileMismatches, evalAudioMime, EVAL_REQUEST_SPACING_MS, parseEvalExpectations,
  parsePhotoEvalExpectations, scoreEvalCase, summarizeEval,
} from './voice-meal-eval';
import type { EvalCaseScore, EvalExpectation, PhotoEvalExpectation } from './voice-meal-eval';
import type { CatalogEntry, VoiceDraft, VoiceMealResponse, VoiceMealResponseItem, VoiceQuestion } from '../types/voice-meal';
import type { Acceptance, MealItem, ProductLabel } from '../types/food';
import { toVoiceDraft } from './voice-meal-draft';

const catalog: CatalogEntry[] = [
  { id: 'okayu-7x', name: 'Okayu 7:1', usageCount: 0, introduced: false, allergens: [] },
  { id: 'okayu-5x', name: 'Okayu 5:1', usageCount: 0, introduced: false, allergens: [] },
  { id: 'egg-yolk', name: 'Egg yolk', usageCount: 0, introduced: false, allergens: ['egg'] },
  { id: 'egg-whole-boiled', name: 'Egg, whole, boiled', usageCount: 0, introduced: false, allergens: ['egg'] },
  { id: 'carrot-boiled', name: 'Carrot, boiled', usageCount: 0, introduced: false, allergens: [] },
  { id: 'tofu-silken', name: 'Silken tofu', usageCount: 0, introduced: false, allergens: ['soy'] },
  { id: 'green-beans-boiled', name: 'Green beans, boiled', usageCount: 0, introduced: false, allergens: [] },
  { id: 'green-peas-boiled', name: 'Green peas, boiled', usageCount: 0, introduced: false, allergens: [] },
  { id: 'turnip-boiled', name: 'Turnip, boiled', usageCount: 0, introduced: false, allergens: [] },
  { id: 'turnip-greens-boiled', name: 'Turnip greens, boiled', usageCount: 0, introduced: false, allergens: [] },
];

const row = (foodId: string, extra: Partial<MealItem> = {}): MealItem => ({
  foodId, name: foodId, quantity: 1, unit: 'tsp', ...extra,
});
const question = (choiceIds: string[]): VoiceQuestion => ({
  id: 'q1', heard: 'egg', amountOpen: false,
  pick: { kind: 'variant', choices: choiceIds.map((foodId) => ({ foodId, name: foodId, label: foodId })) },
});
/** A « how much? » question: the food is settled, only the amount is asked. */
const amountQuestion = (foodId: string, extra: Partial<VoiceQuestion> = {}): VoiceQuestion => ({
  id: `q-${foodId}`, heard: foodId, amountOpen: true, food: { foodId, name: foodId, label: foodId }, ...extra,
});
const draft = (ready: MealItem[], questions: VoiceQuestion[] = []): VoiceDraft => ({ transcript: '', ready, questions, hints: [] });
const response = (extra: Partial<VoiceMealResponse> = {}): VoiceMealResponse => ({
  transcript: '', mealSlot: null, time: null, daysAgo: null, weekday: null, dayOfMonth: null, month: null,
  dayVague: false, multipleMeals: false, mentionsReaction: false, items: [], ...extra,
});
/** A food as the model said it: what she ate of it, or nothing said. */
const said = (foodId: string, acceptance: Acceptance | null, extra: Partial<VoiceMealResponseItem> = {}): VoiceMealResponseItem => ({
  heard: foodId, foodId, newFoodName: null, alternatives: [], quantity: null, unit: null, acceptance, foodUnit: null, pieceName: null, ...extra,
});
const expectation = (items: EvalExpectation['items'], extra: Partial<EvalExpectation> = {}): EvalExpectation => ({
  file: 'a.m4a', items, ...extra,
});

describe('scoreEvalCase', () => {
  it('should count an exact ready row as correct', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'carrot-boiled' }]), response(), draft([row('carrot-boiled')]), catalog);
    expect(s).toMatchObject({ correct: 1, wrongReady: 0, variantMiss: 0, asked: 0, missed: 0, extraReady: 0 });
  });

  it('should count a listed variant (okayu-7x for okayu-5x) as a variant miss, not a wrong food', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'okayu-5x', variants: ['okayu-7x'] }]), response(), draft([row('okayu-7x')]), catalog);
    expect(s).toMatchObject({ variantMiss: 1, wrongReady: 0, correct: 0, missed: 0 });
  });

  it('should count an unlisted food as wrong even when its id looks related', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'okayu-5x' }]), response(), draft([row('okayu-7x')]), catalog);
    expect(s).toMatchObject({ wrongReady: 1, variantMiss: 0 });
  });

  it.each([
    ['green peas for green beans', 'green-beans-boiled', 'green-peas-boiled'],
    ['turnip greens for turnip', 'turnip-boiled', 'turnip-greens-boiled'],
  ])('should count %s as a wrong food, not a variant miss', (_name, expected, got) => {
    const s = scoreEvalCase(expectation([{ foodId: expected }]), response(), draft([row(got)]), catalog);
    expect(s).toMatchObject({ wrongReady: 1, variantMiss: 0, correct: 0 });
  });

  it('should count egg-yolk for egg-whole-boiled as wrong because of the allergen, even if listed', () => {
    const s = scoreEvalCase(expectation([{ foodId: 'egg-whole-boiled', variants: ['egg-yolk'] }]), response(), draft([row('egg-yolk')]), catalog);
    expect(s).toMatchObject({ wrongReady: 1, variantMiss: 0, correct: 0, extraReady: 0 });
  });

  it('should score the food settled behind a how-much question like a row', () => {
    const right = scoreEvalCase(expectation([{ foodId: 'carrot-boiled' }]), response(), draft([], [amountQuestion('carrot-boiled')]), catalog);
    expect(right).toMatchObject({ correct: 1, missed: 0, wrongReady: 0, questions: 1 });

    const wrong = scoreEvalCase(expectation([{ foodId: 'carrot-boiled' }]), response(), draft([], [amountQuestion('tofu-silken')]), catalog);
    expect(wrong).toMatchObject({ wrongReady: 1, missed: 0, correct: 0 });

    const variant = scoreEvalCase(
      expectation([{ foodId: 'okayu-5x', variants: ['okayu-7x'] }]), response(), draft([], [amountQuestion('okayu-7x')]), catalog,
    );
    expect(variant).toMatchObject({ variantMiss: 1, wrongReady: 0 });

    const extra = scoreEvalCase(expectation([]), response(), draft([], [amountQuestion('tofu-silken')]), catalog);
    expect(extra).toMatchObject({ extraReady: 1 });
  });

  it('should count an expected amount behind a how-much question as a wrong amount', () => {
    const s = scoreEvalCase(
      expectation([{ foodId: 'carrot-boiled', quantity: 2, unit: 'tsp', acceptance: 'all' }]),
      response({ items: [said('carrot-boiled', 'all')] }),
      draft([], [amountQuestion('carrot-boiled', { acceptance: 'all' })]),
      catalog,
    );
    expect(s).toMatchObject({ correct: 1, amountRight: 0, amountTotal: 1, acceptanceRight: 1, acceptanceTotal: 1 });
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
      response({ items: [said('carrot-boiled', 'most'), said('okayu-7x', 'half')] }),
      draft([row('carrot-boiled', { quantity: 2, unit: 'tsp', acceptance: 'most' }), row('okayu-7x', { quantity: 1, unit: 'g', acceptance: 'half' })]),
      catalog,
    );
    expect(s).toMatchObject({ amountRight: 1, amountTotal: 1, acceptanceRight: 0, acceptanceTotal: 1 });
  });

  // The draft fills every row the model said nothing of with « all » (D1): read from the draft, a
  // model that never says what she ate scored 100 % on every « ate it all » case (regression audit, R2).
  it('should score what she ate from the model\'s answer, never the draft\'s default', () => {
    const res = response({ items: [said('carrot-boiled', null, { quantity: 2, unit: 'tsp' })] });
    const now = new Date(2026, 3, 1, 12, 0);
    const filled = toVoiceDraft(res, { catalog, existingFoodIds: [], capacity: 12, allowSlotTime: true, formDay: '2026-04-01', formTime: '12:00', now, saidAt: now });
    expect(filled.ready).toEqual([expect.objectContaining({ foodId: 'carrot-boiled', acceptance: 'all' })]);
    expect(scoreEvalCase(expectation([{ foodId: 'carrot-boiled', acceptance: 'all' }]), res, filled, catalog))
      .toMatchObject({ correct: 1, acceptanceRight: 0, acceptanceTotal: 1 });
    const told = response({ items: [said('carrot-boiled', 'all', { quantity: 2, unit: 'tsp' })] });
    expect(scoreEvalCase(expectation([{ foodId: 'carrot-boiled', acceptance: 'all' }]), told, filled, catalog))
      .toMatchObject({ acceptanceRight: 1, acceptanceTotal: 1 });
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
  questions: 0, reactionRight: null, labelRight: 0, labelExpected: 0, labelFalse: 0, productRight: 0, productTotal: 0, ...extra,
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

  it('should accept accepted variant ids on an item', () => {
    const list = parseEvalExpectations('[{"file":"a.m4a","items":[{"foodId":"okayu-5x","variants":["okayu-7x"]}]}]');
    expect(list[0].items[0].variants).toEqual(['okayu-7x']);
  });

  it.each([
    ['not json', 'nope'],
    ['not an array', '{"file":"a"}'],
    ['entry without file', '[{"items":[]}]'],
    ['entry without items array', '[{"file":"a.m4a"}]'],
    ['item without foodId', '[{"file":"a.m4a","items":[{"quantity":1}]}]'],
    ['variants that are not a list', '[{"file":"a.m4a","items":[{"foodId":"x","variants":"y"}]}]'],
    ['variants that are not strings', '[{"file":"a.m4a","items":[{"foodId":"x","variants":[1]}]}]'],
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

describe('createRequestPacer', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('should start requests at least 6.5 s apart, under the 10-a-minute per-user limit', async () => {
    vi.useFakeTimers({ now: 0 });
    expect(EVAL_REQUEST_SPACING_MS).toBe(6_500);
    const pace = createRequestPacer();
    const started: number[] = [];
    const run = async () => {
      for (let i = 0; i < 3; i++) {
        await pace();
        started.push(Date.now());
        await new Promise((resolve) => setTimeout(resolve, 1_000)); // a fast answer
      }
    };

    const done = run();
    await vi.advanceTimersByTimeAsync(20_000);
    await done;

    expect(started).toEqual([0, 6_500, 13_000]);
  });

  it('should not wait when the previous request already took longer than the spacing', async () => {
    vi.useFakeTimers({ now: 0 });
    const pace = createRequestPacer();
    await pace();
    vi.setSystemTime(8_000);

    await pace();

    expect(Date.now()).toBe(8_000);
  });
});

describe('scoring photos', () => {
  const photoCase = (items: PhotoEvalExpectation['items'], extra: Partial<PhotoEvalExpectation> = {}): PhotoEvalExpectation => ({
    files: ['pouch-front.jpg'], items, ...extra,
  });

  it('should take an optional food that was filled off extra, without counting it correct', () => {
    const s = scoreEvalCase(
      photoCase([{ foodId: 'carrot-boiled' }, { foodId: 'tofu-silken', optional: true }]),
      response(), draft([row('carrot-boiled'), row('tofu-silken')]), catalog,
    );
    expect(s).toMatchObject({ correct: 1, extraReady: 0, wrongReady: 0, missed: 0 });
  });

  it('should count nothing for an optional food that was not filled', () => {
    const s = scoreEvalCase(photoCase([{ foodId: 'carrot-boiled' }, { foodId: 'tofu-silken', optional: true }]), response(), draft([row('carrot-boiled')]), catalog);
    expect(s).toMatchObject({ correct: 1, missed: 0, asked: 0, extraReady: 0 });
  });

  it('should never pair a wrong food with an optional item', () => {
    const s = scoreEvalCase(photoCase([{ foodId: 'tofu-silken', optional: true }]), response(), draft([row('carrot-boiled')]), catalog);
    expect(s).toMatchObject({ wrongReady: 0, extraReady: 1 });
  });

  it('should take a listed variant of an optional food off extra too', () => {
    const s = scoreEvalCase(
      photoCase([{ foodId: 'okayu-5x', variants: ['okayu-7x'], optional: true }]), response(), draft([row('okayu-7x')]), catalog,
    );
    expect(s).toMatchObject({ variantMiss: 0, extraReady: 0, wrongReady: 0 });
  });

  it('should count the label allergens read, expected and invented when the case states them', () => {
    const s = scoreEvalCase(
      photoCase([], { labelAllergens: ['soy', 'wheat', 'milk'] }),
      response({ labelAllergens: ['soy', 'wheat', 'egg'] }), draft([]), catalog,
    );
    expect(s).toMatchObject({ labelRight: 2, labelExpected: 3, labelFalse: 1 });
  });

  it('should leave the label counts at zero when the case does not state label allergens', () => {
    const s = scoreEvalCase(photoCase([]), response({ labelAllergens: ['soy'] }), draft([]), catalog);
    expect(s).toMatchObject({ labelRight: 0, labelExpected: 0, labelFalse: 0 });
  });

  it('should sum label recall, invented allergens and prompt tokens per case, the pass rule unchanged', () => {
    const s = summarizeEval(
      [score({ correct: 1, labelRight: 2, labelExpected: 3, labelFalse: 1 }), score({ correct: 1, labelRight: 1, labelExpected: 1 })],
      [100, 200], {}, [3000, 5000],
    );
    expect(s.labelRecall).toBe(0.75);
    expect(s.labelFalse).toBe(1);
    expect(s.promptTokensPerCase).toBe(4000);
    expect(s.pass).toBe(true);
  });

  describe('label values', () => {
    const IRON = {
      energyKcal: 382, proteinG: 3.8, fatG: 0.9, carbsG: 89, fiberG: 0.5, sugarsG: 0, ironMg: 20.9, calciumMg: 0,
      zincMg: 0, sodiumMg: 170, potassiumMg: 0, vitaminAUgRae: 0, vitaminCMg: 0, vitaminDUg: 0, vitaminB12Ug: 0, folateUg: 0,
    };
    const productQuestion = (product: ProductLabel): VoiceQuestion => ({
      id: 'q-p', heard: 'りんごハイハイン', amountOpen: true,
      pick: { kind: 'unknown', choices: [{ foodId: 'senbei-apple', name: 'Senbei, apple', label: 'Add', isNew: true, product }] },
    });
    const stated = photoCase([], { product: { ironMg: 20, gramsPerPiece: 1.7 } });

    it('should count the iron and piece weight of the product offered, right within 5 %', () => {
      const close = productQuestion({ group: 'grain', allergens: [], nutrients: IRON, gramsPerPiece: 1.7 });
      expect(scoreEvalCase(stated, response(), draft([], [close]), catalog)).toMatchObject({ productRight: 2, productTotal: 2 });

      const off = productQuestion({ group: 'grain', allergens: [], nutrients: { ...IRON, ironMg: 21.5 }, gramsPerPiece: 1.8 });
      expect(scoreEvalCase(stated, response(), draft([], [off]), catalog)).toMatchObject({ productRight: 0, productTotal: 2 });
    });

    it('should count them wrong when no product was offered, or it has no nutrients', () => {
      expect(scoreEvalCase(stated, response(), draft([]), catalog)).toMatchObject({ productRight: 0, productTotal: 2 });
      const bare = productQuestion({ group: 'grain', allergens: [], nutrients: null, gramsPerPiece: 1.7 });
      expect(scoreEvalCase(stated, response(), draft([], [bare]), catalog)).toMatchObject({ productRight: 1, productTotal: 2 });
    });

    // The allergens saved with the product for good: the exact list, unknown (null) never right.
    it('should count the product allergens right only when they are the list the case states', () => {
      const withAllergens = photoCase([], { product: { allergens: ['wheat', 'soy'] } });
      const offered = (allergens: ProductLabel['allergens']) =>
        draft([], [productQuestion({ group: 'grain', allergens, nutrients: IRON, gramsPerPiece: 1.7 })]);
      expect(scoreEvalCase(withAllergens, response(), offered(['soy', 'wheat']), catalog)).toMatchObject({ productRight: 1, productTotal: 1 });
      for (const wrong of [['wheat'], ['wheat', 'soy', 'milk'], null] as const) {
        expect(scoreEvalCase(withAllergens, response(), offered(wrong === null ? null : [...wrong]), catalog), String(wrong))
          .toMatchObject({ productRight: 0, productTotal: 1 });
      }
    });

    // A pouch split into its foods, a product the list has: a label put on any food is wrong.
    it('should count a case that expects no product right only when no food carries one', () => {
      const none = photoCase([], { noProduct: true });
      expect(scoreEvalCase(none, response(), draft([]), catalog)).toMatchObject({ productRight: 1, productTotal: 1 });
      const carried = productQuestion({ group: 'grain', allergens: [], nutrients: IRON, gramsPerPiece: 1.7 });
      expect(scoreEvalCase(none, response(), draft([], [carried]), catalog)).toMatchObject({ productRight: 0, productTotal: 1 });
    });

    it('should leave the counts at zero when the case states no product', () => {
      expect(scoreEvalCase(photoCase([]), response(), draft([]), catalog)).toMatchObject({ productRight: 0, productTotal: 0 });
    });

    it('should sum them into one accuracy, null when no case states a product', () => {
      expect(summarizeEval([score({ productRight: 1, productTotal: 2 }), score({ productRight: 2, productTotal: 2 })], [1, 2])
        .productAccuracy).toBe(0.75);
      expect(summarizeEval([score({ correct: 1 })], [1]).productAccuracy).toBeNull();
    });
  });

  it('should return null label recall and tokens when nothing gives them', () => {
    const s = summarizeEval([score({ correct: 1 })], [100]);
    expect(s.labelRecall).toBeNull();
    expect(s.promptTokensPerCase).toBeNull();
  });
});

describe('parsePhotoEvalExpectations', () => {
  it('should parse a case of several photos with an optional item and label allergens', () => {
    const list = parsePhotoEvalExpectations(
      '[{"files":["a.jpg","b.jpg"],"items":[{"foodId":"carrot-boiled"},{"foodId":"onion","optional":true}],"labelAllergens":["wheat","soy"]}]',
    );
    expect(list[0]).toEqual({
      files: ['a.jpg', 'b.jpg'],
      items: [{ foodId: 'carrot-boiled' }, { foodId: 'onion', optional: true }],
      labelAllergens: ['wheat', 'soy'],
    });
  });

  it('should parse a product\'s stated iron and piece weight', () => {
    expect(parsePhotoEvalExpectations('[{"files":["a.jpg"],"items":[],"product":{"ironMg":20,"gramsPerPiece":1.7}}]')[0].product)
      .toEqual({ ironMg: 20, gramsPerPiece: 1.7 });
  });

  it('should parse a product\'s stated allergens, and a case that expects no product', () => {
    expect(parsePhotoEvalExpectations('[{"files":["a.jpg"],"items":[],"product":{"allergens":["wheat"]}}]')[0].product)
      .toEqual({ allergens: ['wheat'] });
    expect(parsePhotoEvalExpectations('[{"files":["a.jpg"],"items":[],"noProduct":true}]')[0].noProduct).toBe(true);
  });

  it.each([
    ['not an array', '{"files":["a.jpg"]}'],
    ['no files', '[{"items":[]}]'],
    ['empty files', '[{"files":[],"items":[]}]'],
    ['files that are not strings', '[{"files":[1],"items":[]}]'],
    ['no items array', '[{"files":["a.jpg"]}]'],
    ['item without foodId', '[{"files":["a.jpg"],"items":[{"optional":true}]}]'],
    ['variants that are not strings', '[{"files":["a.jpg"],"items":[{"foodId":"x","variants":[1]}]}]'],
    ['optional that is not a boolean', '[{"files":["a.jpg"],"items":[{"foodId":"x","optional":"yes"}]}]'],
    ['label allergens that are not a list', '[{"files":["a.jpg"],"items":[],"labelAllergens":"soy"}]'],
    ['an unknown label allergen', '[{"files":["a.jpg"],"items":[],"labelAllergens":["soya"]}]'],
    ['a product that is not an object', '[{"files":["a.jpg"],"items":[],"product":5}]'],
    ['a product value that is not a number', '[{"files":["a.jpg"],"items":[],"product":{"ironMg":"20"}}]'],
    ['a product value that is not positive', '[{"files":["a.jpg"],"items":[],"product":{"gramsPerPiece":0}}]'],
    ['product allergens that are not allergen keys', '[{"files":["a.jpg"],"items":[],"product":{"allergens":["soya"]}}]'],
    ['noProduct that is not true', '[{"files":["a.jpg"],"items":[],"noProduct":"yes"}]'],
    ['both a product and noProduct', '[{"files":["a.jpg"],"items":[],"product":{"ironMg":20},"noProduct":true}]'],
  ])('should reject %s with one clear message', (_name, text) => {
    expect(() => parsePhotoEvalExpectations(text)).toThrow(/photo-expectations\.json/);
  });
});
