import { render, screen } from '@testing-library/react';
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
    const props = setup();
    await userEvent.type(screen.getByRole('textbox'), '0,5');
    expect(props.onAmount).toHaveBeenLastCalledWith(0.5);
  });

  it('should keep a half-typed number without recording it', async () => {
    const props = setup();
    await userEvent.type(screen.getByRole('textbox'), '0,');
    expect(props.onAmount).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveValue('0,');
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
});
