// Submitting a review, in main: the summary, kept through the comments feature's drafts as it's
// typed; and submitting, which only the reader does. `@lo/review`'s pending review plans it, and it
// goes in its turn among the writes to the pull request, comments included, so it's planned from
// your pending review as read after the last one, on the revision that was on screen as it was
// pressed. Pressed, it goes, though its tab closes before its turn comes. Submitting publishes every
// comment your pending review holds, so right before, Lo reads which it holds now: with one that was
// neither shown as it was pressed nor written here, nothing goes, and the reader sees it first.
// The summary is kept until GitHub takes it, and is marked with the text sent, and when, while it's
// sent. When GitHub's answer is lost, the mark stays, a restart included, and once a while has
// passed since it was sent, Lo reads your latest reviews afresh and looks among them for it, by
// GitHub's clock: found, it was submitted, and the summary goes; otherwise the reader is told, and
// may submit it again. A read that can't be made, as while offline, is tried again in a while; one
// GitHub refuses says Lo can't tell, and then only the reader's "Check again" looks again. Until Lo
// knows it wasn't submitted, nothing more is sent. Nothing is ever sent again by itself.
// As Lo quits, what was pressed still goes, for as long as the comments feature waits for the writes
// under way. Each review pressed is kept until it settles (`./pressed.ts`), so a Lo started again
// says one that never went, or that GitHub refused once the window had gone. Nothing here calls
// Electron.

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
  type Poller,
  type PullIdentity,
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
import type { DraftsService, ReviewsService, WriteTurn } from '../../comments/service.ts';
import type { PullTabInfo, Written } from '../../tab/service.ts';
import {
  APPROVED,
  holdsNow,
  IN_A_LAYER,
  QUIT,
  SIGN_IN,
  type KeptReview,
  type ShownComments,
  type Submission,
  type SubmitOutcome,
  type SubmitRefusal,
  type Submitting,
} from '../contract.ts';
import type { Approved, SummaryKept } from '../service.ts';
import type { PressedReview, PressedStore } from './pressed.ts';

/** What submitting uses of an account's poller. */
export type SubmitPoller = Pick<
  Poller,
  'pullRequest' | 'readOnce' | 'readAfresh' | 'pendingReview' | 'writesHeldUntil' | 'cachedRead'
>;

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
  /** `login`'s latest reviews on `pull`, read afresh from GitHub. */
  readonly readReviews: (login: string, pull: PullRef) => Promise<ReviewsRead>;
  readonly publish: (submission: Submission) => void;
  /** Another summary would go with `login`'s approval of `pull` now ({@link Submitter.summaryOf}). */
  readonly summaryChanged: (pull: PullRef, login: string) => void;
  /** GitHub took an approval of `login`'s on `pull`, or whether it did can't be told, or can again. */
  readonly approvalChanged: (pull: PullRef, login: string) => void;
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
 * How many times Lo tries to read your reviews, looking for one whose answer was lost, before it
 * says it can't tell, and "Check again" looks once more.
 */
export const LOOKS = 3;

/**
 * How much earlier than it was sent, by GitHub's clock, GitHub may say a review was submitted: its
 * times, and the `Date` its clock is read from, are to the second, and the answer took a while.
 */
export const CLOCK_SLACK = 5_000;

/**
 * How long after GitHub took an approval what it says of the pull request may still be from before it:
 * from then on, a review it doesn't show was taken back.
 */
export const SHOWN_IN = 30_000;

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

/** An approval GitHub took. */
interface Given {
  /** The head it's of. */
  readonly head: string;
  /** When GitHub took it, by this computer's clock. */
  readonly at: number;
  /** What your review of that head said before it, as Lo had it: what still says so is from before. */
  readonly was: string | undefined;
}

/** What `facts` say of `login`'s latest review, where it's of the pull request's head: its state. */
function yoursOnHead({ pullRequest }: MergeFacts, login: string): string | undefined {
  const { head, reviews } = pullRequest;
  const yours = reviews.findLast((review) => sameLogin(review.author, login));
  return yours?.commit?.toLowerCase() === head.toLowerCase() ? yours.state : undefined;
}

