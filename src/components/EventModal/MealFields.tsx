import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FoodTagInput } from '../FoodTagInput';
import { SegmentedControl } from '../SegmentedControl';
import { AmountPicker } from '../AmountPicker';
import { VoiceMealInput } from '../VoiceMealInput';
import { VoiceQuestionCard } from '../VoiceQuestionCard';
import { LINES_LEGEND, PhotoLineCard } from './PhotoLineCard';
import { FOOD_SEED } from '../../data/food-seed';
import { foodHint } from '../../utils/food-hint';
import { novelFoodIds } from '../../utils/food-status';
import { fittingUnits, type AmountFood } from '../../utils/voice-meal-amount';
import { formatAmount, parseQuantity } from '../../utils/amount-format';
import { isUnanswered } from '../../utils/natural-unit';
import { MAX_PIECE_GRAMS, MIN_PIECE_GRAMS } from '../../utils/product-label';
import { stageAtMonths } from '../../utils/weaning-stage';
import { nearestDelta, scrollIntoArea } from '../../utils/scroll-into-area';
import { ring } from '../../utils/ring';
import { touchScreen } from '../../utils/touch-screen';
import { holdTaps, SETTLE_MS } from '../../utils/hold-taps';
import { focusQuietly } from '../../utils/quiet-focus';
import { isRefusedPack, keyOf, lineKey } from '../../utils/photo-lines';
import { mealEntries, type MealEntry } from '../../utils/meal-order';
import { answerQuestion, swapChoice } from '../../utils/voice-meal-questions';
import { labelLines } from '../../utils/label-lines';
import { ProductFacts } from '../ProductFacts';
import { ACCEPTANCE_LABELS, MAX_MEAL_ITEMS, MEAL_SLOTS, MEAL_SLOT_LABELS, SYSTEMIC_SYMPTOMS } from '../../types/food';
import type {
  Acceptance,
  Food,
  MealItem,
  MealSlot,
  Reaction,
  ReactionSeverity,
  ReactionSymptom,
} from '../../types/food';
import type { FoodChoice, VoiceAnswer, VoiceDraft, VoiceQuestion } from '../../types/voice-meal';
import styles from '../EventModal.module.css';

/** What she ate, short enough for one row of a phone: the full labels show on the row itself. */
const ACCEPTANCES = ['all', 'most', 'half', 'taste', 'refused'] as const satisfies readonly Acceptance[];
const ACCEPTANCE_SHORT: Record<Acceptance, string> = {
  all: 'All',
  most: 'Most',
  half: 'Half',
  taste: 'A taste',
  refused: 'Refused',
};

const SEVERITIES = ['mild', 'moderate', 'severe'] as const satisfies readonly ReactionSeverity[];
const SEVERITY_LABELS: Record<ReactionSeverity, string> = {
  mild: 'Mild',
  moderate: 'Moderate',
  severe: 'Severe',
};

/** Key order drives the rendering order of the symptom chips. */
const SYMPTOM_LABELS: Record<ReactionSymptom, string> = {
  rash_local: 'Local rash',
  hives: 'Hives',
  swelling: 'Swelling',
  vomiting: 'Vomiting',
  diarrhea: 'Diarrhea',
  cough: 'Cough',
  wheezing: 'Wheezing',
  lethargy: 'Lethargy',
  other: 'Other',
};
const SYMPTOMS = Object.keys(SYMPTOM_LABELS) as ReactionSymptom[];

/**
 * Fixed reminder. It never assesses the situation, estimates severity, or
 * recommends a course of action — it only says where to get real help.
 */
const EMERGENCY_REMINDER =
  'Some of these symptoms can be systemic. If you are worried about your baby, '
  + 'contact emergency services (119 in Japan, 15 or 112 in France) or your pediatrician now.';

/** The weight of one piece, asked once for a family food counted in pieces. Optional: never blocks Save. */
function PieceWeightField({ id, initial, onWeight }: { id: string; initial?: number; onWeight: (grams: number) => void }) {
  const [text, setText] = useState(initial === undefined ? '' : String(initial));
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>One piece weighs (g)</label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const grams = parseQuantity(e.target.value);
          if (grams !== null && grams >= MIN_PIECE_GRAMS && grams <= MAX_PIECE_GRAMS) onWeight(grams);
        }}
      />
    </div>
  );
}

const seedById = new Map(FOOD_SEED.map((seed) => [seed.id, seed]));

/** A place kept blank in the list: see MealFields' `kept`. */
interface KeptPlace { before: string | null; height: number; label: string | null }

/** What a run of places kept side by side says went there: nothing when only a card shrank there. */
function said(labels: (string | null)[]): string | null {
  const gone = labels.filter((label) => label !== null);
  return gone.length > 0 ? gone.join(', ') : null;
}

/**
 * How far the form scrolls for a row an answer opened, asking how much: its amount into view, only
 * as far as needed, then further, either way, for its Served or She ate to lie under the finger that
 * answered, where `finger` was, never what is above (its variants) or below (its Remove, another entry).
 */
function answerScroll(row: HTMLElement, area: HTMLElement, finger: { top: number; bottom: number } | null): number {
  const served = row.querySelector('[data-amount]')?.getBoundingClientRect();
  const ate = row.querySelector('[data-ate]')?.getBoundingClientRect();
  if (!served) return 0;
  const nearest = nearestDelta(served, area.getBoundingClientRect());
  if (!finger || !ate) return nearest;
  const least = served.top - finger.top;
  const most = ate.bottom - finger.bottom;
  return least <= most ? Math.min(Math.max(nearest, least), most) : nearest;
}

/** The room a list leaves between its entries. */
const gapIn = (list: HTMLElement) => parseFloat(getComputedStyle(list).rowGap) || 0;

/** How far down `list` `el` starts; with none, where the list ends: what follows it on screen. */
function belowIn(list: HTMLElement, el: HTMLElement | null): number {
  const top = list.getBoundingClientRect().top;
  return (el ? el.getBoundingClientRect().top : list.getBoundingClientRect().bottom) - top;
}

/**
 * Brings what a pick or a header opened into view, only as far as needed, by scrolling the form's
 * scroll area alone. `focus`, when given, takes focus first without the browser's own scroll, which
 * would pan the page under the sheet on iOS; leaving the food field drops a phone's keyboard off it.
 */
