// What a view's threads panel lists: main's threads once their openings are read, so a row is never
// drawn without its words and never moves as they come.

import { lineRefText } from '@lo/review';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Revisions from '../../revisions/window/shared.ts';
import { setViewsShown } from '../../tab/window/shared.ts';
import type {
  ReviewView,
  ThreadCommentRow,
  ThreadRow,
  ThreadsSent,
  ThreadsView,
} from '../contract.ts';
import { type Act, acting } from './asked.ts';
import { excerptOf } from './excerpts.ts';
import { type Going, SENT_KEPT, sentId } from './outbox.ts';
import {
  catchUp,
  drawThreadsWith,
  hearThreads,
  held,
  layActs,
  layComment,
  layPosting,
  liftComment,
  liftComments,
  listed,
  onReview,
  pendingOf,
  placedIn,
  refsIn,
  takeReview,
  takeThreads,
  threadOfReview,
  threadOn,
  whenThreadsCome,
} from './threads.ts';

/** The head each view has on screen, by its id. */
const heads = vi.hoisted(() => new Map<string, string>());
/** The heads of the pull request's revisions, from r1 on. */
const revised = vi.hoisted(() => [] as string[]);
vi.mock('../../revisions/window/shared.ts', async (original) => ({
  ...(await original<typeof Revisions>()),
  headOnScreen: (tab: string) => heads.get(tab),
  revisionLabel: (_view: unknown, head: string) =>
    revised.includes(head) ? `r${revised.indexOf(head) + 1}` : undefined,
}));

/** The reads of openings the background process was asked for, to answer when a test says. */
const reads: { bodies: string[]; answer: () => void; fail: () => void }[] = [];

/** What main answers each time it's asked what it has of a view, in turn. */
const answers: Promise<{ threads: ThreadsView; turn: number }>[] = [];
/** How many times it was asked. */
let asked = 0;

vi.mock('./main.ts', () => ({
  main: () => ({
    current: () => {
      asked += 1;
      return answers.shift() ?? Promise.resolve({});
    },
  }),
  commentsJobs: () => ({
    excerpts: ({ bodies }: { bodies: string[] }) =>
      new Promise<string[]>((resolve, reject) => {
        reads.push({
          bodies,
          answer: () => resolve(bodies.map((body) => `words of ${body}`)),
          fail: () => reject(new Error('The process stopped.')),
        });
      }),
  }),
}));

function comment(body: string): ThreadCommentRow {
  return {
    id: `C_${body}`,
    author: 'mira-chen',
    authorType: 'User',
    body,
    state: 'SUBMITTED',
    createdAt: '2026-11-13T11:55:00Z',
    url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
    hidden: null,
    viewerCanUpdate: false,
    viewerCanDelete: false,
    review: null,
  };
}

function thread(id: string, body: string): ThreadRow {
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
    currentOn: 'h'.repeat(40),
    writtenOn: 'h'.repeat(40),
    comments: [comment(body)],
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
  };
}

let count = 0;
/** A fresh view's id, since the stores are the window's own. */
function fresh(): string {
  count += 1;
  return `view-${count}`;
}

function view(id: string, threads: ThreadRow[], status: ThreadsView['status'] = 'ready') {
  return { id, status, threads, missing: 0, compared: null, problem: null } satisfies ThreadsView;
}

/** Sending `turn` of view `id`'s `threads`, going on from sending `after`. */
function sending(
  id: string,
  turn: number,
  after: number | null,
  threads: ThreadsSent['threads'],
): ThreadsSent {
  return { ...view(id, []), threads, turn, after };
}

/** Lets the asks that are due go to the background process. */
async function due(): Promise<void> {
  await vi.advanceTimersByTimeAsync(1);
}

