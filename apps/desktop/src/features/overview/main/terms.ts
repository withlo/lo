// The repositories' definitions in main: what `refs/lo/terms` holds in a pull request's base
// repository, a fork's pull request's included, read through GitHub's REST API as the tab's
// account, with each answer's ETag, so a read that finds nothing changed costs nothing. For a
// commit Lo hasn't read, the top of its tree and then `terms.json`, raw, by its ID, kept once it
// hashes to it: all in one turn in the account's queue, and never a file larger than the store may
// be. One read serves every tab of the repository that acts as the same account.
//
// They're read with a tab's overview, while it has one to show, in a turn after the overview's read
// went through, never ahead of what a view waits on, so nothing the overview shows waits for them:
// as the tab is shown, if they weren't read in the last 30 s, and every 5 minutes while it's on
// screen, never sooner than GitHub's `x-poll-interval` asks of polling or a failure's wait. While
// the tab is on screen, they're also read by themselves, three times at most for a pull request that
// merged, behind everything else the account asks for, while a term waits for it, as last read,
// which the background process says: as it's found merged, a minute later, and once the workflow
// that moves what waited has had its time. Those follow the merge, not an interval, so
// `x-poll-interval` doesn't hold them, and the next poll counts from them. Where no term waits, that
// poll is all there is, for a suggestion the merge makes too: until then its term reads as the
// glossary has it, which is true, if not all that's true. A public pull request opened without an
// account reads them once. What was read is kept, with the accounts GitHub gave it to, so they show
// at once the next time, offline too; a glossary lists none of it to an account GitHub didn't give
// it to, or refused since. The window reads the file in the background process. With a commit of
// them, whether the account may change them, once, and again as Retry reads them; and what an edit
// wrote is taken as read (`edits.ts`), which a read that began before it and found a commit it comes
// after never puts back. Nothing here calls Electron.

import { STORE_FILE, STORE_REF } from '@lo/artifact';
import {
  blobBytes,
  holds,
  rootTree,
  termsAccess,
  watchRef,
  type GithubClient,
  type OverviewRef,
  type ReadPriority,
  type ReadPriorityNow,
  type RepoRef,
} from '@lo/github';
import { z } from 'zod';

import { IpcError } from '../../../ipc/contract.ts';
import type { Database } from '../../../main/database.ts';
import type { Acting } from '../../tab/contract.ts';
import {
  STORE_BYTES,
  storeFound,
  type Problem,
  type StoreFound,
  type StoreState,
} from '../contract.ts';
import { isBlob } from './blobs.ts';
import { askerOf, Unexpected } from './fetch.ts';
import { problemOf, saysNothing } from './problems.ts';

/** How often a repository's definitions are read while a tab of it is on screen. */
export const STORE_EVERY = 5 * 60_000;

/**
 * How long after a pull request merged, by GitHub's clock, the workflow has to move the terms that
 * waited for it: a read of the definitions then says which didn't join.
 */
export const JOINS_WITHIN = 5 * 60_000;

/** How long after Lo finds one merged they're read for those the workflow moved at once. */
export const JOINS_SOON = 60_000;

/** A pull request that merged, and when, as GitHub says, once it has. */
export interface Merged {
  readonly number: number;
  readonly at: number | undefined;
}

/** How far off what GitHub says the time is may be: it says whole seconds, as an answer sets out. */
const WHOLE_SECONDS = 5_000;

/** The most times the definitions are read by themselves for one pull request that merged. */
const MERGE_READS = 3;

/** The longest a timer waits, in milliseconds: past it, one is called at once. */
const TIMER_LIMIT = 2 ** 31 - 1;

/** The least time between reads as a tab is shown, or Lo comes back on screen. */
export const STORE_SHOWN = 30_000;

/**
 * The most bytes of `terms.json` kept, all repositories' together: past it, those read least
 * recently go, never the one just kept.
 */
export const STORES_CAP = 16 * 1024 * 1024;

/** How long a repository's definitions are kept without a read: 30 days. */
export const STORES_KEPT_FOR = 30 * 24 * 60 * 60_000;

/** How stale a kept read's time may grow before a read that finds it the same says so again. */
const TOUCH_EVERY = 60 * 60_000;

/** What a repository's definitions are kept as: what the ref held, and `terms.json`'s bytes. */
export interface KeptStore {
  readonly found: StoreFound;
  readonly bytes: Uint8Array | null;
  /** Whom GitHub gave them to, each as {@link askerOf} names it, and hasn't refused since. */
  readonly readers: readonly string[];
}

const readersKept = z.array(z.string());

/** The readers in `kept`, a row's, as JSON: none in what doesn't read as any. */
function readersIn(kept: unknown): readonly string[] {
  try {
    const read = readersKept.safeParse(JSON.parse(String(kept)));
    return read.success ? read.data : [];
  } catch {
    return [];
  }
}

/** Whether two things the ref was found to hold are the same. */
export function sameFound(a: StoreFound, b: StoreFound): boolean {
  switch (a.kind) {
    case 'unknown':
    case 'none':
      return b.kind === a.kind;
    case 'file':
      return b.kind === 'file' && b.commit === a.commit && b.id === a.id && b.size === a.size;
    case 'unreadable':
      return b.kind === 'unreadable' && b.object === a.object && b.why === a.why;
    default:
      a satisfies never;
      return false;
  }
}

