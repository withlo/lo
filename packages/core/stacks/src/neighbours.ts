/**
 * Reads the open pull requests around the ones Lo shows (`docs/design.md`, "Finding stacks"), a step
 * at a time out from them, by what links layers: a branch one targets and another comes from, a
 * GitHub stack, and commits they share. Everything a step found is asked about in the next, all of it
 * at once, so a stack takes as many steps as it's deep at most, and a pull request in none takes one.
 *
 * The stack on screen is found first. Who else holds a pull request's commits takes GitHub longest,
 * so nothing waits for that: it's asked beside the steps, for the pull request on screen before any
 * other, and for all that a merge may take in full. What GitHub doesn't answer is said to be unknown,
 * never that nobody holds them.
 *
 * A stack is read whole: the layers below each pull request Lo shows, and all that's on it. What sits
 * beside it, on the same lower layers, is followed up to a point, since a branch such as `develop`
 * that nothing protects may hold hundreds.
 *
 * What was read is kept for the next read, which asks GitHub what changed in the repository since,
 * free while nothing did, and reads only that again. GitHub's lists don't say everything, so while
 * someone can see the stack on screen, it's read whole again every ten minutes.
 *
 * A repository's stacks may take only so many of GitHub's points. Once they're gone, what the pull
 * request on screen needs itself is still asked, and all else is said to be unknown.
 */

import {
  BRANCHES_A_STEP,
  BRANCHES_A_REQUEST,
  branchesToCheck,
  checkTrunks,
  commitHolders,
  COMMITS_A_STEP,
  headInBase,
  isAround,
  isBehind,
  MAX_BRANCH_LOOKUPS,
  MAX_BRANCHES_CHECKED,
  MAX_OPEN_PULL_REQUESTS,
  noTrunkRules,
  PULL_COMMITS_A_STEP,
  PULL_COMMITS_LISTED,
  pullCommits,
  PULLS_A_STEP,
  readTrunkRules,
  repoChanges,
  stackNeighbours,
  type BranchAsk,
  type ChangedPull,
  type ChangesMark,
  type CommitHolder,
  type GithubClient,
  type HoldersPage,
  type MergedPullRequest,
  type Neighbour,
  type NeighbourPull,
  type Neighbours,
  type NeighboursAsk,
  type NeighbourStep,
  type OpenPullRequest,
  type OpenPullRequestList,
  type PullCommit,
  type PullCommitList,
  type RepoChanges,
  type RepoRef,
  type StackSeed,
  type TrunkRuleList,
} from '@lo/github';

import { lookUpMerged, stackPullRequests, trunksOf } from './github.ts';
import { findStacks, stackOf, type Stacks } from './stacks.ts';
import { isTrunk, trunksAmong } from './trunks.ts';

/** How many pull requests beside the stacks of those Lo shows are followed further. */
const MAX_BESIDE = 30;
/** How many pull requests are found before those beside the stacks are read no further than a page. */
const MAX_PAGED = 100;
/** How many commits Lo knows the holders of before it asks only about those a merge may take. */
const MAX_COMMITS = 200;
/** How many of the points a read may take are left for the stack on screen. */
const FOR_THE_FRONT = 100;
/**
 * How old what's known of the stack on screen may get before it's read whole again, in milliseconds:
 * asked about every two minutes, it's ten minutes old at most.
 */
const WHOLE_AFTER = 9 * 60_000;
/** How many of its layers are read again then, the nearest, and how many of the commits a merge takes. */
const WHOLE_LAYERS = 50;
const WHOLE_COMMITS = 100;

/** What to ask GitHub, each with the numbers of the pull requests it's asked for. */
type Asks<T> = Map<string, { readonly what: T; readonly of: Set<number> }>;

/** Commits to ask GitHub the holders of, from the page `after` ends. */
interface CommitAsk extends PullCommit {
  readonly after: string | undefined;
}

/** A pull request to ask every commit of, at the head Lo knows. */
type PullAt = Pick<OpenPullRequest, 'id' | 'number' | 'headRefOid'>;

/** What one step asks: pull requests by node ID, and the first pages of branches and the next ones. */
interface StepAsks {
  readonly ids: Asks<string>;
  readonly branches: Asks<BranchAsk>;
  readonly pages: Asks<BranchAsk>;
}

/** All there is to ask: with the steps, who holds some commits, and every commit of some pull requests. */
interface Todo extends StepAsks {
  readonly holders: Asks<CommitAsk>;
  readonly commits: Asks<PullAt>;
}

/** How many links the nearest of some pull requests is from the one on screen, which is 0. */
type Near = (numbers: Iterable<number>) => number;

/** What's known, and what to ask next, of the stack on screen before the rest: nothing once it's whole. */
interface Next {
  readonly list: OpenPullRequestList;
  readonly front: Todo;
  readonly rest: Todo;
  readonly near: Near;
  /** Which pull requests are looked at for the sake of others that merged, these among them. */
  readonly leading: (numbers: Iterable<number>) => Set<number>;
  /** Whether any of some pull requests is in the stack on screen, or led to for one that is. */
  readonly inFront: (numbers: Iterable<number>) => boolean;
  /** Whether some of what the stack on screen's merge takes is still being asked about. */
  readonly frontReading: boolean;
  /** The stack on screen as far as it's known, to tell when more of it is. */
  readonly shown: string | undefined;
  /** {@link Found.landed}. */
  readonly landed: readonly Branches[];
}

/** A pull request's links by its branches: its own, unless it's a fork's, and its base. */
interface Branches {
  readonly number: number;
  readonly head: string | undefined;
  readonly base: string | undefined;
}

/** Who holds a commit, by node ID, as far as it's read. */
interface Held {
  readonly holders: Map<string, CommitHolder>;
  readonly next: string | undefined;
  readonly unread: boolean;
}

/** A side of a branch as far as it's read: what its next page comes after, and whether GitHub left one out. */
interface Side {
  readonly after: string | undefined;
  readonly unread: boolean;
}

/** Every commit of a pull request at `head`: `whole` unless GitHub gave only some. */
interface AllCommits {
  readonly head: string;
  readonly commits: readonly PullCommit[];
  readonly whole: boolean;
}

/** What the steps so far found around the seeds. */
interface Found {
  readonly list: OpenPullRequestList;
  readonly trunk: (branch: string) => boolean;
  /**
   * The branches to ask about besides the open pull requests': those of the seeds that aren't open,
   * of the merged pull requests on another's branch, and that merged into one's own.
   */
  readonly landed: readonly Branches[];
  /** The merged pull requests read by their IDs. */
  readonly merged: readonly MergedPullRequest[];
  /** The pull requests found but not read yet, each with those that led to it. */
  readonly unread: ReadonlyMap<string, { readonly pull: Neighbour; readonly from: Set<number> }>;
  /** Those that led to one GitHub gave nothing of when asked about it. */
  readonly missing: ReadonlySet<number>;
  /**
   * The merged ones that may have been layers beside those that led to them: only commits GitHub
   * hasn't listed of them yet say so.
   */
  readonly unsure: ReadonlyMap<string, { readonly pull: PullAt; readonly from: Set<number> }>;
  /** Those that led to each merged one, open or merged. */
  readonly leads: ReadonlyMap<number, ReadonlySet<number>>;
  /** The open ones linked straight to a seed that isn't open, by the seed's number. */
  readonly onSeeds: ReadonlyMap<number, ReadonlySet<number>>;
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
  let rules = ask.rules ?? noTrunkRules();
  /** Has `request` paid for, which takes about `points`. */
  const paying = async <T extends { readonly cost: number }>(
    points: number,
    request: Promise<T>,
  ): Promise<T> => {
    const took = ask.pay(points);
    const answer = await request;
    took(answer.cost);
    return answer;
  };
  /**
   * What there are points for of a step's asks, or nothing. All but the stack on screen leaves it
   * {@link FOR_THE_FRONT}.
   */
  const fitting = ({ ids, branches, pages }: StepAsks, next: Next) => {
    const asks = {
      ids: within(ids, ask.room(), PULLS_A_STEP, next),
      branches: within(branches, ask.room(), BRANCHES_A_STEP, next),
    };
    const all = { ...asks, pages: within(pages, ask.room() - firstPoints(asks), 1, next) };
    return isNothing(all) ? undefined : all;
  };
  const step = (asks: StepAsks): Promise<NeighbourStep> => {
    const branches = [...asks.branches.values(), ...asks.pages.values()].map(({ what }) => what);
    const points = firstPoints(asks) + asks.pages.size;
    return paying(points, stackNeighbours(client, repo, [...asks.ids.keys()], branches));
  };

