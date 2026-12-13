import { describe, it, expect } from 'vitest';
import { focusQuietly, focusedQuietly } from './quiet-focus';

describe('quiet focus', () => {
  it('should tell a focus given from script from one the user gives', () => {
    const input = document.createElement('input');
    document.body.append(input);
    const quiet: boolean[] = [];
    input.addEventListener('focus', () => quiet.push(focusedQuietly(input)));

    focusQuietly(input);
    expect(input).toHaveFocus();
    input.blur();
    input.focus();

    expect(quiet).toEqual([true, false]);
    input.remove();
  });
});
