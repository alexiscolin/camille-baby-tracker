import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Timestamp, increment } from 'firebase/firestore';
import { EventModal } from './EventModal';
import { VisibleEventTypesProvider } from './VisibleEventTypesProvider';
import type {
  FeedingEvent, PeeEvent, PoopEvent, MedicationEvent, MilestoneEvent,
} from '../types/events';
import type { Food, MealEvent, MealItem, Nutrients, ProductLabel } from '../types/food';
import type { useVoiceMeal } from '../hooks/useVoiceMeal';
import type { CatalogEntry, VoiceDraft, VoiceQuestion } from '../types/voice-meal';
import { FOOD_SEED } from '../data/food-seed';
import { buildCatalog } from '../utils/voice-meal-catalog';
import { toVoiceDraft } from '../utils/voice-meal-draft';
import { parsePhotoMealResponse, parseVoiceMealResponse } from '../utils/voice-meal-response';
import { watchScrolls, type ScrollCall } from '../../tests/scroll-watch';
import { webkitTap } from '../../tests/webkit-tap';

/**
 * Save waiting for an answer: blocked in look only. A plain, enabled button, never announced as
 * dimmed (a screen reader skips those), as a tap on it goes to the answer.
 */
function expectWaiting(save: HTMLElement) {
  expect(save).toHaveClass('saveBtnBlocked');
  expect(save).toBeEnabled();
  expect(save).not.toHaveAttribute('aria-disabled');
}

const mockFoods = vi.hoisted(() => ({ loading: false, list: [] as Food[], error: null as string | null }));
vi.mock('../hooks/useFoods', () => ({
  useFoods: () => ({ foods: mockFoods.list, loading: mockFoods.loading, fromCache: false, hasPendingWrites: false, error: mockFoods.error }),
}));

const mockUpsertFood = vi.fn();
const mockUpdateFood = vi.fn();
const mockUpdateOwnFields = vi.fn();
vi.mock('../services/food-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/food-catalog')>()),
  upsertFood: (...args: unknown[]) => mockUpsertFood(...args),
  updateFood: (...args: unknown[]) => mockUpdateFood(...args),
  updateOwnFields: (...args: unknown[]) => mockUpdateOwnFields(...args),
}));

type VoiceState = ReturnType<typeof useVoiceMeal>;
type VoiceArgs = Parameters<typeof useVoiceMeal>[0];

function voiceState(over: Partial<VoiceState> = {}): VoiceState {
  return {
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
    ...over,
  };
}

// No microphone, no model: a test plays the analysis by calling `onDraft` itself.
const mockUseVoiceMeal = vi.fn<(args: VoiceArgs) => VoiceState>(() => voiceState());
vi.mock('../hooks/useVoiceMeal', () => ({
  useVoiceMeal: (args: VoiceArgs) => mockUseVoiceMeal(args),
}));

const mockAddEvent = vi.fn();
const mockUpdateEvent = vi.fn();
const mockDeleteEvent = vi.fn();
const mockDeleteMeal = vi.fn();

vi.mock('../services/events', () => ({
  addEvent: (...args: unknown[]) => mockAddEvent(...args),
  updateEvent: (...args: unknown[]) => mockUpdateEvent(...args),
  deleteEvent: (...args: unknown[]) => mockDeleteEvent(...args),
  deleteMeal: (...args: unknown[]) => mockDeleteMeal(...args),
}));

function makePeeEvent(): PeeEvent {
  return {
    id: 'evt-1',
    babyId: 'baby-1',
    type: 'pee',
    timestamp: Timestamp.fromDate(new Date(2026, 3, 1, 10, 30)),
    createdBy: 'user-1',
    createdAt: Timestamp.fromDate(new Date()),
  };
}

function makeFeedingEvent(): FeedingEvent {
  return {
    id: 'evt-2',
    babyId: 'baby-1',
    type: 'feeding',
    feedingType: 'breast',
    leftCount: 0,
    rightCount: 1,
    durationMinutes: 15,
    infection: true,
    engorgement: false,
    timestamp: Timestamp.fromDate(new Date(2026, 3, 1, 9, 0)),
    createdBy: 'user-1',
    createdAt: Timestamp.fromDate(new Date()),
  };
}

function makePoopEvent(overrides?: Partial<PoopEvent>): PoopEvent {
  return {
    id: 'evt-4',
    babyId: 'baby-1',
    type: 'poop',
    timestamp: Timestamp.fromDate(new Date(2026, 3, 1, 11, 0)),
    createdBy: 'user-1',
    createdAt: Timestamp.fromDate(new Date()),
    ...overrides,
  };
}

function makeMedicationEvent(): MedicationEvent {
  return {
    id: 'evt-3',
    babyId: 'baby-1',
    type: 'medication',
    medicationName: 'Vitamin D',
    dose: '1 drop',
    timestamp: Timestamp.fromDate(new Date(2026, 3, 1, 8, 0)),
    createdBy: 'user-1',
    createdAt: Timestamp.fromDate(new Date()),
  };
}

const baseProps = {
  familyId: 'fam-1',
  babyId: 'baby-1',
  userId: 'user-1',
  onClose: vi.fn(),
};

describe('EventModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAddEvent.mockResolvedValue('new-id');
    mockUpdateEvent.mockResolvedValue(undefined);
    mockDeleteEvent.mockResolvedValue(undefined);
  });

  describe('add mode', () => {
    it('should show type selection grid in add mode', () => {
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      expect(screen.getByText('Add Event')).toBeInTheDocument();
      expect(screen.getByText('Feedings')).toBeInTheDocument();
      expect(screen.getByText('Pees')).toBeInTheDocument();
      expect(screen.getByText('Poops')).toBeInTheDocument();
      expect(screen.getByText('Meds')).toBeInTheDocument();
      expect(screen.getByText('Baths')).toBeInTheDocument();
    });

    it('should show form after selecting a type', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Pees'));
      expect(screen.getByText('Save')).toBeInTheDocument();
      expect(screen.getByLabelText(/time/i)).toBeInTheDocument();
    });

    it('should save a new bath event', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Baths'));
      await user.click(screen.getByText('Save'));

      expect(mockAddEvent).toHaveBeenCalledOnce();
      const savedData = mockAddEvent.mock.calls[0][1];
      expect(savedData.type).toBe('bath');
    });

    it('should save a new pee event', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Pees'));
      await user.click(screen.getByText('Save'));

      expect(mockAddEvent).toHaveBeenCalledOnce();
      expect(mockAddEvent.mock.calls[0][0]).toBe('fam-1');
    });
  });

  // « Add Event » and a « Meals » badge said less than the heading can: what is logged, which meal.
  describe('the title of a meal form', () => {
    it('should read « Log a meal » when adding one', () => {
      render(<EventModal {...baseProps} mode="add" date={new Date()} initialType="meal" />);
      expect(screen.getByRole('heading', { name: 'Log a meal' })).toBeInTheDocument();
    });

    it('should name the meal being edited, with no type badge', () => {
      render(<EventModal {...baseProps} mode="edit" event={makeMealEvent()} />);
      expect(screen.getByRole('heading', { name: 'Edit dinner' })).toBeInTheDocument();
      expect(screen.queryByText('Meals')).not.toBeInTheDocument();
    });

    it('should follow the meal picked while editing', async () => {
      const user = userEvent.setup();
      render(<EventModal {...baseProps} mode="edit" event={makeMealEvent()} />);
      await user.click(screen.getByRole('button', { name: 'Lunch' }));
      expect(screen.getByRole('heading', { name: 'Edit lunch' })).toBeInTheDocument();
    });

    it('should keep the type badge of any other entry being edited', () => {
      render(<EventModal {...baseProps} mode="edit" event={makeFeedingEvent()} />);
      expect(screen.getByRole('heading', { name: 'Edit Event' })).toBeInTheDocument();
      expect(screen.getByText('Feedings')).toBeInTheDocument();
    });
  });

  describe('edit mode', () => {
    it('should show pre-filled form in edit mode', () => {
      const event = makeFeedingEvent();
      render(
        <EventModal {...baseProps} mode="edit" event={event} />,
      );

      expect(screen.getByText('Edit Event')).toBeInTheDocument();
      expect(screen.getByText('Update')).toBeInTheDocument();
      expect(screen.getByDisplayValue('09:00')).toBeInTheDocument();
    });

    it('should pre-fill feeding fields', () => {
      const event = makeFeedingEvent();
      render(
        <EventModal {...baseProps} mode="edit" event={event} />,
      );

      // End time = start (09:00) + duration (15min) = 09:15
      expect(screen.getByDisplayValue('09:15')).toBeInTheDocument();
      expect(screen.getByLabelText(/infection/i)).toBeChecked();
      expect(screen.getByLabelText(/engorgement/i)).not.toBeChecked();
      // Right count should be 1 (from makeFeedingEvent)
      expect(screen.getByLabelText('Right count')).toHaveTextContent('1');
      expect(screen.getByLabelText('Left count')).toHaveTextContent('0');
    });

    it('should pre-fill medication fields', () => {
      const event = makeMedicationEvent();
      render(
        <EventModal {...baseProps} mode="edit" event={event} />,
      );

      expect(screen.getByDisplayValue('Vitamin D')).toBeInTheDocument();
      expect(screen.getByDisplayValue('1 drop')).toBeInTheDocument();
    });

    it('should call updateEvent on save', async () => {
      const user = userEvent.setup();
      const event = makePeeEvent();
      render(
        <EventModal {...baseProps} mode="edit" event={event} />,
      );

      await user.click(screen.getByText('Update'));

      expect(mockUpdateEvent).toHaveBeenCalledOnce();
      expect(mockUpdateEvent.mock.calls[0][0]).toBe('fam-1');
      expect(mockUpdateEvent.mock.calls[0][1]).toBe('evt-1');
    });

    it('should show delete confirmation when delete is clicked', async () => {
      const user = userEvent.setup();
      const event = makePeeEvent();
      render(
        <EventModal {...baseProps} mode="edit" event={event} />,
      );

      await user.click(screen.getByText('Delete'));
      expect(screen.getByText('Delete this event?')).toBeInTheDocument();
      expect(screen.getByText('Yes, delete')).toBeInTheDocument();
    });

    it('should call deleteEvent when confirmed', async () => {
      const user = userEvent.setup();
      const event = makePeeEvent();
      render(
        <EventModal {...baseProps} mode="edit" event={event} />,
      );

      await user.click(screen.getByText('Delete'));
      await user.click(screen.getByText('Yes, delete'));

      expect(mockDeleteEvent).toHaveBeenCalledWith('fam-1', 'evt-1');
      expect(mockDeleteMeal).not.toHaveBeenCalled();
    });

    it('should compute duration from start and end time when saving feeding', async () => {
      const user = userEvent.setup();
      const startDate = new Date(2026, 3, 1, 14, 0); // 14:00
      render(
        <EventModal {...baseProps} mode="add" date={startDate} />,
      );

      await user.click(screen.getByText('Feedings'));

      // Set end time to 14:25 → 25 min duration
      const endTimeInput = screen.getByLabelText(/end time/i);
      await user.clear(endTimeInput);
      await user.type(endTimeInput, '14:25');
      await user.click(screen.getByText('Save'));

      expect(mockAddEvent).toHaveBeenCalledOnce();
      const savedData = mockAddEvent.mock.calls[0][1];
      expect(savedData.durationMinutes).toBe(25);
    });

    it('should handle midnight crossing for end time', async () => {
      const user = userEvent.setup();
      const startDate = new Date(2026, 3, 1, 23, 50); // 23:50
      render(
        <EventModal {...baseProps} mode="add" date={startDate} />,
      );

      await user.click(screen.getByText('Feedings'));

      // Set end time to 00:10 → 20 min duration (crosses midnight)
      const endTimeInput = screen.getByLabelText(/end time/i);
      await user.clear(endTimeInput);
      await user.type(endTimeInput, '00:10');
      await user.click(screen.getByText('Save'));

      expect(mockAddEvent).toHaveBeenCalledOnce();
      const savedData = mockAddEvent.mock.calls[0][1];
      expect(savedData.durationMinutes).toBe(20);
    });

    it('should not save duration when end time is empty', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Feedings'));
      // Don't set end time — leave it empty
      await user.click(screen.getByText('Save'));

      expect(mockAddEvent).toHaveBeenCalledOnce();
      const savedData = mockAddEvent.mock.calls[0][1];
      expect(savedData.durationMinutes).toBeUndefined();
    });

    it('should cancel delete when cancel is clicked', async () => {
      const user = userEvent.setup();
      const event = makePeeEvent();
      render(
        <EventModal {...baseProps} mode="edit" event={event} />,
      );

      await user.click(screen.getByText('Delete'));
      await user.click(screen.getByText('Cancel'));

      expect(screen.queryByText('Delete this event?')).not.toBeInTheDocument();
      expect(mockDeleteEvent).not.toHaveBeenCalled();
    });
  });

  describe('validation', () => {
    it('should allow saving again after an invalid time error', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Pees'));

      // Clear time to trigger "Invalid time" validation
      const timeInput = screen.getByLabelText(/time/i);
      await user.clear(timeInput);
      await user.click(screen.getByText('Save'));

      expect(screen.getByText('Invalid time')).toBeInTheDocument();
      expect(mockAddEvent).not.toHaveBeenCalled();

      // Fix time and try again — this should NOT be blocked by stale saveInFlight
      const now = new Date();
      const validTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      await user.type(timeInput, validTime);
      await user.click(screen.getByText('Save'));

      expect(mockAddEvent).toHaveBeenCalledOnce();
    });

    it('should show error for time more than 24h in the future', async () => {
      const user = userEvent.setup();
      // Use a date far in the future
      const futureDate = new Date();
      futureDate.setDate(futureDate.getDate() + 2);

      render(
        <EventModal {...baseProps} mode="add" date={futureDate} />,
      );

      await user.click(screen.getByText('Pees'));
      await user.click(screen.getByText('Save'));

      expect(screen.getByText('Time cannot be more than 24 hours in the future')).toBeInTheDocument();
      expect(mockAddEvent).not.toHaveBeenCalled();
    });

    it('should require medication name and dose', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Meds'));

      // Save button should be disabled when name and dose are empty
      const saveBtn = screen.getByText('Save');
      expect(saveBtn).toBeDisabled();
    });

    it('should disable save when medication name is cleared in edit mode', async () => {
      const user = userEvent.setup();
      const event = makeMedicationEvent();
      render(
        <EventModal {...baseProps} mode="edit" event={event} />,
      );

      // Clear the medication name
      const nameInput = screen.getByDisplayValue('Vitamin D');
      await user.clear(nameInput);

      // Update button should be disabled
      expect(screen.getByText('Update')).toBeDisabled();
    });

    it('should truncate notes to max length', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Pees'));

      const notesInput = screen.getByPlaceholderText(/additional notes/i);
      // Type a long string — the input has maxLength=500, so it will be truncated by the browser
      const longText = 'a'.repeat(500);
      await user.type(notesInput, longText);

      // Should show character count when near limit
      expect(screen.getByText(/\/500/)).toBeInTheDocument();
    });

    it('should show error when save fails', async () => {
      const user = userEvent.setup();
      mockAddEvent.mockRejectedValueOnce(new Error('Network error'));

      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Pees'));
      await user.click(screen.getByText('Save'));

      expect(await screen.findByText(/Could not save — /)).toBeInTheDocument();
    });

    it('should show error when delete fails', async () => {
      const user = userEvent.setup();
      mockDeleteEvent.mockRejectedValueOnce(new Error('Network error'));

      const event = makePeeEvent();
      render(
        <EventModal {...baseProps} mode="edit" event={event} />,
      );

      await user.click(screen.getByText('Delete'));
      await user.click(screen.getByText('Yes, delete'));

      expect(await screen.findByText(/Could not delete — /)).toBeInTheDocument();
    });
  });

  it('should close on Escape key', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <EventModal {...baseProps} onClose={onClose} mode="add" date={new Date()} />,
    );

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('should close when overlay is clicked', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { container } = render(
      <EventModal {...baseProps} onClose={onClose} mode="add" date={new Date()} />,
    );

    const overlay = container.firstChild as HTMLElement;
    await user.click(overlay);
    expect(onClose).toHaveBeenCalledOnce();
  });

  describe('poop color', () => {
    it('should show color selector when adding a poop event', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Poops'));
      expect(screen.getByText('Color (optional)')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Yellow' })).toBeInTheDocument();
    });

    it('should not show color selector for non-poop events', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Pees'));
      expect(screen.queryByText('Color (optional)')).not.toBeInTheDocument();
    });

    it('should pre-fill color in edit mode', () => {
      const event = makePoopEvent({ color: 'yellow' });
      render(
        <EventModal {...baseProps} mode="edit" event={event} />,
      );

      const yellowBtn = screen.getByRole('button', { name: 'Yellow' });
      expect(yellowBtn).toHaveAttribute('aria-pressed', 'true');
    });

    it('should save poop event with selected color', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Poops'));
      await user.click(screen.getByRole('button', { name: 'Brown' }));
      await user.click(screen.getByText('Save'));

      expect(mockAddEvent).toHaveBeenCalledOnce();
      const savedData = mockAddEvent.mock.calls[0][1];
      expect(savedData.color).toBe('brown');
    });

    it('should save poop event without color when none selected', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} />,
      );

      await user.click(screen.getByText('Poops'));
      await user.click(screen.getByText('Save'));

      expect(mockAddEvent).toHaveBeenCalledOnce();
      const savedData = mockAddEvent.mock.calls[0][1];
      expect(savedData.color).toBeUndefined();
    });

    it('should show warning for abnormal color when babyBirthDate is provided', async () => {
      const user = userEvent.setup();
      // Baby born 30 days ago
      const birthDate = new Date();
      birthDate.setDate(birthDate.getDate() - 30);

      render(
        <EventModal {...baseProps} mode="add" date={new Date()} babyBirthDate={birthDate} />,
      );

      await user.click(screen.getByText('Poops'));
      await user.click(screen.getByRole('button', { name: 'Red' }));

      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(screen.getByText(/contact your pediatrician/i)).toBeInTheDocument();
    });

    it('should not show warning for normal color', async () => {
      const user = userEvent.setup();
      const birthDate = new Date();
      birthDate.setDate(birthDate.getDate() - 30);

      render(
        <EventModal {...baseProps} mode="add" date={new Date()} babyBirthDate={birthDate} />,
      );

      await user.click(screen.getByText('Poops'));
      await user.click(screen.getByRole('button', { name: 'Yellow' }));

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('should update color in edit mode', async () => {
      const user = userEvent.setup();
      const event = makePoopEvent({ color: 'yellow' });
      render(
        <EventModal {...baseProps} mode="edit" event={event} />,
      );

      await user.click(screen.getByRole('button', { name: 'Brown' }));
      await user.click(screen.getByText('Update'));

      expect(mockUpdateEvent).toHaveBeenCalledOnce();
      const updates = mockUpdateEvent.mock.calls[0][2];
      expect(updates.color).toBe('brown');
    });
  });
});