beforeEach(() => {
  vi.useFakeTimers();
  reads.length = 0;
  answers.length = 0;
  asked = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the threads a panel lists', () => {
  it('are main’s, once the openings of their first comments are read, never before', async () => {
    const id = fresh();
    const sent = view(id, [thread('T1', '**First**'), thread('T2', 'Second')]);
    expect(takeThreads(sent)).toBe(true);
    // Held for everything else at once, and not yet for the panel.
    expect(held.get(id).threads).toBe(sent);
    expect(listed.get(id)).toBeUndefined();
    await due();
    expect(reads.map((each) => each.bodies)).toEqual([['**First**', 'Second']]);
    expect(listed.get(id)).toBeUndefined();
    reads[0]?.answer();
    await due();
    expect(listed.get(id)).toBe(sent);
    // Every row has its words as it first draws.
    expect(excerptOf('**First**')).toBe('words of **First**');
    expect(excerptOf('Second')).toBe('words of Second');
  });

  it('come at once when their openings are read already, as for threads sent again', async () => {
    const id = fresh();
    takeThreads(view(id, [thread('T1', 'Once read')]));
    await due();
    reads[0]?.answer();
    await due();
    const again = view(id, [thread('T1', 'Once read'), thread('T2', 'Once read')]);
    takeThreads(again);
    expect(listed.get(id)).toBe(again);
    expect(reads).toHaveLength(1);
  });

  it('keep the last list while an edited comment’s opening is read, then change in one step', async () => {
    const id = fresh();
    const before = view(id, [thread('T1', 'Old words')]);
    takeThreads(before);
    await due();
    reads[0]?.answer();
    await due();
    expect(listed.get(id)).toBe(before);
    const edited = view(id, [thread('T1', 'New words')]);
    takeThreads(edited);
    // The panel keeps the row as it was, with its words, while the new ones are read.
    expect(held.get(id).threads).toBe(edited);
    expect(listed.get(id)).toBe(before);
    await due();
    expect(listed.get(id)).toBe(before);
    reads[1]?.answer();
    await due();
    expect(listed.get(id)).toBe(edited);
    expect(excerptOf('New words')).toBe('words of New words');
  });

  it('are only the newest: older threads, whose openings are read after, never take the panel', async () => {
    const id = fresh();
    const older = view(id, [thread('T1', 'Older')]);
    const newer = view(id, [thread('T1', 'Newer')]);
    takeThreads(older);
    await due();
    // Sent again while the older's openings are read, which one ask at a time makes the newer's wait.
    takeThreads(newer);
    reads[0]?.answer();
    await due();
    expect(listed.get(id)).toBeUndefined();
    expect(held.get(id).threads).toBe(newer);
    await due();
    reads[1]?.answer();
    await due();
    expect(listed.get(id)).toBe(newer);
  });

  it('come anyway when their openings can’t be read, which would otherwise leave the panel empty', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const id = fresh();
    const sent = view(id, [thread('T1', 'Unreadable')]);
    takeThreads(sent);
    await due();
    reads[0]?.fail();
    await due();
    expect(listed.get(id)).toBe(sent);
    expect(excerptOf('Unreadable')).toBe('');
  });

  it('come at once for a view with none to read: still loading, a run, signed out or failed', () => {
    for (const status of ['loading', 'run', 'signIn', 'failed'] as const) {
      const id = fresh();
      const sent = view(id, [], status);
      takeThreads(sent);
      expect(listed.get(id)).toBe(sent);
    }
    // A comment with no words has nothing to read.
    const id = fresh();
    const bare = view(id, [thread('T1', '  ')]);
    takeThreads(bare);
    expect(listed.get(id)).toBe(bare);
    expect(reads).toHaveLength(0);
  });
});

/** A comment sent as send `send` on line 5 of `src/a.ts`, on its way. */
function going(send: string, over: Partial<Going> = {}): Going {
  const end = { side: 'RIGHT', number: 5 } as const;
  return {
    send,
    place: {
      kind: 'thread',
      path: 'src/a.ts',
      commit: 'h'.repeat(40),
      lines: { start: null, end },
    },
    text: 'Mine',
    author: 'mira-chen',
    on: 'h'.repeat(40),
    pending: true,
    state: 'sending',
    at: Date.parse('2026-11-13T12:00:00Z'),
    ...over,
  };
}

/** The thread GitHub made of send `send`, posted at once unless `state` says. */
function takenAs(
  id: string,
  send: string | undefined,
  state: ThreadCommentRow['state'] = 'SUBMITTED',
): ThreadRow {
  return { ...thread(id, 'Mine'), comments: [{ ...comment('Mine'), state, sent: send }] };
}

function pending(id: string, comments: number, sent?: string[]): ReviewView {
  return { id, review: { kind: 'pending', id: 'R1', commit: null, comments }, sent };
}

/** The IDs of the threads the window shows of view `id`. */
function shown(id: string): string[] | undefined {
  return held.get(id).threads?.threads.map((each) => each.id);
}

/** Main's threads of view `id`, with the comment of send `one` alone, in your pending review. */
function ownPending(id: string): ThreadsView {
  return view(id, [takenAs('T1', 'one', 'PENDING')]);
}

/** How many pending comments the window counts in view `id`. */
function counted(id: string): number {
  const review = held.get(id).review?.review;
  return review?.kind === 'pending' ? review.comments : 0;
}

/** Line `line` of the newer side of the one file drawn. */
const newLine = (line: number) => ({ file: 'd0', side: 'new', line });

/** The comparison `key`, of the revision with head `from` and a newer one. */
const compared = (key: string, from: string) => ({ key, from, replayed: false });

