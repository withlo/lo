import {
  describeReviewRefusal,
  GithubError,
  type PendingReviewRead,
  type PollEvent,
  type PullRequestTimeline,
  PullRef,
  type ReadMark,
  type ReviewThread,
  type ReviewThreadList,
  type ReviewWrite,
  type ReviewWriteRefusal,
  type SendHooks,
  type Sent,
} from '@lo/github';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { IpcError } from '../../../ipc/contract.ts';
import { openDatabase } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import { ACCOUNT_CHANGED } from '../../accounts/service.ts';
import { writtenIn, type PullTabInfo } from '../../tab/service.ts';
import {
  type DraftHomeRow,
  type DraftPlaceRow,
  type DraftRow,
  type DraftsView,
  type JoinedView,
  type Numbering,
  type OldSide,
  refusedAtOnce,
  type SendOutcome,
  sentId,
  type ThreadPlaceRow,
} from '../contract.ts';
import type { GoesWith } from '../service.ts';
import { holdsPullComment } from './conversation.ts';
import { DraftStore, placeJson } from './drafts.ts';
import { PressedStore } from './pressed.ts';
import { threadRows as threadRowsOf } from './threads.ts';
import { holdsComment, Writer, type WriterOptions, type WriterPoller } from './writer.ts';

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
const OLDER = 'b'.repeat(40);
const PULL = new PullRef('rozed-dev', 'e2e', 94);
/** Commits of the base branch: the one GitHub has the pull request on, and those it goes to. */
const STARTS = ['1'.repeat(40), '2'.repeat(40), '3'.repeat(40)] as const;

/** A line comment on new line 5 of `src/backoff.ts`, written at `commit`. */
function onLine(commit = HEAD): ThreadPlaceRow {
  return {
    kind: 'thread',
    commit,
    path: 'src/backoff.ts',
    lines: { start: null, end: { side: 'RIGHT', number: 5 } },
  };
}

const ON_FILE: ThreadPlaceRow = {
  kind: 'thread',
  commit: HEAD,
  path: 'docs/usage.md',
  lines: null,
};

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

/**
 * A thread on `path`'s new line 5, or on the file, with rozed-bot's comment `body`, made at
 * `createdAt`: now, unless it's given.
 */
function node(
  path: string,
  body: string,
  file = false,
  createdAt = new Date().toISOString(),
): ReviewThread {
  return {
    id: `T_${path}`,
    path,
    subjectType: file ? 'FILE' : 'LINE',
    diffSide: 'RIGHT',
    startDiffSide: null,
    line: file ? null : 5,
    startLine: null,
    originalLine: file ? null : 5,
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
          id: `C_${path}`,
          author: { __typename: 'User', login: 'rozed-bot' },
          body,
          state: 'PENDING',
          createdAt,
          url: 'https://github.com/rozed-dev/e2e/pull/94#discussion_r1',
          isMinimized: false,
          minimizedReason: null,
          viewerCanUpdate: true,
          viewerCanDelete: true,
          commit: { oid: HEAD },
          originalCommit: { oid: HEAD },
          pullRequestReview: null,
        },
      ],
    },
  };
}

/** Your pending review, as GitHub answers a read of it, or none. */
type ReviewReply = Extract<PendingReviewRead, { kind: 'read' }>['review'];

/** Your pending review, with a comment in it. */
const STARTED: NonNullable<ReviewReply> = {
  id: 'PRR_1',
  commit: { oid: HEAD },
  comments: { totalCount: 1 },
};

type Answer = Sent | ReviewWriteRefusal | Error | Promise<Sent | ReviewWriteRefusal> | string;

/**
 * An account's poller that answers each write with the next of `answers`, with `pending` as your
 * pending review it last read.
 */
