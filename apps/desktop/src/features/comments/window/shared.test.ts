// @vitest-environment jsdom
// Resolving a thread for another feature, as from its line in the timeline: it asks for what the line
// offered, whatever was read since, and says why when nothing can be asked now. And your comments on
// the pull request itself, gone from its timeline as you delete them.

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import type { ActRow, ThreadRow } from '../contract.ts';
import { leaveActs, takeActs } from './acts.ts';
import { sentId } from './outbox.ts';
import {
  pendingIn,
  resolveThread,
  reviewNow,
  showing,
  threadsOf,
  useDeletedOnPull,
  useReviewWaits,
  whyNotNow,
} from './shared.ts';
import { layComment, layPosting, liftComment, takeThreads } from './threads.ts';

vi.mock('@lo/ui/code', () => ({ createComposer: () => undefined, plainKeys: {} }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => PULL,
}));

const HEAD = 'a'.repeat(40);
const TAB: PullTab = { kind: 'pull', id: 'v0', owner: 'rozed-dev', repo: 'e2e', number: 94 };
const PULL: PullView = {
  id: TAB.id,
  loading: false,
  acting: { kind: 'account', login: 'rozed-bot' },
  header: null,
  connection: { kind: 'live' },
  problem: null,
  shown: HEAD,
  newer: null,
};

const bridge = installBridge({ 'comments.resolve': () => ({ kind: 'done' }) });

/** What main was asked to resolve, or to unresolve. */
function asked() {
  return bridge.calls.flatMap(([channel, input]) =>
    channel === 'comments.resolve' ? [input] : [],
  );
}

const THREAD: ThreadRow = {
  id: 'T1',
  path: 'src/backoff.ts',
  subject: 'LINE',
  side: 'RIGHT',
  startSide: null,
  line: 2,
  startLine: null,
  originalLine: 2,
  originalStartLine: null,
  outdated: false,
  resolved: false,
  currentOn: HEAD,
  writtenOn: HEAD,
  comments: [
    {
      id: 'C1',
      author: 'mona',
      authorType: 'User',
      body: '',
      state: 'SUBMITTED',
      createdAt: '2026-11-13T11:55:00Z',
      url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
      hidden: null,
      viewerCanUpdate: false,
      viewerCanDelete: false,
      review: null,
    },
  ],
  viewerCanReply: true,
  viewerCanResolve: true,
  viewerCanUnresolve: true,
};

beforeEach(() => {
  bridge.calls.length = 0;
  leaveActs(TAB.id);
  takeThreads({
    id: TAB.id,
    status: 'ready',
    threads: [THREAD],
    missing: 0,
    compared: null,
    problem: null,
  });
});

test('a resolve asks for what was offered, and nothing of a thread that’s so already', async () => {
  // Its line still said it was resolved, as it was until someone unresolved it.
  await resolveThread(TAB, 'T1', false);
  expect(asked()).toEqual([]);
  await resolveThread(TAB, 'T1', true);
  expect(asked()).toEqual([{ id: TAB.id, as: 'rozed-bot', thread: 'T1', resolved: true }]);
});

/** Main says the delete of the comment IC_1 on the pull request itself stands as `stands`. */
function deleting(stands: ActRow['stands'], back?: true): void {
  const row = { thread: null, comment: 'IC_1', change: 'delete', stands, back } as const;
  act(() => takeActs({ id: TAB.id, login: 'rozed-bot', acts: [row] }));
}

test('a comment on the pull request leaves its timeline as you delete it, until it didn’t go', () => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  let deleted: ReturnType<typeof useDeletedOnPull> | undefined;
  const Timeline = () => {
    deleted = useDeletedOnPull(TAB.id);
    return null;
  };
  const root = createRoot(document.createElement('div'));
  onTestFinished(() => {
    act(() => {
      root.unmount();
      leaveActs(TAB.id);
    });
  });
  act(() => root.render(createElement(Timeline)));
  expect([...deleted!]).toEqual([]);
  // Its answer lost, it stays gone while Lo looks whether it went.
  for (const now of ['sending', 'checking'] as const) {
    deleting(now);
    expect([...deleted!]).toEqual([['IC_1', undefined]]);
  }
  // Until a look finds it still there.
  deleting('checking', true);
  expect([...deleted!]).toEqual([['IC_1', expect.objectContaining({ checking: true })]]);
  deleting('notDone');
  expect([...deleted!]).toEqual([]);
});

