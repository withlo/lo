// The merge panel's main button, by what's on screen: it merges, or adds to the merge queue; turns on
// auto-merge while waits are all that's in the way; merges past the rules once the reader asked to and
// typed the number under the list they read; and checks a merge Lo can't tell of. It's busy only while
// Lo is reading what a press takes, or as it's pressed; otherwise it can be pressed, or says why not. A
// press sends all the panel said, whether Lo had read what it takes by then or not.

import { describe, expect, it } from 'vitest';

import type { MergeState, Offer, Offering } from '../contract.ts';
import { listOf, typeUnder, type Bypass } from './bypass.ts';
import { litOf, type Lit, type LitNow, type PanelNow } from './lit.ts';
import type { Sent } from './standing.ts';
import { HEAD, KEYS, jobOf, stateOf, waitingOf } from './test/states.ts';

/** The main button of #138's panel on `state`, with `change`. */
function lit(state: MergeState, change: Partial<PanelNow> = {}): Lit | undefined {
  return litOf({
    state,
    number: 138,
    who: { login: 'rozed-bot', repo: 'rozed-dev/e2e' },
    head: HEAD,
    panel: { method: undefined, bypass: undefined, sending: undefined },
    sent: undefined,
    checking: false,
    off: undefined,
    old: undefined,
    ...change,
  });
}

/** What the panel holds of the reader's, with `change`. */
function held(change: Partial<PanelNow['panel']>): Pick<PanelNow, 'panel'> {
  return { panel: { method: undefined, bypass: undefined, sending: undefined, ...change } };
}

/** The field to merge `state` past the rules, with `typed` under the list it has now. */
function under(state: MergeState, typed: string): Bypass {
  const { override } = state.offers;
  if (override.kind !== 'goes') throw new Error('Nothing goes past the rules.');
  return typeUnder(
    { typed: '', list: undefined, before: undefined },
    listOf(override.offer),
    typed,
  );
}

/** `state` with what main offers to merge now as `offering`. */
function offering(state: MergeState, merge: Offering): MergeState {
  return { ...state, offers: { ...state.offers, merge } };
}

/** What main offers to merge now of `state`, with `change`. */
function offerOf(state: MergeState, change: Partial<Offer>): Offering {
  const { merge } = state.offers;
  if (merge.kind !== 'goes') throw new Error('Nothing is offered.');
  return { kind: 'goes', offer: { ...merge.offer, ...change } };
}

/** Whether that button can be pressed, or is busy, or why not. */
function nowOf(state: MergeState, change?: Partial<PanelNow>): LitNow | undefined {
  return lit(state, change)?.now;
}

const READY = { kind: 'ready' };

