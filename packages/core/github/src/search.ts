/**
 * Pull requests GitHub's search finds, for the open box (`docs/design.md`, "Opening links"), and how
 * ones Lo already knows stand now, for a list of them.
 */

import type { GithubClient, HeardLimit } from './client.ts';
import {
  PullRequestStatesDocument,
  SearchPullRequestsDocument,
  type PullRequestState,
} from './generated/graphql.ts';
import { rateLimitWait } from './merge-jobs.ts';
import { PullRef, RepoRef } from './refs.ts';

/** How a pull request stands, as a list shows it. */
export interface PullRequestStanding {
  title: string;
  state: PullRequestState;
  isDraft: boolean;
}

/** A pull request a search found, as a list shows it. */
export interface FoundPullRequest extends PullRequestStanding {
  pull: PullRef;
  /** `undefined` for a deleted account. */
  author: string | undefined;
}

/** How many pull requests a search answers with, at most. */
export const FOUND_PULL_REQUESTS = 20;

/** The most words of a text a search looks for. */
const MAX_WORDS = 12;

/** The most repositories a search looks in. */
const MAX_REPOS = 20;

/** The most pull requests one request asks the state of: GitHub's limit on `nodes(ids:)`. */
const STATES_A_REQUEST = 100;

/**
 * An address without its scheme, at the start of a word: a host with a path after it, as in
 * `docs.example.com/plan`, one that's a number or this computer too; or someone at a host, as Git
 * writes one, `git@github.com:acme/app.git`.
 */
const ADDRESS =
  /(?:^|[^\w./@-])(?:[^\s@/]+@[^\s@/:]+[:/]\S|(?:(?:[a-z\d-]+\.)+[a-z]{2,}|\d+(?:\.\d+){3}|localhost)(?::\d+)?\/|www\.)/i;

/** A word that names a repository, `owner/repo`, by the names GitHub allows. */
const REPO = /^(?!-)[a-z\d-]{1,39}\/[\w.-]{1,100}$/i;

/**
 * Whether there's a link in `text`, or an address without its scheme, which may be to anywhere and
 * isn't GitHub's to hear of.
 */
export function hasAddress(text: string): boolean {
  return text.includes('://') || ADDRESS.test(text);
}

/**
 * The search for pull requests whose titles have every word of `text`, the most recently updated
 * first, or nothing for a text with no word in it, or with an address in it ({@link hasAddress}). It
 * looks in `repos`, and wherever the account opened a pull request, was asked to review one or took
 * part in one; a word that names a repository is one in a title, or has it look there too.
 *
 * Each word is quoted, so GitHub reads none of what was typed as its own syntax, such as an `OR`
 * that would have it look through all of GitHub.
 */
export function pullRequestSearch(text: string, repos: readonly RepoRef[]): string | undefined {
  const words = text
    .split(/[\s"\\]+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, MAX_WORDS);
  if (words.length === 0 || hasAddress(text)) return undefined;
  const named = words.filter((word) => REPO.test(word));
  const among = [...named, ...repos.slice(0, MAX_REPOS).map((repo) => repo.toString())];
  return [
    'is:pr',
    ...words.map((word) =>
      REPO.test(word) ? `(in:title "${word}" OR repo:${word})` : `in:title "${word}"`,
    ),
    `(${[...among.map((repo) => `repo:${repo}`), 'involves:@me'].join(' OR ')})`,
    'sort:updated-desc',
  ].join(' ');
}

/**
 * GitHub's refusal of `client`'s account for its GraphQL rate limit, while the wait it asked for
 * isn't over by `monotonic`, a time of `performance.now()`'s: what a list can do without isn't asked
 * for meanwhile. Nothing once it's over.
 */
export function limitHolding(
  client: Pick<GithubClient, 'rateLimited'>,
  monotonic: number = performance.now(),
): HeardLimit | undefined {
  return client.rateLimited().findLast(({ detail, at, monotonic: heard }) => {
    // One of REST's own, used up, says nothing of GraphQL's.
    if (!detail.secondary && (detail.resource ?? 'graphql') !== 'graphql') return false;
    return heard + (rateLimitWait(detail, at) ?? 0) > monotonic;
  });
}

/** The pull requests `search` finds, as `pullRequestSearch` writes one, in GitHub's order. 1 point. */
export async function searchPullRequests(
  client: GithubClient,
  search: string,
): Promise<FoundPullRequest[]> {
  // GitHub leaves out what an organization keeps from Lo, with an error about each.
  const { data } = await client.graphqlWithErrors(
    SearchPullRequestsDocument,
    { query: search, first: FOUND_PULL_REQUESTS },
    1,
  );
  return (data.search.nodes ?? []).flatMap((node) => {
    if (!node || !('isDraft' in node)) return [];
    const repo = RepoRef.parse(node.repository.nameWithOwner);
    if (!repo) return [];
    const { number, title, state, isDraft, author } = node;
    return [{ pull: PullRef.of(repo, number), title, state, isDraft, author: author?.login }];
  });
}

/**
 * How the pull requests whose node IDs are `ids` stand now, by ID, up to 100 of them. One the account
 * can no longer see is left out. 1 point.
 */
export async function readPullRequestStates(
  client: GithubClient,
  ids: readonly string[],
): Promise<Map<string, PullRequestStanding>> {
  const { data } = await client.graphqlWithErrors(
    PullRequestStatesDocument,
    { ids: ids.slice(0, STATES_A_REQUEST) },
    1,
  );
  const standings = new Map<string, PullRequestStanding>();
  for (const node of data.nodes) {
    if (!node || !('isDraft' in node)) continue;
    const { id, title, state, isDraft } = node;
    standings.set(id, { title, state, isDraft });
  }
  return standings;
}
