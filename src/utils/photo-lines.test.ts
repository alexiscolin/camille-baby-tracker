import { describe, expect, it } from 'vitest';
import type { MealItem, MealScale } from '../types/food';
import { asTheirPacks, foodIdOf, isRefusedPack, joinLine, lineKey, photoLines, removeLine, setLine, setLineAcceptance, setLineQuantity } from './photo-lines';

const PACK = { key: 'pouch', name: 'Pouch', grams: 70, guessed: false };
const inPouch = (foodId: string, one: number, factor = 1, over: Partial<MealItem> = {}, scale: Partial<MealScale> = {}): MealItem => ({
  foodId, name: foodId, quantity: one * factor, unit: 'g', acceptance: 'all',
  scale: { one, steps: 'fraction', estimated: true, pack: PACK, ...scale }, ...over,
});
const plain = (foodId: string): MealItem => ({ foodId, name: foodId, quantity: 1, unit: 'tsp' });

describe('lineKey', () => {
  it('should name a pack\'s food, or a food asked apart from a pack, within its pack, any other row by its food', () => {
    expect(lineKey('carrot', inPouch('carrot', 12).scale)).toBe('pouch|carrot');
    expect(lineKey('carrot', { one: 30, steps: 'fraction', estimated: true })).toBe('carrot');
    expect(lineKey('carrot')).toBe('carrot');
    expect(lineKey('chicken', undefined, { key: 'jar', name: 'Jar' })).toBe('jar|chicken');
    expect(foodIdOf('pouch|carrot')).toBe('carrot');
    expect(foodIdOf('carrot')).toBe('carrot');
  });
});

describe('joinLine', () => {
  it('should put a pack\'s food on its line at the factor the line is at now', () => {
    const items = [inPouch('apple', 35, 0.5)];
    expect(joinLine(items, inPouch('carrot', 12))).toEqual([...items, inPouch('carrot', 12, 0.5)]);
  });

  it('should join a refused line refused, and a corrected line as no longer estimated', () => {
    expect(joinLine([inPouch('apple', 35, 1, { acceptance: 'refused' })], inPouch('carrot', 12))[1])
      .toEqual(inPouch('carrot', 12, 1, { acceptance: 'refused' }));
    expect(joinLine([inPouch('apple', 35, 2, {}, { estimated: false })], inPouch('carrot', 12))[1])
      .toEqual(inPouch('carrot', 12, 2, {}, { estimated: false }));
  });

  it('should never add a second row of one food on one line, nor of one food typed by hand', () => {
    const items = [inPouch('carrot', 12, 0.5), plain('pea')];
    expect(joinLine(items, inPouch('carrot', 12))).toBe(items);
    expect(joinLine(items, plain('pea'))).toBe(items);
  });

  it('should keep a pouch\'s carrot beside a carrot eaten on its own', () => {
    expect(joinLine([plain('carrot')], inPouch('carrot', 12)).map((i) => lineKey(i.foodId, i.scale))).toEqual(['carrot', 'pouch|carrot']);
    expect(joinLine([inPouch('carrot', 12)], plain('carrot'))).toHaveLength(2);
  });
});

