// @vitest-environment jsdom
// The threads a review left comments in, as the timeline lists them under it: which of its words a
// line has, where it says the thread is, and what it says came of it.

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, onTestFinished } from 'vitest';

import { installBridge } from '../../../window/test/bridge.ts';
import { setViewsShown } from '../../tab/window/shared.ts';
import type { ThreadCommentRow, ThreadRow } from '../contract.ts';
import { refOf } from './marks.ts';
import { reviewLines, useReviewThreads } from './reviews.ts';
import { held, listed, placedIn } from './threads.ts';

beforeAll(() => {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});

const HEAD = 'h'.repeat(40);
const FIRST = 'f'.repeat(40);

function comment(id: string, overrides: Partial<ThreadCommentRow> = {}): ThreadCommentRow {
  return {
    id,
    author: 'mira-chen',
    authorType: 'User',
    body: `Words of ${id}`,
    state: 'SUBMITTED',
    createdAt: '2026-11-13T11:55:00Z',
    url: `https://github.com/rozed-dev/e2e/pull/94#discussion_${id}`,
    hidden: null,
    viewerCanUpdate: false,
    viewerCanDelete: false,
    review: 'R1',
    ...overrides,
  };
}

function thread(id: string, overrides: Partial<ThreadRow> = {}): ThreadRow {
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
    comments: [comment(id)],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    ...overrides,
  };
}

const OPTIONS = {
  order: (paths: readonly string[]) =>
    ['src/b.ts', 'src/a.ts', 'src/c.ts'].filter((path) => paths.includes(path)),
  on: (row: ThreadRow) =>
    refOf(row, (head) => (head === FIRST ? 'r1' : head === HEAD ? 'r2' : undefined)),
  excerpt: (markdown: string) => markdown,
};

it('has a line for each thread, in the files’ order, with what came of it', () => {
  const rows = [
    thread('low', { line: 9, startLine: 7 }),
    thread('high', {
      comments: [
        comment('high'),
        comment('reply', { author: null, review: 'R2' }),
        comment('mine', { author: 'rozed-bot', state: 'PENDING', review: 'R3' }),
      ],
    }),
    thread('own', { path: 'src/c.ts', comments: [comment('own'), comment('again')] }),
    thread('other', { path: 'src/b.ts', resolved: true }),
    thread('old', { line: null, currentOn: null, writtenOn: FIRST, outdated: true }),
  ];
  const lines = reviewLines(rows, OPTIONS);
  expect(lines.get('R1')?.map((line) => [line.thread, line.path, line.where])).toEqual([
    ['other', 'src/b.ts', 'line 5'],
    ['high', 'src/a.ts', 'line 5'],
    ['old', 'src/a.ts', 'line 5 · r1'],
    ['low', 'src/a.ts', 'lines 7–9'],
    ['own', 'src/c.ts', 'line 5'],
  ]);
  // How many of its comments each holds, whoever else replied there.
  expect(lines.get('R1')?.map((line) => line.own)).toEqual([1, 1, 1, 1, 2]);
  expect(lines.get('R1')?.[1]).toMatchObject({
    words: 'Words of high',
    replies: 2,
    last: 'rozed-bot',
    pending: 1,
    resolved: false,
    outdated: false,
  });
  expect(lines.get('R1')?.[0]).toMatchObject({ replies: 0, last: undefined, resolved: true });
  // A review that only replied has a line for the thread, with what it said there, and what came
  // after that.
  expect(lines.get('R2')).toMatchObject([
    {
      thread: 'high',
      words: 'Words of reply',
      url: expect.stringContaining('discussion_reply'),
      replies: 1,
      last: 'rozed-bot',
    },
  ]);
  expect(lines.get('R3')).toMatchObject([{ thread: 'high', replies: 0, last: undefined }]);
});

it('counts what came once someone else answered, not what its author went on to say', () => {
  const own = [comment('first'), comment('second')];
  const answered = [comment('answer', { author: 'ravi-k', review: 'R2' }), comment('third')];
  const lines = reviewLines(
    [
      thread('alone', { comments: own }),
      thread('answered', { line: 6, comments: [...own, ...answered] }),
    ],
    OPTIONS,
  );
  expect(lines.get('R1')).toMatchObject([
    { thread: 'alone', own: 2, replies: 0, last: undefined },
    { thread: 'answered', own: 3, replies: 2, last: 'mira-chen' },
  ]);
});

it('orders each review’s files by themselves, so another’s threads move none of its lines', () => {
  const given: (readonly string[])[] = [];
  const order = (paths: readonly string[]) => {
    given.push(paths);
    return OPTIONS.order(paths);
  };
  const rows = [
    thread('one'),
    thread('two', { path: 'src/c.ts', comments: [comment('two', { review: 'R2' })] }),
    thread('three', { path: 'src/b.ts', line: 9 }),
    thread('four', { line: 9 }),
  ];
  const lines = reviewLines(rows, { ...OPTIONS, order });
  expect(given).toEqual([['src/a.ts', 'src/b.ts'], ['src/c.ts']]);
  expect(lines.get('R1')?.map((line) => line.thread)).toEqual(['three', 'one', 'four']);
});

/** Where each thread of review R1's is, as the timeline of view `view` says it. */
function Where({ view }: { view: string }) {
  const lines = useReviewThreads(view).lines.get('R1') ?? [];
  return lines.map(({ thread: id, where }) => `${id} ${where}`).join(', ');
}

it('says a thread’s lines as the diff beside it numbers them, and as GitHub does without one', () => {
  installBridge({ 'revisions.list': () => undefined });
  const moved = { writtenOn: FIRST, currentOn: HEAD };
  listed.set('view', {
    id: 'view',
    status: 'ready',
    threads: [
      thread('one', { ...moved, line: 4, originalLine: 9 }),
      thread('many', { ...moved, startLine: 6, line: 7, originalStartLine: 2, originalLine: 3 }),
    ],
    missing: 0,
    compared: null,
    problem: null,
  });
  const files = [{ id: 'd0', key: 'src/a.ts', path: 'src/a.ts', old: 'src/a.ts', since: false }];
  held.set('view', { threads: listed.get('view') });
  placedIn('view', { at: FIRST, comparison: null, compareFrom: null, start: null, files });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  setViewsShown('view', ['timeline.view']);
  act(() => root.render(createElement(Where, { view: 'view' })));
  expect(host.textContent).toBe('one line 4, many lines 6–7');
  act(() => setViewsShown('view', ['timeline.view', 'diff.view']));
  expect(host.textContent).toBe('many lines 2–3, one line 9');
});