describe('a diff on screen that isn’t of the newest push', () => {
  const [WAS, NOW] = ['a'.repeat(40), 'b'.repeat(40)];
  const files = [{ id: 'd0', key: 'src/a.ts', path: 'src/a.ts', old: 'src/a.ts', since: false }];
  const whole = { comparison: null, compareFrom: null, start: null, files };
  /** Where thread `id` of view `id` goes in the whole pull request's diff at `at`. */
  const lineAt = (id: string, at: string) =>
    placedIn(id, { ...whole, at }).threads.map((t) => t.at);

  it('has its threads where they were on it, though GitHub moves them on, or says they’re outdated', () => {
    const id = fresh();
    const older = { ...thread('T1', 'First'), writtenOn: 'c'.repeat(40), originalLine: 2 };
    takeThreads(view(id, [{ ...older, currentOn: WAS, line: 5 }]));
    takeThreads(view(id, [{ ...older, currentOn: NOW, line: 8 }]));
    expect(lineAt(id, WAS)).toEqual([newLine(5)]);
    expect(lineAt(id, NOW)).toEqual([newLine(8)]);
    takeThreads(view(id, [{ ...older, currentOn: older.writtenOn, line: null, outdated: true }]));
    expect(lineAt(id, WAS)).toEqual([newLine(5)]);
    expect(lineAt(id, older.writtenOn)).toEqual([newLine(2)]);
    // On one it never was on, it's nowhere.
    expect(lineAt(id, 'd'.repeat(40))).toEqual([]);
  });

  it('has a line’s first unresolved thread for a key there, or else its first, by where they’re drawn', () => {
    const id = fresh();
    const on = { currentOn: NOW, writtenOn: NOW };
    const rows = [
      { ...thread('done', 'First'), ...on, resolved: true },
      { ...thread('open', 'Second'), ...on },
      { ...thread('other', 'Third'), ...on, resolved: true, line: 9, originalLine: 9 },
    ];
    takeThreads(view(id, rows));
    lineAt(id, NOW);
    expect(threadOn(id, { file: 'd0', side: 'new', line: 5 })).toBe('open');
    expect(threadOn(id, { file: 'd0', side: 'new', line: 9 })).toBe('other');
    expect(threadOn(id, { file: 'd0', side: 'new', line: 6 })).toBeUndefined();
    expect(threadOn(id, { file: 'd0', side: 'old', line: 5 })).toBeUndefined();
  });

  it('has them there still after many pushes, as while its tab is behind another', () => {
    const id = fresh();
    heads.set(id, WAS);
    const older = { ...thread('T1', 'First'), writtenOn: 'c'.repeat(40), originalLine: 2 };
    takeThreads(view(id, [{ ...older, currentOn: WAS, line: 5 }]));
    for (let push = 1; push <= 20; push++) {
      const on = push.toString(16).padStart(40, '0');
      takeThreads(view(id, [{ ...older, currentOn: on, line: 5 + push }]));
    }
    expect(lineAt(id, WAS)).toEqual([newLine(5)]);
    expect(lineAt(id, '14'.padStart(40, '0'))).toEqual([newLine(25)]);
  });

  it('has its comparison’s older side still, though main’s threads come with the next', () => {
    const id = fresh();
    const [first, second] = ['1'.repeat(40), '2'.repeat(40)];
    const rows = [first, second].map((on, nth) => ({
      ...thread(`T${nth}`, 'On that one'),
      currentOn: on,
      writtenOn: on,
      line: nth + 5,
      originalLine: nth + 5,
    }));
    const placedAs = (comparison: string) =>
      placedIn(id, { ...whole, at: NOW, comparison }).threads.map((t) => [t.id, t.at]);
    takeThreads({ ...view(id, rows), compared: compared('one', first) });
    takeThreads({ ...view(id, rows), compared: compared('two', second) });
    expect(placedAs('one')).toEqual([['T0', { file: 'd0', side: 'old', line: 5 }]]);
    expect(placedAs('two')).toEqual([['T1', { file: 'd0', side: 'old', line: 6 }]]);
  });
});

