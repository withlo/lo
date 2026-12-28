// Where a pull request sits, worked out with a stand-in poller: read once and kept, worked out again
// when what it came from changes, asked again a while after GitHub wouldn't say, and what decides a
// chain's bottom layer that moves onto the root first.

import {
  type Cached,
  GithubError,
  type GithubClient,
  type MergeFacts,
  noBranchRules,
  type OpenPullRequestList,
  PullRef,
  type ReadKind,
  type ReadPriority,
  STACK_LAYERS,
} from '@lo/github';
import { findStacks } from '@lo/stacks';
import { expect, test, vi } from 'vitest';

import type { CommitsKnown, Forest, LayerAt } from '../../stacks/service.ts';
import { Placing, type PlacingPoller } from './placing.ts';
import { factsOf, HEAD } from './test/facts.ts';
import { forestOf, LISTED_AT, opened } from './test/forest.ts';
import { placementOf } from './together.ts';

const PULL = new PullRef('rozed-dev', 'e2e', 138);
const BRANCH = 'merge/5/base';
/** A push's head. */
const PUSHED = 'f'.repeat(40);

/** #137 and #138, GitHub stack #90 on main, as Lo's list has them. */
function stacked(): Forest {
  const listed = forestOf('main');
  const pulls = [
    opened(137, 'merge/8/stack-1', 'main', { nativeStack: { stack: 90, position: 1 } }),
    opened(138, 'merge/8/stack-2', 'merge/8/stack-1', {
      headOid: HEAD,
      nativeStack: { stack: 90, position: 2 },
    }),
  ];
  return { ...listed, stacks: { ...findStacks(pulls, listed.trunks), gaps: [] } };
}

/** #138 in GitHub stack #90, as GitHub's merge facts have it. */
const IN_STACK: MergeFacts = factsOf(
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
);

/** GitHub stack #90, as its Stacks API answers. */
const STACK = {
  number: 90,
  node_id: 'S_90',
  base: { ref: 'main' },
  open: true,
  pull_requests: [137, 138].map((number) => ({
    number,
    state: 'open',
    draft: false,
    merged_at: null,
    head: { ref: `merge/8/stack-${number - 136}`, sha: number === 138 ? HEAD : 'e'.repeat(40) },
  })),
};

/** The open pull requests listed once more: only that the list is another one matters here. */
function listedAnew(): OpenPullRequestList {
  return {
    around: [138],
    partial: false,
    pullRequests: [],
    truncated: false,
    leftOut: [],
    commits: { reading: [], unread: [] },
    defaultBranch: 'main',
    merged: [],
    lookups: [],
    mergedTruncated: false,
  };
}

interface Setup {
  forest: Forest | undefined;
  /** What GitHub's Stacks API answers, or how reading it fails. */
  stacks?: unknown[] | GithubError;
  /** The merged pull requests from a branch looked up by itself. */
  mergedFrom?: { number: number; headRefName: string; isCrossRepository: boolean }[];
  /** How long it waits for the list again: 1 ms. */
  listWait?: number;
}

