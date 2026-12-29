import {
  GithubError,
  MERGE_FACTS,
  PENDING_REVIEW,
  PullRef,
  REVIEW_THREADS,
  type Cached,
  type MergeFacts,
  type PendingReviewRead,
  type ReviewWrite,
  type ReviewWriteRefusal,
  type Sent,
} from '@lo/github';
import { type ReviewEvent, sameCommentText } from '@lo/review';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { IpcError } from '../../../ipc/contract.ts';
import { type Database, openDatabase } from '../../../main/database.ts';
import { migrate } from '../../../main/migrations.ts';
import { TestWindow } from '../../../main/test/window.ts';
import { ACCOUNT_CHANGED } from '../../accounts/service.ts';
import { sentId } from '../../comments/contract.ts';
import type {
  DraftsService,
  GoesWith,
  ReviewsService,
  SummaryDraft,
} from '../../comments/service.ts';
import { writtenIn, type PullTabInfo } from '../../tab/service.ts';
import {
  CATCHES_UP,
  howComments,
  refusedAtOnce,
  type ShownComments,
  type Submission,
} from '../contract.ts';
import type { Approving } from '../service.ts';
import { PressedStore } from './pressed.ts';
import {
  approvalRefusal,
  type Press,
  type ReviewNode,
  type ReviewsRead,
  submittedAmong,
  Submitter,
  type SubmitPoller,
  type SubmitterOptions,
  unseen,
  type Verdict,
} from './submitter.ts';
import { type Taken, TakenStore } from './taken.ts';

// The feature's migrations, named by their paths in the app, as main finds them.
const migrations = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../migrations/*.sql', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  ).map(([path, sql]) => [path.replace(/^\.\.\//, '/src/features/review/'), sql]),
);

/** A database with the feature's tables, as Lo starts on it. */
function reviewsDatabase(): Database {
  const database = openDatabase(':memory:');
  migrate(database, migrations);
  return database;
}

/** The reviews pressed, in a database of their own. */
function pressedStore(): PressedStore {
  return new PressedStore(reviewsDatabase());
}

const HEAD = 'a'.repeat(40);
const OLDER = 'b'.repeat(40);
const PULL = new PullRef('rozed-dev', 'e2e', 94);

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

/** Your pending review, with `comments` on `commit`. */
function pendingOn(commit: string, comments = 2): PendingReviewRead {
  return {
    kind: 'read',
    review: { id: 'PRR_1', commit: { oid: commit }, comments: { totalCount: comments } },
  };
}

const NONE: PendingReviewRead = { kind: 'read', review: undefined };

type Answer = Sent | ReviewWriteRefusal | Error;

/** A lost answer: GitHub may have done it. */
function lost(): GithubError {
  return new GithubError({ kind: 'network', failure: 'lost', message: 'reset' });
}

interface Setup {
  /** Who opened the pull request: someone else, unless it says. */
  author?: string;
  pending?: PendingReviewRead;
  answers?: Answer[];
  /** What each read of your reviews gets, in turn; the last repeats. */
  reads?: (ReviewsRead | Error)[];
  /** What each read of your verdicts gets, in the same way. */
  verdicts?: (Verdict[] | Promise<Verdict[]> | Error)[];
  view?: PullTabInfo;
  /**
   * Its turn comes a moment on, once the test has gone on, or never, or some milliseconds on, or else
   * at once.
   */
  turn?: 'held' | 'never' | number;
  /** The comments your pending review holds as it's submitted, or why they can't be read. */
  holds?: string[] | Error;
  /** Those of them Lo's threads show: every one, unless it says. */
  listed?: string[];
  /** How many more the review holds, which GitHub leaves out of its comments. */
  short?: number;
  /** How many threads and comments GitHub left out of Lo's threads. */
  missing?: number;
  /** The comments Lo has added to it since it started, each shown by {@link sentId} of its ID. */
  added?: string[];
  /** The summaries kept on this computer, as the database keeps them through a restart. */
  kept?: Map<string, SummaryDraft>;
  /** The reviews pressed that haven't settled, as the database keeps them through a restart. */
  pressed?: PressedStore;
  /** The last verdicts GitHub took, as the database keeps them through a restart. */
  taken?: TakenStore;
  /** GitHub's head, as Lo last read it. */
  latest?: string;
  /** What your latest review of the head says, as the merge's facts were last read, if they were. */
  yours?: () => string | undefined;
  /** Whether a view may write the summary, as main's drafts say. */
  writes?: (view: string) => boolean;
  /** The window its reviews are pressed in. */
  window?: TestWindow;
  /** The view on screen: its own, unless it says. */
  front?: string | undefined;
  /** Whether a comment pressed to go in your pending review waits for a file to upload. */
  uploading?: boolean;
  /** How long GitHub takes, in milliseconds, to say which comments your pending review holds. */
  reading?: number;
  /**
   * How long a review waits its turn in the account's queue, and GitHub then takes to answer it. One
   * whose answer is that GitHub asked Lo to hold off (`paused`) never leaves the queue.
   */
  waits?: number;
  takes?: number;
  /** How what goes with a review stands as it's pressed: all of it answered for, unless it says. */
  goesWith?: Stands;
}

/** What a test says of how what goes with a review stands. */
type Stands = Partial<Pick<GoesWith, 'left' | 'checking' | 'changes'>> & {
  readonly not?: Partial<GoesWith['not']>;
};

