// What `a` and a merge past the rules do in the merge panel, from what GitHub said: auto-merge on when only waits
// block, off when it's on, and a merge past the rules for an account that may, when rules are in
// the way; either goes only where a merge's write can name it, alone or a GitHub stack's bottom.
// Approving and merging goes when there's something of yours to approve and a merge can follow it,
// from where that merge takes nothing you haven't approved.

import { noBranchRules, type MergeFacts } from '@lo/github';
import type { Local } from '@lo/review';
import { expect, test } from 'vitest';

import { aloneOrBottom } from './auto.ts';
import type { Place } from './placing.ts';
import { stateOf } from './status.ts';
import { factsOf, HEAD } from './test/facts.ts';

const LOCAL: Local = {
  headOnScreen: HEAD,
  preferredMethod: undefined,
  headContainsBase: undefined,
};
const PULL = { owner: 'rozed-dev', repo: 'e2e', number: 138 };

function stateFor(...args: Parameters<typeof factsOf>) {
  return stateOf({ facts: factsOf(...args), local: LOCAL, readAt: 5, pull: PULL });
}

type Pull = Partial<MergeFacts['pullRequest']>;
type Check = MergeFacts['pullRequest']['checks'][number];

const RUNNING: Check = {
  kind: 'checkRun',
  name: 'ci',
  status: 'IN_PROGRESS',
  conclusion: undefined,
  url: undefined,
};
const FAILED: Check = { ...RUNNING, status: 'COMPLETED', conclusion: 'FAILURE' };
const WAITING: Pull = { mergeState: 'BLOCKED', checksPending: true, checks: [RUNNING] };

test('`a` turns auto-merge on only when what blocks it is a wait, or one Lo can’t see all of', () => {
  expect(stateFor(WAITING).auto).toEqual({ kind: 'on' });
  expect(stateFor().auto).toEqual({ kind: 'notPossible', reason: 'ready' });
  expect(stateFor({ mergeState: 'BLOCKED', checks: [FAILED] }).auto).toEqual({
    kind: 'notPossible',
    reason: 'blocked',
  });
  // GitHub blocks it for what Lo can't see: auto-merge waits for that too.
  expect(stateFor({ mergeState: 'BLOCKED' }).auto).toEqual({ kind: 'on' });
  // GitHub says no, as for a repository that doesn't allow it.
  expect(stateFor({ ...WAITING, viewerCanEnableAutoMerge: false }).auto).toEqual({
    kind: 'notPossible',
    reason: 'notAllowed',
  });
  expect(stateFor({ ...WAITING, inQueue: true, queueRequired: true }).auto).toEqual({
    kind: 'notPossible',
    reason: 'queued',
  });
});

test('`a` with auto-merge on turns it off, when GitHub lets the account', () => {
  const on: Pull = { ...WAITING, autoMerge: { method: 'SQUASH', enabledBy: 'jun-park' } };
  expect(stateFor({ ...on, viewerCanDisableAutoMerge: true }).auto).toEqual({ kind: 'off' });
  expect(stateFor(on).auto).toEqual({ kind: 'notPossible', reason: 'cantTurnOff' });
});

