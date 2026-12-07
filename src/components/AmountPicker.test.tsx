import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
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
    for (const name of ['¼', '⅓', '½', '¾', '1', '2', 'Not sure']) {
      // false: the mousedown default (moving focus off the field) was prevented.
      expect(fireEvent.mouseDown(screen.getByRole('button', { name })), name).toBe(false);
    }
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

  it('should switch units from the select', async () => {
    const props = setup();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Unit' }), 'tsp');
    expect(props.onUnit).toHaveBeenCalledWith('tsp');
  });

  it('should not show a switch for a single unit', () => {
    setup({ units: ['piece'] });
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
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
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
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

  it('should record nothing for a trailing dot and keep it', async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.type(screen.getByRole('textbox'), '1.');
    await user.click(document.body);
    expect(props.onAmount).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveValue('1.');
  });
});
