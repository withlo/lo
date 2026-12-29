// @vitest-environment jsdom
// The threads panel's keys with nothing listed: why Next and Previous can't move, there being no
// threads or every one resolved, and Show all threads, which lists them and keeps focus in the list
// as its button goes. The thread the reader put the keyboard on, which stays listed as it's
// resolved, until they leave it. And `]t`, which stops at the threads the panel lists,
// says which of them it's at, and that there are no more.

import { afterEach, expect, test, vi } from 'vitest';

import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { ThreadRow, ThreadsView } from '../contract.ts';
import {
  canShowAll,
  filters,
  focusedRows,
  leaveKeyboard,
  leftRows,
  moveRow,
  panelDrawn,
  panelLeft,
  panelRows,
  panelTarget,
  putKeyboard,
  renameRows,
  stoppedOn,
  stoppedRows,
  stopSays,
  rowsListed,
  setFilter,
  showAll,
  shownRows,
  stopsAt,
} from './panel.ts';
import { sentId } from './outbox.ts';
import { held, listed } from './threads.ts';

const TAB: PullTab = {
  id: 'view-filter',
  kind: 'pull',
  owner: 'rozed-dev',
  repo: 'e2e',
  number: 94,
};

/** The tab on screen: none until a test shows one. */
const screen = vi.hoisted(() => ({ tab: undefined as unknown }));
vi.mock('../../tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  activeTab: () => screen.tab,
}));

/** A thread of the pull request's, resolved or not. */
function row(resolved: boolean, id = 'T1', line = 4): ThreadRow {
  return {
    id,
    path: 'src/retry.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line,
    startLine: null,
    originalLine: line,
    originalStartLine: null,
    outdated: false,
    resolved,
    currentOn: null,
    writtenOn: null,
    comments: [],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: true,
  };
}

/** The comment send `send` made, as main names it. */
function sentAs(send: string): ThreadRow['comments'][number] {
  return {
    id: 'C0',
    author: 'rozed-bot',
    authorType: 'User',
    body: 'Start higher?',
    state: 'SUBMITTED',
    createdAt: '2026-11-13T11:55:00Z',
    url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
    hidden: null,
    viewerCanUpdate: true,
    viewerCanDelete: true,
    review: null,
    sent: send,
  };
}

/** The panel lists `rows`, read. */
function list(...rows: ThreadRow[]): void {
  const threads: ThreadsView = {
    id: TAB.id,
    status: 'ready',
    threads: rows,
    missing: 0,
    compared: null,
    problem: null,
  };
  held.set(TAB.id, { threads });
  listed.set(TAB.id, threads);
}

/** The panel is drawn: the threads it lists, the one the keyboard is on in brackets. */
function draw(): string {
  const { keys, on } = panelRows(TAB.id);
  panelDrawn(TAB.id, on, keys);
  return keys.map((key) => (key === on ? `[${key}]` : key)).join(' ');
}

afterEach(() => {
  screen.tab = undefined;
  panelLeft(TAB.id);
  focusedRows.set(TAB.id, undefined);
  leftRows.set(TAB.id, undefined);
  held.set(TAB.id, {});
  listed.set(TAB.id, undefined);
  stoppedRows.set(TAB.id, undefined);
  setFilter(TAB.id, 'unresolved');
  document.body.replaceChildren();
});

test('Next and Previous say there are no threads yet, or that the filter matches none', () => {
  expect(rowsListed()).toBe('Open a pull request first');
  screen.tab = TAB;
  expect(rowsListed()).toBe('No threads yet');
  list();
  expect(rowsListed()).toBe('No threads yet');
  list(row(true));
  expect(rowsListed()).toBe('1 thread resolved');
  setFilter(TAB.id, 'all');
  expect(rowsListed()).toBe(true);
});

test('Show all threads lists every one, and keeps focus in the list as its button goes', () => {
  screen.tab = TAB;
  list(row(true));
  expect(canShowAll()).toBe(true);
  const panel = document.createElement('div');
  panel.dataset['loScope'] = 'threads';
  panel.tabIndex = -1;
  const button = document.createElement('button');
  panel.append(button);
  document.body.append(panel);
  button.focus();
  showAll();
  expect(filters.get(TAB.id).filter).toBe('all');
  // The empty state goes with its button, once the panel draws what it lists now.
  button.remove();
  expect(document.activeElement).toBe(panel);
  expect(canShowAll()).toBe('Every thread is listed already');
});

test('a thread resolved with the keyboard put on it stays listed until the reader goes to another', () => {
  screen.tab = TAB;
  list(row(false, 'T1', 1), row(false, 'T2', 2), row(false, 'T3', 3));
  expect(draw()).toBe('[T1] T2 T3');
  // As `x` on it does.
  putKeyboard(TAB.id, 'T1');
  list(row(true, 'T1', 1), row(false, 'T2', 2), row(false, 'T3', 3));
  // The next key acts on it too, before the panel is drawn again and after.
  expect(panelTarget(TAB.id)).toEqual({ kind: 'thread', thread: 'T1', row: true });
  expect(draw()).toBe('[T1] T2 T3');
  expect(panelTarget(TAB.id)).toEqual({ kind: 'thread', thread: 'T1', row: true });
  moveRow(1);
  expect(draw()).toBe('[T2] T3');
  list(row(true, 'T1', 1), row(true, 'T2', 2), row(false, 'T3', 3));
  expect(draw()).toBe('[T2] T3');
  // `]t` goes to another.
  stoppedOn(TAB.id, 'T3');
  expect(draw()).toBe('[T3]');
});