describe('the merge panel’s main button', () => {
  it('names what a press sends, wherever the pull request goes', () => {
    expect(lit(stateOf())).toMatchObject({ does: 'merge', label: 'Merge #138', now: READY });
    expect(lit(stateOf({ place: { kind: 'stack', stack: 90, below: [136, 137] } }))?.label).toBe(
      'Merge 3 layers',
    );
    const queue = { required: true, method: 'SQUASH' } as const;
    expect(lit(stateOf({ action: { kind: 'enqueue', method: 'SQUASH' }, queue }))).toMatchObject({
      does: 'merge',
      label: 'Add to merge queue',
      now: READY,
    });
  });

  it('turns on auto-merge while waits are all that’s in the way, and is gone once GitHub does the rest', () => {
    expect(lit(waitingOf())).toMatchObject({
      does: 'autoMerge',
      label: 'Turn on auto-merge',
      now: READY,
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
    expect(lit(state)).toMatchObject({
      does: 'merge',
      label: 'Merge #138',
      now: { kind: 'off', why: '2 checks running' },
    });
    for (const typed of ['', '13', '1388']) {
      expect(lit(state, held({ bypass: under(state, typed) }))).toMatchObject({
        does: 'override',
        label: 'Bypass rules and merge',
        now: { kind: 'off', why: 'Type 138 first' },
      });
    }
    const typed = lit(state, held({ bypass: under(state, '138') }));
    expect(typed?.now).toEqual(READY);
    expect(typed?.press).toMatchObject({ asked: 'override', key: KEYS.override, typed: '138' });
    // Even where waits are all that's in the way, and auto-merge would otherwise be it.
    const waits = waitingOf({ override: { kind: 'override' } });
    expect(lit(waits, held({ bypass: under(waits, '138') }))?.does).toBe('override');
  });

  it('counts the number only under the list it was typed under, and never while that’s being read', () => {
    const state = waitingOf({ override: { kind: 'override' } });
    const bypass = under(state, '138');
    const { blockers } = state;
    const more = waitingOf({
      override: { kind: 'override' },
      blockers: [
        ...blockers,
        { kind: 'check', check: { name: 'lint', state: 'running', url: null } },
      ],
    });
    expect(lit(more, held({ bypass }))?.now).toEqual({ kind: 'off', why: 'Type 138 first' });
    expect(lit(more, held({ bypass }))?.press?.typed).toBe('');
    const reading = {
      ...state,
      offers: { ...state.offers, override: { kind: 'reading', what: null } as const },
    };
    expect(lit(reading, held({ bypass }))).toMatchObject({
      does: 'override',
      now: { kind: 'busy', working: 'Checking…', why: 'Rules are still being checked' },
      press: undefined,
    });
  });

  it('is busy only while something is being read, and otherwise always says why it can’t', () => {
    expect(nowOf(stateOf(), { off: 'Offline' })).toEqual({ kind: 'off', why: 'Offline' });
    expect(nowOf(stateOf(), { old: 'Showing r3. r5 is newest' })).toEqual({
      kind: 'off',
      why: 'Showing r3. r5 is newest',
    });
    expect(nowOf(stateOf({ place: { kind: 'convert', offer: 'x' } }))).toEqual({
      kind: 'off',
      why: 'Convert to GitHub stack first',
    });
    // Where it sits isn't known yet, or is being looked up again.
    for (const place of [null, { kind: 'refused', why: 'Checking stack', again: true } as const]) {
      expect(nowOf(stateOf({ place }))).toEqual({ kind: 'busy', working: 'Checking…' });
    }
    // Main always says why there's nothing, whatever it is.
    const others: [Offering, string][] = [
      [{ kind: 'no', why: 'Merge #137 first.' }, 'Merge #137 first.'],
      [{ kind: 'old', shown: 'r3', newest: 'r5' }, 'A newer revision is on GitHub'],
      [{ kind: 'status' }, 'Merge status isn’t known'],
    ];
    for (const [merge, said] of others) {
      expect(nowOf(offering(stateOf(), merge))).toEqual({ kind: 'off', why: said });
    }
  });

  it('is busy as pressed until main has it, and “Checking…” while it’s held', () => {
    expect(lit(stateOf(), held({ sending: 'confirm' }))).toMatchObject({
      now: { kind: 'busy', working: 'Merging…' },
      press: undefined,
    });
    const checking = { now: { kind: 'busy', working: 'Checking…' }, press: undefined };
    expect(lit(stateOf(), held({ sending: 'hold' }))).toMatchObject(checking);
    const sent: Sent = {
      job: jobOf({ kind: 'checking' }),
      held: true,
      going: false,
      needs: false,
      back: false,
    };
    expect(lit(stateOf(), { sent })).toMatchObject(checking);
  });

  it('presses for all the panel says: the revision, the branch, the method, the account and the kind', () => {
    // Before Lo has read what it takes, a press is for what the status says, with no key.
    const reading = lit(stateOf({ place: null, commits: 'reading' }))?.press;
    expect(reading).toEqual({
      asked: 'merge',
      key: undefined,
      shown: {
        login: 'rozed-bot',
        kind: 'merge',
        method: 'SQUASH',
        base: 'main',
        head: HEAD,
        named: null,
        together: null,
        commits: 'reading',
      },
      typed: undefined,
    });
    expect(lit(stateOf({ place: null }), { head: 'b'.repeat(40) })?.press?.shown.head).toBe(
      'b'.repeat(40),
    );
    const queue = { required: true, method: 'SQUASH' } as const;
    const queued = stateOf({ place: null, action: { kind: 'enqueue', method: 'SQUASH' }, queue });
    expect(lit(queued)?.press?.shown.kind).toBe('enqueue');
    // Auto-merge names what it waits for, and what a push would do.
    const waits = waitingOf();
    const autoMerge = { kind: 'reading', what: null } as const;
    const auto = lit({ ...waits, offers: { ...waits.offers, autoMerge } })?.press;
    const named = {
      blockers: waits.blockers,
      unchecked: [],
      partial: false,
      afterPush: 'noReview',
      queue: { required: false, method: null },
    };
    expect(auto).toMatchObject({ asked: 'autoMerge', shown: { kind: 'autoMerge', named } });
    // Once it has, it's for what main offers, whatever that names.
    const press = lit(stateOf())?.press;
    expect(press).toMatchObject({ asked: 'merge', key: KEYS.merge, shown: { named: null } });
    const pressed = (change: Partial<Offer>) =>
      lit(offering(stateOf(), offerOf(stateOf(), change)))?.press?.shown;
    expect(lit(waits)?.press?.shown).toEqual(auto?.shown);
    expect(pressed({ login: 'someone-else' })?.login).toBe('someone-else');
    expect(pressed({ head: 'b'.repeat(40) })?.head).toBe('b'.repeat(40));
    expect(pressed({ base: 'release' })?.base).toBe('release');
    const stacked = lit(stateOf({ place: { kind: 'stack', stack: 90, below: [137] } }));
    expect(stacked?.press?.shown.together).toMatchObject({ kind: 'stack', stack: 90 });
    // Whose commits it takes holds up no press, which says what the panel had of them.
    for (const commits of ['reading', 'unread', 'read'] as const) {
      expect(lit(stateOf({ commits }))).toMatchObject({
        now: READY,
        press: { shown: { commits } },
      });
    }
    expect(lit(stateOf(), held({ method: 'REBASE' }))?.press?.shown.method).toBe('REBASE');
    expect(lit(waitingOf())?.press?.shown.kind).toBe('autoMerge');
  });

  it('checks a merge Lo can’t tell of, until a read says the pull request is still open', () => {
    const lost = { kind: 'unknown', why: 'noAnswer', text: '', askAgain: false } as const;
    const sent = (shows: 'open' | null): Sent => ({
      job: jobOf({ ...lost, shows }),
      held: false,
      going: false,
      needs: true,
      back: false,
    });
    expect(lit(stateOf(), { sent: sent(null) })).toMatchObject({
      does: 'check',
      label: 'Check again',
      now: READY,
      press: undefined,
    });
    expect(lit(stateOf(), { sent: sent(null), checking: true })?.now).toEqual({
      kind: 'busy',
      working: 'Checking…',
    });
    expect(lit(stateOf(), { sent: sent('open') })?.does).toBe('merge');
  });
});
