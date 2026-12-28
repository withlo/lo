/**
 * A repository's open pull requests as far as finding stacks needs them: those around the ones Lo
 * shows, read a step at a time (`StackNeighbours`), with who else holds their commits
 * (`CommitHolders`), and the list the poller keeps of them. `@lo/stacks` says what's next.
 */

import type { GithubClient } from './client.ts';
import { GithubError } from './errors.ts';
import {
  CommitHoldersDocument,
  PullCommitsDocument,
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
  /** Whether it's only what a read under way has found so far. */
  partial: boolean;
  pullRequests: OpenPullRequest[];
  /**
   * Whether more than {@link MAX_OPEN_PULL_REQUESTS} are around them, so some of a stack may be
   * missing.
   */
  truncated: boolean;
  /**
   * The numbers of the pull requests that others may be next to that aren't here: those beside the
   * stacks of the ones in `around`, on the same lower layers, are read only up to a point, and so is
   * who else holds the commits of a large stack's layers.
   */
  leftOut: number[];
  /** Whose commits, of those a merge may take, may be another open pull request's too. */
  commits: UncheckedCommits;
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

/**
 * The numbers of the pull requests whose commits other open ones may hold too, unknown to Lo: of
 * those the list was read around and the ones below them, which are all that a merge takes. Nobody is
 * taken to hold them for want of an answer.
 */
export interface UncheckedCommits {
  /** Those GitHub is still being asked about. */
  reading: number[];
  /** Those GitHub gave no full answer about, or that Lo had no points left to ask about. */
  unread: number[];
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
  if (list.partial || list.truncated || list.leftOut.length > 0) return false;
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
  /** The commit it's at. */
  readonly oid: string;
  /** Its base branch. */
  readonly base: string;
  /** The repository's default branch. */
  readonly defaultBranch: string;
}

/** The pull request GitHub's `summary` is of, to read the open ones around. */
export function stackSeed(summary: PullSummary): StackSeed {
  const { id, number, head, base, fromFork, defaultBranch } = summary;
  return {
    id,
    number,
    head: fromFork ? undefined : head.ref,
    oid: head.sha,
    base: base.ref,
    defaultBranch,
  };
}

/** Whether `list` has `seed` open at another commit than the one it's at, as before a push. */
export function isBehind(list: OpenPullRequestList, { number, oid }: StackSeed): boolean {
  const listed = openPullRequest(list, number);
  return listed !== undefined && listed.headRefOid !== oid;
}

/** What to read of a repository's stacks, and what's known of them. */
export interface NeighboursAsk {
  readonly seeds: readonly StackSeed[];
  /** The number of the seed on screen, which is read first. */
  readonly front: number | undefined;
  /** The list read before, whose pull requests are read again along with the seeds. */
  readonly known: OpenPullRequestList | undefined;
  /** Whether `known` is recent enough for its lookups of merged pull requests to carry over. */
  readonly carry: boolean;
  /**
   * The last read's {@link Neighbours.kept}, if Lo has it still: only what changed on GitHub since is
   * read again, and when nothing did, it costs nothing.
   */
  readonly kept: unknown;
  /**
   * Whether what was read before is read again though GitHub's list says nothing of it, as after a
   * write of Lo's, or when someone asks for it.
   */
  readonly afresh: boolean;
  /**
   * How many of GitHub's points it may take from now on. The pull request on screen is read whatever
   * is left, and what else doesn't fit is said to be unknown.
   */
  readonly room: () => number;
  /**
   * Counts the points a request is about to take, and gives what hears how many it took once it's
   * answered. One that fails has taken them.
   */
  readonly pay: (points: number) => (took: number) => void;
  /**
   * Whether someone can see the pull request on screen, whose stack is then read whole now and then:
   * GitHub's list of what changed doesn't say everything.
   */
  readonly seen: boolean;
  /** The rulesets read before. */
  readonly rules: TrunkRuleList | undefined;
  /** Whether to read the rulesets again. */
  readonly readRules: boolean;
  /** The time now, in milliseconds since the Unix epoch. */
  readonly now: number;
  /**
   * Hears what's known so far, as soon as the stack on screen is found and each time more of it is,
   * while the rest is still being read.
   */
  readonly part?: ((list: OpenPullRequestList, rules: TrunkRuleList) => void) | undefined;
}

/** What was read of a repository's stacks. */
export interface Neighbours {
  readonly list: OpenPullRequestList;
  /** Its rulesets, when they were read again, or a branch was checked for one. */
  readonly rules: TrunkRuleList | undefined;
  /** What the next read goes on from: only what reads them knows what's in it. */
  readonly kept: unknown;
  /**
   * The numbers of the seeds there were no points left to read whole, which the one on screen never
   * is.
   */
  readonly short: readonly number[];
}

/** Reads the open pull requests around some of a repository's, as `@lo/stacks`' `readNeighbours` does. */
export type ReadNeighbours = (
  client: GithubClient,
  repo: RepoRef,
  ask: NeighboursAsk,
) => Promise<Neighbours>;

/** How many branches one request asks about: its aliases. */
export const BRANCHES_A_STEP = 10;
/** How many pull requests one request reads by their IDs. */
export const PULLS_A_STEP = 20;
/** How many pull requests onto a branch, or from it, its first page has. */
const PAGE = 10;
/** How many each page after the first has. */
const NEXT_PAGE = 100;
/**
 * How many commits one request asks who holds. In a repository as large as microsoft/vscode, GitHub
 * takes a third of a second over each, and gives a request ten seconds.
 */
export const COMMITS_A_STEP = 10;
/** How many it asks about again, those GitHub gave no answer of: it may have run out of time. */
const COMMITS_A_RETRY = 5;
/** How many of a pull request's commits GitHub gives this way: the first hundred and the last. */
export const PULL_COMMITS_LISTED = 200;
/** How many pull requests' commits one request reads. */
export const PULL_COMMITS_A_STEP = 25;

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
  readonly number: number;
  /** It, open or merged. Closed without merging, it's in no stack. */
  readonly pull:
    | { readonly kind: 'open'; readonly pr: OpenPullRequest }
    | {
        readonly kind: 'merged';
        readonly pr: MergedPullRequest;
        /** How many commits it has: `pr` lists the latest. */
        readonly commits: number;
      }
    | { readonly kind: 'closed' };
  /** The other open layers of its GitHub stack. */
  readonly inStack: readonly Neighbour[];
}

