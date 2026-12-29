// Merging, in main: what the merge panel offers, a merge, an entry into the merge queue, auto-merge
// or a merge past the base branch's rules, is planned as its merge status is read, and each plan is
// kept under a key, which the status carries. A press confirms the key, and the window never sends
// the merge itself. A plan runs once. As it's confirmed, main plans it anew, from what it has read,
// asking GitHub nothing, and nothing goes unless all the panel named is as it was: the view still
// acts as the plan's account, signed in; the head on screen, the base branch, the method and the
// layers that merge with it are the same; nothing else merges it; no conversion to a GitHub stack
// runs on its path; and GitHub can be reached and isn't holding writes. What changed on GitHub since
// is GitHub's to refuse, a moved head and rules that aren't met, or the merge's own turn's, which
// reads the stack and the base branch right before it sends (`mergeAsync`).
//
// The merge goes through the app's one `MergeJobs`, in the pull request's turn among merge writes,
// with the head on screen as its `sha`, so GitHub merges only that head. A job outlives its view.
// A GitHub stack's layer merges with the open layers below it, each named with its head as GitHub's
// Stacks API gave it, and the merge holds the turn of every layer it names; Lo reads the stack at
// each change of the merge, to say how far it got. A chain that can't be a GitHub stack merges from
// its bottom layer, and Lo moves the layers on it onto the root once that merged (`./chains.ts`),
// holding their turns meanwhile.
// The method is remembered for the repository once GitHub takes a merge with it. A merge whose end
// Lo can't tell is settled by reading the pull request, never by sending it again, and holds the
// pull request's turn until a read made after it ended does. Asked again how it went, it holds the
// turns it held again, each as soon as no other write holds it. Nothing here calls Electron.
//
// As Lo quits, what was confirmed still goes, and Lo waits a while to hear how it ends. Each merge
// is kept from its press until a window has how it ended (`./pressed.ts`), so a Lo started again
// says the rest: it follows one GitHub took by its UUID, looks at the pull request for one whose
// answer was lost, and says one that Lo knows never went, or that GitHub refused, as that, with what
// landed or moved all the same. It sends none again. The layers on a chain's bottom one don't move by
// themselves then: it says which are left, and the reader has them moved (`moveLayers`).
//
// Auto-merge and a merge past the base branch's rules are offered and confirmed the same way, a merge
// past the rules only with the pull request's number typed. That merge goes through the jobs as any
// merge does, but GitHub checks no rule of it, so it reads the rules in its own turn too, and goes only
// while it bypasses what the confirmation named; where they changed, the panel offers it anew. Auto-merge
// is one request, sent in the pull request's turn with the head on screen, which GitHub turns on only
// while it's the head. When GitHub won't turn it on because nothing blocks the merge now, Lo reads the
// pull request again, and the panel then offers the merge. With auto-merge on, `a` turns it off at once,
// in the turn too, asking nothing first. An answer to either that Lo can't read is settled by reading the
// pull request, as a merge's is.
//
// A press made while Lo is still reading what the merge takes, or whose commits those are, is held here,
// in the pull request's turn, with all the panel said of it, and Lo reads the rest, its tab off screen or
// not. It then goes if that's all there is to it, and otherwise never does: nor once the reader takes it
// back, nor after 15 seconds. A merge past the rules isn't held: its list has to be whole before its
// number is typed. Whatever a press sends that merges, held or not, goes within 30 seconds of the press,
// by the clock, or never.
//
// Approve and ship is offered and confirmed the same way too, as a plan whose first step approves the
// revision on screen, through the review feature. It holds its turns from the press on. Once GitHub
// has taken the approval, the rest goes at once, right before which its merge waits a while for GitHub
// to count the approval (`Counted`), and GitHub refuses what it doesn't allow after all. An approval
// whose answer is lost is settled by reading your reviews, and until then nothing else goes; one Lo
// can't tell of ends it, saying so, and one found later than that is said, with nothing sent after it.
// Auto-merge turned on for a head you approved, then or before, is kept for the auto-merge watch
// (`./watch.ts`), so a push doesn't merge with your approval. The watch turns auto-merge off here too,
// each hearing GitHub's answer.

import {
  adminOverride,
  describeMergeRefusal,
  directMerge,
  GithubError,
  isFullSha,
  isRefusal,
  MERGE_FACTS,
  STACK_LAYERS,
  mergeFactsComplete,
  pullRequestCheck,
  PullRef,
  queueMerge,
  readPullSummary,
  rulesBase,
  stackHolding,
  withCommit,
  withLayersBelow,
  type Cached,
  type GithubClient,
  type GithubErrorDetail,
  type AutoMergeRequest,
  type AutoMergeState,
  type Bypass,
  type Counted,
  type Into,
  type Job,
  type MergeFacts,
  type MergeJobs,
  type MergeChecks,
  type MergePoller as JobsPoller,
  type MergeRefusal,
  type MergeRequest,
  type Outcome,
  type PollEvent,
  type Poller,
  type ReadKind,
  type ReadPriorityNow,
  type RepoRef,
} from '@lo/github';
import {
  allowedMethods,
  checksCutShort,
  approveAndShip,
  approves,
  countsYourApproval,
  mergeAction,
  mergeSnapshot,
  methodList,
  pickedMethod,
  showsYourApproval,
  type MergeSnapshot,
  type Plan,
} from '@lo/review';

import { githubCause } from '../../../ipc/cause.ts';
import type { Page } from '../../../main/pages.ts';
import { ACCOUNT_CHANGED } from '../../accounts/service.ts';
import type { Approved, Submissions } from '../../review/service.ts';
import type { Converting, Forest } from '../../stacks/service.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type {
  Approval,
  Asked,
  CommitsKnown,
  Confirmed,
  JobState,
  JobView,
  LayerState,
  LetGo,
  MergePlan,
  Method,
  Moved,
  Named,
  Off,
  Offering,
  Offers,
  PlanKind,
  Progress,
  Refusal,
  Shown,
  TakenBack,
  Together,
  Went,
  WriteKind,
  YourVerdict,
} from '../contract.ts';
import { REFUSALS, type MergeTurn, type MergeWrites } from '../service.ts';
import {
  aboveStackBottom,
  aloneOrBottom,
  autoActionOf,
  couldntRead,
  followsOf,
  isAuto,
  overrideActionOf,
  shipFrom,
  stillReading,
} from './auto.ts';
import { clock, explained, rawOf, type Asker } from './causes.ts';
import { ChainRun, type Looked } from './chains.ts';
import type { Place, Placing, PlacingPoller } from './placing.ts';
import type { PressedMerge, PressedStore, SentPlan } from './pressed.ts';
import { bypassedOf, namedOf } from './status.ts';
import { convertFirst, namesOf, togetherChanged, togetherOf, withYours } from './together.ts';
import type { MergeTurns } from './turns.ts';
import type { Shipped } from './watch.ts';

/** The refusals of a merge that say it sits elsewhere, or takes other layers with it, than Lo had. */
const ELSEWHERE: ReadonlySet<MergeRefusal['refusal']> = new Set([
  'baseChanged',
  'onAnother',
  'unnamedLayers',
  'layerMoved',
  'stackChanged',
]);

/** How long after a look that found Lo still reading what a held press takes it looks again: 1 s. */
const LOOK_AGAIN = 1_000;

/** What merging uses of an account's poller. */
export interface MergingPoller
  extends
    Omit<JobsPoller, 'readOnce' | 'login'>,
    PlacingPoller,
    Pick<
      Poller,
      | 'readAfresh'
      | 'readSince'
      | 'readMergeFactsAgain'
      | 'mergeFactsOnce'
      | 'onEvent'
      | 'status'
      | 'writesAhead'
      | 'writesHeldUntil'
      | 'pullRequest'
      | 'enableAutoMerge'
      | 'disableAutoMerge'
      | 'runConversionStep'
    > {
  cachedRead<T>(pull: PullRef, kind: ReadKind<T>): Cached<T> | undefined;
  readOnce<T>(
    request: (client: GithubClient) => Promise<T>,
    signal?: AbortSignal,
    priority?: ReadPriorityNow,
  ): Promise<T>;
}

/** What merging uses of the app's merge jobs. */
export type Jobs = Pick<
  MergeJobs,
  'merge' | 'resume' | 'job' | 'onChange' | 'followAgain' | 'forget'
>;

export interface MergingOptions {
  /** An account's poller. Throws for an account Lo doesn't have. */
  readonly poller: (login: string) => Promise<MergingPoller>;
  /** What main has of a view now, or nothing once it's closed. */
  readonly view: (id: string) => PullTabInfo | undefined;
  /** The head on screen in view `id`: the newer side of what it compares. */
  readonly headOnScreen: (id: string) => string | undefined;
  /**
   * Whether the head of `facts`, read of view `id`'s pull request, holds its base branch's tip, both as
   * they are there, from the local copy: nothing until it has said so of those two.
   */
  readonly headContainsBase: (id: string, facts: MergeFacts) => boolean | undefined;
  /** The merge method last used in `repo`, if Lo remembers one. */
  readonly method: (repo: RepoRef) => Method | undefined;
  /** Remembers `method` as the one last used in `repo`. */
  readonly remember: (repo: RepoRef, method: Method) => void;
  /** `repo`'s stacks as `login`'s poller lists them, once they're known. */
  readonly forest: (
    repo: RepoRef,
    login: string,
  ) => Pick<Forest, 'trunks' | 'defaultBranch'> | undefined;
  /** Where each pull request sits, and what its merge takes with it, as its status has it. */
  readonly placing: Pick<Placing, 'known' | 'of' | 'moved'>;
  /** What `login`'s panels offer for `pull` changed, so its status says so again. */
  readonly offered: (pull: PullRef, login: string) => void;
  /** The conversion to a GitHub stack changing `repo`'s base branches, if one is. */
  readonly converting: (repo: RepoRef) => Converting | undefined;
  /** The turns of merge writes to pull requests, app-wide, and when one is given back. */
  readonly turns: MergeWrites & Pick<MergeTurns, 'onGiven'>;
  /**
   * Begins a run of writes to `repo` as `login`, as the accounts feature keeps it
   * (`Sends.begin`). Without it, nothing keeps them.
   */
  readonly begin?: (login: string, repo: RepoRef) => () => void;
  /**
   * {@link begin} for the auto-merge watch, which turns off what `login` turned on as `login`,
   * whoever the tabs act as since: otherwise a push would merge with its approval.
   */
  readonly undo?: (login: string, repo: RepoRef) => () => void;
  /**
   * Approving, through the review feature, for approve and ship's first step, and your verdict, which
   * counts before GitHub shows it.
   */
  readonly approvals: Pick<
    Submissions,
    | 'summary'
    | 'uploading'
    | 'verdict'
    | 'requested'
    | 'stands'
    | 'onItsWay'
    | 'unsure'
    | 'approve'
    | 'settled'
    | 'look'
  >;
  /**
   * Keeps auto-merge about to be turned on for a head you approved for the watch, and returns what
   * hears GitHub's answer to turning it on.
   */
  readonly keep: (shipped: Shipped) => (answer: AutoAnswer) => void;
  /** The app's merge jobs. */
  readonly jobs: Jobs;
  /** The merges confirmed whose end the window hasn't heard, for a Lo started again. */
  readonly pressed: Pick<
    PressedStore,
    'list' | 'keep' | 'goesOn' | 'unsent' | 'taken' | 'refused' | 'progress' | 'drop'
  >;
  /** Sends a merge to the window, each time it changes. */
  readonly publish: (job: JobView) => void;
  readonly log: (line: string) => void;
  /** The time, in milliseconds since the Unix epoch. */
  readonly now?: () => number;
  /** A new plan's key. */
  readonly newKey?: () => string;
  /**
   * How long a press made while Lo was still reading what it takes is held, in milliseconds: 15 s. One
   * that landed minutes after the press, as when the network is back or the computer wakes, would be a
   * surprise.
   */
  readonly holdFor?: number;
  /** How often a chain's merge reads its bottom layer while it waits for it to merge: a minute. */
  readonly chainEvery?: number;
}

/** What the reader chose in the panel: the method, and a squash's title and message as typed. */
export interface Choice {
  readonly method: Method | null;
  readonly title: string;
  readonly message: string;
}

/** Nothing chosen: the method Lo picks, and GitHub's own words. */
const UNCHOSEN: Choice = { method: null, title: '', message: '' };

/** A plan, and the pull request it's of. */
interface Planned {
  readonly plan: MergePlan;
  readonly pull: PullRef;
}

/** A plan as it was pressed. */
interface Kept extends Planned {
  /** When it was pressed: what it sends goes soon after ({@link GOES_IN}), or never. */
  readonly at: number;
  /** Whether you had approved the head it goes at by then, as far as Lo knew. */
  readonly approved: boolean;
  /** The node IDs of the pending comments the panel had as going with its approval. */
  readonly pending?: readonly string[] | undefined;
  /** What GitHub calls the pull request, known as it was pressed: its tab may close before its turn. */
  readonly pullRequestId?: string | undefined;
}

/** A plan the panel offers, for a press to confirm. */
interface Offered extends Planned {
  readonly asked: Asked;
  readonly poller: MergingPoller;
  /** Whether the panel had all whose commits it takes. */
  readonly commits: CommitsKnown;
}

/** An offer as it was pressed, before Lo had read all it takes. */
type Early = Offered & Pick<Kept, 'at' | 'pending'>;

/**
 * What a press may wait for, held: what its tab is still working out, as the account it acts as; what
 * decides its merge; where it sits; and whose commits it takes. `Merging.#found` reads each for it.
 */
type Read = 'tab' | 'facts' | 'place' | 'commits';

/** What a press of the panel goes with now: a plan, or why there's none, as its status says it. */
type Found =
  | {
      readonly kind: 'plan';
      readonly plan: MergePlan;
      readonly commits: CommitsKnown;
      /** Whether you've approved the head it goes at, as far as Lo knows. */
      readonly approved: boolean;
    }
  /** Lo is still reading `on`: `what`, where there's more to say of it. */
  | (Extract<Offering, { kind: 'reading' }> & { readonly on: Read })
  | Exclude<Offering, { kind: 'goes' | 'reading' }>;

/** What Lo has read, for a press it holds, of what that waits for. */
interface Known {
  facts: MergeFacts | undefined;
  place: Place | undefined;
}

/** Lo is still reading `on`, with nothing more to say of it. */
function readingOn(on: Read): Extract<Found, { kind: 'reading' }> {
  return { kind: 'reading', on, what: null };
}

/**
 * What a press waits for, held, as `found` stands: what Lo is still reading of what it takes, or
 * nothing. All a press waits for is said here, and what's named is read for it. Whose commits it takes
 * holds up the press alone: there's a plan by then, which the panel offers.
 */
function waits(found: Found): Read | undefined {
  if (found.kind === 'plan') return found.commits === 'reading' ? 'commits' : undefined;
  return found.kind === 'reading' ? found.on : undefined;
}

/** Why a held press never went, once {@link MergingOptions.holdFor} was over. */
const LATE = 'Couldn’t check it in time.';

/**
 * How long after the press what it sends may go, by the clock, all of it that merges: a press held for
 * 15 s, an approval that goes first, and the 10 s GitHub may take to count it, which the merge waits for
 * in its turn, fit in. One that landed as the computer wakes, or once the reader has gone on, would be a
 * surprise.
 */
const GOES_IN = 30_000;

/** Why a press, or what was left of it, never went, once {@link GOES_IN} was over. */
const TOO_LONG = 'It took too long.';

/** How a press ended that never left, or that nobody can say did: there's nothing to take back. */
const NEVER_LEFT: ReadonlySet<JobState['kind']> = new Set(['refused', 'notSent', 'unknown']);

/** Why nobody can say how a press went whose account was removed. */
const REMOVED = 'The account was removed.';

/** Why a write of a press the reader took back failed, for the log: the reader isn't told why. */
const TAKEN_BACK = 'It was taken back.';

/** Why a press doesn't go whose pull request sits where Lo couldn't read, as the panel's title has it. */
const STACK_UNREAD = 'Couldn’t check the stack.';
/** Why a press doesn't go that was made before Lo knew this, which the panel says from then on. */
const COMMITS_UNREAD = 'It may include commits from other open pull requests Lo couldn’t read.';

