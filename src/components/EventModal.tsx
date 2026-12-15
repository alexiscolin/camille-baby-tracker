import { useState, useEffect, useMemo, useRef } from 'react';
import { Check, AlertCircle, Trash2, X, Copy } from 'lucide-react';
import { Timestamp, deleteField, increment } from 'firebase/firestore';
import { differenceInMonths, format } from 'date-fns';
import { addEvent, updateEvent, deleteEvent, deleteMeal } from '../services/events';
import { upsertFood, updateFood, updateOwnFields, foodFromSeed } from '../services/food-catalog';
import { inferCustomFood, productAllergens } from '../utils/custom-food';
import { runAll } from '../utils/run-all';
import { isUnanswered, naturalUnit } from '../utils/natural-unit';
import { changedRows, rememberedAmounts } from '../utils/last-amount';
import { ownFieldUpdates } from '../utils/family-food-units';
import { triedDates } from '../utils/tried-dates';
import { useFoods } from '../hooks/useFoods';
import { FOOD_SEED } from '../data/food-seed';
import { applyReaction, withdrawReaction, changedFoods, reactionUpdate } from '../utils/food-status';
import { EVENT_CONFIG } from '../utils/event-config';
import { useVisibleEventTypes } from '../hooks/useVisibleEventTypes';
import { getStoolColorWarning, type StoolColorId } from '../utils/stool-color';
import { FeedingFields } from './EventModal/FeedingFields';
import { PoopFields } from './EventModal/PoopFields';
import { MedicationFields } from './EventModal/MedicationFields';
import { MilestoneFields } from './EventModal/MilestoneFields';
import { MealFields } from './EventModal/MealFields';
import { buildReactionPayload, markFirstTry, isRefusedOnly, DEFAULT_GRAMS_PER_TSP } from '../utils/meal-nutrition';
import { slotForTime } from '../utils/meal-slot';
import { timeToMinutes } from '../utils/time';
import { answerQuestion, splitAsked } from '../utils/voice-meal-questions';
import { asTheirPacks, isRefusedPack, joinLine } from '../utils/photo-lines';
import { inListOrder, placeDraft } from '../utils/meal-order';
import { ring } from '../utils/ring';
import { scrollIntoArea } from '../utils/scroll-into-area';
import { MAX_MEAL_ITEMS, MAX_FOOD_NAME_LENGTH, MEAL_SLOT_LABELS } from '../types/food';
import type { Food, MealEvent, MealItem, MealSlot, ProductLabel, Reaction, StoredMealItem } from '../types/food';
import type { VoiceAnswer, VoiceDraft, VoiceQuestion } from '../types/voice-meal';
import type { EventType, FeedingType, BabyEvent, FeedingEvent, PoopEvent, MedicationEvent } from '../types/events';
import { getTimeString, addMinutesToTime, computeDurationMinutes } from '../utils/time';
import styles from './EventModal.module.css';

const MAX_TEXT_LENGTH = 200;
const MAX_NOTES_LENGTH = 500;
const MAX_DURATION_MINUTES = 300;

type EventModalProps = {
  familyId: string;
  babyId: string;
  userId: string;
  onClose: () => void;
  babyBirthDate?: Date;
} & (
  /**
   * `onDuplicate` hands the event back so the caller can reopen the form in
   * add mode seeded from it. The modal cannot do that itself: the caller owns
   * which modal is mounted, and a copy has to start from a fresh form.
   */
  | { mode: 'edit'; event: BabyEvent; onDuplicate?: (event: BabyEvent) => void }
  /**
   * `initialType` and `initialItems` let a caller open straight into a
   * pre-filled form — the food page logs a suggestion without making the
   * parent re-pick the type and re-type the food.
   *
   * `seed` does the same from a whole event, for duplicating an entry: every
   * field below reads it exactly as edit mode reads the event being edited,
   * but the save path stays an add, so this writes a new event rather than
   * touching the one it was copied from.
   */
  | { mode: 'add'; date: Date; initialType?: EventType; initialItems?: MealItem[]; seed?: BabyEvent }
);

function sanitizeText(text: string, maxLength: number): string {
  return text.trim().slice(0, maxLength);
}

/** A free-text food, with every field set to a value firestore.rules accepts. */
function minimalFood(foodId: string, name: string): Food {
  return {
    id: foodId,
    name: sanitizeText(name, MAX_FOOD_NAME_LENGTH) || foodId,
    ...inferCustomFood(name),
    gramsPerTsp: DEFAULT_GRAMS_PER_TSP,
    minStage: 1,
    status: 'untried',
    usageCount: 0,
    exposureCount: 0,
    reactionEventIds: [],
    nutrientSource: 'manual',
  };
}

/**
 * What a meal's Save does while it waits for an answer, instead of nothing: brings the first row,
 * photo line or question still asking (each marks itself `data-open`) into view, focused, and rings
 * it once, so a parent who tapped Save sees where to answer. A photo line whose field holds what
 * records nothing marks itself so too, uncounted: Save goes there rather than drop it unseen. False
 * when nothing asking is on screen to go to.
 */
function showFirstOpen(area: HTMLElement | null): boolean {
  const open = area?.querySelector<HTMLElement>('[data-open]');
  if (!area || !open) return false;
  open.focus({ preventScroll: true });
  scrollIntoArea(open, area, 'center');
  ring(open);
  return true;
}

/**
 * A stored meal keeps no « unit asked ». A row of it with no amount (not sure, or refused with none)
 * in a teaspoon, of a food that is not a seed food, may hold the placeholder of a family food of no
 * unit, which the first amount given would teach the food: it asks how the food is given again,
 * before any amount, from the moment the form opens. Only the placeholder: another unit was the
 * parent's. Whether the food has a unit after all is known once the catalog has loaded.
 */
