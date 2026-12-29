// The changes the reader asked, laid over main's threads and pending review: each shows as done
// while it's under way, on its own thread alone, and once however main counts it.

import { describe, expect, it } from 'vitest';

import type { ReviewView, ThreadCommentRow, ThreadRow } from '../contract.ts';
import { type Act, changedWith, isBack, reviewWithout } from './asked.ts';

function comment(id: string, state: ThreadCommentRow['state'] = 'SUBMITTED'): ThreadCommentRow {
  return {
    id,
    author: 'rozed-bot',
    authorType: 'User',
    body: `Said in ${id}.`,
    state,
    createdAt: '2026-11-13T11:55:00Z',
    url: `https://github.com/rozed-dev/e2e/pull/94#${id}`,
    hidden: null,
    viewerCanUpdate: true,
    viewerCanDelete: true,
    review: null,
  };
}

function thread(id: string, ...comments: ThreadCommentRow[]): ThreadRow {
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
    comments,
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
  };
}

/** The change `change` of thread `T1`, or of its comment `on`. */
function asked(change: Act['change'], on: string | null = null, more: Partial<Act> = {}): Act {
  return { thread: 'T1', comment: on, change, stands: 'sending', since: 0, ...more };
}

/** `acts`, by what each is of. */
function by(...acts: Act[]): ReadonlyMap<string, Act> {
  return new Map(acts.map((act) => [act.thread ?? act.comment ?? '', act]));
}

/** The reader's pending review, counting `comments`. */
function pending(comments: number): ReviewView {
  return { id: 'v0', review: { kind: 'pending', id: 'R1', commit: null, comments } };
}

describe('threads with the changes asked of them', () => {
  const rows = [thread('T1', comment('C1'), comment('C2')), thread('T2', comment('C3'))];

  it('are resolved, and the reader’s to unresolve, or have a comment less, the rest as they are', () => {
    const [resolved, other] = changedWith(rows, by(asked('resolve')));
    expect(resolved).toEqual({
      ...rows[0],
      resolved: true,
      viewerCanResolve: false,
      viewerCanUnresolve: true,
    });
    expect(other).toBe(rows[1]);
    const [left] = changedWith(rows, by(asked('delete', 'C2')));
    expect(left?.comments.map(({ id }) => id)).toEqual(['C1']);
  });

  it('have one no more once its only comment is deleted', () => {
    const [, second] = rows;
    const gone = asked('delete', 'C3', { thread: 'T2' });
    expect(changedWith(rows, by(gone))).toEqual([rows[0]]);
    expect(changedWith([second!], by(gone))).toEqual([]);
  });

  it('are what main sent where nothing is under way, or they show it done already', () => {
    expect(changedWith(rows, by())).toBe(rows);
    expect(changedWith(rows, by(asked('resolve', null, { stands: 'notDone' })))).toBe(rows);
    expect(changedWith(rows, by(asked('unresolve')))).toBe(rows);
    expect(changedWith(rows, by(asked('delete', 'C9')))).toBe(rows);
  });
});

it('a comment whose delete Lo still looks for is there once a look found it, but goes with no review', () => {
  const rows = [thread('T1', comment('C1'), comment('C2'))];
  const looked = asked('delete', 'C2', { stands: 'checking' });
  const ids = (act: Act, goes = false) =>
    changedWith(rows, by(act), goes).flatMap(({ comments }) => comments.map(({ id }) => id));
  expect(ids(looked)).toEqual(['C1']);
  const back = { ...looked, back: true };
  expect([ids(back), ids(back, true)]).toEqual([['C1', 'C2'], ['C1']]);
  expect(isBack(back)).toBe(true);
  // Not once that's known, either way, nor once it's asked again.
  for (const over of [{ done: true }, { stands: 'notDone' }, { stands: 'sending' }] as const) {
    expect(isBack({ ...back, ...over })).toBe(false);
  }
  expect(ids({ ...back, done: true })).toEqual(['C1']);
});

describe('a pending review with a comment of it deleted', () => {
  const rows = [thread('T1', comment('C1', 'PENDING'), comment('C2', 'PENDING'))];

  it('counts it no more, and once, whichever of the threads and the review main sends first', () => {
    const [asOf, later] = [pending(2), pending(1)];
    const acts = by(asked('delete', 'C2', { countedIn: asOf }));
    const count = (view: ReviewView, from: ThreadRow[]) => {
      const { review } = reviewWithout(view, view, acts, from);
      return review.kind === 'pending' ? review.comments : 0;
    };
    const without = [thread('T1', comment('C1', 'PENDING'))];
    expect(count(asOf, rows)).toBe(1);
    // Nor while it's back on its card, for Lo to look whether GitHub deleted it.
    const back = by(asked('delete', 'C2', { stands: 'checking', back: true }));
    expect(reviewWithout(asOf, asOf, back, rows).review).toMatchObject({ comments: 1 });
    // The threads without it, the review yet to come, and then both.
    expect(count(asOf, without)).toBe(1);
    expect(count(later, without)).toBe(1);
  });

  it('goes with its last comment, and a submitted comment is none of it', () => {
    const last = pending(1);
    const only = [thread('T1', comment('C1', 'PENDING'))];
    expect(reviewWithout(last, last, by(asked('delete', 'C1')), only).review).toEqual({
      kind: 'none',
    });
    const submitted = [thread('T1', comment('C1'))];
    expect(reviewWithout(last, last, by(asked('delete', 'C1')), submitted)).toBe(last);
  });
});
