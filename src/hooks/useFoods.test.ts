import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useFoods } from './useFoods';
import { subscribeToFoods } from '../services/food-catalog';

vi.mock('../services/food-catalog', () => ({
  subscribeToFoods: vi.fn(),
}));

const subscribe = vi.mocked(subscribeToFoods);

describe('useFoods', () => {
  beforeEach(() => {
    subscribe.mockReset();
  });

  it('should be loading until the catalog arrives', () => {
    subscribe.mockImplementation(() => () => {});
    const { result } = renderHook(() => useFoods('fam-1'));
    expect(result.current.loading).toBe(true);
    expect(result.current.error).toBeNull();
  });

  /**
   * A refused or failed read used to look like a loaded, empty catalog: every food of a meal then
   * looked new, and its save reset a known food's status and counters to a new one's.
   */
  it('should surface a subscription failure instead of reporting an empty catalog', async () => {
    subscribe.mockImplementation((_familyId, _onNext, onError) => {
      onError?.(new Error('Missing or insufficient permissions.'));
      return () => {};
    });
    const { result } = renderHook(() => useFoods('fam-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('Missing or insufficient permissions.');
    expect(result.current.foods).toEqual([]);
  });

  it('should clear the error once a snapshot arrives', async () => {
    let next: Parameters<typeof subscribeToFoods>[1] = () => {};
    subscribe.mockImplementation((_familyId, onNext, onError) => {
      next = onNext;
      onError?.(new Error('offline'));
      return () => {};
    });
    const { result } = renderHook(() => useFoods('fam-1'));
    await waitFor(() => expect(result.current.error).toBe('offline'));
    next({ foods: [], fromCache: false, hasPendingWrites: false });
    await waitFor(() => expect(result.current.error).toBeNull());
  });

  // An error belongs to the family it was read for: another family's catalog starts afresh.
  it('should drop the error when the family changes', async () => {
    subscribe.mockImplementation((familyId, _onNext, onError) => {
      if (familyId === 'fam-1') onError?.(new Error('denied'));
      return () => {};
    });
    const { result, rerender } = renderHook(({ id }) => useFoods(id), { initialProps: { id: 'fam-1' } });
    await waitFor(() => expect(result.current.error).toBe('denied'));
    rerender({ id: 'fam-2' });
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(true);
  });
});
