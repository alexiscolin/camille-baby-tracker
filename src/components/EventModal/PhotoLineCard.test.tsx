import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MealItem, MealScale, PieceName, ProductLabel } from '../../types/food';
import type { VoiceQuestion } from '../../types/voice-meal';
import { photoLines } from '../../utils/photo-lines';
import { PhotoLineCard } from './PhotoLineCard';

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
const chips = (line: HTMLElement) => within(line).getAllByRole('button').filter((b) => b.textContent !== 'Remove');
const pressed = (line: HTMLElement) => chips(line).filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);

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
    expect(chips(line).map((b) => b.textContent)).toEqual(['¼', '½', '¾', '1', '×2', 'Refused']);
    expect(pressed(line)).toEqual(['1']);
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

  // Filled chips are amounts, an outlined pill is not, in every card: Refused is never one more
  // amount, nor wraps alone where a thumb lands after a quick chip tap.
  it('should set Refused apart from the amounts, outlined, on its own row under them', () => {
    render(<PhotoLines items={[kabocha]} onChange={vi.fn()} />);
    const line = screen.getByRole('group', { name: 'Kabocha' });
    const refused = within(line).getByRole('button', { name: 'Refused' });
    const half = within(line).getByRole('button', { name: '½' });
    expect(refused.parentElement).not.toBe(half.parentElement);
    expect(half.parentElement!.compareDocumentPosition(refused) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(refused.className).toBe('outcome');
    expect(refused.parentElement!.className).toBe('outcomes');
  });

  it('should halve every food of the pouch on ½', async () => {
    const onChange = vi.fn();
    render(<PhotoLines items={pouch()} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: '½' }));
    expect(onChange.mock.calls[0][0].map((i: MealItem) => [i.quantity, i.acceptance, i.scale?.estimated])).toEqual([
      [17.5, 'all', false], [11.5, 'all', false], [6, 'all', false],
    ]);
  });

  it('should refuse the whole pouch, and show it refused', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<PhotoLines items={pouch()} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Refused' }));
    const refused: MealItem[] = onChange.mock.calls[0][0];
    expect(refused.map((i) => [i.quantity, i.acceptance])).toEqual([[35, 'refused'], [23, 'refused'], [12, 'refused']]);
    rerender(<PhotoLines items={refused} onChange={onChange} />);
    expect(pressed(screen.getByRole('group'))).toEqual(['Refused']);
    expect(screen.getByRole('group')).toHaveTextContent('Apple 35 g · Banana 23 g · Carrot 12 g');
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
    expect(chips(line).map((b) => b.textContent)).toEqual(['1', '2', '3', '4', 'Refused']);
    expect(pressed(line)).toEqual(['2']);
  });

  it('should offer a bag of more pieces than the chips count', () => {
    render(<PhotoLines items={[senbei(6)]} onChange={vi.fn()} />);
    expect(chips(screen.getByRole('group')).map((b) => b.textContent)).toEqual(['1', '2', '3', '4', '6', 'Refused']);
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
    expect(screen.getByRole('group', { name: `${POUCH} · 70 g` }))
      .toHaveTextContent('Apple ≈35 g · Banana ≈23 g · Carrot ≈12 g · Chicken: first time, confirm below · « 米 »: confirm below');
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
    expect(line).toHaveTextContent('· Chicken: not asked');
    expect(line).not.toHaveTextContent('confirm');
  });

  it('should say what a note said she ate', () => {
    render(<PhotoLines items={[{ ...kabocha, acceptance: 'half' }]} onChange={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Kabocha' })).toHaveTextContent('≈30 g, a portion at her stage · About half');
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
      expect(labels(line())).toEqual(['¼', '⅓', '½', '¾', '1', '2', 'Refused']);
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
      expect(labels(line)).toEqual(['½', '1', '2', '3', '4', '5', 'Refused']);
      expect(pressed(line)).toEqual(['1']);
      await userEvent.click(within(line).getByRole('button', { name: '2' }));
      expect(onChange.mock.calls[0][0][0]).toMatchObject({ quantity: 2, unit: 'piece', acceptance: 'all', scale: { one: 1, estimated: false } });
    });

    it('should refuse it at its estimate, only Refused pressed', async () => {
      const onChange = vi.fn();
      const { rerender } = render(show([counted('egg', 'Egg', 1 / 3)], onChange));
      await userEvent.click(screen.getByRole('button', { name: 'Refused' }));
      const refused: MealItem[] = onChange.mock.calls[0][0];
      expect(refused[0]).toMatchObject({ quantity: 1 / 3, acceptance: 'refused' });
      rerender(show(refused, onChange));
      expect(pressed(screen.getByRole('group', { name: 'Egg' }))).toEqual(['Refused']);
    });

    // Only a lone counted food: a pack's rows, a bag and a portion in grams keep their own chips.
    it('should keep the chips of a grams line, a pack line and a bag', () => {
      render(<PhotoLines items={[...pouch(), kabocha, senbei()]} onChange={vi.fn()} gramsPerPieceOf={() => 59.3} />);
      expect(labels(screen.getByRole('group', { name: `${POUCH} · 70 g` }))).toEqual(['¼', '½', '¾', '1', '×2', 'Refused']);
      expect(labels(screen.getByRole('group', { name: 'Kabocha' }))).toEqual(['¼', '½', '¾', '1', '×2', 'Refused']);
      expect(labels(screen.getByRole('group', { name: 'Rice cracker' }))).toEqual(['1', '2', '3', '4', 'Refused']);
    });
  });
});
