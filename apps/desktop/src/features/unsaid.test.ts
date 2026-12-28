// @vitest-environment jsdom
// What didn't go with no window there to hear it, as the next one to open says it: comments whose
// file was still uploading, reviews, and changes to threads. Each has its toast once that sends no
// other away, and Lo keeps a change until its toast is up. "Show thread" shows a thread wherever it
// is, though the pull request's diff as it opens again doesn't draw it.

import { afterEach, expect, test, vi } from 'vitest';

import { notices, withdraw } from '../window/commands/notices.tsx';
import { createRegistry } from '../window/commands/registry.ts';
import { installBridge } from '../window/test/bridge.ts';
import {
  actKey,
  type ThreadRow,
  type ThreadsView,
  type UnsaidAct,
  type UnsaidComment,
} from './comments/contract.ts';
import { sayUnsaidActs } from './comments/window/acts.ts';
import { sayUnsaid as sayComments } from './comments/window/boxes.ts';
import { takeThreads } from './comments/window/threads.ts';
import type * as DiffShared from './diff/window/shared.ts';
import type { Unsaid as UnsaidInQueue } from './queue/contract.ts';
import { sayUnsaid as sayQueue } from './queue/window/acting.ts';
import type { UnsaidReview } from './review/contract.ts';
import { sayUnsaid as sayReviews } from './review/window/actions.ts';
import type { ComparisonView } from './revisions/contract.ts';
import type * as RevisionsShared from './revisions/window/shared.ts';
import type * as TabShared from './tab/window/shared.ts';
import type { PullTab } from './tab/window/shared.ts';

const FIRST = 'f'.repeat(40);
const HEAD = 'a'.repeat(40);
/** What the tab opens on: what changed from the first revision to the newest. */
const COMPARED = { key: 'first..newest', from: FIRST, replayed: false };
const TAB: PullTab = { kind: 'pull', id: 'v9', owner: 'rozed-dev', repo: 'e2e', number: 94 };

/** The tab on screen, what its diff and revisions are, once each has come, and what was shown. */
const on = vi.hoisted(() => ({
  tab: undefined as unknown,
  diff: undefined as unknown,
  revisions: undefined as unknown,
  hears: new Set<() => void>(),
  shown: [] as unknown[],
}));
vi.mock('./tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => on.tab,
  onActiveTab(listener: () => void) {
    on.hears.add(listener);
    return () => on.hears.delete(listener);
  },
  showRight: (_tab: string, panel: string) => on.shown.push({ panel }),
}));
vi.mock('./diff/window/shared.ts', async (original) => ({
  ...(await original<typeof DiffShared>()),
  diffStateOf: () => on.diff,
  onDiffState(_tab: string, listener: () => void) {
    on.hears.add(listener);
    return () => on.hears.delete(listener);
  },
  // A diff that hasn't the thread waits for one that has, as the real one does.
  goToThread: (_tab: string, thread: string) => on.shown.push({ waitsFor: thread }),
  showThread: (_tab: string, thread: string, when: string) => on.shown.push({ thread, when }),
  showDiff: () => on.shown.push('diff'),
  diffOnScreen: () => on.shown.includes('diff'),
}));
vi.mock('./revisions/window/shared.ts', async (original) => ({
  ...(await original<typeof RevisionsShared>()),
  revisionsOf: () => on.revisions,
  onRevisions(listener: () => void) {
    on.hears.add(listener);
    return () => on.hears.delete(listener);
  },
  comparisonComing: () => undefined,
  compareTo(_tab: string, compared: unknown) {
    on.shown.push({ compared });
    return 'asked';
  },
}));

/** What main has that no window has said. */
const main = {
  comments: [] as UnsaidComment[],
  reviews: [] as UnsaidReview[],
  acts: [] as UnsaidAct[],
  queue: [] as UnsaidInQueue[],
};
installBridge({
  'comments.unsaid': () => main.comments.splice(0),
  'review.unsaid': () => main.reviews.shift() ?? null,
  'queue.unsaid': () => main.queue.shift() ?? null,
  'comments.unsaidActs': () => main.acts,
  'comments.saidActs': (input) => {
    const said = JSON.stringify(input);
    main.acts = main.acts.filter(({ act }) => !said.includes(`"${actKey(act)}"`));
  },
  'comments.openAgain': () => TAB.id,
});
createRegistry([], 'mac');

/** Lets main answer what it was asked, and what comes of that be said. */
const settled = () => new Promise((resolve) => setTimeout(resolve));

/** Tells whoever waits that something of the tab came. */
async function came(change: Partial<typeof on>): Promise<void> {
  Object.assign(on, change);
  for (const hears of on.hears) hears();
  await settled();
}

function pull(number: number) {
  return { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number } as const;
}

