// Submitting a review, in main: the summary, kept through the comments feature's drafts as it's
// typed; and submitting, which only the reader does. `@lo/review`'s pending review plans it, and it
// goes in its turn among the writes to the pull request, comments included, so it's planned from
// your pending review as read after the last one, on the revision that was on screen as it was
// pressed. Pressed, it goes, though its tab closes before its turn comes. Submitting publishes every
// comment your pending review holds, so right before, Lo reads which it holds now: with one that
// wasn't listed as it was pressed, nothing goes, and the reader sees it first, or,
// where GitHub leaves it out of what it gives Lo, is told to submit the review there. Nor does it go
// with fewer than were listed: while Lo looks for one whose answer was lost, the review waits, in its
// turn, so what's written since goes after it, until the reader takes it back, and where that one
// wasn't sent, or can't be told of, the review isn't either. One that hasn't left within 30 seconds of
// its press, or of the last answer it waited for, never goes, and is refused then, its turn come or
// not: by then it would be a surprise.
// The summary is kept until GitHub takes it, and is marked with the text sent, and when, while it's
// sent. When GitHub's answer is lost, the mark stays, a restart included, and once a while has
// passed since it was sent, Lo reads your latest reviews afresh and looks among them for it, by
// GitHub's clock: found, it was submitted, and the summary goes; still not there once GitHub would show
// it, the reader is told, and may submit it again. A read that can't be made, as while offline, is
// tried again in a while; one GitHub refuses says Lo can't tell, and then only the reader's "Check
// again" looks again. Until Lo knows it wasn't submitted, nothing more is sent. Nothing is ever sent
// again by itself.
// An approval GitHub took counts from then on, whatever a read that may be from before it says, so
// nothing approves that revision again by mistake. A request for changes counts from its press, and
// goes on counting while Lo can't tell whether GitHub took it, so nothing merges past it. What the
// merge needs leaves a dismissed review out, as it does one GitHub doesn't show yet, so where it shows
// none of yours for long, Lo asks GitHub for your reviews, which say which it is.
// As Lo quits, what was pressed still goes, for as long as the comments feature waits for the writes
// under way. Each review pressed is kept until it settles (`./pressed.ts`), and one that didn't go
// until a page has been told: the one that pressed it hears from its answer, and once that has gone
// with its window, or crashed, the next one asks as it loads (`Submitter.unsaid`), in a later run of
// Lo too. Another feature that asked for one, as approve and ship does, says that itself, so nothing
// here says it again. Nothing here calls Electron.

import {
  GithubError,
  MERGE_FACTS,
  PENDING_REVIEW,
  PullRef,
  REVIEW_THREADS,
  describeReviewRefusal,
  pendingComments,
  pullIdentity,
  type Cached,
  type GithubClient,
  type MergeFacts,
  type PendingComments,
  type Poller,
  type PullIdentity,
  type ReviewThreadList,
  type ReviewWriteRefusal,
} from '@lo/github';
import {
  REVIEW_EVENTS,
  sameCommentText,
  yourReview,
  type PendingReview,
  type ReviewEvent,
  type ReviewRefusal,
} from '@lo/review';

import { IpcError } from '../../../ipc/contract.ts';
import type { Page } from '../../../main/pages.ts';
import { QUIT } from '../../comments/contract.ts';
import type {
  DraftsService,
  GoesWith,
  NotWith,
  ReviewsService,
  WriteTurn,
} from '../../comments/service.ts';
import type { YourVerdict } from '../../merge/contract.ts';
import type { PullTabInfo, Written } from '../../tab/service.ts';
import {
  APPROVED,
  CANT_READ,
  CATCHES_UP,
  holdsUnseen,
  changesIn,
  howComments,
  IN_A_LAYER,
  LATE,
  LOOKS,
  SIGN_IN,
  SUMMARY_UNSEEN,
  UPLOADING,
  type KeptReview,
  type ShownComments,
  type Submission,
  type SubmitOutcome,
  type SubmitRefusal,
  type Submitting,
  type UnsaidReview,
} from '../contract.ts';
import type { Approved, Approving, SummaryKept } from '../service.ts';
import type { PressedReview, PressedStore } from './pressed.ts';
import type { Taken, TakenStore } from './taken.ts';

/** What submitting uses of an account's poller. */
export type SubmitPoller = Pick<
  Poller,
  'pullRequest' | 'cachedRead' | 'readOnce' | 'readAfresh' | 'pendingReview' | 'writesHeldUntil'
>;

/** A review pressed, and when it reached main, by this computer's clock: not for one from before Lo started. */
type Pressed = PressedReview & { readonly pressedAt?: number | undefined };

/** The last verdict GitHub took, and when it was {@link Pressed}. */
type LastTaken = Taken & Pick<Pressed, 'pressedAt'>;

/** One of your reviews, as `YourReviews` reads it. */
export interface ReviewNode {
  readonly id: string;
  /** GraphQL's `PullRequestReviewState`: `PENDING`, `COMMENTED`, `APPROVED` and so on. */
  readonly state: string;
  readonly body: string;
  /** When it was submitted, by GitHub's clock; nothing for a pending one. */
  readonly submittedAt: string | null;
  /** The commit it's on, while GitHub has it. */
  readonly commit: string | null;
}

/** One of your verdicts, an approval or a request for changes, as `YourVerdicts` reads it. */
export type Verdict = Pick<ReviewNode, 'id' | 'state'>;

/**
 * Your latest reviews on a pull request, read afresh, and how far GitHub's clock is ahead of this
 * computer's, by that answer's, if GitHub said.
 */
export interface ReviewsRead {
  readonly reviews: readonly ReviewNode[];
  readonly ahead: number | undefined;
}

export interface SubmitterOptions {
  /** What main has of a view now, or nothing once it's closed. */
  readonly view: (id: string) => PullTabInfo | undefined;
  /** What a summary typed as `login` in a view, open or closed since, is kept by. */
  readonly written: (id: string, login: string) => Written | undefined;
  /** The poller of each account, as the accounts feature provides it. */
  readonly poller: (login: string) => Promise<SubmitPoller>;
  /** The comments feature's threads, pending review and writes. */
  readonly reviews: ReviewsService;
  /** The comments feature's drafts, the summary's among them. */
  readonly drafts: DraftsService;
  /** The reviews pressed that haven't settled, for a Lo started again. */
  readonly pressed: Pick<PressedStore, 'list' | 'keep' | 'refused' | 'drop' | 'forget'>;
  /** The last verdict GitHub took of each account's on each pull request, for a Lo started again. */
  readonly taken: Pick<TakenStore, 'list' | 'keep' | 'drop' | 'forget'>;
  /** `login`'s latest reviews on `pull`, read afresh from GitHub. */
  readonly readReviews: (login: string, pull: PullRef) => Promise<ReviewsRead>;
  /** `login`'s latest verdicts on `pull`, dismissed ones too, oldest first, read afresh from GitHub. */
  readonly readVerdicts: (login: string, pull: PullRef) => Promise<readonly Verdict[]>;
  readonly publish: (submission: Submission) => void;
  /** Another summary would go with `login`'s approval of `pull` now ({@link Submitter.summaryOf}). */
  readonly summaryChanged: (pull: PullRef, login: string) => void;
  /** `login`'s last review of `pull` stands anew: on its way, taken, not known to be, or not taken. */
  readonly approvalChanged: (pull: PullRef, login: string) => void;
  /**
   * A review didn't go, or Lo can't tell, and nobody was told: the windows ask which
   * ({@link Submitter.unsaid}).
   */
  readonly refused: () => void;
  /** The view on screen. */
  readonly front: () => string;
  readonly log: (line: string) => void;
  readonly now?: () => number;
  /** How long after sending a review whose answer was lost Lo waits before it looks for it. */
  readonly settleAfter?: number;
  /** How long Lo waits to look again when it couldn't read your reviews, as while offline. */
  readonly retryAfter?: number;
}

/** How long after sending a review whose answer was lost Lo waits before it looks for it. */
export const SETTLE_AFTER = 10_000;

/** How long Lo waits to look again for a review when it couldn't read your reviews. */
export const RETRY_AFTER = 30_000;

/**
 * How much earlier than it was sent, by GitHub's clock, GitHub may say a review was submitted: its
 * times, and the `Date` its clock is read from, are to the second, and the answer took a while.
 */
export const CLOCK_SLACK = 5_000;

/**
 * How long after its press a review may leave for GitHub, in milliseconds, by the clock on the wall,
 * which goes on while the computer sleeps: one that landed as it wakes, or once the reader has gone
 * on, would be a surprise.
 */
export const GOES_IN = 30_000;

