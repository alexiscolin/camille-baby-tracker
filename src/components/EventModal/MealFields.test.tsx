import { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { useVoiceMeal } from '../../hooks/useVoiceMeal';
import type { MealItem, Food, ProductLabel } from '../../types/food';
import type { VoiceQuestion } from '../../types/voice-meal';

type VoiceState = ReturnType<typeof useVoiceMeal>;
type VoiceArgs = Parameters<typeof useVoiceMeal>[0];

const mockUseVoiceMeal = vi.fn<(args: VoiceArgs) => VoiceState>(() => ({
  phase: 'idle',
  error: null,
  canResend: false,
  unreadablePhoto: null,
  elapsedMs: 0,
  lastDraft: null,
  prepare: vi.fn(),
  startRecording: vi.fn(),
  stopRecording: vi.fn(),
  cancel: vi.fn(),
  analyseText: vi.fn(),
  analysePhotos: vi.fn(),
  checkBrowser: vi.fn(() => true),
  retry: vi.fn(),
}));
vi.mock('../../hooks/useVoiceMeal', () => ({
  useVoiceMeal: (args: VoiceArgs) => mockUseVoiceMeal(args),
}));

import { MealFields } from './MealFields';
import { webkitTap } from '../../../tests/webkit-tap';
import { isUnanswered } from '../../utils/natural-unit';

const foods = [{ id: 'kabocha', name: 'Kabocha', group: 'vegetable', usageCount: 1 }] as Food[];
const base = {
  mealSlot: 'lunch' as const,
  onMealSlotChange: vi.fn(),
  items: [] as MealItem[],
  onItemsChange: vi.fn(),
  foods,
  reaction: undefined,
  onReactionChange: vi.fn(),
  questions: [] as VoiceQuestion[],
  onAnswerQuestion: vi.fn(),
  onVoiceDraft: vi.fn(),
  onVoiceBusyChange: vi.fn(),
  voice: { allowSlotTime: true, formDay: '2026-12-03', formTime: '12:00', disabled: false },
};

const someCarrot: VoiceQuestion = {
  id: 'q-carrot',
  heard: 'un peu de carotte',
  food: { foodId: 'carrot', name: 'Carrot', label: 'Carrot', seed: true },
  amountOpen: true,
};
const egg: VoiceQuestion = {
  id: 'q-egg',
  heard: "de l'œuf",
  amountOpen: true,
  pick: {
    kind: 'variant',
    choices: [
      { foodId: 'egg-yolk', name: 'Egg yolk (boiled)', label: 'Egg yolk', seed: true },
      { foodId: 'egg-whole-boiled', name: 'Whole egg (boiled)', label: 'Whole egg' },
    ],
  },
};

describe('MealFields', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('photo lines', () => {
    const photoKabocha: MealItem = {
      foodId: 'kabocha', name: 'Kabocha', quantity: 30, unit: 'g', acceptance: 'all', scale: { one: 30, steps: 'fraction', estimated: true },
    };
    const pea: MealItem = { foodId: 'pea', name: 'Pea', quantity: 1, unit: 'tsp' };

    it('should draw a photo row as a line, never as a chip or a row to edit', () => {
      render(<MealFields {...base} items={[photoKabocha, pea]} />);
      expect(screen.getByRole('group', { name: 'Kabocha' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit Kabocha' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /remove kabocha/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit Pea' })).toBeInTheDocument();
    });

    it('should keep the photo lines when a food is typed in beside them', async () => {
      const user = userEvent.setup();
      const onItemsChange = vi.fn();
      render(<MealFields {...base} items={[photoKabocha]} onItemsChange={onItemsChange} />);
      await user.type(screen.getByRole('combobox'), 'kab');
      await user.click(await screen.findByRole('option', { name: /^Kabocha/ }));
      expect(onItemsChange).toHaveBeenCalledWith([expect.objectContaining({ foodId: 'kabocha', unit: 'tsp' }), photoKabocha]);
    });

    it('should show a photo food\'s age advice on its line', () => {
      const octopus: MealItem = { ...photoKabocha, foodId: 'octopus-boiled', name: 'Octopus' };
      render(<MealFields {...base} items={[octopus]} ageMonths={8} />);
      expect(screen.getByRole('group', { name: 'Octopus' })).toHaveTextContent('From 36 months.');
    });

    it('should rescale a line from its chips', async () => {
      const user = userEvent.setup();
      const onItemsChange = vi.fn();
      render(<MealFields {...base} items={[photoKabocha, pea]} onItemsChange={onItemsChange} />);
      await user.click(within(screen.getByRole('group', { name: 'Kabocha' })).getByRole('button', { name: '½' }));
      expect(onItemsChange).toHaveBeenCalledWith([{ ...photoKabocha, quantity: 15, scale: { ...photoKabocha.scale!, estimated: false } }, pea]);
    });

    // Not in the family catalog yet: its piece weight comes from the seed, as its noun does.
    it('should offer a photographed egg its own parts, weighed from the seed', async () => {
      const user = userEvent.setup();
      const onItemsChange = vi.fn();
      const egg: MealItem = {
        foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 1 / 3, unit: 'piece', acceptance: 'all',
        scale: { one: 1 / 3, steps: 'fraction', estimated: true },
      };
      render(<MealFields {...base} items={[egg]} onItemsChange={onItemsChange} />);
      const line = screen.getByRole('group', { name: 'Whole egg' });
      expect(line).toHaveTextContent('≈⅓ egg');
      expect(within(line).getAllByRole('button').map((b) => b.textContent)).toEqual(['Remove', '¼', '⅓', '½', '¾', '1', '2', 'Refused']);
      await user.click(within(line).getByRole('button', { name: '½' }));
      expect(onItemsChange).toHaveBeenCalledWith([{ ...egg, quantity: 0.5, scale: { ...egg.scale!, estimated: false } }]);
    });
  });

  it('should offer the four meal slots', () => {
    render(<MealFields {...base} />);
    for (const slot of ['Breakfast', 'Lunch', 'Dinner', 'Snack']) {
      expect(screen.getByRole('button', { name: slot })).toBeInTheDocument();
    }
  });

  it('should keep the reaction block collapsed by default', () => {
    render(<MealFields {...base} />);
    expect(screen.queryByRole('group', { name: /reaction/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /log a reaction/i })).toBeInTheDocument();
  });

  it('should expand the reaction block on demand', async () => {
    const user = userEvent.setup();
    render(<MealFields {...base} />);
    await user.click(screen.getByRole('button', { name: /log a reaction/i }));
    expect(await screen.findByRole('group', { name: /reaction/i })).toBeInTheDocument();
  });

  it('should warn when a systemic symptom is selected', async () => {
    const user = userEvent.setup();
    render(<MealFields {...base} />);
    await user.click(screen.getByRole('button', { name: /log a reaction/i }));
    await user.click(await screen.findByRole('button', { name: /wheezing/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/emergency/i);
    expect(screen.getByRole('alert')).toHaveTextContent(/119 in Japan/);
    expect(screen.getByRole('alert')).toHaveTextContent(/(15|112) in France/);
  });

  it('should not warn for a local rash alone', async () => {
    const user = userEvent.setup();
    render(<MealFields {...base} />);
    await user.click(screen.getByRole('button', { name: /log a reaction/i }));
    await user.click(await screen.findByRole('button', { name: /local rash/i }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('should hint when a food has never been eaten', async () => {
    const items = [
      { foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp', firstTry: true },
    ] as MealItem[];
    render(<MealFields {...base} items={items} />);
    expect(screen.getByText(/new food/i)).toBeInTheDocument();
    expect(screen.getByText(/3 days/i)).toBeInTheDocument();
  });

  it('should close the detail panel when an earlier item is removed', async () => {
    const user = userEvent.setup();
    const items = [
      { foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp' },
      { foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' },
      { foodId: 'natto', name: 'Natto', quantity: 3, unit: 'tsp' },
    ] as MealItem[];
    const onItemsChange = vi.fn();
    const props = { ...base, onItemsChange };
    const { rerender } = render(<MealFields {...props} items={items} />);

    await user.click(screen.getByRole('button', { name: /edit kabocha/i }));
    expect(await screen.findByLabelText(/acceptance/i)).toBeInTheDocument();

    // Any removal closes the open row: the removed one's key never lingers to open a later row of its food.
    await user.click(screen.getByRole('button', { name: /remove Rice/i }));
    rerender(<MealFields {...props} items={onItemsChange.mock.calls[0][0]} />);

    expect(screen.queryByLabelText(/acceptance/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/quantity/i)).not.toBeInTheDocument();
  });

  const eggFood = {
    id: 'egg-whole-boiled', name: 'Whole egg', group: 'protein', usageCount: 1, unit: 'piece', gramsPerPiece: 59.3,
    pieceName: { one: 'egg', other: 'eggs' },
  } as Food;
  const openEgg: MealItem = { foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 0, unit: 'piece', amountOpen: true };

  it('should ask an egg in eggs and save a third', async () => {
    const user = userEvent.setup();
    const onItemsChange = vi.fn();
    render(<MealFields {...base} foods={[eggFood]} items={[openEgg]} onItemsChange={onItemsChange} />);
    const summary = screen.getByRole('button', { name: 'Edit Whole egg' });
    expect(summary).toHaveTextContent('how much?');
    expect(summary).not.toHaveTextContent('0 egg');
    expect(summary).not.toHaveTextContent(/\b0\b/);
    await user.click(screen.getByRole('button', { name: '⅓' }));
    expect(onItemsChange).toHaveBeenCalledWith([{ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 1 / 3, unit: 'piece' }]);
    expect(Object.keys(onItemsChange.mock.calls[0][0][0])).not.toContain('amountOpen');
  });

  it('should ask how a hand-typed food is given, then count it, then its weight', async () => {
    const user = userEvent.setup();
    const onItemsChange = vi.fn();
    const biscuit: MealItem = { foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', unitOpen: true, amountOpen: true };
    const { rerender } = render(<MealFields {...base} items={[biscuit]} onItemsChange={onItemsChange} />);
    expect(screen.getByRole('button', { name: 'Edit Oat biscuits' })).not.toHaveTextContent('0 tsp');
    await user.click(screen.getByRole('button', { name: 'Pieces' }));
    const patched = onItemsChange.mock.calls[0][0][0];
    expect(patched).toEqual({ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'piece', amountOpen: true });
    expect(Object.keys(patched)).not.toContain('unitOpen');

    rerender(<MealFields {...base} items={[patched]} onItemsChange={onItemsChange} />);
    const chips = within(screen.getByRole('group', { name: 'Oat biscuits amount' })).getAllByRole('button').map((b) => b.textContent);
    expect(chips).toEqual(expect.arrayContaining(['½', '1', '2', '3', '4', '5']));
    await user.type(screen.getByRole('textbox', { name: 'One piece weighs (g)' }), '6');
    expect(onItemsChange).toHaveBeenLastCalledWith([{ ...patched, pieceGrams: 6 }]);
  });

  it('should complete a row whose unit is still asked when the parent is not sure', async () => {
    const user = userEvent.setup();
    const onItemsChange = vi.fn();
    const biscuit: MealItem = { foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', unitOpen: true, amountOpen: true };
    render(<MealFields {...base} items={[biscuit]} onItemsChange={onItemsChange} />);
    await user.click(screen.getByRole('button', { name: 'Not sure' }));

    const patched = onItemsChange.mock.calls[0][0][0] as MealItem;
    expect(patched).toEqual({ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', unitOpen: true, amountUnknown: true });
    expect(isUnanswered(patched)).toBe(false);
  });

  it('should ask the unit first on a not-sure row of unknown unit, then learn nothing from the placeholder', async () => {
    const user = userEvent.setup();
    const onItems = vi.fn();
    const biscuit: MealItem = { foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', unitOpen: true, amountOpen: true };
    render(<KeptMeal initial={[biscuit]} onItems={onItems} />);
    await user.click(screen.getByRole('button', { name: 'Not sure' }));
    expect(screen.getByRole('button', { name: 'Edit Oat biscuits' })).toHaveTextContent('amount not recorded');

    // Closed and opened again, it still asks how the food is given before any amount.
    await user.click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
    expect(screen.queryByRole('group', { name: 'Oat biscuits amount' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
    const picker = within(screen.getByRole('group', { name: 'Oat biscuits amount' }));
    expect(picker.queryByRole('button', { name: '½' })).not.toBeInTheDocument();
    expect(picker.queryByRole('textbox', { name: 'Amount' })).not.toBeInTheDocument();
    await user.click(picker.getByRole('button', { name: 'Pieces' }));
    await user.click(within(screen.getByRole('group', { name: 'Oat biscuits amount' })).getByRole('button', { name: '2' }));

    expect(onItems).toHaveBeenLastCalledWith([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece' }]);
  });

  it('should keep the weight field once the row is answered and closed', async () => {
    const user = userEvent.setup();
    const biscuit: MealItem = { foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'piece', amountOpen: true };
    render(<KeptMeal initial={[biscuit]} onItems={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: '2' }));
    await user.click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
    expect(screen.queryByRole('group', { name: 'Oat biscuits amount' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'One piece weighs (g)' })).toBeInTheDocument();
  });

  it('should start the weight field from the row\'s piece weight', () => {
    render(<MealFields {...base} items={[{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece', pieceGrams: 6 }]} />);
    expect(screen.getByRole('textbox', { name: 'One piece weighs (g)' })).toHaveValue('6');
  });

  it('should not patch a piece weight outside the allowed range', () => {
    const onItemsChange = vi.fn();
    render(<MealFields {...base} items={[{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece' }]} onItemsChange={onItemsChange} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'One piece weighs (g)' }), { target: { value: '500' } });
    expect(onItemsChange).not.toHaveBeenCalled();
  });

  it('should not show the weight field for a seed food or a known weight, and never for a spoon row', () => {
    const { rerender } = render(<MealFields {...base} foods={[eggFood]} items={[openEgg]} />);
    expect(screen.queryByLabelText('One piece weighs (g)')).not.toBeInTheDocument();
    const crepe = { id: 'crepe', name: 'Crepe', group: 'grain', usageCount: 1, gramsPerPiece: 30 } as Food;
    rerender(<MealFields {...base} foods={[crepe]} items={[{ foodId: 'crepe', name: 'Crepe', quantity: 0, unit: 'piece', amountOpen: true }]} />);
    expect(screen.queryByLabelText('One piece weighs (g)')).not.toBeInTheDocument();
    rerender(<MealFields {...base} foods={[]} items={[{ foodId: 'crepe', name: 'Crepe', quantity: 0, unit: 'tsp', amountOpen: true }]} />);
    expect(screen.queryByLabelText('One piece weighs (g)')).not.toBeInTheDocument();
  });

  it('should show a remembered amount as same as last time', () => {
    render(<MealFields {...base} foods={[eggFood]} items={[{ ...openEgg, quantity: 1 / 3, amountOpen: undefined, remembered: true }]} />);
    expect(screen.getByRole('button', { name: 'Edit Whole egg' })).toHaveTextContent('⅓ egg · same as last time');
  });

  it('should show a refused row that was never given an amount as refused only', () => {
    render(<MealFields {...base} foods={[eggFood]} items={[{ ...openEgg, acceptance: 'refused' }]} />);
    const row = screen.getByRole('button', { name: 'Edit Whole egg' });
    expect(row).toHaveTextContent('Refused');
    expect(row).not.toHaveTextContent('0 egg');
    expect(row).not.toHaveTextContent('how much?');
  });

  it('should show an old teaspoon egg as it was saved', () => {
    render(<MealFields {...base} foods={[eggFood]} items={[{ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 1, unit: 'tsp' }]} />);
    const row = screen.getByRole('button', { name: 'Edit Whole egg' });
    expect(row).toHaveTextContent('1 tsp');
    expect(row).not.toHaveTextContent('how much?');
  });

  it('should record not sure', async () => {
    const user = userEvent.setup();
    const onItemsChange = vi.fn();
    render(<MealFields {...base} foods={[eggFood]} items={[openEgg]} onItemsChange={onItemsChange} />);
    await user.click(screen.getByRole('button', { name: 'Not sure' }));
    const patched = onItemsChange.mock.calls[0][0][0];
    expect(patched).toEqual({ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 0, unit: 'piece', amountUnknown: true });
    expect(Object.keys(patched)).not.toContain('amountOpen');
  });

  it('should not carry half-typed text to the next row', async () => {
    const user = userEvent.setup();
    const onItemsChange = vi.fn();
    const rows: MealItem[] = [
      { foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp', amountOpen: true },
      { foodId: 'rice', name: 'Rice', quantity: 0, unit: 'tsp', amountOpen: true },
    ];
    const { rerender } = render(<MealFields {...base} items={rows} onItemsChange={onItemsChange} />);
    await user.type(within(screen.getByRole('group', { name: 'Kabocha amount' })).getByRole('textbox', { name: 'Amount' }), '0,');
    await user.click(screen.getByRole('button', { name: /remove Kabocha/i }));
    rerender(<MealFields {...base} items={onItemsChange.mock.calls.at(-1)?.[0]} onItemsChange={onItemsChange} />);
    expect(screen.getByRole('textbox', { name: 'Amount' })).toHaveValue('');
  });

  /** A real parent: every change is kept and drawn again, as EventModal does. */
  function KeptMeal({ initial, onItems, mealFoods = foods }: { initial: MealItem[]; onItems: (items: MealItem[]) => void; mealFoods?: Food[] }) {
    const [items, setItems] = useState(initial);
    return <MealFields {...base} foods={mealFoods} items={items} onItemsChange={(next) => { onItems(next); setItems(next); }} />;
  }
  const openKabocha: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp', amountOpen: true };
  const kabochaField = () => within(screen.getByRole('group', { name: 'Kabocha amount' })).getByRole('textbox', { name: 'Amount' });

  it.each([['15', 15, '15 tsp'], ['1,5', 1.5, '1½ tsp']] as const)(
    'should record a typed %s once, when the field is left, never a first digit',
    async (typed, quantity, shown) => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      render(<KeptMeal initial={[openKabocha]} onItems={onItems} />);
      const field = kabochaField();
      await user.type(field, typed);
      expect(onItems).not.toHaveBeenCalled();
      expect(field).toBeInTheDocument();
      expect(field).toHaveFocus();
      expect(field).toHaveValue(typed);

      await user.click(document.body);
      expect(onItems).toHaveBeenCalledTimes(1);
      expect(onItems).toHaveBeenCalledWith([{ foodId: 'kabocha', name: 'Kabocha', quantity, unit: 'tsp' }]);
      expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toHaveTextContent(shown);
    },
  );

  it('should record the typed amount on Enter', async () => {
    const user = userEvent.setup();
    const onItems = vi.fn();
    render(<KeptMeal initial={[openKabocha]} onItems={onItems} />);
    await user.type(kabochaField(), '15');
    expect(onItems).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(onItems).toHaveBeenCalledTimes(1);
    expect(onItems).toHaveBeenCalledWith([{ foodId: 'kabocha', name: 'Kabocha', quantity: 15, unit: 'tsp' }]);
  });

  it('should record the chip tapped after a typed number, not the number', async () => {
    const user = userEvent.setup();
    const onItems = vi.fn();
    render(<KeptMeal initial={[openKabocha]} onItems={onItems} />);
    await user.type(kabochaField(), '3');
    await user.click(within(screen.getByRole('group', { name: 'Kabocha amount' })).getByRole('button', { name: '½' }));
    expect(onItems).toHaveBeenCalledTimes(1);
    expect(onItems).toHaveBeenCalledWith([{ foodId: 'kabocha', name: 'Kabocha', quantity: 0.5, unit: 'tsp' }]);
  });

  // On an iPhone the tapped button never takes focus: without a prevented mousedown the field would
  // be left first, record the typed number, and take the inline picker (and the tapped button) away.
  it.each([
    ['chip 2', '2', { quantity: 2 }],
    ['Not sure', 'Not sure', { quantity: 0, amountUnknown: true }],
  ] as const)('should let %s tapped after typing decide alone on an iPhone', async (_name, button, answer) => {
    const user = userEvent.setup();
    const onItems = vi.fn();
    render(<KeptMeal initial={[openKabocha]} onItems={onItems} />);
    const field = kabochaField();
    await user.type(field, '3');
    webkitTap(within(screen.getByRole('group', { name: 'Kabocha amount' })).getByRole('button', { name: button }));

    expect(onItems).toHaveBeenCalledTimes(1);
    expect(onItems).toHaveBeenCalledWith([{ foodId: 'kabocha', name: 'Kabocha', unit: 'tsp', ...answer }]);
  });

  it('should keep a typed amount in the open panel of an answered row', async () => {
    const user = userEvent.setup();
    const onItems = vi.fn();
    render(<KeptMeal initial={[{ foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' }]} onItems={onItems} />);
    await user.click(screen.getByRole('button', { name: 'Edit Kabocha' }));
    const field = kabochaField();
    await user.type(field, '15');
    expect(onItems).not.toHaveBeenCalled();
    await user.click(document.body);
    expect(onItems).toHaveBeenCalledTimes(1);
    expect(onItems).toHaveBeenCalledWith([{ foodId: 'kabocha', name: 'Kabocha', quantity: 15, unit: 'tsp' }]);
    expect(kabochaField()).toHaveValue('15');
  });

  it('should never ask a photo line row', () => {
    const photo: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'g', amountOpen: true, scale: { one: 30, steps: 'fraction', estimated: true } };
    render(<MealFields {...base} items={[photo]} />);
    expect(screen.queryByRole('group', { name: 'Kabocha amount' })).not.toBeInTheDocument();
  });

  it('should set a typed row\'s unit from the picker and what she ate in one tap', async () => {
    const user = userEvent.setup();
    const onItemsChange = vi.fn();
    const items = [{ foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' }] as MealItem[];
    render(<MealFields {...base} items={items} onItemsChange={onItemsChange} />);
    await user.click(screen.getByRole('button', { name: /edit kabocha/i }));
    await user.click(within(screen.getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'g' }));
    expect(onItemsChange).toHaveBeenLastCalledWith([{ ...items[0], unit: 'g', quantity: 0, amountOpen: true }]);
    const ate = screen.getByRole('group', { name: 'Acceptance' });
    expect(within(ate).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Most', 'Half', 'A taste', 'Refused']);
    await user.click(within(ate).getByRole('button', { name: 'Half' }));
    expect(onItemsChange).toHaveBeenLastCalledWith([{ ...items[0], acceptance: 'half' }]);
  });

  // A double tap, or a second one to make sure, must not silently record nothing.
  it('should keep what she ate when its answer is tapped again', async () => {
    const user = userEvent.setup();
    const onItems = vi.fn();
    render(<KeptMeal initial={[{ foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp', acceptance: 'half' }]} onItems={onItems} />);
    await user.click(screen.getByRole('button', { name: /edit kabocha/i }));
    const half = () => within(screen.getByRole('group', { name: 'Acceptance' })).getByRole('button', { name: 'Half' });
    expect(half()).toHaveAttribute('aria-pressed', 'true');
    await user.click(half());
    expect(half()).toHaveAttribute('aria-pressed', 'true');
    for (const [items] of onItems.mock.calls) expect(items[0].acceptance).toBe('half');
  });

  it('should keep per-item detail collapsed until the chip is tapped', async () => {
    const user = userEvent.setup();
    const items = [
      { foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' },
    ] as MealItem[];
    render(<MealFields {...base} items={items} />);
    expect(screen.queryByLabelText(/acceptance/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /edit kabocha/i }));
    expect(await screen.findByLabelText(/acceptance/i)).toBeInTheDocument();
  });

  it('should render the questions under the food rows', async () => {
    const user = userEvent.setup();
    const onAnswerQuestion = vi.fn();
    const items = [{ foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp' }] as MealItem[];
    render(
      <MealFields {...base} items={items} questions={[someCarrot]} onAnswerQuestion={onAnswerQuestion} />,
    );

    const row = screen.getByRole('button', { name: /edit rice/i });
    const question = screen.getByRole('group', { name: 'Carrot · how much? heard « un peu de carotte »' });
    const reactionToggle = screen.getByRole('button', { name: /log a reaction/i });
    // Rows, then the open questions, then the reaction block.
    expect(row.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(question.compareDocumentPosition(reactionToggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(within(question).getByRole('button', { name: '2' }));
    expect(onAnswerQuestion).toHaveBeenCalledWith('q-carrot', { type: 'amount', quantity: 2, unit: 'tsp' });
  });

  it('should pass the remaining capacity, counting open questions', () => {
    const items = [
      { foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp' },
      { foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' },
    ] as MealItem[];
    render(
      <MealFields
        {...base}
        items={items}
        questions={[someCarrot, egg]}
        voice={{ allowSlotTime: false, formDay: '2026-11-30', formTime: '19:15', disabled: true }}
      />,
    );

    const { context, foods: sent } = mockUseVoiceMeal.mock.lastCall![0];
    // 12 − 2 rows − 2 open questions.
    expect(context.capacity).toBe(8);
    // Rows and the food a question already settled; the egg is still a choice, so not taken.
    expect(context.existingFoodIds).toEqual(['rice', 'kabocha', 'carrot']);
    expect(context.allowSlotTime).toBe(false);
    expect(context.formDay).toBe('2026-11-30');
    expect(context.formTime).toBe('19:15');
    expect(sent).toBe(foods);
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeDisabled();
  });

  it('should hand a dictated draft up', () => {
    const onVoiceDraft = vi.fn();
    render(<MealFields {...base} onVoiceDraft={onVoiceDraft} />);
    const draft = { transcript: 'du riz', ready: [], questions: [], hints: [] };
    mockUseVoiceMeal.mock.lastCall![0].onDraft(draft);
    expect(onVoiceDraft).toHaveBeenCalledWith(draft);
  });

  it('should keep room in the Foods input for the open questions', () => {
    const items = Array.from({ length: 10 }, (_, i) => (
      { foodId: `food-${i}`, name: `Food ${i}`, quantity: 1, unit: 'tsp' }
    )) as MealItem[];
    const { rerender } = render(<MealFields {...base} items={items} questions={[someCarrot]} />);
    expect(screen.getByRole('combobox', { name: /add food/i })).toBeInTheDocument();

    // 10 rows + 2 open questions = 12: a 13th food could never be saved.
    rerender(<MealFields {...base} items={items} questions={[someCarrot, egg]} />);
    expect(screen.queryByRole('combobox', { name: /add food/i })).not.toBeInTheDocument();
  });

  // Dashed while it still asks and blocks Save, as a dictation question; solid while edited; else a plain bar.
  describe('an open row', () => {
    const row = (name: string) => screen.getByRole('button', { name: `Edit ${name}` }).parentElement;
    const rice: MealItem = { foodId: 'rice', name: 'Rice', quantity: 2, unit: 'tsp' };

    it('should say a row still asks how much, apart from a settled one', () => {
      render(<MealFields {...base} items={[openKabocha, rice]} />);
      expect(row('Kabocha')).toHaveAttribute('data-state', 'ask');
      expect(row('Rice')).not.toHaveAttribute('data-state');
    });

    it('should say a settled row is being edited once it is opened', () => {
      render(<MealFields {...base} items={[rice]} />);
      fireEvent.click(screen.getByRole('button', { name: 'Edit Rice' }));
      expect(row('Rice')).toHaveAttribute('data-state', 'edit');
    });

    it('should show one picker, then Acceptance, when a row still asking is opened', () => {
      render(<MealFields {...base} items={[openKabocha]} />);
      fireEvent.click(screen.getByRole('button', { name: 'Edit Kabocha' }));
      const picker = screen.getByRole('group', { name: 'Kabocha amount' });
      expect(screen.getAllByRole('group', { name: 'Kabocha amount' })).toHaveLength(1);
      expect(picker.compareDocumentPosition(screen.getByRole('group', { name: 'Acceptance' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    // Enter on an open row settles it: the field must stay the same one, focused, keyboard up.
    it('should keep the same field, focused, when an opened row settles', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[openKabocha]} onItems={vi.fn()} />);
      await user.click(screen.getByRole('button', { name: 'Edit Kabocha' }));
      const field = kabochaField();
      await user.type(field, '15{Enter}');
      expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toHaveTextContent('15 tsp');
      expect(kabochaField()).toBe(field);
      expect(field).toHaveFocus();
    });

    it('should spread Acceptance across its row: its five answers are thumb targets', () => {
      render(<MealFields {...base} items={[rice]} />);
      fireEvent.click(screen.getByRole('button', { name: 'Edit Rice' }));
      const all = within(screen.getByRole('group', { name: 'Acceptance' })).getByRole('button', { name: 'All' });
      expect(all.parentElement?.className).toContain('fill');
    });
  });

  // A food never closes under the thumb: an amount, Not sure, a unit or what she ate keeps its row open.
  describe('the open row', () => {
    const toggle = (name: string) => screen.getByRole('button', { name: `Edit ${name}` });
    const acceptanceOf = (name: string) => within(toggle(name).parentElement!).queryByRole('group', { name: 'Acceptance' });
    const pick = async (user: ReturnType<typeof userEvent.setup>, query: string, option: RegExp) => {
      await user.type(screen.getByRole('combobox'), query);
      await user.click(await screen.findByRole('option', { name: option }));
    };

    it('should open a food as it is added, what she ate included', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[]} onItems={vi.fn()} />);
      await pick(user, 'kab', /^Kabocha/);
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'true');
      expect(within(acceptanceOf('Kabocha')!).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('should keep an added food open once its amount is tapped', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[]} onItems={vi.fn()} />);
      await pick(user, 'kab', /^Kabocha/);
      await user.click(within(screen.getByRole('group', { name: 'Kabocha amount' })).getByRole('button', { name: '2' }));

      expect(toggle('Kabocha')).toHaveTextContent('2 tsp · Ate it all');
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'true');
      expect(toggle('Kabocha').parentElement).toHaveAttribute('data-state', 'edit');
      expect(acceptanceOf('Kabocha')).toBeInTheDocument();
    });

    it('should ask what she ate on a row still asking how much, before it is opened', () => {
      render(<MealFields {...base} items={[openKabocha]} />);
      expect(acceptanceOf('Kabocha')).toBeInTheDocument();
    });

    it.each([
      ['an amount', '2'],
      ['Not sure', 'Not sure'],
    ])('should keep a row still asking open once %s is tapped, though it was not the open one', async (_name, answer) => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[openKabocha]} onItems={vi.fn()} />);
      await user.click(within(screen.getByRole('group', { name: 'Kabocha amount' })).getByRole('button', { name: answer }));
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'true');
      expect(acceptanceOf('Kabocha')).toBeInTheDocument();
    });

    it('should close when its header is tapped', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[]} onItems={vi.fn()} />);
      await pick(user, 'kab', /^Kabocha/);
      await user.click(within(screen.getByRole('group', { name: 'Kabocha amount' })).getByRole('button', { name: '2' }));
      await user.click(toggle('Kabocha'));
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'false');
      expect(acceptanceOf('Kabocha')).not.toBeInTheDocument();
    });

    it('should close when another food is added', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[{ foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' }]} onItems={vi.fn()} />);
      await user.click(toggle('Natto'));
      await pick(user, 'kab', /^Kabocha/);
      expect(toggle('Natto')).toHaveAttribute('aria-expanded', 'false');
      expect(acceptanceOf('Natto')).not.toBeInTheDocument();
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'true');
    });

    it('should open the row of a food picked again, never add it twice', async () => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      render(<KeptMeal initial={[{ foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' }]} onItems={onItems} />);
      await pick(user, 'kab', /^Kabocha/);
      expect(onItems).not.toHaveBeenCalled();
      expect(screen.getAllByRole('button', { name: 'Edit Kabocha' })).toHaveLength(1);
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'true');
    });

    it('should stay on its own food when a photo line above it changes', async () => {
      const user = userEvent.setup();
      const pouch: MealItem = {
        foodId: 'apple', name: 'Apple', quantity: 30, unit: 'g', acceptance: 'all', scale: { one: 30, steps: 'fraction', estimated: true },
      };
      render(<KeptMeal initial={[pouch, { foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' }]} onItems={vi.fn()} />);
      await user.click(toggle('Natto'));
      await user.click(within(screen.getByRole('group', { name: 'Apple' })).getByRole('button', { name: 'Remove' }));
      expect(toggle('Natto')).toHaveAttribute('aria-expanded', 'true');
    });

    // A meal saved before a food could be added only once may hold it twice: each row is its own.
    it('should open only the row tapped when a stored meal holds a food twice', async () => {
      const user = userEvent.setup();
      const twice: MealItem[] = [
        { foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' },
        { foodId: 'natto', name: 'Natto', quantity: 2, unit: 'tsp' },
      ];
      render(<KeptMeal initial={twice} onItems={vi.fn()} />);
      const [first, second] = screen.getAllByRole('button', { name: 'Edit Natto' });
      await user.click(second);
      expect(first).toHaveAttribute('aria-expanded', 'false');
      expect(second).toHaveAttribute('aria-expanded', 'true');
    });
  });

  // The opened card lands under the fold otherwise, and nothing says more of it exists.
  describe('a row opened out of view', () => {
    const scrolled = vi.fn();
    let reducedMotion = false;
    const rowOf = (name: string) => screen.getByRole('button', { name: `Edit ${name}` }).parentElement;
    const pick = async (user: ReturnType<typeof userEvent.setup>, query: string, option: RegExp) => {
      await user.type(screen.getByRole('combobox'), query);
      await user.click(await screen.findByRole('option', { name: option }));
    };

    beforeEach(() => {
      scrolled.mockReset();
      reducedMotion = false;
      // jsdom has neither: the row scrolled is the element scrollIntoView is called on.
      Object.defineProperty(Element.prototype, 'scrollIntoView', {
        configurable: true,
        value(this: Element, options?: ScrollIntoViewOptions) { scrolled(this, options); },
      });
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: reducedMotion && query === '(prefers-reduced-motion: reduce)' }));
    });

    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      vi.unstubAllGlobals();
    });

    it('should bring a food into view as it is added, smoothly', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[]} onItems={vi.fn()} />);
      expect(scrolled).not.toHaveBeenCalled();
      await pick(user, 'kab', /^Kabocha/);
      expect(scrolled).toHaveBeenCalledTimes(1);
      expect(scrolled).toHaveBeenCalledWith(rowOf('Kabocha'), { block: 'nearest', behavior: 'smooth' });
    });

    it('should jump rather than glide when the system asks for less motion', async () => {
      reducedMotion = true;
      const user = userEvent.setup();
      render(<KeptMeal initial={[]} onItems={vi.fn()} />);
      await pick(user, 'kab', /^Kabocha/);
      expect(scrolled).toHaveBeenCalledWith(rowOf('Kabocha'), { block: 'nearest', behavior: 'auto' });
    });

    it('should bring a row into view when its header opens it, never when it closes', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[{ foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' }]} onItems={vi.fn()} />);
      await user.click(screen.getByRole('button', { name: 'Edit Natto' }));
      expect(scrolled).toHaveBeenCalledTimes(1);
      expect(scrolled).toHaveBeenCalledWith(rowOf('Natto'), expect.anything());
      await user.click(screen.getByRole('button', { name: 'Edit Natto' }));
      expect(scrolled).toHaveBeenCalledTimes(1);
    });

    it('should bring the open food into view again when it is picked again', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[]} onItems={vi.fn()} />);
      await pick(user, 'kab', /^Kabocha/);
      await pick(user, 'kab', /^Kabocha/);
      expect(scrolled).toHaveBeenCalledTimes(2);
      expect(scrolled).toHaveBeenLastCalledWith(rowOf('Kabocha'), expect.anything());
    });
  });

  describe('the unit switch', () => {
    const unitOptions = (name: string) => {
      fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }));
      return within(screen.getByRole('group', { name: 'Unit' })).getAllByRole('button').map((b) => b.textContent);
    };

    it('should offer only the units that fit an egg: never ml', () => {
      render(<MealFields {...base} foods={[eggFood]} items={[{ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 1, unit: 'piece' }]} />);
      expect(unitOptions('Whole egg')).toEqual(['tsp', 'g', 'eggs']);
    });

    it('should still offer tsp on an old teaspoon egg row', () => {
      render(<MealFields {...base} foods={[eggFood]} items={[{ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 1, unit: 'tsp' }]} />);
      expect(unitOptions('Whole egg')).toEqual(['tsp', 'g', 'eggs']);
    });

    it('should keep offering the unit a stored row is in, even one that no longer fits', () => {
      render(<MealFields {...base} foods={[eggFood]} items={[{ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 50, unit: 'ml' }]} />);
      expect(unitOptions('Whole egg')).toEqual(['tsp', 'g', 'ml', 'eggs']);
    });

    it('should read an egg\'s unit from the seed when it is not in the catalog yet', () => {
      render(<MealFields {...base} foods={[]} items={[{ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 1, unit: 'piece' }]} />);
      expect(unitOptions('Whole egg')).toEqual(['tsp', 'g', 'eggs']);
    });
  });

  // A piece of a product with no piece weight on its pack would weigh a guess: never offered.
  describe('the unit of a product counted from its label', () => {
    const IRON = {
      energyKcal: 382, proteinG: 3.8, fatG: 0.9, carbsG: 89, fiberG: 0, sugarsG: 0, ironMg: 20, calciumMg: 0,
      zincMg: 0, sodiumMg: 170, potassiumMg: 0, vitaminAUgRae: 0, vitaminCMg: 0, vitaminDUg: 0, vitaminB12Ug: 0, folateUg: 0,
    };
    const saved = { id: 'senbei-apple', name: 'Rice cracker', group: 'grain', usageCount: 1, nutrientSource: 'manual', nutrients: IRON } as Food;
    const unitOptions = (name: string) => {
      fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }));
      return within(screen.getByRole('group', { name: 'Unit' })).getAllByRole('button').map((b) => b.textContent);
    };

    it('should offer pieces of a saved product without a piece weight: its weight is the family to say', () => {
      render(<MealFields {...base} foods={[...foods, saved]} items={[{ foodId: 'senbei-apple', name: 'Rice cracker', quantity: 1, unit: 'tsp' }]} />);
      expect(unitOptions('Rice cracker')).toEqual(['tsp', 'g', 'ml', 'pieces']);
    });

    it('should offer pieces of a product read from a photo, not yet saved, without a piece weight', () => {
      const product: ProductLabel = { group: 'grain', allergens: [], nutrients: IRON, gramsPerPiece: null };
      render(<MealFields {...base} items={[{ foodId: 'senbei-apple', name: 'Rice cracker', quantity: 1, unit: 'tsp', product }]} />);
      expect(unitOptions('Rice cracker')).toEqual(['tsp', 'g', 'ml', 'pieces']);
    });

    it('should never offer pieces of a drink read from a photo, not yet saved', () => {
      const drink: ProductLabel = { group: 'dairy', allergens: [], nutrients: IRON, gramsPerPiece: null, unit: 'ml' };
      render(<MealFields {...base} items={[{ foodId: 'oat-drink', name: 'Oat drink', quantity: 50, unit: 'ml', product: drink }]} />);
      expect(unitOptions('Oat drink')).toEqual(['tsp', 'g', 'ml']);
    });

    it('should not offer pieces of a seed food without a piece weight', () => {
      render(<MealFields {...base} foods={foods} items={[{ foodId: 'raisin', name: 'Raisin', quantity: 1, unit: 'tsp' }]} />);
      expect(unitOptions('Raisin')).toEqual(['tsp', 'g', 'ml']);
    });

    it('should offer pieces of a product with a piece weight, and of a custom food', () => {
      const weighed = { ...saved, gramsPerPiece: 1.7 } as Food;
      const crepe = { id: 'crepe', name: 'Crepe', group: 'grain', usageCount: 1, nutrientSource: 'manual' } as Food;
      render(<MealFields {...base} foods={[weighed, crepe]} items={[
        { foodId: 'senbei-apple', name: 'Rice cracker', quantity: 1, unit: 'piece' },
        { foodId: 'crepe', name: 'Crepe', quantity: 1, unit: 'piece' },
      ]} />);
      expect(unitOptions('Rice cracker')).toContain('pieces');
      fireEvent.click(screen.getByRole('button', { name: 'Edit Rice cracker' }));
      expect(unitOptions('Crepe')).toContain('pieces');
    });

    it('should keep pieces on a row already in pieces, so its unit still shows', () => {
      render(<MealFields {...base} foods={[...foods, saved]} items={[{ foodId: 'senbei-apple', name: 'Rice cracker', quantity: 2, unit: 'piece' }]} />);
      expect(unitOptions('Rice cracker')).toContain('pieces');
    });
  });
});
