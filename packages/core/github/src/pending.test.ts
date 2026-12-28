import { Replay, replayFetch, type Json } from '@lo/testing';
import { expect, test } from 'vitest';

import { GithubClient } from './client.ts';
import { GithubError } from './errors.ts';
import { pendingComments, pendingReview } from './pending.ts';
import { PullRef } from './refs.ts';
import { Token } from './token.ts';

const PULL = new PullRef('rozed-dev', 'e2e', 23);
const VARIABLES = { owner: 'rozed-dev', name: 'e2e', number: 23, login: 'rozed-bot' };

/** A client whose one `PendingReview` request, for rozed-bot on rozed-dev/e2e#23, is answered with `body`. */
function answering(body: Json): GithubClient {
  const fetch = replayFetch(
    new Replay('pending', [
      {
        request: {
          method: 'POST',
          url: 'https://api.github.com/graphql',
          operation: 'PendingReview',
          variables: VARIABLES,
        },
        response: { status: 200, headers: {}, body },
      },
    ]),
  );
  return new GithubClient({ fetch, token: new Token('gho_FAKE') });
}

/** A client whose `PendingComments` requests, for `PRR_1` two a page, get `pages` in turn. */
function paging(pages: { after: string | null; body: Json }[]): GithubClient {
  const fetch = replayFetch(
    new Replay(
      'pending comments',
      pages.map(({ after, body }) => ({
        request: {
          method: 'POST',
          url: 'https://api.github.com/graphql',
          operation: 'PendingComments',
          variables: { id: 'PRR_1', first: 2, after },
        },
        response: { status: 200, headers: {}, body },
      })),
    ),
  );
  return new GithubClient({ fetch, token: new Token('gho_FAKE') });
}

function reviews(nodes: Json[]): { data: Json } {
  return { data: { repository: { pullRequest: { reviews: { nodes } } } } };
}

/** What `promise` rejected with. */
async function failure(promise: Promise<unknown>): Promise<GithubError> {
  const thrown = await promise.then(
    () => undefined,
    (error: unknown) => error,
  );
  if (thrown instanceof GithubError) return thrown;
  throw new Error(`expected a GithubError, got ${String(thrown)}`);
}

test('your pending review is read by your login', async () => {
  const review = {
    id: 'PRR_kwDOVleUfc8AAAABWv73rA',
    commit: { oid: '5a48d2255817f0f19dfdfc3168925f0cdb85c630' },
    comments: { totalCount: 4 },
  };
  const read = await pendingReview(answering(reviews([review])), PULL, 'rozed-bot');
  expect(read).toEqual({ kind: 'read', review });
});

test('without a pending review there is none', async () => {
  expect(await pendingReview(answering(reviews([])), PULL, 'rozed-bot')).toEqual({
    kind: 'read',
    review: undefined,
  });
});

test('a pending review github leaves out is unknown', async () => {
  // GitHub keeps one pending review per person: a null in its place is one Lo can't see, and
  // taken for none, it would start a second, which GitHub refuses.
  const read = await pendingReview(answering(reviews([null])), PULL, 'rozed-bot');
  expect(read.kind).toBe('unknown');
});

test('a pending review on a commit github lost has none', async () => {
  const review = { id: 'PRR_1', commit: null, comments: { totalCount: 1 } };
  const read = await pendingReview(answering(reviews([review])), PULL, 'rozed-bot');
  expect(read.kind === 'read' && read.review?.commit).toBeNull();
});

test('a pull request github cant find is not found', async () => {
  const body = {
    data: { repository: { pullRequest: null } },
    errors: [
      {
        type: 'NOT_FOUND',
        path: ['repository', 'pullRequest'],
        message: 'Could not resolve to a PullRequest with the number of 23.',
      },
    ],
  };
  const error = await failure(pendingReview(answering(body), PULL, 'rozed-bot'));
  expect(error.detail.kind).toBe('notFound');
});

test('an error that leaves out the reviews fails the read', async () => {
  // Taken for having no pending review, it would start a second one.
  const body = {
    data: { repository: { pullRequest: { reviews: null } } },
    errors: [{ path: ['repository', 'pullRequest', 'reviews'], message: 'Something went wrong' }],
  };
  const error = await failure(pendingReview(answering(body), PULL, 'rozed-bot'));
  expect(error.detail.kind).toBe('graphql');
});