test('the first thread, where nobody put the keyboard, goes as it’s resolved', () => {
  screen.tab = TAB;
  list(row(false, 'T1', 1), row(false, 'T2', 2));
  expect(draw()).toBe('[T1] T2');
  list(row(true, 'T1', 1), row(false, 'T2', 2));
  expect(draw()).toBe('[T2]');
});

test('the last thread resolved goes with the next key, though that has nowhere to go', () => {
  screen.tab = TAB;
  list(row(false, 'T1', 1), row(false, 'T2', 2));
  moveRow(1);
  expect(draw()).toBe('T1 [T2]');
  list(row(false, 'T1', 1), row(true, 'T2', 2));
  expect(draw()).toBe('T1 [T2]');
  moveRow(1);
  expect(draw()).toBe('[T1]');
  putKeyboard(TAB.id, 'T1');
  list(row(true, 'T1', 1), row(true, 'T2', 2));
  expect(draw()).toBe('[T1]');
  expect(rowsListed()).toBe(true);
  moveRow(-1);
  expect(draw()).toBe('');
  expect(rowsListed()).toBe('All 2 threads resolved');
});

test('a thread the reader left stays no longer, resolved before or since', () => {
  screen.tab = TAB;
  list(row(false, 'T1', 1), row(false, 'T2', 2), row(false, 'T3', 3));
  moveRow(1);
  expect(draw()).toBe('T1 [T2] T3');
  leaveKeyboard(TAB.id);
  // It keeps the keyboard's place while the filter lists it.
  expect(draw()).toBe('T1 [T2] T3');
  list(row(false, 'T1', 1), row(true, 'T2', 2), row(false, 'T3', 3));
  expect(draw()).toBe('T1 [T3]');
  putKeyboard(TAB.id, 'T3');
  list(row(false, 'T1', 1), row(true, 'T2', 2), row(true, 'T3', 3));
  expect(draw()).toBe('T1 [T3]');
  leaveKeyboard(TAB.id);
  expect(draw()).toBe('[T1]');
});

test('the filter set again, or the panel closed, lists only what the filter does', () => {
  screen.tab = TAB;
  list(row(false, 'T1', 1), row(false, 'T2', 2), row(false, 'T3', 3));
  moveRow(1);
  expect(draw()).toBe('T1 [T2] T3');
  const resolved = [row(false, 'T1', 1), row(true, 'T2', 2), row(false, 'T3', 3)];
  list(...resolved);
  setFilter(TAB.id, 'unresolved');
  // The nearest after it.
  expect(draw()).toBe('T1 [T3]');
  setFilter(TAB.id, 'all');
  expect(draw()).toBe('T1 [T2] T3');
  panelLeft(TAB.id);
  setFilter(TAB.id, 'unresolved');
  expect(draw()).toBe('[T1] T3');
});

test('a thread that goes altogether hands the keyboard to the next, or the one before, and has it back', () => {
  screen.tab = TAB;
  list(row(false, 'T1', 1), row(false, 'T2', 2), row(false, 'T3', 3));
  moveRow(1);
  expect(draw()).toBe('T1 [T2] T3');
  list(row(false, 'T1', 1), row(false, 'T3', 3));
  expect(draw()).toBe('T1 [T3]');
  // GitHub refused the delete, and the reader has done nothing since.
  list(row(false, 'T1', 1), row(false, 'T2', 2), row(false, 'T3', 3));
  expect(draw()).toBe('T1 [T2] T3');
  moveRow(1);
  expect(draw()).toBe('T1 T2 [T3]');
  list(row(false, 'T1', 1), row(false, 'T2', 2));
  expect(draw()).toBe('T1 [T2]');
  // One the reader's comment started goes by the ID GitHub gave it.
  const going = sentId('s1');
  list(row(false, going, 1), row(false, 'T2', 2));
  focusedRows.set(TAB.id, undefined);
  panelLeft(TAB.id);
  expect(draw()).toBe(`[${going}] T2`);
  const made = [{ ...row(false, 'T0', 1), comments: [sentAs('s1')] }, row(false, 'T2', 2)];
  list(...made);
  renameRows(TAB.id, made);
  expect(draw()).toBe('[T0] T2');
});

test('`]t` stops at the threads the panel lists, and at one main hasn’t sent yet', () => {
  list(row(false, 'T1', 4), row(true, 'T2', 9));
  expect(['T1', 'T2', 'T3'].filter((id) => stopsAt(TAB.id, id))).toEqual(['T1', 'T3']);
  setFilter(TAB.id, 'all');
  expect(stopsAt(TAB.id, 'T2')).toBe(true);
  // The reader wrote in neither.
  setFilter(TAB.id, 'yours');
  expect(stopsAt(TAB.id, 'T1')).toBe(false);
});

test('a thread `]t` comes to is the panel’s, and says which it is of those listed, while it is', () => {
  list(row(false, 'T1', 4), row(true, 'T2', 9), row(false, 'T3', 12));
  stoppedOn(TAB.id, 'T3');
  expect(focusedRows.get(TAB.id)).toBe('T3');
  expect(shownRows.get(TAB.id)).toBe('T3');
  expect(stoppedRows.get(TAB.id)).toBe('T3');
  expect(stopSays(TAB.id, 'T3', 'unresolved')).toBe('Unresolved thread 2 of 2');
  expect(stopSays(TAB.id, 'T3', 'all')).toBe('Thread 3 of 3');
  // Resolved there, it's none of them any more.
  list(row(false, 'T1', 4), row(true, 'T2', 9), row(true, 'T3', 12));
  expect(stopSays(TAB.id, 'T3', 'unresolved')).toBeUndefined();
  // The cursor leaves it, and the panel stays where it is.
  stoppedOn(TAB.id, undefined);
  expect(stoppedRows.get(TAB.id)).toBeUndefined();
  expect(focusedRows.get(TAB.id)).toBe('T3');
});
