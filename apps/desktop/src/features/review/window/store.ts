// What the window knows of submitting reviews: for each view of a pull request's tab, your pending
// review and its revisions, as main sends them, how submitting stands, the review last sent, and the
// banners dismissed; and the submit dialog, while it's open. Only this feature writes here.

import { createStore } from 'zustand/vanilla';

import type { PendingReviewRow, ReviewView } from '../../comments/contract.ts';
import { submitPending } from '../../comments/window/shared.ts';
import type { YourVerdict } from '../../merge/contract.ts';
import type { ComparisonView } from '../../revisions/contract.ts';
import { tabState } from '../../tab/window/shared.ts';
import type {
  KeptReview,
  ReviewEventRow,
  Submission,
  SubmitRefusal,
  Submitting,
} from '../contract.ts';
import { comments, revisions as revisionsClient } from './main.ts';

/**
 * Your pending review on each view, as main last sent it, with the comments you sent into it since:
 * one they start goes by an ID of Lo's until GitHub gives it its own. It's gone from the press that
 * submits it, and back if that didn't go.
 */
export const pendings = tabState<PendingReviewRow | undefined>(() => undefined);

/** Each view's revisions and what it compares, as main last sent them, for their labels. */
export const revisions = tabState<ComparisonView | undefined>(() => undefined);

/** How submitting from each view stands, as main last said: {@link setSubmitting} changes it. */
export const submitting = tabState<Submitting | null>(() => null);

/** The banners each view's reader dismissed, by what they said. */
export const dismissed = tabState<ReadonlySet<string>>(() => new Set());

/** What a review pressed in this window says, for the timeline to draw until it has GitHub's. */
export interface Wrote {
  /** Its summary. */
  readonly text: string;
  /** How many comments went with it. */
  readonly comments: number;
  /** When it was pressed, by this computer's clock. */
  readonly wentAt: number;
  /** The reviews the timeline had by then ({@link reviewsListed}), none of which is this one. */
  readonly listed: ReadonlySet<string> | undefined;
}

/**
 * The review last sent from a view in this window: its verdict, the revision it's `on`, and the
 * pending review that went with it, by the ID it was counted under. The header says it from the
 * press, and so does the timeline, what it `wrote`, until that shows GitHub's. `going` until
 * main answers; `done`, since `at`, once GitHub took it; `failed`, with why where it was refused,
 * when it didn't go; and `lost` once GitHub's answer was. How submitting stands says the rest of one
 * that's `lost`, and whether one that's `going` still waits for a comment in it (`waiting`).
 * `had` is your verdict as GitHub had it at the press, and `id` the review's, once GitHub took it.
 * One that's `followed` wasn't pressed on the view in this window, but in another tab of its pull
 * request, in a window that has closed, before Lo last quit, or to be merged once approved, and goes
 * as main says it does.
 */
export interface Sent {
  readonly event: ReviewEventRow;
  readonly on: string;
  readonly pending: string | undefined;
  readonly stage: 'going' | 'done' | 'failed' | 'lost';
  readonly at?: number | undefined;
  readonly refusal?: SubmitRefusal | undefined;
  readonly had?: YourVerdict | null | undefined;
  readonly wrote?: Wrote | undefined;
  readonly id?: string | undefined;
  readonly followed?: boolean | undefined;
}

/** The review last sent from each view: {@link setSent} changes it. */
export const sents = tabState<Sent | undefined>(() => undefined);

/**
 * Whether the review `sent` went, as far as the window shows, while submitting stands as `state`:
 * it's on its way, unless it waits for a comment first, GitHub took it, or its answer was lost and Lo
 * looks for it.
 */
export function goesOn({ stage }: Sent, state: Submitting | null): boolean {
  if (stage === 'going') return state !== 'waiting';
  return stage === 'done' || (stage === 'lost' && state === 'checking');
}