describe('EventModal type picker', () => {
  const addProps = {
    mode: 'add' as const,
    date: new Date(2026, 3, 1),
    familyId: 'fam-1',
    babyId: 'baby-1',
    userId: 'user-1',
    onClose: vi.fn(),
  };

  it('should offer every tracked type', () => {
    render(
      <VisibleEventTypesProvider hidden={[]}>
        <EventModal {...addProps} />
      </VisibleEventTypesProvider>,
    );

    expect(screen.getByRole('button', { name: /feedings/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /meals/i })).toBeInTheDocument();
  });

  it('should not offer a type the family has stopped tracking', () => {
    render(
      <VisibleEventTypesProvider hidden={['feeding']}>
        <EventModal {...addProps} />
      </VisibleEventTypesProvider>,
    );

    expect(screen.queryByRole('button', { name: /feedings/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /meals/i })).toBeInTheDocument();
  });

  /**
   * Every other event is logged as it happens, from a day the timeline already
   * picked. A first step is remembered days later, and the milestones page has
   * no day to pick from at all — so the date is the entry, and the time is the
   * part that does not matter.
   */
  it('should offer a date for a milestone and not for other types', async () => {
    const user = userEvent.setup();
    render(
      <VisibleEventTypesProvider hidden={[]}>
        <EventModal {...addProps} />
      </VisibleEventTypesProvider>,
    );

    await user.click(screen.getByRole('button', { name: /pees/i }));
    expect(screen.queryByLabelText(/^date$/i)).not.toBeInTheDocument();
  });

  it('should let a milestone be dated', async () => {
    const user = userEvent.setup();
    render(
      <VisibleEventTypesProvider hidden={[]}>
        <EventModal {...addProps} />
      </VisibleEventTypesProvider>,
    );

    await user.click(screen.getByRole('button', { name: /milestones/i }));
    const dateField = screen.getByLabelText(/^date$/i);
    expect(dateField).toHaveAttribute('type', 'date');
  });
});

// ─── Duplicating an entry ───

function makeMilestoneEvent(): MilestoneEvent {
  return {
    id: 'evt-5',
    babyId: 'baby-1',
    type: 'milestone',
    title: 'First steps',
    timestamp: Timestamp.fromDate(new Date(2026, 3, 1, 8, 0)),
    createdBy: 'user-1',
    createdAt: Timestamp.fromDate(new Date()),
  };
}

function makeMealEvent(): MealEvent {
  return {
    id: 'evt-6',
    babyId: 'baby-1',
    type: 'meal',
    mealSlot: 'dinner',
    items: [
      { foodId: 'carrot', name: 'Carrot', quantity: 2, unit: 'tsp', firstTry: true },
      { foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp' },
    ],
    reaction: {
      symptoms: ['hives'],
      severity: 'moderate',
      suspectedFoodIds: ['carrot'],
    },
    notes: 'Ate slowly',
    timestamp: Timestamp.fromDate(new Date(2026, 3, 1, 18, 0)),
    createdBy: 'user-1',
    createdAt: Timestamp.fromDate(new Date()),
  };
}

describe('EventModal — duplicating an entry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAddEvent.mockResolvedValue('new-id');
    mockUpdateEvent.mockResolvedValue(undefined);
    mockDeleteEvent.mockResolvedValue(undefined);
  });

  describe('the button', () => {
    it('should offer duplication on an event that repeats', () => {
      render(
        <EventModal {...baseProps} mode="edit" event={makeMedicationEvent()} onDuplicate={vi.fn()} />,
      );
      expect(screen.getByRole('button', { name: /duplicate/i })).toBeInTheDocument();
    });

    it('should hand the event back when tapped', async () => {
      const user = userEvent.setup();
      const onDuplicate = vi.fn();
      const event = makeMedicationEvent();
      render(<EventModal {...baseProps} mode="edit" event={event} onDuplicate={onDuplicate} />);

      await user.click(screen.getByRole('button', { name: /duplicate/i }));
      expect(onDuplicate).toHaveBeenCalledWith(event);
    });

    it('should not offer duplication of a milestone, which happens once', () => {
      render(
        <EventModal {...baseProps} mode="edit" event={makeMilestoneEvent()} onDuplicate={vi.fn()} />,
      );
      expect(screen.queryByRole('button', { name: /duplicate/i })).not.toBeInTheDocument();
    });

    it('should not offer duplication when the caller cannot handle it', () => {
      render(<EventModal {...baseProps} mode="edit" event={makeMedicationEvent()} />);
      expect(screen.queryByRole('button', { name: /duplicate/i })).not.toBeInTheDocument();
    });
  });

  describe('the seeded form', () => {
    it('should carry the medication over', () => {
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} seed={makeMedicationEvent()} />,
      );
      expect(screen.getByDisplayValue('Vitamin D')).toBeInTheDocument();
      expect(screen.getByDisplayValue('1 drop')).toBeInTheDocument();
    });

    it('should carry the feeding details over', () => {
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} seed={makeFeedingEvent()} />,
      );
      expect(screen.getByLabelText('Right count')).toHaveTextContent('1');
      expect(screen.getByLabelText('Left count')).toHaveTextContent('0');
      expect(screen.getByLabelText(/infection/i)).toBeChecked();
    });

    it('should carry the meal items and its notes over', () => {
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} seed={makeMealEvent()} />,
      );
      // A row's header names the food it holds, so it is the one
      // unambiguous handle on "this item is in the form".
      expect(screen.getByRole('button', { name: 'Edit Carrot' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit Rice' })).toBeInTheDocument();
      expect(screen.getByDisplayValue('Ate slowly')).toBeInTheDocument();
    });

    it('should leave the reaction behind — it belongs to the meal that caused it', () => {
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} seed={makeMealEvent()} />,
      );
      expect(screen.queryByText(/hives/i)).not.toBeInTheDocument();
    });

    it('should date the copy now, not when the original happened', () => {
      const now = new Date(2026, 5, 20, 14, 45);
      render(
        <EventModal {...baseProps} mode="add" date={now} seed={makeMedicationEvent()} />,
      );
      // The original is at 08:00; the copy takes the date it was opened with.
      expect(screen.getByLabelText(/time/i)).toHaveValue('14:45');
    });

    it('should save a copy as a new event rather than editing the original', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} seed={makeMedicationEvent()} />,
      );

      await user.click(screen.getByRole('button', { name: /^save$/i }));
      expect(mockAddEvent).toHaveBeenCalled();
      expect(mockUpdateEvent).not.toHaveBeenCalled();
    });

    /**
     * A copy comes from an entry somewhere else in the timeline, so unlike a
     * normal add there is no day already picked — and "same dinner as
     * Tuesday, tonight" is the whole point of duplicating.
     */
    it('should offer a date, not just a time', () => {
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} seed={makeMedicationEvent()} />,
      );
      const dateField = screen.getByLabelText(/^date$/i);
      expect(dateField).toHaveAttribute('type', 'date');
    });

    it('should save the copy on the day and at the time it was given', async () => {
      const user = userEvent.setup();
      render(
        <EventModal {...baseProps} mode="add" date={new Date(2026, 4, 10, 12, 0)} seed={makeMedicationEvent()} />,
      );

      fireEvent.change(screen.getByLabelText(/^date$/i), { target: { value: '2026-05-02' } });
      fireEvent.change(screen.getByLabelText(/time/i), { target: { value: '09:15' } });
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      const saved = mockAddEvent.mock.calls[0][1] as { timestamp: Timestamp };
      const at = saved.timestamp.toDate();
      expect(at.getFullYear()).toBe(2026);
      expect(at.getMonth()).toBe(4);
      expect(at.getDate()).toBe(2);
      expect(at.getHours()).toBe(9);
      expect(at.getMinutes()).toBe(15);
    });

    it('should not offer to delete a copy that does not exist yet', () => {
      render(
        <EventModal {...baseProps} mode="add" date={new Date()} seed={makeMedicationEvent()} />,
      );
      expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
    });
  });
});

describe('EventModal — the day an entry lands on', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAddEvent.mockResolvedValue('new-id');
  });

  /**
   * A plain add already knows its day — the timeline row it was opened from —
   * so it offers a time only. This guards the refactor that made `day` the
   * single source of truth for every type rather than for milestones alone.
   */
  it('should keep a plain add on the day it was opened from', async () => {
    const user = userEvent.setup();
    render(
      <VisibleEventTypesProvider hidden={[]}>
        <EventModal {...baseProps} mode="add" date={new Date(2026, 2, 14, 16, 30)} />
      </VisibleEventTypesProvider>,
    );

    await user.click(screen.getByRole('button', { name: /pees/i }));
    expect(screen.queryByLabelText(/^date$/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    const saved = mockAddEvent.mock.calls[0][1] as { timestamp: Timestamp };
    const at = saved.timestamp.toDate();
    expect(at.getFullYear()).toBe(2026);
    expect(at.getMonth()).toBe(2);
    expect(at.getDate()).toBe(14);
  });
});

// ─── Dictating a meal ───

const familyFood = (id: string): Food => ({
  id, name: id, group: 'grain', allergens: [], gramsPerTsp: 3, minStage: 1, status: 'safe',
  usageCount: 1, exposureCount: 1, reactionEventIds: [], nutrientSource: 'manual',
} as Food);

const kabochaRow: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp', acceptance: 'all' };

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

/** Plays a finished analysis into the form, as the hook does when the model answers. */
function dictate(draft: Partial<VoiceDraft>) {
  const { onDraft } = mockUseVoiceMeal.mock.lastCall![0];
  act(() => onDraft({ transcript: '', ready: [], questions: [], hints: [], ...draft }));
}

/** A dictated food whose amount is still to say: its own row, asking, as a food typed in. */
const askingCarrot = () => screen.getByRole('group', { name: 'Carrot, how much?' });

type SavedMeal = { mealSlot: string; items: MealItem[]; timestamp: Timestamp };
const savedMeal = () => mockAddEvent.mock.calls[0][1] as SavedMeal;
/** The saved rows without `firstTry`, which the empty test catalog sets on every food. */
const savedRows = (meal: SavedMeal = savedMeal()) => meal.items.map((item) => {
  const row = { ...item };
  delete row.firstTry;
  return row;
});

