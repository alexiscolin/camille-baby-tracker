import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { deleteMeal } from './events';
import type { Food } from '../types/food';

const batchDelete = vi.fn();
const batchUpdate = vi.fn();
const batchCommit = vi.fn();

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...actual,
    collection: vi.fn(() => ({})),
    doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
    writeBatch: vi.fn(() => ({
      delete: (...args: unknown[]) => batchDelete(...args),
      update: (...args: unknown[]) => batchUpdate(...args),
      commit: () => batchCommit(),
    })),
  };
});

vi.mock('./firebase', () => ({ db: {} }));

const food = (id: string, over: Partial<Food> = {}): Food => ({
  id, name: id, group: 'protein', allergens: [], gramsPerTsp: 5, minStage: 1,
  status: 'untried', usageCount: 1, exposureCount: 1, reactionEventIds: [],
  nutrientSource: 'seed', ...over,
});

describe('deleteMeal', () => {
  const stamp = Timestamp.fromDate(new Date(2026, 11, 4, 12, 0));

  beforeEach(() => {
    batchDelete.mockReset();
    batchUpdate.mockReset();
    batchCommit.mockReset().mockResolvedValue(undefined);
  });

  it('should delete the meal and update each changed food in one commit', async () => {
    await deleteMeal('fam-1', 'meal-1', [
      food('egg', { status: 'untried', reactionEventIds: [] }),
      food('tofu', { status: 'suspected', reactionEventIds: ['meal-0'] }),
    ], stamp);

    expect(batchDelete).toHaveBeenCalledOnce();
    expect(batchDelete).toHaveBeenCalledWith({ path: 'families/fam-1/events/meal-1' });
    expect(batchUpdate).toHaveBeenCalledTimes(2);
    expect(batchUpdate).toHaveBeenNthCalledWith(1, { path: 'families/fam-1/foods/egg' }, {
      status: 'untried', reactionEventIds: [], statusUpdatedAt: stamp,
    });
    expect(batchUpdate).toHaveBeenNthCalledWith(2, { path: 'families/fam-1/foods/tofu' }, {
      status: 'suspected', reactionEventIds: ['meal-0'], statusUpdatedAt: stamp,
    });
    expect(batchCommit).toHaveBeenCalledOnce();
  });

  it('should only delete the meal when no food changed', async () => {
    await deleteMeal('fam-1', 'meal-1', [], stamp);

    expect(batchDelete).toHaveBeenCalledOnce();
    expect(batchUpdate).not.toHaveBeenCalled();
    expect(batchCommit).toHaveBeenCalledOnce();
  });
});