/** The view's threads are `T1`, whose one comment, `C1`, is in the reader's pending review. */
function pendingC1(): void {
  const [comment] = THREAD.comments;
  const mine = { ...comment!, author: 'rozed-bot', state: 'PENDING' as const };
  takeThreads({
    id: TAB.id,
    status: 'ready',
    threads: [{ ...THREAD, comments: [mine] }],
    missing: 0,
    compared: null,
    problem: null,
  });
}

test('what goes with a review now has none whose delete Lo looks for, and names each it waits for', () => {
  pendingC1();
  const place = { kind: 'reply', thread: 'T1' } as const;
  const reply = { send: 's1', place, text: 'Or two?', author: 'rozed-bot', on: HEAD, at: 1 };
  layComment(TAB.id, { ...reply, pending: true, state: 'sending' });
  onTestFinished(() => liftComment(TAB.id, 's1'));
  expect(pendingIn(TAB.id, 'rozed-bot')).toEqual(['C1', sentId('s1')]);
  expect([...reviewNow(TAB.id).checked]).toEqual([]);
  layComment(TAB.id, { ...reply, pending: true, state: 'checking' });
  expect([...reviewNow(TAB.id).checked]).toEqual([[sentId('s1'), 'comment']]);
  const looked = { thread: 'T1', comment: 'C1', change: 'delete', stands: 'checking' } as const;
  takeActs({ id: TAB.id, login: 'rozed-bot', acts: [{ ...looked, back: true }] });
  // It's on its card, and in no review.
  expect(threadsOf(TAB.id)[0]?.comments.map(({ id }) => id)).toEqual(['C1', sentId('s1')]);
  expect(pendingIn(TAB.id, 'rozed-bot')).toEqual([sentId('s1')]);
  expect([...reviewNow(TAB.id).checked]).toEqual([
    [sentId('s1'), 'comment'],
    ['C1', 'delete'],
  ]);
});

test('a comment a review didn’t go for can be shown on its card, while there is one', () => {
  pendingC1();
  expect(showing(TAB.id, ['C9', 'C1'])).toBeDefined();
  expect(showing(TAB.id, ['C9'])).toBeUndefined();
});

test('what’s sent since goes after a review only while that waits', () => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ now: 5_000 });
  let since: number | undefined;
  const Card = () => {
    since = useReviewWaits(TAB.id);
    return null;
  };
  const root = createRoot(document.createElement('div'));
  onTestFinished(() => {
    act(() => {
      root.unmount();
      layPosting(TAB.id, undefined);
    });
    vi.useRealTimers();
  });
  act(() => root.render(createElement(Card)));
  expect(since).toBeUndefined();
  act(() => layPosting(TAB.id, { id: 'R1', stands: 'waiting' }));
  expect(since).toBe(5_000);
  act(() => layPosting(TAB.id, { id: 'R1', stands: 'going' }));
  expect(since).toBeUndefined();
});

test('says why nothing can be asked of a thread: it’s at work, or gone', () => {
  expect(whyNotNow(TAB.id, 'T1')).toBeUndefined();
  takeActs({
    id: TAB.id,
    login: 'rozed-bot',
    acts: [{ thread: 'T1', comment: null, change: 'resolve', stands: 'sending' }],
  });
  expect(whyNotNow(TAB.id, 'T1')).toBe('Resolving…');
  expect(whyNotNow(TAB.id, 'T9')).toBe('That thread was deleted elsewhere');
});
