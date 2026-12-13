import { useState } from 'react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VoiceQuestionList } from './VoiceQuestionList';
import { webkitTap } from '../../tests/webkit-tap';
import type { FoodChoice, VoiceQuestion } from '../types/voice-meal';
import type { Nutrients, ProductLabel } from '../types/food';

const yolk: FoodChoice = { foodId: 'egg-yolk', name: 'Egg yolk (boiled)', label: 'Egg yolk', seed: true };
const whole: FoodChoice = { foodId: 'egg-whole-boiled', name: 'Whole egg (boiled)', label: 'Whole egg', seed: true };
const white: FoodChoice = { foodId: 'egg-white', name: 'Egg white (boiled)', label: 'Egg white' };
const kabocha: FoodChoice = { foodId: 'kabocha', name: 'Kabocha', label: 'Kabocha' };
const newKabocha: FoodChoice = { foodId: 'kabocha-maison', name: 'Kabocha maison', label: 'Add “Kabocha maison”', isNew: true };
const carrot: FoodChoice = { foodId: 'carrot', name: 'Carrot', label: 'Carrot', seed: true };

const egg: VoiceQuestion = {
  id: 'q-egg', heard: "de l'œuf", amountOpen: true,
  pick: { kind: 'variant', choices: [yolk, whole, white] },
};
const homemade: VoiceQuestion = {
  id: 'q-kabocha', heard: 'kabocha maison', amountOpen: false, quantity: 2, unit: 'tsp',
  pick: { kind: 'unknown', choices: [kabocha, newKabocha] },
};
const someCarrot: VoiceQuestion = { id: 'q-carrot', heard: 'un peu de carotte', food: carrot, amountOpen: true };

const EGG_LINE = "« de l'œuf » — which one?";
const KABOCHA_LINE = '« kabocha maison » — not in your list';
const CARROT_LINE = 'Carrot · how much? heard « un peu de carotte »';

