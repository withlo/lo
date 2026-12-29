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
const MOST = 16;
/**
 * How many reads may be under way for one more of each priority to go: one place is always a
 * write's, most are kept for what someone looks at the screen for, and what nobody waits on goes
 * once the tab on screen asks for little. The first has room for all that a pull request of 900 files
 * asks for as it's refreshed, so none of it waits for the rest: one of 486 asks for 11 reads at once.
 */
const MOST_READS: Readonly<Record<ReadPriority, number>> = {
  foreground: 15,
  next: 4,
  background: 3,
};
/** How many of them GraphQL may be answering: it's its own time GitHub limits ({@link MOST_SPENT}). */
const MOST_GRAPHQL = 7;

/** How far back GitHub's limit on GraphQL's own time counts, in milliseconds. */
const MINUTE = 60_000;
/**
 * How much of the last minute GraphQL may have taken, in milliseconds, for a read of it of each
 * priority to go still. GitHub allows an account 60 seconds of its servers' time in each minute, and
 * says nothing of how much is left: how long the answers took is the most they can have used. Past
 * what a foreground read has, GraphQL's reads still go, one at a time, rather than leave the reader
 * waiting for up to a minute: GitHub counts less than that, and has let 81 seconds of answers by.
 * What nobody waits on never takes it there: it counts the requests under way for all they may take,
 * and holds off however long it has waited ({@link MOST_SPENT_LONG}).
 */
const MOST_SPENT: Readonly<Record<ReadPriority, number>> = {
  foreground: MINUTE,
  next: 40_000,
  background: 20_000,
};
/** The same for a background read that has waited {@link LONG_WAIT}. */
const MOST_SPENT_LONG = 40_000;
/**
 * The most of GraphQL's own time a read can have used, in milliseconds, however long its answer took
 * to come, or never came: GitHub gives up on a request after 10 seconds.
 */
const MOST_OF_ONE = 10_000;
/** How often to look again while reads wait for GraphQL's time in the last minute to come down. */
const LOOK_AGAIN = 1000;
/**
 * How long a read may wait behind what the screen waits on, in milliseconds. One that has waited
 * longer goes whatever else waits, every other time, once GraphQL's time allows it.
 */
const LONG_WAIT = 30_000;

/** A request waiting to go. */
interface Waiter {
  /** A read's priority now; nothing for a write. */
  readonly priority: ReadPriorityNow | undefined;
  /** When it began to wait, by the queue's clock. */
  readonly since: number;
  readonly graphql: boolean;
  readonly start: (done: () => void) => void;
}

/** A request under way, or a write of a few. */
interface Under {
  readonly priority: ReadPriorityNow | undefined;
  readonly graphql: boolean;
}

/** When a request GraphQL answers began, when it ended, once it has, and the most it can have used. */
interface Span {
  readonly from: number;
  to: number | undefined;
  readonly most: number;
}

