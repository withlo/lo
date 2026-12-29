// @vitest-environment jsdom
// A review whose comments GitHub hadn't all answered for as it was pressed, as main has the comments
// and the review feature joined: what GitHub is sent, and in what order, is never a review with fewer
// comments than its dialog counted, nor one with more, nor one with a comment the reader then deletes,
// nor, with the window joined to main, one the reader took back while main still had it. And what the
// dialog says a review leaves out is what GitHub hasn't got of what was pressed to go in it, whatever's
// typed around the time either is heard of.

import {
  GithubError,
  type PendingReviewRead,
  type PollEvent,
  PullRef,
  REVIEW_THREADS,
  PENDING_REVIEW,
  type ReviewThread,
  type ReviewThreadList,
  type ReviewWrite,
  type ReviewWriteRefusal,
  type Sent,
  type Took,
} from '@lo/github';
import type { Composer } from '@lo/ui/code';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { InputOf } from '../ipc/contract.ts';
import { openDatabase } from '../main/database.ts';
import { migrate } from '../main/migrations.ts';
import { TestWindow } from '../main/test/window.ts';
import { notices } from '../window/commands/notices.tsx';
import { installBridge } from '../window/test/bridge.ts';
import {
  type ActsView,
  type contract,
  type DraftsView,
  sentId,
  type ThreadPlaceRow,
  type UploadOutcome,
} from './comments/contract.ts';
import { DraftStore } from './comments/main/drafts.ts';
import { PressedStore as ActsPressed } from './comments/main/pressed.ts';
import { summaries } from './comments/main/summary.ts';
import { threadRows } from './comments/main/threads.ts';
import { Writer, type WriterPoller } from './comments/main/writer.ts';
import {
  act,
  aheadEvents,
  drawnAhead,
  keepWords,
  knowPull,
  missed,
  send as sendIn,
  takeDrafts,
  undiscard,
} from './comments/window/boxes.ts';
import type * as CommentsMain from './comments/window/main.ts';
import { onPendingReview } from './comments/window/shared.ts';
import { layComment, takeReview, takeThreads } from './comments/window/threads.ts';
import type { ReviewEventRow, ShownComments, Submission } from './review/contract.ts';
import { PressedStore } from './review/main/pressed.ts';
import { TakenStore } from './review/main/taken.ts';
import { Submitter, type SubmitPoller } from './review/main/submitter.ts';
import {
  closeDialog,
  heard,
  leave,
  openDialog,
  submit,
  summaryBox,
  typed,
} from './review/window/actions.ts';
import { reviewStore, sents, submitting, takeReview as counts } from './review/window/store.ts';
import { writtenIn, type PullTabInfo } from './tab/service.ts';
import type * as TabShared from './tab/window/shared.ts';
import type { PullTab } from './tab/window/shared.ts';

/** Those of the two features joined here alone: running every feature's took most of these tests' time. */
const migrations = import.meta.glob<string>('./{comments,review}/migrations/*.sql', {
  eager: true,
  query: '?raw',
  import: 'default',
});

const HEAD = 'a'.repeat(40);
/** What a push has it at. */
const NEWER = 'b'.repeat(40);
const LOGIN = 'rozed-bot';

/** The one tab open in the window, on screen. */
const open = vi.hoisted(() => ({
  tab: { kind: 'pull', id: 't1', owner: 'rozed-dev', repo: 'e2e', number: 94 } as PullTab,
}));
vi.mock('./tab/window/shared.ts', async (original) => ({
  ...(await original<typeof TabShared>()),
  pullOf: () => ({
    acting: { kind: 'account', login: 'rozed-bot' },
    connection: { kind: 'live' },
    header: { state: 'open', author: 'mira-chen' },
    shown: 'a'.repeat(40),
  }),
  runOf: () => undefined,
  tabHolding: (id: string) => (open.tab.id === id ? open.tab : undefined),
  namedIn: () => open.tab,
  activeTab: () => open.tab,
}));
vi.mock('./comments/window/main.ts', async (original) => ({
  ...(await original<typeof CommentsMain>()),
  commentsJobs: () => ({
    excerpts: ({ bodies }: { bodies: string[] }) => Promise.resolve(bodies),
    written: () => Promise.resolve({ tree: { blocks: [], notes: [], diagnostics: [] } }),
    prepare: ({ name }: { name: string }) =>
      Promise.resolve({
        kind: 'prepared',
        name,
        bytes: new Uint8Array(),
        metadata: { kind: 'image', removed: { location: false, other: false, embedded: false } },
        paidPlan: false,
      }),
  }),
}));

/** The comment your pending review holds as each test starts. */
const FIRST = 'C_1';

