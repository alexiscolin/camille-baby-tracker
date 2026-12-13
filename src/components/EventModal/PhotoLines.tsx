import { useId } from 'react';
import { ACCEPTANCE_LABELS, type MealItem, type PieceName } from '../../types/food';
import { chipsFor, formatAmount, formatQuantity, sameQuantity } from '../../utils/amount-format';
import { photoLines, removeLine, setLine, type LineFactor, type PhotoLine } from '../../utils/photo-lines';
import { isUnanswered } from '../../utils/natural-unit';
import { firstAllergenWords, questionSubject } from '../../utils/voice-meal-questions';
import type { VoiceQuestion } from '../../types/voice-meal';
import styles from './PhotoLines.module.css';

const FRACTIONS = [0.25, 0.5, 0.75, 1, 2];
const FRACTION_LABELS: Record<number, string> = { 0.25: '¼', 0.5: '½', 0.75: '¾', 1: '1', 2: '×2' };
const COUNTS = [1, 2, 3, 4];
export const LINES_LEGEND = '≈ estimated · tap to correct · Save confirms';
/** What a pack's chips count: its containers, a jar, a pouch or a box alike. */
const PACK_UNIT = 'Packs';

const same = (a: LineFactor, b: LineFactor) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9);

type PieceNameOf = (foodId: string) => PieceName | undefined;
type GramsPerPieceOf = (foodId: string) => number | undefined;

/** A counted food on its own (an egg, strawberries), sized in its own pieces: not a pack's row, nor a bag. */
const countedAlone = (row: MealItem) => row.unit === 'piece' && !row.scale?.pack && row.scale?.steps === 'fraction';

function amount(row: MealItem, pieceNameOf?: PieceNameOf): string {
  const approx = row.scale?.estimated ? '≈' : '';
  if (row.unit === 'g') return `${approx}${Math.round(row.quantity)} g`;
  if (countedAlone(row)) return `${approx}${formatAmount(row, pieceNameOf?.(row.foodId))}`;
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

/** A pack's food asked apart (never estimated), said on the pack's line: it is not forgotten. */
function stillAsked(q: VoiceQuestion): string {
  return `${questionSubject(q)}: ${firstAllergenWords(q) ? 'first time, confirm below' : 'confirm below'}`;
}

/** What she ate, food by food, then a pack's foods still asked; a lone estimate says where it comes from. */
function amounts(line: PhotoLine, asked: readonly VoiceQuestion[], pieceNameOf?: PieceNameOf): string {
  const [first] = line.rows;
  const pack = first.scale!.pack;
  if (pack) {
    return [
      ...line.rows.map((row) => `${row.name} ${amount(row, pieceNameOf)}`),
      ...asked.filter((q) => q.pack?.key === pack.key).map(stillAsked),
    ].join(' · ') + heard(first);
  }
  const source = first.scale!.estimated ? (first.product?.piecesPerPack ? ', one bag' : ', a portion at her stage') : '';
  return `${amount(first, pieceNameOf)}${source}${heard(first)}`;
}

/** A chip: what it reads, the line factor it sets, and whether the line stands at it. */
interface Chip { label: string; factor: number; pressed: boolean }

/**
 * A line's chips. A counted food on its own offers its own pieces, as a row typed by hand does
 * (½ is half an egg, never half the estimate), each setting the factor that makes that many. A
 * pack or a portion in grams offers parts of its whole (¼ … ×2); a bag, counts of its pieces.
 */
function chipsOf(line: PhotoLine, gramsPerPieceOf?: GramsPerPieceOf): Chip[] {
  const [row] = line.rows;
  const { one, steps } = row.scale!;
  if (countedAlone(row)) {
    return chipsFor('piece', gramsPerPieceOf?.(row.foodId)).map((pieces) => ({
      label: formatQuantity(pieces), factor: pieces / one, pressed: line.factor !== 'refused' && sameQuantity(row.quantity, pieces),
    }));
  }
  const factorChip = (factor: number, label: string): Chip => ({ label, factor, pressed: same(line.factor, factor) });
  if (steps === 'fraction') return FRACTIONS.map((f) => factorChip(f, FRACTION_LABELS[f]));
  const extra = typeof line.factor === 'number' && !COUNTS.some((n) => same(n, line.factor)) ? [line.factor] : [];
  return [...COUNTS, ...extra].sort((a, b) => a - b).map((n) => factorChip(n, String(n)));
}

interface Props {
  items: MealItem[];
  onChange: (items: MealItem[]) => void;
  /** A line's Remove was tapped: where the line stood, for focus to go on from (see MealFields). */
  onRemoved?: (line: number) => void;
  /** A food's advice (age floor, how to serve it), as under a row typed by hand. */
  hintOf?: (item: MealItem) => string | null;
  /** A counted food's noun (egg, mikan), as under a row typed by hand. */
  pieceNameOf?: PieceNameOf;
  /** A counted food's piece weight, which its chips are chosen by (parts of an egg, counts of strawberries). */
  gramsPerPieceOf?: GramsPerPieceOf;
  /** The open questions: a pack's food asked apart is named on the pack's line. */
  asked?: readonly VoiceQuestion[];
}

/**
 * The photo's foods, one line per thing eaten — a pouch with its foods, a food, a bag — its amount
 * already chosen. One tap rescales the whole line; Save confirms what is left as it is.
 */
export function PhotoLines({ items, onChange, onRemoved, hintOf, pieceNameOf, gramsPerPieceOf, asked = [] }: Props) {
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
        {lines.map((line, at) => {
          const name = title(line);
          const tap = (factor: LineFactor) => onChange(setLine(items, line.id, factor));
          return (
            <li key={line.id}>
              {/* Where focus goes: a pick of a food on its own line (see MealFields; a pack's food is the
                  pack's), and a tap on the waiting Save while a row of it still asks (see EventModal). */}
              <div
                role="group"
                aria-label={name}
                className={styles.line}
                tabIndex={-1}
                data-food={line.rows[0].scale!.pack ? undefined : line.rows[0].foodId}
                data-line
                data-open={line.rows.some(isUnanswered) || undefined}
              >
                <p className={styles.title}>{name}</p>
                <button
                  type="button"
                  className={styles.remove}
                  onClick={() => {
                    onRemoved?.(at);
                    onChange(removeLine(items, line.id));
                  }}
                >
                  Remove
                </button>
                <p className={styles.amounts}>{amounts(line, asked, pieceNameOf)}</p>
                {line.rows.map((row) => {
                  const hint = hintOf?.(row);
                  if (!hint) return null;
                  return (
                    <p key={row.foodId} className={styles.hint}>
                      {/* A pack's food named first, set off as on a title: « Cabbage · First time: … ». */}
                      {line.rows[0].scale!.pack ? `${row.name} · ${hint}` : hint}
                    </p>
                  );
                })}
                {/* « 1 » of what? A portion and a bag say it on their amounts line; a pack, here, above its
                    chips as « Served » is above a typed row's. */}
                {line.rows[0].scale!.pack && <p className={styles.chipsUnit}>{PACK_UNIT}</p>}
                <div className={styles.chips}>
                  {chipsOf(line, gramsPerPieceOf).map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      className={styles.chip}
                      aria-pressed={chip.pressed}
                      onClick={() => tap(chip.factor)}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
                {/* An answer, not an amount: outlined, on its own row, as Not sure is in the amount picker. */}
                <div className={styles.outcomes}>
                  <button
                    type="button"
                    className={styles.outcome}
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
