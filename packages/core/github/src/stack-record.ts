/**
 * What GitHub keeps of a stack once its layers merge or close (`docs/design.md`, "After a merge"):
 * the GitHub stack a pull request is in, with every layer; and, for layers linked by their branches
 * or commits, the pull requests from a branch, on a branch, and open as a layer merged. Finding the
 * stack among them is `@lo/stacks`'s.
 */

import type { GithubClient } from './client.ts';
import {
  StackRecordAboveDocument,
  StackRecordBelowDocument,
  StackRecordDocument,
  type RecordedPullRequestFragment,
} from './generated/graphql.ts';
import { notFound } from './pager.ts';
import type { RepoRef } from './refs.ts';
import { actor } from './timeline.ts';

/** How many head branches one `StackRecordBelow` request looks up: its aliases. */
export const BELOW_A_REQUEST = 5;
/** How many pull requests a page of a search reads: in a large repository, 100 take five seconds. */
export const SEARCHED_A_REQUEST = 25;
/** How many of a pull request's commits are read: one with as many may have more. */
export const COMMITS_READ = 20;

/** How a pull request stood when it was read. */
export type RecordedState = 'open' | 'draft' | 'merged' | 'closed';

/** A branch a pull request was on, until it moved to another. */
export interface RecordedMove {
  /** The branch it left. */
  readonly branch: string;
  /** When, in milliseconds since the Unix epoch. */
  readonly at: number;
  /** Whether GitHub moved it, since the branch was deleted once its pull request merged. */
  readonly automatic: boolean;
}

/**
 * A pull request that may be a layer of a stack, open, merged or closed, as plain JSON, so the
 * cache can keep it. Times are in milliseconds since the Unix epoch.
 */
export interface RecordedPull {
  readonly number: number;
  /** Its node ID. */
  readonly id: string;
  readonly state: RecordedState;
  readonly title: string;
  /** Who opened it: none for an account GitHub deleted. */
  readonly author: string | null;
  /** The type of account they are, as GitHub names it, which says where its picture is. */
  readonly authorType: string | null;
  readonly createdAt: number;
  /** When it merged or closed: none while it's open. */
  readonly endedAt: number | null;
  /** The branch it's on now, or was when it merged or closed. */
  readonly base: string;
  /** The commit of that branch GitHub compares it with. */
  readonly baseOid: string;
  /** The pattern of the protection rule that covers that branch, if one does. */
  readonly baseRule: string | null;
  readonly head: string;
  readonly headOid: string;
  /** Whether its head branch is in the repository itself, not a fork. */
  readonly headInBaseRepo: boolean;
  /** Whether it merged with its head in its base branch, not squashed or rebased. */
  readonly headInBase: boolean;
  /** Its newest commits, oldest first. */
  readonly commits: readonly string[];
  /**
   * The commits its own sit on: where they start, and each commit they were brought up to date with.
   * Unknown when not all of them were read, or none was asked for.
   */
  readonly roots?: readonly string[] | undefined;
  /** The branches it was on before, oldest first. */
  readonly moves: readonly RecordedMove[];
  /** When its head branch was last deleted, if it was. */
  readonly headDeletedAt: number | null;
  /** Its place in a GitHub stack, if it's in one. */
  readonly nativeStack: { readonly stack: number; readonly position: number } | null;
}

/** A pull request's own part of the stack it's in. */
export interface OwnRecord {
  readonly pull: RecordedPull;
  /** The repository's name as GitHub has it now, whatever name it was asked for by. */
  readonly repository: string;
  readonly defaultBranch: string | null;
  /** The GitHub stack it's in, if it's in one: its layers by position, the bottom first. */
  readonly stack: {
    readonly base: string;
    readonly pulls: readonly RecordedPull[];
    /** Whether it has more than were read. */
    readonly more: boolean;
  } | null;
  /** The node IDs of the other pull requests that brought in its commits. */
  readonly broughtBy: readonly string[];
}

/** The pull requests a layer may sit on. */
export interface BelowRecord {
  readonly pulls: readonly RecordedPull[];
  /** The branches with more pull requests from them than were read. */
  readonly more: readonly string[];
}

/** A page of the pull requests that may sit on a layer. */
export interface AboveRecord {
  readonly pulls: readonly RecordedPull[];
  /** How many pull requests GitHub answered, whether or not they can be shown. */
  readonly read: number;
  /** The cursor the search goes on after, if there's more of it. */
  readonly next: string | undefined;
  /** Whether more pull requests are on the branch than were read. */
  readonly moreOnBranch: boolean;
}

/** GitHub's time, or none when it isn't one. */
function time(text: string | null): number | null {
  const at = text === null ? Number.NaN : Date.parse(text);
  return Number.isNaN(at) ? null : at;
}

function stateOf(pr: Pick<RecordedPullRequestFragment, 'state' | 'isDraft'>): RecordedState {
  switch (pr.state) {
    case 'OPEN':
      return pr.isDraft ? 'draft' : 'open';
    case 'MERGED':
      return 'merged';
    case 'CLOSED':
      return 'closed';
    default:
      // GitHub may add a state: it's one that's over.
      pr.state satisfies never;
      return 'closed';
  }
}

