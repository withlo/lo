// What the open picker sends main: the comparison picked, but not the one on screen, unless it's there
// in place of another, one offered or one that failed, which the reader then leaves for it.

import { expect, it, onTestFinished, vi } from 'vitest';

import type * as TabShared from '../../tab/window/shared.ts';
import type { ComparisonView, RevisionRow } from '../contract.ts';
import { compareShortcut, openPicker } from './actions.ts';
import { pickers, views } from './store.ts';

/** What main was asked to compare. */
const asks: unknown[] = [];
vi.mock('./main.ts', () => ({
  main: () => ({
    compare: (input: unknown) => {
      asks.push(input);
      return Promise.resolve();
    },
  }),
}));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => ({ id: 't1', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 80 }),
}));

const FIRST = 'f'.repeat(40);
const HEAD = 'h'.repeat(40);

/** The revision with head `head`, numbered `number`. */
function revision(head: string, number: number): RevisionRow {
  return {
    head,
    number,
    pushedAt: { kind: 'unknown' },
    forced: false,
    pusher: null,
    rebased: false,
    available: true,
  };
}

/** The whole of r2 on screen, last seen at r1, and what `change` says of it. */
function show(change: Partial<ComparisonView>): void {
  views.set('t1', {
    id: 't1',
    status: 'ready',
    revisions: [revision(FIRST, 1), revision(HEAD, 2)],
    base: null,
    markers: { review: null, lastSeen: FIRST },
    shown: HEAD,
    comparison: { from: null, to: HEAD },
    pending: null,
    offered: null,
    waitingFor: null,
    settled: true,
    nothingNewSince: null,
    replay: null,
    conflicted: 0,
    uncertain: false,
    problem: null,
    ...change,
  });
  onTestFinished(() => {
    views.set('t1', undefined);
    asks.length = 0;
  });
}

const since = { from: FIRST, to: HEAD };
const whole = { id: 't1', from: null, to: HEAD };

it.each([
  { other: 'offered', change: { offered: since } },
  {
    other: 'that failed',
    change: { problem: { kind: 'compare' as const, ...since, why: { kind: 'unknown' as const } } },
  },
])(
  'tells main the whole pull request is picked, though it’s on screen, over a comparison $other',
  async ({ change }) => {
    show(change);
    openPicker();
    await compareShortcut('whole');
    expect(asks).toEqual([whole]);
    expect(pickers.get('t1')).toEqual({ open: false });
  },
);

it('asks main for nothing where what’s picked is on screen', async () => {
  show({});
  openPicker();
  await compareShortcut('whole');
  expect(asks).toEqual([]);
  openPicker();
  await compareShortcut('seen');
  expect(asks).toEqual([{ id: 't1', ...since }]);
});
