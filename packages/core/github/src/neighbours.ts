/**
 * A repository's open pull requests as far as finding stacks needs them: those around the ones Lo
 * shows, read a step at a time (`StackNeighbours`), and the list the poller keeps of them.
 * `@lo/stacks` says which step is next.
 */

import type { GithubClient } from './client.ts';
import { GithubError } from './errors.ts';
import {
  StackNeighboursDocument,
  type OpenPullRequestFieldsFragment,
  type StackNeighboursQuery,
} from './generated/graphql.ts';
import type { BranchLookup, MergedPullRequest } from './merged.ts';
import { notFound } from './pager.ts';
import type { PullSummary } from './pulls.ts';
import type { RepoRef } from './refs.ts';
import type { TrunkRuleList } from './trunk-rules.ts';

/** An open pull request, with what finding stacks needs and its row in a stack's tree shows. */
export type OpenPullRequest = OpenPullRequestFieldsFragment;

/** The open pull requests around some of a repository's, newest first, with what finding stacks needs besides. */
export interface OpenPullRequestList {
  /** The numbers of the pull requests it was read around, whether or not they're open. */
  around: number[];
  pullRequests: OpenPullRequest[];
  /**
   * Whether more than {@link MAX_OPEN_PULL_REQUESTS} are around them, so some of a stack may be
   * missing.
   */
  truncated: boolean;
  /**
   * The numbers of the pull requests with others next to them that aren't here: those beside the
   * stacks of the ones in `around`, on the same lower layers, are read only up to a point.
   */
  leftOut: number[];
  /** The repository's default branch, or nothing for an empty repository. */
  defaultBranch: string | undefined;
  /**
   * The merged pull requests finding stacks needs, each once: those whose commits an open one still
   * holds, and those from the branches open ones target, followed down, once they're looked up.
   */
  merged: MergedPullRequest[];
  /**
   * The branches whose merged pull requests were looked up, which the next read carries over while
   * their tips stay put.
   */
  lookups: BranchLookup[];
  /**
   * Whether some branches' merged pull requests weren't looked up, past the most looked up for one
   * read or after a lookup failed. Layers above them sit on those branches as roots.
   */
  mergedTruncated: boolean;
}

/** The most open pull requests Lo reads around those it shows. */
export const MAX_OPEN_PULL_REQUESTS = 1000;

/** The open pull request numbered `number`, if the list has it. */
export function openPullRequest(
  list: OpenPullRequestList,
  number: number,
): OpenPullRequest | undefined {
  return list.pullRequests.find((pr) => pr.number === number);
}

/**
 * Whether `list` has everything around pull request `number`: it was read around it, or it's one of
 * those found around another, with nothing left out.
 */
export function isAround(list: OpenPullRequestList, number: number): boolean {
  if (list.around.includes(number)) return true;
  if (list.truncated || list.leftOut.length > 0) return false;
  return openPullRequest(list, number) !== undefined;
}

/**
 * The branches that open pull requests both target and come from, other than the default branch:
 * the ones whose being a trunk changes the stacks, and which `checkTrunks` checks one by one when
 * the rulesets can't be read.
 */
