import { useId, useState } from 'react';
import type { FoodUnit, PieceName } from '../types/food';
import { chipsFor, formatQuantity, parseQuantity, sameQuantity } from '../utils/amount-format';
import { keepFocus } from '../utils/keep-focus';
import { AmountField, AmountFieldHint, NOT_A_NUMBER } from './AmountField';
import { SegmentedControl } from './SegmentedControl';
import styles from './AmountPicker.module.css';

export interface AmountPickerProps {
  /** The food, for the group's accessible name: « {name} amount ». */
  name: string;
  /** The ids of what names the group on screen, which it is then named by instead. */
  labelledBy?: string;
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
  /** Absent: no "Not sure" button. Refused is not an amount: a meal row says it in what she ate. */
  onNotSure?: () => void;
}

const UNIT_CHOICES: readonly { unit: FoodUnit; label: string }[] = [
  { unit: 'piece', label: 'Pieces' },
  { unit: 'tsp', label: 'Spoons' },
  { unit: 'ml', label: 'Drink (ml)' },
];

export function AmountPicker({
  name,
  labelledBy,
  unit,
  quantity,
  units,
  gramsPerPiece,
  pieceName,
  onAmount,
  onUnit,
  onNotSure,
}: AmountPickerProps) {
  /**
   * A recorded amount no chip shows (« 23 g » off a scale) stays in the field, or the picker reopens
   * looking unanswered. As a row prints it (« 1½ », else « 12.35 »), which the field reads back.
   */
  const recordedText = () =>
    quantity === null || quantity <= 0 || unit === null
      || chipsFor(unit, gramsPerPiece).some((chip) => sameQuantity(chip, quantity))
      ? ''
      : formatQuantity(quantity);
  // The field's own text, reset whenever the unit changes: a number never carries across units.
  const [text, setText] = useState(recordedText);
  const [textUnit, setTextUnit] = useState(unit);
  if (textUnit !== unit) {
    setTextUnit(unit);
    setText('');
  }

  /**
   * The typed text is an amount only once the parent is done with it: on Enter, or when focus
   * leaves the picker. Never per keystroke, or « 15 » would record its first digit, and answering
   * would take the field away mid-number. Half-typed text (« 0, ») records nothing and stays as
   * typed; an amount already recorded is not recorded again, nor is the text the field was drawn
   * with (« ⅓ » for 0.34, « 0.17 » for ⅙: rounded, never the amount itself).
   */
  function commit() {
    const parsed = parseQuantity(text);
    if (parsed === null || (quantity !== null && (sameQuantity(parsed, quantity) || text === recordedText()))) return;
    onAmount(parsed);
  }

  const hintId = useId();
  const invalid = text !== '' && parseQuantity(text) === null;
  const unitLabel = (u: FoodUnit) => (u === 'piece' ? (pieceName?.other ?? 'pieces') : u);

  /** The answer that is not an amount. It never takes focus either: a half-typed number goes with it, unrecorded. */
  const notSure = onNotSure && (
    <button
      type="button"
      className={styles.outcome}
      onMouseDown={keepFocus}
      onClick={() => {
        setText('');
        onNotSure();
      }}
    >
      Not sure
    </button>
  );

  return (
    <div
      role="group"
      aria-label={labelledBy ? undefined : `${name} amount`}
      aria-labelledby={labelledBy}
      className={styles.picker}
      // The field its buttons keep focus on, and theirs alone (see keepFocus).
      data-focus-scope
      onBlur={(e) => {
        // Moving within the picker is not leaving it: a unit, a chip or Not sure reached by
        // keyboard. None of them takes focus when pressed (keepFocus), so their tap decides
        // alone: « 20 » typed, then g tapped, never records 20 tsp on the way.
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        commit();
      }}
    >
      {unit === null ? (
        <>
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
          {notSure && <div className={styles.row}>{notSure}</div>}
        </>
      ) : (
        <>
          {/* How before how much: the chips below are this unit's. Tapping the chosen unit again keeps the amount. */}
          {units.length > 1 && (
            <SegmentedControl<FoodUnit>
              label="Unit"
              keepFocus
              fill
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
            {/* Recorded on Enter, or once focus leaves the picker (its onBlur), never the field alone. */}
            <AmountField
              label="Amount"
              unit={unitLabel(unit)}
              text={text}
              onText={setText}
              onDone={commit}
              invalid={invalid}
              hintId={hintId}
            />
            {notSure}
          </div>
          {invalid && <AmountFieldHint id={hintId}>{NOT_A_NUMBER}</AmountFieldHint>}
        </>
      )}
    </div>
  );
}