function poller(
  answers: Answer[],
  pending: PendingReviewRead = { kind: 'read', review: undefined },
) {
  const listeners = new Set<(event: PollEvent) => void>();
  const sent: ReviewWrite[] = [];
  /** What was posted on the pull request itself, in order. */
  const posted: string[] = [];
  /** What each read holds against the last mark, by its name. */
  const since = new Map<string, ReturnType<WriterPoller['readSince']>>();
  /** The reads asked for afresh, by name, in order. */
  const afresh: string[] = [];
  const told = (name: string, kind: 'read' | 'confirmed' = 'read') => {
    for (const listener of listeners) listener({ kind, pull: PULL, name });
  };
  /**
   * What a read of the threads made now gets, what the poller has of them, read when, and how far
   * GitHub's clock is ahead.
   */
  const threads: {
    now: ReviewThreadList | Error | Promise<ReviewThreadList>;
    had: ReviewThreadList | undefined;
    hadAt: number;
    ahead: number | undefined;
  } = { now: { nodes: [], missing: 0 }, had: undefined, hadAt: 0, ahead: undefined };
  /** When each read of the threads was made. */
  const readAt: number[] = [];
  /**
   * The pull request's timeline, as a read of it made now gets it; what the poller has of it from
   * before, as an earlier run of Lo kept, which it answers at once; whether it keeps it, as for a
   * view that shows it; and how many times it was asked for outright.
   */
  const timeline = {
    items: [] as PullRequestTimeline['items'],
    cached: [] as PullRequestTimeline['items'],
    kept: false,
    reads: 0,
  };
  /** What a read of your pending review made now gets, held until it's let go where it's a promise. */
  const review: { now: ReviewReply | Promise<ReviewReply>; reads: number } = {
    now: pending.kind === 'read' ? pending.review : undefined,
    reads: 0,
  };
  /** Your pending review as the poller has it: as it last read it, or as a write's answer left it. */
  let had = pending;
  /** A client that answers the threads' query from `threads.now`, and your pending review's. */
  const client = {
    githubAhead: () => threads.ahead,
    get(_path: string, read: (json: unknown) => unknown) {
      asked.times += 1;
      if (asked.refused) return Promise.reject(asked.refused);
      const at = { node_id: 'PR_94', head: { sha: HEAD }, base: { sha: asked.base } };
      return Promise.resolve(read(at));
    },
    /** One comment, by its ID. */
    graphql: () =>
      one.now instanceof Error
        ? Promise.reject(one.now)
        : Promise.resolve({ comment: one.now, thread: null }),
    async graphqlWithErrors(_query: unknown, variables: Record<string, unknown>) {
      // Only your pending review's names whose it is.
      if ('login' in variables) {
        review.reads += 1;
        const now = await review.now;
        const nodes = now ? [now] : [];
        return { data: { repository: { pullRequest: { reviews: { nodes } } } }, errors: [] };
      }
      const now = await threads.now;
      if (now instanceof Error) return Promise.reject(now);
      const nodes = [...now.nodes, ...Array.from({ length: now.missing }, () => null)];
      const reviewThreads = {
        totalCount: nodes.length,
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes,
      };
      return Promise.resolve({
        data: { repository: { pullRequest: { reviewThreads } } },
        errors: [],
      });
    },
  };
  /** What a read of one comment made now gets. */
  const one: { now: unknown } = { now: new GithubError({ kind: 'notFound', message: 'gone' }) };
  /**
   * The base branch's commit GitHub has the pull request on as it's asked, how often it was, and
   * why it says nothing, if it doesn't.
   */
  const asked = {
    base: STARTS[0],
    times: 0,
    refused: undefined as GithubError | undefined,
  };
  /**
   * Whether a tab shows the pull request, without which the poller has nothing of it, and whether
   * the poller has read it yet.
   */
  const shown = { now: true, read: true, base: STARTS[0] };
  const kept: Record<string, () => unknown> = {
    PendingReview: () => had,
    ReviewThreads: () => threads.had,
  };
  const fake = {
    pullRequest: () =>
      shown.now && shown.read
        ? { details: { id: 'PR_94', headRefOid: HEAD, baseRefOid: shown.base } }
        : undefined,
    cachedRead(_pull: PullRef, kind: { name: string }) {
      const value = shown.now ? kept[kind.name]?.() : undefined;
      const fetchedAt = kind.name === 'ReviewThreads' ? threads.hadAt : 0;
      return value === undefined ? undefined : { value, fetchedAt };
    },
    async sendReview(_pull: PullRef, write: ReviewWrite, { going, made }: SendHooks = {}) {
      going?.();
      sent.push(write);
      const answer = await answers.shift();
      if (answer instanceof Error) throw answer;
      if (answer === undefined) throw new Error('No answer left.');
      // Told of before the reads hold it.
      if (typeof answer === 'object' && !('refusal' in answer) && !answer.landedOn) made?.(answer);
      // What it says of your pending review is what the poller has of it from then on.
      if (typeof answer === 'object' && !('refusal' in answer) && answer.now?.pending) {
        had = { kind: 'read', review: answer.now.pending.review };
      }
      return answer;
    },
    addConversationComment(_pull: PullRef, pullRequestId: string, body: string) {
      posted.push(`${pullRequestId}: ${body}`);
      const answer = answers.shift();
      if (answer instanceof Error) return Promise.reject(answer);
      if (answer === undefined) throw new Error('No answer left.');
      return Promise.resolve(answer);
    },
    timeline() {
      // What it had, from before; kept from now, and read again as the poller reads.
      timeline.reads += 1;
      timeline.kept = true;
      return Promise.resolve({ value: { items: timeline.cached }, fetchedAt: 0 });
    },
    readAfresh(_pull: PullRef, kind: { name: string }): ReadMark | undefined {
      // A read the poller doesn't keep has nothing to mark.
      if (kind.name === 'Timeline' && !timeline.kept) return undefined;
      afresh.push(kind.name);
      since.set(kind.name, { kind: 'waiting' });
      return { read: 1, generation: afresh.length };
    },
    readSince: (_pull: PullRef, kind: { name: string }) =>
      since.get(kind.name) ?? { kind: 'stale' },
    readOnce<T>(request: (made: typeof client) => Promise<T>): Promise<T> {
      readAt.push(Date.now());
      return request(client);
    },
    onEvent(listener: (event: PollEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are read.
    poller: fake as unknown as WriterPoller,
    sent,
    posted,
    afresh,
    threads,
    review,
    one,
    asked,
    shown,
    readAt,
    timeline,
    /** The threads the poller keeps, read again, as it does for what's on screen. */
    threadsRead(now: ReviewThreadList): void {
      const same = JSON.stringify(threads.had) === JSON.stringify(now);
      Object.assign(threads, { had: now, hadAt: Date.now() });
      told('ReviewThreads', same ? 'confirmed' : 'read');
    },
    /** The threads an earlier run of Lo kept, read at `at`, which the poller has first. */
    threadsKept(before: ReviewThreadList, at: number): void {
      Object.assign(threads, { had: before, hadAt: at });
      told('ReviewThreads');
    },
    /** The timeline the poller keeps read again after the mark, as the poller tells it. */
    timelineRead(): void {
      const value = { items: timeline.items };
      since.set('Timeline', { kind: 'read', read: { value, fetchedAt: Date.now() } });
      told('Timeline');
    },
  };
}

/** A database with the feature's tables. */
function fresh() {
  const database = openDatabase(':memory:');
  migrate(database, migrations);
  return database;
}

function writer(
  fake: ReturnType<typeof poller>,
  /** The view open, or the views, by their ids, which the test opens and closes. */
  view: PullTabInfo | Map<string, PullTabInfo> = info(),
  database = fresh(),
  /** Whether a comment's lines are the same on a revision, or all that tells it. */
  landing?:
    | ((id: string, place: ThreadPlaceRow, to: string) => Promise<boolean | undefined>)
    | WriterOptions['landing'],
  takeStart?: (id: string) => void,
) {
  const views = view instanceof Map ? view : new Map([[view.id, view]]);
  /** Each view there has been. */
  const known = new Map(views);
  const [first] = views.keys();
  const published: DraftsView[] = [];
  /** The accounts removed, which no closed view has written as from then on. */
  const forgotten = new Set<string>();
  /** The comments said to have joined your pending review, with how many drafts were left then. */
  const joined: { view: JoinedView; drafts: number }[] = [];
  /** The accounts and pull requests more was told of the comments sent to, as it was. */
  const found: string[] = [];
  const logs: string[] = [];
  const drafts = new DraftStore(database);
  const made = new Writer({
    poller: () => Promise.resolve(fake.poller),
    view(id) {
      const open = views.get(id);
      if (open) known.set(id, open);
      return open;
    },
    written(id, login) {
      const open = views.get(id) ?? known.get(id);
      return open && !forgotten.has(login) ? writtenIn(open, login) : undefined;
    },
    drafts,
    pressed: new PressedStore(database),
    publish: (each) => published.push(each),
    publishJoined: (each) =>
      joined.push({ view: each, drafts: published.at(-1)?.drafts.length ?? 0 }),
    found: (login, pull) => found.push(`${login} ${pull.key}`),
    log: (line) => logs.push(line),
    settleAfter: 10_000,
    readWait: 60_000,
    ahead: () => Promise.resolve(fake.threads.ahead),
    takeStart,
    landing:
      typeof landing === 'function'
        ? {
            oldSide: () => undefined,
            asWritten: () => ({ at: null, base: null }),
            same: (id, place, _old, to) => landing(id, place, to.head),
            renumbered: () => Promise.resolve(undefined),
          }
        : landing,
  });
  if (first !== undefined) made.follow(first);
  const last = () => published.at(-1)?.drafts ?? [];
  /** The view's tab closes. */
  const close = () => {
    fake.shown.now = false;
    for (const id of views.keys()) {
      views.delete(id);
      made.follow(id);
    }
  };
  return { made, drafts, published, last, database, joined, found, logs, close, forgotten };
}

/** Has a look end at once, with what it `found`. */
function foundAtOnce<T>(found: T): Promise<T> {
  return Promise.resolve(found);
}

/**
 * A writer whose view draws its diff from `drawn.from`, where GitHub has the pull request on
 * `fake.shown.base`: the old side's lines are the same only while they're one. From one to the
 * other, a line is `drawn.down` lines further down, or gone where that's nothing. A comment written
 * with nothing said of its numbers is on the lines as they're drawn. With `starts`, its diff is held
 * where Lo saved that it starts, and it starts there once that's taken. With `even`, its files are
 * the same at both. `oldSide` says what numbers its lines, where that's not `drawn.from`. Each look
 * at the files ends as `drawn.look` has it.
 */
function based(
  fake: ReturnType<typeof poller>,
  database = fresh(),
  options: {
    starts?: string;
    view?: Partial<PullTabInfo>;
    even?: boolean;
    oldSide?: OldSide;
  } = {},
) {
  const drawn: { from: string; down: number | undefined; look: typeof foundAtOnce } = {
    from: STARTS[0],
    down: 2,
    look: foundAtOnce,
  };
  const { even = false } = options;
  const now = () => options.oldSide ?? { at: drawn.from, base: null };
  const landing: WriterOptions['landing'] = {
    oldSide: now,
    asWritten(_id, _commit, on) {
      if (!on) return now();
      return 'at' in on ? on : { at: on.start, base: null };
    },
    same: (_id, _place, old, to) => drawn.look(old?.at ? even || old.at === to.base : undefined),
    renumbered(_id, place, old, to) {
      const { lines } = place;
      if (old.at === null) return Promise.resolve(undefined);
      if (!lines || old.at === (to.at ?? to.base)) return Promise.resolve(place);
      if (drawn.down === undefined) return Promise.resolve('gone');
      const end = { ...lines.end, number: lines.end.number + drawn.down };
      return drawn.look({ ...place, lines: { ...lines, end } });
    },
  };
  let taken = 0;
  const takeStart = () => {
    taken += 1;
    if (options.starts !== undefined) drawn.from = options.starts;
  };
  return {
    drawn,
    taken: () => taken,
    ...writer(fake, info(options.view), database, landing, takeStart),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

/** An approval, as it's planned. */
const APPROVAL: ReviewWrite = {
  kind: 'review',
  head: HEAD,
  variables: {
    pullRequestId: 'PR_94',
    commitOID: HEAD,
    event: 'APPROVE',
    body: undefined,
    threads: undefined,
  },
};

test('a review told right before it goes, in its turn, that it may not isn’t sent', async () => {
  const fake = poller([{ comment: 'C_1' }]);
  const { made } = writer(fake);
  const why = new GithubError({ kind: 'notSent', message: 'Too late.' });
  const tooLate = () => {
    throw why;
  };
  await expect(made.inTurn('t1', (turn) => turn.send(APPROVAL, tooLate))).rejects.toBe(why);
  expect(fake.sent).toEqual([]);
});

/** What a review that shows `ids` goes with, each time that's told, from the press on. */
function follows(made: Writer, ids: readonly string[]) {
  const target = { login: 'rozed-bot', pull: PULL };
  const { now, stop } = made.goesWith(target, ids, (each) => heard.push(each));
  const heard: GoesWith[] = [now];
  return { heard, stop };
}

/** How what a review goes with stands, all of it answered for but what `but` and `not` say. */
function goes(
  but: Partial<Pick<GoesWith, 'left' | 'checking'>> = {},
  not: Partial<GoesWith['not']> = {},
): GoesWith {
  const none = {
    unsent: [],
    unsaved: [],
    undeleted: [],
    unconfirmed: [],
    deleted: [],
    changed: [],
  };
  return { left: 0, checking: [], changes: new Map(), ...but, not: { ...none, ...not } };
}

const SEND = '00000000-0000-4000-8000-000000000001';

/** Sends `text` in your pending review as send {@link SEND}, and a review that shows it is pressed. */
function pressedWith(answers: Answer[], text = 'Lost?', at: ThreadPlaceRow = onLine()) {
  vi.useFakeTimers();
  const fake = poller(answers);
  const wrote = writer(fake);
  const sending = wrote.made.send('t1', at, text, 'review', { send: SEND });
  return { fake, ...wrote, sending, ...follows(wrote.made, [sentId(SEND), 'C_other']) };
}

describe('what a review pressed goes with', () => {
  test('is each comment it shows that’s on its way, until GitHub has it', async () => {
    const { made, sending, heard } = pressedWith([{ review: 'PRR_1', comment: 'C_1' }]);
    expect(heard).toEqual([goes({ left: 1 })]);
    // One added since isn't.
    void made.send('t1', ON_FILE, 'Since.', 'review');
    await sending;
    expect(heard).toEqual([goes({ left: 1 }), goes()]);
    // Pressed again before the threads name it by GitHub's ID, it's answered for.
    expect(follows(made, [sentId(SEND)]).heard).toEqual([goes()]);
    expect(follows(made, ['C_1', 'C_other']).heard).toEqual([goes()]);
  });

  test('is told as its answer is lost, and as a read has it', async () => {
    const { fake, made, heard } = pressedWith([lost()]);
    await vi.advanceTimersByTimeAsync(0);
    const checked = goes({ left: 1, checking: [sentId(SEND)] });
    expect(heard).toEqual([goes({ left: 1 }), checked]);
    // A review pressed by now waits as well.
    const later = follows(made, [sentId(SEND)]);
    expect(later.heard).toEqual([checked]);
    later.stop();
    fake.threads.now = { nodes: [node('src/backoff.ts', 'Lost?')], missing: 0 };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(heard).toEqual([goes({ left: 1 }), checked, goes()]);
    expect(later.heard).toHaveLength(1);
  });

  test('wasn’t sent where a read says so, GitHub refused it, or it was discarded meanwhile', async () => {
    const unsent = goes({}, { unsent: [sentId(SEND)] });
    const absent = pressedWith([lost()]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(absent.heard.at(-1)).toEqual(unsent);
    const refused = pressedWith([{ refusal: 'other', message: 'No.' }]);
    await refused.sending;
    expect(refused.heard).toEqual([goes({ left: 1 }), unsent]);
    // Pressed by a dialog that hadn't heard yet, it's the same.
    expect(follows(refused.made, [sentId(SEND)]).heard).toEqual([unsent]);
    const discarded = pressedWith([lost()]);
    await vi.advanceTimersByTimeAsync(0);
    discarded.made.discard('t1', 'rozed-bot', onLine());
    expect(discarded.heard.at(-1)).toEqual(unsent);
  });

  test('can’t be told of once Lo has looked three times, nor for a review pressed then', async () => {
    const { fake, made, heard, last } = pressedWith([lost()]);
    fake.threads.now = new GithubError({ kind: 'network', failure: 'offline', message: 'down' });
    await vi.advanceTimersByTimeAsync(69_000);
    expect(heard.at(-1)).toEqual(goes({ left: 1, checking: [sentId(SEND)] }));
    expect(last()).toMatchObject([{ sending: 'checking' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    const unconfirmed = goes({}, { unconfirmed: [sentId(SEND)] });
    expect(heard.at(-1)).toEqual(unconfirmed);
    expect(last()).toMatchObject([{ sending: 'unknown', sent: 'Lost?' }]);
    expect(fake.readAt).toHaveLength(3);
    expect(follows(made, [sentId(SEND)]).heard).toEqual([unconfirmed]);
    // Looked for again as the reader asks, it holds a review pressed meanwhile.
    fake.threads.now = { nodes: [node('src/backoff.ts', 'Lost?')], missing: 0 };
    made.check('t1', onLine());
    const again = follows(made, [sentId(SEND)]);
    expect(again.heard).toEqual([goes({ left: 1, checking: [sentId(SEND)] })]);
    await vi.advanceTimersByTimeAsync(0);
    expect(again.heard.at(-1)).toEqual(goes());
  });

  test('looks three times again for one asked about again', async () => {
    const { fake, made, last } = pressedWith([lost()]);
    fake.threads.now = new GithubError({ kind: 'network', failure: 'offline', message: 'down' });
    await vi.advanceTimersByTimeAsync(70_000);
    made.check('t1', onLine());
    await vi.advanceTimersByTimeAsync(59_000);
    expect(last()).toMatchObject([{ sending: 'checking' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(last()).toMatchObject([{ sending: 'unknown' }]);
    expect(fake.readAt).toHaveLength(6);
  });

  test('can’t be told of either where GitHub leaves something out of three reads that would say', async () => {
    const { fake, last } = pressedWith([lost()]);
    fake.threads.now = { nodes: [], missing: 1 };
    // A read before GitHub would show it counts for nothing.
    await vi.advanceTimersByTimeAsync(89_000);
    expect(last()).toMatchObject([{ sending: 'checking' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(last()).toMatchObject([{ sending: 'unknown' }]);
  });

  test('is followed though a push comes on screen while it’s on its way', async () => {
    vi.useFakeTimers();
    const old = 'e'.repeat(40);
    const answer = Promise.withResolvers<Sent>();
    const fake = poller([answer.promise, { refusal: 'other', message: 'No.' }]);
    const view = info({ shown: old });
    const { made } = writer(fake, new Map([['t1', view]]), fresh(), () => Promise.resolve(true));
    void made.send('t1', { ...onLine(), commit: old }, 'One.', 'review', { send: SEND });
    const { heard } = follows(made, [sentId(SEND)]);
    await vi.advanceTimersByTimeAsync(0);
    Object.assign(view, { shown: HEAD });
    await made.headShown('t1');
    answer.reject(lost());
    await vi.advanceTimersByTimeAsync(30_000);
    expect(heard.at(-1)).toEqual(goes({}, { unsent: [sentId(SEND)] }));
    expect(heard).toHaveLength(3);
  });

  test('is nothing more once its account is removed', async () => {
    const { made, heard } = pressedWith([lost()]);
    await vi.advanceTimersByTimeAsync(0);
    made.forget('Rozed-Bot');
    expect(heard.at(-1)).toEqual(goes());
  });
});

test('a turn waits for what it’s told to, with what’s pressed since behind it, and is over where that fails', async () => {
  const fake = poller([
    { review: 'PRR_1', comment: 'C_1' },
    { review: 'PRR_1', comment: 'C_2' },
  ]);
  const { made } = writer(fake);
  for (const settles of [true, false]) {
    const { promise: until, resolve, reject } = Promise.withResolvers<void>();
    const ran: number[] = [];
    const run = (): Promise<void> => {
      ran.push(fake.sent.length);
      return Promise.resolve();
    };
    const turn = made.inTurn('t1', run, until);
    const sending = made.send('t1', settles ? onLine() : ON_FILE, 'Since.', 'review');
    await new Promise((settle) => setTimeout(settle, 0));
    const before = settles ? 0 : 1;
    expect([ran.length, fake.sent.length]).toEqual([0, before]);
    const why = new Error('Taken back.');
    if (settles) resolve();
    else reject(why);
    const [came] = await Promise.allSettled([turn, sending]);
    expect(came.status).toBe(settles ? 'fulfilled' : 'rejected');
    expect(ran).toEqual(settles ? [0] : []);
    expect(fake.sent.length).toBeGreaterThan(before);
  }
});

describe('sending', () => {
  test('⌘⏎ with no pending review starts one with the thread, and the draft goes', async () => {
    const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
    const { made, last } = writer(fake);
    made.save('t1', 'rozed-bot', onLine(), 'Start a little higher?');
    expect(last().map((draft) => draft.text)).toEqual(['Start a little higher?']);
    const outcome = await made.send('t1', onLine(), 'Start a little higher?', 'review');
    expect(outcome).toEqual({
      kind: 'sent',
      pending: true,
      joined: false,
      thread: null,
      landedOn: null,
    });
    expect(fake.sent.map((write) => write.kind)).toEqual(['startReview']);
    expect(last()).toEqual([]);
  });

  test('one GitHub put on a newer push says which', async () => {
    const landedOn = { head: OLDER, unsure: false };
    const { made } = writer(poller([{ review: 'PRR_1', comment: 'C_1', landedOn }]));
    const outcome = await made.send('t1', onLine(), 'One.', 'review');
    expect(outcome).toMatchObject({ kind: 'sent', landedOn: { head: OLDER } });
  });

  test('a comment on the file starts an empty review first, then adds the thread to it', async () => {
    const fake = poller([{ review: 'PRR_1' }, { review: 'PRR_1', thread: 'T_1', comment: 'C_1' }]);
    const { made, last } = writer(fake);
    const outcome = await made.send('t1', ON_FILE, 'On the file.', 'review');
    expect(outcome).toMatchObject({ kind: 'sent', pending: true });
    expect(fake.sent.map((write) => write.kind)).toEqual(['startReview', 'addThread']);
    expect(fake.sent[1]).toMatchObject({
      variables: { subjectType: 'FILE', pullRequestReviewId: 'PRR_1' },
    });
    expect(last()).toEqual([]);
  });

  test('one that waited for its file waits for nothing from the moment it’s sent', async () => {
    const { made, drafts } = writer(poller([{ review: 'PRR_1', comment: 'C_1' }]));
    made.save('t1', 'rozed-bot', onLine(), 'With a file', undefined, undefined, {
      waits: 'review',
    });
    expect(drafts.reviewWaits('rozed-bot', PULL)).toBe(true);
    const sent = made.send('t1', onLine(), 'With its file', 'review');
    // A review may go after it, and nothing says later that it didn't.
    expect(drafts.get('rozed-bot', PULL, onLine())).toMatchObject({
      text: 'With its file',
      waits: null,
    });
    await sent;
  });

  test('one that waited for its file as its window went says so once, and its draft that it didn’t go', () => {
    const before = writer(poller([]));
    before.made.save('t1', 'rozed-bot', onLine(), 'With a file', undefined, undefined, {
      waits: 'review',
      pressed: 'review',
    });
    expect(before.last()).toMatchObject([{ text: 'With a file' }]);
    expect(before.last()[0]).not.toHaveProperty('pressed');
    const { made, last } = writer(poller([]), info(), before.database);
    const pull = { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 };
    expect(made.unsaid()).toEqual([{ pull, as: 'rozed-bot', place: onLine() }]);
    expect(last()).toMatchObject([{ text: 'With a file', pressed: 'review' }]);
    expect(made.unsaid()).toEqual([]);
  });

  test.each([
    ['review', 'review', undefined],
    // It joined the pending review, or there was none for it to join.
    ['now', 'review', 'review'],
    ['now', 'alone', undefined],
  ] as const)(
    'one sent to go %s that GitHub refuses is a draft that was to go in %s, through a restart, until that’s taken back',
    async (how, pressed, given) => {
      const fake = poller([{ refusal: 'other', message: 'No.' }]);
      const { made, last, published, database } = writer(fake);
      const sent = made.send('t1', onLine(), 'Refused.', how, given && { goes: given });
      expect(published.at(-1)?.drafts).toMatchObject([{ sending: 'sending', pressed }]);
      expect(await sent).toMatchObject({ kind: 'refused' });
      expect(last()).toMatchObject([{ sending: null, pressed }]);
      const again = writer(poller([]), info(), database);
      expect(again.made.draftsOf('t1').drafts).toMatchObject([{ text: 'Refused.', pressed }]);
      again.made.save('t1', 'rozed-bot', onLine(), 'Refused. Again?');
      expect(again.last()).toMatchObject([{ text: 'Refused. Again?', pressed }]);
      const back = { pressed: null };
      again.made.save('t1', 'rozed-bot', onLine(), 'Refused.', undefined, undefined, back);
      expect(again.last()[0]).not.toHaveProperty('pressed');
    },
  );

  test('⌥⏎ posts at once, or with a pending review adds to it and says so', async () => {
    const now = poller([{ review: 'PRR_2', comment: 'C_2' }]);
    expect(await writer(now).made.send('t1', onLine(), 'Now.', 'now')).toMatchObject({
      kind: 'sent',
      pending: false,
      joined: false,
    });
    expect(now.sent.map((write) => write.kind)).toEqual(['postThread']);
    const pending = {
      kind: 'read',
      review: { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 2 } },
    } as PendingReviewRead;
    const joining = poller(
      [{ review: 'PRR_1', thread: 'T_3', comment: 'C_3', commit: HEAD }],
      pending,
    );
    expect(await writer(joining).made.send('t1', onLine(), 'Now.', 'now')).toMatchObject({
      kind: 'sent',
      pending: true,
      joined: true,
      thread: 'T_3',
    });
    expect(joining.sent.map((write) => write.kind)).toEqual(['addThread']);
  });

  test('⌥⏎ on a reply, with a pending review Lo hadn’t read, says GitHub added it to the review', async () => {
    const unread: PendingReviewRead = { kind: 'unknown', why: 'not read since' };
    /** A poller that has read no threads, and cannot say whether you have a pending review. */
    const reading = (answers: Answer[]) => {
      const fake = poller(answers, unread);
      Reflect.set(fake.poller, 'cachedRead', (_pull: PullRef, kind: { name: string }) =>
        kind.name === 'PendingReview' ? { value: unread, fetchedAt: 0 } : undefined,
      );
      return fake;
    };
    const quietly = reading([{ review: 'PRR_1', comment: 'C_4', joinedPending: 'PRR_1' }]);
    const place: DraftPlaceRow = { kind: 'reply', thread: 'T_1' };
    expect(await writer(quietly).made.send('t1', place, 'Now.', 'now')).toMatchObject({
      kind: 'sent',
      pending: true,
      joined: true,
    });
    expect(quietly.sent.map((write) => write.kind)).toEqual(['postReply']);
    // Posted at once, as GitHub says, it's no word about a review.
    const alone = reading([{ review: 'PRR_5', comment: 'C_5' }]);
    expect(await writer(alone).made.send('t1', place, 'Now.', 'now')).toMatchObject({
      kind: 'sent',
      pending: false,
      joined: false,
    });
  });

  test('one write to a pull request goes at a time, the next planned from what its answer says of your pending review', async () => {
    let answer!: (sent: Sent) => void;
    const first = new Promise<Sent>((resolve) => {
      answer = resolve;
    });
    const fake = poller([first, { review: 'PRR_1', thread: 'T_2', comment: 'C_2', commit: HEAD }]);
    const { made, last } = writer(fake);
    const one = made.send('t1', onLine(), 'One.', 'review');
    const other = {
      ...onLine(),
      lines: { start: null, end: { side: 'RIGHT' as const, number: 9 } },
    };
    const two = made.send('t1', other, 'Two.', 'review');
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    expect(last().map((draft) => draft.sending)).toEqual(['sending', 'waiting']);
    // The same draft isn't sent twice meanwhile.
    expect(await made.send('t1', other, 'Two.', 'review')).toMatchObject({ kind: 'refused' });
    // The first started your pending review: the next joins it, rather than starting a second,
    // which GitHub would refuse, and waits for no read to know.
    answer({ review: 'PRR_1', comment: 'C_1', now: { pending: { review: STARTED } } });
    expect(await one).toMatchObject({ kind: 'sent' });
    expect(await two).toMatchObject({ kind: 'sent', pending: true });
    expect(fake.sent.map((write) => write.kind)).toEqual(['startReview', 'addThread']);
    expect(fake.sent[1]).toMatchObject({ variables: { pullRequestReviewId: 'PRR_1' } });
    expect(fake.review.reads).toBe(0);
    expect(last()).toEqual([]);
  });

  test('after an answer that doesn’t say what your pending review is, the next is planned from a read made then', async () => {
    for (const answer of [
      { review: 'PRR_1', comment: 'C_1' },
      { refusal: 'unexplained' } as const,
      lost(),
    ]) {
      const fake = poller([answer, { comment: 'C_2' }]);
      const { made } = writer(fake);
      await made.send('t1', onLine(), 'One.', 'review');
      expect(fake.review.reads).toBe(0);
      fake.review.now = STARTED;
      expect(await made.send('t1', ON_FILE, 'Two.', 'review')).toMatchObject({ kind: 'sent' });
      expect(fake.review.reads).toBe(1);
      expect(fake.sent[1]).toMatchObject({
        kind: 'addThread',
        variables: { pullRequestReviewId: 'PRR_1' },
      });
      made.stop();
    }
  });

  test('refused since your review was started or submitted elsewhere, it goes once more, as your review is now', async () => {
    const started = poller([{ refusal: 'pendingReviewExists' }, { comment: 'C_1' }]);
    started.review.now = STARTED;
    const joining = writer(started);
    const joined = await joining.made.send('t1', onLine(), 'Now.', 'now');
    expect(joined).toMatchObject({ kind: 'sent', pending: true, joined: true });
    expect(started.sent.map((write) => write.kind)).toEqual(['postThread', 'addThread']);
    expect(joining.last()).toEqual([]);

    const without = poller([{ refusal: 'gone' }, { review: 'PRR_2', comment: 'C_1' }], {
      kind: 'read',
      review: STARTED,
    });
    without.review.now = undefined;
    const starting = writer(without).made.send('t1', onLine(), 'One.', 'review');
    expect(await starting).toMatchObject({ kind: 'sent', pending: true });
    expect(without.sent.map((write) => write.kind)).toEqual(['addThread', 'startReview']);
  });

  test('refused as if it were gone, it says so only where the account still sees the pull request', async () => {
    const places: DraftPlaceRow[] = [REPLY, onLine(), { kind: 'conversation' }];
    for (const place of places) {
      const fake = replying([{ refusal: 'gone' }, { refusal: 'gone' }, { refusal: 'gone' }]);
      const { made, last } = writer(fake);
      const send = () => made.send('t1', place, 'Kept.', 'now');
      const gone = `${describeReviewRefusal({ refusal: 'gone' })}.`;
      expect(await send()).toEqual({ kind: 'refused', refusal: { kind: 'github', message: gone } });
      fake.asked.refused = NOT_FOUND;
      const message = 'rozed-bot can no longer see this pull request.';
      expect(await send()).toEqual({ kind: 'refused', refusal: { kind: 'github', message } });
      expect(last()).toMatchObject([{ text: 'Kept.', sending: null, sent: null }]);
      // Where that can't be read either, its answer counts as lost.
      fake.asked.refused = lost();
      expect(await send()).toEqual({ kind: 'lost' });
      expect(last()).toMatchObject([{ text: 'Kept.', sending: 'checking', sent: 'Kept.' }]);
      made.stop();
    }
  });

  test('a review refused as if it were gone says so only where the account still sees the pull request', async () => {
    const fake = poller([{ refusal: 'gone' }, { refusal: 'gone' }]);
    const { made } = writer(fake);
    const submit = () => made.inTurn('t1', (turn) => turn.send(APPROVAL));
    expect(await submit()).toEqual({ refusal: 'gone' });
    fake.asked.refused = NOT_FOUND;
    await expect(submit()).rejects.toThrow('rozed-bot can no longer see this pull request.');
  });

  test('refused with your review as it was, or a second time, it goes no more, and the draft stays', async () => {
    const same = poller([{ refusal: 'gone' }], { kind: 'read', review: STARTED });
    const refused = writer(same);
    const outcome = await refused.made.send('t1', onLine(), 'One.', 'review');
    expect(outcome).toMatchObject({ kind: 'refused' });
    expect(same.sent).toHaveLength(1);
    expect(refused.last()).toMatchObject([{ text: 'One.', sending: null }]);

    const twice = poller([{ refusal: 'pendingReviewExists' }, { refusal: 'gone' }]);
    twice.review.now = STARTED;
    const again = writer(twice);
    expect(await again.made.send('t1', onLine(), 'One.', 'review')).toMatchObject({
      kind: 'refused',
    });
    expect(twice.sent).toHaveLength(2);
    expect(again.last()).toMatchObject([{ text: 'One.', sending: null }]);

    // Discarded while your review was read again.
    const dropped = poller([{ refusal: 'pendingReviewExists' }]);
    let read!: (review: ReviewReply) => void;
    dropped.review.now = new Promise((resolve) => {
      read = resolve;
    });
    const discarded = writer(dropped);
    const sending = discarded.made.send('t1', onLine(), 'One.', 'review');
    await vi.waitFor(() => expect(dropped.review.reads).toBe(1));
    discarded.made.discard('t1', 'rozed-bot', onLine());
    read(STARTED);
    expect(await sending).toMatchObject({ kind: 'refused' });
    expect(dropped.sent).toHaveLength(1);
  });

  test('sent before Lo has read the pull request, it’s read, and the comment goes', async () => {
    const fake = poller([{ review: 'PRR_1', comment: 'C_1' }, 'IC_1']);
    fake.shown.read = false;
    const { made, last } = writer(fake);
    const sends = [
      made.send('t1', onLine(), 'One.', 'review'),
      made.send('t1', { kind: 'conversation' }, 'Two.', 'now'),
    ];
    expect(await Promise.all(sends)).toMatchObject([{ kind: 'sent' }, { kind: 'sent' }]);
    expect(fake.sent).toMatchObject([{ head: HEAD, variables: { pullRequestId: 'PR_94' } }]);
    expect(fake.posted).toEqual(['PR_94: Two.']);
    // Once for each, in its turn.
    expect(fake.asked.times).toBe(2);
    expect(last()).toEqual([]);
  });

  test('what was pressed is waited for as Lo quits, for a while at most', async () => {
    vi.useFakeTimers();
    let answer!: (sent: Sent) => void;
    const first = new Promise<Sent>((resolve) => {
      answer = resolve;
    });
    const fake = poller([first, { review: 'PRR_1', thread: 'T_2', comment: 'C_2' }]);
    const { made } = writer(fake);
    await made.finish(4_500);
    void made.send('t1', onLine(), 'One.', 'review');
    void made.send('t1', ON_FILE, 'Two.', 'review');
    let finished = 0;
    const finish = () => void made.finish(4_500).then(() => (finished += 1));
    finish();
    await vi.advanceTimersByTimeAsync(4_400);
    expect(finished).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(finished).toBe(1);
    finish();
    fake.review.now = { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 1 } };
    answer({ review: 'PRR_1', comment: 'C_1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.sent.map((write) => write.kind)).toEqual(['startReview', 'addThread']);
    expect(finished).toBe(2);
  });

  test('comments sent just before their tab closes still go, each in its turn', async () => {
    let answer!: (sent: Sent) => void;
    const first = new Promise<Sent>((resolve) => {
      answer = resolve;
    });
    const fake = poller([first, { review: 'PRR_1', thread: 'T_2', comment: 'C_2' }, 'IC_1']);
    const { made, drafts, close } = writer(fake);
    const place = {
      ...onLine(),
      lines: { start: null, end: { side: 'RIGHT' as const, number: 9 } },
    };
    const sends = [
      made.send('t1', onLine(), 'One.', 'review'),
      made.send('t1', place, 'Two.', 'review'),
      made.send('t1', { kind: 'conversation' }, 'Three.', 'now'),
    ];
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    close();
    fake.review.now = { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 1 } };
    answer({ review: 'PRR_1', comment: 'C_1' });
    expect(await Promise.all(sends)).toMatchObject([
      { kind: 'sent' },
      { kind: 'sent' },
      { kind: 'sent' },
    ]);
    expect(fake.sent.map((write) => write.kind)).toEqual(['startReview', 'addThread']);
    expect(fake.posted).toEqual(['PR_94: Three.']);
    expect(drafts.of('rozed-bot', PULL)).toEqual([]);
  });

  test('comments discarded while they wait their turn don’t go', async () => {
    let answer!: (sent: Sent) => void;
    const first = new Promise<Sent>((resolve) => {
      answer = resolve;
    });
    const fake = poller([first]);
    const { made, last } = writer(fake);
    const onPull: DraftPlaceRow = { kind: 'conversation' };
    const one = made.send('t1', onLine(), 'One.', 'review');
    const others = [
      made.send('t1', ON_FILE, 'Two.', 'review'),
      made.send('t1', onPull, 'Three.', 'now'),
    ];
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    for (const place of [ON_FILE, onPull]) made.discard('t1', 'rozed-bot', place);
    answer({ review: 'PRR_1', comment: 'C_1' });
    expect(await one).toMatchObject({ kind: 'sent' });
    expect(await Promise.all(others)).toMatchObject([{ kind: 'refused' }, { kind: 'refused' }]);
    expect([fake.sent.length, fake.posted, last()]).toEqual([1, [], []]);
  });

  test('a draft saved once its tab has closed is kept, and there as its pull request opens again', () => {
    const { made, database, close } = writer(poller([]));
    made.save('t1', 'rozed-bot', onLine(), 'Typed');
    close();
    made.save('t1', 'rozed-bot', onLine(), 'Typed to the end.');
    made.discard('t1', 'rozed-bot', ON_FILE);
    const again = writer(poller([]), info({ id: 't2' }), database);
    expect(again.made.draftsOf('t2').drafts).toMatchObject([{ text: 'Typed to the end.' }]);
    // Never as an account the tab never acted as, nor for a tab there never was.
    expect(() => made.save('t1', 'tess-okafor', onLine(), 'x')).toThrow(IpcError);
  });

  test('what a closed tab’s account typed is refused for good once it’s removed', () => {
    const views = new Map([['t1', info()]]);
    const { made, drafts, forgotten } = writer(poller([]), views);
    made.save('t1', 'rozed-bot', onLine(), 'Typed');
    views.delete('t1');
    made.follow('t1');
    forgotten.add('rozed-bot');
    made.forget('rozed-bot');
    // As an upload that ends after it: asked again it would come back with the account.
    const save = () => made.save('t1', 'rozed-bot', onLine(), 'Typed, with its image.');
    expect(save).toThrow(expect.objectContaining({ code: 'refused' }));
    expect(drafts.of('rozed-bot', PULL)).toEqual([]);
  });

  test('a closed tab’s older text never replaces what another wrote since, nor brings back what it sent or discarded', async () => {
    const old = { ...onLine(), commit: 'e'.repeat(40) };
    const other = { kind: 'conversation' } as const;
    const views = new Map([['t1', info()]]);
    const { made, drafts } = writer(poller(['IC_1']), views, fresh(), () => Promise.resolve(true));
    const texts = () => drafts.of('rozed-bot', PULL).map(({ text }) => text);
    for (const place of [onLine(), ON_FILE, other, old]) {
      made.save('t1', 'rozed-bot', place, 'Old.');
    }
    views.delete('t1');
    made.follow('t1');
    // Nothing is newer yet.
    made.save('t1', 'rozed-bot', old, 'Older.');
    views.set('t2', info({ id: 't2' }));
    made.follow('t2');
    made.save('t2', 'rozed-bot', onLine(), 'New.');
    made.discard('t2', 'rozed-bot', ON_FILE);
    expect(await made.send('t2', other, 'Sent.', 'now')).toMatchObject({ kind: 'sent' });
    drafts.take('rozed-bot', PULL, onLine());
    // Moved to the head on screen, the place it was written at is no longer its own.
    await made.headShown('t2');
    expect(texts()).toEqual(['Older.']);
    for (const place of [onLine(), ON_FILE, other, old]) {
      expect(() => made.save('t1', 'rozed-bot', place, 'Old.')).toThrow('changed in another tab');
      expect(() => made.discard('t1', 'rozed-bot', place)).toThrow('changed in another tab');
    }
    expect(texts()).toEqual(['Older.']);
    // Nor does it hold back one open.
    made.save('t2', 'rozed-bot', ON_FILE, 'Again.');
    expect(texts()).toContain('Again.');
  });

  test('a comment waiting its turn goes on the head a newer push loads, its draft with it', async () => {
    const old = { ...onLine(), commit: 'e'.repeat(40) };
    const next = { ...old, lines: { start: null, end: { side: 'RIGHT' as const, number: 9 } } };
    const third = { ...old, lines: null };
    let answer!: (sent: Sent) => void;
    const first = new Promise<Sent>((resolve) => {
      answer = resolve;
    });
    const fake = poller([first, { review: 'PRR_1', thread: 'T_2', comment: 'C_2' }]);
    const view = info({ shown: old.commit });
    const { made, drafts, last } = writer(fake, new Map([['t1', view]]), fresh(), () =>
      Promise.resolve(true),
    );
    const one = made.send('t1', onLine(), 'One.', 'review');
    const two = made.send('t1', next, 'Two.', 'review');
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    // Waiting, it stays where it's sent from as the push loads, and one written meanwhile moves.
    made.save('t1', 'rozed-bot', third, 'Three.');
    made.save('t1', 'rozed-bot', { ...next, nth: 1 }, 'Two, again.');
    Object.assign(view, { shown: HEAD });
    await made.headShown('t1');
    expect(last()).toHaveLength(4);
    expect(last()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: 'One.', sending: 'sending' }),
        expect.objectContaining({ text: 'Two.', sending: 'waiting', place: next }),
        expect.objectContaining({ text: 'Three.', place: { ...third, commit: HEAD } }),
        expect.objectContaining({ text: 'Two, again.', place: { ...next, commit: HEAD, nth: 1 } }),
      ]),
    );
    fake.review.now = { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 1 } };
    answer({ review: 'PRR_1', comment: 'C_1' });
    expect(await Promise.all([one, two])).toMatchObject([{ kind: 'sent' }, { kind: 'sent' }]);
    // GitHub takes it on the head alone, and its draft goes.
    expect(fake.sent[1]).toMatchObject({ kind: 'addThread', head: HEAD });
    const left = drafts.of('rozed-bot', PULL).map(({ text }) => text);
    expect(left.toSorted()).toEqual(['Three.', 'Two, again.']);
  });

  test('a comment sent from lines whose last is still going goes after it, once, each its own draft', async () => {
    let answer!: (sent: Sent) => void;
    const first = new Promise<Sent>((resolve) => {
      answer = resolve;
    });
    const fake = poller([first, { review: 'PRR_1', thread: 'T_2', comment: 'C_2' }]);
    const { made, last } = writer(fake);
    const one = made.send('t1', onLine(), 'One.', 'review');
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    const two = made.send('t1', { ...onLine(), nth: 1 }, 'Two.', 'review');
    await vi.waitFor(() =>
      expect(new Map(last().map(({ text, sending }) => [text, sending]))).toEqual(
        new Map([
          ['One.', 'sending'],
          ['Two.', 'waiting'],
        ]),
      ),
    );
    fake.review.now = { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 1 } };
    answer({ review: 'PRR_1', comment: 'C_1' });
    expect(await Promise.all([one, two])).toMatchObject([{ kind: 'sent' }, { kind: 'sent' }]);
    expect(fake.sent).toMatchObject([
      { kind: 'startReview' },
      { kind: 'addThread', variables: { body: 'Two.' } },
    ]);
    expect(last()).toEqual([]);
  });

  test('one waiting its turn isn’t sent where its lines may be others by then, and keeps its draft', async () => {
    const old = { ...onLine(), commit: 'e'.repeat(40) };
    // By whether its lines are the same on the head, and still are on the revision it was written.
    for (const [onHead, onOwn] of [
      [false, false],
      [undefined, undefined],
    ]) {
      const first = Promise.withResolvers<Sent>();
      const fake = poller([first.promise, { review: 'PRR_1', thread: 'T_2', comment: 'C_2' }]);
      const view = info();
      const { made, last } = writer(fake, new Map([['t1', view]]), fresh(), (_id, { commit }, to) =>
        Promise.resolve(commit === HEAD || (to === HEAD ? onHead : onOwn)),
      );
      const one = made.send('t1', onLine(), 'One.', 'now');
      const two = made.send('t1', old, 'Two.', 'now');
      await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
      first.resolve({ review: 'PRR_1', comment: 'C_1' });
      expect(await one).toMatchObject({ kind: 'sent' });
      expect(await two).toEqual({ kind: 'refused', refusal: { kind: 'notLatest', head: HEAD } });
      expect(fake.sent).toHaveLength(1);
      expect(last()).toMatchObject([{ text: 'Two.', place: old, sending: null, sent: null }]);
    }
  });

  test('a draft whose lines Lo can’t tell of yet moves once it can', async () => {
    const old = { ...onLine(), commit: 'e'.repeat(40) };
    const told: { now: boolean | undefined } = { now: undefined };
    const { made, last, published } = writer(poller([]), info(), fresh(), () =>
      Promise.resolve(told.now),
    );
    made.save('t1', 'rozed-bot', old, 'Kept.');
    await made.headShown('t1');
    expect(last()).toMatchObject([{ place: old }]);
    told.now = true;
    await made.headShown('t1');
    const there = { ...old, commit: HEAD };
    expect(last()).toMatchObject([{ place: there }]);
    // Its box goes with it, whatever it holds by then.
    expect(published.at(-1)).toMatchObject({ moved: [{ from: old, to: there }] });
  });

  test('one begun on the revision before, still on screen as a push loads, goes on to it, and one compared up to there stays', async () => {
    const old = { ...onLine(), commit: OLDER };
    const compared = { ...onLine(), commit: 'e'.repeat(40) };
    const landing: WriterOptions['landing'] = {
      oldSide: (_id, commit) =>
        commit === compared.commit ? { at: STARTS[0], base: null } : undefined,
      asWritten: () => ({ at: null, base: null }),
      same: () => Promise.resolve(true),
      renumbered: () => Promise.resolve(undefined),
    };
    const { made, last, published } = writer(poller([]), info(), fresh(), landing);
    await made.headShown('t1');
    made.save('t1', 'rozed-bot', compared, 'On that one.');
    made.save('t1', 'rozed-bot', old, 'Wh');
    const there = { ...old, commit: HEAD };
    await vi.waitFor(() =>
      expect(published.at(-1)).toMatchObject({
        moved: expect.arrayContaining([{ from: old, to: there }]),
      }),
    );
    expect(last()).toContainEqual(expect.objectContaining({ place: there, text: 'Wh' }));
  });

  test('nor does it move before GitHub said what the pull request is on, but once it has', async () => {
    const old = { ...onLine(), commit: OLDER };
    const fake = poller([]);
    fake.shown.now = false;
    const { made, last } = writer(fake, info(), fresh(), () => Promise.resolve(true));
    made.save('t1', 'rozed-bot', old, 'Kept.');
    await made.headShown('t1');
    expect(last()).toMatchObject([{ place: old }]);
    fake.shown.now = true;
    await made.headShown('t1');
    expect(last()).toMatchObject([{ place: { ...old, commit: HEAD } }]);
  });

  test('a newer push shown while it’s on its way, it moves there once GitHub has refused it', async () => {
    const old = { ...onLine(), commit: OLDER };
    const answer = Promise.withResolvers<Sent>();
    const fake = poller([answer.promise]);
    const views = new Map([['t1', info({ shown: OLDER })]]);
    const { made, last } = writer(fake, views, fresh(), () => Promise.resolve(true));
    const sent = made.send('t1', old, 'Here.', 'now');
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    views.set('t1', info());
    await made.headShown('t1');
    expect(last()).toMatchObject([{ place: old, sending: 'sending' }]);
    answer.reject(new GithubError({ kind: 'notFound', message: 'gone' }));
    expect(await sent).toMatchObject({ kind: 'refused' });
    const there = { ...old, commit: HEAD };
    await vi.waitFor(() => expect(last()).toMatchObject([{ place: there, sending: null }]));
  });

  test('moved by a newer push the window has yet to hear of, it’s kept there, as typed or as its send never began', async () => {
    const old = { ...onLine(), commit: OLDER };
    const views = new Map([['t1', info({ shown: OLDER })]]);
    const { made, published, last } = writer(poller([]), views, fresh(), () =>
      Promise.resolve(true),
    );
    made.save('t1', 'rozed-bot', old, 'Here.');
    const heard = published.at(-1)!.moves ?? 0;
    views.set('t1', info());
    await made.headShown('t1');
    const there = { ...old, commit: HEAD };
    made.save('t1', 'rozed-bot', old, 'Here, too.', null, undefined, { heard, pressed: 'review' });
    expect(last()).toMatchObject([{ place: there, text: 'Here, too.', pressed: 'review' }]);
    const closed = new IpcError('missing', 'Its tab has closed.');
    const send = () => Promise.reject(closed);
    const kept = made.keeping('t1', 'rozed-bot', old, 'And here.', 'alone', send, { heard });
    await expect(kept).rejects.toBe(closed);
    expect(last()).toMatchObject([{ place: there, text: 'And here.', pressed: 'alone' }]);
  });

  test('with a newer push out that isn’t on screen, it goes on the revision it was written on', async () => {
    const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
    const { made } = writer(fake, info({ shown: OLDER }), fresh(), () => Promise.resolve(true));
    const sent = made.send('t1', { ...onLine(), commit: OLDER }, 'Here.', 'now');
    expect(await sent).toMatchObject({ kind: 'sent' });
    expect(fake.sent[0]).toMatchObject({ variables: { commitOID: OLDER } });
  });

  describe('on a line of the diff’s old side', () => {
    const removed: ThreadPlaceRow = {
      ...onLine(),
      lines: { start: null, end: { side: 'LEFT', number: 5 } },
    };
    const refused = { kind: 'refused', refusal: { kind: 'baseChanged', gone: false } };
    /** What the window drew {@link removed} from as it was chosen. */
    const on: Numbering = {
      commit: HEAD,
      comparison: null,
      compareFrom: null,
      start: STARTS[0],
    };
    /** {@link removed}, on old line `number`. */
    const at = (number: number): ThreadPlaceRow => ({
      ...removed,
      lines: { start: null, end: { side: 'LEFT', number } },
    });

    test('it isn’t sent once the base branch changed, but from its line once the diff shows it there', async () => {
      const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
      const { drawn, made, last, published } = based(fake);
      made.save('t1', 'rozed-bot', removed, 'Why?');
      await made.headShown('t1');
      fake.shown.base = STARTS[1];
      // Not while the diff is still from the old one, however often it's pressed.
      expect(await made.send('t1', removed, 'Why?', 'review')).toEqual(refused);
      await made.headShown('t1');
      expect(await made.send('t1', removed, 'Why?', 'review')).toEqual(refused);
      expect(last()).toMatchObject([{ place: removed, text: 'Why?', sending: null, sent: null }]);
      expect(fake.sent).toEqual([]);
      // Drawn from the new one, its line is two further down: it goes there, and is sent from there.
      drawn.from = STARTS[1];
      await made.headShown('t1');
      expect(published.at(-1)).toMatchObject({
        drafts: [{ place: at(7), text: 'Why?' }],
        moved: [{ from: at(5), to: at(7) }],
      });
      expect(await made.send('t1', at(7), 'Why?', 'review')).toMatchObject({ kind: 'sent' });
      expect(fake.sent).toMatchObject([{ variables: { threads: [{ line: 7, side: 'LEFT' }] } }]);
      expect(published.at(-1)).not.toHaveProperty('moved');
    });

    test('its draft gone to its new line as it’s pressed, it’s sent from there, once, and nothing stays behind', async () => {
      const fake = poller([{ review: 'PRR_1', comment: 'C_1' }, { comment: 'C_2' }]);
      const { drawn, made, last, published } = based(fake);
      made.save('t1', 'rozed-bot', removed, 'Why?', null, on);
      const heard = published.at(-1)!.moves;
      drawn.from = fake.shown.base = STARTS[1];
      await made.headShown('t1');
      const sent = await made.send('t1', removed, 'Why?', 'review', { heard, on });
      expect(sent).toMatchObject({ kind: 'sent' });
      expect(fake.sent).toMatchObject([{ variables: { threads: [{ line: 7, side: 'LEFT' }] } }]);
      expect(last()).toEqual([]);
      // Once the window has heard, line 5 is another line, and another comment's.
      const now = published.at(-1)!.moves;
      const next = { ...on, start: STARTS[1] };
      expect(
        await made.send('t1', removed, 'And this?', 'review', { heard: now, on: next }),
      ).toMatchObject({
        kind: 'sent',
      });
      expect(fake.sent).toHaveLength(2);
      expect(last()).toEqual([]);
    });

    test('its draft gone to its new line as it’s discarded or emptied, it goes from there', async () => {
      const { drawn, made, last, published } = based(poller([]));
      type Drops = (heard: number | undefined) => void;
      const discarded: Drops = (heard) => made.discard('t1', 'rozed-bot', removed, heard);
      const emptied: Drops = (heard) =>
        made.save('t1', 'rozed-bot', removed, ' ', null, undefined, { heard });
      for (const drops of [discarded, emptied]) {
        made.save('t1', 'rozed-bot', removed, 'Why?', null, on);
        const heard = published.at(-1)!.moves ?? 0;
        drawn.from = STARTS[1];
        await made.headShown('t1');
        // Once the window has heard, line 5 is another line, and another comment's.
        drops(published.at(-1)!.moves);
        // Nor is it known what one had heard whose tab has closed.
        drops(undefined);
        expect(last()).toMatchObject([{ place: at(7), text: 'Why?' }]);
        drops(heard);
        expect(last()).toEqual([]);
        drawn.from = STARTS[0];
        await made.headShown('t1');
      }
    });

    test('gone to its new line as it’s sent, a review that shows it still goes with it', async () => {
      const answer = Promise.withResolvers<Sent>();
      const fake = poller([answer.promise]);
      const { drawn, made } = based(fake);
      made.save('t1', 'rozed-bot', removed, 'Why?', null, on);
      drawn.from = fake.shown.base = STARTS[1];
      const sent = made.send('t1', removed, 'Why?', 'review', { on, send: SEND });
      const { heard } = follows(made, [sentId(SEND)]);
      await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
      expect(fake.sent).toMatchObject([{ variables: { threads: [{ line: 7 }] } }]);
      answer.resolve({ review: 'PRR_1', comment: 'C_1' });
      await sent;
      expect(heard).toEqual([goes({ left: 1 }), goes()]);
    });

    test('written once GitHub had it on another base, with nothing to say which its diff was from, it never goes by itself', async () => {
      const database = fresh();
      const unsure = { at: null, base: null, unsure: true } as const;
      const first = based(poller([]), database, { oldSide: unsure });
      first.made.save('t1', 'rozed-bot', removed, 'Why?');
      await first.made.headShown('t1');
      // Its tab opened again, the diff is GitHub's as it is now.
      const fake = poller([]);
      const { made, last } = based(fake, database);
      await made.headShown('t1');
      expect(last()).toMatchObject([{ place: removed, text: 'Why?', old: unsure }]);
      expect(await made.send('t1', removed, 'Why?', 'review', { on: unsure })).toEqual(refused);
      expect(fake.sent).toEqual([]);
      expect(last()).toMatchObject([{ place: removed, text: 'Why?', old: unsure }]);
    });

    test('one written from a code block is on the same line of it, wherever that is now', async () => {
      const { drawn, made, last } = based(poller([]));
      const home: DraftHomeRow = {
        ...BLOCK,
        commit: HEAD,
        at: { side: 'old', from: 5, to: 5 },
        start: STARTS[0],
        why: null,
      };
      made.save('t1', 'rozed-bot', removed, 'Why?', home);
      drawn.from = STARTS[1];
      await made.headShown('t1');
      const moved = { ...home, at: { side: 'old', from: 7, to: 7 }, start: STARTS[1] };
      expect(last()).toMatchObject([{ place: at(7), text: 'Why?', home: moved }]);
    });

    test('one with nothing typed on it is on the line the window asks of', async () => {
      const { drawn, made } = based(poller([]));
      drawn.from = STARTS[1];
      const old = { at: STARTS[1], base: null };
      expect(await made.numbered('t1', removed, on)).toEqual({ place: at(7), old });
      expect(await made.numbered('t1', at(7), old)).toEqual({ place: at(7), old });
      drawn.down = undefined;
      expect(await made.numbered('t1', removed, on)).toBeNull();
    });

    test('nor once it changed while Lo was closed, nor ever where its line is gone', async () => {
      const database = fresh();
      based(poller([]), database).made.save('t1', 'rozed-bot', removed, 'Why?');
      const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
      fake.shown.base = STARTS[1];
      const { drawn, made, last } = based(fake, database);
      Object.assign(drawn, { from: STARTS[1], down: undefined });
      const gone = { kind: 'refused', refusal: { kind: 'baseChanged', gone: true } };
      const { old } = made.draftsOf('t1').drafts[0]!;
      expect(await made.send('t1', removed, 'Why?', 'review', { on: old })).toEqual(gone);
      await made.headShown('t1');
      expect(await made.send('t1', removed, 'Why?', 'review', { on: old })).toEqual(gone);
      expect(last()).toMatchObject([{ place: removed, text: 'Why?' }]);
      // Back two lines further down by when it's looked for again, it goes from there.
      const again = based(fake, database);
      again.drawn.from = STARTS[1];
      await again.made.headShown('t1');
      expect(await again.made.send('t1', at(7), 'Why?', 'review')).toMatchObject({ kind: 'sent' });
    });

    describe('chosen before the diff came to start elsewhere, and saved after', () => {
      test('it’s kept as it was numbered then, and goes to its line with all that’s typed', async () => {
        const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
        const { drawn, made, last, published } = based(fake);
        drawn.from = fake.shown.base = STARTS[1];
        await made.headShown('t1');
        made.save('t1', 'rozed-bot', removed, 'Why', null, on);
        expect(last()).toMatchObject([{ place: removed, old: { at: STARTS[0] } }]);
        await vi.waitFor(() => expect(last()).toMatchObject([{ place: at(7), text: 'Why' }]));
        expect(published.at(-1)).toMatchObject({
          drafts: [{ old: { at: STARTS[1] } }],
          moved: [{ from: at(5), to: at(7) }],
        });
        // Typed before the window heard: it's the same draft, wherever it is by now.
        made.save('t1', 'rozed-bot', removed, 'Why?', null, on);
        expect(last()).toMatchObject([{ place: at(7), text: 'Why?', old: { at: STARTS[1] } }]);
        // Line 5 as the diff has it now is another line, and another comment's.
        const now = { ...on, start: STARTS[1] };
        made.save('t1', 'rozed-bot', removed, 'And this?', null, now);
        expect(last().map(({ place, text }) => [place, text])).toEqual([
          [at(5), 'And this?'],
          [at(7), 'Why?'],
        ]);
        const sent = await made.send('t1', at(7), 'Why?', 'review', { heard: 1, on: now });
        expect(sent).toMatchObject({ kind: 'sent' });
        expect(fake.sent).toMatchObject([{ variables: { threads: [{ line: 7, side: 'LEFT' }] } }]);
      });

      test('on a code block, it’s on the same lines of it, as they’re numbered by then', async () => {
        const { drawn, made, last } = based(poller([]));
        const home: DraftHomeRow = {
          ...BLOCK,
          commit: HEAD,
          at: { side: 'old', from: 5, to: 5 },
          why: null,
        };
        drawn.from = STARTS[1];
        await made.headShown('t1');
        made.save('t1', 'rozed-bot', removed, 'Why', home, on);
        await vi.waitFor(() =>
          expect(last()).toMatchObject([{ place: at(7), home: { at: { from: 7, to: 7 } } }]),
        );
        made.save('t1', 'rozed-bot', removed, 'Why?', home, on);
        expect(last()).toMatchObject([
          { place: at(7), text: 'Why?', home: { at: { from: 7, to: 7 } } },
        ]);
      });

      test('sent so before it was ever saved, it goes from its line', async () => {
        const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
        const { drawn, made, last, published } = based(fake);
        drawn.from = fake.shown.base = STARTS[1];
        await made.headShown('t1');
        expect(await made.send('t1', removed, 'Why?', 'review', { on })).toMatchObject({
          kind: 'sent',
        });
        expect(fake.sent).toMatchObject([{ variables: { threads: [{ line: 7, side: 'LEFT' }] } }]);
        expect(published.flatMap(({ moved = [] }) => moved)).toEqual([{ from: at(5), to: at(7) }]);
        expect(last()).toEqual([]);
      });

      test('it goes from there while GitHub still has it there', async () => {
        const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
        const { drawn, made } = based(fake);
        drawn.from = STARTS[1];
        const sent = await made.send('t1', removed, 'Why?', 'review', { on });
        expect(sent).toMatchObject({ kind: 'sent' });
        expect(fake.sent).toMatchObject([{ variables: { threads: [{ line: 5, side: 'LEFT' }] } }]);
      });
    });

    test('one an earlier Lo kept is on the lines it’s shown on, and goes at the first press', async () => {
      const database = fresh();
      based(poller([]), database).made.save('t1', 'rozed-bot', removed, 'Why?');
      database.prepare('UPDATE comments_drafts SET old_side = NULL').run();
      const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
      const { made } = based(fake, database);
      await made.headShown('t1');
      expect(await made.send('t1', removed, 'Why?', 'review')).toMatchObject({ kind: 'sent' });
    });

    test('one sent as its line is looked for is sent from there, once', async () => {
      const fake = poller([new Promise<Sent>(() => {})]);
      fake.shown.base = STARTS[1];
      const { drawn, made, last } = based(fake);
      made.save('t1', 'rozed-bot', removed, 'Why?');
      drawn.from = STARTS[1];
      Object.defineProperty(drawn, 'down', {
        get() {
          void made.send('t1', removed, 'Why?', 'now', { on });
          return 2;
        },
      });
      await made.headShown('t1');
      await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
      expect(fake.sent).toMatchObject([{ variables: { threads: [{ line: 7, side: 'LEFT' }] } }]);
      expect(last()).toMatchObject([{ place: at(7), text: 'Why?', sending: 'sending' }]);
    });

    test('pressed where the diff is held at the start Lo saved, it goes on its line as GitHub has it', async () => {
      const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
      fake.shown.base = STARTS[1];
      const { made, last, published, taken } = based(fake, fresh(), { starts: STARTS[1] });
      const sent = await made.send('t1', removed, 'Why?', 'review', { on });
      expect(sent).toMatchObject({ kind: 'sent' });
      expect(taken()).toBe(1);
      expect(fake.sent).toMatchObject([{ variables: { threads: [{ line: 7, side: 'LEFT' }] } }]);
      expect(published.flatMap(({ moved = [] }) => moved)).toEqual([{ from: at(5), to: at(7) }]);
      expect(last()).toEqual([]);
    });

    test('first saved once the diff has come to start elsewhere, it goes from the line it was written on', async () => {
      const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
      fake.shown.base = STARTS[1];
      const { drawn, made, last } = based(fake);
      drawn.from = STARTS[1];
      await made.headShown('t1');
      made.save('t1', 'rozed-bot', removed, 'Why?', null, on);
      await vi.waitFor(() => expect(last()).toMatchObject([{ place: at(7), text: 'Why?' }]));
      made.save('t1', 'rozed-bot', removed, 'And why?', null, on);
      const sent = await made.send('t1', removed, 'And why?', 'review', { on });
      expect(sent).toMatchObject({ kind: 'sent' });
      expect(fake.sent).toMatchObject([{ variables: { threads: [{ line: 7, side: 'LEFT' }] } }]);
    });

    test('it goes by the base branch’s commit the view last heard, which the details may be behind', async () => {
      const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
      const { drawn, made } = based(fake, fresh(), { view: { base: STARTS[1] } });
      drawn.from = STARTS[1];
      expect(await made.send('t1', removed, 'Why?', 'now')).toMatchObject({ kind: 'sent' });
      expect(fake.asked.times).toBe(0);
    });

    test('while the view goes by what Lo saved, GitHub is asked first', async () => {
      const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
      const { made } = based(fake, fresh(), { view: { saved: true } });
      fake.asked.base = STARTS[1];
      expect(await made.send('t1', removed, 'Why?', 'now')).toEqual(refused);
      expect(fake.sent).toEqual([]);
      fake.asked.base = STARTS[0];
      expect(await made.send('t1', removed, 'Why?', 'now')).toMatchObject({ kind: 'sent' });
    });

    test('refused as the diff comes to start elsewhere, it’s on its line there after', async () => {
      const answer = Promise.withResolvers<ReviewWriteRefusal>();
      const fake = poller([answer.promise]);
      const { drawn, made, last } = based(fake);
      const sent = made.send('t1', removed, 'Why?', 'now');
      await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
      drawn.from = STARTS[1];
      await made.headShown('t1');
      expect(last()).toMatchObject([{ place: removed, sending: 'sending' }]);
      answer.resolve({ refusal: 'paused', until: 1234 });
      expect(await sent).toMatchObject({ kind: 'refused' });
      await vi.waitFor(() => expect(last()).toMatchObject([{ place: at(7), sending: null }]));
    });

    test('one about to be sent as the diff comes to start elsewhere is sent from its line there, once', async () => {
      const fake = poller([{ review: 'PRR_1', comment: 'C_1' }, { comment: 'C_2' }]);
      const { drawn, made, last } = based(fake);
      await made.send('t1', removed, 'First.', 'now');
      const review = Promise.withResolvers<undefined>();
      fake.review.now = review.promise;
      const sent = made.send('t1', removed, 'Why?', 'review');
      await vi.waitFor(() => expect(fake.review.reads).toBe(1));
      drawn.from = fake.shown.base = STARTS[1];
      await made.headShown('t1');
      expect(last()).toMatchObject([{ place: removed, sending: 'sending' }]);
      review.resolve(undefined);
      expect(await sent).toMatchObject({ kind: 'sent' });
      expect(fake.sent).toHaveLength(2);
      expect(fake.sent[1]).toMatchObject({ variables: { threads: [{ line: 7, side: 'LEFT' }] } });
      expect(last()).toEqual([]);
    });

    test('gone to its line in its turn, and then not posted, it’s there to be sent again', async () => {
      const fake = poller([new GithubError({ kind: 'notFound', message: 'gone' })]);
      const { drawn, made, last } = based(fake);
      made.save('t1', 'rozed-bot', removed, 'Why?');
      drawn.from = fake.shown.base = STARTS[1];
      const sent = await made.send('t1', removed, 'Why?', 'now', { on });
      expect(sent).toMatchObject({ kind: 'refused' });
      expect(fake.sent).toMatchObject([{ variables: { threads: [{ line: 7, side: 'LEFT' }] } }]);
      expect(last()).toMatchObject([{ place: at(7), text: 'Why?', sending: null, sent: null }]);
    });

    test('nor does one whose answer was lost, until Lo finds it didn’t post, which it says there', async () => {
      vi.useFakeTimers();
      const fake = poller([lost()]);
      const { drawn, made, last } = based(fake);
      expect(await made.send('t1', removed, 'Why?', 'review')).toEqual({ kind: 'lost' });
      drawn.from = fake.shown.base = STARTS[1];
      await made.headShown('t1');
      expect(last()).toMatchObject([{ place: removed, sending: 'checking' }]);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(last()).toMatchObject([{ place: at(7), text: 'Why?', sending: 'notPosted' }]);
    });

    test('two drafts on one line go to its line together, each its own', async () => {
      const fake = poller([{ review: 'PRR_1', comment: 'C_1' }, { comment: 'C_2' }]);
      const { drawn, made, last } = based(fake);
      const second = (number: number) => ({ ...at(number), nth: 1 });
      made.save('t1', 'rozed-bot', removed, 'One.');
      made.save('t1', 'rozed-bot', second(5), 'Two.');
      drawn.from = fake.shown.base = STARTS[1];
      await made.headShown('t1');
      expect(new Map(last().map(({ place, text }) => [text, place]))).toEqual(
        new Map([
          ['One.', at(7)],
          ['Two.', second(7)],
        ]),
      );
      const sent = [
        made.send('t1', at(7), 'One.', 'now'),
        made.send('t1', second(7), 'Two.', 'now'),
      ];
      expect(await Promise.all(sent)).toMatchObject([{ kind: 'sent' }, { kind: 'sent' }]);
      expect(last()).toEqual([]);
    });

    test('looked for again while a look is under way, each goes to its line once', async () => {
      const { drawn, made, last } = based(poller([]));
      made.save('t1', 'rozed-bot', at(3), 'Three.');
      made.save('t1', 'rozed-bot', at(5), 'Five.');
      drawn.from = STARTS[1];
      // Another, written before the diff came to start there, is saved as the first is looked at.
      let typed = false;
      Object.defineProperty(drawn, 'down', {
        get() {
          if (!typed) {
            typed = true;
            made.save('t1', 'rozed-bot', at(9), 'Nine.', null, on);
          }
          return 2;
        },
      });
      await made.headShown('t1');
      await vi.waitFor(() =>
        expect(new Map(last().map(({ place, text }) => [text, place]))).toEqual(
          new Map([
            ['Three.', { ...at(5), nth: 1 }],
            ['Five.', at(7)],
            ['Nine.', at(11)],
          ]),
        ),
      );
    });

    test.each([
      ['on the head', HEAD, [7, 9]],
      ['on an older revision', OLDER, [5, 7]],
    ])(
      'looked for from two starts at once, the older done first, one %s is on its line by the newer',
      async (_, commit, [first, last]) => {
        const { drawn, made, last: rows } = based(poller([]), fresh(), { even: true });
        made.save('t1', 'rozed-bot', { ...removed, commit }, 'Why?');
        const ends: (() => void)[] = [];
        drawn.look = (found) =>
          new Promise((resolve) => {
            ends.push(() => {
              resolve(found);
            });
          });
        const looks = [];
        for (const from of [STARTS[1], STARTS[2]]) {
          drawn.from = from;
          looks.push(made.headShown('t1'));
          await vi.waitFor(() => expect(ends).toHaveLength(looks.length));
        }
        drawn.look = foundAtOnce;
        ends[0]!();
        await looks[0];
        expect(rows()).toMatchObject([{ place: at(first!), old: { at: STARTS[1] } }]);
        ends[1]!();
        await vi.waitFor(() =>
          expect(rows()).toMatchObject([{ place: at(last!), old: { at: STARTS[2] } }]),
        );
      },
    );

    test('another written where one was, as that one is looked for, stays there', async () => {
      const { drawn, made, last } = based(poller([]));
      made.save('t1', 'rozed-bot', removed, 'Why?');
      drawn.from = STARTS[1];
      drawn.look = (found) => {
        made.discard('t1', 'rozed-bot', removed);
        made.save('t1', 'rozed-bot', removed, 'And this?', null, { ...on, start: STARTS[1] });
        return Promise.resolve(found);
      };
      await made.headShown('t1');
      expect(last()).toMatchObject([{ place: removed, text: 'And this?', old: { at: STARTS[1] } }]);
    });

    test('one whose line couldn’t be looked for stays as it was, until it can be', async () => {
      const { drawn, made, last } = based(poller([]));
      made.save('t1', 'rozed-bot', removed, 'Why?');
      drawn.from = STARTS[1];
      drawn.look = () => Promise.reject(new Error('git is gone'));
      await made.headShown('t1');
      expect(last()).toMatchObject([{ place: removed, old: { at: STARTS[0] } }]);
      drawn.look = foundAtOnce;
      await made.headShown('t1');
      expect(last()).toMatchObject([{ place: at(7), old: { at: STARTS[1] } }]);
    });

    test('a draft whose line is where another’s was is a comment of its own there', async () => {
      const { drawn, made, last } = based(poller([]));
      made.save('t1', 'rozed-bot', at(5), 'Five.');
      made.save('t1', 'rozed-bot', at(7), 'Seven.');
      drawn.from = STARTS[1];
      await made.headShown('t1');
      expect(last().map(({ place, text }) => [place, text])).toEqual([
        [{ ...at(7), nth: 1 }, 'Five.'],
        [at(9), 'Seven.'],
      ]);
    });

    test('nor once it changes while your pending review is read', async () => {
      const fake = poller([{ review: 'PRR_1', comment: 'C_1' }]);
      const { made } = based(fake);
      await made.send('t1', removed, 'First.', 'now');
      const review = Promise.withResolvers<undefined>();
      fake.review.now = review.promise;
      const sent = made.send('t1', removed, 'Why?', 'review');
      await vi.waitFor(() => expect(fake.review.reads).toBe(1));
      fake.shown.base = STARTS[1];
      review.resolve(undefined);
      expect(await sent).toEqual(refused);
      expect(fake.sent).toHaveLength(1);
    });

    test('moved to a newer push, it’s numbered as that shows it', async () => {
      const old = { ...removed, commit: OLDER };
      const { drawn, made, last, drafts } = based(poller([]), fresh(), { even: true });
      made.save('t1', 'rozed-bot', old, 'Why?');
      expect(drafts.get('rozed-bot', PULL, old)?.old).toEqual({ at: STARTS[0], base: null });
      drawn.from = STARTS[1];
      await made.headShown('t1');
      expect(last()).toMatchObject([{ place: { ...removed, commit: HEAD } }]);
      expect(drafts.get('rozed-bot', PULL, removed)?.old).toEqual({ at: STARTS[1], base: null });
    });

    test('the diff come to start elsewhere as it’s compared, it’s numbered as it was compared', async () => {
      const { drawn, made, last } = based(poller([]), fresh(), { even: true });
      made.save('t1', 'rozed-bot', { ...removed, commit: OLDER }, 'Why?');
      drawn.from = STARTS[1];
      drawn.look = (found) => {
        drawn.from = STARTS[2];
        return Promise.resolve(found);
      };
      await made.headShown('t1');
      expect(last()).toMatchObject([{ place: removed, old: { at: STARTS[1] } }]);
      // So it's on its line as the diff is by then, once that's looked at.
      await made.headShown('t1');
      expect(last()).toMatchObject([{ place: at(7), old: { at: STARTS[2] } }]);
    });

    test.each([
      ['the base branch’s commit the view heard', STARTS[1], STARTS[2]],
      ['the one GitHub last had it on', null, STARTS[1]],
    ])(
      'on a push whose diff doesn’t say where it starts, it’s compared from %s, and numbered so',
      async (_, base, latest) => {
        const fake = poller([]);
        fake.shown.base = latest;
        const { made, last } = based(fake, fresh(), { oldSide: { at: null, base } });
        const before = { ...on, start: STARTS[1] };
        made.save('t1', 'rozed-bot', { ...removed, commit: OLDER }, 'Why?', null, before);
        await made.headShown('t1');
        await vi.waitFor(() =>
          expect(last()).toMatchObject([{ place: removed, old: { at: null, base: STARTS[1] } }]),
        );
      },
    );

    test('nor does it move to one drawn from where its lines are others, whatever GitHub’s start', async () => {
      const old = { ...removed, commit: OLDER };
      const { drawn, made, last } = based(poller([]));
      made.save('t1', 'rozed-bot', old, 'Why?');
      drawn.from = STARTS[1];
      await made.headShown('t1');
      expect(last()).toMatchObject([{ place: old }]);
    });
  });

  test('GitHub names the repository anew: its drafts go along, one on its way once it’s answered', async () => {
    const answer = Promise.withResolvers<ReviewWriteRefusal>();
    const fake = poller([answer.promise]);
    const views = new Map([['t1', info()]]);
    const { made, last, drafts } = writer(fake, views);
    const other: DraftPlaceRow = { kind: 'conversation' };
    made.save('t1', 'rozed-bot', other, 'Kept.');
    const sent = made.send('t1', onLine(), 'Why?', 'now');
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    views.set('t1', info({ repository: { owner: 'new-org', name: 'e2e' } }));
    made.follow('t1');
    expect(last().map(({ text }) => text)).toEqual(['Kept.']);
    expect(drafts.of('rozed-bot', PULL).map(({ text }) => text)).toEqual(['Why?']);
    answer.resolve({ refusal: 'paused', until: 1234 });
    expect(await sent).toMatchObject({ kind: 'refused' });
    expect(last().map(({ text }) => text)).toEqual(['Kept.', 'Why?']);
    expect(drafts.of('rozed-bot', PULL)).toEqual([]);
  });

  test('GitHub names the repository anew: one waiting its turn still goes, and one whose answer was lost is still found', async () => {
    vi.useFakeTimers();
    const answer = Promise.withResolvers<Sent>();
    const fake = poller([lost(), answer.promise, 'IC_1']);
    const views = new Map([['t1', info()]]);
    const { made, last, drafts } = writer(fake, views);
    const onPull: DraftPlaceRow = { kind: 'conversation' };
    const nine = {
      ...onLine(),
      lines: { start: null, end: { side: 'RIGHT' as const, number: 9 } },
    };
    expect(await made.send('t1', onLine(), 'Lost?', 'review')).toEqual({ kind: 'lost' });
    const sends = [
      made.send('t1', nine, 'On its way.', 'review'),
      made.send('t1', onPull, 'Waiting.', 'now'),
    ];
    await vi.waitFor(() => expect(fake.sent).toHaveLength(2));
    views.set('t1', info({ repository: { owner: 'new-org', name: 'e2e' } }));
    made.follow('t1');
    answer.resolve({ review: 'PRR_1', comment: 'C_1' });
    expect(await Promise.all(sends)).toMatchObject([{ kind: 'sent' }, { kind: 'sent' }]);
    expect(fake.posted).toEqual(['PR_94: Waiting.']);
    fake.threads.now = { nodes: [node('src/backoff.ts', 'Lost?')], missing: 0 };
    await vi.advanceTimersByTimeAsync(10_000);
    expect([last(), drafts.of('rozed-bot', PULL)]).toEqual([[], []]);
  });

  test('by the repository’s new name, a draft goes after the one on its line, and so does what’s typed on', () => {
    const database = fresh();
    const renamed = new PullRef('new-org', 'e2e', PULL.number);
    new DraftStore(database).save('rozed-bot', renamed, onLine(), 'Older');
    const views = new Map([['t1', info()]]);
    const { made, published, drafts } = writer(poller([]), views, database);
    made.save('t1', 'rozed-bot', onLine(), 'Why?');
    views.set('t1', info({ repository: { owner: 'new-org', name: 'e2e' } }));
    made.follow('t1');
    const after = { ...onLine(), nth: 1 };
    // Its box is told, once.
    expect(published.flatMap(({ moved }) => moved ?? [])).toEqual([{ from: onLine(), to: after }]);
    made.save('t1', 'rozed-bot', after, 'Why is that?');
    expect(drafts.get('rozed-bot', renamed, onLine())?.text).toBe('Older');
    expect(drafts.get('rozed-bot', renamed, after)?.text).toBe('Why is that?');
  });

  test('a comment Lo can’t tell the lines of, or fails to look for, isn’t sent, with a newer push out', async () => {
    const old = { ...onLine(), commit: OLDER };
    const fake = poller([]);
    for (const looks of [
      () => Promise.resolve(undefined),
      () => Promise.reject(new Error('git is gone')),
    ]) {
      const { made } = writer(fake, info({ shown: OLDER }), fresh(), looks);
      expect(await made.send('t1', old, 'Kept.', 'now')).toEqual({
        kind: 'refused',
        refusal: { kind: 'notLatest', head: HEAD },
      });
    }
    expect(fake.sent).toEqual([]);
  });

  test('text that changed while it was sent stays as the draft', async () => {
    let answer!: (sent: Sent) => void;
    const fake = poller([
      new Promise<Sent>((resolve) => {
        answer = resolve;
      }),
    ]);
    const { made, last } = writer(fake);
    const sending = made.send('t1', onLine(), 'Sent.', 'review');
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    // Typed meanwhile, as in another tab on the pull request.
    made.save('t1', 'rozed-bot', onLine(), 'Sent. And more.');
    answer({ review: 'PRR_1', comment: 'C_1' });
    expect(await sending).toMatchObject({ kind: 'sent' });
    expect(last()).toMatchObject([{ text: 'Sent. And more.', sending: null, sent: null }]);
  });

  test('a refusal keeps the draft, in the box’s words', async () => {
    const pending = {
      kind: 'read',
      review: { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 1 } },
    } as PendingReviewRead;
    const cases: [Answer[], DraftPlaceRow, unknown][] = [
      [[{ refusal: 'notInDiff' }], onLine(), { kind: 'notInDiff' }],
      [[{ refusal: 'headMoved', head: OLDER }], onLine(), { kind: 'headMoved', head: OLDER }],
      [[{ refusal: 'paused', until: 1234 }], onLine(), { kind: 'paused', until: 1234 }],
      [[], onLine(OLDER), { kind: 'notLatest', head: HEAD }],
    ];
    for (const [answers, place, refusal] of cases) {
      const { made, last } = writer(poller(answers, pending));
      expect(await made.send('t1', place, 'Kept.', 'review')).toEqual({ kind: 'refused', refusal });
      expect(last()).toMatchObject([{ text: 'Kept.', sending: null, sent: null }]);
    }
  });

  test('a comment on the pull request posts at once, in its conversation, joining no review', async () => {
    const pending = {
      kind: 'read',
      review: { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 1 } },
    } as PendingReviewRead;
    const fake = poller(['IC_1'], pending);
    const { made, last } = writer(fake);
    const onPull: DraftPlaceRow = { kind: 'conversation' };
    made.save('t1', 'rozed-bot', onPull, 'Looks right to me.');
    expect(last()).toMatchObject([{ place: onPull, text: 'Looks right to me.' }]);
    // GitHub's copy, as its answer named it.
    expect(await made.send('t1', onPull, 'Looks right to me.', 'now')).toEqual({
      kind: 'sent',
      pending: false,
      joined: false,
      thread: null,
      landedOn: null,
      comment: 'IC_1',
    });
    expect(fake.posted).toEqual(['PR_94: Looks right to me.']);
    expect(fake.sent).toEqual([]);
    // Lo knows all it takes: nothing is read before it goes.
    expect([fake.asked.times, fake.review.reads, fake.readAt]).toEqual([0, 0, []]);
    expect(last()).toEqual([]);
    // Refused, it keeps the draft, in the box's words.
    const refused = poller([{ refusal: 'paused', until: 1234 }]);
    const kept = writer(refused);
    expect(await kept.made.send('t1', onPull, 'Kept.', 'now')).toEqual({
      kind: 'refused',
      refusal: { kind: 'paused', until: 1234 },
    });
    expect(kept.last()).toMatchObject([{ text: 'Kept.', sending: null, sent: null }]);
  });

  test('what was typed as the account its view acted as before stays that account’s', () => {
    const { made, drafts, database } = writer(
      poller([]),
      info({ acting: { kind: 'account', login: 'elle-kzn' }, acted: ['rozed-bot'] }),
    );
    // Kept from a box that was open as the account was switched, and from elle-kzn's own.
    made.save('t1', 'rozed-bot', onLine(), 'As rozed-bot.');
    made.save('t1', 'elle-kzn', onLine(), 'As elle-kzn.');
    expect(made.draftsOf('t1')).toMatchObject({
      login: 'elle-kzn',
      drafts: [{ text: 'As elle-kzn.' }],
    });
    expect(drafts.of('rozed-bot', PULL).map(({ text }) => text)).toEqual(['As rozed-bot.']);
    made.discard('t1', 'elle-kzn', onLine());
    expect(drafts.of('rozed-bot', PULL)).toHaveLength(1);
    // Back as rozed-bot, it's there.
    const back = writer(poller([]), info({ acted: ['elle-kzn'] }), database);
    expect(back.made.draftsOf('t1')).toMatchObject({
      login: 'rozed-bot',
      drafts: [{ text: 'As rozed-bot.' }],
    });
    expect(() => made.save('t1', 'tess-okafor', onLine(), 'x')).toThrow('tess-okafor');
  });

  test('moves each account’s drafts to the head on screen, once its view acts as it', async () => {
    const old = 'e'.repeat(40);
    const view = info();
    const asked: string[] = [];
    const { made, drafts } = writer(poller([]), view, fresh(), (_id, { commit, path }, to) => {
      asked.push(`${commit} ${to} ${path}`);
      return Promise.resolve(true);
    });
    const onOld = { ...onLine(), commit: old };
    const revisions = (login: string) =>
      drafts.of(login, PULL).map(({ place }) => place.kind === 'thread' && place.commit);
    drafts.save('rozed-bot', PULL, onOld, 'As rozed-bot.');
    drafts.save('elle-kzn', PULL, onOld, 'As elle-kzn.');
    await made.headShown('t1');
    expect(revisions('rozed-bot')).toEqual([HEAD]);
    expect(revisions('elle-kzn')).toEqual([old]);
    Object.assign(view, { acting: { kind: 'account', login: 'elle-kzn' }, acted: ['rozed-bot'] });
    await made.headShown('t1');
    expect(revisions('elle-kzn')).toEqual([HEAD]);
    // Once each, however often it's said.
    await made.headShown('t1');
    expect(asked).toHaveLength(2);
  });

  test('keeps what it doesn’t send once its view acts as another account, as the one’s that wrote it', async () => {
    const { made, drafts } = writer(
      poller([]),
      info({ acting: { kind: 'account', login: 'elle-kzn' }, acted: ['rozed-bot'] }),
    );
    const changed = new IpcError('account', ACCOUNT_CHANGED);
    const send = () => Promise.reject(changed);
    await expect(made.keeping('t1', 'rozed-bot', onLine(), 'Typed.', 'review', send)).rejects.toBe(
      changed,
    );
    expect(drafts.of('rozed-bot', PULL).map(({ text }) => text)).toEqual(['Typed.']);
    expect(drafts.of('elle-kzn', PULL)).toEqual([]);
    // Any other failure is the send's own to keep it after.
    const failed = new Error('failed');
    await expect(
      made.keeping('t1', 'rozed-bot', ON_FILE, 'x', 'review', () => Promise.reject(failed)),
    ).rejects.toBe(failed);
    expect(drafts.of('rozed-bot', PULL)).toHaveLength(1);
  });

  test('keeps what comes to be sent once its tab has closed, as it was to go, waiting for nothing', async () => {
    const { made, drafts, close } = writer(poller([]));
    made.save('t1', 'rozed-bot', onLine(), 'With a file', undefined, undefined, {
      waits: 'review',
    });
    close();
    const send = () => made.send('t1', onLine(), 'With its file', 'review');
    await expect(
      made.keeping('t1', 'rozed-bot', onLine(), 'With its file', 'review', send),
    ).rejects.toMatchObject({ code: 'missing' });
    expect(drafts.of('rozed-bot', PULL)).toMatchObject([
      { text: 'With its file', waits: null, pressed: 'review' },
    ]);
  });

  test('nobody, and a run of layers, are refused before anything is sent', async () => {
    const fake = poller([]);
    const nobody = writer(fake, info({ acting: { kind: 'anonymous' } }));
    expect(await nobody.made.send('t1', onLine(), 'x', 'review')).toEqual({
      kind: 'refused',
      refusal: { kind: 'signIn' },
    });
    expect(() => nobody.made.save('t1', 'rozed-bot', onLine(), 'x')).toThrow('Sign in to comment.');
    const run = writer(fake, info({ run: [82, 83] }));
    expect(await run.made.send('t1', onLine(), 'x', 'review')).toEqual({
      kind: 'refused',
      refusal: { kind: 'run' },
    });
    expect(fake.sent).toEqual([]);
  });
});

/** Whether a draft says its comment is on its way, as the window reads it. */
function onWay(row: DraftRow | undefined): boolean {
  return (
    row !== undefined &&
    (row.sent !== null || row.sending === 'waiting' || row.sending === 'sending')
  );
}

test('the drafts say a comment is on its way, then that it isn’t, before every answer but a refusal given at once', async () => {
  const pending = {
    kind: 'read',
    review: { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 1 } },
  } as PendingReviewRead;
  const onPull: DraftPlaceRow = { kind: 'conversation' };
  /** The answer to sending `place`, and what the drafts said of it from the moment it was sent. */
  async function said(answers: Answer[], place: DraftPlaceRow, view = info(), read = pending) {
    const { made, published } = writer(poller(answers, read), view);
    const from = published.length;
    const outcome = await made.send('t1', place, 'Kept.', 'review');
    const shown = published
      .slice(from)
      .map((each) =>
        onWay(each.drafts.find((row) => JSON.stringify(row.place) === JSON.stringify(place))),
      );
    return { outcome, shown };
  }
  const answered: { outcome: SendOutcome; shown: boolean[] }[] = [
    await said([{ review: 'PRR_1', comment: 'C_1' }], onLine(), info(), {
      kind: 'read',
      review: undefined,
    }),
    await said([{ refusal: 'notInDiff' }], onLine()),
    await said([{ refusal: 'paused', until: 1234 }], onLine()),
    await said([], onLine(OLDER)),
    await said([new Error('No network.')], onLine()),
    await said(['IC_1'], onPull),
    await said([{ refusal: 'paused', until: 1234 }], onPull),
  ];
  expect(answered.map(({ outcome }) => outcome.kind)).toEqual([
    'sent',
    'refused',
    'refused',
    'refused',
    'refused',
    'sent',
    'refused',
  ]);
  for (const { outcome, shown } of answered) {
    expect(outcome.kind === 'refused' && refusedAtOnce(outcome.refusal)).toBe(false);
    expect(shown[0]).toBe(true);
    expect(shown.at(-1)).toBe(false);
  }
  const atOnce = [
    await said([], onLine(), info({ acting: { kind: 'anonymous' } })),
    await said([], onLine(), info({ run: [82, 83] })),
  ];
  // The same draft on its way already.
  const busy = writer(poller([new Promise<never>(() => {})], pending));
  void busy.made.send('t1', onLine(), 'Kept.', 'review');
  const before = busy.published.length;
  const again = busy.made.send('t1', onLine(), 'Kept.', 'now');
  expect(busy.published.length).toBe(before);
  atOnce.push({ outcome: await again, shown: [] });
  for (const { outcome, shown } of atOnce) {
    expect(outcome.kind === 'refused' && refusedAtOnce(outcome.refusal)).toBe(true);
    expect(shown).toEqual([]);
  }
});

/** A code block of the overview at `OLDER`, on `src/backoff.ts`'s lines 3 to 9, written from its line 5. */
const BLOCK: DraftHomeRow = {
  commit: OLDER,
  path: 'src/backoff.ts',
  block: { start: 3, end: 9 },
  at: { side: 'new', from: 5, to: 5 },
  why: 'changed',
  head: HEAD,
};

describe('a draft written from a code block', () => {
  test('keeps the block as its home, whatever its place, after a restart', () => {
    const database = fresh();
    const before = writer(poller([]), info(), database);
    const onPull: DraftPlaceRow = { kind: 'conversation' };
    before.made.save('t1', 'rozed-bot', onLine(), 'On the line.', BLOCK);
    before.made.save('t1', 'rozed-bot', ON_FILE, 'On the file.', BLOCK);
    before.made.save('t1', 'rozed-bot', onPull, 'On the pull request.', BLOCK);
    before.made.save('t1', 'rozed-bot', onLine(OLDER), 'In the diff.', null);
    before.made.stop();
    const after = writer(poller([]), info(), database);
    expect(after.last()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ place: onLine(), home: BLOCK, restored: true }),
        expect.objectContaining({ place: ON_FILE, home: BLOCK, restored: true }),
        expect.objectContaining({ place: onPull, home: BLOCK, restored: true }),
        expect.objectContaining({ place: onLine(OLDER), home: null, restored: true }),
      ]),
    );
    expect(after.last()).toHaveLength(4);
    // Saved with no home given, it keeps the one it has; moved to the diff, it has none.
    after.made.save('t1', 'rozed-bot', onLine(), 'On the line, still.');
    expect(after.drafts.get('rozed-bot', PULL, onLine())).toMatchObject({ home: BLOCK });
    after.made.save('t1', 'rozed-bot', onLine(), 'On the line, still.', null);
    expect(after.drafts.get('rozed-bot', PULL, onLine())).toMatchObject({ home: null });
  });
});

