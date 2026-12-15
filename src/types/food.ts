import type { Timestamp } from 'firebase/firestore';
import type { Allergen } from '../utils/allergens';
import type { BaseEvent } from './events';

/** Nutrient values are always per 100 g of the food. */
export interface Nutrients {
  energyKcal: number;
  proteinG: number;
  fatG: number;
  /** Available carbohydrate, excluding fibre. */
  carbsG: number;
  fiberG: number;
  sugarsG: number;
  ironMg: number;
  calciumMg: number;
  zincMg: number;
  sodiumMg: number;
  potassiumMg: number;
  vitaminAUgRae: number;
  vitaminCMg: number;
  vitaminDUg: number;
  vitaminB12Ug: number;
  folateUg: number;
}

export const NUTRIENT_KEYS = [
  'energyKcal', 'proteinG', 'fatG', 'carbsG', 'fiberG', 'sugarsG',
  'ironMg', 'calciumMg', 'zincMg', 'sodiumMg', 'potassiumMg',
  'vitaminAUgRae', 'vitaminCMg', 'vitaminDUg', 'vitaminB12Ug', 'folateUg',
] as const satisfies readonly (keyof Nutrients)[];

export type NutrientKey = (typeof NUTRIENT_KEYS)[number];

/** Why a product read from its pack counts no nutrients: shown to the parent with what to do. */
export type LabelIssue = 'no-table' | 'no-weight' | 'powder' | 'unreadable';

/** The table as printed, on its own basis (« 1袋(3.4g・2枚)あたり »): what the parent checks against the pack. */
export interface PrintedLabel { basis: string; energyKcal: number; ironMg: number; calciumMg: number; vitaminDUg: number }

/**
 * A packaged product as its own label describes it (photos only), checked by parseProductLabel.
 * `allergens`: its allergen declaration; null when that was not on the photos, never read as none.
 * `nutrients`: per 100 g (100 ml for a drink); null, with `issue` saying why, when the table was
 * missing or could not be trusted. `unit`: piece with a piece weight, ml for a drink, else spooned.
 * `printed`: the table as printed, set exactly when `nutrients` is.
 */
export interface ProductLabel {
  nameJa?: string;
  group: FoodGroup;
  allergens: Allergen[] | null;
  nutrients: Nutrients | null;
  unit?: SeedUnit;
  gramsPerPiece: number | null;
  /** Pieces in one bag (« 2枚×12袋 » → 2): one bag is what a photo meal starts it at. Absent: unknown. */
  piecesPerPack?: number;
  printed?: PrintedLabel;
  issue?: LabelIssue;
}

export const FOOD_GROUPS = [
  'grain', 'vegetable', 'fruit', 'protein', 'dairy', 'fat', 'other',
] as const;
export type FoodGroup = (typeof FOOD_GROUPS)[number];

/**
 * The guide's three nutrition groups (主食・副菜・主菜) over the catalog's seven,
 * plus a row for what fits none of them.
 */
export const NUTRITION_GROUPS: { title: string; groups: readonly FoodGroup[] }[] = [
  { title: 'Energy', groups: ['grain'] },
  { title: 'Vitamins & minerals', groups: ['vegetable', 'fruit'] },
  { title: 'Protein', groups: ['protein', 'dairy'] },
  { title: 'Other', groups: ['fat', 'other'] },
];

/** 1: 初期 5-6mo, 2: 中期 7-8mo, 3: 後期 9-11mo, 4: 完了期 12-18mo. */
export type WeaningStage = 1 | 2 | 3 | 4;

/** The first month of 初期, in the guide's order: porridge → vegetables and fruit → protein. */
export type WeaningPhase = 'porridge' | 'vegetables' | 'proteins';

export const MEAL_SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

export const MEAL_SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
};
export type Acceptance = 'all' | 'most' | 'half' | 'taste' | 'refused';
/** tsp is 小さじ = 5 ml, the unit Japanese weaning guidance is written in. */
export type FoodUnit = 'tsp' | 'g' | 'ml' | 'piece';

/**
 * How a food is naturally given: spooned (tsp, the default), counted (piece) or poured (ml).
 * A food starts at, and a vague amount is asked in, this unit. Never grams.
 */
export type NaturalUnit = 'tsp' | 'piece' | 'ml';
/** A natural unit written in the seed: tsp is the default and is left out. */
export type SeedUnit = Exclude<NaturalUnit, 'tsp'>;

export type ReactionSymptom =
  | 'rash_local' | 'hives' | 'swelling' | 'vomiting'
  | 'diarrhea' | 'cough' | 'wheezing' | 'lethargy' | 'other';

export type ReactionSeverity = 'mild' | 'moderate' | 'severe';

/** Symptoms that trigger the static emergency reminder. */
export const SYSTEMIC_SYMPTOMS: readonly ReactionSymptom[] = [
  'hives', 'swelling', 'wheezing', 'lethargy',
];

