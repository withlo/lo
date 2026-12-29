// Each view's review threads and your pending review, in main: read through the account's poller,
// which keeps them, once the view has been on screen, and followed as the poller reads them again,
// as the revisions follow the push history. Switched to another account, a view keeps the threads
// it has until that account's are read, without what was the old account's own. A first read that can't be answered, because GitHub
// can't be reached, the account is signed out or the rate limit holds every read, fails with why,
// so the window isn't left waiting for it. The poller reads them again only for the pull request
// on screen, so a hidden view keeps what it had and catches up once it's shown. A view that acts as
// nobody, or shows a run of a stack's layers, reads none. With them goes the comparison of
// revisions the view shows, which says where its threads are. What's sent of them each time is what
// changed (`../sendings.ts`). Nothing here calls Electron.

import { isDeepStrictEqual } from 'node:util';

import {
  type Cached,
  GithubError,
  PENDING_REVIEW,
  type PendingReviewRead,
  type PollEvent,
  type Poller,
  type PollStatus,
  PullRef,
  type ReadKind,
  type ReadPriority,
  REVIEW_THREADS,
  type ReviewThreadList,
} from '@lo/github';
import { pendingReviewFrom, threadFromGithub } from '@lo/review';

import { githubCause, type Cause } from '../../../ipc/cause.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import {
  BODY_LIMIT,
  type Compared,
  type PendingReviewRow,
  type ReviewView,
  type ThreadRow,
  type ThreadsSent,
  type ThreadsView,
} from '../contract.ts';
import { type AsOf, sendingOf } from '../sendings.ts';

/** What the threads use of an account's poller: its two reads, its events and its status. */
export interface ThreadsPoller extends Pick<
  Poller,
  'reviewThreads' | 'pendingReview' | 'readAfresh' | 'onEvent' | 'onChange' | 'status'
> {
  cachedRead<T>(pull: PullRef, kind: ReadKind<T>): Cached<T> | undefined;
}

export interface ThreadReadsOptions {
  /** The poller of each account, as the accounts feature provides it. */
  readonly poller: (login: string) => Promise<ThreadsPoller>;
  /** What main has of a view now, or nothing once it's closed. */
  readonly view: (id: string) => PullTabInfo | undefined;
  /** The view on screen, if a pull request's is. */
  readonly onScreen: () => string | undefined;
  /** The comparison of revisions a view shows, if it shows one. */
  readonly compared: (id: string) => Compared | null;
  readonly publishThreads: (sent: ThreadsSent) => void;
  readonly publishReview: (view: ReviewView) => void;
  /** Which sends from Lo made what's read of a pull request, as an account. */
  readonly sends?: {
    /** `threads`, each comment sent from Lo naming its send. */
    readonly named: (login: string, pull: PullRef, threads: readonly ThreadRow[]) => ThreadRow[];
    /** The sends taken by now, which your pending review counts. */
    readonly taken: () => string[];
  };
  readonly log: (line: string) => void;
}

/** The longest a read asked for again is waited on, in milliseconds. */
const READ_WAIT = 30_000;