/** A second from now, as GitHub says when something was made. */
function aMomentOn(): string {
  return new Date(Date.now() + 1_000).toISOString();
}

/** An error whose answer was lost: the write may have posted. */
function lost(): GithubError {
  return new GithubError({ kind: 'network', failure: 'lost', message: 'reset' });
}

/** A reply in the thread `node` makes for src/backoff.ts. */
const REPLY: DraftPlaceRow = { kind: 'reply', thread: 'T_src/backoff.ts' };

/** A poller that has read no threads, so a reply is sent on GitHub's word that it may be. */
function replying(answers: Answer[]) {
  const fake = poller(answers);
  const none: PendingReviewRead = { kind: 'read', review: undefined };
  Reflect.set(fake.poller, 'cachedRead', (_pull: PullRef, kind: { name: string }) =>
    kind.name === 'PendingReview' ? { value: none, fetchedAt: 0 } : undefined,
  );
  return fake;
}

/** The thread with the comment `body`, as GitHub holds it once it's submitted, not pending. */
function submitted(body: string) {
  const thread = node('src/backoff.ts', body);
  for (const comment of thread.comments.nodes ?? []) {
    if (comment) comment.state = 'SUBMITTED';
  }
  return thread;
}

/** What names two sends, as the window names them. */
const [FIRST, SECOND] = [
  'c3b6a1de-52a5-4d0b-8a53-0f6a4b0f1a01',
  '0d5f7c1b-9f0e-4c55-b2d6-6a3c1f7e2b02',
] as const;

