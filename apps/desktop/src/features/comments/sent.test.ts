// A comment sent from Lo is one comment, counted once, at every moment from its press on: main
// tells which of the comments it reads each send made, the window draws and counts what's on its way
// by that, and GitHub may have a comment, and Lo read it, well before its answer comes, or without
// one. Main's writer and reads, and the window's threads, are the app's own here; the account's
// poller stands in for GitHub, and reads what it's told to, when it's told to.

import {
  type Cached,
  GithubError,
  PENDING_REVIEW,
  type PendingReviewRead,
  type PollEvent,
  PullRef,
  REVIEW_THREADS,
  type ReviewThread,
  type ReviewThreadList,
  type SendHooks,
  type Sent,
} from '@lo/github';
import { describe, expect, onTestFinished, test, vi } from 'vitest';

import { openDatabase } from '../../main/database.ts';
import { migrate } from '../../main/migrations.ts';
import { type PullTabInfo, writtenIn } from '../tab/service.ts';
import type { DraftsView, ThreadPlaceRow } from './contract.ts';
import { DraftStore } from './main/drafts.ts';
import { PressedStore } from './main/pressed.ts';
import { ThreadReads, type ThreadsPoller } from './main/threads.ts';
import { Writer, type WriterPoller } from './main/writer.ts';
import { outbox } from './window/outbox.ts';
import { hearThreads, held, layComment, takeReview } from './window/threads.ts';

vi.mock('./window/main.ts', () => ({
  main: () => ({ current: () => Promise.resolve({}) }),
  commentsJobs: () => ({ excerpts: ({ bodies }: { bodies: string[] }) => Promise.resolve(bodies) }),
}));

const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('./migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\//, '/src/features/comments/'), sql]),
);

const HEAD = 'a'.repeat(40);
const PULL = new PullRef('rozed-dev', 'e2e', 94);
const SEND = 'c3b6a1de-52a5-4d0b-8a53-0f6a4b0f1a01';

/** The comment sent, on new line 5 of `src/backoff.ts`. */
const TEXT = 'Does the first wait need a cap?';
const PLACE: ThreadPlaceRow = {
  kind: 'thread',
  commit: HEAD,
  path: 'src/backoff.ts',
  lines: { start: null, end: { side: 'RIGHT', number: 5 } },
};

/**
 * The thread GitHub makes of it, `made` by its clock, in rozed-bot's pending review: or another like
 * it, with a number of its own, as one written on github.com.
 */
function threadMade(made: string, number = 1, body = TEXT): ReviewThread {
  return {
    id: `T_${number}`,
    path: 'src/backoff.ts',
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
          id: `C_${number}`,
          author: { __typename: 'User', login: 'rozed-bot' },
          body,
          state: 'PENDING',
          createdAt: made,
          url: `https://github.com/rozed-dev/e2e/pull/94#discussion_r${number}`,
          isMinimized: false,
          minimizedReason: null,
          viewerCanUpdate: true,
          viewerCanDelete: true,
          commit: { oid: HEAD },
          originalCommit: { oid: HEAD },
          pullRequestReview: { id: 'PRR_1' },
        },
      ],
    },
  };
}

/** What the poller reads of the pull request: its threads, and rozed-bot's pending review. */
interface Reads {
  threads: ReviewThreadList;
  review: PendingReviewRead;
}

/** GitHub with `threads`, each a pending comment, those named in `out` left out of what it gives. */
function holding(threads: readonly ReviewThread[], out: readonly string[] = []): Reads {
  const review = {
    id: 'PRR_1',
    commit: { oid: HEAD },
    comments: { totalCount: threads.length },
  };
  const nodes = threads.filter(({ id }) => !out.includes(id));
  return {
    threads: { nodes, missing: threads.length - nodes.length },
    review: { kind: 'read', review: threads.length === 0 ? undefined : review },
  };
}

/** What happens between the press and its end: GitHub's answer comes, or is lost, or Lo reads. */
type Step = 'answered' | 'lost' | 'threads' | 'review';

/** Each of `orders`, by what happens in it. */
function named(orders: readonly (readonly Step[])[]) {
  return orders.map((order) => [order.join(', then '), order] as const);
}

/** Another comment of the pending review, there before. */
function another(): ReviewThread {
  return threadMade(new Date().toISOString(), 2, 'Another.');
}

/** What GitHub has beside the comment sent. */
interface Beside {
  /** What your pending review held before. */
  readonly had?: readonly ReviewThread[];
  /** One like it, written on github.com meanwhile, which GitHub gives alone until it answers. */
  readonly alike?: ReviewThread;
  /** The threads GitHub leaves out of what it gives, by ID. */
  readonly out?: readonly string[];
}

