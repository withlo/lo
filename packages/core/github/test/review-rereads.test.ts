// What each comment and review write has read again, by what GitHub made of it: the reads the pull
// request's check doesn't see change (`src/poll/review-writes.ts`). Only the asking is tested here,
// since `polling-writes.test.ts` runs the reads themselves.

import type { Json } from '@lo/testing';
import { describe, expect, test } from 'vitest';

import { GithubClient } from '../src/client.ts';
import type { AddPullRequestReviewMutationVariables } from '../src/generated/graphql.ts';
import type { Settled, WriteOptions } from '../src/poll/poller.ts';
import {
  addConversationCommentOn,
  deleteCommentOn,
  editCommentOn,
  resolveThreadOn,
  sendReview,
  type ReviewWriter,
} from '../src/poll/review-writes.ts';
import { PullRef } from '../src/refs.ts';
import type { CommentId, ReviewWrite } from '../src/review-writes.ts';
import { Token } from '../src/token.ts';

const PULL = new PullRef('rozed-dev', 'playground', 1);
const HEAD = 'a'.repeat(40);

/** 101 threads, one more than the check reads, whose first and last comments are pending. */
const THREADS = {
  missing: 0,
  nodes: Array.from({ length: 101 }, (_, n) => ({
    id: `PRRT_${n}`,
    comments: {
      nodes: [null, { id: `PRRC_${n}`, state: n === 0 || n === 100 ? 'PENDING' : 'SUBMITTED' }],
    },
  })),
};

/** What a write answered with `body` and `status` has read again, and what it was sent as. */
async function reading(
  write: (writer: ReviewWriter) => Promise<unknown>,
  body: Json,
  { status = 200, threads = true } = {},
): Promise<{ again: string[]; content: boolean | undefined }> {
  const fetch = () => Promise.resolve(Response.json(body, { status }));
  const client = new GithubClient({ fetch, token: new Token('gho_FAKE') });
  let told: { again: string[]; content: boolean | undefined } | undefined;
  const writer: ReviewWriter = {
    async writeChanging<T>(
      _targets: readonly PullRef[],
      request: (client: GithubClient) => Promise<T>,
      { again, content }: WriteOptions<T>,
    ): Promise<T> {
      const result = await request(client).then(
        (value): Settled<T> => ({ ok: true, value }),
        (error: unknown): Settled<T> => ({ ok: false, error }),
      );
      const reads = again?.(result) ?? [];
      told = {
        again: reads.map(({ name, afresh }) => (afresh ? `${name} in full` : name)),
        content,
      };
      if (!result.ok) throw result.error;
      return result.value;
    },
    readOnce: () => Promise.reject(new Error('Nothing is read.')),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only the threads are asked for, and only this much of them.
    cachedRead: (() => (threads ? { value: THREADS } : undefined)) as ReviewWriter['cachedRead'],
  };
  await write(writer).catch(() => undefined);
  if (told === undefined) throw new Error('nothing was written');
  return told;
}

/** GitHub's answer to `mutation` where what it names is gone. */
const gone = (mutation: string): Json => ({
  data: { [mutation]: null },
  errors: [{ type: 'NOT_FOUND', path: [mutation], message: 'Could not resolve to a node' }],
});
const FAILED = { message: 'Odd.' };

const inThread = (n: number): CommentId => ({ kind: 'thread', id: `PRRC_${n}` });
const ON_PULL: CommentId = { kind: 'conversation', id: 'IC_1' };

const resolve = (n: number) => (writer: ReviewWriter) =>
  resolveThreadOn(writer, PULL, `PRRT_${n}`, true);
const edit = (comment: CommentId) => (writer: ReviewWriter) =>
  editCommentOn(writer, PULL, comment, 'Hm.');
const remove = (comment: CommentId) => (writer: ReviewWriter) =>
  deleteCommentOn(writer, PULL, comment);
const send = (write: ReviewWrite) => (writer: ReviewWriter) => sendReview(writer, PULL, write);
const reply = (n: number) =>
  send({
    kind: 'postReply',
    head: HEAD,
    variables: {
      pullRequestReviewThreadId: `PRRT_${n}`,
      pullRequestReviewId: undefined,
      body: 'Hm.',
    },
  });
const start = (threads: AddPullRequestReviewMutationVariables['threads']) =>
  send({
    kind: 'startReview',
    head: HEAD,
    variables: {
      pullRequestId: 'PR_1',
      commitOID: HEAD,
      event: undefined,
      body: undefined,
      threads,
    },
  });
