// Asking to turn on auto-merge from outside the merge panel, as the merge queue's `a` does for a pull
// request that left the queue: it waits for the first read, then opens the panel, whose main button
// turns it on, or says why nothing would. The pull request on screen in its merge queue, for the
// queue's `dd` in its merge panel. And whose it is to say how an approval went.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { MergeState, MergeView, QueuePlace } from '../contract.ts';
import { forgetQueued, takeQueued } from './queued.ts';
import {
  autoMergeAsked,
  mergesPast,
  queuedPull,
  saysApproval,
  type MergesItself,
} from './shared.ts';
import { merging, pullKey, statuses } from './store.ts';
import { HEAD, jobOf, KEYS, waitingOf } from './test/states.ts';

const TAB: PullTab = {
  id: 't1',
  kind: 'pull',
  owner: 'rozed-dev',
  repo: 'e2e',
  number: 138,
  title: 't',
  state: 'open',
};

/** The tab on screen, and what its header has of its pull request. */
const on = vi.hoisted(() => ({
  tab: undefined as PullTab | undefined,
  pull: { acting: { kind: 'account', login: 'rozed-bot' }, header: { title: 'Rate limit' } },
}));

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => on.tab,
  pullOf: () => on.pull,
}));

/** A pull request into a branch with a merge queue, waiting on its checks, with `change`. */
function state(change: Partial<MergeState> = {}): MergeState {
  return waitingOf({ base: 'e4/queued', queue: { required: true, method: 'SQUASH' }, ...change });
}

describe('asking to turn on auto-merge from outside the panel', () => {
  it('waits for the first read, then opens the panel', () => {
    expect(autoMergeAsked(undefined, 261)).toBeUndefined();
    expect(autoMergeAsked({ kind: 'loading' }, 261)).toBeUndefined();
    expect(autoMergeAsked({ kind: 'known', state: state() }, 261)).toEqual({ kind: 'panel' });
  });

  it('never turns off auto-merge that’s on, and says why it can’t turn it on', () => {
    expect(autoMergeAsked({ kind: 'known', state: state({ auto: { kind: 'off' } }) }, 261)).toEqual(
      { kind: 'said', why: 'Auto-merge is already on', panel: true },
    );
    expect(
      autoMergeAsked(
        { kind: 'known', state: state({ auto: { kind: 'notPossible', reason: 'closed' } }) },
        261,
      ),
    ).toEqual({ kind: 'said', why: '#261 is closed', panel: true });
    expect(autoMergeAsked({ kind: 'none', why: 'Sign in to merge' }, 261)).toEqual({
      kind: 'said',
      why: 'Sign in to merge',
      panel: false,
    });
  });
});

/** Main says #138's merge status is `view`. */
function reads(view: MergeView): void {
  statuses.setState({ views: new Map([[TAB.id, view]]) });
}

/**
 * What merges a pull request past changes requested, with `change` and at `place` in its queue, where
 * no rule stops it.
 */
function past(change: Partial<MergeState>, place?: QueuePlace): MergesItself | undefined {
  return mergesPast({ kind: 'known', state: state({ pastChanges: true, ...change }) }, place);
}

