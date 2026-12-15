import type { Acceptance, MealItem, MealScale, WeaningStage } from '../types/food';
import type { CatalogEntry, FoodChoice, VoiceMealResponseItem } from '../types/voice-meal';
import type { Settled } from './voice-meal-draft';
import { nameKey, productAllergens } from './custom-food';
import { isWeighedPiece, lonePortions, packOneGrams, packShares, piecesFromGrams, splitPack, startPortions, type PortionFood } from './photo-amounts';
import { lineKey } from './photo-lines';

/** One item of the answer and what it became. */
export interface ReadItem { item: VoiceMealResponseItem; result: Settled }

/** A first allergen introduction is never estimated, food or dose: a wrong one records a false exposure. */
const firstIntroduction = (entry: CatalogEntry) => entry.allergens.length > 0 && !entry.introduced;

/** The catalog food behind an id when its amount may be estimated. */
function estimable(foodId: string, catalog: Map<string, CatalogEntry>): CatalogEntry | undefined {
  const entry = catalog.get(foodId);
  return entry && !firstIntroduction(entry) ? entry : undefined;
}

/**
 * A note on the photos is taken as is: what it says she ate (a refusal included) stays on the row.
 * At `factor` times its one: a pack of portions starts at several.
 */
function lineRow(food: FoodChoice, scale: MealScale, heard: Acceptance | null, unit: 'g' | 'piece' = 'g', factor = 1): Settled {
  const row: MealItem = { foodId: food.foodId, name: food.name, quantity: scale.one * factor, unit, acceptance: heard ?? 'all', scale };
  return { kind: 'row', settles: lineKey(food.foodId, scale), row };
}

/**
 * A pack's rows sized from one container: an amount question becomes its row, a food question's
 * choices carry it. A food still asked (never estimated: a first allergen introduction) says which
 * pack it is in, where the parent reads it apart from the pack's line.
 */
function sizePack(group: ReadItem[], catalog: Map<string, CatalogEntry>, stage: WeaningStage): Settled[] {
  const name = group[0].item.pack!;
  const content = group.find((r) => r.item.packContent)?.item.packContent ?? null;
  const foods = group.flatMap((r) => {
    const portion = r.item.foodId === null ? undefined : catalog.get(r.item.foodId)?.portion;
    return portion ? [portion] : [];
  });
  const container = packOneGrams(content, foods, stage);
  if (!container) return group.map((r) => r.result);
  const grams = splitPack(container.grams, packShares(group.map((r) => r.item.share ?? null)));
  const pack = { key: nameKey(name), name, grams: container.grams, guessed: container.guessed };
  // A printed unit sized by the container rules (no portions) starts at one, as before.
  const start = container.portions === undefined ? 1 : startPortions(container.grams, container.portions, foods, stage);
  return group.map(({ item, result }, i) => {
    const scale: MealScale = { one: grams[i], steps: container.units ? 'count' : 'fraction', estimated: true, pack };
    if (result.kind !== 'question') return result;
    const question = { ...result.question, pack: { key: pack.key, name } };
    if (question.food) {
      return estimable(question.food.foodId, catalog) ? lineRow(question.food, scale, item.acceptance, 'g', start) : { ...result, question };
    }
    if (!question.pick) return { ...result, question };
    const sized = start === 1 ? { scale } : { scale, factor: start };
    const choices = question.pick.choices.map((c) => (!c.isNew && estimable(c.foodId, catalog) ? { ...c, ...sized } : c));
    return { ...result, question: { ...question, pick: { ...question.pick, choices } } };
  });
}

const present = (foods: (PortionFood | undefined)[]) => foods.filter((f): f is PortionFood => f !== undefined);

/**
 * Lone foods at her stage's portion, shared within their guide slot with the meal's other lone
 * foods (a food question counts once, by its first estimable choice). Foods with no portion are asked.
 */