describe('EventModal — dictating a meal', () => {
  const addMeal = { ...baseProps, mode: 'add' as const, initialType: 'meal' as const };

  beforeEach(() => {
    vi.clearAllMocks();
    mockFoods.loading = false;
    mockUseVoiceMeal.mockImplementation(() => voiceState());
    mockAddEvent.mockResolvedValue({ id: 'meal-1' });
    mockUpdateEvent.mockResolvedValue(undefined);
    mockUpsertFood.mockResolvedValue(undefined);
    mockUpdateFood.mockResolvedValue(undefined);
    mockUpdateOwnFields.mockResolvedValue(undefined);
  });

  it('should add ready rows from a draft', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);

    dictate({ ready: [kabochaRow] });

    expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    expect(savedRows()).toEqual([
      { foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp', acceptance: 'all' },
    ]);
  });

  // One list, in the order the foods came: rows, a photo's lines and questions alike.
  describe('the meal\'s one list', () => {
    /** Each row, line or question of the list as drawn, by its name. */
    const drawn = () => [...document.querySelector('.itemList')!.children].map((el) => {
      const header = el.querySelector('button[aria-label^="Edit "]');
      if (header) return header.getAttribute('aria-label')!.slice('Edit '.length);
      const by = el.getAttribute('aria-labelledby');
      return by ? document.getElementById(by)!.textContent : el.getAttribute('aria-label');
    });
    const carrotRow: MealItem = { foodId: 'carrot', name: 'Carrot', quantity: 1, unit: 'tsp', acceptance: 'all' };
    const EGG = "« de l'œuf » — which one?";
    const PACK = { key: 'jar', name: 'Jar', grams: 80, guessed: false };
    const jarApple: MealItem = { foodId: 'apple', name: 'Apple', quantity: 20, unit: 'g', acceptance: 'all', scale: { one: 20, steps: 'fraction', estimated: true, pack: PACK } };

    it('should draw a dictated question where its food was said, between the rows', () => {
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ ready: [kabochaRow, carrotRow], questions: [{ ...egg, afterRows: 1 }] });
      expect(drawn()).toEqual(['Kabocha', EGG, 'Carrot']);
    });

    it('should draw a photo\'s line where it came, between foods typed before and after it', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[kabochaRow]} />);
      dictate({ ready: [jarApple] });
      await user.type(screen.getByRole('combobox'), 'carr');
      await user.click(await screen.findByRole('option', { name: /^Carrot, boiled/ }));
      expect(drawn()).toEqual(['Kabocha', 'Jar · 80 g', 'Carrot, boiled']);
    });

    // Typed after the dictation, it came after the question the dictation left open (see placeNew).
    it('should draw a food typed after a dictation under the question it left open', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ questions: [egg] });
      await user.type(screen.getByRole('combobox'), 'carr');
      await user.click(await screen.findByRole('option', { name: /^Carrot, boiled/ }));
      expect(drawn()).toEqual([EGG, 'Carrot, boiled']);
    });

    // Answered, the question becomes its row where it stood, never at the top of the meal.
    it('should put the row a question became in the question\'s place, and save the meal as drawn', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ ready: [kabochaRow], questions: [{ ...egg, amountOpen: false, quantity: 2, unit: 'tsp', afterRows: 0 }] });
      expect(drawn()).toEqual([EGG, 'Kabocha']);
      await user.click(within(screen.getByRole('group', { name: EGG })).getByRole('button', { name: 'Egg yolk' }));
      expect(drawn()).toEqual(['Egg yolk (boiled)', 'Kabocha']);
      // Its amount was said: nothing left to answer, it lands a bar, its header focused.
      expect(screen.getByRole('button', { name: 'Edit Egg yolk (boiled)' })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByRole('button', { name: 'Edit Egg yolk (boiled)' })).toHaveFocus();

      await user.click(screen.getByRole('button', { name: /^save$/i }));
      expect(savedRows()).toEqual([
        { foodId: 'egg-yolk', name: 'Egg yolk (boiled)', quantity: 2, unit: 'tsp', acceptance: 'all' },
        { foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp', acceptance: 'all' },
      ]);
    });

    it('should draw a pack\'s question under its pack\'s line', () => {
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ ready: [jarApple, kabochaRow], questions: [{ ...egg, pack: { key: 'jar', name: 'Jar' }, afterRows: 1 }] });
      expect(drawn()).toEqual(['Jar · 80 g', "« de l'œuf » in Jar · which one?", 'Kabocha']);
    });

    // The jar's chicken, a first allergen: the variant tapped confirms the food; how much of it was
    // in the jar is not known, which is said, and nothing is invented or waited on.
    describe('a pack\'s food asked apart', () => {
      const CHICKEN = /^Chicken in Jar · first time: which one\? on the label « 鶏肉 »/;
      const chicken: VoiceQuestion = {
        id: 'q-chicken', heard: '鶏肉', amountOpen: true, firstAllergens: ['chicken'], pack: { key: 'jar', name: 'Jar' }, afterRows: 1,
        pick: { kind: 'variant', choices: [
          { foodId: 'chicken-mince-cooked', name: 'Chicken mince', label: 'Chicken mince', seed: true },
          { foodId: 'chicken-breast-boiled', name: 'Chicken breast', label: 'Chicken breast', seed: true },
        ] },
      };
      const pickMince = (user: ReturnType<typeof userEvent.setup>) =>
        user.click(within(screen.getByRole('group', { name: CHICKEN })).getByRole('button', { name: 'Chicken mince' }));

      it('should become its row in one tap, part of the jar, amount not known, Save free', async () => {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        dictate({ ready: [jarApple], questions: [chicken] });
        await pickMince(user);

        expect(drawn()).toEqual(['Jar · 80 g', 'Chicken mince']);
        const header = screen.getByRole('button', { name: 'Edit Chicken mince' });
        // Nothing to answer: a bar, its header focused, saying whose it is on a line of its own.
        expect(header).toHaveAttribute('aria-expanded', 'false');
        expect(header).toHaveFocus();
        expect(header).toHaveTextContent(/^Chicken mince\s*First time\s*part of Jar\s*amount not known · Ate it all$/);
        // The amount stays there for a parent who knows it, and the header keeps its lines. The jar's
        // words were printed on it, not heard.
        await user.click(header);
        expect(header.parentElement).toHaveTextContent('on the label « 鶏肉 »');
        expect(header.parentElement).not.toHaveTextContent('heard');
        await user.click(within(screen.getByRole('group', { name: 'Chicken mince Served' })).getByRole('button', { name: '1' }));
        expect(header).toHaveTextContent(/part of Jar\s*1 tsp · Ate it all$/);
        await user.click(within(screen.getByRole('group', { name: 'Chicken mince Served' })).getByRole('button', { name: 'Not sure' }));
        await user.click(screen.getByRole('button', { name: /^save$/i }));
        expect(savedRows()).toEqual([
          { foodId: 'apple', name: 'Apple', quantity: 20, unit: 'g', acceptance: 'all' },
          { foodId: 'chicken-mince-cooked', name: 'Chicken mince', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true },
        ]);
      });

      it('should keep its pack in its header\'s height once an amount is given', async () => {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        dictate({ ready: [jarApple], questions: [chicken] });
        await pickMince(user);
        const header = screen.getByRole('button', { name: 'Edit Chicken mince' });
        const lines = () => [...header.querySelectorAll(':scope > span')].map((span) => span.textContent);
        expect(lines()).toEqual([expect.stringMatching(/^Chicken mince/), 'part of Jar', 'amount not known · Ate it all']);
        await user.click(header);
        await user.click(within(screen.getByRole('group', { name: 'Chicken mince Served' })).getByRole('button', { name: '2' }));
        expect(lines().slice(1)).toEqual(['part of Jar', '2 tsp · Ate it all']);
      });

      // A refused jar is a refused chicken: never a first exposure that did not happen.
      // The parent's own Refused on the chicken stands when the jar is corrected: only what the jar refused comes back.
      it('should keep the chicken refused by the parent when the jar is corrected', async () => {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        dictate({ ready: [jarApple], questions: [chicken] });
        await pickMince(user);
        const header = screen.getByRole('button', { name: 'Edit Chicken mince' });
        if (header.getAttribute('aria-expanded') !== 'true') await user.click(header);
        await user.click(within(header.parentElement!).getByRole('button', { name: 'Refused' }));
        await user.click(within(screen.getByRole('group', { name: 'Jar · 80 g' })).getByRole('button', { name: '½' }));
        await user.click(screen.getByRole('button', { name: /^save$/i }));
        expect(savedRows()[1]).toMatchObject({ foodId: 'chicken-mince-cooked', acceptance: 'refused' });
      });

      // Not asked while its jar is refused (no choice to tap), asked again as it was once the jar is eaten.
      // An amount given to the refused jar says how much was served, never that she ate it.
      it('should be asked only while its jar is eaten, and refused with it once picked', async () => {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        dictate({ ready: [jarApple], questions: [chicken] });
        const jar = () => within(screen.getByRole('group', { name: 'Jar · 80 g' }));
        await user.click(jar().getByRole('button', { name: 'Refused' }));
        expect(within(screen.getByRole('group', { name: /^Not asked: Jar refused/ })).queryByRole('button', { name: 'Chicken mince' })).toBeNull();
        await user.click(jar().getByRole('button', { name: '1' }));
        expect(within(screen.getByRole('group', { name: /^Not asked: Jar refused/ })).queryByRole('button', { name: 'Chicken mince' })).toBeNull();
        await user.click(jar().getByRole('button', { name: 'All' }));
        await pickMince(user);
        expect(screen.getByRole('button', { name: 'Edit Chicken mince' })).toHaveTextContent('Ate it all');
        await user.click(jar().getByRole('button', { name: 'Refused' }));
        expect(screen.getByRole('button', { name: 'Edit Chicken mince' })).toHaveTextContent('Refused');
        await user.click(screen.getByRole('button', { name: /^save$/i }));
        expect(savedRows()[1]).toEqual({ foodId: 'chicken-mince-cooked', name: 'Chicken mince', quantity: 0, unit: 'tsp', acceptance: 'refused', amountUnknown: true });
      });

      // Its card had Remove alone while the jar was refused: removed there, the jar eaten again never
      // asked its chicken, and a first exposure was never recorded (the round-3 safety review, R1).
      it('should offer no Remove while its jar is refused, and ask again, Remove with it, once eaten', async () => {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        dictate({ ready: [jarApple], questions: [chicken] });
        const jar = () => within(screen.getByRole('group', { name: 'Jar · 80 g' }));
        await user.click(jar().getByRole('button', { name: 'Refused' }));
        expect(within(screen.getByRole('group', { name: /^Not asked: Jar refused/ })).queryByRole('button', { name: 'Remove' })).toBeNull();
        await user.click(jar().getByRole('button', { name: 'All' }));
        expect(within(screen.getByRole('group', { name: CHICKEN })).getByRole('button', { name: 'Remove' })).toBeInTheDocument();
        expectWaiting(screen.getByRole('button', { name: 'Save · 1 to answer' }));
        await pickMince(user);
        await user.click(screen.getByRole('button', { name: /^save$/i }));
        expect(savedRows()[1]).toMatchObject({ foodId: 'chicken-mince-cooked', acceptance: 'all' });
      });

      it('should go with its jar', async () => {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[kabochaRow]} />);
        dictate({ ready: [jarApple], questions: [chicken] });
        await pickMince(user);
        await user.click(within(screen.getByRole('group', { name: 'Jar · 80 g' })).getByRole('button', { name: 'Remove' }));
        expect(drawn()).toEqual(['Kabocha']);
      });

      // Two jars with chicken, or a jar's chicken and chicken eaten on its own: a row for each, which
      // follows its own jar, or the parent, alone. Merged into one, each answer was read off the other:
      // false and missed first exposures, a dose invented, a pick lost (the second safety review).
      describe('beside the same chicken elsewhere', () => {
        type User = ReturnType<typeof userEvent.setup>;
        const inJar = (foodId: string, key: string, name: string): MealItem => ({
          foodId, name: foodId, quantity: 20, unit: 'g', acceptance: 'all',
          scale: { one: 20, steps: 'fraction', estimated: true, pack: { key, name, grams: 80, guessed: false } },
        });
        const twoJars = () => dictate({
          ready: [inJar('apple', 'jar-a', 'Jar A'), inJar('banana', 'jar-b', 'Jar B')],
          questions: [
            { ...chicken, id: 'q-a', pack: { key: 'jar-a', name: 'Jar A' }, afterRows: 1 },
            { ...chicken, id: 'q-b', pack: { key: 'jar-b', name: 'Jar B' }, afterRows: 2 },
          ],
        });
        const oneJar = () => dictate({ ready: [inJar('apple', 'jar-a', 'Jar A')], questions: [{ ...chicken, id: 'q-a', pack: { key: 'jar-a', name: 'Jar A' } }] });
        const said = (over: Partial<VoiceQuestion> = {}): VoiceQuestion => ({
          ...chicken, id: 'q-said', heard: 'poulet haché', amountOpen: false, quantity: 2, unit: 'tsp', pack: undefined, afterRows: undefined, ...over,
        });
        const jarOf = (name: string) => within(screen.getByRole('group', { name: `${name} · 80 g` }));
        const pickIn = (user: User, name: string) =>
          user.click(within(screen.getByRole('group', { name: new RegExp(`^Chicken in ${name}`) })).getByRole('button', { name: 'Chicken mince' }));
        const pickSaid = (user: User) =>
          user.click(within(screen.getByRole('group', { name: /heard « poulet haché »/ })).getByRole('button', { name: 'Chicken mince' }));
        /** The chicken typed in Foods, its row open, « 2 » served, and Refused if `refused`. */
        const typeChicken = async (user: User, { amount = true, refused = false } = {}) => {
          await user.type(screen.getByRole('combobox'), 'mince');
          await user.click(await screen.findByRole('option', { name: /^Chicken mince/ }));
          if (amount) await user.click(within(screen.getByRole('group', { name: /^Chicken mince.* Served$/ })).getByRole('button', { name: '2' }));
          if (refused) await user.click(within(screen.getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'Refused' }));
        };
        const save = (user: User) => user.click(screen.getByRole('button', { name: /^save/i }));
        const savedChicken = () => savedRows().filter((row) => row.foodId.startsWith('chicken-mince'));
        const exposures = () => mockUpdateFood.mock.calls.filter(([, id, fields]) => String(id).startsWith('chicken-mince') && 'exposureCount' in (fields as object)).length
          + mockUpsertFood.mock.calls.filter(([, food]) => (food as Food).id.startsWith('chicken-mince') && (food as Food).exposureCount > 0).length;
        const notRecorded = { quantity: 0, amountUnknown: true };

        it('should be a row of each jar, refused with it: none eaten, no exposure, once both are', async () => {
          const user = userEvent.setup();
          render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
          twoJars();
          await pickIn(user, 'Jar A');
          await pickIn(user, 'Jar B');
          expect(screen.getByRole('button', { name: 'Edit Chicken mince', description: /^part of Jar A/ })).toBeInTheDocument();
          expect(screen.getByRole('button', { name: 'Edit Chicken mince', description: /^part of Jar B/ })).toBeInTheDocument();
          await user.click(jarOf('Jar A').getByRole('button', { name: 'Refused' }));
          await user.click(jarOf('Jar B').getByRole('button', { name: 'Refused' }));
          await save(user);
          expect(savedChicken()).toEqual([expect.objectContaining({ acceptance: 'refused' }), expect.objectContaining({ acceptance: 'refused' })]);
          expect(exposures()).toBe(0);
        });

        it('should record one exposure when one jar is refused and the other eaten', async () => {
          const user = userEvent.setup();
          render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
          twoJars();
          await pickIn(user, 'Jar A');
          await pickIn(user, 'Jar B');
          await user.click(jarOf('Jar A').getByRole('button', { name: 'Refused' }));
          await save(user);
          expect(savedChicken()).toEqual([
            expect.objectContaining({ acceptance: 'refused' }), expect.objectContaining({ acceptance: 'all', ...notRecorded }),
          ]);
          expect(exposures()).toBe(1);
        });

        it('should take each jar\'s row with its jar: no chicken once both are removed', async () => {
          const user = userEvent.setup();
          render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[kabochaRow]} />);
          twoJars();
          await pickIn(user, 'Jar A');
          await pickIn(user, 'Jar B');
          await user.click(jarOf('Jar A').getByRole('button', { name: 'Remove' }));
          expect(screen.getByRole('button', { name: 'Edit Chicken mince', description: /^part of Jar B/ })).toBeInTheDocument();
          await user.click(jarOf('Jar B').getByRole('button', { name: 'Remove' }));
          expect(drawn()).toEqual(['Kabocha']);
        });

        // N1: the parent's own Refused on jar A's chicken stands; jar B's goes with jar B.
        it('should keep the parent\'s Refused of jar A\'s chicken when jar B\'s is picked, then refused', async () => {
          const user = userEvent.setup();
          render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
          twoJars();
          await pickIn(user, 'Jar A');
          await user.click(screen.getByRole('button', { name: 'Edit Chicken mince', description: /^part of Jar A/ }));
          await user.click(within(screen.getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'Refused' }));
          await pickIn(user, 'Jar B');
          await user.click(jarOf('Jar B').getByRole('button', { name: 'Refused' }));
          await save(user);
          expect(savedChicken().map((row) => row.acceptance)).toEqual(['refused', 'refused']);
          expect(exposures()).toBe(0);
        });

        // N2, N3: said on its own and read off the jar, two rows, each its own answer: nothing copied
        // across, the jar's amount never known.
        it('should keep the chicken said on its own apart from the jar\'s, each with its own answer', async () => {
          const user = userEvent.setup();
          render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
          oneJar();
          dictate({ questions: [said()] });
          await pickIn(user, 'Jar A');
          await user.click(jarOf('Jar A').getByRole('button', { name: 'Refused' }));
          await pickSaid(user);
          await user.click(jarOf('Jar A').getByRole('button', { name: 'All' }));
          await save(user);
          expect(savedChicken()).toEqual([
            expect.objectContaining({ acceptance: 'all', ...notRecorded }),
            expect.objectContaining({ acceptance: 'all', quantity: 2, unit: 'tsp' }),
          ]);
          expect(savedChicken()[1]).not.toHaveProperty('amountUnknown');
        });

        it('should keep a chicken said refused on its own refused, the jar\'s eaten when the jar is', async () => {
          const user = userEvent.setup();
          render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
          oneJar();
          dictate({ questions: [said({ acceptance: 'refused' })] });
          await user.click(jarOf('Jar A').getByRole('button', { name: 'Refused' }));
          await pickSaid(user);
          await user.click(jarOf('Jar A').getByRole('button', { name: 'All' }));
          await pickIn(user, 'Jar A');
          await save(user);
          expect(savedChicken()).toEqual([
            expect.objectContaining({ acceptance: 'all', ...notRecorded }),
            expect.objectContaining({ acceptance: 'refused', quantity: 2, unit: 'tsp' }),
          ]);
        });

        // N4: the jar takes its own chicken, never the one the parent typed.
        it('should leave the parent\'s own Refused row when the jar goes', async () => {
          const user = userEvent.setup();
          render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[kabochaRow]} />);
          oneJar();
          await typeChicken(user, { refused: true });
          await pickIn(user, 'Jar A');
          await user.click(jarOf('Jar A').getByRole('button', { name: 'Remove' }));
          await save(user);
          expect(savedChicken()).toEqual([expect.objectContaining({ acceptance: 'refused', quantity: 2, unit: 'tsp' })]);
        });

        // N5: the jar's chicken answers nothing the parent's own row asks.
        it('should leave a typed row asking how much, and Save waiting, when the jar\'s is picked', async () => {
          const user = userEvent.setup();
          render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
          oneJar();
          await typeChicken(user, { amount: false });
          await pickIn(user, 'Jar A');
          expect(screen.getByRole('group', { name: /^Chicken mince.*how much\?$/ })).toBeInTheDocument();
          expectWaiting(screen.getByRole('button', { name: 'Save · 1 to answer' }));
        });

        // Picked in Foods, chicken is chicken eaten on its own: a row of its own, never the jar's.
        it('should add chicken picked in Foods as its own row, beside the jar\'s', async () => {
          const user = userEvent.setup();
          render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
          oneJar();
          await pickIn(user, 'Jar A');
          await typeChicken(user);
          await user.click(jarOf('Jar A').getByRole('button', { name: 'Refused' }));
          await save(user);
          expect(savedChicken()).toEqual([
            expect.objectContaining({ acceptance: 'refused', ...notRecorded }),
            expect.objectContaining({ acceptance: 'all', quantity: 2, unit: 'tsp' }),
          ]);
        });
      });

      // Read from a photo, as the app reads it: through the photo guard, then the draft.
      describe('read from the photo of a jar', () => {
        const NOW = new Date(2026, 2, 14, 13, 0);
        const JAR = '鶏肉と野菜のおかゆ';
        const printed = (over: Record<string, unknown>) => ({
          heard: 'x', foodId: null, newFoodName: null, alternatives: [], quantity: null, unit: null, acceptance: null,
          foodUnit: null, pieceName: null, pack: JAR, packContent: '80g', ...over,
        });
        const photoDraft = (items: Record<string, unknown>[]): VoiceDraft => {
          const parsed = parsePhotoMealResponse({ transcript: items.map((i) => i.heard).join(', '), items, labelAllergens: [] });
          if (!parsed) throw new Error('the guard refused the answer');
          return toVoiceDraft(parsed, {
            catalog: buildCatalog(mockFoods.list, FOOD_SEED), existingFoodIds: [], capacity: 12, allowSlotTime: false,
            formDay: '2026-03-14', formTime: '12:00', now: NOW, saidAt: NOW, stage: 2, fromPhotos: true,
          });
        };
        const jarRows = [printed({ heard: 'にんじん', foodId: 'carrot' }), printed({ heard: 'かぼちゃ', foodId: 'kabocha' })];

        // An ingredient the list lacks (チキンエキス), offered alone: still the jar's, never a row of its
        // own asking a dose nobody knows, nor eaten when the jar is refused.
        it('should make a jar\'s new ingredient part of the jar, refused with it', async () => {
          const user = userEvent.setup();
          render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
          dictate(photoDraft([...jarRows, printed({ heard: 'チキンエキス', newFoodName: 'Chicken extract' })]));
          const question = screen.getByRole('group', { name: new RegExp(`^« チキンエキス » in ${JAR}`) });
          await user.click(within(question).getByRole('button', { name: /Chicken extract/ }));
          expect(screen.getByRole('button', { name: 'Edit Chicken extract' })).toHaveTextContent(`part of ${JAR}`);
          await user.click(within(screen.getByRole('group', { name: new RegExp(`^${JAR}`) })).getByRole('button', { name: 'Refused' }));
          await user.click(screen.getByRole('button', { name: /^save$/i }));
          expect(savedRows().find((row) => row.foodId === 'chicken-extract')).toMatchObject({ acceptance: 'refused', amountUnknown: true });
        });
      });

      // She ate none of a refused jar: its chicken is not asked, nor recorded, until the jar is eaten again.
      it('should not hold Save on its question while its jar is refused, and record nothing of it', async () => {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        dictate({ ready: [jarApple], questions: [chicken] });
        const jar = () => within(screen.getByRole('group', { name: 'Jar · 80 g' }));
        expect(screen.getByRole('button', { name: 'Save · 1 to answer' })).toBeInTheDocument();
        await user.click(jar().getByRole('button', { name: 'Refused' }));
        expect(screen.getByRole('group', { name: /^Not asked: Jar refused Chicken, on the label « 鶏肉 »/ })).not.toHaveAttribute('data-open');
        await user.click(jar().getByRole('button', { name: 'All' }));
        expect(screen.getByRole('button', { name: 'Save · 1 to answer' })).toBeInTheDocument();
        await user.click(jar().getByRole('button', { name: 'Refused' }));
        await user.click(screen.getByRole('button', { name: /^save$/i }));
        expect(savedRows()).toEqual([{ foodId: 'apple', name: 'Apple', quantity: 20, unit: 'g', acceptance: 'refused' }]);
      });

      // A photo read the jar's foods apart, one eaten, one refused: the jar is what its card shows, its
      // chicken asked or not and Save waiting or not as the card says. Never a first chicken she ate
      // dropped while the card shows the jar eaten.
      it('should read a jar whose foods the photo read apart as its card shows it', async () => {
        const jarPea = (over: Partial<MealItem>): MealItem => ({ ...jarApple, foodId: 'pea', name: 'Pea', ...over });
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        dictate({ ready: [jarApple, jarPea({ acceptance: 'refused' })], questions: [chicken] });
        expect(within(screen.getByRole('group', { name: 'Jar · 80 g' })).getByRole('button', { name: '1' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('group', { name: CHICKEN })).not.toHaveTextContent('Not asked');
        expectWaiting(screen.getByRole('button', { name: 'Save · 1 to answer' }));
      });

      it('should read a jar whose first food the photo read refused as refused, every food of it', async () => {
        const user = userEvent.setup();
        const jarPea: MealItem = { ...jarApple, foodId: 'pea', name: 'Pea' };
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        dictate({ ready: [{ ...jarApple, acceptance: 'refused' }, jarPea], questions: [chicken] });
        expect(within(screen.getByRole('group', { name: 'Jar · 80 g' })).getByRole('button', { name: 'Refused' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('group', { name: /^Not asked: Jar refused/ })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /^save$/i }));
        expect(savedRows().map((row) => row.acceptance)).toEqual(['refused', 'refused']);
      });

      // Asked only as the jar's: a jar removed takes its question too, never a first chicken
      // confirmed later for a jar she did not have, nor Save left waiting on it.
      it('should take its open question with its jar', async () => {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[kabochaRow]} />);
        dictate({ ready: [jarApple], questions: [chicken, someCarrot] });
        await user.click(within(screen.getByRole('group', { name: 'Jar · 80 g' })).getByRole('button', { name: 'Remove' }));
        expect(screen.queryByRole('group', { name: CHICKEN })).not.toBeInTheDocument();
        // What else is still asked stays: the carrot's amount.
        expect(screen.getByRole('button', { name: 'Save · 1 to answer' })).toBeInTheDocument();
      });
    });

    // « How much did she eat? » over the photo's lines only, and the typed rows saying « Served »: one
    // list, its ≈ explained once above it.
    it('should explain the ≈ once above the list, with no heading of its own for a photo\'s lines', () => {
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[kabochaRow]} />);
      dictate({ ready: [jarApple] });
      expect(screen.queryByText('How much did she eat?')).not.toBeInTheDocument();
      const legend = screen.getByText('≈ estimated · tap to correct · Save confirms');
      expect(legend.compareDocumentPosition(document.querySelector('.itemList')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });

  it('should block Save while questions are open and show the count', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);

    dictate({ ready: [kabochaRow], questions: [someCarrot, egg] });

    const save = screen.getByRole('button', { name: 'Save · 2 to answer' });
    // Its own readable style, not the faded disabled one, still tappable: a tap goes to the first
    // question (see 'a Save waiting for an answer').
    expectWaiting(save);
    await user.click(save);
    expect(mockAddEvent).not.toHaveBeenCalled();
  });

  it('should keep the open questions of an earlier dictation', () => {
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);

    dictate({ questions: [someCarrot] });
    dictate({ questions: [egg] });

    expect(askingCarrot()).toBeInTheDocument();
    expect(screen.getByRole('group', { name: "« de l'œuf » — which one?" })).toBeInTheDocument();
    expectWaiting(screen.getByRole('button', { name: 'Save · 2 to answer' }));
  });

  it('should keep Dictate disabled while the food catalog loads', () => {
    // Every food would look never-eaten and turn into a question.
    mockFoods.loading = true;
    const { rerender } = render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeDisabled();

    mockFoods.loading = false;
    rerender(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeEnabled();
  });

  it('should disable Dictate, Describe and Retry while the meal saves', async () => {
    // A dictation started or landing during the save would be lost when the form closes.
    const user = userEvent.setup();
    mockUseVoiceMeal.mockImplementation(() => voiceState({ phase: 'error', error: 'unavailable' }));
    mockAddEvent.mockReturnValue(new Promise(() => {}));
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    dictate({ ready: [kabochaRow] });
    for (const name of ['Dictate', 'Describe', 'Retry']) {
      expect(screen.getByRole('button', { name }), name).toBeEnabled();
    }

    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled();
    for (const name of ['Dictate', 'Photo', 'Describe', 'Retry']) {
      expect(screen.getByRole('button', { name }), name).toBeDisabled();
    }
  });

  it('should disable Analyse while the meal saves', async () => {
    const user = userEvent.setup();
    mockAddEvent.mockReturnValue(new Promise(() => {}));
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    dictate({ ready: [kabochaRow] });
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    await user.type(screen.getByLabelText('Describe the meal'), 'du tofu');
    expect(screen.getByRole('button', { name: 'Analyse' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(screen.getByRole('button', { name: 'Analyse' })).toBeDisabled();
  });

  it('should say Save waits for the dictation while one is busy', () => {
    for (const phase of ['starting', 'recording', 'analysing'] as const) {
      mockUseVoiceMeal.mockImplementation(() => voiceState({ phase }));
      const { unmount } = render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      const save = screen.getByRole('button', { name: 'Save · dictating…' });
      expect(save, phase).toBeDisabled();
      expect(save, phase).toHaveClass('saveBtnBlocked');
      unmount();
    }
  });

  it('should say Save waits for the photos while they are analysed', () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:thumb');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const { rerender } = render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    const file = new File(['img'], 'pouch.jpg', { type: 'image/jpeg' });
    // Sent as soon as picked.
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [file] } });

    mockUseVoiceMeal.mockImplementation(() => voiceState({ phase: 'analysing' }));
    rerender(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);

    const save = screen.getByRole('button', { name: 'Save · analysing…' });
    expect(save).toBeDisabled();
    expect(save).toHaveClass('saveBtnBlocked');
  });

  it('should keep the plain faded Save when nothing is blocking it but the form', () => {
    mockFoods.loading = true;
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    const save = screen.getByRole('button', { name: /^save$/i });
    expect(save).toBeDisabled();
    expect(save).not.toHaveClass('saveBtnBlocked');
  });

  it('should count the open questions on Update when editing', () => {
    render(<EventModal {...baseProps} mode="edit" event={makeMealEvent()} />);

    dictate({ questions: [egg] });

    expectWaiting(screen.getByRole('button', { name: 'Update · 1 to answer' }));
  });

  // One amount UI: a dictated food whose amount was not said asks it on its own row, as a food
  // typed in does, with what she ate beside it and the words heard under its name.
  it('should ask a dictated food\'s amount on its row, and unblock Save once said', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);

    dictate({ questions: [someCarrot] });
    expect(askingCarrot()).toHaveTextContent('heard « un peu de carotte »');
    expect(within(askingCarrot()).getByRole('group', { name: 'She ate' })).toBeInTheDocument();
    await user.click(within(askingCarrot()).getByRole('button', { name: '2' }));
    await user.click(within(screen.getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'Most' }));

    // Answered, it stays open: what she ate is said on it next.
    expect(screen.getByRole('button', { name: 'Edit Carrot' })).toHaveAttribute('aria-expanded', 'true');
    const save = screen.getByRole('button', { name: /^save$/i });
    expect(save).toBeEnabled();
    await user.click(save);
    expect(savedRows()).toEqual([{ foodId: 'carrot', name: 'Carrot', quantity: 2, unit: 'tsp', acceptance: 'most' }]);
  });

  // Picked, a food asks how much where its question stood, its card taller: the amount, often below
  // the fold, is brought into view.
  describe('a pick that still asks how much', () => {
    let scrolls: { calls: ScrollCall[]; restore: () => void };
    beforeEach(() => {
      scrolls = watchScrolls();
      vi.stubGlobal('matchMedia', () => ({ matches: false }));
    });
    afterEach(() => {
      scrolls.restore();
      vi.unstubAllGlobals();
    });
    const EGG = "« de l'œuf » — which one?";

    // How far it scrolls, and what it leaves under the finger: MealFields' « what an answer leaves
    // under the finger », which lays the form out.
    it('should bring nothing into view for a row that asks nothing', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ questions: [{ ...egg, amountOpen: false, quantity: 1, unit: 'tsp' }] });
      scrolls.calls.length = 0;
      await user.click(within(screen.getByRole('group', { name: EGG })).getByRole('button', { name: 'Egg yolk' }));
      expect(scrolls.calls).toEqual([]);
    });
  });

  // A dead Save left the parent to hunt for what it waits for, often below the fold.
  describe('a Save waiting for an answer', () => {
    let scrolls: { calls: ScrollCall[]; restore: () => void };
    let reducedMotion = false;
    const formArea = () => document.querySelector('.scrollArea');
    const openKabocha: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' };
    const kabochaCard = () => screen.getByRole('button', { name: 'Edit Kabocha' }).parentElement!;

    beforeEach(() => {
      scrolls = watchScrolls();
      reducedMotion = false;
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: reducedMotion && query === '(prefers-reduced-motion: reduce)' }));
    });

    afterEach(() => {
      scrolls.restore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
      mockFoods.loading = false;
    });

    it('should bring the first open question into view, focused, when tapped, and save nothing', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ ready: [kabochaRow], questions: [someCarrot, egg] });
      scrolls.calls.length = 0;

      await user.click(screen.getByRole('button', { name: 'Save · 2 to answer' }));

      // The form's scroll area alone, never the page under the sheet.
      expect(scrolls.calls).toEqual([{ target: askingCarrot(), area: formArea(), options: expect.objectContaining({ behavior: 'auto' }) }]);
      expect(askingCarrot()).toHaveFocus();
      expect(mockAddEvent).not.toHaveBeenCalled();
      expect(screen.queryByText('Answer the open questions first')).not.toBeInTheDocument();
    });

    it('should go to a row still asking how much before a question under it', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[openKabocha]} />);
      dictate({ questions: [someCarrot] });
      scrolls.calls.length = 0;

      await user.click(screen.getByRole('button', { name: 'Save · 2 to answer' }));

      expect(scrolls.calls.map((c) => c.target)).toEqual([kabochaCard()]);
      expect(kabochaCard()).toHaveFocus();
    });

    // A ring (the CSS starts it once the scroll has settled), removed by a timer: no animationend
    // fires for a ring held still, nor in a tab hidden meanwhile.
    it('should ring what it goes to for a moment, a second tap meanwhile changing nothing', () => {
      vi.useFakeTimers();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[openKabocha]} />);
      const save = screen.getByRole('button', { name: 'Save · 1 to answer' });
      fireEvent.click(save);
      expect(kabochaCard()).toHaveAttribute('data-pulse', '');
      act(() => vi.advanceTimersByTime(500));
      fireEvent.click(save);
      act(() => vi.advanceTimersByTime(400));
      expect(kabochaCard()).not.toHaveAttribute('data-pulse');
    });

    // A colour held still is not motion: the ring shows all the same, for a second.
    it('should jump there and hold the ring still when the system asks for less motion', () => {
      reducedMotion = true;
      vi.useFakeTimers();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[openKabocha]} />);
      fireEvent.click(screen.getByRole('button', { name: 'Save · 1 to answer' }));
      expect(scrolls.calls).toEqual([{ target: kabochaCard(), area: formArea(), options: expect.objectContaining({ behavior: 'auto' }) }]);
      expect(kabochaCard()).toHaveFocus();
      expect(kabochaCard()).toHaveAttribute('data-pulse', 'still');
      act(() => vi.advanceTimersByTime(1000));
      expect(kabochaCard()).not.toHaveAttribute('data-pulse');
    });

    it('should go to a photo line with a row still asking', async () => {
      const user = userEvent.setup();
      const line: MealItem = { ...openKabocha, scale: { one: 30, steps: 'fraction', estimated: true } };
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[line]} />);
      await user.click(screen.getByRole('button', { name: 'Save · 1 to answer' }));
      const card = screen.getByRole('group', { name: 'Kabocha' });
      expect(card).toHaveFocus();
      expect(card).toHaveAttribute('data-pulse');
      expect(scrolls.calls.map((c) => c.target)).toEqual([card]);
      expect(mockAddEvent).not.toHaveBeenCalled();
    });

    // A photo line always has an amount: what its field holds that records nothing would be lost on Save.
    it('should go to a photo line whose field holds what records nothing, and save once it is cleared', async () => {
      const user = userEvent.setup();
      const line: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 30, unit: 'g', acceptance: 'all', scale: { one: 30, steps: 'fraction', estimated: true } };
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[line]} />);
      const card = screen.getByRole('group', { name: 'Kabocha' });
      await user.type(within(card).getByRole('textbox', { name: 'Amount in grams' }), '1/');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(card).toHaveFocus();
      expect(card).toHaveAttribute('data-pulse');
      expect(mockAddEvent).not.toHaveBeenCalled();
      await user.click(within(card).getByRole('button', { name: '½' }));
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await vi.waitFor(() => expect(mockAddEvent).toHaveBeenCalledOnce());
      expect(savedRows()).toEqual([{ foodId: 'kabocha', name: 'Kabocha', quantity: 15, unit: 'g', acceptance: 'all' }]);
    });

    // A question with nothing to show: no card to go to, so it says why, where it is seen and heard.
    it('should say a question is left when it has nothing to show', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ questions: [{ id: 'q-empty', heard: 'carotte', amountOpen: false }] });
      scrolls.calls.length = 0;
      await user.click(screen.getByRole('button', { name: 'Save · 1 to answer' }));
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Answer the open questions first');
      expect(scrolls.calls).toEqual([{ target: alert, area: formArea(), options: expect.anything() }]);
      expect(mockAddEvent).not.toHaveBeenCalled();
    });

    // On an iPhone the field is left as Save is pressed: its amount is recorded first, and the same
    // tap saves, once.
    it('should save once when tapped on an iPhone right after an amount is typed', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[openKabocha]} />);
      await user.type(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('textbox', { name: 'Amount' }), '15');
      webkitTap(screen.getByRole('button', { name: 'Save · 1 to answer' }));
      await vi.waitFor(() => expect(mockAddEvent).toHaveBeenCalledOnce());
      expect(savedRows()).toEqual([{ foodId: 'kabocha', name: 'Kabocha', quantity: 15, unit: 'tsp', acceptance: 'all' }]);
    });

    it('should never update a meal while an answer is missing, and go to it', async () => {
      const user = userEvent.setup();
      render(<EventModal {...baseProps} mode="edit" event={makeMealEvent()} />);
      await user.type(screen.getByRole('combobox'), 'kab');
      await user.click(await screen.findByRole('option', { name: /^Kabocha/ }));
      const update = screen.getByRole('button', { name: 'Update · 1 to answer' });
      expectWaiting(update);
      await user.click(update);
      expect(screen.getByRole('group', { name: 'Kabocha, boiled, how much?' })).toHaveFocus();
      expect(mockUpdateEvent).not.toHaveBeenCalled();
    });

    it('should mark only what still asks', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[openKabocha]} />);
      expect(kabochaCard()).toHaveAttribute('data-open');
      await user.click(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: '2' }));
      expect(kabochaCard()).not.toHaveAttribute('data-open');
      expect(screen.getByRole('button', { name: /^save$/i })).not.toHaveClass('saveBtnBlocked');
    });

    // Waiting for the catalog is not an answer to give: nothing to go to, so Save stays truly off.
    it('should stay truly disabled while the foods load, even with an answer missing', () => {
      mockFoods.loading = true;
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[openKabocha]} />);
      expect(screen.getByRole('button', { name: 'Save · 1 to answer' })).toBeDisabled();
    });
  });

  it('should disable Update while a dictation is analysing', () => {
    mockUseVoiceMeal.mockImplementation(() => voiceState({ phase: 'analysing' }));
    // The meal already has foods: without the block, Update would save it without the dictation.
    render(<EventModal {...baseProps} mode="edit" event={makeMealEvent()} />);
    expect(screen.getByRole('button', { name: 'Update · dictating…' })).toBeDisabled();

    mockUseVoiceMeal.mockImplementation(() => voiceState({ phase: 'done' }));
    dictate({ ready: [kabochaRow] });

    expect(screen.getByRole('button', { name: /^update$/i })).toBeEnabled();
  });

  it('should keep the questions of a draft that lands as another is answered', () => {
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    dictate({ questions: [someCarrot] });
    const twoTsp = within(askingCarrot()).getByRole('button', { name: '2' });

    // Same tick, no render in between: the answer must not overwrite the questions just added.
    act(() => {
      mockUseVoiceMeal.mock.lastCall![0].onDraft({ transcript: '', ready: [], questions: [egg], hints: [] });
      twoTsp.click();
    });

    expect(screen.getByRole('button', { name: 'Edit Carrot' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: "« de l'œuf » — which one?" })).toBeInTheDocument();
    expectWaiting(screen.getByRole('button', { name: 'Save · 1 to answer' }));
  });

  // A refusal heard is the model's reading of the words: nothing is created or saved on it alone.
  describe('a food heard refused', () => {
    it('should not create a food the model named, heard refused, without a tap', async () => {
      const user = userEvent.setup();
      const refusedNew: VoiceQuestion = {
        id: 'q-cakes', heard: 'des galettes de riz', amountOpen: true, acceptance: 'refused',
        pick: { kind: 'unknown', choices: [{ foodId: 'rice-cakes', name: 'Rice cakes', label: 'Add “Rice cakes”', isNew: true }] },
      };
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ questions: [refusedNew] });
      expectWaiting(screen.getByRole('button', { name: 'Save · 1 to answer' }));
      await user.click(screen.getByRole('button', { name: /^save/i }));
      expect(mockUpsertFood).not.toHaveBeenCalled();
      expect(mockAddEvent).not.toHaveBeenCalled();
      // Its Add is the tap: refused, it asks nothing more.
      await user.click(screen.getByRole('button', { name: 'Add “Rice cakes”' }));
      await user.click(screen.getByRole('button', { name: /^save$/i }));
      expect(savedRows()).toEqual([{ foodId: 'rice-cakes', name: 'Rice cakes', quantity: 0, unit: 'tsp', acceptance: 'refused', amountUnknown: true }]);
    });

    it('should wait for a tap on a food of the list heard refused, its amount never said', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ questions: [{ ...someCarrot, acceptance: 'refused' }] });
      expectWaiting(screen.getByRole('button', { name: 'Save · 1 to answer' }));
      // Refused, already lit as heard: tapped, it is the parent's.
      await user.click(within(askingCarrot()).getByRole('button', { name: 'Refused' }));
      await user.click(screen.getByRole('button', { name: /^save$/i }));
      expect(savedRows()).toEqual([{ foodId: 'carrot', name: 'Carrot', quantity: 0, unit: 'tsp', acceptance: 'refused', amountUnknown: true }]);
    });
  });

  // « Add “Kabocha maison” » alone only confirmed a name the row shows: the amount tapped confirms it.
  it('should create a food not in the list once its amount is tapped, with no Add first', async () => {
    const user = userEvent.setup();
    const homemade: VoiceQuestion = {
      id: 'q-kabocha',
      heard: 'kabocha maison',
      amountOpen: true,
      pick: {
        kind: 'unknown',
        choices: [{ foodId: 'kabocha-maison', name: 'Kabocha maison', label: 'Add “Kabocha maison”', isNew: true }],
      },
    };
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);

    dictate({ questions: [homemade] });
    expect(screen.queryByRole('button', { name: 'Add “Kabocha maison”' })).not.toBeInTheDocument();
    const amount = screen.getByRole('group', { name: 'Kabocha maison, not in your list, how much?' });
    expect(amount).toHaveTextContent('heard « kabocha maison »');
    await user.click(within(amount).getByRole('button', { name: 'Spoons' }));
    await user.click(within(amount).getByRole('button', { name: '1' }));
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(mockUpsertFood).toHaveBeenCalledWith(
      'fam-1',
      expect.objectContaining({ id: 'kabocha-maison', name: 'Kabocha maison' }),
    );
    expect(savedRows()).toEqual([{ foodId: 'kabocha-maison', name: 'Kabocha maison', quantity: 1, unit: 'tsp', acceptance: 'all' }]);
  });

  // From the model's answer, as the app reads it: through the response guard, then the draft.
  describe('a model answer saying how a food is given', () => {
    const BISCUIT = { one: 'biscuit', other: 'biscuits' };
    const NOW = new Date(2026, 2, 14, 13, 0);
    const draftOf = (items: Record<string, unknown>[], catalog: CatalogEntry[] = buildCatalog(mockFoods.list, FOOD_SEED)): VoiceDraft => {
      const raw = {
        transcript: items.map((i) => i.heard).join(', '), mealSlot: null, time: null, daysAgo: null, weekday: null,
        dayOfMonth: null, month: null, dayVague: false, multipleMeals: false, mentionsReaction: false, items,
      };
      const parsed = parseVoiceMealResponse(raw);
      if (!parsed) throw new Error('the guard refused the answer');
      return toVoiceDraft(parsed, {
        catalog, existingFoodIds: [], capacity: 12, allowSlotTime: false, formDay: '2026-03-14', formTime: '12:00', now: NOW, saidAt: NOW,
      });
    };
    const said = (over: Record<string, unknown>) => ({
      heard: "des biscuits à l'avoine", foodId: null, newFoodName: 'Oat biscuits', alternatives: [],
      quantity: null, unit: null, acceptance: null, foodUnit: 'piece', pieceName: 'biscuit', ...over,
    });
    /** The row the food's amount is asked on, as a food typed in. */
    const askingRow = () => screen.getByRole('group', { name: /, how much\?$/ });

    function addOatBiscuits() {
      dictate(draftOf([said({})]));
      // Offered alone, it is its row at once. Asked in biscuits: never « Pieces / Spoons / ml » first.
      expect(within(askingRow()).queryByRole('button', { name: 'Pieces' })).not.toBeInTheDocument();
      // The field reads « __ biscuits », and biscuits is the unit lit among the model's.
      expect(within(askingRow()).getByRole('textbox', { name: 'Amount' }).parentElement).toHaveTextContent(/^biscuits$/);
      expect(within(within(askingRow()).getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'biscuits' }))
        .toHaveAttribute('aria-pressed', 'true');
    }

    it('should create a new food counted in its own noun, and save none of it on the meal', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      addOatBiscuits();
      await user.click(within(askingRow()).getByRole('button', { name: '2' }));
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(mockUpsertFood).toHaveBeenCalledWith('fam-1',
        expect.objectContaining({ id: 'oat-biscuits', name: 'Oat biscuits', unit: 'piece', pieceName: BISCUIT }));
      expect(savedRows()).toEqual([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece', acceptance: 'all' }]);
      expect(savedMeal().items[0]).not.toHaveProperty('foodUnit');
      expect(savedMeal().items[0]).not.toHaveProperty('pieceName');
    });

    it('should create it counted in its noun when the parent is not sure how much', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      addOatBiscuits();
      await user.click(within(askingRow()).getByRole('button', { name: 'Not sure' }));
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(mockUpsertFood).toHaveBeenCalledWith('fam-1',
        expect.objectContaining({ id: 'oat-biscuits', unit: 'piece', pieceName: BISCUIT }));
      expect(savedRows()).toEqual([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'piece', acceptance: 'all', amountUnknown: true }]);
      expect(Object.keys(savedMeal().items[0]).sort()).toEqual(['acceptance', 'amountUnknown', 'firstTry', 'foodId', 'name', 'quantity', 'unit']);
    });

    // The question asked « biscuits »: the row it becomes says it too, before the food is saved.
    it('should name the pieces of the new food on its row', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      addOatBiscuits();
      await user.click(within(askingRow()).getByRole('button', { name: '2' }));

      expect(screen.getByRole('button', { name: 'Edit Oat biscuits' })).toHaveTextContent('2 biscuits');
    });

    // « des galettes de riz », spooned by the model: its row offers every unit that fits, and the parent's wins.
    describe('a model unit the parent corrects on its row', () => {
      async function addRiceCakesInPieces(user: ReturnType<typeof userEvent.setup>) {
        dictate(draftOf([said({ heard: 'des galettes de riz', newFoodName: 'Rice cakes', foodUnit: 'tsp', pieceName: null })]));
        const units = within(within(askingRow()).getByRole('group', { name: 'Unit' }));
        expect(units.getByRole('button', { name: 'tsp' })).toHaveAttribute('aria-pressed', 'true');
        await user.click(units.getByRole('button', { name: 'pieces' }));
      }

      it('should count them in pieces, and teach the food pieces from that amount', async () => {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        await addRiceCakesInPieces(user);
        await user.click(within(askingRow()).getByRole('button', { name: '2' }));
        await user.click(screen.getByRole('button', { name: /^save$/i }));

        expect(savedRows()).toEqual([{ foodId: 'rice-cakes', name: 'Rice cakes', quantity: 2, unit: 'piece', acceptance: 'all' }]);
        expect(mockUpsertFood).toHaveBeenCalledWith('fam-1', expect.objectContaining({ id: 'rice-cakes', unit: 'piece' }));
        expect(mockUpsertFood.mock.calls[0][1]).not.toHaveProperty('pieceName');
      });

      it('should teach nothing from the model when the parent then is not sure', async () => {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        await addRiceCakesInPieces(user);
        await user.click(within(askingRow()).getByRole('button', { name: 'Not sure' }));
        await user.click(screen.getByRole('button', { name: /^save$/i }));

        expect(savedRows()).toEqual([{ foodId: 'rice-cakes', name: 'Rice cakes', quantity: 0, unit: 'piece', acceptance: 'all', amountUnknown: true }]);
        expect(mockUpsertFood).toHaveBeenCalledWith('fam-1', expect.objectContaining({ id: 'rice-cakes' }));
        expect(mockUpsertFood.mock.calls[0][1]).not.toHaveProperty('unit');
        expect(mockUpsertFood.mock.calls[0][1]).not.toHaveProperty('pieceName');
      });

      // Switched away and back, the model's unit is the food's again: taught, even when not sure how much.
      it('should teach the model\'s unit when the parent picks it back, even when not sure', async () => {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        await addRiceCakesInPieces(user);
        await user.click(within(within(askingRow()).getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'tsp' }));
        await user.click(within(askingRow()).getByRole('button', { name: 'Not sure' }));
        await user.click(screen.getByRole('button', { name: /^save$/i }));
        expect(mockUpsertFood).toHaveBeenCalledWith('fam-1', expect.objectContaining({ id: 'rice-cakes', unit: 'tsp' }));
      });

      // The seed's unit is the food's own, as on a strawberry typed in: never the model's ml.
      it('should ask a seed food in its own unit, never the one the model said', () => {
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        dictate(draftOf([said({ heard: 'des fraises', foodId: 'strawberry', newFoodName: 'Strawberry', foodUnit: 'ml', pieceName: 'cup' })]));
        const units = within(within(askingRow()).getByRole('group', { name: 'Unit' }));
        expect(units.getByRole('button', { name: 'strawberries' })).toHaveAttribute('aria-pressed', 'true');
        expect(units.queryByRole('button', { name: 'ml' })).not.toBeInTheDocument();
      });
    });

    // Once answered, the row is where the parent corrects the unit too. That correction must win,
    // even when the parent then is not sure how much.
    it('should drop the model unit once the parent switches the row to another unit', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      addOatBiscuits();
      await user.click(within(askingRow()).getByRole('button', { name: '2' }));

      // Answered, the row stays open: the unit is corrected there.
      await user.click(within(within(screen.getByRole('group', { name: 'Oat biscuits Served' })).getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'tsp' }));
      await user.click(within(screen.getByRole('group', { name: 'Oat biscuits Served' })).getByRole('button', { name: 'Not sure' }));
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(savedRows()).toEqual([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true }]);
      // Not sure teaches no unit (PR A): neither the model's pieces nor the spoons switched to.
      expect(mockUpsertFood.mock.calls[0][1]).not.toHaveProperty('unit');
      expect(mockUpsertFood.mock.calls[0][1]).not.toHaveProperty('pieceName');
    });

    // Picked back, the model's unit is the food's again, its noun with it: « 2 biscuits », never « 2 pieces » for ever after.
    it('should keep the model unit and noun when the parent picks it back', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      addOatBiscuits();
      const units = () => within(within(askingRow()).getByRole('group', { name: 'Unit' }));
      await user.click(units().getByRole('button', { name: 'tsp' }));
      await user.click(units().getByRole('button', { name: 'biscuits' }));
      await user.click(within(askingRow()).getByRole('button', { name: '2' }));
      await user.click(screen.getByRole('button', { name: /^save$/i }));
      expect(savedRows()).toEqual([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece', acceptance: 'all' }]);
      expect(mockUpsertFood).toHaveBeenCalledWith('fam-1', expect.objectContaining({ id: 'oat-biscuits', unit: 'piece', pieceName: BISCUIT }));
    });

    it('should teach a family food with no unit yet its unit and noun, even when not sure how much', async () => {
      mockFoods.list = [familyFood('oat-biscuits')];
      try {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        dictate(draftOf([said({ heard: 'des biscuits', foodId: 'oat-biscuits', newFoodName: 'Oat biscuits' })]));
        await user.click(within(askingRow()).getByRole('button', { name: 'Not sure' }));
        await user.click(screen.getByRole('button', { name: /^save$/i }));

        expect(mockUpdateOwnFields).toHaveBeenCalledWith('fam-1', 'oat-biscuits', { unit: 'piece', pieceName: BISCUIT });
        expect(mockUpsertFood).not.toHaveBeenCalled();
      } finally {
        mockFoods.list = [];
      }
    });

    // Refused, the row says nothing of how much, and still carries how the model said the food is
    // given: a statement about the food, not an amount, so taught.
    it('should teach a family food with no unit yet its unit and noun from a refused row', async () => {
      mockFoods.list = [familyFood('oat-biscuits')];
      try {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
        dictate(draftOf([said({ heard: 'des biscuits', foodId: 'oat-biscuits', newFoodName: 'Oat biscuits' })]));
        await user.click(within(within(askingRow()).getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'Refused' }));
        await user.click(screen.getByRole('button', { name: /^save$/i }));

        expect(savedRows()).toEqual([expect.objectContaining({ foodId: 'oat-biscuits', acceptance: 'refused' })]);
        expect(mockUpdateOwnFields).toHaveBeenCalledWith('fam-1', 'oat-biscuits', { unit: 'piece', pieceName: BISCUIT });
      } finally {
        mockFoods.list = [];
      }
    });

    it('should never give a seed food the unit or noun the model said', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate(draftOf([said({ heard: 'des fraises', foodId: 'strawberry', newFoodName: 'Strawberry', foodUnit: 'ml', pieceName: 'cup' })]));
      await user.click(within(askingRow()).getByRole('button', { name: 'Not sure' }));
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(mockUpdateOwnFields).not.toHaveBeenCalled();
      for (const [, food] of mockUpsertFood.mock.calls as [string, Food][]) {
        expect(food).not.toHaveProperty('unit');
        expect(food).not.toHaveProperty('pieceName');
      }
    });

    // « un tiers d'œuf » arrives as 0.33: it lands on the exact third, prints ⅓ and presses the ⅓ chip.
    it('should land a spoken third of an egg on ⅓', async () => {
      const user = userEvent.setup();
      const catalog = buildCatalog([], FOOD_SEED).map((e) => (e.id === 'egg-whole-boiled' ? { ...e, usageCount: 2, introduced: true } : e));
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate(draftOf([said({ heard: "un tiers d'œuf", foodId: 'egg-whole-boiled', newFoodName: 'Egg', quantity: 0.33, unit: 'piece', foodUnit: null, pieceName: null })], catalog));

      const egg = FOOD_SEED.find((f) => f.id === 'egg-whole-boiled')!;
      const toggle = screen.getByRole('button', { name: `Edit ${egg.name}` });
      expect(toggle).toHaveTextContent('⅓ egg');
      await user.click(toggle);
      const picker = screen.getByRole('group', { name: `${egg.name} Served` });
      expect(within(picker).getByRole('button', { name: '⅓' })).toHaveAttribute('aria-pressed', 'true');
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(savedRows()[0]).toMatchObject({ foodId: 'egg-whole-boiled', quantity: 1 / 3, unit: 'piece' });
    });
  });

  describe('a photo line', () => {
    const PACK = { key: 'pouch', name: 'Pouch', grams: 70, guessed: false };
    const scale = (one: number) => ({ one, steps: 'fraction' as const, estimated: true, pack: PACK });
    const appleAtHalf: MealItem = { foodId: 'apple', name: 'Apple', quantity: 17.5, unit: 'g', acceptance: 'all', scale: scale(35) };
    const pouchCarrot: VoiceQuestion = {
      id: 'q-carrot', heard: 'にんじん', amountOpen: true,
      pick: { kind: 'variant', choices: [
        { foodId: 'carrot', name: 'Carrot', label: 'Carrot', scale: scale(12) },
        { foodId: 'carrot-raw', name: 'Carrot, raw', label: 'Carrot, raw', scale: scale(12) },
      ] },
    };
    const pick = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(within(screen.getByRole('group', { name: '« にんじん » — which one?' })).getByRole('button', { name: 'Carrot' }));
      await user.click(screen.getByRole('button', { name: /^save$/i }));
    };

    it('should put a picked pouch food on its line, at the factor the line is at, and save no line', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ ready: [appleAtHalf], questions: [pouchCarrot] });
      await pick(user);
      expect(savedRows()).toEqual([
        { foodId: 'apple', name: 'Apple', quantity: 17.5, unit: 'g', acceptance: 'all' },
        { foodId: 'carrot', name: 'Carrot', quantity: 6, unit: 'g', acceptance: 'all' },
      ]);
    });

    it('should keep a pouch carrot beside a carrot eaten on its own', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ ready: [{ foodId: 'carrot', name: 'Carrot', quantity: 1, unit: 'tsp' }], questions: [pouchCarrot] });
      await pick(user);
      expect(savedRows().map((r) => [r.foodId, r.quantity, r.unit])).toEqual([['carrot', 1, 'tsp'], ['carrot', 12, 'g']]);
    });

    it('should tell the next analysis which pack each food of the meal came from', () => {
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ ready: [appleAtHalf, { foodId: 'carrot', name: 'Carrot', quantity: 1, unit: 'tsp' }] });
      expect(mockUseVoiceMeal.mock.lastCall![0].context.existingFoodIds).toEqual(['pouch|apple', 'carrot']);
    });
  });

  describe('a new product read from its pack', () => {
    const IRON: Nutrients = {
      energyKcal: 382, proteinG: 3.8, fatG: 0.9, carbsG: 89, fiberG: 0.5, sugarsG: 0, ironMg: 20, calciumMg: 0,
      zincMg: 0, sodiumMg: 170, potassiumMg: 0, vitaminAUgRae: 0, vitaminCMg: 0, vitaminDUg: 0, vitaminB12Ug: 0, folateUg: 0,
    };
    const NAME = 'Rice cracker, apple, iron-fortified';
    const asked = (product: ProductLabel): VoiceQuestion => ({
      id: 'q-senbei', heard: 'りんごハイハイン', amountOpen: true,
      pick: { kind: 'unknown', choices: [{
        foodId: 'rice-cracker-apple-iron-fortified', name: NAME, label: `Add “${NAME}”`, isNew: true,
        ...(product.unit === 'piece' && product.gramsPerPiece !== null ? { unit: 'piece' as const, gramsPerPiece: product.gramsPerPiece } : {}),
        ...(product.unit === 'ml' ? { unit: 'ml' as const } : {}),
        product,
      }] },
    });

    // The day the label was read is part of the saved food: pinned, so the test does not pass by echoing the code.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 2, 14, 12, 30));
    });
    afterEach(() => vi.useRealTimers());

    async function addAndSave(product: ProductLabel, answer?: 'Refused') {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
      dictate({ questions: [asked(product)] });
      // Offered alone, it lands as its row: what the pack gives is checked there, and the amount
      // tapped confirms it, in the unit its label counts it in. A label with no unit asks how it is
      // given first.
      const row = screen.getByRole('group', { name: `${NAME}, not in your list, how much?` });
      expect(within(row).getByText(/^(Label allergens|Allergen list not on the photos)/)).toBeInTheDocument();
      const counted = product.unit === 'ml' ? '50' : product.unit === 'piece' && product.gramsPerPiece !== null ? '1' : '1';
      if (!product.unit) await user.click(screen.getByRole('button', { name: 'Spoons' }));
      await user.click(screen.getByRole('button', { name: answer ?? counted }));
      await user.click(screen.getByRole('button', { name: /^save$/i }));
    }

    it('should create it with its label on Save, and save the meal row without the label', async () => {
      await addAndSave({ nameJa: 'りんごハイハイン', group: 'grain', allergens: ['wheat'], nutrients: IRON, unit: 'piece', gramsPerPiece: 1.7 });

      expect(mockUpsertFood).toHaveBeenCalledWith('fam-1', expect.objectContaining({
        id: 'rice-cracker-apple-iron-fortified', name: NAME, group: 'grain',
        allergens: ['wheat', 'apple'],
        nutrients: IRON, nameJa: 'りんごハイハイン', unit: 'piece', gramsPerPiece: 1.7,
        nutrientSource: 'manual', sourceRef: 'Pack label, read from a photo on 2026-03-14',
        status: 'untried', usageCount: 0, exposureCount: 0,
      }));
      expect(savedRows()).toEqual([{ foodId: 'rice-cracker-apple-iron-fortified', name: NAME, quantity: 1, unit: 'piece', acceptance: 'all' }]);
      expect(savedMeal().items[0]).not.toHaveProperty('product');
    });

    // The allergen list was not on the photos: what the names say is all that is known, never « none ».
    it('should take the allergens its English and Japanese names imply when its allergen list was not on the photos', async () => {
      await addAndSave({ nameJa: 'たまごボーロ', group: 'grain', allergens: null, nutrients: IRON, unit: 'piece', gramsPerPiece: 0.088 });

      const food = mockUpsertFood.mock.calls[0][1] as Food;
      expect(food.allergens).toEqual(['apple', 'egg']);
    });

    it('should create a product she refused on Save, its row served and refused', async () => {
      await addAndSave({ nameJa: 'りんごハイハイン', group: 'grain', allergens: ['wheat'], nutrients: IRON, unit: 'piece', gramsPerPiece: 1.7 }, 'Refused');

      expect(mockUpsertFood).toHaveBeenCalledWith('fam-1', expect.objectContaining({ id: 'rice-cracker-apple-iron-fortified', nutrients: IRON }));
      expect(savedRows()).toEqual([
        { foodId: 'rice-cracker-apple-iron-fortified', name: NAME, quantity: 0, unit: 'piece', acceptance: 'refused', amountUnknown: true },
      ]);
    });

    it('should create a drink counted in millilitres, with no piece weight', async () => {
      await addAndSave({ nameJa: 'りんごジュース', group: 'fruit', allergens: ['apple'], nutrients: IRON, unit: 'ml', gramsPerPiece: null });

      const food = mockUpsertFood.mock.calls[0][1] as Food;
      expect(food).toMatchObject({ unit: 'ml', group: 'fruit' });
      expect(food).not.toHaveProperty('gramsPerPiece');
      expect(savedRows()).toEqual([{ foodId: 'rice-cracker-apple-iron-fortified', name: NAME, quantity: 50, unit: 'ml', acceptance: 'all' }]);
    });

    // The label gave no unit: the parent chose spoons for this row, and the food keeps that choice.
    it('should create it without nutrients or piece weight when the label gives none, spooned as the row was', async () => {
      await addAndSave({ group: 'grain', allergens: [], nutrients: null, gramsPerPiece: null });

      const food = mockUpsertFood.mock.calls[0][1] as Food;
      expect(food).toMatchObject({ group: 'grain', nutrientSource: 'manual', unit: 'tsp' });
      for (const key of ['nutrients', 'gramsPerPiece', 'nameJa']) expect(food).not.toHaveProperty(key);
      expect(savedRows()).toEqual([{ foodId: 'rice-cracker-apple-iron-fortified', name: NAME, quantity: 1, unit: 'tsp', acceptance: 'all' }]);
    });
  });

  it('should create the new food from a first-introduction question as from an unknown food, allergen included', async () => {
    const user = userEvent.setup();
    // A first « du lait »: confirmed, never filled silently. Its way out is named in English.
    const milk: VoiceQuestion = {
      id: 'q-milk',
      heard: 'du lait',
      amountOpen: false,
      quantity: 50,
      unit: 'ml',
      pick: {
        kind: 'variant',
        choices: [
          { foodId: 'milk-whole', name: 'Cow milk, whole', label: 'Cow milk' },
          { foodId: 'milk', name: 'Milk', label: 'Something else: add “Milk”', isNew: true },
        ],
      },
    };
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);

    dictate({ questions: [milk] });
    const question = screen.getByRole('group', { name: '« du lait » — which one?' });
    await user.click(within(question).getByRole('button', { name: 'Something else: add “Milk”' }));
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(mockUpsertFood).toHaveBeenCalledWith('fam-1', expect.objectContaining({ id: 'milk', name: 'Milk', allergens: ['milk'] }));
    expect(mockUpsertFood).not.toHaveBeenCalledWith('fam-1', expect.objectContaining({ id: 'milk-whole' }));
    expect(savedRows()).toEqual([{ foodId: 'milk', name: 'Milk', quantity: 50, unit: 'ml', acceptance: 'all' }]);
  });

  // A variant tapped: the question's card becomes the food's row where it stood, asking how much,
  // the variants kept on it. The tapped button is gone with the card: focus goes to the row.
  it('should turn a question into its food\'s row in place, focused, still asking how much', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);

    dictate({ ready: [kabochaRow], questions: [{ ...egg, afterRows: 0 }] });
    await user.click(within(screen.getByRole('group', { name: "« de l'œuf » — which one?" })).getByRole('button', { name: 'Egg yolk' }));

    const row = screen.getByRole('group', { name: 'Egg yolk (boiled), how much?' });
    expect(row).toHaveFocus();
    expect(row.compareDocumentPosition(screen.getByRole('button', { name: 'Edit Kabocha' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(within(row).getByRole('group', { name: 'Which one' })).getByRole('button', { name: 'Egg yolk' })).toHaveAttribute('aria-pressed', 'true');
    expectWaiting(screen.getByRole('button', { name: 'Save · 1 to answer' }));

    // A wrong variant is swapped on the row, the amount said kept.
    await user.click(within(row).getByRole('button', { name: '1' }));
    await user.click(within(screen.getByRole('group', { name: 'Which one' })).getByRole('button', { name: 'Whole egg' }));
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    expect(savedRows()).toEqual([
      { foodId: 'egg-whole-boiled', name: 'Whole egg (boiled)', quantity: 1, unit: 'tsp', acceptance: 'all' },
      kabochaRow,
    ]);
  });

  it('should move focus to what took a removed question\'s place, never to the page', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);

    dictate({ ready: [kabochaRow], questions: [egg] });
    await user.click(within(screen.getByRole('group', { name: "« de l'œuf » — which one?" })).getByRole('button', { name: 'Remove' }));

    expect(screen.queryByRole('group', { name: "« de l'œuf » — which one?" })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toHaveFocus();
  });

  // Carrot typed in by hand while the dictation was analysed, or its question still open.
  describe('a food already in the meal', () => {
    const carrot: MealItem = { foodId: 'carrot', name: 'Carrot', quantity: 1, unit: 'tsp' };

    it('should not add a second row when a dictated food asking its amount is already there', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[carrot]} />);
      dictate({ questions: [someCarrot] });
      expect(screen.getAllByRole('button', { name: 'Edit Carrot' })).toHaveLength(1);
      await user.click(screen.getByRole('button', { name: /^save$/i }));
      expect(savedRows()).toEqual([carrot]);
    });

    it('should not add a second row when an answer names it', async () => {
      const user = userEvent.setup();
      const carrots: VoiceQuestion = {
        id: 'q-carrots', heard: 'de la carotte', amountOpen: true,
        pick: { kind: 'variant', choices: [{ foodId: 'carrot', name: 'Carrot', label: 'Carrot', seed: true }, { foodId: 'carrot-raw', name: 'Carrot, raw', label: 'Carrot, raw' }] },
      };
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[carrot]} />);
      dictate({ questions: [carrots] });
      await user.click(within(screen.getByRole('group', { name: '« de la carotte » — which one?' })).getByRole('button', { name: 'Carrot' }));
      expect(screen.getAllByRole('button', { name: 'Edit Carrot' })).toHaveLength(1);
      await user.click(screen.getByRole('button', { name: /^save$/i }));
      expect(savedRows()).toEqual([carrot]);
    });
  });

  // The answer's button is gone, and no row is new: focus goes to what took the question's place,
  // never to the page.
  it('should keep focus in the meal when an answer names a food already there', async () => {
    const user = userEvent.setup();
    const carrot: MealItem = { foodId: 'carrot', name: 'Carrot', quantity: 1, unit: 'tsp' };
    const carrots: VoiceQuestion = {
      id: 'q-carrots', heard: 'de la carotte', amountOpen: true,
      pick: { kind: 'variant', choices: [{ foodId: 'carrot', name: 'Carrot', label: 'Carrot', seed: true }, { foodId: 'carrot-raw', name: 'Carrot, raw', label: 'Carrot, raw' }] },
    };
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[carrot]} />);
    dictate({ questions: [carrots] });
    await user.click(within(screen.getByRole('group', { name: '« de la carotte » — which one?' })).getByRole('button', { name: 'Carrot' }));
    expect(screen.getByRole('button', { name: 'Edit Carrot' })).toHaveFocus();
  });

  it('should apply slot and time from a draft when adding', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 20, 30)} />);
    expect(mockUseVoiceMeal.mock.lastCall![0].context.allowSlotTime).toBe(true);

    expect(mockUseVoiceMeal.mock.lastCall![0].context.formTime).toBe('20:30');

    dictate({ ready: [kabochaRow], mealSlot: 'dinner', time: '18:00' });

    expect(screen.getByLabelText(/time/i)).toHaveValue('18:00');
    expect(mockUseVoiceMeal.mock.lastCall![0].context.formTime).toBe('18:00');
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    expect(savedMeal().mealSlot).toBe('dinner');
    const at = savedMeal().timestamp.toDate();
    expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([14, 18, 0]);
  });

  it('should show the Date field and move the meal to the draft day', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    expect(screen.queryByLabelText(/^date$/i)).not.toBeInTheDocument();

    dictate({ ready: [kabochaRow], day: '2026-03-12', time: '18:00', hints: ['day-changed'] });

    expect(screen.getByLabelText(/^date$/i)).toHaveValue('2026-03-12');
    expect(mockUseVoiceMeal.mock.lastCall![0].context.formDay).toBe('2026-03-12');
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    const at = savedMeal().timestamp.toDate();
    expect([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours()]).toEqual([2026, 2, 12, 18]);
  });

  it('should move a copy to the draft day, slot and time', () => {
    render(<EventModal {...baseProps} mode="add" date={new Date(2026, 2, 14, 12, 0)} seed={makeMealEvent()} />);
    expect(mockUseVoiceMeal.mock.lastCall![0].context.allowSlotTime).toBe(true);

    dictate({ ready: [kabochaRow], day: '2026-03-13', time: '08:00', mealSlot: 'breakfast', hints: ['day-changed'] });

    expect(screen.getByLabelText(/^date$/i)).toHaveValue('2026-03-13');
    expect(screen.getByLabelText(/time/i)).toHaveValue('08:00');
  });

  it('should show the Date field and keep the day when the day is unclear', () => {
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);

    dictate({ ready: [kabochaRow], hints: ['day-unclear'] });

    expect(screen.getByLabelText(/^date$/i)).toHaveValue('2026-03-14');
  });

  it('should never change day, slot or time when editing', async () => {
    const user = userEvent.setup();
    render(<EventModal {...baseProps} mode="edit" event={makeMealEvent()} />);
    expect(mockUseVoiceMeal.mock.lastCall![0].context.allowSlotTime).toBe(false);

    // Even a draft that carries them only gains rows in edit mode.
    dictate({
      ready: [kabochaRow], day: '2026-03-30', mealSlot: 'breakfast', time: '08:00',
      hints: ['day-changed', 'day-unclear'],
    });

    expect(screen.getByRole('button', { name: 'Edit Kabocha' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^date$/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/time/i)).toHaveValue('18:00');
    await user.click(screen.getByRole('button', { name: /^update$/i }));

    const updates = mockUpdateEvent.mock.calls[0][2] as SavedMeal;
    expect(updates.mealSlot).toBe('dinner');
    const at = updates.timestamp.toDate();
    expect([at.getMonth(), at.getDate(), at.getHours()]).toEqual([3, 1, 18]);
    expect(updates.items.map((i) => i.foodId)).toEqual(['carrot', 'rice', 'kabocha']);
  });

  it('should keep questions attached after a row is removed', async () => {
    const user = userEvent.setup();
    const initialItems: MealItem[] = [
      { foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp' },
      { foodId: 'kabocha', name: 'Kabocha', quantity: 1, unit: 'tsp' },
    ];
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={initialItems} />);

    dictate({ questions: [someCarrot, egg] });
    await user.click(screen.getByRole('button', { name: 'Edit Rice' }));
    await user.click(screen.getByRole('button', { name: 'Remove Rice' }));

    await user.click(within(askingCarrot()).getByRole('button', { name: '2' }));
    const eggQuestion = screen.getByRole('group', { name: "« de l'œuf » — which one?" });
    expectWaiting(screen.getByRole('button', { name: 'Save · 1 to answer' }));

    await user.click(within(eggQuestion).getByRole('button', { name: 'Egg yolk' }));
    const eggAmount = screen.getByRole('group', { name: 'Egg yolk (boiled), how much?' });
    await user.click(within(eggAmount).getByRole('button', { name: '½' }));

    await user.click(screen.getByRole('button', { name: /^save$/i }));
    expect(savedRows()).toEqual([
      { foodId: 'kabocha', name: 'Kabocha', quantity: 1, unit: 'tsp' },
      { foodId: 'carrot', name: 'Carrot', quantity: 2, unit: 'tsp', acceptance: 'all' },
      { foodId: 'egg-yolk', name: 'Egg yolk (boiled)', quantity: 0.5, unit: 'tsp', acceptance: 'all' },
    ]);
  });

  it('should still save a meal entered by hand, once it says how much', async () => {
    const user = userEvent.setup();
    render(
      <VisibleEventTypesProvider hidden={[]}>
        <EventModal {...baseProps} mode="add" date={new Date(2026, 2, 14, 12, 0)} />
      </VisibleEventTypesProvider>,
    );

    await user.click(screen.getByRole('button', { name: /meals/i }));
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeInTheDocument();
    await user.type(screen.getByRole('combobox', { name: /add food/i }), 'Kabocha{Enter}');
    // The row is open: no amount is ever invented, so Save waits for one.
    expectWaiting(screen.getByRole('button', { name: 'Save · 1 to answer' }));
    await user.click(within(screen.getByRole('group', { name: 'Kabocha, boiled Served' })).getByRole('button', { name: '2' }));
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(mockAddEvent).toHaveBeenCalledOnce();
    const saved = savedMeal();
    expect(saved.mealSlot).toBe('lunch');
    // Eaten, all of it, unless the parent says otherwise: the row starts there.
    expect(saved.items).toEqual([
      expect.objectContaining({ foodId: 'kabocha', quantity: 2, unit: 'tsp', acceptance: 'all' }),
    ]);
    expect(mockUpsertFood).toHaveBeenCalledWith('fam-1', expect.objectContaining({ id: 'kabocha' }));
    expect(mockUpdateFood).toHaveBeenCalledWith('fam-1', 'kabocha', expect.anything());
  });

  describe('saving amounts', () => {
    const openRow: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' };
    const eggThird: MealItem = { foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 1 / 3, unit: 'piece' };
    const save = async () => userEvent.setup().click(screen.getByRole('button', { name: /^save$/i }));

    it('should block Save while a food has no amount', async () => {
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[openRow]} />);

      const blocked = screen.getByRole('button', { name: 'Save · 1 to answer' });
      expectWaiting(blocked);
      await userEvent.setup().click(blocked);
      expect(mockAddEvent).not.toHaveBeenCalled();
    });

    it('should save the amount typed when Save is tapped with the field still focused', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[openRow]} />);

      const field = within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('textbox', { name: 'Amount' });
      await user.type(field, '15');
      expect(field).toHaveFocus();
      // Nothing is recorded while typing: the row still asks, and Save still says so.
      const blocked = screen.getByRole('button', { name: 'Save · 1 to answer' });
      expectWaiting(blocked);

      // Leaving the field records the amount before the tap lands, so this one tap saves.
      await user.click(blocked);

      expect(mockAddEvent).toHaveBeenCalledOnce();
      expect(savedRows()).toEqual([{ foodId: 'kabocha', name: 'Kabocha', quantity: 15, unit: 'tsp', acceptance: 'all' }]);
    });

    it('should save a refused food with no amount', async () => {
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)}
        initialItems={[{ ...openRow, acceptance: 'refused' }]} />);

      expect(screen.getByRole('button', { name: /^save$/i })).toBeEnabled();
      await save();

      expect(savedRows()).toEqual([
        { foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp', acceptance: 'refused', amountUnknown: true },
      ]);
      expect(mockUpdateFood).not.toHaveBeenCalledWith('fam-1', 'kabocha', { lastAmount: expect.anything() });
    });

    it('should never write the in-memory fields of a row', async () => {
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)}
        initialItems={[{ ...eggThird, remembered: true, pieceGrams: 6 }]} />);
      await save();

      expect(Object.keys(savedRows()[0]).sort()).toEqual(['foodId', 'name', 'quantity', 'unit']);
    });

    it('should remember the amount given', async () => {
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[eggThird]} />);
      await save();

      expect(mockUpdateFood).toHaveBeenCalledWith('fam-1', 'egg-whole-boiled',
        { lastAmount: { quantity: 1 / 3, unit: 'piece', at: expect.anything() } });
    });

    it('should remember the amount changed on an edited meal', async () => {
      const user = userEvent.setup();
      const meal = { ...makeMealEvent(), items: [eggThird] };
      render(<EventModal {...baseProps} mode="edit" event={meal} />);
      await user.click(screen.getByRole('button', { name: 'Edit Whole egg' }));
      await user.click(within(screen.getByRole('group', { name: 'Whole egg Served' })).getByRole('button', { name: '½' }));
      await user.click(screen.getByRole('button', { name: /^update$/i }));

      expect(mockUpdateFood).toHaveBeenCalledWith('fam-1', 'egg-whole-boiled',
        { lastAmount: { quantity: 0.5, unit: 'piece', at: expect.anything() } });
    });

    // History is not rewritten: only a row added now starts as eaten, all of it.
    it('should leave a stored row without acceptance unset when its meal is edited', async () => {
      const user = userEvent.setup();
      const meal = { ...makeMealEvent(), items: [eggThird] };
      render(<EventModal {...baseProps} mode="edit" event={meal} />);
      await user.click(screen.getByRole('button', { name: 'Edit Whole egg' }));
      await user.click(within(screen.getByRole('group', { name: 'Whole egg Served' })).getByRole('button', { name: '½' }));
      await user.click(screen.getByRole('button', { name: /^update$/i }));

      expect((mockUpdateEvent.mock.calls[0][2] as SavedMeal).items[0]).not.toHaveProperty('acceptance');
    });

    describe('an old meal whose amount the old default invented', () => {
      // Saved before this change: « 1 tsp » of a family food nobody counted in spoons.
      const oldBiscuits = (): MealEvent => ({
        ...makeMealEvent(), reaction: undefined, items: [{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 1, unit: 'tsp' }],
      });
      const lastAmountWrites = () => mockUpdateFood.mock.calls.filter(([, , data]) => 'lastAmount' in (data as object));

      beforeEach(() => {
        mockFoods.list = [familyFood('oat-biscuits')];
      });
      afterEach(() => {
        mockFoods.list = [];
      });

      it('should teach and remember nothing when the meal is updated as it was', async () => {
        render(<EventModal {...baseProps} mode="edit" event={oldBiscuits()} />);
        await userEvent.setup().click(screen.getByRole('button', { name: /^update$/i }));

        expect(savedRows(mockUpdateEvent.mock.calls[0][2] as SavedMeal)).toEqual([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 1, unit: 'tsp' }]);
        expect(mockUpdateOwnFields).not.toHaveBeenCalled();
        expect(lastAmountWrites()).toEqual([]);
      });

      it('should teach and remember nothing when the meal is copied as it was', async () => {
        render(<EventModal {...baseProps} mode="add" date={new Date(2026, 2, 14, 12, 0)} seed={oldBiscuits()} />);
        await save();

        expect(savedRows()).toEqual([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 1, unit: 'tsp' }]);
        expect(mockUpdateOwnFields).not.toHaveBeenCalled();
        expect(lastAmountWrites()).toEqual([]);
      });

      describe('counted in pieces, with no piece weight yet', () => {
        const oldPieces = (): MealEvent => ({
          ...oldBiscuits(), items: [{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece' }],
        });

        it('should keep the weight typed on an edited meal, and learn no unit from its kept row', async () => {
          const user = userEvent.setup();
          render(<EventModal {...baseProps} mode="edit" event={oldPieces()} />);
          await user.type(screen.getByRole('textbox', { name: 'One piece weighs (g)' }), '6');
          await user.click(screen.getByRole('button', { name: /^update$/i }));

          expect(mockUpdateOwnFields).toHaveBeenCalledTimes(1);
          expect(mockUpdateOwnFields).toHaveBeenCalledWith('fam-1', 'oat-biscuits', { gramsPerPiece: 6 });
          expect(lastAmountWrites()).toEqual([]);
        });

        it('should keep the weight typed on a copied meal, and learn no unit from its kept row', async () => {
          const user = userEvent.setup();
          render(<EventModal {...baseProps} mode="add" date={new Date(2026, 2, 14, 12, 0)} seed={oldPieces()} />);
          await user.type(screen.getByRole('textbox', { name: 'One piece weighs (g)' }), '6');
          await user.click(screen.getByRole('button', { name: /^save$/i }));

          expect(mockUpdateOwnFields).toHaveBeenCalledTimes(1);
          expect(mockUpdateOwnFields).toHaveBeenCalledWith('fam-1', 'oat-biscuits', { gramsPerPiece: 6 });
          expect(lastAmountWrites()).toEqual([]);
        });
      });

      it('should learn and remember the amount once the parent changes it to 2 pieces', async () => {
        const user = userEvent.setup();
        render(<EventModal {...baseProps} mode="edit" event={oldBiscuits()} />);
        await user.click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
        await user.click(within(screen.getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'pieces' }));
        await user.click(within(screen.getByRole('group', { name: 'Oat biscuits Served' })).getByRole('button', { name: '2' }));
        await user.click(screen.getByRole('button', { name: /^update$/i }));

        expect(savedRows(mockUpdateEvent.mock.calls[0][2] as SavedMeal)).toEqual([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece' }]);
        expect(mockUpdateOwnFields).toHaveBeenCalledWith('fam-1', 'oat-biscuits', { unit: 'piece' });
        expect(mockUpdateFood).toHaveBeenCalledWith('fam-1', 'oat-biscuits',
          { lastAmount: { quantity: 2, unit: 'piece', at: expect.anything() } });
      });
    });

    it('should not remember the amount of a meal dated before the food was last tried', async () => {
      mockFoods.list = [{ ...familyFood('egg-whole-boiled'), lastTriedAt: Timestamp.fromDate(new Date(2026, 2, 15, 8, 0)) }];
      try {
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[eggThird]} />);
        await save();

        expect(mockAddEvent).toHaveBeenCalledOnce();
        expect(mockUpdateFood).not.toHaveBeenCalledWith('fam-1', 'egg-whole-boiled', { lastAmount: expect.anything() });
      } finally {
        mockFoods.list = [];
      }
    });

    it('should store the oat biscuits in pieces with their weight', async () => {
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)}
        initialItems={[{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece', pieceGrams: 6 }]} />);
      await save();

      expect(mockUpsertFood).toHaveBeenCalledWith('fam-1',
        expect.objectContaining({ id: 'oat-biscuits', unit: 'piece', gramsPerPiece: 6 }));
      expect(savedRows()).toEqual([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece' }]);
    });

    it('should give an existing family food its unit and weight, never a seed food', async () => {
      mockFoods.list = [{ ...familyFood('oat-biscuits') }];
      try {
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)}
          initialItems={[
            { foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece', pieceGrams: 6 },
            { ...eggThird, pieceGrams: 60 },
          ]} />);
        await save();

        expect(mockUpdateOwnFields).toHaveBeenCalledTimes(1);
        expect(mockUpdateOwnFields).toHaveBeenCalledWith('fam-1', 'oat-biscuits', { unit: 'piece', gramsPerPiece: 6 });
      } finally {
        mockFoods.list = [];
      }
    });

    it('should keep the amount of a refused row that had one', async () => {
      const meal = { ...makeMealEvent(), items: [{ foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp' as const, acceptance: 'refused' as const }] };
      render(<EventModal {...baseProps} mode="edit" event={meal} />);
      await userEvent.setup().click(screen.getByRole('button', { name: /^update$/i }));

      const [saved] = mockUpdateEvent.mock.calls[0][2].items as MealItem[];
      expect(saved).toMatchObject({ quantity: 2, unit: 'tsp', acceptance: 'refused' });
      expect(saved).not.toHaveProperty('amountUnknown');
    });

    it('should let Not sure complete a food whose unit is asked, and learn no unit from it', async () => {
      const user = userEvent.setup();
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)}
        initialItems={[{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', unitOpen: true, amountOpen: true, acceptance: 'all' }]} />);
      expectWaiting(screen.getByRole('button', { name: 'Save · 1 to answer' }));

      await user.click(screen.getByRole('button', { name: 'Not sure' }));
      expect(screen.getByRole('button', { name: /^save$/i })).toBeEnabled();
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      expect(savedRows()).toEqual([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true }]);
      expect(mockUpsertFood.mock.calls[0][1]).not.toHaveProperty('unit');
      expect(mockUpdateOwnFields).not.toHaveBeenCalled();
    });

    it('should still ask the unit of a not-sure row, kept open, and learn the unit then chosen', async () => {
      mockFoods.list = [familyFood('oat-biscuits')];
      try {
        const user = userEvent.setup();
        render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)}
          initialItems={[{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', unitOpen: true, amountOpen: true, acceptance: 'all' }]} />);
        await user.click(screen.getByRole('button', { name: 'Not sure' }));
        expect(screen.getByRole('button', { name: /^save$/i })).toBeEnabled();

        expect(within(screen.getByRole('group', { name: 'Oat biscuits Served' })).queryByRole('button', { name: '1' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Pieces' }));
        await user.click(within(screen.getByRole('group', { name: 'Oat biscuits Served' })).getByRole('button', { name: '2' }));
        await user.click(screen.getByRole('button', { name: /^save$/i }));

        expect(savedRows()).toEqual([{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece', acceptance: 'all' }]);
        expect(mockUpdateOwnFields).toHaveBeenCalledWith('fam-1', 'oat-biscuits', { unit: 'piece' });
        expect(mockUpdateOwnFields).not.toHaveBeenCalledWith('fam-1', 'oat-biscuits', { unit: 'tsp' });
      } finally {
        mockFoods.list = [];
      }
    });

    it('should learn no unit from an old edited row with no amount', async () => {
      mockFoods.list = [familyFood('oat-biscuits')];
      try {
        const meal = { ...makeMealEvent(), items: [{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp' as const }] };
        render(<EventModal {...baseProps} mode="edit" event={meal} />);
        await userEvent.setup().click(screen.getByRole('button', { name: /^update$/i }));
        expect(mockUpdateOwnFields).not.toHaveBeenCalled();
      } finally {
        mockFoods.list = [];
      }
    });

    // A stored meal keeps no « unit asked »: on edit, a row with no amount of a food of unknown unit
    // holds a placeholder teaspoon, which the first amount given would teach the food.
    describe('an old row with no amount of a food of unknown unit', () => {
      const biscuits = (row: Partial<MealItem>) => ({
        ...makeMealEvent(), items: [{ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp' as const, ...row }],
      });
      afterEach(() => {
        mockFoods.list = [];
        mockFoods.loading = false;
      });

      it.each([
        ['not sure', { amountUnknown: true as const, acceptance: 'all' as const }],
        ['refused', { acceptance: 'refused' as const }],
      ])('should ask how it is given before any amount on a %s row, and never teach the placeholder', async (_name, row) => {
        mockFoods.list = [familyFood('oat-biscuits')];
        const user = userEvent.setup();
        render(<EventModal {...baseProps} mode="edit" event={biscuits(row)} />);
        await user.click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
        const picker = () => within(screen.getByRole('group', { name: 'Oat biscuits Served' }));
        expect(picker().queryByRole('button', { name: '2' })).not.toBeInTheDocument();

        // She ate it after all (a refused row's amount teaches nothing), and how much.
        await user.click(within(screen.getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'All' }));
        await user.click(picker().getByRole('button', { name: 'Pieces' }));
        await user.click(picker().getByRole('button', { name: '2' }));
        await user.click(screen.getByRole('button', { name: /^update$/i }));

        expect(mockUpdateOwnFields).toHaveBeenCalledWith('fam-1', 'oat-biscuits', { unit: 'piece' });
        expect(mockUpdateOwnFields).not.toHaveBeenCalledWith('fam-1', 'oat-biscuits', expect.objectContaining({ unit: 'tsp' }));
      });

      // The catalog arrives after the form opens. Until then a food that is not a seed food may have no
      // unit: it is asked, so no teaspoon chip can be taken and taught meanwhile, whatever the timing.
      it.each([
        ['not sure', { amountUnknown: true as const, acceptance: 'all' as const }],
        ['refused', { acceptance: 'refused' as const }],
      ])('should ask how it is given on a %s row while the catalog loads, and never teach the placeholder', async (_name, row) => {
        mockFoods.loading = true;
        const user = userEvent.setup();
        const { rerender } = render(<EventModal {...baseProps} mode="edit" event={biscuits(row)} />);
        await user.click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
        const picker = () => within(screen.getByRole('group', { name: 'Oat biscuits Served' }));
        expect(picker().queryByRole('button', { name: '2' })).not.toBeInTheDocument();
        await user.click(within(screen.getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'All' }));
        await user.click(picker().getByRole('button', { name: 'Pieces' }));
        await user.click(picker().getByRole('button', { name: '2' }));

        mockFoods.loading = false;
        mockFoods.list = [familyFood('oat-biscuits')];
        rerender(<EventModal {...baseProps} mode="edit" event={biscuits(row)} />);
        await user.click(screen.getByRole('button', { name: /^update$/i }));

        expect(mockUpdateOwnFields).toHaveBeenCalledWith('fam-1', 'oat-biscuits', { unit: 'piece' });
        expect(mockUpdateOwnFields).not.toHaveBeenCalledWith('fam-1', 'oat-biscuits', expect.objectContaining({ unit: 'tsp' }));
      });

      it('should offer the amount at once on a row left as it was, once the catalog gives the food a unit', async () => {
        mockFoods.loading = true;
        const { rerender } = render(<EventModal {...baseProps} mode="edit" event={biscuits({ amountUnknown: true })} />);
        mockFoods.loading = false;
        mockFoods.list = [{ ...familyFood('oat-biscuits'), unit: 'tsp' }];
        rerender(<EventModal {...baseProps} mode="edit" event={biscuits({ amountUnknown: true })} />);
        await userEvent.setup().click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
        expect(within(screen.getByRole('group', { name: 'Oat biscuits Served' })).getByRole('button', { name: '2' })).toBeInTheDocument();
      });

      it('should keep what the parent chose while the catalog loaded', async () => {
        mockFoods.loading = true;
        const user = userEvent.setup();
        const { rerender } = render(<EventModal {...baseProps} mode="edit" event={biscuits({ amountUnknown: true })} />);
        await user.click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
        await user.click(within(screen.getByRole('group', { name: 'Oat biscuits Served' })).getByRole('button', { name: 'Pieces' }));
        mockFoods.loading = false;
        mockFoods.list = [{ ...familyFood('oat-biscuits'), unit: 'tsp' }];
        rerender(<EventModal {...baseProps} mode="edit" event={biscuits({ amountUnknown: true })} />);
        expect(screen.getByRole('textbox', { name: 'Amount' }).parentElement).toHaveTextContent('pieces');
      });

      // Only the placeholder is asked again: a unit other than a teaspoon was the parent's.
      it('should keep the unit of a stored not-sure row that is not a teaspoon', async () => {
        mockFoods.list = [familyFood('oat-biscuits')];
        render(<EventModal {...baseProps} mode="edit" event={biscuits({ amountUnknown: true, unit: 'piece' })} />);
        await userEvent.setup().click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
        const picker = within(screen.getByRole('group', { name: 'Oat biscuits Served' }));
        expect(picker.getByRole('button', { name: '2' })).toBeInTheDocument();
        expect(picker.getByRole('textbox', { name: 'Amount' }).parentElement).toHaveTextContent('pieces');
      });

      it('should never ask the unit of a seed food', async () => {
        const meal = { ...makeMealEvent(), items: [{ foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp' as const, amountUnknown: true as const }] };
        mockFoods.loading = true;
        render(<EventModal {...baseProps} mode="edit" event={meal} />);
        await userEvent.setup().click(screen.getByRole('button', { name: 'Edit Kabocha' }));
        expect(within(screen.getByRole('group', { name: 'Kabocha Served' })).getByRole('button', { name: '2' })).toBeInTheDocument();
      });

      it('should offer the amount at once for a food whose unit is known', async () => {
        mockFoods.list = [{ ...familyFood('oat-biscuits'), unit: 'piece' }];
        render(<EventModal {...baseProps} mode="edit" event={biscuits({ amountUnknown: true })} />);
        await userEvent.setup().click(screen.getByRole('button', { name: 'Edit Oat biscuits' }));
        expect(within(screen.getByRole('group', { name: 'Oat biscuits Served' })).getByRole('button', { name: '2' })).toBeInTheDocument();
      });

      it('should save it unchanged when it is left as it was', async () => {
        mockFoods.list = [familyFood('oat-biscuits')];
        render(<EventModal {...baseProps} mode="edit" event={biscuits({ amountUnknown: true, acceptance: 'all' })} />);
        await userEvent.setup().click(screen.getByRole('button', { name: /^update$/i }));
        const [saved] = mockUpdateEvent.mock.calls[0][2].items as MealItem[];
        expect(saved).toMatchObject({ foodId: 'oat-biscuits', quantity: 0, unit: 'tsp', amountUnknown: true, acceptance: 'all' });
        expect(saved).not.toHaveProperty('unitOpen');
        expect(mockUpdateOwnFields).not.toHaveBeenCalled();
      });
    });

    it('should keep an old teaspoon egg answered on edit', async () => {
      const meal = { ...makeMealEvent(), items: [{ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 1, unit: 'tsp' as const }] };
      render(<EventModal {...baseProps} mode="edit" event={meal} />);

      const update = screen.getByRole('button', { name: /^update$/i });
      expect(update).toBeEnabled();
      await userEvent.setup().click(update);

      expect(mockUpdateEvent.mock.calls[0][2].items).toEqual([
        expect.objectContaining({ foodId: 'egg-whole-boiled', quantity: 1, unit: 'tsp' }),
      ]);
      expect(mockUpdateEvent.mock.calls[0][2].items[0]).not.toHaveProperty('amountUnknown');
    });

    it('should never block on, nor remember, a photo line amount', async () => {
      const line: MealItem = {
        foodId: 'kabocha', name: 'Kabocha', quantity: 2, unit: 'tsp',
        scale: { one: 1, steps: 'fraction', estimated: false },
      };
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[line]} />);

      expect(screen.getByRole('button', { name: /^save$/i })).toBeEnabled();
      await save();

      expect(mockAddEvent).toHaveBeenCalledOnce();
      expect(mockUpdateFood).not.toHaveBeenCalledWith('fam-1', 'kabocha', { lastAmount: expect.anything() });
    });

    it('should still end saved when remembering the amount fails', async () => {
      mockUpdateFood.mockImplementation((_family: string, _id: string, data: Record<string, unknown>) =>
        'lastAmount' in data ? Promise.reject(new Error('rules')) : Promise.resolve());
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} initialItems={[eggThird]} />);
      await save();

      expect(mockUpdateFood).toHaveBeenCalledWith('fam-1', 'egg-whole-boiled', { lastAmount: expect.anything() });
      expect(warn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ message: 'rules' }));
      warn.mockRestore();
      expect(await screen.findByText(/saved/i)).toBeInTheDocument();
      expect(screen.queryByText(/could not save/i)).not.toBeInTheDocument();
      expect(mockAddEvent).toHaveBeenCalledOnce();
    });
  });
});

describe('EventModal — meal slot', () => {
  const addMeal = { ...baseProps, mode: 'add' as const, initialType: 'meal' as const };

  beforeEach(() => {
    vi.clearAllMocks();
    mockFoods.loading = false;
    mockUseVoiceMeal.mockImplementation(() => voiceState());
    mockAddEvent.mockResolvedValue({ id: 'meal-1' });
    mockUpdateEvent.mockResolvedValue(undefined);
  });

  const openAt = (h: number, m = 0) =>
    render(
      <EventModal
        {...addMeal}
        date={new Date(2026, 2, 14, h, m)}
        initialItems={[{ foodId: 'rice', name: 'Rice', quantity: 1, unit: 'tsp' }]}
      />,
    );
  const setTime = async (user: ReturnType<typeof userEvent.setup>, value: string) => {
    const input = screen.getByLabelText(/time/i);
    await user.clear(input);
    await user.type(input, value);
  };
  const save = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: /^save$/i }));

  it('should open on the slot nearest the form time', async () => {
    const user = userEvent.setup();
    openAt(18, 30);
    await save(user);
    expect(savedMeal().mealSlot).toBe('dinner');
  });

  it('should keep lunch at noon', async () => {
    const user = userEvent.setup();
    openAt(12);
    await save(user);
    expect(savedMeal().mealSlot).toBe('lunch');
  });

  it('should follow a time change', async () => {
    const user = userEvent.setup();
    openAt(12);
    await setTime(user, '07:30');
    await save(user);
    expect(savedMeal().mealSlot).toBe('breakfast');
  });

  it('should stop following once a slot is picked', async () => {
    const user = userEvent.setup();
    openAt(12);
    await user.click(screen.getByText('Snack'));
    await setTime(user, '19:00');
    await save(user);
    expect(savedMeal().mealSlot).toBe('snack');
  });

  it('should take the slot from a dictated time when no slot is said', async () => {
    const user = userEvent.setup();
    openAt(12);
    dictate({ ready: [kabochaRow], time: '08:00' });
    await save(user);
    expect(savedMeal().mealSlot).toBe('breakfast');
  });

  it('should keep a dictated slot when the time changes afterwards', async () => {
    const user = userEvent.setup();
    openAt(12);
    dictate({ ready: [kabochaRow], mealSlot: 'dinner' });
    await setTime(user, '08:00');
    await save(user);
    expect(savedMeal().mealSlot).toBe('dinner');
  });

  it('should never re-slot an edited meal when its time changes', async () => {
    const user = userEvent.setup();
    render(<EventModal {...baseProps} mode="edit" event={makeMealEvent()} />);
    await setTime(user, '08:00');
    await user.click(screen.getByRole('button', { name: /^update$/i }));
    expect((mockUpdateEvent.mock.calls[0][2] as SavedMeal).mealSlot).toBe('dinner');
  });
  it('should keep the slot of a copied meal when the time changes', async () => {
    const user = userEvent.setup();
    const snack: MealEvent = {
      ...makeMealEvent(),
      mealSlot: 'snack',
      timestamp: Timestamp.fromDate(new Date(2026, 3, 1, 10, 0)),
    };
    render(<EventModal {...baseProps} mode="add" date={new Date(2026, 2, 14, 10, 0)} seed={snack} />);
    await setTime(user, '10:15');
    await save(user);
    expect(savedMeal().mealSlot).toBe('snack');
  });

  it('should let a dictated slot beat a dictated time in the same draft', async () => {
    const user = userEvent.setup();
    openAt(12);
    dictate({ ready: [kabochaRow], mealSlot: 'snack', time: '17:30' });
    await save(user);
    expect(savedMeal().mealSlot).toBe('snack');
  });

  it('should leave the slot alone when the time is cleared', async () => {
    const user = userEvent.setup();
    openAt(18, 30);
    await user.clear(screen.getByLabelText(/time/i));
    expect(screen.getByRole('button', { name: 'Dinner' }).className).toMatch(/segmentActive/);
  });
});

describe('EventModal — acceptance and exposure', () => {
  const addMeal = { ...baseProps, mode: 'add' as const, initialType: 'meal' as const };
  const liver = (acceptance: MealItem['acceptance']): MealItem =>
    ({ foodId: 'liver', name: 'Liver', quantity: 1, unit: 'tsp', acceptance });
  /** The counters written for one food, across every updateFood call. */
  // The counters and statuses only: the amount remembered for a food is its own write, covered apart.
  const updatesFor = (foodId: string) =>
    mockUpdateFood.mock.calls.filter((c) => c[1] === foodId).map((c) => c[2] as Record<string, unknown>)
      .filter((data) => !('lastAmount' in data));

  beforeEach(() => {
    vi.clearAllMocks();
    mockFoods.loading = false;
    mockFoods.list = [];
    mockUseVoiceMeal.mockImplementation(() => voiceState());
    mockAddEvent.mockResolvedValue({ id: 'meal-1' });
    mockUpdateEvent.mockResolvedValue(undefined);
    mockUpsertFood.mockResolvedValue(undefined);
    mockUpdateFood.mockResolvedValue(undefined);
  });

  it('should not move lastTriedAt back when the meal is back-dated', async () => {
    mockFoods.list = [{
      id: 'liver', name: 'Liver', group: 'protein', allergens: [], gramsPerTsp: 5, minStage: 1,
      status: 'safe', usageCount: 2, exposureCount: 2,
      firstTriedAt: Timestamp.fromDate(new Date(2026, 2, 5, 12, 0)),
      lastTriedAt: Timestamp.fromDate(new Date(2026, 2, 20, 12, 0)),
      reactionEventIds: [], nutrientSource: 'seed',
    }];
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    dictate({ ready: [liver('all')] });
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    const write = updatesFor('liver')[0];
    expect(write).toHaveProperty('exposureCount');
    expect(write).toHaveProperty('usageCount');
    expect(write).not.toHaveProperty('lastTriedAt');
    expect(write).not.toHaveProperty('firstTriedAt');
  });

  it('should count only usage for a food the baby refused', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    dictate({ ready: [liver('refused')] });
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    const updates = updatesFor('liver');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toEqual({ usageCount: increment(1) });
  });

  it('should count a food eaten in one item and refused in another as an exposure', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    dictate({ ready: [liver('refused'), liver('half')] });
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(updatesFor('liver')[0]).toEqual(expect.objectContaining({
      usageCount: expect.anything(), exposureCount: expect.anything(),
      lastTriedAt: expect.anything(), firstTriedAt: expect.anything(),
    }));
  });

  it('should count a tasted food as an exposure', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 2, 14, 12, 0)} />);
    dictate({ ready: [liver('taste')] });
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(updatesFor('liver')[0]).toHaveProperty('exposureCount');
  });

  it('should count only usage for a refused food added on edit', async () => {
    const user = userEvent.setup();
    render(<EventModal {...baseProps} mode="edit" event={makeMealEvent()} />);
    dictate({ ready: [liver('refused')] });
    await user.click(screen.getByRole('button', { name: /^update$/i }));

    // The meal carries a reaction, so attribution writes liver's status too: look at the counters only.
    const updates = updatesFor('liver');
    expect(updates.some((u) => 'usageCount' in u)).toBe(true);
    for (const u of updates) {
      expect(u).not.toHaveProperty('exposureCount');
      expect(u).not.toHaveProperty('lastTriedAt');
      expect(u).not.toHaveProperty('firstTriedAt');
    }
  });

  describe('correcting a refusal on a saved meal', () => {
    const storedMeal = (acceptance: MealItem['acceptance']): MealEvent => ({
      ...makeMealEvent(),
      reaction: undefined,
      items: [{ foodId: 'liver', name: 'Liver', quantity: 1, unit: 'tsp', acceptance }],
    });
    const exposureWrites = () => updatesFor('liver').filter((u) => 'exposureCount' in u);

    it('should count the exposure once when a refused food turns out eaten', async () => {
      const user = userEvent.setup();
      render(<EventModal {...baseProps} mode="edit" event={storedMeal('refused')} />);
      dictate({ ready: [liver('all')] });
      await user.click(screen.getByRole('button', { name: /^update$/i }));

      const writes = exposureWrites();
      expect(writes).toHaveLength(1);
      expect(writes[0]).toHaveProperty('firstTriedAt');
      // Already counted as used when it was refused.
      expect(writes[0]).not.toHaveProperty('usageCount');
    });

    it('should count the exposure once when a refused row is changed to all', async () => {
      const user = userEvent.setup();
      render(<EventModal {...baseProps} mode="edit" event={storedMeal('refused')} />);
      await user.click(screen.getByRole('button', { name: 'Edit Liver' }));
      await user.click(within(screen.getByRole('group', { name: 'She ate' })).getByRole('button', { name: 'All' }));
      await user.click(screen.getByRole('button', { name: /^update$/i }));

      const writes = updatesFor('liver');
      expect(writes.filter((u) => 'exposureCount' in u)).toHaveLength(1);
      expect(writes).toHaveLength(1);
      expect(writes[0]).toEqual(expect.objectContaining({
        exposureCount: expect.anything(), lastTriedAt: expect.anything(), firstTriedAt: expect.anything(),
      }));
      for (const u of writes) expect(u).not.toHaveProperty('usageCount');
    });

    it('should not count again when a meal that was eaten is saved unchanged', async () => {
      const user = userEvent.setup();
      render(<EventModal {...baseProps} mode="edit" event={storedMeal('all')} />);
      await user.click(screen.getByRole('button', { name: /^update$/i }));

      expect(updatesFor('liver')).toEqual([]);
    });

    it('should not count an exposure when a refused meal is saved unchanged', async () => {
      const user = userEvent.setup();
      render(<EventModal {...baseProps} mode="edit" event={storedMeal('refused')} />);
      await user.click(screen.getByRole('button', { name: /^update$/i }));

      expect(updatesFor('liver')).toEqual([]);
    });
  });
});

