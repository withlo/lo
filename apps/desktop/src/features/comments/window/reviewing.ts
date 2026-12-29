// What goes with a review the reader submits from a view now, for the submit dialog to list and for
// what approves to go by: their pending comments, but those whose delete is under way; which of them
// Lo still looks for, which the review waits for; and how many they pressed to go in it that aren't
// in it, or edits of those in it that weren't saved. Plain functions, tested alone.

import { sentId, type ThreadRow, type Unsettled } from '../contract.ts';
import { type Act, changedWith, isBack } from './asked.ts';
import type { Going } from './outbox.ts';
import { isPending } from './posting.ts';

/**
 * A comment pressed to go in the reader's pending review, or an `edit` of the comment by that ID, that
 * isn't on its way, nor known to have gone.
 */
export interface Missed {
  readonly edit: string | undefined;
  /** Whether nobody can say it went. It didn't, otherwise. */
  readonly unsure: boolean;
}

/** What the reader pressed that isn't in their pending review. */
export interface LeftOut {
  /** How many comments weren't sent, as GitHub refused them, or Lo found they never came. */
  readonly unsent: number;
  /** How many nobody can say were sent. */
  readonly unconfirmed: number;
  /** How many comments in it have an edit that wasn't saved, or that nobody can say was (`unsure`). */
  readonly unsaved: number;
  readonly unsure: number;
}

/** What goes with a review submitted now. */
export interface ReviewNow {
  /** The view's threads, with the pending comments that go: none whose delete is under way. */
  readonly threads: readonly ThreadRow[];
  /**
   * The comments a review waits for, by their IDs, and what of each: GitHub's answer to that was lost,
   * and Lo looks for it.
   */
  readonly checked: ReadonlyMap<string, Unsettled>;
  readonly left: LeftOut;
}

/**
 * What goes with a review of `rows`, a view's threads as it shows them, with `acts`, the changes asked
 * of them, `going`, the comments and edits on their way, and those `missed`.
 */
export function goesNow(
  rows: readonly ThreadRow[],
  acts: ReadonlyMap<string, Act>,
  going: readonly Going[],
  missed: readonly Missed[],
): ReviewNow {
  const checked = new Map<string, Unsettled>();
  for (const { place, state, pending, send } of going) {
    if (state !== 'checking') continue;
    if (place.kind !== 'edit') {
      if (pending) checked.set(sentId(send), 'comment');
    } else if (isPending(rows, place.comment)) checked.set(place.comment, 'edit');
  }
  for (const act of acts.values()) {
    const { change, stands, done, comment } = act;
    if (change !== 'delete' || stands !== 'checking' || done === true || comment === null) continue;
    // Of one an earlier Lo asked, nothing says whether it's pending until it's on its card again.
    const pending = act.countedIn !== undefined || act.earlier === true;
    if (isBack(act) ? isPending(rows, comment) : pending) checked.set(comment, 'delete');
  }
  const comments = missed.filter(({ edit }) => edit === undefined);
  const edits = missed.filter(({ edit }) => edit !== undefined && isPending(rows, edit));
  const unsure = (some: readonly Missed[]) => some.filter((each) => each.unsure).length;
  const left = {
    unsent: comments.length - unsure(comments),
    unconfirmed: unsure(comments),
    unsaved: edits.length - unsure(edits),
    unsure: unsure(edits),
  };
  return { threads: changedWith([...rows], acts, true), checked, left };
}
