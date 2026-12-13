import { describe, expectTypeOf, it } from 'vitest';
import type { MealEvent, StoredMealItem } from './food';

// A row keeps in memory how it was asked and drawn (heard, choices, partOf…): what a meal saves
// leaves all of it out, by its type, so a field added for the form is never saved by mistake.
describe('StoredMealItem', () => {
  it('should hold only the fields a meal saves', () => {
    expectTypeOf<keyof StoredMealItem>().toEqualTypeOf<'foodId' | 'name' | 'quantity' | 'unit' | 'acceptance' | 'firstTry' | 'amountUnknown'>();
  });

  it('should be what a meal event holds', () => {
    expectTypeOf<MealEvent['items']>().toEqualTypeOf<StoredMealItem[]>();
  });
});
