// What has come to a timeline that the reader hasn't seen: how many events, in words, and the first
// of them, never counting what the reader did or what's gone again.

import { describe, expect, it } from 'vitest';

import type { Reply, ReviewLine, ReviewThreads } from '../../comments/window/shared.ts';
import { changesOf, newsOf, ownIn, type Replies, repliesCame } from './news.ts';
import type { Row } from './rows.ts';

const AT = '2026-11-13T12:00:00Z';
const ME = 'rozed-bot';

type Comment = Extract<Row, { kind: 'comment' }>;

function comment(key: string, login = 'ravi-k', changes: Partial<Comment> = {}): Row {
  return {
    kind: 'comment',
    key,
    id: key,
    author: { login, type: 'User' },
    at: AT,
    edited: undefined,
    body: 'Looks right.',
    url: `https://github.com/rozed-dev/e2e/pull/94#${key}`,
    byAuthor: false,
    hidden: undefined,
    canUpdate: false,
    canDelete: false,
    ...changes,
  };
}

function review(key: string, login = 'ravi-k'): Row {
  return {
    kind: 'review',
    key,
    id: key,
    author: { login, type: 'User' },
    at: AT,
    edited: undefined,
    body: '',
    url: `https://github.com/rozed-dev/e2e/pull/94#${key}`,
    verdict: 'approved',
    dismissed: false,
    revision: 1,
    hidden: false,
    comments: 0,
  };
}

function push(key: string, actor: string): Row {
  return {
    kind: 'push',
    key,
    also: [],
    actor: { login: actor, type: 'User' },
    at: AT,
    commits: [{ oid: 'a'.repeat(40), headline: 'Limit by cost' }],
    revision: 2,
  };
}

function checks(key: string, state: 'passed' | 'running' = 'running'): Row {
  return { kind: 'checks', key, state, oid: 'a'.repeat(40), revision: 2 };
}

function labelled(key: string, login: string, also: readonly string[] = []): Row {
  return {
    kind: 'event',
    key,
    also,
    glyph: 'tag',
    tone: 'neutral',
    parts: [
      { kind: 'name', name: login, bot: false },
      { kind: 'text', text: ' added ' },
    ],
    at: AT,
    url: undefined,
  };
}

/** What's new as `next` waits to take the place of `drawn`, with `unseen` drawn out of sight. */
function news(drawn: readonly Row[], next: readonly Row[], unseen: readonly string[] = []) {
  return newsOf(next, changesOf(drawn, next, ME), new Set(unseen));
}

const FIRST = comment('c1');

/** A reply of `author`'s, which came with review `by`. */
function reply(id: string, author = 'ravi-k', by = `${id}-review`): Reply {
  return { id, author, review: by };
}

describe('newsOf', () => {
  it('counts what’s held and what’s drawn out of sight together, by what they are', () => {
    expect(news([FIRST], [FIRST])).toBeUndefined();
    expect(news([FIRST], [FIRST, comment('c2')])).toEqual({ says: '1 new comment', first: 'c2' });
    expect(news([FIRST, review('r1')], [FIRST, review('r1'), review('r2')], ['r1'])).toEqual({
      says: '2 new reviews',
      first: 'r1',
    });
    const mixed = [FIRST, comment('c2'), review('r1'), labelled('e1', 'mona')];
    expect(news([FIRST], mixed)).toEqual({ says: '3 new events', first: 'c2' });
  });

  it('says only what a press would show: two came, and one is deleted before it', () => {
    const both = [FIRST, comment('c2'), comment('c3')];
    expect(news([FIRST], both, ['c2', 'c3'])?.says).toBe('2 new comments');
    expect(news([FIRST], [FIRST, comment('c3')], ['c2', 'c3'])).toEqual({
      says: '1 new comment',
      first: 'c3',
    });
    expect(news([FIRST], [FIRST], ['c2', 'c3'])).toBeUndefined();
  });

  it('never counts what the reader did, wherever they did it, or the checks of their push', () => {
    const mine = [
      comment('c2', 'Rozed-Bot'),
      review('r1', ME),
      labelled('e1', ME),
      push('p1', ME),
      checks('checks:p1'),
    ];
    expect(news([FIRST], [FIRST, ...mine])).toBeUndefined();
    expect([...ownIn([FIRST, ...mine], ME)]).toEqual(mine.map((row) => row.key));
    // Someone else's push, and its checks.
    const theirs = [push('p2', 'mona'), checks('checks:p2')];
    expect(news([FIRST], [FIRST, ...mine, ...theirs])).toEqual({
      says: '2 new events',
      first: 'p2',
    });
    expect(ownIn([FIRST], undefined).size).toBe(0);
  });

  it('counts the replies in threads under reviews with the rest, and by themselves', () => {
    const replies: Replies = new Map([
      ['r2/t2', { replies: [reply('a')], review: 'r2' }],
      ['r1/t1', { replies: [reply('b'), reply('c')], review: 'r1' }],
    ]);
    const rows = [FIRST, review('r1'), review('r2')];
    const said = (next: readonly Row[], some = replies) =>
      newsOf(next, changesOf(rows, next, ME), new Set(), some);
    expect(said(rows)).toEqual({ says: '3 new replies', first: 'r1/t1' });
    expect(said(rows, new Map([...replies].slice(0, 1)))?.says).toBe('1 new reply');
    expect(said([...rows, comment('c2')])).toEqual({ says: '4 new events', first: 'r1/t1' });
    // One that came with a review that's an event itself is said once, as that.
    const inReview = new Map([['r1/t1', { replies: [reply('b', 'mona', 'r3')], review: 'r1' }]]);
    expect(said([...rows, review('r3')], inReview)).toEqual({ says: '1 new review', first: 'r3' });
  });

  it('takes one that others joined for the row that was drawn, whichever of them comes first', () => {
    const [e1, e2] = [labelled('e1', 'mona'), labelled('e2', 'mona')];
    const both = labelled('e1', 'mona', ['e2']);
    // One joins it, two drawn become one, and it joins one that came after it, as a force-push does.
    expect(changesOf([FIRST, e1], [FIRST, both], ME)).toMatchObject({
      came: [],
      changed: [both],
      gone: [],
    });
    expect(changesOf([FIRST, e1, e2], [FIRST, both], ME)).toMatchObject({
      came: [],
      changed: [both],
      gone: [],
    });
    const later = labelled('e2', 'mona', ['e1']);
    expect(changesOf([FIRST, e1], [FIRST, later, comment('c2')], ME)).toMatchObject({
      came: [{ key: 'c2' }],
      under: new Set(['e1']),
      changed: [later],
      gone: [],
    });
    // The one that joined it is new, where it hasn't been on screen.
    expect(news([FIRST, e1], [FIRST, both], ['e1'])).toEqual({ says: '1 new event', first: 'e1' });
  });

  it('says an edit or a deletion held is a change, and never that it’s new', () => {
    const [edited, second] = [comment('c1', 'ravi-k', { body: 'Looks wrong.' }), comment('c2')];
    expect(news([FIRST, second], [edited, second])).toEqual({
      says: '1 changed event',
      first: 'c1',
    });
    expect(news([FIRST, second], [second])).toEqual({ says: '1 changed event', first: undefined });
    expect(news([FIRST, second], [edited])).toEqual({ says: '2 changed events', first: 'c1' });
    // With something new, that's what's said, and the change comes with it.
    expect(news([FIRST, second], [edited, second, comment('c3')])).toEqual({
      says: '1 new comment',
      first: 'c3',
    });
    // Whether GitHub lets the reader change a comment is drawn nowhere.
    expect(news([FIRST], [comment('c1', 'ravi-k', { canUpdate: true })])).toBeUndefined();
  });
});