describe('what a thread is on, for what names it away from its lines', () => {
  const [R3, R4] = ['3'.repeat(40), '4'.repeat(40)];
  const [R1, R2] = ['1'.repeat(40), '2'.repeat(40)];
  const files = [{ id: 'd0', key: 'src/a.ts', path: 'src/a.ts', old: 'src/a.ts', since: false }];
  /** Threads written on r3 that r4 moved on, which waits to be loaded. */
  const moved = { writtenOn: R3, currentOn: R4 };
  const rows: ThreadRow[] = [
    { ...thread('one', ''), ...moved, line: 4, originalLine: 2 },
    {
      ...thread('many', ''),
      ...moved,
      line: 9,
      startLine: 7,
      originalLine: 5,
      originalStartLine: 3,
    },
    { ...thread('removed', ''), ...moved, side: 'LEFT', line: 31, originalLine: 30 },
    // Not in r3's diff: written since, and on a file that isn't in it.
    { ...thread('since', ''), writtenOn: R4, currentOn: R4, line: 12, originalLine: 12 },
    { ...thread('elsewhere', ''), ...moved, path: 'src/b.ts', line: 6, originalLine: 1 },
    { ...thread('outdated', ''), outdated: true, currentOn: null, writtenOn: R1, line: null },
  ];

  beforeEach(() => void revised.splice(0, revised.length, R1, R2, R3, R4));

  /** What each of `threads` is on, with view `id`'s diff drawn at r3 and middle views `ids` shown. */
  const said = (threads: ThreadRow[], ids: string[], from?: string) => {
    const id = fresh();
    const comparison = from === undefined ? null : 'key';
    const compares = from === undefined ? null : compared('key', from);
    takeThreads({ ...view(id, threads), compared: compares });
    placedIn(id, { at: R3, comparison, compareFrom: null, start: null, files });
    setViewsShown(id, ids);
    return threads.map((row) => lineRefText(refsIn(id)(row)));
  };

  it('is said as the diff on screen numbers it, or, where that doesn’t have it, as GitHub does', () => {
    const inDiff = [
      'Line 2',
      'Lines 3–5',
      'Line 30, removed',
      'Line 12 · r4',
      'Line 6 · r4',
      'Line 5 · r1',
    ];
    expect(said(rows, ['diff.view'])).toEqual(inDiff);
    // Beside a reading view, and with a file shown whole from it.
    expect(said(rows, ['timeline.view', 'diff.view'])).toEqual(inDiff);
    expect(said(rows, ['diff.whole'])).toEqual(inDiff);
  });

  it('is said as GitHub does with no code on screen', () => {
    expect(said(rows, ['timeline.view'])).toEqual([
      'Line 4',
      'Lines 7–9',
      'Line 31, removed',
      'Line 12',
      'Line 6',
      'Line 5 · r1',
    ]);
  });

  it('is said between two revisions by the older one’s own lines where it’s on those', () => {
    const older = { writtenOn: R2, originalLine: 8, originalStartLine: 6, startLine: 20, line: 22 };
    const threads = [
      { ...thread('was', ''), ...older, currentOn: R4 },
      { ...thread('now', ''), ...older, currentOn: R3 },
      // On the base, which neither column shows.
      { ...thread('removed', ''), ...older, currentOn: R3, side: 'LEFT' as const },
    ];
    expect(said(threads, ['diff.view'], R2)).toEqual([
      'Lines 6–8 · r2',
      'Lines 20–22',
      'Lines 20–22, removed',
    ]);
  });
});

describe('the threads main sends as they change', () => {
  /** The views what follows new threads ran for, each time it did. */
  let came: string[] = [];

  beforeEach(() => {
    came = [];
    whenThreadsCome((id) => came.push(id));
  });

  it('are put together with those it names, which stay the rows they were', () => {
    const id = fresh();
    const [first, second] = [thread('T1', 'First'), thread('T2', 'Second')];
    hearThreads(sending(id, 1, null, [first, second]));
    const third = thread('T3', 'Third');
    hearThreads(sending(id, 4, 1, [third, 'T1']));
    expect(came).toEqual([id, id]);
    const rows = held.get(id).threads?.threads;
    expect(rows).toHaveLength(2);
    expect(rows?.[0]).toBe(third);
    expect(rows?.[1]).toBe(first);
    expect(asked).toBe(0);
  });

  it('are asked for whole once one was missed, and again if another came meanwhile', async () => {
    const id = fresh();
    const answer = Promise.withResolvers<{ threads: ThreadsView; turn: number }>();
    answers.push(answer.promise);
    // Main sent the first before the window was there.
    hearThreads(sending(id, 2, 1, ['T1']));
    expect(held.get(id).threads).toBeUndefined();
    // It answered as of that one, and has sent another since.
    hearThreads(sending(id, 3, 2, ['T1', thread('T2', 'Second')]));
    expect([asked, came]).toEqual([1, []]);
    const latest = view(id, [thread('T1', 'First'), thread('T2', 'Second')]);
    answers.push(Promise.resolve({ threads: latest, turn: 3 }));
    answer.resolve({ threads: view(id, [thread('T1', 'First')]), turn: 2 });
    await due();
    expect([asked, came]).toEqual([2, [id, id]]);
    expect(held.get(id).threads).toBe(latest);
    // One that comes after what main answered since says nothing new.
    hearThreads(sending(id, 3, 2, ['T1']));
    expect(held.get(id).threads).toBe(latest);
    hearThreads(sending(id, 4, 3, ['T2']));
    expect(shown(id)).toEqual(['T2']);
    expect(came).toEqual([id, id, id]);
  });

  it('are asked for whole where one was missed, though the next names only threads the window has', async () => {
    const id = fresh();
    hearThreads(sending(id, 1, null, [thread('T1', 'First'), thread('T2', 'Second')]));
    // The one missed had T1 as it was edited.
    const latest = view(id, [thread('T1', 'First, edited')]);
    answers.push(Promise.resolve({ threads: latest, turn: 3 }));
    hearThreads(sending(id, 3, 2, ['T1']));
    expect(shown(id)).toEqual(['T1', 'T2']);
    await due();
    expect(asked).toBe(1);
    expect(held.get(id).threads).toBe(latest);
  });

  it('are followed by the same where one was missed while the window was asking already', async () => {
    const id = fresh();
    const answer = Promise.withResolvers<{ threads: ThreadsView; turn: number }>();
    answers.push(answer.promise);
    // As the diff asks, drawn before main said anything of them.
    catchUp(id);
    hearThreads(sending(id, 2, 1, ['T1']));
    expect([asked, came]).toEqual([1, []]);
    answer.resolve({ threads: view(id, [thread('T1', 'First')]), turn: 2 });
    await due();
    expect([asked, came]).toEqual([1, [id]]);
    expect(shown(id)).toEqual(['T1']);
  });
});

