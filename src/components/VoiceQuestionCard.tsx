import { useId, useState, type ReactNode } from 'react';
import { CircleHelp } from 'lucide-react';
import type { FoodChoice, VoiceAnswer, VoiceQuestion } from '../types/voice-meal';
import type { FoodUnit, LabelIssue, ProductLabel } from '../types/food';
import { amountUnit, firstAllergenWords, questionSubject } from '../utils/voice-meal-questions';
import { fittingUnits } from '../utils/voice-meal-amount';
import { keepFocus } from '../utils/keep-focus';
import { AmountPicker } from './AmountPicker';
import { allergenLabel } from '../utils/allergens';
import styles from './VoiceQuestionCard.module.css';

/** The settled food as the parent knows it: its short label, else its full name (« Add “…” » is a button, not a name). */
const foodName = (food: FoodChoice) => (food.isNew ? food.name : food.label || food.name);

/**
 * One short line; null for a question with nothing left to ask. A food to pick says why it is asked:
 * a first allergen (« First time with egg: which one? », the words heard under it), else in the
 * parent's own words. A pack's food names its pack first (« Chicken in 鶏肉と野菜のおかゆ »): it is
 * asked apart from the pack's line. An amount question reads as a meal row does, « Carrot · how
 * much? », the food it settled first so a wrong one is the first thing seen, and the words it was
 * heard as under it.
 */
function questionLine(q: VoiceQuestion): ReactNode {
  const heard = `« ${q.heard} »`;
  if (q.pick) {
    const first = firstAllergenWords(q);
    const which = first ? `first time with ${first}: which one?` : q.pick.kind === 'variant' ? 'which one?' : 'not in your list';
    const line = q.pack ? `${questionSubject(q)} in ${q.pack.name} · ${which}`
      : first ? `F${which.slice(1)}` : `${heard} — ${which}`;
    if (!first) return line;
    return (
      <span>
        {line}{' '}
        <span className={styles.heard}>heard {heard}</span>
      </span>
    );
  }
  if (q.food && q.amountOpen) {
    return (
      <span>
        <span className={styles.lineFood}>{foodName(q.food)}</span>
        {' · how much? '}
        <span className={styles.heard}>heard {heard}</span>
      </span>
    );
  }
  return null;
}

/** Three significant digits: 382 kcal, 6.5 kcal, 0.34 mg. */
const shown = (n: number) => String(Number(n.toPrecision(3)));

/**
 * Why a product won't count, and what to do about it when the parent can: before adding it, since
 * a saved product is not completed by a later photo.
 */
const ISSUE_LINES: Record<LabelIssue, string> = {
  'no-table': "No nutrition table on the photos: it won't count in the nutrient charts. To count it, remove this and add photos of the front and back together.",
  'no-weight': "The table gives no serving weight: it won't count in the nutrient charts.",
  powder: "The table is for the powder, not the prepared food: it won't count in the nutrient charts.",
  unreadable: "The table didn't read cleanly: it won't count in the nutrient charts. To count it, remove this and retake the back, flat and sharp, with the front.",
};

/** The pack's own line, on its own basis, so it reads as the pack does: energy, then iron, calcium and vitamin D when printed. */
function packLine({ basis, energyKcal, ironMg, calciumMg, vitaminDUg }: NonNullable<ProductLabel['printed']>): string {
  const values = [
    `${shown(energyKcal)} kcal`,
    ...(ironMg > 0 ? [`iron ${shown(ironMg)} mg`] : []),
    ...(calciumMg > 0 ? [`calcium ${shown(calciumMg)} mg`] : []),
    ...(vitaminDUg > 0 ? [`vitamin D ${shown(vitaminDUg)} µg`] : []),
  ];
  return `Pack, ${basis}: ${values.join(', ')}.`;
}

function countedLine({ unit, gramsPerPiece }: ProductLabel): string {
  if (unit === 'piece' && gramsPerPiece !== null) return `Counted as ${shown(gramsPerPiece)} g a piece.`;
  if (unit === 'ml') return 'Counted in ml.';
  return 'No piece weight on the pack.';
}

function allergenLine({ allergens }: ProductLabel): string {
  if (allergens === null) return 'Allergen list not on the photos: check the pack before adding.';
  if (allergens.length === 0) return 'Label allergens: none.';
  return `Label allergens: ${allergens.map((a) => allergenLabel(a).toLowerCase()).join(', ')}.`;
}

/**
 * What a new product's pack gives, for the parent to check against the pack before it is added:
 * its values as printed and how it will be counted, or why it won't count; then its allergens,
 * unknown said as unknown. `warning`: the line the parent must not miss.
 */