function setup(options: Setup) {
  const clock = { now: LISTED_AT };
  let { forest, stacks } = options;
  let list: OpenPullRequestList | undefined;
  let layers: unknown;
  /** What GitHub was asked. */
  const asked: string[] = [];
  const said: string[] = [];
  let gate: Promise<void> | undefined;
  const stand = {
    get: async (_path: string, parse: (json: unknown) => unknown) => {
      asked.push('stacks');
      await gate;
      if (stacks instanceof GithubError) throw stacks;
      return parse(stacks ?? []);
    },
    send: () =>
      Promise.resolve({
        header: () => undefined,
        json: (parse: (json: unknown) => unknown) => parse([]),
      }),
    graphqlWithErrors: async (_document: unknown, variables: Record<string, unknown>) => {
      if (typeof variables['branch'] === 'string') {
        asked.push(`rules of ${variables['branch']}`);
        const ref = { name: variables['branch'], refUpdateRule: null, branchProtectionRule: null };
        return { data: { repository: { ref, mergeQueue: null } }, errors: [] };
      }
      asked.push('merged pull requests');
      await gate;
      const lists = Array.from({ length: 10 }, (_, at) => [
        `b${at}`,
        { nodes: at === 0 ? (options.mergedFrom ?? []) : [] },
      ]);
      return { data: { repository: Object.fromEntries(lists) }, errors: [] };
    },
  };
  let waiting = 0;
  const priorities: ReadPriority[] = [];
  const poller: PlacingPoller = {
    login: 'rozed-bot',
    listAgain: () => {
      asked.push('list again');
    },
    openPullRequests: () => list && { value: list, fetchedAt: clock.now },
    readMergeFactsAgain: () => undefined,
    waitOn: () => {
      waiting += 1;
      return () => {
        waiting -= 1;
      };
    },
    waitedOn: () => waiting > 0,
    cachedRead<T>(_pull: PullRef, kind: ReadKind<T>): Cached<T> | undefined {
      if (kind.name !== STACK_LAYERS.name || layers === undefined) return undefined;
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what STACK_LAYERS reads.
      return { value: layers as T, fetchedAt: clock.now };
    },
    readOnce(request, _signal, priority) {
      if (priority !== undefined)
        priorities.push(typeof priority === 'function' ? priority() : priority);
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what the reads here use.
      return request(stand as unknown as GithubClient);
    },
  };
  const placing = new Placing({
    forest: () => forest,
    changed: (pull, login) => said.push(`${pull.number} as ${login}`),
    log: () => undefined,
    now: () => clock.now,
    listWait: options.listWait ?? 1,
  });
  return {
    placing,
    poller,
    clock,
    asked,
    said,
    /** Where #138 sits, as its merge panel says it: worked out, once it is. */
    place: async (facts: MergeFacts) => {
      const { taking, tries } = await placing.of(poller, PULL, facts);
      return placementOf(taking, tries);
    },
    /** What each read of it waited behind, in order. */
    priorities,
    /** How many wait on what its merge takes now. */
    waiting: () => waiting,
    set: {
      forest: (next: Forest | undefined) => {
        forest = next;
      },
      list: (next: OpenPullRequestList) => {
        list = next;
      },
      stacks: (next: unknown[] | GithubError) => {
        stacks = next;
      },
      /** Its stack's layers are read again. */
      layers: (next: unknown) => {
        layers = next;
      },
    },
    /** Holds what's asked next until the answer is called. */
    hold() {
      const held = Promise.withResolvers<void>();
      gate = held.promise;
      return () => {
        gate = undefined;
        held.resolve();
      };
    },
  };
}

test('says nothing until it’s worked out, then says so once, and keeps it while nothing it came from changes', async () => {
  const run = setup({ forest: stacked(), stacks: [STACK] });
  expect(run.placing.known(run.poller, PULL, IN_STACK)).toBeUndefined();
  // Asked for meanwhile, it's the same one.
  expect(await run.place(IN_STACK)).toEqual({ kind: 'stack', stack: 90, below: [137] });
  expect(run.said).toEqual(['138 as rozed-bot']);
  // Other facts say nothing of where it sits.
  const later = { ...IN_STACK, pullRequest: { ...IN_STACK.pullRequest, mergeState: 'BLOCKED' } };
  run.clock.now += 60 * 60_000;
  expect(run.placing.known(run.poller, PULL, later)?.taking.kind).toBe('stack');
  await run.place(later);
  expect(run.asked).toEqual(['stacks']);
});

