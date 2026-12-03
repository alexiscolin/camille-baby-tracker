import {
  collection,
  addDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  Timestamp,
  deleteDoc,
  doc,
  updateDoc,
  getDocs,
  runTransaction,
} from 'firebase/firestore';
import { db } from './firebase';
import type { BabyEvent, FeedingEvent, PeeEvent, PoopEvent, MedicationEvent, BathEvent,
  MilestoneEvent,
} from '../types/events';
import type { Food, MealEvent } from '../types/food';
import { normalizeFeedingEvent } from '../utils/feeding-helpers';
import { isValidFoodData } from './food-catalog';
import { changedFoods, withdrawReaction, reactionUpdate } from '../utils/food-status';
import { EVENT_TYPES } from '../utils/event-config';

type NewEvent =
  | Omit<FeedingEvent, 'id' | 'createdAt'>
  | Omit<PeeEvent, 'id' | 'createdAt'>
  | Omit<PoopEvent, 'id' | 'createdAt'>
  | Omit<MedicationEvent, 'id' | 'createdAt'>
  | Omit<BathEvent, 'id' | 'createdAt'>
  | Omit<MealEvent, 'id' | 'createdAt'>
  | Omit<MilestoneEvent, 'id' | 'createdAt'>;

const VALID_EVENT_TYPES = new Set<string>(EVENT_TYPES);

function isValidEventData(data: Record<string, unknown>): boolean {
  return (
    typeof data.babyId === 'string' &&
    typeof data.type === 'string' &&
    VALID_EVENT_TYPES.has(data.type) &&
    data.timestamp != null &&
    typeof (data.timestamp as { toDate?: unknown }).toDate === 'function' &&
    typeof data.createdBy === 'string'
  );
}

function eventsCollection(familyId: string) {
  return collection(db, 'families', familyId, 'events');
}

export function addEvent(
  familyId: string,
  event: NewEvent,
) {
  return addDoc(eventsCollection(familyId), {
    ...event,
    createdAt: Timestamp.now(),
  });
}

export function updateEvent(
  familyId: string,
  eventId: string,
  data: Partial<BabyEvent>,
) {
  return updateDoc(doc(db, 'families', familyId, 'events', eventId), data);
}

export function deleteEvent(familyId: string, eventId: string) {
  return deleteDoc(doc(db, 'families', familyId, 'events', eventId));
}

/**
 * Deletes a meal and releases the foods its reaction had flagged, computed on
 * server state: a screen's snapshot can be stale (another parent may have
 * locked the food since), and a web batch has no preconditions.
 *
 * Nothing flagged -> a plain delete, which keeps working offline. Otherwise one
 * transaction: every read first, then the writes.
 */
export async function deleteMeal(familyId: string, mealId: string): Promise<void> {
  const eventRef = doc(db, 'families', familyId, 'events', mealId);
  const flagged = await getDocs(query(
    collection(db, 'families', familyId, 'foods'),
    where('reactionEventIds', 'array-contains', mealId),
  ));
  if (flagged.empty) {
    await deleteDoc(eventRef);
    return;
  }
  await runTransaction(db, async (tx) => {
    const snaps = [];
    for (const d of flagged.docs) snaps.push(await tx.get(d.ref));
    const fresh: Food[] = [];
    for (const snap of snaps) {
      const data = snap.data();
      if (!snap.exists() || !data || !isValidFoodData(data)) continue;
      fresh.push({ id: snap.id, ...data } as Food);
    }
    const catalog = new Map(fresh.map((f) => [f.id, f]));
    const stamp = Timestamp.now();
    for (const food of changedFoods(withdrawReaction(fresh, mealId), catalog)) {
      tx.update(
        doc(db, 'families', familyId, 'foods', food.id),
        reactionUpdate(food, stamp),
      );
    }
    tx.delete(eventRef);
  });
}

export interface SubscriptionResult {
  events: BabyEvent[];
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export function subscribeToEvents(
  familyId: string,
  babyId: string,
  startDate: Date,
  endDate: Date,
  callback: (result: SubscriptionResult) => void,
  onError?: (error: Error) => void,
) {
  const q = query(
    eventsCollection(familyId),
    where('babyId', '==', babyId),
    where('timestamp', '>=', Timestamp.fromDate(startDate)),
    where('timestamp', '<=', Timestamp.fromDate(endDate)),
    orderBy('timestamp', 'desc'),
  );

  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const events: BabyEvent[] = [];
      for (const d of snapshot.docs) {
        const raw = d.data();
        if (!isValidEventData(raw)) continue;
        const normalized = raw.type === 'feeding' ? normalizeFeedingEvent(raw) : raw;
        events.push({ id: d.id, ...normalized } as BabyEvent);
      }
      callback({
        events,
        fromCache: snapshot.metadata.fromCache,
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
      });
    },
    (error) => {
      if (onError) {
        onError(error);
      } else if (import.meta.env.DEV) {
        console.error('Firestore subscription error:', error);
      }
    },
  );
}
