// Writing comments, in main: each view's drafts, as the window hands over what the reader types,
// and sending one, which only the reader does. `@lo/review`'s pending review plans each write from
// your pending review as the account's poller last read it, and the poller sends it. One write to a
// pull request goes at a time: a second waits for the first's answer, and is planned from your
// pending review as read after it, since two comments planned from one read would each start a
// review, and GitHub refuses the second. A draft stays until GitHub takes its comment, and is
// marked with the text sent, and when, while it's sent: when GitHub's answer is lost, the mark
// stays, a restart included, and once a while has passed since it was sent, Lo reads the threads
// afresh and looks among your comments for it, by GitHub's clock: found, the draft goes; otherwise
// the reader is told, and may send it again. Until then it can't be sent again. Text that changed
// since it was sent is never dropped. Nothing is ever sent again by itself.
//
// Replies go as comments do. Editing your comment, resolving or unresolving a thread and deleting
// your comment take their turn among the pull request's writes too. An edit is kept as a draft with
// the text it started from, and goes only while a read of the comment, made as it's sent, finds
// GitHub's text still that one, so it never overwrites an edit made elsewhere since. A delete goes
// only while such a read finds the comment as the question showed it. Your comments on the pull
// request itself are edited and deleted the same way, read from its timeline afresh. Each whose
// answer is lost is settled the same way as a comment, from a read made a while after, and never
// sent again by itself. A comment on the pull request itself, in its conversation, takes its turn
// the same way and posts at once, joining no review; one whose answer was lost is looked for in the
// timeline read afresh, only its newest page where Lo keeps it. Nothing here calls Electron.

import {
  type Cached,
  GithubError,
  PENDING_REVIEW,
  pendingReview,
  type PendingReviewRead,
  type PollEvent,
  type Poller,
  PullRef,
  type PullRequest,
  type PullRequestTimeline,
  type ReadKind,
  type ReadMark,
  readPullSummary,
  REVIEW_THREADS,
  type ReviewThreadList,
  type ReviewWrite,
  type ReviewWriteRefusal,
  type Sent,
  type CommentId,
  describeReviewRefusal,
  type GithubClient,
  reviewThreads,
  TIMELINE,
} from '@lo/github';
import {
  afterLostEdit,
  beforeEdit,
  type CommentNow,
  type NewComment,
  type ReviewRefusal,
  sameCommentText,
  sendsComment,
  yourReview,
} from '@lo/review';

import { IpcError } from '../../../ipc/contract.ts';
import type { PullTabInfo, Written } from '../../tab/service.ts';
import type {
  ActOutcome,
  ActRow,
  ActsView,
  Change,
  DeleteAsked,
  DraftHomeRow,
  DraftPlaceRow,
  DraftRow,
  DraftsView,
  EditPlaceRow,
  JoinedView,
  SendOutcome,
  SendRefusal,
  Sending,
  ThreadCommentRow,
  ThreadPlaceRow,
  ThreadRow,
} from '../contract.ts';
import { actRefusal, asAsked, changeRefused, inThread, readComment } from './acting.ts';
import {
  holdsPullComment,
  onPull,
  postOnPull,
  pullComment,
  pullCommentRow,
  readPullComment,
} from './conversation.ts';
import {
  type AccountMove,
  type DraftMove,
  type DraftStore,
  type Kept,
  placeJson,
  rowPlace,
} from './drafts.ts';
import { type Destination, type Landing, type OldSide, onOldSide } from './landing.ts';
import { threadRows } from './threads.ts';

/** What the writer uses of an account's poller. */
export type WriterPoller = Pick<
  Poller,
  | 'sendReview'
  | 'addConversationComment'
  | 'timeline'
  | 'resolveThread'
  | 'editComment'
  | 'deleteComment'
  | 'pullRequest'
  | 'cachedRead'
  | 'readAfresh'
  | 'readSince'
  | 'readOnce'
  | 'onEvent'
>;

export interface WriterOptions {
  /** The poller of each account, as the accounts feature provides it. */
  readonly poller: (login: string) => Promise<WriterPoller>;
  /** What main has of a view now, or nothing once it's closed. */
  readonly view: (id: string) => PullTabInfo | undefined;
  /** What a draft typed as `login` in a view, open or closed since, is kept by. */
  readonly written: (id: string, login: string) => Written | undefined;
  readonly drafts: DraftStore;
  readonly publish: (view: DraftsView) => void;
  /** Tells a view how the changes asked of its pull request stand. */
  readonly publishActs?: (view: ActsView) => void;
  /**
   * Tells a view that a comment sent to post at once, whose answer was lost, was found in your
   * pending review, as its answer would have said.
   */
  readonly publishJoined?: (view: JoinedView) => void;
  /** Whether a new thread goes on the lines it was written on, as {@link Landing} tells. */
  readonly landing?: Pick<Landing, 'oldSide' | 'same' | 'renumbered'>;
  /**
   * Starts a view's diff where GitHub has it start, where it's held where Lo saved it did for the
   * reader to go on writing: what's sent goes on its line as GitHub numbers them.
   */
  readonly takeStart?: (id: string) => void;
  readonly log: (line: string) => void;
  readonly now?: () => number;
  /** How long after sending a comment whose answer was lost Lo waits before it looks for it. */
  readonly settleAfter?: number;
  /** How long Lo waits for your pending review to be read again before it plans a write. */
  readonly readWait?: number;
  /** How long Lo waits to look again when it couldn't read the threads, as while offline. */
  readonly retryAfter?: number;
  /**
   * How far GitHub's clock is ahead of this computer's for the account, as its client last heard
   * it, read from the client itself, waiting on nothing in its queue; without it, it's read
   * through the poller.
   */
  readonly ahead?: (login: string) => Promise<number | undefined>;
}

/** How long after sending a comment whose answer was lost Lo waits before it looks for it. */
export const SETTLE_AFTER = 10_000;

/** How long Lo waits for your pending review to be read again before it plans a write. */
export const READ_WAIT = 120_000;

/** How long Lo waits to look again for a comment when it couldn't read the threads. */
export const RETRY_AFTER = 30_000;

/**
 * How much earlier than it was sent, by GitHub's clock, GitHub may say a comment was made: its
 * times, and the `Date` its clock is read from, are to the second, and the answer took a while.
 */
export const CLOCK_SLACK = 5_000;

/** A view's account and pull request, as it writes. */
interface Target {
  readonly login: string;
  readonly pull: PullRef;
}

/**
 * A write's turn on a pull request, which {@link Writer.inTurn} hands it: the account and pull
 * request, the account's poller, and your pending review as read after the last write's answer.
 */