/** What a review is stopped by that its reader settles where they wrote it, one key away. */
const THEIRS_TO_SETTLE: ReadonlySet<string> = new Set([
  'unsent',
  'unsaved',
  'undeleted',
  'unconfirmed',
]);

/**
 * The comments a review didn't go for, by the IDs its dialog showed them by, as `refusal` says: those
 * that weren't sent, whose edit wasn't saved or whose delete didn't go, or nobody can say did. None
 * where it didn't go for anything else.
 */
export function missingIn(refusal: SubmitRefusal): readonly string[] | undefined {
  if (refusal.kind !== 'comments' || !THEIRS_TO_SETTLE.has(refusal.why)) return undefined;
  return refusal.comments;
}

/** Has view `view`'s pending comments, and what counts them, follow the review that took them. */
function follow(view: string): void {
  const sent = sents.get(view);
  const pending = sent?.pending;
  if (sent === undefined || pending === undefined || sent.stage === 'failed') {
    const without = sent?.refusal && missingIn(sent.refusal);
    const left = pending !== undefined && without;
    submitPending(view, left ? { id: pending, stands: 'left', without: left } : undefined);
    return;
  }
  const { stage, id } = sent;
  const goes = goesOn(sent, submitting.get(view));
  // One nobody knows about may still be found, with the comments it had.
  const lost = goes ? 'checking' : 'unknown';
  const going = goes ? 'going' : 'waiting';
  const stands = stage === 'done' ? 'taken' : stage === 'going' ? going : lost;
  submitPending(view, { id: pending, stands, made: id });
}

/** How long one GitHub took waits for the timeline to show it before it's let go. */
const WROTE_KEPT = 5 * 60_000;

/** The review last sent from view `view` is `sent` now, or none. */
export function setSent(view: string, sent: Sent | undefined): void {
  sents.set(view, sent);
  follow(view);
  if (sent?.stage !== 'done') return;
  const { wrote, id } = sent;
  if (wrote) setTimeout(() => letGo(view, wrote.wentAt), WROTE_KEPT);
  if (id !== undefined) for (const listener of takenListeners) listener(view, id);
}

/** Submitting from view `view` stands as `state` now. */
export function setSubmitting(view: string, state: Submitting | null): void {
  if (submitting.get(view) === state) return;
  submitting.set(view, state);
  follow(view);
}

/** The timeline shows the review pressed on view `view` at `wentAt`, or waits for it no more. */
export function letGo(view: string, wentAt: number): void {
  const sent = sents.get(view);
  if (sent?.wrote?.wentAt === wentAt) sents.set(view, { ...sent, wrote: undefined });
}

/** What says which reviews each view's timeline has: nothing until the timeline feature does. */
let listedIn: (view: string) => ReadonlySet<string> | undefined = () => undefined;

/** Has `read` say which reviews each view's timeline has. */
export function listReviewsWith(read: typeof listedIn): void {
  listedIn = read;
}

/** The reviews view `view`'s timeline has now, by their IDs: nothing until it's all read. */
export function reviewsListed(view: string): ReadonlySet<string> | undefined {
  return listedIn(view);
}

const takenListeners = new Set<(view: string, id: string) => void>();

/** Tells `listener` of each review GitHub takes, by its ID, until the returned function. */
export function onTaken(listener: (view: string, id: string) => void): () => void {
  takenListeners.add(listener);
  return () => {
    takenListeners.delete(listener);
  };
}

/** What main keeps for each view's dialog, as it last said: read as the view is first drawn. */
export const kepts = tabState<KeptReview | undefined>(() => undefined);

/**
 * The submit dialog, for view `view` of pull request `number`, `over` the control it opened from,
 * and which opening of it this is (`round`): `as`, who it's from; `on`, the revision it reviews;
 * `event`, the verdict chosen; `text`, the summary as it stands; `tried`, once it was pressed while
 * it couldn't go, which says why; `checking`, once the reader asked Lo to look again for the review
 * last sent; `back`, where it opened by itself, for a review that didn't go; `again`, where it did as the
 * window came back after a crash; and `ship`, the key of the approve and merge it opened on, which it shows
 * until that's over.
 */