/** Why a press that names what it no longer goes with doesn't go, where nothing says more. */
const STATUS_CHANGED = 'The merge status has changed.';
/** Why a press didn't go, for another revision than the one it was made on. */
const REVISION_CHANGED = 'The revision has changed.';

/** A merge Lo sent, as it follows it. */
interface Sent {
  readonly plan: SentPlan;
  readonly pull: PullRef;
  readonly poller: MergingPoller;
  turn: MergeTurn | undefined;
  /**
   * While GitHub is asked again how a merge went, and until a read settles it, the pull requests it
   * names whose turns another write held then: each is taken as soon as it's given back.
   */
  lacking: readonly number[];
  /** Whether the method was remembered for the repository. */
  remembered: boolean;
  /**
   * Where a write the jobs don't follow stands, as auto-merge turned on or off, which Lo follows
   * itself, or a press that's held; nothing for a merge.
   */
  own: JobState | undefined;
  /**
   * For a merge Lo can't tell the end of: what GitHub has shown of the pull request since; for
   * auto-merge, whether it's on.
   */
  shows: 'merged' | 'enqueued' | 'open' | 'autoMergeOn' | 'autoMergeOff' | undefined;
  /** Stops listening for the reads that settle it, or, held, reading what it takes. */
  unwatch: (() => void) | undefined;
  /** Ends a press that's held: it doesn't go, as this says it. */
  end?: ((state: Extract<JobState, { kind: 'notSent' | 'refused' }>) => void) | undefined;
  /**
   * When it was pressed, by {@link MergingOptions.now}, for one that merges: a timer stands still while
   * the computer sleeps, so each of its writes looks at the clock right before it goes, and none goes
   * once {@link GOES_IN} is over. Nothing once its merge went, or for a write that merges nothing.
   */
  at?: number | undefined;
  /**
   * Why its write never goes, or never went: its turn came too late, or the reader requested changes
   * since, or, where that's empty, took it back.
   */
  unsent?: string;
  /** Aborted as the reader takes it back: what hasn't left by then never does. */
  readonly takenBack: AbortController;
  /** Why GitHub refused the reads that would settle it, once Lo gave up on them. */
  unread: GithubError | undefined;
  /** The account that sent it was removed since: what Lo can't tell of it by then, it never can. */
  removed?: boolean;
  /** When it ended, by {@link MergingOptions.now}: what Lo acts on next is read after then. */
  endedAt: number | undefined;
  /** The reader dismissed it while Lo couldn't tell yet: forgotten once a read settles it. */
  dismissed: boolean;
  /** For a GitHub stack's merge, its layers as the Stacks API said at its last read. */
  stack: StackRead | undefined;
  /** For a chain's, its run, and the turns of the layers it moves. */
  chain:
    | {
        readonly run: ChainRun;
        turn: MergeTurn | undefined;
        /** Ends what keeps its account from being switched, while it sends. */
        over: (() => void) | undefined;
      }
    | undefined;
  /** How the approval that goes first stands, for approve and ship: until it's taken, `own` is its. */
  approval?: JobView['approval'];
  /** Whether that approval went, or was about to: from then on it may be on GitHub. */
  approvalGone?: boolean;
  /** It was held, and didn't go only for a review of yours that's on its way, or that Lo can't tell of. */
  passes?: boolean;
  /** Hears GitHub's answer to a write Lo follows itself, or nothing once that's lost. */
  heard?: ((answer: AutoAnswer) => void) | undefined;
  /** Whether the auto-merge watch sent it, by itself. */
  watch?: boolean;
  /** It was confirmed before Lo last quit, and the window hasn't heard how it ended. */
  earlier?: boolean;
  /** Lo hasn't looked yet how one from before it last quit ended: nothing is said of it till then. */
  looking?: boolean;
  /** What GitHub calls it, once that's kept for a Lo started again. */
  uuid?: string;
  /** Whether the write itself went, or was about to: from then on it may be on GitHub. */
  gone?: boolean;
  /** Whether another write of the account's was ahead of it as it got in line, so that it waits. */
  delayed?: boolean;
  /**
   * How what it takes with it stands, as it's kept for a Lo started again; and as Lo kept it, for
   * one refused before Lo last quit.
   */
  progress?: Progress;
}

/** A GitHub stack's layers, read as its merge goes. */
interface StackRead {
  /** Each layer's state, by its number, as the Stacks API last said. */
  readonly states: Map<number, LayerState>;
  /** When GitHub took the merge. */
  takenAt: number | undefined;
  /** Whether a read is under way, and whether another is due once it's done. */
  reading: boolean;
  again: boolean;
}

/**
 * What GitHub answered a write to auto-merge: auto-merge as it has it now; its refusal, or none
 * when Lo couldn't send it; or nothing Lo could read, as the answer was lost, which a read settles.
 */
export type AutoAnswer = AutoMergeState | { readonly refused: MergeRefusal | undefined } | 'lost';

/** What else a write Lo follows itself takes: who hears its answer, and whether the watch sent it. */
interface OwnOptions {
  readonly heard?: ((answer: AutoAnswer) => void) | undefined;
  readonly watch?: boolean;
  /** What the auto-merge watch keeps of it from right before it goes, which hears its answer then. */
  readonly keep?: Shipped | undefined;
  /** When it was pressed, for one that merges: see {@link Sent.at}. */
  readonly at?: number | undefined;
  /** The pull request's node ID, where the poller may not have it: it has that of one in a tab. */
  readonly pullRequestId?: string;
}

/** What the auto-merge watch decided to turn auto-merge off on: what it read, and whose node ID. */
export interface WatchRead {
  readonly facts: MergeFacts;
  readonly pullRequestId: string;
}

/**
 * What a merge takes with it, from where its pull request sits, and what decides it once it goes so;
 * that Lo couldn't read that; or why it doesn't go from there, which Lo may still be `reading`, as
 * `why` says, if it says anything.
 */
type Goes =
  | {
      readonly kind: 'goes';
      readonly onto: (facts: MergeFacts) => MergeFacts;
      readonly together: Together | null;
    }
  | { readonly kind: 'unread' }
  | { readonly kind: 'where'; readonly why: string; readonly reading: boolean };

