import { useEffect, useRef } from 'react';
import { CircleHelp } from 'lucide-react';
import type { VoiceAnswer, VoiceQuestion } from '../types/voice-meal';
import styles from './VoiceQuestionList.module.css';

const AMOUNTS = [
  { quantity: 0.5, label: '½ tsp' },
  { quantity: 1, label: '1 tsp' },
  { quantity: 2, label: '2 tsp' },
  { quantity: 3, label: '3 tsp' },
] as const;

/** One short line in the parent's own words; null for a question with nothing left to ask. */
function questionLine(q: VoiceQuestion): string | null {
  const heard = `« ${q.heard} »`;
  if (q.pick) return `${heard} — ${q.pick.kind === 'variant' ? 'which one?' : 'not in your list'}`;
  if (q.food && q.amountOpen) return `${heard} — how much?`;
  return null;
}

interface VoiceQuestionListProps {
  questions: VoiceQuestion[];
  onAnswer: (id: string, answer: VoiceAnswer) => void;
}

/** Open questions from a dictation. Plain buttons: nothing is pre-selected, one tap answers. */
export function VoiceQuestionList({ questions, onAnswer }: VoiceQuestionListProps) {
  const groups = useRef(new Map<string, HTMLDivElement>());
  const answered = useRef<{ id: string; index: number } | null>(null);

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
        if (!line) return null;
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
              aria-label={line}
              tabIndex={-1}
              className={styles.question}
            >
              <p className={styles.line}>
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
                  : AMOUNTS.map(({ quantity, label }) => (
                      <button
                        key={quantity}
                        type="button"
                        className={styles.option}
                        onClick={() => answer({ type: 'amount', quantity })}
                      >
                        {label}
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
