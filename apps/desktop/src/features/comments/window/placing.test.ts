import { lineRefText, Screen } from '@lo/review';
import { expect, test } from 'vitest';

import type { DrawnDiff, ThreadedFile } from '../../diff/window/shared.ts';
import type { ThreadRow } from '../contract.ts';
import { sentId } from './outbox.ts';
import { placeThreads, screenOf, versionOf } from './placing.ts';

const HEAD = 'h'.repeat(40);
const OLDER = 'o'.repeat(40);

/** A thread on `a.ts`'s line 5, on the head's side, written on the head, with one comment. */
function row(overrides: Partial<ThreadRow> = {}): ThreadRow {
  return {
    id: 'T1',
    path: 'a.ts',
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
    comments: [
      {
        id: 'C1',
        author: 'rozed-bot',
        authorType: 'User',
        body: 'Fixture C: a comment.',
        state: 'SUBMITTED',
        createdAt: '2026-11-13T12:00:00Z',
        url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
        hidden: null,
        viewerCanUpdate: true,
        viewerCanDelete: true,
        review: null,
      },
    ],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    ...overrides,
  };
}

function file(overrides: Partial<ThreadedFile> = {}): ThreadedFile {
  return { id: 'd0', key: 'a.ts', path: 'a.ts', old: 'a.ts', since: false, ...overrides };
}

/** The whole pull request's diff at the head, of `files`. */
function drawn(files: ThreadedFile[], overrides: Partial<DrawnDiff> = {}): DrawnDiff {
  return { at: HEAD, comparison: null, compareFrom: null, start: null, files, ...overrides };
}

test('a thread goes under its line, open while unresolved, and its file counts it', () => {
  const placed = placeThreads(
    [row(), row({ id: 'T2', side: 'LEFT', line: 3, originalLine: 3, resolved: true })],
    drawn([file()]),
    null,
  );
  expect(placed.threads).toEqual([
    {
      id: 'T1',
      at: { file: 'd0', side: 'new', line: 5 },
      open: true,
      version: expect.any(Number),
      mark: expect.any(Object),
    },
    {
      id: 'T2',
      at: { file: 'd0', side: 'old', line: 3 },
      open: false,
      version: expect.any(Number),
      mark: expect.any(Object),
    },
  ]);
  expect(placed.counts.get('d0')).toEqual({ threads: 2, unresolved: 1, comments: 2 });
  expect(placed.byKey.get('a.ts')).toEqual({ total: 2, unresolved: 1 });
});

/** The ids `rows` are placed by, each with the one it was drawn under before. */
function idsPlaced(rows: ThreadRow[]) {
  return placeThreads(rows, drawn([file()]), null).threads.map(({ id, was }) => [id, was]);
}

test('a thread one of yours started says the ID it was drawn under until GitHub gave it its own', () => {
  const [first] = row().comments;
  const mine = { ...first!, id: sentId('s1'), sent: 's1' };
  const going = row({ id: sentId('s1'), comments: [mine] });
  expect(idsPlaced([row(), going])).toEqual([
    ['T1', undefined],
    [sentId('s1'), undefined],
  ]);
  const made = row({ id: 'T9', comments: [{ ...mine, id: 'C9' }] });
  expect(idsPlaced([row(), made])).toEqual([
    ['T1', undefined],
    ['T9', sentId('s1')],
  ]);
});

test('a file’s thread goes under its header; an outdated one, and one on no file shown, are left out', () => {
  const placed = placeThreads(
    [
      row({ id: 'F', subject: 'FILE', line: null, originalLine: null }),
      row({ id: 'O', outdated: true, currentOn: null, writtenOn: OLDER }),
      row({ id: 'X', path: 'gone.ts' }),
    ],
    drawn([file()]),
    null,
  );
  expect(placed.threads).toEqual([
    {
      id: 'F',
      at: { file: 'd0' },
      open: true,
      version: expect.any(Number),
      mark: { resolved: false, outdated: false, words: { lines: 'file', line: 'file' } },
    },
  ]);
  expect(placed.counts.get('d0')).toEqual({ threads: 1, unresolved: 1, comments: 1 });
});