/** A view's account and pull request. */
interface Target {
  readonly login: string;
  readonly pull: PullRef;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether two logins name one account: GitHub's ignore case. */
function sameLogin(a: string | null | undefined, b: string): boolean {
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

/** Why an approval isn't settled yet, or didn't go, once a read of your reviews was made. */
const NOT_SHOWN = 'GitHub doesn’t show your approval yet.';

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
      return `${holdsNow(refusal.review.comments)}.`;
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
    case 'github':
      return refusal.message;
    default:
      refusal satisfies never;
      return 'GitHub returned an error.';
  }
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
 * How many comments `held`, those of a pending review, has that nobody was `shown`, nor `added` here
 * since. A comment that was counted on screen but not listed, its thread not read yet, stands for
 * one of them.
 */
export function unshown(
  held: readonly string[],
  shown: ShownComments,
  added: ReadonlySet<string>,
): number {
  const listed = new Set(shown.ids);
  const others = held.filter((id) => !listed.has(id));
  const written = others.filter((id) => added.has(id)).length;
  const counted = Math.max(0, shown.count - listed.size - written);
  return Math.max(0, others.length - written - counted);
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
 * do, or `null` for one whose verdict Lo can't name, and its commit; nothing when they don't.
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
  return found && { event: eventOf(found.state), on: found.commit?.toLowerCase() ?? null };
}

export class Submitter {
  readonly #options: SubmitterOptions;
  readonly #now: () => number;
  /** The views heard of, which each hear how submitting on their pull request stands. */
  readonly #views = new Set<string>();
  /** How submitting stands, by account and pull request. */
  readonly #submitting = new Map<string, Submitting>();
  /** What each review pressed is, by account and pull request, while submitting it stands. */
  readonly #pressed = new Map<string, PressedReview>();
  /** Why one pressed before Lo last quit didn't go, by account and pull request, while it stands. */
  readonly #refusals = new Map<string, SubmitRefusal>();
  /** The waits before looking for reviews whose answers were lost. */
  readonly #looking = new Set<ReturnType<typeof setTimeout>>();
  /** Who waits to hear how an approval whose answer was lost settles, by account and pull request. */
  readonly #settling = new Map<string, ((approved: Approved) => void)[]>();
  /** The last approval GitHub took, by account and pull request. */
  readonly #given = new Map<string, Given>();
  /** What your review of the head said as one was sent, by account and pull request. */
  readonly #before = new Map<string, string | undefined>();
  #stopped = false;