/** A pull request as GitHub answers it, with what its commits sit on where that's asked for. */
type Answered = Omit<RecordedPullRequestFragment, 'commits'> & {
  readonly commits: {
    readonly nodes: readonly ({ readonly commit: AnsweredCommit } | null)[] | null;
  };
};

interface AnsweredCommit {
  readonly oid: string;
  readonly parents?:
    { readonly nodes: readonly ({ readonly oid: string } | null)[] | null } | undefined;
}

/** The commits `pr`'s own sit on, when it was read with them and all of its commits were. */
function rootsOf(pr: Answered): string[] | undefined {
  const commits = (pr.commits.nodes ?? []).flatMap((node) => (node ? [node.commit] : []));
  if (commits.length === 0 || commits.length >= COMMITS_READ) return undefined;
  const own = new Set(commits.map(({ oid }) => oid));
  const roots = new Set<string>();
  for (const commit of commits) {
    if (!commit.parents) return undefined;
    for (const parent of commit.parents.nodes ?? []) {
      if (parent && !own.has(parent.oid)) roots.add(parent.oid);
    }
  }
  return [...roots];
}

/** A pull request as GitHub answered it, as Lo keeps it. */
export function recordedPull(pr: Answered): RecordedPull {
  const state = stateOf(pr);
  const moves: RecordedMove[] = [];
  let headDeletedAt: number | null = null;
  for (const node of pr.moves.nodes ?? []) {
    if (!node || !('createdAt' in node)) continue;
    const at = time(node.createdAt);
    if (at === null) continue;
    if ('oldBase' in node) moves.push({ branch: node.oldBase, at, automatic: true });
    else if ('previousRefName' in node) {
      moves.push({ branch: node.previousRefName, at, automatic: false });
    } else headDeletedAt = at;
  }
  const merge = pr.mergeCommit;
  const native = pr.stackEntry;
  const author = actor(pr.author);
  const stack = native?.stack?.number;
  return {
    number: pr.number,
    id: pr.id,
    state,
    title: pr.title,
    author: author?.login ?? null,
    authorType: author?.type ?? null,
    createdAt: time(pr.createdAt) ?? 0,
    endedAt:
      state === 'merged' || state === 'closed' ? (time(pr.mergedAt) ?? time(pr.closedAt)) : null,
    base: pr.baseRefName,
    baseOid: pr.baseRefOid,
    baseRule: pr.baseRef?.refUpdateRule?.pattern ?? null,
    head: pr.headRefName,
    headOid: pr.headRefOid,
    headInBaseRepo: !pr.isCrossRepository,
    headInBase:
      state === 'merged' &&
      (merge === null ||
        merge.oid === pr.headRefOid ||
        (merge.parents.nodes ?? []).some((parent) => parent?.oid === pr.headRefOid)),
    commits: (pr.commits.nodes ?? []).flatMap((node) => (node ? [node.commit.oid] : [])),
    roots: rootsOf(pr),
    moves: moves.toSorted((a, b) => a.at - b.at),
    headDeletedAt,
    nativeStack:
      native && stack !== undefined && count(stack) && count(native.position)
        ? { stack, position: native.position }
        : null,
  };
}

