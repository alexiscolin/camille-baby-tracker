import { differenceInMonths } from 'date-fns';
import type { WeaningStage } from '../types/food';

export const STAGE_LABELS: Record<WeaningStage, string> = {
  1: 'Stage 1 · 初期 · 5-6 months',
  2: 'Stage 2 · 中期 · 7-8 months',
  3: 'Stage 3 · 後期 · 9-11 months',
  4: 'Stage 4 · 完了期 · 12-18 months',
};

/** The stage at an age in whole months; null before weaning normally starts at 5 months. */
export function stageAtMonths(months: number): WeaningStage | null {
  if (months < 5) return null;
  if (months < 7) return 1;
  if (months < 9) return 2;
  if (months < 12) return 3;
  return 4;
}

/** Returns null before weaning normally starts at 5 months. */
export function getWeaningStage(birthDate: Date, on: Date = new Date()): WeaningStage | null {
  return stageAtMonths(differenceInMonths(on, birthDate));
}