function sizeLone(reads: ReadItem[], catalog: Map<string, CatalogEntry>, stage: WeaningStage): Settled[] {
  const portionOf = (foodId: string) => estimable(foodId, catalog)?.portion;
  const settled = reads.map(({ result }) =>
    (result.kind === 'question' && result.question.food ? portionOf(result.question.food.foodId) : undefined));
  const choiceFoods = reads.map(({ result }) =>
    (result.kind === 'question' ? result.question.pick?.choices.map((c) => (c.isNew ? undefined : portionOf(c.foodId))) ?? [] : []));
  const firsts = choiceFoods.map((foods) => foods.find((f) => f !== undefined));
  const among = (food: PortionFood, others: PortionFood[]) => lonePortions([...others, food], stage).at(-1) ?? null;
  // Shared in grams, then a counted food is turned into its own pieces.
  const sized = (food: PortionFood, grams: number) => (isWeighedPiece(food) ? piecesFromGrams(grams, food.gramsPerPiece) : grams);
  const scale = (one: number): MealScale => ({ one, steps: 'fraction', estimated: true });

  return reads.map(({ item, result }, i) => {
    if (result.kind !== 'question') return result;
    const { question } = result;
    const food = settled[i];
    if (food && question.food) {
      const one = among(food, present([...settled.filter((_, k) => k !== i), ...firsts]));
      return one === null ? result
        : lineRow(question.food, scale(sized(food, one)), item.acceptance, isWeighedPiece(food) ? 'piece' : 'g');
    }
    if (!question.pick) return result;
    const others = present([...settled, ...firsts.filter((_, k) => k !== i)]);
    const choices = question.pick.choices.map((c, k) => {
      const f = choiceFoods[i][k];
      const one = f ? among(f, others) : null;
      return f && one !== null ? { ...c, scale: scale(sized(f, one)) } : c;
    });
    return { ...result, question: { ...question, pick: { ...question.pick, choices } } };
  });
}

/**
 * A new product counted in pieces starts at one bag, its chips counting pieces, unless one of its
 * label's allergens was never eaten in this family, or its label's allergens were not read: that dose is asked.
 */
function withBag(result: Settled, eaten: Set<string>): Settled {
  if (result.kind !== 'question' || !result.question.pick) return result;
  const { question } = result;
  const choices = question.pick!.choices.map((c): FoodChoice => {
    const bag = c.product?.piecesPerPack;
    if (!c.isNew || !bag || c.unit !== 'piece' || !c.gramsPerPiece) return c;
    // An allergen declaration not on the photos is not read as none; the allergens its names imply are saved too.
    if (!c.product!.allergens || !productAllergens(c.name, c.product!).every((a) => eaten.has(a))) return c;
    return { ...c, scale: { one: 1, steps: 'count', estimated: true }, factor: bag };
  });
  return { ...result, question: { ...question, pick: { ...question.pick!, choices } } };
}

/**
 * A photo meal's items, sized where nothing printed says how much, in the order to admit them: a
 * pack together (every food grouped by its name, each once), every other item alone. `repeated`: a
 * pack's food listed again (two photos of one pouch) was dropped. A pack is never capped here: four
 * foods at most once dropped the chicken a label printed after four vegetables. The meal's own
 * capacity is the only limit.
 */
export function sizePhotoItems(
  reads: ReadItem[], catalog: Map<string, CatalogEntry>, stage: WeaningStage,
): { units: Settled[][]; repeated: boolean } {
  const groups = new Map<string, ReadItem[]>();
  const order: (ReadItem | string)[] = [];
  const lone: ReadItem[] = [];
  let repeated = false;
  const foodOf = (r: ReadItem) => r.item.foodId ?? nameKey(r.item.heard);
  for (const r of reads) {
    const key = r.item.pack ? nameKey(r.item.pack) : '';
    if (!key) {
      order.push(r);
      lone.push(r);
      continue;
    }
    const group = groups.get(key) ?? [];
    if (!groups.has(key)) {
      groups.set(key, group);
      order.push(key);
    }
    if (group.some((g) => foodOf(g) === foodOf(r))) repeated = true;
    else group.push(r);
  }
  const loneSized = sizeLone(lone, catalog, stage);
  const sizedOf = new Map(lone.map((r, i) => [r, loneSized[i]]));
  const eaten = new Set([...catalog.values()].filter((e) => e.introduced).flatMap((e) => e.allergens));
  const units = order.map((o) => (typeof o === 'string' ? sizePack(groups.get(o)!, catalog, stage) : [sizedOf.get(o)!]));
  return { units: units.map((unit) => unit.map((result) => withBag(result, eaten))), repeated };
}
