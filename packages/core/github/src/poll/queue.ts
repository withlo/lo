/**
 * One request queue per account: what the screen waits on goes first, several requests at once,
 * within what GitHub lets an account ask for (`docs/design.md`, "Requests at once").
 */

import type { RequestGate } from '../client.ts';

/**
 * Who waits on a read: someone looking at the screen (`foreground`); the tab on screen, for what it
 * shows once that's in, or beside it, as a pull request's merge status (`next`); or nobody in
 * particular, as for another tab's polls and a repository's lists (`background`).
 */
export type ReadPriority = 'foreground' | 'next' | 'background';

/**
 * A read's priority: fixed, or as it stands whenever a request could go, for a read whose tab may
 * be hidden or shown meanwhile.
 */
export type ReadPriorityNow = ReadPriority | (() => ReadPriority);

/** The priorities, soonest first. */
const PRIORITIES: readonly ReadPriority[] = ['foreground', 'next', 'background'];

/** A read's priority as it stands now. */
export function priorityNow(priority: ReadPriorityNow): ReadPriority {
  return typeof priority === 'function' ? priority() : priority;
}

/** The soonest of `priorities`: `background` for none. */
export function soonest(priorities: readonly ReadPriority[]): ReadPriority {
  return PRIORITIES.find((each) => priorities.includes(each)) ?? 'background';
}

/** The most requests under way at once. GitHub's limit is 100, for everything the user runs. */
const MOST = 8;
/**
 * How many reads may be under way for one more of each priority to go: one place is always a
 * write's, three are kept for what someone looks at the screen for, and what nobody waits on goes
 * once the tab on screen asks for little.
 */
const MOST_READS: Readonly<Record<ReadPriority, number>> = {
  foreground: 7,
  next: 4,
  background: 3,
};

/** How far back GitHub's limit on GraphQL's own time counts, in milliseconds. */
const MINUTE = 60_000;
/**
 * How much of the last minute GraphQL may have taken, in milliseconds, for a read of each priority
 * to go still. GitHub allows an account 60 seconds of its servers' time in each minute, and says
 * nothing of how much is left: how long the answers took is the most they can have used. Past what
 * a foreground read has, requests go one at a time, which can't use more than that.
 */
const MOST_SPENT: Readonly<Record<ReadPriority, number>> = {
  foreground: MINUTE,
  next: 40_000,
  background: 20_000,
};
/** How often to look again while reads wait for GraphQL's time in the last minute to come down. */
const LOOK_AGAIN = 1000;

/** A request waiting to go. */
interface Waiter {
  /** A read's priority now; nothing for a write. */
  readonly priority: ReadPriorityNow | undefined;
  readonly graphql: boolean;
  readonly start: (done: () => void) => void;
}

/** A request under way, or a write of a few. */
interface Under {
  readonly priority: ReadPriorityNow | undefined;
}

/** When a request GraphQL answers began, and when it ended, once it has. */
interface Span {
  readonly from: number;
  to: number | undefined;
}

/**
 * Runs an account's requests, up to eight at once: a write, and seven reads.
 *
 * Writes go one at a time, each at least the spacing after the one before it ended, as GitHub asks,
 * and never wait for a read. Reads go in the order they came, those someone looking at the screen
 * waits on first, then what else the tab on screen shows, which leaves three places for the first
 * kind, then, one at a time, the rest. A read's priority is taken as it stands whenever a place is
 * free, so a read follows its tab as it's hidden or shown again.
 *
 * Reads nobody waits on hold off while GraphQL has taken much of the last minute, and everything
 * goes one at a time once it has taken all of it, or for as long as {@link RequestQueue.slow} says.
 */
export class RequestQueue {
  readonly #spacing: number;
  readonly #clock: () => number;
  readonly #writes: Waiter[] = [];
  readonly #reads: Waiter[] = [];
  readonly #under = new Set<Under>();
  /** The requests GraphQL answered, or is answering, that the last minute holds some of. */
  #spans: Span[] = [];
  /** When the last write ended, by `#clock`. */
  #lastWrite: number | undefined;
  /** Until when requests go one at a time, by `#clock`. */
  #slowUntil: number | undefined;
  /** What starts the requests that only had to wait for time to pass. */
  #timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * A queue whose writes start at least `spacing` milliseconds after the previous write ended, by
   * `clock`, which only moves forward.
   */
  constructor(spacing: number, clock: () => number = () => performance.now()) {
    this.#spacing = spacing;
    this.#clock = clock;
  }

  /**
   * A gate that waits for a place before each of a client's requests, and holds it until the answer
   * is read ({@link GithubClient.gated}): each request goes as `priority` says it stands when a
   * place is free. One given up on through `signal` while it waits is never made.
   */
  gate(priority: ReadPriorityNow, signal?: AbortSignal): RequestGate {
    return (graphql) => this.#place(priority, graphql, signal);
  }

