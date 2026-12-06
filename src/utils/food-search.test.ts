import { describe, it, expect } from 'vitest';
import { rankSuggestions } from './food-search';
import type { Food, SeedFood } from '../types/food';

const catalogFood = (id: string, name: string, usageCount: number) =>
  ({ id, name, group: 'vegetable', usageCount }) as Food;
const seedFood = (id: string, name: string, nameJa = '') =>
  ({ id, name, nameJa, group: 'protein' }) as SeedFood;

const foods = [
  catalogFood('shirasu', 'Shirasu', 12),
  catalogFood('shiitake', 'Shiitake', 2),
  catalogFood('kabocha', 'Kabocha', 30),
];
const seed = [seedFood('shiratamako', 'Shiratamako'), seedFood('shirasu', 'Shirasu')];

describe('rankSuggestions', () => {
  it('should return the most used foods when the query is empty', () => {
    const result = rankSuggestions('', foods, seed, 3);
    expect(result[0].id).toBe('kabocha');
    expect(result[1].id).toBe('shirasu');
  });

  it('should rank a prefix match above a substring match', () => {
    const result = rankSuggestions('shi', foods, seed);
    const ids = result.map((r) => r.id);
    expect(ids.indexOf('shirasu')).toBeLessThan(ids.indexOf('shiratamako'));
  });

  it('should rank a catalog prefix match above a catalog substring match', () => {
    // Both candidates are catalog entries, so this can't be satisfied by the
    // catalog-beats-seed tier alone — it specifically needs tier 0 (prefix)
    // ranked above tier 1 (substring) within the catalog.
    const localFoods = [
      catalogFood('shirasu', 'Shirasu', 1),
      catalogFood('sushi', 'Sushi', 1),
    ];
    const result = rankSuggestions('shi', localFoods, []);
    const ids = result.map((r) => r.id);
    expect(ids.indexOf('shirasu')).toBeLessThan(ids.indexOf('sushi'));
  });

  it('should rank catalog entries above unused seed entries', () => {
    const result = rankSuggestions('shir', foods, seed);
    expect(result[0].source).toBe('catalog');
  });

  it('should not return a seed entry that is already in the catalog', () => {
    const result = rankSuggestions('shirasu', foods, seed);
    expect(result.filter((r) => r.id === 'shirasu')).toHaveLength(1);
  });

  it('should find a family product by its own Japanese name', () => {
    const product = { ...catalogFood('senbei-apple', 'Rice cracker, apple', 1), nameJa: 'りんごハイハイン' } as Food;
    expect(rankSuggestions('ハイハイン', [product], seed).map((r) => r.id)).toEqual(['senbei-apple']);
    expect(rankSuggestions('ハイハイン', [product], seed)[0].nameJa).toBe('りんごハイハイン');
  });

  it('should be case-insensitive', () => {
    expect(rankSuggestions('KABO', foods, seed)[0].id).toBe('kabocha');
  });

  it('should honour the limit', () => {
    expect(rankSuggestions('', foods, seed, 2)).toHaveLength(2);
  });

  it('should find a food by its Japanese name', () => {
    const jaSeed = [seedFood('carrot', 'Carrot, boiled', 'にんじん'), seedFood('kabocha-seed', 'Kabocha', 'かぼちゃ')];
    const result = rankSuggestions('にんじん', [], jaSeed);
    expect(result.map((r) => r.id)).toEqual(['carrot']);
    expect(result[0].nameJa).toBe('にんじん');
  });

  it('should find a food typed in katakana or full-width letters', () => {
    const udon = [seedFood('udon-boiled', 'Udon, boiled', 'ゆでうどん')];
    expect(rankSuggestions('ウドン', [], udon).map((r) => r.id)).toEqual(['udon-boiled']);
    expect(rankSuggestions('ｕｄｏｎ', [], udon).map((r) => r.id)).toEqual(['udon-boiled']);
  });

  // A suggestion starts a new row in its natural unit; the piece weight is read from the catalog, not from it.
  it('should carry the natural unit of a seed or catalog food, and not its piece weight', () => {
    const berry = { ...seedFood('blueberry', 'Blueberry'), unit: 'piece', gramsPerPiece: 2.1 } as SeedFood;
    const strawberry = { ...catalogFood('strawberry', 'Strawberry', 2), unit: 'piece', gramsPerPiece: 16.7 } as Food;
    const [fromCatalog, fromSeed] = rankSuggestions('berry', [strawberry], [berry]);
    expect(fromCatalog).toMatchObject({ id: 'strawberry', unit: 'piece' });
    expect(fromSeed).toMatchObject({ id: 'blueberry', unit: 'piece' });
    expect(fromCatalog).not.toHaveProperty('gramsPerPiece');
    expect(fromSeed).not.toHaveProperty('gramsPerPiece');
  });

  it('should give a catalog food the Japanese name of its seed row', () => {
    const result = rankSuggestions('', [catalogFood('carrot', 'Carrot, boiled', 3)],
      [seedFood('carrot', 'Carrot, boiled', 'にんじん')]);
    expect(result[0].nameJa).toBe('にんじん');
  });
});