/**
 * Each repository's definitions in the database, as main last read them, by `owner/name`: a file
 * is kept only with the bytes it names, and one that no longer reads so is forgotten. Those not
 * read for 30 days go, and past a cap on their files' sizes, those read least recently.
 */
export class KeptStores {
  readonly #database: Database;
  readonly #now: () => number;
  readonly #log: (line: string) => void;
  readonly #cap: number;

  constructor(
    database: Database,
    options: { now?: () => number; log?: (line: string) => void; cap?: number } = {},
  ) {
    this.#database = database;
    this.#now = options.now ?? Date.now;
    this.#log = options.log ?? (() => {});
    this.#cap = options.cap ?? STORES_CAP;
  }

  /**
   * What was kept of `repository`'s definitions, without reading the file: for a file, only when
   * its bytes are kept, as many as it has.
   */
  found(repository: RepoRef): StoreFound | undefined {
    const row = this.#database
      .prepare('SELECT found, length(bytes) AS size FROM overview_stores WHERE repository = ?')
      .get(repository.toString());
    if (row === undefined) return undefined;
    let found: StoreFound;
    try {
      found = storeFound.parse(JSON.parse(String(row.found)));
    } catch {
      return undefined;
    }
    const size = typeof row.size === 'bigint' ? Number(row.size) : row.size;
    return found.kind === 'file' && size !== found.size ? undefined : found;
  }

  /** Says `repository`'s definitions were read again, by `reader`, and found as they were kept. */
  touch(repository: RepoRef, reader: string): void {
    const now = Math.round(this.#now());
    this.#database
      .prepare('UPDATE overview_stores SET seen_at = ? WHERE repository = ? AND seen_at < ?')
      .run(now, repository.toString(), now - TOUCH_EVERY);
    const readers = this.#readers(repository);
    if (!readers.includes(reader)) this.#setReaders(repository, [...readers, reader]);
  }

  /** Says GitHub refused `repository`'s definitions to `reader`, who's given what's kept no more. */
  refuse(repository: RepoRef, reader: string): void {
    const readers = this.#readers(repository);
    if (!readers.includes(reader)) return;
    const left = readers.filter((each) => each !== reader);
    this.#setReaders(repository, left);
  }

  #readers(repository: RepoRef): readonly string[] {
    const row = this.#database
      .prepare('SELECT readers FROM overview_stores WHERE repository = ?')
      .get(repository.toString());
    return readersIn(row?.readers);
  }

