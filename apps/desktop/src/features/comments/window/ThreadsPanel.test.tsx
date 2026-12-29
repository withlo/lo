// @vitest-environment jsdom
// The threads panel when its threads couldn't be read: why, and a way to read them again, which
// waits as the first read did, focus staying in the list, and says it waits so the panel holds it
// as it holds the first, and says so again if it couldn't even be asked for. And what a key in its
// list acts on, once the row it's for is scrolled out of sight; and the keys to its ends. And the
// lines its rows say, and go by, as the diff on screen numbers them.

import { findScope, scopeTarget } from '@lo/ui/commands';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, onTestFinished, test, vi } from 'vitest';

import { createRegistry } from '../../../window/commands/registry.ts';
import { installBridge } from '../../../window/test/bridge.ts';
import { scrollPast } from '../../../window/test/scrolled.ts';
import { setViewsShown } from '../../tab/window/shared.ts';
import type * as TabShared from '../../tab/window/shared.ts';
import type { ThreadRow, ThreadsView } from '../contract.ts';
import { focusedRows, movePage } from './panel.ts';
import { held, listed, placedIn } from './threads.ts';
import { Failed, ThreadsPanel } from './ThreadsPanel.tsx';

/** The tab on screen, for the keys that act on it. */
const screen = vi.hoisted(() => ({ tab: undefined as unknown }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => screen.tab,
}));

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

test('a read again that can’t be asked for shows why the threads can’t be shown again', async () => {
  // Main doesn't answer: the ask for a read again is refused.
  const bridge = installBridge();
  // In the panel's list, which takes focus as Try again goes.
  const element = document.createElement('div');
  element.dataset['loScope'] = 'threads';
  element.tabIndex = -1;
  document.body.append(element);
  const root = createRoot(element);
  onTestFinished(() => {
    act(() => root.unmount());
    element.remove();
  });
  const asking: boolean[] = [];
  const onAsking = (now: boolean) => asking.push(now);
  act(() => root.render(<Failed view="view-1" reason="Offline." onAsking={onAsking} />));
  expect(element.textContent).toContain('Can’t show the threads');
  expect(asking.at(-1)).toBe(false);
  const again = [...element.querySelectorAll('button')].find(
    (each) => each.textContent === 'Try again',
  )!;
  again.focus();
  await act(async () => {
    again.click();
    await Promise.resolve();
  });
  expect(document.activeElement).toBe(element);
  // It waited as the first read does, and said so, for the panel to hold its wait as it holds the
  // first's: busy, and cut off at its foot.
  expect(asking).toContain(true);
  expect(bridge.calls.map(([channel]) => channel)).toEqual(
    expect.arrayContaining([expect.stringContaining('reread')]),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve));
  });
  expect(element.textContent).toContain('Can’t show the threads');
  expect(asking.at(-1)).toBe(false);
  expect(element.textContent).toContain('Offline.');
  // What came back is behind Details.
  expect([...element.querySelectorAll('button')].map((each) => each.textContent)).toContain(
    'Details',
  );
});

/** An unresolved thread on line `line`. */
function thread(id: string, line: number): ThreadRow {
  return {
    id,
    path: 'src/a.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line,
    startLine: null,
    originalLine: line,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: 'a'.repeat(40),
    writtenOn: 'a'.repeat(40),
    comments: [],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: true,
  };
}

test('a key on a thread scrolled out of sight is told what brings its row back', () => {
  installBridge();
  createRegistry([], 'mac');
  const threads: ThreadsView = {
    id: 'view-2',
    status: 'ready',
    threads: [thread('T1', 4), thread('T2', 9)],
    missing: 0,
    compared: null,
    problem: null,
  };
  held.set('view-2', { threads });
  listed.set('view-2', threads);
  focusedRows.set('view-2', 'T2');
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  const tab = { id: 'view-2', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;
  act(() => root.render(<ThreadsPanel tab={tab} />));
  const row = host.querySelector<HTMLElement>('[data-key="T2"]')!;
  const pane = row.closest<HTMLElement>('.overflow-auto')!;
  scrollPast(pane, row);
  const on = () => scopeTarget(findScope(row));
  const target = on();
  expect(target).toMatchObject({ kind: 'thread', thread: 'T2' });
  if (target.kind === 'thread') target.away?.thread?.();
  expect(pane.scrollTop).toBe(100);
  expect(on()).toEqual({ kind: 'thread', thread: 'T2', row: true });
  // To an end, the keyboard goes with the panel.
  screen.tab = tab;
  onTestFinished(() => {
    screen.tab = undefined;
  });
  act(() => movePage('top'));
  expect([on(), pane.scrollTop]).toMatchObject([{ kind: 'thread', thread: 'T1' }, 0]);
  act(() => movePage('bottom'));
  expect([on(), pane.scrollTop]).toMatchObject([{ kind: 'thread', thread: 'T2' }, 500]);
});

test('rows say their threads’ lines as the diff on screen numbers them, in that order, again as it comes and goes', () => {
  installBridge();
  createRegistry([], 'mac');
  const [older, newest] = ['a'.repeat(40), 'b'.repeat(40)];
  const threads: ThreadsView = {
    id: 'view-3',
    status: 'ready',
    // Written on the diff's revision, and moved by a push that waits to be loaded.
    threads: [
      { ...thread('T1', 4), currentOn: newest, originalLine: 9 },
      { ...thread('T2', 7), currentOn: newest, originalLine: 2 },
    ],
    missing: 0,
    compared: null,
    problem: null,
  };
  held.set('view-3', { threads });
  listed.set('view-3', threads);
  const files = [{ id: 'd0', key: 'src/a.ts', path: 'src/a.ts', old: 'src/a.ts', since: false }];
  const drawnAt = (at: string) =>
    placedIn('view-3', { at, comparison: null, compareFrom: null, start: null, files });
  drawnAt(older);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  const tab = { id: 'view-3', kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 } as const;
  act(() => root.render(<ThreadsPanel tab={tab} />));
  const says = () =>
    [...host.querySelectorAll<HTMLElement>('[data-key]')].map(({ dataset, textContent }) => [
      dataset['key'],
      /Line \d+/.exec(textContent)?.[0],
    ]);
  const byGithub = [
    ['T1', 'Line 4'],
    ['T2', 'Line 7'],
  ];
  expect(says()).toEqual(byGithub);
  act(() => setViewsShown('view-3', ['diff.view']));
  expect(says()).toEqual([
    ['T2', 'Line 2'],
    ['T1', 'Line 9'],
  ]);
  // The push is loaded.
  act(() => void drawnAt(newest));
  expect(says()).toEqual(byGithub);
});
