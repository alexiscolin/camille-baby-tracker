import { useId, useState } from 'react';
import { ACCEPTANCE_SHORT, ACCEPTANCES, type Acceptance, type MealItem, type PieceName } from '../../types/food';
import { chipsFor, formatAmount, formatQuantity, parseQuantity, sameQuantity } from '../../utils/amount-format';
import { keepFocus } from '../../utils/keep-focus';
import { removeLine, setLine, setLineAcceptance, setLineQuantity, type PhotoLine } from '../../utils/photo-lines';
import { isUnanswered } from '../../utils/natural-unit';
import { validAmount } from '../../utils/voice-meal-amount';
import { firstAllergenWords, questionSubject } from '../../utils/voice-meal-questions';
import type { VoiceQuestion } from '../../types/voice-meal';
import { AmountField, AmountFieldHint, NOT_A_NUMBER } from '../AmountField';
import { SegmentedControl } from '../SegmentedControl';
import styles from './PhotoLineCard.module.css';

/** A lone portion in grams: parts of it, and twice it. */
const FRACTIONS = [0.25, 0.5, 0.75, 1, 2];
/** One container (a jar, a pouch): parts of it; more is typed. */
const PACK_FRACTIONS = [0.25, 0.5, 1];
const FRACTION_LABELS: Record<number, string> = { 0.25: '¼', 0.5: '½', 0.75: '¾', 1: '1', 2: '×2' };
/** A pack of portions (frozen blocks, a set of jars): how many she had; more is typed. */
const PORTIONS = [1, 2, 3];
/** A bag: counts of its pieces. */
const COUNTS = [1, 2, 3, 4];
/** Said once above the meal's list while any line is an estimate. */
export const LINES_LEGEND = '≈ estimated · tap to correct · Save confirms';
/** Said under a typed amount past what a meal holds (see validAmount): nothing is recorded. */
const TOO_MUCH = 'Too much for one meal';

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
 * (½ is half an egg, never half the estimate), each setting the factor that makes that many. A pack
 * of portions counts them (1 · 2 · 3), one container offers parts of it (¼ · ½ · 1), a portion in
 * grams parts of it and twice it; a bag, counts of its pieces, its own count among them (a bag of 6).
 * Whatever the amount, a line keeps its chips: what is typed never adds one nor takes one away.
 */
function chipsOf(line: PhotoLine, gramsPerPieceOf?: GramsPerPieceOf): Chip[] {
  const [row] = line.rows;
  const { one, steps, pack } = row.scale!;
  if (countedAlone(row)) {
    return chipsFor('piece', gramsPerPieceOf?.(row.foodId)).map((pieces) => ({
      label: formatQuantity(pieces), factor: pieces / one, pressed: sameQuantity(row.quantity, pieces),
    }));
  }
  const factorChip = (factor: number, label: string): Chip => ({ label, factor, pressed: same(line.factor, factor) });
  const counted = (counts: number[]) => counts.map((n) => factorChip(n, String(n)));
  const parts = (fractions: number[]) => fractions.map((f) => factorChip(f, FRACTION_LABELS[f]));
  if (pack) return steps === 'count' ? counted(PORTIONS) : parts(PACK_FRACTIONS);
  if (steps === 'fraction') return parts(FRACTIONS);
  const bag = row.product?.piecesPerPack;
  return counted(bag === undefined || COUNTS.includes(bag) ? COUNTS : [...COUNTS, bag].sort((a, b) => a - b));
}

/**
 * A line's free amount, in its chips' unit: a pack's portions or packs, setting all its rows as a
 * chip would; a lone food's own unit (g, or its pieces by their noun), set exactly as typed. `fits`:
 * up to its largest chip, as that chip records it (a bag of 12, three portions of 180 g); past it,
 * the bounds of an amount said for a meal (see validAmount), a pack's weighed in its grams.
 */
interface TypedAmount { unit: string; value: number; set: (items: MealItem[], value: number) => MealItem[]; fits: (value: number) => boolean }

function typedAmountOf(line: PhotoLine, chips: Chip[], pieceNameOf?: PieceNameOf, gramsPerPieceOf?: GramsPerPieceOf): TypedAmount {
  const [row] = line.rows;
  const { one, pack, steps } = row.scale!;
  // A chip sets a factor of the line's one: in a lone food's own unit, that many times its one.
  const largest = Math.max(...chips.map((chip) => chip.factor)) * (pack ? 1 : one);
  const fitsOr = (withinMeal: (value: number) => boolean) => (value: number) => value <= largest + 1e-9 || withinMeal(value);
  if (pack) {
    return {
      unit: steps === 'count' ? 'portions' : 'packs',
      value: line.factor,
      set: (items, value) => setLine(items, line.id, value),
      fits: fitsOr((value) => validAmount(value * pack.grams, 'g', undefined) !== null),
    };
  }
  const set = (items: MealItem[], value: number) => setLineQuantity(items, line.id, value);
  if (row.unit !== 'piece') {
    return { unit: row.unit, value: row.quantity, set, fits: fitsOr((value) => validAmount(value, row.unit, undefined) !== null) };
  }
  const gramsPerPiece = gramsPerPieceOf?.(row.foodId) ?? row.product?.gramsPerPiece ?? undefined;
  return {
    unit: pieceNameOf?.(row.foodId)?.other ?? row.pieceName?.other ?? 'pieces',
    value: row.quantity,
    set,
    fits: fitsOr((value) => validAmount(value, 'piece', gramsPerPiece === undefined ? undefined : { gramsPerPiece }) !== null),
  };
}

