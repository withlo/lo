// Merging, in main: `⌘⏎` in the merge panel plans the merge from what GitHub said last, and the plan
// is kept under a key for the reader to confirm; the window confirms the key and never sends the
// merge itself. A plan runs once. As it's confirmed, main checks it again, from what it has read,
// asking GitHub nothing: the view still acts as the plan's account, signed in; what the confirmation
// named is what GitHub said last, the head on screen, the base branch, the method and the layers that
// merge with it, or it asks again with a new plan; nothing else merges it; no conversion to a GitHub
// stack runs on its path; and GitHub can be reached and isn't holding writes. What changed on GitHub
// since is GitHub's to refuse, a moved head and rules that aren't met, or the merge's own turn's,
// which reads the stack and the base branch right before it sends (`mergeAsync`).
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
// `a` plans auto-merge, and `⌥⏎` a merge past the base branch's rules, the same way, and each is
// checked the same way as it's confirmed, a merge past the rules only with the pull request's number
// typed. That merge goes through the jobs as any merge does, but GitHub checks no rule of it, so it
// reads the rules in its own turn too, and goes only while it bypasses what the confirmation named;
// where they changed, Lo asks again. Auto-merge is one request, sent in the pull request's turn with
// the head on screen, which GitHub turns on only while it's the head. When GitHub won't turn it on
// because nothing blocks the merge now, Lo reads the pull request again and offers the merge in its
// place, for the reader to confirm. With auto-merge on, `a` turns it off at once, in the turn too.
// An answer to either that Lo can't read is settled by reading the pull request, as a merge's is.
//
// Approve and ship (`./ship.ts`) weighs its press as a merge's press is weighed, asks what its
// merge takes with it the same way, and sends the step after its approval here too, in the turns it
// took at the press; the auto-merge watch (`./watch.ts`) turns auto-merge off the same way, each
// hearing GitHub's answer to auto-merge's write.

import {
  adminOverride,
  describeMergeRefusal,
  directMerge,
  GithubError,
  isFullSha,
  isRefusal,
  MERGE_FACTS,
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
  type Into,
  type Job,
  type MergeFacts,
  type MergeJobs,
  type MergeChecks,
  type MergePoller as JobsPoller,
  type MergeRefusal,
  type MergeRequest,
  type MergeSendOptions,
  type Outcome,
  type PollEvent,
  type Poller,
  type ReadKind,
  type ReadPriority,
  type RepoRef,
} from '@lo/github';
import {
  allowedMethods,
  checksCutShort,
  mergeAction,
  mergeSnapshot,
  methodList,
  pickedMethod,
  type MergeSnapshot,
} from '@lo/review';

import { githubCause } from '../../../ipc/cause.ts';
import { ACCOUNT_CHANGED } from '../../accounts/service.ts';
import type { Converting, Forest } from '../../stacks/service.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type {
  Asked,
  AutoAction,
  Confirmed,
  JobState,
  JobView,
  LayerState,
  MergePlan,
  Method,
  Named,
  Off,
  OverrideAction,
  PlanKind,
  Planned,
  Progress,
  Refusal,
  Together,
  WriteKind,
} from '../contract.ts';
import { REFUSALS, type MergeTurn, type MergeWrites } from '../service.ts';
import { aboveStackBottom, aloneOrBottom, autoActionOf, overrideActionOf } from './auto.ts';
import { clock, explained, rawOf, type Asker } from './causes.ts';
import { ChainRun, type Looked } from './chains.ts';
import type { Place, Placing, PlacingPoller } from './placing.ts';
import type { PressedMerge, PressedStore, SentPlan } from './pressed.ts';
import { bypassedOf, namedOf } from './status.ts';
import { convertFirst, namesOf, togetherChanged, togetherOf, type Taking } from './together.ts';
import type { MergeTurns } from './turns.ts';

/** The refusals of a merge that say it sits elsewhere, or takes other layers with it, than Lo had. */
const ELSEWHERE: ReadonlySet<MergeRefusal['refusal']> = new Set([
  'baseChanged',
  'onAnother',
  'unnamedLayers',
  'layerMoved',
  'stackChanged',
]);

/** How many times a press is weighed, when reads land while Lo asks where it sits: 3. */
export const LOOKS = 3;

/** What merging uses of an account's poller. */
export interface MergingPoller
  extends
    Omit<JobsPoller, 'readOnce' | 'login'>,
    PlacingPoller,
    Pick<
      Poller,
      | 'mergeFacts'
      | 'readAfresh'
      | 'readSince'
      | 'readMergeFactsAgain'
      | 'mergeFactsOnce'
      | 'onEvent'
      | 'status'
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
    priority?: ReadPriority,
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
  readonly placing: Pick<Placing, 'of' | 'again'>;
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
  /** The app's merge jobs. */
  readonly jobs: Jobs;
  /** The merges confirmed whose end the window hasn't heard, for a Lo started again. */
  readonly pressed: Pick<
    PressedStore,
    'list' | 'keep' | 'unsent' | 'taken' | 'refused' | 'progress' | 'drop'
  >;
  /** Sends a merge to the window, each time it changes. */
  readonly publish: (job: JobView) => void;
  /** Whether a window is open, which hears what's published. */
  readonly listening: () => boolean;
  readonly log: (line: string) => void;
  /** The time, in milliseconds since the Unix epoch. */
  readonly now?: () => number;
  /** A new plan's key. */
  readonly newKey?: () => string;
  /** How long a read at the press may take before Lo gives up on it, in milliseconds: 20 s. */
  readonly readWait?: number;
  /** How often a chain's merge reads its bottom layer while it waits for it to merge: a minute. */
  readonly chainEvery?: number;
}

/**
 * What the reader chose in the panel: the method, and a squash's title and message as typed; and
 * what they asked for, a merge unless it says.
 */
export interface Choice {
  readonly method: Method | null;
  readonly title: string;
  readonly message: string;
  readonly asked?: Asked | undefined;
}

/** A plan kept for the reader to confirm. */
interface Kept {
  readonly plan: MergePlan;
  readonly pull: PullRef;
}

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
   * itself; nothing for a merge.
   */
  own: JobState | undefined;
  /**
   * For a merge Lo can't tell the end of: what GitHub has shown of the pull request since; for
   * auto-merge, whether it's on.
   */
  shows: 'merged' | 'enqueued' | 'open' | 'autoMergeOn' | 'autoMergeOff' | undefined;
  /** Stops listening for the reads that settle it. */
  unwatch: (() => void) | undefined;
  /** Why GitHub refused the reads that would settle it, once Lo gave up on them. */
  unread: GithubError | undefined;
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
  /** The pull request's node ID, where the poller may not have it: it has that of one in a tab. */
  readonly pullRequestId?: string;
}

/** What the auto-merge watch decided to turn auto-merge off on: what it read, and whose node ID. */
export interface WatchRead {
  readonly facts: MergeFacts;
  readonly pullRequestId: string;
}

