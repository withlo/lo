import {
  type Cached,
  PENDING_REVIEW,
  type PendingReviewRead,
  type PollEvent,
  type PollStatus,
  PullRef,
  type ReadKind,
  type ReadPriorityNow,
  REVIEW_THREADS,
  type ReviewThread,
  type ReviewThreadList,
} from '@lo/github';
import { expect, test } from 'vitest';

import type { PullTabInfo } from '../../tab/service.ts';
import type { Compared, ReviewView, ThreadsSent, ThreadsView } from '../contract.ts';
import { type AsOf, viewOf } from '../sendings.ts';
import {
  reviewRow,
  ThreadReads,
  type ThreadReadsOptions,
  type ThreadsPoller,
  threadRows,
} from './threads.ts';

const HEAD = 'a'.repeat(40);
const PULL = new PullRef('rozed-dev', 'e2e', 94);

/** A thread on `path`'s line 5 as GitHub gives it, with one comment by rozed-bot. */
function node(id: string, path = 'src/backoff.ts'): ReviewThread {
  return {
    id,
    path,
    subjectType: 'LINE',
    diffSide: 'RIGHT',
    startDiffSide: null,
    line: 5,
    startLine: null,
    originalLine: 5,
    originalStartLine: null,
    isOutdated: false,
    isResolved: false,
    viewerCanReply: true,
    viewerCanResolve: true,
    viewerCanUnresolve: false,
    comments: {
      totalCount: 1,
      pageInfo: { hasNextPage: false, endCursor: null },
      nodes: [
        {
          id: `${id}-c`,
          author: { __typename: 'User', login: 'rozed-bot' },
          body: 'Fixture C: a comment.',
          state: 'SUBMITTED',
          createdAt: '2026-11-13T12:00:00Z',
          url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
          isMinimized: false,
          minimizedReason: null,
          viewerCanUpdate: true,
          viewerCanDelete: true,
          commit: { oid: HEAD },
          originalCommit: { oid: HEAD },
          pullRequestReview: { id: `${id}-review` },
        },
      ],
    },
  };
}

function list(...ids: string[]): ReviewThreadList {
  return { nodes: ids.map((id) => node(id)), missing: 0 };
}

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
    drawn: false,
    run: undefined,
    ...overrides,
  };
}

