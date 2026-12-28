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
  type Sent,
} from '@lo/github';
import { describe, expect, onTestFinished, test, vi } from 'vitest';

import { openDatabase } from '../../main/database.ts';
import { migrate } from '../../main/migrations.ts';
import { type PullTabInfo, writtenIn } from '../tab/service.ts';
import type { DraftsView, ThreadPlaceRow } from './contract.ts';
import { DraftStore } from './main/drafts.ts';
import { ThreadReads, type ThreadsPoller } from './main/threads.ts';
import { Writer, type WriterPoller } from './main/writer.ts';
import { outbox } from './window/outbox.ts';
import { held, layComment, takeReview, takeThreads } from './window/threads.ts';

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

/** The thread GitHub makes of it, `made` by its clock, in rozed-bot's pending review. */
function threadMade(made: string): ReviewThread {
  return {
    id: 'T_1',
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
          id: 'C_1',
          author: { __typename: 'User', login: 'rozed-bot' },
          body: TEXT,
          state: 'PENDING',
          createdAt: made,
          url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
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

/** GitHub, once it has made `threads` of what was sent. */
function holding(...threads: ReviewThread[]): Reads {
  const review = {
    id: 'PRR_1',
    commit: { oid: HEAD },
    comments: { totalCount: threads.length },
  };
  return {
    threads: { nodes: threads, missing: 0 },
    review: { kind: 'read', review: threads.length === 0 ? undefined : review },
  };
}

/** What happens between the press and its end: GitHub's answer comes, or is lost, or Lo reads. */
type Step = 'answered' | 'lost' | 'threads' | 'review';

/** Sends the comment, which GitHub makes at once and hasn't answered for: what's drawn from then. */
async function pressed(view: string) {
  const listeners = new Set<(event: PollEvent) => void>();
  const answer = Promise.withResolvers<Sent>();
  let github = holding();
  /** What the poller last read of it, or was told by an answer. */
  const read = holding();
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
    async sendReview(_pull: PullRef, _write: unknown, made?: (sent: Sent) => void) {
      github = holding(threadMade(new Date().toISOString()));
      const sent = await answer.promise;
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
    return `${threads?.threads.length ?? 0} on the line, ${pending} pending`;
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
      takeThreads(structuredClone(each));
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
  await vi.waitFor(() => expect(held.get(view).review?.review).toEqual({ kind: 'none' }));
  drawn.clear();
  layComment(view, { ...going, state: 'sending' });
  void writer.send(view, PLACE, TEXT, 'review', { send: SEND });
  await vi.waitFor(() => expect(github.threads.nodes).toHaveLength(1));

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
  return { take, drawn, now, ids: () => held.get(view).threads?.threads.map(({ id }) => id) };
}

describe('a comment GitHub has, on its way as far as Lo knows', () => {
  const orders: readonly (readonly Step[])[] = [
    ['answered', 'threads', 'review'],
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

  test.for(orders.map((order) => [order.join(', then '), order] as const))(
    'is one comment, counted once, throughout: %s',
    async ([name, order]) => {
      const view = `sent-${name}`;
      const { take, drawn, now, ids } = await pressed(view);
      for (const step of order) await take(step);
      expect([...drawn, now()]).toEqual(['1 on the line, 1 pending', '1 on the line, 1 pending']);
      expect(ids()).toEqual(['T_1']);
      // Nothing is waited for any more.
      expect(outbox.get(view)).toEqual([]);
    },
  );
});