  const kept = ask.kept instanceof Walk ? ask.kept : undefined;
  /** Whether the last read has the stack on screen, which stands until all of it is known again. */
  const stands = kept !== undefined && ask.front !== undefined && isAround(kept.list, ask.front);
  let walk = kept ? Walk.from(kept, ask) : new Walk(ask, ask.known);
  if (kept && ask.seen && ask.room() > FOR_THE_FRONT) walk.readWhole(rules);
  const start = walk.next(rules);
  const began = fitting(start.front, start);
  if (ask.readRules) ask.pay(1);
  const [changes, read, first] = await Promise.all([
    repoChanges(client, repo, kept?.mark, ask.now),
    ask.readRules ? readTrunkRules(client, repo, ask.rules) : undefined,
    began && step(began),
  ]);
  if (read) rules = read;
  // More changed than GitHub's list says: it's read again as after a restart.
  if (kept && changes.pulls === undefined) walk = new Walk(ask, kept.list);
  if (began && first) walk.take(began, first);
  const unchecked = walk.changed(changes, kept !== undefined && ask.afresh);
  if (unchecked.length > 0) {
    const ids = unchecked.map(({ id }) => id);
    const points = Math.ceil(ids.length / PULL_COMMITS_A_STEP);
    const { pulls } = await paying(points, pullCommits(client, ids));
    walk.checked(unchecked, pulls);
  }

  /** What's asked beside the steps, and what went wrong with it. */
  const pending = new Set<Promise<void>>();
  let answered = 0;
  let failure: { readonly error: unknown } | undefined;
  const beside = (request: Promise<void>) => {
    const done = request
      .catch((error: unknown) => {
        failure ??= { error };
      })
      .finally(() => {
        answered += 1;
        pending.delete(done);
      });
    pending.add(done);
  };
  /** Asks what there are points for of what goes beside the steps, as {@link fitting} does. */
  const askBeside = (todo: Todo, next: Next) => {
    const commits = within(todo.commits, ask.room(), PULL_COMMITS_A_STEP, next);
    if (commits.size > 0) {
      walk.waitsFor(commits.keys());
      const asked = [...commits.values()].map(({ what }) => what);
      const points = Math.ceil(asked.length / PULL_COMMITS_A_STEP);
      const ids = asked.map(({ id }) => id);
      beside(
        paying(points, pullCommits(client, ids)).then(({ pulls }) =>
          walk.takeCommits(asked, pulls),
        ),
      );
    }
    const holders = within(todo.holders, ask.room(), COMMITS_A_STEP, next);
    walk.waitsFor(holders.keys());
    const asks = [...holders.values()].map(({ what }) => what);
    for (const [after, asked] of Map.groupBy(asks, (each) => each.after)) {
      const points = Math.ceil(asked.length / COMMITS_A_STEP);
      const ids = asked.map(({ id }) => id);
      beside(
        paying(points, commitHolders(client, repo, ids, after)).then(({ pages }) =>
          walk.takeHolders(asked, pages),
        ),
      );
    }
  };

  let lookups = MAX_BRANCH_LOOKUPS;
  let checks = MAX_BRANCHES_CHECKED;
  let ruled = read !== undefined;
  // One tried again is checked again too.
  if (read) walk.checkedBranches.clear();
  let told = walk.told;
  for (;;) {
    if (failure) throw failure.error;
    const next = walk.next(rules);
    const asOf = answered;
    const { list } = next;
    const more = fitting(next.front, next);
    const stepped = more && step(more);
    askBeside(next.front, next);
    if (more && stepped) {
      walk.take(more, await stepped);
      continue;
    }
    const rest = fitting(next.rest, next);
    if (!list.mergedTruncated) {
      const { length } = list.merged;
      // Those under the stack on screen first, and the others' once it's known which branches no open
      // pull request comes from.
      const inFront = ({ number }: OpenPullRequest) => next.inFront([number]);
      const under = rest ? { ...list, pullRequests: list.pullRequests.filter(inFront) } : list;
      const took = ask.pay(1);
      const looked = await lookUpMerged(client, repo, under, walk.carried, rules, ask.now, lookups);
      took(Math.ceil(looked / BRANCHES_A_REQUEST));
      lookups -= looked;
      list.mergedTruncated = under.mergedTruncated;
      walk.lookedUp(list);
      // A merged layer leads further down, and to what else is on its branch.
      if (list.merged.length > length) continue;
    }
    const branches = rules.unavailable === undefined ? [] : walk.unchecked(branchesToCheck(list));
    if (branches.length > 0 && checks > 0) {
      const asked = branches.slice(0, checks);
      checks -= asked.length;
      const { rules: found, checked } = await checkTrunks(client, repo, rules, asked);
      walk.checkedTrunks(checked, asked[checked.length]);
      // One that failed is checked again by the next read.
      if (checked.length < asked.length) checks = 0;
      if (found.rulesets.length > rules.rulesets.length) {
        rules = found;
        ruled = true;
        continue;
      }
    }
    if (!next.frontReading && rest === undefined) askBeside(next.rest, next);
    if (rest !== undefined || pending.size > 0) {
      // The stack on screen is as good as known, while the rest is still to come.
      if (next.shown !== undefined && next.shown !== told && !(stands && next.frontReading)) {
        told = next.shown;
        ask.part?.(walk.soFar(next), rules);
      }
      if (rest) walk.take(rest, await step(rest));
      else await Promise.race(pending);
      continue;
    }
    // Some of it came in while the merged ones were looked up.
    if (answered !== asOf) continue;
    const short = walk.finish(next);
    return { list, rules: ruled ? rules : undefined, kept: walk, short };
  }
}