/** How what goes with a review stands once GitHub has answered for all of it, or as `but` says. */
function answered({ not, ...but }: Stands = {}): GoesWith {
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

/** One comment of a review whose answer was lost, and that Lo looks for. */
const ONE_CHECKED = { left: 1, checking: ['PRRC_1'] };

/** Settles once `ms` have passed: at once for none. */
function past(ms: number): Promise<void> {
  return ms === 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The merge's facts as read `after` some milliseconds from now, with `state` your review of `on`, the
 * head unless another is.
 */
function facts(
  state?: string,
  { after = 0, on = HEAD, head }: { after?: number; on?: string; head?: string } = {},
): Cached<MergeFacts> {
  const reviews = state === undefined ? [] : [{ author: 'Rozed-Bot', state, commit: on }];
  const others = [{ author: 'tess-okafor', state: 'APPROVED', commit: on }];
  return {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are read.
    value: {
      pullRequest: { head: head ?? on, reviews: [...reviews, ...others] },
    } as unknown as MergeFacts,
    fetchedAt: Date.now() + after,
  };
}

/** The verdict of `login`'s that counts, and that `read` may be from before of. */
function counted(made: Submitter, read = facts(), login = 'rozed-bot') {
  return made.verdict(login, PULL, read);
}

/** Whether that's an approval. */
function approves(...asked: Parameters<typeof counted>): boolean {
  return counted(...asked)?.event === 'APPROVE';
}

/** The comments a pending review with `count` holds. */
function holding(count: number): string[] {
  return Array.from({ length: count }, (_, at) => `PRRC_${at + 1}`);
}

/**
 * A submitter whose presses are in `window`, from a dialog that showed `all`, unless they say
 * otherwise.
 */
class Pressed extends Submitter {
  readonly #window: TestWindow;
  readonly #all: ShownComments;

  constructor(options: SubmitterOptions, window: TestWindow, all: ShownComments) {
    super(options);
    this.#window = window;
    this.#all = all;
  }

  override submit(...[id, on, event, body, how]: PressedReview) {
    const page = this.#window.page();
    const press = { page, at: Date.now(), shown: this.#all, known: true };
    return super.submit(id, on, event, body, { ...press, ...how });
  }

  override approve(id: string, head: string, how: Partial<Approving> = {}) {
    const { signal } = new AbortController();
    const press = { at: Date.now(), shown: this.#all, going: () => undefined, signal };
    return super.approve(id, head, { ...press, ...how });
  }
}

/** A clock that says no right before a write goes. */
function tooLate(): never {
  throw new GithubError({ kind: 'notSent', message: 'Too late.' });
}

type Submits = Parameters<Submitter['submit']>;
type PressedReview = [Submits[0], Submits[1], Submits[2], Submits[3], Partial<Press>?];

function setup({
  author = 'mira-chen',
  pending = NONE,
  answers = [],
  reads = [{ reviews: [], ahead: 0 }],
  verdicts = [[]],
  view = info(),
  turn,
  holds = holding((pending.kind === 'read' && pending.review?.comments.totalCount) || 0),
  short = 0,
  listed = holds instanceof Error ? [] : holds,
  missing = 0,
  added = [],
  kept = new Map(),
  pressed = pressedStore(),
  taken = new TakenStore(reviewsDatabase()),
  latest = HEAD,
  yours = () => undefined,
  writes = () => true,
  window = new TestWindow(),
  front = view.id,
  uploading = false,
  reading = 0,
  waits = 0,
  takes = 0,
  goesWith = {},
}: Setup = {}) {
  const sent: ReviewWrite[] = [];
  const published: Submission[] = [];
  /** Whose summary on what was said to be another. */
  const summaries: string[] = [];
  /** Whose approval of what was said to have been taken, or not to be known, or known again. */
  const approvals: string[] = [];
  /** When each read of your reviews, or of your verdicts, was made, by this computer's clock. */
  const readAt: number[] = [];
  /** Who waited on each read of your pending review asked for. */
  const asked: unknown[] = [];
  /** Whether no tab shows the pull request any more, so Lo has let go of what it read of it. */
  const details = { closed: false };
  /** The reads made due again. */
  const due: string[] = [];
  /** How often the windows were told that a review didn't go. */
  const told = { times: 0 };
  /** How often GitHub was asked which comments your pending review holds. */
  const looked = { times: 0 };
  const logs: string[] = [];
  /** Which comments each review went with, as it was pressed, and what follows how those stand. */
  const followed: { ids: readonly string[]; hears: Set<(now: GoesWith) => void> } = {
    ids: [],
    hears: new Set(),
  };
  /** How what goes with the reviews pressed stands now. */
  let standsNow = answered(goesWith);
  /** GitHub, asked for the pull request read alone, for a write, or for a review's comments. */
  const client = {
    get: async () => {
      await past(reading);
      return { id: 'PR_94', head: latest, author };
    },
    async graphqlWithErrors(_document: unknown, { id }: { id: string }) {
      looked.times += 1;
      await past(reading);
      if (holds instanceof Error) throw holds;
      if (pending.kind !== 'read' || id !== pending.review?.id) throw new Error(`Not read: ${id}`);
      const pageInfo = { hasNextPage: false, endCursor: null };
      const nodes = [
        ...holds.map((each) => ({ id: each })),
        ...Array.from({ length: short }, () => null),
      ];
      const node = { comments: { totalCount: nodes.length, pageInfo, nodes } };
      return { data: { node }, errors: [] };
    },
  };
  const fake = {
    pullRequest: () =>
      details.closed
        ? undefined
        : { details: { id: 'PR_94', headRefOid: latest, author: { login: author } } },
    cachedRead: (_pull: PullRef, { name }: { name: string }) => {
      if (name !== REVIEW_THREADS.name) return facts(yours());
      const nodes = listed.map((each) => ({ id: each, state: 'PENDING' }));
      return { value: { nodes: [{ comments: { nodes } }], missing }, fetchedAt: 0 };
    },
    readOnce: (request: (from: typeof client) => Promise<unknown>) => request(client),
    readAfresh: (_pull: PullRef, { name }: { name: string }) => due.push(name),
    pendingReview: (_pull: PullRef, first?: unknown) => {
      asked.push(first);
      return Promise.resolve(undefined);
    },
    writesHeldUntil: () => undefined,
  };
  const reviews: ReviewsService = {
    current: () => ({ threads: undefined, review: undefined }),
    uploading: () => uploading,
    goesWith(_login, _pull, ids, heard) {
      followed.ids = ids;
      followed.hears.add(heard);
      return { now: standsNow, stop: () => void followed.hears.delete(heard) };
    },
    inTurn: async (_id, write, until) => {
      if (until) await until;
      if (turn === 'held') await new Promise((resolve) => setTimeout(resolve, 0));
      if (turn === 'never') await new Promise(() => undefined);
      if (typeof turn === 'number') await past(turn);
      return write({
        login: 'rozed-bot',
        pull: PULL,
        review: pending,
        made: new Map(added.map((id) => [id, sentId(id)])),
        async send(each, going) {
          await past(waits);
          const [next] = answers;
          if (next && 'refusal' in next && next.refusal === 'paused') {
            answers.shift();
            return next;
          }
          going?.();
          sent.push(each);
          await past(takes);
          const answer = answers.shift();
          if (answer === undefined) throw new Error('No answer left.');
          if (answer instanceof Error) throw answer;
          return answer;
        },
      });
    },
  };
  const drafts = summaryDrafts(kept, writes);
  /** What a read made now gets: the next of `from`. */
  const nextOf = <T>(from: (T | Promise<T> | Error)[]): Promise<T> => {
    readAt.push(Date.now());
    const next = from.length > 1 ? from.shift() : from[0];
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next!);
  };
  const options: SubmitterOptions = {
    view: (id) => (id === view.id ? view : undefined),
    written: (id, login) => (id === view.id ? writtenIn(view, login) : undefined),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are read.
    poller: () => Promise.resolve(fake as unknown as SubmitPoller),
    reviews,
    drafts,
    pressed,
    taken,
    readReviews: () => nextOf(reads),
    readVerdicts: () => nextOf(verdicts),
    publish: (each) => published.push(each),
    summaryChanged: (pull, login) => summaries.push(`${login} on ${pull.toString()}`),
    approvalChanged: (pull, login) => approvals.push(`${login} on ${pull.toString()}`),
    refused: () => void (told.times += 1),
    front: () => front,
    log: (line) => logs.push(line),
    settleAfter: 10_000,
    retryAfter: 30_000,
  };
  const ids = holds instanceof Error ? [] : holds;
  const made = new Pressed(options, window, { count: ids.length, ids });
  made.follow(view.id);
  const summary = () => drafts.summary('rozed-bot', PULL);
  const state = () => published.at(-1)?.state ?? null;
  /** What goes with the reviews pressed stands so from here, which each hears. */
  const stands = (now: Stands = {}) => {
    standsNow = answered(now);
    for (const heard of followed.hears) heard(standsNow);
  };
  return {
    made,
    sent,
    stands,
    followed,
    published,
    readAt,
    summary,
    summaries,
    approvals,
    state,
    details,
    asked,
    due,
    told,
    looked,
    pressed,
    logs,
  };
}

/** Has `pressed` keep nothing from here on, as on a full disk. */
function filled(pressed: PressedStore): void {
  for (const write of ['drop', 'refused', 'keep'] as const) {
    vi.spyOn(pressed, write).mockImplementation(() => {
      throw new Error('database or disk is full');
    });
  }
}

/** What a summary is kept by. */
function key(login: string, pull: PullRef): string {
  return `${login}|${pull.key}`;
}

/**
 * The comments feature's summaries, kept in `kept` as its drafts keep them: blank text removes
 * one unless it's marked sent, and one kept before is restored.
 */
function summaryDrafts(
  kept: Map<string, SummaryDraft>,
  writes: (view: string) => boolean,
): DraftsService {
  for (const [each, draft] of kept) kept.set(each, { ...draft, restored: true });
  return {
    writesSummary: (_login, _pull, view) => writes(view),
    summary(login, pull) {
      const draft = kept.get(key(login, pull));
      return draft && (draft.sent !== null || draft.text.trim() !== '') ? draft : undefined;
    },
    saveSummary(login, pull, text) {
      const was = kept.get(key(login, pull));
      if (text.trim() === '' && (was?.sent ?? null) === null) {
        kept.delete(key(login, pull));
        return;
      }
      kept.set(key(login, pull), {
        text,
        savedAt: Date.now(),
        restored: false,
        sent: was?.sent ?? null,
        sentAt: was?.sentAt ?? null,
      });
    },
    markSummarySent(login, pull, sent, at) {
      const was = kept.get(key(login, pull));
      const draft = was ?? { text: sent ?? '', savedAt: at, restored: false };
      if (!was && sent === null) return;
      // A blank summary is kept only while it's marked sent.
      if (sent === null && draft.text.trim() === '') {
        kept.delete(key(login, pull));
        return;
      }
      kept.set(key(login, pull), {
        ...draft,
        sent,
        sentAt: sent === null ? null : at,
      });
    },
    tookSummary(login, pull, sent, also) {
      const was = kept.get(key(login, pull));
      if (was && !sameCommentText(was.text, sent) && was.text.trim() !== '') {
        kept.set(key(login, pull), { ...was, sent: null, sentAt: null });
      } else kept.delete(key(login, pull));
      also();
    },
    markedSummaries: () =>
      [...kept.values()].flatMap((summary) =>
        summary.sent === null ? [] : [{ login: 'rozed-bot', pull: PULL, summary }],
      ),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the dialog', () => {
  test('takes the summary kept as it’s asked, before what’s typed next is, and waits for nothing on GitHub', async () => {
    const { made, asked: read } = setup();
    await expect(made.dialog('t1')).resolves.toEqual({
      login: 'rozed-bot',
      summary: null,
      submitting: null,
      review: null,
      refusal: null,
      untold: false,
      pausedUntil: null,
    });
    made.draft('t1', 'rozed-bot', 'From before.');
    const asked = made.dialog('t1');
    made.draft('t1', 'rozed-bot', 'Typed since.');
    await expect(asked).resolves.toMatchObject({ summary: { text: 'From before.' } });
    // As it opens, what goes with it is read ahead of the tab's other reads.
    expect(read).toEqual([]);
    await made.dialog('t1', true);
    expect(read).toEqual(['foreground']);
  });

  test('a view acting as nobody, or a run of layers, can’t open it', async () => {
    await expect(
      setup({ view: info({ acting: { kind: 'anonymous' } }) }).made.dialog('t1'),
    ).rejects.toThrow('Sign in to submit a review');
    await expect(setup({ view: info({ run: [82, 83] }) }).made.dialog('t1')).rejects.toThrow(
      'Show a single layer to submit a review',
    );
  });
});

describe('submitting', () => {
  test('your pending review goes with the verdict and summary, and the summary goes', async () => {
    const { made, sent, summary, published } = setup({
      pending: pendingOn(HEAD),
      answers: [{ review: 'PRR_1' }],
    });
    made.draft('t1', 'rozed-bot', 'Two small things inline.');
    expect(summary()?.text).toBe('Two small things inline.');
    const outcome = await made.submit('t1', HEAD, 'APPROVE', 'Two small things inline.');
    expect(outcome).toEqual({ kind: 'submitted', event: 'APPROVE', id: 'PRR_1' });
    expect(sent).toEqual([
      {
        kind: 'submitReview',
        head: HEAD,
        variables: {
          pullRequestReviewId: 'PRR_1',
          event: 'APPROVE',
          body: 'Two small things inline.',
        },
      },
    ]);
    expect(summary()).toBeUndefined();
    expect(published.at(-1)).toEqual({
      id: 't1',
      repo: 'rozed-dev/e2e',
      number: 94,
      state: null,
      review: null,
      refusal: null,
      untold: false,
      submitted: { event: 'APPROVE', on: HEAD, id: 'PRR_1' },
    });
  });

  test('it goes at the revision it was pressed on, though another is on screen by its turn, or its tab has closed', async () => {
    const { made, sent, details } = setup({ answers: [{ review: 'PRR_2' }], turn: 'held' });
    const went = made.submit('t1', OLDER.toUpperCase(), 'APPROVE', '');
    // Its tab closes before then: Lo lets go of the pull request.
    await Promise.resolve();
    details.closed = true;
    await expect(went).resolves.toMatchObject({ kind: 'submitted', event: 'APPROVE' });
    expect(sent).toMatchObject([{ variables: { commitOID: OLDER, event: 'APPROVE' } }]);
  });

  test('pressed before Lo has read the pull request, it’s read, and the review goes', async () => {
    const { made, sent, details } = setup({ answers: [{ review: 'PRR_2' }] });
    details.closed = true;
    await made.submit('t1', HEAD, 'APPROVE', '');
    expect(sent).toMatchObject([
      { variables: { pullRequestId: 'PR_94', commitOID: HEAD, event: 'APPROVE' } },
    ]);
    // Your own is still refused an approval.
    const own = setup({ author: 'rozed-bot' });
    own.details.closed = true;
    await expect(own.made.submit('t1', HEAD, 'APPROVE', '')).resolves.toMatchObject({
      refusal: { kind: 'ownPullRequest' },
    });
  });

  test('with no pending review, a review of the revision on screen goes, with no comments', async () => {
    const { made, sent } = setup({ answers: [{ review: 'PRR_2' }] });
    await made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
    expect(sent).toEqual([
      {
        kind: 'review',
        head: HEAD,
        variables: {
          pullRequestId: 'PR_94',
          commitOID: HEAD,
          event: 'COMMENT',
          body: 'Reads well.',
          threads: undefined,
        },
      },
    ]);
  });

  test('what can’t go is refused before anything is sent, and the summary stays', async () => {
    const other = setup({ pending: pendingOn(OLDER) });
    await expect(other.made.submit('t1', HEAD, 'APPROVE', 'Fine')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'otherRevision', reviewOn: OLDER },
    });
    expect(other.sent).toEqual([]);
    expect(other.summary()).toMatchObject({ text: 'Fine', sent: null });
    const nothing = setup();
    await expect(nothing.made.submit('t1', HEAD, 'COMMENT', ' ')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'nothingToSubmit' },
    });
    const own = setup({ author: 'rozed-bot' });
    await expect(own.made.submit('t1', HEAD, 'APPROVE', 'Mine')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'ownPullRequest' },
    });
    const unknown = setup({ pending: { kind: 'unknown', why: 'left out' } });
    await expect(unknown.made.submit('t1', HEAD, 'COMMENT', 'Hm')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'pendingUnknown' },
    });
    const run = setup({ view: info({ run: [82, 83] }) });
    await expect(run.made.submit('t1', HEAD, 'COMMENT', 'Hm')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'run' },
    });
    const nobody = setup({ view: info({ acting: { kind: 'anonymous' } }) });
    await expect(nobody.made.submit('t1', HEAD, 'COMMENT', 'Hm')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'signIn' },
    });
  });

  test('a pending comment the dialog hadn’t listed stops the review, and is read again to be shown', async () => {
    // As Lo last read it your pending review had one comment, and GitHub has four by now.
    const { made, sent, state, summary, due } = setup({
      pending: pendingOn(HEAD, 1),
      holds: holding(4),
    });
    const shown = { count: 1, ids: ['PRRC_1'] };
    await expect(made.submit('t1', HEAD, 'APPROVE', 'Fine', { shown })).resolves.toEqual({
      kind: 'refused',
      refusal: {
        kind: 'pendingUnseen',
        review: { id: 'PRR_1', commit: HEAD, comments: 4 },
        unseen: 3,
      },
    });
    expect(sent).toEqual([]);
    expect(state()).toBeNull();
    expect(summary()).toMatchObject({ text: 'Fine', sent: null });
    expect(due).toEqual([PENDING_REVIEW.name, REVIEW_THREADS.name]);
    // Approve and ship stops the same way.
    await expect(made.approve('t1', HEAD, { shown })).resolves.toEqual({
      kind: 'refused',
      why: 'Your pending review has 3 comments you haven’t seen.',
    });
    expect(sent).toEqual([]);
  });

  test('a pending comment that was counted and not listed stops it too, in the dialog and in approve and ship', async () => {
    const { made, sent } = setup({ pending: pendingOn(HEAD), listed: ['PRRC_1'] });
    // As many as GitHub has, however the count came to be that.
    const shown = { count: 2, ids: ['PRRC_1'] };
    await expect(made.submit('t1', HEAD, 'APPROVE', 'Fine', { shown })).resolves.toMatchObject({
      refusal: { kind: 'pendingUnseen', unseen: 1 },
    });
    await expect(made.approve('t1', HEAD, { shown })).resolves.toEqual({
      kind: 'refused',
      why: 'Your pending review has 1 comment you haven’t seen.',
    });
    expect(sent).toEqual([]);
  });

  test('pending comments listed before GitHub had named them go with the review, and fewer than it showed do', async () => {
    const accepts: Setup = { pending: pendingOn(HEAD, 1), answers: [{ review: 'PRR_1' }] };
    const written = { ...accepts, holds: holding(3), added: holding(3) };
    const ids = holding(3).map(sentId);
    const wrote = setup(written);
    await wrote.made.submit('t1', HEAD, 'APPROVE', 'Fine', { shown: { count: 3, ids } });
    expect(wrote.sent).toHaveLength(1);
    // One written here that it didn't list doesn't, as one found since.
    const more = setup(written);
    const shown = { count: 2, ids: ids.slice(0, 2) };
    await expect(more.made.submit('t1', HEAD, 'APPROVE', '', { shown })).resolves.toMatchObject({
      refusal: { kind: 'pendingUnseen', unseen: 1 },
    });
    const fewer = setup({ ...accepts, holds: ['PRRC_2'] });
    await fewer.made.submit('t1', HEAD, 'APPROVE', '', { shown: { count: 3, ids: holding(3) } });
    expect(fewer.sent).toHaveLength(1);
  });

  test('one GitHub leaves out of what it gives Lo stops it too, to be submitted there, however often it’s pressed', async () => {
    const why = 'Couldn’t read every comment in your pending review.';
    // Out of the threads: the review has two, the dialog lists the one, and counts both.
    const threads = setup({ pending: pendingOn(HEAD), listed: ['PRRC_1'], missing: 1 });
    const shown = { count: 2, ids: ['PRRC_1'] };
    const refusal = {
      kind: 'pendingUnread',
      review: { id: 'PRR_1', commit: HEAD, comments: 2 },
    };
    for (const count of [1, 2]) {
      await expect(
        threads.made.submit('t1', HEAD, 'APPROVE', 'Fine', { shown: { ...shown, count } }),
      ).resolves.toEqual({ kind: 'refused', refusal });
    }
    await expect(threads.made.approve('t1', HEAD, { shown })).resolves.toEqual({
      kind: 'refused',
      why,
      onGithub: true,
    });
    // Out of the review's own list, though all it gives were shown.
    const own = setup({ pending: pendingOn(HEAD), holds: ['PRRC_1'], short: 1 });
    await expect(own.made.submit('t1', HEAD, 'APPROVE', 'Fine', { shown })).resolves.toEqual({
      kind: 'refused',
      refusal,
    });
    const approved = own.made.approve('t1', HEAD, { shown });
    await expect(approved).resolves.toMatchObject({ why, onGithub: true });
    // Read again each time, so once GitHub gives them all, the dialog lists them, and it goes.
    expect(own.due).toEqual([
      PENDING_REVIEW.name,
      REVIEW_THREADS.name,
      PENDING_REVIEW.name,
      REVIEW_THREADS.name,
    ]);
    expect([...threads.sent, ...own.sent]).toEqual([]);
  });

  test('threads GitHub leaves out stop nothing where the reader saw every comment, and one Lo can show is only unseen', async () => {
    const accepts: Setup = { pending: pendingOn(HEAD), missing: 1, answers: [{ review: 'PRR_1' }] };
    const seen = setup(accepts);
    await seen.made.submit('t1', HEAD, 'APPROVE', 'Fine');
    expect(seen.sent).toHaveLength(1);
    // Lo's threads have the second by now, and the dialog comes back with it.
    const { made } = setup(accepts);
    const shown = { count: 1, ids: ['PRRC_1'] };
    await expect(made.submit('t1', HEAD, 'APPROVE', 'Fine', { shown })).resolves.toMatchObject({
      refusal: { kind: 'pendingUnseen', unseen: 1 },
    });
  });

  test('a pending review whose comments can’t be read isn’t submitted', async () => {
    const { made, sent } = setup({ pending: pendingOn(HEAD), holds: lost() });
    await expect(made.submit('t1', HEAD, 'APPROVE', 'Fine')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'pendingUnknown' },
    });
    expect(sent).toEqual([]);
  });

  test('a summary kept that the dialog hadn’t got yet stops the review, and stays, with what was typed after it', async () => {
    const early = { known: false };
    const refused = { kind: 'refused', refusal: { kind: 'summaryUnseen' } };
    // Typed before the dialog heard, some of it is saved over what's kept by the press, or none is.
    for (const saved of [undefined, 'Fi']) {
      const kept = new Map<string, SummaryDraft>();
      setup({ kept }).made.draft('t1', 'rozed-bot', 'Kept from before.');
      const { made, sent, summary } = setup({ kept });
      const hears = made.dialog('t1');
      if (saved !== undefined) made.draft('t1', 'rozed-bot', saved);
      const outcome = await made.submit('t1', HEAD, 'APPROVE', 'Fine', early);
      expect(outcome).toEqual(refused);
      expect(sent).toEqual([]);
      expect(summary()?.text).toBe('Kept from before.\n\nFine');
      expect((await hears).summary?.text).toBe('Kept from before.');
      // Pressed again before the dialog heard.
      await expect(made.submit('t1', HEAD, 'APPROVE', 'Fine', early)).resolves.toEqual(refused);
      expect(summary()?.text).toBe('Kept from before.\n\nFine');
    }
  });

  test('a summary the view saved itself before it heard which was kept goes, as one does where none was', async () => {
    const typed = setup({ answers: [{ review: 'PRR_2' }] });
    void typed.made.dialog('t1');
    typed.made.draft('t1', 'rozed-bot', 'LG');
    typed.made.draft('t1', 'rozed-bot', 'LGTM');
    const none = setup({ answers: [{ review: 'PRR_2' }] });
    for (const { made, sent } of [typed, none]) {
      await made.submit('t1', HEAD, 'APPROVE', 'LGTM', { known: false });
      expect(sent).toMatchObject([{ variables: { event: 'APPROVE', body: 'LGTM' } }]);
    }
  });

  test('GitHub’s refusals are in the core’s words, a pause with its time, and the summary stays', async () => {
    const { made, summary } = setup({
      pending: pendingOn(HEAD),
      answers: [{ refusal: 'gone' }, { refusal: 'paused', until: 1_000 }],
    });
    await expect(made.submit('t1', HEAD, 'COMMENT', 'Kept')).resolves.toEqual({
      kind: 'refused',
      refusal: {
        kind: 'github',
        message: 'It was submitted or deleted elsewhere since Lo last looked.',
      },
    });
    await expect(made.submit('t1', HEAD, 'COMMENT', 'Kept')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'paused', until: 1_000 },
    });
    expect(summary()).toMatchObject({ text: 'Kept', sent: null });
  });

  test('keeps the summary as it was pressed of a review that would go without a comment still uploading', async () => {
    const { made, summary, sent } = setup({ uploading: true });
    await expect(made.submit('t1', HEAD, 'COMMENT', 'Kept')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'uploading' },
    });
    expect(summary()).toMatchObject({ text: 'Kept', sent: null });
    expect(sent).toEqual([]);
  });

  test('says the review is on its way, then that it isn’t, before every refusal but those it gives at once', async () => {
    const busy = setup({ answers: [lost()] });
    await busy.made.submit('t1', HEAD, 'COMMENT', 'Hm');
    const asked: { given: ReturnType<typeof setup>; event?: 'APPROVE'; body: string }[] = [
      { given: setup({ pending: pendingOn(OLDER) }), body: 'Fine' },
      { given: setup(), body: ' ' },
      { given: setup({ author: 'rozed-bot' }), event: 'APPROVE', body: 'Mine' },
      { given: setup({ pending: { kind: 'unknown', why: 'left out' } }), body: 'Hm' },
      { given: setup({ pending: pendingOn(HEAD), answers: [{ refusal: 'gone' }] }), body: 'Hm' },
      { given: setup({ view: info({ run: [82, 83] }) }), body: 'Hm' },
      { given: setup({ view: info({ acting: { kind: 'anonymous' } }) }), body: 'Hm' },
      { given: busy, body: 'Hm' },
      { given: setup({ uploading: true }), body: 'Hm' },
    ];
    for (const { given, event = 'COMMENT', body } of asked) {
      const before = given.published.length;
      const outcome = await given.made.submit('t1', HEAD, event, body);
      if (outcome.kind !== 'refused') throw new Error(`Not refused: ${JSON.stringify(outcome)}`);
      const said = given.published.slice(before).map((each) => each.state);
      expect(said).toEqual(refusedAtOnce(outcome.refusal) ? [] : ['sending', null]);
    }
    busy.made.stop();
  });
});

