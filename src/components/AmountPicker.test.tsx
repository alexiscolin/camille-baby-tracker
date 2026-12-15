import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { AmountPicker, type AmountPickerProps } from './AmountPicker';

function setup(overrides: Partial<AmountPickerProps> = {}) {
  const props: AmountPickerProps = {
    name: 'Egg',
    unit: 'piece',
    quantity: null,
    units: ['piece', 'tsp'],
    gramsPerPiece: 59.3,
    onAmount: vi.fn(),
    onUnit: vi.fn(),
    ...overrides,
  };
  render(<AmountPicker {...props} />);
  return props;
}

describe('AmountPicker', () => {
  it('should offer egg fractions and answer a third', async () => {
    const props = setup();
    for (const label of ['¼', '⅓', '½', '¾', '1', '2']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
    await userEvent.click(screen.getByRole('button', { name: '⅓' }));
    expect(props.onAmount).toHaveBeenCalledWith(1 / 3);
  });

  it('should be named for its food\'s amount', () => {
    setup();
    expect(screen.getByRole('group', { name: 'Egg amount' })).toBeInTheDocument();
  });

  // A meal row labels it « Served » on screen: what is seen is what is heard.
  it('should be named by what labels it on screen when told', () => {
    render(
      <>
        <span id="food">Egg</span>
        <span id="served">Served</span>
        <AmountPicker name="Egg" labelledBy="food served" unit="piece" quantity={null} units={['piece']} onAmount={vi.fn()} onUnit={vi.fn()} />
      </>,
    );
    expect(screen.getByRole('group', { name: 'Egg Served' })).toBeInTheDocument();
  });

  it('should open the numeric keypad', () => {
    setup();
    const field = screen.getByRole('textbox');
    expect(field).toHaveAttribute('inputmode', 'decimal');
    expect(field).toHaveAttribute('type', 'text');
  });

  it('should take a French decimal comma', async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.type(screen.getByRole('textbox'), '0,5');
    await user.click(document.body);
    expect(props.onAmount).toHaveBeenCalledTimes(1);
    expect(props.onAmount).toHaveBeenCalledWith(0.5);
  });

  it('should keep a half-typed number without recording it, even on blur', async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.type(screen.getByRole('textbox'), '0,');
    await user.click(document.body);
    expect(props.onAmount).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveValue('0,');
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
  });

  it('should record nothing while typing, then the typed amount once on blur', async () => {
    const user = userEvent.setup();
    const props = setup();
    const field = screen.getByRole('textbox');
    await user.type(field, '15');
    expect(props.onAmount).not.toHaveBeenCalled();
    expect(field).toHaveFocus();
    await user.click(document.body);
    expect(props.onAmount).toHaveBeenCalledTimes(1);
    expect(props.onAmount).toHaveBeenCalledWith(15);
  });

  it('should record the typed amount on Enter, the keypad saying done', async () => {
    const user = userEvent.setup();
    const props = setup();
    const field = screen.getByRole('textbox');
    expect(field).toHaveAttribute('enterkeyhint', 'done');
    await user.type(field, '120');
    expect(props.onAmount).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(props.onAmount).toHaveBeenCalledTimes(1);
    expect(props.onAmount).toHaveBeenCalledWith(120);
  });

  it.each([['1/2', 0.5], ['1 1/2', 1.5], ['1½', 1.5], ['⅓', 1 / 3]])('should record the fraction %j', async (typed, value) => {
    const user = userEvent.setup();
    const props = setup({ unit: 'tsp', units: ['tsp'] });
    await user.type(screen.getByRole('textbox'), `${typed}{Enter}`);
    expect(props.onAmount).toHaveBeenCalledWith(value);
    expect(screen.getByRole('textbox')).toHaveValue(typed);
  });

  it.each(['1/0', '1/2/3'])('should record nothing for %j, and say so', async (typed) => {
    const user = userEvent.setup();
    const props = setup({ unit: 'tsp', units: ['tsp'] });
    await user.type(screen.getByRole('textbox'), `${typed}{Enter}`);
    expect(props.onAmount).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
  });

  // Shared with the photo lines: only theirs says « Other ».
  it('should have no placeholder', () => {
    setup();
    expect(screen.getByRole('textbox')).not.toHaveAttribute('placeholder');
  });

  it('should keep the typed text once it is recorded, and record it once', async () => {
    const user = userEvent.setup();
    const onAmount = vi.fn();
    function Parent() {
      const [quantity, setQuantity] = useState<number | null>(null);
      return (
        <AmountPicker name="Kabocha" unit="tsp" quantity={quantity} units={['tsp']} onUnit={vi.fn()}
          onAmount={(q) => { onAmount(q); setQuantity(q); }} />
      );
    }
    render(<Parent />);
    const field = screen.getByRole('textbox');
    await user.type(field, '1,5');
    await user.keyboard('{Enter}');
    await user.click(document.body);
    expect(onAmount).toHaveBeenCalledTimes(1);
    expect(onAmount).toHaveBeenCalledWith(1.5);
    expect(field).toHaveValue('1,5');
  });

  it('should not take focus from the field when a chip or Not sure is pressed', () => {
    setup({ onNotSure: vi.fn() });
    screen.getByRole('textbox').focus();
    for (const name of ['¼', '⅓', '½', '¾', '1', '2', 'Not sure']) {
      // false: the mousedown default (moving focus off the field) was prevented.
      expect(fireEvent.mouseDown(screen.getByRole('button', { name })), name).toBe(false);
    }
  });

  // Another picker's field (another row's) is not this tap's to decide: it is left, and records its amount.
  it('should let a field outside the picker be left when a chip is pressed', () => {
    render(<input aria-label="Elsewhere" />);
    setup({ onNotSure: vi.fn() });
    screen.getByRole('textbox', { name: 'Elsewhere' }).focus();
    for (const name of ['2', 'Not sure']) {
      expect(fireEvent.mouseDown(screen.getByRole('button', { name })), name).toBe(true);
    }
    expect(fireEvent.mouseDown(within(screen.getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'tsp' }))).toBe(true);
  });

  it('should drop the typed text for Not sure, never recording it', async () => {
    const user = userEvent.setup();
    const onNotSure = vi.fn();
    const props = setup({ onNotSure });
    await user.type(screen.getByRole('textbox'), '3');
    await user.click(screen.getByRole('button', { name: 'Not sure' }));
    await user.click(document.body);
    expect(onNotSure).toHaveBeenCalledTimes(1);
    expect(props.onAmount).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('should press the remembered chip', () => {
    setup({ quantity: 1 / 3 });
    expect(screen.getByRole('button', { name: '⅓' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '½' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('should ask how a food is given when its unit is unknown', async () => {
    const props = setup({ unit: null });
    expect(screen.queryByRole('button', { name: '1' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Pieces' }));
    expect(props.onUnit).toHaveBeenCalledWith('piece');
  });

  // One tap, never a menu: a menu takes two, and its width crushed the amount field to nothing.
  it('should switch units with one tap on a button, never a menu', async () => {
    const props = setup();
    const units = screen.getByRole('group', { name: 'Unit' });
    expect(within(units).getAllByRole('button').map((b) => b.textContent)).toEqual(['pieces', 'tsp']);
    expect(within(units).getByRole('button', { name: 'pieces' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    await userEvent.click(within(units).getByRole('button', { name: 'tsp' }));
    expect(props.onUnit).toHaveBeenCalledTimes(1);
    expect(props.onUnit).toHaveBeenCalledWith('tsp');
  });

  it('should ask how before how much: the unit buttons come before the amount chips', () => {
    setup();
    const tsp = within(screen.getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'tsp' });
    expect(tsp.compareDocumentPosition(screen.getByRole('button', { name: '½' }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('should leave the amount alone when the chosen unit is tapped again', async () => {
    const props = setup({ quantity: 0.5 });
    await userEvent.click(within(screen.getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'pieces' }));
    expect(props.onUnit).not.toHaveBeenCalled();
  });

  // « 20 », then the parent sees tsp and taps g: 20 tsp must never be recorded on the way.
  it('should not record the typed number in the old unit when another unit is tapped', async () => {
    const user = userEvent.setup();
    const props = setup({ unit: 'tsp', units: ['tsp', 'g'], gramsPerPiece: undefined });
    await user.type(screen.getByRole('textbox'), '20');
    await user.click(within(screen.getByRole('group', { name: 'Unit' })).getByRole('button', { name: 'g' }));
    expect(props.onUnit).toHaveBeenCalledWith('g');
    expect(props.onAmount).not.toHaveBeenCalled();
  });

  it('should not take focus from the field when a unit is pressed', () => {
    setup();
    screen.getByRole('textbox').focus();
    for (const name of ['pieces', 'tsp']) {
      const button = within(screen.getByRole('group', { name: 'Unit' })).getByRole('button', { name });
      expect(fireEvent.mouseDown(button), name).toBe(false);
    }
  });

  it('should not show a switch for a single unit', () => {
    setup({ units: ['piece'] });
    expect(screen.queryByRole('group', { name: 'Unit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('should name the unit beside the field, so a typed number reads as an amount', () => {
    setup({ unit: 'g', units: ['tsp', 'g'], gramsPerPiece: undefined });
    expect(screen.getByRole('textbox').parentElement).toHaveTextContent(/^g$/);
  });

  it('should answer not sure', async () => {
    const onNotSure = vi.fn();
    setup({ onNotSure });
    await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    expect(onNotSure).toHaveBeenCalled();
  });

  it('should flag a half-typed number with a hint', async () => {
    setup({ quantity: 2 });
    const field = screen.getByRole('textbox');
    await userEvent.type(field, '0,');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Not a number yet')).toBeInTheDocument();
  });

  it('should drop the hint once the number is valid', async () => {
    setup();
    const field = screen.getByRole('textbox');
    await userEvent.type(field, '0,5');
    expect(field).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText('Not a number yet')).not.toBeInTheDocument();
  });

  it('should show no hint on an empty field', () => {
    setup();
    expect(screen.getByRole('textbox')).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText('Not a number yet')).not.toBeInTheDocument();
  });

  it('should name the unit when there is no switch', () => {
    setup({ units: ['ml'], unit: 'ml', gramsPerPiece: undefined });
    expect(screen.getByText('ml')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Unit' })).not.toBeInTheDocument();
  });

  it('should clear typed text when a chip is tapped, and record the chip alone', async () => {
    const user = userEvent.setup();
    const props = setup();
    const field = screen.getByRole('textbox');
    await user.type(field, '3');
    await user.click(screen.getByRole('button', { name: '½' }));
    await user.click(document.body);
    expect(field).toHaveValue('');
    expect(props.onAmount).toHaveBeenCalledTimes(1);
    expect(props.onAmount).toHaveBeenCalledWith(0.5);
  });

  it('should reset the text when the unit changes', async () => {
    const props: AmountPickerProps = {
      name: 'Egg',
      unit: 'tsp',
      quantity: null,
      units: ['piece', 'tsp'],
      onAmount: vi.fn(),
      onUnit: vi.fn(),
    };
    const { rerender } = render(<AmountPicker {...props} />);
    await userEvent.type(screen.getByRole('textbox'), '3');
    expect(screen.getByRole('textbox')).toHaveValue('3');
    rerender(<AmountPicker {...props} unit="piece" />);
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  // The tap that clears a typed number is never a small target: the switch spans its row.
  it('should spread the unit switch across its row', () => {
    setup();
    expect(screen.getByRole('group', { name: 'Unit' }).className).toContain('fill');
  });

  // Refused is what she ate, said beside the amount on a row: never an answer of the amount itself.
  it('should offer no Refused', () => {
    setup({ onNotSure: vi.fn() });
    expect(screen.queryByRole('button', { name: 'Refused' })).not.toBeInTheDocument();
  });

  // A scale reads 23 g, never a chip: reopened, the row must show it, or it looks unanswered.
  describe('a recorded amount no chip offers', () => {
    // As a row prints it, now that the field reads fractions back: « 1½ », never « 1.5 ».
    it('should stay in the field, as its fraction when one names it, the field reading it back', () => {
      setup({ unit: 'tsp', quantity: 1.5 });
      expect(screen.getByRole('textbox')).toHaveValue('1½');
    });

    it('should stay a decimal when no fraction names it', () => {
      setup({ unit: 'g', units: ['tsp', 'g'], gramsPerPiece: undefined, quantity: 12.35 });
      expect(screen.getByRole('textbox')).toHaveValue('12.35');
    });

    // « ⅓ » is drawn within 0.01 of 0.34: leaving it untouched never rewrites 0.34 as ⅓.
    it('should not record a fraction it was drawn with when the field is left untouched', async () => {
      const user = userEvent.setup();
      const props = setup({ unit: 'tsp', units: ['tsp'], quantity: 0.34 });
      expect(screen.getByRole('textbox')).toHaveValue('⅓');
      await user.click(screen.getByRole('textbox'));
      await user.click(document.body);
      expect(props.onAmount).not.toHaveBeenCalled();
    });

    it('should show whole grams as typed', () => {
      setup({ unit: 'g', units: ['tsp', 'g'], gramsPerPiece: undefined, quantity: 23 });
      expect(screen.getByRole('textbox')).toHaveValue('23');
    });

    it.each([
      ['a chip amount, its chip pressed instead', 1 / 3],
      ['no amount', null],
      ['the zero of a row never given one', 0],
    ])('should leave the field empty for %s', (_, quantity) => {
      setup({ quantity });
      expect(screen.getByRole('textbox')).toHaveValue('');
    });

    it('should not be recorded again when the field is left', async () => {
      const user = userEvent.setup();
      const props = setup({ unit: 'g', units: ['tsp', 'g'], gramsPerPiece: undefined, quantity: 23 });
      await user.click(screen.getByRole('textbox'));
      await user.click(document.body);
      expect(props.onAmount).not.toHaveBeenCalled();
    });

    it('should never carry over to another unit', () => {
      const props: AmountPickerProps = {
        name: 'Kabocha', unit: 'g', quantity: 23, units: ['tsp', 'g'], onAmount: vi.fn(), onUnit: vi.fn(),
      };
      const { rerender } = render(<AmountPicker {...props} />);
      rerender(<AmountPicker {...props} unit="tsp" quantity={null} />);
      expect(screen.getByRole('textbox')).toHaveValue('');
    });
  });

  it('should focus the field when its unit is tapped: the unit is part of the field', async () => {
    const user = userEvent.setup();
    setup({ unit: 'g', units: ['g'], gramsPerPiece: undefined });
    await user.click(screen.getByText('g'));
    expect(screen.getByRole('textbox')).toHaveFocus();
  });

  it('should record nothing for a trailing dot and keep it', async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.type(screen.getByRole('textbox'), '1.');
    await user.click(document.body);
    expect(props.onAmount).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveValue('1.');
  });
});