const VIEW: PullTabInfo = {
  id: 't1',
  repository: { owner: 'rozed-dev', name: 'e2e' },
  number: 94,
  acting: { kind: 'account', login: LOGIN },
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

/**
 * What comes of a write: GitHub takes it, or refuses it, or its answer is lost, and GitHub took it, or
 * never got it.
 */
type Comes = 'taken' | 'refused' | 'lost, taken' | 'lost, never got';

interface Held {
  readonly body: string;
  readonly line: number;
  readonly createdAt: string;
  readonly state?: 'SUBMITTED';
}

function textsOf(held: ReadonlyMap<string, Held>): string[] {
  return [...held.values()].map(({ body }) => body);
}

/** GitHub's `pull`, by rozed-bot's pending review, and the poller of it. */
class Github {
  readonly #pull: PullRef;
  /** The comments of the pending review, by ID. */
  readonly pending = new Map<string, Held>([
    [FIRST, { body: 'First.', line: 2, createdAt: '2026-11-13T11:00:00Z' }],
  ]);
  /** The comments reviews published that are still there, by ID. */
  readonly posted = new Map<string, Held>();
  /** Each write it was sent, in order. */
  readonly writes: string[] = [];
  /** What comes of the next writes: they're taken once these run out. */
  readonly comes: Comes[] = [];
  /** The reviews submitted: each one's verdict, and the text of the comments it published. */
  readonly published: { event: string; comments: string[] }[] = [];
  /** The summary of each of them. */
  readonly summaries: string[] = [];
  /** Whether it can be read. */
  up = true;
  head = HEAD;
  /** What each read, and each write before it leaves and once it has, takes: nothing, unless it's set. */
  takes: (() => Promise<void>) | undefined;
  /** The threads as the poller has them: a write whose answer is lost leaves them as they were. */
  #threads = this.threads();
  readonly #hears = new Set<(event: PollEvent) => void>();
  #made = 1;

  constructor(pull: PullRef) {
    this.#pull = pull;
  }

  get poller(): WriterPoller & SubmitPoller {
    const made: Partial<Record<keyof (WriterPoller & SubmitPoller), unknown>> = {
      pullRequest: () => ({
        details: { id: 'PR_94', headRefOid: this.head, author: { login: 'mira-chen' } },
      }),
      cachedRead: (_pull: PullRef, { name }: { name: string }) => {
        const value =
          name === REVIEW_THREADS.name
            ? this.#threads
            : name === PENDING_REVIEW.name
              ? this.review()
              : undefined;
        return value && { value, fetchedAt: Date.now() };
      },
      sendReview: async (_pull: PullRef, write: ReviewWrite, hooks?: { going?: () => void }) => {
        await this.takes?.();
        try {
          hooks?.going?.();
          return await this.#answer(...this.#asked(write));
        } finally {
          await this.takes?.();
        }
      },
      deleteComment: (_pull: PullRef, { id }: { id: string }) =>
        this.#answer(`delete ${this.#comment(id)?.body ?? id}`, () => {
          this.pending.delete(id);
          this.posted.delete(id);
        }),
      editComment: (_pull: PullRef, { id }: { id: string }, body: string) => {
        const held = this.#comment(id);
        return this.#answer(`edit ${held?.body ?? id}`, () => {
          if (held) (held.state ? this.posted : this.pending).set(id, { ...held, body });
        });
      },
      readOnce: (request: (client: unknown) => Promise<unknown>) =>
        this.takes?.().then(() => request(this.#client)) ?? request(this.#client),
      readAfresh: () => undefined,
      readSince: () => ({ kind: 'stale' }),
      pendingReview: () => Promise.resolve(undefined),
      writesHeldUntil: () => undefined,
      took: (_pull: PullRef, _changes: readonly Took[]) => undefined,
      onEvent: (hears: (event: PollEvent) => void) => {
        this.#hears.add(hears);
        return () => this.#hears.delete(hears);
      },
    };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are asked for.
    return made as unknown as WriterPoller & SubmitPoller;
  }

  /** The poller reads the pull request's threads, as it does for a tab on screen. */
  reads(): void {
    this.#threads = this.threads();
    const { name } = REVIEW_THREADS;
    for (const hears of this.#hears) hears({ kind: 'read', pull: this.#pull, name });
  }

  /** The reader's comments, as the dialog lists them. */
  get ids(): string[] {
    return [...this.pending.keys()];
  }

  /** What's on the pull request, by the texts: the comments anyone sees, and those still pending. */
  get left(): { posted: string[]; pending: string[] } {
    return { posted: textsOf(this.posted), pending: textsOf(this.pending) };
  }

  #comment(id: string): Held | undefined {
    return this.pending.get(id) ?? this.posted.get(id);
  }

  threads(): ReviewThreadList {
    const nodes = [...this.pending].map(([id, held]) => threadOf(id, held));
    return { nodes, missing: 0 };
  }

  review(): PendingReviewRead {
    const comments = { totalCount: this.pending.size };
    const review = { id: 'PRR_1', commit: { oid: HEAD }, comments };
    return { kind: 'read', review: this.pending.size > 0 ? review : undefined };
  }

  /** What `write` is, as a test says it, and what GitHub does as it takes it. */
  #asked(write: ReviewWrite): [string, () => Sent] {
    if (write.kind === 'startReview') {
      return this.#adding([write.variables.threads ?? []].flat()[0]);
    }
    if (write.kind === 'addThread') return this.#adding(write.variables);
    if (write.kind !== 'submitReview' && write.kind !== 'review') {
      throw new Error(`Not a write made here: ${write.kind}`);
    }
    const { event, body } = write.variables;
    const submits = (): Sent => {
      this.published.push({ event: event ?? '', comments: textsOf(this.pending) });
      this.summaries.push(body ?? '');
      for (const [id, held] of this.pending) this.posted.set(id, { ...held, state: 'SUBMITTED' });
      this.pending.clear();
      return { review: 'PRR_1' };
    };
    return [`submit ${event}`, submits];
  }

  #adding(
    thread: { body: string; line?: number | null | undefined } | undefined,
  ): [string, () => Sent] {
    const { body = '', line } = thread ?? {};
    const adds = (): Sent => {
      const id = `C_${(this.#made += 1)}`;
      const createdAt = new Date().toISOString();
      this.pending.set(id, { body, line: line ?? 0, createdAt });
      return { review: 'PRR_1', thread: `T_${id}`, comment: id, commit: this.head };
    };
    return [`add ${body}`, adds];
  }

  #answer<T>(what: string, take: () => T): Promise<T | ReviewWriteRefusal> {
    this.writes.push(what);
    const comes = this.comes.shift() ?? 'taken';
    if (comes === 'refused') return Promise.resolve({ refusal: 'other', message: 'No.' });
    const took = comes === 'lost, never got' ? undefined : take();
    if (comes === 'taken') {
      this.#threads = this.threads();
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- taken, it's what was made.
      return Promise.resolve(took as T);
    }
    const message = 'The connection was reset.';
    return Promise.reject(new GithubError({ kind: 'network', failure: 'lost', message }));
  }

  /** What GitHub is asked as something's read. */
  readonly #client = {
    githubAhead: () => 0,
    graphql: (_document: unknown, { comment }: { comment: string }) => {
      const held = this.#comment(comment);
      if (!this.up) return Promise.reject(down());
      if (!held) return Promise.reject(new GithubError({ kind: 'notFound', message: 'gone' }));
      return Promise.resolve({
        comment: {
          __typename: 'PullRequestReviewComment',
          id: comment,
          author: { __typename: 'User', login: LOGIN },
          body: held.body,
          state: held.state ?? 'PENDING',
          lastEditedAt: null,
          editor: null,
          viewerDidAuthor: true,
          viewerCanUpdate: true,
          viewerCanDelete: true,
          viewerCannotUpdateReasons: [],
          pullRequestReview: {
            state: held.state ?? 'PENDING',
            comments: { totalCount: this.pending.size },
          },
        },
        thread: {
          __typename: 'PullRequestReviewThread',
          isResolved: false,
          comments: { totalCount: 1 },
        },
      });
    },
    graphqlWithErrors: (_document: unknown, asked: Record<string, unknown>) => {
      if (!this.up) return Promise.reject(down());
      return Promise.resolve(this.#read(asked));
    },
  };

  #read(asked: Record<string, unknown>): { data: unknown; errors: unknown[] } {
    const pageInfo = { hasNextPage: false, endCursor: null };
    if (Array.isArray(asked['ids'])) {
      const nodes = asked['ids'].map((id: string) => (this.pending.has(id) ? { id } : null));
      const errors = nodes.flatMap((found, at) =>
        found ? [] : [{ type: 'NOT_FOUND', path: ['nodes', at], message: 'x' }],
      );
      return { data: { repository: { pullRequest: { id: 'PR_94' } }, nodes }, errors };
    }
    if ('login' in asked) {
      const read = this.review();
      const nodes = read.kind === 'read' && read.review ? [read.review] : [];
      return { data: { repository: { pullRequest: { reviews: { nodes } } } }, errors: [] };
    }
    if ('id' in asked) {
      const nodes = this.ids.map((id) => ({ id }));
      const node = { comments: { totalCount: nodes.length, pageInfo, nodes } };
      return { data: { node }, errors: [] };
    }
    const { nodes } = this.threads();
    const reviewThreads = { totalCount: nodes.length, pageInfo, nodes };
    return { data: { repository: { pullRequest: { reviewThreads } } }, errors: [] };
  }
}