  #setReaders(repository: RepoRef, readers: readonly string[]): void {
    this.#database
      .prepare('UPDATE overview_stores SET readers = ? WHERE repository = ?')
      .run(JSON.stringify(readers), repository.toString());
  }

  /** What was kept of `repository`'s definitions, if anything. */
  get(repository: RepoRef): KeptStore | undefined {
    const row = this.#database
      .prepare('SELECT found, bytes, readers FROM overview_stores WHERE repository = ?')
      .get(repository.toString());
    if (row === undefined) return undefined;
    let found: StoreFound | undefined;
    try {
      found = storeFound.parse(JSON.parse(String(row.found)));
    } catch {
      found = undefined;
    }
    const bytes = row.bytes instanceof Uint8Array ? row.bytes : null;
    if (
      found === undefined ||
      found.kind === 'unknown' ||
      (found.kind === 'file' && (bytes === null || !isBlob(found.id, bytes)))
    ) {
      this.#log(
        `forgot what Lo kept of ${repository.toString()}'s definitions, which no longer reads`,
      );
      this.forget(repository);
      return undefined;
    }
    return {
      found,
      bytes: found.kind === 'file' ? bytes : null,
      readers: readersIn(row.readers),
    };
  }

  /**
   * Keeps `found` as what `repository`'s definitions are, as GitHub gave them to `readers`, with
   * `terms.json`'s bytes for a file, then forgets those not read for 30 days, and past the cap, those
   * read least recently. Those it gave the same to before are still its readers.
   */
  set(
    repository: RepoRef,
    found: StoreFound,
    bytes: Uint8Array | null,
    readers: readonly string[],
  ): void {
    const now = Math.round(this.#now());
    const name = repository.toString();
    const before = this.found(repository);
    const same = before !== undefined && sameFound(before, found);
    const all = [...new Set([...(same ? this.#readers(repository) : []), ...readers])];
    this.#database.transaction(() => {
      this.#database
        .prepare(
          `INSERT INTO overview_stores (repository, found, bytes, seen_at, readers)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (repository) DO UPDATE SET
             found = excluded.found, bytes = excluded.bytes, seen_at = excluded.seen_at,
             readers = excluded.readers`,
        )
        .run(
          name,
          JSON.stringify(found),
          found.kind === 'file' ? bytes : null,
          now,
          JSON.stringify(all),
        );
      this.#database
        .prepare('DELETE FROM overview_stores WHERE seen_at < ? AND repository != ?')
        .run(now - STORES_KEPT_FOR, name);
      this.#trim(name);
    });
  }

  /** Forgets those read least recently until the files kept fit under the cap, keeping `kept`'s. */
  #trim(kept: string): void {
    const total = this.#database
      .prepare('SELECT coalesce(sum(length(bytes)), 0) AS total FROM overview_stores')
      .get()?.total;
    let left = typeof total === 'bigint' ? Number(total) : typeof total === 'number' ? total : 0;
    if (left <= this.#cap) return;
    const oldest = this.#database
      .prepare(
        `SELECT repository, length(bytes) AS size FROM overview_stores
         WHERE repository != ? AND bytes IS NOT NULL ORDER BY seen_at, repository`,
      )
      .all(kept);
    const remove = this.#database.prepare('DELETE FROM overview_stores WHERE repository = ?');
    for (const row of oldest) {
      if (left <= this.#cap) return;
      remove.run(String(row.repository));
      left -= typeof row.size === 'bigint' ? Number(row.size) : Number(row.size ?? 0);
    }
  }

  forget(repository: RepoRef): void {
    this.#database
      .prepare('DELETE FROM overview_stores WHERE repository = ?')
      .run(repository.toString());
  }

  /** Forgets every repository's, as clearing the cache does. */
  clear(): void {
    this.#database.prepare('DELETE FROM overview_stores').run();
  }
}

/** What a tab's definitions read with. */
export interface StoreReads {
  /** Runs `request` with GitHub's client for `acting`, in its turn, as `priority` says. */
  github<T>(
    acting: Acting,
    request: (client: GithubClient) => Promise<T>,
    priority?: ReadPriorityNow,
  ): Promise<T>;
  readonly kept: KeptStores;
  /** Which pull requests terms wait for in `terms.json`: the background process's `overview.waits`. */
  waits(bytes: Uint8Array): Promise<readonly number[]>;
  readonly log: (line: string) => void;
  /** The time now, in milliseconds since the Unix epoch. */
  readonly now?: (() => number) | undefined;
}

/** What one account last heard of the ref: the ETag, what it held, and the poll interval asked. */
interface Heard {
  readonly etag: string;
  readonly ref: OverviewRef;
  readonly pollInterval: number | undefined;
}

/** A repository's definitions as one account reads them, shared by the tabs that follow them. */
class RepoStore {
  readonly acting: Acting | undefined;
  readonly repository: RepoRef;
  found: StoreFound;
  /** Whether `found` is what was kept, and GitHub hasn't said since. */
  saved: boolean;
  checkedAt: number | undefined;
  problem: Problem | undefined;
  /**
   * Whether `found` is the account's to read, as GitHub last answered it: set by a read of its own
   * that went through, and by one refused; and never, until one goes through, where GitHub gave it
   * to others alone, kept or written by an edit. Not known while it's as kept from what GitHub gave
   * the account before.
   */
  readable: boolean | undefined;
  failures = 0;
  retryAt = 0;
  heard: Heard | undefined;
  /** The read under way. */
  reading: Promise<void> | undefined;
  /** When it was last read through, or an edit wrote it. */
  readAt: number | undefined;
  /** When GitHub said what the ref holds, in the last read that went through: no edit's. */
  askedAt: number | undefined;
  /** How far GitHub's clock was ahead of this computer's then, and what it said the time was. */
  ahead: number | undefined;
  toldAt: number | undefined;
  /** The least time between reads GitHub's `x-poll-interval` asked for, in milliseconds. */
  floor = 0;
  /** Whether it's been read without an account, which is done once. */
  readOnce = false;
  /** The pull requests terms of the file `id` wait for: none until the background process says. */
  waits: { readonly id: string; readonly pulls: ReadonlySet<number> } | undefined;
  /** Whether the account may change them: push access, as GitHub last said; unknown till asked. */
  push: boolean | undefined;
  readonly listeners = new Set<() => void>();

  constructor(acting: Acting | undefined, repository: RepoRef, kept: KeptStore | undefined) {
    this.acting = acting;
    this.repository = repository;
    this.found = kept?.found ?? { kind: 'unknown' };
    this.saved = kept !== undefined;
    if (kept && acting && !kept.readers.includes(askerOf(acting))) this.readable = false;
  }

  changed(): void {
    for (const listener of this.listeners) listener();
  }
}

/**
 * Every repository's definitions main follows, each as one account reads them: read once for all
 * the tabs that follow them, and kept.
 */
export class Stores {
  readonly #reads: StoreReads;
  readonly #now: () => number;
  readonly #entries = new Map<string, RepoStore>();
  /** How many times an edit has written or found the definitions, which names each time. */
  #writes = 0;
  /** The commit of each repository's definitions, by its key, an edit last wrote or found. */
  readonly #written = new Map<string, { readonly at: number; readonly commit: string }>();

  constructor(reads: StoreReads) {
    this.#reads = reads;
    this.#now = reads.now ?? Date.now;
  }

  /**
   * Follows `repository`'s definitions as `acting` reads them, or as kept while that's not known:
   * `listener` is called each time they change. Returns a function that stops following them.
   */
  follow(acting: Acting | undefined, repository: RepoRef, listener: () => void): () => void {
    const entry = this.#entry(acting, repository);
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      if (entry.listeners.size === 0 && !entry.reading) {
        this.#entries.delete(this.#key(acting, repository));
      }
    };
  }

  /** The time now, as reads are timed by. */
  now(): number {
    return this.#now();
  }

  /**
   * When `acting` last read `repository`'s definitions from GitHub, by GitHub's clock (`at`) and by
   * this computer's (`asked`), and how far GitHub's was ahead then: unknown until a read says.
   */
  told(
    acting: Acting | undefined,
    repository: RepoRef,
  ): { at: number | undefined; asked: number | undefined; ahead: number | undefined } {
    const { toldAt, askedAt, ahead } = this.#entry(acting, repository);
    return { at: toldAt, asked: askedAt, ahead };
  }

  /**
   * Whether a term waits for pull request `number` in `repository`'s definitions, as `acting` last
   * read them, or an edit of its wrote them; not as they were kept from before, or given to others.
   * The background process reads the file, once, when it's first asked of, and its followers hear
   * when it has: until then, none does.
   */
  waits(acting: Acting | undefined, repository: RepoRef, number: number): boolean {
    const entry = this.#entry(acting, repository);
    const { found } = entry;
    if (entry.readable !== true || found.kind !== 'file') return false;
    if (entry.waits?.id !== found.id) void this.#readWaits(entry, found.id);
    return entry.waits?.pulls.has(number) ?? false;
  }

  /** What `acting` has of `repository`'s definitions now. */
  state(
    acting: Acting | undefined,
    repository: RepoRef,
  ): Pick<StoreState, 'found' | 'saved' | 'checkedAt' | 'problem' | 'readable' | 'push'> {
    const entry = this.#entry(acting, repository);
    return {
      found: entry.found,
      saved: entry.saved,
      checkedAt: entry.checkedAt ?? null,
      problem: entry.problem ?? null,
      readable: entry.readable ?? null,
      push: entry.push ?? null,
    };
  }

  /**
   * Takes what an edit as `acting` found or wrote, `found`, with `terms.json`'s bytes for a file,
   * as what `repository`'s definitions are now, for every account that follows them, which each
   * asks GitHub for afresh next time, without the ETag of what it last heard. They're as read just
   * now for that account, which the edit read them as, and for each that may read them. One that
   * GitHub hasn't given them since it last refused it, or since Lo began to follow them, isn't given
   * them now either: it still reads them when they're due, and what its own last read ran into
   * stands.
   */
  wrote(acting: Acting, repository: RepoRef, found: StoreFound, bytes: Uint8Array | null): void {
    const now = this.#now();
    this.#writes += 1;
    if (found.kind === 'file') {
      this.#written.set(repository.key, { at: this.#writes, commit: found.commit });
    }
    const own = this.#entry(acting, repository);
    own.readable = true;
    const entries = [...this.#entries.values()].filter((entry) =>
      entry.repository.equals(repository),
    );
    for (const entry of entries) {
      entry.found = found;
      entry.heard = undefined;
      if (entry.readable !== true) {
        entry.readable = false;
        continue;
      }
      entry.saved = false;
      entry.problem = undefined;
      entry.failures = 0;
      entry.retryAt = 0;
      entry.readAt = now;
      entry.checkedAt = now;
    }
    try {
      const readers = entries.filter(({ readable }) => readable === true);
      this.#reads.kept.set(
        repository,
        found,
        found.kind === 'file' ? bytes : null,
        readers.map((each) => askerOf(each.acting)),
      );
    } catch (error) {
      this.#reads.log(`keeping the definitions: ${describe(error)}`);
    }
    for (const entry of entries) entry.changed();
  }

  /** Takes what GitHub said of whether `acting` may change `repository`'s definitions. */
  access(acting: Acting, repository: RepoRef, push: boolean): void {
    const entry = this.#entry(acting, repository);
    if (entry.push === push) return;
    entry.push = push;
    entry.changed();
  }

  /** The bytes of `terms.json`, the file `id` names, kept as `repository`'s definitions. */
  file(repository: RepoRef, id: string): Uint8Array | undefined {
    const kept = this.#reads.kept.get(repository);
    return kept?.found.kind === 'file' && kept.found.id === id
      ? (kept.bytes ?? undefined)
      : undefined;
  }

  /**
   * Reads `repository`'s definitions as `acting` if they're due: as a tab is shown (`shown`), if
   * they weren't read in the last 30 s; else every 5 minutes, never sooner than GitHub asked; after
   * a failure, once its wait is over; and without an account, once. Those GitHub last gave before
   * `since` are due whenever they were read, and an edit's write doesn't count. `force` reads them
   * now, as Retry does. Settles once the read is done, however it went; a read under way is joined.
   */
  read(
    acting: Acting,
    repository: RepoRef,
    options: {
      priority?: ReadPriorityNow;
      shown?: boolean;
      since?: number | undefined;
      force?: boolean;
    } = {},
  ): Promise<void> {
    const entry = this.#entry(acting, repository);
    if (entry.reading) return entry.reading;
    if (!options.force && !this.#due(entry, options.shown ?? false, options.since)) {
      return Promise.resolve();
    }
    const reading = this.#readNow(entry, options.priority, options.force ?? false).finally(() => {
      entry.reading = undefined;
      if (entry.listeners.size === 0) this.#entries.delete(this.#key(acting, repository));
    });
    entry.reading = reading;
    return reading;
  }

  /**
   * Says the overview's read, as `acting`, of a pull request of `repository` failed for `problem`,
   * so its definitions weren't read either: that's why, until a read goes through, and they're read
   * as soon as the overview's next read does. Only a problem with reaching GitHub as the account
   * counts, which every tab of the repository acting as it shares: one with what a pull request's
   * overview holds, `failed`, is that overview's alone. While they're being read, only whether the
   * account may read them changes, for a refusal.
   */
  failed(acting: Acting, repository: RepoRef, problem: Problem): void {
    if (!isShared(problem)) return;
    const entry = this.#entry(acting, repository);
    // Refused meanwhile: their read says whether they are too, if it goes through.
    if (!saysNothing(problem)) this.#refused(entry);
    if (entry.reading) return;
    // A wait their own failure asked for stays.
    if (entry.problem === undefined) entry.retryAt = 0;
    entry.problem = problem;
    entry.changed();
  }

  /** Forgets every repository's, as clearing the cache does: each is read afresh next time. */
  clear(): void {
    this.#reads.kept.clear();
    for (const entry of this.#entries.values()) {
      entry.found = { kind: 'unknown' };
      entry.saved = false;
      entry.heard = undefined;
      entry.readAt = undefined;
      entry.askedAt = undefined;
      entry.toldAt = undefined;
      entry.changed();
    }
  }

  #key(acting: Acting | undefined, repository: RepoRef): string {
    return `${askerOf(acting)} ${repository.key}`;
  }

  #entry(acting: Acting | undefined, repository: RepoRef): RepoStore {
    const key = this.#key(acting, repository);
    let entry = this.#entries.get(key);
    if (!entry) {
      let kept: KeptStore | undefined;
      try {
        kept = this.#reads.kept.get(repository);
      } catch (error) {
        this.#reads.log(`reading what was kept of the definitions: ${describe(error)}`);
      }
      entry = new RepoStore(acting, repository, kept);
      this.#entries.set(key, entry);
    }
    return entry;
  }

  #due(entry: RepoStore, shown: boolean, since: number | undefined): boolean {
    if (entry.acting?.kind === 'anonymous' && entry.readOnce) return false;
    const now = this.#now();
    if (entry.problem !== undefined) {
      // Shown again, it reads at once, unless GitHub asked Lo to wait.
      return (shown && entry.problem.kind !== 'rateLimited') || now >= entry.retryAt;
    }
    if (entry.readAt === undefined) return true;
    if (since !== undefined && (entry.askedAt === undefined || entry.askedAt < since)) return true;
    const age = now - entry.readAt;
    return shown ? age >= STORE_SHOWN : age >= Math.max(STORE_EVERY, entry.floor);
  }

  /** Has the background process say which pull requests terms of the file `id` wait for. */
  async #readWaits(entry: RepoStore, id: string): Promise<void> {
    const asked = { id, pulls: new Set<number>() };
    try {
      const bytes = this.file(entry.repository, id);
      if (!bytes) return;
      entry.waits = asked;
      const pulls = await this.#reads.waits(bytes);
      if (entry.waits !== asked || pulls.length === 0) return;
      entry.waits = { id, pulls: new Set(pulls) };
    } catch (error) {
      this.#reads.log(
        `reading which terms of ${entry.repository.toString()} wait: ${describe(error)}`,
      );
      return;
    }
    entry.changed();
  }

  async #readNow(
    entry: RepoStore,
    priority: ReadPriorityNow | undefined,
    force: boolean,
  ): Promise<void> {
    const { acting, repository } = entry;
    if (!acting) return;
    try {
      await this.#reads.github(acting, (client) => this.#turn(entry, client, force), priority);
      entry.failures = 0;
      entry.problem = undefined;
      entry.readable = true;
      entry.readAt = this.#now();
      entry.checkedAt = entry.readAt;
      entry.saved = false;
      if (acting.kind === 'anonymous') entry.readOnce = true;
    } catch (error) {
      entry.failures += 1;
      const now = this.#now();
      const { problem, wait } = problemOf(error, acting, entry.failures, now, repository.owner);
      entry.problem = problem;
      if (!saysNothing(problem, error)) this.#refused(entry);
      entry.retryAt = now + wait;
      this.#reads.log(`reading ${repository.toString()}'s definitions: ${describe(error)}`);
    }
    entry.changed();
  }

  /**
   * Reads the ref, and for a commit not read yet, its `terms.json`, in a turn held; and with a
   * commit, or no ref, which the first term makes, whether the account may change them, if that's
   * not known, or `force` asks again.
   */
  async #turn(entry: RepoStore, client: GithubClient, force: boolean): Promise<void> {
    const since = this.#writes;
    const ref = await this.#ask(entry, client);
    const asked = this.#now();
    entry.ahead = client.githubAhead();
    const read = await this.#read(entry, client, ref);
    if (read && !(await this.#older(entry, client, ref, since))) {
      this.#take(entry, read.found, read.bytes);
    }
    if (ref.kind !== 'other' && entry.acting?.kind === 'account') {
      if (force || entry.push === undefined) await this.#access(entry, client);
    }
    entry.askedAt = asked;
    entry.toldAt = entry.ahead === undefined ? undefined : asked + entry.ahead;
  }

  /**
   * What the ref, `ref`, holds, for the turn to take: nothing where what's kept is it already, as
   * read just now.
   */
  async #read(
    entry: RepoStore,
    client: GithubClient,
    ref: OverviewRef,
  ): Promise<{ found: StoreFound; bytes: Uint8Array | null } | undefined> {
    if (ref.kind === 'none') return { found: { kind: 'none' }, bytes: null };
    if (ref.kind === 'other') {
      return {
        found: { kind: 'unreadable', object: ref.sha, why: 'notCommit', size: null },
        bytes: null,
      };
    }
    const known = entry.found;
    if (known.kind === 'unreadable' && known.object === ref.sha) {
      return { found: known, bytes: null };
    }
    const kept = (id: string) => this.file(entry.repository, id);
    if (known.kind === 'file' && known.commit === ref.sha) {
      // Kept as read unless another account's older read, a write that failed or the cap took it
      // since: then the file is read again.
      if (this.#keeps(entry, known)) return undefined;
      const bytes = await storeBytes(client, entry.repository, known.id, kept);
      return { found: { ...known, size: bytes.length }, bytes };
    }
    return storeAt(client, entry.repository, ref.sha, kept);
  }

  /**
   * Whether `ref`, what a read that began after `since` writes found, is older than a commit an edit
   * wrote or found since, which it would put back: none, or a commit that one comes after, as
   * GitHub says. Where GitHub can't say, it's taken as older, and read again as it falls due.
   */
  async #older(
    entry: RepoStore,
    client: GithubClient,
    ref: OverviewRef,
    since: number,
  ): Promise<boolean> {
    const { repository } = entry;
    for (;;) {
      const written = this.#written.get(repository.key);
      if (written === undefined || written.at <= since) return false;
      if (ref.kind === 'none') return true;
      if (ref.kind !== 'commit' || ref.sha === written.commit) return false;
      try {
        if (await holds(client, repository, written.commit, ref.sha)) return true;
      } catch (error) {
        this.#reads.log(`comparing ${repository.toString()}'s definitions: ${describe(error)}`);
        return true;
      }
      // Newer than that write: unless another came as GitHub was asked.
      if (this.#written.get(repository.key) === written) return false;
    }
  }

  /**
   * Asks GitHub whether the account may change the definitions. Nothing it says stops the read:
   * not known, they're shown, and an edit asks again before it writes.
   */
  async #access(entry: RepoStore, client: GithubClient): Promise<void> {
    try {
      entry.push = (await termsAccess(client, entry.repository)).push;
    } catch (error) {
      this.#reads.log(
        `asking whether Lo may change ${entry.repository.toString()}'s definitions: ${describe(error)}`,
      );
    }
  }

  /** Whether what's kept is `found`, which a read found again: if so, it's kept as read now. */
  #keeps(entry: RepoStore, found: StoreFound): boolean {
    let kept: StoreFound | undefined;
    try {
      kept = this.#reads.kept.found(entry.repository);
      if (kept === undefined || !sameFound(kept, found)) return false;
      this.#reads.kept.touch(entry.repository, askerOf(entry.acting));
    } catch (error) {
      this.#reads.log(`reading what was kept of the definitions: ${describe(error)}`);
      return false;
    }
    return true;
  }

  /** The ref, asked with the ETag of the last answer. */
  async #ask(entry: RepoStore, client: GithubClient): Promise<OverviewRef> {
    const heard = entry.heard;
    const answer = await watchRef(client, entry.repository, STORE_REF, heard?.etag);
    if (answer.notModified) {
      if (!heard) throw new Error('GitHub said nothing changed, with nothing asked before.');
      entry.floor = (answer.pollInterval ?? heard.pollInterval ?? 0) * 1000;
      return heard.ref;
    }
    const { pollInterval } = answer;
    entry.floor = (pollInterval ?? 0) * 1000;
    entry.heard =
      answer.etag === undefined
        ? undefined
        : { etag: answer.etag, ref: answer.value, pollInterval };
    return answer.value;
  }

  /** GitHub refused the account: what's kept isn't given to it until a read of its own goes through. */
  #refused(entry: RepoStore): void {
    entry.readable = false;
    try {
      this.#reads.kept.refuse(entry.repository, askerOf(entry.acting));
    } catch (error) {
      this.#reads.log(`keeping who may read the definitions: ${describe(error)}`);
    }
  }

  #take(entry: RepoStore, found: StoreFound, bytes: Uint8Array | null): void {
    entry.found = found;
    // A file is kept whole: its bytes are written again unless they're kept.
    if (found.kind !== 'file' && this.#keeps(entry, found)) return;
    try {
      this.#reads.kept.set(entry.repository, found, bytes, [askerOf(entry.acting)]);
    } catch (error) {
      this.#reads.log(`keeping the definitions: ${describe(error)}`);
    }
  }
}

