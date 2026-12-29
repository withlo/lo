// Acting on review threads from main: replying, resolving and unresolving, editing and deleting
// your comment. One write to a pull request goes at a time; an edit or a delete reads the comment
// afresh first; and a write whose answer was lost is never sent again by itself, but settled from a
// read made after it.

import {
  type CommentId,
  GithubError,
  type GraphQLError,
  type PendingReviewRead,
  type PollEvent,
  PullRef,
  type ReviewThread,
  type ReviewThreadList,
  type ReviewWrite,
  type ReviewWriteRefusal,
  type Sent,
  type Took,
} from '@lo/github';
import { afterEach, describe, expect, onTestFinished, test, vi } from 'vitest';

import { openDatabase } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import { writtenIn, type PullTabInfo } from '../../tab/service.ts';
import {
  actKey,
  type ActOutcome,
  type ActRow,
  type ActsView,
  type DraftsView,
  type EditPlaceRow,
  refusedAtOnce,
  type UnsaidAct,
  type Unsettled,
} from '../contract.ts';
import type { GoesWith } from '../service.ts';
import { changeRefused, sinceAsked } from './acting.ts';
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
const THREAD = 'PRRT_1';
const MINE = 'PRRC_1';

/** #94's view `t1`, on screen at `HEAD` as rozed-bot. */
function info(overrides: Partial<PullTabInfo> = {}): PullTabInfo {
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
    ...overrides,
  };
}

/** A comment as GitHub has it now, which a fresh read of it finds. */
interface Now {
  body: string;
  author?: string | null;
  state?: 'PENDING' | 'SUBMITTED';
  canUpdate?: boolean;
  canDelete?: boolean;
  /** How many comments its thread holds. */
  count?: number;
  resolved?: boolean;
}

/** Thread `THREAD` on src/backoff.ts line 2, with `comments`, oldest first. */
function thread(
  comments: { id: string; author: string; body: string; state?: 'PENDING' | 'SUBMITTED' }[],
  overrides: Partial<ReviewThread> = {},
): ReviewThread {
  return {
    id: THREAD,
    path: 'src/backoff.ts',
    subjectType: 'LINE',
    diffSide: 'RIGHT',
    startDiffSide: null,
    line: 2,
    startLine: null,
    originalLine: 2,
    originalStartLine: null,
    isOutdated: false,
    isResolved: false,
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    comments: {
      totalCount: comments.length,
      pageInfo: { hasNextPage: false, endCursor: null },
      nodes: comments.map((each) => ({
        id: each.id,
        author: { __typename: 'User', login: each.author },
        body: each.body,
        state: each.state ?? 'SUBMITTED',
        createdAt: '2026-11-13T11:00:00Z',
        url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
        isMinimized: false,
        minimizedReason: null,
        viewerCanUpdate: each.author === 'rozed-bot',
        viewerCanDelete: each.author === 'rozed-bot',
        commit: { oid: HEAD },
        originalCommit: { oid: HEAD },
        pullRequestReview: null,
      })),
    },
    ...overrides,
  };
}

type Answer =
  undefined | Sent | ReviewWriteRefusal | Error | Promise<undefined | ReviewWriteRefusal>;

/** What a write the fake poller was asked to send was. */
type Asked =
  | { kind: 'resolve'; thread: string; resolved: boolean }
  | { kind: 'edit'; comment: CommentId; body: string }
  | { kind: 'delete'; comment: CommentId }
  | { kind: 'review'; write: ReviewWrite };

/** Your pending review, or that you have none. */
type YourReview = Extract<PendingReviewRead, { kind: 'read' }>['review'];

/**
 * An account's poller whose writes take the next of `answers`, whose threads as last read are
 * `threads.held`, and whose fresh reads of a comment find `comments`, or nothing.
 */
function poller(answers: Answer[]) {
  const sent: Asked[] = [];
  const afresh: string[] = [];
  const readAt: number[] = [];
  const threads: { held: ReviewThreadList; now: ReviewThreadList | Error } = {
    held: {
      nodes: [thread([{ id: MINE, author: 'rozed-bot', body: 'Start higher?' }])],
      missing: 0,
    },
    now: { nodes: [], missing: 0 },
  };
  /** Your pending review as last read, and as a read of it made now finds it. */
  const reviews: { held: YourReview; now: YourReview } = { held: undefined, now: undefined };
  /** What a fresh read of each comment finds: an error to throw, or nothing for a comment gone. */
  const comments = new Map<string, Now | Error>();
  /** Whether the account can still see the pull request, which GitHub says it can't find if not. */
  const pull = { seen: true };
  /** What GitHub has by each of `ids`, with an error for one that's gone, or that it can't say of. */
  const byId = (ids: readonly string[]) => {
    const { now } = threads;
    if (now instanceof Error) return Promise.reject(now);
    if (!pull.seen) return Promise.reject(new GithubError({ kind: 'notFound', message: 'gone' }));
    const errors: GraphQLError[] = [];
    const nodes = ids.map((id, at) => {
      const isComment = comments.has(id) || id === MINE;
      const found = isComment ? comments.get(id) : now.nodes.find((each) => each?.id === id);
      if (found && !(found instanceof Error)) return isComment ? { id } : found;
      const unsaid = found instanceof Error || (!isComment && now.missing > 0);
      errors.push({ type: unsaid ? undefined : 'NOT_FOUND', path: ['nodes', at], message: 'x' });
      return null;
    });
    const repository = { pullRequest: { id: 'PR_94' } };
    return Promise.resolve({ data: { repository, nodes }, errors });
  };
  /** How far GitHub's clock is ahead of this computer's, once Lo has heard it. */
  const clock: { ahead: number | undefined } = { ahead: undefined };
  const listeners = new Set<(event: PollEvent) => void>();
  /** The poller reads the threads again, of its own: they're `held` now, or as they were. */
  const reads = (held = threads.held) => {
    threads.held = held;
    const event: PollEvent = { kind: 'read', pull: PULL, name: 'ReviewThreads' };
    for (const listener of listeners) listener(event);
  };
  const client = {
    githubAhead: () => clock.ahead,
    get: () =>
      pull.seen
        ? Promise.resolve({ id: 'PR_94', headRefOid: HEAD, baseRefOid: HEAD })
        : Promise.reject(new GithubError({ kind: 'notFound', message: 'Not Found' })),
    graphql(_document: unknown, variables: { comment: string; thread: string }) {
      readAt.push(Date.now());
      const found = comments.get(variables.comment);
      if (found instanceof Error) return Promise.reject(found);
      if (!found) return Promise.reject(new GithubError({ kind: 'notFound', message: 'gone' }));
      const author = found.author === undefined ? 'rozed-bot' : found.author;
      return Promise.resolve({
        comment: {
          __typename: 'PullRequestReviewComment',
          id: variables.comment,
          author: author === null ? null : { __typename: 'User', login: author },
          body: found.body,
          state: found.state ?? 'SUBMITTED',
          lastEditedAt: null,
          editor: null,
          viewerDidAuthor: author === 'rozed-bot',
          viewerCanUpdate: found.canUpdate ?? author === 'rozed-bot',
          viewerCanDelete: found.canDelete ?? author === 'rozed-bot',
          viewerCannotUpdateReasons: found.canUpdate === false ? ['LOCKED'] : [],
          pullRequestReview: { state: found.state ?? 'SUBMITTED', comments: { totalCount: 1 } },
        },
        thread: {
          __typename: 'PullRequestReviewThread',
          isResolved: found.resolved ?? false,
          comments: { totalCount: found.count ?? 1 },
        },
      });
    },
    graphqlWithErrors(_document: unknown, variables: { ids?: readonly string[] }) {
      readAt.push(Date.now());
      if (variables.ids) return byId(variables.ids);
      // Only your pending review's names whose it is.
      if ('login' in variables) {
        const nodes = reviews.now ? [reviews.now] : [];
        return Promise.resolve({
          data: { repository: { pullRequest: { reviews: { nodes } } } },
          errors: [],
        });
      }
      const { now } = threads;
      if (now instanceof Error) return Promise.reject(now);
      const reviewThreads = {
        totalCount: now.nodes.length,
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: now.nodes,
      };
      return Promise.resolve({
        data: { repository: { pullRequest: { reviewThreads } } },
        errors: [],
      });
    },
  };
  const answer = <T>(asked: Asked): Promise<T> => {
    sent.push(asked);
    const next = answers.shift();
    if (next instanceof Error) return Promise.reject(next);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each test answers in kind.
    return Promise.resolve(next as T);
  };
  const fake = {
    pullRequest: () => ({ details: { id: 'PR_94', headRefOid: HEAD } }),
    cachedRead: (_pull: PullRef, kind: { name: string }) =>
      kind.name === 'ReviewThreads'
        ? { value: threads.held, fetchedAt: 0 }
        : { value: { kind: 'read', review: reviews.held }, fetchedAt: 0 },
    sendReview: (_pull: PullRef, write: ReviewWrite) => answer({ kind: 'review', write }),
    resolveThread: (_pull: PullRef, id: string, resolved: boolean) =>
      answer({ kind: 'resolve', thread: id, resolved }),
    editComment: (_pull: PullRef, comment: CommentId, body: string) =>
      answer({ kind: 'edit', comment, body }),
    deleteComment: (_pull: PullRef, comment: CommentId) => answer({ kind: 'delete', comment }),
    readAfresh(_pull: PullRef, kind: { name: string }) {
      afresh.push(kind.name);
      return { read: 1, generation: afresh.length };
    },
    readSince: () => ({ kind: 'stale' }),
    took(_pull: PullRef, changes: readonly Took[]) {
      for (const { name, change } of changes) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- it's the threads' own.
        if (name === 'ReviewThreads') threads.held = change(threads.held) as ReviewThreadList;
      }
    },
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
    readAt,
    threads,
    reviews,
    comments,
    pull,
    clock,
    reads,
  };
}

