import { describe, expect, it } from 'vitest';

import type { RevisionRow } from '../../revisions/contract.ts';
import type { Item, Sidebar, Timeline } from '../contract.ts';
import { reviewersOf, rowNamed, rowsOf, sentence, type Row, type RowsContext } from './rows.ts';

const AT = '2026-11-06T12:00:00Z';
const LATER = '2026-11-07T09:30:00Z';
const REPOSITORY = 'rozed-dev/e2e';
const head = (letter: string) => letter.repeat(40);
const user = (login: string) => ({ login, type: 'User' });
const event = (login = 'ravi-k') => ({ actor: user(login), at: AT });

function timeline(items: Item[], change: Partial<Timeline> = {}): Timeline {
  return {
    description: { author: user('mona'), body: 'Adds the cache.', createdAt: AT },
    items: items.map((item, at) => ({ cursor: `c${at}`, item })),
    leftOut: 0,
    count: items.length,
    shownUpdatedAt: AT,
    readInFullAt: AT,
    ...change,
  };
}

function commit(letter: string, change: Partial<Extract<Item, { kind: 'commit' }>['commit']> = {}) {
  return {
    kind: 'commit' as const,
    commit: {
      oid: head(letter),
      headline: `Commit ${letter}`,
      authorLogin: 'mona',
      committedAt: AT,
      ...change,
    },
  };
}

function revision(letter: string, number: number, change: Partial<RevisionRow> = {}): RevisionRow {
  return {
    head: head(letter),
    number,
    pushedAt: { kind: 'unknown' },
    forced: false,
    pusher: null,
    rebased: false,
    available: true,
    ...change,
  };
}

const none: RowsContext = { sidebar: undefined, revisions: [], author: undefined };

/** The rows of `items` past the description. */
function rowsAfter(items: Item[], context: Partial<RowsContext> = {}): Row[] {
  return rowsOf(timeline(items), REPOSITORY, { ...none, ...context }).slice(1);
}

/** The one event row `item` makes, as a sentence. */
function said(item: Item): string {
  const [row] = rowsAfter([item]);
  if (row?.kind !== 'event') throw new Error(`Not an event: ${row?.kind}`);
  return sentence(row.parts);
}

/** The links in the rows `item` makes. */
function linksOf(item: Item) {
  return rowsAfter([item]).flatMap((row) =>
    row.kind === 'event' ? row.parts.filter((part) => part.kind === 'link') : [],
  );
}

/** A mention of the pull request from issue #7 in `repository`. */
function mention(repository: string): Item {
  return {
    kind: 'crossReference',
    event: event(),
    source: {
      kind: 'issue',
      repository,
      number: 7,
      title: 'Cache misses',
      url: `https://github.com/${repository}/issues/7`,
    },
    willClose: false,
  };
}

function sidebarOf(change: Partial<Sidebar>): Sidebar {
  return { isDraft: false, labels: [], requested: [], reviews: [], assignees: [], ...change };
}

/** A force-push of `branch` from `before`'s head to `after`'s, by `login`. */
function force(
  before: string,
  after: string,
  { branch = 'head', login }: { branch?: 'head' | 'base'; login?: string } = {},
): Extract<Item, { kind: 'forcePushed' }> {
  return {
    kind: 'forcePushed',
    event: event(login),
    branch,
    before: head(before),
    after: head(after),
  };
}

/** An event by `login`, `seconds` after `AT`. */
function eventAt(seconds: number, login = 'ravi-k') {
  const at = new Date(Date.parse(AT) + seconds * 1000).toISOString().replace('.000Z', 'Z');
  return { actor: user(login), at };
}

/** A merge into `main`, `seconds` after `AT`. */
function merged(seconds: number): Item {
  return { kind: 'merged', event: eventAt(seconds), commit: head('f'), into: 'main' };
}

/** A close by `login`, `seconds` after `AT`. */
function closed(seconds: number, login?: string): Item {
  return { kind: 'closed', event: eventAt(seconds, login) };
}

