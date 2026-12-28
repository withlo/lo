// @vitest-environment jsdom
// The threads panel's keys with nothing listed: why Next and Previous can't move, there being no
// threads or a filter that matches none, and Clear filter, which lists every thread again and
// keeps focus in the list as its button goes. And `]t`, which stops at the threads the panel lists,
// says which of them it's at, and that there are no more.

import { afterEach, expect, test, vi } from 'vitest';

import type * as TabShared from '../../tab/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import type { ThreadRow, ThreadsView } from '../contract.ts';
import {
  canClearFilter,
  clearFilter,
  filterStore,
  focusedRows,
  stoppedOn,
  stoppedRows,
  stopSays,
  rowsListed,
  setFilter,
  shownRows,
  stopsAt,
} from './panel.ts';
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

afterEach(() => {
  screen.tab = undefined;
  held.set(TAB.id, {});
  listed.set(TAB.id, undefined);
  stoppedRows.set(TAB.id, undefined);
  setFilter('unresolved');
  document.body.replaceChildren();
});

test('Next and Previous say there are no threads yet, or that the filter matches none', () => {
  expect(rowsListed()).toBe('Open a pull request first');
  screen.tab = TAB;
  expect(rowsListed()).toBe('No threads yet');
  list();
  expect(rowsListed()).toBe('No threads yet');
  list(row(true));
  expect(rowsListed()).toBe('No matches');
  setFilter('all');
  expect(rowsListed()).toBe(true);
});

test('Clear filter lists every thread, and keeps focus in the list as its button goes', () => {
  screen.tab = TAB;
  list(row(true));
  expect(canClearFilter()).toBe(true);
  const panel = document.createElement('div');
  panel.dataset['loScope'] = 'threads';
  panel.tabIndex = -1;
  const button = document.createElement('button');
  panel.append(button);
  document.body.append(panel);
  button.focus();
  clearFilter();
  expect(filterStore.getState().filter).toBe('all');
  // The empty state goes with its button, once the panel draws what it lists now.
  button.remove();
  expect(document.activeElement).toBe(panel);
  expect(canClearFilter()).toBe('No filter to clear');
});

test('`]t` stops at the threads the panel lists, and at one main hasn’t sent yet', () => {
  list(row(false, 'T1', 4), row(true, 'T2', 9));
  expect(['T1', 'T2', 'T3'].filter((id) => stopsAt(TAB.id, id))).toEqual(['T1', 'T3']);
  setFilter('all');
  expect(stopsAt(TAB.id, 'T2')).toBe(true);
  // The reader wrote in neither.
  setFilter('yours');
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