/** The thread that comment `id`, `body`, on src/backoff.ts's new line 5, started. */
function startedBy(id: string, body: string): ReviewThread {
  const thread = node('src/backoff.ts', body);
  const [first] = thread.comments.nodes ?? [];
  if (first) first.id = id;
  return { ...thread, id: `T_${id}` };
}

/** Each comment in `nodes`, threads just read, by its ID, with the send `made` says made it. */
function sendsOf(made: Writer, ...nodes: ReviewThread[]): [string, string | undefined][] {
  const rows = made.named('rozed-bot', PULL, threadRowsOf({ nodes, missing: 0 }));
  return rows.flatMap(({ comments }) =>
    comments.map(({ id, sent }): [string, string | undefined] => [id, sent]),
  );
}

describe('the send that made a comment', () => {
  test('is named on its draft from the press, and on the threads once GitHub said what it made', async () => {
    const answer = Promise.withResolvers<Sent>();
    const fake = poller([answer.promise]);
    const { made, last } = writer(fake);
    const sent = made.send('t1', onLine(), 'Same.', 'review', { send: FIRST });
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    expect(last()).toMatchObject([{ sending: 'sending', send: FIRST }]);
    // GitHub's clock isn't known, so one alike on the line may be from before it.
    expect(sendsOf(made, startedBy('C_1', 'Same.'))).toEqual([['C_1', undefined]]);
    expect(made.taken()).toEqual([]);
    answer.resolve({ review: 'PRR_1', comment: 'C_1' });
    await sent;
    const both = [startedBy('C_0', 'Same.'), startedBy('C_1', 'Same.')];
    expect(sendsOf(made, ...both)).toEqual([
      ['C_0', undefined],
      ['C_1', FIRST],
    ]);
    expect(made.taken()).toEqual([FIRST]);
    expect(last()).toEqual([]);
  });

  test('is named by the threads that hold its comment before GitHub’s answer comes, which has the last word', async () => {
    const answer = Promise.withResolvers<Sent>();
    const fake = poller([answer.promise]);
    fake.threads.ahead = 0;
    const { made, found } = writer(fake);
    const sent = made.send('t1', onLine(), 'Same.', 'review', { send: FIRST });
    // What was read already may hold it, now its time can be told.
    await vi.waitFor(() => expect(found).toHaveLength(1));
    const one = startedBy('C_1', 'Same.');
    expect(sendsOf(made, startedBy('C_9', 'Another.'), one)).toEqual([
      ['C_9', undefined],
      ['C_1', FIRST],
    ]);
    // GitHub hasn't said, so nothing says your pending review counts it.
    expect(made.taken()).toEqual([]);
    answer.resolve({ review: 'PRR_1', comment: 'C_2' });
    await sent;
    expect(sendsOf(made, one, startedBy('C_2', 'Same.'))).toEqual([
      ['C_1', undefined],
      ['C_2', FIRST],
    ]);
    expect(made.taken()).toEqual([FIRST]);
    // Whoever read them before is told to look again.
    expect(found).toHaveLength(2);
  });

  test('of two alike on one line is on neither, whichever is read, until an answer tells them apart', async () => {
    vi.useFakeTimers();
    const answer = Promise.withResolvers<Sent>();
    const fake = poller([lost(), answer.promise]);
    fake.threads.ahead = 0;
    const { made, last } = writer(fake);
    await made.send('t1', onLine(), 'Same.', 'review', { send: FIRST });
    const second = { ...onLine(), nth: 1 };
    const sent = made.send('t1', second, 'Same.', 'review', { send: SECOND });
    await vi.advanceTimersByTimeAsync(0);
    const [one, two] = [startedBy('C_1', 'Same.'), startedBy('C_2', 'Same.')];
    expect(sendsOf(made, one)).toEqual([['C_1', undefined]]);
    expect(sendsOf(made, one, two)).toEqual([
      ['C_1', undefined],
      ['C_2', undefined],
    ]);
    // Nor does Lo's own look settle the one whose answer was lost by what may be the other's.
    fake.threads.now = { nodes: [one], missing: 0 };
    await vi.advanceTimersByTimeAsync(10_000);
    const stands = new Map(last().map(({ send, sending }) => [send, sending]));
    expect([stands.get(FIRST), stands.get(SECOND)]).toEqual(['checking', 'sending']);
    answer.resolve({ comment: 'C_1' });
    await sent;
    expect(sendsOf(made, one, two)).toEqual([
      ['C_1', SECOND],
      ['C_2', FIRST],
    ]);
  });

  test('stays its comment’s though the repository is renamed while it’s on its way', async () => {
    const answer = Promise.withResolvers<Sent>();
    const { made } = writer(poller([answer.promise]));
    const sent = made.send('t1', onLine(), 'Same.', 'review', { send: FIRST });
    answer.resolve({ review: 'PRR_1', comment: 'C_1' });
    await sent;
    const rows = threadRowsOf({ nodes: [startedBy('C_1', 'Same.')], missing: 0 });
    const [row] = made.named('rozed-bot', new PullRef('rozed-dev', 'renamed', 94), rows);
    expect(row?.comments[0]?.sent).toBe(FIRST);
  });

  test('tells two alike, sent one after the other from one line, apart', async () => {
    const { made } = writer(poller([{ review: 'PRR_1', comment: 'C_1' }, { comment: 'C_2' }]));
    const second = { ...onLine(), nth: 1 };
    await Promise.all([
      made.send('t1', onLine(), 'Same.', 'review', { send: FIRST }),
      made.send('t1', second, 'Same.', 'review', { send: SECOND }),
    ]);
    // In whatever order the threads hold them.
    const both = [startedBy('C_2', 'Same.'), startedBy('C_1', 'Same.')];
    expect(sendsOf(made, ...both)).toEqual([
      ['C_2', SECOND],
      ['C_1', FIRST],
    ]);
    expect(made.taken()).toEqual([FIRST, SECOND]);
  });

  test('is named on none once it’s refused, nor on its draft', async () => {
    const { made, last } = writer(poller([{ refusal: 'paused', until: 1234 }]));
    await made.send('t1', onLine(), 'Same.', 'review', { send: FIRST });
    expect(last()).toHaveLength(1);
    expect(last()[0]).not.toHaveProperty('send');
    expect(sendsOf(made, startedBy('C_1', 'Same.'))).toEqual([['C_1', undefined]]);
    expect(made.taken()).toEqual([]);
  });

  test('is named, its answer lost, by the first threads that hold what it made', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    fake.threads.ahead = 0;
    const { made, last, found } = writer(fake);
    await made.send('t1', onLine(), 'Lost?', 'review', { send: FIRST });
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject([{ sending: 'checking', send: FIRST }]);
    expect(sendsOf(made, startedBy('C_9', 'Another.'))).toEqual([['C_9', undefined]]);
    const mine = startedBy('C_1', 'Lost?');
    expect(sendsOf(made, mine)).toEqual([['C_1', FIRST]]);
    // Lo's own look then settles its draft: your pending review counts it from there, as whoever
    // read that is told.
    expect(made.taken()).toEqual([]);
    found.length = 0;
    fake.threads.now = { nodes: [mine], missing: 0 };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(last()).toEqual([]);
    expect(made.taken()).toEqual([FIRST]);
    expect(found).toEqual([`rozed-bot ${PULL.key}`]);
    expect(sendsOf(made, mine)).toEqual([['C_1', FIRST]]);
    expect(fake.sent).toHaveLength(1);
  });

  test('is named by Lo’s look where the threads held its comment before Lo could tell', async () => {
    vi.useFakeTimers();
    // GitHub's clock isn't known, so nothing says one alike was made since.
    const fake = poller([lost()]);
    const { made, last, found } = writer(fake);
    await made.send('t1', onLine(), 'Lost?', 'review', { send: FIRST });
    await vi.advanceTimersByTimeAsync(0);
    const mine = startedBy('C_1', 'Lost?');
    expect(sendsOf(made, mine)).toEqual([['C_1', undefined]]);
    fake.threads.now = { nodes: [mine], missing: 0 };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(last()).toEqual([]);
    // Whoever read them is told to look again.
    expect(found).toEqual([`rozed-bot ${PULL.key}`]);
    expect(sendsOf(made, mine)).toEqual([['C_1', FIRST]]);
  });

  test('has a name from Lo where it was sent before Lo started', async () => {
    vi.useFakeTimers();
    const database = fresh();
    const before = writer(poller([lost()]), info(), database);
    await before.made.send('t1', onLine(), 'Lost?', 'review', { send: FIRST });
    before.made.stop();
    const fake = poller([]);
    fake.threads.ahead = 0;
    const { made, last } = writer(fake, info(), database);
    await vi.advanceTimersByTimeAsync(0);
    const send = last()[0]?.send;
    expect(last()).toMatchObject([{ sending: 'checking', send: expect.any(String) }]);
    expect(sendsOf(made, startedBy('C_1', 'Lost?'))).toEqual([['C_1', send]]);
  });
});