/** A reopen, `seconds` after `AT`. */
function reopened(seconds: number): Item {
  return { kind: 'reopened', event: eventAt(seconds) };
}

/** The label `name` added or removed by `login`, `seconds` after `AT`. */
function label(name: string, seconds = 0, { added = true, login = 'ravi-k' } = {}): Item {
  return { kind: 'label', event: eventAt(seconds, login), name, color: '2700af', added };
}

/** Someone asked for a review: `login`, or a team the account can't see. */
function asked(login?: string): Item {
  return {
    kind: 'reviewRequest',
    event: event(),
    reviewer: login === undefined ? undefined : { kind: 'account', login, type: 'User' },
    added: true,
  };
}

/** Someone assigned, or unassigned: `login`. */
function assigned(login: string, added = true): Item {
  return { kind: 'assignment', event: event(), assignee: user(login), added };
}

/** The pull request taken out of the merge queue, for `reason`. */
function dequeued(reason: string): Item {
  return { kind: 'mergeQueue', event: event(), added: false, reason };
}

/** The review `PRR_1` by mona, an approval of `letter`'s commit at `AT` unless `change` says. */
function review(
  letter: string,
  change: Partial<Extract<Item, { kind: 'review' }>['review']> = {},
): Item {
  return {
    kind: 'review',
    review: {
      id: 'PRR_1',
      author: user('mona'),
      body: '',
      state: 'APPROVED',
      createdAt: AT,
      submittedAt: AT,
      url: 'https://github.com/rozed-dev/e2e/pull/23#pullrequestreview-1',
      hidden: false,
      commit: head(letter),
      comments: 0,
      ...change,
    },
  };
}

/** The keys of the rows `items` make past the description. */
function keysOf(items: Item[]): string[] {
  return rowsAfter(items).map((row) => row.key);
}

/**
 * The revision a review at `AT` says it was on, GitHub naming r2's commit, made at `committedAt`,
 * and Lo knowing `change` of r2.
 */
function reviewedOn(committedAt: string, change: Partial<RevisionRow> = {}): number | undefined {
  const rows = rowsAfter([commit('a'), review('b'), commit('b', { committedAt })], {
    revisions: [revision('a', 1), revision('b', 2, change)],
  });
  return rows.find((row) => row.kind === 'review')?.revision;
}

/** Each row `items` make past the description, as its sentence or its kind. */
function shown(items: Item[]): string[] {
  return rowsAfter(items).map((row) => (row.kind === 'event' ? sentence(row.parts) : row.kind));
}

