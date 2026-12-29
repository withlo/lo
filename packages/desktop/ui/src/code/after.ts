// Where a file's lines are once changes are made to it, as by a push. Pure functions of the changes.

import type { Change } from '@lo/diff';

/** What {@link lineAfter} reads of a run of changed lines. */
export type LineChange = Pick<Change, 'old' | 'new'>;

/**
 * Where line `line` of a file, from 1, is once `changes` are made to it, in their order, and whether
 * it's the `same` line there. One they rewrite is at the line in its place, and one they take out at
 * the next that stays, which is past the end where none does.
 */
export function lineAfter(
  changes: readonly LineChange[],
  line: number,
): { readonly line: number; readonly same: boolean } {
  let by = 0;
  for (const { old, new: now } of changes) {
    if (old.start > line) break;
    if (line < old.end) {
      const last = Math.max(now.start, now.end - 1);
      return { line: Math.min(now.start + line - old.start, last), same: false };
    }
    by = now.end - old.end;
  }
  return { line: line + by, same: true };
}

/**
 * Whether lines `from` to `to` of a file are there as they were once `changes` are made to it, with
 * none among them that weren't.
 */
export function linesStay(changes: readonly LineChange[], from: number, to: number): boolean {
  return changes.every(({ old }) =>
    old.start === old.end ? old.start <= from || old.start > to : old.end <= from || old.start > to,
  );
}
