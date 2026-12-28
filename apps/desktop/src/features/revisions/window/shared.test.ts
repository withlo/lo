// How another feature reads what a pull request's tab compares and what's coming, compares
// another pair, the last asked for winning, and how a place in the tab's history names a
// comparison, to compare it again on going back. And how "Show r5" puts one revision on screen: a newer
// push is loaded, not only compared, so all the reader does next is on it.

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { notice } from '../../../window/commands/notices.tsx';
import type * as Ipc from '../../../window/ipc.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { ComparisonView, RevisionRow } from '../contract.ts';
import {
  comparedIn,
  comparisonComing,
  comparisonName,
  comparisonNamed,
  compareTo,
  headOnScreen,
  sameCompared,
  showRevision,
} from './shared.ts';
import { views } from './store.ts';

/** Main's answers to each comparison asked for, which the test gives when it likes. */
const answers: (() => void)[] = [];
/** Main's refusals of each comparison asked for, the same way. */
const refusals: ((error: Error) => void)[] = [];
vi.mock('./main.ts', () => ({
  main: () => ({
    compare: (input: unknown) => {
      asks.push(['compare', input]);
      return new Promise<void>((resolve, reject) => {
        answers.push(resolve);
        refusals.push(reject);
      });
    },
  }),
}));

const FIRST = 'f'.repeat(40);
const HEAD = 'h'.repeat(40);
const NEWER = 'n'.repeat(40);
const LATEST = 'l'.repeat(40);

/** What main was asked for, in order: to compare, or to load the newest push. */
const asks: [string, unknown][] = [];
/** The head main says it loaded. */
let loaded = NEWER;
vi.mock('../../../window/ipc.ts', async (original) => ({
  ...(await original<typeof Ipc>()),
  client: () => ({
    reload: (input: unknown) => {
      asks.push(['reload', input]);
      return Promise.resolve(loaded);
    },
  }),
}));

/** A push newer than the one the tab shows, once the tab has heard of it. */
let newer: string | null = NEWER;
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => ({ shown: HEAD, newer }),
}));

function view(overrides: Partial<ComparisonView> = {}): ComparisonView {
  return {
    id: 'tab',
    status: 'ready',
    revisions: [],
    base: null,
    markers: { review: null, lastSeen: null },
    shown: HEAD,
    comparison: null,
    pending: null,
    offered: null,
    waitingFor: null,
    settled: true,
    nothingNewSince: null,
    replay: null,
    conflicted: 0,
    uncertain: false,
    problem: null,
    ...overrides,
  };
}

describe('what a tab compares', () => {
  it('is the comparison on screen, or the whole pull request at the head shown', () => {
    expect(comparedIn(view())).toEqual({ from: null, to: HEAD });
    const between = { from: FIRST, to: HEAD };
    expect(comparedIn(view({ comparison: between, pending: { from: null, to: FIRST } }))).toEqual(
      between,
    );
    expect(comparedIn(view({ shown: null }))).toBeUndefined();
    expect(comparedIn(undefined)).toBeUndefined();
  });

  it('ends at the head on screen, whichever the tab shows', () => {
    views.set('ends', view({ id: 'ends', comparison: { from: null, to: FIRST } }));
    expect(headOnScreen('ends')).toBe(FIRST);
    views.set('ends', view({ id: 'ends' }));
    expect(headOnScreen('ends')).toBe(HEAD);
  });

  it('is named for the history, and the name compares it again', () => {
    const shown = view();
    for (const compared of [
      { from: null, to: HEAD },
      { from: null, to: FIRST },
      { from: FIRST, to: HEAD },
    ]) {
      expect(comparisonNamed(shown, comparisonName(shown, compared))).toEqual(compared);
    }
    // The whole pull request is whichever head is shown when it's compared again.
    expect(comparisonName(shown, { from: null, to: HEAD })).toBe('whole');
    expect(comparisonNamed(view({ shown: FIRST }), 'whole')).toEqual({ from: null, to: FIRST });
    expect(comparisonNamed(shown, 'nothing')).toBeUndefined();
  });

  it('is the same as another with the same two ends', () => {
    expect(sameCompared({ from: null, to: HEAD }, { from: null, to: HEAD })).toBe(true);
    expect(sameCompared({ from: FIRST, to: HEAD }, { from: null, to: HEAD })).toBe(false);
    expect(sameCompared(undefined, { from: null, to: HEAD })).toBe(false);
  });
});