/** A submitted review of yours, by GitHub's clock. */
function review(overrides: Partial<ReviewNode> = {}): ReviewNode {
  return {
    id: 'PRR_9',
    state: 'COMMENTED',
    body: 'Reads well.',
    submittedAt: new Date(Date.now()).toISOString(),
    commit: HEAD,
    ...overrides,
  };
}

describe('GitHub’s answer, as nothing can be saved here any more', () => {
  test('that it took a review has it submitted, and its summary isn’t offered again', async () => {
    vi.useFakeTimers();
    const { made, pressed, summary, published, sent, logs } = setup({
      answers: [{ review: 'PRR_1' }],
      takes: 1_000,
    });
    const went = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toHaveLength(1);
    filled(pressed);
    await vi.advanceTimersByTimeAsync(500);

    await expect(went).resolves.toEqual({ kind: 'submitted', event: 'APPROVE', id: 'PRR_1' });
    expect(summary()).toBeUndefined();
    expect(published.at(-1)).toMatchObject({
      state: null,
      submitted: { event: 'APPROVE', on: HEAD, id: 'PRR_1' },
    });
    expect(logs).toContain('keeping how a review went: database or disk is full');
  });

  test('that it took a review has it submitted, though what hears of it throws', async () => {
    const { made, approvals, sent } = setup({ answers: [{ review: 'PRR_1' }], turn: 'held' });
    const went = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    vi.spyOn(approvals, 'push').mockImplementation(() => {
      throw new Error('No such pull request.');
    });

    await expect(went).resolves.toEqual({ kind: 'submitted', event: 'APPROVE', id: 'PRR_1' });
    expect(sent).toHaveLength(1);
  });

  test('that it refused one has it said, its summary kept', async () => {
    vi.useFakeTimers();
    const { made, pressed, summary, state } = setup({
      answers: [{ refusal: 'gone' }],
      takes: 1_000,
    });
    const went = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    await vi.advanceTimersByTimeAsync(500);
    filled(pressed);
    await vi.advanceTimersByTimeAsync(500);

    await expect(went).resolves.toMatchObject({ kind: 'refused' });
    expect(state()).toBeNull();
    expect(summary()).toMatchObject({ text: 'Ship it.', sent: null });
  });
});

describe('a lost answer', () => {
  test('is looked for once the wait is over, never sent again meanwhile, and found, it’s done', async () => {
    vi.useFakeTimers();
    const sentAt = Date.now();
    const { made, sent, summary, published, readAt, state, logs } = setup({
      pending: pendingOn(HEAD),
      answers: [lost()],
      reads: [
        {
          reviews: [review({ id: 'PRR_1', state: 'CHANGES_REQUESTED', body: 'Fix it.' })],
          ahead: 0,
        },
      ],
    });
    await expect(made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Fix it.')).resolves.toEqual({
      kind: 'lost',
    });
    expect(state()).toBe('checking');
    expect(summary()).toMatchObject({ sent: 'Fix it.', sentAt });
    // What was said of it, which no window says.
    expect(logs).toEqual([expect.stringMatching(/^submitting a review, which may have gone: ./)]);
    // Until Lo knows, nothing more goes.
    await expect(made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Fix it.')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'busy', why: 'checking' },
    });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(readAt).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(readAt).toEqual([sentAt + 10_000]);
    expect(sent).toHaveLength(1);
    expect(summary()).toBeUndefined();
    expect(published.at(-1)).toMatchObject({
      state: null,
      submitted: { event: 'REQUEST_CHANGES', on: HEAD, id: 'PRR_1' },
    });
  });

  test('not found, by GitHub’s clock, it wasn’t submitted, and can be submitted again', async () => {
    vi.useFakeTimers();
    // GitHub's clock is a minute ahead: a review it says was submitted 50 s after this computer's
    // send time is from before the send.
    const before = review({ submittedAt: new Date(Date.now() + 50_000).toISOString() });
    const { made, summary, state, sent, readAt } = setup({
      answers: [lost(), { review: 'PRR_9' }],
      reads: [{ reviews: [before], ahead: 60_000 }],
    });
    await made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
    // Until GitHub would show it, a read that doesn't says nothing of it.
    await vi.advanceTimersByTimeAsync(CATCHES_UP - 1);
    expect(state()).toBe('checking');
    expect(readAt).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(state()).toBe('notSubmitted');
    expect(summary()).toMatchObject({ text: 'Reads well.', sent: null });
    await expect(made.submit('t1', HEAD, 'COMMENT', 'Reads well.')).resolves.toMatchObject({
      kind: 'submitted',
      event: 'COMMENT',
    });
    expect(sent).toHaveLength(2);
  });

  test('your pending review, still pending, wasn’t submitted; a read that can’t be made is tried again', async () => {
    vi.useFakeTimers();
    const offline = new GithubError({ kind: 'network', failure: 'offline', message: 'offline' });
    const { made, state, readAt } = setup({
      pending: pendingOn(HEAD),
      answers: [lost()],
      reads: [
        offline,
        { reviews: [review({ id: 'PRR_1', state: 'PENDING', submittedAt: null })], ahead: 0 },
      ],
    });
    await made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state()).toBe('checking');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(readAt).toHaveLength(2);
    expect(state()).toBe('notSubmitted');
  });

  test('a read that still can’t be made after three tries leaves it unknown, to check again', async () => {
    vi.useFakeTimers();
    const offline = new GithubError({ kind: 'network', failure: 'offline', message: 'offline' });
    const { made, state, readAt } = setup({
      answers: [lost()],
      reads: [offline, offline, offline],
    });
    await made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(state()).toBe('checking');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(readAt).toHaveLength(3);
    expect(state()).toBe('unknown');
  });

  test('when Lo can’t tell, nothing is sent again, and “Check again” only looks', async () => {
    vi.useFakeTimers();
    const refused = new GithubError({ kind: 'notFound', message: 'gone' });
    const { made, state, sent, readAt } = setup({
      answers: [lost(), { review: 'PRR_9' }],
      reads: [refused, { reviews: [], ahead: 0 }],
    });
    await made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state()).toBe('unknown');
    await expect(made.submit('t1', HEAD, 'COMMENT', 'Reads well.')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'busy', why: 'unknown' },
    });
    expect(sent).toHaveLength(1);
    // It says it looks, having said so on `submitted`.
    expect(made.check('t1')).toBe(true);
    expect(state()).toBe('checking');
    await vi.advanceTimersByTimeAsync(0);
    expect(readAt).toHaveLength(2);
    expect(sent).toHaveLength(1);
    // Not found once GitHub would show it, it wasn't submitted: now it can go again.
    expect(state()).toBe('checking');
    await vi.advanceTimersByTimeAsync(CATCHES_UP - 10_000);
    expect(state()).toBe('notSubmitted');
    expect(readAt).toHaveLength(4);
    // A look asked for while nothing is unknown does nothing, and says so.
    expect(made.check('t1')).toBe(false);
    expect(readAt).toHaveLength(4);
    await expect(made.submit('t1', HEAD, 'COMMENT', 'Reads well.')).resolves.toMatchObject({
      kind: 'submitted',
    });
    expect(sent).toHaveLength(2);
  });

  test('“Check again” that finds the review settles it as submitted', async () => {
    vi.useFakeTimers();
    const refused = new GithubError({ kind: 'notFound', message: 'gone' });
    const { made, state, published, summary } = setup({
      answers: [lost()],
      reads: [refused, { reviews: [review({ state: 'APPROVED', body: 'Ship it.' })], ahead: 0 }],
    });
    await made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state()).toBe('unknown');
    made.check('t1');
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toBeNull();
    expect(summary()).toBeUndefined();
    expect(published.at(-1)).toMatchObject({
      state: null,
      submitted: { event: 'APPROVE', on: HEAD },
    });
  });

  test('one sent before Lo quit is looked for as Lo starts again, and found by its summary', async () => {
    vi.useFakeTimers();
    const kept = new Map<string, SummaryDraft>();
    const first = setup({ answers: [lost()], kept });
    await first.made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    first.made.stop();
    const again = setup({
      kept,
      pressed: first.pressed,
      reads: [{ reviews: [review({ state: 'APPROVED', body: 'Ship it.' })], ahead: 0 }],
    });
    // Until the read settles it, it's being checked, and nothing goes.
    await expect(again.made.dialog('t1')).resolves.toMatchObject({ submitting: 'checking' });
    again.made.resume();
    // Which it was is known from before.
    expect(again.published.at(-1)).toMatchObject({
      state: 'checking',
      review: { event: 'APPROVE', on: HEAD },
      refusal: null,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(again.summary()).toBeUndefined();
    expect(again.published.at(-1)).toMatchObject({ submitted: { event: 'APPROVE', on: HEAD } });
    expect(first.pressed.list()).toEqual([]);
  });

  test('one sent before Lo quit wasn’t submitted only as a read 30 s after Lo starts again says', async () => {
    vi.useFakeTimers();
    const kept = new Map<string, SummaryDraft>();
    const first = setup({ kept, takes: 60_000 });
    void first.made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    // GitHub may have had it until then.
    await vi.advanceTimersByTimeAsync(20_000);
    first.made.stop();
    const again = setup({ kept, pressed: first.pressed });
    again.made.resume();
    await vi.advanceTimersByTimeAsync(CATCHES_UP - 1);
    expect(again.readAt).not.toEqual([]);
    expect(again.state()).toBe('checking');
    await vi.advanceTimersByTimeAsync(1);
    expect(again.state()).toBe('notSubmitted');
  });

  test('one submitted again, its answer lost again, is looked for as long again', async () => {
    vi.useFakeTimers();
    const { made, state } = setup({ answers: [lost(), lost()] });
    for (const looked of [1, 2]) {
      await made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
      await vi.advanceTimersByTimeAsync(CATCHES_UP - 1);
      expect([looked, state()]).toEqual([looked, 'checking']);
      await vi.advanceTimersByTimeAsync(1);
      expect([looked, state()]).toEqual([looked, 'notSubmitted']);
    }
  });

  test('“Check again” counts from when the answer was lost', async () => {
    vi.useFakeTimers();
    const refused = new GithubError({ kind: 'notFound', message: 'gone' });
    const { made, state } = setup({
      answers: [lost()],
      takes: 25_000,
      reads: [refused, { reviews: [], ahead: 0 }],
    });
    void made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
    await vi.advanceTimersByTimeAsync(25_001);
    expect(state()).toBe('unknown');
    await vi.advanceTimersByTimeAsync(9_999);
    made.check('t1');
    await vi.advanceTimersByTimeAsync(CATCHES_UP - 10_001);
    expect(state()).toBe('checking');
    await vi.advanceTimersByTimeAsync(1);
    expect(state()).toBe('notSubmitted');
  });
});

