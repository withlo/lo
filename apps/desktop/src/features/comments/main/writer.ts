// Writing comments, in main: each view's drafts, as the window hands over what the reader types,
// and sending one, which only the reader does. `@lo/review`'s pending review plans each write from
// your pending review as the account's poller has it, and the poller sends it. One write to a pull
// request goes at a time: a second waits for the first's answer, which says what your pending
// review is by then, since two comments planned from one read would each start a review, and GitHub
// refuses the second. After an answer that doesn't say, it's read again first. Refused because your
// review was started or submitted elsewhere since, a comment is planned once more from it as it is
// now. A draft stays until GitHub takes its comment, and is marked with the text sent, and when,
// while it's sent: when GitHub's answer is lost, the mark stays, a restart included, and it's
// settled by the first read that holds it, by GitHub's clock: found, the draft goes. Once a while
// has passed since it was sent, Lo reads the threads afresh to look for it, and where one read long
// enough after the answer was lost doesn't have it, the reader is told, and may send it again. Until
// then it can't be sent again. Text that changed since it was sent is never dropped. Nothing GitHub
// may have taken is ever sent again.
//
// Replies go as comments do. Editing your comment, resolving or unresolving a thread and deleting
// your comment take their turn among the pull request's writes too. An edit is kept as a draft with
// the text it started from, and goes only while a read of the comment, made as it's sent, finds
// GitHub's text still that one, so it never overwrites an edit made elsewhere since. A delete goes
// only while such a read finds the comment as the question showed it. Your comments on the pull
// request itself are edited and deleted the same way, read from its timeline afresh. Each whose
// answer is lost is settled the same way as a comment, and never sent again by itself. A comment on
// the pull request itself, in its conversation, takes its turn the same way and posts at once,
// joining no review; one whose answer was lost is looked for in the timeline read afresh, only its
// newest page where Lo keeps it. What's asked of a thread, or to delete, is kept from the press until
// whoever pressed it hears how it ended (`./pressed.ts`): a page that has gone, as Lo quits, hears
// nothing, so another says it, once a Lo started again has looked on GitHub whether it's done.
// Nothing here calls Electron.

import {
  type Cached,
  GithubError,
  PENDING_REVIEW,
  pendingReview,
  type PendingReviewRead,
  type PollEvent,
  type Poller,
  type PullAt,
  pullAt,
  PullRef,
  type PullRequestTimeline,
  type ReadKind,
  type ReadMark,
  REVIEW_THREADS,
  type ReviewThreadList,
  type ReviewWrite,
  type ReviewWriteRefusal,
  type SendHooks,
  type Sent,
  type CommentId,
  describeReviewRefusal,
  type GithubClient,
  reviewThreads,
  TIMELINE,
  tookOf,
  type WrittenNow,
  writtenNow,
} from '@lo/github';
import {
  afterLostEdit,
  beforeEdit,
  type CommentNow,
  type NewComment,
  type ReviewRefusal,
  sameCommentText,
  sendsComment,
  type YourReview,
  yourReview,
} from '@lo/review';

import { IpcError } from '../../../ipc/contract.ts';
import type { Page } from '../../../main/pages.ts';
import type { PullTabInfo, Written } from '../../tab/service.ts';
import {
  actKey,
  type ActOutcome,
  type ActRefusal,
  type ActRow,
  type ActsView,
  type Change,
  type DeleteAsked,
  type DraftHomeRow,
  type DraftPlaceRow,
  type DraftRow,
  type DraftsView,
  type EditPlaceRow,
  type GoesIn,
  type JoinedView,
  type Numbered,
  type OldSide,
  onOldSide,
  type SendOutcome,
  type SendRefusal,
  type Sending,
  isGoing,
  sentId,
  type ThreadCommentRow,
  type ThreadPlaceRow,
  type ThreadRow,
  type UnsaidAct,
  type UnsaidComment,
  type Unsettled,
} from '../contract.ts';
import { CATCHES_UP, LOOKS } from '../../review/contract.ts';
import type { GoesWith, NotWith } from '../service.ts';
import { actRefusal, changeRefused, inThread, readComment, sinceAsked } from './acting.ts';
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
  homeOn,
  type Kept,
  placeJson,
  rowPlace,
  type SavedWith,
} from './drafts.ts';
import { type Destination, type Landing, sameOldSide } from './landing.ts';
import type { PressedStore } from './pressed.ts';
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
  | 'took'
>;

