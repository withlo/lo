// What goes with a review the reader submits from a view now, for the submit dialog to list and for
// what approves to go by: their pending comments, but those whose delete is under way; which of them
// Lo still looks for, which the review waits for; and how many they pressed to go in it that aren't
// in it. Plain functions, tested alone.

import { sentId } from '../contract.ts';
import type { ThreadRow } from '../contract.ts';
import { type Act, changedWith, isBack } from './asked.ts';
import type { Going } from './outbox.ts';
import { isPending } from './posting.ts';

/** The comments pressed to go in the reader's pending review that aren't in it, by how that is. */
export interface LeftOut {
  /** How many weren't sent, as GitHub refused them, or Lo found they never came. */
  readonly unsent: number;
  /** How many nobody can say were sent. */
  readonly unconfirmed: number;
}

/** What goes with a review submitted now. */
export interface ReviewNow {
  /** The view's threads, with the pending comments that go: none whose delete is under way. */
  readonly threads: readonly ThreadRow[];
  /**
   * The comments a review waits for, by their IDs: each, or its edit, or its delete, had GitHub's
   * answer to it lost, and Lo looks for it.
   */
  readonly checked: ReadonlySet<string>;
  readonly left: LeftOut;
}

/**
 * What goes with a review of `rows`, a view's threads as it shows them, with `acts`, the changes asked
 * of them, `going`, the comments and edits on their way, and those `left` out.
 */
export function goesNow(
  rows: readonly ThreadRow[],
  acts: ReadonlyMap<string, Act>,
  going: readonly Going[],
  left: LeftOut,
): ReviewNow {
  const checked = new Set<string>();
  for (const { place, state, pending, send } of going) {
    if (state !== 'checking') continue;
    if (place.kind !== 'edit') {
      if (pending) checked.add(sentId(send));
    } else if (isPending(rows, place.comment)) checked.add(place.comment);
  }
  for (const act of acts.values()) {
    const { change, stands, done, comment } = act;
    if (change !== 'delete' || stands !== 'checking' || done === true || comment === null) continue;
    // Of one an earlier Lo asked, nothing says whether it's pending until it's on its card again.
    const pending = act.countedIn !== undefined || act.earlier === true;
    if (isBack(act) ? isPending(rows, comment) : pending) checked.add(comment);
  }
  return { threads: changedWith([...rows], acts, true), checked, left };
}