function down(): GithubError {
  return new GithubError({ kind: 'network', failure: 'offline', message: 'down' });
}

/** The thread comment `id` starts, with it. */
function threadOf(id: string, { body, line, createdAt }: Held): ReviewThread {
  return {
    id: `T_${id}`,
    path: 'src/backoff.ts',
    subjectType: 'LINE',
    diffSide: 'RIGHT',
    startDiffSide: null,
    line,
    startLine: null,
    originalLine: line,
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
          id,
          author: { __typename: 'User', login: LOGIN },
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

/**
 * Main, with #94 open in one tab, or the pull request `on` is of, its pending review holding `First.`,
 * and GitHub as it goes. `hears` hears how the reviews stand, and `drafted` the drafts.
 */
function main(
  on: PullTabInfo = VIEW,
  hears: (now: Submission) => void = () => undefined,
  drafted: (now: DraftsView) => void = () => undefined,
) {
  const database = openDatabase(':memory:');
  migrate(
    database,
    Object.fromEntries(
      Object.entries(migrations).map(([path, sql]) => [
        path.replace(/^\.\//, '/src/features/'),
        sql,
      ]),
    ),
  );
  const github = new Github(new PullRef('rozed-dev', 'e2e', on.number));
  const { poller } = github;
  const drafts: DraftsView[] = [];
  const acts: ActsView[] = [];
  const said: Submission[] = [];
  const store = new DraftStore(database);
  const view = (id: string) => (id === on.id ? on : undefined);
  const written = (id: string, login: string) => {
    const info = view(id);
    return info && writtenIn(info, login);
  };
  const writer = new Writer({
    poller: () => Promise.resolve(poller),
    view,
    written,
    drafts: store,
    pressed: new ActsPressed(database),
    publish: (each) => {
      drafts.push(each);
      drafted(each);
    },
    publishActs: (each) => acts.push(each),
    log: () => undefined,
    settleAfter: 10_000,
    // Its lines are the same on each push.
    landing: {
      oldSide: () => undefined,
      asWritten: () => ({ at: null, base: null }),
      same: () => Promise.resolve(true),
      renumbered: (_id, place) => Promise.resolve(place),
    },
  });
  const submitter = new Submitter({
    view,
    written,
    poller: () => Promise.resolve(poller),
    reviews: {
      current: () => ({ threads: undefined, review: undefined }),
      uploading: () => false,
      inTurn: (...asked) => writer.inTurn(...asked),
      goesWith: (login, pull, ...asked) => writer.goesWith({ login, pull }, ...asked),
    },
    drafts: summaries(() => store),
    pressed: new PressedStore(database),
    taken: new TakenStore(database),
    readReviews: () => Promise.resolve({ reviews: [], ahead: 0 }),
    readVerdicts: () => Promise.resolve([]),
    publish: (each) => {
      said.push(each);
      hears(each);
    },
    summaryChanged: () => undefined,
    approvalChanged: () => undefined,
    refused: () => undefined,
    front: () => on.id,
    log: () => undefined,
  });
  writer.follow(on.id);
  submitter.follow(on.id);
  const page = new TestWindow().page();
  let sends = 0;
  return {
    github,
    writer,
    submitter,
    store,
    /** Adds the comment `text` to your pending review, on line `line`: the ID it's drawn under. */
    add: (text: string, line = 9): string => {
      const send = `00000000-0000-4000-8000-${String((sends += 1)).padStart(12, '0')}`;
      void writer.send(on.id, onLine(line), text, 'review', { send });
      return sentId(send);
    },
    /** Deletes the comment `id`, which says `body`, shown as `pending` or posted. */
    remove: (id: string, body = 'First.', pending = true) =>
      writer.remove(on.id, `T_${id}`, id, { body, pending, onlyComment: true }, page),
    /** Opens the pending comment `id`, which says `body`, to edit it: what has it say something else. */
    edit: async (id = FIRST, body = 'First.') => {
      const place = { kind: 'edit', thread: `T_${id}`, comment: id } as const;
      await writer.editing(on.id, place, body);
      return (text: string) => writer.edit(on.id, place, text);
    },
    /** Approves, from a dialog that lists `ids`. */
    approve: (ids: readonly string[]) => {
      const shown = { count: ids.length, ids: [...ids] };
      const press = { page, at: Date.now(), shown, known: true };
      return submitter.submit(on.id, HEAD, 'APPROVE', '', press);
    },
    page,
    /** How the review stands. */
    stands: () => said.at(-1)?.state ?? null,
    drafts: () => drafts.at(-1)?.drafts ?? [],
    acts: () => acts.at(-1)?.acts ?? [],
  };
}

function onLine(number: number): ThreadPlaceRow {
  const lines = { start: null, end: { side: 'RIGHT', number } } as const;
  return { kind: 'thread', commit: HEAD, path: 'src/backoff.ts', lines };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  reviewStore.setState({ dialog: undefined });
  vi.useRealTimers();
});

describe('a comment whose answer was lost', () => {
  test('that GitHub has goes with the review, which waits for it, and what’s added since goes after', async () => {
    const { github, add, approve, stands } = main();
    github.comes.push('lost, taken');
    const second = add('Second.');
    const review = approve([FIRST, second]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(stands()).toBe('waiting');
    add('Third.', 12);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(github.writes).toEqual(['add Second.']);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(review).resolves.toMatchObject({ kind: 'submitted' });
    expect(github.writes).toEqual(['add Second.', 'submit APPROVE', 'add Third.']);
    expect(github.published).toEqual([{ event: 'APPROVE', comments: ['First.', 'Second.'] }]);
  });

  test('that GitHub never got keeps the review from going, and the next press sends what its dialog lists by then', async () => {
    const { github, add, approve, stands, drafts } = main();
    github.comes.push('lost, never got');
    const second = add('Second.');
    const review = approve([FIRST, second]);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(stands()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(review).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'comments', why: 'unsent', comments: [second] },
    });
    expect(drafts()).toMatchObject([{ text: 'Second.', sending: 'notPosted' }]);
    expect(github.writes).toEqual(['add Second.']);
    await expect(approve([FIRST])).resolves.toMatchObject({ kind: 'submitted' });
    expect(github.published).toEqual([{ event: 'APPROVE', comments: ['First.'] }]);
  });

  test('that nobody can tell of keeps it from going too, once Lo has looked three times', async () => {
    const { github, add, approve, stands, drafts } = main();
    github.comes.push('lost, taken');
    const second = add('Second.');
    const review = approve([FIRST, second]);
    await vi.advanceTimersByTimeAsync(1_000);
    github.up = false;
    await vi.advanceTimersByTimeAsync(68_000);
    expect(stands()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(review).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'comments', why: 'unconfirmed', comments: [second] },
    });
    expect(drafts()).toMatchObject([{ text: 'Second.', sending: 'unknown' }]);
    expect(github.writes).toEqual(['add Second.']);
    // GitHub had it all along, which the dialog didn't list: the next press doesn't take it along.
    github.up = true;
    await expect(approve([FIRST])).resolves.toMatchObject({
      refusal: { kind: 'pendingUnseen', unseen: 1 },
    });
    expect(github.published).toEqual([]);
  });

  test('that nobody could tell of is found by the next read of the threads, and the next review, which lists it, takes it along', async () => {
    const { github, add, edit, approve, drafts } = main();
    github.comes.push('lost, taken', 'lost, taken');
    add('Second.');
    await vi.advanceTimersByTimeAsync(0);
    void (await edit())('First, again.');
    await vi.advanceTimersByTimeAsync(1_000);
    github.up = false;
    await vi.advanceTimersByTimeAsync(70_000);
    expect(drafts()).toMatchObject([{ sending: 'unknown' }, { sending: 'unknown' }]);
    github.up = true;
    github.reads();
    await vi.advanceTimersByTimeAsync(0);
    expect(drafts()).toEqual([]);
    await expect(approve(github.ids)).resolves.toMatchObject({ kind: 'submitted' });
    expect(github.published).toEqual([
      { event: 'APPROVE', comments: ['First, again.', 'Second.'] },
    ]);
  });

  test('found only as the review waits for another, which didn’t list it, keeps it from going', async () => {
    const { github, writer, add, approve, drafts } = main();
    github.comes.push('lost, taken');
    add('Old.');
    await vi.advanceTimersByTimeAsync(1_000);
    github.up = false;
    await vi.advanceTimersByTimeAsync(80_000);
    expect(drafts()).toMatchObject([{ text: 'Old.', sending: 'unknown' }]);
    github.up = true;
    github.comes.push('lost, taken');
    const review = approve([FIRST, add('Second.', 12)]);
    await vi.advanceTimersByTimeAsync(1_000);
    writer.check(VIEW.id, onLine(9));
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(review).resolves.toMatchObject({ refusal: { kind: 'pendingUnseen', unseen: 1 } });
    expect(github.published).toEqual([]);
  });

  test('isn’t waited for once its account is removed, and the review never goes', async () => {
    const { github, writer, submitter, add, approve, stands } = main();
    github.comes.push('lost, taken');
    const review = approve([FIRST, add('Second.')]);
    await vi.advanceTimersByTimeAsync(1_000);
    // In the order the features hear of it.
    writer.forget(LOGIN);
    submitter.forget(LOGIN);
    await expect(review).resolves.toEqual({ kind: 'takenBack' });
    await vi.advanceTimersByTimeAsync(200_000);
    expect(stands()).toBeNull();
    expect(github.published).toEqual([]);
  });

  test('is never sent, nor is the review, once that’s taken back', async () => {
    const { github, add, approve, submitter } = main();
    github.comes.push('lost, taken');
    const review = approve([FIRST, add('Second.')]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(submitter.takeBack(VIEW.id)).toBe(true);
    await expect(review).resolves.toEqual({ kind: 'takenBack' });
    // What's pressed next goes at once, as nothing waits any more.
    add('Third.', 12);
    await vi.advanceTimersByTimeAsync(0);
    expect(github.writes).toEqual(['add Second.', 'add Third.']);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(github.published).toEqual([]);
  });
});