describe('rowsOf', () => {
  it('starts with the description, then a note of what was left out', () => {
    const rows = rowsOf(timeline([], { leftOut: 120 }), REPOSITORY, {
      ...none,
      sidebar: {
        isDraft: true,
        labels: [{ name: 'api', color: '2700af' }],
        requested: [],
        reviews: [],
        assignees: [],
      },
    });
    expect(rows).toEqual([
      expect.objectContaining({
        kind: 'description',
        author: { login: 'mona', type: 'User' },
        body: 'Adds the cache.',
        draft: true,
        labels: [{ name: 'api', color: '2700af' }],
      }),
      { kind: 'older', key: 'older', count: 120, reading: false },
    ]);
  });

  it('says the older items are being read while the newest page is drawn', () => {
    const rows = rowsOf(timeline([], { leftOut: 120 }), REPOSITORY, { ...none, reading: true });
    expect(rows.at(-1)).toEqual({ kind: 'older', key: 'older', count: 120, reading: true });
  });

  it('groups commits into one push, split where a revision ends, each with its checks', () => {
    const rows = rowsAfter(
      [
        commit('a'),
        commit('b', { checks: 'FAILURE' }),
        commit('c'),
        commit('d', { checks: 'SUCCESS', authorLogin: undefined, authorName: 'Mona' }),
      ],
      { revisions: [revision('b', 1, { pusher: 'ravi-k' }), revision('d', 2)] },
    );
    expect(rows).toEqual([
      {
        kind: 'push',
        key: 'c0',
        also: ['c1'],
        actor: user('ravi-k'),
        at: AT,
        commits: [
          { oid: head('a'), headline: 'Commit a' },
          { oid: head('b'), headline: 'Commit b' },
        ],
        revision: 1,
      },
      {
        kind: 'checks',
        key: `checks:${head('b')}`,
        state: 'failed',
        oid: head('b'),
        revision: 1,
      },
      {
        kind: 'push',
        key: 'c2',
        also: ['c3'],
        actor: user('Mona'),
        at: AT,
        commits: [
          { oid: head('c'), headline: 'Commit c' },
          { oid: head('d'), headline: 'Commit d' },
        ],
        revision: 2,
      },
      {
        kind: 'checks',
        key: `checks:${head('d')}`,
        state: 'passed',
        oid: head('d'),
        revision: 2,
      },
    ]);
  });

  it('names a bot one way, whoever names it, and says that it’s a bot', () => {
    const renovate = { login: 'renovate', type: 'Bot' };
    const rows = rowsAfter([
      commit('a', { authorLogin: undefined, authorName: 'renovate[bot]' }),
      { ...force('a', 'b'), event: { actor: renovate, at: AT } },
      { kind: 'closed', event: { actor: renovate, at: AT } },
    ]);
    const [push, forced, closing] = rows;
    expect(push).toMatchObject({ kind: 'push', actor: renovate });
    expect(forced).toMatchObject({ kind: 'forcePush', actor: renovate });
    const words = { kind: 'text', text: ' closed this' };
    expect(closing).toMatchObject({
      parts: [{ kind: 'name', name: 'renovate', bot: true }, words],
    });
  });

  it('says when a post was last edited, if it was', () => {
    const { description } = timeline([]);
    const edited = timeline([review('a'), review('a', { lastEditedAt: LATER })], {
      description: { ...description, lastEditedAt: LATER },
    });
    expect(rowsOf(edited, REPOSITORY, none)).toMatchObject([
      { kind: 'description', at: AT, edited: LATER },
      { kind: 'review', at: AT, edited: undefined },
      { kind: 'review', at: AT, edited: LATER },
    ]);
  });

  it('splits pushes by the revisions they made, and by none before those are known', () => {
    const items = [commit('a'), commit('b'), commit('c')];
    expect(rowsAfter(items)).toEqual([
      expect.objectContaining({ kind: 'push', key: 'c0', revision: undefined }),
    ]);
    const revisions = [revision('a', 1), revision('c', 2)];
    expect(rowsAfter(items, { revisions }).map((row) => row.key)).toEqual(['c0', 'c1']);
  });

  it('ends a push at the next row, and leaves out what has none', () => {
    const rows = rowsAfter([
      commit('a'),
      { kind: 'other', typename: 'SubscribedEvent' },
      commit('b'),
      { kind: 'closed', event: event() },
      commit('c', { checks: 'SOMETHING_NEW' }),
    ]);
    expect(rows.map((row) => [row.kind, row.key])).toEqual([
      ['push', 'c0'],
      ['event', 'c3'],
      ['push', 'c4'],
    ]);
  });

  describe('a merge', () => {
    it('shows once, without the close GitHub records with it a moment later', () => {
      expect(shown([commit('a'), merged(0), closed(1)])).toEqual([
        'push',
        'ravi-k merged fffffff into main',
      ]);
    });

    it('shows once when GitHub lists its close first, at the same moment', () => {
      expect(shown([closed(0), merged(0)])).toEqual(['ravi-k merged fffffff into main']);
    });

    it('shows without the merge queue taking the pull request out as it merged it', () => {
      expect(shown([dequeued('merged'), merged(0)])).toEqual(['ravi-k merged fffffff into main']);
      expect(shown([dequeued('failed checks'), merged(0)])).toEqual([
        'ravi-k removed this from the merge queue: failed checks',
        'ravi-k merged fffffff into main',
      ]);
    });

    it('keeps a close that a reopen followed, before the merge', () => {
      expect(shown([closed(-600), reopened(-300), merged(0), closed(1)])).toEqual([
        'ravi-k closed this',
        'ravi-k reopened this',
        'ravi-k merged fffffff into main',
      ]);
    });

    it('keeps a close that isn’t at the merge’s moment', () => {
      expect(shown([closed(-600, 'mona'), merged(0)])).toEqual([
        'mona closed this',
        'ravi-k merged fffffff into main',
      ]);
    });
  });

  it('keeps every close of a pull request that wasn’t merged, closed again after a reopen too', () => {
    expect(shown([closed(0), reopened(60), closed(120, 'mona')])).toEqual([
      'ravi-k closed this',
      'ravi-k reopened this',
      'mona closed this',
    ]);
  });

  it('makes cards of comments, saying what GitHub lets you change, and submitted reviews, with the revision a review was on', () => {
    const rows = rowsAfter(
      [
        {
          kind: 'comment',
          comment: {
            id: 'IC_1',
            author: user('mona'),
            body: 'Thanks!',
            createdAt: AT,
            lastEditedAt: LATER,
            url: 'https://github.com/rozed-dev/e2e/pull/23#issuecomment-1',
            hidden: 'outdated',
            viewerCanUpdate: true,
            viewerCanDelete: false,
          },
        },
        {
          kind: 'review',
          review: {
            id: 'PRR_1',
            author: { login: 'lint-bot', type: 'Bot' },
            body: '',
            state: 'CHANGES_REQUESTED',
            createdAt: AT,
            submittedAt: AT,
            url: 'https://github.com/rozed-dev/e2e/pull/23#pullrequestreview-1',
            hidden: false,
            commit: head('a'),
            comments: 3,
          },
        },
        {
          kind: 'review',
          review: {
            id: 'PRR_2',
            author: user('ravi-k'),
            body: 'Not yet',
            state: 'PENDING',
            createdAt: AT,
            url: 'https://github.com/rozed-dev/e2e/pull/23#pullrequestreview-2',
            hidden: false,
            comments: 1,
          },
        },
      ],
      { revisions: [revision('a', 1)] },
    );
    expect(rows).toEqual([
      expect.objectContaining({
        kind: 'comment',
        // Not its cursor, which one a write answered with doesn't have yet.
        key: 'IC_1',
        id: 'IC_1',
        at: AT,
        edited: LATER,
        byAuthor: true,
        hidden: 'outdated',
        author: { login: 'mona', type: 'User' },
        canUpdate: true,
        canDelete: false,
      }),
      expect.objectContaining({
        kind: 'review',
        key: 'PRR_1',
        id: 'PRR_1',
        verdict: 'changes',
        revision: 1,
        comments: 3,
        author: { login: 'lint-bot', type: 'Bot' },
      }),
    ]);
  });

  it('offers to compare a force-push’s revisions only when both are there, in order', () => {
    const view = [revision('a', 1), revision('b', 2), revision('c', 3, { available: false })];
    const forced = (item: Item) => {
      const [row] = rowsAfter([item], { revisions: view });
      return row?.kind === 'forcePush' && [row.revision, row.compare];
    };
    expect(forced(force('a', 'b'))).toEqual([
      2,
      { from: { number: 1, head: head('a') }, to: { number: 2, head: head('b') } },
    ]);
    expect(forced(force('b', 'a'))).toEqual([1, undefined]);
    expect(forced(force('b', 'c'))).toEqual([3, undefined]);
    // Lo's revisions are the head branch's.
    expect(forced(force('a', 'b', { branch: 'base' }))).toEqual([undefined, undefined]);
  });
});

