import type { Json } from '@lo/testing';
import { describe, expect, test } from 'vitest';

import { GithubClient } from './client.ts';
import { GithubError, type GithubErrorDetail } from './errors.ts';
import type { AddPullRequestReviewMutationVariables } from './generated/graphql.ts';
import type { GraphQLError } from './graphql.ts';
import { PullRef } from './refs.ts';
import {
  addConversationComment,
  deleteComment,
  deletePendingReview,
  describeReviewRefusal,
  editComment,
  resolveThread,
  reviewRefusal,
  sendReviewWrite,
  type ReviewWrite,
  type ReviewWriteRefusal,
} from './review-writes.ts';
import { Token } from './token.ts';

const UNEXPLAINED: ReviewWriteRefusal = { refusal: 'unexplained' };

/** A GraphQL answer's error of GitHub's `UNPROCESSABLE` type, as a refusal of a review is. */
function unprocessable(message: string): GithubErrorDetail {
  const error: GraphQLError = {
    message,
    type: 'UNPROCESSABLE',
    path: ['addPullRequestReview'],
  };
  return { kind: 'graphql', errors: [error] };
}

/** A REST `422` with the validation errors it lists. */
function validation(message: string, errors: unknown[]): GithubErrorDetail {
  return { kind: 'api', status: 422, message, errors };
}

/** The refusal in `detail`, which is expected to be one. */
function refusal(detail: GithubErrorDetail, empty: ReviewWriteRefusal): ReviewWriteRefusal {
  const found = reviewRefusal(detail, empty);
  if (found === undefined) throw new Error(`not a refusal: ${JSON.stringify(detail)}`);
  return found;
}

// The messages are GitHub's, from the review API checks and the recordings.

test('graphqls refusals are explained', () => {
  expect(refusal(unprocessable('Line could not be resolved'), UNEXPLAINED)).toEqual({
    refusal: 'notInDiff',
  });
  expect(
    refusal(unprocessable('User can only have one pending review per pull request'), UNEXPLAINED),
  ).toEqual({ refusal: 'pendingReviewExists' });
  for (const message of [
    'Review Can not approve your own pull request',
    'Review Can not request changes on your own pull request',
  ]) {
    expect(refusal(unprocessable(message), UNEXPLAINED)).toEqual({ refusal: 'ownPullRequest' });
  }
  // A COMMENT with neither a body nor a thread: an empty message.
  expect(refusal(unprocessable(''), { refusal: 'nothingToSubmit' })).toEqual({
    refusal: 'nothingToSubmit',
  });
  expect(refusal(unprocessable(''), UNEXPLAINED)).toEqual(UNEXPLAINED);
  expect(refusal(unprocessable("Body can't be blank"), UNEXPLAINED)).toEqual({
    refusal: 'other',
    message: "Body can't be blank",
  });
});

test('rests validation failures are explained', () => {
  const line = [
    {
      resource: 'PullRequestReviewComment',
      code: 'custom',
      field: 'pull_request_review_thread.line',
      message: 'could not be resolved',
    },
  ];
  expect(refusal(validation('Validation Failed', line), UNEXPLAINED)).toEqual({
    refusal: 'notInDiff',
  });
  const pending = [
    {
      resource: 'PullRequestReview',
      code: 'custom',
      field: 'user_id',
      message: 'user_id can only have one pending review per pull request',
    },
  ];
  expect(refusal(validation('Validation Failed', pending), UNEXPLAINED)).toEqual({
    refusal: 'pendingReviewExists',
  });
  const own = ['Review Can not approve your own pull request'];
  expect(refusal(validation('Unprocessable Entity', own), UNEXPLAINED)).toEqual({
    refusal: 'ownPullRequest',
  });
  const empty = [''];
  expect(
    refusal(validation('Unprocessable Entity', empty), { refusal: 'nothingToSubmit' }),
  ).toEqual({ refusal: 'nothingToSubmit' });
  const missing = [{ resource: 'IssueComment', code: 'missing_field', field: 'body' }];
  expect(refusal(validation('Validation Failed', missing), UNEXPLAINED)).toEqual({
    refusal: 'other',
    message: 'body: missing_field',
  });
  expect(refusal(validation('Validation Failed', []), UNEXPLAINED)).toEqual({
    refusal: 'other',
    message: 'Validation Failed',
  });
});

