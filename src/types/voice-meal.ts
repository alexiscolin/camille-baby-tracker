import type { Acceptance, FoodUnit, MealItem, MealScale, MealSlot, PackRef, PieceName, PortionFood, NaturalUnit, ProductLabel, WeaningStage } from './food';
import type { Allergen } from '../utils/allergens';

/** Typed meal descriptions are cut to this many characters before they reach the model. */
export const MAX_VOICE_TEXT_LENGTH = 1000;

/**
 * `unit`: counted or poured, spooned or not yet known: from the seed row or a unit learned for a family food (absent: a seed food is spooned, a family food is asked; `tsp` is spooned too); `gramsPerPiece` sets its piece ceiling.
 * `seed`: the food has a seed row, so a count of it without a piece weight is asked, not taken at 30 g.
 */
/**
 * `fromLabel`: a family food counted from its own pack label (its nutrients), never from a guessed weight.
 * `portion`: its seed row's portion fields, what a photo meal sizes a plausible amount from.
 */
export interface CatalogEntry { id: string; name: string; nameJa?: string; usageCount: number; /** Eaten at least once: refused foods count as used, not as introduced. */ introduced: boolean; allergens: Allergen[]; unit?: NaturalUnit; gramsPerPiece?: number; pieceName?: PieceName; seed?: true; fromLabel?: true; portion?: PortionFood }
export type Weekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
/**
 * `foodUnit`: how the model says the food is given, for a new food or a family food of unknown
 * unit; `pieceName`: the singular noun of one piece (checked by pieceNameFrom). Both null when not said.
 * `product`: photos only, a whole product's label as read and checked (parseProductLabel).
 * `pack`, `packContent`, `share`: photos only, for a food taken from a prepared product's ingredient
 * list: that product's printed name, its 内容量 as printed, and the % printed beside this food.
 */
export interface VoiceMealResponseItem { heard: string; foodId: string | null; newFoodName: string | null; alternatives: string[]; quantity: number | null; unit: FoodUnit | null; acceptance: Acceptance | null; foodUnit: NaturalUnit | null; pieceName: string | null; product?: ProductLabel; pack?: string; packContent?: string; share?: number }
/** `labelAllergens`: photos only, the allergens a label declares (its allergen box, 「一部に〇〇を含む」). */
export interface VoiceMealResponse { transcript: string; mealSlot: MealSlot | null; time: string | null; daysAgo: number | null; weekday: Weekday | null; dayOfMonth: number | null; month: number | null; dayVague: boolean; multipleMeals: boolean; mentionsReaction: boolean; items: VoiceMealResponseItem[]; labelAllergens?: Allergen[] }
/**
 * `unit`: the food's natural unit, which its amount is asked in once it is picked. `unit`,
 * `gramsPerPiece` and `seed`: what an amount kept on the question is checked against once picked.
 * `sibling`: offered only because its name holds the words heard, not named by the model.
 * `product`: a new food read from its pack (photos), created with its label on Save. `fromLabel`:
 * counted from a pack label, so never in pieces without a piece weight.
 * `scale`: photos only, the line its row joins once picked, at `factor` (default 1) times its `one`.
 * `unitFromModel`: `unit` is the model's judgment (a new food, or a family food with no unit yet),
 * not the seed's, its label's or one the family gave: the parent may switch it, and the switch wins.
 */
export interface FoodChoice { foodId: string; name: string; label: string; isNew?: true; unit?: NaturalUnit; gramsPerPiece?: number; pieceName?: PieceName; seed?: true; fromLabel?: true; sibling?: true; product?: ProductLabel; scale?: MealScale; factor?: number; unitFromModel?: true }
export interface VoiceQuestion {
  id: string;                       // stable key, never an array index
  heard: string;
  pick?: { kind: 'variant' | 'unknown'; choices: FoodChoice[] };  // open food question
  food?: FoodChoice;                // set once the food is settled
  amountOpen: boolean;              // true while the amount is still to answer
  quantity?: number; unit?: FoodUnit; acceptance?: Acceptance;  // unit alone: the unit the open amount is asked in
  /** Why a variant is asked: the allergens its food would be the family's first of (none eaten in any food yet). */
  firstAllergens?: Allergen[];
  /** Photos only: the pack its food was read from, asked apart from the pack's line. */
  pack?: PackRef;
  /** In the form: where it stands in the meal's one list (see MealItem.seq). */
  seq?: number;
  /** In a draft: how many of the draft's ready rows were said before it, the order the form keeps. */
  afterRows?: number;
}
export type VoiceHint = 'reaction' | 'multiple-meals' | 'day-unclear' | 'day-changed' | 'time-rejected' | 'duplicate' | 'overflow' | 'full' | 'empty' | 'label-allergens';
/** `labelAllergens`: allergens a label declares that no food of the meal carries (photos only). */
export interface VoiceDraft { transcript: string; ready: MealItem[]; questions: VoiceQuestion[]; day?: string /* yyyy-MM-dd, only when it differs from formDay */; mealSlot?: MealSlot; time?: string; hints: VoiceHint[]; labelAllergens?: Allergen[] }
/** `saidAt`: when the words were complete (recording stopped, Analyse tapped), the anchor of a relative day; `now`: when the answer came, for the "later than now" check. */
/** `stage`: photos only, her weaning stage at the meal, which plausible amounts are sized for. */
export interface DraftContext { catalog: CatalogEntry[]; existingFoodIds: string[]; capacity: number; allowSlotTime: boolean; formDay: string; formTime: string /* HH:mm */; now: Date; saidAt: Date; stage?: WeaningStage }
/**
 * `amount`: what she ate, in `unit` when the question did not know it or the parent picked another.
 * `refused`: served, not eaten. `unknown`: eaten, no amount known. Their `unit`: one the parent picked.
 */
export type VoiceAnswer = { type: 'food'; choice: FoodChoice } | { type: 'amount'; quantity: number; unit?: FoodUnit } | { type: 'refused'; unit?: FoodUnit } | { type: 'unknown'; unit?: FoodUnit } | { type: 'remove' };
export type VoiceInput = { kind: 'audio'; blob: Blob; mimeType: string } | { kind: 'text'; text: string };
/** Photos already re-encoded (JPEG, no metadata), in the order picked. */
export type PhotoInput = { kind: 'images'; images: Blob[] };
export type MealInput = VoiceInput | PhotoInput;
/** `usage`: the model's token counts when it sent them; the eval shows them, the app ignores them. */
export interface PhotoAnalysis { response: VoiceMealResponse; usage: { promptTokens: number; outputTokens: number } | null }
export type VoiceErrorKind = 'mic-denied' | 'mic-unsupported' | 'interrupted' | 'offline' | 'connection' | 'limit' | 'auth' | 'unavailable' | 'bad-response' | 'outdated' | 'browser-unsupported';
/** What a meal analysis can end in: a voice error, or a picked photo the browser cannot read. */
export type MealErrorKind = VoiceErrorKind | 'photo-unreadable';