// A pack's food asked apart (a first allergen): its own row, its amount not known, part of the pack.
describe('a row part of a pack', () => {
  const chicken = (over: Partial<MealItem> = {}): MealItem => ({
    foodId: 'chicken', name: 'Chicken', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true, partOf: { key: 'pouch', name: 'Pouch' }, ...over,
  });

  it('should join the meal eaten as its pack\'s line is: refused with a refused pack', () => {
    const refused = setLineAcceptance([inPouch('apple', 35)], 'pack|pouch', 'refused');
    expect(joinLine(refused, chicken())).toEqual([...refused, chicken({ acceptance: 'refused', ownAcceptance: 'all' })]);
    expect(joinLine([inPouch('apple', 35)], chicken())).toEqual([inPouch('apple', 35), chicken()]);
  });

  // The chicken was in the jar: a refused jar is a refused chicken, never a false first exposure.
  it('should be refused with its pack, and eaten again when the pack is', () => {
    const refused = setLineAcceptance([inPouch('apple', 35), chicken(), plain('rice')], 'pack|pouch', 'refused');
    expect(refused[1]).toEqual(chicken({ acceptance: 'refused', ownAcceptance: 'all' }));
    expect(refused[2]).toEqual(plain('rice'));
    expect(setLineAcceptance(refused, 'pack|pouch', 'all')[1]).toEqual(chicken());
    expect(setLineAcceptance(refused, 'pack|pouch', 'half')[1]).toEqual(chicken());
  });

  // An amount says how much was served, never what she ate: a refused pack stays refused, its food not asked.
  it('should stay refused with its pack while the pack is only rescaled', () => {
    const refused = setLineAcceptance([inPouch('apple', 35), chicken()], 'pack|pouch', 'refused');
    expect(setLine(refused, 'pack|pouch', 0.5)[1]).toEqual(chicken({ acceptance: 'refused', ownAcceptance: 'all' }));
    expect(isRefusedPack({ key: 'pouch', name: 'Pouch' }, setLine(refused, 'pack|pouch', 2))).toBe(true);
  });

  // Only what the pack refused is given back: what the parent said of the food stands.
  it('should keep the parent\'s own Refused when the pack is eaten', () => {
    const own = chicken({ acceptance: 'refused' });
    expect(setLine([inPouch('apple', 35), own], 'pack|pouch', 0.5)[1]).toEqual(own);
    const refused = setLineAcceptance([inPouch('apple', 35), own], 'pack|pouch', 'refused');
    expect(setLineAcceptance(refused, 'pack|pouch', 'all')[1]).toEqual(own);
  });

  it('should give back what she ate of it when the pack is eaten again', () => {
    const refused = setLineAcceptance([inPouch('apple', 35), chicken({ acceptance: 'half' })], 'pack|pouch', 'refused');
    expect(refused[1]).toMatchObject({ acceptance: 'refused' });
    expect(setLineAcceptance(refused, 'pack|pouch', 'all')[1]).toEqual(chicken({ acceptance: 'half' }));
  });

  it('should keep what the parent said she ate of it while the pack is only rescaled', () => {
    expect(setLine([inPouch('apple', 35), chicken({ acceptance: 'half' })], 'pack|pouch', 0.5)[1]).toEqual(chicken({ acceptance: 'half' }));
  });

  it('should go with its pack', () => {
    expect(removeLine([inPouch('apple', 35), chicken(), plain('rice')], 'pack|pouch')).toEqual([plain('rice')]);
  });

  it('should tell a refused pack, by its key alone', () => {
    const refused = setLineAcceptance([inPouch('apple', 35)], 'pack|pouch', 'refused');
    expect(isRefusedPack({ key: 'pouch', name: 'Pouch' }, refused)).toBe(true);
    expect(isRefusedPack({ key: 'pouch', name: 'Pouch' }, [inPouch('apple', 35)])).toBe(false);
    expect(isRefusedPack({ key: 'jar', name: 'Jar' }, refused)).toBe(false);
    expect(isRefusedPack(undefined, refused)).toBe(false);
  });

  it('should not draw a line of its own', () => {
    expect(photoLines([inPouch('apple', 35), chicken()]).map((line) => line.rows.length)).toEqual([1]);
  });

  // Two jars with chicken, or a jar's and one eaten on its own: a row for each, which follows its own
  // jar, or the parent, alone. Merged, each answer had to be read off the other's: false and missed
  // first exposures, a dose invented, a pick lost, three rounds running.
  describe('beside the same food elsewhere', () => {
    const pouch = { key: 'pouch', name: 'Pouch' };
    const jar = { key: 'jar', name: 'Jar' };
    const JAR = { ...PACK, key: 'jar', name: 'Jar' };
    const inJar = (foodId: string): MealItem => ({ ...inPouch(foodId, 20), scale: { one: 20, steps: 'fraction', estimated: true, pack: JAR } });
    const said = (over: Partial<MealItem> = {}): MealItem => ({ foodId: 'chicken', name: 'Chicken', quantity: 2, unit: 'tsp', acceptance: 'all', heard: 'poulet', ...over });
    const twoJars = () => joinLine([inPouch('apple', 35), inJar('pea'), chicken()], chicken({ partOf: jar }));
    const keys = (items: MealItem[]) => items.map((i) => lineKey(i.foodId, i.scale, i.partOf));

    it('should be a row of each jar, keyed by its jar', () => {
      expect(twoJars().slice(2)).toEqual([chicken(), chicken({ partOf: jar })]);
      expect(keys(twoJars())).toEqual(['pouch|apple', 'jar|pea', 'pouch|chicken', 'jar|chicken']);
    });

    it('should change nothing when a jar\'s food is picked for that jar again', () => {
      const items = twoJars();
      expect(joinLine(items, chicken({ acceptance: 'refused' }))).toBe(items);
    });

    it('should keep the food eaten on its own apart from a jar\'s, whichever came first', () => {
      expect(joinLine([chicken()], said())).toEqual([chicken(), said()]);
      expect(joinLine([said()], chicken())).toEqual([said(), chicken()]);
    });

    it('should refuse, give back and take away each jar\'s row with its jar alone', () => {
      const one = setLineAcceptance(twoJars(), 'pack|pouch', 'refused');
      expect(one.slice(2)).toEqual([chicken({ acceptance: 'refused', ownAcceptance: 'all' }), chicken({ partOf: jar })]);
      expect(setLineAcceptance(one, 'pack|pouch', 'all')[2]).toEqual(chicken());
      expect(keys(removeLine(twoJars(), 'pack|pouch'))).toEqual(['jar|pea', 'jar|chicken']);
    });

    // The parent's Refused of the food on its own is theirs: no jar refuses, eats or removes it.
    it('should leave the food on its own as it is when a jar is refused, eaten again or removed', () => {
      const own = said({ acceptance: 'refused' });
      const items = [inPouch('apple', 35), chicken(), own];
      const refused = setLineAcceptance(items, 'pack|pouch', 'refused');
      expect(refused[2]).toBe(own);
      expect(setLineAcceptance(refused, 'pack|pouch', 'all')[2]).toBe(own);
      expect(removeLine(items, 'pack|pouch')).toEqual([own]);
    });

    it('should keep the amount each jar noted on its own row', () => {
      const noted = (pack: typeof jar) => chicken({ quantity: 5, unit: 'g', amountUnknown: undefined, partOf: pack });
      const out = joinLine([inPouch('apple', 35), inJar('pea'), noted(pouch)], noted(jar));
      expect(out.slice(2).map((i) => `${i.quantity} ${i.unit}`)).toEqual(['5 g', '5 g']);
    });
  });
});