test('a thread under a renamed file’s old line shows in its older column', () => {
  // As GitHub gives one on rozed-dev/e2e#95, which renames docs/usage.md to docs/guide.md: by the
  // file's new path, on the base's side.
  const renamed = file({ key: 'docs/guide.md', path: 'docs/guide.md', old: 'docs/usage.md' });
  const placed = placeThreads(
    [row({ path: 'docs/guide.md', side: 'LEFT', line: 5, originalLine: 5 })],
    drawn([renamed]),
    null,
  );
  expect(placed.threads.map(({ at }) => at)).toEqual([{ file: 'd0', side: 'old', line: 5 }]);
  expect(placed.byKey.get('docs/guide.md')).toEqual({ total: 1, unresolved: 1 });
});

test('a file shown from a revision of its own has none in its older column', () => {
  const placed = placeThreads(
    [row(), row({ id: 'T2', side: 'LEFT', line: 3, originalLine: 3 })],
    drawn([file({ since: true })]),
    null,
  );
  expect(placed.threads.map(({ id }) => id)).toEqual(['T1']);
});

test('between two revisions, a thread written on the older shows in its column', () => {
  const written = row({ outdated: true, currentOn: null, writtenOn: OLDER, line: null });
  const comparing = { comparison: 'r1..r2' };
  const between = placeThreads([written], drawn([file()], comparing), {
    key: 'r1..r2',
    from: OLDER,
    replayed: false,
  });
  expect(between.threads.map(({ at }) => at)).toEqual([{ file: 'd0', side: 'old', line: 5 }]);
  // Replayed onto another base, or before main said what it compares, its lines are no commit's.
  for (const compared of [{ key: 'r1..r2', from: OLDER, replayed: true }, null]) {
    expect(placeThreads([written], drawn([file()], comparing), compared).threads).toEqual([]);
  }
});

test('the left column shows the base, a revision, or no commit at all', () => {
  expect(screenOf(drawn([]), null)).toEqual(Screen.full(HEAD));
  expect(screenOf(drawn([], { compareFrom: OLDER }), null)).toEqual(Screen.replayed(OLDER, HEAD));
  const comparing = drawn([], { comparison: 'r1..r2' });
  expect(screenOf(comparing, { key: 'r1..r2', from: OLDER, replayed: false })).toEqual(
    Screen.between(OLDER, HEAD),
  );
  expect(screenOf(comparing, { key: 'r0..r2', from: OLDER, replayed: false }).left.kind).not.toBe(
    'revision',
  );
  // A revision compared from the base is its whole diff, the base's lines on the left.
  expect(screenOf(comparing, { key: 'r1..r2', from: null, replayed: false })).toEqual(
    Screen.full(HEAD),
  );
});

test('an outdated thread shows where it was written in that revision’s whole diff', () => {
  const outdated = row({
    outdated: true,
    side: 'LEFT',
    line: null,
    originalLine: 9,
    currentOn: OLDER,
    writtenOn: OLDER,
  });
  // The whole pull request at the head leaves it to the panel.
  expect(placeThreads([outdated], drawn([file()]), null).threads).toEqual([]);
  const written = drawn([file()], { at: OLDER, comparison: 'base..r1' });
  const placed = placeThreads([outdated], written, {
    key: 'base..r1',
    from: null,
    replayed: false,
  });
  expect(placed.threads.map(({ at }) => at)).toEqual([{ file: 'd0', side: 'old', line: 9 }]);
});

test('a thread’s mark says its state, where its range starts, and its lines', () => {
  const [ranged, removed, pending, some] = placeThreads(
    [
      row({ startLine: 2, startSide: 'RIGHT', originalStartLine: 2, resolved: true }),
      row({ id: 'T2', side: 'LEFT', line: 3, originalLine: 3 }),
      row({
        id: 'T3',
        line: 8,
        originalLine: 8,
        comments: [{ ...row().comments[0]!, state: 'PENDING' }],
      }),
      row({
        id: 'T4',
        line: 9,
        originalLine: 9,
        comments: [row().comments[0]!, { ...row().comments[0]!, id: 'C2', state: 'PENDING' }],
      }),
    ],
    drawn([file()]),
    null,
  ).threads.map(({ mark }) => mark);
  expect(ranged).toEqual({
    resolved: true,
    outdated: false,
    from: { side: 'new', line: 2 },
    words: { lines: 'lines 2–5', line: 'line 5' },
  });
  expect(removed).toMatchObject({ from: undefined, words: { lines: 'line 3, removed' } });
  expect(pending).toMatchObject({ resolved: false, pending: 'all' });
  expect(some).toMatchObject({ pending: 'some' });
});

