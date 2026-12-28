// How long Lo goes on as it quits, its window closed, for what was pressed just before: the comments,
// reviews and merges under way. The features that send those share one wait, from when the first of
// them stops, so quitting takes no longer with more of them.

/**
 * The wait in all, in milliseconds: a moment less than a feature may take to stop, so each stops as
 * it should.
 */
const QUIT_WAIT = 4_500;

/** When it's over, by a clock that only moves forward, once it began. */
let over: number | undefined;

/** How many milliseconds are left of it. */
export function quitLeft(): number {
  over ??= performance.now() + QUIT_WAIT;
  return Math.max(0, over - performance.now());
}