export interface Dialog {
  readonly view: string;
  readonly number: number;
  readonly over: Element | null;
  readonly round: number;
  readonly as: string | undefined;
  /**
   * The revision that was on screen as it opened, or once that was known: a push that comes on
   * screen behind it is never what the review is of.
   */
  readonly on: string | undefined;
  readonly event: ReviewEventRow;
  readonly text: string;
  readonly tried: boolean;
  readonly checking?: boolean | undefined;
  readonly back?: boolean | undefined;
  readonly again?: boolean | undefined;
  readonly ship?: string | undefined;
  /** A revision "Show r3" couldn't show, and what went wrong. */
  readonly unshown?: { readonly head: string; readonly details: string } | undefined;
}

export interface ReviewWindowState {
  readonly dialog: Dialog | undefined;
}

export const reviewStore = createStore<ReviewWindowState>()(() => ({ dialog: undefined }));

/** Changes the dialog, if it's open on `view`. */
export function changeDialog(view: string, change: Partial<Dialog>): void {
  const { dialog } = reviewStore.getState();
  if (dialog?.view !== view) return;
  reviewStore.setState({ dialog: { ...dialog, ...change } });
}

/** Takes your pending review as it is now. */
export function takeReview(view: ReviewView): void {
  if (pendings.get(view.id) !== view.review) pendings.set(view.id, view.review);
}

/** Takes a view's revisions main sent. */
export function takeRevisions(view: ComparisonView): void {
  if (revisions.get(view.id) !== view) revisions.set(view.id, view);
}

/** Where a review this window follows has got to, by how submitting it stands. */
const FOLLOWED = {
  waiting: 'going',
  sending: 'going',
  checking: 'lost',
  unknown: 'lost',
  notSubmitted: 'failed',
} as const satisfies Record<Submitting, Sent['stage']>;

/**
 * Takes how submitting from view `view` stands, and the review that's of, where this window pressed
 * none on it, or the last it did is over as main has another, pressed in another tab or by approve and
 * ship: one it follows ({@link Sent}), which is over once main says nothing more of it. One pressed here
 * that no longer waits is on its way, or over, as its answer, right behind, says.
 */
export function takeStanding(
  view: string,
  { state, review, refusal }: Pick<Submission, 'state' | 'review' | 'refusal'>,
): void {
  const sent = sents.get(view);
  const here = sent !== undefined && sent.followed !== true;
  if (here && sent.stage === 'going' && submitting.get(view) === 'waiting' && state === null)
    return;
  setSubmitting(view, state);
  const over = sent?.stage === 'done' || sent?.stage === 'failed';
  if (here && !(over && (state === 'sending' || state === 'waiting'))) return;
  if (state === null) {
    // One that didn't go is said until something else is, as one pressed here.
    if (sent?.stage === 'going' || sent?.stage === 'lost') setSent(view, undefined);
    return;
  }
  if (!review) return;
  setSent(view, {
    ...review,
    pending: undefined,
    stage: FOLLOWED[state],
    refusal: refusal ?? undefined,
    followed: true,
  });
}

const asked = new Set<string>();

/**
 * Asks main for a view's pending review and revisions, and the summary it keeps, once, for a view
 * drawn before main said anything of them.
 */
export function catchUp(view: string): void {
  if (asked.has(view)) return;
  asked.add(view);
  comments()
    .currentReview({ id: view })
    .then((review) => {
      if (review && pendings.get(view) === undefined) takeReview(review);
    })
    .catch((error: unknown) => console.error("Lo couldn't ask about a pending review:", error));
  revisionsClient()
    .list({ id: view })
    .then((list) => {
      if (list && revisions.get(view) === undefined) takeRevisions(list);
    })
    .catch((error: unknown) => console.error("Lo couldn't ask about a view's revisions:", error));
}