describe('threads with a comment the reader sent', () => {
  let drawn: string[] = [];

  beforeEach(() => {
    drawn = [];
    drawThreadsWith((id) => drawn.push(id));
  });

  it('hold it from the press, drawn at once, and GitHub’s own in its place, never both', () => {
    const id = fresh();
    takeThreads(view(id, [thread('T1', '')]));
    takeReview(pending(id, 1));
    layComment(id, going('one'));
    expect(drawn).toEqual([id]);
    expect(shown(id)).toEqual(['T1', sentId('one')]);
    expect(held.get(id).review?.review).toMatchObject({ comments: 2 });
    // Main's threads come from before it, then with it, and its review after.
    takeThreads(view(id, [thread('T1', ''), thread('T2', '')]));
    expect(shown(id)).toEqual(['T1', 'T2', sentId('one')]);
    const read = view(id, [thread('T1', ''), thread('T2', ''), takenAs('T3', 'one')]);
    takeThreads(read);
    expect(held.get(id).threads).toBe(read);
    expect(held.get(id).review?.review).toMatchObject({ comments: 2 });
    const review = pending(id, 2, ['one']);
    takeReview(review);
    expect(held.get(id).review).toBe(review);
    // Its answer is heard last: nothing's drawn for it.
    layComment(id, going('one', { state: 'sent' }));
    expect(drawn).toEqual([id]);
    // Deleted since, it stays deleted.
    takeThreads(view(id, [thread('T1', '')]));
    expect(shown(id)).toEqual(['T1']);
  });

  it('are the same while how it stands says nothing new of them', () => {
    const id = fresh();
    takeThreads(view(id, []));
    layComment(id, going('one'));
    const was = held.get(id).threads;
    layComment(id, going('one'));
    expect(held.get(id).threads).toBe(was);
    expect(drawn).toEqual([id]);
  });

  it('hold it once they’re first read, sent before that', () => {
    const id = fresh();
    layComment(id, going('one'));
    expect(held.get(id).threads).toBeUndefined();
    takeThreads(view(id, [thread('T1', '')]));
    expect(shown(id)).toEqual(['T1', sentId('one')]);
  });

  it('hold it no more once it didn’t go, or its account is left', () => {
    const id = fresh();
    const read = view(id, [thread('T1', '')]);
    takeThreads(read);
    takeReview({ id, review: { kind: 'none' } });
    layComment(id, going('one'));
    layComment(id, going('two'));
    liftComment(id, 'one');
    expect(shown(id)).toEqual(['T1', sentId('two')]);
    expect(held.get(id).review?.review).toMatchObject({ id: sentId('two'), comments: 1 });
    liftComments(id);
    expect(held.get(id).threads).toBe(read);
    expect(held.get(id).review?.review).toEqual({ kind: 'none' });
    expect(drawn).toEqual([id, id, id, id]);
  });

  it('hold one GitHub has before its answer comes once, and count it once, whichever is read first', () => {
    const none = { kind: 'none' } as const;
    const before = (id: string) => {
      takeThreads(view(id, []));
      takeReview({ id, review: none });
      layComment(id, going('one'));
      return id;
    };
    // The review first, then the threads, which name it.
    const first = before(fresh());
    takeReview(pending(first, 1));
    expect([shown(first), counted(first)]).toEqual([[sentId('one')], 1]);
    takeThreads(ownPending(first));
    expect([shown(first), counted(first)]).toEqual([['T1'], 1]);
    takeReview(pending(first, 1, ['one']));
    layComment(first, going('one', { state: 'sent' }));
    expect([shown(first), counted(first)]).toEqual([['T1'], 1]);
    // The threads first, with the review as it was, though main counts it there by then.
    const second = before(fresh());
    takeThreads(ownPending(second));
    takeReview({ id: second, review: none, sent: ['one'] });
    expect([shown(second), counted(second)]).toEqual([['T1'], 1]);
    takeReview(pending(second, 1, ['one']));
    expect([shown(second), counted(second)]).toEqual([['T1'], 1]);
  });

  it('let one GitHub took go, drawn again, where they never come to hold it', () => {
    const id = fresh();
    takeThreads(view(id, [thread('T1', '')]));
    layComment(id, going('one', { pending: false }));
    layComment(id, going('one', { pending: false, state: 'sent' }));
    expect(shown(id)).toEqual(['T1', sentId('one')]);
    drawn = [];
    vi.advanceTimersByTime(SENT_KEPT);
    expect(shown(id)).toEqual(['T1']);
    expect(drawn).toEqual([id]);
  });

  it('tell of the pending review as it counts what’s sent, once for each change', () => {
    const id = fresh();
    const heard: (number | undefined)[] = [];
    const stop = onReview(({ review }) =>
      heard.push(review.kind === 'pending' ? review.comments : undefined),
    );
    takeReview({ id, review: { kind: 'none' } });
    layComment(id, going('one'));
    // A thread changing says nothing of the review.
    takeThreads(view(id, [thread('T1', '')]));
    takeReview(pending(id, 1, ['one']));
    stop();
    takeReview(pending(id, 5));
    expect(heard).toEqual([undefined, 1, 1]);
  });
});