/**
 * What a merge takes with it, from where its pull request sits, and what decides it once it goes
 * so, as {@link Merging.goesAs} says; or why Lo doesn't merge it so: `unknown` when Lo
 * can't tell yet where it sits, which a read again may settle.
 */
export type Goes =
  | {
      readonly kind: 'goes';
      readonly onto: (facts: MergeFacts) => MergeFacts;
      readonly together: Together | null;
    }
  | {
      readonly kind: 'where';
      readonly why: string;
      readonly unknown: boolean;
      readonly details?: string | undefined;
    }
  | { readonly kind: 'unread'; readonly why: string; readonly details?: string | undefined };

/** A press's plan, and how a read that lands meanwhile plans: nothing when it plans none. */
export interface PressPlan<P> {
  readonly kind: 'plan';
  readonly plan: P;
  readonly again: (facts: MergeFacts) => P | undefined;
}

/** What {@link Merging.weigh} weighs a press with. */
export interface Press<P> {
  /** The view it was pressed in. */
  readonly id: string;
  readonly pull: PullRef;
  /** The plan `facts` give in `view`, with where the pull request sits; or why not. */
  readonly plan: (
    facts: MergeFacts,
    view: PullTabInfo,
  ) => Promise<PressPlan<P> | { readonly kind: 'refused'; readonly refusal: Refusal }>;
  /** Whether `now` goes as `was` does, as its confirmation names it. */
  readonly same: (was: P, now: P) => boolean;
}

/**
 * How {@link Merging.weigh} weighed a press: its plan, from `facts`, the newest read; refused; the
 * tab closed; GitHub couldn't be read again; someone pushed `to`, past `from`, the head on screen;
 * or what GitHub says kept changing while Lo checked it.
 */
export type Weighed<P> =
  | { readonly kind: 'plan'; readonly plan: P; readonly facts: MergeFacts }
  | { readonly kind: 'refused'; readonly refusal: Refusal }
  | { readonly kind: 'closed' }
  | { readonly kind: 'unread'; readonly why: string }
  | { readonly kind: 'moved'; readonly from: string; readonly to: string }
  | { readonly kind: 'changing' };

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
    // The control reads "Turn on auto-merge…" again: no reason to give.
    if (shows === 'autoMergeOff') return { kind: 'refused', refusal: own('off', '') };
    return { kind: shows };
  }
  if (shows === 'enqueued') {
    return {
      kind: 'refused',
      refusal: own('queued', `#${plan.number} is already in the merge queue.`),
    };
  }
  // GitHub didn't say why it's still on.
  if (shows === 'autoMergeOn') return { kind: 'refused', refusal: own('on', '') };
  return { kind: 'autoMergeOff' };
}

/**
 * GitHub's refusal to turn auto-merge on or off for a pull request of `repo`, written owner/repo,
 * or Lo's before asking it, in the core's sentences.
 */