/** The steps out from the seeds, and what they found: what one read keeps for the next. */
class Walk {
  readonly #seeds: readonly StackSeed[];
  readonly #front: StackSeed | undefined;
  /** What was around the seeds when last read, before Lo kept what it found: asked about at once. */
  readonly #expected: readonly OpenPullRequest[];
  /** Those of them in the stack on screen. */
  readonly #expectedFront: ReadonlySet<number>;
  #defaultBranch: string | undefined;
  #mark: ChangesMark | undefined;
  /** The pull requests read by their IDs, and how often GitHub gave nothing of one asked for. */
  readonly #pulls = new Map<string, NeighbourPull>();
  /** Those of them this walk read. */
  readonly #given = new Set<string>();
  readonly #missed = new Map<string, number>();
  /** Those that changed since they were read, to read again. */
  readonly #again = new Map<string, number>();
  /** Every open pull request found, by number, as last read. */
  readonly #open = new Map<number, OpenPullRequest>();
  /** Each side of a branch asked about, by {@link sideKey}. */
  readonly #sides = new Map<string, Side>();
  /** Who holds each commit asked about, by SHA. */
  readonly #holders = new Map<string, Held>();
  /** When each pull request found, and what's around it, was last read whole, by number. */
  readonly #whole = new Map<number, number>();
  /**
   * What's read again though nothing says it changed: the commits whose holders are asked for, by SHA,
   * and the numbers of those on each side of a branch, by node ID, that it may no longer have.
   */
  readonly #rereads = {
    holders: new Set<string>(),
    sides: new Map<string, Map<string, number>>(),
  };
  /** Every commit of the pull requests with more than a step reads, by number. */
  readonly #commits = new Map<number, AllCommits>();
  /** What's being asked beside the steps: node IDs, and commits by {@link commitKey}. */
  readonly #waiting = new Set<string>();
  /** The commits a merge may take, by SHA, as last worked out. */
  #taken: ReadonlySet<string> = new Set();
  /**
   * Those whose GitHub stack just changed: GitHub's servers may not all have said so yet, so they're
   * read once more by the next read.
   */
  #stacked: readonly number[] = [];
  /** The head each pull request that changed was at when its commits were compared, by number. */
  readonly #heads = new Map<number, string>();
  /** Those beside the stacks that are followed further. */
  readonly #beside = new Set<number>();
  /** The branches checked for a ruleset one by one, since the rulesets were last tried. */
  readonly checkedBranches = new Set<string>();
  /** The branch whose check failed last, which is checked after the others. */
  #failedBranch: string | undefined;
  /** The merged pull requests looked up by their branches, and what was looked up. */
  #merged: readonly MergedPullRequest[] = [];
  #lookups: OpenPullRequestList['lookups'] = [];
  #mergedTruncated = false;
  /** The list whose lookups of merged pull requests carry over. */
  #carried: OpenPullRequestList | undefined;
  /** What it found, once it's done. */
  #list: OpenPullRequestList = EMPTY;
  #told: string | undefined;
  readonly #now: number;

  constructor(
    { seeds, front, carry, rules, now }: NeighboursAsk,
    known: OpenPullRequestList | undefined,
  ) {
    this.#now = now;
    this.#seeds = seeds;
    this.#front = seeds.find(({ number }) => number === front);
    this.#defaultBranch = known?.defaultBranch ?? seeds[0]?.defaultBranch;
    this.#carried = carry ? known : undefined;
    const expected = (around: readonly StackSeed[]) =>
      known ? treesOf(known, rules ?? noTrunkRules(), around) : [];
    this.#expected = expected(seeds);
    const inFront = expected(this.#front ? [this.#front] : []);
    this.#expectedFront = new Set(inFront.map(({ number }) => number));
  }

  /** A walk that goes on from `kept`, for `ask`: what GitHub didn't answer then is asked again. */
  static from(kept: Walk, ask: NeighboursAsk): Walk {
    const walk = new Walk({ ...ask, carry: true }, undefined);
    walk.#defaultBranch = kept.#defaultBranch;
    walk.#mark = kept.#mark;
    walk.#carried = kept.#list;
    walk.#list = kept.#list;
    walk.#told = kept.#told;
    walk.#taken = kept.#taken;
    walk.#stacked = kept.#stacked;
    for (const [id, pull] of kept.#pulls) walk.#pulls.set(id, pull);
    for (const [id, number] of kept.#again) walk.#again.set(id, number);
    for (const [number, pr] of kept.#open) walk.#open.set(number, pr);
    for (const [key, side] of kept.#sides) if (!side.unread) walk.#sides.set(key, side);
    for (const [number, at] of kept.#whole) walk.#whole.set(number, at);
    for (const [oid, held] of kept.#holders) {
      if (!held.unread) walk.#holders.set(oid, { ...held, holders: new Map(held.holders) });
    }
    for (const [number, all] of kept.#commits) {
      // GitHub gives no more of one with more than it lists.
      if (all.whole || all.commits.length >= PULL_COMMITS_LISTED) walk.#commits.set(number, all);
    }
    for (const [number, head] of kept.#heads) walk.#heads.set(number, head);
    for (const number of kept.#beside) walk.#beside.add(number);
    for (const branch of kept.checkedBranches) walk.checkedBranches.add(branch);
    walk.#failedBranch = kept.#failedBranch;
    // GitHub's list of what changed may not have a push yet that Lo has heard of.
    for (const seed of ask.seeds) {
      if (isBehind(kept.#list, seed)) walk.#readAgain(seed.id, seed.number);
    }
    return walk;
  }

  get mark(): ChangesMark | undefined {
    return this.#mark;
  }

  get list(): OpenPullRequestList {
    return this.#list;
  }

  get carried(): OpenPullRequestList | undefined {
    return this.#carried;
  }

  /** The stack on screen as the last read left it ({@link Next.shown}). */
  get told(): string | undefined {
    return this.#told;
  }

  /** Those of `branches` still to be checked for a ruleset, one whose check failed last. */
  unchecked(branches: readonly string[]): string[] {
    const left = branches.filter((branch) => !this.checkedBranches.has(branch));
    const failed = (branch: string) => branch === this.#failedBranch;
    return [...left.filter((branch) => !failed(branch)), ...left.filter(failed)];
  }

  /** Notes that `branches` were checked for a ruleset, and that checking `failed` failed. */
  checkedTrunks(branches: readonly string[], failed: string | undefined): void {
    for (const branch of branches) this.checkedBranches.add(branch);
    this.#failedBranch = failed ?? this.#failedBranch;
  }

  /**
   * Has the stack on screen read again though nothing says it changed, once that's {@link WHOLE_AFTER}
   * ago: its layers, what's on their branches, and who holds the commits a merge takes. All of it
   * stands as it was meanwhile.
   */
  readWhole(rules: TrunkRuleList): void {
    const front = this.#front;
    if (!front || this.#now - (this.#whole.get(front.number) ?? this.#now) < WHOLE_AFTER) return;
    const stacks = stacksIn(this.#list, rules);
    const { line, below } = placed(stacks, [front.number]);
    const nearest = [...distances(stacks, front.number).keys()]
      .filter((number) => line.has(number))
      .slice(0, WHOLE_LAYERS)
      .flatMap((number) => this.#open.get(number) ?? []);
    this.#whole.set(front.number, this.#now);
    this.#readAgain(front.id, front.number);
    this.#forgetSides(front);
    for (const pr of nearest) {
      this.#whole.set(pr.number, this.#now);
      this.#readAgain(pr.id, pr.number);
      this.#forgetSides(branchesOf(pr));
    }
    const commits = [...below]
      .flatMap((number) => this.#open.get(number) ?? [])
      .flatMap((pr) => (this.#allCommits(pr)?.commits ?? commitsOf(pr)).toReversed());
    for (const { oid } of commits.slice(0, WHOLE_COMMITS)) this.#rereads.holders.add(oid);
  }

  /** Has the pull requests onto a pull request's own branch, and from its base, asked for again. */
  #forgetSides({ head, base }: Pick<Branches, 'head' | 'base'>): void {
    for (const { side, branch } of sidesOf({ head, base })) {
      const key = sideKey({ side, branch });
      if (!this.#sides.delete(key)) continue;
      const there = [...this.#open.values()].filter((pr) =>
        side === 'onto' ? pr.baseRefName === branch : branchesOf(pr).head === branch,
      );
      this.#rereads.sides.set(key, new Map(there.map(({ id, number }) => [id, number])));
    }
  }

  /** Takes in what a step that asked `asks` read. */
  take(asks: StepAsks, step: NeighbourStep): void {
    this.#defaultBranch = step.defaultBranch;
    const given = new Set(step.pulls.map(({ id }) => id));
    for (const id of asks.ids.keys()) {
      if (!given.has(id)) this.#missed.set(id, (this.#missed.get(id) ?? 0) + 1);
      if (given.has(id) || this.#isMissing(id)) this.#again.delete(id);
    }
    for (const read of step.pulls) {
      this.#pulls.set(read.id, read);
      this.#given.add(read.id);
      if (read.pull.kind === 'open') this.#open.set(read.number, read.pull.pr);
      else this.#open.delete(read.number);
    }
    for (const { ask, next, pullRequests, unread } of step.branches) {
      const key = sideKey(ask);
      this.#sides.set(key, {
        after: next,
        unread: unread || this.#sides.get(key)?.unread === true,
      });
      const before = this.#rereads.sides.get(key);
      for (const pr of pullRequests) {
        // Read by its ID, it's as it was then, open or not.
        if (!this.#pulls.has(pr.id)) this.#open.set(pr.number, pr);
        before?.delete(pr.id);
      }
      if (!before || next !== undefined) continue;
      // Those that were there and aren't now went somewhere, though GitHub's list hasn't said so.
      for (const [id, number] of before) if (!this.#given.has(id)) this.#readAgain(id, number);
      this.#rereads.sides.delete(key);
    }
    const read = [
      ...step.pulls.flatMap(({ pull }) => (pull.kind === 'open' ? [pull.pr] : [])),
      ...step.branches.flatMap(({ pullRequests }) => pullRequests),
    ];
    const tips = new Map(read.map((pr) => [pr.baseRefName, pr.baseRef?.target?.oid]));
    for (const [branch, tip] of tips) if (tip !== undefined) this.#moved(branch, tip);
  }

  /** Whether GitHub gives nothing of the pull request whose node ID is `id`, asked twice. */
  #isMissing(id: string): boolean {
    return (this.#missed.get(id) ?? 0) >= 2;
  }

  /** Notes what's asked beside the steps: IDs, or commits by {@link commitKey}. */
  waitsFor(keys: Iterable<string>): void {
    for (const key of keys) this.#waiting.add(key);
  }

  /** Takes in who holds the commits `asks` asked about. */
  takeHolders(asks: readonly CommitAsk[], pages: ReadonlyMap<string, HoldersPage>): void {
    for (const ask of asks) {
      this.#waiting.delete(commitKey(ask));
      const page = pages.get(ask.id);
      if (!page) continue;
      const known = this.#holders.get(ask.oid);
      // Asked again though nothing says it changed, it's as it was if GitHub doesn't answer now.
      if (this.#rereads.holders.delete(ask.oid) && known && page.unread) continue;
      const before = ask.after === undefined ? undefined : known;
      const holders = new Map(before?.holders);
      for (const holder of page.holders) holders.set(holder.id, holder);
      const unread = page.unread || before?.unread === true;
      this.#holders.set(ask.oid, { holders, next: page.next, unread });
    }
  }

  /** Takes in every commit of `asked`. */
  takeCommits(asked: readonly PullAt[], pulls: ReadonlyMap<string, PullCommitList>): void {
    for (const { id, number, headRefOid } of asked) {
      this.#waiting.delete(id);
      const { commits = [], whole = false } = pulls.get(id) ?? {};
      this.#commits.set(number, { head: headRefOid, commits, whole });
    }
  }

  /** Takes in the merged pull requests `list` has once they're looked up. */
  lookedUp(list: OpenPullRequestList): void {
    this.#merged = list.merged;
    this.#lookups = list.lookups;
    this.#mergedTruncated = list.mergedTruncated;
  }

  /**
   * Has what `changes` says changed on GitHub read again, as far as it's around the seeds, and
   * everything read before if `afresh`. Gives the pull requests that may hold the commits of those
   * around the seeds now, or no longer: Lo hasn't seen their commits yet.
   */
  changed({ mark, pulls = [], stacked }: RepoChanges, afresh: boolean): ChangedPull[] {
    this.#mark = mark;
    const unseen: ChangedPull[] = [];
    const seeds = new Set(this.#seeds.map(({ number }) => number));
    for (const pull of pulls) {
      const { id, number, state, head, base } = pull;
      const own = pull.fromFork ? undefined : pull.branch;
      if (own !== undefined) {
        if (state === 'merged') this.#forgetLookup(own);
        if (state === 'open') this.#moved(own, head);
        else {
          // Its branch may have moved on from it since, which one onto it says.
          const onIt = [...this.#open.values()].find((pr) => pr.baseRefName === own);
          if (onIt) this.#readAgain(onIt.id, onIt.number);
        }
      }
      const open = this.#open.get(number);
      const read = this.#pulls.get(id)?.pull.kind;
      if (state === 'closed') {
        this.#heads.delete(number);
        for (const { holders } of this.#holders.values()) holders.delete(id);
        this.#open.delete(number);
        this.#again.delete(id);
        // One Lo shows is read for the others in its GitHub stack.
        if (seeds.has(number)) {
          if (read !== 'closed') this.#readAgain(id, number);
        } else if (open || read) {
          this.#pulls.set(id, { id, number, pull: { kind: 'closed' }, inStack: [] });
        }
        continue;
      }
      if (this.#heads.get(number) !== head) unseen.push(pull);
      else {
        for (const { holders } of this.#holders.values()) {
          if (holders.has(id)) holders.set(id, holderOf(pull));
        }
      }
      const same = open ? state === 'open' && isAsListed(open, pull) : read === state;
      const linked =
        open !== undefined ||
        read !== undefined ||
        seeds.has(number) ||
        this.#sides.has(sideKey({ side: 'onto', branch: base })) ||
        (own !== undefined && this.#sides.has(sideKey({ side: 'from', branch: own })));
      if (same || !linked) continue;
      if (state === 'merged') this.#open.delete(number);
      this.#readAgain(id, number);
    }
    const joined = [...stacked, ...this.#stacked];
    this.#stacked = stacked;
    for (const number of afresh ? this.#open.keys() : joined) {
      const pr = this.#open.get(number);
      if (pr) this.#readAgain(pr.id, number);
    }
    if (afresh) for (const { id, number } of this.#seeds) this.#readAgain(id, number);
    return this.#holders.size > 0 ? unseen : [];
  }

  /**
   * Takes in the commits of `pulls`, which changed: each holds those of the pull requests around the
   * seeds that it lists. Of one GitHub gave only some commits of, or none, it asks who holds the
   * commits a merge may take again instead.
   */
  checked(pulls: readonly ChangedPull[], lists: ReadonlyMap<string, PullCommitList>): void {
    let unsure = false;
    for (const pull of pulls) {
      const list = lists.get(pull.id);
      if (!list?.whole) unsure = true;
      if (!list) continue;
      this.#heads.set(pull.number, list.head);
      if (list.whole) for (const { holders } of this.#holders.values()) holders.delete(pull.id);
      for (const { oid } of list.commits) {
        this.#holders.get(oid)?.holders.set(pull.id, holderOf(pull));
      }
    }
    if (unsure) for (const oid of this.#taken) this.#holders.delete(oid);
  }

  #readAgain(id: string, number: number): void {
    this.#pulls.delete(id);
    this.#again.set(id, number);
  }

  /** Has the merged pull requests from `branch` looked up again: one more merged. */
  #forgetLookup(branch: string): void {
    const list = this.#carried;
    if (!list?.lookups.some((lookup) => lookup.branch === branch)) return;
    const lookups = list.lookups.filter((lookup) => lookup.branch !== branch);
    this.#carried = { ...list, lookups };
  }

  /** `branch` is at `tip` now, for every open pull request into it. */
  #moved(branch: string, tip: string): void {
    for (const [number, pr] of this.#open) {
      if (pr.baseRefName !== branch || !pr.baseRef?.target || pr.baseRef.target.oid === tip)
        continue;
      const target = { ...pr.baseRef.target, oid: tip };
      this.#open.set(number, { ...pr, baseRef: { ...pr.baseRef, target } });
    }
  }

  /** What's around the seeds as far as it's read, and what to ask next: nothing once it's whole. */
  next(rules: TrunkRuleList): Next {
    const { list, trunk, landed, merged, unread, unsure, missing, onSeeds, leads } =
      this.#found(rules);
    const [front, rest] = [nothingAsked(), nothingAsked()];
    const leading = (numbers: Iterable<number>) => {
      const found = new Set(numbers);
      for (const number of found) for (const each of leads.get(number) ?? []) found.add(each);
      return found;
    };
    if (list.pullRequests.length > MAX_OPEN_PULL_REQUESTS) {
      const isSeed = (pr: OpenPullRequest) => list.around.includes(pr.number);
      const others = list.pullRequests.filter((pr) => !isSeed(pr));
      list.pullRequests = [...list.pullRequests.filter(isSeed), ...others]
        .slice(0, MAX_OPEN_PULL_REQUESTS)
        .toSorted(byCreation);
      list.truncated = true;
      list.commits.unread = [...list.around];
      const [near, inFront, frontReading, shown] = [() => 0, () => false, false, undefined];
      return { list, front, rest, near, leading, inFront, frontReading, shown, landed };
    }
    const leftOut = leading(missing);
    /** Those whose commits may be others' too, for what GitHub hasn't said yet, or doesn't say. */
    const [reading, unknown] = [new Set<number>(), new Set<number>()];
    /** Those that may sit on one GitHub left out. */
    const rootless = new Set<number>();
    const stacks = stacksIn(list, rules);
    const { line, up, below } = placed(
      stacks,
      this.#seeds.flatMap(({ number }) => [number, ...(onSeeds.get(number) ?? [])]),
    );
    const own = this.#front?.number;
    const onOwn = own === undefined ? [] : [...(onSeeds.get(own) ?? [])];
    const shown = placed(stacks, own === undefined ? [] : [own, ...onOwn]);
    const inFront = (numbers: Iterable<number>) =>
      [...leading(numbers)].some((number) => number === own || shown.line.has(number));
    /** Where what's asked for these goes. */
    const todoOf = (...numbers: number[]) => (inFront(numbers) ? front : rest);
    const far = own === undefined ? new Map<number, number>() : distances(stacks, own, onOwn);
    const near: Near = (numbers) => {
      let nearest = Number.MAX_SAFE_INTEGER;
      for (const number of numbers) {
        const links = far.get(number);
        if (links !== undefined) nearest = Math.min(nearest, links);
        else
          for (const each of leading([number])) {
            nearest = Math.min(nearest, (far.get(each) ?? nearest) + 1);
          }
      }
      return nearest;
    };

    const found = new Set(
      [...list.pullRequests, ...[...unread.values()].map(({ pull }) => pull)].map(
        ({ number }) => number,
      ),
    );
    for (const number of this.#beside) if (!found.has(number)) this.#beside.delete(number);
    for (const [id, number] of this.#again) this.#askFor(front, id, number);
    for (const { id, number } of this.#seeds) this.#askFor(todoOf(number), id, number);
    for (const pr of this.#expected) {
      const todo = this.#expectedFront.has(pr.number) ? front : rest;
      this.#askFor(todo, pr.id, pr.number);
      this.#askBranches(todo, branchesOf(pr), trunk, false);
    }
    const few = list.pullRequests.length < MAX_PAGED;
    const askBranches = (branches: Branches, paged: boolean) => {
      const { number } = branches;
      const left = this.#askBranches(todoOf(number), branches, trunk, paged);
      if (left.size > 0) leftOut.add(number);
      // Whoever sits below it, a merge takes the commits of.
      if (left.has('unread below')) rootless.add(number);
    };
    for (const branches of landed) askBranches(branches, few);
    const followed: OpenPullRequest[] = [];
    for (const pr of list.pullRequests) {
      const { number } = pr;
      if (!line.has(number) && !this.#mayFollow(number, line)) {
        leftOut.add(number);
        continue;
      }
      followed.push(pr);
      // Only its own answer names the other layers of its GitHub stack.
      if (pr.stackEntry) this.#askFor(todoOf(number), pr.id, number);
      askBranches(branchesOf(pr), few || up.has(number));
    }
    for (const [id, { pull, from }] of unread) {
      const onLine = [...from].some((number) => line.has(number) || !this.#open.has(number));
      if (onLine || this.#mayFollow(pull.number, line)) {
        for (const number of from) want(todoOf(...from).ids, id, id, number);
      } else for (const number of from) leftOut.add(number);
    }

    for (const number of rootless) unknown.add(number);
    // One with commits of those, or of what's on them, isn't known to sit there either.
    for (const number of this.#sharing(placed(stacks, [...rootless]).up)) unknown.add(number);

    const taken = new Set<string>();
    for (const number of new Set([...shown.below, ...below])) {
      const pr = this.#open.get(number);
      if (!pr) continue;
      const state = this.#askTaken(shown.below.has(number) ? front : rest, pr, taken);
      if (state === 'reading') reading.add(number);
      if (state === 'unread') unknown.add(number);
    }
    this.#taken = taken;
    for (const [id, { pull, from }] of unsure) {
      const all = this.#allCommits(pull);
      for (const number of from) {
        (all ? unknown : reading).add(number);
        if (!all && !this.#waiting.has(id)) want(todoOf(...from).commits, id, pull, number);
      }
    }
    let commits = this.#holders.size + front.holders.size + rest.holders.size;
    const others = followed.filter(({ number }) => !below.has(number));
    const nearest = others.toSorted(
      (a, b) => Number(line.has(b.number)) - Number(line.has(a.number)),
    );
    for (const pr of [...merged, ...nearest]) {
      for (const commit of commitsOf(pr)) {
        const held = this.#holders.get(commit.oid);
        if (held?.next !== undefined || held?.unread === true) leftOut.add(pr.number);
        if (held) continue;
        const ask = { ...commit, after: undefined };
        const key = commitKey(ask);
        const asked = [front.holders, rest.holders].find((asks) => asks.has(key));
        if (asked) {
          want(asked, key, ask, pr.number);
          continue;
        }
        if (commits >= MAX_COMMITS) {
          leftOut.add(pr.number);
          break;
        }
        commits += 1;
        if (!this.#waiting.has(key)) want(rest.holders, key, ask, pr.number);
      }
    }
    // What's asked for one that merged says what's below those above it.
    const unknownFor = leading([...unknown, ...missing]);
    const readingFor = leading(reading);
    const around = new Set(list.around);
    const inTaken = (numbers: Iterable<number>) =>
      [...numbers].filter((each) => below.has(each) || around.has(each));
    list.commits = { reading: inOrder(inTaken(readingFor)), unread: inOrder(inTaken(unknownFor)) };
    list.leftOut = inOrder([...leading(leftOut), ...unknownFor]);
    const ofFront = (numbers: readonly number[]) => numbers.filter((each) => shown.below.has(each));
    const frontReading = ofFront(list.commits.reading).length > 0;
    return {
      list,
      front,
      rest,
      near,
      leading,
      inFront,
      frontReading,
      shown:
        own === undefined
          ? undefined
          : JSON.stringify([own, inOrder(shown.line), frontReading, ofFront(list.commits.unread)]),
      landed,
    };
  }

  /**
   * What's known, as {@link Next} has it, while the rest is still being read: the list of the pull
   * requests whose stacks are found already.
   */
  soFar({ list, rest: { ids, branches, pages } }: Next): OpenPullRequestList {
    const asked = numbersOf([ids, branches, pages]);
    const around = list.around.filter((number) => {
      const seed = this.#seeds.find((each) => each.number === number);
      if (!seed || !(this.#pulls.has(seed.id) || this.#isMissing(seed.id))) return false;
      return number === this.#front?.number || !asked.has(number);
    });
    return { ...list, around, partial: true };
  }

  /**
   * Keeps what {@link Next} found as what the read did, for the next one, and nothing that isn't
   * around the seeds: what changes there from now on goes unheard. What it still asks there were no
   * points for, so it's unknown. Gives the numbers of the seeds, but for the one on screen, that it
   * may be news to.
   */
  finish({ list, front, rest, leading, shown, landed }: Next): number[] {
    const unasked = leading(numbersOf([front, rest].flatMap((todo) => Object.values(todo))));
    list.leftOut = inOrder([...list.leftOut, ...unasked]);
    list.commits = { reading: [], unread: inOrder([...list.commits.unread, ...unasked]) };
    const seen = ({ id, number }: StackSeed) =>
      this.#open.has(number) || this.#pulls.has(id) || this.#isMissing(id);
    list.around = this.#seeds.filter(seen).map(({ number }) => number);
    this.#list = list;
    this.#told = shown;
    const numbers = new Set([...list.pullRequests, ...list.merged].map(({ number }) => number));
    for (const seed of this.#seeds) numbers.add(seed.number);
    for (const number of this.#open.keys()) if (!numbers.has(number)) this.#open.delete(number);
    const sides = new Set(
      [...list.pullRequests.map(branchesOf), ...landed].flatMap(sidesOf).map(sideKey),
    );
    for (const key of this.#sides.keys()) if (!sides.has(key)) this.#sides.delete(key);
    const oids = new Set(this.#taken);
    for (const pr of [...list.pullRequests, ...list.merged]) {
      for (const node of pr.commits.nodes ?? []) if (node) oids.add(node.commit.oid);
    }
    for (const oid of this.#holders.keys()) if (!oids.has(oid)) this.#holders.delete(oid);
    // One named for a commit though it's no layer is asked about once.
    for (const { holders } of this.#holders.values()) {
      for (const { number } of holders.values()) numbers.add(number);
    }
    for (const [id, { number }] of this.#pulls) if (!numbers.has(number)) this.#pulls.delete(id);
    for (const number of this.#commits.keys()) {
      if (!numbers.has(number)) this.#commits.delete(number);
    }
    for (const number of this.#whole.keys()) if (!numbers.has(number)) this.#whole.delete(number);
    for (const number of numbers) {
      if (!this.#whole.has(number)) this.#whole.set(number, this.#now);
    }
    const others = this.#seeds.filter(({ number }) => number !== this.#front?.number);
    return unasked.size > 0 ? others.map(({ number }) => number) : [];
  }

  /** Every commit of `pull` at the head it has, once they were asked for. */
  #allCommits({
    number,
    headRefOid,
  }: Pick<PullAt, 'number' | 'headRefOid'>): AllCommits | undefined {
    const all = this.#commits.get(number);
    return all?.head === headRefOid ? all : undefined;
  }

  /**
   * Asks who holds each commit of `pr`, which a merge may take, in full, adding them to `taken`. Says
   * whether some of it is still to come, or GitHub gave no full answer.
   */
  #askTaken(todo: Todo, pr: OpenPullRequest, taken: Set<string>): 'read' | 'reading' | 'unread' {
    const { number } = pr;
    const known = this.#allCommits(pr);
    const few = commitsOf(pr);
    const whole = few.length >= pr.commits.totalCount;
    let state: 'read' | 'reading' | 'unread' = 'read';
    if (!whole && !known) {
      state = 'reading';
      if (!this.#waiting.has(pr.id)) want(todo.commits, pr.id, pr, number);
    }
    let unread = !whole && known?.whole === false;
    for (const commit of !whole && known && known.commits.length > 0 ? known.commits : few) {
      taken.add(commit.oid);
      const held = this.#holders.get(commit.oid);
      const again = this.#rereads.holders.has(commit.oid);
      if (held?.unread) unread = true;
      if (held && held.next === undefined && !again) continue;
      if (!held || !again) state = 'reading';
      const ask = { ...commit, after: again ? undefined : held?.next };
      const key = commitKey(ask);
      if (!this.#waiting.has(key)) want(todo.holders, key, ask, number);
    }
    return state === 'reading' ? state : unread ? 'unread' : 'read';
  }

  /** The pull requests that hold a commit one of those numbered `numbers` does, these among them. */
  #sharing(numbers: ReadonlySet<number>): Set<number> {
    const found = new Set<number>();
    for (const { holders } of numbers.size > 0 ? this.#holders.values() : []) {
      const by = [...holders.values()].map(({ number }) => number);
      if (by.some((number) => numbers.has(number))) for (const number of by) found.add(number);
    }
    return found;
  }

  /** Asks for the pull request whose node ID is `id`, unless it's read. */
  #askFor({ ids }: StepAsks, id: string, number: number): void {
    if (!this.#again.has(id) && (this.#pulls.has(id) || this.#isMissing(id))) return;
    want(ids, id, id, number);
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
   * each while there's one, if `paged`. Says what isn't known of them: that there are more, or that
   * GitHub left one out, above or below. No pull request is a layer on a trunk, or under one.
   */
  #askBranches(
    { branches, pages }: StepAsks,
    { number, head, base }: Branches,
    trunk: (branch: string) => boolean,
    paged: boolean,
  ): ReadonlySet<'more' | 'unread above' | 'unread below'> {
    const left = new Set<'more' | 'unread above' | 'unread below'>();
    for (const side of sidesOf({ head, base })) {
      if (trunk(side.branch)) continue;
      const key = sideKey(side);
      const known = this.#sides.get(key);
      if (known?.unread) left.add(side.side === 'from' ? 'unread below' : 'unread above');
      if (!known) want(branches, key, side, number);
      else if (known.after === undefined) continue;
      else if (paged) want(pages, key, { ...side, after: known.after }, number);
      else left.add('more');
    }
    return left;
  }

  /** Follows every link from the seeds as far as it's read. */
  #found(rules: TrunkRuleList): Found {
    const read = [...this.#pulls.values()].flatMap(({ pull }) =>
      pull.kind === 'merged' ? [pull.pr] : [],
    );
    const expected = this.#expected.filter(({ number }) => !this.#open.has(number));
    const everything = {
      ...EMPTY,
      defaultBranch: this.#defaultBranch,
      pullRequests: [...this.#open.values(), ...expected],
      merged: [...read, ...this.#merged],
    };
    const trunk = trunkIn(everything, rules);
    const onto = Map.groupBy(this.#open.values(), (pr) => pr.baseRefName);
    const from = Map.groupBy(
      [...this.#open.values()].filter((pr) => !pr.isCrossRepository),
      (pr) => pr.headRefName,
    );
    const open = new Map<number, OpenPullRequest>();
    const merged = new Map<number, MergedPullRequest>();
    const mergedRead: MergedPullRequest[] = [];
    const landed: Branches[] = [];
    const unread = new Map<string, { pull: Neighbour; from: Set<number> }>();
    const missing = new Set<number>();
    const unsure = new Map<string, { pull: PullAt; from: Set<number> }>();
    const leads = new Map<number, Set<number>>();
    const onSeeds = new Map<number, Set<number>>();
    /** What's left to follow links from. */
    const pending: (Branches & {
      readonly id: string | undefined;
      readonly pr: OpenPullRequest | MergedPullRequest | undefined;
      readonly seed: boolean;
    })[] = [];

    const visitOpen = (pr: OpenPullRequest) => {
      if (open.has(pr.number)) return;
      open.set(pr.number, this.#withAllCommits(pr));
      pending.push({ ...branchesOf(pr), id: pr.id, pr, seed: false });
    };
    /** Follows `pr`, read by its ID `id` if it was, which `leader` led to unless it's a seed. */
    const visitMerged = (pr: MergedPullRequest, id: string | undefined, leader?: number) => {
      const seed = leader === undefined;
      if (!seed) leads.set(pr.number, (leads.get(pr.number) ?? new Set()).add(leader));
      if (merged.has(pr.number)) return;
      merged.set(pr.number, this.#withAllCommits(pr));
      if (id !== undefined) mergedRead.push(pr);
      // What else sat on one that merged into a trunk is a stack of its own there.
      if (!seed && trunk(pr.baseRefName)) return;
      const branches = branchesOf(pr);
      landed.push(branches);
      pending.push({ ...branches, id, pr: id === undefined ? undefined : pr, seed });
    };

    for (const { id, number, head, base } of this.#seeds) {
      const pull = this.#pulls.get(id)?.pull;
      const pr = this.#open.get(number);
      if (pr) visitOpen(pr);
      else if (pull?.kind === 'merged') visitMerged(pull.pr, id);
      else {
        if (this.#isMissing(id)) missing.add(number);
        // Closed, not read yet, or GitHub doesn't show it: what's on it still is.
        landed.push({ number, head, base });
        pending.push({ head, base, number, id, pr: undefined, seed: true });
      }
    }
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      const { number, head, base, id, pr, seed } = at;
      const near: OpenPullRequest[] = [];
      if (head !== undefined && !trunk(head)) near.push(...(onto.get(head) ?? []));
      if (base !== undefined && !trunk(base)) {
        near.push(...(from.get(base) ?? []));
        for (const each of this.#merged) {
          if (each.headRefName !== base || each.isCrossRepository) continue;
          visitMerged(each, undefined, number);
        }
      }
      const { holders, mergedIn } = this.#holdersOf(number, pr);
      // Others may sit on the branches merged into its own, while they're still there.
      for (const branch of mergedIn) {
        if (trunk(branch)) continue;
        landed.push({ number, head: branch, base: undefined });
        near.push(...(onto.get(branch) ?? []));
      }
      const inStack = id === undefined ? [] : (this.#pulls.get(id)?.inStack ?? []);
      // It may have changed since Lo last had it.
      if (pr && id !== undefined && this.#isMissing(id)) missing.add(number);
      const named = [...holders, ...inStack.map((other) => ({ other, by: new Set<string>() }))];
      for (const { other, by } of named) {
        const known = this.#pulls.get(other.id)?.pull;
        const listed = this.#open.get(other.number);
        if (listed) near.push(listed);
        else if (known?.kind === 'merged') {
          const is = this.#isBeside(known, pr, by);
          if (is) visitMerged(known.pr, other.id, number);
          else if (is === undefined) {
            const { headRefOid } = known.pr;
            const pull = { id: other.id, number: other.number, headRefOid };
            const found = unsure.get(other.id) ?? { pull, from: new Set() };
            found.from.add(number);
            unsure.set(other.id, found);
          }
        } else if (known === undefined && this.#isMissing(other.id)) missing.add(number);
        else if (known === undefined) {
          const found = unread.get(other.id) ?? { pull: other, from: new Set() };
          found.from.add(number);
          unread.set(other.id, found);
        }
      }
      for (const each of near) {
        if (seed) onSeeds.set(number, (onSeeds.get(number) ?? new Set()).add(each.number));
        visitOpen(each);
      }
    }
    const looked = this.#merged.filter((pr) => !merged.has(pr.number));
    return {
      list: {
        around: this.#seeds.map(({ number }) => number),
        partial: false,
        pullRequests: [...open.values()].toSorted(byCreation),
        truncated: false,
        leftOut: [],
        commits: { reading: [], unread: [] },
        defaultBranch: this.#defaultBranch,
        merged: [...merged.values(), ...looked].toSorted(byCreation),
        lookups: [...this.#lookups],
        mergedTruncated: this.#mergedTruncated,
      },
      trunk,
      landed,
      merged: mergedRead,
      unread,
      unsure,
      missing,
      onSeeds,
      leads,
    };
  }

  /**
   * Whether `merged` was a layer beside `pr`: it merged into its branch, is in its GitHub stack, or
   * holds a commit of `pr`'s that never landed as it was, one of those GitHub named it for, `by`. One
   * merged as it was is history to those above it, as any commit of their base branch is. GitHub also
   * names a merged pull request for the commits a rebase made of its own, so nothing is said while
   * those may be among more commits of it than were read.
   */
  #isBeside(
    { pr: merged, commits }: Extract<NeighbourPull['pull'], { kind: 'merged' }>,
    pr: OpenPullRequest | MergedPullRequest | undefined,
    by: ReadonlySet<string>,
  ): boolean | undefined {
    if (pr === undefined || merged.baseRefName === branchesOf(pr).head) return true;
    const stack = merged.stackEntry?.stack?.number;
    if (stack !== undefined && stack === pr.stackEntry?.stack?.number) return true;
    if (headInBase(merged.headRefOid, merged.mergeCommit)) return false;
    const all = this.#allCommits(merged);
    const own = new Set([...commitsOf(merged), ...(all?.commits ?? [])].map(({ oid }) => oid));
    if ([...by].some((oid) => own.has(oid))) return true;
    return own.size >= commits ? false : undefined;
  }

  /** `pr` with every commit it has, once they're read. */
  #withAllCommits<T extends OpenPullRequest | MergedPullRequest>(pr: T): T {
    const all = this.#allCommits(pr);
    if (!all || all.commits.length === 0) return pr;
    const nodes = all.commits.map((commit) => ({ commit }));
    return { ...pr, commits: { ...pr.commits, nodes } };
  }

  /**
   * The other pull requests that hold one of the commits of `pr`, numbered `number`, as far as GitHub
   * was asked, with the commits they hold: open or merged, but not one whose merge only brought in
   * the commit; and the branches of those merged into its own that are still there.
   */
  #holdersOf(
    number: number,
    pr: OpenPullRequest | MergedPullRequest | undefined,
  ): {
    holders: readonly { readonly other: Neighbour; readonly by: ReadonlySet<string> }[];
    mergedIn: ReadonlySet<string>;
  } {
    const holders = new Map<string, { other: Neighbour; by: Set<string> }>();
    const holds = (other: Neighbour, oid: string) => {
      const held = holders.get(other.id) ?? { other, by: new Set() };
      held.by.add(oid);
      holders.set(other.id, held);
    };
    const mergedIn = new Set<string>();
    const own = pr && !pr.isCrossRepository ? pr.headRefName : undefined;
    const all = this.#commits.get(number)?.commits ?? [];
    const oids = new Set([...all, ...(pr ? commitsOf(pr) : [])].map(({ oid }) => oid));
    for (const oid of pr ? oids : []) {
      for (const holder of this.#holders.get(oid)?.holders.values() ?? []) {
        if (holder.number === number) continue;
        if (holder.state === 'open') holds(holder, oid);
        else if (own !== undefined && holder.base === own && !holder.fromFork) {
          if (holder.branch !== undefined) mergedIn.add(holder.branch);
        } else if (![oid, holder.head].includes(holder.mergedAs ?? oid)) holds(holder, oid);
      }
    }
    return { holders: [...holders.values()], mergedIn };
  }
}

/** A list of nothing. */
const EMPTY: OpenPullRequestList = {
  around: [],
  partial: false,
  pullRequests: [],
  truncated: false,
  leftOut: [],
  commits: { reading: [], unread: [] },
  defaultBranch: undefined,
  merged: [],
  lookups: [],
  mergedTruncated: false,
};

function nothingAsked(): Todo {
  return {
    ids: new Map(),
    branches: new Map(),
    pages: new Map(),
    holders: new Map(),
    commits: new Map(),
  };
}

function isNothing({ ids, branches, pages }: StepAsks): boolean {
  return ids.size === 0 && branches.size === 0 && pages.size === 0;
}

/** Adds `what` to `asks` as `key`, for the pull request numbered `number`. */
function want<T>(asks: Asks<T>, key: string, what: T, number: number): void {
  const wanted = asks.get(key);
  if (wanted) wanted.of.add(number);
  else asks.set(key, { what, of: new Set([number]) });
}

/** The pull requests all of `asks` are for. */
function numbersOf(asks: readonly Asks<unknown>[]): Set<number> {
  return new Set(asks.flatMap((each) => [...each.values()].flatMap(({ of }) => [...of])));
}

/**
 * What `points` pay for of `asks`, `size` for each, those nearest the pull request on screen first:
 * all of them for its stack, and all but {@link FOR_THE_FRONT} for the rest. What it needs itself is
 * there whatever that takes: a point or two, but for one with many commits.
 */
function within<T>(
  asks: Asks<T>,
  points: number,
  size: number,
  { near, inFront }: Pick<Next, 'near' | 'inFront'>,
): Asks<T> {
  const most = Math.max(0, points) * size;
  const others = Math.max(0, points - FOR_THE_FRONT) * size;
  if (asks.size <= others) return asks;
  const nearest = [...asks]
    .map((entry) => ({ entry, links: near(entry[1].of) }))
    .toSorted((a, b) => a.links - b.links)
    .filter(
      ({ entry: [, { of }], links }, index) =>
        links === 0 || index < others || (index < most && inFront(of)),
    );
  return new Map(nearest.map(({ entry }) => entry));
}

/** How many points a step takes but for the pages after a first: a request is one. */
function firstPoints({ ids, branches }: Pick<StepAsks, 'ids' | 'branches'>): number {
  return Math.max(Math.ceil(ids.size / PULLS_A_STEP), Math.ceil(branches.size / BRANCHES_A_STEP));
}

/** `numbers`, each once, lowest first. */
function inOrder(numbers: Iterable<number>): number[] {
  return [...new Set(numbers)].toSorted((a, b) => a - b);
}

function sideKey({ side, branch }: Pick<BranchAsk, 'side' | 'branch'>): string {
  return `${side} ${branch}`;
}

/** What links a pull request by its branches: those from its base, and those onto its own. */
function sidesOf({ head, base }: Pick<Branches, 'head' | 'base'>): BranchAsk[] {
  return [
    ...(base === undefined ? [] : [{ side: 'from', branch: base } as const]),
    ...(head === undefined ? [] : [{ side: 'onto', branch: head } as const]),
  ];
}

function commitKey({ oid, after = '' }: Pick<CommitAsk, 'oid' | 'after'>): string {
  return `${oid} ${after}`;
}

/** The commits GitHub listed of `pr`, oldest first: those of one looked up by its branch have no ID. */
function commitsOf(pr: OpenPullRequest | MergedPullRequest): PullCommit[] {
  return (pr.commits.nodes ?? []).flatMap((node) => {
    const commit = node?.commit;
    return commit && 'id' in commit && typeof commit.id === 'string'
      ? [{ id: commit.id, oid: commit.oid }]
      : [];
  });
}

/** Whether `pull`, as GitHub's list of what changed has it, is as `pr` was read. */
function isAsListed(pr: OpenPullRequest, pull: ChangedPull): boolean {
  return (
    pr.headRefOid === pull.head &&
    pr.baseRefName === pull.base &&
    pr.headRefName === pull.branch &&
    pr.title === pull.title &&
    pr.isDraft === pull.draft
  );
}

/** `pull`, which holds a commit, as GitHub names one that does. */
function holderOf(pull: ChangedPull): CommitHolder {
  const { id, number, head, mergedAs, base, branch, fromFork } = pull;
  return {
    id,
    number,
    state: pull.state === 'open' ? 'open' : 'merged',
    head,
    mergedAs,
    base,
    branch: fromFork ? undefined : branch,
    fromFork,
  };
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

/** The stacks among `list`'s pull requests. */
function stacksIn(list: OpenPullRequestList, rules: TrunkRuleList): Stacks {
  const prs = stackPullRequests(list);
  return findStacks(prs, trunksAmong(trunksOf(list, rules), prs));
}

/**
 * Where `stacks`' pull requests sit around the open ones numbered `from`: `up` are those and all
 * that's on them, `below` those and what they sit on, and `line` both.
 */
function placed(
  { layers }: Stacks,
  from: readonly number[],
): { up: Set<number>; below: Set<number>; line: Set<number> } {
  const [up, below] = [new Set<number>(), new Set<number>()];
  const above = from.filter((number) => layers[number] !== undefined);
  for (const number of above) {
    for (let at: number | undefined = number; at !== undefined && !below.has(at);) {
      below.add(at);
      const parent: Stacks['layers'][number]['parent'] | undefined = layers[at]?.parent;
      at = parent?.kind === 'pr' ? parent.number : undefined;
    }
  }
  for (let number = above.pop(); number !== undefined; number = above.pop()) {
    if (up.has(number)) continue;
    up.add(number);
    above.push(...(layers[number]?.children ?? []));
  }
  return { up, below, line: new Set([...up, ...below]) };
}

/**
 * How many links each pull request of `stacks` is from the one numbered `from`, nearest first, those
 * numbered `beside` being one from it whatever `stacks` says.
 */
function distances(
  { layers }: Stacks,
  from: number,
  beside: readonly number[] = [],
): Map<number, number> {
  const found = new Map([[from, 0], ...beside.map((each) => [each, 1] as const)]);
  // It goes on to those added meanwhile.
  for (const [number, links] of found) {
    const layer = layers[number];
    if (!layer) continue;
    const { parent, children } = layer;
    for (const each of parent.kind === 'pr' ? [parent.number, ...children] : children) {
      if (!found.has(each)) found.set(each, links + 1);
    }
  }
  return found;
}

/** Every open pull request of the stacks `list` had `seeds` in. */
function treesOf(
  list: OpenPullRequestList,
  rules: TrunkRuleList,
  seeds: readonly StackSeed[],
): OpenPullRequest[] {
  const stacks = stacksIn(list, rules);
  const numbers = new Set(seeds.flatMap(({ number }) => stackOf(stacks, number)?.layers ?? []));
  return list.pullRequests.filter(({ number }) => numbers.has(number));
}