test('works it out again when the stacks, its stack’s layers or its base branch change, showing the last one meanwhile where GitHub still puts it there', async () => {
  const run = setup({ forest: stacked(), stacks: [STACK] });
  await run.place(IN_STACK);
  const changes: [string, () => MergeFacts, 'stack' | undefined][] = [
    [
      'the stacks',
      () => {
        run.set.forest(stacked());
        return IN_STACK;
      },
      'stack',
    ],
    [
      'its layers',
      () => {
        run.set.layers({ layers: [] });
        return IN_STACK;
      },
      'stack',
    ],
    [
      'its place in the merge facts',
      () => {
        const alone = forestOf('main');
        run.set.forest(alone);
        return factsOf();
      },
      undefined,
    ],
  ];
  for (const [what, change, shown] of changes) {
    const facts = change();
    run.said.length = 0;
    const meanwhile = run.placing.known(run.poller, PULL, facts)?.taking.kind;
    await run.placing.of(run.poller, PULL, facts);
    expect({ what, meanwhile, said: run.said }).toEqual({
      what,
      meanwhile: shown,
      said: ['138 as rozed-bot'],
    });
  }
  // GitHub's stacks were read again for each but the last, which sits in none.
  expect(run.asked).toEqual(['stacks', 'stacks', 'stacks']);
  expect(await run.place(factsOf())).toEqual({ kind: 'alone' });
});

test('works it out again when a write found it elsewhere, or a press can’t take it as it is', async () => {
  const run = setup({ forest: stacked(), stacks: [STACK] });
  await run.place(IN_STACK);
  run.placing.moved(PULL);
  await run.place(IN_STACK);
  expect(run.asked).toHaveLength(2);
  // What it takes is kept, and what it doesn't is asked again, once.
  await run.placing.of(run.poller, PULL, IN_STACK, () => true);
  expect(run.asked).toHaveLength(2);
  await run.placing.of(run.poller, PULL, IN_STACK, () => false);
  expect(run.asked).toHaveLength(3);
});

test('asked once for everyone who waits, and an answer from before a change isn’t kept', async () => {
  const run = setup({ forest: stacked(), stacks: [STACK] });
  const answer = run.hold();
  const first = run.placing.of(run.poller, PULL, IN_STACK);
  const second = run.placing.of(run.poller, PULL, IN_STACK, () => false);
  await Promise.resolve();
  expect(run.asked).toHaveLength(1);
  // It's on its own by the time GitHub answers.
  run.set.forest(forestOf('main'));
  const now = run.placing.of(run.poller, PULL, factsOf());
  answer();
  await Promise.all([first, second, now]);
  expect(run.placing.known(run.poller, PULL, factsOf())?.taking.kind).toBe('alone');
});

test('asks again a while after GitHub wouldn’t say', async () => {
  const down = new GithubError({ kind: 'api', status: 502, message: 'Bad gateway', errors: [] });
  const run = setup({ forest: stacked(), stacks: down });
  const unread = {
    kind: 'unread',
    why: 'GitHub returned an error.',
    details: 'GitHub answered 502: Bad gateway',
  };
  expect(await run.place(IN_STACK)).toEqual({ ...unread, tries: 1 });
  run.set.stacks([STACK]);
  run.clock.now += 9_999;
  expect(run.placing.known(run.poller, PULL, IN_STACK)?.taking.kind).toBe('unread');
  expect(run.asked).toHaveLength(1);
  run.clock.now += 1;
  run.placing.known(run.poller, PULL, IN_STACK);
  expect(await run.place(IN_STACK)).toMatchObject({ kind: 'stack' });
});

test('tried again for someone who waits on it, it’s read ahead of what nobody does, and each try counts', async () => {
  const down = new GithubError({ kind: 'api', status: 502, message: 'Bad gateway', errors: [] });
  const run = setup({ forest: stacked(), stacks: down });
  await run.place(IN_STACK);
  await run.placing.again(run.poller, PULL, IN_STACK);
  expect(await run.place(IN_STACK)).toMatchObject({ kind: 'unread', tries: 2 });
  run.set.stacks([STACK]);
  await run.placing.again(run.poller, PULL, IN_STACK);
  expect(await run.place(IN_STACK)).toMatchObject({ kind: 'stack' });
  expect(run.priorities).toEqual(['next', 'foreground', 'foreground']);
  // The list has it, so that isn't asked for again, and nobody waits on it once it's read.
  expect(run.asked).toEqual(['stacks', 'stacks', 'stacks']);
  expect(run.waiting()).toBe(0);
});