/**
 * What `commit`, a commit of `repository`'s definitions, holds: its `terms.json`, from `kept` when
 * that has the file its ID names, else read from GitHub by its ID, once it hashes to it; or why it
 * holds no `terms.json` Lo reads. Never reads a file larger than the store may be.
 */
export async function storeAt(
  client: GithubClient,
  repository: RepoRef,
  commit: string,
  kept: (id: string) => Uint8Array | undefined,
): Promise<{ found: StoreFound; bytes: Uint8Array | null }> {
  const tree = await rootTree(client, repository, commit);
  const items = tree.items.filter(({ path }) => path === STORE_FILE);
  const item = items.length === 1 ? items[0] : undefined;
  const unreadable = (why: 'missing' | 'notFile' | 'tooLarge', size: number | null) => ({
    found: { kind: 'unreadable' as const, object: commit, why, size },
    bytes: null,
  });
  if (!item) return unreadable('missing', null);
  if (item.type !== 'blob' || item.mode === '120000') return unreadable('notFile', null);
  if (item.size === undefined || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(item.sha)) {
    throw new Unexpected('GitHub’s listing of the definitions named no file Lo can read.');
  }
  if (item.size > STORE_BYTES) return unreadable('tooLarge', item.size);
  const bytes = await storeBytes(client, repository, item.sha, kept);
  return { found: { kind: 'file', commit, id: item.sha, size: bytes.length }, bytes };
}

