import { describe, it, expect, vi } from 'vitest';
import { comparable, toVoiceDraft } from './voice-meal-draft';
import { slugify } from './slugify';
import { inferCustomFood, nameKey } from './custom-food';
import { parseVoiceMealResponse } from './voice-meal-response';
import { buildCatalog } from './voice-meal-catalog';
import { amountUnit, answerQuestion, askRow } from './voice-meal-questions';
import { FOOD_SEED } from '../data/food-seed';

// A pure function: building a draft must never start Firebase (no project config needed).
vi.mock('../services/firebase', () => {
  throw new Error('voice-meal-draft must not import services/firebase');
});
import type { CatalogEntry, DraftContext, FoodChoice, VoiceMealResponse, VoiceMealResponseItem } from '../types/voice-meal';
import type { Nutrients, ProductLabel } from '../types/food';

const CATALOG: CatalogEntry[] = [
  { id: 'carrot', name: 'Carrot', usageCount: 3, introduced: true, allergens: [] },
  { id: 'pumpkin', name: 'Pumpkin', usageCount: 0, introduced: false, allergens: [] },
  { id: 'tofu-silken', name: 'Silken tofu', usageCount: 12, introduced: true, allergens: ['soy'] },
  { id: 'tofu-firm', name: 'Firm tofu', usageCount: 2, introduced: true, allergens: ['soy'] },
  { id: 'okayu-7x', name: 'Okayu 7x', usageCount: 9, introduced: true, allergens: [] },
  { id: 'okayu-5x', name: 'Okayu 5x', usageCount: 1, introduced: true, allergens: [] },
  { id: 'egg-yolk', name: 'Egg yolk', usageCount: 5, introduced: true, allergens: ['egg'] },
  { id: 'egg-whole-boiled', name: 'Whole egg', usageCount: 0, introduced: false, allergens: ['egg'] },
  { id: 'egg-white', name: 'Egg white', usageCount: 1, introduced: true, allergens: ['egg'] },
  { id: 'banana', name: 'Banana (ripe)', usageCount: 4, introduced: true, allergens: [] },
];

const NOW = new Date(2026, 11, 3, 9, 0); // Thursday 2026-12-03

/** Said when answered, unless a test says otherwise. */
const ctx = (over: Partial<DraftContext> = {}): DraftContext => ({
  catalog: CATALOG, existingFoodIds: [], capacity: 12, allowSlotTime: true, formDay: '2026-12-03', formTime: '08:00',
  now: NOW, saidAt: over.now ?? NOW, ...over,
});

const item = (over: Partial<VoiceMealResponseItem> = {}): VoiceMealResponseItem => ({
  heard: 'carrot', foodId: 'carrot', newFoodName: null, alternatives: [],
  quantity: 2, unit: 'tsp', acceptance: null, foodUnit: null, pieceName: null, ...over,
});

/** As in a real answer, the transcript holds the words said for every food, unless a test sets it. */
const res = (over: Partial<VoiceMealResponse> = {}): VoiceMealResponse => {
  const items = over.items ?? [item()];
  return {
    transcript: items.map((i) => i.heard).join(', '), mealSlot: null, time: null, daysAgo: null, weekday: null,
    dayOfMonth: null, month: null, dayVague: false, multipleMeals: false, mentionsReaction: false, items, ...over,
  };
};