/** Whether two logins name one account: GitHub's ignore case. */
function sameLogin(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** How long to wait before asking again what failed `tries` times in a row: 10 s, doubling, to 5 min. */
export function backoff(tries: number): number {
  return Math.min(10_000 * 2 ** Math.max(0, tries - 1), 5 * 60_000);
}

/** Until when GitHub's rate limit holds every read of `poller`'s, if it does. */
export function readsHeldUntil(poller: Pick<Poller, 'status'>): number | undefined {
  const { rateLimit } = poller.status();
  return rateLimit.kind === 'paused' ? rateLimit.until : undefined;
}

/** Who asks GitHub for `plan`, as the causes of a failure name them. */
function askerOf(plan: Pick<SentPlan, 'login' | 'owner'>): Asker {
  return { login: plan.login, owner: plan.owner };
}

/** Why Lo merges nothing now with `poller`, whatever GitHub says of the pull request. */
export function offOf(poller: Pick<Poller, 'status' | 'writesHeldUntil'>): Off | null {
  const status = poller.status();
  if (status.signedOut) return { kind: 'signedOut' };
  if (status.offline) return { kind: 'offline', cause: githubCause(status.offline.cause) };
  const until = poller.writesHeldUntil();
  return until === undefined ? null : { kind: 'paused', until: Math.max(0, Math.round(until)) };
}

/**
 * Why nothing merges now, for `off`, as `login`, as a refusal of Lo's own: GitHub giving no answer
 * crosses as its cause, with no text, for the window to word as its `offWords` does; the rest in
 * the words of the reason on the dimmed control.
 */
export function offRefusal(off: Off, login: string): Refusal {
  switch (off.kind) {
    case 'offline':
      return own('offline', '', { cause: off.cause });
    case 'paused':
      return own('paused', `GitHub’s rate limit resets at ${clock(off.until)}`, {
        until: off.until,
      });
    case 'signedOut':
      return own('signedOut', `${login} is signed out`);
    default:
      off satisfies never;
      throw new Error(`a reason Lo doesn’t know: ${JSON.stringify(off)}`);
  }
}

/** A refusal of Lo's own, with nothing more than its words. */
function own(kind: string, text: string, more: Partial<Refusal> = {}): Refusal {
  return { kind, text, rules: [], until: null, newer: null, ...more };
}

/** GitHub's refusal, or Lo's before asking it, in the core's sentences. */
export function refusalOf(refusal: MergeRefusal, head: string): Refusal {
  const text = `${describeMergeRefusal(refusal)}.`;
  if (refusal.refusal === 'rules') return own('rules', text, { rules: refusal.rules });
  if (refusal.refusal === 'paused') {
    return own('paused', `GitHub’s rate limit resets at ${clock(refusal.until)}.`, {
      until: Math.max(0, Math.round(refusal.until)),
    });
  }
  if (refusal.refusal === 'headMoved') {
    return own('headMoved', OUT_OF_DATE, { newer: { from: head, to: null } });
  }
  // GitHub's own words go behind Details.
  if (refusal.refusal === 'other') {
    return own('other', RETURNED, { details: refusal.message });
  }
  return own(refusal.refusal, text);
}

/** Why a merge past the rules didn't go, or asks again. */
const BYPASS_CHANGED = 'The rules it bypasses have changed.';

/** How a chain's merge stood, where nothing was kept of it: nothing had moved. */
const NOT_BEGUN: Extract<Progress, { kind: 'chain' }> = {
  kind: 'chain',
  phase: 'before',
  moves: [],
  needsRebase: [],
  text: null,
};

/** Why a merge confirmed right before Lo quit didn't go. */
const NEVER_SENT = 'It wasn’t sent before Lo quit.';

/** Why nothing went after an approval Lo found on GitHub only once it had said it couldn't tell. */
const APPROVED_LATE = 'Your approval took too long to confirm.';

/** Why nothing approves while Lo can't tell whether GitHub took your last review. */
const UNSURE = 'Your last review isn’t confirmed';

/** Why nothing approves while your approval, or another review of yours, is on its way. */
const APPROVAL_GOES = 'Your approval is still being submitted';
const REVIEW_GOES = 'Your last review is still being submitted';

/** Why auto-merge isn't turned on for a head you approved, where a later push would merge with that. */
const UNWATCHED = 'It couldn’t be watched for later pushes.';

/** Why a write didn't go that failed on its way, for no reason of GitHub's: Details has the error. */
const FAILED = 'It couldn’t be sent.';

/** Why nothing goes before Lo has read what its write names. */
const UNREAD = 'The merge status isn’t read yet.';

/** Why a merge of a revision that's no longer the head didn't go. */
export const OUT_OF_DATE = 'This revision is out of date.';

/** Why a merge GitHub refused in words of its own didn't go: its words are behind Details. */
const RETURNED = 'GitHub returned an error.';

/**
 * How a write to auto-merge whose answer Lo couldn't read ended, as a read since `shows`: as asked,
 * or, where GitHub shows otherwise, refused, for the reader to see what GitHub has.
 */
function settledOwn(
  plan: SentPlan,
  shows: 'merged' | 'enqueued' | 'autoMergeOn' | 'autoMergeOff',
): JobState {
  const on = plan.kind !== 'autoMergeOff';
  if (shows === 'merged') return { kind: 'merged' };
  if (on) {
    if (shows === 'autoMergeOff') {
      return { kind: 'refused', refusal: own('off', 'GitHub shows auto-merge off.') };
    }
    return { kind: shows };
  }
  if (shows === 'enqueued') {
    return {
      kind: 'refused',
      refusal: own('queued', `#${plan.number} is already in the merge queue.`),
    };
  }
  if (shows === 'autoMergeOn') {
    return { kind: 'refused', refusal: own('on', 'GitHub shows auto-merge on.') };
  }
  return { kind: 'autoMergeOff' };
}

/**
 * GitHub's refusal to turn auto-merge on or off as `plan` says, or Lo's before asking it, in the
 * core's sentences.
 */
function autoRefusalOf(refusal: MergeRefusal, plan: SentPlan): Refusal {
  const { refusal: kind } = refusal;
  if (kind === 'autoMergeNotAllowed') {
    return own(kind, `${plan.owner}/${plan.repo} doesn’t allow auto-merge.`);
  }
  if (kind === 'canMergeNow') return own(kind, `#${plan.number} can merge now.`);
  return refusalOf(refusal, plan.head);
}

/**
 * What kept a merge from being sent, other than GitHub's refusal: such as a proxy that asks to sign
 * in, or an account signed out, as `asker` sees it.
 */
function unsentOf(detail: GithubErrorDetail, asker: Asker): Refusal {
  const error = new GithubError(detail);
  return own(detail.kind, explained(error, asker), { details: rawOf(error) });
}

/**
 * The reason a merge's end isn't known, under "Merge not confirmed", and whether GitHub can still be
 * asked about it.
 */
function unsureOf(outcome: Extract<Outcome, { kind: 'unknown' }>) {
  const unknown = outcome.unknown;
  switch (unknown.kind) {
    case 'noAnswer':
      return { why: unknown.kind, text: 'GitHub didn’t respond.', askAgain: false };
    case 'lost':
      return { why: unknown.kind, text: 'GitHub didn’t respond.', askAgain: false };
    case 'stillPending':
      return { why: unknown.kind, text: 'GitHub is still merging it.', askAgain: true };
    case 'stopped':
      return {
        why: unknown.kind,
        text: 'GitHub hadn’t responded when Lo quit.',
        askAgain: false,
      };
    // GitHub's own word for where the merge stands, which Lo doesn't know.
    case 'status':
      return { why: unknown.kind, text: unknown.status, askAgain: true };
    default:
      unknown satisfies never;
      throw new Error(`a reason Lo doesn’t know: ${JSON.stringify(unknown)}`);
  }
}

/**
 * How a job's end shows, as the window takes it; `head` is the head it was sent with, and `asker`
 * who sent it.
 */
function endOf(outcome: Outcome, head: string, asker: Asker): JobState {
  switch (outcome.kind) {
    case 'merged':
      return { kind: 'merged' };
    case 'enqueued':
      return { kind: 'enqueued' };
    case 'failed':
      return { kind: 'refused', refusal: refusalOf(outcome.why, head) };
    case 'refused':
      return {
        kind: 'refused',
        refusal: isRefusal(outcome.why)
          ? refusalOf(outcome.why, head)
          : unsentOf(outcome.why, asker),
      };
    case 'alreadyRunning':
      return endOf(outcome.ended, head, asker);
    case 'unknown':
      return { kind: 'unknown', ...unsureOf(outcome), shows: null };
    default:
      outcome satisfies never;
      throw new Error(`an outcome Lo doesn’t know: ${JSON.stringify(outcome)}`);
  }
}

/** Where a job stands, as the window takes it, sent by `asker`. */
function stateOf(job: Job, asker: Asker): JobState {
  const { state } = job;
  switch (state.kind) {
    case 'sending':
      return { kind: 'sending' };
    case 'pending':
      return {
        kind: 'pending',
        trouble: state.trouble === undefined ? null : new GithubError(state.trouble).message,
      };
    case 'done':
      return endOf(state.outcome, job.request.sha, asker);
    default:
      state satisfies never;
      throw new Error(`a job’s state Lo doesn’t know: ${JSON.stringify(state)}`);
  }
}

/** The outcome a job ended with, as the merge GitHub was already running when it answered `409`. */
function endedWith(job: Job): Outcome | undefined {
  if (job.state.kind !== 'done') return undefined;
  const { outcome } = job.state;
  return outcome.kind === 'alreadyRunning' ? outcome.ended : outcome;
}

/** `plan`'s write as it begins, for `pull` with `poller`, in its `turn`, with nothing heard of it. */
function begun(
  plan: SentPlan,
  pull: PullRef,
  poller: MergingPoller,
  turn: MergeTurn | undefined,
): Sent {
  return {
    plan,
    pull,
    poller,
    turn,
    lacking: [],
    remembered: false,
    own: undefined,
    shows: undefined,
    unwatch: undefined,
    unread: undefined,
    endedAt: undefined,
    dismissed: false,
    takenBack: new AbortController(),
    stack:
      plan.together?.kind === 'stack'
        ? { states: new Map(), takenAt: undefined, reading: false, again: false }
        : undefined,
    chain: undefined,
  };
}

/** Whether a write Lo follows itself, which stands at `state`, is still held or being sent. */
function onItsWay(state: JobState): boolean {
  return state.kind === 'checking' || state.kind === 'sending';
}

/** Whether `kind` turns auto-merge on or off, which the jobs don't follow. */
function changesAuto(kind: WriteKind): kind is 'autoMerge' | 'whenReady' | 'autoMergeOff' {
  return isAuto(kind) || kind === 'autoMergeOff';
}

/**
 * Whether a plan of `kind` goes only alone or from a GitHub stack's bottom layer, taking nothing
 * with it: auto-merge and a merge past the rules, whose writes can't name a stack's layers below.
 */
function goesAlone(kind: PlanKind): boolean {
  return isAuto(kind) || kind === 'override';
}

/** Why a press doesn't go that finds no plan, as `found` says. */
function whyNot(found: Exclude<Found, { kind: 'plan' }>): string {
  if (found.kind === 'no') return found.why;
  if (found.kind === 'unread') return STACK_UNREAD;
  return found.kind === 'old' ? OUT_OF_DATE : STATUS_CHANGED;
}

/** What a plan names that the reader confirmed: what changed, in words, or nothing. */
function changed(was: MergePlan, now: MergePlan): string | undefined {
  if (intoQueue(was.kind) !== intoQueue(now.kind)) {
    return intoQueue(now.kind)
      ? `${now.base} now has a merge queue.`
      : `${now.base} no longer has a merge queue.`;
  }
  const reviewed = approvalChanged(was.approval, now.approval);
  if (reviewed !== undefined) return reviewed;
  // Only what follows an approval may be one or the other.
  if (was.kind !== now.kind) return FOLLOWS_CHANGED;
  if (was.base !== now.base) return `#${now.number}’s base branch is now ${now.base}.`;
  if (was.method !== now.method) return 'The merge method has changed.';
  if (was.head !== now.head) return REVISION_CHANGED;
  // What the confirmation listed, as Lo read it then: anything new or gone asks again.
  if (!sameNamed(was.named, now.named)) {
    return now.kind === 'override' ? BYPASS_CHANGED : 'What auto-merge waits for has changed.';
  }
  return togetherChanged(was.together, now.together);
}

/** Why approve and ship asks again, when another step would follow the approval than the one named. */
const FOLLOWS_CHANGED = 'What follows your approval has changed.';

/** What changed between the approvals two plans of one kind name, in words, or nothing. */
function approvalChanged(was: Approval | undefined, now: Approval | undefined): string | undefined {
  if (!was || !now) return undefined;
  if (was.again !== now.again) return 'Your approval was dismissed.';
  if (was.comments !== now.comments) return 'Your pending review has changed.';
  if (was.summary !== now.summary) return 'Your summary has changed.';
  return was.alone === now.alone ? undefined : FOLLOWS_CHANGED;
}

/** Whether a plan of `kind` goes into a merge queue, now or once it's ready. */
function intoQueue(kind: PlanKind): boolean {
  return kind === 'enqueue' || kind === 'whenReady';
}

/**
 * Why a press doesn't go as `now` that was shown `was`: what changed, in words, or that it may take
 * commits the panel said nothing of; or nothing, and it goes.
 */
function unseen(
  was: Pick<Offered, 'plan' | 'commits'>,
  now: Extract<Found, { kind: 'plan' }>,
): string | undefined {
  const why = changed(was.plan, now.plan);
  if (why !== undefined) return why;
  return now.commits === 'unread' && was.commits !== 'unread' ? COMMITS_UNREAD : undefined;
}

/** Whether what a confirmation listed, `was`, is all there is `now`, and nothing else. */
function sameNamed(was: Named | null, now: Named | null): boolean {
  return JSON.stringify(was) === JSON.stringify(now);
}

export class Merging {
  readonly #options: MergingOptions;
  readonly #now: () => number;
  readonly #newKey: () => string;
  /** How long a press is held: {@link MergingOptions.holdFor}. */
  readonly #holdFor: number;
  /**
   * What each view's panel offers, by key, with what it offered right before: a press made as it
   * changed confirms what was on screen, and hears what changed.
   */
  readonly #offered = new Map<string, Offered>();
  /** The merges Lo sent, by their pull request's key, until the reader forgets them. */
  readonly #sent = new Map<string, Sent>();
  readonly #stopJobs: () => void;
  readonly #stopTurns: () => void;
  /** Gives up, as Lo quits, what waits its turn to go. */
  readonly #leaving = new AbortController();
  /** The pages that asked for the merges Lo sent, as each does as it loads: they hear the rest. */
  readonly #heardBy = new Set<Page>();
  /** Ends the wait for what's under way as Lo quits, once there is one. */
  #waited: (() => void) | undefined;
  #stopped = false;

  constructor(options: MergingOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#newKey = options.newKey ?? (() => crypto.randomUUID());
    this.#holdFor = options.holdFor ?? 15_000;
    this.#stopJobs = options.jobs.onChange(({ pull, done }) => this.#heard(pull, done));
    this.#stopTurns = options.turns.onGiven(() => {
      if (this.#stopped) return;
      for (const sent of this.#sent.values()) {
        if (sent.lacking.length > 0) this.#holdLacking(sent);
      }
    });
  }

  /**
   * Takes up the merges confirmed before Lo last quit whose end wasn't said, as the account that
   * sent each: {@link Merging.list} and `publish` say it once Lo knows.
   */
  resume(): void {
    const { log, poller: pollerOf, pressed } = this.#options;
    for (const kept of pressed.list()) {
      const { login, number } = kept.plan;
      pollerOf(login)
        .then((poller) => this.#resume(kept, poller))
        // The account is gone, or not yet back: it stays for a Lo that has it.
        .catch((error: unknown) => log(`#${number}: ${describe(error)}`));
    }
  }

  /**
   * Takes up `pressed`, with its account's `poller`: one GitHub took is followed by its UUID, and
   * one that may have reached it is looked for by reading the pull request, both in its turn; one
   * Lo knows never went, or that was refused, says so, with what landed or moved all the same.
   * Nothing is sent.
   */
  async #resume(kept: PressedMerge, poller: MergingPoller): Promise<void> {
    const { plan, unsent, uuid, refusal, together: was } = kept;
    const pull = new PullRef(plan.owner, plan.repo, plan.number);
    // Another merge of it was confirmed meanwhile, which holds it.
    if (this.#stopped || this.#sent.has(pull.key)) return;
    const { together } = plan;
    const approval = this.#approvalOf(kept, pull);
    if (plan.approval?.alone && !approval) {
      // It asked for nothing but that approval, whose answer was lost: the review feature says how it went.
      this.#record(() => this.#options.pressed.drop(plan.key));
      return;
    }
    const resumed: Sent = {
      ...begun(plan, pull, poller, undefined),
      approval,
      earlier: true,
      looking: true,
    };
    if (together?.kind === 'chain') {
      const stood = was?.kind === 'chain' ? was : undefined;
      const run = this.#chainRun(resumed, together, stood ?? NOT_BEGUN);
      resumed.chain = { run, turn: undefined, over: undefined };
    }
    this.#sent.set(pull.key, resumed);
    const run = resumed.chain?.run;
    // Whether its base branch moved first, where Lo quit before it heard.
    await run?.lookFirst();
    if (this.#stopped || this.#sent.get(pull.key) !== resumed) return;
    // Refused as GitHub ran it, with what landed not read yet: GitHub says so again, and that's read.
    const unread = was?.kind === 'stack' && was.landed === null && uuid !== undefined;
    if (unsent || (refusal && !unread)) {
      resumed.looking = false;
      resumed.own = refusal ? { kind: 'refused', refusal } : { kind: 'notSent', why: NEVER_SENT };
      if (was?.kind === 'stack') resumed.progress = was;
      if (run) run.failed();
      else this.#publish(resumed);
      return;
    }
    resumed.lacking = sentNames(plan);
    this.#holdLacking(resumed);
    const { kind } = plan;
    if (uuid !== undefined && !changesAuto(kind)) {
      const request = requestOf({ ...plan, kind }, this.#into(plan, pull));
      if (!isRefusal(request)) {
        resumed.looking = false;
        if (!this.#options.jobs.resume(poller, pull, request, uuid)) return;
      }
    }
    resumed.own = {
      kind: 'unknown',
      ...unsureOf({ kind: 'unknown', unknown: { kind: 'stopped' } }),
      shows: null,
    };
    resumed.looking = true;
    run?.unsure();
    this.#settle(resumed);
  }

  /**
   * How the approval that goes first stood for a press of `pull` from before Lo last quit: taken,
   * refused, or never sent. Nothing for a press without one, nor where its answer was lost: the review
   * feature looks for that one, and says what it finds.
   */
  #approvalOf({ plan, approved, refusal }: PressedMerge, pull: PullRef): JobView['approval'] {
    if (approved !== undefined) return 'done';
    if (!plan.approval) return undefined;
    if (refusal) return 'failed';
    return this.#options.approvals.unsure(plan.login, pull) ? undefined : 'waits';
  }

  /**
   * What the merge panel of `view` offers now, as `poller`'s account, from `facts` and where the pull
   * request sits, `place`: each a plan kept under a key of its own, for a press to confirm. What
   * names the same as before keeps its key.
   */
  offers(
    view: PullTabInfo,
    poller: MergingPoller,
    facts: MergeFacts,
    place: Place | undefined,
  ): Offers {
    const pull = new PullRef(view.repository.owner, view.repository.name, view.number);
    const offer = (asked: Asked): Offering => {
      const last = [...this.#offered.values()].filter(
        (each) => each.plan.id === view.id && each.asked === asked,
      );
      const was = last.at(-1);
      const found = this.#offer(asked, view, poller, facts, place, UNCHOSEN);
      const same =
        was && found.kind === 'plan' && was.poller === poller && unseen(was, found) === undefined;
      for (const each of last) {
        if (same || each !== was) this.#offered.delete(each.plan.key);
      }
      if (found.kind === 'reading') {
        const { what, alone } = found;
        return { kind: 'reading', what, ...(alone && { alone }) };
      }
      if (found.kind !== 'plan') return found;
      const { commits } = found;
      const now = same ? { ...found.plan, key: was.plan.key } : found.plan;
      this.#offered.set(now.key, { plan: now, commits, asked, pull, poller });
      const { key, login, kind, method, base, head, named, together, approval } = now;
      return {
        kind: 'goes',
        offer: { key, login, kind, method, base, head, named, together, approval, commits },
      };
    };
    for (const [key, each] of this.#offered) {
      if (!this.#options.view(each.plan.id)) this.#offered.delete(key);
    }
    const merge = offer('merge');
    this.#pushedPast(view, pull, merge);
    this.#passed(pull);
    return {
      merge,
      autoMerge: offer('autoMerge'),
      override: offer('override'),
      ship: offer('ship'),
    };
  }

  /**
   * Ends a press held in `view` for `pull` as soon as it can't go any more, whatever it still reads:
   * a newer push is known, as `merge` has it, or another revision is on screen.
   */
  #pushedPast(view: PullTabInfo, pull: PullRef, merge: Offering): void {
    const held = this.#sent.get(pull.key);
    if (!held?.end || held.plan.id !== view.id) return;
    const { head } = held.plan;
    if (merge.kind === 'old' && merge.shown === head) {
      held.end({ kind: 'refused', refusal: newerPush(head, merge.newest) });
    } else if ((this.#options.headOnScreen(view.id) ?? head) !== head) {
      held.end({ kind: 'notSent', why: REVISION_CHANGED });
    }
  }

  /**
   * Why nothing approves `pull` as `login` for now: a review of theirs is on its way, or only asking
   * GitHub again says whether it has one. It passes by itself.
   */
  #beside(login: string, pull: PullRef): string | undefined {
    const { approvals } = this.#options;
    if (approvals.unsure(login, pull)) return UNSURE;
    const event = approvals.onItsWay(login, pull);
    return event && (event === 'APPROVE' ? APPROVAL_GOES : REVIEW_GOES);
  }

  /** Says no more of a press of `pull` that didn't go for {@link Merging.#beside} once that's over. */
  #passed(pull: PullRef): void {
    const sent = this.#sent.get(pull.key);
    if (!sent?.passes || this.#beside(sent.plan.login, pull) !== undefined) return;
    sent.passes = false;
    sent.own = { kind: 'notSent', why: '' };
    this.#publish(sent);
  }

  /**
   * The plan for what's `asked` of `view`'s panel, as `poller`'s account, with the reader's `choice`,
   * from `facts` and where the pull request sits, `place`; or why there's none: Lo doesn't do it, or
   * can't tell yet what it takes.
   */
  #offer(
    asked: Asked,
    view: PullTabInfo,
    poller: MergingPoller,
    facts: MergeFacts,
    place: Place | undefined,
    choice: Choice,
  ): Found {
    const acting = actingOf(view);
    if (acting === '') return readingOn('tab');
    if (typeof acting === 'string') return { kind: 'no', why: acting };
    // Its status is read again, as the account it acts as now.
    if (!sameLogin(acting.login, poller.login)) return readingOn('tab');
    if (facts.pullRequest.state !== 'OPEN') return { kind: 'status' };
    const head = this.#options.headOnScreen(view.id) ?? '';
    if (!isFullSha(head)) return readingOn('tab');
    const { latest } = view;
    // Compared up to a push its tab hears of next, it's the newest: GitHub had it last.
    if (latest === view.shown && facts.pullRequest.head === head && latest !== head) {
      return readingOn('tab');
    }
    if (latest !== undefined && latest !== head) {
      return isFullSha(latest) ? { kind: 'old', shown: head, newest: latest } : readingOn('tab');
    }
    // From before the head on screen, or of a push the tab hears of next: read again either way.
    if (facts.pullRequest.head !== head) return readingOn('facts');
    // GitHub judges the checks Lo didn't see.
    if (checksCutShort(facts)) return { kind: 'status' };
    // What GitHub left out may decide it, or say what it takes.
    if (!mergeFactsComplete(facts)) return readingOn('facts');
    const pull = new PullRef(view.repository.owner, view.repository.name, view.number);
    const yours = this.#verdict(pull, poller, facts);
    // Neither the method nor the base branch says whose review is there.
    const local = {
      headOnScreen: head,
      preferredMethod: undefined,
      headContainsBase: undefined,
      yours,
    };
    const goesWith = (planned: MergePlan, commits: CommitsKnown): Found => ({
      kind: 'plan',
      plan: planned,
      commits,
      approved: showsYourApproval(mergeSnapshot(facts, local), head),
    });
    let alone: MergePlan | undefined;
    let kind: PlanKind;
    if (asked === 'ship') {
      const beside = this.#beside(poller.login, pull);
      if (beside !== undefined) return { kind: 'no', why: beside };
      alone = this.#planOf(asked, view, poller.login, facts, choice, null, yours);
      if (!alone) return { kind: 'status' };
      // The merge queue or auto-merge has it already: nothing it takes is Lo's to work out.
      if (alone.approval?.alone) return goesWith(alone, 'read');
      ({ kind } = alone);
    } else kind = asked;
    const still = (what: string | null): Found => ({
      ...readingOn('place'),
      what,
      ...(alone && { alone: shownOf(alone, place?.commits ?? 'reading') }),
    });
    if (!place) return still(null);
    const goes = goesFrom(kind, view.number, place);
    if (goes.kind === 'unread') return goes;
    if (goes.kind !== 'goes') {
      return goes.reading
        ? still(goes.why || null)
        : { kind: 'no', why: goes.why || STATUS_CHANGED };
    }
    const { commits } = place;
    // Its press isn't held, so its button waits for all of it.
    if (asked === 'override' && commits === 'reading') return readingOn('commits');
    const why = alone && shipFrom(place, view.number, { kind: alone.kind, already: false });
    if (why !== undefined) return { kind: 'no', why };
    // A chain's bottom layer that moves onto the root first merges under the root's rules.
    const rules = goes.onto(facts);
    const readAt = poller.cachedRead(pull, STACK_LAYERS)?.fetchedAt ?? 0;
    const together = withYours(goes.together, ({ number, review }) => {
      const layer = PullRef.of(pull.repo, number);
      const shown = review === 'changesRequested';
      return this.#options.approvals.stands(poller.login, layer, shown, readAt);
    });
    const plan = this.#planOf(asked, view, poller.login, rules, choice, together, yours);
    return plan ? goesWith(plan, commits) : { kind: 'status' };
  }

  /** The verdict of `poller`'s account on `pull` that `facts` may not show yet. */
  #verdict(pull: PullRef, poller: MergingPoller, facts: MergeFacts): YourVerdict | undefined {
    const kept = poller.cachedRead(pull, MERGE_FACTS);
    // Not the ones kept, they were read for a held press just now.
    const fetchedAt = kept?.value === facts ? kept.fetchedAt : this.#now();
    return this.#options.approvals.verdict(poller.login, pull, { value: facts, fetchedAt });
  }

  /**
   * Why a press of `plan` for `pull` at `at` doesn't go any more: its account has requested changes
   * since on what it merges. Not for the layers a chain only moves.
   */
  #requested({ plan, pull, at }: Pick<Sent, 'plan' | 'pull' | 'at'>): string | undefined {
    if (at === undefined) return undefined;
    const { approvals } = this.#options;
    const on = sentNames(plan).find((pr) =>
      approvals.requested(plan.login, PullRef.of(pull.repo, pr), at),
    );
    if (on === undefined) return undefined;
    return on === plan.number ? 'You requested changes.' : `You requested changes on #${on}.`;
  }

  /**
   * Sends the merge offered under `key`, once, with the reader's `choice`, if all the panel named of
   * it is as it was; else nothing goes, and it says what changed, or why not. It reads nothing. A
   * merge past the rules goes only with `typed`, the pull request's number as the reader typed it;
   * without, it's still offered. Approve and ship approves first, taking the `pending` comments the
   * panel had with it, and the rest follows.
   */
  confirm(
    key: string,
    choice: Choice,
    {
      typed,
      pending,
    }: { typed?: string | undefined; pending?: readonly string[] | undefined } = {},
  ): Confirmed {
    if (this.#stopped) return refused(own('stopped', NEVER_SENT));
    const at = this.#now();
    const offered = this.#offered.get(key);
    // Confirmed already, or Lo offers another since.
    if (!offered) return refused(own('gone', STATUS_CHANGED));
    const { plan: shown, commits, asked, pull, poller } = offered;
    // The main button stays dimmed until the number is typed.
    if (asked === 'override' && typed !== String(shown.number)) {
      return refused(own('typed', `Type ${shown.number} first.`));
    }
    const facts = poller.cachedRead(pull, MERGE_FACTS)?.value;
    const held = this.#holds(offered, facts?.pullRequest.head);
    if (held) return refused(held);
    // One Lo can't tell the end of yet holds the pull request until a read settles it.
    const before = this.#sent.get(pull.key);
    if (before?.turn && this.#ended(before)) {
      return refused(own('unsettled', unsure(before.plan)));
    }
    const view = this.#options.view(shown.id);
    const place = facts && this.#options.placing.known(poller, pull, facts);
    const was = { ...shown, method: methodOf(shown, choice) };
    const plan = { ...was, ...commitOf(was, choice) };
    const pressed: Early = { plan, commits, asked, pull, poller, at, pending };
    // Taken back, it can be pressed again under the same offer: each press has a key of its own.
    const hold = () => this.#hold({ ...pressed, plan: { ...plan, key: this.#newKey() } });
    const now = view && facts && this.#offer(asked, view, poller, facts, place, choice);
    if (now?.kind !== 'plan') {
      // It goes elsewhere, say, and Lo is working out what that takes with it.
      const yours = facts && this.#verdict(pull, poller, facts);
      const { together } = was;
      const alone =
        view && facts && this.#planOf(asked, view, poller.login, facts, choice, together, yours);
      const why = alone && changed(was, alone);
      if (why === undefined && now && waits(now) && asked !== 'override') {
        return hold();
      }
      return { kind: 'again', why: why ?? (now ? whyNot(now) : STATUS_CHANGED) };
    }
    const why = unseen(pressed, now);
    if (why !== undefined) return { kind: 'again', why };
    if (waits(now)) return hold();
    const { approved } = now;
    return this.#go({ plan: { ...now.plan, key }, pull, at, approved, pending }, poller);
  }

  /**
   * Sends `kept`, whose plan is all the reader was shown, unless another write to what it names is
   * under way.
   */
  #go(kept: Kept, poller: MergingPoller): Went {
    const { plan, pull } = kept;
    const named = namesOf(plan.number, plan.together);
    const [busy] = this.#options.turns.busy(pull.repo, named);
    if (busy !== undefined) return refused(busyWith(busy));
    const converting = this.#convertingOne(pull.repo, named);
    if (converting) return refused(converting);
    const sent = plan.approval ? this.#approve(kept, poller) : this.#sendOne(kept, poller);
    if (sent.kind === 'sent') {
      // It goes once: what the panel offers after it has keys of its own.
      for (const [key, each] of this.#offered) {
        if (each.plan.id === plan.id) this.#offered.delete(key);
      }
      this.#options.offered(pull, plan.login);
    }
    return sent;
  }

  /**
   * Holds a press in view `id`'s panel, made while Lo was still reading what it takes, of all the panel
   * had `shown`, with what the reader typed and the `pending` comments it had, as
   * {@link Merging.#hold} does. Refused, nothing is held.
   */
  async hold(
    id: string,
    shown: Shown,
    typed: Omit<Choice, 'method'>,
    pending?: readonly string[],
  ): Promise<Extract<Confirmed, { kind: 'held' | 'refused' }>> {
    if (this.#stopped) return refused(own('stopped', NEVER_SENT));
    const at = this.#now();
    const view = this.#options.view(id);
    if (!view) return refused(closed());
    let poller: MergingPoller;
    try {
      poller = await this.#options.poller(shown.login);
    } catch (error) {
      return refused(own('account', describe(error)));
    }
    // From here to the hold nothing waits, so nothing checked can change before it.
    if (this.#stopped) return refused(own('stopped', NEVER_SENT));
    const { owner, name: repo } = view.repository;
    const { number } = view;
    const pull = new PullRef(owner, repo, number);
    const { commits, ...named } = shown;
    const plan = { ...named, key: this.#newKey(), id, owner, repo, number };
    const asked = plan.approval ? 'ship' : isAuto(plan.kind) ? 'autoMerge' : 'merge';
    const pressed: Early = {
      plan: { ...plan, ...commitOf(plan, typed) },
      commits,
      asked,
      pull,
      poller,
      at,
      pending,
    };
    const cant = this.#holds(pressed);
    if (cant) return refused(cant);
    const before = this.#sent.get(pull.key);
    if (before?.turn && this.#ended(before)) return refused(own('unsettled', unsure(before.plan)));
    return this.#hold(pressed);
  }

  /**
   * Holds `pressed`, whose plan is all the panel showed, in its pull request's turn, until Lo has read
   * the rest of what it takes: it then goes, once, if that's all there is to it and that didn't take
   * longer than {@link MergingOptions.holdFor}, and otherwise never does, as `jobs` says. Its tab may
   * be off screen by then, where nothing else reads for it.
   */
  #hold(pressed: Early): Extract<Confirmed, { kind: 'held' | 'refused' }> {
    const { plan, pull, poller, at } = pressed;
    const turn = this.#options.turns.take(pull.repo, [plan.number]);
    if ('busy' in turn) return refused(busyWith(turn.busy));
    const before = this.#sent.get(pull.key);
    if (before) {
      before.unwatch?.();
      this.#options.jobs.forget(pull);
    }
    const held: Sent = {
      ...begun(plan, pull, poller, turn),
      own: { kind: 'checking' },
      approval: plan.approval && 'waits',
    };
    const given = new AbortController();
    const waited = poller.waitOn(pull);
    const over = () => {
      clearTimeout(late);
      given.abort();
      waited();
      held.end = undefined;
      held.unwatch = undefined;
      held.turn?.give();
      held.turn = undefined;
    };
    held.unwatch = over;
    held.end = (state) => {
      over();
      held.own = state;
      this.#sent.set(pull.key, held);
      this.#publish(held);
    };
    const late = setTimeout(
      () => held.end?.({ kind: 'notSent', why: LATE }),
      Math.max(0, at + this.#holdFor - this.#now()),
    );
    this.#sent.set(pull.key, held);
    // Nothing has gone, so a Lo started again sends nothing, and only says so.
    this.#record(() => {
      this.#options.pressed.keep(plan);
      this.#options.pressed.unsent(plan.key);
    });
    this.#publish(held);
    this.#found(pressed, given.signal).then(
      (found) => {
        if (held.end) this.#decide(held, pressed, found, over);
      },
      (error: unknown) => {
        if (!held.end) return;
        this.#options.log(`${pull.toString()}: ${describe(error)}`);
        held.end({
          kind: 'notSent',
          why: explained(error, askerOf(plan)) || 'GitHub returned an error.',
        });
      },
    );
    return { kind: 'held', key: plan.key };
  }

  /** Whether what `sent` still sends that merges would go too late by now for its press. */
  #isLate({ at }: Sent): boolean {
    return at !== undefined && this.#now() >= at + GOES_IN;
  }

  /**
   * Looks right before a write of `sent` goes, in the write's own turn, whether it still does, and
   * throws where it's too late for its press, that was taken back, or the reader has requested changes
   * since, so nothing's sent. That holds for all one press sends: what follows an approval, a merge
   * once its chain's bottom layer moved, or in place of auto-merge.
   */
  #stillGoes(sent: Sent): void {
    sent.unsent ??= this.#isLate(sent) ? TOO_LONG : this.#requested(sent);
    if (sent.unsent !== undefined) {
      throw new GithubError({ kind: 'notSent', message: sent.unsent || TAKEN_BACK });
    }
  }

  /** The merge write of `sent` leaves now, the last of what's pressed: from here nothing stops it. */
  #leaves(sent: Sent): void {
    sent.gone = true;
    this.#publish(sent);
  }

  /** Sends what `held` holds, `pressed`, if `found` is all it was shown to be; else says why not. */
  #decide(held: Sent, pressed: Early, found: Found, over: () => void): void {
    const { plan, pull, poller, at, pending } = pressed;
    const view = this.#options.view(plan.id);
    if (!view) {
      held.end?.({ kind: 'notSent', why: 'Its tab closed first.' });
      return;
    }
    // Its tab hears of the push at once too, and shows it as soon as it's asked to.
    if (found.kind === 'old' && view.latest !== found.newest) {
      poller.changed(pull).catch((error: unknown) => {
        this.#options.log(`${pull.toString()}: ${describe(error)}`);
      });
    }
    // By what was just read, whatever read its tab keeps: that may be from before the head on screen.
    const cant =
      this.#holds(pressed) ??
      (found.kind === 'old' ? newerPush(found.shown, found.newest) : undefined);
    if (cant) {
      held.end?.({ kind: 'refused', refusal: cant });
      return;
    }
    const asked = found.kind === 'no' ? undefined : this.#requested(pressed);
    const why = asked ?? (found.kind === 'plan' ? unseen(pressed, found) : whyNot(found));
    if (found.kind === 'no' && found.why === this.#beside(plan.login, pull)) {
      // What didn't go is what follows it: that review is said by itself.
      held.approval = undefined;
      held.passes = true;
    }
    if (why !== undefined || found.kind !== 'plan') {
      held.end?.({ kind: 'notSent', why: why ?? STATUS_CHANGED });
      return;
    }
    // By the clock, which its timer isn't: that stands still while the computer sleeps.
    if (this.#now() >= at + this.#holdFor) {
      held.end?.({ kind: 'notSent', why: LATE });
      return;
    }
    // Handed on: nothing waits between this and the send's own turn, which looks at the clock too.
    const { end } = held;
    over();
    const { approved } = found;
    const went = this.#go(
      { plan: { ...found.plan, key: plan.key }, pull, at, approved, pending },
      poller,
    );
    if (went.kind === 'refused') end?.({ kind: 'refused', refusal: went.refusal });
  }

  /**
   * What `pressed` goes with, once Lo has read all it waits for, or something stops it: whatever
   * {@link waits} names, it reads itself, for this press alone, as its tab may be off screen, where
   * nothing else would. Given up on `signal`.
   */
  async #found(pressed: Offered, signal: AbortSignal): Promise<Found> {
    const { plan, asked, pull, poller } = pressed;
    const look = ({ facts, place }: Known): Found => {
      if (!facts) return readingOn('facts');
      const { head } = facts.pullRequest;
      if (head !== plan.head && isFullSha(head)) {
        return { kind: 'old', shown: plan.head, newest: head };
      }
      const view = this.#options.view(plan.id);
      // Its tab closed, say: what stops it has the reason.
      if (!view || this.#holds(pressed)) return { kind: 'status' };
      return this.#offer(asked, view, poller, facts, place, plan);
    };
    const read = async (on: Read, known: Known): Promise<void> => {
      switch (on) {
        case 'tab':
        case 'commits':
          // It comes by itself.
          return;
        case 'facts':
          known.facts = await poller.mergeFactsOnce(pull, undefined, signal);
          return;
        case 'place': {
          const { facts } = known;
          const enough = (place: Place) => waits(look({ facts, place })) !== 'place';
          known.place = facts && (await this.#options.placing.of(poller, pull, facts, enough));
          return;
        }
        default:
          on satisfies never;
      }
    };
    for (;;) {
      signal.throwIfAborted();
      const kept = poller.cachedRead(pull, MERGE_FACTS)?.value;
      const current = kept?.pullRequest.head === plan.head && mergeFactsComplete(kept);
      const known: Known = { facts: current ? kept : undefined, place: undefined };
      // Each once: what's still missing then is GitHub's to say, a while later.
      const once = new Set<Read>();
      for (;;) {
        const on = waits(look(known));
        if (on === undefined || once.has(on)) break;
        once.add(on);
        await untilAborted(read(on, known), signal);
      }
      // A read that landed meanwhile is what the panel shows by now.
      if (poller.cachedRead(pull, MERGE_FACTS)?.value !== kept) continue;
      const found = look(known);
      if (waits(found) === undefined) return found;
      await nextRead(poller, pull, LOOK_AGAIN, signal);
    }
  }

  /**
   * Takes back the press named `key`, as the reader cancels it: none of it that hasn't left ever goes.
   * Held, that's all of it. An approval that has left can't be taken back, but what follows it never
   * goes then, however GitHub answers it.
   */
  letGo(key: string): LetGo {
    const sent = this.#byKey(key);
    const view = sent && this.#viewOf(sent);
    if (!sent || !view) return 'over';
    if (sent.end) {
      sent.end({ kind: 'notSent', why: '' });
      return 'all';
    }
    const { approval, plan, takenBack } = sent;
    if (!view.stoppable) {
      if (takenBack.signal.aborted || NEVER_LEFT.has(view.state.kind)) return 'over';
      // Nor does a merge go in the place of auto-merge GitHub won't turn on.
      sent.at = undefined;
      return 'left';
    }
    const given = approval === 'now' && sent.approvalGone === true;
    if (given) {
      // Quit before GitHub answers that, a Lo started again has only how it went to count, or to say.
      this.#record(() => this.#options.pressed.goesOn(onlyApproval(plan)));
    } else {
      sent.unsent = '';
      if (approval === 'now') sent.approval = 'waits';
    }
    takenBack.abort(new GithubError({ kind: 'notSent', message: TAKEN_BACK }));
    // Its approval on its way, GitHub's answer to that says how it went.
    this.#publish(sent);
    return given || approval === 'done' ? 'rest' : 'all';
  }

  /**
   * Whether something of `sent`, which stands as `state`, hasn't left yet, so the reader can still stop
   * it: the press, held; its approval, or what follows that; or the merge write itself. The last to
   * leave is that, but for one whose approval is all there is to it, in the queue, or merging by itself,
   * already. Turning auto-merge off merges nothing, so it's never stopped.
   */
  #isStoppable(sent: Sent, { kind }: JobState): boolean {
    if (sent.end) return true;
    const { plan, approval, takenBack } = sent;
    if (kind !== 'sending' || plan.kind === 'autoMergeOff') return false;
    if (sent.gone || takenBack.signal.aborted) return false;
    return !(plan.approval?.alone && approval === 'now' && sent.approvalGone);
  }

  /**
   * What stays of the press named `key`, now that the reader took it back: the base branch its chain's
   * bottom layer moved onto first, if that had left.
   */
  movesFirst(key: string): TakenBack['moved'] {
    const sent = this.#byKey(key);
    return sent?.takenBack.signal.aborted ? (sent.chain?.run.first ?? null) : null;
  }

  /** What {@link movesFirst} says once GitHub has answered. */
  async movedFirst(key: string): Promise<Moved | null> {
    const sent = this.#byKey(key);
    if (!sent?.takenBack.signal.aborted) return null;
    return (await sent.chain?.run.movedFirst()) ?? null;
  }

  /** Whether a page hears what's published: one that asked for the merges Lo sent, and is there. */
  #told(): boolean {
    for (const page of this.#heardBy) if (!page.listening()) this.#heardBy.delete(page);
    return this.#heardBy.size > 0;
  }

  /** Keeps `sent` for a Lo started again, right before it goes, its approval taken by then if it has one. */
  #keepSent({ plan, approval, at }: Sent): void {
    const approved = approval === 'done' ? at : undefined;
    this.#record(() => this.#options.pressed.keep(plan, approved));
  }

  /** Keeps for a Lo started again what `write` does: the merge itself goes on without it. */
  #record(write: () => void): void {
    try {
      write();
    } catch (error) {
      this.#options.log(`keeping a merge: ${describe(error)}`);
    }
  }

  /**
   * Turns off auto-merge for view `id`'s pull request at once, in its turn among merge writes:
   * nothing merges, so the reader isn't asked first. It goes once the view acts as `as`, the account
   * it was asked as, that's signed in, GitHub can be reached and isn't holding writes, and no other
   * merge write to the pull request is under way; `jobs` then says how it went.
   */
  async autoMergeOff(id: string, as: string): Promise<Went> {
    if (this.#stopped) return refused(own('stopped', NEVER_SENT));
    const view = this.#options.view(id);
    if (!view) return refused(closed());
    const acting = actingOf(view);
    if (typeof acting === 'string') return refused(own('account', acting || ACCOUNT_CHANGED));
    if (!sameLogin(acting.login, as)) return refused(own('account', ACCOUNT_CHANGED));
    const pull = new PullRef(view.repository.owner, view.repository.name, view.number);
    let poller: MergingPoller;
    try {
      poller = await this.#options.poller(acting.login);
    } catch (error) {
      return refused(own('account', describe(error)));
    }
    // From here to the send nothing waits, so nothing checked can change before it goes.
    if (this.#stopped) return refused(own('stopped', NEVER_SENT));
    const now = this.#options.view(id);
    const still = actingOf(now);
    if (
      !now ||
      typeof still === 'string' ||
      !sameLogin(still.login, acting.login) ||
      !new PullRef(now.repository.owner, now.repository.name, now.number).equals(pull)
    ) {
      return refused(own('account', ACCOUNT_CHANGED));
    }
    const off = offOf(poller);
    if (off) return refused(offRefusal(off, acting.login));
    // The control is busy until it's read.
    const facts = poller.cachedRead(pull, MERGE_FACTS)?.value;
    if (!facts || !isFullSha(facts.pullRequest.head)) return refused(own('unread', UNREAD));
    const before = this.#sent.get(pull.key);
    if (before?.turn && this.#ended(before)) return refused(own('unsettled', unsure(before.plan)));
    const plan: SentPlan = {
      key: this.#newKey(),
      id,
      owner: view.repository.owner,
      repo: view.repository.name,
      number: view.number,
      login: acting.login,
      kind: 'autoMergeOff',
      method: null,
      base: rulesBase(facts),
      // GitHub's: turning it off takes no head.
      head: facts.pullRequest.head,
      title: '',
      message: '',
      named: null,
      together: null,
    };
    return this.#sendOwn(plan, pull, poller, (pullRequestId, options) =>
      poller.disableAutoMerge(pull, pullRequestId, options),
    );
  }

  /**
   * Turns off auto-merge for `pull`, as `login`, with `poller`, for the auto-merge watch: a push
   * came after your approval that would merge with it. It goes as `a` turns it off, in the pull
   * request's turn, asking nothing, once the account is signed in, GitHub can be reached and isn't
   * holding writes, and no other merge write to the pull request is under way or unsettled; `heard`
   * hears GitHub's answer, or nothing once it's lost, and `jobs` says how it went. What the watch
   * read, `read`, is all it needs of the pull request: no tab of `login`'s may show it.
   */
  turnOffWatched(
    pull: PullRef,
    login: string,
    poller: MergingPoller,
    heard: (answer: AutoAnswer) => void,
    { facts, pullRequestId }: WatchRead,
  ): Went {
    if (this.#stopped) return refused(own('stopped', NEVER_SENT));
    const off = offOf(poller);
    if (off) return refused(offRefusal(off, login));
    if (!isFullSha(facts.pullRequest.head)) return refused(own('unread', UNREAD));
    const before = this.#sent.get(pull.key);
    if (before?.turn && this.#ended(before)) return refused(own('unsettled', unsure(before.plan)));
    const plan: SentPlan = {
      key: this.#newKey(),
      id: '',
      owner: pull.repo.owner,
      repo: pull.repo.name,
      number: pull.number,
      login,
      kind: 'autoMergeOff',
      method: null,
      base: rulesBase(facts),
      head: facts.pullRequest.head,
      title: '',
      message: '',
      named: null,
      together: null,
    };
    let over: (() => void) | undefined;
    try {
      over = this.#options.undo?.(login, pull.repo);
    } catch {
      // Its repository's account is being switched: the watch tries again.
      return refused(own('busy', ACCOUNT_CHANGED));
    }
    const sent = this.#sendOwn(
      plan,
      pull,
      poller,
      (id) => poller.disableAutoMerge(pull, id).finally(() => over?.()),
      { heard, watch: true, pullRequestId },
    );
    if (sent.kind === 'refused') over?.();
    return sent;
  }

  /**
   * Sends what `kept` asks for: a merge or a queue entry through the jobs, or auto-merge by itself.
   * It never throws, as nothing else would say how the press ended: what fails here fails before
   * GitHub is asked, so it's refused, with its turn given back.
   */
  #sendOne(kept: Kept, poller: MergingPoller): Went {
    const { plan, pull } = kept;
    const before = this.#sent.get(pull.key);
    try {
      return isAuto(plan.kind) ? this.#sendAuto(kept, poller) : this.#send(kept, poller);
    } catch (error) {
      this.#options.log(`${pull.toString()}: ${describe(error)}`);
      const sent = this.#sent.get(pull.key);
      if (sent && sent !== before) {
        sent.turn?.give();
        sent.chain?.run.stop();
        this.#sent.delete(pull.key);
        this.#record(() => this.#options.pressed.drop(plan.key));
      }
      return refused(own('failed', FAILED, { details: describe(error) }));
    }
  }

  /**
   * Approves the revision on screen, as `kept` says, and once GitHub has taken that, sends the rest of
   * it. It holds the turn of every pull request the rest names from here on, and keeps its account from
   * being switched meanwhile. What the rest needs of the pull request is taken now, as its tab may close
   * before the approval is back. Until the rest goes, a Lo started again says it never did.
   */
  #approve(kept: Kept, poller: MergingPoller): Went {
    const { plan, pull } = kept;
    const pullRequestId = poller.pullRequest(pull)?.details.id;
    if (pullRequestId === undefined && isAuto(plan.kind)) return refused(own('unread', UNREAD));
    const uploading = this.#options.approvals.uploading(plan.id);
    if (uploading !== undefined) return refused(own('uploading', uploading));
    const running = this.#options.jobs.job(pull);
    if (running && running.state.kind !== 'done') return refused(busyWith(plan.number));
    const turn = this.#options.turns.take(pull.repo, namesOf(plan.number, plan.together));
    if ('busy' in turn) return refused(busyWith(turn.busy));
    let over: (() => void) | undefined;
    try {
      over = this.#options.begin?.(plan.login, pull.repo);
    } catch {
      // Its account is being switched.
      turn.give();
      return refused(own('account', ACCOUNT_CHANGED));
    }
    const sent = this.#fresh(kept, poller, turn);
    sent.own = { kind: 'sending' };
    sent.approval = 'now';
    this.#record(() => {
      this.#options.pressed.keep(plan);
      this.#options.pressed.unsent(plan.key);
    });
    this.#publish(sent);
    // What the panel had goes with it; a pending comment added elsewhere since stops it.
    const shown = { count: plan.approval?.comments ?? 0, ids: [...(kept.pending ?? [])] };
    const going = () => {
      this.#stillGoes(sent);
      sent.approvalGone = true;
      // With nothing after it, there's nothing left to stop.
      if (plan.approval?.alone) this.#publish(sent);
    };
    this.#options.approvals
      .approve(plan.id, plan.head, { at: kept.at, shown, going, signal: sent.takenBack.signal })
      .catch((error: unknown): Approved => ({ kind: 'refused', why: describe(error) }))
      .then((answer) => this.#answeredFirst({ ...kept, pullRequestId }, sent, answer))
      .catch((error: unknown) => this.#options.log(`${pull.toString()}: ${describe(error)}`))
      .finally(() => over?.());
    return { kind: 'sent' };
  }

  /** `sent`'s approval stands as `answer` says: taken, the rest of `kept` goes; else it ends there. */
  #answeredFirst(kept: Kept, sent: Sent, answer: Approved): void {
    const { plan, pull } = kept;
    if (answer.kind === 'approved') this.#keepApproved(kept, sent);
    if (this.#stopped || this.#sent.get(sent.pull.key) !== sent) return;
    sent.turn?.give();
    sent.turn = undefined;
    sent.endedAt = this.#now();
    switch (answer.kind) {
      case 'approved': {
        sent.approval = 'done';
        if (plan.approval?.alone) {
          sent.own = { kind: plan.kind === 'enqueue' ? 'enqueued' : 'autoMergeOn' };
          break;
        }
        const back = sent.takenBack.signal.aborted;
        if (back || this.#isLate(sent)) {
          sent.own = { kind: 'notSent', why: back ? '' : TOO_LONG };
          break;
        }
        const went = this.#sendOne({ ...kept, approved: true }, sent.poller);
        if (went.kind === 'sent') return;
        this.#sent.set(pull.key, sent);
        sent.own = went;
        break;
      }
      case 'refused': {
        // Too late by its turn, or taken back before it, it never went.
        sent.approval = sent.unsent === undefined ? 'failed' : 'waits';
        const head = this.#options.view(plan.id)?.latest;
        const moved = head !== undefined && head !== plan.head;
        sent.own = {
          kind: 'refused',
          refusal: moved
            ? newerPush(plan.head, head)
            : own(answer.onGithub ? 'pendingUnread' : 'notApproved', answer.why),
        };
        break;
      }
      case 'unknown':
        sent.approval = 'unknown';
        sent.own = {
          kind: 'unknown',
          why: 'approval',
          text: answer.why,
          askAgain: true,
          shows: null,
        };
        // Nothing looks for one whose account was removed.
        if (sent.removed) break;
        void this.#options.approvals
          .settled(plan.login, pull)
          .then((late) => this.#answeredLate(kept, sent, late));
        break;
      default:
        answer satisfies never;
    }
    this.#publish(sent);
  }

  /**
   * `sent`'s approval, which Lo had said it couldn't tell of, stands as `answer` says. Taken all the
   * same, the rest doesn't go: the reader has gone on since, and presses for it.
   */
  #answeredLate(kept: Kept, sent: Sent, answer: Approved): void {
    if (answer.kind !== 'approved') {
      this.#answeredFirst(kept, sent, answer);
      return;
    }
    this.#keepApproved(kept, sent);
    if (this.#stopped || this.#sent.get(sent.pull.key) !== sent) return;
    sent.approval = 'done';
    sent.own = sent.takenBack.signal.aborted
      ? { kind: 'notSent', why: '' }
      : { kind: 'refused', refusal: own('approvedLate', APPROVED_LATE) };
    this.#publish(sent);
  }

  /**
   * Keeps that GitHub took the approval that goes first, for a Lo started again before the rest has:
   * nothing where nothing follows, as once `sent` was taken back.
   */
  #keepApproved({ plan, at }: Kept, { takenBack }: Sent): void {
    const { pressed } = this.#options;
    this.#record(() => {
      if (plan.approval?.alone || takenBack.signal.aborted) pressed.drop(plan.key);
      else pressed.goesOn(plan, at);
    });
  }

  /**
   * `login` was removed, so nothing can find out any more how what it sent went. One Lo couldn't tell
   * the end of says why, with nothing left to check, and lets other merge writes to its pull request
   * go; one on its way does if that's how it ends.
   */
  removed(login: string): void {
    for (const sent of this.#sent.values()) {
      if (!sameLogin(sent.plan.login, login)) continue;
      sent.removed = true;
      const job = sent.own ? undefined : this.#options.jobs.job(sent.pull);
      const ended = sent.own?.kind ?? (job && endedWith(job)?.kind);
      const isSettled = sent.shows !== undefined && sent.shows !== 'open';
      if (ended === 'unknown' && !isSettled) this.#settle(sent);
    }
  }

  /** Every merge Lo sent that it still has, for `page` to show, which hears the rest. */
  list(page?: Page): JobView[] {
    if (page) this.#heardBy.add(page);
    return [...this.#sent.values()].flatMap((sent) => {
      if (sent.dismissed) return [];
      const view = this.#viewOf(sent);
      if (view) this.#keepUp(sent, view);
      return view ? [view] : [];
    });
  }

  /**
   * Asks GitHub again how the merge from the plan named `key` went, when Lo couldn't tell: about
   * the merge, while GitHub still answers about it, or else by reading the pull request again; or
   * whether GitHub took the approval that goes first. A read: nothing is sent again. Says whether
   * `jobs` says so: that the merge is pending again, by then, or how the approval stands, once it's
   * known; a read of the pull request says nothing till it's made.
   */
  askAgain(key: string): boolean {
    const sent = this.#byKey(key);
    if (!sent) return false;
    if (sent.approval === 'unknown') {
      return this.#options.approvals.look(sent.plan.login, sent.pull);
    }
    // Auto-merge's write is one request, which GitHub can't be asked about: the read settles it.
    if (sent.own) {
      if (sent.own.kind === 'unknown') this.#settle(sent);
      return false;
    }
    const job = this.#options.jobs.job(sent.pull);
    if (!job || endedWith(job)?.kind !== 'unknown') return false;
    if (this.#options.jobs.followAgain(sent.pull)) {
      // A read since the last end settles nothing of this ask: only its own end gives turns back.
      sent.unwatch?.();
      sent.unwatch = undefined;
      // Following it again holds the turns it held as it was sent, as the merge may still be
      // running: a stack's merge holds every layer's.
      if (!sent.turn) sent.lacking = sentNames(sent.plan);
      this.#holdLacking(sent);
      return true;
    }
    this.#settle(sent);
    return false;
  }

  /**
   * Moves the layers that the chain's merge from the plan named `key` left where they were, as Lo
   * quit or as one didn't go, onto the root, as `as`, the account it merged as, in their turns; `jobs`
   * then says how it goes.
   */
  moveLayers(key: string, as: string): Went {
    if (this.#stopped) return refused(own('stopped', NEVER_SENT));
    const sent = this.#byKey(key);
    const { chain, plan, pull, poller } = sent ?? {};
    if (!chain || !plan || !pull || !poller) return refused(own('gone', STATUS_CHANGED));
    if (!sameLogin(plan.login, as)) return refused(own('account', ACCOUNT_CHANGED));
    const off = offOf(poller);
    if (off) return refused(offRefusal(off, plan.login));
    const layers = namesOf(plan.number, plan.together).slice(1);
    const converting = this.#convertingOne(pull.repo, layers);
    if (converting) return refused(converting);
    const turn = this.#options.turns.take(pull.repo, layers);
    if ('busy' in turn) return refused(busyWith(turn.busy));
    const before = chain.turn;
    chain.turn = turn;
    if (chain.run.move()) {
      // Kept again until it's over: a Lo that quits by then says which are left.
      this.#record(() => this.#options.pressed.keep(plan));
      return { kind: 'sent' };
    }
    chain.turn = before;
    turn.give();
    return refused(own('gone', STATUS_CHANGED));
  }

  /**
   * Takes the turn of each pull request `sent` lacks one of, each on its own: one another write
   * holds keeps none of the others from it, nor the pull request's own, and stays lacking.
   */
  #holdLacking(sent: Sent): void {
    const held: MergeTurn[] = sent.turn ? [sent.turn] : [];
    const lacking: number[] = [];
    for (const pr of sent.lacking) {
      const turn = this.#options.turns.take(sent.pull.repo, [pr]);
      if ('busy' in turn) lacking.push(pr);
      else held.push(turn);
    }
    sent.lacking = lacking;
    sent.turn =
      held.length === 0
        ? undefined
        : {
            give: () => {
              for (const turn of held) turn.give();
            },
          };
  }

  /**
   * Forgets the merge from the plan named `key` once it has ended. One Lo can't tell the end of yet
   * goes from the list, and is forgotten once a read settles it: until then it holds its turn.
   */
  dismiss(key: string): void {
    const sent = this.#byKey(key);
    if (!sent) return;
    if (sent.own && onItsWay(sent.own)) return;
    const job = sent.own ? undefined : this.#options.jobs.job(sent.pull);
    if (job && job.state.kind !== 'done') return;
    // A chain's run goes on after its merge, until it has moved the layers on it.
    if (sent.chain && !sent.chain.run.over) return;
    this.#record(() => this.#options.pressed.drop(key));
    if (sent.turn) {
      sent.dismissed = true;
      return;
    }
    this.#forget(sent);
  }

  #forget(sent: Sent): void {
    this.#options.jobs.forget(sent.pull);
    sent.unwatch?.();
    this.#sent.delete(sent.pull.key);
  }

  /**
   * Resolves once every merge sent so far has ended, as Lo quits, the layers a chain moves
   * after its own among them, or `wait` milliseconds from now, whichever is first.
   */
  finish(wait: number): Promise<void> {
    if (!this.#underWay()) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, wait);
      this.#waited = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  /** Whether a merge is on its way, or held. */
  #underWay(): boolean {
    return [...this.#sent.values()].some((sent) => {
      const { chain } = sent;
      // Waiting for a queue to merge it, or for GitHub to show whether it merged, can take hours.
      if (chain?.run.sending) return true;
      if (sent.own) return onItsWay(sent.own);
      const job = this.#options.jobs.job(sent.pull);
      return job !== undefined && job.state.kind !== 'done';
    });
  }

  /** Ends the wait of {@link finish}, once nothing is under way. */
  #endWait(): void {
    if (this.#waited && !this.#underWay()) this.#waited();
  }

  /** Plans no more and sends nothing more; the jobs stop on their own. */
  stop(): void {
    this.#stopped = true;
    this.#leaving.abort();
    this.#stopJobs();
    this.#stopTurns();
    this.#offered.clear();
    for (const sent of this.#sent.values()) {
      // Waiting its turn still, it never goes: the jobs stop right after.
      if (this.#waits(sent)) this.#record(() => this.#options.pressed.unsent(sent.plan.key));
      sent.unwatch?.();
      sent.chain?.run.stop();
      sent.turn?.give();
    }
  }

  /**
   * The plan `facts` give for what's `asked` of `view`'s panel, as `login`, with the reader's
   * `choice`, taking `together` with it, or nothing where it doesn't go: neither from another head
   * than the one on screen, nor while the tab knows of a newer push. `yours` is your verdict, where
   * they don't show it yet.
   */
  #planOf(
    asked: Asked,
    view: PullTabInfo,
    login: string,
    facts: MergeFacts,
    choice: Choice,
    together: Together | null,
    yours: YourVerdict | undefined,
  ): MergePlan | undefined {
    const { id, number, latest } = view;
    const { owner, name: repo } = view.repository;
    const head = this.#options.headOnScreen(id) ?? '';
    if (!isFullSha(head) || facts.pullRequest.head !== head) return undefined;
    if (latest !== undefined && latest !== head) return undefined;
    const snapshot = mergeSnapshot(facts, {
      headOnScreen: head,
      preferredMethod: this.#options.method(new PullRef(owner, repo, number).repo),
      headContainsBase: this.#options.headContainsBase(id, facts),
      yours,
    });
    const first = asked === 'ship' ? approveAndShip(snapshot) : undefined;
    const ship = first?.kind === 'plan' ? first.plan : undefined;
    const way =
      asked === 'ship'
        ? ship && shipWay(ship, choice.method)
        : wayOf(snapshot, asked, choice.method, aboveStackBottom(facts));
    if (!way) return undefined;
    const { kind, method, approval } = way;
    const where = { owner, repo, number };
    let named: Named | null = null;
    if (kind === 'override') named = bypassedOf(snapshot, facts, where);
    // After an approval, what's left once you've given it.
    else if (isAuto(kind)) named = namedOf(ship?.approved ?? snapshot, facts, where);
    return {
      key: this.#newKey(),
      id,
      owner,
      repo,
      number,
      login,
      kind,
      method,
      base: rulesBase(facts),
      head,
      ...commitOf(way, choice),
      named,
      together,
      ...(approval && {
        approval: { ...approval, summary: this.#options.approvals.summary(id) !== 'none' },
      }),
    };
  }

  /** Why nothing is written to `prs` while one of them is being made part of a GitHub stack. */
  #convertingOne(repo: RepoRef, prs: readonly number[]): Refusal | undefined {
    const converting = this.#options.converting(repo);
    if (!converting?.prs.some((pr) => prs.includes(pr))) return undefined;
    return own('converting', 'GitHub is still changing this stack');
  }

  /**
   * Why what's `offered` can't go now, as its tab, its account's poller and the head on screen say:
   * its tab is closed, or acts as another account, or as none; GitHub can't be reached, or holds
   * writes; or a newer push is known, as its tab has it, or as the head last `read` of it.
   */
  #holds({ plan, pull, poller }: Offered, read?: string): Refusal | undefined {
    const view = this.#options.view(plan.id);
    if (
      !view ||
      !new PullRef(view.repository.owner, view.repository.name, view.number).equals(pull)
    ) {
      return closed();
    }
    const acting = actingOf(view);
    if (typeof acting === 'string' || !sameLogin(acting.login, plan.login)) {
      return own('account', ACCOUNT_CHANGED);
    }
    const off = offOf(poller);
    if (off) return offRefusal(off, plan.login);
    // Another head than the plan's on screen is a change to it, not a push.
    const head = this.#options.headOnScreen(plan.id) ?? '';
    const newer = [view.latest, read].find((each) => each !== undefined && each !== head);
    return head === plan.head && newer !== undefined ? newerPush(head, newer) : undefined;
  }

  /** The branch `plan`'s merge goes into, as its write checks it, right before it's sent. */
  #into({ login, base }: Pick<SentPlan, 'login' | 'base'>, { repo }: PullRef): Into {
    const { trunks = [], defaultBranch } = this.#options.forest(repo, login) ?? {};
    const long = trunks.includes(base) ? 'protected' : 'other';
    return { branch: base, known: base === defaultBranch ? 'default' : long };
  }

  /**
   * What Lo keeps of `kept`'s write from here, `poller`'s to send, in `turn`, in place of the pull
   * request's last, which ended: what the window has of that goes with this one.
   */
  #fresh(
    { plan, pull, at }: Pick<Sent, 'plan' | 'pull' | 'at'>,
    poller: MergingPoller,
    turn: MergeTurn,
  ): Sent {
    const previous = this.#sent.get(pull.key);
    if (previous) {
      previous.unwatch?.();
      this.#options.jobs.forget(pull);
    }
    const sent: Sent = {
      ...begun(plan, pull, poller, turn),
      // Nothing but the approval itself goes before it's taken.
      approval: plan.approval && 'done',
      at,
      delayed: poller.writesAhead(),
    };
    this.#sent.set(pull.key, sent);
    return sent;
  }

  /** Sends `kept`'s merge, in its pull request's turn, through the app's jobs. */
  #send(kept: Kept, poller: MergingPoller): Went {
    const { plan, pull } = kept;
    const request = requestOf(plan, this.#into(plan, pull));
    if (isRefusal(request)) return refused(refusalOf(request, plan.head));
    const busy = busyWith(plan.number);
    const running = this.#options.jobs.job(pull);
    if (running && running.state.kind !== 'done') return refused(busy);
    const { together } = plan;
    // A stack's layers take their turns with it. The layers on a chain's bottom one take theirs
    // apart, which the chain's run holds until it has moved them.
    const turn = this.#options.turns.take(pull.repo, sentNames(plan));
    if ('busy' in turn) return refused(busyWith(turn.busy));
    let layersTurn: MergeTurn | undefined;
    if (together?.kind === 'chain') {
      const rest = namesOf(plan.number, together).slice(1);
      const taken = rest.length === 0 ? undefined : this.#options.turns.take(pull.repo, rest);
      if (taken && 'busy' in taken) {
        turn.give();
        return refused(busyWith(taken.busy));
      }
      layersTurn = taken;
    }
    let over: (() => void) | undefined;
    try {
      if (together?.kind === 'chain') over = this.#options.begin?.(plan.login, pull.repo);
    } catch {
      // Its account is being switched.
      turn.give();
      layersTurn?.give();
      return refused(own('account', ACCOUNT_CHANGED));
    }
    const sent = this.#fresh(kept, poller, turn);
    if (together?.kind === 'chain') {
      sent.chain = { run: this.#chainRun(sent, together), turn: layersTurn, over };
    }
    this.#keepSent(sent);
    const facts = poller.cachedRead(pull, MERGE_FACTS)?.value;
    // By the rules, GitHub refuses it until it counts your approval.
    const approved = facts && this.#verdict(pull, poller, facts)?.event === 'APPROVE';
    const counts = plan.approval !== undefined || (approved && plan.kind !== 'override');
    const checks: MergeChecks = {
      signal: sent.takenBack.signal,
      going: () => {
        this.#stillGoes(sent);
        // The layers a chain moves after it are part of it.
        sent.at = undefined;
        this.#leaves(sent);
      },
      bypass: plan.kind === 'override' ? this.#bypassOf(kept, poller) : undefined,
      counted: counts ? this.#countedOf(kept, poller) : undefined,
    };
    const run = sent.chain?.run;
    if (run && together?.kind === 'chain' && together.before !== null) {
      // The bottom layer moves onto the root first, and merges once it's there.
      this.#publish(sent);
      void run.moveFirst().then((go) => {
        if (!go || this.#sent.get(pull.key) !== sent) return;
        if (!this.#stopped && !this.#options.jobs.merge(poller, pull, request, checks)) return;
        // The jobs stopped, as Lo quits: the merge never went.
        sent.turn?.give();
        sent.turn = undefined;
        run.failed();
      });
      return { kind: 'sent' };
    }
    const refusal = this.#options.jobs.merge(poller, pull, request, checks);
    if (refusal) {
      turn.give();
      sent.chain?.run.stop();
      this.#sent.delete(pull.key);
      this.#record(() => this.#options.pressed.drop(plan.key));
      return refused(refusal.refusal === 'stopped' ? own('stopped', NEVER_SENT) : busy);
    }
    return { kind: 'sent' };
  }

  /**
   * Turns on auto-merge as `kept` says, in its pull request's turn, with the head on screen, which
   * GitHub turns it on for only while it's the head. Sent at once: nothing waits before it goes. Where
   * you approved that head, it outlives a push unless the base branch's rules say otherwise, so the
   * watch looks out for one.
   */
  #sendAuto(kept: Kept, poller: MergingPoller): Went {
    const { plan, pull, at, approved, pullRequestId } = kept;
    const { login, head, base } = plan;
    const method = plan.kind === 'whenReady' ? null : plan.method;
    const keep = approved ? { login, pull, head, base, method } : undefined;
    // A queue's settings choose its method, whatever is asked.
    const request: AutoMergeRequest = {
      expectedHead: plan.head,
      into: this.#into(plan, pull),
      method: plan.method ?? 'MERGE',
    };
    return this.#sendOwn(
      plan,
      pull,
      poller,
      (id, options) => poller.enableAutoMerge(pull, id, request, options),
      { keep, at, pullRequestId },
    );
  }

  /**
   * Sends `write`, a merge write the jobs don't follow, for `plan`, in its pull request's turn, and
   * follows its answer itself: on, off, refused, or, when the answer may be lost, unknown until a
   * read settles it. Refused, as the turn's taken, nothing is sent. It's kept for a Lo started
   * again unless the auto-merge watch sent it, which keeps its own.
   */
  #sendOwn(
    plan: SentPlan,
    pull: PullRef,
    poller: MergingPoller,
    write: (pullRequestId: string, options: MergeChecks) => Promise<AutoMergeState | MergeRefusal>,
    options: OwnOptions = {},
  ): Went {
    // The control is busy until it's read, and while a merge write to it runs.
    const pullRequestId = options.pullRequestId ?? poller.pullRequest(pull)?.details.id;
    if (pullRequestId === undefined) return refused(own('unread', UNREAD));
    const running = this.#options.jobs.job(pull);
    if (running && running.state.kind !== 'done') return refused(busyWith(plan.number));
    const turn = this.#options.turns.take(pull.repo, [pull.number]);
    if ('busy' in turn) return refused(busyWith(turn.busy));
    let { heard } = options;
    try {
      if (options.keep) heard = this.#options.keep(options.keep);
    } catch (error) {
      // What can't be watched doesn't go.
      turn.give();
      this.#options.log(`${pull.toString()}: ${describe(error)}`);
      return refused(own('unwatched', UNWATCHED, { details: describe(error) }));
    }
    const sent = this.#fresh({ plan, pull, at: options.at }, poller, turn);
    sent.own = { kind: 'sending' };
    sent.heard = heard;
    sent.watch = options.watch === true;
    if (!sent.watch) this.#keepSent(sent);
    this.#publish(sent);
    write(pullRequestId, {
      signal: AbortSignal.any([this.#leaving.signal, sent.takenBack.signal]),
      going: () => {
        this.#stillGoes(sent);
        this.#leaves(sent);
      },
    }).then(
      (answer) => this.#answered(sent, answer),
      (error: unknown) => this.#unanswered(sent, error),
    );
    return { kind: 'sent' };
  }

  /** GitHub answered `sent`'s write: it ends as GitHub says, and its turn is given back. */
  #answered(sent: Sent, answer: AutoMergeState | MergeRefusal): void {
    if (this.#stopped || this.#sent.get(sent.pull.key) !== sent) return;
    sent.endedAt = this.#now();
    this.#tell(sent, isRefusal(answer) ? { refused: answer } : answer);
    const on = sent.plan.kind !== 'autoMergeOff';
    if (isRefusal(answer)) {
      this.#refusedFor(sent, answer);
      sent.turn?.give();
      sent.turn = undefined;
      let refusal = autoRefusalOf(answer, sent.plan);
      if (answer.refusal === 'canMergeNow' && on) {
        // After an approval, that's what was asked for, with nothing left to wait for: it merges.
        const instead = sent.plan.approval && this.#mergeInstead(sent);
        if (instead?.kind === 'sent') return;
        if (instead) refusal = instead.refusal;
        // Nothing blocks the merge now, which the panel offers once it's read again.
        else sent.poller.readMergeFactsAgain(sent.pull);
      }
      sent.own = { kind: 'refused', refusal };
      this.#publish(sent);
      return;
    }
    // What GitHub says it now has; where that isn't what was asked, a read settles it.
    let ended: JobState | undefined;
    if (on) {
      if (answer.inQueue) ended = { kind: 'enqueued' };
      else if (answer.autoMerge !== undefined) ended = { kind: 'autoMergeOn' };
    } else if (answer.inQueue) {
      // Auto-merge had added it to the queue already, which merges it once its checks pass.
      ended = {
        kind: 'refused',
        refusal: own('queued', `#${sent.plan.number} is already in the merge queue.`),
      };
    } else if (answer.autoMerge === undefined) {
      ended = { kind: 'autoMergeOff' };
    }
    if (ended === undefined) {
      // GitHub answered without saying it's on, or off: why isn't known, and a read settles it.
      sent.own = { kind: 'unknown', why: 'status', text: '', askAgain: false, shows: null };
      this.#publish(sent);
      this.#settle(sent);
      return;
    }
    sent.turn?.give();
    sent.turn = undefined;
    sent.own = ended;
    this.#publish(sent);
  }

  /**
   * Merges `sent`'s pull request, or adds it to the queue, in place of auto-merge GitHub wouldn't turn
   * on.
   */
  #mergeInstead(sent: Sent): Went {
    const { plan, pull, poller, at, approval } = sent;
    if (at === undefined || (plan.kind !== 'autoMerge' && plan.kind !== 'whenReady')) {
      return refused(own('gone', STATUS_CHANGED));
    }
    const kind = plan.kind === 'whenReady' ? 'enqueue' : 'merge';
    const instead = { ...plan, kind, named: null } as const;
    const approved = approval === 'done';
    const went = this.#sendOne({ plan: instead, pull, at, approved }, poller);
    if (went.kind !== 'sent') this.#sent.set(pull.key, sent);
    return went;
  }

  /**
   * `sent`'s write failed: unsent, as for a signed-out account, it's refused; else its answer may
   * be lost, and the pull request's turn stays taken until a read made since settles it.
   */
  #unanswered(sent: Sent, error: unknown): void {
    if (this.#stopped || this.#sent.get(sent.pull.key) !== sent) return;
    sent.endedAt = this.#now();
    const unsent = error instanceof GithubError && !error.mayHavePosted();
    this.#tell(sent, unsent ? { refused: undefined } : 'lost');
    if (error instanceof GithubError && !error.mayHavePosted()) {
      sent.turn?.give();
      sent.turn = undefined;
      sent.own = { kind: 'refused', refusal: unsentOf(error.detail, askerOf(sent.plan)) };
      this.#publish(sent);
      return;
    }
    this.#options.log(`${sent.pull.toString()}: ${describe(error)}`);
    sent.own = {
      kind: 'unknown',
      why: 'noAnswer',
      text: 'GitHub didn’t respond.',
      askAgain: false,
      shows: null,
    };
    this.#publish(sent);
    this.#settle(sent);
  }

  /**
   * What `kept`'s merge past the rules checks in its own turn, right before it goes: that the rules it
   * would bypass by then, of the head on screen and with its method, are the ones it named. All it goes
   * by is as new as the base branch it merges into: what Lo knew of an older tip says nothing of it, and
   * what it knew of the same one, as it was confirmed, holds though its tab has closed since.
   */
  #bypassOf(kept: Kept, poller: MergingPoller): Bypass {
    const { login, method, named, owner, repo, number } = kept.plan;
    const { known, snapshotOf } = this.#asConfirmed(kept, poller);
    return {
      login,
      known,
      names: (now) => {
        const snapshot = snapshotOf(now, this.#verdict(kept.pull, poller, now));
        return (
          overrideActionOf(snapshot, aboveStackBottom(now)).kind === 'override' &&
          method !== null &&
          methodList(allowedMethods(snapshot)).includes(method) &&
          sameNamed(named, bypassedOf(snapshot, now, { owner, repo, number }))
        );
      },
    };
  }

  /** What says right before `kept`'s merge goes whether GitHub counts the approval that went before it. */
  #countedOf(kept: Kept, poller: MergingPoller): Counted {
    const { login, head } = kept.plan;
    const { known, snapshotOf } = this.#asConfirmed(kept, poller);
    return { login, known, counts: (now) => countsYourApproval(snapshotOf(now), head) };
  }

  /**
   * What decides `kept`'s merge as it's confirmed, and how a read of it since shows, of the head on
   * screen: with what the local copy said of the base branch's tip then, for the same one, as its tab
   * may close; and with your verdict, `yours`, where the read may not show it.
   */
  #asConfirmed(
    { plan: { id, head, method }, pull }: Kept,
    poller: MergingPoller,
  ): {
    known: MergeFacts | undefined;
    snapshotOf: (now: MergeFacts, yours?: YourVerdict) => MergeSnapshot;
  } {
    const known = poller.cachedRead(pull, MERGE_FACTS)?.value;
    const held = known && this.#options.headContainsBase(id, known);
    const same = ({ pullRequest }: MergeFacts) =>
      pullRequest.head === known?.pullRequest.head &&
      pullRequest.baseTip === known.pullRequest.baseTip;
    return {
      known,
      snapshotOf: (now, yours) =>
        mergeSnapshot(now, {
          headOnScreen: head,
          preferredMethod: method ?? undefined,
          yours,
          headContainsBase: same(now) ? held : this.#options.headContainsBase(id, now),
        }),
    };
  }

  /**
   * `sent` went nowhere, for `refusal`: where that's that the pull request sits elsewhere, or takes
   * other layers with it, than was confirmed, Lo lists its repository's again and works it out anew.
   */
  #refusedFor({ poller, pull }: Sent, { refusal }: MergeRefusal): void {
    if (!ELSEWHERE.has(refusal)) return;
    poller.listAgain(pull.repo);
    this.#options.placing.moved(pull);
  }

  /** Tells who sent `sent` how GitHub answered it, or that the answer is lost. */
  #tell(sent: Sent, answer: AutoAnswer): void {
    try {
      sent.heard?.(answer);
    } catch (error) {
      this.#options.log(`${sent.pull.toString()}: ${describe(error)}`);
    }
  }

  /** Whether `sent`'s write has ended, as far as Lo knows. */
  #ended(sent: Sent): boolean {
    if (sent.own) return !onItsWay(sent.own);
    return this.#options.jobs.job(sent.pull)?.state.kind === 'done';
  }

  /** The run of a chain's merge from its bottom layer, `sent`, as the plan's `together` says. */
  #chainRun(
    sent: Sent,
    together: Extract<Together, { kind: 'chain' }>,
    was?: Extract<Progress, { kind: 'chain' }>,
  ): ChainRun {
    const { poller, pull } = sent;
    return new ChainRun({
      repo: pull.repo,
      login: sent.plan.login,
      number: pull.number,
      together,
      method: sent.plan.method,
      retarget: (repo, step, stops) => {
        // Switched while it waited, it sends nothing more.
        if (this.#options.begin && !sent.chain?.over) {
          return Promise.reject(new GithubError({ kind: 'notSent', message: ACCOUNT_CHANGED }));
        }
        // Taken back, it waits no longer for its turn.
        const signal = AbortSignal.any([stops, sent.takenBack.signal]);
        return poller.runConversionStep(repo, step, signal, () => this.#stillGoes(sent));
      },
      look: async (signal): Promise<Looked> => {
        const check = await poller.readOnce(
          (client) => pullRequestCheck(client, pull.repo.owner, pull.repo.name, pull.number),
          signal,
          'foreground',
        );
        if (check.state === 'MERGED') return 'merged';
        if (check.state === 'CLOSED') return 'closed';
        return check.mergeQueueEntry ? 'queued' : 'open';
      },
      based: async (pr, signal) => {
        const path = PullRef.of(pull.repo, pr).restPath();
        const read = await poller.readOnce(
          (client) => client.get(path, readPullSummary),
          signal,
          'foreground',
        );
        return { base: read.base.ref, open: read.state === 'open' };
      },
      was,
      changed: () => {
        this.#chainSends(sent);
        if (this.#sent.get(pull.key) === sent) this.#publish(sent);
      },
      ended: () => {
        this.#chainSends(sent);
        sent.chain?.turn?.give();
        if (sent.chain) sent.chain.turn = undefined;
        // One that stopped before its merge went has no job to give the pull request's turn back.
        if (!this.#options.jobs.job(pull)) {
          sent.turn?.give();
          sent.turn = undefined;
        }
        this.#endWait();
      },
      log: this.#options.log,
      every: this.#options.chainEvery,
    });
  }

  /**
   * Keeps the account `sent`'s chain goes as from being switched while it sends, but not while it
   * waits for the merge to land, which can take hours: a move that comes due once it was switched
   * isn't sent, and the run says why.
   */
  #chainSends(sent: Sent): void {
    const { chain, plan, pull } = sent;
    if (!chain) return;
    if (!chain.run.sending) {
      chain.over?.();
      chain.over = undefined;
    } else if (!chain.over) {
      try {
        chain.over = this.#options.begin?.(plan.login, pull.repo);
      } catch (error) {
        this.#options.log(`${pull.toString()}: ${describe(error)}`);
      }
    }
  }

  /** A job changed: says so to the window, remembers the method once GitHub took it, and ends it. */
  #heard(pull: PullRef, done: boolean): void {
    const sent = this.#sent.get(pull.key);
    // A write Lo follows itself isn't the jobs'.
    if (!sent || sent.own) return;
    const job = this.#options.jobs.job(pull);
    if (!job) return;
    this.#rememberIfTaken(sent, job);
    if (sent.stack) {
      if (sent.stack.takenAt === undefined && job.uuid !== undefined) {
        sent.stack.takenAt = this.#now();
      }
      this.#readStack(sent);
    }
    if (done && sent.chain) {
      const { run } = sent.chain;
      const ended = endedWith(job);
      switch (ended?.kind) {
        case 'merged':
          run.merged();
          break;
        case 'enqueued':
          run.enqueued();
          break;
        case 'unknown':
          run.unsure();
          break;
        case 'refused':
        case 'failed':
        case 'alreadyRunning':
        case undefined:
          run.failed();
          break;
        default:
          ended satisfies never;
          run.failed();
      }
    }
    if (done) {
      const ended = endedWith(job);
      if (ended?.kind === 'refused' && isRefusal(ended.why)) this.#refusedFor(sent, ended.why);
      sent.endedAt = this.#now();
      sent.shows = undefined;
      if (ended?.kind === 'unknown') {
        // It may have merged, or still be merging: the turn stays until a read settles it.
        sent.looking = sent.earlier === true;
        this.#settle(sent);
      } else {
        sent.lacking = [];
        sent.turn?.give();
        sent.turn = undefined;
      }
    }
    this.#publish(sent);
  }

  /** Remembers the plan's method for the repository once GitHub took the merge with it. */
  #rememberIfTaken(sent: Sent, job: Job): void {
    const { plan } = sent;
    if (sent.remembered || plan.method === null) return;
    if (plan.kind !== 'merge' && plan.kind !== 'override') return;
    // Another merge GitHub was already running took its own method, not this one.
    if (job.running !== undefined) return;
    const taken =
      (job.state.kind === 'pending' && job.uuid !== undefined) ||
      (job.state.kind === 'done' && job.state.outcome.kind === 'merged');
    if (!taken) return;
    sent.remembered = true;
    this.#options.remember(sent.pull.repo, plan.method);
  }

  /**
   * Settles a merge Lo can't tell the end of by reading the pull request again: merged, or in the
   * queue, ends it so; still open, it says so, and stays unknown. It's read as the account that sent
   * it, whether or not that account's tabs still show it, as they don't once their repository's
   * account is switched: until a read settles it, no other merge write to it may go. A read that
   * fails is tried again after a wait, unless that account was signed out, or GitHub doesn't show it
   * the pull request any more. Then no read of its can settle it, so Lo asks no more, says why it
   * can't tell, and lets other merge writes to it go, as the accounts that can see it: at once where
   * that account was removed.
   */
  #settle(sent: Sent): void {
    const { poller, pull } = sent;
    sent.unwatch?.();
    if (sent.removed) {
      sent.unwatch = undefined;
      sent.looking = false;
      sent.lacking = [];
      sent.turn?.give();
      sent.turn = undefined;
      sent.chain?.run.stop();
      if (sent.dismissed) this.#forget(sent);
      else this.#publish(sent);
      return;
    }
    const given = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = () => {
      given.abort();
      clearTimeout(timer);
      sent.lacking = [];
      sent.turn?.give();
      sent.turn = undefined;
    };
    const giveUp = (error: GithubError) => {
      over();
      if (sent.dismissed) {
        this.#forget(sent);
        return;
      }
      sent.unread = error;
      sent.looking = false;
      this.#publish(sent);
    };
    const take = (facts: MergeFacts) => {
      // A read made after the merge ended settles it: the pull request may be merged again.
      over();
      const unread = sent.unread !== undefined;
      sent.unread = undefined;
      sent.looking = false;
      const shown = facts.pullRequest;
      // What GitHub has of auto-merge settles a write to it, whichever way it went.
      const has = shown.autoMerge ? 'autoMergeOn' : 'autoMergeOff';
      const still = changesAuto(sent.plan.kind) ? has : 'open';
      const shows = shown.state === 'MERGED' ? 'merged' : shown.inQueue ? 'enqueued' : still;
      if (sent.dismissed) {
        this.#forget(sent);
        return;
      }
      if (shows === sent.shows && !unread) return;
      sent.shows = shows;
      if (shows !== 'open') {
        sent.unwatch?.();
        sent.unwatch = undefined;
      }
      if (shows === 'merged') sent.chain?.run.merged();
      else if (shows === 'enqueued') sent.chain?.run.enqueued();
      this.#publish(sent);
    };
    // The read a tab keeps says so too, and, of one still open, whatever becomes of it later.
    let mark = poller.readAfresh(pull, MERGE_FACTS);
    const look = () => {
      if (this.#sent.get(pull.key) !== sent) return;
      const since = mark && poller.readSince(pull, MERGE_FACTS, mark);
      if (!since || since.kind === 'stale') {
        // Not kept, or let go, as when its tab closed: the read kept now, as when the tab opens
        // again, runs again from here.
        mark = poller.readAfresh(pull, MERGE_FACTS);
        return;
      }
      if (since.kind === 'read') take(since.read.value);
    };
    const stop = poller.onEvent((event: PollEvent) => {
      if (event.kind !== 'read' && event.kind !== 'confirmed') return;
      if (event.pull.equals(pull) && event.name === MERGE_FACTS.name) look();
    });
    let refusals = 0;
    const ask = async (tries: number) => {
      const held = readsHeldUntil(poller);
      if (held === undefined) {
        try {
          const facts = await poller.mergeFactsOnce(pull, undefined, given.signal);
          if (given.signal.aborted) return;
          if (mergeFactsComplete(facts)) {
            take(facts);
            return;
          }
          refusals = 0;
        } catch (error) {
          if (given.signal.aborted) return;
          this.#options.log(`${pull.toString()}: ${describe(error)}`);
          const refuses =
            error instanceof GithubError && (error.isUnauthorized() || error.refusesAccess());
          refusals = refuses ? refusals + 1 : 0;
          if (refuses && refusals >= REFUSALS) {
            giveUp(error);
            return;
          }
        }
      }
      // Not read yet, it says so: the next one may take a while.
      if (sent.looking) {
        sent.looking = false;
        this.#publish(sent);
      }
      const wait = Math.max(backoff(tries + 1), held === undefined ? 0 : held - this.#now());
      timer = setTimeout(() => void ask(tries + 1), wait);
    };
    sent.unwatch = () => {
      given.abort();
      clearTimeout(timer);
      stop();
    };
    void ask(0);
  }

  #byKey(key: string): Sent | undefined {
    return [...this.#sent.values()].find((sent) => sent.plan.key === key);
  }

  /** How `sent` stands, as the window hears it, or nothing while there's nothing to say of it. */
  #viewOf(sent: Sent): JobView | undefined {
    const view = this.#standing(sent);
    if (!view || !this.#isStoppable(sent, view.state)) return view;
    return { ...view, stoppable: true, ...(sent.delayed && { delayed: true }) };
  }

  #standing(sent: Sent): JobView | undefined {
    if (sent.looking || sent.chain?.run.looking) return undefined;
    const job = sent.own ? undefined : this.#options.jobs.job(sent.pull);
    const { plan } = sent;
    const { unsent } = sent;
    const never: JobState | undefined =
      unsent === undefined ? undefined : { kind: 'notSent', why: unsent };
    // Nothing went, nor what would have gone with it.
    if (never && !job) {
      const { approval } = sent;
      return { ...jobOf(plan, false), state: never, together: null, ...(approval && { approval }) };
    }
    if (!sent.own && !job) {
      // A chain's bottom layer moving onto the root, before its merge is sent.
      const progress = sent.chain?.run.view();
      if (progress?.kind !== 'chain') return undefined;
      const stopped = progress.phase === 'stopped';
      return {
        ...jobOf(plan, false),
        state: stopped
          ? { kind: 'refused', refusal: own('notMoved', progress.text ?? RETURNED) }
          : { kind: 'sending' },
        together: progress,
      };
    }
    const was = never ?? sent.own ?? (job && stateOf(job, askerOf(plan)));
    if (!was) return undefined;
    let state: JobState = was;
    if (state.kind === 'unknown' && sent.unread) {
      // Why it can't be read any more says more than that its answer didn't come.
      state = { ...state, text: explained(sent.unread, askerOf(plan)) || state.text };
    }
    const { shows } = sent;
    if (
      state.kind === 'unknown' &&
      changesAuto(plan.kind) &&
      shows !== undefined &&
      shows !== 'open'
    ) {
      state = settledOwn(plan, shows);
    } else if (state.kind === 'unknown' && shows !== undefined) {
      switch (shows) {
        case 'merged':
        case 'enqueued':
        case 'autoMergeOn':
        case 'autoMergeOff':
          state = { kind: shows };
          break;
        case 'open':
          state = { ...state, shows: 'open' };
          break;
        default:
          shows satisfies never;
      }
    }
    if (state.kind === 'unknown' && sent.removed) {
      state = { kind: 'unknown', why: 'removed', text: REMOVED, askAgain: false, shows: null };
    }
    return {
      ...jobOf(plan, job?.running !== undefined || plan.approval?.alone === true),
      state,
      together: job
        ? this.#progressOf(sent, job)
        : (sent.chain?.run.view() ?? sent.progress ?? null),
      ...(sent.watch === true && { watch: true as const }),
      ...(sent.earlier === true && { earlier: true as const }),
      ...(sent.approval && { approval: sent.approval }),
    };
  }

  /** How what `sent`'s merge takes with it goes: its stack's layers, or its chain's moves. */
  #progressOf(sent: Sent, job: Job): Progress | null {
    if (sent.chain) return sent.chain.run.view();
    const { together } = sent.plan;
    if (!sent.stack || together?.kind !== 'stack') return null;
    const ended = endedWith(job);
    const { states } = sent.stack;
    return {
      kind: 'stack',
      layers: [
        ...together.below.map((layer) => ({
          number: layer.number,
          title: layer.title,
          state: states.get(layer.number) ?? null,
        })),
        { number: sent.plan.number, title: '', state: states.get(sent.plan.number) ?? null },
      ],
      above: [...together.above],
      takenAt: sent.stack.takenAt ?? null,
      landed: ended?.kind === 'failed' ? (ended.landed ?? null) : [],
    };
  }

  /**
   * Reads GitHub's stack holding `sent`'s pull request, for how far its merge got, and says so:
   * once at a time, and once more after, when the merge changed meanwhile.
   */
  #readStack(sent: Sent): void {
    const read = sent.stack;
    if (!read) return;
    if (read.reading) {
      read.again = true;
      return;
    }
    read.reading = true;
    read.again = false;
    const { poller, pull } = sent;
    poller
      .readOnce((client) => stackHolding(client, pull.repo, pull.number), undefined, 'foreground')
      .then((stack) => {
        for (const layer of stack?.pull_requests ?? []) {
          const state: LayerState =
            layer.merged_at !== undefined ? 'merged' : layer.state === 'open' ? 'open' : 'closed';
          read.states.set(layer.number, state);
        }
      })
      .catch((error: unknown) => this.#options.log(`${pull.toString()}: ${describe(error)}`))
      .finally(() => {
        read.reading = false;
        if (this.#sent.get(pull.key) !== sent) return;
        this.#publish(sent);
        if (read.again && !this.#stopped) this.#readStack(sent);
      });
  }

  /** Whether `sent` waits its turn to go still, or is held. */
  #waits(sent: Sent): boolean {
    if (sent.gone || sent.earlier || sent.watch || sent.chain?.run.over) return false;
    if (sent.own) return onItsWay(sent.own);
    const job = this.#options.jobs.job(sent.pull);
    return job ? job.state.kind === 'sending' : sent.chain !== undefined;
  }

  /**
   * Keeps what a Lo started again needs of `sent`, as it stands now: how the layers that go with it
   * stand, the UUID GitHub gave it, and why it didn't go, where no window hears it. Nothing more once
   * one has how it ended, a chain's layers among it, or, for one from before Lo last quit, that
   * GitHub still can't say.
   */
  #keepUp(sent: Sent, { state, together }: Pick<JobView, 'state' | 'together'>): void {
    if (sent.watch || this.#stopped) return;
    const { key } = sent.plan;
    const { pressed } = this.#options;
    if (together && JSON.stringify(together) !== JSON.stringify(sent.progress)) {
      sent.progress = together;
      this.#record(() => pressed.progress(key, together));
    }
    // A merge that landed with no window open is no news, but the layers it left are.
    let news = sent.earlier === true;
    switch (state.kind) {
      case 'checking':
      case 'sending':
        return;
      case 'notSent':
        if (!this.#told()) this.#record(() => pressed.unsent(key));
        news = true;
        break;
      case 'pending': {
        const uuid = this.#options.jobs.job(sent.pull)?.uuid;
        if (uuid === undefined || uuid === sent.uuid) return;
        sent.uuid = uuid;
        this.#record(() => pressed.taken(key, uuid));
        return;
      }
      case 'refused':
        if (!this.#told()) this.#record(() => pressed.refused(key, state.refusal));
        news = true;
        break;
      case 'unknown':
        // Not until a read answered, or none can.
        if (!sent.earlier || (state.shows === null && !sent.unread)) return;
        break;
      case 'merged':
      case 'enqueued':
        if (sent.chain && !sent.chain.run.over) return;
        if (together?.kind === 'chain') news ||= together.phase === 'stopped';
        break;
      case 'autoMergeOn':
      case 'autoMergeOff':
        break;
      default:
        state satisfies never;
    }
    if (!news || this.#told()) this.#record(() => pressed.drop(key));
  }

  #publish(sent: Sent): void {
    const view = this.#viewOf(sent);
    if (view) {
      this.#keepUp(sent, view);
      try {
        this.#options.publish(view);
      } catch (error) {
        this.#options.log(`sending a merge: ${describe(error)}`);
      }
    }
    this.#endWait();
  }
}

/**
 * The account `view` acts as, or why it can't merge: nothing to say where the command isn't offered,
 * for no pull request, or where the control is busy while the tab works out its account.
 */
function actingOf(view: PullTabInfo | undefined): { login: string } | string {
  if (!view) return '';
  if (view.run) return 'Show a single layer first';
  if (view.acting === undefined) return '';
  if (view.acting.kind === 'anonymous') return 'Sign in to merge';
  return { login: view.acting.login };
}

/** Why a merge write waits, for one to the pull request `number`. */
function busyWith(number: number): Refusal {
  return own('busy', `#${number} is still merging`);
}

function refused(refusal: Refusal): Extract<Confirmed, { kind: 'refused' }> {
  return { kind: 'refused', refusal };
}

/** Its tab is closed: nothing is left to show why on. */
function closed(): Refusal {
  return own('closed', 'Its tab closed first.');
}

/** A newer push than the one on screen: "Show r6" shows it. */
function newerPush(from: string, to: string): Refusal {
  const valid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
  return own('newerPush', 'This revision is out of date.', {
    newer: valid.test(from) ? { from, to: valid.test(to) ? to : null } : null,
  });
}

/** What a job's view says of the merge `plan` asked for, whatever its state. */
function jobOf(plan: SentPlan, already: boolean): Omit<JobView, 'state' | 'together'> {
  return {
    key: plan.key,
    owner: plan.owner,
    repo: plan.repo,
    number: plan.number,
    login: plan.login,
    kind: plan.kind,
    method: plan.method,
    base: plan.base,
    head: plan.head,
    already,
  };
}

/**
 * What the merge GitHub is asked for: straight in with the method, or past the rules, or into the
 * merge queue; for a GitHub stack's layer, with the layers below, at the heads the confirmation
 * named.
 */
function requestOf(plan: MergePlan, into: Into): MergeRequest | MergeRefusal {
  const request = mergeOf(plan, into);
  const { together } = plan;
  if (isRefusal(request) || together?.kind !== 'stack') return request;
  const layered = withLayersBelow(
    request,
    together.below.map((layer) => ({ pr: layer.number, head: layer.head })),
  );
  // An override can't have layers below, and Lo plans none with them.
  if (isRefusal(layered) && layered.refusal === 'adminOverrideLayers') {
    return { refusal: 'other', message: 'Only a GitHub stack’s bottom layer can bypass rules' };
  }
  return layered;
}

/** What's left of `plan` once it's taken back with its approval gone: that alone. */
function onlyApproval(plan: SentPlan): SentPlan {
  return { ...plan, ...(plan.approval && { approval: { ...plan.approval, alone: true } }) };
}

/** The merge of `plan`'s pull request alone. */
function mergeOf(plan: MergePlan, into: Into): MergeRequest | MergeRefusal {
  if (plan.kind === 'enqueue') return queueMerge(plan.head, into);
  const request =
    plan.kind === 'override'
      ? adminOverride(plan.head, into, plan.method ?? 'MERGE')
      : directMerge(plan.head, into, plan.method ?? 'MERGE');
  if (isRefusal(request)) return request;
  // Only what the reader typed: an empty field leaves GitHub's own.
  // A stack's layers keep their own commits' words.
  const stack = plan.together?.kind === 'stack';
  if (plan.method === 'SQUASH' && !stack && (plan.title !== '' || plan.message !== '')) {
    return withCommit(
      request,
      plan.title === '' ? undefined : plan.title,
      plan.message === '' ? undefined : plan.message,
    );
  }
  return request;
}

/**
 * The pull requests whose turns a merge from `plan` holds while GitHub runs it: a stack's layers
 * with it. The layers on a chain's bottom one take theirs apart, which its run holds until it has
 * moved them.
 */
function sentNames(plan: Pick<SentPlan, 'number' | 'together'>): number[] {
  return plan.together?.kind === 'stack' ? namesOf(plan.number, plan.together) : [plan.number];
}

/** How pull request `number`'s merge of `kind` goes from `place`, or why it doesn't. */
function goesFrom(kind: PlanKind, number: number, place: Place): Goes {
  const { where, taking, onto } = place;
  if (couldntRead(place, goesAlone(kind))) return { kind: 'unread' };
  const reading = stillReading(place, goesAlone(kind));
  if (goesAlone(kind)) {
    const why = aloneOrBottom(where, number, kind === 'override');
    return why === undefined
      ? { kind: 'goes', onto: (facts) => facts, together: null }
      : { kind: 'where', why, reading };
  }
  if (taking.kind === 'convert') return { kind: 'where', why: convertFirst(), reading: false };
  if (taking.kind === 'refused') return { kind: 'where', why: taking.why, reading };
  if (typeof onto !== 'function') return { kind: 'unread' };
  return { kind: 'goes', onto, together: togetherOf(taking) };
}

/**
 * `plan`, of approve and ship, as the panel has it while Lo still reads what else it takes, and with
 * `commits` whether that's whose commits those are.
 */
function shownOf(plan: MergePlan, commits: CommitsKnown): Shown | undefined {
  const { login, kind, method, base, head, named, together, approval } = plan;
  // It approves first, so it goes by the rules.
  if (kind === 'override') return undefined;
  return { login, kind, method, base, head, named, together, approval, commits };
}

/** Why a write to a pull request waits: how its last write of `plan`'s kind ended isn't known. */
function unsure(plan: Pick<SentPlan, 'kind'>): string {
  return isAuto(plan.kind) || plan.kind === 'autoMergeOff'
    ? 'Auto-merge not confirmed'
    : 'Merge not confirmed';
}

/** How a plan goes: as what write, and with which method, where Lo can tell. */
interface Way {
  readonly kind: PlanKind;
  readonly method: Method | null;
  /** What it approves first, but whether your summary goes with that. */
  readonly approval?: Omit<Approval, 'summary'>;
}

/**
 * How approve and ship goes from `plan`, merging with the method `chosen` where one can be: nothing
 * where it has nothing to approve, or stops there.
 */
function shipWay({ approval, approved, follows }: Plan, chosen: Method | null): Way | undefined {
  const then = approves(approval) ? followsOf(follows, approved) : undefined;
  if (!then) return undefined;
  const { kind, method, already } = then;
  return {
    kind,
    method: already || intoQueue(kind) ? method : allowedOf(approved, chosen),
    approval: {
      again: approval.kind === 'reapproveDismissed',
      comments: approval.kind === 'submitPending' ? approval.comments : null,
      alone: already,
    },
  };
}

/** The method `chosen`, if the repository allows it, else the one Lo picks. */
function allowedOf(snapshot: MergeSnapshot, chosen: Method | null): Method | null {
  const methods = methodList(allowedMethods(snapshot));
  return chosen !== null && methods.includes(chosen) ? chosen : (pickedMethod(snapshot) ?? null);
}

/**
 * How what's `asked` of the panel goes from `snapshot`, with the method `chosen` where one can be: a
 * merge, straight in or into the queue; auto-merge, straight in or into the queue once ready; or a
 * merge past the rules, which a GitHub stack's layer above its bottom one can't (`aboveBottom`).
 * Nothing where it doesn't.
 */
function wayOf(
  snapshot: MergeSnapshot,
  asked: Exclude<Asked, 'ship'>,
  chosen: Method | null,
  aboveBottom: boolean,
): Way | undefined {
  // A queue's settings choose its method, which GitHub reports as a merge commit whatever was asked.
  const queues = snapshot.queue.method ?? null;
  switch (asked) {
    case 'merge': {
      const action = mergeAction(snapshot);
      if (action.kind === 'enqueue') return { kind: 'enqueue', method: action.method ?? null };
      if (action.kind !== 'merge') return undefined;
      const allowed = chosen !== null && action.methods.includes(chosen);
      return { kind: 'merge', method: allowed ? chosen : action.method };
    }
    case 'autoMerge':
      if (autoActionOf(snapshot).kind !== 'on') return undefined;
      return snapshot.queue.required
        ? { kind: 'whenReady', method: queues }
        : { kind: 'autoMerge', method: allowedOf(snapshot, chosen) };
    case 'override':
      if (overrideActionOf(snapshot, aboveBottom).kind !== 'override') return undefined;
      return { kind: 'override', method: allowedOf(snapshot, chosen) };
    default:
      asked satisfies never;
      throw new Error(`a way to merge Lo doesn’t know: ${String(asked)}`);
  }
}

/**
 * The squash commit's text a merge of `plan` goes with, as the reader `typed` it: only a squash straight
 * in takes one, and an empty field leaves GitHub's own.
 */
function commitOf(
  { kind, method }: Pick<MergePlan, 'kind' | 'method'>,
  typed: Omit<Choice, 'method'>,
): Omit<Choice, 'method'> {
  const squash = !isAuto(kind) && kind !== 'enqueue' && method === 'SQUASH';
  return {
    title: squash ? typed.title.trim() : '',
    message: squash ? typed.message.trim() : '',
  };
}

/** The method `plan` goes with as the reader chose: a queue's settings choose its own. */
function methodOf({ kind, method, approval }: MergePlan, choice: Choice): Method | null {
  return intoQueue(kind) || approval?.alone ? method : (choice.method ?? method);
}

/** What `promise` gives, unless `signal` gives up first: then its reason, at once. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const given = () =>
      reject(signal.reason instanceof Error ? signal.reason : new Error('Given up.'));
    signal.addEventListener('abort', given, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', given);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', given);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** The next read of `pull`'s merge facts, or why there's none within `wait` milliseconds. */
function nextRead(
  poller: Pick<Poller, 'onEvent'>,
  pull: PullRef,
  wait: number,
  signal: AbortSignal,
): Promise<'read' | 'failed' | 'late'> {
  return new Promise((resolve) => {
    if (wait <= 0 || signal.aborted) {
      resolve('late');
      return;
    }
    const done = (how: 'read' | 'failed' | 'late') => {
      clearTimeout(timer);
      stop();
      signal.removeEventListener('abort', given);
      resolve(how);
    };
    const given = () => done('late');
    signal.addEventListener('abort', given);
    const timer = setTimeout(() => done('late'), wait);
    const stop = poller.onEvent((event: PollEvent) => {
      if (event.kind !== 'read' && event.kind !== 'confirmed' && event.kind !== 'readFailed') {
        return;
      }
      if (!event.pull.equals(pull) || event.name !== MERGE_FACTS.name) return;
      done(event.kind === 'readFailed' ? 'failed' : 'read');
    });
  });
}
