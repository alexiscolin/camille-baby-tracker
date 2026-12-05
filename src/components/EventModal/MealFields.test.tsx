import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { useVoiceMeal } from '../../hooks/useVoiceMeal';
import type { MealItem, Food } from '../../types/food';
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
  food: { foodId: 'carrot', name: 'Carrot', label: 'Carrot' },
  amountOpen: true,
};
const egg: VoiceQuestion = {
  id: 'q-egg',
  heard: "de l'œuf",
  amountOpen: true,
  pick: {
    kind: 'variant',
    choices: [
      { foodId: 'egg-yolk', name: 'Egg yolk (boiled)', label: 'Egg yolk' },
      { foodId: 'egg-whole-boiled', name: 'Whole egg (boiled)', label: 'Whole egg' },
    ],
  },
};

describe('MealFields', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

    // Removing Rice reindexes the list: slot 1 was Kabocha and is now Natto.
    // A panel left open would write Kabocha's quantity onto Natto.
    await user.click(screen.getByRole('button', { name: /remove Rice/i }));
    rerender(<MealFields {...props} items={onItemsChange.mock.calls[0][0]} />);

    expect(screen.queryByLabelText(/acceptance/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/quantity/i)).not.toBeInTheDocument();
  });

  it('should clamp a typed negative quantity to zero', async () => {
    const user = userEvent.setup();
    const items = [
      { foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' },
    ] as MealItem[];
    const onItemsChange = vi.fn();
    render(<MealFields {...base} items={items} onItemsChange={onItemsChange} />);
    await user.click(screen.getByRole('button', { name: /edit kabocha/i }));
    const input = await screen.findByLabelText(/quantity/i);
    fireEvent.change(input, { target: { value: '-5' } });
    expect(onItemsChange.mock.calls.at(-1)?.[0][0].quantity).toBe(0);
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
    const question = screen.getByRole('group', { name: '« un peu de carotte » · Carrot — how much?' });
    const reactionToggle = screen.getByRole('button', { name: /log a reaction/i });
    // Rows, then the open questions, then the reaction block.
    expect(row.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(question.compareDocumentPosition(reactionToggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(within(question).getByRole('button', { name: '2 tsp' }));
    expect(onAnswerQuestion).toHaveBeenCalledWith('q-carrot', { type: 'amount', quantity: 2 });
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
});
