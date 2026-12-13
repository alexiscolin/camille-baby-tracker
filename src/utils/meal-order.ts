import type { MealItem } from '../types/food';
import type { VoiceDraft, VoiceQuestion } from '../types/voice-meal';
import { photoLines, type PhotoLine } from './photo-lines';

/**
 * A draft's rows and questions in the order their foods were said, each given its place in the
 * meal's one list (`seq`), counting from `first`; `next`: the first place left after them. A
 * question that does not say where it was said comes after the draft's rows.
 */
export function placeDraft(
  draft: Pick<VoiceDraft, 'ready' | 'questions'>, first: number,
): { ready: MealItem[]; questions: VoiceQuestion[]; next: number } {
  let seq = first;
  const ready: MealItem[] = [];
  const questions: VoiceQuestion[] = [];
  const placeQuestionsAfter = (rows: number) => {
    for (const question of draft.questions) {
      if (Math.min(question.afterRows ?? Infinity, draft.ready.length) !== rows) continue;
      const placed = { ...question, seq: seq++ };
      delete placed.afterRows;
      questions.push(placed);
    }
  };
  draft.ready.forEach((row, i) => {
    placeQuestionsAfter(i);
    ready.push({ ...row, seq: seq++ });
  });
  placeQuestionsAfter(draft.ready.length);
  return { ready, questions, next: seq };
}

/** One entry of the meal's list as drawn: a row typed or answered, a photo's line, an open question. */
export type MealEntry =
  | { kind: 'row'; item: MealItem }
  | { kind: 'line'; line: PhotoLine }
  | { kind: 'question'; question: VoiceQuestion };

/** Ascending, `Infinity` (no place yet) last, ties kept in the order given. */
const byPlace = (a: { at: number }, b: { at: number }) => (a.at === b.at ? 0 : a.at < b.at ? -1 : 1);

/**
 * The meal's one list, in the order its foods came (`seq`): a row where its place says, a photo's
 * line at its first row, a question where it was said. A row with no place yet (a meal handed in
 * without one) keeps its place in the meal; a question without one comes last.
 */
export function mealEntries(items: MealItem[], questions: VoiceQuestion[]): MealEntry[] {
  const placeOf = (item: MealItem) => item.seq ?? items.indexOf(item);
  const entries: { entry: MealEntry; at: number }[] = [
    ...items.filter((item) => !item.scale).map((item) => ({ entry: { kind: 'row' as const, item }, at: placeOf(item) })),
    ...photoLines(items).map((line) => ({ entry: { kind: 'line' as const, line }, at: Math.min(...line.rows.map(placeOf)) })),
    ...questions.map((question) => ({ entry: { kind: 'question' as const, question }, at: question.seq ?? Infinity })),
  ];
  return entries.sort(byPlace).map(({ entry }) => entry);
}

/** The meal's rows in the order its list draws them, a line's rows together: it is saved, and reopened, as it was seen. */
export function inListOrder(items: MealItem[]): MealItem[] {
  return mealEntries(items, []).flatMap((entry) => (entry.kind === 'row' ? [entry.item] : entry.kind === 'line' ? entry.line.rows : []));
}