describe('EventModal — food age hint', () => {
  const addMeal = { ...baseProps, mode: 'add' as const, initialType: 'meal' as const };
  const birthDate = new Date(2026, 0, 1);

  beforeEach(() => {
    vi.clearAllMocks();
    mockFoods.loading = false;
    mockFoods.list = [];
    mockUseVoiceMeal.mockImplementation(() => voiceState());
    mockAddEvent.mockResolvedValue({ id: 'meal-1' });
    mockUpsertFood.mockResolvedValue(undefined);
    mockUpdateFood.mockResolvedValue(undefined);
  });

  it('should show the age floor under the row when the baby is younger than the floor', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 9, 1, 12, 0)} babyBirthDate={birthDate} />);
    await user.type(screen.getByRole('combobox', { name: /add food/i }), 'Honey{Enter}');
    expect(screen.getByText(/^From 12 months\./)).toBeInTheDocument();
  });

  it('should show no age floor once the baby has reached it', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2027, 0, 15, 12, 0)} babyBirthDate={birthDate} />);
    await user.type(screen.getByRole('combobox', { name: /add food/i }), 'Honey{Enter}');
    expect(screen.getByRole('button', { name: 'Edit Honey' })).toBeInTheDocument();
    expect(screen.queryByText(/^From 12 months\./)).not.toBeInTheDocument();
  });

  it('should link the hint to its row as the button description', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 9, 1, 12, 0)} babyBirthDate={birthDate} />);
    await user.type(screen.getByRole('combobox', { name: /add food/i }), 'Honey{Enter}');
    expect(screen.getByRole('button', { name: 'Edit Honey' })).toHaveAccessibleDescription(/From 12 months\./);
  });

  it('should show the age floor for a food already tried', () => {
    mockFoods.list = [{
      id: 'honey', name: 'Honey', group: 'other', allergens: [], gramsPerTsp: 7, minStage: 4,
      status: 'safe', usageCount: 2, exposureCount: 2,
      firstTriedAt: Timestamp.fromDate(new Date(2026, 8, 1, 12, 0)),
      lastTriedAt: Timestamp.fromDate(new Date(2026, 8, 5, 12, 0)),
      reactionEventIds: [], nutrientSource: 'seed',
    }];
    render(<EventModal {...addMeal} date={new Date(2026, 9, 1, 12, 0)} babyBirthDate={birthDate} />);
    dictate({ ready: [{ foodId: 'honey', name: 'Honey', quantity: 1, unit: 'tsp' }] });
    expect(screen.getByText(/^From 12 months\./)).toBeInTheDocument();
  });

  it('should show the age floor for a dictated row', () => {
    render(<EventModal {...addMeal} date={new Date(2026, 9, 1, 12, 0)} babyBirthDate={birthDate} />);
    dictate({ ready: [{ foodId: 'honey', name: 'Honey', quantity: 1, unit: 'tsp' }] });
    expect(screen.getByText(/^From 12 months\./)).toBeInTheDocument();
  });

  it('should still save the meal while the hint is showing', async () => {
    const user = userEvent.setup();
    render(<EventModal {...addMeal} date={new Date(2026, 9, 1, 12, 0)} babyBirthDate={birthDate} />);
    await user.type(screen.getByRole('combobox', { name: /add food/i }), 'Honey{Enter}');
    expect(screen.getByText(/^From 12 months\./)).toBeInTheDocument();
    await user.click(within(screen.getByRole('group', { name: /honey.* served/i })).getByRole('button', { name: '1' }));
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    expect(mockAddEvent).toHaveBeenCalledOnce();
  });
});

