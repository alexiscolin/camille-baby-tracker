import type { FoodUnit, MealItem, MealScale, WordsSource } from '../types/food';
import type { FoodChoice, VoiceAnswer, VoiceQuestion } from '../types/voice-meal';
import { fitsFood, validAmount, type AmountFood } from './voice-meal-amount';
import { allergenLabel } from './allergens';

/** The units a question can be asked in. Grams have none of their own and are asked in teaspoons. */
export const ASKED_UNITS = ['tsp', 'ml', 'piece'] as const;
export type AmountUnit = (typeof ASKED_UNITS)[number];

export const isAmountUnit = (unit: FoodUnit): unit is AmountUnit => (ASKED_UNITS as readonly FoodUnit[]).includes(unit);

/**
 * The unit to ask an open amount in: the unit said when it fits the food (only its number was off:
 * « 400 ml »), else the food's natural unit. None: see amountUnit.
 */
export function askedUnit(said: FoodUnit | undefined, food: AmountFood | undefined): FoodUnit | undefined {
  return said && isAmountUnit(said) && fitsFood(said, food) ? said : food?.unit;
}

/**
 * The unit an open amount is asked in, and saved in: the question's own, else teaspoons for a seed
 * food (spooned). None for a family food of unknown unit: the parent says how it is given.
 */
export const amountUnit = (q: VoiceQuestion): AmountUnit | null => {
  if (q.unit && isAmountUnit(q.unit)) return q.unit;
  return q.food?.seed ? 'tsp' : null;
};

/**
 * How a row's food is given, kept on the row in memory for Save to teach a family food with no
 * unit yet: its choice's unit (the model's judgment, or a label's), and its noun when counted.
 * Nothing for a seed food: the seed is the single source of its unit and noun.
 */
export function givenFields(food: Pick<FoodChoice, 'unit' | 'pieceName' | 'seed'>): Pick<MealItem, 'foodUnit' | 'pieceName'> {
  if (food.seed || !food.unit) return {};
  return { foodUnit: food.unit, ...(food.unit === 'piece' && food.pieceName ? { pieceName: food.pieceName } : {}) };
}

function toRow(food: FoodChoice, q: VoiceQuestion, quantity: number, unit: MealItem['unit'], given = true): MealItem {
  const row: MealItem = { foodId: food.foodId, name: food.name, quantity, unit, ...(given ? givenFields(food) : {}) };
  if (q.acceptance) row.acceptance = q.acceptance;
  if (food.product) row.product = food.product;
  return row;
}

/**
 * The row an amount question becomes, in the unit it was answered in. How its food is given is
 * kept only when that is the food's own unit: a parent who answered in another unit overrode the
 * model, as on a row whose unit is switched, so the model's unit and noun are never taught.
 */
const askedRow = (food: FoodChoice, q: VoiceQuestion, quantity: number, unit: FoodUnit): MealItem =>
  toRow(food, q, quantity, unit, unit === food.unit);

/**
 * A pick that joins a photo line: at `factor` times its line's one (one bag of a product, in its
 * pieces), in grams for a pack's row or a portion; eaten, unless a note said otherwise.
 */
function lineRow(food: FoodChoice, q: VoiceQuestion, scale: MealScale): MealItem {
  const unit = !scale.pack && (food.unit === 'piece' || food.unit === 'ml') ? food.unit : 'g';
  return { ...toRow(food, { ...q, acceptance: q.acceptance ?? 'all' }, scale.one * (food.factor ?? 1), unit), scale };
}

/** Words as a sentence says them: « egg », « wheat and milk », « wheat, milk and egg ». */
function inWords(words: readonly string[]): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** The allergens a question's food would be the family's first of, in a sentence's words; null when none. */
export function firstAllergenWords(q: Pick<VoiceQuestion, 'firstAllergens'>): string | null {
  return q.firstAllergens?.length ? inWords(q.firstAllergens.map((a) => allergenLabel(a).toLowerCase())) : null;
}

