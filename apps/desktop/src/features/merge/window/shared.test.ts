// Asking to turn on auto-merge from outside the merge panel, as the merge queue's `a` does for a pull
// request that left the queue: it waits for the first read, then opens the panel, whose main button
// turns it on, or says why nothing would.

import { describe, expect, it } from 'vitest';

import type { MergeState } from '../contract.ts';
import { autoMergeAsked } from './shared.ts';
import { waitingOf } from './test/states.ts';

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
