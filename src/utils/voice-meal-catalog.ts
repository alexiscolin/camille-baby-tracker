import type { Food, SeedFood } from '../types/food';
import type { CatalogEntry } from '../types/voice-meal';

/** The natural unit and piece weight, only when set: a catalog food has them joined from its seed row on read. */
const units = (food: Pick<Food, 'unit' | 'gramsPerPiece'>): Pick<CatalogEntry, 'unit' | 'gramsPerPiece'> => ({
  ...(food.unit ? { unit: food.unit } : {}),
  ...(food.gramsPerPiece ? { gramsPerPiece: food.gramsPerPiece } : {}),
});

/**
 * The food list sent to the model: every seed food plus the family's own.
 * A catalog row shadows its seed row (keeping the seed's Japanese name);
 * entries are sorted by id so the prompt is deterministic.
 */
export function buildCatalog(foods: Food[], seed: readonly SeedFood[]): CatalogEntry[] {
  const seedById = new Map(seed.map((s) => [s.id, s]));
  const catalogIds = new Set(foods.map((f) => f.id));

  const fromCatalog = foods.map((f): CatalogEntry => {
    const seedRow = seedById.get(f.id);
    return {
      id: f.id,
      name: f.name,
      ...(seedRow?.nameJa ? { nameJa: seedRow.nameJa } : {}),
      ...(seedRow ? { seed: true } : {}),
      usageCount: f.usageCount,
      allergens: f.allergens,
      ...units(f),
    };
  });

  const fromSeed = seed
    .filter((s) => !catalogIds.has(s.id))
    .map((s): CatalogEntry => ({
      id: s.id,
      name: s.name,
      nameJa: s.nameJa,
      usageCount: 0,
      allergens: s.allergens,
      ...units(s),
      seed: true,
    }));

  return [...fromCatalog, ...fromSeed].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Names include the family's own custom foods, typed by hand: like typed meal text, they must not
 * add a field (`|`), a line, or close the prompt's delimiters (`<` `>`).
 */
const cleanName = (name: string) => name.replace(/[\r\n]+/g, ' ').replace(/\|/g, '/').replace(/[<>]/g, '').trim();

/**
 * One line per food: `id | name | nameJa | family uses: N` (`—` when no Japanese name), then
 * `| unit: piece` or `| unit: ml` for a counted or poured food. A spooned food says nothing.
 */
export function formatCatalogLines(entries: CatalogEntry[]): string {
  return entries
    .map((e) => `${e.id} | ${cleanName(e.name)} | ${e.nameJa ? cleanName(e.nameJa) : '—'} | family uses: ${e.usageCount}`
      + (e.unit ? ` | unit: ${e.unit}` : ''))
    .join('\n');
}