test('githubs limit on how fast comments come is its own refusal', () => {
  // GitHub's documented answer to content created too fast, through REST and GraphQL.
  const fast = [
    {
      resource: 'IssueComment',
      code: 'unprocessable',
      field: 'data',
      message: 'was submitted too quickly',
    },
  ];
  const tooFast: ReviewWriteRefusal = { refusal: 'tooFast', message: 'was submitted too quickly' };
  expect(refusal(validation('Validation Failed', fast), UNEXPLAINED)).toEqual(tooFast);
  expect(refusal(unprocessable('was submitted too quickly'), UNEXPLAINED)).toEqual(tooFast);
});

test('other errors are left as they were', () => {
  // Not refusals, so there's nothing to return: the write throws the error itself.
  const forbidden: GithubErrorDetail = {
    kind: 'graphql',
    errors: [
      {
        message: 'Resource not accessible by integration',
        type: 'FORBIDDEN',
        path: [],
      },
    ],
  };
  expect(reviewRefusal(forbidden, UNEXPLAINED)).toBeUndefined();
  const server: GithubErrorDetail = {
    kind: 'api',
    status: 502,
    message: 'Bad Gateway',
    errors: [],
  };
  expect(reviewRefusal(server, UNEXPLAINED)).toBeUndefined();
});

test('a rejection reads as a sentence the ui can show', () => {
  expect(describeReviewRefusal({ refusal: 'ownPullRequest' })).toBe(
    "GitHub doesn't let a pull request's author approve it or request changes",
  );
  expect(describeReviewRefusal({ refusal: 'other', message: "Body can't be blank" })).toBe(
    "GitHub refused it: Body can't be blank",
  );
});

/** A client GitHub gives each of `answers` in turn, and the operations it was sent. */
function answering(...answers: Json[]): { github: GithubClient; asked: string[] } {
  const asked: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const body: unknown = await request.json();
    asked.push(String(Reflect.get(Object(body), 'operationName')));
    return Response.json(answers.shift() ?? { message: 'Asked once more' });
  };
  return { github: new GithubClient({ fetch, token: new Token('gho_FAKE') }), asked };
}

const PULL = new PullRef('rozed-dev', 'e2e', 94);
const HEAD = 'a'.repeat(40);
const LINE = {
  path: 'src/backoff.ts',
  line: 5,
  side: 'RIGHT',
  startLine: undefined,
  startSide: undefined,
  body: 'Hm',
} as const;

/** Starts your pending review with `threads`, or posts one with nothing in it for `event`. */
function review(
  threads: AddPullRequestReviewMutationVariables['threads'],
  event?: 'COMMENT',
): ReviewWrite {
  const variables = {
    pullRequestId: 'PR_1',
    commitOID: HEAD,
    event,
    body: undefined,
    threads,
  };
  return { kind: event ? 'review' : 'startReview', variables, head: HEAD };
}

const START = review([LINE]);
const ADD: ReviewWrite = {
  kind: 'addThread',
  variables: {
    ...LINE,
    pullRequestReviewId: 'PRR_1',
    subjectType: 'LINE',
  },
  head: HEAD,
};
const JOIN: ReviewWrite = {
  kind: 'addReply',
  variables: { pullRequestReviewThreadId: 'PRRT_1', pullRequestReviewId: 'PRR_1', body: 'Hm' },
  head: HEAD,
};
const REPLY: ReviewWrite = {
  kind: 'postReply',
  variables: { pullRequestReviewThreadId: 'PRRT_1', pullRequestReviewId: undefined, body: 'Hm' },
  head: HEAD,
};
const SUBMIT: ReviewWrite = {
  kind: 'submitReview',
  variables: { pullRequestReviewId: 'PRR_1', event: 'APPROVE', body: undefined },
  head: HEAD,
};
const sends = (write: ReviewWrite) => (github: GithubClient) =>
  sendReviewWrite(github, PULL, write);

