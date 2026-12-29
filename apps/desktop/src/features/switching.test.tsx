// @vitest-environment jsdom
// What a switch between the diff and the timeline draws, with the threads panel open: nothing of
// either, and none of what they list made again, while the diff numbers every thread's lines as GitHub
// does. While a push waits, its numbers are its own, and each of the two changes once as the diff comes
// on screen or goes.

import type * as Ui from '@lo/ui';
import { holdRegistry } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { createRegistry } from '../window/commands/registry.ts';
import { featureCommands } from '../window/features.ts';
import { defineView, Slots } from '../window/slots.tsx';
import { installBridge } from '../window/test/bridge.ts';
import type { ThreadRow } from './comments/contract.ts';
import comments from './comments/window/index.ts';
import type * as List from './comments/window/list.ts';
import type * as Comments from './comments/window/shared.ts';
import { placedIn, takeThreads } from './comments/window/threads.ts';
import { FIRST_LAYOUT } from './tab/contract.ts';
import { PullRequestTab } from './tab/window/PullRequestTab.tsx';
import { middle, type PullTab, right, showMiddle, showRight } from './tab/window/shared.ts';
import { showPull, showTabs } from './tab/window/store.ts';
import timeline from './timeline/window/index.ts';
import { takeTimeline } from './timeline/window/store.ts';

/** What was done since it was last asked: how many times each part was drawn or made. */
const did = vi.hoisted(() => new Map<string, number>());

/** `run`, counted as `what` each time it runs. */
const counted = vi.hoisted(
  () =>
    <In extends unknown[], Out>(what: string, run: (...given: In) => Out) =>
    (...given: In): Out => {
      did.set(what, (did.get(what) ?? 0) + 1);
      return run(...given);
    },
);

vi.mock('@lo/ui', async (original) => {
  const ui = await original<typeof Ui>();
  return {
    ...ui,
    ThreadList: counted('panel drawn', ui.ThreadList),
    TimelineReview: counted('timeline rows drawn', ui.TimelineReview),
    TimelineThread: counted('timeline rows drawn', ui.TimelineThread),
    TimelineMoreThreads: counted('timeline rows drawn', ui.TimelineMoreThreads),
  };
});
vi.mock('./comments/window/list.ts', async (original) => {
  const list = await original<typeof List>();
  return {
    ...list,
    threadGroups: counted('groups made', list.threadGroups),
    // Called for each review's lines: the panel's groups are made with the original.
    byFile: counted('reviews’ lines made', list.byFile),
  };
});
// The box at the timeline's end, which asks for an editor, isn't drawn.
vi.mock('./comments/window/shared.ts', async (original) => ({
  ...(await original<typeof Comments>()),
  PullCommentBox: () => null,
}));

const TAB: PullTab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 94 };
const [ON_SCREEN, PUSHED] = ['a'.repeat(40), 'b'.repeat(40)];
const AT = '2026-11-06T12:00:00Z';
const AUTHOR = { login: 'mira-chen', type: 'User' };

/** As many threads as kubernetes#125488 has, over so many reviews and files. */
const THREADS = 225;
const REVIEWS = 25;
const FILES = 45;

/** The `at`th thread, on the diff on screen, or on a push since that moved it down by `moved` lines. */
function thread(at: number, moved: number): ThreadRow {
  const line = 10 * (Math.floor(at / FILES) + 1);
  return {
    id: `T${at}`,
    path: `src/${at % FILES}.ts`,
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: line + moved,
    startLine: null,
    originalLine: line,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: moved === 0 ? ON_SCREEN : PUSHED,
    writtenOn: ON_SCREEN,
    comments: [
      {
        id: `C${at}`,
        author: AUTHOR.login,
        authorType: 'User',
        body: '',
        state: 'SUBMITTED',
        createdAt: AT,
        url: `https://github.com/rozed-dev/e2e/pull/94#discussion_${at}`,
        hidden: null,
        viewerCanUpdate: false,
        viewerCanDelete: false,
        review: `R${at % REVIEWS}`,
      },
    ],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
  };
}

installBridge({
  'app.info': () => ({ nonce: 'n0' }),
  'tab.layout': () => FIRST_LAYOUT,
  'tab.keepLayout': () => undefined,
  'comments.current': () => ({}),
  'comments.currentDrafts': () => undefined,
  'comments.kept': () => ({ description: null, posts: [] }),
  'revisions.list': () => undefined,
  'timeline.show': () => new Promise(() => {}),
});