test('gives no reason for what it can’t name, and what the error said for Details', async () => {
  const refused = 'unable to verify the first certificate';
  const stacks = new GithubError({ kind: 'network', failure: 'refused', message: refused });
  const run = setup({ forest: stacked(), stacks });
  expect(await run.place(IN_STACK)).toEqual({
    kind: 'unread',
    why: '',
    details: expect.stringContaining(refused),
    tries: 1,
  });
});

test('tried again where the list hasn’t come, it asks for that again too', async () => {
  const run = setup({ forest: undefined });
  await run.place(factsOf());
  expect(run.asked).toEqual([]);
  const again = run.placing.again(run.poller, PULL, factsOf());
  expect([run.asked, run.waiting()]).toEqual([['list again'], 1]);
  run.set.forest(forestOf('main'));
  await again;
  expect(run.waiting()).toBe(0);
  expect(await run.place(factsOf())).toEqual({ kind: 'alone' });
});

test('before the open pull requests are listed there’s nothing to ask, and it’s said once that takes too long', async () => {
  const run = setup({ forest: undefined });
  const unread = { kind: 'unread', why: 'GitHub didn’t respond.', details: null };
  // Lo is still reading them.
  expect(run.placing.known(run.poller, PULL, factsOf())).toBeUndefined();
  expect(await run.place(factsOf())).toEqual({ ...unread, tries: 1 });
  // Nor while only another tab's stack in the repository was read.
  run.set.forest({ ...forestOf('main'), covers: () => false });
  expect(await run.place(factsOf())).toEqual({ ...unread, tries: 2 });
  expect(run.asked).toEqual([]);
  run.set.forest(forestOf('main'));
  expect(await run.place(factsOf())).toEqual({ kind: 'alone' });
});