/** A database with the feature's tables. */
function fresh() {
  const database = openDatabase(':memory:');
  migrate(database, migrations);
  return database;
}

/** A writer whose view `view` is open: of a Lo started again, with the `database` of the last. */
function writer(fake: ReturnType<typeof poller>, view = info(), database = fresh()) {
  const published: DraftsView[] = [];
  const acts: ActsView[] = [];
  const drafts = new DraftStore(database);
  /** How many times it said a change ended with nobody there to hear how. */
  const undone = { times: 0 };
  const made = new Writer({
    poller: () => Promise.resolve(fake.poller),
    view: (id) => (id === view.id ? view : undefined),
    written: (id, login) => (id === view.id ? writtenIn(view, login) : undefined),
    drafts,
    pressed: new PressedStore(database),
    publish: (each) => published.push(each),
    publishActs: (each) => acts.push(each),
    undone() {
      undone.times += 1;
    },
    log: () => {},
    settleAfter: 10_000,
    readWait: 60_000,
  });
  made.follow(view.id);
  const last = () => published.at(-1)?.drafts ?? [];
  const stands = () => acts.at(-1)?.acts ?? [];
  return { made, drafts, last, stands, database, acts, published, undone };
}

/** An error whose answer was lost: the write may have gone. */
function lost(): GithubError {
  return new GithubError({ kind: 'network', failure: 'lost', message: 'reset' });
}

const PULL = new PullRef('rozed-dev', 'e2e', 94);
const EDIT: EditPlaceRow = { kind: 'edit', thread: THREAD, comment: MINE };

afterEach(() => {
  vi.useRealTimers();
});

describe('replying', () => {
  test('⌘⏎ adds the reply to a new pending review, and ⌥⏎ posts it at once', async () => {
    // GitHub starts a review with new threads only: a reply goes into it once it's started.
    const review = poller([{ review: 'PRR_1' }, { review: 'PRR_1', comment: 'C_2' }]);
    const reply = { kind: 'reply' as const, thread: THREAD };
    expect(await writer(review).made.send('t1', reply, 'Agreed.', 'review')).toMatchObject({
      kind: 'sent',
      pending: true,
    });
    expect(review.sent.map((each) => each.kind === 'review' && each.write.kind)).toEqual([
      'startReview',
      'addReply',
    ]);
    const now = poller([{ review: 'PRR_2', comment: 'C_3' }]);
    expect(await writer(now).made.send('t1', reply, 'Agreed.', 'now')).toMatchObject({
      kind: 'sent',
      pending: false,
    });
    expect(now.sent).toMatchObject([{ kind: 'review', write: { kind: 'postReply' } }]);
  });

  test('a thread GitHub takes no reply on is refused, and the draft stays', async () => {
    const fake = poller([]);
    fake.threads.held = {
      nodes: [thread([{ id: MINE, author: 'ravi-k', body: 'Hm.' }], { viewerCanReply: false })],
      missing: 0,
    };
    const { made, last } = writer(fake);
    const reply = { kind: 'reply' as const, thread: THREAD };
    expect(await made.send('t1', reply, 'Agreed.', 'review')).toEqual({
      kind: 'refused',
      refusal: { kind: 'github', message: 'rozed-bot can’t reply to this thread' },
    });
    expect(fake.sent).toEqual([]);
    expect(last()).toMatchObject([{ place: reply, text: 'Agreed.', sending: null }]);
  });
});

describe('resolving', () => {
  test('resolves and unresolves, and sends nothing for a thread already so', async () => {
    const fake = poller([undefined]);
    const { made } = writer(fake);
    expect(await made.resolve('t1', THREAD, true)).toEqual({ kind: 'done' });
    expect(fake.sent).toEqual([{ kind: 'resolve', thread: THREAD, resolved: true }]);
    expect(await made.resolve('t1', THREAD, false)).toEqual({ kind: 'done' });
    expect(fake.sent).toHaveLength(1);
  });

  test('a thread GitHub doesn’t let you resolve, and GitHub’s refusals, say why', async () => {
    const fake = poller([{ refusal: 'paused', until: 1234 }]);
    fake.threads.held = {
      nodes: [thread([{ id: MINE, author: 'rozed-bot', body: 'x' }], { viewerCanResolve: false })],
      missing: 0,
    };
    const { made } = writer(fake);
    expect(await made.resolve('t1', THREAD, true)).toEqual({
      kind: 'refused',
      refusal: { kind: 'cantResolve', resolved: true },
    });
    fake.threads.held = {
      nodes: [thread([{ id: MINE, author: 'rozed-bot', body: 'x' }])],
      missing: 0,
    };
    expect(await made.resolve('t1', THREAD, true)).toEqual({
      kind: 'refused',
      refusal: { kind: 'paused', until: 1234 },
    });
  });

  test('a thread GitHub can’t find is gone, or out of the account’s sight with its pull request', async () => {
    const fake = poller([{ refusal: 'gone' }, { refusal: 'gone' }]);
    const { made } = writer(fake);
    expect(await made.resolve('t1', THREAD, true)).toEqual({
      kind: 'refused',
      refusal: { kind: 'gone' },
    });
    fake.pull.seen = false;
    expect(await made.resolve('t1', THREAD, true)).toEqual({
      kind: 'refused',
      refusal: { kind: 'github', message: 'rozed-bot can no longer see this pull request.' },
    });
    expect(fake.sent).toHaveLength(2);
  });

  test('nobody, and a run of layers, are refused before anything is sent', async () => {
    const fake = poller([]);
    expect(
      await writer(fake, info({ acting: { kind: 'anonymous' } })).made.resolve('t1', THREAD, true),
    ).toEqual({ kind: 'refused', refusal: { kind: 'signIn' } });
    expect(await writer(fake, info({ run: [82, 83] })).made.resolve('t1', THREAD, true)).toEqual({
      kind: 'refused',
      refusal: { kind: 'run' },
    });
    expect(fake.sent).toEqual([]);
  });

  test('one write to a pull request goes at a time, and the same change isn’t asked twice meanwhile', async () => {
    let answer!: () => void;
    const first = new Promise<undefined>((resolve) => {
      answer = () => resolve(undefined);
    });
    const fake = poller([first, undefined]);
    const { made, stands } = writer(fake);
    const sending = made.send('t1', { kind: 'reply', thread: 'PRRT_2' }, 'One.', 'now');
    const resolving = made.resolve('t1', THREAD, true);
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    expect(stands()).toMatchObject([{ thread: THREAD, change: 'resolve', stands: 'waiting' }]);
    expect(await made.resolve('t1', THREAD, true)).toEqual({
      kind: 'refused',
      refusal: { kind: 'busy' },
    });
    answer();
    await sending;
    expect(await resolving).toEqual({ kind: 'done' });
    expect(fake.sent.map((each) => each.kind)).toEqual(['review', 'resolve']);
    expect(stands()).toEqual([]);
  });

  test('an answer that was lost is settled from a read of the thread made after, never sent again', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    const { made, stands } = writer(fake);
    expect(await made.resolve('t1', THREAD, true)).toEqual({ kind: 'lost' });
    expect(stands()).toMatchObject([{ change: 'resolve', stands: 'checking' }]);
    fake.threads.now = {
      nodes: [thread([{ id: MINE, author: 'rozed-bot', body: 'x' }], { isResolved: true })],
      missing: 0,
    };
    await vi.advanceTimersByTimeAsync(9_000);
    expect(fake.readAt).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(stands()).toEqual([]);
    expect(fake.afresh).toEqual(['ReviewThreads']);
    // Not resolved, it says so; refused, it can't tell.
    const notDone = poller([lost(), lost()]);
    const twice = writer(notDone);
    await twice.made.resolve('t1', THREAD, true);
    notDone.threads.now = { nodes: [thread([])], missing: 0 };
    await vi.advanceTimersByTimeAsync(29_000);
    // Until then a read may be from before GitHub had it.
    expect(notDone.readAt).toHaveLength(2);
    expect(twice.stands()).toMatchObject([{ stands: 'checking' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(twice.stands()).toMatchObject([{ stands: 'notDone' }]);
    // Asked again, and lost again, it waits as long again.
    await twice.made.resolve('t1', THREAD, true);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(twice.stands()).toMatchObject([{ stands: 'checking' }]);
    const refusing = poller([lost()]);
    const unknown = writer(refusing);
    await unknown.made.resolve('t1', THREAD, true);
    refusing.threads.now = new GithubError({ kind: 'notFound', message: 'gone' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(unknown.stands()).toMatchObject([{ stands: 'unknown' }]);
    expect([fake.sent.length, notDone.sent.length, refusing.sent.length]).toEqual([1, 2, 1]);
    // Looked at again when the reader asks, it's checking until a read says, and nothing's sent.
    unknown.made.checkAct('t1', THREAD);
    expect(unknown.stands()).toMatchObject([{ stands: 'checking' }]);
    refusing.threads.now = { nodes: [thread([])], missing: 0 };
    await vi.advanceTimersByTimeAsync(20_000);
    expect(unknown.stands()).toMatchObject([{ stands: 'notDone' }]);
    expect(refusing.sent).toHaveLength(1);
    // Asked again, it goes, and how it stands is the new answer's.
    expect(await unknown.made.resolve('t1', THREAD, true)).toEqual({ kind: 'done' });
    expect(refusing.sent).toHaveLength(2);
    expect(unknown.stands()).toEqual([]);
  });

  test('an answer that was lost is looked for again while GitHub can’t say of the thread', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    const { made, stands } = writer(fake);
    await made.resolve('t1', THREAD, true);
    fake.threads.now = { nodes: [], missing: 1 };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.readAt).toHaveLength(1);
    // Nor does it say it didn't go once a read would.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(stands()).toMatchObject([{ stands: 'checking' }]);
    fake.threads.now = threadIs(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stands()).toEqual([]);
    expect(fake.sent).toHaveLength(1);
  });

  test('pressed again while Lo looks whether it went, it’s on its way already, and never sent twice', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    const { made } = writer(fake);
    await made.resolve('t1', THREAD, true);
    const refusal = { kind: 'busy' };
    expect(await made.resolve('t1', THREAD, true)).toEqual({ kind: 'refused', refusal });
    expect(await made.resolve('t1', THREAD, false)).toEqual({ kind: 'refused', refusal });
    expect(fake.sent).toHaveLength(1);
  });

  test.each([true, false])(
    'an answer that was lost to resolved: %s is settled as soon as the threads show it',
    async (to) => {
      vi.useFakeTimers();
      const fake = poller([lost()]);
      fake.clock.ahead = 0;
      const can = { viewerCanResolve: to, viewerCanUnresolve: !to };
      const as = (isResolved: boolean): ReviewThreadList => ({
        nodes: [thread([], { isResolved, ...can })],
        missing: 0,
      });
      fake.threads.held = as(!to);
      const { made, stands } = writer(fake);
      await made.resolve('t1', THREAD, to);
      fake.reads();
      await vi.advanceTimersByTimeAsync(0);
      expect(stands()).toMatchObject([{ stands: 'checking' }]);
      fake.reads(as(to));
      await vi.advanceTimersByTimeAsync(0);
      expect(stands()).toEqual([]);
    },
  );

  test('one found to have gone is in the threads as it’s said to be, so taking it back is sent', async () => {
    vi.useFakeTimers();
    const fake = poller([lost(), undefined]);
    const { made, stands } = writer(fake);
    await made.resolve('t1', THREAD, true);
    fake.threads.now = {
      nodes: [
        thread([{ id: MINE, author: 'rozed-bot', body: 'x' }], {
          isResolved: true,
          viewerCanResolve: false,
          viewerCanUnresolve: true,
        }),
      ],
      missing: 0,
    };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stands()).toEqual([]);
    // Pressed before the threads are read again.
    expect(await made.resolve('t1', THREAD, false)).toEqual({ kind: 'done' });
    expect(fake.sent).toEqual([
      { kind: 'resolve', thread: THREAD, resolved: true },
      { kind: 'resolve', thread: THREAD, resolved: false },
    ]);
  });
});