/** A view followed: whose and which pull request, and what's been read of it. */
interface Followed {
  readonly id: string;
  readonly pull: PullRef;
  /** The account it reads as, once it acts as one. */
  readonly login: string | undefined;
  readonly run: boolean;
  /** Whether its reads have been asked for: once, the first time it's on screen. */
  started: boolean;
  poller: ThreadsPoller | undefined;
  stop: (() => void) | undefined;
  /** The poller's values last taken, so the same value isn't sent again. */
  threadsRead: ReviewThreadList | undefined;
  reviewRead: PendingReviewRead | undefined;
  threads: ThreadsView;
  /** Its threads as last sent, which the next sending goes on from. */
  sent: AsOf | undefined;
  review: ReviewView;
  /** Whether `threads` are still those another account read, which the view acted as before. */
  carried: boolean;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether two logins name one account: GitHub's ignore case. */
function sameLogin(a: string | undefined, b: string | undefined): boolean {
  return a?.toLowerCase() === b?.toLowerCase();
}

/** Which sends made which of the comments in `threads`, and which threads may be on other lines. */
function namesIn(threads: readonly ThreadRow[]): string {
  return threads
    .flatMap(({ id: thread, baseMoved, comments }) => [
      ...(baseMoved ? [thread] : []),
      ...comments.flatMap(({ id, sent }) => (sent === undefined ? [] : `${id} ${sent}`)),
    ])
    .join('\n');
}

/**
 * `rows`, each that says what the thread did in `before` as the same object, which isn't sent
 * again.
 */
function keeping(before: readonly ThreadRow[], rows: readonly ThreadRow[]): ThreadRow[] {
  const had = new Map(before.map((row) => [row.id, row]));
  return rows.map((row) => {
    const was = had.get(row.id);
    return was && isDeepStrictEqual(was, row) ? was : row;
  });
}

/** Whether two comparisons are the same, or both none. */
function sameCompared(a: Compared | null, b: Compared | null): boolean {
  return a?.key === b?.key && a?.from === b?.from && a?.replayed === b?.replayed;
}

/**
 * Why no read can be answered now, as `status` says, for the window to word: GitHub gives no
 * answer, by why, `login` is signed out, or the rate limit holds every read until it resets.
 * Nothing when reads go on.
 */
export function stallOf(status: PollStatus, login: string): Cause | undefined {
  if (status.signedOut) return { kind: 'signedOut', login };
  if (status.offline) return githubCause(status.offline.cause);
  if (status.rateLimit.kind === 'paused') {
    return { kind: 'rateLimit', resets: Math.round(status.rateLimit.until) };
  }
  return undefined;
}

/** The longest path a thread may be on and still be sent: none of the diff's is longer. */
const PATH_LIMIT = 4096;

/**
 * The threads GitHub gave, as the window takes them: those on a path longer than any file the diff
 * shows left out, and what GitHub says of a comment cut to what the window takes.
 */
export function threadRows(list: ReviewThreadList): ThreadRow[] {
  return list.nodes.flatMap((node) => {
    if (node.path.length > PATH_LIMIT) return [];
    const types = new Map<string, string>();
    for (const comment of node.comments.nodes ?? []) {
      if (!comment?.author) continue;
      const { __typename: type } = comment.author;
      types.set(comment.id, type);
    }
    const thread = threadFromGithub(node);
    const row: ThreadRow = {
      id: thread.id,
      path: thread.path,
      subject: thread.subject,
      side: thread.side,
      startSide: thread.startSide ?? null,
      line: thread.line ?? null,
      startLine: thread.startLine ?? null,
      originalLine: thread.originalLine ?? null,
      originalStartLine: thread.originalStartLine ?? null,
      outdated: thread.outdated,
      resolved: thread.resolved,
      currentOn: thread.currentOn ?? null,
      writtenOn: thread.writtenOn ?? null,
      comments: thread.comments.map((comment) => ({
        id: comment.id,
        author: comment.author ?? null,
        authorType: types.get(comment.id)?.slice(0, 64) ?? null,
        body: comment.body.slice(0, BODY_LIMIT),
        state: comment.state,
        createdAt: comment.createdAt.slice(0, 64),
        url: comment.url.slice(0, 2048),
        hidden: comment.hidden?.slice(0, 64) ?? null,
        viewerCanUpdate: comment.viewerCanUpdate,
        viewerCanDelete: comment.viewerCanDelete,
        review: comment.review ?? null,
      })),
      viewerCanReply: thread.viewerCanReply,
      viewerCanResolve: thread.viewerCanResolve,
      viewerCanUnresolve: thread.viewerCanUnresolve,
    };
    return [row];
  });
}

/** Your pending review as GitHub's answer says it, as the window takes it. */
export function reviewRow(read: PendingReviewRead): PendingReviewRow {
  if (read.kind === 'unknown') return { kind: 'unknown' };
  const review = pendingReviewFrom(read.review);
  if (!review) return { kind: 'none' };
  return {
    kind: 'pending',
    id: review.id,
    commit: review.commit ?? null,
    comments: review.comments,
  };
}

/**
 * `threads` without what was the account's own that read them: its pending comments, and what it
 * could do to them.
 */
function withoutYours(threads: readonly ThreadRow[]): ThreadRow[] {
  return threads.flatMap((thread) => {
    const comments = thread.comments
      .filter((comment) => comment.state !== 'PENDING')
      .map((comment) => ({ ...comment, viewerCanUpdate: false, viewerCanDelete: false }));
    if (comments.length === 0) return [];
    const none = { viewerCanReply: false, viewerCanResolve: false, viewerCanUnresolve: false };
    return [{ ...thread, ...none, comments }];
  });
}

export class ThreadReads {
  readonly #options: ThreadReadsOptions;
  readonly #views = new Map<string, Followed>();
  /** How many sendings of threads there have been, of every view's. */
  #sendings = 0;
  #stopped = false;