test('lists again when the list has it elsewhere, and goes by no list asked for before that', async () => {
  vi.useFakeTimers();
  try {
    const run = setup({ forest: forestOf(BRANCH), listWait: 60_000 });
    run.clock.now += 10_000;
    let placed: unknown;
    const placing = run.place(factsOf()).then((place) => {
      placed = place;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(run.asked).toEqual(['list again']);
    run.set.forest({ ...forestOf('main'), listedAt: run.clock.now - 1 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(placed).toBeUndefined();
    run.set.forest({ ...forestOf('main'), listedAt: run.clock.now });
    await vi.advanceTimersByTimeAsync(250);
    await placing;
    expect(placed).toEqual({ kind: 'alone' });
  } finally {
    vi.useRealTimers();
  }
});

test('looks its own base up by itself while the repository’s lookups of merged pull requests go on', async () => {
  const listed = forestOf(BRANCH);
  const forest = {
    ...listed,
    stacks: { ...listed.stacks, gaps: [{ kind: 'mergedPullRequests' as const }] },
  };
  const facts = factsOf({ base: BRANCH });
  const from = (isCrossRepository: boolean) => [
    { number: 120, headRefName: BRANCH, isCrossRepository },
  ];
  // A fork's branch of that name is another branch.
  const alone = setup({ forest, mergedFrom: from(true) });
  expect(await alone.place(facts)).toEqual({ kind: 'alone' });
  expect(alone.asked).toEqual(['merged pull requests']);

  // On a merged pull request's branch, merged into it would take that one's place: it waits for the
  // lookups, which say where it sits.
  const dead = setup({ forest, mergedFrom: from(false) });
  expect(await dead.place(facts)).toMatchObject({ kind: 'refused', again: true });
});

test('a chain’s bottom layer that moves onto the root first is decided by the root’s rules', async () => {
  const listed = forestOf('main');
  const merged = opened(137, 'm137', 'main', {
    state: { kind: 'merged', headInBase: true },
    headOid: 'd'.repeat(40),
  });
  const pulls = [
    merged,
    opened(138, 'merge/5/squash', 'm137', {
      baseTip: merged.headOid,
      headOid: HEAD,
      commits: [merged.headOid],
    }),
    opened(139, 'merge/5/chain-2', 'merge/5/squash'),
  ];
  const forest = { ...listed, stacks: { ...findStacks(pulls, listed.trunks), gaps: [] } };
  const run = setup({ forest });
  const facts = factsOf({ base: 'm137' }, { rules: noBranchRules('m137') });
  const { onto } = await run.placing.of(run.poller, PULL, facts);
  if (typeof onto !== 'function') throw new Error(onto.why);
  expect(onto(facts).pullRequest.base).toBe('main');
  expect(run.asked).toContain('rules of main');
});

test('knows whose commits it takes as the list does, holding nothing else up, and doesn’t once GitHub takes too long', async () => {
  vi.useFakeTimers();
  try {
    let known: CommitsKnown = 'reading';
    let listed = HEAD;
    const at = ({ head }: LayerAt) => (head === listed ? known : 'reading');
    const run = setup({ forest: { ...forestOf('main'), commits: at } });
    let facts = factsOf();
    // Where it sits is said at once.
    const place = await run.placing.of(run.poller, PULL, facts);
    expect(place).toMatchObject({ taking: { kind: 'alone' }, commits: 'reading' });
    const commits = () => run.placing.known(run.poller, PULL, facts)?.commits;
    known = 'read';
    expect(commits()).toBe('read');

    // From a push it's asked about again, until it's listed there. That takes too long, which is said
    // once.
    facts = factsOf({ head: PUSHED });
    expect(commits()).toBe('reading');
    run.said.length = 0;
    await vi.advanceTimersByTimeAsync(9_999);
    expect([commits(), run.said]).toEqual(['reading', []]);
    await vi.advanceTimersByTimeAsync(1);
    expect([commits(), run.said]).toEqual(['unread', ['138 as rozed-bot']]);
    // Once GitHub gave no answer it isn't known, whatever is asked again, until it has said.
    listed = PUSHED;
    known = 'unread';
    expect(commits()).toBe('unread');
    known = 'reading';
    expect(commits()).toBe('unread');
    known = 'read';
    expect(commits()).toBe('read');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run.said).toHaveLength(1);
    // Nothing of where it sits was asked again for any of it.
    expect(run.asked).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test('knows whose commits it takes only among the open pull requests it was placed by', async () => {
  const run = setup({ forest: stacked(), stacks: [STACK] });
  run.set.list(listedAnew());
  const known = () => run.placing.known(run.poller, PULL, IN_STACK);
  await run.place(IN_STACK);
  expect(known()?.commits).toBe('read');
  // Among those listed since, it may sit elsewhere, for which GitHub's Stacks API is asked.
  const answer = run.hold();
  run.set.list(listedAnew());
  run.set.forest(stacked());
  expect(known()).toMatchObject({ taking: { kind: 'stack' }, commits: 'reading' });
  answer();
  await vi.waitFor(() => expect(known()?.commits).toBe('read'));
});

test('a push to a layer below it has the open pull requests listed again', async () => {
  let listed = 'e'.repeat(40);
  const commits: Forest['commits'] = (_pull, below = []) =>
    below.every(({ head }) => head === listed) ? 'read' : 'reading';
  const run = setup({ forest: { ...stacked(), commits }, stacks: [STACK] });
  const known = () => run.placing.known(run.poller, PULL, IN_STACK)?.commits;
  await run.place(IN_STACK);
  expect([known(), run.asked]).toEqual(['read', ['stacks']]);
  // Its stack's layers are read again after it, and GitHub's Stacks API has it.
  const [bottom, ...above] = STACK.pull_requests;
  if (!bottom) throw new Error('a stack has layers');
  const pushed = { ...bottom, head: { ...bottom.head, sha: PUSHED } };
  run.set.stacks([{ ...STACK, pull_requests: [pushed, ...above] }]);
  run.set.layers({ layers: [] });
  await run.place(IN_STACK);
  expect([known(), run.asked]).toEqual(['reading', ['stacks', 'stacks', 'list again']]);
  // Listed since at that head.
  listed = PUSHED;
  expect(known()).toBe('read');
});
