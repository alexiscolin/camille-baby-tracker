import { FOOD_SEED, IMPLIED_ALLERGENS } from '../data/food-seed';
import type { Allergen } from './allergens';
import type { Food, FoodGroup, ProductLabel, SeedFood } from '../types/food';

/** One form for katakana/hiragana and half/full-width, so ウドン, ｳﾄﾞﾝ and うどん compare equal. */
export function foldText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/**
 * A printed name as one key: folded, without spaces, punctuation or symbols, so a front read over
 * two lines is the same product (「鉄分入り りんごせんべい」 = 「鉄分入りりんごせんべい」).
 */
export function nameKey(text: string): string {
  return foldText(text).replace(/[\s\p{P}\p{S}]/gu, '');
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

/**
 * Allergen words a name may say it has none of, folded (katakana as hiragana), longest first. Only
 * these are taken out before a « free of » marker: dropping more could hide a real allergen.
 */
const FREE_OF_JA = ['乳成分', '乳製品', '小麦粉', '牛乳', '小麦', 'たまご', '卵', '乳', 'そば', '落花生', 'ぴーなっつ', 'えび', 'かに', '大豆', 'ごま', 'くるみ'];
const FREE_OF_EN = 'eggs?|milk|dairy|wheat|gluten|soya?|peanuts?|nuts?|sesame|fish|shellfish|shrimp|crab';
const FREE_OF = [
  // 「卵不使用」, 「卵・乳・小麦不使用」, 「乳成分フリー」
  new RegExp(`(?:${FREE_OF_JA.join('|')})(?:[・、,/と](?:${FREE_OF_JA.join('|')}))*(?:不使用|ふりー|なし|抜き|除去|を使用していません|を使っていません|は使用していません)`, 'g'),
  // "egg-free", "egg free", "no egg", "without milk", "non-dairy"
  new RegExp(`\\b(?:${FREE_OF_EN})[- ]?free\\b`, 'g'),
  new RegExp(`\\b(?:no|without|non)[- ](?:${FREE_OF_EN})\\b`, 'g'),
];

/** The name without what it says it has none of: « 卵不使用ボーロ » is not egg, « egg-free wheat cookie » is still wheat. */
function withoutFreeOf(name: string): string {
  return FREE_OF.reduce((text, pattern) => text.replace(pattern, ' '), foldText(name));
}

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
  const all = findMatches(withoutFreeOf(name), seed);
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

/**
 * A new product's allergens as saved: its label's (none known when its list was not on the photos)
 * plus those its English and Japanese names imply.
 */
export function productAllergens(name: string, product: ProductLabel): Allergen[] {
  const named = product.nameJa ? inferCustomFood(product.nameJa).allergens : [];
  return [...new Set([...(product.allergens ?? []), ...inferCustomFood(name).allergens, ...named])];
}
