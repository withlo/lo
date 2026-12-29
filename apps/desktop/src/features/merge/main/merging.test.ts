// Merging, with a stand-in poller and the app's real `MergeJobs`: a plan names the method chosen
// and only what the reader typed, runs once, and goes with the head on screen; each check at the
// press refuses, reads again or asks again; a merge write to a pull request waits for the one
// under way, whatever its account; a `409` is followed, never sent again; a lost answer is settled
// by a read; and the method is remembered once GitHub takes it. Auto-merge, on and off, and a merge
// past the rules take the same turns, and a lost answer about either is settled by a read too. An
// approval goes first when a merge follows one, and nothing follows an approval that isn't taken.
// As Lo quits it waits for them, and a Lo started again says what's still to be said, sending
// nothing.

import {
  GithubError,
  MERGE_FACTS,
  MergeJobs,
  noBranchRules,
  PullRef,
  STACK_LAYERS,
  type AsyncMerge,
  type AutoMergeRequest,
  type AutoMergeState,
  type Cached,
  type GithubClient,
  type MergeChecks,
  type MergeFacts,
  type MergeRefusal,
  type MergeRequest,
  type OpenPullRequestList,
  type PollEvent,
  type PullSummary,
  type Retarget,
  type StepDone,
  type PollStatus,
  type PullRequestAnswer,
  type ReadKind,
  type RepoRef,
  type SinceMark,
  type Submitted,
} from '@lo/github';
import { findStacks, type PullRequest } from '@lo/stacks';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Database } from '../../../main/database.ts';
import { TestWindow } from '../../../main/test/window.ts';
import { ACCOUNT_CHANGED } from '../../accounts/service.ts';
import type { Approved, Approving, Submissions, SummaryKept } from '../../review/service.ts';
import type { Forest } from '../../stacks/service.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import {
  confirmed as confirmedSchema,
  shown as shownSchema,
  type Asked,
  type CommitsKnown,
  type Confirmed,
  type JobView,
  type Method,
  type Offer,
  type Offers,
  type Refusal,
  type Shown,
} from '../contract.ts';
import { Merging, type AutoAnswer, type Choice, type MergingPoller } from './merging.ts';
import { Placing } from './placing.ts';
import { PressedStore, type PressedMerge } from './pressed.ts';
import { database } from './test/database.ts';
import { BASE_TIP, factsOf, HEAD } from './test/facts.ts';
import { forestOf, LISTED_AT } from './test/forest.ts';
import { placementOf } from './together.ts';
import { MergeTurns } from './turns.ts';
import type { Shipped } from './watch.ts';

const NOW = LISTED_AT;
const NEWER = 'c'.repeat(40);
const ID = 'tab-1';
const PULL = new PullRef('rozed-dev', 'e2e', 138);
const UUID = '11111111-2222-3333-4444-555555555555';
/** A squash, with GitHub's own words. */
const SQUASH: Choice = { method: 'SQUASH', title: '', message: '' };

/** An answer about an async merge. */
function answer(status: AsyncMerge['status'], details: Partial<AsyncMerge['details']> = {}) {
  return { status, details: { message: '', ...details } };
}

/** The open pull requests' list, with only the titles a merge's plan reads. */
function listOf(titles: Readonly<Record<number, string>>): OpenPullRequestList {
  const pullRequests = Object.entries(titles).map(([number, title]) => ({
    number: Number(number),
    title,
  }));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only numbers and titles are read.
  return { pullRequests } as unknown as OpenPullRequestList;
}

interface Setup {
  facts?: MergeFacts;
  fetchedAt?: number;
  /** What GitHub answers to the merge, as the poller hands it on. */
  submitted?: () => Promise<Submitted | MergeRefusal>;
  /** What GitHub answers each time it's asked how the merge goes, the last again. */
  results?: AsyncMerge[];
  /** The facts a read again gives. */
  reread?: MergeFacts;
  forest?: Forest | undefined;
  acting?: PullTabInfo['acting'];
  method?: Method;
  /** How long a list again may take: 1 ms. */
  listWait?: number;
  /** What GitHub's Stacks API answers for the stacks holding #138: a 404 for `undefined`. */
  stacks?: unknown[] | undefined;
  /** What reading GitHub's Stacks API fails with, when it fails other than as not found. */
  stacksFail?: GithubError | undefined;
  /** The open pull requests' titles, by number. */
  titles?: Record<number, string>;
  /** What a base branch change answers, by the pull request moved. */
  moved?: (move: Retarget) => Promise<StepDone | MergeRefusal>;
  /** The merged pull requests from a branch looked up by itself: none by default. */
  mergedFrom?: { number: number; headRefName: string; isCrossRepository: boolean }[];
  /** What a read of #138's state says, as a chain's merge waits for it. */
  looked?: () => Promise<{ state: string; mergeQueueEntry: unknown }>;
  /** The merge queue of the branch a chain's bottom layer moves onto first: none by default. */
  ontoQueue?: { configuration: { mergeMethod: string } | null } | null;
  /** How long a press is held while Lo reads what it takes: 15 s. */
  holdFor?: number;
  /** How long the jobs follow a merge GitHub keeps pending: 10 minutes. */
  followFor?: number;
  /** How often a chain's merge reads its bottom layer while it waits for it to merge: 1 ms. */
  chainEvery?: number;
  /** Whether its repository's account is being switched: no run of writes begins. */
  switching?: boolean;
  /** Whether its tab acts as another account by the time its merge goes, so its reads aren't kept. */
  letGo?: boolean;
  /** How many reads of the merge facts the poller doesn't keep fail, as offline: none. */
  readsFail?: number;
  /** The rules as a merge past them reads them in its own turn: as last read. */
  rules?: MergeFacts;
  /** The base branch's tip the local copy says the head on screen holds: it can't tell of any. */
  holds?: string;
  /** What happens while a write reads what it checks in its own turn, right before it goes. */
  meanwhile?: () => void;
  /** The base branch each layer has on GitHub, by its number, which its row's plan says otherwise. */
  bases?: Record<number, string>;
  /** The database, one an earlier Lo kept its merges in, say: a new one. */
  kept?: Database;
  /** Whether a write waits for its turn, and goes only if it's not given up on by then. */
  queued?: boolean;
  /** Whether another write of the account's is ahead of the next: none is. */
  ahead?: boolean;
  /** What GitHub answers to turning auto-merge on, and off. */
  autoOn?: () => Promise<AutoMergeState | MergeRefusal>;
  autoOff?: () => Promise<AutoMergeState | MergeRefusal>;
  /** Why auto-merge can't be kept for the watch, as on a full disk: it can. */
  unwatched?: string;
  /** What came of approving: approved, unless it says. */
  approve?: () => Promise<Approved>;
  /** Whether an approval waits for its turn, and goes only if it's not taken back by then. */
  approvalQueued?: boolean;
  /** The summary that would go with an approval: none. */
  summary?: SummaryKept;
  /** Why an approval can't go yet, where a file that goes with it is on its way in. */
  uploading?: string;
  /** Whether the answer to the last review sent was lost, as before Lo last quit. */
  unsure?: boolean;
  /** Whether Lo has yet to read the pull request itself, which says what GitHub calls it. */
  unnamed?: boolean;
}

/** Auto-merge as GitHub answers a write of it: on, with `method`, or off. */
function autoState(on: AutoMergeRequest['method'] | undefined, inQueue = false): AutoMergeState {
  return {
    number: 138,
    head: HEAD,
    autoMerge: on === undefined ? undefined : { method: on, enabledBy: 'rozed-bot' },
    inQueue,
  };
}

const merges: Merging[] = [];
const jobsMade: MergeJobs[] = [];
/** Every refusal a test met, as a press's answer or as `jobs` says it. */
const everyRefusal: Refusal[] = [];

/** What `said` refuses, if it does, kept in {@link everyRefusal}. */
function noted<T extends Confirmed | JobView['state']>(said: T): T {
  if (said.kind === 'refused') everyRefusal.push(said.refusal);
  return said;
}

/** Merging whose refusals are all kept. */
class Noted extends Merging {
  override confirm(...asked: Parameters<Merging['confirm']>) {
    return noted(super.confirm(...asked));
  }

  override async hold(...asked: Parameters<Merging['hold']>) {
    return noted(await super.hold(...asked));
  }

  override async autoMergeOff(...asked: Parameters<Merging['autoMergeOff']>) {
    return noted(await super.autoMergeOff(...asked));
  }

  override turnOffWatched(...asked: Parameters<Merging['turnOffWatched']>) {
    return noted(super.turnOffWatched(...asked));
  }

  override moveLayers(...asked: Parameters<Merging['moveLayers']>) {
    return noted(super.moveLayers(...asked));
  }
}

afterEach(() => {
  for (const merging of merges.splice(0)) merging.stop();
  for (const jobs of jobsMade.splice(0)) jobs.stop();
  // Whatever a test has refused, it says why: in words, by its cause, or as it came, behind Details.
  for (const { kind, text, cause, details } of everyRefusal.splice(0)) {
    if (text === '' && !cause && !details) throw new Error(`Refused as ${kind}, with no reason.`);
  }
});

/** What rozed-bot's review of the head says in `facts`, if it has one. */
function yoursIn({ pullRequest: { head, reviews } }: MergeFacts): string | undefined {
  return reviews.find(({ author, commit }) => author === 'rozed-bot' && commit === head)?.state;
}