describe('what one person does at once', () => {
  it('is one row of the labels they added and removed, in order, at the last one’s time', () => {
    const rows = rowsAfter([
      label('api'),
      label('cache', 1),
      { kind: 'other', typename: 'SubscribedEvent' },
      label('stale', 2, { added: false }),
      label('ready', 600),
    ]);
    expect(rows).toEqual([
      expect.objectContaining({
        kind: 'event',
        key: 'c0',
        also: ['c1', 'c3', 'c4'],
        glyph: 'tag',
        at: eventAt(600).at,
      }),
    ]);
    expect(shown([label('api'), label('cache', 1), label('stale', 2, { added: false })])).toEqual([
      'ravi-k added api cache and removed stale',
    ]);
  });

  it('ends ten minutes after the first, and at anyone or anything else', () => {
    expect(
      shown([
        label('one'),
        label('two', 601),
        label('three', 602, { login: 'mona' }),
        asked('jun'),
        label('four', 604, { login: 'mona' }),
        reopened(605),
        label('five', 606, { login: 'mona' }),
      ]),
    ).toEqual([
      'ravi-k added one',
      'ravi-k added two',
      'mona added three',
      'ravi-k asked jun for a review',
      'mona added four',
      'ravi-k reopened this',
      'mona added five',
    ]);
  });

  it('names those asked for a review or assigned, and counts the teams the account can’t see', () => {
    expect(shown([asked('jun'), asked(), asked('tess'), asked(), asked('mira')])).toEqual([
      'ravi-k asked jun, tess, mira and 2 teams for a review',
    ]);
    expect(shown([asked(), asked('jun')])).toEqual(['ravi-k asked jun and a team for a review']);
    expect(shown([assigned('ravi-k'), assigned('mona'), assigned('jun', false)])).toEqual([
      'ravi-k self-assigned this, assigned mona and unassigned jun',
    ]);
  });

  it('is one row of their force-pushes with nothing between, comparing the first with the last', () => {
    const view = [revision('a', 1), revision('b', 2), revision('c', 3)];
    const rows = rowsAfter([force('a', 'b'), force('b', 'c')], { revisions: view });
    const [r1, r2, r3] = ['a', 'b', 'c'].map((letter, at) => ({
      number: at + 1,
      head: head(letter),
    }));
    expect(rows).toEqual([
      expect.objectContaining({
        kind: 'forcePush',
        key: 'c0',
        also: ['c1'],
        before: head('a'),
        after: head('c'),
        revision: 3,
        compare: { from: r1, to: r3 },
        pushes: [
          expect.objectContaining({ revision: 2, compare: { from: r1, to: r2 } }),
          expect.objectContaining({ revision: 3, compare: { from: r2, to: r3 } }),
        ],
      }),
    ]);
    expect(keysOf([force('a', 'b'), force('b', 'c', { login: 'mona' })])).toEqual(['c0', 'c1']);
    expect(keysOf([force('a', 'b'), force('b', 'c', { branch: 'base' })])).toEqual(['c0', 'c1']);
    expect(keysOf([force('a', 'b'), reopened(0), force('b', 'c')])).toEqual(['c0', 'c1', 'c2']);
  });

  it('has the commits a force-push brought in its row, with their checks after it', () => {
    const rows = rowsAfter([
      force('a', 'b'),
      commit('c'),
      commit('d', { checks: 'SUCCESS' }),
      force('b', 'd'),
      force('d', 'e'),
    ]);
    expect(rows).toEqual([
      expect.objectContaining({
        kind: 'forcePush',
        key: 'c0',
        also: ['c3', 'c1', 'c2'],
        before: head('a'),
        after: head('d'),
        commits: [
          { oid: head('c'), headline: 'Commit c' },
          { oid: head('d'), headline: 'Commit d' },
        ],
      }),
      expect.objectContaining({ kind: 'checks', key: `checks:${head('d')}` }),
      // Those commits aren't what the next one brought.
      expect.objectContaining({ kind: 'forcePush', key: 'c4', also: [], commits: [] }),
    ]);
    // Commits pushed before it are a push of their own.
    expect(shown([commit('a'), force('b', 'c')])).toEqual(['push', 'forcePush']);
    expect(shown([commit('b'), force('a', 'b', { branch: 'base' })])).toEqual([
      'push',
      'forcePush',
    ]);
  });

  it('is found by any of the items it stands for', () => {
    const rows = rowsAfter([label('api'), label('cache', 1), reopened(2)]);
    expect(['c0', 'c1', 'c2', 'c3'].map((key) => rowNamed(rows, key)?.key)).toEqual([
      'c0',
      'c0',
      'c2',
      undefined,
    ]);
  });
});

