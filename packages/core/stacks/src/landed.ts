/**
 * Stacks whose layers merged or closed (`docs/design.md`, "After a merge"): which pull requests a
 * layer sat on, from what GitHub keeps of them, and the whole tree of a stack, its layers that
 * landed among those the forest has open. Reading a pull request's stack follows it up and down, so
 * it reads here.
 *
 * {@link findStacks} finds the stacks among open pull requests, and merging, converting and where a
 * diff starts go by those alone. Nothing here changes them.
 */

import {
  BELOW_A_REQUEST,
  GithubError,
  ownRecord,
  recordsAbove,
  recordsBelow,
  type GithubClient,
  type ReadKind,
  type RecordedPull,
  type RepoRef,
} from '@lo/github';

import { layerOf, stackOf, type Stacks } from './stacks.ts';
import { isTrunk, type Trunks } from './trunks.ts';

/** The most pull requests read while looking for the layers above one that merged or closed. */
export const MAX_SEARCHED = 300;
/** The most head branches looked up for the layers below one. */
export const MAX_LOOKED_UP = 20;
/** The most layers kept of a stack. */
export const MAX_LAYERS = 100;
/**
 * How long after a stack's last layer merged or closed a read of it settles, in milliseconds:
 * GitHub's search takes a while to say what changed.
 */
export const SETTLES_AFTER = 60 * 60 * 1000;
/** How far apart two events of one merge can be, in milliseconds. */
const TOGETHER = 60_000;
/** How many of a pull request's commits are read: one with as many may have more. */
const COMMITS_READ = 20;

/** What GitHub keeps of the stack a pull request is in, or was, as plain JSON. */
export interface StackRecord {
  /** The pull request it was read for. */
  readonly number: number;
  readonly defaultBranch: string | null;
  /** The stack's layers, open, merged and closed, its own among them. */
  readonly pulls: readonly RecordedPull[];
  /** Whether the search for layers stopped at its limit, so some may be missing. */
  readonly limited: boolean;
  /** Why the search for layers failed part of the way, if it did: it's tried again after a wait. */
  readonly failed: string | null;
}

/**
 * What GitHub keeps of a pull request's stack. A stack whose every layer merged or closed changes
 * no more, so it's read once, and not again on the 5-minute refresh. A push, a merge, a close and a
 * retarget of the pull request itself read it again.
 */
export const STACK_RECORD: ReadKind<StackRecord> = {
  name: 'StackRecord',
  watched: ['/state', '/headRefOid', '/baseRefName', '/revisionEvents/filteredCount'],
  complete: (record) => record.failed === null,
  settled: (record, fetchedAt) =>
    record.pulls.every(({ endedAt }) => endedAt !== null && fetchedAt - endedAt >= SETTLES_AFTER),
};

/** Whether `pull` merged or closed. */
export function isOver(pull: RecordedPull): boolean {
  return pull.state === 'merged' || pull.state === 'closed';
}

/** A branch a pull request was on, and for how long. */
interface Span {
  readonly branch: string;
  readonly from: number;
  readonly to: number;
  /** How it left the branch: not yet, or once it merged or closed there. */
  readonly left: 'automatic' | 'byHand' | undefined;
}

/** The branches `pull` was on, first to last. */
function spansOf(pull: RecordedPull): Span[] {
  const spans: Span[] = [];
  let from = pull.createdAt;
  for (const move of pull.moves) {
    spans.push({
      branch: move.branch,
      from,
      to: move.at,
      left: move.automatic ? 'automatic' : 'byHand',
    });
    from = move.at;
  }
  spans.push({ branch: pull.base, from, to: pull.endedAt ?? Infinity, left: undefined });
  return spans;
}

/** `trunks`, with the protection rules on the branches `pulls` are on. */
export function trunksWith(trunks: Trunks, pulls: readonly RecordedPull[]): Trunks {
  const rules = pulls.flatMap((pull) => pull.baseRule ?? []);
  return { ...trunks, protected: [...new Set([...trunks.protected, ...rules])] };
}

/**
 * What each of `pulls` sits on among them, or sat on until it landed, by the first of these that
 * says:
 *
 * - a GitHub stack: the next layer down that's among them, open, merged or closed;
 * - its base branch, or one it was on before: the pull request from that branch, open at the same
 *   time as it was on it. The first branch it was on counts first, since GitHub moves a layer down
 *   as the one below merges. One it left counts once the pull request from it was over, so one
 *   opened on the wrong branch doesn't;
 * - its commits: a merged pull request whose head it still lists, into the branch its stack is on.
 *
 * One from a trunk, as a release is, has nothing on it, and one never sits on itself, through
 * others or not.
 */
