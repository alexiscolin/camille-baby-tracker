import type { Acceptance, FoodUnit, MealItem, MealSlot, SeedUnit } from './food';
import type { Allergen } from '../utils/allergens';

/** Typed meal descriptions are cut to this many characters before they reach the model. */
export const MAX_VOICE_TEXT_LENGTH = 1000;

/**
 * `unit`: counted or poured, from the seed (absent: spooned); `gramsPerPiece` sets its piece ceiling.
 * `seed`: the food has a seed row, so a count of it without a piece weight is asked, not taken at 30 g.
 */
export interface CatalogEntry { id: string; name: string; nameJa?: string; usageCount: number; /** Eaten at least once: refused foods count as used, not as introduced. */ introduced: boolean; allergens: Allergen[]; unit?: SeedUnit; gramsPerPiece?: number; seed?: true }
export type Weekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
export interface VoiceMealResponseItem { heard: string; foodId: string | null; newFoodName: string | null; alternatives: string[]; quantity: number | null; unit: FoodUnit | null; acceptance: Acceptance | null }
export interface VoiceMealResponse { transcript: string; mealSlot: MealSlot | null; time: string | null; daysAgo: number | null; weekday: Weekday | null; dayOfMonth: number | null; month: number | null; dayVague: boolean; multipleMeals: boolean; mentionsReaction: boolean; items: VoiceMealResponseItem[] }
/**
 * `unit`: the food's natural unit, which its amount is asked in once it is picked. `unit`,
 * `gramsPerPiece` and `seed`: what an amount kept on the question is checked against once picked.
 * `sibling`: offered only because its name holds the words heard, not named by the model.
 */
export interface FoodChoice { foodId: string; name: string; label: string; isNew?: true; unit?: SeedUnit; gramsPerPiece?: number; seed?: true; sibling?: true }
export interface VoiceQuestion {
  id: string;                       // stable key, never an array index
  heard: string;
  pick?: { kind: 'variant' | 'unknown'; choices: FoodChoice[] };  // open food question
  food?: FoodChoice;                // set once the food is settled
  amountOpen: boolean;              // true while the amount is still to answer
  quantity?: number; unit?: FoodUnit; acceptance?: Acceptance;  // unit alone: the unit the open amount is asked in
}
export type VoiceHint = 'reaction' | 'multiple-meals' | 'day-unclear' | 'day-changed' | 'time-rejected' | 'duplicate' | 'overflow' | 'empty';
export interface VoiceDraft { transcript: string; ready: MealItem[]; questions: VoiceQuestion[]; day?: string /* yyyy-MM-dd, only when it differs from formDay */; mealSlot?: MealSlot; time?: string; hints: VoiceHint[] }
/** `saidAt`: when the words were complete (recording stopped, Analyse tapped), the anchor of a relative day; `now`: when the answer came, for the "later than now" check. */
export interface DraftContext { catalog: CatalogEntry[]; existingFoodIds: string[]; capacity: number; allowSlotTime: boolean; formDay: string; formTime: string /* HH:mm */; now: Date; saidAt: Date }
export type VoiceAnswer = { type: 'food'; choice: FoodChoice } | { type: 'amount'; quantity: number } | { type: 'remove' };
export type VoiceInput = { kind: 'audio'; blob: Blob; mimeType: string } | { kind: 'text'; text: string };
export type VoiceErrorKind = 'mic-denied' | 'mic-unsupported' | 'interrupted' | 'offline' | 'connection' | 'limit' | 'auth' | 'unavailable' | 'bad-response' | 'outdated' | 'browser-unsupported';
