import { useId, type ReactNode } from 'react';
import { CircleHelp } from 'lucide-react';
import type { VoiceAnswer, VoiceQuestion } from '../types/voice-meal';
import { firstAllergenWords, questionSubject, wordsFrom } from '../utils/voice-meal-questions';
import { labelLines } from '../utils/label-lines';
import { ProductFacts } from './ProductFacts';
import styles from './VoiceQuestionCard.module.css';

/**
 * One short line; null for a question with nothing left to ask. A food to pick says why it is asked:
 * a first allergen (« First time with egg: which one? », the words heard under it), else in the
 * parent's own words. A pack's food names its pack first (« Chicken in 鶏肉と野菜のおかゆ · first
 * time », its allergen said once): it is asked apart from the pack's line. A photo's words were
 * printed on its label, never heard.
 */
function questionLine(q: VoiceQuestion, packRefused: boolean): ReactNode {
  if (!q.pick) return null;
  const heard = `« ${q.heard} »`;
  const first = firstAllergenWords(q);
  const source = `${wordsFrom(q.heardIn, q.pack !== undefined)} ${heard}`;
  // Its pack refused, she ate none of it: it asks nothing, and says so first, then which food it was.
  if (packRefused && q.pack) {
    return (
      <span>
        Not asked: {q.pack.name} refused{' '}
        <span className={styles.heard}>{first ? `${questionSubject(q)}, ${source}` : source}</span>
      </span>
    );
  }
  const which = first ? `first time${q.pack ? '' : ` with ${first}`}: which one?` : q.pick.kind === 'variant' ? 'which one?' : 'not in your list';
  const line = q.pack ? `${questionSubject(q)} in ${q.pack.name} · ${which}`
    : first ? `F${which.slice(1)}` : `${heard} — ${which}`;
  if (!first) return line;
  return (
    <span>
      {line}{' '}
      <span className={styles.heard}>{source}</span>
    </span>
  );
}

interface VoiceQuestionCardProps {
  /** Its name among the meal's list entries (see MealFields). */
  entry?: string;
  question: VoiceQuestion;
  /**
   * Its pack refused (see isRefusedPack): it asks nothing, records nothing and Save does not wait for
   * it; nothing on it to tap. Its pack's Remove takes it; its pack eaten again asks it again.
   */
  packRefused?: boolean;
  onAnswer: (answer: VoiceAnswer) => void;
}

/**
 * An open question from a dictation or a photo, one entry of the meal's list (see MealFields).
 * Plain buttons: nothing is pre-selected, one tap answers.
 */
export function VoiceQuestionCard({ entry, question: q, packRefused = false, onAnswer }: VoiceQuestionCardProps) {
  const lineId = useId();
  const line = questionLine(q, packRefused);
  if (!line || !q.pick) return null;
  const product = q.pick.choices.find((c) => c.product);
  const facts = product?.product ? labelLines(product.product) : [];
  const factIds = facts.map((_, i) => `${lineId}-fact-${i}`);
  return (
    <div
      role="group"
      aria-labelledby={lineId}
      data-entry={entry}
      tabIndex={-1}
      // Still asking: where a tap on the waiting Save brings focus (see EventModal).
      data-open={!packRefused || undefined}
      className={styles.question}
    >
      <p id={lineId} className={styles.line}>
        <CircleHelp size={16} className={styles.lineIcon} aria-hidden="true" />
        {line}
      </p>
      {/* Not asked, its pack refused: nothing to tap. Eaten again, it asks again, Remove with it. */}
      {!packRefused && (
        <>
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
          {/* The new product's Add is the last answer: its pack card sits right under it. */}
          {facts.length > 0 && <ProductFacts className={styles.card} facts={facts} ids={factIds} />}
        </>
      )}
      {/* Last, as on a row's card: for keyboard and screen readers, and on screen, bottom left. Not
          while its pack is refused: removed then, it was gone for good, and the pack eaten again never
          asked its food, a first exposure never recorded. */}
      {!packRefused && (
        <button type="button" className={styles.remove} onClick={() => onAnswer({ type: 'remove' })}>
          Remove
        </button>
      )}
    </div>
  );
}
