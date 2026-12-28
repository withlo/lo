// A drawn file's rows as a patch has them, for a comment's box to open on its lines before main has
// said which of them GitHub takes one on. Pure functions of the file's diff, tested alone.

import type { FileDiff, Lines } from '@lo/diff';

/** Rows of a file in order, by kind: ` ` unchanged, `-` removed, `+` added. */
export interface HunkShown {
  /** The lines of the older and the newer side before its first row. */
  readonly old: number;
  readonly new: number;
  readonly kinds: string;
}

/**
 * The rows of `diff` that a patch's hunks have, a change with the lines around it each, or, `whole`,
 * all the file's rows, as one hunk.
 */
export function hunksShown(diff: FileDiff, whole: boolean): HunkShown[] {
  if (whole) {
    const all = { start: 1, end: Infinity };
    const kinds = kindsIn(diff, all, all);
    return kinds === '' ? [] : [{ old: 0, new: 0, kinds }];
  }
  return diff.hunks.map((hunk) => ({
    old: hunk.old.start - 1,
    new: hunk.new.start - 1,
    kinds: kindsIn(diff, hunk.old, hunk.new),
  }));
}

/** The kinds of the rows of `diff` whose lines are in `old` on the older side or `added` on the newer. */
function kindsIn(diff: FileDiff, old: Lines, added: Lines): string {
  let kinds = '';
  for (const block of diff.rows) {
    const removed = within(block.old, block.oldCount, old);
    const kept = within(block.new, block.newCount, added);
    kinds += block.changed ? '-'.repeat(removed) + '+'.repeat(kept) : ' '.repeat(kept);
  }
  return kinds;
}

/** How many of the `count` lines from `first` are in `lines`. */
function within(first: number, count: number, lines: Lines): number {
  return Math.max(0, Math.min(first + count, lines.end) - Math.max(first, lines.start));
}