describe('the delete of a comment, its answer lost', () => {
  test('that GitHub did is waited for, and the review goes without it', async () => {
    const { github, add, remove, approve, stands } = main();
    add('Second.');
    await vi.advanceTimersByTimeAsync(0);
    github.comes.push('lost, taken');
    void remove(FIRST);
    await vi.advanceTimersByTimeAsync(0);
    const review = approve(['C_2']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(stands()).toBe('waiting');
    expect(github.published).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(review).resolves.toMatchObject({ kind: 'submitted' });
    expect(github.published).toEqual([{ event: 'APPROVE', comments: ['Second.'] }]);
  });

  test.each(['refused', 'lost, never got'] as const)(
    'that GitHub didn’t do (%s) keeps the review from going, which would publish it; pressed with it listed, it goes with it',
    async (comes) => {
      const { github, add, remove, approve } = main();
      // Written here, so nothing but its delete keeps it from the review.
      add('Second.');
      await vi.advanceTimersByTimeAsync(0);
      github.comes.push(comes);
      void remove('C_2', 'Second.');
      const review = approve([FIRST]);
      await vi.advanceTimersByTimeAsync(31_000);
      await expect(review).resolves.toEqual({
        kind: 'refused',
        refusal: { kind: 'comments', why: 'undeleted', comments: ['C_2'], deletes: 1 },
      });
      expect(github.writes).toEqual(['add Second.', 'delete Second.']);
      expect(github.published).toEqual([]);
      await expect(approve([FIRST, 'C_2'])).resolves.toMatchObject({ kind: 'submitted' });
      expect(github.published).toEqual([{ event: 'APPROVE', comments: ['First.', 'Second.'] }]);
    },
  );

  test('has the comment back on its card once a look finds it still there, until it’s known', async () => {
    const { github, remove, acts } = main();
    github.comes.push('lost, never got');
    void remove(FIRST);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(acts()).toMatchObject([{ comment: FIRST, stands: 'checking' }]);
    expect(acts()[0]?.back).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(acts()).toMatchObject([{ comment: FIRST, stands: 'checking', back: true }]);
    // GitHub gets to it only now.
    github.pending.delete(FIRST);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(acts()).toEqual([]);
  });
});

describe('a review that waits for a comment, once another in it is deleted or edited', () => {
  /** A review of `First.` and `Second.`, which waits for the second. */
  const waiting = () => {
    const made = main();
    made.github.comes.push('lost, taken');
    const second = made.add('Second.');
    return { ...made, review: made.approve([FIRST, second]) };
  };

  test.each([
    ['deleted', 'delete First.', ['Second.']],
    ['changed', 'edit First.', ['First, again.', 'Second.']],
  ] as const)('never goes, and what’s asked goes at once (%s)', async (why, asked, pending) => {
    const { github, remove, edit, review } = waiting();
    await vi.advanceTimersByTimeAsync(5_000);
    const says = await edit();
    const asking = why === 'deleted' ? remove(FIRST) : says('First, again.');
    await vi.advanceTimersByTimeAsync(0);
    expect(github.writes).toEqual(['add Second.', asked]);
    await expect(asking).resolves.toMatchObject({ kind: 'done' });
    await expect(review).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'comments', why, comments: [FIRST] },
    });
    await vi.advanceTimersByTimeAsync(200_000);
    expect(github.published).toEqual([]);
    expect(github.left).toEqual({ posted: [], pending: [...pending] });
  });

  test.each([
    ['another in it', FIRST, 'First.', 'Second.'],
    ['the one it waited for', 'C_2', 'Second.', 'First.'],
  ])(
    'whenever %s is deleted, as the lost answer is found, only one of the two goes',
    async (_, id, body, other) => {
      // It's shown as pending until the window hears that the review goes, and as posted from then on.
      for (const pending of [true, false]) {
        const ends = new Set<string>();
        // The delete is pressed ever later, by the steps main takes as the answer is found.
        for (let steps = 0; steps < 60; steps += 1) {
          const { github, remove, review, drafts } = waiting();
          await vi.advanceTimersByTimeAsync(9_999);
          vi.advanceTimersByTime(1);
          for (let step = 0; step < steps; step += 1) await Promise.resolve();
          // The one looked for can be deleted once it's found.
          if (id !== FIRST && drafts().length > 0) continue;
          const deleted = remove(id, body, pending);
          await vi.advanceTimersByTimeAsync(5_000);
          const went = await review;
          const why = went.kind === 'refused' && 'why' in went.refusal && went.refusal.why;
          const comes = await deleted;
          const says = comes.kind === 'refused' ? comes.refusal.kind : comes.kind;
          ends.add(JSON.stringify([why || went.kind, says, github.left]));
        }
        const calledOff = ['deleted', 'done', { posted: [], pending: [other] }];
        // Published by then, it's gone only where the reader asked for a posted comment to go.
        const gone = pending
          ? ['submitted', 'posted', { posted: ['First.', 'Second.'], pending: [] }]
          : ['submitted', 'done', { posted: [other], pending: [] }];
        expect(ends).toEqual(new Set([JSON.stringify(calledOff), JSON.stringify(gone)]));
      }
    },
  );
});

