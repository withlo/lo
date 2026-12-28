// The merge panel's main button, by what's on screen: it merges, or adds to the merge queue; turns on
// auto-merge while waits are all that's in the way; approves first once the reader asked to; merges past
// the rules once they asked to and typed the number; and checks a merge Lo can't tell of. It says why it can't, and while Lo is still
// finding out what a press would send, it's busy, and what it asks is as the panel says it.

import { describe, expect, it } from 'vitest';

import type { MergeState } from '../contract.ts';
import { litOf, type PanelNow } from './lit.ts';
import { APPROVAL, jobOf, KEYS, owedOf, stateOf, waitingOf } from './test/states.ts';

/** The main button of #138's panel on `state`, with `change`. */
function lit(state: MergeState, change: Partial<PanelNow> = {}) {
  return litOf({
    state,
    number: 138,
    who: { login: 'rozed-bot', repo: 'rozed-dev/e2e' },
    ...held({}),
    sent: undefined,
    checking: false,
    off: undefined,
    old: undefined,
    ...change,
  });
}

/** What the panel holds of the reader's, with `change`. */
function held(change: Partial<PanelNow['panel']>): Pick<PanelNow, 'panel'> {
  return {
    panel: { method: undefined, bypass: undefined, ship: false, sending: false, ...change },
  };
}