export interface WriterOptions {
  /** The poller of each account, as the accounts feature provides it. */
  readonly poller: (login: string) => Promise<WriterPoller>;
  /** What main has of a view now, or nothing once it's closed. */
  readonly view: (id: string) => PullTabInfo | undefined;
  /** What a draft typed as `login` in a view, open or closed since, is kept by. */
  readonly written: (id: string, login: string) => Written | undefined;
  readonly drafts: DraftStore;
  /** What Lo keeps of each change to a thread, or delete, until a window has heard how it ended. */
  readonly pressed: PressedStore;
  readonly publish: (view: DraftsView) => void;
  /** Tells a view how the changes asked of its pull request stand. */
  readonly publishActs?: (view: ActsView) => void;
  /** Says a change ended with nobody there to hear how, for a window to ask ({@link Writer.unsaidActs}). */
  readonly undone?: () => void;
  /**
   * Tells a view that a comment sent to post at once, whose answer was lost, was found in your
   * pending review, as its answer would have said.
   */
  readonly publishJoined?: (view: JoinedView) => void;
  /**
   * Hears that Lo has learned what became of a comment sent to `pull` as `login`, or enough to tell
   * it: what's shown of the threads and your pending review may not name its send yet
   * ({@link Writer.named}, {@link Writer.taken}).
   */
  readonly found?: (login: string, pull: PullRef) => void;
  /** Whether a new thread goes on the lines it was written on, as {@link Landing} tells. */
  readonly landing?: Pick<Landing, 'oldSide' | 'asWritten' | 'same' | 'renumbered'>;
  /**
   * Starts a view's diff where GitHub has it start, where it's held where Lo saved it did for the
   * reader to go on writing: what's sent goes on its line as GitHub numbers them.
   */
  readonly takeStart?: (id: string) => void;
  readonly log: (line: string) => void;
  readonly now?: () => number;
  /** How long after sending a comment whose answer was lost Lo waits before it looks for it. */
  readonly settleAfter?: number;
  /** How long after a write's answer was lost only a read made then says it didn't go. */
  readonly catchesUp?: number | undefined;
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

/** How long after a comment is posted a read of GitHub's may not have it yet. */
const JUST_POSTED = 10_000;

/** How long Lo waits to look again for a comment just posted, and how many times it does. */
const LOOK_AGAIN = 1_000;
const LOOKS_AGAIN = 2;

/** How long Lo waits for your pending review to be read again before it plans a write. */
export const READ_WAIT = 120_000;

/** How long after a comment went Lo may still hear that its base branch changed as it did. */
const BASE_HEARD = 60_000;

/** How long Lo waits to look again for a comment when it couldn't read the threads. */
export const RETRY_AFTER = 30_000;

/**
 * How much earlier than it was sent, by GitHub's clock, GitHub may say a comment was made: its
 * times, and the `Date` its clock is read from, are to the second, and the answer took a while.
 */
export const CLOCK_SLACK = 5_000;

/** How many of the sends GitHub took a view's pending review names, at most: the newest. */
const SENDS_NAMED = 100;

/** A view's account and pull request, as it writes. */
interface Target {
  readonly login: string;
  readonly pull: PullRef;
}

/** What a draft is saved with, besides what's kept of it: {@link Writer.save}. */
interface SavedAs extends SavedWith {
  readonly lost?: GoesIn | undefined;
  readonly heard?: number | undefined;
}

/**
 * A comment in a thread sent and not answered for, its answer on its way or lost: what tells it in
 * a read of the threads, and which it is once one held it.
 */
interface Unanswered {
  readonly target: Target;
  readonly place: DraftPlaceRow;
  readonly text: string;
  /** When it was sent, by this computer's clock. */
  readonly at: number;
  /** Whether its answer was lost: only a read says which it is from then on. */
  readonly lost: boolean;
  found?: ThreadCommentRow | undefined;
}

/**
 * A write's turn on a pull request, which {@link Writer.inTurn} hands it: the account and pull
 * request, the account's poller, and your pending review as the last write's answer left it.
 */
export interface Turn extends Target {
  readonly poller: WriterPoller;
  /** Your pending review, or nothing when it couldn't be read. */
  readonly review: PendingReviewRead | undefined;
  /** The comments Lo has added to it since Lo started, by node ID: what drew each until then. */
  readonly made: ReadonlyMap<string, string>;
  /**
   * Sends `write` with the poller, so the next write in turn plans from what its answer left. `going`
   * is called right before it goes, and nothing's sent where it throws.
   */
  send(write: ReviewWrite, going?: () => void): Promise<Sent | ReviewWriteRefusal>;
}

/** What a review pressed goes with, of what GitHub hadn't answered for by then. */
interface ReviewPressed {
  /** The comments it shows, by their IDs. */
  readonly shown: ReadonlySet<string>;
  /** What GitHub still hasn't, by the keys of the drafts, and of the deletes. */
  readonly left: Map<string, GoingWith>;
  /** What keeps it from going as it was pressed, by the comment. */
  readonly not: Map<string, NotWith>;
  /** What of each comment GitHub hadn't answered for, but for one that's itself. */
  readonly changes: Map<string, Unsettled>;
  readonly heard: (now: GoesWith) => void;
}

/** What a review pressed waits for: a comment on its way, an edit or a delete, and the comment. */
interface GoingWith {
  readonly what: Unsettled;
  readonly comment: string;
}

/** What each that didn't go keeps a review from going for. */
const NOT_GONE = {
  comment: 'unsent',
  edit: 'unsaved',
  delete: 'undeleted',
} as const satisfies Record<GoingWith['what'], NotWith>;

/** Where a draft on its way is sent from, which its line may leave meanwhile, and its sending's key. */
interface Going<P extends DraftPlaceRow = DraftPlaceRow> {
  key: string;
  place: P;
}

/** A draft Lo looks for the lines of: where it was as it began, and what they were numbered in. */
interface Looked {
  readonly from: ThreadPlaceRow;
  readonly old: OldSide | null;
}

/** A resolve, an unresolve or a delete, as it's asked. */
type ActAsked = Pick<ActRow, 'thread' | 'comment' | 'change'>;

/** Why a change pressed right before Lo quit didn't go. */
const QUITTING: ActRefusal = { kind: 'quit' };

/** Why a change didn't go, where Lo couldn't note first that it was about to. */
const NOT_NOTED: ActRefusal = { kind: 'github', message: 'The database couldn’t be written to.' };

/** Why a change didn't go whose account was removed while it waited. */
const REMOVED: ActRefusal = { kind: 'github', message: 'The account was removed.' };

/** How long Lo reads GitHub before it says what an earlier run of it never sent, at most. */
const FIRST_LOOK = 10_000;

/** How a comment, an edit or a delete stands that GitHub hasn't answered for, as far as Lo knows. */
const UNSETTLED: ReadonlySet<string | undefined> = new Set<Sending & ActRow['stands']>([
  'waiting',
  'sending',
  'checking',
]);

/**
 * How what a review pressed goes with is over: it's as asked, or nothing's left of it (`settled`); it
 * didn't go (`notGone`); or nobody can say whether it did (`unconfirmed`).
 */
type Over = 'settled' | 'notGone' | 'unconfirmed';

/** Whether a change asked, as it stands, is over: neither on its way nor looked for. */
function isOver({ stands }: ActRow): boolean {
  return stands === 'notDone' || stands === 'notShown' || stands === 'unknown';
}

/** Whether `act`, as an earlier run kept it, sent at `sentAt` if it was, may be on GitHub. */
function mayHaveGone({ stands }: ActRow, sentAt: number | null): boolean {
  return sentAt !== null || stands === 'unknown' || stands === 'notShown';
}

/** The ID of what `asked` changes: a comment to delete, or a thread. */
function changedBy({ thread, comment }: ActAsked): string {
  return comment ?? thread ?? '';
}

/**
 * Whether `now`, what GitHub has of what `asked` changes, shows it as asked. A comment to delete is
 * gone, and a thread that's gone has nothing left to resolve. Nothing where GitHub didn't say.
 */
function shows(now: WrittenNow | undefined, { change }: ActAsked): boolean | undefined {
  if (now?.kind !== 'thread') return now && now.kind === 'gone';
  return now.fields.isResolved === (change === 'resolve');
}

/** What an account's writes to a pull request are known by. */
function keyOf({ login, pull }: Target): string {
  return `${login.toLowerCase()}|${pull.key}`;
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
 * The comments in `threads` that could be the one `login` sent as `sent` at `place`, at `sentAt`: in
 * a thread on its file and lines, or on the file as it is, or the thread replied to, `login`'s own
 * whose text is the same, made no earlier than it was sent, give or take {@link CLOCK_SLACK}, and
 * none of `taken`, which other sends made.
 */
function commentsLike(
  threads: readonly ThreadRow[],
  login: string,
  place: DraftPlaceRow,
  sent: string,
  sentAt: number,
  taken?: ReadonlySet<string>,
): ThreadCommentRow[] {
  return threads
    .filter((thread) => threadOn(thread, place))
    .flatMap(({ comments }) =>
      comments.filter(
        (comment) =>
          sameLogin(comment.author, login) &&
          !taken?.has(comment.id) &&
          Date.parse(comment.createdAt) >= sentAt - CLOCK_SLACK &&
          sameCommentText(comment.body, sent),
      ),
    );
}

/** Whether `threads` hold one `login` sent as `sent` at `place`, as {@link commentsLike}. */
export function holdsComment(
  threads: readonly ThreadRow[],
  login: string,
  place: DraftPlaceRow,
  sent: string,
  sentAt: number,
): boolean {
  return commentsLike(threads, login, place, sent, sentAt).length > 0;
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
 * Throws where `login` can no longer see `pull`, saying so: GitHub then answers for all that's in it
 * as if it were deleted.
 */
async function stillSees(client: GithubClient, pull: PullRef, login: string): Promise<void> {
  try {
    await pullAt(client, pull);
  } catch (error) {
    if (!(error instanceof GithubError) || error.detail.kind !== 'notFound') throw error;
    const message = `${login} can no longer see this pull request.`;
    throw new GithubError({ kind: 'notFound', message });
  }
}

/**
 * GitHub's answer to `write`, to `target`'s pull request. Where it says that what the write names is
 * gone, the pull request is read first: this throws if the account can no longer see it
 * ({@link stillSees}).
 */
async function answerTo<T>(
  poller: WriterPoller,
  { login, pull }: Target,
  write: Promise<T>,
): Promise<T> {
  const answer = await write;
  const isGone =
    typeof answer === 'object' &&
    answer !== null &&
    'refusal' in answer &&
    answer.refusal === 'gone';
  if (isGone) await poller.readOnce((client) => stillSees(client, pull, login));
  return answer;
}

/**
 * The comment `comment` of `login`'s as GitHub has it now, in the thread `thread` or on the pull
 * request itself: nothing once it's gone. Throws where `login` can no longer see the pull request
 * ({@link stillSees}).
 */
async function readYours(
  client: GithubClient,
  pull: PullRef,
  thread: string | null,
  comment: string,
  login: string,
): Promise<CommentNow | undefined> {
  // The timeline is the pull request's own: read, it's there to see.
  if (thread === null) return readPullComment(client, pull, comment, login);
  const now = await readComment(client, thread, comment);
  if (!now) await stillSees(client, pull, login);
  return now;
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
  /** The views whose drafts moved but for one on its way, which stays until its send has ended. */
  readonly #passed = new Set<string>();
  /** The last write to each pull request, by its key, which the next one waits for. */
  readonly #lastWrite = new Map<string, Promise<unknown>>();
  /**
   * The pull requests, by account, whose last write's answer didn't say what your pending review is
   * now, as a lost one: it's read again before the next is planned.
   */
  readonly #unsure = new Set<string>();
  /**
   * The comments GitHub answered it took since Lo started, by node ID: a review submitted after says
   * which Lo knew of, and one sent whose answer was lost is none of them, however alike.
   */
  readonly #added = new Set<string>();
  /** The send of each draft on its way, or looked for, by its account, pull request and place. */
  readonly #sends = new Map<string, string>();
  /**
   * The sends that made comments since Lo started, by the comments' node IDs, in the order GitHub
   * took them: what each view names its comments' sends by.
   */
  readonly #made = new Map<string, string>();
  /**
   * The comments GitHub put on a newer push whose delete may have been done or not, by their drafts'
   * keys, until each is settled.
   */
  readonly #maybeGone = new Map<string, { thread: string; comment: string }>();
  /**
   * When the answer to each write Lo looks for was lost, by its draft's key, or its act's: by
   * `performance.now()`, which nobody can set, and which may stand still while the computer sleeps, so
   * Lo looks for longer.
   */
  readonly #lostAt = new Map<string, number>();
  /**
   * What was sent of the last draft discarded, by its key, where nobody could tell whether it posted:
   * once it's back, as "Undo" brings it, Lo looks for that again.
   */
  #letGo: { readonly key: string; readonly sent: string; readonly sentAt: number } | undefined;
  /** The comments in threads not answered for, by their drafts' keys, until each is settled. */
  readonly #unanswered = new Map<string, Unanswered>();
  /** What each review pressed that hasn't left yet goes with ({@link Writer.goesWith}). */
  readonly #reviews = new Set<ReviewPressed>();
  /**
   * The comments of your pending review whose delete was asked since Lo started, by node ID: one still
   * there goes with a review only where the reader saw it was.
   */
  readonly #unwanted = new Set<string>();
  /**
   * The comments just sent on removed lines, by their sends: from which view, where, by which base,
   * and when. Not every answer of GitHub's names a comment's thread.
   */
  readonly #byBase = new Map<
    string,
    { target: Target; id: string; place: ThreadPlaceRow; base: string; at: number }
  >();
  /** The sends of those whose base branch changed as they went, so they may be on other lines. */
  readonly #baseMoved = new Set<string>();
  /** The waits before looking for comments whose answers were lost. */
  readonly #looking = new Set<ReturnType<typeof setTimeout>>();
  /**
   * How each resolve, unresolve or delete asked stands, by its account, pull request and thread,
   * one a thread at a time: kept until it's done, or another is asked of the thread.
   */
  readonly #acts = new Map<string, { target: Target; row: ActRow }>();
  /** Those of them that ended with nobody there to hear how, until a window has said it. */
  readonly #unsaidActs = new Set<string>();
  /** Those an earlier run kept that were never sent, by the same key, while GitHub's read first. */
  readonly #unread = new Set<string>();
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
   * was lost, is looked for once the wait after it was sent has passed, whatever's on screen. So is
   * a change to a thread, or a delete, sent then. One that never was didn't go, for a window to say,
   * unless GitHub shows it done by now.
   */
  constructor(options: WriterOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    for (const { account, pull, kept } of options.drafts.marked()) {
      if (kept.sent === null) continue;
      const target = { login: account, pull };
      const { place, sent, sentAt } = kept;
      this.#lost(target, this.#key(target, place), place, sent, sentAt, { afresh: true });
    }
    const unsent: { target: Target; act: ActRow }[] = [];
    for (const { login, pull, act, sentAt } of options.pressed.list()) {
      const { thread, comment, change, stands } = act;
      const target = { login, pull };
      const asked = { thread, comment, change };
      if (mayHaveGone(act, sentAt)) {
        this.#actLost(target, asked, { sentAt: sentAt ?? 0, earlier: true });
      } else {
        const quit = { ...asked, stands: 'notDone' as const, refusal: QUITTING };
        unsent.push({ target, act: stands === 'notDone' ? act : quit });
        this.#unread.add(this.#actKey(target, actKey(act)));
      }
    }
    for (const theirs of Map.groupBy(unsent, ({ target }) => keyOf(target)).values()) {
      const [first] = theirs;
      if (!first) continue;
      const acts = theirs.map(({ act }) => act);
      this.#leaveUndone(first.target, acts).catch((error: unknown) => {
        options.log(`looking at changes never sent: ${describe(error)}`);
      });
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
    if (info.base !== undefined && !info.provisional) void this.#baseHeard(id, info.base);
  }

  /**
   * GitHub has view `id`'s pull request on its base branch's commit `base`. A comment on a removed
   * line that's on its way, or just went, is numbered by the one Lo had heard of, and GitHub may have
   * put it on that line by this one: where it isn't the same line, or Lo can't tell, its thread says
   * so.
   */
  async #baseHeard(id: string, base: string): Promise<void> {
    for (const [send, sent] of this.#byBase) {
      const late = this.#now() - sent.at > BASE_HEARD;
      if (!late && (sent.id !== id || sent.base === base)) continue;
      this.#byBase.delete(send);
      if (late) continue;
      const { target, place } = sent;
      const old = { at: null, base: sent.base };
      const now = await this.#numbered(id, place, old, { at: null, base });
      if (typeof now === 'object' && placeJson(now) === placeJson(place)) continue;
      this.#baseMoved.add(send);
      this.#options.found?.(target.login, target.pull);
    }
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
    this.#renameActs(from, to);
  }

  /**
   * Has the changes asked on pull request `from` stand on `to`, as GitHub names its repository now,
   * so its cards say them: one on its way once it's over. One asked there by the new name stays.
   */
  #renameActs(from: PullRef, to: PullRef): void {
    const over = [...this.#acts].filter(
      ([, { target, row }]) => target.pull.key === from.key && isOver(row),
    );
    if (over.length === 0) return;
    for (const [key, { target, row }] of over) {
      const { login } = target;
      const now = { login, pull: to };
      const node = actKey(row);
      const moved = this.#actKey(now, node);
      const isUnsaid = this.#unsaidActs.delete(key);
      this.#acts.delete(key);
      if (!this.#acts.has(moved)) {
        this.#acts.set(moved, { target: now, row });
        if (isUnsaid) {
          this.#unsaidActs.add(moved);
          this.#keepsActs((pressed) => pressed.keep({ ...now, act: row, sentAt: null }));
        }
      }
      if (isUnsaid) this.#keepsActs((pressed) => pressed.drop(login, from, node));
    }
    for (const id of this.#views) this.#publishActs(id);
  }

  /** The drafts of view `id`'s account on its pull request now. */
  draftsOf(id: string): DraftsView {
    const target = this.#targetOf(id);
    const moves = this.#options.drafts.moves || undefined;
    if (!target) return { id, login: null, drafts: [], moves };
    const { login, pull } = target;
    const drafts = this.#options.drafts.of(login, pull);
    // One on the pull request itself marked sent says when by GitHub's clock, once Lo knows it: the
    // timeline tells GitHub's copy of it by that.
    if (drafts.some(sentOnPull) && !this.#ahead.has(login.toLowerCase())) this.#readAhead(login);
    return { id, login, drafts: drafts.map((kept) => this.#row(target, kept)), moves };
  }

  /**
   * Keeps `text` as the draft at `place` on view `id` of the account that wrote it, `as`, as typed:
   * blank removes it. `home`, when it's given, is the overview's code block its box was written on,
   * or none. `on` is what the window says numbers its lines, on the diff's old side: where the view
   * starts elsewhere by now, it goes to its lines there. `waits` says what the comment goes in, for
   * one pressed to go that waits for a file in it to upload, and `pressed`, for one just pressed, or
   * nothing (`null`), taken back: otherwise that stays as it is. `lost` says what one that's back
   * went in, where nobody could tell whether it posted as it was discarded: Lo looks for it again.
   * `base` is the text its box started from, if anything. `heard` is as for {@link Writer.send}.
   * Refused where another view has written it since this one closed: what's there is newer.
   */
  save(
    id: string,
    as: string,
    place: DraftPlaceRow,
    text: string,
    home?: DraftHomeRow | null,
    on?: Numbered,
    { heard, lost, ...saved }: SavedAs = {},
  ): void {
    const { login, pull } = this.wrote(id, as);
    const { drafts } = this.#options;
    const old = this.#asWritten(id, place, on);
    // It may have gone to a newer push since, or its lines have got other numbers, which the window
    // has yet to hear: it goes on there.
    const from = this.#sinceHeard({ login, pull }, place, heard);
    const at = text.trim() === '' ? from : drafts.whereNow(login, pull, from, old);
    const target = this.#writes(id, as, at);
    const key = this.#key(target, at);
    // What's typed after it didn't post says nothing more of it. Whether one Lo can't tell of
    // posted still stands.
    if (this.#sending.get(key) === 'notPosted') this.#sending.delete(key);
    const kept = at === place ? old : (drafts.get(login, pull, at)?.old ?? null);
    const block =
      home && kept && at !== place && at.kind === 'thread' ? homeOn(home, at, kept) : home;
    const begun = text.trim() !== '' && drafts.get(login, pull, at) === undefined;
    const settled = drafts.get(login, pull, at)?.sent == null;
    const back = settled && lost !== undefined && this.#letGo?.key === key;
    const again = back ? this.#letGo : undefined;
    const goes = again ? { ...saved, pressed: lost } : saved;
    const changed = drafts.save(login, pull, at, text, block, kept, goes);
    if (again) {
      this.#letGo = undefined;
      const { sent, sentAt } = again;
      drafts.markSent(login, pull, at, sent, sentAt);
      this.#lost(target, key, at, sent, sentAt, { afresh: true, stands: 'unknown' });
    } else if (changed) this.#changed(target);
    this.#toItsLines(id, at, kept);
    if (begun) this.#toLatest(id, at);
  }

  /**
   * The comments that waited for a file to upload as the window they were pressed in went, so they
   * didn't go: each once.
   */
  unsaid(): UnsaidComment[] {
    return this.#options.drafts.takeWaiting().map(({ account, pull, place }) => {
      this.#changed({ login: account, pull });
      const { owner, name: repo } = pull.repo;
      return { pull: { kind: 'pull', owner, repo, number: pull.number }, as: account, place };
    });
  }

  /**
   * What the lines of a comment at `place` on the old side are numbered in, as view `id` drew them
   * when they were chosen, by what the window says, `on`.
   */
  #asWritten(id: string, place: DraftPlaceRow, on: Numbered | undefined): OldSide | null {
    if (!onOldSide(place)) return null;
    return this.#options.landing?.asWritten(id, place.commit, on) ?? null;
  }

  /**
   * Has the draft at `place` in view `id`, its old side numbered in `old`, go to its lines as the
   * view numbers them now, where that's otherwise: it was written as the diff started elsewhere.
   */
  #toItsLines(id: string, place: DraftPlaceRow, old: OldSide | null): void {
    if (!onOldSide(place) || !old || old.unsure) return;
    const now = this.#options.landing?.oldSide(id, place.commit);
    if (now && !sameOldSide(now, old)) this.#lookIn(id);
  }

  /**
   * Has the draft just begun at `place` in view `id` go where those written there before it went,
   * where it's on a revision the view shows no more: the window had that one on screen still, as
   * while the push the reader loaded is on its way.
   */
  #toLatest(id: string, place: DraftPlaceRow): void {
    const { landing } = this.#options;
    if (place.kind !== 'thread' || !landing) return;
    if (this.#options.view(id)?.shown === place.commit || landing.oldSide(id, place.commit)) return;
    this.#lookIn(id);
  }

  /** Looks again where view `id`'s drafts go. */
  #lookIn(id: string): void {
    this.#shown.delete(id);
    this.headShown(id).catch((error: unknown) => {
      this.#options.log(`looking where a draft goes: ${describe(error)}`);
    });
  }

