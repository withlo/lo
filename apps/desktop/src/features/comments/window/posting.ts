// The pending review the reader submitted from a view. From the press its comments are posted, laid
// over main's threads wherever they're drawn or counted, and nothing counts it as pending, until
// main's threads and pending review say so themselves. What goes with it is settled once, at the
// press: a comment sent since starts the next one. While it waits for one of them that Lo looks for,
// they're pending as they were. Once GitHub's answer, or what Lo found, names the
// review, its ID alone says which comments are in it. If it didn't go, it's lifted, and they show
// what's on GitHub; and while nobody knows whether it did, too, until Lo looks again. In the window's
// memory only, until the view's tab closes. Plain functions, tested alone.

import { tabState } from '../../tab/window/shared.ts';
import type { ReviewView, ThreadCommentRow, ThreadRow } from '../contract.ts';
import { type Going, isGoing, outbox, sendsIn, sentId } from './outbox.ts';

/** How a pending review the reader submitted stands. */
export interface Submitted {
  /** The ID it was counted under at the press: one of Lo's while its first comment was on its way. */
  readonly id: string;
  /**
   * It's on its way (`going`), or waits for a comment in it first (`waiting`), or GitHub took it
   * (`taken`); or, its answer lost, Lo looks whether it went (`checking`), or couldn't tell
   * (`unknown`); or it didn't go for comments in it that weren't sent, or nobody can say were (`left`).
   */
  readonly stands: 'going' | 'waiting' | 'checking' | 'unknown' | 'taken' | 'left';
  /** The ID of the review it became, once GitHub's answer, or what Lo found, names it. */
  readonly made?: string | undefined;
  /** The comments one that's `left` didn't go for, by the IDs it showed them by. */
  readonly without?: readonly string[] | undefined;
}

/** A pending review submitted from a view, with what went with it. */
export interface Posting {
  /** The ID it was counted under at the press. */
  readonly pressed: string;
  /** The ID GitHub gave it, once that's known; `pressed` until then. */
  readonly id: string;
  /** Whether GitHub's answer, or what Lo found, named it, so its ID alone says what's in it. */
  readonly made: boolean;
  /**
   * The comments sent from Lo by the press, by their sends: those main's threads had by then, and
   * those on their way into it.
   */
  readonly sends: ReadonlySet<string>;
  /** When it was submitted, by this computer's clock. */
  readonly at: number;
  /** The pending comments an edit of was on its way by then. */
  readonly edits: ReadonlySet<string>;
  readonly stands: Submitted['stands'];
  /** {@link Submitted.without}. */
  readonly without: readonly string[];
}

/** The pending review last submitted from each view, unless it didn't go. */
export const posting = tabState<Posting | undefined>(() => undefined);

/**
 * View `view`'s pending review, submitted, as it stands `now`: `was`, with what went with it then,
 * but at a press, which settles that by main's threads, `rows`, and the comments on their way.
 */
export function postingOf(
  view: string,
  now: Submitted,
  was: Posting | undefined,
  rows: readonly ThreadRow[],
): Posting {
  const again = goesYet(now.stands) && !goesYet(was?.stands);
  const kept = was && !again && was.pressed === now.id ? was : pressedAs(view, now, rows);
  const id = now.made ?? kept.id;
  const made = kept.made || now.made !== undefined;
  if (kept.stands === now.stands && kept.made === made && kept.id === id) return kept;
  return namedBy({ ...kept, id, made, stands: now.stands, without: now.without ?? [] }, rows);
}

/** Whether a review that `stands` so has been pressed and has no answer yet. */
function goesYet(stands: Submitted['stands'] | undefined): boolean {
  return stands === 'going' || stands === 'waiting';
}

/** View `view`'s pending review as it's submitted, with the comments that go with it. */
function pressedAs(
  view: string,
  { id, stands, without = [] }: Submitted,
  rows: readonly ThreadRow[],
): Posting {
  const out = outbox.get(view);
  const going = out.flatMap(({ pending, send }) => (pending ? [send] : []));
  const sends = new Set([...sendsIn(rows), ...going]);
  const edits = new Set(
    out.flatMap(({ place, state }) =>
      place.kind === 'edit' && state !== 'sent' && isPending(rows, place.comment)
        ? [place.comment]
        : [],
    ),
  );
  const at = Date.now();
  return namedBy({ pressed: id, id, made: false, sends, at, edits, stands, without }, rows);
}