describe('a review', () => {
  it('says the revision there was, not one that came after it, which GitHub moves approvals to', () => {
    expect(reviewedOn(eventAt(163).at)).toBe(1);
    expect(reviewedOn(AT)).toBe(2);
    // Its author's clock is fast: the push came first.
    const pushed = Date.parse(AT) - 60_000;
    expect(reviewedOn(eventAt(163).at, { pushedAt: { kind: 'exact', at: pushed } })).toBe(2);
  });

  it('says what it said before it was dismissed, and that it was', () => {
    const dismissal: Item = {
      kind: 'reviewDismissed',
      event: event(),
      review: 'PRR_1',
      reviewer: user('mona'),
      previousState: 'APPROVED',
    };
    const [dismissed] = rowsAfter([review('a', { state: 'DISMISSED' }), dismissal]);
    expect(dismissed).toMatchObject({ verdict: 'approved', dismissed: true });
    // The event that says what it was can be among those left out.
    const [unknown] = rowsAfter([review('a', { state: 'DISMISSED' })]);
    expect(unknown).toMatchObject({ verdict: 'commented', dismissed: true });
    expect(rowsAfter([review('a')])[0]).toMatchObject({ verdict: 'approved', dismissed: false });
  });
});

describe('the words of an event', () => {
  it('says labels, assignments and review requests', () => {
    expect(said({ kind: 'label', event: event(), name: 'api', color: '2700af', added: true })).toBe(
      'ravi-k added api',
    );
    expect(said({ kind: 'label', event: event(), name: 'api', added: false })).toBe(
      'ravi-k removed api',
    );
    expect(
      said({ kind: 'assignment', event: event(), assignee: user('ravi-k'), added: true }),
    ).toBe('ravi-k self-assigned this');
    expect(said({ kind: 'assignment', event: event(), assignee: user('mona'), added: false })).toBe(
      'ravi-k unassigned mona',
    );
    expect(
      said({
        kind: 'reviewRequest',
        event: event(),
        reviewer: { kind: 'team', slug: 'rozed-dev/core' },
        added: true,
      }),
    ).toBe('ravi-k asked rozed-dev/core for a review');
    // A team the account can't see.
    expect(said({ kind: 'reviewRequest', event: event(), added: false })).toBe(
      'ravi-k removed the review request for a team',
    );
  });

  it('names a mention’s repository only when it’s another', () => {
    expect(said(mention(REPOSITORY))).toBe('ravi-k mentioned this in #7 Cache misses');
    expect(said(mention('rozed-dev/other'))).toBe(
      'ravi-k mentioned this in rozed-dev/other#7 Cache misses',
    );
    const [row] = rowsAfter([mention('rozed-dev/other')]);
    expect(row).toMatchObject({ url: 'https://github.com/rozed-dev/other/issues/7' });
  });

  it('links a mention to where it was made, and a merge to its commit', () => {
    expect(linksOf(mention('rozed-dev/other'))).toEqual([
      {
        kind: 'link',
        url: 'https://github.com/rozed-dev/other/issues/7',
        code: 'rozed-dev/other#7',
        title: 'Cache misses',
      },
    ]);
    expect(linksOf(merged(0))).toEqual([
      {
        kind: 'link',
        url: `https://github.com/rozed-dev/e2e/commit/${head('f')}`,
        code: 'fffffff',
      },
    ]);
  });

  it('says merges, the merge queue, closing and drafts, each in its tone', () => {
    const cases: [Item, string, string][] = [
      [
        { kind: 'merged', event: event(), commit: head('f'), into: 'main' },
        'ravi-k merged fffffff into main',
        'merged',
      ],
      [
        { kind: 'mergeQueue', event: event(), added: false, reason: 'Checks failed' },
        'ravi-k removed this from the merge queue: Checks failed',
        'warn',
      ],
      [{ kind: 'closed', event: event() }, 'ravi-k closed this', 'fail'],
      [{ kind: 'reopened', event: event() }, 'ravi-k reopened this', 'ok'],
      [
        { kind: 'draft', event: event(), draft: false },
        'ravi-k marked this as ready for review',
        'neutral',
      ],
      [
        { kind: 'deployed', event: event(), environment: 'staging', state: 'FAILURE' },
        'ravi-k deployed to staging · Failed',
        'fail',
      ],
      [
        { kind: 'deploymentChanged', event: event(), environment: 'staging', state: 'SUCCESS' },
        'The deployment to staging is now active',
        'ok',
      ],
    ];
    for (const [item, words, tone] of cases) {
      const [row] = rowsAfter([item]);
      expect(row?.kind === 'event' && [sentence(row.parts), row.tone]).toEqual([words, tone]);
    }
  });

  it('says base changes, dismissals, auto-merge and stacks', () => {
    expect(
      said({ kind: 'baseChanged', event: event(), from: 'feat', to: 'main', how: 'automatic' }),
    ).toBe('GitHub changed the base branch from feat to main');
    expect(
      said({
        kind: 'reviewDismissed',
        event: event(),
        reviewer: user('mona'),
        message: 'Stale',
        previousState: 'APPROVED',
      }),
    ).toBe('ravi-k dismissed mona’s review: Stale');
    expect(said({ kind: 'autoMerge', event: event(), change: { kind: 'enabledSquash' } })).toBe(
      'ravi-k turned on auto-merge, squashing',
    );
    expect(said({ kind: 'stack', event: event(), number: 4, added: true })).toBe(
      'ravi-k added this to GitHub stack #4',
    );
    expect(said({ kind: 'closed', event: { at: AT } })).toBe('ghost closed this');
  });
});

