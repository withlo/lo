/**
 * Reads the open pull requests around the ones Lo shows (`docs/design.md`, "Finding stacks"), a step
 * at a time out from them, by what links layers: a branch one targets and another comes from, a
 * GitHub stack, and commits they share. Everything a step found is asked about in the next, all of it
 * at once, so a stack takes as many steps as it's deep at most, and a pull request in none takes one.
 *
 * A stack is read whole: the layers below each pull request Lo shows, and all that's on it. What sits
 * beside it, on the same lower layers, is followed up to a point, since a branch such as `develop`
 * that nothing protects may hold hundreds.
 */

import {
  branchesToCheck,
  checkTrunks,
  headInBase,
  MAX_BRANCH_LOOKUPS,
  MAX_OPEN_PULL_REQUESTS,
  noTrunkRules,
  readTrunkRules,
  stackNeighbours,
  type BranchAsk,
  type BranchPage,
  type GithubClient,
  type MergedPullRequest,
  type Neighbour,
  type NeighbourPull,
  type Neighbours,
  type NeighboursAsk,
  type NeighbourStep,
  type OpenPullRequest,
  type OpenPullRequestList,
  type RepoRef,
  type StackSeed,
  type TrunkRuleList,
} from '@lo/github';

import { lookUpMerged, stackPullRequests, trunksOf } from './github.ts';
import { findStacks, stackOf } from './stacks.ts';
import { isTrunk, trunksAmong } from './trunks.ts';

/** How many pull requests beside the stacks of those Lo shows are followed further. */
const MAX_BESIDE = 30;
/** How many pull requests are found before those beside the stacks are read no further than a page. */
const MAX_PAGED = 100;

/** What the next step asks GitHub, and the pull requests it leaves out something around. */
interface Asks {
  readonly ids: Set<string>;
  readonly branches: Map<string, BranchAsk>;
  readonly leftOut: Set<number>;
}

/** A pull request's links by its branches: its own, unless it's a fork's, and its base. */
interface Branches {
  readonly number: number;
  readonly head: string | undefined;
  readonly base: string | undefined;
}

/** What the steps so far found around the seeds. */
interface Found {
  readonly list: OpenPullRequestList;
  readonly trunk: (branch: string) => boolean;
  /** The seeds that aren't open, and the merged pull requests on another's branch, by their branches. */
  readonly landed: readonly Branches[];
  /** The pull requests found but not read yet, each with those that led to it. */
  readonly unread: ReadonlyMap<string, { readonly pull: Neighbour; readonly from: Set<number> }>;
  /** Those that led to one GitHub gave nothing of when asked about it. */
  readonly missing: ReadonlySet<number>;
  /** The open ones linked straight to a seed that isn't open. */
  readonly onSeeds: ReadonlySet<number>;
}

/**
 * The open pull requests around `ask`'s seeds, newest first, with the merged ones finding their
 * stacks needs, and the repository's rulesets when `ask` says to read them.
 */
export async function readNeighbours(
  client: GithubClient,
  repo: RepoRef,
  ask: NeighboursAsk,
): Promise<Neighbours> {
  const walk = new Walk(ask);
  let rules = ask.rules ?? noTrunkRules();
  const first = walk.first(rules);
  const [step, read] = await Promise.all([
    stackNeighbours(client, repo, [...first.ids], [...first.branches.values()]),
    ask.readRules ? readTrunkRules(client, repo, ask.rules) : undefined,
  ]);
  walk.take(step);
  if (read) rules = read;
  let checked = read?.unavailable === undefined;
  let room = MAX_BRANCH_LOOKUPS;
  for (;;) {
    const { list, asks } = walk.next(rules);
    if (asks.ids.size > 0 || asks.branches.size > 0) {
      walk.take(await stackNeighbours(client, repo, [...asks.ids], [...asks.branches.values()]));
      continue;
    }
    if (!list.mergedTruncated) {
      const known = ask.carry ? ask.known : undefined;
      const { length } = list.merged;
      room -= await lookUpMerged(client, repo, list, known, rules, ask.now, room);
      walk.lookedUp(list);
      // A merged layer leads further down, and to what else is on its branch.
      if (list.merged.length > length) continue;
    }
    if (!checked) {
      checked = true;
      const more = await checkTrunks(client, repo, rules, branchesToCheck(list));
      const found = more.rulesets.length > rules.rulesets.length;
      rules = more;
      if (found) continue;
    }
    return { list, rules: read && rules };
  }
}

