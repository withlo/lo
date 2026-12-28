// Each view's review threads and your pending review in the window, as main last sent them, with the
// comments the reader sent that they don't hold yet (`./outbox.ts`), kept until the view's tab
// closes; and what places them in the view's diff and counts them for its tree, as the diff and the
// tree ask.

import { sameLogin } from '@lo/github';
import type { ThreadView } from '@lo/ui/code';

import { tabState } from '../../tab/window/shared.ts';
import type { DrawnDiff } from '../../diff/window/shared.ts';
import { revisionLabel, revisionsOf } from '../../revisions/window/shared.ts';
import type { FileThreads } from '../../tree/window/shared.ts';
import type { ReviewView, ThreadRow, ThreadsSent, ThreadsView } from '../contract.ts';
import { viewOf } from '../sendings.ts';
import { excerpts } from './excerpts.ts';
import { main } from './main.ts';
import {
  forget,
  type Going,
  holdReview,
  holdThreads,
  note,
  outbox,
  type Outgoing,
  reviewWith,
  SENT_KEPT,
  threadsWith,
} from './outbox.ts';
import { type Placed, placeThreads } from './placing.ts';

/** A view's threads and pending review: nothing of each until main has said. */
interface Threads {
  readonly threads?: ThreadsView | undefined;
  readonly review?: ReviewView | undefined;
}

/** What main last sent of each view's threads and pending review. */
const said = tabState<Threads>(() => ({}));

/** The sending each view's threads are as of, as main counts them: 0 before it has said any. */
const turns = tabState(() => 0);

/** The last sending of each view's threads that went on from one the window doesn't have. */
const missed = tabState(() => 0);

/** View `view`'s threads as main last sent them, with nothing of the reader's laid over them. */
export function rowsSaid(view: string): readonly ThreadRow[] {
  return said.get(view).threads?.threads ?? [];
}

/**
 * Each view's threads and pending review as the window shows them: as main last sent them, with the
 * comments the reader sent that they don't hold yet.
 */
export const held = tabState<Threads>(() => ({}));

/**
 * What each view's threads panel lists: the threads it holds, once their openings are read.
 * Until they are, the panel keeps what it listed, so a row is never drawn without its opening, and
 * the rows never move as the openings come: an edited comment's row changes in one step, to its new
 * words, and a thread main just sent comes in whole. Nothing else waits for them.
 */
export const listed = tabState<ThreadsView | undefined>(() => undefined);

/** What each view's threads hold in each file of its diff as last placed, by the tree's key. */
const counted = tabState<ReadonlyMap<string, FileThreads>>(() => new Map());

/** Where each view's threads are in its diff as last placed, by their ids. */
const shown = tabState<ReadonlyMap<string, ThreadView['at']>>(() => new Map());

/** The Markdown of each thread's first comment in `view`: what its panel row shows words of. */
function openings(view: ThreadsView): string[] {
  return view.threads.flatMap((row) => (row.comments[0] ? [row.comments[0].body] : []));
}

/**
 * Lists `view`'s threads in its panel: at once when their openings are read, as they are for a
 * view with none, and otherwise once they are, or can't be, unless newer threads were sent since.
 */
function list(view: ThreadsView): void {
  const bodies = openings(view);
  if (excerpts.holds(bodies)) {
    listed.set(view.id, view);
    return;
  }
  void excerpts.ready(bodies).then(() => {
    if (held.get(view.id).threads === view) listed.set(view.id, view);
  });
}

/**
 * The review thread a review's first comment is in, among `threads`: the thread of the earliest
 * comment that came with review `review`, by its ID, and of those GitHub timed alike, the first in
 * GitHub's order. None when none did.
 */
export function threadOfReview(threads: readonly ThreadRow[], review: string): string | undefined {
  let first: { thread: string; at: number } | undefined;
  for (const thread of threads) {
    for (const comment of thread.comments) {
      if (comment.review !== review) continue;
      const at = Date.parse(comment.createdAt);
      if (!first || at < first.at) first = { thread: thread.id, at };
    }
  }
  return first?.thread;
}

