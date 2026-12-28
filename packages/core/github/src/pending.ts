/**
 * Reading the signed-in user's pending review on a pull request: the review they're writing,
 * which GitHub keeps until it's submitted. GitHub keeps at most one per person per pull request.
 */

import type { GithubClient } from './client.ts';
import { GithubError } from './errors.ts';
import {
  PendingCommentsDocument,
  PendingReviewDocument,
  type PendingReviewQuery,
} from './generated/graphql.ts';
import type { GraphQLError } from './graphql.ts';
import { notFound, PAGE_SIZE, Pager } from './pager.ts';
import type { PullRef } from './refs.ts';

type PendingReviews = NonNullable<
  NonNullable<NonNullable<PendingReviewQuery['repository']>['pullRequest']>['reviews']
>;

/**
 * A pending review, as `PendingReview` reads it: its `id`, the commit it's recorded on
 * (`commit.oid`, or nothing once GitHub no longer has the commit), and how many comments it holds
 * (`comments.totalCount`).
 */
export type ViewerPendingReview = NonNullable<NonNullable<PendingReviews['nodes']>[number]>;

/**
 * What GitHub's answer says of the signed-in user's pending review: `review`, or none; or that
 * it's unknown, when GitHub left the review out. GitHub keeps at most one pending review per
 * person, and refuses a second, so an unknown one is never taken for none.
 */
export type PendingReviewRead =
  { kind: 'read'; review: ViewerPendingReview | undefined } | { kind: 'unknown'; why: string };

/**
 * The pending review the user with login `login` has on `pull`, or none, or that it's unknown.
 * `login` is the signed-in user's: nobody else's pending review can be read. An error that leaves
 * out the reviews fails the read. A review GitHub leaves out as a null, or a list of them it leaves
 * out, makes it unknown; an error in one of a review's fields leaves the rest of it read.
 */
export async function pendingReview(
  client: GithubClient,
  pull: PullRef,
  login: string,
): Promise<PendingReviewRead> {
  const { owner, name } = pull.repo;
  const { data, errors } = await client.graphqlWithErrors(
    PendingReviewDocument,
    { owner, name, number: pull.number, login },
    3,
  );
  const found = data.repository?.pullRequest;
  if (!found) throw notFound(`pull request ${pull.toString()}`);
  if (!found.reviews) {
    throw new GithubError({ kind: 'decode', message: "GitHub didn't list the pending reviews" });
  }
  const nodes = found.reviews.nodes;
  // GitHub leaves out a review it can't show as a null: there is one, and Lo can't see it.
  if (nodes == null || nodes.includes(null)) {
    const why = errors.map((error) => error.message).join('; ');
    return { kind: 'unknown', why: why || 'GitHub left out a pending review it could not show' };
  }
  return { kind: 'read', review: nodes.find((node) => node !== null) ?? undefined };
}

/** The comments a pending review holds, all of which submitting it publishes. */
export interface PendingComments {
  /** The node IDs of those GitHub gives. */
  readonly ids: readonly string[];
  /** How many more it leaves out, as ones it can't show. */
  readonly missing: number;
}

const NO_COMMENTS: PendingComments = { ids: [], missing: 0 };

/** Whether `error` only leaves comments out of a review's: GitHub gives the rest. */
function leavesOut({ path }: GraphQLError): boolean {
  return path[0] === 'node' && path[1] === 'comments' && path[2] === 'nodes';
}

/**
 * The comments the pending review `review` holds, as GitHub has them now. None once GitHub has no
 * such review.
 */
export async function pendingComments(
  client: GithubClient,
  review: string,
  pageSize: number = PAGE_SIZE,
): Promise<PendingComments> {
  const ids: string[] = [];
  let missing = 0;
  let after: string | undefined;
  let pager: Pager | undefined;
  for (;;) {
    let read;
    try {
      const page = { id: review, first: pageSize, after: after ?? null };
      read = await client.graphqlWithErrors(PendingCommentsDocument, page, leavesOut);
    } catch (error) {
      if (error instanceof GithubError && error.detail.kind === 'notFound') return NO_COMMENTS;
      throw error;
    }
    const { node } = read.data;
    if (!node || !('comments' in node)) return NO_COMMENTS;
    const { totalCount, pageInfo, nodes } = node.comments;
    pager ??= new Pager("a review's comments", totalCount, pageSize);
    const left = Math.min(pageSize, Math.max(totalCount - ids.length - missing, 0));
    const given = (nodes ?? []).flatMap((comment) => (comment === null ? [] : [comment.id]));
    ids.push(...given);
    // With no list at all, it's the whole page.
    missing += nodes ? nodes.length - given.length : left;
    const next = pager.next(pageInfo.hasNextPage, pageInfo.endCursor);
    if (next === undefined) return { ids, missing };
    after = next;
  }
}
