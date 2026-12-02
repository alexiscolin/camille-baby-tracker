import { format } from 'date-fns';
import { slugify } from '../services/food-catalog';
import { DEFAULT_SLOT_TIMES, MAX_FOOD_NAME_LENGTH } from '../types/food';
import type { FoodUnit, MealItem } from '../types/food';
import type {
  CatalogEntry, DraftContext, FoodChoice, VoiceDraft, VoiceHint, VoiceMealResponse,
  VoiceMealResponseItem, VoiceQuestion,
} from '../types/voice-meal';
import { shortLabels } from './voice-meal-response';
import { resolveSpokenDay } from './spoken-day';

/** Per-unit ceilings: above these the amount is a mis-heard number, not a real one. */
const MAX_QUANTITY: Record<FoodUnit, number> = { tsp: 30, g: 300, ml: 300, piece: 10 };
const TIME_FORMAT = /^([01]\d|2[0-3]):[0-5]\d$/;

type Amount = { quantity: number; unit: FoodUnit };

/** The amount when it is usable, null when it must be asked. */
function validAmount(item: VoiceMealResponseItem): Amount | null {
  const { quantity, unit } = item;
  if (quantity === null || unit === null) return null;
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_QUANTITY[unit]) return null;
  return { quantity, unit };
}

const byUsageThenName = (a: CatalogEntry, b: CatalogEntry) =>
  b.usageCount - a.usageCount || a.name.localeCompare(b.name);

function toChoices(entries: CatalogEntry[]): FoodChoice[] {
  const labels = shortLabels(entries.map((e) => e.name));
  return entries.map((e, i) => ({ foodId: e.id, name: e.name, label: labels[i] }));
}

/** Known catalog entries named as alternatives, without the chosen one or repeats. */
function knownAlternatives(item: VoiceMealResponseItem, catalog: Map<string, CatalogEntry>): CatalogEntry[] {
  const seen = new Set<string | null>([item.foodId]);
  const entries: CatalogEntry[] = [];
  for (const id of item.alternatives) {
    const entry = catalog.get(id);
    if (!entry || seen.has(id)) continue;
    seen.add(id);
    entries.push(entry);
  }
  return entries;
}

/** Ambiguity worth a question: allergen food, never-used food, or a more-used alternative. */
function needsVariantQuestion(chosen: CatalogEntry, alternatives: CatalogEntry[]): boolean {
  if (alternatives.length === 0) return false;
  return chosen.allergens.length > 0
    || chosen.usageCount === 0
    || alternatives.some((a) => a.usageCount > chosen.usageCount);
}

function unknownFoodChoices(item: VoiceMealResponseItem, catalog: Map<string, CatalogEntry>): FoodChoice[] {
  const choices = toChoices(knownAlternatives(item, catalog));
  const name = (item.newFoodName ?? item.heard).trim().slice(0, MAX_FOOD_NAME_LENGTH).trim();
  if (name) choices.push({ isNew: true, foodId: slugify(name), name, label: 'Add as new' });
  return choices;
}

/** Question fields shared by every kind: what was heard, what is still open, what was understood. */
function baseQuestion(item: VoiceMealResponseItem, amount: Amount | null): VoiceQuestion {
  const question: VoiceQuestion = { id: crypto.randomUUID(), heard: item.heard, amountOpen: amount === null };
  if (amount) {
    question.quantity = amount.quantity;
    question.unit = amount.unit;
  }
  if (item.acceptance) question.acceptance = item.acceptance;
  return question;
}

type Settled =
  | { kind: 'row'; foodId: string; row: MealItem }
  | { kind: 'question'; foodId: string | null; question: VoiceQuestion };