describe('editing', () => {
  test('starts from GitHub’s text, kept with the draft, and saves only over that text', async () => {
    const fake = poller([undefined]);
    const { made, last } = writer(fake);
    expect(await made.editing('t1', EDIT, 'Start higher?')).toEqual({ kind: 'done' });
    expect(last()).toMatchObject([{ place: EDIT, text: 'Start higher?', base: 'Start higher?' }]);
    // Started again, the draft there stays.
    made.save('t1', 'rozed-bot', EDIT, 'Start at 2?');
    await made.editing('t1', EDIT, 'Something newer');
    expect(last()).toMatchObject([{ text: 'Start at 2?', base: 'Start higher?' }]);
    fake.comments.set(MINE, { body: 'Start higher?\r\n' });
    expect(await made.edit('t1', EDIT, 'Start at 2?')).toEqual({ kind: 'done' });
    expect(fake.sent).toEqual([
      { kind: 'edit', comment: { kind: 'thread', id: MINE }, body: 'Start at 2?' },
    ]);
    expect(last()).toEqual([]);
  });

  test('what’s typed before it’s started is from the text it started from', async () => {
    const fake = poller([undefined]);
    const { made, last } = writer(fake);
    const started = made.editing('t1', EDIT, 'Start higher?');
    made.save('t1', 'rozed-bot', EDIT, 'Start at 2?');
    expect(await started).toEqual({ kind: 'done' });
    expect(last()).toMatchObject([{ place: EDIT, text: 'Start at 2?', base: 'Start higher?' }]);
  });

  test('one that waited for its file waits for nothing from the moment it’s saved', async () => {
    const fake = poller([undefined]);
    const { made, drafts } = writer(fake);
    await made.editing('t1', EDIT, 'Start higher?');
    made.save('t1', 'rozed-bot', EDIT, 'With a file', undefined, undefined, { waits: 'alone' });
    expect(drafts.get('rozed-bot', PULL, EDIT)).toMatchObject({ waits: 'alone' });
    fake.comments.set(MINE, { body: 'Start higher?' });
    const saved = made.edit('t1', EDIT, 'With its file');
    expect(drafts.get('rozed-bot', PULL, EDIT)).toMatchObject({
      text: 'With its file',
      waits: null,
    });
    expect(await saved).toEqual({ kind: 'done' });
  });

  test('one pressed again while it waits its turn goes once, and one discarded by then not at all', async () => {
    for (const [discards, kind, edits] of [
      [false, 'done', 1],
      [true, 'refused', 0],
    ] as const) {
      let answered!: () => void;
      const before = new Promise<undefined>((resolve) => {
        answered = () => resolve(undefined);
      });
      const fake = poller([before, undefined]);
      fake.comments.set(MINE, { body: 'Start higher?' });
      const { made } = writer(fake);
      await made.editing('t1', EDIT, 'Start higher?');
      void made.resolve('t1', THREAD, true);
      const editing = made.edit('t1', EDIT, 'Mine.');
      const again = await made.edit('t1', EDIT, 'Mine.');
      expect(again).toEqual({ kind: 'refused', refusal: { kind: 'busy' } });
      if (discards) made.discard('t1', 'rozed-bot', EDIT);
      answered();
      expect(await editing).toMatchObject({ kind });
      expect(fake.sent.filter((write) => write.kind === 'edit')).toHaveLength(edits);
    }
  });

  test('someone else’s comment, or one GitHub doesn’t let you edit, isn’t started', async () => {
    const fake = poller([]);
    fake.threads.held = {
      nodes: [
        thread([
          { id: 'PRRC_0', author: 'ravi-k', body: 'Theirs.' },
          { id: MINE, author: 'rozed-bot', body: 'Mine.' },
        ]),
      ],
      missing: 0,
    };
    const { made, last } = writer(fake);
    expect(await made.editing('t1', { ...EDIT, comment: 'PRRC_0' }, 'Theirs.')).toEqual({
      kind: 'refused',
      refusal: { kind: 'theirs', author: 'ravi-k' },
    });
    expect(last()).toEqual([]);
  });

  test('a comment edited on GitHub since, or gone, keeps the text, and nothing is sent', async () => {
    const fake = poller([]);
    const { made, last } = writer(fake);
    await made.editing('t1', EDIT, 'Start higher?');
    made.save('t1', 'rozed-bot', EDIT, 'Mine.');
    fake.comments.set(MINE, { body: 'Edited elsewhere.' });
    expect(await made.edit('t1', EDIT, 'Mine.')).toEqual({
      kind: 'refused',
      refusal: { kind: 'changed' },
    });
    expect(last()).toMatchObject([
      { text: 'Mine.', base: 'Start higher?', sending: null, pressed: 'alone' },
    ]);
    expect(fake.afresh).toEqual(['ReviewThreads']);
    fake.comments.delete(MINE);
    expect(await made.edit('t1', EDIT, 'Mine.')).toEqual({
      kind: 'refused',
      refusal: { kind: 'gone' },
    });
    fake.comments.set(MINE, { body: 'Start higher?', canUpdate: false });
    expect(await made.edit('t1', EDIT, 'Mine.')).toEqual({
      kind: 'refused',
      refusal: { kind: 'notAllowed', reasons: ['LOCKED'] },
    });
    // GitHub's text is the edit already: nothing to send, and it's done.
    fake.comments.set(MINE, { body: 'Mine.' });
    expect(await made.edit('t1', EDIT, 'Mine.')).toEqual({ kind: 'done' });
    expect(fake.sent).toEqual([]);
    expect(last()).toEqual([]);
  });

  test('of one GitHub can’t find as it goes says it’s gone, or out of the account’s sight with its pull request', async () => {
    const fake = poller([{ refusal: 'gone' }, { refusal: 'gone' }]);
    const { made, last } = writer(fake);
    await made.editing('t1', EDIT, 'Start higher?');
    fake.comments.set(MINE, { body: 'Start higher?' });
    expect(await made.edit('t1', EDIT, 'Mine.')).toEqual({
      kind: 'refused',
      refusal: { kind: 'gone' },
    });
    fake.pull.seen = false;
    expect(await made.edit('t1', EDIT, 'Mine.')).toEqual({
      kind: 'refused',
      refusal: { kind: 'github', message: 'rozed-bot can no longer see this pull request.' },
    });
    expect(fake.sent).toHaveLength(2);
    expect(last()).toMatchObject([{ text: 'Mine.', sending: null, sent: null }]);
  });

  test('an answer that was lost is settled by the comment’s text in a read made after', async () => {
    vi.useFakeTimers();
    const cases: [Now | undefined, string, object[]][] = [
      [{ body: 'Mine.' }, 'gone', []],
      [{ body: 'Start higher?' }, 'not taken', [{ sending: 'notPosted', sent: null }]],
      [{ body: 'Elsewhere.' }, 'changed', [{ sending: 'changed', sent: null }]],
      [undefined, 'deleted', [{ sending: 'gone', sent: null }]],
    ];
    for (const [now, , drafts] of cases) {
      const fake = poller([lost()]);
      const { made, last } = writer(fake);
      await made.editing('t1', EDIT, 'Start higher?');
      fake.comments.set(MINE, { body: 'Start higher?' });
      expect(await made.edit('t1', EDIT, 'Mine.')).toEqual({ kind: 'lost' });
      expect(last()).toMatchObject([{ sending: 'checking', sent: 'Mine.' }]);
      expect(await made.edit('t1', EDIT, 'Mine.')).toMatchObject({ refusal: { kind: 'busy' } });
      if (now) fake.comments.set(MINE, now);
      else fake.comments.delete(MINE);
      await vi.advanceTimersByTimeAsync(10_000);
      // It went, or that read may be from before GitHub had it.
      expect(last().map(({ sending }) => sending)).toEqual(drafts.map(() => 'checking'));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(last()).toMatchObject(drafts);
      expect(fake.sent).toHaveLength(1);
    }
  });

  test('an edit nobody could tell of is settled by the first threads read since that show it, after a restart too', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    fake.clock.ahead = 0;
    const { made: first, database } = writer(fake);
    await first.editing('t1', EDIT, 'Start higher?');
    fake.comments.set(MINE, { body: 'Start higher?' });
    await first.edit('t1', EDIT, 'Mine.');
    first.stop();
    const down = { kind: 'network', failure: 'offline', message: 'down' } as const;
    fake.comments.set(MINE, new GithubError(down));
    const { made, last } = writer(fake, info(), database);
    made.follow('t1');
    await vi.advanceTimersByTimeAsync(80_000);
    expect(last()).toMatchObject([{ sending: 'unknown', sent: 'Mine.' }]);
    const saying = (body: string): ReviewThreadList => ({
      nodes: [thread([{ id: MINE, author: 'rozed-bot', body }])],
      missing: 0,
    });
    fake.reads(saying('Start higher?'));
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject([{ sending: 'unknown' }]);
    // Discarded, and brought back, it's the same.
    made.discard('t1', 'rozed-bot', EDIT);
    expect(last()).toEqual([]);
    const back = { lost: 'alone', base: 'Start higher?' } as const;
    made.save('t1', 'rozed-bot', EDIT, 'Mine.', null, undefined, back);
    expect(last()).toMatchObject([{ sending: 'unknown', sent: 'Mine.', base: 'Start higher?' }]);
    fake.reads(saying('Mine.'));
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toEqual([]);
    expect(fake.sent).toHaveLength(1);
  });

  test('an edit with nothing it started from is refused, for the window to offer to discard it', async () => {
    const { made } = writer(poller([]));
    made.save('t1', 'rozed-bot', EDIT, 'Typed');
    expect(await made.edit('t1', EDIT, 'Typed')).toEqual({
      kind: 'refused',
      refusal: { kind: 'noBase' },
    });
  });
});

