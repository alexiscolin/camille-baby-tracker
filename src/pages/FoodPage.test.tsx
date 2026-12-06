import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Timestamp } from 'firebase/firestore';
import { FoodPage } from './FoodPage';
import { FOOD_SEED } from '../data/food-seed';
import { getWeaningProgress } from '../utils/weaning-progress';
import { rankNextFoods } from '../utils/next-foods';
import type { Food } from '../types/food';
import type { Baby } from '../types/events';

vi.mock('../hooks/useFoods', () => ({ useFoods: vi.fn() }));
vi.mock('../hooks/useRangeEvents', () => ({ useRangeEvents: vi.fn() }));
/** Stands in for the meal form: shows which type it opened on and which foods it was given. */
vi.mock('../components/EventModal', () => ({
  EventModal: (p: { initialType?: string; initialItems?: { foodId: string; quantity: number; unit: string }[] }) => (
    <div role="dialog" aria-label={`${p.initialType} form`}>
      {(p.initialItems ?? []).map((i) => `${i.foodId} ${i.quantity} ${i.unit}`).join(',') || 'no food'}
    </div>
  ),
}));

/** Stands in for the charts: the milk note is a prop, and the real grid needs logged meals to show it. */
vi.mock('./FoodCharts', () => ({
  FoodCharts: (p: { milkNote: string }) => <p>{p.milkNote}</p>,
}));

const { useFoods } = await import('../hooks/useFoods');
const { useRangeEvents } = await import('../hooks/useRangeEvents');

const baby = { id: 'b1', firstName: 'Mei',
               birthDate: Timestamp.fromDate(new Date('2026-02-01')) } as never;

const props = { familyId: 'f1', babyId: 'b1', userId: 'u1', baby };

beforeEach(() => {
  vi.mocked(useRangeEvents).mockReturnValue({
    events: [], loading: false, fromCache: false, hasPendingWrites: false } as never);
});

const withFoods = (foods: Food[]) =>
  vi.mocked(useFoods).mockReturnValue({
    foods, loading: false, fromCache: false, hasPendingWrites: false } as never);

const daysAgo = (n: number) => Timestamp.fromDate(new Date(Date.now() - n * 86_400_000));

/** A catalog food with every required field, overridable per test. */
function makeFood(overrides: Partial<Food> & Pick<Food, 'id' | 'name'>): Food {
  return {
    group: 'other',
    allergens: [],
    gramsPerTsp: 5,
    minStage: 1,
    status: 'untried',
    usageCount: 1,
    exposureCount: 1,
    reactionEventIds: [],
    nutrientSource: 'seed',
    ...overrides,
  };
}