function askPlaceholderUnit(row: MealItem): MealItem {
  const noAmount = row.amountUnknown || (row.acceptance === 'refused' && row.quantity === 0);
  const placeholder = row.unit === 'tsp' && naturalUnit({ id: row.foodId }) === null;
  return noAmount && placeholder && !row.unitOpen && !row.scale ? { ...row, unitOpen: true } : row;
}

/**
 * A new product read from its pack: a free-text food with what its label gives. Its allergens are
 * the label's (none known when its list was not on the photos) plus those its English and Japanese
 * names imply; its nutrients, unit and piece weight only when the label gave them, so a product
 * without them counts nothing rather than a guess.
 */
function productFood(foodId: string, name: string, product: ProductLabel, readOn: Date): Food {
  const food = minimalFood(foodId, name);
  return {
    ...food,
    group: product.group,
    allergens: productAllergens(name, product),
    ...(product.nutrients ? { nutrients: product.nutrients } : {}),
    ...(product.nameJa ? { nameJa: product.nameJa } : {}),
    ...(product.unit === 'piece' && product.gramsPerPiece !== null ? { unit: 'piece' as const, gramsPerPiece: product.gramsPerPiece } : {}),
    ...(product.unit === 'ml' ? { unit: 'ml' as const } : {}),
    sourceRef: `Pack label, read from a photo on ${format(readOn, 'yyyy-MM-dd')}`,
  };
}

