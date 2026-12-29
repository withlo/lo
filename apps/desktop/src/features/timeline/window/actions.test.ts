// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import type * as Diff from '../../diff/window/shared.ts';
import type { PullTab } from '../../tab/window/shared.ts';
import {
  enterRow,
  isExpanded,
  keptRow,
  linkOf,
  revealHidden,
  stillHidden,
  toggleRow,
  whyNotEnter,
  whyNoLink,
} from './actions.ts';
import type { ForcePush, Row } from './rows.ts';
import { expandedRows, focusedRows } from './store.ts';

const shown = vi.hoisted(() => [] as string[]);
vi.mock('../../diff/window/shared.ts', async (original) => ({
  ...(await original<typeof Diff>()),
  showDiff: (tab: string) => shown.push(tab),
}));

const TAB: PullTab = { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 23 };

const HIDDEN: Row = {
  kind: 'comment',
  key: 'c1',
  id: 'IC_1',
  author: { login: 'mona', type: 'User' },
  at: '2026-11-06T12:00:00Z',
  edited: undefined,
  body: 'Spam',
  url: 'https://github.com/rozed-dev/e2e/pull/23#issuecomment-1',
  byAuthor: false,
  hidden: 'spam',
  canUpdate: false,
  canDelete: false,
};

describe('revealHidden', () => {
  it('gives focus back to the list as the pressed "Show comment" goes', () => {
    const list = document.createElement('ol');
    list.tabIndex = 0;
    const row = document.createElement('li');
    row.dataset['key'] = HIDDEN.key;
    // jsdom has no scrollIntoView, and the row is brought on screen a frame later, which can come
    // after the test.
    Reflect.set(row, 'scrollIntoView', () => undefined);
    const button = document.createElement('button');
    row.append(button);
    list.append(row);
    document.body.append(list);
    button.focus();

    revealHidden({ tab: TAB, rows: [HIDDEN], list: () => list }, HIDDEN.key);
    // The comment shows, so its button goes.
    button.remove();

    expect(stillHidden(TAB.id, HIDDEN)).toBe(false);
    expect(document.activeElement).toBe(list);
    expect(focusedRows.get(TAB.id)).toBe(HIDDEN.key);
    list.remove();
  });
});

/** A force-push of the head branch to a commit of `letter`s. */
function forced(letter: string): ForcePush {
  const at = '2026-11-06T12:00:00Z';
  return {
    at,
    before: undefined,
    after: letter.repeat(40),
    revision: undefined,
    compare: undefined,
  };
}

/** Two force-pushes, one after another, as one row. */
const TWICE: Extract<Row, { kind: 'forcePush' }> = {
  kind: 'forcePush',
  key: 'c1',
  also: ['c2'],
  actor: { login: 'ravi-k', type: 'User' },
  branch: 'head',
  pushes: [forced('a'), forced('b')],
  commits: [],
  ...forced('b'),
};

describe('⏎ on a force-push', () => {
  const timeline = { tab: TAB, rows: [TWICE], list: () => null };

  it('compares the revisions before and after it in the diff, as its "Compare" does', () => {
    const bridge = installBridge({ 'revisions.compare': () => undefined });
    const compare = {
      from: { number: 2, head: 'a'.repeat(40) },
      to: { number: 3, head: 'b'.repeat(40) },
    };
    const row: Row = { ...TWICE, compare };
    expect(whyNotEnter(row, timeline)).toBeUndefined();
    enterRow(row, timeline);
    expect(shown).toEqual([TAB.id]);
    const { from, to } = compare;
    expect(bridge.calls).toEqual([
      ['revisions.compare', { id: TAB.id, from: from.head, to: to.head }],
    ]);
  });

  it('says there’s nothing to show where the revisions can’t be compared', () => {
    expect(whyNotEnter(TWICE, timeline)).toBe('No comments from this event');
  });
});