// Advice for a first taste is for a meal still to be given: a meal being edited was already eaten.
describe('EventModal — a food she has never had', () => {
  const ADVICE = 'Best in the morning, alone, then wait 3 days.';

  beforeEach(() => {
    vi.clearAllMocks();
    mockFoods.loading = false;
    mockFoods.list = [];
    mockUseVoiceMeal.mockImplementation(() => voiceState());
  });

  it('should advise on it while a meal is logged', () => {
    const carrot: MealItem = { foodId: 'carrot', name: 'Carrot', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all' };
    render(<EventModal {...baseProps} mode="add" date={new Date()} initialType="meal" initialItems={[carrot]} />);
    expect(within(screen.getByRole('button', { name: 'Edit Carrot' })).getByText('First time')).toBeInTheDocument();
    expect(screen.getByText(ADVICE)).toBeInTheDocument();
  });

  // Without the catalog every food looks new: nothing is called new until it is known.
  it('should call no food new while the catalog loads, then only the one never eaten', () => {
    mockFoods.loading = true;
    const settled = (foodId: string, name: string): MealItem => ({ foodId, name, quantity: 1, unit: 'tsp', acceptance: 'all' });
    const props = { ...baseProps, mode: 'add' as const, date: new Date(), initialType: 'meal' as const, initialItems: [settled('carrot', 'Carrot'), settled('rice', 'Rice')] };
    const { rerender } = render(<EventModal {...props} />);
    expect(screen.queryByText('First time')).not.toBeInTheDocument();

    mockFoods.loading = false;
    mockFoods.list = [{
      id: 'carrot', name: 'Carrot', group: 'vegetable', allergens: [], gramsPerTsp: 5, minStage: 1, status: 'safe',
      usageCount: 3, exposureCount: 3, firstTriedAt: Timestamp.fromDate(new Date(2026, 1, 1)), reactionEventIds: [], nutrientSource: 'seed',
    }];
    rerender(<EventModal {...props} />);
    expect(within(screen.getByRole('button', { name: 'Edit Carrot' })).queryByText('First time')).not.toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: 'Edit Rice' })).getByText('First time')).toBeInTheDocument();
  });

  it('should keep a meal\'s stored first times while the catalog loads', () => {
    mockFoods.loading = true;
    render(<EventModal {...baseProps} mode="edit" event={makeMealEvent()} />);
    expect(within(screen.getByRole('button', { name: 'Edit Carrot' })).getByText('First time')).toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: 'Edit Rice' })).queryByText('First time')).not.toBeInTheDocument();
  });

  it('should tag it, and advise nothing, on a meal being edited', async () => {
    const user = userEvent.setup();
    render(<EventModal {...baseProps} mode="edit" event={makeMealEvent()} />);
    await user.click(screen.getByRole('button', { name: 'Edit Carrot' }));
    expect(within(screen.getByRole('button', { name: 'Edit Carrot' })).getByText('First time')).toBeInTheDocument();
    expect(screen.queryByText(ADVICE)).not.toBeInTheDocument();
  });
});