/** A poller holding `threads` and `review`, with events the test sends, and what it was asked. */
function fakePoller(threads: ReviewThreadList | Error, review: PendingReviewRead) {
  const listeners = new Set<(event: PollEvent) => void>();
  const watchers = new Set<() => void>();
  const asked: string[] = [];
  const held: {
    threads: ReviewThreadList | Error;
    review: PendingReviewRead;
    /** Who the threads' first read said waits on it. */
    first?: ReadPriorityNow | undefined;
  } = { threads, review };
  let status: PollStatus = { rateLimit: { kind: 'normal' }, offline: undefined, signedOut: false };
  function cachedRead(
    pull: PullRef,
    kind: ReadKind<ReviewThreadList>,
  ): Cached<ReviewThreadList> | undefined;
  function cachedRead(
    pull: PullRef,
    kind: ReadKind<PendingReviewRead>,
  ): Cached<PendingReviewRead> | undefined;
  function cachedRead(_: PullRef, kind: { name: string }) {
    const value = kind.name === REVIEW_THREADS.name ? held.threads : held.review;
    return value instanceof Error ? undefined : { value, fetchedAt: 0 };
  }
  const poller: ThreadsPoller = {
    reviewThreads(pull, first) {
      asked.push(`threads ${pull.key}`);
      held.first = first;
      return held.threads instanceof Error
        ? Promise.reject(held.threads)
        : Promise.resolve({ value: held.threads, fetchedAt: 0 });
    },
    pendingReview(pull) {
      asked.push(`review ${pull.key}`);
      return Promise.resolve({ value: held.review, fetchedAt: 0 });
    },
    readAfresh(pull, kind) {
      asked.push(`afresh ${kind.name} ${pull.key}`);
      return { read: 1, generation: 1 };
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onChange(listener) {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
    status: () => status,
    cachedRead,
  };
  const send = (event: PollEvent) => {
    for (const listener of listeners) listener(event);
  };
  /** The poller's status changes to `next`. */
  const change = (next: Partial<PollStatus>) => {
    status = { ...status, ...next };
    for (const watcher of watchers) watcher();
  };
  return { poller, asked, held, send, change, listeners, watchers };
}

/** Reads as `options` say, with what they publish and log. */
function reads(
  poller: ThreadsPoller,
  options: {
    view?: () => PullTabInfo | undefined;
    onScreen?: () => string | undefined;
    compared?: () => Compared | null;
    sends?: ThreadReadsOptions['sends'];
  } = {},
) {
  const sendings: ThreadsSent[] = [];
  /** Each sending as a window that heard those before it has the view. */
  const threads: ThreadsView[] = [];
  const heard = new Map<string, AsOf>();
  const reviews: ReviewView[] = [];
  const logged: string[] = [];
  const reading = new ThreadReads({
    poller: () => Promise.resolve(poller),
    view: options.view ?? (() => info()),
    onScreen: options.onScreen ?? (() => 't1'),
    compared: options.compared ?? (() => null),
    publishThreads(sent) {
      const view = viewOf(sent, heard.get(sent.id));
      if (!view) throw new Error(`Sending ${sent.turn} doesn’t go on from the one before it.`);
      heard.set(sent.id, { turn: sent.turn, threads: view.threads });
      sendings.push(sent);
      threads.push(view);
    },
    publishReview: (view) => reviews.push(view),
    ...(options.sends ? { sends: options.sends } : {}),
    log: (line) => logged.push(line),
  });
  return { reading, sendings, threads, reviews, logged };
}

/** Lets the reads' promises settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

test('reads a view’s threads and pending review once it’s on screen, and sends them', async () => {
  const github = fakePoller(list('T1'), { kind: 'read', review: undefined });
  let shown: string | undefined;
  const { reading, sendings, threads, reviews } = reads(github.poller, {
    // Before GitHub says which head it's at.
    view: () => info({ shown: undefined, latest: undefined, head: undefined }),
    onScreen: () => shown,
  });
  reading.follow('t1');
  await settled();
  expect(github.asked).toEqual([]);
  expect(threads.at(-1)).toMatchObject({ id: 't1', status: 'loading', threads: [] });
  expect(reviews.at(-1)).toEqual({ id: 't1', review: { kind: 'loading' } });

  shown = 't1';
  reading.follow('t1');
  reading.follow('t1');
  await settled();
  expect(github.asked).toEqual([`threads ${PULL.key}`, `review ${PULL.key}`]);
  expect(threads.at(-1)).toMatchObject({ status: 'ready', missing: 0, problem: null });
  expect(threads.at(-1)?.threads.map((thread) => thread.id)).toEqual(['T1']);
  expect(reviews.at(-1)).toEqual({ id: 't1', review: { kind: 'none' } });
  expect(reading.current('t1')).toEqual({
    threads: threads.at(-1),
    turn: sendings.at(-1)?.turn,
    review: reviews.at(-1),
  });
  expect(reading.current('t2')).toEqual({ threads: undefined, review: undefined });
  // The first read goes ahead of the account's other reads while the view is on screen, as the
  // diff's first draw waits on it.
  const { first } = github.held;
  const now = () => (typeof first === 'function' ? first() : first);
  expect(now()).toBe('foreground');
  shown = 't2';
  expect(now()).toBe('background');
});

test('follows the poller’s reads of the pull request, and says when the first fails', async () => {
  const github = fakePoller(list('T1'), { kind: 'read', review: undefined });
  const { reading, threads } = reads(github.poller);
  reading.follow('t1');
  await settled();
  const sent = threads.length;
  github.held.threads = list('T1', 'T2');
  github.send({
    kind: 'read',
    name: PENDING_REVIEW.name,
    pull: new PullRef('rozed-dev', 'e2e', 1),
  });
  github.send({
    kind: 'read',
    name: REVIEW_THREADS.name,
    pull: new PullRef('rozed-dev', 'e2e', 1),
  });
  expect(threads).toHaveLength(sent);
  github.send({ kind: 'confirmed', name: REVIEW_THREADS.name, pull: PULL });
  expect(threads.at(-1)?.threads.map((thread) => thread.id)).toEqual(['T1', 'T2']);
  // Those that put the first ones right say so, and the next don't.
  github.held.threads = list('T1', 'T2', 'T3');
  github.send({ kind: 'read', name: REVIEW_THREADS.name, pull: PULL, amends: true });
  expect(threads.at(-1)?.amends).toBe(true);
  github.held.threads = list('T1', 'T2');
  github.send({ kind: 'read', name: REVIEW_THREADS.name, pull: PULL });
  expect(threads.at(-1)?.amends).toBeUndefined();
  // What was read stays though a read fails later.
  github.send({
    kind: 'readFailed',
    name: REVIEW_THREADS.name,
    pull: PULL,
    error: { kind: 'inconsistent', message: 'changed while read' },
  });
  expect(threads.at(-1)?.status).toBe('ready');
  reading.stop();
  expect(github.listeners.size).toBe(0);

  const failing = fakePoller(new Error('GitHub refused it'), { kind: 'unknown', why: 'left out' });
  const second = reads(failing.poller);
  second.reading.follow('t1');
  await settled();
  expect(second.threads.at(-1)).toMatchObject({ status: 'failed', problem: 'GitHub refused it' });
  expect(second.reviews.at(-1)).toEqual({ id: 't1', review: { kind: 'unknown' } });
  expect(second.logged).toEqual([`${PULL.toString()}: GitHub refused it`]);

  // Asked again, after the read failed, it reads again from the start; one that gave all isn't.
  failing.held.threads = list('T2');
  failing.asked.length = 0;
  void second.reading.reread('t1');
  expect(second.threads.at(-1)?.status).toBe('loading');
  await settled();
  expect(second.threads.at(-1)).toMatchObject({ status: 'ready', problem: null });
  expect(second.threads.at(-1)?.threads.map((row) => row.id)).toEqual(['T2']);
  expect(failing.asked).toEqual([`threads ${PULL.key}`, `review ${PULL.key}`]);
  void second.reading.reread('t1');
  await settled();
  expect(failing.asked).toHaveLength(2);
  second.reading.stop();
  expect(failing.listeners.size).toBe(0);
});

test('asked again after GitHub left some comments out, it reads them again, keeping what it has', async () => {
  const github = fakePoller({ ...list('T1'), missing: 1 }, { kind: 'read', review: undefined });
  const { reading, threads } = reads(github.poller);
  reading.follow('t1');
  await settled();
  expect(threads.at(-1)).toMatchObject({ status: 'ready', missing: 1 });
  const sent = threads.length;
  github.asked.length = 0;
  let isRead = false;
  const again = () => {
    isRead = false;
    void reading.reread('t1').then(() => (isRead = true));
  };

  again();
  await settled();
  expect(github.asked).toEqual([`afresh ${REVIEW_THREADS.name} ${PULL.key}`]);
  expect(threads).toHaveLength(sent);
  expect(isRead).toBe(false);
  // It says once GitHub answered, though that's the same.
  github.send({ kind: 'confirmed', name: PENDING_REVIEW.name, pull: PULL });
  await settled();
  expect(isRead).toBe(false);
  github.send({ kind: 'confirmed', name: REVIEW_THREADS.name, pull: PULL });
  await settled();
  expect(isRead).toBe(true);

  // Or once nothing can be read, and at once while nothing can.
  again();
  await settled();
  expect(isRead).toBe(false);
  github.change({
    offline: { since: 0, retryAt: 1, cause: { kind: 'offline' }, error: 'The network is down.' },
  });
  await settled();
  expect(isRead).toBe(true);
  again();
  await settled();
  expect(isRead).toBe(true);
  expect(github.asked).toHaveLength(2);
  reading.stop();
  expect(github.listeners.size).toBe(0);
});

test('names the sends that made the comments it reads, and those your pending review counts', async () => {
  const github = fakePoller(list('T1', 'T2'), { kind: 'read', review: undefined });
  /** The send that made each comment, by its ID. */
  const made = new Map<string, string>();
  /** The threads that may be on another line than they were written on. */
  const moved = new Set<string>();
  const { reading, threads, reviews } = reads(github.poller, {
    sends: {
      named: (login, pull, rows) =>
        rows.map((row) => ({
          ...row,
          ...(moved.has(row.id) ? { baseMoved: true } : {}),
          comments: row.comments.map((comment) => {
            const sent = made.get(`${login} ${pull.key} ${comment.id}`);
            return sent === undefined ? comment : { ...comment, sent };
          }),
        })),
      taken: () => [...made.values()],
    },
  });
  const sent = () =>
    threads.at(-1)?.threads.map(({ comments }) => comments.map((each) => each.sent));
  reading.follow('t1');
  await settled();
  expect(sent()).toEqual([[undefined], [undefined]]);
  expect(reviews.at(-1)).toEqual({ id: 't1', review: { kind: 'none' } });
  // One found among threads read before it was known: they're sent again, with nothing read.
  made.set(`rozed-bot ${PULL.key} T2-c`, 'one');
  const { length } = github.asked;
  reading.renamed('elle-kzn', PULL);
  expect(sent()).toEqual([[undefined], [undefined]]);
  reading.renamed('rozed-bot', PULL);
  expect(sent()).toEqual([[undefined], ['one']]);
  // So is your pending review, which says what it counts by then.
  expect(reviews.at(-1)).toEqual({ id: 't1', review: { kind: 'none' }, sent: ['one'] });
  expect(github.asked).toHaveLength(length);
  // Told with nothing new to say, neither is.
  const told = [threads.length, reviews.length];
  reading.renamed('rozed-bot', PULL);
  expect([threads.length, reviews.length]).toEqual(told);
  moved.add('T1');
  reading.renamed('rozed-bot', PULL);
  expect(threads.at(-1)?.threads.map(({ baseMoved }) => baseMoved)).toEqual([true, undefined]);
  // Your pending review, read since, counts it.
  github.held.review = {
    kind: 'read',
    review: { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 1 } },
  };
  github.send({ kind: 'read', name: PENDING_REVIEW.name, pull: PULL });
  expect(reviews.at(-1)).toMatchObject({ review: { kind: 'pending', id: 'PRR_1' }, sent: ['one'] });
});

