import { describe, it, expect, vi, beforeEach } from 'vitest';
import { deleteMeal } from './events';

const getDocs = vi.fn();
const deleteDoc = vi.fn();
const where = vi.fn((...args: unknown[]) => ({ where: args }));
const calls: string[] = [];
const tx = {
  get: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
};
const runTransaction = vi.fn(async (_db: unknown, fn: (t: typeof tx) => Promise<void>) => fn(tx));

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...actual,
    collection: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
    doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
    query: vi.fn((...args: unknown[]) => ({ query: args })),
    where: (...args: unknown[]) => where(...args),
    getDocs: (...args: unknown[]) => getDocs(...args),
    deleteDoc: (...args: unknown[]) => deleteDoc(...args),
    runTransaction: (...args: Parameters<typeof runTransaction>) => runTransaction(...args),
  };
});

vi.mock('./firebase', () => ({ db: {} }));

type Raw = Record<string, unknown>;
const rawFood = (over: Raw = {}): Raw => ({
  name: 'Egg', group: 'protein', allergens: [], gramsPerTsp: 5, minStage: 1,
  status: 'untried', usageCount: 1, exposureCount: 1, reactionEventIds: [],
  nutrientSource: 'seed', ...over,
});

/** The query result (ids only matter) and what the transaction then reads fresh. */
function serverState(foods: Record<string, Raw | null>) {
  const ids = Object.keys(foods);
  getDocs.mockResolvedValue({ empty: ids.length === 0, docs: ids.map((id) => ({ ref: { id } })) });
  tx.get.mockImplementation(async (ref: { id: string }) => {
    calls.push('get');
    const data = foods[ref.id];
    return { id: ref.id, exists: () => data !== null, data: () => data ?? undefined };
  });
}

describe('deleteMeal', () => {
  beforeEach(() => {
    calls.length = 0;
    getDocs.mockReset();
    deleteDoc.mockReset().mockResolvedValue(undefined);
    where.mockClear();
    runTransaction.mockClear();
    tx.get.mockReset();
    tx.update.mockReset().mockImplementation(() => { calls.push('write'); });
    tx.delete.mockReset().mockImplementation(() => { calls.push('write'); });
  });

  it('should look for the foods whose reaction names this meal', async () => {
    serverState({});
    await deleteMeal('fam-1', 'meal-1');

    expect(where).toHaveBeenCalledWith('reactionEventIds', 'array-contains', 'meal-1');
  });

  it('should only delete the event, without a transaction, when no food is flagged', async () => {
    serverState({});
    await deleteMeal('fam-1', 'meal-1');

    expect(deleteDoc).toHaveBeenCalledWith({ path: 'families/fam-1/events/meal-1' });
    expect(runTransaction).not.toHaveBeenCalled();
  });

  it('should release a food suspected only by this meal and delete the event', async () => {
    serverState({ egg: rawFood({ status: 'suspected', reactionEventIds: ['meal-1'] }) });
    await deleteMeal('fam-1', 'meal-1');

    expect(tx.update).toHaveBeenCalledOnce();
    expect(tx.update).toHaveBeenCalledWith(
      { path: 'families/fam-1/foods/egg' },
      { status: 'untried', reactionEventIds: [], statusUpdatedAt: expect.anything() },
    );
    expect(tx.delete).toHaveBeenCalledWith({ path: 'families/fam-1/events/meal-1' });
    expect(deleteDoc).not.toHaveBeenCalled();
  });

  it('should keep a food suspected by another meal', async () => {
    serverState({ tofu: rawFood({ status: 'suspected', reactionEventIds: ['meal-1', 'meal-0'] }) });
    await deleteMeal('fam-1', 'meal-1');

    expect(tx.update).toHaveBeenCalledWith(
      { path: 'families/fam-1/foods/tofu' },
      { status: 'suspected', reactionEventIds: ['meal-0'], statusUpdatedAt: expect.anything() },
    );
  });

  it('should not overwrite a lock set elsewhere, but still delete the event', async () => {
    serverState({ egg: rawFood({ status: 'confirmed_allergy', reactionEventIds: [] }) });
    await deleteMeal('fam-1', 'meal-1');

    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.delete).toHaveBeenCalledOnce();
  });

  it('should skip a flagged food that no longer exists', async () => {
    serverState({ gone: null });
    await deleteMeal('fam-1', 'meal-1');

    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.delete).toHaveBeenCalledOnce();
  });

  it('should read every food before the first write', async () => {
    serverState({
      egg: rawFood({ status: 'suspected', reactionEventIds: ['meal-1'] }),
      tofu: rawFood({ status: 'suspected', reactionEventIds: ['meal-1'] }),
    });
    await deleteMeal('fam-1', 'meal-1');

    expect(calls).toEqual(['get', 'get', 'write', 'write', 'write']);
  });

  it('should propagate a rejected transaction', async () => {
    serverState({ egg: rawFood({ status: 'suspected', reactionEventIds: ['meal-1'] }) });
    runTransaction.mockRejectedValueOnce(new Error('offline'));

    await expect(deleteMeal('fam-1', 'meal-1')).rejects.toThrow('offline');
  });
});
