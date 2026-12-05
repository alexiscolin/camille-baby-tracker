import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VoiceQuestionList } from './VoiceQuestionList';
import type { FoodChoice, VoiceQuestion } from '../types/voice-meal';
import type { Nutrients, ProductLabel } from '../types/food';

const yolk: FoodChoice = { foodId: 'egg-yolk', name: 'Egg yolk (boiled)', label: 'Egg yolk' };
const whole: FoodChoice = { foodId: 'egg-whole-boiled', name: 'Whole egg (boiled)', label: 'Whole egg' };
const white: FoodChoice = { foodId: 'egg-white', name: 'Egg white (boiled)', label: 'Egg white' };
const kabocha: FoodChoice = { foodId: 'kabocha', name: 'Kabocha', label: 'Kabocha' };
const newKabocha: FoodChoice = { foodId: 'kabocha-maison', name: 'Kabocha maison', label: 'Add “Kabocha maison”', isNew: true };
const carrot: FoodChoice = { foodId: 'carrot', name: 'Carrot', label: 'Carrot' };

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
const CARROT_LINE = '« un peu de carotte » · Carrot — how much?';

describe('VoiceQuestionList', () => {
  it('should render each question with its options and nothing pressed', () => {
    render(<VoiceQuestionList questions={[egg, homemade, someCarrot]} onAnswer={vi.fn()} />);

    const expected: [string, string[]][] = [
      [EGG_LINE, ['Egg yolk', 'Whole egg', 'Egg white', 'Remove']],
      [KABOCHA_LINE, ['Kabocha', 'Add “Kabocha maison”', 'Remove']],
      [CARROT_LINE, ['½ tsp', '1 tsp', '2 tsp', '3 tsp', 'Remove']],
    ];
    for (const [line, options] of expected) {
      expect(screen.getByText(line)).toBeInTheDocument();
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

  it('should call onAnswer with the choice, the amount, or remove', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<VoiceQuestionList questions={[egg, homemade, someCarrot]} onAnswer={onAnswer} />);

    await user.click(within(screen.getByRole('group', { name: EGG_LINE })).getByRole('button', { name: 'Whole egg' }));
    expect(onAnswer).toHaveBeenLastCalledWith('q-egg', { type: 'food', choice: whole });

    await user.click(within(screen.getByRole('group', { name: KABOCHA_LINE })).getByRole('button', { name: 'Add “Kabocha maison”' }));
    expect(onAnswer).toHaveBeenLastCalledWith('q-kabocha', { type: 'food', choice: newKabocha });

    const carrotGroup = within(screen.getByRole('group', { name: CARROT_LINE }));
    for (const [label, quantity] of [['½ tsp', 0.5], ['1 tsp', 1], ['2 tsp', 2], ['3 tsp', 3]] as const) {
      await user.click(carrotGroup.getByRole('button', { name: label }));
      expect(onAnswer).toHaveBeenLastCalledWith('q-carrot', { type: 'amount', quantity });
    }

    await user.click(within(screen.getByRole('group', { name: KABOCHA_LINE })).getByRole('button', { name: 'Remove' }));
    expect(onAnswer).toHaveBeenLastCalledWith('q-kabocha', { type: 'remove' });
    expect(onAnswer).toHaveBeenCalledTimes(7);
  });

  it('should show the amount options after the food is answered', () => {
    const { rerender } = render(<VoiceQuestionList questions={[egg]} onAnswer={vi.fn()} />);
    const answered: VoiceQuestion = { id: 'q-egg', heard: "de l'œuf", food: yolk, amountOpen: true };
    rerender(<VoiceQuestionList questions={[answered]} onAnswer={vi.fn()} />);

    // The settled food is named, so a mis-tapped variant shows before the amount is chosen.
    const group = screen.getByRole('group', { name: "« de l'œuf » · Egg yolk — how much?" });
    expect(within(group).getAllByRole('button').map((b) => b.textContent))
      .toEqual(['½ tsp', '1 tsp', '2 tsp', '3 tsp', 'Remove']);
    expect(screen.queryByRole('button', { name: 'Whole egg' })).not.toBeInTheDocument();
  });

  it.each([
    ['ml', ['50 ml', '100 ml', '150 ml', '200 ml'], '100 ml', 100],
    ['piece', ['1 piece', '2 pieces', '3 pieces', '4 pieces'], '2 pieces', 2],
  ] as const)('should offer amounts in %s when the question asks in it', async (unit, labels, tapped, quantity) => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<VoiceQuestionList questions={[{ ...someCarrot, unit }]} onAnswer={onAnswer} />);

    const group = screen.getByRole('group', { name: CARROT_LINE });
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual([...labels, 'Remove']);
    await user.click(within(group).getByRole('button', { name: tapped }));
    expect(onAnswer).toHaveBeenCalledWith('q-carrot', { type: 'amount', quantity });
  });

  it('should name the food of an amount question by its full name when it has no short label', () => {
    render(<VoiceQuestionList questions={[{ ...someCarrot, food: { ...carrot, label: '' } }]} onAnswer={vi.fn()} />);
    expect(screen.getByRole('group', { name: '« un peu de carotte » · Carrot — how much?' })).toBeInTheDocument();
  });

  it('should name a food added as new by its name, not by the button label', () => {
    const added: VoiceQuestion = { id: 'q-kabocha', heard: 'kabocha maison', food: newKabocha, amountOpen: true };
    render(<VoiceQuestionList questions={[added]} onAnswer={vi.fn()} />);
    expect(screen.getByRole('group', { name: '« kabocha maison » · Kabocha maison — how much?' })).toBeInTheDocument();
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
      energyKcal: 382.35, proteinG: 3.8, fatG: 0.9, carbsG: 89, fiberG: 0.5, sugarsG: 0, ironMg: 20, calciumMg: 0,
      zincMg: 0, sodiumMg: 170, potassiumMg: 0, vitaminAUgRae: 0, vitaminCMg: 0, vitaminDUg: 0, vitaminB12Ug: 0, folateUg: 0,
    };
    const product = (over: Partial<ProductLabel> = {}): ProductLabel => ({
      group: 'grain', allergens: ['apple', 'wheat'], nutrients: IRON, gramsPerPiece: 1.7, ...over,
    });
    const asked = (p: ProductLabel): VoiceQuestion => ({
      id: 'q-senbei', heard: 'りんごハイハイン', amountOpen: false, defaultAmount: true,
      pick: { kind: 'unknown', choices: [{
        foodId: 'rice-cracker-apple', name: 'Rice cracker, apple', label: 'Add “Rice cracker, apple”', isNew: true, product: p,
      }] },
    });
    const group = () => screen.getByRole('group', { name: '« りんごハイハイン » — not in your list' });

    it('should show its label per piece and its allergens before it is added', () => {
      render(<VoiceQuestionList questions={[asked(product())]} onAnswer={vi.fn()} />);
      expect(group()).toHaveAccessibleDescription(
        'From the label, per piece (1.7 g): 6.5 kcal, iron 0.34 mg. Label allergens: apple, wheat.',
      );
    });

    it('should show it per 100 g without a piece weight, iron left out when the label gives none', () => {
      render(<VoiceQuestionList questions={[asked(product({
        gramsPerPiece: null, allergens: [], nutrients: { ...IRON, ironMg: 0 },
      }))]} onAnswer={vi.fn()} />);
      expect(group()).toHaveAccessibleDescription('From the label, per 100 g: 382 kcal.');
    });

    it('should say when it will not count in the charts', () => {
      render(<VoiceQuestionList questions={[asked(product({ nutrients: null, allergens: [] }))]} onAnswer={vi.fn()} />);
      expect(group()).toHaveAccessibleDescription("No nutrition table on the photos: it won't count in the charts.");
    });

    it('should describe nothing for a question without a product', () => {
      render(<VoiceQuestionList questions={[homemade]} onAnswer={vi.fn()} />);
      expect(screen.getByRole('group', { name: KABOCHA_LINE })).not.toHaveAttribute('aria-describedby');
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
    expect(screen.getByRole('group', { name: "« de l'œuf » · Whole egg — how much?" })).toHaveFocus();

    await user.click(within(screen.getByRole('group', { name: "« de l'œuf » · Whole egg — how much?" })).getByRole('button', { name: '1 tsp' }));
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
