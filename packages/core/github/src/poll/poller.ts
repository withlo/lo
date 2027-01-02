/**
 * One account's poller: what it watches, when each poll is due, and what each answer changed
 * (`docs/design.md`, "GitHub API").
 *
 * Times are milliseconds: wall-clock times since the Unix epoch, and, for what's due, the config's
 * monotonic clock, which doesn't move while the computer sleeps.
 */

import {
  attachmentTarget,
  uploadAttachment,
  type AttachmentTarget,
  type PreparedAttachment,
  type UploadOptions,
  type UploadRefusal,
} from '../attachments.ts';
import { readRenderedBodies, type RenderedBodies, type RenderedBodiesOptions } from '../bodies.ts';
import { askRuns, runsIn, type RunsSeen } from '../check-runs.ts';
import type { Conditional, GithubClient, HeardLimit, RequestGate, TooFast } from '../client.ts';
import {
  causeOf,
  GithubError,
  MAX_RETRY_AFTER,
  type GithubCause,
  type GithubErrorDetail,
} from '../errors.ts';
import {
  earlyFilesPage,
  readPullFiles,
  requestsLeft,
  type FilesPage,
  type PullFiles,
  type ReadFiles,
} from '../files.ts';
import { unchecked } from '../json.ts';
import { readMergeFacts, type MergeFacts } from '../merge.ts';
import type {
  AsyncMerge,
  AutoMergeRequest,
  AutoMergeState,
  ConversionStep,
  Dequeued,
  GithubStack,
  Jumped,
  MergeChecks,
  MergeRefusal,
  MergeRequest,
  QueueEntry,
  Retarget,
  StepDone,
  Submitted,
} from '../merge-writes.ts';
import {
  isAround,
  isBehind,
  type NeighboursAsk,
  type OpenPullRequestList,
  type ReadNeighbours,
  stackSeed,
  type StackSeed,
} from '../neighbours.ts';
import { pendingReview, type PendingReviewRead } from '../pending.ts';
import { askPull, pullMerged, type PullAsked, type PullSeen, type PullSummary } from '../pulls.ts';
import { readPushHistory, type PushHistory } from '../push-history.ts';
import {
  pullRequest,
  pullRequestCheck,
  type PullRequest,
  type PullRequestCheck,
} from '../queries.ts';
import { RateLimits } from '../rate-limit.ts';
import { PullRef, RepoRef, targetRepo, type Target } from '../refs.ts';
import type { CommentId, ReviewWrite, ReviewWriteRefusal, Sent } from '../review-writes.ts';
import { readPullRequestSidebar, type PullRequestSidebar } from '../sidebar.ts';
import { readStackLayers, type StackLayerList } from '../stack-layers.ts';
import { reviewThreads, type ReviewThreadList } from '../threads.ts';
import { readTimeline, type PullRequestTimeline } from '../timeline.ts';
import type { TrunkRuleList } from '../trunk-rules.ts';
import type { CacheEntry, PollCache } from './cache.ts';
import {
  backoff,
  hasPlenty,
  interval,
  isOnScreen,
  pollConfig,
  rateLimitState,
  type Cooldown,
  type PauseReason,
  type PollConfig,
  type Presence,
  type RateLimitState,
  type Tier,
} from './governor.ts';
import {
  abandoned,
  priorityNow,
  RequestQueue,
  untilGivenUp,
  type ReadPriority,
  type ReadPriorityNow,
} from './queue.ts';
import { SharedPullFiles, type FilesAsker } from './shared-files.ts';
import type { Took } from './took.ts';
import {
  addToStackIn,
  createStackIn,
  dequeueOn,
  disableAutoMergeOn,
  enableAutoMergeOn,
  enqueueOn,
  jumpOn,
  mergeAsyncOn,
  mergeAsyncResultOf,
  retargetIn,
  runConversionStepIn,
  unstackIn,
} from './merge-writes.ts';
import {
  addConversationCommentOn,
  deleteCommentOn,
  editCommentOn,
  resolveThreadOn,
  sendReview,
  type SendHooks,
} from './review-writes.ts';
import {
  CHANGE_LANDS_WITHIN,
  changedBefore,
  MERGE_FACTS,
  PENDING_REVIEW,
  PULL_REQUEST_SIDEBAR,
  PUSH_HISTORY,
  REVIEW_THREADS,
  sameJson,
  STACK_LAYERS,
  stamp,
  stampDate,
  TIMELINE,
  type AnyReadKind,
  type ReadKind,
  type ReadMark,
  type SinceMark,
} from './reads.ts';

/** What a poll found. */
export type PollEvent =
  /**
   * GitHub's REST view of a watched pull request changed: a push, a retitle, a merge or a close.
   * Sent for every watched pull request, the open one included.
   */
  | { kind: 'summary'; pull: PullRef; summary: PullSummary }
  /**
   * The open pull request's cheap check changed, or was made for the first time: its checks'
   * state, review decision, merge state, review threads or merge queue entry, or anything that
   * means its details changed.
   */
  | { kind: 'check'; pull: PullRef; check: PullRequestCheck }
  /** The open pull request's details changed, or were fetched for the first time. */
  | { kind: 'details'; pull: PullRef; details: PullRequest }
  /** The open pull requests around the watched ones of a repository changed. */
  | { kind: 'openPullRequests'; repo: RepoRef; list: OpenPullRequestList }
  /**
   * A watched repository's branch rulesets changed, or were read for the first time:
   * {@link Poller.trunkRules} has them.
   */
  | { kind: 'trunkRules'; repo: RepoRef }
  /**
   * A poll failed for a reason that isn't the network, the rate limit or the token, such as a pull
   * request that's gone or an organization's single sign-on. It's tried again at its next interval.
   */
  | { kind: 'failed'; target: Target; error: GithubErrorDetail }
  /** A poll that failed, as `failed` said, went well since. */
  | { kind: 'recovered'; target: Target }
  /**
   * A read {@link Poller.readCached} keeps for a pull request changed, or was read for the first
   * time, or came from the cache: {@link Poller.cachedRead} has it.
   */
  | {
      kind: 'read';
      pull: PullRef;
      name: string;
      /**
       * It puts right the first read of it, sent before Lo had a check to hold that to, which was
       * from before something the check says: what it adds was there as the reader opened the pull
       * request, so none of it is news.
       */
      amends?: boolean;
    }
  /**
   * A read {@link Poller.readCached} keeps was read again, and GitHub gave the same value:
   * {@link Poller.cachedRead} has it, with when GitHub confirmed it. So what says how old a read
   * is, or that the last one failed, hears that it's current.
   */
  | { kind: 'confirmed'; pull: PullRef; name: string }
  /**
   * A read {@link Poller.readCached} keeps failed for a reason that isn't the network, the rate
   * limit or the token. It's tried again at the open pull request's next interval, waiting longer
   * each time it fails in a row.
   */
  | { kind: 'readFailed'; pull: PullRef; name: string; error: GithubErrorDetail };

/** GitHub couldn't be reached, or the account's token couldn't be read. */
export interface Offline {
  /** When the first request failed. */
  since: number;
  /** When the next request will try. */
  retryAt: number;
  /**
   * Why, as the guide's causes name it ({@link causeOf}): no connection at all (`offline`), no
   * answer in time (`timeout`), a proxy or certificate in the way, or a token that can't be read.
   */
  cause: GithubCause;
  /** What went wrong, as GitHub or the system said it, for Details. */
  error: string;
}

/**
 * How polling is going, for banners (`docs/design.md`, "Rate limit", and "Offline", "Rate limit
 * used up" and "Signed out" under "Errors and edge cases").
 */
export interface PollStatus {
  rateLimit: RateLimitState;
  /** Set while GitHub can't be reached, or the account's token can't be read. */
  offline: Offline | undefined;
  /** GitHub refused the account's token, so nothing is polled until it signs in again. */
  signedOut: boolean;
}

/** How often Lo lists each watched repository's open pull requests now ({@link Poller.listSchedule}). */
export interface ListSchedule {
  /** The time between lists: now, or once Lo lists them again. */
  every: number;
  /**
   * Whether Lo lists them now. It doesn't while the account is signed out, or while the rate limit
   * is very low or used up; a list asked for then waits until it does, but for one that a merge
   * someone pressed waits on while the limit is only very low.
   */
  listing: boolean;
}

/** How much longer than the time between lists one may go unconfirmed, in milliseconds: a minute. */
export const LIST_SLACK = 60_000;

/**
 * Whether a repository's list of open pull requests last confirmed at `listedAt`, where Lo lists them
 * every `listEvery`, is by `now` too old for a merge to go by, as in a tab nobody looked at for an hour.
 */
export function isListOld(
  { listedAt, listEvery }: { readonly listedAt: number; readonly listEvery: number },
  now: number,
): boolean {
  return now - listedAt > listEvery + LIST_SLACK;
}

/**
 * Something Lo read, and when it last asked for it and GitHub confirmed it: when that request was
 * sent, not when it was answered, since what it read may have changed by then.
 */
export interface Cached<T> {
  value: T;
  fetchedAt: number;
}

/** A pull request's details as Lo has them. */
export interface PullRequestAnswer {
  details: PullRequest;
  /** When Lo last asked for them and GitHub confirmed them. */
  fetchedAt: number;
  /**
   * While GitHub can't be reached, how old the details are: they're from the cache, and the app
   * shows them read-only with when they're from (`docs/design.md`, "Offline").
   */
  offlineAge: number | undefined;
}

/**
 * A pause GitHub asked for in a refusal: until a reset it named, a wall-clock time in milliseconds
 * since the Unix epoch, or until a wait from the refusal is over, in milliseconds by the monotonic
 * clock.
 */
type Pause = { clock: 'wall' | 'monotonic'; until: number; reason: PauseReason };

/** A write's result as it came: its value, or what it threw. */
export type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/**
 * A read {@link Poller.readCached} keeps, to run again after a write: by its name, and whether it
 * reads everything again rather than what's new, as for an edit of an item a read of the newest
 * page doesn't reach.
 */
export interface Reread {
  name: string;
  afresh: boolean;
}

/**
 * What a write changes of what Lo keeps of a pull request: its details, each read by its kind, or,
 * as a merge may, all of it. Of a read that's a list, it can say which of what's there it changes,
 * `items`, by their IDs: it adds to the rest at most. Details that are named are fetched again after
 * the write, as a viewed mark changes them and nothing else Lo asks of the pull request.
 */
export type Changes =
  'all' | readonly ('details' | AnyReadKind | { of: AnyReadKind; items: readonly string[] })[];

/** How {@link Poller.writeChanging} runs a write, beyond its turn in the account's queue. */
export interface WriteOptions<T> {
  /**
   * What it changes of each pull request it names. A run of one of those sent before the write ended
   * may have read it as it was, so what it answers of that is never put in place of what's shown:
   * it's read again. What a poll or a run brings of everything else is kept, whenever the write went,
   * so a push, or someone else's comment, shows as soon as it would have. Where only its answer says
   * what it changed, it's worked out from that: `nothing`, as of a merge GitHub took to run later,
   * has nothing read again. One that failed may have changed it all.
   */
  changes: Changes | ((answer: T) => Changes | 'nothing');
  /**
   * What its answer says of the reads {@link Poller.readCached} keeps for each pull request it
   * names, which hold it, and say so, before the write answers. It's laid over what a run sent
   * before the write ended brings too, so nothing the answer said is lost to one.
   */
  took?: ((answer: T) => readonly Took[]) | undefined;
  /**
   * The reads {@link Poller.readCached} keeps to make due at once afterwards, for each pull request
   * the write changes, given its result.
   */
  again?: ((result: Settled<T>) => readonly Reread[]) | undefined;
  /**
   * What the write answers instead of being sent while GitHub has asked Lo to hold off, given when
   * that ends ({@link Poller.writesHeldUntil}). Without it, the write waits until then, and is sent.
   */
  whilePaused?: ((until: number) => T) | undefined;
  /**
   * Whether it creates content, as a comment or a review does, which GitHub limits apart: one GitHub
   * takes ends a run of refusals of content sent too fast.
   */
  content?: boolean | undefined;
  /**
   * Gives the write up: while it waits for its turn or for a pause to end, it's never sent, and
   * none of the requests it's made of is sent once it's given up, though one already sent finishes.
   */
  signal?: AbortSignal | undefined;
  /**
   * A write to send after this one in the same turn, given what this one answered, or nothing: for
   * one that undoes it, which nothing else in the account's queue may go before. It's sent the
   * spacing after this one, and not at all when GitHub has asked Lo to hold off by then. Its answer
   * is taken in as any write's is, then left to whoever made it, and logged when it fails: the
   * write answers what it did, even when making or sending the follow-up throws.
   */
  followUp?: ((answer: T) => ((client: GithubClient) => Promise<unknown>) | undefined) | undefined;
  /** The repository it changes, for a write that makes none of what Lo knows about a target due again. */
  repo?: RepoRef | undefined;
}

/**
 * Who decides whether an account's writes and uploads to a repository may go now, such as whoever
 * keeps which account is on screen. Each is told of as it's asked for and as it's over, and asked
 * about again right before it's sent.
 */
export interface WriteGuard {
  /**
   * A write to `repos` was asked for, as `login`: it's on its way until the function returned is
   * called. Throws, and it's never sent, where it can't be begun.
   */
  began(login: string, repos: readonly RepoRef[]): () => void;
  /** Throws, so a write to `repos` as `login` isn't sent, where it may not go now. */
  check(login: string, repos: readonly RepoRef[]): void;
}

/** The accounts a poller's account is one of: `Accounts` is one. */
export interface PollAccounts {
  /** The account's client. Throws a `GithubError`: `unauthorized` when it's signed out, `tokenUnavailable` when its token can't be read now. */
  client(login: string): Promise<GithubClient>;
  /** Whether there's an account with this login. */
  account(login: string): unknown;
  isSignedOut(login: string): boolean;
  /** Calls `listener` when an account is added, removed or signed out, until the returned function is called. */
  onChange(listener: () => void): () => void;
}

export interface PollerOptions {
  accounts: PollAccounts;
  /** The account the poller polls as. */
  login: string;
  cache: PollCache;
  config?: Partial<PollConfig> | undefined;
  /**
   * Reads the open pull requests around the watched ones of a repository, which their stacks are
   * found among, and its rulesets. Without it, neither is read.
   */
  readNeighbours?: ReadNeighbours | undefined;
  /**
   * Notes the heads a poll saw of a pull request, at `at`, for its revisions: called once for each
   * answer that brings them anew.
   */
  seen?:
    | ((login: string, pull: PullRef, heads: readonly string[], at: number) => Promise<void>)
    | undefined;
  /** Decides whether each write and upload may go. Without it, every one may. */
  guard?: WriteGuard | undefined;
  /** Where the poller says what it did that's worth a line in a log. */
  log?: ((message: string) => void) | undefined;
}

/**
 * How long requests go one at a time after GitHub's secondary limits kicked in and the pause it asked
 * for is over, in milliseconds.
 */
const SLOW_AFTER_SECONDARY = 10 * 60_000;
/** How long GitHub's servers get to have a push, before the stack it moved is read again: 2 s. */
const CATCH_UP_AFTER = 2000;
/** How long after the last of a burst of writes the stack trees that show its pull requests read their layers again. */
const WRITES_READ_BACK_AFTER = 2000;
/**
 * How long the summary a tab read as it opened a pull request stands in for the GET of the first
 * poll that follows, in milliseconds.
 */
const SUMMARY_FRESH_FOR = 5000;
/**
 * How many of GitHub's points finding stacks takes in an hour at most, one repository's and all of
 * them: a tenth and a fifth of the 5,000 an account has.
 */
const STACK_POINTS = { repository: 500, account: 1000 };
/** How long a repository's stacks are still kept current once no tab of it is on screen. */
const STACKS_KEPT_FOR = 10 * 60_000;
const HOUR = 60 * 60_000;
/**
 * How long Lo was behind another window, or off screen, when its coming back in front has it look
 * for what someone may have done on github.com meanwhile: a minute.
 */
const ELSEWHERE_FOR = 60_000;
/** How long after Lo left the front the pull requests in tabs behind are still read as they change. */
const BEHIND_FOR = 3 * 60_000;
/**
 * How long after a push the details are read once more: GitHub says nowhere when it's done going over
 * the files' viewed marks, so those it gave with the push may be from before it.
 */
const MARKS_SETTLE_AFTER = 20_000;
/**
 * How long after a read sent with no check to go by the checks are looked at for a change from before
 * it, in milliseconds: GitHub dates some changes a few seconds after it shows them.
 */
const DATES_COME_WITHIN = 20_000;
/** How long a repository's rulesets are kept before they're read again. */
const TRUNK_RULES_MAX_AGE = 30 * 60_000;
/**
 * How old a list of open pull requests may be for its lookups of merged pull requests to carry
 * over, while their branches stay put: a list kept from before a restart may have missed a merge.
 */
const CARRY_MAX_AGE = 60 * 60_000;
/** What a write waiting for a pause to end fails with when the poller stops first. */
const STOPPED_WAITING =
  "Lo stopped polling for the account before GitHub's pause ended, so the write wasn't sent";
/** What an upload waiting for its turn fails with when the poller stops first. */
const STOPPED_UPLOADING =
  "Lo stopped polling for the account before the upload's turn, so it wasn't sent";

/** What a poll's next request fails with once GitHub has asked Lo to hold off. */
const HELD_OFF = 'GitHub asked Lo to hold off, so the rest of the poll waits';

/** The names the poller keeps its own reads under in the cache. */
const SUMMARY = 'PullSummary';
const CHECK = 'PullRequestCheck';
const DETAILS = 'PullRequest';
const LIST = 'StackNeighbours';
const RULES = 'TrunkRules';

/** When a pull request or a repository was polled, and whether it's owed a poll at once. */
class Schedule {
  lastPolled: number | undefined;
  /** How many times it was asked to be polled at once: opened, Lo came back on screen, or a write changed it. */
  forced = 0;
  /** `forced` as it was when the last poll to finish was chosen. A poll asked for while another was in flight is still owed when that one finishes. */
  served = 0;

  force(): void {
    this.forced += 1;
  }

  isForced(): boolean {
    return this.forced > this.served;
  }

  /** A poll chosen when `forced` was `ticket` finished. */
  polled(at: number, ticket: number): void {
    this.lastPolled = at;
    this.serve(ticket);
  }

  /** A poll chosen when `forced` was `ticket` finished without an answer, so it isn't owed again at once. */
  serve(ticket: number): void {
    this.served = Math.max(this.served, ticket);
  }
}

/** A read kind with its type erased, for the poller's table of reads. */
interface Kind {
  name: string;
  watched: readonly string[];
  complete: (value: unknown) => boolean;
  settled: (value: unknown, fetchedAt: number) => boolean;
  around: ((value: unknown, known: unknown, written: ReadonlySet<string>) => unknown) | undefined;
  agrees: ((value: unknown, check: PullRequestCheck) => boolean) | undefined;
  early: boolean;
  predates: ((value: unknown, check: PullRequestCheck) => boolean) | undefined;
}

function erase<T>(kind: ReadKind<T>): Kind {
  const { complete, settled, around, agrees, early = false, predates } = kind;
  return {
    name: kind.name,
    watched: kind.watched,
    complete: (value) => complete?.(unchecked<T>(value)) ?? true,
    settled: (value, fetchedAt) => settled?.(unchecked<T>(value), fetchedAt) ?? false,
    around:
      around &&
      ((value, known, written) => around(unchecked<T>(value), unchecked<T>(known), written)),
    agrees: agrees && ((value, check) => agrees(unchecked<T>(value), check)),
    early,
    predates: predates && ((value, check) => predates(unchecked<T>(value), check)),
  };
}

/**
 * What a write changed of what a read reads: the items there, by their IDs, or anything; or, once
 * its answer said it, the change itself ({@link WriteOptions.took}).
 */
type Wrote = readonly string[] | 'anything' | Took['change'];

/** `value`, which may be from before `writes`, with what their answers said of it, in order. */
function layOver(writes: readonly Wrote[], value: unknown): unknown {
  return writes.reduce<unknown>((held, wrote) => {
    return typeof wrote === 'function' ? wrote(held) : held;
  }, value);
}

/** A read's run: what it reads with `client`, given what it read before, `known`. */
type ReadFn = (client: GithubClient, known: unknown) => Promise<unknown>;

/** A read the poller keeps for a pull request. */
interface ReadState {
  /** Which read it is ({@link nextReadId}): its marks carry it. */
  id: number;
  kind: Kind;
  run: ReadFn;
  value: unknown;
  /** The watched fields of the check the value was read at, or nothing when it must be read again whatever they are. */
  stamp: string | undefined;
  /** How the value was read, if that was beside a check rather than after one. */
  beside: Beside | undefined;
  /** When the run that GitHub last confirmed the value to was sent; nothing while it has none. */
  fetchedAt: number | undefined;
  /** How many times in a row reading it failed, or gave a value that isn't complete. */
  failures: number;
  /** When it may be read again after those failures. */
  retryAt: number | undefined;
  /** The same, by the wall clock, as worked out once when it failed, for what shows the wait. */
  retryWall: number | undefined;
  /** The `generation` its failures were last forgotten at: a run that started before counts none. */
  forgotten: number;
  /** How many times it was made due at once whatever its stamp. A run that started before the last time doesn't stamp its value, so it's read again. */
  generation: number;
  /**
   * What each write that changed what it reads changed of it, in order. What a run sent before the
   * last of them answers may be from before the write, so none of that is put in place of the
   * value's.
   */
  readonly writes: Wrote[];
  /** How many of them the run that gave the value was sent after. */
  after: number;
  /**
   * How many of its runs in a row a write ended during, if any, and when it may run again, so that
   * writes in quick succession don't have it read without end.
   */
  overtaken: { readonly times: number; readonly notBefore: number } | undefined;
  /** The `generation` someone who waits on it asked for it afresh at ({@link Poller.readAfresh}). */
  asked: number | undefined;
  /**
   * Whether a poll of its pull request, sent since it went out of date, has come in. It waits for
   * one asked for at once, but for no more than one, so writes in quick succession, each asking for
   * another, don't hold it for as long as they go on.
   */
  passed: boolean;
  /** The `generation` of the newest run that finished with all of the value and started at that generation: every mark up to it is past. */
  finished: number | undefined;
  /** The `generation` of the newest run that finished at all and started at that generation. */
  landed: number | undefined;
  /** The `generation` of the newest run that ended, answered or not, and started at that generation. */
  tried: number | undefined;
  /** When it's due again after a write it shows, whatever its stamp. */
  againAt: number | undefined;
  /** When it's read again after a run that wasn't taken ({@link ReadKind.predates}). */
  laterAt: number | undefined;
  /**
   * What the last write that changed it changes of what a run sent before `until` brings, which may be
   * from before that ({@link Took.late}).
   */
  late: { readonly of: (value: unknown) => unknown; readonly until: number } | undefined;
  /** Whether its next run is given nothing Lo has, so it reads everything again. A run that started since clears it. */
  afresh: boolean;
  /** Whether what the cache holds is still loading, which the read waits for. */
  loading: boolean;
  /**
   * Who waits on its first run, while it has no value, as a view drawing what it reads does
   * (`foreground`). Nothing once a run has ended.
   */
  first: ReadPriorityNow | undefined;
}

