// @vitest-environment jsdom
// The timeline's view while it's read: `c` opens the box at its end with no row there yet, and the
// rows come above it with the box, what's typed in it and its focus as they were. And once it's read,
// an event that stands for several, which `za` expands, and a review's threads, a line for each.

import type { ComposerEvents, ComposerInit } from '@lo/ui/code';
import { NO_TARGET } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import type { ThreadRow, ThreadsView } from '../../comments/contract.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab, PullView } from '../../tab/window/shared.ts';
import type { Timeline, TimelineView } from '../contract.ts';
import { READING } from './actions.ts';
import feature from './index.ts';
import { takeTimeline } from './store.ts';
import { TimelineMiddle } from './TimelineView.tsx';

const HEAD = 'a'.repeat(40);
let VIEW = 't0';

/** The editors drawn, each a text field. */
const editors = vi.hoisted(() => ({ drawn: [] as HTMLTextAreaElement[] }));
vi.mock('@lo/ui/code', () => ({
  createComposer: (parent: HTMLElement, init: ComposerInit, on: ComposerEvents) => {
    const field = document.createElement('textarea');
    field.value = init.draft;
    field.addEventListener('input', () => on.change(field.value));
    parent.append(field);
    editors.drawn.push(field);
    return {
      get text() {
        return field.value;
      },
      mode: 'insert',
      previewing: false,
      onScreen: true,
      focus: () => field.focus(),
      freeze() {},
      hold() {},
      close: () => field.remove(),
      dismiss: () => field.remove(),
    };
  },
}));

const said = vi.hoisted(() => ({ pull: undefined as unknown, tab: undefined as unknown }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => said.tab,
  pullOf: () => said.pull,
  usePull: () => said.pull,
  useLogin: () => 'rozed-bot',
  runOf: () => undefined,
}));

/** What main was asked to open. */
const opened: unknown[] = [];

/** The view's threads, as main has them, if it does. */
let threads: ThreadsView | undefined;

const bridge = installBridge({
  'app.info': () => ({ nonce: 'n0' }),
  'comments.current': () => ({ threads, review: undefined, drafts: undefined }),
  'comments.reread': () => undefined,
  'comments.resolve': () => ({ kind: 'done' }),
  'comments.draft': () => undefined,
  'comments.body': () => new Promise(() => {}),
  'revisions.list': () => undefined,
  // GitHub hasn't answered.
  'timeline.show': () => new Promise(() => {}),
  'open.open': (asked) => {
    opened.push(asked);
    return { kind: 'browser' };
  },
});

function pull(): PullView {
  return {
    id: VIEW,
    loading: false,
    acting: { kind: 'account', login: 'rozed-bot' },
    header: null,
    connection: { kind: 'live' },
    problem: null,
    shown: HEAD,
    newer: null,
  };
}

function tab(): PullTab {
  return { kind: 'pull', id: VIEW, owner: 'rozed-dev', repo: 'e2e', number: 94 };
}

/** The timeline, read: its description, with no text, and `items` after it. */
function read(items: Timeline['items'] = []): TimelineView {
  const at = '2026-11-06T12:00:00Z';
  return {
    id: VIEW,
    status: 'ready',
    timeline: {
      description: { author: { login: 'mona', type: 'User' }, body: '', createdAt: at },
      items,
      leftOut: 0,
      count: items.length,
      shownUpdatedAt: at,
      readInFullAt: at,
    },
    cause: null,
    details: null,
    retryAt: null,
    stalled: false,
  };
}

/** Lets what's under way settle: what's queued, and what React draws. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** The timeline's command `id`. */
function command(id: string) {
  const handler = feature.commands?.find((each) => each.id === id)?.handler;
  if (!handler) throw new Error(`There’s no command ${id}.`);
  return handler;
}

let unmount = (): void => {};

