// How the window words a pull request in a merge queue: the merge panel's line for one queued or
// ready to join a queue, its rows once it's leaving or left, and the sentence for why it left, for
// each reason GitHub gives, and none for one Lo can't name.

import { describe, expect, it } from 'vitest';

import type { InQueue, LeftQueue, MergeState } from '../contract.ts';
import {
  aheadWords,
  joinLine,
  leftNow,
  leftTitle,
  leftTone,
  leftWhy,
  panelRows,
  queueHead,
  queueRows,
  shownRows,
} from './places.ts';
import { NO_OFFERS } from './test/states.ts';
import { panelHead } from './words.ts';

const RUN = 'https://github.com/rozed-dev/e2e/actions/runs/1';

/** A pull request queued 2nd into `e4/queued`, with `change`. */
function state(change: Partial<MergeState> = {}): MergeState {
  return {
    verdict: 'queued',
    position: 2,
    blockers: [],
    autoMerge: null,
    partial: false,
    incomplete: null,
    action: { kind: 'notPossible', reason: 'queued' },
    auto: { kind: 'notPossible', reason: 'ready' },
    override: { kind: 'notPossible', reason: 'nothingToSkip' },
    ship: { kind: 'notPossible', reason: 'own' },
    afterPush: 'noReview',
    pastChanges: false,
    picked: 'MERGE',
    methods: { merge: true, squash: true, rebase: true },
    signedCommits: false,
    unchecked: [],
    base: 'e4/queued',
    queue: { required: true, method: 'SQUASH' },
    yours: null,
    approvedBy: [],
    checks: { passed: 1, total: 1 },
    url: 'https://github.com/rozed-dev/e2e/pull/134',
    head: 'a'.repeat(40),
    readAt: Date.now(),
    stale: null,
    stall: null,
    off: null,
    place: { kind: 'alone' },
    commits: 'read',
    offers: NO_OFFERS,
    ...change,
  };
}

/** Ready to join `e4/queued`'s queue. */
const READY = state({
  verdict: 'ready',
  position: null,
  action: { kind: 'enqueue', method: 'SQUASH' },
});

const FAILED: InQueue = {
  place: {
    kind: 'listed',
    position: 3,
    state: 'UNMERGEABLE',
    timeToMerge: null,
    failed: [{ name: 'ci', state: 'failed', url: RUN }],
    partial: false,
  },
  left: null,
};

function left(why: LeftQueue['why'], partial = false): LeftQueue {
  return { at: Date.parse('2026-11-16T19:24:30Z'), why, partial };
}

/** The panel's line for one ready to squash into a merge queue, with `ahead` read. */
function joins(ahead: Parameters<typeof aheadWords>[0]) {
  return joinLine('SQUASH', { kind: 'read', ahead });
}

