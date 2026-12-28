// Where the diff of the layer on screen starts, as the stacks feature works it out from its
// repository's stacks: with the layer below it, for a layer whose own changes start there rather
// than at its base branch. It's set before the layer's diff is first drawn, and once the diff is
// drawn a new start is only offered, in a banner, so nothing moves under the reader. A diff drawn
// from what Lo saved starts anew once, as GitHub says which base it's on: where the layer starts is
// set with that. Nothing here calls Electron.

import { openPullRequest, type OpenPullRequestList } from '@lo/github';
import { layerStart, type LayerStart, type PullRequest, type Stacks } from '@lo/stacks';

import type { PullState } from '../../tab/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { Note, Offer } from '../contract.ts';

/** A layer on screen, as where its diff starts is worked out for it. */
export interface StartView {
  /** Its pull request. */
  readonly number: number;
  /** The head on screen, once known. */
  readonly head: string | undefined;
  /** The commit its diff starts from now, unless it starts at its base branch. */
  readonly compareFrom: string | undefined;
  /** Whether its diff has been drawn since it was last told where to start. */
  readonly drawn: boolean;
  /** Whether its local copy couldn't get `compareFrom`, so its diff starts at its base branch. */
  readonly missing: boolean;
  /** Its pull request's state, as the tab has it. */
  readonly state?: PullState | undefined;
  /** How its diff's start stands while it's where Lo saved it was. */
  readonly start?: PullTabInfo['start'];
  /** The head branch of the layer below it, as far as where its diff starts says. */
  readonly below?: string | undefined;
  /** Whether the pull requests merged from that branch have been looked up. */
  readonly looked?: boolean | undefined;
}

/** A repository's stacks, and what they were found among. */
export interface StartForest {
  readonly stacks: Stacks;
  /** The pull requests they were found among, as `@lo/stacks` takes them. */
  readonly prs: readonly PullRequest[];
  /** The open pull requests, as listed. */
  readonly list: OpenPullRequestList;
  /** When they were last confirmed, in milliseconds since the Unix epoch. */
  readonly listedAt: number;
}

/** What to do about where a layer's diff starts. */
export interface StartPlan {
  /** Where its stack says its own changes start, when that's known for the head on screen. */
  readonly start: LayerStart | undefined;
  /**
   * The commit to start its diff from now, before it's drawn, or as it starts anew: `null` for its
   * base branch, or nothing to leave it as it is.
   */
  readonly set: string | null | undefined;
  /** A start that came after its diff was drawn, offered in a banner. */
  readonly offer: Offer | undefined;
  /** Why its diff doesn't start where its stack says. */
  readonly note: Note | undefined;
  /** Whether where it starts waits for the open pull requests to be listed again. */
  readonly stale?: boolean | undefined;
  /** Whether where it starts waits for the pull requests merged from its `below` to be looked up. */
  readonly look?: boolean | undefined;
}

/**
 * Where the diff of `view` starts, from `forest`, its repository's stacks: `@lo/stacks`' `layerStart`
 * for its head, when that's the head on screen, so the start is never another head's. While the
 * diff isn't drawn the start is set; once it's drawn a different one is offered. While that isn't
 * known for the head on screen, as when the open pull requests were listed before a push, the diff
 * starts where it did, drawn or not: not knowing the stack is no reason to move it. `kept` is the
 * start set last, which names the layer it was set for. A diff that starts where Lo saved it did
 * goes on doing so, drawn or not, until it starts anew.
 */
export function planStart(
  view: StartView,
  forest: StartForest | undefined,
  kept: LayerStart | undefined,
): StartPlan {
  const start = forest && startOf(view, forest);
  const none = { start, set: undefined, offer: undefined, note: undefined };
  if (view.start?.kind === 'saved') {
    const known = start?.kind === 'baseBranch' ? undefined : start?.commit;
    return view.drawn || view.compareFrom !== undefined ? none : { ...none, set: known };
  }
  if (view.start) return { ...none, ...startAnew(view, view.start, start, forest) };
  if (!forest || !start) return none;
  const commit = start.kind === 'baseBranch' ? undefined : start.commit;
  if (startsThere(view, start)) {
    return view.missing ? { ...none, note: missingNote(start) } : none;
  }
  if (lostBelow(view, start, forest)) return { ...none, look: true };
  if (!view.drawn) return { ...none, set: commit ?? null };
  return { ...none, offer: offerOf(view, start, kept, forest.prs) };
}

/**
 * Whether `view`'s diff already starts at `start`. A layer compared with its base branch's tip
 * already starts where GitHub's diff does, as when it was retargeted onto the layer below's branch.
 */
function startsThere({ compareFrom }: StartView, start: LayerStart): boolean {
  if (start.kind !== 'baseBranch') return start.commit === compareFrom;
  return compareFrom === undefined || start.tip === compareFrom;
}

/**
 * Whether the stack has `view` start at its base branch only because nothing says what came of the
 * layer below it: the pull requests listed hold none from its branch, as only the last few merged
 * are, and those merged from it haven't been looked up. A squash-merged one's changes would show as
 * the layer's own.
 */
