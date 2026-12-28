// A review whose comments GitHub hadn't all answered for as it was pressed, as main has the comments
// and the review feature joined: what GitHub is sent, and in what order, is never a review with fewer
// comments than its dialog counted, nor one with more, nor one with a comment the reader then deletes.

import {
  GithubError,
  type PendingReviewRead,
  type PullRef,
  REVIEW_THREADS,
  PENDING_REVIEW,
  type ReviewThread,
  type ReviewThreadList,
  type ReviewWrite,
  type ReviewWriteRefusal,
  type Sent,
  type Took,
} from '@lo/github';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { openDatabase } from '../main/database.ts';
import { migrate } from '../main/migrations.ts';
import { TestWindow } from '../main/test/window.ts';
import {
  type ActsView,
  type DraftsView,
  sentId,
  type ThreadPlaceRow,
} from './comments/contract.ts';
import { DraftStore } from './comments/main/drafts.ts';
import { PressedStore as ActsPressed } from './comments/main/pressed.ts';
import { summaries } from './comments/main/summary.ts';
import { Writer, type WriterPoller } from './comments/main/writer.ts';
import type { Submission } from './review/contract.ts';
import { PressedStore } from './review/main/pressed.ts';
import { Submitter, type SubmitPoller } from './review/main/submitter.ts';
import { writtenIn, type PullTabInfo } from './tab/service.ts';

const migrations = import.meta.glob<string>('./*/migrations/*.sql', {
  eager: true,
  query: '?raw',
  import: 'default',
});

const HEAD = 'a'.repeat(40);
const LOGIN = 'rozed-bot';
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

/** GitHub's #94, by rozed-bot's pending review, and the poller of it. */
class Github {
  /** The comments of the pending review, by ID. */
  readonly pending = new Map<string, Held>([
    [FIRST, { body: 'First.', line: 2, createdAt: '2026-11-13T11:00:00Z' }],
  ]);
  /** The comments reviews published, by ID. */
  readonly #public = new Map<string, Held>();
  /** Each write it was sent, in order. */
  readonly writes: string[] = [];
  /** What comes of the next writes: they're taken once these run out. */
  readonly comes: Comes[] = [];
  /** The reviews submitted: each one's verdict, and the text of the comments it published. */
  readonly published: { event: string; comments: string[] }[] = [];
  /** Whether it can be read. */
  up = true;
  /** The threads as the poller has them: a write whose answer is lost leaves them as they were. */
  #threads = this.threads();
  #made = 1;

