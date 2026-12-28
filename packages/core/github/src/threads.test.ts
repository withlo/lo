import { readFileSync } from 'node:fs';

import { Kind, parse, print } from 'graphql';
import { expect, test } from 'vitest';

import { GithubClient } from './client.ts';
import { GithubError } from './errors.ts';
import { unchecked } from './json.ts';
import { PullRef } from './refs.ts';
import {
  withComment,
  withFields,
  withReply,
  withSubmitted,
  withThread,
  writtenNow,
  type ReviewThread,
  type ReviewThreadComment,
  type ReviewThreadList,
} from './threads.ts';

/** The `ReviewComment` fragment of the query in `graphql/<file>`, printed without comments. */
function fragment(file: string): string {
  const source = readFileSync(new URL(`../graphql/${file}`, import.meta.url), 'utf8');
  const found = parse(source).definitions.find(
    (definition) =>
      definition.kind === Kind.FRAGMENT_DEFINITION && definition.name.value === 'ReviewComment',
  );
  if (!found) throw new Error(`${file} has no ReviewComment fragment`);
  return print(found);
}

test('the comments queries select the same fields', () => {
  // A thread's later comments are added to the ones its first page held, so both queries must
  // read them alike.
  expect(fragment('review_threads.graphql')).toBe(fragment('review_thread_comments.graphql'));
});

/** A comment `id`, posted, or pending in the review `review`. */
function comment(id: string, review?: string): ReviewThreadComment {
  return unchecked<ReviewThreadComment>({
    id,
    body: 'Hm.',
    state: review === undefined ? 'SUBMITTED' : 'PENDING',
    pullRequestReview: { id: review ?? 'PRR_posted' },
  });
}

/** An unresolved thread `id` with `comments`. */
function thread(id: string, ...comments: ReviewThreadComment[]): ReviewThread {
  return unchecked<ReviewThread>({
    id,
    isResolved: false,
    comments: { totalCount: comments.length, nodes: comments },
  });
}

/** Deletes a comment, as {@link withComment} takes it. */
const gone = (): undefined => undefined;

function threads(...nodes: ReviewThread[]): ReviewThreadList {
  return { nodes, missing: 0 };
}

test('what a write made, changed or deleted is in the threads once, and nothing else changes', () => {
  const list = threads(thread('T1', comment('C1')), thread('T2', comment('C2', 'PRR_1')));

  const started = withThread(list, thread('T3', comment('C3', 'PRR_1')));
  expect(started.nodes.map(({ id }) => id)).toEqual(['T1', 'T2', 'T3']);
  expect(withThread(started, thread('T3'))).toBe(started);

  const replied = withReply(started, 'T1', comment('C4', 'PRR_1'));
  expect(replied.nodes[0]).toEqual(thread('T1', comment('C1'), comment('C4', 'PRR_1')));
  expect(withReply(replied, 'T1', comment('C4', 'PRR_1'))).toBe(replied);
  // In a thread that's gone, or that Lo hasn't read.
  expect(withReply(list, 'T9', comment('C9'))).toBe(list);

  const fields = unchecked<Parameters<typeof withFields>[1]>({ id: 'T1', isResolved: true });
  expect(withFields(replied, fields).nodes[0]).toEqual({ ...replied.nodes[0], isResolved: true });

  const posted = withSubmitted(replied, 'PRR_1');
  const states = posted.nodes.flatMap(({ comments }) => comments.nodes?.map((one) => one?.state));
  expect(states).toEqual(states.map(() => 'SUBMITTED'));
  expect(posted.nodes[0]?.comments.nodes?.[0]).toBe(list.nodes[0]?.comments.nodes?.[0]);
  expect(withSubmitted(posted, 'PRR_1')).toBe(posted);

  const edited = withComment(replied, 'C4', (held) => ({ ...held, body: 'Ah.' }));
  expect(edited.nodes[0]?.comments.nodes?.map((one) => one?.body)).toEqual(['Hm.', 'Ah.']);
  // The last comment of a thread goes with it.
  expect(withComment(replied, 'C4', gone).nodes[0]).toEqual(thread('T1', comment('C1')));
  expect(withComment(list, 'C1', gone).nodes.map(({ id }) => id)).toEqual(['T2']);
  expect(withComment(list, 'C9', gone)).toBe(list);
});

/** A client whose GraphQL requests get `answer` of what each asks by ID, and the IDs of each. */
function answering(answer: (ids: string[]) => object): { client: GithubClient; asked: string[][] } {
  const asked: string[][] = [];
  const client = new GithubClient({
    fetch: async (input, init) => {
      const { variables } = unchecked<{ variables: { ids: string[] } }>(
        await new Request(input, init).json(),
      );
      asked.push(variables.ids);
      return new Response(JSON.stringify(answer(variables.ids)));
    },
  });
  return { client, asked };
}

const PULL = new PullRef('o', 'r', 1);
const repository = { pullRequest: { id: 'PR_1' } };

test('threads and comments asked for by ID are there, gone, or not said', async () => {
  const resolved = { __typename: 'PullRequestReviewThread', id: 'T1', isResolved: true };
  const { client } = answering(() => ({
    data: {
      repository,
      nodes: [resolved, { __typename: 'IssueComment', id: 'C1' }, null, null],
    },
    errors: [
      { type: 'NOT_FOUND', path: ['nodes', 2], message: 'Could not resolve to a node' },
      { path: ['nodes', 3], message: 'Something went wrong' },
    ],
  }));

  const now = await writtenNow(client, PULL, ['T1', 'C1', 'C2', 'C3']);

  expect([...now]).toEqual([
    ['T1', { kind: 'thread', fields: resolved }],
    ['C1', { kind: 'comment' }],
    ['C2', { kind: 'gone' }],
  ]);
});

test('nothing is gone where it’s the pull request the account can’t see', async () => {
  const { client } = answering(() => ({
    data: { repository: { pullRequest: null }, nodes: [null] },
    errors: [
      { type: 'NOT_FOUND', path: ['repository', 'pullRequest'], message: 'Could not resolve' },
      { type: 'NOT_FOUND', path: ['nodes', 0], message: 'Could not resolve to a node' },
    ],
  }));

  const error: unknown = await writtenNow(client, PULL, ['C1']).catch((failed: unknown) => failed);

  expect(error instanceof GithubError && error.detail.kind).toBe('notFound');
});

test('more threads and comments than one request names are asked for a hundred at a time', async () => {
  const { client, asked } = answering((ids) => ({
    data: { repository, nodes: ids.map((id) => ({ __typename: 'IssueComment', id })) },
  }));
  const ids = Array.from({ length: 101 }, (_, at) => `C${at}`);

  const now = await writtenNow(client, PULL, ids);

  expect(asked.map((some) => some.length)).toEqual([100, 1]);
  expect([...now.keys()]).toEqual(ids);
});
