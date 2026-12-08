import { describe, it, expect } from 'vitest';
import { FOOD_SEED, NUTRIENT_CEILINGS, IMPLIED_ALLERGENS } from './food-seed';
import { NUTRIENT_KEYS, FOOD_GROUPS } from '../types/food';
import { ALLERGENS } from '../utils/allergens';
import { foodFromSeed } from '../services/food-catalog';
import { MILK_FOOD_ID } from '../utils/nutrient-weather';
import { rankSuggestions } from '../utils/food-search';
import { LADDERS } from '../utils/weaning-rules';
import { MAX_PIECE_GRAMS, MIN_PIECE_GRAMS } from '../utils/product-label';

const VALID_GROUPS = new Set<string>(FOOD_GROUPS);
const VALID_ALLERGENS = new Set<string>(ALLERGENS);

describe('food seed table', () => {
  it('should not be empty', () => {
    expect(FOOD_SEED.length).toBeGreaterThan(0);
  });

  it('should have unique slugs', () => {
    const ids = FOOD_SEED.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('should use kebab-case slugs', () => {
    for (const food of FOOD_SEED) {
      expect(food.id, food.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it('should have a non-empty name and sourceRef', () => {
    for (const food of FOOD_SEED) {
      expect(food.name.trim(), food.id).not.toBe('');
      expect(food.sourceRef.trim(), food.id).not.toBe('');
    }
  });

  // The raw seed sourceRef is a citation for a human reading this file and is
  // allowed to run long (worst case today: 405 characters). What matters is
  // what actually gets written to Firestore, which firestore.rules caps at
  // 200 — so this asserts on foodFromSeed's output, the real write path,
  // rather than on FOOD_SEED itself. Asserting on the raw seed would just
  // force trimming the citations to fit, which is the wrong file to edit.
  it('should produce a sourceRef within firestore.rules\' 200-character limit', () => {
    for (const seedFood of FOOD_SEED) {
      expect((foodFromSeed(seedFood).sourceRef ?? '').length, seedFood.id).toBeLessThanOrEqual(200);
    }
  });

  it('should use a valid group and stage', () => {
    for (const food of FOOD_SEED) {
      expect(VALID_GROUPS.has(food.group), `${food.id}: ${food.group}`).toBe(true);
      expect([1, 2, 3, 4], food.id).toContain(food.minStage);
    }
  });

  it('should use only known allergens, without duplicates', () => {
    for (const food of FOOD_SEED) {
      for (const allergen of food.allergens) {
        expect(VALID_ALLERGENS.has(allergen), `${food.id}: ${allergen}`).toBe(true);
      }
      expect(new Set(food.allergens).size, food.id).toBe(food.allergens.length);
    }
  });

  it('should have a positive gramsPerTsp within a plausible range', () => {
    for (const food of FOOD_SEED) {
      expect(food.gramsPerTsp, food.id).toBeGreaterThan(0);
      expect(food.gramsPerTsp, food.id).toBeLessThanOrEqual(15);
    }
  });

  it('should define all 16 nutrients as non-negative finite numbers', () => {
    for (const food of FOOD_SEED) {
      for (const key of NUTRIENT_KEYS) {
        const value = food.nutrients[key];
        expect(Number.isFinite(value), `${food.id}.${key}`).toBe(true);
        expect(value, `${food.id}.${key}`).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('should keep every nutrient below its plausibility ceiling', () => {
    for (const food of FOOD_SEED) {
      for (const key of NUTRIENT_KEYS) {
        expect(food.nutrients[key], `${food.id}.${key}`)
          .toBeLessThanOrEqual(NUTRIENT_CEILINGS[key]);
      }
    }
  });

  it('should keep sugars at or below available carbohydrate', () => {
    for (const food of FOOD_SEED) {
      expect(food.nutrients.sugarsG, food.id)
        .toBeLessThanOrEqual(food.nutrients.carbsG + 0.01);
    }
  });

  it('should keep the macro sum at or below 100 g per 100 g', () => {
    for (const food of FOOD_SEED) {
      const { proteinG, fatG, carbsG, fiberG } = food.nutrients;
      expect(proteinG + fatG + carbsG + fiberG, food.id).toBeLessThanOrEqual(100);
    }
  });

  it('should have energy coherent with its macros within 25%', () => {
    for (const food of FOOD_SEED) {
      const { energyKcal, proteinG, fatG, carbsG, fiberG } = food.nutrients;
      // Skip near-zero-energy foods: the ratio is meaningless there.
      if (energyKcal < 20) continue;
      // carbsG is available carbohydrate, excluding fibre (see Nutrients doc
      // comment). Fibre still contributes ~2 kcal/g in the Japanese and EU
      // schemes, so it must be added back in here or genuinely fibre-rich,
      // low-calorie foods (e.g. boiled spinach) fail this check.
      const computed = 4 * proteinG + 9 * fatG + 4 * carbsG + 2 * fiberG;
      const ratio = computed / energyKcal;
      expect(ratio, `${food.id}: ${computed.toFixed(0)} vs ${energyKcal}`)
        .toBeGreaterThan(0.75);
      expect(ratio, `${food.id}: ${computed.toFixed(0)} vs ${energyKcal}`)
        .toBeLessThan(1.25);
    }
  });

  it('should cover at least 280 foods across every group', () => {
    expect(FOOD_SEED.length).toBeGreaterThanOrEqual(280);
    const groups = new Set(FOOD_SEED.map((f) => f.group));
    for (const group of FOOD_GROUPS) {
      expect(groups.has(group), `no seed food in group ${group}`).toBe(true);
    }
  });

  it('should file butter and cream as fats, not with the protein foods', () => {
    for (const id of ['butter-unsalted', 'butter-salted', 'fresh-cream']) {
      expect(FOOD_SEED.find((f) => f.id === id)?.group, id).toBe('fat');
    }
  });

  it('should offer at least 20 suggestible stage-1 foods', () => {
    expect(FOOD_SEED.filter((f) => f.minStage === 1 && f.suggest !== false).length)
      .toBeGreaterThanOrEqual(20);
  });

  it('should carry the allergen implied by its name', () => {
    // Rows whose word is not the allergen: breast milk is not cow milk, and cream-style corn holds
    // no dairy cream. Their names are seed names, so a custom food named alike is read the same way.
    const exempt: Record<string, string> = { 'human-milk': 'milk', 'cream-corn-canned': 'cream' };
    for (const food of FOOD_SEED) {
      const segments = food.id.split('-');
      for (const [token, allergen] of Object.entries(IMPLIED_ALLERGENS)) {
        if (segments.includes(token) && exempt[food.id] !== token) {
          expect(food.allergens, `${food.id} should declare ${allergen}`)
            .toContain(allergen);
        }
      }
    }
  });
});

/**
 * A food's natural unit and piece weight (design: 2026-12-03-food-natural-units). tsp is the
 * default and is never written; a counted food without a weight would fall back to 30 g a piece,
 * the very bug these fields fix. Every weight is cited in the review table, not in code.
 */
describe('food seed natural units', () => {
  const unitOf = (id: string) => FOOD_SEED.find((f) => f.id === id)?.unit;

  it('should give every seed food a unit', () => {
    for (const food of FOOD_SEED) expect(['tsp', 'piece', 'ml'], food.id).toContain(food.unit);
  });

  it('should weigh and name every counted seed food', () => {
    const counted = FOOD_SEED.filter((f) => f.unit === 'piece');
    expect(counted).toHaveLength(19);
    for (const food of counted) {
      expect(food.gramsPerPiece, food.id).toBeGreaterThanOrEqual(MIN_PIECE_GRAMS);
      expect(food.gramsPerPiece, food.id).toBeLessThanOrEqual(MAX_PIECE_GRAMS);
      expect(food.pieceName?.one, food.id).toBeTruthy();
      expect(food.pieceName?.other, food.id).toBeTruthy();
    }
  });

  it.each([
    ['roll-bread', 30, 'roll', 'rolls', '101034'],
    ['wiener-sausage', 18, 'sausage', 'sausages', '111186'],
    ['kamaboko', 9, 'slice', 'slices', '110379'],
  ])('should count %s at %s g a piece, with its source', (id, grams, one, other, code) => {
    const food = FOOD_SEED.find((f) => f.id === id);
    expect(food?.unit).toBe('piece');
    expect(food?.gramsPerPiece).toBe(grams);
    expect(food?.pieceName).toEqual({ one, other });
    expect(food?.sourceRef).toContain(code);
    expect(food?.sourceRef).toContain(`${grams}g`);
  });

  it('should pour only drinks', () => {
    const poured = FOOD_SEED.filter((f) => f.unit === 'ml').map((f) => f.id).sort();
    expect(poured).toEqual([
      'human-milk', 'formula-prepared', 'milk-whole', 'milk-low-fat', 'goat-milk', 'soymilk-unsweetened',
      'water', 'barley-tea', 'apple-juice', 'orange-juice', 'vegetable-juice', 'oral-rehydration-solution',
      'drinking-yoghurt', 'rooibos-tea', 'hojicha', 'sencha',
    ].sort());
  });

  it('should give every counted food a piece weight', () => {
    const counted = FOOD_SEED.filter((f) => f.unit === 'piece');
    expect(counted.length).toBeGreaterThan(0);
    for (const food of counted) {
      expect(food.gramsPerPiece, food.id).toBeGreaterThan(0);
    }
  });

  it('should keep every piece weight between 0.1 g and 400 g', () => {
    for (const food of FOOD_SEED) {
      if (food.gramsPerPiece === undefined) continue;
      expect(food.gramsPerPiece, food.id).toBeGreaterThanOrEqual(0.1);
      expect(food.gramsPerPiece, food.id).toBeLessThanOrEqual(400);
    }
  });

  it.each([
    ['apple', 298],
    ['persimmon', 218],
    ['quail-egg-boiled', 10],
    ['mikan', 82.5],
  ])('should weigh one %s at %s g edible', (id, grams) => {
    expect(FOOD_SEED.find((f) => f.id === id)?.gramsPerPiece).toBe(grams);
  });

  it('should count the baby senbei at its label weight, not 30 g', () => {
    expect(unitOf('yasai-haihain')).toBe('piece');
    expect(FOOD_SEED.find((f) => f.id === 'yasai-haihain')?.gramsPerPiece).toBe(1.7);
  });

  it('should pour every milk and drink in ml', () => {
    const drinks = [
      'human-milk', 'formula-prepared', 'milk-whole', 'milk-low-fat', 'goat-milk', 'soymilk-unsweetened',
      'water', 'barley-tea', 'apple-juice', 'orange-juice', 'vegetable-juice', 'oral-rehydration-solution',
    ];
    for (const id of drinks) expect(unitOf(id), id).toBe('ml');
  });

  it('should leave porridge, seasonings and kombu dashi spooned in tsp', () => {
    for (const id of ['okayu-10x', 'soy-sauce-koikuchi', 'kombu-dashi', 'sesame-oil']) {
      expect(unitOf(id), id).toBe('tsp');
    }
  });
});

/**
 * The okayu dilutions are the one place in the table where the rows are
 * arithmetically related: each step thickens the porridge, so each carries
 * more rice per 100 g than the one before it. A ratio entered the wrong way
 * round passes every generic check above and is invisible in review, but it
 * breaks this ordering immediately.
 */
describe('okayu dilution series', () => {
  const SERIES = ['omoyu', 'okayu-10x', 'okayu-8x', 'okayu-7x', 'okayu-5x', 'soft-rice', 'cooked-white-rice'];

  it('should gain energy as the porridge thickens', () => {
    const energies = SERIES.map((id) => {
      const food = FOOD_SEED.find((f) => f.id === id);
      expect(food, `${id} missing from the seed`).toBeDefined();
      return { id, kcal: food!.nutrients.energyKcal };
    });

    for (let i = 1; i < energies.length; i++) {
      expect(
        energies[i].kcal,
        `${energies[i].id} (${energies[i].kcal}) should exceed ${energies[i - 1].id} (${energies[i - 1].kcal})`,
      ).toBeGreaterThan(energies[i - 1].kcal);
    }
  });
});

const byId = new Map(FOOD_SEED.map((f) => [f.id, f]));
const get = (id: string) => {
  const food = byId.get(id);
  if (!food) throw new Error(`${id} missing from the seed`);
  return food;
};

/**
 * Placements, age floors, exclusions and notes corrected against Japanese
 * guidance. Evidence: docs/superpowers/specs/2026-09-15-weaning-guidance-research/seed-audit.md
 */
describe('food seed Japanese names', () => {
  // Hiragana, katakana or kanji: the name printed on a label in a Japanese shop.
  const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff]/;

  it('should give every food a short Japanese name', () => {
    for (const food of FOOD_SEED) {
      expect(food.nameJa, food.id).toMatch(JAPANESE);
      expect(food.nameJa.length, food.id).toBeLessThanOrEqual(24);
    }
  });

  it('should name the staples the way a Japanese shop does', () => {
    expect(get('carrot').nameJa).toBe('にんじん');
    expect(get('okayu-10x').nameJa).toBe('10倍がゆ');
    expect(get('shima-dofu').nameJa).toBe('島豆腐');
  });
});

describe('food seed guidance fields', () => {
  it('should keep notes short and non-empty', () => {
    for (const food of FOOD_SEED) {
      if (food.note === undefined) continue;
      expect(food.note.trim(), food.id).not.toBe('');
      expect(food.note.length, food.id).toBeLessThanOrEqual(120);
    }
  });

  it('should keep minAgeMonths a whole number of months between 1 and 72', () => {
    for (const food of FOOD_SEED) {
      if (food.minAgeMonths === undefined) continue;
      expect(Number.isInteger(food.minAgeMonths), food.id).toBe(true);
      expect(food.minAgeMonths, food.id).toBeGreaterThanOrEqual(1);
      expect(food.minAgeMonths, food.id).toBeLessThanOrEqual(72);
    }
  });

  it.each([
    ['chicken-sasami-boiled', 2], ['firm-tofu', 2], ['katsuobushi', 2], ['chicken-liver-boiled', 3],
    ['aji-boiled', 3], ['sawara-boiled', 3], ['beef-liver-boiled', 3], ['pork-liver-boiled', 3],
    ['cream-cheese', 3], ['kanten-powder', 3], ['avocado', 3], ['blueberry', 3],
    ['prune-dried', 3], ['mikan-canned', 3], ['peach-canned', 3],
    ['apple-juice', 4], ['orange-juice', 4], ['peanut-paste', 4],
    ['cooked-white-rice', 4], ['dashi-granules', 4], ['mango', 4], ['papaya', 4],
    ['barley-boiled', 4], ['millet-cooked', 4], ['quinoa-cooked', 4],
    ['button-mushroom-boiled', 4], ['shiitake-dried', 4], ['atsuage', 4], ['okara', 4],
    ['vegetable-juice', 4], ['almond-ground', 4], ['cashew-ground', 4], ['walnut-ground', 4],
    ['egg-white-boiled', 2], ['katsuo-boiled', 2], ['chicken-mince-cooked', 2],
    ['saury-grilled', 3],
    ['soy-sauce-koikuchi', 3], ['soy-sauce-usukuchi', 3], ['miso-red', 3],
    ['miso-white-sweet', 3], ['salt', 3], ['sugar-white', 2],
  ] as const)('should place %s at stage %i', (id, stage) => {
    expect(get(id).minStage).toBe(stage);
  });

  it.each([
    ['honey', 12], ['dried-shrimp', 24], ['hojicha', 19],
    ['sencha', 19], ['eringi-boiled', 19], ['tarako', 19], ['unagi-kabayaki', 19],
    ['shrimp-boiled', 24], ['crab-boiled', 24], ['oyster-cooked', 24], ['scallop-boiled', 24],
    ['konnyaku', 19],
    ['squid-boiled', 36], ['octopus-boiled', 36], ['ikura', 36],
    ['abalone-boiled', 72],
  ] as const)('should not suggest %s before %i months', (id, months) => {
    expect(get(id).minAgeMonths).toBe(months);
  });

  it('should pin the phase 0 safety notes and the sesame paste group', () => {
    const shrimpOrCrab = 'Packs often warn that shrimp or crab may be mixed in.';
    const exact: Record<string, string> = {
      honey: 'Never before 12 months: risk of infant botulism, even cooked.',
      'milk-low-fat': 'Whole-fat is advised under 3 (France).',
      'yoghurt-low-fat': 'Whole-fat is advised under 3 (France).',
      'swordfish-boiled': 'France: avoid before 3 (mercury); Japan sets no limit for children.',
      'nori-tsukudani': 'Very salty: a pinch at most.',
      hojicha: 'Contains caffeine; France: no tea before 3. Mugicha is caffeine-free.',
      'beef-mince-cooked': 'Cook through: no pink in the middle.',
      'pork-mince-cooked': 'Cook through: no pink in the middle.',
      'chicken-mince-cooked': 'Cook through: no pink in the middle.',
      'niboshi-powder': shrimpOrCrab,
      'aosa-dried': shrimpOrCrab,
      'soymilk-unsweetened': 'For cooking; not a substitute for milk or formula.',
    };
    for (const [id, note] of Object.entries(exact)) expect(get(id).note, id).toBe(note);
    for (const id of ['shirasu', 'shirasuboshi', 'aonori-dried']) {
      expect(get(id).note, id).toContain(shrimpOrCrab);
    }
    for (const id of ['ham-roast', 'wiener-sausage']) {
      expect(get(id).note, id).toContain('Check the label: often egg, milk or soy.');
    }
    expect(get('tamago-bolo').note).toContain('Some brands add milk: check the label.');
    // The move to protein is deferred until servingGrams treats nut and seed pastes as teaspoon foods.
    expect(get('sesame-paste').group).toBe('fat');
  });

  it('should never suggest drinks, seasonings, oils or porridge textures', () => {
    const unsuggested = [
      'water', 'barley-tea', 'rooibos-tea', 'hojicha', 'sencha', 'oral-rehydration-solution',
      'formula-powder', 'formula-prepared', 'omoyu', 'okayu-8x', 'okayu-7x',
      'rice-flour', 'cornstarch', 'katakuriko',
      'kombu-dashi', 'awase-dashi', 'niboshi-dashi', 'shiitake-dashi', 'dashi-granules',
      'wheat-flour-soft', 'panko', 'gelatin-powder', 'kanten-powder', 'skim-milk-powder',
      'salt', 'sugar-white', 'soy-sauce-koikuchi', 'soy-sauce-usukuchi', 'miso-red', 'miso-white-sweet',
      'ketchup', 'curry-powder', 'lemon-juice', 'yuzu-juice', 'honey', 'kizami-kombu', 'matsutake',
      'apple-juice', 'orange-juice', 'vegetable-juice', 'drinking-yoghurt', 'amazake',
      'milk-low-fat', 'yoghurt-low-fat', 'swordfish-boiled', 'nori-tsukudani',
      'rolled-oats-dry', 'udon-dried', 'hijiki-dried', 'shiitake-dried',
    ];
    for (const id of unsuggested) expect(get(id).suggest, id).toBe(false);
    for (const food of FOOD_SEED.filter((f) => f.group === 'fat' && f.id !== 'sesame-paste')) {
      expect(food.suggest, food.id).toBe(false);
    }
    expect(get('sesame-paste').suggest).toBeUndefined();
    // Katsuo dashi is introduced on purpose from 初期, and is the first fish a baby meets.
    expect(get('katsuo-dashi').suggest).toBeUndefined();
    expect(get('okayu-10x').suggest).toBeUndefined();
  });

  it.each([
    'apple', 'pear-western', 'nashi', 'shokupan', 'roll-bread', 'french-bread',
    'cherry-tomato', 'grape', 'cherry', 'blueberry', 'quail-egg-boiled',
    'processed-cheese', 'mozzarella', 'wiener-sausage', 'ham-roast', 'kamaboko', 'chikuwa', 'hanpen',
    'chickpeas-boiled', 'lentils-boiled', 'soybeans-boiled', 'edamame-boiled', 'azuki-boiled',
    'kidney-beans-boiled', 'soramame-boiled', 'green-peas-boiled', 'sweetcorn-boiled',
    'peanut-paste', 'almond-ground', 'cashew-ground', 'walnut-ground',
    'kombu-dashi', 'awase-dashi', 'hijiki-dried', 'hijiki-boiled', 'shirasu', 'shirasuboshi',
    'milk-whole', 'skim-milk-powder', 'egg-yolk', 'natto', 'hikiwari-natto', 'kinako',
    'nagaimo-boiled', 'udon-dried', 'somen-boiled', 'wakame-dried-cut', 'wakame-desalted',
    'yaki-nori', 'aonori-dried', 'tamago-bolo', 'mayonnaise', 'senbei-shoyu', 'pomegranate',
    'kizami-kombu', 'chicken-liver-boiled', 'pork-liver-boiled', 'beef-liver-boiled', 'konnyaku',
    'persimmon', 'raisin', 'prune-dried', 'apricot-dried', 'fig-dried', 'banana-dried', 'persimmon-dried',
    'shiitake-boiled', 'shimeji-boiled', 'maitake-boiled', 'enoki-boiled', 'button-mushroom-boiled',
    'kanten-powder',
  ])('should carry a preparation note on %s', (id) => {
    expect(get(id).note).toBeTruthy();
  });

  it('should warn that yolk is separated at once and that delayed vomiting needs a doctor', () => {
    expect(get('egg-yolk').note).toMatch(/separate/i);
    expect(get('egg-yolk').note).toMatch(/vomit/i);
  });

  it('should keep kombu iodine within the infant upper limit', () => {
    // 昆布だし 5,300 µg/100 g; 日本人の食事摂取基準2025 upper limit 250–350 µg/day under 1 year.
    expect(get('kombu-dashi').note).toMatch(/1 teaspoon/i);
    expect(get('kizami-kombu').note).toMatch(/iodine/i);
  });

  it('should warn that liver is very high in vitamin A', () => {
    for (const id of ['chicken-liver-boiled', 'pork-liver-boiled', 'beef-liver-boiled']) {
      expect(get(id).note, id).toMatch(/vitamin A/i);
    }
  });

  it('should make raw apple a cooked-only food and cherry tomatoes quartered', () => {
    expect(get('apple').note).toMatch(/not even grated/i);
    expect(get('cherry-tomato').note).toMatch(/quarter/i);
  });

  it('should include the Okinawan staples', () => {
    for (const id of ['shima-dofu', 'yushi-dofu', 'beni-imo', 'ta-imo', 'mozuku-desalted']) {
      expect(byId.has(id), id).toBe(true);
    }
    expect(get('shima-dofu').allergens).toContain('soy');
    expect(get('shima-dofu').minStage).toBe(2);
  });
});

/**
 * The prepared row is not an independent measurement: it is the powder row at
 * the dilution its own name states. Writing both by hand let three numbers
 * drift out of step with the powder they are made from — iron among them, on
 * the one nutrient the weaning guidance is built around. This keeps them tied.
 */
describe('infant formula rows', () => {
  const DILUTION = 0.13;
  const powder = FOOD_SEED.find((f) => f.id === 'formula-powder')!;
  const prepared = FOOD_SEED.find((f) => f.id === 'formula-prepared')!;

  /** Decimals actually written in the seed, so each value is only held to the precision it claims. */
  const decimals = (value: number) => (String(value).split('.')[1] ?? '').length;

  it('should make the prepared row up from the powder at the stated dilution', () => {
    for (const key of NUTRIENT_KEYS) {
      const expected = powder.nutrients[key] * DILUTION;
      expect(prepared.nutrients[key], key).toBeCloseTo(expected, decimals(prepared.nutrients[key]));
    }
  });
});

describe('milk rows', () => {
  it('should carry every milk the nutrient targets are built from', () => {
    for (const id of Object.values(MILK_FOOD_ID)) {
      if (id === null) continue;
      expect(FOOD_SEED.find((f) => f.id === id), id).toBeDefined();
    }
  });

  it('should never suggest a milk as a food to try', () => {
    for (const [source, id] of Object.entries(MILK_FOOD_ID)) {
      // Cow's milk is also a cooking ingredient from stage 2, so it may be suggested.
      if (id === null || source === 'cow') continue;
      expect(FOOD_SEED.find((f) => f.id === id)!.suggest, id).toBe(false);
    }
  });

  it('should keep cow milk suggestable as a cooking ingredient', () => {
    expect(FOOD_SEED.find((f) => f.id === 'milk-whole')!.suggest).not.toBe(false);
  });
});

/**
 * Generic white fish flakes (白身魚) are how they are sold and how a parent
 * logs them, so the row has to be findable by its Japanese name and count
 * as the white fish the weaning order starts from.
 */
describe('white fish flakes', () => {
  it('should be found by searching 白身魚', () => {
    expect(rankSuggestions('白身魚', [], FOOD_SEED)[0]?.id).toBe('white-fish-flakes');
  });

  it('should count as a first protein and as white fish', () => {
    expect(LADDERS.firstProteins[0].ids).toContain('white-fish-flakes');
    expect(LADDERS.fish[0].ids).toContain('white-fish-flakes');
  });
});

/**
 * Consommé (コンソメ, #40) is how French-style stock reaches a Japanese kitchen:
 * a cube or granules of meat (mostly chicken) and vegetable extract. The
 * standard product declares wheat, milk, soy, chicken and beef, and is nearly
 * half salt, so it is a seasoning to log, never a food to suggest.
 */
describe('consommé', () => {
  const consomme = () => FOOD_SEED.find((f) => f.id === 'consomme-cube');

  it('should be found by searching コンソメ, consommé or bouillon', () => {
    for (const q of ['コンソメ', 'consommé', 'bouillon']) {
      expect(rankSuggestions(q, [], FOOD_SEED)[0]?.id, q).toBe('consomme-cube');
    }
  });

  it('should declare the allergens on the standard label', () => {
    expect([...(consomme()?.allergens ?? [])].sort())
      .toEqual(['beef', 'chicken', 'milk', 'soy', 'wheat']);
  });

  it('should be loggable but never suggested, with a salt warning', () => {
    expect(consomme()?.suggest).toBe(false);
    expect(consomme()?.note).toMatch(/salt/i);
    expect(consomme()?.nutrients.sodiumMg).toBeGreaterThan(10000);
  });
});

/**
 * Kameda's 野菜ハイハイン (#41) is the iron-fortified baby rice cracker: 20 mg
 * iron per 100 g from iron pyrophosphate, 0.7 mg per 2-piece bag. Plain
 * ハイハイン is fortified with calcium, not iron, so it is not this row.
 */
describe('iron-fortified baby rice cracker', () => {
  const haihain = () => FOOD_SEED.find((f) => f.id === 'yasai-haihain');

  it('should be found by searching ハイハイン, haihain or senbei', () => {
    expect(rankSuggestions('ハイハイン', [], FOOD_SEED)[0]?.id).toBe('yasai-haihain');
    expect(rankSuggestions('haihain', [], FOOD_SEED)[0]?.id).toBe('yasai-haihain');
    expect(rankSuggestions('senbei', [], FOOD_SEED).map((s) => s.id)).toContain('yasai-haihain');
  });

  it('should carry the label iron and declare none of the 28 allergens', () => {
    expect(haihain()?.nutrients.ironMg).toBe(20);
    expect(haihain()?.allergens).toEqual([]);
    expect(haihain()?.group).toBe('grain');
  });

  it('should stay out of the iron suggestions, where per-100 g it would outrank liver', () => {
    expect(haihain()?.suggest).toBe(false);
  });
});

describe('counted foods', () => {
  it('should name the piece of every counted food', () => {
    for (const food of FOOD_SEED.filter((f) => f.unit === 'piece')) {
      expect(food.gramsPerPiece, food.id).toBeGreaterThan(0);
      expect(food.pieceName?.one, food.id).toBeTruthy();
      expect(food.pieceName?.other, food.id).toBeTruthy();
    }
  });

  it('should name pieces only for counted foods', () => {
    for (const food of FOOD_SEED.filter((f) => f.unit !== 'piece')) {
      expect(food.pieceName, food.id).toBeUndefined();
    }
  });

  it('should count every egg in eggs', () => {
    for (const id of ['egg-whole-boiled', 'egg-yolk', 'egg-white-boiled', 'quail-egg-boiled']) {
      expect(FOOD_SEED.find((f) => f.id === id)?.unit, id).toBe('piece');
    }
  });
});
