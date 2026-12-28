// What goes with a review submitted now: the reader's pending comments but those they deleted, which of
// them Lo looks for, and what's left out.

import { expect, test } from 'vitest';

import { sentId } from '../contract.ts';
import type { DraftPlaceRow, ThreadCommentRow, ThreadRow } from '../contract.ts';
import type { Act } from './asked.ts';
import type { Going } from './outbox.ts';
import { goesNow, type LeftOut } from './reviewing.ts';

const NONE: LeftOut = { unsent: 0, unconfirmed: 0 };

/** Thread `id`, of one comment of the reader's, `C_` and its ID, pending unless `state` says. */
function thread(id: string, state: ThreadCommentRow['state'] = 'PENDING'): ThreadRow {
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
    currentOn: null,
    writtenOn: null,
    comments: [
      {
        id: `C_${id}`,
        author: 'rozed-bot',
        authorType: 'User',
        body: '',
        state,
        createdAt: '2026-11-13T11:55:00Z',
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
  };
}

/** Send `send`, a pending reply or, of `comment`, an edit, looked for unless `more` says. */
function going(send: string, comment?: string, more: Partial<Going> = {}): Going {
  const place: DraftPlaceRow =
    comment === undefined
      ? { kind: 'reply', thread: 'T1' }
      : { kind: 'edit', thread: 'T1', comment };
  const pending = comment === undefined;
  const sent = { send, place, text: '', author: 'rozed-bot', on: null, at: 0 };
  return { ...sent, pending, state: 'checking', ...more };
}

/** The delete of the comment of thread `id`, looked for unless `more` says. */
function deleting(id: string, more: Partial<Act> = {}): Act {
  return {
    thread: id,
    comment: `C_${id}`,
    change: 'delete',
    stands: 'checking',
    since: 0,
    ...more,
  };
}

function by(...acts: Act[]): ReadonlyMap<string, Act> {
  return new Map(acts.map((act) => [act.thread ?? '', act]));
}

/** What a review of `rows` waits for. */
function checked(rows: ThreadRow[], acts: Act[], sends: Going[]): string[] {
  return [...goesNow(rows, by(...acts), sends, NONE).checked];
}

test('a review waits for the comments Lo looks for, and for its edits, of those in it alone', () => {
  const rows = [thread('T1'), thread('T2', 'SUBMITTED')];
  expect(checked(rows, [], [going('s1'), going('box', 'C_T1')])).toEqual([sentId('s1'), 'C_T1']);
  const others = [
    going('s1', undefined, { state: 'sending' }),
    going('s2', undefined, { pending: false }),
    going('box', 'C_T2'),
  ];
  expect(checked(rows, [], others)).toEqual([]);
});

test('a review waits for a delete Lo looks for of a comment that was in it, which goes with none', () => {
  const rows = [thread('T1'), thread('T2', 'SUBMITTED')];
  const review = {
    id: 'v0',
    review: { kind: 'pending', id: 'R1', commit: null, comments: 1 },
  } as const;
  const gone = deleting('T1', { countedIn: review });
  expect(checked([], [gone], [])).toEqual(['C_T1']);
  // Back on its card, it's as pending as that says.
  const back = { ...gone, back: true };
  const now = goesNow(rows, by(back), [], NONE);
  expect([...now.checked]).toEqual(['C_T1']);
  expect(now.threads.map(({ id }) => id)).toEqual(['T2']);
  expect(checked(rows, [deleting('T2', { back: true })], [])).toEqual([]);
  // One an earlier Lo asked may have been, until it's back.
  expect(checked([], [deleting('T1', { earlier: true })], [])).toEqual(['C_T1']);
  expect(checked([], [deleting('T1')], [])).toEqual([]);
});

test('nothing waits for a delete that’s on its way, or known, nor for a resolve', () => {
  const rows = [thread('T1')];
  const over = [
    { stands: 'sending' },
    { stands: 'unknown' },
    { done: true },
    { change: 'resolve' },
  ];
  for (const more of over) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each is a change's.
    const act = deleting('T1', { earlier: true, ...more } as Partial<Act>);
    expect(checked(rows, [act], [])).toEqual([]);
  }
});

test('what’s left out is said as it’s counted', () => {
  const left = { unsent: 1, unconfirmed: 2 };
  expect(goesNow([thread('T1')], by(), [], left).left).toBe(left);
});