const post = send({
  kind: 'review',
  head: HEAD,
  variables: {
    pullRequestId: 'PR_1',
    commitOID: HEAD,
    event: 'APPROVE',
    body: undefined,
    threads: undefined,
  },
});
const comment = (writer: ReviewWriter) => addConversationCommentOn(writer, PULL, 'PR_1', 'Hm.');
const submit = send({
  kind: 'submitReview',
  head: HEAD,
  variables: { pullRequestReviewId: 'PRR_1', event: 'APPROVE', body: undefined },
});

const resolved: Json = { data: { resolveReviewThread: { thread: { isResolved: true } } } };
const replied: Json = {
  data: { addPullRequestReviewThreadReply: { comment: { id: 'PRRC_200', state: 'SUBMITTED' } } },
};
const deleted: Json = { data: { deletePullRequestReviewComment: {} } };
const refused = (message: string): Json => ({
  data: { addPullRequestReview: null },
  errors: [{ type: 'UNPROCESSABLE', path: ['addPullRequestReview'], message }],
});

const LINE = {
  path: 'a.rs',
  line: 1,
  side: 'RIGHT',
  startLine: undefined,
  startSide: undefined,
  body: 'Hm.',
} as const;
const BOTH = ['PendingReview', 'ReviewThreads'];

describe('reads again', () => {
  test.each<[string, (writer: ReviewWriter) => Promise<unknown>, Json, string[]]>([
    ['nothing of a thread the check reads, once resolved', resolve(99), resolved, []],
    ['the threads, for one it doesn’t', resolve(100), resolved, ['ReviewThreads']],
    [
      'the threads, for one that’s gone',
      resolve(0),
      gone('resolveReviewThread'),
      ['ReviewThreads'],
    ],
    ['nothing for a resolve refused for anything else', resolve(0), refused('Locked'), []],
    ['nothing of a thread the check reads, once replied to', reply(99), replied, []],
    ['the threads, for a reply where it doesn’t', reply(100), replied, ['ReviewThreads']],
    [
      'your review too, for a comment gone as it’s edited',
      edit(inThread(1)),
      gone('updatePullRequestReviewComment'),
      ['ReviewThreads', 'PendingReview'],
    ],
    ['the timeline, for a comment deleted', remove(inThread(1)), deleted, ['Timeline in full']],
    ['nothing for a pending one deleted', remove(inThread(0)), deleted, []],
    [
      'the threads, for one the check doesn’t read',
      remove(inThread(100)),
      deleted,
      ['ReviewThreads'],
    ],
    [
      'your review too, for a pending comment gone as it’s deleted',
      remove(inThread(0)),
      gone('deletePullRequestReviewComment'),
      BOTH,
    ],
    [
      'the timeline alone, for a comment on the pull request',
      remove(ON_PULL),
      { data: { deleteIssueComment: {} } },
      ['Timeline in full'],
    ],
    [
      'and no more for one that’s gone',
      remove(ON_PULL),
      gone('deleteIssueComment'),
      ['Timeline in full'],
    ],
    ['all of it, for a line refused', start([LINE]), refused('Line could not be resolved'), BOTH],
    ['or a single one', start(LINE), refused('Line could not be resolved'), BOTH],
    ['nothing for another refusal', start([LINE]), refused('Body can’t be blank'), []],
    ['nothing where no line was sent', start([]), refused('Line could not be resolved'), []],
  ])('%s', async (_, write, answer, again) => {
    expect(await reading(write, answer)).toMatchObject({ again });
  });

  test('everything a comment changes when its answer is lost, and nothing for a review', async () => {
    const lost = { status: 502 };
    expect(await reading(reply(1), FAILED, lost)).toMatchObject({ again: BOTH });
    expect(await reading(submit, FAILED, lost)).toMatchObject({ again: [] });
    expect(await reading(post, FAILED, lost)).toMatchObject({ again: [] });
    // GitHub never took it.
    expect(await reading(reply(1), FAILED, { status: 403 })).toMatchObject({ again: [] });
  });

  test('the threads and the timeline where Lo hasn’t read what it changes', async () => {
    const unread = { threads: false };
    const again = ['ReviewThreads'];
    expect(await reading(resolve(0), resolved, unread)).toMatchObject({ again });
    expect(await reading(reply(0), replied, unread)).toMatchObject({ again });
    expect(await reading(remove(inThread(0)), deleted, unread)).toMatchObject({
      again: [...again, 'Timeline in full'],
    });
  });
});

test('comments, reviews and edits are content, whose pace GitHub limits, and the rest isn’t', async () => {
  for (const write of [comment, reply(0), post, submit, edit(ON_PULL)]) {
    expect(await reading(write, FAILED)).toMatchObject({ content: true });
  }
  for (const write of [resolve(0), remove(ON_PULL)]) {
    expect(await reading(write, FAILED)).toMatchObject({ content: undefined });
  }
});