/**
 * How long after its press one that waited for an answer may leave: {@link GOES_IN} after that answer,
 * but no later than this.
 */
export const WAITS_IN = 120_000;

/** A review that had ended before its turn came, which was said by then. */
class NeverLeft extends Error {
  constructor() {
    super('The review had ended.');
  }
}

/** What keeps a review from going as it was pressed, in the order it's said. */
const WITHOUT: readonly NotWith[] = [
  'unsent',
  'unsaved',
  'undeleted',
  'unconfirmed',
  'deleted',
  'changed',
];

/**
 * What the reader asked since of a comment in it, which keeps only one that waits, or has: that goes
 * now, not once the review has published the comment as it was.
 */
const SINCE: ReadonlySet<NotWith> = new Set<NotWith>(['deleted', 'changed']);

/** A review Lo never sent, for how long ago it was pressed. */
class TooLate extends GithubError {
  constructor() {
    super({ kind: 'notSent', message: `${LATE}.` });
  }
}

/** The state a submitted review has, by its verdict. */
const STATES: Readonly<Record<ReviewEvent, string>> = {
  COMMENT: 'COMMENTED',
  APPROVE: 'APPROVED',
  REQUEST_CHANGES: 'CHANGES_REQUESTED',
};

/** The verdict a submitted review's state says, if it says one. */
function eventOf(state: string): ReviewEvent | null {
  return REVIEW_EVENTS.find((event) => STATES[event] === state) ?? null;
}

/** The verdict `taken` gives, if it's one Lo knows. */
function verdictOf({ state }: Taken): YourVerdict['event'] | undefined {
  if (state === STATES.APPROVE) return 'APPROVE';
  return state === STATES.REQUEST_CHANGES ? 'REQUEST_CHANGES' : undefined;
}

/** `login`'s latest review, as `facts` have it. None where it was dismissed: GitHub leaves it out. */
function yoursIn({ pullRequest }: MergeFacts, login: string) {
  return pullRequest.reviews.findLast((review) => sameLogin(review.author, login));
}

/** What `facts` say of `login`'s latest review, where it's of `head`, the pull request's: its state. */
function yoursOn(facts: MergeFacts, login: string, head: string): string | undefined {
  if (!sameCommit(facts.pullRequest.head, head)) return undefined;
  const yours = yoursIn(facts, login);
  return sameCommit(yours?.commit, head) ? yours?.state : undefined;
}

/**
 * Whether a read sent at `readAt` that has `shown` as your review may be from before `taken`, as Lo had
 * read it by then. An approval it hadn't read may be too, which would let a merge go past a request for
 * changes, so for one any read may be, until GitHub has caught up.
 */
function mayPredate(shown: string, readAt: number, taken: Taken): boolean {
  if (readAt < taken.at) return true;
  if (readAt > taken.at + CATCHES_UP) return false;
  const { state, was } = taken;
  return verdictOf(taken) === 'REQUEST_CHANGES' || shown === state || was.has(shown);
}

/**
 * Whether `verdicts`, your latest, say `taken` no longer stands: it's among them, and the last of them
 * was dismissed or says otherwise. Without it among them, they're from before it.
 */
function isOver(verdicts: readonly Verdict[], { id, state }: Taken): boolean {
  return verdicts.some((each) => each.id === id) && verdicts.at(-1)?.state !== state;
}

/** A view's account and pull request. */
interface Target {
  readonly login: string;
  readonly pull: PullRef;
}

/** How a review was pressed in the dialog, beside what it says. */
export interface Press {
  /** The page it was pressed in, which says what comes of it. */
  readonly page: Page | undefined;
  /** When, by this computer's clock. */
  readonly at: number;
  /** The comments of your pending review the dialog showed. */
  readonly shown: ShownComments;
  /** Whether the dialog had the summary main keeps. */
  readonly known: boolean;
  /** Another feature that asked for it, as approve and ship does, and says itself what comes of it. */
  readonly asker?: Asker | undefined;
}

/** Another feature that asks for a review. */
interface Asker {
  /** Called right before it goes, in place of a look at the clock: nothing's sent where that throws. */
  readonly going: () => void;
  /** Taken back through it, it never goes, unless it had left by then. */
  readonly signal: AbortSignal;
}

/** Who says what comes of a review another feature asked for: that feature ({@link Press.asker}). */
const ITSELF = 'itself';

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether two logins name one account: GitHub's ignore case. */
function sameLogin(a: string | null | undefined, b: string): boolean {
  return a != null && a.toLowerCase() === b.toLowerCase();
}

/** Whether two names of a commit are one's: GitHub's ignore case. */
function sameCommit(a: string | null | undefined, b: string): boolean {
  return a != null && a.toLowerCase() === b.toLowerCase();
}

/**
 * What marks a placeholder for a file on its way into a comment box, the summary's included: its
 * address, which holds a token made for that upload alone. Only the window can tell whether that
 * upload is still under way, so a summary holding one doesn't go with an approval from here.
 */
const UPLOAD = /lo-upload:[0-9a-f]{16}(?![0-9a-z])/;

/** What `text`, the summary kept, would go with an approval as. */
function keptAs(text: string | undefined): SummaryKept {
  if (text === undefined || text.trim() === '') return 'none';
  return UPLOAD.test(text) ? 'uploading' : 'text';
}

/** A number of minutes or hours, as a clock writes it: "05". */
function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

/** A clock time as the interface writes it: "14:05". */
function clock(at: number): string {
  const time = new Date(at);
  return `${twoDigits(time.getHours())}:${twoDigits(time.getMinutes())}`;
}

/** Why a review isn't confirmed, or didn't go, when GitHub's answer never came. */
const NO_ANSWER = 'GitHub didn’t respond.';

/** Why an approval for approve and ship didn't go whose account was removed before its turn came. */
const REMOVED = 'The account was removed.';

/** Why an approval isn't settled yet, or didn't go, once a read of your reviews was made. */
const NOT_SHOWN = 'GitHub doesn’t show your approval yet.';

/** Why an approval for approve and ship didn't go that was taken back in the dialog. */
const CANCELED: SubmitRefusal = { kind: 'github', message: 'The approval was cancelled.' };

/** Why a review didn't go that Lo quit before. */
const QUITTING: SubmitRefusal = { kind: 'quit' };

/** An approval that didn't go, for `why`. */
function notApproved(why: string): Approved {
  return { kind: 'refused', why };
}

/** Why an approval didn't go, as a reason says it. */
export function approvalRefusal(refusal: SubmitRefusal): string {
  switch (refusal.kind) {
    case 'otherRevision':
      return 'Submit your pending review first.';
    case 'nothingToSubmit':
      return 'Write a summary or a comment first.';
    case 'pendingUnknown':
      return NO_ANSWER;
    case 'pendingUnseen':
      return `${holdsUnseen(refusal.unseen)}.`;
    case 'pendingUnread':
      return `${CANT_READ}.`;
    case 'summaryUnseen':
      return `${SUMMARY_UNSEEN}.`;
    case 'uploading':
      return `${UPLOADING}.`;
    case 'comments':
      return `${howComments(refusal.why, refusal.comments.length, refusal)}.`;
    case 'ownPullRequest':
      return 'Authors can’t approve their own pull request.';
    case 'approved':
      return `${APPROVED}.`;
    case 'paused':
      return `GitHub’s rate limit resets at ${clock(refusal.until)}.`;
    case 'busy':
      return refusal.why === 'unknown'
        ? 'Your last review isn’t confirmed.'
        : 'Your last review is still being submitted.';
    case 'signIn':
      return `${SIGN_IN}.`;
    case 'run':
      return `${IN_A_LAYER}.`;
    case 'quit':
      return `${QUIT}.`;
    case 'late':
      return `${LATE}.`;
    case 'unanswered':
      return NO_ANSWER;
    case 'github':
      return refusal.message;
    default:
      refusal satisfies never;
      return 'GitHub returned an error.';
  }
}

/** An approval that `refusal` stopped. */
function stoppedBy(refusal: SubmitRefusal): Approved {
  const why = approvalRefusal(refusal);
  return refusal.kind === 'pendingUnread'
    ? { kind: 'refused', why, onGithub: true }
    : notApproved(why);
}

/** `@lo/review`'s refusal to plan a review, as the dialog says it. */
export function planRefusal(refusal: ReviewRefusal): SubmitRefusal {
  switch (refusal.refusal) {
    case 'otherRevision':
      return { kind: 'otherRevision', reviewOn: refusal.reviewOn ?? null };
    case 'nothingToSubmit':
      return { kind: 'nothingToSubmit' };
    case 'pendingUnknown':
      return { kind: 'pendingUnknown' };
    case 'ownPullRequest':
      return { kind: 'ownPullRequest' };
    case 'blank':
      return { kind: 'github', message: 'The review is blank.' };
    case 'notLatest':
      return { kind: 'github', message: 'The revision isn’t the latest.' };
    default:
      refusal satisfies never;
      return { kind: 'github', message: 'The review can’t be planned.' };
  }
}

