import type { Food, SeedFood } from '../types/food';
import type { CatalogEntry } from '../types/voice-meal';

/**
 * The food list sent to the model: every seed food plus the family's own.
 * A catalog row shadows its seed row (keeping the seed's Japanese name);
 * entries are sorted by id so the prompt is deterministic.
 */
export function buildCatalog(foods: Food[], seed: readonly SeedFood[]): CatalogEntry[] {
  const seedById = new Map(seed.map((s) => [s.id, s]));
  const catalogIds = new Set(foods.map((f) => f.id));

  const fromCatalog = foods.map((f): CatalogEntry => {
    const nameJa = seedById.get(f.id)?.nameJa;
    return {
      id: f.id,
      name: f.name,
      ...(nameJa ? { nameJa } : {}),
      usageCount: f.usageCount,
      allergens: f.allergens,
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
    }));

  return [...fromCatalog, ...fromSeed].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Names include the family's own custom foods, typed by hand: like typed meal text, they must not
 * add a field (`|`), a line, or close the prompt's delimiters (`<` `>`).
 */
const cleanName = (name: string) => name.replace(/[\r\n]+/g, ' ').replace(/\|/g, '/').replace(/[<>]/g, '').trim();

/** One line per food: `id | name | nameJa | family uses: N` (`—` when no Japanese name). */
export function formatCatalogLines(entries: CatalogEntry[]): string {
  return entries
    .map((e) => `${e.id} | ${cleanName(e.name)} | ${e.nameJa ? cleanName(e.nameJa) : '—'} | family uses: ${e.usageCount}`)
    .join('\n');
}
