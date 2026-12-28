// A review's threads under its card: as many lines before the threads are read as after, none for a
// review that came since they were, which show of a review of many, and what the line that opens to
// the rest says of them.

import { describe, expect, it } from 'vitest';

import type { ReviewLine, ReviewThreads } from '../../comments/window/shared.ts';
import { type Front, lineKey, SHOWN, withThreads } from './reviews.ts';
import { keepSame, type Row, rowFor, rowNamed } from './rows.ts';

const NOTHING: ReadonlySet<string> = new Set();

/** The review `R1`, which left `comments` comments in threads. */
function review(comments: number): Row {
  return {
    kind: 'review',
    key: 'c1',
    id: 'R1',
    author: { login: 'mira-chen', type: 'User' },
    at: '2026-11-06T12:00:00Z',
    edited: undefined,
    verdict: 'commented',
    dismissed: false,
    revision: undefined,
    body: '',
    url: 'https://github.com/rozed-dev/e2e/pull/94#pullrequestreview-1',
    hidden: false,
    comments,
  };
}

function line(thread: string, resolved = false): ReviewLine {
  return {
    thread,
    comment: `${thread}.1`,
    path: 'src/a.ts',
    where: 'line 5',
    words: `Words of ${thread}`,
    url: `https://github.com/rozed-dev/e2e/pull/94#${thread}`,
    replies: 0,
    last: undefined,
    own: 1,
    pending: 0,
    resolved,
    outdated: false,
  };
}

/** What's read of `lines`, `R1`'s. */
function read(lines: ReviewLine[], status: ReviewThreads['status'] = 'ready'): ReviewThreads {
  return {
    status,
    lines: new Map(lines.length > 0 ? [['R1', lines]] : []),
    replies: new Map(),
    ordered: true,
  };
}

/**
 * What each of `rows` is: a thread by its ID, a line that waits as "…", the fold by its words, and what
 * couldn't be read by how many.
 */
function said(rows: readonly Row[]): string[] {
  return rows.map((row) => {
    if (row.kind === 'thread') return row.line?.thread ?? '…';
    if (row.kind === 'unread') return `${row.count} unread`;
    if (row.kind !== 'moreThreads') return row.kind;
    return `${row.open ? 'v' : '>'} ${row.count} more, ${row.unresolved ?? '?'} unresolved`;
  });
}

/** `count` threads, `t1` on, those `resolved` names resolved. */
function many(count: number, resolved: readonly number[] = []): ReviewLine[] {
  return Array.from({ length: count }, (_, at) => line(`t${at + 1}`, resolved.includes(at + 1)));
}

/** What's under a review of `comments` comments with `lines`, where GitHub left some out. */
function partly(comments: number, lines: ReviewLine[]): string[] {
  return said(withThreads([review(comments)], read(lines, 'partly'), new Map(), NOTHING));
}

/** What each line under a review of nine comments with `threads` opens on GitHub. */
function pages(threads: ReviewThreads): (string | undefined)[] {
  return withThreads([review(9)], threads, new Map(), NOTHING)
    .slice(1)
    .map((row) => ('url' in row ? row.url : undefined));
}

