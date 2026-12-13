import type { LabelIssue, ProductLabel } from '../types/food';
import { allergenLabel } from './allergens';

/** One line of a pack's facts; `warning`: the line the parent must not miss. */
export interface LabelLine { text: string; warning?: true }

/** Three significant digits: 382 kcal, 6.5 kcal, 0.34 mg. */
const shown = (n: number) => String(Number(n.toPrecision(3)));

/**
 * Why a product won't count, and what to do about it when the parent can: before adding it, since
 * a saved product is not completed by a later photo.
 */
const ISSUE_LINES: Record<LabelIssue, string> = {
  'no-table': "No nutrition table on the photos: it won't count in the nutrient charts. To count it, remove this and add photos of the front and back together.",
  'no-weight': "The table gives no serving weight: it won't count in the nutrient charts.",
  powder: "The table is for the powder, not the prepared food: it won't count in the nutrient charts.",
  unreadable: "The table didn't read cleanly: it won't count in the nutrient charts. To count it, remove this and retake the back, flat and sharp, with the front.",
};

/** The pack's own line, on its own basis, so it reads as the pack does: energy, then iron, calcium and vitamin D when printed. */
function packLine({ basis, energyKcal, ironMg, calciumMg, vitaminDUg }: NonNullable<ProductLabel['printed']>): string {
  const values = [
    `${shown(energyKcal)} kcal`,
    ...(ironMg > 0 ? [`iron ${shown(ironMg)} mg`] : []),
    ...(calciumMg > 0 ? [`calcium ${shown(calciumMg)} mg`] : []),
    ...(vitaminDUg > 0 ? [`vitamin D ${shown(vitaminDUg)} µg`] : []),
  ];
  return `Pack, ${basis}: ${values.join(', ')}.`;
}

function countedLine({ unit, gramsPerPiece }: ProductLabel): string {
  if (unit === 'piece' && gramsPerPiece !== null) return `Counted as ${shown(gramsPerPiece)} g a piece.`;
  if (unit === 'ml') return 'Counted in ml.';
  return 'No piece weight on the pack.';
}

function allergenLine({ allergens }: ProductLabel): string {
  if (allergens === null) return 'Allergen list not on the photos: check the pack before adding.';
  if (allergens.length === 0) return 'Label allergens: none.';
  return `Label allergens: ${allergens.map((a) => allergenLabel(a).toLowerCase()).join(', ')}.`;
}

/**
 * What a new product's pack gives, for the parent to check against the pack before it is added:
 * its values as printed and how it will be counted, or why it won't count; then its allergens,
 * unknown said as unknown. `warning`: the line the parent must not miss.
 */
export function labelLines(product: ProductLabel): LabelLine[] {
  const counts = product.nutrients
    ? [...(product.printed ? [{ text: packLine(product.printed) }] : []), { text: countedLine(product) }]
    : [{ text: ISSUE_LINES[product.issue ?? 'no-table'], warning: true as const }];
  const allergens = allergenLine(product);
  return [...counts, product.allergens === null ? { text: allergens, warning: true } : { text: allergens }];
}
