import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SegmentedControl } from './SegmentedControl';

describe('SegmentedControl', () => {
  const options = ['a', 'b', 'c'] as const;

  it('should render all options', () => {
    render(<SegmentedControl options={options} value="a" onChange={vi.fn()} />);
    expect(screen.getByText('a')).toBeInTheDocument();
    expect(screen.getByText('b')).toBeInTheDocument();
    expect(screen.getByText('c')).toBeInTheDocument();
  });

  it('should use custom labels when provided', () => {
    render(
      <SegmentedControl
        options={options}
        value="a"
        onChange={vi.fn()}
        labels={{ a: 'Alpha', b: 'Beta', c: 'Charlie' }}
      />,
    );
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
  });

  it('should call onChange when an option is clicked', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<SegmentedControl options={options} value="a" onChange={onChange} />);

    await user.click(screen.getByText('b'));
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('should apply active style to selected option', () => {
    render(<SegmentedControl options={options} value="b" onChange={vi.fn()} />);
    const activeBtn = screen.getByText('b');
    expect(activeBtn.className).toContain('segmentActive');
  });

  it('should not apply active style to unselected options', () => {
    render(<SegmentedControl options={options} value="b" onChange={vi.fn()} />);
    const inactiveBtn = screen.getByText('a');
    expect(inactiveBtn.className).not.toContain('segmentActive');
  });

  it('should say which option is chosen, and never submit the form it sits in', async () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const onChange = vi.fn();
    render(<form onSubmit={onSubmit}><SegmentedControl options={['a', 'b'] as const} value="a" onChange={onChange} /></form>);
    expect(screen.getByRole('button', { name: 'a' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'b' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(screen.getByRole('button', { name: 'b' }));
    expect(onChange).toHaveBeenCalledWith('b');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('should name its group when given a label', () => {
    render(<SegmentedControl options={options} value="a" onChange={vi.fn()} label="Unit" />);
    expect(screen.getByRole('group', { name: 'Unit' })).toContainElement(screen.getByRole('button', { name: 'b' }));
  });

  it('should span its row only when asked to fill it, a choice answered by thumb', () => {
    const { unmount } = render(<SegmentedControl options={options} value="a" onChange={vi.fn()} label="Unit" fill />);
    expect(screen.getByRole('group', { name: 'Unit' }).className).toContain('fill');
    unmount();
    render(<SegmentedControl options={options} value="a" onChange={vi.fn()} label="Unit" />);
    expect(screen.getByRole('group', { name: 'Unit' }).className).not.toContain('fill');
  });

  it('should leave focus on a field of its scope when asked to, and only then', () => {
    const inScope = (keepFocus: boolean) => render(
      <div data-focus-scope>
        <input aria-label="Amount" />
        <SegmentedControl options={options} value="a" onChange={vi.fn()} keepFocus={keepFocus} />
      </div>,
    );
    const { unmount } = inScope(true);
    screen.getByRole('textbox').focus();
    // false: the mousedown default (moving focus off a field being typed in) was prevented.
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'b' }))).toBe(false);
    unmount();
    inScope(false);
    screen.getByRole('textbox').focus();
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'b' }))).toBe(true);
  });
});