export interface Reaction {
  symptoms: ReactionSymptom[];
  severity: ReactionSeverity;
  onsetMinutes?: number;
  resolvedMinutes?: number;
  suspectedFoodIds: string[];
  note?: string;
}

/** How a counted food's piece is named, singular and plural: « egg » / « eggs ». */
export interface PieceName { one: string; other: string }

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

export interface MealItem {
  foodId: string;
  /** Denormalised label at logging time, so history survives a rename. */
  name: string;
  quantity: number;
  unit: FoodUnit;
  acceptance?: Acceptance;
  firstTry?: boolean;
  /** In memory only: a new food read from its pack, created with its label on Save. Never saved on the meal. */
  product?: ProductLabel;
  /** In memory only: the photo line this row is drawn on. Never saved on the meal. */
  scale?: MealScale;
  /** Saved on the meal: the parent did not say how much, so `quantity` is not an amount. */
  amountUnknown?: true;
  /** In memory only: the amount is still being asked. Never saved on the meal. */
  amountOpen?: true;
  /** In memory only: the unit is still being asked. Never saved on the meal. */
  unitOpen?: true;
  /** In memory only: the amount was carried over from an earlier meal. Never saved on the meal. */
  remembered?: true;
  /**
   * In memory only: she was heard to refuse it, which no tap has confirmed: the row still asks, its
   * Refused lit, until the parent taps it. Never saved on the meal.
   */
  refusalHeard?: true;
  /** In memory only: the weight of one piece this row was sized with. Never saved on the meal. */
  pieceGrams?: number;
  /**
   * In memory only: how a family food (never a seed food) is given, as its choice said it (the
   * model's judgment, or its label's): taught to a food with no unit yet at Save, whatever the
   * amount. Never saved on the meal.
   */
  foodUnit?: NaturalUnit;
  /** In memory only: the noun one piece of it is called, with `foodUnit` piece. Never saved on the meal. */
  pieceName?: PieceName;
  /**
   * In memory only: where the row stands in the meal's one list (rows, a photo's lines and open
   * questions alike), in the order its food came; a row a question became keeps the question's.
   * Never saved on the meal: the meal is saved in this order instead.
   */
  seq?: number;
  /** In memory only: the words a dictated or photographed food was heard or read as. Never saved on the meal. */
  heard?: string;
  /** In memory only: where `heard` came from, as its question said (see VoiceQuestion.heardIn). Never saved on the meal. */
  heardIn?: WordsSource;
  /**
   * In memory only: the foods its question offered, the one picked among them, kept on the row so
   * a wrong one is swapped in place. Never saved on the meal.
   */
  choices?: FoodChoice[];
  /**
   * In memory only: the pack this food was read from and asked apart from (a first allergen in a
   * jar): eaten as the pack is, its amount not known, a row of that pack's (see lineKey) beside the
   * same food from another pack or eaten on its own. Never saved on the meal.
   */
  partOf?: PackRef;
  /**
   * In memory only: what she ate of a `partOf` food before its pack was refused, given back when the
   * pack is eaten again. Absent when the parent refused it: their Refused stands. Never saved on the meal.
   */
  ownAcceptance?: Acceptance;
}

/**
 * Where a food's words came from: printed on a pack's label, seen in a photo (an egg on a plate),
 * typed with « Describe », or said. The form says which before the words: a photo's words, or a
 * typed description's, were never heard.
 */
export type WordsSource = 'label' | 'photo' | 'typed' | 'voice';

/** The fields a row keeps in memory only, to ask and draw it while the meal is edited (see each). */
type InMemoryMealFields =
  | 'product' | 'scale' | 'amountOpen' | 'unitOpen' | 'remembered' | 'refusalHeard' | 'pieceGrams'
  | 'foodUnit' | 'pieceName' | 'seq' | 'heard' | 'heardIn' | 'choices' | 'partOf' | 'ownAcceptance';

/** A meal's row as saved: by its type, nothing the form keeps in memory is ever saved by mistake. */
export type StoredMealItem = Omit<MealItem, InMemoryMealFields>;

/**
 * What a food's plausible amount is sized from: its seed row's portion fields. `gramsPerTsp` is
 * absent for a family food without a seed row, which then has no portion to estimate from.
 * `ceilingGrams`: the grams past which it passes a daily upper limit (liver: vitamin A).
 */
export type PortionFood = Pick<SeedFood, 'id' | 'group' | 'allergens' | 'gramsPerPiece'> & {
  gramsPerTsp?: number;
  energyKcal?: number;
  unit?: NaturalUnit;
  ceilingGrams?: number;
};

/** What she ate, in the order a meal row offers it. */
export const ACCEPTANCES = ['all', 'most', 'half', 'taste', 'refused'] as const satisfies readonly Acceptance[];