/** Every write but a thread and a reply in your pending review: what it's sent as, and its mutation. */
const WRITES: [string, (github: GithubClient) => Promise<unknown>, string][] = [
  ['a review started', sends(START), 'addPullRequestReview'],
  ['a reply posted at once', sends(REPLY), 'addPullRequestReviewThreadReply'],
  ['a review submitted', sends(SUBMIT), 'submitPullRequestReview'],
  ['a resolve', (github) => resolveThread(github, 'PRRT_1', true), 'resolveReviewThread'],
  ['an unresolve', (github) => resolveThread(github, 'PRRT_1', false), 'unresolveReviewThread'],
  [
    'an edit in a thread',
    (github) => editComment(github, { kind: 'thread', id: 'PRRC_1' }, 'Hm'),
    'updatePullRequestReviewComment',
  ],
  [
    'an edit on the pull request',
    (github) => editComment(github, { kind: 'conversation', id: 'IC_1' }, 'Hm'),
    'updateIssueComment',
  ],
  [
    'a delete in a thread',
    (github) => deleteComment(github, { kind: 'thread', id: 'PRRC_1' }),
    'deletePullRequestReviewComment',
  ],
  [
    'a delete on the pull request',
    (github) => deleteComment(github, { kind: 'conversation', id: 'IC_1' }),
    'deleteIssueComment',
  ],
  [
    'a pending review deleted',
    (github) => deletePendingReview(github, 'PRR_1'),
    'deletePullRequestReview',
  ],
  [
    'a comment on the pull request',
    (github) => addConversationComment(github, 'PR_1', 'Hm'),
    'addComment',
  ],
];

/** What came of `write`: its answer, or that it may have gone, and mustn't be sent again unlooked for. */
function cameOf(write: Promise<unknown>): Promise<unknown> {
  return write.catch((error: unknown) =>
    error instanceof GithubError && error.mayHavePosted() ? 'may have gone' : error,
  );
}

describe.each(WRITES)('%s', (_, send, mutation) => {
  test('GitHub answers with nothing is neither done nor refused, and is sent once', async () => {
    const { github, asked } = answering({ data: { [mutation]: null } });
    expect(await cameOf(send(github))).toBe('may have gone');
    expect(asked).toHaveLength(1);
  });

  test('of what’s gone since says so, and is sent once', async () => {
    const errors = [
      { type: 'NOT_FOUND', path: [mutation], message: 'Could not resolve to a node' },
    ];
    const { github, asked } = answering({ data: { [mutation]: null }, errors });
    expect(await send(github)).toEqual({ refusal: 'gone' });
    expect(asked).toHaveLength(1);
  });
});

/** GitHub's answer to what state a review is in. */
const inState = (state: string) => ({
  data: { node: { __typename: 'PullRequestReview', state } },
});

// GitHub refuses a thread's lines so, and nothing of a reply.
describe.each<[string, ReviewWrite, string, Json, unknown]>([
  ['a thread', ADD, 'addPullRequestReviewThread', { thread: null }, { refusal: 'notInDiff' }],
  ['a reply', JOIN, 'addPullRequestReviewThreadReply', { comment: null }, 'may have gone'],
])('%s in your pending review that GitHub didn’t make', (_, write, mutation, none, pending) => {
  const missing = [{ type: 'NOT_FOUND', path: ['node'], message: 'Could not resolve to a node' }];

  test.each<[string, Json, unknown]>([
    ['is what that means while the review is pending', inState('PENDING'), pending],
    ['is refused as the review was submitted since', inState('COMMENTED'), { refusal: 'gone' }],
    ['is refused as the review was deleted since', { data: { node: null } }, { refusal: 'gone' }],
    ['or as GitHub says of that', { data: { node: null }, errors: missing }, { refusal: 'gone' }],
    ['is what that means where the review can’t be read', { message: 'Odd' }, pending],
  ])('%s', async (_name, state, came) => {
    const { github, asked } = answering({ data: { [mutation]: none } }, state);
    expect(await cameOf(sendReviewWrite(github, PULL, write))).toEqual(came);
    expect(asked).toHaveLength(2);
  });

  test('may have gone where GitHub answers with nothing at all', async () => {
    const { github, asked } = answering({ data: { [mutation]: null } });
    expect(await cameOf(sendReviewWrite(github, PULL, write))).toBe('may have gone');
    expect(asked).toHaveLength(1);
  });
});

