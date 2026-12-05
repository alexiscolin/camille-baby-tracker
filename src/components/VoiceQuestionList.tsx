import { useEffect, useId, useRef } from 'react';
import { CircleHelp } from 'lucide-react';
import type { FoodChoice, VoiceAnswer, VoiceQuestion } from '../types/voice-meal';
import type { ProductLabel } from '../types/food';
import { AMOUNT_OPTIONS, amountUnit, type AmountUnit } from '../utils/voice-meal-questions';
import { allergenLabel } from '../utils/allergens';
import styles from './VoiceQuestionList.module.css';

function amountLabel(quantity: number, unit: AmountUnit): string {
  const number = quantity === 0.5 ? '½' : String(quantity);
  if (unit === 'piece') return `${number} ${quantity === 1 ? 'piece' : 'pieces'}`;
  return `${number} ${unit}`;
}

/** The settled food as the parent knows it: its short label, else its full name (« Add “…” » is a button, not a name). */
const foodName = (food: FoodChoice) => (food.isNew ? food.name : food.label || food.name);

/**
 * One short line in the parent's own words; null for a question with nothing left to ask.
 * An amount question names the food it settled, so a wrong food shows before the amount is tapped.
 */
function questionLine(q: VoiceQuestion): string | null {
  const heard = `« ${q.heard} »`;
  if (q.pick) return `${heard} — ${q.pick.kind === 'variant' ? 'which one?' : 'not in your list'}`;
  if (q.food && q.amountOpen) return `${heard} · ${foodName(q.food)} — how much?`;
  return null;
}

/** Three significant digits: 382 kcal, 6.5 kcal, 0.34 mg. */
const shown = (n: number) => String(Number(n.toPrecision(3)));

/**
 * What a new product's label gives, for the parent to check before it is added: energy and iron
 * per piece (per 100 g without a piece weight), its allergens, or that it will count nothing.
 */
function labelLines(product: ProductLabel): string[] {
  const { nutrients, gramsPerPiece, allergens } = product;
  const lines: string[] = [];
  if (!nutrients) {
    lines.push("No nutrition table on the photos: it won't count in the charts.");
  } else {
    const scale = gramsPerPiece === null ? 1 : gramsPerPiece / 100;
    const basis = gramsPerPiece === null ? 'per 100 g' : `per piece (${shown(gramsPerPiece)} g)`;
    const iron = nutrients.ironMg * scale;
    lines.push(`From the label, ${basis}: ${shown(nutrients.energyKcal * scale)} kcal${iron > 0 ? `, iron ${shown(iron)} mg` : ''}.`);
  }
  if (allergens.length > 0) lines.push(`Label allergens: ${allergens.map((a) => allergenLabel(a).toLowerCase()).join(', ')}.`);
  return lines;
}

interface VoiceQuestionListProps {
  questions: VoiceQuestion[];
  onAnswer: (id: string, answer: VoiceAnswer) => void;
}

/** Open questions from a dictation. Plain buttons: nothing is pre-selected, one tap answers. */
export function VoiceQuestionList({ questions, onAnswer }: VoiceQuestionListProps) {
  const idPrefix = useId();
  const groups = useRef(new Map<string, HTMLDivElement>());
  const answered = useRef<{ id: string; index: number } | null>(null);
  const known = useRef<Set<string> | null>(null);

  // A draft's questions land under the item rows, often below the fold, and Save only says how
  // many are left: bring the first new one into view. Not at mount: nothing was just added.
  useEffect(() => {
    const before = known.current;
    known.current = new Set(questions.map((q) => q.id));
    if (!before) return;
    const added = questions.find((q) => !before.has(q.id) && groups.current.has(q.id));
    if (!added) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    groups.current.get(added.id)?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [questions]);

  // The tapped button is gone after an answer: carry focus to the same question (now asking
  // the amount) or to the one that moved into its place, never back to the page.
  useEffect(() => {
    const last = answered.current;
    answered.current = null;
    const active = document.activeElement;
    if (!last || (active && active !== document.body)) return;
    const next = questions.find((q) => q.id === last.id) ?? questions[last.index] ?? questions[last.index - 1];
    if (next) groups.current.get(next.id)?.focus({ preventScroll: true });
  }, [questions]);

  if (questions.length === 0) return null;

  return (
    <ul className={styles.list} role="list">
      {questions.map((q, index) => {
        const line = questionLine(q);
        const unit = amountUnit(q);
        if (!line) return null;
        const lineId = `${idPrefix}-${q.id}`;
        const product = q.pick?.choices.find((c) => c.product)?.product;
        const facts = product ? labelLines(product) : [];
        const factIds = facts.map((_, i) => `${lineId}-fact-${i}`);
        const answer = (a: VoiceAnswer) => {
          answered.current = { id: q.id, index };
          onAnswer(q.id, a);
        };
        return (
          <li key={q.id}>
            <div
              ref={(el) => {
                if (el) groups.current.set(q.id, el);
                else groups.current.delete(q.id);
              }}
              role="group"
              aria-labelledby={lineId}
              aria-describedby={factIds.length > 0 ? factIds.join(' ') : undefined}
              tabIndex={-1}
              className={styles.question}
            >
              <p id={lineId} className={styles.line}>
                <CircleHelp size={16} className={styles.lineIcon} aria-hidden="true" />
                {line}
              </p>
              {facts.length > 0 && (
                <div className={styles.facts}>
                  {facts.map((fact, i) => <p key={fact} id={factIds[i]}>{fact}</p>)}
                </div>
              )}
              <div className={styles.options}>
                {q.pick
                  ? q.pick.choices.map((choice) => (
                      <button
                        key={choice.foodId}
                        type="button"
                        className={styles.option}
                        onClick={() => answer({ type: 'food', choice })}
                      >
                        {choice.label}
                      </button>
                    ))
                  : AMOUNT_OPTIONS[unit].map((quantity) => (
                      <button
                        key={quantity}
                        type="button"
                        className={styles.option}
                        onClick={() => answer({ type: 'amount', quantity })}
                      >
                        {amountLabel(quantity, unit)}
                      </button>
                    ))}
              </div>
              {/* Last for keyboard and screen readers (answers first); shown in the top corner. */}
              <button type="button" className={styles.remove} onClick={() => answer({ type: 'remove' })}>
                Remove
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
