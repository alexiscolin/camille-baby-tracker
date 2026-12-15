import type { ReactNode } from 'react';
import styles from './AmountField.module.css';

/** Said under a typed amount that is not one yet (« 0, », « abc », 0): nothing is recorded. */
export const NOT_A_NUMBER = 'Not a number yet';

interface AmountFieldProps {
  /** Its accessible name: « Amount », or with its unit where nothing around names it (« Amount in portions »). */
  label: string;
  /** Read after the number, inside the pill, as on a scale: « 23 g ». */
  unit: string;
  /** The caller's own text: when it is an amount, and recorded, is the caller's to decide. */
  text: string;
  onText: (text: string) => void;
  /** Enter: the parent is done with the number. Never called per keystroke. */
  onDone: () => void;
  /** Focus left the field itself (a caller that records on leaving it). */
  onBlur?: () => void;
  /** Said in it while it is empty, at its start (« Other »). */
  placeholder?: string;
  /** The text records nothing: said by the hint the caller draws with `hintId` (see AmountFieldHint). */
  invalid: boolean;
  hintId: string;
}

/**
 * A typed amount: a pill like the chips with its unit inside, the numeric keypad, Enter as « done ».
 * Shared by the amount picker and the photo lines, which each decide when its text is recorded.
 */
export function AmountField({ label, unit, text, onText, onDone, onBlur, placeholder, invalid, hintId }: AmountFieldProps) {
  return (
    // Read as « 23 g », like a scale. A label: a tap on the unit focuses the field too.
    <label className={styles.fieldBox}>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        className={styles.field}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? hintId : undefined}
        enterKeyHint="done"
        placeholder={placeholder}
        value={text}
        onChange={(e) => onText(e.target.value)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          onDone();
        }}
      />
      <span className={styles.unit}>{unit}</span>
    </label>
  );
}

/** Why a typed amount records nothing, under its field (see AmountField's `hintId`). */
export function AmountFieldHint({ id, children }: { id: string; children: ReactNode }) {
  return <p id={id} className={styles.hint}>{children}</p>;
}