/**
 * What a question asks about, as a title the parent recognises: the allergen it would be a first
 * of (« Chicken »: the pack's label says 鶏肉), else the words heard or read.
 */
const WORDS_FROM: Record<WordsSource, string> = { label: 'on the label', photo: 'in the photo', typed: 'typed', voice: 'heard' };

/**
 * What a food's words are said after: where they came from (see VoiceQuestion.heardIn). Not
 * recorded, a pack's food was read on its label (`packed`), any other said.
 */
export function wordsFrom(heardIn: WordsSource | undefined, packed: boolean): string {
  return WORDS_FROM[heardIn ?? (packed ? 'label' : 'voice')];
}

export function questionSubject(q: Pick<VoiceQuestion, 'firstAllergens' | 'heard'>): string {
  const first = firstAllergenWords(q);
  return first ? `${first[0].toUpperCase()}${first.slice(1)}` : `« ${q.heard} »`;
}

/**
 * A food that is settled but whose amount is still to say, as the row it is: asking how much in the
 * unit the question asks in, else how it is given, as a food typed in does (one amount UI for the
 * meal). What was heard stays, else all of it, as every row starts; the words heard go with it, and
 * `choices`, the variants it was picked among, so a wrong one is swapped on the row itself.
 */
export function askRow(q: VoiceQuestion & { food: FoodChoice }, choices?: FoodChoice[]): MealItem {
  const unit = amountUnit(q);
  return {
    // The unit is a placeholder while it is asked: never taught to the food.
    ...askedRow(q.food, { ...q, acceptance: q.acceptance ?? 'all' }, 0, unit ?? 'tsp'),
    amountOpen: true,
    ...(unit ? {} : { unitOpen: true as const }),
    heard: q.heard,
    ...(q.heardIn ? { heardIn: q.heardIn } : {}),
    // One answer offered is no choice: nothing to swap to.
    ...(choices && choices.length > 1 ? { choices } : {}),
    ...(q.seq !== undefined ? { seq: q.seq } : {}),
  };
}

/**
 * The row a food picked on a question asks its amount on: in the unit said when it fits the food,
 * else in its natural unit (a senbei in pieces). An amount said is asked again: never kept unchecked.
 */
function pickedRow(q: VoiceQuestion, choice: FoodChoice, choices?: FoodChoice[]): MealItem {
  const asked: VoiceQuestion & { food: FoodChoice } = { ...q, food: choice };
  const unit = askedUnit(q.unit, choice);
  if (unit) asked.unit = unit;
  else delete asked.unit;
  return askRow(asked, choices);
}

/**
 * A new food offered alone (« Add “Rice cakes” »), that does not join a photo line: its Add only
 * confirmed a name the row shows before its amount is tapped, and that tap confirms it instead.
 * Never a pack's food: its tap makes it part of its pack (answerQuestion), whose dose nobody knows.
 */
function onlyNewFood(q: VoiceQuestion): FoodChoice | null {
  const [only, ...others] = q.pick?.kind === 'unknown' ? q.pick.choices : [];
  return only?.isNew && others.length === 0 && !only.scale && !q.pack ? only : null;
}

/**
 * A draft's questions as the form keeps them: a food already settled asks only how much, on its own
 * row (askRow), as does a new food offered alone; a food still to pick stays a question. Nothing
 * heard is taken without a tap: a refusal heard waits on its row for the parent's, and a new food
 * heard refused, whose row would ask nothing, keeps its Add.
 */
export function splitAsked(questions: VoiceQuestion[]): { rows: MealItem[]; picks: VoiceQuestion[] } {
  const rows: MealItem[] = [];
  const picks: VoiceQuestion[] = [];
  for (const q of questions) {
    const only = onlyNewFood(q);
    const refused = q.acceptance === 'refused';
    if (q.food && !q.pick) rows.push({ ...askRow({ ...q, food: q.food }), ...(refused ? { refusalHeard: true as const } : {}) });
    else if (only && !refused) rows.push(pickedRow(q, only));
    else picks.push(q);
  }
  return { rows, picks };
}