/**
 * Sends a comment GitHub puts on a newer push, whose delete's answer is lost after 20 s. Lo's clock
 * is GitHub's.
 */
async function tookBack(database = fresh()) {
  vi.useFakeTimers();
  const { promise, resolve } = Promise.withResolvers<Sent>();
  const fake = poller([promise]);
  fake.threads.ahead = 0;
  const { made, last } = writer(fake, info(), database);
  const sending = made.send('t1', onLine(), 'Kept?', 'review');
  await vi.advanceTimersByTimeAsync(20_000);
  const landedOn = { head: OLDER, unsure: true };
  resolve({ review: 'PRR_1', thread: 'T_1', comment: 'C_1', landedOn });
  // Its thread may be on the newer push, which its card would say.
  expect(await sending).toEqual({ kind: 'lost', thread: 'T_1' });
  return { fake, made, last };
}

/**
 * What came of {@link tookBack}, once it's read whether it went, which is answered with `now`, and
 * with `refused` of the pull request.
 */
async function maybeGone(now: unknown, refused?: GithubError) {
  const { fake, made, last } = await tookBack();
  // A review submitted now is told of it, as of one it doesn't know.
  expect(await made.inTurn('t1', ({ made: known }) => Promise.resolve([...known]))).toEqual([]);
  // The threads as they were before the delete took it settle nothing.
  fake.threadsRead({ nodes: [node('src/backoff.ts', 'Kept?')], missing: 0 });
  await vi.advanceTimersByTimeAsync(29_000);
  expect(last()).toMatchObject([{ sending: 'checking', sent: 'Kept?', text: 'Kept?' }]);
  Object.assign(fake.one, { now });
  fake.asked.refused = refused;
  await vi.advanceTimersByTimeAsync(1_000);
  return { fake, made, last };
}