function labelLines(product: ProductLabel): { text: string; warning?: true }[] {
  const counts = product.nutrients
    ? [...(product.printed ? [{ text: packLine(product.printed) }] : []), { text: countedLine(product) }]
    : [{ text: ISSUE_LINES[product.issue ?? 'no-table'], warning: true as const }];
  const allergens = allergenLine(product);
  return [...counts, product.allergens === null ? { text: allergens, warning: true } : { text: allergens }];
}

interface AmountQuestionProps {
  question: VoiceQuestion & { food: FoodChoice };
  onAnswer: (answer: VoiceAnswer) => void;
}

/**
 * The amount asked in the food's unit, Refused beside Not sure. A food with no known unit asks how it is given
 * first. A unit the model judged can be switched, so a wrong one is corrected here, but only to a
 * unit that fits how the model said the food is given: a counted food is never poured, a drink never
 * counted. The seed's, a label's or the family's unit is shown alone.
 * The parent's pick wins over the unit asked and is said with every answer; it lives here, so it
 * belongs to this question alone (the list keys this by question id).
 */
function AmountQuestion({ question: q, onAnswer }: AmountQuestionProps) {
  const [chosen, setChosen] = useState<FoodUnit | null>(null);
  const unit = chosen ?? amountUnit(q);
  const units = q.food.unitFromModel ? fittingUnits(q.food, unit ?? undefined) : unit ? [unit] : [];
  const picked = chosen ? { unit: chosen } : {};
  // One block under the question, spanning it: left to the grid, the picker fell into the Remove column.
  return (
    <div className={styles.answer}>
      <AmountPicker
        name={foodName(q.food)}
        unit={unit}
        quantity={null}
        units={units}
        gramsPerPiece={q.food.gramsPerPiece}
        pieceName={q.food.pieceName}
        onAmount={(quantity) => unit && onAnswer({ type: 'amount', quantity, unit })}
        onUnit={setChosen}
        onNotSure={() => onAnswer({ type: 'unknown', ...picked })}
        // Served, not eaten: still a first taste offered, so it is saved, not removed.
        onRefused={() => onAnswer({ type: 'refused', ...picked })}
      />
    </div>
  );
}

interface VoiceQuestionCardProps {
  /** Its name among the meal's list entries (see MealFields). */
  entry?: string;
  question: VoiceQuestion;
  onAnswer: (answer: VoiceAnswer) => void;
}

/**
 * An open question from a dictation or a photo, one entry of the meal's list (see MealFields).
 * Plain buttons: nothing is pre-selected, one tap answers.
 */
export function VoiceQuestionCard({ entry, question: q, onAnswer }: VoiceQuestionCardProps) {
  const lineId = useId();
  const line = questionLine(q);
  if (!line) return null;
  const product = q.pick?.choices.find((c) => c.product);
  const facts = product?.product ? labelLines(product.product) : [];
  const factIds = facts.map((_, i) => `${lineId}-fact-${i}`);
  return (
    <div
      role="group"
      aria-labelledby={lineId}
      data-entry={entry}
      tabIndex={-1}
      // Still asking: where a tap on the waiting Save brings focus (see EventModal), and a
      // pick of its food (see MealFields).
      data-open
      data-food={q.food?.foodId}
      // Remove keeps focus on this question's amount field only (see keepFocus).
      data-focus-scope
      className={styles.question}
    >
      <p id={lineId} className={styles.line}>
        <CircleHelp size={16} className={styles.lineIcon} aria-hidden="true" />
        {line}
      </p>
      {q.pick ? (
        <div className={styles.options}>
          {q.pick.choices.map((choice) => (
            <button
              key={choice.foodId}
              type="button"
              className={styles.option}
              aria-describedby={choice === product && facts.length > 0 ? factIds.join(' ') : undefined}
              onClick={() => onAnswer({ type: 'food', choice })}
            >
              {choice.label}
            </button>
          ))}
        </div>
      ) : q.food && <AmountQuestion question={{ ...q, food: q.food }} onAnswer={onAnswer} />}
      {/* The new product's Add is the last answer: its pack card sits right under it. */}
      {facts.length > 0 && (
        <div className={styles.card}>
          {facts.map((fact, i) => (
            <p key={fact.text} id={factIds[i]} className={fact.warning ? styles.cardWarning : undefined}>{fact.text}</p>
          ))}
        </div>
      )}
      {/* Last for keyboard and screen readers (answers first); shown in the top corner. */}
      <button type="button" className={styles.remove} onMouseDown={keepFocus} onClick={() => onAnswer({ type: 'remove' })}>
        Remove
      </button>
    </div>
  );
}
