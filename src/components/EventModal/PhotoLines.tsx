import { useId } from 'react';
import { ACCEPTANCE_LABELS, type MealItem, type PieceName } from '../../types/food';
import { formatAmount } from '../../utils/amount-format';
import { photoLines, removeLine, setLine, type LineFactor, type PhotoLine } from '../../utils/photo-lines';
import styles from './PhotoLines.module.css';

const FRACTIONS = [0.25, 0.5, 0.75, 1, 2];
const FRACTION_LABELS: Record<number, string> = { 0.25: '¼', 0.5: '½', 0.75: '¾', 1: '1', 2: '×2' };
const COUNTS = [1, 2, 3, 4];
export const LINES_LEGEND = '≈ estimated · tap to correct · Save confirms';

const same = (a: LineFactor, b: LineFactor) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9);

type PieceNameOf = (foodId: string) => PieceName | undefined;

function amount(row: MealItem, pieceNameOf?: PieceNameOf): string {
  const approx = row.scale?.estimated ? '≈' : '';
  if (row.unit === 'g') return `${approx}${Math.round(row.quantity)} g`;
  if (row.unit === 'piece' && !row.scale?.pack && row.scale?.steps === 'fraction') {
    return `${approx}${formatAmount(row, pieceNameOf?.(row.foodId))}`;
  }
  const n = Math.round(row.quantity * 10) / 10;
  const unit = row.unit === 'piece' ? (n === 1 ? 'piece' : 'pieces') : row.unit;
  return `${approx}${n} ${unit}`;
}

function title(line: PhotoLine): string {
  const { pack, steps } = line.rows[0].scale!;
  if (!pack) return line.rows[0].name;
  return `${pack.name} · ${pack.guessed ? 'weight not on the photos' : `${pack.grams} g${steps === 'count' ? ' each' : ''}`}`;
}

/** What a note on the photos said she ate, when not all of it nor nothing. */
function heard(row: MealItem): string {
  return row.acceptance && row.acceptance !== 'all' && row.acceptance !== 'refused' ? ` · ${ACCEPTANCE_LABELS[row.acceptance]}` : '';
}

/** What she ate, food by food; a lone estimate says where it comes from. */
function amounts(line: PhotoLine, pieceNameOf?: PieceNameOf): string {
  const [first] = line.rows;
  if (first.scale!.pack) return `${line.rows.map((row) => `${row.name} ${amount(row, pieceNameOf)}`).join(' · ')}${heard(first)}`;
  const source = first.scale!.estimated ? (first.product?.piecesPerPack ? ', one bag' : ', a portion at her stage') : '';
  return `${amount(first, pieceNameOf)}${source}${heard(first)}`;
}

function chipsOf(line: PhotoLine): number[] {
  if (line.rows[0].scale!.steps === 'fraction') return FRACTIONS;
  const extra = typeof line.factor === 'number' && !COUNTS.some((n) => same(n, line.factor)) ? [line.factor] : [];
  return [...COUNTS, ...extra].sort((a, b) => a - b);
}

interface Props {
  items: MealItem[];
  onChange: (items: MealItem[]) => void;
  /** A food's advice (age floor, how to serve it), as under a row typed by hand. */
  hintOf?: (item: MealItem) => string | null;
  /** A counted food's noun (egg, mikan), as under a row typed by hand. */
  pieceNameOf?: PieceNameOf;
}

/**
 * The photo's foods, one line per thing eaten — a pouch with its foods, a food, a bag — its amount
 * already chosen. One tap rescales the whole line; Save confirms what is left as it is.
 */
export function PhotoLines({ items, onChange, hintOf, pieceNameOf }: Props) {
  const headingId = useId();
  const lines = photoLines(items);
  if (lines.length === 0) return null;
  const estimated = lines.some((line) => line.rows.some((row) => row.scale!.estimated));

  return (
    <section className={styles.lines} aria-labelledby={headingId}>
      <div className={styles.head}>
        <p id={headingId} className={styles.heading}>How much did she eat?</p>
        {estimated && <p className={styles.legend}>{LINES_LEGEND}</p>}
      </div>
      <ul className={styles.list}>
        {lines.map((line) => {
          const name = title(line);
          const tap = (factor: LineFactor) => onChange(setLine(items, line.id, factor));
          return (
            <li key={line.id}>
              <div role="group" aria-label={name} className={styles.line}>
                <p className={styles.title}>{name}</p>
                <button type="button" className={styles.remove} onClick={() => onChange(removeLine(items, line.id))}>
                  Remove
                </button>
                <p className={styles.amounts}>{amounts(line, pieceNameOf)}</p>
                {line.rows.map((row) => {
                  const hint = hintOf?.(row);
                  if (!hint) return null;
                  return (
                    <p key={row.foodId} className={styles.hint}>
                      {line.rows[0].scale!.pack ? `${row.name}: ${hint}` : hint}
                    </p>
                  );
                })}
                <div className={styles.chips}>
                  {chipsOf(line).map((factor) => (
                    <button
                      key={factor}
                      type="button"
                      className={styles.chip}
                      aria-pressed={same(line.factor, factor)}
                      onClick={() => tap(factor)}
                    >
                      {line.rows[0].scale!.steps === 'fraction' ? FRACTION_LABELS[factor] : String(factor)}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={styles.chip}
                    aria-pressed={line.factor === 'refused'}
                    onClick={() => tap('refused')}
                  >
                    Refused
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
