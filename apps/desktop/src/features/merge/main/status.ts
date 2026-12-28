// A view's merge status from what GitHub said of its pull request: `@lo/review`'s merge rules
// decide, and this maps their answer into what the window words. Text and pages from GitHub go
// out as text, cut to what the contract takes, and a page that isn't `https://` goes out as none,
// so the window never offers to open it. Nothing here calls Electron or GitHub.

import { rulesBase, sameLogin, type MergeFacts } from '@lo/github';
import {
  blockers,
  incomplete,
  latestReviews,
  mayNotSeeEveryRule,
  mergeAction,
  mergeSnapshot,
  mergeStatus,
  pickedMethod,
  type Blocker as ReviewBlocker,
  type Local,
  type MergeSnapshot,
  type RequiredCheck,
  type Reviewer as ReviewReviewer,
  type UncheckedRule,
} from '@lo/review';

import type { Cause } from '../../../ipc/cause.ts';
import type {
  Blocker,
  Check,
  MergeState,
  Named,
  Off,
  Offers,
  Placement,
  Reviewer,
  Unchecked,
  YourVerdict,
} from '../contract.ts';
import {
  aboveStackBottom,
  afterPushOf,
  aloneOrBottom,
  autoActionOf,
  overrideActionOf,
} from './auto.ts';
import type { Place } from './placing.ts';
import { placementOf } from './together.ts';

/** The longest text the contract takes from GitHub. */
const TEXT_LIMIT = 1024;

/** The longest page the contract takes. */
const PAGE_LIMIT = 4096;

/** `value` cut to what the contract takes. */
function text(value: string): string {
  return value.slice(0, TEXT_LIMIT);
}

/** `value` when it's an `https://` page the contract takes, else nothing. */
export function pageOf(value: string | undefined): string | null {
  if (value === undefined || value.length > PAGE_LIMIT) return null;
  const parsed = URL.parse(value);
  return parsed?.protocol === 'https:' && parsed.hostname !== '' ? value : null;
}

/** A full commit ID, as the contract takes it, or empty. */
function commitOf(value: string): string {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value) ? value : '';
}

/** A required check, as the contract takes it. */
export function checkOf(found: RequiredCheck): Check {
  return { name: text(found.name), state: found.state, url: pageOf(found.url) };
}

function reviewerOf(found: ReviewReviewer): Reviewer {
  return found.kind === 'user'
    ? { kind: 'user', login: text(found.login) }
    : { kind: 'team', slug: text(found.slug) };
}

/**
 * `found` as the contract takes it, from `snapshot`: whether it read only some threads, and whether
 * the base's rules require a code owner's approval.
 */
function blockerOf(found: ReviewBlocker, snapshot: MergeSnapshot, url: string): Blocker {
  switch (found.kind) {
    case 'merged':
    case 'closed':
    case 'draft':
    case 'conflicts':
    case 'outOfDate':
    case 'checkingMergeability':
      return { kind: found.kind };
    case 'changesRequested':
      return { kind: 'changesRequested', by: found.by.map(text) };
    case 'approvals':
      return {
        kind: 'approvals',
        more: found.more,
        codeOwners: found.codeOwners.map(reviewerOf),
        codeOwnerRule: snapshot.rules.codeOwnerReview,
      };
    case 'check':
    case 'notReported':
      return { kind: found.kind, check: checkOf(found.check) };
    case 'conversations':
      return {
        kind: 'conversations',
        unresolved: found.unresolved,
        cutShort: snapshot.threadsCutShort,
      };
    case 'rule':
      return {
        kind: 'rule',
        description: text(found.rule.description),
        url: pageOf(found.rule.url),
        waiting: found.rule.waiting,
      };
    case 'unexplained':
      return { kind: 'unexplained', url: pageOf(found.url) ?? url };
    default:
      found satisfies never;
      throw new Error(`A blocker Lo doesn’t know: ${JSON.stringify(found)}`);
  }
}

function uncheckedOf(rule: UncheckedRule): Unchecked {
  return rule.kind === 'other' ? { kind: 'other', type: text(rule.type) } : { kind: rule.kind };
}

/** The pull request's page, which a block Lo can't explain links to: GitHub's, or its address. */
function pullPage(facts: MergeFacts, owner: string, repo: string, number: number): string {
  return (
    pageOf(facts.pullRequest.url) ??
    `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pull/${number}`
  );
}

