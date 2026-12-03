import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { subMonths } from 'date-fns';
import { Timestamp } from 'firebase/firestore';
import { SettingsPage } from './SettingsPage';
import type { Baby } from '../types/events';
import { EVENT_TYPES } from '../utils/event-config';

const mockUpdateBaby = vi.fn();
const mockSetWeaningStartedAt = vi.fn();

vi.mock('../services/family', () => ({
  updateBaby: (...args: unknown[]) => mockUpdateBaby(...args),
  setWeaningStartedAt: (...args: unknown[]) => mockSetWeaningStartedAt(...args),
}));

function makeBaby(overrides: Partial<Baby> = {}): Baby {
  return {
    id: 'baby-1',
    firstName: 'Emma',
    birthDate: Timestamp.fromDate(new Date(2026, 2, 1)),
    createdAt: Timestamp.fromDate(new Date()),
    ...overrides,
  };
}

const baseProps = {
  familyId: 'fam-1',
  babyId: 'baby-1',
};

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateBaby.mockResolvedValue(undefined);
    mockSetWeaningStartedAt.mockResolvedValue(undefined);
  });

  it('should write the eczema setting straight through', async () => {
    const user = userEvent.setup();
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);
    await user.click(screen.getByRole('checkbox', { name: /eczema/i }));
    expect(mockUpdateBaby).toHaveBeenCalledWith('fam-1', 'baby-1', { eczema: true });
  });

  it('should reflect a stored eczema flag', () => {
    render(<SettingsPage {...baseProps} baby={makeBaby({ eczema: true })} />);
    expect(screen.getByRole('checkbox', { name: /eczema/i })).toBeChecked();
  });

  it('should save the date solids started', () => {
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);
    fireEvent.change(screen.getByLabelText(/solids started/i), { target: { value: '2026-09-01' } });
    expect(mockSetWeaningStartedAt).toHaveBeenCalledWith('fam-1', 'baby-1', new Date(2026, 8, 1));
  });

  it('should clear the start date back to the first logged food', async () => {
    const user = userEvent.setup();
    render(<SettingsPage {...baseProps}
      baby={makeBaby({ weaningStartedAt: Timestamp.fromDate(new Date(2026, 8, 1)) })} />);
    expect(screen.getByLabelText(/solids started/i)).toHaveValue('2026-09-01');
    await user.click(screen.getByRole('button', { name: /use first logged food/i }));
    expect(mockSetWeaningStartedAt).toHaveBeenCalledWith('fam-1', 'baby-1', null);
  });

  it('should save the chosen milk source', async () => {
    const user = userEvent.setup();
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);
    await user.click(screen.getByRole('button', { name: 'Formula' }));
    expect(mockUpdateBaby).toHaveBeenCalledWith('fam-1', 'baby-1', { milkSource: 'formula' });
  });

  it('should save cow\'s milk as the milk source', async () => {
    const user = userEvent.setup();
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);
    await user.click(screen.getByRole('button', { name: 'Cow' }));
    expect(mockUpdateBaby).toHaveBeenCalledWith('fam-1', 'baby-1', { milkSource: 'cow' });
  });

  it('should hint that cow\'s milk is a 12 months on drink for a younger baby', () => {
    render(<SettingsPage {...baseProps}
      baby={makeBaby({ milkSource: 'cow', birthDate: Timestamp.fromDate(subMonths(new Date(), 10)) })} />);
    expect(screen.getByText(/cow's milk as a main drink is advised from 12 months/i)).toBeInTheDocument();
  });

  it('should not hint about cow\'s milk once she is past 12 months', () => {
    render(<SettingsPage {...baseProps}
      baby={makeBaby({ milkSource: 'cow', birthDate: Timestamp.fromDate(subMonths(new Date(), 14)) })} />);
    expect(screen.queryByText(/cow's milk as a main drink/i)).not.toBeInTheDocument();
  });

  it('should not hint about cow\'s milk at exactly 12 months', () => {
    render(<SettingsPage {...baseProps}
      baby={makeBaby({ milkSource: 'cow', birthDate: Timestamp.fromDate(subMonths(new Date(), 12)) })} />);
    expect(screen.queryByText(/cow's milk as a main drink/i)).not.toBeInTheDocument();
  });

  it('should not hint about cow\'s milk for a younger baby on formula', () => {
    render(<SettingsPage {...baseProps}
      baby={makeBaby({ milkSource: 'formula', birthDate: Timestamp.fromDate(subMonths(new Date(), 10)) })} />);
    expect(screen.queryByText(/cow's milk as a main drink/i)).not.toBeInTheDocument();
  });

  it('should save the daily milk volume', () => {
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);
    fireEvent.change(screen.getByLabelText(/milk per day/i), { target: { value: '500' } });
    expect(mockUpdateBaby).toHaveBeenCalledWith('fam-1', 'baby-1', { milkMlPerDay: 500 });
  });

  /** Derived from now, so the assertion does not rot as the baby ages. */
  it('should offer the age default as the volume placeholder', () => {
    render(<SettingsPage {...baseProps}
      baby={makeBaby({ birthDate: Timestamp.fromDate(subMonths(new Date(), 7)) })} />);
    expect(screen.getByLabelText(/milk per day/i)).toHaveAttribute('placeholder', '600');
  });

  /** Before six months there is no reference intake, and "0" would read as advice. */
  it('should leave the volume placeholder empty before there is a reference', () => {
    render(<SettingsPage {...baseProps}
      baby={makeBaby({ birthDate: Timestamp.fromDate(subMonths(new Date(), 2)) })} />);
    expect(screen.getByLabelText(/milk per day/i)).toHaveAttribute('placeholder', '');
  });

  /** An emptied field is a figure being retyped, not a baby drinking nothing. */
  it('should ignore an emptied volume rather than writing zero', () => {
    render(<SettingsPage {...baseProps} baby={makeBaby({ milkMlPerDay: 500 })} />);
    fireEvent.change(screen.getByLabelText(/milk per day/i), { target: { value: '' } });
    expect(mockUpdateBaby).not.toHaveBeenCalled();
  });

  it('should not ask for a volume when there is no milk', () => {
    render(<SettingsPage {...baseProps} baby={makeBaby({ milkSource: 'none' })} />);
    expect(screen.getByLabelText(/milk per day/i)).toBeDisabled();
  });

  it('should display baby profile section', () => {
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);

    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getByText('Baby Profile')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Emma')).toBeInTheDocument();
  });

  it('should pre-fill sex when set', () => {
    render(<SettingsPage {...baseProps} baby={makeBaby({ sex: 'female' })} />);

    const select = screen.getByLabelText(/sex/i) as HTMLSelectElement;
    expect(select.value).toBe('female');
  });

  it('should show birth date and age', () => {
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);

    expect(screen.getByText('March 1, 2026')).toBeInTheDocument();
  });

  it('should disable save when no changes', () => {
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);

    expect(screen.getByText('Save')).toBeDisabled();
  });

  it('should enable save when name changes', async () => {
    const user = userEvent.setup();
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);

    const nameInput = screen.getByDisplayValue('Emma');
    await user.clear(nameInput);
    await user.type(nameInput, 'Lina');

    expect(screen.getByText('Save')).not.toBeDisabled();
  });

  it('should enable save when sex changes', async () => {
    const user = userEvent.setup();
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);

    await user.selectOptions(screen.getByLabelText(/sex/i), 'female');

    expect(screen.getByText('Save')).not.toBeDisabled();
  });

  it('should call updateBaby on save', async () => {
    const user = userEvent.setup();
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);

    await user.selectOptions(screen.getByLabelText(/sex/i), 'female');
    await user.click(screen.getByText('Save'));

    expect(mockUpdateBaby).toHaveBeenCalledWith('fam-1', 'baby-1', {
      firstName: 'Emma',
      sex: 'female',
    });
  });

  it('should show success message after save', async () => {
    const user = userEvent.setup();
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);

    await user.selectOptions(screen.getByLabelText(/sex/i), 'male');
    await user.click(screen.getByText('Save'));

    expect(await screen.findByText('Saved!')).toBeInTheDocument();
  });

  it('should show error when save fails', async () => {
    const user = userEvent.setup();
    mockUpdateBaby.mockRejectedValueOnce(new Error('Network'));
    render(<SettingsPage {...baseProps} baby={makeBaby()} />);

    await user.selectOptions(screen.getByLabelText(/sex/i), 'female');
    await user.click(screen.getByText('Save'));

    expect(await screen.findByText('Failed to save. Please try again.')).toBeInTheDocument();
  });
});