test('a view acting as nobody, or showing a run of layers, reads none', async () => {
  const github = fakePoller(list('T1'), { kind: 'read', review: undefined });
  let view = info({ acting: { kind: 'anonymous' } });
  const { reading, threads } = reads(github.poller, { view: () => view });
  reading.follow('t1');
  await settled();
  expect(threads.at(-1)).toMatchObject({ status: 'signIn', threads: [] });
  view = info({ run: [82, 83] });
  reading.follow('t1');
  await settled();
  expect(threads.at(-1)).toMatchObject({ status: 'run', threads: [] });
  expect(github.asked).toEqual([]);
  // As rozed-bot again, it starts afresh, and reads.
  view = info();
  reading.follow('t1');
  await settled();
  expect(threads.at(-1)).toMatchObject({ status: 'ready' });
});

test('sends the comparison of revisions a view shows as it changes', () => {
  const github = fakePoller(list(), { kind: 'read', review: undefined });
  let compared: Compared | null = null;
  const { reading, threads } = reads(github.poller, { compared: () => compared });
  reading.follow('t1');
  const sent = threads.length;
  reading.compared('t1');
  expect(threads).toHaveLength(sent);
  compared = { key: 'r1..r2', from: HEAD, replayed: false };
  reading.compared('t1');
  expect(threads.at(-1)?.compared).toEqual(compared);
  reading.compared('t1');
  expect(threads).toHaveLength(sent + 1);
});

