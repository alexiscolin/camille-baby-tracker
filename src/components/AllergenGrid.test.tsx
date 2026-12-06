import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AllergenGrid, AllergenSheet } from './AllergenGrid';
import type { AllergenStatus } from '../utils/next-foods';
import styles from './AllergenGrid.module.css';

const status = (over: Partial<AllergenStatus> = {}): AllergenStatus => ({
  allergen: 'milk', mandatory: true, introduced: true, lastTriedAt: new Date('2026-09-15T09:00:00'),
  exposureCount: 0, status: 'untried', needsMaintenance: false, ...over,
});

const sheet = (s: AllergenStatus, milkName = 'formula') =>
  render(<AllergenSheet status={s} foodCount={1} milkName={milkName} onClose={vi.fn()} onSetStatus={vi.fn()} />);

describe('AllergenSheet', () => {
  // A label product often carries wheat, milk and soy at once: its status is the food's, so all three move.
  it('should name the other allergens a status also changes through the foods it applies to', () => {
    render(<AllergenSheet status={status({ allergen: 'wheat' })} foodCount={2} alsoCarried={['milk', 'soy']}
      milkName="formula" onClose={vi.fn()} onSetStatus={vi.fn()} />);
    expect(screen.getByText('Applies to the 2 foods in your catalog carrying it. They also carry milk, soy: those may change too.'))
      .toBeInTheDocument();
  });

  it('should say it of one food in the singular, and say nothing more when no other allergen is carried', () => {
    const { unmount } = render(<AllergenSheet status={status({ allergen: 'wheat' })} foodCount={1} alsoCarried={['soy']}
      milkName="formula" onClose={vi.fn()} onSetStatus={vi.fn()} />);
    expect(screen.getByText('Applies to the 1 food in your catalog carrying it. It also carries soy: those may change too.'))
      .toBeInTheDocument();
    unmount();
    sheet(status());
    expect(screen.getByText('Applies to the 1 food in your catalog carrying it.')).toBeInTheDocument();
  });

  it('should say a daily milk counts as exposure', () => {
    sheet(status({ viaMilk: true }), 'formula');
    expect(screen.getByText('Daily (formula)')).toBeInTheDocument();
    expect(screen.getByText('Her daily formula counts as milk exposure.')).toBeInTheDocument();
  });

  it('should show no date in Last eaten when milk is credited', () => {
    sheet(status({ viaMilk: true }), "cow's milk");
    expect(screen.getByText("Daily (cow's milk)")).toBeInTheDocument();
    expect(screen.queryByText(/\d{4}/)).not.toBeInTheDocument();
  });

  it('should not call a credited milk "Not introduced" in the Status row', () => {
    sheet(status({ viaMilk: true }), 'formula');
    expect(screen.getByText('Introduced (daily formula)')).toBeInTheDocument();
    expect(screen.queryByText('Not introduced')).not.toBeInTheDocument();
  });

  it('should show a date and no milk line when not credited', () => {
    sheet(status());
    expect(screen.getByText('15 Sep 2026')).toBeInTheDocument();
    expect(screen.queryByText(/counts as milk exposure/)).not.toBeInTheDocument();
  });
});

describe('AllergenGrid', () => {
  const grid = (s: AllergenStatus) =>
    render(<AllergenGrid statuses={[s]} milkName="formula" onSelect={vi.fn()} />);

  it('should label a credited milk as introduced, not "Not introduced"', () => {
    grid(status({ viaMilk: true }));
    expect(screen.getByTestId('allergen-token')).toHaveAttribute('aria-label', 'Milk — Introduced (daily formula)');
    expect(screen.getByTestId('introduced-check')).toBeInTheDocument();
  });

  it('should keep a credited milk green and labelled whatever dairy is logged', () => {
    for (const exposureCount of [0, 2]) {
      const { unmount } = grid(status({ viaMilk: true, exposureCount }));
      const token = screen.getByTestId('allergen-token');
      expect(token.className, `${exposureCount}`).toContain(styles.clear);
      expect(token.className, `${exposureCount}`).not.toContain(styles.none);
      expect(token).toHaveAttribute('aria-label', 'Milk — Introduced (daily formula)');
      unmount();
    }
  });

  it('should keep the old class for a milk with two exposures that is not credited', () => {
    grid(status({ exposureCount: 2 }));
    const token = screen.getByTestId('allergen-token');
    expect(token.className).toContain(styles.none);
    expect(token.className).not.toContain(styles.clear);
  });

  it('should keep the usual label when milk is not credited', () => {
    grid(status({ introduced: false, lastTriedAt: undefined }));
    expect(screen.getByTestId('allergen-token')).toHaveAttribute('aria-label', 'Milk — Not introduced');
  });
});
