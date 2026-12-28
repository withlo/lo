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
 * free while nothing did, and reads only that again.
 */

import {
  branchesToCheck,
  checkTrunks,
  commitHolders,
  COMMITS_A_STEP,
  headInBase,
  isAround,
  MAX_BRANCH_LOOKUPS,
  MAX_BRANCHES_CHECKED,
  MAX_OPEN_PULL_REQUESTS,
  noTrunkRules,
  pullCommits,
  readTrunkRules,
  repoChanges,
  stackNeighbours,
  stepRequests,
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
/** How many of the points a read may take are left for the pull request on screen. */
const FOR_THE_FRONT = 100;

/** What the next step asks GitHub. */
interface Asks {
  readonly ids: Set<string>;
  readonly branches: Map<string, BranchAsk>;
  /** The pull requests it asks around. */
  readonly around: Set<number>;
}

/** Commits to ask GitHub the holders of, from the page `after` ends. */
interface CommitAsk extends PullCommit {
  readonly after: string | undefined;
}

/** What to ask beside the steps: who holds some commits, and every commit of some pull requests. */
interface SlowAsks {
  readonly holders: Map<string, CommitAsk>;
  readonly commits: Map<string, OpenPullRequest>;
}

/** What's known, and what to ask next, of the stack on screen before the rest: nothing once it's whole. */
interface Next {
  readonly list: OpenPullRequestList;
  readonly front: Asks;
  readonly rest: Asks;
  readonly slow: { readonly front: SlowAsks; readonly rest: SlowAsks };
  /** The open pull requests of the stack on screen, by number. */
  readonly inFront: ReadonlySet<number>;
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
  let left = ask.room;
  const spend = (points: number) => {
    left -= points;
    ask.spend(points);
  };
  /** Whether something wasn't asked for want of points. */
  let short = false;
  const affords = (requests: number, front: boolean) => {
    const fits = requests <= left - (front ? 0 : FOR_THE_FRONT);
    if (!fits) short = true;
    return fits;
  };
  /** Runs a step's requests, or gives nothing when it asks nothing, or can't. */
  const step = async (asks: Asks, front: boolean): Promise<NeighbourStep | undefined> => {
    if (isNothing(asks) || !affords(pointsOf(asks), front)) return undefined;
    const read = await stackNeighbours(client, repo, [...asks.ids], [...asks.branches.values()]);
    spend(read.cost);
    return read;
  };

  const kept = ask.kept instanceof Walk ? ask.kept : undefined;
  /** Whether the last read has the stack on screen, which stands until all of it is known again. */
  const stands = kept !== undefined && ask.front !== undefined && isAround(kept.list, ask.front);
  let walk = kept ? Walk.from(kept, ask) : new Walk(ask, ask.known);
  const began = walk.next(rules).front;
  const [changes, read, first] = await Promise.all([
    repoChanges(client, repo, kept?.mark, ask.now),
    ask.readRules ? readTrunkRules(client, repo, ask.rules) : undefined,
    step(began, true),
  ]);
  if (read) {
    spend(1);
    rules = read;
  }
  // More changed than GitHub's list says: it's read again as after a restart.
  if (kept && changes.pulls === undefined) walk = new Walk(ask, kept.list);
  if (first) walk.take(began, first);
  const unchecked = walk.changed(changes, kept !== undefined && ask.afresh);
  if (unchecked.length > 0) {
    const { pulls, cost } = await pullCommits(
      client,
      unchecked.map(({ id }) => id),
    );
    spend(cost);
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
  const askSlow = ({ holders, commits }: SlowAsks, front: boolean) => {
    if (commits.size > 0 && affords(Math.ceil(commits.size / COMMITS_A_STEP), front)) {
      walk.waitsFor(commits.keys());
      beside(
        pullCommits(client, [...commits.keys()]).then(({ pulls, cost }) => {
          spend(cost);
          walk.takeCommits([...commits.values()], pulls);
        }),
      );
    }
    for (const [after, asks] of Map.groupBy(holders.values(), (each) => each.after)) {
      if (!affords(Math.ceil(asks.length / COMMITS_A_STEP), front)) continue;
      walk.waitsFor(asks.map(commitKey));
      const ids = asks.map(({ id }) => id);
      beside(
        commitHolders(client, repo, ids, after).then(({ pages, cost }) => {
          spend(cost);
          walk.takeHolders(asks, pages);
        }),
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
    askSlow(next.slow.front, true);
    const more = await step(next.front, true);
    if (more) {
      walk.take(next.front, more);
      continue;
    }
    const rest =
      isNothing(next.rest) || !affords(pointsOf(next.rest), false) ? undefined : next.rest;
    if (!list.mergedTruncated) {
      const { length } = list.merged;
      // Those under the stack on screen first, and the others' once it's known which branches no open
      // pull request comes from.
      const inFront = ({ number }: OpenPullRequest) => next.inFront.has(number);
      const under = rest ? { ...list, pullRequests: list.pullRequests.filter(inFront) } : list;
      const looked = await lookUpMerged(client, repo, under, walk.carried, rules, ask.now, lookups);
      lookups -= looked;
      if (looked > 0) spend(Math.ceil(looked / 10));
      list.mergedTruncated = under.mergedTruncated;
      walk.lookedUp(list);
      // A merged layer leads further down, and to what else is on its branch.
      if (list.merged.length > length) continue;
    }
    const branches =
      rules.unavailable === undefined
        ? []
        : branchesToCheck(list).filter((branch) => !walk.checkedBranches.has(branch));
    if (branches.length > 0 && checks > 0) {
      const checked = branches.slice(0, checks);
      checks -= checked.length;
      const found = await checkTrunks(client, repo, rules, checked);
      for (const branch of checked) walk.checkedBranches.add(branch);
      if (found.rulesets.length > rules.rulesets.length) {
        rules = found;
        ruled = true;
        continue;
      }
    }
    if (!next.frontReading && rest === undefined) askSlow(next.slow.rest, false);
    if (rest !== undefined || pending.size > 0) {
      // The stack on screen is as good as known, while the rest is still to come.
      if (next.shown !== undefined && next.shown !== told && !(stands && next.frontReading)) {
        told = next.shown;
        ask.part?.(walk.soFar(next), rules);
      }
      const other = rest && (await step(rest, false));
      if (rest && other) walk.take(rest, other);
      else await Promise.race(pending);
      continue;
    }
    // Some of it came in while the merged ones were looked up.
    if (answered !== asOf) continue;
    walk.finish(next, short);
    return { list, rules: ruled ? rules : undefined, kept: walk };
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
  readonly #missed = new Map<string, number>();
  /** Those that changed since they were read, to read again. */
  readonly #again = new Map<string, number>();
  /** Every open pull request found, by number, as last read. */
  readonly #open = new Map<number, OpenPullRequest>();
  /** Each side of a branch asked about, by {@link sideKey}, with what its next page comes after. */
  readonly #sides = new Map<string, string | undefined>();
  /** Who holds each commit asked about, by SHA. */
  readonly #holders = new Map<string, Held>();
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
  /** The merged pull requests looked up by their branches, and what was looked up. */
  #merged: readonly MergedPullRequest[] = [];
  #lookups: OpenPullRequestList['lookups'] = [];
  #mergedTruncated = false;
  /** The list whose lookups of merged pull requests carry over. */
  #carried: OpenPullRequestList | undefined;
  /** What it found, once it's done. */
  #list: OpenPullRequestList = EMPTY;
  #told: string | undefined;

  constructor(
    { seeds, front, carry, rules }: NeighboursAsk,
    known: OpenPullRequestList | undefined,
  ) {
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
    for (const [key, next] of kept.#sides) walk.#sides.set(key, next);
    for (const [oid, held] of kept.#holders) {
      if (!held.unread) walk.#holders.set(oid, { ...held, holders: new Map(held.holders) });
    }
    for (const [number, all] of kept.#commits) if (all.whole) walk.#commits.set(number, all);
    for (const [number, head] of kept.#heads) walk.#heads.set(number, head);
    for (const number of kept.#beside) walk.#beside.add(number);
    for (const branch of kept.checkedBranches) walk.checkedBranches.add(branch);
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

  /** Takes in what a step that asked `asks` read. */
  take(asks: Asks, step: NeighbourStep): void {
    this.#defaultBranch = step.defaultBranch;
    const given = new Set(step.pulls.map(({ id }) => id));
    for (const id of asks.ids) {
      if (!given.has(id)) this.#missed.set(id, (this.#missed.get(id) ?? 0) + 1);
      if (given.has(id) || this.#isMissing(id)) this.#again.delete(id);
    }
    for (const read of step.pulls) {
      this.#pulls.set(read.id, read);
      if (read.pull.kind === 'open') this.#open.set(read.number, read.pull.pr);
      else this.#open.delete(read.number);
    }
    for (const { ask, next, pullRequests } of step.branches) {
      this.#sides.set(sideKey(ask), next);
      for (const pr of pullRequests) {
        // Read by its ID, it's as it was then, open or not.
        if (!this.#pulls.has(pr.id)) this.#open.set(pr.number, pr);
      }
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
      const before = this.#holders.get(ask.oid);
      const holders = new Map(before?.holders);
      for (const holder of page.holders) holders.set(holder.id, holder);
      const unread = page.unread || before?.unread === true;
      this.#holders.set(ask.oid, { holders, next: page.next, unread });
    }
  }

  /** Takes in every commit of `asked`. */
  takeCommits(asked: readonly OpenPullRequest[], pulls: ReadonlyMap<string, PullCommitList>): void {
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
        if (open || read)
          this.#pulls.set(id, { id, number, pull: { kind: 'closed' }, inStack: [] });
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
    const { list, trunk, landed, merged, unread, missing, onSeeds } = this.#found(rules);
    const [front, rest] = [nothingAsked(), nothingAsked()];
    const slow = { front: nothingSlow(), rest: nothingSlow() };
    if (list.pullRequests.length > MAX_OPEN_PULL_REQUESTS) {
      const isSeed = (pr: OpenPullRequest) => list.around.includes(pr.number);
      const others = list.pullRequests.filter((pr) => !isSeed(pr));
      list.pullRequests = [...list.pullRequests.filter(isSeed), ...others]
        .slice(0, MAX_OPEN_PULL_REQUESTS)
        .toSorted(byCreation);
      list.truncated = true;
      const [inFront, frontReading, shown] = [new Set<number>(), false, undefined];
      return { list, front, rest, slow, inFront, frontReading, shown, landed };
    }
    const leftOut = new Set(missing);
    const stacks = stacksIn(list, rules);
    const { line, up, below } = placed(
      stacks,
      this.#seeds.flatMap(({ number }) => [number, ...(onSeeds.get(number) ?? [])]),
    );
    const own = this.#front?.number;
    const shown = placed(stacks, own === undefined ? [] : [own, ...(onSeeds.get(own) ?? [])]);
    const isShown = (number: number) => number === own || shown.line.has(number);
    const asksOf = (number: number) => (isShown(number) ? front : rest);

    const found = new Set(
      [...list.pullRequests, ...[...unread.values()].map(({ pull }) => pull)].map(
        ({ number }) => number,
      ),
    );
    for (const number of this.#beside) if (!found.has(number)) this.#beside.delete(number);
    for (const [id, number] of this.#again) this.#askFor(front, id, number);
    for (const { id, number } of this.#seeds) this.#askFor(asksOf(number), id, number);
    for (const pr of this.#expected) {
      const asks = this.#expectedFront.has(pr.number) ? front : rest;
      this.#askFor(asks, pr.id, pr.number);
      this.#askBranches(asks, new Set(), branchesOf(pr), trunk, false);
    }
    const few = list.pullRequests.length < MAX_PAGED;
    for (const branches of landed) {
      this.#askBranches(asksOf(branches.number), leftOut, branches, trunk, few);
    }
    const followed: OpenPullRequest[] = [];
    for (const pr of list.pullRequests) {
      const { number } = pr;
      if (!line.has(number) && !this.#mayFollow(number, line)) {
        leftOut.add(number);
        continue;
      }
      followed.push(pr);
      // Only its own answer names the other layers of its GitHub stack.
      if (pr.stackEntry) this.#askFor(asksOf(number), pr.id, number);
      this.#askBranches(asksOf(number), leftOut, branchesOf(pr), trunk, few || up.has(number));
    }
    for (const [id, { pull, from }] of unread) {
      const near = [...from].some((number) => line.has(number) || !this.#open.has(number));
      if (near || this.#mayFollow(pull.number, line)) {
        const asks = [...from].some(isShown) ? front : rest;
        asks.ids.add(id);
        for (const number of from) asks.around.add(number);
      } else for (const number of from) leftOut.add(number);
    }

    const taken = new Set<string>();
    for (const number of below) {
      const pr = this.#open.get(number);
      if (!pr) continue;
      const state = this.#askTaken(slow[shown.below.has(number) ? 'front' : 'rest'], pr, taken);
      if (state === 'reading') list.commits.reading.push(number);
      if (state === 'unread' || missing.has(number)) list.commits.unread.push(number);
    }
    this.#taken = taken;
    let commits = this.#holders.size + slow.front.holders.size + slow.rest.holders.size;
    const others = followed.filter(({ number }) => !below.has(number));
    const nearest = others.toSorted(
      (a, b) => Number(line.has(b.number)) - Number(line.has(a.number)),
    );
    for (const pr of [...merged, ...nearest]) {
      for (const commit of commitsOf(pr)) {
        const held = this.#holders.get(commit.oid);
        if (held?.next !== undefined || held?.unread === true) leftOut.add(pr.number);
        if (held || slow.front.holders.has(commit.oid) || slow.rest.holders.has(commit.oid))
          continue;
        if (commits >= MAX_COMMITS) {
          leftOut.add(pr.number);
          break;
        }
        commits += 1;
        const ask = { ...commit, after: undefined };
        if (!this.#waiting.has(commitKey(ask))) slow.rest.holders.set(commit.oid, ask);
      }
    }
    for (const number of list.commits.unread) leftOut.add(number);
    list.leftOut = inOrder(leftOut);
    const { reading, unread: unknown } = list.commits;
    list.commits = { reading: inOrder(reading), unread: inOrder(unknown) };
    const ofFront = (numbers: readonly number[]) => numbers.filter((each) => shown.below.has(each));
    const frontReading = ofFront(reading).length > 0;
    return {
      list,
      front,
      rest,
      slow,
      inFront: shown.line,
      frontReading,
      shown:
        own === undefined
          ? undefined
          : JSON.stringify([own, inOrder(shown.line), frontReading, inOrder(ofFront(unknown))]),
      landed,
    };
  }

  /**
   * What's known, as {@link Next} has it, while the rest is still being read: the list of the pull
   * requests whose stacks are found already.
   */
  soFar({ list, rest }: Next): OpenPullRequestList {
    const around = list.around.filter((number) => {
      const seed = this.#seeds.find((each) => each.number === number);
      if (!seed || !(this.#pulls.has(seed.id) || this.#isMissing(seed.id))) return false;
      return number === this.#front?.number || !rest.around.has(number);
    });
    return { ...list, around, partial: true };
  }

  /**
   * Keeps what {@link Next} found as what the read did, for the next one, and nothing that isn't
   * around the seeds: what changes there from now on goes unheard. `short` says that some of it
   * couldn't be asked about.
   */
  finish({ list, shown, landed }: Next, short: boolean): void {
    if (short) list.leftOut = inOrder([...list.leftOut, ...list.around]);
    const { reading, unread } = list.commits;
    list.commits = { reading: [], unread: inOrder([...unread, ...reading]) };
    this.#list = list;
    this.#told = shown;
    const numbers = new Set([...list.pullRequests, ...list.merged].map(({ number }) => number));
    for (const seed of this.#seeds) numbers.add(seed.number);
    for (const number of this.#open.keys()) if (!numbers.has(number)) this.#open.delete(number);
    for (const [id, { number }] of this.#pulls) if (!numbers.has(number)) this.#pulls.delete(id);
    for (const number of this.#commits.keys()) {
      if (!numbers.has(number)) this.#commits.delete(number);
    }
    const sides = new Set(
      [...list.pullRequests.map(branchesOf), ...landed].flatMap(({ head, base }) => [
        ...(head === undefined ? [] : [sideKey({ side: 'onto', branch: head })]),
        ...(base === undefined ? [] : [sideKey({ side: 'from', branch: base })]),
      ]),
    );
    for (const key of this.#sides.keys()) if (!sides.has(key)) this.#sides.delete(key);
    const oids = new Set(this.#taken);
    for (const pr of [...list.pullRequests, ...list.merged]) {
      for (const node of pr.commits.nodes ?? []) if (node) oids.add(node.commit.oid);
    }
    for (const oid of this.#holders.keys()) if (!oids.has(oid)) this.#holders.delete(oid);
  }

  /**
   * Asks who holds each commit of `pr`, which a merge may take, in full, adding them to `taken`. Says
   * whether some of it is still to come, or GitHub gave no full answer.
   */
  #askTaken(
    asks: SlowAsks,
    pr: OpenPullRequest,
    taken: Set<string>,
  ): 'read' | 'reading' | 'unread' {
    const all = this.#commits.get(pr.number);
    const known = all?.head === pr.headRefOid ? all : undefined;
    const few = commitsOf(pr);
    const whole = few.length >= pr.commits.totalCount;
    let state: 'read' | 'reading' | 'unread' = 'read';
    if (!whole && !known) {
      state = 'reading';
      if (!this.#waiting.has(pr.id)) asks.commits.set(pr.id, pr);
    }
    let unread = !whole && known?.whole === false;
    for (const commit of !whole && known && known.commits.length > 0 ? known.commits : few) {
      taken.add(commit.oid);
      const held = this.#holders.get(commit.oid);
      if (held?.unread) unread = true;
      if (held && held.next === undefined) continue;
      state = 'reading';
      const ask = { ...commit, after: held?.next };
      if (!this.#waiting.has(commitKey(ask))) asks.holders.set(commit.oid, ask);
    }
    return state === 'reading' ? state : unread ? 'unread' : 'read';
  }

  /** Asks for the pull request whose node ID is `id`, unless it's read. */
  #askFor(asks: Asks, id: string, number: number): void {
    if (!this.#again.has(id) && (this.#pulls.has(id) || this.#isMissing(id))) return;
    asks.ids.add(id);
    asks.around.add(number);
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
   * each while there's one, if `paged`; `leftOut` hears of one with more. No pull request is a layer
   * on a trunk, or under one.
   */
  #askBranches(
    asks: Asks,
    leftOut: Set<number>,
    { number, head, base }: Branches,
    trunk: (branch: string) => boolean,
    paged: boolean,
  ): void {
    const sides: BranchAsk[] = [];
    if (base !== undefined) sides.push({ side: 'from', branch: base });
    if (head !== undefined) sides.push({ side: 'onto', branch: head });
    for (const side of sides) {
      if (trunk(side.branch)) continue;
      const key = sideKey(side);
      const after = this.#sides.get(key);
      if (this.#sides.has(key)) {
        if (after === undefined) continue;
        if (!paged) {
          leftOut.add(number);
          continue;
        }
      }
      asks.branches.set(key, { ...side, after });
      asks.around.add(number);
    }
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
    const visitMerged = (pr: MergedPullRequest, id?: string, seed = false) => {
      if (merged.has(pr.number)) return;
      merged.set(pr.number, pr);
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
      else if (pull?.kind === 'merged') visitMerged(pull.pr, id, true);
      else {
        // Closed, not read yet, or GitHub no longer shows it: what's on it still is.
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
          if (each.headRefName === base && !each.isCrossRepository) visitMerged(each);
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
      for (const other of [...holders, ...inStack]) {
        const known = this.#pulls.get(other.id)?.pull;
        const listed = this.#open.get(other.number);
        if (listed) near.push(listed);
        else if (known?.kind === 'merged') {
          if (isBeside(known.pr, pr)) visitMerged(known.pr, other.id);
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
      missing,
      onSeeds,
    };
  }

  /** `pr` with every commit it has, once they're read. */
  #withAllCommits(pr: OpenPullRequest): OpenPullRequest {
    const all = this.#commits.get(pr.number);
    if (!all || all.head !== pr.headRefOid || all.commits.length === 0) return pr;
    const nodes = all.commits.map((commit) => ({ commit }));
    return { ...pr, commits: { ...pr.commits, nodes } };
  }

  /**
   * The other pull requests that hold one of the latest commits of `pr`, numbered `number`, as far as
   * GitHub was asked: open or merged, but not one whose merge only brought in the commit; and the
   * branches of those merged into its own that are still there.
   */
  #holdersOf(
    number: number,
    pr: OpenPullRequest | MergedPullRequest | undefined,
  ): { holders: readonly Neighbour[]; mergedIn: ReadonlySet<string> } {
    const holders = new Map<string, Neighbour>();
    const mergedIn = new Set<string>();
    const own = pr && !pr.isCrossRepository ? pr.headRefName : undefined;
    const all = this.#commits.get(number)?.commits ?? [];
    const oids = new Set([...all, ...(pr ? commitsOf(pr) : [])].map(({ oid }) => oid));
    for (const oid of pr ? oids : []) {
      for (const holder of this.#holders.get(oid)?.holders.values() ?? []) {
        if (holder.number === number) continue;
        if (holder.state === 'open') holders.set(holder.id, holder);
        else if (own !== undefined && holder.base === own && !holder.fromFork) {
          if (holder.branch !== undefined) mergedIn.add(holder.branch);
        } else if (![oid, holder.head].includes(holder.mergedAs ?? oid)) {
          holders.set(holder.id, holder);
        }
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

function nothingAsked(): Asks {
  return { ids: new Set(), branches: new Map(), around: new Set() };
}

function nothingSlow(): SlowAsks {
  return { holders: new Map(), commits: new Map() };
}

function isNothing({ ids, branches }: Asks): boolean {
  return ids.size === 0 && branches.size === 0;
}

/** How many points a step that asks `asks` takes, about: a request is one, and so is a longer page. */
function pointsOf({ ids, branches }: Asks): number {
  const further = [...branches.values()].filter(({ after }) => after !== undefined).length;
  return stepRequests(ids.size, branches.size - further) + further;
}

/** `numbers`, each once, lowest first. */
function inOrder(numbers: Iterable<number>): number[] {
  return [...new Set(numbers)].toSorted((a, b) => a - b);
}

function sideKey({ side, branch }: Pick<BranchAsk, 'side' | 'branch'>): string {
  return `${side} ${branch}`;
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

/**
 * Whether `merged` was a layer beside `pr`: it merged into its branch, is in its GitHub stack, or
 * holds a commit of `pr`'s that never landed as it was. One merged as it was is history to those
 * above it, as any commit of their base branch is. GitHub also names a merged pull request for the
 * commits a rebase made of its own.
 */
function isBeside(
  merged: MergedPullRequest,
  pr: OpenPullRequest | MergedPullRequest | undefined,
): boolean {
  if (pr === undefined) return true;
  if (merged.baseRefName === branchesOf(pr).head) return true;
  const stack = merged.stackEntry?.stack?.number;
  if (stack !== undefined && stack === pr.stackEntry?.stack?.number) return true;
  if (headInBase(merged.headRefOid, merged.mergeCommit)) return false;
  const own = new Set((merged.commits.nodes ?? []).map((node) => node?.commit.oid));
  return (pr.commits.nodes ?? []).some((node) => own.has(node?.commit.oid));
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