/**
 * A value read with no check to go by yet, or none since the pull request changed, which GitHub may
 * have answered before or after the check sent with it. It's shown as it comes, and held to the check
 * once both are in ({@link Poller.#holdTo}), and to those of {@link DATES_COME_WITHIN} after that one.
 */
interface Beside {
  /** Whether it's the first value read, which what puts it right adds no news to. */
  readonly first: boolean;
  /** What GitHub had dated the pull request's last change by then ({@link ReadJob.dated}). */
  readonly dated: number | undefined;
  /** When its run was sent. */
  readonly sent: Moment;
  /** The same by GitHub's own clock, at the earliest, in milliseconds since the Unix epoch. */
  readonly github: number;
  /** When the check went that said it's as things were then, once one has. */
  held: Moment | undefined;
}

/** Whether `read` was asked for again, or changed by a write, since the run that gave its value went. */
function isSuperseded({ finished, generation, after, writes }: ReadState): boolean {
  return finished !== generation || after !== writes.length;
}

/** When GitHub says `state`'s pull request last changed, in milliseconds since the Unix epoch, as last heard. */
function changedAt({ summary }: PullState): number | undefined {
  return summary && Date.parse(summary.value.updated_at);
}

/**
 * Whether GitHub has said that `state`'s pull request changed since `read` was, which goes for that
 * at once ({@link ReadKind.early}). One that a write changed waits for the write's own poll.
 */
function hasNews(state: PullState, read: ReadState): boolean {
  const { stamp: stamped, beside, kind, after, writes } = read;
  if (!kind.early || after !== writes.length) return false;
  const had = stampDate(stamped, kind.watched) ?? beside?.dated;
  return had !== undefined && had < (changedAt(state) ?? had);
}

/** Whether `read`, of `state`'s pull request, is from before what `check`, or GitHub since, says of it. */
function isOutOfDate(state: PullState, read: ReadState, check: PullRequestCheck): boolean {
  return read.stamp !== stamp(check, read.kind.watched) || hasNews(state, read);
}

/**
 * The check `read` goes by, of `state`'s pull request: the latest, but nothing for one that goes
 * early while GitHub has said since that the pull request changed.
 */
function checkFor(state: PullState, { kind }: ReadState): PullRequestCheck | undefined {
  const { latestCheck: check } = state;
  if (!kind.early || check === undefined) return check;
  const from = Date.parse(check.updatedAt);
  return from < (changedAt(state) ?? from) ? undefined : check;
}

let readIds = 0;

/** A number for a new read, never given to another while Lo runs, which its marks carry. */
function nextReadId(): number {
  readIds += 1;
  return readIds;
}

/** What's still to read of a pull request in a tab behind that changed ({@link Poller.#nextBehind}). */
interface Behind {
  /** When its check is due, by the monotonic clock: nothing once that's in. */
  readonly checkAt: number | undefined;
  /** The reads the check found out of date, but for those that have run since. */
  readonly reads: Set<ReadState>;
}

interface PullState {
  pull: PullRef;
  schedule: Schedule;
  summary: Cached<PullSummary> | undefined;
  /**
   * The check the details were last fetched in full at, and when. None means they must be fetched
   * again whatever the check says.
   */
  check: Cached<PullRequestCheck> | undefined;
  /** The latest check, as {@link Poller.check} returns it and `check` events send it. */
  latestCheck: PullRequestCheck | undefined;
  /** How many review threads there are, as the first check to come counts them. */
  readonly threads: PromiseWithResolvers<number>;
  details: Cached<PullRequest> | undefined;
  reads: Map<string, ReadState>;
  /** Those of them that were out of date as its last poll was sent, and haven't been read since. */
  stale: Set<ReadState>;
  /** Loads from the cache under way, which the pull request isn't polled during. */
  loading: Promise<void>[];
  /**
   * The tab's own read of the pull request as it opens, which its first poll waits for and takes
   * the summary from, so it isn't read twice; and when that read came, until the poll has taken it.
   */
  opening?: Promise<void> | undefined;
  readAt?: number | undefined;
  /** GitHub's last answer for it, for the next glance, and when the last one was sent. */
  seen?: PullSeen | undefined;
  glancedAt?: number | undefined;
  /**
   * The same of the check runs of its head that have finished ({@link goingAt}), and how many more
   * that is than its check counts once it has them all.
   */
  runs?: (RunsSeen & { readonly apart: number }) | undefined;
  runsAt?: number | undefined;
  /** The head GitHub doesn't say that of, or not for free. */
  runsUnsaid?: string | undefined;
  /** The head it didn't know when last asked, as one of its servers can be behind with a push. */
  runsUnknown?: string | undefined;
  /** The check that says the details changed, until they're fetched. */
  detailsDue?: PullRequestCheck | undefined;
  /** What's still to read of it while its tab is behind, once GitHub said that it changed. */
  behind?: Behind | undefined;
  /**
   * When the details first had a push to its head or its base, by the monotonic clock, until they've
   * been read {@link MARKS_SETTLE_AFTER} later.
   */
  pushedAt?: number | undefined;
  /**
   * The newest head an answer gave, and when Lo first heard of it, by the monotonic clock. An answer
   * asked for before then that gives another says how things were before it ({@link isBefore}).
   */
  head?: { readonly sha: string; readonly at: number } | undefined;
  /** When Lo first heard that it's merged, by the same clock, which nothing undoes. */
  merged?: number | undefined;
  /** How many writes have changed the pull request, each of which asked for another poll of it. */
  written: number;
  /** How many of them changed its details: those asked for before the last of them aren't kept. */
  detailsWritten: number;
}

/** What a refresh reads first, and whether it reads its repository's open pull requests too. */
export interface RefreshOptions {
  /** The reads that go ahead of the rest, by name: those of what's on screen. */
  readonly first?: readonly string[] | undefined;
  /** Whether to read the repository's open pull requests again too, once the reads are in. */
  readonly list?: boolean | undefined;
}

/** A refresh of the open pull request under way ({@link Poller.refresh}). */
interface Refresh {
  readonly pull: PullRef;
  /** Its schedule's `forced` once the refresh asked for its poll: a poll chosen since then serves it. */
  readonly ticket: number;
  /** Each read it runs again, by name: which read it is, and the generation a run of it starts at. */
  readonly reads: ReadonlyMap<string, { readonly id: number; readonly generation: number }>;
  /** The reads that go ahead of the rest, by name. */
  readonly first: readonly string[];
  readonly list: boolean;
  /** Its repository's schedule's `forced` once the refresh asked for its list, once it has. */
  listTicket: number | undefined;
  readonly done: Promise<void>;
  readonly settle: () => void;
}

interface RepoState {
  repo: RepoRef;
  schedule: Schedule;
  /**
   * Its schedule's `forced` when it was last asked for by something that waits on it, as a merge or
   * a change to a stack does.
   */
  needed: number;
  /** The same, by a merge someone pressed: it's read then while the rate limit is very low too. */
  pressed: number;
  /**
   * The pull requests the last poll that was answered read around, by {@link seedKey}: one that's
   * watched since, has moved or was pushed to has it polled at once.
   */
  around: ReadonlySet<string>;
  /** Those of them there were no points left to read whole: one has it polled as it's opened. */
  short: ReadonlySet<string>;
  /**
   * The pull request on screen, by {@link seedKey}, while GitHub still gave it as it was before a
   * push: not all of its servers have one at once. It has it polled again at `at`, each time later.
   */
  behind: { readonly key: string; readonly tries: number; readonly at: number } | undefined;
  /** How many polls in a row failed, and when one that's owed at once may be tried again. */
  failures: number;
  retryAt: number | undefined;
  list: Cached<OpenPullRequestList> | undefined;
  /** What the last poll that was answered keeps for the next one ({@link Neighbours.kept}). */
  kept: unknown;
  /** When a tab of it was last on screen, by the monotonic clock: nothing before one was. */
  shownAt: number | undefined;
  rules: Cached<TrunkRuleList> | undefined;
  /** How many reads of `rules` in a row couldn't read the rulesets, and when they may be read again. */
  rulesFailures: number;
  rulesRetryAt: number | undefined;
  /**
   * How many writes have changed the open pull requests. A poll chosen before the latest one may
   * have read them, or the cache, before it, so what it read isn't kept: the poll the write asked
   * for reads them again.
   */
  written: number;
  loading: Promise<void>[];
}

interface OfflineState {
  attempts: number;
  /** When the last of them failed: one sent before that says nothing more. */
  failedAt: number;
  retryAt: number;
  status: Offline;
}

/** One run of a read, as a poll. */
interface ReadJob {
  name: string;
  run: ReadFn;
  known: unknown;
  /**
   * The watched fields of the check it's read at: nothing before the first check, or before one that
   * has the change a read goes early for ({@link ReadKind.early}).
   */
  stamp: string | undefined;
  /**
   * When GitHub said the pull request last changed, as the run starts, in milliseconds since the Unix
   * epoch: of a read that goes early.
   */
  dated: number | undefined;
  /** The read's generation, and its count of writes, when it started. */
  generation: number;
  written: number;
}

/** When a poll's first request went. */
interface Moment {
  /** By the monotonic clock. */
  readonly at: number;
  /** In milliseconds since the Unix epoch: when what it read is from. */
  readonly wall: number;
}

/**
 * How long after `from` `to` was, in milliseconds: by the longer of the two clocks, since the
 * monotonic one stands still while the computer sleeps, and the other can be set back.
 */
function between(from: Moment, to: Moment): number {
  return Math.max(to.at - from.at, to.wall - from.wall);
}

/** One poll: a few requests, each waiting for its place in the account's queue. */
type Job =
  /**
   * Whether anything about the open pull request changed since GitHub last answered for it, free
   * while nothing did, between its polls: one that did is polled at once.
   */
  | { kind: 'glance'; pull: PullRef; written: number }
  /**
   * Whether another check run of the open pull request's head, `commit`, has finished, while some
   * are going, beside each glance, which says nothing of that: free while none has, and once one
   * has, the pull request is polled at once.
   */
  | { kind: 'runs'; pull: PullRef; commit: string }
  /**
   * The open pull request, or another that changed: a free conditional GET, and the 1-point check that
   * says what else changed. The tab's own read of it as it opens stands in for the GET
   * ({@link PullState.opening}).
   */
  | { kind: 'open'; pull: PullRef; written: number }
  /** A pull request's details, once its poll found that they changed. */
  | { kind: 'details'; pull: PullRef; check: PullRequestCheck; written: number }
  /** Another watched pull request: the conditional GET alone. */
  | { kind: 'watched'; pull: PullRef }
  /**
   * A watched repository: the open pull requests around the watched ones, with the merged ones their
   * stacks link through, and its rulesets when they're due.
   */
  | {
      kind: 'repo';
      repo: RepoRef;
      ask: NeighboursAsk;
      /** The repository's count of writes when the poll was chosen. */
      written: number;
    }
  /** A read {@link Poller.readCached} keeps for a pull request. */
  | { kind: 'read'; pull: PullRef; read: ReadJob };

type Outcome =
  | { kind: 'glance'; asked: PullAsked; written: number }
  | { kind: 'runs'; commit: string; seen: RunsSeen | undefined }
  | { kind: 'open'; asked: PullAsked; check: PullRequestCheck; written: number }
  | { kind: 'details'; check: PullRequestCheck; details: PullRequest; written: number }
  | { kind: 'watched'; asked: PullAsked }
  | {
      kind: 'repo';
      list: OpenPullRequestList;
      rules: TrunkRuleList | undefined;
      /** Whether the rulesets were read again, or tried. */
      tried: boolean;
      kept: unknown;
      /** What it read around, by {@link seedKey}, and which of those it had no points to read whole. */
      around: ReadonlySet<string>;
      short: ReadonlySet<string>;
      /** The one on screen, if GitHub gave it at another commit than the one it's at. */
      behind: string | undefined;
      /** The repository's count of writes when the poll was chosen. */
      written: number;
    }
  | {
      kind: 'read';
      name: string;
      value: unknown;
      stamp: string | undefined;
      dated: number | undefined;
      generation: number;
      written: number;
    };

/** A poll that's due at some point. */
interface Due {
  /** What it polls, which no other poll does at the same time ({@link keyOf}). */
  readonly key: string;
  readonly job: Job;
  /** When it's due, by the monotonic clock. */
  readonly at: number;
  /** Who waits on it, as it stands whenever a request of it could go. */
  readonly priority: () => ReadPriority;
  /** Its target's `forced` as it was chosen. */
  readonly ticket: number;
  /**
   * Whether it's tried at once whatever the backoff, as opening a pull request, coming back on screen
   * or a refresh asks.
   */
  readonly forced: boolean;
}

/** One of those of a pull request itself. */
type PullJob = Pick<Due, 'job' | 'at' | 'priority'>;

/** A poll under way, or waiting for its first request's place. */
interface Run {
  readonly target: Target;
  /** The read it's a run of, if it's one of those the poller keeps. */
  readonly read: string | undefined;
  /** Lets go of it, as when its tab closes: its requests stop, and nothing hears of it. */
  readonly letGo: AbortController;
  /** When its first request went, by the monotonic clock: nothing while it waits for its place. */
  sent?: number;
}

type CacheWrite = () => Promise<void>;

function targetOf(job: Job): Target {
  return job.kind === 'repo' ? job.repo : job.pull;
}

/** What `job` polls: two with one key are never under way at once. */
function keyOf(job: Job): string {
  const target = targetOf(job).key;
  return job.kind === 'read' ? readKey(job.read.name, job.pull) : `${job.kind} ${target}`;
}

/** The key of a run of the read kept as `name` for `pull`. */
function readKey(name: string, pull: PullRef): string {
  return `read ${name} ${pull.key}`;
}

function detailOf(error: unknown): GithubErrorDetail {
  return error instanceof GithubError
    ? error.detail
    : { kind: 'decode', message: error instanceof Error ? error.message : String(error) };
}

/**
 * The read a refusal holds, when Lo refused a write for want of it, as it refuses a merge when it
 * can't read the stack: the write answered as the read did.
 */
export function readBehind(value: unknown): GithubErrorDetail | undefined {
  if (typeof value !== 'object' || value === null || !('refusal' in value)) return undefined;
  const read: unknown = Reflect.get(value, 'read');
  return typeof read === 'object' && read !== null && 'kind' in read
    ? unchecked<GithubErrorDetail>(read)
    : undefined;
}

/** What a settled request says about the account's connection: the error, or the read behind a refusal. */
function behind(result: Settled<unknown>): GithubErrorDetail | undefined {
  return result.ok ? readBehind(result.value) : detailOf(result.error);
}

/**
 * Whether GitHub answered, even with an error: it can be reached. A write Lo didn't send for want
 * of a read answered as the read did.
 */
export function answered(result: Settled<unknown>): boolean {
  if (!result.ok && !(result.error instanceof GithubError)) return false;
  const kind = behind(result)?.kind;
  return (
    kind !== 'network' && kind !== 'refusedUrl' && kind !== 'tokenUnavailable' && kind !== 'notSent'
  );
}

/** The repositories of `targets`, and `repo`, each once. */
function reposOf(targets: readonly Target[], repo: RepoRef | undefined): RepoRef[] {
  const repos = new Map<string, RepoRef>();
  for (const each of targets) repos.set(targetRepo(each).key, targetRepo(each));
  if (repo) repos.set(repo.key, repo);
  return [...repos.values()];
}

/** Whether a write's answer is a refusal, Lo's or GitHub's, rather than what the write made. */
function isRefusalValue(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'refusal' in value;
}

/** Whether a write's answer is GitHub's refusal of content sent too fast. */
function isTooFast(value: unknown): boolean {
  return isRefusalValue(value) && Reflect.get(Object(value), 'refusal') === 'tooFast';
}

/** A gate that lets each request through until `signal` gives up what it's part of. */
function givenUpOn(signal: AbortSignal): RequestGate {
  return () =>
    signal.aborted ? Promise.reject(abandoned(signal)) : Promise.resolve(() => undefined);
}

async function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await promise };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Polls GitHub for one account: the open pull request every 10 s while Lo is in front and every
 * 20 s while it's on screen behind another window, with a glance every few seconds between at
 * whether it changed, or another of its check runs finished; other watched pull requests every
 * 30 s, each read again in the background once it changed; the stacks of a repository with a tab on
 * screen, or lately, every 2 minutes; and everything every 5 minutes while Lo isn't on screen. Each
 * poll asks first whether anything changed, with requests that are free when nothing did, and fetches
 * details only when what they say did. Every poll that's due starts, and its requests wait for their
 * places in the account's {@link RequestQueue}: those of the pull request on screen before the rest,
 * slowed or paused by the rate limit and backed off while offline.
 *
 * The app says where Lo is for the person at the computer ({@link Poller.setPresence}), which pull
 * requests are in tabs ({@link Poller.watch}) and which tab is active ({@link Poller.setOpen}).
 * What changed arrives as {@link PollEvent}s; {@link Poller.status} is for banners, and
 * {@link Poller.onChange} hears when anything here changes. {@link Poller.stop} ends it.
 */
export class Poller {
  readonly #accounts: PollAccounts;
  readonly #login: string;
  readonly #cache: PollCache;
  readonly #config: PollConfig;
  readonly #queue: RequestQueue;
  /** The account's client, as last asked for. */
  #latest: GithubClient | undefined;
  readonly #readNeighbours: ReadNeighbours | undefined;
  readonly #seen: PollerOptions['seen'];
  readonly #guard: WriteGuard | undefined;
  readonly #log: (message: string) => void;
  #presence: Presence = 'front';
  /** When it last left the front, by the wall clock. */
  #leftAt: number | undefined;
  #open: PullRef | undefined;
  /** When the open pull request was opened. */
  #openedAt: number | undefined;
  readonly #pulls = new Map<string, PullState>();
  readonly #repos = new Map<string, RepoState>();
  /** The pull requests someone waits on what the merge of takes, by key, and how many do. */
  readonly #waitedOn = new Map<string, { readonly pull: PullRef; times: number }>();
  /**
   * The points finding stacks took in the last hour, or is about to, by repository, each with when by
   * the monotonic clock. They count whether or not the repository is still watched.
   */
  #stackPoints: { readonly of: string; readonly at: number; points: number }[] = [];
  /** The sets of layers each pull request's stack trees asked about, by the set's key, and when each was last asked. */
  readonly #layerAsks = new Map<string, Map<string, { ids: string[]; at: number }>>();
  /** The layers each pull request's read of them reads: the sets asked about lately. */
  readonly #layerUnion = new Map<string, Set<string>>();
  #limits = new RateLimits();
  #cooldown: Pause | undefined;
  /**
   * How many times in a row GitHub's secondary limits kicked in, and until when the last asked Lo to
   * wait, by the monotonic clock.
   */
  readonly #secondary = { attempts: 0, until: -Infinity };
  /**
   * Until when writes wait after GitHub turned one away as content sent too fast, and how many in a
   * row it has, as the account's client keeps it ({@link GithubClient.tooFast}).
   */
  #tooFast: TooFast | undefined;
  /** The client's refusals for the rate limit already taken in ({@link GithubClient.rateLimited}). */
  readonly #heardLimits = new WeakSet<object>();
  /** Wakes each write waiting for a pause to end, so it sees that the poller stopped. */
  readonly #pauseWaiters = new Set<() => void>();
  #offline: OfflineState | undefined;
  /** Whether the poll loop runs: false once it stopped on an error. */
  #looping = true;
  /** The polls under way, or waiting for their first request's place, by {@link keyOf}. */
  readonly #running = new Map<string, Run>();
  /**
   * The error each target's polls keep failing with, so it's logged once, and whether it's a pull
   * request's details that do, rather than its poll.
   */
  readonly #failures = new Map<string, { readonly message: string; readonly details: boolean }>();
  #signedOut = false;
  #status: PollStatus = { rateLimit: { kind: 'normal' }, offline: undefined, signedOut: false };
  /** The writes sent or waiting in the account's queue, each done when it and what follows it here have finished. */
  readonly #writes = new Set<Promise<void>>();
  /**
   * Uploads, one at a time in the order they came, in a queue of their own beside the account's,
   * so a large one never holds a poll or a write.
   */
  readonly #uploads = new RequestQueue(0);
  /** Where each repository's attachments go, by the repository's key, read once each. */
  readonly #attachmentTargets = new Map<string, Promise<AttachmentTarget>>();
  /** The pull requests' files being read, or read lately. */
  readonly #pullFiles: SharedPullFiles;
  readonly #listeners = new Set<(event: PollEvent) => void>();
  /** The refreshes under way, by their pull request's key. */
  readonly #refreshes = new Map<string, Refresh>();
  readonly #observers = new Set<() => void>();
  #stopped = false;
  /** Whether it only finishes what was pressed ({@link Poller.finishing}). */
  #finishing = false;
  #woken = false;
  #wakeUp: (() => void) | undefined;
  readonly #unsubscribe: () => void;

