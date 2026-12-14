import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VoiceQuestionCard } from './VoiceQuestionCard';
import type { FoodChoice, VoiceAnswer, VoiceQuestion } from '../types/voice-meal';
import type { Nutrients, ProductLabel } from '../types/food';

const yolk: FoodChoice = { foodId: 'egg-yolk', name: 'Egg yolk (boiled)', label: 'Egg yolk', seed: true };
const whole: FoodChoice = { foodId: 'egg-whole-boiled', name: 'Whole egg (boiled)', label: 'Whole egg', seed: true };
const white: FoodChoice = { foodId: 'egg-white', name: 'Egg white (boiled)', label: 'Egg white' };
const kabocha: FoodChoice = { foodId: 'kabocha', name: 'Kabocha', label: 'Kabocha' };
const newKabocha: FoodChoice = { foodId: 'kabocha-maison', name: 'Kabocha maison', label: 'Add “Kabocha maison”', isNew: true };

const egg: VoiceQuestion = {
  id: 'q-egg', heard: "de l'œuf", amountOpen: true,
  pick: { kind: 'variant', choices: [yolk, whole, white] },
};
const homemade: VoiceQuestion = {
  id: 'q-kabocha', heard: 'kabocha maison', amountOpen: false, quantity: 2, unit: 'tsp',
  pick: { kind: 'unknown', choices: [kabocha, newKabocha] },
};

const EGG_LINE = "« de l'œuf » — which one?";
const KABOCHA_LINE = '« kabocha maison » — not in your list';

/** Each question its own card, as the meal's list draws them (see MealFields). */
function VoiceQuestionList({ questions, onAnswer }: { questions: VoiceQuestion[]; onAnswer: (id: string, answer: VoiceAnswer) => void }) {
  return questions.map((q) => <VoiceQuestionCard key={q.id} question={q} onAnswer={(answer) => onAnswer(q.id, answer)} />);
}

describe('VoiceQuestionCard', () => {
  it('should render each question with its options and nothing pressed', () => {
    render(<VoiceQuestionList questions={[egg, homemade]} onAnswer={vi.fn()} />);

    const expected: [string, string[]][] = [
      [EGG_LINE, ['Egg yolk', 'Whole egg', 'Egg white', 'Remove']],
      [KABOCHA_LINE, ['Kabocha', 'Add “Kabocha maison”', 'Remove']],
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

  // The amount is said on the row the food becomes (see MealFields): a question only asks which food.
  it('should call onAnswer with the choice or remove', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<VoiceQuestionList questions={[egg, homemade]} onAnswer={onAnswer} />);

    await user.click(within(screen.getByRole('group', { name: EGG_LINE })).getByRole('button', { name: 'Whole egg' }));
    expect(onAnswer).toHaveBeenLastCalledWith('q-egg', { type: 'food', choice: whole });

    await user.click(within(screen.getByRole('group', { name: KABOCHA_LINE })).getByRole('button', { name: 'Add “Kabocha maison”' }));
    expect(onAnswer).toHaveBeenLastCalledWith('q-kabocha', { type: 'food', choice: newKabocha });

    await user.click(within(screen.getByRole('group', { name: KABOCHA_LINE })).getByRole('button', { name: 'Remove' }));
    expect(onAnswer).toHaveBeenLastCalledWith('q-kabocha', { type: 'remove' });
    expect(onAnswer).toHaveBeenCalledTimes(3);
  });

  it('should draw nothing for a question with no food to pick', () => {
    const { container } = render(<VoiceQuestionCard question={{ id: 'q-carrot', heard: 'carotte', amountOpen: true }} onAnswer={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('should label each group by its line instead of repeating it', () => {
    render(<VoiceQuestionList questions={[egg, homemade]} onAnswer={vi.fn()} />);
    for (const line of [EGG_LINE, KABOCHA_LINE]) {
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
      // The pack names the allergen once: « Chicken in … · first time », its label's words under it.
      expect(screen.getByRole('group', { name: `Chicken in ${JAR} · first time: which one? on the label « 鶏肉 »` })).toBeInTheDocument();
    });

    // A plate's egg was seen in the photo, a pack's words printed on its label, a description typed
    // with « Type instead »: none of them was heard.
    it('should say where the words came from: in the photo, on the label, typed, or heard', () => {
      const tamago: VoiceQuestion = { ...egg, heard: 'たまご', firstAllergens: ['egg'] };
      render(<VoiceQuestionList questions={[{ ...tamago, heardIn: 'photo' }, { ...tamago, id: 'q-2', heardIn: 'label' }, { ...tamago, id: 'q-3', heardIn: 'voice' }, { ...tamago, id: 'q-4', heardIn: 'typed' }]} onAnswer={vi.fn()} />);
      expect(screen.getByRole('group', { name: 'First time with egg: which one? typed « たまご »' })).toBeInTheDocument();
      expect(screen.getByRole('group', { name: 'First time with egg: which one? in the photo « たまご »' })).toBeInTheDocument();
      expect(screen.getByRole('group', { name: 'First time with egg: which one? on the label « たまご »' })).toBeInTheDocument();
      expect(screen.getByRole('group', { name: 'First time with egg: which one? heard « たまご »' })).toBeInTheDocument();
    });

    it('should name a pack\'s food by the words read when no allergen is why', () => {
      const rice: VoiceQuestion = { id: 'q-rice', heard: '米', amountOpen: true, pack: { key: 'jar', name: JAR }, pick: { kind: 'variant', choices: [mince, breast] } };
      render(<VoiceQuestionList questions={[rice]} onAnswer={vi.fn()} />);
      expect(screen.getByRole('group', { name: `« 米 » in ${JAR} · which one?` })).toBeInTheDocument();
    });

    // She ate none of a refused jar: the question asks nothing. Its choices drawn, it read as asked,
    // and a tap on one confirmed a food for a jar she did not eat.
    describe('its pack refused', () => {
      const jarChicken = { ...chicken, pack: { key: 'jar', name: JAR } };

      // No Remove either: it records nothing and holds no Save. Removed, it was gone for good, and a
      // jar eaten again never asked its first chicken (the round-3 safety review, R1). The jar's own
      // Remove takes it; the jar eaten again asks it again, Remove with it.
      it('should say it is not asked, and why, naming the food, and offer nothing to tap', () => {
        render(<VoiceQuestionCard question={jarChicken} packRefused onAnswer={vi.fn()} />);
        const card = screen.getByRole('group', { name: `Not asked: ${JAR} refused Chicken, on the label « 鶏肉 »` });
        expect(within(card).queryAllByRole('button')).toEqual([]);
        expect(card).not.toHaveAttribute('data-open');
      });

      it('should name a food asked for no allergen by its words alone', () => {
        const rice: VoiceQuestion = { id: 'q-rice', heard: '米', amountOpen: true, pack: { key: 'jar', name: JAR }, pick: { kind: 'variant', choices: [mince, breast] } };
        render(<VoiceQuestionCard question={rice} packRefused onAnswer={vi.fn()} />);
        expect(screen.getByRole('group', { name: `Not asked: ${JAR} refused on the label « 米 »` })).toBeInTheDocument();
      });
    });
  });
});
