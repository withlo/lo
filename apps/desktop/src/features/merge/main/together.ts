// What a pull request's merge takes with it, once Lo knows where it sits: nothing, for one alone or
// a GitHub stack's bottom layer; the open layers below it in its GitHub stack, which GitHub merges
// with it, as GitHub's Stacks API names them, since what GitHub says wins over Lo's list; or, for a
// chain that isn't a GitHub stack, nothing until it is one, when stacks could make it one, and
// otherwise its bottom layer alone, with the layers on it moved onto the root once it has merged.
// Nothing here calls Electron or GitHub.

import { openLayers, type GithubStack, type StackLayer as LayerRead } from '@lo/github';
import { layerOf, mergeOneLayerAtATime, type MergeBottom } from '@lo/stacks';

import type { Forest } from '../../stacks/service.ts';
import type { Placement, StackLayer, Together } from '../contract.ts';
import type { Where } from './where.ts';

/** What a merge takes with it, or why Lo doesn't merge it from here. */
export type Taking =
  /** Nothing: it merges by itself, alone or as a GitHub stack's bottom layer. */
  | { readonly kind: 'alone' }
  /**
   * The open layers of GitHub stack `stack` below it, bottom first, at the heads the Stacks API
   * gave, which GitHub merges with it; `above`, its open layers above, which GitHub moves onto the
   * base.
   */
  | {
      readonly kind: 'stack';
      readonly stack: number;
      readonly below: readonly StackLayer[];
      readonly above: readonly number[];
    }
  /** It's in a chain that stacks could make a GitHub stack, as `offer` says: that comes first. */
  | { readonly kind: 'convert'; readonly offer: string }
  /**
   * It's the bottom layer of a chain that can't be a GitHub stack, for `reasons`: it merges alone,
   * by `plan`, and the layers on it move onto the root once it has.
   */
  | { readonly kind: 'chain'; readonly plan: MergeBottom; readonly reasons: readonly string[] }
  /**
   * Lo doesn't merge it from here, for `why`; `reading` while Lo is still reading what may settle it,
   * with how far that has got as its `why`, if anything; `readAgain` when what decides its merge is
   * older than what GitHub's Stacks API says, so Lo reads it again.
   */
  | {
      readonly kind: 'refused';
      readonly why: string;
      readonly reading?: boolean;
      readonly readAgain?: boolean;
    }
  /** Lo couldn't read it, for `why`, if it knows, with what an error said as its `details`: trying again may. */
  | { readonly kind: 'unread'; readonly why: string; readonly details?: string };

/** What {@link takingOf} is worked out from. */
export interface TakingView {
  /** The pull request. */
  readonly number: number;
  /**
   * The branch it merges into, as what decides its merge says: its GitHub stack's base for a
   * stack's layer. A merge is planned on that branch's rules.
   */
  readonly base: string;
  /** Where it sits, as `where` says. */
  readonly where: Where;
  /** Its repository's stacks, as `where` had them. */
  readonly forest: Pick<Forest, 'stacks' | 'conversion'> | undefined;
  /**
   * GitHub's stacks holding it, as the Stacks API answers now: nothing when it answered 404, as in
   * a repository without the API. Asked only where it decides something, else `'unread'`.
   */
  readonly github: readonly GithubStack[] | undefined | 'unread';
  /** A pull request's title, as the open pull requests' list has it: empty when it isn't there. */
  readonly title: (number: number) => string;
  /** A layer's review and checks, as the stack's layers were last read: none before they were. */
  readonly state: (number: number) => Pick<StackLayer, 'review' | 'checks'>;
  /** The pull requests in a merge queue, as the stack's layers were last read. */
  readonly queued: readonly number[];
}

/** Pull requests' numbers as a sentence names them: "#45", "#45 and #46", "#45, #46 and #47". */
export function numbers(prs: readonly number[]): string {
  const named = prs.map((pr) => `#${pr}`);
  const last = named.pop() ?? '';
  return named.length === 0 ? last : `${named.join(', ')} and ${last}`;
}

/**
 * A layer's review decision and how its checks stand together, from the stack's layers as read:
 * none for one not read, or for a decision or state GitHub may add that Lo doesn't know.
 */
export function layerState(
  layer: Pick<LayerRead, 'reviewDecision' | 'statusCheckRollup'> | undefined,
): Pick<StackLayer, 'review' | 'checks'> {
  return { review: reviewOf(layer?.reviewDecision), checks: checksOf(layer?.statusCheckRollup) };
}

function reviewOf(decision: LayerRead['reviewDecision'] | undefined): StackLayer['review'] {
  switch (decision) {
    case 'APPROVED':
      return 'approved';
    case 'CHANGES_REQUESTED':
      return 'changesRequested';
    case 'REVIEW_REQUIRED':
      return 'reviewRequired';
    case null:
    case undefined:
      return null;
    default:
      decision satisfies never;
      return null;
  }
}

