// What the header says of a merge Lo sent, from the press on: a merge is "Merging…" until GitHub has
// answered and then merged; a queue entry, and auto-merge on or off, are already as asked, with a ring
// while GitHub hasn't answered, and with an approval first, it's "Approving…" until GitHub has taken
// that. One that didn't go, or whose end isn't known, stays said until the reader has seen why.

import { describe, expect, it } from 'vitest';

import type { JobView, MergeState, Progress, Refusal } from '../contract.ts';
import { asAsked, shownState, standingLine, type Sent } from './standing.ts';
import { jobOf, owedOf, stateOf, waitingOf } from './test/states.ts';

const REFUSAL: Refusal = {
  kind: 'failed',
  text: 'Required status check ci is expected.',
  rules: [],
  until: null,
  newer: null,
};

/** A chain's run after #138, with #139 on it, as far as `phase`. */
function chain(phase: Extract<Progress, { kind: 'chain' }>['phase']): Progress {
  return {
    kind: 'chain',
    phase,
    moves: [
      {
        move: { pr: 139, from: 'branch-139', to: 'main' },
        before: false,
        status: phase === 'done' ? 'done' : phase === 'moving' ? 'now' : 'skipped',
        detail: null,
      },
    ],
    needsRebase: [139],
    text: null,
  };
}

/** The header's line for `state`, with `job` sent of it, on its way, or ended and not seen yet. */
function line(state: MergeState, job: JobView, ended?: 'merged' | 'closed') {
  const { kind } = job.state;
  const going = kind === 'sending' || kind === 'pending';
  const sent: Sent = { job, going, needs: kind === 'refused' || kind === 'unknown' };
  return standingLine({ kind: 'known', state }, undefined, sent, ended);
}

/** A chain's merge that landed, with the layer on it as `phase` says. */
function landed(phase: 'moving' | 'done' | 'stopped'): JobView {
  return jobOf({ kind: 'merged' }, { together: chain(phase) });
}

/** The header's line for one of `kind` on its way, whose approval first stands as `approval`. */
function approves(kind: JobView['kind'], approval: NonNullable<JobView['approval']>) {
  return line(owedOf(), jobOf({ kind: 'sending' }, { kind, approval }));
}