function lostBelow(
  { below, looked, compareFrom }: StartView,
  start: LayerStart | undefined,
  { prs }: StartForest,
): boolean {
  if (below === undefined || looked) return false;
  if (start && start.kind !== 'baseBranch') return false;
  // On that branch itself, or at the commit its diff starts from, it starts where it did.
  if (start && (start.branch === below || start.tip === compareFrom)) return false;
  return !prs.some(({ headRef }) => headRef === below);
}

/** The head branch of the layer below that `start` leaves the changes of out, as `prs` name it. */
export function branchBelow(
  start: LayerStart | undefined,
  prs: readonly PullRequest[],
): string | undefined {
  if (!start || start.kind === 'baseBranch') return undefined;
  const number = start.kind === 'sharedCommits' ? start.below : start.merged;
  return prs.find((pr) => pr.number === number)?.headRef;
}

/**
 * Where a diff drawn from what Lo saved starts anew, now GitHub has said at `at` that `view`'s head
 * is on `base`: where its stack has it `start`, whatever is drawn, once the stack is known with it
 * there, and what came of the layer it sat on. Until then it goes on starting where it did.
 */
function startAnew(
  view: StartView,
  { base, at }: { readonly base: string; readonly at: number },
  start: LayerStart | undefined,
  forest: StartForest | undefined,
): Pick<StartPlan, 'set' | 'stale' | 'look'> {
  const left: Pick<StartPlan, 'set'> = { set: view.compareFrom ?? null };
  // One that merged or closed is in no list, and its layers below have nothing more to say.
  if (view.state === 'merged' || view.state === 'closed') return left;
  if (!forest) return { set: undefined };
  const listed = openPullRequest(forest.list, view.number);
  if (listed?.headRefOid === view.head && listed?.baseRefName === base) {
    if (lostBelow(view, start, forest)) return { set: undefined, look: true };
    if (start && startsThere(view, start)) return left;
    return { set: start === undefined || start.kind === 'baseBranch' ? null : start.commit };
  }
  if (forest.listedAt < at) return { set: undefined, stale: true };
  // Listed since, it's one of those left out; or else GitHub has more to say of it than the tab
  // has heard.
  return listed === undefined ? left : { set: undefined };
}

/** Where `view`'s own changes start, if its head on screen is the one its stack was found with. */
function startOf(view: StartView, { stacks, prs, list }: StartForest): LayerStart | undefined {
  const listed = openPullRequest(list, view.number);
  if (view.head === undefined || listed?.headRefOid !== view.head) return undefined;
  return layerStart(stacks, prs, view.number);
}

/** The banner that offers `start` for `view`, whose diff starts elsewhere. */
function offerOf(
  view: StartView,
  start: LayerStart,
  kept: LayerStart | undefined,
  prs: readonly PullRequest[],
): Offer {
  const layer = `#${view.number}`;
  // Compared with another layer's commit already, it's now on this one.
  if (start.kind !== 'baseBranch' && view.compareFrom !== undefined) {
    const below = start.kind === 'sharedCommits' ? start.below : start.merged;
    return {
      title: `${layer} is now based on #${below}`,
      action: `Hide #${below}’s changes`,
      commit: start.commit,
    };
  }
  switch (start.kind) {
    case 'sharedCommits':
      return {
        title: `This diff includes #${start.below}’s changes`,
        action: `Hide #${start.below}’s changes`,
        commit: start.commit,
      };
    case 'needsRebase':
      return {
        title: `This diff includes #${start.merged}’s merged changes`,
        action: `Hide #${start.merged}’s changes`,
        commit: start.commit,
      };
    case 'baseBranch': {
      const below =
        view.compareFrom === undefined ? undefined : sittingOn(view.compareFrom, kept, prs);
      return {
        title:
          below === undefined
            ? `${layer} is no longer based on the layer below`
            : `${layer} is no longer based on #${below}`,
        action: `Compare with ${start.branch}`,
        commit: null,
      };
    }
    default:
      start satisfies never;
      throw new Error(`A start Lo doesn’t know: ${JSON.stringify(start)}.`);
  }
}

/**
 * The pull request a layer compared with `commit` sat on: the one the start set last names, else
 * the open one whose head it is, else one that lists it.
 */
function sittingOn(
  commit: string,
  kept: LayerStart | undefined,
  prs: readonly PullRequest[],
): number | undefined {
  if (kept && kept.kind !== 'baseBranch' && kept.commit === commit) {
    return kept.kind === 'sharedCommits' ? kept.below : kept.merged;
  }
  const open = prs.filter((pr) => pr.state.kind === 'open');
  return (
    open.find((pr) => pr.headOid === commit)?.number ??
    prs.find((pr) => pr.headOid === commit || pr.commits.includes(commit))?.number
  );
}

/** What the stack says when the local copy couldn't get the commit `view` is compared with. */
function missingNote(start: LayerStart): Note | undefined {
  switch (start.kind) {
    case 'sharedCommits':
      return { kind: 'start', text: `This diff includes #${start.below}’s changes.` };
    case 'needsRebase':
      return { kind: 'start', text: `This diff includes #${start.merged}’s merged changes.` };
    case 'baseBranch':
      return undefined;
    default:
      start satisfies never;
      throw new Error(`A start Lo doesn’t know: ${JSON.stringify(start)}.`);
  }
}
