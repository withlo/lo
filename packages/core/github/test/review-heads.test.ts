// A line comment added to a pending review goes on whatever head GitHub has when it gets it. When
// that isn't the head the comment was written on, its line may hold other code, so Lo takes the
// thread back out in the add's own turn, and says where it is when it can't. Run through the
// poller on a fake clock, so each write takes its turn in the account's queue.

import type { Interaction, Json } from '@lo/testing';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  at,
  log,
  Polling,
  pr,
  rateLimit,
  recorded,
  useFakeClock,
  wall,
  withHeaders,
} from './support/polling.ts';
import type { GithubClient } from '../src/client.ts';
import { GithubError } from '../src/errors.ts';
import { sendReview, type ReviewWriter } from '../src/poll/review-writes.ts';
import type { ReviewWrite } from '../src/review-writes.ts';

beforeEach(useFakeClock);

afterEach(() => {
  vi.useRealTimers();
});

const PLANNED = 'a'.repeat(40);
const PUSHED = 'b'.repeat(40);

/** A GraphQL request for `operation` with the variables `asked`, answered with `body` and `status`. */
function graphql(operation: string, asked: Json, body: Json, status = 200): Interaction {
  const like = structuredClone(at(recorded(), 1));
  like.request.operation = operation;
  like.request.variables = asked;
  delete like.request.query_sha256;
  like.response = { status, headers: { 'content-type': 'application/json' }, body };
  return like;
}

/** What adding a thread on `line` of `a.rs`, or on the file, to your pending review `PRR_1` sends. */
function variables(line: number | 'file'): Json {
  return line === 'file'
    ? { pullRequestReviewId: 'PRR_1', path: 'a.rs', body: 'Hm.', subjectType: 'FILE' }
    : {
        pullRequestReviewId: 'PRR_1',
        path: 'a.rs',
        body: 'Hm.',
        subjectType: 'LINE',
        line,
        side: 'RIGHT',
      };
}

/** The thread on `line`, or on the file, planned on {@link PLANNED}. */
function addThread(line: number | 'file'): ReviewWrite {
  return {
    kind: 'addThread',
    head: PLANNED,
    variables: {
      pullRequestReviewId: 'PRR_1',
      path: 'a.rs',
      body: 'Hm.',
      subjectType: line === 'file' ? 'FILE' : 'LINE',
      line: line === 'file' ? undefined : line,
      side: line === 'file' ? undefined : 'RIGHT',
      startLine: undefined,
      startSide: undefined,
    },
  };
}

/** GitHub's answer to adding the thread on `line`, its comment `PRRC_<line>` put on `head`. */
function added(line: number | 'file', head: string | null, comments = true): Interaction {
  const id = line === 'file' ? 'PRRC_0' : `PRRC_${line}`;
  const node = {
    id,
    commit: head === null ? null : { oid: head },
    pullRequestReview: { id: 'PRR_1' },
  };
  return graphql('AddPullRequestReviewThread', variables(line), {
    data: {
      addPullRequestReviewThread: {
        thread: { id: `PRRT_${line}`, comments: { nodes: comments ? [node] : [] } },
      },
    },
  });
}

/**
 * GitHub's answer to deleting the comment `PRRC_<line>`: deleted, a `null` payload, "not found", or
 * an error.
 */
function deleted(
  line: number,
  answered: 'deleted' | 'null' | 'gone' | 'lost' | 'limited',
): Interaction {
  const asked = { id: `PRRC_${line}` };
  switch (answered) {
    case 'lost':
      return graphql('DeletePullRequestReviewComment', asked, { message: 'Server Error' }, 502);
    case 'limited': {
      const limited = graphql(
        'DeletePullRequestReviewComment',
        asked,
        { message: 'You have exceeded a secondary rate limit.' },
        403,
      );
      limited.response.headers['retry-after'] = '60';
      return limited;
    }
    case 'gone':
      return graphql('DeletePullRequestReviewComment', asked, {
        data: { deletePullRequestReviewComment: null },
        errors: [
          {
            type: 'NOT_FOUND',
            path: ['deletePullRequestReviewComment'],
            message: `Could not resolve to a node with the global id of 'PRRC_${line}'.`,
          },
        ],
      });
    case 'null':
    case 'deleted':
      return graphql('DeletePullRequestReviewComment', asked, {
        data: {
          deletePullRequestReviewComment:
            answered === 'null' ? null : { pullRequestReview: { id: 'PRR_1' } },
        },
      });
    default:
      throw new Error(
        `an answer to a delete Lo doesn't know: ${JSON.stringify(answered satisfies never)}`,
      );
  }
}