/** `terms.json`, the file `id`: from `kept`, else read from GitHub by its ID, once it hashes to it. */
async function storeBytes(
  client: GithubClient,
  repository: RepoRef,
  id: string,
  kept: (id: string) => Uint8Array | undefined,
): Promise<Uint8Array> {
  const bytes = kept(id) ?? (await blobBytes(client, repository, id));
  if (!isBlob(id, bytes)) {
    throw new Unexpected('GitHub sent a terms.json that isn’t the one its ID names.');
  }
  return bytes;
}

/**
 * A pull request's tab's repository's definitions: those of its base repository, as the tab acts,
 * or as they were kept until the tab knows who that is. Sent each time they change.
 */
export class TabStore {
  readonly id: string;
  readonly #stores: Stores;
  readonly #publish: (state: StoreState) => void;
  #acting: Acting | undefined;
  #repository: RepoRef | undefined;
  #stop: (() => void) | undefined;
  /** The pull request the tab shows, once it has merged. */
  #merged: Merged | undefined;
  /** When Lo first had each one the tab showed as merged, by its number. */
  readonly #found = new Map<number, number>();
  /** For each, when the tab's timer last had them read, as its account, and how many times it has. */
  readonly #tried = new Map<number, { at: number; times: number }>();
  /** Whether the tab is on screen, and Lo is. */
  #onScreen = false;
  /** Whether they're read with the tab's overview: not before it has one to show. */
  #reads = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #said: string | undefined;
  #closed = false;

