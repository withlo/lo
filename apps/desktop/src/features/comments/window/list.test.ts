// The threads panel's list: what each filter lists and counts, where each row says its thread is,
// the groups in the left panel's order with each file's own threads first, and how the keyboard
// moves through the rows.

import { lineRefText } from '@lo/review';
import { describe, expect, it } from 'vitest';

import type { ThreadCommentRow, ThreadRow } from '../contract.ts';
import {
  filterCounts,
  focusedIn,
  nextFilter,
  rowKeys,
  stepRow,
  threadGroups,
  whichComment,
  type ListOptions,
} from './list.ts';
import { refOf } from './marks.ts';

const HEAD = 'h'.repeat(40);
const FIRST = 'f'.repeat(40);

function comment(overrides: Partial<ThreadCommentRow> = {}): ThreadCommentRow {
  return {
    id: 'C1',
    author: 'mira-chen',
    authorType: 'User',
    body: 'Fixture C: Is doubling enough?',
    state: 'SUBMITTED',
    createdAt: '2026-11-13T11:55:00Z',
    url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
    hidden: null,
    viewerCanUpdate: false,
    viewerCanDelete: false,
    review: null,
    ...overrides,
  };
}

/** A thread on `src/a.ts`'s new line 5, unresolved, with one comment by mira-chen. */
function row(id: string, overrides: Partial<ThreadRow> = {}): ThreadRow {
  return {
    id,
    path: 'src/a.ts',
    subject: 'LINE',
    side: 'RIGHT',
    startSide: null,
    line: 5,
    startLine: null,
    originalLine: 5,
    originalStartLine: null,
    outdated: false,
    resolved: false,
    currentOn: HEAD,
    writtenOn: HEAD,
    comments: [comment()],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    ...overrides,
  };
}

const label = (head: string) => (head === FIRST ? 'r1' : head === HEAD ? 'r2' : undefined);

/** What a thread is on, as GitHub has it. */
const on = (thread: ThreadRow) => refOf(thread, label);

/** Where a thread is, as GitHub has it, beside a diff of the revision with head `beside`, if any. */
const whereOf = (thread: ThreadRow, beside?: string) => lineRefText(refOf(thread, label, beside));