export interface Turn extends Target {
  readonly poller: WriterPoller;
  /** Your pending review, or nothing when it couldn't be read. */
  readonly review: PendingReviewRead | undefined;
  /** The comments Lo has added to it since Lo started, by node ID. */
  readonly added: ReadonlySet<string>;
  /**
   * Sends `write` with the poller, so the next write in turn plans from your pending review as
   * read after its answer. `going` is called right before it goes, and nothing's sent where it throws.
   */
  send(write: ReviewWrite, going?: () => void): Promise<Sent | ReviewWriteRefusal>;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether two logins name one account: GitHub's ignore case. */
function sameLogin(a: string | null | undefined, b: string | undefined): boolean {
  return a != null && b !== undefined && a.toLowerCase() === b.toLowerCase();
}

/** `@lo/review`'s refusal to plan a comment, as the box says it. */
export function planRefusal(refusal: ReviewRefusal): SendRefusal {
  switch (refusal.refusal) {
    case 'notLatest':
      return { kind: 'notLatest', head: refusal.head };
    case 'pendingUnknown':
      return { kind: 'pendingUnknown' };
    case 'blank':
      return { kind: 'github', message: 'Write a comment first' };
    case 'otherRevision':
    case 'ownPullRequest':
    case 'nothingToSubmit':
      return { kind: 'github', message: `It can’t be sent: ${refusal.refusal}.` };
    default:
      refusal satisfies never;
      return { kind: 'github', message: 'It can’t be sent.' };
  }
}

/** GitHub's refusal of a write, or Lo's while GitHub asked it to hold off, as the box says it. */
export function writeRefusal(refusal: ReviewWriteRefusal): SendRefusal {
  switch (refusal.refusal) {
    case 'notInDiff':
      return { kind: 'notInDiff' };
    case 'headMoved':
      return { kind: 'headMoved', head: refusal.head ?? null };
    case 'paused':
      return { kind: 'paused', until: refusal.until };
    case 'pendingReviewExists':
    case 'ownPullRequest':
    case 'nothingToSubmit':
    case 'gone':
    case 'tooFast':
    case 'unexplained':
    case 'other':
      return { kind: 'github', message: `${describeReviewRefusal(refusal)}.` };
    default:
      refusal satisfies never;
      return { kind: 'github', message: 'GitHub returned an error.' };
  }
}

/**
 * Whether `thread` is on `place`'s file and lines, or on the file as it is, as it is now or was, or
 * is the thread a reply is in.
 */
function threadOn(thread: ThreadRow, place: DraftPlaceRow): boolean {
  if (place.kind === 'reply') return thread.id === place.thread;
  if (place.kind === 'edit' || place.kind === 'conversation') return false;
  if (thread.path !== place.path) return false;
  const { lines } = place;
  if (lines === null) return thread.subject === 'FILE';
  const { start, end } = lines;
  if (thread.subject !== 'LINE' || thread.side !== end.side) return false;
  if (start === null) {
    return (
      [thread.line, thread.originalLine].includes(end.number) &&
      [thread.startLine, thread.originalStartLine].some(
        (first) => first === null || first === end.number,
      )
    );
  }
  return (
    (thread.startSide ?? thread.side) === start.side &&
    ((thread.line === end.number && thread.startLine === start.number) ||
      (thread.originalLine === end.number && thread.originalStartLine === start.number))
  );
}

/**
 * The comment `login` sent as `sent` at `place`, at `sentAt`, if `threads` hold it: in a thread on
 * its file and lines, or on the file as it is, or the thread replied to, a comment of `login`'s
 * whose text is the same, made no earlier than it was sent, give or take {@link CLOCK_SLACK}.
 */
export function findComment(
  threads: readonly ThreadRow[],
  login: string,
  place: DraftPlaceRow,
  sent: string,
  sentAt: number,
): ThreadCommentRow | undefined {
  for (const thread of threads) {
    if (!threadOn(thread, place)) continue;
    const found = thread.comments.find(
      (comment) =>
        sameLogin(comment.author, login) &&
        Date.parse(comment.createdAt) >= sentAt - CLOCK_SLACK &&
        sameCommentText(comment.body, sent),
    );
    if (found) return found;
  }
  return undefined;
}

/** Whether `threads` hold the comment `login` sent as `sent` at `place`, as {@link findComment}. */
export function holdsComment(
  threads: readonly ThreadRow[],
  login: string,
  place: DraftPlaceRow,
  sent: string,
  sentAt: number,
): boolean {
  return findComment(threads, login, place, sent, sentAt) !== undefined;
}

/** The threads `poller` last read of `pull`, by id: nothing when it hasn't read them. */
function threadsOf(poller: WriterPoller, pull: PullRef): Map<string, ThreadRow> | undefined {
  const list = poller.cachedRead<ReviewThreadList>(pull, REVIEW_THREADS)?.value;
  return list && new Map(threadRows(list).map((thread) => [thread.id, thread]));
}

/**
 * Your comment `comment`, in the thread `thread` or, with no thread, on the pull request itself, as
 * `poller` last read it: nothing when it hasn't read it.
 */
function heldComment(
  poller: WriterPoller,
  pull: PullRef,
  thread: string | null,
  comment: string,
): ThreadCommentRow | undefined {
  if (thread === null) {
    const timeline = poller.cachedRead<PullRequestTimeline>(pull, TIMELINE)?.value;
    const found = pullComment(timeline, comment);
    return found && pullCommentRow(found);
  }
  return threadsOf(poller, pull)
    ?.get(thread)
    ?.comments.find((each) => each.id === comment);
}

/**
 * Reads the comment `comment`, in the thread `thread` or, with no thread, on the pull request
 * itself, as GitHub has it now, read as `login`: nothing when it's gone.
 */
function readYours(
  client: GithubClient,
  pull: PullRef,
  thread: string | null,
  comment: string,
  login: string,
): Promise<CommentNow | undefined> {
  return thread === null
    ? readPullComment(client, pull, comment, login)
    : readComment(client, thread, comment);
}

/** The comment `comment`, in the thread `thread` or on the pull request itself, as a write names it. */
function commentId(thread: string | null, comment: string): CommentId {
  return thread === null ? onPull(comment) : inThread(comment);
}

/**
 * Has `poller` read again, afresh, what shows the comments in the thread `thread`, or with no thread
 * those on the pull request itself: the threads, or the timeline. Neither watches for edits.
 */
function readAgain(poller: WriterPoller, pull: PullRef, thread: string | null): void {
  if (thread === null) poller.readAfresh(pull, TIMELINE);
  else poller.readAfresh(pull, REVIEW_THREADS);
}

/** Whether `kept` is marked sent, on the pull request itself: its own comment, or an edit there. */
function sentOnPull(kept: Kept): boolean {
  const { place } = kept;
  if (kept.sent === null) return false;
  return place.kind === 'conversation' || (place.kind === 'edit' && place.thread === null);
}

/** Whether a write starts or adds to your pending review, rather than posting at once. */
function intoReview(write: ReviewWrite): boolean {
  return write.kind === 'startReview' || write.kind === 'addThread' || write.kind === 'addReply';
}

export class Writer {
  readonly #options: WriterOptions;
  readonly #now: () => number;
  /** The views heard of, which each get their account's drafts on their pull request. */
  readonly #views = new Set<string>();
  /** The pull request each view shows, by the name GitHub last gave its repository. */
  readonly #pulls = new Map<string, PullRef>();
  /** The names pull requests had until GitHub gave theirs anew, by their keys, with that one. */
  readonly #renamed = new Map<string, { from: PullRef; to: PullRef; view: string }>();
  /** How sending each draft stands, by its account, pull request and place. */
  readonly #sending = new Map<string, Sending>();
  /** The head on screen each view's drafts were last moved to. */
  readonly #shown = new Map<string, string>();
  /** The last write to each pull request, by its key, which the next one waits for. */
  readonly #lastWrite = new Map<string, Promise<unknown>>();
  /**
   * The pull requests, by their keys, written to since Lo started: the next write to one is planned
   * from your pending review as read after the last.
   */
  readonly #written = new Set<string>();
  /** The comments added to your pending reviews since Lo started, by node ID. */
  readonly #added = new Set<string>();
  /** The waits before looking for comments whose answers were lost. */
  readonly #looking = new Set<ReturnType<typeof setTimeout>>();
  /**
   * How each resolve, unresolve or delete asked stands, by its account, pull request and thread,
   * one a thread at a time: kept until it's done, or another is asked of the thread.
   */
  readonly #acts = new Map<string, { target: Target; row: ActRow }>();
  /**
   * How far GitHub's clock is ahead of this computer's for each account, by login, as its client
   * last heard it: what tells the window when a draft was sent by GitHub's clock.
   */
  readonly #ahead = new Map<string, number>();
  /** The accounts whose clock is being read, or waits for their poller's next read to be. */
  readonly #readingAhead = new Set<string>();
  #stopped = false;

  /**
   * A writer of the drafts in `options.drafts`: one marked sent before Lo started, whose answer
   * was lost, is looked for once the wait after it was sent has passed, whatever's on screen.
   */
  constructor(options: WriterOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    for (const { account, pull, kept } of options.drafts.marked()) {
      if (kept.sent === null) continue;
      const target = { login: account, pull };
      this.#lost(target, this.#key(target, kept.place), kept.place, kept.sent, kept.sentAt);
    }
  }