describe('photo lines', () => {
  const pouch = [inPouch('apple', 35), inPouch('banana', 23), inPouch('carrot', 12)];
  const kabocha: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 30, unit: 'g', acceptance: 'all', scale: { one: 30, steps: 'fraction', estimated: true } };
  const meal = [pouch[0], plain('pea'), pouch[1], kabocha, pouch[2]];

  it('should draw a pack as one line, any other photo row as its own, and no line for a row typed by hand', () => {
    expect(photoLines(meal)).toEqual([
      { id: 'pack|pouch', rows: pouch, factor: 1 }, { id: 'kabocha', rows: [kabocha], factor: 1 },
    ]);
  });

  it('should rescale every row of a line together, as no longer estimated', () => {
    const next = setLine(meal, 'pack|pouch', 0.5);
    expect(next.filter((i) => i.scale?.pack).map((i) => [i.quantity, i.acceptance, i.scale?.estimated])).toEqual([
      [17.5, 'all', false], [11.5, 'all', false], [6, 'all', false],
    ]);
    expect(next.filter((i) => !i.scale?.pack)).toEqual([plain('pea'), kabocha]);
    expect(photoLines(next)[0].factor).toBe(0.5);
  });

  // « She ate » and the amount answer apart, as on a row typed by hand.
  it('should keep what she ate when a line is rescaled', () => {
    const half = setLineAcceptance(meal, 'pack|pouch', 'half');
    expect(setLine(half, 'pack|pouch', 2).filter((i) => i.scale?.pack).map((i) => [i.quantity, i.acceptance])).toEqual([
      [70, 'half'], [46, 'half'], [24, 'half'],
    ]);
    const refused = setLineAcceptance(meal, 'kabocha', 'refused');
    expect(setLine(refused, 'kabocha', 0.5).find((i) => i.foodId === 'kabocha')).toMatchObject({ quantity: 15, acceptance: 'refused' });
  });

  it('should answer what she ate of every row of a line together, its amount kept, no other line touched', () => {
    const half = setLine(meal, 'pack|pouch', 0.5);
    const next = setLineAcceptance(half, 'pack|pouch', 'most');
    expect(next.filter((i) => i.scale?.pack)).toEqual(half.filter((i) => i.scale?.pack).map((i) => ({ ...i, acceptance: 'most' })));
    expect(next.filter((i) => !i.scale?.pack)).toEqual([plain('pea'), kabocha]);
  });

  // Served, not eaten: the amount it stands at, still an estimate until an amount is given.
  it('should refuse a line at the amount it stands at', () => {
    const next = setLineAcceptance(meal, 'kabocha', 'refused');
    expect(next.find((i) => i.foodId === 'kabocha')).toEqual({ ...kabocha, acceptance: 'refused' });
    expect(photoLines(next)[1].factor).toBe(1);
  });

  // Typed on a lone line, in its own unit: saved as typed, never one × typed / one (float noise).
  it('should set a lone line to a typed amount exactly, as no longer estimated', () => {
    const next = setLineQuantity(meal, 'kabocha', 23);
    expect(next.find((i) => i.foodId === 'kabocha')).toEqual({ ...kabocha, quantity: 23, scale: { ...kabocha.scale, estimated: false } });
    expect(next.filter((i) => i.foodId !== 'kabocha')).toEqual(meal.filter((i) => i.foodId !== 'kabocha'));
  });

  // A photo may read a jar's foods apart: its card shows the first, and so must all that reads the jar.
  describe('a pack read apart', () => {
    const mixed = [inPouch('apple', 35, 0.5), inPouch('carrot', 12, 1, { acceptance: 'refused' }), plain('rice')];

    it('should answer every food of a pack as its first, which its card shows', () => {
      expect(asTheirPacks(mixed)).toEqual([inPouch('apple', 35, 0.5), inPouch('carrot', 12, 0.5), plain('rice')]);
      const refusedFirst = [inPouch('apple', 35, 1, { acceptance: 'refused' }), inPouch('carrot', 12, 0.5)];
      expect(asTheirPacks(refusedFirst)).toEqual([refusedFirst[0], inPouch('carrot', 12, 1, { acceptance: 'refused' })]);
      // Refused at the amount the parent gave it, which a later photo never resets.
      const refusedHalf = [inPouch('apple', 35, 0.5, { acceptance: 'refused' }), inPouch('carrot', 12)];
      expect(asTheirPacks(refusedHalf)).toEqual([refusedHalf[0], inPouch('carrot', 12, 0.5, { acceptance: 'refused' })]);
    });

    it('should read a pack refused as its card does: by its first food', () => {
      expect(isRefusedPack({ key: 'pouch', name: 'Pouch' }, mixed)).toBe(false);
      expect(isRefusedPack({ key: 'pouch', name: 'Pouch' }, [...mixed].reverse())).toBe(true);
    });
  });

  it('should remove a whole line', () => {
    expect(removeLine(meal, 'pack|pouch')).toEqual([plain('pea'), kabocha]);
  });
});