/** Whether `value` is a count or a number GitHub can give: a whole number, not negative. */
function count(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/** The most pages of a GitHub stack's layers read: 100 of them. */
const STACK_PAGES = 4;

/**
 * Pull request `number` of `repo`, with the GitHub stack it's in, whole, or its first 100 layers: it
 * `asks` before each request after the first, and goes no further once that says no.
 */
export async function ownRecord(
  client: GithubClient,
  repo: RepoRef,
  number: number,
  asks: () => boolean = () => true,
): Promise<OwnRecord> {
  const ask = async (after: string | null) => {
    const { data } = await client.graphqlWithErrors(
      StackRecordDocument,
      { owner: repo.owner, name: repo.name, number, after },
      2,
    );
    const own = data.repository?.pullRequest;
    if (!data.repository || !own) throw notFound(`${repo.toString()}#${number}`);
    return { repository: data.repository, own };
  };
  const { repository, own } = await ask(null);
  const pull = recordedPull(own);
  const stack = own.stackEntry?.stack;
  const entries: { position: number; pull: RecordedPull }[] = [];
  let page = stack?.entries;
  let more = false;
  for (let pages = 1; page; pages++) {
    for (const entry of page.nodes ?? []) {
      if (entry?.pullRequest) {
        entries.push({ position: entry.position, pull: recordedPull(entry.pullRequest) });
      }
    }
    const { hasNextPage, endCursor } = page.pageInfo;
    more = hasNextPage;
    const goesOn = hasNextPage && endCursor !== null && pages < STACK_PAGES && asks();
    page = goesOn ? (await ask(endCursor)).own.stackEntry?.stack?.entries : undefined;
  }
  const brought = (own.broughtBy.nodes ?? []).flatMap(
    (node) => node?.commit.associatedPullRequests?.nodes ?? [],
  );
  return {
    pull,
    repository: repository.nameWithOwner,
    defaultBranch: repository.defaultBranchRef?.name ?? null,
    stack: stack
      ? {
          base: stack.baseRefName,
          pulls: entries.toSorted((a, b) => a.position - b.position).map((entry) => entry.pull),
          more,
        }
      : null,
    broughtBy: [...new Set(brought.flatMap((node) => (node ? [node.id] : [])))].filter(
      (id) => id !== pull.id,
    ),
  };
}

/**
 * The newest pull requests from each of `branches`, at most {@link BELOW_A_REQUEST} of them, open,
 * merged and closed, and those whose node IDs are `ids`, which come with what their commits sit on.
 * Those from forks' branches of those names are among them.
 */
export async function recordsBelow(
  client: GithubClient,
  repo: RepoRef,
  branches: readonly string[],
  ids: readonly string[],
): Promise<BelowRecord> {
  // Fewer branches ask about the first again.
  const branch = (index: number) => branches[index] ?? branches[0] ?? '';
  const { data } = await client.graphqlWithErrors(
    StackRecordBelowDocument,
    {
      owner: repo.owner,
      name: repo.name,
      b0: branch(0),
      b1: branch(1),
      b2: branch(2),
      b3: branch(3),
      b4: branch(4),
      ids: [...ids],
    },
    // An ID GitHub can't find is null, with an error about that node.
    1,
  );
  const found = data.repository;
  if (!found) throw notFound(`repository ${repo.toString()}`);
  const pulls = new Map<number, RecordedPull>();
  const more = new Set<string>();
  for (const [index, list] of [found.b0, found.b1, found.b2, found.b3, found.b4].entries()) {
    const nodes = list.nodes ?? [];
    for (const pr of nodes) if (pr) pulls.set(pr.number, recordedPull(pr));
    if (list.totalCount > nodes.length) more.add(branch(index));
  }
  for (const node of data.nodes) {
    // A commit's pull requests can be another repository's.
    if (node && isPull(node) && node.repository.nameWithOwner === found.nameWithOwner) {
      pulls.set(node.number, recordedPull(node));
    }
  }
  return { pulls: [...pulls.values()], more: [...more] };
}

/**
 * The pull requests that may sit on `layer`, of the repository GitHub names `repository` now: those
 * on its branch, newest first, and a page, after `after`, of those open as it merged or closed,
 * newest first, at most `room` of them: those on its branch only with the first page, and none by
 * searching while it's open itself.
 */
export async function recordsAbove(
  client: GithubClient,
  repo: RepoRef,
  repository: string,
  layer: RecordedPull,
  after: string | undefined,
  room: number,
): Promise<AboveRecord> {
  const searched = layer.endedAt !== null;
  const { data } = await client.graphqlWithErrors(
    StackRecordAboveDocument,
    {
      owner: repo.owner,
      name: repo.name,
      branch: layer.head,
      // A fork's branch is nothing's base here.
      onBranch: after === undefined && layer.headInBaseRepo,
      search: openAs(repository, layer),
      searched,
      first: Math.max(1, Math.min(SEARCHED_A_REQUEST, room)),
      after: after ?? null,
    },
    2,
  );
  if (!data.repository) throw notFound(`repository ${repo.toString()}`);
  const onBranch = data.repository.pullRequests;
  const { search } = data;
  const pulls: RecordedPull[] = [];
  for (const node of onBranch?.nodes ?? []) if (node) pulls.push(recordedPull(node));
  const found = search?.nodes ?? [];
  for (const node of found) if (node && isPull(node)) pulls.push(recordedPull(node));
  return {
    pulls,
    read: (onBranch?.nodes ?? []).length + found.length,
    next:
      search?.pageInfo.hasNextPage === true ? (search.pageInfo.endCursor ?? undefined) : undefined,
    moreOnBranch: (onBranch?.totalCount ?? 0) > (onBranch?.nodes ?? []).length,
  };
}

/** A node as a search or a list of IDs answers it, when it's a pull request. */
function isPull<T extends { __typename: string }>(
  node: T,
): node is Extract<T, { __typename: 'PullRequest' }> {
  const { __typename: typename } = node;
  return typename === 'PullRequest';
}

/** How long before `layer` merged or closed a pull request may have, to have been on it. */
const TOGETHER = 5000;

/** A time as GitHub's search takes it, to the second. */
function stamp(at: number): string {
  return `${new Date(at).toISOString().slice(0, 19)}Z`;
}

/**
 * The search for the pull requests of `repository` open as `layer` merged or closed, and made before
 * its branch went: those GitHub moved off it changed then, as did those that closed since. A search
 * finds nothing by a name the repository had before.
 */
function openAs(repository: string, layer: RecordedPull): string {
  const ended = layer.endedAt ?? 0;
  const gone = Math.max(ended, layer.headDeletedAt ?? ended);
  const since = stamp(ended - TOGETHER);
  return `repo:${repository} is:pr created:<=${stamp(gone)} updated:>=${since} -closed:<${since} sort:created-desc`;
}