describe('comparing another pair', () => {
  const whole = { from: null, to: HEAD };
  const first = { from: null, to: FIRST };

  it('is coming as soon as it’s asked for, and asking for what’s on screen calls it off', async () => {
    views.set('asking', view({ id: 'asking', comparison: whole }));
    expect(compareTo('asking', whole)).toBe('now');
    expect(compareTo('asking', first)).toBe('coming');
    // Before main says so.
    expect(comparisonComing('asking')).toEqual(first);
    expect(compareTo('asking', first)).toBe('coming');
    expect(compareTo('asking', whole)).toBe('now');
    expect(comparisonComing('asking')).toBeUndefined();
    // Main took both; what it says from then on is what's coming.
    for (const answer of answers.splice(0)) answer();
    await Promise.resolve();
    views.set('asking', view({ id: 'asking', comparison: whole, pending: first }));
    expect(comparisonComing('asking')).toEqual(first);
  });

  it('says so as it’s asked for, and takes it back once it’s called off', () => {
    views.set('saying', view({ id: 'saying', comparison: whole }));
    const say = { title: 'Comparing base → r1', body: 'This thread is on r1.' };
    expect(compareTo('saying', first, say)).toBe('coming');
    expect(notice()).toMatchObject(say);
    // Asked for again, it stands.
    expect(compareTo('saying', first)).toBe('coming');
    expect(notice()).toMatchObject(say);
    expect(compareTo('saying', whole)).toBe('now');
    expect(notice()).toBeUndefined();
  });

  it('says in a note what main couldn’t compare, with what it said behind Details', async () => {
    views.set('failing', view({ id: 'failing', comparison: whole }));
    expect(compareTo('failing', first)).toBe('coming');
    refusals.at(-1)?.(new Error('The revision is gone.'));
    await vi.waitFor(() => expect(notice()?.title).toMatch(/^Couldn’t compare /));
    expect(notice()).toMatchObject({ body: '', tone: 'danger', details: 'The revision is gone.' });
  });

  it('can’t be before the revisions are read', () => {
    expect(compareTo('unread', first)).toEqual({
      why: 'The revisions aren’t read yet',
    });
  });
});

/** The revision pushed at `head`. */
function revisionAt(head: string, at: number): RevisionRow {
  return {
    head,
    number: at + 1,
    pushedAt: { kind: 'unknown' },
    forced: null,
    pusher: null,
    rebased: false,
    available: true,
  };
}

/** Has the tab show `head`, with `comparison` on screen, for what main is then asked. */
function shows(comparison: ComparisonView['comparison'], head: string, from?: string) {
  asks.length = 0;
  views.set('tab', view({ comparison, revisions: [FIRST, HEAD].map(revisionAt) }));
  return showRevision('tab', head, from);
}

describe('showing one revision', () => {
  it('loads a newer push, and what’s compared up to the last one goes on up to it', async () => {
    for (const from of [null, FIRST]) {
      expect(await shows({ from, to: HEAD }, NEWER)).toBe(NEWER);
      expect(asks).toEqual([['reload', { id: 'tab', head: NEWER }]]);
    }
  });

  it('loads one the tab hasn’t heard of yet, and the newest where there’s been another since', async () => {
    newer = null;
    onTestFinished(() => {
      newer = NEWER;
    });
    await shows(null, NEWER);
    expect(asks).toEqual([['reload', { id: 'tab', head: NEWER }]]);
    newer = LATEST;
    await shows(null, NEWER);
    expect(asks).toEqual([['reload', { id: 'tab', head: LATEST }]]);
  });

  it('puts it on screen in place of a comparison that ends elsewhere', async () => {
    void shows({ from: null, to: FIRST }, NEWER);
    await vi.waitFor(() =>
      expect(asks).toEqual([
        ['reload', { id: 'tab', head: NEWER }],
        ['compare', { id: 'tab', from: null, to: NEWER }],
      ]),
    );
  });

  it('loads it to show what it changed, too', async () => {
    void shows(null, NEWER, FIRST);
    await vi.waitFor(() =>
      expect(asks).toEqual([
        ['reload', { id: 'tab', head: NEWER }],
        ['compare', { id: 'tab', from: FIRST, to: NEWER }],
      ]),
    );
  });

  it('goes by the head main loaded, which another push may have made a later one', async () => {
    loaded = LATEST;
    onTestFinished(() => {
      loaded = NEWER;
    });
    expect(await shows(null, NEWER)).toBe(LATEST);
    const compared = shows({ from: null, to: FIRST }, NEWER);
    await vi.waitFor(() =>
      expect(asks).toEqual([
        ['reload', { id: 'tab', head: NEWER }],
        ['compare', { id: 'tab', from: null, to: LATEST }],
      ]),
    );
    answers.at(-1)?.();
    expect(await compared).toBe(LATEST);
  });

  it('shows an older one whole', async () => {
    void shows({ from: FIRST, to: HEAD }, FIRST);
    await vi.waitFor(() =>
      expect(asks).toEqual([['compare', { id: 'tab', from: null, to: FIRST }]]),
    );
  });
});
