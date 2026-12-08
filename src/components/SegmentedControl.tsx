import { memo } from 'react';
import { keepFocus as keepFieldFocus } from '../utils/keep-focus';
import styles from './SegmentedControl.module.css';

interface SegmentedControlProps<T extends string> {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  labels?: Partial<Record<T, string>>;
  /** Names the choice for screen readers, as a group. */
  label?: string;
  /** Pressing a segment leaves focus on the field being typed in (see keepFocus). */
  keepFocus?: boolean;
  /** Spans its row with 44 px segments: a choice answered by thumb in a form. */
  fill?: boolean;
}

function SegmentedControlInner<T extends string>({
  options,
  value,
  onChange,
  labels,
  label,
  keepFocus = false,
  fill = false,
}: SegmentedControlProps<T>) {
  return (
    <div
      className={fill ? `${styles.segmented} ${styles.fill}` : styles.segmented}
      {...(label ? { role: 'group', 'aria-label': label } : {})}
    >
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          className={`${styles.segmentBtn} ${value === option ? styles.segmentActive : ''}`}
          onMouseDown={keepFocus ? keepFieldFocus : undefined}
          onClick={() => onChange(option)}
        >
          {labels?.[option] ?? option}
        </button>
      ))}
    </div>
  );
}

export const SegmentedControl = memo(SegmentedControlInner) as typeof SegmentedControlInner;
