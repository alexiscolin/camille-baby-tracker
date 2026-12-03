import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IronOutlookCard } from './IronOutlookCard';
import type { IronOutlook } from '../utils/iron-outlook';
import type { SeedFood } from '../types/food';

const seed = (id: string, ironMg: number): SeedFood =>
  ({ id, name: id, nameJa: id, group: 'protein', allergens: [], gramsPerTsp: 5,
     minStage: 1, sourceRef: 'x', nutrients: { ironMg } } as unknown as SeedFood);

const outlook = (over: Partial<IronOutlook> = {}): IronOutlook => ({
  need: 4.5, fromMilk: 0.24, needFromFood: 4.26, shortBy: 3.86,
  startsAtSixMonths: false, suggestions: [{ food: seed('liver', 9), ironMg: 1.35, grams: 15 }], caution: null, ...over,
});

const props = {
  outlook: outlook(),
  source: 'breast' as const,
  mlPerDay: 600,
  sixMonthsOn: new Date(2026, 9, 12),
  onPick: vi.fn(),
};

describe('IronOutlookCard', () => {
  it('should say what the meals have to bring', () => {
    render(<IronOutlookCard {...props} />);
    expect(screen.getByText(/4\.3 mg/)).toBeInTheDocument();
  });

  it('should say milk brings almost none of it when breastfeeding', () => {
    render(<IronOutlookCard {...props} />);
    expect(screen.getByText(/breast milk brings/i)).toBeInTheDocument();
  });

  it('should name cow\'s milk as the source', () => {
    render(<IronOutlookCard {...props} source="cow" />);
    expect(screen.getByText(/Cow's milk brings/)).toBeInTheDocument();
  });

  it('should name cow\'s milk when it already covers the need', () => {
    render(<IronOutlookCard {...props} source="cow"
      outlook={outlook({ fromMilk: 4.8, needFromFood: 0, shortBy: 0, suggestions: [] })} />);
    expect(screen.getByText(/Cow's milk brings/)).toBeInTheDocument();
  });

  it('should name the date the job starts while still under six months', () => {
    render(<IronOutlookCard {...props} outlook={outlook({ startsAtSixMonths: true })} />);
    expect(screen.getByText(/12 Oct/i)).toBeInTheDocument();
  });

  it('should say the figure stays flat, so it does not read as a ramp', () => {
    render(<IronOutlookCard {...props} outlook={outlook({ startsAtSixMonths: true })} />);
    expect(screen.getByText(/does not rise after that|stays there/i)).toBeInTheDocument();
  });

  it('should say formula already covers it rather than pushing food', () => {
    render(<IronOutlookCard
      {...props}
      source="formula"
      outlook={outlook({ fromMilk: 4.8, needFromFood: 0, shortBy: 0, suggestions: [] })}
    />);
    expect(screen.getByText(/covers/i)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('should still ask for food when a bottle-fed baby drinks less', () => {
    render(<IronOutlookCard
      {...props}
      source="formula"
      mlPerDay={450}
      outlook={outlook({ fromMilk: 3.6, needFromFood: 0.9, shortBy: 0.5 })}
    />);
    expect(screen.getByText(/0\.9 mg/)).toBeInTheDocument();
  });

  it('should show the iron in one serving, not per 100 g', () => {
    render(<IronOutlookCard {...props} />);
    expect(screen.getByText('1.4 mg in 15 g')).toBeInTheDocument();
    expect(screen.queryByText(/100 g/)).not.toBeInTheDocument();
  });

  it('should show at least 1 g for a pinch serving', () => {
    render(<IronOutlookCard {...props} outlook={outlook({
      suggestions: [{ food: seed('aonori', 77), ironMg: 0.77, grams: 0.4 }] })} />);
    expect(screen.getByText('0.8 mg in 1 g')).toBeInTheDocument();
  });

  it('should offer each suggested food to log', async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<IronOutlookCard {...props} onPick={onPick} />);
    await user.click(screen.getByRole('button', { name: /liver/i }));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'liver' }));
  });

  it('should carry a serving caution next to the food it belongs to', () => {
    render(<IronOutlookCard {...props} outlook={outlook({ caution: 'a 15 g serving is past the daily vitamin A limit' })} />);
    expect(screen.getByText(/vitamin a limit/i)).toBeInTheDocument();
  });

  it('should say the shortfall is an average, not today', () => {
    render(<IronOutlookCard {...props} outlook={outlook({ shortBy: 1.2 })} />);
    expect(screen.getByText(/On average her meals are 1\.2 mg short\./)).toBeInTheDocument();
    expect(screen.queryByText(/today/i)).not.toBeInTheDocument();
  });

  it('should say nothing about a shortfall when no day was counted', () => {
    render(<IronOutlookCard {...props} outlook={outlook({ shortBy: null })} />);
    expect(screen.queryByText(/short\./)).not.toBeInTheDocument();
    expect(screen.queryByText(/her meals are there/i)).not.toBeInTheDocument();
  });
});
