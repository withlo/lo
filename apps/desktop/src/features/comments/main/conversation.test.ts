// Writing on a pull request itself, from main: a comment there posts at once, in its turn, joining
// no review (`writer.test.ts` settles one whose answer was lost); your comments there are edited
// only over the text the edit started from, and deleted only as the question showed them, each
// read afresh from the timeline first, and settled the same way when GitHub's answer is lost.
// Nothing is ever sent again by itself.

import {
  type CommentId,
  GithubError,
  type PendingReviewRead,
  type PollEvent,
  PullRef,
  type PullRequestTimeline,
  type ReviewWriteRefusal,
} from '@lo/github';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { openDatabase } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import { writtenIn, type PullTabInfo } from '../../tab/service.ts';
import type { ActsView, DraftPlaceRow, DraftsView, EditPlaceRow } from '../contract.ts';
import { pullCommentIn } from './conversation.ts';
import { DraftStore } from './drafts.ts';
import { PressedStore } from './pressed.ts';
import { Writer, type WriterPoller } from './writer.ts';

// The feature's migrations, named by their paths in the app, as main finds them.
const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/comments/'), sql]),
);

const HEAD = 'a'.repeat(40);
const MINE = 'IC_1';
const ON_PULL: DraftPlaceRow = { kind: 'conversation' };
const EDIT: EditPlaceRow = { kind: 'edit', thread: null, comment: MINE };

/** #94's view `t1`, on screen at `HEAD` as rozed-bot. */
function info(): PullTabInfo {
  return {
    id: 't1',
    repository: { owner: 'rozed-dev', name: 'e2e' },
    number: 94,
    acting: { kind: 'account', login: 'rozed-bot' },
    head: { fork: null, forked: false },
    state: 'open',
    shown: HEAD,
    latest: HEAD,
    provisional: false,
    local: { kind: 'waiting' },
    compareFrom: undefined,
    drawn: true,
    run: undefined,
  };
}

/** A comment on the pull request itself, as the timeline holds it. */
interface Said {
  id: string;
  author?: string | null;
  body: string;
  createdAt?: string;
  canUpdate?: boolean;
  canDelete?: boolean;
}

/** The timeline's items, as GitHub's query answers them, holding `comments`, oldest first. */
function edges(comments: readonly Said[]) {
  return comments.map((each, at) => {
    const author = each.author === undefined ? 'rozed-bot' : each.author;
    return {
      cursor: `c${at}`,
      node: {
        __typename: 'IssueComment',
        id: each.id,
        author: author === null ? null : { __typename: 'User', login: author },
        body: each.body,
        createdAt: each.createdAt ?? new Date().toISOString(),
        lastEditedAt: null,
        url: `https://github.com/rozed-dev/e2e/pull/94#issuecomment-${at}`,
        isMinimized: false,
        minimizedReason: null,
        viewerCanUpdate: each.canUpdate ?? author === 'rozed-bot',
        viewerCanDelete: each.canDelete ?? author === 'rozed-bot',
      },
    };
  });
}

/** The timeline as a read of it holds `comments`, with `leftOut` older items it left out. */
function timelineOf(comments: readonly Said[], leftOut = 0): PullRequestTimeline {
  return {
    description: {
      author: undefined,
      body: '',
      createdAt: '2026-11-13T10:00:00Z',
      lastEditedAt: undefined,
    },
    items: edges(comments).map(({ cursor, node }) => ({
      cursor,
      item: {
        kind: 'comment' as const,
        comment: {
          id: node.id,
          author: node.author ? { login: node.author.login, type: 'User' as const } : undefined,
          body: node.body,
          createdAt: node.createdAt,
          lastEditedAt: undefined,
          url: node.url,
          hidden: undefined,
          viewerCanUpdate: node.viewerCanUpdate,
          viewerCanDelete: node.viewerCanDelete,
        },
      },
    })),
    leftOut,
    count: comments.length + leftOut,
    shownUpdatedAt: '2026-11-13T11:00:00Z',
    readInFullAt: '2026-11-13T11:00:00Z',
  };
}