/**
 * What a confirmation of auto-merge or of a merge past the rules names, from `snapshot` of `pull`,
 * which `facts` made: as a view's status says it.
 */
export function namedOf(
  snapshot: MergeSnapshot,
  facts: MergeFacts,
  pull: StatusInput['pull'],
): Named {
  const url = pullPage(facts, pull.owner, pull.repo, pull.number);
  const { queue } = snapshot;
  return {
    blockers: blockers(snapshot).map((each) => blockerOf(each, snapshot, url)),
    unchecked: snapshot.uncheckedRules.map(uncheckedOf),
    partial: mayNotSeeEveryRule(snapshot),
    afterPush: afterPushOf(snapshot),
    queue: { required: queue.required, method: queue.method ?? null },
  };
}

/**
 * What a merge past the rules names, as {@link namedOf} has it: each rule it skips. What Lo can't tell
 * counts as one: a head that may not hold the base branch's tip, as right after someone merged into the
 * base, is out of date, beside whatever else GitHub blocks it for, a block it doesn't explain among it.
 * So does what a merge queue would have seen to, since it goes straight past it.
 */
export function bypassedOf(
  snapshot: MergeSnapshot,
  facts: MergeFacts,
  pull: StatusInput['pull'],
): Named {
  const { queue } = snapshot;
  const named = namedOf({ ...snapshot, queue: { ...queue, required: false } }, facts, pull);
  const outOfDate: Blocker = { kind: 'outOfDate' };
  const unknown =
    snapshot.outOfDate === 'unknown' && !named.blockers.some(({ kind }) => kind === outOfDate.kind);
  return {
    ...named,
    blockers: unknown ? [outOfDate, ...named.blockers] : named.blockers,
    queue: { required: queue.required, method: queue.method ?? null },
  };
}

/** What a view's status is made from. */
export interface StatusInput {
  /**
   * What GitHub said, as the account's poller read it, under the rules it would merge by: for a
   * chain's bottom layer that moves onto the root first, the root's.
   */
  readonly facts: MergeFacts;
  /** What GitHub doesn't say: the head on screen, the method remembered, the local copy's answer. */
  readonly local: Local;
  /** When GitHub last confirmed it, in milliseconds since the Unix epoch. */
  readonly readAt: number;
  /** Why the last read since failed, while Lo can't read it again. */
  readonly stale?: string | undefined;
  /** Why the poller can't read it again now, as a cause, while it can't. */
  readonly stall?: Cause | undefined;
  /** Why Lo merges nothing now, whatever GitHub says, if it doesn't. */
  readonly off?: Off | null | undefined;
  /** Where it sits, and what its merge takes with it, once Lo has worked that out. */
  readonly place?: Place | undefined;
  /** What the merge panel offers. */
  readonly offers?: Offers | undefined;
  /** The pull request, for its page when GitHub's answer didn't give one. */
  readonly pull: { readonly owner: string; readonly repo: string; readonly number: number };
}

/** What each verdict GitHub counts is, as a review's. */
const VERDICTS: Readonly<Partial<Record<string, YourVerdict['event']>>> = {
  APPROVED: 'APPROVE',
  CHANGES_REQUESTED: 'REQUEST_CHANGES',
};

/** `login`'s own verdict in `snapshot`: none once it was dismissed. */
function yoursIn(snapshot: MergeSnapshot, login: string): YourVerdict | null {
  const review = latestReviews(snapshot).find(({ author }) => sameLogin(author, login));
  const event = review && VERDICTS[review.state];
  return event ? { event, on: commitOf(review.commit ?? '') || null } : null;
}

/** What the panel offers where the status says why it offers nothing. */
export const NO_OFFERS: Offers = {
  merge: { kind: 'status' },
  autoMerge: { kind: 'status' },
  override: { kind: 'status' },
};

/** Where it sits, as {@link placementOf} says it, or why the rules it would merge under aren't known. */
function placedAs({ taking, onto }: Place): Placement {
  return typeof onto === 'function'
    ? placementOf(taking)
    : { kind: 'refused', why: onto.why || 'GitHub returned an error.', again: false };
}