export function recordedLinks(pulls: readonly RecordedPull[], trunks: Trunks): Map<number, number> {
  const all = trunksWith(trunks, pulls);
  const trunk = (branch: string) => isTrunk(all, branch);
  const byHead = Map.groupBy(
    pulls.filter((pull) => pull.headInBaseRepo && !trunk(pull.head)),
    (pull) => pull.head,
  );
  const byCommit = Map.groupBy(
    pulls.filter((pull) => pull.state === 'merged' && !(pull.headInBaseRepo && trunk(pull.head))),
    (pull) => pull.headOid,
  );
  const byStack = Map.groupBy(
    pulls.filter((pull) => pull.nativeStack !== null),
    (pull) => pull.nativeStack?.stack,
  );
  const numbered = new Map(pulls.map((pull) => [pull.number, pull]));
  const links = new Map<number, number>();

  const inStack = (pull: RecordedPull): number | undefined => {
    const entry = pull.nativeStack;
    if (!entry) return undefined;
    const below = (byStack.get(entry.stack) ?? []).filter(
      ({ nativeStack }) => (nativeStack?.position ?? Infinity) < entry.position,
    );
    return below.toSorted(
      (a, b) => (b.nativeStack?.position ?? 0) - (a.nativeStack?.position ?? 0),
    )[0]?.number;
  };
  const onBranch = (pull: RecordedPull): number | undefined => {
    for (const span of spansOf(pull)) {
      const from = (byHead.get(span.branch) ?? []).filter((below) => {
        if (below.number === pull.number) return false;
        const over = below.endedAt ?? Infinity;
        if (below.createdAt > span.to + TOGETHER || over < span.from - TOGETHER) return false;
        if (span.left === undefined) return true;
        if (span.left === 'automatic' && below.state !== 'merged') return false;
        return over <= span.to + TOGETHER;
      });
      const newest = from.toSorted((a, b) => b.createdAt - a.createdAt || b.number - a.number)[0];
      if (newest) return newest.number;
    }
    return undefined;
  };
  const byCommits = (pull: RecordedPull): number | undefined => {
    for (const oid of pull.commits.toReversed()) {
      if (oid === pull.headOid) continue;
      const below = (byCommit.get(oid) ?? []).find(
        (each) =>
          each.number !== pull.number &&
          rootOf(each.number) === pull.base &&
          // A merge commit puts its head in the branch, where a later one finds it as history.
          (!each.headInBase || pull.createdAt <= (each.endedAt ?? 0) + TOGETHER),
      );
      if (below) return below.number;
    }
    return undefined;
  };
  /** The branch the layer that `number` sits on, down to the bottom, is on. */
  const rootOf = (number: number): string | undefined => {
    let at = number;
    for (let below = links.get(at); below !== undefined; below = links.get(at)) at = below;
    return numbered.get(at)?.base;
  };
  /** Whether `number` sits on `other`, directly or through others. */
  const sitsOn = (number: number, other: number): boolean => {
    for (let at: number | undefined = number; at !== undefined; at = links.get(at)) {
      if (at === other) return true;
    }
    return false;
  };
  const oldest = pulls.toSorted((a, b) => a.createdAt - b.createdAt || a.number - b.number);
  for (const rule of [inStack, onBranch, byCommits]) {
    for (const pull of oldest) {
      if (links.has(pull.number)) continue;
      const below = rule(pull);
      if (below !== undefined && !sitsOn(below, pull.number)) links.set(pull.number, below);
    }
  }
  return links;
}

/** The pull requests `links` joins to `number`, its own among them. */
function joined(links: ReadonlyMap<number, number>, number: number): Set<number> {
  const beside = new Map<number, number[]>();
  const join = (a: number, b: number) => {
    const list = beside.get(a);
    if (list) list.push(b);
    else beside.set(a, [b]);
  };
  for (const [above, below] of links) {
    join(above, below);
    join(below, above);
  }
  const found = new Set([number]);
  for (const each of found) for (const next of beside.get(each) ?? []) found.add(next);
  return found;
}