/** Whether each thread the window shows of view `id` is resolved, by its ID. */
function resolvedIn(id: string): (readonly [string, boolean])[] | undefined {
  return held.get(id).threads?.threads.map((each) => [each.id, each.resolved] as const);
}

describe('threads with a change the reader asked', () => {
  const RESOLVE: Act = {
    thread: 'T1',
    comment: null,
    change: 'resolve',
    stands: 'sending',
    since: 0,
  };

  it('show it from the press, drawn at once, and are main’s own once those do', () => {
    const drawn: string[] = [];
    drawThreadsWith((id) => drawn.push(id));
    const id = fresh();
    const read = view(id, [thread('T1', ''), thread('T2', '')]);
    takeThreads(read);
    layActs(id, new Map([['T1', RESOLVE]]));
    expect(resolvedIn(id)).toEqual([
      ['T1', true],
      ['T2', false],
    ]);
    expect(drawn).toEqual([id]);
    const done = view(id, [{ ...thread('T1', ''), resolved: true }, thread('T2', '')]);
    takeThreads(done);
    expect(held.get(id).threads).toBe(done);
    // Lifted, as it's done with, it draws nothing again.
    layActs(id, new Map());
    expect(held.get(id).threads).toBe(done);
    expect(drawn).toEqual([id]);
  });

  it('show one GitHub took until they’re read again, whatever they say then', () => {
    const id = fresh();
    takeThreads(view(id, [thread('T1', '')]));
    layActs(id, new Map([['T1', { ...RESOLVE, done: true }]]));
    expect(resolvedIn(id)).toEqual([['T1', true]]);
    takeThreads(view(id, [thread('T1', '')]));
    expect(resolvedIn(id)).toEqual([['T1', false]]);
    expect(acting.get(id).size).toBe(0);
  });

  it('are main’s own again once a sending of them says each is as it was', () => {
    const id = fresh();
    const [first, second] = [thread('T1', 'First'), thread('T2', 'Second')];
    hearThreads(sending(id, 1, null, [first, second]));
    layActs(id, new Map([['T1', { ...RESOLVE, done: true }]]));
    hearThreads(sending(id, 2, 1, ['T1', 'T2']));
    expect(held.get(id).threads?.threads).toEqual([first, second]);
    expect(acting.get(id).size).toBe(0);
  });

  it('are changed by the time what follows how changes stand hears of it', () => {
    const id = fresh();
    takeThreads(view(id, [thread('T1', '')]));
    const heard: unknown[] = [];
    const stop = acting.subscribe(() => heard.push(resolvedIn(id)));
    layActs(id, new Map([['T1', RESOLVE]]));
    layActs(id, new Map([['T1', { ...RESOLVE, stands: 'notDone' }]]));
    stop();
    expect(heard).toEqual([[['T1', true]], [['T1', false]]]);
  });
});