/**
 * How many comments `held`, those of a pending review, has that the reader didn't see: neither
 * listed as they were `shown`, whatever was counted, nor `added` here since they were, or more than
 * were counted.
 */
export function unseen(
  held: readonly string[],
  shown: ShownComments,
  added: ReadonlySet<string>,
): number {
  const listed = new Set(shown.ids);
  const others = held.filter((id) => !added.has(id));
  const unlisted = others.filter((id) => !listed.has(id));
  return Math.max(unlisted.length, others.length - shown.count);
}

/** The comments of your pending review among `threads`, as the poller has them: GitHub shows no others. */
function pendingAmong(threads: ReviewThreadList | undefined): string[] {
  return (threads?.nodes ?? []).flatMap(({ comments }) =>
    (comments.nodes ?? []).flatMap((each) => (each?.state === 'PENDING' ? [each.id] : [])),
  );
}

/**
 * Whether GitHub left out of `threads`, as Lo last read them, one of the comments `held` by a pending
 * review that the reader didn't see, as {@link unseen} counts them: they can't be shown it.
 */
function isLeftOut(
  held: readonly string[],
  shown: ShownComments,
  added: ReadonlySet<string>,
  threads: ReviewThreadList | undefined,
): boolean {
  if (!threads || threads.missing === 0) return false;
  const known = new Set([...shown.ids, ...added, ...pendingAmong(threads)]);
  return held.some((id) => !known.has(id));
}

/** GitHub's refusal of a review, or Lo's while GitHub asked it to hold off, in the core's words. */
export function writeRefusal(refusal: ReviewWriteRefusal): SubmitRefusal {
  if (refusal.refusal === 'paused') return { kind: 'paused', until: refusal.until };
  return { kind: 'github', message: `${describeReviewRefusal(refusal)}.` };
}

/**
 * Whether `reviews` hold the review sent with the summary `sent` at `sentAt`, by GitHub's clock, as
 * `asked`, if Lo knows: its pending review, submitted since, or one submitted no earlier than it
 * was sent, give or take {@link CLOCK_SLACK}, with that summary and verdict. Its verdict, when they
 * do, or `null` for one whose verdict Lo can't name, its commit and its ID; nothing when they don't.
 */
export function submittedAmong(
  reviews: readonly ReviewNode[],
  sent: string,
  sentAt: number,
  asked: Pick<PressedReview, 'event' | 'pending'> | undefined,
): Submission['submitted'] | undefined {
  const found = reviews.find((review) => {
    if (review.state === 'PENDING' || review.submittedAt === null) return false;
    if (asked?.pending !== undefined) return review.id === asked.pending;
    if (Date.parse(review.submittedAt) < sentAt - CLOCK_SLACK) return false;
    if (asked && review.state !== STATES[asked.event]) return false;
    return sent.trim() === '' || sameCommentText(review.body, sent);
  });
  if (!found) return undefined;
  const { id, state, commit } = found;
  return { event: eventOf(state), on: commit?.toLowerCase() ?? null, id };
}

export class Submitter {
  readonly #options: SubmitterOptions;
  readonly #now: () => number;
  /** The views heard of, which each hear how submitting on their pull request stands. */
  readonly #views = new Set<string>();
  /** How submitting stands, by account and pull request. */
  readonly #submitting = new Map<string, Submitting>();
  /** What each review pressed is, by account and pull request, while submitting it stands. */
  readonly #pressed = new Map<string, Pressed>();
  /**
   * The page each was pressed in, which says what comes of it, or {@link ITSELF}, by account and
   * pull request: none for one pressed before Lo started.
   */
  readonly #askers = new Map<string, Page | typeof ITSELF | undefined>();
  /**
   * What was kept as each view first wrote a summary since it last asked for one, by the view: a press
   * before it heard the answer never replaces that, but what it wrote itself it does.
   */
  readonly #wroteOver = new Map<string, string>();
  /** Why one that no window was told of didn't go, by account and pull request, while it stands. */
  readonly #refusals = new Map<string, SubmitRefusal>();
  /** The reviews Lo can't tell of that no window was told so, by account and pull request. */
  readonly #untold = new Set<string>();
  /**
   * What's still to come in its time: a read of GitHub, for a review whose answer was lost or for the
   * merge status, and the end of the time a review pressed has to leave.
   */
  readonly #waits = new Set<ReturnType<typeof setTimeout>>();
  /**
   * The reviews pressed that haven't left, by account and pull request: what has each never go, for
   * why, or, with nothing, as it was taken back.
   */
  readonly #staying = new Map<string, (refusal?: SubmitRefusal) => void>();
  /** Who waits to hear how an approval whose answer was lost settles, by account and pull request. */
  readonly #settling = new Map<string, ((approved: Approved) => void)[]>();
  /**
   * The last approval GitHub took, or request for changes, by account and pull request, before Lo last
   * quit too.
   */
  readonly #taken = new Map<string, LastTaken>();
  /**
   * The last look for whether an approval was dismissed, by account and pull request: after which read
   * of what the merge needs, sent when, and what it's over with.
   */
  readonly #looks = new Map<string, { readonly readAt: number; readonly over: Promise<void> }>();
  /** What your reviews of the head said as one was sent, by account and pull request. */
  readonly #before = new Map<string, ReadonlySet<string>>();
  /**
   * When the answer to each review Lo looks for was lost, by account and pull request: by
   * `performance.now()`, which nobody can set, and which may stand still while the computer sleeps, so
   * Lo looks for longer.
   */
  readonly #lostAt = new Map<string, number>();
  #stopped = false;

  constructor(options: SubmitterOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    for (const { login, pull, taken } of options.taken.list()) {
      this.#taken.set(keyOf({ login, pull }), taken);
    }
  }

