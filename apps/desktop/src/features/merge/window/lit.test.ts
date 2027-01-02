// The merge panel's main button, by what's on screen: it merges, or adds to the merge queue; turns on
// auto-merge while waits are all that's in the way; approves first once the reader asked to; merges past
// the rules once they asked to and typed the number under the list they read; and checks a merge Lo can't
// tell of. It's busy only while Lo is reading what a press takes, or as it's pressed; otherwise it can be
// pressed, or says why not. A press sends all the panel said, whether Lo had read what it takes by then or
// not. What the panel's title is of goes with it.

import { describe, expect, it } from 'vitest';

import type { MergeState, Offer, Offering } from '../contract.ts';
import { listOf, typeUnder, type Bypass } from './bypass.ts';
import { litOf, titleOf, type Lit, type LitNow, type PanelNow, type TitleOf } from './lit.ts';
import type { Sent } from './standing.ts';
import { APPROVAL, HEAD, KEYS, jobOf, owedOf, stateOf, waitingOf } from './test/states.ts';

/** The main button of #138's panel on `state`, with `change`. */
function lit(state: MergeState, change: Partial<PanelNow> = {}): Lit | undefined {
  return litOf(panelOf(state, change));
}

/** What the title of #138's panel on `state` is of, with `change`. */
function titled(state: MergeState, change: Partial<PanelNow> = {}): TitleOf {
  const now = panelOf(state, change);
  return titleOf(now, litOf(now));
}

/** #138's panel on `state`, with `change`. */
function panelOf(state: MergeState, change: Partial<PanelNow>): PanelNow {
  return {
    state,
    number: 138,
    who: { login: 'rozed-bot', repo: 'rozed-dev/e2e' },
    head: HEAD,
    ...held({}),
    sent: undefined,
    checking: false,
    off: undefined,
    held: undefined,
    old: undefined,
    ...change,
  };
}