test('sends the threads that changed, and the others by their IDs', async () => {
  const github = fakePoller(list('T1', 'T2', 'T3'), { kind: 'read', review: undefined });
  let compared: Compared | null = null;
  const { reading, sendings } = reads(github.poller, { compared: () => compared });
  reading.follow('t1');
  await settled();
  const first = sendings.at(-1);
  expect(first).toMatchObject({ after: null, threads: [{ id: 'T1' }, { id: 'T2' }, { id: 'T3' }] });
  // The poller reads them all again, as it does once anything of them changed.
  github.held.threads = {
    nodes: [node('T1'), { ...node('T2'), isResolved: true }, node('T4')],
    missing: 0,
  };
  github.send({ kind: 'read', name: REVIEW_THREADS.name, pull: PULL });
  const next = sendings.at(-1);
  expect(next).toMatchObject({
    after: first?.turn,
    threads: ['T1', { id: 'T2', resolved: true }, { id: 'T4' }],
  });
  compared = { key: 'r1..r2', from: HEAD, replayed: false };
  reading.compared('t1');
  expect(sendings.at(-1)).toMatchObject({
    after: next?.turn,
    threads: ['T1', 'T2', 'T4'],
    compared,
  });
});

test('a closed view is let go', async () => {
  const github = fakePoller(list('T1'), { kind: 'read', review: undefined });
  let view: PullTabInfo | undefined = info();
  const { reading } = reads(github.poller, { view: () => view });
  reading.follow('t1');
  await settled();
  view = undefined;
  reading.follow('t1');
  expect(reading.current('t1').threads).toBeUndefined();
  expect(github.listeners.size).toBe(0);
});

