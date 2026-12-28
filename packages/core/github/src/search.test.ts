import { expect, test } from 'vitest';

import { GithubClient, type HeardLimit, type RateLimited } from './client.ts';
import { PullRef, RepoRef } from './refs.ts';
import {
  limitHolding,
  pullRequestSearch,
  readPullRequestStates,
  searchPullRequests,
} from './search.ts';
import { Token } from './token.ts';

/** A client GitHub answers with `body`, and the variables each request was sent with. */
function answering(body: unknown): { client: GithubClient; asked: unknown[] } {
  const asked: unknown[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    asked.push(Reflect.get(Object(await new Request(input, init).json()), 'variables'));
    return Response.json(body);
  };
  return { client: new GithubClient({ fetch, token: new Token('gho_FAKE') }), asked };
}

const FD = new RepoRef('sharkdp', 'fd');
const E2E = new RepoRef('rozed-dev', 'e2e');

test('a search looks for each word in the titles of the repositories given and the account’s own', () => {
  expect(pullRequestSearch(' retry  backoff ', [E2E, FD])).toBe(
    'is:pr in:title "retry" in:title "backoff" ' +
      '(repo:rozed-dev/e2e OR repo:sharkdp/fd OR involves:@me) sort:updated-desc',
  );
  expect(pullRequestSearch('retry', [])).toBe(
    'is:pr in:title "retry" (involves:@me) sort:updated-desc',
  );
});

test('a word that names a repository has it look there too', () => {
  expect(pullRequestSearch('sharkdp/fd exec', [E2E])).toBe(
    'is:pr (in:title "sharkdp/fd" OR repo:sharkdp/fd) in:title "exec" ' +
      '(repo:sharkdp/fd OR repo:rozed-dev/e2e OR involves:@me) sort:updated-desc',
  );
});

test('a text of GitHub’s own search syntax is looked for as it’s written', () => {
  expect(pullRequestSearch('fix(ci): OR) "is:open" \\" état', [FD])).toBe(
    'is:pr in:title "fix(ci):" in:title "OR)" in:title "is:open" in:title "état" ' +
      '(repo:sharkdp/fd OR involves:@me) sort:updated-desc',
  );
  for (const none of ['', '  ', '"', '() -']) expect(pullRequestSearch(none, [FD])).toBeUndefined();
});

test('a text with a link in it is never looked for', () => {
  const linked = 'https://jira.example.com/browse/SEC-1';
  for (const text of [linked, `fix ${linked}`, `"${linked}"`]) {
    expect(pullRequestSearch(text, [FD])).toBeUndefined();
  }
});

/** A refusal for the rate limit, a secondary one unless `detail` says, heard 5 s after Lo started. */
function heard(detail: Partial<RateLimited>): HeardLimit {
  return {
    detail: { kind: 'rateLimited', message: '', secondary: true, ...detail },
    at: 1_000_000,
    monotonic: 5_000,
  };
}

/** Whether `limit` still holds at `monotonic`. */
function holds(limit: HeardLimit, monotonic: number): boolean {
  return limitHolding({ rateLimited: () => [limit] }, monotonic) === limit;
}

test('GitHub’s rate limit holds what a list can do without until the time it asked for', () => {
  const asked = heard({ retryAfter: 30 });
  expect(holds(asked, 34_999)).toBe(true);
  expect(holds(asked, 35_000)).toBe(false);
  // Used up, until it resets, by GitHub's own limit for GraphQL.
  const used = { secondary: false, reset: 1_060, resource: 'graphql' };
  expect(holds(heard(used), 64_999)).toBe(true);
  expect(holds(heard(used), 65_000)).toBe(false);
  expect(holds(heard({ ...used, resource: 'core' }), 6_000)).toBe(false);
});

test('a search’s pull requests come in GitHub’s order, without what it left out', async () => {
  const node = {
    __typename: 'PullRequest',
    number: 80,
    title: 'Retry',
    state: 'OPEN',
    isDraft: true,
    author: { __typename: 'User', login: 'octocat' },
    repository: { nameWithOwner: 'rozed-dev/e2e' },
  };
  const { client, asked } = answering({
    data: {
      rateLimit: null,
      search: {
        nodes: [node, null, { __typename: 'Issue' }, { ...node, number: 78, author: null }],
      },
    },
    errors: [{ type: 'FORBIDDEN', path: ['search', 'nodes', 1], message: 'Resource protected.' }],
  });
  const standing = { title: 'Retry', state: 'OPEN', isDraft: true };
  expect(await searchPullRequests(client, 'is:pr retry')).toEqual([
    { pull: PullRef.of(E2E, 80), author: 'octocat', ...standing },
    { pull: PullRef.of(E2E, 78), author: undefined, ...standing },
  ]);
  expect(asked).toEqual([{ query: 'is:pr retry', first: 20 }]);
});

test('reads how pull requests stand, without those the account can’t see', async () => {
  const { client, asked } = answering({
    data: {
      rateLimit: null,
      nodes: [
        { __typename: 'PullRequest', id: 'PR_1', title: 'One', state: 'MERGED', isDraft: false },
        null,
      ],
    },
    errors: [{ type: 'NOT_FOUND', path: ['nodes', 1], message: 'Could not resolve to a node.' }],
  });
  expect(await readPullRequestStates(client, ['PR_1', 'PR_2'])).toEqual(
    new Map([['PR_1', { title: 'One', state: 'MERGED', isDraft: false }]]),
  );
  expect(asked).toEqual([{ ids: ['PR_1', 'PR_2'] }]);
});