describe('what merges a pull request past changes requested', () => {
  it('is its queue, or auto-merge where no rule stops it', () => {
    const auto = {
      autoMerge: { method: 'SQUASH', by: 'jun-park' },
      auto: { kind: 'off' },
    } satisfies Partial<MergeState>;
    expect(past({})).toBeUndefined();
    expect(past(auto)).toBe('autoMerge');
    const kept = { kind: 'notPossible', reason: 'cantTurnOff' } as const;
    expect(past({ ...auto, auto: kept })).toBe('autoMergeKept');
    expect(past({ ...auto, pastChanges: false })).toBeUndefined();
    const queued = { verdict: 'queued', position: 3 } as const;
    expect(past({ ...auto, ...queued })).toBe('queue');
    expect(past({ ...queued, pastChanges: false })).toBe('queue');
    // Merged or closed, GitHub may still name it.
    expect(past({ ...auto, verdict: 'merged' })).toBeUndefined();
    expect(past({ ...auto, verdict: 'closed' })).toBeUndefined();
    expect(mergesPast({ kind: 'loading' }, undefined)).toBeUndefined();
  });

  it('is no queue that it’s leaving, or left', () => {
    const queued = { verdict: 'queued', position: 3 } as const;
    const place = {
      kind: 'listed',
      position: 3,
      state: 'AWAITING_CHECKS',
      timeToMerge: null,
      failed: [],
      partial: false,
    } satisfies QueuePlace;
    expect(past(queued, place)).toBe('queue');
    expect(past(queued, { ...place, state: 'UNMERGEABLE' })).toBeUndefined();
    expect(past(queued, { kind: 'unlisted', partial: false })).toBeUndefined();
    // Where Lo can't see all of the queue, it may be in it.
    expect(past(queued, { kind: 'unlisted', partial: true })).toBe('queue');
  });
});

describe('the pull request on screen in its merge queue', () => {
  beforeEach(() => {
    on.tab = TAB;
    forgetQueued(TAB.id);
    merging.setState({ jobs: new Map(), seen: new Set() });
  });

  const queued = state({ verdict: 'queued', position: 3 });

  it('is named with its queue, who it acts as and its place, as the queue last had it', () => {
    reads({ kind: 'known', state: queued });
    const pull = {
      tab: TAB,
      title: 'Rate limit',
      branch: 'e4/queued',
      login: 'rozed-bot',
      position: 3,
    };
    expect(queuedPull()).toEqual(pull);
    const place: QueuePlace = {
      kind: 'listed',
      position: 2,
      state: 'AWAITING_CHECKS',
      timeToMerge: null,
      failed: [],
      partial: false,
    };
    takeQueued({ id: TAB.id, queue: { place, left: null } });
    expect(queuedPull()).toEqual({ ...pull, position: 2 });
  });

  it('is none while Lo reads it, joins it, or where it isn’t in one, saying which', () => {
    reads({ kind: 'loading' });
    expect(queuedPull()).toBe('Checking…');
    reads({ kind: 'known', state: state() });
    expect(queuedPull()).toBe('#138 isn’t in the merge queue');
    const job = jobOf({ kind: 'sending' }, { kind: 'enqueue' });
    merging.setState({ jobs: new Map([[pullKey('rozed-dev', 'e2e', 138), job]]) });
    expect(queuedPull()).toBe('Checking…');
    on.tab = undefined;
    expect(queuedPull()).toBe('Open a pull request first');
  });
});

/** Whether how an approval of `head` on #138 went is the merge status's to say. */
function says(head?: string): boolean {
  return saysApproval('Rozed-Dev/e2e', 138, head);
}

/** Main says Lo is sending a merge of #138, with `change`. */
function sent(change: Parameters<typeof jobOf>[1]): void {
  const job = jobOf({ kind: 'sending' }, change);
  merging.setState({ jobs: new Map([[pullKey('rozed-dev', 'e2e', 138), job]]) });
}

it('leaves how an approval goes to the merge status only where a merge follows it, until that’s known', () => {
  expect(says()).toBe(false);
  sent({});
  expect(says(HEAD)).toBe(false);
  for (const approval of ['now', 'unknown'] as const) {
    sent({ approval });
    expect([says(), says(HEAD), says('b'.repeat(40))]).toEqual([true, true, false]);
  }
  // Dismissed, the merge status says no more of it.
  merging.setState({ seen: new Set([KEYS.merge]) });
  expect(says(HEAD)).toBe(false);
  merging.setState({ seen: new Set() });
  // Over, a later review of that revision is another one.
  for (const approval of ['waits', 'done', 'failed'] as const) {
    sent({ approval });
    expect([says(), says(HEAD)]).toEqual([false, false]);
  }
  merging.setState({ jobs: new Map() });
});
