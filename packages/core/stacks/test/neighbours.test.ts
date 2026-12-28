/** The open pull requests around the ones Lo shows, found a step at a time in made-up repositories. */

import {
  GithubClient,
  isAround,
  noTrunkRules,
  Token,
  type OpenPullRequestList,
  type StackSeed,
  type TrunkRuleList,
} from '@lo/github';
import {
  everyOpen,
  isObject,
  replayFetch,
  type Interaction,
  type Json,
  type ReplayFetch,
} from '@lo/testing';
import { expect, test } from 'vitest';

import { fromMerged, stackPullRequests, stacksOf, trunksOf } from '../src/github.ts';
import { readNeighbours } from '../src/neighbours.ts';
import { findStacks, layerOf, stackOf, type Stacks } from '../src/stacks.ts';
import { trunksAmong } from '../src/trunks.ts';
import {
  BRANCHES_LOOKED_UP,
  lookedUp,
  mergedPr,
  object,
  openPage,
  openPr,
  replay,
  REPO,
  type JsonObject,
} from './made.ts';
import { readAround } from './scenarios/neighbours.ts';

const NOW = Date.now();

/** The branch `pr` is into. */
function baseOf(pr: JsonObject): string {
  const base = pr['baseRefName'];
  return typeof base === 'string' ? base : '';
}

/** A made-up repository: its open pull requests and its merged ones, with nothing else to look up. */
interface Repository {
  readonly open: readonly JsonObject[];
  readonly merged?: readonly JsonObject[];
}

/** What GitHub answers about `repository`. */
function answers({ open, merged = [] }: Repository): Interaction[] {
  const bases = [...new Set([...open, ...merged].map(baseOf))];
  const lookups: Interaction[] = [];
  for (let start = 0; start < bases.length; start += BRANCHES_LOOKED_UP) {
    const branches = bases.slice(start, start + BRANCHES_LOOKED_UP);
    const from = (branch: string): Json[] => merged.filter((pr) => pr['headRefName'] === branch);
    lookups.push(lookedUp(branches, branches.map(from)));
  }
  return [openPage([...open], [...merged]), ...lookups];
}

/** How the walk around the pull requests numbered `around` went. */
interface Walked {
  readonly list: OpenPullRequestList;
  /** The open pull requests found, by number. */
  readonly found: number[];
  readonly stacks: Stacks;
  /** The variables of each request around them, in order. */
  readonly steps: JsonObject[];
}

/** Reads what's around the pull requests numbered `around`, open or, as `landed` says, not. */
async function around(
  repository: Repository,
  numbers: readonly number[],
  {
    rules = noTrunkRules(),
    known,
    landed = [],
  }: { rules?: TrunkRuleList; known?: OpenPullRequestList; landed?: readonly StackSeed[] } = {},
): Promise<Walked> {
  const all = answers(repository);
  const fetch = replay(all);
  const seeds = [...everyOpen(all).filter(({ number }) => numbers.includes(number)), ...landed];
  const client = new GithubClient({ fetch, token: new Token('gho_FAKE') });
  const ask = { seeds, known, carry: true, rules, readRules: false, now: NOW };
  const { list } = await readNeighbours(client, REPO, ask);
  return {
    list,
    found: list.pullRequests.map((pr) => pr.number).toSorted((a, b) => a - b),
    stacks: stacksOf(list, rules),
    steps: stepsOf(fetch),
  };
}

/** The variables of each `StackNeighbours` request sent. */
function stepsOf(fetch: ReplayFetch): JsonObject[] {
  return fetch.seen.flatMap(({ method, body }) => {
    if (method === 'GET') return [];
    const sent: Json = JSON.parse(new TextDecoder().decode(body));
    if (!isObject(sent) || sent['operationName'] !== 'StackNeighbours') return [];
    return [object(sent['variables'])];
  });
}

/** A chain of open pull requests on `main`, numbered from 1, each holding only its own commit. */
function chain(length: number): JsonObject[] {
  return Array.from({ length }, (_, index) =>
    openPr(index + 1, index === 0 ? 'main' : `c${index}`, `c${index + 1}`, [`k${index + 1}`]),
  );
}

/** Pull requests numbered from `first`, `count` of them, onto `base`. */
function onto(base: string, first: number, count: number): JsonObject[] {
  return Array.from({ length: count }, (_, index) => {
    const number = first + index;
    return openPr(number, base, `x${number}`, [`own${number}`]);
  });
}

