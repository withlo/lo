// @vitest-environment jsdom
// The controls of a pull request's tab's views, with every feature's commands behind them: one in a
// view another is over is asked again as its view comes back on screen, so it's never dimmed for the
// view that was there meanwhile.

import { holdRegistry } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import { createRegistry } from '../window/commands/registry.ts';
import { featureCommands } from '../window/features.ts';
import { defineView, Slots } from '../window/slots.tsx';
import { installBridge } from '../window/test/bridge.ts';
import type { ThreadRow } from './comments/contract.ts';
import type * as Comments from './comments/window/shared.ts';
import { setWholeDrawn } from './diff/window/whole.ts';
import { FIRST_LAYOUT } from './tab/contract.ts';
import { PullRequestTab } from './tab/window/PullRequestTab.tsx';
import { middle, showMiddle, type PullTab } from './tab/window/shared.ts';
import { showPull, showTabs } from './tab/window/store.ts';
import type { Timeline, TimelineView } from './timeline/contract.ts';
import timeline from './timeline/window/index.ts';
import { takeTimeline } from './timeline/window/store.ts';

// The box at the timeline's end, which asks for an editor, isn't drawn.
vi.mock('./comments/window/shared.ts', async (original) => ({
  ...(await original<typeof Comments>()),
  PullCommentBox: () => null,
}));

const TAB: PullTab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 94 };
const HEAD = 'a'.repeat(40);
const AT = '2026-11-06T12:00:00Z';
const AUTHOR = { login: 'mira-chen', type: 'User' };

/** How many reviews the timeline has, each with a line for the threads it doesn't show at first. */
const REVIEWS = 3;
/** How many threads each started. */
const THREADS = 8;

/** The `at`th thread review `review` started, whose comment has no words to wait for. */
function thread(review: string, at: number): ThreadRow {
  const id = `${review}-${at}`;
  return {
    id,
    path: 'src/net/retry.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: at + 1,
    startLine: null,
    originalLine: at + 1,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: HEAD,
    writtenOn: HEAD,
    comments: [
      {
        id: `C${id}`,
        author: AUTHOR.login,
        authorType: 'User',
        body: '',
        state: 'SUBMITTED',
        createdAt: AT,
        url: `https://github.com/rozed-dev/e2e/pull/94#discussion_${id}`,
        hidden: null,
        viewerCanUpdate: false,
        viewerCanDelete: false,
        review,
      },
    ],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
  };
}

const NAMES = Array.from({ length: REVIEWS }, (_, at) => `R${at}`);

installBridge({
  'app.info': () => ({ nonce: 'n0' }),
  'tab.layout': () => FIRST_LAYOUT,
  'tab.keepLayout': () => undefined,
  'comments.current': () => ({
    threads: {
      id: TAB.id,
      status: 'ready',
      threads: NAMES.flatMap((name) =>
        Array.from({ length: THREADS }, (_, at) => thread(name, at)),
      ),
      missing: 0,
      compared: null,
      problem: null,
    },
    turn: 1,
    review: undefined,
  }),
  'comments.currentDrafts': () => undefined,
  'comments.kept': () => ({ description: null, posts: [] }),
  'revisions.list': () => undefined,
  'timeline.show': () => new Promise(() => {}),
});

/** Review `id`, as GitHub has it. */
function review(id: string): Timeline['items'][number] {
  return {
    cursor: `c${id}`,
    item: {
      kind: 'review',
      review: {
        id,
        author: AUTHOR,
        body: '',
        state: 'COMMENTED',
        createdAt: AT,
        submittedAt: AT,
        url: `https://github.com/rozed-dev/e2e/pull/94#${id}`,
        hidden: false,
        comments: THREADS,
      },
    },
  };
}

/** The timeline as main sends it, each time made anew. */
function read(): TimelineView {
  return {
    id: TAB.id,
    status: 'ready',
    timeline: {
      description: { author: AUTHOR, body: '', createdAt: AT },
      items: NAMES.map(review),
      leftOut: 0,
      count: REVIEWS,
      shownUpdatedAt: AT,
      readInFullAt: AT,
    },
    cause: null,
    details: null,
    retryAt: null,
    stalled: false,
  };
}

const views = [
  ...timeline.views,
  defineView(middle, {
    id: 'diff.view',
    order: 20,
    label: 'Diff',
    kind: 'code',
    render: () => null,
  }),
];

/** Lets what's under way settle: what's queued, and what React draws. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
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
});

let draw = (_tab: PullTab): void => {};

/** The tab on its timeline, read. */
async function drawTab(): Promise<HTMLElement> {
  act(() => {
    showTabs({ tabs: [TAB], active: TAB.id });
    showPull({
      id: TAB.id,
      loading: false,
      acting: { kind: 'account', login: 'rozed-bot' },
      header: null,
      connection: { kind: 'live' },
      problem: null,
      shown: HEAD,
      newer: null,
    });
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  draw = (tab) =>
    act(() =>
      root.render(
        <Slots views={views}>
          <PullRequestTab tab={tab} />
        </Slots>,
      ),
    );
  draw(TAB);
  act(() => void showMiddle(TAB.id, 'timeline.view'));
  act(() => takeTimeline(read()));
  await settle();
  return host;
}

test('a fold drawn again while the diff is over the timeline opens once that’s back, and is never seen off', async () => {
  onTestFinished(holdRegistry(createRegistry(featureCommands(), 'mac')));
  const host = await drawTab();
  const rows = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')];
  /** The button on each line that stands for the rest of a review's threads. */
  const folds = () =>
    rows()
      .filter((row) => row.textContent.includes('2 more'))
      .map((row) => row.querySelector('button')!);
  const off = () => folds().filter((fold) => fold.getAttribute('aria-disabled') === 'true');
  expect(folds()).toHaveLength(REVIEWS);
  expect(off()).toEqual([]);

  act(() => void showMiddle(TAB.id, 'diff.view'));
  // Main says what the tab is again, as after a restart, which draws each line again.
  draw({ ...TAB, title: 'Rate limit by cost' });
  await settle();
  expect(off()).toHaveLength(REVIEWS);

  // As the window draws, not a test: what's queued for the end of the task that brings the timeline
  // back, before any paint of it, and no more.
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', false);
  onTestFinished(() => void Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true));
  showMiddle(TAB.id, 'timeline.view');
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  expect(host.querySelector('[data-lo-middle-view="timeline.view"]')?.className).not.toContain(
    'invisible',
  );
  expect(off()).toEqual([]);
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

  const were = rows().length;
  act(() => folds()[0]!.click());
  expect(rows()).toHaveLength(were + 2);
});

test('a note’s Show in overview doesn’t go by what’s over the diff, so it isn’t dimmed as a whole file comes', () => {
  const registry = createRegistry(featureCommands(), 'mac');
  act(() => showTabs({ tabs: [TAB], active: TAB.id }));
  onTestFinished(setWholeDrawn(TAB.id, () => undefined));
  const at = { file: 'a.ts', side: 'new', line: 3 } as const;
  expect(registry.enabled('diff.showInOverview', { kind: 'note', at, note: '1' })).toBe(true);
  expect(registry.enabled('diff.showInOverview', { kind: 'line', at })).toBe(
    'Go to the diff first',
  );
});
