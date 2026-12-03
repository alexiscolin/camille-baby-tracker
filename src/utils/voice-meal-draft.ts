import { format } from 'date-fns';
import { slugify } from './slugify';
import { DEFAULT_SLOT_TIMES, MAX_FOOD_NAME_LENGTH } from '../types/food';
import type { FoodUnit, MealItem } from '../types/food';
import type {
  CatalogEntry, DraftContext, FoodChoice, VoiceDraft, VoiceHint, VoiceMealResponse,
  VoiceMealResponseItem, VoiceQuestion,
} from '../types/voice-meal';
import { MAX_ALTERNATIVES, shortLabels } from './voice-meal-response';
import { resolveSpokenDay } from './spoken-day';
import { isAmountUnit } from './voice-meal-questions';

/** Per-unit ceilings: above these the amount is a mis-heard number, not a real one. */
const MAX_QUANTITY: Record<FoodUnit, number> = { tsp: 30, g: 300, ml: 300, piece: 10 };
/**
 * Tiny pieces are eaten by the handful: up to 40 of a food whose piece weighs 3 g or less (the
 * 1.7 g baby senbei, the 2.1 g blueberry). Only a food with a known piece weight qualifies.
 */
const MAX_SMALL_PIECES = 40;
const SMALL_PIECE_GRAMS = 3;
const TIME_FORMAT = /^([01]\d|2[0-3]):[0-5]\d$/;

type Amount = { quantity: number; unit: FoodUnit };

function maxQuantity(unit: FoodUnit, food: CatalogEntry | undefined): number {
  const small = unit === 'piece' && food?.gramsPerPiece !== undefined && food.gramsPerPiece <= SMALL_PIECE_GRAMS;
  return small ? MAX_SMALL_PIECES : MAX_QUANTITY[unit];
}

/** The amount when it is usable, null when it must be asked. `food`: the catalog food it is for, if any. */
function validAmount(item: VoiceMealResponseItem, food: CatalogEntry | undefined): Amount | null {
  const { quantity, unit } = item;
  if (quantity === null || unit === null) return null;
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > maxQuantity(unit, food)) return null;
  return { quantity, unit };
}

const byUsageThenName = (a: CatalogEntry, b: CatalogEntry) =>
  b.usageCount - a.usageCount || a.name.localeCompare(b.name);

function toChoices(entries: CatalogEntry[]): FoodChoice[] {
  const labels = shortLabels(entries.map((e) => e.name));
  return entries.map((e, i) => ({ foodId: e.id, name: e.name, label: labels[i], ...(e.unit ? { unit: e.unit } : {}) }));
}

/**
 * The catalog entry for an id the model wrote: exact, else the one id that starts with it
 * (« soba » → soba-boiled, « egg-whole » → egg-whole-boiled). Several matches are not guessed.
 */
function resolveId(id: string, catalog: Map<string, CatalogEntry>): CatalogEntry | undefined {
  const exact = catalog.get(id);
  if (exact) return exact;
  const prefix = `${id}-`;
  let match: CatalogEntry | undefined;
  for (const [key, entry] of catalog) {
    if (!key.startsWith(prefix)) continue;
    if (match) return undefined;
    match = entry;
  }
  return match;
}

/**
 * Catalog entries named as alternatives, without the chosen one or repeats, then capped. Foods
 * already in the meal stay in: whether to ask is decided on everything the model hesitated between.
 * `unknown`: the model also named an id that matches nothing, so it hesitated all the same.
 */
function readAlternatives(item: VoiceMealResponseItem, catalog: Map<string, CatalogEntry>) {
  const known: CatalogEntry[] = [];
  let unknown = false;
  for (const id of item.alternatives) {
    if (id === item.foodId) continue;
    const entry = resolveId(id, catalog);
    if (!entry) {
      unknown = true;
      continue;
    }
    if (entry.id === item.foodId || known.includes(entry)) continue;
    known.push(entry);
    if (known.length === MAX_ALTERNATIVES) break;
  }
  return { known, unknown };
}