  /** Starts polling for `login`, an account in `accounts`, as if Lo were in front, with nothing watched. */
  constructor(options: PollerOptions) {
    this.#accounts = options.accounts;
    this.#login = options.login;
    this.#cache = options.cache;
    this.#config = pollConfig(options.config);
    this.#queue = new RequestQueue(this.#config.writeSpacing, this.#config.monotonic);
    this.#pullFiles = new SharedPullFiles(
      (...asked) => this.#readPullFiles(...asked),
      this.#queue,
      (pull, limits, gate, page, etag) =>
        this.#answered((client) => earlyFilesPage(client.gated(gate), pull, limits, page, etag)),
    );
    this.#readNeighbours = options.readNeighbours;
    this.#seen = options.seen;
    this.#guard = options.guard;
    this.#log = options.log ?? (() => {});
    // An account that signs in again resumes polling.
    this.#unsubscribe = this.#accounts.onChange(() => {
      if (
        this.#signedOut &&
        this.#accounts.account(this.#login) !== undefined &&
        !this.#accounts.isSignedOut(this.#login)
      ) {
        this.#signedOut = false;
        this.#wake();
      }
    });
    void this.#loop().catch((error: unknown) => {
      this.#log(`stopped polling: ${String(error)}`);
      this.#looping = false;
      this.#settleRefreshes();
    });
  }

  /**
   * Polls nothing more, and lets go of the polls under way, as Lo quits: the writes pressed before
   * then, and what each reads first, have the account's queue to themselves until
   * {@link Poller.stop}.
   */
  finishing(): void {
    this.#finishing = true;
    this.#letGo(() => true);
    this.#wake();
  }

  /**
   * Stops polling, and lets go of the polls under way. Writes already sent finish; those waiting for
   * a pause to end are never sent.
   */
  stop(): void {
    this.#stopped = true;
    this.#unsubscribe();
    this.#letGo(() => true);
    this.#wake();
    for (const wake of this.#pauseWaiters) wake();
    this.#settleRefreshes();
  }

  /** Calls `listener` with each {@link PollEvent}, until the returned function is called. */
  onEvent(listener: (event: PollEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Calls `listener` when what the poller holds or its status changes, until the returned function is called. */
  onChange(listener: () => void): () => void {
    this.#observers.add(listener);
    return () => this.#observers.delete(listener);
  }

  get login(): string {
    return this.#login;
  }

  status(): PollStatus {
    return this.#status;
  }

  /** A gate each of a client's requests waits at for its place in the account's queue. */
  gate(priority: ReadPriorityNow): RequestGate {
    return this.#queue.gate(priority);
  }

  /**
   * Looks for what may go now, once someone waits on a read who didn't, as its `first` says
   * ({@link Poller.readCached}), with nothing else changed that the poller hears of.
   */
  look(): void {
    this.#queue.look();
  }

  /** Where Lo is for the person at the computer, as the app last said. */
  get presence(): Presence {
    return this.#presence;
  }

  /**
   * Says where Lo is for the person at the computer, which sets how often each poll is due. Coming
   * back on screen polls the open pull request at once, whatever the backoff, which a failure
   * before Lo's own next try leaves as it was; coming to the front from behind another window only
   * makes it due sooner, unless Lo was behind it for a minute or more. Files may have been marked
   * viewed on github.com by then, which nothing a poll asks says: it's polled at once, and each pull
   * request's details are fetched again with its next poll.
   */
  setPresence(presence: Presence): void {
    if (this.#presence === presence) return;
    const wall = this.#config.now();
    if (this.#presence === 'front') this.#leftAt = wall;
    const elsewhere = presence === 'front' && wall - (this.#leftAt ?? wall) >= ELSEWHERE_FOR;
    const back = elsewhere || (!isOnScreen(this.#presence) && isOnScreen(presence));
    this.#presence = presence;
    if (elsewhere) for (const state of this.#pulls.values()) state.check = undefined;
    if (back && this.#open) this.#pulls.get(this.#open.key)?.schedule.force();
    this.#wake();
    this.#changed();
  }

  /**
   * Starts watching a pull request, such as one in a tab, and the open pull requests around it in its
   * repository. What's cached about them loads first, and resolves this.
   */
  async watch(pull: PullRef): Promise<void> {
    await this.#watching(pull).loaded;
  }

  #watching(pull: PullRef): { state: PullState; loaded: Promise<void> } {
    const existing = this.#pulls.get(pull.key);
    if (existing) return { state: existing, loaded: this.#loaded(existing.loading) };
    const state: PullState = {
      pull,
      schedule: new Schedule(),
      summary: undefined,
      check: undefined,
      latestCheck: undefined,
      threads: Promise.withResolvers(),
      details: undefined,
      reads: new Map(),
      stale: new Set(),
      loading: [],
      written: 0,
      detailsWritten: 0,
    };
    this.#pulls.set(pull.key, state);
    this.#load(state.loading, async () => {
      const [summary, check] = await Promise.all([
        this.#cached<PullSummary>(pull, SUMMARY),
        this.#cached<PullRequestCheck>(pull, CHECK),
      ]);
      if (this.#pulls.get(pull.key) !== state) return;
      state.summary ??= summary;
      if (state.check === undefined && check !== undefined) {
        state.check = check;
        state.latestCheck ??= check.value;
        state.threads.resolve(state.latestCheck.reviewThreads.totalCount);
      }
    });
    if (!this.#repos.has(pull.repo.key)) {
      const repo: RepoState = {
        repo: pull.repo,
        schedule: new Schedule(),
        needed: 0,
        pressed: 0,
        around: new Set(),
        short: new Set(),
        behind: undefined,
        failures: 0,
        retryAt: undefined,
        list: undefined,
        kept: undefined,
        shownAt: undefined,
        rules: undefined,
        rulesFailures: 0,
        rulesRetryAt: undefined,
        written: 0,
        loading: [],
      };
      this.#repos.set(pull.repo.key, repo);
      this.#load(repo.loading, async () => {
        const [list, rules] = await Promise.all([
          this.#cached<OpenPullRequestList>(pull.repo, LIST),
          this.#cached<TrunkRuleList>(pull.repo, RULES),
        ]);
        if (this.#repos.get(pull.repo.key) !== repo) return;
        repo.list ??= list;
        repo.rules ??= rules;
      });
    }
    this.#wake();
    this.#changed();
    return { state, loaded: this.#loaded(state.loading, this.#repos.get(pull.repo.key)?.loading) };
  }

  /** Runs `load`, a load from the cache, as one of `loading`, waking the poll loop once it's done. */
  #load(loading: Promise<void>[], load: () => Promise<void>): void {
    const done: Promise<void> = load()
      .catch((error: unknown) => this.#log(`reading the cache: ${String(error)}`))
      .finally(() => {
        const at = loading.indexOf(done);
        if (at >= 0) void loading.splice(at, 1);
        this.#wake();
        this.#changed();
      });
    loading.push(done);
  }

  async #loaded(...lists: (Promise<void>[] | undefined)[]): Promise<void> {
    await Promise.all(lists.flatMap((list) => list ?? []));
  }

  /** What the cache holds as `name` for `target`, or nothing when it holds nothing or can't be read. */
  async #cached<T>(target: Target, name: string): Promise<Cached<T> | undefined> {
    try {
      const entry = await this.#cache.get(this.#login, target.key, name);
      return entry && { value: unchecked<T>(entry.value), fetchedAt: entry.fetchedAt };
    } catch (error) {
      this.#log(`reading the cache: ${String(error)}`);
      return undefined;
    }
  }

  /**
   * Stops watching a pull request, and its repository when no other watched pull request is in it.
   * Their polls under way are let go of.
   */
  unwatch(pull: PullRef): void {
    if (!this.#pulls.delete(pull.key)) return;
    this.#failures.delete(pull.key);
    this.#layerAsks.delete(pull.key);
    this.#layerUnion.delete(pull.key);
    if (this.#open?.equals(pull)) {
      this.#open = undefined;
      this.#openedAt = undefined;
    }
    if (![...this.#pulls.values()].some((state) => state.pull.repo.equals(pull.repo))) {
      this.#repos.delete(pull.repo.key);
      this.#failures.delete(pull.repo.key);
    }
    this.#letGo(({ target }) => !this.#isWatched(target));
    this.#wake();
    this.#changed();
  }

  /**
   * Lets go of each poll under way that `which` picks: its requests that wait are never made, those
   * under way are cancelled, and nothing hears what came of it.
   */
  #letGo(which: (run: Run) => boolean): void {
    for (const [key, run] of this.#running) {
      if (!which(run)) continue;
      this.#running.delete(key);
      run.letGo.abort(new Error(`nobody needs ${run.read ?? run.target.toString()} any more`));
    }
  }

  /** Whether it watches `pull`. */
  watches(pull: PullRef): boolean {
    return this.#pulls.has(pull.key);
  }

  get open(): PullRef | undefined {
    return this.#open;
  }

  /**
   * Makes `pull` the open pull request, the one in the active tab, watching it if it wasn't, and
   * refreshes its details: its poll goes at once, whatever the backoff, which a failure before Lo's
   * own next try leaves as it was. Resolves with its cached details, if there are any, once the
   * cache has answered, before any request.
   */
  async setOpen(
    pull: PullRef | undefined,
    reading?: Promise<PullSummary | undefined>,
  ): Promise<PullRequestAnswer | undefined> {
    if (pull === undefined ? this.#open === undefined : this.#open?.equals(pull)) {
      if (pull === undefined) return undefined;
      const state = this.#pulls.get(pull.key);
      if (state && reading) this.#waitForRead(state, reading);
      if (state) await this.#loaded(state.loading);
      return this.pullRequest(pull);
    }
    const left = this.#open && this.#repos.get(this.#open.repo.key);
    if (left) left.shownAt = this.#config.monotonic();
    this.#open = pull;
    this.#openedAt = undefined;
    if (pull === undefined) {
      this.#wake();
      this.#changed();
      return undefined;
    }
    const { state, loaded } = this.#watching(pull);
    if (state.details === undefined) {
      this.#load(state.loading, async () => {
        const details = await this.#cached<PullRequest>(pull, DETAILS);
        if (this.#pulls.get(pull.key) === state) state.details ??= details;
      });
    }
    if (reading) this.#waitForRead(state, reading);
    state.schedule.force();
    this.#openedAt = this.#config.now();
    this.#wake();
    this.#changed();
    await Promise.all([loaded, this.#loaded(state.loading)]);
    if (this.#open?.equals(pull)) this.#recordRecent(pull);
    return this.pullRequest(pull);
  }

  /**
   * Reads `pull`, the open pull request, again now, whatever its interval, as when the reader asks:
   * its poll goes at once, whatever the offline backoff, which a failure before Lo's own next try
   * leaves as it was, and fetches its details whatever its check says, then every read kept for it
   * runs again with what it has, as on the 5-minute refresh. Its requests wait for their places in
   * the account's queue, and the rate limit holds them as it holds every poll. Resolves once all of
   * that has answered or failed: at once when `pull` isn't the open pull request, and as soon as the
   * rest can't go on, with the poller stopped, the account signed out, the rate limit used up or
   * GitHub out of reach. Asked again while one is under way, it waits on that one and asks nothing
   * more.
   *
   * The reads `first` names, those of what's on screen, go ahead of the rest. With `list`, once the
   * reads are in, the repository's open pull requests are read again too, as for a stack's tree, and
   * it resolves once they're in.
   */
  refresh(pull: PullRef, { first = [], list = false }: RefreshOptions = {}): Promise<void> {
    const under = this.#refreshes.get(pull.key);
    if (under) return under.done;
    const state = this.#pulls.get(pull.key);
    if (this.#stopped || !state || !this.#open?.equals(pull)) return Promise.resolve();
    // Without the check its details were fetched at, the poll fetches them again.
    state.check = undefined;
    state.schedule.force();
    const reads = new Map<string, { id: number; generation: number }>();
    for (const [name, read] of state.reads) {
      this.#readAgain(pull, name, false, true);
      reads.set(name, { id: read.id, generation: read.generation });
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    const refresh: Refresh = {
      pull,
      ticket: state.schedule.forced,
      reads,
      first,
      list,
      listTicket: undefined,
      done: promise,
      settle: resolve,
    };
    this.#refreshes.set(pull.key, refresh);
    this.#wake();
    this.#changed();
    return promise;
  }

  /** Settles each refresh that's over, or can't go on ({@link Poller.refresh}). */
  #settleRefreshes(): void {
    for (const [key, refresh] of this.#refreshes) {
      const stands = this.#refreshStands(refresh);
      if (stands === 'reading' || (stands === 'read' && !this.#listRead(refresh))) continue;
      this.#refreshes.delete(key);
      refresh.settle();
    }
  }

  /** Whether `refresh`'s poll and reads are still to come, are in, or can't go on. */
  #refreshStands(refresh: Refresh): 'reading' | 'read' | 'stopped' {
    const state = this.#pulls.get(refresh.pull.key);
    if (this.#stopped || !this.#looping || this.#signedOut || !state) return 'stopped';
    if (!this.#open?.equals(refresh.pull) || this.#status.rateLimit.kind === 'paused') {
      return 'stopped';
    }
    if (state.schedule.served < refresh.ticket || state.detailsDue !== undefined) return 'reading';
    // Out of reach, the reads wait out the backoff, and without a check, not all of them run.
    if (this.#offline) return 'stopped';
    const checked = state.latestCheck !== undefined;
    for (const [name, mark] of refresh.reads) {
      const read = state.reads.get(name);
      // One let go of isn't waited for.
      if (read?.id !== mark.id || !(checked || this.#runsUnchecked(refresh.pull, read))) continue;
      if ((read.tried ?? -1) < mark.generation) return 'reading';
    }
    return checked ? 'read' : 'stopped';
  }

  /**
   * Whether the open pull requests `refresh` asked for are in: asked for the first time this is
   * asked, once its reads are, so its repository's poll goes at once. True when it didn't ask for
   * them, or they can't be read now: while the rate limit is so low that only the open pull request
   * is polled, or GitHub is out of reach.
   */
  #listRead(refresh: Refresh): boolean {
    const repo = this.#repos.get(refresh.pull.repo.key);
    if (!refresh.list || !repo || this.#offline || this.#status.rateLimit.kind === 'openOnly') {
      return true;
    }
    if (this.#readNeighbours === undefined || this.#seeds(repo.repo).length === 0) return true;
    if (refresh.listTicket === undefined) {
      repo.schedule.force();
      refresh.listTicket = repo.schedule.forced;
      this.#wake();
      return false;
    }
    return repo.schedule.served >= refresh.listTicket;
  }

  /**
   * Has `reading`, the tab's own read of the open pull request, stand in for the GET of its poll,
   * which asks for the rest meanwhile: the summary it read is kept and sent as a poll's is, as
   * hearing it from GitHub just now. One that fails leaves the poll to read it.
   */
  #waitForRead(state: PullState, reading: Promise<PullSummary | undefined>): void {
    const { written } = state;
    const asked = this.#config.monotonic();
    const opening = reading
      .then(
        (summary) => {
          if (summary === undefined || this.#pulls.get(state.pull.key) !== state) return;
          const said = [summarySays(summary)];
          if (isBefore(state, said, asked)) {
            // The tab took it as it came: what's known since is said again. A check may have said only
            // the head, though: then the summary Lo has is older still, and the poll reads it.
            const known = state.summary?.value;
            if (known && !isBefore(state, [summarySays(known)], asked)) {
              this.#emit({ kind: 'summary', pull: state.pull, summary: known });
            }
            return;
          }
          this.#know(state, said);
          const wall = this.#config.now();
          // It may be from before a write since: the poll reads it again.
          if (written === state.written) state.readAt = wall;
          const answer = { notModified: false, value: summary, etag: undefined } as const;
          for (const write of this.#takeSummaryAlone(state, answer, wall, wall)) {
            write().catch((error: unknown) => this.#log(`writing the cache: ${String(error)}`));
          }
        },
        () => undefined,
      )
      .finally(() => {
        if (state.opening === opening) state.opening = undefined;
        this.#wake();
      })
      .catch((error: unknown) => this.#log(`taking the tab's read: ${String(error)}`));
    state.opening = opening;
  }

  /** A watched pull request's details, as last fetched. */
  pullRequest(pull: PullRef): PullRequestAnswer | undefined {
    const details = this.#pulls.get(pull.key)?.details;
    if (!details) return undefined;
    return {
      details: details.value,
      fetchedAt: details.fetchedAt,
      offlineAge: this.#offline ? this.#config.now() - details.fetchedAt : undefined,
    };
  }

  /** The open pull request's cheap check: its checks' state, review decision, merge state, review threads and merge queue entry. */
  check(pull: PullRef): PullRequestCheck | undefined {
    return this.#pulls.get(pull.key)?.latestCheck;
  }

  /** GitHub's REST view of a watched pull request, as last fetched. */
  summary(pull: PullRef): PullSummary | undefined {
    return this.#pulls.get(pull.key)?.summary?.value;
  }

  /**
   * The open pull requests around a repository's watched ones, as last fetched: those in their stacks,
   * and what's beside them. Never all that are open.
   */
  openPullRequests(repo: RepoRef): Cached<OpenPullRequestList> | undefined {
    return this.#repos.get(repo.key)?.list;
  }

  /**
   * The branch rulesets that name trunks in a watched repository, read with its open pull requests
   * and again every 30 minutes, or nothing until they've been read once. When they can't be read,
   * they're tried again after a wait, and what they hold says why.
   */
  trunkRules(repo: RepoRef): Cached<TrunkRuleList> | undefined {
    return this.#repos.get(repo.key)?.rules;
  }

  /**
   * Reads something about `pull` with `request`, keeping it as `kind` says, watching `pull` if it
   * wasn't. Resolves with what Lo has once the cache has answered, before any request: what was
   * read before, or what the cache holds, even from before a restart, which also comes as a `read`
   * event.
   *
   * While `pull` is the open pull request, `request` runs once its check is in: when Lo has nothing
   * yet, when a field the kind watches in the check is no longer what it was when it was read, and,
   * like the details, on the 5-minute refresh while Lo is on screen. In a tab behind, it runs once a
   * poll found `pull` changed, when a field the kind watches did. For a kind that can be held to
   * the check afterwards ({@link ReadKind.agrees}), the first run goes beside the first check, and
   * the refresh doesn't wait for one.
   * `request` is given the value Lo has, so it can ask GitHub whether that changed, and each request
   * of its client waits for its place in the account's queue. Each time the value changes, a `read`
   * event says so, and each time GitHub gives the same value again, a `confirmed` event does. A read
   * is kept for as long as `pull` is watched; asking again replaces its `request`.
   *
   * `first` says who waits on its first run while Lo has nothing of it, as it stands whenever a
   * request of it could go: someone looking at the screen (`foreground`) has its requests go before
   * everything else that waits. Only that run: the read's polls after it, and its tries again after a
   * failure, go as the rest of what the tab shows does (`next`).
   */
  async readCached<T>(
    pull: PullRef,
    kind: ReadKind<T>,
    request: (client: GithubClient, known: T | undefined) => Promise<T>,
    first?: ReadPriorityNow,
  ): Promise<Cached<T> | undefined> {
    const { state, loaded } = this.#watching(pull);
    const run: ReadFn = (client, known) =>
      request(client, known === undefined ? undefined : unchecked<T>(known));
    const existing = state.reads.get(kind.name);
    if (existing) {
      existing.run = run;
      if (first !== undefined && existing.value === undefined) {
        existing.first = first;
        this.#wake();
      }
      await loaded;
      return this.cachedRead(pull, kind);
    }
    const read: ReadState = {
      id: nextReadId(),
      kind: erase(kind),
      run,
      value: undefined,
      stamp: undefined,
      beside: undefined,
      fetchedAt: undefined,
      failures: 0,
      retryAt: undefined,
      retryWall: undefined,
      forgotten: 0,
      generation: 0,
      writes: [],
      after: 0,
      overtaken: undefined,
      asked: undefined,
      passed: false,
      finished: undefined,
      landed: undefined,
      tried: undefined,
      againAt: undefined,
      laterAt: undefined,
      late: undefined,
      afresh: false,
      loading: true,
      first,
    };
    state.reads.set(kind.name, read);
    this.#wake();
    this.#changed();
    const { generation } = read;
    let entry: CacheEntry | undefined;
    try {
      entry = await this.#cache.get(this.#login, pull.key, kind.name);
    } catch (error) {
      this.#log(`reading the cache: ${String(error)}`);
    }
    read.loading = false;
    // GitHub may have answered meanwhile, or the read been let go of.
    if (
      entry &&
      read.value === undefined &&
      this.#pulls.get(pull.key)?.reads.get(kind.name) === read
    ) {
      read.value = layOver(read.writes, entry.value);
      const written = !sameJson(read.value, entry.value);
      // Asked to read it again meanwhile, as a refresh does, it's read whatever the stamp says, and
      // so is what a write changed meanwhile ({@link Poller.#lay}).
      read.stamp = read.generation === generation && !written ? entry.stamp : undefined;
      read.fetchedAt = entry.fetchedAt;
      if (written) this.#save(pull, read);
      this.#emit({ kind: 'read', pull, name: kind.name });
    }
    this.#wake();
    this.#changed();
    await loaded;
    return this.cachedRead(pull, kind);
  }

  /** What a read {@link Poller.readCached} keeps for `pull` holds, and when GitHub last confirmed it. */
  cachedRead<T>(pull: PullRef, kind: ReadKind<T>): Cached<T> | undefined {
    const read = this.#pulls.get(pull.key)?.reads.get(kind.name);
    if (read?.value === undefined || read.fetchedAt === undefined) return undefined;
    return { value: unchecked<T>(read.value), fetchedAt: read.fetchedAt };
  }

  /**
   * When the read of `kind` kept for `pull` may run again after failing, as `Date.now()` counts,
   * in whole milliseconds: the same each time it's asked, as worked out when the read failed.
   * Nothing while it isn't waiting on a failure, or once its wait is over.
   */
  readRetryAt<T>(pull: PullRef, kind: ReadKind<T>): number | undefined {
    const read = this.#pulls.get(pull.key)?.reads.get(kind.name);
    if (read?.retryAt === undefined || read.retryAt <= this.#config.monotonic()) return undefined;
    return read.retryWall;
  }

  /**
   * `pull`'s push history, as {@link Poller.readCached} keeps it, read as this account. It's read
   * again after a push, a retarget, a merge or a close, and when a review is submitted. `first`
   * says who waits on the first read, as a view drawing it does.
   */
  pushHistory(pull: PullRef, first?: ReadPriorityNow): Promise<Cached<PushHistory> | undefined> {
    return this.readCached(
      pull,
      PUSH_HISTORY,
      (client, known) => readPushHistory(client, pull, this.#login, known),
      first,
    );
  }

  /**
   * `pull`'s review threads, each with every comment, as {@link Poller.readCached} keeps them, read
   * as this account. They're read again after a push, when a thread is added, deleted, resolved or
   * unresolved, or gains or loses a comment, and on the 5-minute refresh. `first` says who waits on
   * the first read, as a view drawing them does.
   */
  reviewThreads(
    pull: PullRef,
    first?: ReadPriorityNow,
  ): Promise<Cached<ReviewThreadList> | undefined> {
    const count = () => {
      const state = this.#pulls.get(pull.key);
      return state?.latestCheck?.reviewThreads.totalCount ?? state?.threads.promise;
    };
    const read = (client: GithubClient) => reviewThreads(client, pull, count());
    return this.readCached(pull, REVIEW_THREADS, read, first);
  }

  /**
   * This account's pending review on `pull`, as {@link Poller.readCached} keeps it. It's read again
   * when the check's count of its comments changes, from Lo or anywhere else, and on the 5-minute
   * refresh. `first` says who waits on the first read, as a review about to go with it does.
   */
  pendingReview(
    pull: PullRef,
    first?: ReadPriorityNow,
  ): Promise<Cached<PendingReviewRead> | undefined> {
    return this.readCached(
      pull,
      PENDING_REVIEW,
      (client) => pendingReview(client, pull, this.#login),
      first,
    );
  }

  /**
   * What decides whether `pull` can merge, as {@link Poller.readCached} keeps it, read as this
   * account. It's read again when GitHub's verdict or what explains it may have moved, and on the
   * 5-minute refresh, which also asks whether the base branch's rules changed, for free when they
   * didn't.
   */
  mergeFacts(pull: PullRef): Promise<Cached<MergeFacts> | undefined> {
    return this.readCached(pull, MERGE_FACTS, (client, known) =>
      readMergeFacts(client, pull, this.#login, known),
    );
  }

  /**
   * What decides `pull`'s merge, read once, in the account's queue, whether or not the poller watches
   * `pull`: it keeps its reads only for pull requests in tabs, and runs them for the one on screen,
   * or once another changed, so what must hear of any other, such as a write's lost answer, asks
   * here. `known`, read before, makes rules that didn't change free.
   */
  mergeFactsOnce(pull: PullRef, known?: MergeFacts, signal?: AbortSignal): Promise<MergeFacts> {
    return this.readOnce((client) => readMergeFacts(client, pull, this.#login, known), signal);
  }

  /**
   * Reads what decides `pull`'s merge again at its next turn, as when the merge panel won't act on
   * a read GitHub left part of, or one that's old. A read that keeps failing still waits as long as
   * its failures say: asking again doesn't make GitHub answer sooner.
   */
  readMergeFactsAgain(pull: PullRef): void {
    this.#readAgain(pull, MERGE_FACTS.name, false, false);
  }

  /**
   * `pull`'s timeline, as {@link Poller.readCached} keeps it, read as this account. It's read again
   * when an item it shows is added or deleted, the pull request is updated, the latest commit's
   * checks change or the description is edited, and on the 5-minute refresh: each time only its
   * newest page. So a change to an older item shows at the hourly full read, unless Lo made it.
   * `first` says who waits on the first read, as a view drawing it does, and `onNewest` hears its
   * newest page while its older ones are read, when there's more than one ({@link readTimeline}):
   * it's never kept, and the read's `read` event follows with the whole timeline.
   *
   * The newest page is what the rows draw from, and the older ones are off screen until the reader
   * scrolls back, so once it's in, nobody waits on the rest.
   */
  timeline(
    pull: PullRef,
    first?: ReadPriorityNow,
    onNewest?: (timeline: PullRequestTimeline) => void,
  ): Promise<Cached<PullRequestTimeline> | undefined> {
    let newestIn = false;
    return this.readCached(
      pull,
      TIMELINE,
      (client, known) => {
        newestIn = false;
        const writes = this.#pulls.get(pull.key)?.reads.get(TIMELINE.name)?.writes ?? [];
        const written = writes.length;
        return readTimeline(client, pull, {
          known,
          now: new Date(this.#config.now()),
          onNewest: (newest) => {
            newestIn = true;
            const laid = layOver(writes.slice(written), newest);
            onNewest?.(unchecked<PullRequestTimeline>(laid));
          },
        });
      },
      first === undefined
        ? undefined
        : () => {
            const now = priorityNow(first);
            return newestIn && now === 'foreground' ? 'next' : now;
          },
    );
  }

  /**
   * `pull`'s labels, reviewers, assignees and draft state, as {@link Poller.readCached} keeps them,
   * read as this account. They're read again when the pull request is updated, its timeline gains
   * or loses an item (a label, a review request, an assignee, a draft marked or made ready, a review
   * dismissed), or a review is submitted, and on the 5-minute refresh. `first` says who waits on
   * the first read, as a view drawing them does.
   */
  pullRequestSidebar(
    pull: PullRef,
    first?: ReadPriorityNow,
  ): Promise<Cached<PullRequestSidebar> | undefined> {
    return this.readCached(
      pull,
      PULL_REQUEST_SIDEBAR,
      (client) => readPullRequestSidebar(client, pull),
      first,
    );
  }

  /**
   * What the stack tree shows of the layers whose node IDs are `ids`, kept for `pull`, the layer
   * that's open, as {@link Poller.readCached} keeps it. It reads the layers of every set asked about
   * in the last 5 minutes, so two trees asking about different sets for one pull request share a
   * read rather than take turns. It's read again:
   *
   * - when the open layer's state, head, review decision, checks, queue entry or retargets change;
   * - a couple of seconds after Lo last writes to another layer it shows, once for a burst of
   *   writes. Writes to the open layer itself, such as viewed marks, aren't read back: the tab
   *   holds them;
   * - on the 5-minute refresh;
   * - at once when asked about a layer it doesn't read.
   *
   * Until then it returns what it holds, which may be about other layers too. When another pull
   * request the poller watches in the repository holds a newer read of these layers, as the layer
   * a stack's tab showed before this one does, it starts from that read.
   */
  async stackLayers(
    pull: PullRef,
    ids: readonly string[],
  ): Promise<Cached<StackLayerList> | undefined> {
    const wall = this.#config.now();
    const maxAge = this.#config.detailsMaxAge;
    let asks = this.#layerAsks.get(pull.key);
    if (!asks) {
      asks = new Map();
      this.#layerAsks.set(pull.key, asks);
    }
    asks.set([...new Set(ids)].toSorted().join('\n'), { ids: [...ids], at: wall });
    for (const [key, ask] of asks) if (wall - ask.at >= maxAge) asks.delete(key);
    // These layers first, in the order asked, then the other sets'.
    const asked = [...ids];
    for (const key of [...asks.keys()].toSorted()) {
      for (const id of asks.get(key)?.ids ?? []) if (!asked.includes(id)) asked.push(id);
    }
    const union = new Set(asked);
    const repo = pull.repo;
    const reading = this.readCached(pull, STACK_LAYERS, (client, known) =>
      readStackLayers(client, repo, asked, known, this.#config.now()),
    );
    const before = this.#layerUnion.get(pull.key);
    this.#layerUnion.set(pull.key, union);
    let cached = await reading;
    cached = this.#adoptStackLayers(pull, union) ?? cached;
    const read = before ?? new Set(cached?.value.ids ?? []);
    if ([...union].some((id) => !read.has(id)))
      this.#readAgain(pull, STACK_LAYERS.name, false, true);
    return cached;
  }

  /**
   * Makes `pull`'s read of its stack's layers start from another watched pull request's of the same
   * repository, when that one read every layer of `ids` after `pull`'s own read: a stack's tab moves
   * from layer to layer, and the layers' state is the same whichever is open. It counts as read at
   * `pull`'s latest check, so that only a change to `pull` since reads the layers again, when a check
   * seen no later than the read had what the layers' read watches the same; otherwise the read runs
   * once the check comes.
   */
  #adoptStackLayers(pull: PullRef, ids: ReadonlySet<string>): Cached<StackLayerList> | undefined {
    const state = this.#pulls.get(pull.key);
    const own = state?.reads.get(STACK_LAYERS.name);
    if (!state || !own) return undefined;
    const ownAt = own.value === undefined ? undefined : own.fetchedAt;
    let best: { value: unknown; fetchedAt: number } | undefined;
    for (const other of this.#pulls.values()) {
      if (other.pull.equals(pull) || !other.pull.repo.equals(pull.repo)) continue;
      const read = other.reads.get(STACK_LAYERS.name);
      if (read?.value === undefined || read.fetchedAt === undefined) continue;
      const layers = unchecked<StackLayerList>(read.value);
      if (![...ids].every((id) => layers.ids.includes(id))) continue;
      if (ownAt !== undefined && read.fetchedAt <= ownAt) continue;
      if (!best || read.fetchedAt > best.fetchedAt)
        best = { value: read.value, fetchedAt: read.fetchedAt };
    }
    if (!best) return undefined;
    const { check, latestCheck } = state;
    const latest = latestCheck && stamp(latestCheck, STACK_LAYERS.watched);
    const seen =
      check !== undefined &&
      check.fetchedAt <= best.fetchedAt &&
      stamp(check.value, STACK_LAYERS.watched) === latest;
    own.value = best.value;
    own.fetchedAt = best.fetchedAt;
    own.stamp = seen ? latest : undefined;
    this.#save(pull, own);
    return this.cachedRead(pull, STACK_LAYERS);
  }

  /**
   * Reads the state of `pull`'s stack tree's layers again at once, as {@link Poller.stackLayers}
   * keeps it: for a tree whose open pull request list shows a layer at a newer head than the state
   * read for it, which belongs to the head before.
   */
  readStackLayersAgain(pull: PullRef): void {
    this.#readAgain(pull, STACK_LAYERS.name, false, true);
  }

  /**
   * Stops reading the state of `pull`'s stack tree's layers ({@link Poller.stackLayers}), whose
   * tree no longer asks about any. What the cache holds stays, for if the tree asks again.
   */
  forgetStackLayers(pull: PullRef): void {
    this.#layerAsks.delete(pull.key);
    this.#layerUnion.delete(pull.key);
    this.forgetRead(pull, STACK_LAYERS);
  }

  /**
   * Stops a read {@link Poller.readCached} keeps for `pull`, as for one nothing needs any more: no
   * poll or refresh makes it again, and one under way is let go of. What the cache holds stays, for
   * if it's asked for again.
   */
  forgetRead<T>(pull: PullRef, kind: ReadKind<T>): void {
    if (this.#pulls.get(pull.key)?.reads.delete(kind.name)) {
      this.#letGo(({ target, read }) => read === kind.name && target.key === pull.key);
      this.#wake();
      this.#changed();
    }
  }

  /** How often Lo lists each watched repository's open pull requests now. */
  listSchedule(): ListSchedule {
    const normal =
      interval('stacks', this.#presence, { kind: 'normal' }, this.#config) ??
      this.#config.stacksInterval;
    const every = interval('stacks', this.#presence, this.#status.rateLimit, this.#config);
    return every !== undefined && !this.#signedOut
      ? { every, listing: true }
      : { every: normal, listing: false };
  }

  /**
   * Lists a watched repository's open pull requests again at once, for a merge that waits on them, as
   * when a pull request opened after the list was read, and goes on with the lookups of merged ones
   * where they stopped short. While Lo doesn't list them, it lists them as soon as it does again, or
   * at once, this one time, for a merge someone `pressed` while the rate limit is very low.
   */
  listAgain(repo: RepoRef, { pressed = false }: { readonly pressed?: boolean } = {}): void {
    const state = this.#repos.get(repo.key);
    if (!state) return;
    state.schedule.force();
    state.needed = state.schedule.forced;
    if (pressed) state.pressed = state.schedule.forced;
    this.#wake();
    this.#changed();
  }

  /**
   * Notes that someone waits on what `pull`'s merge takes, as a merge pressed before Lo knew that
   * does, until what this returns is called. Its repository's list of open pull requests, which says
   * where it sits and whose commits it holds, then goes before all that nobody waits on, for as long
   * as it hasn't said, at the head it's at now. Nothing is read for it that wasn't due
   * ({@link Poller.listAgain} does that).
   */
  waitOn(pull: PullRef): () => void {
    const waits = this.#waitedOn.get(pull.key) ?? { pull, times: 0 };
    waits.times += 1;
    this.#waitedOn.set(pull.key, waits);
    this.#wake();
    let over = false;
    return () => {
      if (over) return;
      over = true;
      waits.times -= 1;
      if (waits.times === 0) this.#waitedOn.delete(pull.key);
      this.#wake();
    };
  }

  /** Whether someone waits on what `pull`'s merge takes ({@link Poller.waitOn}), for a read of some of it. */
  waitedOn(pull: PullRef): boolean {
    return this.#waitedOn.has(pull.key);
  }

  /**
   * Makes the read of `kind` kept for `pull` due at once, whatever wait its failures set, reading
   * everything again, and returns a mark for {@link Poller.readSince}: what a run that starts after
   * this call reads, as after a write whose answer was lost, to see whether it was done. Nothing
   * when the read isn't kept.
   */
  readAfresh<T>(pull: PullRef, kind: ReadKind<T>): ReadMark | undefined {
    const read = this.#pulls.get(pull.key)?.reads.get(kind.name);
    if (!read) return undefined;
    // Before it's looked at again, so a run that waits for its place goes at once.
    read.asked = read.generation + 1;
    this.#readAgain(pull, kind.name, true, true);
    return { read: read.id, generation: read.generation };
  }

  /**
   * Where the read of `kind` kept for `pull` stands against `mark` ({@link Poller.readAfresh}):
   * what it holds once a run that started after the mark was taken has finished with all of it.
   */
  readSince<T>(pull: PullRef, kind: ReadKind<T>, mark: ReadMark): SinceMark<Cached<T>> {
    const read = this.#pulls.get(pull.key)?.reads.get(kind.name);
    if (!read || read.id !== mark.read) return { kind: 'stale' };
    const past = (run: number | undefined) => run !== undefined && run >= mark.generation;
    if (past(read.finished)) {
      const cached = this.cachedRead(pull, kind);
      return cached ? { kind: 'read', read: cached } : { kind: 'waiting' };
    }
    return past(read.landed) ? { kind: 'partial' } : { kind: 'waiting' };
  }

  /** What the read of `kind` kept for `pull` holds once a run that started after `mark` was taken has finished with all of it: nothing until then. */
  readAfter<T>(pull: PullRef, kind: ReadKind<T>, mark: ReadMark): Cached<T> | undefined {
    const since = this.readSince(pull, kind, mark);
    return since.kind === 'read' ? since.read : undefined;
  }

  /**
   * Makes the read named `name` kept for `pull` due at once, whatever the fields it watches say. A
   * run already under way doesn't stamp what it reads, so it runs again. `afresh`, its next run isn't
   * given the value Lo has, so it reads everything rather than what's new. Unless `forgetFailures`,
   * a read that failed still waits as its failures say.
   */
  #readAgain(pull: PullRef, name: string, afresh: boolean, forgetFailures: boolean): void {
    const read = this.#pulls.get(pull.key)?.reads.get(name);
    if (!read) return;
    read.afresh ||= afresh;
    read.stamp = undefined;
    read.generation += 1;
    if (forgetFailures) {
      read.failures = 0;
      read.retryAt = undefined;
      read.retryWall = undefined;
      read.forgotten = read.generation;
    }
    this.#wake();
    this.#changed();
  }

  /**
   * After a write to `pull`, makes every stack tree that shows it read its layers again a couple of
   * seconds after the last write of a burst, so the burst is read back once. The open pull
   * request's own tree doesn't read back a write to itself: its tab holds what it wrote.
   */
  #layerWritten(pull: PullRef): void {
    const soon = this.#config.monotonic() + WRITES_READ_BACK_AFTER;
    for (const { state, read } of this.#showing(pull)) {
      if (!state.pull.equals(pull) || !this.#open?.equals(pull)) read.againAt = soon;
    }
    this.#wake();
    this.#changed();
  }

  /** The read of its stack tree's layers of each watched pull request whose tree shows `pull`. */
  #showing(pull: PullRef): { state: PullState; read: ReadState }[] {
    return [...this.#pulls.values()].flatMap((state) => {
      const read = state.reads.get(STACK_LAYERS.name);
      if (read?.value === undefined || !state.pull.repo.equals(pull.repo)) return [];
      const { layers } = unchecked<StackLayerList>(read.value);
      return layers.some(({ number }) => number === pull.number) ? [{ state, read }] : [];
    });
  }

  /**
   * Notes that `changes` of `target` changed just now, for whatever is being read of them: it may
   * have been read before that, so what it answers isn't put in place of what's shown. What the
   * write's answer said of its reads, `took`, each of them holds from here on.
   */
  #wrote(target: Target, changes: Changes, took: readonly Took[] = []): void {
    if (target instanceof RepoRef) {
      const repo = this.#repos.get(target.key);
      if (repo) repo.written += 1;
      return;
    }
    const state = this.#pulls.get(target.key);
    if (state) {
      state.written += 1;
      if (changedOf(changes, DETAILS) !== undefined) state.detailsWritten += 1;
      for (const [name, read] of state.reads) {
        this.#readChanged(target, read, changedOf(changes, name));
      }
      for (const each of took) this.#safely(() => this.#lay(state, each));
    }
    const layers = changedOf(changes, STACK_LAYERS.name);
    for (const { state: other, read } of layers === undefined ? [] : this.#showing(target)) {
      if (other !== state) this.#readChanged(other.pull, read, layers);
    }
  }

  /**
   * Notes that a write changed `what` of `read`, kept for `pull`. A run of it under way that has
   * nothing to bring by now is let go of: it's asked again.
   */
  #readChanged(
    pull: PullRef,
    read: ReadState,
    what: readonly string[] | 'anything' | undefined,
  ): void {
    if (what === undefined) return;
    read.late = undefined;
    read.writes.push(what);
    const run = this.#running.get(readKey(read.kind.name, pull));
    if (run?.sent === undefined || read.value === undefined) return;
    if (what !== 'anything' && read.kind.around) return;
    this.#overtook(read, run.sent);
    this.#letGo((each) => each === run);
  }

  /**
   * Lays `change`, what a write's answer said of the read `name` of `state`'s pull request, over what
   * it holds. That's no read: what was changed on GitHub since, as a comment just made and deleted
   * there, may leave what it watches as it was, so it's read again whatever the next check says.
   */
  #lay(state: PullState, { name, change, merged, late }: Took): void {
    const { pull, reads } = state;
    if (merged) state.merged ??= this.#config.monotonic();
    const read = reads.get(name);
    if (!read) return;
    read.writes.push(change);
    if (read.value === undefined || read.fetchedAt === undefined) return;
    const { value: had } = read;
    if (late) {
      const until = this.#config.monotonic() + CHANGE_LANDS_WITHIN;
      read.late = { of: (brought) => late(had, brought), until };
    }
    const value = change(had);
    if (sameJson(read.value, value)) return;
    read.value = value;
    read.stamp = undefined;
    this.#save(pull, read);
    this.#emit({ kind: 'read', pull, name });
  }

  /**
   * Keeps what `read` of `pull` holds, once something other than a run of it changed that. A run that
   * brings the same only dates what's kept anew, which has to be what it holds.
   */
  #save(pull: PullRef, { kind: { name }, value, fetchedAt, stamp: stamped }: ReadState): void {
    if (fetchedAt === undefined) return;
    const entry = { value, fetchedAt, stamp: stamped };
    this.#cache.put(this.#login, pull.key, [{ name, entry }]).catch((error: unknown) => {
      this.#log(`writing the cache: ${String(error)}`);
    });
  }

  /**
   * Notes that a write ended during a run of `read`, sent at `sent`, which is asked again. The first
   * time that's at once. After that it waits twice as long as the run took, so while writes keep
   * coming, as quick replies do, a read that's slow for GitHub takes a third of the time at most.
   */
  #overtook(read: ReadState, sent: number): void {
    const now = this.#config.monotonic();
    const times = (read.overtaken?.times ?? 0) + 1;
    read.overtaken = { times, notBefore: times > 1 ? now + 2 * (now - sent) : now };
  }

  /**
   * Runs a write (a comment, a review, viewed marks, a merge) that changes each of `targets`, such as
   * a GitHub stack's pull requests and their repository's list of open ones, with the account's
   * client, in the account's queue: at once, but for the write before it, which it goes a second
   * after at least.
   *
   * Afterwards what Lo knows about `targets` is out of date, whether or not the write succeeded (a
   * failed one may still have reached GitHub): a pull request's details are fetched in full again,
   * and so are the layers of every stack tree that shows it; a repository's open pull requests are
   * listed again; and either is polled at once if it's watched. What `options` say it changes isn't
   * taken from a read sent before it ended ({@link WriteOptions.changes}). A rate limit the write
   * runs into pauses polling as a poll's would.
   *
   * While GitHub has asked Lo to hold off ({@link Poller.writesHeldUntil}), it isn't sent: it waits
   * until then, checking again at its turn in the queue, since a pause can start while it waits, or
   * answers something else ({@link WriteOptions.whilePaused}).
   *
   * Never sent again by Lo itself: one that failed may still have been done
   * ({@link GithubError.mayHavePosted}). Nothing stops it once it's sent, so closing what asked for
   * it can't cut a merge or a review off halfway. One the guard stops ({@link PollerOptions.guard}),
   * asked for or at its turn, isn't sent, and fails with the guard's error.
   */
  writeChanging<T>(
    targets: readonly Target[],
    request: (client: GithubClient) => Promise<T>,
    options: WriteOptions<T>,
  ): Promise<T> {
    const repos = reposOf(targets, options.repo);
    let over: (() => void) | undefined;
    try {
      over = this.#guard?.began(this.#login, repos);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const written = this.#writeChanging(targets, repos, request, options);
    const finished = written
      .then(() => {})
      .finally(() => {
        this.#writes.delete(finished);
        over?.();
      });
    this.#writes.add(finished);
    return written.then((result) => {
      if (result.ok) return result.value;
      throw result.error;
    });
  }

  async #writeChanging<T>(
    targets: readonly Target[],
    repos: readonly RepoRef[],
    request: (client: GithubClient) => Promise<T>,
    options: WriteOptions<T>,
  ): Promise<Settled<T>> {
    const { changes, took, again, whilePaused, content, signal, followUp } = options;
    /** What it changed: of all it may have, what its answer, `ended`, says it did. */
    const changedBy = (ended: Settled<T>): Changes | 'nothing' => {
      if (typeof changes !== 'function') return changes;
      return ended.ok ? changes(ended.value) : 'all';
    };
    let result: Settled<T> | undefined;
    while (result === undefined) {
      let client: GithubClient;
      try {
        client = await this.#client();
      } catch (error) {
        return { ok: false, error };
      }
      this.#takeIn(client);
      const until = this.writesHeldUntil();
      if (until !== undefined) {
        if (whilePaused) return { ok: true, value: whilePaused(until) };
        if (signal?.aborted) return { ok: false, error: abandoned(signal) };
        if (this.#stopped) return { ok: false, error: new Error(STOPPED_WAITING) };
        await this.#pause(until, signal);
        continue;
      }
      // Each request the write makes checks first that it hasn't been given up on.
      const sending = signal ? client.gated(givenUpOn(signal)) : client;
      const turn = await settle(
        this.#queue.write(async (): Promise<Settled<T> | undefined> => {
          // An answer since may have asked Lo to hold off: the client recorded it before the
          // request it answered gave up its place.
          this.#takeIn(client);
          if (this.writesHeldUntil() !== undefined) return undefined;
          // Right before it goes: nothing waits between this and the request.
          this.#guard?.check(this.#login, repos);
          // What it reads before it goes is as of now, not what a read under way brings.
          client.readAnew();
          const answer = await settle(request(sending));
          // Noted and taken in within the turn, so nothing read before the write lands meanwhile, and
          // the write after it sees what this one's answer said. What fails here is no answer to it.
          let said: readonly Took[] | undefined;
          if (answer.ok) this.#safely(() => (said = took?.(answer.value)));
          const wrote = (left?: readonly Took[]) => {
            const changed = changedBy(answer);
            if (changed === 'nothing') return;
            for (const target of targets) this.#wrote(target, changed, left);
          };
          this.#safely(() => wrote(said));
          this.#safely(() => {
            this.#answeredWith(client, answer);
            this.#heardWrite(client, answer, content ?? false);
          });
          if (answer.ok && followUp) {
            await this.#followUp(client, sending, followUp, answer.value);
            this.#safely(wrote);
          }
          return answer;
        }, signal),
      );
      // Given up on before it was sent.
      if (!turn.ok) return turn;
      result = turn.value;
    }
    const ended = result;
    this.#safely(() => {
      const rereads = again?.(ended) ?? [];
      for (const target of targets) {
        if (target instanceof PullRef) {
          for (const { name, afresh } of rereads) this.#readAgain(target, name, afresh, true);
        }
      }
    });
    const changed = changedBy(ended);
    if (changed !== 'nothing') {
      await Promise.all(targets.map((target) => this.#invalidate(target, changed)));
    }
    return ended;
  }

  /**
   * Lays `changes` over what's kept of `pull`, as a write's own answer does ({@link WriteOptions.took}):
   * for a write that ends later, as an async merge does, once a read says how.
   */
  took(pull: PullRef, changes: readonly Took[]): void {
    const state = this.#pulls.get(pull.key);
    if (!state) return;
    for (const each of changes) this.#safely(() => this.#lay(state, each));
    this.#wake();
  }

  /**
   * Sends the write `followUp` makes of `answer`, the answer of the write just sent, in the same
   * turn ({@link WriteOptions.followUp}). Whatever making or sending it throws, and a request that
   * fails, is logged and goes no further: the write it follows was sent, and answers as it did.
   */
  async #followUp<T>(
    client: GithubClient,
    sending: GithubClient,
    followUp: (answer: T) => ((client: GithubClient) => Promise<unknown>) | undefined,
    answer: T,
  ): Promise<void> {
    try {
      const next = followUp(answer);
      if (next === undefined) return;
      await new Promise((resolve) => setTimeout(resolve, this.#config.writeSpacing));
      // This write's answer, or anything heard since, may have asked Lo to hold off.
      this.#takeIn(client);
      if (this.writesHeldUntil() !== undefined) return;
      const followed = await settle(Promise.resolve().then(() => next(sending)));
      this.#answeredWith(client, followed);
      this.#heardWrite(client, followed, false);
      // Logged as well as left to whoever made it, who may never hear of it: a request that
      // threw as it was made never reached them.
      if (!followed.ok) this.#log(`a write's follow-up failed: ${String(followed.error)}`);
    } catch (error) {
      this.#log(`a write's follow-up failed: ${String(error)}`);
    }
  }

  /**
   * Until when GitHub has asked Lo to hold off writing, or nothing when it hasn't: while polling is
   * paused by a rate limit, used up or secondary, and for a minute after GitHub turned a write away
   * as content sent too fast, doubling with each in a row. Writes refuse or wait until then, as
   * {@link WriteOptions.whilePaused} says.
   */
  writesHeldUntil(): number | undefined {
    const { now, monotonic, secondaryMaxWait } = this.#config;
    const wall = now();
    const state = rateLimitState(this.#limits, this.#cooldownAt(wall), wall, this.#config);
    const paused = state.kind === 'paused' ? state.until : undefined;
    // Timed by the monotonic clock, so a wall clock set back or forward doesn't stretch or end it.
    const left =
      this.#tooFast === undefined
        ? 0
        : Math.min(this.#tooFast.until - monotonic(), secondaryMaxWait);
    const tooFast = left > 0 ? wall + left : undefined;
    if (paused === undefined || tooFast === undefined) return paused ?? tooFast;
    return Math.max(paused, tooFast);
  }

  /**
   * Whether a write of the account's asked for now would wait for another request of its to end first
   * ({@link RequestQueue.ahead}).
   */
  writesAhead(): boolean {
    return this.#queue.ahead;
  }

  /**
   * Waits for a pause until `until` to end, for a write: until then, or `maxWait` at most, since
   * timers stop while the computer sleeps, or until the poller stops or `signal` gives the write up.
   */
  async #pause(until: number, signal: AbortSignal | undefined): Promise<void> {
    const wait = Math.min(Math.max(until - this.#config.now(), 1), this.#config.maxWait);
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        this.#pauseWaiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, wait);
      signal?.addEventListener('abort', done, { once: true });
      this.#pauseWaiters.add(done);
    });
  }

  /**
   * Takes in a sent write's answer: GitHub turning it away as content sent too fast ("was submitted
   * too quickly") holds every write for a minute, doubling with each in a row up to 15 minutes.
   * GitHub doesn't say which writes count, so it holds them all. A write of content GitHub takes
   * (`content`) ends the run; one of anything else says nothing about that limit. Polls go on:
   * reads aren't content. The run is kept on the account's client, so a poller that replaces this
   * one holds writes as long, and doubles from where this one got to.
   */
  #heardWrite(client: GithubClient, result: Settled<unknown>, content: boolean): void {
    if (!result.ok) return;
    const known = client.tooFast();
    if (!isTooFast(result.value)) {
      if (content && known && !isRefusalValue(result.value)) {
        client.setTooFast({ ...known, inARow: 0 });
        this.#tooFast = client.tooFast();
      }
      return;
    }
    const inARow = (known?.inARow ?? 0) + 1;
    const { secondaryFirstWait, secondaryMaxWait, monotonic } = this.#config;
    const wait = backoff(inARow, secondaryFirstWait, secondaryMaxWait, 0, 0);
    client.setTooFast({ inARow, until: monotonic() + wait });
    this.#tooFast = client.tooFast();
    this.#log(`GitHub turned a write away as sent too fast; writing again in ${wait / 1000} s`);
    this.#changed();
  }

  /** Settles once every write sent or waiting in the account's queue has, with what follows it here. */
  async unfinishedWrites(): Promise<void> {
    while (this.#writes.size > 0) await Promise.all(this.#writes);
  }

  /** Whether any write is sent or waiting in the account's queue. */
  hasUnfinishedWrites(): boolean {
    return this.#writes.size > 0;
  }

  /** How long the account's queue waits between writes, for a write that sends two in its turn. */
  get writeSpacing(): number {
    return this.#config.writeSpacing;
  }

  /**
   * Runs a read that isn't a poll, such as asking how an async merge went, with the account's
   * client: each request of it waits for its place in the account's queue, as one someone at the
   * screen waits on unless `priority` says otherwise. Its rate limit is recorded as a poll's is. Once
   * it's given up on through `signal`, none of its requests is made, and one under way is cancelled.
   */
  async readOnce<T>(
    request: (client: GithubClient) => Promise<T>,
    signal?: AbortSignal,
    priority: ReadPriorityNow = 'foreground',
  ): Promise<T> {
    if (signal?.aborted) throw abandoned(signal);
    const client = await this.#client();
    const gated = client.gated(this.#queue.gate(priority, signal), signal);
    const result = await settle(Promise.resolve().then(() => request(gated)));
    this.#answeredWith(client, result);
    if (result.ok) return result.value;
    throw result.error;
  }

  /**
   * Something Lo did changed `target` on GitHub after the write that asked for it returned, as an
   * async merge does when it ends: forgets what makes `target` look current, so it's fetched again,
   * at once if it's watched. Nothing sent before this is taken for how it is now, whatever asks.
   */
  async changed(target: Target): Promise<void> {
    this.#wrote(target, 'all');
    this.#latest?.readAnew();
    await this.#invalidate(target, 'all');
  }

  /**
   * Where attachments to comments on `repo` go, and whether the account may upload them
   * ({@link attachmentTarget}). It's read once, in the account's queue as a read someone is waiting
   * on, and kept for as long as the poller runs; one that fails isn't kept, so the next asks again.
   * Given up through `signal`, it fails with the signal's reason, while the read goes on for anyone
   * else waiting.
   */
  attachmentTarget(repo: RepoRef, signal?: AbortSignal): Promise<AttachmentTarget> {
    let target = this.#attachmentTargets.get(repo.key);
    if (!target) {
      const reading = this.readOnce((client) => attachmentTarget(client, repo));
      target = reading;
      this.#attachmentTargets.set(repo.key, reading);
      reading.catch(() => {
        if (this.#attachmentTargets.get(repo.key) === reading) {
          this.#attachmentTargets.delete(repo.key);
        }
      });
    }
    return untilGivenUp(target, signal);
  }

  /**
   * `pull`'s files at `head`, as GitHub lists them ({@link readPullFiles}), within `limits`, for
   * `asker`: read once for everyone who asks, as the diff and the tree each do as a tab opens
   * ({@link SharedPullFiles}). Where a page of the list doesn't say which head it's of, the list is of
   * the one GitHub is at once it's read, or of the one the other pages say where `limits` leave no
   * request to ask, if any does.
   */
  pullFiles(pull: PullRef, head: string, limits: ReadFiles, asker: FilesAsker): Promise<PullFiles> {
    return this.#pullFiles.read(pull, head, limits, asker);
  }

  /**
   * Asks for the first page of `pull`'s files for `asker` beside the read that says which head it's
   * at, as whoever opens a pull request on its diff waits for both; or, with `again`, for the files
   * Lo has read before beside the read that says whether there's been a push, as whoever refreshes
   * its diff does. {@link Poller.pullFiles} begins with them ({@link SharedPullFiles.begin},
   * {@link SharedPullFiles.beginAgain}). While GitHub has told Lo to wait, and for as long as requests
   * go one at a time after that, nothing is asked for ahead of when it's needed.
   */
  beginPullFiles(pull: PullRef, limits: ReadFiles, asker: FilesAsker, again = false): void {
    if (this.#status.rateLimit.kind === 'paused' || this.#queue.slowed) return;
    if (again) this.#pullFiles.beginAgain(pull, limits, asker);
    else this.#pullFiles.begin(pull, limits, asker);
  }

  async #readPullFiles(
    pull: PullRef,
    limits: ReadFiles,
    gate: RequestGate,
    head: string,
    begun?: readonly Promise<FilesPage | undefined>[],
  ): Promise<PullFiles> {
    const count = await this.#countFiles(pull, head);
    const listed = await this.#answered((client) =>
      readPullFiles(client.gated(gate), pull, limits, count, begun),
    );
    if (listed.named) return listed;
    return { ...listed, head: (await this.#headNow(pull, limits, gate)) ?? listed.head };
  }

  /** The head GitHub says `pull` is at now: free where that's the one Lo has. */
  async #headNow(pull: PullRef, limits: ReadFiles, gate: RequestGate): Promise<string | undefined> {
    const state = this.#pulls.get(pull.key);
    const known = state?.summary?.value;
    return this.#answered(async (client) => {
      if (requestsLeft(client.rateLimits(), limits.keepRequests, new Date()) <= 0) return undefined;
      const { summary } = await askPull(client.gated(gate), pull, known, known && state?.seen);
      return summary.notModified ? known?.head.sha : summary.value.head.sha;
    });
  }

  /** Does `read` as this account, and takes in how it went. */
  async #answered<T>(read: (client: GithubClient) => Promise<T>): Promise<T> {
    const client = await this.#client();
    const result = await settle(read(client));
    this.#answeredWith(client, result);
    if (result.ok) return result.value;
    throw result.error;
  }

  /**
   * How many files GitHub says `pull` changes at `head`, if Lo has that. A tab asks for the files as
   * soon as its own read of the pull request names its head, just before the poller takes that in.
   */
  async #countFiles(pull: PullRef, head: string): Promise<number | undefined> {
    const state = this.#pulls.get(pull.key);
    const there = () => (state?.summary?.value.head.sha === head ? state.summary.value : undefined);
    if (there() === undefined) await state?.opening;
    return there()?.changed_files;
  }

  /**
   * The HTML GitHub renders for the posts on `pull` whose node IDs are `ids`, and for its
   * description when asked ({@link readRenderedBodies}), read as this account, up to 100 posts a
   * request. Never kept: its images' addresses are signed afresh on every read. Given up through
   * `signal`, it fails with the signal's reason.
   */
  renderedBodies(
    pull: PullRef,
    ids: readonly string[],
    { description, signal }: RenderedBodiesOptions & { signal?: AbortSignal | undefined } = {},
  ): Promise<RenderedBodies> {
    return this.readOnce(
      (client) => readRenderedBodies(client, pull, ids, { description }),
      signal,
    );
  }

  /**
   * Uploads `file` to `repo`, the pull request's base repository, as the account
   * ({@link uploadAttachment}), and answers with the attachment's address. While GitHub has asked
   * Lo to hold off writing ({@link Poller.writesHeldUntil}), it isn't sent: it's refused as
   * `paused`, when asked for and again at its turn.
   *
   * One the guard stops ({@link PollerOptions.guard}) isn't sent either, and fails with its error.
   *
   * Uploads go one at a time, in the order they came, in a queue of their own: a large video takes
   * minutes, and never holds up the account's writes. Only the first read of where `repo`'s
   * attachments go ({@link Poller.attachmentTarget}) goes in the account's queue. A rate limit
   * GitHub answers an upload with pauses polling and writes as any request's does.
   *
   * Given up through `signal`, one waiting for its turn is never sent, and one being sent is
   * cancelled, though it may have reached GitHub; either fails with the signal's reason. `progress`
   * hears how much has been sent, when the account's `fetch` can tell. Given a `token`, it's sent
   * as that token instead of the account's, as {@link UploadOptions.token} says, through the same
   * queue and checks; the poller never keeps it. Never sent again by Lo itself, since an upload
   * can't be undone.
   */
  async upload(
    repo: RepoRef,
    file: PreparedAttachment,
    options: UploadOptions = {},
  ): Promise<string | UploadRefusal> {
    const { signal } = options;
    if (signal?.aborted) throw abandoned(signal);
    const over = this.#guard?.began(this.#login, [repo]);
    try {
      return await this.#upload(repo, file, options);
    } finally {
      over?.();
    }
  }

  async #upload(
    repo: RepoRef,
    file: PreparedAttachment,
    options: UploadOptions,
  ): Promise<string | UploadRefusal> {
    const { signal } = options;
    this.#takeIn(await this.#client());
    const held = this.writesHeldUntil();
    if (held !== undefined) return { refusal: 'paused', until: held };
    const target = await this.attachmentTarget(repo, signal);
    return this.#uploads.write(async (): Promise<string | UploadRefusal> => {
      if (this.#stopped) throw new Error(STOPPED_UPLOADING);
      const client = await this.#client();
      // GitHub may have asked Lo to hold off while it waited.
      this.#takeIn(client);
      const until = this.writesHeldUntil();
      if (until !== undefined) return { refusal: 'paused', until };
      this.#guard?.check(this.#login, [repo]);
      const result = await settle(uploadAttachment(client, target.repositoryId, file, options));
      this.#answeredWith(client, result);
      if (result.ok) return result.value;
      throw result.error;
    }, signal);
  }

  /**
   * Sends `write`, which `@lo/review`'s pending review planned for `pull`, reading back what the
   * check can't see ({@link sendReview}), and telling `hooks` as it goes and as GitHub has made it.
   */
  sendReview(
    pull: PullRef,
    write: ReviewWrite,
    hooks?: SendHooks,
  ): Promise<Sent | ReviewWriteRefusal> {
    return sendReview(this, pull, write, hooks);
  }

  /** Resolves or unresolves a review thread on `pull` ({@link resolveThreadOn}). */
  resolveThread(
    pull: PullRef,
    thread: string,
    resolved: boolean,
  ): Promise<undefined | ReviewWriteRefusal> {
    return resolveThreadOn(this, pull, thread, resolved);
  }

  /** Replaces the text of a comment on `pull` ({@link editCommentOn}). */
  editComment(
    pull: PullRef,
    comment: CommentId,
    body: string,
  ): Promise<undefined | ReviewWriteRefusal> {
    return editCommentOn(this, pull, comment, body);
  }

  /** Deletes a comment on `pull` ({@link deleteCommentOn}). */
  deleteComment(pull: PullRef, comment: CommentId): Promise<undefined | ReviewWriteRefusal> {
    return deleteCommentOn(this, pull, comment);
  }

  /** Comments on `pull` in its conversation ({@link addConversationCommentOn}). */
  addConversationComment(
    pull: PullRef,
    pullRequestId: string,
    body: string,
  ): Promise<string | ReviewWriteRefusal> {
    return addConversationCommentOn(this, pull, pullRequestId, body);
  }

  /**
   * Asks GitHub to merge `pull` in the background ({@link mergeAsyncOn}). Only `MergeJobs` sends
   * one.
   */
  mergeAsync(
    pull: PullRef,
    request: MergeRequest,
    options?: MergeChecks,
  ): Promise<Submitted | MergeRefusal> {
    return mergeAsyncOn(this, pull, request, options);
  }

  /** Where an async merge stands: a read in the account's queue ({@link mergeAsyncResultOf}). */
  mergeAsyncResult(pull: PullRef, uuid: string, signal?: AbortSignal): Promise<AsyncMerge> {
    return mergeAsyncResultOf(this, pull, uuid, signal);
  }

  /** Adds `pull` to its base branch's merge queue ({@link enqueueOn}). */
  enqueue(
    pull: PullRef,
    pullRequestId: string,
    expectedHead: string,
    jumping: boolean,
  ): Promise<QueueEntry | MergeRefusal> {
    return enqueueOn(this, pull, pullRequestId, expectedHead, jumping);
  }

  /** Takes `pull` out of `branch`'s merge queue, with the layers above it that leave with it ({@link dequeueOn}). */
  dequeue(
    pull: PullRef,
    pullRequestId: string,
    branch: string,
    above: readonly number[],
  ): Promise<Dequeued | MergeRefusal> {
    return dequeueOn(this, pull, pullRequestId, branch, above);
  }

  /** Moves `pull` to the front of its base branch's merge queue ({@link jumpOn}). */
  jump(pull: PullRef, pullRequestId: string, expectedHead: string): Promise<Jumped | MergeRefusal> {
    return jumpOn(this, pull, pullRequestId, expectedHead);
  }

  /** Turns on auto-merge for `pull` ({@link enableAutoMergeOn}). */
  enableAutoMerge(
    pull: PullRef,
    pullRequestId: string,
    request: AutoMergeRequest,
    options?: MergeChecks,
  ): Promise<AutoMergeState | MergeRefusal> {
    return enableAutoMergeOn(this, pull, pullRequestId, request, options);
  }

  /** Turns auto-merge off for `pull` ({@link disableAutoMergeOn}). */
  disableAutoMerge(
    pull: PullRef,
    pullRequestId: string,
    options?: MergeChecks,
  ): Promise<AutoMergeState | MergeRefusal> {
    return disableAutoMergeOn(this, pull, pullRequestId, options);
  }

  /**
   * Makes `prs`, bottom to top, a GitHub stack in `repo` ({@link createStackIn}). Each of these stack
   * writes can be given up on through `signal`, as when the plan it's a step of is cancelled.
   */
  createStack(
    repo: RepoRef,
    prs: readonly number[],
    signal?: AbortSignal,
  ): Promise<GithubStack | MergeRefusal> {
    return createStackIn(this, repo, prs, signal);
  }

  /** Adds `prs` to the top of GitHub stack `stack` in `repo` ({@link addToStackIn}). */
  addToStack(
    repo: RepoRef,
    stack: number,
    prs: readonly number[],
    signal?: AbortSignal,
  ): Promise<GithubStack | MergeRefusal> {
    return addToStackIn(this, repo, stack, prs, signal);
  }

  /** Takes what it can out of GitHub stack `stack` in `repo`, while it holds exactly `prs` ({@link unstackIn}). */
  unstack(
    repo: RepoRef,
    stack: number,
    prs: readonly number[],
    signal?: AbortSignal,
  ): Promise<{ left: GithubStack | undefined } | MergeRefusal> {
    return unstackIn(this, repo, stack, prs, signal);
  }

  /** Moves a pull request in `repo` onto another base branch, as a plan's step does ({@link retargetIn}). */
  retarget(
    repo: RepoRef,
    move: Retarget,
    signal?: AbortSignal,
  ): Promise<PullSummary | MergeRefusal> {
    return retargetIn(this, repo, move, signal);
  }

  /** Runs one step of "Make this a GitHub stack" ({@link runConversionStepIn}). */
  runConversionStep(
    repo: RepoRef,
    step: ConversionStep,
    signal?: AbortSignal,
    going?: () => void,
  ): Promise<StepDone | MergeRefusal> {
    return runConversionStepIn(this, repo, step, signal, going);
  }

  /**
   * The account's client, for a write or a read outside polls. Throws a `GithubError`:
   * `unauthorized` for a signed-out account, `tokenUnavailable` when its token can't be read now.
   */
  async #client(): Promise<GithubClient> {
    try {
      this.#latest = await this.#accounts.client(this.#login);
      return this.#latest;
    } catch (error) {
      if (error instanceof GithubError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new GithubError(
        this.#accountSignedOut()
          ? { kind: 'unauthorized', message }
          : { kind: 'tokenUnavailable', message },
        { cause: error },
      );
    }
  }

  /**
   * Takes in what a write's or a read's answer says about the account: GitHub answered, so it's not
   * offline; the rate limits it reported; and a rate limit it ran into, which pauses polling as a
   * poll's would.
   */
  #answeredWith(client: GithubClient, result: Settled<unknown>): void {
    if (answered(result) && this.#offline !== undefined) {
      this.#offline = undefined;
      // The loop may be waiting out the backoff, as for a read someone waits on: it goes now.
      this.#wake();
    }
    this.#takeIn(client);
  }

  /**
   * Takes in what the account's answers said about the rate limit: what's left of each limit, and
   * each refusal the client heard that isn't taken in yet, which pauses polling and writes as
   * {@link Poller.#rateLimited} says, from when GitHub answered. A refusal heard long before, as by
   * the client of a poller this one replaced, asks for a pause that's over. Also the run of writes
   * GitHub turned away as content sent too fast, which holds writes ({@link Poller.#heardWrite}).
   */
  #takeIn(client: GithubClient): void {
    this.#limits = client.rateLimits();
    this.#tooFast = client.tooFast();
    for (const heard of client.rateLimited()) {
      if (this.#heardLimits.has(heard)) continue;
      this.#heardLimits.add(heard);
      this.#log(`GitHub's rate limit: ${heard.detail.message}`);
      this.#rateLimited(heard);
    }
    this.#refreshStatus();
  }

  /**
   * The pause GitHub asked for in a refusal, as the governor takes it at `wall`: until a wall-clock
   * time. One timed by the monotonic clock ends after the time it has left, however the wall clock
   * has been set since.
   */
  #cooldownAt(wall: number): Cooldown | undefined {
    const pause = this.#cooldown;
    if (pause === undefined || pause.clock === 'wall') return pause;
    const left = this.#left(pause);
    return left > 0 ? { until: wall + left, reason: pause.reason } : undefined;
  }

  /**
   * Has `target` polled again, at once if it's watched, since `changes` of it changed. Its details are
   * fetched again whatever that says only when they're named: of everything else that may change them,
   * the poll says so ({@link areDetailsOutdated}).
   */
  async #invalidate(target: Target, changes: Changes): Promise<void> {
    const details = changes !== 'all' && changedOf(changes, DETAILS) !== undefined;
    if (target instanceof PullRef) {
      const state = this.#pulls.get(target.key);
      if (state) {
        if (details) state.check = undefined;
        state.readAt = undefined;
        state.schedule.force();
      }
      this.#layerWritten(target);
    } else {
      const state = this.#repos.get(target.key);
      if (state) {
        state.schedule.force();
        state.needed = state.schedule.forced;
      }
    }
    this.#wake();
    this.#changed();
    if (!details || target instanceof RepoRef) return;
    try {
      await this.#cache.remove(this.#login, target.key, CHECK);
    } catch (error) {
      this.#log(`writing the cache: ${String(error)}`);
    }
  }

  #recordRecent(pull: PullRef): void {
    const openedAt = this.#openedAt;
    if (openedAt === undefined) return;
    const title = this.#pulls.get(pull.key)?.details?.value.title;
    void this.#cache
      .recordRecent({ pull, title, login: this.#login, openedAt })
      .catch((error: unknown) => this.#log(`recording a recent pull request: ${String(error)}`));
  }

  #emit(event: PollEvent): void {
    for (const listener of this.#listeners) this.#safely(() => listener(event));
  }

  #changed(): void {
    for (const observer of this.#observers) this.#safely(observer);
    this.#settleRefreshes();
  }

  /**
   * Runs `follow`, which follows something that happened, such as a listener told of a write's
   * answer. What it throws is logged and goes no further: a write GitHub took was done all the same,
   * and mustn't look like one that failed.
   */
  #safely(follow: () => void): void {
    try {
      follow();
    } catch (error) {
      this.#log(`following what changed: ${String(error)}`);
    }
  }

  /**
   * Has the loop look for what's due now, and the queue for what may go, since who waits on a read
   * may have changed.
   */
  #wake(): void {
    this.#woken = true;
    this.#wakeUp?.();
    this.#queue.look();
  }

  /** Waits `wait`, or until woken. A wake while nothing waits ends the next wait at once. */
  async #sleep(wait: number): Promise<void> {
    if (!this.#woken) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.#wakeUp = undefined;
          resolve();
        };
        const timer = setTimeout(done, wait);
        this.#wakeUp = done;
      });
    }
    this.#woken = false;
  }

  #refreshStatus(): void {
    const now = this.#config.now();
    const status: PollStatus = {
      rateLimit: rateLimitState(this.#limits, this.#cooldownAt(now), now, this.#config),
      offline: this.#offline && { ...this.#offline.status },
      signedOut: this.#signedOut,
    };
    if (!sameJson(status, this.#status)) {
      this.#status = status;
      this.#changed();
    }
  }

  /**
   * Every poll that's due at some point, the open pull request's first, but for those of what the
   * cache is still loading for: nothing while the account is signed out, or GitHub has asked Lo to
   * hold off.
   */
  #due(now: number): Due[] {
    const config = this.#config;
    const rateLimit = this.#status.rateLimit;
    if (this.#stopped || this.#finishing || this.#signedOut) return [];
    if (rateLimit.kind === 'paused') return [];
    const due: Due[] = [];
    /** Notes `each`. One that tries GitHub while it can't be reached goes when Lo said it would. */
    const add = (each: Due) => {
      const { priority } = each;
      due.push({ ...each, priority: () => (this.#offline ? 'foreground' : priority()) });
    };
    /**
     * Notes `job`, polled as `schedule` and `tier` say, or at `owed` if it's owed sooner, unless its
     * tier isn't polled at all under `limit`.
     */
    const poll = (
      schedule: Schedule,
      tier: Tier,
      job: Job,
      priority: () => ReadPriority,
      owed?: number,
      limit: RateLimitState = rateLimit,
    ) => {
      const every = interval(tier, this.#presence, limit, config);
      if (every === undefined) return;
      const forced = schedule.isForced();
      const last = schedule.lastPolled;
      const at = forced ? now : this.#onceBack(owed ?? (last === undefined ? now : last + every));
      add({ key: keyOf(job), job, at, priority, ticket: schedule.forced, forced });
    };
    /** Notes what else is due of `state`'s pull request. */
    const rest = (state: PullState) => {
      for (const { job, at, priority } of this.#pullJobs(state, now)) {
        add({
          key: keyOf(job),
          job,
          at: this.#onceBack(at),
          priority,
          ticket: 0,
          forced: false,
        });
      }
    };
    const open = this.#open && this.#pulls.get(this.#open.key);
    if (open && open.loading.length === 0) {
      const { pull, schedule, written } = open;
      const own = () => (this.#open?.equals(pull) ? 'foreground' : 'background');
      poll(schedule, 'open', { kind: 'open', pull, written }, own);
      const glances: [Job, number | undefined][] = [
        [{ kind: 'glance', pull, written }, open.glancedAt],
      ];
      const commit = goingAt(open);
      if (commit !== undefined) glances.push([{ kind: 'runs', pull, commit }, open.runsAt]);
      for (const [job, last] of glances) {
        const next = this.#glanceDue(open, last, now);
        if (next === undefined) continue;
        const priority = () => (own() === 'foreground' ? 'next' : 'background');
        const at = this.#onceBack(next);
        add({ key: keyOf(job), job, at, priority, ticket: 0, forced: false });
      }
      rest(open);
    }
    for (const state of this.#pulls.values()) {
      const { pull, schedule, loading } = state;
      if (this.#open?.equals(pull) || loading.length > 0) continue;
      // Asked for at once, as after a write to it.
      const priority = () => (schedule.isForced() ? 'next' : 'background');
      poll(schedule, 'watched', { kind: 'watched', pull }, priority);
      rest(state);
    }
    for (const state of this.#repos.values()) {
      const job = this.#readNeighbours && this.#repoJob(state, now);
      if (job === undefined) continue;
      const priority = () => this.#listPriority(state);
      const { seeds, front, known } = job.ask;
      const old = state.list !== undefined && this.#isOld(state.list);
      const owed = seeds.flatMap((seed) => {
        const key = seedKey(seed);
        const soon = [Math.max(now, state.retryAt ?? now)];
        if (!state.around.has(key)) return soon;
        if (seed.number !== front) return [];
        if (old || state.short.has(key)) return soon;
        if (state.behind?.key === key) return [state.behind.at];
        // GitHub gave it as it was before a push while another tab was on screen.
        return known && isBehind(known, seed) ? soon : [];
      });
      const at = owed.length > 0 ? Math.min(...owed) : undefined;
      // Nobody has looked at it for a while: it's read once a tab of it is shown, or moves.
      if (at === undefined && !state.schedule.isForced() && !this.#shownLately(state, now)) {
        continue;
      }
      const { schedule, pressed } = state;
      const limit: RateLimitState = pressed > schedule.served ? { kind: 'normal' } : rateLimit;
      poll(schedule, 'stacks', job, priority, at, limit);
    }
    const next = this.#nextBehind(due, now);
    if (next) add(next);
    return due;
  }

  /**
   * What's read next, if anything, of the pull requests in tabs behind that GitHub said changed, so
   * that they're up to date once shown: the check, the details if that says they changed, then the
   * reads it found out of date. One at a time over all of them, once nothing of `due` that the reader
   * looks at or waits for is due at `now`; and none while less than half of a rate limit is left,
   * GitHub is out of reach, or Lo has been out of front for a while. Then it's read once it's shown.
   */
  #nextBehind(due: readonly Due[], now: number): Due | undefined {
    const wall = this.#config.now();
    const front = this.#presence === 'front' ? wall : (this.#leftAt ?? wall);
    if (this.#offline || wall - front >= BEHIND_FOR) return undefined;
    if (!hasPlenty(this.#limits, wall, this.#config)) return undefined;
    if (due.some(({ at, priority }) => at <= now && priority() !== 'background')) return undefined;
    const taken = new Set(due.map(({ key }) => key));
    const all: PullJob[] = [];
    for (const state of this.#pulls.values()) {
      const { pull, behind: left, written } = state;
      if (left === undefined || this.#open?.equals(pull) || state.loading.length > 0) continue;
      if (left.checkAt !== undefined) {
        const priority = () => (this.#open?.equals(pull) ? 'foreground' : 'background');
        all.push({ job: { kind: 'open', pull, written }, at: left.checkAt, priority });
      } else {
        all.push(...this.#detailsJobs(state, now));
        for (const read of state.reads.values()) {
          if (left.reads.has(read)) all.push(...this.#readJobs(state, read, now));
        }
      }
    }
    const [next] = all
      .filter(({ job }) => !taken.has(keyOf(job)))
      .toSorted((one, other) => one.at - other.at);
    return next && { ...next, key: keyOf(next.job), ticket: 0, forced: false };
  }

  /**
   * When the open pull request is glanced at next, between its polls, `last` having been when it was
   * last: nothing while a poll is under way or due first, since it asks the same and more, or after
   * one that failed.
   */
  #glanceDue(
    { pull, schedule, opening, written }: PullState,
    last: number | undefined,
    now: number,
  ): number | undefined {
    const { lastPolled } = schedule;
    const every = (tier: Tier) =>
      interval(tier, this.#presence, this.#status.rateLimit, this.#config);
    const [glance, poll] = [every('glance'), every('open')];
    if (lastPolled === undefined || glance === undefined || poll === undefined) return undefined;
    if (opening || schedule.isForced() || this.#failures.get(pull.key)?.details === false) {
      return undefined;
    }
    if (this.#running.has(keyOf({ kind: 'open', pull, written }))) return undefined;
    const at = Math.max(lastPolled, last ?? lastPolled) + glance;
    return Math.max(at, now) < lastPolled + poll ? at : undefined;
  }

  /** Whether a tab of `state`'s repository is on screen, or was a little while ago. */
  #shownLately({ repo, shownAt }: RepoState, now: number): boolean {
    if (this.#open?.repo.equals(repo)) return true;
    return shownAt !== undefined && now - shownAt < STACKS_KEPT_FOR;
  }

  /** `at`, or when Lo tries GitHub again while it can't be reached, whichever is later. */
  #onceBack(at: number): number {
    return Math.max(at, this.#offline?.retryAt ?? at);
  }

  /**
   * The watched pull requests of `repo` to find the stacks of, as they were last read: none before
   * one was, or while the cache is still loading for any, so those restored together go together.
   */
  #seeds(repo: RepoRef): StackSeed[] {
    const pulls = [...this.#pulls.values()].filter(({ pull }) => pull.repo.equals(repo));
    if (pulls.some(({ loading }) => loading.length > 0)) return [];
    return pulls.flatMap(({ summary }) => (summary ? [stackSeed(summary.value)] : []));
  }

  /** The poll of a watched repository as things stand: nothing until there's a stack to look for. */
  #repoJob(state: RepoState, now: number): Extract<Job, { kind: 'repo' }> | undefined {
    if (state.loading.length > 0) return undefined;
    const seeds = this.#seeds(state.repo);
    if (seeds.length === 0) return undefined;
    const wall = this.#config.now();
    const { rules, list, rulesRetryAt, written } = state;
    return {
      kind: 'repo',
      repo: state.repo,
      ask: {
        seeds,
        front: this.#open?.repo.equals(state.repo) ? this.#open.number : undefined,
        known: list?.value,
        carry: list !== undefined && wall - list.fetchedAt < CARRY_MAX_AGE,
        kept: state.kept,
        afresh: state.schedule.isForced(),
        room: () => this.#stackPointsLeft(state.repo),
        pay: (points) => this.#payForStacks(state.repo, points),
        seen: isOnScreen(this.#presence),
        rules: rules?.value,
        readRules:
          rules === undefined ||
          (rules.value.unavailable !== undefined
            ? rulesRetryAt === undefined || rulesRetryAt <= now
            : wall - rules.fetchedAt >= TRUNK_RULES_MAX_AGE),
        now: wall,
      },
      written,
    };
  }

  /** How many more points finding `repo`'s stacks may take in the hour up to now. */
  #stackPointsLeft(repo: RepoRef): number {
    const now = this.#config.monotonic();
    this.#stackPoints = this.#stackPoints.filter(({ at }) => now - at < HOUR);
    const taken = { repository: 0, account: 0 };
    for (const { of, points } of this.#stackPoints) {
      taken.account += points;
      if (of === repo.key) taken.repository += points;
    }
    return Math.min(
      STACK_POINTS.repository - taken.repository,
      STACK_POINTS.account - taken.account,
    );
  }

  /** Counts `points` a request for `repo`'s stacks is about to take, until it's heard how many it took. */
  #payForStacks(repo: RepoRef, points: number): (took: number) => void {
    const paid = { of: repo.key, at: this.#config.monotonic(), points };
    this.#stackPoints.push(paid);
    return (took) => {
      paid.points = took;
    };
  }

  /**
   * Who waits on the poll of a watched repository: a merge or a change to a stack that needs its
   * list, or one pressed before it says what that takes; or whoever looks at the open pull request,
   * whose stack isn't known yet, or not since a push, or is too old to go by, or which they refreshed,
   * behind the rest of what's on screen.
   */
  #listPriority(state: RepoState): ReadPriority {
    const { repo, schedule, needed, list } = state;
    if (needed > schedule.served) return 'foreground';
    const old = list !== undefined && this.#isOld(list);
    const unsaid = (pull: PullRef) =>
      pull.repo.equals(repo) &&
      (old || !saysOf(state, pull.number, this.#pulls.get(pull.key)?.summary?.value));
    if ([...this.#waitedOn.values()].some(({ pull }) => unsaid(pull))) return 'foreground';
    if (!this.#open?.repo.equals(repo)) return 'background';
    return unsaid(this.#open) || schedule.isForced() ? 'next' : 'background';
  }

  /** Whether `list` is too old to go by ({@link isListOld}). */
  #isOld({ fetchedAt: listedAt }: Cached<OpenPullRequestList>): boolean {
    return isListOld({ listedAt, listEvery: this.listSchedule().every }, this.#config.now());
  }

  /** Whether details and reads are fetched again once they're old: on screen, unless the rate limit is very low. */
  #refreshesDetails(): boolean {
    return isOnScreen(this.#presence) && this.#status.rateLimit.kind !== 'openOnly';
  }

  /**
   * What else is due of `state`'s pull request at some point. Of the open one, its details, when a
   * check said they changed, and its reads; of another, only a read someone waits on, as a merge
   * does, wherever the reader has gone since they pressed it, but for what's read of it once it
   * changed ({@link Poller.#nextBehind}).
   */
  #pullJobs(state: PullState, now: number): PullJob[] {
    const { pull, reads } = state;
    const { rateLimit } = this.#status;
    if (interval('open', this.#presence, rateLimit, this.#config) === undefined) return [];
    const shown = this.#open?.equals(pull) === true;
    return [
      ...(shown ? this.#detailsJobs(state, now) : []),
      ...[...reads.values()]
        .filter((read) => shown || isWaitedOn(read))
        .flatMap((read) => this.#readJobs(state, read, now)),
    ];
  }

  /** The poll of `state`'s pull request's details, if a check said they changed. */
  #detailsJobs(state: PullState, now: number): PullJob[] {
    const { pull, detailsDue: check, detailsWritten: written } = state;
    if (check === undefined) return [];
    const priority = () => {
      if (!this.#open?.equals(pull)) return 'background';
      // Nothing can be written to it before Lo has them.
      return state.details === undefined ? 'foreground' : 'next';
    };
    return [{ job: { kind: 'details', pull, check, written }, at: now, priority }];
  }

  /**
   * The next run of `read`, one of `state`'s pull request's, if it's due at some point.
   *
   * Before the first check is in, only what the reader waits longest for goes, beside it: the reads
   * that can be held to that check afterwards ({@link Poller.#runsUnchecked}). So does what's early,
   * before one that has what GitHub said changed.
   */
  #readJobs(state: PullState, read: ReadState, now: number): PullJob[] {
    const { pull } = state;
    const { kind, run, generation, writes } = read;
    const { name, watched, early } = kind;
    if (read.loading) return [];
    const check = checkFor(state, read);
    if (check === undefined && !this.#runsUnchecked(pull, read)) return [];
    const at = this.#readDue(state, read, check, now);
    if (at === undefined) return [];
    const job: ReadJob = {
      name,
      run,
      known: read.afresh ? undefined : read.value,
      stamp: check && stamp(check, watched),
      dated: early ? changedAt(state) : undefined,
      generation,
      written: writes.length,
    };
    const first = this.#refreshes.get(pull.key)?.first ?? [];
    const priority = () => {
      if (isWaitedOn(read)) return 'foreground';
      if (!this.#open?.equals(pull)) return 'background';
      // Changed by a write someone looks for the result of, or due when Lo said it would try it
      // again.
      const changed = writes.length !== read.after;
      if (changed || read.retryAt !== undefined) return 'foreground';
      if (read.value === undefined && read.first !== undefined) return priorityNow(read.first);
      return first.includes(name) ? 'foreground' : 'next';
    };
    return [{ job: { kind: 'read', pull, read: job }, at, priority }];
  }

  /**
   * Whether `read`, kept for `pull`, runs while there's no check of that to go by: one that can be
   * held to a check afterwards ({@link ReadKind.agrees}). Its first run doesn't while GitHub won't
   * answer for the pull request, as for one that's gone.
   */
  #runsUnchecked(pull: PullRef, { kind, value }: ReadState): boolean {
    if (kind.agrees === undefined) return false;
    return value !== undefined || this.#failures.get(pull.key)?.details !== false;
  }

  /**
   * When `read`, one of `state`'s pull request's, is due, if it is, as `check` has what it watches.
   * With no check to say so, what it has gets old, or is asked for again, or GitHub said that the pull
   * request changed since.
   */
  #readDue(
    state: PullState,
    read: ReadState,
    check: PullRequestCheck | undefined,
    now: number,
  ): number | undefined {
    let at: number | undefined;
    if (read.value === undefined || hasNews(state, read)) {
      at = now;
    } else if (read.laterAt !== undefined && !isSuperseded(read)) {
      at = read.laterAt;
    } else if (check ? read.stamp !== stamp(check, read.kind.watched) : isSuperseded(read)) {
      // A check asked for at once is on its way, and may say something else changed too: a read that
      // has something to show waits for it, rather than run twice, but for no more than one.
      if (read.passed || !state.schedule.isForced()) at = now;
    } else if (
      this.#refreshesDetails() &&
      read.fetchedAt !== undefined &&
      !read.kind.settled(read.value, read.fetchedAt)
    ) {
      const age = this.#config.now() - read.fetchedAt;
      at = now + Math.max(this.#config.detailsMaxAge - age, 0);
    }
    // A write reads it back a little later.
    if (read.againAt !== undefined) at = Math.min(at ?? read.againAt, read.againAt);
    if (at === undefined) return undefined;
    // A read that keeps failing waits longer each time, whatever made it due.
    if (read.retryAt !== undefined) at = Math.max(at, read.retryAt);
    // One that writes keep overtaking waits too, unless someone waits on it, or a refresh does.
    const wanted =
      isWaitedOn(read) || this.#refreshes.get(state.pull.key)?.reads.has(read.kind.name);
    if (read.overtaken && !wanted) at = Math.max(at, read.overtaken.notBefore);
    return at;
  }

  /**
   * The polls to start at `now`, of `all` there are then ({@link Poller.#due}). While GitHub can't be
   * reached, one at a time tries it, and those tried at once whatever the backoff.
   */
  #startable(all: readonly Due[], now: number): Due[] {
    const due = all.filter(({ key, at }) => at <= now && !this.#running.has(key));
    if (this.#offline === undefined) return due;
    const forced = due.filter((each) => each.forced);
    return forced.length > 0 || this.#running.size > 0 ? forced : due.slice(0, 1);
  }

  /**
   * How long from `now` until something may be due that isn't then, of `all` there is: nothing when
   * only a change can make it so.
   */
  #untilDue(all: readonly Due[], now: number): number | undefined {
    if (this.#signedOut) return undefined;
    const wall = this.#config.now();
    const rateLimit = this.#status.rateLimit;
    if (rateLimit.kind === 'paused') return Math.max(rateLimit.until - wall, 1);
    const ahead = all.filter(({ key }) => !this.#running.has(key));
    const next = ahead.length === 0 ? undefined : Math.min(...ahead.map(({ at }) => at));
    const offline = this.#offline;
    if (offline && next !== undefined) {
      // The banner says when the next try really is, which can be after the backoff.
      const retryAt = wall + Math.max(next - now, 0);
      if (offline.status.retryAt !== retryAt) {
        offline.status.retryAt = retryAt;
        this.#refreshStatus();
      }
    }
    // One that's due already waits for a poll under way to end, which wakes the loop.
    const waits = ahead.filter(({ at }) => at > now).map(({ at }) => at - now);
    // While the limit is low, intervals are longer and some tiers aren't polled at all. Wake at its
    // reset, when they're back.
    if (rateLimit.kind === 'slowed' || rateLimit.kind === 'openOnly') {
      waits.push(Math.max(rateLimit.low.reset - wall, 1));
    }
    return waits.length === 0 ? undefined : Math.min(...waits);
  }

  /** The poll loop: starts every poll that's due, and sleeps until the next is or something changes. */
  async #loop(): Promise<void> {
    while (!this.#stopped) {
      this.#refreshStatus();
      this.#settleRefreshes();
      // What to start and how long to wait both come of one look at what's due. By a second look, a
      // moment later, a poll that came due in between would be neither started nor waited for.
      const now = this.#config.monotonic();
      const all = this.#due(now);
      const [first] = this.#startable(all, now);
      if (first === undefined) {
        // Timers stop while the computer sleeps, and waits are worked out from the wall clock, so
        // none is trusted for longer than `maxWait`.
        const max = this.#config.maxWait;
        await this.#sleep(Math.min(this.#untilDue(all, now) ?? max, max));
        continue;
      }
      let client: GithubClient;
      try {
        client = await this.#accounts.client(this.#login);
        this.#latest = client;
      } catch (error) {
        this.#lostClient(targetOf(first.job), first, error);
        continue;
      }
      const then = this.#config.monotonic();
      for (const due of this.#startable(this.#due(then), then)) {
        this.#run(due, client).catch((error: unknown) => {
          this.#log(`polling ${targetOf(due.job).toString()}: ${String(error)}`);
        });
      }
    }
  }

  /**
   * Runs a poll that's due. Once its first request has a place, it's chosen again as things stand
   * then: nothing is asked that's no longer due, and the rest is asked by what Lo knows by now.
   */
  async #run({ key, job, priority }: Due, client: GithubClient): Promise<void> {
    const letGo = new AbortController();
    const { signal } = letGo;
    const read = job.kind === 'read' ? job.read.name : undefined;
    const run: Run = { target: targetOf(job), read, letGo };
    this.#running.set(key, run);
    const next = this.#queue.gate(priority, signal);
    /** Whether GitHub has asked Lo to hold off, as an answer since may have. */
    const heldOff = (): boolean => {
      this.#takeIn(client);
      return this.#status.rateLimit.kind === 'paused';
    };
    /** The place the first request goes in. */
    let first: (() => void) | undefined;
    try {
      first = await next(job.kind === 'read' || job.kind === 'details');
      if (heldOff()) return;
      const sent: Moment = { at: this.#config.monotonic(), wall: this.#config.now() };
      const due = this.#due(sent.at).find((each) => each.key === key && each.at <= sent.at);
      if (due === undefined) return;
      run.sent = sent.at;
      const gate: RequestGate = async (graphql) => {
        const own = first;
        first = undefined;
        const done = own ?? (await next(graphql));
        if (own !== undefined || !heldOff()) return done;
        done();
        throw new GithubError({ kind: 'rateLimited', message: HELD_OFF, secondary: false });
      };
      const result = await settle(this.#answer(due.job, client.gated(gate, signal), sent));
      if (!signal.aborted) await this.#take(due, result, client, sent);
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      first?.();
      if (this.#running.get(key) === run) this.#running.delete(key);
      this.#wake();
    }
  }

  /** Asks GitHub what `job` polls from `sent` on, each request waiting at the client's gate. */
  async #answer(job: Job, client: GithubClient, sent: Moment): Promise<Outcome> {
    switch (job.kind) {
      case 'glance': {
        const { pull, written } = job;
        const state = this.#pulls.get(pull.key);
        if (state) state.glancedAt = this.#config.monotonic();
        const asked = await askPull(client, pull, state?.summary?.value, state?.seen);
        return { kind: 'glance', asked, written };
      }
      case 'runs': {
        const { pull, commit } = job;
        const state = this.#pulls.get(pull.key);
        if (state) state.runsAt = this.#config.monotonic();
        const last = state?.runs?.commit === commit ? state.runs : undefined;
        return { kind: 'runs', commit, seen: await askRuns(client, pull.repo, commit, last) };
      }
      case 'open': {
        const { owner, name } = job.pull.repo;
        this.#noteStale(job.pull);
        const reading = settle(this.#openSummary(client, job.pull, sent));
        const check = await settle(pullRequestCheck(client, owner, name, job.pull.number));
        const asked = await reading;
        if (!asked.ok) throw asked.error;
        if (!check.ok) throw check.error;
        const { written } = job;
        return { kind: 'open', asked: asked.value, check: check.value, written };
      }
      case 'details': {
        const { check, pull, written } = job;
        const { owner, name } = pull.repo;
        const details = await pullRequest(client, owner, name, pull.number);
        return { kind: 'details', check, details, written };
      }
      case 'watched': {
        const known = this.#pulls.get(job.pull.key)?.summary?.value;
        return { kind: 'watched', asked: await askPull(client, job.pull, known) };
      }
      case 'repo': {
        const { repo, ask, written } = job;
        const state = this.#repos.get(repo.key);
        const read = this.#readNeighbours;
        if (read === undefined) throw new Error('nothing reads the open pull requests');
        const at = this.#config.now();
        const part: NeighboursAsk['part'] = (list, rules) => {
          if (state && written === state.written) this.#partRead(state, list, rules, at);
        };
        const { short: left, ...found } = await read(client, repo, { ...ask, part });
        const around = new Set(ask.seeds.map(seedKey));
        const short = new Set(ask.seeds.filter(({ number }) => left.includes(number)).map(seedKey));
        const front = ask.seeds.find(({ number }) => number === ask.front);
        const lagging = front && isBehind(found.list, front) ? seedKey(front) : undefined;
        const tried = ask.readRules;
        return { kind: 'repo', ...found, tried, around, short, behind: lagging, written };
      }
      case 'read': {
        const { run, known, name, stamp: stamped, dated, generation, written } = job.read;
        const value = await run(client, known);
        return { kind: 'read', name, value, stamp: stamped, dated, generation, written };
      }
      default:
        throw new Error(`a poll Lo doesn't know: ${JSON.stringify(job satisfies never)}`);
    }
  }

  /**
   * Takes in what a poll of a watched repository has found so far, which it began to read at `at`:
   * the stack on screen, while the rest is still being read. The cache gets only the whole.
   */
  #partRead(state: RepoState, list: OpenPullRequestList, rules: TrunkRuleList, at: number): void {
    const { repo } = state;
    if (this.#repos.get(repo.key) !== state) return;
    if (!state.rules) {
      state.rules = { value: rules, fetchedAt: at };
      this.#emit({ kind: 'trunkRules', repo });
    }
    state.list = { value: list, fetchedAt: at };
    this.#emit({ kind: 'openPullRequests', repo, list });
    this.#wake();
    this.#changed();
  }

  /** Notes which reads kept for `pull` are out of date as its poll is sent ({@link ReadState.passed}). */
  #noteStale(pull: PullRef): void {
    const state = this.#pulls.get(pull.key);
    if (!state) return;
    const stale = [...state.reads.values()].filter(
      (read) => read.stamp !== stamp(state.latestCheck, read.kind.watched),
    );
    state.stale = new Set(stale);
  }

  /**
   * What the open pull request's poll asks beside its check, from `sent` on: what changed since the
   * summary Lo has, or nothing when a glance just did, or the tab's own read of it as it opens, once
   * that's in. What it hears shows at once, without waiting for the check, and has what's early read.
   */
  async #openSummary(client: GithubClient, pull: PullRef, sent: Moment): Promise<PullAsked> {
    const state = this.#pulls.get(pull.key);
    if (state?.opening) await state.opening;
    const fresh =
      state?.readAt !== undefined && this.#config.now() - state.readAt < SUMMARY_FRESH_FOR;
    if (fresh) return { summary: { notModified: true }, seen: undefined };
    const asked = await askPull(client, pull, state?.summary?.value);
    const said = answerSays(asked.summary);
    if (state && this.#pulls.get(pull.key) === state && !isBefore(state, said, sent.at)) {
      this.#know(state, said);
      const wall = this.#config.now();
      await this.#write(this.#takeSummaryAlone(state, asked.summary, sent.wall, wall));
    }
    return asked;
  }

  /** Takes in a poll's answer, and makes the cache writes that come of it. */
  async #take(
    due: Due,
    result: Settled<Outcome>,
    client: GithubClient,
    sent: Moment,
  ): Promise<void> {
    await this.#write(this.#finish(due, result, client, sent));
  }

  /** Makes `writes`, the cache writes that came of an answer. */
  async #write(writes: readonly CacheWrite[]): Promise<void> {
    // What it brought may make others due.
    this.#wake();
    for (const write of writes) {
      try {
        await write();
      } catch (error) {
        this.#log(`writing the cache: ${String(error)}`);
      }
    }
  }

  /** Takes in a poll's answer: updates what's known, sends events, and returns the cache writes to make. */
  #finish(
    { job, ticket, forced }: Due,
    result: Settled<Outcome>,
    client: GithubClient,
    sent: Moment,
  ): CacheWrite[] {
    this.#takeIn(client);
    const now = this.#config.monotonic();
    const wall = this.#config.now();
    const target = targetOf(job);
    // A read, the details and a glance keep apart from their pull request's polls.
    const glance = job.kind === 'glance' || job.kind === 'runs';
    const apart = job.kind === 'read' || job.kind === 'details' || glance;
    const schedule = apart ? undefined : this.#schedule(target);
    if (job.kind === 'read') {
      const state = this.#pulls.get(job.pull.key);
      const read = state?.reads.get(job.read.name);
      if (state && read) {
        // Whatever came of it, it isn't tried again in a tab behind until something else changes.
        state.behind?.reads.delete(read);
        // A run someone may have waited on is over: what follows are polls.
        read.first = undefined;
        // And one that started after the read was last made due, or changed, has been tried.
        const { generation, written } = job.read;
        if (generation === read.generation && written === read.writes.length) {
          read.tried = generation;
        }
      }
    }
    if (job.kind === 'details') {
      // Fetched or not, the next poll fetches them if they're still out of date.
      const state = this.#pulls.get(job.pull.key);
      if (state?.detailsDue === job.check) state.detailsDue = undefined;
    }
    const repo = job.kind === 'repo' && !result.ok ? this.#repos.get(job.repo.key) : undefined;
    if (repo) {
      const { openInterval, stacksInterval, jitter, random } = this.#config;
      repo.failures += 1;
      const wait = backoff(repo.failures, openInterval, stacksInterval, jitter, random());
      repo.retryAt = now + wait;
    }
    let writes: CacheWrite[] = [];
    if (answered(result)) this.#offline = undefined;
    if (result.ok) {
      // One sent before GitHub asked Lo to hold off says nothing about the requests after that.
      if (this.#status.rateLimit.kind !== 'paused') this.#secondary.attempts = 0;
      schedule?.polled(now, ticket);
      writes = this.#apply(result.value, target, wall, sent, client);
      // A glance or a read says nothing of the rest, which may go on failing.
      const details = job.kind === 'details';
      if ((details || !apart) && this.#failures.get(target.key)?.details === details) {
        this.#failures.delete(target.key);
        this.#emit({ kind: 'recovered', target });
      }
    } else {
      const detail = detailOf(result.error);
      const unreachable = detail.kind === 'network' || detail.kind === 'tokenUnavailable';
      // A glance that hangs or is lost says nothing of the network, which polls may be answered over
      // meanwhile. Its own poll, due soon after, does.
      if (unreachable && !glance) {
        schedule?.serve(ticket);
        const failure = new GithubError(detail);
        // Of the requests under way as the network went, the first to fail says so for them all.
        const said = this.#offline !== undefined && sent.at <= this.#offline.failedAt;
        if (!said && !this.#triedEarly(forced, now)) {
          this.#backOff(failure, failure.said(), now, wall);
        }
      } else if (detail.kind === 'rateLimited') {
        // Taken in from the client above, as it heard it.
      } else if (detail.kind === 'unauthorized' && this.#accounts.isSignedOut(this.#login)) {
        // The client's renewal has already signed the account out, or read a newer token from `gh`
        // for an account imported from it.
        this.#signedOut = true;
      } else if (job.kind === 'read') {
        const { name, generation } = job.read;
        this.#log(`reading ${name} for ${target.toString()}: ${new GithubError(detail).message}`);
        this.#readFailed(job.pull, name, generation, now);
        this.#emit({ kind: 'readFailed', pull: job.pull, name, error: detail });
      } else if (job.kind === 'runs') {
        // Refused, as where the token may not read them, it would be again, for a point each time.
        const state = this.#pulls.get(job.pull.key);
        const status = detail.kind === 'api' ? detail.status : 0;
        const inTrouble = unreachable || status >= 500;
        const unknown = detail.kind === 'notFound' || status === 422;
        // But a commit it doesn't know, it may by the next glance.
        if (state && unknown && state.runsUnknown !== job.commit) state.runsUnknown = job.commit;
        else if (state && !inTrouble) state.runsUnsaid = job.commit;
      } else if (!glance) {
        // Logged once while it keeps failing the same way. A glance that fails says nothing: the
        // poll due soon after fails as it did, and says so.
        const message = new GithubError(detail).message;
        if (this.#failures.get(target.key)?.message !== message) {
          this.#log(`polling ${target.toString()}: ${message}`);
        }
        this.#failures.set(target.key, { message, details: job.kind === 'details' });
        schedule?.polled(now, ticket);
        const state = job.kind === 'open' ? this.#pulls.get(target.key) : undefined;
        if (state) state.behind = undefined;
        this.#emit({ kind: 'failed', target, error: detail });
      }
    }
    this.#refreshStatus();
    this.#changed();
    return writes;
  }

  /**
   * Notes that a read's run, started at `generation`, failed, or gave a value that isn't complete,
   * so it waits before it's read again: the open pull request's interval, doubling with each
   * failure in a row, up to the 5-minute refresh's. A run that started before its failures were
   * last forgotten, as a refresh forgets them, counts none: the run asked for since goes at once.
   */
  #readFailed(pull: PullRef, name: string, generation: number, now: number): void {
    const read = this.#pulls.get(pull.key)?.reads.get(name);
    if (!read || generation < read.forgotten) return;
    const { openInterval, detailsMaxAge, jitter, random } = this.#config;
    read.failures += 1;
    const wait = backoff(read.failures, openInterval, detailsMaxAge, jitter, random());
    read.retryAt = now + wait;
    read.retryWall = Math.round(this.#config.now() + wait);
  }

  /**
   * Pauses polling as a rate-limit refusal `heard` asks, from when the client heard it: until the
   * limit that was hit resets, or, for GitHub's secondary limits, for as long as GitHub asked or a
   * minute doubling.
   *
   * A reset is a time by GitHub's clock, so that pause stays on the wall clock, and ends on time
   * when the computer sleeps through it. A wait is timed from the refusal by the monotonic clock, so
   * a wall clock set forward doesn't end it early, nor one set back stretch it.
   *
   * Requests under way together may be refused for either, in any order: the pause that ends last
   * holds.
   */
  #rateLimited(heard: HeardLimit): void {
    const { detail, at: wall, monotonic: from } = heard;
    const usedUp = (resource: string) => this.#limits.get(resource)?.remaining === 0;
    // The limit GitHub names, else whichever is at zero. With none at zero, it can only have been a
    // secondary limit.
    const resource = detail.secondary
      ? undefined
      : detail.resource !== undefined && usedUp(detail.resource)
        ? detail.resource
        : ['graphql', 'core'].find(usedUp);
    let pause: Pause;
    if (resource !== undefined) {
      // A reset GitHub's clock or a proxy put too far off waits an hour at most.
      const latest = wall + MAX_RETRY_AFTER * 1000;
      const reset = detail.reset ?? this.#limits.get(resource)?.reset;
      const until = reset === undefined ? undefined : Math.min(reset * 1000, latest);
      const reason: PauseReason = { kind: 'usedUp', resource };
      // Without a reset still to come, a minute.
      pause =
        until !== undefined && until > wall
          ? { clock: 'wall', until, reason }
          : { clock: 'monotonic', until: from + this.#config.secondaryFirstWait, reason };
    } else {
      const secondary = this.#secondary;
      // Several refused together are one refusal.
      if (from >= secondary.until) secondary.attempts += 1;
      const wait =
        detail.retryAfter !== undefined
          ? detail.retryAfter * 1000
          : backoff(
              secondary.attempts,
              this.#config.secondaryFirstWait,
              this.#config.secondaryMaxWait,
              0,
              0,
            );
      secondary.until = from + wait;
      pause = { clock: 'monotonic', until: secondary.until, reason: { kind: 'secondary' } };
      this.#queue.slow(pause.until + SLOW_AFTER_SECONDARY);
    }
    const already = this.#cooldown;
    if (already === undefined || this.#left(pause) >= this.#left(already)) this.#cooldown = pause;
  }

  /** How long `pause` has to go, in milliseconds. */
  #left(pause: Pause): number {
    const { now, monotonic } = this.#config;
    return pause.until - (pause.clock === 'wall' ? now() : monotonic());
  }

  #isWatched(target: Target): boolean {
    return target instanceof PullRef ? this.#pulls.has(target.key) : this.#repos.has(target.key);
  }

  /** A watched pull request's or repository's schedule. */
  #schedule(target: Target): Schedule | undefined {
    return target instanceof PullRef
      ? this.#pulls.get(target.key)?.schedule
      : this.#repos.get(target.key)?.schedule;
  }

  /**
   * Takes in an answer that came at `wall`, to requests of which the first went at `sent`, and
   * returns the cache writes to make. What it read counts from when it was sent, not from when it
   * came: things may have changed since.
   */
  #apply(
    outcome: Outcome,
    target: Target,
    wall: number,
    sent: Moment,
    client: GithubClient,
  ): CacheWrite[] {
    const writes: CacheWrite[] = [];
    const login = this.#login;
    const cache = this.#cache;
    const put = (name: string, value: unknown, stamped?: string, at = sent.wall) =>
      writes.push(() =>
        cache.put(login, target.key, [{ name, entry: { value, fetchedAt: at, stamp: stamped } }]),
      );
    const touch = (name: string, at = sent.wall) =>
      writes.push(() => cache.touch(login, target.key, name, at));
    // Every head a poll brings is noted as seen, once for each answer that brings it anew.
    const see = (pull: PullRef, heads: (string | undefined)[]) => {
      const seen = this.#seen;
      const unique = [...new Set(heads.filter((head) => head !== undefined))].toSorted();
      if (seen && unique.length > 0) writes.push(() => seen(login, pull, unique, wall));
    };
    switch (outcome.kind) {
      case 'glance': {
        if (!(target instanceof PullRef)) return writes;
        const state = this.#pulls.get(target.key);
        // The poll a write since asked for asks the same.
        if (!state || outcome.written !== state.written) return writes;
        const { summary: asked, seen } = outcome.asked;
        const said = answerSays(asked);
        // From before what Lo knows, as when a poll sent after it has answered already, it says
        // nothing: the next one does.
        const overtaken = (state.schedule.lastPolled ?? 0) > sent.at;
        if (overtaken || isBefore(state, said, sent.at)) return writes;
        const was = state.seen?.rest;
        noteSeen(state, seen);
        const same =
          asked.notModified ||
          (sameJson(state.summary?.value, asked.value) &&
            (seen === undefined || sameJson(was, seen.rest)));
        if (same) return writes;
        this.#know(state, said);
        // Its poll says what else changed, without asking this again.
        state.schedule.force();
        state.readAt = wall;
        return this.#takeSummaryAlone(state, asked, sent.wall, wall);
      }
      case 'runs': {
        if (!(target instanceof PullRef)) return writes;
        const state = this.#pulls.get(target.key);
        if (!state) return writes;
        const { latestCheck: check, schedule, written } = state;
        const { commit, seen } = outcome;
        if (seen === undefined) {
          state.runsUnsaid = commit;
          return writes;
        }
        // A poll sent since says as much. If it doesn't, the next look finds what this one did.
        const overtaken =
          (schedule.lastPolled ?? 0) > sent.at ||
          this.#running.has(keyOf({ kind: 'open', pull: target, written }));
        if (overtaken || check?.headRefOid !== commit) return writes;
        const last = state.runs?.commit === commit ? state.runs : undefined;
        const { finished } = runsIn(check.checkCounts?.contexts.checkRunCountsByState);
        const [apart, kept] = [seen.finished - finished, last?.apart ?? 0];
        // The check is newer than what no longer moves: what's between the two then stays.
        const moved = seen.finished !== last?.finished;
        state.runs = { ...seen, apart: moved ? kept : apart };
        if (moved && apart !== kept) schedule.force();
        return writes;
      }
      case 'open': {
        if (!(target instanceof PullRef)) return writes;
        const state = this.#pulls.get(target.key);
        if (!state) return writes;
        state.readAt = undefined;
        const { check } = outcome;
        const { summary: asked, seen } = outcome.asked;
        const said = [...answerSays(asked), checkSays(check)];
        if (isBefore(state, said, sent.at)) {
          state.schedule.force();
          return writes;
        }
        this.#know(state, said);
        noteSeen(state, seen);
        // Sent before a write to it ended, it may not say what the write changed: the poll the write
        // asked for does. It has everything else, such as a push.
        const overtaken = outcome.written !== state.written;
        const summary = takeSummary(state, asked, sent.wall);
        const { latestCheck: last } = state;
        const changedCheck = sameJson(last, check) ? undefined : check;
        if (changedCheck) state.latestCheck = check;
        state.threads.resolve(check.reviewThreads.totalCount);
        for (const [name, read] of state.reads) {
          const { fetchedAt, stamp: had } = read;
          this.#holdTo(read, check, sent);
          const { stamp: stamped } = read;
          if (fetchedAt === undefined || stamped === had) continue;
          writes.push(() => cache.touch(login, target.key, name, fetchedAt, { stamp: stamped }));
        }
        const outdated = areDetailsOutdated(state, check);
        for (const read of state.stale) read.passed = true;
        // The summary's own is noted as that comes in, before the check that gives the same.
        const known = state.summary?.value.head.sha;
        const other = changedCheck?.headRefOid === known ? undefined : changedCheck?.headRefOid;
        see(target, [summary?.head.sha, other]);
        // In a tab behind, only what changed is read again.
        const shown = this.#open?.equals(target) === true;
        const news = last !== undefined && (changedCheck ?? state.behind) !== undefined;
        const changed = [...state.reads.values()].filter((read) => isOutOfDate(state, read, check));
        state.behind = !shown && news ? { checkAt: undefined, reads: new Set(changed) } : undefined;
        // On screen, and unless the rate limit is very low, details older than `detailsMaxAge`, or
        // from right after a push, are fetched again whatever the check says.
        const old =
          shown &&
          (state.check === undefined ||
            (this.#refreshesDetails() &&
              (wall - state.check.fetchedAt >= this.#config.detailsMaxAge ||
                sent.at >= (state.pushedAt ?? Infinity) + MARKS_SETTLE_AFTER)));
        if (state.details && !outdated && !old) {
          // Nothing they say changed: the details are current as of then.
          state.details.fetchedAt = Math.max(state.details.fetchedAt, sent.wall);
          touch(DETAILS, state.details.fetchedAt);
          state.detailsDue = undefined;
        } else if (
          !overtaken ||
          outdated ||
          state.details === undefined ||
          this.#refreshes.has(target.key)
        ) {
          state.detailsDue = check;
        }
        if (summary) {
          put(SUMMARY, summary);
          this.#emit({ kind: 'summary', pull: target, summary });
        } else {
          touch(SUMMARY);
        }
        if (changedCheck) this.#emit({ kind: 'check', pull: target, check: changedCheck });
        return writes;
      }
      case 'details': {
        if (!(target instanceof PullRef)) return writes;
        const state = this.#pulls.get(target.key);
        // The write's own poll asks for them again.
        if (!state || outcome.written !== state.detailsWritten) return writes;
        const { check, details } = outcome;
        const said = [checkSays(details)];
        if (isBefore(state, said, sent.at)) {
          state.detailsDue ??= state.latestCheck;
          return writes;
        }
        this.#know(state, said);
        const had = state.details?.value;
        const changed = !had || !sameJson(had, details);
        const { headRefOid: head, baseRefOid: base } = details;
        if (had && (had.headRefOid !== head || had.baseRefOid !== base)) {
          state.pushedAt = this.#config.monotonic();
        } else if (sent.at >= (state.pushedAt ?? Infinity) + MARKS_SETTLE_AFTER) {
          state.pushedAt = undefined;
        }
        state.details = { value: details, fetchedAt: sent.wall };
        state.check = { value: check, fetchedAt: wall };
        // Together, so a restart never pairs old details with a newer check.
        writes.push(() =>
          cache.put(login, target.key, [
            { name: DETAILS, entry: { value: details, fetchedAt: sent.wall } },
            { name: CHECK, entry: { value: check, fetchedAt: wall } },
          ]),
        );
        if (changed) {
          // The head its check was at was noted with that.
          if (details.headRefOid !== check.headRefOid) see(target, [details.headRefOid]);
          if (this.#open?.equals(target)) this.#recordRecent(target);
          this.#emit({ kind: 'details', pull: target, details });
        }
        return writes;
      }
      case 'watched': {
        // Opened meanwhile, its own poll says the same and more.
        if (!(target instanceof PullRef) || this.#open?.equals(target)) return writes;
        const state = this.#pulls.get(target.key);
        if (!state) return writes;
        const { summary: asked, seen } = outcome.asked;
        const said = answerSays(asked);
        if (isBefore(state, said, sent.at)) {
          state.schedule.force();
          return writes;
        }
        this.#know(state, said);
        noteSeen(state, seen);
        const taken = this.#takeSummaryAlone(state, asked, sent.wall, wall);
        if (taken.length === 0) touch(SUMMARY);
        else if (state.details) {
          // On screen before, it's read again too, once all of GitHub's servers have the change.
          const checkAt = this.#config.monotonic() + CHANGE_LANDS_WITHIN;
          state.behind = { checkAt: state.behind?.checkAt ?? checkAt, reads: new Set() };
        }
        return [...taken, ...writes];
      }
      case 'repo': {
        if (!(target instanceof RepoRef)) return writes;
        const state = this.#repos.get(target.key);
        if (!state) return writes;
        const { stacksInterval, jitter, random } = this.#config;
        const now = this.#config.monotonic();
        const { rules, list, kept, tried, behind: key } = outcome;
        state.around = outcome.around;
        state.short = outcome.short;
        if (key === undefined) state.behind = undefined;
        else {
          const tries = state.behind?.key === key ? state.behind.tries + 1 : 1;
          const again = backoff(tries, CATCH_UP_AFTER, stacksInterval, jitter, random());
          state.behind = { key, tries, at: now + again };
        }
        state.failures = 0;
        state.retryAt = undefined;
        if (rules) {
          if (!tried) {
            // Only a branch more was checked: they're read again when they're due.
          } else if (rules.unavailable !== undefined) {
            state.rulesFailures += 1;
            const wait = backoff(
              state.rulesFailures,
              stacksInterval,
              TRUNK_RULES_MAX_AGE,
              jitter,
              random(),
            );
            state.rulesRetryAt = now + wait;
          } else {
            state.rulesFailures = 0;
            state.rulesRetryAt = undefined;
          }
          const changed = !state.rules || !sameJson(state.rules.value, rules);
          state.rules = {
            value: rules,
            fetchedAt: tried ? wall : (state.rules?.fetchedAt ?? wall),
          };
          put(RULES, rules, undefined, state.rules.fetchedAt);
          if (changed) this.#emit({ kind: 'trunkRules', repo: target });
        }
        // A write changed the open pull requests since this poll was chosen, so it may have read
        // them before the write: they aren't kept. The poll the write asked for, still owed, reads
        // them again.
        if (outcome.written !== state.written) return writes;
        state.kept = kept;
        const same = state.list && sameJson(state.list.value, list) ? state.list.value : undefined;
        // As of when their read started, not once the last of it was done. Unchanged, it stays the one
        // it was, so nothing worked out from it is worked out again.
        state.list = { value: same ?? list, fetchedAt: sent.wall };
        if (same === undefined) put(LIST, list);
        else touch(LIST);
        if (same === undefined) this.#emit({ kind: 'openPullRequests', repo: target, list });
        return writes;
      }
      case 'read': {
        if (!(target instanceof PullRef)) return writes;
        const state = this.#pulls.get(target.key);
        const read = state?.reads.get(outcome.name);
        if (!state || !read) return writes;
        const { generation } = outcome;
        let { value } = outcome;
        // What it read may be from before a write that changed it: what's shown of that stays, and
        // it's still due for whatever made it so.
        const since = read.writes.slice(outcome.written);
        const overtaken = since.length > 0;
        if (overtaken) this.#overtook(read, sent.at);
        else read.overtaken = undefined;
        if (overtaken && read.value !== undefined) {
          const { around } = read.kind;
          // One of a list lands only after writes that say which items they changed: any other lets
          // go of it as it ends.
          if (!around) return writes;
          const items = since.flatMap((each) => (typeof each === 'function' ? [] : each));
          value = around(value, read.value, new Set(items));
        }
        value = layOver(since, value);
        // What was still from before a write stays as that left it, and is read again once it can't be.
        const { late } = read;
        if (late && sent.at < late.until) {
          const left = late.of(value);
          if (left !== value) read.againAt = late.until;
          value = left;
        }
        const { latestCheck: check } = state;
        const predates =
          check !== undefined &&
          outcome.stamp === stamp(check, read.kind.watched) &&
          read.kind.predates?.(value, check) === true;
        // A first one is taken as it is, and one asked for again: someone may wait on it.
        if (predates && read.laterAt === undefined && !isSuperseded(read)) {
          read.laterAt = this.#config.monotonic() + CHANGE_LANDS_WITHIN;
          return writes;
        }
        read.laterAt = undefined;
        const changed = read.value === undefined || !sameJson(read.value, value);
        // A value that isn't complete is kept without a stamp, so it's read again once its wait is
        // over. So is one whose read started before it was asked to read again, which it then does
        // at once.
        const complete = read.kind.complete(value);
        const current = generation === read.generation && !overtaken;
        const { beside, stamp: had } = read;
        const first = read.value === undefined;
        const amends =
          beside?.first && !beside.held && between(beside.sent, sent) < DATES_COME_WITHIN;
        if (current) read.afresh = false;
        read.value = value;
        read.stamp = complete && current ? outcome.stamp : undefined;
        read.beside = undefined;
        read.fetchedAt = sent.wall;
        read.after = outcome.written;
        read.passed = false;
        state.stale.delete(read);
        // Every mark taken before this run started is past.
        if (current) {
          read.landed = generation;
          if (complete) read.finished = generation;
        }
        // Read with no check to go by, or none that has what changed, it's as of one only once that's
        // in and says so.
        const github = this.#byGithub(client, sent);
        if (outcome.stamp === undefined && complete && current && github !== undefined) {
          read.beside = { first, dated: outcome.dated, sent, github, held: undefined };
          if (state.latestCheck) this.#holdTo(read, state.latestCheck, this.#moment());
        }
        const { stamp: stamped } = read;
        // A write's read-back is done once a read started after it was due.
        if (read.againAt !== undefined && read.againAt <= sent.at) read.againAt = undefined;
        if (complete) {
          read.failures = 0;
          read.retryAt = undefined;
          read.retryWall = undefined;
        }
        if (changed) put(outcome.name, value, stamped);
        else if (stamped !== had) {
          writes.push(() =>
            cache.touch(login, target.key, outcome.name, sent.wall, { stamp: stamped }),
          );
        } else touch(outcome.name);
        if (!complete) {
          this.#readFailed(target, outcome.name, generation, this.#config.monotonic());
        }
        const event = { pull: target, name: outcome.name };
        if (!changed) this.#emit({ kind: 'confirmed', ...event });
        else this.#emit({ kind: 'read', ...event, ...(amends ? { amends } : {}) });
        return writes;
      }
      default:
        throw new Error(
          `a poll's outcome Lo doesn't know: ${JSON.stringify(outcome satisfies never)}`,
        );
    }
  }

  /**
   * Takes in `answer`, GitHub's about `state`'s pull request at `asked`, heard at `wall` with no check
   * beside it. Returns the cache writes to make: none when it says nothing new.
   */
  #takeSummaryAlone(
    state: PullState,
    answer: Conditional<PullSummary>,
    asked: number,
    wall: number,
  ): CacheWrite[] {
    const summary = takeSummary(state, answer, asked);
    if (summary === undefined) return [];
    const { pull } = state;
    const [login, cache, seen] = [this.#login, this.#cache, this.#seen];
    this.#emit({ kind: 'summary', pull, summary });
    const entry = { value: summary, fetchedAt: asked };
    return [
      ...(seen ? [() => seen(login, pull, [summary.head.sha], wall)] : []),
      () => cache.put(login, pull.key, [{ name: SUMMARY, entry }]),
    ];
  }

  /**
   * Holds `read`'s value to `check`, asked for by `asked`, if it was read with no check to go by: it's
   * current as of this one, and stamped so, when nothing the check says is from after its run was
   * sent. The check gives a date for a change ({@link changedBefore}), or the value says the same of
   * it ({@link ReadKind.agrees}). Any other is read again, as one a check found out of date is, and
   * so is one a write changed since, or that was asked for again. A check from before the change it
   * was read for says nothing of it.
   *
   * A date can come a few seconds after what it's of, so the next checks are looked at for one from
   * after the read too, for {@link DATES_COME_WITHIN}.
   */
  #holdTo(read: ReadState, check: PullRequestCheck, asked: Moment): void {
    const { beside, kind, value } = read;
    if (beside === undefined || isSuperseded(read)) return;
    if (beside.dated !== undefined && Date.parse(check.updatedAt) < beside.dated) return;
    const before = changedBefore(check, beside.github);
    if (!beside.held) {
      if (!before || !kind.agrees?.(value, check)) return;
      read.stamp = stamp(check, kind.watched);
      beside.held = asked;
    } else if (!before) read.stamp = undefined;
    if (!before || between(beside.held, asked) >= DATES_COME_WITHIN) read.beside = undefined;
  }

  /** Now, by both clocks. */
  #moment(): Moment {
    return { at: this.#config.monotonic(), wall: this.#config.now() };
  }

  /**
   * When the request `sent` went, by GitHub's own clock, which this computer's can be minutes off. The
   * date of `client`'s last answer tells the time there now, cut to the second, and this computer's
   * clocks how long ago the request went, so it went then or up to a second or so later. Nothing while
   * no answer has had a date.
   */
  #byGithub(client: GithubClient, sent: Moment): number | undefined {
    const ahead = client.githubAhead();
    if (ahead === undefined) return undefined;
    const now = this.#moment();
    return now.wall + ahead - between(sent, now);
  }

  /** Notes what an answer just `said` of `state`'s pull request that's news. */
  #know(state: PullState, said: readonly Said[]): void {
    const at = this.#config.monotonic();
    const sha = said.map(({ head }) => head).find((head) => head !== state.head?.sha);
    if (sha !== undefined) state.head = { sha, at };
    if (said.some(({ merged }) => merged)) state.merged ??= at;
  }

  /**
   * Waits longer each time before trying again, while GitHub can't be reached or the account's
   * token can't be read, and says so in the status: why, from `error`, with what GitHub or the
   * system `said`.
   */
  #backOff(error: unknown, said: string, now: number, wall: number): void {
    const attempts = (this.#offline?.attempts ?? 0) + 1;
    const { offlineFirstWait, offlineMaxWait, jitter, random } = this.#config;
    const wait = backoff(attempts, offlineFirstWait, offlineMaxWait, jitter, random());
    const message = error instanceof Error ? error.message : String(error);
    this.#log(`${message}; trying again in ${Math.round(wait / 1000)} s`);
    this.#offline = {
      attempts,
      failedAt: now,
      retryAt: now + wait,
      status: {
        since: this.#offline?.status.since ?? wall,
        retryAt: wall + wait,
        cause: causeOf(error, { login: this.#login }),
        error: said,
      },
    };
    this.#changed();
  }

  /**
   * Whether a poll that failed at `now` was tried early: at once whatever the backoff (`forced`),
   * as opening a pull request, coming back on screen, Try again or a refresh asks, while GitHub was
   * already out of reach and before Lo's own next try was due. Its failure leaves the backoff as it
   * was, so switching tabs or pressing Refresh again and again doesn't put that try off. Once that
   * try is due, the poll tried at once is it, and its failure counts.
   */
  #triedEarly(forced: boolean, now: number): boolean {
    return forced && this.#offline !== undefined && now < this.#offline.retryAt;
  }

  /** Whether the accounts say the account is signed out, or it's gone. Only then is it signed out here. */
  #accountSignedOut(): boolean {
    return (
      this.#accounts.account(this.#login) === undefined || this.#accounts.isSignedOut(this.#login)
    );
  }

  /**
   * There was no client for a poll. A signed-out account stops polling until it signs in again;
   * anything else, such as a token that can't be read now, is tried again later.
   */
  #lostClient(target: Target, { ticket, forced }: Due, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    if (this.#accountSignedOut()) {
      this.#log(`not polling for ${this.#login}: ${message}`);
      this.#signedOut = true;
    } else {
      this.#schedule(target)?.serve(ticket);
      const now = this.#config.monotonic();
      if (!this.#triedEarly(forced, now)) this.#backOff(error, message, now, this.#config.now());
    }
    this.#refreshStatus();
  }
}

/** What an answer says of a pull request that never goes back to how it was: its head, and whether it's merged. */
interface Said {
  readonly head: string;
  readonly merged: boolean;
}

function summarySays(summary: PullSummary): Said {
  return { head: summary.head.sha, merged: pullMerged(summary) };
}

/** What a conditional GET of a pull request says: nothing when nothing changed. */
function answerSays(answer: Conditional<PullSummary>): Said[] {
  return answer.notModified ? [] : [summarySays(answer.value)];
}

function checkSays(check: Pick<PullRequestCheck, 'headRefOid' | 'state'>): Said {
  return { head: check.headRefOid, merged: check.state === 'MERGED' };
}

/**
 * Whether an answer asked for at `asked`, by the monotonic clock, that `said` this of `state`'s pull
 * request says how it was before something Lo has heard since, or may: another head than the newest,
 * or that it isn't merged once it is. A head never goes back to one from before a push, nor does a
 * merge, so nothing of it is taken, and it's asked for again.
 */
function isBefore({ head, merged }: PullState, said: readonly Said[], asked: number): boolean {
  const newer = head !== undefined && asked < head.at ? head.sha : undefined;
  return said.some(
    (each) =>
      (newer !== undefined && each.head !== newer) ||
      (merged !== undefined && asked < merged && !each.merged),
  );
}

/**
 * Whether the details Lo has of `state`'s pull request are out of date, as `check`, just in, and its
 * summary have what they say: its title, branches and commits, and whether it's open, a draft or
 * merged. Their files are of its head and base, which GitHub may work out a little after a push, so
 * how many there are says that too. Nothing says which of them were marked viewed elsewhere.
 */
function areDetailsOutdated(
  { details, check: readAt, summary }: PullState,
  check: PullRequestCheck,
): boolean {
  if (details === undefined) return false;
  const { value: had } = details;
  const now = summary?.value;
  return (
    had.headRefOid !== check.headRefOid ||
    had.baseRefOid !== check.baseRefOid ||
    had.baseRefName !== check.baseRefName ||
    had.state !== check.state ||
    had.isDraft !== check.isDraft ||
    (readAt !== undefined && readAt.value.changedFiles !== check.changedFiles) ||
    (now !== undefined && (had.title !== now.title || had.headRefName !== now.head.ref))
  );
}

/** What `changes` says a write changed of what's kept as `name`: the items there, by their IDs, anything, or nothing. */
function changedOf(changes: Changes, name: string): readonly string[] | 'anything' | undefined {
  if (changes === 'all') return 'anything';
  for (const each of changes) {
    if (typeof each === 'object' && 'of' in each) {
      if (each.of.name === name) return each.items;
    } else if ((each === 'details' ? DETAILS : each.name) === name) return 'anything';
  }
  return undefined;
}

/**
 * Whether the repository's list, as read since Lo started and since the last push to pull request
 * `number`, as `summary` has it, says where that sits and whose commits it holds, or that GitHub
 * doesn't say.
 */
function saysOf(
  { list, around }: RepoState,
  number: number,
  summary: PullSummary | undefined,
): boolean {
  return (
    list !== undefined &&
    // One from the cache is from before Lo started.
    (around.size > 0 || list.value.partial) &&
    isAround(list.value, number) &&
    !(summary && isBehind(list.value, stackSeed(summary))) &&
    !list.value.commits.reading.includes(number)
  );
}

/** Whether someone waits on a run of `read` they asked for, which hasn't ended ({@link Poller.readAfresh}). */
function isWaitedOn({ asked, tried }: ReadState): boolean {
  return asked !== undefined && asked > (tried ?? -1);
}

/**
 * The head of `state`'s pull request while its check runs are going, as its last check says:
 * nothing where GitHub can't say for free whether another has finished.
 */
function goingAt({ latestCheck: check, runsUnsaid }: PullState): string | undefined {
  if (!check || check.headRefOid === runsUnsaid) return undefined;
  const { going } = runsIn(check.checkCounts?.contexts.checkRunCountsByState);
  return going > 0 ? check.headRefOid : undefined;
}

/** Notes what GitHub's answer for `state`'s pull request leaves to ask about next, if it said. */
function noteSeen(state: PullState, seen: PullSeen | undefined): void {
  if (seen === undefined) return;
  // A `304` doesn't say what the ETag moved for: what was known of that is what to compare with next.
  state.seen = { ...seen, rest: seen.rest ?? state.seen?.rest };
}

/**
 * Takes in GitHub's answer about a pull request, returning its summary when it changed. A `304`,
 * or a `200` with the same summary, only confirms the one Lo has.
 */
function takeSummary(
  state: PullState,
  answer: Conditional<PullSummary>,
  wall: number,
): PullSummary | undefined {
  if (answer.notModified || (state.summary && sameJson(state.summary.value, answer.value))) {
    if (state.summary) state.summary.fetchedAt = wall;
    return undefined;
  }
  state.summary = { value: answer.value, fetchedAt: wall };
  return answer.value;
}

/** What says whether `seed` was read around where it is now, with the commits it has. */
function seedKey({ id, head, oid, base }: StackSeed): string {
  return [id, head ?? '', oid, base].join('\n');
}
