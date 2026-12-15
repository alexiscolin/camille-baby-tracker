import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MealItem, MealScale, PieceName, ProductLabel } from '../../types/food';
import type { VoiceQuestion } from '../../types/voice-meal';
import { photoLines } from '../../utils/photo-lines';
import { PhotoLineCard } from './PhotoLineCard';
import sheet from './PhotoLineCard.module.css?raw';

/** Every photo line of a meal, each its own card, as the meal's list draws them (see MealFields). */
function PhotoLines({ items, ...props }: Omit<ComponentProps<typeof PhotoLineCard>, 'line'>) {
  return photoLines(items).map((line) => <PhotoLineCard key={line.id} line={line} items={items} {...props} />);
}

const POUCH = 'まるごと果実 りんご バナナ にんじん';
const pack = (guessed = false) => ({ key: 'pouch', name: POUCH, grams: guessed ? 30 : 70, guessed });
const row = (foodId: string, name: string, one: number, scale: Partial<MealScale> = {}, over: Partial<MealItem> = {}): MealItem => ({
  foodId, name, quantity: one, unit: 'g', acceptance: 'all', scale: { one, steps: 'fraction', estimated: true, ...scale }, ...over,
});
const pouch = (guessed = false) => [
  row('apple', 'Apple', 35, { pack: pack(guessed) }), row('banana', 'Banana', 23, { pack: pack(guessed) }), row('carrot', 'Carrot', 12, { pack: pack(guessed) }),
];
const kabocha = row('kabocha', 'Kabocha', 30);
const SENBEI: ProductLabel = { nameJa: '鉄分りんごせんべい', group: 'grain', allergens: [], nutrients: null, unit: 'piece', gramsPerPiece: 1.7, piecesPerPack: 2 };
const senbei = (piecesPerPack = 2): MealItem => ({
  foodId: 'senbei-iron', name: 'Rice cracker', quantity: piecesPerPack, unit: 'piece', acceptance: 'all',
  scale: { one: 1, steps: 'count', estimated: true }, product: { ...SENBEI, piecesPerPack },
});
/** A line's amount chips: never « She ate », nor Remove. */
const chips = (line: HTMLElement) => within(line).getAllByRole('button').filter((b) => b.className === 'chip');
const pressed = (line: HTMLElement) => chips(line).filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
const ACCEPTANCE_BUTTONS = ['All', 'Most', 'Half', 'A taste', 'Refused'];
/** A line's « She ate », named with the line as heard: « She ate Kabocha ». */
const sheAte = (title: string) => screen.getByRole('group', { name: `She ate ${title}` });
const ate = (title: string) => within(sheAte(title)).getAllByRole('button')
  .filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
/** A pack of 6 frozen blocks, 15 g each: its rows sized from one block. */
const BLOCKS = 'やさいブロック';
const blocks = (factor = 1, over: Partial<MealItem> = {}) => {
  const scale = { steps: 'count' as const, pack: { key: 'blocks', name: BLOCKS, grams: 15, guessed: false } };
  return [row('carrot', 'Carrot', 8, scale, over), row('spinach', 'Spinach', 5, scale, over), row('onion', 'Onion', 3, scale, over)]
    .map((r) => ({ ...r, quantity: r.scale!.one * factor }));
};
const BLOCKS_TITLE = `${BLOCKS} · 15 g each`;
const NOUNS: Record<string, PieceName> = { egg: { one: 'egg', other: 'eggs' } };
const EGG_GRAMS = (id: string) => (id === 'egg' ? 59.3 : undefined);
const egg = (pieces = 1 / 3): MealItem => ({
  foodId: 'egg', name: 'Egg', quantity: pieces, unit: 'piece', acceptance: 'all', scale: { one: 1 / 3, steps: 'fraction', estimated: true },
});
/** A line's free amount, named for its unit: « Amount in portions ». */
const field = (line: HTMLElement) => within(line).getByRole('textbox');