function autoRefusalOf(refusal: MergeRefusal, head: string, repo: string): Refusal {
  if (refusal.refusal === 'autoMergeNotAllowed') {
    return own(refusal.refusal, `${repo} doesn’t allow auto-merge.`);
  }
  return refusalOf(refusal, head);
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

/** Whether `kind` turns auto-merge on, straight in or into the queue once ready. */
function isAuto(kind: WriteKind): kind is 'autoMerge' | 'whenReady' {
  return kind === 'autoMerge' || kind === 'whenReady';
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

/** What the reader asked of the panel for a plan of `kind`. */
function askedOf(kind: PlanKind): Asked {
  if (isAuto(kind)) return 'autoMerge';
  return kind === 'override' ? 'override' : 'merge';
}

/** What a plan names that the reader confirmed: what changed, in words, or nothing. */
function changed(was: MergePlan, now: MergePlan): string | undefined {
  if (was.kind !== now.kind) {
    // Asked to wait, and nothing is in the way now: the merge itself is planned in its place.
    if (isAuto(was.kind) && !isAuto(now.kind)) return `#${now.number} can merge now.`;
    return now.kind === 'enqueue' || now.kind === 'whenReady'
      ? `${now.base} now has a merge queue.`
      : `${now.base} no longer has a merge queue.`;
  }
  if (was.base !== now.base) return `#${now.number}’s base branch is now ${now.base}.`;
  if (was.method !== now.method) return 'The merge method has changed.';
  if (was.head !== now.head) return 'The revision has changed.';
  // What the confirmation listed, as Lo read it then: anything new or gone asks again.
  if (!sameNamed(was.named, now.named)) {
    return now.kind === 'override' ? BYPASS_CHANGED : 'What auto-merge waits for has changed.';
  }
  return togetherChanged(was.together, now.together);
}

/** Whether what a confirmation listed, `was`, is all there is `now`, and nothing else. */
function sameNamed(was: Named | null, now: Named | null): boolean {
  return JSON.stringify(was) === JSON.stringify(now);
}

/**
 * Whether a read that landed while a press planned `planned` from `facts`, `latest`, calls for
 * another round: it's at another head than `head`, or plans what `same` doesn't take for the same
 * as the confirmation names it, or nothing. One that changes none of that, or none since, doesn't.
 */
export function anotherRound<P>(
  planned: Pick<PressPlan<P>, 'plan' | 'again'>,
  facts: MergeFacts,
  latest: MergeFacts,
  head: string,
  same: (was: P, now: P) => boolean,
): boolean {
  if (latest === facts) return false;
  if (latest.pullRequest.head !== head) return true;
  const newest = planned.again(latest);
  return newest === undefined || !same(planned.plan, newest);
}

export class Merging {
  readonly #options: MergingOptions;
  readonly #now: () => number;
  readonly #newKey: () => string;
  /** The plans kept for the reader to confirm, by key: a view's last one only. */
  readonly #kept = new Map<string, Kept>();
  /** The keys of plans confirmed, which never run again. */
  readonly #used = new Set<string>();
  /** The pull request each plan made is of, by its key. */
  readonly #planned = new Map<string, PullRef>();
  /** The merges Lo sent, by their pull request's key, until the reader forgets them. */
  readonly #sent = new Map<string, Sent>();
  /** The checks under way at a press, by their plan's key: cancelling one stops it. */
  readonly #checking = new Map<string, AbortController>();
  readonly #stopJobs: () => void;
  readonly #stopTurns: () => void;
  /** Gives up, as Lo quits, what waits its turn to go. */
  readonly #leaving = new AbortController();
  /** Whether the window asked for the merges Lo sent, as it does as it loads: it hears the rest. */
  #heardBy = false;
  /** Ends the wait for what's under way as Lo quits, once there is one. */
  #waited: (() => void) | undefined;
  #stopped = false;

  constructor(options: MergingOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#newKey = options.newKey ?? (() => crypto.randomUUID());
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
    for (const pressed of this.#options.pressed.list()) {
      this.#options
        .poller(pressed.plan.login)
        .then((poller) => this.#resume(pressed, poller))
        // The account is gone, or not yet back: it stays for a Lo that has it.
        .catch((error: unknown) =>
          this.#options.log(`#${pressed.plan.number}: ${describe(error)}`),
        );
    }
  }

  /**
   * Takes up `pressed`, with its account's `poller`: one GitHub took is followed by its UUID, and
   * one that may have reached it is looked for by reading the pull request, both in its turn; one
   * Lo knows never went, or that was refused, says so, with what landed or moved all the same.
   * Nothing is sent.
   */
  async #resume(
    { plan, unsent, uuid, refusal, together: was }: PressedMerge,
    poller: MergingPoller,
  ): Promise<void> {
    const pull = new PullRef(plan.owner, plan.repo, plan.number);
    // Another merge of it was confirmed meanwhile, which holds it.
    if (this.#stopped || this.#sent.has(pull.key)) return;
    const { together } = plan;
    const resumed: Sent = {
      plan,
      pull,
      poller,
      turn: undefined,
      lacking: [],
      remembered: false,
      own: undefined,
      shows: undefined,
      unwatch: undefined,
      unread: undefined,
      endedAt: undefined,
      dismissed: false,
      stack:
        together?.kind === 'stack'
          ? { states: new Map(), takenAt: undefined, reading: false, again: false }
          : undefined,
      chain: undefined,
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
      resumed.own = { kind: 'refused', refusal: refusal ?? own('quit', NEVER_SENT) };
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
   * Plans the merge view `id`'s panel offers now, from what GitHub said last, and keeps it for the
   * reader to confirm, in place of the view's last plan; or says why there's none.
   */
  async plan(id: string, choice: Choice): Promise<Planned> {
    // Never read: the window is closing.
    if (this.#stopped) return refuse('');
    const view = this.#options.view(id);
    const acting = actingOf(view);
    if (typeof acting === 'string') return refuse(acting);
    if (!view) return refuse('');
    const { login } = acting;
    let poller: MergingPoller;
    try {
      poller = await this.#options.poller(login);
    } catch (error) {
      // Lo's own words, as why the account can't read.
      return refuse(describe(error));
    }
    const off = offOf(poller);
    if (off) {
      const { text, cause } = offRefusal(off, login);
      return cause === undefined ? refuse(text) : { kind: 'refused', why: '', again: false, cause };
    }
    const pull = new PullRef(view.repository.owner, view.repository.name, view.number);
    const made = await this.#made(id, login, poller, pull, choice);
    if ('refused' in made) return refuse(made.why, made.again, made.details);
    // The panel's own `⌘⏎` merges it, as it says.
    if (choice.asked === 'autoMerge' && !isAuto(made.kind)) {
      return refuse(`#${view.number} can merge now`);
    }
    this.#keep(made, pull);
    return { kind: 'plan', plan: made };
  }

  /**
   * The plan for view `id`, as `login`, with the reader's `choice`, from what GitHub said last and
   * where the pull request sits; or why there's none, by the kind a refusal of it has, and whether
   * asking again soon may make one, as while Lo looks up the stack's branches.
   */
  async #made(
    id: string,
    login: string,
    poller: MergingPoller,
    pull: PullRef,
    choice: Choice,
  ): Promise<
    | MergePlan
    | { readonly refused: string; why: string; again?: boolean; details?: string | undefined }
  > {
    let facts = (poller.cachedRead(pull, MERGE_FACTS) ?? (await poller.mergeFacts(pull)))?.value;
    for (let look = 1; ; look++) {
      const view = this.#options.view(id);
      // The merge status reads "Checking…" until then.
      if (!facts || !view) return { refused: 'unread', why: '', again: true };
      if (checksCutShort(facts)) return { refused: 'checks', why: 'It has over 1,000 checks.' };
      if (!mergeFactsComplete(facts)) {
        // GitHub left part of what decides the merge out, so what it takes isn't known.
        poller.readMergeFactsAgain(pull);
        return { refused: 'incomplete', why: '', again: true };
      }
      const first = this.#planOf(id, view, login, facts, choice);
      if (typeof first === 'string') return { refused: 'notPossible', why: first };
      const goes = await this.goesAs(first.kind, poller, pull, facts);
      if (goes.kind !== 'goes') {
        const again = goes.kind === 'unread' || goes.unknown;
        return { refused: goes.kind, why: goes.why, again, details: goes.details };
      }
      // A chain's bottom layer that moves onto the root first merges under the root's rules.
      facts = poller.cachedRead(pull, MERGE_FACTS)?.value ?? facts;
      const now = this.#options.view(id) ?? view;
      const plan = this.#planOf(id, now, login, goes.onto(facts), choice, goes.together);
      if (typeof plan === 'string') return { refused: 'notPossible', why: plan };
      // What was read meanwhile may have it go another way, which takes other layers with it.
      if (goesAlone(plan.kind) === goesAlone(first.kind) || look === LOOKS) return plan;
    }
  }

  /**
   * Sends the merge the plan named `key` holds, once, if it can still go as the plan says; else
   * asks again with a new plan, when something it named changed, or refuses. A merge past the rules
   * goes only with `typed`, the pull request's number as the reader typed it; without, the plan
   * stays to confirm.
   */
  async confirm(key: string, typed?: string): Promise<Confirmed> {
    const kept = this.#kept.get(key);
    if (!kept) {
      // Confirmed already, the primary is busy; a plan Lo no longer has has no known cause.
      return refused(this.#used.has(key) ? own('used', '') : own('gone', ''));
    }
    // The primary stays dimmed until the number is typed.
    if (kept.plan.kind === 'override' && typed !== String(kept.plan.number)) {
      return refused(own('typed', ''));
    }
    // A plan runs once, whatever comes of it.
    this.#kept.delete(key);
    this.#used.add(key);
    if (this.#stopped) return refused(own('stopped', ''));
    const checking = new AbortController();
    this.#checking.set(key, checking);
    try {
      const answer = await this.#confirmed(kept, checking.signal);
      if (!this.#told() && answer.kind !== 'sent') this.#untold(kept, answer);
      return answer;
    } finally {
      this.#checking.delete(key);
      this.#endWait();
    }
  }

  /** Checks `kept`, as it was confirmed, and sends it; given up on `signal`. */
  async #confirmed(kept: Kept, signal: AbortSignal): Promise<Confirmed> {
    let checked;
    try {
      checked = await this.#guard(kept, signal);
    } catch (error) {
      if (signal.aborted) return refused(cancelled());
      this.#options.log(`${kept.pull.toString()}: ${describe(error)}`);
      return refused(
        own('failed', explained(error, askerOf(kept.plan)), { details: rawOf(error) }),
      );
    }
    // Cancelled while it checked: nothing goes, and no plan is kept in its place.
    if (signal.aborted || this.#stopped) {
      if (checked.kind === 'again') this.#kept.delete(checked.plan.key);
      return refused(this.#stopped ? own('stopped', '') : cancelled());
    }
    if (checked.kind !== 'send') return checked;
    // What the checks found at their start, once more, right before it goes.
    const still = this.#holds(kept, checked.poller);
    if (still) return refused(still);
    return isAuto(kept.plan.kind)
      ? this.#sendAuto(kept, checked.poller)
      : this.#send(kept, checked.poller);
  }

  /**
   * `kept`, confirmed right before its window closed, didn't go, as `answer` says, and no window is
   * there to say so: a Lo started again does, unless the last merge of its pull request is still to
   * be settled, which matters more.
   */
  #untold({ plan, pull }: Kept, answer: Exclude<Confirmed, { kind: 'sent' }>): void {
    if (this.#sent.get(pull.key)?.turn) return;
    let why = answer.kind === 'again' ? own('changed', answer.why) : answer.refusal;
    if (this.#stopped) why = own('quit', NEVER_SENT);
    // Cancelled by the reader.
    else if (why.kind === 'cancelled') return;
    this.#record(() => {
      this.#options.pressed.keep(plan);
      this.#options.pressed.refused(plan.key, why);
    });
  }

  /** Whether a window hears what's published: one has asked for the merges Lo sent, and is open. */
  #told(): boolean {
    return this.#heardBy && this.#options.listening();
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
   * Forgets the plan named `key`. While its press is being checked, stops that: its reads are given
   * up, and nothing is sent. Once it was sent, it goes on.
   */
  cancel(key: string): void {
    this.#kept.delete(key);
    this.#checking.get(key)?.abort();
  }

  /**
   * Turns off auto-merge for view `id`'s pull request at once, in its turn among merge writes:
   * nothing merges, so the reader isn't asked first. It goes once the view acts as `as`, the account
   * it was asked as, that's signed in, GitHub can be reached and isn't holding writes, and no other
   * merge write to the pull request is under way; `jobs` then says how it went.
   */
  async autoMergeOff(id: string, as: string): Promise<Exclude<Confirmed, { kind: 'again' }>> {
    if (this.#stopped) return refused(own('stopped', ''));
    const view = this.#options.view(id);
    if (!view) return refused(own('closed', ''));
    const acting = actingOf(view);
    if (typeof acting === 'string') return refused(own('account', acting));
    if (!sameLogin(acting.login, as)) return refused(own('account', ACCOUNT_CHANGED));
    const pull = new PullRef(view.repository.owner, view.repository.name, view.number);
    let poller: MergingPoller;
    try {
      poller = await this.#options.poller(acting.login);
    } catch (error) {
      return refused(own('account', describe(error)));
    }
    // From here to the send nothing waits, so nothing checked can change before it goes.
    if (this.#stopped) return refused(own('stopped', ''));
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
    if (!facts || !isFullSha(facts.pullRequest.head)) return refused(own('unread', ''));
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
  ): Exclude<Confirmed, { kind: 'again' }> {
    if (this.#stopped) return refused(own('stopped', ''));
    const off = offOf(poller);
    if (off) return refused(offRefusal(off, login));
    if (!isFullSha(facts.pullRequest.head)) return refused(own('unread', ''));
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
      return refused(own('busy', ''));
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
   * Sends `plan`, approve and ship's step after its approval, for `pull` with `poller`, in the pull
   * request's turn, `turn`, which approve and ship took at the press and hands on here, so no other
   * merge write goes between: a merge or a queue entry through the jobs, or auto-merge as its own
   * write, whose answer `heard` hears. Approve and ship made its own checks just before.
   */
  sendShipped(
    plan: MergePlan,
    pull: PullRef,
    poller: MergingPoller,
    turn: MergeTurn,
    heard?: (answer: AutoAnswer) => void,
  ): Exclude<Confirmed, { kind: 'again' }> {
    // Handed on: nothing waits between this and the send's own turn.
    turn.give();
    if (this.#stopped) return refused(own('stopped', ''));
    const kept = { plan, pull };
    this.#planned.set(plan.key, pull);
    return isAuto(plan.kind) ? this.#sendAuto(kept, poller, heard) : this.#send(kept, poller);
  }

  /** Every merge Lo sent that it still has, as the window shows them, and it hears the rest. */
  list(): JobView[] {
    this.#heardBy = true;
    return [...this.#sent.values()].flatMap((sent) => {
      if (sent.dismissed) return [];
      const view = this.#viewOf(sent);
      if (view) this.#keepUp(sent, view);
      return view ? [view] : [];
    });
  }

  /**
   * Asks GitHub again how the merge from the plan named `key` went, when Lo couldn't tell: about
   * the merge, while GitHub still answers about it, or else by reading the pull request again. A
   * read: nothing is sent again. Says whether it asks about the merge itself, which `jobs` has said
   * is pending again by then; a read of the pull request says nothing till it's made.
   */
  askAgain(key: string): boolean {
    // Or a plan refused while Lo couldn't tell how the last merge of its pull request ended.
    const sent = this.#byKey(key) ?? this.#sent.get(this.#planned.get(key)?.key ?? '');
    if (!sent) return false;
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
  moveLayers(key: string, as: string): Exclude<Confirmed, { kind: 'again' }> {
    if (this.#stopped) return refused(own('stopped', ''));
    const sent = this.#byKey(key);
    const { chain, plan, pull, poller } = sent ?? {};
    if (!chain || !plan || !pull || !poller) return refused(own('gone', ''));
    if (!sameLogin(plan.login, as)) return refused(own('account', ACCOUNT_CHANGED));
    const off = offOf(poller);
    if (off) return refused(offRefusal(off, plan.login));
    const layers = namesOf(plan.number, plan.together).slice(1);
    const converting = this.#convertingOne(pull.repo, layers);
    if (converting) return refused(converting);
    const turn = this.#options.turns.take(pull.repo, layers);
    if ('busy' in turn) return refused(own('busy', busyText(turn.busy, plan.number)));
    const before = chain.turn;
    chain.turn = turn;
    if (chain.run.move()) {
      // Kept again until it's over: a Lo that quits by then says which are left.
      this.#record(() => this.#options.pressed.keep(plan));
      return { kind: 'sent' };
    }
    chain.turn = before;
    turn.give();
    return refused(own('gone', ''));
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
    if (sent.own?.kind === 'sending') return;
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
   * Resolves once every merge confirmed so far has ended, as Lo quits, the layers a chain moves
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

  /** Whether a merge confirmed is still being checked, or on its way. */
  #underWay(): boolean {
    if (this.#checking.size > 0) return true;
    return [...this.#sent.values()].some((sent) => {
      const { chain } = sent;
      // Waiting for a queue to merge it, or for GitHub to show whether it merged, can take hours.
      if (chain?.run.sending) return true;
      if (sent.own) return sent.own.kind === 'sending';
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
    this.#kept.clear();
    for (const checking of this.#checking.values()) checking.abort();
    for (const sent of this.#sent.values()) {
      // Waiting its turn still, it never goes: the jobs stop right after.
      if (this.#waits(sent)) this.#record(() => this.#options.pressed.unsent(sent.plan.key));
      sent.unwatch?.();
      sent.chain?.run.stop();
      sent.turn?.give();
    }
  }

  /**
   * The plan `facts` give for view `id`, as `login`, with the reader's `choice`, or why there's
   * none. Auto-merge asked for when nothing blocks the merge is the merge itself.
   */
  #planOf(
    id: string,
    view: PullTabInfo,
    login: string,
    facts: MergeFacts,
    choice: Choice,
    together: Together | null = null,
  ): MergePlan | string {
    const { number } = view;
    const head = this.#options.headOnScreen(id) ?? '';
    // The control is busy until the head is on screen.
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head)) return '';
    const repo = new PullRef(view.repository.owner, view.repository.name, number).repo;
    const snapshot = mergeSnapshot(facts, {
      headOnScreen: head,
      preferredMethod: this.#options.method(repo),
      headContainsBase: this.#options.headContainsBase(id, facts),
    });
    const action = mergeAction(snapshot);
    const base = rulesBase(facts);
    const about: Names = {
      number,
      login,
      base,
      repo: `${view.repository.owner}/${view.repository.name}`,
    };
    const way = otherWay(snapshot, choice, about, aboveStackBottom(facts));
    if (typeof way === 'string') return way;
    let kind: PlanKind;
    let method: Method | null;
    if (way !== undefined) {
      ({ kind, method } = way);
    } else {
      switch (action.kind) {
        case 'merge':
          kind = 'merge';
          method =
            choice.method !== null && action.methods.includes(choice.method)
              ? choice.method
              : action.method;
          break;
        case 'enqueue':
          kind = 'enqueue';
          method = action.method ?? null;
          break;
        case 'notPossible':
          return notPossibleText(action.reason.kind, about);
        default:
          action satisfies never;
          throw new Error(`an action Lo doesn’t know: ${JSON.stringify(action)}`);
      }
    }
    // Only what the reader typed goes, and only for a squash straight in: an empty field leaves
    // GitHub's own. Auto-merge keeps it for the merge Lo may offer in its place.
    const squash =
      (kind === 'merge' || kind === 'override' || kind === 'autoMerge') && method === 'SQUASH';
    const pull = {
      owner: view.repository.owner,
      repo: view.repository.name,
      number,
    };
    let named: Named | null = null;
    if (kind === 'override') named = bypassedOf(snapshot, facts, pull);
    else if (kind === 'autoMerge' || kind === 'whenReady') named = namedOf(snapshot, facts, pull);
    return {
      key: this.#newKey(),
      id,
      owner: view.repository.owner,
      repo: view.repository.name,
      number,
      login,
      kind,
      method,
      base,
      head,
      title: squash ? choice.title.trim() : '',
      message: squash ? choice.message.trim() : '',
      named,
      together,
    };
  }

  /** Keeps `plan`, in place of its view's last one. */
  #keep(plan: MergePlan, pull: PullRef): void {
    for (const [key, kept] of this.#kept) {
      if (kept.plan.id === plan.id) this.#kept.delete(key);
    }
    this.#kept.set(plan.key, { plan, pull });
    this.#planned.set(plan.key, pull);
  }

  /**
   * Checks `kept` as it's confirmed: sends it with `poller` when everything holds; asks again with
   * a new plan when something it named changed; else refuses.
   */
  async #guard(
    kept: Kept,
    signal: AbortSignal,
  ): Promise<Confirmed | { kind: 'send'; poller: MergingPoller }> {
    const { plan, pull } = kept;
    const tab = this.#tabHolds(kept);
    if (tab) return refused(tab);
    let poller: MergingPoller;
    try {
      poller = await untilAborted(this.#options.poller(plan.login), signal);
    } catch (error) {
      signal.throwIfAborted();
      return refused(own('account', describe(error)));
    }
    const held = this.#holds(kept, poller);
    if (held) return refused(held);
    // One Lo can't tell the end of yet holds the pull request until a read settles it.
    const before = this.#sent.get(pull.key);
    if (before?.turn && this.#ended(before)) {
      return refused(own('unsettled', unsure(before.plan)));
    }
    // What Lo read last may be of another head: from before the one on screen was pushed, or after
    // a push the tab hasn't heard of.
    if (poller.cachedRead(pull, MERGE_FACTS)?.value.pullRequest.head !== plan.head) {
      const read = await this.#readAgain(poller, pull, signal);
      if (typeof read === 'string') return refused(own('unread', read));
      const { head } = read.value.pullRequest;
      if (head !== plan.head) return refused(newerPush(plan.head, head));
    }
    const now = await untilAborted(
      this.#made(plan.id, plan.login, poller, pull, { ...plan, asked: askedOf(plan.kind) }),
      signal,
    );
    if ('refused' in now) {
      const why = now.refused === 'incomplete' ? RETURNED : now.why;
      return refused(own(now.refused, why, { details: now.details }));
    }
    const why = changed(plan, now);
    if (why !== undefined) {
      this.#keep(now, pull);
      return { kind: 'again', plan: now, why };
    }
    const named = namesOf(plan.number, plan.together);
    const [busy] = this.#options.turns.busy(pull.repo, named);
    if (busy !== undefined) return refused(own('busy', busyText(busy, plan.number)));
    const converting = this.#convertingOne(pull.repo, named);
    if (converting) return refused(converting);
    return { kind: 'send', poller };
  }

  /** Why nothing is written to `prs` while one of them is being made part of a GitHub stack. */
  #convertingOne(repo: RepoRef, prs: readonly number[]): Refusal | undefined {
    const converting = this.#options.converting(repo);
    if (!converting?.prs.some((pr) => prs.includes(pr))) return undefined;
    return own('converting', 'GitHub is still changing this stack');
  }

  /**
   * Weighs a press of `press`'s pull request, with `poller`, as approve and ship does: a merge of it
   * Lo can't tell the end of yet holds it until a read settles that; what GitHub says now, read
   * again, is at the head on screen; and a read that lands while Lo works out where the pull request
   * sits, and what goes with it, is weighed too, another round, when it changes what the confirmation
   * named. Given up on `signal`.
   */
  async weigh<P>(press: Press<P>, poller: MergingPoller, signal: AbortSignal): Promise<Weighed<P>> {
    const { pull } = press;
    const before = this.#sent.get(pull.key);
    if (before?.turn && this.#ended(before)) {
      return refused(own('unsettled', unsure(before.plan)));
    }
    const read = await this.#readAgain(poller, pull, signal);
    if (typeof read === 'string') return { kind: 'unread', why: read };
    let facts = read.value;
    for (let round = 1; ; round++) {
      const view = this.#options.view(press.id);
      if (!view) return { kind: 'closed' };
      const head = this.#options.headOnScreen(press.id) ?? '';
      if (facts.pullRequest.head !== head) {
        return { kind: 'moved', from: head, to: facts.pullRequest.head };
      }
      const planned = await untilAborted(press.plan(facts, view), signal);
      if (planned.kind === 'refused') return planned;
      // What a read that landed meanwhile plans: the same, or another round on it.
      const latest = poller.cachedRead(pull, MERGE_FACTS)?.value;
      if (!latest || !anotherRound(planned, facts, latest, head, press.same)) {
        return { kind: 'plan', plan: planned.plan, facts };
      }
      if (round === LOOKS) return { kind: 'changing' };
      facts = latest;
    }
  }

  /**
   * What `pull`'s merge of `kind` takes with it, from where it sits as its merge status has it,
   * worked out again where what that came from changed, and what decides the merge once it goes so.
   * Or why Lo doesn't merge it so: auto-merge and a merge past the rules take nothing with them, so
   * go only alone or as a GitHub stack's bottom layer.
   */
  async goesAs(
    kind: PlanKind,
    poller: MergingPoller,
    pull: PullRef,
    facts: MergeFacts,
  ): Promise<Goes> {
    const goes = (place: Place) => goesFrom(kind, pull.number, place);
    // It never says no from what may be out of date.
    const takes = (place: Place) => goes(place).kind === 'goes';
    return goes(await this.#options.placing.of(poller, pull, facts, takes));
  }

  /** Why `kept` can't go from its tab now: it's closed, or acts as another account, or as none. */
  #tabHolds(kept: Kept): Refusal | undefined {
    const { plan, pull } = kept;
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
    return undefined;
  }

  /**
   * Why `kept` can't go now, as its tab, its account's `poller` and the head on screen say: what
   * the checks at the press start with, and what's checked again right before it goes.
   */
  #holds(kept: Kept, poller: MergingPoller): Refusal | undefined {
    const { plan } = kept;
    const tab = this.#tabHolds(kept);
    if (tab) return tab;
    const off = offOf(poller);
    if (off) return offRefusal(off, plan.login);
    const view = this.#options.view(plan.id);
    const head = this.#options.headOnScreen(plan.id) ?? '';
    // The tab knows of a newer push than the one on screen.
    if (head === plan.head && view?.latest !== undefined && view.latest !== head) {
      return newerPush(head, view.latest);
    }
    return undefined;
  }

  /** What decides `pull`'s merge, read again now, or why it couldn't be; given up on `signal`. */
  async #readAgain(
    poller: MergingPoller,
    pull: PullRef,
    signal: AbortSignal,
  ): Promise<Cached<MergeFacts> | string> {
    let mark = poller.readAfresh(pull, MERGE_FACTS);
    if (!mark) {
      await untilAborted(poller.mergeFacts(pull), signal);
      mark = poller.readAfresh(pull, MERGE_FACTS);
    }
    // Not kept, or let go of: no cause to give.
    if (!mark) return '';
    const deadline = this.#now() + (this.#options.readWait ?? 20_000);
    for (;;) {
      if (this.#stopped) return '';
      signal.throwIfAborted();
      const since = poller.readSince(pull, MERGE_FACTS, mark);
      if (since.kind === 'read') return since.read;
      if (since.kind === 'stale') return '';
      const heard = await nextRead(poller, pull, deadline - this.#now(), signal);
      signal.throwIfAborted();
      if (heard === 'failed') return 'GitHub returned an error.';
      if (heard === 'late') return 'GitHub didn’t respond.';
    }
  }

  /** The branch `plan`'s merge goes into, as its write checks it, right before it's sent. */
  #into({ login, base }: Pick<SentPlan, 'login' | 'base'>, { repo }: PullRef): Into {
    const { trunks = [], defaultBranch } = this.#options.forest(repo, login) ?? {};
    const long = trunks.includes(base) ? 'protected' : 'other';
    return { branch: base, known: base === defaultBranch ? 'default' : long };
  }

  /** Sends `kept`'s merge, in its pull request's turn, through the app's jobs. */
  #send(kept: Kept, poller: MergingPoller): Exclude<Confirmed, { kind: 'again' }> {
    const { plan, pull } = kept;
    const request = requestOf(plan, this.#into(plan, pull));
    if (isRefusal(request)) return refused(refusalOf(request, plan.head));
    // Its button reads "Merging…".
    const busy = own('busy', '');
    const running = this.#options.jobs.job(pull);
    if (running && running.state.kind !== 'done') return refused(busy);
    const { together } = plan;
    // A stack's layers take their turns with it. The layers on a chain's bottom one take theirs
    // apart, which the chain's run holds until it has moved them.
    const turn = this.#options.turns.take(pull.repo, sentNames(plan));
    if ('busy' in turn) return refused(own('busy', busyText(turn.busy, plan.number)));
    let layersTurn: MergeTurn | undefined;
    if (together?.kind === 'chain') {
      const rest = namesOf(plan.number, together).slice(1);
      const taken = rest.length === 0 ? undefined : this.#options.turns.take(pull.repo, rest);
      if (taken && 'busy' in taken) {
        turn.give();
        return refused(own('busy', busyText(taken.busy, plan.number)));
      }
      layersTurn = taken;
    }
    // The last merge of it ended: what the window has of it goes with this one.
    const previous = this.#sent.get(pull.key);
    if (previous) {
      previous.unwatch?.();
      this.#options.jobs.forget(pull);
    }
    const sent: Sent = {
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
      stack:
        together?.kind === 'stack'
          ? { states: new Map(), takenAt: undefined, reading: false, again: false }
          : undefined,
      chain: undefined,
    };
    if (together?.kind === 'chain') {
      let over: (() => void) | undefined;
      try {
        over = this.#options.begin?.(plan.login, pull.repo);
      } catch {
        // Its account is being switched.
        turn.give();
        layersTurn?.give();
        return refused(own('account', ACCOUNT_CHANGED));
      }
      sent.chain = { run: this.#chainRun(sent, together), turn: layersTurn, over };
    }
    this.#sent.set(pull.key, sent);
    this.#record(() => this.#options.pressed.keep(plan));
    const checks: MergeChecks = {
      going: () => {
        sent.gone = true;
      },
      bypass: plan.kind === 'override' ? this.#bypassOf(kept, poller) : undefined,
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
      return refused(refusal.refusal === 'stopped' ? own('stopped', '') : busy);
    }
    return { kind: 'sent' };
  }

  /**
   * Turns on auto-merge as `kept` says, in its pull request's turn, with the head on screen, which
   * GitHub turns it on for only while it's the head. Sent at once: nothing waits before it goes.
   */
  #sendAuto(
    kept: Kept,
    poller: MergingPoller,
    heard?: (answer: AutoAnswer) => void,
  ): Exclude<Confirmed, { kind: 'again' }> {
    const { plan, pull } = kept;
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
      (pullRequestId, options) => poller.enableAutoMerge(pull, pullRequestId, request, options),
      { heard },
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
    write: (
      pullRequestId: string,
      options: MergeSendOptions,
    ) => Promise<AutoMergeState | MergeRefusal>,
    options: OwnOptions = {},
  ): Exclude<Confirmed, { kind: 'again' }> {
    // The control is busy until it's read, and while a merge write to it runs.
    const pullRequestId = options.pullRequestId ?? poller.pullRequest(pull)?.details.id;
    if (pullRequestId === undefined) return refused(own('unread', ''));
    const running = this.#options.jobs.job(pull);
    if (running && running.state.kind !== 'done') return refused(own('busy', ''));
    const turn = this.#options.turns.take(pull.repo, [pull.number]);
    if ('busy' in turn) return refused(own('busy', busyText(turn.busy, plan.number)));
    const previous = this.#sent.get(pull.key);
    if (previous) {
      previous.unwatch?.();
      this.#options.jobs.forget(pull);
    }
    const sent: Sent = {
      plan,
      pull,
      poller,
      turn,
      lacking: [],
      remembered: false,
      own: { kind: 'sending' },
      shows: undefined,
      unwatch: undefined,
      unread: undefined,
      endedAt: undefined,
      dismissed: false,
      stack: undefined,
      chain: undefined,
      heard: options.heard,
      watch: options.watch === true,
    };
    this.#sent.set(pull.key, sent);
    if (!sent.watch) this.#record(() => this.#options.pressed.keep(plan));
    this.#publish(sent);
    write(pullRequestId, {
      signal: this.#leaving.signal,
      going: () => {
        sent.gone = true;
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
      // Approve and ship, which hears it, reads again and goes on itself.
      if (answer.refusal === 'canMergeNow' && on && !sent.heard) {
        void this.#offerMerge(sent);
        return;
      }
      sent.own = {
        kind: 'refused',
        refusal: autoRefusalOf(answer, sent.plan.head, `${sent.plan.owner}/${sent.plan.repo}`),
      };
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
   * by is as new as the base branch it merges into: what Lo knew of an older tip says nothing of it.
   */
  #bypassOf({ plan, pull }: Kept, poller: MergingPoller): Bypass {
    const { id, head, login, method, named, owner, repo, number } = plan;
    return {
      login,
      known: poller.cachedRead(pull, MERGE_FACTS)?.value,
      names: (now) => {
        const snapshot = mergeSnapshot(now, {
          headOnScreen: head,
          preferredMethod: method ?? undefined,
          headContainsBase: this.#options.headContainsBase(id, now),
        });
        return (
          overrideActionOf(snapshot, aboveStackBottom(now)).kind === 'override' &&
          method !== null &&
          methodList(allowedMethods(snapshot)).includes(method) &&
          sameNamed(named, bypassedOf(snapshot, now, { owner, repo, number }))
        );
      },
    };
  }

  /**
   * GitHub won't turn on auto-merge for `sent` because nothing blocks the merge now: Lo reads the
   * pull request again, and offers the merge in its place, as {@link Merging.#offer} says.
   */
  async #offerMerge(sent: Sent): Promise<void> {
    const { pull, poller } = sent;
    let facts: MergeFacts | undefined;
    try {
      const read = await this.#readAgain(poller, pull, new AbortController().signal);
      if (typeof read !== 'string') facts = read.value;
    } catch (error) {
      this.#options.log(`${pull.toString()}: ${describe(error)}`);
    }
    if (this.#sent.get(pull.key) !== sent) return;
    this.#offer(sent, 'merge', facts, own('canMergeNow', `#${sent.plan.number} can merge now.`));
  }

  /**
   * `sent` didn't go since what it was confirmed for has changed, as `refusal` says. Lo offers what
   * was `asked` as `facts` have it now, with the squash text typed, kept for the reader to confirm,
   * when they allow it and the reader hasn't planned anything else for the view since.
   */
  #offer(sent: Sent, asked: Asked, facts: MergeFacts | undefined, refusal: Refusal): void {
    const { id, login, method, title, message, head } = sent.plan;
    const view = this.#options.view(id);
    let offer: MergePlan | undefined;
    // A plan the reader made since stays: it isn't replaced unseen.
    const other = [...this.#kept.values()].some((kept) => kept.plan.id === id);
    if (facts && view && !this.#stopped && !other) {
      const planned = this.#planOf(id, view, login, facts, { method, title, message, asked });
      if (typeof planned !== 'string' && planned.head === head) offer = planned;
    }
    if (offer) this.#keep(offer, sent.pull);
    sent.own = { kind: 'refused', refusal: { ...refusal, ...(offer && { offer }) } };
    this.#publish(sent);
  }

  /**
   * `sent` went nowhere, for `refusal`: where that's that the pull request sits elsewhere, or takes
   * other layers with it, than was confirmed, Lo lists its repository's again and works it out anew.
   */
  #refusedFor({ poller, pull }: Sent, { refusal }: MergeRefusal): void {
    if (!ELSEWHERE.has(refusal)) return;
    poller.listAgain(pull.repo);
    this.#options.placing.again(pull);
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
    if (sent.own) return sent.own.kind !== 'sending';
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
      retarget: (repo, step, signal) =>
        // Switched while it waited, it sends nothing more.
        this.#options.begin && !sent.chain?.over
          ? Promise.reject(new GithubError({ kind: 'notSent', message: ACCOUNT_CHANGED }))
          : poller.runConversionStep(repo, step, signal),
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
      if (
        ended?.kind === 'refused' &&
        'refusal' in ended.why &&
        ended.why.refusal === 'bypassChanged'
      ) {
        // The rules as the write read them.
        const facts = sent.poller.cachedRead(pull, MERGE_FACTS)?.value;
        this.#offer(sent, 'override', facts, own('bypassChanged', BYPASS_CHANGED));
        return;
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
   * can't tell, and lets other merge writes to it go, as the accounts that can see it.
   */
  #settle(sent: Sent): void {
    const { poller, pull } = sent;
    sent.unwatch?.();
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

  #viewOf(sent: Sent): JobView | undefined {
    if (sent.looking || sent.chain?.run.looking) return undefined;
    const job = sent.own ? undefined : this.#options.jobs.job(sent.pull);
    const { plan } = sent;
    if (!sent.own && !job) {
      // A chain's bottom layer moving onto the root, before its merge is sent.
      const progress = sent.chain?.run.view();
      if (progress?.kind !== 'chain') return undefined;
      const stopped = progress.phase === 'stopped';
      return {
        ...jobOf(plan, false),
        state: stopped
          ? { kind: 'refused', refusal: own('notMoved', progress.text ?? '') }
          : { kind: 'sending' },
        together: progress,
      };
    }
    const was = sent.own ?? (job && stateOf(job, askerOf(plan)));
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
    return {
      ...jobOf(plan, job?.running !== undefined),
      state,
      together: job
        ? this.#progressOf(sent, job)
        : (sent.chain?.run.view() ?? sent.progress ?? null),
      ...(sent.watch === true && { watch: true as const }),
      ...(sent.earlier === true && { earlier: true as const }),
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

  /** Whether `sent` waits its turn to go still. */
  #waits(sent: Sent): boolean {
    if (sent.gone || sent.earlier || sent.watch || sent.chain?.run.over) return false;
    if (sent.own) return sent.own.kind === 'sending';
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
      case 'sending':
        return;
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

/**
 * Why a merge write waits for one to `busy`: nothing to say for its own pull request, `number`,
 * whose button reads "Merging…".
 */
export function busyText(busy: number, number: number): string {
  return busy === number ? '' : `#${busy} is still merging`;
}

function refused(refusal: Refusal): Extract<Confirmed, { kind: 'refused' }> {
  return { kind: 'refused', refusal };
}

/**
 * No plan, for `why`: `again` where asking again may plan it, as while Lo finds out where it sits.
 * `details`, what the error said, for Details.
 */
function refuse(why: string, again = false, details?: string): Planned {
  return details === undefined
    ? { kind: 'refused', why, again }
    : { kind: 'refused', why, again, details };
}

/** Its tab is closed: nothing is left to show why on. */
function closed(): Refusal {
  return own('closed', '');
}

/** Cancelled: the dialog closes. */
function cancelled(): Refusal {
  return own('cancelled', '');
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

/** What the reasons below name: the pull request, the account, its base branch and its repo. */
interface Names {
  readonly number: number;
  readonly login: string;
  readonly base: string;
  /** Written owner/repo. */
  readonly repo: string;
}

/**
 * Why a pull request can't merge or join the queue, as `mergeAction` says: nothing where it's
 * blocked, which the reasons listed above the button say.
 */
function notPossibleText(
  reason: 'merged' | 'closed' | 'queued' | 'blocked' | 'noPermission' | 'noMethod',
  { number, login, base, repo }: Names,
): string {
  switch (reason) {
    case 'merged':
      return `#${number} is already merged`;
    case 'closed':
      return `#${number} is closed`;
    case 'queued':
      return `#${number} is already in the merge queue`;
    case 'blocked':
      return '';
    case 'noPermission':
      return `${login} can’t merge into ${base}`;
    case 'noMethod':
      return `${repo} allows no merge method`;
    default:
      reason satisfies never;
      throw new Error(`a reason Lo doesn’t know: ${String(reason)}`);
  }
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
function goesFrom(kind: PlanKind, number: number, { where, taking, onto }: Place): Goes {
  const unknown = where.kind === 'unknown';
  if (goesAlone(kind)) {
    const why = aloneOrBottom(where, number, kind === 'override');
    return why === undefined
      ? { kind: 'goes', onto: (facts) => facts, together: null }
      : { kind: 'where', why, unknown };
  }
  const why = takingText(taking);
  if (why !== undefined) {
    const refusal = taking.kind === 'refused' ? taking : undefined;
    return {
      kind: 'where',
      why,
      unknown: unknown || refusal?.again === true,
      details: refusal?.details,
    };
  }
  if (typeof onto !== 'function') return { kind: 'unread', ...onto };
  return { kind: 'goes', onto, together: togetherOf(taking) };
}

/** Why Lo doesn't merge as `taking` says: nothing when it goes. */
function takingText(taking: Taking): string | undefined {
  switch (taking.kind) {
    case 'alone':
    case 'stack':
    case 'chain':
      return undefined;
    case 'convert':
      return convertFirst();
    case 'refused':
      return taking.why;
    default:
      taking satisfies never;
      throw new Error(`a merge Lo doesn’t know: ${JSON.stringify(taking)}`);
  }
}

/** Why a write to a pull request waits: how its last write of `plan`'s kind ended isn't known. */
function unsure(plan: Pick<SentPlan, 'kind'>): string {
  return isAuto(plan.kind) || plan.kind === 'autoMergeOff'
    ? 'Auto-merge not confirmed'
    : 'Merge not confirmed';
}

/**
 * Why `a` can't turn auto-merge on, as {@link autoActionOf} says: nothing where something waiting
 * won't clear blocks it, which the reasons listed in the panel say.
 */
function autoText(action: Exclude<AutoAction, { kind: 'on' }>, names: Names): string {
  const { number, login, repo } = names;
  if (action.kind === 'off') return 'Auto-merge is already on';
  switch (action.reason) {
    case 'merged':
    case 'closed':
    case 'queued':
    case 'noMethod':
      return notPossibleText(action.reason, names);
    case 'ready':
      return `#${number} can merge now`;
    case 'blocked':
      return '';
    case 'noPermission':
      return `${login} can’t add to the merge queue`;
    case 'notAllowed':
      return `${repo} doesn’t allow auto-merge, or ${login} can’t merge`;
    case 'cantTurnOff':
      return `${login} can’t turn off auto-merge`;
    default:
      action.reason satisfies never;
      throw new Error(`a reason Lo doesn’t know: ${String(action.reason)}`);
  }
}

/** Why `⌥⏎` can't bypass the rules and merge, as {@link overrideActionOf} says. */
function overrideText(
  action: Extract<OverrideAction, { kind: 'notPossible' }>,
  names: Names,
): string {
  const { number, login, base } = names;
  switch (action.reason) {
    case 'merged':
    case 'closed':
    case 'queued':
    case 'noMethod':
      return notPossibleText(action.reason, names);
    case 'nothingToSkip':
      return `No rule blocks #${number}`;
    case 'noPermission':
      return `${login} can’t bypass rules for ${base}`;
    case 'draft':
      return 'Draft pull requests can’t merge';
    case 'conflicts':
      return `#${number} conflicts with ${base}`;
    case 'stackLayer':
      return 'Only a GitHub stack’s bottom layer can bypass rules';
    default:
      action.reason satisfies never;
      throw new Error(`a reason Lo doesn’t know: ${String(action.reason)}`);
  }
}

/** The method chosen in the panel, if the repository allows it, else the one Lo picks. */
function chosenMethod(snapshot: MergeSnapshot, choice: Choice): Method | null {
  const methods = methodList(allowedMethods(snapshot));
  return choice.method !== null && methods.includes(choice.method)
    ? choice.method
    : (pickedMethod(snapshot) ?? null);
}

/**
 * What `a` or `⌥⏎` plans from `snapshot`, as `choice` asked: auto-merge on, straight in or into
 * the queue once ready, or a merge past the rules; or why neither; or nothing, to plan the merge
 * itself, for `⌘⏎`, or for auto-merge asked when nothing blocks the merge.
 */
function otherWay(
  snapshot: MergeSnapshot,
  choice: Choice,
  names: Names,
  aboveBottom: boolean,
): { kind: PlanKind; method: Method | null } | string | undefined {
  const asked = choice.asked ?? 'merge';
  switch (asked) {
    case 'merge':
      return undefined;
    case 'autoMerge': {
      const auto = autoActionOf(snapshot);
      if (auto.kind === 'notPossible' && auto.reason === 'ready') return undefined;
      if (auto.kind !== 'on') return autoText(auto, names);
      // A queue's settings choose its method, which GitHub reports as a merge commit whatever was
      // asked.
      if (snapshot.queue.required)
        return { kind: 'whenReady', method: snapshot.queue.method ?? null };
      return { kind: 'autoMerge', method: chosenMethod(snapshot, choice) };
    }
    case 'override': {
      const override = overrideActionOf(snapshot, aboveBottom);
      if (override.kind === 'notPossible') return overrideText(override, names);
      return { kind: 'override', method: chosenMethod(snapshot, choice) };
    }
    default:
      asked satisfies never;
      throw new Error(`a way to merge Lo doesn’t know: ${String(asked)}`);
  }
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
