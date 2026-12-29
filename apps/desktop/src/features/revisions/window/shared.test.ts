// How another feature reads what a pull request's tab compares and what's coming, compares
// another pair, the last asked for winning, and how a place in the tab's history names a
// comparison, to compare it again on going back. And how "Show r5" puts one revision on screen: a newer
// push is loaded, not only compared, so all the reader does next is on it.

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { notice, notices } from '../../../window/commands/notices.tsx';
import type * as Ipc from '../../../window/ipc.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { ComparisonView, RevisionRow } from '../contract.ts';
import {
  comparedHere,
  comparedIn,
  comparisonComing,
  comparisonHere,
  comparisonName,
  comparisonNamed,
  comparisonNext,
  compareTo,
  couldntCompare,
  drawsCompared,
  headDrawn,
  headLoading,
  headOnScreen,
  sameCompared,
  showRevision,
  showsRevision,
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

describe('the diff on screen, while the next one loads', () => {
  const id = 'loading';
  const between = { from: FIRST, to: HEAD };
  const others = { from: NEWER, to: HEAD };

  it('is of the head and the comparison it draws, though main is on the next', () => {
    views.set(id, view({ id }));
    const gone = showsRevision(id, HEAD, null);
    expect(drawsCompared(id)).toBe(true);
    views.set(id, view({ id, shown: LATEST, comparison: { from: null, to: LATEST } }));
    expect(headOnScreen(id)).toBe(HEAD);
    expect(headDrawn(id)).toBe(HEAD);
    expect(comparedHere(id)).toEqual({ from: null, to: HEAD });
    // The whole pull request, whichever head it's at.
    expect(comparisonHere(id)).toBe('whole');
    expect(comparisonNext(id)).toBe('whole');
    expect(drawsCompared(id)).toBe(false);
    // On another view, it's as main has it.
    gone();
    expect(headDrawn(id)).toBeUndefined();
    expect(headOnScreen(id)).toBe(LATEST);
    expect(comparedHere(id)).toEqual({ from: null, to: LATEST });
  });

  it('compares what it did as it was first drawn, shown again though main compares another pair', () => {
    views.set(id, view({ id, comparison: between }));
    showsRevision(id, HEAD, 'r1..r2')();
    views.set(id, view({ id, comparison: others }));
    const gone = showsRevision(id, HEAD, 'r1..r2');
    expect(comparedHere(id)).toEqual(between);
    expect(comparisonHere(id)).toBe(`${FIRST}..${HEAD}`);
    expect(comparisonNext(id)).toBe(`${NEWER}..${HEAD}`);
    expect(drawsCompared(id)).toBe(false);
    // The next, once it takes its place, isn't forgotten by the one before going.
    const next = showsRevision(id, HEAD, 'r3..r2');
    gone();
    expect(comparedHere(id)).toEqual(others);
    expect(drawsCompared(id)).toBe(true);
    next();
  });

  it('has the push that loads named, for what goes by the newest', () => {
    const revisions = [FIRST, HEAD, NEWER].map(revisionAt);
    views.set(id, view({ id, revisions, comparison: { from: null, to: NEWER } }));
    const gone = showsRevision(id, HEAD, null);
    expect(headLoading(id)).toBe(NEWER);
    const next = showsRevision(id, NEWER, null);
    gone();
    expect(headLoading(id)).toBeUndefined();
    next();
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

  it('takes back what it said once it couldn’t be made, and says that as the note over the diff does', async () => {
    const id = 'couldnt';
    const revisions = [FIRST, HEAD].map(revisionAt);
    const problem = { kind: 'compare', ...first, why: { kind: 'unknown' } } as const;
    const say = { title: 'Showing r1 for this thread', body: '' };
    views.set(id, view({ id, revisions, problem }));
    expect(couldntCompare(id, first)).toBe('Couldn’t compare base → r1');
    expect(couldntCompare(id, whole)).toBeUndefined();
    // Asked for again, what went wrong before is over, though main has yet to say so.
    expect(compareTo(id, first, say)).toBe('coming');
    views.set(id, view({ id, revisions, problem }));
    expect(couldntCompare(id, first)).toBeUndefined();
    expect(notice()).toMatchObject(say);
    views.set(id, view({ id, revisions, pending: first }));
    answers.at(-1)?.();
    await Promise.resolve();
    expect(notice()).toMatchObject(say);
    views.set(id, view({ id, revisions, problem }));
    expect(notice()).toBeUndefined();
    expect(couldntCompare(id, first)).toBe('Couldn’t compare base → r1');
  });

  it('says in a note what main couldn’t compare, with what it said behind Details, in place of what it said as it was asked for', async () => {
    views.set('failing', view({ id: 'failing', comparison: whole }));
    expect(compareTo('failing', first, { title: 'Showing r1', body: '' })).toBe('coming');
    refusals.at(-1)?.(new Error('The revision is gone.'));
    await vi.waitFor(() => expect(notice()?.title).toMatch(/^Couldn’t compare /));
    expect(notices()).toHaveLength(1);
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