  /** What the lines of a comment at `place` on the old side are numbered in, as view `id` shows it. */
  #oldSide(id: string, place: DraftPlaceRow): OldSide | null {
    if (!onOldSide(place)) return null;
    return this.#options.landing?.oldSide(id, place.commit) ?? null;
  }

  /**
   * Where the lines of `place`, on the old side as numbered by `on`, are as view `id` numbers them
   * now, and what does: nothing where they're gone, and as they were where Lo can't tell.
   */
  async numbered(
    id: string,
    place: ThreadPlaceRow,
    on: Numbered,
  ): Promise<{ place: ThreadPlaceRow; old: OldSide } | null> {
    const old = this.#asWritten(id, place, on);
    const now = this.#oldSide(id, place);
    const to = old && now && (await this.#numbered(id, place, old, now));
    if (to === 'gone') return null;
    if (now && to) return { place: to, old: now };
    return { place, old: old ?? { at: null, base: null } };
  }

  /**
   * Runs `send`, of the text at `place` on view `id` written as `as`, its lines on the old side
   * numbered as `on` says, and keeps it as `as`'s draft, which `goes` in the review or alone, where
   * it's refused before it began: once the view acts as another account, or its tab has closed.
   * `heard` is as for {@link Writer.send}.
   */
  async keeping<T>(
    id: string,
    as: string,
    place: DraftPlaceRow,
    text: string,
    goes: GoesIn,
    send: () => Promise<T>,
    { on, heard }: { on?: Numbered | undefined; heard?: number | undefined } = {},
  ): Promise<T> {
    try {
      return await send();
    } catch (error) {
      if (error instanceof IpcError && (error.code === 'account' || error.code === 'missing')) {
        this.save(id, as, place, text, undefined, on, { pressed: goes, heard });
      }
      throw error;
    }
  }

  /**
   * Removes the draft at `place` on view `id` of the account that wrote it, `as`, as "Discard" does:
   * whatever Lo was looking for of it on GitHub, it stops, until it's back ({@link Writer.save}).
   * `heard` is how many of the drafts' moves the window had heard of as it was discarded: it's gone
   * from where they put it since.
   */
  discard(id: string, as: string, place: DraftPlaceRow, heard?: number): void {
    const at = this.#sinceHeard(this.wrote(id, as), place, heard);
    const target = this.#writes(id, as, at);
    const key = this.#key(target, at);
    const had = this.#sending.delete(key);
    this.#forgetSend(target, key);
    const was = this.#options.drafts.take(target.login, target.pull, at);
    if (was || had) this.#changed(target);
    const { sent = null, sentAt } = was ?? {};
    this.#letGo = sent === null ? undefined : { key, sent, sentAt: sentAt ?? this.#now() };
    this.#tellReviews(key, 'notGone');
  }

  /** Where `target`'s draft at `place` is by now, by a window that had `heard` of so many moves. */
  #sinceHeard({ login, pull }: Target, place: DraftPlaceRow, heard?: number): DraftPlaceRow {
    return heard === undefined ? place : this.#options.drafts.followed(login, pull, place, heard);
  }

  /**
   * Sends `text` as the comment at `place` on view `id`, into your pending review or posted now,
   * once the last write to its pull request has its answer. The text is kept as the draft until
   * GitHub takes it. `heard` is how many of the drafts' moves the window had heard of as it was
   * pressed: one whose draft has gone from `pressed` since is sent from where it is, as `pressed`
   * names other lines now. `on` is what the window says numbers its lines, on the diff's old side:
   * it goes only where GitHub has the same ones, as numbered there or as the view numbers them now.
   * `goes` is what it goes in, as the window has it, and `send` names the send, for
   * {@link Writer.named}.
   */
  send(
    id: string,
    pressed: DraftPlaceRow,
    text: string,
    how: 'review' | 'now',
    {
      heard = 0,
      on,
      goes = how === 'review' ? 'review' : 'alone',
      send = crypto.randomUUID(),
    }: {
      heard?: number | undefined;
      on?: Numbered | undefined;
      goes?: GoesIn;
      send?: string;
    } = {},
  ): Promise<SendOutcome> {
    const info = this.#options.view(id);
    if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
    if (pressed.kind === 'edit') throw new IpcError('refused', 'An edit is sent with `edit`.');
    if (info.run) return Promise.resolve({ kind: 'refused', refusal: { kind: 'run' } });
    const target = this.#targetOf(id);
    if (!target) return Promise.resolve({ kind: 'refused', refusal: { kind: 'signIn' } });
    const place = this.#options.drafts.followed(target.login, target.pull, pressed, heard);
    const key = this.#key(target, place);
    const kept = this.#options.drafts.get(target.login, target.pull, place);
    const stands = this.#standing(key, kept);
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
    const old = place === pressed ? this.#asWritten(id, place, on) : (kept?.old ?? null);
    this.#options.drafts.save(target.login, target.pull, place, text, undefined, old, {
      pressed: goes,
    });
    const pull = target.pull.key;
    this.#sends.set(key, send);
    this.#sending.set(key, this.#lastWrite.has(pull) ? 'waiting' : 'sending');
    this.#changed(target);
    if (onOldSide(place)) this.#options.takeStart?.(id);
    this.#toItsLines(id, place, old);
    // Its tab may close before its turn comes, and the poller lets go of the pull request then.
    const known = this.#detailsOf(target).catch((): undefined => undefined);
    const going: Going = { key, place };
    return this.#inTurn(pull, () =>
      this.#send(id, target, going, text, how, known).catch((error: unknown): SendOutcome => {
        this.#options.log(`sending a comment: ${describe(error)}`);
        // It didn't post: what may have came back as lost, and what did, as sent.
        this.#unsent(target, going.key, going.place);
        return { kind: 'refused', refusal: { kind: 'github', message: describe(error) } };
      }),
    );
  }

  /**
   * The draft `going` from view `id` goes to its line as the view numbers it now, where that's
   * otherwise than as it was written, as {@link Writer.headShown} has the others do: where it goes
   * from then on, if it did.
   */
  async #toItsLine(
    id: string,
    target: Target,
    going: Going,
  ): Promise<Going<ThreadPlaceRow> | undefined> {
    const { login, pull } = target;
    const { place } = going;
    const now = this.#oldSide(id, place);
    const old = this.#options.drafts.get(login, pull, place)?.old ?? null;
    if (place.kind !== 'thread' || !now || now.unsure || sameOldSide(old, now)) return undefined;
    const to = await this.#numbered(id, place, old, now);
    if (typeof to !== 'object') return undefined;
    const [moved] = this.#options.drafts.renumber(login, pull, [{ from: place, to }], now, id);
    if (!moved) return undefined;
    this.#goWith(target, [moved]);
    const there = { key: this.#key(target, moved.to), place: moved.to };
    Object.assign(going, there);
    this.#changed(target, [moved]);
    return there;
  }

  /** What `target`'s account last read of its pull request, while a tab shows it. */
  async #detailsOf({ login, pull }: Target): Promise<PullAt | undefined> {
    return (await this.#options.poller(login)).pullRequest(pull)?.details;
  }

  /**
   * What GitHub has `pull` at, as view `id` last heard, which the poller's details may be behind:
   * nothing before Lo has read them, or while the view goes by what Lo saved.
   */
  #heardAt(id: string, poller: WriterPoller, pull: PullRef): PullAt | undefined {
    const info = this.#options.view(id);
    const details = poller.pullRequest(pull)?.details;
    if (!details || info?.saved || info?.provisional) return undefined;
    const { latest, base } = info ?? {};
    if (latest === undefined || base === undefined) return details;
    return { id: details.id, headRefOid: latest, baseRefOid: base };
  }

  /**
   * What GitHub has `pull` at, for a comment from view `id` in its turn: {@link Writer.#heardAt}, or,
   * once its tab has closed, `known`, as it was pressed; or else read now, once. The press has gone:
   * it waits for that rather than be refused.
   */
  async #at(
    id: string,
    poller: WriterPoller,
    pull: PullRef,
    known: Promise<PullAt | undefined>,
  ): Promise<PullAt> {
    return (
      this.#heardAt(id, poller, pull) ??
      (this.#options.view(id) ? undefined : await known) ??
      // The poller may have read it by the time this one's turn comes.
      poller.readOnce(
        async (client) => this.#heardAt(id, poller, pull) ?? (await pullAt(client, pull)),
        undefined,
        'foreground',
      )
    );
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
   * it, isn't yours or GitHub doesn't let you edit. A draft there already stays as it is. What the
   * reader has typed in it meanwhile is its text.
   */
  async editing(id: string, place: EditPlaceRow, base: string): Promise<ActOutcome> {
    const target = this.#actTarget(id);
    if ('kind' in target) return target;
    const { login, pull } = target;
    const { drafts } = this.#options;
    const fresh = drafts.get(login, pull, place) === undefined;
    const poller = await this.#options.poller(login);
    const comment = heldComment(poller, pull, place.thread, place.comment);
    const refusal = comment && changeRefused(comment, login, 'edit');
    if (refusal) return { kind: 'refused', refusal };
    if (drafts.startEdit(login, pull, place, base, fresh)) this.#changed(target);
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
    this.#lost(target, key, place, kept.sent, kept.sentAt, { afresh: true });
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
    this.#options.drafts.save(login, pull, place, text, undefined, null, { pressed: 'alone' });
    this.#sending.set(key, this.#lastWrite.has(pull.key) ? 'waiting' : 'sending');
    this.#changed(target);
    this.#askedSince(place.comment, 'changed');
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
   * is already, and one GitHub doesn't let you change is refused. `page` is where it was pressed.
   */
  resolve(id: string, thread: string, resolved: boolean, page?: Page): Promise<ActOutcome> {
    const change: Change = resolved ? 'resolve' : 'unresolve';
    return this.#act(id, { thread, comment: null, change }, page, async (target, poller) => {
      const { pull } = target;
      const row = threadsOf(poller, pull)?.get(thread);
      if (row?.resolved === resolved) return { kind: 'done' };
      if (row && !(resolved ? row.viewerCanResolve : row.viewerCanUnresolve)) {
        return { kind: 'refused', refusal: { kind: 'cantResolve', resolved } };
      }
      return () => answerTo(poller, target, poller.resolveThread(pull, thread, resolved));
    });
  }

  /**
   * Deletes your comment `comment` in the thread `thread` on view `id`, or, with no thread, on its
   * pull request itself, once the last write to its pull request has its answer, and only if a read
   * of it made then finds it as the question showed it, `asked`. One that's gone already is done.
   * `page` is where it was pressed.
   */
  remove(
    id: string,
    thread: string | null,
    comment: string,
    asked: DeleteAsked,
    page?: Page,
  ): Promise<ActOutcome> {
    if (asked.pending) this.#unwanted.add(comment);
    return this.#act(id, { thread, comment, change: 'delete' }, page, async (target, poller) => {
      const { login, pull } = target;
      const held = heldComment(poller, pull, thread, comment);
      const refused = held && changeRefused(held, login, 'delete');
      if (refused) return { kind: 'refused', refusal: refused };
      const now = await this.#yours(poller, target, thread, comment);
      if (!now) {
        // Deleted already, as from github.com: it's as asked, and the reads say so from here on.
        poller.took(pull, tookOf({ deleted: [comment] }));
        readAgain(poller, pull, thread);
        // Your pending review may have gone with it.
        if (asked.pending) {
          this.#unsure.add(keyOf(target));
          poller.readAfresh(pull, PENDING_REVIEW);
        }
        return { kind: 'done' };
      }
      if (now.state === 'PENDING') this.#unwanted.add(comment);
      else this.#unwanted.delete(comment);
      if (!now.viewerDidAuthor) {
        return { kind: 'refused', refusal: { kind: 'theirs', author: now.author ?? null } };
      }
      if (!now.viewerCanDelete) {
        return { kind: 'refused', refusal: { kind: 'notAllowed', reasons: now.cannotUpdate } };
      }
      // A comment on the pull request itself is in no review and no thread: only its text counts.
      const edited = sameCommentText(asked.body, now.body) ? undefined : 'changed';
      const since = thread === null ? edited : sinceAsked(asked, now);
      if (since) {
        // What the question showed may be older than GitHub's: the card is brought up to date.
        readAgain(poller, pull, thread);
        return { kind: 'refused', refusal: { kind: since } };
      }
      return async () => {
        try {
          const answer = await poller.deleteComment(pull, commentId(thread, comment));
          if (answer?.refusal !== 'gone') return answer;
          // Deleted elsewhere since that read, it's as asked.
          const left = await this.#yours(poller, target, thread, comment);
          return left === undefined ? undefined : answer;
        } finally {
          // It changes your pending review, perhaps to none.
          if (now.state === 'PENDING') this.#unsure.add(keyOf(target));
        }
      };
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
   * The changes that didn't go, or that Lo can't tell of, with nobody there to hear it, that no
   * window has said ({@link Writer.saidAct}): the page that asks hears first how each view's changes
   * stand.
   */
  unsaidActs(): UnsaidAct[] {
    for (const id of this.#views) this.#publishActs(id);
    const ended = [...this.#unsaidActs].flatMap((key) => this.#acts.get(key) ?? []);
    return ended.map(({ target, row }): UnsaidAct => {
      const { login, pull } = target;
      const { owner, name: repo } = pull.repo;
      const [view = null] = this.#viewsOf(target);
      return {
        pull: { kind: 'pull', owner, repo, number: pull.number },
        as: login,
        view,
        act: row,
      };
    });
  }

  /** A window says how the change `target`'s account asked of `node` ended: it's kept no longer. */
  saidAct(target: Target, node: string): void {
    if (!this.#unsaidActs.delete(this.#actKey(target, node))) return;
    this.#keepsActs((pressed) => pressed.drop(target.login, target.pull, node));
  }

  /**
   * Runs `write` as the next write to view `id`'s pull request, as its account, once the last one
   * has its answer, and `until` has settled, as a review submitted does: comments sent meanwhile
   * wait for it, and the next write plans from your pending review as what it sent left it. Where
   * `until` fails, so does this, with nothing run. Throws an `IpcError` for no such view, or one that
   * can't write.
   */
  inTurn<T>(id: string, write: (turn: Turn) => Promise<T>, until?: Promise<unknown>): Promise<T> {
    const target = this.#writing(id);
    const { login, pull } = target;
    const key = pull.key;
    const before = this.#lastWrite.get(key);
    const run = (before ?? Promise.resolve()).then(async () => {
      if (until) await until;
      const poller = await this.#options.poller(login);
      const review = await this.#reviewRead(poller, target);
      return write({
        login,
        pull,
        poller,
        review,
        made: new Map([...this.#made].map(([comment, send]) => [comment, sentId(send)])),
        send: (each, going) => this.#sendReview(poller, target, each, { going }),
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
   * Follows what a review of `target`'s pressed now goes with, of what GitHub hasn't answered for: the
   * pending comments shown by `ids` that are on their way, the edits of any, and the deletes of others.
   * `heard` hears each time that changes, or one of those shown is deleted or edited, until `stop`;
   * `now` is how it stands as this returns. One that's shown on its way and isn't any more, as where
   * GitHub refused it just then, wasn't sent.
   */
  goesWith(
    { login, pull }: Target,
    ids: readonly string[],
    heard: (now: GoesWith) => void,
  ): { readonly now: GoesWith; readonly stop: () => void } {
    const target = { login, pull };
    const shown = new Set(ids);
    const left = new Map<string, GoingWith>();
    const not = new Map<string, NotWith>();
    const changes = new Map<string, Unsettled>();
    const review: ReviewPressed = { shown, left, not, changes, heard };
    const sends = new Map([...this.#sends].map(([key, send]) => [sentId(send), key]));
    const made = new Set([...this.#made.values()].map(sentId));
    for (const id of shown) {
      if (!isGoing(id) || made.has(id)) continue;
      const key = sends.get(id) ?? '';
      const stands = this.#sending.get(key);
      if (UNSETTLED.has(stands)) left.set(key, { what: 'comment', comment: id });
      else not.set(id, stands === 'unknown' ? 'unconfirmed' : 'unsent');
    }
    for (const kept of this.#options.drafts.of(login, pull)) {
      const { place } = kept;
      const key = this.#key(target, place);
      if (place.kind !== 'edit' || !shown.has(place.comment)) continue;
      const goes = UNSETTLED.has(this.#standing(key, kept));
      if (goes) left.set(key, { what: 'edit', comment: place.comment });
    }
    for (const [key, { target: of, row }] of this.#acts) {
      if (row.change !== 'delete' || row.comment === null || keyOf(of) !== keyOf(target)) continue;
      // Of one an earlier Lo asked, nothing says whether it's pending.
      const pending = this.#unwanted.has(row.comment) || row.earlier === true;
      if (!pending || !UNSETTLED.has(row.stands)) continue;
      left.set(key, { what: 'delete', comment: row.comment });
    }
    for (const { what, comment } of left.values())
      if (what !== 'comment') changes.set(comment, what);
    this.#reviews.add(review);
    return {
      now: this.#standsFor(review),
      stop: () => {
        this.#reviews.delete(review);
      },
    };
  }

  /** How what a review pressed goes with stands now. */
  #standsFor({ left, not, changes }: ReviewPressed): GoesWith {
    const looked = (key: string) =>
      (this.#sending.get(key) ?? this.#acts.get(key)?.row.stands) === 'checking';
    const of = (why: NotWith) =>
      [...not].flatMap(([comment, each]) => (each === why ? [comment] : []));
    return {
      left: left.size,
      checking: [...left].flatMap(([key, { comment }]) => (looked(key) ? [comment] : [])),
      not: {
        unsent: of('unsent'),
        unsaved: of('unsaved'),
        undeleted: of('undeleted'),
        unconfirmed: of('unconfirmed'),
        deleted: of('deleted'),
        changed: of('changed'),
      },
      changes,
    };
  }

  /** Tells the reviews pressed that show `comment`, or its send, that it's to be `asked` now. */
  #askedSince(comment: string, asked: 'deleted' | 'changed'): void {
    const sent = sentId(this.#made.get(comment) ?? '');
    for (const review of this.#reviews) {
      if (!review.shown.has(comment) && !review.shown.has(sent)) continue;
      review.not.set(comment, asked);
      review.heard(this.#standsFor(review));
    }
  }

  /** Tells the reviews pressed that go with what's at `key` how it stands now, or that it's `over`. */
  #tellReviews(key: string, over?: Over): void {
    for (const review of this.#reviews) {
      const goes = review.left.get(key);
      if (!goes) continue;
      const { what, comment } = goes;
      if (over) review.left.delete(key);
      if (over === 'unconfirmed') review.not.set(comment, over);
      if (over === 'notGone') review.not.set(comment, NOT_GONE[what]);
      review.heard(this.#standsFor(review));
    }
  }

  /**
   * View `id`'s head on screen may have changed, as when the reader loads a newer push: its new
   * threads' drafts written on older revisions move to it where their lines are the same there, and
   * the rest stay on the revision they were written on. Those written on that head while it was
   * drawn from another start, as before its base branch changed, go to their lines as it's drawn
   * now, where they still are. One Lo can't tell of yet is looked at again as the view changes, as
   * once its local copy has the head, and so is one that's no longer as this found it once it's done
   * looking. One on its way to GitHub stays too, as its send is of the draft where it is, and is
   * looked at again if that ends without posting it.
   */
  async headShown(id: string): Promise<void> {
    const head = this.#options.view(id)?.shown;
    const target = this.#targetOf(id);
    const { landing, drafts } = this.#options;
    if (head === undefined || !target || !landing) return;
    const { login, pull } = target;
    const details = await this.#detailsOf(target);
    // It's told of again once GitHub has said.
    if (!details) return;
    const now = landing.oldSide(id, head) ?? null;
    // Where its old side starts as the view shows it, or as GitHub has it where nothing says: what
    // drafts on older revisions are compared with, and kept as numbered in, whatever it shows since.
    const base = now?.at ?? now?.base ?? details.baseRefOid;
    const there: OldSide = now && now.at !== null ? now : { at: null, base };
    // Each account's drafts move, as once the view acts as another.
    const shown = [login.toLowerCase(), head, JSON.stringify(now)].join('|');
    if (this.#shown.get(id) === shown) return;
    this.#shown.set(id, shown);
    const same: Looked[] = [];
    const renumbered: (Looked & DraftMove)[] = [];
    for (const { place, sent, old } of drafts.of(login, pull)) {
      // A reply or an edit is wherever its thread is.
      if (place.kind !== 'thread') continue;
      if (sent !== null || this.#onItsWay(target, place)) {
        this.#passed.add(id);
        continue;
      }
      let moves: boolean | undefined;
      if (place.commit !== head) {
        moves = await this.#same(id, place, old, { head, base });
        if (moves === true) same.push({ from: place, old });
      } else if (onOldSide(place) && now) {
        const found = now.unsure ? undefined : await this.#numbered(id, place, old, now);
        if (typeof found === 'object') renumbered.push({ from: place, to: found, old });
        moves = found === undefined ? undefined : true;
      } else continue;
      if (moves === undefined && this.#shown.get(id) === shown) this.#shown.delete(id);
    }
    if (this.#stopped) return;
    const missed: Looked[] = [];
    const asFound = (looked: Looked) => {
      const { from, old } = looked;
      // Sent while its file was looked at.
      if (this.#onItsWay(target, from)) {
        this.#passed.add(id);
        return false;
      }
      // Moved by another look meanwhile, by where the diff started then, which may have put another
      // draft where it was.
      const kept = drafts.get(login, pull, from);
      if (kept && JSON.stringify(kept.old) === JSON.stringify(old)) return true;
      missed.push(looked);
      return false;
    };
    const stays = renumbered.filter(asFound);
    const goes = new Set(same.filter(asFound).map(({ from }) => placeJson(from)));
    if (now && stays.length > 0) {
      const moved = drafts.renumber(login, pull, stays, now, id);
      this.#goWith(target, moved);
      if (moved.length > 0) this.#changed(target, moved);
    }
    if (goes.size > 0) {
      const moved = drafts.moveToLatest(
        login,
        pull,
        head,
        id,
        (place, nth) => {
          const row = rowPlace(place, nth);
          return row && goes.has(placeJson(row)) ? { ...place, commit: head } : undefined;
        },
        there,
      );
      this.#goWith(target, moved);
      if (moved.length > 0) this.#changed(target, moved);
    }
    if (missed.length > 0) this.#lookIn(id);
  }

  /** How sending each draft of `target`'s that moved, as `moved` says, stands goes with it. */
  #goWith(target: Target, moved: readonly DraftMove[]): void {
    const stands = moved.map(({ from, to }) => {
      const was = this.#key(target, from);
      return {
        was,
        now: this.#key(target, to),
        as: this.#sending.get(was),
        by: this.#sends.get(was),
      };
    });
    // Each leaves its place before any takes another's.
    const reviews = [...this.#reviews].map(({ left }) => ({
      left,
      now: stands.flatMap(({ was, now }): [string, GoingWith][] => {
        const goes = left.get(was);
        left.delete(was);
        return goes ? [[now, goes]] : [];
      }),
    }));
    for (const { was } of stands) {
      this.#sending.delete(was);
      this.#sends.delete(was);
    }
    for (const { now, as, by } of stands) {
      if (as) this.#sending.set(now, as);
      if (by !== undefined) this.#sends.set(now, by);
    }
    for (const { left, now } of reviews) for (const [key, goes] of now) left.set(key, goes);
  }

  /**
   * Where the draft at `place`, numbered in `old`, is as view `id` numbers its revision now, in
   * `now`: {@link Landing.renumbered}. One that doesn't say yet, as an earlier Lo kept it, or as
   * written before GitHub had said, is on the lines it's shown on.
   */
  async #numbered(
    id: string,
    place: ThreadPlaceRow,
    old: OldSide | null,
    now: OldSide,
  ): Promise<ThreadPlaceRow | 'gone' | undefined> {
    if (!old || (old.at === null && old.base === null && !old.unsure)) return place;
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

  /**
   * Forgets every draft of `login`, and every change it pressed, as the account is removed: signed in
   * again, it writes where one was. One on its way holds its place until its answer has come, or was
   * lost ({@link Writer.#lost}).
   */
  forget(login: string): void {
    this.#options.drafts.forget(login);
    this.#keepsActs((pressed) => pressed.forget(login));
    const own = `${login.toLowerCase()}|`;
    for (const keys of [this.#acts, this.#unsaidActs, this.#unread]) {
      for (const key of keys.keys()) if (key.startsWith(own)) keys.delete(key);
    }
    for (const [key, stands] of this.#sending) {
      if (!key.startsWith(own) || stands === 'waiting' || stands === 'sending') continue;
      for (const kept of [this.#sending, this.#sends, this.#unanswered, this.#maybeGone]) {
        kept.delete(key);
      }
    }
    for (const key of this.#lostAt.keys()) if (key.startsWith(own)) this.#lostAt.delete(key);
    if (this.#letGo?.key.startsWith(own)) this.#letGo = undefined;
    // One on its way says itself how it went.
    for (const key of [...this.#reviews].flatMap(({ left }) => [...left.keys()])) {
      if (key.startsWith(own) && !this.#sending.has(key)) this.#tellReviews(key, 'settled');
    }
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
    going: Going,
    text: string,
    how: 'review' | 'now',
    known: Promise<PullAt | undefined>,
  ): Promise<SendOutcome> {
    const { login, pull } = target;
    let { key, place } = going;
    // Discarded while it waited: nothing goes.
    if (!this.#options.drafts.get(login, pull, place)) {
      this.#settled(target, key, null);
      return { kind: 'refused', refusal: { kind: 'github', message: 'It was discarded.' } };
    }
    this.#sending.set(key, 'sending');
    this.#changed(target);
    if (place.kind === 'edit') throw new Error('An edit is sent with `edit`.');
    const poller = await this.#options.poller(login);
    if (place.kind === 'conversation') {
      // Its ID is all it takes, which never changes: what Lo saved says it too.
      const { id: on } =
        poller.pullRequest(pull)?.details ??
        (await known) ??
        (await this.#at(id, poller, pull, known));
      return this.#sendOnPull(target, key, place, text, poller, on);
    }
    const [read, asked] = await Promise.all([
      this.#reviewRead(poller, target),
      this.#at(id, poller, pull, known),
    ]);
    // As GitHub last said, which may be while the review was read.
    const details = this.#heardAt(id, poller, pull) ?? asked;
    let review = yourReview(details.id, read ?? { kind: 'unknown', why: 'not read since' });
    const { headRefOid: head, baseRefOid: base } = details;
    /** The revision it goes on from where it is, and what its lines are numbered in there. */
    const goes = async () => {
      const old = this.#options.drafts.get(login, pull, place)?.old ?? null;
      // A reply has no lines, so it goes from any revision.
      if (place.kind !== 'thread') return { on: head, old };
      return { on: await this.#goesOn(id, place, old, { head, base }), old };
    };
    let { on, old } = await goes();
    const there = on === undefined ? await this.#toItsLine(id, target, going) : undefined;
    if (there) {
      ({ key, place } = there);
      ({ on, old } = await goes());
    }
    if (on === undefined) {
      let refusal: SendRefusal = { kind: 'notLatest', head };
      if (place.kind === 'thread' && place.commit === head) {
        const gone = (await this.#numbered(id, place, old, { at: null, base })) === 'gone';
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
    let joined = false;
    const plan = (): ReviewWrite | ReviewRefusal => {
      if (how === 'review') return review.add(on, head, comment);
      const posting = review.post(on, head, comment);
      if ('refusal' in posting) return posting;
      joined = posting.pending;
      return posting.mutation;
    };
    let write = plan();
    if ('refusal' in write) {
      this.#settled(target, key, null);
      return { kind: 'refused', refusal: planRefusal(write) };
    }
    // From here it may be on GitHub, until GitHub says otherwise: a restart keeps that.
    const sentAt = this.#now();
    this.#options.drafts.markSent(login, pull, place, text, sentAt);
    this.#awaits(key, { target, place, text, at: sentAt, lost: false });
    const send = this.#sends.get(key);
    if (send !== undefined && place.kind === 'thread' && onOldSide(place)) {
      this.#byBase.set(send, { target, id, place: { ...place, commit: on }, base, at: sentAt });
    }
    this.#changed(target);
    let replanned = false;
    while (!('refusal' in write)) {
      let sent;
      try {
        const made = (answer: Sent) => this.#knowMade(key, answer.comment);
        sent = await this.#sendReview(poller, target, write, { made });
      } catch (error) {
        this.#expectLost(error, 'a comment');
        this.#lost(target, key, place, text, sentAt, { how });
        return { kind: 'lost' };
      }
      if ('refusal' in sent) {
        const now = replanned ? undefined : await this.#changedReview(poller, target, review, sent);
        // Discarded while it was read: nothing more goes.
        if (!now || !this.#options.drafts.get(login, pull, place)) {
          this.#unsent(target, key, place);
          return { kind: 'refused', refusal: writeRefusal(sent) };
        }
        replanned = true;
        review = now;
        write = plan();
        continue;
      }
      // A comment on the file, or a reply, with no pending review starts an empty one first.
      if (write.kind === 'startReview' && !sendsComment(write)) {
        review.accepted(write, sent.review);
        write = plan();
        continue;
      }
      const { thread, landedOn } = sent;
      // Its delete may have been done: until Lo knows, its draft may be all there is of it. Nor is it
      // one Lo added yet, so a review submitted meanwhile doesn't publish it unseen.
      if (landedOn?.unsure) {
        if (thread !== undefined && sent.comment !== undefined) {
          this.#maybeGone.set(key, { thread, comment: sent.comment });
        }
        this.#lost(target, key, place, text, sentAt, { how });
        return { kind: 'lost', thread };
      }
      this.#knowMade(key, sent.comment);
      this.#posted(target, key, place, text);
      // A reply sent to be posted at once joins a pending review Lo hadn't read, quietly: GitHub's
      // answer says so, and the box does too.
      const quietly = sent.joinedPending !== undefined;
      return {
        kind: 'sent',
        pending: intoReview(write) || quietly,
        joined: joined || quietly,
        thread: thread ?? null,
        landedOn: landedOn ? { head: landedOn.head ?? null } : null,
      };
    }
    this.#unsent(target, key, place);
    return { kind: 'refused', refusal: planRefusal(write) };
  }

  /**
   * Sends `write` to `target`'s pull request, telling `hooks` as it goes and as GitHub has made it,
   * and notes whether the answer says what your pending review is now: where it does, the poller has
   * it by then, unless it let go of the pull request.
   */
  async #sendReview(
    poller: WriterPoller,
    target: Target,
    write: ReviewWrite,
    hooks?: SendHooks,
  ): Promise<Sent | ReviewWriteRefusal> {
    const key = keyOf(target);
    const before = this.#unsure.has(key);
    this.#unsure.add(key);
    const sent = await answerTo(poller, target, poller.sendReview(target.pull, write, hooks));
    // Not sent at all while GitHub asked Lo to hold off: nothing changed.
    const says =
      'refusal' in sent ? sent.refusal === 'paused' && !before : sent.now?.pending !== undefined;
    if (says && poller.cachedRead(target.pull, PENDING_REVIEW)) this.#unsure.delete(key);
    return sent;
  }

  /** GitHub made `comment` of the draft with key `key`, as it's sent. */
  #knowMade(key: string, comment: string | undefined): void {
    if (comment === undefined) return;
    this.#unanswered.delete(key);
    this.#added.add(comment);
    const send = this.#sends.get(key);
    if (send !== undefined) this.#made.set(comment, send);
  }

  /** The draft with key `key` was sent as `sent`: a read may hold it before GitHub's answer comes. */
  #awaits(key: string, sent: Unanswered): void {
    this.#unanswered.set(key, sent);
    const { login } = sent.target;
    if (!this.#ahead.has(login.toLowerCase())) this.#readAhead(login);
  }

  /**
   * The comments in `threads` that could be `sent`, with GitHub's clock `ahead` of this computer's:
   * none that another send is known to have made.
   */
  #like(sent: Unanswered, threads: readonly ThreadRow[], ahead: number): ThreadCommentRow[] {
    const { target, place, text, at } = sent;
    const taken = new Set(this.#added);
    for (const { found } of this.#unanswered.values()) if (found) taken.add(found.id);
    return commentsLike(threads, target.login, place, text, at + ahead, taken);
  }

  /** The other sends not answered for that could have made `comment`, one of `threads`. */
  #rivals(
    sent: Unanswered,
    comment: ThreadCommentRow,
    threads: readonly ThreadRow[],
    ahead: number,
  ): Unanswered[] {
    const on = keyOf(sent.target);
    return [...this.#unanswered.values()].filter(
      (other) =>
        other !== sent &&
        !other.found &&
        keyOf(other.target) === on &&
        this.#like(other, threads, ahead).includes(comment),
    );
  }

  /**
   * The comment in `threads` that `sent` made, once only one could be it, and no other send could
   * have made that one. Of two alike, sent one after the other on one line, neither is known until
   * GitHub's answer to one tells them apart.
   */
  #which(
    sent: Unanswered,
    threads: readonly ThreadRow[],
    ahead: number,
  ): ThreadCommentRow | undefined {
    if (sent.found) return sent.found;
    const [one, another] = this.#like(sent, threads, ahead);
    if (!one || another) return undefined;
    return this.#rivals(sent, one, threads, ahead).length === 0 ? one : undefined;
  }

  /**
   * `threads`, just read of `pull` as `login`, each comment sent from Lo since it started naming the
   * send that made it, so whoever drew it on its way draws GitHub's in its place, and never both.
   * One GitHub hasn't answered for is known here as they first hold it, once Lo knows its clock. One
   * whose base branch changed as it went says that.
   */
  named(login: string, pull: PullRef, threads: readonly ThreadRow[]): ThreadRow[] {
    const on = keyOf({ login, pull });
    const ahead = this.#ahead.get(login.toLowerCase());
    const names = new Map(this.#made);
    for (const [key, sent] of this.#unanswered) {
      if (ahead === undefined || keyOf(sent.target) !== on) continue;
      sent.found = this.#which(sent, threads, ahead);
      const send = this.#sends.get(key);
      if (sent.found && send !== undefined) names.set(sent.found.id, send);
    }
    return threads.map((thread) => {
      const own = thread.comments.some(({ id }) => names.has(id))
        ? {
            ...thread,
            comments: thread.comments.map((comment) => {
              const send = names.get(comment.id);
              return send === undefined ? comment : { ...comment, sent: send };
            }),
          }
        : thread;
      const started = names.get(thread.comments[0]?.id ?? '');
      return started !== undefined && this.#baseMoved.has(started)
        ? { ...own, baseMoved: true }
        : own;
    });
  }

  /**
   * The sends GitHub took by now, newest last, which what's read of your pending review counts: the
   * last {@link SENDS_NAMED} of them.
   */
  taken(): string[] {
    return [...this.#made.values()].slice(-SENDS_NAMED);
  }

  /**
   * Your pending review as it is by now, where `refusal`, GitHub's of a write planned from `review`,
   * says it was started, submitted or discarded elsewhere since. Nothing where it wasn't.
   */
  async #changedReview(
    poller: WriterPoller,
    target: Target,
    review: YourReview,
    { refusal }: ReviewWriteRefusal,
  ): Promise<YourReview | undefined> {
    if (refusal !== 'pendingReviewExists' && refusal !== 'gone') return undefined;
    const read = await this.#reviewRead(poller, target);
    if (read?.kind !== 'read' || read.review?.id === review.pending?.id) return undefined;
    return yourReview(review.pullRequestId, read);
  }

  /**
   * Posts `text` on the pull request itself, whose node ID is `on`, from the draft at `place`, in
   * its turn: it joins no review, so it posts at once however it was sent. Its answer lost, Lo looks
   * for it in the timeline, as for any comment.
   */
  async #sendOnPull(
    target: Target,
    key: string,
    place: DraftPlaceRow,
    text: string,
    poller: WriterPoller,
    on: string,
  ): Promise<SendOutcome> {
    const { login, pull } = target;
    // From here it may be on GitHub, until GitHub says otherwise: a restart keeps that.
    const sentAt = this.#now();
    this.#options.drafts.markSent(login, pull, place, text, sentAt);
    this.#changed(target);
    let sent;
    try {
      sent = await answerTo(poller, target, postOnPull(poller, pull, on, text));
    } catch (error) {
      this.#expectLost(error, 'a comment on the pull request');
      this.#lost(target, key, place, text, sentAt);
      return { kind: 'lost' };
    }
    if (typeof sent !== 'string') {
      this.#unsent(target, key, place);
      return { kind: 'refused', refusal: writeRefusal(sent) };
    }
    this.#added.add(sent);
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
    const now = await this.#yours(poller, target, thread, comment);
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
      const editing = poller.editComment(pull, commentId(thread, comment), text);
      answer = await answerTo(poller, target, editing);
    } catch (error) {
      this.#expectLost(error, 'an edit');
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
   * The comment `comment` of the reader's as GitHub has it now ({@link readYours}): nothing once it's
   * gone. GitHub's reads can be a moment behind its writes, so one posted just now that isn't found
   * is looked for again before it counts as gone.
   */
  async #yours(
    poller: WriterPoller,
    { login, pull }: Target,
    thread: string | null,
    comment: string,
  ): Promise<CommentNow | undefined> {
    const read = () => poller.readOnce((client) => readYours(client, pull, thread, comment, login));
    const posted = Date.parse(heldComment(poller, pull, thread, comment)?.createdAt ?? '');
    let now = await read();
    if (now || Number.isNaN(posted)) return now;
    const ahead = (await this.#aheadNow(login, poller).catch(() => undefined)) ?? 0;
    if (this.#now() + ahead - posted >= JUST_POSTED) return undefined;
    for (let looks = 0; !now && looks < LOOKS_AGAIN; looks += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, LOOK_AGAIN));
      now = await read();
    }
    return now;
  }

  /**
   * Does `asked`, pressed on `page`, to a thread on view `id`, once the last write to its pull
   * request has its answer, one change a thread at a time: `step` checks what Lo read and settles
   * it, or gives the write to send. A write whose answer is lost is `checking` until a read says
   * whether it went. It's kept from here until that page has heard how it ended, or its account is
   * removed, which forgets it.
   */
  #act(
    id: string,
    asked: ActAsked,
    page: Page | undefined,
    step: (
      target: Target,
      poller: WriterPoller,
    ) => Promise<ActOutcome | (() => Promise<undefined | ReviewWriteRefusal>)>,
  ): Promise<ActOutcome> {
    const target = this.#actTarget(id);
    if ('kind' in target) return Promise.resolve(target);
    const { login, pull } = target;
    // One change a thread at a time, and one to a comment on the pull request itself.
    const key = this.#actKey(target, actKey(asked));
    const stands = this.#acts.get(key)?.row.stands;
    if (stands === 'waiting' || stands === 'sending' || stands === 'checking') {
      return Promise.resolve({ kind: 'refused', refusal: { kind: 'busy' } });
    }
    // From here `acts` says it's on its way, then that it isn't, before any answer; the refusals
    // above come first (`refusedAtOnce`).
    this.#unsaidActs.delete(key);
    this.#unread.delete(key);
    const act: ActRow = { ...asked, stands: 'sending' };
    this.#setAct(
      target,
      key,
      this.#lastWrite.has(pull.key) ? { ...asked, stands: 'waiting' } : act,
    );
    if (asked.comment !== null) this.#askedSince(asked.comment, 'deleted');
    const isKept = this.#keepsActs((pressed) => pressed.keep({ login, pull, act, sentAt: null }));
    const isForgotten = () => !this.#acts.has(key);
    const run = async (): Promise<ActOutcome> => {
      // Its turn came too late: nothing goes once Lo stopped, or as an account that was removed.
      if (this.#stopped) return { kind: 'refused', refusal: QUITTING };
      if (isForgotten()) return { kind: 'refused', refusal: REMOVED };
      this.#setAct(target, key, act);
      const poller = await this.#options.poller(login);
      const next = await step(target, poller);
      if (typeof next !== 'function') return next;
      const sentAt = this.#now();
      if (isForgotten()) return { kind: 'refused', refusal: REMOVED };
      // Where that can't be kept it doesn't go: a Lo started again would say it never had.
      if (isKept && !this.#keepsActs((pressed) => pressed.keep({ login, pull, act, sentAt }))) {
        return { kind: 'refused', refusal: NOT_NOTED };
      }
      let answer;
      try {
        answer = await next();
      } catch (error) {
        this.#expectLost(error, 'a change to a thread');
        if (!isForgotten()) this.#actLost(target, asked, { sentAt, page });
        return { kind: 'lost' };
      }
      return answer === undefined
        ? { kind: 'done' }
        : { kind: 'refused', refusal: actRefusal(answer) };
    };
    return this.#inTurn(pull.key, async () => {
      const outcome = await run().catch((error: unknown): ActOutcome => {
        this.#options.log(`changing a thread: ${describe(error)}`);
        // Nothing went. As Lo stops, that's what cut it short.
        const github: ActRefusal = { kind: 'github', message: describe(error) };
        return { kind: 'refused', refusal: this.#stopped ? QUITTING : github };
      });
      if (outcome.kind === 'done') this.#actDone(target, asked);
      if (outcome.kind === 'refused') {
        const { refusal } = outcome;
        this.#tellReviews(key, this.#overAs({ ...asked, stands: 'notDone' }));
        // Its page says so from the answer.
        if (this.#hears(page) || isForgotten()) this.#actDone(target, asked);
        else this.#actLeft(target, { ...asked, stands: 'notDone', refusal });
      }
      return outcome;
    });
  }

  /** Whether `page`, where a change was pressed, is there to say how it ended. */
  #hears(page: Page | undefined): boolean {
    return !this.#stopped && page?.listening() === true;
  }

  /** Nothing's left of `asked`: it's done, or whoever pressed it says why it was refused. */
  #actDone(target: Target, asked: ActAsked): void {
    const node = actKey(asked);
    this.#setAct(target, this.#actKey(target, node), undefined);
    this.#keepsActs((pressed) => pressed.drop(target.login, target.pull, node));
  }

  /**
   * A change ended as `act` says, with nobody there to hear it: it stays for its card to say, and is
   * kept until a window has said it ({@link Writer.unsaidActs}).
   */
  #actLeft(target: Target, act: ActRow): void {
    const key = this.#actKey(target, actKey(act));
    this.#setAct(target, key, act);
    this.#keepsActs((pressed) => pressed.keep({ ...target, act, sentAt: null }));
    this.#unsaidActs.add(key);
    // Its repository may have been named anew while it was on its way.
    this.#rename(target.pull.key);
    if (!this.#stopped) this.#options.undone?.();
  }

  /**
   * `acts`, changes to one pull request that an earlier run kept and never sent, didn't go, for a
   * window to say: but those GitHub shows done by now, as from github.com, which it reads first.
   * Where it can't be read, as while offline, they're all said at once.
   */
  async #leaveUndone(target: Target, acts: readonly ActRow[]): Promise<void> {
    let done: ReadonlySet<ActRow> = new Set();
    try {
      done = await this.#doneOf(target, acts);
    } catch (error) {
      this.#options.log(`reading whether changes never sent are done: ${describe(error)}`);
    }
    if (this.#stopped) return;
    for (const act of acts) {
      // Asked again meanwhile, or forgotten.
      if (!this.#unread.delete(this.#actKey(target, actKey(act)))) continue;
      if (done.has(act)) this.#actDone(target, act);
      else this.#actLeft(target, act);
    }
  }

  /** Those of `acts`, changes to `target`'s pull request, that a read of them made now shows done. */
  async #doneOf({ login, pull }: Target, acts: readonly ActRow[]): Promise<ReadonlySet<ActRow>> {
    const poller = await this.#options.poller(login);
    const now = await poller.readOnce(
      (client) => writtenNow(client, pull, acts.map(changedBy)),
      AbortSignal.timeout(FIRST_LOOK),
      'next',
    );
    return new Set(acts.filter((act) => shows(now.get(changedBy(act)), act)));
  }

  /** Does `write` to what Lo keeps of the changes pressed, and says whether it could: they go on. */
  #keepsActs(write: (pressed: PressedStore) => void): boolean {
    try {
      write(this.#options.pressed);
      return true;
    } catch (error) {
      this.#options.log(`keeping a change to a thread: ${describe(error)}`);
      return false;
    }
  }

  /**
   * Looks again, when the reader asks, whether the change to the thread, or the comment on the pull
   * request itself, `node` on view `id` went: one whose answer was lost, and that Lo couldn't tell
   * of when it looked by itself (`unknown`). It's `checking` until a read says, as after it was
   * sent. Nothing is sent. `page` is where that was pressed.
   */
  checkAct(id: string, node: string, page?: Page): void {
    const target = this.#targetOf(id);
    if (!target) return;
    const key = this.#actKey(target, node);
    const row = this.#acts.get(key)?.row;
    if (row?.stands !== 'unknown') return;
    const { thread, comment, change, earlier } = row;
    // Whoever asks has read it on its card.
    this.#unsaidActs.delete(key);
    // Sent long enough ago that a read made now says. A comment it's to delete is on its card.
    const back = change === 'delete' || undefined;
    this.#actLost(target, { thread, comment, change }, { sentAt: 0, page, earlier, back });
  }

  /**
   * GitHub's answer to `asked`, sent at `sentAt`, was lost: it's `checking` until a read shows it
   * went, or one made long enough after the answer was lost says it didn't
   * ({@link Writer.#lookAfter}). Done, the threads have it before it's said to be, since what's asked
   * next goes by them, and are read again; otherwise it's `notDone`, or `unknown` when Lo can't tell,
   * which a view of it on `page`, where it was pressed, hears as it comes. A resolve sent `earlier`,
   * before Lo started, may have gone and been taken back since: where the thread doesn't show it, it's
   * `notShown`. A comment to delete is `back` on its card from the first look that doesn't find it
   * gone. Nothing's sent again.
   */
  #actLost(
    target: Target,
    asked: ActAsked,
    {
      sentAt,
      page,
      earlier,
      back,
    }: {
      sentAt: number;
      page?: Page | undefined;
      earlier?: boolean | undefined;
      back?: boolean | undefined;
    },
  ): void {
    const { login, pull } = target;
    const key = this.#actKey(target, actKey(asked));
    let checking: ActRow = { ...asked, stands: 'checking', earlier, back };
    this.#setAct(target, key, checking);
    // Asked again meanwhile: what's found says nothing of it.
    const still = () => !this.#stopped && this.#acts.get(key)?.row === checking;
    const ended = (stands: 'notDone' | 'notShown' | 'unknown'): void => {
      const act: ActRow = { ...asked, stands, earlier };
      if (!this.#hears(page) || this.#viewsOf(target).length === 0) {
        this.#actLeft(target, act);
        return;
      }
      this.#setAct(target, key, act);
      this.#keepsActs((pressed) => pressed.drop(login, pull, actKey(asked)));
    };
    const { thread, comment } = asked;
    const look = async (poller: WriterPoller, sure: boolean): Promise<'again' | undefined> => {
      const id = changedBy(asked);
      const now = (await poller.readOnce((client) => writtenNow(client, pull, [id]))).get(id);
      const done = shows(now, asked);
      if (!still()) return undefined;
      if (done === undefined || (!done && !sure)) return 'again';
      if (done) {
        const fields = now?.kind === 'thread' ? now.fields : undefined;
        poller.took(pull, tookOf(comment === null ? { fields } : { deleted: [comment] }));
        this.#actDone(target, asked);
        readAgain(poller, pull, thread);
      } else ended(earlier === true && comment === null ? 'notShown' : 'notDone');
      return undefined;
    };
    const missed = (): void => {
      if (asked.change !== 'delete' || checking.back === true) return;
      checking = { ...checking, back: true };
      this.#setAct(target, key, checking);
    };
    const held = (poller: WriterPoller): void => {
      // The threads say what a thread is now, and a deleted comment only by leaving it out.
      const row = threadsOf(poller, pull)?.get(thread ?? '');
      const done = comment === null && row?.resolved === (asked.change === 'resolve');
      if (done) this.#actDone(target, asked);
    };
    this.#lookAfter(target, key, sentAt, still, { held, look, missed }, (error) => {
      this.#options.log(`looking whether a change to a thread went: ${describe(error)}`);
      ended('unknown');
    });
  }

  /** How the change to the thread at `key` stands now, or that there's none. */
  #setAct(target: Target, key: string, row: ActRow | undefined): void {
    if (row?.stands !== 'checking' && row?.stands !== 'unknown') this.#lostAt.delete(key);
    if (row) this.#acts.set(key, { target, row });
    else if (!this.#acts.delete(key)) return;
    for (const id of this.#viewsOf(target)) this.#publishActs(id);
    this.#tellReviews(key, this.#overAs(row));
  }

  /** How `row`, a change, is over for a review that goes with it, or nothing while it isn't. */
  #overAs(row: ActRow | undefined): Over | undefined {
    if (UNSETTLED.has(row?.stands)) return undefined;
    if (row?.stands === 'unknown') return 'unconfirmed';
    // Of one an earlier Lo asked, the review finds itself what's still there.
    const pending = row?.comment != null && this.#unwanted.has(row.comment);
    return row?.stands === 'notDone' && pending ? 'notGone' : 'settled';
  }

  #actKey(target: Target, node: string): string {
    return `${keyOf(target)}|${node}`;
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
    for (const id of this.#viewsOf(target)) {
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
   * Your pending review on `target`'s pull request, from which a write is planned: as the poller has
   * it, which the last write's answer brought up to date, or, where that didn't say, read again.
   * That read is made here: the poller reads again only for the tab on screen, and a write goes on
   * once the reader has shown another, or closed its own. Nothing when it can't be read.
   */
  async #reviewRead(poller: WriterPoller, target: Target): Promise<PendingReviewRead | undefined> {
    const { login, pull } = target;
    const known = this.#unsure.has(keyOf(target))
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
   * since. GitHub has it, so whatever fails here is only logged.
   */
  #posted(target: Target, key: string, place: DraftPlaceRow, text: string): void {
    this.#safely(() => this.#options.drafts.took(target.login, target.pull, place, text));
    this.#safely(() => this.#settled(target, key, null, 'settled'));
  }

  /**
   * The comment sent from the draft at `place` didn't post: the draft stays, as it is, and stands as
   * `now`.
   */
  #unsent(target: Target, key: string, place: DraftPlaceRow, now: Sending | null = null): void {
    this.#safely(() => this.#options.drafts.markSent(target.login, target.pull, place, null));
    this.#settled(target, key, now);
  }

  /**
   * Runs `follow`, which notes how a write went. What it throws, as for a full disk, is logged and goes
   * no further: the write went as it did.
   */
  #safely(follow: () => void): void {
    try {
      follow();
    } catch (error) {
      this.#options.log(`keeping how a comment went: ${describe(error)}`);
    }
  }

  /**
   * Throws `error`, which `what` failed with, unless GitHub may have taken it all the same: its answer
   * is lost then, and as no window says what GitHub, or the system, said, that's logged.
   */
  #expectLost(error: unknown, what: string): void {
    if (!(error instanceof GithubError) || !error.mayHavePosted()) throw error;
    this.#options.log(`sending ${what}, which may have gone: ${describe(error)}`);
  }

  /**
   * GitHub's answer to sending `text` at `place`, at `sentAt` by this computer's clock, was lost:
   * the draft stays marked sent, and is `checking` until Lo knows. Any read of what's on screen that
   * shows it settles it: it posted. Once the wait after it was sent has passed, Lo reads the threads
   * afresh, then, and looks for it, or for an edit, reads the comment, as {@link Writer.#lookAfter}
   * does: only a read long enough after the answer was lost says it didn't post. When the read can't
   * be made, as while offline, it stays `checking` and Lo tries again in a while, {@link LOOKS} times
   * in all, and then it's `unknown`. A comment sent `how`
   * to post at once that's found in your pending review says so, as its answer would have; one marked
   * sent before Lo started has no `how`, and says nothing.
   *
   * One whose own delete may have been done ({@link Writer.#maybeGone}) is settled only by such a
   * late read, whatever that finds: one before then may show it as it goes. With `afresh`, as for one
   * sent before Lo started, only threads read from now on settle it: those kept may be from before
   * such a delete. It `stands` as `unknown` meanwhile where it did already, and its box is open.
   *
   * One whose draft has gone meanwhile, as with its account, is looked for no more.
   */
  #lost(
    target: Target,
    key: string,
    place: DraftPlaceRow,
    text: string,
    sentAt: number | null,
    {
      how,
      afresh = false,
      stands = 'checking',
    }: { how?: 'review' | 'now'; afresh?: boolean; stands?: 'checking' | 'unknown' } = {},
  ): void {
    const { login, pull } = target;
    if (this.#options.drafts.get(login, pull, place)?.sent == null) {
      this.#settled(target, key, null);
      return;
    }
    const at = sentAt ?? this.#now();
    this.#sending.set(key, stands);
    // One sent before Lo started has no name: the window draws it by one from here.
    if (place.kind !== 'edit' && !this.#sends.has(key)) this.#sends.set(key, crypto.randomUUID());
    this.#changed(target);
    this.#tellReviews(key);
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
      const look = async (poller: WriterPoller, sure: boolean) => {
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
        if (!sure) return 'again';
        const now = { notTaken: 'notPosted', changed: 'changed', gone: 'gone' } as const;
        this.#unsent(target, key, place, now[after.kind]);
        return undefined;
      };
      const held = (poller: WriterPoller): void => {
        const shown = heldComment(poller, pull, thread, comment);
        if (shown && sameCommentText(shown.body, text)) this.#posted(target, key, place, text);
      };
      this.#lookAfter(target, key, at, still, { look, held }, unknown);
      return;
    }
    if (place.kind === 'conversation') {
      const posted = (timeline: Pick<PullRequestTimeline, 'items'>, sentThere: number) =>
        holdsPullComment(timeline, login, text, sentThere, CLOCK_SLACK, this.#added);
      const look = async (poller: WriterPoller, sure: boolean) => {
        const read = await this.#timelineNow(poller, pull);
        if (!still() || read === 'again') return still() ? 'again' : undefined;
        // When it was sent, by GitHub's clock.
        const ahead = await poller.readOnce((client) => Promise.resolve(client.githubAhead()));
        const sentThere = at + (ahead ?? 0);
        if (!still()) return undefined;
        if (ahead !== undefined) this.#knowAhead(login, ahead);
        if (posted(read.value, sentThere)) this.#posted(target, key, place, text);
        else if (sure) this.#unsent(target, key, place, 'notPosted');
        else return 'again';
        return undefined;
      };
      const held = (poller: WriterPoller, ahead: number): void => {
        const timeline = poller.cachedRead<PullRequestTimeline>(pull, TIMELINE)?.value;
        if (timeline && posted(timeline, at + ahead)) this.#posted(target, key, place, text);
      };
      this.#lookAfter(target, key, at, still, { look, held }, unknown);
      return;
    }
    // The threads may have named it already.
    const { found: known } = this.#unanswered.get(key) ?? {};
    const missing: Unanswered = { target, place, text, at, lost: true, found: known };
    const from = this.#now();
    this.#awaits(key, missing);
    const left = this.#maybeGone.get(key);
    if (left) {
      const { thread, comment } = left;
      const look = async (poller: WriterPoller, sure: boolean) => {
        if (!sure) return 'again';
        const now = await poller.readOnce((client) =>
          readYours(client, pull, thread, comment, login),
        );
        const found = now && { id: comment, state: now.state };
        if (still()) this.#look(target, key, place, text, found, how);
        return undefined;
      };
      const held = (poller: WriterPoller, _: number, sure: (readAt: number) => boolean): void => {
        const list = poller.cachedRead(pull, REVIEW_THREADS);
        const found = heldComment(poller, pull, thread, comment);
        if (!list || !found || !sure(list.fetchedAt)) return;
        this.#look(target, key, place, text, found, how);
      };
      this.#lookAfter(target, key, at, still, { look, held }, unknown);
      return;
    }
    const look = async (poller: WriterPoller, sure: boolean) => {
      const read = await poller.readOnce(async (client) => ({
        list: await reviewThreads(client, pull),
        ahead: client.githubAhead(),
      }));
      if (!still()) return undefined;
      if (read.ahead !== undefined) this.#knowAhead(login, read.ahead);
      const rows = threadRows(read.list);
      const ahead = read.ahead ?? 0;
      // Named among threads kept from before, it may be gone.
      if (afresh) missing.found = undefined;
      const [like] = this.#like(missing, rows, ahead);
      const found = this.#which(missing, rows, ahead) ?? like;
      // One alike still on its way may have made it, which its answer says.
      const rivals = like && !missing.found ? this.#rivals(missing, like, rows, ahead) : [];
      if (rivals.some(({ lost }) => !lost)) return 'again';
      // Not found where GitHub left threads out, it may be among them.
      if (!found && (!sure || read.list.missing > 0)) return 'again';
      this.#look(target, key, place, text, found, how);
      return undefined;
    };
    const held = (poller: WriterPoller, ahead: number): void => {
      const list = poller.cachedRead<ReviewThreadList>(pull, REVIEW_THREADS);
      if (!list || (afresh && list.fetchedAt < from)) return;
      if (afresh) missing.found = undefined;
      const found = this.#which(missing, threadRows(list.value), ahead);
      if (found) this.#look(target, key, place, text, found, how);
    };
    this.#lookAfter(target, key, at, still, { look, held }, unknown);
  }

  /**
   * Looks whether the write at `key`, whose answer was lost, went, once the wait after `at`, when it
   * was sent by this computer's clock, has passed: `look` reads GitHub through the account's poller
   * and settles it, or says to look `again` in a while, as when the read left something out. GitHub may
   * have taken it until its answer was lost, so a read that starts sooner than {@link CATCHES_UP}
   * after that is `sure` only of what it shows, and Lo looks again after each such wait until one is.
   * That's nearly always enough. But the system, or a proxy, goes on delivering what Lo wrote to a
   * connection it has given up on: on a network that stalled just then, GitHub can take it later still.
   * For a write sent before Lo started that's when Lo started: nothing of the last one's was on its way
   * by then. When GitHub can't be read, as while offline, or a `sure` read leaves something out, Lo
   * looks again in a while too. Once {@link LOOKS} looks couldn't tell, or GitHub refuses the read,
   * it's `unknown`. `missed`, if there's one, hears each look that doesn't settle it. `held`, if
   * there's one, does whenever what the poller reads of the pull request shows it went, by GitHub's
   * clock, `ahead` of this computer's, once it's `unknown` too: that it doesn't yet says nothing. It's
   * told whether what's read at a time is `sure`, as a look's read is. Nothing more once `still` says
   * it's no longer wanted, or Lo stops.
   */
  #lookAfter(
    { login, pull }: Target,
    key: string,
    at: number,
    still: () => boolean,
    {
      held,
      look,
      missed,
    }: {
      held?:
        | ((poller: WriterPoller, ahead: number, sure: (readAt: number) => boolean) => void)
        | undefined;
      look: (poller: WriterPoller, sure: boolean) => Promise<'again' | undefined>;
      missed?: (() => void) | undefined;
    },
    unknown: (error: unknown) => void,
  ): void {
    const settleAfter = this.#options.settleAfter ?? SETTLE_AFTER;
    const retryAfter = this.#options.retryAfter ?? RETRY_AFTER;
    const catchesUp = this.#options.catchesUp ?? CATCHES_UP;
    const lostAt = this.#lostAt.get(key) ?? performance.now();
    this.#lostAt.set(key, lostAt);
    let couldnt = 0;
    const once = async (): Promise<void> => {
      if (!still()) return;
      const unsureFor = lostAt + catchesUp - performance.now();
      let why: unknown;
      try {
        const again = await look(await this.#options.poller(login), unsureFor <= 0);
        if (again !== 'again' || !still()) return;
        if (unsureFor <= 0) why = new Error('GitHub’s answer left something out.');
      } catch (error) {
        if (!still()) return;
        if (error instanceof GithubError && !error.isWaitable()) {
          unknown(error);
          return;
        }
        why = error;
      }
      if (why !== undefined) couldnt += 1;
      if (couldnt >= LOOKS) {
        unknown(why);
        return;
      }
      missed?.();
      later(why === undefined ? Math.min(settleAfter, unsureFor) : retryAfter);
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
    // No longer than that, though the clock was set back since.
    later(Math.min(settleAfter, Math.max(0, at + settleAfter - this.#now())));
    if (!held) return;
    const sure = (readAt: number) =>
      performance.now() - (this.#now() - readAt) >= lostAt + catchesUp;
    const follow = async (): Promise<void> => {
      const poller = await this.#options.poller(login);
      const see = async (): Promise<void> => {
        const ahead = await this.#aheadNow(login, poller);
        if (ahead !== undefined && still()) held(poller, ahead, sure);
      };
      const failed = (error: unknown): void => {
        this.#options.log(`following a write whose answer was lost: ${describe(error)}`);
      };
      const stop = poller.onEvent((event: PollEvent) => {
        if (!still()) stop();
        // What was kept from before may show it already, which only a read that changes nothing says.
        else if ((event.kind === 'read' || event.kind === 'confirmed') && event.pull.equals(pull)) {
          see().catch(failed);
        }
      });
      // What it read as the answer was lost may show it already.
      await see();
    };
    follow().catch((error: unknown) => {
      this.#options.log(`following a write whose answer was lost: ${describe(error)}`);
    });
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
    found: Pick<ThreadCommentRow, 'id' | 'state'> | undefined,
    how: 'review' | 'now' | undefined,
  ): void {
    const { login, pull } = target;
    const kept = this.#options.drafts.get(login, pull, place);
    if (!kept) return;
    if (found) {
      this.#knowMade(key, found.id);
      // Before the draft goes, so the box that sent it is there to say so.
      if (how === 'now' && found.state === 'PENDING') this.#joined(target, place);
      this.#posted(target, key, place, sent);
      return;
    }
    this.#unsent(target, key, place, 'notPosted');
  }

  /**
   * How sending the draft at `key`, `kept`, stands: as Lo is sending it, or, for one marked sent
   * before Lo started, `checking` until a read settles it.
   */
  #standing(key: string, kept: Kept | undefined): Sending | undefined {
    return this.#sending.get(key) ?? (kept?.sent == null ? undefined : 'checking');
  }

  /** Sending the draft at `key` stands as `now`, or not at all: it's `over`, as a review hears. */
  #settled(
    target: Target,
    key: string,
    now: Sending | null,
    over: Over = now === 'unknown' ? 'unconfirmed' : 'notGone',
  ): void {
    if (now === null) this.#sending.delete(key);
    else this.#sending.set(key, now);
    // One Lo can't tell of may still be found.
    if (now !== 'unknown') this.#forgetSend(target, key);
    // Its box says it before the review that goes with it does.
    this.#changed(target);
    this.#tellReviews(key, over);
    this.#rename(target.pull.key);
    // The views that passed over it on its way look where it goes, now it isn't. A look adds its view
    // again where another draft is still on its way.
    const passed = [...this.#passed];
    this.#passed.clear();
    for (const id of passed) this.#lookIn(id);
  }

  /** The send of `target`'s draft with key `key` is done with, or was let go. */
  #forgetSend({ login, pull }: Target, key: string): void {
    this.#unanswered.delete(key);
    this.#maybeGone.delete(key);
    this.#lostAt.delete(key);
    // What was read before Lo knew what became of it may hold it under no send's name.
    if (this.#sends.delete(key)) this.#options.found?.(login, pull);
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
    throw new IpcError('refused', 'The draft was changed in another tab.');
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
    const key = this.#key(target, kept.place);
    const send = this.#sends.get(key);
    return {
      place: kept.place,
      text: kept.text,
      savedAt: Math.max(0, Math.round(kept.savedAt)),
      restored: kept.restored,
      // One that waits for a file is still to go.
      ...(kept.pressed === null || kept.waits !== null ? {} : { pressed: kept.pressed }),
      sending: this.#standing(key, kept) ?? null,
      ...(send === undefined ? {} : { send }),
      sent: kept.sent,
      sentAt:
        kept.sent === null || kept.sentAt === null || ahead === undefined
          ? null
          : Math.max(0, Math.round(kept.sentAt + ahead)),
      base: kept.base,
      home: kept.home,
      ...(kept.old ? { old: kept.old } : {}),
    };
  }

  /**
   * Tells every view of `target`'s account on its pull request what its drafts are now, and which of
   * them just `moved` to where their lines are.
   */
  #changed(target: Target, moved?: readonly DraftMove[]): void {
    for (const id of this.#viewsOf(target)) this.#publish(id, moved);
  }

  /** The views open that show `target`'s pull request as its account. */
  #viewsOf({ login, pull }: Target): string[] {
    return [...this.#views].filter((id) => {
      const other = this.#targetOf(id);
      return other !== undefined && sameLogin(other.login, login) && other.pull.equals(pull);
    });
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
    // What was read already may hold one not answered for, now its time can be told.
    for (const { target } of this.#unanswered.values()) {
      if (sameLogin(target.login, login)) this.#options.found?.(target.login, target.pull);
    }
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