function bringIntoView(el: HTMLElement, focus?: HTMLElement | null) {
  focus?.focus({ preventScroll: true });
  const area = el.closest<HTMLElement>(`.${styles.scrollArea}`);
  if (area) scrollIntoArea(el, area, 'nearest');
}

/**
 * Focuses `el`, focusable only while it holds focus: always focusable, a mousedown on the food list
 * inside it would take focus from the field first and close the list under the tap.
 */
function holdFocus(el: HTMLElement) {
  el.tabIndex = -1;
  el.addEventListener('blur', () => el.removeAttribute('tabindex'), { once: true });
  el.focus({ preventScroll: true });
}

/** A row still asking is itself named for what it asks; a settled one opens under its header. */
const focusTargetOf = (row: HTMLElement) =>
  row.hasAttribute('data-open') ? row : row.querySelector<HTMLElement>('button[aria-expanded]');

/** Where focus lands on an entry of the meal's list: a row as above; a line or a question is its own group. */
const entryTargetOf = (entry: HTMLElement) => focusTargetOf(entry) ?? entry;

/** The entries of the meal's list as drawn, each its own element (see `data-entry`). */
const drawnEntries = (list: HTMLElement | null) =>
  [...(list?.children ?? [])].filter((el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute('data-entry'));

/** `keys` with `key` opened, or closed when it is open. */
function toggled(keys: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(keys);
  if (!next.delete(key)) next.add(key);
  return next;
}

/**
 * Each typed row's key, in order: where it stands (its food, or that food within the pack it was
 * asked apart from: see lineKey), which stays with it when another row is removed or a photo line
 * changes. A meal saved before a food could be added only once may hold it twice: the later row is
 * told apart by its rank.
 */
function rowKeys(rows: MealItem[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const key = keyOf(row);
    const rank = (seen.get(key) ?? 0) + 1;
    seen.set(key, rank);
    return rank === 1 ? key : `${key}#${rank}`;
  });
}

/** A first taste's advice, under its row's « First time » tag. */
const FIRST_TIME_ADVICE = 'Best in the morning, alone, then wait 3 days.';
/** The same, on a photo line, which has no tag to say it is a first time. */
const FIRST_TIME_LINE_ADVICE = 'First time: best in the morning, alone, then wait 3 days.';
/** A photo line's other new foods, which have no tag either: the advice is said once, elsewhere. */
const FIRST_TIME_LINE_TAG = 'First time.';

interface MealFieldsProps {
  mealSlot: MealSlot;
  onMealSlotChange: (slot: MealSlot) => void;
  items: MealItem[];
  onItemsChange: (items: MealItem[]) => void;
  foods: Food[];
  reaction: Reaction | undefined;
  onReactionChange: (reaction: Reaction | undefined) => void;
  /** Open questions from a dictation. Each one holds a slot of the meal until it is answered or removed. */
  questions: VoiceQuestion[];
  onAnswerQuestion: (id: string, answer: VoiceAnswer) => void;
  /** A pack's line was removed (its rows already gone, through onItemsChange): its questions are the form's to drop. */
  onPackRemoved: (packKey: string) => void;
  onVoiceDraft: (draft: VoiceDraft) => void;
  /** True while a dictation is recording or analysing: saving then would drop it. */
  /** `kind` is 'photo' while photos are analysed, absent for a dictation or typed text. */
  onVoiceBusyChange: (busy: boolean, kind?: 'photo') => void;
  /** Baby's age in whole months at the meal's date. Unknown without a birth date. */
  ageMonths?: number;
  /** `disabled`: the catalog is loading or could not be read, or the meal is saving. */
  voice: { allowSlotTime: boolean; formDay: string; formTime: string; disabled: boolean };
  /** A meal already eaten is being edited: a first taste's advice has nothing left to advise. */
  editing: boolean;
}