describe('toVoiceDraft', () => {
  describe('ready rows', () => {
    it('should turn a known food with a valid amount into a ready row with the catalog name', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'banane', foodId: 'banana', quantity: 20, unit: 'g' })] }), ctx());
      // Nothing heard about what she ate: eaten, all of it, as every new row starts.
      expect(d.ready).toEqual([{ foodId: 'banana', name: 'Banana (ripe)', quantity: 20, unit: 'g', acceptance: 'all' }]);
      expect(d.questions).toEqual([]);
      expect(d.hints).toEqual([]);
    });
    it('should keep acceptance on the row when given', () => {
      const d = toVoiceDraft(res({ items: [item({ acceptance: 'most' })] }), ctx());
      expect(d.ready[0].acceptance).toBe('most');
    });
    it('should carry the transcript', () => {
      expect(toVoiceDraft(res({ transcript: 'hello' }), ctx()).transcript).toBe('hello');
    });
    // « carrot, egg, banana »: the form draws the egg between them, as it was said.
    it('should say how many ready rows were said before each question', () => {
      const d = toVoiceDraft(res({ items: [
        item(), item({ heard: 'un œuf', foodId: 'egg-whole-boiled', alternatives: ['egg-yolk'] }), item({ heard: 'banane', foodId: 'banana' }),
      ] }), ctx());
      expect(d.ready.map((r) => r.foodId)).toEqual(['carrot', 'banana']);
      expect(d.questions.map((q) => q.afterRows)).toEqual([1]);
    });
  });

  describe('unknown food', () => {
    it('should ask when foodId is null, offering listed alternatives, most used first, then Add with the name it creates', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: 'kabocha maison', foodId: null, newFoodName: 'Home kabocha', alternatives: ['pumpkin', 'nope', 'carrot'] })],
      }), ctx());
      expect(d.ready).toEqual([]);
      expect(d.questions).toHaveLength(1);
      const q = d.questions[0];
      expect(q.heard).toBe('kabocha maison');
      expect(q.pick?.kind).toBe('unknown');
      expect(q.pick?.choices).toEqual([
        { foodId: 'carrot', name: 'Carrot', label: 'Carrot' },
        { foodId: 'pumpkin', name: 'Pumpkin', label: 'Pumpkin' },
        { isNew: true, foodId: 'home-kabocha', name: 'Home kabocha', label: 'Add “Home kabocha”' },
      ]);
      expect(q.food).toBeUndefined();
      expect(q.amountOpen).toBe(false);
    });
    it('should treat an id missing from the catalog as unknown and fall back to heard for the new name', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: '  kabocha  ', foodId: 'ghost' })] }), ctx());
      expect(d.questions[0].pick?.choices).toEqual([
        { isNew: true, foodId: 'kabocha', name: 'kabocha', label: 'Add “kabocha”' },
      ]);
    });
    it.each([
      ['de la purée maison', 'purée maison'],
      ['Du potimarron', 'potimarron'],
      ["de l'okara", 'okara'],
      ['des galettes', 'galettes'],
      ['une compote', 'compote'],
    ])('should name the new food « %s » without its article when the model gave no name', (heard, name) => {
      const d = toVoiceDraft(res({ items: [item({ heard, foodId: null })] }), ctx());
      expect(d.questions[0].pick?.choices.at(-1)).toMatchObject({ isNew: true, name, foodId: slugify(name) });
    });
    it('should fall back to heard when newFoodName is blank', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'kabocha', foodId: null, newFoodName: '   ' })] }), ctx());
      expect(d.questions[0].pick?.choices).toEqual([{ isNew: true, foodId: 'kabocha', name: 'kabocha', label: 'Add “kabocha”' }]);
    });
    it('should offer the catalog entry instead of Add as new when the new name matches its id', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'pumpkin', foodId: null, newFoodName: 'Pumpkin' })] }), ctx());
      expect(d.questions[0].pick?.choices).toEqual([{ foodId: 'pumpkin', name: 'Pumpkin', label: 'Pumpkin' }]);
    });
    it('should not repeat that catalog entry when it is already an alternative', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'pumpkin', foodId: null, newFoodName: 'Pumpkin', alternatives: ['pumpkin'] })] }), ctx());
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['pumpkin']);
    });
    it('should trim the new food name to 100 characters', () => {
      const long = 'a'.repeat(150);
      const d = toVoiceDraft(res({ items: [item({ foodId: null, newFoodName: long })] }), ctx());
      const add = d.questions[0].pick?.choices.find((c) => c.isNew);
      expect(add?.name).toHaveLength(100);
    });
    it('should offer no Add as new when the name is empty', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: '   ', foodId: null, alternatives: ['carrot'] })] }), ctx());
      expect(d.questions[0].pick?.choices).toEqual([{ foodId: 'carrot', name: 'Carrot', label: 'Carrot' }]);
    });
    it('should use short labels for alternatives', () => {
      const d = toVoiceDraft(res({ items: [item({ foodId: null, heard: 'bana', alternatives: ['banana'] })] }), ctx());
      expect(d.questions[0].pick?.choices[0]).toEqual({ foodId: 'banana', name: 'Banana (ripe)', label: 'Banana' });
    });
  });

  describe('variant question', () => {
    it('should ask for an ambiguous allergen food even when it is the family usual', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'tofu', foodId: 'tofu-silken', alternatives: ['tofu-firm'] })] }), ctx());
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.kind).toBe('variant');
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['tofu-silken', 'tofu-firm']);
    });
    it('should fill an ambiguous non-allergen food the family uses most', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'okayu', foodId: 'okayu-7x', alternatives: ['okayu-5x'] })] }), ctx());
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['okayu-7x']);
    });
    it('should ask when any alternative carries an allergen', () => {
      const catalog = [...CATALOG, { id: 'okayu-wheat', name: 'Wheat okayu', usageCount: 0, introduced: false, allergens: ['wheat' as const] }];
      const d = toVoiceDraft(res({ items: [item({ foodId: 'okayu-7x', alternatives: ['okayu-wheat'] })] }), ctx({ catalog }));
      expect(d.questions[0].pick?.kind).toBe('variant');
    });
    it('should ask when the chosen food was never used', () => {
      const d = toVoiceDraft(res({ items: [item({ foodId: 'pumpkin', alternatives: ['carrot'] })] }), ctx());
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['carrot', 'pumpkin']);
    });
    it('should ask when the chosen food carries an allergen, even against a less used allergen-free alternative', () => {
      const catalog: CatalogEntry[] = [
        { id: 'okayu-wheat', name: 'Wheat okayu', usageCount: 9, introduced: true, allergens: ['wheat'] },
        { id: 'okayu-plain', name: 'Plain okayu', usageCount: 1, introduced: true, allergens: [] },
      ];
      const d = toVoiceDraft(res({ items: [item({ foodId: 'okayu-wheat', alternatives: ['okayu-plain'] })] }), ctx({ catalog }));
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.kind).toBe('variant');
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['okayu-wheat', 'okayu-plain']);
    });
    it('should ask when the chosen food was never used, even if its alternative was not either', () => {
      const catalog: CatalogEntry[] = [
        { id: 'pumpkin', name: 'Pumpkin', usageCount: 0, introduced: false, allergens: [] },
        { id: 'kabocha', name: 'Kabocha', usageCount: 0, introduced: false, allergens: [] },
      ];
      const d = toVoiceDraft(res({ items: [item({ foodId: 'pumpkin', alternatives: ['kabocha'] })] }), ctx({ catalog }));
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.kind).toBe('variant');
    });
    it('should fill the chosen food when an allergen-free alternative is used exactly as often', () => {
      const catalog: CatalogEntry[] = [
        { id: 'okayu-7x', name: 'Okayu 7x', usageCount: 4, introduced: true, allergens: [] },
        { id: 'okayu-6x', name: 'Okayu 6x', usageCount: 4, introduced: true, allergens: [] },
      ];
      const d = toVoiceDraft(res({ items: [item({ foodId: 'okayu-7x', alternatives: ['okayu-6x'] })] }), ctx({ catalog }));
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['okayu-7x']);
    });
    it('should offer each choice once when the model repeats alternatives or the chosen id', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-yolk', 'egg-white', 'egg-white'] })],
      }), ctx());
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['egg-yolk', 'egg-white']);
    });
    it('should still ask when padding pushes the real alternative past the cap', () => {
      // Repeats, an unknown id and the chosen id itself must not use up the 3 alternatives.
      const parsed = parseVoiceMealResponse({
        ...res(),
        items: [item({ heard: 'egg', foodId: 'egg-yolk', alternatives: ['egg-yolk', 'egg-yolk', 'nope', 'egg-white'] })],
      });
      expect(parsed).not.toBeNull();
      const d = toVoiceDraft(parsed as VoiceMealResponse, ctx());
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['egg-yolk', 'egg-white']);
    });
    it('should offer at most 3 known alternatives besides the chosen food', () => {
      const d = toVoiceDraft(res({
        items: [item({ foodId: 'pumpkin', alternatives: ['ghost', 'carrot', 'carrot', 'banana', 'okayu-7x', 'okayu-5x'] })],
      }), ctx());
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['okayu-7x', 'banana', 'carrot', 'pumpkin']);
    });
    it('should ask when an alternative is used more than the chosen food', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'okayu', foodId: 'okayu-5x', alternatives: ['okayu-7x'] })] }), ctx());
      expect(d.questions[0].pick?.kind).toBe('variant');
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['okayu-7x', 'okayu-5x']);
    });
    it('should ignore unknown alternatives and the chosen id repeated as an alternative', () => {
      const d = toVoiceDraft(res({ items: [item({ foodId: 'okayu-7x', alternatives: ['ghost', 'okayu-7x'] })] }), ctx());
      expect(d.questions).toEqual([]);
      expect(d.ready).toHaveLength(1);
    });
    it('should always ask which egg when alternatives exist', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: 'egg', foodId: 'egg-yolk', alternatives: ['egg-whole-boiled', 'egg-white'] })],
      }), ctx());
      expect(d.questions[0].pick?.choices.map((c) => c.label)).toEqual(['Egg yolk', 'Egg white', 'Whole egg']);
    });
    it('should sort choices by usage then name', () => {
      // Whole egg and egg white both used once: the name decides, whatever the order they came in.
      const catalog = CATALOG.map((e) => (e.id === 'egg-whole-boiled' ? { ...e, usageCount: 1, introduced: true } : e));
      const d = toVoiceDraft(res({ items: [item({ heard: "de l'œuf", foodId: 'egg-whole-boiled', alternatives: ['egg-white', 'egg-yolk'] })] }), ctx({ catalog }));
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['egg-yolk', 'egg-white', 'egg-whole-boiled']);
    });
    it('should never pre-select a choice', () => {
      const d = toVoiceDraft(res({
        items: [
          item({ foodId: 'egg-yolk', alternatives: ['egg-white'] }),
          item({ heard: 'zzz', foodId: null }),
        ],
      }), ctx());
      expect(d.questions).toHaveLength(2);
      for (const q of d.questions) {
        expect(q.pick).toBeDefined();
        expect(q.food).toBeUndefined();
      }
    });
  });

  describe('first introduction of an allergen food', () => {
    // The real seed: every food is at usage 0 until the family's catalog says otherwise.
    const seed = (...inUse: string[]) =>
      buildCatalog([], FOOD_SEED).map((e) => (inUse.includes(e.id) ? { ...e, usageCount: 3, introduced: true } : e));
    const turkey = (over: Partial<VoiceMealResponseItem> = {}) =>
      item({ heard: 'de la dinde', foodId: 'chicken-breast-boiled', alternatives: [], ...over });

    it('should ask about « de la dinde » mapped to a chicken the family never logged', () => {
      const d = toVoiceDraft(res({ items: [turkey()] }), ctx({ catalog: seed() }));
      expect(d.ready).toEqual([]);
      expect(d.questions).toHaveLength(1);
      const q = d.questions[0];
      expect(q.pick?.kind).toBe('variant');
      expect(q.pick?.choices).toEqual([
        { foodId: 'chicken-breast-boiled', name: 'Chicken breast, skinless, boiled', label: 'Chicken breast', unit: 'tsp', seed: true },
        // The new food the unknown-food question offers, worded as a way out: Save creates « dinde ».
        { isNew: true, foodId: 'dinde', name: 'dinde', label: 'Something else: add “dinde”' },
      ]);
      expect(q).toMatchObject({ amountOpen: false, quantity: 2, unit: 'tsp' });
      expect(q.food).toBeUndefined();
    });
    // Why it is asked, said on the question: the family's first chicken.
    it('should say which allergen the food would be her first of', () => {
      const d = toVoiceDraft(res({ items: [turkey()] }), ctx({ catalog: seed() }));
      expect(d.questions[0].firstAllergens).toEqual(['chicken']);
    });
    // Egg yolk is eaten: a whole egg is still confirmed, but it is not her first egg.
    it('should not call an allergen already eaten in another food a first', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'un œuf', foodId: 'egg-whole-boiled', alternatives: ['egg-yolk'] })] }), ctx());
      expect(d.questions[0].pick?.kind).toBe('variant');
      expect(d.questions[0]).not.toHaveProperty('firstAllergens');
    });
    it('should name the new food from newFoodName when the model gave one', () => {
      const d = toVoiceDraft(res({ items: [turkey({ newFoodName: 'Turkey' })] }), ctx({ catalog: seed() }));
      expect(d.questions[0].pick?.choices.at(-1))
        .toEqual({ isNew: true, foodId: 'turkey', name: 'Turkey', label: 'Something else: add “Turkey”' });
    });
    // « Something else: add “Chicken mince” » beside « Chicken mince » reads as one food offered twice.
    it('should offer no way out named as a food already offered', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: '鶏肉', foodId: 'chicken-mince-cooked', newFoodName: 'Chicken mince', alternatives: ['chicken-breast-boiled'] })],
      }), ctx({ catalog: seed() }));
      const labels = d.questions[0].pick?.choices.map((c) => c.label);
      expect(labels).toEqual(['Chicken breast', 'Chicken mince']);
    });
    it('should offer, on a first « du lait », a new food whose English name still reads as milk', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: 'du lait', foodId: 'milk-whole', newFoodName: 'Milk', quantity: 50, unit: 'ml' })],
      }), ctx({ catalog: seed() }));
      const choices = d.questions[0].pick?.choices ?? [];
      expect(choices.map((c) => c.label)).toEqual(['Cow milk', 'Something else: add “Milk”']);
      const add = choices.find((c) => c.isNew);
      expect(inferCustomFood(add?.name ?? '').allergens).toEqual(['milk']);
    });
    it('should still confirm an allergen food that was served and refused but never eaten', () => {
      const refusedBefore: CatalogEntry[] = [
        { id: 'egg-yolk', name: 'Egg yolk', usageCount: 1, introduced: false, allergens: ['egg'] },
      ];
      const d = toVoiceDraft(res({
        items: [item({ heard: "jaune d'œuf", foodId: 'egg-yolk', acceptance: 'all' })],
      }), ctx({ catalog: refusedBefore }));
      expect(d.ready).toEqual([]);
      expect(d.questions).toHaveLength(1);
      expect(d.questions[0].pick?.kind).toBe('variant');
    });
    it('should fill the row as before once the family uses that food', () => {
      const d = toVoiceDraft(res({ items: [turkey()] }), ctx({ catalog: seed('chicken-breast-boiled') }));
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['chicken-breast-boiled']);
    });
    it('should ask the food first, then the amount, when no amount was said', () => {
      const d = toVoiceDraft(res({ items: [turkey({ quantity: null, unit: null })] }), ctx({ catalog: seed() }));
      expect(d.questions[0].pick?.kind).toBe('variant');
      expect(d.questions[0].amountOpen).toBe(true);
      expect(d.questions[0].food).toBeUndefined();
    });
    it('should keep the known alternatives, then the new food, among the choices', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-whole-boiled', 'egg-white-boiled'] })],
      }), ctx({ catalog: seed() }));
      const choices = d.questions[0].pick?.choices ?? [];
      expect(choices.filter((c) => !c.isNew).map((c) => c.foodId).sort())
        .toEqual(['egg-white-boiled', 'egg-whole-boiled', 'egg-yolk']);
      expect(choices.at(-1)).toMatchObject({ isNew: true, name: 'œuf' });
    });
    it('should ask even when the words are the food\'s exact name', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'silken tofu', foodId: 'silken-tofu', alternatives: [] })] }),
        ctx({ catalog: seed() }));
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.kind).toBe('variant');
    });
    it('should still fill silken tofu named explicitly once the family uses it', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'silken tofu', foodId: 'silken-tofu', alternatives: ['firm-tofu'] })] }),
        ctx({ catalog: seed('silken-tofu') }));
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['silken-tofu']);
    });
    it('should not ask about a never-logged food without an allergen', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'potiron', foodId: 'pumpkin', alternatives: [] })] }), ctx());
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['pumpkin']);
    });
    it('should skip it as a duplicate, not ask to add it as new, when that food is already in the form', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'du poulet', foodId: 'chicken-breast-boiled', alternatives: [] })] }),
        ctx({ catalog: seed(), existingFoodIds: ['chicken-breast-boiled'] }));
      expect(d.questions).toEqual([]);
      expect(d.hints).toEqual(['duplicate']);
    });
  });

  /**
   * Seen in production: « senbei » made the model choose the adult shoyu senbei with no
   * alternative, and the confirmation offered only that one. The other catalog foods named by the
   * words heard are offered too, on a question that is asked anyway.
   */
  describe('sibling choices', () => {
    const seed = (usage: Record<string, number> = {}) =>
      buildCatalog([], FOOD_SEED).map((e) => (usage[e.id] ? { ...e, usageCount: usage[e.id], introduced: true } : e));
    const ids = (d: ReturnType<typeof toVoiceDraft>) => d.questions[0]?.pick?.choices.filter((c) => !c.isNew).map((c) => c.foodId);

    it('should offer the baby senbei the family uses, then the shoyu senbei the model chose', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'senbei', foodId: 'senbei-shoyu', alternatives: [] })] }),
        ctx({ catalog: seed({ 'yasai-haihain': 6 }) }));
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.kind).toBe('variant');
      expect(ids(d)).toEqual(['yasai-haihain', 'senbei-shoyu']);
      expect(d.questions[0].pick?.choices.at(-1)).toMatchObject({ isNew: true });
    });

    it('should match after the article and across the Japanese name', () => {
      const catalog = seed({ 'yasai-haihain': 6 });
      const d = toVoiceDraft(res({ items: [item({ heard: 'des Senbei', foodId: 'senbei-shoyu', alternatives: [] })] }), ctx({ catalog }));
      expect(ids(d)).toEqual(['yasai-haihain', 'senbei-shoyu']);
      const ja = toVoiceDraft(res({ items: [item({ heard: 'ハイハイン', foodId: null, alternatives: [] })] }), ctx({ catalog }));
      expect(ids(ja)).toEqual(['yasai-haihain']);
    });

    it('should leave the tofu question as it was: « tofu » names too many foods to offer them all', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'tofu', foodId: 'silken-tofu', alternatives: ['firm-tofu'] })] }),
        ctx({ catalog: seed({ 'silken-tofu': 12, 'firm-tofu': 2, aburaage: 1 }) }));
      expect(ids(d)).toEqual(['silken-tofu', 'firm-tofu']);
    });

    it('should not fill a question that is not asked', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'senbei', foodId: 'yasai-haihain', alternatives: [] })] }),
        ctx({ catalog: seed({ 'yasai-haihain': 6 }) }));
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['yasai-haihain']);
    });

    it('should still skip « du senbei » when the shoyu senbei is already in the meal', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'du senbei', foodId: 'senbei-shoyu', alternatives: [] })] }),
        ctx({ catalog: seed({ 'yasai-haihain': 6 }), existingFoodIds: ['senbei-shoyu'] }));
      expect(d.questions).toEqual([]);
      expect(d.hints).toContain('duplicate');
    });

    it('should drop a question left with only siblings once a later food settles the ones the model named', () => {
      const d = toVoiceDraft(res({
        items: [
          // Asked: the bolo is an allergen. The shoyu senbei joins as a sibling.
          item({ heard: 'senbei', foodId: 'yasai-haihain', alternatives: ['tamago-bolo'] }),
          item({ heard: 'bolo', foodId: 'tamago-bolo', alternatives: [] }),
          item({ heard: 'haihain', foodId: 'yasai-haihain', alternatives: [] }),
        ],
      }), ctx({ catalog: seed({ 'yasai-haihain': 6, 'tamago-bolo': 3 }) }));
      expect(d.ready.map((r) => r.foodId)).toEqual(['tamago-bolo', 'yasai-haihain']);
      expect(d.questions).toEqual([]);
      expect(d.hints).toContain('duplicate');
    });

    it('should look nothing up for words under 4 characters: « ail » is not quail egg', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: "de l'ail", foodId: null, alternatives: [] })] }), ctx({ catalog: seed() }));
      expect(ids(d)).toEqual([]);
    });

    it('should offer the most used of the alternatives and siblings, within the alternatives cap', () => {
      const catalog: CatalogEntry[] = [
        { id: 'bolo', name: 'Biscuit bolo', usageCount: 0, introduced: false, allergens: ['egg'] },
        { id: 'biscuit-a', name: 'Biscuit A', usageCount: 1, introduced: true, allergens: [] },
        { id: 'biscuit-b', name: 'Biscuit B', usageCount: 5, introduced: true, allergens: [] },
        { id: 'biscuit-c', name: 'Biscuit C', usageCount: 3, introduced: true, allergens: [] },
        { id: 'carrot', name: 'Carrot', usageCount: 9, introduced: true, allergens: [] },
      ];
      const unknown = toVoiceDraft(res({ items: [item({ heard: 'biscuit', foodId: null, alternatives: ['carrot'] })] }), ctx({ catalog }));
      // Most used first, three in all.
      expect(ids(unknown)).toEqual(['carrot', 'biscuit-b', 'biscuit-c']);
    });

    // Capping before ordering cut the baby senbei the family uses for three foods it never logged.
    it('should not let the model alternatives push out the sibling the family uses', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: 'senbei', foodId: 'senbei-shoyu', alternatives: ['tamago-bolo', 'okayu-10x', 'udon-boiled'] })],
      }), ctx({ catalog: seed({ 'yasai-haihain': 6 }) }));
      expect(ids(d)?.[0]).toBe('yasai-haihain');
      expect(ids(d)).toContain('senbei-shoyu');
      expect(ids(d)).toHaveLength(4);
    });

    it('should order the foods offered for an unknown food by family use', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: 'senbei', foodId: null, newFoodName: 'Senbei', alternatives: ['senbei-shoyu'] })],
      }), ctx({ catalog: seed({ 'yasai-haihain': 6 }) }));
      expect(d.questions[0].pick?.kind).toBe('unknown');
      expect(ids(d)).toEqual(['yasai-haihain', 'senbei-shoyu']);
    });

    it('should keep the model alternatives before the siblings the family uses as much', () => {
      const catalog: CatalogEntry[] = [
        { id: 'biscuit-a', name: 'Biscuit A', usageCount: 2, introduced: true, allergens: [] },
        { id: 'biscuit-b', name: 'Biscuit B', usageCount: 2, introduced: true, allergens: [] },
        { id: 'pear', name: 'Pear', usageCount: 2, introduced: true, allergens: [] },
        { id: 'apple', name: 'Apple', usageCount: 2, introduced: true, allergens: [] },
      ];
      const d = toVoiceDraft(res({ items: [item({ heard: 'biscuit', foodId: null, alternatives: ['pear', 'apple'] })] }), ctx({ catalog }));
      expect(ids(d)).toEqual(['pear', 'apple', 'biscuit-a']);
    });

    it.each([
      ['豆腐', 'tofu-momen', 'tofu-kinu'],
      ['パン', 'shokupan', 'roll-bread'],
    ])('should look up a Japanese word of two characters, « %s »', (heard, first, second) => {
      const catalog: CatalogEntry[] = [
        { id: 'tofu-kinu', name: 'Silken tofu', nameJa: '絹ごし豆腐', usageCount: 1, introduced: true, allergens: ['soy'] },
        { id: 'tofu-momen', name: 'Firm tofu', nameJa: '木綿豆腐', usageCount: 2, introduced: true, allergens: ['soy'] },
        { id: 'shokupan', name: 'Shokupan', nameJa: '食パン', usageCount: 2, introduced: true, allergens: ['wheat'] },
        { id: 'roll-bread', name: 'Roll bread', nameJa: 'ロールパン', usageCount: 1, introduced: true, allergens: ['wheat'] },
      ];
      const d = toVoiceDraft(res({ items: [item({ heard, foodId: null, alternatives: [] })] }), ctx({ catalog }));
      expect(ids(d)).toEqual([first, second]);
    });

    // Two kana hide inside unrelated names: 鶏むね肉（皮なし）, すいか, えごま油, すもも. Each noise food is
    // given the most use, the worst case: it would sort first and push out a food the model named.
    it.each([
      ['なし', 'nashi', ['chicken-breast-boiled', 'chicken-thigh-boiled', 'shimeji-boiled']],
      ['いか', 'squid-boiled', ['watermelon']],
      ['ごま', 'sesame-ground', ['perilla-oil']],
      ['もも', 'peach', ['plum-sumomo', 'chicken-thigh-boiled', 'beef-thigh-lean-boiled']],
    ])('should look up two hiragana « %s » only at the start of a Japanese name', (heard, named, noise) => {
      const usage = Object.fromEntries(noise.map((id) => [id, 8]));
      const d = toVoiceDraft(res({ items: [item({ heard, foodId: null, alternatives: [named] })] }), ctx({ catalog: seed(usage) }));
      expect(ids(d)).toContain(named);
      for (const id of noise) expect(ids(d), id).not.toContain(id);
    });

    // Three kana or more are specific enough to match anywhere: ゆでうどん, しょうゆせんべい.
    it.each([
      ['うどん', ['udon-boiled', 'udon-dried']],
      ['せんべい', ['senbei-shoyu']],
    ])('should look up hiragana « %s » anywhere in a Japanese name', (heard, expected) => {
      const d = toVoiceDraft(res({ items: [item({ heard, foodId: null, alternatives: [] })] }), ctx({ catalog: seed() }));
      expect(ids(d)?.slice().sort()).toEqual(expected);
    });

    it('should still offer a hiragana prefix match: « ごま » finds ごま油', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'ごま', foodId: null, alternatives: ['sesame-ground'] })] }), ctx({ catalog: seed() }));
      expect(ids(d)).toEqual(['sesame-ground', 'sesame-oil']);
    });

    it('should still look up katakana anywhere in a name: « パン » finds ロールパン', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'パン', foodId: null, alternatives: [] })] }), ctx({ catalog: seed({ 'roll-bread': 2 }) }));
      expect(ids(d)?.[0]).toBe('roll-bread');
    });

    it('should not look up a single Japanese character', () => {
      const catalog: CatalogEntry[] = [
        { id: 'egg-yolk', name: 'Egg yolk', nameJa: '卵黄', usageCount: 1, introduced: true, allergens: ['egg'] },
        { id: 'egg-white', name: 'Egg white', nameJa: '卵白', usageCount: 1, introduced: true, allergens: ['egg'] },
      ];
      const d = toVoiceDraft(res({ items: [item({ heard: '卵', foodId: null, alternatives: [] })] }), ctx({ catalog }));
      expect(ids(d)).toEqual([]);
    });

    // The 40-piece ceiling invites counts past ten: « vingt senbei », « trente myrtilles ».
    it.each([
      'deux senbei', 'des senbeis', '3 senbei', 'onze senbei', 'dix-huit senbei', 'vingt senbei', 'trente senbei', 'quarante senbeis',
    ])('should look up « %s » without its count or plural', (heard) => {
      const d = toVoiceDraft(res({ items: [item({ heard, foodId: 'senbei-shoyu', alternatives: [] })] }),
        ctx({ catalog: seed({ 'yasai-haihain': 6 }) }));
      expect(ids(d)).toEqual(['yasai-haihain', 'senbei-shoyu']);
    });

    it('should offer no sibling once the words match more foods than a question shows', () => {
      const catalog: CatalogEntry[] = ['a', 'b', 'c', 'd', 'e'].map((x) => ({ id: `rice-${x}`, name: `Rice ${x}`, usageCount: 0, introduced: false, allergens: [] }));
      const d = toVoiceDraft(res({ items: [item({ heard: 'rice', foodId: null, alternatives: [] })] }), ctx({ catalog }));
      expect(ids(d)).toEqual([]);
    });
  });

  describe('alternative ids the catalog does not have', () => {
    // The real seed, with the chosen foods already in use: only the model's hesitation decides.
    const inUse = (...ids: string[]) =>
      buildCatalog([], FOOD_SEED).map((e) => (ids.includes(e.id) ? { ...e, usageCount: 3, introduced: true } : e));
    const choiceIds = (d: ReturnType<typeof toVoiceDraft>) => d.questions[0]?.pick?.choices.map((c) => c.foodId);

    it('should read a shortened id as the one catalog id that starts with it (« soba » → soba-boiled)', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'des nouilles', foodId: 'udon-boiled', alternatives: ['soba'] })] }),
        ctx({ catalog: inUse('udon-boiled') }));
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.kind).toBe('variant');
      expect(choiceIds(d)).toEqual(['udon-boiled', 'soba-boiled']);
    });
    it('should ask which egg when the other eggs are named without their suffix', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-whole', 'egg-white'] })] }),
        ctx({ catalog: inUse('egg-yolk') }));
      expect(d.ready).toEqual([]);
      expect(choiceIds(d)).toEqual(['egg-yolk', 'egg-white-boiled', 'egg-whole-boiled']);
    });
    it('should still ask about an allergen food when an alternative matches nothing', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['nonsense'] })] }),
        ctx({ catalog: inUse('egg-yolk') }));
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.kind).toBe('variant');
      expect(choiceIds(d)).toEqual(['egg-yolk']);
    });
    it('should not guess between several ids that start with the alternative', () => {
      // « udon » starts both udon-boiled and udon-dried: unresolved, so still a hesitation.
      const d = toVoiceDraft(res({ items: [item({ heard: 'des nouilles', foodId: 'soba-boiled', alternatives: ['udon'] })] }),
        ctx({ catalog: inUse('soba-boiled') }));
      expect(choiceIds(d)).toEqual(['soba-boiled']);
    });
    it('should not count an alternative that resolves to the chosen food as hesitation', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'des soba', foodId: 'soba-boiled', alternatives: ['soba'] })] }),
        ctx({ catalog: inUse('soba-boiled') }));
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['soba-boiled']);
    });
    it('should offer a shortened alternative on an unknown food too', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'nouilles maison', foodId: null, newFoodName: 'Homemade noodles', alternatives: ['soba'] })] }),
        ctx({ catalog: inUse() }));
      expect(choiceIds(d)).toEqual(['soba-boiled', 'homemade-noodles']);
    });
    it('should offer the one catalog food a shortened foodId starts with, next to Add (« soba » → soba-boiled)', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'des soba', foodId: 'soba', newFoodName: 'Soba', alternatives: [] })] }),
        ctx({ catalog: inUse() }));
      expect(d.ready).toEqual([]);
      // Still asked: the model's id is not exact, so it is a choice, never a ready row.
      expect(d.questions[0].pick?.kind).toBe('unknown');
      expect(choiceIds(d)).toEqual(['soba-boiled', 'soba']);
    });
    it('should not offer that catalog food twice when the model also listed it', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: 'des soba', foodId: 'soba', newFoodName: 'Soba', alternatives: ['soba-boiled', 'udon-boiled'] })],
      }), ctx({ catalog: inUse() }));
      expect(choiceIds(d)).toEqual(['soba-boiled', 'udon-boiled', 'soba']);
    });
    it('should not guess between several ids a shortened foodId starts with', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'des udon', foodId: 'udon', newFoodName: 'Udon', alternatives: [] })] }),
        ctx({ catalog: inUse() }));
      // Neither udon is chosen: both are offered as foods named by the words heard, next to Add.
      expect(d.ready).toEqual([]);
      expect([...(choiceIds(d) ?? [])].sort()).toEqual(['udon', 'udon-boiled', 'udon-dried']);
      expect(d.questions[0].pick?.choices.at(-1)).toMatchObject({ isNew: true, foodId: 'udon' });
    });
  });

  describe('variant named by the words', () => {
    const silkenTofu = (over: Partial<VoiceMealResponseItem> = {}) =>
      item({ heard: 'silken tofu', foodId: 'tofu-silken', alternatives: ['tofu-firm'], ...over });

    it('should fill a ready row when the words are the chosen food name, whatever the alternatives', () => {
      const d = toVoiceDraft(res({ items: [silkenTofu()] }), ctx());
      expect(d.questions).toEqual([]);
      expect(d.ready).toEqual([{ foodId: 'tofu-silken', name: 'Silken tofu', quantity: 2, unit: 'tsp', acceptance: 'all' }]);
    });
    it('should ask only how much when the words name the chosen food without an amount', () => {
      const d = toVoiceDraft(res({ items: [silkenTofu({ quantity: null, unit: null })] }), ctx());
      expect(d.ready).toEqual([]);
      expect(d.questions).toHaveLength(1);
      expect(d.questions[0].pick).toBeUndefined();
      expect(d.questions[0]).toMatchObject({ heard: 'silken tofu', amountOpen: true });
      expect(d.questions[0].food).toEqual({ foodId: 'tofu-silken', name: 'Silken tofu', label: 'Silken tofu' });
    });
    it.each(['tofu', 'du tofu', 'silken', 'silken tofu bio'])(
      'should still ask which one for « %s », which is not the name of the chosen food', (heard) => {
        const d = toVoiceDraft(res({ items: [silkenTofu({ heard })] }), ctx());
        expect(d.ready).toEqual([]);
        expect(d.questions[0].pick?.kind).toBe('variant');
        expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['tofu-silken', 'tofu-firm']);
      });
    it('should fill egg yolk when « egg yolk » is said, with the other eggs as alternatives', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: 'egg yolk', foodId: 'egg-yolk', alternatives: ['egg-white', 'egg-whole-boiled'], quantity: 1, unit: 'piece' })],
      }), ctx());
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['egg-yolk']);
    });
    it.each(['Silken Tofu', '  SILKEN   tofu. ', '« silken tofu »', '"Silken tofu!"'])(
      'should match « %s » ignoring case, spaces and surrounding punctuation', (heard) => {
        const d = toVoiceDraft(res({ items: [silkenTofu({ heard })] }), ctx());
        expect(d.questions).toEqual([]);
        expect(d.ready.map((r) => r.foodId)).toEqual(['tofu-silken']);
      });
    it.each(['du silken tofu', 'de la silken tofu', "de l'silken tofu", 'de l’ silken tofu', 'des silken tofu', 'un silken tofu', 'une silken tofu'])(
      'should match « %s » once the French article is dropped', (heard) => {
        const d = toVoiceDraft(res({ items: [silkenTofu({ heard })] }), ctx());
        expect(d.questions).toEqual([]);
        expect(d.ready.map((r) => r.foodId)).toEqual(['tofu-silken']);
      });
    it('should match a name said without its accents, after « des » or « de l\' »', () => {
      const catalog: CatalogEntry[] = [
        { id: 'pates-ble', name: 'Pâtes de blé', usageCount: 1, introduced: true, allergens: ['wheat'] },
        { id: 'pates-riz', name: 'Pâtes de riz', usageCount: 2, introduced: true, allergens: [] },
        { id: 'avoine-entiere', name: 'Avoine entière', usageCount: 1, introduced: true, allergens: [] },
        { id: 'avoine-fine', name: 'Avoine fine', usageCount: 3, introduced: true, allergens: [] },
      ];
      const d = toVoiceDraft(res({
        items: [
          item({ heard: 'des PATES DE BLE', foodId: 'pates-ble', alternatives: ['pates-riz'] }),
          item({ heard: 'de l’avoine entiere', foodId: 'avoine-entiere', alternatives: ['avoine-fine'] }),
        ],
      }), ctx({ catalog }));
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['pates-ble', 'avoine-entiere']);
    });
    it('should match the Japanese name of the chosen food', () => {
      const catalog = CATALOG.map((e) => (e.id === 'tofu-silken' ? { ...e, nameJa: '絹ごし豆腐' } : e));
      const d = toVoiceDraft(res({ items: [silkenTofu({ heard: '絹ごし豆腐' })] }), ctx({ catalog }));
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['tofu-silken']);
    });
    it('should still ask when the words are the name of an alternative, not of the chosen food', () => {
      const d = toVoiceDraft(res({ items: [silkenTofu({ heard: 'firm tofu' })] }), ctx());
      expect(d.questions[0].pick?.kind).toBe('variant');
    });
    it.each([
      // « もやし » is mung bean sprouts, and also inside 大豆もやし (soybean sprouts, soy).
      ['もやし', 'moyashi-boiled', 'soybean-sprouts-boiled'],
      // « もも » is peach, and also inside 鶏もも肉 (chicken thigh).
      ['もも', 'peach', 'chicken-thigh-boiled'],
    ])('should still ask for « %s » on the real seed: the words are part of an alternative\'s name', (heard, chosen, alternative) => {
      // The chosen food in use, so only the containment rule can ask.
      const catalog = buildCatalog([], FOOD_SEED).map((e) => (e.id === chosen ? { ...e, usageCount: 3, introduced: true } : e));
      const d = toVoiceDraft(res({ items: [item({ heard, foodId: chosen, alternatives: [alternative] })] }), ctx({ catalog }));
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.kind).toBe('variant');
      // The model's foods, plus the siblings two kana find: « もも » is also in 牛もも肉 and すもも.
      expect(d.questions[0].pick?.choices.filter((c) => !c.sibling).map((c) => c.foodId).sort()).toEqual([chosen, alternative].sort());
    });
    it('should still ask « du raisin » when the family never used raisin: a French word can be an English name', () => {
      // « raisin » is French for grapes, and the seed's English name of dried raisin.
      const catalog = buildCatalog([], FOOD_SEED);
      const d = toVoiceDraft(res({ items: [item({ heard: 'du raisin', foodId: 'raisin', alternatives: ['grape'] })] }), ctx({ catalog }));
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.kind).toBe('variant');
      expect(d.questions[0].pick?.choices.map((c) => c.foodId).sort()).toEqual(['grape', 'raisin']);
    });
    it('should still ask when heard is a name the model wrote, not words of the transcript', () => {
      const d = toVoiceDraft(res({ transcript: 'du tofu, deux cuillères', items: [silkenTofu({ heard: 'Silken tofu' })] }), ctx());
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.kind).toBe('variant');
    });
    it('should find the words inside a longer transcript, in any case or accent', () => {
      const d = toVoiceDraft(res({ transcript: 'Ce midi, DU SILKEN TOFU, deux cuillères.', items: [silkenTofu({ heard: 'silken tofu' })] }), ctx());
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['tofu-silken']);
    });
    it('should still ask when the words are inside an alternative\'s English name', () => {
      const catalog: CatalogEntry[] = [
        { id: 'apple', name: 'Apple', usageCount: 0, introduced: false, allergens: [] },
        { id: 'pineapple', name: 'Pineapple', usageCount: 0, introduced: false, allergens: [] },
      ];
      const d = toVoiceDraft(res({ items: [item({ heard: 'apple', foodId: 'apple', alternatives: ['pineapple'] })] }), ctx({ catalog }));
      expect(d.questions[0].pick?.kind).toBe('variant');
    });
  });

  describe('choices exclude foods already taken', () => {
    it('should drop a food already in the form from variant choices', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-whole-boiled', 'egg-white'] })] }),
        ctx({ existingFoodIds: ['egg-white'] }));
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['egg-yolk', 'egg-whole-boiled']);
    });
    it('should drop a food settled earlier in the draft from variant and unknown choices', () => {
      const d = toVoiceDraft(res({
        items: [item(), item({ heard: 'x', foodId: null, alternatives: ['carrot', 'banana'] })],
      }), ctx());
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['banana', 'x']);
    });
    it('should drop a taken food from unknown-food choices', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'x', foodId: null, alternatives: ['carrot', 'banana'] })] }),
        ctx({ existingFoodIds: ['carrot'] }));
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['banana', 'x']);
    });
    it('should still ask, with the one choice left, when the alternative is already in the form', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-white'] })] }),
        ctx({ existingFoodIds: ['egg-white'] }));
      expect(d.ready).toEqual([]);
      expect(d.questions).toHaveLength(1);
      expect(d.questions[0].pick?.kind).toBe('variant');
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['egg-yolk']);
      expect(d.hints).toEqual([]);
    });
    it('should never fill an allergen variant silently because the usual one is already in the form', () => {
      // « du tofu » on a copied meal that already holds silken tofu: the model picks firm tofu.
      const d = toVoiceDraft(res({ items: [item({ heard: 'du tofu', foodId: 'tofu-firm', alternatives: ['tofu-silken'] })] }),
        ctx({ existingFoodIds: ['tofu-silken'] }));
      expect(d.ready).toEqual([]);
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['tofu-firm']);
    });
    it('should skip a question as a duplicate when every choice was settled later in the dictation', () => {
      const d = toVoiceDraft(res({
        items: [
          item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-white'] }),
          item({ heard: 'un jaune', foodId: 'egg-yolk', quantity: 1, unit: 'piece' }),
          item({ heard: 'un blanc', foodId: 'egg-white', quantity: 1, unit: 'piece' }),
        ],
      }), ctx());
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['egg-yolk', 'egg-white']);
      expect(d.hints).toEqual(['duplicate']);
    });
    it('should not let an open variant question reserve the food the model guessed', () => {
      const d = toVoiceDraft(res({
        items: [
          item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-whole-boiled', 'egg-white'] }),
          item({ heard: 'du jaune', foodId: 'egg-yolk', quantity: 1, unit: 'piece' }),
        ],
      }), ctx());
      expect(d.ready.map((r) => r.foodId)).toEqual(['egg-yolk']);
      expect(d.questions).toHaveLength(1);
      // The yolk said explicitly later leaves the earlier question's choices.
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['egg-white', 'egg-whole-boiled']);
      expect(d.hints).toEqual([]);
    });
    it('should drop a food settled later by an amount question from an earlier question', () => {
      const d = toVoiceDraft(res({
        items: [
          item({ heard: 'x', foodId: null, alternatives: ['carrot', 'banana'] }),
          item({ heard: 'un peu de carotte', quantity: null }),
        ],
      }), ctx());
      expect(d.questions.map((q) => q.heard)).toEqual(['x', 'un peu de carotte']);
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['banana', 'x']);
    });
    it('should let an amount question reserve its food for the rest of the dictation', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: 'un peu de carotte', quantity: null }), item({ heard: '2 cuillères de carotte' })],
      }), ctx());
      expect(d.ready).toEqual([]);
      expect(d.questions.map((q) => q.heard)).toEqual(['un peu de carotte']);
      expect(d.hints).toEqual(['duplicate']);
    });
    it('should skip an unknown food whose name is a catalog food already in the form', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'potiron', foodId: null, newFoodName: 'Pumpkin' })] }),
        ctx({ existingFoodIds: ['pumpkin'] }));
      expect(d.questions).toEqual([]);
      expect(d.hints).toEqual(['duplicate']);
    });
    it('should skip an unknown food already typed in by hand as a new food', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'kabocha maison', foodId: null, newFoodName: 'Kabocha maison' })] }),
        ctx({ existingFoodIds: ['kabocha-maison'] }));
      expect(d.questions).toEqual([]);
      expect(d.hints).toEqual(['duplicate']);
    });
  });

  describe('amount', () => {
    it.each([
      ['null quantity', { quantity: null, unit: 'tsp' as const }],
      ['null unit', { quantity: 2, unit: null }],
      ['zero', { quantity: 0, unit: 'tsp' as const }],
      ['negative', { quantity: -1, unit: 'g' as const }],
      ['NaN', { quantity: NaN, unit: 'g' as const }],
      ['Infinity', { quantity: Infinity, unit: 'g' as const }],
      ['tsp above 30', { quantity: 31, unit: 'tsp' as const }],
      ['g above 300', { quantity: 301, unit: 'g' as const }],
      ['ml above 300', { quantity: 301, unit: 'ml' as const }],
      ['piece above 10', { quantity: 11, unit: 'piece' as const }],
    ])('should ask how much for %s', (_label, amount) => {
      const d = toVoiceDraft(res({ items: [item(amount)] }), ctx());
      expect(d.ready).toEqual([]);
      expect(d.questions).toHaveLength(1);
      expect(d.questions[0]).toMatchObject({ heard: 'carrot', amountOpen: true });
      expect(d.questions[0].pick).toBeUndefined();
      expect(d.questions[0].food).toEqual({ foodId: 'carrot', name: 'Carrot', label: 'Carrot' });
    });
    it.each([
      [30, 'tsp'], [300, 'g'], [300, 'ml'], [10, 'piece'],
    ] as const)('should accept the ceiling %s %s', (quantity, unit) => {
      const d = toVoiceDraft(res({ items: [item({ quantity, unit })] }), ctx());
      expect(d.ready).toHaveLength(1);
    });
    it('should keep a valid amount on a food question', () => {
      const d = toVoiceDraft(res({ items: [item({ foodId: 'egg-yolk', alternatives: ['egg-white'], quantity: 1, unit: 'piece' })] }), ctx());
      expect(d.questions[0]).toMatchObject({ amountOpen: false, quantity: 1, unit: 'piece' });
    });
    it.each([
      ['ml', 400, 'ml'], ['piece', 12, 'piece'], ['tsp', 31, 'tsp'],
    ] as const)('should ask in %s when only the number said was over the ceiling', (_label, quantity, unit) => {
      const d = toVoiceDraft(res({ items: [item({ heard: `${quantity} ${unit}`, quantity, unit })] }), ctx());
      expect(d.questions[0]).toMatchObject({ amountOpen: true, unit });
      expect(d.questions[0].quantity).toBeUndefined();
    });
    it.each([
      ['grams, which have no amounts to offer', { quantity: 400, unit: 'g' as const }],
      ['no number said', { quantity: null, unit: 'ml' as const }],
    ])('should ask in teaspoons for %s', (_label, amount) => {
      const d = toVoiceDraft(res({ items: [item(amount)] }), ctx());
      expect(d.questions[0].amountOpen).toBe(true);
      expect(d.questions[0].unit).toBeUndefined();
    });
    it('should not keep a rejected amount on the question', () => {
      const d = toVoiceDraft(res({ items: [item({ foodId: 'egg-yolk', alternatives: ['egg-white'], quantity: 9999, unit: 'g' })] }), ctx());
      expect(d.questions[0].amountOpen).toBe(true);
      expect(d.questions[0].quantity).toBeUndefined();
      expect(d.questions[0].unit).toBeUndefined();
    });
    describe('in the food natural unit', () => {
      // The real seed rows, so the ceilings are tested at the weights the app uses.
      const fromSeed = (id: string, usageCount: number): CatalogEntry => ({
        ...buildCatalog([], FOOD_SEED).find((e) => e.id === id)!, usageCount, introduced: usageCount > 0,
      });
      const counted = (id: string, gramsPerPiece: number): CatalogEntry => ({
        id, name: id, usageCount: 1, introduced: true, allergens: [], unit: 'piece', gramsPerPiece,
      });
      const units = ctx({
        catalog: [
          ...CATALOG, fromSeed('yasai-haihain', 4), fromSeed('strawberry', 2), fromSeed('blueberry', 2),
          fromSeed('milk-whole', 3), fromSeed('tamago-bolo', 3), fromSeed('raisin', 2),
          counted('three-grams', 3), counted('over-three-grams', 3.1),
        ],
      });

      it('should ask a vague amount of a counted food as 1, 2, 3 or 4 pieces', () => {
        const d = toVoiceDraft(res({ items: [item({ heard: 'du senbei', foodId: 'yasai-haihain', quantity: null, unit: null })] }), units);
        const q = d.questions[0];
        expect(q).toMatchObject({ amountOpen: true, unit: 'piece', food: { foodId: 'yasai-haihain', unit: 'piece' } });
        expect(amountUnit(q)).toBe('piece');
      });

      it('should ask a vague amount of a drink in ml', () => {
        const d = toVoiceDraft(res({ items: [item({ heard: 'du lait', foodId: 'milk-whole', quantity: null, unit: null })] }), units);
        expect(amountUnit(d.questions[0])).toBe('ml');
      });

      it('should still ask a vague amount of a spooned seed food in teaspoons', () => {
        const d = toVoiceDraft(res({ items: [item({ heard: 'du raisin', foodId: 'raisin', quantity: null, unit: null })] }), units);
        expect(d.questions[0].unit).toBe('tsp');
        expect(amountUnit(d.questions[0])).toBe('tsp');
      });

      it("should ask a family food with a learned teaspoon in teaspoons, with no chooser", () => {
        const learned: CatalogEntry = { id: 'mine', name: 'Mine', usageCount: 2, introduced: true, allergens: [], unit: 'tsp' };
        const d = toVoiceDraft(res({ items: [item({ heard: 'du mine', foodId: 'mine', quantity: null, unit: null })] }), { ...units, catalog: [...units.catalog, learned] });
        expect(d.questions[0]).toMatchObject({ amountOpen: true, unit: 'tsp' });
        expect(amountUnit(d.questions[0])).toBe('tsp');
      });

      it('should ask how a family food with no unit is given', () => {
        const d = toVoiceDraft(res({ items: [item({ quantity: null, unit: null })] }), units);
        expect(d.questions[0].unit).toBeUndefined();
        expect(amountUnit(d.questions[0])).toBeNull();
      });

      it('should keep the unit said when only its number was off', () => {
        const d = toVoiceDraft(res({ items: [item({ heard: 'du senbei', foodId: 'yasai-haihain', quantity: 50, unit: 'tsp' })] }), units);
        expect(d.questions[0]).toMatchObject({ amountOpen: true, unit: 'tsp' });
      });

      it.each([
        ['a 1.7 g senbei', 'yasai-haihain', 40, true],
        ['a 1.7 g senbei', 'yasai-haihain', 41, false],
        ['a 2.1 g blueberry', 'blueberry', 40, true],
        ['a 3 g piece', 'three-grams', 40, true],
        ['a 3.1 g piece', 'over-three-grams', 10, true],
        ['a 3.1 g piece', 'over-three-grams', 11, false],
        ['a 16.7 g strawberry', 'strawberry', 10, true],
        ['a 16.7 g strawberry', 'strawberry', 11, false],
      ] as const)('should cap pieces of %s at 40 only when a piece weighs 3 g or less (%s × %i)', (_label, foodId, quantity, ready) => {
        const d = toVoiceDraft(res({ items: [item({ heard: foodId, foodId, quantity, unit: 'piece' })] }), units);
        expect(d.ready.length, `${foodId} × ${quantity}`).toBe(ready ? 1 : 0);
      });

      it.each([
        ['« un biberon de lait »: pieces of a drink', 'milk-whole', 1, 'piece', 'ml'],
        ['« deux fraises »: millilitres of a counted food', 'strawberry', 2, 'ml', 'piece'],
      ] as const)('should ask in the natural unit when the unit said does not fit the food, %s', (_label, foodId, quantity, unit, asked) => {
        const d = toVoiceDraft(res({ items: [item({ heard: foodId, foodId, quantity, unit })] }), units);
        expect(d.ready).toEqual([]);
        expect(d.questions[0]).toMatchObject({ amountOpen: true, unit: asked, food: { foodId } });
        expect(d.questions[0].quantity).toBeUndefined();
      });

      // Without a piece weight a count would silently become 30 g a piece: 10 raisins, 300 g and 6.9 mg of iron.
      it.each([
        ['« 10 bolos »', 'tamago-bolo'],
        ['« 10 raisins secs »', 'raisin'],
      ])('should ask a count of a seed food that has no piece weight, %s, in teaspoons', (heard, foodId) => {
        const d = toVoiceDraft(res({ items: [item({ heard, foodId, quantity: 10, unit: 'piece' })] }), units);
        expect(d.ready).toEqual([]);
        expect(d.questions[0]).toMatchObject({ amountOpen: true, food: { foodId } });
        expect(d.questions[0].unit).toBe('tsp');
        expect(amountUnit(d.questions[0])).toBe('tsp');
      });

      it('should keep a count of a custom food, which a piece weighs 30 g for', () => {
        const d = toVoiceDraft(res({ items: [item({ heard: 'deux crêpes', foodId: 'carrot', quantity: 2, unit: 'piece' })] }), units);
        expect(d.ready).toEqual([{ foodId: 'carrot', name: 'Carrot', quantity: 2, unit: 'piece', acceptance: 'all' }]);
      });

      it('should keep a count of a seed food that has a piece weight', () => {
        const d = toVoiceDraft(res({ items: [item({ heard: 'deux fraises', foodId: 'strawberry', quantity: 2, unit: 'piece' })] }), units);
        expect(d.ready).toEqual([{ foodId: 'strawberry', name: expect.any(String), quantity: 2, unit: 'piece', acceptance: 'all' }]);
      });

      it('should ask the amount in the picked food natural unit', () => {
        const d = toVoiceDraft(res({ items: [item({ heard: 'senbei', foodId: null, quantity: null, unit: null, alternatives: ['yasai-haihain'] })] }), units);
        const choice = d.questions[0].pick!.choices.find((c) => c.foodId === 'yasai-haihain')!;
        expect(choice.unit).toBe('piece');
        expect(answerQuestion(d.questions[0], { type: 'food', choice }).done).toMatchObject({ amountOpen: true, unit: 'piece' });
      });
    });
    describe('a kept amount and the food picked', () => {
      const catalog = buildCatalog([], FOOD_SEED).map((e) => (e.id === 'yasai-haihain' ? { ...e, usageCount: 6, introduced: true } : e));
      const pick = (d: ReturnType<typeof toVoiceDraft>, find: (c: FoodChoice) => boolean | undefined) =>
        answerQuestion(d.questions[0], { type: 'food', choice: d.questions[0].pick!.choices.find(find)! });

      it('should not turn « trente senbei » into 30 shoyu senbei, 900 g, when Shoyu is picked', () => {
        const d = toVoiceDraft(res({
          items: [item({ heard: 'trente senbei', foodId: 'yasai-haihain', alternatives: ['senbei-shoyu'], quantity: 30, unit: 'piece' })],
        }), ctx({ catalog }));
        expect(d.questions[0]).toMatchObject({ amountOpen: false, quantity: 30, unit: 'piece' });

        // A shoyu senbei has no piece weight: the amount is asked on its row in its natural unit.
        expect(pick(d, (c) => c.foodId === 'senbei-shoyu').done).toMatchObject({ foodId: 'senbei-shoyu', amountOpen: true, quantity: 0, unit: 'tsp' });

        expect(pick(d, (c) => c.foodId === 'yasai-haihain').done).toMatchObject({ foodId: 'yasai-haihain', quantity: 30, unit: 'piece' });
      });

      it('should not keep 35 pieces, fine for a baby senbei, on the new food picked instead', () => {
        const d = toVoiceDraft(res({
          items: [item({ heard: 'senbei', foodId: 'yasai', newFoodName: 'Senbei', alternatives: [], quantity: 35, unit: 'piece' })],
        }), ctx({ catalog }));
        expect(d.questions[0]).toMatchObject({ amountOpen: false, quantity: 35, unit: 'piece' });

        // Only the number was off for a new food, whose piece ceiling is 10: asked in the pieces said.
        expect(pick(d, (c) => c.isNew).done).toMatchObject({ foodId: 'senbei', amountOpen: true, quantity: 0, unit: 'piece' });

        expect(pick(d, (c) => c.foodId === 'yasai-haihain').done).toMatchObject({ quantity: 35, unit: 'piece' });
      });
    });

    it('should keep acceptance on a question until it becomes a row', () => {
      const d = toVoiceDraft(res({ items: [item({ quantity: null, acceptance: 'half' })] }), ctx());
      expect(d.questions[0].acceptance).toBe('half');
    });
    it('should give each question a unique id', () => {
      const d = toVoiceDraft(res({ items: [item({ quantity: null }), item({ foodId: 'banana', quantity: null })] }), ctx());
      expect(d.questions[0].id).toBeTruthy();
      expect(d.questions[0].id).not.toBe(d.questions[1].id);
    });
  });

  describe('duplicates', () => {
    it('should skip a food said twice and hint', () => {
      const d = toVoiceDraft(res({ items: [item(), item({ heard: 'carottes' })] }), ctx());
      expect(d.ready).toHaveLength(1);
      expect(d.hints).toEqual(['duplicate']);
    });
    it('should skip a food already in the form', () => {
      const d = toVoiceDraft(res(), ctx({ existingFoodIds: ['carrot'] }));
      expect(d.ready).toEqual([]);
      expect(d.hints).toContain('duplicate');
    });
    it('should still ask about the other variants when the chosen one is already in the form', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-white', 'egg-whole-boiled'] })],
      }), ctx({ existingFoodIds: ['egg-yolk'] }));
      expect(d.ready).toEqual([]);
      expect(d.questions).toHaveLength(1);
      expect(d.questions[0].pick?.kind).toBe('variant');
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['egg-white', 'egg-whole-boiled']);
      expect(d.hints).toEqual([]);
    });
    it('should still ask about the other variants when the chosen one was said earlier in the dictation', () => {
      const d = toVoiceDraft(res({
        items: [
          item({ heard: 'un jaune', foodId: 'egg-yolk', quantity: 1, unit: 'piece' }),
          item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-white', 'egg-whole-boiled'] }),
        ],
      }), ctx());
      expect(d.ready.map((r) => r.foodId)).toEqual(['egg-yolk']);
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['egg-white', 'egg-whole-boiled']);
      expect(d.hints).toEqual([]);
    });
    it('should ask with the one variant left when the chosen tofu is already in the form', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'du tofu', foodId: 'tofu-firm', alternatives: ['tofu-silken'] })] }),
        ctx({ existingFoodIds: ['tofu-firm'] }));
      expect(d.questions[0].pick?.choices.map((c) => c.foodId)).toEqual(['tofu-silken']);
    });
    it('should skip a variant question as a duplicate when every variant is already in the form', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-white'] })] }),
        ctx({ existingFoodIds: ['egg-yolk', 'egg-white'] }));
      expect(d.questions).toEqual([]);
      expect(d.hints).toEqual(['duplicate']);
    });
    it('should skip as a duplicate, never add a row, when the chosen food is in the form and nothing needs asking', () => {
      const d = toVoiceDraft(res({ items: [item({ foodId: 'okayu-7x', alternatives: ['okayu-5x'] })] }),
        ctx({ existingFoodIds: ['okayu-7x'] }));
      expect(d.ready).toEqual([]);
      expect(d.questions).toEqual([]);
      expect(d.hints).toEqual(['duplicate']);
    });
    it('should skip as a duplicate when the words name a food already in the form', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'silken tofu', foodId: 'tofu-silken', alternatives: ['tofu-firm'] })] }),
        ctx({ existingFoodIds: ['tofu-silken'] }));
      expect(d.ready).toEqual([]);
      expect(d.questions).toEqual([]);
      expect(d.hints).toEqual(['duplicate']);
    });
    it('should not count a duplicate against the capacity', () => {
      const d = toVoiceDraft(res({ items: [item(), item({ foodId: 'banana' })] }),
        ctx({ existingFoodIds: ['carrot'], capacity: 1 }));
      expect(d.ready.map((r) => r.foodId)).toEqual(['banana']);
      expect(d.hints).toEqual(['duplicate']);
    });
    it('should skip an amount question for a food already said', () => {
      const d = toVoiceDraft(res({ items: [item(), item({ quantity: null })] }), ctx());
      expect(d.questions).toEqual([]);
      expect(d.hints).toEqual(['duplicate']);
    });
    it('should never treat unknown-food questions as duplicates', () => {
      const d = toVoiceDraft(res({ items: [item({ foodId: null, heard: 'a' }), item({ foodId: null, heard: 'a' })] }), ctx());
      expect(d.questions).toHaveLength(2);
      expect(d.hints).toEqual([]);
    });
  });

  describe('capacity', () => {
    it('should drop what does not fit, in response order, and hint overflow', () => {
      const d = toVoiceDraft(res({
        items: [item(), item({ foodId: null, heard: 'x' }), item({ foodId: 'banana' }), item({ foodId: 'okayu-7x' })],
      }), ctx({ capacity: 2 }));
      expect(d.ready.map((r) => r.foodId)).toEqual(['carrot']);
      expect(d.questions.map((q) => q.heard)).toEqual(['x']);
      expect(d.hints).toEqual(['overflow']);
    });
    // Nothing added at all must not read « the rest was skipped ».
    it('should say the meal is full when no food fits, the form already holding 12', () => {
      const d = toVoiceDraft(res(), ctx({ capacity: 0 }));
      expect(d.ready).toEqual([]);
      expect(d.hints).toEqual(['full']);
    });
    it('should not let a variant question that is already a duplicate take the last slot', () => {
      const d = toVoiceDraft(res({
        items: [
          item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-white'] }),
          item({ heard: 'banane', foodId: 'banana' }),
        ],
      }), ctx({ existingFoodIds: ['egg-yolk', 'egg-white'], capacity: 1 }));
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['banana']);
      expect(d.hints).toEqual(['duplicate']);
    });
    it('should give back the slot of a variant question once later foods settle all its choices', () => {
      const d = toVoiceDraft(res({
        items: [
          item({ heard: "de l'œuf", foodId: 'egg-yolk', alternatives: ['egg-white'] }),
          item({ heard: 'un jaune', foodId: 'egg-yolk', quantity: 1, unit: 'piece' }),
          item({ heard: 'un blanc', foodId: 'egg-white', quantity: 1, unit: 'piece' }),
          item({ heard: 'banane', foodId: 'banana' }),
        ],
      }), ctx({ capacity: 3 }));
      expect(d.questions).toEqual([]);
      expect(d.ready.map((r) => r.foodId)).toEqual(['egg-yolk', 'egg-white', 'banana']);
      expect(d.hints).toEqual(['duplicate']);
    });
    it('should keep 12 and hint overflow when the model lists 14 foods for an empty meal', () => {
      const catalog: CatalogEntry[] = Array.from({ length: 14 }, (_, i) => (
        { id: `food-${i}`, name: `Food ${i}`, usageCount: 1, introduced: true, allergens: [] }));
      const items = catalog.map((e) => item({ heard: e.name, foodId: e.id }));
      const d = toVoiceDraft(res({ items }), ctx({ catalog, capacity: 12 }));
      expect(d.ready.map((r) => r.foodId)).toEqual(catalog.slice(0, 12).map((e) => e.id));
      expect(d.questions).toEqual([]);
      expect(d.hints).toEqual(['overflow']);
    });
    it('should not hint overflow when everything fits exactly', () => {
      const d = toVoiceDraft(res({ items: [item(), item({ foodId: 'banana' })] }), ctx({ capacity: 2 }));
      expect(d.ready).toHaveLength(2);
      expect(d.hints).toEqual([]);
    });
  });

  describe('hints', () => {
    it('should hint a mentioned reaction', () => {
      expect(toVoiceDraft(res({ mentionsReaction: true }), ctx()).hints).toEqual(['reaction']);
    });
    it('should hint multiple meals', () => {
      expect(toVoiceDraft(res({ multipleMeals: true }), ctx()).hints).toEqual(['multiple-meals']);
    });
    it('should hint empty when there is neither row nor question', () => {
      expect(toVoiceDraft(res({ items: [] }), ctx()).hints).toEqual(['empty']);
    });
  });

  describe('day, slot and time', () => {
    it('should not apply day, slot or time in edit mode', () => {
      const d = toVoiceDraft(res({ daysAgo: 1, mealSlot: 'dinner', time: '19:00' }), ctx({ allowSlotTime: false }));
      expect(d.day).toBeUndefined();
      expect(d.mealSlot).toBeUndefined();
      expect(d.time).toBeUndefined();
      expect(d.hints).toEqual([]);
    });
    it('should add no day hint in edit mode even for a vague day', () => {
      const d = toVoiceDraft(res({ dayVague: true }), ctx({ allowSlotTime: false }));
      expect(d.hints).toEqual([]);
    });
    it('should apply the slot when said', () => {
      expect(toVoiceDraft(res({ mealSlot: 'lunch' }), ctx()).mealSlot).toBe('lunch');
    });
    it('should move « hier soir » to yesterday at 18:00', () => {
      const d = toVoiceDraft(res({ daysAgo: 1, mealSlot: 'dinner', time: null }), ctx());
      expect(d.day).toBe('2026-12-02');
      expect(d.time).toBe('18:00');
      expect(d.mealSlot).toBe('dinner');
      expect(d.hints).toEqual(['day-changed']);
    });
    it('should default « ce midi » to 12:00 today', () => {
      const d = toVoiceDraft(res({ daysAgo: 0, mealSlot: 'lunch' }), ctx({ now: new Date(2026, 11, 3, 13, 0) }));
      expect(d.time).toBe('12:00');
      expect(d.day).toBeUndefined();
      expect(d.hints).toEqual([]);
    });
    it('should keep the form time when the slot default is still ahead today', () => {
      const d = toVoiceDraft(res({ mealSlot: 'dinner' }), ctx({ now: new Date(2026, 11, 3, 17, 0) }));
      expect(d.time).toBeUndefined();
      expect(d.hints).toEqual([]);
    });
    it('should default breakfast to 08:00 and snack to 16:00', () => {
      const now = new Date(2026, 11, 3, 20, 0);
      expect(toVoiceDraft(res({ mealSlot: 'breakfast' }), ctx({ now })).time).toBe('08:00');
      expect(toVoiceDraft(res({ mealSlot: 'snack' }), ctx({ now })).time).toBe('16:00');
    });
    it('should prefer a said time over the slot default', () => {
      const d = toVoiceDraft(res({ time: '19:30', mealSlot: 'dinner', daysAgo: 1 }), ctx());
      expect(d.time).toBe('19:30');
    });
    it('should apply a said time without a slot', () => {
      expect(toVoiceDraft(res({ time: '08:15' }), ctx()).time).toBe('08:15');
    });
    it('should reject a time later than now on today and hint', () => {
      const d = toVoiceDraft(res({ time: '10:00' }), ctx());
      expect(d.time).toBeUndefined();
      expect(d.hints).toEqual(['time-rejected']);
    });
    it('should not swap a rejected said time for the slot default', () => {
      const d = toVoiceDraft(res({ time: '10:00', mealSlot: 'breakfast' }), ctx());
      expect(d.time).toBeUndefined();
      expect(d.hints).toEqual(['time-rejected']);
    });
    it('should allow a time equal to now on today', () => {
      expect(toVoiceDraft(res({ time: '09:00' }), ctx()).time).toBe('09:00');
    });
    it('should accept the same time on a past day', () => {
      const d = toVoiceDraft(res({ time: '10:00', daysAgo: 1 }), ctx());
      expect(d.time).toBe('10:00');
      expect(d.hints).toEqual(['day-changed']);
    });
    it('should compare against today when the form is on today and no day was said', () => {
      expect(toVoiceDraft(res({ time: '23:00' }), ctx()).hints).toEqual(['time-rejected']);
    });
    it('should not reject a said time when the form is on a past day and no day was said', () => {
      expect(toVoiceDraft(res({ time: '23:00' }), ctx({ formDay: '2026-12-01' })).time).toBe('23:00');
    });
    it('should hint a badly formatted said time and apply no time at all', () => {
      const d = toVoiceDraft(res({ time: '19h30', mealSlot: 'dinner', daysAgo: 1 }), ctx());
      expect(d.time).toBeUndefined();
      expect(d.hints).toContain('time-rejected');
    });
    it('should apply no day, slot, time or day hint when there is nothing to fill', () => {
      const said = { daysAgo: 1, mealSlot: 'dinner' as const, time: '19:00' };
      for (const items of [[], [item()]]) {
        const d = toVoiceDraft(res({ ...said, items }), ctx({ existingFoodIds: ['carrot'] }));
        expect(d.day).toBeUndefined();
        expect(d.mealSlot).toBeUndefined();
        expect(d.time).toBeUndefined();
        expect(d.hints).not.toContain('day-changed');
        expect(d.hints).not.toContain('time-rejected');
      }
    });
    it('should not hint empty when everything was skipped as duplicate or overflow', () => {
      expect(toVoiceDraft(res(), ctx({ existingFoodIds: ['carrot'] })).hints).toEqual(['duplicate']);
      expect(toVoiceDraft(res(), ctx({ capacity: 0 })).hints).toEqual(['full']);
    });
    it.each(['24:00', '9:30', '12:60', '', '19:30:00', '119:30', ' 19:30'])('should reject the time %j', (time) => {
      const d = toVoiceDraft(res({ time, daysAgo: 1 }), ctx());
      expect(d.time).toBeUndefined();
      expect(d.hints).toContain('time-rejected');
    });
    it('should move to today when the form was opened on a past day', () => {
      const d = toVoiceDraft(res({ daysAgo: 0 }), ctx({ formDay: '2026-12-01' }));
      expect(d.day).toBe('2026-12-03');
      expect(d.hints).toEqual(['day-changed']);
    });
    it('should read « hier soir » said at 23:59 and answered after midnight as the day before the day it was said', () => {
      const d = toVoiceDraft(res({ daysAgo: 1, mealSlot: 'dinner' }), ctx({
        formDay: '2026-12-03', formTime: '23:50', saidAt: new Date(2026, 11, 3, 23, 59), now: new Date(2026, 11, 4, 0, 0, 4),
      }));
      expect(d.day).toBe('2026-12-02');
      expect(d.time).toBe('18:00');
      expect(d.hints).toEqual(['day-changed']);
    });
    it('should keep « ce soir » said at 23:59 on that evening when the answer comes after midnight', () => {
      const d = toVoiceDraft(res({ daysAgo: 0, mealSlot: 'dinner' }), ctx({
        formDay: '2026-12-03', formTime: '23:50', saidAt: new Date(2026, 11, 3, 23, 59), now: new Date(2026, 11, 4, 0, 0, 4),
      }));
      expect(d.day).toBeUndefined();
      expect(d.time).toBe('18:00');
      expect(d.hints).toEqual([]);
    });
    it('should still reject a said time later than the answer, not than the words', () => {
      // Typed at 10:00, answered at 10:20: « à 10 h 15 » is in the past by then.
      const said = new Date(2026, 11, 3, 10, 0);
      expect(toVoiceDraft(res({ time: '10:15' }), ctx({ saidAt: said, now: new Date(2026, 11, 3, 10, 20) })).time).toBe('10:15');
      expect(toVoiceDraft(res({ time: '10:25' }), ctx({ saidAt: said, now: new Date(2026, 11, 3, 10, 20) })).hints)
        .toEqual(['time-rejected']);
    });
    it('should not move the day when the meal would land after now (said after midnight)', () => {
      // Opened at 23:50 on Dec 3; « ce soir » said and analysed at 00:05 on Dec 4; the 18:00 default is ahead.
      const d = toVoiceDraft(res({ daysAgo: 0, mealSlot: 'dinner' }), ctx({
        formDay: '2026-12-03', formTime: '23:50', now: new Date(2026, 11, 4, 0, 5),
      }));
      expect(d.day).toBeUndefined();
      expect(d.time).toBeUndefined();
      expect(d.mealSlot).toBe('dinner');
      expect(d.hints).toEqual(['day-unclear']);
    });
    it('should move the day when the form time is not later than now', () => {
      const d = toVoiceDraft(res({ daysAgo: 0 }), ctx({
        formDay: '2026-12-03', formTime: '00:05', now: new Date(2026, 11, 4, 0, 5),
      }));
      expect(d.day).toBe('2026-12-04');
      expect(d.hints).toEqual(['day-changed']);
    });
    it('should keep the form day when no day was said', () => {
      const d = toVoiceDraft(res(), ctx({ formDay: '2026-12-01' }));
      expect(d.day).toBeUndefined();
      expect(d.hints).toEqual([]);
    });
    it('should hint and set no time for an unclear day', () => {
      const d = toVoiceDraft(res({ dayVague: true, mealSlot: 'lunch', time: '12:30' }), ctx());
      expect(d.mealSlot).toBe('lunch');
      expect(d.day).toBeUndefined();
      expect(d.time).toBeUndefined();
      expect(d.hints).toEqual(['day-unclear']);
    });
  });

  // « des biscuits à l'avoine »: the model knows biscuits are counted, so the parent is asked how
  // many, never how they are given.
  describe('how the model says a food is given', () => {
    const BISCUIT = { one: 'biscuit', other: 'biscuits' };
    const oatBiscuits: CatalogEntry = { id: 'oat-biscuits', name: 'Oat biscuits', usageCount: 2, introduced: true, allergens: [] };
    const told = ctx({ catalog: [...buildCatalog([], FOOD_SEED), oatBiscuits] });
    const newBiscuits = (over: Partial<VoiceMealResponseItem> = {}) => item({
      heard: "des biscuits à l'avoine", foodId: null, newFoodName: 'oat biscuits', foodUnit: 'piece', pieceName: 'biscuit',
      quantity: 2, unit: 'piece', ...over,
    });
    const addOf = (d: ReturnType<typeof toVoiceDraft>) => d.questions[0].pick!.choices.find((c) => c.isNew)!;

    describe('a new food', () => {
      // Its catalog row is a fresh one: no family food of that slug yet.
      const fresh = ctx();

      it('should carry the unit and noun on its Add choice', () => {
        const d = toVoiceDraft(res({ items: [newBiscuits()] }), fresh);
        expect(addOf(d)).toEqual({
          isNew: true, foodId: 'oat-biscuits', name: 'oat biscuits', label: 'Add “oat biscuits”', unit: 'piece', pieceName: BISCUIT, unitFromModel: true,
        });
      });

      it('should make a row of 2 pieces once Add is picked, the unit and noun kept in memory', () => {
        const d = toVoiceDraft(res({ items: [newBiscuits()] }), fresh);
        expect(d.questions[0]).toMatchObject({ amountOpen: false, quantity: 2, unit: 'piece' });
        expect(answerQuestion(d.questions[0], { type: 'food', choice: addOf(d) }).done).toEqual({
          foodId: 'oat-biscuits', name: 'oat biscuits', quantity: 2, unit: 'piece', acceptance: 'all', foodUnit: 'piece', pieceName: BISCUIT,
        });
      });

      it('should ask how many in pieces, with no chooser, when no amount was said', () => {
        const d = toVoiceDraft(res({ items: [newBiscuits({ quantity: null, unit: null })] }), fresh);
        expect(answerQuestion(d.questions[0], { type: 'food', choice: addOf(d) }).done)
          .toMatchObject({ amountOpen: true, unit: 'piece', foodUnit: 'piece', pieceName: BISCUIT });
      });

      it.each([
        ['a spooned food', { foodUnit: 'tsp' as const, pieceName: 'biscuit' }, 'tsp'],
        ['a drink', { foodUnit: 'ml' as const, pieceName: null }, 'ml'],
      ])('should give %s no noun', (_label, over, unit) => {
        const d = toVoiceDraft(res({ items: [newBiscuits({ ...over, quantity: null, unit: null })] }), fresh);
        expect(addOf(d)).toMatchObject({ unit });
        expect(addOf(d)).not.toHaveProperty('pieceName');
      });

      it('should ask how it is given when the model did not say', () => {
        const d = toVoiceDraft(res({ items: [newBiscuits({ foodUnit: null, pieceName: null, quantity: null, unit: null })] }), fresh);
        expect(addOf(d)).not.toHaveProperty('unit');
        expect(answerQuestion(d.questions[0], { type: 'food', choice: addOf(d) }).done).toMatchObject({ amountOpen: true, unitOpen: true });
      });

      // A noun the guard drops leaves the unit: the food is counted in plain « pieces ».
      it('should count a food whose noun was junk in plain pieces', () => {
        const raw = res({ items: [newBiscuits({ quantity: null, unit: null, pieceName: '2 biscuits!' })] });
        const d = toVoiceDraft(parseVoiceMealResponse(raw)!, fresh);
        expect(addOf(d)).toMatchObject({ unit: 'piece' });
        expect(addOf(d)).not.toHaveProperty('pieceName');
      });
    });

    describe('a family food with no unit yet', () => {
      it('should ask its amount in the unit the model gave, with its noun, with no chooser', () => {
        const d = toVoiceDraft(res({
          items: [item({ heard: 'des biscuits', foodId: 'oat-biscuits', foodUnit: 'piece', pieceName: 'biscuit', quantity: null, unit: null })],
        }), told);
        const q = d.questions[0];
        expect(q).toMatchObject({ amountOpen: true, unit: 'piece', food: { foodId: 'oat-biscuits', unit: 'piece', pieceName: BISCUIT } });
        expect(amountUnit(q)).toBe('piece');
        expect(askRow({ ...q, food: q.food! })).toMatchObject({ foodUnit: 'piece', pieceName: BISCUIT });
      });

      it('should keep the unit and noun on its ready row', () => {
        const d = toVoiceDraft(res({
          items: [item({ heard: 'deux biscuits', foodId: 'oat-biscuits', foodUnit: 'piece', pieceName: 'biscuit', quantity: 2, unit: 'piece' })],
        }), told);
        expect(d.ready).toEqual([
          { foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece', acceptance: 'all', foodUnit: 'piece', pieceName: BISCUIT },
        ]);
      });

      // The model did not match the family food by id, but its new name is that food's: the same food.
      it('should give the unit to the family food a new name stands for', () => {
        const d = toVoiceDraft(res({ items: [newBiscuits({ quantity: null, unit: null })] }), told);
        const choices = d.questions[0].pick!.choices;
        expect(choices.some((c) => c.isNew)).toBe(false);
        expect(choices.find((c) => c.foodId === 'oat-biscuits')).toMatchObject({ unit: 'piece', pieceName: BISCUIT });
      });

      it('should give no unit to a seed food a new name stands for', () => {
        const d = toVoiceDraft(res({ items: [newBiscuits({ heard: 'des fraises', newFoodName: 'Strawberry', foodUnit: 'ml', pieceName: null, quantity: null, unit: null })] }), told);
        const strawberry = d.questions[0].pick!.choices.find((c) => c.foodId === 'strawberry');
        expect(strawberry).toMatchObject({ unit: 'piece', seed: true });
      });

      it('should give the unit to the food named, never to the other foods offered with it', () => {
        const riceBiscuits: CatalogEntry = { id: 'rice-biscuits', name: 'Rice biscuits', usageCount: 5, introduced: true, allergens: [] };
        const d = toVoiceDraft(res({
          items: [item({ heard: 'des biscuits', foodId: 'oat-biscuits', alternatives: ['rice-biscuits'], foodUnit: 'piece', pieceName: 'biscuit', quantity: null, unit: null })],
        }), ctx({ catalog: [oatBiscuits, riceBiscuits] }));
        const choices = d.questions[0].pick!.choices;
        expect(choices.find((c) => c.foodId === 'oat-biscuits')).toMatchObject({ unit: 'piece', pieceName: BISCUIT });
        expect(choices.find((c) => c.foodId === 'rice-biscuits')).not.toHaveProperty('unit');
      });
    });

    it('should ignore it for a family food that already has a unit', () => {
      const learned: CatalogEntry = { ...oatBiscuits, unit: 'tsp' };
      const d = toVoiceDraft(res({
        items: [item({ heard: 'des biscuits', foodId: 'oat-biscuits', foodUnit: 'piece', pieceName: 'biscuit', quantity: null, unit: null })],
      }), ctx({ catalog: [learned] }));
      expect(d.questions[0]).toMatchObject({ unit: 'tsp', food: { unit: 'tsp' } });
      expect(d.questions[0].food).not.toHaveProperty('pieceName');
      expect(d.questions[0].food).not.toHaveProperty('unitFromModel');
    });

    // The question offers the parent a unit switch only over the model's judgment, never over the food's own unit.
    describe('which unit is the model judgment', () => {
      const asked = (items: VoiceMealResponseItem[], c = told) => toVoiceDraft(res({ items }), c).questions[0];

      it('should mark the unit the model gave a new food', () => {
        expect(addOf(toVoiceDraft(res({ items: [newBiscuits({ foodUnit: 'tsp', pieceName: null })] }), ctx()))).toMatchObject({ unit: 'tsp', unitFromModel: true });
      });

      it('should mark the unit the model gave a family food with no unit yet', () => {
        const q = asked([item({ heard: 'des biscuits', foodId: 'oat-biscuits', foodUnit: 'tsp', pieceName: null, quantity: null, unit: null })]);
        expect(q.food).toMatchObject({ unit: 'tsp', unitFromModel: true });
      });

      it('should not mark a seed food unit', () => {
        const q = asked([item({ heard: 'du senbei', foodId: 'yasai-haihain', foodUnit: 'ml', pieceName: null, quantity: null, unit: null })]);
        expect(q.food).not.toHaveProperty('unitFromModel');
      });

      it('should not mark a food the model gave no unit', () => {
        expect(addOf(toVoiceDraft(res({ items: [newBiscuits({ foodUnit: null, pieceName: null })] }), ctx()))).not.toHaveProperty('unitFromModel');
      });
    });

    // The seed is the single source of a seed food's unit and noun.
    describe('a seed food', () => {
      it('should keep a counted seed food in its own pieces when the model says ml', () => {
        const d = toVoiceDraft(res({
          items: [item({ heard: 'du senbei', foodId: 'yasai-haihain', foodUnit: 'ml', pieceName: null, quantity: null, unit: null })],
        }), told);
        expect(d.questions[0]).toMatchObject({ unit: 'piece', food: { foodId: 'yasai-haihain', unit: 'piece' } });
      });

      it('should keep a spooned seed food in teaspoons, with no noun, when the model says it is counted', () => {
        const d = toVoiceDraft(res({
          items: [item({ heard: 'du raisin', foodId: 'raisin', foodUnit: 'piece', pieceName: 'raisin', quantity: null, unit: null })],
        }), told);
        expect(d.questions[0]).toMatchObject({ unit: 'tsp', food: { foodId: 'raisin', unit: 'tsp' } });
        expect(d.questions[0].food).not.toHaveProperty('pieceName');
        expect(askRow({ ...d.questions[0], food: d.questions[0].food! })).not.toHaveProperty('foodUnit');
      });

      it('should put no unit or noun on a seed food ready row', () => {
        const d = toVoiceDraft(res({
          items: [item({ heard: 'deux fraises', foodId: 'strawberry', foodUnit: 'ml', pieceName: 'berry', quantity: 2, unit: 'piece' })],
        }), told);
        expect(d.ready).toEqual([{ foodId: 'strawberry', name: expect.any(String), quantity: 2, unit: 'piece', acceptance: 'all' }]);
      });

      it('should keep the egg noun of the seed over the model noun', () => {
        const d = toVoiceDraft(res({
          items: [item({ heard: 'un œuf', foodId: 'egg-whole-boiled', foodUnit: 'piece', pieceName: 'boiled egg', quantity: null, unit: null })],
        }), ctx({ catalog: told.catalog.map((e) => (e.id === 'egg-whole-boiled' ? { ...e, usageCount: 2, introduced: true } : e)) }));
        expect(d.questions[0].food).toMatchObject({ unit: 'piece', pieceName: { one: 'egg', other: 'eggs' } });
      });
    });
  });
});