  constructor(options: SubmitterOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  /**
   * Takes up the reviews pressed before Lo started that never settled: one that didn't go stands as
   * not submitted, with why, until a tab of its pull request has been told, in a later run of Lo if
   * none is open in this one. One whose answer was lost, as its summary's mark says, is looked for
   * once the wait after it was sent has passed, whatever's on screen.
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
   * What Lo keeps for the submit dialog on view `id`: nothing here waits for GitHub. As it `opens`,
   * your pending review, which goes with it, is read ahead of the tab's other reads, if it hasn't
   * been.
   */
  async dialog(id: string, opens = false): Promise<KeptReview> {
    const target = this.#writing(id);
    const { login, pull } = target;
    // As it's asked, before anything the window types next is kept.
    const kept = this.#options.drafts.summary(login, pull);
    const submitting = this.#standing(keyOf(target), kept?.sent ?? null) ?? null;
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
      ...this.#ofPressed(keyOf(target), submitting),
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
   * before then. Refused where it would submit pending comments the dialog hadn't `shown`, unless you
   * wrote them here since. Never while one is sent, while Lo looks whether one whose answer was lost
   * was submitted, or once Lo can't tell: only a look that finds it wasn't lets it go. `going` is
   * called right before it goes: nothing's sent where that throws.
   */
  async submit(
    id: string,
    on: string,
    event: ReviewEvent,
    body: string,
    shown: ShownComments,
    going?: () => void,
  ): Promise<SubmitOutcome> {
    const info = this.#options.view(id);
    if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
    if (info.run) return { kind: 'refused', refusal: { kind: 'run' } };
    const target = this.#targetOf(id);
    if (!target) return { kind: 'refused', refusal: { kind: 'signIn' } };
    const { login, pull } = target;
    const key = keyOf(target);
    const stands = this.#standing(key, this.#options.drafts.summary(login, pull)?.sent ?? null);
    if (stands === 'sending' || stands === 'checking' || stands === 'unknown') {
      return { kind: 'refused', refusal: { kind: 'busy', why: stands } };
    }
    this.#options.drafts.writesSummary(login, pull, id);
    this.#summaryChanges(target, () => this.#options.drafts.saveSummary(login, pull, body));
    const at = on.toLowerCase();
    this.#press(target, { event, on: at, pending: undefined });
    this.#settled(target, 'sending', null);
    // Its tab may close before its turn comes, and the poller lets go of the pull request then.
    const known = this.#pullOf(target);
    // Said once its turn comes.
    known.catch(() => undefined);
    try {
      return await this.#options.reviews.inTurn(id, async (turn) => {
        const { id: node, head, author } = await this.#pullOf(target, known);
        const own = sameLogin(author, login);
        const review = yourReview(node, turn.review ?? { kind: 'unknown', why: 'not read' });
        const planned = review.submit(event, body, own, at, head);
        const refuse = (refusal: SubmitRefusal): SubmitOutcome => {
          this.#refused(target, refusal);
          return { kind: 'refused', refusal };
        };
        if ('refusal' in planned) return refuse(planRefusal(planned));
        const unseen = await this.#unseen(target, turn, review.pending, shown);
        if (unseen) return refuse(unseen);
        // Nothing in it is news.
        const says = body.trim() !== '' || review.pending !== undefined;
        if (event === 'APPROVE' && !says && (await this.#gave(target, at))) {
          return refuse({ kind: 'approved' });
        }
        this.#before.set(key, await this.#yours(target));
        // From here it may be on GitHub, until GitHub says otherwise: a restart keeps that.
        const sentAt = this.#now();
        this.#options.drafts.markSummarySent(login, pull, body, sentAt);
        this.#press(target, { event, on: at, pending: review.pending?.id });
        let sent;
        try {
          sent = await turn.send(planned, going);
        } catch (error) {
          if (!(error instanceof GithubError) || !error.mayHavePosted()) throw error;
          this.#lost(target, body, sentAt);
          return { kind: 'lost' };
        }
        if ('refusal' in sent) {
          const refused = writeRefusal(sent);
          this.#unsent(target, refused);
          return { kind: 'refused', refusal: refused };
        }
        this.#submitted(target, body, { event, on: at });
        return { kind: 'submitted', event };
      });
    } catch (error) {
      // It didn't go: anything that may have came back as lost.
      this.#options.log(`submitting a review: ${describe(error)}`);
      const refusal = this.#failure(error);
      this.#unsent(target, refusal);
      if (error instanceof IpcError) throw error;
      return { kind: 'refused', refusal };
    }
  }

  /**
   * Looks again whether the review sent from view `id`'s pull request, whose answer was lost, was
   * submitted, as the dialog's "Check again" asks, once Lo couldn't tell: nothing is sent, and
   * submitting is `checking` until a fresh read of your reviews says. Nothing happens while it
   * stands otherwise. Says whether it looks, which it has said is `checking` by then.
   */
  check(id: string): boolean {
    const target = this.#targetOf(id);
    return target !== undefined && this.look(target.login, target.pull);
  }

  /** {@link Submitter.check}, for the review `login` sent to `pull`, whichever views show it. */
  look(login: string, pull: PullRef): boolean {
    const target = { login, pull };
    if (this.#stopped || this.#submitting.get(keyOf(target)) !== 'unknown') return false;
    const kept = this.#options.drafts.summary(login, pull);
    if (kept?.sent == null) return false;
    this.#lost(target, kept.sent, kept.sentAt ?? kept.savedAt);
    return true;
  }

  /**
   * Whether GitHub took an approval of `pull`'s head from `login` that `read` may be from before of. A
   * review of yours that `read` has of it, other than one from before, came after: as dismissed, or
   * asking for changes.
   */
  given(login: string, pull: PullRef, { value, fetchedAt }: Cached<MergeFacts>): boolean {
    const given = this.#given.get(keyOf({ login, pull }));
    if (given?.head !== value.pullRequest.head.toLowerCase()) return false;
    if (fetchedAt > given.at + SHOWN_IN) return false;
    const now = yoursOnHead(value, login);
    return now === undefined || now === given.was || now === STATES.APPROVE;
  }

  /** Whether Lo can't tell yet whether GitHub took the last review `login` sent to `pull`. */
  unsure(login: string, pull: PullRef): boolean {
    const sent = this.#options.drafts.summary(login, pull)?.sent ?? null;
    const stands = this.#standing(keyOf({ login, pull }), sent);
    return stands === 'checking' || stands === 'unknown';
  }

  /** Whether `target`'s account approved `head` a moment ago, as far as anything read since says. */
  async #gave(target: Target, head: string): Promise<boolean> {
    if (this.#given.get(keyOf(target))?.head !== head) return false;
    const read = await this.#facts(target);
    return !read || this.given(target.login, target.pull, read);
  }

  /** What `target`'s review of the head says, as Lo last read it. */
  async #yours(target: Target): Promise<string | undefined> {
    const read = await this.#facts(target);
    return read && yoursOnHead(read.value, target.login);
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

  /** Runs `change` to the summary on `target`, and says so where another then goes with an approval. */
  #summaryChanges({ login, pull }: Target, change: () => void): void {
    const kept = () => keptAs(this.#options.drafts.summary(login, pull)?.text);
    const was = kept();
    change();
    if (kept() !== was) this.#options.summaryChanged(pull, login);
  }

  /**
   * Approves `head`, the revision on screen in view `id`, as approve and ship does: submitted as the
   * dialog submits, with the summary kept, and no pending comment that was neither `shown` nor written
   * here since. Nor once Lo knows of a newer push, which the merge after it would refuse, nor right
   * after GitHub took one of `head` ({@link Submitter.given}). A summary holding a file that may still
   * be on its way in isn't sent from here. When GitHub's answer is lost, it resolves once a read of your
   * reviews says how it went. `going` is called right before it goes.
   */
  async approve(
    id: string,
    head: string,
    shown: ShownComments,
    going?: () => void,
  ): Promise<Approved> {
    const target = this.#targetOf(id);
    const kept = target && this.#options.drafts.summary(target.login, target.pull)?.text;
    if (keptAs(kept) === 'uploading') {
      return notApproved('A file in your summary is still uploading.');
    }
    let outcome: SubmitOutcome;
    try {
      if (target && (await this.#pullOf(target)).head.toLowerCase() !== head.toLowerCase()) {
        return notApproved('A newer revision is on GitHub.');
      }
      if (target && (await this.#gave(target, head.toLowerCase()))) {
        return notApproved(approvalRefusal({ kind: 'approved' }));
      }
      outcome = await this.submit(id, head, 'APPROVE', kept ?? '', shown, going);
    } catch (error) {
      return notApproved(describe(error));
    }
    switch (outcome.kind) {
      case 'submitted':
        return { kind: 'approved' };
      case 'refused':
        return notApproved(approvalRefusal(outcome.refusal));
      case 'lost':
        return target
          ? this.settled(target.login, target.pull)
          : { kind: 'unknown', why: NO_ANSWER };
      default:
        outcome satisfies never;
        return { kind: 'unknown', why: NO_ANSWER };
    }
  }

  /**
   * How the review `login` sent to `pull`, whose answer was lost, settles as an approval, the next time
   * it does: as a read of your reviews says, that Lo can't tell, or that it quits before it can.
   */
  settled(login: string, pull: PullRef): Promise<Approved> {
    const key = keyOf({ login, pull });
    return new Promise((resolve) => {
      if (this.#stopped) resolve({ kind: 'unknown', why: NO_ANSWER });
      else this.#settling.set(key, [...(this.#settling.get(key) ?? []), resolve]);
    });
  }

  /** Why a review didn't go, for the `error` it met: once Lo quits, that. */
  #failure(error: unknown): SubmitRefusal {
    return this.#stopped ? QUITTING : { kind: 'github', message: describe(error) };
  }

  /** Forgets what `login` pressed, as the account is removed. */
  forget(login: string): void {
    this.#options.pressed.forget(login);
  }

  /**
   * Looks for nothing more, and tells nothing more, as Lo quits. What was pressed still goes in its
   * turn, while the comments feature waits for it.
   */
  stop(): void {
    this.#stopped = true;
    for (const timer of this.#looking) clearTimeout(timer);
    this.#looking.clear();
    for (const waiting of this.#settling.values()) {
      for (const resolve of waiting) resolve({ kind: 'unknown', why: NO_ANSWER });
    }
    this.#settling.clear();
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
   * Why submitting `pending` can't go in `turn`, if it can't: it holds a comment now that was
   * neither `shown` nor written here since, so your pending review and the threads are read again
   * for the reader to see it; or Lo couldn't read which it holds.
   */
  async #unseen(
    { login, pull }: Target,
    { added }: WriteTurn,
    pending: PendingReview | undefined,
    shown: ShownComments,
  ): Promise<SubmitRefusal | undefined> {
    if (!pending) return undefined;
    const poller = await this.#options.poller(login);
    let held: readonly string[];
    try {
      const read = (client: GithubClient) => pendingComments(client, pending.id);
      held = await poller.readOnce(read, undefined, 'foreground');
    } catch (error) {
      this.#options.log(`reading what your pending review holds: ${describe(error)}`);
      return this.#stopped ? QUITTING : { kind: 'pendingUnknown' };
    }
    if (unshown(held, shown, added) === 0) return undefined;
    poller.readAfresh(pull, PENDING_REVIEW);
    poller.readAfresh(pull, REVIEW_THREADS);
    const { id, commit } = pending;
    return {
      kind: 'pendingUnseen',
      review: { id, commit: commit ?? null, comments: held.length },
    };
  }

  /** The review sent with the summary `sent` was submitted: the summary goes, unless it changed. */
  #submitted(target: Target, sent: string, submitted: Submission['submitted']): void {
    const { login, pull } = target;
    const key = keyOf(target);
    if (submitted?.event === 'APPROVE' && submitted.on !== null) {
      const was = this.#before.get(key);
      this.#given.set(key, { head: submitted.on, at: this.#now(), was });
    } else if (submitted?.event !== 'COMMENT') {
      // It took the approval's place, or Lo can't tell what it says.
      this.#given.delete(key);
    }
    this.#summaryChanges(target, () => {
      const kept = this.#options.drafts.summary(login, pull);
      if (kept && sameCommentText(kept.text, sent)) this.#options.drafts.takeSummary(login, pull);
      else this.#options.drafts.markSummarySent(login, pull, null, this.#now());
    });
    this.#settled(target, null, submitted);
  }

  /** The review wasn't submitted, for `refusal`: the summary stays, as it is. */
  #unsent(target: Target, refusal: SubmitRefusal): void {
    this.#options.drafts.markSummarySent(target.login, target.pull, null, this.#now());
    this.#refused(target, refusal);
  }

  /**
   * The review pressed on `target` didn't go, for `refusal`, which who pressed it hears from its
   * answer, or, with the window gone as Lo quits, from a Lo started again.
   */
  #refused(target: Target, refusal: SubmitRefusal): void {
    if (this.#stopped) this.#options.pressed.refused(target.login, target.pull, refusal);
    else this.#settled(target, null, null);
  }

  /** Keeps `review`, as it was pressed on `target`, until it settles. */
  #press(target: Target, review: PressedReview): void {
    const key = keyOf(target);
    this.#pressed.set(key, review);
    this.#refusals.delete(key);
    this.#options.pressed.keep(target.login, target.pull, review);
  }