/** Where the pull request's merge stands, for the window to word. */
export function stateOf({
  facts,
  local,
  readAt,
  stale,
  stall,
  off,
  place,
  offers = NO_OFFERS,
  pull,
}: StatusInput): MergeState {
  const snapshot = mergeSnapshot(facts, local);
  const status = mergeStatus(snapshot);
  const url = pullPage(facts, pull.owner, pull.repo, pull.number);
  const found = blockers(snapshot).map((each) => blockerOf(each, snapshot, url));
  const action = mergeAction(snapshot);
  const { queue } = snapshot;
  const auto = snapshot.autoMerge;
  const checks = snapshot.requiredChecks;
  const turnOn = autoActionOf(snapshot);
  const bypass = overrideActionOf(snapshot, aboveStackBottom(facts));
  // Neither takes anything with it, so where it sits may say no.
  const elsewhere = (override: boolean) => {
    const why = place && aloneOrBottom(place.where, pull.number, override);
    return why === undefined || why === '' ? undefined : ({ kind: 'where', why } as const);
  };
  return {
    verdict: status.kind,
    position: status.kind === 'queued' ? (status.position ?? null) : null,
    blockers: status.kind === 'ready' ? [] : found,
    autoMerge: auto
      ? {
          // On a branch with a merge queue, GitHub reports a merge commit whatever was asked: the
          // queue's own method merges it, which only those who may read its settings see.
          method: queue.required ? (queue.method ?? null) : auto.method,
          by: auto.enabledBy === undefined ? null : text(auto.enabledBy),
        }
      : null,
    partial: mayNotSeeEveryRule(snapshot),
    incomplete: incomplete(snapshot) ?? null,
    action:
      action.kind === 'merge'
        ? { kind: 'merge', methods: [...action.methods], method: action.method }
        : action.kind === 'enqueue'
          ? { kind: 'enqueue', method: action.method ?? null }
          : { kind: 'notPossible', reason: action.reason.kind },
    auto: (turnOn.kind === 'on' && elsewhere(false)) || turnOn,
    override: (bypass.kind === 'override' && elsewhere(true)) || bypass,
    afterPush: afterPushOf(snapshot),
    picked: pickedMethod(snapshot) ?? null,
    methods: { ...snapshot.methods },
    signedCommits: snapshot.signedCommits,
    unchecked: snapshot.uncheckedRules.map(uncheckedOf),
    base: text(rulesBase(facts)),
    queue: { required: queue.required, method: queue.method ?? null },
    yours: yoursIn(snapshot, facts.login),
    approvedBy: latestReviews(snapshot)
      .filter((review) => review.counts && review.state === 'APPROVED')
      .map((review) => text(review.author)),
    checks: {
      passed: checks.filter((each) => each.state === 'passed').length,
      total: checks.length,
    },
    url,
    head: commitOf(facts.pullRequest.head),
    readAt: Math.max(0, Math.round(readAt)),
    stale: stall === undefined && stale !== undefined ? text(stale) : null,
    stall: stall ?? null,
    off: off ?? null,
    place: place ? placedAs(place) : null,
    commits: place?.commits ?? 'reading',
    offers,
  };
}

/** Every page `state` links: its checks' runs, its rules' pages, and the pull request's. */
export function pagesOf(state: MergeState): Set<string> {
  const pages = new Set<string>([state.url]);
  for (const each of state.blockers) {
    switch (each.kind) {
      case 'check':
      case 'notReported':
        if (each.check.url !== null) pages.add(each.check.url);
        break;
      case 'rule':
        if (each.url !== null) pages.add(each.url);
        break;
      case 'unexplained':
        pages.add(each.url);
        break;
      case 'merged':
      case 'closed':
      case 'draft':
      case 'conflicts':
      case 'outOfDate':
      case 'changesRequested':
      case 'approvals':
      case 'conversations':
      case 'checkingMergeability':
        break;
      default:
        each satisfies never;
    }
  }
  return pages;
}

/**
 * `found`, what's in the way of `snapshot`'s merge as `@lo/review` gave it, as the contract takes
 * it: for approve and ship's steps, which name what they wait for or stop at.
 */
export function blockersOf(
  found: readonly ReviewBlocker[],
  snapshot: MergeSnapshot,
  facts: MergeFacts,
  pull: StatusInput['pull'],
): Blocker[] {
  const url = pullPage(facts, pull.owner, pull.repo, pull.number);
  return found.map((each) => blockerOf(each, snapshot, url));
}