/** How the field is heard, its unit said in full: « Amount in grams », « Amount in portions ». */
const fieldLabel = (unit: string) => `Amount in ${unit === 'g' ? 'grams' : unit}`;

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
  const hintId = useId();
  const pack = line.rows[0].scale!.pack;
  const tap = (factor: number) => onChange(setLine(items, line.id, factor));
  const notes = stillAskedOf(line, asked);
  const chips = chipsOf(line, gramsPerPieceOf);
  const typed = typedAmountOf(line, chips, pieceNameOf, gramsPerPieceOf);
  const estimated = line.rows.some((row) => row.scale!.estimated);

  /**
   * Drawn from the meal, the field shows the line's amount while no chip does, as a row prints it
   * (« 5 » portions, « 1½ », « 0.17 »), else nothing. It follows the amount whenever it changes from
   * elsewhere; what it recorded itself stays as typed (« 1/6 »), and typing changes neither.
   */
  const recorded = chips.some((chip) => chip.pressed) ? '' : formatQuantity(typed.value);
  const [text, setText] = useState(recorded);
  const [shown, setShown] = useState(recorded);
  /** The amount the field's own text recorded, while the line stands at it. */
  const [own, setOwn] = useState<number | null>(null);
  /** The text is the parent's, typed since the field last drew or recorded it: only then is it recorded. */
  const [typing, setTyping] = useState(false);
  if (shown !== recorded) {
    setShown(recorded);
    if (own === null || !sameQuantity(own, typed.value)) {
      setText(recorded);
      setOwn(null);
      setTyping(false);
    }
  }
  const parsed = parseQuantity(text);
  const problem = text === '' ? null : parsed === null ? NOT_A_NUMBER : typed.fits(parsed) ? null : TOO_MUCH;

  /**
   * The typed text is an amount once the parent is done with it: on Enter, or when focus leaves the
   * field; never per keystroke. Not an amount, zero or past a meal: nothing recorded, the text kept as
   * typed with why. Left untouched (the text it was drawn with is rounded: never the amount itself),
   * nothing to record. The amount it stands at, typed: an estimate is confirmed, as a chip tap
   * confirms it; a confirmed amount has nothing to record.
   */
  function commit() {
    if (!typing || parsed === null || problem !== null) return;
    setTyping(false);
    if (sameQuantity(parsed, typed.value) && !estimated) return;
    setOwn(parsed);
    onChange(typed.set(items, parsed));
  }
  return (
    // Where focus goes: a pick of a food on its own line (see MealFields; a pack's food is the
    // pack's), and a tap on Save while a row of it still asks, or while its field holds what records
    // nothing, which Save would otherwise drop unseen (see EventModal).
    <div
      role="group"
      aria-label={name}
      data-entry={entry}
      className={styles.line}
      tabIndex={-1}
      data-food={line.rows[0].scale!.pack ? undefined : line.rows[0].foodId}
      data-line={line.id}
      data-open={line.rows.some(isUnanswered) || problem !== null || undefined}
      // The field its chips and « She ate » keep focus on (see keepFocus): a tap decides alone.
      data-focus-scope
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
          chips as « Served » is above a typed row's: its portions, or its containers. */}
      {pack && <p className={styles.label}>{line.rows[0].scale!.steps === 'count' ? 'Portions' : 'Packs'}</p>}
      <div className={styles.chips}>
        {chips.map((chip) => (
          <button
            key={chip.label}
            type="button"
            className={styles.chip}
            aria-pressed={chip.pressed}
            onMouseDown={keepFocus}
            onClick={() => {
              setText('');
              setOwn(null);
              setTyping(false);
              tap(chip.factor);
            }}
          >
            {chip.label}
          </button>
        ))}
      </div>
      {/* When no chip fits: typed, in the chips' unit. Its own row under them: it never pushes them. */}
      <div className={styles.typed}>
        <AmountField
          label={fieldLabel(typed.unit)}
          unit={typed.unit}
          // Empty, a pill with its unit alone reads as a label: it says it is typed in.
          placeholder="Other"
          text={text}
          onText={(next) => {
            setText(next);
            setTyping(true);
          }}
          onDone={commit}
          onBlur={commit}
          invalid={problem !== null}
          hintId={hintId}
        />
        {/* Its line kept while nothing is wrong: a hint appearing or cleared never moves « She ate ». */}
        <div className={styles.hintLine}>{problem && <AmountFieldHint id={hintId}>{problem}</AmountFieldHint>}</div>
      </div>
      {/* What she ate, as on a row typed by hand: its own row under the amounts, heard with the line
          (« She ate Kabocha »). A tap never clears it, and never moves what is above it. */}
      <div className={styles.ate} role="group" aria-labelledby={`${ateId} ${titleId}`}>
        <span id={ateId} className={styles.label}>She ate</span>
        <SegmentedControl<Acceptance | 'none'>
          fill
          keepFocus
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
