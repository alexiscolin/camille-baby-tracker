import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FoodTagInput } from '../FoodTagInput';
import { SegmentedControl } from '../SegmentedControl';
import { AmountPicker } from '../AmountPicker';
import { VoiceMealInput } from '../VoiceMealInput';
import { VoiceQuestionList } from '../VoiceQuestionList';
import { PhotoLines } from './PhotoLines';
import { FOOD_SEED } from '../../data/food-seed';
import { foodHint } from '../../utils/food-hint';
import { novelFoodIds } from '../../utils/food-status';
import { fittingUnits, type AmountFood } from '../../utils/voice-meal-amount';
import { formatAmount, parseQuantity } from '../../utils/amount-format';
import { isUnanswered } from '../../utils/natural-unit';
import { MAX_PIECE_GRAMS, MIN_PIECE_GRAMS } from '../../utils/product-label';
import { stageAtMonths } from '../../utils/weaning-stage';
import { scrollBehavior } from '../../utils/reduced-motion';
import { lineKey } from '../../utils/photo-lines';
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
import type { VoiceAnswer, VoiceDraft, VoiceQuestion } from '../../types/voice-meal';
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

/**
 * Brings an open row into view in the form's scroll area, clear of the fade above Save (its
 * scroll-margin). « nearest » moves it only as far as needed, and aligns its top for a card taller
 * than the area, as an opened row always comes from below: its header was just tapped, or it was
 * just added under the input.
 */
function revealRow(row: HTMLElement | undefined) {
  row?.scrollIntoView?.({ block: 'nearest', behavior: scrollBehavior() });
}

/**
 * Each typed row's key, in order: its food, which stays with it when another row is removed or a
 * photo line changes. A meal saved before a food could be added only once may hold it twice: the
 * later row is told apart by its rank.
 */
function rowKeys(rows: MealItem[]): string[] {
  const seen = new Map<string, number>();
  return rows.map(({ foodId }) => {
    const rank = (seen.get(foodId) ?? 0) + 1;
    seen.set(foodId, rank);
    return rank === 1 ? foodId : `${foodId}#${rank}`;
  });
}

