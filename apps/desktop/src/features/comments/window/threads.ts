// Each view's review threads and your pending review in the window, as main last sent them, with the
// comments the reader sent that they don't hold yet (`./outbox.ts`), the changes the reader asked
// that they don't show yet (`./asked.ts`) and the pending review the reader submitted, which they
// may still have (`./posting.ts`), kept until the view's tab closes; and what places them in the
// view's diff and counts them for its tree, as the diff and the tree ask.

import { sameLogin } from '@lo/github';
import type { LineRef } from '@lo/review';
import type { Place, ThreadView } from '@lo/ui/code';
import { useMemo } from 'react';

import { tabState, useTabState } from '../../tab/window/shared.ts';
import { codeOnScreen, type DrawnDiff, useCodeOnScreen } from '../../diff/window/shared.ts';
import {
  type ComparisonView,
  headOnScreen,
  revisionLabel,
  revisionsOf,
  useRevisions,
} from '../../revisions/window/shared.ts';
import type { FileThreads } from '../../tree/window/shared.ts';
import type { Compared, ReviewView, ThreadRow, ThreadsSent, ThreadsView } from '../contract.ts';
import { viewOf } from '../sendings.ts';
import { type Act, acting, changedWith, reviewWithout } from './asked.ts';
import { excerpts } from './excerpts.ts';
import { main } from './main.ts';
import { type RefOf, refOf } from './marks.ts';
import {
  forget,
  type Going,
  holdReview,
  holdThreads,
  note,
  outbox,
  type Outgoing,
  reviewWith,
  sentId,
  SENT_KEPT,
  threadsWith,
} from './outbox.ts';
import { type Placed, placeThreads } from './placing.ts';
import {
  namedBy,
  postAlike,
  postedGoing,
  postedNow,
  postedRows,
  type Posting,
  posting,
  postingOf,
  reviewLeft,
  type Submitted,
} from './posting.ts';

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

/** View `view`'s pending review as main last sent it, with nothing of the reader's laid over it. */
export function reviewSaid(view: string): ReviewView | undefined {
  return said.get(view).review;
}

/**
 * Each view's threads and pending review as the window shows them: as main last sent them, with what
 * the reader sent and asked that they don't have yet.
 */
export const held = tabState<Threads>(() => ({}));

/**
 * What each view's threads panel lists: the threads it holds, once their openings are read.
 * Until they are, the panel keeps what it listed, so a row is never drawn without its opening, and
 * the rows never move as the openings come: an edited comment's row changes in one step, to its new
 * words, and a thread main just sent comes in whole. Nothing else waits for them.
 */
export const listed = tabState<ThreadsView | undefined>(() => undefined);

/**
 * The comparisons of revisions each view's threads last came with, newest first: its diff on screen
 * is still of the one before while the next is on its way.
 */
const comparisons = tabState<readonly Compared[]>(() => []);

/** The comparison view `view`'s diff `drawn` shows, as main said it, if it shows one. */
export function comparedBy(
  view: string,
  { comparison }: Pick<DrawnDiff, 'comparison'>,
): Compared | null {
  return comparisons.get(view).find(({ key }) => key === comparison) ?? null;
}

/** Where a thread's lines are on one head, which never changes. */
type On = Pick<ThreadRow, 'currentOn' | 'line' | 'startLine'>;

/** How many heads each thread's lines are kept on, the newest, beside the one on screen. */
const HEADS = 10;

/**
 * Where each of a view's threads has been, by its id, on each of the heads GitHub last had it on,
 * newest first. GitHub says where one is on the newest only, which the diff on screen isn't always
 * of: a push waits to be loaded, and then for its own diff. Many can come before that, as while the
 * tab is behind another.
 */
const places = tabState<ReadonlyMap<string, readonly On[]>>(() => new Map());

/**
 * Keeps where `rows`, view `view`'s threads as main says them, are on the head GitHub has them on.
 */
function keepPlaces(view: string, rows: readonly ThreadRow[]): void {
  const before = places.get(view);
  const shown = headOnScreen(view);
  const now = new Map<string, readonly On[]>();
  for (const { id, outdated, currentOn, line, startLine } of rows) {
    const was = before.get(id) ?? [];
    const others = was.filter((on) => on.currentOn !== currentOn);
    const all = outdated ? was : [{ currentOn, line, startLine }, ...others];
    now.set(
      id,
      all.filter((on, at) => at < HEADS || on.currentOn === shown),
    );
  }
  places.set(view, now);
}

