// Merging, with a stand-in poller and the app's real `MergeJobs`: a plan names the method chosen
// and only what the reader typed, runs once, and goes with the head on screen; each check at the
// press refuses, reads again or asks again; a merge write to a pull request waits for the one
// under way, whatever its account; a `409` is followed, never sent again; a lost answer is settled
// by a read; and the method is remembered once GitHub takes it. Auto-merge, on and off, and a merge
// past the rules take the same turns, and a lost answer about either is settled by a read too.

import {
  GithubError,
  MERGE_FACTS,
  MergeJobs,
  noBranchRules,
  PullRef,
  type AsyncMerge,
  type AutoMergeRequest,
  type AutoMergeState,
  type Cached,
  type GithubClient,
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

import { ACCOUNT_CHANGED } from '../../accounts/service.ts';
import type { Forest } from '../../stacks/service.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import {
  confirmed as confirmedSchema,
  planned as plannedSchema,
  type JobView,
  type Method,
  type MergePlan,
  type Planned,
} from '../contract.ts';
import { FRESH_FOR, Merging, type MergingPoller } from './merging.ts';
import { factsOf, HEAD } from './test/facts.ts';
import { MergeTurns } from './turns.ts';

const NOW = 1_800_000_000_000;
const NEWER = 'c'.repeat(40);
const ID = 'tab-1';
const PULL = new PullRef('rozed-dev', 'e2e', 138);
const UUID = '11111111-2222-3333-4444-555555555555';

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

/** The list a forest is found from: #138 alone on `base`, and anything `more` adds. */
function forestOf(base: string, more: PullRequest[] = []): Forest {
  const pulls: PullRequest[] = [
    {
      number: 138,
      state: { kind: 'open' },
      baseRef: base,
      baseTip: undefined,
      headRef: 'merge/5/squash',
      headInBaseRepo: true,
      headOid: HEAD,
      commits: [],
      createdAt: 1,
      nativeStack: undefined,
    },
    ...more,
  ];
  const trunks = ['main', 'e4/queued'];
  return {
    stacks: { ...findStacks(pulls, trunks), gaps: [] },
    trunks,
    listedAt: NOW,
    listEvery: 120_000,
    whole: true,
    covers: () => true,
    conversion: () => ({ kind: 'notOffered', reasons: [], words: [] }),
  };
}