/** The timeline, on screen as it's read. */
async function drawTimeline(): Promise<HTMLElement> {
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => {
    act(() => root.unmount());
    host.remove();
  };
  act(() => root.render(<TimelineMiddle tab={tab()} shown />));
  await settle();
  return host;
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

beforeEach(() => {
  VIEW = `t${Number(VIEW.slice(1)) + 1}`;
  threads = undefined;
  said.pull = pull();
  said.tab = tab();
  editors.drawn.length = 0;
});

afterEach(() => unmount());

test('`c` before the timeline is read opens its box at once, and its rows come above it with nothing typed lost', async () => {
  const host = await drawTimeline();
  const list = host.querySelector('[role="listbox"]');
  expect(document.activeElement).toBe(list);
  expect(editors.drawn).toEqual([]);
  // A key for its events says why it does nothing.
  expect(command('timeline.down').enabled?.(NO_TARGET)).toBe(READING);
  expect(command('timeline.comment').enabled?.(NO_TARGET)).toBe(true);
  await act(async () => {
    await command('timeline.comment').run(NO_TARGET);
  });
  expect(editors.drawn).toHaveLength(1);
  const field = editors.drawn[0]!;
  expect(document.activeElement).toBe(field);
  field.value = 'Ship it';
  field.dispatchEvent(new Event('input'));
  act(() => takeTimeline(read()));
  await settle();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(1);
  // The same box, not one like it.
  expect(editors.drawn).toHaveLength(1);
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('Ship it');
});

test('a timeline that can’t be read leaves the box it was asked for with, under why', async () => {
  const host = await drawTimeline();
  await act(async () => {
    await command('timeline.comment').run(NO_TARGET);
  });
  act(() =>
    takeTimeline({ ...read(), status: 'failed', timeline: null, cause: { kind: 'timeout' } }),
  );
  await settle();
  expect(host.textContent).toContain('Can’t show the timeline');
  expect(editors.drawn).toHaveLength(1);
  expect(document.activeElement).toBe(editors.drawn[0]);
});

test('force-pushes one after another are one event, which `za` expands and collapses', async () => {
  const host = await drawTimeline();
  const [a, b, c] = ['a', 'b', 'c'].map((letter) => letter.repeat(40));
  const event = { actor: { login: 'ravi-k', type: 'User' }, at: '2026-11-06T12:00:00Z' };
  act(() =>
    takeTimeline(
      read([
        { cursor: 'c0', item: { kind: 'forcePushed', event, branch: 'head', before: a, after: b } },
        { cursor: 'c1', item: { kind: 'forcePushed', event, branch: 'head', before: b, after: c } },
      ]),
    ),
  );
  await settle();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
  const row = host.querySelector('[data-key="c0"]')!;
  expect(row.textContent).toContain('ravi-k force-pushed 2 times aaaaaaa→ccccccc');
  const expand = command('timeline.expand');
  const target = { kind: 'row', row: 'c0' } as const;
  expect(expand.enabled?.({ kind: 'row', row: 'description' })).toBe(
    'Nothing to expand on this event',
  );
  expect(expand.labelled?.(target)).toBe('Expand event');
  await act(async () => {
    await expand.run(target);
  });
  expect([...row.querySelectorAll('ol li')].map((each) => each.textContent)).toEqual([
    expect.stringContaining('aaaaaaa→bbbbbbb'),
    expect.stringContaining('bbbbbbb→ccccccc'),
  ]);
  expect(expand.labelled?.(target)).toBe('Collapse event');
  await act(async () => {
    await expand.run(target);
  });
  expect(expand.labelled?.(target)).toBe('Expand event');
});

test('a mention and a commit are links, which main opens', async () => {
  const host = await drawTimeline();
  const event = { actor: { login: 'renovate', type: 'Bot' }, at: '2026-11-06T12:00:00Z' };
  const url = 'https://github.com/rozed-dev/other/pull/7';
  const source = { kind: 'pullRequest', repository: 'rozed-dev/other', number: 7 } as const;
  act(() =>
    takeTimeline(
      read([
        {
          cursor: 'c0',
          item: {
            kind: 'crossReference',
            event,
            source: { ...source, title: 'Cache misses', url },
            willClose: false,
          },
        },
        { cursor: 'c1', item: { kind: 'merged', event, commit: HEAD, into: 'main' } },
      ]),
    ),
  );
  await settle();
  const links = [...host.querySelectorAll<HTMLElement>('[role="option"] [role="link"]')];
  expect(links.map((each) => each.textContent)).toEqual([
    'rozed-dev/other#7 Cache misses',
    HEAD.slice(0, 7),
  ]);
  expect(host.querySelector('[data-key="c1"]')?.textContent).toContain('renovate Bot merged');
  for (const link of links) act(() => link.click());
  expect(opened).toEqual([
    { text: url },
    { text: `https://github.com/rozed-dev/e2e/commit/${HEAD}` },
  ]);
});

/** The review `R1`, which left `comments` comments in threads and has no text of its own. */
function review(comments: number): Timeline['items'][number] {
  const at = '2026-11-06T12:00:00Z';
  return {
    cursor: 'c0',
    item: {
      kind: 'review',
      review: {
        id: 'R1',
        author: { login: 'mira-chen', type: 'User' },
        body: '',
        state: 'COMMENTED',
        createdAt: at,
        submittedAt: at,
        url: 'https://github.com/rozed-dev/e2e/pull/94#pullrequestreview-1',
        hidden: false,
        comments,
      },
    },
  };
}

/** A thread `R1` started, whose comment has no words to wait for. */
function thread(id: string, line: number): ThreadRow {
  return {
    id,
    path: 'src/net/retry.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line,
    startLine: null,
    originalLine: line,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: HEAD,
    writtenOn: HEAD,
    comments: [
      {
        id: `C${id}`,
        author: 'mira-chen',
        authorType: 'User',
        body: '',
        state: 'SUBMITTED',
        createdAt: '2026-11-06T12:00:00Z',
        url: `https://github.com/rozed-dev/e2e/pull/94#discussion_${id}`,
        hidden: null,
        viewerCanUpdate: false,
        viewerCanDelete: false,
        review: 'R1',
      },
    ],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
  };
}

function held(status: ThreadsView['status'], rows: ThreadRow[] = []): ThreadsView {
  return { id: VIEW, status, threads: rows, missing: 0, compared: null, problem: null };
}

test('a review’s threads are lines under it, there from its first frame, which `x` resolves', async () => {
  threads = held('ready', [thread('T2', 60), thread('T1', 41)]);
  const host = await drawTimeline();
  act(() => takeTimeline(read([review(2)])));
  const lines = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')].slice(2);
  expect(lines()).toHaveLength(2);
  await settle();
  expect(lines().map((each) => each.textContent)).toEqual([
    'retry.ts · line 41',
    'retry.ts · line 60',
  ]);
  const resolve = command('timeline.resolveThread');
  expect(resolve.enabled?.({ kind: 'row', row: 'c0' })).toBe('This event isn’t a thread');
  const target = { kind: 'row', row: lines()[0]!.dataset['key']! } as const;
  expect(resolve.enabled?.(target)).toBe(true);
  expect(resolve.labelled?.(target)).toBe('Resolve thread');
  await act(async () => {
    await resolve.run(target);
  });
  expect(bridge.calls).toContainEqual([
    'comments.resolve',
    { id: VIEW, as: 'rozed-bot', thread: 'T1', resolved: true },
  ]);
});

test('a review whose threads can’t be read says so once, with a way to read them again', async () => {
  threads = held('failed');
  const host = await drawTimeline();
  act(() => takeTimeline(read([review(3)])));
  await settle();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(2);
  expect(host.textContent).toContain('Can’t show its 3 comments');
  const again = [...host.querySelectorAll('button')].find(
    (each) => each.textContent === 'Try again',
  )!;
  again.focus();
  await act(async () => {
    again.click();
    await Promise.resolve();
  });
  expect(bridge.calls).toContainEqual(['comments.reread', { id: VIEW }]);
  // The button goes as they're read, so focus is in the list already.
  expect(document.activeElement).toBe(host.querySelector('[role="listbox"]'));
});
