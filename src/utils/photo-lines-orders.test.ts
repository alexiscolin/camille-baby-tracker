import { describe, expect, it } from 'vitest';
import type { Acceptance, MealItem } from '../types/food';
import { isRefusedOnly } from './meal-nutrition';
import { isUnanswered } from './natural-unit';
import { joinLine, keyOf, removeLine, setLine, setLineAcceptance } from './photo-lines';

/**
 * Every order, up to a depth, of what a parent can do to chicken read off two jars and chicken
 * eaten on its own, against a model where each row follows its own jar, or the parent, alone.
 * Three rounds of one merged row each left an order that recorded a first exposure she never had,
 * or none for one she had: the second safety review found them by this sweep.
 */
type Jar = 'A' | 'B';
const PACKS = {
  A: { key: 'a', name: 'Jar A', grams: 80, guessed: false },
  B: { key: 'b', name: 'Jar B', grams: 80, guessed: false },
} as const;
const JARS: Jar[] = ['A', 'B'];
const ref = (j: Jar) => ({ key: PACKS[j].key, name: PACKS[j].name });
const line = (j: Jar) => `pack|${PACKS[j].key}`;
const lineRow = (foodId: string, j: Jar): MealItem => ({
  foodId, name: foodId, quantity: 20, unit: 'g', acceptance: 'all', scale: { one: 20, steps: 'fraction', estimated: true, pack: PACKS[j] },
});
const partKey = (j: Jar) => `${PACKS[j].key}|chicken`;
const isChicken = (i: MealItem) => i.foodId === 'chicken' && !i.scale;

interface State {
  items: MealItem[];
  asked: Record<Jar | 'O', boolean>;
  present: Record<Jar, boolean>;
  refused: Record<Jar, boolean>;
  part: Record<Jar, { picked: boolean; parentRefused: boolean }>;
  own: { eaten: boolean; amount: number | null } | null;
  log: string[];
}

const clone = (s: State): State => ({
  ...s, asked: { ...s.asked }, present: { ...s.present }, refused: { ...s.refused },
  part: { A: { ...s.part.A }, B: { ...s.part.B } }, own: s.own && { ...s.own }, log: [...s.log],
});

/** The parent's tap on one row's She ate or amount: that row alone changes. */
function patchRow(items: MealItem[], key: string, patch: Partial<MealItem>): MealItem[] {
  return items.map((i) => {
    if (keyOf(i) !== key) return i;
    const next: MealItem = { ...i, ...patch };
    for (const k of Object.keys(patch) as (keyof MealItem)[]) if (patch[k] === undefined) delete next[k];
    return next;
  });
}

type Event = { name: string; can: (s: State) => boolean; run: (s: State) => void };
const jarEvents = (j: Jar): Event[] => [
  {
    name: `pick${j}`,
    can: (s) => s.asked[j] && s.present[j],
    run: (s) => {
      s.items = joinLine(s.items, { foodId: 'chicken', name: 'Chicken', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true, partOf: ref(j) });
      s.asked[j] = false;
      s.part[j].picked = true;
    },
  },
  {
    // The same jar read again: its chicken is there already.
    name: `again${j}`,
    can: (s) => s.part[j].picked && s.present[j] && s.log.at(-1) !== `again${j}`,
    run: (s) => {
      const before = s.items;
      s.items = joinLine(s.items, { foodId: 'chicken', name: 'Chicken', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true, partOf: ref(j) });
      expect(s.items).toBe(before);
    },
  },
  { name: `ref${j}`, can: (s) => s.present[j] && !s.refused[j], run: (s) => { s.items = setLineAcceptance(s.items, line(j), 'refused'); s.refused[j] = true; } },
  { name: `eat${j}`, can: (s) => s.present[j] && s.refused[j], run: (s) => { s.items = setLineAcceptance(s.items, line(j), 'all'); s.refused[j] = false; } },
  // An amount never says what she ate: a refused jar given an amount stays refused (once was the bug).
  { name: `amt${j}`, can: (s) => s.log.at(-1) === `ref${j}`, run: (s) => { s.items = setLine(s.items, line(j), 0.5); } },
  {
    name: `rem${j}`,
    can: (s) => s.present[j],
    run: (s) => {
      s.items = removeLine(s.items, line(j));
      s.present[j] = false;
      s.asked[j] = false;
      s.part[j].picked = false;
    },
  },
  {
    name: `refPart${j}`,
    can: (s) => s.part[j].picked && !s.part[j].parentRefused,
    run: (s) => {
      s.items = patchRow(s.items, partKey(j), { acceptance: 'refused', ownAcceptance: undefined });
      s.part[j].parentRefused = true;
    },
  },
];

