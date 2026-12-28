// What `a`, `⌘⇧⏎` and "Bypass rules…" do in the merge panel, decided from what GitHub said, as
// `@lo/review`'s `mergeAction` decides what `⌘⏎` does. `a` turns auto-merge on when only waits stand in
// the way, or a block Lo can't explain, which may be one: GitHub then merges the pull request, or on a
// branch with a merge queue adds it to the queue, once they clear. With auto-merge on, `a` turns it off.
// "Bypass rules…" merges past the base branch's rules, for an account GitHub lets bypass them, when
// they're what's in the way: not a draft, nor conflicts, which no rule makes, and not from a GitHub
// stack's layer above its bottom one. Either is a merge's write, so it goes where a merge does: alone, or
// from a GitHub stack's bottom layer, never with layers below it, which its write can't name.
// `⌘⇧⏎` approves the revision on screen first, and then does what GitHub should allow by then, as
// `@lo/review`'s `approveAndShip` says. You approve only what's on screen, so it merges no layer below
// with it. Nothing here calls Electron or GitHub.

import type { MergeFacts } from '@lo/github';
import {
  approveAndShip,
  approves,
  blockers,
  isWait,
  pickedMethod,
  pushNeedsNewApproval,
  type MergeSnapshot,
  type Ship,
} from '@lo/review';

import type {
  AfterPush,
  AutoAction,
  Method,
  OverrideAction,
  PlanKind,
  ShipAction,
  WriteKind,
} from '../contract.ts';
import type { Place } from './placing.ts';
import { convertFirst, numbers } from './together.ts';
import type { Where } from './where.ts';

/** Why `a` can't do anything now, as its action. */
function noAuto(reason: Extract<AutoAction, { kind: 'notPossible' }>['reason']): AutoAction {
  return { kind: 'notPossible', reason };
}

/** Why a merge past the rules doesn't go now, as its action. */
function noOverride(
  reason: Extract<OverrideAction, { kind: 'notPossible' }>['reason'],
): OverrideAction {
  return { kind: 'notPossible', reason };
}

/** What `a` does now with the pull request `snapshot` holds. */
export function autoActionOf(snapshot: MergeSnapshot): AutoAction {
  const no = noAuto;
  if (snapshot.state === 'MERGED') return no('merged');
  if (snapshot.state === 'CLOSED') return no('closed');
  if (snapshot.queue.inQueue) return no('queued');
  const { viewer } = snapshot;
  // GitHub says whether the account may turn it off only while it's on.
  if (snapshot.autoMerge !== undefined) {
    return viewer.canDisableAutoMerge ? { kind: 'off' } : no('cantTurnOff');
  }
  const found = blockers(snapshot);
  if (found.length === 0) return no('ready');
  // A block Lo can't explain may be a wait it can't see, which auto-merge waits for too.
  if (!found.every((blocker) => isWait(blocker) || blocker.kind === 'unexplained')) {
    return no('blocked');
  }
  // Joining the queue takes what adding to it does.
  if (snapshot.queue.required && !viewer.canMerge) return no('noPermission');
  // GitHub says no when the repository doesn't allow auto-merge, or the account can't merge.
  if (!viewer.canEnableAutoMerge) return no('notAllowed');
  if (!snapshot.queue.required && pickedMethod(snapshot) === undefined) return no('noMethod');
  return { kind: 'on' };
}

/**
 * Whether the pull request `facts` are of is a layer of a GitHub stack above its bottom one: it
 * merges into another layer's branch, not the stack's base.
 */
export function aboveStackBottom(facts: MergeFacts): boolean {
  return facts.stack !== undefined && facts.stack.base !== facts.pullRequest.base;
}

/**
 * Whether the pull request `snapshot` holds can merge past its base branch's rules now: never
 * from a GitHub stack's layer above its bottom one (`aboveBottom`).
 */
export function overrideActionOf(snapshot: MergeSnapshot, aboveBottom: boolean): OverrideAction {
  const no = noOverride;
  if (snapshot.state === 'MERGED') return no('merged');
  if (snapshot.state === 'CLOSED') return no('closed');
  if (snapshot.queue.inQueue) return no('queued');
  const found = blockers(snapshot);
  if (found.length === 0) return no('nothingToSkip');
  if (!snapshot.viewer.canMergeAsAdmin) return no('noPermission');
  if (aboveBottom) return no('stackLayer');
  // Neither is a rule: GitHub merges neither past its rules.
  if (found.some((blocker) => blocker.kind === 'draft')) return no('draft');
  if (found.some((blocker) => blocker.kind === 'conflicts')) return no('conflicts');
  if (pickedMethod(snapshot) === undefined) return no('noMethod');
  return { kind: 'override' };
}

/** What follows an approval: as what write, with which method, and whether it's on already, so Lo sends none. */
export interface Follows {
  readonly kind: PlanKind;
  readonly method: Method | null;
  readonly already: boolean;
}

/** What `ship` does once `approved` holds what GitHub should say by then: nothing where it stops. */
export function followsOf(ship: Ship, { queue, autoMerge }: MergeSnapshot): Follows | undefined {
  // A queue's settings choose its method, which GitHub reports as a merge commit whatever was asked.
  const queues = queue.method ?? null;
  switch (ship.kind) {
    case 'merge':
    case 'autoMerge':
      return { kind: ship.kind, method: ship.method, already: false };
    case 'enqueue':
      return { kind: 'enqueue', method: queues, already: false };
    case 'enqueueWhenReady':
      return { kind: 'whenReady', method: queues, already: false };
    case 'autoMergeAlreadyOn':
      return queue.required
        ? { kind: 'whenReady', method: queues, already: true }
        : { kind: 'autoMerge', method: autoMerge?.method ?? null, already: true };
    case 'alreadyQueued':
      return { kind: 'enqueue', method: queues, already: true };
    case 'stop':
      return undefined;
    default:
      ship satisfies never;
      return undefined;
  }
}