/**
 * Thread `row` of view `view`'s as it's on head `at`, where GitHub has moved it on to a newer one.
 */
function asOn(view: string, row: ThreadRow, at: string): ThreadRow {
  if (row.writtenOn === at || (row.currentOn === at && !row.outdated)) return row;
  const on = places
    .get(view)
    .get(row.id)
    ?.find(({ currentOn }) => currentOn === at);
  return on ? { ...row, ...on, outdated: false } : row;
}

/** What each view's threads hold in each file of its diff as last placed, by the tree's key. */
const counted = tabState<ReadonlyMap<string, FileThreads>>(() => new Map());

/** Where each view's threads are in its diff as last placed, by their ids. */
const shown = tabState<ReadonlyMap<string, ThreadView['at']>>(() => new Map());

/** What a view's threads are on in a diff of it, by their ids, and the head that diff shows. */
interface Refs {
  readonly head: string;
  readonly refs: ReadonlyMap<string, LineRef>;
}

/** What each view's threads are on in its diff as last placed, until that changes: none before. */
const named = tabState<Refs | undefined>(() => undefined);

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
 * GitHub's order. By the ID a comment sent from here had it counted under, that comment's. None when
 * none did.
 */
export function threadOfReview(threads: readonly ThreadRow[], review: string): string | undefined {
  let first: { thread: string; at: number } | undefined;
  for (const thread of threads) {
    for (const comment of thread.comments) {
      const { sent } = comment;
      if (comment.review !== review && (sent === undefined || sentId(sent) !== review)) continue;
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

/** What the reader did in a view that main's threads may not have yet. */
interface Own {
  /** The comments they sent. */
  readonly going: readonly Going[];
  /** The changes they asked. */
  readonly acts: ReadonlyMap<string, Act>;
  /** The pending review they submitted. */
  readonly posts: Posting | undefined;
}

/** Main's threads last laid over, with what the reader had done, and what that made. */
const laid = new WeakMap<ThreadsView, Own & { made: ThreadsView }>();

/** Main's threads, with what the reader did that they don't have: the same while both are. */
function threadsOver(read: ThreadsView, { going, acts, posts }: Own): ThreadsView {
  const was = laid.get(read);
  if (was?.going === going && was.acts === acts && postAlike(was.posts, posts)) return was.made;
  const all = threadsWith(postedRows(read.threads, posts), postedGoing(going, posts));
  const threads = changedWith(all, acts);
  const made = threads === read.threads ? read : { ...read, threads };
  laid.set(read, { going, acts, posts, made });
  return made;
}

/**
 * Main's pending review, `found`, with the comments going and without those deleted, or, once it's
 * submitted, the next one, which the comments sent since start: `was`, as it was, where it says the
 * same.
 */
function reviewOver(
  found: ReviewView,
  { going, acts, posts }: Own,
  read: ThreadsView | undefined,
  was: ReviewView | undefined,
): ReviewView {
  const rows = postedRows(read?.threads ?? [], posts);
  const left = reviewLeft(found, posts, rows);
  const full = reviewWith(left, postedGoing(going, posts), read && { ...read, threads: rows });
  const made = reviewWithout(left, full, acts, rows);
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
 * Has view `view` hold what main last sent with what the reader did that it doesn't have, `acts` the
 * changes they asked: at once, as either changes. Says whether its threads changed.
 */
function layOver(view: string, acts = acting.get(view)): boolean {
  const { threads: read, review: found } = said.get(view);
  const own = { going: outbox.get(view), acts, posts: postedNow(posting.get(view)) };
  const was = held.get(view);
  const threads = read && threadsOver(read, own);
  const review = found && reviewOver(found, own, read, was.review);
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
  const { compared } = view;
  if (compared) {
    comparisons.update(view.id, (kept) =>
      [compared, ...kept.filter(({ key }) => key !== compared.key)].slice(0, 2),
    );
  }
  keepPlaces(view.id, view.threads);
  holdThreads(view.id, view.threads);
  holdReview(view.id, said.get(view.id).review, view);
  const posts = posting.get(view.id);
  if (posts) posting.set(view.id, namedBy(posts, view.threads));
  // A change GitHub took is in them, or something newer is.
  const acts = [...acting.get(view.id)];
  const left = new Map(acts.filter(([, { done, thread }]) => done !== true || thread === null));
  if (left.size === acts.length) return layOver(view.id);
  const changed = layOver(view.id, left);
  acting.set(view.id, left);
  return changed;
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

/**
 * The changes asked of view `view`'s threads are `acts` from here on: its threads are drawn with
 * those on their way done, wherever they're drawn and counted. What follows how changes stand reads
 * the threads too, so they come first.
 */
export function layActs(view: string, acts: ReadonlyMap<string, Act>): void {
  const changed = layOver(view, acts);
  acting.set(view, acts);
  if (changed) drawAgain(view);
}

/**
 * Your pending review on view `view`, submitted, stands as `now`: its comments are posted from here
 * on, wherever they're drawn and counted, while it's on its way, taken or looked for. With nothing,
 * it didn't go.
 */
export function layPosting(view: string, now: Submitted | undefined): void {
  const was = posting.get(view);
  const next = now && postingOf(view, now, was, rowsSaid(view));
  if (next === was) return;
  posting.set(view, next);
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
  const placed = placeIn(view, drawn);
  counted.set(view, placed.byKey);
  shown.set(view, new Map(placed.threads.map((thread) => [thread.id, thread.at])));
  const now = { head: drawn.at, refs: placed.refs };
  if (!sameRefs(named.get(view), now)) named.set(view, now);
  return placed;
}

/** Whether `a` and `b` say the same of the same threads. */
function sameRefs(a: Refs | undefined, b: Refs): boolean {
  const text = ({ refs }: Refs) => JSON.stringify([...refs]);
  return a?.head === b.head && a.refs.size === b.refs.size && text(a) === text(b);
}

/**
 * View `view`'s threads as they'd be placed in `drawn`, a diff that isn't on screen yet: on its
 * head, though a push has moved them on since.
 */
export function placeIn(view: string, drawn: DrawnDiff): Placed {
  const { threads } = held.get(view);
  const known = revisionsOf(view);
  const rows = threads?.status === 'run' ? [] : (threads?.threads ?? []);
  return placeThreads(
    rows.map((row) => asOn(view, row, drawn.at)),
    drawn,
    comparedBy(view, drawn),
    (head) => revisionLabel(known, head),
  );
}

/** Where thread `id` is in view `view`'s diff as last placed: nowhere when it isn't there. */
export function shownAt(view: string, id: string): ThreadView['at'] | undefined {
  return shown.get(view).get(id);
}

/**
 * What thread `id` is on in view `view`'s diff as last placed, its lines as that diff numbers them:
 * nothing when it isn't there.
 */
export function namedAt(view: string, id: string): LineRef | undefined {
  return named.get(view)?.refs.get(id);
}

/**
 * What a view's threads are on, by its revisions, `known`, beside its diff, which says `shows` of
 * them, or with no code on screen.
 */
function refsBy(known: ComparisonView | undefined, shows: Refs | undefined): RefOf {
  const label = (head: string) => revisionLabel(known, head);
  return (row) => shows?.refs.get(row.id) ?? refOf(row, label, shows?.head);
}

/**
 * What each of view `view`'s threads is on, for whatever names it away from its lines, as the threads
 * panel does: as the diff on screen numbers them, or the file shown whole from it; or, for a thread
 * that diff doesn't have, and with no code on screen, as GitHub does.
 */
export function refsIn(view: string): RefOf {
  return refsBy(revisionsOf(view), codeOnScreen(view) ? named.get(view) : undefined);
}

/** {@link refsIn}, re-rendering as it changes. */
export function useRefsIn(view: string): RefOf {
  const known = useRevisions(view);
  const last = useTabState(named, view);
  const shows = useCodeOnScreen(view) ? last : undefined;
  return useMemo(() => refsBy(known, shows), [known, shows]);
}

/**
 * The thread whose bubble is on line `at` of view `view`'s diff as last placed: the first unresolved
 * one, or else the first.
 */
export function threadOn(view: string, at: Place): string | undefined {
  const there = (held.get(view).threads?.threads ?? []).filter(({ id }) => {
    const on = shownAt(view, id);
    if (!on || !('line' in on)) return false;
    return on.file === at.file && on.side === at.side && on.line === at.line;
  });
  return (there.find(({ resolved }) => !resolved) ?? there[0])?.id;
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
