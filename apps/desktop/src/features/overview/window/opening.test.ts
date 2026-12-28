// What a tab that opened on the overview stays on: the overview once there's known to be one, what it
// opens on without one once there's known to be none, and that too when the pull request is there and
// nothing of its overview is known by the bound.

import { describe, expect, it } from 'vitest';

import { HOLD_LIMIT } from '../../revisions/contract.ts';
import { offered, openingOf, overviewPlace, withoutIn, type Opened } from './opening.ts';

/** A pull request read as an account, before its header is there and once it is. */
const asked = { acting: { kind: 'account', login: 'ravi-k' }, header: null } as const;
const there = {
  ...asked,
  header: {
    title: 'Limit bursts',
    state: 'open',
    author: 'ravi-k',
    head: { branch: 'burst', fork: null },
    base: { branch: 'main' },
  },
} as const;

describe('what a tab that opened on the overview stays on', () => {
  it('waits while nothing is known, up to the bound', () => {
    expect(HOLD_LIMIT).toBe(1_000);
    expect(openingOf('unknown', 0, there)).toBe('waiting');
    expect(openingOf('unknown', HOLD_LIMIT - 1, there)).toBe('waiting');
  });

  it('goes on without one at the bound, with the pull request there to show', () => {
    expect(openingOf('unknown', HOLD_LIMIT, there)).toBe('without');
    expect(openingOf('unknown', HOLD_LIMIT * 60, asked)).toBe('waiting');
  });

  it('waits for one that’s coming, however long it takes', () => {
    expect(openingOf('coming', 0, undefined)).toBe('coming');
    expect(openingOf('coming', HOLD_LIMIT * 60, there)).toBe('coming');
  });

  it('stays on the overview as soon as it’s known to show', () => {
    expect(openingOf('shown', 0, undefined)).toBe('overview');
    expect(openingOf('shown', HOLD_LIMIT * 60, there)).toBe('overview');
  });

  it('goes on without one as soon as there’s known to be none', () => {
    expect(openingOf('other', 0, asked)).toBe('without');
    expect(withoutIn(asked)).toBe('timeline');
  });

  it('goes on to the diff as nobody, once it’s known that’s who it acts as', () => {
    const nobody = { ...asked, acting: { kind: 'anonymous' } } as const;
    expect(openingOf('other', 0, { ...asked, acting: null })).toBe('waiting');
    expect(openingOf('other', 0, nobody)).toBe('without');
    expect(withoutIn(nobody)).toBe('diff');
  });
});

/** A tab that went to the timeline for want of an overview, as `change` has it otherwise. */
function opened(change: Partial<Opened> = {}): Opened {
  return {
    since: 0,
    coming: false,
    on: 'timeline',
    seen: false,
    chose: false,
    picked: false,
    handing: false,
    ...change,
  };
}

describe('a late overview', () => {
  it('is offered once it shows, after the tab went to the timeline for want of one', () => {
    expect(offered(opened(), 'shown')).toBe(true);
    expect(offered(opened({ on: 'diff' }), 'shown')).toBe(true);
    expect(offered(opened(), 'unknown')).toBe(false);
    expect(offered(opened(), 'other')).toBe(false);
  });

  it('isn’t offered once it’s been seen, nor where the tab stayed on it or never chose', () => {
    expect(offered(opened({ seen: true }), 'shown')).toBe(false);
    expect(offered(opened({ on: 'overview' }), 'shown')).toBe(false);
    expect(offered(opened({ on: undefined }), 'shown')).toBe(false);
  });
});

describe('history’s place at the overview itself', () => {
  const choosing = opened({ on: undefined, chose: true });

  it('is the overview while the tab chooses, and once it stayed on the overview', () => {
    expect(overviewPlace(choosing)).toBe('overview');
    expect(overviewPlace({ ...choosing, on: 'overview', seen: true })).toBe('overview');
  });

  it('is the view the tab went to without one, until its overview is seen', () => {
    expect(overviewPlace({ ...choosing, on: 'timeline' })).toBe('timeline');
    expect(overviewPlace({ ...choosing, on: 'diff' })).toBe('diff');
    expect(overviewPlace({ ...choosing, on: 'timeline', seen: true })).toBe('overview');
  });

  it('is the overview where the reader picked it while the tab waited, though none came in time', () => {
    expect(overviewPlace({ ...choosing, on: 'timeline', picked: true })).toBe('overview');
  });
});
