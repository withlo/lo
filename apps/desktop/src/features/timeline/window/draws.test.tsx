// @vitest-environment jsdom
// How much of a timeline is drawn again as a thread under one of its reviews is resolved: its line
// alone, and nothing while the timeline isn't on screen. It counts what the timeline draws of the kit,
// so not a row the kit draws again by itself, as where the context its rows read isn't kept the same.

import type * as Ui from '@lo/ui';
import type * as Code from '@lo/ui/code';
import { act, type ReactNode, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type * as Comments from '../../comments/window/shared.ts';
import type { ReviewLine, ReviewThreads } from '../../comments/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { Item, TimelineView } from '../contract.ts';
import { takeTimeline } from './store.ts';
import { TimelineMiddle } from './TimelineView.tsx';

const said = vi.hoisted(() => ({
  /** The rows drawn, by their keys, each as often as it was. */
  drawn: [] as (string | undefined)[],
  /** What the threads are now, and what hears that they changed. */
  threads: undefined as unknown,
  hears: new Set<() => void>(),
}));

/** A kind of row that draws as `draw` does, and notes each time it does. */
function noted<Props extends { item?: string | undefined }>(draw: (props: Props) => ReactNode) {
  return (props: Props) => {
    said.drawn.push(props.item);
    return draw(props);
  };
}

vi.mock('@lo/ui', async (original) => {
  const ui = await original<typeof Ui>();
  return {
    ...ui,
    TimelineDescription: noted(ui.TimelineDescription),
    TimelineComment: noted(ui.TimelineComment),
    TimelineReview: noted(ui.TimelineReview),
    TimelineThread: noted(ui.TimelineThread),
    TimelineMoreThreads: noted(ui.TimelineMoreThreads),
  };
});

// Its box at the end isn't drawn, so nothing asks for an editor.
vi.mock('@lo/ui/code', async (original) => ({
  ...(await original<typeof Code>()),
  createComposer: () => undefined,
}));

/** Hears what a test says the threads are, as {@link say} says it. */
function hear(listener: () => void): () => void {
  said.hears.add(listener);
  return () => said.hears.delete(listener);
}

vi.mock('../../comments/window/shared.ts', async (original) => ({
  ...(await original<typeof Comments>()),
  PullCommentBox: () => null,
  readyPosts: () => Promise.resolve(),
  useReviewThreads: () => useSyncExternalStore(hear, () => said.threads),
}));

const TAB: PullTab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 94 };

vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  namedIn: () => TAB,
  pullOf: () => undefined,
  usePull: () => undefined,
  useLogin: () => 'rozed-bot',
}));

installBridge({
  'app.info': () => ({ nonce: 'n0' }),
  // GitHub hasn't answered.
  'timeline.show': () => new Promise(() => {}),
  'revisions.list': () => undefined,
  'comments.body': () => new Promise(() => {}),
});

const AT = '2026-11-06T12:00:00Z';
const AUTHOR = { login: 'mira-chen', type: 'User' };

const COMMENT: Item = {
  kind: 'comment',
  comment: {
    id: 'IC_1',
    author: AUTHOR,
    body: 'Please wait.',
    createdAt: AT,
    lastEditedAt: undefined,
    url: 'https://github.com/rozed-dev/e2e/pull/94#issuecomment-1',
    hidden: undefined,
    viewerCanUpdate: false,
    viewerCanDelete: false,
  },
};

/** The review `id`, which left `comments` comments in threads. */
function review(id: string, comments: number): Item {
  return {
    kind: 'review',
    review: {
      id,
      author: AUTHOR,
      body: 'Two things.',
      state: 'COMMENTED',
      createdAt: AT,
      submittedAt: AT,
      url: `https://github.com/rozed-dev/e2e/pull/94#${id}`,
      hidden: false,
      comments,
    },
  };
}

const VIEW: TimelineView = {
  id: TAB.id,
  status: 'ready',
  timeline: {
    description: { author: AUTHOR, body: '', createdAt: AT },
    items: [COMMENT, review('R1', 2), review('R2', 8)].map((item, at) => ({
      cursor: `c${at}`,
      item,
    })),
    leftOut: 0,
    count: 3,
    shownUpdatedAt: AT,
    readInFullAt: AT,
  },
  cause: null,
  details: null,
  retryAt: null,
  stalled: false,
};

function line(thread: string, resolved: boolean): ReviewLine {
  return {
    thread,
    comment: `${thread}.1`,
    path: 'src/net/retry.ts',
    where: 'line 41',
    words: 'Should this back off?',
    url: `https://github.com/rozed-dev/e2e/pull/94#${thread}`,
    own: 1,
    replies: 0,
    last: undefined,
    pending: 0,
    resolved,
    outdated: false,
  };
}

/** Says the threads again, all made anew, as each change to one of them makes them. */
function say(...resolved: string[]): void {
  const linesOf = (name: string, count: number) =>
    Array.from({ length: count }, (_, at) => `${name}-${at}`).map((thread) =>
      line(thread, resolved.includes(thread)),
    );
  const threads: ReviewThreads = {
    status: 'ready',
    lines: new Map([
      ['R1', linesOf('T1', 2)],
      ['R2', linesOf('T2', 8)],
    ]),
    replies: new Map(),
    ordered: true,
  };
  said.threads = threads;
  for (const listener of said.hears) listener();
}

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  // jsdom lays nothing out.
  Reflect.set(
    globalThis,
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  createRegistry([], 'mac');
});

afterEach(() => {
  said.drawn.length = 0;
});

test('a thread resolved draws its line alone, and nothing of a timeline that isn’t on screen', async () => {
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  const draw = async (shown: boolean) => {
    await act(async () => {
      root.render(<TimelineMiddle tab={TAB} shown={shown} />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    said.drawn.length = 0;
  };
  say();
  await draw(true);
  act(() => takeTimeline(VIEW));
  await draw(true);
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(13);

  // Asked of GitHub, taken by it, and in the threads as they're read again.
  for (let step = 0; step < 3; step += 1) act(() => say('T1-1'));
  expect(said.drawn).toEqual([expect.stringMatching(/\/T1-1$/)]);

  await draw(false);
  for (let step = 0; step < 3; step += 1) act(() => say('T1-1', 'T1-0', 'T2-7'));
  expect(said.drawn).toEqual([]);

  // Back on screen, it has what was done meanwhile.
  await draw(true);
  const resolved = [...host.querySelectorAll('[role="option"]')].filter((row) =>
    row.textContent.includes('Resolved'),
  );
  expect(resolved).toHaveLength(2);
});