/** What's around pull request `number` of rozed-dev/e2e, as recorded, and the requests it took. */
async function recorded(number: number) {
  const fetch = replayFetch('neighbours');
  const client = new GithubClient({ fetch, token: new Token('gho_FAKE') });
  const list = await readAround(client, number);
  const stacks = stacksOf(list, noTrunkRules());
  return { list, stack: stackOf(stacks, number)?.layers, steps: stepsOf(fetch).length, stacks };
}

test('github’s own answers give the stack around each pull request, and no other', async () => {
  // The chain's trees and GitHub's stack, whole from one layer.
  expect(await recorded(4)).toMatchObject({ stack: [2, 3, 4, 6, 5], steps: 3 });
  expect(await recorded(7)).toMatchObject({ stack: [7, 8], steps: 2 });
  // In no stack, though the repository has hundreds of open pull requests.
  const lone = await recorded(19);
  expect(lone).toMatchObject({ stack: [19], steps: 1, list: { merged: [], leftOut: [] } });
  // Its lower layer, squash-merged, holds commits it still lists.
  const above = await recorded(403);
  expect(above.list.merged.map(({ number }) => number)).toEqual([402]);
  expect(layerOf(above.stacks, 403)).toMatchObject({
    rule: 'sharedCommits',
    needsRebase: { merged: 402 },
  });
  // And from that layer, or one closed, what's on it, if anything.
  const merged = await recorded(402);
  expect(merged.list.pullRequests.map(({ number }) => number)).toEqual([403]);
  expect((await recorded(1)).list).toMatchObject({ around: [1], pullRequests: [], merged: [] });
});

test('a pull request in no stack takes one request, and brings no other', async () => {
  const { found, steps, list } = await around({ open: [...chain(1), ...onto('main', 2, 60)] }, [1]);
  expect(found).toEqual([1]);
  expect(steps).toHaveLength(1);
  expect(steps[0]).toMatchObject({ ids: ['PR_1'], base0: 'c1', ask1: false });
  expect([list.leftOut, list.truncated, list.around]).toEqual([[], false, [1]]);
});

test('a stack is read whole from any of its layers, a step a layer at most', async () => {
  const open = [...chain(5), ...onto('main', 10, 5)];
  for (const [number, most] of [
    [1, 5],
    [3, 3],
    [5, 5],
  ] as const) {
    const { found, stacks, steps } = await around({ open }, [number]);
    expect(found).toEqual([1, 2, 3, 4, 5]);
    expect(stackOf(stacks, number)?.layers).toEqual([1, 2, 3, 4, 5]);
    expect(steps.length).toBeLessThanOrEqual(most);
  }
  // Read again, all of it is asked about at once.
  const before = await around({ open }, [5]);
  const again = await around({ open }, [5], { known: before.list });
  expect(again.steps).toHaveLength(1);
  expect(again.list).toEqual(before.list);
});

test('layers that share commits, or a GitHub stack, are found together', async () => {
  // Ten layers, each holding the commits of those below it, as GitHub shows them all on `main`.
  const names = Array.from({ length: 10 }, (_, index) => `k${index + 1}`);
  const shared = names.map((name, index) =>
    openPr(index + 1, 'main', name, names.slice(0, index + 1)),
  );
  const down = await around({ open: shared }, [10]);
  expect(stackOf(down.stacks, 10)?.layers).toHaveLength(10);
  expect(down.steps.length).toBeLessThanOrEqual(3);

  const native = names.map((name, index) => ({
    ...openPr(index + 1, 'main', name, [name]),
    stackEntry: { position: index + 1, stack: { number: 99, size: 10, baseRefName: 'main' } },
  }));
  const { stacks, steps } = await around({ open: native }, [4]);
  expect(stackOf(stacks, 4)?.layers).toHaveLength(10);
  expect(steps.length).toBeLessThanOrEqual(3);
});