describe('PhotoLineCard', () => {
  it('should read a counted food in its own noun', () => {
    const egg: MealItem = {
      foodId: 'egg', name: 'Egg', quantity: 1 / 3, unit: 'piece', acceptance: 'all', scale: { one: 1 / 3, steps: 'fraction', estimated: true },
    };
    render(<PhotoLines items={[egg]} onChange={vi.fn()} pieceNameOf={() => ({ one: 'egg', other: 'eggs' })} />);
    expect(screen.getByRole('group', { name: 'Egg' })).toHaveTextContent('≈⅓ egg, a portion at her stage');
  });

  it('should draw a pouch as one line of its foods and their amounts, its whole pouch chosen', () => {
    render(<PhotoLines items={pouch()} onChange={vi.fn()} />);
    const line = screen.getByRole('group', { name: `${POUCH} · 70 g` });
    expect(line).toHaveTextContent('Apple ≈35 g · Banana ≈23 g · Carrot ≈12 g');
    expect(chips(line).map((b) => b.textContent)).toEqual(['¼', '½', '1']);
    expect(pressed(line)).toEqual(['1']);
  });

  // « 6 blocks »: the parent counts the blocks she ate, never a fraction of a guessed meal.
  it('should count a pack of portions in its portions, « Portions » above its chips', () => {
    render(<PhotoLines items={blocks()} onChange={vi.fn()} />);
    const line = screen.getByRole('group', { name: BLOCKS_TITLE });
    expect(chips(line).map((b) => b.textContent)).toEqual(['1', '2', '3']);
    expect(pressed(line)).toEqual(['1']);
    const label = within(line).getByText('Portions');
    expect(label.compareDocumentPosition(chips(line)[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(line).queryByText('Packs')).not.toBeInTheDocument();
  });

  it('should set every food of a pack to the portions tapped', async () => {
    const onChange = vi.fn();
    render(<PhotoLines items={blocks()} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: '3' }));
    expect(onChange.mock.calls[0][0].map((i: MealItem) => [i.quantity, i.scale?.estimated])).toEqual([[24, false], [15, false], [9, false]]);
  });

  // « dans tous les cas »: when no chip fits, what was given is typed, in the chips' own unit.
  describe('a free amount', () => {
    it('should be on every line, after its chips and before « She ate », in the line\'s own unit', () => {
      render(<PhotoLines items={[...pouch(), ...blocks(), kabocha, senbei(), egg()]} onChange={vi.fn()} pieceNameOf={(id) => NOUNS[id]} />);
      for (const [title, name, unit] of [
        [`${POUCH} · 70 g`, 'Amount in packs', 'packs'], [BLOCKS_TITLE, 'Amount in portions', 'portions'],
        ['Kabocha', 'Amount in grams', 'g'], ['Rice cracker', 'Amount in pieces', 'pieces'], ['Egg', 'Amount in eggs', 'eggs'],
      ]) {
        const line = screen.getByRole('group', { name: title });
        const input = within(line).getByRole('textbox', { name });
        expect(input).toHaveAttribute('inputmode', 'decimal');
        expect(input.parentElement).toHaveTextContent(new RegExp(`^${unit}$`));
        const lastChip = chips(line).at(-1)!;
        // Never among the chips: it never pushes them, nor they it.
        expect(lastChip.parentElement!.contains(input)).toBe(false);
        expect(lastChip.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(input.compareDocumentPosition(sheAte(title)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
    });

    it('should set every food of a pack to a typed count of portions on Enter, as a chip would, « She ate » kept', async () => {
      const onChange = vi.fn();
      render(<PhotoLines items={blocks(1, { acceptance: 'half' })} onChange={onChange} />);
      await userEvent.type(field(screen.getByRole('group', { name: BLOCKS_TITLE })), '5{Enter}');
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange.mock.calls[0][0].map((i: MealItem) => [i.quantity, i.acceptance, i.scale?.estimated]))
        .toEqual([[40, 'half', false], [25, 'half', false], [15, 'half', false]]);
    });

    it('should record a typed amount once focus leaves, never per keystroke', async () => {
      const onChange = vi.fn();
      render(<PhotoLines items={pouch()} onChange={onChange} />);
      await userEvent.type(field(screen.getByRole('group', { name: `${POUCH} · 70 g` })), '1,5');
      expect(onChange).not.toHaveBeenCalled();
      await userEvent.click(document.body);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange.mock.calls[0][0].map((i: MealItem) => i.quantity)).toEqual([52.5, 34.5, 18]);
    });

    it('should set a lone food to exactly what was typed, in grams or in its own pieces', async () => {
      const onChange = vi.fn();
      const show = (items: MealItem[]) => <PhotoLines items={items} onChange={onChange} pieceNameOf={(id) => NOUNS[id]} gramsPerPieceOf={EGG_GRAMS} />;
      const { rerender } = render(show([kabocha, egg()]));
      await userEvent.type(field(screen.getByRole('group', { name: 'Kabocha' })), '23{Enter}');
      expect(onChange.mock.calls[0][0][0]).toEqual({ ...kabocha, quantity: 23, scale: { ...kabocha.scale!, estimated: false } });
      rerender(show(onChange.mock.calls[0][0]));
      await userEvent.type(field(screen.getByRole('group', { name: 'Egg' })), '1,5{Enter}');
      // Leaving the kabocha's field, at the amount it recorded, records nothing again.
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange.mock.calls[1][0][1]).toMatchObject({ quantity: 1.5, unit: 'piece', scale: { estimated: false } });
    });

    // An empty pill with only « portions » on its right reads as a label: « Other » says it is typed in.
    it('should say « Other » in it while it is empty', () => {
      render(<PhotoLines items={[...blocks(), kabocha]} onChange={vi.fn()} />);
      expect(field(screen.getByRole('group', { name: BLOCKS_TITLE }))).toHaveAttribute('placeholder', 'Other');
      expect(field(screen.getByRole('group', { name: 'Kabocha' }))).toHaveAttribute('placeholder', 'Other');
    });

    // A pack not read as portions: « 1/6 » of it, typed as the parent reads it, and kept as typed.
    it('should take a fraction of a pack, and keep showing it as typed', async () => {
      const onChange = vi.fn();
      const { rerender } = render(<PhotoLines items={pouch()} onChange={onChange} />);
      const line = () => screen.getByRole('group', { name: `${POUCH} · 70 g` });
      await userEvent.type(field(line()), '1/6{Enter}');
      expect(onChange.mock.calls[0][0].map((i: MealItem) => i.quantity)).toEqual([35, 23, 12].map((one) => one * (1 / 6)));
      rerender(<PhotoLines items={onChange.mock.calls[0][0]} onChange={onChange} />);
      expect(field(line())).toHaveValue('1/6');
      expect(pressed(line())).toEqual([]);
      await userEvent.click(document.body);
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    // Drawn from the meal (reopened, or set elsewhere): as a row prints it, a fraction when one names it.
    it('should show an amount it is drawn with as its fraction when one names it, else as a decimal', () => {
      render(<PhotoLines items={[...blocks(1.5), { ...kabocha, quantity: 12.35 }, ...pouch().map((r) => ({ ...r, quantity: r.scale!.one / 6 }))]} onChange={vi.fn()} />);
      expect(field(screen.getByRole('group', { name: BLOCKS_TITLE }))).toHaveValue('1½');
      expect(field(screen.getByRole('group', { name: 'Kabocha' }))).toHaveValue('12.35');
      expect(field(screen.getByRole('group', { name: `${POUCH} · 70 g` }))).toHaveValue('0.17');
    });

    it('should never rewrite the amount it is drawn with when left untouched', async () => {
      const onChange = vi.fn();
      render(<PhotoLines items={pouch().map((r) => ({ ...r, quantity: r.scale!.one / 6 }))} onChange={onChange} />);
      await userEvent.click(field(screen.getByRole('group', { name: `${POUCH} · 70 g` })));
      await userEvent.click(document.body);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('should show the amount when no chip shows it, no chip pressed then', () => {
      render(<PhotoLines items={[...blocks(5), { ...kabocha, quantity: 23 }, { ...senbei(6), quantity: 7 }]} onChange={vi.fn()} />);
      const pack = screen.getByRole('group', { name: BLOCKS_TITLE });
      expect(field(pack)).toHaveValue('5');
      expect(pressed(pack)).toEqual([]);
      expect(field(screen.getByRole('group', { name: 'Kabocha' }))).toHaveValue('23');
      // A bag keeps its own count among its chips, whatever its amount: the field never adds or takes a chip.
      const bag = screen.getByRole('group', { name: 'Rice cracker' });
      expect(chips(bag).map((b) => b.textContent)).toEqual(['1', '2', '3', '4', '6']);
      expect(field(bag)).toHaveValue('7');
      expect(pressed(bag)).toEqual([]);
    });

    it('should be empty while a chip shows the amount', () => {
      render(<PhotoLines items={[...blocks(2), kabocha]} onChange={vi.fn()} />);
      expect(field(screen.getByRole('group', { name: BLOCKS_TITLE }))).toHaveValue('');
      expect(field(screen.getByRole('group', { name: 'Kabocha' }))).toHaveValue('');
    });

    it('should show what it recorded, and clear once a chip is tapped, the chip deciding alone', async () => {
      const onChange = vi.fn();
      const { rerender } = render(<PhotoLines items={blocks()} onChange={onChange} />);
      const line = () => screen.getByRole('group', { name: BLOCKS_TITLE });
      await userEvent.type(field(line()), '5{Enter}');
      rerender(<PhotoLines items={onChange.mock.calls[0][0]} onChange={onChange} />);
      expect(field(line())).toHaveValue('5');
      await userEvent.type(field(line()), '{Backspace}4');
      await userEvent.click(within(line()).getByRole('button', { name: '2' }));
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange.mock.calls[1][0].map((i: MealItem) => i.quantity)).toEqual([16, 10, 6]);
      expect(field(line())).toHaveValue('');
    });

    it.each([
      ['zero', '0', 'Not a number yet'], ['a half-typed number', '1,', 'Not a number yet'], ['words', 'abc', 'Not a number yet'],
      ['more than one meal holds', '5', 'Too much for one meal'],
    ])('should record nothing for %s, and say why', async (_name, typed, why) => {
      const onChange = vi.fn();
      render(<PhotoLines items={pouch()} onChange={onChange} />);
      const input = field(screen.getByRole('group', { name: `${POUCH} · 70 g` }));
      await userEvent.type(input, `${typed}{Enter}`);
      fireEvent.blur(input);
      expect(onChange).not.toHaveBeenCalled();
      expect(input).toHaveValue(typed);
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(input).toHaveAccessibleDescription(why);
    });

    // Typed, even the amount it already stands at, an estimate is confirmed there and then, as a chip
    // tap confirms it; only a field left untouched waits for Save.
    it('should confirm the estimate when the amount it stands at is typed, as a chip would', async () => {
      const onChange = vi.fn();
      render(<PhotoLines items={[...blocks(), { ...kabocha, quantity: 23 }]} onChange={onChange} />);
      await userEvent.type(field(screen.getByRole('group', { name: BLOCKS_TITLE })), '1{Enter}');
      expect(onChange.mock.calls[0][0].slice(0, 3).map((i: MealItem) => [i.quantity, i.scale?.estimated]))
        .toEqual([[8, false], [5, false], [3, false]]);
      // Drawn « 23 », no chip at it: typed again, it is the parent's.
      const lone = field(screen.getByRole('group', { name: 'Kabocha' }));
      expect(lone).toHaveValue('23');
      await userEvent.clear(lone);
      await userEvent.type(lone, '23{Enter}');
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange.mock.calls[1][0][3]).toEqual({ ...kabocha, quantity: 23, scale: { ...kabocha.scale!, estimated: false } });
    });

    // What a chip records, typing records too: a bag of 12 biscuits, three portions of 180 g.
    it('should take any amount up to its largest chip, whatever a meal holds', async () => {
      const onChange = vi.fn();
      const biscuits = { ...senbei(12), quantity: 2, product: { ...SENBEI, gramsPerPiece: 5, piecesPerPack: 12 } };
      const big = blocks().map((r) => ({ ...r, scale: { ...r.scale!, pack: { ...r.scale!.pack!, grams: 180 } } }));
      render(<PhotoLines items={[biscuits, ...big]} onChange={onChange} />);
      await userEvent.type(field(screen.getByRole('group', { name: 'Rice cracker' })), '12{Enter}');
      await userEvent.type(field(screen.getByRole('group', { name: `${BLOCKS} · 180 g each` })), '3{Enter}');
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange.mock.calls[0][0][0]).toMatchObject({ quantity: 12, scale: { estimated: false } });
      expect(onChange.mock.calls[1][0].slice(1).map((i: MealItem) => i.quantity)).toEqual([24, 15, 9]);
    });

    it('should hold an amount past its largest chip to what a meal holds', async () => {
      const onChange = vi.fn();
      const biscuits = { ...senbei(12), quantity: 2, product: { ...SENBEI, gramsPerPiece: 5, piecesPerPack: 12 } };
      const big = blocks().map((r) => ({ ...r, scale: { ...r.scale!, pack: { ...r.scale!.pack!, grams: 180 } } }));
      render(<PhotoLines items={[biscuits, ...big]} onChange={onChange} />);
      const bag = field(screen.getByRole('group', { name: 'Rice cracker' }));
      const pack = field(screen.getByRole('group', { name: `${BLOCKS} · 180 g each` }));
      await userEvent.type(bag, '13{Enter}');
      await userEvent.type(pack, '4{Enter}');
      expect(onChange).not.toHaveBeenCalled();
      expect(bag).toHaveAccessibleDescription('Too much for one meal');
      expect(pack).toHaveAccessibleDescription('Too much for one meal');
    });

    // A hint appears as « 1/6 » is typed (at « 1/ ») and a chip clears it: « She ate » never moves under a finger.
    it('should keep its hint\'s line while nothing is wrong', async () => {
      render(<PhotoLines items={[kabocha]} onChange={vi.fn()} />);
      const line = screen.getByRole('group', { name: 'Kabocha' });
      const slot = field(line).closest('label')!.nextElementSibling!;
      expect(slot).toHaveClass('hintLine');
      expect(slot).toBeEmptyDOMElement();
      await userEvent.type(field(line), '1/');
      expect(field(line).closest('label')!.nextElementSibling).toBe(slot);
      expect(slot).toHaveTextContent('Not a number yet');
      expect(/\.hintLine\s*\{[^}]*min-height:/.test(sheet)).toBe(true);
    });

    // Save goes to it (see EventModal), as to a row still asking: what it holds is never dropped unseen.
    it.each([['half typed', '1/'], ['too much', '500']])('should mark its line open while it holds what records nothing (%s)', async (_name, typed) => {
      render(<PhotoLines items={[kabocha]} onChange={vi.fn()} />);
      const line = screen.getByRole('group', { name: 'Kabocha' });
      expect(line).not.toHaveAttribute('data-open');
      await userEvent.type(field(line), typed);
      expect(line).toHaveAttribute('data-open');
      await userEvent.click(within(line).getByRole('button', { name: '½' }));
      expect(line).not.toHaveAttribute('data-open');
    });

    it('should hold a lone food to the bounds of a typed amount', async () => {
      const onChange = vi.fn();
      render(<PhotoLines items={[kabocha, egg()]} onChange={onChange} pieceNameOf={(id) => NOUNS[id]} gramsPerPieceOf={EGG_GRAMS} />);
      await userEvent.type(field(screen.getByRole('group', { name: 'Kabocha' })), '500{Enter}');
      await userEvent.type(field(screen.getByRole('group', { name: 'Egg' })), '12{Enter}');
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  // « 1 » of what? A pack's chips count its containers (a jar, a pouch, a box): said once, on its own
  // line above them, as « Served » is above a typed row's.
  it('should say what a pack line\'s chips count, above them', () => {
    render(<PhotoLines items={[...pouch(), kabocha, senbei()]} onChange={vi.fn()} />);
    const line = screen.getByRole('group', { name: `${POUCH} · 70 g` });
    const label = within(line).getByText('Packs');
    const quarter = within(line).getByRole('button', { name: '¼' });
    expect(label.parentElement).not.toBe(quarter.parentElement);
    expect(label.compareDocumentPosition(quarter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A portion says its amount on its own line (« ≈30 g »), a bag its pieces.
    expect(within(screen.getByRole('group', { name: 'Kabocha' })).queryByText('Packs')).not.toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Rice cracker' })).queryByText('Packs')).not.toBeInTheDocument();
  });

  // What she ate, on every product entered, as on a row typed by hand: its own row under the amounts,
  // never one more amount, nor wrapping in among them.
  it('should ask « She ate » on every line, as a row typed by hand, under the amounts', () => {
    const egg: MealItem = { ...kabocha, foodId: 'egg', name: 'Egg', unit: 'piece', quantity: 1 / 3, scale: { one: 1 / 3, steps: 'fraction', estimated: true } };
    render(<PhotoLines items={[...pouch(), kabocha, senbei(), egg]} onChange={vi.fn()} />);
    for (const title of [`${POUCH} · 70 g`, 'Kabocha', 'Rice cracker', 'Egg']) {
      expect(within(sheAte(title)).getAllByRole('button').map((b) => b.textContent)).toEqual(ACCEPTANCE_BUTTONS);
      expect(ate(title)).toEqual(['All']);
      expect(within(sheAte(title)).getByText('She ate')).toBeInTheDocument();
      const line = screen.getByRole('group', { name: title });
      const lastChip = chips(line).at(-1)!;
      expect(sheAte(title).contains(lastChip)).toBe(false);
      expect(lastChip.compareDocumentPosition(sheAte(title)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // The lone « Refused » is gone: « She ate » says it.
    expect(within(screen.getByRole('group', { name: 'Kabocha' })).getAllByRole('button', { name: 'Refused' })).toHaveLength(1);
  });

  it('should answer what she ate of every food of the pouch together, its amounts kept', async () => {
    const onChange = vi.fn();
    render(<PhotoLines items={pouch()} onChange={onChange} />);
    await userEvent.click(within(sheAte(`${POUCH} · 70 g`)).getByRole('button', { name: 'Most' }));
    expect(onChange.mock.calls[0][0].map((i: MealItem) => [i.quantity, i.acceptance])).toEqual([[35, 'most'], [23, 'most'], [12, 'most']]);
  });

  // As on a row typed by hand: how much was served, then what she ate of it, each its own answer.
  it('should never change « She ate » on an amount', async () => {
    const onChange = vi.fn();
    const refused = pouch().map((row) => ({ ...row, acceptance: 'refused' as const }));
    render(<PhotoLines items={refused} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: '½' }));
    expect(onChange.mock.calls[0][0].map((i: MealItem) => [i.quantity, i.acceptance])).toEqual([[17.5, 'refused'], [11.5, 'refused'], [6, 'refused']]);
  });

  it('should halve every food of the pouch on ½', async () => {
    const onChange = vi.fn();
    render(<PhotoLines items={pouch()} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: '½' }));
    expect(onChange.mock.calls[0][0].map((i: MealItem) => [i.quantity, i.acceptance, i.scale?.estimated])).toEqual([
      [17.5, 'all', false], [11.5, 'all', false], [6, 'all', false],
    ]);
  });

  // Served, not eaten: at the amount it stands at, still an estimate until an amount is given.
  it('should refuse the whole pouch at its amount, and show it refused', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<PhotoLines items={pouch()} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Refused' }));
    const refused: MealItem[] = onChange.mock.calls[0][0];
    expect(refused.map((i) => [i.quantity, i.acceptance])).toEqual([[35, 'refused'], [23, 'refused'], [12, 'refused']]);
    rerender(<PhotoLines items={refused} onChange={onChange} />);
    const title = `${POUCH} · 70 g`;
    expect(ate(title)).toEqual(['Refused']);
    expect(pressed(screen.getByRole('group', { name: title }))).toEqual(['1']);
    expect(screen.getByRole('group', { name: title })).toHaveTextContent('Apple ≈35 g · Banana ≈23 g · Carrot ≈12 g');
  });

  // A tap on « She ate » leaves every line above it as it was: nothing moves under the finger.
  it('should keep what is above « She ate » as it was when she refused a pack whose food is asked below', async () => {
    const chicken: VoiceQuestion = {
      id: 'q-chicken', heard: '鶏肉', amountOpen: true, firstAllergens: ['chicken'], pack: { key: 'pouch', name: POUCH },
      pick: { kind: 'variant', choices: [{ foodId: 'chicken-mince-cooked', name: 'Chicken mince', label: 'Chicken mince' }] },
    };
    const onChange = vi.fn();
    const title = `${POUCH} · 70 g`;
    const { rerender } = render(<PhotoLines items={pouch()} onChange={onChange} asked={[chicken]} />);
    const above = () => {
      const line = screen.getByRole('group', { name: title });
      const texts: string[] = [];
      for (const el of line.children) {
        if (el.contains(sheAte(title)) || el === sheAte(title)) break;
        texts.push(el.textContent ?? '');
      }
      return texts;
    };
    const before = above();
    await userEvent.click(within(sheAte(title)).getByRole('button', { name: 'Refused' }));
    rerender(<PhotoLines items={onChange.mock.calls[0][0]} onChange={onChange} asked={[chicken]} />);
    expect(above()).toEqual(before);
    expect(screen.getByRole('group', { name: title })).toHaveTextContent('Chicken: not asked');
  });

  it('should remove the whole pouch and nothing else', async () => {
    const onChange = vi.fn();
    render(<PhotoLines items={[...pouch(), kabocha]} onChange={onChange} />);
    await userEvent.click(within(screen.getByRole('group', { name: `${POUCH} · 70 g` })).getByRole('button', { name: 'Remove' }));
    expect(onChange).toHaveBeenCalledWith([kabocha]);
  });

  it('should say when a pouch\'s weight was not on the photos', () => {
    render(<PhotoLines items={pouch(true)} onChange={vi.fn()} />);
    expect(screen.getByRole('group', { name: `${POUCH} · weight not on the photos` })).toHaveTextContent('Apple ≈35 g');
  });

  it('should give a lone food its portion, and say where it comes from', () => {
    render(<PhotoLines items={[kabocha]} onChange={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Kabocha' })).toHaveTextContent('≈30 g, a portion at her stage');
  });

  it('should count a bag of crackers in pieces, one bag chosen', () => {
    render(<PhotoLines items={[senbei()]} onChange={vi.fn()} />);
    const line = screen.getByRole('group', { name: 'Rice cracker' });
    expect(line).toHaveTextContent('≈2 pieces, one bag');
    expect(chips(line).map((b) => b.textContent)).toEqual(['1', '2', '3', '4']);
    expect(pressed(line)).toEqual(['2']);
  });

  it('should offer a bag of more pieces than the chips count', () => {
    render(<PhotoLines items={[senbei(6)]} onChange={vi.fn()} />);
    expect(chips(screen.getByRole('group', { name: 'Rice cracker' })).map((b) => b.textContent)).toEqual(['1', '2', '3', '4', '6']);
  });

  it('should draw nothing for rows typed by hand', () => {
    const { container } = render(<PhotoLines items={[{ foodId: 'pea', name: 'Pea', quantity: 1, unit: 'tsp' }]} onChange={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('should show each food\'s advice on its line', () => {
    const hintOf = (item: MealItem) => (item.foodId === 'banana' ? 'Mash it well.' : null);
    render(<PhotoLines items={[...pouch(), kabocha]} onChange={vi.fn()} hintOf={hintOf} />);
    expect(screen.getByRole('group', { name: `${POUCH} · 70 g` })).toHaveTextContent('Banana · Mash it well.');
    expect(screen.getByRole('group', { name: 'Kabocha' })).not.toHaveTextContent('Mash');
  });

  // The jar's chicken, asked under it: the jar itself says it is not forgotten.
  it('should say on a pack\'s line which of its foods is still asked below', () => {
    const chicken: VoiceQuestion = {
      id: 'q-chicken', heard: '鶏肉', amountOpen: true, firstAllergens: ['chicken'], pack: { key: 'pouch', name: POUCH },
      pick: { kind: 'variant', choices: [{ foodId: 'chicken-mince-cooked', name: 'Chicken mince', label: 'Chicken mince' }] },
    };
    const rice: VoiceQuestion = { ...chicken, id: 'q-rice', heard: '米', firstAllergens: undefined };
    // Its own allergen: were it said on this pouch's line, its words would show (the chicken's would not).
    const elsewhere: VoiceQuestion = { ...chicken, id: 'q-other', heard: '鮭', firstAllergens: ['salmon'], pack: { key: 'other', name: 'Other jar' } };
    render(<PhotoLines items={[...pouch(), kabocha]} onChange={vi.fn()} asked={[chicken, rice, elsewhere]} />);
    // Said last, under its answers: right above the question it points to, and moving nothing as « She ate » is answered.
    const line = screen.getByRole('group', { name: `${POUCH} · 70 g` });
    expect(line).toHaveTextContent('Apple ≈35 g · Banana ≈23 g · Carrot ≈12 g');
    expect(line.lastElementChild).toHaveTextContent(/^Chicken: first time, confirm below · « 米 »: confirm below$/);
    expect(screen.getByRole('group', { name: `${POUCH} · 70 g` })).not.toHaveTextContent(/salmon/i);
    expect(screen.getByRole('group', { name: 'Kabocha' })).not.toHaveTextContent('confirm');
  });

  // Refused, the pouch's foods asked apart are not asked (see VoiceQuestionCard): nothing to confirm.
  it('should say a refused pack\'s food asked apart is not asked', () => {
    const chicken: VoiceQuestion = {
      id: 'q-chicken', heard: '鶏肉', amountOpen: true, firstAllergens: ['chicken'], pack: { key: 'pouch', name: POUCH },
      pick: { kind: 'variant', choices: [{ foodId: 'chicken-mince-cooked', name: 'Chicken mince', label: 'Chicken mince' }] },
    };
    const refused = pouch().map((row) => ({ ...row, acceptance: 'refused' as const }));
    render(<PhotoLines items={refused} onChange={vi.fn()} asked={[chicken]} />);
    const line = screen.getByRole('group', { name: `${POUCH} · 70 g` });
    expect(line.lastElementChild).toHaveTextContent(/^Chicken: not asked$/);
    expect(line).not.toHaveTextContent('confirm');
  });

  // « Most of it » on a note on the photos: she ate it, as « She ate » says, said once.
  it('should show what a note said she ate as « She ate »', () => {
    render(<PhotoLines items={[{ ...kabocha, acceptance: 'half' }]} onChange={vi.fn()} />);
    expect(ate('Kabocha')).toEqual(['Half']);
    expect(screen.getByRole('group', { name: 'Kabocha' })).not.toHaveTextContent('About half');
  });

  // A parent reads ½ on an egg's line as half an egg, as on a row typed by hand: never half the estimate.
  describe('a counted food on its own', () => {
    const NAMES: Record<string, PieceName> = { egg: { one: 'egg', other: 'eggs' }, strawberry: { one: 'strawberry', other: 'strawberries' } };
    const WEIGHTS: Record<string, number> = { egg: 59.3, strawberry: 16.7 };
    const counted = (foodId: string, name: string, pieces: number): MealItem => ({
      foodId, name, quantity: pieces, unit: 'piece', acceptance: 'all', scale: { one: pieces, steps: 'fraction', estimated: true },
    });
    const show = (items: MealItem[], onChange = vi.fn()) => (
      <PhotoLines items={items} onChange={onChange} pieceNameOf={(id) => NAMES[id]} gramsPerPieceOf={(id) => WEIGHTS[id]} />
    );
    const labels = (line: HTMLElement) => chips(line).map((b) => b.textContent);

    it('should offer an egg its own parts, and save half an egg on ½', async () => {
      const onChange = vi.fn();
      const { rerender } = render(show([counted('egg', 'Egg', 1 / 3)], onChange));
      const line = () => screen.getByRole('group', { name: 'Egg' });
      expect(labels(line())).toEqual(['¼', '⅓', '½', '¾', '1', '2']);
      expect(pressed(line())).toEqual(['⅓']);

      await userEvent.click(within(line()).getByRole('button', { name: '½' }));
      const saved: MealItem[] = onChange.mock.calls[0][0];
      expect(saved).toEqual([{ ...counted('egg', 'Egg', 1 / 3), quantity: 0.5, scale: { one: 1 / 3, steps: 'fraction', estimated: false } }]);

      rerender(show(saved, onChange));
      expect(line()).toHaveTextContent('½ egg');
      expect(line()).not.toHaveTextContent('0.17');
      expect(pressed(line())).toEqual(['½']);
    });

    it('should reach a whole egg and two eggs', async () => {
      const onChange = vi.fn();
      render(show([counted('egg', 'Egg', 1 / 3)], onChange));
      await userEvent.click(screen.getByRole('button', { name: '1' }));
      await userEvent.click(screen.getByRole('button', { name: '2' }));
      expect(onChange.mock.calls.map((call) => (call[0] as MealItem[])[0].quantity)).toEqual([1, 2]);
    });

    it('should count strawberries, and save 2 on 2', async () => {
      const onChange = vi.fn();
      render(show([counted('strawberry', 'Strawberry', 1)], onChange));
      const line = screen.getByRole('group', { name: 'Strawberry' });
      expect(labels(line)).toEqual(['½', '1', '2', '3', '4', '5']);
      expect(pressed(line)).toEqual(['1']);
      await userEvent.click(within(line).getByRole('button', { name: '2' }));
      expect(onChange.mock.calls[0][0][0]).toMatchObject({ quantity: 2, unit: 'piece', acceptance: 'all', scale: { one: 1, estimated: false } });
    });

    it('should refuse it at its amount, its amount still pressed', async () => {
      const onChange = vi.fn();
      const { rerender } = render(show([counted('egg', 'Egg', 1 / 3)], onChange));
      await userEvent.click(screen.getByRole('button', { name: 'Refused' }));
      const refused: MealItem[] = onChange.mock.calls[0][0];
      expect(refused[0]).toMatchObject({ quantity: 1 / 3, acceptance: 'refused' });
      rerender(show(refused, onChange));
      expect(pressed(screen.getByRole('group', { name: 'Egg' }))).toEqual(['⅓']);
      expect(ate('Egg')).toEqual(['Refused']);
    });

    // Only a lone counted food: a pack's rows, a bag and a portion in grams keep their own chips.
    it('should keep the chips of a grams line, a pack line and a bag', () => {
      render(<PhotoLines items={[...pouch(), kabocha, senbei()]} onChange={vi.fn()} gramsPerPieceOf={() => 59.3} />);
      expect(labels(screen.getByRole('group', { name: `${POUCH} · 70 g` }))).toEqual(['¼', '½', '1']);
      expect(labels(screen.getByRole('group', { name: 'Kabocha' }))).toEqual(['¼', '½', '¾', '1', '×2']);
      expect(labels(screen.getByRole('group', { name: 'Rice cracker' }))).toEqual(['1', '2', '3', '4']);
    });
  });
});