export function MealFields({
  mealSlot,
  onMealSlotChange,
  items,
  onItemsChange,
  foods,
  reaction,
  onReactionChange,
  questions,
  onAnswerQuestion,
  onPackRemoved,
  onVoiceDraft,
  onVoiceBusyChange,
  ageMonths,
  voice,
  editing,
}: MealFieldsProps) {
  const baseId = useId();
  /**
   * The open rows, by key (see rowKeys). A food picked opens alone: the thumb was on the list, the
   * rows it left are done with. A header opens or closes its own row only, and an answer keeps its
   * row open, never closing another: a card closing above would move the one under the thumb, and
   * on an iPhone take away the button being tapped when the field left first records its amount.
   */
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const rowEls = useRef(new Map<string, HTMLDivElement>());
  const foodsField = useRef<HTMLDivElement>(null);
  /** The meal's one list: typed rows, a photo's lines and open questions, in the order they came. */
  const listRef = useRef<HTMLDivElement>(null);
  /** The form's scroll area, the meal's list and its Foods field in it (the field is always drawn). */
  const scrollArea = () => foodsField.current?.closest<HTMLElement>(`.${styles.scrollArea}`) ?? null;
  /** What lay under the finger has moved: the meal takes no tap for a moment (see holdTaps). */
  const holdList = () => {
    const area = scrollArea();
    if (area) holdTaps(area);
  };
  /**
   * Where the entry a Remove took away stood in the list as drawn: its Remove went with it, so focus
   * goes on to what is now in its place, else the one before (a row's card while it still asks).
   * With nothing left: the Foods input at a keyboard, its list left closed; on a phone, whose
   * keyboard a field would raise over the form, the Foods field itself. Never the page.
   */
  const removedAt = useRef<number | null>(null);
  /**
   * The question an answer was tapped on, where it stood, and the entries drawn then: its button is
   * gone with the answer, so focus goes to the row it became, else to the same question or to what
   * took its place. Never the page. Where the form scrolls for it: see `justAnswered`.
   */
  const answered = useRef<{ entry: string; at: number; before: ReadonlySet<string> } | null>(null);
  useEffect(() => {
    const at = removedAt.current;
    const question = answered.current;
    removedAt.current = null;
    answered.current = null;
    const drawn = drawnEntries(listRef.current);
    if (question) {
      const became = drawn.find((el) => el.dataset.entry?.startsWith('row:') && !question.before.has(el.dataset.entry));
      const active = document.activeElement;
      if (active && active !== document.body) return;
      const same = drawn.find((el) => el.dataset.entry === question.entry);
      const next = became ?? same ?? drawn[question.at] ?? drawn[question.at - 1];
      if (next) entryTargetOf(next).focus({ preventScroll: true });
      return;
    }
    if (at === null) return;
    const next = drawn[at] ?? drawn[at - 1];
    if (next) {
      entryTargetOf(next).focus({ preventScroll: true });
      return;
    }
    const field = foodsField.current;
    const input = touchScreen() ? null : field?.querySelector<HTMLElement>('[role="combobox"]');
    if (input) focusQuietly(input);
    else if (field) holdFocus(field);
  }, [items, questions]);
  /** Where an entry stands in the list as drawn, before an answer changes it. */
  const drawnAt = (entry: string) => drawnEntries(listRef.current).findIndex((el) => el.dataset.entry === entry);
  /**
   * The places of the entries just removed, each kept blank before the entry that followed it
   * (`before`, null at the end), while the list holds the `count` entries left then: see keepPlaces.
   * `label`: what went there; null where nothing went, room an answer made (see `justAnswered`).
   */
  const [kept, setKept] = useState<{ places: KeptPlace[]; count: number } | null>(null);
  /**
   * A removal slid something under the finger for a second tap to take, the hold long past: what
   * followed slid up (the next line's Remove in the same corner, a unit switch), or, scrolled near
   * the end of the form, the browser clamped the scroll and what lay above slid down (another
   * Remove, a header, the meal's slot). The places of what went are kept instead, blank, so nothing
   * on screen moves, until scrolled out of view below (see the effect under) or the list changes
   * again (a food added, an answer), which moves it anyway. Blank but for what went: a sheet emptied
   * under the finger would read as the meal lost. `gone`: every entry the removal takes, with what
   * to call it (a jar's line takes its chicken's row and its questions); entries gone side by side,
   * and a place still kept beside them, are one place.
   */
  function keepPlaces(gone: ReadonlyMap<string, string>) {
    const list = listRef.current;
    if (!list) return;
    const places: KeptPlace[] = [];
    let run = null as { top: number; bottom: number; labels: (string | null)[] } | null;
    let removed = 0;
    for (const el of list.children) {
      if (!(el instanceof HTMLElement)) continue;
      const key = el.dataset.entry;
      const goes = key !== undefined && gone.has(key);
      const still = el.dataset.kept !== undefined ? kept?.places[Number(el.dataset.kept)] : undefined;
      if (goes || still) {
        if (goes) removed++;
        const box = el.getBoundingClientRect();
        const label = goes ? gone.get(key)! : still!.label;
        if (run) {
          run.bottom = box.bottom;
          run.labels.push(label);
        } else run = { top: box.top, bottom: box.bottom, labels: [label] };
        continue;
      }
      if (run) places.push({ before: key ?? null, height: run.bottom - run.top, label: said(run.labels) });
      run = null;
    }
    if (run) places.push({ before: null, height: run.bottom - run.top, label: said(run.labels) });
    // Nothing drawn (no layout): nothing to keep, and a place kept for an earlier removal is never drawn again.
    if (removed === 0 || places.every((place) => place.height <= 0)) {
      setKept(null);
      return;
    }
    setKept({ places, count: drawnEntries(list).length - removed });
  }
  useEffect(() => {
    const area = scrollArea();
    if (!kept || !area) return;
    // Out of view below, taking the places away moves nothing on screen; in view or above, it would.
    const release = () => {
      const place = listRef.current?.querySelector('[data-kept]');
      if (!place || place.getBoundingClientRect().top >= area.getBoundingClientRect().bottom) setKept(null);
    };
    area.addEventListener('scroll', release, { passive: true });
    return () => area.removeEventListener('scroll', release);
  }, [kept]);
  /**
   * The entries on screen as a draft lands: once it is in, the first one it added that asks is
   * brought into view. A draft lands under what is there, often below the fold, and Save only says
   * how many are left to answer.
   */
  const landed = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const before = landed.current;
    landed.current = null;
    const area = scrollArea();
    if (!before || !area) return;
    const added = drawnEntries(listRef.current).find((el) => el.hasAttribute('data-open') && !before.has(el.dataset.entry ?? ''));
    if (added) scrollIntoArea(added, area, 'nearest');
  }, [items, questions]);
  /**
   * The row a pick or a header just opened, to bring into view once drawn; never one an answer kept
   * open. `ring`: a food picked that was already in the meal, maybe in view already, where a scroll
   * alone would show nothing.
   */
  const reveal = useRef<{ key: string; focus: boolean; ring: boolean } | null>(null);
  /**
   * The cards a header tap just opened, which take no tap for SETTLE_MS (see the stylesheet's
   * .item[data-settling]): a bar near the top, which nothing scrolls, would be closed again by the
   * second tap of a double tap. What a scroll moves is held with the whole form (holdTaps). The
   * keyboard, which nothing moves under, is never held.
   */
  const [settling, setSettling] = useState<ReadonlySet<string>>(() => new Set());
  const settleTimers = useRef(new Map<string, number>());
  useEffect(() => {
    const timers = settleTimers.current;
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);
  function settle(key: string) {
    setSettling((keys) => new Set(keys).add(key));
    window.clearTimeout(settleTimers.current.get(key));
    settleTimers.current.set(key, window.setTimeout(() => {
      settleTimers.current.delete(key);
      setSettling((keys) => {
        const next = new Set(keys);
        next.delete(key);
        return next;
      });
    }, SETTLE_MS));
  }
  useEffect(() => {
    const opened = reveal.current;
    reveal.current = null;
    const row = opened && rowEls.current.get(opened.key);
    if (!row) return;
    bringIntoView(row, opened.focus ? focusTargetOf(row) : null);
    if (opened.ring) ring(row);
  }, [openKeys]);
  // The reaction is drafted locally and mirrored up on every change, so the
  // block stays interactive regardless of when the parent re-renders.
  const [draft, setDraft] = useState<Reaction | undefined>(reaction);

  // A reaction after a multi-food meal does not identify the culprit, so every
  // novel food in the meal is always suspected. The user can widen this set,
  // never narrow it.
  const foodById = useMemo(() => new Map(foods.map((food) => [food.id, food])), [foods]);
  const mandatorySuspects = useMemo(() => novelFoodIds(items), [items]);
  const suspectedFoodIds = useMemo(
    () => [...new Set([...mandatorySuspects, ...(draft?.suspectedFoodIds ?? [])])],
    [mandatorySuspects, draft],
  );

  const isSystemic = (draft?.symptoms ?? []).some((s) => SYSTEMIC_SYMPTOMS.includes(s));
  // A food, not a row: a jar's chicken and chicken eaten on its own are one food to suspect.
  const widenable = items.filter((item, i) => !mandatorySuspects.includes(item.foodId)
    && items.findIndex((other) => other.foodId === item.foodId) === i);

  // Reserved space keeps the sticky Save bar from ever covering this alert
  // (see EventModal.module.css); this scrolls it into view too, so a parent
  // who has already scrolled past this point isn't left to find it by luck.
  const emergencyNoteRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const note = emergencyNoteRef.current;
    const area = note?.closest<HTMLElement>(`.${styles.scrollArea}`);
    if (isSystemic && note && area) scrollIntoArea(note, area, 'nearest');
  }, [isSystemic]);

  // Rows and open questions share the meal's 12 slots: a dictation never fills more than is
  // left, and the Foods input stops early enough for every question to still become a row.
  const freeSlots = MAX_MEAL_ITEMS - questions.length;
  // A photo's rows are drawn as lines with chips: they are not rows typed in, nor rows to edit.
  const typedItems = items.filter((item) => !item.scale);
  const typedKeys = rowKeys(typedItems);
  // How many rows each food has: part of a row's React key, so a food held twice draws both rows
  // anew when one goes. Keyed by rank alone, the row left would take the removed one's field.
  const rowsOf = new Map<string, number>();
  for (const row of typedItems) rowsOf.set(keyOf(row), (rowsOf.get(keyOf(row)) ?? 0) + 1);
  // The foods eaten on their own: what Foods adds to, or brings up. A pack's food asked apart is the
  // pack's: chicken picked in Foods is another row beside the jar's.
  const ownItems = typedItems.filter((item) => !item.partOf);
  const lineItems = items.filter((item) => item.scale);
  // In the meal as a photo's own line: picked, the food is gone to, never added beside it to count
  // twice. A pack's food is the pack's: a carrot eaten alone is another.
  const elsewhere = lineItems.flatMap((item) => (item.scale?.pack ? [] : [item.foodId]));
  const stage = ageMonths === undefined ? null : stageAtMonths(ageMonths);
  const voiceContext = {
    existingFoodIds: items.map(keyOf),
    capacity: freeSlots - items.length,
    allowSlotTime: voice.allowSlotTime,
    formDay: voice.formDay,
    formTime: voice.formTime,
    ...(stage ? { stage } : {}),
  };

  const entries = mealEntries(items, questions);
  /**
   * The food under which to say what to do with a food she has never had: only while the meal is
   * still to be given, and once, under the first new food as drawn. Under every one it would
   * repeat, and its « alone » would contradict the others.
   */
  const advised = editing ? undefined : entries
    .flatMap((entry) => (entry.kind === 'row' ? [entry.item] : entry.kind === 'line' ? entry.line.rows : []))
    .find((item) => item.firstTry === true);

  function patchItem(index: number, patch: Partial<MealItem>) {
    // A key set to undefined means "remove it": an item never holds `key: undefined`.
    const merged = Object.fromEntries(
      Object.entries({ ...items[index], ...patch }).filter(([, value]) => value !== undefined),
    ) as unknown as MealItem;
    onItemsChange(items.map((item, i) => (i === index ? merged : item)));
  }

  /**
   * Takes a typed row out, and its key alone from the open rows, the others staying open on their own
   * rows (a food held twice is keyed by rank, which a removal can change). A removed key would
   * otherwise linger and open the next row of its food, a dictated one, unasked.
   */
  function removeRow(row: number) {
    // What lay under the card slides up under the finger (a question's « Something else », a
    // bar's header): the meal takes no tap for a moment, as after every removal.
    holdList();
    keepPlaces(new Map([[`row:${typedKeys[row]}`, typedItems[row].name]]));
    const removed = typedItems[row];
    const keptKeys = typedKeys.filter((_, i) => i !== row);
    const nextKeys = rowKeys(typedItems.filter((_, i) => i !== row));
    setOpenKeys((open) => new Set(keptKeys.flatMap((key, i) => (open.has(key) ? [nextKeys[i]] : []))));
    removedAt.current = drawnAt(`row:${typedKeys[row]}`);
    onItemsChange(items.filter((item) => item !== removed));
  }

  /**
   * Another of a row's variants, in place (swapChoice). Its food is its key: the key moves with it,
   * so the card stays open. Its amount may be asked again under the finger: the meal is held. Its
   * variants stay where they were (see `swapped`).
   */
  function swapRow(item: MealItem, choice: FoodChoice) {
    holdList();
    const next = items.map((i) => (i === item ? swapChoice(item, choice) : i));
    const nextKeys = rowKeys(next.filter((i) => !i.scale));
    const at = typedItems.indexOf(item);
    const group = rowEls.current.get(typedKeys[at])?.querySelector<HTMLElement>('[data-variants]');
    if (group) swapped.current = { key: nextKeys[at], top: group.getBoundingClientRect().top };
    setOpenKeys((open) => new Set(typedKeys.flatMap((key, i) => (open.has(key) ? [nextKeys[i]] : []))));
    onItemsChange(next);
  }
  /**
   * The variants of the row a swap changed, where they were on screen. A header above them may change
   * height with the food (« Chicken thigh, skinless, boiled » wraps at 320 px where « Chicken mince,
   * cooked » did not; « First time », « not in your list »): they would move under the finger, for a
   * second tap to swap again. The form scrolls them back where they were, before the swap is drawn.
   */
  const swapped = useRef<{ key: string; top: number } | null>(null);
  useLayoutEffect(() => {
    const was = swapped.current;
    swapped.current = null;
    const group = was && rowEls.current.get(was.key)?.querySelector<HTMLElement>('[data-variants]');
    const area = scrollArea();
    if (!was || !group || !area) return;
    const moved = group.getBoundingClientRect().top - was.top;
    if (moved !== 0) area.scrollTop += moved;
  }, [items]);
  /**
   * A question just answered, as it was when tapped: the entry that followed its card and how far
   * down the list it stood (`below`; with none, the list's height), the entries drawn then, and the
   * answer tapped, where it was on screen: the finger. A second tap there, past the hold, may only
   * change the amount being given, never the food, nor take another entry.
   *
   * A card that shrinks as it becomes its row (the jar's chicken, a bar once picked; an amount said)
   * let what followed slide up under the finger: the banana's amount, its Remove. What it freed is
   * kept, blank, by the same rules as a removal's place (keepPlaces): nothing went.
   *
   * A row that still asks how much is taller than its question: its amount, often below the fold, is
   * brought into view, only as far as needed, and further if that left the finger on its variants
   * (« Something else » changes the food) or past its She ate, onto its Remove or another entry: its
   * Served or She ate comes under the finger. At once, before it is drawn: a smooth scroll still
   * running past the hold carried what lies between under the finger. Where the form ends too soon to
   * scroll that far, room is kept at its end, blank.
   */
  const justAnswered = useRef<{
    next: string | null; below: number; before: ReadonlySet<string>; finger: { top: number; bottom: number } | null;
  } | null>(null);
  /** Where the form scrolls once the room an answer made at its end is drawn. */
  const scrollOnceRoom = useRef<number | null>(null);
  useLayoutEffect(() => {
    const was = justAnswered.current;
    justAnswered.current = null;
    const list = listRef.current;
    if (!was || !list) return;
    const area = scrollArea();
    const drawn = drawnEntries(list);
    const places: KeptPlace[] = [];
    const next = was.next === null ? null : drawn.find((el) => el.dataset.entry === was.next);
    // A place drawn between two entries brings its own gap with it.
    const freed = next === undefined ? 0 : was.below - belowIn(list, next) - gapIn(list);
    if (freed > 0) places.push({ before: was.next, height: freed, label: null });
    const became = drawn.find((el) => el.dataset.entry?.startsWith('row:') && !was.before.has(el.dataset.entry) && el.hasAttribute('data-open'));
    const moved = became && area ? answerScroll(became, area, was.finger) : 0;
    const room = area ? area.scrollHeight - area.clientHeight - area.scrollTop : 0;
    if (moved > room) places.push({ before: null, height: Math.max(0, moved - room - gapIn(list)), label: null });
    if (places.length === 0) {
      if (area && moved !== 0) area.scrollTop += moved;
      return;
    }
    if (area && moved !== 0) scrollOnceRoom.current = area.scrollTop + moved;
    // Beside the places still drawn, for as long as the list holds what it holds now.
    const count = drawn.length;
    setKept((now) => ({ places: [...(now?.count === count ? now.places : []), ...places], count }));
  }, [items, questions]);
  useLayoutEffect(() => {
    const to = scrollOnceRoom.current;
    scrollOnceRoom.current = null;
    const area = scrollArea();
    if (to !== null && area) area.scrollTop = to;
  }, [kept]);

  function setReaction(next: Reaction | undefined) {
    setDraft(next);
    onReactionChange(next);
  }

  function patchReaction(patch: Partial<Reaction>) {
    setReaction({
      symptoms: [],
      severity: 'mild',
      ...draft,
      ...patch,
      suspectedFoodIds: [
        ...new Set([...mandatorySuspects, ...(patch.suspectedFoodIds ?? suspectedFoodIds)]),
      ],
    });
  }

  function toggleSymptom(symptom: ReactionSymptom) {
    const current = draft?.symptoms ?? [];
    patchReaction({
      symptoms: current.includes(symptom)
        ? current.filter((s) => s !== symptom)
        : [...current, symptom],
    });
  }

  /** A row typed in or answered: a bar, or open, a card (see the stylesheet's `.item`). */
  function typedRow(item: MealItem) {
    const row = typedItems.indexOf(item);
    const key = typedKeys[row];
    const index = items.indexOf(item);
    const hint = foodHint(seedById.get(item.foodId), ageMonths, item.firstTry === true);
    const hintId = `${baseId}-hint-${index}`;
    const tagId = `${baseId}-first-${index}`;
    const nameId = `${baseId}-name-${index}`;
    const servedId = `${baseId}-served-${index}`;
    const adviceId = `${baseId}-advice-${index}`;
    const heardId = `${baseId}-heard-${index}`;
    const variantsId = `${baseId}-variants-${index}`;
    const notInListId = `${baseId}-unlisted-${index}`;
    const partOfId = `${baseId}-part-${index}`;
    const summaryId = `${baseId}-summary-${index}`;
    const food = foodById.get(item.foodId);
    // A product read from its pack and not yet in the catalog: what its pack gives, to check before Save creates it.
    const facts = item.product && !food ? labelLines(item.product) : [];
    const factIds = facts.map((_, i) => `${baseId}-fact-${index}-${i}`);
    // Every other food in the meal: a variant already there is not offered again. A pack's food is
    // the pack's: an egg eaten alone is another, as for the Foods field.
    // Where each other row stands: a variant there already would be a second row of it (see lineKey).
    const taken = new Set(items.filter((i) => i !== item).map(keyOf));
    const isTaken = (choice: FoodChoice) => choice.foodId !== item.foodId && taken.has(lineKey(choice.foodId, undefined, item.partOf));
    const seed = seedById.get(item.foodId);
    // A name the model wrote, for a food the list does not have yet: created on Save. Said before the
    // amount is tapped, which confirms it.
    const notInList = item.heard !== undefined && !food && !seed;
    // A dictated food not saved yet has no catalog row: the noun its question was asked in.
    const pieceName = food?.pieceName ?? seed?.pieceName ?? item.pieceName;
    const unanswered = isUnanswered(item);
    // Every unit that fits the food (an egg is never poured), from the catalog, else the seed,
    // else a photo or pack product's own label; and always the row's own unit, so an old row shows it.
    const fitFood: AmountFood = {
      // A dictated new food: how the model said it is given, until the parent switches the unit.
      unit: food?.unit ?? seed?.unit ?? item.product?.unit ?? item.foodUnit,
      gramsPerPiece: food?.gramsPerPiece ?? seed?.gramsPerPiece ?? item.product?.gramsPerPiece ?? undefined,
      ...(seed ? { seed: true as const } : {}),
    };
    const units = fittingUnits(fitFood, item.unit);
    const gramsPerPiece = food?.gramsPerPiece ?? item.product?.gramsPerPiece ?? seed?.gramsPerPiece ?? item.pieceGrams;
    const weightKnown = food?.gramsPerPiece !== undefined || item.product?.gramsPerPiece != null;
    const askWeight = item.unit === 'piece' && !seed && !weightKnown;
    const asking = item.unitOpen === true || item.amountOpen === true;
    // A row never given an amount shows no placeholder: refused, only the acceptance; not sure, says so.
    const summary = [
      unanswered ? 'how much?' : asking && !item.amountUnknown ? undefined
        // A food of a jar, confirmed: how much of it the jar held is not known, and said so (its jar
        // is said on its own line, above).
        : item.partOf && item.amountUnknown ? 'amount not known' : formatAmount(item, pieceName),
      item.remembered && !unanswered ? 'same as last time' : undefined,
      item.acceptance ? ACCEPTANCE_LABELS[item.acceptance] : undefined,
    ].filter((part) => part !== undefined).join(' · ');
    const expanded = openKeys.has(key);
    // The advice is the row's first hint line, under a bar as on a card: a row born of a
    // dictation's or a photo's answer lands closed. The tag sits inside the header, whose label
    // (its name) would leave it unsaid: said with the header, then the advice and the hint.
    const advice = item === advised;
    const describedBy = [
      item.firstTry ? tagId : null,
      item.heard && (unanswered || expanded) ? heardId : null,
      advice ? adviceId : null,
      hint ? hintId : null,
      ...(unanswered || expanded ? factIds : []),
    ].filter((id) => id !== null).join(' ');
    // The header is labelled by its name alone (« Edit Kabocha »): what it shows beside the name is
    // told first, « amount not known » included. The card still asking is named for it already.
    const headerDescribedBy = [notInList ? notInListId : null, item.partOf ? partOfId : null, summaryId, describedBy]
      .filter((id) => id).join(' ');
    // An answer keeps its row open, a row still asking included: what she ate is the next thing
    // to say, and a row closing under the thumb hides it. It scrolls nothing. Any tap on the row is
    // the parent's: a refusal only heard is theirs once they tap, and what they say she ate is no
    // longer what a refused pack would give back.
    const answer = (patch: Partial<MealItem>) => {
      patchItem(index, { ...patch, refusalHeard: undefined, ...('acceptance' in patch ? { ownAcceptance: undefined } : {}) });
      if (!expanded) setOpenKeys((open) => new Set(open).add(key));
    };
    const isOpen = unanswered || expanded;
    const hints = (
      <>
        {advice && <p id={adviceId} className={styles.foodHint}>{FIRST_TIME_ADVICE}</p>}
        {hint && <p id={hintId} className={styles.foodHint}>{hint}</p>}
      </>
    );
    const weight = askWeight && (
      <PieceWeightField
        id={`${baseId}-weight-${index}`}
        {...(item.pieceGrams !== undefined ? { initial: item.pieceGrams } : {})}
        onWeight={(pieceGrams) => patchItem(index, { pieceGrams })}
      />
    );
    return (
      // An open row is a card: dashed while it still asks how much and blocks Save, as a
      // dictation question; solid while a settled row is edited. A closed settled row is a bar.
      <div
        // Its place in the list when it has one: a variant swapped in keeps the card, and the focus on it.
        key={item.seq !== undefined ? `seq:${item.seq}` : `${key}/${rowsOf.get(keyOf(item))}`}
        data-entry={`row:${key}`}
        ref={(el) => {
          if (el) rowEls.current.set(key, el);
          else rowEls.current.delete(key);
        }}
        className={styles.item}
        data-state={unanswered ? 'ask' : expanded ? 'edit' : undefined}
        data-settling={settling.has(key) || undefined}
        // Still asking: where a tap on the waiting Save or a pick brings focus (see EventModal),
        // named for what it asks.
        data-open={unanswered || undefined}
        tabIndex={unanswered ? -1 : undefined}
        role={unanswered ? 'group' : undefined}
        aria-label={unanswered ? `${item.name}${notInList ? ', not in your list' : ''}, how much?` : undefined}
        aria-describedby={unanswered && describedBy ? describedBy : undefined}
      >
        <button
          type="button"
          className={styles.itemToggle}
          aria-describedby={headerDescribedBy}
          aria-label={`Edit ${item.name}`}
          // Still asking, its panel shows whatever its header says: open, with nothing to close.
          aria-expanded={expanded || unanswered}
          onClick={() => {
            if (unanswered) return;
            if (!expanded) {
              reveal.current = { key, focus: false, ring: false };
              settle(key);
            }
            setOpenKeys((open) => toggled(open, key));
          }}
        >
          <span className={styles.itemName}>
            <span id={nameId}>{item.name}</span>
            {notInList && <span id={notInListId} className={styles.notInList}><span aria-hidden="true">· </span>not in your list</span>}
            {item.firstTry && <span id={tagId} className={styles.firstTimeTag}>First time</span>}
          </span>
          {/* Its own line, whatever the amount: the header keeps its height as an amount is given. */}
          {item.partOf && <span id={partOfId} className={styles.partOf}>part of {item.partOf.name}</span>}
          <span id={summaryId} className={styles.itemAmount}>
            {summary}
          </span>
        </button>

        {/* A jar's food was read on its label, never heard. */}
        {isOpen && item.heard && <p id={heardId} className={styles.heard}>{item.partOf ? 'on the label' : 'heard'} « {item.heard} »</p>}
        {/* Closed, a bar says what to know before the next meal under its header. */}
        {!isOpen && hints}
        {!isOpen && weight}

        {/* One panel: a row that settles while open keeps its picker, and the field its focus. The food
            first, then how much and what she ate, then the advice: the amount right under the food
            picked, and the advice a swap changes below the variants, never moving them. */}
        {isOpen && (
          <div className={styles.itemPanel}>
            {item.choices && (
              <div className={styles.field} role="group" aria-labelledby={variantsId} data-variants>
                <span id={variantsId} className={styles.label}>Which one</span>
                <div className={styles.variants}>
                  {item.choices.map((choice, i) => (
                    <button
                      key={choice.foodId}
                      type="button"
                      className={styles.variant}
                      aria-pressed={choice.foodId === item.foodId}
                      disabled={isTaken(choice)}
                      aria-describedby={isTaken(choice) ? `${variantsId}-taken-${i}` : undefined}
                      onClick={() => choice.foodId !== item.foodId && swapRow(item, choice)}
                    >
                      {choice.label}
                    </button>
                  ))}
                </div>
                {/* Dimmed alone, a variant reads as broken: why it is not offered, on screen and with it. */}
                {item.choices.map((choice, i) => isTaken(choice) && (
                  <p key={choice.foodId} id={`${variantsId}-taken-${i}`} className={styles.variantNote}>
                    {choice.label}: already in this meal
                  </p>
                ))}
              </div>
            )}
            {facts.length > 0 && <ProductFacts facts={facts} ids={factIds} />}
            {weight}
            {/* Served, then what she ate of it: a count is the two together, never the amount alone.
                data-amount, data-ate: what a pick that still asks how much brings into view, and under the finger (see `justAnswered`). */}
            <div className={styles.field} data-amount>
              <span id={servedId} className={styles.label}>Served</span>
              <AmountPicker
                name={item.name}
                // Heard as seen: « Kabocha Served ».
                labelledBy={`${nameId} ${servedId}`}
                unit={item.unitOpen ? null : item.unit}
                quantity={asking || item.amountUnknown ? null : item.quantity}
                units={units}
                {...(gramsPerPiece !== undefined ? { gramsPerPiece } : {})}
                {...(pieceName ? { pieceName } : {})}
                onAmount={(quantity) => answer({ quantity, amountOpen: undefined, remembered: undefined, amountUnknown: undefined })}
                // The parent's unit overrides the one the model gave: it is never taught to the food after this.
                onUnit={(unit) => answer({
                  unit, quantity: 0, amountOpen: true, unitOpen: undefined, remembered: undefined, foodUnit: undefined, pieceName: undefined,
                })}
                // The unit stays asked when unknown: its placeholder is never saved as the food's unit.
                onNotSure={() => answer({ quantity: 0, amountUnknown: true, amountOpen: undefined, remembered: undefined })}
              />
            </div>
            <div className={styles.field} role="group" aria-labelledby={`${baseId}-acc-${index}`} data-ate>
              <span id={`${baseId}-acc-${index}`} className={styles.label}>She ate</span>
              {/* Nothing chosen is "not recorded", as an old row may be. A tap never clears an answer:
                  a double tap, or a second one to make sure, would silently record nothing. */}
              <SegmentedControl<Acceptance | 'none'>
                fill
                options={ACCEPTANCES}
                value={item.acceptance ?? 'none'}
                onChange={(next) => answer({ acceptance: next as Acceptance })}
                labels={ACCEPTANCE_SHORT}
              />
            </div>
            {hints}
            {/* The card's last row, after the answers: never where its header was, which a second
                tap of a double tap on a bar would land on. A closed bar has none: a tap opens it. */}
            <button type="button" className={styles.itemRemove} aria-label={`Remove ${item.name}`} onClick={() => removeRow(row)}>
              Remove
            </button>
          </div>
        )}
      </div>
    );
  }

  /** An entry's key in the list as drawn: its `data-entry`. */
  function entryKeyOf(entry: MealEntry): string {
    if (entry.kind === 'row') return `row:${typedKeys[typedItems.indexOf(entry.item)]}`;
    return entry.kind === 'line' ? `line:${entry.line.id}` : `q:${entry.question.id}`;
  }

  /** One entry of the meal's list: a typed row, a photo's line, or an open question. */
  function drawnEntry(entry: MealEntry) {
    if (entry.kind === 'row') return typedRow(entry.item);
    if (entry.kind === 'line') {
      const { line } = entry;
      return (
        <PhotoLineCard
          key={`line:${line.id}`}
          entry={`line:${line.id}`}
          line={line}
          items={items}
          // The same advice as a typed row's, first, said in full: a line has no tag. Every other new food
          // on a line still says it is one, where a typed row has its tag.
          hintOf={(item) => [
            item === advised ? FIRST_TIME_LINE_ADVICE : item.firstTry && !editing ? FIRST_TIME_LINE_TAG : null,
            foodHint(seedById.get(item.foodId), ageMonths, item.firstTry === true),
          ].filter((part) => part !== null).join(' ') || null}
          pieceNameOf={(foodId) => foodById.get(foodId)?.pieceName ?? seedById.get(foodId)?.pieceName}
          gramsPerPieceOf={(foodId) => foodById.get(foodId)?.gramsPerPiece ?? seedById.get(foodId)?.gramsPerPiece}
          asked={questions}
          onChange={onItemsChange}
          onRemoved={() => {
            // The next entry slides up, its own Remove in the same corner, under the finger.
            holdList();
            const pack = line.rows[0].scale?.pack;
            // The line, its pack's foods picked apart (their rows) and its questions: all go (removeLine).
            keepPlaces(new Map([
              [`line:${line.id}`, pack?.name ?? line.rows[0].name],
              ...entries.flatMap((e): [string, string][] => (
                (e.kind === 'row' && pack && e.item.partOf?.key === pack.key) ? [[entryKeyOf(e), e.item.name]]
                  : (e.kind === 'question' && pack && e.question.pack?.key === pack.key) ? [[entryKeyOf(e), `« ${e.question.heard} »`]]
                    : [])),
            ]));
            removedAt.current = drawnAt(`line:${line.id}`);
            if (pack) onPackRemoved(pack.key);
          }}
        />
      );
    }
    const { question } = entry;
    return (
      <VoiceQuestionCard
        key={`q:${question.id}`}
        entry={`q:${question.id}`}
        question={question}
        packRefused={isRefusedPack(question.pack, items)}
        onAnswer={(answer) => {
          // Its card becomes a row, or goes: what lies under the finger changes, so the meal
          // takes no tap for a moment, whatever the answer.
          holdList();
          const at = drawnAt(`q:${question.id}`);
          const list = listRef.current;
          const drawn = drawnEntries(list);
          const card = drawn.find((el) => el.dataset.entry === `q:${question.id}`);
          const next = drawn.find((el) => card && card.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) ?? null;
          // The answer tapped: where the finger is.
          const chip = answer.type === 'food' ? [...(card?.querySelectorAll('button') ?? [])].find((b) => b.textContent === answer.choice.label) : undefined;
          if (answer.type !== 'remove' && list) {
            justAnswered.current = {
              next: next?.dataset.entry ?? null,
              below: belowIn(list, next),
              before: new Set(drawn.map((el) => el.dataset.entry ?? '')),
              finger: chip?.getBoundingClientRect() ?? null,
            };
          }
          if (answer.type === 'remove') {
            removedAt.current = at;
            keepPlaces(new Map([[`q:${question.id}`, `« ${question.heard} »`]]));
          } else answered.current = { entry: `q:${question.id}`, at, before: new Set(drawnEntries(listRef.current).map((el) => el.dataset.entry ?? '')) };
          // The row a food picked becomes (a typed row, keyed where it stands) opens where the card
          // was while it still asks how much: its amount is the next thing to say. With nothing
          // left to answer (an amount said, a pack's food), it is a bar, its header focused.
          const became = answer.type === 'food' ? answerQuestion(question, answer).done : undefined;
          if (became && !became.scale && isUnanswered(became)) setOpenKeys((open) => new Set(open).add(keyOf(became)));
          onAnswerQuestion(question.id, answer);
        }}
      />
    );
  }

  // Each before the entry that followed what went (see keepPlaces), at the end when none did; gone
  // once the list has changed again.
  const keeping = kept !== null && kept.count === entries.length;
  const keys = entries.map(entryKeyOf);
  const placesBefore = (before: string | null) => (!keeping ? [] : kept.places.flatMap((place, i) => (
    (place.before === before || (before === null && (place.before === null || !keys.includes(place.before)))) ? [
      <div key={`kept:${i}`} data-kept={i} className={styles.kept} style={{ height: place.height }}>
        {place.label !== null && <p className={styles.keptNote}>{place.label} removed</p>}
      </div>,
    ] : [])));

  return (
    <>
      <div className={styles.field}>
        <label className={styles.label}>Meal</label>
        <SegmentedControl
          fill
          options={MEAL_SLOTS}
          value={mealSlot}
          onChange={onMealSlotChange}
          labels={MEAL_SLOT_LABELS}
        />
      </div>

      <div ref={foodsField} className={`${styles.field} ${styles.foodsField}`}>
        <div className={styles.foodsHeader}>
          <label className={styles.label}>Foods</label>
          <VoiceMealInput
            foods={foods}
            disabled={voice.disabled}
            context={voiceContext}
            onDraft={(draft) => {
              landed.current = new Set(drawnEntries(listRef.current).map((el) => el.dataset.entry ?? ''));
              onVoiceDraft(draft);
            }}
            onBusyChange={onVoiceBusyChange}
          />
        </div>
        <FoodTagInput
          items={ownItems}
          elsewhere={elsewhere}
          // The food added goes last: the meal keeps its order, a photo's lines included.
          onChange={(next) => onItemsChange([...items, ...next.slice(ownItems.length)])}
          onPick={(foodId, moveOn) => {
            // The list closes over the meal and the form goes to the food: whatever lies under the
            // finger now, a neighbour's row included, takes no tap for a moment.
            holdList();
            if (!typedKeys.includes(foodId) && elsewhere.includes(foodId)) {
              const there = [...(foodsField.current?.parentElement?.querySelectorAll<HTMLElement>('[data-food]') ?? [])]
                .find((el) => el.dataset.food === foodId);
              if (there) {
                bringIntoView(there, moveOn ? there : null);
                ring(there);
              }
              return;
            }
            // A food eaten on its own is keyed by its food (the first of its rows), added now or
            // already there; a new set, so one already open is brought back into view too.
            reveal.current = { key: foodId, focus: moveOn, ring: typedKeys.includes(foodId) };
            setOpenKeys(new Set([foodId]));
          }}
          foods={foods}
          maxItems={freeSlots - (items.length - ownItems.length)}
        />
      </div>

      {/* What the ≈ of a photo's estimates means, once, above the list that shows them. */}
      {items.some((item) => item.scale?.estimated) && <p className={styles.linesLegend}>{LINES_LEGEND}</p>}

      {(entries.length > 0 || keeping) && (
        <div ref={listRef} className={styles.itemList}>
          {entries.map((entry, i) => [...placesBefore(keys[i]), drawnEntry(entry)])}
          {placesBefore(null)}
        </div>
      )}

      {!draft ? (
        <button
          type="button"
          className={styles.disclosureBtn}
          onClick={() => patchReaction({})}
        >
          Log a reaction
        </button>
      ) : (
        <fieldset className={styles.reactionBlock}>
          <legend className={styles.label}>Reaction</legend>

          <div className={styles.chipGrid}>
            {SYMPTOMS.map((symptom) => {
              const active = (draft.symptoms ?? []).includes(symptom);
              return (
                <button
                  key={symptom}
                  type="button"
                  className={`${styles.chipBtn} ${active ? styles.chipBtnActive : ''}`}
                  aria-pressed={active}
                  onClick={() => toggleSymptom(symptom)}
                >
                  {SYMPTOM_LABELS[symptom]}
                </button>
              );
            })}
          </div>

          {isSystemic && (
            <p ref={emergencyNoteRef} role="alert" className={styles.emergencyNote}>
              {EMERGENCY_REMINDER}
            </p>
          )}

          <div className={styles.field}>
            <label className={styles.label}>Severity</label>
            <SegmentedControl
              options={SEVERITIES}
              value={draft.severity}
              onChange={(severity) => patchReaction({ severity })}
              labels={SEVERITY_LABELS}
            />
          </div>

          {suspectedFoodIds.length > 0 && (
            <p className={styles.suspectNote}>
              Every new food in this meal stays suspected — a reaction cannot tell them apart.
            </p>
          )}

          {widenable.length > 0 && (
            <div className={styles.field}>
              <label className={styles.label}>Also suspect</label>
              <div className={styles.chipGrid}>
                {widenable.map((item) => {
                  const active = suspectedFoodIds.includes(item.foodId);
                  return (
                    <button
                      key={item.foodId}
                      type="button"
                      className={`${styles.chipBtn} ${active ? styles.chipBtnActive : ''}`}
                      aria-pressed={active}
                      onClick={() =>
                        patchReaction({
                          suspectedFoodIds: active
                            ? suspectedFoodIds.filter((id) => id !== item.foodId)
                            : [...suspectedFoodIds, item.foodId],
                        })
                      }
                    >
                      {item.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <button
            type="button"
            className={styles.disclosureBtn}
            onClick={() => setReaction(undefined)}
          >
            No reaction after all
          </button>
        </fieldset>
      )}
    </>
  );
}
