import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MealItem, MealScale, ProductLabel } from '../../types/food';
import { PhotoLines } from './PhotoLines';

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

describe('PhotoLines', () => {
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

  it('should explain the ≈ only while something is estimated', () => {
    const { rerender } = render(<PhotoLines items={[kabocha]} onChange={vi.fn()} />);
    expect(screen.getByText('≈ estimated · tap to correct · Save confirms')).toBeInTheDocument();
    rerender(<PhotoLines items={[{ ...kabocha, quantity: 15, scale: { ...kabocha.scale!, estimated: false } }]} onChange={vi.fn()} />);
    expect(screen.queryByText('≈ estimated · tap to correct · Save confirms')).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Kabocha' })).toHaveTextContent('15 g');
  });

  it('should draw nothing for rows typed by hand', () => {
    const { container } = render(<PhotoLines items={[{ foodId: 'pea', name: 'Pea', quantity: 1, unit: 'tsp' }]} onChange={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('should show each food\'s advice on its line', () => {
    const hintOf = (item: MealItem) => (item.foodId === 'banana' ? 'Mash it well.' : null);
    render(<PhotoLines items={[...pouch(), kabocha]} onChange={vi.fn()} hintOf={hintOf} />);
    expect(screen.getByRole('group', { name: `${POUCH} · 70 g` })).toHaveTextContent('Banana: Mash it well.');
    expect(screen.getByRole('group', { name: 'Kabocha' })).not.toHaveTextContent('Mash');
  });

  it('should say what a note said she ate', () => {
    render(<PhotoLines items={[{ ...kabocha, acceptance: 'half' }]} onChange={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Kabocha' })).toHaveTextContent('≈30 g, a portion at her stage · About half');
  });
});