  constructor(options: ThreadReadsOptions) {
    this.#options = options;
  }

  /**
   * Follows view `id` as it is now: a new pull request or account starts it afresh, keeping the
   * threads of one switched to another account, and once it's on screen, its reads are asked for. A
   * closed view is let go.
   */
  follow(id: string): void {
    if (this.#stopped) return;
    const info = this.#options.view(id);
    if (!info) {
      this.#drop(id);
      return;
    }
    const login = info.acting?.kind === 'account' ? info.acting.login : undefined;
    const pull = new PullRef(info.repository.owner, info.repository.name, info.number);
    const run = info.run !== undefined;
    let followed = this.#views.get(id);
    if (
      !followed ||
      followed.pull.key !== pull.key ||
      !sameLogin(followed.login, login) ||
      followed.run !== run
    ) {
      const before = followed;
      before?.stop?.();
      followed = this.#fresh(id, pull, login, run);
      if (before && login !== undefined && before.pull.key === pull.key && before.run === run) {
        this.#carry(before, followed);
      }
      this.#views.set(id, followed);
      this.#sendThreads(followed);
      this.#sendReview(followed);
    }
    const status = run ? 'run' : info.acting?.kind === 'anonymous' ? 'signIn' : undefined;
    if (status && followed.threads.status !== status) {
      followed.threads = {
        ...followed.threads,
        status,
        threads: [],
        missing: 0,
        problem: null,
        stall: undefined,
      };
      this.#sendThreads(followed);
    }
    this.compared(id);
    // Read for the first time once it's on screen, before GitHub says which head it's at.
    if (login !== undefined && !run && !followed.started && this.#options.onScreen() === id) {
      followed.started = true;
      void this.#watch(followed, login);
    }
  }

  /** The comparison view `id` shows may have changed: its threads say so if it did. */
  compared(id: string): void {
    const followed = this.#views.get(id);
    if (!followed || followed.run) return;
    const now = this.#options.compared(id);
    if (sameCompared(now, followed.threads.compared)) return;
    followed.threads = { ...followed.threads, compared: now };
    this.#sendThreads(followed);
  }

  /**
   * Reads view `id`'s threads again now: with its pending review and as from the start after a read
   * that failed, and keeping what's held after one GitHub left something out of, which settles once
   * that read has answered. A read that's working, or gave everything, is left as it is.
   */
  async reread(id: string): Promise<void> {
    const followed = this.#views.get(id);
    if (followed?.threads.status === 'failed') {
      this.#drop(id);
      this.follow(id);
    } else if (followed?.poller && followed.threads.missing > 0) {
      await this.#readAfresh(followed, followed.poller);
    }
  }

  /**
   * Has `poller` read `followed`'s threads again at once, whatever wait its failures set, and settles
   * once that read has answered, however it went. The network, the token or the rate limit can keep
   * it from answering, so it also settles once the poller can't read, and after half a minute.
   */
  async #readAfresh(followed: Followed, poller: ThreadsPoller): Promise<void> {
    const { pull, login = '' } = followed;
    if (stallOf(poller.status(), login) !== undefined) return;
    const stops: (() => void)[] = [];
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, READ_WAIT);
      stops.push(
        () => clearTimeout(timer),
        poller.onEvent((event) => {
          const isRead =
            event.kind === 'read' || event.kind === 'confirmed' || event.kind === 'readFailed';
          if (isRead && event.name === REVIEW_THREADS.name && event.pull.equals(pull)) resolve();
        }),
        poller.onChange(() => {
          if (stallOf(poller.status(), login) !== undefined) resolve();
        }),
      );
      if (poller.readAfresh(pull, REVIEW_THREADS) === undefined) resolve();
    });
    for (const stop of stops) stop();
  }

  /**
   * More is known of the comments sent to `pull` as `login`: where that names the send of another of
   * the comments read already, the threads are sent again, and where your pending review counts
   * others of them, it is.
   */
  renamed(login: string, pull: PullRef): void {
    for (const followed of this.#views.values()) {
      if (!sameLogin(followed.login, login) || followed.pull.key !== pull.key) continue;
      const { threadsRead: list, reviewRead: read } = followed;
      const rows = list && this.#rows(followed, list);
      if (rows && namesIn(rows) !== namesIn(followed.threads.threads)) {
        followed.threads = { ...followed.threads, threads: rows };
        this.#sendThreads(followed);
      }
      const review = read && this.#reviewOf(followed, read);
      if (review && review.sent?.join() !== followed.review.sent?.join()) {
        followed.review = review;
        this.#sendReview(followed);
      }
    }
  }

  /**
   * What's held of view `id`'s threads and pending review now, and the sending that said its
   * threads.
   */
  current(id: string): {
    threads: ThreadsView | undefined;
    turn: number | undefined;
    review: ReviewView | undefined;
  } {
    const followed = this.#views.get(id);
    return { threads: followed?.threads, turn: followed?.sent?.turn, review: followed?.review };
  }

  /** Follows nothing more, and sends nothing more. */
  stop(): void {
    this.#stopped = true;
    for (const followed of this.#views.values()) followed.stop?.();
    this.#views.clear();
  }

  #fresh(id: string, pull: PullRef, login: string | undefined, run: boolean): Followed {
    return {
      id,
      pull,
      login,
      run,
      started: false,
      poller: undefined,
      stop: undefined,
      threadsRead: undefined,
      reviewRead: undefined,
      threads: {
        id,
        status: run ? 'run' : 'loading',
        threads: [],
        missing: 0,
        compared: null,
        problem: null,
      },
      sent: undefined,
      review: { id, review: { kind: 'loading' } },
      carried: false,
    };
  }

  /** Keeps in `followed` the threads read `before` it, as another account. */
  #carry(before: Followed, followed: Followed): void {
    if (before.login === undefined || before.threads.status !== 'ready') return;
    const { threads, missing, compared } = before.threads;
    followed.threads = {
      ...followed.threads,
      status: 'ready',
      threads: withoutYours(threads),
      missing,
      compared,
    };
    followed.carried = true;
  }

  #drop(id: string): void {
    this.#views.get(id)?.stop?.();
    this.#views.delete(id);
  }

  /** Whether `followed` is still what view `id` is followed as. */
  #current(followed: Followed): boolean {
    return !this.#stopped && this.#views.get(followed.id) === followed;
  }

  async #watch(followed: Followed, login: string): Promise<void> {
    let poller: ThreadsPoller;
    try {
      poller = await this.#options.poller(login);
    } catch (error) {
      if (this.#current(followed)) this.#fail(followed, describe(error));
      return;
    }
    if (!this.#current(followed)) return;
    followed.poller = poller;
    const events = poller.onEvent((event) => this.#heard(followed, poller, event));
    const changes = poller.onChange(() => this.#stalled(followed, poller));
    followed.stop = () => {
      events();
      changes();
    };
    const { pull } = followed;
    // The diff's first draw waits on the first read of the view's threads while it's on screen, so
    // that read goes ahead of the rest in the account's queue.
    const waiting = (): ReadPriority =>
      this.#current(followed) && this.#options.onScreen() === followed.id
        ? 'foreground'
        : 'background';
    const [threads, review] = await Promise.allSettled([
      poller.reviewThreads(pull, waiting),
      poller.pendingReview(pull),
    ]);
    if (!this.#current(followed)) return;
    if (threads.status === 'rejected') this.#fail(followed, describe(threads.reason));
    else if (threads.value) this.#takeThreads(followed, threads.value.value);
    if (review.status === 'rejected') {
      this.#options.log(`reading the pending review: ${describe(review.reason)}`);
    } else if (review.value) this.#takeReview(followed, review.value.value);
    this.#stalled(followed, poller);
  }

  /**
   * Ends the wait for a view's first read when the poller can't answer it now: it fails with why,
   * and the threads come once a read does.
   */
  #stalled(followed: Followed, poller: ThreadsPoller): void {
    if (!this.#current(followed) || followed.poller !== poller) return;
    if (followed.threadsRead || followed.threads.status !== 'loading') return;
    const stall = stallOf(poller.status(), followed.login ?? '');
    if (stall === undefined) return;
    this.#options.log(`${followed.pull.toString()}: can't read now (${stall.kind})`);
    followed.threads = { ...followed.threads, status: 'failed', problem: null, stall };
    this.#sendThreads(followed);
  }

  #heard(followed: Followed, poller: ThreadsPoller, event: PollEvent): void {
    if (!this.#current(followed) || followed.poller !== poller) return;
    switch (event.kind) {
      case 'read':
      case 'confirmed': {
        if (!event.pull.equals(followed.pull)) return;
        if (event.name === REVIEW_THREADS.name) {
          const cached = poller.cachedRead(followed.pull, REVIEW_THREADS);
          const amends = event.kind === 'read' && event.amends;
          if (cached) this.#takeThreads(followed, cached.value, amends);
        } else if (event.name === PENDING_REVIEW.name) {
          const cached = poller.cachedRead(followed.pull, PENDING_REVIEW);
          if (cached) this.#takeReview(followed, cached.value);
        }
        return;
      }
      case 'readFailed':
        if (!event.pull.equals(followed.pull) || event.name !== REVIEW_THREADS.name) return;
        // What was read before stays: it's only not current.
        if (!followed.threadsRead) this.#fail(followed, new GithubError(event.error).message);
        return;
      case 'summary':
      case 'check':
      case 'details':
      case 'openPullRequests':
      case 'trunkRules':
      case 'failed':
      case 'recovered':
        return;
      default:
        event satisfies never;
    }
  }

  /** Takes `list`, the threads as last read, which `amends` the first ones read if that says so. */
  #takeThreads(followed: Followed, list: ReviewThreadList, amends = false): void {
    if (followed.threadsRead === list) return;
    followed.threadsRead = list;
    followed.carried = false;
    followed.threads = {
      ...followed.threads,
      status: 'ready',
      threads: this.#rows(followed, list),
      missing: list.missing,
      problem: null,
      stall: undefined,
      amends: amends || undefined,
    };
    this.#sendThreads(followed);
  }

  /** The threads in `list` as `followed`'s view takes them: those it has already as they are. */
  #rows({ login, pull, threads }: Followed, list: ReviewThreadList): ThreadRow[] {
    const rows = threadRows(list);
    const { sends } = this.#options;
    const named = sends && login !== undefined ? sends.named(login, pull, rows) : rows;
    return keeping(threads.threads, named);
  }

  #takeReview(followed: Followed, read: PendingReviewRead): void {
    if (followed.reviewRead === read) return;
    followed.reviewRead = read;
    followed.review = this.#reviewOf(followed, read);
    this.#sendReview(followed);
  }

  /** Your pending review as `followed`'s view takes it, with the sends it counts. */
  #reviewOf({ id }: Followed, read: PendingReviewRead): ReviewView {
    const sent = this.#options.sends?.taken();
    return { id, review: reviewRow(read), ...(sent?.length ? { sent } : {}) };
  }

  #fail(followed: Followed, problem: string): void {
    this.#options.log(`${followed.pull.toString()}: ${problem}`);
    // What was read before stays, as another account: it's only not current.
    if (followed.carried) return;
    followed.threads = {
      ...followed.threads,
      status: 'failed',
      problem: problem.slice(0, 4096),
      stall: undefined,
    };
    this.#sendThreads(followed);
  }

  #sendThreads(followed: Followed): void {
    this.#sendings += 1;
    const sent = sendingOf(followed.threads, this.#sendings, followed.sent);
    // Counted whether or not it gets there: a window it didn't get to asks for them all.
    followed.sent = { turn: sent.turn, threads: followed.threads.threads };
    try {
      this.#options.publishThreads(sent);
    } catch (error) {
      this.#options.log(`sending the threads: ${describe(error)}`);
    }
  }

  #sendReview(followed: Followed): void {
    try {
      this.#options.publishReview(followed.review);
    } catch (error) {
      this.#options.log(`sending the pending review: ${describe(error)}`);
    }
  }
}
