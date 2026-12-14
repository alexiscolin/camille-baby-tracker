import { format } from 'date-fns';
import { slugify, stableHash } from './slugify';
import { nameKey } from './custom-food';
import { DEFAULT_SLOT_TIMES, MAX_FOOD_NAME_LENGTH } from '../types/food';
import type { MealItem, ProductLabel, WordsSource } from '../types/food';
import type {
  CatalogEntry, DraftContext, FoodChoice, VoiceDraft, VoiceHint, VoiceMealResponse,
  VoiceMealResponseItem, VoiceQuestion,
} from '../types/voice-meal';
import { MAX_ALTERNATIVES, shortLabels } from './voice-meal-response';
import { resolveSpokenDay } from './spoken-day';
import { askedUnit, givenFields } from './voice-meal-questions';
import { validAmount, type Amount, type AmountFood } from './voice-meal-amount';
import { unitFields } from './natural-unit';
import { pieceNameFrom } from './piece-name';
import type { Allergen } from './allergens';
import { sizePhotoItems } from './photo-draft';
import { foodIdOf, lineKey } from './photo-lines';

const TIME_FORMAT = /^([01]\d|2[0-3]):[0-5]\d$/;

const byUsageThenName = (a: CatalogEntry, b: CatalogEntry) =>
  b.usageCount - a.usageCount || a.name.localeCompare(b.name);

type ToldFields = Pick<FoodChoice, 'unit' | 'pieceName' | 'unitFromModel'>;

/** How the model says the food is given (`foodUnit`), as choice fields: its noun only when counted. */
function toldUnit(item: VoiceMealResponseItem): ToldFields {
  if (!item.foodUnit) return {};
  const pieceName = item.foodUnit === 'piece' && item.pieceName !== null ? pieceNameFrom(item.pieceName) : null;
  return { unit: item.foodUnit, unitFromModel: true, ...(pieceName ? { pieceName } : {}) };
}

/** The model's unit for the catalog food it named (`food`), only for that food. */
interface Told { food: CatalogEntry; fields: ToldFields }

/**
 * The model's unit applies to the food it named only when that food is the family's own with no
 * unit yet (« unit: unknown » in its line). Never to a seed food: the seed is the single source of
 * its unit and noun. Never over a unit the family already gave.
 */
function toldFor(food: CatalogEntry | undefined, item: VoiceMealResponseItem): Told | undefined {
  const fields = toldUnit(item);
  return food && !food.seed && !food.unit && fields.unit ? { food, fields } : undefined;
}

/**
 * `siblings`: the entries offered only because their name holds the words heard. `told`: the
 * model's unit for the one food it named, never for the others offered with it.
 */