/** The node IDs of the comments of `login`'s pending review among `threads`. */
export function pendingOf(threads: readonly ThreadRow[], login: string): string[] {
  return threads
    .flatMap(({ comments }) => comments)
    .filter(
      ({ state, author }) => state === 'PENDING' && author !== null && sameLogin(author, login),
    )
    .map(({ id }) => id);
}

/** Main's threads last laid over, with what was going, and what that made. */
const laid = new WeakMap<ThreadsView, { going: readonly Going[]; made: ThreadsView }>();

/** Main's threads, with the comments going that they don't hold: the same while both are. */
function threadsOver(read: ThreadsView, going: readonly Going[]): ThreadsView {
  const was = laid.get(read);
  if (was?.going === going) return was.made;
  const threads = threadsWith(read.threads, going);
  const made = threads === read.threads ? read : { ...read, threads };
  laid.set(read, { going, made });
  return made;
}

/** Main's pending review, `found`, with the comments going: `was`, as it was, where it says the same. */
function reviewOver(
  found: ReviewView,
  going: readonly Going[],
  read: ThreadsView | undefined,
  was: ReviewView | undefined,
): ReviewView {
  const made = reviewWith(found, going, read);
  return was && JSON.stringify(made) === JSON.stringify(was) ? was : made;
}

/** What hears of each view's pending review. */
const reviewListeners = new Set<(review: ReviewView) => void>();

/**
 * Tells `listener` of each view's pending review as it changes, with the comments the reader sent
 * that main's doesn't count yet, until the returned function.
 */
export function onReview(listener: (review: ReviewView) => void): () => void {
  reviewListeners.add(listener);
  return () => {
    reviewListeners.delete(listener);
  };
}

/**
 * Has view `view` hold what main last sent with the comments sent that it doesn't hold: at once, as
 * either changes. Says whether its threads changed.
 */
function layOver(view: string): boolean {
  const { threads: read, review: found } = said.get(view);
  const going = outbox.get(view);
  const was = held.get(view);
  const threads = read && threadsOver(read, going);
  const review = found && reviewOver(found, going, read, was.review);
  const changed = was.threads !== threads;
  if (changed || was.review !== review) held.set(view, { threads, review });
  if (review && was.review !== review) for (const listener of reviewListeners) listener(review);
  if (changed && threads) list(threads);
  return changed;
}

/** What follows main's threads of a view as they change: given by the window feature. */
let afterThreads: (view: string) => void = () => {};

/** Takes `given` as what follows main's threads of a view as they change, however they came. */
export function whenThreadsCome(given: (view: string) => void): void {
  afterThreads = given;
}

/** Takes a view's threads as main's sending `turn` said them, and does what follows. */
function takeSending(view: ThreadsView, turn: number): void {
  turns.set(view.id, turn);
  if (takeThreads(view)) afterThreads(view.id);
}

/**
 * Hears `sent`, a sending of a view's threads. One that goes on from a sending the window doesn't
 * have changes nothing: main is asked for them all.
 */
export function hearThreads(sent: ThreadsSent): void {
  const { id, turn } = sent;
  const last = turns.get(id);
  // Main has answered with what came after it.
  if (turn <= last) return;
  const view = viewOf(sent, { turn: last, threads: rowsSaid(id) });
  if (view !== undefined) {
    takeSending(view, turn);
    return;
  }
  missed.set(id, turn);
  catchUp(id);
}

/** Takes the threads main sent. Says whether they changed what was held. */
export function takeThreads(view: ThreadsView): boolean {
  if (said.get(view.id).threads === view) return false;
  said.update(view.id, (now) => ({ ...now, threads: view }));
  holdThreads(view.id, view.threads);
  holdReview(view.id, said.get(view.id).review, view);
  return layOver(view.id);
}

