import { describe, expect, it } from 'vitest';
import type { MealItem, MealScale } from '../types/food';
import { asTheirPacks, foodIdOf, isRefusedPack, joinLine, lineKey, photoLines, removeLine, setLine } from './photo-lines';

const PACK = { key: 'pouch', name: 'Pouch', grams: 70, guessed: false };
const inPouch = (foodId: string, one: number, factor = 1, over: Partial<MealItem> = {}, scale: Partial<MealScale> = {}): MealItem => ({
  foodId, name: foodId, quantity: one * factor, unit: 'g', acceptance: 'all',
  scale: { one, steps: 'fraction', estimated: true, pack: PACK, ...scale }, ...over,
});
const plain = (foodId: string): MealItem => ({ foodId, name: foodId, quantity: 1, unit: 'tsp' });

describe('lineKey', () => {
  it('should name a pack\'s food within its pack, any other row by its food', () => {
    expect(lineKey('carrot', inPouch('carrot', 12).scale)).toBe('pouch|carrot');
    expect(lineKey('carrot', { one: 30, steps: 'fraction', estimated: true })).toBe('carrot');
    expect(lineKey('carrot')).toBe('carrot');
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
    foodId: 'chicken', name: 'Chicken', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true, partOf: [{ key: 'pouch', name: 'Pouch' }], ...over,
  });

  it('should join the meal eaten as its pack\'s line is: refused with a refused pack', () => {
    const refused = setLine([inPouch('apple', 35)], 'pack|pouch', 'refused');
    expect(joinLine(refused, chicken())).toEqual([...refused, chicken({ acceptance: 'refused', ownAcceptance: 'all' })]);
    expect(joinLine([inPouch('apple', 35)], chicken())).toEqual([inPouch('apple', 35), chicken()]);
  });

  // The chicken was in the jar: a refused jar is a refused chicken, never a false first exposure.
  it('should be refused with its pack, and eaten again when the pack is', () => {
    const refused = setLine([inPouch('apple', 35), chicken(), plain('rice')], 'pack|pouch', 'refused');
    expect(refused[1]).toEqual(chicken({ acceptance: 'refused', ownAcceptance: 'all' }));
    expect(refused[2]).toEqual(plain('rice'));
    expect(setLine(refused, 'pack|pouch', 0.5)[1]).toEqual(chicken());
  });

  // Only what the pack refused is given back: what the parent said of the food stands.
  it('should keep the parent\'s own Refused when the pack is eaten', () => {
    const own = chicken({ acceptance: 'refused' });
    expect(setLine([inPouch('apple', 35), own], 'pack|pouch', 0.5)[1]).toEqual(own);
    const refused = setLine([inPouch('apple', 35), own], 'pack|pouch', 'refused');
    expect(setLine(refused, 'pack|pouch', 1)[1]).toEqual(own);
  });

  it('should give back what she ate of it when the pack is eaten again', () => {
    const refused = setLine([inPouch('apple', 35), chicken({ acceptance: 'half' })], 'pack|pouch', 'refused');
    expect(refused[1]).toMatchObject({ acceptance: 'refused' });
    expect(setLine(refused, 'pack|pouch', 1)[1]).toEqual(chicken({ acceptance: 'half' }));
  });

  it('should keep what the parent said she ate of it while the pack is only rescaled', () => {
    expect(setLine([inPouch('apple', 35), chicken({ acceptance: 'half' })], 'pack|pouch', 0.5)[1]).toEqual(chicken({ acceptance: 'half' }));
  });

  it('should go with its pack', () => {
    expect(removeLine([inPouch('apple', 35), chicken(), plain('rice')], 'pack|pouch')).toEqual([plain('rice')]);
  });

  it('should tell a refused pack, by its key alone', () => {
    const refused = setLine([inPouch('apple', 35)], 'pack|pouch', 'refused');
    expect(isRefusedPack({ key: 'pouch', name: 'Pouch' }, refused)).toBe(true);
    expect(isRefusedPack({ key: 'pouch', name: 'Pouch' }, [inPouch('apple', 35)])).toBe(false);
    expect(isRefusedPack({ key: 'jar', name: 'Jar' }, refused)).toBe(false);
    expect(isRefusedPack(undefined, refused)).toBe(false);
  });

  it('should not draw a line of its own', () => {
    expect(photoLines([inPouch('apple', 35), chicken()]).map((line) => line.rows.length)).toEqual([1]);
  });

  // Picked twice (two jars with chicken, or a jar's and one said on its own): one row, which no
  // single pack refuses or takes away any more, never a pick dropped.
  describe('picked again', () => {
    const jar = { key: 'jar', name: 'Jar' };
    const said = (over: Partial<MealItem> = {}): MealItem => ({ foodId: 'chicken', name: 'Chicken', quantity: 2, unit: 'tsp', acceptance: 'all', heard: 'poulet', ...over });

    it('should be one row of both packs when a second pack holds it, eaten while either is', () => {
      const next = joinLine([inPouch('apple', 35), chicken({ heard: '鶏肉' })], chicken({ partOf: [jar], heard: 'とり' }));
      expect(next).toEqual([inPouch('apple', 35), {
        foodId: 'chicken', name: 'Chicken', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true, partOf: [{ key: 'pouch', name: 'Pouch' }, jar],
      }]);
      expect(setLine(next, 'pack|pouch', 'refused')[1]).toMatchObject({ acceptance: 'all' });
      expect(removeLine(next, 'pack|pouch')).toEqual([{ ...next[1], partOf: [jar] }]);
    });

    // Both jars hold it: refused, it was refused, never a false first exposure.
    describe('from two jars', () => {
      const JAR = { ...PACK, key: 'jar', name: 'Jar' };
      const inJar = (foodId: string): MealItem => ({ ...inPouch(foodId, 20), scale: { one: 20, steps: 'fraction', estimated: true, pack: JAR } });
      const both = () => joinLine([inPouch('apple', 35), inJar('pea'), chicken()], chicken({ partOf: [jar] }));

      it('should be refused once both jars are, and eaten again with either', () => {
        const one = setLine(both(), 'pack|pouch', 'refused');
        expect(one[2]).toMatchObject({ acceptance: 'all' });
        const none = setLine(one, 'pack|jar', 'refused');
        expect(none[2]).toMatchObject({ acceptance: 'refused', ownAcceptance: 'all' });
        expect(setLine(none, 'pack|pouch', 1)[2]).toMatchObject({ acceptance: 'all' });
      });

      // Jar A refused with its chicken picked, then jar B's picked, then B refused.
      it('should stay tied to a jar refused before the other jar\'s pick', () => {
        const first = setLine([inPouch('apple', 35), inJar('pea'), chicken()], 'pack|pouch', 'refused');
        const then = joinLine(first, chicken({ partOf: [jar] }));
        expect(then[2]).toMatchObject({ acceptance: 'all', partOf: [{ key: 'pouch', name: 'Pouch' }, jar] });
        expect(setLine(then, 'pack|jar', 'refused')[2]).toMatchObject({ acceptance: 'refused' });
      });

      it('should go once both jars are removed, and only then', () => {
        const one = removeLine(both(), 'pack|pouch');
        expect(one.map((i) => i.foodId)).toEqual(['pea', 'chicken']);
        expect(removeLine(one, 'pack|jar')).toEqual([]);
      });

      // The jar left was refused: it is all she had it from.
      it('should be refused when the jar left is refused', () => {
        const refusedJar = setLine(both(), 'pack|jar', 'refused');
        expect(removeLine(refusedJar, 'pack|pouch')[1]).toMatchObject({ acceptance: 'refused', partOf: [jar] });
      });
    });

    // A part of a jar plus a food on its own: no known total. Said once, it would teach the catalog a dose.
    it('should record no amount when both sides were eaten, leaving it in no pack', () => {
      const unknown = { ...said(), quantity: 0, amountUnknown: true };
      expect(joinLine([chicken()], said())).toEqual([unknown]);
      expect(joinLine([said()], chicken())).toEqual([unknown]);
      expect(joinLine([chicken()], said({ quantity: 0, amountOpen: true }))).toEqual([unknown]);
    });

    it('should record no amount when both sides were eaten with different amounts, and the amount when they agree', () => {
      const noted = chicken({ quantity: 2, amountUnknown: undefined });
      expect(joinLine([noted], said({ quantity: 3 }))[0]).toMatchObject({ quantity: 0, amountUnknown: true });
      expect(joinLine([noted], said())[0]).toEqual(said());
    });

    it('should take the more eaten of two eaten sides', () => {
      expect(joinLine([chicken({ acceptance: 'half' })], said())[0]).toMatchObject({ acceptance: 'all' });
      expect(joinLine([said({ acceptance: 'taste' })], chicken({ acceptance: 'most' }))[0]).toMatchObject({ acceptance: 'most' });
    });

    // « 2 tsp, Refused » typed, then the jar's chicken eaten: never « 2 tsp, Ate it all », a first dose invented.
    it('should take the eaten side\'s answer whole, its amount with it, when only one side was eaten', () => {
      const typed = said({ acceptance: 'refused', heard: undefined });
      expect(joinLine([typed], chicken())[0]).toEqual(chicken({ quantity: 0, heard: undefined }));
      expect(joinLine([chicken()], said({ acceptance: 'refused' }))[0]).toEqual(chicken({ heard: 'poulet' }));
      expect(joinLine([chicken({ acceptance: 'refused' })], said({ acceptance: 'most' }))[0]).toEqual(said({ acceptance: 'most' }));
    });

    it('should keep the kept row when both sides were refused', () => {
      const typed = said({ acceptance: 'refused', heard: undefined });
      expect(joinLine([typed], chicken({ acceptance: 'refused' }))[0]).toMatchObject({ acceptance: 'refused', quantity: 2, unit: 'tsp' });
    });

    // She ate it from one of them: a refused jar does not take back the chicken she ate on its own.
    it('should be eaten when either side says she ate it', () => {
      expect(joinLine([chicken({ acceptance: 'refused' })], said({ acceptance: 'most' }))[0]).toMatchObject({ acceptance: 'most' });
      expect(joinLine([said({ acceptance: 'refused' })], chicken())[0]).toMatchObject({ acceptance: 'all' });
    });

    it('should still drop a food picked twice when neither is a pack\'s', () => {
      expect(joinLine([said()], said({ quantity: 3 }))).toEqual([said()]);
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

  it('should refuse a line at its whole amount', () => {
    const next = setLine(meal, 'kabocha', 'refused');
    expect(next.find((i) => i.foodId === 'kabocha')).toEqual({ ...kabocha, acceptance: 'refused', scale: { ...kabocha.scale, estimated: false } });
    expect(photoLines(next)[1].factor).toBe('refused');
  });

  // A photo may read a jar's foods apart: its card shows the first, and so must all that reads the jar.
  describe('a pack read apart', () => {
    const mixed = [inPouch('apple', 35, 0.5), inPouch('carrot', 12, 1, { acceptance: 'refused' }), plain('rice')];

    it('should answer every food of a pack as its first, which its card shows', () => {
      expect(asTheirPacks(mixed)).toEqual([inPouch('apple', 35, 0.5), inPouch('carrot', 12, 0.5), plain('rice')]);
      const refusedFirst = [inPouch('apple', 35, 1, { acceptance: 'refused' }), inPouch('carrot', 12, 0.5)];
      expect(asTheirPacks(refusedFirst)).toEqual([refusedFirst[0], inPouch('carrot', 12, 1, { acceptance: 'refused' })]);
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