describe('the header’s line for a merge Lo sent', () => {
  it('is “Merging…” from the press, and merged once GitHub says so, whatever the last read said', () => {
    for (const state of [{ kind: 'sending' }, { kind: 'pending', trouble: null }] as const) {
      expect(line(stateOf(), jobOf(state))).toEqual({
        kind: 'ready',
        verdict: 'Merging…',
        detail: 'into main',
        opens: true,
        busy: true,
      });
    }
    expect(line(stateOf(), jobOf({ kind: 'merged' }), 'merged')).toEqual({
      kind: 'merged',
      verdict: 'Merged',
      detail: 'into main',
      opens: false,
    });
    // Before the first read, or once it failed, it's what Lo sent that says so.
    const sent = { job: jobOf({ kind: 'sending' }), going: true, needs: false };
    expect(standingLine({ kind: 'loading' }, undefined, sent, undefined)?.verdict).toBe('Merging…');
  });

  it('says a queue entry, and auto-merge on or off, as they were asked for, at once', () => {
    const joins = stateOf({
      action: { kind: 'enqueue', method: 'SQUASH' },
      queue: { required: true, method: 'SQUASH' },
    });
    expect(line(joins, jobOf({ kind: 'sending' }, { kind: 'enqueue' }))).toMatchObject({
      kind: 'queued',
      verdict: 'Queued',
      busy: true,
    });
    expect(line(waitingOf(), jobOf({ kind: 'sending' }, { kind: 'autoMerge' }))).toMatchObject({
      kind: 'auto',
      verdict: 'Auto-merge is on',
      busy: true,
    });
    const on = waitingOf({
      auto: { kind: 'off' },
      autoMerge: { method: 'SQUASH', by: 'rozed-bot' },
    });
    expect(line(on, jobOf({ kind: 'sending' }, { kind: 'autoMergeOff' }))).toMatchObject({
      kind: 'waiting',
      verdict: 'Can’t merge yet',
      busy: true,
    });
  });

  it('is “Approving…” first where your approval goes first, and then what follows it', () => {
    for (const kind of ['merge', 'enqueue', 'autoMerge'] as const) {
      expect(approves(kind, 'now')).toMatchObject({
        verdict: 'Approving…',
        busy: true,
        opens: true,
      });
    }
    expect(approves('merge', 'done')).toMatchObject({ verdict: 'Merging…', detail: 'into main' });
    expect(approves('autoMerge', 'done')).toMatchObject({
      verdict: 'Auto-merge is on',
      busy: true,
    });
  });

  it('says that your approval didn’t go, or that it did where what follows didn’t', () => {
    const refused = jobOf({ kind: 'refused', refusal: REFUSAL }, { approval: 'failed' });
    expect(line(owedOf(), refused)).toMatchObject({
      kind: 'blocked',
      verdict: 'Couldn’t approve',
      detail: 'Required status check ci is expected.',
    });
    expect(line(owedOf(), { ...refused, approval: 'done' })).toMatchObject({
      verdict: 'Couldn’t merge',
      detail: 'Approved. Required status check ci is expected.',
    });
    const lost = { why: 'approval', text: '', askAgain: true, shows: null } as const;
    const unknown = jobOf({ kind: 'unknown', ...lost }, { approval: 'unknown' });
    expect(line(owedOf(), unknown)?.verdict).toBe('Approval not confirmed');
  });

  it('says one that didn’t go, or isn’t known to have, with why, until it’s seen', () => {
    const refused = jobOf({ kind: 'refused', refusal: REFUSAL });
    expect(line(stateOf(), refused)).toEqual({
      kind: 'blocked',
      verdict: 'Couldn’t merge',
      detail: 'Required status check ci is expected.',
      opens: true,
    });
    expect(line(stateOf(), { ...refused, kind: 'enqueue' })?.verdict).toBe(
      'Couldn’t add to merge queue',
    );
    expect(line(waitingOf(), { ...refused, kind: 'autoMerge' })?.verdict).toBe(
      'Couldn’t turn on auto-merge',
    );
    const lost = { why: 'noAnswer', text: '', askAgain: false, shows: null } as const;
    expect(line(stateOf(), jobOf({ kind: 'unknown', ...lost }))).toMatchObject({
      kind: 'waiting',
      verdict: 'Merge not confirmed',
      opens: true,
    });
    const seen: Sent = { job: refused, going: false, needs: false };
    expect(
      standingLine({ kind: 'known', state: stateOf() }, undefined, seen, undefined)?.verdict,
    ).toBe('Ready to merge');
  });

  it('is what the pull request ended as, whatever came of the last merge', () => {
    const refused = jobOf({ kind: 'refused', refusal: REFUSAL });
    expect(line(stateOf(), refused, 'closed')).toMatchObject({ verdict: 'Closed', opens: false });
    expect(line(stateOf(), refused, 'merged')).toMatchObject({ verdict: 'Merged', opens: false });
  });

  it('says the layers a chain’s merge still moves, and opens on those it left', () => {
    expect(line(stateOf(), landed('moving'), 'merged')).toMatchObject({
      verdict: 'Merged',
      detail: 'moving #139 onto main',
      busy: true,
      opens: false,
    });
    expect(line(stateOf(), landed('done'), 'merged')).toMatchObject({
      detail: 'into main',
      opens: false,
    });
    const stopped = { job: landed('stopped'), going: false, needs: true };
    expect(
      standingLine({ kind: 'known', state: stateOf() }, undefined, stopped, 'merged'),
    ).toMatchObject({ verdict: 'Merged', detail: '#139 wasn’t moved onto main', opens: true });
  });
});

describe('what the panel shows of a status while a write is on its way', () => {
  it('is as it will stand, and offers nothing meanwhile', () => {
    const state = stateOf();
    const job = jobOf({ kind: 'sending' }, { kind: 'enqueue' });
    const none = { merge: null, autoMerge: null, override: null, ship: null };
    expect(shownState(state, undefined)).toBe(state);
    expect(shownState(state, { job, going: false, needs: true })).toBe(state);
    expect(shownState(state, { job, going: true, needs: false })).toEqual(asAsked(state, job));
    expect(asAsked(state, job)).toMatchObject({ verdict: 'queued', offers: none });
    // Until the approval that goes first is taken, nothing has changed.
    const first = jobOf({ kind: 'sending' }, { kind: 'autoMerge', approval: 'now' });
    expect(asAsked(waitingOf(), first)).toEqual({ ...waitingOf(), offers: none });
    // Auto-merge it turned on can be turned off again, and the other way round.
    const on = asAsked(waitingOf(), jobOf({ kind: 'sending' }, { kind: 'autoMerge' }));
    expect(on).toMatchObject({
      autoMerge: { method: 'SQUASH', by: 'rozed-bot' },
      auto: { kind: 'off' },
      offers: none,
    });
    expect(asAsked(on, jobOf({ kind: 'sending' }, { kind: 'autoMergeOff' }))).toMatchObject({
      autoMerge: null,
      auto: { kind: 'on' },
      offers: none,
    });
  });
});
