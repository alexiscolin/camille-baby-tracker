import { useState, useEffect } from 'react';
import type { Food } from '../types/food';
import { subscribeToFoods } from '../services/food-catalog';

export function useFoods(familyId: string | undefined) {
  const [foods, setFoods] = useState<Food[]>([]);
  // Tracks which family the data in state actually belongs to, so `loading`
  // can be derived from a mismatch instead of reset with a synchronous
  // setState in the effect body (which trips react-hooks/set-state-in-effect).
  // This also means `loading` stays true across a familyId change until the
  // new family's first snapshot (or error) arrives, instead of going stale.
  const [loadedFamilyId, setLoadedFamilyId] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [hasPendingWrites, setHasPendingWrites] = useState(false);
  /**
   * A refused or failed read, with the family it was for. It used to count as loaded, the catalog
   * empty: every food of a meal then looked new, and its save reset a known food's status and
   * counters to a new one's. Kept per family, as `loadedFamilyId`, so another family starts afresh.
   */
  const [failure, setFailure] = useState<{ familyId: string; message: string } | null>(null);

  useEffect(() => {
    if (!familyId) return;

    const unsubscribe = subscribeToFoods(
      familyId,
      (result) => {
        setFoods(result.foods);
        setFromCache(result.fromCache);
        setHasPendingWrites(result.hasPendingWrites);
        setFailure(null);
        setLoadedFamilyId(familyId);
      },
      (subscriptionError) => {
        setFailure({ familyId, message: subscriptionError.message });
        setLoadedFamilyId(familyId);
      },
    );

    return unsubscribe;
  }, [familyId]);

  const loading = familyId ? loadedFamilyId !== familyId : false;
  const error = familyId && failure?.familyId === familyId ? failure.message : null;

  return { foods, loading, fromCache, hasPendingWrites, error };
}