describe('EventModal — deleting a meal', () => {
  const stored: MealEvent = { ...makeMealEvent(), id: 'meal-1' };

  async function confirmDelete() {
    const user = userEvent.setup();
    render(<EventModal {...baseProps} mode="edit" event={stored} />);
    await user.click(screen.getByText('Delete'));
    await user.click(screen.getByText('Yes, delete'));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockFoods.loading = false;
    mockFoods.list = [];
    mockDeleteMeal.mockResolvedValue(undefined);
    mockDeleteEvent.mockResolvedValue(undefined);
  });

  it('should hand the meal to deleteMeal, which releases its foods', async () => {
    await confirmDelete();

    expect(mockDeleteMeal).toHaveBeenCalledWith('fam-1', 'meal-1');
    expect(mockDeleteEvent).not.toHaveBeenCalled();
  });

  it('should not depend on the on-screen catalog having loaded', async () => {
    mockFoods.loading = true;
    await confirmDelete();

    expect(mockDeleteMeal).toHaveBeenCalledWith('fam-1', 'meal-1');
  });

  it('should show the reason when the delete is rejected', async () => {
    mockDeleteMeal.mockRejectedValue(new Error('denied'));
    await confirmDelete();

    expect(await screen.findByText('Could not delete — denied')).toBeInTheDocument();
  });
});