/** Thread `id`, its one comment in the pending review `review`. */
function waiting(id: string, review: string, sent?: string): ThreadRow {
  return { ...thread(id, id), comments: [{ ...comment(id), state: 'PENDING', review, sent }] };
}

/** Whether the comment of each thread the window shows of view `id` is pending, by its thread. */
function pendingIn(id: string): (readonly [string, boolean])[] | undefined {
  return held
    .get(id)
    .threads?.threads.map((each) => [each.id, each.comments[0]?.state === 'PENDING'] as const);
}

describe('threads with a pending review the reader submitted', () => {
  it('post its comments from the press, those on their way into it too, and have them pending again if it didn’t go', () => {
    const drawn: string[] = [];
    drawThreadsWith((id) => drawn.push(id));
    const id = fresh();
    takeThreads(view(id, [thread('T1', ''), waiting('T2', 'R1')]));
    takeReview(pending(id, 1));
    layComment(id, going('one'));
    expect(counted(id)).toBe(2);
    drawn.length = 0;
    layPosting(id, { id: 'R1', stands: 'going' });
    const rows = ['T1', 'T2', sentId('one')];
    expect(pendingIn(id)).toEqual(rows.map((row) => [row, false]));
    expect(held.get(id).review?.review).toEqual({ kind: 'none' });
    expect(drawn).toEqual([id]);
    layPosting(id, undefined);
    expect(pendingIn(id)).toEqual(rows.map((row) => [row, row !== 'T1']));
    expect(counted(id)).toBe(2);
    expect(drawn).toEqual([id, id]);
  });

  it('keep them posted until main’s say so, though read before GitHub had it', () => {
    const id = fresh();
    takeThreads(view(id, [waiting('T1', 'R1')]));
    takeReview(pending(id, 1));
    layPosting(id, { id: 'R1', stands: 'going' });
    layPosting(id, { id: 'R1', stands: 'taken', made: 'R1' });
    takeThreads(view(id, [waiting('T1', 'R1')]));
    takeReview(pending(id, 1));
    expect(pendingIn(id)).toEqual([['T1', false]]);
    expect(counted(id)).toBe(0);
    const posted = view(id, [thread('T1', '')]);
    takeThreads(posted);
    expect(held.get(id).threads).toBe(posted);
  });

  it('count a comment sent after it in the next one', () => {
    const id = fresh();
    takeThreads(view(id, [waiting('T1', 'R1')]));
    takeReview(pending(id, 1));
    layPosting(id, { id: 'R1', stands: 'going' });
    layComment(id, going('two'));
    expect(pendingIn(id)).toEqual([
      ['T1', false],
      [sentId('two'), true],
    ]);
    expect(held.get(id).review?.review).toMatchObject({ id: sentId('two'), comments: 1 });
    layPosting(id, { id: 'R1', stands: 'taken', made: 'R1' });
    const next = { kind: 'pending', id: 'R2', commit: null, comments: 1 } as const;
    takeReview({ id, review: next, sent: ['two'] });
    expect(held.get(id).review?.review).toEqual(next);
  });

  it('know it by its first comment’s send until GitHub names it, and never take the next one for it', () => {
    const id = fresh();
    const named = sentId('one');
    takeThreads(view(id, []));
    takeReview({ id, review: { kind: 'none' } });
    layComment(id, going('one'));
    layPosting(id, { id: named, stands: 'going' });
    expect(pendingIn(id)).toEqual([[named, false]]);
    expect(counted(id)).toBe(0);
    // GitHub had the comment, and was read, before the review went.
    takeThreads(view(id, [waiting('T1', 'R1', 'one')]));
    takeReview(pending(id, 1, ['one']));
    expect(pendingIn(id)).toEqual([['T1', false]]);
    expect(counted(id)).toBe(0);
    // Its answer lost, a comment starts the next, which main reads before it finds the review.
    layPosting(id, { id: named, stands: 'checking' });
    const next = { kind: 'pending', id: 'R2', commit: null, comments: 1 } as const;
    takeReview({ id, review: next, sent: ['one', 'two'] });
    expect(held.get(id).review?.review).toEqual(next);
    layPosting(id, { id: named, stands: 'taken', made: 'R1' });
    expect(held.get(id).review?.review).toEqual(next);
  });

  it('keep what went with it from the press, though nobody knew for a while whether it did', () => {
    const id = fresh();
    takeThreads(view(id, [waiting('T1', 'R1', 'one')]));
    takeReview(pending(id, 1));
    layPosting(id, { id: 'R1', stands: 'going' });
    layPosting(id, { id: 'R1', stands: 'unknown' });
    expect(pendingIn(id)).toEqual([['T1', true]]);
    // Sent since, it's in the same review as far as GitHub says, and wasn't in it at the press.
    takeThreads(view(id, [waiting('T1', 'R1', 'one'), waiting('T2', 'R1', 'two')]));
    takeReview(pending(id, 2));
    layPosting(id, { id: 'R1', stands: 'checking' });
    expect(pendingIn(id)).toEqual([
      ['T1', false],
      ['T2', true],
    ]);
    expect(held.get(id).review?.review).toMatchObject({ id: 'R1', comments: 1 });
    // It went after all, late, with both.
    layPosting(id, { id: 'R1', stands: 'taken', made: 'R1' });
    expect(pendingIn(id)).toEqual([
      ['T1', false],
      ['T2', false],
    ]);
    expect(counted(id)).toBe(0);
  });

  it('settle it anew at another press, and by its ID alone once GitHub’s answer names it', () => {
    const id = fresh();
    takeThreads(view(id, [waiting('T1', 'R1', 'one')]));
    takeReview(pending(id, 1));
    layPosting(id, { id: 'R1', stands: 'going' });
    layPosting(id, { id: 'R1', stands: 'unknown' });
    layComment(id, going('two'));
    layComment(id, going('three'));
    layPosting(id, { id: 'R1', stands: 'going' });
    expect(pendingIn(id)?.map(([, isPending]) => isPending)).toEqual([false, false, false]);
    layPosting(id, { id: 'R1', stands: 'taken', made: 'R1' });
    // GitHub had the third only once the review was gone, so it started the next.
    const rows = ['one', 'two', 'three'].map((send) =>
      waiting(send, send === 'three' ? 'R2' : 'R1', send),
    );
    takeThreads(view(id, rows));
    expect(pendingIn(id)).toEqual([
      ['one', false],
      ['two', false],
      ['three', true],
    ]);
  });
});