type Answer = undefined | string | ReviewWriteRefusal | Error;

/** What a write the fake poller was asked to send was. */
type Asked =
  | { kind: 'post'; pull: string; body: string }
  | { kind: 'edit'; comment: CommentId; body: string }
  | { kind: 'delete'; comment: CommentId };

/**
 * An account's poller whose writes take the next of `answers`, whose timeline as last read holds
 * `timeline.held`, and whose fresh reads of it find `timeline.now`, with `leftOut` older items.
 */
function poller(answers: Answer[]) {
  const sent: Asked[] = [];
  const afresh: string[] = [];
  const timeline: { held: Said[]; now: Said[] | Error; leftOut: number } = {
    held: [{ id: MINE, body: 'Looks right.', createdAt: '2026-11-13T11:00:00Z' }],
    now: [],
    leftOut: 0,
  };
  /** How far GitHub's clock is ahead of this computer's, as the client last heard it. */
  const clock: { ahead: number | undefined } = { ahead: undefined };
  const listeners = new Set<(event: PollEvent) => void>();
  const client = {
    githubAhead: () => clock.ahead,
    graphqlWithErrors(_document: unknown, { ids }: { ids?: readonly string[] }) {
      const { now, leftOut } = timeline;
      if (now instanceof Error) return Promise.reject(now);
      if (ids) {
        // By ID, each is found however many are left out.
        const nodes = ids.map((id) => now.find((said) => said.id === id) ?? null);
        const errors = nodes.flatMap((node, at) =>
          node ? [] : [{ type: 'NOT_FOUND', path: ['nodes', at], message: 'gone' }],
        );
        const repository = { pullRequest: { id: 'PR_94' } };
        return Promise.resolve({ data: { repository, nodes }, errors });
      }
      const pullRequest = {
        author: { __typename: 'User', login: 'mona' },
        body: 'Adds the cache.',
        createdAt: '2026-11-13T10:00:00Z',
        lastEditedAt: null,
        timelineEvents: { updatedAt: '2026-11-13T11:00:00Z' },
        timelineItems: {
          edges: edges(now),
          filteredCount: now.length + leftOut,
          pageInfo: { hasPreviousPage: leftOut > 0, startCursor: 'c0' },
        },
      };
      return Promise.resolve({ data: { repository: { pullRequest } }, errors: [] });
    },
  };
  const answer = <T>(asked: Asked): Promise<T> => {
    sent.push(asked);
    const next = answers.shift();
    if (next instanceof Error) return Promise.reject(next);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each test answers in kind.
    return Promise.resolve(next as T);
  };
  const pending: PendingReviewRead = { kind: 'read', review: undefined };
  const fake = {
    pullRequest: () => ({ details: { id: 'PR_94', headRefOid: HEAD } }),
    cachedRead: (_pull: PullRef, kind: { name: string }) =>
      kind.name === 'Timeline'
        ? { value: timelineOf(timeline.held), fetchedAt: 0 }
        : { value: pending, fetchedAt: 0 },
    addConversationComment: (_pull: PullRef, pull: string, body: string) =>
      answer({ kind: 'post', pull, body }),
    editComment: (_pull: PullRef, comment: CommentId, body: string) =>
      answer({ kind: 'edit', comment, body }),
    deleteComment: (_pull: PullRef, comment: CommentId) => answer({ kind: 'delete', comment }),
    readAfresh(_pull: PullRef, kind: { name: string }) {
      afresh.push(kind.name);
      return { read: 1, generation: afresh.length };
    },
    readSince: () => ({ kind: 'stale' }),
    took: () => {},
    readOnce: <T>(request: (made: typeof client) => Promise<T>): Promise<T> => request(client),
    onEvent(listener: (event: PollEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are read.
    poller: fake as unknown as WriterPoller,
    sent,
    afresh,
    timeline,
    clock,
    /** The poller read something, as it tells its listeners. */
    read() {
      for (const listener of listeners) {
        listener({ kind: 'read', pull: new PullRef('rozed-dev', 'e2e', 94), name: 'PushHistory' });
      }
    },
  };
}

function writer(fake: ReturnType<typeof poller>, database = fresh()) {
  const view = info();
  const published: DraftsView[] = [];
  const acts: ActsView[] = [];
  const drafts = new DraftStore(database);
  const made = new Writer({
    poller: () => Promise.resolve(fake.poller),
    view: (id) => (id === view.id ? view : undefined),
    written: (id, login) => (id === view.id ? writtenIn(view, login) : undefined),
    drafts,
    pressed: new PressedStore(database),
    publish: (each) => published.push(each),
    publishActs: (each) => acts.push(each),
    log: () => {},
    settleAfter: 10_000,
    readWait: 60_000,
  });
  made.follow(view.id);
  const last = () => published.at(-1)?.drafts ?? [];
  const stands = () => acts.at(-1)?.acts ?? [];
  return { made, last, stands, database };
}

/** A database with the feature's tables. */
function fresh() {
  const database = openDatabase(':memory:');
  migrate(database, migrations);
  return database;
}

/** An error whose answer was lost: the write may have gone. */
function lost(): GithubError {
  return new GithubError({ kind: 'network', failure: 'lost', message: 'reset' });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('commenting on the pull request', () => {
  test('posts at once, however it was sent, joining no review, naming its copy, and the draft goes', async () => {
    const fake = poller(['IC_2']);
    const { made, last } = writer(fake);
    made.save('t1', 'rozed-bot', ON_PULL, 'Ship it.');
    expect(last()).toMatchObject([{ place: ON_PULL, text: 'Ship it.' }]);
    expect(await made.send('t1', ON_PULL, 'Ship it.', 'review')).toEqual({
      kind: 'sent',
      pending: false,
      joined: false,
      thread: null,
      landedOn: null,
      comment: 'IC_2',
    });
    expect(fake.sent).toEqual([{ kind: 'post', pull: 'PR_94', body: 'Ship it.' }]);
    expect(last()).toEqual([]);
  });
});

describe('when a comment was sent, by GitHub’s clock', () => {
  /** When the comments are sent, by this computer's clock. */
  const NOW = Date.parse('2026-11-13T12:00:00Z');

  test.each([
    ['ahead of', -60_000],
    ['behind', 60_000],
  ])(
    'with this computer’s clock a minute %s GitHub’s, a draft marked sent says when by GitHub’s',
    async (_, ahead) => {
      vi.useFakeTimers({ now: NOW });
      const fake = poller([lost()]);
      fake.clock.ahead = ahead;
      const { made, last } = writer(fake);
      made.save('t1', 'rozed-bot', ON_PULL, 'Ship it.');
      expect(await made.send('t1', ON_PULL, 'Ship it.', 'review')).toEqual({ kind: 'lost' });
      await vi.advanceTimersByTimeAsync(0);
      expect(last()).toMatchObject([{ sent: 'Ship it.', sentAt: NOW + ahead }]);
    },
  );

  test.each([
    ['ahead of', -60_000],
    ['behind', 60_000],
  ])(
    'with this computer’s clock a minute %s GitHub’s, an edit GitHub answered says when by GitHub’s',
    async (_, ahead) => {
      vi.useFakeTimers({ now: NOW });
      const fake = poller([undefined]);
      fake.clock.ahead = ahead;
      const { made } = writer(fake);
      await made.editing('t1', EDIT, 'Looks right.');
      made.save('t1', 'rozed-bot', EDIT, 'Mine.');
      fake.timeline.now = [{ id: MINE, body: 'Looks right.' }];
      expect(await made.edit('t1', EDIT, 'Mine.')).toEqual({ kind: 'done', editedAt: NOW + ahead });
    },
  );

  test('the first comment since Lo started names its copy, though Lo doesn’t know GitHub’s clock yet', async () => {
    const fake = poller(['IC_2']);
    const { made } = writer(fake);
    made.save('t1', 'rozed-bot', ON_PULL, 'Ship it.');
    expect(await made.send('t1', ON_PULL, 'Ship it.', 'review')).toMatchObject({
      kind: 'sent',
      comment: 'IC_2',
    });
  });

  test('with no answer yet to read GitHub’s clock from, a draft says when once its poller has read', async () => {
    vi.useFakeTimers({ now: NOW });
    const fake = poller([lost()]);
    const { made, last } = writer(fake);
    made.save('t1', 'rozed-bot', ON_PULL, 'Ship it.');
    expect(await made.send('t1', ON_PULL, 'Ship it.', 'review')).toEqual({ kind: 'lost' });
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject([{ sent: 'Ship it.', sentAt: null }]);
    fake.clock.ahead = 2_000;
    fake.read();
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject([{ sent: 'Ship it.', sentAt: NOW + 2_000 }]);
  });
});

describe('editing your comment on the pull request', () => {
  test('starts from GitHub’s text and saves only over it, read afresh from the timeline', async () => {
    const fake = poller([undefined]);
    const { made, last } = writer(fake);
    expect(await made.editing('t1', EDIT, 'Looks right.')).toEqual({ kind: 'done' });
    made.save('t1', 'rozed-bot', EDIT, 'Looks right to me.');
    fake.timeline.now = [{ id: MINE, body: 'Looks right.' }];
    expect(await made.edit('t1', EDIT, 'Looks right to me.')).toEqual({ kind: 'done' });
    expect(fake.sent).toEqual([
      { kind: 'edit', comment: { kind: 'conversation', id: MINE }, body: 'Looks right to me.' },
    ]);
    expect(last()).toEqual([]);
  });

  test('someone else’s comment isn’t started, and one changed or gone since keeps the text', async () => {
    const fake = poller([]);
    fake.timeline.held = [{ id: 'IC_0', author: 'ravi-k', body: 'Theirs.' }];
    const { made, last } = writer(fake);
    expect(await made.editing('t1', { ...EDIT, comment: 'IC_0' }, 'Theirs.')).toEqual({
      kind: 'refused',
      refusal: { kind: 'theirs', author: 'ravi-k' },
    });
    await made.editing('t1', EDIT, 'Looks right.');
    made.save('t1', 'rozed-bot', EDIT, 'Mine.');
    fake.timeline.now = [{ id: MINE, body: 'Edited elsewhere.' }];
    expect(await made.edit('t1', EDIT, 'Mine.')).toEqual({
      kind: 'refused',
      refusal: { kind: 'changed' },
    });
    fake.timeline.now = [];
    expect(await made.edit('t1', EDIT, 'Mine.')).toEqual({
      kind: 'refused',
      refusal: { kind: 'gone' },
    });
    expect(fake.sent).toEqual([]);
    expect(last()).toMatchObject([{ text: 'Mine.', base: 'Looks right.', sending: null }]);
    expect(fake.afresh).toEqual(['Timeline', 'Timeline']);
  });

  test('an answer that was lost is settled by the comment’s text in the timeline read after', async () => {
    vi.useFakeTimers();
    for (const [found, drafts] of [
      ['Mine.', []],
      ['Looks right.', [{ sending: 'notPosted', sent: null }]],
    ] as const) {
      const fake = poller([lost()]);
      const { made, last } = writer(fake);
      await made.editing('t1', EDIT, 'Looks right.');
      fake.timeline.now = [{ id: MINE, body: 'Looks right.' }];
      expect(await made.edit('t1', EDIT, 'Mine.')).toEqual({ kind: 'lost' });
      fake.timeline.now = [{ id: MINE, body: found }];
      await vi.advanceTimersByTimeAsync(30_000);
      expect(last()).toMatchObject(drafts);
      expect(fake.sent).toHaveLength(1);
    }
  });
});

describe('deleting your comment on the pull request', () => {
  const asked = { body: 'Looks right.', pending: false, onlyComment: false };

  test('goes only while the timeline read afresh has it as the question showed it', async () => {
    const fake = poller([undefined]);
    const { made } = writer(fake);
    fake.timeline.now = [{ id: MINE, body: 'Edited elsewhere.' }];
    expect(await made.remove('t1', null, MINE, asked)).toEqual({
      kind: 'refused',
      refusal: { kind: 'changed' },
    });
    expect(fake.sent).toEqual([]);
    fake.timeline.now = [{ id: MINE, body: 'Looks right.\r\n' }];
    expect(await made.remove('t1', null, MINE, asked)).toEqual({ kind: 'done' });
    expect(fake.sent).toEqual([{ kind: 'delete', comment: { kind: 'conversation', id: MINE } }]);
    // Deleted elsewhere since, there's nothing to send, and it's as asked.
    fake.timeline.now = [];
    expect(await made.remove('t1', null, MINE, asked)).toEqual({ kind: 'done' });
    expect(fake.sent).toHaveLength(1);
  });

  test('one posted just now that GitHub’s read doesn’t have yet is looked for again, twice', async () => {
    vi.useFakeTimers();
    const fake = poller([undefined]);
    const { made } = writer(fake);
    fake.timeline.held = [{ id: MINE, body: 'Looks right.', createdAt: new Date().toISOString() }];
    const removing = made.remove('t1', null, MINE, asked);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(fake.sent).toEqual([]);
    fake.timeline.now = [{ id: MINE, body: 'Looks right.' }];
    await vi.advanceTimersByTimeAsync(500);
    expect(await removing).toEqual({ kind: 'done' });
    expect(fake.sent).toHaveLength(1);
    // Still not there, it's gone, and nothing is sent.
    fake.timeline.now = [];
    const again = made.remove('t1', null, MINE, asked);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await again).toEqual({ kind: 'done' });
    expect(fake.sent).toHaveLength(1);
    // Posted ten seconds ago, it's gone at once.
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await made.remove('t1', null, MINE, asked)).toEqual({ kind: 'done' });
    expect(fake.sent).toHaveLength(1);
  });

  test('an answer that was lost is settled by whether GitHub has it after, however old it is', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    fake.timeline.leftOut = 300;
    const { made, stands } = writer(fake);
    fake.timeline.now = [{ id: MINE, body: 'Looks right.' }];
    expect(await made.remove('t1', null, MINE, asked)).toEqual({ kind: 'lost' });
    expect(stands()).toMatchObject([
      { thread: null, comment: MINE, change: 'delete', stands: 'checking' },
    ]);
    fake.timeline.now = [];
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stands()).toEqual([]);
    expect(fake.afresh).toEqual(['Timeline']);
    expect(fake.sent).toHaveLength(1);
  });
});

test('a comment the timeline may have left out, or sent with nothing in it, settles nothing', () => {
  const read = timelineOf([{ id: 'IC_9', body: 'Newer.' }], 3);
  expect(pullCommentIn(read, 'IC_9', 'Rozed-Bot')).toMatchObject({
    body: 'Newer.',
    viewerDidAuthor: true,
  });
  expect(() => pullCommentIn(read, MINE, 'rozed-bot')).toThrow(GithubError);
  // With nothing left out, it's gone.
  expect(pullCommentIn({ ...read, leftOut: 0 }, MINE, 'rozed-bot')).toBeUndefined();
  const and = (typename: string | undefined): PullRequestTimeline => ({
    ...read,
    leftOut: 0,
    items: [...read.items, { cursor: 'c9', item: { kind: 'other', typename } }],
  });
  expect(() => pullCommentIn(and(undefined), MINE, 'rozed-bot')).toThrow(GithubError);
  // One Lo shows nothing of is no comment.
  expect(pullCommentIn(and('PinnedEvent'), MINE, 'rozed-bot')).toBeUndefined();
});
