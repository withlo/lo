/** The open pull requests around the ones Lo shows, found a step at a time in made-up repositories. */

import {
  GithubClient,
  isAround,
  noTrunkRules,
  Token,
  type Neighbours,
  type NeighboursAsk,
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
import { expect, test, vi } from 'vitest';

import { fromMerged, stackPullRequests, stacksOf, trunksOf } from '../src/github.ts';
import { readNeighbours } from '../src/neighbours.ts';
import { findStacks, layerOf, stackOf, type Stacks } from '../src/stacks.ts';
import { trunksAmong } from '../src/trunks.ts';
import {
  askAround,
  BRANCHES_LOOKED_UP,
  lookedUp,
  mergedPr,
  object,
  oid,
  openPage,
  openPr,
  replay,
  REPO,
  text,
  type JsonObject,
} from './made.ts';
import { readAround, inTurn } from './scenarios/neighbours.ts';

const NOW = Date.now();

/** The branch `pr` is into. */
function baseOf(pr: JsonObject): string {
  return text(pr['baseRefName']);
}

/** A made-up repository: its open pull requests and its merged ones, with nothing else to look up. */
interface Repository {
  readonly open: readonly JsonObject[];
  readonly merged?: readonly JsonObject[];
  /** Those closed without merging. */
  readonly closed?: readonly JsonObject[];
}

/** What GitHub answers about `repository`. */
function answers({ open, merged = [], closed = [] }: Repository): Interaction[] {
  const bases = [...new Set([...open, ...merged, ...closed].map(baseOf))];
  const lookups: Interaction[] = [];
  for (let start = 0; start < bases.length; start += BRANCHES_LOOKED_UP) {
    const branches = bases.slice(start, start + BRANCHES_LOOKED_UP);
    const from = (branch: string): Json[] => merged.filter((pr) => pr['headRefName'] === branch);
    lookups.push(lookedUp(branches, branches.map(from)));
  }
  return [openPage([...open], [...merged], [...closed]), ...lookups];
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
  const { list } = await readNeighbours(client, REPO, askAround(seeds, { known, rules, now: NOW }));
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
  const client = new GithubClient({ fetch: inTurn(fetch), token: new Token('gho_FAKE') });
  const list = await readAround(client, number);
  const stacks = stacksOf(list, noTrunkRules());
  return { list, stack: stackOf(stacks, number)?.layers, steps: stepsOf(fetch).length, stacks };
}

test('github’s own answers give the stack around each pull request, and no other', async () => {
  // The chain's trees and GitHub's stack, whole from one layer.
  expect(await recorded(4)).toMatchObject({ stack: [2, 3, 4, 6, 5], steps: 5 });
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

  // Everything on the one shown is, however many, though only of the nearest who holds their commits.
  const all = await around({ open }, [1]);
  expect(all.found).toHaveLength(302);
  expect(all.list.leftOut).not.toContain(1);
  expect(all.list.leftOut).toHaveLength(302 - 200);
  expect(all.list.commits.unread).toEqual([]);
});

/** A request sent for a made-up repository: its operation, or the path of a GET, and what it cost. */
interface Sent {
  readonly what: string;
  readonly variables: JsonObject;
  readonly status: number;
  /** The points GitHub takes for it: none for a GET. */
  readonly points: number;
}

/** What GitHub takes for `operation` asked with `variables`: more only for the pages after a first. */
function pointsOf(operation: string, variables: JsonObject): number {
  if (operation !== 'StackNeighbours' || variables['first'] !== 100) return 1;
  return Array.from({ length: 10 }, (_, index) => variables[`ask${index}`]).filter(Boolean).length;
}

const MINUTE = 60_000;

/**
 * GitHub, answering about a made-up repository as it stands, which a test changes between reads, and
 * counting what each answer costs as GitHub does.
 */
class Changing {
  repository: Repository;
  /** Changes an answer, as GitHub does when it leaves something out, or gives its response. */
  change: ((what: string, data: JsonObject, variables: JsonObject) => Response | void) | undefined;
  /** When it answers `what`, if not at once. */
  after: ((what: string, variables: JsonObject) => Promise<void> | undefined) | undefined;
  /** The types of the rules that apply to a branch, by its name. */
  rules: { readonly [branch: string]: readonly string[] } = {};
  readonly sent: Sent[] = [];
  readonly parts: OpenPullRequestList[] = [];
  now = Date.parse('2026-12-01T00:00:00Z');
  #answers: { readonly of: Repository; readonly fetch: ReplayFetch } | undefined;
  #kept: unknown;

  constructor(repository: Repository) {
    this.repository = repository;
  }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (this.#answers?.of !== this.repository) {
      this.#answers = { of: this.repository, fetch: replay(answers(this.repository)) };
    }
    const answer = this.#answers.fetch;
    if (request.method === 'GET') {
      const what = new URL(request.url).pathname.replace('/repos/o/r/', '');
      const branch = what.startsWith('rules/branches/') ? what.split('/')[2] : undefined;
      const rules = (this.rules[branch ?? ''] ?? []).map((type) => ({ type }));
      const given = branch === undefined ? await answer(request) : Response.json(rules);
      this.sent.push({ what, variables: {}, status: given.status, points: 0 });
      return given;
    }
    const { operationName, variables: sent }: JsonObject = JSON.parse(await request.clone().text());
    const [what, variables] = [text(operationName), object(sent)];
    await this.after?.(what, variables);
    const body: Json = JSON.parse(await (await answer(request)).text());
    const data = object(object(body)['data']);
    const points = pointsOf(what, variables);
    this.sent.push({ what, variables, status: 200, points });
    const rateLimit = { cost: points, limit: 5000, remaining: 4000, used: 1000 };
    data['rateLimit'] = { ...rateLimit, resetAt: '2026-12-31T00:00:00Z' };
    return this.change?.(what, data, variables) ?? Response.json(body);
  };

  /** How many points the requests since the last {@link Changing.clear} cost. */
  get points(): number {
    return this.sent.reduce((total, { points }) => total + points, 0);
  }

  clear(): void {
    this.sent.length = 0;
    this.parts.length = 0;
  }

  /** The pull request numbered `number`, as Lo knows one it looks around. */
  seed(number: number): StackSeed {
    const { open, merged = [], closed = [] } = this.repository;
    const pr = [...open, ...merged, ...closed].find((each) => each['number'] === number);
    if (!pr) throw new Error(`there's no #${number}`);
    const [id, head] = [text(pr['id']), text(pr['headRefName'])];
    return { id, number, head, base: baseOf(pr), defaultBranch: 'main' };
  }

  /** Reads what's around the pull requests `numbers`, the first on screen, going on from the last read. */
  async read(numbers: readonly number[], more: Partial<NeighboursAsk> = {}): Promise<Neighbours> {
    const client = new GithubClient({ fetch: this.fetch, token: new Token('gho_FAKE') });
    const seeds = numbers.map((number) => this.seed(number));
    const part = (list: OpenPullRequestList) => void this.parts.push(structuredClone(list));
    const { now } = this;
    const ask = askAround(seeds, { now, part, kept: this.#kept, ...more });
    const read = await readNeighbours(client, REPO, ask);
    this.#kept = read.kept;
    return read;
  }

  /** Moves on by `time`, ten minutes unless given, and has `change` change the repository halfway. */
  later(change?: (repository: Repository, when: string) => Repository, time = 10 * MINUTE): void {
    this.now += time;
    const when = new Date(this.now - time / 2).toISOString();
    this.repository = change?.(this.repository, when) ?? this.repository;
  }

  /** The operations asked for points since the last {@link Changing.clear}. */
  get asked(): string[] {
    return this.sent.filter(({ points }) => points > 0).map(({ what }) => what);
  }
}

/** `repository`, with `fields` in place of those of its open pull request `number`. */
function withFields(repository: Repository, number: number, fields: JsonObject): Repository {
  const open = repository.open.map((pr) => (pr['number'] === number ? { ...pr, ...fields } : pr));
  return { ...repository, open };
}

test('one that shares a commit is found however many do, and one GitHub names no more is asked for again', async () => {
  // Twenty-four hold `c`, and the last of them, opened after them all, is `c` itself: below every one.
  const above = Array.from({ length: 24 }, (_, index) =>
    openPr(index + 1, 'main', `f${index + 1}`, ['c', `own${index + 1}`]),
  );
  const github = new Changing({ open: [...above, openPr(30, 'main', 'low', ['c'])] });
  const { list } = await github.read([1]);
  expect(layerOf(stacksOf(list, noTrunkRules()), 1)?.parent).toEqual({ kind: 'pr', number: 30 });
  expect(list.commits).toEqual({ reading: [], unread: [] });
  // The next page after the first twenty.
  const pages = github.sent.filter(({ what }) => what === 'CommitHolders');
  expect(pages.map(({ variables }) => variables['after'])).toContain('20');
});

test('who holds a pull request’s commits is asked again at once, and unknown without an answer', async () => {
  const open = [openPr(1, 'main', 'a', ['k1', 'k2']), openPr(2, 'main', 'b', ['k1'])];
  /** Reads #1, whose commit `k1` GitHub leaves out of its first `times` answers, as `how` says. */
  const left = async (times: number, how: 'null' | 'one' | 'error') => {
    const github = new Changing({ open });
    let refused = 0;
    github.change = (what, data) => {
      if (what !== 'CommitHolders') return undefined;
      const { nodes } = data;
      const commit = Array.isArray(nodes)
        ? nodes.filter(isObject).find(({ id }) => id === `commit ${oid('k1')}`)
        : undefined;
      if (!commit || refused >= times) return undefined;
      refused += 1;
      if (how === 'error') return new Response('<html>', { status: 502 });
      // The field is null when GitHub fails to find them, and so is one it can't show.
      if (how === 'null') commit['associatedPullRequests'] = null;
      else object(commit['associatedPullRequests'])['nodes'] = [null];
      return undefined;
    };
    const { list } = await github.read([1]);
    const { parent } = layerOf(stacksOf(list, noTrunkRules()), 1) ?? {};
    return { ...list.commits, on: parent?.kind === 'pr' ? parent.number : undefined };
  };
  for (const how of ['null', 'one', 'error'] as const) {
    expect([how, await left(1, how)]).toEqual([how, { reading: [], unread: [], on: 2 }]);
    expect([how, await left(9, how)]).toEqual([how, { reading: [], unread: [1], on: undefined }]);
  }
});

test('one GitHub names, and gives nothing of when asked about it, leaves it unknown who holds its commits', async () => {
  const open = [openPr(1, 'main', 'a', ['k1', 'k2']), openPr(2, 'main', 'b', ['k1'])];
  const github = new Changing({ open });
  let refused = 0;
  github.change = (_, data) => {
    const { nodes } = data;
    if (!Array.isArray(nodes)) return;
    data['nodes'] = nodes.map((node) => {
      if (!isObject(node) || node['id'] !== 'PR_2') return node;
      refused += 1;
      return null;
    });
  };
  const { list } = await github.read([1]);
  expect(list.pullRequests.map(({ number }) => number)).toEqual([1]);
  expect([list.commits.unread, list.leftOut, refused]).toEqual([[1], [1], 2]);
  // The next read asks for it again, and finds it.
  github.change = undefined;
  github.later();
  const again = await github.read([1]);
  expect(again.list.commits.unread).toEqual([]);
  expect(layerOf(stacksOf(again.list, noTrunkRules()), 1)?.parent).toEqual({
    kind: 'pr',
    number: 2,
  });
});

test('every commit of the one on screen, and of those below it, is asked about', async () => {
  // #2 is #1's oldest commit but for the latest twenty, and #3 is one of #2's.
  const names = Array.from({ length: 60 }, (_, index) => `k${index}`);
  const open = [
    openPr(1, 'main', 'top', names),
    openPr(2, 'main', 'low', names.slice(0, 30)),
    openPr(3, 'main', 'lowest', names.slice(0, 2)),
  ];
  const { list } = await new Changing({ open }).read([1]);
  const stacks = stacksOf(list, noTrunkRules());
  expect(stackOf(stacks, 1)?.layers).toEqual([3, 2, 1]);
  expect(list.commits.unread).toEqual([]);
  // GitHub gives no more than two hundred of one's commits this way.
  const long = Array.from({ length: 230 }, (_, index) => `k${index}`);
  const most = await new Changing({ open: [openPr(1, 'main', 'top', long)] }).read([1]);
  expect(most.list.commits.unread).toEqual([1]);
});

test('the stack on screen is told before who holds its commits, and before any other', async () => {
  const open = [
    ...chain(3),
    openPr(10, 'main', 'x', ['x1', 'x0']),
    openPr(11, 'x', 'y', ['y1']),
    openPr(12, 'main', 'z', ['x1']),
  ];
  const github = new Changing({ open });
  const { promise, resolve } = Promise.withResolvers<void>();
  github.after = (what) => (what === 'CommitHolders' ? promise : undefined);
  const reading = github.read([10, 2]);
  await vi.waitFor(() => expect(github.parts).toHaveLength(1));
  // #10 and what's on it, though whose commits it holds isn't known, and nothing of #2.
  const [part] = github.parts;
  expect(part?.pullRequests.map(({ number }) => number)).toEqual([11, 10]);
  expect([part?.around, part?.commits]).toEqual([[10], { reading: [10], unread: [] }]);
  resolve();
  const { list } = await reading;
  // Then that #12 is below it, while who holds the commits of #2 and #1 is still to come.
  expect(github.parts.map(({ commits }) => commits.reading)).toEqual([[10], [1, 2]]);
  const slow = github.sent.filter(({ what }) => what === 'CommitHolders');
  expect(slow[0]?.variables['ids']).toEqual([`commit ${oid('x1')}`, `commit ${oid('x0')}`]);
  expect(list.around).toEqual([10, 2]);
  expect(layerOf(stacksOf(list, noTrunkRules()), 10)?.parent).toEqual({ kind: 'pr', number: 12 });
});

test('a stack known already stands until who holds a new commit of it is known', async () => {
  const github = new Changing({ open: chain(3) });
  await github.read([2]);
  github.clear();
  github.later((before, when) => {
    const pushed = at([...commitsOf(before.open.find((pr) => pr['number'] === 2)), 'pushed']);
    return withFields(before, 2, { ...pushed, updatedAt: when });
  });
  const { list } = await github.read([2]);
  expect(github.asked).toContain('CommitHolders');
  expect(github.parts).toEqual([]);
  expect(list.pullRequests.find(({ number }) => number === 2)?.headRefOid).toBe(oid('pushed'));
});

test('a stack nothing changed in costs nothing to read again', async () => {
  const github = new Changing({ open: [...chain(3), ...onto('main', 10, 5)] });
  const { list } = await github.read([2]);
  const again = async () => {
    github.clear();
    expect((await github.read([2])).list).toEqual(list);
    return github.sent.map(({ what, status }) => [what, status]);
  };
  const [pulls, stacks] = [
    ['pulls', 304],
    ['stacks', 304],
  ];
  github.later();
  expect(await again()).toEqual([pulls, stacks]);
  // A comment on one of its layers changes none of what's read.
  github.later((before, when) => withFields(before, 3, { updatedAt: when }));
  expect(await again()).toEqual([['pulls', 200], stacks]);
  // One in no stack is only asked whether it holds a layer's commits, once for the commit it's at.
  for (const more of [[['PullCommits', 200]], []]) {
    const title = `Renamed ${more.length}`;
    github.later((before, when) => withFields(before, 10, { title, updatedAt: when }));
    expect(await again()).toEqual([['pulls', 200], stacks, ...more]);
  }
});

/** What the layer at `position` of a GitHub stack of two says of that. */
function inStack(position: number): JsonObject {
  return { stackEntry: { position, stack: { number: 9, size: 2, baseRefName: 'main' } } };
}

test('one that joins the GitHub stack, or leaves it, is found though its own entry didn’t change', async () => {
  const github = new Changing({ open: onto('main', 1, 4) });
  expect((await github.read([1])).list.pullRequests).toHaveLength(1);
  github.later((before) => withFields(withFields(before, 1, inStack(1)), 3, inStack(2)));
  const { list } = await github.read([1]);
  expect(stackOf(stacksOf(list, noTrunkRules()), 1)?.layers).toEqual([1, 3]);
  github.later((before) => withFields(before, 3, { stackEntry: null }));
  expect((await github.read([1])).list.pullRequests).toHaveLength(1);
});

test('after more changes than GitHub lists at once, everything is read again', async () => {
  const github = new Changing({ open: [...chain(3), ...onto('main', 10, 60)] });
  await github.read([1]);
  // #3 moves off the stack, then sixty others are pushed to, as while a laptop sleeps.
  github.later((before, when) => {
    const moved = withFields(before, 3, { baseRefName: 'main', updatedAt: when });
    const after = new Date(Date.parse(when) + MINUTE).toISOString();
    const touched = onto('main', 10, 60).map((pr) => ({ ...pr, title: 'new', updatedAt: after }));
    return { open: [...moved.open.slice(0, 3), ...touched] };
  });
  const { list } = await github.read([1]);
  expect(list.pullRequests.map(({ number }) => number)).toEqual([2, 1]);
});

test('three hundred on one branch take a fraction of an hour’s points', async () => {
  const release = openPr(1, 'main', 'develop', ['d1']);
  const github = new Changing({ open: [release, ...onto('develop', 2, 300)] });
  // The one they're all on, and one of them.
  const { list } = await github.read([1, 150]);
  expect(list.pullRequests).toHaveLength(301);
  expect(list.commits.unread).toEqual([]);
  expect(github.points).toBeLessThan(80);
  // An hour in which one of them is pushed to every two minutes, and is read again each time.
  for (let number = 2; number < 32; number++) {
    const pushed = openPr(number, 'develop', `x${number}`, [`own${number}`, `more${number}`]);
    github.later(
      (before, when) => withFields(before, number, { ...pushed, updatedAt: when }),
      2 * MINUTE,
    );
    const read = await github.read([1, 150]);
    const its = read.list.pullRequests.find((pr) => pr.number === number);
    expect(its?.headRefOid).toBe(oid(`more${number}`));
  }
  expect(github.points).toBeLessThan(250);
  github.clear();
  for (let read = 0; read < 30; read++) {
    // The last push may show late, so it's asked about again once.
    if (read === 1) github.clear();
    github.later(undefined, 2 * MINUTE);
    await github.read([1, 150]);
  }
  expect(github.points).toBe(0);
});

test('a read takes no more points than it may, and says what it leaves unknown', async () => {
  const release = openPr(1, 'main', 'develop', ['d1']);
  const github = new Changing({
    open: [release, ...onto('develop', 2, 300), openPr(400, 'x9', 'y', ['y1'])],
  });
  let spent = 0;
  const spend = (points: number) => void (spent += points);
  // With the hour's points nearly gone, it's the one on screen that's read.
  const { list } = await github.read([9, 1], { room: 105, spend });
  expect(spent).toBe(github.points);
  expect(spent).toBeLessThanOrEqual(105);
  expect(layerOf(stacksOf(list, noTrunkRules()), 9)).toMatchObject({
    parent: { kind: 'pr', number: 1 },
    children: [400],
  });
  expect(list.commits.unread).not.toContain(9);
  expect(list.leftOut).toEqual(expect.arrayContaining([1, 9]));
  // With none left, nothing is said to be known.
  const none = await new Changing(github.repository).read([9], { room: 0 });
  expect([none.list.leftOut, none.list.pullRequests]).toEqual([[9], []]);
});

test('a tab opened later has its own branches checked while the rulesets can’t be read', async () => {
  // `develop` and `next` each have a release pull request, and a ruleset Lo can't list.
  const open = [
    openPr(1, 'main', 'develop', ['d1']),
    openPr(2, 'develop', 'a', ['a1']),
    openPr(3, 'main', 'next', ['n1']),
    openPr(4, 'next', 'b', ['b1']),
  ];
  const github = new Changing({ open });
  github.rules = { develop: ['pull_request'], next: ['pull_request'] };
  const rules: TrunkRuleList = { rulesets: [], unavailable: 'Not found', leftOut: false };
  const first = await github.read([2], { rules });
  expect(first.rules?.rulesets).toHaveLength(1);
  github.later();
  const second = await github.read([2, 4], { rules: first.rules });
  const known = second.rules ?? noTrunkRules();
  expect(known.rulesets.map(({ include }) => include)).toEqual([
    ['refs/heads/develop'],
    ['refs/heads/next'],
  ]);
  expect(layerOf(stacksOf(second.list, known), 4)?.parent).toEqual({
    kind: 'branch',
    branch: 'next',
  });
  // Each is checked once.
  github.clear();
  github.later();
  await github.read([2, 4], { rules: known });
  expect(github.sent.filter(({ what }) => what.startsWith('rules/'))).toEqual([]);
});

test('what sits on a branch merged into one’s own is found, however many merged into it', async () => {
  const names = Array.from({ length: 8 }, (_, index) => `m${index}`);
  const merged = names.map((name, index) => mergedPr(10 + index, 'p', name, [`${name}c`], 'merge'));
  const commits = names.flatMap((name, index) => [`${name}c`, `merge${10 + index}`]);
  const open = [openPr(1, 'main', 'p', [...commits, 'p1']), openPr(2, 'm3', 'on', ['on1'])];
  const { list } = await new Changing({ open, merged }).read([1]);
  expect(list.pullRequests.map(({ number }) => number)).toEqual([2, 1]);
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
  /** The merged ones' branches that stay where they were. Others move on. */
  const stay = new Set<string>();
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
      if (roll(3) > 0) stay.add(branch.name);
      merged.push(mergedPr(number, base, branch.name, branch.listed, how));
      // The branch it merged into has its commits, or the one it was squashed into.
      const into = branches.find(({ name }) => name === base);
      const landed = [...(how === 'merge' ? own : []), `${how}${number}`];
      if (into && into !== main)
        for (const list of [into.commits, into.listed]) list.push(...landed);
      continue;
    }
    const below = merged.find((each) => each['headRefName'] === base);
    const stack = roll(5);
    const position = stack < 2 ? (stacks[stack] = (stacks[stack] ?? 0) + 1) : 0;
    made.push(() => {
      const pr = openPr(number, base, branch.name, branch.listed);
      if (below && stay.has(base)) {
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

/** Reading some tens of made-up repositories takes seconds where other tests run beside it. */
const MANY = { timeout: 30_000 };

test(
  'a stack found from its neighbours is the one found among every pull request',
  MANY,
  async () => {
    for (let seed = 0; seed < 40; seed++) {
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
  },
);

/** The SHAs of `pr`'s commits, oldest first. */
function commitsOf(pr: JsonObject | undefined): string[] {
  const nodes = pr ? object(pr['commits'])['nodes'] : [];
  return (Array.isArray(nodes) ? nodes : []).map((node) =>
    text(object(object(node)['commit'])['oid']),
  );
}

/** What a branch's pull request is once its commits are `names`. */
function at(names: readonly string[]): JsonObject {
  const nodes = [...new Set(names)].map((name) => ({ commit: { oid: oid(name) } }));
  return { commits: { nodes }, headRefOid: oid(names.at(-1) ?? '') };
}

/** `repository` after something happened to one of its pull requests at `when`, as `roll` says. */
function changedOnce(
  { open, merged = [], closed = [] }: Repository,
  when: string,
  roll: (sides: number) => number,
): Repository {
  const pr = open[roll(open.length)];
  if (!pr) return { open, merged, closed };
  const number = Number(pr['number']);
  const commit = `${number}at${Date.parse(when)}`;
  const others = [...open, ...merged].filter((each) => each !== pr);
  const branches = others.map((each) => text(each['headRefName']));
  const base = roll(3) === 0 ? 'main' : (branches[roll(branches.length)] ?? 'main');
  const moved = { ...pr, updatedAt: when };
  const instead = (...prs: JsonObject[]) => open.flatMap((each) => (each === pr ? prs : [each]));
  const native = { number: 100 + roll(2), size: 9, baseRefName: 'main' };
  switch (roll(9)) {
    case 0:
      return { open: instead({ ...moved, ...at([...commitsOf(pr), commit]) }), merged, closed };
    case 1: // Rewritten, without the commits it shared.
      return { open: instead({ ...moved, ...at([commit]) }), merged, closed };
    case 2:
      return { open: instead({ ...moved, baseRefName: base }), merged, closed };
    case 3:
      return { open: instead(), merged, closed: [...closed, moved] };
    case 4: {
      const how = roll(2) === 0 ? 'squash' : 'merge';
      const [into, own] = [baseOf(pr), commitsOf(pr)];
      const gone = mergedPr(number, into, text(pr['headRefName']), own, how);
      const landed = [...(how === 'merge' ? own : []), `${how}${number}`];
      const after = instead().map((each) =>
        each['headRefName'] === into
          ? { ...each, updatedAt: when, ...at([...commitsOf(each), ...landed]) }
          : each,
      );
      return {
        open: after,
        merged: [...merged, { ...gone, id: pr['id'] ?? null, updatedAt: when }],
        closed,
      };
    }
    case 5: {
      // GitHub's list says nothing of it but its stack.
      const position = 1 + open.filter(({ stackEntry }) => stackEntry !== null).length;
      const stackEntry = pr['stackEntry'] === null ? { position, stack: native } : null;
      return { open: instead({ ...pr, stackEntry }), merged, closed };
    }
    case 6: {
      // A new one, on the one picked or beside it, which shares its commits or not.
      const names = roll(2) === 0 ? [...commitsOf(pr), commit] : [commit];
      const next =
        1 + Math.max(...[...open, ...merged, ...closed].map((each) => Number(each['number'])));
      const added = openPr(next, base, `b${next}`, names);
      return { open: [...open, { ...added, updatedAt: when }], merged, closed };
    }
    case 7: {
      const [back] = closed;
      if (!back) return { open: instead({ ...moved, title: when }), merged, closed };
      return { open: [...open, { ...back, updatedAt: when }], merged, closed: closed.slice(1) };
    }
    default:
      return { open: instead(moved), merged, closed };
  }
}

/** Where `pr` says it is in its GitHub stack. */
function positionOf(pr: JsonObject): number {
  return Number(object(pr['stackEntry'])['position']);
}

/**
 * `repository` with each open one's base branch where the pull request from it is, or was last, and
 * the layers of a GitHub stack numbered from the bottom, as GitHub has them.
 */
function settled({ open, merged = [], closed = [] }: Repository): Repository {
  const tips = new Map(
    [...closed, ...merged, ...open].map((pr) => [pr['headRefName'], pr['headRefOid'] ?? null]),
  );
  const layers = Map.groupBy(
    open.filter(({ stackEntry }) => stackEntry !== null),
    (pr) => object(object(pr['stackEntry'])['stack'])['number'],
  );
  const places = new Map(
    [...layers.values()].flatMap((stack) => {
      const inPlace = stack.toSorted((a, b) => positionOf(a) - positionOf(b));
      return inPlace.map((pr, index): [JsonObject, number] => [pr, index + 1]);
    }),
  );
  const moved = open.map((pr) => {
    const tip = tips.get(pr['baseRefName'] ?? null);
    const target = { __typename: 'Commit', oid: tip ?? oid(baseOf(pr)) };
    const position = places.get(pr);
    const stackEntry =
      position === undefined ? null : { ...object(pr['stackEntry'] ?? null), position };
    return { ...pr, baseRef: { target, refUpdateRule: null }, stackEntry };
  });
  return { open: moved, merged, closed };
}

/** What someone can tell of a read. */
function told({ list }: Neighbours) {
  return {
    open: list.pullRequests,
    merged: list.merged.map(({ number }) => number),
    unknown: [list.leftOut, list.commits],
    stacks: stacksOf(list, noTrunkRules()),
  };
}

test(
  'what changed, read again alone, leaves the stacks as reading them anew finds them',
  MANY,
  async () => {
    for (let seed = 0; seed < 60; seed++) {
      const roll = dice(1000 + seed);
      const github = new Changing(settled(randomRepository(seed)));
      const numbers = github.repository.open.map((pr) => Number(pr['number']));
      const seeds = [...new Set([0, 1].flatMap(() => numbers[roll(numbers.length)] ?? []))];
      if (seeds.length === 0) continue;
      await github.read(seeds);
      for (let round = 0; round < 6; round++) {
        // Some of it as Lo asks, and then again some minutes later.
        const count = 1 + roll(4);
        for (let each = 0; each < count; each++) {
          const time = roll(2) === 0 ? MINUTE / 6 : 10 * MINUTE;
          github.later((before, when) => settled(changedOnce(before, when, roll)), time);
        }
        const anew = new Changing(github.repository);
        expect([seed, round, told(await github.read(seeds))]).toEqual([
          seed,
          round,
          told(await anew.read(seeds)),
        ]);
      }
    }
  },
);
