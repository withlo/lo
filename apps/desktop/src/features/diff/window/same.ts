// Where a file's lines are in a newer version of it, by the diff of the two: a line that's gone is
// never taken for another that says the same. What the reader has in hand and where they are go across
// to the next diff by this, while Lo has both versions; `carried.ts` finds a line by what's around it
// where the older is no longer known, as after a restart. Pure functions of the lines.

import { diffLines } from '@lo/diff';
import { lineAfter, linesStay, type LineChange } from '@lo/ui/code';

/**
 * How long the diff of a file's two versions may take, in milliseconds: one that takes longer is
 * coarse, and says of more lines than went that they're gone.
 */
const BUDGET = 100;

/** The changes from each version of a file asked about to the one it was last asked about with. */
const known = new WeakMap<
  readonly string[],
  { readonly now: readonly string[]; readonly changes: readonly LineChange[] }
>();

/** The changes that make the lines `was` the lines `now`. */
function changesTo(was: readonly string[], now: readonly string[]): readonly LineChange[] {
  if (was === now) return [];
  const last = known.get(was);
  if (last?.now === now) return last.changes;
  const { changes } = diffLines(was, now, { budget: BUDGET });
  known.set(was, { now, changes });
  return changes;
}

/**
 * Where lines `from` to `to` of `was` start in `now`: nothing unless they're all there as they were,
 * with none among them that weren't.
 */
export function linesNow(
  was: readonly string[],
  now: readonly string[],
  from: number,
  to = from,
): number | undefined {
  const changes = changesTo(was, now);
  return linesStay(changes, from, to) ? lineAfter(changes, from).line : undefined;
}

/**
 * Where line `line` of `was` is in `now`: the line in its place where it's gone, or the last. None
 * where `now` has no lines.
 */
export function placeNow(
  was: readonly string[],
  now: readonly string[],
  line: number,
): number | undefined {
  if (now.length === 0) return undefined;
  return Math.min(lineAfter(changesTo(was, now), line).line, now.length);
}