/** Which pull request each toast is of, by its number. */
function numbers(): string[] {
  return notices().map(({ title }) => /#(\d+)/.exec(title)?.[1] ?? '');
}

/** Resolving thread `thread` on pull request `number`, which hadn't gone as Lo quit. */
function resolving(thread: string, number: number): UnsaidAct {
  const act = { thread, comment: null, change: 'resolve', stands: 'notDone' } as const;
  return {
    pull: pull(number),
    as: 'rozed-bot',
    view: null,
    act: { ...act, refusal: { kind: 'quit' } },
  };
}

afterEach(() => {
  for (const { title, body } of notices()) withdraw(title, body);
  Object.assign(on, { tab: undefined, diff: undefined, revisions: undefined, shown: [] });
  threadsAre('loading');
});

test('each is said as another goes, never in the place of one, and Lo keeps the changes not said yet', async () => {
  main.comments = [{ pull: pull(1), as: 'rozed-bot', place: { kind: 'conversation' } }];
  main.reviews = [
    {
      pull: pull(2),
      as: 'rozed-bot',
      review: { event: 'APPROVE', on: HEAD },
      refusal: { kind: 'quit' },
    },
  ];
  main.acts = [resolving('T3', 3), resolving('T3b', 3), resolving('T4', 4), resolving('T5', 5)];
  const removal = { owner: 'rozed-dev', repo: 'e2e', kind: 'remove', unknown: false } as const;
  const why = 'It wasn’t sent before Lo quit.';
  main.queue = [
    { ...removal, number: 6, why },
    { ...removal, number: 7, why },
  ];
  sayComments().catch(() => {});
  sayReviews();
  sayQueue();
  sayUnsaidActs();
  await settled();
  expect(numbers()).toHaveLength(3);
  // As Lo quits now, the next run has the changes to say that no toast has said.
  const left = [
    ...main.acts.map((each) => each.pull.number),
    ...main.queue.map((each) => each.number),
  ];
  for (const number of [3, 4, 5, 6, 7]) {
    expect(numbers().includes(String(number))).toBe(!left.includes(number));
  }
  const seen = new Set(numbers());
  while (notices().length > 0) {
    const [first] = notices();
    const before = notices().length;
    withdraw(first!.title, first!.body);
    await settled();
    // Nothing went but the one taken away.
    expect(notices().length).toBeGreaterThanOrEqual(before - 1);
    for (const each of numbers()) seen.add(each);
  }
  expect([...seen].toSorted()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  expect(main.acts).toEqual([]);
});

/** Has main say how `TAB`'s threads stand: `threads`, once they're `ready`. */
function threadsAre(status: ThreadsView['status'], ...threads: ThreadRow[]): void {
  const problem = status === 'failed' ? 'GitHub didn’t respond.' : null;
  takeThreads({ id: TAB.id, status, threads, missing: 0, compared: COMPARED, problem });
}

/** Presses "Show thread" on the toast of thread `T1`, and has its tab, opened again, come on screen. */
async function pressShow(): Promise<void> {
  main.acts = [resolving('T1', 94)];
  sayUnsaidActs();
  await settled();
  notices()[0]?.action?.onClick();
  await settled();
  expect(on.shown).toEqual([]);
  await came({ tab: TAB });
  // Its diff says where the thread is, whichever view it opened on.
  expect(on.shown).toEqual(['diff']);
}

test.each([
  ['outdated, on the revision it was written on', { outdated: true, line: null }, FIRST],
  ['on the newest revision, in a file no push since changed', { outdated: false, line: 5 }, HEAD],
])(
  '"Show thread" shows one %s, though the diff its tab opens on has none of it',
  async (_, where, head) => {
    await pressShow();
    threadsAre('ready', {
      id: 'T1',
      path: 'src/a.ts',
      subject: 'LINE',
      side: 'RIGHT',
      startSide: null,
      startLine: null,
      originalLine: 5,
      originalStartLine: null,
      resolved: false,
      currentOn: head,
      writtenOn: head,
      comments: [],
      viewerCanReply: true,
      viewerCanResolve: true,
      viewerCanUnresolve: false,
      ...where,
    });
    await settled();
    // Main says which revisions are compared before it has read which files differ.
    const diff = {
      at: HEAD,
      comparison: COMPARED.key,
      compareFrom: null,
      start: null,
      problem: null,
    };
    await came({ diff: { ...diff, files: null } });
    const revision = { number: 1, forced: false, pusher: 'rozed-bot', rebased: false };
    const known = { ...revision, pushedAt: { kind: 'unknown' }, available: true } as const;
    const revisions: ComparisonView = {
      id: TAB.id,
      status: 'ready',
      revisions: [
        { ...known, head: FIRST },
        { ...known, head: HEAD, number: 2 },
      ],
      base: { branch: 'main', commit: null },
      markers: { review: null, lastSeen: null },
      shown: HEAD,
      comparison: { from: FIRST, to: HEAD },
      pending: null,
      offered: null,
      waitingFor: null,
      settled: true,
      nothingNewSince: null,
      replay: null,
      conflicted: 0,
      uncertain: false,
      problem: null,
    };
    await came({ revisions });
    expect(on.shown).toEqual(['diff']);
    await came({ diff: { ...diff, files: [{ path: { text: 'src/b.ts' }, previous: null }] } });
    expect(on.shown).toEqual([
      'diff',
      { thread: 'T1', when: 'drawn' },
      { compared: { from: null, to: head } },
    ]);
    expect(on.hears.size).toBe(0);
  },
);

test('"Show thread" opens the threads panel, which says why, where the threads can’t be read', async () => {
  await pressShow();
  threadsAre('loading');
  await settled();
  expect(on.shown).toEqual(['diff']);
  threadsAre('failed');
  await settled();
  expect(on.shown).toEqual(['diff', { panel: 'comments.panel' }]);
  expect(on.hears.size).toBe(0);
});