export function branchesToCheck(list: OpenPullRequestList): string[] {
  const heads = new Set(
    list.pullRequests.filter((pr) => !pr.isCrossRepository).map((pr) => pr.headRefName),
  );
  const branches = list.pullRequests
    .map((pr) => pr.baseRefName)
    .filter((base) => heads.has(base) && base !== list.defaultBranch);
  return [...new Set(branches)].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** `branch`'s tip, as a pull request that targets it says. */
export function branchTip(list: OpenPullRequestList, branch: string): string | undefined {
  const fromOpen = list.pullRequests.find(
    (pr) => pr.baseRefName === branch && pr.baseRef?.target != null,
  );
  if (fromOpen) return fromOpen.baseRef?.target?.oid;
  return list.merged.find((pr) => pr.baseRefName === branch && pr.baseRef?.target != null)?.baseRef
    ?.target?.oid;
}

/** A pull request to read the open ones around, as Lo knows it already. */
export interface StackSeed {
  /** Its node ID. */
  readonly id: string;
  readonly number: number;
  /** Its own branch, unless it's a fork's. */
  readonly head: string | undefined;
  /** Its base branch. */
  readonly base: string;
  /** The repository's default branch. */
  readonly defaultBranch: string;
}

/** The pull request GitHub's `summary` is of, to read the open ones around. */
export function stackSeed(summary: PullSummary): StackSeed {
  const { id, number, head, base, fromFork, defaultBranch } = summary;
  return { id, number, head: fromFork ? undefined : head.ref, base: base.ref, defaultBranch };
}

/** What to read of a repository's stacks, and what's known of them. */
export interface NeighboursAsk {
  readonly seeds: readonly StackSeed[];
  /** The list read before, whose pull requests are read again along with the seeds. */
  readonly known: OpenPullRequestList | undefined;
  /** Whether `known` is recent enough for its lookups of merged pull requests to carry over. */
  readonly carry: boolean;
  /** The rulesets read before. */
  readonly rules: TrunkRuleList | undefined;
  /** Whether to read the rulesets again. */
  readonly readRules: boolean;
  /** The time now, in milliseconds since the Unix epoch. */
  readonly now: number;
}

/** What was read of a repository's stacks. */
export interface Neighbours {
  readonly list: OpenPullRequestList;
  /** Its rulesets, when they were read again. */
  readonly rules: TrunkRuleList | undefined;
}

/** Reads the open pull requests around some of a repository's, as `@lo/stacks`' `readNeighbours` does. */
export type ReadNeighbours = (
  client: GithubClient,
  repo: RepoRef,
  ask: NeighboursAsk,
) => Promise<Neighbours>;

/** How many branches one request asks about: its aliases. */
const BRANCHES_A_STEP = 10;
/** How many pull requests one request reads by their IDs. */
const PULLS_A_STEP = 20;
/** How many pull requests onto a branch, or from it, its first page has. */
const PAGE = 10;
/** How many each page after the first has. */
const NEXT_PAGE = 100;
/** The most pull requests merged into another's branch that are taken for its layers. */
const MAX_MERGED_IN = 5;

/** Whose pull requests to read: those onto `branch`, or from it, after the page `after` ends. */
export interface BranchAsk {
  readonly side: 'onto' | 'from';
  readonly branch: string;
  readonly after?: string | undefined;
}

/** A pull request another leads to, as GitHub has it now. */
export interface Neighbour {
  readonly id: string;
  readonly number: number;
}

/** A pull request read by its ID. */
export interface NeighbourPull {
  readonly id: string;
  /** It, open or merged. Closed without merging, it's in no stack. */
  readonly pull:
    | { readonly kind: 'open'; readonly pr: OpenPullRequest }
    | { readonly kind: 'merged'; readonly pr: MergedPullRequest }
    | { readonly kind: 'closed' };
  /**
   * The pull requests of the repository that hold one of its latest commits, open or merged, but not
   * one whose merge only brought in the commit; the other open layers of its GitHub stack; and those
   * merged into its branch whose own are still there, which others may sit on yet, unless many are, as
   * into a long-lived one.
   */
  readonly leadsTo: readonly Neighbour[];
}

/** The open pull requests onto a branch, or from it, newest first. */
export interface BranchPage {
  readonly ask: BranchAsk;
  readonly pullRequests: readonly OpenPullRequest[];
  /** What the next page comes after, unless this is the last. */
  readonly next: string | undefined;
}

/** What one step read. */
export interface NeighbourStep {
  /** The repository's default branch, or nothing for an empty repository. */
  readonly defaultBranch: string | undefined;
  /** The pull requests asked for by ID that GitHub has and the account can see. */
  readonly pulls: readonly NeighbourPull[];
  readonly branches: readonly BranchPage[];
}

type Repository = NonNullable<StackNeighboursQuery['repository']>;
type PullNode = Extract<
  NonNullable<StackNeighboursQuery['nodes'][number]>,
  { __typename: 'PullRequest' }
>;
type MergeCommit = PullNode['mergeCommit'];

/** Whether a merge brought `head` into its base branch as it is, as a squash or a rebase doesn't. */
export function headInBase(head: string, merge: MergeCommit): boolean {
  if (merge === null || merge.oid === head) return true;
  return (merge.parents.nodes ?? []).some((parent) => parent?.oid === head);
}

/** `items`, `size` at a time. */
function chunks<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );
}

/**
 * Reads the pull requests of `repo` whose node IDs are `ids`, {@link PULLS_A_STEP} a request, and
 * those `asks` ask for, {@link BRANCHES_A_STEP} a request, all at once.
 */
export async function stackNeighbours(
  client: GithubClient,
  repo: RepoRef,
  ids: readonly string[],
  asks: readonly BranchAsk[],
): Promise<NeighbourStep> {
  const read = chunks(ids, PULLS_A_STEP);
  const firsts = chunks(
    asks.filter(({ after }) => after === undefined),
    BRANCHES_A_STEP,
  );
  const nexts = chunks(
    asks.filter(({ after }) => after !== undefined),
    BRANCHES_A_STEP,
  );
  const together = Array.from({ length: Math.max(read.length, firsts.length) }, (_, index) =>
    step(client, repo, read[index] ?? [], firsts[index] ?? [], PAGE),
  );
  const steps = await Promise.all([
    ...together,
    ...nexts.map((each) => step(client, repo, [], each, NEXT_PAGE)),
  ]);
  return {
    defaultBranch: steps[0]?.defaultBranch,
    pulls: steps.flatMap(({ pulls }) => pulls),
    branches: steps.flatMap(({ branches }) => branches),
  };
}