/** A comment as a read of it by its ID gets it. */
const THERE = {
  __typename: 'PullRequestReviewComment',
  body: 'Kept?',
  state: 'PENDING',
  viewerDidAuthor: true,
  viewerCannotUpdateReasons: [],
};
const NOT_FOUND = new GithubError({ kind: 'notFound', message: 'gone' });

/** Old line `number` of `src/backoff.ts`. */
function onOldLine(number = 5): ThreadPlaceRow {
  return { ...onLine(), lines: { start: null, end: { side: 'LEFT', number } } };
}

/** What GitHub answers to the first comment of a review: the comment, and not its thread. */
const MADE: Sent = { review: 'PRR_1', comment: 'C_src/backoff.ts' };
/** What it answers to one added to a review that's there. */
const ADDED: Sent = { ...MADE, thread: 'T_src/backoff.ts', commit: HEAD };

/** The threads as GitHub has them once the comment `Why?` is on old line 5. */
function onItsLine(): ReviewThreadList {
  return { nodes: [{ ...node('src/backoff.ts', 'Why?'), diffSide: 'LEFT' }], missing: 0 };
}

/**
 * A writer of `Why?` in view `t1`, which GitHub answers with `answer`, with `pending` as your
 * pending review. It `hears` that the base branch is on another commit, where a removed line is
 * `now`, and tells whether the comment's thread `says` it may be on another line.
 */
function asBaseChanges(
  now: ThreadPlaceRow | 'gone' | undefined,
  answer: Answer = MADE,
  pending?: ReviewReply,
) {
  vi.useFakeTimers();
  const view = info({ base: STARTS[0] });
  const asked: unknown[] = [];
  const fake = poller([answer], { kind: 'read', review: pending });
  const { made, found, last } = writer(fake, view, fresh(), {
    oldSide: () => undefined,
    asWritten: () => ({ at: null, base: STARTS[0] }),
    same: () => Promise.resolve(true),
    renumbered(_id, from, old, to) {
      asked.push([from, old, to]);
      return Promise.resolve(now);
    },
  });
  return {
    fake,
    last,
    asked,
    send: (how: 'review' | 'now' = 'review', place = onOldLine()) =>
      made.send('t1', place, 'Why?', how),
    hears: async (base: string = STARTS[1]) => {
      found.length = 0;
      Object.assign(view, { base });
      made.follow('t1');
      await vi.advanceTimersByTimeAsync(0);
      return found;
    },
    says: () => {
      const [row] = made.named('rozed-bot', PULL, threadRowsOf(onItsLine()));
      return row?.baseMoved === true;
    },
  };
}

/**
 * Whether the thread of a comment sent at `place` says it may be on another line, once Lo hears
 * `after` it went that the base branch is on `base`, where its line is `now`.
 */
async function saysMoved(
  now: ThreadPlaceRow | 'gone' | undefined,
  { base = STARTS[1], after = 5_000, place = onOldLine() } = {},
) {
  const { asked, send, hears, says } = asBaseChanges(now);
  expect(await send('review', place)).toMatchObject({ kind: 'sent' });
  await vi.advanceTimersByTimeAsync(after);
  // The views of it are told again, so its card says so.
  const told = await hears(base);
  const moved = says();
  expect(told).toEqual(moved ? ['rozed-bot rozed-dev/e2e#94'] : []);
  return { moved, asked };
}

describe('a comment on a removed line, sent as the base branch changes', () => {
  test('says it may be on another line where it isn’t the same one there, or Lo can’t tell', async () => {
    const other = await saysMoved(onOldLine(7));
    expect(other.moved).toBe(true);
    expect(other.asked).toEqual([
      [onOldLine(), { at: null, base: STARTS[0] }, { at: null, base: STARTS[1] }],
    ]);
    expect((await saysMoved('gone')).moved).toBe(true);
    expect((await saysMoved(undefined)).moved).toBe(true);
  });

  test('says nothing where it’s the same line, the base didn’t change, or did long after, nor for one on the new side', async () => {
    expect((await saysMoved(onOldLine())).moved).toBe(false);
    expect((await saysMoved('gone', { base: STARTS[0] })).asked).toEqual([]);
    expect((await saysMoved('gone', { after: 61_000 })).asked).toEqual([]);
    expect((await saysMoved('gone', { place: onLine() })).asked).toEqual([]);
  });

  test.each([
    ['that starts your pending review', 'review', undefined, MADE],
    ['into your pending review', 'review', STARTED, ADDED],
    ['posted at once', 'now', undefined, MADE],
    ['meant to post at once, into your pending review', 'now', STARTED, ADDED],
  ] as const)('says so for one %s', async (_, how, pending, answer) => {
    const { send, hears, says } = asBaseChanges('gone', answer, pending);
    expect(await send(how)).toMatchObject({ kind: 'sent', pending: how === 'review' || !!pending });
    expect(says()).toBe(false);
    await hears();
    expect(says()).toBe(true);
  });

  test('says so where Lo heard of the change before GitHub’s answer', async () => {
    const answered = Promise.withResolvers<Sent>();
    const { send, hears, says } = asBaseChanges('gone', answered.promise);
    const sending = send();
    await vi.advanceTimersByTimeAsync(0);
    await hears();
    answered.resolve(MADE);
    expect(await sending).toMatchObject({ kind: 'sent' });
    expect(says()).toBe(true);
  });

  test('says so once it’s found, where its answer was lost', async () => {
    const { fake, last, send, hears, says } = asBaseChanges('gone', lost());
    expect(await send()).toEqual({ kind: 'lost' });
    await hears();
    fake.threads.now = onItsLine();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(last()).toEqual([]);
    expect(says()).toBe(true);
  });

  test('says nothing where GitHub’s answer names no comment: nothing tells which one it made', async () => {
    const { send, hears, says } = asBaseChanges('gone', { review: 'PRR_1' });
    expect(await send()).toMatchObject({ kind: 'sent' });
    await hears();
    expect(says()).toBe(false);
  });
});

/** What the database throws on a full disk. */
function full(): never {
  throw new Error('database or disk is full');
}

/** Has `database` save nothing, as on a full disk, until what this returns is called. */
function filled(database: ReturnType<typeof fresh>): () => void {
  const spies = [
    vi.spyOn(database, 'transaction').mockImplementation(full),
    vi.spyOn(database, 'prepare').mockImplementation(full),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

describe('GitHub’s answer, as nothing can be saved here any more', () => {
  const onPull: DraftPlaceRow = { kind: 'conversation' };

  test.each([
    ['on lines', onLine(), { comment: 'C_1' }],
    ['on the pull request', onPull, 'IC_1'],
  ] as const)('that it took a comment %s has it sent', async (_, place, answer) => {
    vi.useFakeTimers();
    const answered = Promise.withResolvers<Sent>();
    const fake = poller([answered.promise]);
    const { made, last, logs, database } = writer(fake);
    const sending = made.send('t1', place, 'Posted.', 'now');
    await vi.advanceTimersByTimeAsync(0);
    expect([...fake.sent, ...fake.posted]).toHaveLength(1);
    const freed = filled(database);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the poller answers either.
    answered.resolve(answer as Sent);

    expect(await sending).toMatchObject({ kind: 'sent' });
    // Its draft isn't offered again, as if it hadn't gone.
    expect(last()).toEqual([]);
    expect(logs).toEqual(['keeping how a comment went: database or disk is full']);
    freed();
    made.stop();
    // A Lo started again has it marked sent, so it can't be sent again before Lo has looked.
    const again = writer(poller([]), info(), database);
    expect(again.last()).toMatchObject([{ sending: 'checking', sent: 'Posted.' }]);
    again.made.stop();
  });

  test('that it refused one has it back in its box', async () => {
    const answered = Promise.withResolvers<ReviewWriteRefusal>();
    const fake = poller([answered.promise]);
    const { made, last, database } = writer(fake);
    const sending = made.send('t1', onLine(), 'Refused.', 'review');
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1));
    filled(database);
    answered.resolve({ refusal: 'notInDiff' });

    expect(await sending).toMatchObject({ kind: 'refused' });
    expect(last()).toMatchObject([{ text: 'Refused.', sending: null, sent: null }]);
  });
});