/**
 * Another of a row's variants (`choices`), swapped in place: the food and how it is given change,
 * what she ate stays, and the amount with it when the new food takes it (an egg's ½ is half a yolk
 * too; 3 eggs are not 3 shoyu senbei). Otherwise the amount is asked again, in the unit it was in
 * when the new food takes it, else in the new food's own. An amount not known stays not known.
 */
export function swapChoice(row: MealItem, choice: FoodChoice): MealItem {
  const swapped: MealItem = { ...row, foodId: choice.foodId, name: choice.name };
  // What belonged to the food swapped out goes with it: how it is given, its pack, its piece
  // weight, an amount remembered from its last meal.
  delete swapped.foodUnit;
  delete swapped.pieceName;
  delete swapped.product;
  delete swapped.pieceGrams;
  delete swapped.remembered;
  if (choice.product) swapped.product = choice.product;
  const settled = !row.amountOpen && !row.unitOpen && !row.amountUnknown;
  const kept = settled ? validAmount(row.quantity, row.unit, choice) !== null : !row.unitOpen && fitsFood(row.unit, choice);
  if (!kept) {
    const unit = askedUnit(row.unitOpen ? undefined : row.unit, choice) ?? (choice.seed ? 'tsp' : undefined);
    swapped.quantity = 0;
    swapped.unit = unit ?? 'tsp';
    if (unit) delete swapped.unitOpen;
    else swapped.unitOpen = true;
    if (!row.amountUnknown) swapped.amountOpen = true;
  }
  // Taught to the food only in its own unit, as on a row answered from a question (askedRow).
  return swapped.unitOpen || swapped.unit !== choice.unit ? swapped : { ...swapped, ...givenFields(choice) };
}

/**
 * Applies one tap to a question: a row (finished, or asking how much where the question stood), the
 * question as it was, or nothing (removed).
 */
export function answerQuestion(q: VoiceQuestion, a: VoiceAnswer): { done?: MealItem; next?: VoiceQuestion } {
  if (a.type === 'remove') return {};
  if (!q.pick?.choices.some((c) => c.foodId === a.choice.foodId)) return { next: q };
  // A kept amount was checked against the model's guess: 30 baby senbei are not 30 shoyu senbei.
  const kept = q.amountOpen || q.quantity === undefined || !q.unit ? null : validAmount(q.quantity, q.unit, a.choice);
  // A pack's food (a first allergen in a jar), whatever was said of it: the tap confirms the food,
  // and the row is the pack's, eaten, refused and removed with it.
  if (q.pack && !a.choice.scale) return { done: { ...packRow(q, a.choice, q.pick.choices, kept), partOf: q.pack } };
  // A new row: what was heard, else eaten, all of it.
  if (kept) return { done: toRow(a.choice, { ...q, acceptance: q.acceptance ?? 'all' }, kept.quantity, kept.unit) };
  if (a.choice.scale) return { done: lineRow(a.choice, q, a.choice.scale) };
  return { done: pickedRow(q, a.choice, q.pick.choices) };
}

/**
 * A pack's food picked: its amount as a note on the pack said it, checked; else not known, which a
 * number would only guess. Said so, and it blocks nothing; the parent who knows gives one on the row.
 */
function packRow(q: VoiceQuestion, choice: FoodChoice, choices: FoodChoice[], kept: ReturnType<typeof validAmount>): MealItem {
  const row = pickedRow(q, choice, choices);
  delete row.amountOpen;
  if (!kept) return { ...row, amountUnknown: true };
  const said: MealItem = { ...row, ...toRow(choice, { ...q, acceptance: row.acceptance }, kept.quantity, kept.unit) };
  delete said.unitOpen;
  return said;
}