describe('deleting', () => {
  const asked = { body: 'Start higher?', pending: false, onlyComment: true };

  test('goes when GitHub has the comment as the question showed it', async () => {
    const fake = poller([undefined]);
    const { made } = writer(fake);
    fake.comments.set(MINE, { body: 'Start higher?' });
    expect(await made.remove('t1', THREAD, MINE, asked)).toEqual({ kind: 'done' });
    expect(fake.sent).toEqual([{ kind: 'delete', comment: { kind: 'thread', id: MINE } }]);
  });

  test('of one posted just now, which a read may not have yet, looks for it again and goes', async () => {
    vi.useFakeTimers();
    const fake = poller([undefined]);
    const held = thread([{ id: MINE, author: 'rozed-bot', body: 'Start higher?' }]);
    held.comments.nodes![0]!.createdAt = new Date().toISOString();
    fake.threads.held = { nodes: [held], missing: 0 };
    const removing = writer(fake).made.remove('t1', THREAD, MINE, asked);
    await vi.advanceTimersByTimeAsync(500);
    fake.comments.set(MINE, { body: 'Start higher?' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await removing).toEqual({ kind: 'done' });
    expect(fake.sent).toHaveLength(1);
  });

  test('of a pending comment has the next one planned from your pending review as it’s read then', async () => {
    const fake = poller([undefined, { review: 'PRR_2' }, { review: 'PRR_2', comment: 'C_2' }]);
    // Its review goes with it, which the poller doesn't have yet.
    fake.reviews.held = { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 1 } };
    fake.comments.set(MINE, { body: 'Start higher?', state: 'PENDING' });
    const { made } = writer(fake);
    const question = { ...asked, pending: true };
    expect(await made.remove('t1', THREAD, MINE, question)).toEqual({ kind: 'done' });
    const reply = { kind: 'reply' as const, thread: THREAD };
    expect(await made.send('t1', reply, 'Agreed.', 'review')).toMatchObject({ kind: 'sent' });
    expect(fake.sent.slice(1)).toMatchObject([
      { write: { kind: 'startReview' } },
      { write: { kind: 'addReply', variables: { pullRequestReviewId: 'PRR_2' } } },
    ]);
  });

  test('is refused, with nothing sent, for a comment changed, or someone else’s', async () => {
    const fake = poller([]);
    const { made } = writer(fake);
    fake.comments.set(MINE, { body: 'Edited elsewhere.' });
    expect(await made.remove('t1', THREAD, MINE, asked)).toEqual({
      kind: 'refused',
      refusal: { kind: 'changed' },
    });
    // A reply came meanwhile, so the thread no longer goes with it.
    fake.comments.set(MINE, { body: 'Start higher?', count: 2 });
    expect(await made.remove('t1', THREAD, MINE, asked)).toEqual({
      kind: 'refused',
      refusal: { kind: 'replied' },
    });
    fake.threads.held = {
      nodes: [thread([{ id: MINE, author: 'ravi-k', body: 'Start higher?' }])],
      missing: 0,
    };
    expect(await made.remove('t1', THREAD, MINE, asked)).toEqual({
      kind: 'refused',
      refusal: { kind: 'theirs', author: 'ravi-k' },
    });
    expect(fake.sent).toEqual([]);
    expect(fake.afresh).toEqual(['ReviewThreads', 'ReviewThreads']);
  });

  test('of one deleted elsewhere is done, nothing sent, and the threads go without it', async () => {
    const fake = poller([]);
    const { made } = writer(fake);
    expect(await made.remove('t1', THREAD, MINE, { ...asked, pending: true })).toEqual({
      kind: 'done',
    });
    expect(fake.sent).toEqual([]);
    expect(fake.threads.held.nodes).toEqual([]);
    expect(fake.afresh).toEqual(['ReviewThreads', 'PendingReview']);
    // Deleted between the read that found it and the delete.
    const answer = Promise.withResolvers<ReviewWriteRefusal>();
    const late = poller([answer.promise]);
    late.comments.set(MINE, { body: 'Start higher?' });
    const removing = writer(late).made.remove('t1', THREAD, MINE, asked);
    await vi.waitFor(() => expect(late.sent).toHaveLength(1));
    late.comments.delete(MINE);
    answer.resolve({ refusal: 'gone' });
    expect(await removing).toEqual({ kind: 'done' });
    expect(late.sent).toHaveLength(1);
    // Still there, though GitHub said it wasn't, it isn't deleted.
    const there = poller([{ refusal: 'gone' }]);
    there.comments.set(MINE, { body: 'Start higher?' });
    const kept = await writer(there).made.remove('t1', THREAD, MINE, asked);
    expect(kept).toEqual({ kind: 'refused', refusal: { kind: 'gone' } });
  });

  test('of one the account can no longer see, with its pull request, is refused, saying so', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    const { made, stands } = writer(fake);
    fake.pull.seen = false;
    expect(await made.remove('t1', THREAD, MINE, asked)).toEqual({
      kind: 'refused',
      refusal: { kind: 'github', message: 'rozed-bot can no longer see this pull request.' },
    });
    expect(fake.sent).toEqual([]);
    expect(fake.threads.held.nodes).toHaveLength(1);
    // Its answer lost, and the pull request out of sight as Lo looks, nobody knows whether it went.
    fake.pull.seen = true;
    fake.comments.set(MINE, { body: 'Start higher?' });
    expect(await made.remove('t1', THREAD, MINE, asked)).toEqual({ kind: 'lost' });
    fake.comments.delete(MINE);
    fake.pull.seen = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stands()).toMatchObject([{ change: 'delete', stands: 'unknown' }]);
  });

  test('an answer that was lost is settled by whether a read made after finds the comment', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    fake.clock.ahead = 0;
    const { made, stands } = writer(fake);
    fake.comments.set(MINE, { body: 'Start higher?' });
    expect(await made.remove('t1', THREAD, MINE, asked)).toEqual({ kind: 'lost' });
    expect(stands()).toMatchObject([{ change: 'delete', comment: MINE, stands: 'checking' }]);
    // The threads say nothing of it, which may be from before it went.
    fake.reads();
    await vi.advanceTimersByTimeAsync(0);
    expect(stands()).toMatchObject([{ stands: 'checking' }]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stands()).toMatchObject([{ stands: 'notDone' }]);
    // Asked again, it's gone by the time the read is made.
    fake.sent.length = 0;
    const again = poller([lost()]);
    const second = writer(again);
    again.comments.set(MINE, { body: 'Start higher?' });
    await second.made.remove('t1', THREAD, MINE, asked);
    again.comments.delete(MINE);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(second.stands()).toEqual([]);
    expect(again.sent).toHaveLength(1);
  });
});