  get poller(): WriterPoller & SubmitPoller {
    const made: Partial<Record<keyof (WriterPoller & SubmitPoller), unknown>> = {
      pullRequest: () => ({
        details: { id: 'PR_94', headRefOid: HEAD, author: { login: 'mira-chen' } },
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
      sendReview: (_pull: PullRef, write: ReviewWrite, hooks?: { going?: () => void }) => {
        hooks?.going?.();
        return this.#answer(...this.#asked(write));
      },
      deleteComment: (_pull: PullRef, { id }: { id: string }) =>
        this.#answer(`delete ${this.pending.get(id)?.body ?? id}`, () => {
          this.pending.delete(id);
        }),
      editComment: (_pull: PullRef, { id }: { id: string }, body: string) => {
        const held = this.pending.get(id);
        return this.#answer(`edit ${held?.body ?? id}`, () => {
          if (held) this.pending.set(id, { ...held, body });
        });
      },
      readOnce: (request: (client: unknown) => Promise<unknown>) => request(this.#client),
      readAfresh: () => undefined,
      readSince: () => ({ kind: 'stale' }),
      pendingReview: () => Promise.resolve(undefined),
      writesHeldUntil: () => undefined,
      took: (_pull: PullRef, _changes: readonly Took[]) => undefined,
      onEvent: () => () => undefined,
    };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only these are asked for.
    return made as unknown as WriterPoller & SubmitPoller;
  }

  /** The reader's comments, as the dialog lists them. */
  get ids(): string[] {
    return [...this.pending.keys()];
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
    if (write.kind !== 'submitReview') throw new Error(`Not a write made here: ${write.kind}`);
    const { event } = write.variables;
    const submits = (): Sent => {
      const comments = [...this.pending.values()].map(({ body }) => body);
      this.published.push({ event, comments });
      for (const [id, held] of this.pending) this.#public.set(id, { ...held, state: 'SUBMITTED' });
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
      return { review: 'PRR_1', thread: `T_${id}`, comment: id, commit: HEAD };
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
      const held = this.pending.get(comment) ?? this.#public.get(comment);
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

/** Main, with #94 open in one tab, its pending review holding `First.`, and GitHub as it goes. */
function main() {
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
  const github = new Github();
  const { poller } = github;
  const drafts: DraftsView[] = [];
  const acts: ActsView[] = [];
  const said: Submission[] = [];
  const store = new DraftStore(database);
  const view = (id: string) => (id === VIEW.id ? VIEW : undefined);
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
    publish: (each) => drafts.push(each),
    publishActs: (each) => acts.push(each),
    log: () => undefined,
    settleAfter: 10_000,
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
    readReviews: () => Promise.resolve({ reviews: [], ahead: 0 }),
    publish: (each) => said.push(each),
    summaryChanged: () => undefined,
    approvalChanged: () => undefined,
    refused: () => undefined,
    front: () => VIEW.id,
    log: () => undefined,
  });
  writer.follow(VIEW.id);
  submitter.follow(VIEW.id);
  const page = new TestWindow().page();
  let sends = 0;
  return {
    github,
    writer,
    submitter,
    /** Adds the comment `text` to your pending review, on line `line`: the ID it's drawn under. */
    add: (text: string, line = 9): string => {
      const send = `00000000-0000-4000-8000-${String((sends += 1)).padStart(12, '0')}`;
      void writer.send(VIEW.id, onLine(line), text, 'review', { send });
      return sentId(send);
    },
    /** Deletes the pending comment `id`, which says `body`. */
    remove: (id: string, body = 'First.') =>
      writer.remove(VIEW.id, `T_${id}`, id, { body, pending: true, onlyComment: true }, page),
    /** Has the pending comment `id`, which says `body`, say `text`. */
    edit: async (id: string, text: string, body = 'First.') => {
      const place = { kind: 'edit', thread: `T_${id}`, comment: id } as const;
      await writer.editing(VIEW.id, place, body);
      return writer.edit(VIEW.id, place, text);
    },
    /** Approves, from a dialog that lists `ids`. */
    approve: (ids: readonly string[]) => {
      const shown = { count: ids.length, ids: [...ids] };
      const press = { page, at: Date.now(), shown, known: true };
      return submitter.submit(VIEW.id, HEAD, 'APPROVE', '', press);
    },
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
    const review = approve([FIRST, add('Second.')]);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(stands()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(review).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'comments', why: 'unsent', count: 1 },
    });
    expect(drafts()).toMatchObject([{ text: 'Second.', sending: 'notPosted' }]);
    expect(github.writes).toEqual(['add Second.']);
    await expect(approve([FIRST])).resolves.toMatchObject({ kind: 'submitted' });
    expect(github.published).toEqual([{ event: 'APPROVE', comments: ['First.'] }]);
  });

  test('that nobody can tell of keeps it from going too, once Lo has looked three times', async () => {
    const { github, add, approve, stands, drafts } = main();
    github.comes.push('lost, taken');
    const review = approve([FIRST, add('Second.')]);
    await vi.advanceTimersByTimeAsync(1_000);
    github.up = false;
    await vi.advanceTimersByTimeAsync(68_000);
    expect(stands()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(review).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'comments', why: 'unconfirmed', count: 1 },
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
    'that GitHub didn’t do (%s) has the review not go, which would publish it; pressed with it listed, it goes with it',
    async (comes) => {
      const { github, add, remove, approve } = main();
      // Written here, so nothing but its delete keeps it from the review.
      add('Second.');
      await vi.advanceTimersByTimeAsync(0);
      github.comes.push(comes);
      void remove('C_2', 'Second.');
      const review = approve([FIRST]);
      await vi.advanceTimersByTimeAsync(31_000);
      await expect(review).resolves.toMatchObject({
        refusal: { kind: 'pendingUnseen', unseen: 1 },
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
    ['deleted', 'delete First.'],
    ['changed', 'edit First.'],
  ] as const)('never goes, and what’s asked goes at once (%s)', async (why, asked) => {
    const { github, remove, edit, review } = waiting();
    await vi.advanceTimersByTimeAsync(5_000);
    void (why === 'deleted' ? remove(FIRST) : edit(FIRST, 'First, again.'));
    await vi.advanceTimersByTimeAsync(0);
    expect(github.writes).toEqual(['add Second.', asked]);
    await expect(review).resolves.toEqual({
      kind: 'refused',
      refusal: { kind: 'comments', why, count: 1 },
    });
    await vi.advanceTimersByTimeAsync(200_000);
    expect(github.published).toEqual([]);
  });

  test.each([
    ['another in it', FIRST, 'First.'],
    ['the one it waited for', 'C_2', 'Second.'],
  ])(
    'whenever %s is deleted, as the lost answer is found, only one of the two goes',
    async (_, id, body) => {
      const ends = new Set<string>();
      // The delete is pressed ever later, by the steps main takes in the moment the answer is found.
      for (let steps = 0; steps < 60; steps += 1) {
        const { github, remove, review, drafts } = waiting();
        await vi.advanceTimersByTimeAsync(9_999);
        vi.advanceTimersByTime(1);
        for (let step = 0; step < steps; step += 1) await Promise.resolve();
        // The one looked for can be deleted once it's found.
        if (id !== FIRST && drafts().length > 0) continue;
        const deleted = remove(id, body);
        await vi.advanceTimersByTimeAsync(5_000);
        const [, ...since] = github.writes;
        const went = await review;
        const why = went.kind === 'refused' && 'why' in went.refusal ? went.refusal.why : went.kind;
        ends.add([...since, why, (await deleted).kind].join(', '));
      }
      expect(ends).toEqual(
        new Set([
          `delete ${body}, deleted, done`,
          // Published by then, it's not the pending comment the reader asked to delete.
          'submit APPROVE, submitted, refused',
        ]),
      );
    },
  );
});
