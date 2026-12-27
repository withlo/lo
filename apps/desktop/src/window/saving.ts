// When text the reader types is saved: once typing stops, or while it goes on, as often as what's
// typed may wait, so a window that goes without a word, as in a crash, takes little with it.

/** How long after the last key typed text is saved, in milliseconds. */
export const SAVE_AFTER = 300;

/** How long what's typed may wait to be saved while typing goes on, in milliseconds. */
export const SAVE_WITHIN = 1_000;

/**
 * How long from `now` text typed in now waits to be saved, in milliseconds, where `since` is when it
 * was first typed in since it was last saved; both by `performance.now()`.
 */
export function savesIn(since: number, now: number): number {
  return Math.max(0, Math.min(SAVE_AFTER, since + SAVE_WITHIN - now));
}
