import { useId } from 'react';
import { ACCEPTANCE_SHORT, ACCEPTANCES, type Acceptance, type MealItem, type PieceName } from '../../types/food';
import { chipsFor, formatAmount, formatQuantity, sameQuantity } from '../../utils/amount-format';
import { removeLine, setLine, setLineAcceptance, type PhotoLine } from '../../utils/photo-lines';
import { isUnanswered } from '../../utils/natural-unit';
import { firstAllergenWords, questionSubject } from '../../utils/voice-meal-questions';
import type { VoiceQuestion } from '../../types/voice-meal';
import { SegmentedControl } from '../SegmentedControl';
import styles from './PhotoLineCard.module.css';

const FRACTIONS = [0.25, 0.5, 0.75, 1, 2];
const FRACTION_LABELS: Record<number, string> = { 0.25: '¼', 0.5: '½', 0.75: '¾', 1: '1', 2: '×2' };
const COUNTS = [1, 2, 3, 4];
/** Said once above the meal's list while any line is an estimate. */
export const LINES_LEGEND = '≈ estimated · tap to correct · Save confirms';
/** What a pack's chips count: its containers, a jar, a pouch or a box alike. */
const PACK_UNIT = 'Packs';

const same = (a: number, b: number) => Math.abs(a - b) < 1e-9;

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

/**
 * A pack's food asked apart (never estimated), said on the pack's line: it is not forgotten. The pack
 * refused, it is not asked (see VoiceQuestionCard): nothing to confirm.
 */
function stillAsked(q: VoiceQuestion, refused: boolean): string {
  if (refused) return `${questionSubject(q)}: not asked`;
  return `${questionSubject(q)}: ${firstAllergenWords(q) ? 'first time, confirm below' : 'confirm below'}`;
}

/**
 * How much, food by food; a lone estimate says where it comes from. What she ate is « She ate »'s
 * (a note on the photos included), never said here too.
 */
function amounts(line: PhotoLine, pieceNameOf?: PieceNameOf): string {
  const [first] = line.rows;
  if (first.scale!.pack) return line.rows.map((row) => `${row.name} ${amount(row, pieceNameOf)}`).join(' · ');
  const source = first.scale!.estimated ? (first.product?.piecesPerPack ? ', one bag' : ', a portion at her stage') : '';
  return `${amount(first, pieceNameOf)}${source}`;
}

/** A pack's foods still asked below it, said on its card; empty for any other line. */
function stillAskedOf(line: PhotoLine, asked: readonly VoiceQuestion[]): string {
  const pack = line.rows[0].scale!.pack;
  if (!pack) return '';
  const refused = line.rows[0].acceptance === 'refused';
  return asked.filter((q) => q.pack?.key === pack.key).map((q) => stillAsked(q, refused)).join(' · ');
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
      label: formatQuantity(pieces), factor: pieces / one, pressed: sameQuantity(row.quantity, pieces),
    }));
  }
  const factorChip = (factor: number, label: string): Chip => ({ label, factor, pressed: same(line.factor, factor) });
  if (steps === 'fraction') return FRACTIONS.map((f) => factorChip(f, FRACTION_LABELS[f]));
  const extra = COUNTS.some((n) => same(n, line.factor)) ? [] : [line.factor];
  return [...COUNTS, ...extra].sort((a, b) => a - b).map((n) => factorChip(n, String(n)));
}

interface Props {
  /** Its name among the meal's list entries (see MealFields). */
  entry?: string;
  /** The line drawn, and the whole meal it is a line of: a tap rescales its rows within it. */
  line: PhotoLine;
  items: MealItem[];
  onChange: (items: MealItem[]) => void;
  /** Its Remove was tapped, before the line goes: for focus to go on from where it stood (see MealFields). */
  onRemoved?: () => void;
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
 * One thing a photo showed eaten — a pouch with its foods, a food, a bag — its amount already
 * chosen. One tap rescales the whole line; « She ate » answers for all its foods together, as on a
 * row typed by hand, each apart from the other. Save confirms it as it is.
 */
export function PhotoLineCard({ entry, line, items, onChange, onRemoved, hintOf, pieceNameOf, gramsPerPieceOf, asked = [] }: Props) {
  const name = title(line);
  const titleId = useId();
  const ateId = useId();
  const tap = (factor: number) => onChange(setLine(items, line.id, factor));
  const notes = stillAskedOf(line, asked);
  return (
    // Where focus goes: a pick of a food on its own line (see MealFields; a pack's food is the
    // pack's), and a tap on the waiting Save while a row of it still asks (see EventModal).
    <div
      role="group"
      aria-label={name}
      data-entry={entry}
      className={styles.line}
      tabIndex={-1}
      data-food={line.rows[0].scale!.pack ? undefined : line.rows[0].foodId}
      data-line={line.id}
      data-open={line.rows.some(isUnanswered) || undefined}
    >
      <p id={titleId} className={styles.title}>{name}</p>
      <button
        type="button"
        className={styles.remove}
        onClick={() => {
          onRemoved?.();
          onChange(removeLine(items, line.id));
        }}
      >
        Remove
      </button>
      <p className={styles.amounts}>{amounts(line, pieceNameOf)}</p>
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
      {line.rows[0].scale!.pack && <p className={styles.label}>{PACK_UNIT}</p>}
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
      {/* What she ate, as on a row typed by hand: its own row under the amounts, heard with the line
          (« She ate Kabocha »). A tap never clears it, and never moves what is above it. */}
      <div className={styles.ate} role="group" aria-labelledby={`${ateId} ${titleId}`}>
        <span id={ateId} className={styles.label}>She ate</span>
        <SegmentedControl<Acceptance | 'none'>
          fill
          options={ACCEPTANCES}
          value={line.rows[0].acceptance ?? 'none'}
          onChange={(next) => onChange(setLineAcceptance(items, line.id, next as Acceptance))}
          labels={ACCEPTANCE_SHORT}
        />
      </div>
      {/* Last, under its answers: right above the questions it points to, and changing with « She
          ate » (« not asked ») with nothing below it to move. */}
      {notes && <p className={styles.notes}>{notes}</p>}
    </div>
  );
}
