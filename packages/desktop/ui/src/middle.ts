// A name too long for its place, cut in its middle.

import { withoutBidi } from './controls.ts';

/** The longest a branch's name shows before its middle gives way to an ellipsis. */
const BRANCH_SHOWN = 30;

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * `text`, with its middle cut out for an ellipsis when it's longer than `length` characters, and no
 * character cut in two. The end is the part of a branch name that tells it from the others, so it
 * keeps more.
 */
function middleOut(text: string, length: number): string {
  const letters = Array.from(GRAPHEMES.segment(text), (each) => each.segment);
  if (letters.length <= length) return text;
  const start = Math.ceil((length - 1) / 3);
  return `${letters.slice(0, start).join('')}…${letters.slice(letters.length - (length - 1 - start)).join('')}`;
}

/**
 * Branch `name` as it's drawn where it can't have all the room it takes: without the characters
 * that turn text around, and its middle cut out past 30 characters. Whole, it's a tooltip's to say.
 */
export function branchShown(name: string): string {
  return middleOut(withoutBidi(name), BRANCH_SHOWN);
}
