import { useId, useState } from 'react';
import type { FoodUnit, PieceName } from '../types/food';
import { chipsFor, formatQuantity, parseQuantity, sameQuantity } from '../utils/amount-format';
import styles from './AmountPicker.module.css';

export interface AmountPickerProps {
  /** The food, for the group's accessible name. */
  name: string;
  /** null: ask how it is given first. */
  unit: FoodUnit | null;
  /** null: nothing chosen yet. */
  quantity: number | null;
  /** Units offered in the switch; a single unit shows no switch. */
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

  const hintId = useId();
  const invalid = text !== '' && parseQuantity(text) === null;
  const unitLabel = (u: FoodUnit) => (u === 'piece' ? (pieceName?.other ?? 'pieces') : u);

  return (
    <div role="group" aria-label={`${name} amount`} className={styles.picker}>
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
          <div className={styles.chips}>
            {chipsFor(unit, gramsPerPiece).map((chip) => (
              <button
                key={chip}
                type="button"
                className={styles.chip}
                aria-pressed={quantity !== null && sameQuantity(quantity, chip)}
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
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                const parsed = parseQuantity(e.target.value);
                if (parsed !== null) onAmount(parsed);
              }}
            />
            {units.length > 1 ? (
              <select
                aria-label="Unit"
                className={styles.select}
                value={unit}
                onChange={(e) => onUnit(e.target.value as FoodUnit)}
              >
                {units.map((u) => (
                  <option key={u} value={u}>
                    {unitLabel(u)}
                  </option>
                ))}
              </select>
            ) : (
              <span className={styles.unit}>{unitLabel(unit)}</span>
            )}
          </div>
          {invalid && (
            <p id={hintId} className={styles.hint}>
              Not a number yet
            </p>
          )}
        </>
      )}
      {onNotSure && (
        <button type="button" className={styles.notSure} onClick={onNotSure}>
          Not sure
        </button>
      )}
    </div>
  );
}