/** The line of thread `thread` under a review. */
function line(thread: string): ReviewLine {
  return {
    thread,
    comment: `${thread}.1`,
    path: 'src/a.ts',
    where: 'line 5',
    words: 'Nit.',
    url: `https://github.com/rozed-dev/e2e/pull/94#${thread}`,
    replies: 0,
    last: undefined,
    own: 1,
    pending: 0,
    resolved: false,
    outdated: false,
  };
}

/** The threads under reviews `r1` and `r2`, of one each, `t1` and `t2`, with `replies` in them. */
function threads(
  replies: Readonly<Record<'t1' | 't2', Reply[]>>,
  status: ReviewThreads['status'] = 'ready',
): ReviewThreads {
  return {
    status,
    lines: new Map([
      // `r2` replied in `t1` too.
      ['r2', [line('t1'), line('t2')]],
      ['r1', [line('t1')]],
    ]),
    replies: new Map(Object.entries(replies)),
    ordered: true,
  };
}

/** Which `replies` are new, by the line of their thread. */
function idsOf(replies: Replies) {
  return [...replies].map(([key, each]) => [key, each.replies.map(({ id }) => id)]);
}

describe('repliesCame', () => {
  const rows = [review('r1'), review('r2')];
  const none: Replies = new Map();
  const [a, b, c, mine] = [reply('a'), reply('b'), reply('c'), reply('mine', 'Rozed-Bot')];

  it('is what came to each thread since it was last read, on its first review’s line', () => {
    const before = threads({ t1: [a], t2: [] });
    const after = threads({ t1: [a, b], t2: [] });
    const came = repliesCame(rows, before, after, none, ME);
    expect(idsOf(came)).toEqual([['r1/t1', ['b']]]);
    // Still unseen as one more comes, and gone with its thread.
    const more = threads({ t1: [a, b, c], t2: [] });
    expect(idsOf(repliesCame(rows, after, more, came, ME))).toEqual([['r1/t1', ['b', 'c']]]);
    const gone = { ...more, lines: new Map() };
    expect(repliesCame(rows, after, gone, came, ME).size).toBe(0);
  });

  it('is none of the reader’s own, or what was there before it, but what came after it', () => {
    const before = threads({ t1: [], t2: [] });
    const unseen: Replies = new Map([['r1/t1', { replies: [a], review: 'r1' }]]);
    const said = (...t1: Reply[]) =>
      idsOf(repliesCame(rows, before, threads({ t1, t2: [] }), unseen, ME));
    expect(said(a, mine)).toEqual([]);
    expect(said(a, mine, b)).toEqual([['r1/t1', ['b']]]);
  });

  it('is none of what GitHub had left out, and gives as they’re read again', () => {
    const partly = threads({ t1: [], t2: [] }, 'partly');
    expect(repliesCame(rows, partly, threads({ t1: [a], t2: [] }), none, ME).size).toBe(0);
    // Nor of what puts right the first threads it gave.
    const right = { ...threads({ t1: [a], t2: [] }), amends: true };
    expect(repliesCame(rows, threads({ t1: [], t2: [] }), right, none, ME).size).toBe(0);
    // While it still leaves something out, one that comes is new.
    const still = threads({ t1: [a], t2: [] }, 'partly');
    expect(idsOf(repliesCame(rows, partly, still, none, ME))).toEqual([['r1/t1', ['a']]]);
  });
});