/** Takes the pending review main sent. */
export function takeReview(view: ReviewView): void {
  said.update(view.id, (now) => ({ ...now, review: view }));
  holdReview(view.id, view, said.get(view.id).threads);
  layOver(view.id);
}

/** What draws a view's threads again, wherever they're drawn: given by the window feature. */
let drawAgain: (view: string) => void = () => {};

/** Takes `given` as what draws a view's threads again. */
export function drawThreadsWith(given: (view: string) => void): void {
  drawAgain = given;
}

/**
 * Draws `sent`, a comment sent from view `view` or an edit saved there, as the comment it is,
 * wherever its threads are drawn and counted, until main's threads hold GitHub's; or, drawn already,
 * as it stands now.
 */
export function layComment(view: string, sent: Outgoing): void {
  const { send, state } = sent;
  const was = outbox.get(view).find((each) => each.send === send)?.state;
  note(view, sent, said.get(view).review);
  if (state === 'sent' && was !== 'sent') setTimeout(() => liftComment(view, send), SENT_KEPT);
  holdThreads(view, rowsSaid(view));
  if (layOver(view)) drawAgain(view);
}

/** Takes back the comment of send `send` from view `view`: it didn't go, or was waited for enough. */
export function liftComment(view: string, send: string): void {
  forget(view, send);
  if (layOver(view)) drawAgain(view);
}

/** Forgets every comment on its way from view `view`, as the account that sent them is left. */
export function liftComments(view: string): void {
  outbox.set(view, []);
  if (layOver(view)) drawAgain(view);
}

/**
 * View `view`'s threads placed in its diff as `drawn` shows it, their marks naming its revisions:
 * none for a run of layers.
 */
export function placedIn(view: string, drawn: DrawnDiff): Placed {
  const threads = held.get(view).threads;
  const known = revisionsOf(view);
  const placed = placeThreads(
    threads?.status === 'run' ? [] : (threads?.threads ?? []),
    drawn,
    threads?.compared ?? null,
    (head) => revisionLabel(known, head),
  );
  counted.set(view, placed.byKey);
  shown.set(view, new Map(placed.threads.map((thread) => [thread.id, thread.at])));
  return placed;
}

/** Where thread `id` is in view `view`'s diff as last placed: nowhere when it isn't there. */
export function shownAt(view: string, id: string): ThreadView['at'] | undefined {
  return shown.get(view).get(id);
}

/** What view `view`'s threads hold in each file of its diff as last placed, by the tree's key. */
export function countsIn(view: string): ReadonlyMap<string, FileThreads> {
  return counted.get(view);
}

/** Whether two files' counts maps say the same. */
export function sameCounts(
  a: ReadonlyMap<string, FileThreads> | undefined,
  b: ReadonlyMap<string, FileThreads>,
): boolean {
  if (a?.size !== b.size) return false;
  for (const [key, count] of b) {
    const was = a.get(key);
    if (was?.total !== count.total || was.unresolved !== count.unresolved) return false;
  }
  return true;
}

const asked = new Set<string>();

/**
 * Asks main for a view's threads and pending review, for a view the window wants before main said
 * anything of it, or of which it missed a sending.
 */
export function catchUp(view: string): void {
  if (asked.has(view)) return;
  asked.add(view);
  main()
    .current({ id: view })
    .then(({ threads, turn, review }) => {
      asked.delete(view);
      if (review && said.get(view).review === undefined) takeReview(review);
      if (threads === undefined || turn === undefined) return;
      if (turn > turns.get(view)) takeSending(threads, turn);
      // Another came as main answered, and went on from what it hadn't said.
      if (missed.get(view) > turns.get(view)) catchUp(view);
    })
    .catch((error: unknown) => {
      asked.delete(view);
      console.error("Lo couldn't ask about a view's threads:", error);
    });
}