/** Stands in for the background process's reading of a comment's opening as plain words. */
const plain = (markdown: string) =>
  markdown.replaceAll(/[*`_]/g, '').replaceAll(/\s+/g, ' ').trim();

/** The files in the order their threads came. */
const order = (paths: readonly string[]) => paths;

function options(overrides: Partial<ListOptions> = {}): ListOptions {
  return { filter: 'all', viewer: 'rozed-bot', order, on, excerpt: plain, ...overrides };
}

describe('the filter', () => {
  it('counts the unresolved threads, your pending ones among them, all of them and yours', () => {
    const rows = [
      row('open'),
      row('resolved', { resolved: true }),
      row('pending', { comments: [comment({ author: 'rozed-bot', state: 'PENDING' })] }),
      row('replied', {
        resolved: true,
        comments: [comment(), comment({ id: 'C2', author: 'Rozed-Bot' })],
      }),
    ];
    expect(filterCounts(rows, 'rozed-bot')).toEqual({ unresolved: 2, all: 4, yours: 2 });
    // Nobody has no threads of their own.
    expect(filterCounts(rows, undefined)).toEqual({ unresolved: 2, all: 4, yours: 0 });
  });

  it('steps from unresolved to all to yours, and round', () => {
    expect(nextFilter('unresolved')).toBe('all');
    expect(nextFilter('all')).toBe('yours');
    expect(nextFilter('yours')).toBe('unresolved');
  });
});

describe('where a thread is, as GitHub has it', () => {
  it('names the line, or the lines of a range, and says which were removed', () => {
    expect(whereOf(row('a'))).toBe('Line 5');
    expect(whereOf(row('a', { side: 'LEFT', line: 30 }))).toBe('Line 30, removed');
    expect(whereOf(row('a', { startLine: 39, line: 41 }))).toBe('Lines 39–41');
    expect(whereOf(row('a', { startLine: 41, line: 41 }))).toBe('Line 41');
    expect(whereOf(row('a', { startSide: 'LEFT', startLine: 3, line: 5 }))).toBe(
      'Line 3, removed, to line 5',
    );
  });

  it('says a file’s own thread is on the file', () => {
    expect(whereOf(row('a', { subject: 'FILE', line: null }))).toBe('File');
  });

  it('names an outdated thread’s line where it was written, then that revision', () => {
    const outdated = row('a', { outdated: true, line: null, originalLine: 22, writtenOn: FIRST });
    expect(whereOf(outdated)).toBe('Line 22 · r1');
    expect(whereOf({ ...outdated, originalStartLine: 20 })).toBe('Lines 20–22 · r1');
    // A commit that's no revision Lo knows of.
    expect(whereOf({ ...outdated, writtenOn: 'c'.repeat(40) })).toBe('Line 22');
    // A line GitHub no longer gives: the revision alone.
    expect(whereOf({ ...outdated, originalLine: null })).toBe('r1');
  });

  it('names the revision its lines are on beside a diff of another', () => {
    const ranged = row('a', { startLine: 3 });
    expect([whereOf(ranged, HEAD), whereOf(ranged, FIRST)]).toEqual([
      'Lines 3–5',
      'Lines 3–5 · r2',
    ]);
    expect(whereOf(row('a', { subject: 'FILE', line: null }), FIRST)).toBe('File');
  });

  it('holds the side, lines and revision as data', () => {
    const outdated = row('a', {
      outdated: true,
      side: 'LEFT',
      line: null,
      originalStartLine: 20,
      originalLine: 22,
      writtenOn: FIRST,
    });
    expect(refOf(outdated, label)).toEqual({
      lines: { start: { side: 'LEFT', number: 20 }, end: { side: 'LEFT', number: 22 } },
      revision: 'r1',
    });
    expect(refOf(row('a', { subject: 'FILE', line: null }), label)).toEqual({ lines: null });
  });
});

describe('the groups', () => {
  it('are one for each file, in the files’ order', () => {
    const rows = [
      row('z', { path: 'z.ts' }),
      row('b', { path: 'src/b.ts' }),
      row('a', { path: 'src/a.ts' }),
      row('z too', { path: 'z.ts' }),
    ];
    const groups = threadGroups(rows, options({ order: (paths) => paths.toSorted() }));
    expect(groups.map((group) => group.label)).toEqual(['src/a.ts', 'src/b.ts', 'z.ts']);
    expect(groups.map((group) => group.rows.length)).toEqual([1, 1, 2]);
    expect(groups.every((group) => group.file === true)).toBe(true);
  });

  it('list a file’s own threads first, then by line, the old side first on one line', () => {
    const rows = [
      row('new 9', { line: 9, originalLine: 9 }),
      row('outdated 7', { outdated: true, line: null, originalLine: 7, writtenOn: FIRST }),
      row('file', { subject: 'FILE', line: null, originalLine: null }),
      row('old 9', { side: 'LEFT', line: 9, originalLine: 9 }),
      row('new 2', { line: 2, originalLine: 2 }),
    ];
    const [group] = threadGroups(rows, options());
    expect(group?.rows.map((each) => each.key)).toEqual([
      'file',
      'new 2',
      'outdated 7',
      'old 9',
      'new 9',
    ]);
  });

  it('say each thread’s lines, and go by them, as what lists it numbers them', () => {
    const rows = [row('first', { line: 4 }), row('second', { line: 9 })];
    const lines = { first: 12, second: 7 };
    const [group] = threadGroups(rows, {
      ...options(),
      on: ({ id }) => ({
        lines: { end: { side: 'RIGHT', number: id === 'first' ? lines.first : lines.second } },
      }),
    });
    expect(group?.rows.map(({ key, where }) => [key, where])).toEqual([
      ['second', 'Line 7'],
      ['first', 'Line 12'],
    ]);
  });

  it('list only what the filter lists', () => {
    const rows = [
      row('open'),
      row('resolved', { resolved: true }),
      row('mine', { resolved: true, comments: [comment({ author: 'rozed-bot' })] }),
    ];
    const keys = (filter: ListOptions['filter'], viewer: string | undefined) =>
      rowKeys(threadGroups(rows, options({ filter, viewer })));
    expect(keys('unresolved', 'rozed-bot')).toEqual(['open']);
    expect(keys('all', 'rozed-bot')).toEqual(['open', 'resolved', 'mine']);
    expect(keys('yours', 'rozed-bot')).toEqual(['mine']);
    expect(keys('yours', undefined)).toEqual([]);
  });

  it('list the thread that stays in its place, whatever the filter says, as it is now', () => {
    const rows = [
      row('two', { line: 2, originalLine: 2 }),
      row('five', { resolved: true }),
      row('nine', { line: 9, originalLine: 9, resolved: true }),
      row('ten', { line: 10, originalLine: 10 }),
    ];
    const [group] = threadGroups(rows, options({ filter: 'unresolved', stays: 'five' }));
    expect(group?.rows.map((each) => [each.key, each.resolved])).toEqual([
      ['two', false],
      ['five', true],
      ['ten', false],
    ]);
    // Gone from the threads, it's not listed.
    const gone = threadGroups(rows, options({ filter: 'unresolved', stays: 'deleted' }));
    expect(rowKeys(gone)).toEqual(['two', 'ten']);
  });

  it('give each row who started the thread, its replies, its state and its opening', () => {
    const rows = threadGroups(
      [
        row('a', {
          resolved: true,
          outdated: true,
          line: null,
          originalLine: 22,
          writtenOn: FIRST,
          comments: [
            comment({ body: '**Fixture C:**\n  Is   `doubling`\nenough?' }),
            comment({ id: 'C2' }),
            comment({ id: 'C3' }),
          ],
        }),
        row('b', { comments: [comment({ author: null, authorType: null, state: 'PENDING' })] }),
        row('c', { comments: [comment({ author: 'renovate', authorType: 'Bot' })] }),
      ],
      options(),
    ).flatMap((group) => group.rows);
    const listed = (key: string) => rows.find((each) => each.key === key);
    expect(listed('a')).toEqual({
      key: 'a',
      author: 'mira-chen',
      image: expect.stringContaining('mira-chen'),
      where: 'Line 22 · r1',
      replies: 2,
      resolved: true,
      pending: false,
      outdated: true,
      excerpt: 'Fixture C: Is doubling enough?',
    });
    // A row shows the opening it's given for the first comment, never the comment's Markdown, and
    // none while that's still being read.
    const unread = threadGroups([row('a', { comments: [comment({ body: '**Bold**' })] })], {
      ...options(),
      excerpt: () => '',
    }).flatMap((group) => group.rows);
    expect(unread.map((each) => each.excerpt)).toEqual(['']);
    // A deleted account is GitHub's ghost, with no avatar; a pending thread says so.
    expect(listed('b')).toMatchObject({ author: 'ghost', image: undefined, pending: true });
    // A bot's is its app's picture, which main finds.
    expect(listed('c')).toMatchObject({
      author: 'renovate',
      image: 'lo-image://bot/renovate?s=40',
    });
  });
});

describe('a comment to be deleted from its thread’s row', () => {
  const theirs = comment();
  const yours = comment({ id: 'C2', author: 'rozed-bot' });

  it.each<[string, Partial<ThreadRow>, string]>([
    ['C2', { comments: [theirs, yours] }, 'It’s your reply in mira-chen’s thread on a.ts, line 5.'],
    [
      'C2',
      { comments: [{ ...theirs, author: null }, yours], subject: 'FILE' },
      'It’s your reply in ghost’s thread on a.ts.',
    ],
    [
      'C3',
      { comments: [yours, { ...yours, id: 'C3' }], side: 'LEFT' },
      'It’s your reply in your own thread on a.ts, line 5, removed.',
    ],
    ['C2', { comments: [yours, theirs] }, 'It started the thread on a.ts, line 5.'],
  ])('%s is told by its thread, and where that is', (id, changes, said) => {
    const thread = row('one', changes);
    expect(whichComment(thread, on(thread), id, 'Rozed-Bot')).toBe(said);
  });
});

describe('the keyboard', () => {
  const keys = ['a', 'b', 'c'];

  it('is on the row it was put on while that’s listed, and else on the first', () => {
    expect(focusedIn(keys, 'b')).toBe('b');
    expect(focusedIn(keys, 'gone')).toBe('a');
    expect(focusedIn(keys, undefined)).toBe('a');
    expect(focusedIn([], 'b')).toBeUndefined();
  });

  it('is on the nearest listed where the row it was on is gone', () => {
    expect(focusedIn(keys, 'gone', undefined, 'b')).toBe('b');
    expect(focusedIn(keys, 'gone', 'too', 'c', 'b')).toBe('c');
  });

  it('moves a row at a time, stopping at the ends', () => {
    expect(stepRow(keys, 'a', 1)).toBe('b');
    expect(stepRow(keys, 'c', 1)).toBe('c');
    expect(stepRow(keys, 'a', -1)).toBe('a');
    expect(stepRow(keys, 'gone', 1)).toBe('a');
  });
});
