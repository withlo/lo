// A run of a stack's layers, as one diff shows it: a chain, each layer sitting on the one before
// it, from where its bottom layer's own changes start to its top layer's head. Its layers may be
// open, merged or closed. Nothing here calls Electron or GitHub.

import type { RecordedPull } from '@lo/github';
import {
  broughtUpToDate,
  chain,
  holds,
  layerOf,
  layerStart,
  type PullRequest,
  type Stacks,
} from '@lo/stacks';

/** A run of layers to show as one diff. */
export interface Run {
  /** Its layers, bottom first, two or more. */
  readonly layers: readonly number[];
  /**
   * The commit its diff starts from: where its bottom layer's own changes start, as `layerStart`
   * says, which is its base branch's tip for a layer that starts there.
   */
  readonly start: string;
}

/** What a run is found among. */
export interface RunInput {
  /** The repository's stacks, once they're known, and the pull requests they were found among. */
  readonly forest: { readonly stacks: Stacks; readonly prs: readonly PullRequest[] } | undefined;
  /** What GitHub keeps of the stack's layers. */
  readonly pulls: readonly RecordedPull[];
  /** The layers from the stack's bottom to each of its layers, as its tree shows them. */
  readonly paths: readonly (readonly number[])[];
}

/** The commit layer `number`'s own changes start from, as a run from it starts. */
export function startCommit(
  stacks: Stacks,
  prs: readonly PullRequest[],
  number: number,
): string | undefined {
  const start = layerStart(stacks, prs, number);
  return start?.kind === 'baseBranch' ? start.tip : start?.commit;
}

/** What says which of a stack's layers one diff can show together. */
export interface Held {
  /** Whether layer `number` is open. */
  open(number: number): boolean;
  /** What GitHub keeps of layer `number`, unless it's open and was pushed to since. */
  pull(number: number): RecordedPull | undefined;
}

/** {@link Held}, by the open pull requests `prs` that `stacks` are among, and `pulls`. */
export function heldBy(
  stacks: Stacks | undefined,
  prs: readonly PullRequest[] | undefined,
  pulls: readonly RecordedPull[],
): Held {
  const heads = new Map(prs?.map((pr) => [pr.number, pr.headOid]));
  const read = new Map(pulls.map((pull) => [pull.number, pull]));
  const open = (number: number) => stacks !== undefined && layerOf(stacks, number) !== undefined;
  return {
    open,
    pull(number) {
      const pull = read.get(number);
      const head = open(number) ? heads.get(number) : undefined;
      return head === undefined || head === pull?.headOid ? pull : undefined;
    },
  };
}

/**
 * Why no one diff shows `layers`, a chain, bottom first, if none does. A layer rebased after the one
 * below it landed no longer holds that one's commits. And where the bottom one landed, so the diff
 * starts at the commit it was compared with, a layer brought up to date since has other pull
 * requests' changes too. A layer nothing is known of is taken to hold the one below it.
 */
function apart(layers: readonly number[], held: Held): string | undefined {
  for (const [index, number] of layers.entries()) {
    const under = layers[index - 1];
    if (under === undefined || held.open(under)) continue;
    const upper = held.pull(number);
    const lower = held.pull(under);
    if (upper && lower && !holds(upper, lower)) {
      return `#${number} no longer holds #${under}’s commits, so one diff can’t show both`;
    }
  }
  const [bottom] = layers;
  if (bottom === undefined || held.open(bottom)) return undefined;
  const below: RecordedPull[] = [];
  for (const number of layers) {
    const pull = held.pull(number);
    if (!pull) return undefined;
    if (below.length > 0 && broughtUpToDate(pull, below)) {
      return `#${number} has newer commits than #${bottom} started from, so one diff can’t show both`;
    }
    below.push(pull);
  }
  return undefined;
}

/** The lowest layer of `path`, bottom first, that one diff up to its top can start at. */
export function heldFrom(path: readonly number[], held: Held): number | undefined {
  return path.find((_, index) => apart(path.slice(index), held) === undefined);
}

/**
 * The commit a diff from layer `bottom` up starts at: where that layer's own changes do, its base
 * branch's tip or the commit it carries from below; or, for one that merged or closed, the commit
 * GitHub compares it with. None while that isn't known.
 */
export function startFrom(
  forest: { readonly stacks: Stacks; readonly prs: readonly PullRequest[] } | undefined,
  held: Held,
  bottom: number,
): string | undefined {
  return forest && held.open(bottom)
    ? startCommit(forest.stacks, forest.prs, bottom)
    : held.pull(bottom)?.baseOid;
}

/**
 * The run of layers from `a` to `b`, in either order, of the stack `input` describes, or why one diff
 * can't show them.
 */
export function runOf(input: RunInput, a: number, b: number): Run | { readonly why: string } {
  const { forest, pulls } = input;
  const layers = runAlong(input.paths, a, b) ?? (forest && chain(forest.stacks, a, b));
  if (!layers) {
    return { why: `#${b} isn’t above or below #${a}` };
  }
  const [bottom] = layers;
  if (bottom === undefined || layers.length < 2) {
    return { why: 'Select 2 layers or more' };
  }
  const held = heldBy(forest?.stacks, forest?.prs, pulls);
  const why = apart(layers, held);
  if (why !== undefined) return { why };
  const start = startFrom(forest, held, bottom);
  if (start !== undefined) return { layers, start };
  return {
    why: held.open(bottom)
      ? `#${bottom}’s base branch no longer exists`
      : `#${bottom}’s commits aren’t known yet`,
  };
}

/** The layers from `a` to `b`, in either order, along one of `paths`. */
function runAlong(
  paths: readonly (readonly number[])[],
  a: number,
  b: number,
): number[] | undefined {
  for (const [top, bottom] of [
    [a, b],
    [b, a],
  ]) {
    const path = paths.find((each) => each.at(-1) === top);
    const at = bottom === undefined ? -1 : (path?.indexOf(bottom) ?? -1);
    if (path && at >= 0) return path.slice(at);
  }
  return undefined;
}