  /**
   * Takes up the reviews pressed before Lo started that never settled: one that didn't go stands as
   * not submitted, with why, and is kept until a window has been told. One whose answer was lost, as
   * its summary's mark says, is looked for once the wait after it was sent has passed, whatever's on
   * screen.
   */
  resume(): void {
    for (const { login, pull, refusal, ...review } of this.#options.pressed.list()) {
      const target = { login, pull };
      const key = keyOf(target);
      this.#pressed.set(key, review);
      const sent = this.#options.drafts.summary(login, pull)?.sent ?? null;
      if (sent !== null && !refusal) continue;
      const why = refusal ?? QUITTING;
      if (!refusal) this.#options.pressed.refused(login, pull, why);
      this.#refusals.set(key, why);
      this.#settled(target, 'notSubmitted', null);
    }
    for (const { login, pull, summary } of this.#options.drafts.markedSummaries()) {
      const target = { login, pull };
      if (summary.sent === null || this.#submitting.has(keyOf(target))) continue;
      this.#lost(target, summary.sent, summary.sentAt ?? summary.savedAt);
    }
  }

  /**
   * Follows view `id`, telling it how submitting on its pull request stands: as it opens, and as
   * its account or pull request changes.
   */
  follow(id: string): void {
    if (this.#stopped) return;
    const target = this.#targetOf(id);
    if (!target) {
      this.#views.delete(id);
      return;
    }
    this.#views.add(id);
    const kept = this.#options.drafts.summary(target.login, target.pull);
    this.#publish(id, this.#standing(keyOf(target), kept?.sent ?? null) ?? null, null);
  }

  /**
   * The next review that didn't go, or that Lo can't tell of, that no window has said, for the one
   * that asks to say, once: but for one of the view on screen, whose header says it, as the header of
   * any other will. The rest are kept until they're asked for.
   */
  unsaid(): UnsaidReview | null {
    const front = this.#targetOf(this.#options.front());
    for (const { login, pull, event, on, refusal } of this.#options.pressed.list()) {
      const key = keyOf({ login, pull });
      if (refusal) this.#options.pressed.drop(login, pull);
      else if (!this.#untold.delete(key)) continue;
      if (front && keyOf(front) === key) continue;
      const { owner, name: repo } = pull.repo;
      const { number } = pull;
      return {
        pull: { kind: 'pull', owner, repo, number },
        as: login,
        review: { event, on },
        refusal: refusal ?? null,
      };
    }
    return null;
  }

  /**
   * What Lo keeps for the submit dialog on view `id`: nothing here waits for GitHub. As it `opens`,
   * your pending review, which goes with it, is read ahead of the tab's other reads, if it hasn't
   * been.
   */
  async dialog(id: string, opens = false): Promise<KeptReview> {
    const target = this.#writing(id);
    const { login, pull } = target;
    // As it's asked, before anything the window types next is kept.
    const kept = this.#options.drafts.summary(login, pull);
    this.#wroteOver.delete(id);
    const submitting = this.#standing(keyOf(target), kept?.sent ?? null) ?? null;
    const pressed = this.#ofPressed(target, submitting);
    // The window that asks says it.
    if (pressed.refusal) this.#options.pressed.drop(login, pull);
    const poller = await this.#options.poller(login);
    if (opens) {
      poller.pendingReview(pull, 'foreground').catch((error: unknown) => {
        this.#options.log(`reading the pending review: ${describe(error)}`);
      });
    }
    return {
      login,
      summary: kept ? { text: kept.text, savedAt: kept.savedAt, restored: kept.restored } : null,
      submitting,
      ...pressed,
      pausedUntil: poller.writesHeldUntil() ?? null,
    };
  }

  /**
   * Runs `submit`, with the summary `text` on view `id`'s pull request, and keeps that as the
   * draft of the account that wrote it, `as`, where it's refused before it began, as once the view
   * acts as another account.
   */
  async keeping<T>(id: string, as: string, text: string, submit: () => Promise<T>): Promise<T> {
    try {
      return await submit();
    } catch (error) {
      if (error instanceof IpcError && error.code === 'account') this.draft(id, as, text);
      throw error;
    }
  }

  /**
   * Keeps `text` as the summary on view `id`'s pull request of the account that wrote it, `as`, as
   * typed: blank removes it. Refused where another view has written it since this one closed: what's
   * there is newer.
   */
  draft(id: string, as: string, text: string): void {
    const target = this.#wrote(id, as);
    if (!this.#options.drafts.writesSummary(target.login, target.pull, id)) {
      throw new IpcError('refused', 'It was written in another tab since.');
    }
    const key = keyOf(target);
    if (!this.#wroteOver.has(id)) {
      const before = this.#options.drafts.summary(target.login, target.pull);
      this.#wroteOver.set(id, before?.text ?? '');
    }
    // What's typed after it wasn't submitted says nothing more of it.
    if (this.#submitting.get(key) === 'notSubmitted') this.#settled(target, null, null);
    this.#summaryChanges(target, () =>
      this.#options.drafts.saveSummary(target.login, target.pull, text),
    );
  }

  /**
   * Whether a summary of `as`'s is kept on view `id`'s pull request, unsubmitted as far as Lo knows.
   */
  kept(id: string, as: string): boolean {
    const info = this.#options.view(id);
    if (!info || info.run) return false;
    const { login, pull } = this.#wrote(id, as);
    return (this.#options.drafts.summary(login, pull)?.text ?? '').trim() !== '';
  }

  /**
   * Submits your review of view `id`'s pull request at `on`, the revision that was on screen, with
   * `event` and the summary `body`, in its turn among the writes to it, though the view's tab closes
   * before then, but not once it's {@link GOES_IN} since its `press`. Refused where it would submit
   * pending comments the dialog hadn't shown, unless you wrote them here since, or replace a summary
   * kept that it hadn't got yet and this view didn't write, or go without a comment pressed to go in
   * it that waits for a file, or one it showed that wasn't sent. While Lo looks for one of those whose
   * answer was lost, it's `waiting`, until {@link Submitter.takeBack}, then has {@link GOES_IN} from
   * that answer, and {@link WAITS_IN} in all; for a feature that asked for it, it's refused. One that
   * has waited is refused once you delete or edit a comment it showed, which goes then. Never while one
   * is sent, while Lo looks whether one whose answer was lost was submitted, or once Lo can't tell: only
   * a look that finds it wasn't lets it go.
   */
  async submit(
    id: string,
    on: string,
    event: ReviewEvent,
    body: string,
    press: Press,
  ): Promise<SubmitOutcome> {
    const info = this.#options.view(id);
    if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
    if (info.run) return { kind: 'refused', refusal: { kind: 'run' } };
    const target = this.#targetOf(id);
    if (!target) return { kind: 'refused', refusal: { kind: 'signIn' } };
    const { login, pull } = target;
    const key = keyOf(target);
    const kept = this.#options.drafts.summary(login, pull);
    const busy = this.#busy(target);
    if (busy) return { kind: 'refused', refusal: busy };
    this.#options.drafts.writesSummary(login, pull, id);
    const at = on.toLowerCase();
    const notShown = press.known ? '' : (this.#wroteOver.get(id) ?? kept?.text ?? '');
    if (notShown.trim() !== '') {
      // A second press before the dialog has heard finds what the first kept.
      const has = body.trim() === '' || notShown.endsWith(`\n\n${body}`);
      const both = has ? notShown : `${notShown}\n\n${body}`;
      this.#summaryChanges(target, () => this.#options.drafts.saveSummary(login, pull, both));
      const refusal: SubmitRefusal = { kind: 'summaryUnseen' };
      if (press.page?.listening() !== true) {
        this.#press(target, { event, on: at, pending: undefined }, press);
        this.#refused(target, refusal);
      }
      return { kind: 'refused', refusal };
    }
    // Whatever comes of it: as it's pressed, its window leaves keeping the summary to main.
    this.#summaryChanges(target, () => this.#options.drafts.saveSummary(login, pull, body));
    if (this.#options.reviews.uploading(login, pull)) {
      return { kind: 'refused', refusal: { kind: 'uploading' } };
    }
    // Its window may have held it for a moment since its press, which nothing here knew of.
    const pressedAt = this.#now();
    this.#press(target, { event, on: at, pending: undefined, pressedAt }, press);
    // Its tab may close before its turn comes, and the poller lets go of the pull request then.
    const identity = this.#pullOf(target);
    // Said once its turn comes.
    identity.catch(() => undefined);
    // Once it can't leave, that's said at once, though its turn is still to come.
    let over: SubmitOutcome | undefined;
    const { promise: ended, resolve: ends } = Promise.withResolvers<SubmitOutcome>();
    const { promise: answered, resolve: goesOn, reject: goesNot } = Promise.withResolvers<void>();
    // Said by `ended`, where its turn never comes to hear it.
    answered.catch(() => undefined);
    const never = (refusal?: SubmitRefusal): void => {
      if (over) return;
      over = refusal ? { kind: 'refused', refusal } : { kind: 'takenBack' };
      leaves();
      ends(over);
      goesNot(new NeverLeft());
      if (refusal) this.#options.log(`submitting a review: ${approvalRefusal(refusal)}`);
      try {
        if (refusal) {
          this.#unsent(target, refusal);
          return;
        }
        // It's marked as sent right before it goes.
        this.#unmark(target);
        this.#settled(target, null, null);
      } catch (error) {
        this.#options.log(`keeping why a review didn't go: ${describe(error)}`);
      }
    };
    // Another feature that asked for it has a limit of its own, and says so itself.
    let limit: number;
    let lapsing: ReturnType<typeof setTimeout> | undefined;
    const goesBy = (end: number): void => {
      limit = end;
      this.#cancel(lapsing);
      if (press.asker) return;
      lapsing = this.#after(Math.max(0, end - this.#now()), () => never({ kind: 'late' }));
    };
    goesBy(press.at + GOES_IN);
    this.#staying.set(key, never);
    let waited = false;
    const heard = ({ left, checking, not, changes }: GoesWith): void => {
      const stopped = (why: NotWith | 'checking', ids: readonly string[]) => {
        const of = changesIn(ids.map((comment) => changes.get(comment)));
        never({ kind: 'comments', why, comments: [...ids], ...of });
      };
      const waits = this.#submitting.get(key) === 'waiting';
      const looks = checking.length > 0;
      const stays = waited || looks;
      const why = WITHOUT.find((each) => not[each].length > 0 && (stays || !SINCE.has(each)));
      if (why) stopped(why, not[why]);
      else if (looks && press.asker) stopped('checking', checking);
      else if (looks && this.#stopped) never(QUITTING);
      else if (looks && !waits) {
        waited = true;
        goesBy(press.at + WAITS_IN);
        this.#settled(target, 'waiting', null);
      } else if (!looks && waits) {
        goesBy(Math.min(this.#now() + GOES_IN, press.at + WAITS_IN));
        this.#settled(target, 'sending', null);
      }
      if (left === 0) goesOn();
    };
    const goesWith = this.#options.reviews.goesWith(login, pull, press.shown.ids, heard);
    const takenBack = () => never(CANCELED);
    press.asker?.signal.addEventListener('abort', takenBack);
    /** It has left, or never does: nothing here stops it any more. */
    const leaves = () => {
      press.asker?.signal.removeEventListener('abort', takenBack);
      this.#cancel(lapsing);
      goesWith.stop();
      if (this.#staying.get(key) === never) this.#staying.delete(key);
    };
    // One that waits from the press never says it's on its way first.
    if (goesWith.now.checking.length === 0) this.#settled(target, 'sending', null);
    heard(goesWith.now);
    const stillGoes = () => {
      if (over) throw new NeverLeft();
    };
    const going = () => {
      stillGoes();
      if (press.asker) press.asker.going();
      else if (this.#now() >= limit) throw new TooLate();
      leaves();
    };
    const goes = async (): Promise<SubmitOutcome> => {
      try {
        const write = async (turn: WriteTurn): Promise<SubmitOutcome> => {
          // Its reads would hold up what was pressed since.
          stillGoes();
          const { id: node, head, author } = await this.#pullOf(target, identity);
          const own = sameLogin(author, login);
          const review = yourReview(node, turn.review ?? { kind: 'unknown', why: 'not read' });
          const planned = review.submit(event, body, own, at, head);
          const refuse = (refusal: SubmitRefusal): SubmitOutcome => {
            if (!over) this.#refused(target, refusal);
            return { kind: 'refused', refusal };
          };
          if ('refusal' in planned) return refuse(planRefusal(planned));
          const stops = await this.#unseen(target, turn, review.pending, press.shown);
          if (stops) return refuse(stops);
          // Nothing in it is news.
          const says = body.trim() !== '' || review.pending !== undefined;
          if (event === 'APPROVE' && !says && (await this.#gave(target, at))) {
            // The one before stands, so nothing failed: only who pressed it hears why. It counts from
            // now there, until a read sure to be from after says whether it still does.
            if (!over) {
              this.#settled(target, null, null);
              this.#readMerge(target);
            }
            return { kind: 'refused', refusal: { kind: 'approved' } };
          }
          const before = await this.#said(target, at);
          stillGoes();
          this.#before.set(key, before);
          // From here it may be on GitHub, until GitHub says otherwise: a restart keeps that.
          const sentAt = this.#now();
          this.#options.drafts.markSummarySent(login, pull, body, sentAt);
          this.#press(
            target,
            { event, on: at, pending: review.pending?.id, pressedAt },
            press,
            true,
          );
          let sent;
          try {
            sent = await turn.send(planned, going);
          } catch (error) {
            if (!(error instanceof GithubError) || !error.mayHavePosted()) throw error;
            // No window says what GitHub, or the system, said.
            this.#options.log(`submitting a review, which may have gone: ${describe(error)}`);
            this.#lost(target, body, sentAt);
            return { kind: 'lost' };
          }
          // GitHub asked Lo to hold off, so it never came to leave: how submitting stands is by now of
          // what was pressed since.
          stillGoes();
          if ('refusal' in sent) {
            const refused = writeRefusal(sent);
            this.#unsent(target, refused);
            return { kind: 'refused', refusal: refused };
          }
          const { review: made = null } = sent;
          // GitHub has it, whatever fails here.
          this.#safely(() => this.#submitted(target, body, { event, on: at, id: made }));
          return { kind: 'submitted', event, id: made };
        };
        return await this.#options.reviews.inTurn(id, write, answered);
      } catch (error) {
        // Said already, and another may have been pressed since.
        if (over) return over;
        // It didn't go: anything that may have came back as lost.
        this.#options.log(`submitting a review: ${describe(error)}`);
        const refusal = this.#failure(error);
        this.#unsent(target, refusal);
        if (error instanceof IpcError) throw error;
        return { kind: 'refused', refusal };
      }
    };
    try {
      return await Promise.race([goes(), ended]);
    } finally {
      leaves();
    }
  }

  /** The number of view `id`'s pull request, while the review pressed on it is `waiting`. */
  waitingOn(id: string): number | undefined {
    const target = this.#targetOf(id);
    const waits = target && this.#submitting.get(keyOf(target)) === 'waiting';
    return waits ? target.pull.number : undefined;
  }

  /**
   * Takes back the review pressed on view `id`'s pull request, up to the moment it leaves: it never
   * goes, and its summary stays, as a draft. Says whether it was in time: where it wasn't, it has left,
   * or is over. An approval for approve and ship is refused instead, so nothing merges after it.
   */
  takeBack(id: string): boolean {
    const target = this.#targetOf(id);
    const key = target && keyOf(target);
    const never = key === undefined ? undefined : this.#staying.get(key);
    if (key === undefined || !never) return false;
    never(this.#askers.get(key) === ITSELF ? CANCELED : undefined);
    return true;
  }

  /**
   * Looks again whether the review sent from view `id`'s pull request, whose answer was lost, was
   * submitted, as the dialog's "Check again" asks, once Lo couldn't tell: nothing is sent, and
   * submitting is `checking` until a fresh read of your reviews says. Nothing happens while it
   * stands otherwise. Says whether it looks, which it has said is `checking` by then.
   */
  check(id: string): boolean {
    const target = this.#targetOf(id);
    return target !== undefined && this.#lookAgain(target, true);
  }

  /** {@link Submitter.check}, for the review `login` sent to `pull`, whichever views show it. */
  look(login: string, pull: PullRef): boolean {
    return this.#lookAgain({ login, pull }, false);
  }

  /** {@link Submitter.check} on `target`, asked for in the `dialog` or not. */
  #lookAgain(target: Target, dialog: boolean): boolean {
    const key = keyOf(target);
    if (this.#stopped || this.#submitting.get(key) !== 'unknown') return false;
    const kept = this.#options.drafts.summary(target.login, target.pull);
    if (kept?.sent == null) return false;
    // A window says what this look finds, whoever asked for the review.
    if (dialog && this.#askers.get(key) === ITSELF) this.#askers.delete(key);
    this.#lost(target, kept.sent, kept.sentAt ?? kept.savedAt);
    return true;
  }

  /**
   * The verdict of `login`'s on `pull` that `read` may be from before of: a request for changes from its
   * press, until it's known not to have gone, or the last that GitHub took. A review of yours that `read`
   * has of the same revision, other than one that may be from before ({@link mayPredate}), came after.
   * One that has none says nothing of the verdict however late it's sent: GitHub doesn't show it yet, or
   * it was dismissed. Sent late, it has Lo ask which, and the verdict counts until GitHub says it was.
   */
  verdict(
    login: string,
    pull: PullRef,
    { value, fetchedAt }: Cached<MergeFacts>,
  ): YourVerdict | undefined {
    const target = { login, pull };
    const asks = this.#asks(target);
    if (asks) return { event: 'REQUEST_CHANGES', on: asks.on };
    const taken = this.#taken.get(keyOf(target));
    const event = taken && verdictOf(taken);
    if (!event) return undefined;
    // An approval is of its head alone. GitHub keeps a request for changes through a push.
    const stays = event === 'REQUEST_CHANGES';
    if (!stays && !sameCommit(value.pullRequest.head, taken.head)) return undefined;
    const yours = yoursIn(value, login);
    const shown = sameCommit(yours?.commit, taken.head) ? yours?.state : undefined;
    if (shown !== undefined && !mayPredate(shown, fetchedAt, taken)) return undefined;
    if (shown === undefined && fetchedAt > taken.at + CATCHES_UP) {
      // One of a later push's.
      if (stays && yours) return undefined;
      this.#lookDismissed(target, taken, fetchedAt);
    }
    return { event, on: taken.head };
  }

  /** The request for changes on its way to `target`, or that Lo can't tell of. */
  #asks(target: Target): Pressed | undefined {
    const pressed = this.#pending(target) && this.#pressed.get(keyOf(target));
    return pressed?.event === 'REQUEST_CHANGES' ? pressed : undefined;
  }

  /** {@link Submissions.requested}. */
  requested(login: string, pull: PullRef, since: number): boolean {
    const target = { login, pull };
    const taken = this.#taken.get(keyOf(target));
    const asked =
      this.#asks(target) ?? (taken && verdictOf(taken) === 'REQUEST_CHANGES' ? taken : undefined);
    return asked?.pressedAt !== undefined && asked.pressedAt >= since;
  }

  /** {@link Submissions.stands}. */
  stands(login: string, pull: PullRef, shown: boolean, readAt: number): boolean {
    const target = { login, pull };
    if (this.#asks(target)) return true;
    const taken = this.#taken.get(keyOf(target));
    if (!taken || verdictOf(taken) !== 'REQUEST_CHANGES') return false;
    return shown || readAt <= taken.at + CATCHES_UP;
  }

  /**
   * Asks GitHub whether `taken`, `target`'s verdict, was dismissed, or a later one took its place,
   * once for each read of what the merge needs that shows none, sent at `readAt`, and one at a time:
   * then it counts no more.
   */
  #lookDismissed(target: Target, taken: Taken, readAt: number): void {
    const key = keyOf(target);
    const last = this.#looks.get(key);
    if (this.#stopped || (last && last.readAt >= readAt)) return;
    const look = async (): Promise<void> => {
      await last?.over;
      if (this.#stopped || this.#taken.get(key) !== taken) return;
      try {
        const verdicts = await this.#options.readVerdicts(target.login, target.pull);
        if (this.#stopped || this.#taken.get(key) !== taken || !isOver(verdicts, taken)) return;
        this.#taken.delete(key);
        this.#safely(() => this.#options.taken.drop(target.login, target.pull));
        this.#options.approvalChanged(target.pull, target.login);
      } catch (error) {
        this.#options.log(`looking whether a verdict was dismissed: ${describe(error)}`);
      }
    };
    this.#looks.set(key, { readAt, over: look() });
  }

  /** {@link Submissions.onItsWay}. */
  onItsWay(login: string, pull: PullRef): ReviewEvent | undefined {
    const target = { login, pull };
    return this.#pending(target) === 'sending'
      ? this.#pressed.get(keyOf(target))?.event
      : undefined;
  }

  /** Whether Lo can't tell yet whether GitHub took the last review `login` sent to `pull`. */
  unsure(login: string, pull: PullRef): boolean {
    const stands = this.#pending({ login, pull });
    return stands === 'checking' || stands === 'unknown';
  }

  /**
   * Whether `target`'s account approved `head`, as Lo last read it, or, where that may be from before
   * what it sent, as that says, unless GitHub says it was dismissed since.
   */
  async #gave(target: Target, head: string): Promise<boolean> {
    const { login, pull } = target;
    const key = keyOf(target);
    const read = await this.#facts(target);
    const shown = read && yoursOn(read.value, login, head);
    const taken = this.#taken.get(key);
    if (taken?.head !== head) return shown === STATES.APPROVE;
    if (read && shown !== undefined && !mayPredate(shown, read.fetchedAt, taken)) {
      return shown === STATES.APPROVE;
    }
    if (taken.state !== STATES.APPROVE) return false;
    if (read && this.verdict(login, pull, read)) await this.#looks.get(key)?.over;
    return this.#taken.get(key) === taken;
  }

  /**
   * What a read of `target`'s review of `head` may still say from before the one about to go: what it
   * says as Lo last read it, and what those Lo sent of it say, which that read may be from before of.
   */
  async #said(target: Target, head: string): Promise<ReadonlySet<string>> {
    const read = await this.#facts(target);
    const shown = read && yoursOn(read.value, target.login, head);
    const taken = this.#taken.get(keyOf(target));
    const sent = taken?.head === head ? [taken.state, ...taken.was] : [];
    return new Set(shown === undefined ? sent : [shown, ...sent]);
  }

  /** What `target`'s merge needs, its reviews among it, as Lo last read it, if a tab shows it still. */
  async #facts({ login, pull }: Target): Promise<Cached<MergeFacts> | undefined> {
    return (await this.#options.poller(login)).cachedRead(pull, MERGE_FACTS);
  }

  /** What would go with an approval from view `id` as its summary, as {@link Submitter.approve} sends it. */
  summaryOf(id: string): SummaryKept {
    const target = this.#targetOf(id);
    return keptAs(target && this.#options.drafts.summary(target.login, target.pull)?.text);
  }

  /** {@link Submissions.uploading}. */
  uploading(id: string): string | undefined {
    const target = this.#targetOf(id);
    if (!target) return undefined;
    if (this.summaryOf(id) === 'uploading') return 'A file in your summary is still uploading.';
    const { login, pull } = target;
    return this.#options.reviews.uploading(login, pull) ? `${UPLOADING}.` : undefined;
  }

  /** Runs `change` to the summary on `target`, and says so where another then goes with an approval. */
  #summaryChanges({ login, pull }: Target, change: () => void): void {
    const kept = () => keptAs(this.#options.drafts.summary(login, pull)?.text);
    const was = kept();
    change();
    if (kept() !== was) this.#options.summaryChanged(pull, login);
  }

  /**
   * Approves `head`, the revision on screen in view `id`, as approve and ship does: submitted as the
   * dialog submits, with the summary kept, and no pending comment that wasn't `shown`. Nor once Lo
   * knows of a newer push, which the merge after it would refuse, nor while a file that goes with it
   * may still be on its way in ({@link Submitter.uploading}). Where GitHub took one of `head` before
   * ({@link Submitter.verdict}), that's it, and one with nothing new isn't sent. When GitHub's answer is
   * lost, it resolves once a read of your reviews says how it went. It was pressed at `at`, `going` is
   * called right before it goes, and it's taken back until then through `signal`. Who asks says what
   * comes of it, so nothing here does.
   */
  async approve(id: string, head: string, asked: Approving): Promise<Approved> {
    const { at, shown, going, signal } = asked;
    const target = this.#targetOf(id);
    const kept = target && this.#options.drafts.summary(target.login, target.pull)?.text;
    const uploading = this.uploading(id);
    if (uploading !== undefined) return notApproved(uploading);
    // At the press: one on its way takes the summary with it, which could be while Lo reads below.
    const busy = target && this.#busy(target);
    if (busy) return stoppedBy(busy);
    let outcome: SubmitOutcome;
    try {
      if (target && (await this.#pullOf(target)).head.toLowerCase() !== head.toLowerCase()) {
        return notApproved('A newer revision is on GitHub.');
      }
      if (signal.aborted) return stoppedBy(CANCELED);
      const press = { page: undefined, at, shown, known: true, asker: { going, signal } };
      outcome = await this.submit(id, head, 'APPROVE', kept ?? '', press);
    } catch (error) {
      return notApproved(describe(error));
    }
    switch (outcome.kind) {
      case 'submitted':
        return { kind: 'approved' };
      case 'refused':
        // The one before stands.
        if (outcome.refusal.kind === 'approved') return { kind: 'approved' };
        return stoppedBy(outcome.refusal);
      case 'takenBack':
        return notApproved(REMOVED);
      case 'lost':
        // Nothing looks for it once its account was removed.
        return target && this.unsure(target.login, target.pull)
          ? this.settled(target.login, target.pull)
          : { kind: 'unknown', why: NO_ANSWER };
      default:
        outcome satisfies never;
        return { kind: 'unknown', why: NO_ANSWER };
    }
  }

  /**
   * How the review `login` sent to `pull`, whose answer was lost, settles as an approval, the next time
   * it does: as a read of your reviews says, that Lo can't tell, or that it quits, or the account is
   * removed, before it can.
   */
  settled(login: string, pull: PullRef): Promise<Approved> {
    const key = keyOf({ login, pull });
    return new Promise((resolve) => {
      if (this.#stopped) resolve({ kind: 'unknown', why: NO_ANSWER });
      else this.#settling.set(key, [...(this.#settling.get(key) ?? []), resolve]);
    });
  }

  /** Why a review didn't go, for the `error` it met: that it was too late, or, once Lo quits, that. */
  #failure(error: unknown): SubmitRefusal {
    if (error instanceof TooLate) return { kind: 'late' };
    return this.#stopped ? QUITTING : { kind: 'github', message: describe(error) };
  }

  /**
   * Forgets what `login` pressed, as the account is removed: signed in again, it reviews what it was
   * reviewing. One on its way holds that until its answer has come, or was lost, and one that hasn't
   * left never does.
   */
  forget(login: string): void {
    this.#options.pressed.forget(login);
    this.#options.taken.forget(login);
    const own = `${login.toLowerCase()}|`;
    for (const [key, never] of this.#staying) if (key.startsWith(own)) never();
    const [pressed, askers, refusals] = [this.#pressed, this.#askers, this.#refusals];
    for (const [key, stands] of this.#submitting) {
      if (!key.startsWith(own) || stands === 'sending') continue;
      for (const kept of [
        this.#submitting,
        pressed,
        askers,
        refusals,
        this.#before,
        this.#lostAt,
      ]) {
        kept.delete(key);
      }
      this.#untold.delete(key);
      this.#neverTold(key);
    }
  }

  /**
   * Looks for nothing more, and tells nothing more, as Lo quits. What was pressed still goes in its
   * turn, while the comments feature waits for it, but one that waits for an answer to what goes with
   * it, which a Lo started again says.
   */
  stop(): void {
    this.#stopped = true;
    for (const [key, never] of this.#staying) {
      if (this.#submitting.get(key) === 'waiting') never(QUITTING);
    }
    for (const timer of this.#waits) clearTimeout(timer);
    this.#waits.clear();
    for (const key of this.#settling.keys()) this.#neverTold(key);
  }

  /** Whoever waits to hear how the approval at `key` settles hears that Lo can't tell. */
  #neverTold(key: string): void {
    const waiting = this.#settling.get(key) ?? [];
    this.#settling.delete(key);
    for (const resolve of waiting) resolve({ kind: 'unknown', why: NO_ANSWER });
  }

  /**
   * Which pull request `target` is, as its account last read it, or, where Lo hasn't read it yet or
   * keeps it no more, as `known` says, or a read made now.
   */
  async #pullOf({ login, pull }: Target, known?: Promise<PullIdentity>): Promise<PullIdentity> {
    const poller = await this.#options.poller(login);
    const details = poller.pullRequest(pull)?.details;
    if (details) {
      return { id: details.id, head: details.headRefOid, author: details.author?.login };
    }
    return (
      known ?? poller.readOnce((client) => pullIdentity(client, pull), undefined, 'foreground')
    );
  }

  /**
   * Why submitting `pending` can't go in `turn`, if it can't: it holds a comment now that wasn't
   * listed as it was `shown`, by its ID or the one it was drawn by until GitHub named it, so your
   * pending review and the threads are read again for the reader to see it; or Lo couldn't read which
   * it holds, or can't show one that GitHub left out.
   */
  async #unseen(
    { login, pull }: Target,
    { made }: WriteTurn,
    pending: PendingReview | undefined,
    shown: ShownComments,
  ): Promise<SubmitRefusal | undefined> {
    if (!pending) return undefined;
    const poller = await this.#options.poller(login);
    let held: PendingComments;
    try {
      const read = (client: GithubClient) => pendingComments(client, pending.id);
      held = await poller.readOnce(read, undefined, 'foreground');
    } catch (error) {
      this.#options.log(`reading what your pending review holds: ${describe(error)}`);
      return this.#stopped ? QUITTING : { kind: 'pendingUnknown' };
    }
    const { ids, missing } = held;
    const listed = new Set(shown.ids);
    const added = new Set([...made].flatMap(([id, as]) => (listed.has(as) ? [id] : [])));
    const missed = unseen(ids, shown, added);
    if (missed === 0 && missing === 0) return undefined;
    const threads = poller.cachedRead(pull, REVIEW_THREADS)?.value;
    poller.readAfresh(pull, PENDING_REVIEW);
    poller.readAfresh(pull, REVIEW_THREADS);
    const { id, commit } = pending;
    const review = { id, commit: commit ?? null, comments: ids.length + missing };
    return missing > 0 || isLeftOut(ids, shown, added, threads)
      ? { kind: 'pendingUnread', review }
      : { kind: 'pendingUnseen', review, unseen: missed };
  }

  /** The review sent with the summary `sent` was `submitted`: the summary goes, unless it changed. */
  #submitted(target: Target, sent: string, submitted: Submission['submitted']): void {
    const { login, pull } = target;
    const key = keyOf(target);
    const { event, on, id } = submitted ?? {};
    if (event && event !== 'COMMENT' && on && id) {
      this.#taken.set(key, {
        id,
        state: STATES[event],
        head: on,
        at: this.#now(),
        was: this.#before.get(key) ?? new Set(),
        pressedAt: this.#pressed.get(key)?.pressedAt,
      });
    } else if (event !== 'COMMENT') {
      // It took the last one's place, or Lo can't tell what it says.
      this.#taken.delete(key);
    }
    const { drafts, pressed, taken } = this.#options;
    // Where its mark is gone, so is its account, and nothing of it is kept.
    const marked = drafts.summary(login, pull)?.sent != null;
    const now = marked ? this.#taken.get(key) : undefined;
    const settles = () => {
      pressed.drop(login, pull);
      if (now) taken.keep(login, pull, now);
      else taken.drop(login, pull);
    };
    // A Lo started again that had only some of them would say it wasn't submitted, or offer it again.
    const settled = () => drafts.tookSummary(login, pull, sent, settles);
    this.#summaryChanges(target, () => this.#safely(settled));
    this.#settled(target, null, submitted);
    if (event !== 'COMMENT') this.#readMerge(target);
  }

  /**
   * Reads the merge status of `target` again once it's sure to be from after the verdict GitHub just
   * took, or that Lo just found to stand, a second to spare: a push since may have dropped it, which a
   * read before then can't tell from GitHub not having got to it.
   */
  #readMerge({ login, pull }: Target): void {
    this.#later(CATCHES_UP + 1_000, async () => {
      const poller = await this.#options.poller(login);
      poller.readAfresh(pull, MERGE_FACTS);
    });
  }

  /** The review wasn't submitted, for `refusal`: the summary stays, as it is. */
  #unsent(target: Target, refusal: SubmitRefusal): void {
    this.#unmark(target);
    this.#refused(target, refusal);
  }

  /** The summary on `target` was never submitted, as far as GitHub shows: it may be sent again. */
  #unmark({ login, pull }: Target): void {
    this.#safely(() => this.#options.drafts.markSummarySent(login, pull, null, this.#now()));
  }

  /**
   * Runs `save`, which keeps how a review went. What it throws, as for a full disk, is logged and goes
   * no further: the review went as it did.
   */
  #safely(save: () => void): void {
    try {
      save();
    } catch (error) {
      this.#options.log(`keeping how a review went: ${describe(error)}`);
    }
  }

  /**
   * The review pressed on `target` didn't go, for `refusal`, which the page that pressed it hears
   * from its answer, as whoever else asked for it does. Once that page has gone, another says it, or,
   * as Lo quits, a Lo started again.
   */
  #refused(target: Target, refusal: SubmitRefusal): void {
    if (this.#hears(target)) this.#settled(target, null, null);
    else this.#keep(target, refusal);
  }

  /** Whether who pressed the review on `target`, or asked for it, is there to say what comes of it. */
  #hears(target: Target): boolean {
    const asker = this.#askers.get(keyOf(target));
    // It says so in a Lo started again, too.
    if (asker === ITSELF) return true;
    return !this.#stopped && asker?.listening() === true;
  }

  /** Lo can't tell whether the review sent on `target` was submitted, which some window says. */
  #unknown(target: Target): void {
    const hears = this.#hears(target);
    this.#settled(target, 'unknown', null);
    if (hears) return;
    this.#untold.add(keyOf(target));
    this.#options.refused();
  }

  /** Keeps why the review pressed on `target` didn't go until a window has been told. */
  #keep(target: Target, why: SubmitRefusal): void {
    this.#safely(() => this.#options.pressed.refused(target.login, target.pull, why));
    if (this.#stopped) return;
    this.#refusals.set(keyOf(target), why);
    this.#settled(target, 'notSubmitted', null);
    this.#options.refused();
  }

  /**
   * Keeps `review`, as it was pressed on `target`, until it settles: in the press's page, which says
   * what comes of it. One another feature asked for is kept only once it `goes`, for a Lo started
   * again to look for: until then that feature keeps that it never went.
   */
  #press(target: Target, review: Pressed, { page, asker }: Press, goes = false): void {
    const { login, pull } = target;
    const key = keyOf(target);
    this.#pressed.set(key, review);
    this.#askers.set(key, asker ? ITSELF : page);
    this.#refusals.delete(key);
    if (asker && !goes) this.#options.pressed.drop(login, pull);
    else this.#options.pressed.keep(login, pull, review);
  }

  /**
   * What the review pressed on `target` is, while submitting stands as `state`, why it didn't go, and
   * whether a window is asked to say how it ends.
   */
  #ofPressed(
    target: Target,
    state: Submitting | null,
  ): Pick<Submission, 'review' | 'refusal' | 'untold'> {
    const key = keyOf(target);
    const pressed = state === null ? undefined : this.#pressed.get(key);
    return {
      review: pressed ? { event: pressed.event, on: pressed.on } : null,
      refusal: (state === 'notSubmitted' && this.#refusals.get(key)) || null,
      untold: pressed !== undefined && !this.#hears(target),
    };
  }

  /**
   * GitHub's answer to the review sent with the summary `sent`, at `sentAt` by this computer's
   * clock, was lost: the summary stays marked sent, and submitting is `checking` until Lo knows.
   * Once the wait after it was sent has passed, Lo reads your reviews afresh, then, and looks for
   * it, and again after each such wait while a read may be from before it. GitHub may have taken it
   * until its answer was lost, so only a read sent {@link CATCHES_UP} after that says it wasn't
   * submitted. For one sent before Lo started that's when Lo started: nothing of the last one's was
   * on its way by then. When the read can't be made, as while offline, it stays `checking` and Lo
   * tries again in a while, {@link LOOKS} times in all, and then it's `unknown`. One whose summary has
   * gone meanwhile, with its account, is looked for no more.
   */
  #lost(target: Target, sent: string, sentAt: number): void {
    const { login, pull } = target;
    const key = keyOf(target);
    if (this.#options.drafts.summary(login, pull)?.sent == null) {
      this.#settled(target, null, null);
      return;
    }
    const lostAt = this.#lostAt.get(key) ?? performance.now();
    this.#lostAt.set(key, lostAt);
    const settleAfter = this.#options.settleAfter ?? SETTLE_AFTER;
    const retryAfter = this.#options.retryAfter ?? RETRY_AFTER;
    this.#settled(target, 'checking', null);
    // Settled, or sent again, meanwhile: what's found says nothing of it.
    const still = () =>
      !this.#stopped && this.#options.drafts.summary(login, pull)?.sentAt === sentAt;
    let failed = 0;
    const look = async (): Promise<void> => {
      if (!still()) return;
      const lookedAt = performance.now();
      let read: ReviewsRead;
      try {
        read = await this.#options.readReviews(login, pull);
      } catch (error) {
        if (!still()) return;
        failed += 1;
        if ((!(error instanceof GithubError) || error.isWaitable()) && failed < LOOKS) {
          later(retryAfter);
          return;
        }
        this.#options.log(`looking whether a review was submitted: ${describe(error)}`);
        this.#unknown(target);
        return;
      }
      if (!still()) return;
      // When it was sent, by GitHub's clock.
      const sentThere = sentAt + (read.ahead ?? 0);
      const asked = this.#pressed.get(key);
      const found = submittedAmong(read.reviews, sent, sentThere, asked);
      if (found) {
        this.#submitted(target, sent, found);
        return;
      }
      if (lookedAt < lostAt + CATCHES_UP) {
        later(Math.min(settleAfter, Math.max(0, lostAt + CATCHES_UP - performance.now())));
        return;
      }
      this.#unmark(target);
      // The window that pressed it hears it here, its answer long gone.
      const pressedIn = this.#askers.get(key) !== ITSELF;
      if (pressedIn && this.#hears(target)) this.#settled(target, 'notSubmitted', null);
      else this.#refused(target, { kind: 'unanswered' });
    };
    const later = (wait: number): void =>
      this.#later(wait, () =>
        look().catch((error: unknown) => {
          this.#options.log(`looking whether a review was submitted: ${describe(error)}`);
          if (still()) this.#unknown(target);
        }),
      );
    // No longer than that, though the clock was set back since.
    later(Math.min(settleAfter, Math.max(0, sentAt + settleAfter - this.#now())));
  }

  /** Runs `read` once `wait` milliseconds have passed, unless Lo quits first. */
  #later(wait: number, read: () => Promise<void>): void {
    this.#after(wait, () => {
      read().catch((error: unknown) => this.#options.log(`reading again: ${describe(error)}`));
    });
  }

  /** Runs `then` once `wait` milliseconds have passed, unless it's cancelled or Lo quits first. */
  #after(wait: number, then: () => void): ReturnType<typeof setTimeout> | undefined {
    if (this.#stopped) return undefined;
    const timer = setTimeout(() => {
      this.#waits.delete(timer);
      then();
    }, wait);
    this.#waits.add(timer);
    return timer;
  }

  /** Has what waits for `timer` never run, if there's one. */
  #cancel(timer: ReturnType<typeof setTimeout> | undefined): void {
    if (timer === undefined) return;
    clearTimeout(timer);
    this.#waits.delete(timer);
  }

  /**
   * How submitting stands at `key`, the summary marked sent with `sent` if it is: as Lo is
   * sending it, or, for one marked sent before Lo started, `checking` until a read settles it.
   */
  #standing(key: string, sent: string | null): Submitting | undefined {
    return this.#submitting.get(key) ?? (sent === null ? undefined : 'checking');
  }

  /** How the last review to `target` stands until it's settled: on its way, or Lo can't tell if it went. */
  #pending(target: Target): 'sending' | 'checking' | 'unknown' | undefined {
    const kept = this.#options.drafts.summary(target.login, target.pull);
    const stands = this.#standing(keyOf(target), kept?.sent ?? null);
    if (stands === 'notSubmitted') return undefined;
    return stands === 'waiting' ? 'sending' : stands;
  }

  /** Why no other review goes to `target` now, while one is {@link Submitter.#pending}. */
  #busy(target: Target): SubmitRefusal | undefined {
    const why = this.#pending(target);
    return why && { kind: 'busy', why };
  }