/** Why `⌘⇧⏎` can't approve and ship now, as its action. */
function noShip(reason: Extract<ShipAction, { kind: 'notPossible' }>['reason']): ShipAction {
  return { kind: 'notPossible', reason };
}

/** What `⌘⇧⏎` does now with pull request `number`, which `snapshot` holds, from `place`, if Lo knows it. */
export function shipActionOf(
  snapshot: MergeSnapshot,
  number: number,
  place: Place | undefined,
): ShipAction {
  const no = noShip;
  const ship = approveAndShip(snapshot);
  switch (ship.kind) {
    case 'plan':
      break;
    case 'merged':
    case 'closed':
    case 'draft':
      return no(ship.kind);
    case 'incomplete':
    case 'headMoved':
    case 'headUnknown':
      return no('unread');
    case 'cannotApprove':
      return no('cantApprove');
    case 'pendingReviewElsewhere':
      return no('elsewhere');
    default:
      ship satisfies never;
      return no('unread');
  }
  const { approval, approved, follows } = ship.plan;
  if (!approves(approval)) return no(approval.kind === 'ownPullRequest' ? 'own' : 'approved');
  if (follows.kind === 'stop') return no(follows.stop.kind);
  const then = followsOf(follows, approved);
  // While Lo is still reading where it sits, or couldn't, what the panel offers says so.
  if (!then || !place) return { kind: 'ship' };
  const auto = isAuto(then.kind);
  if (stillReading(place, auto) || couldntRead(place, auto)) return { kind: 'ship' };
  const why = shipFrom(place, number, then);
  return why === undefined ? { kind: 'ship' } : { kind: 'where', why };
}

/** Whether `kind` turns auto-merge on, straight in or into the queue once ready. */
export function isAuto(kind: WriteKind): kind is 'autoMerge' | 'whenReady' {
  return kind === 'autoMerge' || kind === 'whenReady';
}

/**
 * Whether Lo is still reading how a merge goes from `place`: all it takes with it, or where it sits, for
 * a write that goes `alone`.
 */
export function stillReading({ where, taking }: Place, alone: boolean): boolean {
  const reading = taking.kind === 'refused' && taking.reading === true;
  return reading && (!alone || where.kind === 'unknown');
}

/** Whether Lo couldn't read what {@link stillReading} is of, for now: trying again may. */
export function couldntRead({ where, taking, onto }: Place, alone: boolean): boolean {
  if (alone) return where.kind === 'unknown' && where.gaveUp === true;
  return taking.kind === 'unread' || typeof onto !== 'function';
}

/**
 * Why `⌘⇧⏎` doesn't approve and ship pull request `number` from `place`, once what follows the
 * approval is `follows`: where its merge would take layers below it that the approval isn't of, or
 * move it onto another branch before it merges. Nothing where it does.
 */
export function shipFrom(
  { where, taking }: Place,
  number: number,
  { kind, already }: Pick<Follows, 'kind' | 'already'>,
): string | undefined {
  if (already) return undefined;
  if (isAuto(kind)) return aloneOrBottom(where, number, false);
  switch (taking.kind) {
    case 'alone':
      return undefined;
    case 'stack': {
      const below = taking.below.map((layer) => layer.number);
      return `${numbers(below)} would merge too`;
    }
    case 'chain': {
      const { retargetBefore: before } = taking.plan;
      return before && `Change #${number}’s base branch to ${before.to} first`;
    }
    case 'convert':
      return convertFirst();
    case 'refused':
    case 'unread':
      return taking.why;
    default:
      taking satisfies never;
      throw new Error(`a merge Lo doesn’t know: ${JSON.stringify(taking)}`);
  }
}

/** What a push before it merges does to the approvals, as the base branch's rules say. */
export function afterPushOf(snapshot: MergeSnapshot): AfterPush {
  const { rules } = snapshot;
  if (rules.requiredApprovals === 0 && !rules.codeOwnerReview) return 'noReview';
  return pushNeedsNewApproval(rules) ? 'newApproval' : 'keepsApprovals';
}

/**
 * Why auto-merge, or a merge past the rules (`override`), doesn't go for pull request `number`
 * where `placed` says it sits: anywhere but alone or a GitHub stack's bottom layer. Nothing where it
 * does. Neither write can name a stack's layers below, which would merge with it, and a chain's
 * layers above its bottom one would be left on the branch that merged.
 */
export function aloneOrBottom(
  placed: Where,
  number: number,
  override: boolean,
): string | undefined {
  switch (placed.kind) {
    case 'alone':
      return undefined;
    case 'githubStack': {
      const [bottom] = placed.below;
      if (bottom === undefined) return undefined;
      return override
        ? 'Only a GitHub stack’s bottom layer can bypass rules'
        : `Merge #${bottom} first`;
    }
    case 'chainBottom':
      return `Layers above #${number} would lose their base branch`;
    case 'chainAbove':
      return `Merge #${placed.bottom} first`;
    case 'unknown':
      return placed.text;
    default:
      placed satisfies never;
      throw new Error(`a place Lo doesn’t know: ${JSON.stringify(placed)}`);
  }
}
