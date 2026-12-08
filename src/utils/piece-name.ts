import type { PieceName } from '../types/food';

export const MAX_PIECE_NAME_LENGTH = 30;
const MAX_WORDS = 3;

const pluralOf = (noun: string): string => {
  if (/(s|x|ch|sh)$/.test(noun)) return `${noun}es`;
  if (/[^aeiou]y$/.test(noun)) return `${noun.slice(0, -1)}ies`;
  return `${noun}s`;
};

/**
 * The noun a food is counted in, from its singular as a model or a parent wrote it: trimmed,
 * lowercased, with an English plural. Null when it is not a short noun (empty, too long, a digit,
 * or more than three words).
 */
export function pieceNameFrom(singular: string): PieceName | null {
  const one = singular.trim().toLowerCase();
  if (!one || one.length > MAX_PIECE_NAME_LENGTH || /\d/.test(one)) return null;
  if (one.split(/\s+/).length > MAX_WORDS) return null;
  return { one, other: pluralOf(one) };
}
