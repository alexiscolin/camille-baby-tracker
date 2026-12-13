import { afterEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Timestamp } from 'firebase/firestore';
import { FoodTagInput } from './FoodTagInput';
import { focusQuietly } from '../utils/quiet-focus';
import type { Food, MealItem } from '../types/food';
import { FOOD_SEED } from '../data/food-seed';
import { unitFields } from '../utils/natural-unit';

const foods = [
  { id: 'kabocha', name: 'Kabocha', group: 'vegetable', usageCount: 5 },
  { id: 'shirasu', name: 'Shirasu', group: 'protein', usageCount: 3 },
] as Food[];

describe('FoodTagInput', () => {
  // Each food is drawn once, as its row under the input (see MealFields): a chip above would draw it
  // twice, and its 12 px × was the only way to remove it.
  it('should draw no chip of the foods already in the meal', () => {
    const items = [
      { foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' },
    ] as MealItem[];
    render(<FoodTagInput items={items} onChange={vi.fn()} foods={foods} />);
    expect(screen.queryByText(/Kabocha/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('should say what the empty input is for', () => {
    render(<FoodTagInput items={[]} onChange={vi.fn()} foods={foods} />);
    expect(screen.getByRole('combobox', { name: 'Add food' })).toHaveAttribute('placeholder', 'Search or add a food');
  });

  it('should show suggestions when typing', async () => {
    const user = userEvent.setup();
    render(<FoodTagInput items={[]} onChange={vi.fn()} foods={foods} />);
    await user.type(screen.getByRole('combobox'), 'kab');
    expect(await screen.findByRole('option', { name: /Kabocha/ })).toBeInTheDocument();
  });

  it('should add an item when a suggestion is clicked', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<FoodTagInput items={[]} onChange={onChange} foods={foods} />);
    await user.type(screen.getByRole('combobox'), 'kab');
    await user.click(await screen.findByRole('option', { name: /Kabocha/ }));
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ foodId: 'kabocha', quantity: 0, unit: 'tsp', amountOpen: true }),
    ]);
  });

  it('should say which food was picked once it is added, so its row can open', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onPick = vi.fn();
    render(<FoodTagInput items={[]} onChange={onChange} onPick={onPick} foods={foods} />);
    await user.type(screen.getByRole('combobox'), 'kab');
    await user.click(await screen.findByRole('option', { name: /Kabocha/ }));
    expect(onPick).toHaveBeenCalledWith('kabocha', true);
    expect(onChange).toHaveBeenCalledOnce();
  });

  // On a phone the keyboard covers the row just opened, whose amount is the next tap: the row takes
  // focus (see MealFields), which drops it. iOS keeps the field focused when the tap lands on plain
  // text, so the field is never left to blur by itself.
  describe('where focus goes after a pick', () => {
    afterEach(() => vi.unstubAllGlobals());
    const touch = (coarse: boolean) =>
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: coarse && query === '(pointer: coarse)' }));

    it('should move on from the field when a suggestion is tapped', async () => {
      const user = userEvent.setup();
      const onPick = vi.fn();
      render(<FoodTagInput items={[]} onChange={vi.fn()} onPick={onPick} foods={foods} />);
      await user.type(screen.getByRole('combobox'), 'kab');
      fireEvent.click(await screen.findByRole('option', { name: /Kabocha/ }));
      expect(onPick).toHaveBeenCalledWith('kabocha', true);
    });

    it('should stay in the field when a suggestion is taken with Enter at a keyboard, for the next food', async () => {
      touch(false);
      const user = userEvent.setup();
      const onPick = vi.fn();
      render(<FoodTagInput items={[]} onChange={vi.fn()} onPick={onPick} foods={foods} />);
      await user.type(screen.getByRole('combobox'), 'kab{Enter}');
      expect(onPick).toHaveBeenCalledWith('kabocha', false);
      expect(screen.getByRole('combobox')).toHaveFocus();
    });

    // The return key of a phone's keyboard: the keyboard would cover the row just opened.
    it('should move on from the field when a suggestion is taken with Enter on a touch screen', async () => {
      touch(true);
      const user = userEvent.setup();
      const onPick = vi.fn();
      render(<FoodTagInput items={[]} onChange={vi.fn()} onPick={onPick} foods={foods} />);
      await user.type(screen.getByRole('combobox'), 'kab{Enter}');
      expect(onPick).toHaveBeenCalledWith('kabocha', true);
    });
  });

  describe('a food already in the meal', () => {
    const kabocha = { foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' } as MealItem;

    it('should be opened when picked again, never added twice', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      const onPick = vi.fn();
      render(<FoodTagInput items={[kabocha]} onChange={onChange} onPick={onPick} foods={foods} />);
      await user.type(screen.getByRole('combobox'), 'kab');
      await user.click(await screen.findByRole('option', { name: /Kabocha/ }));
      expect(onChange).not.toHaveBeenCalled();
      expect(onPick).toHaveBeenCalledWith('kabocha', true);
      expect(screen.getByRole('combobox')).toHaveValue('');
    });

    // A photo's line or a dictation's question: the food is in the meal, only not as a chip.
    it('should not be added again when it is in the meal elsewhere, only picked', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      const onPick = vi.fn();
      render(<FoodTagInput items={[]} elsewhere={['kabocha']} onChange={onChange} onPick={onPick} foods={foods} />);
      await user.type(screen.getByRole('combobox'), 'kab');
      await user.click(await screen.findByRole('option', { name: /Kabocha/ }));
      expect(onChange).not.toHaveBeenCalled();
      expect(onPick).toHaveBeenCalledWith('kabocha', true);
    });

    it('should be opened when typed again by hand, never added twice', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      const onPick = vi.fn();
      const biscuit = { foodId: 'zzz-biscuit-maison', name: 'zzz biscuit maison', quantity: 2, unit: 'piece' } as MealItem;
      render(<FoodTagInput items={[biscuit]} onChange={onChange} onPick={onPick} foods={foods} />);
      await user.type(screen.getByRole('combobox'), 'zzz biscuit maison{Enter}');
      expect(onChange).not.toHaveBeenCalled();
      expect(onPick).toHaveBeenCalledWith('zzz-biscuit-maison', expect.any(Boolean));
    });
  });

  it('should start a food at the amount last logged for it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const remembered = [{ ...foods[0], lastAmount: { quantity: 3, unit: 'tsp', at: Timestamp.fromMillis(1_000) } }] as Food[];
    render(<FoodTagInput items={[]} onChange={onChange} foods={remembered} />);
    await user.type(screen.getByRole('combobox'), 'kab');
    await user.click(await screen.findByRole('option', { name: /Kabocha/ }));
    expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ foodId: 'kabocha', quantity: 3, unit: 'tsp', remembered: true })]);
  });

  it.each([
    ['ハイハイン', 'yasai-haihain', 'piece'],
    ['牛乳', 'milk-whole', 'ml'],
  ] as const)('should open « %s » in its natural unit when picked, with no amount', async (query, foodId, unit) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<FoodTagInput items={[]} onChange={onChange} foods={foods} />);
    await user.type(screen.getByRole('combobox'), query);
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ foodId, quantity: 0, unit, amountOpen: true })]);
  });

  it('should open a catalog food in the unit its seed row gives it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    // As the catalog reads it: the family's own document, with the seed row's unit joined.
    const row = FOOD_SEED.find((s) => s.id === 'strawberry')!;
    const strawberry = { id: row.id, name: 'Strawberry', group: row.group, usageCount: 2, ...unitFields(row) } as Food;
    render(<FoodTagInput items={[]} onChange={onChange} foods={[strawberry]} />);
    await user.type(screen.getByRole('combobox'), 'straw');
    await user.click(await screen.findByRole('option', { name: /Strawberry/ }));
    expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ foodId: 'strawberry', quantity: 0, unit: 'piece', amountOpen: true })]);
  });

  it('should ask the unit and the amount of a hand-typed food', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<FoodTagInput items={[]} onChange={onChange} foods={foods} />);
    await user.type(screen.getByRole('combobox'), 'zzz biscuit maison');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ foodId: 'zzz-biscuit-maison', quantity: 0, unitOpen: true, amountOpen: true })]);
  });

  it('should add the highlighted suggestion on Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<FoodTagInput items={[]} onChange={onChange} foods={foods} />);
    // 'a' substring-matches both catalog foods (neither is a prefix match), so
    // they tie-break on usageCount desc: Kabocha (5) first, Shirasu (3) second.
    // ArrowDown moves off the default top highlight (Kabocha) onto Shirasu, so
    // this assertion fails if Enter ignored the highlight and used the default.
    await user.type(screen.getByRole('combobox'), 'a');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ foodId: 'shirasu' }),
    ]);
  });

  it('should close the suggestion list on Escape', async () => {
    const user = userEvent.setup();
    render(<FoodTagInput items={[]} onChange={vi.fn()} foods={foods} />);
    await user.type(screen.getByRole('combobox'), 'kab');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  describe('a list left open over the page', () => {
    const page = (onChange = vi.fn(), onOutside = vi.fn()) => render(
      <>
        <FoodTagInput items={[]} onChange={onChange} foods={foods} />
        <p>Amounts below</p>
        <button type="button" onClick={onOutside}>Edit Kabocha</button>
        <input aria-label="Notes" />
      </>,
    );

    it('should close when a field further down is tapped, and let that tap through', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      const onOutside = vi.fn();
      page(onChange, onOutside);
      await user.click(screen.getByRole('combobox'));
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Edit Kabocha' }));

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(onOutside).toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
    });

    // iOS keeps the field focused when the tap lands on plain text: no blur ever comes.
    it('should close on a tap outside it even when the field keeps its focus', async () => {
      const user = userEvent.setup();
      page();
      await user.click(screen.getByRole('combobox'));

      fireEvent.pointerDown(screen.getByText('Amounts below'));

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      expect(screen.getByRole('combobox')).toHaveFocus();
    });

    it('should close when focus moves on to another field', async () => {
      const user = userEvent.setup();
      page();
      await user.type(screen.getByRole('combobox'), 'kab');

      await user.tab();

      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    // iOS keeps the keyboard up once the list is closed: Return must not add a food never shown.
    it('should not add a suggestion on Enter once the list is closed', async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      page(onChange);
      await user.click(screen.getByRole('combobox'));
      fireEvent.pointerDown(screen.getByText('Amounts below'));

      await user.keyboard('{Enter}');

      expect(onChange).not.toHaveBeenCalled();
    });

    // Focus given back from script (see MealFields, after a Remove) is not a tap: no list over the form.
    it('should open its list on a focus the user gives, never on one from script', async () => {
      const user = userEvent.setup();
      page();
      focusQuietly(screen.getByRole('combobox'));
      expect(screen.getByRole('combobox')).toHaveFocus();
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

      await user.click(screen.getByRole('combobox'));
      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('should open its list when tabbed into', async () => {
      const user = userEvent.setup();
      page();
      await user.tab();
      expect(screen.getByRole('combobox')).toHaveFocus();
      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });

    it('should open again when the still-focused field is tapped', async () => {
      const user = userEvent.setup();
      page();
      await user.click(screen.getByRole('combobox'));
      fireEvent.pointerDown(screen.getByText('Amounts below'));

      await user.click(screen.getByRole('combobox'));

      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });
  });

  it('should stop accepting items at the maximum', async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      foodId: `f${i}`, name: `F${i}`, quantity: 1, unit: 'tsp',
    })) as MealItem[];
    render(<FoodTagInput items={items} onChange={vi.fn()} foods={foods} maxItems={12} />);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('should show the Japanese name under a suggestion and find a food by it', async () => {
    const user = userEvent.setup();
    render(<FoodTagInput items={[]} onChange={vi.fn()} foods={[]} />);
    await user.type(screen.getByRole('combobox'), 'にんじん');
    const option = await screen.findByRole('option', { name: /Carrot, boiled/ });
    expect(option).toHaveTextContent('にんじん');
  });
});
