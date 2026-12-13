import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { FOOD_SEED } from '../data/food-seed';
import { slugify } from '../utils/slugify';
import { rankSuggestions } from '../utils/food-search';
import { newMealItem } from '../utils/natural-unit';
import type { FoodSuggestion } from '../utils/food-search';
import { MAX_MEAL_ITEMS } from '../types/food';
import type { Food, MealItem } from '../types/food';
import styles from './FoodTagInput.module.css';

interface FoodTagInputProps {
  items: MealItem[];
  onChange: (items: MealItem[]) => void;
  /**
   * The food just picked, whether added now or already in the meal: its row is the one to open.
   * `moveOn`: the parent is done with the field (a tap, or the return key of a phone's keyboard),
   * so focus is to go to what opened; the keyboard would cover it. Enter at a keyboard stays, for
   * the next food typed.
   */
  onPick?: (foodId: string, moveOn: boolean) => void;
  /** Foods in the meal but not as chips (a photo's line, a dictation's question): picked, never added again. */
  elsewhere?: readonly string[];
  foods: Food[];
  maxItems?: number;
}

/** A phone or tablet: its return key leaves a keyboard over what was just opened. */
const touchScreen = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;

export function FoodTagInput({ items, onChange, onPick, elsewhere = [], foods, maxItems = MAX_MEAL_ITEMS }: FoodTagInputProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;

  const suggestions = useMemo(() => rankSuggestions(query, foods, FOOD_SEED), [query, foods]);
  const showList = open && suggestions.length > 0;
  const atMax = items.length >= maxItems;
  const wrapperRef = useRef<HTMLDivElement>(null);

  // The list lies over the fields below it: any tap or focus elsewhere closes it, and that tap
  // still lands. A tap on plain text does not blur the field on iOS, so blur alone is not enough.
  useEffect(() => {
    if (!showList) return;
    const closeIfOutside = (event: Event) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeIfOutside);
    document.addEventListener('focusin', closeIfOutside);
    return () => {
      document.removeEventListener('pointerdown', closeIfOutside);
      document.removeEventListener('focusin', closeIfOutside);
    };
  }, [showList]);

  const removeItem = (index: number) => {
    onChange(items.filter((_, i) => i !== index));
  };

  const commitItem = (newItem: MealItem, moveOn: boolean) => {
    // A food is in the meal once: picked again, its row opens rather than a second one.
    const present = elsewhere.includes(newItem.foodId) || items.some((item) => item.foodId === newItem.foodId);
    if (!present) onChange([...items, newItem]);
    onPick?.(newItem.foodId, moveOn);
    setQuery('');
    setOpen(false);
    setHighlightIndex(0);
  };

  const selectSuggestion = (suggestion: FoodSuggestion, moveOn: boolean) => {
    commitItem(newMealItem(suggestion, foods.find((f) => f.id === suggestion.id)?.lastAmount), moveOn);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setHighlightIndex((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightIndex((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (showList) {
        selectSuggestion(suggestions[Math.min(highlightIndex, suggestions.length - 1)], touchScreen());
        return;
      }
      // Closed by a tap outside, the field focused: show the suggestions, never pick one unseen.
      if (suggestions.length > 0) {
        setOpen(true);
        return;
      }
      const trimmed = query.trim();
      if (!trimmed) return;
      // A hand-typed food has no natural unit yet: its row asks how it is given, then how much.
      commitItem(newMealItem({ id: slugify(trimmed), name: trimmed }), touchScreen());
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={wrapperRef} className={styles.wrapper}>
      <div className={styles.chips}>
        {items.map((item, index) => (
          <span key={`${item.foodId}-${index}`} className={styles.chip}>
            {item.name}
            <button
              type="button"
              className={styles.removeButton}
              aria-label={`remove ${item.name}`}
              onClick={() => removeItem(index)}
            >
              <X size={12} />
            </button>
          </span>
        ))}
      </div>
      {!atMax && (
        <input
          type="text"
          role="combobox"
          aria-label="Add food"
          placeholder="Search or add a food"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={showList ? listboxId : undefined}
          aria-activedescendant={showList ? `${baseId}-option-${highlightIndex}` : undefined}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setHighlightIndex(0);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={handleKeyDown}
        />
      )}
      {showList && (
        <ul id={listboxId} role="listbox" className={styles.listbox}>
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.id}
              id={`${baseId}-option-${index}`}
              role="option"
              aria-selected={index === highlightIndex}
              className={`${styles.option} ${index === highlightIndex ? styles.optionHighlighted : ''}`}
              onMouseEnter={() => setHighlightIndex(index)}
              onClick={() => selectSuggestion(suggestion, true)}
            >
              <span className={styles.optionName}>{suggestion.name}</span>
              {suggestion.nameJa && <span className={styles.optionNameJa} lang="ja">{suggestion.nameJa}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