/** The open pull requests onto a branch, or from it, newest first. */
export interface BranchPage {
  readonly ask: BranchAsk;
  readonly pullRequests: readonly OpenPullRequest[];
  /** What the next page comes after, unless this is the last. */
  readonly next: string | undefined;
  /** Whether GitHub left out one it couldn't show, or all of them. */
  readonly unread: boolean;
}

/** What one step read. */
export interface NeighbourStep {
  /** The repository's default branch, or nothing for an empty repository. */
  readonly defaultBranch: string | undefined;
  /** The pull requests asked for by ID that GitHub has and the account can see. */
  readonly pulls: readonly NeighbourPull[];
  readonly branches: readonly BranchPage[];
  /** How many of GitHub's points it took. */
  readonly cost: number;
}

/** A commit of a pull request's: its node ID, which GitHub is asked about it by, and its SHA. */
export interface PullCommit {
  readonly id: string;
  readonly oid: string;
}

/** A pull request that holds a commit, open or merged, as GitHub's list of them has it. */
export interface CommitHolder {
  readonly id: string;
  readonly number: number;
  readonly state: 'open' | 'merged';
  readonly head: string;
  /** The commit it merged as, once it's merged. */
  readonly mergedAs: string | undefined;
  readonly base: string;
  /** Its own branch, unless it's a fork's, or was deleted. */
  readonly branch: string | undefined;
  readonly fromFork: boolean;
}

/** Some of the pull requests that hold a commit, oldest first. */
export interface HoldersPage {
  readonly holders: readonly CommitHolder[];
  /** What the next page comes after, unless this is the last. */
  readonly next: string | undefined;
  /** Whether GitHub left out some, or all, asked twice: who holds it isn't known then. */
  readonly unread: boolean;
}

/** Every commit of a pull request's, oldest first. */
export interface PullCommitList {
  /** The commit it's at, with these. */
  readonly head: string;
  readonly commits: readonly PullCommit[];
  /** Whether GitHub gave them all: it has {@link PULL_COMMITS_LISTED} at most. */
  readonly whole: boolean;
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
    cost: steps.reduce((total, { cost }) => total + cost, 0),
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
      node && 'inStack' in node ? [pullFrom(node)] : [],
    ),
    branches: asks.map((asked, index) => pageOf(asked, pages[index])),
    cost: data.rateLimit?.cost ?? 1,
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
    pullRequests: (page.nodes ?? []).filter((node) => node !== null),
    next: hasNextPage ? (endCursor ?? undefined) : undefined,
    unread: page.nodes === null || page.nodes.includes(null),
  };
}

/** A pull request read by its ID. */
function pullFrom(node: PullNode): NeighbourPull {
  // What a branch's page gives of it too, and no more, so the same one reads the same either way.
  const { __typename: _, state, mergeCommit, inStack, ...pr } = node;
  return {
    id: node.id,
    number: node.number,
    pull:
      state === 'OPEN'
        ? { kind: 'open', pr }
        : state === 'MERGED'
          ? {
              kind: 'merged',
              pr: { ...mergedFields(pr), mergeCommit },
              commits: pr.commits.totalCount,
            }
          : { kind: 'closed' },
    inStack: (inStack?.stack?.entries.nodes ?? []).flatMap((entry) => {
      const other = entry?.pullRequest;
      return other?.state === 'OPEN' && other.id !== node.id
        ? [{ id: other.id, number: other.number }]
        : [];
    }),
  };
}