test('an outdated thread’s mark names the revision it was written on', () => {
  const outdated = row({
    outdated: true,
    line: null,
    originalLine: 9,
    originalStartLine: 7,
    startSide: 'RIGHT',
    currentOn: OLDER,
    writtenOn: OLDER,
  });
  const written = drawn([file()], { at: OLDER, comparison: 'base..r1' });
  const [placed] = placeThreads(
    [outdated],
    written,
    { key: 'base..r1', from: null, replayed: false },
    (head) => (head === OLDER ? 'r1' : undefined),
  ).threads;
  expect(placed?.mark).toEqual({
    resolved: false,
    outdated: true,
    from: { side: 'new', line: 7 },
    words: { lines: 'lines 7–9 · r1', line: 'line 9 · r1' },
  });
});

/** What `rows` are on in a diff at `at`, as its marks say it, and what names them elsewhere. */
function saidIn(rows: ThreadRow[], at: string, from?: string): Record<string, string> {
  const comparison = from === undefined ? null : `${from}..${at}`;
  const { threads, refs } = placeThreads(
    rows,
    drawn([file()], { at, comparison }),
    comparison === null || from === undefined ? null : { key: comparison, from, replayed: false },
    (head) => (head === HEAD ? 'r4' : head === OLDER ? 'r3' : undefined),
  );
  const said = threads.map(({ id, mark }) => [id, mark?.words.lines ?? '']);
  // What names a thread away from its lines says the same.
  expect([...refs].map(([id, ref]) => [id, lineRefText(ref, true)])).toEqual(said);
  return Object.fromEntries(said);
}

test('a thread’s lines are said as the diff on screen numbers them, not where a newer push has them', () => {
  // Written on r3, and moved down by r4, which waits to be loaded.
  const moved = { writtenOn: OLDER, currentOn: HEAD };
  const rows = [
    row({ ...moved, id: 'one', line: 4, originalLine: 2 }),
    row({ ...moved, id: 'many', line: 9, startLine: 7, originalLine: 5, originalStartLine: 3 }),
    row({ ...moved, id: 'removed', side: 'LEFT', line: 31, originalLine: 30 }),
    row({
      ...moved,
      id: 'both',
      startSide: 'LEFT',
      line: 14,
      startLine: 13,
      originalLine: 12,
      originalStartLine: 11,
    }),
  ];
  expect(saidIn(rows, OLDER)).toEqual({
    one: 'line 2',
    many: 'lines 3–5',
    removed: 'line 30, removed',
    both: 'line 11, removed, to line 12',
  });
  expect(saidIn(rows, HEAD)).toEqual({
    one: 'line 4',
    many: 'lines 7–9',
    removed: 'line 31, removed',
    both: 'line 13, removed, to line 14',
  });
});

test('between two revisions, a thread on the older one’s lines says that revision’s, and one on the newer’s its own', () => {
  const older = 'a'.repeat(40);
  const rows = [
    // Written on r3, and on none of r2's or r4's lines that GitHub says.
    row({ id: 'was', writtenOn: OLDER, currentOn: older, line: 40, originalLine: 2 }),
    row({ id: 'now', writtenOn: OLDER, line: 4, originalLine: 2 }),
    // Its first line is on the base, which no column shows.
    row({ id: 'both', startSide: 'LEFT', startLine: 3, originalStartLine: 3 }),
  ];
  expect(saidIn(rows, HEAD, OLDER)).toEqual({ was: 'line 2 · r3', now: 'line 4', both: 'line 5' });
});

test('a thread is drawn again once another diff numbers its lines otherwise', () => {
  const thread = row({ writtenOn: OLDER, startLine: 2, line: 5, originalLine: 5 });
  const at = (head: string) => placeThreads([thread], drawn([file()], { at: head }), null).threads;
  const [[was], [now]] = [at(OLDER), at(HEAD)];
  // Under one line, though on others.
  expect([was?.at, was?.mark?.words.lines]).toEqual([now?.at, 'line 5']);
  expect(now?.mark?.words.lines).toBe('lines 2–5');
  expect(now?.version).not.toBe(was?.version);
});

test('a thread’s version changes with what it shows', () => {
  expect(versionOf('one')).toBe(versionOf('one'));
  expect(versionOf('one')).not.toBe(versionOf('two'));
});