/** What she ate, short enough for one row of a phone (« She ate » on a meal row): the full labels show in its summary. */
export const ACCEPTANCE_SHORT: Record<Acceptance, string> = {
  all: 'All',
  most: 'Most',
  half: 'Half',
  taste: 'A taste',
  refused: 'Refused',
};

/** What she ate, as a parent says it. */
export const ACCEPTANCE_LABELS: Record<Acceptance, string> = {
  all: 'Ate it all',
  most: 'Most of it',
  half: 'About half',
  taste: 'Just a taste',
  refused: 'Refused',
};

/**
 * A photo line: `quantity = one × factor`, its chips setting the factor, as fractions of the whole
 * (¼ … ×2) or as a count (1 … 4); a counted food on its own, as its own pieces (½ is half an egg).
 * `estimated`: printed nowhere, shown « ≈ » until a chip is tapped.
 * `pack`: the product the row was read from (`key`: its name's nameKey; `grams`: one container),
 * whose rows move together; `guessed`: its weight was not on the photos.
 */
export interface MealScale {
  one: number;
  steps: 'fraction' | 'count';
  estimated: boolean;
  pack?: { key: string; name: string; grams: number; guessed: boolean };
}

/** A pack a food was read from, as its line is keyed (`key`, its name's nameKey) and titled (`name`). */
export type PackRef = Pick<NonNullable<MealScale['pack']>, 'key' | 'name'>;

export const FOOD_STATUSES = [
  'untried', 'safe', 'watch', 'suspected', 'confirmed_allergy', 'avoid',
] as const;
export type FoodStatus = (typeof FOOD_STATUSES)[number];

/** A food the family has actually used. Reference data lives in food-seed.ts. */
export interface Food {
  id: string;
  name: string;
  group: FoodGroup;
  allergens: Allergen[];
  gramsPerTsp: number;
  minStage: WeaningStage;
  status: FoodStatus;
  statusUpdatedAt?: Timestamp;
  usageCount: number;
  exposureCount: number;
  firstTriedAt?: Timestamp;
  lastTriedAt?: Timestamp;
  reactionEventIds: string[];
  nutrients?: Nutrients;
  nutrientSource: 'seed' | 'manual';
  sourceRef?: string;
  /**
   * A seed food's are joined from its seed row by id when the catalog is read, in memory only:
   * never written to Firestore, so a correction to the seed reaches every family and every past
   * meal. A family food with no seed row (a product read from its pack) keeps its own, written
   * and read back.
   */
  unit?: NaturalUnit;
  gramsPerPiece?: number;
  /** How one piece is called, joined from the seed like `unit`. */
  pieceName?: PieceName;
  nameJa?: string;
  /** The amount last logged for this food, to start the next one from. */
  lastAmount?: LastAmount;
}

/** The amount and unit last logged for a food, and when. */
export interface LastAmount {
  quantity: number;
  unit: FoodUnit;
  at: Timestamp;
}

/** A food's natural unit, piece weight and piece name. */
export type NaturalUnitFields = Pick<Food, 'unit' | 'gramsPerPiece' | 'pieceName'>;

/** One row of the committed reference table. */
export interface SeedFood {
  id: string;
  name: string;
  /** The name on a Japanese label or shelf, shown under the English name. */
  nameJa: string;
  group: FoodGroup;
  allergens: Allergen[];
  gramsPerTsp: number;
  minStage: WeaningStage;
  /** Hard age floor in months, independent of stage and progress (honey: 12). */
  minAgeMonths?: number;
  /** One-line preparation or safety caveat shown with suggestions. ≤ 120 chars. */
  note?: string;
  /** `false` keeps the food loggable but never suggested (drinks, seasonings, oils, textures). */
  suggest?: false;
  /** How the food is measured: spooned (tsp), counted (piece) or poured (ml). */
  unit: NaturalUnit;
  /** What one piece is called, singular and plural: "egg" / "eggs". Only a counted food has one. */
  pieceName?: PieceName;
  /**
   * Edible weight in grams of one piece as it is usually given or sold: one senbei, one slice of
   * bread, one egg. Absent: the food is never offered in pieces (a dictated count of it is asked
   * instead), and a piece row saved before weighs nothing rather than a guess. A food can have one
   * while it is spooned.
   */
  gramsPerPiece?: number;
  nutrients: Nutrients;
  sourceRef: string;
}

export interface MealEvent extends BaseEvent {
  type: 'meal';
  mealSlot: MealSlot;
  items: StoredMealItem[];
  reaction?: Reaction;
}

export const MAX_MEAL_ITEMS = 12;
/** firestore.rules caps a food name at 100 characters. */
export const MAX_FOOD_NAME_LENGTH = 100;

/** Meal time applied when a slot is said without a time. Also sets the slot boundaries for a new meal (see `slotForTime`). */
export const DEFAULT_SLOT_TIMES: Record<MealSlot, string> = {
  breakfast: '08:00',
  lunch: '12:00',
  snack: '16:00',
  dinner: '18:00',
};