function checksOf(rollup: LayerRead['statusCheckRollup'] | undefined): StackLayer['checks'] {
  const state = rollup?.state;
  switch (state) {
    case 'SUCCESS':
      return 'passing';
    case 'PENDING':
    case 'EXPECTED':
      return 'running';
    case 'FAILURE':
    case 'ERROR':
      return 'failing';
    case undefined:
      return null;
    default:
      state satisfies never;
      return null;
  }
}

/** Why Lo couldn't read what a merge takes, where GitHub gave no answer in time. */
export const NO_ANSWER = 'GitHub didn’t respond.';

/** Whether `taking` needs GitHub's Stacks API read to be worked out, for {@link TakingView.github}. */
export function needsStacks(where: Where): boolean {
  return (where.kind === 'githubStack' && where.below.length > 0) || where.kind === 'chainBottom';
}

/** What the merge of the pull request `view` shows takes with it, or why Lo doesn't merge it here. */
export function takingOf(view: TakingView): Taking {
  const { number, where, forest } = view;
  switch (where.kind) {
    case 'alone':
      return { kind: 'alone' };
    case 'githubStack':
      return where.below.length === 0 ? { kind: 'alone' } : stackTaking(view);
    case 'chainBottom':
      return chainTaking(view);
    case 'chainAbove': {
      // Nothing merges from here, so the Stacks API is taken to be there, as the stack's tree does.
      const conversion = forest?.conversion(number, { stacksApi: true, queued: view.queued });
      if (conversion?.kind === 'plan') return { kind: 'convert', offer: conversion.offer };
      return { kind: 'refused', why: `Merge #${where.bottom} first` };
    }
    case 'unknown': {
      const { text, details } = where;
      if (where.gaveUp) return { kind: 'unread', why: text, ...(details && { details }) };
      // With nothing to say yet, or lookups left to make, Lo is still finding out.
      return { kind: 'refused', why: text, reading: text === '' || where.why.kind === 'lookups' };
    }
    default:
      where satisfies never;
      throw new Error(`a place Lo doesn’t know: ${JSON.stringify(where)}`);
  }
}

/**
 * The layers of the GitHub stack below `view`'s pull request, as the Stacks API names them now,
 * which win over the list's: GitHub merges what it holds.
 */
function stackTaking(view: TakingView): Taking {
  const { number, github } = view;
  const changed = { kind: 'unread', why: 'The stack has changed.' } as const;
  if (github === 'unread') return changed;
  if (github === undefined) return { kind: 'unread', why: NO_ANSWER };
  const holding = github.find((found) =>
    openLayers(found).some((layer) => layer.number === number),
  );
  if (!holding) return changed;
  // Its bottom layer moved onto another branch since what decides the merge was read, which then
  // named this one's rules: they're read again.
  if (holding.base.ref !== view.base) {
    return {
      kind: 'refused',
      why: `The stack’s base branch is now ${holding.base.ref}.`,
      reading: true,
      readAgain: true,
    };
  }
  const open = openLayers(holding);
  const at = open.findIndex((layer) => layer.number === number);
  const below = open.slice(0, at).map((layer) => ({
    number: layer.number,
    title: view.title(layer.number),
    head: layer.head.sha.toLowerCase(),
    ...view.state(layer.number),
  }));
  const above = open.slice(at + 1).map((layer) => layer.number);
  if (below.length === 0) return { kind: 'alone' };
  return { kind: 'stack', stack: holding.number, below, above };
}

/** Why a chain's bottom layer can't merge alone, where the stacks don't say. */
const CANT_ALONE = 'This stack can’t merge a layer at a time';

/**
 * A chain's bottom layer: made a GitHub stack first, when stacks could make it one, or merged alone
 * by `mergeOneLayerAtATime`, unless it needs a rebase itself, which only its author can do. Nothing
 * to say while the stacks are listed, or GitHub's Stacks API asked: the primary reads "Checking…".
 */
function chainTaking(view: TakingView): Taking {
  const { number, forest, github } = view;
  if (!forest || github === 'unread') {
    return { kind: 'refused', why: '', reading: true };
  }
  const conversion = forest.conversion(number, {
    stacksApi: github !== undefined,
    queued: view.queued,
  });
  if (conversion.kind === 'plan') return { kind: 'convert', offer: conversion.offer };
  const plan = mergeOneLayerAtATime(forest.stacks, number);
  // The stacks' reasons say why, joined as facts are.
  if (plan === undefined || 'refusal' in plan) {
    return { kind: 'refused', why: conversion.words.join(' · ') || CANT_ALONE };
  }
  if (plan.pr !== number) return { kind: 'refused', why: `Merge #${plan.pr} first` };
  if (layerOf(forest.stacks, number)?.needsRebase !== undefined) {
    return { kind: 'refused', why: `Change #${number}’s base branch to ${plan.into} first` };
  }
  return { kind: 'chain', plan, reasons: conversion.words };
}

