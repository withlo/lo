// What goes with a review submitted now: the reader's pending comments but those they deleted, which of
// them Lo looks for, and what's left out.

import { expect, test } from 'vitest';

import {
  sentId,
  type DraftPlaceRow,
  type ThreadCommentRow,
  type ThreadRow,
  type Unsettled,
} from '../contract.ts';
import type { Act } from './asked.ts';
import type { Going } from './outbox.ts';
import { goesNow } from './reviewing.ts';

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
function checked(rows: ThreadRow[], acts: Act[], sends: Going[]): [string, Unsettled][] {
  return [...goesNow(rows, by(...acts), sends, []).checked];
}

test('a review waits for the comments Lo looks for, and for its edits, of those in it alone', () => {
  const rows = [thread('T1'), thread('T2', 'SUBMITTED')];
  expect(checked(rows, [], [going('s1'), going('box', 'C_T1')])).toEqual([
    [sentId('s1'), 'comment'],
    ['C_T1', 'edit'],
  ]);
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
  const itsDelete = [['C_T1', 'delete']];
  expect(checked([], [gone], [])).toEqual(itsDelete);
  // Back on its card, it's as pending as that says.
  const back = { ...gone, back: true };
  const now = goesNow(rows, by(back), [], []);
  expect([...now.checked]).toEqual(itsDelete);
  expect(now.threads.map(({ id }) => id)).toEqual(['T2']);
  expect(checked(rows, [deleting('T2', { back: true })], [])).toEqual([]);
  // One an earlier Lo asked may have been, until it's back.
  expect(checked([], [deleting('T1', { earlier: true })], [])).toEqual(itsDelete);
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

test('what was missed is counted by what it is, an edit where its comment is in the review alone', () => {
  const missed = [
    { edit: undefined, unsure: false },
    { edit: undefined, unsure: true },
    { edit: undefined, unsure: true },
    { edit: 'C_T1', unsure: false },
    { edit: 'C_T2', unsure: false },
    { edit: 'C_T2', unsure: true },
    { edit: 'C_T3', unsure: true },
  ];
  const rows = [thread('T1'), thread('T2', 'SUBMITTED'), thread('T3')];
  const left = { unsent: 1, unconfirmed: 2, unsaved: 1, unsure: 1 };
  expect(goesNow(rows, by(), [], missed).left).toEqual(left);
});
