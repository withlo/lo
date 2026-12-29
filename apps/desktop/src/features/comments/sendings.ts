// A view's review threads as main sends them when they change, and as the window puts them back
// together. A thread that's as it was in the sending before goes by its ID alone, so a comment on a
// pull request with hundreds of them sends its own thread, not half a megabyte, and in the window
// every other thread stays the row it was. Sendings are counted, so a window that missed one, as
// one loaded since has, knows it did, and asks main for them all.

import type { ThreadRow, ThreadsSent, ThreadsView } from './contract.ts';

/** A view's threads as of one sending of them. */
export interface AsOf {
  readonly turn: number;
  readonly threads: readonly ThreadRow[];
}

/** Sending `turn` of `view`, where the rows it shares with the one `before` go by their IDs. */
export function sendingOf(view: ThreadsView, turn: number, before: AsOf | undefined): ThreadsSent {
  const had = new Set(before?.threads);
  const threads = view.threads.map((row) => (had.has(row) ? row.id : row));
  const named = threads.some((each) => typeof each === 'string');
  return { ...view, threads, turn, after: named && before ? before.turn : null };
}

/**
 * The view that `sent` says, taking the threads it names by their IDs from `held`: nothing when
 * those are as of another sending than it goes on from.
 */
export function viewOf(sent: ThreadsSent, held: AsOf | undefined): ThreadsView | undefined {
  if (sent.after !== null && sent.after !== held?.turn) return undefined;
  const had = new Map((held?.threads ?? []).map((row) => [row.id, row]));
  const threads: ThreadRow[] = [];
  for (const each of sent.threads) {
    const row = typeof each === 'string' ? had.get(each) : each;
    if (row === undefined) return undefined;
    threads.push(row);
  }
  const { id, status, missing, compared, problem, stall, amends } = sent;
  return { id, status, threads, missing, compared, problem, stall, amends };
}