const views = [
  ...timeline.views,
  ...comments.views.filter(({ slot }) => slot.id === right.id),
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

let number = 0;
beforeEach(() => {
  number += 1;
});

/** A tab with the diff placed and drawn, the timeline and the panel, its threads moved by `moved`. */
async function opened(moved: number) {
  const tab = { ...TAB, id: `t${number}` };
  onTestFinished(holdRegistry(createRegistry(featureCommands(), 'mac')));
  act(() => {
    showTabs({ tabs: [tab], active: tab.id });
    showPull({
      id: tab.id,
      loading: false,
      acting: { kind: 'account', login: 'rozed-bot' },
      header: null,
      connection: { kind: 'live' },
      problem: null,
      shown: ON_SCREEN,
      newer: null,
    });
    takeThreads({
      id: tab.id,
      status: 'ready',
      threads: Array.from({ length: THREADS }, (_, at) => thread(at, moved)),
      missing: 0,
      compared: null,
      problem: null,
    });
    placedIn(tab.id, {
      at: ON_SCREEN,
      comparison: null,
      compareFrom: null,
      start: null,
      files: Array.from({ length: FILES }, (_, at) => {
        const path = `src/${at}.ts`;
        return { id: `d${at}`, key: path, path, old: path, since: false };
      }),
    });
  });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() =>
    root.render(
      <Slots views={views}>
        <PullRequestTab tab={tab} />
      </Slots>,
    ),
  );
  act(() => showRight(tab.id, 'comments.panel', false));
  const items = Array.from({ length: REVIEWS }, (_, at) => ({
    cursor: `c${at}`,
    item: {
      kind: 'review' as const,
      review: {
        id: `R${at}`,
        author: AUTHOR,
        body: '',
        state: 'COMMENTED' as const,
        createdAt: AT,
        submittedAt: AT,
        url: `https://github.com/rozed-dev/e2e/pull/94#R${at}`,
        hidden: false,
        comments: THREADS / REVIEWS,
      },
    },
  }));
  act(() =>
    takeTimeline({
      id: tab.id,
      status: 'ready',
      timeline: {
        description: { author: AUTHOR, body: '', createdAt: AT },
        items,
        leftOut: 0,
        count: REVIEWS,
        shownUpdatedAt: AT,
        readInFullAt: AT,
      },
      cause: null,
      details: null,
      retryAt: null,
      stalled: false,
    }),
  );
  /** Switches to middle view `id`, and says what that did. */
  const to = async (id: string) => {
    await settle();
    did.clear();
    act(() => void showMiddle(tab.id, id));
    await settle();
    return Object.fromEntries(did);
  };
  await to('timeline.view');
  await to('diff.view');
  return { host, to };
}

/** The first row of the panel in `host`, as it says where its thread is. */
const firstRow = (host: HTMLElement) =>
  /Line \d+/.exec(host.querySelector('[data-lo-threads] [role="option"]')?.textContent ?? '')?.[0];

test('a switch draws no row of the timeline or the panel, and makes nothing they list, where the diff’s numbers are GitHub’s', async () => {
  const { host, to } = await opened(0);
  expect(host.querySelectorAll('[data-lo-threads] [role="option"]')).toHaveLength(THREADS);
  expect(
    host.querySelectorAll('[data-lo-middle-view="timeline.view"] [role="option"]').length,
  ).toBeGreaterThan(REVIEWS);
  expect(await to('timeline.view')).toEqual({});
  expect(await to('diff.view')).toEqual({});
  expect(await to('timeline.view')).toEqual({});
});

test('while a push waits that moved every thread, the panel is drawn once a switch, with the numbers of what’s on screen', async () => {
  const { host, to } = await opened(3);
  expect(firstRow(host)).toBe('Line 10');
  const panel = { 'groups made': 1, 'panel drawn': 1 };
  // The timeline alone says GitHub's numbers, as it did before, so none of its rows is drawn again.
  expect(await to('timeline.view')).toEqual({ ...panel, 'reviews’ lines made': REVIEWS });
  expect(firstRow(host)).toBe('Line 13');
  expect(await to('diff.view')).toEqual(panel);
  expect(firstRow(host)).toBe('Line 10');
});
