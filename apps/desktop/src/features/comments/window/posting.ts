// The pending review the reader submitted from a view. From the press its comments are posted, laid
// over main's threads wherever they're drawn or counted, and nothing counts it as pending, until
// main's threads and pending review say so themselves. If it didn't go, it's lifted, and they show
// what's on GitHub. In the window's memory only, until the view's tab closes. Plain functions,
// tested alone.

import { tabState } from '../../tab/window/shared.ts';
import type { ReviewView, ThreadCommentRow, ThreadRow } from '../contract.ts';
import { type Going, isGoing, isReviewNamed, outbox } from './outbox.ts';

/** A pending review on its way to being submitted, or submitted. */
export interface Posting {
  /** The ID it was counted under at the press: one of Lo's while its first comment was on its way. */
  readonly pressed: string;
  /** The ID GitHub gave it, once that's known; `pressed` until then. */
  readonly id: string;
  /**
   * The comments on their way into it at the press, by their sends. One sent after starts the next
   * pending review.
   */
  readonly sends: ReadonlySet<string>;
  /** GitHub took it. */
  readonly taken: boolean;
}

/** The pending review submitted from each view, while it's on its way and after, or none. */
export const posting = tabState<Posting | undefined>(() => undefined);

/** Your pending review on view `view`, counted under `id`, as it's submitted now. */
export function postingOf(view: string, id: string): Posting {
  const sends = outbox.get(view).flatMap(({ pending, send }) => (pending ? [send] : []));
  return { pressed: id, id, sends: new Set(sends), taken: false };
}

/**
 * `now` by the ID GitHub gave it, once `view`, the pending review main sent, names it. Submitted,
 * whatever main sends is another.
 */
export function namedBy(now: Posting, view: ReviewView): Posting {
  if (now.taken || !isGoing(now.id) || view.review.kind !== 'pending') return now;
  return isReviewNamed(view, now.id) ? { ...now, id: view.review.id } : now;
}

/** Whether `comment` goes with review `now`. */
function goesWith(now: Posting, { state, review, sent }: ThreadCommentRow): boolean {
  if (state !== 'PENDING') return false;
  return review === now.id || (sent !== undefined && now.sends.has(sent));
}

/** `rows`, main's threads, with the comments of review `now` posted: `rows` themselves with none. */
export function postedRows(rows: ThreadRow[], now: Posting | undefined): ThreadRow[] {
  if (!now || !rows.some((row) => row.comments.some((each) => goesWith(now, each)))) return rows;
  return rows.map((row) => {
    if (!row.comments.some((each) => goesWith(now, each))) return row;
    const comments = row.comments.map((each) =>
      goesWith(now, each) ? { ...each, state: 'SUBMITTED' as const } : each,
    );
    return { ...row, comments };
  });
}

/** `going`, the comments on their way, with those going into review `now` posted with it. */
export function postedGoing(going: readonly Going[], now: Posting | undefined): readonly Going[] {
  if (!now || !going.some(({ pending, send }) => pending && now.sends.has(send))) return going;
  return going.map((each) => (now.sends.has(each.send) ? { ...each, pending: false } : each));
}

/** `view`, your pending review as main last sent it: none where it's review `now`. */
export function reviewLeft(view: ReviewView, now: Posting | undefined): ReviewView {
  if (!now || view.review.kind !== 'pending' || view.review.id !== now.id) return view;
  return { ...view, review: { kind: 'none' } };
}