/** A page, there to hear what comes of what's pressed on it until it `goes`. */
function page() {
  let there = true;
  return {
    listening: () => there,
    goes() {
      there = false;
    },
  };
}

/** What a window is told of a change to thread `THREAD` that ended as `act` says. */
function left(act: Partial<ActRow>, view: string | null = 't1'): UnsaidAct {
  return {
    pull: { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 },
    as: 'rozed-bot',
    view,
    act: { thread: THREAD, comment: null, change: 'resolve', stands: 'notDone', ...act },
  };
}

/** What a window that asks says, as `made` gives it, and tells `made` it has. */
function says(made: Writer): UnsaidAct[] {
  const unsaid = made.unsaidActs();
  for (const { pull, as, act } of unsaid) {
    const { owner, repo, number } = pull;
    made.saidAct({ login: as, pull: new PullRef(owner, repo, number) }, actKey(act));
  }
  return unsaid;
}

/** A database with `act`, a resolve of thread `THREAD` unless it says, as a run that ended kept it. */
function keptBy(act: Partial<ActRow>, sentAt: number | null = null) {
  const over = fresh();
  const kept = left({ stands: 'sending', ...act }).act;
  new PressedStore(over).keep({ login: 'rozed-bot', pull: PULL, act: kept, sentAt });
  return over;
}

/** A read of the threads that finds thread `THREAD`, resolved or not. */
function threadIs(resolved: boolean): ReviewThreadList {
  return { nodes: [thread([], { isResolved: resolved })], missing: 0 };
}

/** Has `write` fail from here on, as with the disk full, until the function returned, or the test ends. */
function failing(write: 'keep' | 'drop'): () => void {
  const spy = vi.spyOn(PressedStore.prototype, write).mockImplementation(() => {
    throw new Error('database or disk is full');
  });
  onTestFinished(() => spy.mockRestore());
  return () => spy.mockRestore();
}

/** What a review that shows `ids` goes with, each time that's told. */
function follows(made: Writer, ...ids: string[]): GoesWith[] {
  const target = { login: 'rozed-bot', pull: PULL };
  const heard = [made.goesWith(target, ids, (now) => heard.push(now)).now];
  return heard;
}

describe('what a review pressed goes with, of the changes asked before it', () => {
  const asked = { body: 'Start higher?', pending: true, onlyComment: true };
  const none = {
    unsent: [],
    unsaved: [],
    undeleted: [],
    unconfirmed: [],
    deleted: [],
    changed: [],
  };
  /** How it stands: that `what` is on its way of the comment `MINE`, looked for, or answered for. */
  const goes = (what?: Unsettled) => {
    const changes = new Map(what ? [[MINE, what] as const] : []);
    const held: GoesWith = { left: 1, checking: [], not: none, changes };
    return { held, checked: { ...held, checking: [MINE] }, answered: { ...held, left: 0 } };
  };
  const { answered: nothing } = goes();

  test('is an edit of a comment it shows, until a read has it, and one that wasn’t taken wasn’t sent', async () => {
    vi.useFakeTimers();
    const { held, checked, answered } = goes('edit');
    for (const [now, over] of [
      ['Mine.', answered],
      ['Start higher?', { ...answered, not: { ...none, unsaved: [MINE] } }],
    ] as const) {
      const fake = poller([lost()]);
      const { made } = writer(fake);
      await made.editing('t1', EDIT, 'Start higher?');
      fake.comments.set(MINE, { body: 'Start higher?', state: 'PENDING' });
      expect(follows(made, MINE)).toEqual([nothing]);
      const editing = made.edit('t1', EDIT, 'Mine.');
      const heard = follows(made, MINE);
      expect(follows(made, 'PRRC_2')).toEqual([nothing]);
      expect(await editing).toEqual({ kind: 'lost' });
      expect(heard).toEqual([held, checked]);
      fake.comments.set(MINE, { body: now, state: 'PENDING' });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(heard).toEqual([held, checked, over]);
    }
  });

  test('is the delete of a pending comment it doesn’t show, until that’s known, whatever came of it', async () => {
    vi.useFakeTimers();
    const { held, checked, answered } = goes('delete');
    for (const went of [true, false]) {
      const fake = poller([lost()]);
      fake.comments.set(MINE, { body: 'Start higher?', state: 'PENDING' });
      const { made } = writer(fake);
      const removing = made.remove('t1', THREAD, MINE, asked, page());
      const heard = follows(made);
      expect(await removing).toEqual({ kind: 'lost' });
      if (went) fake.comments.delete(MINE);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(heard[0]).toEqual(held);
      expect(heard).toContainEqual(checked);
      const still = { ...answered, not: { ...none, undeleted: [MINE] } };
      expect(heard.at(-1)).toEqual(went ? answered : still);
    }
  });

  test('is one nobody can tell of, which it doesn’t go past', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    fake.comments.set(MINE, { body: 'Start higher?', state: 'PENDING' });
    const { made, stands } = writer(fake);
    await made.remove('t1', THREAD, MINE, asked, page());
    const { checked, answered } = goes('delete');
    const heard = follows(made);
    fake.threads.now = new GithubError({ kind: 'network', failure: 'offline', message: 'down' });
    await vi.advanceTimersByTimeAsync(69_000);
    expect(heard.at(-1)).toEqual(checked);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(heard.at(-1)).toEqual({ ...answered, not: { ...none, unconfirmed: [MINE] } });
    expect(stands()).toMatchObject([{ change: 'delete', stands: 'unknown' }]);
    // By then it's on its card, for the next one to show.
    expect(follows(made, MINE)).toEqual([nothing]);
  });

  test('isn’t the delete of a posted comment, nor a resolve', async () => {
    vi.useFakeTimers();
    const fake = poller([lost(), lost()]);
    fake.comments.set(MINE, { body: 'Start higher?' });
    const { made } = writer(fake);
    await made.remove('t1', THREAD, MINE, { ...asked, pending: false }, page());
    await made.resolve('t1', 'PRRT_2', true, page());
    expect(follows(made, MINE)).toEqual([nothing]);
  });

  test('goes by where the comment is as it’s deleted, not by where it was shown', async () => {
    vi.useFakeTimers();
    const { held, checked, answered } = goes('delete');
    // Shown as posted, as the review it was in went, which didn't go after all.
    const lose = poller([lost()]);
    lose.comments.set(MINE, { body: 'Start higher?', state: 'PENDING' });
    const pending = writer(lose);
    await pending.made.remove('t1', THREAD, MINE, { ...asked, pending: false }, page());
    expect(follows(pending.made)).toEqual([checked]);
    // Shown as pending, and posted by then: the delete is refused, and the review says nothing of it.
    const fake = poller([]);
    fake.comments.set(MINE, { body: 'Start higher?' });
    const posted = writer(fake);
    const removing = posted.made.remove('t1', THREAD, MINE, asked, page());
    const heard = follows(posted.made);
    await expect(removing).resolves.toEqual({ kind: 'refused', refusal: { kind: 'posted' } });
    expect(heard[0]).toEqual(held);
    expect(heard.at(-1)).toEqual(answered);
  });

  test('is told of a delete of one it shows, asked since, and of no other', async () => {
    const fake = poller([]);
    fake.comments.set(MINE, { body: 'Start higher?', state: 'PENDING' });
    const { made } = writer(fake);
    const [shows, doesnt] = [follows(made, MINE), follows(made, 'PRRC_9')];
    await made.remove('t1', THREAD, MINE, asked, page());
    expect(shows).toEqual([nothing, { ...nothing, not: { ...none, deleted: [MINE] } }]);
    expect(doesnt).toEqual([nothing]);
  });

  test('is a delete an earlier run sent, which Lo looks for as it starts', async () => {
    vi.useFakeTimers();
    const fake = poller([]);
    fake.comments.set(MINE, { body: 'Start higher?', state: 'PENDING' });
    const over = keptBy({ comment: MINE, change: 'delete' }, Date.now());
    const { made } = writer(fake, info(), over);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(follows(made)).toEqual([goes('delete').checked]);
  });
});