function settleItem(item: VoiceMealResponseItem, catalog: Map<string, CatalogEntry>): Settled {
  const chosen = item.foodId === null ? undefined : catalog.get(item.foodId);
  const amount = validAmount(item);
  if (!chosen) {
    const question = baseQuestion(item, amount);
    question.pick = { kind: 'unknown', choices: unknownFoodChoices(item, catalog) };
    return { kind: 'question', foodId: null, question };
  }
  const alternatives = knownAlternatives(item, catalog);
  if (needsVariantQuestion(chosen, alternatives)) {
    const question = baseQuestion(item, amount);
    question.pick = { kind: 'variant', choices: toChoices([chosen, ...alternatives].sort(byUsageThenName)) };
    return { kind: 'question', foodId: chosen.id, question };
  }
  if (!amount) {
    const question = baseQuestion(item, null);
    question.food = toChoices([chosen])[0];
    return { kind: 'question', foodId: chosen.id, question };
  }
  const row: MealItem = { foodId: chosen.id, name: chosen.name, ...amount };
  if (item.acceptance) row.acceptance = item.acceptance;
  return { kind: 'row', foodId: chosen.id, row };
}

/** Rows and questions in response order, with duplicates skipped and overflow dropped. */
function buildItems(res: VoiceMealResponse, ctx: DraftContext, hints: Set<VoiceHint>) {
  const catalog = new Map(ctx.catalog.map((e) => [e.id, e]));
  const taken = new Set(ctx.existingFoodIds);
  const ready: MealItem[] = [];
  const questions: VoiceQuestion[] = [];
  for (const item of res.items) {
    const settled = settleItem(item, catalog);
    if (settled.foodId !== null && taken.has(settled.foodId)) {
      hints.add('duplicate');
      continue;
    }
    if (ready.length + questions.length >= ctx.capacity) {
      hints.add('overflow');
      continue;
    }
    if (settled.foodId !== null) taken.add(settled.foodId);
    if (settled.kind === 'row') ready.push(settled.row);
    else questions.push(settled.question);
  }
  return { ready, questions };
}

/**
 * A said time wins (rejected when malformed or later than now on today, with a hint);
 * without a usable said time, the slot's default, dropped silently when it is still ahead today.
 */
function pickTime(res: VoiceMealResponse, day: string, now: Date, hints: Set<VoiceHint>): string | undefined {
  const isToday = day === format(now, 'yyyy-MM-dd');
  const tooLate = (time: string) => isToday && time > format(now, 'HH:mm');
  if (res.time !== null) {
    if (TIME_FORMAT.test(res.time)) {
      if (!tooLate(res.time)) return res.time;
      hints.add('time-rejected');
      return undefined;
    }
    hints.add('time-rejected');
  }
  if (res.mealSlot === null) return undefined;
  const fallback = DEFAULT_SLOT_TIMES[res.mealSlot];
  return tooLate(fallback) ? undefined : fallback;
}

/** Day, slot and time to apply; only meaningful in add and copy mode. */
function buildWhen(res: VoiceMealResponse, ctx: DraftContext, hints: Set<VoiceHint>) {
  const when: Pick<VoiceDraft, 'day' | 'mealSlot' | 'time'> = {};
  const spoken = resolveSpokenDay(res, ctx.now);
  if (spoken === 'unclear') hints.add('day-unclear');
  if (res.mealSlot !== null) when.mealSlot = res.mealSlot;
  if (spoken === 'unclear') return when;
  if (spoken !== null && spoken !== ctx.formDay) {
    when.day = spoken;
    hints.add('day-changed');
  }
  const time = pickTime(res, spoken ?? ctx.formDay, ctx.now, hints);
  if (time !== undefined) when.time = time;
  return when;
}

/**
 * Turns the validated model answer into what goes straight into the meal form (rows)
 * and what must be asked first (questions). A food is never guessed silently.
 */
export function toVoiceDraft(res: VoiceMealResponse, ctx: DraftContext): VoiceDraft {
  const hints = new Set<VoiceHint>();
  const when = ctx.allowSlotTime ? buildWhen(res, ctx, hints) : {};
  if (res.mentionsReaction) hints.add('reaction');
  if (res.multipleMeals) hints.add('multiple-meals');
  const { ready, questions } = buildItems(res, ctx, hints);
  if (ready.length === 0 && questions.length === 0) hints.add('empty');
  return { transcript: res.transcript, ready, questions, ...when, hints: [...hints] };
}