describe('the lines under a review', () => {
  it('hold their room from the first frame, and the keyboard’s place as they fill', () => {
    const waiting = withThreads([review(2)], read([], 'reading'), new Map(), NOTHING);
    expect(said(waiting)).toEqual(['review', '…', '…']);
    const filled = withThreads([review(2)], read(many(2)), new Map(), NOTHING);
    expect(said(filled)).toEqual(['review', 't1', 't2']);
    expect(rowNamed(filled, waiting[2]!.key)).toBe(filled[2]);
    // As after a restart, on a line whose thread isn't read yet.
    expect(rowFor(waiting, filled[2]!.key)).toBe(waiting[0]);
    expect(rowFor(filled, filled[2]!.key)).toBe(filled[2]);
    expect(rowFor(filled, 'gone')).toBeUndefined();
    // One with none has none.
    expect(said(withThreads([review(0)], read([], 'reading'), new Map(), NOTHING))).toEqual([
      'review',
    ]);
  });

  it('are none for a review that came since the threads were read, which says how many it left', () => {
    const row = review(3);
    expect(withThreads([row], read([]), new Map(), NOTHING)).toEqual([row]);
  });

  it('are none when the threads can’t be read, which the review says once', () => {
    const failed = withThreads([review(3)], read([], 'failed'), new Map(), NOTHING);
    expect(failed).toMatchObject([{ kind: 'review', threads: 'unread' }]);
    // GitHub left some comments out, and this review's are among them, or not.
    expect(withThreads([review(3)], read([], 'partly'), new Map(), NOTHING)).toMatchObject([
      { kind: 'review', threads: 'unread' },
    ]);
  });

  it('end with how many of its comments GitHub left out, two in one thread both counted', () => {
    expect(partly(4, many(2))).toEqual(['review', 't1', 't2', '2 unread']);
    expect(partly(3, [line('t1'), { ...line('t2'), own: 2 }])).toEqual(['review', 't1', 't2']);
    expect(partly(9, many(8)).slice(-2)).toEqual(['> 2 more, 2 unresolved', '1 unread']);
    // With nothing left out, a count that's off is only older or newer than the threads.
    expect(said(withThreads([review(3)], read(many(2)), new Map(), NOTHING))).toEqual([
      'review',
      't1',
      't2',
    ]);
  });

  it('are the first unresolved ones of a review of many, then one that opens to the rest', () => {
    const own = many(10, [1, 2, 9]);
    const front: Front = new Map();
    expect(said(withThreads([review(10)], read([], 'reading'), front, NOTHING))).toEqual([
      'review',
      ...Array.from({ length: SHOWN }, () => '…'),
      '> 4 more, ? unresolved',
    ]);
    const closed = withThreads([review(10)], read(own), front, NOTHING);
    expect(said(closed)).toEqual([
      'review',
      't3',
      't4',
      't5',
      't6',
      't7',
      't8',
      '> 4 more, 1 unresolved',
    ]);
    // Closed, it stands for those behind it, so a place at one of them is at it.
    expect(rowNamed(closed, lineKey('c1', 't9'))).toBe(closed.at(-1));
    // Opened, those that showed stay where they were, and the rest come under the line pressed.
    const open = withThreads([review(10)], read(own), front, new Set([closed.at(-1)!.key]));
    expect(said(open)).toEqual([
      ...said(closed).slice(0, -1),
      'v 4 more, 1 unresolved',
      't1',
      't2',
      't9',
      't10',
    ]);
  });

  it('open what the review said there on GitHub, or the review, for one that stands for others', () => {
    const own = 'https://github.com/rozed-dev/e2e/pull/94#pullrequestreview-1';
    expect(pages(read(many(8), 'partly'))).toEqual([
      ...many(SHOWN).map(({ url }) => url),
      own,
      own,
    ]);
    expect(pages(read([], 'reading'))).toEqual(Array.from({ length: SHOWN + 1 }, () => own));
  });

  it('are the same rows as before, but for those that say something else', () => {
    const [rows, front] = [[review(8)], new Map()];
    const lined = (...resolved: number[]) =>
      withThreads(rows, read(many(8, resolved)), front, NOTHING);
    const drawn = lined();
    expect(keepSame(drawn, lined())).toBe(drawn);
    const next = keepSame(drawn, lined(2, 8));
    // The second's line, and the last, which says how many of those behind it are unresolved.
    expect(next.flatMap((row, at) => (row === drawn[at] ? [] : [at]))).toEqual([2, 7]);
    expect(said(next).at(-1)).toBe('> 2 more, 1 unresolved');
  });

  it('stay where they are as one is resolved', () => {
    const front: Front = new Map();
    const before = withThreads([review(8)], read(many(8)), front, NOTHING);
    const after = withThreads([review(8)], read(many(8, [2])), front, NOTHING);
    expect(said(after)).toEqual(said(before));
    // One deleted makes room for the next.
    const fewer = withThreads([review(7)], read(many(8, [2]).slice(1)), front, NOTHING);
    expect(said(fewer)).toEqual([
      'review',
      't2',
      't3',
      't4',
      't5',
      't6',
      't7',
      '> 1 more, 1 unresolved',
    ]);
  });
});