/** What the panel holds of the reader's, with `change`. */
function held(change: Partial<PanelNow['panel']>): Pick<PanelNow, 'panel'> {
  return {
    panel: {
      method: undefined,
      bypass: undefined,
      ship: false,
      sending: undefined,
      trying: undefined,
      ...change,
    },
  };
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

  it('approves first once the reader asked to, and does what’s left where there’s nothing to approve', () => {
    expect(lit(owedOf())?.does).toBe('autoMerge');
    const first = held({ ship: true });
    expect(lit(owedOf(), first)).toMatchObject({
      does: 'ship',
      label: 'Approve and merge',
      now: READY,
      press: { asked: 'ship', key: KEYS.ship, shown: { kind: 'merge', approval: APPROVAL } },
    });
    // Auto-merge is on, so approving is all that's left to do from here.
    const { ship } = owedOf().offers;
    if (ship.kind !== 'goes') throw new Error('Nothing is offered.');
    const offer = { ...ship.offer, approval: { ...APPROVAL, alone: true } };
    const on = owedOf({ offers: { ...owedOf().offers, ship: { kind: 'goes', offer } } });
    expect(lit(on, first)?.label).toBe('Approve');
    for (const reason of ['own', 'approved'] as const) {
      const state = stateOf({ ship: { kind: 'notPossible', reason } });
      expect(lit(state, first)).toMatchObject({ does: 'merge', label: 'Merge #138' });
    }
    // Where it can't, it says why, rather than do something else.
    const above = owedOf({ ship: { kind: 'where', why: '#137 would merge too' } });
    expect(lit(above, first)).toMatchObject({
      does: 'ship',
      now: { kind: 'off', why: '#137 would merge too' },
    });
    const elsewhere = owedOf({ ship: { kind: 'notPossible', reason: 'elsewhere' } });
    expect(lit(elsewhere, first)?.now).toEqual({
      kind: 'off',
      why: 'Your pending review is on another revision',
    });
  });

  it('approves nothing while a comment that goes with your approval waits for a file, and merges as ever', () => {
    const uploading = { held: 'A file is still uploading' };
    expect(nowOf(owedOf(), { ...held({ ship: true }), ...uploading })).toEqual({
      kind: 'off',
      why: 'A file is still uploading',
    });
    expect(nowOf(stateOf(), uploading)).toEqual(READY);
    // Nor does it offer to read the stack again: that wouldn't help while the file is on its way.
    const stack = owedOf({ place: unread(1) });
    expect(lit(stack, { ...held({ ship: true }), ...uploading })).toMatchObject({
      does: 'ship',
      now: { kind: 'off', why: 'A file is still uploading' },
    });
    expect(lit(stack, held({ ship: true }))?.does).toBe('tryAgain');
  });

  it('keeps a press to approve first only once the panel has said what it approves', () => {
    const first = held({ ship: true });
    // Only where it sits is still being read.
    const placing = lit(owedOf({ place: null }), first);
    expect(placing?.now).toEqual({ kind: 'busy', working: 'Checking…' });
    expect(placing?.press).toMatchObject({ asked: 'ship', shown: { approval: APPROVAL } });
    expect(placing?.press?.key).toBeUndefined();
    const offers = { ...owedOf().offers, ship: { kind: 'reading', what: null } as const };
    expect(lit(owedOf({ offers }), first)).toMatchObject({
      label: 'Approve and merge',
      now: { kind: 'busy', why: 'What you’d approve is still being checked' },
      press: undefined,
    });
  });

  it('is “Approving…” as it’s pressed, and gone until GitHub has taken the approval, whatever follows', () => {
    expect(lit(owedOf(), held({ ship: true, sending: 'confirm' }))).toMatchObject({
      now: { kind: 'busy', working: 'Approving…' },
      press: undefined,
    });
    const job = jobOf({ kind: 'sending' }, { key: KEYS.ship, kind: 'autoMerge', approval: 'now' });
    const sent: Sent = { job, held: false, going: true, needs: false, back: false };
    expect(lit(owedOf(), { sent })).toBeUndefined();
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

  it('has nothing to check of a merge whose account was removed, and offers the next', () => {
    const state = { kind: 'unknown', why: 'removed', text: '', askAgain: false } as const;
    const job = jobOf({ ...state, shows: null });
    const sent = { job, held: false, going: false, needs: true, back: false };
    expect(lit(stateOf(), { sent })?.does).toBe('merge');
  });

  it('reads again what the merge takes where Lo couldn’t, once a press, and sends nothing', () => {
    const state = stateOf({ place: unread(2) });
    const again = { does: 'tryAgain', label: 'Try again', press: undefined };
    expect(lit(state)).toMatchObject({ ...again, now: READY });
    const checking = { kind: 'busy', working: 'Checking…' };
    expect(lit(state, held({ trying: 2 }))).toMatchObject({ ...again, now: checking });
    // The next try couldn't either: it can be asked for again.
    expect(lit(stateOf({ place: unread(3) }), held({ trying: 2 }))?.now).toEqual(READY);
    expect(lit(owedOf({ place: unread(1) }), held({ ship: true }))).toMatchObject(again);
    // What else keeps it from merging says so first, and trying again wouldn't change that.
    expect(lit(state, { off: 'Offline' })).toMatchObject({
      does: 'merge',
      now: { kind: 'off', why: 'Offline' },
    });
    // Auto-merge takes nothing with it, so it goes.
    expect(lit(waitingOf({ place: unread(1) }))).toMatchObject({ does: 'autoMerge', now: READY });
  });
});

/** Where it sits, once Lo couldn't read it `tries` times. */
function unread(tries: number): MergeState['place'] {
  return { kind: 'unread', why: 'GitHub didn’t respond.', details: null, tries };
}

describe('the merge panel’s title', () => {
  it('says what the button does from the press, and that it’s checking while the button does', () => {
    expect(titled(stateOf())).toBe('status');
    expect(titled(stateOf(), held({ sending: 'confirm' }))).toBe('pressed');
    expect(titled(stateOf({ place: null }), held({ sending: 'hold' }))).toBe('pressed');
    expect(titled(stateOf({ place: null }))).toBe('reading');
    // What it waits for, or what blocks it, stands whatever Lo still reads.
    expect(titled(waitingOf({ place: null }))).toBe('status');
    expect(titled(owedOf({ place: null }), held({ ship: true }))).toBe('yours');
  });

  it('says that it needs your approval only where that’s all, and the button gives it', () => {
    const ship = held({ ship: true });
    const blockers: MergeState['blockers'] = [{ kind: 'changesRequested', by: ['rozed-bot'] }];
    const yours = owedOf({ verdict: 'blocked', blockers });
    expect([titled(owedOf(), ship), titled(yours, ship)]).toEqual(['yours', 'yours']);
    // Asked to merge, or to turn on auto-merge, it says how GitHub has it.
    expect(titled(owedOf())).toBe('status');
    // With a second approval to come, a check, or someone else's request, something follows other than
    // the merge, or nothing does.
    for (const state of [owedOf(), yours]) {
      const { offers } = state;
      if (offers.ship.kind !== 'goes') throw new Error('The approval goes first.');
      const { offer } = offers.ship;
      const then = (change: Partial<Offer>) =>
        titled(
          {
            ...state,
            offers: { ...offers, ship: { kind: 'goes', offer: { ...offer, ...change } } },
          },
          ship,
        );
      expect(then({ kind: 'enqueue' })).toBe('yours');
      expect([then({ kind: 'autoMerge' }), then({ kind: 'whenReady' })]).toEqual([
        'status',
        'status',
      ]);
      // Auto-merge is on already: GitHub merges it, not the press.
      expect(then({ approval: { ...APPROVAL, alone: true } })).toBe('status');
      // It has your approval.
      expect(then({ approval: undefined })).toBe('status');
    }
    const others = owedOf({ ship: { kind: 'notPossible', reason: 'blocked' } });
    expect(titled(others, ship)).toBe('status');
    // It can merge without it.
    expect(titled(stateOf({ ship: { kind: 'ship' } }), ship)).toBe('status');
  });

  it('says that Lo couldn’t read what the merge takes, until that’s read again', () => {
    const state = stateOf({ place: unread(1) });
    expect(titled(state)).toBe('unread');
    expect(titled(state, held({ trying: 1 }))).toBe('reading');
    // Offline, the button says that instead, as the title does of the status.
    expect(titled(state, { off: 'Offline' })).toBe('status');
  });

  it('says that it doesn’t merge from here, or how the last press ended until that’s seen', () => {
    const refused = { kind: 'refused', why: 'Merge #137 first', again: false } as const;
    expect(titled(stateOf({ place: refused }))).toBe('refused');
    const sent: Sent = {
      job: jobOf({ kind: 'notSent', why: 'Merge #137 first' }),
      held: false,
      going: false,
      needs: true,
      back: false,
    };
    expect(titled(stateOf({ place: refused }), { sent })).toBe('ended');
    // It stopped as Lo couldn't read it: that's what there is to say, and to try again.
    expect(titled(stateOf({ place: unread(1) }), { sent })).toBe('unread');
    expect(titled(stateOf(), { sent: { ...sent, needs: false } })).toBe('status');
  });
});