/**
 * When the review that `now` is was submitted, while it waits for a comment in it: what's sent since
 * goes after it.
 */
export function waitsSince(now: Posting | undefined): number | undefined {
  return now?.stands === 'waiting' ? now.at : undefined;
}

/** Whether comment `id` among `rows` is in the reader's pending review. */
export function isPending(rows: readonly ThreadRow[], id: string): boolean {
  return rows.some(({ comments }) =>
    comments.some((each) => each.id === id && each.state === 'PENDING'),
  );
}

/**
 * Whether the review submitted from view `view` says it where the comment sent as `send`, or an edit
 * of `comment`, wasn't sent, or nobody can say it was: it went with that, and waits for it, or didn't
 * go for it.
 */
export function goesUnsaid(
  view: string,
  { send, comment }: { readonly send?: string | undefined; readonly comment?: string | undefined },
): boolean {
  const now = posting.get(view);
  if (!now) return false;
  if (!goesYet(now.stands)) return saysReview(view, comment ?? sentId(send ?? ''));
  return comment === undefined ? send !== undefined && now.sends.has(send) : now.edits.has(comment);
}

/**
 * Whether the review last submitted from view `view` says what became of comment `id`, or of its edit
 * or delete, as it didn't go for that. It says how that stood then, and nothing of it once it's
 * {@link askedAgain}.
 */
export function saysReview(view: string, id: string | null): boolean {
  const now = posting.get(view);
  return id !== null && now?.stands === 'left' && now.without.includes(id);
}

/**
 * Comment `id` of view `view`'s is sent again, or its edit or its delete is, or Lo looks for it again:
 * how that goes is for it to say, whatever the review said of it before.
 */
export function askedAgain(view: string, id: string | null): void {
  const now = posting.get(view);
  if (!now || !saysReview(view, id)) return;
  posting.set(view, { ...now, without: now.without.filter((each) => each !== id) });
}

/**
 * `now` by the ID GitHub gave it, once `rows`, main's threads, have the comment that started it,
 * which it was counted under until then; or, as where GitHub refused that one, another that was on
 * its way at the press.
 */
export function namedBy(now: Posting, rows: readonly ThreadRow[]): Posting {
  if (!isGoing(now.id)) return now;
  const its = rows
    .flatMap(({ comments }) => comments)
    .filter(({ sent }) => sent !== undefined && now.sends.has(sent));
  const first = its.find(({ sent }) => sent !== undefined && sentId(sent) === now.id);
  const id = (first ?? its.find(({ state }) => state === 'PENDING'))?.review;
  return id ? { ...now, id } : now;
}

/** How a review stands while its comments are pending: it waits, didn't go, or nobody knows. */
const PENDING: ReadonlySet<Submitted['stands'] | undefined> = new Set([
  'waiting',
  'unknown',
  'left',
]);

/** `now`, if its comments are posted: not while it waits, didn't go, or nobody knows whether it did. */
export function postedNow(now: Posting | undefined): Posting | undefined {
  return PENDING.has(now?.stands) ? undefined : now;
}

/** Whether reviews `a` and `b` post the same comments. */
export function postAlike(a: Posting | undefined, b: Posting | undefined): boolean {
  return a?.id === b?.id && a?.made === b?.made && a?.sends === b?.sends;
}

/** Whether `comment` goes with review `now`. */
function goesWith(now: Posting, { state, review, sent }: ThreadCommentRow): boolean {
  if (state !== 'PENDING') return false;
  if (review !== null && now.made) return review === now.id;
  // One sent since the press.
  if (sent !== undefined && !now.sends.has(sent)) return false;
  return review === null || isGoing(now.id) ? sent !== undefined : review === now.id;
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

/**
 * `view`, your pending review as main last sent it, once it's submitted as `now`: with those of its
 * comments that were sent since, which `rows`, main's threads with the others posted, still have
 * pending; or none.
 */
export function reviewLeft(
  view: ReviewView,
  now: Posting | undefined,
  rows: readonly ThreadRow[],
): ReviewView {
  const { review } = view;
  if (!now || review.kind !== 'pending' || review.id !== now.id) return view;
  const left = rows
    .flatMap(({ comments }) => comments)
    .filter((each) => each.state === 'PENDING' && each.review === now.id);
  return {
    ...view,
    review: left.length === 0 ? { kind: 'none' } : { ...review, comments: left.length },
  };
}