test('a branch hundreds sit on is read around the one shown, and says what it left out', async () => {
  // Nothing protects `develop`, whose release pull request puts every feature on it.
  const release = openPr(1, 'main', 'develop', ['d1']);
  const features = onto('develop', 2, 300);
  const above = openPr(400, 'x150', 'above', ['above']);
  const open = [release, ...features, above];
  const { list, stacks, steps } = await around({ open }, [150]);
  expect(layerOf(stacks, 150)?.parent).toEqual({ kind: 'pr', number: 1 });
  expect(layerOf(stacks, 150)?.children).toEqual([400]);
  // It has every other feature beside it, up to a point.
  expect(list.leftOut).toContain(1);
  expect(list.truncated).toBe(false);
  expect(isAround(list, 150)).toBe(true);
  // Which of the features beside it have layers of their own isn't known.
  expect(isAround(list, 151)).toBe(false);
  const asked = steps.reduce(
    (total, step) =>
      total + Array.from({ length: 10 }, (_, i) => step[`ask${i}`]).filter(Boolean).length,
    0,
  );
  expect(asked).toBeLessThan(60);

  // Everything on the one shown is, however many.
  const all = await around({ open }, [1]);
  expect(all.found).toHaveLength(302);
  expect(all.list.leftOut).toEqual([]);
});

test('one GitHub gives nothing of when asked about it is said to be left out', async () => {
  // Only the commit they share says that #2 is there.
  const all = answers({
    open: [openPr(1, 'main', 'a', ['k1']), openPr(2, 'main', 'b', ['k1', 'k2'])],
  });
  const replayed = replay(all);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const body: Json = JSON.parse(await (await replayed(input, init)).text());
    const data = object(object(body)['data']);
    const { nodes } = data;
    if (Array.isArray(nodes)) {
      data['nodes'] = nodes.map((node) => (isObject(node) && node['id'] === 'PR_2' ? null : node));
    }
    return Response.json(body);
  };
  const { list } = await readNeighbours(
    new GithubClient({ fetch, token: new Token('gho_FAKE') }),
    REPO,
    {
      seeds: everyOpen(all).filter(({ number }) => number === 1),
      known: undefined,
      carry: true,
      rules: noTrunkRules(),
      readRules: false,
      now: NOW,
    },
  );
  expect(list.pullRequests.map(({ number }) => number)).toEqual([1]);
  expect(list.leftOut).toEqual([1]);
});

test('a trunk leads nowhere, whether a ruleset or a protection rule names it', async () => {
  const release = openPr(1, 'main', 'develop', ['d1']);
  const open = [release, ...onto('develop', 2, 40)];
  const rules: TrunkRuleList = {
    rulesets: [{ include: ['refs/heads/develop'], exclude: [], gatesMerging: true, queue: false }],
    unavailable: undefined,
    leftOut: false,
  };
  expect((await around({ open }, [5], { rules })).found).toEqual([5]);
  expect((await around({ open }, [1], { rules })).found).toEqual([1]);

  const covered = open.map((pr) => {
    const copy = structuredClone(pr);
    if (pr['baseRefName'] === 'develop') {
      object(copy['baseRef'])['refUpdateRule'] = { pattern: 'develop' };
    }
    if (pr['headRefName'] === 'develop')
      object(copy['headRef'])['refUpdateRule'] = { pattern: 'develop' };
    return copy;
  });
  expect((await around({ open: covered }, [5])).found).toEqual([5]);
  expect((await around({ open: covered }, [1])).found).toEqual([1]);
});

test('a merged layer leads on to the open ones it sat on', async () => {
  // #3 targets `m`, which merged into `p`, which #1 comes from and #4 sits on too.
  const open = [
    openPr(1, 'main', 'p', ['p1']),
    openPr(3, 'm', 'top', ['t1']),
    openPr(4, 'p', 'other', ['o1']),
  ];
  const merged = [mergedPr(2, 'p', 'm', ['m1'], 'squash')];
  // `m` hasn't moved since it merged.
  object(object(open[1]?.['baseRef'])['target'])['oid'] = merged[0]?.['headRefOid'] ?? null;
  const { found, stacks, list } = await around({ open, merged }, [3]);
  expect(found).toEqual([1, 3, 4]);
  expect(list.merged.map((pr) => pr.number)).toEqual([2]);
  expect(layerOf(stacks, 3)?.parent).toEqual({ kind: 'pr', number: 1 });
});

test('what sat on one that merged or closed is found around it', async () => {
  const open = [openPr(2, 'gone', 'b', ['a1', 'b1']), openPr(3, 'b', 'c', ['c1'])];
  const seed = { number: 1, head: 'gone', base: 'main', defaultBranch: 'main' };
  // Merged, by its commits and its branch.
  const merged = [mergedPr(1, 'main', 'gone', ['a1'], 'squash')];
  const after = await around({ open, merged }, [], { landed: [{ ...seed, id: 'merged 1' }] });
  expect(after.found).toEqual([2, 3]);
  expect(after.list.around).toEqual([1]);
  // Closed, which GitHub gives nothing more of, by its branch.
  const closed = await around({ open }, [], { landed: [{ ...seed, id: 'closed 1' }] });
  expect(closed.found).toEqual([2, 3]);
});

