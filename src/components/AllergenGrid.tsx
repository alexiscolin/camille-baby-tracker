import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Check, X } from 'lucide-react';
import { ALLERGEN_LABELS } from '../utils/allergens';
import { statusLabel } from '../utils/food-status';
import { MAINTENANCE_GAP_DAYS } from '../utils/weaning-rules';
import type { Allergen } from '../utils/allergens';
import type { AllergenStatus } from '../utils/next-foods';
import type { FoodStatus } from '../types/food';
import modal from './EventModal.module.css';
import styles from './AllergenGrid.module.css';

/**
 * Colour carries status. `suspected` shares the watch colour rather than the
 * allergy colour: a suspicion is not a diagnosis.
 */
const STATUS_CLASS: Record<FoodStatus, string> = {
  safe: styles.clear,
  watch: styles.watch,
  suspected: styles.watch,
  confirmed_allergy: styles.alert,
  avoid: styles.alert,
  untried: styles.none,
};

/**
 * A milk credited by the setting reads the same however many dairy foods are logged:
 * more evidence must never look less positive. The credit is already off when milk is flagged.
 */
function credited(status: AllergenStatus): boolean {
  return status.viaMilk === true;
}

function statusText(status: AllergenStatus, milkName: string): string {
  return credited(status) ?`Introduced (daily ${milkName})` : statusLabel(status);
}

interface AllergenGridProps {
  statuses: AllergenStatus[];
  /** What the daily milk is called, e.g. "formula"; shown only for a credited milk. */
  milkName: string;
  onSelect: (status: AllergenStatus) => void;
}

export function AllergenGrid({ statuses, milkName, onSelect }: AllergenGridProps) {
  return (
    <div>
      <div className={styles.grid}>
        {statuses.map((s) => (
          <button
            key={s.allergen}
            type="button"
            data-testid="allergen-token"
            className={[
              styles.token,
              credited(s) ? styles.clear : STATUS_CLASS[s.status],
              s.mandatory ? styles.mandatory : '',
              s.needsMaintenance ? styles.lapsed : '',
            ].join(' ')}
            aria-label={`${ALLERGEN_LABELS[s.allergen]} — ${statusText(s, milkName)}`}
            onClick={() => onSelect(s)}
          >
            {s.introduced && <Check size={12} aria-hidden data-testid="introduced-check" />}
            {ALLERGEN_LABELS[s.allergen]}
          </button>
        ))}
      </div>
      <p className={styles.legend}>
        <span className={`${styles.dot} ${styles.clear}`} /> no reaction
        <span className={`${styles.dot} ${styles.watch}`} /> watch
        <span className={`${styles.dot} ${styles.alert}`} /> allergy
        <span className={`${styles.dot} ${styles.none}`} /> not introduced
        <Check size={12} aria-hidden /> introduced
        <span className={styles.legendNote}>ringed = labelled allergen (特定原材料)</span>
      </p>
    </div>
  );
}

interface AllergenSheetProps {
  status: AllergenStatus;
  /** How many catalog foods carry this allergen — 0 means nothing to update. */
  foodCount: number;
  onClose: () => void;
  /** What the daily milk is called, e.g. "formula"; shown only when `status.viaMilk`. */
  milkName: string;
  /** `null` clears a manual status back to whatever the log supports. */
  onSetStatus: (allergen: Allergen, status: FoodStatus | null) => void;
  /**
   * The other allergens the foods it applies to carry: a status is set on the food, so theirs may
   * change too (a label product often carries wheat, milk and soy).
   */
  alsoCarried?: Allergen[];
}

function appliesTo(foodCount: number, alsoCarried: Allergen[]): string {
  if (foodCount === 0) return 'No food in your catalog carries this allergen yet.';
  const applies = `Applies to the ${foodCount} food${foodCount > 1 ? 's' : ''} in your catalog carrying it.`;
  if (alsoCarried.length === 0) return applies;
  const list = alsoCarried.map((a) => ALLERGEN_LABELS[a].toLowerCase()).join(', ');
  return `${applies} ${foodCount > 1 ? 'They also carry' : 'It also carries'} ${list}: those may change too.`;
}