/**
 * Reads what GitHub keeps of the stack of pull request `number` in `repo`, whose trunks are
 * `trunks` as far as they're known. One in a GitHub stack is one request, which has every layer.
 * One that isn't follows its branches down, and the pull requests that were on a layer's, or still
 * hold its commits, up, as far as {@link MAX_SEARCHED}, {@link MAX_LOOKED_UP} and
 * {@link MAX_LAYERS} allow; `aside` is called before that, as a read someone waits on does.
 */
export async function readStackRecord(
  client: GithubClient,
  repo: RepoRef,
  number: number,
  trunks: Trunks,
  aside: () => void = () => undefined,
): Promise<StackRecord> {
  const own = await ownRecord(client, repo, number);
  const known: Trunks = {
    ...trunks,
    defaultBranch: own.defaultBranch ?? trunks.defaultBranch,
  };
  const read = new Map([[number, own.pull]]);
  const record = (
    pulls: Iterable<RecordedPull>,
    limited = false,
    failed: string | null = null,
  ) => ({
    number,
    defaultBranch: own.defaultBranch,
    pulls: [...pulls],
    limited,
    failed,
  });
  if (own.stack && own.stack.pulls.length > 0) {
    for (const pull of own.stack.pulls) read.set(pull.number, pull);
    return record(read.values());
  }
  aside();

  const kept = () => {
    const layers = joined(recordedLinks([...read.values()], known), number);
    return [...read.values()].filter((pull) => layers.has(pull.number)).slice(0, MAX_LAYERS);
  };
  const followed = new Set<number>();
  const lookedUp = new Set<string>();
  const stacks = new Set<number>();
  let searched = 0;
  let limited = false;
  let ids = own.broughtBy;
  try {
    for (;;) {
      const layers = kept();
      const next = layers.filter((pull) => !followed.has(pull.number));
      if (next.length === 0) return record(layers, limited || layers.length === MAX_LAYERS);
      for (const pull of next) followed.add(pull.number);
      const trunk = trunksWith(known, [...read.values()]);

      // Down: the branches they're on, and were on. One already followed up is read again, which
      // changes nothing.
      const branches = new Set(next.flatMap((pull) => spansOf(pull).map((span) => span.branch)));
      const wanted = [...branches].filter(
        (branch) => !lookedUp.has(branch) && !isTrunk(trunk, branch),
      );
      const room = wanted.slice(0, Math.max(0, MAX_LOOKED_UP - lookedUp.size));
      limited ||= room.length < wanted.length;
      for (const branch of room) lookedUp.add(branch);
      for (let start = 0; start < room.length || ids.length > 0; start += BELOW_A_REQUEST) {
        const batch = room.slice(start, start + BELOW_A_REQUEST);
        const found = await recordsBelow(
          client,
          repo,
          batch.length > 0 ? batch : [own.pull.base],
          ids,
        );
        ids = [];
        for (const pull of found) read.set(pull.number, pull);
      }

      // Each GitHub stack a layer of it is in, with every layer.
      for (const pull of next) {
        const stack = pull.nativeStack?.stack;
        if (stack === undefined || stacks.has(stack)) continue;
        stacks.add(stack);
        const entries = (await ownRecord(client, repo, pull.number)).stack?.pulls ?? [];
        for (const entry of entries) read.set(entry.number, entry);
      }

      // Up: those on each one's branch, and those open as it landed. One open itself has only
      // those on its branch, and nothing sits on a trunk's.
      for (const pull of next) {
        if (pull.headInBaseRepo && isTrunk(trunk, pull.head)) continue;
        if (!isOver(pull) && !pull.headInBaseRepo) continue;
        let after: string | undefined;
        do {
          if (searched >= MAX_SEARCHED) {
            limited = true;
            break;
          }
          const above = await recordsAbove(client, repo, pull, after, MAX_SEARCHED - searched);
          searched += above.read;
          limited ||= above.moreOnBranch;
          for (const each of above.pulls) read.set(each.number, each);
          after = above.next;
        } while (after !== undefined);
      }
    }
  } catch (error) {
    if (!(error instanceof GithubError) || error.stopsTheRead()) throw error;
    return record(kept(), limited, error.message);
  }
}

/** A layer of a whole stack, and the layer it sits on, if it sits on one. */
export interface WholeLayer {
  readonly number: number;
  readonly parent: number | undefined;
}

/** A stack with every layer Lo knows of it, open, merged and closed. */
export interface WholeStack {
  /** The branch its bottom layer is on, or was. */
  readonly root: string | undefined;
  /** Its layers, in the order `]s` walks them. */
  readonly layers: readonly WholeLayer[];
}

