import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AllergenSheet } from './AllergenGrid';
import type { AllergenStatus } from '../utils/next-foods';

const status = (over: Partial<AllergenStatus> = {}): AllergenStatus => ({
  allergen: 'milk', mandatory: true, introduced: true, lastTriedAt: new Date('2026-09-15T09:00:00'),
  exposureCount: 0, status: 'untried', needsMaintenance: false, ...over,
});

const sheet = (s: AllergenStatus, milkName?: string) =>
  render(<AllergenSheet status={s} foodCount={1} milkName={milkName} onClose={vi.fn()} onSetStatus={vi.fn()} />);

describe('AllergenSheet', () => {
  it('should say a daily milk counts as exposure', () => {
    sheet(status({ viaMilk: true }), 'formula');
    expect(screen.getByText('Daily (formula)')).toBeInTheDocument();
    expect(screen.getByText('Her daily formula counts as milk exposure.')).toBeInTheDocument();
  });

  it('should show a date and no milk line when not credited', () => {
    sheet(status());
    expect(screen.getByText('15 Sep 2026')).toBeInTheDocument();
    expect(screen.queryByText(/counts as milk exposure/)).not.toBeInTheDocument();
  });
});