/** The thread on `line` as GitHub made it, put on `head`. */
function made(line: number, head: string | undefined) {
  return { review: 'PRR_1', thread: `PRRT_${line}`, comment: `PRRC_${line}`, commit: head };
}

/** A poller replaying `interactions`, and a way to send a thread through it and wait for its answer. */
async function sending(name: string, interactions: Interaction[]) {
  const t = await Polling.start(name, interactions);
  const send = (write: ReviewWrite) => t.finish(t.poller.sendReview(pr(1), write));
  return { t, send };
}

test('a line thread on the head it was written on is kept', async () => {
  const { t, send } = await sending('heads_kept', [added(3, PLANNED)]);
  expect(await send(addThread(3))).toEqual(made(3, PLANNED));
  expect(t.requests()).toEqual(log([0, 'AddPullRequestReviewThread']));
});

test('a line thread github put on a newer head is taken back in the adds turn', async () => {
  const { t, send } = await sending('heads_taken_back', [added(3, PUSHED), deleted(3, 'deleted')]);
  expect(await send(addThread(3))).toEqual({ refusal: 'headMoved', head: PUSHED });
  // A second after the add, as between any two writes.
  expect(t.requests()).toEqual(
    log([0, 'AddPullRequestReviewThread'], [1, 'DeletePullRequestReviewComment']),
  );
});

test('a line thread on a head github doesnt name is taken back', async () => {
  const { t, send } = await sending('heads_unnamed', [added(3, null), deleted(3, 'deleted')]);
  expect(await send(addThread(3))).toEqual({ refusal: 'headMoved', head: undefined });
  expect(t.requests().map(([, what]) => what)).toEqual([
    'AddPullRequestReviewThread',
    'DeletePullRequestReviewComment',
  ]);
});

test('a delete whose answer is lost, or doesnt say it deleted, leaves the thread flagged as one that may be gone', async () => {
  // Lost; answered with nothing; and not found, as for one the account can no longer see.
  const answers = ['lost', 'null', 'gone'] as const;
  const { t, send } = await sending(
    'heads_maybe_gone',
    answers.flatMap((answered, line) => [added(line, PUSHED), deleted(line, answered)]),
  );
  for (const [line] of answers.entries()) {
    expect(await send(addThread(line))).toEqual({
      ...made(line, PUSHED),
      landedOn: { head: PUSHED, unsure: true },
    });
  }
  // Nothing's read this soon: GitHub's reads can be a moment behind its writes.
  expect(t.requests().map(([, what]) => what)).toEqual(
    answers.flatMap(() => ['AddPullRequestReviewThread', 'DeletePullRequestReviewComment']),
  );
});

test.each([
  // Refused by GitHub, for a reason Lo knows, or never sent.
  [
    'github forbids',
    new GithubError({ kind: 'graphql', errors: [{ type: 'FORBIDDEN', message: 'No.', path: [] }] }),
    false,
  ],
  [
    'github answers with 403',
    new GithubError({ kind: 'api', status: 403, message: 'No.', errors: [] }),
    false,
  ],
  [
    'never goes without a token',
    new GithubError({ kind: 'tokenUnavailable', message: 'Locked.' }),
    false,
  ],
  // Down, the connection may have sent it first.
  [
    'the network fails under',
    new GithubError({ kind: 'network', failure: 'offline', message: 'ENETDOWN' }),
    true,
  ],
  [
    'a proxy refuses',
    new GithubError({ kind: 'network', failure: 'refused', message: 'TLS' }),
    true,
  ],
  [
    'github fails in a way of its own',
    new GithubError({ kind: 'graphql', errors: [{ message: 'Odd.', path: [] }] }),
    true,
  ],
  ['fails in a way lo doesnt know', new TypeError('undefined is not an object'), true],
])(
  'a delete %s leaves the thread flagged, as one that may be gone unless it wasnt done',
  async (_, error, unsure) => {
    const thread = {
      id: 'PRRT_3',
      comments: {
        nodes: [{ id: 'PRRC_3', commit: { oid: PUSHED }, pullRequestReview: { id: 'PRR_1' } }],
      },
    };
    const client = {
      graphqlWithErrors: (_document: unknown, asked: object) =>
        'id' in asked
          ? Promise.reject(error)
          : Promise.resolve({ data: { addPullRequestReviewThread: { thread } }, errors: [] }),
    };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are asked.
    const asked = client as unknown as GithubClient;
    const writer: ReviewWriter = {
      async writeChanging(_targets, request, { followUp }) {
        const answer = await request(asked);
        void followUp?.(answer)?.(asked).catch(() => undefined);
        return answer;
      },
      readOnce: () => Promise.reject(new Error('Nothing is read.')),
      cachedRead: () => undefined,
    };
    expect(await sendReview(writer, pr(1), addThread(3))).toEqual({
      ...made(3, PUSHED),
      landedOn: { head: PUSHED, unsure },
    });
  },
);

