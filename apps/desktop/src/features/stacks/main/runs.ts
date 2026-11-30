// A run of a stack's layers, as one diff shows it: a chain, each layer sitting on the one before
// it, from where its bottom layer's own changes start to its top layer's head. Its layers may be
// open, merged or closed. Nothing here calls Electron or GitHub.

import type { RecordedPull } from '@lo/github';
import { chain, holds, layerOf, layerStart, type PullRequest, type Stacks } from '@lo/stacks';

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
  const pull = (number: number) => pulls.find((each) => each.number === number);
  const open = (number: number) =>
    forest !== undefined && layerOf(forest.stacks, number) !== undefined;
  // A layer rebased after the one below it landed no longer holds it, so no one diff has both.
  for (const [index, number] of layers.entries()) {
    const under = layers[index - 1];
    if (under === undefined || open(under)) continue;
    const upper = pull(number);
    const lower = pull(under);
    if (upper && lower && !holds(upper, lower)) {
      return {
        why: `#${number} no longer holds #${under}’s commits, so one diff can’t show both`,
      };
    }
  }
  if (forest && open(bottom)) {
    const commit = startCommit(forest.stacks, forest.prs, bottom);
    if (commit === undefined) return { why: `#${bottom}’s base branch no longer exists` };
    return { layers, start: commit };
  }
  const start = pull(bottom)?.baseOid;
  if (start === undefined) return { why: `#${bottom}’s commits aren’t known yet` };
  return { layers, start };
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