describe('toggleRow', () => {
  it('keeps what the reader expanded as an older one joins it, and collapses it by either', () => {
    const timeline = { tab: TAB, rows: [TWICE], list: () => null };
    expect(isExpanded(TAB.id, TWICE)).toBe(false);
    // Expanded before the first of them was read.
    expandedRows.set(TAB.id, new Set(['c2']));
    expect(isExpanded(TAB.id, TWICE)).toBe(true);
    toggleRow(timeline, TWICE);
    expect(isExpanded(TAB.id, TWICE)).toBe(false);
    expect([...expandedRows.get(TAB.id)]).toEqual([]);
    toggleRow(timeline, TWICE);
    expect(isExpanded(TAB.id, TWICE)).toBe(true);
    // One alone has nothing to list.
    const alone: Row = { ...TWICE, also: [], pushes: [forced('b')] };
    expect(isExpanded(TAB.id, alone)).toBe(false);
  });

  it('gives focus back to the list as a button in what it collapses goes', () => {
    const list = document.createElement('ol');
    list.tabIndex = 0;
    list.dataset['loScope'] = 'timeline';
    list.innerHTML =
      '<li data-key="c1"><button>Expand</button><ol><li><button>Compare</button></li></ol></li>';
    document.body.append(list);
    const [chevron, compare] = list.querySelectorAll('button');
    const timeline = { tab: TAB, rows: [TWICE], list: () => list };
    expandedRows.set(TAB.id, new Set(['c1']));
    chevron!.focus();
    toggleRow(timeline, TWICE);
    // The chevron stays, and keeps it.
    expect(document.activeElement).toBe(chevron);
    toggleRow(timeline, TWICE);
    compare!.focus();
    toggleRow(timeline, TWICE);
    expect(document.activeElement).toBe(list);
    list.remove();
  });
});

/** Rows with the keys `keys`, in order. */
function rows(...keys: string[]): Row[] {
  return keys.map((key) => ({ kind: 'older', key, count: 1, reading: false }) satisfies Row);
}

describe('linkOf', () => {
  it('is the pull request’s page for a review just submitted, and what’s under it, until GitHub gives it one', () => {
    const review: Row = {
      kind: 'review',
      key: 'PRR_1',
      id: 'PRR_1',
      author: { login: 'rozed-bot', type: 'User' },
      at: '2026-11-06T12:00:00Z',
      edited: undefined,
      body: 'Ship it.',
      url: '',
      verdict: 'approved',
      dismissed: false,
      revision: 2,
      hidden: false,
      comments: 3,
    };
    const waiting: Row = { kind: 'thread', key: 'PRR_1/0', url: '', also: [], line: undefined };
    const unread: Row = { kind: 'unread', key: 'PRR_1/unread', url: '', count: 2 };
    const page = 'https://github.com/rozed-dev/e2e/pull/23';
    expect([review, waiting, unread].map((row) => linkOf(TAB, row))).toEqual([page, page, page]);
    const url = `${page}#pullrequestreview-1`;
    expect([review, unread].map((row) => linkOf(TAB, { ...row, url }))).toEqual([url, url]);
    // There's none of its own to copy until then, nor ever for an event GitHub gives none.
    expect([review, waiting, unread].map(whyNoLink)).toEqual(Array(3).fill('Sending…'));
    expect([review, unread].map((row) => whyNoLink({ ...row, url }))).toEqual(
      Array(2).fill(undefined),
    );
    expect(whyNoLink(TWICE)).toBe('No link to this event');
  });
});

describe('keptRow', () => {
  it('keeps the row the keyboard is on, and once it goes, its neighbour, never the first row', () => {
    const before = rows('description', 'c1', 'c2', 'c3');
    expect(keptRow(before, rows('description', 'c1', 'c2', 'c3', 'c4'), 'c2')).toBe('c2');
    // A comment deleted: the next row, where it was.
    expect(keptRow(before, rows('description', 'c1', 'c3'), 'c2')).toBe('c3');
    // The last: the one before it.
    expect(keptRow(before, rows('description', 'c1', 'c2'), 'c3')).toBe('c2');
    // Gone with its neighbours after it, and others come: the nearest still there.
    expect(keptRow(before, rows('description', 'c1', 'c5'), 'c2')).toBe('c1');
    expect(keptRow(before, rows('description'), 'gone')).toBe('description');
    // In a row with one before it, as older events are read.
    expect(keptRow(rows('c2', 'c3'), [...rows('description'), TWICE, ...rows('c3')], 'c2')).toBe(
      'c1',
    );
  });

  it('leaves a line under a review to another of the review’s, or to the review', () => {
    // Its last thread deleted, then its only one.
    expect(keptRow(rows('r', 'r/t1', 'r/t2', 'c3'), rows('r', 'r/t1', 'c3'), 'r/t2')).toBe('r/t1');
    expect(keptRow(rows('r', 'r/t1', 'c3'), rows('r', 'c3'), 'r/t1')).toBe('r');
    // Comments that couldn't be read are: the first that came, or the review where none did.
    const unread: Row = { kind: 'unread', key: 'r/unread', url: 'https://github.com/r', count: 2 };
    const before = [...rows('r', 'r/t1'), unread, ...rows('c3')];
    expect(keptRow(before, rows('r', 'r/t1', 'r/t2', 'r/t3', 'c3'), 'r/unread')).toBe('r/t2');
    expect(keptRow(before, rows('r', 'r/t1', 'c3'), 'r/unread')).toBe('r');
  });
});
