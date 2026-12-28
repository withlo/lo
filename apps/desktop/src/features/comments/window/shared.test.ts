// @vitest-environment jsdom
// Resolving a thread for another feature, as from its line in the timeline: it asks for what the line
// offered, whatever was read since, and says why when nothing can be asked now.

import { beforeEach, expect, test, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import type { ThreadRow } from '../contract.ts';
import { takeActs } from './acts.ts';
import { acting } from './asked.ts';
import { resolveThread, whyNotNow } from './shared.ts';
import { takeThreads } from './threads.ts';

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
  acting.set(TAB.id, new Map());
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