describe('a review 30 seconds after its press', () => {
  const hour = 3_600_000;
  const slow: readonly (readonly [where: string, given: Setup, asleep?: number])[] = [
    ['the computer slept between the press and its turn', { turn: 'held' }, hour],
    ['your pending review took as long to read', { pending: pendingOn(HEAD), reading: 30_000 }],
    ['a comment went ahead of it', { waits: 30_000 }],
  ];

  test.for(slow)('never goes, and says why, where %s', async ([, given, asleep = 0]) => {
    vi.useFakeTimers();
    const { made, sent, state, summary } = setup({ ...given, answers: [{ review: 'PRR_1' }] });
    const went = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    vi.setSystemTime(Date.now() + asleep);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(went).resolves.toEqual({ kind: 'refused', refusal: { kind: 'late' } });
    expect(sent).toEqual([]);
    expect(state()).toBeNull();
    expect(summary()).toMatchObject({ text: 'Ship it.', sent: null });
  });

  test('is said not to go as they pass, its turn still to come, and is never sent, nor is what was pressed since undone', async () => {
    vi.useFakeTimers();
    const { made, sent, state, summary, pressed } = setup({
      waits: 40_000,
      answers: [{ review: 'PRR_1' }],
    });
    const went = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    await vi.advanceTimersByTimeAsync(29_999);
    expect(state()).toBe('sending');
    await vi.advanceTimersByTimeAsync(1);
    await expect(went).resolves.toEqual({ kind: 'refused', refusal: { kind: 'late' } });
    expect(state()).toBeNull();
    expect(summary()).toMatchObject({ text: 'Ship it.', sent: null });
    // Pressed again, that one stands as the first's turn comes.
    const again = made.submit('t1', HEAD, 'COMMENT', 'Ship it.');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state()).toBe('sending');
    expect(pressed.list()).toMatchObject([{ event: 'COMMENT', refusal: undefined }]);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(again).resolves.toMatchObject({ refusal: { kind: 'late' } });
  });

  test('says nothing more once it has, as its turn comes with GitHub having asked Lo to hold off', async () => {
    vi.useFakeTimers();
    const { made, sent, state, summary, pressed } = setup({
      waits: 40_000,
      answers: [{ refusal: 'paused', until: 90_000 }, { review: 'PRR_1' }],
    });
    void made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    await vi.advanceTimersByTimeAsync(30_000);
    void made.submit('t1', HEAD, 'COMMENT', 'Ship it.');
    await vi.advanceTimersByTimeAsync(10_000);
    // What was pressed since is still on its way, for a Lo started again too, and nothing else goes.
    expect(state()).toBe('sending');
    expect(summary()?.sent).toBe('Ship it.');
    expect(pressed.list()).toMatchObject([{ event: 'COMMENT', refusal: undefined }]);
    await expect(made.submit('t1', HEAD, 'APPROVE', 'Ship it.')).resolves.toMatchObject({
      refusal: { kind: 'busy', why: 'sending' },
    });
    expect(sent).toEqual([]);
    made.stop();
  });

  test('reads nothing as its turn comes, which would hold up what was pressed since', async () => {
    vi.useFakeTimers();
    const { made, looked, sent } = setup({ pending: pendingOn(HEAD), turn: 31_000 });
    void made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    await vi.advanceTimersByTimeAsync(31_000);
    expect(looked.times).toBe(0);
    expect(sent).toEqual([]);
  });

  test('is refused though why can’t be kept', async () => {
    vi.useFakeTimers();
    const pressed = pressedStore();
    vi.spyOn(pressed, 'drop').mockImplementation(() => {
      throw new Error('The database is closed.');
    });
    const { made } = setup({ turn: 'never', pressed });
    const went = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(went).resolves.toEqual({ kind: 'refused', refusal: { kind: 'late' } });
  });

  test('isn’t said to be late once Lo quits, which keeps it as pressed for the next start', async () => {
    vi.useFakeTimers();
    const { made, pressed } = setup({ turn: 'never' });
    void made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    made.stop();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(pressed.list()).toMatchObject([{ event: 'APPROVE', refusal: undefined }]);
  });

  test('counts from the press, whenever main has it', async () => {
    const { made, sent } = setup({ answers: [{ review: 'PRR_1' }] });
    const at = Date.now() - 30_000;
    await expect(made.submit('t1', HEAD, 'APPROVE', '', { at })).resolves.toMatchObject({
      refusal: { kind: 'late' },
    });
    expect(sent).toEqual([]);
  });

  test('has gone, where it left before, however long GitHub takes to answer', async () => {
    vi.useFakeTimers();
    for (const [answer, kind] of [
      [{ review: 'PRR_1' }, 'submitted'],
      [lost(), 'lost'],
    ] as const) {
      const { made, sent } = setup({ waits: 29_000, takes: 11_000, answers: [answer] });
      const went = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
      await vi.advanceTimersByTimeAsync(40_000);
      await expect(went).resolves.toMatchObject({ kind });
      expect(sent).toHaveLength(1);
      made.stop();
    }
  });
});

describe('a review of a comment whose answer was lost', () => {
  /** The review `press`es, on `GOES`, waits for its one comment. */
  const waiting = (given: Setup = {}) => {
    vi.useFakeTimers();
    const made = setup({ pending: pendingOn(HEAD, 1), goesWith: ONE_CHECKED, ...given });
    const press = made.made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    return { ...made, press };
  };

  test('waits, and goes by itself, as pressed, once GitHub is found to have the comment', async () => {
    const { made, press, sent, state, stands, followed, published, summary } = waiting({
      answers: [{ review: 'PRR_1' }],
    });
    expect(followed.ids).toEqual(['PRRC_1']);
    // It never said that it was on its way.
    expect(published.map((said) => said.state)).not.toContain('sending');
    expect(state()).toBe('waiting');
    expect(made.waitingOn('t1')).toBe(94);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(published.at(-1)).toMatchObject({
      state: 'waiting',
      review: { event: 'APPROVE', on: HEAD },
    });
    expect(sent).toEqual([]);
    expect(summary()).toMatchObject({ text: 'Ship it.', sent: null });
    stands();
    expect(state()).toBe('sending');
    expect(made.waitingOn('t1')).toBeUndefined();
    await expect(press).resolves.toMatchObject({ kind: 'submitted', event: 'APPROVE' });
    expect(sent).toMatchObject([{ kind: 'submitReview', head: HEAD }]);
    expect(followed.hears.size).toBe(0);
    expect(vi.getTimerCount()).toBe(1);
  });

  test('waits for each, those still on their way as it was pressed too', async () => {
    const { press, sent, state, stands } = waiting({
      goesWith: { left: 2 },
      answers: [{ review: 'PRR_1' }],
    });
    expect(state()).toBe('sending');
    stands({ left: 2, checking: ['PRRC_1'] });
    expect(state()).toBe('waiting');
    stands({ left: 1 });
    expect(state()).toBe('sending');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent).toEqual([]);
    stands();
    await expect(press).resolves.toMatchObject({ kind: 'submitted' });
  });

  test.each([
    ['wasn’t sent', { unsent: ['PRRC_1'] }, { why: 'unsent', comments: ['PRRC_1'] }],
    [
      'has an edit that wasn’t saved',
      { unsaved: ['PRRC_1'] },
      { why: 'unsaved', comments: ['PRRC_1'] },
    ],
    [
      'was deleted, and is still there',
      { undeleted: ['PRRC_9'] },
      { why: 'undeleted', comments: ['PRRC_9'] },
    ],
    ['can’t be told of', { unconfirmed: holding(2) }, { why: 'unconfirmed', comments: holding(2) }],
    [
      'wasn’t sent, though others can’t be told of',
      { unsent: ['PRRC_1'], unconfirmed: holding(2) },
      { why: 'unsent', comments: ['PRRC_1'] },
    ],
  ] as const)('never goes where one %s, then or later', async (_, not, why) => {
    const { made, press, sent, state, stands, summary, pressed, followed } = waiting();
    // Another may be looked for still.
    stands({ ...ONE_CHECKED, not });
    await expect(press).resolves.toMatchObject({
      kind: 'refused',
      refusal: { kind: 'comments', ...why },
    });
    expect(state()).toBeNull();
    expect(summary()).toMatchObject({ text: 'Ship it.', sent: null });
    expect(pressed.list()).toEqual([]);
    expect(followed.hears.size).toBe(0);
    // Pressed while it's so, it doesn't either.
    await expect(made.submit('t1', HEAD, 'APPROVE', 'Ship it.')).resolves.toMatchObject({
      refusal: { kind: 'comments' },
    });
    await vi.advanceTimersByTimeAsync(130_000);
    expect(sent).toEqual([]);
  });

  test.each([
    ['deleted', 'while it waits', ONE_CHECKED],
    ['changed', 'while it waits', ONE_CHECKED],
    ['deleted', 'once the comment is found, before it has left', {}],
  ] as const)('never goes with one the reader %s %s, and says so', async (why, _, now) => {
    const { press, sent, stands, summary } = waiting();
    stands(now);
    stands({ ...now, not: { [why]: ['PRRC_1'] } });
    await expect(press).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'comments', why, comments: ['PRRC_1'] },
    });
    expect(summary()).toMatchObject({ text: 'Ship it.', sent: null });
    stands();
    await vi.advanceTimersByTimeAsync(130_000);
    expect(sent).toEqual([]);
  });

  test('says which of what nobody can tell of are edits or deletes, not comments', async () => {
    const changes = new Map([
      ['PRRC_2', 'edit'],
      ['PRRC_3', 'delete'],
      ['PRRC_4', 'delete'],
      ['PRRC_9', 'delete'],
    ] as const);
    const comments = ['PRRC_1', 'PRRC_2', 'PRRC_3', 'PRRC_4'];
    const { press, stands, made } = waiting({ goesWith: { ...ONE_CHECKED, changes } });
    stands({ not: { unconfirmed: comments }, changes });
    const refusal = {
      kind: 'comments',
      why: 'unconfirmed',
      comments,
      edits: 1,
      deletes: 2,
    } as const;
    await expect(press).resolves.toEqual({ kind: 'refused', refusal });
    expect(approvalRefusal(refusal)).toBe('1 comment, 1 edit and 2 deletes aren’t confirmed.');
    stands({ left: 1, checking: ['PRRC_3'], changes });
    await expect(made.approve('t1', HEAD)).resolves.toEqual({
      kind: 'refused',
      why: '1 delete isn’t confirmed yet.',
    });
  });

  test('that never had to wait goes before what’s asked of one it has, but doesn’t come to wait for it', async () => {
    const answers = [{ review: 'PRR_1' }];
    for (const waits of [false, true]) {
      const { press, stands } = waiting({ goesWith: { left: 1 }, answers });
      const not = { deleted: ['PRRC_1'] };
      stands({ left: 1, not });
      stands({ ...(waits ? ONE_CHECKED : {}), not });
      await expect(press).resolves.toMatchObject(
        waits ? { refusal: { why: 'deleted', comments: ['PRRC_1'] } } : { kind: 'submitted' },
      );
    }
  });

  test('is taken back, and never goes, its summary kept', async () => {
    const { made, press, sent, state, stands, summary, pressed, followed } = waiting();
    expect(made.takeBack('t1')).toBe(true);
    expect(state()).toBeNull();
    await expect(press).resolves.toEqual({ kind: 'takenBack' });
    expect(summary()).toMatchObject({ text: 'Ship it.', sent: null });
    expect(pressed.list()).toEqual([]);
    expect(followed.hears.size).toBe(0);
    stands();
    await vi.advanceTimersByTimeAsync(130_000);
    expect(sent).toEqual([]);
    expect(made.takeBack('t1')).toBe(false);
  });

  test('is taken back once the comment is found too, until it leaves, and one that never waited as well', async () => {
    // It waits its turn, or has it, marked as sent, and hasn't left the account's queue.
    for (const queued of [{ turn: 1_000 }, { waits: 1_000 }]) {
      for (const goesWith of [ONE_CHECKED, {}]) {
        const { made, press, sent, stands, state, summary, pressed } = waiting({
          ...queued,
          goesWith,
          answers: [{ review: 'PRR_1' }],
        });
        stands();
        await vi.advanceTimersByTimeAsync(999);
        expect(state()).toBe('sending');
        expect(made.takeBack('t1')).toBe(true);
        await expect(press).resolves.toEqual({ kind: 'takenBack' });
        expect([state(), pressed.list(), sent]).toEqual([null, [], []]);
        expect(summary()).toMatchObject({ text: 'Ship it.', sent: null });
        await vi.advanceTimersByTimeAsync(1_000);
        expect(sent).toEqual([]);
        // The next press goes.
        const again = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
        await vi.advanceTimersByTimeAsync(1_000);
        await expect(again).resolves.toMatchObject({ kind: 'submitted' });
        expect(sent).toHaveLength(1);
      }
    }
  });

  test('can’t be taken back once it has left, nor once it’s over', async () => {
    const { made, press, stands, state, sent } = waiting({ takes: 1_000, answers: [{}] });
    stands();
    await vi.advanceTimersByTimeAsync(999);
    expect(sent).toHaveLength(1);
    expect(made.takeBack('t1')).toBe(false);
    expect(state()).toBe('sending');
    await vi.advanceTimersByTimeAsync(1);
    await expect(press).resolves.toMatchObject({ kind: 'submitted' });
    expect(made.takeBack('t1')).toBe(false);
    expect(made.takeBack('t9')).toBe(false);
  });

  test('is the one that’s going: another press meanwhile is refused', async () => {
    const { made, sent } = waiting();
    await expect(made.submit('t1', HEAD, 'COMMENT', 'Ship it.')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'busy', why: 'sending' },
    });
    expect(sent).toEqual([]);
    made.stop();
  });

  test('has 30 seconds from the comment’s answer, and two minutes in all', async () => {
    for (const [after, left] of [
      [50_000, 30_000],
      [100_000, 20_000],
    ] as const) {
      const { made, press, sent, state, stands } = waiting({ turn: 'never' });
      await vi.advanceTimersByTimeAsync(after);
      stands();
      await vi.advanceTimersByTimeAsync(left - 1);
      expect(state()).toBe('sending');
      await vi.advanceTimersByTimeAsync(1);
      await expect(press).resolves.toEqual({ kind: 'refused', refusal: { kind: 'late' } });
      expect(sent).toEqual([]);
      made.stop();
    }
    const { press, state } = waiting();
    await vi.advanceTimersByTimeAsync(119_999);
    expect(state()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    await expect(press).resolves.toEqual({ kind: 'refused', refusal: { kind: 'late' } });
  });

  test('never goes over two minutes after its press by the clock, where the computer slept', async () => {
    const { press, sent, stands } = waiting({ answers: [{ review: 'PRR_1' }] });
    vi.setSystemTime(Date.now() + 121_000);
    stands();
    await vi.advanceTimersByTimeAsync(0);
    await expect(press).resolves.toEqual({ kind: 'refused', refusal: { kind: 'late' } });
    expect(sent).toEqual([]);
  });

  test('is taken back as Lo quits, which a Lo started again says, and so is one that comes to wait then', async () => {
    for (const goesWith of [ONE_CHECKED, { left: 1 }]) {
      const { made, press, sent, stands, pressed } = waiting({ goesWith });
      made.stop();
      if (!('checking' in goesWith)) stands(ONE_CHECKED);
      await expect(press).resolves.toEqual({ kind: 'refused', refusal: { kind: 'quit' } });
      stands();
      await vi.advanceTimersByTimeAsync(130_000);
      expect(sent).toEqual([]);
      const again = setup({ pressed });
      again.made.resume();
      expect(again.published.at(-1)).toMatchObject({
        state: 'notSubmitted',
        review: { event: 'APPROVE', on: HEAD },
        refusal: { kind: 'quit' },
      });
    }
  });

  test.each([
    ['', ONE_CHECKED],
    [', nor does one behind another write', { left: 1 }],
  ])('never goes once its account is removed%s', async (_, goesWith) => {
    const { made, press, sent, state, stands, pressed } = waiting({ goesWith });
    // The comments hear of it first, and wait for nothing of it from then on.
    stands();
    made.forget('mira-chen');
    expect(state()).toBe('sending');
    made.forget('Rozed-Bot');
    await expect(press).resolves.toEqual({ kind: 'takenBack' });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([]);
    expect(state()).toBeNull();
    expect(pressed.list()).toEqual([]);
  });

  test('goes on though its window closes, and where it doesn’t go, the next window says so', async () => {
    const window = new TestWindow();
    const { press, stands, pressed, told } = waiting({ window });
    window.close();
    stands({ not: { unsent: ['PRRC_1'] } });
    await press;
    expect(told.times).toBe(1);
    expect(pressed.list()).toMatchObject([
      { event: 'APPROVE', refusal: { kind: 'comments', why: 'unsent', comments: ['PRRC_1'] } },
    ]);
  });

  test('isn’t an approval Lo gives to merge: that’s refused at once, and goes once the comment is found', async () => {
    const { made, sent, state, stands } = setup({
      pending: pendingOn(HEAD, 1),
      goesWith: ONE_CHECKED,
      answers: [{ review: 'PRR_1' }],
    });
    await expect(made.approve('t1', HEAD)).resolves.toEqual({
      kind: 'refused',
      why: `${howComments('checking', 1)}.`,
    });
    expect(state()).toBeNull();
    expect(sent).toEqual([]);
    stands();
    await expect(made.approve('t1', HEAD)).resolves.toEqual({ kind: 'approved' });
  });

  test('taken back, such an approval is refused, so nothing merges after it', async () => {
    vi.useFakeTimers();
    const { made, sent, state, pressed } = setup({ turn: 'never' });
    const approving = made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toBe('sending');
    expect(made.takeBack('t1')).toBe(true);
    const why = 'The approval was cancelled.';
    await expect(approving).resolves.toEqual({ kind: 'refused', why });
    expect([state(), pressed.list(), sent]).toEqual([null, [], []]);
  });
});