/** What the card shows beside Jun once their reviews said `states`, in order, after someone else's. */
function besideJun(...states: string[]): string[] {
  const reviews = states.map((state, at) =>
    review('a', { id: `R_${at}`, author: user('Jun'), state }),
  );
  const latest = [{ author: user('jun'), state: states.at(-1)! }];
  const others = review('a', { author: user('ravi-k'), state: 'CHANGES_REQUESTED' });
  const { items } = timeline([others, ...reviews]);
  return reviewersOf(sidebarOf({ reviews: latest }), 'mona', items).map(({ state }) => state);
}

describe('reviewersOf', () => {
  it('lists each reviewer’s latest review, then those asked, leaving out the author', () => {
    expect(
      reviewersOf(
        sidebarOf({
          reviews: [
            { author: user('mona'), state: 'COMMENTED' },
            { author: user('ravi-k'), state: 'CHANGES_REQUESTED' },
            { author: user('Ravi-K'), state: 'APPROVED' },
            { author: { login: 'lint-bot', type: 'Bot' }, state: 'COMMENTED' },
            { author: user('jun'), state: 'PENDING' },
          ],
          requested: [
            { kind: 'account', login: 'lint-bot', type: 'Bot' },
            { kind: 'team', slug: 'rozed-dev/core' },
            { kind: 'hiddenTeam' },
          ],
        }),
        'mona',
        [],
      ),
    ).toEqual([
      { person: { login: 'Ravi-K', type: 'User' }, state: 'approved' },
      { person: { login: 'lint-bot', type: 'Bot' }, state: 'requested' },
      { person: { login: 'rozed-dev/core', type: 'Team' }, state: 'requested' },
    ]);
  });

  it('lists nobody before the sidebar is read', () => {
    expect(reviewersOf(undefined, 'mona', [])).toEqual([]);
  });

  it('keeps a reviewer’s verdict through a comment of theirs after it, but not one dismissed', () => {
    expect(besideJun('APPROVED', 'COMMENTED')).toEqual(['approved']);
    expect(besideJun('APPROVED', 'CHANGES_REQUESTED', 'COMMENTED', 'COMMENTED')).toEqual([
      'changes',
    ]);
    expect(besideJun('COMMENTED')).toEqual(['commented']);
    expect(besideJun('APPROVED', 'DISMISSED', 'COMMENTED')).toEqual(['commented']);
    expect(besideJun('APPROVED', 'DISMISSED')).toEqual(['dismissed']);
  });
});