test('a comment Lo looks for as it’s deleted is back on its card from the first look that doesn’t find it gone', async () => {
  vi.useFakeTimers();
  const asked = { body: 'Start higher?', pending: false, onlyComment: true };
  for (const down of [true, false]) {
    const fake = poller([lost()]);
    fake.comments.set(MINE, { body: 'Start higher?' });
    if (down)
      fake.threads.now = new GithubError({ kind: 'network', failure: 'offline', message: 'down' });
    const { made, stands } = writer(fake);
    await made.remove('t1', THREAD, MINE, asked, page());
    await vi.advanceTimersByTimeAsync(9_000);
    expect(stands()).toMatchObject([{ stands: 'checking', back: undefined }]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(stands()).toMatchObject([{ stands: 'checking', back: true }]);
    // What Lo finds from there settles it all the same.
    fake.threads.now = { nodes: [], missing: 0 };
    fake.comments.delete(MINE);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stands()).toEqual([]);
  }
});

test('a resolve Lo looks for has no comment to have back', async () => {
  vi.useFakeTimers();
  const fake = poller([lost()]);
  fake.threads.now = threadIs(false);
  const { made, stands } = writer(fake);
  await made.resolve('t1', THREAD, true, page());
  await vi.advanceTimersByTimeAsync(10_000);
  expect(stands()).toMatchObject([{ stands: 'checking', back: undefined }]);
});

test('a delete nobody could tell of has its comment on its card as it’s looked for again, and a resolve has none', async () => {
  vi.useFakeTimers();
  const asked = { body: 'Start higher?', pending: false, onlyComment: true };
  const fake = poller([lost(), lost()]);
  fake.comments.set(MINE, { body: 'Start higher?' });
  const { made, stands } = writer(fake);
  await made.remove('t1', THREAD, MINE, asked, page());
  await made.resolve('t1', 'PRRT_2', true, page());
  fake.pull.seen = false;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(stands()).toMatchObject([{ stands: 'unknown' }, { stands: 'unknown' }]);
  made.checkAct('t1', THREAD, page());
  made.checkAct('t1', 'PRRT_2', page());
  expect(stands()).toMatchObject([
    { change: 'delete', stands: 'checking', back: true },
    { change: 'resolve', stands: 'checking', back: undefined },
  ]);
});