function toChoices(entries: CatalogEntry[], siblings: readonly CatalogEntry[] = [], told?: Told): FoodChoice[] {
  const labels = shortLabels(entries.map((e) => e.name));
  return entries.map((e, i) => ({
    foodId: e.id, name: e.name, label: labels[i],
    ...unitFields(e),
    ...(e === told?.food ? told.fields : {}),
    ...(e.seed ? { seed: e.seed } : {}),
    ...(e.fromLabel ? { fromLabel: e.fromLabel } : {}),
    ...(siblings.includes(e) ? { sibling: true } : {}),
  }));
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
const MIN_SIBLING_CHARS = 4;
/** Two kana or kanji already name a food (豆腐, パン). */
const MIN_SIBLING_CHARS_CJK = 2;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
/** Two hiragana and nothing else: short enough to hide inside unrelated Japanese names. */
const TWO_HIRAGANA = /^\p{Script=Hiragana}{2}$/u;
/** A count said before the food: « deux senbei », « 3 fraises », up to the handfuls of « quarante senbei ». */
const LEADING_COUNT =
  /^(?:\d+(?:[.,]\d+)?|une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix-sept|dix-huit|dix-neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingt|trente|quarante)\s+/;
/** Words that name more foods than one question shows (« tofu », « rice ») are too generic to offer any. */
const MAX_SIBLING_MATCHES = MAX_ALTERNATIVES + 1;

/** Most used first; a tie keeps the order given (Array.prototype.sort is stable). */
const byUsage = (a: CatalogEntry, b: CatalogEntry) => b.usageCount - a.usageCount;

/** Counted once composed: パ is two code points once decomposed for the comparison. */
const longEnough = (words: string) =>
  [...words.normalize('NFC')].length >= (CJK.test(words) ? MIN_SIBLING_CHARS_CJK : MIN_SIBLING_CHARS);

/** The words heard as they are looked up: without a count, and also without a final s or x (« des senbeis »). */
function siblingWords(heard: string): string[] {
  const said = comparable(heard).replace(LEADING_COUNT, '');
  return [...new Set([said, said.replace(/[sx]$/, '')])].filter(longEnough);
}

/**
 * Whether the food is named by the words. Two hiragana are matched only at the start of the
 * Japanese name: they hide inside unrelated names (« なし » in 鶏むね肉（皮なし）, « いか » in すいか,
 * « ごま » in えごま油). Longer hiragana words (« うどん » in ゆでうどん), kanji, katakana and Latin
 * words are matched anywhere in either name.
 */
function names(food: CatalogEntry, said: string): boolean {
  if (TWO_HIRAGANA.test(said.normalize('NFC'))) {
    return food.nameJa !== undefined && comparable(food.nameJa).startsWith(said);
  }
  return comparableNames(food).some((name) => name.includes(said));
}

/** The other catalog foods whose name or Japanese name holds the words heard, most used first. */
function siblingsOf(heard: string, catalog: Map<string, CatalogEntry>): CatalogEntry[] {
  const words = siblingWords(heard);
  if (words.length === 0) return [];
  const matches = [...catalog.values()].filter((food) => words.some((said) => names(food, said)));
  return matches.length > MAX_SIBLING_MATCHES ? [] : matches.sort(byUsageThenName);
}

/**
 * The catalog foods offered besides `named`, the model's own: its alternatives and the siblings
 * (« senbei » → the baby senbei and the shoyu one), most used first so the food this family uses
 * is never cut for one it never logged, then capped. On a tie the alternatives come first.
 * Siblings are only ever added to a question asked anyway.
 */
function offeredWith(
  heard: string, named: CatalogEntry | undefined, alternatives: CatalogEntry[], catalog: Map<string, CatalogEntry>,
): CatalogEntry[] {
  const fromModel = alternatives.filter((food) => food !== named);
  const siblings = siblingsOf(heard, catalog).filter((food) => food !== named && !fromModel.includes(food));
  return [...fromModel, ...siblings].sort(byUsage).slice(0, MAX_ALTERNATIVES);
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
  item: VoiceMealResponseItem, entries: CatalogEntry[], siblings: CatalogEntry[], catalog: Map<string, CatalogEntry>,
  label: (name: string) => string, claimed: Map<string, string | undefined>, told?: Told,
): FoodChoice[] {
  const name = (item.newFoodName?.trim() || item.heard.trim().replace(LEADING_ARTICLE, ''))
    .slice(0, MAX_FOOD_NAME_LENGTH).trim();
  const printed = item.product?.nameJa ? nameKey(item.product.nameJa) : undefined;
  const sameId = name ? newFoodId(slugify(name), printed, catalog, claimed) : '';
  // A product already saved is found by its printed name, whatever English name it was given.
  const existing = (printed ? byPrintedName(printed, catalog) : undefined) ?? catalog.get(sameId);
  // The food the new name would collide with stands for the new food, never for a sibling: it is
  // given as the model says the new food is, when the family has not said yet.
  const choices = toChoices(
    existing && !entries.includes(existing) ? [...entries, existing] : entries,
    siblings.filter((food) => food !== existing),
    told ?? toldFor(existing, item),
  );
  // A way out named as a food already offered (« Chicken mince » beside « Chicken mince ») reads as that
  // food twice. An unknown food keeps its Add beside a short label (« Soba » and « Add “soba” »).
  const offeredAlready = label === escapeLabel
    && choices.some((c) => nameKey(c.label) === nameKey(name) || nameKey(c.name) === nameKey(name));
  if (name && !existing && !offeredAlready) {
    claimed.set(sameId, printed);
    choices.push({ isNew: true, foodId: sameId, name, label: label(name), ...newFoodFields(item) });
  }
  return choices;
}

/**
 * A new food is given in its label's own unit when the label gives one (productFields), else in
 * the one the model judged; it is named by the model's noun only when it ends up counted.
 */
function newFoodFields(item: VoiceMealResponseItem): Partial<FoodChoice> {
  const fromLabel = productFields(item.product);
  const told = toldUnit(item);
  const unit = fromLabel.unit ?? told.unit;
  return {
    ...fromLabel,
    ...(unit ? { unit } : {}),
    ...(!fromLabel.unit && told.unitFromModel ? { unitFromModel: true } : {}),
    ...(unit === 'piece' && told.pieceName ? { pieceName: told.pieceName } : {}),
  };
}

/** The catalog food whose printed name is this one (`printed`: its nameKey). */
function byPrintedName(printed: string, catalog: Map<string, CatalogEntry>): CatalogEntry | undefined {
  for (const entry of catalog.values()) if (entry.nameJa && nameKey(entry.nameJa) === printed) return entry;
  return undefined;
}

/**
 * A new food's id: its name's slug. A product is identified by its printed name (`printed`, its
 * nameKey), so when another food (of the catalog, or added by an earlier question) has that slug
 * under another printed name (two brands of « Rice cracker »), its id gets a hash of its own: the
 * same product always gets the same one.
 */
function newFoodId(
  slug: string, printed: string | undefined, catalog: Map<string, CatalogEntry>, claimed: Map<string, string | undefined>,
): string {
  if (!printed) return slug;
  const holder = catalog.get(slug);
  const taken = holder
    ? !holder.nameJa || nameKey(holder.nameJa) !== printed
    : claimed.has(slug) && claimed.get(slug) !== printed;
  return taken ? `${slug}-${stableHash(printed)}` : slug;
}

/**
 * A product read from its pack is counted in pieces of its label's weight, or in millilitres for a
 * drink. Otherwise its label gives it no unit: it takes the one the model judged, else the parent
 * is asked; counted in pieces without a weight, its piece weight is then asked on its row.
 */
function productFields(product: ProductLabel | undefined): Pick<FoodChoice, 'unit' | 'gramsPerPiece' | 'fromLabel' | 'product'> {
  if (!product) return {};
  const counted = product.nutrients ? { fromLabel: true as const } : {};
  if (product.unit === 'piece' && product.gramsPerPiece !== null) {
    return { unit: 'piece', gramsPerPiece: product.gramsPerPiece, ...counted, product };
  }
  return { ...(product.unit === 'ml' ? { unit: 'ml' as const } : {}), ...counted, product };
}

/**
 * Question fields shared by every kind: what was heard, what is still open, what was understood.
 * `food`: the settled food. An open amount is asked in the unit said with its number when it fits
 * that food (only the number was off: « 400 ml »), else in the food's natural unit.
 */
function baseQuestion(item: VoiceMealResponseItem, amount: Amount | null, food?: AmountFood): VoiceQuestion {
  const question: VoiceQuestion = { id: crypto.randomUUID(), heard: item.heard, amountOpen: amount === null };
  if (amount) {
    question.quantity = amount.quantity;
    question.unit = amount.unit;
  } else {
    const unit = askedUnit(item.quantity === null ? undefined : item.unit ?? undefined, food);
    if (unit) question.unit = unit;
  }
  if (item.acceptance) question.acceptance = item.acceptance;
  return question;
}

/**
 * What one item becomes. `settles` is the food it puts in the meal for sure: a ready row or an
 * amount-only question. A food question settles nothing, not even the model's guess: no answer
 * is pre-selected.
 */
export type Settled =
  | { kind: 'row'; settles: string; row: MealItem }
  | { kind: 'question'; settles: string | null; question: VoiceQuestion };

/**
 * `eaten`: every allergen of a food the family has eaten, which a first introduction of another
 * food carrying it is not the first of.
 */
function settleItem(
  item: VoiceMealResponseItem, transcript: string, catalog: Map<string, CatalogEntry>,
  claimed: Map<string, string | undefined>, eaten: ReadonlySet<Allergen>,
): Settled {
  const chosen = item.foodId === null ? undefined : catalog.get(item.foodId);
  // A shortened id (« soba ») is offered as the one catalog food it starts, never chosen for the parent.
  const named = item.foodId === null ? undefined : resolveId(item.foodId, catalog);
  // A family food of unknown unit is given as the model says: its amount is checked and asked in that unit.
  const told = toldFor(named, item);
  const amount = validAmount(item.quantity, item.unit, told ? { ...told.food, ...told.fields } : named);
  const { known: alternatives, unknown } = readAlternatives(item, catalog);
  if (!chosen) {
    const question = baseQuestion(item, amount);
    const offered = offeredWith(item.heard, named, alternatives, catalog);
    const siblings = offered.filter((food) => !alternatives.includes(food));
    const entries = (named ? [named, ...offered] : offered).sort(byUsage);
    question.pick = { kind: 'unknown', choices: withNewFood(item, entries, siblings, catalog, addLabel, claimed, told) };
    return { kind: 'question', settles: null, question };
  }
  // This family's first time eating an allergen food (a refused one was served, not eaten): a wrong row there records a false first
  // exposure, so it is always confirmed, with a way out if the words meant another food.
  const firstIntroduction = chosen.allergens.length > 0 && !chosen.introduced;
  // Only an exact name that no alternative shares skips the question: « tofu » is still asked.
  if (firstIntroduction
    || (!namesOnlyChosen(item.heard, transcript, chosen, alternatives) && needsVariantQuestion(chosen, alternatives, unknown))) {
    const question = baseQuestion(item, amount);
    const offered = offeredWith(item.heard, chosen, alternatives, catalog);
    const siblings = offered.filter((food) => !alternatives.includes(food));
    const entries = [chosen, ...offered].sort(byUsageThenName);
    const choices = firstIntroduction
      ? withNewFood(item, entries, siblings, catalog, escapeLabel, claimed, told) : toChoices(entries, siblings, told);
    question.pick = { kind: 'variant', choices };
    // Said on the question, so it reads as the reason it asks, not as the app failing to choose.
    const first = firstIntroduction ? chosen.allergens.filter((a) => !eaten.has(a)) : [];
    if (first.length > 0) question.firstAllergens = first;
    return { kind: 'question', settles: null, question };
  }
  if (!amount) {
    const food = toChoices([chosen], [], told)[0];
    const question = baseQuestion(item, null, food);
    question.food = food;
    return { kind: 'question', settles: chosen.id, question };
  }
  // In memory, for Save to teach the family food the unit and noun the model gave it. What she ate:
  // what was heard, else all of it, as every new row starts.
  const row: MealItem = {
    foodId: chosen.id, name: chosen.name, ...amount, acceptance: item.acceptance ?? 'all', ...(told ? givenFields(told.fields) : {}),
  };
  return { kind: 'row', settles: chosen.id, row };
}

/**
 * A question says where its words came from: a pack's food or a product, read on its label; any
 * other food of a photo, seen in it (an egg on a plate); a description typed with « Type instead »,
 * typed; else said.
 */
function withSource(result: Settled, item: VoiceMealResponseItem, ctx: DraftContext): Settled {
  if (result.kind !== 'question') return result;
  const heardIn: WordsSource = ctx.fromPhotos ? (item.pack || item.product ? 'label' : 'photo') : ctx.fromText ? 'typed' : 'voice';
  return { ...result, question: { ...result.question, heardIn } };
}

/**
 * A food question offers only foods not yet settled anywhere in the meal, including by an item
 * said later. One choice left is still asked (plus Remove); none left means the food is already
 * there: null. A variant question is about catalog foods: an « Add » left alone does not keep it.
 * A sibling left alone does not keep any question: it was only added to one asked anyway.
 * A choice that joins a pack's line, or is asked apart from a pack, is that food within that pack:
 * the same food eaten on its own, or in another pack, is another row.
 */
function withoutSettled(question: VoiceQuestion, settled: Set<string>): VoiceQuestion | null {
  if (!question.pick || question.pick.choices.length === 0) return question;
  const { kind } = question.pick;
  const choices = question.pick.choices.filter((c) => !settled.has(lineKey(c.foodId, c.scale, question.pack)));
  const asked = choices.filter((c) => !c.sibling && !(kind === 'variant' && c.isNew));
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
 * With her stage (photos), amounts printed nowhere are estimated, and a pack is admitted as far as
 * it fits: its first foods, each still sized from the whole pack. Dropping it whole once added
 * nothing at all from a photo whose one pack outgrew the meal.
 */
function buildItems(res: VoiceMealResponse, ctx: DraftContext, hints: Set<VoiceHint>) {
  const catalog = new Map(ctx.catalog.map((e) => [e.id, e]));
  const settled = new Set(ctx.existingFoodIds);
  // New foods' ids, with the printed name each stands for: two products never share one.
  const claimed = new Map<string, string | undefined>();
  const eaten = new Set([...catalog.values()].filter((e) => e.introduced).flatMap((e) => e.allergens));
  // Decided first: a food question whose guess is already in the meal still offers the other variants.
  const reads = res.items.map((item) => ({ item, result: withSource(settleItem(item, res.transcript, catalog, claimed, eaten), item, ctx) }));
  const { units, repeated } = ctx.stage
    ? sizePhotoItems(reads, catalog, ctx.stage)
    : { units: reads.map((r) => [r.result]), repeated: false };
  if (repeated) hints.add('duplicate');
  const ready: MealItem[] = [];
  let asked: VoiceQuestion[] = [];
  for (const unit of units) {
    const fresh = unit.filter((result) => !isDuplicate(result, settled));
    if (fresh.length < unit.length) hints.add('duplicate');
    if (fresh.length === 0) continue;
    const room = Math.max(ctx.capacity - ready.length - asked.length, 0);
    if (fresh.length > room) hints.add('overflow');
    const admitted = fresh.slice(0, room);
    if (admitted.length === 0) continue;
    // A pack's rows first, then what it still asks: drawn after them, a food asked apart from its
    // pack stays under the pack's line, wherever the label printed it. A lone item is alone.
    for (const result of admitted) {
      if (result.kind === 'row') ready.push(result.row);
      if (result.settles !== null) settled.add(result.settles);
    }
    for (const result of admitted) {
      if (result.kind === 'question') asked.push({ ...result.question, afterRows: ready.length });
    }
    // A food said explicitly, even later, leaves the choices of every question asked so far.
    const open = asked.map((question) => withoutSettled(question, settled)).filter((q) => q !== null);
    if (open.length < asked.length) hints.add('duplicate');
    asked = open;
  }
  return { ready, questions: asked };
}

/**
 * The label's allergens that no food of the meal carries: one in the form already, a ready row,
 * the food an amount question settled, or any food a question still offers (whichever is picked, the parent sees it there). A new
 * product's own label allergens count only when it is its question's one choice: another food
 * picked instead would carry none of them. In the label's order.
 */
function labelAllergensLeft(
  res: VoiceMealResponse, ctx: DraftContext, ready: MealItem[], questions: VoiceQuestion[],
): Allergen[] {
  if (!res.labelAllergens?.length) return [];
  const catalog = new Map(ctx.catalog.map((e) => [e.id, e]));
  const foodIds = [
    ...ctx.existingFoodIds,
    ...ready.map((r) => r.foodId),
    ...questions.flatMap((q) => [...(q.food ? [q.food.foodId] : []), ...(q.pick?.choices.map((c) => c.foodId) ?? [])]),
  ];
  const products = questions.flatMap((q) => (q.pick?.choices.length === 1 ? q.pick.choices[0].product?.allergens ?? [] : []));
  // An id already in the form may be a pack's row, keyed within its pack.
  const carried = new Set([...foodIds.flatMap((id) => catalog.get(foodIdOf(id))?.allergens ?? []), ...products]);
  return res.labelAllergens.filter((a) => !carried.has(a));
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
  // Nothing fit at all: « the rest was skipped » would read as if some were kept.
  if (nothingToFill && hints.delete('overflow')) hints.add('full');
  if (nothingToFill && !hints.has('duplicate') && !hints.has('full')) hints.add('empty');
  const labelAllergens = labelAllergensLeft(res, ctx, ready, questions);
  if (labelAllergens.length > 0) hints.add('label-allergens');
  return {
    transcript: res.transcript, ready, questions, ...when, hints: [...hints],
    ...(labelAllergens.length > 0 ? { labelAllergens } : {}),
  };
}