export function EventModal(props: EventModalProps) {
  const visibleTypes = useVisibleEventTypes();
  const { familyId, babyId, userId, onClose, mode, babyBirthDate } = props;

  const editEvent = mode === 'edit' ? props.event : null;
  const onDuplicate = mode === 'edit' ? props.onDuplicate : undefined;
  const targetDate = mode === 'add' ? props.date : editEvent!.timestamp.toDate();

  /**
   * What the form is filled from: the event being edited, or the one being
   * copied. Deliberately not used for the date, which always belongs to the
   * new entry, nor for the reaction, which belongs to the meal that caused it.
   */
  const source = editEvent ?? (mode === 'add' ? props.seed ?? null : null);
  const isCopy = mode === 'add' && !!props.seed;
  /** A dictation may move the day, slot and time of a new entry (add or copy); an edit only gains rows. */
  const allowSlotTime = mode === 'add';

  const [selectedType, setSelectedType] = useState<EventType | null>(
    source?.type ?? (mode === 'add' ? props.initialType ?? null : null),
  );
  const [time, setTime] = useState(getTimeString(targetDate));
  /**
   * Milestones only. Every other event is logged as it happens, from a day the
   * timeline already picked — but a first step is remembered, often days
   * later, and the milestones page has no day to pick from at all. Time is
   * what does not matter there; the date is the whole entry.
   */
  const [day, setDay] = useState(() => format(targetDate, 'yyyy-MM-dd'));
  const [feedingType, setFeedingType] = useState<FeedingType>(
    source?.type === 'feeding' ? (source as FeedingEvent).feedingType : 'breast',
  );
  const [leftCount, setLeftCount] = useState(
    source?.type === 'feeding' ? (source as FeedingEvent).leftCount : 1,
  );
  const [rightCount, setRightCount] = useState(
    source?.type === 'feeding' ? (source as FeedingEvent).rightCount : 0,
  );
  const [endTime, setEndTime] = useState(() => {
    if (source?.type === 'feeding' && (source as FeedingEvent).durationMinutes) {
      return addMinutesToTime(getTimeString(targetDate), (source as FeedingEvent).durationMinutes!);
    }
    return '';
  });
  const [infection, setInfection] = useState(
    source?.type === 'feeding' ? (source as FeedingEvent).infection ?? false : false,
  );
  const [engorgement, setEngorgement] = useState(
    source?.type === 'feeding' ? (source as FeedingEvent).engorgement ?? false : false,
  );
  const [medicationName, setMedicationName] = useState(
    source?.type === 'medication' ? (source as MedicationEvent).medicationName : '',
  );
  const [dose, setDose] = useState(
    source?.type === 'medication' ? (source as MedicationEvent).dose : '',
  );
  const [stoolColor, setStoolColor] = useState<StoolColorId | undefined>(
    source?.type === 'poop' ? ((source as PoopEvent).color as StoolColorId | undefined) : undefined,
  );
  const [mealSlot, setMealSlot] = useState<MealSlot>(() =>
    source?.type === 'meal' ? (source as MealEvent).mealSlot : slotForTime(getTimeString(targetDate)),
  );
  /** Until the parent picks a slot (or a meal brings its own), the slot follows the time. */
  const slotPicked = useRef(source?.type === 'meal');
  /** The rows as the form opened them: a stored meal's are told from the parent's changes by identity (see unitsChecked). */
  const [openedItems] = useState<MealItem[]>(() => {
    // Each row's place in the meal's one list: the order it was saved, or handed in, in.
    const placed = (rows: MealItem[]) => rows.map((row, seq) => ({ ...row, seq }));
    if (source?.type !== 'meal') return mode === 'add' ? placed(props.initialItems ?? []) : [];
    const items = (source as MealEvent).items;
    // On a copy the stored flag is about the original serving. Dropped so the
    // "new food" hint is re-derived from the catalog, which by now has the food.
    const kept = editEvent ? items : items.map((item) => {
      const copy = { ...item };
      delete copy.firstTry;
      return copy;
    });
    return placed(kept.map(askPlaceholderUnit));
  });
  const [mealItems, setMealItems] = useState<MealItem[]>(openedItems);
  /** The next free place in the meal's one list (see MealItem.seq): every row and question takes the next one as it comes. */
  const nextSeq = useRef(openedItems.length);
  /** Rows the meal fields added (a food picked) take their place as they come. */
  const placeNew = (rows: MealItem[]) => rows.map((row) => (row.seq === undefined ? { ...row, seq: nextSeq.current++ } : row));
  const [reaction, setReaction] = useState<Reaction | undefined>(
    editEvent?.type === 'meal' ? (editEvent as MealEvent).reaction : undefined,
  );
  /** Foods a dictation could not settle. Form state only: never saved, and Save waits for them. */
  const [voiceQuestions, setVoiceQuestions] = useState<VoiceQuestion[]>([]);
  // A refused pack's foods asked apart wait for nothing: she ate none of it, and Save records none of
  // them. Eaten again, the pack's questions are asked again.
  const askedQuestions = voiceQuestions.filter((q) => !isRefusedPack(q.pack, mealItems));
  /**
   * A pack's food asked apart was only ever the pack's: its questions go with its line, as its rows
   * do (removeLine), never a first allergen confirmed later for a pack not eaten.
   */
  const handlePackRemoved = (packKey: string) => setVoiceQuestions((questions) => questions.filter((q) => q.pack?.key !== packKey));
  /** Set once a dictation named another day, or one it could not tell: the parent must see it. */
  const [showDayField, setShowDayField] = useState(false);
  /** A dictation is recording or analysing: saving now would leave its foods behind. */
  // What the meal input is busy with, if anything: Save waits for it and names it.
  const [voiceBusy, setVoiceBusy] = useState<'voice' | 'photo' | null>(null);
  const [notes, setNotes] = useState(source?.notes ?? '');
  const [milestoneTitle, setMilestoneTitle] = useState(
    source?.type === 'milestone' ? source.title : '',
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const saveInFlight = useRef(false);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  // Only meals need the catalog; passing undefined keeps the listener closed
  // for every other event type.
  const { foods, loading: foodsLoading, error: foodsError } = useFoods(
    selectedType === 'meal' ? familyId : undefined,
  );
  // Loading, or refused: either way no food is known, and every one would look new. Nothing is
  // derived from it, nothing dictated against it, and no meal is saved over it (prepareMeal).
  const catalogUnknown = foodsLoading || foodsError !== null;
  const foodById = useMemo(() => new Map(foods.map((f) => [f.id, f])), [foods]);

  // A stored row asking its placeholder unit again (askPlaceholderUnit) is asked before the catalog
  // says whether its family food has a unit. Once it does, a row the parent left as it was stops
  // asking when the food has one. Set while rendering, once.
  const [unitsChecked, setUnitsChecked] = useState(source?.type !== 'meal');
  if (!unitsChecked && !foodsLoading) {
    setUnitsChecked(true);
    setMealItems((rows) => rows.map((row) => {
      if (!row.unitOpen || !openedItems.includes(row) || !foodById.get(row.foodId)?.unit) return row;
      const asked = { ...row };
      delete asked.unitOpen;
      return asked;
    }));
  }

  /**
   * On edit the stored flag is a historical fact — "her first taste of natto"
   * — and step 4 has since written firstTriedAt, so re-deriving would erase it.
   * Read from the saved event, never from `mealItems`: the form hands the
   * *derived* items back on every edit, so a value round-tripped through state
   * is no longer evidence of what was saved.
   */
  const storedFirstTry = useMemo(
    () => new Map(
      editEvent?.type === 'meal'
        ? (editEvent as MealEvent).items.map((i) => [i.foodId, i.firstTry])
        : [],
    ),
    [editEvent],
  );

  // `firstTry` is derived from the catalog as items are added, so the "new
  // food" hint is live and the saved value needs no second computation.
  // Always recomputed rather than trusted from a stored item: the catalog
  // arrives asynchronously, and losing a `firstTry` only ever widens the
  // suspected set (novelFoodIds falls back to every item), never narrows it.
  const itemsWithFirstTry = useMemo<MealItem[]>(() => {
    // Without the catalog every food looks new: nothing is derived until it is known. Save waits for
    // it too (prepareMeal), so no payload is ever built from rows not derived yet.
    const derived = catalogUnknown ? mealItems : markFirstTry(mealItems, foodById);
    if (!editEvent) return derived;
    // A falsy firstTry is omitted from the payload, so an absent key means
    // "not recorded" and falls through to the derivation. Items added during
    // this edit are absent from the map for the same reason.
    return derived.map((item) => ({
      ...item,
      firstTry: storedFirstTry.get(item.foodId) ?? item.firstTry,
    }));
  }, [editEvent, mealItems, foodById, catalogUnknown, storedFirstTry]);

  const babyAgeDays = babyBirthDate
    ? Math.floor((Date.now() - babyBirthDate.getTime()) / (1000 * 60 * 60 * 24))
    : null;
  const stoolColorWarning = stoolColor && babyAgeDays !== null
    ? getStoolColorWarning(stoolColor, babyAgeDays)
    : null;

  useEffect(() => {
    document.body.classList.add('modal-open');
    function handleEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.body.classList.remove('modal-open');
      document.removeEventListener('keydown', handleEscape);
    };
  }, [onClose]);

  // The error line sits at the end of the form, which the parent tapping Save may have scrolled
  // away from: brought into view as it is set, the form scrolling alone.
  useEffect(() => {
    if (error && errorRef.current && scrollAreaRef.current) scrollIntoArea(errorRef.current, scrollAreaRef.current, 'nearest');
  }, [error]);

  /**
   * Ready rows join the meal, questions wait among them in the order their foods were said; day,
   * slot and time only move a new entry.
   */
  function handleVoiceDraft(draft: VoiceDraft) {
    const placed = placeDraft(draft, nextSeq.current);
    nextSeq.current = placed.next;
    // A food already settled asks how much on its own row, as a food typed in does.
    const { rows, picks } = splitAsked(placed.questions);
    // A food typed in while the words were analysed is not added twice (as an answer, below). A jar's
    // foods read apart are answered as its card shows it, before anything reads the jar.
    setMealItems((items) => rows.reduce(joinLine, asTheirPacks([...items, ...placed.ready])));
    setVoiceQuestions((questions) => [...questions, ...picks]);
    if (!allowSlotTime) return;
    if (draft.mealSlot) {
      slotPicked.current = true;
      setMealSlot(draft.mealSlot);
    } else if (draft.time && !slotPicked.current && timeToMinutes(draft.time) !== null) {
      setMealSlot(slotForTime(draft.time));
    }
    if (draft.time) setTime(draft.time);
    if (draft.day) setDay(draft.day);
    if (draft.day || draft.hints.includes('day-unclear')) setShowDayField(true);
  }

  function handleTimeChange(value: string) {
    setTime(value);
    if (allowSlotTime && !slotPicked.current && timeToMinutes(value) !== null) setMealSlot(slotForTime(value));
  }

  function handleMealSlotChange(slot: MealSlot) {
    slotPicked.current = true;
    setMealSlot(slot);
  }

  function handleAnswerQuestion(id: string, answer: VoiceAnswer) {
    // The tapped question is the one on screen; the list itself may have grown since (a draft
    // landing in the same tick), so it is only ever changed through updaters.
    const question = voiceQuestions.find((q) => q.id === id);
    if (!question) return;
    const { done, next } = answerQuestion(question, answer);
    // A choice the question does not offer (a stale tap) changes nothing: it is the question as it was.
    if (next) return;
    if (done) {
      // The food may have been typed in by hand while its question was open: never a second row.
      // A pack's food joins its line as the line stands now. It takes the question's place.
      const row = { ...done, seq: question.seq ?? nextSeq.current++ };
      setMealItems((items) => joinLine(items, row));
    }
    setVoiceQuestions((questions) => questions.filter((q) => q.id !== id));
  }

  function handleFeedingTypeChange(ft: FeedingType) {
    setFeedingType(ft);
    if (ft === 'bottle') {
      setLeftCount(0);
      setRightCount(0);
    } else if (leftCount === 0 && rightCount === 0) {
      setLeftCount(1);
    }
  }

  // Whole months at the meal's date, not today: a back-dated meal is judged at its own age.
  const mealDate = babyBirthDate ? buildEventDate() : null;
  const mealAgeMonths = babyBirthDate && mealDate ? differenceInMonths(mealDate, babyBirthDate) : undefined;

  function buildEventDate(): Date | null {
    const [hours, minutes] = time.split(':').map(Number);
    if (isNaN(hours) || isNaN(minutes)) return null;

    // `day` is the date for every type, not just milestones: it starts as the
    // day the form was opened with, so a plain add still lands on the timeline
    // row it came from, and a form that exposes the field can move it.
    const base = new Date(`${day}T00:00:00`);
    if (isNaN(base.getTime())) return null;

    const eventDate = new Date(base);
    eventDate.setHours(hours, minutes, 0, 0);
    return eventDate;
  }

  /**
   * Steps 1 and 2 of the meal save: make sure every food in the meal has a
   * catalog document, then freeze the items into a Firestore-safe payload.
   * `firstTry` is read from the food's *pre-existing* `firstTriedAt`, so this
   * has to run before any `firstTriedAt` is written.
   */
  async function prepareMeal(eventDate: Date) {
    // Save goes to an open one instead (handleSave); an unanswered food must never be dropped silently.
    if (askedQuestions.length > 0) {
      setError('Answer the open questions first');
      return null;
    }
    // Save goes to an unanswered one instead (handleSave); no amount is ever invented for a food.
    if (itemsWithFirstTry.some(isUnanswered)) {
      setError('Say how much of each food first');
      return null;
    }
    // Saved as its list draws it: reopened, it reads in the order it was seen.
    const items = inListOrder(itemsWithFirstTry).slice(0, MAX_MEAL_ITEMS);
    if (items.length === 0) {
      setError('Add at least one food');
      return null;
    }
    // One stray tap on "Log a reaction" would otherwise persist a symptomless
    // reaction and suspect every novel food in the meal.
    if (reaction && reaction.symptoms.length === 0) {
      setError('Select at least one symptom, or remove the reaction');
      return null;
    }
    // Without the catalog, every food looks new and the merge below would reset
    // a known food's status and reaction history to a blank one.
    if (foodsLoading) {
      setError('Still loading foods. Try again in a moment.');
      return null;
    }
    // A refused read is not an empty catalog: no snapshot follows it, so only reopening reads it again.
    if (foodsError !== null) {
      setError("Couldn't load your foods. Close and try again.");
      return null;
    }

    const catalog = new Map(foodById);
    const uniqueIds = [...new Set(items.map((i) => i.foodId))];
    // Only what the parent changed teaches a food its unit from an amount, or is remembered: a row
    // kept as the edited or copied meal stored it may hold an amount the old default invented. How
    // a dictated or photographed food is given (`foodUnit`, with its noun) teaches a family food of
    // unknown unit even with no amount. A piece weight typed on any row is still learned, and the
    // meal itself still saves every row. From the in-memory rows: the payload leaves those out.
    const stored = source?.type === 'meal' ? (source as MealEvent).items : [];
    const ownUpdates = ownFieldUpdates(items, catalog, stored);

    for (const id of uniqueIds) {
      if (catalog.has(id)) continue;
      const seed = FOOD_SEED.find((s) => s.id === id);
      const { name, product } = items.find((i) => i.foodId === id)!;
      const created: Food = seed ? foodFromSeed(seed)
        : product ? productFood(id, name, product, new Date())
          : minimalFood(id, name);
      // What the row taught about the new food, never over what it already has (a label's own).
      const food: Food = { ...ownUpdates.get(id), ...created };
      await upsertFood(familyId, food);
      catalog.set(id, food);
    }

    const stamp = Timestamp.fromDate(eventDate);
    // Typed on the row itself: a field kept in memory (heard, partOf…) is refused here, never saved.
    const payloadItems = items.map((i): StoredMealItem => {
      // A food never given an amount (refused, or "not sure") records none: a placeholder unit never carries one.
      const noAmount = i.amountUnknown || i.amountOpen || i.unitOpen;
      return {
        foodId: i.foodId,
        name: sanitizeText(i.name, MAX_FOOD_NAME_LENGTH) || i.foodId,
        quantity: noAmount ? 0 : i.quantity,
        unit: i.unit,
        ...(noAmount ? { amountUnknown: true as const } : {}),
        ...(i.acceptance ? { acceptance: i.acceptance } : {}),
        ...(i.firstTry ? { firstTry: true } : {}),
      };
    });

    return {
      catalog,
      uniqueIds,
      items: payloadItems,
      reactionPayload: reaction ? buildReactionPayload(reaction, payloadItems) : undefined,
      stamp,
      // Only foods that already existed: a created food was written with its fields.
      ownUpdates: [...ownUpdates].filter(([id]) => foodById.has(id)),
      remembered: rememberedAmounts(changedRows(items, stored), catalog, stamp),
    };
  }

  /**
   * Step 3: count this meal against each given food, keeping `firstTriedAt`
   * the earliest and `lastTriedAt` the latest meal (a back-dated meal never
   * moves either the wrong way, see `triedDates`). A food whose every item in
   * this meal was refused is served but not eaten: it gets `usageCount` only.
   * A food in `alreadyServed` was counted as used when its meal was first
   * saved, so it gets no second `usageCount`. The stored counters are read from
   * `prepared.catalog`, the snapshot taken before any of this ran.
   */
  async function countExposures(
    prepared: NonNullable<Awaited<ReturnType<typeof prepareMeal>>>,
    ids: string[],
    alreadyServed: ReadonlySet<string> = new Set(),
  ) {
    await runAll(ids.map((id) => () => {
      if (isRefusedOnly(prepared.items, id)) return updateFood(familyId, id, { usageCount: increment(1) });
      const food = prepared.catalog.get(id)!;
      return updateFood(familyId, id, {
        ...(alreadyServed.has(id) ? {} : { usageCount: increment(1) }),
        exposureCount: increment(1),
        ...triedDates(food, prepared.stamp),
      });
    }));
  }

  /**
   * Step 4: what this meal taught the catalog (a family food's unit, noun and piece weight, the
   * amount last given). Best-effort and settled independently: the meal is already written, and a failure
   * here must never turn the save into an error, since a retry would add the meal twice.
   */
  async function persistAmounts(prepared: NonNullable<Awaited<ReturnType<typeof prepareMeal>>>) {
    const results = await Promise.allSettled([
      ...prepared.ownUpdates.map(([id, fields]) => updateOwnFields(familyId, id, fields)),
      ...[...prepared.remembered].map(([id, lastAmount]) => updateFood(familyId, id, { lastAmount })),
    ]);
    for (const r of results) if (r.status === 'rejected') console.warn('Could not remember an amount', r.reason);
  }

  /** Writes back only the foods whose status actually moved. */
  async function persistFoodChanges(
    foodList: Food[],
    stamp: Timestamp,
    catalog: Map<string, Food>,
  ) {
    for (const food of changedFoods(foodList, catalog)) {
      await updateFood(familyId, food.id, reactionUpdate(food, stamp));
    }
  }

  /**
   * Step 5: re-attribute this meal from scratch over the whole catalog.
   *
   * Withdraw first, always. `applyReaction` only ever adds, so without this a
   * food dropped from a narrowed suspected set — a widened food deselected, or
   * a food removed from the meal — would keep this mealId and stay `suspected`
   * for good. Foods that are still suspected are withdrawn and re-added in the
   * same pass: a redundant write with identical values.
   */
  async function persistAttribution(
    prepared: NonNullable<Awaited<ReturnType<typeof prepareMeal>>>,
    mealId: string,
  ) {
    const { catalog, items, reactionPayload, stamp } = prepared;
    const cleared = withdrawReaction([...catalog.values()], mealId);
    if (!reactionPayload) {
      await persistFoodChanges(cleared, stamp, catalog);
      return;
    }
    const meal: MealEvent = {
      id: mealId,
      babyId,
      type: 'meal',
      mealSlot,
      timestamp: stamp,
      createdBy: userId,
      createdAt: stamp,
      items,
      reaction: reactionPayload,
    };
    await persistFoodChanges(applyReaction(cleared, meal, mealId), stamp, catalog);
  }

  async function handleSave() {
    if (!selectedType || saveInFlight.current) return;
    // Also with nothing counted to answer: a photo line's field may hold what records nothing.
    const shown = selectedType === 'meal' && showFirstOpen(scrollAreaRef.current);
    if (openQuestions > 0 || shown) {
      // A row of a photo's line, or a question with nothing to show, has no card to go to: say why.
      setError(shown ? '' : askedQuestions.length > 0 ? 'Answer the open questions first' : 'Say how much of each food first');
      return;
    }
    saveInFlight.current = true;
    setError('');

    const eventDate = buildEventDate();
    if (!eventDate) {
      setError('Invalid time');
      saveInFlight.current = false;
      return;
    }

    if (eventDate.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
      setError('Time cannot be more than 24 hours in the future');
      saveInFlight.current = false;
      return;
    }

    const sanitizedNotes = notes ? sanitizeText(notes, MAX_NOTES_LENGTH) : undefined;

    setSaving(true);

    try {
      if (mode === 'edit' && editEvent) {
        const updates: Record<string, unknown> = {
          timestamp: Timestamp.fromDate(eventDate),
        };
        if (sanitizedNotes !== undefined) {
          updates.notes = sanitizedNotes;
        } else {
          updates.notes = '';
        }

        if (selectedType === 'feeding') {
          if (feedingType === 'breast' && leftCount === 0 && rightCount === 0) {
            setError('Select at least one side');
            setSaving(false);
            saveInFlight.current = false;
            return;
          }
          updates.feedingType = feedingType;
          updates.leftCount = leftCount;
          updates.rightCount = rightCount;
          updates.infection = infection;
          updates.engorgement = engorgement;
          const dur = computeDurationMinutes(time, endTime, MAX_DURATION_MINUTES);
          if (dur !== undefined) updates.durationMinutes = dur;
        } else if (selectedType === 'poop') {
          updates.color = stoolColor ?? '';
        } else if (selectedType === 'medication') {
          const name = sanitizeText(medicationName, MAX_TEXT_LENGTH);
          const d = sanitizeText(dose, MAX_TEXT_LENGTH);
          if (!name || !d) {
            setError('Medication name and dose are required');
            setSaving(false);
            return;
          }
          updates.medicationName = name;
          updates.dose = d;
        } else if (selectedType === 'milestone') {
          const title = sanitizeText(milestoneTitle, MAX_TEXT_LENGTH);
          if (!title) {
            setError('Say what happened');
            setSaving(false);
            saveInFlight.current = false;
            return;
          }
          updates.title = title;
        } else if (selectedType === 'meal') {
          const prepared = await prepareMeal(eventDate);
          if (!prepared) return;
          updates.mealSlot = mealSlot;
          updates.items = prepared.items;
          // Absent, never null: firestore.rules only accepts a map or nothing.
          updates.reaction = prepared.reactionPayload ?? deleteField();
          await updateEvent(familyId, editEvent.id, updates);
          // Attribution first: it only needs prepared.catalog and the meal id,
          // has no dependency on the counters below, and applyReaction is
          // idempotent on mealId. If a counter write below throws (the
          // monotonicity clause rejects a concurrent increment from another
          // device), the meal and its reaction are already saved either way —
          // this ordering makes the failure mode over-suspicion, not a meal
          // with a real reaction leaving no food flagged.
          await persistAttribution(prepared, editEvent.id);
          // Count every food not already in the meal's previously-saved items,
          // whether or not it exists in the catalog. A food already in the
          // catalog but newly added to *this* meal (e.g. Rice, eaten before at
          // breakfast, added to today's lunch on edit) was never counted for
          // this exposure — createdIds alone missed it, since Rice didn't need
          // creating. A food already in the meal is left alone so it isn't
          // double-counted.
          const previousFoodIds = new Set((editEvent as MealEvent).items.map((i) => i.foodId));
          const idsToCount = prepared.uniqueIds.filter((id) => !previousFoodIds.has(id));
          // A food refused in the stored meal and eaten in the edited one was
          // served but never an exposure: count it now. The reverse (eaten
          // corrected to refused) cannot be undone: counters never decrease.
          const storedItems = (editEvent as MealEvent).items;
          const nowEaten = prepared.uniqueIds.filter((id) =>
            isRefusedOnly(storedItems, id) && !isRefusedOnly(prepared.items, id));
          await countExposures(prepared, [...idsToCount, ...nowEaten], new Set(nowEaten));
          await persistAmounts(prepared);
          setSaved(true);
          setTimeout(onClose, 1000);
          return;
        }

        await updateEvent(familyId, editEvent.id, updates);
      } else {
        const base: Record<string, unknown> = {
          babyId,
          type: selectedType,
          timestamp: Timestamp.fromDate(eventDate),
          createdBy: userId,
        };
        if (sanitizedNotes) base.notes = sanitizedNotes;

        if (selectedType === 'feeding') {
          if (feedingType === 'breast' && leftCount === 0 && rightCount === 0) {
            setError('Select at least one side');
            setSaving(false);
            saveInFlight.current = false;
            return;
          }
          const feedingData: Record<string, unknown> = {
            ...base,
            feedingType,
            leftCount,
            rightCount,
            infection,
            engorgement,
          };
          const dur = computeDurationMinutes(time, endTime, MAX_DURATION_MINUTES);
          if (dur !== undefined) feedingData.durationMinutes = dur;
          await addEvent(familyId, feedingData as Parameters<typeof addEvent>[1]);
        } else if (selectedType === 'medication') {
          const name = sanitizeText(medicationName, MAX_TEXT_LENGTH);
          const d = sanitizeText(dose, MAX_TEXT_LENGTH);
          if (!name || !d) {
            setError('Medication name and dose are required');
            setSaving(false);
            return;
          }
          await addEvent(familyId, {
            ...base,
            medicationName: name,
            dose: d,
          } as Parameters<typeof addEvent>[1]);
        } else if (selectedType === 'milestone') {
          const title = sanitizeText(milestoneTitle, MAX_TEXT_LENGTH);
          if (!title) {
            setError('Say what happened');
            setSaving(false);
            saveInFlight.current = false;
            return;
          }
          await addEvent(familyId, {
            ...base,
            title,
          } as Parameters<typeof addEvent>[1]);
        } else if (selectedType === 'meal') {
          const prepared = await prepareMeal(eventDate);
          if (!prepared) return;
          const ref = await addEvent(familyId, {
            ...base,
            mealSlot,
            items: prepared.items,
            // Omitted entirely when there is no reaction: the SDK throws on
            // `undefined` and firestore.rules rejects `null`.
            ...(prepared.reactionPayload ? { reaction: prepared.reactionPayload } : {}),
          } as Parameters<typeof addEvent>[1]);

          // Attribution first, before the counter loop below can throw — see
          // the matching comment on the edit path for why.
          await persistAttribution(prepared, ref.id);

          await countExposures(prepared, prepared.uniqueIds);
          await persistAmounts(prepared);
        } else if (selectedType === 'poop' && stoolColor) {
          await addEvent(familyId, {
            ...base,
            color: stoolColor,
          } as Parameters<typeof addEvent>[1]);
        } else {
          await addEvent(familyId, base as Parameters<typeof addEvent>[1]);
        }
      }

      setSaved(true);
      setTimeout(onClose, 1000);
    } catch (err) {
      // Not "please try again": a rejected write is rejected identically every
      // time, and a generic message is how a whole event type being refused by
      // firestore.rules looked like a flaky network.
      setError(
        err instanceof Error ? `Could not save — ${err.message}` : 'Could not save this event.',
      );
    } finally {
      setSaving(false);
      saveInFlight.current = false;
    }
  }

  async function handleDelete() {
    if (!editEvent) return;
    setDeleting(true);
    try {
      if (editEvent.type === 'meal') {
        // Releases the meal's flagged foods on server state, not on this screen's snapshot.
        await deleteMeal(familyId, editEvent.id);
      } else {
        await deleteEvent(familyId, editEvent.id);
      }
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? `Could not delete — ${err.message}`
          : 'Could not delete this event.',
      );
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  const saveLabel = mode === 'edit' ? 'Update' : 'Save';
  // A meal's heading says what is logged and, once saved, which meal: the slot picked, as it is picked.
  const modalTitle = selectedType !== 'meal'
    ? `${mode === 'edit' ? 'Edit' : 'Add'} Event`
    : mode === 'edit' ? `Edit ${MEAL_SLOT_LABELS[mealSlot].toLowerCase()}` : 'Log a meal';
  // Open dictation questions and rows still asking "how much?": both block Save the same way.
  const openAmounts = selectedType === 'meal' ? mealItems.filter(isUnanswered).length : 0;
  const openQuestions = selectedType === 'meal' ? askedQuestions.length + openAmounts : 0;
  const dictating = selectedType === 'meal' && voiceBusy !== null;
  // Save blocked for a reason its label names: keep that label readable.
  const saveBlocked = !saving && (dictating || openQuestions > 0);

  if (saved) {
    return (
      <div className={styles.overlay} onClick={onClose}>
        <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
          <div className={styles.success}>
            <div className={styles.successIcon}>
              <Check size={28} />
            </div>
            <p>{mode === 'edit' ? 'Updated!' : 'Saved!'}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        {/*
          Everything that can grow taller than the modal scrolls in here;
          .stickyActions lives outside as a normal (non-overlapping) flex
          sibling below, not inside this scrolling region — see its own
          comment for why that matters for the reaction alert.
        */}
        <div ref={scrollAreaRef} className={styles.scrollArea}>
          <div className={styles.modalHeader}>
            <h2 className={styles.modalTitle}>{modalTitle}</h2>
            <button className={styles.closeBtn} onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </div>

          {mode === 'add' && !selectedType && (
            <div className={styles.typeGrid}>
              {visibleTypes.map((type) => {
                const config = EVENT_CONFIG[type];
                const Icon = config.icon;
                return (
                  <button
                    key={type}
                    className={styles.typeBtn}
                    style={{
                      '--btn-color': config.color,
                      '--btn-bg': config.bg,
                    } as React.CSSProperties}
                    onClick={() => setSelectedType(type)}
                  >
                    <Icon size={24} />
                    <span>{config.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {selectedType && (
            <div className={styles.form}>
              {/* A meal's heading already names it. */}
              {mode === 'edit' && selectedType !== 'meal' && (
                <div className={styles.eventTypeBadge}>
                  {(() => {
                    const config = EVENT_CONFIG[selectedType];
                    const Icon = config.icon;
                    return (
                      <>
                        <Icon size={16} />
                        <span>{config.label}</span>
                      </>
                    );
                  })()}
                </div>
              )}

              {/* Shown when the day is not already settled by where the form
                  was opened from: a milestone has no such day, and a copy came
                  from an entry somewhere else in the timeline. Every other add
                  arrives from the day row it belongs to, unless a dictation
                  named another day or one it could not tell. */}
              {(selectedType === 'milestone' || isCopy || showDayField) && (
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="event-day">Date</label>
                  <input
                    id="event-day"
                    type="date"
                    value={day}
                    max={format(new Date(), 'yyyy-MM-dd')}
                    onChange={(e) => setDay(e.target.value)}
                  />
                </div>
              )}

              <div className={styles.field}>
                <label className={styles.label} htmlFor="event-time">Time</label>
                <input
                  id="event-time"
                  type="time"
                  value={time}
                  onChange={(e) => handleTimeChange(e.target.value)}
                />
              </div>

              {selectedType === 'feeding' && (
                <FeedingFields
                  feedingType={feedingType}
                  onFeedingTypeChange={handleFeedingTypeChange}
                  leftCount={leftCount}
                  onLeftCountChange={setLeftCount}
                  rightCount={rightCount}
                  onRightCountChange={setRightCount}
                  endTime={endTime}
                  onEndTimeChange={setEndTime}
                  infection={infection}
                  onInfectionChange={setInfection}
                  engorgement={engorgement}
                  onEngorgementChange={setEngorgement}
                />
              )}

              {selectedType === 'poop' && (
                <div className={styles.field}>
                  <label className={styles.label}>Color (optional)</label>
                  <PoopFields
                    color={stoolColor}
                    onColorChange={setStoolColor}
                    warning={stoolColorWarning}
                  />
                </div>
              )}

              {selectedType === 'meal' && (
                <MealFields
                  mealSlot={mealSlot}
                  onMealSlotChange={handleMealSlotChange}
                  items={itemsWithFirstTry}
                  onItemsChange={(next) => setMealItems(placeNew(next))}
                  foods={foods}
                  reaction={reaction}
                  onReactionChange={setReaction}
                  questions={voiceQuestions}
                  onAnswerQuestion={handleAnswerQuestion}
                  onPackRemoved={handlePackRemoved}
                  onVoiceDraft={handleVoiceDraft}
                  onVoiceBusyChange={(busy, kind) => setVoiceBusy(busy ? kind ?? 'voice' : null)}
                  ageMonths={mealAgeMonths}
                  // A dictation started during a save would be lost when the form closes.
                  voice={{ allowSlotTime, formDay: day, formTime: time, disabled: catalogUnknown || saving }}
                  editing={mode === 'edit'}
                />
              )}

              {selectedType === 'medication' && (
                <MedicationFields
                  medicationName={medicationName}
                  onMedicationNameChange={setMedicationName}
                  dose={dose}
                  onDoseChange={setDose}
                  maxLength={MAX_TEXT_LENGTH}
                />
              )}

              {selectedType === 'milestone' && (
                <MilestoneFields
                  title={milestoneTitle}
                  onTitleChange={setMilestoneTitle}
                  maxLength={MAX_TEXT_LENGTH}
                />
              )}

              <div className={styles.field}>
                <label className={styles.label}>Notes (optional)</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value.slice(0, MAX_NOTES_LENGTH))}
                  placeholder="Any additional notes..."
                  rows={2}
                  maxLength={MAX_NOTES_LENGTH}
                />
                {notes.length > MAX_NOTES_LENGTH - 50 && (
                  <span className={styles.charCount}>
                    {notes.length}/{MAX_NOTES_LENGTH}
                  </span>
                )}
              </div>

              {error && (
                <div ref={errorRef} role="alert" className={styles.error}>
                  <AlertCircle size={16} />
                  <span>{error}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/*
          A normal flex sibling, not `position: sticky` inside the scroll
          area above: sticky only reserves its own natural-flow space once,
          so once its "stuck" copy detaches from that spot it can render on
          top of whatever content the user has scrolled to underneath it —
          which is exactly how a freshly-added reaction alert (role="alert",
          telling a parent to seek emergency care) ended up fully hidden
          behind this bar. A physically separate box below the scroll area
          can never overlap what's inside it, sticky or not.
        */}
        {selectedType && (
          <div className={`${styles.actions} ${styles.stickyActions}`}>
            <button
              className={saveBlocked ? `${styles.saveBtn} ${styles.saveBtnBlocked}` : styles.saveBtn}
              onClick={handleSave}
              // Waiting for an answer, Save looks blocked but is a plain button (never announced as
              // dimmed, which a screen reader skips): a tap goes to that answer. Saving, a dictation or
              // photos being analysed, and the catalog loading truly disable it.
              disabled={
                saving
                || (selectedType === 'medication' && (!medicationName.trim() || !dose.trim()))
                || (selectedType === 'meal' && (foodsLoading || voiceBusy !== null))
              }
            >
              {saving
                ? 'Saving...'
                : dictating
                  ? `${saveLabel} · ${voiceBusy === 'photo' ? 'analysing' : 'dictating'}…`
                  : openQuestions > 0 ? `${saveLabel} · ${openQuestions} to answer` : saveLabel}
            </button>

            {/* A milestone happens once by definition — there is nothing to
                repeat, so it is the one type that never offers a copy. */}
            {onDuplicate && editEvent && editEvent.type !== 'milestone' && !confirmDelete && (
              <button
                className={styles.duplicateBtn}
                onClick={() => onDuplicate(editEvent)}
              >
                <Copy size={16} />
                <span>Duplicate</span>
              </button>
            )}

            {mode === 'edit' && (
              confirmDelete ? (
                <div className={styles.deleteConfirm}>
                  <span>Delete this event?</span>
                  <button
                    className={styles.deleteConfirmBtn}
                    onClick={handleDelete}
                    disabled={deleting}
                  >
                    {deleting ? 'Deleting...' : 'Yes, delete'}
                  </button>
                  <button
                    className={styles.cancelBtn}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  className={styles.deleteBtn}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 size={16} />
                  <span>Delete</span>
                </button>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}
