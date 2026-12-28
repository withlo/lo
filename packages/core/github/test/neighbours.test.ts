/**
 * Reading pull requests and what each leads to (`StackNeighbours`): how much one request asks, what
 * counts as next to a pull request, and what's no answer to go on from. `@lo/stacks` has the walk.
 */

import { expect, test } from 'vitest';

import { GithubClient } from '../src/client.ts';
import { GithubError } from '../src/errors.ts';
import { isAround, stackNeighbours, type OpenPullRequestList } from '../src/neighbours.ts';
import { RepoRef } from '../src/refs.ts';
import { Token } from '../src/token.ts';

const REPO = new RepoRef('o', 'r');

/** A `StackNeighbours` request's variables, of which only these are read here. */
interface Asked {
  ids: string[];
  first: number;
  [name: string]: unknown;
}

/** A client whose requests `answer` answers, given each one's variables, which `asked` holds. */
function asking(answer: (variables: Asked) => object) {
  const asked: Asked[] = [];
  const client = new GithubClient({
    token: new Token('gho_FAKE'),
    fetch: async (url, init) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what the client sends.
      const { variables } = (await new Request(url, init).json()) as { variables: Asked };
      asked.push(variables);
      return Response.json(answer(variables));
    },
  });
  return { client, asked };
}

/** A page of the pull requests on a branch: none, and what comes after `endCursor`, if anything. */
function page(endCursor: string | null = null, hasNextPage = endCursor !== null) {
  return { pageInfo: { hasNextPage, endCursor }, nodes: [] };
}

/** An answer with `pulls`, and `branch` for each branch asked about. */
function answered(variables: Asked, pulls: unknown[] = [], branch: unknown = page()) {
  const branches = Array.from({ length: 10 }, (_, index) =>
    variables[`ask${index}`] === true ? [[`branch${index}`, branch]] : [],
  ).flat();
  const repository = {
    id: 'R',
    defaultBranchRef: { name: 'main' },
    ...Object.fromEntries(branches),
  };
  return { data: { rateLimit: null, repository, nodes: pulls } };
}

/** Pull request 1, `head` → `main`, whose one commit `c1` is in the pull requests `shared` too. */
function pull(shared: object[], more: object = {}) {
  const others = shared.map((other, index) => ({
    id: `other ${index}`,
    number: 100 + index,
    state: 'OPEN',
    headRefOid: `head ${index}`,
    mergeCommit: null,
    baseRefName: 'main',
    isCrossRepository: false,
    headRef: { id: `ref ${index}` },
    repository: { id: 'R' },
    ...other,
  }));
  return {
    __typename: 'PullRequest',
    id: 'P1',
    number: 1,
    state: 'OPEN',
    baseRefName: 'main',
    headRefName: 'head',
    headRefOid: 'c1',
    isCrossRepository: false,
    mergeCommit: null,
    commits: { nodes: [{ commit: { oid: 'c1' } }] },
    stackEntry: null,
    sharing: { nodes: [{ commit: { oid: 'c1', associatedPullRequests: { nodes: others } } }] },
    inStack: null,
    ...more,
  };
}

/** The numbers of the pull requests pull request 1 leads to, sharing its commit with `shared`. */
async function leadsTo(shared: object[], more: object = {}): Promise<number[] | undefined> {
  const { client } = asking((variables) => answered(variables, [pull(shared, more)]));
  const { pulls } = await stackNeighbours(client, REPO, ['P1'], []);
  return pulls[0]?.leadsTo.map(({ number }) => number);
}

