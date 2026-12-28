import { readFileSync } from 'node:fs';

import { Kind, parse, print } from 'graphql';
import { expect, test } from 'vitest';

import { unchecked } from './json.ts';
import {
  withComment,
  withFields,
  withReply,
  withSubmitted,
  withThread,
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