/**
 * Runs an account's requests, up to 16 at once: a write, and 15 reads, seven of them GraphQL's.
 *
 * Writes go one at a time, each at least the spacing after the one before it ended, as GitHub asks,
 * and never wait for a read. Reads go in the order they came, those someone looking at the screen
 * waits on first, then what else the tab on screen shows, which leaves most places for the first
 * kind, then, one at a time, the rest. A read's priority is taken as it stands whenever a place is
 * free, so a read follows its tab as it's hidden or shown again.
 *
 * GraphQL's reads that nobody waits on hold off while it has taken much of the last minute, and once
 * it has taken all of it, they go one at a time, whoever waits on them. Everything goes one at a time
 * for as long as {@link RequestQueue.slow} says. A read that has waited half a minute goes next,
 * whatever else waits, though never two such in a row while something else could. Only GraphQL's time
 * keeps one longer, so that what's left of its minute is for what the reader waits on.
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
  /** Whether the last read to go did because it had waited long. */
  #longWaited = false;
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

  /**
   * Whether a write asked for now would wait for another request to end: a write under way or waiting,
   * or, while requests go one at a time, any under way. The spacing after the last write is no such wait.
   */
  get ahead(): boolean {
    const slow = this.slowed;
    const holds = [...this.#under].some(({ priority }) => slow || priority === undefined);
    return holds || this.#writes.length > 0;
  }

  /** Whether requests go one at a time now. */
  get slowed(): boolean {
    return this.#isSlow(this.#clock());
  }

  /** Whether requests go one at a time at `now`. */
  #isSlow(now: number): boolean {
    return (this.#slowUntil ?? now) > now;
  }

  /** Has requests go one at a time until `until`, by the clock, as after GitHub asked for fewer. */
  slow(until: number): void {
    this.#slowUntil = Math.max(until, this.#slowUntil ?? until);
  }

  /** Looks for what may go now, as once the screen waits on a read that waits here. */
  look(): void {
    this.#start();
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
        since: this.#clock(),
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
    const under: Under = { priority, graphql };
    this.#under.add(under);
    // A write may be several requests, so all of it counts.
    const most = priority === undefined ? Infinity : MOST_OF_ONE;
    const span: Span = { from: this.#clock(), to: undefined, most };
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
    if (this.#under.size >= (this.#isSlow(now) ? 1 : MOST)) return undefined;
    const under = [...this.#under];
    const reading = under.flatMap(({ priority }) => priority ?? []);

    if (this.#writes.length > 0 && reading.length === under.length) {
      const wait = this.#lastWrite === undefined ? 0 : this.#lastWrite + this.#spacing - now;
      if (wait <= 0) return this.#writes.shift();
      this.#lookIn(wait);
    }

    const spent = this.#spent(now, now);
    // With all of GraphQL's time taken, its reads wait for whatever it's answering.
    const answering = under.filter(({ graphql }) => graphql);
    const asking = answering.filter(({ priority }) => priority !== undefined).length;
    const full = asking >= MOST_GRAPHQL || (spent >= MOST_SPENT.foreground && answering.length > 0);
    const waiting = this.#reads
      .filter(({ graphql }) => !(full && graphql))
      .map((read) => ({ read, priority: priorityNow(read.priority ?? 'background') }));
    if (waiting.length === 0 || reading.length >= MOST_READS.foreground) return undefined;
    const going = waiting.filter(({ read, priority }) => {
      if (!read.graphql || priority === 'foreground') return true;
      if (priority === 'next') return spent < MOST_SPENT.next;
      const most = now - read.since < LONG_WAIT ? MOST_SPENT.background : MOST_SPENT_LONG;
      return this.#spent(now, now + MOST_OF_ONE) < most;
    });
    if (going.length < waiting.length) this.#lookIn(LOOK_AGAIN);
    const soon = this.#soonestOf(going, reading);
    // What has waited long leaves as many places as `next` does for what the screen waits on.
    const behind = reading.filter((each) => priorityNow(each) !== 'foreground').length;
    const longest = going.find(({ priority }) => priority !== 'foreground')?.read;
    const left = longest === undefined ? Infinity : longest.since + LONG_WAIT - now;
    if (left > 0 && left < Infinity) this.#lookIn(left);
    const long = left <= 0 && behind < MOST_READS.next && !(this.#longWaited && soon);
    const next = long ? longest : soon;
    if (next === undefined) return undefined;
    this.#longWaited = long;
    this.#reads.splice(this.#reads.indexOf(next), 1);
    return next;
  }

  /**
   * The read to go next of those that may, `going`, by priority, then in the order they came, if
   * there's a place for one more of its priority beside those under way, `reading`.
   */
  #soonestOf(
    going: readonly { readonly read: Waiter; readonly priority: ReadPriority }[],
    reading: readonly ReadPriorityNow[],
  ): Waiter | undefined {
    const first = soonest(going.map(({ priority }) => priority));
    if (reading.length >= MOST_READS[first]) return undefined;
    if (first === 'background' && reading.some((each) => priorityNow(each) === 'background')) {
      return undefined;
    }
    return going.find(({ priority }) => priority === first)?.read;
  }

  /** Looks for what may go again in `wait`, unless it already will: the shortest waits ask first. */
  #lookIn(wait: number): void {
    this.#timer ??= setTimeout(() => this.#start(), wait);
  }

  /**
   * How long GraphQL can have taken of the minute before `now`, over every request, those that were
   * never answered among them, and those under way, as though they were answered at `until`.
   */
  #spent(now: number, until: number): number {
    const since = now - MINUTE;
    const ended = ({ from, to = until, most }: Span) => Math.min(to, from + most);
    this.#spans = this.#spans.filter((span) => span.to === undefined || ended(span) > since);
    return this.#spans.reduce(
      (spent, span) => spent + Math.max(ended(span) - Math.max(span.from, since), 0),
      0,
    );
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