test('a step asks about 20 pull requests and 10 branches a request, and later pages apart', async () => {
  const { client, asked } = asking((variables) => answered(variables));
  const ids = Array.from({ length: 25 }, (_, index) => `P${index}`);
  const branches = Array.from({ length: 12 }, (_, index) => ({
    side: 'onto' as const,
    branch: `b${index}`,
  }));
  const from = { side: 'from' as const, branch: 'far', after: 'cursor' };
  const step = await stackNeighbours(client, REPO, ids, [...branches, from]);

  const counts = asked.map((each) => [
    each.ids.length,
    Array.from({ length: 10 }, (_, index) => each[`ask${index}`]).filter(Boolean).length,
    each.first,
  ]);
  expect(counts).toEqual([
    [20, 10, 10],
    [5, 2, 10],
    [0, 1, 100],
  ]);
  expect(asked[2]).toMatchObject({ base0: null, head0: 'far', after0: 'cursor' });
  expect(step.branches.map(({ ask }) => ask)).toEqual([...branches, from]);
  expect(step.defaultBranch).toBe('main');
});

test('what a pull request leads to is what may be a layer beside it', async () => {
  const merged = { state: 'MERGED', mergeCommit: { oid: 'm' } };
  // Open, or merged so its commits didn't land as they are, and none closed or of a fork's own.
  expect(await leadsTo([{}, merged, { state: 'CLOSED' }, { repository: { id: 'fork' } }])).toEqual([
    100, 101,
  ]);
  // One that only brought the commit in, and one fast-forwarded, are history.
  const broughtIn = { state: 'MERGED', mergeCommit: { oid: 'c1' } };
  const forwarded = { state: 'MERGED', mergeCommit: { oid: 'h' }, headRefOid: 'h' };
  expect(await leadsTo([broughtIn, forwarded])).toEqual([]);
  // The open layers of its GitHub stack.
  const layers = ['OPEN', 'MERGED', 'OPEN'].map((state, index) => ({
    pullRequest: { id: `P${index + 1}`, number: index + 1, state },
  }));
  const entries = { nodes: [...layers, null] };
  expect(await leadsTo([], { inStack: { stack: { entries } } })).toEqual([3]);
});

test('those merged into its branch lead on while their branches are there, unless many were', async () => {
  const into = { state: 'MERGED', mergeCommit: { oid: 'c1' }, baseRefName: 'head' };
  expect(await leadsTo([into, { ...into, headRef: null }])).toEqual([100]);
  // As into `develop`, which hundreds merged into.
  expect(await leadsTo(Array.from({ length: 6 }, () => into))).toEqual([]);
  // A branch of the same name in a fork is another.
  expect(await leadsTo([into], { isCrossRepository: true })).toEqual([]);
});

test('a pull request github no longer has fails alone, and a branch it left out fails the step', async () => {
  const gone = asking((variables) => ({
    ...answered(variables, [null, pull([])]),
    errors: [{ type: 'NOT_FOUND', path: ['nodes', 0], message: 'Could not resolve to a node' }],
  }));
  const { pulls } = await stackNeighbours(gone.client, REPO, ['P0', 'P1'], []);
  expect(pulls.map(({ id }) => id)).toEqual(['P1']);

  const failure = async (branch: unknown, after?: string) => {
    const { client } = asking((variables) => answered(variables, [], branch));
    const asks = [{ side: 'onto' as const, branch: 'b', after }];
    const error = await stackNeighbours(client, REPO, [], asks).catch((thrown: unknown) => thrown);
    return error instanceof GithubError ? error.detail.kind : error;
  };
  expect(await failure(null)).toBe('decode');
  // More are left, and the way to them is missing, or leads back to the same page.
  expect(await failure(page(null, true))).toBe('inconsistent');
  expect(await failure(page('cursor'), 'cursor')).toBe('inconsistent');
});

test('a list is whole for the pull requests it was read around, and for the rest when nothing was left out', () => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only its number is read.
  const list = {
    around: [1],
    pullRequests: [{ number: 2 }],
    truncated: false,
    leftOut: [],
  } as unknown as OpenPullRequestList;
  const whole = (change: Partial<OpenPullRequestList>) =>
    [1, 2, 3].map((number) => isAround({ ...list, ...change }, number));
  expect(whole({})).toEqual([true, true, false]);
  expect(whole({ leftOut: [2] })).toEqual([true, false, false]);
  expect(whole({ truncated: true })).toEqual([true, false, false]);
});