test('a verdict GitHub took has the merge status read again once that’s sure to count it, and a comment doesn’t', async () => {
  vi.useFakeTimers();
  for (const [event, says, yours, read] of [
    ['APPROVE', 'Fine.', undefined, [MERGE_FACTS.name]],
    ['COMMENT', 'Fine.', undefined, []],
    // Not sent, since the one before stands, which the window counts from now.
    ['APPROVE', '', 'APPROVED', [MERGE_FACTS.name]],
  ] as const) {
    const { made, due } = setup({ answers: [{ review: 'PRR_1' }], yours: () => yours });
    await made.submit('t1', HEAD, event, says);
    await vi.advanceTimersByTimeAsync(CATCHES_UP);
    expect(due).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(due).toEqual(read);
  }
});

/** What GitHub refuses a review of a repository that was archived with, and what Lo says of it. */
const ARCHIVED: Answer = { refusal: 'other', message: 'Repository was archived' };
const REFUSED = { kind: 'github', message: 'GitHub refused it: Repository was archived.' };

/** An approval of #94 GitHub refused once its window had closed, with `front` on screen since. */
async function refusedUnheard(front?: string): Promise<ReturnType<typeof setup>> {
  const window = new TestWindow();
  const given = setup({ window, front, answers: [ARCHIVED] });
  const went = given.made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
  window.close();
  await went;
  return given;
}

describe('a review pressed as Lo quits', () => {
  test('still goes, and leaves nothing for a Lo started again', async () => {
    const { made, sent, summary, pressed } = setup({
      pending: pendingOn(HEAD),
      answers: [{ review: 'PRR_1' }],
      turn: 'held',
    });
    const went = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    expect(pressed.list()).toMatchObject([{ event: 'APPROVE', on: HEAD }]);
    made.stop();
    await expect(went).resolves.toMatchObject({ kind: 'submitted', event: 'APPROVE' });
    expect(sent).toHaveLength(1);
    expect(summary()).toBeUndefined();
    expect(pressed.list()).toEqual([]);
  });

  test('that never went is said by a Lo started again, once, its summary kept', async () => {
    const kept = new Map<string, SummaryDraft>();
    const first = setup({ kept, turn: 'never' });
    void first.made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    first.made.stop();
    const { pressed } = first;
    const again = setup({ kept, pressed, answers: [{ review: 'PRR_2' }] });
    again.made.resume();
    const stands = {
      review: { event: 'APPROVE', on: HEAD },
      refusal: { kind: 'quit' },
    };
    expect(again.published.at(-1)).toMatchObject({ state: 'notSubmitted', ...stands });
    await expect(again.made.dialog('t1')).resolves.toMatchObject({
      summary: { text: 'Ship it.' },
      submitting: 'notSubmitted',
      ...stands,
    });
    expect(again.sent).toEqual([]);
    const later = setup({ kept, pressed });
    later.made.resume();
    expect(later.state()).toBeNull();
    // Pressed again, it goes.
    await again.made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    expect(again.sent).toHaveLength(1);
    expect(again.published.at(-1)).toMatchObject({ state: null, review: null, refusal: null });
  });

  test('that never went is kept until a tab of its pull request is told, over later starts of Lo', async () => {
    const first = setup({ pending: pendingOn(HEAD), holds: new Error('Aborted.'), turn: 'held' });
    const went = first.made.submit('t1', HEAD, 'APPROVE', '');
    first.made.stop();
    // What it met on its way was Lo quitting.
    await expect(went).resolves.toEqual({ kind: 'refused', refusal: { kind: 'quit' } });
    const { pressed } = first;
    const elsewhere = setup({ pressed, view: info({ number: 7 }) });
    elsewhere.made.resume();
    expect(elsewhere.state()).toBeNull();
    expect(pressed.list()).toHaveLength(1);
    const again = setup({ pressed });
    again.made.resume();
    expect(again.published.at(-1)).toMatchObject({
      state: 'notSubmitted',
      review: { event: 'APPROVE', on: HEAD },
      refusal: { kind: 'quit' },
    });
    await again.made.dialog('t1');
    expect(pressed.list()).toEqual([]);
  });

  test('that GitHub refused once the window had gone is said by a Lo started again, with why', async () => {
    const kept = new Map<string, SummaryDraft>();
    const first = setup({ kept, turn: 'held', answers: [ARCHIVED] });
    const went = first.made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Fix it.');
    first.made.stop();
    await expect(went).resolves.toEqual({ kind: 'refused', refusal: REFUSED });
    const again = setup({ kept, pressed: first.pressed });
    again.made.resume();
    expect(again.published.at(-1)).toMatchObject({
      state: 'notSubmitted',
      review: { event: 'REQUEST_CHANGES', on: HEAD },
      refusal: REFUSED,
    });
    expect(again.summary()).toMatchObject({ text: 'Fix it.', sent: null });
  });

  test('that GitHub refused with no window open is said by the next one, or by a Lo started again', async () => {
    const { made, pressed } = await refusedUnheard();
    const stands = { review: { event: 'APPROVE', on: HEAD }, refusal: REFUSED };
    expect(pressed.list()).toMatchObject([{ event: 'APPROVE', refusal: REFUSED }]);
    // Followed again with no window to hear it, it's kept.
    made.follow('t1');
    expect(pressed.list()).toHaveLength(1);
    await expect(made.dialog('t1')).resolves.toMatchObject({
      submitting: 'notSubmitted',
      ...stands,
    });
    expect(pressed.list()).toEqual([]);
  });

  test('whose window closed on its way shows as on its way in the next, which hears that it didn’t go', async () => {
    const window = new TestWindow();
    const { made, published, told, pressed } = setup({ window, turn: 'held', answers: [ARCHIVED] });
    const went = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    window.close();
    const pressing = { event: 'APPROVE', on: HEAD };
    await expect(made.dialog('t1')).resolves.toMatchObject({
      submitting: 'sending',
      review: pressing,
    });
    await went;
    expect(published.at(-1)).toMatchObject({
      state: 'notSubmitted',
      review: pressing,
      refusal: REFUSED,
    });
    // Kept until a window has asked, as it's told to.
    expect(told.times).toBe(1);
    expect(pressed.list()).toMatchObject([{ event: 'APPROVE', refusal: REFUSED }]);
  });

  test('that GitHub refused once its page had crashed is said once, by the page loaded in its place', async () => {
    const window = new TestWindow();
    const { made, told } = setup({ window, front: 't7', turn: 'held', answers: [ARCHIVED] });
    const went = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    window.crash();
    window.load();
    // The window is there, with a page that listens, though not the one that pressed it.
    expect(window.page().listening()).toBe(true);
    expect(made.unsaid()).toBeNull();
    await went;
    expect(told.times).toBe(1);
    expect(made.unsaid()).toMatchObject({
      review: { event: 'APPROVE', on: HEAD },
      refusal: REFUSED,
    });
    expect(made.unsaid()).toBeNull();
  });

  test('whose answer was lost, and that Lo doesn’t find once its window has closed, is kept until it’s said', async () => {
    vi.useFakeTimers();
    const kept = new Map<string, SummaryDraft>();
    const window = new TestWindow();
    const { made, published, pressed } = setup({ kept, window, answers: [lost()] });
    await made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    window.close();
    await vi.advanceTimersByTimeAsync(CATCHES_UP);
    const stands = {
      state: 'notSubmitted',
      review: { event: 'APPROVE', on: HEAD },
      refusal: { kind: 'unanswered' },
    };
    expect(published.at(-1)).toMatchObject(stands);
    expect(pressed.list()).toMatchObject([{ refusal: { kind: 'unanswered' } }]);
    made.stop();
    const again = setup({ kept, pressed });
    again.made.resume();
    expect(again.published.at(-1)).toMatchObject(stands);
  });

  test('that didn’t go is said once by the next window to ask, or by the header on screen', async () => {
    const { made } = await refusedUnheard('t7');
    expect(made.unsaid()).toEqual({
      pull: { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 },
      as: 'rozed-bot',
      review: { event: 'APPROVE', on: HEAD },
      refusal: REFUSED,
    });
    expect(made.unsaid()).toBeNull();
    // Its header says it all the same, once it's shown.
    await expect(made.dialog('t1')).resolves.toMatchObject({ submitting: 'notSubmitted' });
    const shown = await refusedUnheard();
    expect(shown.made.unsaid()).toBeNull();
    expect(shown.pressed.list()).toEqual([]);
  });

  test('whose answer was lost, and that Lo can’t tell of, is said once by the next window, and looked for again by a later Lo', async () => {
    vi.useFakeTimers();
    const window = new TestWindow();
    const { made, published, told, pressed } = setup({
      window,
      front: 't7',
      answers: [lost()],
      reads: [new Error('Offline.')],
    });
    await made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    // Its own page says it, for as long as it's there.
    expect(published.at(-1)).toMatchObject({ state: 'checking', untold: false });
    window.close();
    await expect(made.dialog('t1')).resolves.toMatchObject({ untold: true });
    // It looks three times.
    await vi.advanceTimersByTimeAsync(10_000 + 2 * 30_000);
    // Whoever hears it leaves it to the window that's asked to say it.
    expect(published.at(-1)).toMatchObject({ state: 'unknown', untold: true });
    expect(told.times).toBe(1);
    expect(made.unsaid()).toEqual({
      pull: { kind: 'pull', owner: 'rozed-dev', repo: 'e2e', number: 94 },
      as: 'rozed-bot',
      review: { event: 'APPROVE', on: HEAD },
      refusal: null,
    });
    expect(made.unsaid()).toBeNull();
    expect(pressed.list()).toMatchObject([{ event: 'APPROVE', refusal: undefined }]);
  });

  test('is handed out alone, and those after it are kept until they’re asked for', async () => {
    const { made, pressed } = await refusedUnheard('t7');
    for (const number of [95, 96]) {
      const pull = new PullRef('rozed-dev', 'e2e', number);
      pressed.keep('rozed-bot', pull, { event: 'APPROVE', on: HEAD, pending: undefined });
      pressed.refused('rozed-bot', pull, { kind: 'late' });
    }
    const said = [made.unsaid()];
    expect(pressed.list()).toHaveLength(2);
    said.push(made.unsaid(), made.unsaid());
    expect(new Set(said.map((each) => each?.pull.number))).toEqual(new Set([94, 95, 96]));
    expect(made.unsaid()).toBeNull();
  });

  test('is forgotten with its account', async () => {
    const { made, pressed } = setup({ turn: 'never' });
    void made.submit('t1', HEAD, 'APPROVE', '');
    made.forget('Rozed-Bot');
    expect(pressed.list()).toEqual([]);
  });

  test('that approve and ship asked for, still in the queue as its account is removed, says so', async () => {
    vi.useFakeTimers();
    const { made, sent } = setup({ turn: 'never' });
    const approving = made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(0);
    made.forget('Rozed-Bot');
    await expect(approving).resolves.toEqual({
      kind: 'refused',
      why: 'The account was removed.',
    });
    expect(sent).toEqual([]);
  });

  test('looked for as its account is removed, stands in nobody’s way once it’s signed in again', async () => {
    vi.useFakeTimers();
    const kept = new Map<string, SummaryDraft>();
    const { made, state, sent } = setup({ answers: [lost(), {}], kept });
    const approving = made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toBe('checking');
    made.forget('Rozed-Bot');
    kept.clear();
    await expect(approving).resolves.toMatchObject({ kind: 'unknown' });
    made.follow('t1');
    expect(state()).toBeNull();
    const again = await made.submit('t1', HEAD, 'COMMENT', 'Again.');
    expect(again).toMatchObject({ kind: 'submitted' });
    expect(sent).toHaveLength(2);
  });

  test('still on its way as its account is removed, stands in the way only until its answer is lost', async () => {
    vi.useFakeTimers();
    const kept = new Map<string, SummaryDraft>();
    const { made, sent } = setup({ answers: [lost(), {}], kept, takes: 1_000 });
    const approving = made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(500);
    made.forget('Rozed-Bot');
    kept.clear();
    const press = () => made.submit('t1', HEAD, 'COMMENT', 'Again.');
    await expect(press()).resolves.toMatchObject({ refusal: { kind: 'busy' } });
    await vi.advanceTimersByTimeAsync(500);
    await expect(approving).resolves.toMatchObject({ kind: 'unknown' });
    const again = press();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(again).resolves.toMatchObject({ kind: 'submitted' });
    expect(sent).toHaveLength(2);
  });

  test.each([
    ['forward', 3_600_000],
    ['back', -3_600_000],
  ])(
    'and lost, isn’t said not to be submitted sooner or later for a clock set %s',
    async (_, by) => {
      vi.useFakeTimers();
      const { made, state, readAt } = setup({ answers: [lost()], takes: 1_000 });
      const sending = made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
      await vi.advanceTimersByTimeAsync(500);
      vi.setSystemTime(Date.now() + by);
      await vi.advanceTimersByTimeAsync(500);
      await expect(sending).resolves.toEqual({ kind: 'lost' });
      await vi.advanceTimersByTimeAsync(CATCHES_UP - 1);
      expect(readAt.length).toBeGreaterThan(0);
      expect(state()).toBe('checking');
      await vi.advanceTimersByTimeAsync(1);
      expect(state()).toBe('notSubmitted');
    },
  );
});