/** Sends the comment, which GitHub makes at once and hasn't answered for: what's drawn from then. */
async function pressed(view: string, { had = [], alike, out = [] }: Beside = {}) {
  const listeners = new Set<(event: PollEvent) => void>();
  const answer = Promise.withResolvers<Sent>();
  let posts = 0;
  let github = holding(had, out);
  /** What the poller last read of it, or was told by an answer. */
  const read = holding(had, out);
  const has = (name: string) => (name === REVIEW_THREADS.name ? read.threads : read.review);
  /** The poller holds what GitHub has of the read `name`, and says so where that's new. */
  const reads = (name: string) => {
    const was = JSON.stringify(has(name));
    if (name === REVIEW_THREADS.name) read.threads = github.threads;
    else read.review = github.review;
    if (JSON.stringify(has(name)) === was) return;
    for (const listener of listeners) listener({ kind: 'read', pull: PULL, name });
  };
  const fake = {
    status: () => ({ rateLimit: { kind: 'normal' }, offline: undefined, signedOut: false }),
    pullRequest: () => ({ details: { id: 'PR_94', headRefOid: HEAD, baseRefOid: HEAD } }),
    reviewThreads: () => Promise.resolve({ value: read.threads, fetchedAt: 0 }),
    pendingReview: () => Promise.resolve({ value: read.review, fetchedAt: 0 }),
    cachedRead: (_pull: PullRef, { name }: { name: string }): Cached<unknown> => ({
      value: has(name),
      fetchedAt: 0,
    }),
    onChange: () => () => undefined,
    onEvent(listener: (event: PollEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async sendReview(_pull: PullRef, _write: unknown, { made }: SendHooks = {}) {
      posts += 1;
      const one = threadMade(new Date().toISOString());
      github = holding([...had, alike ?? one], out);
      const sent = await answer.promise;
      if (alike) github = holding([...had, alike, one], out);
      made?.(sent);
      // The answer says what the reads hold by then, and nobody is told where they did already.
      reads(REVIEW_THREADS.name);
      reads(PENDING_REVIEW.name);
      return sent;
    },
    readOnce: () => Promise.reject(new Error('Nothing else is read here.')),
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are used.
  const poller = fake as unknown as ThreadsPoller & WriterPoller;

  const info: PullTabInfo = {
    id: view,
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
  /** Each state the window drew since the press, and what's drawn now. */
  const drawn = new Set<string>();
  const now = () => {
    const { threads, review } = held.get(view);
    const pending = review?.review.kind === 'pending' ? review.review.comments : 0;
    return `${threads?.threads.length ?? 0} shown, ${pending} pending`;
  };
  const going = {
    send: SEND,
    place: PLACE,
    text: TEXT,
    author: 'rozed-bot',
    on: HEAD,
    pending: true,
    at: Date.now(),
  };
  /** The window hears how its send stands by its draft, which goes once GitHub has the comment. */
  const heard = ({ drafts }: DraftsView) => {
    if (outbox.get(view).length === 0) return;
    const row = drafts.find(({ send }) => send === SEND);
    const checking = row?.sending === 'checking' ? 'checking' : 'sending';
    layComment(view, { ...going, state: row ? checking : 'sent' });
    drawn.add(now());
  };
  const database = openDatabase(':memory:');
  migrate(database, migrations);
  let reading: ThreadReads | undefined;
  const writer = new Writer({
    poller: () => Promise.resolve(poller),
    view: () => info,
    written: (_id, login) => writtenIn(info, login),
    drafts: new DraftStore(database),
    pressed: new PressedStore(database),
    publish: heard,
    found: (login, pull) => reading?.renamed(login, pull),
    log: () => undefined,
    ahead: () => Promise.resolve(0),
  });
  reading = new ThreadReads({
    poller: () => Promise.resolve(poller),
    view: () => info,
    onScreen: () => view,
    compared: () => null,
    publishThreads(each) {
      hearThreads(structuredClone(each));
      drawn.add(now());
    },
    publishReview(each) {
      takeReview(structuredClone(each));
      drawn.add(now());
    },
    sends: {
      named: (login, pull, rows) => writer.named(login, pull, rows),
      taken: () => writer.taken(),
    },
    log: () => undefined,
  });
  onTestFinished(() => {
    writer.stop();
    reading?.stop();
    database.close();
  });
  reading.follow(view);
  writer.follow(view);
  const before = had.length === 0 ? 'none' : 'pending';
  await vi.waitFor(() => expect(held.get(view).review?.review.kind).toBe(before));
  drawn.clear();
  layComment(view, { ...going, state: 'sending' });
  void writer.send(view, PLACE, TEXT, 'review', { send: SEND });
  await vi.waitFor(() => expect(posts).toBe(1));

  const steps: Record<Step, () => void> = {
    answered: () => answer.resolve({ review: 'PRR_1', comment: 'C_1', thread: 'T_1' }),
    lost: () =>
      answer.reject(new GithubError({ kind: 'network', failure: 'lost', message: 'reset' })),
    threads: () => reads(REVIEW_THREADS.name),
    review: () => reads(PENDING_REVIEW.name),
  };
  /** Takes `step`, and lets all of it settle. */
  const take = async (step: Step) => {
    steps[step]();
    await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const inWindow = () => held.get(view).threads?.threads ?? [];
  return {
    take,
    drawn,
    now,
    ids: () => inWindow().map(({ id }) => id),
    /** The comments drawn as the one sent. */
    mine: () => inWindow().flatMap(({ comments }) => comments.filter(({ sent }) => sent === SEND)),
  };
}

describe('a comment GitHub has, on its way as far as Lo knows', () => {
  const orders: readonly (readonly Step[])[] = [
    ['answered', 'threads', 'review'],
    ['answered', 'review', 'threads'],
    ['threads', 'review', 'answered'],
    ['review', 'threads', 'answered'],
    ['threads', 'answered', 'review'],
    ['review', 'answered', 'threads'],
    ['threads', 'review', 'lost'],
    ['review', 'threads', 'lost'],
    ['lost', 'threads', 'review'],
    ['lost', 'review', 'threads'],
    ['threads', 'lost', 'review'],
    ['review', 'lost', 'threads'],
  ];

  test.for(named(orders))('is one comment, counted once, throughout: %s', async ([name, order]) => {
    const view = `sent-${name}`;
    const { take, drawn, now, ids } = await pressed(view);
    for (const step of order) await take(step);
    expect([...drawn, now()]).toEqual(['1 shown, 1 pending', '1 shown, 1 pending']);
    expect(ids()).toEqual(['T_1']);
    // Nothing is waited for any more.
    expect(outbox.get(view)).toEqual([]);
  });

  test.for(named(orders))(
    'is one more in a review that has a comment, throughout: %s',
    async ([name, order]) => {
      const view = `second-${name}`;
      const { take, drawn, now, ids } = await pressed(view, { had: [another()] });
      for (const step of order) await take(step);
      expect([...drawn, now()]).toEqual(['2 shown, 2 pending', '2 shown, 2 pending']);
      expect(ids()).toEqual(['T_2', 'T_1']);
      expect(outbox.get(view)).toEqual([]);
    },
  );

  // While GitHub leaves a thread out, the count can be one out until the comment is named.
  test.for(named(orders))(
    'is one comment while GitHub leaves another’s thread out, and counted once in the end: %s',
    async ([name, order]) => {
      const view = `short-${name}`;
      const { take, drawn, now } = await pressed(view, { had: [another()], out: ['T_2'] });
      for (const step of order) await take(step);
      expect([...drawn].filter((each) => !each.startsWith('1 shown'))).toEqual([]);
      expect(now()).toBe('1 shown, 2 pending');
      expect(outbox.get(view)).toEqual([]);
    },
  );

  test.for(named(orders.filter((order) => order.includes('answered'))))(
    'stays on screen while GitHub leaves its own thread out, and counted once in the end: %s',
    async ([name, order]) => {
      const view = `out-${name}`;
      const { take, drawn, now, mine } = await pressed(view, { out: ['T_1'] });
      for (const step of order) await take(step);
      expect([...drawn].filter((each) => !each.startsWith('1 shown'))).toEqual([]);
      expect(now()).toBe('1 shown, 1 pending');
      expect(mine()).toMatchObject([{ body: TEXT }]);
    },
  );

  // One alike, read first, is taken for it, since nothing tells them apart by then.
  test.for(
    named([
      ['threads', 'review', 'answered'],
      ['review', 'threads', 'answered'],
    ]),
  )(
    'is GitHub’s own once its answer says so, where one alike was taken for it: %s',
    async ([name, order]) => {
      const view = `alike-${name}`;
      const alike = threadMade(new Date().toISOString(), 2);
      const { take, drawn, now, ids, mine } = await pressed(view, { alike });
      for (const step of order.slice(0, -1)) await take(step);
      expect([...drawn, now()]).toEqual(['1 shown, 1 pending', '1 shown, 1 pending']);
      expect(mine()).toMatchObject([{ id: 'C_2' }]);
      await take('answered');
      expect([...drawn].slice(1)).toEqual(['2 shown, 2 pending']);
      expect(now()).toBe('2 shown, 2 pending');
      expect(ids()).toEqual(['T_2', 'T_1']);
      expect(mine()).toMatchObject([{ id: 'C_1' }]);
      expect(outbox.get(view)).toEqual([]);
    },
  );
});