/**
 * Who holds each of the commits whose node IDs are `ids`, by ID, after the page `after` ends,
 * {@link COMMITS_A_STEP} a request, all at once. What GitHub gives no answer of, or only part, is
 * asked for once more, fewer at a time, and is `unread` if that gives none either.
 */
export async function commitHolders(
  client: GithubClient,
  repo: RepoRef,
  ids: readonly string[],
  after?: string,
): Promise<{ readonly pages: ReadonlyMap<string, HoldersPage>; readonly cost: number }> {
  const pages = new Map<string, HoldersPage>();
  let cost = 0;
  const read = async (asked: readonly string[]) => {
    const got = await holdersOf(client, repo, asked, after);
    cost += got.cost;
    for (const [id, page] of got.pages) pages.set(id, page);
  };
  await Promise.all(chunks(ids, COMMITS_A_STEP).map(read));
  const left = ids.filter((id) => pages.get(id)?.unread !== false);
  await Promise.all(chunks(left, COMMITS_A_RETRY).map(read));
  for (const id of left) {
    if (!pages.has(id)) pages.set(id, { holders: [], next: undefined, unread: true });
  }
  return { pages, cost };
}

/** One request of {@link commitHolders}: only what GitHub answered, and nothing when it gave an error. */
async function holdersOf(
  client: GithubClient,
  repo: RepoRef,
  ids: readonly string[],
  after: string | undefined,
): Promise<{ pages: Map<string, HoldersPage>; cost: number }> {
  const pages = new Map<string, HoldersPage>();
  let data;
  try {
    const variables = { owner: repo.owner, name: repo.name, ids: [...ids], after: after ?? null };
    // One commit GitHub gives nothing of is unread alone.
    ({ data } = await client.graphqlWithErrors(CommitHoldersDocument, variables, 1));
  } catch (error) {
    if (!(error instanceof GithubError) || (error.stopsTheRead() && !timedOut(error))) throw error;
    return { pages, cost: 1 };
  }
  const repository = data.repository?.id;
  if (repository === undefined) throw notFound(`repository ${repo.toString()}`);
  for (const node of data.nodes ?? []) {
    if (node === null || !('associatedPullRequests' in node)) continue;
    const nodes = node.associatedPullRequests?.nodes;
    const { hasNextPage, endCursor } = node.associatedPullRequests?.pageInfo ?? {
      hasNextPage: false,
      endCursor: null,
    };
    pages.set(node.id, {
      holders: (nodes ?? []).flatMap((holder): CommitHolder[] => {
        if (holder === null || holder.repository.id !== repository) return [];
        if (holder.state === 'CLOSED') return [];
        const { id, number, headRefOid, mergeCommit, baseRefName, headRef } = holder;
        const fromFork = holder.isCrossRepository;
        return [
          {
            id,
            number,
            state: holder.state === 'OPEN' ? 'open' : 'merged',
            head: headRefOid,
            mergedAs: mergeCommit?.oid,
            base: baseRefName,
            branch: fromFork ? undefined : headRef?.name,
            fromFork,
          },
        ];
      }),
      next: hasNextPage ? (endCursor ?? undefined) : undefined,
      // There are more, but no way to them.
      unread: nodes == null || nodes.includes(null) || (hasNextPage && endCursor === null),
    });
  }
  return { pages, cost: data.rateLimit?.cost ?? 1 };
}

/** Whether no answer came in time, as when GitHub is asked about many commits at once. */
function timedOut({ detail }: GithubError): boolean {
  return detail.kind === 'network' && detail.failure === 'lost';
}

/**
 * Every commit of the pull requests whose node IDs are `ids`, by ID, {@link PULL_COMMITS_A_STEP} a
 * request, all at once: without one GitHub gives nothing of.
 */
export async function pullCommits(
  client: GithubClient,
  ids: readonly string[],
): Promise<{ readonly pulls: ReadonlyMap<string, PullCommitList>; readonly cost: number }> {
  const pulls = new Map<string, PullCommitList>();
  let cost = 0;
  const read = async (asked: readonly string[]) => {
    const { data } = await client.graphqlWithErrors(PullCommitsDocument, { ids: [...asked] }, 1);
    cost += data.rateLimit?.cost ?? 1;
    for (const node of data.nodes ?? []) {
      if (node === null || !('oldest' in node)) continue;
      const commits = new Map<string, PullCommit>();
      for (const each of [...(node.oldest.nodes ?? []), ...(node.latest.nodes ?? [])]) {
        if (each) commits.set(each.commit.oid, each.commit);
      }
      const whole = commits.size === node.oldest.totalCount;
      pulls.set(node.id, { head: node.headRefOid, commits: [...commits.values()], whole });
    }
  };
  await Promise.all(chunks(ids, PULL_COMMITS_A_STEP).map(read));
  return { pulls, cost };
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