test('a review is found by its pending review, or else by when it was submitted, its summary and verdict', () => {
  const at = Date.parse('2026-11-13T10:00:10Z');
  const asked = { event: 'COMMENT' as const, pending: undefined };
  const one = review({ submittedAt: '2026-11-13T10:00:06Z' });
  const found = { event: 'COMMENT', on: HEAD, id: one.id };
  expect(submittedAmong([one], 'Reads well.', at, asked)).toEqual(found);
  expect(submittedAmong([one], 'Reads well.', at + 5_000, asked)).toBeUndefined();
  expect(submittedAmong([one], 'Other words', at, asked)).toBeUndefined();
  expect(
    submittedAmong([one], 'Reads well.', at, { event: 'APPROVE', pending: undefined }),
  ).toBeUndefined();
  // A blank summary leaves a summary written on GitHub's page.
  expect(submittedAmong([one], ' ', at, asked)).toEqual(found);
  const pending = { event: 'COMMENT' as const, pending: 'PRR_1' };
  expect(submittedAmong([one], 'Reads well.', at, pending)).toBeUndefined();
  expect(
    submittedAmong([review({ id: 'PRR_1', state: 'DISMISSED', body: '' })], 'x', at, pending),
  ).toEqual({ event: null, on: HEAD, id: 'PRR_1' });
});

test('a comment is unseen unless it was listed, by either ID, whatever was counted', () => {
  const written = new Set(['PRRC_4']);
  const of = (held: string[], count: number, ids: string[] = []) =>
    unseen(held, { count, ids }, written);
  expect(of(holding(3), 3, holding(3))).toBe(0);
  expect(of(holding(3), 3)).toBe(3);
  expect(of(holding(2), 3, ['PRRC_1'])).toBe(1);
  expect(of(['PRRC_9'], 1, ['PRRC_1'])).toBe(1);
  expect(of(['PRRC_1', 'PRRC_4'], 1, ['PRRC_1'])).toBe(0);
  expect(of(['PRRC_1', 'PRRC_4', 'PRRC_9'], 3, ['PRRC_1'])).toBe(1);
  // More than were counted, though each is listed by now.
  expect(of(holding(3), 2, holding(3))).toBe(1);
});

test('a closed tab’s summary never replaces one written since', () => {
  const { made, summary } = setup({ writes: (view) => view !== 't1' });
  expect(() => made.draft('t1', 'rozed-bot', 'Older.')).toThrow('in another tab since');
  expect(summary()).toBeUndefined();
});

describe('a view switched to another account', () => {
  test('keeps the summary as the account’s that wrote it, and submits nothing as it', async () => {
    const kept = new Map<string, SummaryDraft>();
    const { made, sent } = setup({
      view: info({ acting: { kind: 'account', login: 'elle-kzn' }, acted: ['rozed-bot'] }),
      kept,
    });
    const texts = () => [...kept].map(([each, { text }]) => [each.split('|')[0], text]);
    made.draft('t1', 'rozed-bot', 'As rozed-bot.');
    made.draft('t1', 'elle-kzn', 'As elle-kzn.');
    expect(texts()).toEqual([
      ['rozed-bot', 'As rozed-bot.'],
      ['elle-kzn', 'As elle-kzn.'],
    ]);
    const changed = new IpcError('account', ACCOUNT_CHANGED);
    await expect(
      made.keeping('t1', 'rozed-bot', 'Submitted too late.', () => Promise.reject(changed)),
    ).rejects.toBe(changed);
    expect(texts()[0]).toEqual(['rozed-bot', 'Submitted too late.']);
    expect(sent).toEqual([]);
    expect(() => made.draft('t1', 'tess-okafor', 'x')).toThrow('tess-okafor');
  });

  test('says whether a summary is kept of the account it had, which a run has none of', () => {
    const acting = { kind: 'account', login: 'elle-kzn' } as const;
    const { made } = setup({ view: info({ acting, acted: ['rozed-bot'] }) });
    made.draft('t1', 'rozed-bot', 'As rozed-bot.');
    expect(made.kept('t1', 'rozed-bot')).toBe(true);
    expect(made.kept('t1', 'elle-kzn')).toBe(false);
    made.draft('t1', 'rozed-bot', ' ');
    expect(made.kept('t1', 'rozed-bot')).toBe(false);
    expect(() => made.kept('t1', 'tess-okafor')).toThrow('tess-okafor');
  });
});