test('a merge past the rules is there for an account that may bypass them, when rules are in the way', () => {
  const owed: Pull = { mergeState: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' };
  expect(stateFor({ ...owed, viewerCanMergeAsAdmin: true }).override).toEqual({ kind: 'override' });
  expect(stateFor(owed).override).toEqual({ kind: 'notPossible', reason: 'noPermission' });
  expect(stateFor({ viewerCanMergeAsAdmin: true }).override).toEqual({
    kind: 'notPossible',
    reason: 'nothingToSkip',
  });
  // No rule makes these, so none is skipped.
  expect(stateFor({ ...owed, viewerCanMergeAsAdmin: true, draft: true }).override).toEqual({
    kind: 'notPossible',
    reason: 'draft',
  });
  expect(
    stateFor({
      ...owed,
      viewerCanMergeAsAdmin: true,
      mergeable: 'CONFLICTING',
      mergeState: 'DIRTY',
    }).override,
  ).toEqual({ kind: 'notPossible', reason: 'conflicts' });
  // In the merge queue, it merges once the queue's checks pass.
  expect(
    stateFor({ ...owed, viewerCanMergeAsAdmin: true, inQueue: true, queueRequired: true }).override,
  ).toEqual({ kind: 'notPossible', reason: 'queued' });
  // GitHub merges past the rules only a GitHub stack's bottom layer.
  const stack = {
    number: 7,
    position: 2,
    base: 'main',
    baseRead: true,
    queueRequired: false,
    queueMethod: undefined,
  };
  expect(
    stateFor({ ...owed, viewerCanMergeAsAdmin: true, base: 'merge/7/stack-1' }, { stack }).override,
  ).toEqual({ kind: 'notPossible', reason: 'stackLayer' });
  expect(
    stateFor({ ...owed, viewerCanMergeAsAdmin: true }, { stack: { ...stack, position: 1 } })
      .override,
  ).toEqual({ kind: 'override' });
});

/** A base branch's rule that wants one approval. */
const REVIEW = {
  requiredApprovals: 1,
  codeOwnerReview: false,
  conversationResolution: false,
  dismissStaleReviews: false,
  lastPushApproval: false,
  allowedMethods: undefined,
  requiredReviewers: false,
  extraApprovalForCopilot: false,
};

function rulesWith(rule: typeof REVIEW): Partial<MergeFacts> {
  return { rules: { ...noBranchRules('main'), rules: [{ kind: 'pullRequest', rule }] } };
}

/** What approving and merging does with mira-chen's #138, waiting on a review, from `place`. */
function shipFor(pull: Pull = {}, place?: Place) {
  const owed: Pull = { mergeState: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' };
  const theirs: Pull = { author: 'mira-chen', viewerDidAuthor: false, ...owed, ...pull };
  const facts = factsOf(theirs, rulesWith(REVIEW));
  return stateOf({ facts, local: LOCAL, readAt: 5, pull: PULL, ...(place && { place }) }).ship;
}

test('approving and merging goes when your approval lets the merge follow, now or after waits', () => {
  expect(shipFor()).toEqual({ kind: 'ship' });
  expect(shipFor({ checks: [RUNNING], checksPending: true })).toEqual({ kind: 'ship' });
  // Nothing needs your approval, and it's still yours to give.
  expect(shipFor({ mergeState: 'CLEAN', reviewDecision: undefined })).toEqual({ kind: 'ship' });

  const yours = { author: 'rozed-bot', commit: HEAD, authorCanPush: true, onBehalfOf: [] };
  const pendingReview = {
    id: 'PRR_1',
    commit: { oid: 'c'.repeat(40) },
    comments: { totalCount: 1 },
  };
  const waits = { checks: [RUNNING], checksPending: true };
  const without: [Pull, string][] = [
    [{ state: 'MERGED' }, 'merged'],
    [{ state: 'CLOSED' }, 'closed'],
    [{ draft: true }, 'draft'],
    [{ author: 'rozed-bot', viewerDidAuthor: true }, 'own'],
    [{ reviews: [{ ...yours, state: 'APPROVED' }] }, 'approved'],
    [{ pendingReview }, 'elsewhere'],
    [{ head: 'c'.repeat(40) }, 'unread'],
    [{ checks: [FAILED] }, 'blocked'],
    [{ ...waits, viewerCanEnableAutoMerge: false }, 'noAutoMerge'],
  ];
  for (const [pull, reason] of without) {
    expect(shipFor(pull)).toEqual({ kind: 'notPossible', reason });
  }
});

/** Where a pull request sits, whose merge is decided by what decides it as it stands. */
function at(where: Place['where'], taking: Place['taking']): Place {
  return { where, taking, onto: (facts) => facts, commits: 'read', tries: 1 };
}

/** An open layer below in a GitHub stack. */
function layer(number: number) {
  return { number, title: '', head: HEAD, review: null, checks: null };
}

test('approving and merging says where it can’t go, and nothing while Lo still finds out', () => {
  const above = at(
    { kind: 'githubStack', stack: 7, below: [136, 137] },
    { kind: 'stack', stack: 7, below: [layer(136), layer(137)], above: [] },
  );
  expect(shipFor({}, above)).toEqual({ kind: 'where', why: '#136 and #137 would merge too' });
  // Auto-merge follows, which goes only from the bottom.
  const waits = { checks: [RUNNING], checksPending: true };
  expect(shipFor(waits, above)).toEqual({ kind: 'where', why: 'Merge #136 first' });
  // On already, so nothing follows from here.
  const autoMerge = { method: 'SQUASH', enabledBy: 'jun-park' };
  expect(shipFor({ ...waits, autoMerge }, above)).toEqual({ kind: 'ship' });

  const bottom = at(
    { kind: 'chainAbove', bottom: 136 },
    { kind: 'refused', why: 'Merge #136 first' },
  );
  expect(shipFor({}, bottom)).toEqual({ kind: 'where', why: 'Merge #136 first' });
  // While it's read, however far that has got, what the panel offers says so.
  for (const text of ['', 'Checking 4 base branches']) {
    const notYet = { kind: 'unknown', why: { kind: 'lookups' }, text, listAgain: false } as const;
    const reading = at(notYet, { kind: 'refused', why: text, reading: true });
    for (const pull of [{}, waits]) expect(shipFor(pull, reading)).toEqual({ kind: 'ship' });
  }
  // Nor once Lo couldn't read it, which may be read again.
  const why = 'GitHub didn’t respond.';
  const gaveUp = {
    kind: 'unknown',
    why: { kind: 'unread' },
    text: why,
    listAgain: false,
    gaveUp: true,
  } as const;
  const unread = at(gaveUp, { kind: 'unread', why });
  for (const pull of [{}, waits]) expect(shipFor(pull, unread)).toEqual({ kind: 'ship' });
  expect(shipFor({}, at({ kind: 'alone' }, { kind: 'alone' }))).toEqual({ kind: 'ship' });
});

test('a push before auto-merge merges keeps the approvals unless the rules dismiss them', () => {
  expect(stateFor().afterPush).toBe('noReview');
  expect(stateFor({}, rulesWith(REVIEW)).afterPush).toBe('keepsApprovals');
  expect(stateFor({}, rulesWith({ ...REVIEW, dismissStaleReviews: true })).afterPush).toBe(
    'newApproval',
  );
});

test('it merges past changes requested only where the base’s rules require no pull request', () => {
  expect(stateFor().pastChanges).toBe(true);
  expect(stateFor({}, rulesWith({ ...REVIEW, requiredApprovals: 0 })).pastChanges).toBe(false);
});

test('either goes alone, or from a GitHub stack’s bottom layer, never with layers below it', () => {
  expect(aloneOrBottom({ kind: 'alone' }, 138, true)).toBeUndefined();
  expect(aloneOrBottom({ kind: 'githubStack', stack: 7, below: [] }, 138, false)).toBeUndefined();
  expect(aloneOrBottom({ kind: 'githubStack', stack: 7, below: [136, 137] }, 138, true)).toBe(
    'Only a GitHub stack’s bottom layer can bypass rules',
  );
  expect(aloneOrBottom({ kind: 'githubStack', stack: 7, below: [136, 137] }, 138, false)).toBe(
    'Merge #136 first',
  );
  expect(aloneOrBottom({ kind: 'chainBottom' }, 138, false)).toBe(
    'Layers above #138 would lose their base branch',
  );
  expect(aloneOrBottom({ kind: 'chainAbove', bottom: 136 }, 138, false)).toBe('Merge #136 first');
});