test('a delete github refuses for the rate limit leaves the thread flagged and holds writes', async () => {
  const { t, send } = await sending('heads_limited', [added(3, PUSHED), deleted(3, 'limited')]);
  expect(await send(addThread(3))).toEqual({
    ...made(3, PUSHED),
    landedOn: { head: PUSHED, unsure: false },
  });
  // Not done, so there's nothing to read; and GitHub's limit holds the writes after it.
  expect(t.requests()).toEqual(
    log([0, 'AddPullRequestReviewThread'], [1, 'DeletePullRequestReviewComment']),
  );
  expect(t.poller.writesHeldUntil()).toBe(wall(61));
});

test('a delete isnt sent once github asks lo to hold off, and the thread is flagged', async () => {
  // The add's answer used up GraphQL's limit, until 600 s.
  const usedUp = withHeaders(added(3, PUSHED), rateLimit('graphql', 0, 600));
  const { t, send } = await sending('heads_held', [usedUp]);
  expect(await send(addThread(3))).toEqual({
    ...made(3, PUSHED),
    landedOn: { head: PUSHED, unsure: false },
  });
  expect(t.requests()).toEqual(log([0, 'AddPullRequestReviewThread']));
  expect(t.poller.writesHeldUntil()).toBe(wall(600));
});

test('a write asked for while a thread is added waits until its taken back', async () => {
  const submit: ReviewWrite = {
    kind: 'submitReview',
    head: PLANNED,
    variables: { pullRequestReviewId: 'PRR_1', event: 'COMMENT', body: undefined },
  };
  const submitted = graphql(
    'SubmitPullRequestReview',
    { pullRequestReviewId: 'PRR_1', event: 'COMMENT' },
    {
      data: { submitPullRequestReview: { pullRequestReview: { id: 'PRR_1', state: 'COMMENTED' } } },
    },
  );
  const t = await Polling.start(
    'heads_submit_waits',
    [added(3, PUSHED), deleted(3, 'deleted'), submitted],
    { delay: 1000 },
  );
  // Your review's submit is asked for while the add is in flight (0–1 s). It waits for the add's
  // turn, which holds the delete too, so it can't publish the thread on the newer head.
  const sent = t.poller.sendReview(pr(1), addThread(3));
  await t.runUntil(0.5);
  const submitting = t.poller.sendReview(pr(1), submit);
  expect(await t.finish(sent)).toEqual({ refusal: 'headMoved', head: PUSHED });
  expect(await t.finish(submitting)).toMatchObject({ review: 'PRR_1' });
  expect(t.requests()).toEqual(
    log(
      [0, 'AddPullRequestReviewThread'],
      // A second after the add's answer, and the submit a second after the delete's.
      [2, 'DeletePullRequestReviewComment'],
      [4, 'SubmitPullRequestReview'],
    ),
  );
});

test('a thread github answers without its comment is flagged', async () => {
  const { t, send } = await sending('heads_no_comment', [added(3, PUSHED, false)]);
  expect(await send(addThread(3))).toEqual({
    review: undefined,
    thread: 'PRRT_3',
    comment: undefined,
    commit: undefined,
    landedOn: { head: undefined, unsure: false },
  });
  expect(t.requests().map(([, what]) => what)).toEqual(['AddPullRequestReviewThread']);
});

test('a file thread goes on the latest head whatever it is', async () => {
  const { t, send } = await sending('heads_file', [added('file', PUSHED)]);
  expect(await send(addThread('file'))).toEqual({
    review: 'PRR_1',
    thread: 'PRRT_file',
    comment: 'PRRC_0',
    commit: PUSHED,
  });
  expect(t.requests().map(([, what]) => what)).toEqual(['AddPullRequestReviewThread']);
});