describe('SettingsPage tracked events', () => {
  beforeEach(() => {
    mockUpdateBaby.mockReset();
    mockUpdateBaby.mockResolvedValue(undefined);
  });

  it('should record a type as no longer tracked when it is unticked', async () => {
    const user = userEvent.setup();
    render(<SettingsPage familyId="fam-1" babyId="baby-1" baby={makeBaby()} />);

    await user.click(screen.getByRole('checkbox', { name: /feedings/i }));

    expect(mockUpdateBaby).toHaveBeenCalledWith('fam-1', 'baby-1', {
      hiddenEventTypes: ['feeding'],
    });
  });

  it('should bring a type back when it is ticked again', async () => {
    const user = userEvent.setup();
    render(
      <SettingsPage
        familyId="fam-1"
        babyId="baby-1"
        baby={makeBaby({ hiddenEventTypes: ['feeding', 'bath'] })}
      />,
    );

    await user.click(screen.getByRole('checkbox', { name: /feedings/i }));

    expect(mockUpdateBaby).toHaveBeenCalledWith('fam-1', 'baby-1', {
      hiddenEventTypes: ['bath'],
    });
  });

  /**
   * The checkbox is controlled by the document, so this only holds while the
   * document is live. It was not: useBaby read it once, the write never came
   * back, and the box ticked itself again on the next render.
   */
  it('should follow the document rather than its own click', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <SettingsPage familyId="fam-1" babyId="baby-1" baby={makeBaby()} />,
    );

    const box = screen.getByRole('checkbox', { name: /feedings/i });
    expect(box).toBeChecked();

    await user.click(box);
    // Nothing has come back from Firestore yet, so it is still ticked.
    expect(screen.getByRole('checkbox', { name: /feedings/i })).toBeChecked();

    rerender(
      <SettingsPage
        familyId="fam-1"
        babyId="baby-1"
        baby={makeBaby({ hiddenEventTypes: ['feeding'] })}
      />,
    );
    expect(screen.getByRole('checkbox', { name: /feedings/i })).not.toBeChecked();
  });

  /** An app with nothing tracked has no add button and no charts. */
  it('should not let the last tracked type be unticked', async () => {
    const user = userEvent.setup();
    render(
      <SettingsPage
        familyId="fam-1"
        babyId="baby-1"
        // Derived, not spelled out: hard-coding the list makes this assert
        // "five are hidden" rather than "only one is left".
        baby={makeBaby({ hiddenEventTypes: EVENT_TYPES.filter((t) => t !== 'meal') })}
      />,
    );

    const last = screen.getByRole('checkbox', { name: /meals/i });
    expect(last).toBeDisabled();

    await user.click(last);
    expect(mockUpdateBaby).not.toHaveBeenCalled();
  });
});