function setup(options: Setup = {}) {
  let cached: Cached<MergeFacts> = {
    value: options.facts ?? factsOf(),
    fetchedAt: options.fetchedAt ?? NOW,
  };
  const listeners = new Set<(event: PollEvent) => void>();
  const sent: MergeRequest[] = [];
  /** The UUIDs GitHub was asked about. */
  const asked: string[] = [];
  /** Each auto-merge write, with the pull request's node ID and what it asked. */
  const auto: [string, string, AutoMergeRequest | undefined][] = [];
  const reads: string[] = [];
  const published: JobView[] = [];
  /** Each approval asked for: the view, the head, and the pending comments shown. */
  const approved: [id: string, head: string, shown: Approving['shown']][] = [];
  /** Who waits to hear how an approval Lo couldn't tell of settles. */
  const settling: ((answer: Approved) => void)[] = [];
  /** The head GitHub took an approval of, and what your review of it said before. */
  let given: { head: string; was: string | undefined } | undefined;
  /** The pull request you've requested changes on, and when, as the review feature has it, if you have. */
  let requested: { pr: number; at: number } | undefined;
  /** What GitHub last said of #137, the layer below, and each time Lo asked whether your request stands. */
  let below: Cached<unknown> | undefined;
  const stood: [pr: number, shown: boolean, readAt: number][] = [];
  /** Whether Lo can't tell of the last approval sent. */
  let unsure = options.unsure ?? false;
  /** The last approval sent stands as `now` says, as the review feature has it from then on. */
  const stands = (now: Approved): Approved => {
    const head = approved.at(-1)?.[1] ?? '';
    if (now.kind === 'approved') {
      given = { head, was: yoursIn(cached.value) };
      requested = undefined;
    }
    unsure = now.kind === 'unknown';
    return now;
  };
  /** The review of yours that's on its way, if one is. */
  let onItsWay: ReturnType<Submissions['onItsWay']>;
  let looks = 0;
  /** Whether GitHub counted the approval, as each merge asked right before it went. */
  const counted: (boolean | undefined)[] = [];
  /** The auto-merges kept for the watch, and what each heard of GitHub's answer. */
  const watched: { shipped: Shipped; heard: AutoAnswer[] }[] = [];
  /** The runs of writes under way, by what each began as, and whose. */
  const under = new Set<{ as: 'run' | 'undo'; login: string }>();
  let switching = options.switching ?? false;
  const begin = (as: 'run' | 'undo') => (login: string) => {
    if (switching) throw new Error('switching');
    const each = { as, login };
    under.add(each);
    return () => under.delete(each);
  };
  const remembered: [string, Method][] = [];
  let status: PollStatus = { rateLimit: { kind: 'normal' }, offline: undefined, signedOut: false };
  let held: number | undefined;
  let marks = 0;
  /** Whether the read the poller keeps was asked for afresh while the reads are held back. */
  let afresh = false;
  /** The time, by the clock. */
  let clock = NOW;
  /** What a wait holds back, once a test holds it: the poller, the reads, or GitHub's answer. */
  const gates = { poller: false, reads: false, place: false };
  let pollerGiven: (() => void) | undefined;
  let heldPlaces: (() => void)[] = [];
  /** How many times the open pull requests were asked to be listed again. */
  let listedAgain = 0;
  let waiting = 0;
  /** The open pull requests as listed, the same until they're listed again. */
  const listed = options.titles && { value: listOf(options.titles), fetchedAt: NOW };
  /** How many times all that's read of #138 was asked to be read again. */
  let readAnew = 0;
  let onScreen = HEAD;
  /** Reads of the merge facts the poller doesn't keep, held back until they're let go. */
  let heldReads: (() => void)[] = [];
  /** What GitHub refuses such reads with, if it does. */
  let refusing: GithubError | undefined;
  /** How many such reads fail before GitHub answers. */
  let failing = options.readsFail ?? 0;
  /** The read of the merge facts the poller keeps, which goes when its tab closes. */
  let readId = 1;
  let readKept = true;
  let closed = false;
  /** The window that asks for its merges. */
  const window = new TestWindow();
  /** How many times the merge facts were read without being kept. */
  let once = 0;
  /** How many times the merge facts were asked to be read again. */
  let factsReadAgain = 0;
  /** How many times what the panel offers was said to have changed. */
  let offeredAgain = 0;
  /** How many writes were given up on before their turn came. */
  let gaveUp = 0;
  const results = options.results ?? [answer('merged', { sha: 'd'.repeat(40) })];
  const moves: Retarget[] = [];
  /** The branches whose rules were read, for a chain's bottom layer that moves onto one first. */
  const onto: string[] = [];
  /** Waits while a test holds what says where the pull request sits. */
  const placeHeld = () =>
    gates.place ? new Promise<void>((resolve) => heldPlaces.push(resolve)) : undefined;
  const stand = {
    // No read waits here for another to answer it.
    readAnew: () => undefined,
    // The rulesets of the branch a chain's bottom layer moves onto first: none.
    send: (_method: string, path: string) => {
      reads.push(path);
      return Promise.resolve({
        header: () => undefined,
        json: (parse: (json: unknown) => unknown) => parse([]),
      });
    },
    // GitHub's Stacks API, and a layer's base branch.
    get: async (path: string, parse: (json: unknown) => unknown) => {
      reads.push(path);
      const pull = /\/pulls\/(\d+)$/.exec(path)?.[1];
      if (pull !== undefined) {
        const ref = options.bases?.[Number(pull)];
        if (ref === undefined) throw new GithubError({ kind: 'notFound', message: 'Not Found' });
        return { base: { ref }, state: 'open' };
      }
      await placeHeld();
      if (options.stacksFail) throw options.stacksFail;
      if (!('stacks' in options) || options.stacks === undefined) {
        throw new GithubError({ kind: 'notFound', message: 'Not Found' });
      }
      return parse(options.stacks);
    },
    // The rules of the branch a chain's bottom layer moves onto first, unprotected; or a read of
    // #138's state, as a chain's merge waits for it.
    graphqlWithErrors: async (_document: unknown, variables: Record<string, unknown>) => {
      if (typeof variables['branch'] === 'string') {
        onto.push(variables['branch']);
        const ref = { name: variables['branch'], refUpdateRule: null, branchProtectionRule: null };
        return { data: { repository: { ref, mergeQueue: options.ontoQueue ?? null } }, errors: [] };
      }
      // The merged pull requests from a branch, asked ten branches at a time.
      if (typeof variables['b0'] === 'string') {
        reads.push(`merged from ${variables['b0']}`);
        await placeHeld();
        const from = (nodes: Setup['mergedFrom'] = []) => ({ nodes });
        const lists = Array.from({ length: 10 }, (_, at) => [
          `b${at}`,
          from(at === 0 ? options.mergedFrom : []),
        ]);
        return { data: { repository: Object.fromEntries(lists) }, errors: [] };
      }
      return {
        data: {
          repository: {
            pullRequest: (await options.looked?.()) ?? { state: 'OPEN', mergeQueueEntry: null },
          },
        },
        errors: [],
      };
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what the reads here use.
  const client = stand as unknown as GithubClient;
  const poller: MergingPoller = {
    login: 'rozed-bot',
    cachedRead<T>(_pull: PullRef, kind: ReadKind<T>): Cached<T> | undefined {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what STACK_LAYERS reads.
      if (kind.name === STACK_LAYERS.name) return below as Cached<T> | undefined;
      if (kind.name !== MERGE_FACTS.name || !readKept) return undefined;
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what MERGE_FACTS reads.
      return cached as Cached<T>;
    },
    // Read afresh, GitHub answers with `reread`, or as before.
    readAfresh: () => {
      if (!readKept) return undefined;
      marks += 1;
      if (gates.reads) {
        afresh = true;
      } else {
        cached = { value: options.reread ?? cached.value, fetchedAt: NOW };
        queueMicrotask(() => emit({ kind: 'read', pull: PULL, name: MERGE_FACTS.name }));
      }
      return { read: readId, generation: marks };
    },
    readSince<T>(_pull: PullRef, _kind: ReadKind<T>, mark: SinceMarkFor): SinceMark<Cached<T>> {
      if (!readKept || mark.read !== readId) return { kind: 'stale' };
      if (gates.reads) return { kind: 'waiting' };
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what MERGE_FACTS reads.
      return { kind: 'read', read: cached as Cached<T> };
    },
    readMergeFactsAgain: () => {
      factsReadAgain += 1;
    },
    // The poller keeps nothing of it: what it had stays as it was.
    async mergeFactsOnce(_pull, _known, signal) {
      once += 1;
      if (gates.reads) await new Promise<void>((resolve) => heldReads.push(resolve));
      signal?.throwIfAborted();
      if (failing > 0) {
        failing -= 1;
        throw new GithubError({ kind: 'network', failure: 'offline', message: 'ENOTFOUND' });
      }
      if (refusing) throw refusing;
      return options.reread ?? cached.value;
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    status: () => status,
    writesAhead: () => options.ahead === true,
    writesHeldUntil: () => held,
    listAgain: () => {
      listedAgain += 1;
    },
    waitOn: () => {
      waiting += 1;
      return () => {
        waiting -= 1;
      };
    },
    waitedOn: () => waiting > 0,
    openPullRequests: () => listed,
    async runConversionStep(_repo, step, _signal, going) {
      if (step.kind !== 'retarget') throw new Error('a chain only moves base branches');
      options.meanwhile?.();
      going?.();
      moves.push(step.retarget);
      return (
        (await options.moved?.(step.retarget)) ??
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the run reads only its kind.
          { kind: 'retargeted', pull: {} as unknown as PullSummary }
      );
    },
    readOnce: (request) => request(client),
    mergeAsync(_pull, request, how) {
      if (options.queued) return givenUp(how, () => (gaveUp += 1));
      const rules = options.rules ?? cached.value;
      options.meanwhile?.();
      if (request.bypassRules && how?.bypass?.names(rules) !== true) {
        // The poller keeps the rules as the write read them.
        cached = { ...cached, value: rules };
        return Promise.resolve({ refusal: 'bypassChanged' });
      }
      counted.push(how?.counted?.counts(cached.value));
      how?.going?.();
      sent.push(request);
      if (options.letGo) readKept = false;
      return (
        options.submitted?.() ??
        Promise.resolve({ kind: 'accepted', uuid: UUID, answer: answer('pending', { uuid: UUID }) })
      );
    },
    mergeAsyncResult: (_pull, uuid) => {
      asked.push(uuid);
      return Promise.resolve(results.length > 1 ? results.shift()! : results[0]!);
    },
    pullRequest: () =>
      readKept && !options.unnamed
        ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only its node ID is read.
          ({
            details: { id: 'PR_138' },
            fetchedAt: NOW,
            offlineAge: undefined,
          } as unknown as PullRequestAnswer)
        : undefined,
    async enableAutoMerge(_pull, id, request, how) {
      if (options.queued) return givenUp(how, () => (gaveUp += 1));
      options.meanwhile?.();
      how?.going?.();
      auto.push(['on', id, request]);
      return (await options.autoOn?.()) ?? autoState(request.method);
    },
    disableAutoMerge(_pull, id, how) {
      if (options.queued) return givenUp(how, () => (gaveUp += 1));
      how?.going?.();
      auto.push(['off', id, undefined]);
      return options.autoOff?.() ?? Promise.resolve(autoState(undefined));
    },
    changed: () => {
      readAnew += 1;
      return Promise.resolve();
    },
    took: () => undefined,
  };
  function emit(event: PollEvent) {
    for (const listener of listeners) listener(event);
  }
  let view: PullTabInfo = {
    id: ID,
    repository: { owner: 'rozed-dev', name: 'e2e' },
    number: 138,
    acting: options.acting ?? { kind: 'account', login: 'rozed-bot' },
    head: { fork: null, forked: false },
    state: 'open',
    shown: HEAD,
    latest: HEAD,
    provisional: false,
    local: { kind: 'waiting' },
    compareFrom: undefined,
    drawn: true,
    run: undefined,
  };
  const pressed = new PressedStore(options.kept ?? database());
  const turns = new MergeTurns();
  const jobs = new MergeJobs({
    minWait: 1,
    maxWait: 1,
    now: () => NOW,
    ...(options.followFor === undefined ? {} : { followFor: options.followFor }),
  });
  jobsMade.push(jobs);
  let converting: number[] = [];
  let forestNow: Forest | undefined | 'default' = 'forest' in options ? options.forest : 'default';
  /** The stacks found while #138 merges into `base`, the same until something changes. */
  let found: { base: string; forest: Forest } | undefined;
  const forest = () => {
    const { base } = cached.value.pullRequest;
    if (forestNow !== 'default') return forestNow;
    if (found?.base !== base) found = { base, forest: forestOf(base) };
    return found.forest;
  };
  const placing = new Placing({
    forest,
    changed: () => undefined,
    log: () => undefined,
    now: () => NOW,
    listWait: options.listWait ?? 1,
  });
  const merging = new Noted({
    poller: async () => {
      if (gates.poller) await new Promise<void>((resolve) => (pollerGiven = resolve));
      return poller;
    },
    view: (id) => (id === ID && !closed ? view : undefined),
    headOnScreen: () => onScreen,
    headContainsBase: (_id, { pullRequest }) =>
      !closed && options.holds !== undefined && pullRequest.baseTip === options.holds
        ? true
        : undefined,
    method: () => options.method,
    remember: (repo: RepoRef, method) => remembered.push([repo.toString(), method]),
    forest,
    placing: {
      known: (...asking) => placing.known(...asking),
      moved: (pull) => placing.moved(pull),
      // Not said while a test holds it, whatever it takes to say.
      of: async (...asking) => {
        await placeHeld();
        return placing.of(...asking);
      },
    },
    offered: () => {
      offeredAgain += 1;
    },
    converting: () => (converting.length > 0 ? { kind: 'running', prs: converting } : undefined),
    turns,
    begin: begin('run'),
    undo: begin('undo'),
    approvals: {
      summary: () => options.summary ?? 'none',
      uploading: () => options.uploading,
      async approve(id, head, { shown, going, signal }) {
        options.meanwhile?.();
        try {
          if (options.approvalQueued) await givenUp({ signal });
          going();
        } catch (error) {
          return { kind: 'refused', why: error instanceof Error ? error.message : String(error) };
        }
        approved.push([id, head, shown]);
        return stands((await options.approve?.()) ?? { kind: 'approved' });
      },
      verdict(login, pull, { value }) {
        const { head } = value.pullRequest;
        if (login !== 'rozed-bot') return undefined;
        if (requested?.pr === pull.number) return { event: 'REQUEST_CHANGES', on: head };
        const now = yoursIn(value);
        const counts = now === undefined || now === given?.was || now === 'APPROVED';
        return given?.head === head && counts ? { event: 'APPROVE', on: head } : undefined;
      },
      requested: (login, pull, since) =>
        login === 'rozed-bot' && requested?.pr === pull.number && requested.at >= since,
      stands: (login, pull, shown, readAt) => {
        stood.push([pull.number, shown, readAt]);
        return login === 'rozed-bot' && requested?.pr === pull.number;
      },
      onItsWay: () => onItsWay,
      unsure: () => unsure,
      settled: () => new Promise((resolve) => settling.push(resolve)),
      look() {
        looks += 1;
        return true;
      },
    },
    keep(shipped) {
      if (options.unwatched) throw new Error(options.unwatched);
      const heard: AutoAnswer[] = [];
      watched.push({ shipped, heard });
      return (told) => heard.push(told);
    },
    jobs,
    pressed,
    publish(job) {
      noted(job.state);
      published.push(job);
    },
    log: () => undefined,
    now: () => clock,
    ...(options.holdFor === undefined ? {} : { holdFor: options.holdFor }),
    chainEvery: options.chainEvery ?? 1,
  });
  merges.push(merging);
  /** What the merge panel offers now, as its status has it once Lo knows where #138 sits. */
  const offers = async (): Promise<Offers> => {
    await placing.of(poller, PULL, cached.value);
    return merging.offers(...read());
  };
  /** What the merge status is made from now. */
  const read = (): Parameters<Merging['offers']> => {
    const facts = cached.value;
    return [view, poller, facts, placing.known(poller, PULL, facts)];
  };
  return {
    merging,
    window,
    read,
    offers,
    /** The panel's offer for what's `asked` of it. */
    offer: async (what: Asked = 'merge'): Promise<Offer> => {
      const { [what]: offering } = await offers();
      if (offering.kind !== 'goes') {
        throw new Error(`nothing offered for ${what}: ${JSON.stringify(offering)}`);
      }
      return offering.offer;
    },
    /** Presses the button of `offer`, with what the reader chose, and typed to bypass the rules. */
    confirm: (offer: Offer, choice: Choice = SQUASH, typed?: string): Confirmed =>
      merging.confirm(offer.key, choice, { typed }),
    poller,
    turns,
    jobs,
    pressed,
    sent,
    asked,
    auto,
    under: () => [...under],
    moves,
    onto,
    reads,
    published,
    approved,
    counted,
    watched,
    /** How many times Lo looked again for an approval it couldn't tell of. */
    looks: () => looks,
    /** An approval Lo couldn't tell of settles, as `now` says. */
    settle(now: Approved) {
      stands(now);
      for (const heard of settling.splice(0)) heard(now);
    },
    remembered,
    emit,
    /** Where the pull request sits, as its merge panel says it. */
    place: async () => {
      const { taking, tries } = await placing.of(poller, PULL, cached.value);
      return placementOf(taking, tries);
    },
    /** How many times the open pull requests were asked to be listed again. */
    listedAgain: () => listedAgain,
    /** How many presses wait on what the merge takes, which has that read first. */
    waiting: () => waiting,
    /** How many times all that's read of #138 was asked to be read again. */
    readAnew: () => readAnew,
    /** How many times the merge facts were read without being kept. */
    once: () => once,
    /** How many times what the panel offers was said to have changed. */
    offeredAgain: () => offeredAgain,
    /** How many writes were given up on before their turn came. */
    gaveUp: () => gaveUp,
    /** Holds back each wait until it's let go: the account's poller, a read again, or what says where the pull request sits. */
    hold: {
      poller: () => {
        gates.poller = true;
      },
      reads: () => {
        gates.reads = true;
      },
      place: () => {
        gates.place = true;
      },
    },
    /** Lets every held wait go on. What the poller keeps changes only where it was read afresh. */
    release() {
      gates.poller = false;
      gates.place = false;
      pollerGiven?.();
      for (const go of heldPlaces) go();
      heldPlaces = [];
      if (gates.reads) {
        gates.reads = false;
        if (afresh) cached = { value: options.reread ?? cached.value, fetchedAt: NOW };
        for (const go of heldReads) go();
        heldReads = [];
        if (afresh) emit({ kind: 'read', pull: PULL, name: MERGE_FACTS.name });
        afresh = false;
      }
    },
    set: {
      /** Your last review is on its way, as `now`, or Lo can't tell of it, or it's settled. */
      review: (now: typeof onItsWay | 'unsure') => {
        unsure = now === 'unsure';
        onItsWay = now === 'unsure' ? undefined : now;
      },
      /** You request changes, on #138 unless it says, or that didn't go or was dismissed. */
      requested: (now: boolean, pr = 138) => {
        requested = now ? { pr, at: clock } : undefined;
      },
      /** GitHub says of #137, the layer below, that its reviews are at `reviewDecision`. */
      below: (reviewDecision: string, fetchedAt = NOW) => {
        const layer = { number: 137, reviewDecision, statusCheckRollup: { state: 'SUCCESS' } };
        below = { value: { layers: [layer] }, fetchedAt };
      },
      /** A poll lands, and the poller keeps what it read. */
      facts: (facts: MergeFacts) => {
        cached = { value: facts, fetchedAt: NOW };
        emit({ kind: 'read', pull: PULL, name: MERGE_FACTS.name });
      },
      closed: () => {
        closed = true;
      },
      /** The computer slept, say: the clock moves on by `ms`, and no timer does. */
      slept: (ms: number) => {
        clock += ms;
      },
      /** The tab closes, and the poller lets its read go; or it opens again and reads. */
      tabRead: (kept: boolean) => {
        readKept = kept;
        if (!kept) return;
        readId += 1;
        emit({ kind: 'read', pull: PULL, name: MERGE_FACTS.name });
      },
      acting: (acting: PullTabInfo['acting']) => {
        view = { ...view, acting };
      },
      /** The tab compares up to `head`, whichever it shows. */
      onScreen: (head: string) => {
        onScreen = head;
      },
      /** The tab hears of a newer push. */
      latest: (latest: string) => {
        view = { ...view, latest };
      },
      /** GitHub refuses the account the reads of the merge facts the poller doesn't keep. */
      refuses: (error: GithubError | undefined) => {
        refusing = error;
      },
      /** Its repository's account was switched: no run of writes begins as the one before. */
      switched: () => {
        switching = true;
      },
      offline: () => {
        status = {
          ...status,
          offline: { error: 'down', since: NOW, retryAt: NOW, cause: { kind: 'offline' } },
        };
      },
      signedOut: () => {
        status = { ...status, signedOut: true };
      },
      paused: (until: number) => {
        held = until;
      },
      /** A conversion to a GitHub stack runs on `prs`' path: #138's by default. */
      converting: (prs: number[] = [138]) => {
        converting = prs;
      },
      forest: (next: Forest) => {
        forestNow = next;
      },
      /** The open pull requests are listed again, which has Lo work out where each sits again. */
      relisted: () => {
        const now = forest();
        if (now === undefined) throw new Error('no forest');
        forestNow = { ...now, stacks: { ...now.stacks } };
      },
    },
    /** How many times the merge facts were asked to be read again. */
    factsReadAgain: () => factsReadAgain,
    stood,
    /** The repository's stacks, as the stacks feature has them now. */
    get forest(): Forest {
      if (forestNow === undefined) throw new Error('no forest');
      return forestNow === 'default' ? forestOf(cached.value.pullRequest.base) : forestNow;
    },
    /** The last state published of the merge, once it's `kind`. */
    async ended(kind: JobView['state']['kind']): Promise<JobView> {
      await vi.waitFor(() => expect(published.at(-1)?.state.kind).toBe(kind));
      return published.at(-1)!;
    },
  };
}

type Run = ReturnType<typeof setup>;

/** A mark the poller gave for a read. */
type SinceMarkFor = Parameters<MergingPoller['readSince']>[2];

/** A merge whose answer never reached Lo. */
function lost(): Promise<never> {
  return Promise.reject(
    new GithubError({ kind: 'network', failure: 'lost', message: 'read ECONNRESET' }),
  );
}

/** How a merge nobody can tell of stands once the account that sent it was removed. */
const REMOVED = {
  kind: 'unknown',
  why: 'removed',
  text: 'The account was removed.',
  askAgain: false,
  shows: null,
};

/** A write that waits for its turn until it's given up on, which is then never sent. */
function givenUp(how: MergeChecks | undefined, heard?: () => void): Promise<never> {
  return new Promise((_resolve, reject) => {
    const { signal } = how ?? {};
    signal?.addEventListener('abort', () => {
      heard?.();
      reject(signal.reason instanceof Error ? signal.reason : new Error('It was given up on.'));
    });
  });
}

/** A moment, for what's under way to reach the wait it's held at. */
function moment(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

describe('a merge', () => {
  it('goes once, as offered, with the head on screen, the method chosen and only what was typed, and the method is remembered once GitHub takes it', async () => {
    const run = setup();
    const offer = await run.offer();
    expect(offer).toMatchObject({ kind: 'merge', base: 'main', head: HEAD, login: 'rozed-bot' });
    const choice: Choice = { method: 'SQUASH', title: '  Rate limit by cost ', message: '' };
    expect(run.confirm(offer, choice)).toEqual({ kind: 'sent' });
    expect(run.sent).toEqual([
      expect.objectContaining({
        sha: HEAD,
        method: 'SQUASH',
        action: 'direct_merge',
        commitTitle: 'Rate limit by cost',
        commitMessage: undefined,
        bypassRules: false,
      }),
    ]);
    // An offer goes once, and the next has a key of its own.
    expect(run.confirm(offer)).toMatchObject({ kind: 'refused', refusal: { kind: 'gone' } });
    expect(run.offeredAgain()).toBe(1);
    expect((await run.offer()).key).not.toBe(offer.key);

    const done = await run.ended('merged');
    expect(done).toMatchObject({ key: offer.key, number: 138, already: false });
    expect(run.remembered).toEqual([['rozed-dev/e2e', 'SQUASH']]);
    expect(run.sent).toHaveLength(1);
  });

  it('leaves GitHub its own commit text when nothing was typed, or for any method but a squash', async () => {
    const run = setup();
    run.confirm(await run.offer(), { method: 'MERGE', title: 'Typed', message: 'Typed too' });
    expect(run.sent[0]).toMatchObject({
      method: 'MERGE',
      commitTitle: undefined,
      commitMessage: undefined,
    });
  });

  it('is offered with the method last used, or GitHub’s default when that’s no longer allowed', async () => {
    const remembered = setup({ method: 'REBASE' });
    const offer = await remembered.offer();
    expect(offer.method).toBe('REBASE');
    // None chosen, that's the one it goes with.
    remembered.confirm(offer, { ...SQUASH, method: null });
    expect(remembered.sent).toMatchObject([{ method: 'REBASE' }]);
    // The repository no longer allows rebasing: GitHub's default for the account, a merge commit.
    const facts = factsOf();
    const noRebase = setup({
      method: 'REBASE',
      facts: { ...facts, repository: { ...facts.repository, rebaseMergeAllowed: false } },
    });
    expect((await noRebase.offer()).method).toBe('MERGE');
  });

  it('keeps its key while all it names stays the same, and has another once that changes', async () => {
    const run = setup();
    const offer = await run.offer();
    // A check nothing waits for passed.
    run.set.facts(factsOf({ checksPending: true }));
    expect(await run.offer()).toEqual(offer);
    run.set.facts(factsOf({ base: 'release' }));
    const next = await run.offer();
    expect(next).toMatchObject({ base: 'release' });
    expect(next.key).not.toBe(offer.key);
  });

  it('into a branch with a merge queue joins the queue, whose settings choose the method', async () => {
    const run = setup({
      facts: factsOf({ base: 'e4/queued', queueRequired: true, queueMethod: 'SQUASH' }),
      results: [answer('enqueued')],
    });
    const plan = await run.offer();
    expect(plan).toMatchObject({ kind: 'enqueue', method: 'SQUASH', base: 'e4/queued' });
    run.confirm(plan);
    expect(run.sent[0]).toMatchObject({ action: 'merge_queue', method: undefined });
    await run.ended('enqueued');
    // The queue's method isn't the reader's to remember.
    expect(run.remembered).toEqual([]);
  });

  it('names the branch it goes into, and what kind it is, for its write to check', async () => {
    const bases: [string, string][] = [
      ['main', 'default'],
      // One the rules protect, whatever is open from it.
      ['e4/queued', 'protected'],
      // One that may be an open pull request's own, which merges first.
      ['merge/5/base', 'other'],
    ];
    for (const [branch, known] of bases) {
      const run = setup({ facts: factsOf({ base: branch }) });
      const plan = await run.offer();
      expect(run.confirm(plan)).toEqual({ kind: 'sent' });
      expect(run.sent[0]?.into).toEqual({ branch, known });
    }
  });

  it('has where it sits worked out again once its write finds it elsewhere', async () => {
    const run = stacked({ submitted: () => Promise.resolve({ refusal: 'stackChanged' }) });
    const plan = await run.offer();
    run.confirm(plan);
    expect((await run.ended('refused')).state).toMatchObject({ refusal: { kind: 'stackChanged' } });
    expect(run.listedAgain()).toBe(1);
    const asked = run.reads.length;
    // The stack is read again for the next offer.
    run.api.stack.pull_requests.push(run.api.layer(139, 'f'.repeat(40)));
    expect(await run.offer()).toMatchObject({ together: { above: [139] } });
    expect(run.reads.length).toBeGreaterThan(asked);
  });
});

describe('at the press', () => {
  it('refuses what keeps a merge from going, sending nothing', async () => {
    const cases: [string, (run: Run) => void][] = [
      ['offline', (run) => run.set.offline()],
      ['signedOut', (run) => run.set.signedOut()],
      ['paused', (run) => run.set.paused(NOW + 60_000)],
      ['converting', (run) => run.set.converting()],
      [
        'busy',
        // Another account's write to the same pull request, such as a queue's.
        (run) => run.turns.take(PULL.repo, [138]),
      ],
      ['closed', (run) => run.set.closed()],
      ['account', (run) => run.set.acting({ kind: 'anonymous' })],
      ['account', (run) => run.set.acting({ kind: 'account', login: 'elle-kzn' })],
      ['newerPush', (run) => run.set.latest(NEWER)],
      ['newerPush', (run) => run.set.facts(factsOf({ head: NEWER }))],
    ];
    for (const [kind, change] of cases) {
      const run = setup();
      const offer = await run.offer();
      change(run);
      const confirmed = run.confirm(offer);
      expect({ kind, confirmed, sent: run.sent }).toMatchObject({
        kind,
        confirmed: { kind: 'refused', refusal: { kind } },
        sent: [],
      });
    }
  });

  it('sends why GitHub gives no answer as its cause, for the window to word', async () => {
    const run = setup();
    const plan = await run.offer();
    run.set.offline();
    const confirmed = run.confirm(plan);
    expect(confirmed).toMatchObject({
      kind: 'refused',
      refusal: { kind: 'offline', text: '', cause: { kind: 'offline' } },
    });
    expect(confirmedSchema.safeParse(confirmed).success).toBe(true);
  });

  it('shows the newer push from the head on screen, and offers nothing of it till then', async () => {
    const run = setup();
    const offer = await run.offer();
    run.set.latest(NEWER);
    expect(run.confirm(offer)).toMatchObject({
      refusal: { kind: 'newerPush', newer: { from: HEAD, to: NEWER } },
    });
    const old = { kind: 'old', shown: HEAD, newest: NEWER };
    expect(await run.offers()).toEqual({ merge: old, autoMerge: old, override: old, ship: old });
  });

  it('asks GitHub nothing, however long ago it was read', async () => {
    const run = stacked({ fetchedAt: NOW - 60 * 60_000 });
    const plan = await run.offer();
    // Anything it asked wouldn't be answered.
    run.hold.reads();
    run.hold.place();
    expect(run.confirm(plan)).toEqual({ kind: 'sent' });
    expect([run.once(), run.sent.length]).toEqual([0, 1]);
  });

  it('goes as last worked out while Lo works out again where it sits', async () => {
    const run = stacked();
    const offer = await run.offer();
    run.hold.place();
    run.set.relisted();
    expect(run.merging.offers(...run.read()).merge).toEqual({ kind: 'goes', offer });
    expect(run.confirm(offer)).toEqual({ kind: 'sent' });
  });

  it('says what changed of all it named, sending nothing', async () => {
    const facts = factsOf();
    const changes: [string, MergeFacts, unknown][] = [
      [
        'The merge method has changed.',
        { ...facts, repository: { ...facts.repository, squashMergeAllowed: false } },
        { kind: 'goes', offer: expect.objectContaining({ method: 'MERGE' }) },
      ],
      [
        '#138’s base branch is now release.',
        factsOf({ base: 'release' }),
        { kind: 'goes', offer: expect.objectContaining({ base: 'release' }) },
      ],
      [
        'main now has a merge queue.',
        factsOf({ queueRequired: true }),
        { kind: 'goes', offer: expect.objectContaining({ kind: 'enqueue' }) },
      ],
      // What's in the way since is for the panel to say.
      ['The merge status has changed.', factsOf(REVIEW_OWED), { kind: 'status' }],
      ['The merge status has changed.', factsOf({}, { cutShort: ['checks'] }), { kind: 'status' }],
    ];
    for (const [why, now, next] of changes) {
      const run = setup();
      const offer = await run.offer();
      run.set.facts(now);
      // Pressed before its panel shows what changed, and as it does.
      expect(run.confirm(offer)).toEqual({ kind: 'again', why });
      const { merge } = await run.offers();
      expect(run.confirm(offer)).toEqual({ kind: 'again', why });
      expect(run.sent).toEqual([]);
      expect(merge).toEqual(next);
    }
  });

  it('is offered only once Lo knows where the pull request sits, and never above a chain’s bottom layer', async () => {
    const unread = setup();
    unread.hold.place();
    // Nothing is said of it until it's known, but that it's being read.
    expect(unread.merging.offers(...unread.read()).merge).toEqual({ kind: 'reading', what: null });
    expect((await setup({ forest: undefined }).offers()).merge).toEqual({ kind: 'unread' });
    const above = setup({
      facts: factsOf({ base: 'merge/5/chain-1' }),
      forest: forestOf('merge/5/chain-1', [
        {
          number: 137,
          state: { kind: 'open' },
          baseRef: 'main',
          baseTip: undefined,
          headRef: 'merge/5/chain-1',
          headInBaseRepo: true,
          headOid: 'e'.repeat(40),
          commits: [],
          createdAt: 0,
          nativeStack: undefined,
        },
      ]),
    });
    expect(await above.place()).toMatchObject({ kind: 'refused', why: 'Merge #137 first' });
    expect((await above.offers()).merge).toEqual({ kind: 'no', why: 'Merge #137 first' });
  });

  it('takes a merge write to a pull request one at a time, whatever the account or the write', async () => {
    const run = setup({ submitted: () => new Promise(() => undefined) });
    const plan = await run.offer();
    expect(run.confirm(plan)).toEqual({ kind: 'sent' });
    // A queue's write, as another account, waits for this one.
    expect(run.turns.take(PULL.repo, [138])).toEqual({ busy: 138 });
    expect(run.confirm(await run.offer())).toMatchObject({
      refusal: { kind: 'busy', text: '#138 is still merging' },
    });
    expect(run.sent).toHaveLength(1);
  });
});

const HOUR = 60 * 60_000;

/** What the panel says of #138's merge while Lo is still reading what it takes, with `change`. */
function shownOf(change: Partial<Shown> = {}): Shown {
  return {
    login: 'rozed-bot',
    kind: 'merge',
    method: 'SQUASH',
    base: 'main',
    head: HEAD,
    named: null,
    together: null,
    commits: 'reading',
    ...change,
  };
}

/** #138 as GitHub has it, `facts`, with a part of its answer missing until its reads are let go. */
function reading(options: Setup = {}, facts = factsOf()): Run {
  const some = { ...facts, leftOut: ['pullRequest.reviews'] };
  const run = setup({ facts: some, reread: facts, ...options });
  run.hold.reads();
  return run;
}

/** Presses the main button of `run`'s panel, which says what `change` has of it. */
function press(run: Run, change: Partial<Shown> = {}, typed = { title: '', message: '' }) {
  return run.merging.hold(ID, shownOf(change), typed);
}

/** What `make` sets up, with the computer asleep as a write, its first or its `nth`, reads what it checks. */
function asleep(make: (options: Setup) => Run, nth = 1): Run {
  let writes = 0;
  const run: Run = make({
    meanwhile: () => {
      writes += 1;
      if (writes === nth) run.set.slept(HOUR);
    },
  });
  return run;
}

describe('a press while Lo is still reading what it takes', () => {
  it('is held, saying so, and goes once, as it was pressed, once that’s all there is to it', async () => {
    const run = reading();
    expect((await run.offers()).merge).toEqual({ kind: 'reading', what: null });
    const kept = await press(run, {}, { title: ' Rate limit ', message: '' });
    expect(kept).toMatchObject({ kind: 'held' });
    expect(run.published.map(({ state }) => state)).toEqual([{ kind: 'checking' }]);
    await moment();
    expect(run.sent).toEqual([]);
    run.release();
    await run.ended('merged');
    expect(run.sent).toEqual([expect.objectContaining({ sha: HEAD, commitTitle: 'Rate limit' })]);
    expect(run.published.map(({ state }) => state.kind).slice(0, 2)).toEqual([
      'checking',
      'sending',
    ]);
    const { key } = run.published[0]!;
    expect(kept).toEqual({ kind: 'held', key });
    expect(run.published.every((job) => job.key === key)).toBe(true);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('has what it waits for read first until it goes, is taken back, or stops', async () => {
    const goes = setup({ forest: sharing('reading') });
    goes.confirm(await goes.offer());
    expect(goes.waiting()).toBe(1);
    goes.set.forest(sharing('read'));
    goes.set.facts(factsOf());
    await goes.ended('merged');
    expect(goes.waiting()).toBe(0);

    const back = reading();
    await press(back);
    expect(back.waiting()).toBe(1);
    back.merging.letGo(back.published[0]!.key);
    expect(back.waiting()).toBe(0);

    const late = reading({ holdFor: 20 });
    await press(late);
    await late.ended('notSent');
    expect(late.waiting()).toBe(0);
  });

  it('stops, saying so, where Lo couldn’t check the stack it’s in, and says no more why than that', async () => {
    const run = setup({ forest: undefined });
    await press(run);
    expect((await run.ended('notSent')).state).toEqual({
      kind: 'notSent',
      why: 'Couldn’t check the stack.',
    });
    expect([run.sent, run.waiting(), run.turns.busy(PULL.repo, [138])]).toEqual([[], 0, []]);
  });

  it('goes with its tab off screen, whose reads Lo makes itself', async () => {
    const run = reading();
    // The poller, with nothing on screen to read for, keeps no read.
    run.set.tabRead(false);
    await press(run);
    run.release();
    await run.ended('merged');
    expect([run.once(), run.sent.length]).toEqual([1, 1]);
  });

  it('never goes for anything but what was shown, and says what it found', async () => {
    const waits = factsOf(WAITING);
    const { blockers, unchecked, partial, afterPush, queue } = (
      await setup({ facts: waits }).offer('autoMerge')
    ).named!;
    const named = { blockers: blockers.slice(1), unchecked, partial, afterPush, queue };
    const { repository, ...rest } = factsOf();
    const unsquashed = {
      ...rest,
      repository: { ...repository, squashMergeAllowed: false },
    };
    const found: [string, Run, Partial<Shown>][] = [
      ['The merge method has changed.', setup({ facts: unsquashed }), {}],
      ['#138’s base branch is now main.', setup(), { base: 'release' }],
      ['main now has a merge queue.', setup({ facts: factsOf({ queueRequired: true }) }), {}],
      // Something came in its way, or auto-merge would be what's left.
      ['The merge status has changed.', setup({ facts: factsOf(REVIEW_OWED) }), {}],
      ['The merge status has changed.', setup({ facts: waits }), {}],
      [
        'What auto-merge waits for has changed.',
        setup({ facts: waits }),
        { kind: 'autoMerge', named },
      ],
      ['#137 would merge with it.', stacked(), {}],
      ['#139 would move with it.', chained(), {}],
      ['Convert to GitHub stack first', converted(), {}],
    ];
    for (const [why, run, change] of found) {
      expect(await press(run, change)).toMatchObject({ kind: 'held' });
      expect((await run.ended('notSent')).state).toEqual({ kind: 'notSent', why });
      await moment();
      expect({ why, sent: [...run.sent, ...run.auto] }).toEqual({ why, sent: [] });
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    }
  });

  it('never goes for a revision that isn’t the newest, as Lo finds it', async () => {
    const heard = reading();
    await press(heard);
    heard.set.latest(NEWER);
    heard.release();
    // GitHub says so before the tab hears.
    const read = reading({}, factsOf({ head: NEWER }));
    await press(read);
    read.release();
    for (const run of [heard, read]) {
      expect((await run.ended('refused')).state).toMatchObject({
        refusal: { kind: 'newerPush', newer: { from: HEAD, to: NEWER } },
      });
      expect(run.sent).toEqual([]);
    }
    // Its tab hears of it at once, too.
    expect([heard.readAnew(), read.readAnew()]).toEqual([0, 1]);
    // What was last read is from before the head on screen: it's read again, not taken for newer.
    const behind = setup({ facts: factsOf({ head: NEWER }), reread: factsOf() });
    expect((await behind.offers()).merge).toEqual({ kind: 'reading', what: null });
    behind.hold.reads();
    await press(behind);
    behind.release();
    await behind.ended('merged');
  });

  it('ends as soon as its tab hears of a newer push, or shows another revision, whatever it still reads', async () => {
    const heard = reading();
    await press(heard);
    heard.set.latest(NEWER);
    heard.merging.offers(...heard.read());
    expect(heard.published.at(-1)?.state).toMatchObject({
      kind: 'refused',
      refusal: { kind: 'newerPush', newer: { from: HEAD, to: NEWER } },
    });
    const shown = reading();
    await press(shown);
    shown.merging.offers(...shown.read());
    expect(shown.published.at(-1)?.state).toMatchObject({ kind: 'checking' });
    shown.set.onScreen(NEWER);
    shown.merging.offers(...shown.read());
    expect(shown.published.at(-1)?.state).toEqual({
      kind: 'notSent',
      why: 'The revision has changed.',
    });
    for (const run of [heard, shown]) {
      run.release();
      await moment();
      expect(run.sent).toEqual([]);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    }
  });

  it('compared up to a push its tab hasn’t heard of, that’s never said to be older', async () => {
    const run = setup({ facts: factsOf({ head: NEWER }) });
    run.set.onScreen(NEWER);
    expect((await run.offers()).merge).toEqual({ kind: 'reading', what: null });
    run.set.latest(NEWER);
    expect((await run.offers()).merge).toMatchObject({ kind: 'goes', offer: { head: NEWER } });
    // Another push since is newer.
    run.set.latest('d'.repeat(40));
    expect((await run.offers()).merge).toMatchObject({ kind: 'old', shown: NEWER });
  });

  it('never goes as another account, nor once its tab closed', async () => {
    const switched = reading();
    await press(switched);
    switched.set.acting({ kind: 'account', login: 'mira-chen' });
    switched.release();
    expect((await switched.ended('refused')).state).toMatchObject({
      refusal: { kind: 'account' },
    });
    const closed = reading();
    await press(closed);
    closed.set.closed();
    closed.release();
    expect((await closed.ended('notSent')).state).toMatchObject({ why: 'Its tab closed first.' });
    expect([switched.sent, closed.sent]).toEqual([[], []]);
  });

  it('never goes late: 15 seconds on, it says it couldn’t check it in time', async () => {
    const run = reading({ holdFor: 20 });
    await press(run);
    expect((await run.ended('notSent')).state).toMatchObject({ why: 'Couldn’t check it in time.' });
    run.release();
    await moment();
    expect(run.sent).toEqual([]);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('never goes after the computer slept past that, though its timer stood still', async () => {
    const run = reading();
    await press(run);
    run.set.slept(HOUR);
    run.release();
    expect((await run.ended('notSent')).state).toMatchObject({ why: 'Couldn’t check it in time.' });
    await moment();
    expect(run.sent).toEqual([]);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('never goes once the computer slept in its write’s own turn, which reads first', async () => {
    const waits = factsOf(WAITING);
    const { named } = await setup({ facts: waits }).offer('autoMerge');
    const { together } = await onMerged().offer();
    const presses: [Run, Partial<Shown>][] = [
      [asleep(setup), {}],
      [asleep((options) => setup({ facts: waits, ...options })), { kind: 'autoMerge', named }],
      // A chain's bottom layer, before it moves.
      [asleep(onMerged), { together }],
    ];
    for (const [run, change] of presses) {
      expect(await press(run, change)).toMatchObject({ kind: 'held' });
      expect(await run.ended('notSent')).toMatchObject({
        state: { why: 'It took too long.' },
        together: null,
      });
      await moment();
      expect([...run.sent, ...run.auto, ...run.moves]).toEqual([]);
      expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
    }
  });

  it('merges nothing where it slept once a chain’s bottom layer had moved, and says where that is', async () => {
    const { together } = await onMerged().offer();
    const run = asleep(onMerged, 2);
    await press(run, { together });
    expect(await run.ended('notSent')).toMatchObject({
      state: { why: 'It took too long.' },
      together: { phase: 'stopped', text: '#138’s base branch is now main.' },
    });
    await moment();
    expect(run.sent).toEqual([]);
    expect(run.moves.map((move) => move.pr)).toEqual([138]);
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });

  it('goes no later when it isn’t held: a merge, a queue entry, auto-merge, or one past the rules', async () => {
    const queued = factsOf({ queueRequired: true });
    const presses: [Run, Asked][] = [
      [asleep(setup), 'merge'],
      [asleep((options) => setup({ facts: queued, ...options })), 'merge'],
      [asleep((options) => setup({ facts: factsOf(WAITING), ...options })), 'autoMerge'],
      [asleep((options) => setup({ facts: factsOf(REVIEW_OWED), ...options })), 'override'],
      [asleep(onMerged), 'merge'],
    ];
    for (const [run, asked] of presses) {
      const offer = await run.offer(asked);
      expect(run.confirm(offer, SQUASH, '138')).toEqual({ kind: 'sent' });
      expect((await run.ended('notSent')).state).toMatchObject({ why: 'It took too long.' });
      await moment();
      expect([...run.sent, ...run.auto, ...run.moves]).toEqual([]);
      expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
    }
  });

  it('never goes once its account is signed out, or removed', async () => {
    const gone: ['refused' | 'notSent', (run: Run) => void, Record<string, unknown>][] = [
      ['refused', (run) => run.set.signedOut(), { refusal: { kind: 'signedOut' } }],
      // Its tab acts as nobody by then, or as another account.
      [
        'refused',
        (run) => run.set.acting({ kind: 'anonymous' }),
        { refusal: { kind: 'account', text: ACCOUNT_CHANGED } },
      ],
      // GitHub says so first.
      [
        'notSent',
        (run) => run.set.refuses(new GithubError({ kind: 'unauthorized', message: '' })),
        { why: 'rozed-bot is signed out.' },
      ],
    ];
    for (const [kind, change, state] of gone) {
      const run = reading();
      await press(run);
      change(run);
      run.release();
      expect((await run.ended(kind)).state).toMatchObject(state);
      await moment();
      expect(run.sent).toEqual([]);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    }
  });

  it('is taken back until it goes, and not after', async () => {
    const run = reading({ submitted: silent });
    await press(run);
    const { key } = run.published[0]!;
    expect(run.merging.letGo(key)).toBe('all');
    expect(run.published.at(-1)?.state).toEqual({ kind: 'notSent', why: '' });
    run.release();
    await moment();
    expect(run.sent).toEqual([]);
    // Pressed again once it's read, it goes.
    run.set.facts(factsOf());
    const again = await run.offer();
    expect(run.confirm(again)).toEqual({ kind: 'sent' });
    expect(run.merging.letGo(again.key)).toBe('left');
    expect(run.published.at(-1)?.state).toEqual({ kind: 'sending' });
    expect(run.sent).toHaveLength(1);
  });

  it('has a key of its own each time it’s made, under the same offer, so none is taken for one seen', async () => {
    const run = setup();
    const offer = await run.offer();
    run.set.facts(factsOf({}, { leftOut: ['pullRequest.reviews'] }));
    run.hold.reads();
    const pressed = () => {
      const kept = run.confirm(offer);
      if (kept.kind !== 'held') throw new Error(`not held: ${JSON.stringify(kept)}`);
      return kept.key;
    };
    const first = pressed();
    run.merging.letGo(first);
    const second = pressed();
    expect(new Set([offer.key, first, second]).size).toBe(3);
    // It fails under the second's, which the reader hasn't seen.
    run.set.offline();
    run.release();
    expect(await run.ended('refused')).toMatchObject({
      key: second,
      state: { refusal: { kind: 'offline' } },
    });
    expect(run.sent).toEqual([]);
  });

  it('is one a pull request', async () => {
    const run = reading();
    await press(run);
    expect(await press(run)).toMatchObject({
      kind: 'refused',
      refusal: { kind: 'busy' },
    });
    run.release();
    await run.ended('merged');
    expect(run.sent).toHaveLength(1);
  });

  it('is never a merge past the rules, whose list must be whole before its number is typed', async () => {
    const run = setup({ facts: factsOf(REVIEW_OWED) });
    const offer = await run.offer('override');
    run.set.facts(factsOf(REVIEW_OWED, { leftOut: ['pullRequest.reviews'] }));
    expect((await run.offers()).override).toMatchObject({ kind: 'reading' });
    expect(run.confirm(offer, SQUASH, '138')).toMatchObject({ kind: 'again' });
    expect([run.sent, run.published]).toEqual([[], []]);
    // Nor does the window have a way to ask it.
    expect(shownSchema.safeParse({ ...shownOf(), kind: 'override' }).success).toBe(false);
  });

  it('gets the time any write gets as Lo quits, and is never sent by a Lo started again', async () => {
    const quick = reading();
    await press(quick);
    setTimeout(() => quick.release(), 5);
    await quit(quick, 5_000);
    expect(quick.sent).toHaveLength(1);

    const kept = database();
    const run = reading({ kept });
    await press(run);
    expect((await quit(run, 1)).kept).toMatchObject([{ unsent: true }]);
    const next = startedAgain({ kept });
    expect((await next.ended('notSent')).state).toMatchObject({
      why: 'It wasn’t sent before Lo quit.',
    });
    await moment();
    expect([run.sent, next.sent]).toEqual([[], []]);

    // Killed, it had no time to say so.
    const killed = database();
    await press(reading({ kept: killed }));
    await startedAgain({ kept: killed }).ended('notSent');
  });
});

/** #138, alone, as the stacks have it, whose commits' other holders are `known`. */
const sharing = (known: CommitsKnown): Forest => ({ ...forestOf('main'), commits: () => known });

describe('a press while Lo is still reading whose commits it takes', () => {
  it('is offered at once, and is held till that’s read, and then goes', async () => {
    const run = setup({ forest: sharing('reading') });
    const offer = await run.offer();
    expect(offer).toMatchObject({ kind: 'merge', commits: 'reading' });
    const kept = run.confirm(offer);
    const [checking] = run.published;
    expect(checking?.state).toEqual({ kind: 'checking' });
    expect(kept).toEqual({ kind: 'held', key: checking?.key });
    await moment();
    expect(run.sent).toEqual([]);
    run.set.forest(sharing('read'));
    run.set.facts(factsOf());
    expect(await run.ended('merged')).toMatchObject({ key: checking?.key });
    expect(run.sent).toHaveLength(1);
  });

  it('never goes once Lo can’t tell, which the reader hasn’t seen, and goes when pressed again', async () => {
    const run = setup({ forest: sharing('reading') });
    const offer = await run.offer();
    run.confirm(offer);
    run.set.forest(sharing('unread'));
    run.set.facts(factsOf());
    expect((await run.ended('notSent')).state).toEqual({
      kind: 'notSent',
      why: 'It may include commits from other open pull requests Lo couldn’t read.',
    });
    expect([run.sent, run.turns.busy(PULL.repo, [138])]).toEqual([[], []]);
    // The panel says so by now, under a key of its own.
    const next = await run.offer();
    expect(next).toMatchObject({ commits: 'unread' });
    expect(next.key).not.toBe(offer.key);
    expect(run.confirm(next)).toEqual({ kind: 'sent' });
  });

  it('asks for another look, sending nothing, where that turned up right before the press', async () => {
    for (const commits of ['reading', 'read'] as const) {
      const run = setup({ forest: sharing(commits) });
      const offer = await run.offer();
      run.set.forest(sharing('unread'));
      expect(run.confirm(offer)).toEqual({
        kind: 'again',
        why: 'It may include commits from other open pull requests Lo couldn’t read.',
      });
      expect([run.sent, run.published]).toEqual([[], []]);
    }
  });

  it('keeps its key as that’s read, and goes where the reader was told Lo can’t tell and by now it can', async () => {
    const run = setup({ forest: sharing('reading') });
    const { key } = await run.offer();
    run.set.forest(sharing('read'));
    expect(await run.offer()).toMatchObject({ key, commits: 'read' });
    const unread = setup({ forest: sharing('unread') });
    const offer = await unread.offer();
    unread.set.forest(sharing('read'));
    expect(unread.confirm(offer)).toEqual({ kind: 'sent' });
  });

  it('is held for auto-merge too, and a merge past the rules waits for it before its button', async () => {
    const waits = setup({ facts: factsOf(WAITING), forest: sharing('reading') });
    expect(waits.confirm(await waits.offer('autoMerge'))).toMatchObject({ kind: 'held' });
    await moment();
    expect(waits.auto).toEqual([]);
    const owed = setup({ facts: factsOf(REVIEW_OWED), forest: sharing('reading') });
    expect((await owed.offers()).override).toEqual({ kind: 'reading', what: null });
    owed.set.forest(sharing('unread'));
    const offer = await owed.offer('override');
    expect(offer).toMatchObject({ kind: 'override', commits: 'unread' });
    expect(owed.confirm(offer, SQUASH, '138')).toEqual({ kind: 'sent' });
  });

  it('approves nothing first till that’s read, nor once Lo can’t tell, which the reader hasn’t seen', async () => {
    const run = setup({ facts: reviewing(), forest: sharing('reading') });
    const offer = await run.offer('ship');
    expect(offer).toMatchObject({ kind: 'merge', commits: 'reading' });
    expect(run.confirm(offer)).toMatchObject({ kind: 'held' });
    expect(run.published.at(-1)).toMatchObject({ state: { kind: 'checking' }, approval: 'waits' });
    await moment();
    expect([run.approved, run.sent]).toEqual([[], []]);
    run.set.forest(sharing('read'));
    run.set.facts(reviewing());
    expect(await run.ended('merged')).toMatchObject({ approval: 'done' });
    expect([run.approved.length, run.sent.length]).toEqual([1, 1]);

    // Pressed before Lo knew where it sits, too.
    const unread = setup({ facts: reviewing(), forest: sharing('reading') });
    unread.hold.place();
    const alone = aloneIn(unread);
    expect(alone.commits).toBe('reading');
    await press(unread, alone);
    unread.release();
    unread.set.forest(sharing('unread'));
    unread.set.facts(reviewing());
    expect(await unread.ended('notSent')).toMatchObject({
      approval: 'waits',
      state: { why: 'It may include commits from other open pull requests Lo couldn’t read.' },
    });
    expect([unread.approved, unread.sent]).toEqual([[], []]);
    // The panel says so by now.
    expect(unread.confirm(await unread.offer('ship'))).toEqual({ kind: 'sent' });

    // Auto-merge on already takes what it takes: only the approval goes from here, and at once.
    const autoMerge = { method: 'SQUASH', enabledBy: 'jun-park' };
    const facts = reviewing({ ...CHECKING, autoMerge });
    const on = setup({ facts, forest: sharing('reading') });
    expect(on.confirm(await on.offer('ship'))).toEqual({ kind: 'sent' });
  });

  it('pressed before Lo knew where it sits, waits for it the same way', async () => {
    const run = reading({ forest: sharing('reading') });
    await press(run);
    run.release();
    await moment();
    expect([run.sent, run.published.at(-1)?.state.kind]).toEqual([[], 'checking']);
    run.set.forest(sharing('read'));
    run.set.facts(factsOf());
    await run.ended('merged');
  });
});

describe('how it ends', () => {
  it('follows a merge GitHub was already running, and never sends it again', async () => {
    const run = setup({
      submitted: () =>
        Promise.resolve({
          kind: 'alreadyRunning',
          uuid: UUID,
          answer: answer('pending', { uuid: UUID, merge_method: 'merge' }),
        }),
    });
    const plan = await run.offer();
    run.confirm(plan);
    const done = await run.ended('merged');
    expect(done.already).toBe(true);
    expect(run.sent).toHaveLength(1);
    // GitHub merged with its own method, not the one asked for.
    expect(run.remembered).toEqual([]);
    // The turn is given back once it ended.
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('can’t tell after a lost answer, sends nothing again, and settles by reading the pull request', async () => {
    const run = setup({
      submitted: () =>
        Promise.reject(
          new GithubError({ kind: 'network', failure: 'lost', message: 'read ECONNRESET' }),
        ),
    });
    const plan = await run.offer();
    run.confirm(plan);
    const unknown = await run.ended('unknown');
    expect(unknown.state).toMatchObject({
      why: 'noAnswer',
      askAgain: false,
      text: 'GitHub didn’t respond.',
    });

    // Asked again, the pull request is read again; it's open, which settles nothing.
    run.merging.askAgain(plan.key);
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.state).toMatchObject({ kind: 'unknown', shows: 'open' }),
    );
    expect(run.sent).toHaveLength(1);
  });

  it.each<[string, Setup, object]>([
    ['is still merging it', { followFor: 0 }, { why: 'stillPending', askAgain: true }],
    [
      'says something Lo doesn’t know',
      { results: [answer({ unknown: 'held' })] },
      { why: 'status', text: 'held', askAgain: true },
    ],
  ])('can’t tell where GitHub %s, and can ask it again', async (_, options, state) => {
    const run = setup(options);
    run.confirm(await run.offer());
    expect((await run.ended('unknown')).state).toMatchObject(state);
    expect(run.sent).toHaveLength(1);
  });

  it('holds the pull request after a lost answer until a read made after it ended settles it', async () => {
    const run = setup({
      submitted: () =>
        Promise.reject(
          new GithubError({ kind: 'network', failure: 'lost', message: 'read ECONNRESET' }),
        ),
    });
    const plan = await run.offer();
    // The reads made after it ended wait.
    run.hold.reads();
    run.confirm(plan);
    await run.ended('unknown');
    expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
    const second = await run.offer();
    expect(run.confirm(second)).toMatchObject({
      refusal: { kind: 'unsettled', text: 'Merge not confirmed' },
    });

    // "Ask GitHub again", which the refusal offers, is that read: once it's answered, the pull
    // request may merge again.
    run.release();
    run.merging.askAgain(second.key);
    await vi.waitFor(() => expect(run.turns.busy(PULL.repo, [138])).toEqual([]));
    expect(run.published.at(-1)?.state).toMatchObject({ kind: 'unknown', shows: 'open' });
    const third = await run.offer();
    expect(run.confirm(third)).toEqual({ kind: 'sent' });
    expect(run.sent).toHaveLength(2);
  });

  it('lets the pull request go though its account’s tab keeps no read of it, as once its repository’s account is switched', async () => {
    const run = setup({ submitted: lost });
    const plan = await run.offer();
    run.hold.reads();
    run.confirm(plan);
    await run.ended('unknown');
    // Its tab acts as another account: the poller lets go of its reads, unanswered.
    run.set.tabRead(false);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
    run.release();
    await vi.waitFor(() => expect(run.turns.busy(PULL.repo, [138])).toEqual([]));
    expect(run.published.at(-1)?.state).toMatchObject({ kind: 'unknown', shows: 'open' });
    expect(run.sent).toHaveLength(1);

    // Any account may merge it now.
    run.set.tabRead(true);
    const again = await run.offer();
    expect(run.confirm(again)).toEqual({ kind: 'sent' });
    expect(run.sent).toHaveLength(2);
  });

  it('settled once, says what becomes of one still open as its tab reads it', async () => {
    const run = setup({ submitted: lost, reread: factsOf({ state: 'OPEN' }) });
    const plan = await run.offer();
    run.confirm(plan);
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.state).toMatchObject({ kind: 'unknown', shows: 'open' }),
    );
    run.set.facts(factsOf({ state: 'MERGED' }));
    run.emit({ kind: 'read', pull: PULL, name: MERGE_FACTS.name });
    expect(run.published.at(-1)?.state.kind).toBe('merged');
  });

  it('reads again after a wait when the read that would settle a lost answer fails', async () => {
    vi.useFakeTimers();
    try {
      const run = setup({ submitted: lost, letGo: true, readsFail: 2 });
      const plan = await run.offer();
      expect(run.confirm(plan)).toEqual({ kind: 'sent' });
      await vi.advanceTimersByTimeAsync(100);
      expect(run.published.at(-1)?.state.kind).toBe('unknown');
      expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
      expect(run.once()).toBe(3);
      // Settled, it's read no more.
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(run.once()).toBe(3);
      expect(run.sent).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up on a lost answer, and says why, once GitHub doesn’t show the account the pull request any more', async () => {
    vi.useFakeTimers();
    try {
      const refusals = [
        [
          { kind: 'notFound', message: 'Not Found' },
          'It doesn’t exist, or rozed-bot can’t see it.',
        ],
        [
          { kind: 'ssoRequired', message: '', url: undefined },
          'rozed-dev requires single sign-on.',
        ],
        [{ kind: 'unauthorized', message: '' }, 'rozed-bot is signed out.'],
      ] as const;
      for (const [detail, text] of refusals) {
        const run = setup({ submitted: lost, letGo: true });
        const plan = await run.offer();
        run.set.refuses(new GithubError(detail));
        expect(run.confirm(plan)).toEqual({ kind: 'sent' });
        await vi.advanceTimersByTimeAsync(100);
        // Once may be a slip.
        expect(run.once()).toBe(1);
        expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
        expect(run.published.at(-1)?.state).toMatchObject({ text: 'GitHub didn’t respond.' });
        await vi.advanceTimersByTimeAsync(10_000);
        expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
        expect(run.published.at(-1)?.state).toMatchObject({ kind: 'unknown', text, shows: null });
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        expect(run.once()).toBe(2);
        // Asked to check again, it's read again, and settles once the account can see it.
        run.set.refuses(undefined);
        run.merging.askAgain(plan.key);
        await vi.advanceTimersByTimeAsync(0);
        expect(run.published.at(-1)?.state).toMatchObject({
          kind: 'unknown',
          text: 'GitHub didn’t respond.',
          shows: 'open',
        });
        expect(run.sent).toHaveLength(1);
        // Any account may merge it now.
        run.set.tabRead(true);
        const again = await run.offer();
        expect(run.confirm(again)).toEqual({ kind: 'sent' });
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('whose answer was lost says its account was removed, and holds the pull request no more', async () => {
    const run = setup({ submitted: lost });
    const plan = await run.offer();
    run.hold.reads();
    run.confirm(plan);
    await run.ended('unknown');
    run.merging.removed('someone-else');
    expect(run.published.at(-1)?.state).toMatchObject({ why: 'noAnswer' });
    expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
    run.merging.removed('Rozed-Bot');
    expect(run.published.at(-1)?.state).toEqual(REMOVED);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    // The read that would have settled it says nothing any more.
    const said = run.published.length;
    run.release();
    await moment();
    expect(run.published).toHaveLength(said);
    run.merging.dismiss(plan.key);
    expect(run.merging.list()).toEqual([]);
  });

  it('on its way as its account is removed says so only if its answer is lost', async () => {
    let answers!: (answer: Submitted | GithubError) => void;
    const submitted = () =>
      new Promise<Submitted>((resolve, reject) => {
        answers = (each) => (each instanceof GithubError ? reject(each) : resolve(each));
      });
    const run = setup({ submitted });
    run.confirm(await run.offer());
    run.merging.removed('rozed-bot');
    expect(run.published.at(-1)?.state.kind).toBe('sending');
    answers(new GithubError({ kind: 'network', failure: 'lost', message: 'read ECONNRESET' }));
    expect((await run.ended('unknown')).state).toEqual(REMOVED);
    await vi.waitFor(() => expect(run.turns.busy(PULL.repo, [138])).toEqual([]));

    const went = setup({ submitted });
    went.confirm(await went.offer());
    went.merging.removed('rozed-bot');
    answers({ kind: 'accepted', uuid: UUID, answer: answer('pending', { uuid: UUID }) });
    await went.ended('merged');
  });

  it('that a read showed merged, or still open, stands so, or says so, as its account is removed', async () => {
    const merged = setup({ submitted: lost, reread: factsOf({ state: 'MERGED' }) });
    merged.confirm(await merged.offer());
    await merged.ended('merged');
    const said = merged.published.length;
    merged.merging.removed('rozed-bot');
    expect(merged.published).toHaveLength(said);

    const open = setup({ submitted: lost, reread: factsOf({ state: 'OPEN' }) });
    open.confirm(await open.offer());
    await vi.waitFor(() => expect(open.published.at(-1)?.state).toMatchObject({ shows: 'open' }));
    open.merging.removed('rozed-bot');
    expect(open.published.at(-1)?.state).toEqual(REMOVED);
  });

  it('goes on reading to settle a lost answer when GitHub refuses the account but once', async () => {
    vi.useFakeTimers();
    try {
      const run = setup({ submitted: lost, letGo: true });
      const plan = await run.offer();
      const hidden = new GithubError({ kind: 'notFound', message: 'Not Found' });
      run.set.refuses(hidden);
      run.confirm(plan);
      await vi.advanceTimersByTimeAsync(100);
      run.set.refuses(new GithubError({ kind: 'api', status: 502, message: '', errors: [] }));
      await vi.advanceTimersByTimeAsync(10_000);
      run.set.refuses(hidden);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(run.once()).toBe(3);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
      run.set.refuses(undefined);
      await vi.advanceTimersByTimeAsync(40_000);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
      expect(run.published.at(-1)?.state).toMatchObject({ kind: 'unknown', shows: 'open' });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['it gives up on', false],
    ['a read then settles', true],
  ])('forgets a lost answer %s that the reader dismissed', async (_what, reads) => {
    vi.useFakeTimers();
    try {
      const run = setup({ submitted: lost, letGo: true });
      const plan = await run.offer();
      run.set.refuses(new GithubError({ kind: 'notFound', message: 'Not Found' }));
      run.confirm(plan);
      await vi.advanceTimersByTimeAsync(100);
      run.merging.dismiss(plan.key);
      const said = run.published.length;
      expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
      if (reads) run.set.refuses(undefined);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
      expect(run.merging.list(run.window.page())).toEqual([]);
      expect(run.published).toHaveLength(said);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends nothing again after a lost answer, however long Lo goes on', async () => {
    vi.useFakeTimers();
    try {
      const run = setup({ submitted: lost });
      const plan = await run.offer();
      run.confirm(plan);
      await run.ended('unknown');
      run.merging.askAgain(plan.key);
      // Past every wait the merge and its reads have, and the polls'.
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(run.sent).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('settles a lost answer as merged once a read shows it merged', async () => {
    const run = setup({
      submitted: () =>
        Promise.reject(
          new GithubError({ kind: 'api', status: 502, message: 'Bad gateway', errors: [] }),
        ),
      reread: factsOf({ state: 'MERGED' }),
    });
    const plan = await run.offer();
    // The read the plan was made from: it's that one Lo acts on.
    run.confirm(plan);
    await run.ended('merged');
    expect(run.sent).toHaveLength(1);
  });

  it('says why a proxy that asks to sign in kept it from being sent', async () => {
    const run = setup({
      submitted: () =>
        Promise.reject(
          new GithubError({
            kind: 'network',
            failure: 'refused',
            message: 'Your proxy asks Lo to sign in (ERR_PROXY_AUTH_REQUESTED).',
          }),
        ),
    });
    const plan = await run.offer();
    run.confirm(plan);
    const done = await run.ended('refused');
    // A proxy's refusal can't be told from a certificate's: what it said is behind Details.
    expect(done.state).toMatchObject({
      refusal: {
        kind: 'network',
        text: '',
        details: "couldn't reach GitHub: Your proxy asks Lo to sign in (ERR_PROXY_AUTH_REQUESTED).",
      },
    });
  });

  it('says why GitHub refused it, in the core’s words, and offers the newer push for a moved head', async () => {
    const run = setup({
      // As the poller answers GitHub's 400.
      submitted: () => Promise.resolve({ refusal: 'headMoved' }),
    });
    const plan = await run.offer();
    run.confirm(plan);
    const done = await run.ended('refused');
    expect(done.state).toEqual({
      kind: 'refused',
      refusal: {
        kind: 'headMoved',
        text: 'This revision is out of date.',
        rules: [],
        until: null,
        newer: { from: HEAD, to: null },
      },
    });
  });
});

/** #138 waiting on `ci`, still running: what auto-merge waits for. */
const WAITING: Partial<MergeFacts['pullRequest']> = {
  mergeState: 'BLOCKED',
  checksPending: true,
  checks: [
    { kind: 'checkRun', name: 'ci', status: 'IN_PROGRESS', conclusion: undefined, url: undefined },
  ],
};

/** #138 with auto-merge on, waiting on `ci`, which the account may turn off. */
const AUTO_ON: Partial<MergeFacts['pullRequest']> = {
  ...WAITING,
  autoMerge: { method: 'SQUASH', enabledBy: 'rozed-bot' },
  viewerCanDisableAutoMerge: true,
};

describe('auto-merge', () => {
  it('goes once, as one request in the pull request’s turn, with the head on screen and the method chosen', async () => {
    const run = setup({ facts: factsOf(WAITING) });
    const plan = await run.offer('autoMerge');
    expect(plan).toMatchObject({ kind: 'autoMerge', head: HEAD, base: 'main' });
    expect(run.confirm(plan)).toEqual({ kind: 'sent' });
    expect(run.auto).toEqual([
      [
        'on',
        'PR_138',
        { expectedHead: HEAD, into: { branch: 'main', known: 'default' }, method: 'SQUASH' },
      ],
    ]);
    expect(await run.ended('autoMergeOn')).toMatchObject({ key: plan.key, number: 138 });
    expect(run.sent).toEqual([]);
    // Its turn is given back once GitHub answered.
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    expect(run.confirm(plan)).toMatchObject({ refusal: { kind: 'gone' } });
  });

  it('on a branch with a merge queue is "Merge when ready", by the queue’s method, and may join it at once', async () => {
    const run = setup({
      facts: factsOf({ ...WAITING, base: 'e4/queued', queueRequired: true, queueMethod: 'SQUASH' }),
      // GitHub answers a queue's auto-merge with a merge commit, whatever the queue does.
      autoOn: () => Promise.resolve(autoState('MERGE', true)),
    });
    const plan = await run.offer('autoMerge');
    expect(plan).toMatchObject({ kind: 'whenReady', method: 'SQUASH', base: 'e4/queued' });
    run.confirm(plan);
    await run.ended('enqueued');
  });

  it('isn’t offered for a pull request nothing blocks: that merges as it is', async () => {
    const run = setup();
    expect(await run.offers()).toMatchObject({
      autoMerge: { kind: 'status' },
      merge: { kind: 'goes', offer: { kind: 'merge' } },
    });
  });

  it('that GitHub won’t turn on because it can merge now has it read again, for the panel to offer the merge', async () => {
    const run = setup({
      facts: factsOf(WAITING),
      autoOn: () => Promise.resolve({ refusal: 'canMergeNow' }),
    });
    run.confirm(await run.offer('autoMerge'));
    expect((await run.ended('refused')).state).toMatchObject({
      refusal: { kind: 'canMergeNow', text: '#138 can merge now.' },
    });
    expect(run.factsReadAgain()).toBe(1);
    run.set.facts(factsOf());
    expect(run.confirm(await run.offer())).toEqual({ kind: 'sent' });
    await run.ended('merged');
  });

  it('asks again, sending nothing, when what it waits for changed by the press', async () => {
    const run = setup({ facts: factsOf(WAITING) });
    const offer = await run.offer('autoMerge');
    expect(offer.named?.blockers.map((blocker) => blocker.kind)).toEqual(['check']);
    run.set.facts(factsOf({ ...WAITING, reviewDecision: 'REVIEW_REQUIRED' }));
    expect(run.confirm(offer)).toEqual({
      kind: 'again',
      why: 'What auto-merge waits for has changed.',
    });
    expect((await run.offer('autoMerge')).named?.blockers.map((blocker) => blocker.kind)).toEqual([
      'approvals',
      'check',
    ]);
    expect(run.auto).toEqual([]);
  });

  it('refused as not allowed says so in GitHub’s words, and gives the turn back', async () => {
    const run = setup({
      facts: factsOf(WAITING),
      autoOn: () => Promise.resolve({ refusal: 'autoMergeNotAllowed' }),
    });
    run.confirm(await run.offer('autoMerge'));
    expect((await run.ended('refused')).state).toMatchObject({
      refusal: {
        kind: 'autoMergeNotAllowed',
        text: 'rozed-dev/e2e doesn’t allow auto-merge.',
      },
    });
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('turns off at once, asking nothing, in the pull request’s turn', async () => {
    const run = setup({ facts: factsOf(AUTO_ON) });
    expect(await run.merging.autoMergeOff(ID, 'rozed-bot')).toEqual({ kind: 'sent' });
    expect(run.auto).toEqual([['off', 'PR_138', undefined]]);
    expect(await run.ended('autoMergeOff')).toMatchObject({ number: 138 });
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('turns off only as the account its tab showed', async () => {
    const run = setup({ facts: factsOf(AUTO_ON) });
    run.set.acting({ kind: 'account', login: 'elle-kzn' });
    expect(await run.merging.autoMergeOff(ID, 'rozed-bot')).toMatchObject({
      refusal: { kind: 'account', text: ACCOUNT_CHANGED },
    });
    expect(run.auto).toEqual([]);
  });

  /** What the watch read of it, on a push. */
  const READ = { facts: factsOf(AUTO_ON), pullRequestId: 'PR_138' };

  it('turns off what the watch undoes as the account that turned it on, whoever the tab acts as', async () => {
    let off: ((state: AutoMergeState) => void) | undefined;
    const run = setup({
      facts: factsOf(AUTO_ON),
      autoOff: () => new Promise((resolve) => (off = resolve)),
    });
    run.set.acting({ kind: 'account', login: 'elle-kzn' });
    // Its tab acts as another account, so the poller of the one that turned it on keeps nothing.
    run.set.tabRead(false);
    expect(
      run.merging.turnOffWatched(PULL, 'rozed-bot', run.poller, () => undefined, READ),
    ).toEqual({ kind: 'sent' });
    expect(run.auto).toEqual([['off', 'PR_138', undefined]]);
    expect(run.under()).toEqual([{ as: 'undo', login: 'rozed-bot' }]);
    off?.(autoState(undefined));
    await run.ended('autoMergeOff');
    expect(run.under()).toEqual([]);

    // The watch keeps its own, so a Lo started again says nothing of it here.
    const kept = database();
    const unheard = setup({ kept, facts: factsOf(AUTO_ON), autoOff: silent });
    unheard.merging.turnOffWatched(PULL, 'rozed-bot', unheard.poller, () => undefined, READ);
    expect(kept.prepare('SELECT key FROM merge_pressed').all()).toEqual([]);

    const switching = setup({ facts: factsOf(AUTO_ON), switching: true });
    expect(
      switching.merging.turnOffWatched(PULL, 'rozed-bot', switching.poller, () => undefined, READ),
    ).toMatchObject({ refusal: { kind: 'busy' } });
    expect(switching.auto).toEqual([]);
  });

  it('turned off after it joined the queue says it merges once the queue’s checks pass', async () => {
    const run = setup({
      facts: factsOf(AUTO_ON),
      autoOff: () => Promise.resolve(autoState(undefined, true)),
    });
    await run.merging.autoMergeOff(ID, 'rozed-bot');
    expect((await run.ended('refused')).state).toMatchObject({
      refusal: {
        kind: 'queued',
        text: '#138 is already in the merge queue.',
      },
    });
  });

  it('waits for a merge under way, and a merge waits for it', async () => {
    const run = setup({ facts: factsOf(AUTO_ON), autoOff: () => new Promise(() => undefined) });
    expect(await run.merging.autoMergeOff(ID, 'rozed-bot')).toEqual({ kind: 'sent' });
    expect(run.turns.take(PULL.repo, [138])).toEqual({ busy: 138 });
    expect(await run.merging.autoMergeOff(ID, 'rozed-bot')).toMatchObject({
      refusal: { kind: 'busy' },
    });
    expect(run.auto).toHaveLength(1);
  });

  it('says why it isn’t on where GitHub refused the account itself, and can be pressed again', async () => {
    const refused = new GithubError({ kind: 'unauthorized', message: 'Bad credentials' });
    const run = setup({ facts: factsOf(WAITING), autoOn: () => Promise.reject(refused) });
    run.confirm(await run.offer('autoMerge'));
    expect((await run.ended('refused')).state).toMatchObject({ refusal: { kind: 'unauthorized' } });
    expect(run.published.map(({ state }) => state.kind)).not.toContain('unknown');
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('can’t tell after a lost answer, or one that doesn’t say, sends nothing again, and settles by reading the pull request', async () => {
    for (const [why, autoOn] of [
      ['noAnswer', lost],
      ['status', () => Promise.resolve(autoState(undefined))],
    ] as const) {
      const run = setup({ facts: factsOf(WAITING), reread: factsOf(AUTO_ON), autoOn });
      run.hold.reads();
      run.confirm(await run.offer('autoMerge'));
      expect((await run.ended('unknown')).state).toMatchObject({ why });
      expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
      run.release();
      await run.ended('autoMergeOn');
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
      expect(run.auto).toHaveLength(1);
    }
  });
});

/** #138 waiting on a review GitHub requires, which the account may merge past. */
const REVIEW_OWED: Partial<MergeFacts['pullRequest']> = {
  mergeState: 'BLOCKED',
  reviewDecision: 'REVIEW_REQUIRED',
  viewerCanMergeAsAdmin: true,
};

describe('a merge past the rules', () => {
  it('goes only with the number typed, bypassing the rules, with the method chosen', async () => {
    const run = setup({ facts: factsOf(REVIEW_OWED) });
    const offer = await run.offer('override');
    expect(offer).toMatchObject({ kind: 'override', head: HEAD });
    const choice: Choice = { method: 'SQUASH', title: 'Typed', message: '' };
    for (const typed of [undefined, '', '13']) {
      expect(run.confirm(offer, choice, typed)).toMatchObject({
        refusal: { kind: 'typed', text: 'Type 138 first.' },
      });
    }
    // Not typed right, it's still offered.
    expect(run.confirm(offer, choice, '138')).toEqual({ kind: 'sent' });
    expect(run.sent).toEqual([
      expect.objectContaining({
        sha: HEAD,
        method: 'SQUASH',
        commitTitle: 'Typed',
        bypassRules: true,
      }),
    ]);
    await run.ended('merged');
  });

  it('asks again, sending nothing, when a rule it would skip appeared by the press', async () => {
    const run = setup({ facts: factsOf(REVIEW_OWED) });
    const offer = await run.offer('override');
    expect(offer.named?.blockers.map((blocker) => blocker.kind)).toEqual(['approvals']);
    run.set.facts(factsOf({ ...REVIEW_OWED, checksPending: true, checks: WAITING.checks ?? [] }));
    expect(run.confirm(offer, SQUASH, '138')).toEqual({
      kind: 'again',
      why: 'The rules it bypasses have changed.',
    });
    expect(run.sent).toEqual([]);
    const next = await run.offer('override');
    expect(next.named?.blockers.map((blocker) => blocker.kind)).toEqual(['approvals', 'check']);
    // The new one goes only with the number typed again.
    expect(run.confirm(next)).toMatchObject({ refusal: { kind: 'typed' } });
    expect(run.confirm(next, SQUASH, '138')).toEqual({ kind: 'sent' });
  });

  it('goes nowhere, and is offered anew, when a rule Lo hadn’t read yet joined what it would skip', async () => {
    const now = factsOf({ ...REVIEW_OWED, checksPending: true, checks: WAITING.checks ?? [] });
    const run = setup({ facts: factsOf(REVIEW_OWED), rules: now });
    expect(run.confirm(await run.offer('override'), SQUASH, '138')).toEqual({ kind: 'sent' });
    expect((await run.ended('refused')).state).toMatchObject({
      refusal: { kind: 'bypassChanged', text: 'The rules it bypasses have changed.' },
    });
    expect(run.sent).toEqual([]);
    const next = await run.offer('override');
    expect(next.named?.blockers.map((blocker) => blocker.kind)).toEqual(['approvals', 'check']);
    // What it names now goes, with the number typed again.
    expect(run.confirm(next)).toMatchObject({ refusal: { kind: 'typed' } });
    expect(run.confirm(next, SQUASH, '138')).toEqual({ kind: 'sent' });
    await run.ended('merged');
    expect(run.sent).toHaveLength(1);
  });

  /** A base branch whose rules want the head up to date with it, and its check to pass. */
  const strict: Partial<MergeFacts> = {
    rules: {
      ...noBranchRules('main'),
      rules: [
        {
          kind: 'requiredStatusChecks',
          rule: { strict: true, checks: [{ name: 'ci', app: undefined }] },
        },
      ],
    },
  };

  /** #138 waiting on a review, its check passed. */
  const owed: Partial<MergeFacts['pullRequest']> = {
    ...REVIEW_OWED,
    checks: [
      { kind: 'checkRun', name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS', url: undefined },
    ],
  };

  it('goes from an up-to-date head though its tab closes while the write reads the rules', async () => {
    let close: (() => void) | undefined;
    const run = setup({
      facts: factsOf(owed, strict),
      holds: BASE_TIP,
      meanwhile: () => close?.(),
    });
    close = run.set.closed;
    const offer = await run.offer('override');
    expect(offer.named?.blockers.map((blocker) => blocker.kind)).toEqual(['approvals']);
    expect(run.confirm(offer, SQUASH, '138')).toEqual({ kind: 'sent' });
    await run.ended('merged');
    expect(run.sent).toHaveLength(1);
  });

  it('asks again, sending nothing, when someone merged into a base the head has to hold', async () => {
    // GitHub says `BLOCKED` before and after: only the base branch's tip is another.
    const now = factsOf({ ...owed, baseTip: 'f'.repeat(40) }, strict);
    const run = setup({ facts: factsOf(owed, strict), rules: now, holds: BASE_TIP });
    const offer = await run.offer('override');
    expect(offer.named?.blockers.map((blocker) => blocker.kind)).toEqual(['approvals']);
    expect(run.confirm(offer, SQUASH, '138')).toEqual({ kind: 'sent' });
    expect((await run.ended('refused')).state).toMatchObject({
      refusal: { kind: 'bypassChanged' },
    });
    expect(run.sent).toEqual([]);
    const next = await run.offer('override');
    expect(next.named?.blockers.map((blocker) => blocker.kind).toSorted()).toEqual([
      'approvals',
      'outOfDate',
    ]);
    // Said so, it goes, with the number typed again.
    expect(run.confirm(next, SQUASH, '138')).toEqual({ kind: 'sent' });
    await run.ended('merged');
    expect(run.sent).toHaveLength(1);
  });

  it('is refused once the account may not bypass them, or not with its method', async () => {
    const facts = factsOf(REVIEW_OWED);
    const since = [
      factsOf({ ...REVIEW_OWED, viewerCanMergeAsAdmin: false }),
      { ...facts, repository: { ...facts.repository, squashMergeAllowed: false } },
    ];
    for (const now of since) {
      const run = setup({ facts, rules: now });
      run.confirm(await run.offer('override'), SQUASH, '138');
      expect((await run.ended('refused')).state).toMatchObject({
        refusal: { kind: 'bypassChanged' },
      });
      expect(run.sent).toEqual([]);
    }
  });

  it('isn’t offered to an account GitHub doesn’t let bypass them', async () => {
    const run = setup({ facts: factsOf({ ...REVIEW_OWED, viewerCanMergeAsAdmin: false }) });
    expect((await run.offers()).override).toEqual({ kind: 'status' });
  });
});

/** The base branch asks for one approval, and may drop it on a push. */
function oneApproval(dismissStaleReviews = true): Partial<MergeFacts> {
  const rule = {
    requiredApprovals: 1,
    codeOwnerReview: false,
    conversationResolution: false,
    dismissStaleReviews,
    lastPushApproval: false,
    allowedMethods: undefined,
    requiredReviewers: false,
    extraApprovalForCopilot: false,
  };
  return { rules: { ...noBranchRules('main'), rules: [{ kind: 'pullRequest', rule }] } };
}

/** mira-chen's #138, waiting on one approval, which rozed-bot can give. */
function reviewing(pull: Partial<MergeFacts['pullRequest']> = {}): MergeFacts {
  const theirs = { author: 'mira-chen', viewerDidAuthor: false };
  const owed = { mergeState: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' } as const;
  return factsOf({ ...theirs, ...owed, ...pull }, oneApproval());
}

/** A review of rozed-bot's, on the head unless it says. */
function mine(state: string, commit = HEAD): MergeFacts['pullRequest']['reviews'] {
  return [{ author: 'rozed-bot', state, commit, authorCanPush: true, onBehalfOf: [] }];
}

/** #138's check, still running. */
const CHECKING: Partial<MergeFacts['pullRequest']> = {
  checksPending: true,
  checks: WAITING.checks ?? [],
};

/** An approval on its way, whose answer a test gives. */
function approving() {
  const { promise, resolve } = Promise.withResolvers<Approved>();
  return { approve: () => promise, says: resolve };
}

/** Presses approve and ship in a new run with `options`, for a write of `kind`, and says under which key. */
async function pressShip(
  kind: JobView['kind'],
  options: Setup,
): Promise<{ run: Run; key: string }> {
  const run = setup(options);
  const offer = await run.offer('ship');
  expect(offer.kind).toBe(kind);
  expect(run.confirm(offer)).toEqual({ kind: 'sent' });
  return { run, key: offer.key };
}

/** That nothing merges, or would, after `run`'s approval, and nothing is kept, or held, for it. */
async function mergesNothing(run: Run): Promise<void> {
  await moment();
  expect([run.sent, run.auto]).toEqual([[], []]);
  expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  expect(run.under()).toEqual([]);
  expect(run.pressed.list()).toEqual([]);
}

/** How a press the reader took back stands. */
const TAKEN_BACK = { kind: 'notSent', why: '' };

/** What GitHub answers to a merge: it refuses the first, and takes the next. */
function refusedOnce(): () => Promise<Submitted | MergeRefusal> {
  const answers: (Submitted | MergeRefusal)[] = [{ refusal: 'other', message: 'Try again.' }];
  const taken = answer('pending', { uuid: UUID });
  return () => Promise.resolve(answers.shift() ?? { kind: 'accepted', uuid: UUID, answer: taken });
}

/** Your pending review of `head`, with `comments` in it. */
function pendingOn(head: string, comments: number) {
  return { id: 'PRR_1', commit: { oid: head }, comments: { totalCount: comments } };
}

/** What `run`'s panel says it does with your approval first, while Lo reads what else it takes. */
function aloneIn(run: Run): Shown {
  const { ship } = run.merging.offers(...run.read());
  if (ship.kind !== 'reading' || !ship.alone) throw new Error('Nothing is being read.');
  return ship.alone;
}

describe('approve and ship', () => {
  it('names what it approves with, and what follows as GitHub should have it by then', async () => {
    const plain = await setup({ facts: reviewing() }).offer('ship');
    const approval = { again: false, comments: null, summary: false, alone: false };
    expect(plain).toMatchObject({ kind: 'merge', head: HEAD, base: 'main', named: null, approval });

    const pendingReview = pendingOn(HEAD, 2);
    const pending = setup({ facts: reviewing({ pendingReview }), summary: 'text' });
    expect((await pending.offer('ship')).approval).toEqual({
      ...approval,
      comments: 2,
      summary: true,
    });
    const dismissed = setup({ facts: reviewing({ reviews: mine('DISMISSED') }) });
    expect((await dismissed.offer('ship')).approval).toEqual({ ...approval, again: true });

    // Its check is all that's left once you've approved.
    const checking = await setup({ facts: reviewing(CHECKING) }).offer('ship');
    expect(checking.kind).toBe('autoMerge');
    expect(checking.named?.blockers.map(({ kind }) => kind)).toEqual(['check']);

    // Auto-merge someone turned on merges it: nothing follows from here.
    const autoMerge = { method: 'SQUASH', enabledBy: 'jun-park' };
    const on = await setup({ facts: reviewing({ ...CHECKING, autoMerge }) }).offer('ship');
    expect(on).toMatchObject({ kind: 'autoMerge', approval: { alone: true } });
  });

  it('isn’t offered where there’s nothing to approve, or the merge wouldn’t follow', async () => {
    const without = [
      factsOf({ mergeState: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' }, oneApproval()),
      reviewing({ reviews: mine('APPROVED') }),
      reviewing({ draft: true }),
      reviewing({ mergeable: 'CONFLICTING', mergeState: 'DIRTY' }),
      reviewing({ pendingReview: pendingOn(NEWER, 1) }),
    ];
    for (const facts of without) {
      expect((await setup({ facts }).offers()).ship).toEqual({ kind: 'status' });
    }
    // Its merge would take #137 with it, which you haven't approved.
    const above = stacked({
      facts: { ...reviewing({ base: 'merge/8/stack-1' }), stack: IN_STACK },
    });
    expect((await above.offers()).ship).toEqual({ kind: 'no', why: '#137 would merge too' });
  });

  it('says what it approves while Lo still reads where it sits, and pressed then, approves nothing until that’s read', async () => {
    const run = setup({ facts: reviewing() });
    run.hold.place();
    const alone = aloneIn(run);
    expect(alone).toMatchObject({
      kind: 'merge',
      head: HEAD,
      together: null,
      approval: { again: false, comments: null, summary: false, alone: false },
    });
    expect(await press(run, alone)).toMatchObject({ kind: 'held' });
    expect(run.published.at(-1)).toMatchObject({ state: { kind: 'checking' }, approval: 'waits' });
    await moment();
    expect([run.approved, run.sent]).toEqual([[], []]);
    run.release();
    expect(await run.ended('merged')).toMatchObject({ approval: 'done' });
    expect([run.approved.length, run.sent.length]).toEqual([1, 1]);
  });

  it('held, approves nothing once the computer slept as it went, and merges nothing where it slept after that', async () => {
    // In the approval's own turn, then in the merge's.
    for (const [sleeps, approval] of [
      [1, 'waits'],
      [2, 'done'],
    ] as const) {
      const run = asleep((options) => setup({ facts: reviewing(), ...options }), sleeps);
      run.hold.place();
      await press(run, aloneIn(run));
      run.release();
      expect(await run.ended('notSent')).toMatchObject({
        approval,
        state: { why: 'It took too long.' },
      });
      await moment();
      expect([run.approved.length, run.sent.length]).toEqual([sleeps - 1, 0]);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    }
  });

  it('pressed before it’s all read, approves nothing where that isn’t all there is to it', async () => {
    const pending = setup({ facts: reviewing() });
    pending.hold.place();
    await press(pending, aloneIn(pending));
    pending.set.facts(reviewing({ pendingReview: pendingOn(HEAD, 1) }));
    // Its merge would take #137 with it.
    const above = stacked({
      facts: { ...reviewing({ base: 'merge/8/stack-1' }), stack: IN_STACK },
    });
    above.hold.place();
    await press(above, aloneIn(above));
    const found = [
      [pending, 'Your pending review has changed.'],
      [above, '#137 would merge too'],
    ] as const;
    for (const [run, why] of found) {
      run.release();
      expect(await run.ended('notSent')).toMatchObject({ state: { why }, approval: 'waits' });
      expect([run.approved, run.sent]).toEqual([[], []]);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    }
  });

  it('held, approves nothing once its tab hears of a newer push, whatever Lo still reads', async () => {
    const run = setup({ facts: reviewing() });
    run.hold.place();
    await press(run, aloneIn(run));
    run.set.latest(NEWER);
    run.merging.offers(...run.read());
    expect(run.published.at(-1)).toMatchObject({
      state: { kind: 'refused', refusal: { newer: { from: HEAD, to: NEWER } } },
      approval: 'waits',
    });
    run.release();
    await moment();
    expect([run.approved, run.sent]).toEqual([[], []]);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('compared up to a push its tab hasn’t heard of, approves nothing before it has, and nothing held for the one before', async () => {
    const run = setup({ facts: reviewing({ head: NEWER }) });
    run.set.onScreen(NEWER);
    // Nothing says what it would approve, so it can't be pressed.
    expect((await run.offers()).ship).toEqual({ kind: 'reading', what: null });
    run.set.latest(NEWER);
    expect(await run.offer('ship')).toMatchObject({ kind: 'merge', head: NEWER });

    const held = setup({ facts: reviewing() });
    held.hold.place();
    await press(held, aloneIn(held));
    held.set.onScreen(NEWER);
    held.merging.offers(...held.read());
    expect(held.published.at(-1)).toMatchObject({
      state: { kind: 'notSent', why: 'The revision has changed.' },
      approval: 'waits',
    });
    held.release();
    await moment();
    expect([held.approved, held.sent]).toEqual([[], []]);
    expect(held.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('takes the pending comments the panel had, held or not', async () => {
    const pendingReview = pendingOn(HEAD, 2);
    const ids = ['PRRC_1', 'PRRC_2'];
    const run = setup({ facts: reviewing({ pendingReview }) });
    const offer = await run.offer('ship');
    run.merging.confirm(offer.key, SQUASH, { pending: ids });
    const held = setup({ facts: reviewing({ pendingReview }) });
    held.hold.place();
    await held.merging.hold(ID, aloneIn(held), { title: '', message: '' }, ids);
    held.release();
    for (const each of [run, held]) {
      await each.ended('merged');
      expect(each.approved).toEqual([[ID, HEAD, { count: 2, ids }]]);
    }
  });

  it('approves, and sends the merge once GitHub has taken that, holding its turn from the press', async () => {
    const { approve, says } = approving();
    const run = setup({ facts: reviewing(), approve });
    expect(run.confirm(await run.offer('ship'), { ...SQUASH, title: 'Typed' })).toEqual({
      kind: 'sent',
    });
    expect(run.approved).toEqual([[ID, HEAD, { count: 0, ids: [] }]]);
    expect(run.published.at(-1)).toMatchObject({ state: { kind: 'sending' }, approval: 'now' });
    expect(run.sent).toEqual([]);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
    // Its account isn't switched meanwhile, and a Lo that died here would say it never went.
    expect(run.under()).toEqual([{ as: 'run', login: 'rozed-bot' }]);
    expect(run.pressed.list()).toMatchObject([{ unsent: true }]);

    says({ kind: 'approved' });
    expect(await run.ended('merged')).toMatchObject({ kind: 'merge', approval: 'done' });
    expect(run.sent).toEqual([
      expect.objectContaining({
        sha: HEAD,
        method: 'SQUASH',
        commitTitle: 'Typed',
        bypassRules: false,
      }),
    ]);
    expect(run.approved).toHaveLength(1);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    expect(run.under()).toEqual([]);
    expect(run.pressed.list()).toEqual([]);
  });

  it('has the merge ask whether GitHub counts the approval, and a merge by itself ask nothing', async () => {
    const run = setup({ facts: reviewing() });
    run.confirm(await run.offer('ship'));
    await run.ended('merged');
    // It doesn't show it yet, as the write's own turn finds out.
    expect(run.counted).toEqual([false]);

    const shown = setup({ facts: reviewing() });
    const offer = await shown.offer('ship');
    shown.confirm(offer);
    const settled = { mergeState: 'CLEAN', reviewDecision: 'APPROVED' } as const;
    shown.set.facts(reviewing({ ...settled, reviews: mine('APPROVED') }));
    await shown.ended('merged');
    expect(shown.counted).toEqual([true]);

    const alone = setup();
    alone.confirm(await alone.offer());
    await alone.ended('merged');
    expect(alone.counted).toEqual([undefined]);
  });

  it('goes on though its tab closes while GitHub takes the approval', async () => {
    for (const [facts, kind] of [
      [reviewing(), 'merged'],
      [reviewing(CHECKING), 'autoMergeOn'],
      [reviewing({ ...CHECKING, queueRequired: true }), 'autoMergeOn'],
    ] as const) {
      const { approve, says } = approving();
      const run = setup({ facts, approve });
      run.confirm(await run.offer('ship'));
      run.set.closed();
      // The poller lets go of all it read of it.
      run.set.tabRead(false);
      says({ kind: 'approved' });
      expect(await run.ended(kind)).toMatchObject({ approval: 'done' });
      expect(run.sent.length + run.auto.length).toBe(1);
      expect(run.auto.map(([, id]) => id)).toEqual(kind === 'merged' ? [] : ['PR_138']);
    }
    // Where Lo can't say of which pull request it would turn on auto-merge, it approves nothing.
    const unnamed = setup({ facts: reviewing(CHECKING), unnamed: true });
    expect(unnamed.confirm(await unnamed.offer('ship'))).toMatchObject({
      refusal: { kind: 'unread', text: 'The merge status isn’t read yet.' },
    });
    expect(unnamed.approved).toEqual([]);
  });

  describe.each([
    ['your approval is on its way', 'APPROVE', 'Your approval is still being submitted'],
    ['another review of yours is', 'COMMENT', 'Your last review is still being submitted'],
    ['Lo can’t tell of your last one', 'unsure', 'Your last review isn’t confirmed'],
  ] as const)('while %s', (_, review, why) => {
    it('says so, sends and keeps nothing, and is offered again once that’s over', async () => {
      const run = setup({ facts: reviewing() });
      const offer = await run.offer('ship');
      run.set.review(review);
      expect((await run.offers()).ship).toEqual({ kind: 'no', why });
      // Pressed before the panel had heard.
      expect(run.confirm(offer)).toEqual({ kind: 'again', why });
      await moment();
      expect([run.approved, run.published, run.pressed.list()]).toEqual([[], [], []]);
      run.set.review(undefined);
      run.confirm(await run.offer('ship'));
      await run.ended('merged');
    });

    it('held, doesn’t merge, and says why only until that’s over', async () => {
      const run = setup({ facts: reviewing() });
      run.merging.list({ listening: () => true });
      run.hold.place();
      await press(run, aloneIn(run));
      run.set.review(review);
      run.release();
      const { state, approval } = await run.ended('notSent');
      expect([state, approval]).toEqual([{ kind: 'notSent', why }, undefined]);
      await run.offers();
      expect(run.published.at(-1)?.state).toEqual(state);
      run.set.review(undefined);
      await run.offers();
      expect(run.published.at(-1)?.state).toEqual(TAKEN_BACK);
      expect([run.approved, run.sent, run.pressed.list()]).toEqual([[], [], []]);
      const said = run.published.length;
      await run.offers();
      expect(run.published).toHaveLength(said);
    });
  });

  it('goes on saying why it didn’t go for anything else, whatever becomes of your review', async () => {
    const above = { ...reviewing({ base: 'merge/8/stack-1' }), stack: IN_STACK };
    const run = stacked({ facts: above });
    run.hold.place();
    await press(run, aloneIn(run));
    run.release();
    const said = await run.ended('notSent');
    for (const review of ['APPROVE', undefined] as const) {
      run.set.review(review);
      await run.offers();
    }
    expect(run.published.at(-1)).toEqual(said);
  });

  it('merges nothing once 30 seconds have passed since the press, held or not, and offers the merge', async () => {
    for (const facts of [reviewing(), reviewing(CHECKING)]) {
      const { approve, says } = approving();
      const run = setup({ facts, approve });
      run.confirm(await run.offer('ship'));
      run.set.slept(HOUR);
      says({ kind: 'approved' });
      expect(await run.ended('notSent')).toMatchObject({
        approval: 'done',
        state: { why: 'It took too long.' },
      });
      await moment();
      expect([run.sent, run.auto, run.watched]).toEqual([[], [], []]);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
      const { ship, merge, autoMerge } = await run.offers();
      expect(ship).toEqual({ kind: 'status' });
      expect([merge.kind, autoMerge.kind]).toContain('goes');
    }
    // By the clock from the press, whatever Lo still read then.
    for (const [taking, kind] of [
      [19_000, 'merged'],
      [20_000, 'notSent'],
    ] as const) {
      const { approve, says } = approving();
      const run = setup({ facts: reviewing(), approve });
      run.hold.place();
      await press(run, aloneIn(run));
      run.set.slept(10_000);
      run.release();
      await vi.waitFor(() => expect(run.approved).toHaveLength(1));
      run.set.slept(taking);
      says({ kind: 'approved' });
      expect(await run.ended(kind)).toMatchObject({ approval: 'done' });
      expect(run.sent).toHaveLength(kind === 'merged' ? 1 : 0);
    }
  });

  it('gives what’s left the same 30 seconds, from its own press', async () => {
    const submitted = refusedOnce();
    const run = asleep((options) => setup({ facts: reviewing(), submitted, ...options }), 3);
    run.confirm(await run.offer('ship'));
    await run.ended('refused');
    // The computer sleeps while the merge waits for GitHub to count the approval.
    run.confirm(await run.offer());
    expect(await run.ended('notSent')).toMatchObject({ state: { why: 'It took too long.' } });
    await moment();
    expect([run.approved.length, run.sent.length]).toEqual([1, 1]);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('gives a merge in auto-merge’s place no longer than the press had', async () => {
    for (const [answered, kind] of [
      [999, 'merged'],
      [11_000, 'notSent'],
    ] as const) {
      const { approve, says } = approving();
      const on = Promise.withResolvers<MergeRefusal>();
      const run = setup({ facts: reviewing(CHECKING), approve, autoOn: () => on.promise });
      run.confirm(await run.offer('ship'));
      run.set.slept(29_000);
      says({ kind: 'approved' });
      await vi.waitFor(() => expect(run.auto).toHaveLength(1));
      run.set.slept(answered);
      on.resolve({ refusal: 'canMergeNow' });
      expect(await run.ended(kind)).toMatchObject({ kind: 'merge', approval: 'done' });
      await moment();
      expect(run.sent).toHaveLength(kind === 'merged' ? 1 : 0);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    }
  });

  it('never approves twice: once GitHub took the approval, only what’s left is offered, until a read says it was dismissed', async () => {
    const down = new GithubError({ kind: 'network', failure: 'offline', message: 'ENOTFOUND' });
    const failures: (() => Promise<MergeRefusal>)[] = [
      () => Promise.resolve({ refusal: 'autoMergeNotAllowed' }),
      () => Promise.reject(down),
    ];
    for (const fails of failures) {
      const answers = [fails];
      const autoOn = () => answers.shift()?.() ?? Promise.resolve(autoState('SQUASH'));
      const run = setup({ facts: reviewing(CHECKING), autoOn });
      const offer = await run.offer('ship');
      run.confirm(offer);
      expect(await run.ended('refused')).toMatchObject({ approval: 'done' });
      // GitHub doesn't show it yet, or shows it and hasn't counted it.
      for (const reviews of [[], mine('APPROVED')]) {
        run.set.facts(reviewing({ ...CHECKING, reviews }));
        expect((await run.offers()).ship).toEqual({ kind: 'status' });
        expect(run.confirm(offer)).toMatchObject({ refusal: { kind: 'gone' } });
      }
      const left = await run.offer('autoMerge');
      expect(left.named?.blockers.map(({ kind }) => kind)).toEqual(['check']);
      run.confirm(left);
      await run.ended('autoMergeOn');
      expect([run.approved.length, run.auto.length]).toEqual([1, 2]);
      // Your approval goes with it all the same, so it's watched as the first was.
      expect(run.watched).toHaveLength(2);
      expect(run.watched[1]).toMatchObject({
        shipped: { head: HEAD },
        heard: [autoState('SQUASH')],
      });
      run.set.facts(reviewing({ ...CHECKING, reviews: mine('DISMISSED') }));
      expect((await run.offer('ship')).approval).toMatchObject({ again: true });
    }

    // The merge that's left still waits for GitHub to count the approval.
    const merge = setup({ facts: reviewing(), submitted: refusedOnce() });
    merge.confirm(await merge.offer('ship'));
    await merge.ended('refused');
    expect((await merge.offers()).ship).toEqual({ kind: 'status' });
    merge.confirm(await merge.offer());
    await merge.ended('merged');
    expect([merge.approved.length, merge.sent.length]).toEqual([1, 2]);
    expect(merge.counted).toEqual([false, false]);
  });

  it('past the rules, skips none that the approval settles, and waits for no count of it', async () => {
    const run = setup({
      facts: reviewing(CHECKING),
      autoOn: () => Promise.resolve({ refusal: 'autoMergeNotAllowed' }),
    });
    run.confirm(await run.offer('ship'));
    await run.ended('refused');
    run.set.facts(reviewing({ ...CHECKING, viewerCanMergeAsAdmin: true }));
    const offer = await run.offer('override');
    expect(offer.named?.blockers.map(({ kind }) => kind)).toEqual(['check']);
    run.confirm(offer, SQUASH, '138');
    await run.ended('merged');
    expect(run.sent).toMatchObject([{ bypassRules: true }]);
    expect(run.counted).toEqual([undefined]);
  });

  it('stops at an approval that isn’t taken, saying why, and sends nothing', async () => {
    const why = 'Authors can’t approve their own pull request.';
    let onGithub: { onGithub?: true } = {};
    const run = setup({
      facts: reviewing(),
      approve: () => Promise.resolve({ kind: 'refused', why, ...onGithub }),
    });
    run.confirm(await run.offer('ship'));
    expect(await run.ended('refused')).toMatchObject({
      approval: 'failed',
      state: { refusal: { kind: 'notApproved', text: why } },
    });
    // Where only github.com can take it, that's said too.
    onGithub = { onGithub: true };
    run.confirm(await run.offer('ship'));
    const there = { state: { refusal: { kind: 'pendingUnread', text: why } } };
    await vi.waitFor(() => expect(run.published.at(-1)).toMatchObject(there));
    expect(run.sent).toEqual([]);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    // Nothing was approved, so it can be pressed again.
    expect((await run.offers()).ship).toMatchObject({ kind: 'goes' });

    // Someone pushed by then: that's why, and it names both.
    const { approve, says } = approving();
    const pushed = setup({ facts: reviewing(), approve });
    pushed.confirm(await pushed.offer('ship'));
    pushed.set.latest(NEWER);
    says({ kind: 'refused', why: 'The revision isn’t the latest.' });
    expect((await pushed.ended('refused')).state).toMatchObject({
      refusal: { kind: 'newerPush', newer: { from: HEAD, to: NEWER } },
    });

    // With its tab closed by then, nothing says there was one.
    const later = approving();
    const closed = setup({ facts: reviewing(), approve: later.approve });
    closed.confirm(await closed.offer('ship'));
    closed.set.closed();
    later.says({ kind: 'refused', why });
    expect((await closed.ended('refused')).state).toMatchObject({
      refusal: { kind: 'notApproved', text: why },
    });
  });

  it('says no more of an approval it couldn’t tell of once another merge was pressed', async () => {
    for (const kind of ['refused', 'approved'] as const) {
      const run = setup({
        facts: reviewing(),
        approve: () => Promise.resolve({ kind: 'unknown', why: 'GitHub didn’t respond.' }),
      });
      run.confirm(await run.offer('ship'));
      await run.ended('unknown');
      // Someone else approved it meanwhile.
      run.set.facts(factsOf());
      const plan = await run.offer();
      run.confirm(plan);
      await run.ended('merged');
      const said = run.published.length;
      run.settle(kind === 'approved' ? { kind } : { kind, why: 'GitHub said no.' });
      await moment();
      expect(run.published).toHaveLength(said);
      expect(run.merging.list()).toMatchObject([{ key: plan.key, state: { kind: 'merged' } }]);
    }
  });

  it('sends nothing after an approval it can’t tell of, though it’s found taken once asked again', async () => {
    const run = setup({
      facts: reviewing(),
      approve: () => Promise.resolve({ kind: 'unknown', why: 'GitHub didn’t respond.' }),
    });
    const offer = await run.offer('ship');
    run.confirm(offer);
    expect(await run.ended('unknown')).toMatchObject({
      approval: 'unknown',
      state: { why: 'approval', text: 'GitHub didn’t respond.', askAgain: true },
    });
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    // GitHub may have it: nothing approves meanwhile, once the reader dismissed it either.
    const nothing = { kind: 'no', why: 'Your last review isn’t confirmed' };
    expect((await run.offers()).ship).toEqual(nothing);
    expect(run.merging.askAgain(offer.key)).toBe(true);
    expect(run.looks()).toBe(1);
    // It still can't tell: said again, for the button to stop waiting.
    const said = run.published.length;
    run.settle({ kind: 'unknown', why: 'GitHub didn’t respond.' });
    await vi.waitFor(() => expect(run.published.length).toBeGreaterThan(said));
    expect(run.published.at(-1)?.approval).toBe('unknown');

    run.merging.askAgain(offer.key);
    run.settle({ kind: 'approved' });
    expect(await run.ended('refused')).toMatchObject({
      approval: 'done',
      state: { refusal: { kind: 'approvedLate' } },
    });
    expect(run.sent).toEqual([]);
    // Kept for a Lo started again before the reader is told.
    expect(run.pressed.list()).toMatchObject([{ approved: NOW }]);
    // Pressed again, only what's left goes.
    expect((await run.offers()).ship).toEqual({ kind: 'status' });
    run.confirm(await run.offer());
    await run.ended('merged');
    expect([run.approved.length, run.sent.length]).toEqual([1, 1]);
  });

  it('says its account was removed of an approval it can’t tell of, and waits for no more of it', async () => {
    const run = setup({
      facts: reviewing(),
      approve: () => Promise.resolve({ kind: 'unknown', why: 'GitHub didn’t respond.' }),
    });
    const offer = await run.offer('ship');
    run.confirm(offer);
    await run.ended('unknown');
    run.merging.removed('rozed-bot');
    expect(run.published.at(-1)).toMatchObject({ approval: 'unknown', state: REMOVED });
    // The review feature looks for it no more either, and says so once.
    run.settle({ kind: 'unknown', why: 'GitHub didn’t respond.' });
    await moment();
    const said = run.published.length;
    expect(run.published.at(-1)?.state).toEqual(REMOVED);
    // The same account, added again, approves it: nothing of the press before.
    run.settle({ kind: 'approved' });
    await moment();
    expect(run.published).toHaveLength(said);
    run.merging.dismiss(offer.key);
    expect(run.merging.list()).toEqual([]);
  });

  it('asks again, approving nothing, when your pending review changed by the press', async () => {
    const run = setup({ facts: reviewing() });
    const offer = await run.offer('ship');
    run.set.facts(reviewing({ pendingReview: pendingOn(HEAD, 1) }));
    expect(run.confirm(offer)).toEqual({ kind: 'again', why: 'Your pending review has changed.' });
    // Its check started since, so auto-merge would follow, not a merge.
    const started = setup({ facts: reviewing() });
    const before = await started.offer('ship');
    started.set.facts(reviewing(CHECKING));
    expect(started.confirm(before)).toEqual({
      kind: 'again',
      why: 'What follows your approval has changed.',
    });
    for (const each of [run, started]) expect(each.approved).toEqual([]);
  });

  it('doesn’t go while a file that goes with it is on its way in, or another merge write runs', async () => {
    const why = 'A file is still uploading.';
    const uploading = setup({ facts: reviewing(), uploading: why });
    expect(uploading.confirm(await uploading.offer('ship'))).toMatchObject({
      refusal: { kind: 'uploading', text: why },
    });
    const busy = setup({ facts: reviewing() });
    const offer = await busy.offer('ship');
    busy.turns.take(PULL.repo, [138]);
    expect(busy.confirm(offer)).toMatchObject({ refusal: { kind: 'busy' } });
    for (const each of [uploading, busy]) expect(each.approved).toEqual([]);
  });

  it('turns auto-merge on, kept for the watch with the head approved', async () => {
    const run = setup({ facts: reviewing(CHECKING) });
    run.confirm(await run.offer('ship'));
    expect(await run.ended('autoMergeOn')).toMatchObject({ kind: 'autoMerge', approval: 'done' });
    expect(run.auto).toMatchObject([['on', 'PR_138', { expectedHead: HEAD, method: 'SQUASH' }]]);
    expect(run.watched).toEqual([
      {
        shipped: { login: 'rozed-bot', pull: PULL, head: HEAD, base: 'main', method: 'SQUASH' },
        heard: [autoState('SQUASH')],
      },
    ]);
    // Turned on without an approval of that head, a push merges with nothing of yours.
    const older = reviewing({ ...CHECKING, reviews: mine('APPROVED', NEWER) });
    for (const facts of [factsOf(WAITING), older]) {
      const alone = setup({ facts });
      alone.confirm(await alone.offer('autoMerge'));
      await alone.ended('autoMergeOn');
      expect(alone.watched).toEqual([]);
    }
  });

  it('turns auto-merge on by itself for a head you approved before, kept for the watch too', async () => {
    const reviews = mine('APPROVED');
    const facts = reviewing({ ...CHECKING, reviews, reviewDecision: 'APPROVED' });
    const run = setup({ facts });
    const offer = await run.offer('autoMerge');
    run.confirm(offer);
    // Pressed before all of it was read, too.
    const held = reading({}, facts);
    await press(held, { kind: 'autoMerge', named: offer.named });
    held.release();
    const shipped = { login: 'rozed-bot', pull: PULL, head: HEAD, base: 'main', method: 'SQUASH' };
    for (const each of [run, held]) {
      expect((await each.ended('autoMergeOn')).approval).toBeUndefined();
      expect(each.watched).toEqual([{ shipped, heard: [autoState('SQUASH')] }]);
    }
    // Its answer lost, it may be on: the watch hears that, not that it was refused.
    const unsure = setup({ facts, autoOn: lost });
    unsure.confirm(await unsure.offer('autoMerge'));
    await vi.waitFor(() => expect(unsure.watched).toEqual([{ shipped, heard: ['lost'] }]));
  });

  it('leaves auto-merge off where it can’t be watched, saying so and why, after an approval and by itself', async () => {
    const unwatched = 'database or disk is full';
    const refusal = {
      kind: 'unwatched',
      text: 'It couldn’t be watched for later pushes.',
      details: unwatched,
    };
    const first = setup({ facts: reviewing(CHECKING), unwatched });
    first.confirm(await first.offer('ship'));
    expect(await first.ended('refused')).toMatchObject({ approval: 'done', state: { refusal } });
    expect(first.approved).toHaveLength(1);

    const reviews = mine('APPROVED');
    const facts = reviewing({ ...CHECKING, reviews, reviewDecision: 'APPROVED' });
    const alone = setup({ facts, unwatched });
    const offer = await alone.offer('autoMerge');
    expect(alone.confirm(offer)).toMatchObject({ kind: 'refused', refusal });
    // Held first, it's `jobs` that says so.
    const held = reading({ unwatched }, facts);
    await press(held, { kind: 'autoMerge', named: offer.named });
    held.release();
    expect((await held.ended('refused')).state).toMatchObject({ refusal });
    for (const run of [first, alone, held]) {
      expect([run.auto, run.sent, run.turns.busy(PULL.repo, [138])]).toEqual([[], [], []]);
    }
  });

  it('says that what follows an approval couldn’t be sent, whatever fails before it goes', async () => {
    const { approve, says } = approving();
    const run = setup({ facts: reviewing(), approve });
    run.confirm(await run.offer('ship'));
    vi.spyOn(run.jobs, 'merge').mockImplementation(() => {
      throw new Error('boom');
    });
    says({ kind: 'approved' });
    expect(await run.ended('refused')).toMatchObject({
      approval: 'done',
      state: { refusal: { kind: 'failed', text: 'It couldn’t be sent.', details: 'boom' } },
    });
    expect([run.sent, run.turns.busy(PULL.repo, [138])]).toEqual([[], []]);
    expect(run.merging.list()).toMatchObject([{ approval: 'done', state: { kind: 'refused' } }]);
  });

  it('merges, once, where GitHub won’t turn auto-merge on as it can merge now', async () => {
    const run = setup({
      facts: reviewing(CHECKING),
      autoOn: () => Promise.resolve({ refusal: 'canMergeNow' }),
    });
    run.confirm(await run.offer('ship'));
    expect(await run.ended('merged')).toMatchObject({ kind: 'merge', approval: 'done' });
    expect(run.sent).toEqual([expect.objectContaining({ sha: HEAD, method: 'SQUASH' })]);
    expect(run.watched[0]?.heard).toEqual([{ refused: { refusal: 'canMergeNow' } }]);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('only approves where auto-merge is on already', async () => {
    const autoMerge = { method: 'SQUASH', enabledBy: 'jun-park' };
    const run = setup({ facts: reviewing({ ...CHECKING, autoMerge }) });
    run.confirm(await run.offer('ship'));
    expect(await run.ended('autoMergeOn')).toMatchObject({ approval: 'done' });
    expect(run.approved).toHaveLength(1);
    expect([run.auto, run.sent, run.watched]).toEqual([[], [], []]);
  });

  describe('cancelled', () => {
    /** What each follows an approval with, by what GitHub needs next. */
    const FOLLOWS: [kind: JobView['kind'], facts: () => MergeFacts][] = [
      ['merge', () => reviewing()],
      ['enqueue', () => reviewing({ queueRequired: true })],
      ['autoMerge', () => reviewing(CHECKING)],
      ['whenReady', () => reviewing({ ...CHECKING, queueRequired: true })],
    ];

    it('before its approval leaves, approves and merges nothing, and can be pressed again', async () => {
      for (const [kind, facts] of FOLLOWS) {
        const { run, key } = await pressShip(kind, { facts: facts(), approvalQueued: true });
        run.merging.list(run.window.page());
        expect(run.merging.letGo(key)).toBe('all');
        // Said at once, though its turn is still to come.
        expect(run.published.at(-1)).toMatchObject({ state: TAKEN_BACK, approval: 'waits' });
        await mergesNothing(run);
        expect(run.approved).toEqual([]);
        expect(run.published.at(-1)).toMatchObject({ state: TAKEN_BACK, approval: 'waits' });
        expect((await run.offers()).ship).toMatchObject({ kind: 'goes' });
        // Over, there's nothing left of it to take back.
        expect(run.merging.letGo(key)).toBe('over');
      }
    });

    it('once its approval left, merges nothing after it, and says how GitHub answered that', async () => {
      for (const [kind, facts] of FOLLOWS) {
        const { approve, says } = approving();
        const { run, key } = await pressShip(kind, { facts: facts(), approve });
        run.merging.list(run.window.page());
        expect(run.merging.letGo(key)).toBe('rest');
        expect(run.published.at(-1)).toMatchObject({ state: { kind: 'sending' }, approval: 'now' });
        expect(run.published.at(-1)?.stoppable).toBeUndefined();
        expect(run.merging.letGo(key)).toBe('over');
        // Nothing but that is left of it, for a Lo started again.
        expect(run.pressed.list()).toMatchObject([{ plan: { key, approval: { alone: true } } }]);
        says({ kind: 'approved' });
        await vi.waitFor(() => expect(run.published.at(-1)?.approval).toBe('done'));
        expect(run.published.at(-1)?.state).toEqual(TAKEN_BACK);
        await mergesNothing(run);
        // Only what's left is offered.
        expect((await run.offers()).ship).toEqual({ kind: 'status' });
      }
    });

    it('once its approval left, with Lo quit before GitHub answers, counts that at the next start, or says why not', async () => {
      for (const [kind, facts] of FOLLOWS) {
        /**
         * Cancels it, and has a Lo started again take it up, with GitHub's answer there `before` or
         * `after` the first stopped.
         */
        const startsAgain = async (
          { before, after }: { before?: Approved; after?: Approved },
          more: Setup = {},
        ) => {
          const kept = database();
          const { approve, says } = approving();
          const { run, key } = await pressShip(kind, { facts: facts(), approve, kept });
          run.merging.list(run.window.page());
          expect(run.merging.letGo(key)).toBe('rest');
          run.window.close();
          if (before) says(before);
          await moment();
          run.merging.stop();
          if (after) says(after);
          await moment();
          const next = setup({ facts: facts(), kept, ...more });
          next.merging.resume();
          return next;
        };
        const approved = { kind: 'approved' } as const;
        for (const when of [{ before: approved }, { after: approved }]) {
          const taken = await startsAgain(when);
          // It's the review feature's to count, and nothing's left to say.
          expect(taken.pressed.list()).toEqual([]);
          await moment();
          expect(taken.published).toEqual([]);
        }
        const no = await startsAgain({ before: { kind: 'refused', why: 'GitHub said no.' } });
        expect(await no.ended('refused')).toMatchObject({
          approval: 'failed',
          state: { refusal: { kind: 'notApproved', text: 'GitHub said no.' } },
        });
        // Its answer lost, the review feature says how it went.
        const unheard = await startsAgain({}, { unsure: true });
        await vi.waitFor(() => expect(unheard.pressed.list()).toEqual([]));
        expect(unheard.published).toEqual([]);
      }
    });

    it('once its approval left, says so where GitHub refuses that', async () => {
      const { approve, says } = approving();
      const { run, key } = await pressShip('merge', { facts: reviewing(), approve });
      run.merging.list(run.window.page());
      expect(run.merging.letGo(key)).toBe('rest');
      says({ kind: 'refused', why: 'GitHub said no.' });
      expect(await run.ended('refused')).toMatchObject({
        approval: 'failed',
        state: { refusal: { kind: 'notApproved', text: 'GitHub said no.' } },
      });
      await mergesNothing(run);
    });

    it('while Lo looks for its approval, merges nothing once that’s found', async () => {
      const { approve, says } = approving();
      const { run, key } = await pressShip('merge', { facts: reviewing(), approve });
      run.merging.list(run.window.page());
      expect(run.merging.letGo(key)).toBe('rest');
      says({ kind: 'unknown', why: 'GitHub didn’t respond.' });
      expect(await run.ended('unknown')).toMatchObject({ approval: 'unknown' });
      expect(run.merging.letGo(key)).toBe('over');
      run.merging.askAgain(key);
      run.settle({ kind: 'approved' });
      expect(await run.ended('notSent')).toMatchObject({ state: TAKEN_BACK, approval: 'done' });
      await mergesNothing(run);
    });

    it('once GitHub took its approval, gives up what waits for its turn, and gives the turn back', async () => {
      for (const [kind, facts] of FOLLOWS) {
        const { run, key } = await pressShip(kind, { facts: facts(), queued: true });
        run.merging.list(run.window.page());
        await vi.waitFor(() => expect(run.published.at(-1)?.approval).toBe('done'));
        expect(run.published.at(-1)?.state).toEqual({ kind: 'sending' });
        expect(run.merging.letGo(key)).toBe('rest');
        expect(run.published.at(-1)?.state).toEqual(TAKEN_BACK);
        await mergesNothing(run);
        expect([run.approved.length, run.gaveUp()]).toEqual([1, 1]);
        expect(run.published.at(-1)).toMatchObject({ state: TAKEN_BACK, approval: 'done' });
      }
    });

    it('once GitHub took its approval, moves none of the layers on it, and gives their turns back', async () => {
      const run = chained({ facts: reviewing(), queued: true });
      run.merging.list(run.window.page());
      const offer = await run.offer('ship');
      expect(offer.together).toMatchObject({ kind: 'chain', before: null });
      run.confirm(offer);
      await vi.waitFor(() => expect(run.published.at(-1)?.approval).toBe('done'));
      expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([138, 139]);
      expect(run.merging.letGo(offer.key)).toBe('rest');
      await mergesNothing(run);
      expect(run.moves).toEqual([]);
      expect(run.turns.busy(PULL.repo, [139])).toEqual([]);
      expect(run.published.at(-1)).toMatchObject({ state: TAKEN_BACK, approval: 'done' });
    });

    it('once the merge left too, says it’s too late, and goes on', async () => {
      for (const [kind, facts, ends] of [
        ['merge', reviewing(), 'merged'],
        ['enqueue', reviewing({ queueRequired: true }), 'enqueued'],
      ] as const) {
        const taken = Promise.withResolvers<Submitted>();
        const submitted = () => taken.promise;
        const { run, key } = await pressShip(kind, { facts, submitted, results: [answer(ends)] });
        await vi.waitFor(() => expect(run.sent).toHaveLength(1));
        expect(run.merging.letGo(key)).toBe('left');
        expect(run.published.at(-1)?.state).toEqual({ kind: 'sending' });
        taken.resolve({ kind: 'accepted', uuid: UUID, answer: answer('pending', { uuid: UUID }) });
        await run.ended(ends);
        expect(run.merging.letGo(key)).toBe('left');
        expect(run.sent).toHaveLength(1);
      }
    });

    it('once auto-merge left too, says it’s too late, and merges nothing in its place', async () => {
      const on = Promise.withResolvers<MergeRefusal>();
      const { run, key } = await pressShip('autoMerge', {
        facts: reviewing(CHECKING),
        autoOn: () => on.promise,
      });
      await vi.waitFor(() => expect(run.auto).toHaveLength(1));
      expect(run.merging.letGo(key)).toBe('left');
      on.resolve({ refusal: 'canMergeNow' });
      expect(await run.ended('refused')).toMatchObject({ approval: 'done' });
      expect(run.merging.letGo(key)).toBe('over');
      await moment();
      expect(run.sent).toEqual([]);
    });

    it('once its approval left, says it’s too late where nothing of Lo’s follows that', async () => {
      const autoMerge = { method: 'SQUASH', enabledBy: 'jun-park' };
      const { approve, says } = approving();
      const { run, key } = await pressShip('autoMerge', {
        facts: reviewing({ ...CHECKING, autoMerge }),
        approve,
      });
      expect(run.merging.letGo(key)).toBe('left');
      says({ kind: 'approved' });
      expect(await run.ended('autoMergeOn')).toMatchObject({ approval: 'done' });
      expect(run.merging.letGo(key)).toBe('left');
      expect(run.published.at(-1)?.state).toEqual({ kind: 'autoMergeOn' });
    });
  });

  it('as Lo quits, waits for the approval and then the merge', async () => {
    const { approve, says } = approving();
    const run = setup({ facts: reviewing(), approve });
    run.confirm(await run.offer('ship'));
    let done = false;
    const finished = run.merging.finish(5_000).then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    says({ kind: 'approved' });
    await finished;
    expect(run.sent).toHaveLength(1);
    expect(run.published.at(-1)?.state.kind).toBe('merged');
  });

  it('with nothing to follow its approval, says nothing at the next start where GitHub took that as Lo quit', async () => {
    const kept = database();
    const { approve, says } = approving();
    const autoMerge = { method: 'SQUASH', enabledBy: 'jun-park' };
    const facts = reviewing({ ...CHECKING, autoMerge });
    const { run } = await pressShip('autoMerge', { facts, approve, kept });
    run.merging.stop();
    says({ kind: 'approved' });
    await moment();
    const next = setup({ facts, kept });
    next.merging.resume();
    await moment();
    expect([next.pressed.list(), next.published]).toEqual([[], []]);
  });

  it('quit before GitHub took the approval, says at the next start that the merge never went', async () => {
    const kept = database();
    const { approve, says } = approving();
    const first = setup({ facts: reviewing(), approve, kept });
    first.confirm(await first.offer('ship'));
    first.merging.stop();
    const next = setup({ facts: reviewing(), kept });
    next.merging.resume();
    const never = { state: { why: 'It wasn’t sent before Lo quit.' } };
    expect(await next.ended('notSent')).toMatchObject({ ...never, approval: 'waits' });
    // Its answer lost by then, only the review feature says whether GitHub took the approval.
    const unsure = setup({ facts: reviewing(), kept, unsure: true });
    unsure.merging.resume();
    const said = await unsure.ended('notSent');
    expect(said).toMatchObject(never);
    expect(said.approval).toBeUndefined();
    // Taken as Lo quit, with nothing sent after it any more, that's said too.
    const late = database();
    const taken = approving();
    const second = setup({ facts: reviewing(), approve: taken.approve, kept: late });
    second.confirm(await second.offer('ship'));
    second.merging.stop();
    says({ kind: 'approved' });
    taken.says({ kind: 'approved' });
    await moment();
    expect([first.sent, second.sent]).toEqual([[], []]);
    const again = setup({ facts: reviewing(), kept: late });
    again.merging.resume();
    expect(await again.ended('notSent')).toMatchObject({ ...never, approval: 'done' });
    expect([next.approved, again.approved]).toEqual([[], []]);
    expect((await next.offers()).ship).toMatchObject({ kind: 'goes' });

    // Refused with no window left to hear it, it's said here, with why: nothing else does.
    const refused = database();
    const closed = setup({
      facts: reviewing(),
      kept: refused,
      approve: () => Promise.resolve({ kind: 'refused', why: 'GitHub said no.' }),
    });
    closed.merging.list(closed.window.page());
    closed.window.close();
    closed.confirm(await closed.offer('ship'));
    await closed.ended('refused');
    const later = setup({ facts: reviewing(), kept: refused });
    later.merging.resume();
    expect(await later.ended('refused')).toMatchObject({
      approval: 'failed',
      state: { refusal: { kind: 'notApproved', text: 'GitHub said no.' } },
    });
  });

  it('quit with nothing to follow the approval, says at the next start only that it never went', async () => {
    const queued = reviewing({ queueRequired: true, inQueue: true });
    const autoMerge = { method: 'SQUASH', enabledBy: 'jun-park' };
    for (const facts of [queued, reviewing({ ...CHECKING, autoMerge })]) {
      const kept = database();
      const first = setup({ facts, approve: approving().approve, kept });
      first.confirm(await first.offer('ship'));
      first.merging.stop();
      expect(first.pressed.list()).toMatchObject([{ plan: { approval: { alone: true } } }]);
      const never = setup({ facts, kept });
      never.merging.resume();
      expect(await never.ended('notSent')).toMatchObject({ approval: 'waits', already: true });
      // Its answer lost, the review feature says how it went, and nothing else was asked for.
      const unsure = setup({ facts, kept, unsure: true });
      unsure.merging.resume();
      await vi.waitFor(() => expect(unsure.pressed.list()).toEqual([]));
      expect(unsure.published).toEqual([]);
      expect(unsure.merging.list()).toEqual([]);
    }
  });
});

/** Presses each of the panel's writes that merge, with no approval first, with what `more` sets up. */
async function pressEach(more: Setup): Promise<{ run: Run; key: string }[]> {
  const runs = [];
  for (const [asked, facts] of [
    ['merge', factsOf()],
    ['merge', factsOf({ queueRequired: true })],
    ['autoMerge', factsOf(WAITING)],
    ['override', factsOf(REVIEW_OWED)],
  ] as const) {
    const run = setup({ facts, ...more });
    run.merging.list(run.window.page());
    const offer = await run.offer(asked);
    expect(run.confirm(offer, SQUASH, '138')).toEqual({ kind: 'sent' });
    runs.push({ run, key: offer.key });
  }
  return runs;
}

/** How each thing `run` said stood, once for as long as it was so, `*` after it while it can be stopped. */
function stops({ published }: Run): string[] {
  const said = published.map(({ state, approval, stoppable }) =>
    [approval, state.kind, stoppable && '*'].filter(Boolean).join(' '),
  );
  return said.filter((each, at) => each !== said[at - 1]);
}

/**
 * What `make` sets up, with you requesting changes, on #138 or `pr`, as a write, its first or its
 * `nth`, reads what it checks.
 */
function requestedAs(make: (options: Setup) => Run, { nth = 1, pr = 138 } = {}): Run {
  let writes = 0;
  const run: Run = make({
    meanwhile: () => {
      writes += 1;
      if (writes === nth) run.set.requested(true, pr);
    },
  });
  return run;
}

/** That nothing of `run`'s merges, or would, and it holds no turn. */
async function sendsNoMerge(run: Run): Promise<void> {
  await moment();
  expect([run.sent, run.auto]).toEqual([[], []]);
  expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
}

describe('once you request changes', () => {
  const REQUESTED = { kind: 'notSent', why: 'You requested changes.' };

  it('no merge, queue entry or auto-merge is offered, or goes, until it didn’t go or was dismissed', async () => {
    const cases: [MergeFacts, Asked][] = [
      [factsOf(), 'merge'],
      [factsOf({ queueRequired: true }), 'merge'],
      [factsOf(WAITING), 'autoMerge'],
    ];
    for (const [facts, asked] of cases) {
      const run = setup({ facts });
      const offer = await run.offer(asked);
      run.set.requested(true);
      const { merge, autoMerge } = await run.offers();
      expect([merge, autoMerge]).toEqual([{ kind: 'status' }, { kind: 'status' }]);
      // Pressed before the panel had heard.
      expect(run.confirm(offer)).toEqual({ kind: 'again', why: 'The merge status has changed.' });
      await moment();
      expect([run.sent, run.auto, run.published]).toEqual([[], [], []]);
      run.set.requested(false);
      expect(run.confirm(await run.offer(asked))).toEqual({ kind: 'sent' });
    }
  });

  it('what was pressed before never goes, held or not, where its turn is still to come', async () => {
    const waits = factsOf(WAITING);
    const { named } = await setup({ facts: waits }).offer('autoMerge');
    const { together } = await onMerged().offer();
    const auto = (options: Setup) => setup({ facts: waits, ...options });
    const queue = (options: Setup) =>
      setup({ facts: factsOf({ queueRequired: true }), ...options });
    const held: [Run, Partial<Shown>][] = [
      [requestedAs(setup), {}],
      [requestedAs(auto), { kind: 'autoMerge', named }],
      // A chain's bottom layer, before it moves.
      [requestedAs(onMerged), { together }],
    ];
    for (const [run, change] of held) await press(run, change);
    const confirmed: [Run, Asked][] = [
      [requestedAs(setup), 'merge'],
      [requestedAs(queue), 'merge'],
      [requestedAs(auto), 'autoMerge'],
      [requestedAs(onMerged), 'merge'],
    ];
    for (const [run, asked] of confirmed) run.confirm(await run.offer(asked));
    for (const [run] of [...held, ...confirmed]) {
      expect(await run.ended('notSent')).toMatchObject({ state: REQUESTED, together: null });
      await sendsNoMerge(run);
      expect(run.moves).toEqual([]);
    }
  });

  it('a press Lo still reads for doesn’t go either, an approval that would take its place included', async () => {
    const plain = reading();
    await press(plain);
    const ship = setup({ facts: reviewing() });
    ship.hold.place();
    await press(ship, aloneIn(ship));
    for (const run of [plain, ship]) {
      run.set.requested(true);
      run.release();
      expect((await run.ended('notSent')).state).toEqual(REQUESTED);
      expect(run.approved).toEqual([]);
      await sendsNoMerge(run);
    }
  });

  it('nothing merges after an approval, or in auto-merge’s place, nor once a chain’s bottom layer moved', async () => {
    const instead: Run = setup({
      facts: reviewing(CHECKING),
      autoOn: () => {
        instead.set.requested(true);
        return Promise.resolve({ refusal: 'canMergeNow' });
      },
    });
    const turn = requestedAs((options) => setup({ facts: reviewing(), ...options }), { nth: 2 });
    for (const run of [instead, turn]) {
      expect(run.confirm(await run.offer('ship'))).toEqual({ kind: 'sent' });
      expect(await run.ended('notSent')).toMatchObject({ state: REQUESTED, approval: 'done' });
      expect([run.approved.length, run.sent]).toEqual([1, []]);
    }
    const chain = requestedAs(onMerged, { nth: 2 });
    chain.confirm(await chain.offer());
    expect(await chain.ended('notSent')).toMatchObject({
      state: REQUESTED,
      together: { phase: 'stopped', text: '#138’s base branch is now main.' },
    });
    await sendsNoMerge(chain);
    expect(chain.moves.map(({ pr }) => pr)).toEqual([138]);
  });

  it('nothing merges past the rules that didn’t name it, and it does where it was named', async () => {
    const owed = factsOf(REVIEW_OWED);
    const since = requestedAs((options) => setup({ facts: owed, ...options }));
    since.confirm(await since.offer('override'), SQUASH, '138');
    expect((await since.ended('refused')).state).toMatchObject({
      refusal: { kind: 'bypassChanged' },
    });
    expect(since.sent).toEqual([]);

    const before = setup({ facts: owed });
    before.set.requested(true);
    before.set.slept(1);
    const offer = await before.offer('override');
    expect(offer.named?.blockers).toContainEqual({ kind: 'changesRequested', by: ['rozed-bot'] });
    before.confirm(offer, SQUASH, '138');
    await before.ended('merged');
  });

  it('a stack doesn’t merge with a layer you requested them on, and a chain does with one it only moves', async () => {
    const stack = requestedAs(stacked, { pr: 137 });
    stack.confirm(await stack.offer());
    expect((await stack.ended('notSent')).state).toEqual({
      kind: 'notSent',
      why: 'You requested changes on #137.',
    });
    expect(stack.sent).toEqual([]);
    const chain = requestedAs(onMerged, { pr: 139 });
    chain.confirm(await chain.offer());
    await vi.waitFor(() => expect(chain.moves.map(({ pr }) => pr)).toEqual([138, 139]));
    expect(chain.sent).toHaveLength(1);
  });

  it('a layer under a stack’s merge says so, and asks again of a press made before it did', async () => {
    const run = stacked();
    run.set.below('APPROVED', 1_000);
    const [offer, reviews] = [
      () => run.offer(),
      ({ together }: Offer) => together?.kind === 'stack' && together.below.map((at) => at.review),
    ];
    const before = await offer();
    expect(reviews(before)).toEqual(['approved']);
    expect(run.stood.at(-1)).toEqual([137, false, 1_000]);
    run.set.requested(true, 137);
    run.set.slept(1);
    expect(reviews(await offer())).toEqual(['youRequestedChanges']);
    const again = { kind: 'again', why: 'Changes were requested on #137.' };
    expect(run.confirm(before)).toEqual(again);
    // Seen, it goes.
    expect(run.confirm(await offer())).toEqual({ kind: 'sent' });

    // Someone else's, once GitHub says so.
    const theirs = stacked();
    theirs.set.below('APPROVED');
    const shown = await theirs.offer();
    theirs.set.below('CHANGES_REQUESTED');
    expect(reviews(await theirs.offer())).toEqual(['changesRequested']);
    expect(theirs.stood.at(-1)).toEqual([137, true, NOW]);
    expect(theirs.confirm(shown)).toEqual(again);
    expect(theirs.confirm(await theirs.offer())).toEqual({ kind: 'sent' });
  });

  it('what has left goes on, and an approval after it merges', async () => {
    const left = setup();
    left.confirm(await left.offer());
    left.set.requested(true);
    await left.ended('merged');

    const run = setup({ facts: reviewing() });
    run.set.requested(true);
    run.set.slept(1);
    expect((await run.offers()).merge).toEqual({ kind: 'status' });
    run.confirm(await run.offer('ship'));
    expect(await run.ended('merged')).toMatchObject({ approval: 'done' });
  });
});

describe('a press says that it’s delayed', () => {
  it('from the start behind another write of the account’s, until it leaves, and never by itself', async () => {
    for (const ahead of [false, true]) {
      for (const { run } of await pressEach({ ahead, submitted: silent, autoOn: silent })) {
        await vi.waitFor(() => expect([...run.sent, ...run.auto]).toHaveLength(1));
        const said = run.published.map(({ delayed, stoppable }) => [delayed, stoppable]);
        const waits = [ahead ? true : undefined, true];
        expect(said.slice(0, -1)).toEqual(said.slice(0, -1).map(() => waits));
        expect([said.length > 1, said.at(-1)]).toEqual([true, [undefined, undefined]]);
      }
    }
  });

  it('as its approval is taken where a write is ahead of what follows, never as GitHub doesn’t count it', async () => {
    for (const later of [false, true]) {
      const options: Setup = { facts: reviewing({ queueRequired: true }), submitted: silent };
      options.approve = () => {
        options.ahead = later;
        return Promise.resolve({ kind: 'approved' });
      };
      const run = setup(options);
      run.confirm(await run.offer('ship'));
      await vi.waitFor(() => expect(run.sent).toHaveLength(1));
      expect(run.counted).toEqual([false]);
      const said = run.published.map(({ approval, delayed }) => [approval, delayed]);
      const waits = later ? true : undefined;
      expect(said).toEqual([
        ['now', undefined],
        ['done', waits],
        ['done', undefined],
      ]);
    }
  });
});

describe('a press says that it can be stopped', () => {
  it('until the last of it leaves, whatever it sends, and never once it’s cancelled', async () => {
    for (const { run, key } of await pressEach({ queued: true })) {
      expect(stops(run)).toEqual(['sending *']);
      run.merging.letGo(key);
      await moment();
      expect(stops(run)).toEqual(['sending *', 'notSent']);
    }
    for (const { run } of await pressEach({ submitted: silent, autoOn: silent })) {
      await vi.waitFor(() => expect([...run.sent, ...run.auto]).toHaveLength(1));
      expect(stops(run)).toEqual(['sending *', 'sending']);
    }
  });

  it('while it’s held, and through its approval, until what follows that leaves', async () => {
    const held = reading({ submitted: silent }, reviewing());
    await press(held, { approval: { again: false, comments: null, alone: false, summary: false } });
    held.release();
    await vi.waitFor(() => expect(held.sent).toHaveLength(1));
    expect(stops(held)).toEqual([
      'waits checking *',
      'now sending *',
      'done sending *',
      'done sending',
    ]);
  });

  it('until its approval leaves, where nothing follows that', async () => {
    const autoMerge = { method: 'SQUASH', enabledBy: 'jun-park' };
    const run = setup({ facts: reviewing({ ...CHECKING, autoMerge }) });
    run.confirm(await run.offer('ship'));
    await run.ended('autoMergeOn');
    expect(stops(run)).toEqual(['now sending *', 'now sending', 'done autoMergeOn']);
  });

  it('again where it merges in place of auto-merge, and never for auto-merge turned off', async () => {
    const run = setup({
      facts: reviewing(CHECKING),
      autoOn: () => Promise.resolve({ refusal: 'canMergeNow' }),
      submitted: silent,
    });
    run.confirm(await run.offer('ship'));
    await vi.waitFor(() => expect(run.sent).toHaveLength(1));
    const [first, ...rest] = ['done sending *', 'done sending'];
    expect(stops(run)).toEqual(['now sending *', first, ...rest, first, ...rest]);

    const off = setup({ facts: factsOf(AUTO_ON), queued: true });
    await off.merging.autoMergeOff(ID, 'rozed-bot');
    expect(stops(off)).toEqual(['sending']);
  });
});

describe('a press without an approval, cancelled', () => {
  it('before it leaves, never goes, gives its turn back, and can be pressed again', async () => {
    for (const { run, key } of await pressEach({ queued: true })) {
      expect(run.merging.letGo(key)).toBe('all');
      expect(run.published.at(-1)?.state).toEqual(TAKEN_BACK);
      expect(await run.merging.movedFirst(key)).toBeNull();
      await mergesNothing(run);
      expect(run.gaveUp()).toBe(1);
      expect(run.published.at(-1)?.state).toEqual(TAKEN_BACK);
      expect(run.merging.letGo(key)).toBe('over');
    }
  });

  it('once it left, says it’s too late, and goes on', async () => {
    for (const { run, key } of await pressEach({})) {
      await vi.waitFor(() => expect([...run.sent, ...run.auto]).toHaveLength(1));
      expect(run.merging.letGo(key)).toBe('left');
      expect(await run.merging.movedFirst(key)).toBeNull();
      await moment();
      expect(run.published.map(({ state }) => state)).not.toContainEqual(TAKEN_BACK);
    }
  });
});

describe('a write that doesn’t go', () => {
  it('is refused where it fails before GitHub is asked, and nothing is kept of it', async () => {
    const run = setup();
    const plan = await run.offer();
    vi.spyOn(run.jobs, 'merge').mockImplementation(() => {
      throw new Error('boom');
    });
    expect(run.confirm(plan)).toMatchObject({
      kind: 'refused',
      refusal: { kind: 'failed', text: 'It couldn’t be sent.', details: 'boom' },
    });
    expect([run.merging.list(), run.pressed.list()]).toEqual([[], []]);
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('says why, whatever stops it', async () => {
    const stopped = setup();
    const offer = await stopped.offer();
    stopped.merging.stop();
    const running = setup({ facts: factsOf(AUTO_ON), autoOff: silent });
    await running.merging.autoMergeOff(ID, 'rozed-bot');
    const closed = setup();
    closed.set.closed();
    const unread = setup({ facts: factsOf(AUTO_ON) });
    unread.set.tabRead(false);
    // Its tab works out its account still.
    const nobody = setup();
    nobody.set.acting(undefined);
    const off = (run: Run) => run.merging.autoMergeOff(ID, 'rozed-bot');
    const said = [
      stopped.confirm(offer),
      await press(stopped),
      await off(stopped),
      stopped.merging.moveLayers(offer.key, 'rozed-bot'),
      running.confirm({ ...offer, key: 'gone' }),
      running.merging.moveLayers('gone', 'rozed-bot'),
      await off(running),
      await press(closed),
      await off(closed),
      await off(unread),
      await off(nobody),
    ].map((each) => (each.kind === 'refused' ? [each.refusal.kind, each.refusal.text] : each));
    const toldOf = {
      stopped: ['stopped', 'It wasn’t sent before Lo quit.'],
      gone: ['gone', 'The merge status has changed.'],
      closed: ['closed', 'Its tab closed first.'],
    };
    expect(said).toEqual([
      toldOf.stopped,
      toldOf.stopped,
      toldOf.stopped,
      toldOf.stopped,
      toldOf.gone,
      toldOf.gone,
      ['busy', '#138 is still merging'],
      toldOf.closed,
      toldOf.closed,
      ['unread', 'The merge status isn’t read yet.'],
      ['account', ACCOUNT_CHANGED],
    ]);
  });
});

describe('auto-merge and a merge past the rules', () => {
  /** What's asked of the panel, and the facts it's offered for. */
  const KINDS = [
    ['autoMerge', WAITING],
    ['override', REVIEW_OWED],
  ] as const;

  /** #138 as the bottom layer of a chain, with #139 on its branch. */
  const CHAIN = forestOf('main', [
    {
      number: 139,
      state: { kind: 'open' },
      baseRef: 'merge/5/squash',
      baseTip: undefined,
      headRef: 'merge/5/top',
      headInBaseRepo: true,
      headOid: 'f'.repeat(40),
      commits: [],
      createdAt: 2,
      nativeStack: undefined,
    },
  ]);

  it('are offered only once Lo knows where the pull request sits, and never from a chain’s bottom layer', async () => {
    for (const [asked, pull] of KINDS) {
      const unread = setup({ facts: factsOf(pull), forest: undefined });
      const bottom = setup({ facts: factsOf(pull), forest: CHAIN });
      // A chain grew on it by the press.
      const grew = setup({ facts: factsOf(pull) });
      const offer = await grew.offer(asked);
      grew.set.forest(CHAIN);
      expect({
        asked,
        unread: (await unread.offers())[asked],
        bottom: (await bottom.offers())[asked],
        grew: (await grew.offers())[asked],
        confirmed: grew.confirm(offer, SQUASH, '138'),
        sent: [...grew.sent, ...grew.auto],
      }).toEqual({
        asked,
        unread: { kind: 'unread' },
        bottom: { kind: 'no', why: 'Layers above #138 would lose their base branch' },
        grew: { kind: 'no', why: 'Layers above #138 would lose their base branch' },
        confirmed: { kind: 'again', why: 'Layers above #138 would lose their base branch' },
        sent: [],
      });
    }
  });

  it('go on past a change to nothing they name', async () => {
    const run = setup({ facts: factsOf(WAITING) });
    const offer = await run.offer('autoMerge');
    // A check auto-merge doesn't wait for passed.
    const lint = {
      ...WAITING.checks![0]!,
      name: 'lint',
      status: 'COMPLETED',
      conclusion: 'SUCCESS',
    };
    run.set.facts(factsOf({ ...WAITING, checks: [...(WAITING.checks ?? []), lint] }));
    expect(run.confirm(offer)).toEqual({ kind: 'sent' });
  });
});

/** #138's place in GitHub stack #90 on main, as GitHub's merge facts have it. */
const IN_STACK: NonNullable<MergeFacts['stack']> = {
  number: 90,
  position: 2,
  base: 'main',
  baseRead: true,
  queueRequired: false,
  queueMethod: undefined,
};

/** A layer of GitHub stack #90, #137 or #138, as its Stacks API answers. */
function layer(number: number, sha: string, merged = false) {
  return {
    number,
    state: merged ? 'closed' : 'open',
    draft: false,
    merged_at: merged ? '2026-11-16T10:00:00Z' : null,
    head: { ref: `merge/8/stack-${number - 136}`, sha },
  };
}

/** #137 and #138, GitHub stack #90 on main, as Lo's list and GitHub's merge facts have them. */
function stacked(more: Setup = {}) {
  const bottom: PullRequest = {
    number: 137,
    state: { kind: 'open' },
    baseRef: 'main',
    baseTip: undefined,
    headRef: 'merge/8/stack-1',
    headInBaseRepo: true,
    headOid: 'e'.repeat(40),
    commits: [],
    createdAt: 0,
    nativeStack: { stack: 90, position: 1 },
  };
  const forest = forestOf('merge/8/stack-1', [bottom]);
  const pulls: PullRequest[] = [
    bottom,
    {
      number: 138,
      state: { kind: 'open' },
      baseRef: 'merge/8/stack-1',
      baseTip: undefined,
      headRef: 'merge/8/stack-2',
      headInBaseRepo: true,
      headOid: HEAD,
      commits: [],
      createdAt: 1,
      nativeStack: { stack: 90, position: 2 },
    },
  ];
  const stack = {
    number: 90,
    node_id: 'S_90',
    base: { ref: 'main' },
    open: true,
    pull_requests: [layer(137, 'e'.repeat(40)), layer(138, HEAD)],
  };
  const run = setup({
    facts: factsOf(
      { base: 'merge/8/stack-1' },
      {
        stack: IN_STACK,
      },
    ),
    forest: { ...forest, stacks: { ...findStacks(pulls, forest.trunks), gaps: [] } },
    stacks: [stack],
    titles: { 137: 'Fixture M8: stack, first layer' },
    ...more,
  });
  /** GitHub's stack, as its Stacks API answers, which a test can change. */
  return { ...run, api: { stack, layer } };
}

describe('a stack’s merge', () => {
  it('names the layers below with the heads GitHub’s Stacks API gave, holding each one’s turn', async () => {
    const run = stacked({ submitted: () => new Promise(() => undefined) });
    expect(await run.place()).toEqual({ kind: 'stack', stack: 90, below: [137] });
    const plan = await run.offer();
    expect(plan).toMatchObject({
      base: 'main',
      together: {
        kind: 'stack',
        stack: 90,
        below: [{ number: 137, title: 'Fixture M8: stack, first layer', head: 'e'.repeat(40) }],
        above: [],
      },
    });
    expect(run.confirm(plan)).toEqual({ kind: 'sent' });
    expect(run.sent[0]?.layersBelow).toEqual([{ pr: 137, head: 'e'.repeat(40) }]);
    // A write to the layer below waits for this one, and so does a conversion on its path.
    expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([137, 138]);
  });

  it('says how far it got from the stack, read at each change, and holds no turn once done', async () => {
    const run = stacked({ results: [answer('pending', { uuid: UUID }), answer('merged')] });
    const plan = await run.offer();
    run.confirm(plan);
    await run.ended('merged');
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.together).toMatchObject({
        kind: 'stack',
        layers: [
          { number: 137, title: 'Fixture M8: stack, first layer', state: 'open' },
          { number: 138, state: 'open' },
        ],
        takenAt: NOW,
        landed: [],
      }),
    );
    expect(run.reads.filter((read) => read.includes('/stacks?')).length).toBeGreaterThan(2);
    expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([]);
  });

  it('asks again, sending nothing, once Lo has seen that GitHub’s stack changed since it was offered', async () => {
    const changes: [string, (api: ReturnType<typeof stacked>['api']) => void, unknown][] = [
      [
        'The layers above it have changed.',
        ({ stack }) => stack.pull_requests.push(layer(139, 'f'.repeat(40))),
        expect.objectContaining({ above: [139] }),
      ],
      // Pushed to since, as the Stacks API now gives its head.
      [
        'The layers that merge have changed.',
        ({ stack }) => {
          stack.pull_requests[0] = layer(137, 'f'.repeat(40));
        },
        expect.objectContaining({
          below: [expect.objectContaining({ number: 137, head: 'f'.repeat(40) })],
        }),
      ],
    ];
    for (const [why, change, offered] of changes) {
      const run = stacked();
      const offer = await run.offer();
      change(run.api);
      run.set.relisted();
      const { merge } = await run.offers();
      expect(run.confirm(offer)).toEqual({ kind: 'again', why });
      expect(run.sent).toEqual([]);
      expect(merge).toMatchObject({ kind: 'goes', offer: { together: offered } });
    }
  });

  it('waits, held, once the stack’s base branch is another than the rules Lo read are of', async () => {
    const run = stacked();
    const offer = await run.offer();
    run.api.stack.base.ref = 'release';
    run.set.relisted();
    expect((await run.offers()).merge).toEqual({
      kind: 'reading',
      what: 'The stack’s base branch is now release.',
    });
    expect(run.confirm(offer)).toMatchObject({ kind: 'held' });
    expect(run.published.at(-1)?.state).toEqual({ kind: 'checking' });
    await moment();
    expect(run.sent).toEqual([]);
  });

  it('refuses while Lo writes to a layer it names, sending nothing', async () => {
    const run = stacked();
    const plan = await run.offer();
    const other = run.turns.take(PULL.repo, [137]);
    expect(run.confirm(plan)).toEqual({
      kind: 'refused',
      refusal: expect.objectContaining({ kind: 'busy', text: '#137 is still merging' }),
    });
    if ('give' in other) other.give();
    expect(run.sent).toEqual([]);
  });

  it('names the merge write under way on a layer it names, ahead of a conversion on it', async () => {
    const run = stacked();
    const plan = await run.offer();
    const other = run.turns.take(PULL.repo, [137]);
    run.set.converting([137]);
    expect(run.confirm(plan)).toEqual({
      kind: 'refused',
      refusal: expect.objectContaining({ kind: 'busy', text: '#137 is still merging' }),
    });
    if ('give' in other) other.give();
    expect(run.sent).toEqual([]);
  });

  it('refuses while a conversion to a GitHub stack runs on a layer it names', async () => {
    const run = stacked();
    const plan = await run.offer();
    run.set.converting([137]);
    expect(run.confirm(plan)).toMatchObject({
      kind: 'refused',
      refusal: { kind: 'converting' },
    });
    expect(run.sent).toEqual([]);
  });

  it('holds every layer’s turn again while GitHub is asked again how it went', async () => {
    const run = stacked({ followFor: 0 });
    const plan = await run.offer();
    run.confirm(plan);
    await run.ended('unknown');
    // A read made after it ended lets the layers go.
    await vi.waitFor(() => expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([]));
    run.merging.askAgain(plan.key);
    expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([137, 138]);
  });

  it('asked again while another write holds a layer, holds its own turn, and the layer’s once it’s free', async () => {
    // GitHub answers with a status Lo doesn't know, then, asked again, that it's still merging.
    const run = stacked({
      results: [answer({ unknown: 'held' }, { uuid: UUID }), answer('pending', { uuid: UUID })],
    });
    const plan = await run.offer();
    run.confirm(plan);
    await run.ended('unknown');
    await vi.waitFor(() => expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([]));
    const other = run.turns.take(PULL.repo, [137]);
    if ('busy' in other) throw new Error('taken');
    run.merging.askAgain(plan.key);
    // Auto-merge, a merge of #138 alone and a conversion on its path wait for it.
    expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
    // Given back, it's taken at once, before GitHub answers again.
    other.give();
    expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([137, 138]);
    expect(run.sent).toHaveLength(1);
  });

  it('asked again, and unsure again, takes a layer given back meanwhile, until a read settles it', async () => {
    const run = stacked({
      results: [
        answer({ unknown: 'held' }, { uuid: UUID }),
        answer({ unknown: 'held' }, { uuid: UUID }),
      ],
    });
    const plan = await run.offer();
    run.confirm(plan);
    await run.ended('unknown');
    await vi.waitFor(() => expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([]));
    const other = run.turns.take(PULL.repo, [137]);
    if ('busy' in other) throw new Error('taken');
    // The read that would settle it waits.
    run.hold.reads();
    run.merging.askAgain(plan.key);
    await vi.waitFor(() => expect(run.published.at(-1)?.state.kind).toBe('unknown'));
    await moment();
    expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([137, 138]);
    other.give();
    expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([137, 138]);

    // A read made after it ended lets both go.
    run.release();
    await vi.waitFor(() => expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([]));
    expect(run.sent).toHaveLength(1);
  });

  it('asked again, holds every layer’s turn through the polls until GitHub says how it ended', async () => {
    const run = stacked({
      results: [answer({ unknown: 'held' }, { uuid: UUID }), answer('pending', { uuid: UUID })],
    });
    const plan = await run.offer();
    run.confirm(plan);
    await run.ended('unknown');
    // A read made after it ended lets the layers go, and it shows as still open.
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.state).toMatchObject({ kind: 'unknown', shows: 'open' }),
    );
    expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([]);
    // It says so, having said on `jobs` that the merge is pending again.
    expect(run.merging.askAgain(plan.key)).toBe(true);
    expect(run.published.at(-1)?.state.kind).toBe('pending');
    expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([137, 138]);
    // A poll of the pull request, while GitHub still says it's merging.
    run.emit({ kind: 'read', pull: PULL, name: MERGE_FACTS.name });
    await moment();
    expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([137, 138]);
  });

  it('asked again about a merge GitHub can’t be asked about, takes no layer given back meanwhile', async () => {
    const run = stacked({ submitted: lost });
    const plan = await run.offer();
    run.confirm(plan);
    await run.ended('unknown');
    await vi.waitFor(() => expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([]));
    // The read that settles it waits, while another pull request's write ends: a read, which
    // says nothing till it's made.
    run.hold.reads();
    expect(run.merging.askAgain(plan.key)).toBe(false);
    const other = run.turns.take(PULL.repo, [500]);
    if ('busy' in other) throw new Error('taken');
    other.give();
    expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([]);
  });

  it.each([
    ['settled by a read', answer({ unknown: 'held' }, { uuid: UUID })],
    ['merged', answer('merged', { sha: 'd'.repeat(40) })],
  ])(
    '%s while another write holds a layer, takes it no more once that’s given back',
    async (_, then) => {
      const run = stacked({ results: [answer({ unknown: 'held' }, { uuid: UUID }), then] });
      const plan = await run.offer();
      run.confirm(plan);
      await run.ended('unknown');
      await vi.waitFor(() => expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([]));
      const other = run.turns.take(PULL.repo, [137]);
      if ('busy' in other) throw new Error('taken');
      run.merging.askAgain(plan.key);
      await vi.waitFor(() => expect(run.turns.busy(PULL.repo, [138])).toEqual([]));
      other.give();
      expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([]);
    },
  );

  it('sends no typed squash text: each layer keeps its own commit’s words', async () => {
    const run = stacked({ submitted: () => new Promise(() => undefined) });
    const choice: Choice = { method: 'SQUASH', title: 'Mine', message: 'All of it' };
    expect(run.confirm(await run.offer(), choice)).toEqual({ kind: 'sent' });
    expect(run.sent[0]).toMatchObject({ commitTitle: undefined, commitMessage: undefined });
  });
});

/** The same, where stacks could make it a GitHub stack. */
function converted(): Run {
  const run = chained({ stacks: [] });
  run.set.forest({
    ...run.forest,
    conversion: () => ({
      kind: 'plan',
      plan: { root: 'main', path: [138, 139], steps: [] },
      offer: 'These PRs sit on each other’s branches but aren’t a GitHub stack.',
    }),
  });
  return run;
}

/** #138 on main, with #139 on it by its base branch alone, in a repository without the Stacks API. */
function chained(more: Setup = {}) {
  const above: PullRequest = {
    number: 139,
    state: { kind: 'open' },
    baseRef: 'merge/5/squash',
    baseTip: undefined,
    headRef: 'merge/5/chain-2',
    headInBaseRepo: true,
    headOid: 'e'.repeat(40),
    commits: [],
    createdAt: 2,
    nativeStack: undefined,
  };
  return setup({ forest: forestOf('main', [above]), stacks: undefined, ...more });
}

describe('a chain’s merge a layer at a time', () => {
  it('merges the bottom layer, then moves the layer on it onto the root, holding its turn until then', async () => {
    let merged: (() => void) | undefined;
    const run = chained({
      results: [answer('pending', { uuid: UUID })],
      submitted: () =>
        new Promise((resolve) => {
          merged = () =>
            resolve({ kind: 'accepted', uuid: UUID, answer: answer('pending', { uuid: UUID }) });
        }),
    });
    expect(await run.place()).toEqual({
      kind: 'chain',
      into: 'main',
      above: [139],
      reasons: [],
    });
    const plan = await run.offer();
    expect(plan.together).toEqual({
      kind: 'chain',
      before: null,
      after: [{ pr: 139, from: 'merge/5/squash', to: 'main' }],
      needsRebase: [139],
    });
    expect(run.confirm(plan)).toEqual({ kind: 'sent' });
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([138, 139]);
    expect(run.moves).toEqual([]);
    merged?.();
    await vi.waitFor(() => expect(run.published.at(-1)?.state.kind).toBe('pending'));
    expect(run.moves).toEqual([]);
  });

  it('moves nothing until GitHub says it merged, and gives every turn back once it has moved', async () => {
    const run = chained();
    const plan = await run.offer();
    run.confirm(plan);
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.together).toMatchObject({ kind: 'chain', phase: 'done' }),
    );
    expect(run.moves).toEqual([{ pr: 139, from: 'merge/5/squash', to: 'main' }]);
    expect(run.published.at(-1)?.together).toMatchObject({
      moves: [{ status: 'done' }],
      text: null,
    });
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });

  it('after a merge commit, which lands its commits as they are, holds the same layers', async () => {
    const run = chained();
    const plan = await run.offer();
    // The layers on it take their turns, and hold off conversions, whatever the method.
    expect(plan.together).toEqual({
      kind: 'chain',
      before: null,
      after: [{ pr: 139, from: 'merge/5/squash', to: 'main' }],
      needsRebase: [139],
    });
    run.confirm(plan, { method: 'MERGE', title: '', message: '' });
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.together).toMatchObject({ kind: 'chain', phase: 'done' }),
    );
    expect(run.moves).toEqual([{ pr: 139, from: 'merge/5/squash', to: 'main' }]);
    expect(run.published.at(-1)?.together).toMatchObject({ phase: 'done', text: null });
  });

  it('moves nothing after a merge GitHub refused', async () => {
    const run = chained({ submitted: () => Promise.resolve({ refusal: 'conflict' }) });
    const plan = await run.offer();
    run.confirm(plan);
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.together).toMatchObject({ phase: 'stopped' }),
    );
    expect(run.moves).toEqual([]);
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });

  it('isn’t offered while GitHub’s stacks can’t be read', async () => {
    const run = chained({
      stacksFail: new GithubError({
        kind: 'network',
        failure: 'unknown',
        message: 'unable to verify the first certificate',
      }),
    });
    expect((await run.offers()).merge).toEqual({ kind: 'unread' });
  });

  it('is made a GitHub stack first, when stacks could make it one, and nothing merges', async () => {
    const offer = 'These PRs sit on each other’s branches but aren’t a GitHub stack.';
    const run = chained({ stacks: [] });
    const forest = run.forest;
    run.set.forest({
      ...forest,
      conversion: () => ({
        kind: 'plan',
        plan: { root: 'main', path: [138, 139], steps: [] },
        offer,
      }),
    });
    expect(await run.place()).toEqual({ kind: 'convert', offer });
    const { merge } = await run.offers();
    expect(merge).toEqual({ kind: 'no', why: 'Convert to GitHub stack first' });
  });

  it('refuses while Lo writes to a layer it moves, or a conversion runs on one, sending nothing', async () => {
    const run = chained();
    const plan = await run.offer();
    const other = run.turns.take(PULL.repo, [139]);
    expect(run.confirm(plan)).toEqual({
      kind: 'refused',
      refusal: expect.objectContaining({ kind: 'busy', text: '#139 is still merging' }),
    });
    if ('give' in other) other.give();

    const converting = chained();
    const again = await converting.offer();
    converting.set.converting([139]);
    expect(converting.confirm(again)).toMatchObject({
      kind: 'refused',
      refusal: { kind: 'converting' },
    });
    expect([...run.sent, ...converting.sent, ...run.moves, ...converting.moves]).toEqual([]);
  });
});

/**
 * #138 at the bottom of a chain into main, which merges through a queue, as `chained`: GitHub adds
 * it to the queue, and a read of it says it's queued until a test says it merged.
 */
function queuedChain(more: Setup = {}) {
  const states: { state: string; mergeQueueEntry: { position: number } | null }[] = [
    { state: 'OPEN', mergeQueueEntry: { position: 1 } },
  ];
  const run = chained({
    facts: factsOf({ queueRequired: true, queueMethod: 'SQUASH' }),
    results: [answer('enqueued')],
    looked: () => Promise.resolve(states.at(-1)!),
    ...more,
  });
  return {
    ...run,
    merged: () => {
      states.push({ state: 'MERGED', mergeQueueEntry: null });
    },
  };
}

/** The last state published of the chain's run, once it's `phase`. */
async function phase(run: Run, named: string): Promise<void> {
  await vi.waitFor(() => expect(run.published.at(-1)?.together).toMatchObject({ phase: named }));
}

describe('a chain’s merge that waits', () => {
  it('after joining the queue, moves the layer on it only once a read shows it merged', async () => {
    const run = queuedChain();
    const plan = await run.offer();
    expect(plan.kind).toBe('enqueue');
    run.confirm(plan);
    await phase(run, 'waiting');
    await moment();
    expect(run.moves).toEqual([]);
    // Minutes later as well: only what's left to send of the press itself can be too late.
    run.set.slept(5 * 60_000);
    run.merged();
    await phase(run, 'done');
    expect(run.moves.map((move) => move.pr)).toEqual([139]);
  });

  it('keeps its account from being switched while it sends, and not while it waits to merge', async () => {
    let merged: ((answer: Submitted) => void) | undefined;
    const run = queuedChain({ submitted: () => new Promise((resolve) => (merged = resolve)) });
    let moved: ((done: StepDone) => void) | undefined;
    const plan = await run.offer();
    run.confirm(plan);
    expect(run.under()).toEqual([{ as: 'run', login: 'rozed-bot' }]);
    merged?.({ kind: 'accepted', uuid: UUID, answer: answer('pending', { uuid: UUID }) });
    await phase(run, 'waiting');
    expect(run.under()).toEqual([]);
    run.poller.runConversionStep = () => new Promise((resolve) => (moved = resolve));
    run.merged();
    await phase(run, 'moving');
    expect(run.under()).toEqual([{ as: 'run', login: 'rozed-bot' }]);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the run reads only its kind.
    moved?.({ kind: 'retargeted', pull: {} as unknown as PullSummary });
    await phase(run, 'done');
    expect(run.under()).toEqual([]);
  });

  it('moves nothing once it merged, if its account was switched while it waited, and says so', async () => {
    const run = queuedChain();
    const plan = await run.offer();
    run.confirm(plan);
    await phase(run, 'waiting');
    run.set.switched();
    run.merged();
    await phase(run, 'stopped');
    expect(run.moves).toEqual([]);
    expect(run.published.at(-1)?.together).toMatchObject({
      text: ACCOUNT_CHANGED,
      moves: [{ status: 'failed' }],
    });
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });

  it('sends nothing while its account is being switched, and gives every turn back', async () => {
    const run = chained({ switching: true });
    const plan = await run.offer();
    expect(run.confirm(plan)).toMatchObject({
      refusal: { kind: 'account', text: ACCOUNT_CHANGED },
    });
    expect([...run.sent, ...run.moves]).toEqual([]);
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });

  it('after a lost answer, waits no more once its account is removed, and lets every layer go', async () => {
    const run = chained({ submitted: lost });
    const plan = await run.offer();
    run.confirm(plan);
    await phase(run, 'waiting');
    run.merging.removed('rozed-bot');
    expect(run.published.at(-1)).toMatchObject({
      state: REMOVED,
      together: { phase: 'stopped', text: null, moves: [{ status: 'skipped' }] },
    });
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
    run.set.facts(factsOf({ state: 'MERGED' }));
    await moment();
    expect(run.moves).toEqual([]);
    run.merging.dismiss(plan.key);
    expect(run.merging.list()).toEqual([]);
  });

  it('after a lost answer, moves nothing while a read shows it open', async () => {
    const run = chained({ submitted: lost });
    const plan = await run.offer();
    run.confirm(plan);
    await run.ended('unknown');
    await phase(run, 'waiting');
    await moment();
    expect(run.moves).toEqual([]);
    expect(run.turns.busy(PULL.repo, [139])).toEqual([139]);
  });

  it('offers to move the layer on it where a read shows it merged after Lo stopped waiting', async () => {
    const run = chained({ submitted: lost, looked: () => Promise.reject(new Error('offline')) });
    let past = 0;
    const from = Date.now();
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => Date.now() - from + past);
    const plan = await run.offer();
    run.confirm(plan);
    await phase(run, 'waiting');
    past = 16 * 60_000;
    await phase(run, 'stopped');
    clock.mockRestore();
    expect(run.merging.moveLayers(plan.key, 'rozed-bot')).toMatchObject({ kind: 'refused' });

    run.set.facts(factsOf({ state: 'MERGED' }));
    expect(await run.ended('merged')).toMatchObject({
      together: { phase: 'stopped', moves: [{ status: 'skipped' }], text: '#138 merged.' },
    });
    // Nothing moves by itself, this long after the press.
    await moment();
    expect(run.moves).toEqual([]);
    expect(run.merging.moveLayers(plan.key, 'rozed-bot')).toEqual({ kind: 'sent' });
    await phase(run, 'done');
    expect(run.moves.map((move) => move.pr)).toEqual([139]);
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });

  it('goes on after the reader closes its dialog, until it has moved the layer on it', async () => {
    const run = queuedChain();
    const plan = await run.offer();
    run.confirm(plan);
    await phase(run, 'waiting');
    run.merging.dismiss(plan.key);
    expect(run.merging.list(run.window.page())).toMatchObject([
      { key: plan.key, together: { phase: 'waiting' } },
    ]);
    run.merged();
    await phase(run, 'done');
    expect(run.moves.map((move) => move.pr)).toEqual([139]);
  });

  it('moves nothing once Lo stops, though it merges after', async () => {
    const run = queuedChain();
    const plan = await run.offer();
    run.confirm(plan);
    await phase(run, 'waiting');
    run.merging.stop();
    run.merged();
    await moment();
    expect(run.moves).toEqual([]);
    expect(run.published.at(-1)?.together).toMatchObject({ phase: 'stopped' });
  });
});

/**
 * #138 on m137, the branch of #137, which merged into main with a merge commit, and #139 on #138:
 * a chain whose bottom layer moves onto main before it merges, in a repository without the Stacks
 * API.
 */
function onMerged(more: Setup = {}) {
  const merged: PullRequest = {
    number: 137,
    state: { kind: 'merged', headInBase: true },
    baseRef: 'main',
    baseTip: undefined,
    headRef: 'm137',
    headInBaseRepo: true,
    headOid: 'd'.repeat(40),
    commits: [],
    createdAt: 0,
    nativeStack: undefined,
  };
  const pulls: PullRequest[] = [
    merged,
    {
      number: 138,
      state: { kind: 'open' },
      baseRef: 'm137',
      baseTip: merged.headOid,
      headRef: 'merge/5/squash',
      headInBaseRepo: true,
      headOid: HEAD,
      commits: [merged.headOid],
      createdAt: 1,
      nativeStack: undefined,
    },
    {
      number: 139,
      state: { kind: 'open' },
      baseRef: 'merge/5/squash',
      baseTip: undefined,
      headRef: 'merge/5/chain-2',
      headInBaseRepo: true,
      headOid: 'e'.repeat(40),
      commits: [],
      createdAt: 2,
      nativeStack: undefined,
    },
  ];
  const forest = forestOf('m137');
  return setup({
    facts: factsOf({ base: 'm137' }, { rules: noBranchRules('m137') }),
    forest: { ...forest, stacks: { ...findStacks(pulls, forest.trunks), gaps: [] } },
    stacks: undefined,
    ...more,
  });
}

/** That `run`, a chain's, taken back, merges nothing, moves no layer above, and gives every turn back. */
async function stopsThere(run: Run): Promise<void> {
  await mergesNothing(run);
  expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  expect(run.moves.filter(({ pr }) => pr !== 138)).toEqual([]);
  expect(run.published.at(-1)?.state).toEqual(TAKEN_BACK);
}

describe('a chain’s bottom layer on a merged pull request’s branch', () => {
  it('moves onto the root first, merges under the root’s rules once it’s there, then moves the layer on it', async () => {
    const run = onMerged();
    const plan = await run.offer();
    expect(plan).toMatchObject({
      base: 'main',
      together: {
        kind: 'chain',
        before: { pr: 138, from: 'm137', to: 'main' },
        after: [{ pr: 139, from: 'merge/5/squash', to: 'main' }],
      },
    });
    expect(run.onto).toEqual(['main']);
    expect(run.confirm(plan)).toEqual({ kind: 'sent' });
    // The press reads nothing again.
    expect(run.onto).toEqual(['main']);
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.together).toMatchObject({ kind: 'chain', phase: 'done' }),
    );
    expect(run.moves.map((move) => move.pr)).toEqual([138, 139]);
    expect(run.sent).toHaveLength(1);
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });

  it('plans the merge as the root’s rules say: into its merge queue, when it has one', async () => {
    const run = onMerged({ ontoQueue: { configuration: { mergeMethod: 'SQUASH' } } });
    expect(await run.offer()).toMatchObject({
      kind: 'enqueue',
      base: 'main',
    });
  });

  it('merges nothing when its base branch didn’t move', async () => {
    const run = onMerged({
      moved: (move) =>
        move.pr === 138
          ? Promise.resolve({ refusal: 'baseChanged', now: 'elsewhere' })
          : Promise.reject(new Error('only #138 moves')),
    });
    const plan = await run.offer();
    expect(run.confirm(plan)).toEqual({ kind: 'sent' });
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.together).toMatchObject({ kind: 'chain', phase: 'stopped' }),
    );
    expect(run.sent).toEqual([]);
    expect(run.moves.map((move) => move.pr)).toEqual([138]);
    expect(run.published.at(-1)?.state).toMatchObject({ kind: 'refused' });
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });

  describe('cancelled', () => {
    it('before its base branch moves, moves nothing, however late that would have been', async () => {
      for (const slept of [0, HOUR]) {
        let key = '';
        const run: Run = onMerged({
          meanwhile: () => {
            expect(run.merging.letGo(key)).toBe('all');
            run.set.slept(slept);
          },
        });
        run.merging.list(run.window.page());
        const offer = await run.offer();
        ({ key } = offer);
        run.confirm(offer);
        await vi.waitFor(() => expect(run.published.at(-1)?.state).toEqual(TAKEN_BACK));
        expect(await run.merging.movedFirst(key)).toBeNull();
        expect(run.moves).toEqual([]);
        await stopsThere(run);
      }
    });

    it('while that waits for another write of the account’s, is over at once, and nothing stays held', async () => {
      const run = onMerged();
      run.poller.runConversionStep = (_repo, _step, signal) => givenUp({ signal });
      run.merging.list(run.window.page());
      const offer = await run.offer();
      run.confirm(offer);
      await vi.waitFor(() => expect(run.under()).toHaveLength(1));
      expect(run.merging.letGo(offer.key)).toBe('all');
      expect(await run.merging.movedFirst(offer.key)).toBeNull();
      await stopsThere(run);
    });

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the run reads only its kind.
    const MOVED = { kind: 'retargeted', pull: {} as unknown as PullSummary } as const;
    it.each<[string, () => Promise<StepDone | MergeRefusal>, { sure: boolean } | null]>([
      ['it moved', () => Promise.resolve(MOVED), { sure: true }],
      ['nobody can tell whether it did', lost, { sure: false }],
      ['GitHub refused it', () => Promise.resolve({ refusal: 'other', message: 'No.' }), null],
    ])(
      'while its base branch moves, merges nothing, and says where that is once GitHub has answered: %s',
      async (_how, answers, moved) => {
        const answered = Promise.withResolvers<void>();
        const run = onMerged({ moved: () => answered.promise.then(answers) });
        run.merging.list(run.window.page());
        const offer = await run.offer();
        run.confirm(offer);
        await vi.waitFor(() => expect(run.moves).toHaveLength(1));
        expect(run.merging.letGo(offer.key)).toBe('all');
        expect(run.published.at(-1)?.state).toEqual(TAKEN_BACK);
        expect(run.merging.movesFirst(offer.key)).toBe('moving');
        const said = run.merging.movedFirst(offer.key);
        answered.resolve();
        expect(await said).toEqual(moved && { pr: 138, to: 'main', ...moved });
        expect(run.merging.movesFirst(offer.key)).toEqual(await said);
        await stopsThere(run);
      },
    );

    it('once its base branch had moved, merges nothing, and says where that is', async () => {
      const run = onMerged({ queued: true });
      run.merging.list(run.window.page());
      const offer = await run.offer();
      run.confirm(offer);
      await vi.waitFor(() =>
        expect(run.published.at(-1)?.together).toMatchObject({ phase: 'merging' }),
      );
      expect(run.merging.movesFirst(offer.key)).toBeNull();
      expect(run.merging.letGo(offer.key)).toBe('all');
      const moved = { pr: 138, to: 'main', sure: true };
      expect(run.merging.movesFirst(offer.key)).toEqual(moved);
      expect(await run.merging.movedFirst(offer.key)).toEqual(moved);
      await stopsThere(run);
    });

    it('once its merge had left, goes on, and says nothing of its base branch', async () => {
      const run = onMerged();
      run.merging.list(run.window.page());
      const offer = await run.offer();
      run.confirm(offer);
      await vi.waitFor(() => expect(run.sent).toHaveLength(1));
      expect(run.merging.letGo(offer.key)).toBe('left');
      expect(await run.merging.movedFirst(offer.key)).toBeNull();
      await run.ended('merged');
    });
  });
});

/** Quits `run`'s Lo, which waits `wait` ms at most: how long it waited, and what it left. */
async function quit(run: Run, wait: number): Promise<{ waited: number; kept: PressedMerge[] }> {
  const from = performance.now();
  await run.merging.finish(wait);
  const waited = performance.now() - from;
  run.merging.stop();
  run.jobs.stop();
  // What waited for its turn hears it's over.
  await moment();
  return { waited, kept: run.pressed.list() };
}

/** A Lo started again on what the one before kept, whose window has asked for its merges. */
function startedAgain(options: Setup & { kept: Database }): Run {
  const run = setup(options);
  run.merging.resume();
  run.merging.list(run.window.page());
  return run;
}

/** GitHub never answers. */
function silent(): Promise<never> {
  return new Promise(() => undefined);
}

describe('quitting', () => {
  /** How long Lo waits as it quits, where nothing here takes as long. */
  const LONG = 5_000;

  /** What's kept of a merge that may have gone, besides its plan, before anything is heard of it. */
  const KEPT = { unsent: false, uuid: undefined, refusal: undefined, together: undefined };

  it('waits for a merge just confirmed to end, and keeps nothing of one that merged', async () => {
    const kept = database();
    const run = setup({ kept, results: [answer('pending'), answer('merged')] });
    const plan = await run.offer();
    expect(run.confirm(plan)).toEqual({ kind: 'sent' });
    const left = await quit(run, LONG);
    expect(run.published.at(-1)?.state.kind).toBe('merged');
    expect(left.waited).toBeLessThan(LONG);
    expect(left.kept).toEqual([]);
    // With nothing under way there's nothing to wait for.
    expect((await quit(setup(), LONG)).waited).toBeLessThan(LONG);
  });

  it('waits no longer than it may, and follows a merge GitHub took once it starts again', async () => {
    const kept = database();
    const run = setup({ kept, results: [answer('pending')] });
    const plan = await run.offer();
    run.confirm(plan);
    await run.ended('pending');
    const left = await quit(run, 20);
    expect(left.waited).toBeGreaterThanOrEqual(15);
    expect(left.kept).toMatchObject([{ ...KEPT, plan: { key: plan.key }, uuid: UUID }]);

    let answered: ((merge: AsyncMerge) => void) | undefined;
    const next = startedAgain({ kept });
    next.poller.mergeAsyncResult = (_pull, uuid) => {
      next.asked.push(uuid);
      return new Promise((resolve) => (answered = resolve));
    };
    await vi.waitFor(() => expect(next.asked).toEqual([UUID]));
    // Its turn is held until it ends, so no other write of it goes.
    expect(next.turns.busy(PULL.repo, [138])).toEqual([138]);
    answered?.(answer('merged'));
    expect(await next.ended('merged')).toMatchObject({ key: plan.key, earlier: true });
    expect(next.sent).toEqual([]);
    expect(next.turns.busy(PULL.repo, [138])).toEqual([]);
    expect(next.pressed.list()).toEqual([]);
  });

  it('looks at the pull request for one GitHub still can’t say the end of, and says nothing before', async () => {
    const kept = database();
    const run = setup({ kept, results: [answer('pending')] });
    run.confirm(await run.offer());
    await run.ended('pending');
    await quit(run, 1);

    const next = setup({
      kept,
      facts: factsOf({ state: 'MERGED' }),
      results: [answer({ unknown: 'held' })],
    });
    next.hold.reads();
    next.merging.list(next.window.page());
    next.merging.resume();
    await vi.waitFor(() => expect(next.asked).toEqual([UUID]));
    await moment();
    expect(next.published.map(({ state }) => state.kind)).not.toContain('unknown');
    expect(next.merging.list(next.window.page())).toEqual([]);
    next.release();
    await next.ended('merged');
    expect(next.published.map(({ state }) => state.kind)).not.toContain('unknown');
    expect(next.pressed.list()).toEqual([]);
  });

  it('looks at the pull request for one whose answer never came, and says nothing of it before', async () => {
    const kept = database();
    const run = setup({ kept, submitted: silent });
    const plan = await run.offer();
    run.confirm(plan);
    const left = await quit(run, 20);
    expect(left.kept).toMatchObject([{ ...KEPT, plan: { key: plan.key } }]);

    // Merged meanwhile.
    const merged = setup({ kept, facts: factsOf({ state: 'MERGED' }) });
    merged.hold.reads();
    merged.merging.resume();
    await moment();
    expect(merged.merging.list(merged.window.page())).toEqual([]);
    expect(merged.published).toEqual([]);
    expect(merged.turns.busy(PULL.repo, [138])).toEqual([138]);
    merged.release();
    await merged.ended('merged');
    expect(merged.sent).toEqual([]);
    expect(merged.published).toHaveLength(1);
    expect(merged.pressed.list()).toEqual([]);
  });

  it('says it can’t tell of one GitHub still shows open, once, and sends nothing again', async () => {
    const kept = database();
    const run = setup({ kept, submitted: silent });
    run.confirm(await run.offer());
    await quit(run, 1);

    // Its window isn't there yet as the read comes back: a Lo that quits by then says it next time.
    const early = setup({ kept });
    early.merging.resume();
    await early.ended('unknown');
    await quit(early, 1);

    const next = startedAgain({ kept });
    expect((await next.ended('unknown')).state).toMatchObject({
      why: 'stopped',
      text: 'GitHub hadn’t responded when Lo quit.',
      askAgain: false,
      shows: 'open',
    });
    expect(next.sent).toEqual([]);
    expect(next.pressed.list()).toEqual([]);
    // Another merge of it may go now.
    expect(next.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('leaves alone the merge confirmed before its account is back, which the reader sees end', async () => {
    const kept = database();
    const run = setup({ kept, submitted: silent });
    run.confirm(await run.offer());
    await quit(run, 1);

    const next = setup({ kept });
    next.hold.poller();
    next.merging.resume();
    const plan = await next.offer();
    expect(next.confirm(plan)).toEqual({ kind: 'sent' });
    next.release();
    expect(await next.ended('merged')).toMatchObject({ key: plan.key });
    expect(next.published.map(({ key }) => key)).not.toContain(run.published.at(-1)?.key);
    expect(next.sent).toHaveLength(1);
  });

  it('looks once more for one it already couldn’t tell the end of', async () => {
    const kept = database();
    const run = setup({ kept, submitted: lost });
    const plan = await run.offer();
    run.confirm(plan);
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.state).toMatchObject({ kind: 'unknown', shows: 'open' }),
    );
    expect((await quit(run, LONG)).kept).toMatchObject([
      { plan: { key: plan.key }, unsent: false },
    ]);

    const next = startedAgain({ kept, facts: factsOf({ state: 'MERGED' }) });
    await next.ended('merged');
    expect(next.pressed.list()).toEqual([]);
  });

  it('says so while GitHub can’t be reached, and how it ended once it can', async () => {
    const kept = database();
    const run = setup({ kept, submitted: silent });
    run.confirm(await run.offer());
    await quit(run, 1);

    const next = setup({ kept, readsFail: 1 });
    next.set.tabRead(false);
    next.merging.list(next.window.page());
    next.merging.resume();
    expect((await next.ended('unknown')).state).toMatchObject({ shows: null });
    // Kept for the next start still: nothing has said how it ended.
    expect(next.pressed.list()).toHaveLength(1);
    // A tab of it reads it once GitHub can be reached.
    next.set.facts(factsOf({ state: 'MERGED' }));
    next.set.tabRead(true);
    await next.ended('merged');
    expect(next.pressed.list()).toEqual([]);
  });

  it('gives up a merge still waiting for its turn, and says it never went', async () => {
    const kept = database();
    const run = setup({ kept, queued: true });
    const plan = await run.offer();
    run.confirm(plan);
    const left = await quit(run, 1);
    expect(left.kept).toMatchObject([{ ...KEPT, plan: { key: plan.key }, unsent: true }]);

    const next = startedAgain({ kept });
    expect(await next.ended('notSent')).toMatchObject({
      key: plan.key,
      earlier: true,
      state: { why: 'It wasn’t sent before Lo quit.' },
    });
    expect(next.sent).toEqual([]);
    expect(next.pressed.list()).toEqual([]);
    expect(next.turns.busy(PULL.repo, [138])).toEqual([]);
  });

  it('says it can’t tell of one Lo never got to write down the end of, though it may not have gone', async () => {
    const kept = database();
    const run = setup({ kept, queued: true });
    run.confirm(await run.offer());
    // Lo was killed: nothing says whether it went.
    const next = startedAgain({ kept });
    expect((await next.ended('unknown')).state).toMatchObject({ shows: 'open' });
    expect(next.sent).toEqual([]);
  });

  it('says next time why GitHub refused one after its window closed, quit a while later', async () => {
    const kept = database();
    let refuse: ((refusal: MergeRefusal) => void) | undefined;
    const run = setup({
      kept,
      submitted: () => new Promise<MergeRefusal>((resolve) => (refuse = resolve)),
    });
    run.merging.list(run.window.page());
    run.confirm(await run.offer());
    run.window.close();
    refuse?.({ refusal: 'headMoved' });
    await run.ended('refused');
    expect((await quit(run, LONG)).kept).toMatchObject([{ refusal: { kind: 'headMoved' } }]);
    const next = startedAgain({ kept });
    expect((await next.ended('refused')).state).toMatchObject({ refusal: { kind: 'headMoved' } });

    // The page loaded in place of one that crashed hears it, though the window was there all along.
    const again = setup({ submitted: () => Promise.resolve({ refusal: 'headMoved' }) });
    again.merging.list(again.window.page());
    const plan = await again.offer();
    again.window.crash();
    again.window.load();
    again.confirm(plan);
    await again.ended('refused');
    expect(again.pressed.list()).toHaveLength(1);
    expect(again.merging.list(again.window.page())).toMatchObject([{ state: { kind: 'refused' } }]);
    expect(again.pressed.list()).toEqual([]);
  });

  describe('with a stack GitHub merged only the bottom of', () => {
    const partly = [layer(137, 'e'.repeat(40), true), layer(138, HEAD)];
    const FAILED = answer('failed', { message: 'Checks failed.' });
    const bases = { 138: 'merge/8/stack-1' };

    it('says which layers landed with why the rest didn’t, heard with no window open', async () => {
      const kept = database();
      const run = stacked({ kept, bases, results: [answer('pending'), FAILED] });
      const plan = await run.offer();
      run.confirm(plan);
      run.api.stack.pull_requests = partly;
      expect((await quit(run, LONG)).kept).toMatchObject([{ together: { landed: [137] } }]);
      const next = startedAgain({ kept });
      expect(await next.ended('refused')).toMatchObject({
        key: plan.key,
        together: { kind: 'stack', landed: [137] },
      });
      expect(next.asked).toEqual([]);
      expect(next.pressed.list()).toEqual([]);
    });

    it('says GitHub refused it where nothing of it went, and asks nothing', async () => {
      const kept = database();
      const run = stacked({ kept, submitted: () => Promise.resolve({ refusal: 'headMoved' }) });
      run.confirm(await run.offer());
      await quit(run, LONG);
      const next = startedAgain({ kept });
      expect((await next.ended('refused')).state).toMatchObject({ refusal: { kind: 'headMoved' } });
      expect([next.asked, next.sent]).toEqual([[], []]);
    });

    it('asks GitHub again how it went where what landed wasn’t read by then, and reads it', async () => {
      const kept = database();
      // What landed can't be read as Lo quits.
      const run = stacked({ kept, results: [FAILED] });
      run.confirm(await run.offer());
      const left = await quit(run, LONG);
      expect(left.kept).toMatchObject([{ uuid: UUID, together: { landed: null } }]);

      const next = stacked({ kept, bases, results: [FAILED] });
      next.api.stack.pull_requests = partly;
      next.merging.list(next.window.page());
      next.merging.resume();
      expect(await next.ended('refused')).toMatchObject({ together: { landed: [137] } });
      expect(next.asked).toEqual([UUID]);
      expect(next.sent).toEqual([]);
    });
  });

  describe('with a chain', () => {
    it('names the layers a merge left where they were, and moves them once asked', async () => {
      const kept = database();
      const run = queuedChain({ kept });
      const plan = await run.offer();
      run.confirm(plan);
      await phase(run, 'waiting');
      const { key, head } = plan;
      expect((await quit(run, LONG)).kept).toMatchObject([
        { plan: { key, number: 138, head }, unsent: false },
      ]);

      const next = chained({
        kept,
        results: [answer('merged')],
        bases: { 139: 'merge/5/squash' },
      });
      next.merging.list(next.window.page());
      next.merging.resume();
      expect(await next.ended('merged')).toMatchObject({
        earlier: true,
        together: {
          phase: 'stopped',
          moves: [{ move: { pr: 139 }, status: 'skipped' }],
          text: '#138 merged.',
        },
      });
      // Nothing says it merged before Lo has looked at the layers, and nothing moves by itself.
      expect(next.published.map(({ state }) => state.kind)).toEqual(['pending', 'merged']);
      expect(next.moves).toEqual([]);
      expect(next.pressed.list()).toEqual([]);

      // Only as the account it merged as, and once another write lets go of the layer.
      expect(next.merging.moveLayers(plan.key, 'mira-chen')).toMatchObject({
        refusal: { kind: 'account' },
      });
      const other = next.turns.take(PULL.repo, [139]);
      expect(next.merging.moveLayers(plan.key, 'rozed-bot')).toMatchObject({
        refusal: { kind: 'busy' },
      });
      if ('give' in other) other.give();
      expect(next.merging.moveLayers(plan.key, 'rozed-bot')).toEqual({ kind: 'sent' });
      // Pressed twice, it moves once.
      expect(next.merging.moveLayers(plan.key, 'rozed-bot')).toMatchObject({ kind: 'refused' });
      expect(next.turns.busy(PULL.repo, [139])).toEqual([139]);
      // A Lo that quits by now says which are left.
      expect(next.pressed.list()).toMatchObject([
        { plan: { key, number: 138, head }, unsent: false },
      ]);
      await phase(next, 'done');
      expect(next.pressed.list()).toEqual([]);
      expect(next.moves.map((move) => move.pr)).toEqual([139]);
      expect(next.published.at(-1)?.together).toMatchObject({ text: 'Moved #139 onto main' });
      expect(next.turns.busy(PULL.repo, [138, 139])).toEqual([]);
      expect(next.under()).toEqual([]);
    });

    it('moves none while GitHub makes one of them part of a stack', async () => {
      const kept = database();
      const run = queuedChain({ kept });
      const plan = await run.offer();
      run.confirm(plan);
      await phase(run, 'waiting');
      await quit(run, LONG);
      const next = chained({ kept, results: [answer('merged')], bases: { 139: 'merge/5/squash' } });
      next.merging.list(next.window.page());
      next.merging.resume();
      await next.ended('merged');

      next.set.converting([139, 140]);
      expect(next.merging.moveLayers(plan.key, 'rozed-bot')).toMatchObject({
        refusal: { kind: 'converting' },
      });
      expect(next.turns.busy(PULL.repo, [139])).toEqual([]);
      expect(next.moves).toEqual([]);
      // Once that's over, they move as asked.
      next.set.converting([]);
      expect(next.merging.moveLayers(plan.key, 'rozed-bot')).toEqual({ kind: 'sent' });
      await phase(next, 'done');
      expect(next.moves.map((move) => move.pr)).toEqual([139]);
    });

    it('says only that it merged where GitHub moved the layers itself', async () => {
      const kept = database();
      const run = chained({ kept, results: [answer('pending')] });
      run.confirm(await run.offer());
      await run.ended('pending');
      await quit(run, 1);
      const next = chained({ kept, bases: { 139: 'main' } });
      next.merging.list(next.window.page());
      next.merging.resume();
      expect((await next.ended('merged')).together).toMatchObject({
        phase: 'done',
        moves: [{ status: 'unchanged' }],
        text: null,
      });
      expect(next.moves).toEqual([]);
    });

    it('names a base branch Lo moved before a merge that never went', async () => {
      const kept = database();
      const run = onMerged({ kept, queued: true });
      run.confirm(await run.offer());
      await phase(run, 'merging');
      expect((await quit(run, 1)).kept).toMatchObject([{ unsent: true }]);
      const next = startedAgain({ kept });
      expect(await next.ended('notSent')).toMatchObject({
        state: { why: 'It wasn’t sent before Lo quit.' },
        together: { phase: 'stopped', text: '#138’s base branch is now main.' },
      });
      expect(next.moves).toEqual([]);
    });

    it('looks whether its base branch moved where Lo quit before it heard', async () => {
      const kept = database();
      const quitting = async () => {
        const run = onMerged({ kept, moved: silent });
        run.confirm(await run.offer());
        await phase(run, 'before');
        await quit(run, 1);
      };
      await quitting();
      const there = startedAgain({ kept, bases: { 138: 'main' } });
      expect((await there.ended('notSent')).together).toMatchObject({
        text: '#138’s base branch is now main.',
      });
      await quitting();
      const still = startedAgain({ kept, bases: { 138: 'm137' } });
      expect((await still.ended('notSent')).together).toMatchObject({ text: null });
      await quitting();
      const unread = startedAgain({ kept });
      expect((await unread.ended('notSent')).together).toMatchObject({
        text: 'Its base branch move isn’t confirmed.',
      });
    });
  });

  it('says next time why GitHub refused one as Lo quit, which no window heard', async () => {
    const kept = database();
    let refuse: ((refusal: MergeRefusal) => void) | undefined;
    const run = setup({
      kept,
      submitted: () => new Promise<MergeRefusal>((resolve) => (refuse = resolve)),
    });
    const plan = await run.offer();
    run.confirm(plan);
    setTimeout(() => refuse?.({ refusal: 'headMoved' }), 5);
    const left = await quit(run, LONG);
    expect(left.waited).toBeLessThan(LONG);
    expect(left.kept).toMatchObject([{ plan: { key: plan.key }, refusal: { kind: 'headMoved' } }]);
    const next = startedAgain({ kept });
    expect((await next.ended('refused')).state).toMatchObject({ refusal: { kind: 'headMoved' } });
    expect(next.pressed.list()).toEqual([]);

    // Heard by its window, it isn't said again.
    const heard = setup({ submitted: () => Promise.resolve({ refusal: 'headMoved' }) });
    heard.merging.list(heard.window.page());
    heard.confirm(await heard.offer());
    await heard.ended('refused');
    expect((await quit(heard, LONG)).kept).toEqual([]);
  });

  it('keeps one on its way over another press of its pull request, refused for it', async () => {
    const run = setup({ submitted: silent });
    const first = await run.offer();
    run.confirm(first);
    expect(run.confirm(await run.offer())).toMatchObject({ kind: 'refused' });
    const left = await quit(run, 1);
    expect(left.kept).toMatchObject([{ plan: { key: first.key }, unsent: false }]);
  });

  it('takes auto-merge up the same way: never sent, or settled by whether it’s on', async () => {
    const blocked = factsOf({ reviewDecision: 'REVIEW_REQUIRED' });
    const turnOn = async (options: Setup) => {
      const run = setup({ facts: blocked, ...options });
      const plan = await run.offer('autoMerge');
      run.confirm(plan);
      return run;
    };
    const kept = database();
    const waits = await turnOn({ kept, queued: true });
    const reads = waits.once();
    await quit(waits, 1);
    // Its turn never comes now, and nothing more is read of it.
    expect(waits.gaveUp()).toBe(1);
    expect(waits.once()).toBe(reads);
    expect(await startedAgain({ kept, facts: blocked }).ended('notSent')).toMatchObject({
      kind: 'autoMerge',
      state: { why: 'It wasn’t sent before Lo quit.' },
    });

    await quit(await turnOn({ kept, autoOn: silent }), 1);
    const on = factsOf({
      reviewDecision: 'REVIEW_REQUIRED',
      autoMerge: { method: 'SQUASH', enabledBy: 'rozed-bot' },
    });
    const next = startedAgain({ kept, facts: on });
    await next.ended('autoMergeOn');
    expect(next.auto).toEqual([]);
    expect(next.pressed.list()).toEqual([]);

    // Turned off, and quit before GitHub said.
    const off = setup({ kept, facts: on, autoOff: silent });
    await off.merging.autoMergeOff(ID, 'rozed-bot');
    await quit(off, 1);
    await startedAgain({ kept, facts: blocked }).ended('autoMergeOff');
  });

  it('keeps nothing of one the reader dismissed, or of an account removed', async () => {
    const kept = database();
    const run = setup({ kept, submitted: lost });
    const plan = await run.offer();
    run.hold.reads();
    run.confirm(plan);
    await run.ended('unknown');
    const [pressed] = run.pressed.list();
    run.merging.dismiss(plan.key);
    expect(run.pressed.list()).toEqual([]);

    run.pressed.keep(pressed!.plan);
    run.pressed.forget('someone-else');
    expect(run.pressed.list()).toHaveLength(1);
    run.pressed.forget('Rozed-Bot');
    expect(run.pressed.list()).toEqual([]);
  });

  it('waits for a chain to move the layers on it, but not for a queue to merge it', async () => {
    let moved: ((done: StepDone) => void) | undefined;
    const run = chained({ moved: () => new Promise((resolve) => (moved = resolve)) });
    run.confirm(await run.offer());
    await phase(run, 'moving');
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the run reads only its kind.
    setTimeout(() => moved?.({ kind: 'retargeted', pull: {} as unknown as PullSummary }), 5);
    expect((await quit(run, LONG)).waited).toBeLessThan(LONG);
    expect(run.published.at(-1)?.together).toMatchObject({
      phase: 'done',
      moves: [{ status: 'done' }],
    });

    const queued = queuedChain();
    queued.confirm(await queued.offer());
    await phase(queued, 'waiting');
    expect((await quit(queued, LONG)).waited).toBeLessThan(LONG);
  });
});
