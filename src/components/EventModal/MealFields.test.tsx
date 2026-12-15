import { useRef, useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { useVoiceMeal } from '../../hooks/useVoiceMeal';
import type { MealItem, Food, ProductLabel } from '../../types/food';
import type { VoiceDraft, VoiceQuestion } from '../../types/voice-meal';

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
import { watchScrolls, type ScrollCall } from '../../../tests/scroll-watch';
import styles from '../EventModal.module.css';
import stylesheet from '../EventModal.module.css?raw';
import { isUnanswered } from '../../utils/natural-unit';
import { placeDraft } from '../../utils/meal-order';
import { joinLine } from '../../utils/photo-lines';
import { answerQuestion, splitAsked } from '../../utils/voice-meal-questions';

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
  onPackRemoved: vi.fn(),
  onAnswerQuestion: vi.fn(),
  onVoiceDraft: vi.fn(),
  onVoiceBusyChange: vi.fn(),
  voice: { allowSlotTime: true, formDay: '2026-12-03', formTime: '12:00', disabled: false },
  editing: false,
};

const someCarrot: VoiceQuestion = {
  id: 'q-carrot',
  heard: 'un peu de carotte',
  amountOpen: true,
  pick: {
    kind: 'variant',
    choices: [
      { foodId: 'carrot', name: 'Carrot, boiled', label: 'Carrot, boiled', seed: true },
      { foodId: 'carrot-raw', name: 'Carrot, raw', label: 'Carrot, raw' },
    ],
  },
};
const CARROT_LINE = '« un peu de carotte » — which one?';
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

  // A jar's chicken and chicken eaten on its own are two rows of one food: each drawn, the food
  // itself named once wherever the meal speaks of foods rather than rows.
  describe('one food in two rows', () => {
    const jar = { key: 'jar', name: 'Jar', grams: 80, guessed: false };
    const inJar: MealItem = { foodId: 'carrot', name: 'Carrot', quantity: 20, unit: 'g', acceptance: 'all', scale: { one: 20, steps: 'fraction', estimated: true, pack: jar } };
    const own: MealItem = { foodId: 'carrot', name: 'Carrot', quantity: 2, unit: 'tsp', acceptance: 'all' };

    it('should offer the food once to suspect', () => {
      const kabocha: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 1, unit: 'tsp', acceptance: 'all', firstTry: true };
      render(<MealFields {...base} items={[kabocha, inJar, own]} reaction={{ symptoms: ['hives'], severity: 'mild', suspectedFoodIds: [] }} />);
      const suspect = screen.getByText('Also suspect').parentElement!;
      expect(within(suspect).getAllByRole('button', { name: 'Carrot' })).toHaveLength(1);
    });

    it('should open a saved meal holding it twice as two rows, each its own amount', async () => {
      const user = userEvent.setup();
      render(<MealFields {...base} editing items={[own, { ...own, quantity: 5, unit: 'g' }]} />);
      const rows = screen.getAllByRole('button', { name: 'Edit Carrot' });
      expect(rows.map((row) => row.textContent)).toEqual([expect.stringContaining('2 tsp'), expect.stringContaining('5 g')]);
      await user.click(rows[1]);
      expect(rows[1]).toHaveAttribute('aria-expanded', 'true');
      expect(rows[0]).toHaveAttribute('aria-expanded', 'false');
    });
  });

  describe('photo lines', () => {
    const photoKabocha: MealItem = {
      foodId: 'kabocha', name: 'Kabocha', quantity: 30, unit: 'g', acceptance: 'all', scale: { one: 30, steps: 'fraction', estimated: true },
    };
    const pea: MealItem = { foodId: 'pea', name: 'Pea', quantity: 1, unit: 'tsp' };

    it('should draw a photo row as a line, never as a row to edit', () => {
      render(<MealFields {...base} items={[photoKabocha, pea]} />);
      expect(screen.getByRole('group', { name: 'Kabocha' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit Kabocha' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit Pea' })).toBeInTheDocument();
    });

    // The meal keeps the order it was given in: a food typed in comes after a photo's lines.
    it('should keep the photo lines, in their place, when a food is typed in beside them', async () => {
      const user = userEvent.setup();
      const onItemsChange = vi.fn();
      render(<MealFields {...base} items={[photoKabocha, pea]} onItemsChange={onItemsChange} />);
      await user.type(screen.getByRole('combobox'), 'carr');
      await user.click(await screen.findByRole('option', { name: /^Carrot, boiled/ }));
      expect(onItemsChange).toHaveBeenCalledWith([photoKabocha, pea, expect.objectContaining({ foodId: 'carrot' })]);
    });

    // A photo's rows take their slots of the 12 as typed rows do.
    it('should count a photo\'s rows toward the meal\'s 12 foods', () => {
      const ten = Array.from({ length: 10 }, (_, i): MealItem => ({ foodId: `f${i}`, name: `F${i}`, quantity: 1, unit: 'tsp', acceptance: 'all' }));
      const { rerender } = render(<MealFields {...base} items={[...ten, photoKabocha]} />);
      expect(screen.getByRole('combobox')).toBeInTheDocument();
      rerender(<MealFields {...base} items={[...ten, photoKabocha, { ...photoKabocha, foodId: 'apple', name: 'Apple' }]} />);
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    });

    it('should explain the ≈ only while something is estimated', () => {
      const { rerender } = render(<MealFields {...base} items={[photoKabocha, pea]} />);
      expect(screen.getByText('≈ estimated · tap to correct · Save confirms')).toBeInTheDocument();
      rerender(<MealFields {...base} items={[{ ...photoKabocha, quantity: 15, scale: { ...photoKabocha.scale!, estimated: false } }, pea]} />);
      expect(screen.queryByText('≈ estimated · tap to correct · Save confirms')).not.toBeInTheDocument();
      expect(screen.getByRole('group', { name: 'Kabocha' })).toHaveTextContent('15 g');
    });

    it('should say on a pack\'s line that one of its foods is asked below', () => {
      const pack = { key: 'jar', name: 'Jar', grams: 80, guessed: false };
      const jarKabocha: MealItem = { ...photoKabocha, scale: { ...photoKabocha.scale!, pack } };
      const chicken: VoiceQuestion = { ...egg, id: 'q-chicken', heard: '鶏肉', firstAllergens: ['chicken'], pack: { key: 'jar', name: 'Jar' } };
      render(<MealFields {...base} items={[jarKabocha]} questions={[chicken]} />);
      expect(screen.getByRole('group', { name: 'Jar · 80 g' })).toHaveTextContent('Chicken: first time, confirm below');
    });

    // Its questions are the form's to drop (see EventModal), as its rows are: the list only says which pack went.
    it('should tell the form which pack went when a pack\'s line is removed, and only a pack\'s', async () => {
      const user = userEvent.setup();
      const onPackRemoved = vi.fn();
      const onAnswerQuestion = vi.fn();
      const pack = { key: 'jar', name: 'Jar', grams: 80, guessed: false };
      const jarKabocha: MealItem = { ...photoKabocha, scale: { ...photoKabocha.scale!, pack } };
      const chicken: VoiceQuestion = { ...egg, id: 'q-chicken', heard: '鶏肉', firstAllergens: ['chicken'], pack: { key: 'jar', name: 'Jar' } };
      const { rerender } = render(
        <MealFields {...base} items={[jarKabocha]} questions={[chicken]} onPackRemoved={onPackRemoved} onAnswerQuestion={onAnswerQuestion} />,
      );
      await user.click(within(screen.getByRole('group', { name: 'Jar · 80 g' })).getByRole('button', { name: 'Remove' }));
      expect(onPackRemoved).toHaveBeenCalledExactlyOnceWith('jar');
      expect(onAnswerQuestion).not.toHaveBeenCalled();
      onPackRemoved.mockClear();
      rerender(<MealFields {...base} items={[photoKabocha]} onPackRemoved={onPackRemoved} />);
      await user.click(within(screen.getByRole('group', { name: 'Kabocha' })).getByRole('button', { name: 'Remove' }));
      expect(onPackRemoved).not.toHaveBeenCalled();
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
      expect(within(line).getAllByRole('button').map((b) => b.textContent)).toEqual([
        'Remove', '¼', '⅓', '½', '¾', '1', '2', 'All', 'Most', 'Half', 'A taste', 'Refused',
      ]);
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

  // scrollIntoView pans the page under the sheet on iOS, and holds no tap while the form moves.
  it('should bring the emergency note into view by scrolling the form alone', async () => {
    const scrolls = watchScrolls();
    try {
      const user = userEvent.setup();
      render(<div className={styles.scrollArea}><MealFields {...base} /></div>);
      await user.click(screen.getByRole('button', { name: /log a reaction/i }));
      await user.click(await screen.findByRole('button', { name: /wheezing/i }));
      expect(scrolls.calls).toEqual([{ target: screen.getByRole('alert'), area: document.querySelector(`.${styles.scrollArea}`), options: expect.anything() }]);
    } finally {
      scrolls.restore();
    }
  });

  it('should not warn for a local rash alone', async () => {
    const user = userEvent.setup();
    render(<MealFields {...base} />);
    await user.click(screen.getByRole('button', { name: /log a reaction/i }));
    await user.click(await screen.findByRole('button', { name: /local rash/i }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // Which food is new, on the food itself: one box for the meal said neither which one, nor read
  // (green on green), and gave advice for a meal already eaten when one was edited.
  describe('a food she has never had', () => {
    // After the « First time » tag; a photo line, which has none, says it in full.
    const ADVICE = 'Best in the morning, alone, then wait 3 days.';
    const LINE_ADVICE = 'First time: best in the morning, alone, then wait 3 days.';
    // A photo line has no tag: what says a food on it is a first time, when the advice is elsewhere.
    const LINE_TAG = 'First time.';
    const natto: MealItem = { foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp', acceptance: 'all', firstTry: true };
    const rice: MealItem = { foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp', acceptance: 'all' };
    const toggle = (name: string) => screen.getByRole('button', { name: `Edit ${name}` });

    it('should tag it after its name, on its bar and on its card, and no other food', async () => {
      const user = userEvent.setup();
      render(<MealFields {...base} items={[natto, rice]} />);
      expect(within(toggle('Natto')).getByText('First time')).toBeInTheDocument();
      expect(within(toggle('Rice')).queryByText('First time')).not.toBeInTheDocument();
      await user.click(toggle('Natto'));
      expect(within(toggle('Natto')).getByText('First time')).toBeInTheDocument();
    });

    it('should draw no box for the meal', () => {
      render(<MealFields {...base} items={[natto]} />);
      expect(screen.queryByText(/new food/i)).not.toBeInTheDocument();
    });

    // A row born of a dictation's or a photo's answer lands closed: the advice is under its bar too.
    it('should give the advice under its bar and on its card, said with its header', async () => {
      const user = userEvent.setup();
      render(<MealFields {...base} items={[natto]} />);
      const described = `1 tsp · Ate it all First time ${ADVICE} Pour boiling water over and chop, until 18 months.`;
      expect(screen.getByText(ADVICE)).toBeInTheDocument();
      expect(toggle('Natto')).toHaveAccessibleDescription(described);
      await user.click(toggle('Natto'));
      expect(screen.getByText(ADVICE)).toBeInTheDocument();
      expect(toggle('Natto')).toHaveAccessibleDescription(described);
    });

    it('should advise no food already eaten', () => {
      render(<MealFields {...base} items={[rice]} />);
      expect(screen.queryByText(ADVICE)).not.toBeInTheDocument();
    });

    // A pick takes focus to the card still asking: what it is told there includes that it is new.
    it('should describe a card still asking by its first time', () => {
      render(<MealFields {...base} items={[{ ...natto, quantity: 0, amountOpen: true }]} />);
      expect(screen.getByRole('group', { name: 'Natto, how much?' })).toHaveAccessibleDescription(new RegExp(`^First time ${ADVICE}`));
    });

    it('should give the advice on a card still asking how much', () => {
      render(<MealFields {...base} items={[{ ...natto, quantity: 0, amountOpen: true }]} />);
      expect(screen.getByText(ADVICE)).toBeInTheDocument();
    });

    it('should give the advice first, then the food\'s own', () => {
      const egg: MealItem = { foodId: 'egg-yolk', name: 'Egg yolk', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all', firstTry: true };
      render(<MealFields {...base} items={[egg]} />);
      const advice = screen.getByText(ADVICE);
      expect(advice.nextElementSibling).toHaveTextContent(/^Hard-boil/);
    });

    it('should give no advice on a meal being edited: it was already eaten', () => {
      render(<MealFields {...base} editing items={[{ ...natto, quantity: 0, amountOpen: true }]} />);
      expect(screen.queryByText(ADVICE)).not.toBeInTheDocument();
      expect(within(toggle('Natto')).getByText('First time')).toBeInTheDocument();
    });

    // Under every new food it would repeat, and its « alone » would contradict the others: it is said
    // once, under the first one as drawn. Each new food keeps its tag.
    it('should give the advice once, under the first new food, and tag every new food', () => {
      const egg: MealItem = { foodId: 'egg-yolk', name: 'Egg yolk', quantity: 1, unit: 'tsp', acceptance: 'all', firstTry: true };
      render(<MealFields {...base} items={[rice, natto, egg]} />);
      expect(screen.getAllByText(ADVICE)).toHaveLength(1);
      expect(toggle('Natto').parentElement).toHaveTextContent(ADVICE);
      expect(within(toggle('Egg yolk')).getByText('First time')).toBeInTheDocument();
      // Said by its tag and its own hint alone.
      expect(toggle('Egg yolk')).toHaveAccessibleDescription(/^1 tsp · Ate it all First time Hard-boil/);
      expect(toggle('Egg yolk')).not.toHaveAccessibleDescription(new RegExp(ADVICE));
    });

    it('should give the advice to the next new food when the first one is removed', () => {
      const egg: MealItem = { foodId: 'egg-yolk', name: 'Egg yolk', quantity: 1, unit: 'tsp', acceptance: 'all', firstTry: true };
      const { rerender } = render(<MealFields {...base} items={[natto, egg]} />);
      rerender(<MealFields {...base} items={[egg]} />);
      expect(toggle('Egg yolk').parentElement).toHaveTextContent(ADVICE);
    });

    const photo = (over: Partial<MealItem>): MealItem => ({
      foodId: 'kabocha', name: 'Kabocha', quantity: 30, unit: 'g', acceptance: 'all', firstTry: true,
      scale: { one: 30, steps: 'fraction', estimated: true }, ...over,
    });
    const jar = { key: 'jar', name: 'Veggie jar', grams: 70, guessed: false };

    // The advice once, on the first new food; every other new food on a line still says it is one.
    it('should give the same advice on a photo line, on the first new food, and mark the others', () => {
      render(<MealFields {...base} items={[
        photo({}),
        photo({ foodId: 'cabbage', name: 'Cabbage', scale: { one: 10, steps: 'fraction', estimated: true, pack: jar } }),
      ]} />);
      expect(screen.getByRole('group', { name: 'Kabocha' })).toHaveTextContent(LINE_ADVICE);
      const jarLine = screen.getByRole('group', { name: 'Veggie jar · 70 g' });
      expect(jarLine).toHaveTextContent(`Cabbage · ${LINE_TAG}`);
      expect(jarLine).not.toHaveTextContent(LINE_ADVICE);
    });

    // One list, in the order the foods came: the first new food drawn has it, a typed row or a line.
    it('should not repeat it on a photo line once a typed food drawn before has it, only mark the line\'s food', () => {
      render(<MealFields {...base} items={[natto, photo({})]} />);
      expect(toggle('Natto').parentElement).toHaveTextContent(ADVICE);
      const line = screen.getByRole('group', { name: 'Kabocha' });
      expect(line).toHaveTextContent(LINE_TAG);
      expect(line).not.toHaveTextContent(LINE_ADVICE);
    });

    it('should give it to a photo line drawn before a typed food', () => {
      render(<MealFields {...base} items={[photo({}), natto]} />);
      expect(screen.getByRole('group', { name: 'Kabocha' })).toHaveTextContent(LINE_ADVICE);
      expect(toggle('Natto').parentElement).not.toHaveTextContent(ADVICE);
    });

    it('should mark no food on a photo line already eaten', () => {
      render(<MealFields {...base} items={[photo({}), photo({ foodId: 'apple', name: 'Apple', firstTry: undefined })]} />);
      expect(screen.getByRole('group', { name: 'Apple' })).not.toHaveTextContent('First time');
    });

    it('should give no advice on a photo line of a meal being edited', () => {
      const line: MealItem = {
        foodId: 'kabocha', name: 'Kabocha', quantity: 30, unit: 'g', acceptance: 'all', firstTry: true,
        scale: { one: 30, steps: 'fraction', estimated: true },
      };
      render(<MealFields {...base} editing items={[line]} />);
      expect(screen.getByRole('group', { name: 'Kabocha' })).not.toHaveTextContent('First time');
    });
  });

  // Removing a food is not closing another: the open row stays open, on its own food.
  it('should keep the open row open, on its food, when an earlier food is removed', async () => {
    const user = userEvent.setup();
    const items = [
      { foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp' },
      { foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' },
      { foodId: 'natto', name: 'Natto', quantity: 3, unit: 'tsp' },
    ] as MealItem[];
    const onItemsChange = vi.fn();
    const props = { ...base, onItemsChange };
    const { rerender } = render(<MealFields {...props} items={items} />);

    await user.click(screen.getByRole('button', { name: 'Edit Kabocha' }));
    await user.click(screen.getByRole('button', { name: 'Edit Rice' }));
    await user.click(screen.getByRole('button', { name: 'Remove Rice' }));
    rerender(<MealFields {...props} items={onItemsChange.mock.calls[0][0]} />);

    expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Edit Natto' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByRole('group', { name: 'She ate' })).toHaveLength(1);
  });

  // Its key would otherwise linger, and open the next row of its food (a dictated one) unasked.
  it('should not open a row of the food just removed when it comes back unasked', async () => {
    const user = userEvent.setup();
    const onItems = vi.fn();
    const natto: MealItem = { foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' };
    const rice: MealItem = { foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp' };
    const { rerender } = render(<MealFields {...base} items={[rice, natto]} onItemsChange={onItems} />);
    await user.click(screen.getByRole('button', { name: 'Edit Natto' }));
    await user.click(screen.getByRole('button', { name: 'Remove Natto' }));
    rerender(<MealFields {...base} items={onItems.mock.lastCall![0]} onItemsChange={onItems} />);
    rerender(<MealFields {...base} items={[rice, { ...natto, quantity: 3 }]} onItemsChange={onItems} />);
    expect(screen.getByRole('button', { name: 'Edit Natto' })).toHaveAttribute('aria-expanded', 'false');
  });

  // What a removal leaves under the finger is held with the whole meal for a moment (holdList):
  // past that, the list closes up as anywhere else. A place kept blank for it read as the meal lost,
  // and a blank the parent had to scroll past.
  describe('the place of an entry removed', () => {
    // Each card is keyed by its question: the one below never takes over the card of the one that
    // went, its node, focus and state included (coverage lost with VoiceQuestionList, audit CL2).
    it('should keep each question bound to its id when one above is removed', () => {
      const peas: VoiceQuestion = {
        id: 'q-pea', heard: 'des pois', amountOpen: true, seq: 1,
        pick: { kind: 'variant', choices: [{ foodId: 'pea', name: 'Pea', label: 'Pea' }, { foodId: 'carrot', name: 'Carrot', label: 'Carrot', seed: true }] },
      };
      const { rerender } = render(<MealFields {...base} items={[]} questions={[{ ...egg, seq: 0 }, peas]} />);
      const peaCard = screen.getByRole('group', { name: /des pois/ });
      rerender(<MealFields {...base} items={[]} questions={[peas]} />);
      expect(screen.getByRole('group', { name: /des pois/ })).toBe(peaCard);
    });

    const asking = (foodId: string, name: string): MealItem => ({ foodId, name, quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' });
    const rice = asking('rice', 'Rice');
    const pea = asking('pea', 'Pea');
    function Meal({ initial = [rice, pea] }: { initial?: MealItem[] }) {
      const [items, setItems] = useState<MealItem[]>(initial);
      return <div className={styles.scrollArea}><MealFields {...base} items={items} onItemsChange={setItems} /></div>;
    }
    const area = () => document.querySelector<HTMLElement>(`.${styles.scrollArea}`)!;
    const list = () => [...document.querySelector(`.${styles.itemList}`)!.children] as HTMLElement[];
    const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 300, width: 300, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    /** The form scrolled to its end, 500 px shown of 1200; each entry 300 px tall. */
    function layout() {
      let scrollTop = 700;
      Object.defineProperty(area(), 'scrollTop', { configurable: true, get: () => scrollTop, set: (v: number) => { scrollTop = v; } });
      Object.defineProperty(area(), 'clientHeight', { configurable: true, value: 500 });
      Object.defineProperty(area(), 'scrollHeight', { configurable: true, value: 1200 });
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        return this.hasAttribute('data-entry') ? box(0, 300) : box(0, 500);
      });
    }
    afterEach(() => vi.restoreAllMocks());

    it('should let the list close up, scrolled to the end of the form or not', async () => {
      const user = userEvent.setup();
      render(<Meal />);
      layout();
      await user.click(screen.getByRole('button', { name: 'Remove Pea' }));
      expect(list().map((el) => el.dataset.entry ?? 'blank')).toEqual(['row:rice']);
      await user.click(screen.getByRole('button', { name: 'Remove Rice' }));
      expect(document.querySelector(`.${styles.itemList}`)).toBeNull();
    });

    it('should let it close up over every entry a removal takes', async () => {
      const user = userEvent.setup();
      const pack = { key: 'jar', name: 'Jar', grams: 80, guessed: false };
      const apple: MealItem = { foodId: 'apple', name: 'Apple', quantity: 20, unit: 'g', acceptance: 'all', scale: { one: 20, steps: 'fraction', estimated: true, pack } };
      const chicken: MealItem = { foodId: 'chicken-mince-cooked', name: 'Chicken mince', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true, partOf: { key: 'jar', name: 'Jar' } };
      render(<Meal initial={[apple, chicken, rice]} />);
      layout();
      await user.click(within(screen.getByRole('group', { name: 'Jar · 80 g' })).getByRole('button', { name: 'Remove' }));
      expect(list().map((el) => el.dataset.entry ?? 'blank')).toEqual(['row:rice']);
    });
  });

  // An answer redraws its question as a row where it was, held with the meal for a moment. A row that
  // still asks how much brings its Served into view: the next thing to say.
  describe('what an answer brings into view', () => {
    const rice: MealItem = { foodId: 'rice', name: 'Rice', quantity: 2, unit: 'tsp', acceptance: 'all', seq: 1 };
    const said: VoiceQuestion = { ...egg, seq: 0, amountOpen: false, quantity: 1, unit: 'tsp' };
    /** The meal as the form keeps it: an answer takes its question's place, as EventModal does. */
    function Answering({ question }: { question: VoiceQuestion }) {
      const [items, setItems] = useState<MealItem[]>([rice]);
      const [questions, setQuestions] = useState<VoiceQuestion[]>([question]);
      return (
        <div className={styles.scrollArea}>
          <MealFields
            {...base} items={items} onItemsChange={setItems} questions={questions}
            onAnswerQuestion={(id, answer) => {
              const { done } = answerQuestion(question, answer);
              if (done) setItems((now) => joinLine(now, { ...done, seq: question.seq }));
              setQuestions((now) => now.filter((q) => q.id !== id));
            }}
          />
        </div>
      );
    }
    const area = () => document.querySelector<HTMLElement>(`.${styles.scrollArea}`)!;
    const list = () => [...document.querySelector(`.${styles.itemList}`)!.children] as HTMLElement[];
    const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 300, width: 300, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    /**
     * Drawn as a phone would: the form 700 px tall, scrolled to `scrollTop` of `scrollHeight`; a question
     * 300 px, an open card 600, a bar 100, each under the one before; once the row is drawn, its header
     * at `header` and its Served at `served`, `servedHeight` tall.
     */
    function layout({ scrollTop = 0, scrollHeight = 2000, header = 100, served = 250, servedHeight = 120 } = {}) {
      let top = scrollTop;
      Object.defineProperty(area(), 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { top = v; } });
      Object.defineProperty(area(), 'clientHeight', { configurable: true, value: 700 });
      Object.defineProperty(area(), 'scrollHeight', { configurable: true, value: scrollHeight });
      const heightOf = (el: Element) => (el.getAttribute('data-entry')?.startsWith('q:') ? 300 : el.hasAttribute('data-open') ? 600 : 100);
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        if (this === area()) return box(0, 700);
        if (this.classList.contains(styles.itemList)) return box(0, [...this.children].reduce((sum, el) => sum + heightOf(el), 0));
        if (this.parentElement?.classList.contains(styles.itemList)) {
          let at = 0;
          for (let el = this.previousElementSibling; el; el = el.previousElementSibling) at += heightOf(el);
          return box(at, heightOf(this));
        }
        if (this.closest('[data-entry^="row:"]') && this.hasAttribute('aria-expanded')) return box(header, 40);
        if (this.hasAttribute('data-amount')) return box(served, servedHeight);
        return box(0, 0);
      });
      return () => top;
    }
    afterEach(() => vi.restoreAllMocks());
    const pick = (user: ReturnType<typeof userEvent.setup>) =>
      user.click(within(screen.getByRole('group', { name: "« de l'œuf » — which one?" })).getByRole('button', { name: 'Egg yolk' }));

    // The 300 px question becomes a 100 px bar: rice slides up 200 px, held with the meal for a moment.
    it('should let the list close up under an answer that shrinks its card', async () => {
      const user = userEvent.setup();
      render(<Answering question={said} />);
      layout();
      await pick(user);
      expect(list().map((el) => el.dataset.entry ?? 'blank')).toEqual(['row:egg-yolk', 'row:rice']);
      expect(area()).toHaveAttribute('data-settling');
    });

    // Moved further, what the finger rests on would change under it: nothing moves for an amount in view.
    it('should leave the form where it is when Served is in view', async () => {
      const user = userEvent.setup();
      render(<Answering question={{ ...egg, seq: 0 }} />);
      const scrolled = layout({ served: 250 });
      await pick(user);
      expect(scrolled()).toBe(0);
    });

    // At once, before it is drawn: a glide still running past the hold carried what lay between under
    // the finger. The hold runs from there.
    it('should bring Served into view at once, only as far as needed, and hold the meal', async () => {
      const user = userEvent.setup();
      render(<Answering question={{ ...egg, seq: 0 }} />);
      // Served 600 to 720, under the fold (684, its margin kept): 36 px brings it in.
      const scrolled = layout({ header: 400, served: 600 });
      await pick(user);
      expect(scrolled()).toBe(36);
      expect(area()).toHaveAttribute('data-settling');
    });

    // The food's name stays on screen, to say which food is asked: Served is scrolled to by the parent.
    it('should keep the row\'s header in view, Served left cut below', async () => {
      const user = userEvent.setup();
      render(<Answering question={{ ...egg, seq: 0 }} />);
      const scrolled = layout({ header: 100, served: 560, servedHeight: 300 });
      await pick(user);
      expect(scrolled()).toBe(84);
    });
  });

  describe('removing a food', () => {
    const rice: MealItem = { foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp', acceptance: 'all' };
    const photoKabocha: MealItem = {
      foodId: 'kabocha', name: 'Kabocha', quantity: 30, unit: 'g', acceptance: 'all', scale: { one: 30, steps: 'fraction', estimated: true },
    };

    it('should draw a typed food once, as its row', () => {
      render(<MealFields {...base} items={[rice]} />);
      expect(screen.getAllByText('Rice')).toHaveLength(1);
    });

    it('should offer Remove on an open card only, never on a closed bar', async () => {
      const user = userEvent.setup();
      render(<MealFields {...base} items={[rice]} />);
      expect(screen.queryByRole('button', { name: /remove/i })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Edit Rice' }));
      expect(screen.getByRole('button', { name: 'Remove Rice' })).toHaveTextContent(/^Remove$/);
    });

    it('should offer Remove on a row still asking how much', () => {
      render(<MealFields {...base} items={[openKabocha]} />);
      expect(within(screen.getByRole('group', { name: 'Kabocha, how much?' })).getByRole('button', { name: 'Remove Kabocha' })).toBeInTheDocument();
    });

    it('should remove the row alone, the photo lines kept', async () => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      render(<KeptMeal initial={[photoKabocha, rice]} onItems={onItems} />);
      await user.click(screen.getByRole('button', { name: 'Edit Rice' }));
      await user.click(screen.getByRole('button', { name: 'Remove Rice' }));
      expect(onItems).toHaveBeenLastCalledWith([photoKabocha]);
      expect(screen.queryByRole('button', { name: 'Edit Rice' })).not.toBeInTheDocument();
    });

    // A removal takes its row out and moves no other: the old chip path put typed rows before the photo's.
    it('should keep the meal in its order when a typed food is removed', async () => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      const natto: MealItem = { foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp', acceptance: 'all' };
      render(<KeptMeal initial={[photoKabocha, rice, natto]} onItems={onItems} />);
      await user.click(screen.getByRole('button', { name: 'Edit Natto' }));
      await user.click(screen.getByRole('button', { name: 'Remove Natto' }));
      expect(onItems).toHaveBeenLastCalledWith([photoKabocha, rice]);
    });

    // Remove is the one way back to the input once the meal holds 12 foods.
    it('should give the Foods input back when a food is removed from a full meal', async () => {
      const user = userEvent.setup();
      const twelve = Array.from({ length: 12 }, (_, i): MealItem => ({ foodId: `f${i}`, name: `F${i}`, quantity: 1, unit: 'tsp', acceptance: 'all' }));
      render(<KeptMeal initial={twelve} onItems={vi.fn()} />);
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Edit F3' }));
      await user.click(screen.getByRole('button', { name: 'Remove F3' }));
      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });

    // Never where the header was: the bar a thumb just opened would have it under the second tap of a
    // double tap. The card's last row, under what she ate, reached last by keyboard and screen readers.
    it('should put Remove on the card\'s last row, under what she ate, apart from the header', async () => {
      const user = userEvent.setup();
      render(<MealFields {...base} items={[rice]} />);
      await user.click(screen.getByRole('button', { name: 'Edit Rice' }));
      const row = screen.getByRole('button', { name: 'Edit Rice' }).parentElement!;
      const remove = screen.getByRole('button', { name: 'Remove Rice' });
      expect(remove.parentElement).not.toBe(row);
      expect(remove.parentElement!.className).toBe('itemPanel');
      expect(remove.parentElement!.lastElementChild).toBe(remove);
      expect(screen.getByRole('group', { name: 'She ate' }).compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    // What jsdom can check of two taps on a header: no layout moves a card under them here. A double
    // tap on a phone is held by the card's settling (see 'a card just opened').
    it('should open then close a row whose header is tapped twice', async () => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      render(<KeptMeal initial={[rice]} onItems={onItems} />);
      await user.click(screen.getByRole('button', { name: 'Edit Rice' }));
      await user.click(screen.getByRole('button', { name: 'Edit Rice' }));
      expect(onItems).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Edit Rice' })).toHaveAttribute('aria-expanded', 'false');
    });

    // The tapped button is gone with its card: focus stays in the meal, on what took the card's place,
    // never back to the page; and on a phone it never lands in a field, whose keyboard would rise.
    describe('focus after a removal', () => {
      const natto: MealItem = { foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp', acceptance: 'all' };
      let touchScreen = false;
      beforeEach(() => {
        touchScreen = false;
        vi.stubGlobal('matchMedia', (query: string) => ({ matches: touchScreen && query === '(pointer: coarse)' }));
      });
      afterEach(() => vi.unstubAllGlobals());
      const removeFood = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
        await user.click(screen.getByRole('button', { name: `Edit ${name}` }));
        await user.click(screen.getByRole('button', { name: `Remove ${name}` }));
      };

      it('should keep focus in the meal when a food is removed', async () => {
        const user = userEvent.setup();
        render(<KeptMeal initial={[rice, natto]} onItems={vi.fn()} />);
        await removeFood(user, 'Rice');
        expect(document.body).not.toHaveFocus();
      });

      it('should focus the header of the row that moved into its place', async () => {
        const user = userEvent.setup();
        render(<KeptMeal initial={[rice, natto]} onItems={vi.fn()} />);
        await removeFood(user, 'Rice');
        expect(screen.getByRole('button', { name: 'Edit Natto' })).toHaveFocus();
      });

      it('should focus the row that moved into its place, of three', async () => {
        const user = userEvent.setup();
        const kabocha: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 1, unit: 'tsp', acceptance: 'all' };
        render(<KeptMeal initial={[rice, natto, kabocha]} onItems={vi.fn()} />);
        await removeFood(user, 'Natto');
        expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toHaveFocus();
      });

      it('should focus the row before when the last one is removed', async () => {
        const user = userEvent.setup();
        render(<KeptMeal initial={[rice, natto]} onItems={vi.fn()} />);
        await removeFood(user, 'Natto');
        expect(screen.getByRole('button', { name: 'Edit Rice' })).toHaveFocus();
      });

      it('should focus the row before as a card when it still asks how much', async () => {
        const user = userEvent.setup();
        render(<KeptMeal initial={[openKabocha, rice]} onItems={vi.fn()} />);
        await removeFood(user, 'Rice');
        expect(screen.getByRole('group', { name: 'Kabocha, how much?' })).toHaveFocus();
      });

      // Its list, which a focus would open, would lie over the form: it opens on a tap or a key.
      it('should focus the Foods input when the last food goes, at a keyboard, its list closed', async () => {
        const user = userEvent.setup();
        render(<KeptMeal initial={[rice]} onItems={vi.fn()} />);
        await removeFood(user, 'Rice');
        expect(screen.getByRole('combobox')).toHaveFocus();
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
      });

      // The input is hidden under the text box then: focus goes to the field, never lost to the page.
      it('should focus the Foods field when the last food goes while the meal is described', async () => {
        const user = userEvent.setup();
        render(<KeptMeal initial={[rice]} onItems={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: 'Describe' }));
        await removeFood(user, 'Rice');
        expect(document.activeElement).toHaveClass(styles.foodsField);
      });

      // A photo line follows the typed rows: the same rule, in the order they are drawn.
      describe('of a photo line', () => {
        const line = (foodId: string, name: string): MealItem => ({
          foodId, name, quantity: 30, unit: 'g', acceptance: 'all', scale: { one: 30, steps: 'fraction', estimated: true },
        });
        const kabochaLine = line('kabocha', 'Kabocha');
        const appleLine = line('apple', 'Apple');
        const removeLine = (user: ReturnType<typeof userEvent.setup>, name: string) =>
          user.click(within(screen.getByRole('group', { name })).getByRole('button', { name: 'Remove' }));

        it('should focus the line that moved into its place', async () => {
          const user = userEvent.setup();
          render(<KeptMeal initial={[kabochaLine, appleLine]} onItems={vi.fn()} />);
          await removeLine(user, 'Kabocha');
          expect(screen.getByRole('group', { name: 'Apple' })).toHaveFocus();
        });

        it('should focus the line before when the last line goes', async () => {
          const user = userEvent.setup();
          render(<KeptMeal initial={[kabochaLine, appleLine]} onItems={vi.fn()} />);
          await removeLine(user, 'Apple');
          expect(screen.getByRole('group', { name: 'Kabocha' })).toHaveFocus();
        });

        it('should focus the last typed row when the only line goes', async () => {
          const user = userEvent.setup();
          render(<KeptMeal initial={[rice, kabochaLine]} onItems={vi.fn()} />);
          await removeLine(user, 'Kabocha');
          expect(screen.getByRole('button', { name: 'Edit Rice' })).toHaveFocus();
        });

        it('should focus the first line when the last typed row goes', async () => {
          const user = userEvent.setup();
          render(<KeptMeal initial={[rice, kabochaLine]} onItems={vi.fn()} />);
          await removeFood(user, 'Rice');
          expect(screen.getByRole('group', { name: 'Kabocha' })).toHaveFocus();
        });

        it('should never drop focus to the page, nor raise a phone\'s keyboard, when the last food goes', async () => {
          touchScreen = true;
          const user = userEvent.setup();
          render(<KeptMeal initial={[kabochaLine]} onItems={vi.fn()} />);
          await removeLine(user, 'Kabocha');
          expect(document.body).not.toHaveFocus();
          expect(screen.getByRole('combobox')).not.toHaveFocus();
        });
      });

      // A question is one more entry of the list: the same rule.
      it('should focus what took a removed question\'s place, else what came before it', async () => {
        const user = userEvent.setup();
        const homemade: VoiceQuestion = { ...egg, id: 'q-kabocha', heard: 'kabocha maison' };
        const Meal = () => {
          const [questions, setQuestions] = useState([egg, homemade]);
          return <MealFields {...base} items={[rice]} questions={questions} onAnswerQuestion={(id) => setQuestions((now) => now.filter((q) => q.id !== id))} />;
        };
        render(<Meal />);
        await user.click(within(screen.getByRole('group', { name: "« de l'œuf » — which one?" })).getByRole('button', { name: 'Remove' }));
        expect(screen.getByRole('group', { name: '« kabocha maison » — which one?' })).toHaveFocus();
        await user.click(within(screen.getByRole('group', { name: '« kabocha maison » — which one?' })).getByRole('button', { name: 'Remove' }));
        expect(screen.getByRole('button', { name: 'Edit Rice' })).toHaveFocus();
      });

      it('should focus the first question still open when the last food goes, on a phone', async () => {
        touchScreen = true;
        const user = userEvent.setup();
        const Meal = () => {
          const [items, setItems] = useState([rice]);
          return <MealFields {...base} items={items} onItemsChange={setItems} questions={[someCarrot]} />;
        };
        render(<Meal />);
        await removeFood(user, 'Rice');
        expect(screen.getByRole('group', { name: CARROT_LINE })).toHaveFocus();
      });

      it('should focus the Foods field, never its input, when the last food goes on a phone', async () => {
        touchScreen = true;
        const user = userEvent.setup();
        render(<KeptMeal initial={[rice]} onItems={vi.fn()} />);
        await removeFood(user, 'Rice');
        const input = screen.getByRole('combobox');
        expect(input).not.toHaveFocus();
        expect(document.activeElement).not.toBe(document.body);
        expect(document.activeElement).toContainElement(input);
        // Focusable only while it holds focus: a tap on the food list it holds still picks.
        await user.type(input, 'kab');
        await user.click(await screen.findByRole('option', { name: /^Kabocha/ }));
        expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toBeInTheDocument();
      });
    });

    // Refused is what she ate, said once: never also an amount.
    it('should say Refused in what she ate alone', async () => {
      const user = userEvent.setup();
      render(<MealFields {...base} items={[rice]} />);
      await user.click(screen.getByRole('button', { name: 'Edit Rice' }));
      const row = screen.getByRole('button', { name: 'Edit Rice' }).parentElement!;
      const refused = within(row).getAllByRole('button', { name: 'Refused' });
      expect(refused).toHaveLength(1);
      expect(screen.getByRole('group', { name: 'She ate' })).toContainElement(refused[0]);
    });
  });

  // Saved before what she ate was asked: opened, it reads as not recorded, never as all.
  it('should show an old row saved without what she ate as not recorded when opened', async () => {
    const user = userEvent.setup();
    render(<MealFields {...base} items={[{ foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp' }]} />);
    await user.click(screen.getByRole('button', { name: 'Edit Rice' }));
    for (const segment of within(screen.getByRole('group', { name: 'She ate' })).getAllByRole('button')) {
      expect(segment).toHaveAttribute('aria-pressed', 'false');
    }
  });

  const eggFood = {
    id: 'egg-whole-boiled', name: 'Whole egg', group: 'protein', usageCount: 1, unit: 'piece', gramsPerPiece: 59.3,
    pieceName: { one: 'egg', other: 'eggs' },
  } as Food;
  const openEgg: MealItem = { foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 0, unit: 'piece', amountOpen: true, acceptance: 'all' };

  it('should ask an egg in eggs and save a third', async () => {
    const user = userEvent.setup();
    const onItemsChange = vi.fn();
    render(<MealFields {...base} foods={[eggFood]} items={[openEgg]} onItemsChange={onItemsChange} />);
    const summary = screen.getByRole('button', { name: 'Edit Whole egg' });
    expect(summary).toHaveTextContent('how much?');
    expect(summary).not.toHaveTextContent('0 egg');
    expect(summary).not.toHaveTextContent(/\b0\b/);
    await user.click(screen.getByRole('button', { name: '⅓' }));
    expect(onItemsChange).toHaveBeenCalledWith([{ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 1 / 3, unit: 'piece', acceptance: 'all' }]);
    expect(Object.keys(onItemsChange.mock.calls[0][0][0])).not.toContain('amountOpen');
  });

  it('should ask how a hand-typed food is given, then count it, then its weight', async () => {
    const user = userEvent.setup();
    const onItemsChange = vi.fn();
    const biscuit: MealItem = { foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', unitOpen: true, amountOpen: true, acceptance: 'all' };
    const { rerender } = render(<MealFields {...base} items={[biscuit]} onItemsChange={onItemsChange} />);
    expect(screen.getByRole('button', { name: 'Edit Oat biscuits' })).not.toHaveTextContent('0 tsp');
    await user.click(screen.getByRole('button', { name: 'Pieces' }));
    const patched = onItemsChange.mock.calls[0][0][0];
    expect(patched).toEqual({ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'piece', amountOpen: true, acceptance: 'all' });
    expect(Object.keys(patched)).not.toContain('unitOpen');

    rerender(<MealFields {...base} items={[patched]} onItemsChange={onItemsChange} />);
    const chips = within(screen.getByRole('group', { name: 'Oat biscuits Served' })).getAllByRole('button').map((b) => b.textContent);
    expect(chips).toEqual(expect.arrayContaining(['½', '1', '2', '3', '4', '5']));
    await user.type(screen.getByRole('textbox', { name: 'One piece weighs (g)' }), '6');
    expect(onItemsChange).toHaveBeenLastCalledWith([{ ...patched, pieceGrams: 6 }]);
  });

  it('should complete a row whose unit is still asked when the parent is not sure', async () => {
    const user = userEvent.setup();
    const onItemsChange = vi.fn();
    const biscuit: MealItem = { foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', unitOpen: true, amountOpen: true, acceptance: 'all' };
    render(<MealFields {...base} items={[biscuit]} onItemsChange={onItemsChange} />);
    await user.click(screen.getByRole('button', { name: 'Not sure' }));

    const patched = onItemsChange.mock.calls[0][0][0] as MealItem;
    expect(patched).toEqual({ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', unitOpen: true, amountUnknown: true, acceptance: 'all' });
    expect(isUnanswered(patched)).toBe(false);
  });

  it('should ask the unit first on a not-sure row of unknown unit, then learn nothing from the placeholder', async () => {
    const user = userEvent.setup();
    const onItems = vi.fn();
    const biscuit: MealItem = { foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', unitOpen: true, amountOpen: true, acceptance: 'all' };
    render(<KeptMeal initial={[biscuit]} onItems={onItems} />);
    await user.click(screen.getByRole('button', { name: 'Not sure' }));
    expect(screen.getByRole('button', { name: 'Edit Oat biscuits' })).toHaveTextContent('amount not recorded');

    // Closed and opened again, it still asks how the food is given before any amount.
    await user.click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
    expect(screen.getByRole('button', { name: 'Edit Oat biscuits' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('group', { name: 'She ate' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
    const picker = within(screen.getByRole('group', { name: 'Oat biscuits Served' }));
    expect(picker.queryByRole('button', { name: '½' })).not.toBeInTheDocument();
    expect(picker.queryByRole('textbox', { name: 'Amount' })).not.toBeInTheDocument();
    await user.click(picker.getByRole('button', { name: 'Pieces' }));
    await user.click(within(screen.getByRole('group', { name: 'Oat biscuits Served' })).getByRole('button', { name: '2' }));

    expect(onItems).toHaveBeenLastCalledWith([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece', acceptance: 'all' }]);
  });

  it('should keep the weight field once the row is answered and closed', async () => {
    const user = userEvent.setup();
    const biscuit: MealItem = { foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'piece', amountOpen: true, acceptance: 'all' };
    render(<KeptMeal initial={[biscuit]} onItems={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: '2' }));
    await user.click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
    expect(screen.queryByRole('group', { name: 'Oat biscuits Served' })).not.toBeInTheDocument();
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
    rerender(<MealFields {...base} foods={[crepe]} items={[{ foodId: 'crepe', name: 'Crepe', quantity: 0, unit: 'piece', amountOpen: true, acceptance: 'all' }]} />);
    expect(screen.queryByLabelText('One piece weighs (g)')).not.toBeInTheDocument();
    rerender(<MealFields {...base} foods={[]} items={[{ foodId: 'crepe', name: 'Crepe', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' }]} />);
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
    expect(patched).toEqual({ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 0, unit: 'piece', amountUnknown: true, acceptance: 'all' });
    expect(Object.keys(patched)).not.toContain('amountOpen');
  });

  it('should not carry half-typed text to the next row', async () => {
    const user = userEvent.setup();
    const onItemsChange = vi.fn();
    const rows: MealItem[] = [
      { foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' },
      { foodId: 'rice', name: 'Rice', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' },
    ];
    const { rerender } = render(<MealFields {...base} items={rows} onItemsChange={onItemsChange} />);
    await user.type(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('textbox', { name: 'Amount' }), '0,');
    await user.click(screen.getByRole('button', { name: 'Remove Kabocha' }));
    rerender(<MealFields {...base} items={onItemsChange.mock.calls.at(-1)?.[0]} onItemsChange={onItemsChange} />);
    expect(screen.getByRole('textbox', { name: 'Amount' })).toHaveValue('');
  });

  /** A real parent: every change is kept and drawn again, as EventModal does. */
  function KeptMeal({ initial, onItems, mealFoods = foods }: { initial: MealItem[]; onItems: (items: MealItem[]) => void; mealFoods?: Food[] }) {
    const [items, setItems] = useState(initial);
    return <MealFields {...base} foods={mealFoods} items={items} onItemsChange={(next) => { onItems(next); setItems(next); }} />;
  }
  const openKabocha: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' };
  const kabochaField = () => within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('textbox', { name: 'Amount' });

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
      expect(onItems).toHaveBeenCalledWith([{ foodId: 'kabocha', name: 'Kabocha', quantity, unit: 'tsp', acceptance: 'all' }]);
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
    expect(onItems).toHaveBeenCalledWith([{ foodId: 'kabocha', name: 'Kabocha', quantity: 15, unit: 'tsp', acceptance: 'all' }]);
  });

  it('should record the chip tapped after a typed number, not the number', async () => {
    const user = userEvent.setup();
    const onItems = vi.fn();
    render(<KeptMeal initial={[openKabocha]} onItems={onItems} />);
    await user.type(kabochaField(), '3');
    await user.click(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: '½' }));
    expect(onItems).toHaveBeenCalledTimes(1);
    expect(onItems).toHaveBeenCalledWith([{ foodId: 'kabocha', name: 'Kabocha', quantity: 0.5, unit: 'tsp', acceptance: 'all' }]);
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
    webkitTap(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: button }));

    expect(onItems).toHaveBeenCalledTimes(1);
    expect(onItems).toHaveBeenCalledWith([{ foodId: 'kabocha', name: 'Kabocha', unit: 'tsp', acceptance: 'all', ...answer }]);
  });

  // What the form moves by script lands under the finger: the second tap of a double tap (on a bar, on
  // a food in the list) would land on Remove, an answer, the amount field or a neighbour's. For 400 ms
  // nothing moved takes a tap; the keyboard, which nothing moves under, is never held.
  describe('a tap right after the form moved', () => {
    const rice: MealItem = { foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp', acceptance: 'all' };
    const asking = (foodId: string, name: string): MealItem => ({ foodId, name, quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' });
    // The real stylesheet: a tap is refused where a browser would refuse it (pointer-events: none).
    let sheet: HTMLStyleElement;
    beforeEach(() => {
      // The window is time the test moves on, never the machine's own pace. Testing Library drains
      // each user event on a timeout, which it advances only under timers it knows as Jest's.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      vi.stubGlobal('jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
      sheet = document.createElement('style');
      sheet.textContent = stylesheet;
      document.head.append(sheet);
    });
    afterEach(() => {
      sheet.remove();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });
    const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const refused = /pointer-events: none/;
    const sheAte = (answer: string, group = screen.getByRole('group', { name: 'She ate' })) =>
      within(group).getByRole('button', { name: answer });
    // 399 ms, then the last one: the hold is 400 ms, neither shorter nor longer.
    const almost = () => act(() => vi.advanceTimersByTime(399));
    const over = () => act(() => vi.advanceTimersByTime(1));
    // After the entries below slid up (a removal, a card closed into a bar), 699 ms, then the last one.
    const almostAfterSlideUp = () => act(() => vi.advanceTimersByTime(699));
    /** The meal inside the form's scroll area, as in EventModal: what a pick holds. */
    function InForm({ initial, onItems, questions = [] }: { initial: MealItem[]; onItems: (items: MealItem[]) => void; questions?: VoiceQuestion[] }) {
      const [items, setItems] = useState(initial);
      return (
        <div className={styles.scrollArea}>
          <MealFields {...base} items={items} questions={questions} onItemsChange={(next) => { onItems(next); setItems(next); }} />
        </div>
      );
    }
    const pick = async (user: ReturnType<typeof setup>, query: string, option: RegExp) => {
      await user.type(screen.getByRole('combobox'), query);
      await user.click(await screen.findByRole('option', { name: option }));
    };

    // Its header opened it: the card alone is held, a bar near the top, which nothing scrolls,
    // included.
    describe('a card its header opened', () => {
      it('should take no tap on its answers or its Remove for 400 ms', async () => {
        const user = setup();
        const onItems = vi.fn();
        render(<KeptMeal initial={[rice]} onItems={onItems} />);
        await user.click(screen.getByRole('button', { name: 'Edit Rice' }));
        almost();
        await expect(user.click(screen.getByRole('button', { name: 'Remove Rice' }))).rejects.toThrow(refused);
        await expect(user.click(sheAte('Refused'))).rejects.toThrow(refused);
        await expect(user.click(within(screen.getByRole('group', { name: 'Rice Served' })).getByRole('textbox', { name: 'Amount' }))).rejects.toThrow(refused);
        expect(onItems).not.toHaveBeenCalled();

        over();
        await user.click(sheAte('Refused'));
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'rice', acceptance: 'refused' })]);
        await user.click(screen.getByRole('button', { name: 'Remove Rice' }));
        expect(onItems).toHaveBeenLastCalledWith([]);
      });

      it('should not close on a second tap of its header within 400 ms', async () => {
        const user = setup();
        render(<KeptMeal initial={[rice]} onItems={vi.fn()} />);
        const header = screen.getByRole('button', { name: 'Edit Rice' });
        await user.click(header);
        almost();
        await expect(user.click(header)).rejects.toThrow(refused);
        expect(header).toHaveAttribute('aria-expanded', 'true');
        over();
        await user.click(header);
        expect(header).toHaveAttribute('aria-expanded', 'false');
      });

      it('should still answer from the keyboard at once', async () => {
        const user = setup();
        const onItems = vi.fn();
        render(<KeptMeal initial={[rice]} onItems={onItems} />);
        await user.click(screen.getByRole('button', { name: 'Edit Rice' }));
        sheAte('Half').focus();
        await user.keyboard('{Enter}');
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'rice', acceptance: 'half' })]);
      });
    });

    // A pick closes the list over the meal and goes to its food, scrolling: the whole meal is held,
    // whatever the food's row was and wherever it lies, its neighbours included.
    describe('a pick', () => {
      it('should hold the meal for 400 ms after a new food is picked', async () => {
        const user = setup();
        const onItems = vi.fn();
        render(<InForm initial={[]} onItems={onItems} />);
        await pick(user, 'kab', /^Kabocha/);
        almost();
        await expect(user.click(sheAte('Refused'))).rejects.toThrow(refused);
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'kabocha', acceptance: 'all' })]);
        over();
        await user.click(sheAte('Refused'));
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'kabocha', acceptance: 'refused' })]);
      });

      it('should hold the meal when a food still asking is picked again, its neighbour too', async () => {
        const user = setup();
        const onItems = vi.fn();
        render(<InForm initial={[asking('kabocha', 'Kabocha'), asking('natto', 'Natto')]} onItems={onItems} />);
        await pick(user, 'kab', /^Kabocha/);
        const kabocha = screen.getByRole('group', { name: 'Kabocha, how much?' });
        await expect(user.click(within(kabocha).getByRole('button', { name: 'Remove Kabocha' }))).rejects.toThrow(refused);
        await expect(user.click(within(kabocha).getByRole('button', { name: '2' }))).rejects.toThrow(refused);
        await expect(user.click(screen.getByRole('button', { name: 'Remove Natto' }))).rejects.toThrow(refused);
        expect(onItems).not.toHaveBeenCalled();
        act(() => vi.advanceTimersByTime(400));
        await user.click(within(kabocha).getByRole('button', { name: '2' }));
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'kabocha', quantity: 2 }), expect.objectContaining({ foodId: 'natto' })]);
      });

      // Already open, it opens nothing: the list closing and the scroll to it still move the meal.
      it('should hold the meal when a food open on its card is picked again', async () => {
        const user = setup();
        const onItems = vi.fn();
        const kabocha: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 1, unit: 'tsp', acceptance: 'all' };
        render(<InForm initial={[kabocha]} onItems={onItems} />);
        await user.click(screen.getByRole('button', { name: 'Edit Kabocha' }));
        act(() => vi.advanceTimersByTime(400));
        await pick(user, 'kab', /^Kabocha/);
        await expect(user.click(sheAte('Most'))).rejects.toThrow(refused);
        act(() => vi.advanceTimersByTime(400));
        await user.click(sheAte('Most'));
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'kabocha', acceptance: 'most' })]);
      });

      it('should hold the meal when a photo line\'s food is picked again', async () => {
        const user = setup();
        const onItems = vi.fn();
        const line: MealItem = {
          foodId: 'kabocha', name: 'Kabocha', quantity: 30, unit: 'g', acceptance: 'all', scale: { one: 30, steps: 'fraction', estimated: true },
        };
        render(<InForm initial={[line]} onItems={onItems} />);
        await pick(user, 'kab', /^Kabocha/);
        const group = screen.getByRole('group', { name: 'Kabocha' });
        almost();
        await expect(user.click(within(group).getByRole('button', { name: 'Remove' }))).rejects.toThrow(refused);
        await expect(user.click(within(group).getByRole('button', { name: '½' }))).rejects.toThrow(refused);
        await expect(user.click(within(group).getByRole('button', { name: 'Refused' }))).rejects.toThrow(refused);
        expect(onItems).not.toHaveBeenCalled();
        over();
        await user.click(within(group).getByRole('button', { name: '½' }));
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'kabocha', quantity: 15 })]);
      });
    });

    // A question's answer turns its card into a row in place, a variant swapped can ask the amount
    // again: what lies under the finger has changed, so the meal takes no tap for a moment.
    describe('an answer that changes its card', () => {
      // Its row opens where the card was, asking how much: what lay below stays below. 400 ms.
      it('should hold the meal for 400 ms after a question\'s variant is tapped, its row opening', async () => {
        const user = setup();
        const onAnswer = vi.fn();
        // The questions handed in never change: the card stays, as if the second tap landed first.
        render(
          <div className={styles.scrollArea}>
            <MealFields {...base} questions={[egg]} onAnswerQuestion={onAnswer} />
          </div>,
        );
        const question = screen.getByRole('group', { name: "« de l'œuf » — which one?" });
        await user.click(within(question).getByRole('button', { name: 'Egg yolk' }));
        almost();
        await expect(user.click(within(question).getByRole('button', { name: 'Whole egg' }))).rejects.toThrow(refused);
        await expect(user.click(within(question).getByRole('button', { name: 'Remove' }))).rejects.toThrow(refused);
        expect(onAnswer).toHaveBeenCalledTimes(1);
        over();
        await user.click(within(question).getByRole('button', { name: 'Whole egg' }));
        expect(onAnswer).toHaveBeenCalledTimes(2);
      });

      // A jar's food has nothing left to ask: its card closes into a bar, and what lay below slides up
      // under the finger, the next line's Remove included (at 375 px a re-tap at 520 and 650 ms took
      // the banana's line), as after a removal.
      it('should hold the meal for 700 ms after an answer closes its card into a bar', async () => {
        const user = setup();
        const onAnswer = vi.fn();
        const pack = { key: 'jar', name: 'Jar', grams: 80, guessed: false };
        const jarCarrot: MealItem = { foodId: 'carrot', name: 'Carrot', quantity: 20, unit: 'g', acceptance: 'all', scale: { one: 20, steps: 'fraction', estimated: true, pack } };
        const chicken: VoiceQuestion = {
          id: 'q-chicken', heard: '鶏肉', amountOpen: true, firstAllergens: ['chicken'], pack: { key: 'jar', name: 'Jar' },
          pick: { kind: 'variant', choices: [
            { foodId: 'chicken-mince-cooked', name: 'Chicken mince', label: 'Chicken mince', seed: true },
            { foodId: 'chicken-breast-boiled', name: 'Chicken breast', label: 'Chicken breast', seed: true },
          ] },
        };
        // The questions handed in never change: the card stays, as if the second tap landed first.
        render(
          <div className={styles.scrollArea}>
            <MealFields {...base} items={[jarCarrot]} questions={[chicken]} onAnswerQuestion={onAnswer} />
          </div>,
        );
        const question = () => within(screen.getByRole('group', { name: /^Chicken in Jar/ }));
        await user.click(question().getByRole('button', { name: 'Chicken mince' }));
        almostAfterSlideUp();
        await expect(user.click(question().getByRole('button', { name: 'Chicken breast' }))).rejects.toThrow(refused);
        await expect(user.click(within(screen.getByRole('group', { name: 'Jar · 80 g' })).getByRole('button', { name: 'Remove' }))).rejects.toThrow(refused);
        expect(onAnswer).toHaveBeenCalledTimes(1);
        over();
        await user.click(question().getByRole('button', { name: 'Chicken breast' }));
        expect(onAnswer).toHaveBeenCalledTimes(2);
      });

      // Its card goes: the next entry slides up, its own Remove under the finger.
      it('should hold the meal for 700 ms after a question is removed', async () => {
        const user = setup();
        const onAnswer = vi.fn();
        // The questions handed in never change: the card stays, as if the second tap landed first.
        render(
          <div className={styles.scrollArea}>
            <MealFields {...base} questions={[egg]} onAnswerQuestion={onAnswer} />
          </div>,
        );
        const remove = () => within(screen.getByRole('group', { name: "« de l'œuf » — which one?" })).getByRole('button', { name: 'Remove' });
        await user.click(remove());
        almostAfterSlideUp();
        await expect(user.click(remove())).rejects.toThrow(refused);
        expect(onAnswer).toHaveBeenCalledTimes(1);
        over();
        await user.click(remove());
        expect(onAnswer).toHaveBeenCalledTimes(2);
      });

      it('should hold the meal for 400 ms after a variant is swapped on its row', async () => {
        const user = setup();
        const onItems = vi.fn();
        const [yolk, whole] = egg.pick!.choices;
        const row: MealItem = { foodId: 'egg-yolk', name: 'Egg yolk (boiled)', quantity: 0, unit: 'piece', acceptance: 'all', amountOpen: true, heard: "de l'œuf", choices: [yolk, whole] };
        render(<InForm initial={[row]} onItems={onItems} />);
        const variants = () => within(screen.getByRole('group', { name: 'Which one' }));
        await user.click(variants().getByRole('button', { name: 'Whole egg' }));
        expect(onItems).toHaveBeenCalledTimes(1);
        almost();
        await expect(user.click(variants().getByRole('button', { name: 'Egg yolk' }))).rejects.toThrow(refused);
        await expect(user.click(screen.getByRole('button', { name: 'Remove Whole egg (boiled)' }))).rejects.toThrow(refused);
        expect(onItems).toHaveBeenCalledTimes(1);
        over();
        await user.click(variants().getByRole('button', { name: 'Egg yolk' }));
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'egg-yolk' })]);
      });
    });

    // A row removed lets what is under it slide up: a question's « Something else », a bar's header,
    // the next row's Remove.
    it('should hold the meal for 700 ms after a row is removed', async () => {
      const user = setup();
      const onItems = vi.fn();
      render(<InForm initial={[asking('kabocha', 'Kabocha'), asking('natto', 'Natto')]} onItems={onItems} />);
      await user.click(screen.getByRole('button', { name: 'Remove Kabocha' }));
      expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'natto' })]);
      almostAfterSlideUp();
      await expect(user.click(screen.getByRole('button', { name: 'Remove Natto' }))).rejects.toThrow(refused);
      expect(onItems).toHaveBeenCalledTimes(1);
      over();
      await user.click(screen.getByRole('button', { name: 'Remove Natto' }));
      expect(onItems).toHaveBeenLastCalledWith([]);
    });

    // A line removed (a pack's foods asked apart with it) slides the next one up: its own Remove
    // sits in the same corner, under the finger.
    it('should hold the meal for 700 ms after a photo line is removed', async () => {
      const user = setup();
      const onItems = vi.fn();
      const pouch: MealItem = {
        foodId: 'carrot', name: 'Carrot', quantity: 20, unit: 'g', acceptance: 'all',
        scale: { one: 20, steps: 'fraction', estimated: true, pack: { key: 'pouch', name: 'Veggie pouch', grams: 70, guessed: false } },
      };
      const apple: MealItem = { foodId: 'apple', name: 'Apple', quantity: 30, unit: 'g', acceptance: 'all', scale: { one: 30, steps: 'fraction', estimated: true } };
      render(<InForm initial={[pouch, apple]} onItems={onItems} />);
      await user.click(within(screen.getByRole('group', { name: /^Veggie pouch/ })).getByRole('button', { name: 'Remove' }));
      expect(onItems).toHaveBeenLastCalledWith([apple]);
      const removeApple = () => within(screen.getByRole('group', { name: 'Apple' })).getByRole('button', { name: 'Remove' });
      almostAfterSlideUp();
      await expect(user.click(removeApple())).rejects.toThrow(refused);
      expect(onItems).toHaveBeenCalledTimes(1);
      over();
      await user.click(removeApple());
      expect(onItems).toHaveBeenLastCalledWith([]);
    });

    // A pick made meanwhile at the keyboard holds the meal 400 ms from there: it would end first.
    it('should not let a shorter hold started meanwhile cut the removal\'s short', async () => {
      const user = setup();
      const onItems = vi.fn();
      render(<InForm initial={[asking('kabocha', 'Kabocha'), asking('natto', 'Natto')]} onItems={onItems} />);
      await user.click(screen.getByRole('button', { name: 'Remove Kabocha' }));
      act(() => vi.advanceTimersByTime(200));
      screen.getByRole('combobox').focus();
      await user.keyboard('kab');
      await user.keyboard('{Enter}');
      expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'natto' }), expect.objectContaining({ foodId: 'kabocha' })]);
      act(() => vi.advanceTimersByTime(499));
      await expect(user.click(screen.getByRole('button', { name: 'Remove Natto' }))).rejects.toThrow(refused);
      over();
      await user.click(screen.getByRole('button', { name: 'Remove Natto' }));
      expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'kabocha' })]);
    });

    // What shows under Photo and Dictate changes: results land where Cancel was, an error opens its
    // panel, Cancel closes the busy one. The Foods field and the entries below move under the finger
    // that was on Cancel, as after a removal: 700 ms.
    describe('the panel under Photo and Dictate', () => {
      const idle = mockUseVoiceMeal.getMockImplementation()!;
      const voiceAs = (over: Partial<VoiceState>) => mockUseVoiceMeal.mockImplementation((args) => ({ ...idle(args), ...over }));
      afterEach(() => mockUseVoiceMeal.mockImplementation(idle));
      const area = () => document.querySelector(`.${styles.scrollArea}`);
      const chip2 = () => within(screen.getByRole('group', { name: 'Kabocha, how much?' })).getByRole('button', { name: '2' });

      it.each<[string, Partial<VoiceState>]>([
        ['results land', { phase: 'done', lastDraft: { transcript: 'du riz', ready: [], questions: [], hints: [] } }],
        ['an error opens its panel', { phase: 'error', error: 'connection', canResend: true }],
        ['Cancel closes the busy panel', { phase: 'idle' }],
      ])('should hold the meal for 700 ms when %s', async (_, after) => {
        const user = setup();
        const onItems = vi.fn();
        voiceAs({ phase: 'analysing' });
        // A new element each time: the same one would be skipped, and the hook never read again.
        const meal = () => <InForm initial={[asking('kabocha', 'Kabocha')]} onItems={onItems} />;
        const { rerender } = render(meal());
        // Drawn with the form, the busy panel moved nothing under a finger.
        expect(area()).not.toHaveAttribute('data-settling');

        voiceAs(after);
        rerender(meal());
        almostAfterSlideUp();
        await expect(user.click(chip2())).rejects.toThrow(refused);
        expect(onItems).not.toHaveBeenCalled();
        over();
        await user.click(chip2());
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'kabocha', quantity: 2 })]);
      });

      // Photos are sent as soon as picked: their tray opens only on an error, in place of Cancel.
      it('should hold the meal for 700 ms when photos sent as picked fail and their tray opens', async () => {
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:thumb');
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const user = setup();
        const onItems = vi.fn();
        const meal = () => <InForm initial={[asking('kabocha', 'Kabocha')]} onItems={onItems} />;
        const { rerender } = render(meal());
        voiceAs({ phase: 'analysing' });
        fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['img'], 'jar.jpg', { type: 'image/jpeg' })] } });
        act(() => vi.advanceTimersByTime(700));
        expect(screen.queryByRole('img')).not.toBeInTheDocument();

        voiceAs({ phase: 'error', error: 'connection', canResend: true });
        rerender(meal());
        expect(screen.getByRole('img', { name: 'Photo 1' })).toBeInTheDocument();
        almostAfterSlideUp();
        await expect(user.click(chip2())).rejects.toThrow(refused);
        over();
        await user.click(chip2());
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'kabocha', quantity: 2 })]);
      });

      // A panel opening from nothing opens below the pills, which stay put: nothing moved under the
      // finger, and its Cancel must work at once (a photo picked by mistake is already on its way).
      it('should not hold the meal when a pick opens the busy panel', async () => {
        const user = setup();
        const onItems = vi.fn();
        const meal = () => <InForm initial={[asking('kabocha', 'Kabocha')]} onItems={onItems} />;
        const { rerender } = render(meal());
        voiceAs({ phase: 'analysing' });
        fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['img'], 'jar.jpg', { type: 'image/jpeg' })] } });
        rerender(meal());
        expect(screen.getByText('Analysing…', { ignore: '[role="status"]' })).toBeInTheDocument();
        expect(area()).not.toHaveAttribute('data-settling');
        await user.click(chip2());
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'kabocha', quantity: 2 })]);
      });

      it('should not hold the meal when the text box opens, and hold it when it closes', async () => {
        const user = setup();
        const onItems = vi.fn();
        render(<InForm initial={[asking('kabocha', 'Kabocha')]} onItems={onItems} />);
        await user.click(screen.getByRole('button', { name: 'Describe' }));
        expect(area()).not.toHaveAttribute('data-settling');
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        almostAfterSlideUp();
        await expect(user.click(chip2())).rejects.toThrow(refused);
        over();
        await user.click(chip2());
        expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ foodId: 'kabocha', quantity: 2 })]);
      });
    });
  });

  // A chip of another row is not this field's: the field is left first and records its amount,
  // whichever order the browser runs the tap in.
  describe('an amount typed in one row, then a chip of another', () => {
    const ask = (foodId: string, name: string): MealItem => ({ foodId, name, quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' });
    const riceChip = () => within(screen.getByRole('group', { name: 'Rice Served' })).getByRole('button', { name: '2' });

    it.each([
      ['on an iPhone', (chip: HTMLElement) => Promise.resolve(webkitTap(chip))],
      ['in Chrome', (chip: HTMLElement) => userEvent.setup().click(chip)],
    ])('should record both %s', async (_browser, tap) => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      render(<KeptMeal initial={[ask('kabocha', 'Kabocha'), ask('rice', 'Rice')]} onItems={onItems} />);
      await user.type(kabochaField(), '3');
      await tap(riceChip());
      expect(onItems.mock.lastCall![0]).toEqual([
        expect.objectContaining({ foodId: 'kabocha', quantity: 3 }),
        expect.objectContaining({ foodId: 'rice', quantity: 2 }),
      ]);
      expect(isUnanswered(onItems.mock.lastCall![0][0])).toBe(false);
    });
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
    expect(screen.queryByRole('group', { name: 'Kabocha Served' })).not.toBeInTheDocument();
  });

  it('should set a typed row\'s unit from the picker and what she ate in one tap', async () => {
    const user = userEvent.setup();
    const onItemsChange = vi.fn();
    const items = [{ foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' }] as MealItem[];
    render(<MealFields {...base} items={items} onItemsChange={onItemsChange} />);
    await user.click(screen.getByRole('button', { name: /edit kabocha/i }));
    await user.click(within(screen.getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'g' }));
    expect(onItemsChange).toHaveBeenLastCalledWith([{ ...items[0], unit: 'g', quantity: 0, amountOpen: true }]);
    const ate = screen.getByRole('group', { name: 'She ate' });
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
    const half = () => within(screen.getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'Half' });
    expect(half()).toHaveAttribute('aria-pressed', 'true');
    await user.click(half());
    expect(half()).toHaveAttribute('aria-pressed', 'true');
    for (const [items] of onItems.mock.calls) expect(items[0].acceptance).toBe('half');
  });

  it('should keep per-item detail collapsed until the row is tapped', async () => {
    const user = userEvent.setup();
    const items = [
      { foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' },
    ] as MealItem[];
    render(<MealFields {...base} items={items} />);
    expect(screen.queryByRole('group', { name: 'She ate' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /edit kabocha/i }));
    expect(screen.getByRole('group', { name: 'She ate' })).toBeInTheDocument();
  });

  // The amount is what was served, what she ate is said under it: a parent who enters what she ate
  // and then taps Most would count three quarters of it.
  it('should label the amount as served, then ask what she ate', async () => {
    const user = userEvent.setup();
    render(<MealFields {...base} items={[{ foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' }]} />);
    await user.click(screen.getByRole('button', { name: 'Edit Kabocha' }));
    const served = screen.getByText('Served');
    // Heard as seen: the food, then « Served ».
    const picker = screen.getByRole('group', { name: 'Kabocha Served' });
    const ate = screen.getByRole('group', { name: 'She ate' });
    expect(served.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(picker.compareDocumentPosition(ate) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(ate).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Most', 'Half', 'A taste', 'Refused']);
    expect(screen.queryByText('Acceptance')).not.toBeInTheDocument();
  });

  it('should render a question with no place yet under the food rows', async () => {
    const user = userEvent.setup();
    const onAnswerQuestion = vi.fn();
    const items = [{ foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp' }] as MealItem[];
    render(
      <MealFields {...base} items={items} questions={[someCarrot]} onAnswerQuestion={onAnswerQuestion} />,
    );

    const row = screen.getByRole('button', { name: /edit rice/i });
    const question = screen.getByRole('group', { name: CARROT_LINE });
    const reactionToggle = screen.getByRole('button', { name: /log a reaction/i });
    // Rows, then the open questions, then the reaction block.
    expect(row.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(question.compareDocumentPosition(reactionToggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(within(question).getByRole('button', { name: 'Carrot, raw' }));
    expect(onAnswerQuestion).toHaveBeenCalledWith('q-carrot', { type: 'food', choice: someCarrot.pick!.choices[1] });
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
    // The rows: a question's food is still a choice, so not taken.
    expect(context.existingFoodIds).toEqual(['rice', 'kabocha']);
    expect(context.allowSlotTime).toBe(false);
    expect(context.formDay).toBe('2026-11-30');
    expect(context.formTime).toBe('19:15');
    expect(sent).toBe(foods);
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeDisabled();
  });

  // A draft's questions often land below the fold, and Save only says how many are left.
  describe('when a draft lands', () => {
    let scrolls: { calls: ScrollCall[]; restore: () => void };
    let reducedMotion = false;
    const area = () => document.querySelector(`.${styles.scrollArea}`);
    /**
     * As the form holds them (see EventModal's handleVoiceDraft): a draft's rows and questions take
     * their places, a settled food's question becomes its row asking how much, and they join the
     * meal, in the form's scroll area.
     */
    function DictatedMeal({ initial = [] }: { initial?: VoiceQuestion[] }) {
      const [items, setItems] = useState<MealItem[]>([]);
      const [questions, setQuestions] = useState<VoiceQuestion[]>(initial);
      const nextSeq = useRef(0);
      return (
        <div className={styles.scrollArea}>
          <MealFields
            {...base} items={items} onItemsChange={setItems} questions={questions}
            onVoiceDraft={(draft) => {
              const placed = placeDraft(draft, nextSeq.current);
              nextSeq.current = placed.next;
              const { rows, picks } = splitAsked(placed.questions);
              setItems((now) => rows.reduce(joinLine, [...now, ...placed.ready]));
              setQuestions((now) => [...now, ...picks]);
            }}
          />
        </div>
      );
    }
    const land = (draft: Partial<VoiceDraft>) =>
      act(() => mockUseVoiceMeal.mock.lastCall![0].onDraft({ transcript: '', ready: [], questions: [], hints: [], ...draft }));

    beforeEach(() => {
      scrolls = watchScrolls();
      reducedMotion = false;
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: reducedMotion && query === '(prefers-reduced-motion: reduce)' }));
    });

    afterEach(() => {
      scrolls.restore();
      vi.unstubAllGlobals();
    });

    it('should bring its first question into view, at once, scrolling the form alone', () => {
      render(<DictatedMeal />);
      land({ questions: [egg, { ...egg, id: 'q-egg-2' }] });
      expect(scrolls.calls).toEqual([{
        target: screen.getAllByRole('group', { name: "« de l'œuf » — which one?" })[0], area: area(), options: expect.objectContaining({ behavior: 'auto' }),
      }]);
    });

    // What still asks is what lands to answer: a row asking how much is brought into view as a question is.
    it('should bring a dictated row still asking how much into view', () => {
      render(<DictatedMeal />);
      land({ ready: [{ foodId: 'carrot', name: 'Carrot', quantity: 0, unit: 'tsp', acceptance: 'all', amountOpen: true, heard: 'un peu de carotte' }] });
      expect(scrolls.calls.map((c) => c.target)).toEqual([screen.getByRole('group', { name: 'Carrot, how much?' })]);
    });

    it('should bring the row a settled food\'s question became into view, asking how much', () => {
      render(<DictatedMeal />);
      land({ questions: [{ id: 'q-kabocha', heard: 'de la kabocha', amountOpen: true, food: { foodId: 'kabocha', name: 'Kabocha', label: 'Kabocha' } }] });
      expect(screen.queryByRole('group', { name: /which one\?$/ })).not.toBeInTheDocument();
      expect(scrolls.calls.map((c) => c.target)).toEqual([screen.getByRole('group', { name: 'Kabocha, how much?' })]);
    });

    it('should bring the first question of a second draft into view, not the one open above', () => {
      render(<DictatedMeal initial={[egg]} />);
      land({ questions: [{ ...egg, id: 'q-kabocha', heard: 'kabocha maison' }] });
      expect(scrolls.calls.map((c) => c.target)).toEqual([screen.getByRole('group', { name: '« kabocha maison » — which one?' })]);
    });

    it('should bring nothing into view for rows that ask nothing, nor when nothing landed', () => {
      render(<DictatedMeal initial={[egg]} />);
      expect(scrolls.calls).toEqual([]);
      land({ ready: [{ foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp', acceptance: 'all' }] });
      expect(scrolls.calls).toEqual([]);
    });

    it('should jump without animation when the parent asks for reduced motion', () => {
      reducedMotion = true;
      render(<DictatedMeal />);
      land({ questions: [egg] });
      expect(scrolls.calls[0].options).toMatchObject({ behavior: 'auto' });
    });
  });

  // One text field at a time: the empty Foods input under the text box read as a second box to fill.
  describe('the Foods field while the meal is described', () => {
    it('should hide the Foods input while the text box is open, and bring it back when it closes', async () => {
      const user = userEvent.setup();
      render(<MealFields {...base} />);
      await user.click(screen.getByRole('button', { name: 'Describe' }));
      expect(screen.getByLabelText('Describe the meal')).toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: 'Add food' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByRole('combobox', { name: 'Add food' })).toBeInTheDocument();
    });

    it('should keep a food half typed in the Foods input across the text box', async () => {
      const user = userEvent.setup();
      render(<MealFields {...base} />);
      await user.type(screen.getByRole('combobox', { name: 'Add food' }), 'kab');
      await user.click(screen.getByRole('button', { name: 'Describe' }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByRole('combobox', { name: 'Add food' })).toHaveValue('kab');
    });

    it('should bring the Foods input back once the description is sent', async () => {
      const user = userEvent.setup();
      render(<MealFields {...base} />);
      await user.click(screen.getByRole('button', { name: 'Describe' }));
      await user.type(screen.getByLabelText('Describe the meal'), 'du riz');
      await user.click(screen.getByRole('button', { name: 'Analyse' }));
      expect(screen.getByRole('combobox', { name: 'Add food' })).toBeInTheDocument();
    });

    // The three pills take the Foods row alone: with the label beside them they did not fit at 342 px.
    // The input says what it is for itself.
    it('should leave the Foods row to Describe, Photo and Dictate', () => {
      render(<MealFields {...base} />);
      expect(screen.queryByText('Foods')).not.toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Add food' })).toHaveAttribute('placeholder', 'Search or add a food');
    });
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

    it('should show one picker, then what she ate, when a row still asking is opened', () => {
      render(<MealFields {...base} items={[openKabocha]} />);
      fireEvent.click(screen.getByRole('button', { name: 'Edit Kabocha' }));
      const picker = screen.getByRole('group', { name: 'Kabocha Served' });
      expect(screen.getAllByRole('group', { name: 'Kabocha Served' })).toHaveLength(1);
      expect(picker.compareDocumentPosition(screen.getByRole('group', { name: 'She ate' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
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

    it('should spread what she ate across its row: its five answers are thumb targets', () => {
      render(<MealFields {...base} items={[rice]} />);
      fireEvent.click(screen.getByRole('button', { name: 'Edit Rice' }));
      const all = within(screen.getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'All' });
      expect(all.parentElement?.className).toContain('fill');
    });
  });

  // A food never closes under the thumb: an amount, Not sure, a unit or what she ate keeps its row open.
  describe('the open row', () => {
    const toggle = (name: string) => screen.getByRole('button', { name: `Edit ${name}` });
    const acceptanceOf = (name: string) => within(toggle(name).parentElement!).queryByRole('group', { name: 'She ate' });
    const pick = async (user: ReturnType<typeof userEvent.setup>, query: string, option: RegExp) => {
      await user.type(screen.getByRole('combobox'), query);
      await user.click(await screen.findByRole('option', { name: option }));
    };

    // An answer changes the header's summary (« amount not known · Ate it all » to « 1 tsp · Ate it
    // all »). On two lines, then one, the header shrank inside the hold, and the second tap of a double
    // tap on « 1 » landed on « 5 » (320 px, 130 % text). One line each, cut short: the header keeps its height.
    it('should keep each line of its header to one line, as the real stylesheet draws it', () => {
      const sheet = document.createElement('style');
      sheet.textContent = stylesheet;
      document.head.append(sheet);
      const chicken: MealItem = {
        foodId: 'chicken-mince-cooked', name: 'Chicken mince', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true, partOf: { key: 'jar', name: 'Jar' },
      };
      render(<MealFields {...base} items={[chicken]} />);
      const header = toggle('Chicken mince');
      for (const line of [within(header).getByText('amount not known · Ate it all'), within(header).getByText('part of Jar')]) {
        expect(getComputedStyle(line)).toMatchObject({ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' });
      }
      sheet.remove();
    });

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
      await user.click(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: '2' }));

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
      await user.click(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: answer }));
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'true');
      expect(acceptanceOf('Kabocha')).toBeInTheDocument();
    });

    it('should close when its header is tapped', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[]} onItems={vi.fn()} />);
      await pick(user, 'kab', /^Kabocha/);
      await user.click(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: '2' }));
      await user.click(toggle('Kabocha'));
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'false');
      expect(acceptanceOf('Kabocha')).not.toBeInTheDocument();
    });

    // An answer never moves a card under the thumb: a row closing above would lift every card below it.
    it('should leave an answered row above open when a lower one is answered', async () => {
      const user = userEvent.setup();
      const ask = (foodId: string, name: string): MealItem => ({ foodId, name, quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' });
      render(<KeptMeal initial={[ask('kabocha', 'Kabocha'), ask('rice', 'Rice')]} onItems={vi.fn()} />);
      await user.click(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: '2' }));
      await user.click(within(screen.getByRole('group', { name: 'Rice Served' })).getByRole('button', { name: '3' }));
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'true');
      expect(acceptanceOf('Kabocha')).toBeInTheDocument();
      expect(toggle('Rice')).toHaveAttribute('aria-expanded', 'true');
    });

    it('should leave a row opened by its header open when another row is answered', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[{ foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' }, openKabocha]} onItems={vi.fn()} />);
      await user.click(toggle('Natto'));
      await user.click(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: '2' }));
      expect(toggle('Natto')).toHaveAttribute('aria-expanded', 'true');
      expect(acceptanceOf('Natto')).toBeInTheDocument();
    });

    // On an iPhone the field typed in is left before the tap lands, and records its amount: the card
    // tapped must still be there when the tap does.
    it.each([
      ['above', (natto: MealItem) => [openKabocha, natto]],
      ['below', (natto: MealItem) => [natto, openKabocha]],
    ])('should record Most tapped on an open row right after an amount typed in a row %s it', async (_where, meal) => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      const natto: MealItem = { foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp', acceptance: 'all' };
      render(<KeptMeal initial={meal(natto)} onItems={onItems} />);
      await user.click(toggle('Natto'));
      await user.type(kabochaField(), '3');
      webkitTap(within(acceptanceOf('Natto')!).getByRole('button', { name: 'Most' }));

      const saved = onItems.mock.lastCall![0] as MealItem[];
      expect(saved.find((row) => row.foodId === 'natto')).toMatchObject({ acceptance: 'most' });
      expect(saved.find((row) => row.foodId === 'kabocha')).toMatchObject({ quantity: 3 });
    });

    it('should never close another row when a header is tapped', async () => {
      const user = userEvent.setup();
      const settled = (foodId: string, name: string): MealItem => ({ foodId, name, quantity: 1, unit: 'tsp' });
      render(<KeptMeal initial={[settled('natto', 'Natto'), settled('kabocha', 'Kabocha')]} onItems={vi.fn()} />);
      await user.click(toggle('Natto'));
      await user.click(toggle('Kabocha'));
      expect(toggle('Natto')).toHaveAttribute('aria-expanded', 'true');
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'true');
    });

    it('should keep the open row open when another food is removed', async () => {
      const user = userEvent.setup();
      const settled = (foodId: string, name: string): MealItem => ({ foodId, name, quantity: 1, unit: 'tsp' });
      render(<KeptMeal initial={[settled('natto', 'Natto'), settled('kabocha', 'Kabocha')]} onItems={vi.fn()} />);
      await user.click(toggle('Natto'));
      await user.click(toggle('Kabocha'));
      await user.click(screen.getByRole('button', { name: 'Remove Kabocha' }));
      expect(toggle('Natto')).toHaveAttribute('aria-expanded', 'true');
    });

    // The thumb is on the list when a food is picked: the rows it left are done with.
    it('should close when another food is added', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[{ foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' }]} onItems={vi.fn()} />);
      await user.click(toggle('Natto'));
      await pick(user, 'kab', /^Kabocha/);
      expect(toggle('Natto')).toHaveAttribute('aria-expanded', 'false');
      expect(acceptanceOf('Natto')).not.toBeInTheDocument();
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'true');
    });

    it('should open a food taken from the suggestions with Enter', async () => {
      const user = userEvent.setup();
      render(<KeptMeal initial={[]} onItems={vi.fn()} />);
      await user.type(screen.getByRole('combobox'), 'kab{Enter}');
      expect(toggle('Kabocha')).toHaveAttribute('aria-expanded', 'true');
    });

    it('should open, not add, a food in the meal taken again with Enter', async () => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      render(<KeptMeal initial={[{ foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' }]} onItems={onItems} />);
      await user.type(screen.getByRole('combobox'), 'kab{Enter}');
      expect(onItems).not.toHaveBeenCalled();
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

    it('should answer the second row of a food held twice, not the first', async () => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      const twice: MealItem[] = [
        { foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' },
        { foodId: 'natto', name: 'Natto', quantity: 2, unit: 'tsp' },
      ];
      render(<KeptMeal initial={twice} onItems={onItems} />);
      await user.click(screen.getAllByRole('button', { name: 'Edit Natto' })[1]);
      await user.click(within(screen.getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'Most' }));
      expect(onItems).toHaveBeenLastCalledWith([twice[0], { ...twice[1], acceptance: 'most' }]);
    });

    // A food held twice is keyed by rank: removing the first renames the second, which stays open, and
    // the other row, never both, leaves the meal.
    it('should remove only the row tapped of a food held twice, the other one staying open', async () => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      const twice: MealItem[] = [
        { foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' },
        { foodId: 'natto', name: 'Natto', quantity: 2, unit: 'tsp' },
      ];
      render(<KeptMeal initial={twice} onItems={onItems} />);
      const [first, second] = screen.getAllByRole('button', { name: 'Edit Natto' });
      await user.click(second);
      await user.click(first);
      await user.click(screen.getAllByRole('button', { name: 'Remove Natto' })[0]);
      expect(onItems).toHaveBeenLastCalledWith([twice[1]]);
      expect(toggle('Natto')).toHaveAttribute('aria-expanded', 'true');
      expect(toggle('Natto')).toHaveTextContent('2 tsp');
    });

    // The row left takes the removed one's rank, never its field: leaving it would record the
    // removed row's amount on this one.
    it('should keep the other row\'s own amount in its field when one of a food held twice is removed', async () => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      const twice: MealItem[] = [
        { foodId: 'natto', name: 'Natto', quantity: 23, unit: 'g', acceptance: 'all' },
        { foodId: 'natto', name: 'Natto', quantity: 40, unit: 'g', acceptance: 'most' },
      ];
      render(<KeptMeal initial={twice} onItems={onItems} />);
      const [first, second] = screen.getAllByRole('button', { name: 'Edit Natto' });
      await user.click(first);
      await user.click(second);
      expect(screen.getAllByRole('textbox', { name: 'Amount' }).map((f) => (f as HTMLInputElement).value)).toEqual(['23', '40']);
      await user.click(screen.getAllByRole('button', { name: 'Remove Natto' })[0]);
      const field = screen.getByRole('textbox', { name: 'Amount' });
      expect(field).toHaveValue('40');
      await user.click(field);
      await user.click(document.body);
      expect(onItems).toHaveBeenLastCalledWith([twice[1]]);
    });

    // Its focus target, and where a waiting Save brings focus: named for what it asks.
    it('should name a row still asking for what it asks', () => {
      render(<MealFields {...base} items={[openKabocha]} />);
      const row = screen.getByRole('group', { name: 'Kabocha, how much?' });
      expect(row).toHaveAttribute('data-open');
      expect(row).toHaveAttribute('tabindex', '-1');
    });
  });

  // The opened card lands under the fold otherwise, and nothing says more of it exists.
  describe('a row opened out of view', () => {
    let scrolls: { calls: ScrollCall[]; restore: () => void };
    let reducedMotion = false;
    let touchScreen = false;
    const rowOf = (name: string) => screen.getByRole('button', { name: `Edit ${name}` }).parentElement;
    const area = () => document.querySelector(`.${styles.scrollArea}`);
    const pick = async (user: ReturnType<typeof userEvent.setup>, query: string, option: RegExp) => {
      await user.type(screen.getByRole('combobox'), query);
      await user.click(await screen.findByRole('option', { name: option }));
    };
    /** As in the form: the meal scrolls inside the modal's scroll area. */
    const renderInArea = (initial: MealItem[]) =>
      render(<div className={styles.scrollArea}><KeptMeal initial={initial} onItems={vi.fn()} /></div>);

    beforeEach(() => {
      scrolls = watchScrolls();
      reducedMotion = false;
      touchScreen = false;
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: (reducedMotion && query === '(prefers-reduced-motion: reduce)') || (touchScreen && query === '(pointer: coarse)'),
      }));
    });

    afterEach(() => {
      scrolls.restore();
      vi.unstubAllGlobals();
    });

    it('should bring a food into view as it is added, at once, scrolling the form alone', async () => {
      const user = userEvent.setup();
      renderInArea([]);
      expect(scrolls.calls).toEqual([]);
      await pick(user, 'kab', /^Kabocha/);
      expect(scrolls.calls).toHaveLength(1);
      expect(scrolls.calls[0]).toEqual({ target: rowOf('Kabocha'), area: area(), options: expect.objectContaining({ behavior: 'auto' }) });
    });

    it('should jump rather than glide when the system asks for less motion', async () => {
      reducedMotion = true;
      const user = userEvent.setup();
      renderInArea([]);
      await pick(user, 'kab', /^Kabocha/);
      expect(scrolls.calls[0].options).toMatchObject({ behavior: 'auto' });
    });

    it('should bring a row into view when its header opens it, never when it closes', async () => {
      const user = userEvent.setup();
      renderInArea([{ foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' }]);
      await user.click(screen.getByRole('button', { name: 'Edit Natto' }));
      expect(scrolls.calls.map((c) => c.target)).toEqual([rowOf('Natto')]);
      await user.click(screen.getByRole('button', { name: 'Edit Natto' }));
      expect(scrolls.calls).toHaveLength(1);
    });

    it('should bring the open food into view again when it is picked again', async () => {
      const user = userEvent.setup();
      renderInArea([]);
      await pick(user, 'kab', /^Kabocha/);
      await pick(user, 'kab', /^Kabocha/);
      expect(scrolls.calls.map((c) => c.target)).toEqual([rowOf('Kabocha'), rowOf('Kabocha')]);
    });

    // Its panel shows while it asks, so it reads as open, and its header has nothing to close.
    it('should read as open while it asks, and do nothing when its header is tapped', async () => {
      const user = userEvent.setup();
      renderInArea([openKabocha]);
      expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toHaveAttribute('aria-expanded', 'true');
      await user.click(screen.getByRole('button', { name: 'Edit Kabocha' }));
      expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('group', { name: 'Kabocha Served' })).toBeInTheDocument();
      expect(scrolls.calls).toEqual([]);
      // Answered, it stays open: the header tapped meanwhile had changed nothing.
      await user.click(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: '2' }));
      expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toHaveAttribute('aria-expanded', 'true');
    });

    // Already in view, a scroll would show nothing: the ring shows where the pick went.
    it('should ring a food already in the meal when it is picked again, never one just added', async () => {
      const user = userEvent.setup();
      renderInArea([{ foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' }]);
      await pick(user, 'kab', /^Kabocha/);
      expect(rowOf('Kabocha')).not.toHaveAttribute('data-pulse');
      await user.type(screen.getByRole('combobox'), 'natto');
      await user.click(await screen.findByRole('option', { name: /^Natto/ }));
      expect(rowOf('Natto')).toHaveAttribute('data-pulse');
    });

    // The parent's thumb is on the card: an answer moves nothing.
    it('should not scroll the open row again when it is answered', async () => {
      const user = userEvent.setup();
      renderInArea([]);
      await pick(user, 'kab', /^Kabocha/);
      await user.click(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: '2' }));
      await user.click(within(screen.getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'Most' }));
      expect(scrolls.calls).toHaveLength(1);
    });

    it('should not scroll to a row still asking when it is answered', async () => {
      const user = userEvent.setup();
      renderInArea([{ foodId: 'natto', name: 'Natto', quantity: 1, unit: 'tsp' }, openKabocha]);
      await user.click(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: '2' }));
      await user.type(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('textbox', { name: 'Amount' }), '3');
      await user.click(screen.getByRole('button', { name: 'Log a reaction' }));
      expect(scrolls.calls).toEqual([]);
    });

    describe('focus after a pick', () => {
      // Focus leaves the field for what opened, which drops a phone's keyboard off it; never scrolled by
      // the browser (preventScroll), only by the form's own scroll.
      it('should take focus to a food tapped in the list, named for what it asks', async () => {
        const user = userEvent.setup();
        renderInArea([]);
        await pick(user, 'kab', /^Kabocha/);
        const row = screen.getByRole('group', { name: 'Kabocha, how much?' });
        expect(row).toHaveFocus();
        expect(scrolls.calls.map((c) => c.target)).toEqual([row]);
      });

      it('should take focus to the header of a settled food tapped again in the list', async () => {
        const user = userEvent.setup();
        renderInArea([{ foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' }]);
        await pick(user, 'kab', /^Kabocha/);
        expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toHaveFocus();
      });

      it('should keep the field for the next food when one is taken with Enter at a keyboard', async () => {
        const user = userEvent.setup();
        renderInArea([]);
        await user.type(screen.getByRole('combobox'), 'kab{Enter}');
        expect(screen.getByRole('combobox')).toHaveFocus();
        expect(scrolls.calls.map((c) => c.target)).toEqual([rowOf('Kabocha')]);
      });

      it('should take focus to a food taken with the return key of a phone', async () => {
        touchScreen = true;
        const user = userEvent.setup();
        renderInArea([]);
        await user.type(screen.getByRole('combobox'), 'kab{Enter}');
        expect(screen.getByRole('group', { name: 'Kabocha, how much?' })).toHaveFocus();
      });
    });

    // A food is in the meal once, whichever way it came: a typed row beside a photo's line or a
    // dictation's question would count it twice.
    describe('a food picked that is in the meal elsewhere', () => {
      const photoKabocha: MealItem = {
        foodId: 'kabocha', name: 'Kabocha', quantity: 30, unit: 'g', acceptance: 'all', scale: { one: 30, steps: 'fraction', estimated: true },
      };

      it('should go to its photo line, never add it again', async () => {
        const user = userEvent.setup();
        const onItems = vi.fn();
        render(<div className={styles.scrollArea}><KeptMeal initial={[photoKabocha]} onItems={onItems} /></div>);
        await pick(user, 'kab', /^Kabocha/);
        expect(onItems).not.toHaveBeenCalled();
        const line = screen.getByRole('group', { name: 'Kabocha' });
        expect(line).toHaveFocus();
        expect(scrolls.calls.map((c) => c.target)).toEqual([line]);
        expect(line).toHaveAttribute('data-pulse');
      });

      // A pouch's carrot and a carrot eaten alone are two things.
      it('should add a food that is only inside a pack', async () => {
        const user = userEvent.setup();
        const onItems = vi.fn();
        const pouch: MealItem = {
          foodId: 'carrot', name: 'Carrot', quantity: 20, unit: 'g', acceptance: 'all',
          scale: { one: 20, steps: 'fraction', estimated: true, pack: { key: 'pouch', name: 'Veggie pouch', grams: 70, guessed: false } },
        };
        render(<KeptMeal initial={[pouch]} onItems={onItems} />);
        await pick(user, 'carr', /^Carrot, boiled/);
        expect(onItems).toHaveBeenCalledWith([pouch, expect.objectContaining({ foodId: 'carrot', amountOpen: true })]);
      });

      // Picked by hand, the jar's chicken is chicken eaten on its own: a row of its own, asking how
      // much, beside the jar's, which stays the jar's and follows it alone.
      it('should add a pack\'s food picked by hand as a row of its own, beside the pack\'s', async () => {
        const user = userEvent.setup();
        const onItems = vi.fn();
        const chicken: MealItem = {
          foodId: 'chicken-mince-cooked', name: 'Chicken mince, cooked', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true,
          heard: '鶏肉', partOf: { key: 'jar', name: 'Jar' },
        };
        render(<div className={styles.scrollArea}><KeptMeal initial={[chicken]} onItems={onItems} /></div>);
        await pick(user, 'mince', /^Chicken mince/);
        const [jars, own] = onItems.mock.lastCall![0] as MealItem[];
        expect(jars).toBe(chicken);
        expect(own).toMatchObject({ foodId: 'chicken-mince-cooked', amountOpen: true });
        expect(own).not.toHaveProperty('partOf');
      });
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

    // « des galettes de riz », counted by the model: a rice cake is never poured, nor a drink counted.
    it('should offer a new food only the units that fit how the model said it is given', () => {
      const { unmount } = render(<MealFields {...base} items={[{ foodId: 'rice-cakes', name: 'Rice cakes', quantity: 2, unit: 'piece', foodUnit: 'piece' }]} />);
      expect(unitOptions('Rice cakes')).toEqual(['tsp', 'g', 'pieces']);
      unmount();
      render(<MealFields {...base} items={[{ foodId: 'oat-drink', name: 'Oat drink', quantity: 50, unit: 'ml', foodUnit: 'ml' }]} />);
      expect(unitOptions('Oat drink')).toEqual(['tsp', 'g', 'ml']);
    });

    // How a food is given is said on its own row: never carried to another row still asking it
    // (coverage lost with VoiceQuestionList, audit CL3).
    it('should not carry a unit chosen on one asking row over to another', async () => {
      const user = userEvent.setup();
      const biscuits = { foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Oat biscuits' };
      const asked: VoiceQuestion[] = [
        { id: 'q-a', heard: 'des biscuits', food: biscuits, amountOpen: true, seq: 0 },
        { id: 'q-b', heard: 'du pain', food: { ...biscuits, foodId: 'bread', name: 'Bread', label: 'Bread' }, amountOpen: true, seq: 1 },
      ];
      render(<KeptMeal initial={splitAsked(asked).rows} onItems={vi.fn()} mealFoods={[]} />);
      const row = (name: RegExp) => within(screen.getByRole('group', { name }));
      await user.click(row(/^Oat biscuits,.* how much\?$/).getByRole('button', { name: 'Pieces' }));
      expect(row(/^Oat biscuits,.* how much\?$/).queryByRole('button', { name: 'Pieces' })).not.toBeInTheDocument();
      expect(row(/^Bread,.* how much\?$/).getByRole('button', { name: 'Pieces' })).toBeInTheDocument();
      expect(row(/^Bread,.* how much\?$/).getByRole('button', { name: 'Spoons' })).toBeInTheDocument();
    });

    // A unit picked dropped what the model said: the switch changed under the thumb, « biscuits »
    // turning into « ml », offered for a food the model counts, and picked back the noun was lost.
    it('should keep the same segments before and after a unit is picked, the model\'s noun kept', async () => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      const BISCUIT = { one: 'biscuit', other: 'biscuits' };
      const biscuits: MealItem = {
        foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'piece', amountOpen: true, acceptance: 'all',
        heard: 'des biscuits', foodUnit: 'piece', pieceName: BISCUIT,
      };
      render(<KeptMeal initial={[biscuits]} onItems={onItems} mealFoods={[]} />);
      const units = () => within(within(screen.getByRole('group', { name: 'Oat biscuits Served' })).getByRole('group', { name: 'Unit' }));
      const segments = () => units().getAllByRole('button').map((b) => b.textContent);
      expect(segments()).toEqual(['tsp', 'g', 'biscuits']);
      await user.click(units().getByRole('button', { name: 'tsp' }));
      expect(segments()).toEqual(['tsp', 'g', 'biscuits']);
      await user.click(units().getByRole('button', { name: 'biscuits' }));
      expect(segments()).toEqual(['tsp', 'g', 'biscuits']);
      expect(onItems).toHaveBeenLastCalledWith([expect.objectContaining({ unit: 'piece', foodUnit: 'piece', pieceName: BISCUIT })]);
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
  // A pick's food becomes its row where the question stood, the meal's one amount UI: the variants
  // stay on it, so a wrong one is swapped there, and the words heard say what it was picked for.
  describe('a row a question became', () => {
    const [yolk, whole] = egg.pick!.choices;
    const eggRow = (over: Partial<MealItem> = {}): MealItem => ({
      foodId: 'egg-yolk', name: 'Egg yolk (boiled)', quantity: 0, unit: 'piece', acceptance: 'all', amountOpen: true,
      heard: "de l'œuf", choices: [yolk, whole], seq: 0, ...over,
    });
    const answered = (): MealItem => {
      const row = eggRow({ quantity: 0.5, acceptance: 'half' });
      delete row.amountOpen;
      return row;
    };
    const variants = () => within(screen.getByRole('group', { name: 'Which one' }));

    // An egg on a plate was seen in the photo, never heard: its row says so, as its question did.
    it('should say where its words came from', () => {
      render(<MealFields {...base} items={[eggRow({ heard: 'たまご', heardIn: 'photo' })]} />);
      expect(screen.getByRole('group', { name: 'Egg yolk (boiled), how much?' })).toHaveTextContent('in the photo « たまご »');
    });

    // Typed with « Describe », never heard: its row says so, as its question did.
    it('should say its words were typed', () => {
      render(<MealFields {...base} items={[eggRow({ heard: 'たまご', heardIn: 'typed' })]} />);
      expect(screen.getByRole('group', { name: 'Egg yolk (boiled), how much?' })).toHaveTextContent('typed « たまご »');
    });

    it('should say the words heard and offer its variants, the one picked pressed', () => {
      render(<MealFields {...base} items={[eggRow()]} />);
      const row = screen.getByRole('group', { name: 'Egg yolk (boiled), how much?' });
      expect(row).toHaveTextContent("heard « de l'œuf »");
      expect(within(row).getByRole('group', { name: 'Which one' })).toBeInTheDocument();
      expect(variants().getByRole('button', { name: 'Egg yolk' })).toHaveAttribute('aria-pressed', 'true');
      expect(variants().getByRole('button', { name: 'Whole egg' })).toHaveAttribute('aria-pressed', 'false');
    });

    // Not in the family's list, a name the model wrote: said in the header before the amount is
    // tapped, which confirms it (it is created on Save).
    it('should say a dictated food is not in the family\'s list, by its name', () => {
      const cakes: MealItem = { foodId: 'rice-cakes', name: 'Rice cakes', quantity: 0, unit: 'piece', acceptance: 'all', amountOpen: true, heard: 'des galettes de riz' };
      render(<MealFields {...base} items={[cakes]} />);
      const row = screen.getByRole('group', { name: 'Rice cakes, not in your list, how much?' });
      expect(within(row).getByRole('button', { name: 'Edit Rice cakes' })).toHaveTextContent(/^Rice cakes\s*· not in your list/);
    });

    // A note of its own beside the name, it wrapped whole at 320 px with 130 % text, the dot leading
    // its line. One run of text with the name, the dot held between no-break spaces: a line breaks
    // between words after it, never before it, nor right after it.
    it('should keep the dot of « not in your list » with the name, whatever wraps', () => {
      const cakes: MealItem = { foodId: 'rice-cakes', name: 'Rice cakes', quantity: 0, unit: 'piece', acceptance: 'all', amountOpen: true, heard: 'des galettes de riz' };
      render(<MealFields {...base} items={[cakes]} />);
      const header = screen.getByRole('button', { name: 'Edit Rice cakes' });
      const name = within(header).getByText('Rice cakes');
      const note = within(header).getByText(/not in your list/);
      expect(note.parentElement).toBe(name.parentElement);
      expect(name.parentElement!.textContent).toBe('Rice cakes\u00A0·\u00A0not in your list');
      expect(header).toHaveAccessibleDescription(/^not in your list /);
    });

    // The header is labelled by its name alone: what it says beside the name is told with it, first.
    describe('what its header tells a screen reader', () => {
      const header = (name: string) => screen.getByRole('button', { name: `Edit ${name}` });

      it('should tell a jar\'s food\'s pack and that its amount is not known, first', () => {
        const mince: MealItem = {
          foodId: 'chicken-mince-cooked', name: 'Chicken mince', quantity: 0, unit: 'tsp', acceptance: 'all',
          amountUnknown: true, partOf: { key: 'jar', name: 'Jar' }, heard: '鶏肉',
        };
        render(<MealFields {...base} items={[mince]} />);
        expect(header('Chicken mince')).toHaveAccessibleDescription(/^part of Jar amount not known · Ate it all/);
      });

      it('should tell a dictated food is not in the list, first', () => {
        const cakes: MealItem = { foodId: 'rice-cakes', name: 'Rice cakes', quantity: 0, unit: 'piece', acceptance: 'all', amountOpen: true, heard: 'des galettes de riz' };
        render(<MealFields {...base} items={[cakes]} />);
        expect(header('Rice cakes')).toHaveAccessibleDescription(/^not in your list how much\? · Ate it all/);
        // The card is already named for it: said once.
        expect(screen.getByRole('group', { name: 'Rice cakes, not in your list, how much?' })).not.toHaveAccessibleDescription(/not in your list/);
      });

      it('should tell a settled bar its amount and what she ate', () => {
        render(<MealFields {...base} items={[{ foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp', acceptance: 'most' }]} />);
        expect(header('Kabocha')).toHaveAccessibleDescription(/^2 tsp · Most of it/);
      });
    });

    it('should not call a food of the list or of the seed new', () => {
      render(<MealFields {...base} items={[eggRow(), { foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all', heard: 'kabocha' }]} />);
      expect(screen.getByRole('group', { name: 'Egg yolk (boiled), how much?' })).not.toHaveTextContent('not in your list');
      expect(screen.getByRole('group', { name: 'Kabocha, how much?' })).not.toHaveTextContent('not in your list');
    });

    // The food, then how much and what she ate, then the advice: the amount right under the food
    // picked, and the advice a swap changes below the variants, never moving them.
    it('should put the variants, then the amount and what she ate, then the advice, then Remove', () => {
      render(<MealFields {...base} items={[eggRow({ firstTry: true })]} />);
      const order = [
        screen.getByText("heard « de l'œuf »"),
        screen.getByRole('group', { name: 'Which one' }),
        screen.getByRole('group', { name: 'Egg yolk (boiled) Served' }),
        screen.getByRole('group', { name: 'She ate' }),
        screen.getByText('Best in the morning, alone, then wait 3 days.'),
        screen.getByRole('button', { name: 'Remove Egg yolk (boiled)' }),
      ];
      order.slice(1).forEach((next, i) => expect(order[i].compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
    });

    it('should offer no variants on a row typed in', () => {
      render(<MealFields {...base} items={[{ foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' }]} />);
      expect(screen.queryByRole('group', { name: 'Which one' })).not.toBeInTheDocument();
      expect(screen.getByRole('group', { name: 'Kabocha, how much?' })).not.toHaveTextContent('heard');
    });

    it('should swap the food in place on another variant, keeping what was said of it and the card open', async () => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      render(<KeptMeal initial={[answered()]} onItems={onItems} />);
      await user.click(screen.getByRole('button', { name: 'Edit Egg yolk (boiled)' }));
      const tapped = variants().getByRole('button', { name: 'Whole egg' });
      await user.click(tapped);
      expect(onItems).toHaveBeenLastCalledWith([{ ...answered(), foodId: 'egg-whole-boiled', name: 'Whole egg (boiled)' }]);
      expect(screen.getByRole('button', { name: 'Edit Whole egg (boiled)' })).toHaveAttribute('aria-expanded', 'true');
      expect(variants().getByRole('button', { name: 'Whole egg' })).toHaveAttribute('aria-pressed', 'true');
      expect(tapped).toHaveFocus();
    });

    // « Chicken thigh, skinless, boiled » wraps where « Chicken mince, cooked » did not: the header
    // grows, and would push the variants under the finger. The form scrolls them back where they were.
    it('should keep the variants where they were when the food swapped in changes the header', async () => {
      const user = userEvent.setup();
      function Swapping() {
        const [items, setItems] = useState<MealItem[]>([eggRow()]);
        return <div className={styles.scrollArea}><MealFields {...base} items={items} onItemsChange={setItems} /></div>;
      }
      render(<Swapping />);
      const area = document.querySelector<HTMLElement>(`.${styles.scrollArea}`)!;
      let scrollTop = 200;
      Object.defineProperty(area, 'scrollTop', { configurable: true, get: () => scrollTop, set: (v: number) => { scrollTop = v; } });
      let measured = 0;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const top = this.hasAttribute('data-variants') ? (measured++ === 0 ? 100 : 130) : 0;
        return { top, bottom: top + 50, height: 50, left: 0, right: 300, width: 300, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
      });
      await user.click(variants().getByRole('button', { name: 'Whole egg' }));
      expect(scrollTop).toBe(230);
      vi.restoreAllMocks();
    });

    // Dimmed alone, it reads as broken: it says why, on screen and with the button.
    it('should not offer a variant already in the meal as another row, and say why', () => {
      const typed: MealItem = { foodId: 'egg-whole-boiled', name: 'Whole egg (boiled)', quantity: 1, unit: 'piece', acceptance: 'all' };
      render(<MealFields {...base} items={[eggRow(), typed]} />);
      const whole = variants().getByRole('button', { name: 'Whole egg' });
      expect(whole).toBeDisabled();
      expect(variants().getByText('Whole egg: already in this meal')).toBeVisible();
      expect(whole).toHaveAccessibleDescription('Whole egg: already in this meal');
      expect(variants().getByRole('button', { name: 'Egg yolk' })).not.toHaveAccessibleDescription();
    });

    // A pouch's carrot and a carrot eaten alone are two things (see joinLine): a pack's food takes no variant.
    // Said by the parent while its jar is refused: theirs, never undone when the jar is eaten again.
    it('should make what she ate, tapped on a jar\'s food the jar refused, the parent\'s own', async () => {
      const user = userEvent.setup();
      const onItems = vi.fn();
      const refused: MealItem = {
        foodId: 'chicken-mince-cooked', name: 'Chicken mince, cooked', quantity: 0, unit: 'tsp', acceptance: 'refused', ownAcceptance: 'all',
        amountUnknown: true, partOf: { key: 'jar', name: 'Jar' },
      };
      render(<KeptMeal initial={[refused]} onItems={onItems} />);
      await user.click(screen.getByRole('button', { name: 'Edit Chicken mince, cooked' }));
      await user.click(within(screen.getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'Half' }));
      const [row] = onItems.mock.lastCall![0] as MealItem[];
      expect(row).toMatchObject({ acceptance: 'half', partOf: { key: 'jar', name: 'Jar' } });
      expect(row).not.toHaveProperty('ownAcceptance');
    });

    // A jar's egg and an egg eaten on its own are two rows (see lineKey): neither takes the other's variant.
    it('should offer a variant held elsewhere than where this row stands', async () => {
      const user = userEvent.setup();
      const jar = { key: 'jar', name: 'Jar' };
      const own: MealItem = { foodId: 'egg-whole-boiled', name: 'Whole egg (boiled)', quantity: 1, unit: 'piece', acceptance: 'all' };
      const inJar = (over: Partial<MealItem>): MealItem => ({ ...over, amountUnknown: true, partOf: jar } as MealItem);
      const { unmount } = render(<MealFields {...base} items={[inJar(eggRow({ amountOpen: undefined })), own]} />);
      await user.click(screen.getByRole('button', { name: 'Edit Egg yolk (boiled)' }));
      expect(variants().getByRole('button', { name: 'Whole egg' })).toBeEnabled();
      unmount();
      render(<MealFields {...base} items={[eggRow(), inJar({ ...own, quantity: 0, seq: 1 })]} />);
      expect(variants().getByRole('button', { name: 'Whole egg' })).toBeEnabled();
    });

    it('should not offer one held where it stands: in its own jar', async () => {
      const user = userEvent.setup();
      const jar = { key: 'jar', name: 'Jar' };
      const whole: MealItem = { foodId: 'egg-whole-boiled', name: 'Whole egg (boiled)', quantity: 0, unit: 'piece', acceptance: 'all', amountUnknown: true, partOf: jar, seq: 1 };
      render(<MealFields {...base} items={[eggRow({ amountOpen: undefined, amountUnknown: true, partOf: jar }), whole]} />);
      await user.click(screen.getByRole('button', { name: 'Edit Egg yolk (boiled)' }));
      expect(variants().getByRole('button', { name: 'Whole egg' })).toBeDisabled();
    });

    it('should still offer a variant that a pack holds', () => {
      const pouch: MealItem = {
        foodId: 'egg-whole-boiled', name: 'Whole egg (boiled)', quantity: 10, unit: 'g', acceptance: 'all',
        scale: { one: 10, steps: 'fraction', estimated: true, pack: { key: 'pouch', name: 'Pouch', grams: 70, guessed: false } },
      };
      render(<MealFields {...base} items={[eggRow(), pouch]} />);
      expect(variants().getByRole('button', { name: 'Whole egg' })).toBeEnabled();
    });

    // What the parent checks before a new product exists moves with its Add onto its row.
    it('should show a new product\'s label on its row, and describe the row by it', () => {
      const product: ProductLabel = { group: 'grain', allergens: ['apple'], nutrients: null, gramsPerPiece: null, issue: 'no-weight' };
      render(<MealFields {...base} items={[{ foodId: 'senbei-apple', name: 'Senbei, apple', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all', product }]} />);
      const row = screen.getByRole('group', { name: 'Senbei, apple, how much?' });
      expect(row).toHaveTextContent("The table gives no serving weight: it won't count in the nutrient charts.");
      expect(row).toHaveAccessibleDescription(expect.stringContaining('Label allergens: apple.'));
    });

    it('should show no label for a product already in the catalog', () => {
      const product: ProductLabel = { group: 'grain', allergens: ['apple'], nutrients: null, gramsPerPiece: null };
      const saved = { id: 'senbei-apple', name: 'Senbei, apple', group: 'grain', usageCount: 1 } as Food;
      render(<MealFields {...base} foods={[...foods, saved]} items={[{ foodId: 'senbei-apple', name: 'Senbei, apple', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all', product }]} />);
      expect(screen.getByRole('group', { name: 'Senbei, apple, how much?' })).not.toHaveTextContent('Label allergens');
    });
  });
});