  /** Submitting on `target` stands as `now`, or not at all, and `submitted` was, if anything. */
  #settled(target: Target, now: Submitting | null, submitted: Submission['submitted']): void {
    const { login, pull } = target;
    const key = keyOf(target);
    const was = this.#pending(target);
    if (now === null) this.#submitting.delete(key);
    else this.#submitting.set(key, now);
    if (now !== 'checking' && now !== 'unknown') this.#lostAt.delete(key);
    this.#untold.delete(key);
    // Settled, it's nothing for a Lo started again. One no window was told of is once it's told.
    if (now === null || (now === 'notSubmitted' && !this.#refusals.has(key))) {
      this.#safely(() => this.#options.pressed.drop(login, pull));
    }
    if (now === null) {
      this.#pressed.delete(key);
      this.#askers.delete(key);
      this.#refusals.delete(key);
    }
    if (submitted || this.#pending(target) !== was) this.#options.approvalChanged(pull, login);
    this.#heard(key, now, submitted);
    for (const id of this.#views) {
      const other = this.#targetOf(id);
      if (other && keyOf(other) === key) this.#publish(id, now, submitted);
    }
  }

  /**
   * Tells who waits on an approval whose answer was lost how it settled, once it has: submitted, as
   * an approval or not; found not submitted; or Lo can't tell.
   */
  #heard(key: string, now: Submitting | null, submitted: Submission['submitted']): void {
    const waiting = this.#settling.get(key);
    if (!waiting) return;
    let approved: Approved;
    if (submitted) {
      approved =
        submitted.event === 'APPROVE' ? { kind: 'approved' } : { kind: 'refused', why: NOT_SHOWN };
    } else if (now === 'notSubmitted') {
      approved = { kind: 'refused', why: NOT_SHOWN };
    } else if (now === 'unknown') {
      approved = { kind: 'unknown', why: NOT_SHOWN };
    } else if (now === null) {
      approved = { kind: 'refused', why: NO_ANSWER };
    } else {
      return;
    }
    this.#settling.delete(key);
    for (const resolve of waiting) resolve(approved);
  }