/** Sends a comment whose answer is lost only 12 s later, as on a network that stalls. */
async function lostLate() {
  vi.useFakeTimers();
  const answer = Promise.withResolvers<Sent>();
  const fake = poller([answer.promise, lost()]);
  const wrote = writer(fake);
  const sending = wrote.made.send('t1', onLine(), 'Lost?', 'review');
  await vi.advanceTimersByTimeAsync(12_000);
  answer.reject(lost());
  expect(await sending).toEqual({ kind: 'lost' });
  // It's looked for at once, though GitHub may have had it only just now, and not show it yet.
  await vi.advanceTimersByTimeAsync(0);
  expect(fake.readAt).toHaveLength(1);
  expect(wrote.last()).toMatchObject([{ sending: 'checking', sent: 'Lost?' }]);
  return { fake, ...wrote };
}

describe('an answer lost long after its comment was sent', () => {
  test('has the comment posted once a later read has it, though the first didn’t', async () => {
    const { fake, last } = await lostLate();
    fake.threads.now = { nodes: [node('src/backoff.ts', 'Lost?')], missing: 0 };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(last()).toEqual([]);
    expect(fake.sent).toHaveLength(1);
  });

  test('has it said not to have posted only by a read 30 s after that', async () => {
    const { made, last, logs } = await lostLate();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(await made.send('t1', onLine(), 'Lost?', 'review')).toEqual({
      kind: 'refused',
      refusal: { kind: 'busy' },
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(last()).toMatchObject([{ sending: 'notPosted', sent: null, text: 'Lost?' }]);
    // What was said of it, which no window says.
    expect(logs).toEqual([expect.stringMatching(/^sending a comment, which may have gone: ./)]);
    // Sent again, and lost again, it waits as long again.
    expect(await made.send('t1', onLine(), 'Lost?', 'review')).toEqual({ kind: 'lost' });
    await vi.advanceTimersByTimeAsync(29_000);
    expect(last()).toMatchObject([{ sending: 'checking' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(last()).toMatchObject([{ sending: 'notPosted' }]);
  });
});

test.each([
  ['forward', 3_600_000],
  ['back', -3_600_000],
])(
  'a clock set %s while Lo looks makes it neither believe a read too soon nor wait for longer',
  async (_, by) => {
    vi.useFakeTimers();
    const answer = Promise.withResolvers<Sent>();
    const fake = poller([answer.promise]);
    const { made, last } = writer(fake);
    const sending = made.send('t1', onLine(), 'Lost?', 'review');
    await vi.advanceTimersByTimeAsync(5_000);
    vi.setSystemTime(Date.now() + by);
    answer.reject(lost());
    expect(await sending).toEqual({ kind: 'lost' });
    await vi.advanceTimersByTimeAsync(29_000);
    expect(fake.readAt.length).toBeGreaterThan(0);
    expect(last()).toMatchObject([{ sending: 'checking' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(last()).toMatchObject([{ sending: 'notPosted' }]);
  },
);

describe('an account removed, and signed in again', () => {
  test('writes where a comment was looked for as it went', async () => {
    vi.useFakeTimers();
    const fake = poller([lost(), { review: 'PRR_1', comment: 'C_1' }]);
    const { made, last } = writer(fake);
    expect(await made.send('t1', onLine(), 'Lost?', 'review')).toEqual({ kind: 'lost' });
    made.forget('Rozed-Bot');
    made.save('t1', 'rozed-bot', onLine(), 'Again.');
    expect(last()).toMatchObject([{ text: 'Again.', sending: null }]);
    expect(await made.send('t1', onLine(), 'Again.', 'review')).toMatchObject({ kind: 'sent' });
  });

  test('writes where a comment was still on its way once its answer is lost, and not before', async () => {
    vi.useFakeTimers();
    const answer = Promise.withResolvers<Sent>();
    const fake = poller([answer.promise, { review: 'PRR_1', comment: 'C_1' }]);
    const { made } = writer(fake);
    const sending = made.send('t1', onLine(), 'Lost?', 'review');
    await vi.advanceTimersByTimeAsync(0);
    made.forget('Rozed-Bot');
    const again = () => made.send('t1', onLine(), 'Again.', 'review');
    expect(await again()).toEqual({ kind: 'refused', refusal: { kind: 'busy' } });
    answer.reject(lost());
    expect(await sending).toEqual({ kind: 'lost' });
    expect(await again()).toMatchObject({ kind: 'sent' });
  });
});

test('a comment a read shows didn’t post is back in its box though nothing can be saved here', async () => {
  const { last, database } = await lostLate();
  filled(database);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(last()).toMatchObject([{ sending: 'notPosted', sent: null, text: 'Lost?' }]);
});

/** A comment whose answer was lost with GitHub out of reach, looked for as `how` until given up. */
async function untold(how: 'once' | 'again' | 'after a restart') {
  vi.useFakeTimers();
  const fake = poller([lost()]);
  fake.threads.ahead = 0;
  const sentAt = Date.now();
  let now = writer(fake);
  await now.made.send('t1', onLine(), 'Lost?', 'review');
  await vi.advanceTimersByTimeAsync(1_000);
  fake.threads.now = new GithubError({ kind: 'network', failure: 'offline', message: 'down' });
  if (how === 'after a restart') {
    now.made.stop();
    now = writer(fake, info(), now.database);
  }
  await vi.advanceTimersByTimeAsync(70_000);
  if (how === 'again') {
    now.made.check('t1', onLine());
    await vi.advanceTimersByTimeAsync(70_000);
  }
  const there = { nodes: [node('src/backoff.ts', 'Lost?')], missing: 0 };
  return { ...now, fake, sentAt, there };
}
const UNTOLD = [{ sending: 'unknown', sent: 'Lost?' }];

/** Has the draft of such a comment, discarded, come back with `text`, as "Undo" does. */
function comesBack(made: Writer, text = 'Lost?'): void {
  made.save('t1', 'rozed-bot', onLine(), text, null, undefined, { lost: 'review' });
}

describe('a lost answer', () => {
  test('is looked for with a read made the wait after it was sent, which finds what came late', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    const { made, last } = writer(fake);
    const sentAt = Date.now();
    expect(await made.send('t1', onLine(), 'Lost?', 'review')).toEqual({ kind: 'lost' });
    expect(last()).toMatchObject([{ sending: 'checking', sent: 'Lost?' }]);
    // GitHub stores it a while after; nothing is read before the wait.
    await vi.advanceTimersByTimeAsync(5_000);
    fake.threads.now = { nodes: [node('src/backoff.ts', 'Lost?\n')], missing: 0 };
    await vi.advanceTimersByTimeAsync(4_000);
    expect(fake.readAt).toEqual([]);
    expect(last()).toMatchObject([{ sending: 'checking' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fake.readAt).toEqual([sentAt + 10_000]);
    expect(last()).toEqual([]);
    expect(fake.sent).toHaveLength(1);
  });

  test('found, its comment is one Lo added, as every comment it sent is, for a review submitted after', async () => {
    vi.useFakeTimers();
    const fake = poller([{ review: 'PRR_1', comment: 'C_1' }, lost()]);
    const { made } = writer(fake);
    const added = () => made.inTurn('t1', (turn) => Promise.resolve([...turn.made]));
    expect(await added()).toEqual([]);
    await made.send('t1', onLine(), 'One.', 'review', { send: SEND });
    const one = ['C_1', sentId(SEND)];
    expect(await added()).toEqual([one]);
    fake.review.now = { id: 'PRR_1', commit: { oid: HEAD }, comments: { totalCount: 1 } };
    const other = SEND.replace(/1$/, '2');
    await made.send('t1', ON_FILE, 'Lost?', 'review', { send: other });
    expect(await added()).toEqual([one]);
    fake.threads.now = { nodes: [node('docs/usage.md', 'Lost?', true)], missing: 0 };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await added()).toEqual([one, ['C_docs/usage.md', sentId(other)]]);
  });

  test('is found in the first read that shows it, whatever the wait, and never in another’s comment', async () => {
    vi.useFakeTimers();
    const fake = poller([{ comment: 'C_first' }, lost()]);
    fake.threads.ahead = 0;
    const { made, last } = writer(fake);
    await vi.advanceTimersByTimeAsync(0);
    await made.send('t1', onLine(), 'Same.', 'review');
    expect(await made.send('t1', onLine(), 'Same.', 'review')).toEqual({ kind: 'lost' });
    // The one before it, alike, isn't it.
    const first = node('src/backoff.ts', 'Same.');
    const [comment] = first.comments.nodes ?? [];
    if (comment) comment.id = 'C_first';
    fake.threadsRead({ nodes: [first], missing: 0 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(last()).toMatchObject([{ sending: 'checking' }]);
    fake.threadsRead({ nodes: [first, node('src/backoff.ts', 'Same.')], missing: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toEqual([]);
    // It's looked for no more.
    fake.readAt.length = 0;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.readAt).toEqual([]);
  });

  test('says it didn’t post when it isn’t there; offline, keeps checking; refused, says Lo can’t tell', async () => {
    vi.useFakeTimers();
    const missing = poller([lost()]);
    const notThere = writer(missing);
    await notThere.made.send('t1', onLine(), 'Lost?', 'review');
    missing.threads.now = { nodes: [node('src/backoff.ts', 'Something else')], missing: 0 };
    await vi.advanceTimersByTimeAsync(30_000);
    expect(notThere.last()).toMatchObject([{ sending: 'notPosted', sent: null, text: 'Lost?' }]);
    // Offline, the read can't be made: it's still being checked, and Lo looks again in a while.
    const away = poller([lost()]);
    const offline = writer(away);
    await offline.made.send('t1', onLine(), 'Lost?', 'review');
    away.threads.now = new GithubError({ kind: 'network', failure: 'offline', message: 'down' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(away.readAt).toHaveLength(1);
    expect(offline.last()).toMatchObject([{ sending: 'checking', sent: 'Lost?' }]);
    away.threads.now = { nodes: [node('src/backoff.ts', 'Lost?')], missing: 0 };
    await vi.advanceTimersByTimeAsync(30_000);
    expect(away.readAt).toHaveLength(2);
    expect(offline.last()).toEqual([]);
    // Refused, as when the pull request can't be read, Lo can't tell, and says so.
    const refusing = poller([lost()]);
    const unknown = writer(refusing);
    await unknown.made.send('t1', onLine(), 'Lost?', 'review');
    refusing.threads.now = new GithubError({ kind: 'notFound', message: 'gone' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(unknown.last()).toMatchObject([{ sending: 'unknown', sent: 'Lost?' }]);
    // Nothing was sent again, and nothing is until a look finds it didn't post.
    expect(await unknown.made.send('t1', onLine(), 'Lost?', 'review')).toEqual({
      kind: 'refused',
      refusal: { kind: 'unconfirmed' },
    });
    expect([...missing.sent, ...away.sent, ...refusing.sent]).toHaveLength(3);
  });

  test('isn’t looked for while its comment is still on its way, though it’s asked', async () => {
    vi.useFakeTimers();
    const answer = Promise.withResolvers<Sent>();
    const fake = poller([answer.promise]);
    fake.threads.now = { nodes: [], missing: 0 };
    const { made, last } = writer(fake);
    const sent = made.send('t1', onLine(), 'Lost?', 'review');
    await vi.advanceTimersByTimeAsync(0);
    // A look now would find nothing, and offer to send it again.
    made.check('t1', onLine());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(last()).toMatchObject([{ sending: 'sending', sent: 'Lost?' }]);
    expect(fake.readAt).toEqual([]);
    answer.resolve({ comment: 'C_1' });
    await sent;
    expect(last()).toEqual([]);
    expect(fake.sent).toHaveLength(1);
  });

  test('is looked for once at a time, however often it’s asked', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    fake.threads.now = { nodes: [], missing: 0 };
    const { made } = writer(fake);
    await made.send('t1', onLine(), 'Lost?', 'review');
    made.check('t1', onLine());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.readAt).toHaveLength(1);
  });

  test('looks again when asked, for one it couldn’t tell of: found, the draft goes; not there, it can be sent again', async () => {
    vi.useFakeTimers();
    const lostOnce = async (now: ReviewThreadList | Error) => {
      const fake = poller([lost()]);
      const made = writer(fake);
      await made.made.send('t1', onLine(), 'Lost?', 'review');
      fake.threads.now = new GithubError({ kind: 'notFound', message: 'gone' });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(made.last()).toMatchObject([{ sending: 'unknown', sent: 'Lost?' }]);
      fake.threads.now = now;
      made.made.check('t1', onLine());
      expect(made.last()).toMatchObject([{ sending: 'checking' }]);
      await vi.advanceTimersByTimeAsync(1_000);
      return { fake, ...made };
    };
    // It's there: it posted, and the draft goes.
    const there = await lostOnce({ nodes: [node('src/backoff.ts', 'Lost?')], missing: 0 });
    expect(there.last()).toEqual([]);
    expect(there.fake.sent).toHaveLength(1);
    // It isn't: now it's known, and sending it again posts it once.
    const absent = await lostOnce({ nodes: [node('src/backoff.ts', 'Other')], missing: 0 });
    // The wait still counts from when its answer was lost.
    await vi.advanceTimersByTimeAsync(18_000);
    expect(absent.last()).toMatchObject([{ sending: 'checking' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(absent.last()).toMatchObject([{ sending: 'notPosted', sent: null, text: 'Lost?' }]);
    expect(absent.fake.sent).toHaveLength(1);
    // A look for a draft that isn't in doubt does nothing.
    absent.made.check('t1', onLine());
    expect(absent.last()).toMatchObject([{ sending: 'notPosted' }]);
  });

  test('nobody could tell of is settled by the first threads read since that hold it', async () => {
    const { fake, last, there } = await untold('once');
    expect(last()).toMatchObject(UNTOLD);
    fake.threadsRead({ nodes: [], missing: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject(UNTOLD);
    fake.threadsRead(there);
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toEqual([]);
    expect(fake.sent).toHaveLength(1);
  });

  test('found though words were added to it since leaves those a draft that was never pressed', async () => {
    const { made, fake, last, there } = await untold('once');
    const text = 'Lost? And found.';
    const pressed = 'review';
    made.save('t1', 'rozed-bot', onLine(), text, undefined, undefined, { pressed });
    expect(last()).toMatchObject([{ sending: 'unknown', text, pressed }]);
    fake.threadsRead(there);
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject([{ sending: null, sent: null, text }]);
    expect(last()[0]).not.toHaveProperty('pressed');
  });

  describe('nobody could tell of, discarded', () => {
    test('is looked for again once it’s back, as it was', async () => {
      const { made, fake, last, there } = await untold('once');
      made.discard('t1', 'rozed-bot', onLine());
      expect(last()).toEqual([]);
      comesBack(made, 'Lost? Now.');
      const stands = [{ ...UNTOLD[0], text: 'Lost? Now.', pressed: 'review' }];
      expect(last()).toMatchObject(stands);
      // The threads kept may be from before it, and GitHub can't be read yet.
      await vi.advanceTimersByTimeAsync(20_000);
      expect(last()).toMatchObject(stands);
      fake.threads.now = there;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(last()).toMatchObject([{ text: 'Lost? Now.', sending: null, sent: null }]);
      expect(last()[0]).not.toHaveProperty('pressed');
      expect(fake.sent).toHaveLength(1);
    });

    test('and back, is one that wasn’t sent once a read says so', async () => {
      const { made, fake, last } = await untold('once');
      made.discard('t1', 'rozed-bot', onLine());
      comesBack(made);
      fake.threads.now = { nodes: [], missing: 0 };
      await vi.advanceTimersByTimeAsync(60_000);
      expect(last()).toMatchObject([{ sending: 'notPosted', sent: null, pressed: 'review' }]);
    });

    test('and back, isn’t said not to have been sent where Lo looks for it no more', async () => {
      const found = await untold('once');
      found.fake.threadsRead(found.there);
      await vi.advanceTimersByTimeAsync(0);
      const other = await untold('once');
      other.made.save('t1', 'rozed-bot', ON_FILE, 'Another.');
      const removed = await untold('once');
      for (const { made } of [found, other, removed]) made.discard('t1', 'rozed-bot', onLine());
      other.made.discard('t1', 'rozed-bot', ON_FILE);
      removed.made.forget('Rozed-Bot');
      for (const { made, last } of [found, other, removed]) {
        comesBack(made);
        expect(last()).toMatchObject([{ text: 'Lost?', sending: null, sent: null }]);
        expect(last()[0]).not.toHaveProperty('pressed');
      }
    });

    test('is looked for nowhere else, nor where another was sent since', async () => {
      const { made, drafts, last } = await untold('once');
      made.discard('t1', 'rozed-bot', onLine());
      made.save('t1', 'rozed-bot', ON_FILE, 'Lost?', null, undefined, { lost: 'review' });
      expect(last()).toMatchObject([{ place: ON_FILE, sending: null, sent: null }]);
      made.save('t1', 'rozed-bot', onLine(), 'New.');
      drafts.markSent('rozed-bot', PULL, onLine(), 'New.');
      comesBack(made, 'New. Lost?');
      expect(drafts.get('rozed-bot', PULL, onLine())).toMatchObject({ sent: 'New.' });
    });
  });

  test.each(['again', 'after a restart'] as const)(
    'nobody could tell of when asked %s is settled so too, but not by threads kept from before',
    async (how) => {
      const { made, fake, last, sentAt, there } = await untold(how);
      // They may be older than what GitHub has: named by them, it's looked for still.
      fake.threadsKept(there, sentAt);
      made.named('rozed-bot', PULL, threadRowsOf(there));
      await vi.advanceTimersByTimeAsync(0);
      expect(last()).toMatchObject(UNTOLD);
      // Nor do those read since that don't hold it, though it was named.
      fake.threadsRead({ nodes: [], missing: 0 });
      await vi.advanceTimersByTimeAsync(0);
      expect(last()).toMatchObject(UNTOLD);
      fake.threadsKept(there, sentAt);
      // Read again just as they were, they're GitHub's now.
      fake.threadsRead(there);
      await vi.advanceTimersByTimeAsync(0);
      expect(last()).toEqual([]);
      expect(fake.sent).toHaveLength(1);
    },
  );

  test('to the delete of one GitHub put on a newer push keeps its draft until a read says it’s there', async () => {
    const kept = await maybeGone(THERE);
    expect(kept.last()).toEqual([]);
    const gone = await maybeGone(NOT_FOUND);
    expect(gone.last()).toMatchObject([{ sending: 'notPosted', sent: null, text: 'Kept?' }]);
    // Offline, it's looked at again in a while.
    const away = await maybeGone(
      new GithubError({ kind: 'network', failure: 'offline', message: 'down' }),
    );
    expect(away.last()).toMatchObject([{ sending: 'checking', sent: 'Kept?' }]);
    away.fake.one.now = NOT_FOUND;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(away.last()).toMatchObject([{ sending: 'notPosted', text: 'Kept?' }]);
  });

  test('to that delete, as Lo quits before it’s settled, keeps its draft until the next start reads it itself', async () => {
    for (const isThere of [false, true]) {
      const database = fresh();
      const before = await tookBack(database);
      before.made.stop();
      // The threads kept from before still have it.
      const kept = { nodes: [node('src/backoff.ts', 'Kept?')], missing: 0 };
      const keptAt = Date.now();
      await vi.advanceTimersByTimeAsync(2_000);
      const fake = poller([]);
      fake.threads.ahead = 0;
      const gate = Promise.withResolvers<ReviewThreadList>();
      fake.threads.now = gate.promise;
      const { made, last } = writer(fake, info(), database);
      made.named('rozed-bot', PULL, threadRowsOf(kept));
      fake.threadsKept(kept, keptAt);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(last()).toMatchObject([{ sending: 'checking', sent: 'Kept?', text: 'Kept?' }]);
      made.named('rozed-bot', PULL, threadRowsOf(kept));
      gate.resolve(isThere ? kept : { nodes: [], missing: 0 });
      await vi.advanceTimersByTimeAsync(0);
      expect(last()).toHaveLength(isThere ? 0 : 1);
      await vi.advanceTimersByTimeAsync(25_000);
      expect(last()).toMatchObject(isThere ? [] : [{ sending: 'notPosted', text: 'Kept?' }]);
      expect(last()).toHaveLength(isThere ? 0 : 1);
    }
  });

  test('to that delete, where GitHub didn’t say which comment it was, has it looked for by its text', async () => {
    vi.useFakeTimers();
    for (const [body, left] of [
      ['Kept?', []],
      ['Another', [{ sending: 'notPosted', sent: null, text: 'Kept?' }]],
    ] as const) {
      const fake = poller([{ review: 'PRR_1', landedOn: { head: OLDER, unsure: true } }]);
      const { made, last } = writer(fake);
      expect(await made.send('t1', onLine(), 'Kept?', 'review')).toEqual({ kind: 'lost' });
      expect(last()).toMatchObject([{ sending: 'checking', sent: 'Kept?' }]);
      fake.threads.now = { nodes: [node('src/backoff.ts', body)], missing: 0 };
      await vi.advanceTimersByTimeAsync(30_000);
      expect(last()).toMatchObject(left);
      expect(last()).toHaveLength(left.length);
    }
  });

  test('to that delete, which nobody could tell of, is settled by threads read once GitHub is done with it', async () => {
    const down = new GithubError({ kind: 'network', failure: 'offline', message: 'down' });
    const { fake, last } = await maybeGone(down);
    await vi.advanceTimersByTimeAsync(60_000);
    const unknown = [{ sending: 'unknown', sent: 'Kept?', text: 'Kept?' }];
    expect(last()).toMatchObject(unknown);
    const kept = { nodes: [{ ...startedBy('C_1', 'Kept?'), id: 'T_1' }], missing: 0 };
    fake.threadsKept(kept, Date.now() - 61_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject(unknown);
    fake.threadsRead(kept);
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toEqual([]);
  });

  test('to that delete, where the pull request can’t be seen either, isn’t taken for one that went', async () => {
    const { fake, made, last } = await maybeGone(NOT_FOUND, NOT_FOUND);
    expect(last()).toMatchObject([{ sending: 'unknown', sent: 'Kept?', text: 'Kept?' }]);
    // Asked to look again, once it can be: it's the same comment that's looked for, by its ID.
    fake.asked.refused = undefined;
    fake.one.now = THERE;
    made.check('t1', onLine());
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toEqual([]);
    expect(fake.sent).toHaveLength(1);
  });

  describe('found in your pending review', () => {
    test('says a REPLY sent to post at once joined it, as its answer would have, before its draft goes', async () => {
      vi.useFakeTimers();
      const fake = replying([lost()]);
      const { made, last, joined } = writer(fake);
      expect(await made.send('t1', REPLY, 'Lost?', 'now')).toEqual({ kind: 'lost' });
      // GitHub added it to the review, quietly, and the read finds it pending.
      fake.threads.now = { nodes: [node('src/backoff.ts', 'Lost?')], missing: 0 };
      await vi.advanceTimersByTimeAsync(10_000);
      expect(joined).toEqual([{ view: { id: 't1', place: REPLY }, drafts: 1 }]);
      expect(last()).toEqual([]);
    });

    test('says nothing of a comment added to the review as asked, or one that posted alone', async () => {
      vi.useFakeTimers();
      const asked = replying([lost()]);
      const adding = writer(asked);
      await adding.made.send('t1', REPLY, 'Lost?', 'review');
      asked.threads.now = { nodes: [node('src/backoff.ts', 'Lost?')], missing: 0 };
      await vi.advanceTimersByTimeAsync(10_000);
      expect(adding.last()).toEqual([]);
      expect(adding.joined).toEqual([]);
      const alone = replying([lost()]);
      const posting = writer(alone);
      await posting.made.send('t1', REPLY, 'Lost?', 'now');
      alone.threads.now = { nodes: [submitted('Lost?')], missing: 0 };
      await vi.advanceTimersByTimeAsync(10_000);
      expect(posting.last()).toEqual([]);
      expect(posting.joined).toEqual([]);
    });

    test('says nothing of one that never posted, nor, with no word of how it was sent, one lost before a restart', async () => {
      vi.useFakeTimers();
      const missing = replying([lost()]);
      const none = writer(missing);
      await none.made.send('t1', REPLY, 'Lost?', 'now');
      missing.threads.now = { nodes: [node('src/backoff.ts', 'Something else')], missing: 0 };
      await vi.advanceTimersByTimeAsync(30_000);
      expect(none.last()).toMatchObject([{ sending: 'notPosted' }]);
      expect(none.joined).toEqual([]);
      const database = fresh();
      await writer(replying([lost()]), info(), database).made.send('t1', REPLY, 'Lost?', 'now');
      const after = replying([]);
      after.threads.now = { nodes: [node('src/backoff.ts', 'Lost?')], missing: 0 };
      const restarted = writer(after, info(), database);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(restarted.last()).toEqual([]);
      expect(restarted.joined).toEqual([]);
    });
  });

  test('is judged by GitHub’s clock, whatever this computer’s says', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    const { made, last } = writer(fake);
    // This computer's clock is five minutes fast.
    fake.threads.ahead = -5 * 60_000;
    const sentAt = Date.now();
    await made.send('t1', onLine(), 'Lost?', 'review');
    const madeThere = new Date(sentAt - 5 * 60_000 + 1_000).toISOString();
    fake.threads.now = { nodes: [node('src/backoff.ts', 'Lost?', false, madeThere)], missing: 0 };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(last()).toEqual([]);
  });

  test('one lost before a restart is checked, and can’t be sent, until Lo’s own read settles it', async () => {
    vi.useFakeTimers();
    const database = fresh();
    const before = writer(poller([lost()]), info(), database);
    const sentAt = Date.now();
    expect(await before.made.send('t1', onLine(), 'Lost?', 'review')).toEqual({ kind: 'lost' });
    before.made.stop();
    await vi.advanceTimersByTimeAsync(1_000);
    const fake = poller([]);
    fake.threads.now = { nodes: [node('src/backoff.ts', 'Something else')], missing: 0 };
    // Its view isn't on screen, nor its threads read: Lo looks for it anyway.
    const { last, drafts } = writer(fake, info({ id: 'other' }), database);
    const shown = writer(poller([]), info(), database);
    expect(shown.last()).toMatchObject([{ restored: true, sending: 'checking', sent: 'Lost?' }]);
    expect(await shown.made.send('t1', onLine(), 'Lost?', 'review')).toEqual({
      kind: 'refused',
      refusal: { kind: 'busy' },
    });
    shown.made.stop();
    await vi.advanceTimersByTimeAsync(8_000);
    expect(fake.readAt).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fake.readAt).toEqual([sentAt + 10_000]);
    // It may have been on its way until that Lo quit, just before this one started.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(last()).toMatchObject([{ sending: 'checking' }]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fake.readAt.at(-1)).toBe(sentAt + 31_000);
    expect(drafts.get('rozed-bot', PULL, onLine())).toMatchObject({ text: 'Lost?', sent: null });
    expect(last()).toMatchObject([{ sending: 'notPosted' }]);
  });

  test('one kept before Lo said what each was pressed to go in is looked for, and counts as in the review', async () => {
    vi.useFakeTimers();
    const database = openDatabase(':memory:');
    const before = Object.entries(migrations).filter(
      ([path]) => path < '/src/features/comments/migrations/009',
    );
    migrate(database, Object.fromEntries(before));
    const at = Date.now();
    const keep = (place: DraftPlaceRow, text: string, sent = false, waits?: 'review') =>
      database
        .prepare(
          `INSERT INTO comments_drafts
             (account, owner, repo, number, place, body, sent, sent_at, saved_at, waits)
           VALUES ('rozed-bot', 'rozed-dev', 'e2e', 94, ?, ?, ?, ?, ?, ?)`,
        )
        .run(placeJson(place), text, sent ? text : null, sent ? at : null, at, waits ?? null);
    keep({ kind: 'conversation' }, 'On the pull request.', true);
    keep({ kind: 'edit', thread: 'PRRT_1', comment: 'PRRC_1' }, 'Edited.', true);
    keep({ kind: 'reply', thread: 'PRRT_1' }, 'A reply.', true);
    keep(onLine(), 'Posted.', true);
    keep(onLine(OLDER), 'With a file.', false, 'review');
    // One whose place can't be read, as in a damaged file, is left as it is, and Lo starts.
    keep(ON_FILE, 'Damaged.', true);
    const damaged = database.prepare("UPDATE comments_drafts SET place = '{' WHERE body = ?");
    damaged.run('Damaged.');
    keep(ON_FILE, 'Only typed.');
    migrate(database, migrations);

    const fake = poller([]);
    fake.threads.now = { nodes: [node('src/backoff.ts', 'Posted.')], missing: 0 };
    const { made, last } = writer(fake, info(), database);
    expect(last().map(({ text, sending, pressed }) => [text, sending, pressed])).toEqual([
      ['On the pull request.', 'checking', 'alone'],
      ['Edited.', 'checking', 'alone'],
      ['A reply.', 'checking', 'review'],
      ['Only typed.', null, undefined],
      ['Posted.', 'checking', 'review'],
      ['With a file.', null, undefined],
    ]);
    expect(made.unsaid()).toMatchObject([{ place: onLine(OLDER) }]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(last().map(({ text, pressed }) => [text, pressed])).toEqual([
      ['On the pull request.', 'alone'],
      ['Edited.', 'alone'],
      ['A reply.', 'review'],
      ['Only typed.', undefined],
      ['With a file.', 'review'],
    ]);
    expect(fake.sent).toEqual([]);
  });

  test('on the pull request, is looked for in a read of its timeline made after the wait, never one kept from before', async () => {
    vi.useFakeTimers();
    const onPull: DraftPlaceRow = { kind: 'conversation' };
    // Where the poller doesn't keep the timeline, what it had from before says nothing: it keeps it
    // from now, and what it reads next settles it.
    const found = poller([lost()]);
    const posted = writer(found);
    expect(await posted.made.send('t1', onPull, 'Lost?', 'now')).toEqual({ kind: 'lost' });
    found.timeline.items = [pullComment('rozed-bot', 'Lost?', aMomentOn())];
    await vi.advanceTimersByTimeAsync(10_000);
    expect(found.timeline.reads).toBe(1);
    expect(posted.last()).toMatchObject([{ sending: 'checking', sent: 'Lost?' }]);
    found.timelineRead();
    await vi.advanceTimersByTimeAsync(0);
    expect(posted.last()).toEqual([]);
    // Where it keeps it, it's read again from then, only its newest page, and nothing more.
    const missing = poller([lost()]);
    missing.timeline.kept = true;
    const notPosted = writer(missing);
    await notPosted.made.send('t1', onPull, 'Lost?', 'now');
    missing.timeline.items = [pullComment('rozed-bot', 'Something else', aMomentOn())];
    for (let looks = 0; looks < 3; looks += 1) {
      await vi.advanceTimersByTimeAsync(10_000);
      expect(missing.afresh.filter((name) => name === 'Timeline')).toHaveLength(looks + 1);
      // Each may be from before GitHub had it, but the last.
      expect(notPosted.last()).toMatchObject([{ sending: 'checking' }]);
      missing.timelineRead();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(missing.timeline.reads).toBe(0);
    expect(notPosted.last()).toMatchObject([{ sending: 'notPosted', sent: null, text: 'Lost?' }]);
    expect([...found.posted, ...missing.posted]).toHaveLength(2);
  });

  test('on the pull request, is found by GitHub’s clock, and never in one alike posted just before', async () => {
    vi.useFakeTimers();
    const onPull: DraftPlaceRow = { kind: 'conversation' };
    const fake = poller(['IC_1', lost()]);
    fake.timeline.kept = true;
    // This computer's clock is five minutes ahead of GitHub's.
    fake.threads.ahead = -5 * 60_000;
    const { made, last } = writer(fake);
    await made.send('t1', onPull, 'Same.', 'now');
    expect(await made.send('t1', onPull, 'Same.', 'now')).toEqual({ kind: 'lost' });
    const there = new Date(Date.now() - 5 * 60_000).toISOString();
    const [first, second] = [there, there].map((at) => pullComment('rozed-bot', 'Same.', at));
    second!.item.comment.id = 'IC_2';
    const reads = async (...items: ReturnType<typeof pullComment>[]) => {
      await vi.advanceTimersByTimeAsync(10_000);
      fake.timeline.items = items;
      fake.timelineRead();
      await vi.advanceTimersByTimeAsync(0);
    };
    await reads(first!);
    expect(last()).toMatchObject([{ sending: 'checking' }]);
    await reads(first!, second!);
    expect(last()).toEqual([]);
  });

  test.each([
    ['found, the draft goes', 'Lost?', []],
    [
      'not found, it stays, kept with its block',
      'Something else',
      [expect.objectContaining({ sending: 'notPosted', text: 'Lost?', sent: null, home: BLOCK })],
    ],
  ])(
    'on the pull request, lost before a restart, is looked for after it: %s',
    async (_, body, after) => {
      vi.useFakeTimers();
      const onPull: DraftPlaceRow = { kind: 'conversation' };
      const database = fresh();
      const before = writer(poller([lost()]), info(), database);
      before.made.save('t1', 'rozed-bot', onPull, 'Lost?', BLOCK);
      expect(await before.made.send('t1', onPull, 'Lost?', 'now')).toEqual({ kind: 'lost' });
      before.made.stop();
      // The poller has the timeline an earlier run kept, from before the write.
      const fake = poller([]);
      fake.timeline.cached = [pullComment('rozed-bot', 'Older', '2026-01-01T00:00:00Z')];
      fake.timeline.items = [pullComment('rozed-bot', body, aMomentOn())];
      const { last } = writer(fake, info(), database);
      expect(last()).toMatchObject([{ restored: true, sending: 'checking', home: BLOCK }]);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(last()).toMatchObject([{ sending: 'checking' }]);
      for (let looks = 0; looks < 3; looks += 1) {
        fake.timelineRead();
        await vi.advanceTimersByTimeAsync(10_000);
      }
      expect(last()).toEqual(after);
    },
  );

  test('discarded while Lo checks, it’s gone, and what Lo finds brings nothing back', async () => {
    vi.useFakeTimers();
    const fake = poller([lost()]);
    const { made, last, database } = writer(fake);
    await made.send('t1', onLine(), 'Lost?', 'review');
    expect(last()).toMatchObject([{ sending: 'checking' }]);
    made.discard('t1', 'rozed-bot', onLine());
    expect(last()).toEqual([]);
    fake.threads.now = { nodes: [node('src/backoff.ts', 'Something else')], missing: 0 };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.readAt).toEqual([]);
    expect(last()).toEqual([]);
    expect(new DraftStore(database).of('rozed-bot', PULL)).toEqual([]);
  });
});

test('a comment is found by its file, lines, author and text, made since it was sent', () => {
  const sentAt = Date.parse('2026-11-13T12:00:00Z');
  const made = '2026-11-13T12:00:01Z';
  const rows = threadRowsOf({
    nodes: [node('src/backoff.ts', 'Text\r\n', false, made)],
    missing: 0,
  });
  expect(holdsComment(rows, 'Rozed-Bot', onLine(), 'Text', sentAt)).toBe(true);
  expect(holdsComment(rows, 'someone', onLine(), 'Text', sentAt)).toBe(false);
  expect(
    holdsComment(rows, 'rozed-bot', { ...onLine(), path: 'src/other.ts' }, 'Text', sentAt),
  ).toBe(false);
  const nine = { ...onLine(), lines: { start: null, end: { side: 'RIGHT' as const, number: 9 } } };
  expect(holdsComment(rows, 'rozed-bot', nine, 'Text', sentAt)).toBe(false);
  const range = {
    ...onLine(),
    lines: {
      start: { side: 'RIGHT' as const, number: 3 },
      end: { side: 'RIGHT' as const, number: 5 },
    },
  };
  expect(holdsComment(rows, 'rozed-bot', range, 'Text', sentAt)).toBe(false);
  // Nor is one with the same text on the file, on the other side, or on lines that end there.
  const other = (thread: Partial<ReviewThread>, lines: ThreadPlaceRow['lines']) => {
    const nodes = [{ ...node('src/backoff.ts', 'Text', false, made), ...thread }];
    const others = threadRowsOf({ nodes, missing: 0 });
    return holdsComment(others, 'rozed-bot', { ...onLine(), lines }, 'Text', sentAt);
  };
  const from3 = { startLine: 3, originalStartLine: 3, startDiffSide: 'RIGHT' } as const;
  expect(other({}, null)).toBe(false);
  expect(other({ diffSide: 'LEFT' }, onLine().lines)).toBe(false);
  expect(other(from3, onLine().lines)).toBe(false);
  expect(other(from3, range.lines)).toBe(true);
  expect(other({ ...from3, startDiffSide: 'LEFT' }, range.lines)).toBe(false);
  // The same text, written well before it was sent, is another comment.
  expect(holdsComment(rows, 'rozed-bot', onLine(), 'Text', sentAt + 10 * 60_000)).toBe(false);
});

/** `login`'s comment `body` on the pull request itself, made at `createdAt`, as the timeline has it. */
function pullComment(login: string, body: string, createdAt = '2026-11-13T12:00:01Z') {
  return {
    cursor: createdAt,
    item: {
      kind: 'comment' as const,
      comment: {
        id: 'IC_1',
        author: { login, type: 'User' as const },
        body,
        createdAt,
        lastEditedAt: undefined,
        url: 'https://github.com/rozed-dev/e2e/pull/94#issuecomment-1',
        hidden: undefined,
        viewerCanUpdate: true,
        viewerCanDelete: true,
      },
    },
  };
}

test('a comment on the pull request is found by its author and text, made since it was sent', () => {
  const sentAt = Date.parse('2026-11-13T12:00:00Z');
  const timeline = { items: [pullComment('rozed-bot', 'Looks right.\r\n')] };
  expect(holdsPullComment(timeline, 'Rozed-Bot', 'Looks right.', sentAt, 5_000)).toBe(true);
  expect(holdsPullComment(timeline, 'someone', 'Looks right.', sentAt, 5_000)).toBe(false);
  expect(holdsPullComment(timeline, 'rozed-bot', 'Other.', sentAt, 5_000)).toBe(false);
  // Made well before it was sent, beyond the clocks' slack: another comment.
  expect(holdsPullComment(timeline, 'rozed-bot', 'Looks right.', sentAt + 60_000, 5_000)).toBe(
    false,
  );
});
