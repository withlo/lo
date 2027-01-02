/**
 * What a write's own answer changes in the reads the poller keeps, so what's on screen follows the
 * answer and not the reads after it. A change is laid over what a read holds, and over what a run
 * of it that started before the answer brings, which may be from before the write: so each says the
 * same of a value it was laid over already.
 */

import { unchecked } from '../json.ts';
import type { PendingReviewRead } from '../pending.ts';
import type { Now } from '../review-writes.ts';
import {
  withComment,
  withFields,
  withReply,
  withResolved,
  withSubmitted,
  withThread,
  type ReviewThreadList,
} from '../threads.ts';
import { withChanged, withItem, withoutItem } from '../timeline.ts';
import { PENDING_REVIEW, REVIEW_THREADS, TIMELINE, type ReadKind } from './reads.ts';

/** A change to what the read named `name` holds. */
export interface Took {
  readonly name: string;
  readonly change: (value: unknown) => unknown;
  /** Whether it says the pull request merged, which nothing Lo asked for before then takes back. */
  readonly merged?: true;
  /**
   * What it changes of a value that's read soon after, given what was held as the write was answered:
   * not every one of GitHub's servers has a write at once, so the value may be from before it.
   */
  readonly late?: ((had: unknown, value: unknown) => unknown) | undefined;
}

/** `change`, to what the read of `kind` holds, and `late` to what's read of it soon after. */
export function took<T>(
  kind: ReadKind<T>,
  change: (value: T) => T,
  late?: (had: T, value: T) => T,
): Took {
  return {
    name: kind.name,
    change: (value) => change(unchecked<T>(value)),
    late: late && ((had, value) => late(unchecked<T>(had), unchecked<T>(value))),
  };
}

/** What `now`, what an accepted review write left, changes. */
export function tookOf(now: Now | undefined): Took[] {
  if (!now) return [];
  const { pending, thread, reply, fields, resolved, edited, deleted = [], submitted } = now;
  const { item, changed } = now;
  const threads: ((list: ReviewThreadList) => ReviewThreadList)[] = [];
  if (thread) threads.push((list) => withThread(list, thread));
  if (reply) threads.push((list) => withReply(list, reply.thread, reply.comment));
  if (fields) threads.push((list) => withFields(list, fields));
  if (resolved) threads.push((list) => withResolved(list, resolved.thread, resolved.resolved));
  if (edited) threads.push((list) => withComment(list, edited.id, () => edited));
  if (submitted !== undefined) threads.push((list) => withSubmitted(list, submitted));
  for (const id of deleted) threads.push((list) => withComment(list, id, () => undefined));
  const changes = threads.map((change) => took(REVIEW_THREADS, change));
  if (item) changes.push(took(TIMELINE, (timeline) => withItem(timeline, item)));
  if (changed) changes.push(took(TIMELINE, (timeline) => withChanged(timeline, changed)));
  for (const id of deleted) changes.push(took(TIMELINE, (timeline) => withoutItem(timeline, id)));
  if (pending) {
    const read: PendingReviewRead = { kind: 'read', review: pending.review };
    changes.push(took(PENDING_REVIEW, () => read));
  }
  return changes;
}