  #publish(id: string, state: Submitting | null, submitted: Submission['submitted']): void {
    const info = this.#options.view(id);
    const target = this.#targetOf(id);
    if (this.#stopped || info === undefined || target === undefined) return;
    const { number } = info;
    const repo = `${info.repository.owner}/${info.repository.name}`;
    const pressed = this.#ofPressed(target, state);
    try {
      this.#options.publish({ id, repo, number, state, ...pressed, submitted });
    } catch (error) {
      this.#options.log(`telling how a review stands: ${describe(error)}`);
    }
  }

  /** The account and pull request view `id` submits as and on, if it can. */
  #targetOf(id: string): Target | undefined {
    const info = this.#options.view(id);
    if (info?.acting?.kind !== 'account' || info.run) return undefined;
    const { owner, name } = info.repository;
    return { login: info.acting.login, pull: new PullRef(owner, name, info.number) };
  }

  /**
   * View `id`'s pull request, and the account `as`, which wrote a summary on it, its tab open or
   * closed since: the one it acts as, or one it did, as before its repository's account was switched.
   */
  #wrote(id: string, as: string): Written {
    const written = this.#options.written(id, as);
    if (written) return written;
    this.#writing(id);
    throw new IpcError('refused', `This tab never acted as ${as}.`);
  }

  /** What view `id` submits as and on, or the refusal of one that can't. */
  #writing(id: string): Target {
    const info = this.#options.view(id);
    if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
    if (info.run) throw new IpcError('refused', IN_A_LAYER);
    const target = this.#targetOf(id);
    if (!target) throw new IpcError('refused', SIGN_IN);
    return target;
  }
}

/** What submitting is kept by: an account's, on a pull request. */
function keyOf({ login, pull }: Target): string {
  return `${login.toLowerCase()}|${pull.key}`;
}