test('rows leave out a path longer than any file’s, and keep each author’s kind and review', () => {
  const long = node('LONG', 'x'.repeat(4097));
  const rows = threadRows({ nodes: [node('T1'), long], missing: 1 });
  expect(rows.map((row) => row.id)).toEqual(['T1']);
  expect(rows[0]?.comments[0]).toMatchObject({
    author: 'rozed-bot',
    authorType: 'User',
    review: 'T1-review',
  });
  expect(reviewRow({ kind: 'unknown', why: 'left out' })).toEqual({ kind: 'unknown' });
});

test('a first read the poller can’t answer now fails with why, and the threads come once read', async () => {
  const github = fakePoller(list('T1'), { kind: 'read', review: undefined });
  // As the poller does before GitHub answers: it has nothing yet.
  github.poller.reviewThreads = () => Promise.resolve(undefined);
  const { reading, threads } = reads(github.poller);
  reading.follow('t1');
  await settled();
  expect(threads.at(-1)?.status).toBe('loading');
  github.change({
    offline: { since: 0, retryAt: 1, cause: { kind: 'offline' }, error: 'The network is down.' },
  });
  // Why, as a cause, for the window to word.
  expect(threads.at(-1)).toMatchObject({
    status: 'failed',
    problem: null,
    stall: { kind: 'offline' },
  });
  github.send({ kind: 'read', name: REVIEW_THREADS.name, pull: PULL });
  expect(threads.at(-1)).toMatchObject({ status: 'ready', problem: null, stall: undefined });
  reading.stop();
  expect(github.watchers.size).toBe(0);

  // A rate limit that holds every read, or an account signed out, ends the wait the same way.
  const stalls: Partial<PollStatus>[] = [
    { rateLimit: { kind: 'paused', until: 0, reason: { kind: 'secondary' } } },
    { signedOut: true },
  ];
  for (const status of stalls) {
    const held = fakePoller(list('T1'), { kind: 'read', review: undefined });
    held.poller.reviewThreads = () => Promise.resolve(undefined);
    held.change(status);
    const again = reads(held.poller);
    again.reading.follow('t1');
    await settled();
    expect(again.threads.at(-1)?.status).toBe('failed');
    // When the limit resets; the account by its login.
    expect(again.threads.at(-1)?.stall).toEqual(
      status.signedOut
        ? { kind: 'signedOut', login: 'rozed-bot' }
        : { kind: 'rateLimit', resets: 0 },
    );
  }
});

test('keeps its threads as the view is switched to another account, without what was the first one’s, until they’re read', async () => {
  const draft = node('T2');
  const [pending] = draft.comments.nodes ?? [];
  const github = fakePoller(
    {
      nodes: [
        node('T1'),
        {
          ...draft,
          comments: { ...draft.comments, nodes: pending ? [{ ...pending, state: 'PENDING' }] : [] },
        },
      ],
      missing: 0,
    },
    { kind: 'read', review: undefined },
  );
  let login = 'rozed-bot';
  const { reading, threads, reviews } = reads(github.poller, {
    view: () => info({ acting: { kind: 'account', login } }),
  });
  reading.follow('t1');
  await settled();
  expect(threads.at(-1)?.threads.map((thread) => thread.id)).toEqual(['T1', 'T2']);
  login = 'elle-kzn';
  github.held.threads = new Error('GitHub didn’t answer.');
  reading.follow('t1');
  // At once, and though the read as elle-kzn fails.
  for (const wait of [() => Promise.resolve(), settled]) {
    await wait();
    expect(threads.at(-1)).toMatchObject({
      status: 'ready',
      threads: [
        {
          id: 'T1',
          viewerCanReply: false,
          viewerCanResolve: false,
          viewerCanUnresolve: false,
          comments: [{ viewerCanUpdate: false, viewerCanDelete: false }],
        },
      ],
    });
    expect(threads.at(-1)?.threads).toHaveLength(1);
  }
  expect(reviews.findLast(({ review }) => review.kind === 'loading')).toBeDefined();
  github.held.threads = list('T1', 'T3');
  github.send({ kind: 'read', name: REVIEW_THREADS.name, pull: PULL });
  expect(threads.at(-1)?.threads).toMatchObject([
    { id: 'T1', viewerCanReply: true },
    { id: 'T3', viewerCanReply: true },
  ]);
});