  /** What the review pressed at `key` is, while submitting stands as `state`, and why it didn't go. */
  #ofPressed(key: string, state: Submitting | null): Pick<Submission, 'review' | 'refusal'> {
    const pressed = state === null ? undefined : this.#pressed.get(key);
    return {
      review: pressed ? { event: pressed.event, on: pressed.on } : null,
      refusal: (state === 'notSubmitted' && this.#refusals.get(key)) || null,
    };
  }

  /**
   * GitHub's answer to the review sent with the summary `sent`, at `sentAt` by this computer's
   * clock, was lost: the summary stays marked sent, and submitting is `checking` until Lo knows.
   * Once the wait after it was sent has passed, Lo reads your reviews afresh, then, and looks for
   * it. When the read can't be made, as while offline, it stays `checking` and Lo tries again in a
   * while, {@link LOOKS} times in all, and then it's `unknown`.
   */
  #lost(target: Target, sent: string, sentAt: number): void {
    const { login, pull } = target;
    const settleAfter = this.#options.settleAfter ?? SETTLE_AFTER;
    const retryAfter = this.#options.retryAfter ?? RETRY_AFTER;
    this.#settled(target, 'checking', null);
    // Settled, or sent again, meanwhile: what's found says nothing of it.
    const still = () =>
      !this.#stopped && this.#options.drafts.summary(login, pull)?.sentAt === sentAt;
    let looks = 0;
    const look = async (): Promise<void> => {
      if (!still()) return;
      looks += 1;
      let read: ReviewsRead;
      try {
        read = await this.#options.readReviews(login, pull);
      } catch (error) {
        if (!still()) return;
        if ((!(error instanceof GithubError) || error.isWaitable()) && looks < LOOKS) {
          later(retryAfter);
          return;
        }
        this.#options.log(`looking whether a review was submitted: ${describe(error)}`);
        this.#settled(target, 'unknown', null);
        return;
      }
      if (!still()) return;
      // When it was sent, by GitHub's clock.
      const sentThere = sentAt + (read.ahead ?? 0);
      const asked = this.#pressed.get(keyOf(target));
      const found = submittedAmong(read.reviews, sent, sentThere, asked);
      if (found) {
        this.#submitted(target, sent, found);
        return;
      }
      this.#options.drafts.markSummarySent(login, pull, null, this.#now());
      this.#settled(target, 'notSubmitted', null);
    };
    const later = (wait: number): void => {
      if (this.#stopped) return;
      const timer = setTimeout(() => {
        this.#looking.delete(timer);
        look().catch((error: unknown) => {
          this.#options.log(`looking whether a review was submitted: ${describe(error)}`);
          if (still()) this.#settled(target, 'unknown', null);
        });
      }, wait);
      this.#looking.add(timer);
    };
    later(Math.max(0, sentAt + settleAfter - this.#now()));
  }

  /**
   * How submitting stands at `key`, the summary marked sent with `sent` if it is: as Lo is
   * sending it, or, for one marked sent before Lo started, `checking` until a read settles it.
   */
  #standing(key: string, sent: string | null): Submitting | undefined {
    return this.#submitting.get(key) ?? (sent === null ? undefined : 'checking');
  }

  /** Submitting on `target` stands as `now`, or not at all, and `submitted` was, if anything. */
  #settled(target: Target, now: Submitting | null, submitted: Submission['submitted']): void {
    const { login, pull } = target;
    const key = keyOf(target);
    const unsure = this.unsure(login, pull);
    if (now === null) this.#submitting.delete(key);
    else this.#submitting.set(key, now);
    // Settled, it's nothing for a Lo started again. One from before Lo last quit is once it's told.
    if (now === null || (now === 'notSubmitted' && !this.#refusals.has(key))) {
      this.#options.pressed.drop(login, pull);
    }
    if (now === null) {
      this.#pressed.delete(key);
      this.#refusals.delete(key);
    }
    if (submitted || this.unsure(login, pull) !== unsure) {
      this.#options.approvalChanged(pull, login);
    }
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
    const pressed = this.#ofPressed(keyOf(target), state);
    try {
      this.#options.publish({ id, repo, number, state, ...pressed, submitted });
      if (pressed.refusal) this.#options.pressed.drop(target.login, target.pull);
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