describe('the panel’s line', () => {
  it('says where a queued pull request is, fresher than GitHub’s read of it, or that it’s leaving', () => {
    const queued = state();
    expect(queueHead(panelHead(queued), queued, undefined)).toEqual({
      kind: 'queued',
      verdict: 'Queued',
      before: 'In the merge queue for',
      branch: 'e4/queued',
      after: '· 2nd',
    });
    const third: InQueue = {
      place: {
        kind: 'listed',
        position: 3,
        state: 'QUEUED',
        timeToMerge: null,
        failed: [],
        partial: false,
      },
      left: null,
    };
    expect(queueHead(panelHead(queued), queued, third).after).toBe('· 3rd');
    expect(queueHead(panelHead(queued), queued, FAILED)).toMatchObject({
      kind: 'blocked',
      verdict: 'Leaving merge queue',
      branch: 'e4/queued',
      after: '· 3rd',
    });
    // The queue no longer lists it: it left, and Lo reads whether it merged.
    const gone: InQueue = { place: { kind: 'unlisted', partial: false }, left: null };
    expect(queueHead(panelHead(queued), queued, gone)).toEqual({
      kind: 'waiting',
      verdict: 'Left merge queue',
      before: undefined,
      branch: undefined,
      after: 'Checking…',
    });
    const unplaced = state({ position: null });
    expect(queueHead(panelHead(unplaced), unplaced, undefined)).toMatchObject({
      before: 'In the merge queue for',
      branch: 'e4/queued',
      after: undefined,
    });
  });

  it('says what’s ahead of one ready for the merge queue, once read, or that its place isn’t known', () => {
    const head = panelHead(READY);
    expect(queueHead(head, READY, undefined)).toEqual(head);
    expect(joinLine('SQUASH', { kind: 'reading' })).toBe('Squash, set by the merge queue');
    expect(joins({ kind: 'queue', count: 4, atLeast: false, timeToMerge: 1080 })).toBe(
      'Squash, set by the merge queue · 4 ahead · merges in about 18 min',
    );
    expect(joins({ kind: 'queue', count: 0, atLeast: false, timeToMerge: null })).toBe(
      'Squash, set by the merge queue · 0 ahead',
    );
    expect(joins({ kind: 'none' })).toBe('Squash, set by the merge queue');
    expect(joinLine(null, { kind: 'failed', why: 'x' })).toBe(
      'Method set by the merge queue · place not known',
    );
  });

  it('never reads a queue GitHub left part of out as empty', () => {
    expect(aheadWords({ kind: 'queue', count: 2, atLeast: true, timeToMerge: null })).toBe(
      '2+ ahead',
    );
    expect(
      aheadWords({ kind: 'queue', count: 0, atLeast: true, timeToMerge: null }),
    ).toBeUndefined();
    expect(aheadWords({ kind: 'none' })).toBeUndefined();
  });
});

describe('why it left', () => {
  it('is a sentence for each reason GitHub gives', () => {
    const base = 'e4/queued';
    const why = (reason: LeftQueue['why']) => leftWhy(left(reason), base);
    expect(
      why({
        kind: 'failedChecks',
        checks: [
          { name: 'ci', state: 'failed', url: RUN },
          { name: 'lint', state: 'failed', url: null },
        ],
      }),
    ).toBe('ci and lint failed in the merge queue.');
    expect(why({ kind: 'failedChecks', checks: [] })).toBe('Its checks failed in the merge queue.');
    expect(why({ kind: 'conflict' })).toBe(
      'It conflicts with e4/queued or a pull request ahead of it.',
    );
    expect(why({ kind: 'timedOut' })).toBe('Its checks ran past the merge queue’s time limit.');
    expect(why({ kind: 'removed', by: 'rozed-bot', you: true })).toBe('You removed it.');
    expect(why({ kind: 'removed', by: 'tess-okafor', you: false })).toBe('tess-okafor removed it.');
    expect(why({ kind: 'removed', by: null, you: false })).toBe('It was removed.');
  });

  it('is nothing where GitHub gave no reason Lo can name, and never hedges for what it left out', () => {
    const base = 'e4/queued';
    expect(
      leftWhy(left({ kind: 'other', reason: 'branch_protection_changed' }), base),
    ).toBeUndefined();
    expect(leftWhy(left({ kind: 'other', reason: null }), base)).toBeUndefined();
    expect(leftWhy(left({ kind: 'unknown', why: null }), base)).toBeUndefined();
    expect(leftWhy(left({ kind: 'unknown', why: null }, true), base)).toBeUndefined();
    expect(
      leftWhy(left({ kind: 'unknown', why: 'GitHub can’t be reached.' }), base),
    ).toBeUndefined();
    expect(leftWhy(left({ kind: 'conflict' }, true), base)).toBe(
      'It conflicts with e4/queued or a pull request ahead of it.',
    );
  });

  it('is loud for a failure in the queue, and news for the rest', () => {
    expect(leftTitle(134)).toBe('#134 left the merge queue');
    expect(leftTone(left({ kind: 'timedOut' }))).toBe('danger');
    expect(leftTone(left({ kind: 'removed', by: null, you: false }))).toBe('warn');
    expect(leftTone(left({ kind: 'unknown', why: null }))).toBe('warn');
  });

  it('is news only until it’s queued again or merged', () => {
    const gone: InQueue = { place: null, left: left({ kind: 'conflict' }) };
    expect(leftNow(state({ verdict: 'blocked' }), gone)).toEqual(gone.left);
    expect(leftNow(READY, gone)).toEqual(gone.left);
    expect(leftNow(state(), gone)).toBeUndefined();
    expect(leftNow(state({ verdict: 'merged' }), gone)).toBeUndefined();
    expect(leftNow(READY, undefined)).toBeUndefined();
  });
});

