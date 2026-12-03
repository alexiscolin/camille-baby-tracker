import { useEffect, useId, useRef } from 'react';
import { CircleHelp } from 'lucide-react';
import type { FoodChoice, VoiceAnswer, VoiceQuestion } from '../types/voice-meal';
import { AMOUNT_OPTIONS, amountUnit, type AmountUnit } from '../utils/voice-meal-questions';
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
              tabIndex={-1}
              className={styles.question}
            >
              <p id={lineId} className={styles.line}>
                <CircleHelp size={16} className={styles.lineIcon} aria-hidden="true" />
                {line}
              </p>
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