// A catalog that could not be read is not an empty one: every food would look new, and the save's
// merge would reset a known food's status and counters to a new one's.
describe('EventModal — a catalog that could not be read', () => {
  const settled = (foodId: string, name: string): MealItem => ({ foodId, name, quantity: 1, unit: 'tsp', acceptance: 'all' });
  const meal = { ...baseProps, mode: 'add' as const, date: new Date(2026, 2, 14, 12, 0), initialType: 'meal' as const, initialItems: [settled('carrot', 'Carrot')] };

  beforeEach(() => {
    vi.clearAllMocks();
    mockFoods.loading = false;
    mockFoods.list = [];
    mockFoods.error = 'Missing or insufficient permissions.';
  });
  afterEach(() => {
    mockFoods.error = null;
  });

  it('should block the save, saying so, and write no food', async () => {
    const user = userEvent.setup();
    render(<EventModal {...meal} />);
    await user.click(screen.getByRole('button', { name: /^save$/i }));
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load your foods. Close and try again.");
    expect(mockAddEvent).not.toHaveBeenCalled();
    expect(mockUpsertFood).not.toHaveBeenCalled();
    expect(mockUpdateFood).not.toHaveBeenCalled();
  });

  it('should call no food new', () => {
    render(<EventModal {...meal} />);
    expect(screen.queryByText('First time')).not.toBeInTheDocument();
  });

  // A dictation would make every food it heard a question: none is known.
  it('should keep Dictate disabled', () => {
    render(<EventModal {...meal} />);
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeDisabled();
  });
});
