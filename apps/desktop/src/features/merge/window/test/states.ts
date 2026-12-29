// What main says to the window of #138 of `rozed-dev/e2e`, for the tests of what the window makes of
// it: a merge status, with what the panel offers of it as main plans it, and a merge write Lo sent.

import type {
  Approval,
  JobView,
  MergeState,
  Method,
  Offer,
  Offering,
  Offers,
  PlanKind,
  Shown,
  Together,
} from '../../contract.ts';

/** The head on screen. */
export const HEAD = 'a'.repeat(40);

/** When a test's statuses were read: now, so none is out of date unless a test says. */
export const NOW = Date.now();

/** The key each kind of plan is kept under. */
export const KEYS = {
  merge: '00000000-0000-4000-8000-000000000001',
  autoMerge: '00000000-0000-4000-8000-000000000002',
  override: '00000000-0000-4000-8000-000000000003',
  ship: '00000000-0000-4000-8000-000000000004',
} as const;

/** An approval of the revision on screen, with nothing else to go with it. */
export const APPROVAL: Approval = { again: false, comments: null, summary: false, alone: false };

/** What a merge takes with it, by where its pull request sits. */
function togetherAt({ place, base }: Pick<MergeState, 'place' | 'base'>): Together | null {
  if (place?.kind === 'stack') {
    const { stack } = place;
    const below = place.below.map((number) => ({
      number,
      title: `Layer ${number}`,
      head: 'c'.repeat(40),
      review: 'approved' as const,
      checks: 'passing' as const,
    }));
    return { kind: 'stack', stack, below, above: [] };
  }
  if (place?.kind !== 'chain') return null;
  const after = place.above.map((pr) => ({ pr, from: `branch-${pr}`, to: base }));
  return { kind: 'chain', before: null, after, needsRebase: place.above };
}

/** What main offers where the status says why there's nothing. */
export const NO_OFFERS: Offers = {
  merge: { kind: 'status' },
  autoMerge: { kind: 'status' },
  override: { kind: 'status' },
  ship: { kind: 'status' },
};

/** Why nothing is offered from `place`, or that Lo is still reading it, or couldn’t. */
function placedAt(place: MergeState['place']): Offering | undefined {
  if (place === null) return { kind: 'reading', what: null };
  if (place.kind === 'convert') return { kind: 'no', why: 'Convert to GitHub stack first' };
  if (place.kind === 'unread') return { kind: 'unread' };
  if (place.kind !== 'refused') return undefined;
  return place.again
    ? { kind: 'reading', what: place.why || null }
    : { kind: 'no', why: place.why };
}

/** What main offers of approving first, and then what `alone` says, from `place`. */
function shipAt(place: MergeState['place'], alone: Shown): Offering {
  const placed = placedAt(place);
  if (!placed) return { kind: 'goes', offer: { key: KEYS.ship, ...alone } };
  // What it approves is known before what the rest takes with it.
  return placed.kind === 'reading' ? { ...placed, alone } : placed;
}

/** What main offers of `state`: what goes by its actions, once it has worked out where it sits. */
function offersOf(state: Omit<MergeState, 'offers'>): Offers {
  const { action, auto, override, ship, place, queue, picked, base, head } = state;
  const { blockers, unchecked, partial, afterPush } = state;
  const goes = (
    key: string,
    kind: PlanKind,
    method: Method | null,
    said: Partial<Pick<Offer, 'named' | 'together'>>,
  ): Offering => ({
    kind: 'goes',
    offer: {
      key,
      login: 'rozed-bot',
      kind,
      method,
      base,
      head,
      named: null,
      together: null,
      commits: state.commits,
      ...said,
    },
  });
  const named = { blockers, unchecked, partial, afterPush, queue };
  const status: Offering = { kind: 'status' };
  return {
    merge:
      action.kind === 'notPossible'
        ? status
        : (placedAt(place) ??
          goes(KEYS.merge, action.kind, action.method, { together: togetherAt(state) })),
    autoMerge:
      auto.kind === 'on'
        ? goes(
            KEYS.autoMerge,
            queue.required ? 'whenReady' : 'autoMerge',
            queue.required ? queue.method : picked,
            { named },
          )
        : status,
    override:
      override.kind === 'override' ? goes(KEYS.override, 'override', picked, { named }) : status,
    ship:
      ship.kind === 'ship'
        ? shipAt(place, {
            login: 'rozed-bot',
            kind: 'merge',
            method: picked,
            base,
            head,
            named: null,
            together: togetherAt(state),
            commits: state.commits,
            approval: APPROVAL,
          })
        : status,
  };
}

/** A pull request ready to squash into `main`, with `change`. */
export function stateOf(change: Partial<MergeState> = {}): MergeState {
  const state: Omit<MergeState, 'offers'> = {
    verdict: 'ready',
    position: null,
    blockers: [],
    autoMerge: null,
    partial: false,
    incomplete: null,
    action: { kind: 'merge', methods: ['SQUASH', 'REBASE'], method: 'SQUASH' },
    auto: { kind: 'notPossible', reason: 'ready' },
    override: { kind: 'notPossible', reason: 'nothingToSkip' },
    ship: { kind: 'notPossible', reason: 'own' },
    afterPush: 'noReview',
    pastChanges: false,
    picked: 'SQUASH',
    methods: { merge: false, squash: true, rebase: true },
    signedCommits: false,
    unchecked: [],
    base: 'main',
    queue: { required: false, method: null },
    yours: null,
    approvedBy: [],
    checks: { passed: 1, total: 1 },
    url: 'https://github.com/rozed-dev/e2e/pull/138',
    head: HEAD,
    readAt: NOW,
    stale: null,
    stall: null,
    off: null,
    place: { kind: 'alone' },
    commits: 'read',
    ...change,
  };
  return { ...state, offers: change.offers ?? offersOf(state) };
}

/** One waiting on two checks alone, for which GitHub turns auto-merge on, with `change`. */
export function waitingOf(change: Partial<MergeState> = {}): MergeState {
  return stateOf({
    verdict: 'waiting',
    blockers: [
      { kind: 'check', check: { name: 'e2e (chromium)', state: 'running', url: null } },
      { kind: 'check', check: { name: 'typecheck', state: 'running', url: null } },
    ],
    action: { kind: 'notPossible', reason: 'blocked' },
    auto: { kind: 'on' },
    ...change,
  });
}

/** One that waits on your approval alone, which merges once you give it, with `change`. */
export function owedOf(change: Partial<MergeState> = {}): MergeState {
  return stateOf({
    verdict: 'waiting',
    blockers: [{ kind: 'approvals', more: 1, codeOwners: [], codeOwnerRule: false }],
    action: { kind: 'notPossible', reason: 'blocked' },
    auto: { kind: 'on' },
    ship: { kind: 'ship' },
    ...change,
  });
}

/** A merge of it Lo sent, standing as `state`, with `change`. */
export function jobOf(state: JobView['state'], change: Partial<JobView> = {}): JobView {
  return {
    key: KEYS.merge,
    owner: 'rozed-dev',
    repo: 'e2e',
    number: 138,
    login: 'rozed-bot',
    kind: 'merge',
    method: 'SQUASH',
    base: 'main',
    head: HEAD,
    already: false,
    state,
    together: null,
    ...change,
  };
}