/** A layer a tab showed before, which a list left out since. */
export interface KeptLayer {
  readonly number: number;
  readonly parent: number | undefined;
  readonly createdAt: number;
}

/** What a whole stack is found among. */
export interface WholeInput {
  /** The stacks among the repository's open pull requests, once they're known. */
  readonly forest: Stacks | undefined;
  /** When each open pull request was made. */
  readonly createdAt: (number: number) => number | undefined;
  /** What's been read of the layers that landed, each pull request once. */
  readonly pulls: readonly RecordedPull[];
  /** What those sit on, as {@link recordedLinks} says. */
  readonly links: ReadonlyMap<number, number>;
  /** The layers shown before, which keep their place until a read says otherwise. */
  readonly kept: readonly KeptLayer[];
}

/**
 * The stack of pull request `number`, with every layer. An open layer sits where the forest has it,
 * on a layer that landed between it and that, if there is one; a layer that landed, where its record
 * has it; and one neither knows any more, where it was shown.
 */
export function wholeStack(number: number, input: WholeInput): WholeStack {
  const { forest, links } = input;
  const pulls = new Map(input.pulls.map((pull) => [pull.number, pull]));
  const kept = new Map(input.kept.map((layer) => [layer.number, layer]));
  const open = (each: number) => (forest ? layerOf(forest, each) : undefined);
  const exists = (each: number) => open(each) !== undefined || pulls.has(each) || kept.has(each);
  const landed = (each: number | undefined): each is number =>
    each !== undefined && open(each) === undefined && exists(each);
  /** Whether following records down from `from`, which landed, comes to `to`. */
  const reaches = (from: number, to: number): boolean => {
    const seen = new Set<number>();
    for (let at: number | undefined = from; at !== undefined && !seen.has(at);) {
      if (at === to) return true;
      seen.add(at);
      at = links.get(at) ?? kept.get(at)?.parent;
    }
    return false;
  };
  const parentOf = (each: number): number | undefined => {
    const layer = open(each);
    const link = links.get(each);
    const before = kept.get(each)?.parent;
    if (!layer) {
      if (link !== undefined && exists(link)) return link;
      return pulls.has(each) || before === undefined || !exists(before) ? undefined : before;
    }
    const below = layer.parent.kind === 'pr' ? layer.parent.number : undefined;
    const candidates = [link, layer.needsRebase?.merged, before];
    const between = candidates.find(
      (candidate): candidate is number =>
        landed(candidate) && (below === undefined || reaches(candidate, below)),
    );
    return between ?? below;
  };

  const parents = new Map<number, number>();
  const all = new Set([
    ...(forest ? Object.keys(forest.layers).map(Number) : []),
    ...pulls.keys(),
    ...kept.keys(),
  ]);
  for (const each of all) {
    const parent = parentOf(each);
    if (parent === undefined || parent === each) continue;
    let at: number | undefined = parent;
    while (at !== undefined && at !== each) at = parents.get(at);
    if (at === undefined) parents.set(each, parent);
  }
  const layers = joined(parents, number);
  let bottom = number;
  for (let at = parents.get(bottom); at !== undefined; at = parents.get(bottom)) bottom = at;

  const createdAt = (each: number) =>
    input.createdAt(each) ?? pulls.get(each)?.createdAt ?? kept.get(each)?.createdAt ?? 0;
  const above = Map.groupBy(
    [...layers].filter((each) => each !== bottom),
    (each) => parents.get(each),
  );
  const order: WholeLayer[] = [];
  const pending = [bottom];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    order.push({ number: each, parent: parents.get(each) });
    pending.push(
      ...(above.get(each) ?? [])
        .toSorted((a, b) => createdAt(a) - createdAt(b) || a - b)
        .toReversed(),
    );
  }
  return {
    root: (forest && stackOf(forest, bottom)?.root) ?? pulls.get(bottom)?.base,
    layers: order,
  };
}

/**
 * Whether `upper`, a layer on `lower`, still holds one of its commits, so a diff from where `lower`
 * starts to `upper`'s head shows both: one whose commits GitHub listed only some of is taken to.
 */
export function holds(upper: RecordedPull, lower: RecordedPull): boolean {
  if (upper.commits.length >= COMMITS_READ) return true;
  const own = new Set([...lower.commits, lower.headOid]);
  return own.has(upper.baseOid) || upper.commits.some((oid) => own.has(oid));
}