test('a pull request that left the stack is no longer listed', async () => {
  const before = await around({ open: chain(3) }, [1]);
  expect(before.found).toEqual([1, 2, 3]);
  const open = chain(3);
  object(open[1])['baseRefName'] = 'main';
  const { found } = await around({ open }, [1], { known: before.list });
  expect(found).toEqual([1]);
});

/** A generator of the same numbers for the same `seed`, each from 0 up to its argument. */
function dice(seed: number): (sides: number) => number {
  let state = seed + 1;
  return (sides) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % sides;
  };
}

/** A branch of a made-up repository: its commits since `main`, and those its pull request lists. */
interface Branch {
  readonly name: string;
  readonly commits: string[];
  readonly listed: string[];
}

/** A repository of stacks, chains with moved bases, merged layers and lone pull requests. */
function randomRepository(seed: number): Repository {
  const roll = dice(seed);
  const main: Branch = { name: 'main', commits: [], listed: [] };
  const branches = [main];
  const merged: JsonObject[] = [];
  const made: (() => JsonObject)[] = [];
  const stacks = [0, 0];
  const count = 6 + roll(14);
  for (let number = 1; number <= count; number++) {
    const on = branches[roll(branches.length)] ?? main;
    const own = Array.from({ length: 1 + roll(2) }, (_, index) => `n${number}c${index}`);
    // Nothing merges into a branch that merged already: what sits on it then is on its own.
    const lands = roll(4) === 0 && !merged.some((each) => each['headRefName'] === on.name);
    // An open one's base may have been moved onto `main`, so only its commits link it.
    const moved = roll(4) === 0 && !lands;
    const base = moved ? 'main' : on.name;
    const commits = [...on.commits, ...own];
    const branch: Branch = { name: `b${number}`, commits, listed: moved ? [...commits] : own };
    branches.push(branch);
    if (lands) {
      const how = roll(2) === 0 ? 'squash' : 'merge';
      merged.push(mergedPr(number, base, branch.name, branch.listed, how));
      // The branch it merged into has its commits, or the one it was squashed into.
      const into = branches.find(({ name }) => name === base);
      const landed = [...(how === 'merge' ? own : []), `${how}${number}`];
      if (into && into !== main)
        for (const list of [into.commits, into.listed]) list.push(...landed);
      continue;
    }
    const below = merged.find((each) => each['headRefName'] === base);
    // The merged one's branch stays where it was, or moves on.
    const stays = roll(3) > 0;
    const stack = roll(5);
    const position = stack < 2 ? (stacks[stack] = (stacks[stack] ?? 0) + 1) : 0;
    made.push(() => {
      const pr = openPr(number, base, branch.name, branch.listed);
      if (below && stays) {
        object(object(pr['baseRef'])['target'])['oid'] = below['headRefOid'] ?? null;
      }
      if (position > 0) {
        const native = { number: 100 + stack, size: 9, baseRefName: 'main' };
        pr['stackEntry'] = { position, stack: native };
      }
      return pr;
    });
  }
  return { open: made.map((make) => make()), merged };
}

test('a stack found from its neighbours is the one found among every pull request', async () => {
  for (let seed = 0; seed < 60; seed++) {
    const repository = randomRepository(seed);
    const numbers = repository.open.map((pr) => Number(pr['number']));
    if (numbers.length === 0) continue;
    const every = await around(repository, numbers);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- made up as GitHub gives them.
    const merged = (repository.merged ?? []).map((pr) => fromMerged(pr as never));
    const open = stackPullRequests({ ...every.list, merged: [] });
    const prs = [...open, ...merged];
    const whole = findStacks(prs, trunksAmong(trunksOf(every.list, noTrunkRules()), prs));
    for (const number of numbers) {
      const { stacks, list } = await around(repository, [number]);
      const layers = stackOf(stacks, number)?.layers ?? [];
      const expected = stackOf(whole, number)?.layers ?? [];
      expect([seed, number, list.leftOut, layers]).toEqual([seed, number, [], expected]);
      for (const layer of layers) {
        expect([seed, number, layerOf(stacks, layer)]).toEqual([
          seed,
          number,
          layerOf(whole, layer),
        ]);
      }
    }
  }
});