test('an edit in a review that GitHub refuses keeps the review from going, and says so', async () => {
  const { github, edit, approve } = main();
  github.comes.push('refused');
  const says = await edit();
  const saved = says('First, again.');
  const review = approve([FIRST]);
  await expect(saved).resolves.toMatchObject({ kind: 'refused' });
  await expect(review).resolves.toEqual({
    kind: 'refused',
    refusal: { kind: 'comments', why: 'unsaved', comments: [FIRST], edits: 1 },
  });
  expect(github.published).toEqual([]);
});

/** Numbers from 0 to 1 that look random, the same each time from one `seed`. */
function numbersFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

/** What the window asks main, by the channel. */
const asks: Record<string, (input: unknown) => unknown> = {};

/** A review as the window hands it to main. */
interface Asked {
  readonly on: string;
  readonly event: ReviewEventRow;
  readonly body: string;
  readonly shown: ShownComments;
  readonly known: boolean;
  readonly at: number;
}

/**
 * A window on pull request `number`, joined to its main, whose pending review holds `First.` and a
 * comment whose answer was lost. What either says takes a moment to come, and GitHub 60 to 400 ms, as
 * `random` has it: what the window asks comes in order, and so do main's answers, and what it says by
 * itself, but not one in order with another.
 */
function joined(number: number, random: () => number) {
  const wait = (least: number, most: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, least + random() * (most - least)));
  const lane = () => {
    let last: Promise<unknown> = Promise.resolve();
    return () => (last = Promise.all([last, wait(0, 5)]));
  };
  const [there, back, says] = [lane(), lane(), lane()];
  const id = `w${number}`;
  const hears = (now: Submission) => void says().then(() => heard(now));
  const { github, submitter, page, add } = main({ ...VIEW, id, number }, hears);
  github.takes = () => wait(60, 400);
  const asked = async (does: () => unknown) => {
    await there();
    const answer = await does();
    await back();
    return answer;
  };
  /** The summary of the review main heard of last, and each it was asked to take back, and when. */
  let pressed = '';
  const canceled: { summary: string; when: 'waiting' | 'sending' | 'gone' }[] = [];
  asks['review.dialog'] = () => asked(() => submitter.dialog(id));
  asks['review.draft'] = () => undefined;
  asks['review.submit'] = (input) =>
    asked(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as the contract has it.
      const { on, event, body, ...press } = input as Asked;
      pressed = body;
      return submitter.submit(id, on, event, body, { ...press, page });
    });
  asks['review.takeBack'] = () =>
    asked(() => {
      const gone = github.summaries.includes(pressed);
      const when = submitter.waitingOn(id) === undefined ? 'sending' : 'waiting';
      canceled.push({ summary: pressed, when: gone ? 'gone' : when });
      return submitter.takeBack(id);
    });
  open.tab = { kind: 'pull', id, owner: 'rozed-dev', repo: 'e2e', number };
  summaryBox(id).took('');
  takeThreads({
    id,
    status: 'ready',
    threads: threadRows(github.threads()),
    missing: 0,
    compared: null,
    problem: null,
  });
  const review = { kind: 'pending', id: 'PRR_1', commit: HEAD, comments: 1 } as const;
  takeReview({ id, review });
  github.comes.push('lost, taken');
  const send = add('Second.');
  layComment(id, {
    send: send.slice(sentId('').length),
    place: onLine(9),
    text: 'Second.',
    author: LOGIN,
    on: HEAD,
    pending: true,
    state: 'checking',
    at: Date.now(),
  });
  return {
    github,
    canceled,
    /** Approves, with a summary of its own, where the dialog lets it. */
    press: (summary: string) => {
      openDialog(open.tab, 'APPROVE');
      typed(summary);
      submit();
      closeDialog();
    },
    /** Leaves the dialog, opened again, with Cancel. */
    cancel: () => {
      openDialog(open.tab, 'APPROVE');
      leave();
    },
    /** How the header says the last review pressed stands, and whether that went. */
    header: () => [sents.get(id)?.stage, submitting.get(id)],
    went: () => github.summaries.includes(pressed),
  };
}