/** A thread with one comment, written at `at`, that came with review `review`. */
function written(id: string, review: string | null, at: string) {
  const made = thread(id, id);
  return { ...made, comments: [{ ...comment(id), createdAt: at, review }] };
}

describe('the thread a review’s first comment is in', () => {
  it('is the earliest comment’s that came with the review', () => {
    const threads = [
      written('T_other', 'PRR_other', '2026-11-13T10:00:00Z'),
      written('T_later', 'PRR_1', '2026-11-13T11:05:00Z'),
      written('T_first', 'PRR_1', '2026-11-13T11:01:00Z'),
      written('T_none', null, '2026-11-13T11:00:30Z'),
    ];
    expect(threadOfReview(threads, 'PRR_1')).toBe('T_first');
    expect(threadOfReview(threads, 'PRR_other')).toBe('T_other');
  });

  it('tells apart two reviews left within the same second, by one author', () => {
    const at = '2026-11-13T11:00:00Z';
    const second = '2026-11-13T11:00:01Z';
    // GitHub's order puts the second review's thread first.
    const threads = [
      written('T_second', 'PRR_second', at),
      written('T_first', 'PRR_first', at),
      written('T_first_reply', 'PRR_second', second),
    ];
    expect(threadOfReview(threads, 'PRR_first')).toBe('T_first');
    expect(threadOfReview(threads, 'PRR_second')).toBe('T_second');
  });

  it('takes the first in GitHub’s order of comments timed alike, and nothing with none', () => {
    const at = '2026-11-13T11:00:00Z';
    const threads = [written('T_1', 'PRR_1', at), written('T_2', 'PRR_1', at)];
    expect(threadOfReview(threads, 'PRR_1')).toBe('T_1');
    expect(threadOfReview(threads, 'PRR_gone')).toBeUndefined();
    expect(threadOfReview([], 'PRR_1')).toBeUndefined();
  });

  it('is that of the comment sent from here that it was counted under, until GitHub names it', () => {
    const threads = [takenAs('T_1', 'one'), takenAs('T_2', 'two')];
    expect(threadOfReview(threads, sentId('two'))).toBe('T_2');
  });
});

it('the comments of your pending review are the ones only you see yet, replies among them', () => {
  const mine = (body: string): ThreadCommentRow => ({
    ...comment(body),
    author: 'Rozed-Bot',
    state: 'PENDING',
  });
  const threads = [
    { ...thread('T1', 'a'), comments: [comment('a'), mine('b')] },
    { ...thread('T2', 'c'), comments: [mine('c'), { ...mine('d'), author: 'jun-park' }] },
    { ...thread('T3', 'e'), comments: [{ ...mine('e'), author: null }] },
  ];
  expect(pendingOf(threads, 'rozed-bot')).toEqual(['C_b', 'C_c']);
});