async function step(
  client: GithubClient,
  repo: RepoRef,
  ids: readonly string[],
  asks: readonly BranchAsk[],
  first: number,
): Promise<NeighbourStep> {
  const ask = (index: number) => asks[index];
  const base = (index: number) => (ask(index)?.side === 'onto' ? ask(index)?.branch : null) ?? null;
  const head = (index: number) => (ask(index)?.side === 'from' ? ask(index)?.branch : null) ?? null;
  const after = (index: number) => ask(index)?.after ?? null;
  const { data } = await client.graphqlWithErrors(
    StackNeighboursDocument,
    {
      owner: repo.owner,
      name: repo.name,
      ids: [...ids],
      first,
      base0: base(0),
      head0: head(0),
      after0: after(0),
      ask0: asks.length > 0,
      base1: base(1),
      head1: head(1),
      after1: after(1),
      ask1: asks.length > 1,
      base2: base(2),
      head2: head(2),
      after2: after(2),
      ask2: asks.length > 2,
      base3: base(3),
      head3: head(3),
      after3: after(3),
      ask3: asks.length > 3,
      base4: base(4),
      head4: head(4),
      after4: after(4),
      ask4: asks.length > 4,
      base5: base(5),
      head5: head(5),
      after5: after(5),
      ask5: asks.length > 5,
      base6: base(6),
      head6: head(6),
      after6: after(6),
      ask6: asks.length > 6,
      base7: base(7),
      head7: head(7),
      after7: after(7),
      ask7: asks.length > 7,
      base8: base(8),
      head8: head(8),
      after8: after(8),
      ask8: asks.length > 8,
      base9: base(9),
      head9: head(9),
      after9: after(9),
      ask9: asks.length > 9,
    },
    // One pull request GitHub no longer has fails alone.
    1,
  );
  const found = data.repository;
  if (!found) throw notFound(`repository ${repo.toString()}`);
  const pages = [
    found.branch0,
    found.branch1,
    found.branch2,
    found.branch3,
    found.branch4,
    found.branch5,
    found.branch6,
    found.branch7,
    found.branch8,
    found.branch9,
  ];
  return {
    defaultBranch: found.defaultBranchRef?.name,
    pulls: (data.nodes ?? []).flatMap((node) =>
      node && 'sharing' in node ? [pullFrom(node, found.id)] : [],
    ),
    branches: asks.map((asked, index) => pageOf(asked, pages[index])),
  };
}

function pageOf(ask: BranchAsk, page: Repository['branch0'] | null): BranchPage {
  if (page == null) {
    const message = `GitHub left out the pull requests ${ask.side} ${ask.branch}`;
    throw new GithubError({ kind: 'decode', message });
  }
  const { hasNextPage, endCursor } = page.pageInfo;
  if (hasNextPage && (endCursor === null || endCursor === ask.after)) {
    const message = `more pull requests ${ask.side} ${ask.branch} were left, but no way to them`;
    throw new GithubError({ kind: 'inconsistent', message });
  }
  return {
    ask,
    // GitHub leaves out a pull request it can't show, as a null.
    pullRequests: (page.nodes ?? []).filter((node) => node !== null),
    next: hasNextPage ? (endCursor ?? undefined) : undefined,
  };
}

/** A pull request read by its ID, of the repository whose ID is `repository`. */
function pullFrom(node: PullNode, repository: string): NeighbourPull {
  const { state, mergeCommit, sharing, inStack, ...pr } = node;
  const leadsTo = new Map<string, Neighbour>();
  const mergedIn = new Map<string, Neighbour>();
  const add = ({ id, number }: Neighbour) => {
    if (id !== node.id) leadsTo.set(id, { id, number });
  };
  for (const shared of sharing.nodes ?? []) {
    if (shared === null) continue;
    const { oid, associatedPullRequests } = shared.commit;
    for (const other of associatedPullRequests?.nodes ?? []) {
      if (other === null || other.repository.id !== repository) continue;
      if (other.state === 'OPEN') add(other);
      if (other.state !== 'MERGED') continue;
      const inRepository = !pr.isCrossRepository && !other.isCrossRepository;
      if (inRepository && other.baseRefName === pr.headRefName) {
        if (other.headRef) mergedIn.set(other.id, other);
      } else if (![oid, other.headRefOid].includes(other.mergeCommit?.oid ?? oid)) add(other);
    }
  }
  for (const entry of inStack?.stack?.entries.nodes ?? []) {
    if (entry?.pullRequest?.state === 'OPEN') add(entry.pullRequest);
  }
  if (mergedIn.size <= MAX_MERGED_IN) for (const other of mergedIn.values()) add(other);
  return {
    id: node.id,
    pull:
      state === 'OPEN'
        ? { kind: 'open', pr }
        : state === 'MERGED'
          ? { kind: 'merged', pr: { ...mergedFields(pr), mergeCommit } }
          : { kind: 'closed' },
    leadsTo: [...leadsTo.values()],
  };
}

/** What's kept of a merged pull request read by its ID, as those looked up by branch have it. */
function mergedFields(pr: OpenPullRequest): Omit<MergedPullRequest, 'mergeCommit'> {
  const { number, createdAt, baseRefName, baseRef, headRefName, headRefOid } = pr;
  const { isCrossRepository, commits, stackEntry } = pr;
  const stack = stackEntry?.stack;
  return {
    number,
    createdAt,
    baseRefName,
    baseRef,
    headRefName,
    headRefOid,
    isCrossRepository,
    commits,
    stackEntry: stackEntry && {
      position: stackEntry.position,
      stack: stack ? { number: stack.number } : null,
    },
  };
}