describe('a change whose window has gone', () => {
  const asked = { body: 'Start higher?', pending: false, onlyComment: true };
  const quit = { refusal: { kind: 'quit' } } as const;

  test('that hadn’t gone as Lo quit is said once by the next start, on its card too, and never sent', async () => {
    const first = Promise.withResolvers<undefined>();
    const fake = poller([first.promise, undefined, undefined]);
    const { made, database } = writer(fake);
    const pressed = page();
    void made.resolve('t1', 'PRRT_2', true, pressed);
    const waiting = made.resolve('t1', THREAD, true, pressed);
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    // The window closes, and Lo waits a while for what's on its way.
    pressed.goes();
    await made.finish(1);
    // Killed there and then, or once it had stopped, it says the same.
    const killed = new PressedStore(database).list().find(({ act }) => act.thread === THREAD);
    expect(killed).toMatchObject({ act: { stands: 'sending' }, sentAt: null });
    made.stop();
    first.resolve(undefined);
    expect(await waiting).toEqual({ kind: 'refused', refusal: { kind: 'quit' } });
    expect(fake.sent).toHaveLength(1);
    for (const kept of [undefined, killed]) {
      const over = kept ? fresh() : database;
      if (kept) new PressedStore(over).keep(kept);
      const next = poller([]);
      next.threads.now = threadIs(false);
      const again = writer(next, info(), over);
      await vi.waitFor(() => expect(again.undone.times).toBe(1));
      expect(again.stands()).toMatchObject([{ thread: THREAD, stands: 'notDone', ...quit }]);
      // Until a window says it, each that asks has it, in another run too.
      expect(again.made.unsaidActs()).toEqual([left(quit)]);
      expect(new PressedStore(over).list()).toHaveLength(1);
      expect(says(again.made)).toEqual([left(quit)]);
      expect(says(again.made)).toEqual([]);
      expect(new PressedStore(over).list()).toEqual([]);
      expect(next.sent).toEqual([]);
    }
  });

  test('that hadn’t gone, and GitHub shows done by now, is said nowhere; and where it can’t be read, at once', async () => {
    const offline = new GithubError({ kind: 'network', failure: 'offline', message: 'offline' });
    // One GitHub left out comes as nothing in its place.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- GitHub's own.
    const partly: ReviewThreadList = { nodes: [null as never], missing: 1 };
    const reads: [ReviewThreadList | Error, boolean][] = [
      [threadIs(true), false],
      // A thread that's gone has nothing left to resolve.
      [{ nodes: [], missing: 0 }, false],
      [threadIs(false), true],
      [partly, true],
      [offline, true],
    ];
    for (const [now, isSaid] of reads) {
      const database = keptBy({});
      const next = poller([]);
      next.threads.now = now;
      const { made, undone, stands } = writer(next, info(), database);
      // Nothing's said of it, on its card either, until GitHub has been read.
      expect([stands(), made.unsaidActs()]).toEqual([[], []]);
      await vi.waitFor(() => expect(next.readAt).toHaveLength(1));
      await Promise.resolve();
      await vi.waitFor(() => expect(undone.times).toBe(isSaid ? 1 : 0));
      expect(says(made)).toEqual(isSaid ? [left(quit)] : []);
      await vi.waitFor(() => expect(new PressedStore(database).list()).toEqual([]));
      expect(next.sent).toEqual([]);
    }
  });

  test('is said nowhere where GitHub shows it done, though it can’t say of another, asked for at once', async () => {
    const deleted = { comment: MINE, change: 'delete' } as const;
    for (const unsaid of ['comment', 'thread'] as const) {
      const database = keptBy({ thread: 'PRRT_2' });
      const { act } = left({ ...deleted, stands: 'sending' });
      new PressedStore(database).keep({ login: 'rozed-bot', pull: PULL, act, sentAt: null });
      const next = poller([]);
      // The thread is gone, and so is the comment, wherever GitHub says.
      if (unsaid === 'comment') next.comments.set(MINE, new Error('Odd.'));
      else next.threads.now = { nodes: [], missing: 1 };
      const { made, undone } = writer(next, info(), database);
      await vi.waitFor(() => expect(undone.times).toBe(1));
      expect(next.readAt).toHaveLength(1);
      const said = unsaid === 'comment' ? deleted : { thread: 'PRRT_2' };
      expect(says(made)).toEqual([left({ ...said, ...quit })]);
      expect(new PressedStore(database).list()).toEqual([]);
    }
  });

  test('is said once GitHub hasn’t answered in 10 seconds, its reads behind those for the screen', async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    onTestFinished(() => timeout.mockRestore());
    const database = keptBy({});
    const { act } = left({ comment: MINE, change: 'delete', stands: 'sending' });
    new PressedStore(database).keep({ login: 'rozed-bot', pull: PULL, act, sentAt: null });
    const next = poller([]);
    const read = vi.spyOn(next.poller, 'readOnce').mockImplementation(
      (_, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('given up')));
        }),
    );
    const { undone } = writer(next, info(), database);
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    expect(read.mock.calls.map(([, signal, priority]) => [signal, priority])).toEqual([
      [limit.signal, 'next'],
    ]);
    expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
    await new Promise((resolve) => setTimeout(resolve));
    expect(undone.times).toBe(0);
    limit.abort();
    await vi.waitFor(() => expect(undone.times).toBe(1));
  });

  test('is one asked again, or forgotten with its account, while GitHub’s read first', async () => {
    for (const how of ['again', 'forgotten'] as const) {
      const read = Promise.withResolvers<ReviewThreadList>();
      const database = keptBy({});
      const next = poller([undefined]);
      const { made, undone } = writer(next, info(), database);
      vi.spyOn(next.poller, 'readOnce').mockReturnValue(read.promise);
      if (how === 'again') await made.resolve('t1', THREAD, true);
      else made.forget('rozed-bot');
      expect(next.sent).toHaveLength(how === 'again' ? 1 : 0);
      read.resolve(threadIs(false));
      await new Promise((resolve) => setTimeout(resolve));
      expect([undone.times, made.unsaidActs()]).toEqual([0, []]);
      expect(new PressedStore(database).list()).toEqual([]);
    }
  });

  test('that may have gone as Lo quit is looked for by the next start, and not confirmed where the thread doesn’t show it', async () => {
    vi.useFakeTimers();
    const sent = poller([new Promise<undefined>(() => {})]);
    const { made, database } = writer(sent);
    const pressed = page();
    void made.resolve('t1', THREAD, true, pressed);
    await vi.waitFor(() => expect(sent.sent).toHaveLength(1));
    pressed.goes();
    made.stop();
    const [kept] = new PressedStore(database).list();
    for (const went of [true, false]) {
      const over = fresh();
      new PressedStore(over).keep(kept!);
      const next = poller([]);
      next.threads.now = { nodes: [thread([], { isResolved: went })], missing: 0 };
      const again = writer(next, info(), over);
      expect(again.stands()).toMatchObject([{ stands: 'checking' }]);
      expect(again.made.unsaidActs()).toEqual([]);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(again.undone.times).toBe(went ? 0 : 1);
      // Someone may have taken it back since.
      const taken = left({ stands: 'notShown', earlier: true });
      expect(says(again.made)).toEqual(went ? [] : [taken]);
      expect(new PressedStore(over).list()).toEqual([]);
      expect(next.sent).toEqual([]);
    }
  });

  test('from an earlier run that Lo couldn’t look for says the same however often it’s checked, and is sent only as it’s asked again', async () => {
    vi.useFakeTimers();
    const next = poller([undefined]);
    next.threads.now = new GithubError({ kind: 'notFound', message: 'gone' });
    const { made, stands } = writer(next, info(), keptBy({}, Date.now()));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(says(made)).toEqual([left({ stands: 'unknown', earlier: true })]);
    // Its card is there to say it still.
    made.checkAct('t1', THREAD, page());
    await vi.advanceTimersByTimeAsync(0);
    expect(stands()).toMatchObject([{ stands: 'unknown', earlier: true }]);
    next.threads.now = threadIs(false);
    made.checkAct('t1', THREAD, page());
    await vi.advanceTimersByTimeAsync(20_000);
    expect(stands()).toMatchObject([{ stands: 'notShown', earlier: true }]);
    // The thread has been read: there's nothing left to check.
    made.checkAct('t1', THREAD, page());
    expect(stands()).toMatchObject([{ stands: 'notShown' }]);
    expect([next.sent, made.unsaidActs()]).toEqual([[], []]);
    expect(await made.resolve('t1', THREAD, true, page())).toEqual({ kind: 'done' });
    expect([next.sent.length, stands()]).toEqual([1, []]);
  });

  test('that deleted a comment still there at the next start hadn’t gone', async () => {
    vi.useFakeTimers();
    const deleting = { comment: MINE, change: 'delete' } as const;
    const fake = poller([]);
    fake.comments.set(MINE, { body: 'Start higher?' });
    const { made } = writer(fake, info(), keptBy(deleting, Date.now()));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(says(made)).toEqual([left({ ...deleting, earlier: true })]);
    // One never sent, whose comment went by now, needs no saying.
    fake.comments.delete(MINE);
    const again = writer(fake, info(), keptBy(deleting));
    await vi.advanceTimersByTimeAsync(10_000);
    expect([again.undone.times, says(again.made)]).toEqual([0, []]);
    expect(fake.sent).toEqual([]);
  });

  test('that Lo can’t note before it goes doesn’t go, and says why; asked again it does, and no later run says otherwise', async () => {
    const fake = poller([undefined]);
    const { made, database } = writer(fake);
    const poll = fake.poller.cachedRead.bind(fake.poller);
    // The disk is full from right after the press.
    const works: (() => void)[] = [];
    vi.spyOn(fake.poller, 'cachedRead').mockImplementationOnce((pull, kind) => {
      works.push(failing('keep'), failing('drop'));
      return poll(pull, kind);
    });
    const refusal = { kind: 'github', message: 'The database couldn’t be written to.' };
    expect(await made.resolve('t1', THREAD, true, page())).toEqual({ kind: 'refused', refusal });
    expect(fake.sent).toEqual([]);
    // With nothing to note it by, it goes all the same.
    expect(await made.resolve('t1', THREAD, true, page())).toEqual({ kind: 'done' });
    expect(fake.sent).toHaveLength(1);
    for (const work of works) work();
    // The first is kept as never sent still.
    expect(new PressedStore(database).list()).toMatchObject([{ sentAt: null }]);
    const next = poller([]);
    next.threads.now = threadIs(true);
    const again = writer(next, info(), database);
    await vi.waitFor(() => expect(new PressedStore(database).list()).toEqual([]));
    expect(again.made.unsaidActs()).toEqual([]);
  });

  test('that went, and couldn’t be forgotten, is looked for by the next start and said nowhere', async () => {
    vi.useFakeTimers();
    const { made, database } = writer(poller([undefined]));
    const works = failing('drop');
    expect(await made.resolve('t1', THREAD, true, page())).toEqual({ kind: 'done' });
    works();
    const next = poller([]);
    next.threads.now = threadIs(true);
    const again = writer(next, info(), database);
    await vi.advanceTimersByTimeAsync(10_000);
    expect([again.undone.times, again.made.unsaidActs()]).toEqual([0, []]);
    expect(new PressedStore(database).list()).toEqual([]);
  });

  test('goes with its pull request as GitHub names its repo anew, to be said by that name, on its card too', async () => {
    const view = info();
    const next = poller([undefined]);
    next.threads.now = threadIs(false);
    const { made, stands, undone, database } = writer(next, view, keptBy({}));
    await vi.waitFor(() => expect(undone.times).toBe(1));
    const renamed = { owner: 'rozed-dev', name: 'renamed' };
    Object.assign(view, { repository: renamed });
    made.follow('t1');
    expect(stands()).toMatchObject([{ thread: THREAD, stands: 'notDone', ...quit }]);
    const moved = new PressedStore(database).list();
    expect(moved.map(({ pull }) => pull.repo.name)).toEqual(['renamed']);
    expect(says(made)).toMatchObject([{ view: 't1', pull: { repo: 'renamed' } }]);
    expect(new PressedStore(database).list()).toEqual([]);
    // Asked again there, nothing's left of it.
    expect(await made.resolve('t1', THREAD, true, page())).toEqual({ kind: 'done' });
    expect(stands()).toEqual([]);
  });

  test('on its way as GitHub names its repo anew stands there once it’s over', async () => {
    const view = info();
    const paused = Promise.withResolvers<ReviewWriteRefusal>();
    const { made, stands } = writer(poller([paused.promise]), view);
    const pressed = page();
    const going = made.resolve('t1', THREAD, true, pressed);
    Object.assign(view, { repository: { owner: 'rozed-dev', name: 'renamed' } });
    made.follow('t1');
    pressed.goes();
    paused.resolve({ refusal: 'paused', until: 1234 });
    await going;
    expect(stands()).toMatchObject([{ stands: 'notDone', refusal: { kind: 'paused' } }]);
    expect(says(made)).toMatchObject([{ view: 't1', pull: { repo: 'renamed' } }]);
  });

  test('is whoever pressed it’s to hear, whoever the tabs of its pull request act as by then', async () => {
    const elle = info({ acting: { kind: 'account', login: 'elle-kzn' } });
    const next = poller([]);
    next.threads.now = threadIs(false);
    const { made, stands, undone } = writer(next, elle, keptBy({}));
    await vi.waitFor(() => expect(undone.times).toBe(1));
    expect(says(made)).toEqual([left(quit, null)]);
    expect(stands()).toEqual([]);
  });

  test('that Lo stopping kept from going hadn’t gone, whatever cut it short', async () => {
    const answer = Promise.withResolvers<undefined>();
    const fake = poller([answer.promise]);
    const { made, database } = writer(fake);
    const pressed = page();
    const going = made.resolve('t1', THREAD, true, pressed);
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    // Its page is there still, but Lo has stopped telling it anything.
    made.stop();
    answer.reject(new GithubError({ kind: 'notSent', message: 'Stopped.' }));
    expect(await going).toEqual({ kind: 'refused', refusal: { kind: 'quit' } });
    const next = poller([]);
    next.threads.now = threadIs(false);
    const again = writer(next, info(), database);
    await vi.waitFor(() => expect(says(again.made)).toEqual([left(quit)]));
  });

  test('refused with nobody there to hear why is said by the next window, and with its page there by its answer alone', async () => {
    const paused = { refusal: 'paused', until: 1234 } as const;
    const refusal = { kind: 'paused', until: 1234 } as const;
    const fake = poller([paused, paused]);
    const { made, stands, undone, database } = writer(fake);
    expect(await made.resolve('t1', THREAD, true, page())).toEqual({ kind: 'refused', refusal });
    expect([stands(), made.unsaidActs(), undone.times]).toEqual([[], [], 0]);
    const pressed = page();
    pressed.goes();
    await made.resolve('t1', THREAD, true, pressed);
    expect(stands()).toMatchObject([{ stands: 'notDone', refusal }]);
    expect(undone.times).toBe(1);
    expect(says(made)).toEqual([left({ refusal })]);
    expect(new PressedStore(database).list()).toEqual([]);
  });

  test('its answer lost and its tab closed since, is said where Lo finds it didn’t go', async () => {
    vi.useFakeTimers();
    const view = info();
    const fake = poller([lost(), lost()]);
    fake.comments.set(MINE, { body: 'Start higher?' });
    const { made, undone, database } = writer(fake, view);
    await made.remove('t1', THREAD, MINE, asked, page());
    await vi.advanceTimersByTimeAsync(30_000);
    // Its tab open, that says it, and no later run does.
    expect([undone.times, made.unsaidActs()]).toEqual([0, []]);
    expect(new PressedStore(database).list()).toEqual([]);
    await made.remove('t1', THREAD, MINE, asked, page());
    Object.assign(view, { id: 'closed' });
    made.follow('t1');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(undone.times).toBe(1);
    expect(made.unsaidActs()).toEqual([left({ comment: MINE, change: 'delete' }, null)]);
    expect(new PressedStore(database).list()).toHaveLength(1);
  });

  test('that nobody could tell of is said no more once it’s asked to be looked for again', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    const { made, stands } = writer(fake);
    await made.resolve('t1', THREAD, true);
    fake.threads.now = new GithubError({ kind: 'notFound', message: 'gone' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(made.unsaidActs()).toEqual([left({ stands: 'unknown' })]);
    made.checkAct('t1', THREAD);
    expect(stands()).toMatchObject([{ stands: 'checking' }]);
    expect(made.unsaidActs()).toEqual([]);
  });

  test('is forgotten with its account, and as another is asked of the thread', async () => {
    const paused = { refusal: 'paused', until: 1234 } as const;
    const answer = Promise.withResolvers<undefined>();
    const fake = poller([paused, answer.promise, paused]);
    const { made, database } = writer(fake);
    await made.resolve('t1', THREAD, true);
    const again = made.resolve('t1', THREAD, true);
    expect(made.unsaidActs()).toEqual([]);
    answer.resolve(undefined);
    expect(await again).toEqual({ kind: 'done' });
    await made.resolve('t1', THREAD, true);
    made.forget('Rozed-Bot');
    expect(made.unsaidActs()).toEqual([]);
    expect(new PressedStore(database).list()).toEqual([]);
  });

  test('is kept no more once its account is removed, though it was on its way', async () => {
    vi.useFakeTimers();
    const paused = { refusal: 'paused', until: 1234 } as const;
    for (const answer of [paused, lost()]) {
      const going = Promise.withResolvers<ReviewWriteRefusal>();
      const fake = poller([going.promise]);
      const { made, database, undone } = writer(fake);
      const pressed = page();
      const first = made.resolve('t1', THREAD, true, pressed);
      const waiting = made.resolve('t1', 'PRRT_2', true, pressed);
      await vi.advanceTimersByTimeAsync(0);
      pressed.goes();
      made.forget('rozed-bot');
      if (answer instanceof Error) going.reject(answer);
      else going.resolve(answer);
      await first;
      const refusal = { kind: 'github', message: 'The account was removed.' };
      expect(await waiting).toEqual({ kind: 'refused', refusal });
      await vi.advanceTimersByTimeAsync(30_000);
      // Nor is anything asked as an account that's gone.
      expect([undone.times, made.unsaidActs(), fake.readAt]).toEqual([0, [], []]);
      expect(new PressedStore(database).list()).toEqual([]);
      expect(fake.sent).toHaveLength(1);
    }
  });

  test('is looked for no more once its account is removed', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    const { made, database, undone } = writer(fake);
    await made.resolve('t1', THREAD, true);
    made.forget('rozed-bot');
    fake.threads.now = threadIs(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect([undone.times, made.unsaidActs(), fake.readAt]).toEqual([0, [], []]);
    expect(new PressedStore(database).list()).toEqual([]);
  });
});

