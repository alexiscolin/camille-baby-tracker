import { describe, it, expect } from 'vitest';
import { ASSUMED_MILK_ML, referenceFor } from './nutrient-reference';
import { NUTRIENT_KEYS } from '../types/food';
import type { NutrientKey } from '../types/food';

const keyed = (ageMonths: number, sex: 'male' | 'female' = 'female') =>
  Object.fromEntries(referenceFor(ageMonths, sex).map((r) => [r.key, r])) as
    Record<NutrientKey, ReturnType<typeof referenceFor>[number]>;

describe('referenceFor', () => {
  it('should say nothing at all before weaning can start', () => {
    expect(referenceFor(4, 'female')).toEqual([]);
  });

  it('should show the diet from five months, when weaning may begin', () => {
    expect(referenceFor(5, 'female').length).toBeGreaterThan(0);
  });

  it('should grade the whole diet at five months, milk included', () => {
    // The 0-5 band describes what milk alone supplies, so comparing the total
    // diet against it is meaningful. What it cannot do is grade food on its own.
    expect(referenceFor(5, 'female').some((r) => r.kind === 'target')).toBe(true);
  });

  it('should start grading at six months', () => {
    expect(referenceFor(6, 'female').some((r) => r.kind === 'target')).toBe(true);
  });

  it('should cover every nutrient the grid draws, at every age', () => {
    for (const age of [5, 6, 8, 9, 11, 12, 17]) {
      const keys = referenceFor(age, 'male').map((r) => r.key);
      expect(new Set(keys), `age ${age}`).toEqual(new Set(NUTRIENT_KEYS));
      expect(keys.length, `age ${age}`).toBe(NUTRIENT_KEYS.length);
    }
  });

  it('should give iron the 2025 figure, which no longer splits by sex', () => {
    expect(keyed(8, 'male').ironMg.amount).toBe(4.5);
    expect(keyed(8, 'female').ironMg.amount).toBe(4.5);
    expect(keyed(11, 'female').ironMg.amount).toBe(4.5);
  });

  it('should never put a ceiling on iron, which the 2025 edition withdrew', () => {
    for (const age of [6, 9, 12]) {
      expect(keyed(age).ironMg.ceiling, `age ${age}`).toBeUndefined();
    }
  });

  it('should split energy by sex and by the two infant bands', () => {
    expect(keyed(7, 'male').energyKcal.amount).toBe(650);
    expect(keyed(7, 'female').energyKcal.amount).toBe(600);
    expect(keyed(10, 'male').energyKcal.amount).toBe(700);
    expect(keyed(10, 'female').energyKcal.amount).toBe(650);
  });

  it('should raise protein between the two infant bands', () => {
    expect(keyed(7).proteinG.amount).toBe(15);
    expect(keyed(10).proteinG.amount).toBe(25);
  });

  it('should not grade sodium while the guide only gives an adequacy figure', () => {
    expect(keyed(7).sodiumMg.kind).toBe('context');
    expect(keyed(10).sodiumMg.kind).toBe('context');
  });

  it('should turn salt into a ceiling once the guide sets one, and split it by sex', () => {
    const boy = keyed(14, 'male').sodiumMg;
    const girl = keyed(14, 'female').sodiumMg;
    expect(boy.kind).toBe('limit');
    // 3.0 g and 2.5 g of salt, as sodium.
    expect(boy.amount).toBeCloseTo(1181, 0);
    expect(girl.amount).toBeCloseTo(984, 0);
  });

  it('should carry the vitamin A ceiling at every age, because liver can pass it in grams', () => {
    for (const age of [6, 9, 12]) {
      expect(keyed(age).vitaminAUgRae.ceiling, `age ${age}`).toBe(600);
    }
  });

  it('should not invent a folate ceiling before the guide sets one', () => {
    expect(keyed(8).folateUg.ceiling).toBeUndefined();
    expect(keyed(14).folateUg.ceiling).toBe(200);
  });

  it('should leave the macronutrients with no published infant figure ungraded', () => {
    for (const key of ['fatG', 'carbsG', 'fiberG', 'sugarsG'] as const) {
      expect(keyed(8)[key].kind, key).toBe('context');
    }
  });

  it('should never publish a target of zero, which would grade every day as met', () => {
    for (const age of [6, 9, 12]) {
      for (const row of referenceFor(age, 'male')) {
        if (row.kind === 'context') continue;
        expect(row.amount, `${row.key} at ${age}`).toBeGreaterThan(0);
      }
    }
  });
});