describe('comparable', () => {
  const seedNames = FOOD_SEED.flatMap((food) =>
    [food.name, food.nameJa].filter((name): name is string => Boolean(name)).map((name) => ({ id: food.id, name: comparable(name) })));
  const seedFoodsNamed = (word: string) => seedNames.filter((n) => n.name === comparable(word)).map((n) => n.id);

  // A generic word that is also a seed food's exact name or Japanese name would skip the variant
  // question whenever the model picks that food (the exact-name backstop).
  it.each(['tofu', '豆腐', 'œuf', '卵', 'okayu', 'nouilles'])('should find no seed food named the generic « %s »', (word) => {
    expect(seedFoodsNamed(word)).toEqual([]);
  });

  it('should find only mung bean sprouts named « もやし », the one generic word that is a seed name', () => {
    expect(seedFoodsNamed('もやし')).toEqual(['moyashi-boiled']);
  });

  it('should still ask « もやし » against every seed variant whose name contains the word', () => {
    // Mung bean sprouts in use, so only the containment rule can ask.
    const catalog = buildCatalog([], FOOD_SEED).map((e) => (e.id === 'moyashi-boiled' ? { ...e, usageCount: 3, introduced: true } : e));
    const containing = catalog
      .filter((e) => e.id !== 'moyashi-boiled' && [e.name, e.nameJa].some((name) => name !== undefined && comparable(name).includes('もやし')))
      .map((e) => e.id);
    expect(containing).toContain('soybean-sprouts-boiled');
    for (const alternative of containing) {
      const d = toVoiceDraft(res({ items: [item({ heard: 'もやし', foodId: 'moyashi-boiled', alternatives: [alternative] })] }), ctx({ catalog }));
      expect(d.ready, alternative).toEqual([]);
      expect(d.questions[0].pick?.kind, alternative).toBe('variant');
    }
  });
});