/**
 * Reuses EventModal's overlay: ✕, outside click and Escape all close it.
 */
export function AllergenSheet({ status, foodCount, onClose, milkName, onSetStatus, alsoCarried = [] }: AllergenSheetProps) {
  // Clearing wipes status + reactionEventIds across every food carrying this
  // allergen — including ones flagged by an unrelated, real reaction. That
  // blast radius gets the same two-tap confirmation as deleting an event.
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    document.body.classList.add('modal-open');
    function handleEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.body.classList.remove('modal-open');
      document.removeEventListener('keydown', handleEscape);
    };
  }, [onClose]);

  const rows: [string, string][] = [
    ['Status', statusText(status, milkName)],
    ['First tried', status.firstTriedAt ? format(status.firstTriedAt, 'd MMM yyyy') : '—'],
    ['Last eaten', status.viaMilk ? `Daily (${milkName})` : status.lastTriedAt ? format(status.lastTriedAt, 'd MMM yyyy') : '—'],
    ['Exposures logged', String(status.exposureCount)],
  ];

  function toggle(next: FoodStatus) {
    const resolved = status.status === next ? null : next;
    if (resolved === null) {
      setConfirmClear(true);
      return;
    }
    onSetStatus(status.allergen, resolved);
  }

  return (
    <div className={modal.overlay} onClick={onClose}>
      <div className={modal.modal} onClick={(e) => e.stopPropagation()}>
        <div className={modal.modalHeader}>
          <h2 className={modal.modalTitle}>{ALLERGEN_LABELS[status.allergen]}</h2>
          <button className={modal.closeBtn} onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        {status.mandatory && (
          <p className={styles.sheetNote}>
            One of the 9 allergens Japan requires to be labelled (特定原材料).
          </p>
        )}

        <dl className={styles.rows}>
          {rows.map(([label, value]) => (
            <div key={label} className={styles.row}>
              <dt className={styles.rowLabel}>{label}</dt>
              <dd className={styles.rowValue}>{value}</dd>
            </div>
          ))}
        </dl>

        {status.viaMilk && (
          <p className={styles.sheetNote}>Her daily {milkName} counts as milk exposure.</p>
        )}

        {status.needsMaintenance && (
          <p className={styles.warning}>
            Not eaten for over {MAINTENANCE_GAP_DAYS} days. Tolerance is kept up by
            regular re-exposure — worth serving again.
          </p>
        )}

        {confirmClear ? (
          <div className={modal.deleteConfirm}>
            <span>
              Clear the flag on {foodCount} food{foodCount > 1 ? 's' : ''}? This forgets
              which meals flagged it, including any from a separate reaction.
            </span>
            <button
              type="button"
              className={modal.deleteConfirmBtn}
              onClick={() => {
                onSetStatus(status.allergen, null);
                setConfirmClear(false);
              }}
            >
              Yes, clear
            </button>
            <button
              type="button"
              className={modal.cancelBtn}
              onClick={() => setConfirmClear(false)}
            >
              Cancel
            </button>
          </div>
        ) : (
          <>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.actionBtn}
                aria-pressed={status.status === 'watch'}
                disabled={foodCount === 0}
                onClick={() => toggle('watch')}
              >
                Watch
              </button>
              <button
                type="button"
                className={`${styles.actionBtn} ${styles.actionAlert}`}
                aria-pressed={status.status === 'confirmed_allergy'}
                disabled={foodCount === 0}
                onClick={() => toggle('confirmed_allergy')}
              >
                Allergy
              </button>
            </div>
            <p className={styles.sheetNote}>{appliesTo(foodCount, alsoCarried)}</p>
            {foodCount > 0 && (
              <p className={styles.sheetNote}>
                Tapping the active button again clears the flag and forgets which meals
                flagged it. The meals themselves are kept.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
