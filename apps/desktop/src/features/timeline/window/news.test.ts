// What has come to a timeline that the reader hasn't seen: how many events, in words, and the first
// of them, never counting what the reader did or what's gone again.

import { describe, expect, it } from 'vitest';

import { changesOf, newsOf, ownIn } from './news.ts';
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