/** A French article said before a food: « du », « de la », « de l' », « des », « un », « une ». */
const LEADING_ARTICLE = /^(?:de l['’]\s*|(?:du|de la|des|une|un)\s+)/i;
/** Spaces, punctuation and symbols around the words: quotes, a final full stop. */
const SURROUNDING_PUNCTUATION = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu;

/**
 * Words reduced for a name comparison: lower case, no accents, single spaces, no article.
 * Exported for the test that pins which generic words are seed food names.
 */
export function comparable(words: string): string {
  return words
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(SURROUNDING_PUNCTUATION, '')
    .replace(LEADING_ARTICLE, '');
}

const comparableNames = (food: CatalogEntry) =>
  [food.name, food.nameJa].filter((name): name is string => name !== undefined).map(comparable);

/** Fewest characters the words heard need to look up other foods by name: « ail » is in "quail egg". */
const MIN_SIBLING_WORDS = 4;
/** Words that name more foods than one question shows (« tofu », « rice ») are too generic to offer any. */
const MAX_SIBLING_MATCHES = MAX_ALTERNATIVES + 1;

/**
 * The catalog foods offered with the ones the model named: the other foods whose name or Japanese
 * name holds the words heard (« senbei » → the baby senbei and the shoyu one), most used first, up
 * to the alternatives cap. Only ever added to a question asked anyway.
 */
function withSiblings(heard: string, named: CatalogEntry[], alternatives: CatalogEntry[], catalog: Map<string, CatalogEntry>) {
  const said = comparable(heard);
  if ([...said].length < MIN_SIBLING_WORDS) return alternatives;
  const matches = [...catalog.values()].filter((food) => comparableNames(food).some((name) => name.includes(said)));
  if (matches.length > MAX_SIBLING_MATCHES) return alternatives;
  const siblings = matches.filter((food) => !named.includes(food) && !alternatives.includes(food)).sort(byUsageThenName);
  return [...alternatives, ...siblings].slice(0, MAX_ALTERNATIVES);
}

/**
 * The words said are exactly the chosen food's name or Japanese name (« silken tofu ») and no
 * alternative's name contains them: no variant to ask. Words inside a more specific variant's
 * name (« もやし » in 大豆もやし) are generic, so the model's hesitation is still asked.
 * Only for a food the family already uses (« du raisin » is French for grapes, and the English
 * name of dried raisins), and only for words found in the transcript: `heard` is the model's
 * own writing, and a rewritten one must not override the alternatives it listed.
 */
function namesOnlyChosen(heard: string, transcript: string, chosen: CatalogEntry, alternatives: CatalogEntry[]): boolean {
  if (chosen.usageCount === 0) return false;
  const said = comparable(heard);
  if (said === '' || !comparable(transcript).includes(said) || !comparableNames(chosen).includes(said)) return false;
  return !alternatives.some((alternative) => comparableNames(alternative).some((name) => name.includes(said)));
}

/**
 * Ambiguity worth a question: an allergen on either side, a never-used food, or a more-used
 * alternative. An allergen food is also asked when the model named an alternative the catalog does
 * not have: its hesitation must not vanish with the unknown id.
 */
function needsVariantQuestion(chosen: CatalogEntry, alternatives: CatalogEntry[], unknownAlternative: boolean): boolean {
  if (unknownAlternative && chosen.allergens.length > 0) return true;
  if (alternatives.length === 0) return false;
  return chosen.allergens.length > 0
    || chosen.usageCount === 0
    || alternatives.some((a) => a.allergens.length > 0)
    || alternatives.some((a) => a.usageCount > chosen.usageCount);
}

/** The new food as the answer to a food the catalog does not have. */
const addLabel = (name: string) => `Add “${name}”`;
/** The new food as a way out of the catalog food the model chose: it must not read as a yes. */
const escapeLabel = (name: string) => `Something else: add “${name}”`;

/**
 * The catalog foods offered, then the catalog food the new name would collide with, else a button
 * that names the food it creates (« Add “Crepe” »), so a name the model wrote is seen before the
 * tap. The new food is named from newFoodName, else the words heard without their article
 * (« de la dinde » → « dinde »), and created on Save.
 */
function withNewFood(
  item: VoiceMealResponseItem, entries: CatalogEntry[], catalog: Map<string, CatalogEntry>, label: (name: string) => string,
): FoodChoice[] {
  const name = (item.newFoodName?.trim() || item.heard.trim().replace(LEADING_ARTICLE, ''))
    .slice(0, MAX_FOOD_NAME_LENGTH).trim();
  const sameId = name ? slugify(name) : '';
  const existing = catalog.get(sameId);
  const choices = toChoices(existing && !entries.includes(existing) ? [...entries, existing] : entries);
  if (name && !existing) choices.push({ isNew: true, foodId: sameId, name, label: label(name) });
  return choices;
}

/**
 * Question fields shared by every kind: what was heard, what is still open, what was understood.
 * `food`: the settled food, whose natural unit an open amount is asked in unless one was said.
 */
function baseQuestion(item: VoiceMealResponseItem, amount: Amount | null, food?: CatalogEntry): VoiceQuestion {
  const question: VoiceQuestion = { id: crypto.randomUUID(), heard: item.heard, amountOpen: amount === null };
  if (amount) {
    question.quantity = amount.quantity;
    question.unit = amount.unit;
  } else if (item.quantity !== null && item.unit !== null && isAmountUnit(item.unit)) {
    // Only the number was off (« 400 ml »): the amount is asked in the unit said.
    question.unit = item.unit;
  } else if (food?.unit) {
    question.unit = food.unit;
  }
  if (item.acceptance) question.acceptance = item.acceptance;
  return question;
}

/**
 * What one item becomes. `settles` is the food it puts in the meal for sure: a ready row or an
 * amount-only question. A food question settles nothing, not even the model's guess: no answer
 * is pre-selected.
 */
type Settled =
  | { kind: 'row'; settles: string; row: MealItem }
  | { kind: 'question'; settles: string | null; question: VoiceQuestion };

function settleItem(item: VoiceMealResponseItem, transcript: string, catalog: Map<string, CatalogEntry>): Settled {
  const chosen = item.foodId === null ? undefined : catalog.get(item.foodId);
  // A shortened id (« soba ») is offered as the one catalog food it starts, never chosen for the parent.
  const named = item.foodId === null ? undefined : resolveId(item.foodId, catalog);
  const amount = validAmount(item, named);
  const { known: alternatives, unknown } = readAlternatives(item, catalog);
  if (!chosen) {
    const question = baseQuestion(item, amount);
    const offered = withSiblings(item.heard, named ? [named] : [], alternatives.filter((a) => a !== named), catalog);
    const entries = named ? [named, ...offered] : offered;
    question.pick = { kind: 'unknown', choices: withNewFood(item, entries, catalog, addLabel) };
    return { kind: 'question', settles: null, question };
  }
  // This family's first time with an allergen food: a wrong row there records a false first
  // exposure, so it is always confirmed, with a way out if the words meant another food.
  const firstIntroduction = chosen.allergens.length > 0 && chosen.usageCount === 0;
  // Only an exact name that no alternative shares skips the question: « tofu » is still asked.
  if (firstIntroduction
    || (!namesOnlyChosen(item.heard, transcript, chosen, alternatives) && needsVariantQuestion(chosen, alternatives, unknown))) {
    const question = baseQuestion(item, amount);
    const entries = [chosen, ...withSiblings(item.heard, [chosen], alternatives, catalog)].sort(byUsageThenName);
    const choices = firstIntroduction ? withNewFood(item, entries, catalog, escapeLabel) : toChoices(entries);
    question.pick = { kind: 'variant', choices };
    return { kind: 'question', settles: null, question };
  }
  if (!amount) {
    const question = baseQuestion(item, null, chosen);
    question.food = toChoices([chosen])[0];
    return { kind: 'question', settles: chosen.id, question };
  }
  const row: MealItem = { foodId: chosen.id, name: chosen.name, ...amount };
  if (item.acceptance) row.acceptance = item.acceptance;
  return { kind: 'row', settles: chosen.id, row };
}

/**
 * A food question offers only foods not yet settled anywhere in the meal, including by an item
 * said later. One choice left is still asked (plus Remove); none left means the food is already
 * there: null. A variant question is about catalog foods: an « Add » left alone does not keep it.
 */
function withoutSettled(question: VoiceQuestion, settled: Set<string>): VoiceQuestion | null {
  if (!question.pick || question.pick.choices.length === 0) return question;
  const choices = question.pick.choices.filter((c) => !settled.has(c.foodId));
  const asked = question.pick.kind === 'variant' ? choices.filter((c) => !c.isNew) : choices;
  if (asked.length === 0) return null;
  return { ...question, pick: { ...question.pick, choices } };
}

/** Already in the meal: a row or amount question for a settled food, or a food question with no choice left. */
function isDuplicate(result: Settled, settled: Set<string>): boolean {
  if (result.settles !== null) return settled.has(result.settles);
  return result.kind === 'question' && withoutSettled(result.question, settled) === null;
}

/**
 * Rows and questions in response order, with duplicates skipped and overflow dropped. A duplicate
 * never holds a slot: a food question left with no choice by a later food gives its slot back.
 */
function buildItems(res: VoiceMealResponse, ctx: DraftContext, hints: Set<VoiceHint>) {
  const catalog = new Map(ctx.catalog.map((e) => [e.id, e]));
  const settled = new Set(ctx.existingFoodIds);
  const ready: MealItem[] = [];
  let asked: VoiceQuestion[] = [];
  for (const item of res.items) {
    // Decided first: a food question whose guess is already in the meal still offers the other variants.
    const result = settleItem(item, res.transcript, catalog);
    if (isDuplicate(result, settled)) {
      hints.add('duplicate');
      continue;
    }
    if (ready.length + asked.length >= ctx.capacity) {
      hints.add('overflow');
      continue;
    }
    if (result.kind === 'row') ready.push(result.row);
    else asked.push(result.question);
    if (result.settles !== null) settled.add(result.settles);
    // A food said explicitly, even later, leaves the choices of every question asked so far.
    const open = asked.map((question) => withoutSettled(question, settled)).filter((q) => q !== null);
    if (open.length < asked.length) hints.add('duplicate');
    asked = open;
  }
  return { ready, questions: asked };
}

/**
 * A said time wins; malformed or later than now on today, it is rejected with a hint and the
 * form keeps its time. Not said: the slot's default, dropped silently when still ahead today.
 */
function pickTime(res: VoiceMealResponse, day: string, now: Date, hints: Set<VoiceHint>): string | undefined {
  const isToday = day === format(now, 'yyyy-MM-dd');
  const tooLate = (time: string) => isToday && time > format(now, 'HH:mm');
  if (res.time !== null) {
    if (TIME_FORMAT.test(res.time) && !tooLate(res.time)) return res.time;
    hints.add('time-rejected');
    return undefined;
  }
  if (res.mealSlot === null) return undefined;
  const fallback = DEFAULT_SLOT_TIMES[res.mealSlot];
  return tooLate(fallback) ? undefined : fallback;
}

/**
 * Day, slot and time to apply; only meaningful in add and copy mode. A relative day (« hier »,
 * « mercredi ») counts from when it was said, not from the answer, which may come after midnight.
 */
function buildWhen(res: VoiceMealResponse, ctx: DraftContext, hints: Set<VoiceHint>) {
  const when: Pick<VoiceDraft, 'day' | 'mealSlot' | 'time'> = {};
  if (res.mealSlot !== null) when.mealSlot = res.mealSlot;
  const spoken = resolveSpokenDay(res, ctx.saidAt);
  if (spoken === 'unclear') {
    hints.add('day-unclear');
    return when;
  }
  const day = spoken ?? ctx.formDay;
  const timeHints = new Set<VoiceHint>();
  const time = pickTime(res, day, ctx.now, timeHints);
  if (day !== ctx.formDay) {
    // With no time applied the form keeps its own: moved to today, the meal must not land after now.
    const resultingTime = time ?? ctx.formTime;
    if (day === format(ctx.now, 'yyyy-MM-dd') && resultingTime > format(ctx.now, 'HH:mm')) {
      hints.add('day-unclear');
      return when;
    }
    when.day = day;
    hints.add('day-changed');
  }
  timeHints.forEach((hint) => hints.add(hint));
  if (time !== undefined) when.time = time;
  return when;
}

/**
 * Turns the validated model answer into what goes straight into the meal form (rows)
 * and what must be asked first (questions). A food is never guessed silently.
 */
export function toVoiceDraft(res: VoiceMealResponse, ctx: DraftContext): VoiceDraft {
  const hints = new Set<VoiceHint>();
  const { ready, questions } = buildItems(res, ctx, hints);
  const nothingToFill = ready.length === 0 && questions.length === 0;
  // Nothing to fill: the form stays as it is, day, slot and time included.
  const when = ctx.allowSlotTime && !nothingToFill ? buildWhen(res, ctx, hints) : {};
  if (res.mentionsReaction) hints.add('reaction');
  if (res.multipleMeals) hints.add('multiple-meals');
  if (nothingToFill && !hints.has('duplicate') && !hints.has('overflow')) hints.add('empty');
  return { transcript: res.transcript, ready, questions, ...when, hints: [...hints] };
}