  /**
   * Makes and runs a write (a mutation) once the one before it has ended and the spacing after it is
   * over, holding its place until all of it has. One given up on through `signal` while it waits is
   * never made.
   */
  async write<T>(request: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    // GitHub counts a mutation's own time too, and a write may be several.
    const done = await this.#place(undefined, true, signal);
    try {
      if (signal?.aborted) throw abandoned(signal);
      try {
        return await request();
      } finally {
        this.#lastWrite = this.#clock();
      }
    } finally {
      done();
    }
  }

  /** Has requests go one at a time until `until`, by the clock, as after GitHub asked for fewer. */
  slow(until: number): void {
    this.#slowUntil = Math.max(until, this.#slowUntil ?? until);
  }

  /**
   * Waits for a place, for a read of `priority`, or a write without one, and resolves with the
   * function that gives it up, which does so once however often it's called.
   */
  #place(
    priority: ReadPriorityNow | undefined,
    graphql: boolean,
    signal: AbortSignal | undefined,
  ): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(abandoned(signal));
    const waiting = priority === undefined ? this.#writes : this.#reads;
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        priority,
        graphql,
        start: (done) => {
          signal?.removeEventListener('abort', leave);
          resolve(done);
        },
      };
      const leave = () => {
        waiting.splice(waiting.indexOf(waiter), 1);
        reject(abandoned(signal));
        // What waited behind it may go.
        this.#start();
      };
      signal?.addEventListener('abort', leave, { once: true });
      waiting.push(waiter);
      this.#start();
    });
  }

  /** Starts every waiting request there's a place for now. */
  #start(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    for (let next = this.#next(); next; next = this.#next()) next.start(this.#begin(next));
  }

  /** Notes that `waiter`'s request is under way, until the function returned is called. */
  #begin({ priority, graphql }: Waiter): () => void {
    const under: Under = { priority };
    this.#under.add(under);
    const span: Span = { from: this.#clock(), to: undefined };
    if (graphql) this.#spans.push(span);
    return () => {
      if (!this.#under.delete(under)) return;
      span.to = this.#clock();
      this.#start();
    };
  }

  /** Takes the request to go next out of those waiting, if one may go now. */
  #next(): Waiter | undefined {
    const now = this.#clock();
    const spent = this.#spent(now);
    const slow = (this.#slowUntil ?? now) > now || spent >= MOST_SPENT.foreground;
    if (this.#under.size >= (slow ? 1 : MOST)) return undefined;
    const reading = [...this.#under].flatMap(({ priority }) => priority ?? []);

    if (this.#writes.length > 0 && reading.length === this.#under.size) {
      const wait = this.#lastWrite === undefined ? 0 : this.#lastWrite + this.#spacing - now;
      if (wait <= 0) return this.#writes.shift();
      this.#lookIn(wait);
    }

    if (this.#reads.length === 0) return undefined;
    const priorities = this.#reads.map(({ priority }) => priorityNow(priority ?? 'background'));
    const first = soonest(priorities);
    if (reading.length >= MOST_READS[first]) return undefined;
    if (first === 'background' && reading.some((each) => priorityNow(each) === 'background')) {
      return undefined;
    }
    if (first !== 'foreground' && spent >= MOST_SPENT[first]) {
      this.#lookIn(LOOK_AGAIN);
      return undefined;
    }
    return this.#reads.splice(priorities.indexOf(first), 1)[0];
  }

  /** Looks for what may go again in `wait`, or sooner if that was asked for since the last start. */
  #lookIn(wait: number): void {
    this.#timer ??= setTimeout(() => this.#start(), wait);
  }

  /** How long GraphQL took of the minute before `now`, over every request, those under way among them. */
  #spent(now: number): number {
    const since = now - MINUTE;
    this.#spans = this.#spans.filter(({ to }) => to === undefined || to > since);
    return this.#spans.reduce((spent, { from, to = now }) => spent + to - Math.max(from, since), 0);
  }
}

/** The error a request given up on through `signal` fails with: the signal's reason, if it's an error. */
export function abandoned(signal: AbortSignal | undefined): Error {
  const reason: unknown = signal?.reason;
  return reason instanceof Error
    ? reason
    : new Error('the request was given up on', { cause: reason });
}

/** `promise`, or the reason `signal` gives once it gives up first. */
export function untilGivenUp<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return promise;
  if (signal.aborted) return Promise.reject(abandoned(signal));
  return new Promise<T>((resolve, reject) => {
    const giveUp = () => reject(abandoned(signal));
    signal.addEventListener('abort', giveUp, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', giveUp))
      .catch(() => {});
  });
}