test('Lo changes only your own comments, and checks a delete against what the question showed', () => {
  const row = {
    id: MINE,
    author: 'Rozed-Bot',
    authorType: 'User',
    body: 'x',
    state: 'SUBMITTED' as const,
    createdAt: '2026-11-13T11:00:00Z',
    url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
    hidden: null,
    viewerCanUpdate: true,
    viewerCanDelete: false,
    review: null,
  };
  expect(changeRefused(row, 'rozed-bot', 'edit')).toBeUndefined();
  expect(changeRefused(row, 'rozed-bot', 'delete')).toEqual({ kind: 'notAllowed', reasons: [] });
  expect(changeRefused({ ...row, author: null }, 'rozed-bot', 'edit')).toEqual({
    kind: 'theirs',
    author: null,
  });
  const now = {
    body: 'Text\r\n',
    author: 'rozed-bot',
    state: 'PENDING' as const,
    lastEditedAt: undefined,
    editor: undefined,
    viewerDidAuthor: true,
    viewerCanUpdate: true,
    viewerCanDelete: true,
    cannotUpdate: [],
    threadComments: 1,
    resolved: false,
    reviewComments: 2,
  };
  const asked = { body: 'Text', pending: true, onlyComment: true };
  expect(sinceAsked(asked, now)).toBeUndefined();
  // Shown as posted while the review it's in was on its way, and pending still.
  expect(sinceAsked({ ...asked, pending: false }, now)).toBeUndefined();
  expect(sinceAsked(asked, { ...now, state: 'SUBMITTED' })).toBe('posted');
  expect(sinceAsked(asked, { ...now, body: 'Texts' })).toBe('changed');
  expect(sinceAsked(asked, { ...now, threadComments: 2 })).toBe('replied');
  expect(sinceAsked({ ...asked, onlyComment: false }, now)).toBe('alone');
});

/** Whether each of `acts` says thread `THREAD`'s change is on its way. */
function actsOnWay(acts: readonly ActsView[]): boolean[] {
  return acts.map((each) =>
    each.acts.some((row) => row.thread === THREAD && ['waiting', 'sending'].includes(row.stands)),
  );
}

test('acts say whose changes they are, and none of another account’s', async () => {
  const fake = poller([new Promise<undefined>(() => {})]);
  const view = info();
  const { made, acts } = writer(fake, view);
  void made.resolve('t1', THREAD, true);
  expect(acts.at(-1)).toMatchObject({ id: 't1', login: 'rozed-bot', acts: [{ thread: THREAD }] });
  Object.assign(view, { acting: { kind: 'account', login: 'elle-kzn' } });
  made.follow('t1');
  expect(acts.at(-1)).toEqual({ id: 't1', login: 'elle-kzn', acts: [] });
  Object.assign(view, { acting: { kind: 'anonymous' } });
  made.follow('t1');
  expect(acts.at(-1)).toEqual({ id: 't1', login: null, acts: [] });
});

/** Whether each of `published` says an edit is on its way. */
function editOnWay(published: readonly DraftsView[]): boolean[] {
  return published.map((each) =>
    each.drafts.some(
      (row) =>
        row.place.kind === 'edit' &&
        (row.sent !== null || row.sending === 'waiting' || row.sending === 'sending'),
    ),
  );
}

test('acts says a change is on its way, then that it isn’t, before every answer but a refusal given at once', async () => {
  const asked = { body: 'Start higher?', pending: false, onlyComment: true };
  /** The answer `ask` gets, and what `acts` said of it from the moment it was asked. */
  async function said(
    ask: (made: Writer) => Promise<ActOutcome>,
    answers: Answer[] = [undefined],
    view = info(),
    resolvable = true,
  ) {
    const fake = poller(answers);
    fake.threads.held = {
      nodes: [
        thread([{ id: MINE, author: 'rozed-bot', body: 'Start higher?' }], {
          viewerCanResolve: resolvable,
        }),
      ],
      missing: 0,
    };
    fake.comments.set(MINE, { body: 'Start higher?' });
    const { made, acts } = writer(fake, view);
    const from = acts.length;
    const outcome = await ask(made);
    return { outcome, shown: actsOnWay(acts.slice(from)) };
  }
  const answered = [
    await said((made) => made.resolve('t1', THREAD, true)),
    await said((made) => made.resolve('t1', THREAD, true), [], info(), false),
    await said((made) => made.resolve('t1', THREAD, true), [{ refusal: 'paused', until: 1 }]),
    await said((made) => made.resolve('t1', THREAD, true), [new Error('No network.')]),
    await said((made) => made.remove('t1', THREAD, MINE, asked)),
    await said((made) => made.remove('t1', THREAD, MINE, { ...asked, body: 'Older.' })),
  ];
  expect(answered.map(({ outcome }) => outcome.kind)).toEqual([
    'done',
    'refused',
    'refused',
    'refused',
    'done',
    'refused',
  ]);
  for (const { outcome, shown } of answered) {
    expect(outcome.kind === 'refused' && refusedAtOnce(outcome.refusal)).toBe(false);
    expect(shown[0]).toBe(true);
    expect(shown.at(-1)).toBe(false);
  }
  const atOnce = [
    await said(
      (made) => made.resolve('t1', THREAD, true),
      [],
      info({ acting: { kind: 'anonymous' } }),
    ),
    await said((made) => made.resolve('t1', THREAD, true), [], info({ run: [82, 83] })),
  ];
  // Another change to the thread on its way.
  const fake = poller([new Promise<undefined>(() => {})]);
  const busy = writer(fake);
  void busy.made.resolve('t1', THREAD, true);
  const before = busy.acts.length;
  const again = busy.made.resolve('t1', THREAD, false);
  expect(busy.acts.length).toBe(before);
  atOnce.push({ outcome: await again, shown: [] });
  for (const { outcome, shown } of atOnce) {
    expect(outcome.kind === 'refused' && refusedAtOnce(outcome.refusal)).toBe(true);
    expect(shown).toEqual([]);
  }
});

/**
 * The answer to an edit, GitHub's text being `now`, and what the drafts said of it from the moment
 * it was sent: with no `base`, as for a draft that lost what it started from.
 */
async function editSaid(now: string | undefined, base = true) {
  const fake = poller([undefined]);
  const { made, published } = writer(fake);
  if (base) await made.editing('t1', EDIT, 'Start higher?');
  made.save('t1', 'rozed-bot', EDIT, 'Mine.');
  if (now !== undefined) fake.comments.set(MINE, { body: now });
  const from = published.length;
  const outcome = await made.edit('t1', EDIT, 'Mine.');
  return { outcome, shown: editOnWay(published.slice(from)) };
}

test('the drafts say an edit is on its way, then that it isn’t, before every answer but a refusal given at once', async () => {
  for (const { outcome, shown } of [
    await editSaid('Start higher?'),
    await editSaid('Edited elsewhere.'),
    await editSaid(undefined),
  ]) {
    expect(outcome.kind === 'refused' && refusedAtOnce(outcome.refusal)).toBe(false);
    expect(shown[0]).toBe(true);
    expect(shown.at(-1)).toBe(false);
  }
  const { outcome, shown } = await editSaid('Start higher?', false);
  expect(outcome).toEqual({ kind: 'refused', refusal: { kind: 'noBase' } });
  expect(refusedAtOnce({ kind: 'noBase' })).toBe(true);
  expect(shown).toEqual([]);
});