describe('ASSUMED_MILK_ML', () => {
  it('should follow the volumes each band was actually derived from', () => {
    expect(ASSUMED_MILK_ML(5, 'breast')).toBe(780);
    expect(ASSUMED_MILK_ML(7, 'breast')).toBe(600);
    expect(ASSUMED_MILK_ML(10, 'breast')).toBe(450);
  });

  /**
   * The 基準哺乳量 is a breastfeeding figure. The formula makers' own feeding
   * tables put a bottle-fed baby far above it, and 450 ml is exactly the volume
   * at which every Japanese formula falls short of the iron requirement — so
   * carrying the breast figure over would invent an iron gap for a baby who
   * has none.
   */
  it('should not hand a bottle-fed baby a breastfeeding volume', () => {
    expect(ASSUMED_MILK_ML(7, 'formula')).toBeGreaterThan(ASSUMED_MILK_ML(7, 'breast'));
    expect(ASSUMED_MILK_ML(10, 'formula')).toBeGreaterThan(ASSUMED_MILK_ML(10, 'breast'));
  });

  it('should assume the band volume for cow\'s milk', () => {
    expect(ASSUMED_MILK_ML(14, 'cow')).toBe(450);
  });

  it('should keep a bottle-fed baby clear of the volume where formula stops covering iron', () => {
    // Every Japanese formula clears 4.5 mg/day at 600 ml and none does at 450.
    expect(ASSUMED_MILK_ML(10, 'formula')).toBeGreaterThan(600);
  });

  it('should treat mixed feeding as breast, the conservative side', () => {
    expect(ASSUMED_MILK_ML(7, 'mixed')).toBe(ASSUMED_MILK_ML(7, 'breast'));
  });

  it('should assume nothing once milk has stopped', () => {
    expect(ASSUMED_MILK_ML(14, 'none')).toBe(0);
  });
});

describe('referenceFor without a recorded sex', () => {
  it('should ask the most of the food on a floor, so a gap is never hidden', () => {
    // Energy at 6-8 months: 650 for a boy, 600 for a girl.
    const row = referenceFor(7).find((r) => r.key === 'energyKcal')!;
    expect(row.amount).toBe(650);
  });

  it('should take the tightest side of a ceiling, so it warns sooner', () => {
    // Salt at 1-2 years: under 3.0 g for a boy, under 2.5 g for a girl.
    const row = referenceFor(14).find((r) => r.key === 'sodiumMg')!;
    expect(row.amount).toBeCloseTo(984, 0);
  });
});

describe('the 0-5 month band', () => {
  it('should carry the published figures, not a blank row', () => {
    const r = keyed(5, 'female');
    expect(r.calciumMg.amount).toBe(200);
    expect(r.zincMg.amount).toBe(1.5);
    expect(r.vitaminDUg.amount).toBe(5.0);
    expect(r.folateUg.amount).toBe(40);
  });

  it('should split energy by sex, the only row at this age that does', () => {
    expect(keyed(5, 'male').energyKcal.amount).toBe(550);
    expect(keyed(5, 'female').energyKcal.amount).toBe(500);
  });

  it('should keep the vitamin A and D ceilings, which exist from birth', () => {
    expect(keyed(5).vitaminAUgRae.ceiling).toBe(600);
    expect(keyed(5).vitaminDUg.ceiling).toBe(25);
  });

  it('should not invent a folate ceiling, which is not set at this age', () => {
    expect(keyed(5).folateUg.ceiling).toBeUndefined();
  });

  /**
   * The guide rounds 0.273 mg/day up to 0.5 for iron, and the identical 0.273
   * down to 0.3 for copper. So 0.5 is a deliberate safety margin, not the
   * amount breast milk supplies — and dividing one by the other would mark
   * every exclusively breastfed baby as short of iron.
   */
  it('should work out iron before six months but never colour it', () => {
    expect(keyed(5).ironMg.kind).toBe('target');
    expect(keyed(5).ironMg.unbanded).toBe(true);
    expect(keyed(5).ironMg.amount).toBe(0.5);
  });

  it('should colour iron from six months, when the meals take over', () => {
    expect(keyed(6).ironMg.kind).toBe('target');
    expect(keyed(6).ironMg.unbanded).toBeUndefined();
  });

  it('should still not grade sodium, which is an adequacy figure here too', () => {
    expect(keyed(5).sodiumMg.kind).toBe('context');
  });
});
