/**
 * Reading pull requests and what's around them (`StackNeighbours`, `CommitHolders`, `PullCommits`):
 * how much one request asks, who counts as holding a commit, and what's no answer to go on from.
 * `@lo/stacks` has the walk.
 */

import { expect, test } from 'vitest';

import { GithubClient } from '../src/client.ts';
import { GithubError } from '../src/errors.ts';
import {
  commitHolders,
  isAround,
  pullCommits,
  stackNeighbours,
  type OpenPullRequestList,
} from '../src/neighbours.ts';
import { RepoRef } from '../src/refs.ts';
import { Token } from '../src/token.ts';

const REPO = new RepoRef('o', 'r');

/** A request's variables, of which only these are read here. */
interface Asked {
  ids: string[];
  first: number;
  after?: string | null;
  [name: string]: unknown;
}

/**
 * A client whose requests `answer` answers, given each one's variables, which `asked` holds. One it
 * gives nothing for gets an error page.
 */
function asking(answer: (variables: Asked) => object | undefined) {
  const asked: Asked[] = [];
  const client = new GithubClient({
    token: new Token('gho_FAKE'),
    fetch: async (url, init) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what the client sends.
      const { variables } = (await new Request(url, init).json()) as { variables: Asked };
      asked.push(variables);
      const given = answer(variables);
      return given ? Response.json(given) : new Response('<html>', { status: 502 });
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

/** Pull request 1, `head` → `main`, but for `more`. */
function pull(more: object = {}) {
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
    commits: { totalCount: 1, nodes: [{ commit: { id: 'C1', oid: 'c1' } }] },
    stackEntry: null,
    inStack: null,
    ...more,
  };
}

/** Commit `id`, which the pull requests `holders` hold, with more after `endCursor`, if anything. */
function commit(id: string, holders: (object | null)[] | null, endCursor: string | null = null) {
  const nodes = holders?.map((holder, index) =>
    holder === null
      ? null
      : {
          id: `P${index}`,
          number: index,
          state: 'OPEN',
          headRefOid: `head ${index}`,
          mergeCommit: null,
          baseRefName: 'main',
          isCrossRepository: false,
          headRef: { name: `branch ${index}` },
          repository: { id: 'R' },
          ...holder,
        },
  );
  const pageInfo = { hasNextPage: endCursor !== null, endCursor };
  const associatedPullRequests = nodes ? { pageInfo, nodes } : null;
  return { __typename: 'Commit', id, oid: id.toLowerCase(), associatedPullRequests };
}

/** An answer with `nodes`, in the repository `R`. */
function held(nodes: (object | null)[]) {
  return { data: { rateLimit: { cost: 1 }, repository: { id: 'R' }, nodes } };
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

test('a pull request read by its ID gives the open layers of its GitHub stack, and no more than a branch’s page', async () => {
  const layers = ['OPEN', 'MERGED', 'OPEN'].map((state, index) => ({
    pullRequest: { id: `P${index + 1}`, number: index + 1, state },
  }));
  const inStack = { stack: { entries: { nodes: [...layers, null] } } };
  const { client } = asking((variables) => answered(variables, [pull({ inStack })]));
  const [read] = (await stackNeighbours(client, REPO, ['P1'], [])).pulls;
  expect(read?.inStack).toEqual([{ id: 'P3', number: 3 }]);
  // So one read both ways isn't taken to have changed.
  const {
    __typename: _name,
    state: _state,
    mergeCommit: _merge,
    inStack: _stack,
    ...listed
  } = pull();
  expect(read?.pull).toEqual({ kind: 'open', pr: listed });
});

test('who holds a commit is every pull request of the repository that does, but the closed ones', async () => {
  const { client, asked } = asking(({ ids }) =>
    held(
      ids.map((id) =>
        commit(
          id,
          [
            {},
            { state: 'MERGED', mergeCommit: { oid: 'm' }, headRef: null },
            { state: 'CLOSED' },
            { repository: { id: 'fork' } },
            // A branch of a fork may be named as one of the repository's.
            { isCrossRepository: true },
          ],
          'next',
        ),
      ),
    ),
  );
  const ids = Array.from({ length: 25 }, (_, index) => `C${index}`);
  const { pages, cost } = await commitHolders(client, REPO, ids, 'before');
  expect(asked.map((each) => [each.ids.length, each.after])).toEqual([
    [10, 'before'],
    [10, 'before'],
    [5, 'before'],
  ]);
  expect(cost).toBe(3);
  expect(pages.size).toBe(25);
  expect(pages.get('C24')).toMatchObject({
    holders: [
      { number: 0, state: 'open', branch: 'branch 0', fromFork: false },
      { number: 1, state: 'merged', mergedAs: 'm', branch: undefined },
      { number: 4, state: 'open', branch: undefined, fromFork: true },
    ],
    next: 'next',
    unread: false,
  });
});

test('commits GitHub gives no full answer of are asked for again in fives, and then unread', async () => {
  const ids = Array.from({ length: 12 }, (_, index) => `C${index}`);
  // It finds the holders of ten commits too much to ask, and never those of `C3` or all of `C7`'s.
  const { client, asked } = asking((variables) =>
    variables.ids.length > 5
      ? undefined
      : held(
          variables.ids.flatMap((id) =>
            id === 'C3' ? [null] : [commit(id, id === 'C7' ? [{}, null] : [{}])],
          ),
        ),
  );
  const { pages } = await commitHolders(client, REPO, ids);
  expect(asked.map((each) => each.ids.length)).toEqual([10, 2, 5, 5]);
  expect(ids.filter((id) => pages.get(id)?.unread !== false)).toEqual(['C3', 'C7']);
  // What it did give of them is kept.
  expect(pages.get('C7')?.holders).toHaveLength(1);

  // A list with more to it, and no way to that, isn't whole either.
  const cut = commit('C1', [{}]);
  const more = asking(() =>
    held([
      {
        ...cut,
        associatedPullRequests: {
          ...cut.associatedPullRequests,
          pageInfo: page(null, true).pageInfo,
        },
      },
    ]),
  );
  expect((await commitHolders(more.client, REPO, ['C1'])).pages.get('C1')?.unread).toBe(true);
});

/** The commits from the `from`th on, up to the `to`th. */
function commitNodes(from: number, to: number) {
  return Array.from({ length: to - from }, (_, index) => ({
    commit: { id: `C${from + index}`, oid: `c${from + index}` },
  }));
}

test('a pull request’s commits are its first and its last hundred, and whole when that’s all of them', async () => {
  const { client, asked } = asking(({ ids }) =>
    held(
      ids.map((id) => {
        if (id === 'gone') return null;
        const total = id === 'long' ? 230 : 130;
        return {
          __typename: 'PullRequest',
          id,
          number: 1,
          headRefOid: 'head',
          oldest: { totalCount: total, nodes: commitNodes(0, 100) },
          latest: { nodes: commitNodes(total - 100, total) },
        };
      }),
    ),
  );
  const { pulls } = await pullCommits(client, ['some', 'long', 'gone']);
  expect(asked).toHaveLength(1);
  expect(pulls.get('some')?.commits.map(({ oid }) => oid)).toEqual(
    Array.from({ length: 130 }, (_, index) => `c${index}`),
  );
  expect([...pulls].map(([id, { whole }]) => [id, whole])).toEqual([
    ['some', true],
    ['long', false],
  ]);
});

test('a pull request github no longer has fails alone, and a branch it left out fails the step', async () => {
  const gone = asking((variables) => ({
    ...answered(variables, [null, pull()]),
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
    partial: false,
    pullRequests: [{ number: 2 }],
    truncated: false,
    leftOut: [],
  } as unknown as OpenPullRequestList;
  const whole = (change: Partial<OpenPullRequestList>) =>
    [1, 2, 3].map((number) => isAround({ ...list, ...change }, number));
  expect(whole({})).toEqual([true, true, false]);
  expect(whole({ leftOut: [2] })).toEqual([true, false, false]);
  expect(whole({ truncated: true })).toEqual([true, false, false]);
  expect(whole({ partial: true })).toEqual([true, false, false]);
});