/** What a plan names it takes with it, for what `taking` says goes. Nothing for one alone. */
export function togetherOf(taking: Taking): Together | null {
  switch (taking.kind) {
    case 'stack':
      return {
        kind: 'stack',
        stack: taking.stack,
        below: [...taking.below],
        above: [...taking.above],
      };
    case 'chain': {
      const { plan } = taking;
      const before = plan.retargetBefore;
      return {
        kind: 'chain',
        before: before === undefined ? null : { pr: before.pr, from: before.from, to: before.to },
        after: plan.retargetAfter.map((move) => ({ pr: move.pr, from: move.from, to: move.to })),
        needsRebase: [...plan.needsRebase],
      };
    }
    case 'alone':
    case 'convert':
    case 'refused':
    case 'unread':
      return null;
    default:
      taking satisfies never;
      throw new Error(`a merge Lo doesn’t know: ${JSON.stringify(taking)}`);
  }
}

/** `together`, whose layers below say so where your request for changes on them `stands`. */
export function withYours(
  together: Together | null,
  stands: (layer: StackLayer) => boolean,
): Together | null {
  if (together?.kind !== 'stack') return together;
  const below = together.below.map((layer) =>
    stands(layer) ? { ...layer, review: 'youRequestedChanges' as const } : layer,
  );
  return { ...together, below };
}

/** Where the pull request sits, as its merge status says it, once Lo has tried `tries` times. */
export function placementOf(taking: Taking, tries: number): Placement {
  switch (taking.kind) {
    case 'alone':
      return { kind: 'alone' };
    case 'stack':
      return {
        kind: 'stack',
        stack: taking.stack,
        below: taking.below.map((layer) => layer.number),
      };
    case 'convert':
      return { kind: 'convert', offer: taking.offer };
    case 'chain':
      return {
        kind: 'chain',
        into: taking.plan.into,
        above: [...taking.plan.needsRebase],
        reasons: [...taking.reasons],
      };
    case 'refused':
      return { kind: 'refused', why: taking.why, again: taking.reading ?? false };
    case 'unread': {
      const { why, details } = taking;
      // What it said goes behind Details, unless it's only the reason again.
      const raw = details === undefined || details === why ? null : details.slice(0, 4096);
      return { kind: 'unread', why, details: raw, tries };
    }
    default:
      taking satisfies never;
      throw new Error(`a merge Lo doesn’t know: ${JSON.stringify(taking)}`);
  }
}

/** Why Lo doesn't merge a pull request that stacks could make a GitHub stack first. */
export function convertFirst(): string {
  return 'Convert to GitHub stack first';
}

/**
 * The pull requests a merge with `together` names, its own `number` first: each takes its turn
 * among merge writes for as long as the merge holds it, and no conversion changes their base
 * branches meanwhile.
 */
export function namesOf(number: number, together: Together | null): number[] {
  const named = [number];
  if (together?.kind === 'stack') {
    named.push(...together.below.map((layer) => layer.number), ...together.above);
  }
  if (together?.kind === 'chain') {
    named.push(...together.after.map((move) => move.pr), ...together.needsRebase);
  }
  return [...new Set(named)];
}

/** A stack's layers above, to compare. */
function aboveOf(together: Together | null): string {
  return together?.kind === 'stack' ? together.above.join(',') : '';
}

/** What a merge that named nothing with it would take after all: `together`, in words. */
function foundWith(together: Together | null): string | undefined {
  switch (together?.kind) {
    case undefined:
      return undefined;
    case 'stack':
      return `${numbers(together.below.map((layer) => layer.number))} would merge with it.`;
    case 'chain': {
      const { before, after, needsRebase } = together;
      const moved = [...(before ? [before] : []), ...after].map(({ pr }) => pr);
      if (moved.length > 0) return `${numbers(moved)} would move with it.`;
      return needsRebase.length > 0 ? `${numbers(needsRebase)} would need a rebase.` : undefined;
    }
    default:
      together satisfies never;
      return undefined;
  }
}

/** Whether changes are requested on `layer`, yours or not. */
function wantsChanges(layer: StackLayer | undefined): boolean {
  return layer?.review === 'changesRequested' || layer?.review === 'youRequestedChanges';
}

/** A chain's base branch moves, to compare. */
function movesOf(together: Together | null): string {
  return together?.kind === 'chain'
    ? JSON.stringify([together.before, together.after, together.needsRebase])
    : '';
}

/**
 * What changed between what a confirmation named, `was`, and what goes now: in words, or nothing.
 */
export function togetherChanged(was: Together | null, now: Together | null): string | undefined {
  if (was === null && now === null) return undefined;
  if (was === null) return foundWith(now);
  if (was?.kind === 'stack' || now?.kind === 'stack') {
    const before = was?.kind === 'stack' ? was.below : [];
    const after = now?.kind === 'stack' ? now.below : [];
    const same =
      before.length === after.length &&
      before.every(
        (layer, index) =>
          layer.number === after[index]?.number && layer.head === after[index]?.head,
      );
    if (!same) return 'The layers that merge have changed.';
    const asked = after.find((layer, at) => wantsChanges(layer) && !wantsChanges(before[at]));
    if (asked) return `Changes were requested on #${asked.number}.`;
    return aboveOf(was) === aboveOf(now) ? undefined : 'The layers above it have changed.';
  }
  return movesOf(was) === movesOf(now) ? undefined : 'The layers that move have changed.';
}