describe('VoiceQuestionList', () => {
  it('should render each question with its options and nothing pressed', () => {
    render(<VoiceQuestionList questions={[egg, homemade, someCarrot]} onAnswer={vi.fn()} />);

    const expected: [string, string[]][] = [
      [EGG_LINE, ['Egg yolk', 'Whole egg', 'Egg white', 'Remove']],
      [KABOCHA_LINE, ['Kabocha', 'Add “Kabocha maison”', 'Remove']],
      [CARROT_LINE, ['½', '1', '2', '3', '4', '5', 'Not sure', 'Refused', 'Remove']],
    ];
    for (const [line, options] of expected) {
      const group = screen.getByRole('group', { name: line });
      const buttons = within(group).getAllByRole('button');
      expect(buttons.map((b) => b.textContent)).toEqual(options);
      for (const button of buttons) {
        expect(button).not.toHaveAttribute('aria-pressed', 'true');
        expect(button).toBeEnabled();
      }
    }
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('should call onAnswer with the choice, the amount, Refused or remove', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<VoiceQuestionList questions={[egg, homemade, someCarrot]} onAnswer={onAnswer} />);

    await user.click(within(screen.getByRole('group', { name: EGG_LINE })).getByRole('button', { name: 'Whole egg' }));
    expect(onAnswer).toHaveBeenLastCalledWith('q-egg', { type: 'food', choice: whole });

    await user.click(within(screen.getByRole('group', { name: KABOCHA_LINE })).getByRole('button', { name: 'Add “Kabocha maison”' }));
    expect(onAnswer).toHaveBeenLastCalledWith('q-kabocha', { type: 'food', choice: newKabocha });

    const carrotGroup = within(screen.getByRole('group', { name: CARROT_LINE }));
    for (const [label, quantity] of [['½', 0.5], ['1', 1], ['2', 2], ['3', 3]] as const) {
      await user.click(carrotGroup.getByRole('button', { name: label }));
      expect(onAnswer).toHaveBeenLastCalledWith('q-carrot', { type: 'amount', quantity, unit: 'tsp' });
    }
    await user.click(carrotGroup.getByRole('button', { name: 'Not sure' }));
    expect(onAnswer).toHaveBeenLastCalledWith('q-carrot', { type: 'unknown' });
    await user.click(carrotGroup.getByRole('button', { name: 'Refused' }));
    expect(onAnswer).toHaveBeenLastCalledWith('q-carrot', { type: 'refused' });

    await user.click(within(screen.getByRole('group', { name: KABOCHA_LINE })).getByRole('button', { name: 'Remove' }));
    expect(onAnswer).toHaveBeenLastCalledWith('q-kabocha', { type: 'remove' });
    expect(onAnswer).toHaveBeenCalledTimes(9);
  });

  it('should show the amount options after the food is answered', () => {
    const { rerender } = render(<VoiceQuestionList questions={[egg]} onAnswer={vi.fn()} />);
    const answered: VoiceQuestion = { id: 'q-egg', heard: "de l'œuf", food: yolk, amountOpen: true };
    rerender(<VoiceQuestionList questions={[answered]} onAnswer={vi.fn()} />);

    // The settled food is named, so a mis-tapped variant shows before the amount is chosen.
    const group = screen.getByRole('group', { name: "Egg yolk · how much? heard « de l'œuf »" });
    expect(within(group).getAllByRole('button').map((b) => b.textContent))
      .toEqual(['½', '1', '2', '3', '4', '5', 'Not sure', 'Refused', 'Remove']);
    expect(screen.queryByRole('button', { name: 'Whole egg' })).not.toBeInTheDocument();
  });

  it.each([
    ['ml', ['50', '100', '150', '200'], '100', 100],
    ['piece', ['½', '1', '2', '3', '4', '5'], '2', 2],
  ] as const)('should offer amounts in %s when the question asks in it', async (unit, labels, tapped, quantity) => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<VoiceQuestionList questions={[{ ...someCarrot, unit }]} onAnswer={onAnswer} />);

    const group = screen.getByRole('group', { name: CARROT_LINE });
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual([...labels, 'Not sure', 'Refused', 'Remove']);
    await user.click(within(group).getByRole('button', { name: tapped }));
    expect(onAnswer).toHaveBeenCalledWith('q-carrot', { type: 'amount', quantity, unit });
  });

  it('should ask an egg in egg fractions', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const eggFood: FoodChoice = { ...whole, unit: 'piece', gramsPerPiece: 59.3, seed: true, pieceName: { one: 'egg', other: 'eggs' } };
    render(<VoiceQuestionList questions={[{ id: 'q-whole', heard: 'un œuf', food: eggFood, amountOpen: true, unit: 'piece' }]} onAnswer={onAnswer} />);
    const group = screen.getByRole('group', { name: 'Whole egg · how much? heard « un œuf »' });
    expect(within(group).getByText('eggs')).toBeInTheDocument();
    await user.click(within(group).getByRole('button', { name: '⅓' }));
    expect(onAnswer).toHaveBeenCalledWith('q-whole', { type: 'amount', quantity: 1 / 3, unit: 'piece' });
  });

  it('should offer pieces for the oat biscuits', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const biscuits: FoodChoice = { foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Oat biscuits' };
    render(<VoiceQuestionList questions={[{ id: 'q-bis', heard: 'des biscuits', food: biscuits, amountOpen: true }]} onAnswer={onAnswer} />);
    const group = screen.getByRole('group', { name: 'Oat biscuits · how much? heard « des biscuits »' });
    await user.click(within(group).getByRole('button', { name: 'Pieces' }));
    expect(onAnswer).not.toHaveBeenCalled();
    await user.click(within(group).getByRole('button', { name: '2' }));
    expect(onAnswer).toHaveBeenCalledWith('q-bis', { type: 'amount', quantity: 2, unit: 'piece' });
  });

  describe('a typed amount', () => {
    const formula: FoodChoice = { foodId: 'formula', name: 'Formula', label: 'Formula', unit: 'ml', seed: true };
    const milk: VoiceQuestion = { id: 'q-milk', heard: 'du lait', food: formula, amountOpen: true, unit: 'ml' };
    const MILK_LINE = 'Formula · how much? heard « du lait »';

    /** A real parent: an answered question leaves the list, as in EventModal. */
    function KeptQuestions({ onAnswer }: { onAnswer: (id: string, answer: unknown) => void }) {
      const [questions, setQuestions] = useState([milk]);
      return (
        <VoiceQuestionList questions={questions} onAnswer={(id, answer) => {
          onAnswer(id, answer);
          setQuestions((qs) => qs.filter((q) => q.id !== id));
        }} />
      );
    }

    it.each([
      ['Enter', async (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Enter}')],
      ['leaving the field', async (user: ReturnType<typeof userEvent.setup>) => user.click(document.body)],
    ])('should answer 120 ml on %s, and nothing while typing', async (_how, finish) => {
      const user = userEvent.setup();
      const onAnswer = vi.fn();
      render(<KeptQuestions onAnswer={onAnswer} />);
      const field = within(screen.getByRole('group', { name: MILK_LINE })).getByRole('textbox', { name: 'Amount' });
      await user.type(field, '120');
      expect(onAnswer).not.toHaveBeenCalled();
      expect(field).toHaveFocus();
      expect(field).toHaveValue('120');

      await finish(user);
      expect(onAnswer).toHaveBeenCalledTimes(1);
      expect(onAnswer).toHaveBeenCalledWith('q-milk', { type: 'amount', quantity: 120, unit: 'ml' });
      expect(screen.queryByRole('group', { name: MILK_LINE })).not.toBeInTheDocument();
    });

    it.each([
      ['100', { type: 'amount', quantity: 100, unit: 'ml' }],
      ['Not sure', { type: 'unknown' }],
      ['Refused', { type: 'refused' }],
      ['Remove', { type: 'remove' }],
    ] as const)('should let %s tapped after typing decide alone on an iPhone', async (button, answer) => {
      const user = userEvent.setup();
      const onAnswer = vi.fn();
      render(<KeptQuestions onAnswer={onAnswer} />);
      const group = within(screen.getByRole('group', { name: MILK_LINE }));
      await user.type(group.getByRole('textbox', { name: 'Amount' }), '120');
      webkitTap(group.getByRole('button', { name: button }));

      expect(onAnswer).toHaveBeenCalledTimes(1);
      expect(onAnswer).toHaveBeenCalledWith('q-milk', answer);
    });

    it.each([
      ['Refused', { type: 'refused' }],
      ['Remove', { type: 'remove' }],
    ] as const)('should let %s tapped after typing decide alone, never recording the typed amount', async (button, answer) => {
      const user = userEvent.setup();
      const onAnswer = vi.fn();
      render(<KeptQuestions onAnswer={onAnswer} />);
      const group = within(screen.getByRole('group', { name: MILK_LINE }));
      await user.type(group.getByRole('textbox', { name: 'Amount' }), '120');
      await user.click(group.getByRole('button', { name: button }));

      expect(onAnswer).toHaveBeenCalledTimes(1);
      expect(onAnswer).toHaveBeenCalledWith('q-milk', answer);
    });
  });

  // « des galettes de riz », spooned by the model: the parent corrects it on the question itself.
  describe('a unit the model judged', () => {
    const cakes: FoodChoice = { foodId: 'rice-cakes', name: 'Rice cakes', label: 'Add “Rice cakes”', isNew: true, unit: 'tsp', unitFromModel: true };
    const riceCakes: VoiceQuestion = { id: 'q-cakes', heard: 'des galettes de riz', food: cakes, amountOpen: true, unit: 'tsp' };
    const CAKES_LINE = 'Rice cakes · how much? heard « des galettes de riz »';
    const cakesGroup = () => within(screen.getByRole('group', { name: CAKES_LINE }));

    it('should offer every unit that fits, the model one chosen', () => {
      render(<VoiceQuestionList questions={[riceCakes]} onAnswer={vi.fn()} />);
      const units = within(cakesGroup().getByRole('group', { name: 'Unit' }));
      expect(units.getAllByRole('button').map((b) => b.textContent)).toEqual(['tsp', 'g', 'ml', 'pieces']);
      expect(units.getByRole('button', { name: 'tsp' })).toHaveAttribute('aria-pressed', 'true');
      expect(cakesGroup().queryByRole('combobox')).not.toBeInTheDocument();
    });

    // A rice cake the model counts is never poured: millilitres of it is no correction anyone makes.
    it('should never offer millilitres of a food the model counts, nor pieces of one it pours', () => {
      const { unmount } = render(<VoiceQuestionList questions={[{ ...riceCakes, food: { ...cakes, unit: 'piece' }, unit: 'piece' }]} onAnswer={vi.fn()} />);
      expect(within(cakesGroup().getByRole('group', { name: 'Unit' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['tsp', 'g', 'pieces']);
      unmount();
      render(<VoiceQuestionList questions={[{ ...riceCakes, food: { ...cakes, unit: 'ml' }, unit: 'ml' }]} onAnswer={vi.fn()} />);
      expect(within(cakesGroup().getByRole('group', { name: 'Unit' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['tsp', 'g', 'ml']);
    });

    it('should answer in the unit the parent picks over it', async () => {
      const user = userEvent.setup();
      const onAnswer = vi.fn();
      render(<VoiceQuestionList questions={[riceCakes]} onAnswer={onAnswer} />);
      await user.click(within(cakesGroup().getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'pieces' }));
      expect(cakesGroup().getAllByRole('button').map((b) => b.textContent)).toEqual(['tsp', 'g', 'ml', 'pieces', '½', '1', '2', '3', '4', '5', 'Not sure', 'Refused', 'Remove']);
      await user.click(cakesGroup().getByRole('button', { name: '2' }));
      expect(onAnswer).toHaveBeenCalledWith('q-cakes', { type: 'amount', quantity: 2, unit: 'piece' });
    });

    it.each([
      ['Not sure', 'unknown'],
      ['Refused', 'refused'],
    ] as const)('should say the unit picked with %s', async (button, type) => {
      const user = userEvent.setup();
      const onAnswer = vi.fn();
      render(<VoiceQuestionList questions={[riceCakes]} onAnswer={onAnswer} />);
      await user.click(within(cakesGroup().getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'pieces' }));
      await user.click(cakesGroup().getByRole('button', { name: button }));
      expect(onAnswer).toHaveBeenCalledWith('q-cakes', { type, unit: 'piece' });
    });

    // The seed's unit, a label's and one the family already gave are the food's own: shown alone, as before.
    it.each([
      ['a seed food', { ...whole, unit: 'piece', gramsPerPiece: 59.3, pieceName: { one: 'egg', other: 'eggs' } }],
      ['a label product', { ...cakes, unit: 'piece', gramsPerPiece: 1.7, fromLabel: true, unitFromModel: undefined }],
      ['a family food with its unit', { foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Oat biscuits', unit: 'piece' }],
    ] as const)('should offer no unit menu for %s', (_name, food: FoodChoice) => {
      render(<VoiceQuestionList questions={[{ ...riceCakes, food, unit: 'piece' }]} onAnswer={vi.fn()} />);
      const group = screen.getByRole('group', { name: / · how much\? heard « / });
      expect(within(group).queryByRole('group', { name: 'Unit' })).not.toBeInTheDocument();
    });

    // The question is a grid: placed by nothing, the picker fell into the narrow Remove column,
    // under Refused, and its field shrank to a sliver. One answer block spans the question instead.
    it('should keep the amount and Refused in one answer block, spanning the question', () => {
      render(<VoiceQuestionList questions={[riceCakes]} onAnswer={vi.fn()} />);
      const question = screen.getByRole('group', { name: CAKES_LINE });
      const answer = within(question).getByRole('group', { name: 'Rice cakes amount' }).parentElement!;
      expect(answer.parentElement).toBe(question);
      expect(answer).toContainElement(within(question).getByRole('button', { name: 'Refused' }));
      expect(answer.className).toMatch(/answer/);
    });
  });

  it('should not carry a chosen unit over to another question', async () => {
    const user = userEvent.setup();
    const biscuits: FoodChoice = { foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Oat biscuits' };
    const first: VoiceQuestion = { id: 'q-a', heard: 'des biscuits', food: biscuits, amountOpen: true };
    const second: VoiceQuestion = { id: 'q-b', heard: 'du pain', food: { ...biscuits, name: 'Bread', label: 'Bread' }, amountOpen: true };
    render(<VoiceQuestionList questions={[first, second]} onAnswer={vi.fn()} />);
    await user.click(within(screen.getByRole('group', { name: 'Oat biscuits · how much? heard « des biscuits »' })).getByRole('button', { name: 'Pieces' }));
    expect(within(screen.getByRole('group', { name: 'Bread · how much? heard « du pain »' })).getByRole('button', { name: 'Pieces' })).toBeInTheDocument();
  });

  it('should name the food of an amount question by its full name when it has no short label', () => {
    render(<VoiceQuestionList questions={[{ ...someCarrot, food: { ...carrot, label: '' } }]} onAnswer={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Carrot · how much? heard « un peu de carotte »' })).toBeInTheDocument();
  });

  it('should name a food added as new by its name, not by the button label', () => {
    const added: VoiceQuestion = { id: 'q-kabocha', heard: 'kabocha maison', food: newKabocha, amountOpen: true };
    render(<VoiceQuestionList questions={[added]} onAnswer={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Kabocha maison · how much? heard « kabocha maison »' })).toBeInTheDocument();
  });

  // As a meal row reads « Carrot · how much? »: a wrong food is the first thing seen, the parent's words under it.
  it('should name the food first, then the words it was heard as', () => {
    render(<VoiceQuestionList questions={[someCarrot]} onAnswer={vi.fn()} />);
    const food = screen.getByText('Carrot');
    expect(food.compareDocumentPosition(screen.getByText('heard « un peu de carotte »'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  // An answer that is not an amount, beside Not sure in the picker: it keeps the typed number out too.
  it('should answer Refused from the amount picker', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<VoiceQuestionList questions={[someCarrot]} onAnswer={onAnswer} />);
    await user.click(within(screen.getByRole('group', { name: 'Carrot amount' })).getByRole('button', { name: 'Refused' }));
    expect(onAnswer).toHaveBeenCalledWith('q-carrot', { type: 'refused' });
  });

  it('should label each group by its line instead of repeating it', () => {
    render(<VoiceQuestionList questions={[egg, someCarrot]} onAnswer={vi.fn()} />);
    for (const line of [EGG_LINE, CARROT_LINE]) {
      const group = screen.getByRole('group', { name: line });
      expect(group).not.toHaveAttribute('aria-label');
      const labelId = group.getAttribute('aria-labelledby');
      expect(labelId).toBeTruthy();
      expect(document.getElementById(labelId!)).toHaveTextContent(line);
      expect(group).toContainElement(document.getElementById(labelId!));
    }
  });

  describe('a new product read from its pack', () => {
    const IRON: Nutrients = {
      energyKcal: 382.35, proteinG: 3.8, fatG: 0.9, carbsG: 89, fiberG: 0.5, sugarsG: 0, ironMg: 20, calciumMg: 588,
      zincMg: 0, sodiumMg: 170, potassiumMg: 0, vitaminAUgRae: 0, vitaminCMg: 0, vitaminDUg: 0, vitaminB12Ug: 0, folateUg: 0,
    };
    const PER_BAG = { basis: '1袋(3.4g・2枚)あたり', energyKcal: 13, ironMg: 0.68, calciumMg: 20, vitaminDUg: 0 };
    const product = (over: Partial<ProductLabel> = {}): ProductLabel => ({
      group: 'grain', allergens: ['apple', 'wheat'], nutrients: IRON, unit: 'piece', gramsPerPiece: 1.7, printed: PER_BAG, ...over,
    });
    const ADD = 'Add “Rice cracker, apple”';
    const senbei: FoodChoice = { foodId: 'senbei', name: 'Baby senbei', label: 'Baby senbei' };
    const asked = (p: ProductLabel, others: FoodChoice[] = []): VoiceQuestion => ({
      id: 'q-senbei', heard: 'りんごハイハイン', amountOpen: true,
      pick: { kind: 'unknown', choices: [...others, {
        foodId: 'rice-cracker-apple', name: 'Rice cracker, apple', label: ADD, isNew: true, product: p,
      }] },
    });
    const add = () => screen.getByRole('button', { name: ADD });
    const show = (p: ProductLabel, others: FoodChoice[] = []) =>
      render(<VoiceQuestionList questions={[asked(p, others)]} onAnswer={vi.fn()} />);

    // The parent checks it against the pack before it exists: the values as the pack prints them.
    it('should describe its Add with the pack values as printed, how it is counted and its allergens', () => {
      show(product());
      expect(add()).toHaveAccessibleDescription(
        'Pack, 1袋(3.4g・2枚)あたり: 13 kcal, iron 0.68 mg, calcium 20 mg. Counted as 1.7 g a piece. Label allergens: apple, wheat.',
      );
    });

    it('should show the card under the Add it describes, in view', () => {
      show(product());
      const card = screen.getByText(/^Pack, 1袋/).parentElement!;
      expect(add().compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(card).toBeVisible();
    });

    it('should leave out a value the pack does not print, and show vitamin D when it does', () => {
      show(product({ printed: { basis: '100gあたり', energyKcal: 382, ironMg: 0, calciumMg: 0, vitaminDUg: 1.2 } }));
      expect(add()).toHaveAccessibleDescription(expect.stringMatching(/^Pack, 100gあたり: 382 kcal, vitamin D 1\.2 µg\. /));
    });

    it.each([
      ['a drink', { unit: 'ml', gramsPerPiece: null }, 'Counted in ml.'],
      ['no piece weight', { unit: undefined, gramsPerPiece: null }, 'No piece weight on the pack.'],
      ['a tiny piece', { unit: 'piece', gramsPerPiece: 0.088 }, 'Counted as 0.088 g a piece.'],
    ] as const)('should say how %s is counted', (_name, over, line) => {
      show(product(over));
      expect(add()).toHaveAccessibleDescription(expect.stringContaining(line));
    });

    // Unknown is said, never shown as « none ».
    it.each([
      [[], 'Label allergens: none.'],
      [null, 'Allergen list not on the photos: check the pack before adding.'],
    ] as const)('should say its allergens when the list is %j', (allergens, line) => {
      show(product({ allergens: allergens === null ? null : [...allergens] }));
      expect(add()).toHaveAccessibleDescription(expect.stringMatching(new RegExp(`${line.replace(/[.]/g, '\\.')}$`)));
    });

    it.each([
      // Once added, a product is not completed by a later photo: the way to count it is before adding it.
      ['no-table', "No nutrition table on the photos: it won't count in the nutrient charts. To count it, remove this and add photos of the front and back together."],
      ['no-weight', "The table gives no serving weight: it won't count in the nutrient charts."],
      ['powder', "The table is for the powder, not the prepared food: it won't count in the nutrient charts."],
      ['unreadable', "The table didn't read cleanly: it won't count in the nutrient charts. To count it, remove this and retake the back, flat and sharp, with the front."],
    ] as const)('should say why it will not count, and what to do, when the label is %s', (issue, line) => {
      show(product({ nutrients: null, unit: undefined, gramsPerPiece: null, printed: undefined, issue, allergens: [] }));
      expect(add()).toHaveAccessibleDescription(`${line} Label allergens: none.`);
    });

    it('should describe only its Add, not another food offered beside it', () => {
      show(product(), [senbei]);
      expect(screen.getByRole('button', { name: 'Baby senbei' })).not.toHaveAttribute('aria-describedby');
      expect(add()).toHaveAccessibleDescription(expect.stringContaining('Counted as 1.7 g a piece.'));
      expect(screen.getByRole('group', { name: '« りんごハイハイン » — not in your list' })).not.toHaveAttribute('aria-describedby');
    });

    it('should describe nothing for a question without a product', () => {
      render(<VoiceQuestionList questions={[homemade]} onAnswer={vi.fn()} />);
      expect(screen.getByRole('group', { name: KABOCHA_LINE })).not.toHaveAttribute('aria-describedby');
      for (const button of screen.getAllByRole('button')) expect(button).not.toHaveAttribute('aria-describedby');
    });
  });

  // A question that only says « which one? » reads as the app failing: it says why it asks.
  describe('why it asks', () => {
    const JAR = '鶏肉と野菜のおかゆ';
    const mince: FoodChoice = { foodId: 'chicken-mince-cooked', name: 'Chicken mince, cooked', label: 'Chicken mince', seed: true };
    const breast: FoodChoice = { foodId: 'chicken-breast-boiled', name: 'Chicken breast, boiled', label: 'Chicken breast', seed: true };
    const chicken: VoiceQuestion = {
      id: 'q-chicken', heard: '鶏肉', amountOpen: true, firstAllergens: ['chicken'],
      pick: { kind: 'variant', choices: [mince, breast] },
    };

    it('should say a first allergen is why a variant is asked, with the words heard', () => {
      render(<VoiceQuestionList questions={[{ ...egg, firstAllergens: ['egg'] }]} onAnswer={vi.fn()} />);
      expect(screen.getByRole('group', { name: "First time with egg: which one? heard « de l'œuf »" })).toBeInTheDocument();
    });

    it('should name every allergen it would be a first of', () => {
      render(<VoiceQuestionList questions={[{ ...egg, firstAllergens: ['wheat', 'milk', 'egg'] }]} onAnswer={vi.fn()} />);
      expect(screen.getByRole('group', { name: /^First time with wheat, milk and egg: which one\?/ })).toBeInTheDocument();
    });

    it('should name the pack a pack\'s food was read from, and why it asks', () => {
      render(<VoiceQuestionList questions={[{ ...chicken, pack: { key: 'jar', name: JAR } }]} onAnswer={vi.fn()} />);
      expect(screen.getByRole('group', { name: `Chicken in ${JAR} · first time with chicken: which one? heard « 鶏肉 »` })).toBeInTheDocument();
    });

    it('should name a pack\'s food by the words read when no allergen is why', () => {
      const rice: VoiceQuestion = { id: 'q-rice', heard: '米', amountOpen: true, pack: { key: 'jar', name: JAR }, pick: { kind: 'variant', choices: [mince, breast] } };
      render(<VoiceQuestionList questions={[rice]} onAnswer={vi.fn()} />);
      expect(screen.getByRole('group', { name: `« 米 » in ${JAR} · which one?` })).toBeInTheDocument();
    });
  });

  it('should render nothing without questions', () => {
    const { container } = render(<VoiceQuestionList questions={[]} onAnswer={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('should keep each question bound to its id when one above is removed', () => {
    const { rerender } = render(<VoiceQuestionList questions={[egg, someCarrot]} onAnswer={vi.fn()} />);
    const carrotGroup = screen.getByRole('group', { name: CARROT_LINE });
    rerender(<VoiceQuestionList questions={[someCarrot]} onAnswer={vi.fn()} />);
    expect(screen.getByRole('group', { name: CARROT_LINE })).toBe(carrotGroup);
  });

  it('should move focus to the next question once one is answered', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const { rerender } = render(<VoiceQuestionList questions={[egg, someCarrot]} onAnswer={onAnswer} />);
    await user.click(screen.getByRole('button', { name: 'Whole egg' }));
    rerender(<VoiceQuestionList questions={[{ ...egg, pick: undefined, food: whole }, someCarrot]} onAnswer={onAnswer} />);
    // Same question, now asking the amount: focus stays on it.
    expect(screen.getByRole('group', { name: "Whole egg · how much? heard « de l'œuf »" })).toHaveFocus();

    await user.click(within(screen.getByRole('group', { name: "Whole egg · how much? heard « de l'œuf »" })).getByRole('button', { name: '1' }));
    rerender(<VoiceQuestionList questions={[someCarrot]} onAnswer={onAnswer} />);
    expect(screen.getByRole('group', { name: CARROT_LINE })).toHaveFocus();
  });

  describe('when a draft adds questions', () => {
    const scrolled = vi.fn();
    let reducedMotion = false;

    beforeEach(() => {
      scrolled.mockReset();
      reducedMotion = false;
      // jsdom has neither: the card scrolled is the element scrollIntoView is called on.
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

    it('should scroll the first new question into view, smoothly', () => {
      const { rerender } = render(<VoiceQuestionList questions={[]} onAnswer={vi.fn()} />);
      expect(scrolled).not.toHaveBeenCalled();

      rerender(<VoiceQuestionList questions={[egg, someCarrot]} onAnswer={vi.fn()} />);
      expect(scrolled).toHaveBeenCalledTimes(1);
      expect(scrolled).toHaveBeenCalledWith(screen.getByRole('group', { name: EGG_LINE }), { block: 'nearest', behavior: 'smooth' });

      // A second dictation: its first question, not the open one above.
      rerender(<VoiceQuestionList questions={[egg, someCarrot, homemade]} onAnswer={vi.fn()} />);
      expect(scrolled).toHaveBeenCalledTimes(2);
      expect(scrolled).toHaveBeenLastCalledWith(screen.getByRole('group', { name: KABOCHA_LINE }), expect.anything());
    });

    it('should not scroll when a question is answered or removed', () => {
      const { rerender } = render(<VoiceQuestionList questions={[]} onAnswer={vi.fn()} />);
      rerender(<VoiceQuestionList questions={[egg, someCarrot]} onAnswer={vi.fn()} />);
      scrolled.mockReset();

      rerender(<VoiceQuestionList questions={[{ ...egg, pick: undefined, food: whole }, someCarrot]} onAnswer={vi.fn()} />);
      rerender(<VoiceQuestionList questions={[someCarrot]} onAnswer={vi.fn()} />);
      expect(scrolled).not.toHaveBeenCalled();
    });

    it('should not scroll for questions already open when the list mounts', () => {
      render(<VoiceQuestionList questions={[egg]} onAnswer={vi.fn()} />);
      expect(scrolled).not.toHaveBeenCalled();
    });

    it('should jump without animation when the parent asks for reduced motion', () => {
      reducedMotion = true;
      const { rerender } = render(<VoiceQuestionList questions={[]} onAnswer={vi.fn()} />);
      rerender(<VoiceQuestionList questions={[someCarrot]} onAnswer={vi.fn()} />);
      expect(scrolled).toHaveBeenCalledWith(screen.getByRole('group', { name: CARROT_LINE }), { block: 'nearest', behavior: 'auto' });
    });
  });
});
