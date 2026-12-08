import type { Food, SeedFood } from '../types/food';
import { countedFromLabel } from './meal-nutrition';
import type { CatalogEntry } from '../types/voice-meal';
import { unitFields } from './natural-unit';
import { toPortionFood } from './photo-amounts';

/**
 * The food list sent to the model: every seed food plus the family's own. A catalog food has its
 * natural unit and piece weight joined from its seed row on read; a family product keeps its own,
 * and its own Japanese name. A catalog row shadows its seed row (keeping the seed's Japanese name);
 * entries are sorted by id so the prompt is deterministic.
 */
export function buildCatalog(foods: Food[], seed: readonly SeedFood[]): CatalogEntry[] {
  const seedById = new Map(seed.map((s) => [s.id, s]));
  const catalogIds = new Set(foods.map((f) => f.id));

  const fromCatalog = foods.map((f): CatalogEntry => {
    const seedRow = seedById.get(f.id);
    const nameJa = seedRow ? seedRow.nameJa : f.nameJa;
    return {
      id: f.id,
      name: f.name,
      ...(nameJa ? { nameJa } : {}),
      ...(seedRow ? { seed: true } : {}),
      ...(countedFromLabel(f) ? { fromLabel: true } : {}),
      ...(seedRow ? { portion: toPortionFood(seedRow) } : {}),
      usageCount: f.usageCount,
      introduced: Boolean(f.firstTriedAt),
      allergens: f.allergens,
      ...unitFields(f),
    };
  });

  const fromSeed = seed
    .filter((s) => !catalogIds.has(s.id))
    .map((s): CatalogEntry => ({
      id: s.id,
      name: s.name,
      nameJa: s.nameJa,
      usageCount: 0,
      introduced: false,
      allergens: s.allergens,
      ...unitFields(s),
      seed: true,
      portion: toPortionFood(s),
    }));

  return [...fromCatalog, ...fromSeed].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Names include the family's own custom foods, typed by hand: like typed meal text, they must not
 * add a field (`|`), a line, or close the prompt's delimiters (`<` `>`).
 */
const cleanName = (name: string) => name.replace(/[\r\n]+/g, ' ').replace(/\|/g, '/').replace(/[<>]/g, '').trim();

/**
 * How a line ends: `| unit: piece` or `| unit: ml` for a counted or poured food; nothing for a
 * spooned one, a learned teaspoon included; `| unit: unknown` for a family food (no seed row) with
 * no unit yet, whose `foodUnit` the model then gives. Seed lines never change: the token cost stays flat.
 */
function unitSuffix(e: CatalogEntry): string {
  if (!e.unit) return e.seed ? '' : ' | unit: unknown';
  return e.unit === 'tsp' ? '' : ` | unit: ${e.unit}`;
}

/** One line per food: `id | name | nameJa | family uses: N` (`—` when no Japanese name), then its unit (unitSuffix). */
export function formatCatalogLines(entries: CatalogEntry[]): string {
  return entries
    .map((e) => `${e.id} | ${cleanName(e.name)} | ${e.nameJa ? cleanName(e.nameJa) : '—'} | family uses: ${e.usageCount}${unitSuffix(e)}`)
    .join('\n');
}