test('reviews missing without an error are an answer lo cant read', async () => {
  const body = { data: { repository: { pullRequest: { reviews: null } } } };
  const error = await failure(pendingReview(answering(body), PULL, 'rozed-bot'));
  expect(error.detail.kind).toBe('decode');
});

test('an error in one review keeps the read', async () => {
  // A field below a review is the review's own: the rest of the answer still holds.
  const review = { id: 'PRR_1', commit: null, comments: { totalCount: 2 } };
  const body = {
    ...reviews([review]),
    errors: [
      {
        type: 'FORBIDDEN',
        path: ['repository', 'pullRequest', 'reviews', 'nodes', 0, 'commit'],
        message: 'Resource not accessible by integration',
      },
    ],
  };
  expect(await pendingReview(answering(body), PULL, 'rozed-bot')).toEqual({ kind: 'read', review });
});

test('a pending review an error nulled is unknown', async () => {
  const nulled = {
    ...reviews([null]),
    errors: [{ path: ['repository', 'pullRequest', 'reviews', 'nodes', 0], message: 'Timeout' }],
  };
  expect(await pendingReview(answering(nulled), PULL, 'rozed-bot')).toEqual({
    kind: 'unknown',
    why: 'Timeout',
  });
  const unlisted = {
    data: { repository: { pullRequest: { reviews: { nodes: null } } } },
    errors: [{ path: ['repository', 'pullRequest', 'reviews', 'nodes'], message: 'Timeout' }],
  };
  expect(await pendingReview(answering(unlisted), PULL, 'rozed-bot')).toEqual({
    kind: 'unknown',
    why: 'Timeout',
  });
});

/** One page of the three comments a review holds: `ids`, and where the next one starts, if there is. */
function page(ids: string[], endCursor: string | null): Json {
  return {
    data: {
      node: {
        __typename: 'PullRequestReview',
        comments: {
          totalCount: 3,
          pageInfo: { hasNextPage: endCursor !== null, endCursor },
          nodes: ids.map((id) => ({ id })),
        },
      },
    },
  };
}

/** The page of `nodes`, the last of the four comments a review holds, with an error about `path`. */
function short(nodes: Json, path: Json[]): Json {
  return {
    data: {
      node: {
        __typename: 'PullRequestReview',
        comments: { totalCount: 4, pageInfo: { hasNextPage: false, endCursor: null }, nodes },
      },
    },
    errors: [{ path, message: 'Something went wrong' }],
  };
}

test('the comments a review holds are read a page at a time, all of them', async () => {
  const client = paging([
    { after: null, body: page(['PRRC_1', 'PRRC_2'], 'two') },
    { after: 'two', body: page(['PRRC_3'], null) },
  ]);
  expect(await pendingComments(client, 'PRR_1', 2)).toEqual({
    ids: ['PRRC_1', 'PRRC_2', 'PRRC_3'],
    missing: 0,
  });
});

test('a review github no longer has holds no comments', async () => {
  const gone = {
    data: { node: null },
    errors: [
      {
        type: 'NOT_FOUND',
        path: ['node'],
        message: "Could not resolve to a node with the global id of 'PRR_1'",
      },
    ],
  };
  expect(await pendingComments(paging([{ after: null, body: gone }]), 'PRR_1', 2)).toEqual({
    ids: [],
    missing: 0,
  });
});

test('the comments github leaves out of a review are counted, one or a whole page, and any other error fails the read', async () => {
  const comments = ['node', 'comments'];
  const first = { after: null, body: page(['PRRC_1', 'PRRC_2'], 'two') };
  const read = (body: Json) => pendingComments(paging([first, { after: 'two', body }]), 'PRR_1', 2);
  expect(await read(short([null, { id: 'PRRC_4' }], [...comments, 'nodes', 0]))).toEqual({
    ids: ['PRRC_1', 'PRRC_2', 'PRRC_4'],
    missing: 1,
  });
  expect(await read(short(null, [...comments, 'nodes']))).toEqual({
    ids: ['PRRC_1', 'PRRC_2'],
    missing: 2,
  });
  const error = await failure(read(short(null, comments)));
  expect(error.detail.kind).toBe('graphql');
});