const NEW_FOOD_HINT = 'New food. Best in the morning, alone, then wait 3 days.';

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
  onVoiceDraft: (draft: VoiceDraft) => void;
  /** True while a dictation is recording or analysing: saving then would drop it. */
  /** `kind` is 'photo' while photos are analysed, absent for a dictation or typed text. */
  onVoiceBusyChange: (busy: boolean, kind?: 'photo') => void;
  /** Baby's age in whole months at the meal's date. Unknown without a birth date. */
  ageMonths?: number;
  /** `disabled`: the catalog is loading or the meal is saving. */
  voice: { allowSlotTime: boolean; formDay: string; formTime: string; disabled: boolean };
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
  onVoiceDraft,
  onVoiceBusyChange,
  ageMonths,
  voice,
}: MealFieldsProps) {
  const baseId = useId();
  /** The open row, by its key (see rowKeys). One at a time; an answer never closes it, only its header or another row. */
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const rowEls = useRef(new Map<string, HTMLDivElement>());
  useEffect(() => {
    if (expandedKey !== null) revealRow(rowEls.current.get(expandedKey));
  }, [expandedKey]);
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

  const hasNewFood = items.some((item) => item.firstTry);
  const isSystemic = (draft?.symptoms ?? []).some((s) => SYSTEMIC_SYMPTOMS.includes(s));
  const widenable = items.filter((item) => !mandatorySuspects.includes(item.foodId));

  // Reserved space keeps the sticky Save bar from ever covering this alert
  // (see EventModal.module.css); this scrolls it into view too, so a parent
  // who has already scrolled past this point isn't left to find it by luck.
  const emergencyNoteRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (isSystemic) emergencyNoteRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [isSystemic]);

  // Rows and open questions share the meal's 12 slots: a dictation never fills more than is
  // left, and the Foods input stops early enough for every question to still become a row.
  const freeSlots = MAX_MEAL_ITEMS - questions.length;
  // A photo's rows are drawn as lines with chips: they are neither chips of the input nor rows to edit.
  const typedItems = items.filter((item) => !item.scale);
  const typedKeys = rowKeys(typedItems);
  const lineItems = items.filter((item) => item.scale);
  const stage = ageMonths === undefined ? null : stageAtMonths(ageMonths);
  const voiceContext = {
    existingFoodIds: [
      ...items.map((item) => lineKey(item.foodId, item.scale)),
      ...questions.flatMap((q) => (q.food ? [q.food.foodId] : [])),
    ],
    capacity: freeSlots - items.length,
    allowSlotTime: voice.allowSlotTime,
    formDay: voice.formDay,
    formTime: voice.formTime,
    ...(stage ? { stage } : {}),
  };

  function patchItem(index: number, patch: Partial<MealItem>) {
    // A key set to undefined means "remove it": an item never holds `key: undefined`.
    const merged = Object.fromEntries(
      Object.entries({ ...items[index], ...patch }).filter(([, value]) => value !== undefined),
    ) as unknown as MealItem;
    onItemsChange(items.map((item, i) => (i === index ? merged : item)));
  }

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

      <div className={styles.field}>
        <div className={styles.foodsHeader}>
          <label className={styles.label}>Foods</label>
          <VoiceMealInput
            foods={foods}
            disabled={voice.disabled}
            context={voiceContext}
            onDraft={onVoiceDraft}
            onBusyChange={onVoiceBusyChange}
          />
        </div>
        <FoodTagInput
          items={typedItems}
          onChange={(next) => {
            // A removal closes the open row: the removed one's key would otherwise linger and open
            // the next row of its food (a dictated one) unasked.
            if (next.length < typedItems.length) setExpandedKey(null);
            onItemsChange([...next, ...lineItems]);
          }}
          // A typed row's key is its food (the first of its rows): the food picked opens, and when it
          // is already the open one, the parent may have scrolled away from it.
          onPick={(foodId) => (foodId === expandedKey ? revealRow(rowEls.current.get(foodId)) : setExpandedKey(foodId))}
          foods={foods}
          maxItems={freeSlots - lineItems.length}
        />
      </div>

      {hasNewFood && <p className={styles.newFoodHint}>{NEW_FOOD_HINT}</p>}

      {typedItems.length > 0 && (
        <div className={styles.itemList}>
          {typedItems.map((item, row) => {
            const key = typedKeys[row];
            const index = items.indexOf(item);
            const hint = foodHint(seedById.get(item.foodId), ageMonths, item.firstTry === true);
            const hintId = `${baseId}-hint-${index}`;
            const food = foodById.get(item.foodId);
            const seed = seedById.get(item.foodId);
            // A dictated food not saved yet has no catalog row: the noun its question was asked in.
            const pieceName = food?.pieceName ?? seed?.pieceName ?? item.pieceName;
            const unanswered = isUnanswered(item);
            // Every unit that fits the food (an egg is never poured), from the catalog, else the seed,
            // else a photo or pack product's own label; and always the row's own unit, so an old row shows it.
            const fitFood: AmountFood = {
              unit: food?.unit ?? seed?.unit ?? item.product?.unit,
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
              unanswered ? 'how much?' : asking && !item.amountUnknown ? undefined : formatAmount(item, pieceName),
              item.remembered && !unanswered ? 'same as last time' : undefined,
              item.acceptance ? ACCEPTANCE_LABELS[item.acceptance] : undefined,
            ].filter((part) => part !== undefined).join(' · ');
            const expanded = expandedKey === key;
            // An answer keeps its row open, even a row still asking that was not the open one:
            // what she ate is the next thing to say, and a row closing under the thumb hides it.
            const answer = (patch: Partial<MealItem>) => {
              patchItem(index, patch);
              if (!expanded) setExpandedKey(key);
            };
            return (
            // An open row is a card: dashed while it still asks how much and blocks Save, as a
            // dictation question; solid while a settled row is edited. A closed settled row is a bar.
            <div
              key={key}
              ref={(el) => {
                if (el) rowEls.current.set(key, el);
                else rowEls.current.delete(key);
              }}
              className={styles.item}
              data-state={unanswered ? 'ask' : expanded ? 'edit' : undefined}
              // Still asking: where a tap on the waiting Save brings focus (see EventModal).
              data-open={unanswered || undefined}
              tabIndex={unanswered ? -1 : undefined}
            >
              <button
                type="button"
                className={styles.itemToggle}
                aria-describedby={hint ? hintId : undefined}
                aria-label={`Edit ${item.name}`}
                aria-expanded={expanded}
                onClick={() => setExpandedKey(expanded ? null : key)}
              >
                <span>{item.name}</span>
                <span className={styles.itemAmount}>
                  {summary}
                </span>
              </button>

              {hint && <p id={hintId} className={styles.foodHint}>{hint}</p>}

              {askWeight && (
                <PieceWeightField
                  id={`${baseId}-weight-${index}`}
                  {...(item.pieceGrams !== undefined ? { initial: item.pieceGrams } : {})}
                  onWeight={(pieceGrams) => patchItem(index, { pieceGrams })}
                />
              )}

              {/* One panel: a row that settles while open keeps its picker, and the field its focus. */}
              {(unanswered || expanded) && (
                <div className={styles.itemPanel}>
                  <AmountPicker
                    name={item.name}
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
                  <div className={styles.field} role="group" aria-labelledby={`${baseId}-acc-${index}`}>
                    <span id={`${baseId}-acc-${index}`} className={styles.label}>Acceptance</span>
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
                </div>
              )}
            </div>
            );
          })}
        </div>
      )}

      <PhotoLines
        items={items}
        hintOf={(item) => foodHint(seedById.get(item.foodId), ageMonths, item.firstTry === true)}
        pieceNameOf={(foodId) => foodById.get(foodId)?.pieceName ?? seedById.get(foodId)?.pieceName}
        gramsPerPieceOf={(foodId) => foodById.get(foodId)?.gramsPerPiece ?? seedById.get(foodId)?.gramsPerPiece}
        onChange={onItemsChange}
      />

      <VoiceQuestionList questions={questions} onAnswer={onAnswerQuestion} />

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