describe('approving, as approve and ship does', () => {
  test('approves the revision on screen, with the summary kept, which then goes', async () => {
    const { made, sent, summary, summaries, published } = setup({
      answers: [{ review: 'PRR_3' }],
    });
    for (const typed of ['S', 'Ship it.']) made.draft('t1', 'rozed-bot', typed);
    expect(made.summaryOf('t1')).toBe('text');
    // Said once: what's typed next is still one.
    expect(summaries).toEqual([`rozed-bot on ${PULL.toString()}`]);
    await expect(made.approve('t1', HEAD.toUpperCase())).resolves.toEqual({ kind: 'approved' });
    expect(sent).toEqual([
      {
        kind: 'review',
        head: HEAD,
        variables: {
          pullRequestId: 'PR_94',
          commitOID: HEAD,
          event: 'APPROVE',
          body: 'Ship it.',
          threads: undefined,
        },
      },
    ]);
    expect(summary()).toBeUndefined();
    expect(summaries).toHaveLength(2);
    expect(published.at(-1)).toMatchObject({
      state: null,
      submitted: { event: 'APPROVE', on: HEAD },
    });
  });

  test('submits your pending review on that revision as the approval', async () => {
    const { made, sent } = setup({ pending: pendingOn(HEAD), answers: [{ review: 'PRR_1' }] });
    await expect(made.approve('t1', HEAD)).resolves.toEqual({ kind: 'approved' });
    expect(sent).toEqual([
      {
        kind: 'submitReview',
        head: HEAD,
        variables: { pullRequestReviewId: 'PRR_1', event: 'APPROVE', body: undefined },
      },
    ]);
  });

  test('taken back by who asked, it never goes, whatever it waits for by then, and is over at once', async () => {
    vi.useFakeTimers();
    const why = 'The approval was cancelled.';
    // Waiting for its turn, in its turn, and before what's needed for that has been read.
    for (const [given, after] of [
      [{ turn: 'never' }, 0],
      [{ waits: 1_000 }, 500],
      [{}, undefined],
    ] as [Setup, number | undefined][]) {
      const { made, sent, state, pressed } = setup({ ...given, answers: [{ review: 'PRR_3' }] });
      const taken = new AbortController();
      const approving = made.approve('t1', HEAD, { signal: taken.signal });
      if (after !== undefined) await vi.advanceTimersByTimeAsync(after);
      expect(state()).toBe(after === undefined ? null : 'sending');
      taken.abort();
      await vi.advanceTimersByTimeAsync(0);
      await expect(approving).resolves.toEqual({ kind: 'refused', why });
      expect([state(), pressed.list()]).toEqual([null, []]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sent).toEqual([]);
    }
  });

  test('taken back by who asked once it left, it goes on, as GitHub answers it', async () => {
    vi.useFakeTimers();
    const { made, sent, state } = setup({ takes: 1_000, answers: [{ review: 'PRR_3' }] });
    const taken = new AbortController();
    const approving = made.approve('t1', HEAD, { signal: taken.signal });
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toHaveLength(1);
    taken.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toBe('sending');
    await vi.advanceTimersByTimeAsync(500);
    await expect(approving).resolves.toEqual({ kind: 'approved' });
  });

  test('one told right before it goes that it may not approves nothing, and says why', async () => {
    const { made, sent } = setup({ answers: [{ review: 'PRR_3' }] });
    await expect(made.approve('t1', HEAD, { going: tooLate })).resolves.toEqual({
      kind: 'refused',
      why: 'Too late.',
    });
    expect(sent).toEqual([]);
  });

  test('a push GitHub has that the reader didn’t see approves nothing', async () => {
    const { made, sent, state } = setup({ latest: OLDER });
    await expect(made.approve('t1', HEAD)).resolves.toMatchObject({ kind: 'refused' });
    expect(sent).toEqual([]);
    expect(state()).toBeNull();
  });

  test('your own pull request, a pending review on another revision, a view acting as nobody, or a run approve nothing', async () => {
    const cases = [
      setup({ author: 'rozed-bot' }),
      setup({ pending: pendingOn(OLDER) }),
      setup({ view: info({ acting: { kind: 'anonymous' } }) }),
      setup({ view: info({ run: [82, 83] }) }),
    ];
    for (const each of cases) {
      await expect(each.made.approve('t1', HEAD)).resolves.toMatchObject({ kind: 'refused' });
      expect(each.sent).toEqual([]);
    }
  });

  test('a summary holding a file that may still be on its way in isn’t sent from here, nor is a review a comment that waits for one goes in', async () => {
    const own = setup();
    own.made.draft('t1', 'rozed-bot', 'See ![shot](lo-upload:0123456789abcdef)');
    expect(own.made.summaryOf('t1')).toBe('uploading');
    const waiting = setup({ pending: pendingOn(HEAD, 1), uploading: true });
    for (const [{ made, sent }, why] of [
      [own, 'A file in your summary is still uploading.'],
      [waiting, 'A file is still uploading.'],
    ] as const) {
      expect(made.uploading('t1')).toBe(why);
      await expect(made.approve('t1', HEAD)).resolves.toEqual({ kind: 'refused', why });
      expect(sent).toEqual([]);
    }
  });

  test('a lost answer resolves once a read of your reviews finds the approval, and nothing goes meanwhile', async () => {
    vi.useFakeTimers();
    const { made, sent } = setup({
      answers: [lost()],
      reads: [{ reviews: [review({ state: 'APPROVED', body: 'Ship it.' })], ahead: 0 }],
    });
    made.draft('t1', 'rozed-bot', 'Ship it.');
    let approved: unknown;
    void made.approve('t1', HEAD).then((answer) => (approved = answer));
    await vi.advanceTimersByTimeAsync(0);
    expect(approved).toBeUndefined();
    await expect(made.approve('t1', HEAD)).resolves.toMatchObject({ kind: 'refused' });
    await expect(made.submit('t1', HEAD, 'APPROVE', 'Ship it.')).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'busy', why: 'checking' },
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(approved).toEqual({ kind: 'approved' });
    expect(sent).toHaveLength(1);
  });

  test('a lost answer Lo can’t tell of is the merge’s to say, until the dialog asks for another look', async () => {
    vi.useFakeTimers();
    const { made, published, told } = setup({
      answers: [lost()],
      reads: [new GithubError({ kind: 'notFound', message: 'gone' })],
    });
    void made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(published.at(-1)).toMatchObject({ state: 'unknown', untold: false });
    expect(told.times).toBe(0);
    made.check('t1');
    // From then on, not only once it's done looking.
    expect(published.at(-1)).toMatchObject({ state: 'checking', untold: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(published.at(-1)).toMatchObject({ state: 'unknown', untold: true });
    expect(told.times).toBe(1);
  });

  test('a lost answer found not submitted approves nothing, but not before GitHub would show it, and Lo quitting leaves it unknown', async () => {
    vi.useFakeTimers();
    const missing = setup({
      answers: [lost(), { review: 'PRR_4' }],
      reads: [{ reviews: [], ahead: 0 }],
    });
    const notFound = missing.made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(10_000);
    // One read that doesn't show it yet, and GitHub may have it: nothing goes.
    expect(missing.readAt).toHaveLength(1);
    await expect(missing.made.approve('t1', HEAD)).resolves.toMatchObject({ kind: 'refused' });
    expect(missing.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(CATCHES_UP - 10_000);
    await expect(notFound).resolves.toMatchObject({ kind: 'refused' });
    await expect(missing.made.approve('t1', HEAD)).resolves.toEqual({ kind: 'approved' });
    const quitting = setup({ answers: [lost()] });
    const unknown = quitting.made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(0);
    quitting.made.stop();
    await expect(unknown).resolves.toMatchObject({ kind: 'unknown' });
  });

  test('one that didn’t go is for who asked to say, and nothing else says it, with no window open either', async () => {
    vi.useFakeTimers();
    const refusal = { refusal: 'other', message: 'Repository was archived' } as const;
    // GitHub refused it, it was too late as it went, or no read ever shows it.
    const cases: [Setup, Partial<Approving>, string][] = [
      [{ answers: [refusal] }, {}, 'GitHub refused it: Repository was archived.'],
      [{}, { going: tooLate }, 'Too late.'],
      [{ answers: [lost()] }, {}, 'GitHub didn’t respond.'],
    ];
    for (const [given, how, why] of cases) {
      const window = new TestWindow();
      window.close();
      const { made, published, pressed, told } = setup({ ...given, window });
      const went = made.approve('t1', HEAD, how);
      await vi.advanceTimersByTimeAsync(CATCHES_UP);
      await expect(went).resolves.toEqual({ kind: 'refused', why });
      expect(published.at(-1)).toMatchObject({ state: null, review: null });
      expect(published.filter((each) => each.refusal !== null)).toEqual([]);
      expect([pressed.list(), told.times]).toEqual([[], 0]);
    }
  });

  test('one Lo quit before is for who asked to say, and one that may have gone is looked for', async () => {
    vi.useFakeTimers();
    const waiting = setup({ turn: 'never' });
    void waiting.made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(0);
    waiting.made.stop();
    expect(waiting.pressed.list()).toEqual([]);

    const kept = new Map<string, SummaryDraft>();
    const gone = setup({ kept, answers: [lost()] });
    void gone.made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(0);
    gone.made.stop();
    const again = setup({ kept, pressed: gone.pressed });
    again.made.resume();
    expect(again.made.unsure('rozed-bot', PULL)).toBe(true);
    await vi.advanceTimersByTimeAsync(CATCHES_UP);
    expect(again.published.at(-1)).toMatchObject({
      state: 'notSubmitted',
      review: { event: 'APPROVE', on: HEAD },
      refusal: { kind: 'unanswered' },
    });
  });

  test('one Lo can’t tell is looked for again once asked, and heard then', async () => {
    vi.useFakeTimers();
    const offline = new GithubError({ kind: 'network', failure: 'offline', message: 'ENOTFOUND' });
    const { made, sent } = setup({
      answers: [lost()],
      reads: [offline, offline, offline, { reviews: [review({ state: 'APPROVED' })], ahead: 0 }],
    });
    const unknown = made.approve('t1', HEAD);
    expect(made.look('rozed-bot', PULL)).toBe(false);
    await vi.advanceTimersByTimeAsync(70_000);
    await expect(unknown).resolves.toMatchObject({ kind: 'unknown' });
    const settled = made.settled('rozed-bot', PULL);
    expect(made.look('rozed-bot', PULL)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    await expect(settled).resolves.toEqual({ kind: 'approved' });
    expect(sent).toHaveLength(1);
  });

  test('one looked for again from the dialog is said there where it isn’t found', async () => {
    vi.useFakeTimers();
    const refused = new GithubError({ kind: 'notFound', message: 'gone' });
    const { made, published, state } = setup({
      answers: [lost()],
      reads: [refused, { reviews: [], ahead: 0 }],
    });
    void made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(CATCHES_UP);
    expect(state()).toBe('unknown');
    expect(made.check('t1')).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(published.at(-1)).toMatchObject({
      state: 'notSubmitted',
      refusal: { kind: 'unanswered' },
    });
  });
});

/** Your verdicts, once your approval, `PRR_3`, is `state`, and `later` came after it. */
function approvalAs(state: string, ...later: string[]): Verdict[] {
  const after = later.map((each, at) => ({ id: `PRR_${at + 4}`, state: each }));
  return [{ id: 'PRR_2', state: 'DISMISSED' }, { id: 'PRR_3', state }, ...after];
}

/** An approval of `HEAD` GitHub took just now, as it's kept. */
function approval(): Taken {
  return { id: 'PRR_3', state: 'APPROVED', head: HEAD, at: Date.now(), was: new Set(['']) };
}

describe('an approval GitHub took', () => {
  test('is never given again, until GitHub says it was dismissed', async () => {
    vi.useFakeTimers();
    let yours: string | undefined;
    const answers = [{ review: 'PRR_3' }, { review: 'PRR_4' }];
    const { made, sent, readAt } = setup({
      answers,
      yours: () => yours,
      // It doesn't show the first of these, and then the approval as it was given, and dismissed.
      verdicts: [[], approvalAs('APPROVED'), approvalAs('DISMISSED')],
    });
    await expect(made.approve('t1', HEAD)).resolves.toEqual({ kind: 'approved' });
    // Not shown yet, or shown, then and later: neither from the merge panel, nor from the dialog with
    // nothing in it.
    for (const [said, wait] of [
      [undefined, 1_000],
      ['APPROVED', 1_000],
      ['APPROVED', CATCHES_UP],
      [undefined, 1_000],
    ] as const) {
      yours = said;
      await vi.advanceTimersByTimeAsync(wait);
      await expect(made.approve('t1', HEAD)).resolves.toEqual({ kind: 'approved' });
      await vi.advanceTimersByTimeAsync(1);
      await expect(made.submit('t1', HEAD, 'APPROVE', ' ')).resolves.toEqual({
        kind: 'refused',
        refusal: { kind: 'approved' },
      });
    }
    expect(sent).toHaveLength(1);
    expect(readAt).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await expect(made.approve('t1', HEAD)).resolves.toEqual({ kind: 'approved' });
    expect(sent).toHaveLength(2);
  });

  test('goes again with a summary written since, from approve and merge as from the dialog', async () => {
    const { made, sent, summary } = setup({
      answers: [{ review: 'PRR_3' }, { review: 'PRR_4' }],
      yours: () => 'APPROVED',
    });
    await expect(made.approve('t1', HEAD)).resolves.toEqual({ kind: 'approved' });
    expect(sent).toEqual([]);
    made.draft('t1', 'rozed-bot', 'Still good.');
    await expect(made.approve('t1', HEAD)).resolves.toEqual({ kind: 'approved' });
    expect(sent).toMatchObject([{ variables: { event: 'APPROVE', body: 'Still good.' } }]);
    expect(summary()).toBeUndefined();
  });

  test('goes again with pending comments and no summary, which are published with it', async () => {
    const pending = pendingOn(HEAD, 1);
    const answers = [{ review: 'PRR_1' }];
    const { made, sent } = setup({ pending, answers, yours: () => 'APPROVED' });
    await expect(made.submit('t1', HEAD, 'APPROVE', '')).resolves.toMatchObject({
      kind: 'submitted',
    });
    expect(sent).toMatchObject([{ kind: 'submitReview', variables: { event: 'APPROVE' } }]);
  });

  test('pressed again, and taken back while Lo asks GitHub whether it stands, leaves the review after it on its way', async () => {
    vi.useFakeTimers();
    const { promise: stands, resolve: says } = Promise.withResolvers<Verdict[]>();
    const answers = [{ review: 'PRR_3' }, { review: 'PRR_4' }];
    const { made, sent, state } = setup({ takes: 1_000, answers, verdicts: [stands] });
    void made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(CATCHES_UP + 2_000);
    const again = made.submit('t1', HEAD, 'APPROVE', '');
    await vi.advanceTimersByTimeAsync(0);
    expect(made.takeBack('t1')).toBe(true);
    await expect(again).resolves.toEqual({ kind: 'takenBack' });
    void made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
    await vi.advanceTimersByTimeAsync(500);
    says(approvalAs('APPROVED'));
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toBe('sending');
    await vi.advanceTimersByTimeAsync(500);
    expect([sent.length, state()]).toEqual([2, null]);
  });

  test('is no failure as it’s pressed again: with its window closed, nobody is told of one', async () => {
    const window = new TestWindow();
    const { made, sent, state, pressed, told } = setup({ window, yours: () => 'APPROVED' });
    const press = made.submit('t1', HEAD, 'APPROVE', '');
    window.close();
    await expect(press).resolves.toEqual({ kind: 'refused', refusal: { kind: 'approved' } });
    expect([sent, state(), pressed.list(), told.times]).toEqual([[], null, [], 0]);
  });

  test('is what approve and merge goes on from once it’s in, and while it’s on its way, that’s refused', async () => {
    vi.useFakeTimers();
    const { made, sent, summary } = setup({ takes: 1_000, answers: [{ review: 'PRR_3' }] });
    void made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    await vi.advanceTimersByTimeAsync(500);
    await expect(made.approve('t1', HEAD)).resolves.toEqual({
      kind: 'refused',
      why: 'Your last review is still being submitted.',
    });
    await vi.advanceTimersByTimeAsync(500);
    await expect(made.approve('t1', HEAD)).resolves.toEqual({ kind: 'approved' });
    // Its summary went with it, and never again.
    expect(sent).toHaveLength(1);
    expect(summary()).toBeUndefined();
  });

  test.each<[string, Setup, ReviewEvent, (made: Submitter) => void]>([
    ['it’s in', { takes: 1_000, answers: [{ review: 'PRR_3' }] }, 'APPROVE', () => undefined],
    ['GitHub refused it', { takes: 1_000, answers: [ARCHIVED] }, 'COMMENT', () => undefined],
    ['it’s taken back', { waits: 1_000 }, 'APPROVE', (made) => void made.takeBack('t1')],
    [
      'it’s taken back as it waits for a comment',
      { pending: pendingOn(HEAD, 1), goesWith: ONE_CHECKED },
      'REQUEST_CHANGES',
      (made) => void made.takeBack('t1'),
    ],
  ])('is on its way until %s, and whoever asks hears of both', async (_, given, event, ends) => {
    vi.useFakeTimers();
    const { made, approvals } = setup(given);
    const press = made.submit('t1', HEAD, event, 'Ship it.');
    await vi.advanceTimersByTimeAsync(500);
    expect(made.onItsWay('rozed-bot', PULL)).toBe(event);
    expect(made.onItsWay('elle-kzn', PULL)).toBeUndefined();
    expect(approvals).toEqual([`rozed-bot on ${PULL.toString()}`]);
    ends(made);
    await vi.advanceTimersByTimeAsync(500);
    await press;
    expect(made.onItsWay('rozed-bot', PULL)).toBeUndefined();
    expect(approvals).toHaveLength(2);
  });

  test('goes once, though it’s in while Lo reads the pull request for an approve and merge pressed before', async () => {
    vi.useFakeTimers();
    const answers = [{ review: 'PRR_3' }, { review: 'PRR_4' }];
    const { made, sent, details } = setup({ takes: 1_000, reading: 1_000, answers });
    void made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    await vi.advanceTimersByTimeAsync(500);
    details.closed = true;
    const merges = made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toHaveLength(1);
    await expect(merges).resolves.toMatchObject({ kind: 'refused' });
  });

  test('is the dialog’s to take back until it leaves, though approve and merge was pressed beside it', async () => {
    vi.useFakeTimers();
    const { made, sent, state } = setup({ waits: 1_000, answers: [{ review: 'PRR_3' }] });
    const press = made.submit('t1', HEAD, 'APPROVE', 'Ship it.');
    await vi.advanceTimersByTimeAsync(500);
    await expect(made.approve('t1', HEAD)).resolves.toMatchObject({ kind: 'refused' });
    expect(made.takeBack('t1')).toBe(true);
    await expect(press).resolves.toEqual({ kind: 'takenBack' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect([sent, state()]).toEqual([[], null]);
  });

  test('is asked about once for each late read that shows none of yours, and says so once dismissed', async () => {
    vi.useFakeTimers();
    const offline = new GithubError({ kind: 'network', failure: 'offline', message: 'ENOTFOUND' });
    // Dismissed, but given before this one was, which GitHub doesn't show yet.
    const older = { id: 'PRR_2', state: 'DISMISSED' };
    const { made, approvals, readAt } = setup({
      answers: [{ review: 'PRR_3' }],
      verdicts: [offline, [older], approvalAs('DISMISSED')],
    });
    const given = (after: number) => approves(made, facts(undefined, { after }));
    await made.approve('t1', HEAD);
    expect(given(CATCHES_UP)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    // It left, and is in.
    expect([approvals.length, readAt.length]).toEqual([2, 0]);
    for (const [at, reads] of [
      [1, 1],
      [1, 1],
      [2, 2],
    ] as const) {
      expect(given(CATCHES_UP + at)).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      expect([approvals.length, readAt.length]).toEqual([2, reads]);
    }
    expect(given(CATCHES_UP + 3)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(approvals).toHaveLength(3);
    expect(given(CATCHES_UP + 4)).toBe(false);
  });

  test.each([
    ['stands, whatever was dismissed before it', approvalAs('APPROVED'), true],
    ['stands once you approved again', approvalAs('DISMISSED', 'APPROVED'), true],
    ['doesn’t once you requested changes', approvalAs('APPROVED', 'CHANGES_REQUESTED'), false],
    ['doesn’t once those were dismissed', approvalAs('APPROVED', 'DISMISSED'), false],
  ])('that no read shows %s', async (_, verdicts, stands) => {
    vi.useFakeTimers();
    const { made } = setup({ answers: [{ review: 'PRR_3' }], verdicts: [verdicts] });
    const given = () => approves(made, facts(undefined, { after: CATCHES_UP + 1 }));
    await made.approve('t1', HEAD);
    expect(given()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(given()).toBe(stands);
  });

  test('taken while the clock was ahead is from before Lo’s next start, so what came since counts', async () => {
    vi.useFakeTimers();
    const taken = new TakenStore(reviewsDatabase());
    await setup({ taken, answers: [{ review: 'PRR_3' }] }).made.approve('t1', HEAD);
    vi.setSystemTime(Date.now() - 600_000);
    const { made } = setup({ taken, verdicts: [approvalAs('DISMISSED')] });
    const late = { after: CATCHES_UP + 1 };
    const given = (state?: string) => approves(made, facts(state, late));
    expect([given('CHANGES_REQUESTED'), given()]).toEqual([false, true]);
    await vi.advanceTimersByTimeAsync(0);
    expect(given()).toBe(false);
  });

  test('may be given after a request for changes sent before Lo last quit, whatever an older read says', async () => {
    const taken = new TakenStore(reviewsDatabase());
    const again = () =>
      setup({ taken, answers: [{ review: 'PRR_3' }], yours: () => 'APPROVED' }).made;
    await again().submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.');
    await expect(again().approve('t1', HEAD)).resolves.toEqual({ kind: 'approved' });
  });

  test('before Lo last quit counts from its start, until a later one takes its place', async () => {
    const taken = new TakenStore(reviewsDatabase());
    const first = setup({
      taken,
      answers: [{ review: 'PRR_3' }],
      yours: () => 'CHANGES_REQUESTED',
    });
    await first.made.approve('t1', HEAD);
    const next = setup({ taken, answers: [{ review: 'PRR_4' }, { review: 'PRR_5' }] });
    const given = (read: Cached<MergeFacts>) => approves(next.made, read);
    // What Lo reads may still be from before the approval.
    expect([given(facts()), given(facts('CHANGES_REQUESTED'))]).toEqual([true, true]);
    expect(given(facts('DISMISSED'))).toBe(false);
    await expect(next.made.approve('t1', HEAD)).resolves.toEqual({ kind: 'approved' });
    expect(next.sent).toEqual([]);
    // A comment leaves it as it is.
    await next.made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
    expect(approves(setup({ taken }).made, facts())).toBe(true);
    await next.made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.');
    expect(approves(setup({ taken }).made, facts())).toBe(false);
  });

  test('whose answer came as Lo quit counts from its next start', async () => {
    vi.useFakeTimers();
    const taken = new TakenStore(reviewsDatabase());
    const { made } = setup({ taken, answers: [{ review: 'PRR_3' }], takes: 100 });
    void made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(50);
    made.stop();
    await vi.advanceTimersByTimeAsync(50);
    expect(approves(setup({ taken }).made, facts())).toBe(true);
  });

  test('counts no more in a Lo started again once GitHub said it was dismissed, or its account was removed', async () => {
    vi.useFakeTimers();
    const taken = new TakenStore(reviewsDatabase());
    const counts = () => approves(setup({ taken }).made, facts());
    for (const goes of [
      ({ made }: ReturnType<typeof setup>) =>
        approves(made, facts(undefined, { after: CATCHES_UP + 1 })),
      ({ made }: ReturnType<typeof setup>) => made.forget('Rozed-Bot'),
    ]) {
      const run = setup({
        taken,
        answers: [{ review: 'PRR_3' }],
        verdicts: [approvalAs('DISMISSED')],
      });
      await run.made.approve('t1', HEAD);
      expect(counts()).toBe(true);
      goes(run);
      await vi.advanceTimersByTimeAsync(0);
      expect(counts()).toBe(false);
    }
  });

  test('isn’t kept for an account removed as it was on its way', async () => {
    vi.useFakeTimers();
    const taken = new TakenStore(reviewsDatabase());
    const kept = new Map<string, SummaryDraft>();
    const { made } = setup({ taken, kept, answers: [{ review: 'PRR_3' }], takes: 100 });
    const approved = made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(50);
    made.forget('Rozed-Bot');
    // Its drafts go with it, the summary marked sent among them.
    kept.clear();
    await vi.advanceTimersByTimeAsync(50);
    await expect(approved).resolves.toEqual({ kind: 'approved' });
    expect(taken.list()).toEqual([]);
  });

  test('counts no more once a later review of yours is found, though not what that said', async () => {
    vi.useFakeTimers();
    const taken = new TakenStore(reviewsDatabase());
    taken.keep('rozed-bot', PULL, approval());
    const { made, state } = setup({
      taken,
      pending: pendingOn(HEAD),
      answers: [lost()],
      reads: [{ reviews: [review({ id: 'PRR_1', state: 'DISMISSED' })], ahead: 0 }],
    });
    await made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.');
    expect(taken.list()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(CATCHES_UP);
    expect(state()).toBeNull();
    expect(taken.list()).toEqual([]);
  });

  test('is kept for 90 days, and one Lo can’t read is left out', () => {
    const database = reviewsDatabase();
    let now = Date.now();
    const taken = new TakenStore(database, () => now);
    const given = { ...approval(), at: now };
    taken.keep('rozed-bot', PULL, given);
    taken.keep('elle-kzn', PULL, given);
    database.exec("UPDATE review_taken SET was = '{' WHERE login = 'elle-kzn'");
    const days = 24 * 60 * 60_000;
    now += 90 * days;
    expect(taken.list()).toEqual([{ login: 'rozed-bot', pull: PULL, taken: given }]);
    now += 1;
    expect(taken.list()).toEqual([]);
    // It's gone for good.
    now -= 1;
    expect(taken.list()).toEqual([]);
  });

  test('takes the last one’s place, whole, whatever case the names are in', () => {
    const taken = new TakenStore(reviewsDatabase());
    taken.keep('rozed-bot', PULL, { ...approval(), at: Date.now() - 1_000 });
    const pull = new PullRef('Rozed-Dev', 'E2E', PULL.number);
    const later = {
      id: 'PRR_4',
      state: 'CHANGES_REQUESTED',
      head: OLDER,
      at: Date.now(),
      was: new Set(['APPROVED']),
    };
    taken.keep('Rozed-Bot', pull, later);
    expect(taken.list().map((each) => each.taken)).toEqual([later]);
  });

  test('goes again from the dialog with words of its own, or another verdict', async () => {
    const answers = [{ review: 'PRR_3' }, { review: 'PRR_4' }, { review: 'PRR_5' }];
    const { made, sent } = setup({ answers });
    await made.approve('t1', HEAD);
    await made.submit('t1', HEAD, 'APPROVE', 'One more thing.');
    await made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.');
    expect(sent).toHaveLength(3);
  });

  test('counts until a read of that head shows what came after it, for its account only', async () => {
    const { made } = setup({ answers: [{ review: 'PRR_3' }], yours: () => 'CHANGES_REQUESTED' });
    const given = (read: Cached<MergeFacts>, login = 'rozed-bot') => approves(made, read, login);
    const said = [undefined, 'CHANGES_REQUESTED', 'APPROVED'];
    expect(given(facts())).toBe(false);
    await made.approve('t1', HEAD);
    // What it said before the approval may still be from before it.
    expect(said.map((each) => given(facts(each)))).toEqual([true, true, true]);
    expect(given(facts('DISMISSED'))).toBe(false);
    expect(given(facts('DISMISSED', { after: -1_000 }))).toBe(true);
    expect(given(facts(undefined, { on: OLDER }))).toBe(false);
    expect(given(facts(), 'elle-kzn')).toBe(false);
    // Long after, what it shows is newer, and where it shows none, GitHub may not show it yet.
    const after = CATCHES_UP + 1_000;
    expect(said.map((each) => given(facts(each, { after })))).toEqual([true, false, false]);
  });

  test('counts over the request for changes Lo sent right before it, which a read may still show', async () => {
    const { made } = setup({ answers: [{ review: 'PRR_3' }, { review: 'PRR_4' }] });
    await made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.');
    await made.approve('t1', HEAD);
    const given = (after: number) => approves(made, facts('CHANGES_REQUESTED', { after }));
    expect(given(0)).toBe(true);
    expect(given(CATCHES_UP + 1_000)).toBe(false);
  });

  test('no longer counts once a review of yours takes its place', async () => {
    const answers = [{ review: 'PRR_3' }, { review: 'PRR_4' }, { review: 'PRR_5' }];
    const { made } = setup({ answers });
    await made.approve('t1', HEAD);
    await made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
    expect(approves(made, facts())).toBe(true);
    await made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.');
    expect(approves(made, facts())).toBe(false);
  });

  test.each(['APPROVE', 'REQUEST_CHANGES'] as const)(
    'as %s stands through a comment, which gives none, as a Lo started again has it too',
    async (event) => {
      const answers = [{ review: 'PRR_3' }, { review: 'PRR_4' }];
      const taken = new TakenStore(reviewsDatabase());
      // Your approval from before, which a read may still show.
      const { made } = setup({ answers, taken, yours: () => 'APPROVED' });
      await made.submit('t1', HEAD, event, 'As it is.');
      await made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
      for (const lo of [made, setup({ taken }).made]) {
        const says = (read: Cached<MergeFacts>) => lo.verdict('rozed-bot', PULL, read);
        const given = { event, on: HEAD };
        expect([says(facts()), says(facts('APPROVED'))]).toEqual([given, given]);
        // What a read shows since is GitHub's to say.
        expect(says(facts('DISMISSED', { after: CATCHES_UP + 1 }))).toBeUndefined();
      }
    },
  );

  test.each([
    ['APPROVE', 'APPROVED'],
    ['REQUEST_CHANGES', 'CHANGES_REQUESTED'],
  ] as const)('as %s, dismissed, comes back with no comment', async (event, state) => {
    vi.useFakeTimers();
    const id = 'PRR_3';
    const { made } = setup({
      answers: [{ review: id }, { review: 'PRR_4' }, { review: 'PRR_5' }],
      verdicts: [[{ id, state }], [{ id, state: 'DISMISSED' }]],
    });
    const says = (after: number) =>
      made.verdict('rozed-bot', PULL, facts(undefined, { after: CATCHES_UP + after }));
    await made.submit('t1', HEAD, event, 'As it is.');
    for (const after of [1, 2]) {
      await made.submit('t1', HEAD, 'COMMENT', 'Reads well.');
      expect(says(after)).toEqual({ event, on: HEAD });
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(says(3)).toBeUndefined();
  });

  test('of an older revision than the head says nothing of the head', async () => {
    const { made } = setup({ answers: [{ review: 'PRR_3' }] });
    await made.approve('t1', HEAD);
    expect(made.verdict('rozed-bot', PULL, facts(undefined, { on: OLDER }))).toBeUndefined();
    // Nor does yours of an older one say anything of it, however late it's read.
    const older = facts('APPROVED', { on: OLDER, head: HEAD, after: CATCHES_UP + 1 });
    expect(approves(made, older)).toBe(true);
  });

  test('isn’t known while its answer is lost, which says so, and again once it’s found', async () => {
    vi.useFakeTimers();
    const { made, approvals } = setup({
      answers: [lost()],
      reads: [{ reviews: [review({ state: 'APPROVED', body: '' })], ahead: 0 }],
    });
    const approved = made.approve('t1', HEAD);
    await vi.advanceTimersByTimeAsync(0);
    expect(made.unsure('rozed-bot', PULL)).toBe(true);
    expect(made.unsure('elle-kzn', PULL)).toBe(false);
    expect(made.onItsWay('rozed-bot', PULL)).toBeUndefined();
    expect(approves(made, facts())).toBe(false);
    // It left, and its answer was lost.
    expect(approvals).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(approved).resolves.toEqual({ kind: 'approved' });
    expect(made.unsure('rozed-bot', PULL)).toBe(false);
    expect(approves(made, facts())).toBe(true);
    expect(approvals).toHaveLength(3);
  });
});

describe('a request for changes', () => {
  const ASKED = { event: 'REQUEST_CHANGES', on: HEAD };

  test.each<[string, Setup, (made: Submitter) => void]>([
    ['refused', { takes: 1_000, answers: [ARCHIVED] }, () => undefined],
    ['taken back', { waits: 1_000 }, (made) => void made.takeBack('t1')],
    [
      'taken back as it waits for a comment',
      { pending: pendingOn(HEAD, 1), goesWith: ONE_CHECKED },
      (made) => void made.takeBack('t1'),
    ],
  ])('counts from its press, over your approval, until it’s %s', async (_, given, ends) => {
    vi.useFakeTimers();
    const taken = new TakenStore(reviewsDatabase());
    taken.keep('rozed-bot', PULL, approval());
    const { made, approvals } = setup({ taken, ...given });
    expect(approves(made, facts())).toBe(true);
    const pressed = Date.now();
    const press = made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.');
    expect(approvals).toHaveLength(1);
    // However late a read that doesn't show it is: it isn't in.
    const late = facts('APPROVED', { after: CATCHES_UP + 1 });
    expect([counted(made), counted(made, late)]).toEqual([ASKED, ASKED]);
    expect(counted(made, facts(), 'elle-kzn')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(500);
    ends(made);
    await vi.advanceTimersByTimeAsync(500);
    await press;
    expect(approvals).toHaveLength(2);
    expect(approves(made, facts())).toBe(true);
    expect(made.requested('rozed-bot', PULL, pressed)).toBe(false);
  });

  test('counts while Lo can’t tell whether GitHub took it, a restart included, and not once it didn’t', async () => {
    vi.useFakeTimers();
    const pressed = pressedStore();
    const kept = new Map<string, SummaryDraft>();
    const refused = new GithubError({ kind: 'unauthorized', message: 'Bad credentials' });
    const { made, state } = setup({ pressed, kept, answers: [lost()], reads: [refused] });
    await made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.');
    expect([state(), counted(made)]).toEqual(['checking', ASKED]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect([state(), counted(made)]).toEqual(['unknown', ASKED]);
    made.stop();
    // GitHub shows none of yours, so it never went.
    const again = setup({ pressed, kept });
    again.made.resume();
    expect([again.state(), counted(again.made)]).toEqual(['checking', ASKED]);
    await vi.advanceTimersByTimeAsync(CATCHES_UP + 10_000);
    expect([again.state(), counted(again.made)]).toEqual(['notSubmitted', undefined]);
  });

  test('in, stands through a push, until a review of yours that came after it', async () => {
    const { made } = setup({ answers: [{ review: 'PRR_3' }] });
    await made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.');
    const pushed = 'c'.repeat(40);
    // Before GitHub shows it, a read may still have your approval of the revision before it.
    const before = [
      facts(undefined, { head: pushed }),
      facts('APPROVED', { on: OLDER, head: HEAD }),
    ];
    expect(before.map((read) => counted(made, read))).toEqual([ASKED, ASKED]);
    const after = CATCHES_UP + 1;
    const since = [
      facts('CHANGES_REQUESTED', { after, head: pushed }),
      facts('APPROVED', { after, on: pushed }),
    ];
    expect(since.map((read) => counted(made, read))).toEqual([undefined, undefined]);
  });

  test('in, counts over an approval Lo hadn’t read, until a read late enough or one you give in Lo', async () => {
    const answers = [{ review: 'PRR_3' }, { review: 'PRR_4' }];
    let shown: string | undefined;
    const { made, sent } = setup({ answers, yours: () => shown });
    await made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.');
    // Given on github.com right before, or since.
    shown = 'APPROVED';
    const read = (after: number) => counted(made, facts(shown, { after }));
    expect([read(0), read(CATCHES_UP - 1)]).toEqual([ASKED, ASKED]);
    expect(read(CATCHES_UP + 1_000)).toBeUndefined();
    // Nor does it stand in for the one you give now, which goes and counts at once.
    await made.submit('t1', HEAD, 'APPROVE', '');
    expect(sent).toHaveLength(2);
    for (const says of [undefined, 'CHANGES_REQUESTED', 'APPROVED']) {
      expect(approves(made, facts(says))).toBe(true);
    }
  });

  test('stands from its press where only whether anyone’s does is read, until a late read shows none', async () => {
    vi.useFakeTimers();
    const answers = [{ review: 'PRR_3' }, { review: 'PRR_4' }];
    const { made } = setup({ answers, takes: 1_000 });
    const stands = (shown: boolean, after = 0, login = 'rozed-bot') =>
      made.stands(login, PULL, shown, Date.now() + after);
    // Someone else's isn't yours.
    expect(stands(true)).toBe(false);
    const asked = made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.');
    const late = CATCHES_UP + 1;
    expect([stands(false), stands(false, late), stands(true, 0, 'elle-kzn')]).toEqual([
      true,
      true,
      false,
    ]);
    await vi.advanceTimersByTimeAsync(1_000);
    await asked;
    expect([stands(false), stands(false, late), stands(true, late)]).toEqual([true, false, true]);
    const approved = made.submit('t1', HEAD, 'APPROVE', 'Fine now.');
    await vi.advanceTimersByTimeAsync(1_000);
    await approved;
    expect(stands(true)).toBe(false);
  });

  test('was made since a time once main had it then, until an approval takes its place', async () => {
    vi.useFakeTimers();
    const taken = new TakenStore(reviewsDatabase());
    const answers = [{ review: 'PRR_3' }, { review: 'PRR_4' }];
    const { made } = setup({ taken, answers, takes: 1_000 });
    const since = (at: number, login = 'rozed-bot') => made.requested(login, PULL, at);
    const at = Date.now();
    // Its window held it for a moment.
    const asked = made.submit('t1', HEAD, 'REQUEST_CHANGES', 'Hold on.', { at: at - 100 });
    const said = () => [since(at), since(at + 1), since(at, 'elle-kzn')];
    expect(said()).toEqual([true, false, false]);
    await vi.advanceTimersByTimeAsync(1_000);
    await asked;
    expect(said()).toEqual([true, false, false]);
    // From before Lo last quit, no press now is from before it.
    expect(setup({ taken }).made.requested('rozed-bot', PULL, at)).toBe(false);
    const approved = made.submit('t1', HEAD, 'APPROVE', 'Fine now.');
    await vi.advanceTimersByTimeAsync(500);
    // It stands until GitHub has the approval.
    expect([counted(made), since(at)]).toEqual([ASKED, true]);
    await vi.advanceTimersByTimeAsync(500);
    await approved;
    expect([approves(made, facts()), since(at)]).toEqual([true, false]);
  });
});