  constructor(options: { id: string; stores: Stores; publish: (state: StoreState) => void }) {
    this.id = options.id;
    this.#stores = options.stores;
    this.#publish = options.publish;
  }

  /**
   * Follows the definitions of `repository`, the tab's base repository, as `acting` reads them, with
   * the pull request it shows, once that has `merged`.
   */
  update(acting: Acting | undefined, repository: RepoRef, merged?: Merged): void {
    if (this.#closed) return;
    this.#merged = merged;
    if (merged && !this.#found.has(merged.number)) {
      this.#found.set(merged.number, this.#stores.now());
    }
    const same =
      this.#repository?.equals(repository) === true && askerOf(this.#acting) === askerOf(acting);
    if (same) {
      this.#changed();
      return;
    }
    this.#stop?.();
    this.#acting = acting;
    this.#repository = repository;
    this.#tried.clear();
    this.#stop = this.#stores.follow(acting, repository, () => this.#changed());
    this.#changed();
  }

  /** Follows whether the tab is on screen, and Lo is: off it, nothing is read for a merge. */
  show(onScreen: boolean): void {
    if (this.#closed || onScreen === this.#onScreen) return;
    this.#onScreen = onScreen;
    this.#arm();
  }

  /**
   * Reads them, if they're due, in a turn as `priority`, the overview's read's, says, though never
   * ahead of what a view waits on: one the overview's took at once goes next. `shown` as the tab is
   * shown, which reads ones older than 30 s.
   */
  read(priority: ReadPriorityNow, shown: boolean): void {
    const [acting, repository] = [this.#acting, this.#repository];
    if (this.#closed || !acting || !repository) return;
    this.#reads = true;
    const soon = (): ReadPriority => {
      const now = typeof priority === 'function' ? priority() : priority;
      return now === 'background' ? 'background' : 'next';
    };
    void this.#stores.read(acting, repository, { priority: soon, shown, since: this.#since() });
    // One that isn't due, as another tab read them, changes nothing that would.
    this.#arm();
  }

  /**
   * Whether the definitions were read since the workflow had its time to move the terms that waited
   * for the pull request that merged: by GitHub's clock alone, which says both when.
   */
  #isSettled(): boolean {
    const at = this.#merged?.at;
    const told = this.#repository && this.#stores.told(this.#acting, this.#repository);
    return at !== undefined && told?.at !== undefined && told.at >= at + JOINS_WITHIN;
  }

  /**
   * When the definitions are wanted read for the pull request that merged, by this computer's clock:
   * as it's found merged, soon after, and once the workflow has had its time. None while no term
   * waits for it, as they were last read, nor once a read has said which that waited didn't join:
   * they're then read as often as ever.
   */
  #wanted(): readonly number[] {
    const [acting, repository, merged] = [this.#acting, this.#repository, this.#merged];
    const found = merged && this.#found.get(merged.number);
    if (!repository || !merged || found === undefined || this.#isSettled()) return [];
    if (!this.#stores.waits(acting, repository, merged.number)) return [];
    const { at } = merged;
    const { ahead } = this.#stores.told(acting, repository);
    const settles =
      at === undefined || ahead === undefined ? [] : [at + JOINS_WITHIN - ahead + WHOLE_SECONDS];
    return [found, found + JOINS_SOON, ...settles];
  }

  /** The last time they were wanted read for the pull request that merged, if they have been. */
  #since(): number | undefined {
    const now = this.#stores.now();
    const past = this.#wanted().filter((each) => each <= now);
    return past.length === 0 ? undefined : Math.max(...past);
  }

  /**
   * Reads them by themselves the next time they're wanted for the pull request that merged, while
   * the tab is on screen: each of those once, {@link MERGE_READS} at most, whatever came of it. One
   * that fails, or is wanted while the last failure's wait isn't over, is left to the overview's
   * reads, which retry.
   */
  #arm(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const [acting, repository, merged] = [this.#acting, this.#repository, this.#merged];
    if (this.#closed || !this.#onScreen || !this.#reads) return;
    if (acting?.kind !== 'account' || !repository || !merged) return;
    const tried = this.#tried.get(merged.number) ?? { at: -Infinity, times: 0 };
    if (tried.times >= MERGE_READS) return;
    const { asked } = this.#stores.told(acting, repository);
    const left = this.#wanted().filter(
      (at) => at > tried.at && (asked === undefined || asked < at),
    );
    if (left.length === 0) return;
    const wait = Math.max(0, Math.min(...left) - this.#stores.now());
    this.#timer = setTimeout(
      () => {
        const now = this.#stores.now();
        this.#tried.set(merged.number, { at: now, times: tried.times + 1 });
        const { problem } = this.#stores.state(acting, repository);
        if (problem === null || now >= problem.retryAt) {
          const since = this.#since();
          void this.#stores.read(acting, repository, { priority: 'background', since });
        }
        this.#arm();
      },
      Math.min(wait, TIMER_LIMIT),
    );
  }

  /**
   * Reads them, if they're due, as what the tab waits on, as a glossary's tab does: in a turn ahead
   * of reads in the background. `shown` as the tab is shown, which reads ones older than 30 s.
   */
  readShown(shown: boolean): void {
    const [acting, repository] = [this.#acting, this.#repository];
    if (this.#closed || !acting || !repository) return;
    void this.#stores.read(acting, repository, { priority: 'foreground', shown });
  }

  /** Says the overview's read failed for `problem`, so they weren't read either. */
  failed(problem: Problem): void {
    const [acting, repository] = [this.#acting, this.#repository];
    if (this.#closed || !acting || !repository) return;
    this.#stores.failed(acting, repository, problem);
  }

  /** Reads them again now, and settles once that read is done, however it went. */
  async retry(): Promise<void> {
    const [acting, repository] = [this.#acting, this.#repository];
    if (this.#closed || !acting || !repository) return;
    await this.#stores.read(acting, repository, { priority: 'foreground', force: true });
  }

  /** What the tab has of them now. */
  state(): StoreState | undefined {
    const repository = this.#repository;
    if (!repository) return undefined;
    const read = this.#stores.state(this.#acting, repository);
    const says = !read.saved && this.#isSettled();
    return {
      id: this.id,
      repository: { owner: repository.owner, name: repository.name },
      ...read,
      ...(says && this.#merged ? { merged: this.#merged.number } : {}),
    };
  }

  /** The bytes of `terms.json`, the file `id` names, as the tab has it now: else `moved`. */
  file(id: string): Uint8Array {
    const state = this.state();
    const bytes =
      state?.found.kind === 'file' && state.found.id === id && this.#repository
        ? this.#stores.file(this.#repository, id)
        : undefined;
    if (!bytes) throw new IpcError('moved', 'That isn’t the file the definitions are in now.');
    return bytes;
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#stop?.();
    this.#stop = undefined;
  }

  #changed(): void {
    this.#send();
    this.#arm();
  }

  #send(): void {
    if (this.#closed) return;
    const state = this.state();
    if (!state) return;
    const said = JSON.stringify(state);
    if (said === this.#said) return;
    this.#said = said;
    this.#publish(state);
  }
}

/** Whether `problem` is one with reaching GitHub as the account, rather than with what it read. */
function isShared(problem: Problem): boolean {
  switch (problem.kind) {
    case 'offline':
    case 'signedOut':
    case 'rateLimited':
    case 'blocked':
      return true;
    case 'failed':
      return false;
    default:
      problem satisfies never;
      return false;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