describe('FoodPage', () => {
  it('should suggest a food when the introduction window is open', async () => {
    withFoods([]);
    render(<FoodPage {...props} />);
    expect(await screen.findByText(/try next/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /log it/i })).toBeInTheDocument();
  });

  it('should name cow\'s milk in the milk estimate note', async () => {
    withFoods([]);
    render(<FoodPage {...props} baby={{ ...(baby as Baby), milkSource: 'cow', milkMlPerDay: 450 }} />);
    expect(await screen.findByText(/of cow's milk a day/)).toBeInTheDocument();
  });

  it('should open an empty meal form from Log a meal', async () => {
    const user = userEvent.setup();
    withFoods([]);
    render(<FoodPage {...props} />);
    await user.click(await screen.findByRole('button', { name: /log a meal/i }));
    expect(await screen.findByRole('dialog', { name: 'meal form' })).toHaveTextContent('no food');
  });

  it('should offer Log a meal before weaning starts too', async () => {
    withFoods([]);
    const newborn = { ...(baby as Baby), birthDate: Timestamp.fromDate(new Date(Date.now() - 30 * 86_400_000)) };
    render(<FoodPage {...props} baby={newborn} />);
    expect(await screen.findByText(/weaning normally starts/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /log a meal/i })).toBeInTheDocument();
  });

  it('should still prefill the suggested food from Log it', async () => {
    const user = userEvent.setup();
    withFoods([]);
    render(<FoodPage {...props} />);
    await user.click(await screen.findByRole('button', { name: /log it/i }));
    expect(await screen.findByRole('dialog', { name: 'meal form' })).toHaveTextContent('okayu-10x');
  });

  it('should start the food from Log it at its natural amount: porridge at 1 tsp', async () => {
    const user = userEvent.setup();
    withFoods([]);
    render(<FoodPage {...props} />);
    await user.click(await screen.findByRole('button', { name: /log it/i }));
    expect(await screen.findByRole('dialog', { name: 'meal form' })).toHaveTextContent('okayu-10x 1 tsp');
  });

  it('should keep suggesting on a day a new food was already tried', async () => {
    withFoods([
      makeFood({ id: 'okayu-10x', name: 'Okayu', group: 'grain', firstTriedAt: daysAgo(9) }),
      makeFood({ id: 'carrot', name: 'Carrot', group: 'vegetable', firstTriedAt: Timestamp.fromDate(new Date()) }),
    ]);
    render(<FoodPage {...props} />);
    expect(await screen.findByText(/already tried something new today/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /log it/i })).toBeInTheDocument();
  });

  it('should tell a family with eczema to see the doctor before starting', async () => {
    withFoods([]);
    render(<FoodPage {...props} baby={{ ...(baby as Baby), eczema: true }} />);
    expect(await screen.findByText(/eczema.*doctor before starting/i)).toBeInTheDocument();
  });

  it('should give first-taste advice for every new food, not only allergens', async () => {
    withFoods([]);
    render(<FoodPage {...props} />);
    expect(await screen.findByText(/weekday daytime, when a clinic is open/i)).toBeInTheDocument();
  });

  it('should keep a first-week baby on porridge and say when vegetables come', async () => {
    withFoods([makeFood({ id: 'okayu-10x', name: 'Okayu', group: 'grain', firstTriedAt: daysAgo(2) })]);
    render(<FoodPage {...props} />);
    expect(await screen.findByText(/keep going with porridge/i)).toBeInTheDocument();
    expect(screen.getByText(/vegetables come in after about a week/i)).toBeInTheDocument();
  });

  it('should start a baby who has not started on rice porridge', async () => {
    withFoods([]);
    render(<FoodPage {...props} />);
    expect(await screen.findByTestId('hero-food')).toHaveTextContent(/Okayu, 10:1/);
    expect(screen.getByTestId('hero-food-ja')).toHaveTextContent('10倍がゆ');
  });

  it('should not put egg, wheat or dairy first one week into weaning', async () => {
    withFoods([
      makeFood({ id: 'okayu-10x', name: 'Okayu', group: 'grain', firstTriedAt: daysAgo(7) }),
      makeFood({ id: 'carrot', name: 'Carrot', group: 'vegetable', firstTriedAt: daysAgo(2) }),
    ]);
    render(<FoodPage {...props} />);
    const hero = await screen.findByTestId('hero-food');
    expect(hero.textContent).not.toMatch(/egg|udon|yoghurt|peanut|bread|milk|tofu/i);
  });

  it('should list foods for the paediatrician separately, with their Japanese names', async () => {
    const user = userEvent.setup();
    withFoods([]);
    render(<FoodPage {...props} />);
    await user.click(await screen.findByRole('button', { name: /other options/i }));
    expect(screen.getByRole('heading', { name: /with your paediatrician/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Peanut butter.*ピーナッツペースト/ })).toBeInTheDocument();
  });

  it('should say which stage and day of solids the baby is on', async () => {
    withFoods([makeFood({ id: 'okayu-10x', name: 'Okayu', group: 'grain', firstTriedAt: daysAgo(7) })]);
    render(<FoodPage {...props} />);
    expect(await screen.findByText(/Stage 1 · 初期 .*day 8 of solids/)).toBeInTheDocument();
  });

  it('should open next week\'s shopping list', async () => {
    const user = userEvent.setup();
    withFoods([]);
    render(<FoodPage {...props} />);
    const toggle = await screen.findByRole('button', { name: /next week's shopping/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/this week's 宅配/)).toBeInTheDocument();
  });

  it('should collapse the ranked list behind a disclosure', async () => {
    const user = userEvent.setup();
    withFoods([]);
    render(<FoodPage {...props} />);
    const toggle = await screen.findByRole('button', { name: /other options/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('should render 29 allergen tokens', async () => {
    withFoods([]);
    render(<FoodPage {...props} />);
    expect(await screen.findAllByTestId('allergen-token')).toHaveLength(29);
  });

  it('should never use the word safe', async () => {
    withFoods([]);
    const { container } = render(<FoodPage {...props} />);
    await screen.findByText(/allergens/i);
    expect(container.textContent).not.toMatch(/\bsafe\b/i);
  });

  it('should roll a confirmed allergy and a suspicion up to their allergen tokens', async () => {
    withFoods([
      makeFood({ id: 'egg-yolk', name: 'Egg yolk', allergens: ['egg'], status: 'confirmed_allergy' }),
      makeFood({ id: 'plain-yoghurt', name: 'Yoghurt', allergens: ['milk'], status: 'suspected' }),
      makeFood({ id: 'carrot', name: 'Carrot', allergens: [], status: 'safe', exposureCount: 5 }),
    ]);
    render(<FoodPage {...props} />);
    expect(await screen.findByRole('button', { name: /^Egg — Allergy/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Milk — Suspected/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Crab — Not introduced/ })).toBeInTheDocument();
  });

  it('should name the other allergens a status would change through a food carrying several', async () => {
    withFoods([
      makeFood({ id: 'rice-cracker', name: 'Rice cracker', allergens: ['wheat', 'milk', 'soy'] }),
      makeFood({ id: 'udon', name: 'Udon', allergens: ['wheat'] }),
      makeFood({ id: 'egg-yolk', name: 'Egg yolk', allergens: ['egg'] }),
    ]);
    render(<FoodPage {...props} />);
    await userEvent.setup().click(await screen.findByRole('button', { name: /^Wheat — / }));
    expect(screen.getByText('Applies to the 2 foods in your catalog carrying it. They also carry milk, soy: those may change too.'))
      .toBeInTheDocument();
  });

  it('should show a no-reaction count rather than a verdict on the allergen token', async () => {
    withFoods([
      makeFood({ id: 'shirasu', name: 'Shirasu', allergens: ['salmon'], status: 'safe', exposureCount: 4 }),
    ]);
    render(<FoodPage {...props} />);
    expect(await screen.findByRole('button', { name: /^Salmon — No reaction ×4/ })).toBeInTheDocument();
  });

  it('should tick the allergen tokens already introduced, and only those', async () => {
    withFoods([
      makeFood({ id: 'egg-yolk', name: 'Egg yolk', allergens: ['egg'], exposureCount: 1, firstTriedAt: daysAgo(3) }),
    ]);
    render(<FoodPage {...props} />);
    const egg = await screen.findByRole('button', { name: /^Egg — Tried ×1/ });
    expect(egg.querySelector('[data-testid="introduced-check"]')).not.toBeNull();
    const crab = screen.getByRole('button', { name: /^Crab — Not introduced/ });
    expect(crab.querySelector('[data-testid="introduced-check"]')).toBeNull();
  });

  it('should colour each allergen token as its legend dot says', async () => {
    withFoods([
      makeFood({ id: 'shirasu', name: 'Shirasu', allergens: ['salmon'], exposureCount: 3, firstTriedAt: daysAgo(9) }),
      makeFood({ id: 'plain-yoghurt', name: 'Yoghurt', allergens: ['milk'], status: 'suspected', firstTriedAt: daysAgo(2) }),
      makeFood({ id: 'egg-yolk', name: 'Egg yolk', allergens: ['egg'], status: 'confirmed_allergy', firstTriedAt: daysAgo(5) }),
    ]);
    const { container } = render(<FoodPage {...props} />);
    const token = (name: RegExp) => screen.getByRole('button', { name });
    await screen.findByRole('button', { name: /^Salmon — No reaction ×3/ });
    const legend = (label: string) => [...container.querySelectorAll('p span')]
      .find((dot) => dot.nextSibling?.textContent?.trim() === label);

    expect(token(/^Salmon — /)).toHaveClass('clear');
    expect(legend('no reaction')).toHaveClass('clear');
    expect(token(/^Milk — /)).toHaveClass('watch');
    expect(legend('watch')).toHaveClass('watch');
    expect(token(/^Egg — /)).toHaveClass('alert');
    expect(legend('allergy')).toHaveClass('alert');
    expect(token(/^Crab — /)).toHaveClass('none');
    expect(legend('not introduced')).toHaveClass('none');
  });

  it('should not call a recently introduced food "not introduced"', async () => {
    withFoods([
      makeFood({ id: 'carrot', name: 'Carrot', group: 'vegetable', exposureCount: 2, firstTriedAt: daysAgo(3) }),
    ]);
    render(<FoodPage {...props} />);
    expect(await screen.findByText('Tried ×2')).toBeInTheDocument();
  });

  it('should list every food tried, by the three nutrition groups', async () => {
    withFoods([
      makeFood({ id: 'okayu-10x', name: 'Okayu', group: 'grain', firstTriedAt: daysAgo(20) }),
      makeFood({ id: 'carrot', name: 'Carrot', group: 'vegetable', firstTriedAt: daysAgo(10) }),
      makeFood({ id: 'apple', name: 'Apple', group: 'fruit', firstTriedAt: daysAgo(9) }),
      makeFood({ id: 'tofu', name: 'Tofu', group: 'protein', firstTriedAt: daysAgo(5) }),
      makeFood({ id: 'plain-yoghurt', name: 'Yoghurt', group: 'dairy', firstTriedAt: daysAgo(4) }),
      makeFood({ id: 'broccoli', name: 'Broccoli', group: 'vegetable' }),
      ...Array.from({ length: 12 }, (_, i) =>
        makeFood({ id: `veg-${i}`, name: `Veg ${i}`, group: 'vegetable', firstTriedAt: daysAgo(3) })),
    ]);
    render(<FoodPage {...props} />);
    const group = (name: RegExp) => within(screen.getByRole('list', { name }));
    expect(group(/energy/i).getAllByRole('listitem').map((li) => li.textContent))
      .toEqual([expect.stringMatching(/^Okayu/)]);
    expect(group(/vitamins/i).getByText('Apple')).toBeInTheDocument();
    expect(group(/vitamins/i).getByText('Veg 0')).toBeInTheDocument();
    expect(group(/vitamins/i).queryByText('Broccoli')).not.toBeInTheDocument();
    expect(group(/protein/i).getByText('Yoghurt')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: /other/i })).not.toBeInTheDocument();
  });

  it('should keep fats and other solids in their own row, and leave drinks out', async () => {
    withFoods([
      makeFood({ id: 'olive-oil', name: 'Olive oil', group: 'fat', firstTriedAt: daysAgo(3) }),
      makeFood({ id: 'water', name: 'Water', group: 'other', firstTriedAt: daysAgo(3) }),
    ]);
    render(<FoodPage {...props} />);
    expect(within(screen.getByRole('list', { name: /other/i })).getByText('Olive oil')).toBeInTheDocument();
    expect(screen.queryByText('Water')).not.toBeInTheDocument();
  });

  it('should render held-back candidates with their reason instead of hiding them', async () => {
    const user = userEvent.setup();
    withFoods([
      makeFood({ id: 'plain-yoghurt', name: 'Yoghurt', allergens: ['milk'], status: 'suspected' }),
    ]);
    render(<FoodPage {...props} />);
    await user.click(await screen.findByRole('button', { name: /other options/i }));
    const held = await screen.findAllByText(/held back —/i);
    expect(held.length).toBeGreaterThan(0);
    expect(held[0].textContent).toMatch(/Yoghurt/);
  });

  describe('iron card suggestions', () => {
    const babyAged = (months: number) => ({ ...props, baby: { id: 'b1', firstName: 'Mei',
      birthDate: Timestamp.fromDate(new Date(Date.now() - months * 30.5 * 86_400_000)) } as never });

    it('should not suggest dried shrimp to a 7-month-old with nothing introduced', async () => {
      withFoods([]);
      render(<FoodPage {...babyAged(7)} />);
      expect(await screen.findByRole('heading', { name: 'Iron' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /dried shrimp/i })).not.toBeInTheDocument();
    });

    it('should suggest only foods that are ready now or already introduced, at stage 2', async () => {
      const startedAt = Timestamp.fromDate(new Date(Date.now() - 45 * 86_400_000));
      const seedFood = (id: string) => {
        const s = FOOD_SEED.find((f) => f.id === id);
        if (!s) throw new Error(id);
        return makeFood({ id, name: s.name, group: s.group, allergens: [...s.allergens],
          minStage: s.minStage, status: 'safe', firstTriedAt: daysAgo(40) });
      };
      const foods = ['okayu-5x', 'carrot', 'shirasu'].map(seedFood);
      withFoods(foods);
      const birthDate = Timestamp.fromDate(new Date(Date.now() - 230 * 86_400_000));
      render(<FoodPage {...props} baby={{ id: 'b1', firstName: 'Mei', birthDate, weaningStartedAt: startedAt } as never} />);
      const card = (await screen.findByRole('heading', { name: 'Iron' })).closest('section') as HTMLElement;
      const shown = within(card).queryAllByRole('button').map((b) => FOOD_SEED.find((f) => b.textContent?.startsWith(f.name))?.id);
      expect(shown.length).toBeGreaterThan(0);

      const progress = getWeaningProgress({ birthDate: birthDate.toDate(),
        weaningStartedAt: startedAt.toDate(), foods, now: new Date() });
      expect(progress.stage).toBe(2);
      const now = new Set(rankNextFoods({ seed: FOOD_SEED, foods, progress, now: new Date() })
        .filter((c) => c.readiness === 'now').map((c) => c.seed.id));
      const introduced = new Set(foods.map((f) => f.id));
      for (const id of shown) expect(id !== undefined && (now.has(id) || introduced.has(id))).toBe(true);
      expect(shown).not.toContain('dried-shrimp');
    });

    it('should not suggest an introduced liver with a suspected reaction', async () => {
      withFoods([makeFood({ id: 'pork-liver-boiled', name: 'Pork liver, boiled', group: 'protein',
        allergens: ['pork'], status: 'suspected', firstTriedAt: daysAgo(5) })]);
      render(<FoodPage {...babyAged(10)} />);
      expect(await screen.findByRole('heading', { name: 'Iron' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /pork liver/i })).not.toBeInTheDocument();
    });

    it('should say how short the meals are on average once a past day is logged', async () => {
      withFoods([]);
      vi.mocked(useRangeEvents).mockReturnValue({
        events: [{ id: 'm1', type: 'meal', mealSlot: 'lunch', timestamp: daysAgo(2),
          items: [{ foodId: 'carrot', name: 'Carrot', quantity: 20, unit: 'g' }] }],
        loading: false, fromCache: false, hasPendingWrites: false } as never);
      render(<FoodPage {...babyAged(10)} />);
      const card = (await screen.findByRole('heading', { name: 'Iron' })).closest('section') as HTMLElement;
      expect(within(card).getByText(/On average her meals are/)).toBeInTheDocument();
    });

    it('should not claim a shortfall when meals are logged only today', async () => {
      withFoods([]);
      vi.mocked(useRangeEvents).mockReturnValue({
        events: [{ id: 'm1', type: 'meal', mealSlot: 'lunch', timestamp: Timestamp.fromDate(new Date()),
          items: [{ foodId: 'carrot', name: 'Carrot', quantity: 20, unit: 'g' }] }],
        loading: false, fromCache: false, hasPendingWrites: false } as never);
      render(<FoodPage {...babyAged(10)} />);
      const card = (await screen.findByRole('heading', { name: 'Iron' })).closest('section') as HTMLElement;
      expect(within(card).queryByText(/short\./)).not.toBeInTheDocument();
    });
  });
});