describe('the merge panel’s main button', () => {
  it('names what a press sends, wherever the pull request goes', () => {
    expect(lit(stateOf())).toMatchObject({
      does: 'merge',
      label: 'Merge #138',
      off: undefined,
      busy: false,
      pressed: 'Merging…',
    });
    expect(lit(stateOf({ place: { kind: 'stack', stack: 90, below: [136, 137] } }))?.label).toBe(
      'Merge 3 layers',
    );
    const queue = { required: true, method: 'SQUASH' } as const;
    expect(lit(stateOf({ action: { kind: 'enqueue', method: 'SQUASH' }, queue }))).toMatchObject({
      does: 'merge',
      label: 'Add to merge queue',
      pressed: 'Adding…',
    });
  });

  it('turns on auto-merge while waits are all that’s in the way, and is gone once GitHub does the rest', () => {
    expect(lit(waitingOf())).toMatchObject({
      does: 'autoMerge',
      label: 'Turn on auto-merge',
      busy: false,
      off: undefined,
    });
    const on = waitingOf({
      auto: { kind: 'off' },
      autoMerge: { method: 'SQUASH', by: 'rozed-bot' },
    });
    expect(lit(on)).toBeUndefined();
    const queued = stateOf({
      verdict: 'queued',
      action: { kind: 'notPossible', reason: 'queued' },
    });
    expect(lit(queued)).toBeUndefined();
  });

  it('merges past the rules only once the reader asked to, with the number typed', () => {
    const state = waitingOf({
      verdict: 'blocked',
      auto: { kind: 'notPossible', reason: 'blocked' },
      override: { kind: 'override' },
    });
    expect(lit(state)).toMatchObject({ does: 'merge', label: 'Merge #138' });
    expect(lit(state)?.off).toBe('2 checks running');
    for (const typed of ['', '13', '1388']) {
      expect(lit(state, held({ bypass: typed }))).toMatchObject({
        does: 'override',
        label: 'Bypass rules and merge',
        off: 'Type 138 first',
      });
    }
    expect(lit(state, held({ bypass: '138' }))?.off).toBeUndefined();
    // Even where waits are all that's in the way, and auto-merge would otherwise be it.
    const waits = waitingOf({ override: { kind: 'override' } });
    expect(lit(waits, held({ bypass: '138' }))?.does).toBe('override');
  });

  it('approves first once the reader asked to, and does what’s left where there’s nothing to approve', () => {
    expect(lit(owedOf())?.does).toBe('autoMerge');
    const asked = held({ ship: true });
    expect(lit(owedOf(), asked)).toMatchObject({
      does: 'ship',
      label: 'Approve and merge',
      busy: false,
      off: undefined,
      pressed: 'Approving…',
    });
    // Auto-merge is on, so approving is all that's left to do from here.
    const { ship: offer } = owedOf().offers;
    const alone = { ...offer!, approval: { ...APPROVAL, alone: true } };
    const on = owedOf({ offers: { ...owedOf().offers, ship: alone } });
    expect(lit(on, asked)?.label).toBe('Approve');
    for (const reason of ['own', 'approved'] as const) {
      const state = stateOf({ ship: { kind: 'notPossible', reason } });
      expect(lit(state, asked)).toMatchObject({ does: 'merge', label: 'Merge #138' });
    }
    // Where it can't, it says why, rather than do something else.
    const above = owedOf({ ship: { kind: 'where', why: '#137 would merge too' } });
    expect(lit(above, asked)).toMatchObject({ does: 'ship', off: '#137 would merge too' });
    const elsewhere = owedOf({ ship: { kind: 'notPossible', reason: 'elsewhere' } });
    expect(lit(elsewhere, asked)?.off).toBe('Your pending review is on another revision');
    // While where it sits is worked out, it waits, and asks the same once that's known.
    const placing = lit(owedOf({ place: null }), asked);
    expect(placing).toMatchObject({ busy: true, off: undefined, working: 'Checking…' });
  });

  it('is “Approving…” until GitHub has taken the approval, whatever follows', () => {
    const job = jobOf({ kind: 'sending' }, { key: KEYS.ship, kind: 'autoMerge', approval: 'now' });
    const sent = { job, going: true, needs: false };
    expect(lit(owedOf(), { sent })).toMatchObject({ busy: true, working: 'Approving…' });
  });

  it('says why it can’t, and never sends what isn’t planned', () => {
    expect(lit(stateOf(), { off: 'Offline' })?.off).toBe('Offline');
    expect(lit(stateOf(), { old: 'r5 is out of date' })?.off).toBe('r5 is out of date');
    const convert = stateOf({ place: { kind: 'convert', offer: 'x' } });
    expect(lit(convert)).toMatchObject({ off: 'Convert to GitHub stack first', busy: false });
    // Where it sits isn't known yet, or is being looked up again.
    for (const place of [null, { kind: 'refused', why: 'Checking stack', again: true } as const]) {
      expect(lit(stateOf({ place }))).toMatchObject({
        off: undefined,
        busy: true,
        working: 'Checking…',
        pressed: 'Merging…',
      });
    }
  });

  it('is busy as pressed until main has it', () => {
    expect(lit(stateOf(), held({ sending: true }))).toMatchObject({
      busy: true,
      working: 'Merging…',
      asks: undefined,
    });
  });

  it('asks the same as its plan comes in, and something else once anything it says changed', () => {
    const before = lit(stateOf({ place: null }))?.asks;
    expect(before).toBeDefined();
    expect(lit(stateOf())?.asks).toBe(before);
    const others = [
      lit(stateOf({ base: 'release' })),
      lit(stateOf({ head: 'b'.repeat(40) })),
      lit(stateOf({ place: { kind: 'stack', stack: 90, below: [137] } })),
      lit(stateOf(), held({ method: 'REBASE' })),
      lit(waitingOf()),
    ];
    for (const other of others) expect(other?.asks).not.toBe(before);
  });

  it('checks a merge Lo can’t tell of, until a read says the pull request is still open', () => {
    const lost = { kind: 'unknown', why: 'noAnswer', text: '', askAgain: false } as const;
    const sent = (shows: 'open' | null) => ({
      job: jobOf({ ...lost, shows }),
      going: false,
      needs: true,
    });
    expect(lit(stateOf(), { sent: sent(null) })).toMatchObject({
      does: 'check',
      label: 'Check again',
      busy: false,
    });
    expect(lit(stateOf(), { sent: sent(null), checking: true })?.busy).toBe(true);
    expect(lit(stateOf(), { sent: sent('open') })?.does).toBe('merge');
  });
});