const EVENTS: Event[] = [
  ...jarEvents('A'),
  ...jarEvents('B'),
  {
    name: 'typeO',
    can: (s) => s.own === null,
    run: (s) => {
      s.items = [...s.items, { foodId: 'chicken', name: 'Chicken', acceptance: 'all', quantity: 0, unit: 'tsp', amountOpen: true }];
      s.own = { eaten: true, amount: null };
    },
  },
  {
    name: 'amountO',
    can: (s) => s.own !== null && s.own.amount === null,
    run: (s) => {
      s.items = patchRow(s.items, 'chicken', { quantity: 2, amountOpen: undefined });
      s.own!.amount = 2;
    },
  },
  {
    name: 'refO',
    can: (s) => s.own !== null && s.own.eaten,
    run: (s) => {
      s.items = patchRow(s.items, 'chicken', { acceptance: 'refused' });
      s.own!.eaten = false;
    },
  },
  ...(['all', 'refused'] as Acceptance[]).map((acceptance): Event => ({
    name: `sayO_${acceptance}`,
    can: (s) => s.asked.O,
    run: (s) => {
      s.items = joinLine(s.items, { foodId: 'chicken', name: 'Chicken', quantity: 2, unit: 'tsp', acceptance, heard: 'poulet' });
      s.asked.O = false;
      // Said while it was typed already: one row of it, as it was.
      if (s.own === null) s.own = { eaten: acceptance !== 'refused', amount: 2 };
    },
  })),
];

/** What each row should be, from what was done to it alone. */
function check(s: State): string[] {
  const out: string[] = [];
  const rows = s.items.filter(isChicken);
  const expected = [
    ...JARS.filter((j) => s.part[j].picked).map((j) => partKey(j)),
    ...(s.own ? ['chicken'] : []),
  ].sort();
  if (JSON.stringify(rows.map(keyOf).sort()) !== JSON.stringify(expected)) out.push(`ROWS ${rows.map(keyOf)} != ${expected}`);
  const eaten: string[] = [];
  for (const j of JARS) {
    const row = rows.find((r) => keyOf(r) === partKey(j));
    if (!row) continue;
    const ate = !s.part[j].parentRefused && !s.refused[j];
    if (ate) eaten.push(j);
    if ((row.acceptance !== 'refused') !== ate) out.push(`PART_${j}_${ate ? 'REFUSED' : 'EATEN'}`);
    if (!row.amountUnknown) out.push(`PART_${j}_DOSE`);
  }
  const own = rows.find((r) => keyOf(r) === 'chicken');
  if (own && s.own) {
    if (s.own.eaten) eaten.push('O');
    if ((own.acceptance !== 'refused') !== s.own.eaten) out.push(`OWN_${s.own.eaten ? 'REFUSED' : 'EATEN'}`);
    // Typed with no amount, it asks how much while she ate it; refused, it asks nothing.
    if (s.own.amount === null ? s.own.eaten !== isUnanswered(own) : own.quantity !== s.own.amount || isUnanswered(own)) out.push('OWN_DOSE');
  }
  // Save records an exposure unless every row of the food is refused (countExposures).
  const exposure = rows.length > 0 && !isRefusedOnly(s.items, 'chicken');
  if (exposure && eaten.length === 0) out.push('FALSE_EXPOSURE');
  if (!exposure && eaten.length > 0) out.push('MISSED_EXPOSURE');
  return out;
}

describe('chicken from two jars and on its own, in any order', () => {
  it('should leave each row as its own jar, or the parent, left it, and record an exposure only for one eaten', () => {
    const start: State = {
      items: [lineRow('apple', 'A'), lineRow('banana', 'B')],
      asked: { A: true, B: true, O: true },
      present: { A: true, B: true },
      refused: { A: false, B: false },
      part: { A: { picked: false, parentRefused: false }, B: { picked: false, parentRefused: false } },
      own: null,
      log: [],
    };
    const found = new Map<string, string>();
    let explored = 0;
    const MAX_DEPTH = 7;
    (function walk(s: State, depth: number) {
      explored++;
      for (const v of check(s)) if (!found.has(v)) found.set(v, s.log.join(' > '));
      if (depth === MAX_DEPTH) return;
      for (const event of EVENTS) {
        if (!event.can(s)) continue;
        const next = clone(s);
        event.run(next);
        next.log.push(event.name);
        walk(next, depth + 1);
      }
    })(start, 0);
    expect(explored).toBeGreaterThan(500_000);
    expect(Object.fromEntries(found)).toEqual({});
  });
});