test('taken back in its dialog around when the comment is found, a review never goes that main still had, and one that had gone says so', async () => {
  installBridge(asks);
  onPendingReview(counts);
  const random = numbersFrom(543);
  const met = new Set<string>();
  for (let nth = 1; nth <= 40; nth += 1) {
    const { github, canceled, press, cancel, header, went } = joined(nth, random);
    press('One.');
    await vi.advanceTimersByTimeAsync(9_900 + random() * 1_500);
    cancel();
    if (random() < 0.5) {
      await vi.advanceTimersByTimeAsync(random() * 300);
      press('Two.');
      await vi.advanceTimersByTimeAsync(random() * 1_500);
      if (random() < 0.5) cancel();
    }
    // Before what's said has gone by itself.
    await vi.advanceTimersByTimeAsync(20);
    const toasts = notices().map(({ title }) => title);
    await vi.advanceTimersByTimeAsync(10_000);
    const gone = canceled.filter(({ when }) => when === 'gone');
    const kept = canceled.filter(({ when }) => when !== 'gone');
    for (const { when } of canceled) met.add(when);
    for (const { summary } of kept) expect(github.summaries).not.toContain(summary);
    expect(new Set(github.summaries).size).toBe(github.summaries.length);
    expect(header()).toEqual([went() ? 'done' : undefined, null]);
    const says = [
      ...(kept.length > 0 ? ['Cancelled your approval'] : []),
      ...(gone.length > 0 ? [`Couldn’t cancel the approval of #${nth}`] : []),
    ];
    expect(toasts.toSorted()).toEqual(says);
  }
  expect(met).toEqual(new Set(['waiting', 'sending', 'gone']));
});