  /**
   * Follows view `id`, sending it its drafts: as it opens, and as its account or pull request
   * changes.
   */
  follow(id: string): void {
    if (this.#stopped) return;
    const info = this.#options.view(id);
    this.#options.drafts.follow(id, info !== undefined);
    if (!info) {
      this.#views.delete(id);
      this.#pulls.delete(id);
      return;
    }
    this.#views.add(id);
    const from = this.#pulls.get(id);
    const to = new PullRef(info.repository.owner, info.repository.name, info.number);
    this.#pulls.set(id, to);
    if (from && !from.equals(to)) {
      this.#renamed.set(from.key, { from, to, view: id });
      this.#rename(from.key);
    }
    this.#publish(id);
    this.#publishActs(id);
  }

  /**
   * Keeps the drafts on the pull request keyed `key` by the name GitHub gave its repository since, if
   * it did, and tells the views of it by that name: one on its way, or that Lo looks for on GitHub,
   * once that's settled.
   */
  #rename(key: string): void {
    const renamed = this.#renamed.get(key);
    if (!renamed) return;
    const { from, to, view } = renamed;
    const moved = this.#options.drafts.renamed(from, to, view, (login, { place, sent }) => {
      if (sent !== null) return true;
      if (place.kind === 'summary') return false;
      return this.#onItsWay({ login, pull: from }, place);
    });
    for (const id of this.#views) {
      const target = this.#targetOf(id);
      if (!target?.pull.equals(to)) continue;
      const theirs = moved.filter(({ account }) => sameLogin(account, target.login));
      this.#publish(
        id,
        theirs.map((move) => ({ from: move.from, to: move.to })),
      );
    }
  }

  /** The drafts of view `id`'s account on its pull request now. */
  draftsOf(id: string): DraftsView {
    const target = this.#targetOf(id);
    if (!target) return { id, login: null, drafts: [] };
    const { login, pull } = target;
    const drafts = this.#options.drafts.of(login, pull);
    // One on the pull request itself marked sent says when by GitHub's clock, once Lo knows it: the
    // timeline tells GitHub's copy of it by that.
    if (drafts.some(sentOnPull) && !this.#ahead.has(login.toLowerCase())) this.#readAhead(login);
    return { id, login, drafts: drafts.map((kept) => this.#row(target, kept)) };
  }

  /**
   * Keeps `text` as the draft at `place` on view `id` of the account that wrote it, `as`, as typed:
   * blank removes it. `home`, when it's given, is the overview's code block its box was written on,
   * or none, and `start` the commit its lines on the older side are of, as they were on screen.
   * Refused where another view has written it since this one closed: what's there is newer.
   */
  save(
    id: string,
    as: string,
    place: DraftPlaceRow,
    text: string,
    home?: DraftHomeRow | null,
    start?: string,
  ): void {
    const { login, pull } = this.#writes(id, as, place);
    const key = this.#key({ login, pull }, place);
    // What's typed after it didn't post says nothing more of it. Whether one Lo can't tell of
    // posted still stands.
    if (this.#sending.get(key) === 'notPosted') this.#sending.delete(key);
    const now = this.#oldSide(id, place);
    // Written as the diff was before it came to start elsewhere: it goes to its line in this one.
    const before = now?.at != null && start !== undefined && start !== now.at;
    const old = before ? { at: start, base: null } : now;
    if (this.#options.drafts.save(login, pull, place, text, home, old)) {
      this.#changed({ login, pull });
    }
    if (!before) return;
    this.#shown.delete(id);
    void this.headShown(id);
  }

  /** What the lines of a comment at `place` on the old side are numbered in, as view `id` shows it. */
  #oldSide(id: string, place: DraftPlaceRow): OldSide | null {
    if (place.kind !== 'thread' || !onOldSide(place)) return null;
    return this.#options.landing?.oldSide(id, place.commit) ?? null;
  }

  /**
   * Where the lines of `place`, on the old side as numbered from commit `start`, are as view `id`
   * numbers them now: nothing where they're gone, and as they were where Lo can't tell.
   */
  async numbered(id: string, place: ThreadPlaceRow, start: string): Promise<ThreadPlaceRow | null> {
    const now = this.#oldSide(id, place);
    if (!now) return place;
    const to = await this.#numbered(id, place, { at: start, base: null }, now);
    return to === 'gone' ? null : (to ?? place);
  }

  /**
   * Runs `send`, of the text at `place` on view `id` written as `as`, and keeps it as `as`'s draft
   * where it's refused before it began, as once the view acts as another account.
   */
  async keeping<T>(
    id: string,
    as: string,
    place: DraftPlaceRow,
    text: string,
    send: () => Promise<T>,
  ): Promise<T> {
    try {
      return await send();
    } catch (error) {
      if (error instanceof IpcError && error.code === 'account') this.save(id, as, place, text);
      throw error;
    }
  }

  /**
   * Removes the draft at `place` on view `id` of the account that wrote it, `as`, as "Discard" does:
   * whatever Lo was looking for of it on GitHub, it stops.
   */
  discard(id: string, as: string, place: DraftPlaceRow): void {
    const target = this.#writes(id, as, place);
    const key = this.#key(target, place);
    const had = this.#sending.delete(key);
    if (this.#options.drafts.take(target.login, target.pull, place) || had) this.#changed(target);
  }

  /**
   * Sends `text` as the comment at `place` on view `id`, into your pending review or posted now,
   * once the last write to its pull request has its answer. The text is kept as the draft until
   * GitHub takes it.
   */
  send(
    id: string,
    place: DraftPlaceRow,
    text: string,
    how: 'review' | 'now',
  ): Promise<SendOutcome> {
    const info = this.#options.view(id);
    if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
    if (place.kind === 'edit') throw new IpcError('refused', 'An edit is sent with `edit`.');
    if (info.run) return Promise.resolve({ kind: 'refused', refusal: { kind: 'run' } });
    const target = this.#targetOf(id);
    if (!target) return Promise.resolve({ kind: 'refused', refusal: { kind: 'signIn' } });
    const key = this.#key(target, place);
    const stands = this.#standing(key, this.#options.drafts.get(target.login, target.pull, place));
    // Sent already, and not settled: sending it again could post it twice.
    if (stands === 'waiting' || stands === 'sending' || stands === 'checking') {
      return Promise.resolve({ kind: 'refused', refusal: { kind: 'busy' } });
    }
    // Sent, and nobody knows whether it posted: only a look that finds it didn't lets it go again.
    if (stands === 'unknown') {
      return Promise.resolve({ kind: 'refused', refusal: { kind: 'unconfirmed' } });
    }
    // From here the drafts say it's on its way, then that it isn't, before any answer: the
    // window holds what comes after the answer. The refusals above come first (`refusedAtOnce`).
    this.#options.drafts.writes(target.login, target.pull, place, id);
    const old = this.#oldSide(id, place);
    this.#options.drafts.save(target.login, target.pull, place, text, undefined, old);
    const pull = target.pull.key;
    this.#sending.set(key, this.#lastWrite.has(pull) ? 'waiting' : 'sending');
    this.#changed(target);
    if (place.kind === 'thread' && onOldSide(place)) this.#options.takeStart?.(id);
    // Its tab may close before its turn comes, and the poller lets go of the pull request then.
    const known = this.#detailsOf(target).catch(() => undefined);
    return this.#inTurn(pull, async () => {
      const at = await this.#toItsLine(id, target, place);
      const outcome = await this.#send(id, target, at.key, at.place, text, how, known).catch(
        (error: unknown): SendOutcome => {
          this.#options.log(`sending a comment: ${describe(error)}`);
          // It didn't post: what may have came back as lost.
          this.#unsent(target, at.key, at.place);
          return { kind: 'refused', refusal: { kind: 'github', message: describe(error) } };
        },
      );
      if (outcome.kind === 'refused') {
        // Passed over while it was on its way, as the diff came to start elsewhere.
        this.#shown.delete(id);
        void this.headShown(id);
      }
      return outcome;
    });
  }

  /**
   * The draft at `place`, on its way from view `id` as its turn comes, goes to its line where the
   * view's diff has come to start elsewhere since it was written, as {@link Writer.headShown} has the
   * others do: where it's sent from, and what sending it is kept by.
   */
  async #toItsLine(
    id: string,
    target: Target,
    place: DraftPlaceRow,
  ): Promise<{ key: string; place: DraftPlaceRow }> {
    const { login, pull } = target;
    const key = this.#key(target, place);
    const now = this.#oldSide(id, place);
    const kept = this.#options.drafts.get(login, pull, place);
    if (place.kind !== 'thread' || !now || !kept) return { key, place };
    const to = await this.#numbered(id, place, kept.old, now);
    if (typeof to !== 'object') return { key, place };
    const [moved] = this.#options.drafts.renumber(login, pull, [{ from: place, to }], now, id);
    if (!moved) return { key, place };
    const goes = { key: this.#key(target, moved.to), place: moved.to };
    this.#sending.delete(key);
    this.#sending.set(goes.key, 'sending');
    this.#changed(target, [moved]);
    return goes;
  }

  /** What `target`'s account last read of its pull request, while a tab shows it. */
  async #detailsOf({ login, pull }: Target): Promise<PullRequest | undefined> {
    return (await this.#options.poller(login)).pullRequest(pull)?.details;
  }

  /**
   * Runs `write` as the next write to the pull request keyed `pull`, once the last one has its
   * answer. `write` never fails.
   */
  #inTurn<T>(pull: string, write: () => Promise<T>): Promise<T> {
    const run = (this.#lastWrite.get(pull) ?? Promise.resolve()).then(write);
    this.#lastWrite.set(pull, run);
    void run.finally(() => {
      if (this.#lastWrite.get(pull) === run) this.#lastWrite.delete(pull);
    });
    return run;
  }

  /**
   * Starts an edit of your comment at `place` on view `id`, its draft's text, and what the edit is
   * from, `base`, GitHub's text as the window shows it: refused for a comment that, as Lo last read
   * it, isn't yours or GitHub doesn't let you edit. A draft there already stays as it is.
   */
  async editing(id: string, place: EditPlaceRow, base: string): Promise<ActOutcome> {
    const target = this.#actTarget(id);
    if ('kind' in target) return target;
    const { login, pull } = target;
    const poller = await this.#options.poller(login);
    const comment = heldComment(poller, pull, place.thread, place.comment);
    const refusal = comment && changeRefused(comment, login, 'edit');
    if (refusal) return { kind: 'refused', refusal };
    if (this.#options.drafts.startEdit(login, pull, place, base)) this.#changed(target);
    return { kind: 'done' };
  }

  /**
   * Looks again, when the reader asks, whether the draft at `place` on view `id` posted: one sent
   * whose answer was lost, and that Lo couldn't tell of when it looked by itself (`unknown`). It's
   * `checking` until a read says, as after the send. Nothing is sent.
   */
  check(id: string, place: DraftPlaceRow): void {
    const target = this.#targetOf(id);
    if (!target) return;
    const key = this.#key(target, place);
    const kept = this.#options.drafts.get(target.login, target.pull, place);
    if (kept?.sent == null || this.#sending.get(key) !== 'unknown') return;
    this.#lost(target, key, place, kept.sent, kept.sentAt);
  }

  /**
   * Sends `text` over the comment the edit at `place` on view `id` is of, once the last write to
   * its pull request has its answer, and only if a read of the comment made then finds GitHub's
   * text still the one the edit started from. The text is kept as the draft until GitHub takes it.
   */
  edit(id: string, place: EditPlaceRow, text: string): Promise<ActOutcome> {
    const target = this.#actTarget(id);
    if ('kind' in target) return Promise.resolve(target);
    const { login, pull } = target;
    const key = this.#key(target, place);
    const kept = this.#options.drafts.get(login, pull, place);
    const base = kept?.base;
    if (base == null) return Promise.resolve({ kind: 'refused', refusal: { kind: 'noBase' } });
    const stands = this.#standing(key, kept);
    if (stands === 'waiting' || stands === 'sending' || stands === 'checking') {
      return Promise.resolve({ kind: 'refused', refusal: { kind: 'busy' } });
    }
    // As for a comment, the refusals above come before the drafts say anything.
    this.#options.drafts.writes(login, pull, place, id);
    this.#options.drafts.save(login, pull, place, text);
    this.#sending.set(key, this.#lastWrite.has(pull.key) ? 'waiting' : 'sending');
    this.#changed(target);
    return this.#inTurn(pull.key, () =>
      this.#edit(target, key, place, text, base).catch((error: unknown): ActOutcome => {
        this.#options.log(`editing a comment: ${describe(error)}`);
        this.#unsent(target, key, place);
        return { kind: 'refused', refusal: { kind: 'github', message: describe(error) } };
      }),
    );
  }

  /**
   * Resolves the thread `thread` on view `id`, or with `resolved` false unresolves it, once the
   * last write to its pull request has its answer: nothing is sent for a thread Lo last read as it
   * is already, and one GitHub doesn't let you change is refused.
   */
  resolve(id: string, thread: string, resolved: boolean): Promise<ActOutcome> {
    const change: Change = resolved ? 'resolve' : 'unresolve';
    return this.#act(id, { thread, comment: null, change }, async (target, poller) => {
      const row = threadsOf(poller, target.pull)?.get(thread);
      if (row?.resolved === resolved) return { kind: 'done' };
      if (row && !(resolved ? row.viewerCanResolve : row.viewerCanUnresolve)) {
        return { kind: 'refused', refusal: { kind: 'cantResolve', resolved } };
      }
      return () => poller.resolveThread(target.pull, thread, resolved);
    });
  }

  /**
   * Deletes your comment `comment` in the thread `thread` on view `id`, or, with no thread, on its
   * pull request itself, once the last write to its pull request has its answer, and only if a read
   * of it made then finds it as the question showed it, `asked`.
   */
  remove(
    id: string,
    thread: string | null,
    comment: string,
    asked: DeleteAsked,
  ): Promise<ActOutcome> {
    return this.#act(id, { thread, comment, change: 'delete' }, async (target, poller) => {
      const { login, pull } = target;
      const held = heldComment(poller, pull, thread, comment);
      const refused = held && changeRefused(held, login, 'delete');
      if (refused) return { kind: 'refused', refusal: refused };
      const now = await poller.readOnce((client) =>
        readYours(client, pull, thread, comment, login),
      );
      if (!now) {
        readAgain(poller, pull, thread);
        return { kind: 'refused', refusal: { kind: 'gone' } };
      }
      if (!now.viewerDidAuthor) {
        return { kind: 'refused', refusal: { kind: 'theirs', author: now.author ?? null } };
      }
      if (!now.viewerCanDelete) {
        return { kind: 'refused', refusal: { kind: 'notAllowed', reasons: now.cannotUpdate } };
      }
      // A comment on the pull request itself is in no review and no thread: only its text counts.
      const same = thread === null ? sameCommentText(asked.body, now.body) : asAsked(asked, now);
      if (!same) {
        // What the question showed may be older than GitHub's: the card is brought up to date.
        readAgain(poller, pull, thread);
        return { kind: 'refused', refusal: { kind: 'changed' } };
      }
      // Deleting a pending comment changes your pending review, perhaps to none.
      if (now.state === 'PENDING') this.#written.add(pull.key);
      return () => poller.deleteComment(pull, commentId(thread, comment));
    });
  }

  /** How the changes asked of view `id`'s pull request stand now. */
  actsOf(id: string): ActsView {
    const target = this.#targetOf(id);
    if (!target) return { id, login: null, acts: [] };
    const acts = [...this.#acts.values()]
      .filter(({ target: of }) => sameLogin(of.login, target.login) && of.pull.equals(target.pull))
      .map(({ row }) => row);
    return { id, login: target.login, acts };
  }

  /**
   * Runs `write` as the next write to view `id`'s pull request, as its account, once the last one
   * has its answer, as a review submitted does: comments sent meanwhile wait for it, and the next
   * write plans from your pending review as read after what it sent. Throws an `IpcError` for no
   * such view, or one that can't write.
   */
  inTurn<T>(id: string, write: (turn: Turn) => Promise<T>): Promise<T> {
    const target = this.#writing(id);
    const { login, pull } = target;
    const key = pull.key;
    const before = this.#lastWrite.get(key);
    const run = (before ?? Promise.resolve()).then(async () => {
      const poller = await this.#options.poller(login);
      const review = await this.#reviewRead(poller, target);
      return write({
        login,
        pull,
        poller,
        review,
        added: this.#added,
        send: async (each, going) => {
          try {
            return await poller.sendReview(pull, each, going);
          } finally {
            this.#written.add(key);
          }
        },
      });
    });
    // The next write waits for this one's answer, whatever it is.
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    this.#lastWrite.set(key, settled);
    void settled.then(() => {
      if (this.#lastWrite.get(key) === settled) this.#lastWrite.delete(key);
    });
    return run;
  }

  /**
   * View `id`'s head on screen may have changed, as when the reader loads a newer push: its new
   * threads' drafts written on older revisions move to it where their lines are the same there, and
   * the rest stay on the revision they were written on. Those written on that head while it was
   * drawn from another start, as before its base branch changed, go to their lines as it's drawn
   * now, where they still are. One Lo can't tell of yet is looked at again as the view changes, as
   * once its local copy has the head. One on its way to GitHub stays too: its send is of the draft
   * where it is.
   */
  async headShown(id: string): Promise<void> {
    const head = this.#options.view(id)?.shown;
    const target = this.#targetOf(id);
    const { landing } = this.#options;
    if (head === undefined || !target || !landing) return;
    const { login, pull } = target;
    const details = await this.#detailsOf(target);
    // It's told of again once GitHub has said.
    if (!details) return;
    const now = landing.oldSide(id, head) ?? null;
    // Its old side as the view numbers it, which it's kept as numbered in.
    const to = { head, base: now?.at ?? details.baseRefOid };
    // Each account's drafts move, as once the view acts as another.
    const shown = [login.toLowerCase(), head, JSON.stringify(now)].join('|');
    if (this.#shown.get(id) === shown) return;
    this.#shown.set(id, shown);
    const same = new Set<string>();
    const renumbered: DraftMove[] = [];
    for (const { place, sent, old } of this.#options.drafts.of(login, pull)) {
      // A reply or an edit is wherever its thread is.
      if (place.kind !== 'thread') continue;
      if (sent !== null || this.#onItsWay(target, place)) continue;
      let moves: boolean | undefined;
      if (place.commit !== head) {
        moves = await this.#same(id, place, old, to);
        if (moves === true) same.add(placeJson(place));
      } else if (onOldSide(place) && now) {
        const found = await this.#numbered(id, place, old, now);
        if (typeof found === 'object') renumbered.push({ from: place, to: found });
        moves = found !== undefined;
      } else continue;
      if (moves === undefined && this.#shown.get(id) === shown) this.#shown.delete(id);
    }
    if (this.#stopped) return;
    if (now && renumbered.length > 0) {
      // Sent while its file was looked at.
      const still = renumbered.filter(({ from }) => !this.#onItsWay(target, from));
      const moved = this.#options.drafts.renumber(login, pull, still, now, id);
      if (moved.length > 0) this.#changed(target, moved);
    }
    if (same.size === 0) return;
    const moved = this.#options.drafts.moveToLatest(
      login,
      pull,
      head,
      id,
      (place, nth) => {
        const row = rowPlace(place, nth);
        // Sent while its file was looked at.
        if (!row || this.#onItsWay(target, row)) return undefined;
        return same.has(placeJson(row)) ? { ...place, commit: head } : undefined;
      },
      landing.oldSide(id, head),
    );
    if (moved) this.#changed(target);
  }

  /**
   * Where the draft at `place`, numbered in `old`, is as view `id` numbers its revision now, in
   * `now`: {@link Landing.renumbered}. One an earlier Lo kept, which doesn't say, is on the lines
   * it's shown on.
   */
  async #numbered(
    id: string,
    place: ThreadPlaceRow,
    old: OldSide | null,
    now: OldSide,
  ): Promise<ThreadPlaceRow | 'gone' | undefined> {
    if (!old || (old.at === null && old.base === null)) return place;
    try {
      return await this.#options.landing?.renumbered(id, place, old, now);
    } catch (error) {
      this.#options.log(`looking where a draft's lines are now: ${describe(error)}`);
      return undefined;
    }
  }

  /** Whether the draft at `place` is being sent, or waits its turn to be. */
  #onItsWay(target: Target, place: DraftPlaceRow): boolean {
    const stands = this.#sending.get(this.#key(target, place));
    return stands === 'waiting' || stands === 'sending';
  }

  /**
   * The revision a new thread at `place`, written in view `id` with its old side numbered in `old`,
   * goes on: where it was written, or `latest`'s head, the pull request's, once the view shows that
   * with its lines the same there, as when the reader loads a newer push while the comment waits its
   * turn. Nothing where it could end up on other lines than the reader wrote it on, or Lo can't tell.
   */
  async #goesOn(
    id: string,
    place: ThreadPlaceRow,
    old: OldSide | null,
    latest: Destination,
  ): Promise<string | undefined> {
    const { commit } = place;
    if (!this.#options.landing) return commit;
    const { head, base } = latest;
    const loaded = commit !== head && this.#options.view(id)?.shown === head;
    if (loaded && (await this.#same(id, place, old, latest)) === true) return head;
    return (await this.#same(id, place, old, { head: commit, base })) === true ? commit : undefined;
  }

  /**
   * The head GitHub has the pull request at, and the commit of its base branch it has that on: as
   * view `id` last heard, which `details` may be behind, or, where the view goes by what Lo saved
   * until GitHub answers, asked now.
   */
  async #latest(
    id: string,
    poller: WriterPoller,
    pull: PullRef,
    details: PullRequest,
  ): Promise<Destination> {
    const info = this.#options.view(id);
    if (info?.saved || info?.provisional) {
      const read = (client: GithubClient) => client.get(pull.restPath(), readPullSummary);
      const { head, base } = await poller.readOnce(read, undefined, 'foreground');
      return { head: head.sha, base: base.sha };
    }
    if (info?.latest !== undefined && info.base !== undefined) {
      return { head: info.latest, base: info.base };
    }
    return { head: details.headRefOid, base: details.baseRefOid };
  }

  /** {@link Landing.same}: no, where it couldn't be looked at. */
  async #same(
    id: string,
    place: ThreadPlaceRow,
    old: OldSide | null,
    to: Destination,
  ): Promise<boolean | undefined> {
    try {
      return await this.#options.landing?.same(id, place, old, to);
    } catch (error) {
      this.#options.log(`looking whether a comment's lines moved: ${describe(error)}`);
      return false;
    }
  }

  /** Forgets every draft of `login`, as the account is removed. */
  forget(login: string): void {
    this.#options.drafts.forget(login);
    for (const id of this.#views) this.#publish(id);
  }

  /**
   * Resolves once every write pressed so far, a review submitted among them, has GitHub's answer, or
   * `wait` milliseconds from now, whichever is first: so what was pressed goes though Lo quits.
   */
  async finish(wait: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), wait);
    });
    while (this.#lastWrite.size > 0) {
      // What waits behind the last one, it settles after: each is the pull request's newest.
      const settled = Promise.allSettled(this.#lastWrite.values());
      if ((await Promise.race([settled, late])) === 'late') break;
    }
    clearTimeout(timer);
  }

  /** Sends nothing more, and tells nothing more. */
  stop(): void {
    this.#stopped = true;
    for (const timer of this.#looking) clearTimeout(timer);
    this.#looking.clear();
  }

  async #send(
    id: string,
    target: Target,
    key: string,
    place: DraftPlaceRow,
    text: string,
    how: 'review' | 'now',
    known: Promise<PullRequest | undefined>,
  ): Promise<SendOutcome> {
    const { login, pull } = target;
    // Discarded while it waited: nothing goes.
    if (!this.#options.drafts.get(login, pull, place)) {
      this.#settled(target, key, null);
      return { kind: 'refused', refusal: { kind: 'github', message: 'It was discarded.' } };
    }
    this.#sending.set(key, 'sending');
    this.#changed(target);
    const poller = await this.#options.poller(login);
    const read = place.kind === 'conversation' ? undefined : await this.#reviewRead(poller, target);
    // As GitHub last said, which may be while the review was read.
    const details = (await this.#detailsOf(target)) ?? (await known);
    if (place.kind === 'conversation') {
      return this.#sendOnPull(target, key, place, text, poller, details);
    }
    if (!details) {
      this.#settled(target, key, null);
      const message = 'Reading pull request…';
      return { kind: 'refused', refusal: { kind: 'github', message } };
    }
    const review = yourReview(details.id, read ?? { kind: 'unknown', why: 'not read since' });
    const latest = await this.#latest(id, poller, pull, details);
    const { head } = latest;
    if (place.kind === 'edit') throw new Error('An edit is sent with `edit`.');
    // A reply has no lines, so it goes from any revision.
    const old = this.#options.drafts.get(login, pull, place)?.old ?? null;
    const on = place.kind === 'thread' ? await this.#goesOn(id, place, old, latest) : head;
    if (on === undefined) {
      let refusal: SendRefusal = { kind: 'notLatest', head };
      if (place.kind === 'thread' && place.commit === head) {
        const now = { at: null, base: latest.base };
        const gone = (await this.#numbered(id, place, old, now)) === 'gone';
        refusal = { kind: 'baseChanged', gone };
      }
      this.#settled(target, key, null);
      return { kind: 'refused', refusal };
    }
    if (
      place.kind === 'reply' &&
      threadsOf(poller, pull)?.get(place.thread)?.viewerCanReply === false
    ) {
      this.#settled(target, key, null);
      const message = `${login} can’t reply to this thread`;
      return { kind: 'refused', refusal: { kind: 'github', message } };
    }
    const comment: NewComment =
      place.kind === 'reply'
        ? { kind: 'reply', thread: place.thread, body: text }
        : {
            kind: 'thread',
            path: place.path,
            lines: place.lines
              ? { start: place.lines.start ?? undefined, end: place.lines.end }
              : undefined,
            body: text,
          };
    const planned =
      how === 'review' ? review.add(on, head, comment) : review.post(on, head, comment);
    let joined = false;
    let write: ReviewWrite | ReviewRefusal;
    if ('refusal' in planned) write = planned;
    else if ('mutation' in planned) {
      joined = planned.pending;
      write = planned.mutation;
    } else write = planned;
    if ('refusal' in write) {
      this.#settled(target, key, null);
      return { kind: 'refused', refusal: planRefusal(write) };
    }
    // From here it may be on GitHub, until GitHub says otherwise: a restart keeps that.
    const sentAt = this.#now();
    this.#options.drafts.markSent(login, pull, place, text, sentAt);
    this.#changed(target);
    // A comment on the file, with no pending review, starts an empty one first: two writes.
    for (let step = 0; step < 2; step++) {
      if ('refusal' in write) {
        this.#unsent(target, key, place);
        return { kind: 'refused', refusal: planRefusal(write) };
      }
      let sent;
      try {
        sent = await poller.sendReview(pull, write);
      } catch (error) {
        if (!(error instanceof GithubError) || !error.mayHavePosted()) throw error;
        this.#lost(target, key, place, text, sentAt, how);
        return { kind: 'lost' };
      } finally {
        this.#written.add(pull.key);
      }
      if ('refusal' in sent) {
        this.#unsent(target, key, place);
        return { kind: 'refused', refusal: writeRefusal(sent) };
      }
      if (sent.comment !== undefined) this.#added.add(sent.comment);
      if (write.kind === 'startReview' && !sendsComment(write)) {
        review.accepted(write, sent.review);
        write = review.add(on, head, comment);
        continue;
      }
      this.#posted(target, key, place, text);
      // A reply sent to be posted at once joins a pending review Lo hadn't read, quietly: GitHub's
      // answer says so, and the box does too.
      const quietly = sent.joinedPending !== undefined;
      return {
        kind: 'sent',
        pending: intoReview(write) || quietly,
        joined: joined || quietly,
        thread: sent.thread ?? null,
        landedOn: sent.landedOn ? { head: sent.landedOn.head ?? null } : null,
      };
    }
    this.#unsent(target, key, place);
    return { kind: 'refused', refusal: { kind: 'github', message: 'GitHub returned an error.' } };
  }

  /**
   * Posts `text` on the pull request itself, from the draft at `place`, in its turn: it joins no
   * review, so it posts at once however it was sent. Its answer lost, Lo looks for it in the
   * timeline, as for any comment.
   */
  async #sendOnPull(
    target: Target,
    key: string,
    place: DraftPlaceRow,
    text: string,
    poller: WriterPoller,
    details: PullRequest | undefined,
  ): Promise<SendOutcome> {
    const { login, pull } = target;
    if (!details) {
      this.#settled(target, key, null);
      const message = 'Reading pull request…';
      return { kind: 'refused', refusal: { kind: 'github', message } };
    }
    // From here it may be on GitHub, until GitHub says otherwise: a restart keeps that.
    const sentAt = this.#now();
    this.#options.drafts.markSent(login, pull, place, text, sentAt);
    this.#changed(target);
    let sent;
    try {
      sent = await postOnPull(poller, pull, details.id, text);
    } catch (error) {
      if (!(error instanceof GithubError) || !error.mayHavePosted()) throw error;
      this.#lost(target, key, place, text, sentAt);
      return { kind: 'lost' };
    }
    if (typeof sent !== 'string') {
      this.#unsent(target, key, place);
      return { kind: 'refused', refusal: writeRefusal(sent) };
    }
    this.#posted(target, key, place, text);
    // GitHub's copy, by its node ID, which the timeline takes for the comment.
    return {
      kind: 'sent',
      pending: false,
      joined: false,
      thread: null,
      landedOn: null,
      comment: sent,
    };
  }

  /**
   * Sends `text` over the comment the edit at `place` is of, which started from `base`, as the
   * write's turn comes: only once a read of the comment made now finds GitHub's text still `base`.
   */
  async #edit(
    target: Target,
    key: string,
    place: EditPlaceRow,
    text: string,
    base: string,
  ): Promise<ActOutcome> {
    const { login, pull } = target;
    // Discarded while it waited: nothing goes.
    if (!this.#options.drafts.get(login, pull, place)) {
      this.#settled(target, key, null);
      return { kind: 'refused', refusal: { kind: 'github', message: 'It was discarded.' } };
    }
    this.#sending.set(key, 'sending');
    this.#changed(target);
    const poller = await this.#options.poller(login);
    const { thread, comment } = place;
    const now = await poller.readOnce((client) => readYours(client, pull, thread, comment, login));
    const before = beforeEdit(base, text, now);
    switch (before.kind) {
      case 'send':
        break;
      case 'alreadySo':
        this.#posted(target, key, place, text);
        return { kind: 'done' };
      case 'changed':
      case 'gone':
        // Nothing polled watches for edits: what the card shows is brought up to date.
        readAgain(poller, pull, thread);
        this.#settled(target, key, null);
        return { kind: 'refused', refusal: { kind: before.kind } };
      case 'theirs':
        this.#settled(target, key, null);
        return { kind: 'refused', refusal: { kind: 'theirs', author: now?.author ?? null } };
      case 'notAllowed':
        this.#settled(target, key, null);
        return { kind: 'refused', refusal: { kind: 'notAllowed', reasons: before.reasons } };
      default:
        before satisfies never;
        throw new Error('Lo can’t tell what the comment’s read says.');
    }
    // From here it may be on GitHub, until GitHub says otherwise: a restart keeps that.
    const sentAt = this.#now();
    this.#options.drafts.markSent(login, pull, place, text, sentAt);
    this.#changed(target);
    let answer;
    try {
      answer = await poller.editComment(pull, commentId(thread, comment), text);
    } catch (error) {
      if (!(error instanceof GithubError) || !error.mayHavePosted()) throw error;
      this.#lost(target, key, place, text, sentAt);
      return { kind: 'lost' };
    }
    if (answer !== undefined) {
      this.#unsent(target, key, place);
      return { kind: 'refused', refusal: actRefusal(answer) };
    }
    // When GitHub answered, by its clock, which its answer just told the account's client: a
    // comment edited at that time or after shows this edit, or a newer one.
    const ahead = await this.#aheadNow(login, poller).catch(() => undefined);
    this.#posted(target, key, place, text);
    return ahead === undefined
      ? { kind: 'done' }
      : { kind: 'done', editedAt: Math.max(0, Math.round(this.#now() + ahead)) };
  }

  /**
   * Does `asked` to a thread on view `id`, once the last write to its pull request has its answer,
   * one change a thread at a time: `step` checks what Lo read and settles it, or gives the write to
   * send. A write whose answer is lost is `checking` until `look` reads whether it went (`true`),
   * or a while after.
   */
  #act(
    id: string,
    asked: Omit<ActRow, 'stands'>,
    step: (
      target: Target,
      poller: WriterPoller,
    ) => Promise<ActOutcome | (() => Promise<undefined | ReviewWriteRefusal>)>,
  ): Promise<ActOutcome> {
    const target = this.#actTarget(id);
    if ('kind' in target) return Promise.resolve(target);
    const { pull } = target;
    // One change a thread at a time, and one to a comment on the pull request itself.
    const key = this.#actKey(target, asked.thread ?? asked.comment ?? '');
    const stands = this.#acts.get(key)?.row.stands;
    if (stands === 'waiting' || stands === 'sending' || stands === 'checking') {
      return Promise.resolve({ kind: 'refused', refusal: { kind: 'busy' } });
    }
    // From here `acts` says it's on its way, then that it isn't, before any answer; the refusals
    // above come first (`refusedAtOnce`).
    this.#setAct(target, key, {
      ...asked,
      stands: this.#lastWrite.has(pull.key) ? 'waiting' : 'sending',
    });
    const run = async (): Promise<ActOutcome> => {
      this.#setAct(target, key, { ...asked, stands: 'sending' });
      const poller = await this.#options.poller(target.login);
      const next = await step(target, poller);
      if (typeof next !== 'function') {
        this.#setAct(target, key, undefined);
        return next;
      }
      const sentAt = this.#now();
      let answer;
      try {
        answer = await next();
      } catch (error) {
        if (!(error instanceof GithubError) || !error.mayHavePosted()) throw error;
        this.#actLost(target, key, asked, sentAt);
        return { kind: 'lost' };
      }
      this.#setAct(target, key, undefined);
      return answer === undefined
        ? { kind: 'done' }
        : { kind: 'refused', refusal: actRefusal(answer) };
    };
    return this.#inTurn(pull.key, () =>
      run().catch((error: unknown): ActOutcome => {
        this.#options.log(`changing a thread: ${describe(error)}`);
        this.#setAct(target, key, undefined);
        return { kind: 'refused', refusal: { kind: 'github', message: describe(error) } };
      }),
    );
  }

  /**
   * Looks again, when the reader asks, whether the change to the thread, or the comment on the pull
   * request itself, `node` on view `id` went: one whose answer was lost, and that Lo couldn't tell
   * of when it looked by itself (`unknown`). It's `checking` until a read says, as after it was
   * sent. Nothing is sent.
   */
  checkAct(id: string, node: string): void {
    const target = this.#targetOf(id);
    if (!target) return;
    const key = this.#actKey(target, node);
    const row = this.#acts.get(key)?.row;
    if (row?.stands !== 'unknown') return;
    const { thread, comment, change } = row;
    // Sent long enough ago that a read made now says.
    this.#actLost(target, key, { thread, comment, change }, 0);
  }

  /**
   * GitHub's answer to `asked`, sent at `sentAt`, was lost: it's `checking` until a read made a
   * while after it was sent says whether it went. Done, the threads are read again; otherwise it's
   * `notDone`, or `unknown` when GitHub refuses the read. Nothing's sent again.
   */
  #actLost(target: Target, key: string, asked: Omit<ActRow, 'stands'>, sentAt: number): void {
    const { login, pull } = target;
    const checking: ActRow = { ...asked, stands: 'checking' };
    this.#setAct(target, key, checking);
    // Asked again meanwhile: what's found says nothing of it.
    const still = () => !this.#stopped && this.#acts.get(key)?.row === checking;
    const { thread, comment } = asked;
    const look = async (poller: WriterPoller): Promise<'again' | undefined> => {
      let done: boolean | 'again';
      if (comment !== null) {
        const now = await poller.readOnce((client) =>
          readYours(client, pull, thread, comment, login),
        );
        done = now === undefined;
      } else {
        const list = await poller.readOnce((client) => reviewThreads(client, pull));
        const found = threadRows(list).find((each) => each.id === thread);
        // A thread that's gone has nothing left to resolve.
        if (found) done = found.resolved === (asked.change === 'resolve');
        else done = list.missing > 0 ? 'again' : true;
      }
      if (!still() || done === 'again') return done === 'again' ? 'again' : undefined;
      if (done) {
        this.#setAct(target, key, undefined);
        readAgain(poller, pull, thread);
      } else {
        this.#setAct(target, key, { ...asked, stands: 'notDone' });
      }
      return undefined;
    };
    this.#lookAfter(login, sentAt, still, look, (error) => {
      this.#options.log(`looking whether a change to a thread went: ${describe(error)}`);
      this.#setAct(target, key, { ...asked, stands: 'unknown' });
    });
  }

  /** How the change to the thread at `key` stands now, or that there's none. */
  #setAct(target: Target, key: string, row: ActRow | undefined): void {
    if (row) this.#acts.set(key, { target, row });
    else if (!this.#acts.delete(key)) return;
    for (const id of this.#views) {
      const other = this.#targetOf(id);
      if (other && sameLogin(other.login, target.login) && other.pull.equals(target.pull)) {
        this.#publishActs(id);
      }
    }
  }

  #actKey({ login, pull }: Target, node: string): string {
    return `${login.toLowerCase()}|${pull.key}|${node}`;
  }

  /** The account and pull request view `id` changes threads on, or why it can't. */
  #actTarget(id: string): Target | ActOutcome {
    const info = this.#options.view(id);
    if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
    if (info.run) return { kind: 'refused', refusal: { kind: 'run' } };
    return this.#targetOf(id) ?? { kind: 'refused', refusal: { kind: 'signIn' } };
  }

  /** Tells each view of `target` that the comment at `place` joined your pending review. */
  #joined(target: Target, place: DraftPlaceRow): void {
    const publish = this.#options.publishJoined;
    if (this.#stopped || !publish) return;
    for (const id of this.#views) {
      const other = this.#targetOf(id);
      if (!other || !sameLogin(other.login, target.login) || !other.pull.equals(target.pull)) {
        continue;
      }
      try {
        publish({ id, place });
      } catch (error) {
        this.#options.log(`telling a comment joined your pending review: ${describe(error)}`);
      }
    }
  }

  #publishActs(id: string): void {
    const publish = this.#options.publishActs;
    if (this.#stopped || !publish) return;
    try {
      publish(this.actsOf(id));
    } catch (error) {
      this.#options.log(`sending how changes stand: ${describe(error)}`);
    }
  }

  /**
   * Your pending review on `pull`, from which a write by account `login` is planned: as the poller
   * last read it, or, after a write to `pull`, as read again after its answer. That read is made
   * here: the poller reads again only for the tab on screen, and a write goes on once the reader has
   * shown another, or closed its own. Nothing when it can't be read.
   */
  async #reviewRead(
    poller: WriterPoller,
    { login, pull }: Target,
  ): Promise<PendingReviewRead | undefined> {
    const known = this.#written.has(pull.key)
      ? undefined
      : poller.cachedRead<PendingReviewRead>(pull, PENDING_REVIEW)?.value;
    if (known) return known;
    try {
      const read = (client: GithubClient) => pendingReview(client, pull, login);
      return await poller.readOnce(read, undefined, 'foreground');
    } catch (error) {
      this.#options.log(`reading your pending review: ${describe(error)}`);
      return undefined;
    }
  }

  /**
   * `pull`'s timeline as read afresh after now: never what the poller had, which may be from before
   * the write, even from before Lo started. The poller keeps it, from now if it didn't, and reads it
   * again; only its newest page, joined to what it had, with when it was made. `again` when no such
   * read came in time, to look again in a while.
   */
  async #timelineNow(
    poller: WriterPoller,
    pull: PullRef,
  ): Promise<Cached<Pick<PullRequestTimeline, 'items'>> | 'again'> {
    let mark = poller.readAfresh(pull, TIMELINE);
    if (!mark) {
      // Not kept, as for a pull request whose timeline isn't on screen: kept from now. What it
      // answers at once may be what an earlier run kept, so it says nothing of the write.
      await poller.timeline(pull);
      mark = poller.readAfresh(pull, TIMELINE);
    }
    if (!mark) return 'again';
    const readWait = this.#options.readWait ?? READ_WAIT;
    const read = await this.#readAfter(poller, pull, TIMELINE, mark, this.#now() + readWait);
    return typeof read === 'object' ? read : 'again';
  }

  /**
   * What the read of `kind` kept for `pull` holds once a run that started after `mark` has
   * finished with it, or why there's none by `deadline`: `stale`, when the read is no longer the
   * one marked, `failed` or `late`.
   */
  async #readAfter<T>(
    poller: WriterPoller,
    pull: PullRef,
    kind: ReadKind<T>,
    mark: ReadMark,
    deadline: number,
  ): Promise<Cached<T> | 'stale' | 'failed' | 'late' | 'stopped'> {
    for (;;) {
      if (this.#stopped) return 'stopped';
      const since = poller.readSince<T>(pull, kind, mark);
      if (since.kind === 'read') return since.read;
      if (since.kind === 'stale') return 'stale';
      const heard = await this.#nextRead(poller, pull, kind.name, deadline - this.#now());
      if (heard !== 'read') return heard;
    }
  }

  /**
   * The comment sent from the draft at `place` posted: the draft goes, unless its text changed
   * since.
   */
  #posted(target: Target, key: string, place: DraftPlaceRow, text: string): void {
    const { login, pull } = target;
    const kept = this.#options.drafts.get(login, pull, place);
    if (kept?.text === text) this.#options.drafts.take(login, pull, place);
    else this.#options.drafts.markSent(login, pull, place, null);
    this.#settled(target, key, null);
  }

  /** The comment sent from the draft at `place` didn't post: the draft stays, as it is. */
  #unsent(target: Target, key: string, place: DraftPlaceRow): void {
    this.#options.drafts.markSent(target.login, target.pull, place, null);
    this.#settled(target, key, null);
  }

  /**
   * GitHub's answer to sending `text` at `place`, at `sentAt` by this computer's clock, was lost:
   * the draft stays marked sent, and is `checking` until Lo knows. Once the wait after it was sent
   * has passed, Lo reads the threads afresh, then, and looks for it, or for an edit, reads the
   * comment. When the read can't be made, as while offline, it stays `checking` and Lo tries again
   * in a while. A comment sent `how` to post at once that's found in your pending review says so, as
   * its answer would have; one marked sent before Lo started has no `how`, and says nothing.
   */
  #lost(
    target: Target,
    key: string,
    place: DraftPlaceRow,
    text: string,
    sentAt: number | null,
    how?: 'review' | 'now',
  ): void {
    const { login, pull } = target;
    const at = sentAt ?? this.#now();
    this.#sending.set(key, 'checking');
    this.#changed(target);
    // Discarded, or sent again, meanwhile: what's found says nothing of it.
    const still = () =>
      !this.#stopped && this.#options.drafts.get(login, pull, place)?.sentAt === sentAt;
    const unknown = (error: unknown) => {
      this.#options.log(`looking whether a comment posted: ${describe(error)}`);
      this.#settled(target, key, 'unknown');
    };
    if (place.kind === 'edit') {
      const base = this.#options.drafts.get(login, pull, place)?.base ?? null;
      const { thread, comment } = place;
      const look = async (poller: WriterPoller) => {
        const found = await poller.readOnce((client) =>
          readYours(client, pull, thread, comment, login),
        );
        if (!still()) return undefined;
        const after =
          base === null ? { kind: 'notTaken' as const } : afterLostEdit(base, text, found);
        if (after.kind === 'taken') {
          this.#posted(target, key, place, text);
          // Nothing polled watches for edits: it shows the new text once it's read again.
          readAgain(poller, pull, thread);
          return undefined;
        }
        this.#options.drafts.markSent(login, pull, place, null);
        const now = { notTaken: 'notPosted', changed: 'changed', gone: 'gone' } as const;
        this.#settled(target, key, now[after.kind]);
        return undefined;
      };
      this.#lookAfter(login, at, still, look, unknown);
      return;
    }
    if (place.kind === 'conversation') {
      const look = async (poller: WriterPoller) => {
        const read = await this.#timelineNow(poller, pull);
        if (!still() || read === 'again') return still() ? 'again' : undefined;
        // Only a read made the wait after it was sent, once GitHub has stored it, says whether it
        // posted.
        if (read.fetchedAt < at + (this.#options.settleAfter ?? SETTLE_AFTER)) return 'again';
        const timeline = read.value;
        // When it was sent, by GitHub's clock.
        const ahead = await poller.readOnce((client) => Promise.resolve(client.githubAhead()));
        const sentThere = at + (ahead ?? 0);
        if (!still()) return undefined;
        if (ahead !== undefined) this.#knowAhead(login, ahead);
        if (holdsPullComment(timeline, login, text, sentThere, CLOCK_SLACK)) {
          this.#posted(target, key, place, text);
        } else {
          this.#options.drafts.markSent(login, pull, place, null);
          this.#settled(target, key, 'notPosted');
        }
        return undefined;
      };
      this.#lookAfter(login, at, still, look, unknown);
      return;
    }
    const look = async (poller: WriterPoller) => {
      const read = await poller.readOnce(async (client) => ({
        list: await reviewThreads(client, pull),
        ahead: client.githubAhead(),
      }));
      if (!still()) return undefined;
      if (read.ahead !== undefined) this.#knowAhead(login, read.ahead);
      // When it was sent, by GitHub's clock.
      const sentThere = at + (read.ahead ?? 0);
      const found = findComment(threadRows(read.list), login, place, text, sentThere);
      // Not found where GitHub left threads out: it may be among them.
      if (read.list.missing > 0 && !found) return 'again';
      this.#look(target, key, place, text, found, how);
      return undefined;
    };
    this.#lookAfter(login, at, still, look, unknown);
  }

  /**
   * Looks whether a write whose answer was lost went, once the wait after `at`, when it was sent
   * by this computer's clock, has passed: `look` reads GitHub through the account's poller and
   * settles it, or says to look `again` in a while, as when the read left something out. When
   * GitHub can't be read, as while offline, Lo looks again in a while too; when it refuses the
   * read, `unknown` settles it. Nothing more once `still` says it's no longer wanted, or Lo stops.
   */
  #lookAfter(
    login: string,
    at: number,
    still: () => boolean,
    look: (poller: WriterPoller) => Promise<'again' | undefined>,
    unknown: (error: unknown) => void,
  ): void {
    const settleAfter = this.#options.settleAfter ?? SETTLE_AFTER;
    const retryAfter = this.#options.retryAfter ?? RETRY_AFTER;
    const once = async (): Promise<void> => {
      if (!still()) return;
      let again;
      try {
        again = await look(await this.#options.poller(login));
      } catch (error) {
        if (!still()) return;
        if (!(error instanceof GithubError) || error.isWaitable()) {
          later(retryAfter);
          return;
        }
        unknown(error);
        return;
      }
      if (again === 'again' && still()) later(retryAfter);
    };
    const later = (wait: number): void => {
      if (this.#stopped) return;
      const timer = setTimeout(() => {
        this.#looking.delete(timer);
        once().catch((error: unknown) => {
          if (still()) unknown(error);
        });
      }, wait);
      this.#looking.add(timer);
    };
    later(Math.max(0, at + settleAfter - this.#now()));
  }

  /**
   * Waits for the poller to read `pull`'s read named `name`, or fail to, for `wait` milliseconds at
   * most.
   */
  #nextRead(
    poller: WriterPoller,
    pull: PullRef,
    name: string,
    wait: number,
  ): Promise<'read' | 'failed' | 'late'> {
    return new Promise((resolve) => {
      if (wait <= 0) {
        resolve('late');
        return;
      }
      const done = (how: 'read' | 'failed' | 'late') => {
        clearTimeout(timer);
        stop();
        resolve(how);
      };
      const timer = setTimeout(() => done('late'), wait);
      const stop = poller.onEvent((event: PollEvent) => {
        if (event.kind !== 'read' && event.kind !== 'confirmed' && event.kind !== 'readFailed') {
          return;
        }
        if (!event.pull.equals(pull) || event.name !== name) return;
        done(event.kind === 'readFailed' ? 'failed' : 'read');
      });
    });
  }

  /**
   * Settles the comment sent as `sent` at `place` by whether a fresh read `found` it: found, as
   * {@link Writer.#posted}, and said to have joined your pending review if it was sent to post at
   * once and is a pending comment; otherwise it didn't post.
   */
  #look(
    target: Target,
    key: string,
    place: DraftPlaceRow,
    sent: string,
    found: ThreadCommentRow | undefined,
    how: 'review' | 'now' | undefined,
  ): void {
    const { login, pull } = target;
    const kept = this.#options.drafts.get(login, pull, place);
    if (!kept) return;
    if (found) {
      this.#added.add(found.id);
      // Before the draft goes, so the box that sent it is there to say so.
      if (how === 'now' && found.state === 'PENDING') this.#joined(target, place);
      this.#posted(target, key, place, sent);
      return;
    }
    this.#options.drafts.markSent(login, pull, place, null);
    this.#settled(target, key, 'notPosted');
  }

  /**
   * How sending the draft at `key`, `kept`, stands: as Lo is sending it, or, for one marked sent
   * before Lo started, `checking` until a read settles it.
   */
  #standing(key: string, kept: Kept | undefined): Sending | undefined {
    return this.#sending.get(key) ?? (kept?.sent == null ? undefined : 'checking');
  }

  /** Sending the draft at `key` stands as `now`, or not at all. */
  #settled(target: Target, key: string, now: Sending | null): void {
    if (now === null) this.#sending.delete(key);
    else this.#sending.set(key, now);
    this.#changed(target);
    this.#rename(target.pull.key);
  }

  /** The account and pull request view `id` writes as and on, if it acts as an account. */
  #targetOf(id: string): Target | undefined {
    const info = this.#options.view(id);
    if (info?.acting?.kind !== 'account' || info.run) return undefined;
    const { owner, name } = info.repository;
    return { login: info.acting.login, pull: new PullRef(owner, name, info.number) };
  }

  /**
   * View `id`'s pull request, and the account `as`, which wrote a draft on it, its tab open or
   * closed since: the one it acts as, or one it did, as before its repository's account was switched.
   * Refused for good for any other, as one removed since, whose drafts went with it.
   */
  wrote(id: string, as: string): Written {
    const written = this.#options.written(id, as);
    if (written) return written;
    if (this.#options.view(id)) this.#writing(id);
    throw new IpcError('refused', `This tab doesn’t act as ${as}.`);
  }

  /**
   * {@link Writer.wrote}, as the view writes the draft at `place`: refused where another view has
   * written it since this one closed.
   */
  #writes(id: string, as: string, place: DraftPlaceRow): Written {
    const written = this.wrote(id, as);
    if (this.#options.drafts.writes(written.login, written.pull, place, id)) return written;
    throw new IpcError('refused', 'It was written in another tab since.');
  }

  /** {@link Writer.#targetOf}, or the refusal of a view that can't write. */
  #writing(id: string): Target {
    const info = this.#options.view(id);
    if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
    const target = this.#targetOf(id);
    if (!target) throw new IpcError('refused', 'Sign in to comment.');
    return target;
  }

  #key({ login, pull }: Target, place: DraftPlaceRow): string {
    return `${login.toLowerCase()}|${pull.key}|${placeJson(place)}`;
  }

  #row(target: Target, kept: Kept): DraftRow {
    const ahead = this.#ahead.get(target.login.toLowerCase());
    return {
      place: kept.place,
      text: kept.text,
      savedAt: Math.max(0, Math.round(kept.savedAt)),
      restored: kept.restored,
      sending: this.#standing(this.#key(target, kept.place), kept) ?? null,
      sent: kept.sent,
      sentAt:
        kept.sent === null || kept.sentAt === null || ahead === undefined
          ? null
          : Math.max(0, Math.round(kept.sentAt + ahead)),
      base: kept.base,
      home: kept.home,
    };
  }

  /**
   * Tells every view of `target`'s account on its pull request what its drafts are now, and which of
   * them just `moved` to where their lines are.
   */
  #changed(target: Target, moved?: readonly DraftMove[]): void {
    for (const id of this.#views) {
      const other = this.#targetOf(id);
      if (other && sameLogin(other.login, target.login) && other.pull.equals(target.pull)) {
        this.#publish(id, moved);
      }
    }
  }

  /**
   * Reads how far GitHub's clock is ahead of this computer's for account `login`, as its client
   * last heard it, and tells its views' drafts again once it's known. With no answer yet to go by,
   * as just after Lo starts, it reads it again after its poller's next read.
   */
  #readAhead(login: string): void {
    const key = login.toLowerCase();
    if (this.#readingAhead.has(key) || this.#stopped) return;
    this.#readingAhead.add(key);
    const read = async (): Promise<void> => {
      const poller = await this.#options.poller(login);
      const ahead = await this.#aheadNow(login, poller);
      if (ahead !== undefined) {
        this.#readingAhead.delete(key);
        this.#knowAhead(login, ahead);
        return;
      }
      const stop = poller.onEvent((event: PollEvent) => {
        if (event.kind !== 'read') return;
        stop();
        this.#readingAhead.delete(key);
        this.#readAhead(login);
      });
    };
    read().catch((error: unknown) => {
      this.#readingAhead.delete(key);
      this.#options.log(`reading GitHub's clock: ${describe(error)}`);
    });
  }

  /**
   * How far GitHub's clock is ahead of this computer's for account `login` now, as its client last
   * heard it: from the client itself where Lo can, else through `poller`, after what's in flight.
   */
  #aheadNow(login: string, poller: WriterPoller): Promise<number | undefined> {
    const { ahead } = this.#options;
    if (ahead) return ahead(login);
    return poller.readOnce(
      (client) => Promise.resolve(client.githubAhead()),
      undefined,
      'foreground',
    );
  }

  /**
   * GitHub's clock is `ahead` of this computer's for account `login`: its views' drafts marked sent
   * are told again, by it, where it says something new. `Date` is to the second, so a change
   * within one says nothing.
   */
  #knowAhead(login: string, ahead: number): void {
    const key = login.toLowerCase();
    const was = this.#ahead.get(key);
    if (was !== undefined && Math.abs(was - ahead) < 1000) return;
    this.#ahead.set(key, ahead);
    for (const id of this.#views) {
      const target = this.#targetOf(id);
      if (!target || !sameLogin(target.login, login)) continue;
      if (this.#options.drafts.of(target.login, target.pull).some(sentOnPull)) this.#publish(id);
    }
  }

  #publish(id: string, moved: readonly Omit<AccountMove, 'account'>[] = []): void {
    if (this.#stopped) return;
    try {
      this.#options.publish({
        ...this.draftsOf(id),
        ...(moved.length === 0 ? {} : { moved: [...moved] }),
      });
    } catch (error) {
      this.#options.log(`sending the drafts: ${describe(error)}`);
    }
  }
}
