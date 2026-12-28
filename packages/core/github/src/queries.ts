/**
 * Reading and writing with the GraphQL queries in `graphql/`: the signed-in user, a pull request
 * with every one of its files, the cheap check for whether it changed, and viewed marks.
 */

import type { GithubClient } from './client.ts';
import { GithubError } from './errors.ts';
import {
  MarkFileAsViewedDocument,
  PullRequestCheckDocument,
  PullRequestDocument,
  UnmarkFileAsViewedDocument,
  ViewerDocument,
  type PullRequestCheckQuery,
  type PullRequestQuery,
  type ViewerQuery,
} from './generated/graphql.ts';
import { notFound, PAGE_SIZE, Pager } from './pager.ts';

/** The signed-in user, as GraphQL has them. */
export type Viewer = ViewerQuery['viewer'];

/** A pull request with its files and the viewer's viewed marks. */
export type PullRequest = NonNullable<NonNullable<PullRequestQuery['repository']>['pullRequest']>;

/** One of a pull request's files, with the viewer's viewed mark. */
export type PullRequestFile = NonNullable<
  NonNullable<NonNullable<PullRequest['files']>['nodes']>[number]
>;

/** What the cheap check reads of a pull request. */
export type PullRequestCheck = NonNullable<
  NonNullable<PullRequestCheckQuery['repository']>['pullRequest']
>;

/** How many times a pull request's files are read again from the start when its head moves while they're paged through. */
const MAX_RESTARTS = 2;

/**
 * How many of a pull request's review threads the check reads the state and comment count of:
 * its `reviewThreads(first: 100)`. Past them, only the count of threads moves.
 */
export const CHECKED_THREADS = 100;

/** The signed-in user. */
export async function viewer(client: GithubClient): Promise<Viewer> {
  return (await client.graphqlWithErrors(ViewerDocument, {}, 1)).data.viewer;
}

/** A pull request with every one of its files. */
export function pullRequest(
  client: GithubClient,
  owner: string,
  name: string,
  number: number,
): Promise<PullRequest> {
  return pullRequestPaged(client, owner, name, number, PAGE_SIZE);
}

/**
 * {@link pullRequest}, reading `pageSize` files a page. If the head moves while the files are
 * paged through, they're read again from the start, so they all belong to one revision.
 */
export async function pullRequestPaged(
  client: GithubClient,
  owner: string,
  name: string,
  number: number,
  pageSize: number,
): Promise<PullRequest> {
  const fetch = async (after: string | null): Promise<PullRequest> => {
    // `repository.pullRequest` is what was asked for; errors below it only leave out what
    // they're about.
    const { data } = await client.graphqlWithErrors(
      PullRequestDocument,
      { owner, name, number, filesFirst: pageSize, filesAfter: after },
      2,
    );
    const found = data.repository?.pullRequest;
    if (!found) throw notFound(`pull request ${owner}/${name}#${number}`);
    return found;
  };
  for (let restart = 0; restart <= MAX_RESTARTS; restart++) {
    const pull = await fetch(null);
    const { files } = pull;
    if (!files) return pull;
    const nodes = [...(files.nodes ?? [])];
    let pageInfo = files.pageInfo;
    const pager = new Pager('files', files.totalCount, pageSize);
    let moved = false;
    for (
      let after = pager.next(pageInfo.hasNextPage, pageInfo.endCursor);
      after !== undefined;
      after = pager.next(pageInfo.hasNextPage, pageInfo.endCursor)
    ) {
      const page = await fetch(after);
      if (page.headRefOid !== pull.headRefOid) {
        moved = true;
        break;
      }
      if (!page.files) {
        throw new GithubError({ kind: 'decode', message: 'a page of files went missing' });
      }
      nodes.push(...(page.files.nodes ?? []));
      pageInfo = page.files.pageInfo;
    }
    if (!moved) return { ...pull, files: { ...files, nodes, pageInfo } };
  }
  throw new GithubError({
    kind: 'inconsistent',
    message: `${owner}/${name}#${number} kept being pushed to while its files were read`,
  });
}

/** The cheap check for whether a pull request changed. */
export async function pullRequestCheck(
  client: GithubClient,
  owner: string,
  name: string,
  number: number,
): Promise<PullRequestCheck> {
  const { data } = await client.graphqlWithErrors(
    PullRequestCheckDocument,
    { owner, name, number },
    2,
  );
  const found = data.repository?.pullRequest;
  if (!found) throw notFound(`pull request ${owner}/${name}#${number}`);
  return found;
}

/** How many of the first {@link CHECKED_THREADS} review threads aren't resolved. */
export function unresolvedThreads(check: PullRequestCheck): number {
  return (check.reviewThreads.nodes ?? []).filter((thread) => thread && !thread.isResolved).length;
}

/**
 * Marks one of a pull request's files viewed for the signed-in user. `pullRequestId` is the pull
 * request's node ID, its `id`. GitHub's mark is per user, and it resets to "changed since viewed"
 * when a push changes the file.
 */
export async function markFileAsViewed(
  client: GithubClient,
  pullRequestId: string,
  path: string,
): Promise<void> {
  const data = await client.graphql(MarkFileAsViewedDocument, { pullRequestId, path });
  marked(data.markFileAsViewed?.pullRequest);
}

/** Clears the signed-in user's viewed mark on one of a pull request's files. */
export async function unmarkFileAsViewed(
  client: GithubClient,
  pullRequestId: string,
  path: string,
): Promise<void> {
  const data = await client.graphql(UnmarkFileAsViewedDocument, { pullRequestId, path });
  marked(data.unmarkFileAsViewed?.pullRequest);
}

/**
 * A viewed-mark mutation's answer: GitHub names the pull request it changed. Without errors, a
 * missing one is an answer Lo doesn't understand, so it isn't taken as done.
 */
function marked(changed: unknown): void {
  if (changed == null) {
    throw new GithubError({
      kind: 'decode',
      message: "GitHub didn't say which pull request it changed",
    });
  }
}