test('a review whose thread GitHub left out is refused for its lines, and one with none is done', async () => {
  const started = {
    data: { addPullRequestReview: { pullRequestReview: { id: 'PRR_1', comments: { nodes: [] } } } },
  };
  const refused = { refusal: 'notInDiff' };
  expect(await sendReviewWrite(answering(started).github, PULL, START)).toEqual(refused);
  // GitHub takes one thread in place of a list of them.
  expect(await sendReviewWrite(answering(started).github, PULL, review(LINE))).toEqual(refused);
  for (const threads of [undefined, null, []]) {
    const sent = await sendReviewWrite(answering(started).github, PULL, review(threads));
    expect(sent).toMatchObject({ review: 'PRR_1', comment: undefined });
  }
});

test('a review refused without a word has nothing in it, and one only started isn’t explained', async () => {
  const errors = [{ type: 'UNPROCESSABLE', path: ['addPullRequestReview'], message: '' }];
  const answer = { data: { addPullRequestReview: null }, errors };
  const empty = review(undefined, 'COMMENT');
  expect(await sendReviewWrite(answering(answer).github, PULL, empty)).toEqual({
    refusal: 'nothingToSubmit',
  });
  expect(await sendReviewWrite(answering(answer).github, PULL, START)).toEqual(UNEXPLAINED);
});

test('a resolve GitHub says it didn’t make is refused, and may have gone where it doesn’t say', async () => {
  const open = { thread: { isResolved: false }, now: null };
  const { github } = answering({ data: { resolveReviewThread: open } });
  expect(await resolveThread(github, 'PRRT_1', true)).toEqual(UNEXPLAINED);
  const unsaid = answering({ data: { resolveReviewThread: { thread: null, now: null } } });
  expect(await cameOf(resolveThread(unsaid.github, 'PRRT_1', true))).toBe('may have gone');
  const made = { thread: { isResolved: true }, now: null };
  const done = answering({ data: { resolveReviewThread: made } });
  expect(await resolveThread(done.github, 'PRRT_1', true)).toEqual({
    now: { resolved: { thread: 'PRRT_1', resolved: true } },
  });
});

test('a comment on the pull request that GitHub doesn’t name may have gone', async () => {
  const { github } = answering({ data: { addComment: { commentEdge: null, now: null } } });
  expect(await cameOf(addConversationComment(github, 'PR_1', 'Hm'))).toBe('may have gone');
});

/** What deleting a comment left, where the review it was in is one posted reply but for `changes`. */
async function left(changes: Record<string, Json>): Promise<unknown> {
  const now = {
    id: 'PRR_1',
    author: null,
    body: '',
    state: 'COMMENTED',
    commit: { oid: HEAD },
    comments: { totalCount: 1 },
    replies: { nodes: [{ replyTo: { id: 'PRRC_0' } }] },
    ...changes,
  };
  const { github } = answering({ data: { deletePullRequestReviewComment: { now } } });
  return deleteComment(github, { kind: 'thread', id: 'PRRC_1' });
}

describe('a comment deleted from a review', () => {
  test('leaves a pending one with what it holds, or with its summary, and otherwise none', async () => {
    const pending = { state: 'PENDING', comments: { totalCount: 1 } };
    expect(await left(pending)).toMatchObject({
      now: { deleted: ['PRRC_1'], pending: { review: { id: 'PRR_1' } } },
    });
    const none = { totalCount: 0 };
    expect(await left({ ...pending, comments: none, body: 'Hm' })).toMatchObject({
      now: { pending: { review: { id: 'PRR_1' } } },
    });
    expect(await left({ ...pending, comments: none, body: ' ' })).toEqual({
      now: { deleted: ['PRRC_1'], pending: { review: undefined } },
    });
  });

  test('takes a posted one from the timeline once it has nothing to show there', async () => {
    expect(await left({})).toEqual({ now: { deleted: ['PRRC_1', 'PRR_1'] } });
    const shown: Record<string, Json>[] = [
      { body: 'Hm' },
      { state: 'APPROVED' },
      { replies: { nodes: [{ replyTo: null }] } },
    ];
    for (const shows of shown) {
      expect(await left(shows)).toMatchObject({
        now: { deleted: ['PRRC_1'], changed: { kind: 'review', review: { id: 'PRR_1' } } },
      });
    }
  });
});
