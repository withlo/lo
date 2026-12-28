// Asking to turn on auto-merge from outside the merge panel, as the merge queue's `a` does for a pull
// request that left the queue: it waits for the first read, then opens the panel, whose main button
// turns it on, or says why nothing would. And whose it is to say how an approval went.

import { describe, expect, it } from 'vitest';

import type { MergeState } from '../contract.ts';
import { autoMergeAsked, saysApproval } from './shared.ts';
import { merging, pullKey } from './store.ts';
import { HEAD, jobOf, KEYS, waitingOf } from './test/states.ts';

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