/** The steps out from the seeds, and what they found. */
class Walk {
  readonly #seeds: readonly StackSeed[];
  readonly #known: OpenPullRequestList | undefined;
  #defaultBranch: string | undefined;
  /** Every node ID and page asked for. */
  readonly #asked = new Set<string>();
  /** The pull requests read by their IDs. */
  readonly #pulls = new Map<string, NeighbourPull>();
  /** Every open pull request found, by number, as last read. */
  readonly #open = new Map<number, OpenPullRequest>();
  /** The pages read of each branch's pull requests, by {@link sideKey}. */
  readonly #pages = new Map<string, BranchPage[]>();
  /** Those beside the stacks that are followed further. */
  readonly #beside = new Set<number>();
  /** The merged pull requests looked up by their branches, and what was looked up. */
  #merged: readonly MergedPullRequest[] = [];
  #lookups: OpenPullRequestList['lookups'] = [];
  #mergedTruncated = false;

  constructor({ seeds, known }: NeighboursAsk) {
    this.#seeds = seeds;
    this.#known = known;
    this.#defaultBranch = known?.defaultBranch ?? seeds[0]?.defaultBranch;
  }

  /** What the first step asks: about the seeds, and what was around them when last read. */
  first(rules: TrunkRuleList): Asks {
    const asks = nothingAsked();
    const known = this.#known;
    const trunk = trunkIn(known ?? { ...EMPTY, defaultBranch: this.#defaultBranch }, rules);
    for (const seed of this.#seeds) {
      asks.ids.add(seed.id);
      this.#askBranches(asks, seed, trunk, true);
    }
    if (known) {
      const { line, tree } = placed(known, rules, this.#seeds, new Set());
      const inTree = known.pullRequests.filter(({ number }) => tree.has(number));
      this.#follow(asks, inTree, line, trunk);
    }
    this.#note(asks);
    return asks;
  }

  /** Takes in what a step read. */
  take(step: NeighbourStep): void {
    this.#defaultBranch = step.defaultBranch;
    for (const read of step.pulls) {
      this.#pulls.set(read.id, read);
      if (read.pull.kind === 'open') this.#open.set(read.pull.pr.number, read.pull.pr);
    }
    for (const page of step.branches) {
      const key = sideKey(page.ask);
      this.#pages.set(key, [...(this.#pages.get(key) ?? []), page]);
      for (const pr of page.pullRequests) {
        // Read by its ID, it's as it was then, open or not.
        if (!this.#pulls.has(pr.id)) this.#open.set(pr.number, pr);
      }
    }
  }

  /** Takes in the merged pull requests `list` has once they're looked up. */
  lookedUp(list: OpenPullRequestList): void {
    this.#merged = list.merged;
    this.#lookups = list.lookups;
    this.#mergedTruncated = list.mergedTruncated;
  }

  /** What's around the seeds as far as it's read, and what to ask next: nothing once it's whole. */
  next(rules: TrunkRuleList): { readonly list: OpenPullRequestList; readonly asks: Asks } {
    const { list, trunk, landed, unread, missing, onSeeds } = this.#found(rules);
    const asks = nothingAsked();
    for (const number of missing) asks.leftOut.add(number);
    if (list.pullRequests.length > MAX_OPEN_PULL_REQUESTS) {
      const isSeed = (pr: OpenPullRequest) => list.around.includes(pr.number);
      const others = list.pullRequests.filter((pr) => !isSeed(pr));
      list.pullRequests = [...list.pullRequests.filter(isSeed), ...others]
        .slice(0, MAX_OPEN_PULL_REQUESTS)
        .toSorted(byCreation);
      list.truncated = true;
      return { list, asks };
    }
    const { line, up } = placed(list, rules, this.#seeds, onSeeds);
    const found = new Set(
      [...list.pullRequests, ...[...unread.values()].map(({ pull }) => pull)].map(
        ({ number }) => number,
      ),
    );
    for (const number of this.#beside) if (!found.has(number)) this.#beside.delete(number);
    const few = list.pullRequests.length < MAX_PAGED;
    for (const branches of landed) this.#askBranches(asks, branches, trunk, few);
    this.#follow(asks, list.pullRequests, line, trunk, up);
    for (const [id, { pull, from }] of unread) {
      const near = [...from].some((number) => line.has(number) || !this.#open.has(number));
      if (near || this.#mayFollow(pull.number, line)) asks.ids.add(id);
      else for (const number of from) asks.leftOut.add(number);
    }
    this.#note(asks);
    list.leftOut = [...asks.leftOut].toSorted((a, b) => a - b);
    return { list, asks };
  }

  /**
   * Asks about each of `pulls`: all of those in `line`, the stacks of the ones Lo shows, and the first
   * few of the rest. Every page of what's on those in `up` is read, and of the others while few are
   * found.
   */
  #follow(
    asks: Asks,
    pulls: readonly OpenPullRequest[],
    line: ReadonlySet<number>,
    trunk: (branch: string) => boolean,
    up: ReadonlySet<number> = new Set(),
  ): void {
    const few = pulls.length < MAX_PAGED;
    for (const pr of pulls) {
      if (!line.has(pr.number) && !this.#mayFollow(pr.number, line)) {
        asks.leftOut.add(pr.number);
        continue;
      }
      if (!this.#asked.has(pr.id)) asks.ids.add(pr.id);
      this.#askBranches(asks, branchesOf(pr), trunk, few || up.has(pr.number));
    }
  }

  /** Whether pull request `number`, beside the stacks, is one of the first few that are followed. */
  #mayFollow(number: number, line: ReadonlySet<number>): boolean {
    if (this.#beside.has(number)) return true;
    const followed = [...this.#beside].filter((each) => !line.has(each));
    if (followed.length >= MAX_BESIDE) return false;
    this.#beside.add(number);
    return true;
  }

  /**
   * Asks for the pull requests onto a pull request's own branch, and from its base, a page more of
   * each while there's one, if `paged`. No pull request is a layer on a trunk, or under one.
   */
  #askBranches(
    asks: Asks,
    { number, head, base }: Branches,
    trunk: (branch: string) => boolean,
    paged: boolean,
  ): void {
    const sides: BranchAsk[] = [];
    if (base !== undefined) sides.push({ side: 'from', branch: base });
    if (head !== undefined) sides.push({ side: 'onto', branch: head });
    for (const side of sides) {
      if (trunk(side.branch)) continue;
      const pages = this.#pages.get(sideKey(side));
      const after = pages?.at(-1)?.next;
      if (pages && after === undefined) continue;
      if (pages && !paged) {
        asks.leftOut.add(number);
        continue;
      }
      const ask = { ...side, after };
      if (!this.#asked.has(pageKey(ask))) asks.branches.set(pageKey(ask), ask);
    }
  }

  #note({ ids, branches }: Asks): void {
    for (const key of [...ids, ...branches.keys()]) this.#asked.add(key);
  }

  /** Follows every link from the seeds as far as it's read. */
  #found(rules: TrunkRuleList): Found {
    const read = [...this.#pulls.values()].flatMap(({ pull }) =>
      pull.kind === 'merged' ? [pull.pr] : [],
    );
    const everything = {
      ...EMPTY,
      defaultBranch: this.#defaultBranch,
      pullRequests: [...this.#open.values()],
      merged: [...read, ...this.#merged],
    };
    const trunk = trunkIn(everything, rules);
    const open = new Map<number, OpenPullRequest>();
    const merged = new Map<number, MergedPullRequest>();
    const landed: Branches[] = [];
    const unread = new Map<string, { pull: Neighbour; from: Set<number> }>();
    const missing = new Set<number>();
    const onSeeds = new Set<number>();
    /** What's left to follow links from: a pull request's branches, and what it leads to. */
    const pending: (Branches & { id: string | undefined; seed: boolean })[] = [];

    const visitOpen = (pr: OpenPullRequest) => {
      if (open.has(pr.number)) return;
      open.set(pr.number, pr);
      pending.push({ ...branchesOf(pr), id: pr.id, seed: false });
    };
    const visitMerged = (pr: MergedPullRequest, id?: string, seed = false) => {
      if (merged.has(pr.number)) return;
      merged.set(pr.number, pr);
      // What else sat on one that merged into a trunk is a stack of its own there.
      if (!seed && trunk(pr.baseRefName)) return;
      const branches = branchesOf(pr);
      landed.push(branches);
      pending.push({ ...branches, id, seed });
    };

    for (const { id, number, head, base } of this.#seeds) {
      const pull = this.#pulls.get(id)?.pull;
      if (pull?.kind === 'open') visitOpen(pull.pr);
      else if (pull?.kind === 'merged') visitMerged(pull.pr, id, true);
      else {
        // Closed, or GitHub no longer shows it: what's on it still is.
        landed.push({ number, head, base });
        pending.push({ head, base, number, id, seed: true });
      }
    }
    for (let from = pending.pop(); from !== undefined; from = pending.pop()) {
      const { number, head, base, id, seed } = from;
      const near: OpenPullRequest[] = [];
      if (head !== undefined && !trunk(head)) near.push(...this.#side('onto', head));
      if (base !== undefined && !trunk(base)) {
        near.push(...this.#side('from', base).filter((pr) => !pr.isCrossRepository));
        for (const pr of this.#merged) {
          if (pr.headRefName === base && !pr.isCrossRepository) visitMerged(pr);
        }
      }
      const pull = id === undefined ? undefined : this.#pulls.get(id);
      for (const other of pull?.leadsTo ?? []) {
        const known = this.#pulls.get(other.id)?.pull;
        if (known?.kind === 'open') near.push(known.pr);
        else if (known?.kind === 'merged') {
          if (isBeside(known.pr, pull)) visitMerged(known.pr, other.id);
        } else if (known === undefined && this.#asked.has(other.id)) missing.add(number);
        else if (known === undefined) {
          const found = unread.get(other.id) ?? { pull: other, from: new Set() };
          found.from.add(number);
          unread.set(other.id, found);
        }
      }
      for (const pr of near) {
        if (seed) onSeeds.add(pr.number);
        visitOpen(this.#open.get(pr.number) ?? pr);
      }
    }
    const looked = this.#merged.filter((pr) => !merged.has(pr.number));
    return {
      list: {
        around: this.#seeds.map(({ number }) => number),
        pullRequests: [...open.values()].toSorted(byCreation),
        truncated: false,
        leftOut: [],
        defaultBranch: this.#defaultBranch,
        merged: [...merged.values(), ...looked].toSorted(byCreation),
        lookups: [...this.#lookups],
        mergedTruncated: this.#mergedTruncated,
      },
      trunk,
      landed,
      unread,
      missing,
      onSeeds,
    };
  }

  /** The open pull requests read so far onto `branch`, or from it. */
  #side(side: BranchAsk['side'], branch: string): OpenPullRequest[] {
    const pages = this.#pages.get(sideKey({ side, branch })) ?? [];
    return pages.flatMap(({ pullRequests }) =>
      pullRequests.filter((pr) => {
        const read = this.#pulls.get(pr.id);
        return read === undefined || read.pull.kind === 'open';
      }),
    );
  }
}

/** A list of nothing. */
const EMPTY: OpenPullRequestList = {
  around: [],
  pullRequests: [],
  truncated: false,
  leftOut: [],
  defaultBranch: undefined,
  merged: [],
  lookups: [],
  mergedTruncated: false,
};

function nothingAsked(): Asks {
  return { ids: new Set(), branches: new Map(), leftOut: new Set() };
}

function sideKey({ side, branch }: Pick<BranchAsk, 'side' | 'branch'>): string {
  return `${side} ${branch}`;
}

function pageKey({ side, branch, after = '' }: BranchAsk): string {
  return `${side} ${branch} ${after}`;
}

/** Newest first, as GitHub lists them. */
function byCreation(a: OpenPullRequest | MergedPullRequest, b: typeof a): number {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.number - a.number;
}

function branchesOf(pr: OpenPullRequest | MergedPullRequest): Branches {
  return {
    number: pr.number,
    head: pr.isCrossRepository ? undefined : pr.headRefName,
    base: pr.baseRefName,
  };
}

/** Which branches are trunks, as `list`'s pull requests and `rules` say. */
function trunkIn(list: OpenPullRequestList, rules: TrunkRuleList): (branch: string) => boolean {
  const trunks = trunksOf(list, rules);
  const known = new Map<string, boolean>();
  return (branch) => {
    const is = known.get(branch) ?? isTrunk(trunks, branch);
    known.set(branch, is);
    return is;
  };
}

/**
 * Whether `merged` was a layer beside `pull`: it merged into its branch, is in its GitHub stack, or
 * holds a commit of `pull`'s that never landed as it was. One merged as it was is history to those
 * above it, as any commit of their base branch is. GitHub also names a merged pull request for the
 * commits a rebase made of its own.
 */
function isBeside(merged: MergedPullRequest, pull: NeighbourPull | undefined): boolean {
  if (pull === undefined || pull.pull.kind === 'closed') return true;
  const { pr } = pull.pull;
  if (merged.baseRefName === branchesOf(pr).head) return true;
  const stack = merged.stackEntry?.stack?.number;
  if (stack !== undefined && stack === pr.stackEntry?.stack?.number) return true;
  if (headInBase(merged.headRefOid, merged.mergeCommit)) return false;
  const own = new Set((merged.commits.nodes ?? []).map((node) => node?.commit.oid));
  return (pr.commits.nodes ?? []).some((node) => own.has(node?.commit.oid));
}

/**
 * Where `list`'s pull requests sit around the seeds, or the open ones `onSeeds` of a seed that isn't
 * open: `up` are those and all that's on them, `line` those and what they sit on, and `tree` every
 * layer of their stacks.
 */
function placed(
  list: OpenPullRequestList,
  rules: TrunkRuleList,
  seeds: readonly StackSeed[],
  onSeeds: ReadonlySet<number>,
): { up: Set<number>; line: Set<number>; tree: Set<number> } {
  const prs = stackPullRequests(list);
  const stacks = findStacks(prs, trunksAmong(trunksOf(list, rules), prs));
  const { layers } = stacks;
  const [up, line, tree] = [new Set<number>(), new Set<number>(), new Set<number>()];
  const from = [...seeds.map(({ number }) => number), ...onSeeds];
  const above = from.filter((number) => layers[number] !== undefined);
  for (const number of above) {
    for (const each of stackOf(stacks, number)?.layers ?? []) tree.add(each);
    let below = layers[number]?.parent;
    while (below?.kind === 'pr' && !line.has(below.number)) {
      line.add(below.number);
      below = layers[below.number]?.parent;
    }
  }
  for (let number = above.pop(); number !== undefined; number = above.pop()) {
    if (up.has(number)) continue;
    up.add(number);
    line.add(number);
    above.push(...(layers[number]?.children ?? []));
  }
  return { up, line, tree };
}
