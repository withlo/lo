// How long Lo goes on once it's asked to quit and its window has closed, for what was pressed just
// before, such as a merge or a comment. The features that wait for a write each wait for what's left
// of one wait, counted from the first that asks, so quitting takes no longer with more of them.

/** The wait in all, in milliseconds: a little less than a feature is given to stop. */
const QUIT_WAIT = 4_500;

/** When it ends, on a clock that only moves forward, once a feature asked. */
let until: number | undefined;

/** How much of the wait is left, in milliseconds. */
export function quitLeft(): number {
  until ??= performance.now() + QUIT_WAIT;
  return Math.max(0, until - performance.now());
}