interface Setup {
  facts?: MergeFacts;
  fetchedAt?: number;
  /** What GitHub answers to the merge, as the poller hands it on. */
  submitted?: () => Promise<Submitted | MergeRefusal>;
  /** What GitHub answers each time it's asked how the merge goes, the last again. */
  results?: AsyncMerge[];
  /** The facts a read at the press gives. */
  reread?: MergeFacts;
  forest?: Forest | undefined;
  /** The open pull requests from a branch, as GitHub answers at the press. */
  fromHead?: unknown[];
  latest?: string;
  acting?: PullTabInfo['acting'];
  method?: Method;
  /** How long a read at the press, and a list again, may take: 50 ms and 1 ms. */
  readWait?: number;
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
  /** How long the jobs follow a merge GitHub keeps pending: 10 minutes. */
  followFor?: number;
  /** How often a chain's merge reads its bottom layer while it waits for it to merge: 1 ms. */
  chainEvery?: number;
  /** Whether its repository's account is being switched: no run of writes begins. */
  switching?: boolean;
  /** How many reads of the merge facts the poller doesn't keep fail, as offline: none. */
  readsFail?: number;
  /** What GitHub answers to turning auto-merge on, and off. */
  autoOn?: () => Promise<AutoMergeState | MergeRefusal>;
  autoOff?: () => Promise<AutoMergeState | MergeRefusal>;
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

afterEach(() => {
  for (const merging of merges.splice(0)) merging.stop();
  for (const jobs of jobsMade.splice(0)) jobs.stop();
});

function setup(options: Setup = {}) {
  let cached: Cached<MergeFacts> = {
    value: options.facts ?? factsOf(),
    fetchedAt: options.fetchedAt ?? NOW,
  };
  const listeners = new Set<(event: PollEvent) => void>();
  const sent: MergeRequest[] = [];
  /** Each auto-merge write, with the pull request's node ID and what it asked. */
  const auto: [string, string, AutoMergeRequest | undefined][] = [];
  const reads: string[] = [];
  const published: JobView[] = [];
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
  /** What a wait holds back, once a test holds it: the poller, the reads, or GitHub's answer. */
  const gates = { poller: false, reads: false, fromHead: false };
  let pollerGiven: (() => void) | undefined;
  let fromHeadGiven: (() => void) | undefined;
  /** The signals the reads at the press were given, to give them up. */
  const signals: (AbortSignal | undefined)[] = [];
  /** Whether the list of open pull requests is older than it's read every, so Lo lists it again. */
  let stale = false;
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
  /** How many times the merge facts were read without being kept. */
  let once = 0;
  /** How many times the merge facts were asked to be read again. */
  let factsReadAgain = 0;
  const results = options.results ?? [answer('merged', { sha: 'd'.repeat(40) })];
  const moves: Retarget[] = [];
  /** The branches whose rules were read, for a chain's bottom layer that moves onto one first. */
  const onto: string[] = [];
  const stand = {
    send: async (_method: string, path: string) => {
      reads.push(path);
      if (gates.fromHead) await new Promise<void>((resolve) => (fromHeadGiven = resolve));
      return {
        header: () => undefined,
        json: (parse: (json: unknown) => unknown) => parse(options.fromHead ?? []),
      };
    },
    // GitHub's Stacks API.
    get: (path: string, parse: (json: unknown) => unknown) => {
      reads.push(path);
      if (options.stacksFail) return Promise.reject(options.stacksFail);
      if (!('stacks' in options) || options.stacks === undefined) {
        return Promise.reject(new GithubError({ kind: 'notFound', message: 'Not Found' }));
      }
      return Promise.resolve(parse(options.stacks));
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what `openPullsFromHead` uses.
  const client = stand as unknown as GithubClient;
  const poller: MergingPoller = {
    login: 'rozed-bot',
    mergeFacts: () => Promise.resolve(cached),
    cachedRead<T>(_pull: PullRef, kind: ReadKind<T>): Cached<T> | undefined {
      if (kind.name !== MERGE_FACTS.name || !readKept) return undefined;
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what MERGE_FACTS reads.
      return cached as Cached<T>;
    },
    // Read afresh, GitHub answers with `reread`, or as before.
    readAfresh: () => {
      if (!readKept) return undefined;
      marks += 1;
      if (!gates.reads) {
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
    writesHeldUntil: () => held,
    listAgain: () => undefined,
    openPullRequests: () =>
      options.titles && {
        value: listOf(options.titles),
        fetchedAt: NOW,
      },
    runConversionStep: (_repo, step) => {
      if (step.kind !== 'retarget') throw new Error('a chain only moves base branches');
      moves.push(step.retarget);
      return (
        options.moved?.(step.retarget) ??
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the run reads only its kind.
        Promise.resolve({ kind: 'retargeted', pull: {} as unknown as PullSummary })
      );
    },
    readOnce: (request, signal) => {
      signals.push(signal);
      return new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('given up')));
        request(client).then(resolve, reject);
      });
    },
    mergeAsync(_pull, request) {
      sent.push(request);
      return (
        options.submitted?.() ??
        Promise.resolve({ kind: 'accepted', uuid: UUID, answer: answer('pending', { uuid: UUID }) })
      );
    },
    mergeAsyncResult: () => Promise.resolve(results.length > 1 ? results.shift()! : results[0]!),
    pullRequest: () =>
      readKept
        ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only its node ID is read.
          ({
            details: { id: 'PR_138' },
            fetchedAt: NOW,
            offlineAge: undefined,
          } as unknown as PullRequestAnswer)
        : undefined,
    enableAutoMerge(_pull, id, request) {
      auto.push(['on', id, request]);
      return options.autoOn?.() ?? Promise.resolve(autoState(request.method));
    },
    disableAutoMerge(_pull, id) {
      auto.push(['off', id, undefined]);
      return options.autoOff?.() ?? Promise.resolve(autoState(undefined));
    },
    changed: () => Promise.resolve(),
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
    latest: options.latest ?? HEAD,
    provisional: false,
    local: { kind: 'waiting' },
    compareFrom: undefined,
    drawn: true,
    run: undefined,
  };
  const turns = new MergeTurns();
  const jobs = new MergeJobs({
    firstWait: 1,
    maxWait: 1,
    now: () => NOW,
    ...(options.followFor === undefined ? {} : { followFor: options.followFor }),
  });
  jobsMade.push(jobs);
  let converting: number[] = [];
  let forestNow: Forest | undefined | 'default' = 'forest' in options ? options.forest : 'default';
  const merging = new Merging({
    poller: async () => {
      if (gates.poller) await new Promise<void>((resolve) => (pollerGiven = resolve));
      return poller;
    },
    view: (id) => (id === ID && !closed ? view : undefined),
    headOnScreen: () => HEAD,
    headContainsBase: () => undefined,
    method: () => options.method,
    remember: (repo: RepoRef, method) => remembered.push([repo.toString(), method]),
    forest: () =>
      stale
        ? { ...forestOf(cached.value.pullRequest.base), listedAt: 0 }
        : forestNow === 'default'
          ? forestOf(cached.value.pullRequest.base)
          : forestNow,
    converting: () => (converting.length > 0 ? { kind: 'running', prs: converting } : undefined),
    turns,
    begin: begin('run'),
    undo: begin('undo'),
    jobs,
    publish: (job) => published.push(job),
    log: () => undefined,
    now: () => NOW,
    readWait: options.readWait ?? 50,
    listWait: options.listWait ?? 1,
    chainEvery: options.chainEvery ?? 1,
  });
  merges.push(merging);
  return {
    merging,
    poller,
    turns,
    sent,
    auto,
    under: () => [...under],
    moves,
    onto,
    reads,
    published,
    remembered,
    emit,
    signals,
    /** How many times the merge facts were read without being kept. */
    once: () => once,
    /** Holds back each wait at the press until it's let go: the account's poller, a read again, or GitHub's list of open pull requests from a branch. */
    hold: {
      poller: () => {
        gates.poller = true;
      },
      reads: () => {
        gates.reads = true;
      },
      fromHead: () => {
        gates.fromHead = true;
      },
    },
    /** Lets the held read of the open pull requests from a branch go, holding the next. */
    step() {
      fromHeadGiven?.();
    },
    /** Lets every held wait go on. */
    release() {
      gates.poller = false;
      gates.fromHead = false;
      pollerGiven?.();
      fromHeadGiven?.();
      if (gates.reads) {
        gates.reads = false;
        cached = { value: options.reread ?? cached.value, fetchedAt: NOW };
        for (const go of heldReads) go();
        heldReads = [];
        emit({ kind: 'read', pull: PULL, name: MERGE_FACTS.name });
      }
    },
    set: {
      stale: () => {
        stale = true;
      },
      /** A poll lands, and the poller keeps what it read. */
      facts: (facts: MergeFacts) => {
        cached = { value: facts, fetchedAt: NOW };
        emit({ kind: 'read', pull: PULL, name: MERGE_FACTS.name });
      },
      closed: () => {
        closed = true;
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
      forest: (forest: Forest) => {
        forestNow = forest;
      },
    },
    /** How many times the merge facts were asked to be read again. */
    factsReadAgain: () => factsReadAgain,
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

/** A moment, for what's under way to reach the wait it's held at. */
function moment(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

/** The plan `planned` holds, or a failure naming why there's none. */
function planOf(planned: Planned): MergePlan {
  if (planned.kind !== 'plan') throw new Error(planned.why);
  return planned.plan;
}

const SQUASH = { method: 'SQUASH', title: '', message: '' } as const;

describe('a merge', () => {
  it('goes once, as planned, with the head on screen, the method chosen and only what was typed, and the method is remembered once GitHub takes it', async () => {
    const run = setup();
    const plan = planOf(
      await run.merging.plan(ID, { method: 'SQUASH', title: '  Rate limit by cost ', message: '' }),
    );
    expect(plan).toMatchObject({
      kind: 'merge',
      method: 'SQUASH',
      base: 'main',
      head: HEAD,
      login: 'rozed-bot',
      title: 'Rate limit by cost',
      message: '',
    });
    expect(await run.merging.confirm(plan.key)).toEqual({ kind: 'sent' });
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
    const done = await run.ended('merged');
    expect(done).toMatchObject({ key: plan.key, number: 138, already: false });
    expect(run.remembered).toEqual([['rozed-dev/e2e', 'SQUASH']]);

    // A plan runs once.
    expect(await run.merging.confirm(plan.key)).toMatchObject({
      kind: 'refused',
      refusal: { kind: 'used' },
    });
    expect(run.sent).toHaveLength(1);
  });

  it('leaves GitHub its own commit text when nothing was typed, or for any method but a squash', async () => {
    const run = setup();
    const plan = planOf(
      await run.merging.plan(ID, { method: 'MERGE', title: 'Typed', message: 'Typed too' }),
    );
    expect(plan).toMatchObject({ method: 'MERGE', title: '', message: '' });
    await run.merging.confirm(plan.key);
    expect(run.sent[0]).toMatchObject({ commitTitle: undefined, commitMessage: undefined });
  });

  it('takes the method last used, or GitHub’s default when that’s no longer allowed', async () => {
    const remembered = setup({ method: 'REBASE' });
    expect(planOf(await remembered.merging.plan(ID, { ...SQUASH, method: null })).method).toBe(
      'REBASE',
    );
    // The repository no longer allows rebasing: GitHub's default for the account, a merge commit.
    const facts = factsOf();
    const noRebase = setup({
      method: 'REBASE',
      facts: { ...facts, repository: { ...facts.repository, rebaseMergeAllowed: false } },
    });
    expect(planOf(await noRebase.merging.plan(ID, { ...SQUASH, method: null })).method).toBe(
      'MERGE',
    );
  });

  it('into a branch with a merge queue joins the queue, whose settings choose the method', async () => {
    const run = setup({
      facts: factsOf({ base: 'e4/queued', queueRequired: true, queueMethod: 'SQUASH' }),
      results: [answer('enqueued')],
    });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    expect(plan).toMatchObject({ kind: 'enqueue', method: 'SQUASH', base: 'e4/queued' });
    await run.merging.confirm(plan.key);
    expect(run.sent[0]).toMatchObject({ action: 'merge_queue', method: undefined });
    await run.ended('enqueued');
    // The queue's method isn't the reader's to remember.
    expect(run.remembered).toEqual([]);
  });

  it('asks GitHub which open pull requests come from a base that isn’t a trunk, and refuses one that sits on another', async () => {
    const alone = setup({ facts: factsOf({ base: 'merge/5/base' }) });
    planOf(await alone.merging.plan(ID, SQUASH));
    expect(alone.reads).toEqual([
      '/repos/rozed-dev/e2e/pulls?head=rozed-dev%3Amerge%2F5%2Fbase&state=open&per_page=100',
    ]);

    // #137 comes from the base, so #138 sits on it, though Lo's list doesn't say so.
    const below = setup({
      facts: factsOf({ base: 'merge/5/base' }),
      fromHead: [
        {
          number: 137,
          base: { ref: 'main', repo: { full_name: 'rozed-dev/e2e' } },
          head: { ref: 'merge/5/base', repo: { full_name: 'rozed-dev/e2e' } },
        },
      ],
    });
    // The list is read again, and the primary reads "Checking…" meanwhile: nothing to say.
    expect(await below.merging.plan(ID, SQUASH)).toEqual({ kind: 'refused', why: '', again: true });
  });

  it('looks its own base up by itself while the repository’s lookups of merged pull requests go on', async () => {
    const listed = forestOf('merge/5/base');
    const forest: Forest = {
      ...listed,
      stacks: { ...listed.stacks, gaps: [{ kind: 'mergedPullRequests' }] },
    };
    const facts = factsOf({ base: 'merge/5/base' });
    const alone = setup({
      facts,
      forest,
      // A fork's branch of that name is another branch.
      mergedFrom: [{ number: 120, headRefName: 'merge/5/base', isCrossRepository: true }],
    });
    expect(await alone.merging.place(ID)).toEqual({ kind: 'alone' });
    expect(alone.reads.toSorted()).toEqual([
      '/repos/rozed-dev/e2e/pulls?head=rozed-dev%3Amerge%2F5%2Fbase&state=open&per_page=100',
      'merged from merge/5/base',
    ]);

    // On a merged pull request's branch, merged into it would take that one's place: it waits for
    // the lookups, which say where it sits.
    const dead = setup({
      facts,
      forest,
      mergedFrom: [{ number: 121, headRefName: 'merge/5/base', isCrossRepository: false }],
    });
    expect(await dead.merging.place(ID)).toMatchObject({ kind: 'refused', again: true });
  });
});

describe('at the press', () => {
  it('refuses what keeps a merge from going, sending nothing', async () => {
    const cases: [string, (run: Run) => void, Setup?][] = [
      ['offline', (run) => run.set.offline()],
      ['signedOut', (run) => run.set.signedOut()],
      ['paused', (run) => run.set.paused(NOW + 60_000)],
      ['converting', (run) => run.set.converting()],
      [
        'busy',
        // Another account's write to the same pull request, such as a queue's.
        (run) => run.turns.take(PULL.repo, [138]),
      ],
      ['newerPush', () => undefined, { latest: NEWER }],
      ['checks', () => undefined, { facts: factsOf({}, { cutShort: ['checks'] }) }],
    ];
    for (const [kind, change, options] of cases) {
      const run = setup(options);
      const plan = planOf(await run.merging.plan(ID, SQUASH));
      change(run);
      const confirmed = await run.merging.confirm(plan.key);
      expect({ kind, confirmed, sent: run.sent }).toMatchObject({
        kind,
        confirmed: { kind: 'refused', refusal: { kind } },
        sent: [],
      });
    }
  });

  it('sends why GitHub gives no answer as its cause, for the window to word, at the press and the plan', async () => {
    const run = setup();
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    run.set.offline();
    const confirmed = await run.merging.confirm(plan.key);
    expect(confirmed).toMatchObject({
      kind: 'refused',
      refusal: { kind: 'offline', text: '', cause: { kind: 'offline' } },
    });
    expect(confirmedSchema.safeParse(confirmed).success).toBe(true);
    const planned = await run.merging.plan(ID, SQUASH);
    expect(planned).toEqual({ kind: 'refused', why: '', again: false, cause: { kind: 'offline' } });
    expect(plannedSchema.safeParse(planned).success).toBe(true);
  });

  it('offers the newer push the tab knows of, from the head on screen', async () => {
    const run = setup({ latest: NEWER });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    expect(await run.merging.confirm(plan.key)).toMatchObject({
      refusal: { kind: 'newerPush', newer: { from: HEAD, to: NEWER } },
    });
  });

  it('reads again what’s older than 7 minutes, and sends once that holds', async () => {
    const run = setup({ fetchedAt: NOW - FRESH_FOR - 1, reread: factsOf() });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    expect(await run.merging.confirm(plan.key)).toEqual({ kind: 'sent' });
    expect(run.sent).toHaveLength(1);
  });

  it('refuses when the read again shows a newer push, or GitHub left part of it out', async () => {
    const moved = setup({ fetchedAt: 0, reread: factsOf({ head: NEWER }) });
    const plan = planOf(await moved.merging.plan(ID, SQUASH));
    expect(await moved.merging.confirm(plan.key)).toMatchObject({
      refusal: { kind: 'newerPush', newer: { from: HEAD, to: NEWER } },
    });

    const partly = setup({
      fetchedAt: 0,
      reread: factsOf({}, { leftOut: ['pullRequest.reviews'] }),
    });
    const again = planOf(await partly.merging.plan(ID, SQUASH));
    expect(await partly.merging.confirm(again.key)).toMatchObject({
      refusal: { kind: 'incomplete' },
    });
    expect([...moved.sent, ...partly.sent]).toEqual([]);
  });

  it('asks again with a new plan when what it named changed', async () => {
    const facts = factsOf();
    const run = setup({
      fetchedAt: 0,
      reread: { ...facts, repository: { ...facts.repository, squashMergeAllowed: false } },
    });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    const confirmed = await run.merging.confirm(plan.key);
    if (confirmed.kind !== 'again') throw new Error(JSON.stringify(confirmed));
    expect(confirmed.plan.key).not.toBe(plan.key);
    expect(confirmed.plan.method).toBe('MERGE');
    expect(confirmed.why).toBe('The merge method has changed.');
    expect(run.sent).toEqual([]);
    expect(await run.merging.confirm(confirmed.plan.key)).toEqual({ kind: 'sent' });
  });

  it('sends nothing once cancelled during any wait at the press, and gives up its reads', async () => {
    const waits: [string, (run: Run) => void, Setup?][] = [
      ['the account’s poller', (run) => run.hold.poller()],
      ['a read again', (run) => run.hold.reads(), { fetchedAt: 0, readWait: 60_000 }],
      [
        'the open pull requests from its base',
        (run) => run.hold.fromHead(),
        { facts: factsOf({ base: 'merge/5/base' }) },
      ],
      ['the list again', (run) => run.set.stale(), { listWait: 60_000 }],
    ];
    for (const [wait, hold, options] of waits) {
      const run = setup(options);
      const plan = planOf(await run.merging.plan(ID, SQUASH));
      hold(run);
      const confirming = run.merging.confirm(plan.key);
      await moment();
      run.merging.cancel(plan.key);
      const confirmed = await confirming;
      // What it waited for comes after all.
      run.release();
      await moment();
      const given = run.signals.filter((signal) => signal !== undefined);
      expect({
        wait,
        confirmed,
        sent: run.sent,
        given: given.every(({ aborted }) => aborted),
      }).toEqual({
        wait,
        confirmed: { kind: 'refused', refusal: expect.objectContaining({ kind: 'cancelled' }) },
        sent: [],
        given: true,
      });
      // Nor does the plan go later.
      expect(await run.merging.confirm(plan.key)).toMatchObject({ refusal: { kind: 'used' } });
    }
  });

  it('checks the tab, the account and the connection again right before it sends', async () => {
    const changes: [string, (run: Run) => void][] = [
      ['closed', (run) => run.set.closed()],
      ['account', (run) => run.set.acting({ kind: 'anonymous' })],
      ['account', (run) => run.set.acting({ kind: 'account', login: 'elle-kzn' })],
      ['offline', (run) => run.set.offline()],
      ['signedOut', (run) => run.set.signedOut()],
      ['paused', (run) => run.set.paused(NOW + 60_000)],
    ];
    for (const [kind, change] of changes) {
      const run = setup({ fetchedAt: 0, readWait: 60_000 });
      const plan = planOf(await run.merging.plan(ID, SQUASH));
      // It changes while GitHub answers the read at the press.
      run.hold.reads();
      const confirming = run.merging.confirm(plan.key);
      await moment();
      change(run);
      run.release();
      expect({ kind, confirmed: await confirming, sent: run.sent }).toMatchObject({
        kind,
        confirmed: { kind: 'refused', refusal: { kind } },
        sent: [],
      });
    }
  });

  it('waits for its stack as read since the press, or read at all when it wasn’t known', async () => {
    vi.useFakeTimers();
    try {
      const reads: [change: Partial<Forest>, sent: number][][] = [
        [
          [{ listedAt: NOW - 600_000 }, 0],
          // Sent before the press, it says nothing of what changed since.
          [{ listedAt: NOW - 1 }, 0],
          [{ listedAt: NOW }, 1],
        ],
        [
          [{ covers: () => false }, 0],
          [{ listedAt: NOW - 1 }, 1],
        ],
      ];
      for (const steps of reads) {
        const run = setup({ listWait: 60_000 });
        const { forest } = run;
        const plan = planOf(await run.merging.plan(ID, SQUASH));
        let confirming: Promise<unknown> | undefined;
        for (const [change, sent] of steps) {
          run.set.forest({ ...forest, ...change });
          confirming ??= run.merging.confirm(plan.key);
          await vi.advanceTimersByTimeAsync(1000);
          expect(run.sent).toHaveLength(sent);
        }
        expect(await confirming).toEqual({ kind: 'sent' });
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses until Lo knows where the pull request sits, and above a chain’s bottom layer', async () => {
    const unread = setup({ forest: undefined });
    expect(await unread.merging.plan(ID, SQUASH)).toEqual({
      kind: 'refused',
      why: '',
      again: true,
    });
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
      fromHead: [
        {
          number: 137,
          base: { ref: 'main', repo: { full_name: 'rozed-dev/e2e' } },
          head: { ref: 'merge/5/chain-1', repo: { full_name: 'rozed-dev/e2e' } },
        },
      ],
    });
    expect(await above.merging.plan(ID, SQUASH)).toEqual({
      kind: 'refused',
      why: 'Merge #137 first',
      again: false,
    });
  });

  it('takes a merge write to a pull request one at a time, whatever the account or the write', async () => {
    const run = setup({ submitted: () => new Promise(() => undefined) });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    expect(await run.merging.confirm(plan.key)).toEqual({ kind: 'sent' });
    // A queue's write, as another account, waits for this one.
    expect(run.turns.take(PULL.repo, [138])).toEqual({ busy: 138 });
    const second = planOf(await run.merging.plan(ID, SQUASH));
    expect(await run.merging.confirm(second.key)).toMatchObject({
      refusal: { kind: 'busy', text: '' },
    });
    expect(run.sent).toHaveLength(1);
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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

  it('holds the pull request after a lost answer until a read made after it ended settles it', async () => {
    const run = setup({
      submitted: () =>
        Promise.reject(
          new GithubError({ kind: 'network', failure: 'lost', message: 'read ECONNRESET' }),
        ),
    });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    // The reads made after it ended wait.
    run.hold.reads();
    await run.merging.confirm(plan.key);
    await run.ended('unknown');
    expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
    const second = planOf(await run.merging.plan(ID, SQUASH));
    expect(await run.merging.confirm(second.key)).toMatchObject({
      refusal: { kind: 'unsettled', text: 'Merge not confirmed' },
    });

    // "Ask GitHub again", which the refusal offers, is that read: once it's answered, the pull
    // request may merge again.
    run.release();
    run.merging.askAgain(second.key);
    await vi.waitFor(() => expect(run.turns.busy(PULL.repo, [138])).toEqual([]));
    expect(run.published.at(-1)?.state).toMatchObject({ kind: 'unknown', shows: 'open' });
    const third = planOf(await run.merging.plan(ID, SQUASH));
    expect(await run.merging.confirm(third.key)).toEqual({ kind: 'sent' });
    expect(run.sent).toHaveLength(2);
  });

  it('lets the pull request go though its account’s tab keeps no read of it, as once its repository’s account is switched', async () => {
    const run = setup({ submitted: lost });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    run.hold.reads();
    await run.merging.confirm(plan.key);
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
    const again = planOf(await run.merging.plan(ID, SQUASH));
    expect(await run.merging.confirm(again.key)).toEqual({ kind: 'sent' });
    expect(run.sent).toHaveLength(2);
  });

  it('settled once, says what becomes of one still open as its tab reads it', async () => {
    const run = setup({ submitted: lost, reread: factsOf({ state: 'OPEN' }) });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
      const run = setup({ submitted: lost, readsFail: 2 });
      const plan = planOf(await run.merging.plan(ID, SQUASH));
      expect(await run.merging.confirm(plan.key)).toEqual({ kind: 'sent' });
      // Its tab acts as another account.
      run.set.tabRead(false);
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
        const run = setup({ submitted: lost });
        const plan = planOf(await run.merging.plan(ID, SQUASH));
        run.set.refuses(new GithubError(detail));
        expect(await run.merging.confirm(plan.key)).toEqual({ kind: 'sent' });
        // Its tab acts as another account.
        run.set.tabRead(false);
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
        const again = planOf(await run.merging.plan(ID, SQUASH));
        expect(await run.merging.confirm(again.key)).toEqual({ kind: 'sent' });
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('goes on reading to settle a lost answer when GitHub refuses the account but once', async () => {
    vi.useFakeTimers();
    try {
      const run = setup({ submitted: lost });
      const plan = planOf(await run.merging.plan(ID, SQUASH));
      const hidden = new GithubError({ kind: 'notFound', message: 'Not Found' });
      run.set.refuses(hidden);
      await run.merging.confirm(plan.key);
      run.set.tabRead(false);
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

  it('forgets a lost answer it gives up on that the reader dismissed', async () => {
    vi.useFakeTimers();
    try {
      const run = setup({ submitted: lost });
      const plan = planOf(await run.merging.plan(ID, SQUASH));
      run.set.refuses(new GithubError({ kind: 'notFound', message: 'Not Found' }));
      await run.merging.confirm(plan.key);
      run.set.tabRead(false);
      await vi.advanceTimersByTimeAsync(100);
      run.merging.dismiss(plan.key);
      const said = run.published.length;
      expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
      expect(run.merging.list()).toEqual([]);
      expect(run.published).toHaveLength(said);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends nothing again after a lost answer, however long Lo goes on', async () => {
    vi.useFakeTimers();
    try {
      const run = setup({ submitted: lost });
      const plan = planOf(await run.merging.plan(ID, SQUASH));
      await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    // The read the plan was made from: it's that one Lo acts on.
    await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, { ...SQUASH, asked: 'autoMerge' }));
    expect(plan).toMatchObject({ kind: 'autoMerge', method: 'SQUASH', head: HEAD, base: 'main' });
    expect(await run.merging.confirm(plan.key)).toEqual({ kind: 'sent' });
    expect(run.auto).toEqual([['on', 'PR_138', { expectedHead: HEAD, method: 'SQUASH' }]]);
    expect(await run.ended('autoMergeOn')).toMatchObject({ key: plan.key, number: 138 });
    expect(run.sent).toEqual([]);
    // Its turn is given back once GitHub answered.
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    expect(await run.merging.confirm(plan.key)).toMatchObject({ refusal: { kind: 'used' } });
  });

  it('on a branch with a merge queue is "Merge when ready", by the queue’s method, and may join it at once', async () => {
    const run = setup({
      facts: factsOf({ ...WAITING, base: 'e4/queued', queueRequired: true, queueMethod: 'SQUASH' }),
      // GitHub answers a queue's auto-merge with a merge commit, whatever the queue does.
      autoOn: () => Promise.resolve(autoState('MERGE', true)),
    });
    const plan = planOf(await run.merging.plan(ID, { ...SQUASH, asked: 'autoMerge' }));
    expect(plan).toMatchObject({ kind: 'whenReady', method: 'SQUASH', base: 'e4/queued' });
    await run.merging.confirm(plan.key);
    await run.ended('enqueued');
  });

  it('isn’t planned for a pull request nothing blocks: that merges as it is', async () => {
    const run = setup();
    expect(await run.merging.plan(ID, { ...SQUASH, asked: 'autoMerge' })).toEqual({
      kind: 'refused',
      why: '#138 can merge now',
      again: false,
    });
  });

  it('that GitHub won’t turn on because it can merge now offers the merge, read again, with the text typed', async () => {
    const run = setup({
      facts: factsOf(WAITING),
      reread: factsOf(),
      autoOn: () => Promise.resolve({ refusal: 'canMergeNow' }),
    });
    const plan = planOf(
      await run.merging.plan(ID, { ...SQUASH, title: 'Typed', asked: 'autoMerge' }),
    );
    await run.merging.confirm(plan.key);
    const done = await run.ended('refused');
    expect(done.state).toMatchObject({
      refusal: {
        kind: 'canMergeNow',
        text: '#138 can merge now.',
        offer: { kind: 'merge', method: 'SQUASH', head: HEAD, title: 'Typed' },
      },
    });
    const offer = done.state.kind === 'refused' ? done.state.refusal.offer : undefined;
    expect(await run.merging.confirm(offer!.key)).toEqual({ kind: 'sent' });
    await run.ended('merged');
    expect(run.sent).toEqual([expect.objectContaining({ commitTitle: 'Typed' })]);
  });

  it('offers no merge in place of a plan the reader made meanwhile', async () => {
    let refuse: ((value: MergeRefusal) => void) | undefined;
    const run = setup({
      facts: factsOf(WAITING),
      reread: factsOf(),
      autoOn: () => new Promise((resolve) => (refuse = resolve)),
    });
    const first = planOf(await run.merging.plan(ID, { ...SQUASH, asked: 'autoMerge' }));
    await run.merging.confirm(first.key);
    const second = planOf(await run.merging.plan(ID, { ...SQUASH, asked: 'autoMerge' }));
    refuse!({ refusal: 'canMergeNow' });
    const done = await run.ended('refused');
    expect(done.state).toMatchObject({
      refusal: { kind: 'canMergeNow', text: '#138 can merge now.' },
    });
    expect(done.state.kind === 'refused' && done.state.refusal.offer).toBeFalsy();
    // The reader's own plan is still there to confirm: as nothing blocks it now, the merge itself.
    expect(await run.merging.confirm(second.key)).toMatchObject({
      kind: 'again',
      plan: { kind: 'merge' },
    });
  });

  it('asks again, sending nothing, when what it waits for changed by the press', async () => {
    const run = setup({
      facts: factsOf(WAITING),
      fetchedAt: 0,
      reread: factsOf({ ...WAITING, reviewDecision: 'REVIEW_REQUIRED' }),
    });
    const plan = planOf(await run.merging.plan(ID, { ...SQUASH, asked: 'autoMerge' }));
    expect(plan.named?.blockers.map((blocker) => blocker.kind)).toEqual(['check']);
    const confirmed = await run.merging.confirm(plan.key);
    if (confirmed.kind !== 'again') throw new Error(JSON.stringify(confirmed));
    expect(confirmed.why).toBe('What auto-merge waits for has changed.');
    expect(confirmed.plan.named?.blockers.map((blocker) => blocker.kind)).toEqual([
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
    await run.merging.confirm(
      planOf(await run.merging.plan(ID, { ...SQUASH, asked: 'autoMerge' })).key,
    );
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

  it('can’t tell after a lost answer, sends nothing again, and settles by reading the pull request', async () => {
    const run = setup({ facts: factsOf(WAITING), reread: factsOf(AUTO_ON), autoOn: lost });
    run.hold.reads();
    await run.merging.confirm(
      planOf(await run.merging.plan(ID, { ...SQUASH, asked: 'autoMerge' })).key,
    );
    expect((await run.ended('unknown')).state).toMatchObject({ why: 'noAnswer' });
    expect(run.turns.busy(PULL.repo, [138])).toEqual([138]);
    run.release();
    await run.ended('autoMergeOn');
    expect(run.turns.busy(PULL.repo, [138])).toEqual([]);
    expect(run.auto).toHaveLength(1);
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
    const plan = planOf(
      await run.merging.plan(ID, {
        method: 'SQUASH',
        title: 'Typed',
        message: '',
        asked: 'override',
      }),
    );
    expect(plan).toMatchObject({ kind: 'override', method: 'SQUASH', title: 'Typed' });
    expect(await run.merging.confirm(plan.key)).toMatchObject({
      refusal: { kind: 'typed', text: '' },
    });
    expect(await run.merging.confirm(plan.key, '13')).toMatchObject({ refusal: { kind: 'typed' } });
    // Not typed right, the plan stays.
    expect(await run.merging.confirm(plan.key, '138')).toEqual({ kind: 'sent' });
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
    const run = setup({
      facts: factsOf(REVIEW_OWED),
      fetchedAt: 0,
      reread: factsOf({ ...REVIEW_OWED, checksPending: true, checks: WAITING.checks ?? [] }),
    });
    const plan = planOf(
      await run.merging.plan(ID, { method: 'SQUASH', title: '', message: '', asked: 'override' }),
    );
    expect(plan.named?.blockers.map((blocker) => blocker.kind)).toEqual(['approvals']);
    const confirmed = await run.merging.confirm(plan.key, '138');
    if (confirmed.kind !== 'again') throw new Error(JSON.stringify(confirmed));
    expect(confirmed.why).toBe('The rules it bypasses have changed.');
    expect(confirmed.plan.named?.blockers.map((blocker) => blocker.kind)).toEqual([
      'approvals',
      'check',
    ]);
    expect(run.sent).toEqual([]);
    // The new plan goes only with the number typed again.
    expect(await run.merging.confirm(confirmed.plan.key)).toMatchObject({
      refusal: { kind: 'typed' },
    });
    expect(await run.merging.confirm(confirmed.plan.key, '138')).toEqual({ kind: 'sent' });
  });

  it('isn’t planned for an account GitHub doesn’t let bypass them', async () => {
    const run = setup({ facts: factsOf({ ...REVIEW_OWED, viewerCanMergeAsAdmin: false }) });
    expect(await run.merging.plan(ID, { ...SQUASH, asked: 'override' })).toMatchObject({
      kind: 'refused',
    });
  });
});

describe('auto-merge and a merge past the rules', () => {
  /** What each is asked with, and the facts it's offered for. */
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
  const BOTTOM = 'Layers above #138 would lose their base branch';

  it('go only once Lo knows where the pull request sits, and never from a chain’s bottom layer', async () => {
    for (const [asked, pull] of KINDS) {
      const choice = { ...SQUASH, asked };
      const unread = setup({ facts: factsOf(pull), forest: undefined });
      const bottom = setup({ facts: factsOf(pull), forest: CHAIN });
      // A chain grew on it by the press.
      const grew = setup({ facts: factsOf(pull) });
      const plan = planOf(await grew.merging.plan(ID, choice));
      grew.set.forest(CHAIN);
      expect({
        asked,
        unread: await unread.merging.plan(ID, choice),
        bottom: await bottom.merging.plan(ID, choice),
        grew: await grew.merging.confirm(plan.key, '138'),
        sent: [...grew.sent, ...grew.auto],
      }).toEqual({
        asked,
        unread: { kind: 'refused', why: '', again: true },
        bottom: { kind: 'refused', why: BOTTOM, again: false },
        grew: {
          kind: 'refused',
          refusal: expect.objectContaining({ kind: 'where', text: BOTTOM }),
        },
        sent: [],
      });
    }
  });

  it('ask again, sending nothing, when what they name changed while Lo asked where it sits', async () => {
    for (const [asked, pull] of KINDS) {
      const base = { ...pull, base: 'merge/5/base' };
      const run = setup({ facts: factsOf(base) });
      const plan = planOf(await run.merging.plan(ID, { ...SQUASH, asked }));
      run.hold.fromHead();
      const confirming = run.merging.confirm(plan.key, '138');
      await moment();
      // A poll lands meanwhile: a review is owed, and a check started.
      run.set.facts(
        factsOf({
          ...base,
          reviewDecision: 'REVIEW_REQUIRED',
          checksPending: true,
          checks: WAITING.checks ?? [],
        }),
      );
      run.release();
      const confirmed = await confirming;
      expect({
        asked,
        kind: confirmed.kind,
        blockers:
          confirmed.kind === 'again'
            ? confirmed.plan.named?.blockers.map((blocker) => blocker.kind)
            : confirmed,
        sent: [...run.sent, ...run.auto],
      }).toEqual({ asked, kind: 'again', blockers: ['approvals', 'check'], sent: [] });
    }
  });

  it('weigh a read that lands while Lo asks where it sits only for what they name', async () => {
    const base = { ...WAITING, base: 'merge/5/base' };
    const run = setup({ facts: factsOf(base) });
    const plan = planOf(await run.merging.plan(ID, { ...SQUASH, asked: 'autoMerge' }));
    run.hold.fromHead();
    const confirming = run.merging.confirm(plan.key);
    await moment();
    // A poll lands meanwhile: a check auto-merge doesn't wait for passed.
    const lint = {
      ...WAITING.checks![0]!,
      name: 'lint',
      status: 'COMPLETED',
      conclusion: 'SUCCESS',
    };
    run.set.facts(factsOf({ ...base, checks: [...(WAITING.checks ?? []), lint] }));
    run.release();
    expect(await confirming).toEqual({ kind: 'sent' });
    // Lo asked where it sits at the plan and once at the press: the read cost no round.
    expect(run.reads).toHaveLength(2);
  });

  it('refuse, sending nothing, when what they name keeps changing while Lo asks where it sits', async () => {
    const base = { ...WAITING, base: 'merge/5/base' };
    const run = setup({ facts: factsOf(base) });
    const plan = planOf(await run.merging.plan(ID, { ...SQUASH, asked: 'autoMerge' }));
    run.hold.fromHead();
    const confirming = run.merging.confirm(plan.key);
    // A review is asked for, given, then asked for again, each while Lo asks where it sits.
    for (const reviewDecision of ['REVIEW_REQUIRED', 'APPROVED', 'REVIEW_REQUIRED'] as const) {
      await moment();
      run.set.facts(factsOf({ ...base, reviewDecision }));
      run.step();
    }
    expect(await confirming).toMatchObject({
      kind: 'refused',
      refusal: {
        kind: 'changing',
        text: '#138 changed while it was checked.',
      },
    });
    expect(run.auto).toEqual([]);
  });
});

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
        stack: {
          number: 90,
          position: 2,
          base: 'main',
          baseRead: true,
          queueRequired: false,
          queueMethod: undefined,
        },
      },
    ),
    forest: { ...forest, stacks: { ...findStacks(pulls, forest.trunks), gaps: [] } },
    fromHead: [
      {
        number: 137,
        base: { ref: 'main', repo: { full_name: 'rozed-dev/e2e' } },
        head: { ref: 'merge/8/stack-1', repo: { full_name: 'rozed-dev/e2e' } },
      },
    ],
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
    expect(await run.merging.place(ID)).toEqual({ kind: 'stack', stack: 90, below: [137] });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    expect(plan).toMatchObject({
      base: 'main',
      together: {
        kind: 'stack',
        stack: 90,
        below: [{ number: 137, title: 'Fixture M8: stack, first layer', head: 'e'.repeat(40) }],
        above: [],
      },
    });
    expect(await run.merging.confirm(plan.key)).toEqual({ kind: 'sent' });
    expect(run.sent[0]?.layersBelow).toEqual([{ pr: 137, head: 'e'.repeat(40) }]);
    // A write to the layer below waits for this one, and so does a conversion on its path.
    expect(run.turns.busy(PULL.repo, [137, 138])).toEqual([137, 138]);
  });

  it('says how far it got from the stack, read at each change, and holds no turn once done', async () => {
    const run = stacked({ results: [answer('pending', { uuid: UUID }), answer('merged')] });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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

  it('asks again at the press when GitHub’s stack changed since the plan, sending nothing', async () => {
    const run = stacked();
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    // #139 joined the stack above it since the confirmation showed.
    run.api.stack.pull_requests.push(run.api.layer(139, 'f'.repeat(40)));
    const confirmed = await run.merging.confirm(plan.key);
    expect(confirmed).toMatchObject({
      kind: 'again',
      why: 'The layers above it have changed.',
      plan: { together: { above: [139] } },
    });
    expect(run.sent).toEqual([]);

    // A layer below pushed to since, as the Stacks API now gives its head.
    const pushed = stacked();
    const before = planOf(await pushed.merging.plan(ID, SQUASH));
    pushed.api.stack.pull_requests[0] = pushed.api.layer(137, 'f'.repeat(40));
    expect(await pushed.merging.confirm(before.key)).toMatchObject({
      kind: 'again',
      why: 'The layers that merge have changed.',
      plan: { together: { below: [{ number: 137, head: 'f'.repeat(40) }] } },
    });
    expect(pushed.sent).toEqual([]);
  });

  it('refuses while Lo writes to a layer it names, sending nothing', async () => {
    const run = stacked();
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    const other = run.turns.take(PULL.repo, [137]);
    expect(await run.merging.confirm(plan.key)).toEqual({
      kind: 'refused',
      refusal: expect.objectContaining({ kind: 'busy', text: '#137 is still merging' }),
    });
    if ('give' in other) other.give();
    expect(run.sent).toEqual([]);
  });

  it('names the merge write under way on a layer it names, ahead of a conversion on it', async () => {
    const run = stacked();
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    const other = run.turns.take(PULL.repo, [137]);
    run.set.converting([137]);
    expect(await run.merging.confirm(plan.key)).toEqual({
      kind: 'refused',
      refusal: expect.objectContaining({ kind: 'busy', text: '#137 is still merging' }),
    });
    if ('give' in other) other.give();
    expect(run.sent).toEqual([]);
  });

  it('refuses while a conversion to a GitHub stack runs on a layer it names', async () => {
    const run = stacked();
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    run.set.converting([137]);
    expect(await run.merging.confirm(plan.key)).toMatchObject({
      kind: 'refused',
      refusal: { kind: 'converting' },
    });
    expect(run.sent).toEqual([]);
  });

  it('refuses at the press when GitHub’s stack merges into another branch now, and reads it again', async () => {
    const run = stacked();
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    // #137 was moved onto release since: what decides the merge named main's rules.
    run.api.stack.base.ref = 'release';
    expect(await run.merging.confirm(plan.key)).toMatchObject({
      kind: 'refused',
      refusal: {
        kind: 'where',
        text: 'The stack’s base branch is now release.',
      },
    });
    expect(run.sent).toEqual([]);
    expect(run.factsReadAgain()).toBe(1);
  });

  it('holds every layer’s turn again while GitHub is asked again how it went', async () => {
    const run = stacked({ followFor: 0 });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
      const plan = planOf(await run.merging.plan(ID, SQUASH));
      await run.merging.confirm(plan.key);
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
    const plan = planOf(
      await run.merging.plan(ID, { method: 'SQUASH', title: 'Mine', message: 'All of it' }),
    );
    expect(await run.merging.confirm(plan.key)).toEqual({ kind: 'sent' });
    expect(run.sent[0]).toMatchObject({ commitTitle: undefined, commitMessage: undefined });
  });
});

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
    expect(await run.merging.place(ID)).toEqual({
      kind: 'chain',
      into: 'main',
      above: [139],
      reasons: [],
    });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    expect(plan.together).toEqual({
      kind: 'chain',
      before: null,
      after: [{ pr: 139, from: 'merge/5/squash', to: 'main' }],
      needsRebase: [139],
    });
    expect(await run.merging.confirm(plan.key)).toEqual({ kind: 'sent' });
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([138, 139]);
    expect(run.moves).toEqual([]);
    merged?.();
    await vi.waitFor(() => expect(run.published.at(-1)?.state.kind).toBe('pending'));
    expect(run.moves).toEqual([]);
  });

  it('moves nothing until GitHub says it merged, and gives every turn back once it has moved', async () => {
    const run = chained();
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, { method: 'MERGE', title: '', message: '' }));
    // The layers on it take their turns, and hold off conversions, whatever the method.
    expect(plan.together).toEqual({
      kind: 'chain',
      before: null,
      after: [{ pr: 139, from: 'merge/5/squash', to: 'main' }],
      needsRebase: [139],
    });
    await run.merging.confirm(plan.key);
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.together).toMatchObject({ kind: 'chain', phase: 'done' }),
    );
    expect(run.moves).toEqual([{ pr: 139, from: 'merge/5/squash', to: 'main' }]);
    expect(run.published.at(-1)?.together).toMatchObject({ phase: 'done', text: null });
  });

  it('moves nothing after a merge GitHub refused', async () => {
    const run = chained({ submitted: () => Promise.resolve({ refusal: 'conflict' }) });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.together).toMatchObject({ phase: 'stopped' }),
    );
    expect(run.moves).toEqual([]);
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });

  it('says nothing it can’t tell of why GitHub’s stacks couldn’t be read, and gives what came back for Details', async () => {
    const run = chained({
      stacksFail: new GithubError({
        kind: 'network',
        failure: 'unknown',
        message: 'unable to verify the first certificate',
      }),
    });
    expect(await run.merging.plan(ID, SQUASH)).toEqual({
      kind: 'refused',
      why: '',
      again: false,
      details: expect.stringContaining('unable to verify the first certificate'),
    });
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
    expect(await run.merging.place(ID)).toEqual({ kind: 'convert', offer });
    expect(await run.merging.plan(ID, SQUASH)).toEqual({
      kind: 'refused',
      why: 'Convert to GitHub stack first',
      again: false,
    });
  });

  it('refuses while Lo writes to a layer it moves, or a conversion runs on one, sending nothing', async () => {
    const run = chained();
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    const other = run.turns.take(PULL.repo, [139]);
    expect(await run.merging.confirm(plan.key)).toEqual({
      kind: 'refused',
      refusal: expect.objectContaining({ kind: 'busy', text: '#139 is still merging' }),
    });
    if ('give' in other) other.give();

    const converting = chained();
    const again = planOf(await converting.merging.plan(ID, SQUASH));
    converting.set.converting([139]);
    expect(await converting.merging.confirm(again.key)).toMatchObject({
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    expect(plan.kind).toBe('enqueue');
    await run.merging.confirm(plan.key);
    await phase(run, 'waiting');
    await moment();
    expect(run.moves).toEqual([]);
    run.merged();
    await phase(run, 'done');
    expect(run.moves.map((move) => move.pr)).toEqual([139]);
  });

  it('keeps its account from being switched while it sends, and not while it waits to merge', async () => {
    let merged: ((answer: Submitted) => void) | undefined;
    const run = queuedChain({ submitted: () => new Promise((resolve) => (merged = resolve)) });
    let moved: ((done: StepDone) => void) | undefined;
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    expect(await run.merging.confirm(plan.key)).toMatchObject({
      refusal: { kind: 'account', text: ACCOUNT_CHANGED },
    });
    expect([...run.sent, ...run.moves]).toEqual([]);
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });

  it('after a lost answer, moves nothing while a read shows it open', async () => {
    const run = chained({ submitted: lost });
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
    await run.ended('unknown');
    await phase(run, 'waiting');
    await moment();
    expect(run.moves).toEqual([]);
    expect(run.turns.busy(PULL.repo, [139])).toEqual([139]);
  });

  it('goes on after the reader closes its dialog, until it has moved the layer on it', async () => {
    const run = queuedChain();
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
    await phase(run, 'waiting');
    run.merging.dismiss(plan.key);
    expect(run.merging.list()).toMatchObject([{ key: plan.key, together: { phase: 'waiting' } }]);
    run.merged();
    await phase(run, 'done');
    expect(run.moves.map((move) => move.pr)).toEqual([139]);
  });

  it('moves nothing once Lo stops, though it merges after', async () => {
    const run = queuedChain();
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    await run.merging.confirm(plan.key);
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

describe('a chain’s bottom layer on a merged pull request’s branch', () => {
  it('moves onto the root first, merges under the root’s rules once it’s there, then moves the layer on it', async () => {
    const run = onMerged();
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    expect(plan).toMatchObject({
      base: 'main',
      together: {
        kind: 'chain',
        before: { pr: 138, from: 'm137', to: 'main' },
        after: [{ pr: 139, from: 'merge/5/squash', to: 'main' }],
      },
    });
    expect(run.onto).toEqual(['main']);
    expect(await run.merging.confirm(plan.key)).toEqual({ kind: 'sent' });
    // The root's rules are read again at the press.
    expect(run.onto).toEqual(['main', 'main']);
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.together).toMatchObject({ kind: 'chain', phase: 'done' }),
    );
    expect(run.moves.map((move) => move.pr)).toEqual([138, 139]);
    expect(run.sent).toHaveLength(1);
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });

  it('plans the merge as the root’s rules say: into its merge queue, when it has one', async () => {
    const run = onMerged({ ontoQueue: { configuration: { mergeMethod: 'SQUASH' } } });
    expect(planOf(await run.merging.plan(ID, SQUASH))).toMatchObject({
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
    const plan = planOf(await run.merging.plan(ID, SQUASH));
    expect(await run.merging.confirm(plan.key)).toEqual({ kind: 'sent' });
    await vi.waitFor(() =>
      expect(run.published.at(-1)?.together).toMatchObject({ kind: 'chain', phase: 'stopped' }),
    );
    expect(run.sent).toEqual([]);
    expect(run.moves.map((move) => move.pr)).toEqual([138]);
    expect(run.published.at(-1)?.state).toMatchObject({ kind: 'refused' });
    expect(run.turns.busy(PULL.repo, [138, 139])).toEqual([]);
  });
});