/** What of a comment pressed to go in the review it's left without: it wasn't sent, or nobody can say. */
const NOT_SENT = { edit: undefined, unsure: false };
const UNSURE = { edit: undefined, unsure: true };

/** How long each message between the window and main takes in {@link writing}, in milliseconds. */
const TRIP = 3;

/** What an editor here does nothing of. */
function none(): void {}

/** A way between the window and main, whose messages come in order, each {@link TRIP} after. */
function inOrder(): () => Promise<unknown> {
  let last: Promise<unknown> = Promise.resolve();
  return () => {
    const trip = new Promise((resolve) => setTimeout(resolve, TRIP));
    return (last = Promise.all([last, trip]));
  };
}

/** The editor of a box, `begun` in it, as far as what's typed, sent and attached here asks of it. */
function editor(begun: string, changed: (text: string) => void): Composer {
  let text = begun;
  const made: Partial<Record<keyof Composer, unknown>> = {
    get text() {
      return text;
    },
    mode: 'insert',
    onScreen: true,
    replace: (from: number, to: number, by: string) => {
      text = text.slice(0, from) + by + text.slice(to);
      changed(text);
    },
    insert: (by: string) => {
      text += by;
      changed(text);
    },
    freeze: none,
    focus: none,
    close: none,
    dismiss: none,
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are asked for.
  return made as unknown as Composer;
}

/**
 * A comment written in the window on pull request `number`, "Ship it?", joined to its main: what the
 * window asks comes in order, and so do main's answers, and what it says by itself, each {@link TRIP}
 * after.
 */
function writing(number: number) {
  const id = `b${number}`;
  const [there, back, says] = [inOrder(), inOrder(), inOrder()];
  const view = { ...VIEW, id, number };
  const made = main(view, undefined, (now) => {
    void says().then(() => takeDrafts(now));
  });
  const { github, writer, store } = made;
  type Requests = typeof contract.requests;
  /** Has main do `does` as the window asks it for what `name` is. */
  const answers = <Name extends keyof Requests>(
    name: Name,
    does: (input: InputOf<Requests[Name]>) => unknown,
  ) => {
    asks[`comments.${name}`] = async (input) => {
      await there();
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as the contract has it.
      const answer = await does(input as InputOf<Requests[Name]>);
      await back();
      return answer;
    };
  };
  /** Whether main refuses a send before it takes it, as where the view shows a layer by then. */
  let refuses = false;
  answers('draft', ({ place, text, home, on, moves: told, ...saved }) =>
    writer.save(id, LOGIN, place, text, home, on, { ...saved, heard: told }),
  );
  answers('discard', ({ place, moves: told }) => writer.discard(id, LOGIN, place, told));
  answers('send', ({ place, text, how, moves: told, goes, send }) =>
    refuses
      ? { kind: 'refused', refusal: { kind: 'run' } }
      : writer.send(id, place, text, how, { heard: told, goes, send }),
  );
  asks['comments.attachable'] = () => ({ kind: 'open', login: LOGIN });
  let uploaded: ((now: UploadOutcome) => void) | undefined;
  asks['comments.upload'] = () => new Promise((resolve) => (uploaded = resolve));
  open.tab = { kind: 'pull', id, owner: 'rozed-dev', repo: 'e2e', number };
  knowPull(open.tab);
  const box = keepWords(id, onLine(9), 'Ship it?');
  const ahead = { box, goes: '', close: () => undefined, left: () => undefined };
  const on = aheadEvents(ahead);
  const composer = editor('Ship it?', (text) => on.change(text));
  drawnAhead(ahead, composer);
  const pull = new PullRef('rozed-dev', 'e2e', number);
  return {
    github,
    box,
    press: (how: 'review' | 'now') => sendIn(box, how),
    /** Types `more` after what it says, and has it saved now. */
    adds: (more: string) => {
      composer.insert(more);
      box.saveNow();
    },
    /** Something else of the drafts changes, so main says how they all stand. */
    says: () => writer.save(id, LOGIN, onLine(20), `Another, ${Math.random()}`),
    refusing: (now: boolean) => {
      refuses = now;
    },
    /** Its box, open again, takes a file. */
    attach: () => {
      drawnAhead(ahead, composer);
      on.files?.([new File([new Uint8Array(4)], 'shot.png', { type: 'image/png' })]);
    },
    attached: () =>
      uploaded?.({
        kind: 'uploaded',
        markdown: '![shot](https://example.com/a.png)',
        viaGh: false,
      }),
    /** A push comes, and the view shows it. */
    pushed: () => {
      github.head = NEWER;
      Object.assign(view, { shown: NEWER, latest: NEWER });
      return writer.headShown(id);
    },
    /** What main has of the drafts on it: the push each is on, and what it was pressed to go in. */
    kept: () =>
      store
        .of(LOGIN, pull)
        .map(({ place, pressed }) => [place.kind === 'thread' && place.commit, pressed]),
    /** What the dialog says a review leaves out now, and what main has the comment as pressed to go in. */
    left: () => [missed.get(id), store.get(LOGIN, pull, onLine(9))?.pressed],
    /** Whether main has it as one that waits for a file. */
    waits: () => store.get(LOGIN, pull, onLine(9))?.waits !== null,
  };
}

/** Does each of `todo` so many milliseconds from now, and lets all it asks for be over. */
async function inTime(
  ...todo: readonly (readonly [ms: number, does: () => unknown])[]
): Promise<void> {
  for (const [ms, does] of todo) setTimeout(() => void does(), ms);
  await vi.advanceTimersByTimeAsync(1_000);
}

describe('what a review leaves out of the comments pressed to go in it', () => {
  beforeEach(() => {
    installBridge(asks);
  });

  test('is none that a read finds on GitHub, whatever’s typed in it as it does', async () => {
    for (let ms = -TRIP; ms <= 3 * TRIP; ms += 1) {
      const { github, press, adds, left } = writing(1_000 + ms);
      github.comes.push('lost, taken');
      void press('review');
      await vi.advanceTimersByTimeAsync(1_000);
      github.up = false;
      await vi.advanceTimersByTimeAsync(80_000);
      expect(left()).toEqual([[UNSURE], 'review']);
      const found = () => {
        github.up = true;
        github.reads();
      };
      await inTime([10, found], [10 + ms, () => adds(' Now.')]);
      expect([ms, ...left()]).toEqual([ms, [], null]);
    }
  });

  test.each([
    ['has', 'lost, taken'],
    ['never got', 'lost, never got'],
  ] as const)(
    'is one nobody can tell of though it’s discarded and brought back, whenever, until Lo finds that GitHub %s it',
    async (_what, comes) => {
      const taken = comes === 'lost, taken';
      for (let ms = 0; ms <= 4 * TRIP; ms += 1) {
        const { github, box, press, left, kept } = writing((taken ? 7_000 : 8_000) + ms);
        github.comes.push(comes);
        void press('review');
        await vi.advanceTimersByTimeAsync(1_000);
        github.up = false;
        await vi.advanceTimersByTimeAsync(80_000);
        await inTime([0, () => act(box, 'discard')], [ms, undiscard]);
        expect([ms, ...left()]).toEqual([ms, [UNSURE], 'review']);
        github.up = true;
        await vi.advanceTimersByTimeAsync(60_000);
        expect([ms, left()[0], kept()]).toEqual(
          taken ? [ms, [], []] : [ms, [NOT_SENT], [[HEAD, 'review']]],
        );
      }
    },
  );

  test('is none that GitHub has, though it’s discarded as a read finds it, and brought back', async () => {
    for (let ms = -TRIP; ms <= 3 * TRIP; ms += 1) {
      const { github, box, press, left } = writing(9_000 + ms);
      github.comes.push('lost, taken');
      void press('review');
      await vi.advanceTimersByTimeAsync(1_000);
      github.up = false;
      await vi.advanceTimersByTimeAsync(80_000);
      const found = () => {
        github.up = true;
        github.reads();
      };
      const drops = () => {
        act(box, 'discard');
        undiscard();
      };
      await inTime([10, found], [10 + ms, drops]);
      // Discarded first, it's looked for again.
      await inTime();
      expect([ms, left()[0]]).toEqual([ms, []]);
    }
  });

  test.each([
    ['takes', 'taken'],
    ['refuses', 'refused'],
  ] as const)(
    'counts one pressed as a push moves it once, whenever, that GitHub %s',
    async (_what, comes) => {
      for (let ms = -2 * TRIP; ms <= 3 * TRIP; ms += 1) {
        const number = (comes === 'taken' ? 10_000 : 11_000) + ms;
        const { github, box, press, pushed, left, kept } = writing(number);
        box.saveNow();
        await inTime();
        github.comes.push(comes);
        await inTime([10, pushed], [10 + ms, () => press('review')]);
        expect([ms, left()[0], kept()]).toEqual(
          comes === 'taken' ? [ms, [], []] : [ms, [NOT_SENT], [[NEWER, 'review']]],
        );
      }
    },
  );

  test('is one main refused before it took it, whatever’s typed in it, and main says, as it hears', async () => {
    for (let later = 0; later <= 4 * TRIP; later += 1) {
      for (let said = 0; said <= 4 * TRIP; said += 2) {
        const { press, adds, says, refusing, left } = writing(2_000 + 100 * later + said);
        await inTime();
        refusing(true);
        const refused = 2 * TRIP;
        await inTime(
          [0, () => press('review')],
          [refused + later, () => adds(' Now.')],
          [said, says],
        );
        expect([later, said, ...left()]).toEqual([later, said, [NOT_SENT], 'review']);
      }
    }
  });

  test.each([
    ['GitHub refuses', false],
    ['main refuses before it takes it', true],
  ])(
    'is one refused as it was sent on its own, then pressed to go in the review with a file on its way in, that %s',
    async (_who, atOnce) => {
      for (let said = 0; said <= 4 * TRIP; said += 1) {
        const number = (atOnce ? 6_000 : 5_000) + said;
        const { github, box, press, says, refusing, attach, attached, left, waits } =
          writing(number);
        github.comes.push('refused', 'refused');
        await inTime([0, () => press('now')]);
        expect(left()).toEqual([[], 'alone']);
        attach();
        await inTime([2 * TRIP, () => press('review')], [said, says]);
        expect(box.state.uploading).toBe(true);
        expect(left()[0]).toEqual([]);
        expect(waits()).toBe(true);
        refusing(atOnce);
        attached();
        await inTime();
        expect([said, ...left(), waits()]).toEqual([said, [NOT_SENT], 'review', false]);
      }
    },
  );
});