describe('the panel’s rows', () => {
  it('leaves what’s still in the way to approving first’s own steps, once that can go', () => {
    const blockers: MergeState['blockers'] = [
      { kind: 'approvals', more: 1, codeOwners: [], codeOwnerRule: false },
    ];
    const owed = state({ verdict: 'waiting', blockers, partial: true, ship: { kind: 'ship' } });
    const rows = panelRows(owed, undefined);
    const keys = (asked: 'merge' | 'ship', now = owed) =>
      shownRows(rows, now, asked).map(({ key }) => key);
    expect(keys('merge')).toEqual(['approvals', 'partial']);
    expect(keys('ship')).toEqual(['partial']);
    const cant = state({ ...owed, ship: { kind: 'notPossible', reason: 'blocked' } });
    expect(keys('ship', cant)).toEqual(['approvals', 'partial']);
  });

  it('put why it left first, with the runs of the checks that failed', () => {
    const blocked = state({
      verdict: 'blocked',
      position: null,
      blockers: [{ kind: 'check', check: { name: 'ci', state: 'failed', url: RUN } }],
    });
    const gone: InQueue = {
      place: null,
      left: left({ kind: 'failedChecks', checks: [{ name: 'ci', state: 'failed', url: RUN }] }),
    };
    const rows = panelRows(blocked, gone);
    expect(rows.map((row) => row.key)).toEqual(['left', 'checks-failed']);
    expect(rows[0]).toMatchObject({
      kind: 'fail',
      title: 'Left merge queue',
      detail: '1 check failed in the merge queue.',
      inTheWay: false,
      subs: [{ name: 'ci', link: { label: 'Open in browser', url: RUN } }],
    });
    const out = (why: LeftQueue['why'], partial?: boolean) =>
      panelRows(blocked, { place: null, left: left(why, partial) })[0];
    expect(out({ kind: 'removed', by: null, you: true })).toMatchObject({
      kind: 'info',
      detail: 'You removed it.',
    });
    // A login from GitHub keeps its case, first in the sentence or not.
    expect(out({ kind: 'removed', by: 'tess-okafor', you: false })?.detail).toBe(
      'tess-okafor removed it.',
    );
    expect(out({ kind: 'conflict' }, true)?.detail).toBe(
      'It conflicts with e4/queued or a pull request ahead of it.',
    );
    expect(out({ kind: 'unknown', why: null })?.detail).toBeUndefined();
  });

  it('say first that a queued one is leaving, and which checks failed', () => {
    expect(queueRows(state(), FAILED)).toEqual([
      expect.objectContaining({
        key: 'queue-removal',
        title: '1 check failed in the merge queue',
        detail: 'GitHub will remove it from the merge queue.',
        inTheWay: true,
        subs: [
          expect.objectContaining({ name: 'ci', link: { label: 'Open in browser', url: RUN } }),
        ],
      }),
    ]);
    const listed = FAILED.place?.kind === 'listed' ? FAILED.place : undefined;
    if (!listed) throw new Error('not listed');
    expect(queueRows(state(), { place: { ...listed, failed: [] }, left: null })[0]?.title).toBe(
      'Failed in the merge queue',
    );
    expect(queueRows(state(), { place: { ...listed, state: 'MERGEABLE' }, left: null })).toEqual(
      [],
    );
    expect(queueRows(state(), { place: { ...listed, partial: true }, left: null })[0]?.detail).toBe(
      'GitHub will remove it from the merge queue.',
    );
  });

  it('say when its place isn’t known, only where GitHub left part of the queue out', () => {
    expect(queueRows(state(), { place: { kind: 'unlisted', partial: true }, left: null })).toEqual([
      expect.objectContaining({
        key: 'queue-unlisted',
        title: 'Place in merge queue not known',
        inTheWay: false,
      }),
    ]);
    expect(queueRows(state(), { place: { kind: 'unlisted', partial: false }, left: null })).toEqual(
      [],
    );
  });
});
