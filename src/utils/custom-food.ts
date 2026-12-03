import { FOOD_SEED, IMPLIED_ALLERGENS } from '../data/food-seed';
import type { Allergen } from './allergens';
import type { Food, FoodGroup, SeedFood } from '../types/food';

/** One form for katakana/hiragana and half/full-width, so ウドン, ｳﾄﾞﾝ and うどん compare equal. */
export function foldText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

function words(text: string): string[] {
  return foldText(text).split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Names whose seed row the plain word would not reach: a cooking prefix
 * (ゆでうどん, 食パン), a spelling (ソーメン), or a generic word (pasta).
 * 焼きそば is wheat noodles: without it, そば would make it buckwheat.
 * "peanut butter" stops its butter from reading as milk.
 */
const KEYWORDS: Record<string, string> = {
  うどん: 'udon-boiled',
  そーめん: 'somen-boiled',
  ぱん: 'shokupan',
  らーめん: 'chukamen-boiled',
  焼きそば: 'chukamen-boiled',
  焼そば: 'chukamen-boiled',
  やきそば: 'chukamen-boiled',
  卵: 'egg-whole-boiled',
  たまご: 'egg-whole-boiled',
  小麦: 'wheat-flour-soft',
  pasta: 'spaghetti-boiled',
  'peanut butter': 'peanut-paste',
};

/** Plants whose "milk" is not dairy. */
const PLANT_MILK_BASES = ['almond', 'cashew', 'coconut', 'hemp', 'macadamia', 'oat', 'pea', 'rice', 'soy', 'soya'];
/**
 * Plants whose "yoghurt" is not dairy. Not coconut: « yaourt à la noix de coco » is almost always a
 * dairy yoghurt with coconut, and a lost milk exposure is as bad as a false one.
 */
const PLANT_YOGHURT_BASES = PLANT_MILK_BASES.filter((base) => base !== 'coconut');

/**
 * Plant milks, yoghurts and creams: their "milk", "yoghurt" or "cream" is not dairy. The plant
 * itself still counts, from its seed row or word: almond milk is almond, soya yogurt soy, cream of
 * wheat wheat. Breast milk is a seed name already, so its row holds the milk.
 */
const NOT_DAIRY = [
  ...PLANT_MILK_BASES.map((base) => `${base} milk`),
  ...PLANT_YOGHURT_BASES.flatMap((base) => [`${base} yoghurt`, `${base} yogurt`]),
  'coconut cream', 'rice cream', 'cream of rice', 'chestnut cream', 'cream of wheat',
];

interface Match {
  text: string;
  group?: FoodGroup;
  allergens: readonly Allergen[];
}

/** Every seed row, keyword and allergen-implying word the typed name contains. */
function findMatches(name: string, seed: readonly SeedFood[]): Match[] {
  const folded = foldText(name);
  const typed = words(name);
  const matches: Match[] = [];
  const add = (text: string, food: SeedFood | undefined) => {
    if (food) matches.push({ text, group: food.group, allergens: food.allergens });
  };

  for (const food of seed) {
    // "Udon, boiled" and "Roll bread (butter roll)" are named by what comes before the qualifier.
    const base = words(food.name.split(/[,(]/)[0]);
    if (base.length > 0 && base.every((w) => typed.includes(w))) add(base.join(' '), food);
    const ja = food.nameJa ? foldText(food.nameJa) : '';
    if (ja && folded.includes(ja)) add(ja, food);
  }
  for (const [keyword, id] of Object.entries(KEYWORDS)) {
    if (folded.includes(keyword)) add(keyword, seed.find((f) => f.id === id));
  }
  const phrase = ` ${typed.join(' ')} `; // whole words: "goat milk" is not "oat milk"
  // Only the dairy word of a plant name is dropped: the cream in "almond milk with cream" still counts.
  const plantWords = new Set(NOT_DAIRY.filter((p) => phrase.includes(` ${p} `)).flatMap((p) => p.split(' ')));
  for (const w of typed) {
    const allergen = IMPLIED_ALLERGENS[w];
    if (allergen && !(allergen === 'milk' && plantWords.has(w))) matches.push({ text: w, allergens: [allergen] });
  }
  return matches;
}

/**
 * Group and allergens for a food typed by hand. Every food the name contains
 * adds its allergens (かぼちゃパン is pumpkin and wheat), except one read
 * inside a longer match (the パン of パン粉, the そば of 焼きそば). The group
 * is the longest match's. Without this a free-typed "kitsune udon" was saved
 * as `other` with no allergens, so wheat never counted.
 * ponytail: name matching, not understanding — "cod liver oil" reads as cod,
 * "chicken nuggets" misses wheat. An allergen picker on custom foods is the upgrade.
 */
export function inferCustomFood(
  name: string,
  seed: readonly SeedFood[] = FOOD_SEED,
): { group: FoodGroup; allergens: Allergen[] } {
  const all = findMatches(name, seed);
  const kept = all.filter((m) => !all.some((o) => o.text.length > m.text.length && o.text.includes(m.text)));
  const grouped = kept.filter((m) => m.group).sort((a, b) => b.text.length - a.text.length);
  return {
    group: grouped[0]?.group ?? 'other',
    allergens: [...new Set(kept.flatMap((m) => m.allergens))],
  };
}

/**
 * Applied on read, so custom foods saved before inference existed are repaired
 * without a migration. Only adds allergens; keeps a group other than `other`.
 */
export function repairCustomFood(food: Food): Food {
  if (food.nutrientSource !== 'manual') return food;
  const inferred = inferCustomFood(food.name);
  return {
    ...food,
    group: food.group === 'other' ? inferred.group : food.group,
    allergens: [...new Set([...food.allergens, ...inferred.allergens])],
  };
}