describe('toVoiceDraft for photos', () => {
  const PHOTO_CATALOG: CatalogEntry[] = [
    ...CATALOG,
    { id: 'senbei', name: 'Baby senbei', usageCount: 2, introduced: true, allergens: [], unit: 'piece', gramsPerPiece: 2 },
    { id: 'formula', name: 'Formula', usageCount: 30, introduced: true, allergens: ['milk'], unit: 'ml' },
    { id: 'udon-boiled', name: 'Udon, boiled', usageCount: 3, introduced: true, allergens: ['wheat'] },
    { id: 'udon-dried', name: 'Udon, dried', usageCount: 0, introduced: true, allergens: ['wheat'] },
  ];
  const photo = (over: Partial<DraftContext> = {}) => ctx({ catalog: PHOTO_CATALOG, fromPhotos: true, ...over });
  const noAmount = { quantity: null, unit: null } as const;

  it('should ask how much of a known food the photo gave no amount for, in its natural unit', () => {
    const d = toVoiceDraft(res({
      items: [
        item({ heard: 'にんじん', ...noAmount }),
        item({ heard: 'せんべい', foodId: 'senbei', ...noAmount }),
        item({ heard: 'ミルク', foodId: 'formula', ...noAmount, acceptance: 'all' }),
      ],
    }), photo());
    expect(d.ready).toEqual([]);
    expect(d.questions.map((q) => [q.food?.foodId, q.amountOpen, q.unit])).toEqual([
      ['carrot', true, undefined], ['senbei', true, 'piece'], ['formula', true, 'ml'],
    ]);
    expect(d.hints).toEqual([]);
  });

  it('should keep an amount the photo gave', () => {
    const d = toVoiceDraft(res({ items: [item({ quantity: 2, unit: 'tsp' })] }), photo());
    expect(d.ready).toEqual([{ foodId: 'carrot', name: 'Carrot', quantity: 2, unit: 'tsp', acceptance: 'all' }]);
    expect(d.questions).toEqual([]);
    expect(d.hints).toEqual([]);
  });

  it('should ask which variant, then the amount', () => {
    const d = toVoiceDraft(res({
      items: [item({ heard: '全卵', foodId: 'egg-whole-boiled', alternatives: ['egg-yolk'], ...noAmount })],
    }), photo());
    const [q] = d.questions;
    expect(q.pick?.kind).toBe('variant');
    expect(q.amountOpen).toBe(true);
    expect(q).not.toHaveProperty('defaultAmount');
    expect(d.hints).toEqual([]);
  });

  it('should ask about an unknown food, then the amount', () => {
    const d = toVoiceDraft(res({
      items: [item({ heard: 'かぼちゃペースト', foodId: null, newFoodName: 'Pumpkin paste', ...noAmount })],
    }), photo());
    const [q] = d.questions;
    expect(q.pick?.kind).toBe('unknown');
    expect(q.amountOpen).toBe(true);
  });

  // Seen in review: a food matched outright is now an amount question, not a ready row.
  it('should not hint a label allergen carried by a food it asks the amount of', () => {
    const d = toVoiceDraft(res({
      items: [item({ heard: 'Udon, boiled', foodId: 'udon-boiled', ...noAmount })], labelAllergens: ['wheat'],
    }), photo());
    expect(d.questions[0].food?.foodId).toBe('udon-boiled');
    expect(d).not.toHaveProperty('labelAllergens');
    expect(d.hints).not.toContain('label-allergens');
  });

  describe('label allergens', () => {
    it('should hint the allergens no food of the meal carries', () => {
      const d = toVoiceDraft(res({ items: [item()], labelAllergens: ['wheat', 'soy'] }), photo());
      expect(d.labelAllergens).toEqual(['wheat', 'soy']);
      expect(d.hints).toContain('label-allergens');
    });

    it('should not hint an allergen a ready row carries', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: 'Udon, boiled', foodId: 'udon-boiled' })], labelAllergens: ['wheat', 'soy'],
      }), photo());
      expect(d.ready.map((r) => r.foodId)).toEqual(['udon-boiled']);
      expect(d.labelAllergens).toEqual(['soy']);
    });

    it('should not hint an allergen a choice of an open question carries', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: 'うどん', foodId: 'udon-boiled', alternatives: ['udon-dried'] })], labelAllergens: ['wheat', 'soy'],
      }), photo());
      expect(d.questions).toHaveLength(1);
      expect(d.labelAllergens).toEqual(['soy']);
    });

    it('should not hint an allergen a food already in the form carries', () => {
      const d = toVoiceDraft(res({ items: [item()], labelAllergens: ['wheat'] }), photo({ existingFoodIds: ['udon-boiled'] }));
      expect(d).not.toHaveProperty('labelAllergens');
      expect(d.hints).not.toContain('label-allergens');
    });

    it('should not set labelAllergens when the label lists none', () => {
      const d = toVoiceDraft(res({ items: [item()], labelAllergens: [] }), photo());
      expect(d).not.toHaveProperty('labelAllergens');
      expect(d.hints).toEqual([]);
    });
  });

  describe('label products', () => {
    const IRON: Nutrients = {
      energyKcal: 382, proteinG: 3.8, fatG: 0.9, carbsG: 89, fiberG: 0.5, sugarsG: 0, ironMg: 20, calciumMg: 0,
      zincMg: 0, sodiumMg: 170, potassiumMg: 0, vitaminAUgRae: 0, vitaminCMg: 0, vitaminDUg: 0, vitaminB12Ug: 0, folateUg: 0,
    };
    const product = (over: Partial<ProductLabel> = {}): ProductLabel => ({
      nameJa: 'りんごハイハイン', group: 'grain', allergens: ['apple'], nutrients: IRON, unit: 'piece', gramsPerPiece: 1.7, ...over,
    });
    const NAME = 'Rice cracker, apple, iron-fortified';
    const productItem = (p: ProductLabel) =>
      item({ heard: 'りんごハイハイン', foodId: null, newFoodName: NAME, ...noAmount, product: p });
    const addChoice = (d: ReturnType<typeof toVoiceDraft>) => d.questions[0].pick!.choices.find((c) => c.isNew)!;

    it('should carry the product, counted in pieces of its weight, on its Add choice', () => {
      const d = toVoiceDraft(res({ items: [productItem(product())] }), photo());
      expect(addChoice(d)).toEqual({
        isNew: true, foodId: slugify(NAME), name: NAME, label: `Add “${NAME}”`,
        unit: 'piece', gramsPerPiece: 1.7, fromLabel: true, product: product(),
      });
    });

    it('should say a product\'s words were read on its label', () => {
      const d = toVoiceDraft(res({ items: [productItem(product())] }), photo());
      expect(d.questions[0].heardIn).toBe('label');
    });

    it('should ask in pieces once Add is picked, and carry the product to the row', () => {
      const d = toVoiceDraft(res({ items: [productItem(product())] }), photo());
      expect(answerQuestion(d.questions[0], { type: 'food', choice: addChoice(d) }).done).toEqual({
        foodId: slugify(NAME), name: NAME, quantity: 0, unit: 'piece', acceptance: 'all', amountOpen: true, heard: expect.any(String),
        heardIn: 'label', product: product(), foodUnit: 'piece',
      });
    });

    it('should ask how it is given for a product whose label gives no piece weight', () => {
      const unweighed = product({ unit: undefined, gramsPerPiece: null });
      const d = toVoiceDraft(res({ items: [productItem(unweighed)] }), photo());
      expect(addChoice(d)).not.toHaveProperty('unit');
      expect(addChoice(d)).not.toHaveProperty('gramsPerPiece');
      expect(answerQuestion(d.questions[0], { type: 'food', choice: addChoice(d) }).done).toEqual({
        foodId: slugify(NAME), name: NAME, quantity: 0, unit: 'tsp', acceptance: 'all', amountOpen: true, unitOpen: true, heard: expect.any(String),
        heardIn: 'label', product: unweighed,
      });
    });

    // Pieces are kept as said: a piece of it weighs nothing (never 30 g, 17 times the iron) until the family gives one.
    it('should keep the pieces of a product whose label gives no piece weight, counted at no weight', () => {
      const d = toVoiceDraft(res({
        items: [{ ...productItem(product({ unit: undefined, gramsPerPiece: null })), quantity: 2, unit: 'piece' }],
      }), photo());
      expect(addChoice(d)).toMatchObject({ fromLabel: true });
      const answered = answerQuestion(d.questions[0], { type: 'food', choice: addChoice(d) });
      expect(answered.done).toMatchObject({ quantity: 2, unit: 'piece' });
    });

    it('should count a drink product in millilitres', () => {
      const drink = product({ unit: 'ml', gramsPerPiece: null });
      const d = toVoiceDraft(res({ items: [productItem(drink)] }), photo());
      expect(addChoice(d)).toMatchObject({ unit: 'ml' });
      expect(addChoice(d)).not.toHaveProperty('gramsPerPiece');
      expect(answerQuestion(d.questions[0], { type: 'food', choice: addChoice(d) }).done)
        .toMatchObject({ amountOpen: true, unit: 'ml', product: drink });
    });

    describe('and how the model says it is given', () => {
      const told = (p: ProductLabel, over: Partial<VoiceMealResponseItem> = {}) =>
        ({ ...productItem(p), foodUnit: 'piece' as const, pieceName: 'cracker', ...over });

      it("should keep the label's own unit over the model's", () => {
        const drink = product({ unit: 'ml', gramsPerPiece: null });
        const d = toVoiceDraft(res({ items: [told(drink)] }), photo());
        expect(addChoice(d)).toMatchObject({ unit: 'ml' });
        expect(addChoice(d)).not.toHaveProperty('pieceName');
        expect(addChoice(d)).not.toHaveProperty('unitFromModel');
      });

      it("should name the pieces of a product its label counts, with the label's weight", () => {
        const d = toVoiceDraft(res({ items: [told(product())] }), photo());
        expect(addChoice(d)).toMatchObject({ unit: 'piece', gramsPerPiece: 1.7, pieceName: { one: 'cracker', other: 'crackers' } });
        expect(addChoice(d)).not.toHaveProperty('unitFromModel');
      });

      // The reported biscuits, read from their pack: a label per 100 g gives no piece weight.
      it('should count a product whose label gives no piece weight in the unit the model gave', () => {
        const unweighed = product({ unit: undefined, gramsPerPiece: null });
        const d = toVoiceDraft(res({ items: [told(unweighed)] }), photo());
        expect(addChoice(d)).toMatchObject({ unit: 'piece', pieceName: { one: 'cracker', other: 'crackers' }, fromLabel: true, unitFromModel: true });
        expect(addChoice(d)).not.toHaveProperty('gramsPerPiece');
        expect(answerQuestion(d.questions[0], { type: 'food', choice: addChoice(d) }).done).toMatchObject({ amountOpen: true, unit: 'piece' });
      });
    });

    it('should not mark a product that will not count as counted from its label', () => {
      const d = toVoiceDraft(res({ items: [productItem(product({ nutrients: null, unit: undefined, gramsPerPiece: null, issue: 'no-table' }))] }), photo());
      expect(addChoice(d)).not.toHaveProperty('fromLabel');
    });

    // Two brands of one English name are two foods: the second must not merge into the first.
    it('should give a product its own id when a food of the catalog has its slug under another printed name', () => {
      for (const nameJa of ['ほかのせんべい', undefined]) {
        const other: CatalogEntry = {
          id: slugify(NAME), name: NAME, usageCount: 1, introduced: true, allergens: [], ...(nameJa ? { nameJa } : {}),
        };
        const d = toVoiceDraft(res({ items: [productItem(product())] }), photo({ catalog: [...PHOTO_CATALOG, other] }));
        expect(addChoice(d).foodId, nameJa).toMatch(new RegExp(`^${slugify(NAME)}-[a-z0-9]+$`));
        expect(addChoice(d).product, nameJa).toEqual(product());
      }
    });

    it('should offer the saved product, not a new one, when its printed name matches', () => {
      const saved: CatalogEntry = {
        id: slugify(NAME), name: NAME, nameJa: 'りんごハイハイン', usageCount: 1, introduced: true, allergens: ['apple'],
      };
      const d = toVoiceDraft(res({ items: [productItem(product())] }), photo({ catalog: [...PHOTO_CATALOG, saved] }));
      const choices = d.questions[0].pick!.choices;
      expect(choices.some((c) => c.isNew)).toBe(false);
      expect(choices.map((c) => c.foodId)).toContain(slugify(NAME));
    });

    // Final review: a front read over two lines (a space), or another English name, made a duplicate.
    it('should offer the saved product found by its printed name, whatever its spacing or English name', () => {
      const saved: CatalogEntry = {
        id: 'apple-rice-cracker', name: 'Apple rice cracker', nameJa: '鉄分入りりんごせんべい',
        usageCount: 1, introduced: true, allergens: ['apple'],
      };
      const d = toVoiceDraft(res({ items: [productItem(product({ nameJa: '鉄分入り りんごせんべい' }))] }),
        photo({ catalog: [...PHOTO_CATALOG, saved] }));
      const choices = d.questions[0].pick!.choices;
      expect(choices.some((c) => c.isNew)).toBe(false);
      expect(choices.map((c) => c.foodId)).toContain('apple-rice-cracker');
    });

    it('should give one hashed id to a printed name however it is spaced', () => {
      const other: CatalogEntry = { id: slugify(NAME), name: NAME, usageCount: 1, introduced: true, allergens: [] };
      const ids = ['鉄分入り りんごせんべい', '鉄分入りりんごせんべい'].map((nameJa) =>
        addChoice(toVoiceDraft(res({ items: [productItem(product({ nameJa }))] }), photo({ catalog: [...PHOTO_CATALOG, other] }))).foodId);
      expect(ids[0]).toBe(ids[1]);
    });

    it('should give the same id to a product read twice', () => {
      const other: CatalogEntry = { id: slugify(NAME), name: NAME, usageCount: 1, introduced: true, allergens: [] };
      const ids = [0, 1].map(() => addChoice(toVoiceDraft(res({ items: [productItem(product())] }), photo({ catalog: [...PHOTO_CATALOG, other] }))).foodId);
      expect(ids[0]).toBe(ids[1]);
    });

    it('should give two products of one English name their own ids in one draft', () => {
      const peach = product({ nameJa: 'ももハイハイン' });
      const d = toVoiceDraft(res({
        items: [productItem(product()), { ...productItem(peach), heard: 'ももハイハイン' }],
      }), photo());
      expect(d.questions).toHaveLength(2);
      const [first, second] = d.questions.map((q) => q.pick!.choices.find((c) => c.isNew)!);
      expect(first.foodId).toBe(slugify(NAME));
      expect(second.foodId).not.toBe(first.foodId);
      expect(second.product).toEqual(peach);
    });

    it('should not hint an allergen the product itself carries', () => {
      const d = toVoiceDraft(res({ items: [productItem(product())], labelAllergens: ['apple', 'soy'] }), photo());
      expect(d.labelAllergens).toEqual(['soy']);
    });

    // Picking the catalog food instead would leave the product's allergen in no food of the meal.
    it('should still hint a product allergen when another food may be picked instead of the product', () => {
      const d = toVoiceDraft(res({
        items: [{ ...productItem(product()), alternatives: ['senbei'] }], labelAllergens: ['apple'],
      }), photo());
      expect(d.questions[0].pick!.choices.length).toBeGreaterThan(1);
      expect(d.labelAllergens).toEqual(['apple']);
    });

    it('should hint the label allergens when the product allergen list was not on the photos', () => {
      const d = toVoiceDraft(res({ items: [productItem(product({ allergens: null }))], labelAllergens: ['wheat'] }), photo());
      expect(d.labelAllergens).toEqual(['wheat']);
    });

    it('should drop the product of a food the catalog has: the catalog food wins', () => {
      const d = toVoiceDraft(res({
        items: [item({ heard: 'せんべい', foodId: 'senbei', ...noAmount, product: product() })],
      }), photo());
      expect(d.questions[0].food).toEqual({ foodId: 'senbei', name: 'Baby senbei', label: 'Baby senbei', unit: 'piece', gramsPerPiece: 2 });
      expect(d.questions[0].food).not.toHaveProperty('product');
    });
  });

  describe('photo lines', () => {
    // Apple and banana carry allergens of their own: this family has eaten them before.
    const EATEN = new Set(['apple', 'banana']);
    const SEED_CATALOG = buildCatalog([], FOOD_SEED).map((e) => (EATEN.has(e.id) ? { ...e, usageCount: 3, introduced: true } : e));
    const lines = (over: Partial<DraftContext> = {}) => ctx({ catalog: SEED_CATALOG, stage: 2, fromPhotos: true, ...over });
    const POUCH = 'まるごと果実 りんご バナナ にんじん';
    const inPouch = (heard: string, foodId: string, over: Partial<VoiceMealResponseItem> = {}) =>
      item({ heard, foodId, ...noAmount, pack: POUCH, packContent: '70g', ...over });
    const pouch = (over: Partial<VoiceMealResponseItem> = {}) => [
      inPouch('りんご', 'apple', over), inPouch('バナナ', 'banana', over), inPouch('にんじん', 'carrot', over),
    ];
    const pack = (grams: number, guessed = false) => ({ key: nameKey(POUCH), name: POUCH, grams, guessed });
    const rows = (d: ReturnType<typeof toVoiceDraft>) => d.ready.map((r) => [r.foodId, r.quantity, r.unit, r.acceptance, r.scale]);

    it('should split a pouch by rank into one line of rows, each sized from the whole pouch', () => {
      const d = toVoiceDraft(res({ items: pouch() }), lines());
      const scale = (one: number) => ({ one, steps: 'fraction', estimated: true, pack: pack(70) });
      expect(rows(d)).toEqual([
        ['apple', 35, 'g', 'all', scale(35)], ['banana', 23, 'g', 'all', scale(23)], ['carrot', 12, 'g', 'all', scale(12)],
      ]);
      expect(d.questions).toEqual([]);
      expect(d.hints).toEqual([]);
    });

    it('should keep the % printed on the pack', () => {
      const d = toVoiceDraft(res({ items: [
        inPouch('りんご', 'apple', { share: 40 }), inPouch('バナナ', 'banana'), inPouch('にんじん', 'carrot'),
      ] }), lines());
      expect(d.ready.map((r) => r.quantity)).toEqual([28, 28, 14]);
    });

    // Two units of 15 g make her 30 g meal: the pack starts there, estimated, its chip « 2 » lit.
    it('should count units of a pack sold by the piece, starting at the count nearest her meal', () => {
      const d = toVoiceDraft(res({ items: pouch({ packContent: '15g×8個' }) }), lines());
      expect(d.ready.map((r) => [r.quantity, r.scale?.one, r.scale?.steps, r.scale?.estimated, r.scale?.pack?.grams]))
        .toEqual([[16, 8, 'count', true, 15], [10, 5, 'count', true, 15], [6, 3, 'count', true, 15]]);
    });

    it('should start a pack\'s food still to pick at the same count', () => {
      const units = { packContent: '15g×8個' };
      const d = toVoiceDraft(res({ items: [
        inPouch('りんご', 'apple', units), inPouch('バナナ', 'banana', units), inPouch('にんじん', 'carrot', { ...units, alternatives: ['carrot-raw'] }),
      ] }), lines());
      expect(d.ready.map((r) => r.quantity)).toEqual([16, 10]);
      for (const c of d.questions[0].pick!.choices) expect([c.scale?.one, c.factor]).toEqual([3, 2]);
    });

    // Untouched, a pack never saves more than it held: two 10 g blocks start at two, not her 30 g.
    it('should start a pack of portions at no more than it holds', () => {
      const d = toVoiceDraft(res({ items: pouch({ packContent: '10g×2個' }) }), lines());
      const saved = d.ready.reduce((sum, r) => sum + r.quantity, 0);
      expect(saved).toBeCloseTo(20, 0);
      expect(d.ready.every((r) => r.scale?.steps === 'count')).toBe(true);
    });

    // One of one is a pouch, not a pack of portions: as before portions were counted, one 70 g unit.
    it('should start « 70g×1袋 » at its one pouch', () => {
      const d = toVoiceDraft(res({ items: pouch({ packContent: '70g×1袋' }) }), lines());
      expect(d.ready.map((r) => [r.scale?.steps, r.scale?.pack?.grams])).toEqual([['count', 70], ['count', 70], ['count', 70]]);
      expect(d.ready.reduce((sum, r) => sum + r.quantity, 0)).toBeCloseTo(70, 0);
    });

    // A pack of 6 frozen blocks: its chips count blocks, each a portion of the printed weight.
    it('should count the portions a pack holds, its total over the count printed beside it', () => {
      const counted = (d: ReturnType<typeof toVoiceDraft>) => d.ready.map((r) => [r.quantity, r.scale?.steps, r.scale?.pack?.grams, r.scale?.pack?.guessed]);
      expect(counted(toVoiceDraft(res({ items: pouch({ packContent: '90g（6ブロック）' }) }), lines())))
        .toEqual([[16, 'count', 15, false], [10, 'count', 15, false], [6, 'count', 15, false]]);
    });

    // A count with no weight, or a « portion » of a few grams: one guessed meal in parts, as before
    // portions were counted; never several of her meals.
    it.each(['6ブロック', '6個入', '15g（6ブロック）', '2.1g×8袋'])('should size « %s » as her stage meal, guessed, in parts of it', (packContent) => {
      const d = toVoiceDraft(res({ items: pouch({ packContent }) }), lines());
      expect(d.ready.map((r) => [r.quantity, r.scale?.steps, r.scale?.pack]))
        .toEqual([[15, 'fraction', pack(30, true)], [10, 'fraction', pack(30, true)], [5, 'fraction', pack(30, true)]]);
    });

    it('should size a pack whose weight is implausible or unread as her stage meal, guessed', () => {
      for (const packContent of ['7g', '500g', undefined]) {
        const d = toVoiceDraft(res({ items: pouch({ packContent }) }), lines());
        expect(d.ready.map((r) => [r.quantity, r.scale?.pack]), packContent).toEqual([[15, pack(30, true)], [10, pack(30, true)], [5, pack(30, true)]]);
      }
    });

    it('should ask a first allergen introduction on its own, the rest of the pouch keeping its shares of the whole', () => {
      const d = toVoiceDraft(res({ items: [
        inPouch('にんじん', 'carrot'), inPouch('卵黄', 'egg-yolk'), inPouch('りんご', 'apple'),
      ] }), lines());
      expect(d.ready.map((r) => [r.foodId, r.quantity])).toEqual([['carrot', 35], ['apple', 12]]);
      const [yolk] = d.questions;
      expect(yolk.pick?.kind).toBe('variant');
      expect(yolk.amountOpen).toBe(true);
      expect(yolk.pick?.choices.every((c) => c.scale === undefined)).toBe(true);
      // Asked apart from its pack, it still says which pack it is in.
      expect(yolk.pack).toEqual({ key: nameKey(POUCH), name: POUCH });
    });

    // A pack's food asked apart is a row of that pack's (see lineKey): the same pouch read again
    // finds it there, an egg yolk said on its own does not.
    it('should ask a pack\'s first allergen again for its own pack only once it is not there', () => {
      const yolk = () => [inPouch('にんじん', 'carrot'), inPouch('卵黄', 'egg-yolk')];
      const pouchYolk = `${nameKey(POUCH)}|egg-yolk`;
      const again = toVoiceDraft(res({ items: yolk() }), lines({ existingFoodIds: [`${nameKey(POUCH)}|carrot`, pouchYolk] }));
      expect(again.questions).toEqual([]);
      const own = toVoiceDraft(res({ items: yolk() }), lines({ existingFoodIds: ['egg-yolk'] }));
      expect(own.questions.map((q) => q.pick?.choices.map((c) => c.foodId))).toEqual([expect.arrayContaining(['egg-yolk'])]);
      const said = toVoiceDraft(res({ items: [item({ heard: '卵黄', foodId: 'egg-yolk', ...noAmount })] }), ctx({ existingFoodIds: [pouchYolk] }));
      expect(said.questions.map((q) => q.food?.foodId)).toEqual(['egg-yolk']);
    });

    // Said, seen on a plate, or printed on a pack's label: what the question says before the words.
    it('should record where each question\'s words came from', () => {
      const plate = item({ heard: '卵黄', foodId: 'egg-yolk', ...noAmount });
      const seen = toVoiceDraft(res({ items: [inPouch('鶏肉', 'chicken-mince-cooked'), plate] }), lines());
      expect(seen.questions.map((q) => [q.heard, q.heardIn])).toEqual([['鶏肉', 'label'], ['卵黄', 'photo']]);
      expect(toVoiceDraft(res({ items: [plate] }), ctx()).questions[0].heardIn).toBe('voice');
      expect(toVoiceDraft(res({ items: [plate] }), ctx({ fromText: true })).questions[0].heardIn).toBe('typed');
    });

    // The form draws it under its pack's line, whatever its place on the label.
    it('should place a pack\'s question after all the pack\'s rows', () => {
      const d = toVoiceDraft(res({ items: [
        inPouch('卵黄', 'egg-yolk'), inPouch('にんじん', 'carrot'), inPouch('りんご', 'apple'), item({ heard: 'バナナ', foodId: 'banana', ...noAmount }),
      ] }), lines());
      expect(d.ready.map((r) => r.foodId)).toEqual(['carrot', 'apple', 'banana']);
      expect(d.questions[0].afterRows).toBe(2);
    });

    it('should give no pack to a food eaten on its own', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: '卵黄', foodId: 'egg-yolk', ...noAmount })] }), lines());
      expect(d.questions[0]).not.toHaveProperty('pack');
    });

    it('should carry a pack ingredient\'s grams on the choices of its food question', () => {
      const d = toVoiceDraft(res({ items: [
        inPouch('りんご', 'apple'), inPouch('バナナ', 'banana'), inPouch('にんじん', 'carrot', { alternatives: ['carrot-raw'] }),
      ] }), lines());
      expect(d.ready.map((r) => r.foodId)).toEqual(['apple', 'banana']);
      const choices = d.questions[0].pick!.choices;
      expect(choices.map((c) => c.foodId).sort()).toEqual(['carrot', 'carrot-raw']);
      for (const c of choices) expect(c.scale).toEqual({ one: 12, steps: 'fraction', estimated: true, pack: pack(70) });
    });

    // A pack too big for what is left used to be dropped whole: 13 foods under one name added nothing at all.
    it('should fill the meal with a pack that does not fit whole, each food sized from the whole pack', () => {
      const d = toVoiceDraft(res({ items: [...pouch(), item({ heard: 'かぼちゃ', foodId: 'kabocha', ...noAmount })] }), lines({ capacity: 2 }));
      const scale = (one: number) => ({ one, steps: 'fraction', estimated: true, pack: pack(70) });
      expect(rows(d)).toEqual([['apple', 35, 'g', 'all', scale(35)], ['banana', 23, 'g', 'all', scale(23)]]);
      expect(d.questions).toEqual([]);
      expect(d.hints).toEqual(['overflow']);
    });

    // A food never eaten may be asked rather than filled: which foods were taken is what counts here.
    const taken = (d: ReturnType<typeof toVoiceDraft>) =>
      [...d.ready.map((r) => r.foodId), ...d.questions.map((q) => q.food?.foodId ?? q.pick?.choices[0]?.foodId)].sort();

    // Four foods a product once took at most: a bracketed group of four vegetables filled them, and
    // the chicken printed after it was never added.
    it('should take every food of a product, the meat after a bracketed group of vegetables included', () => {
      const jar = (heard: string, foodId: string) => item({ heard, foodId, ...noAmount, pack: '鶏肉と野菜のおかゆ', packContent: '80g' });
      const items = [
        jar('にんじん', 'carrot'), jar('かぼちゃ', 'kabocha'), jar('たまねぎ', 'onion-boiled'), jar('キャベツ', 'cabbage-boiled'),
        jar('鶏肉', 'chicken-mince-cooked'), jar('米', 'okayu-7x'),
      ];
      const d = toVoiceDraft(res({ items }), lines({ capacity: 12 }));
      expect(taken(d)).toEqual(['cabbage-boiled', 'carrot', 'chicken-mince-cooked', 'kabocha', 'okayu-7x', 'onion-boiled']);
      expect(d.hints).not.toContain('overflow');
    });

    it('should fill the meal with a product\'s first twelve foods, and say the rest was skipped', () => {
      const ids = ['apple', 'banana', 'carrot', 'kabocha', 'spinach', 'sweet-potato', 'silken-tofu', 'shirasu', 'cod', 'broccoli-boiled', 'onion-boiled', 'potato-boiled', 'daikon-boiled'];
      const d = toVoiceDraft(res({ items: ids.map((id) => inPouch(id, id)) }), lines({ capacity: 12 }));
      expect(taken(d)).toEqual(ids.slice(0, 12).sort());
      expect(d.hints).toEqual(['overflow']);
    });

    it('should keep every food of two products under their own names', () => {
      const other = (heard: string, foodId: string) => item({ heard, foodId, ...noAmount, pack: 'やさいごはん', packContent: '80g' });
      const second = ['spinach', 'sweet-potato', 'silken-tofu', 'shirasu', 'cod'].map((id) => other(id, id));
      const d = toVoiceDraft(res({ items: [...pouch(), inPouch('かぼちゃ', 'kabocha'), inPouch('daikon', 'daikon-boiled'), ...second] }), lines({ capacity: 12 }));
      expect(taken(d)).toEqual(['apple', 'banana', 'carrot', 'cod', 'daikon-boiled', 'kabocha', 'shirasu', 'silken-tofu', 'spinach', 'sweet-potato']);
    });

    it('should keep a pouch carrot beside a carrot already in the meal or said on its own', () => {
      const d = toVoiceDraft(res({ items: [...pouch(), item({ heard: 'にんじん', foodId: 'carrot', ...noAmount })] }), lines({ existingFoodIds: ['carrot'] }));
      expect(d.ready.map((r) => [r.foodId, r.scale?.pack?.key])).toEqual([
        ['apple', nameKey(POUCH)], ['banana', nameKey(POUCH)], ['carrot', nameKey(POUCH)],
      ]);
      expect(d.hints).toEqual(['duplicate']);
    });

    it('should take a pouch already in the meal as a duplicate, never a carrot eaten beside it', () => {
      const existingFoodIds = ['apple', 'banana', 'carrot'].map((id) => `${nameKey(POUCH)}|${id}`);
      const d = toVoiceDraft(res({ items: [...pouch(), item({ heard: 'にんじん', foodId: 'carrot', ...noAmount })] }), lines({ existingFoodIds }));
      expect(d.ready.map((r) => [r.foodId, r.scale?.pack])).toEqual([['carrot', undefined]]);
      expect(d.hints).toEqual(['duplicate']);
    });

    it('should count a label allergen carried by a pack\'s food already in the meal', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'かぼちゃ', foodId: 'kabocha', ...noAmount })], labelAllergens: ['wheat'] }),
        lines({ existingFoodIds: [`${nameKey(POUCH)}|udon-boiled`] }));
      expect(d.hints).not.toContain('label-allergens');
    });

    it('should keep two photos of one pouch as one line', () => {
      const d = toVoiceDraft(res({ items: [...pouch(), ...pouch()] }), lines());
      expect(d.ready.map((r) => [r.foodId, r.quantity])).toEqual([['apple', 35], ['banana', 23], ['carrot', 12]]);
      expect(d.hints).toEqual(['duplicate']);
    });

    it('should give a lone food a portion at her stage, shared within its group', () => {
      const one = toVoiceDraft(res({ items: [item({ heard: 'かぼちゃ', foodId: 'kabocha', ...noAmount })] }), lines());
      expect(rows(one)).toEqual([['kabocha', 30, 'g', 'all', { one: 30, steps: 'fraction', estimated: true }]]);
      const two = toVoiceDraft(res({ items: [
        item({ heard: 'かぼちゃ', foodId: 'kabocha', ...noAmount }), item({ heard: 'にんじん', foodId: 'carrot', ...noAmount }),
      ] }), lines());
      expect(two.ready.map((r) => [r.foodId, r.quantity])).toEqual([['kabocha', 15], ['carrot', 15]]);
    });

    it('should carry a lone food\'s portion on the choices of its food question', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'かぼちゃ', foodId: 'kabocha', alternatives: ['kabocha-japanese-boiled'], ...noAmount })] }), lines());
      const choices = d.questions[0].pick!.choices;
      expect(choices.map((c) => c.foodId)).toEqual(expect.arrayContaining(['kabocha', 'kabocha-japanese-boiled']));
      for (const c of choices) expect(c.scale).toEqual({ one: 30, steps: 'fraction', estimated: true });
    });

    it('should ask the amount of a pinch food or a drink', () => {
      const d = toVoiceDraft(res({ items: [
        item({ heard: 'しらす', foodId: 'shirasu', ...noAmount }), item({ heard: '牛乳', foodId: 'milk-whole', ...noAmount }),
      ] }), lines());
      expect(d.ready).toEqual([]);
      expect(d.questions).toHaveLength(2);
      expect(d.questions[0]).toMatchObject({ food: { foodId: 'shirasu' }, amountOpen: true });
      // The milk is still a food question: none of its choices carries an estimate.
      expect(d.questions[1].pick!.choices.some((c) => c.scale)).toBe(false);
    });

    describe('a food counted in pieces', () => {
      const withEgg = (eaten: boolean) => lines({
        catalog: SEED_CATALOG.map((e) => (e.id === 'egg-whole-boiled' && eaten ? { ...e, usageCount: 3, introduced: true } : e)),
      });
      const egg = () => item({ heard: 'ゆで卵', foodId: 'egg-whole-boiled', ...noAmount });

      it('should arrive as an estimated count of its own pieces, an egg at a third at stage 2', () => {
        const d = toVoiceDraft(res({ items: [egg()] }), withEgg(true));
        expect(d.ready).toHaveLength(1);
        expect(d.ready[0]).toMatchObject({ foodId: 'egg-whole-boiled', unit: 'piece', acceptance: 'all' });
        expect(d.ready[0].quantity).toBeCloseTo(1 / 3, 9);
        expect(d.ready[0].scale).toMatchObject({ steps: 'fraction', estimated: true });
        expect(d.ready[0].scale!.one).toBeCloseTo(1 / 3, 9);
      });

      it('should turn a banana into pieces too', () => {
        const d = toVoiceDraft(res({ items: [item({ heard: 'バナナ', foodId: 'banana', ...noAmount })] }), lines());
        expect(d.ready[0]).toMatchObject({ foodId: 'banana', unit: 'piece' });
        expect(d.ready[0].scale?.estimated).toBe(true);
      });

      it('should still ask an egg never eaten, whatever its weight', () => {
        const d = toVoiceDraft(res({ items: [egg()] }), withEgg(false));
        expect(d.ready).toEqual([]);
        expect(d.questions).toHaveLength(1);
        expect(d.questions[0].pick!.choices.some((c) => c.scale)).toBe(false);
      });
    });

    it('should keep an amount written on the photos, with no line', () => {
      const d = toVoiceDraft(res({ items: [item({ heard: 'かぼちゃ', foodId: 'kabocha', quantity: 3, unit: 'tsp' })] }), lines());
      expect(d.ready).toEqual([{ foodId: 'kabocha', name: SEED_CATALOG.find((e) => e.id === 'kabocha')!.name, quantity: 3, unit: 'tsp', acceptance: 'all' }]);
    });

    it('should estimate nothing without her stage', () => {
      const d = toVoiceDraft(res({ items: [...pouch(), item({ heard: 'かぼちゃ', foodId: 'kabocha', ...noAmount })] }), lines({ stage: undefined }));
      expect(d.ready).toEqual([]);
      expect(d.questions.map((q) => [q.food?.foodId, q.amountOpen])).toEqual([['apple', true], ['banana', true], ['carrot', true], ['kabocha', true]]);
    });

    // A note on the photos (a daycare notebook) is taken as is: an estimate never says « eaten » for « refused ».
    it('should keep what a note says she ate on an estimated line', () => {
      const d = toVoiceDraft(res({ items: [
        item({ heard: 'かぼちゃ', foodId: 'kabocha', ...noAmount, acceptance: 'refused' }),
        item({ heard: 'おかゆ', foodId: 'okayu-7x', ...noAmount, acceptance: 'half' }),
        ...pouch({ acceptance: 'most' }),
      ] }), lines());
      expect(d.ready.map((r) => [r.foodId, r.acceptance])).toEqual([
        ['kabocha', 'refused'], ['okayu-7x', 'half'], ['apple', 'most'], ['banana', 'most'], ['carrot', 'most'],
      ]);
    });

    describe('a label product counted in pieces', () => {
      const SENBEI: ProductLabel = {
        nameJa: '鉄分りんごせんべい', group: 'grain', allergens: ['apple'], nutrients: null, unit: 'piece', gramsPerPiece: 1.7, piecesPerPack: 2,
      };
      const NAME = 'Rice cracker, apple, iron-fortified';
      const senbei = (p: ProductLabel = SENBEI) => item({ heard: '鉄分りんごせんべい', foodId: null, newFoodName: NAME, ...noAmount, product: p });
      const addChoice = (d: ReturnType<typeof toVoiceDraft>) => d.questions[0].pick!.choices.find((c) => c.isNew)!;

      it('should start at one bag, counted in pieces, once its allergens were all eaten before', () => {
        const d = toVoiceDraft(res({ items: [senbei()] }), lines());
        expect(addChoice(d)).toMatchObject({ scale: { one: 1, steps: 'count', estimated: true }, factor: 2 });
      });

      it('should ask the amount of a product carrying an allergen never eaten or not on the photos, or with no pieces per bag', () => {
        expect(addChoice(toVoiceDraft(res({ items: [senbei({ ...SENBEI, allergens: null })] }), lines()))).not.toHaveProperty('scale');
        const neverApple = lines({ catalog: buildCatalog([], FOOD_SEED) });
        expect(addChoice(toVoiceDraft(res({ items: [senbei()] }), neverApple))).not.toHaveProperty('scale');
        // Saved with the allergens its names imply too: たまごボーロ is egg, whatever the label was read as.
        const boro: ProductLabel = { ...SENBEI, nameJa: 'たまごボーロ' };
        expect(addChoice(toVoiceDraft(res({ items: [senbei(boro)] }), lines()))).not.toHaveProperty('scale');
        const noBag: ProductLabel = { ...SENBEI, piecesPerPack: undefined };
        expect(addChoice(toVoiceDraft(res({ items: [senbei(noBag)] }), lines()))).not.toHaveProperty('scale');
      });
    });
  });
});
