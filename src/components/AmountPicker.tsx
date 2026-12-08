import { useId, useState } from 'react';
import type { FoodUnit, PieceName } from '../types/food';
import { chipsFor, formatQuantity, parseQuantity, sameQuantity } from '../utils/amount-format';
import { keepFocus } from '../utils/keep-focus';
import { SegmentedControl } from './SegmentedControl';
import styles from './AmountPicker.module.css';

export interface AmountPickerProps {
  /** The food, for the group's accessible name. */
  name: string;
  /** null: ask how it is given first. */
  unit: FoodUnit | null;
  /** null: nothing chosen yet. */
  quantity: number | null;
  /** Units offered in the switch, one tap each; a single unit shows no switch. */
  units: readonly FoodUnit[];
  gramsPerPiece?: number;
  pieceName?: PieceName;
  onAmount: (quantity: number) => void;
  onUnit: (unit: FoodUnit) => void;
  /** Absent: no "Not sure" button. */
  onNotSure?: () => void;
}

const UNIT_CHOICES: readonly { unit: FoodUnit; label: string }[] = [
  { unit: 'piece', label: 'Pieces' },
  { unit: 'tsp', label: 'Spoons' },
  { unit: 'ml', label: 'Drink (ml)' },
];

export function AmountPicker({
  name,
  unit,
  quantity,
  units,
  gramsPerPiece,
  pieceName,
  onAmount,
  onUnit,
  onNotSure,
}: AmountPickerProps) {
  // The field's own text, reset whenever the unit changes.
  const [text, setText] = useState('');
  const [textUnit, setTextUnit] = useState(unit);
  if (textUnit !== unit) {
    setTextUnit(unit);
    setText('');
  }

  /**
   * The typed text is an amount only once the parent is done with it: on Enter, or when focus
   * leaves the picker. Never per keystroke, or « 15 » would record its first digit, and answering
   * would take the field away mid-number. Half-typed text (« 0, ») records nothing and stays as
   * typed; an amount already recorded is not recorded again.
   */
  function commit() {
    const parsed = parseQuantity(text);
    if (parsed === null || (quantity !== null && sameQuantity(parsed, quantity))) return;
    onAmount(parsed);
  }

  const hintId = useId();
  const invalid = text !== '' && parseQuantity(text) === null;
  const unitLabel = (u: FoodUnit) => (u === 'piece' ? (pieceName?.other ?? 'pieces') : u);

  return (
    <div
      role="group"
      aria-label={`${name} amount`}
      className={styles.picker}
      onBlur={(e) => {
        // Moving within the picker is not leaving it: a unit, a chip or Not sure reached by keyboard.
        // Units, chips and Not sure never take focus when pressed (keepFocus), so their tap decides
        // alone: « 20 » typed, then g tapped, never records 20 tsp on the way.
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        commit();
      }}
    >
      {unit === null ? (
        <div className={styles.chips}>
          {UNIT_CHOICES.map((choice) => (
            <button
              key={choice.unit}
              type="button"
              className={styles.chip}
              onClick={() => onUnit(choice.unit)}
            >
              {choice.label}
            </button>
          ))}
        </div>
      ) : (
        <>
          {/* How before how much: the chips below are this unit's. Tapping the chosen unit again keeps the amount. */}
          {units.length > 1 && (
            <SegmentedControl<FoodUnit>
              label="Unit"
              keepFocus
              options={units}
              value={unit}
              onChange={(next) => next !== unit && onUnit(next)}
              labels={Object.fromEntries(units.map((u) => [u, unitLabel(u)]))}
            />
          )}
          <div className={styles.chips}>
            {chipsFor(unit, gramsPerPiece).map((chip) => (
              <button
                key={chip}
                type="button"
                className={styles.chip}
                aria-pressed={quantity !== null && sameQuantity(quantity, chip)}
                onMouseDown={keepFocus}
                onClick={() => {
                  setText('');
                  onAmount(chip);
                }}
              >
                {formatQuantity(chip)}
              </button>
            ))}
          </div>
          <div className={styles.row}>
            <input
              type="text"
              inputMode="decimal"
              aria-label="Amount"
              className={styles.field}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? hintId : undefined}
              enterKeyHint="done"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                commit();
              }}
            />
            <span className={styles.unit}>{unitLabel(unit)}</span>
          </div>
          {invalid && (
            <p id={hintId} className={styles.hint}>
              Not a number yet
            </p>
          )}
        </>
      )}
      {onNotSure && (
        <button
          type="button"
          className={styles.notSure}
          onMouseDown={keepFocus}
          onClick={() => {
            setText('');
            onNotSure();
          }}
        >
          Not sure
        </button>
      )}
    </div>
  );
}
