// A pull request's files as GitHub lists them, read once for everyone who asks: the diff and the
// tree each ask as a tab opens.

import type { RequestGate } from '../client.ts';
import { GithubError } from '../errors.ts';
import { fileHead, type FilesPage, type PullFiles, type ReadFiles } from '../files.ts';
import type { PullRef } from '../refs.ts';
import { priorityNow, soonest, type ReadPriorityNow, type RequestQueue } from './queue.ts';

/** How long a pull request's files are kept once read, for another feature that asks for them. */
export const PULL_FILES_KEPT_FOR = 30_000;

/**
 * How long pages asked for before the head was known are kept once the first of them has come: a
 * base branch that moves changes the files too, and nothing in a page says which it was read on.
 */
export const BEGUN_KEPT_FOR = 3000;

/**
 * The most pages asked for again before the head is known ({@link SharedPullFiles.beginAgain}). They
 * go beside what a refresh reads first, and leave a third of the places in the queue for it. Of a
 * list of more, none is: it would take a second turn either way.
 */
export const MOST_BEGUN_AGAIN = 10;

/** Someone who asks for a pull request's files ({@link SharedPullFiles}). */
export interface FilesAsker {
  /** Whether they still want the files: once nobody does as a page's turn comes, the read stops. */
  readonly wanted: () => boolean;
  /**
   * How soon they want the files now: the pages go in the queue as the soonest of those who still
   * want them says, as the diff on screen does (`foreground`), or the Files panel beside another
   * view (`next`).
   */
  readonly priority?: ReadPriorityNow | undefined;
}

/** Why a read of a pull request's files stopped: nobody wanted them any more. */
export class FilesUnwanted extends Error {
  constructor(pull: PullRef) {
    super(`nobody wants ${pull.toString()}'s files any more`);
    this.name = 'FilesUnwanted';
  }
}

/**
 * Reads a pull request's files, at `head`, within `limits`, each request waiting for `gate` first.
 * `begun` are their first pages, in order, where they were asked for before ({@link EarlyRead}),
 * each once it's in: nothing for one that isn't of that head.
 */
export type FilesRead = (
  pull: PullRef,
  limits: ReadFiles,
  gate: RequestGate,
  head: string,
  begun?: readonly Promise<FilesPage | undefined>[],
) => Promise<PullFiles>;

/**
 * Reads page `page` of a pull request's files, whichever head it's at, once `gate` lets it: nothing
 * where it's still as it was when GitHub gave it `etag`, if there's one.
 */
export type EarlyRead = (
  pull: PullRef,
  limits: ReadFiles,
  gate: RequestGate,
  page: number,
  etag: string | undefined,
) => Promise<FilesPage | undefined>;

/**
 * A pull request's files at a head, read once for everyone who asks while they're read, and kept
 * {@link PULL_FILES_KEPT_FOR} after. Each page takes a turn in the queue, if there's one, as soon
 * as an asker wants it ({@link FilesAsker.priority}); and goes only while an asker still wants the
 * files, so a tab closed, or a head no longer on screen, reads no more of them. A read that fails
 * isn't kept, nor a list GitHub gave of another head, so the next ask reads them again.
 */
export class SharedPullFiles {
  readonly #read: FilesRead;
  readonly #queue: RequestQueue | undefined;
  readonly #readEarly: EarlyRead | undefined;
  readonly #reads = new Map<string, Shared<Promise<PullFiles>>>();
  /** The first pages asked for before their pull request's head was known, by its key. */
  readonly #begun = new Map<string, Shared<readonly Promise<Begun>[]>>();
  /**
   * The ETag GitHub gave each page of a pull request's files last, by its key, for as long as none of
   * them is being read. Only whether a page has changed is asked by it: what it held isn't kept.
   */
  readonly #etags = new Map<string, (string | undefined)[]>();

  /** Reads with `read`, each page in its turn in `queue`, and with `readEarly` what's begun. */
  constructor(read: FilesRead, queue?: RequestQueue, readEarly?: EarlyRead) {
    this.#read = read;
    this.#queue = queue;
    this.#readEarly = readEarly;
  }

  /**
   * Asks for the first page of `pull`'s files for `asker`, before GitHub has said which head it's
   * at. {@link SharedPullFiles.read} begins with it where its files name the head asked for, and
   * otherwise asks for it again. So it's a request for nothing after a push in between, where none
   * of its files names a head, as when all are deleted or there's none, once it's
   * {@link BEGUN_KEPT_FOR} old, and where nobody comes to read the files: there's no such pull
   * request, its tab closed or acts as another account, or its diff starts at another layer.
   */
  begin(pull: PullRef, limits: ReadFiles, asker: FilesAsker): void {
    this.#begin(pull, limits, asker, [undefined]);
  }

  /**
   * Asks for every page of `pull`'s files again for `asker`, before GitHub has said whether there's
   * been a push since they were read: by their ETags, so a page that's as it was counts as no
   * request, and {@link SharedPullFiles.read} begins with those that aren't, as with a first page
   * ({@link SharedPullFiles.begin}). Nothing is asked for where Lo hasn't read them, is reading them
   * now, has more than {@link MOST_BEGUN_AGAIN}, or still has some that weren't.
   */
  beginAgain(pull: PullRef, limits: ReadFiles, asker: FilesAsker): void {
    const etags = this.#etags.get(pull.key) ?? [];
    const { length } = etags;
    if (length === 0 || length > MOST_BEGUN_AGAIN || etags.includes(undefined)) return;
    this.#begin(pull, limits, asker, etags);
  }

  /**
   * Asks for the first pages of `pull`'s files, one for each of `etags`, by it if there's one. A page
   * that comes leaves its own there, to ask by next time.
   */
  #begin(pull: PullRef, limits: ReadFiles, asker: FilesAsker, etags: (string | undefined)[]): void {
    const readEarly = this.#readEarly;
    if (!readEarly || this.#begun.has(pull.key)) return;
    const askers = new Set([asker]);
    const gate = this.#gate(pull, askers);
    const answer = etags.map(async (etag, at): Promise<Begun> => {
      try {
        const page = await readEarly(pull, limits, gate, at + 1, etag);
        if (page) etags[at] = page.etag;
        return page;
      } catch (error) {
        // One that fails is asked for again by the read, which says why, unless GitHub has Lo wait.
        const waits = error instanceof GithubError && error.detail.kind === 'rateLimited';
        return waits ? error : undefined;
      }
    });
    const entry = { answer, askers };
    this.#begun.set(pull.key, entry);
    const forget = () => {
      if (this.#begun.get(pull.key) === entry) this.#begun.delete(pull.key);
    };
    void Promise.race(answer).then(() => setTimeout(forget, BEGUN_KEPT_FOR));
    // Where they all came to nothing there's nothing to begin with, so the next ask goes at once.
    void Promise.all(answer).then((pages) => {
      if (pages.every((page) => page === undefined)) forget();
    });
  }

  /** The first pages of `pull`'s files, if they've been asked for, each where it's at `head`. */
  #beginning(pull: PullRef, head: string, asker: FilesAsker) {
    const begun = this.#begun.get(pull.key);
    if (!begun) return undefined;
    this.#begun.delete(pull.key);
    begun.askers.add(asker);
    return begun.answer.map((answer) => {
      const page = answer.then((came) => {
        if (came instanceof GithubError) throw came;
        return came?.files.some((file) => fileHead(file) === head) ? came : undefined;
      });
      // The read may come to fewer pages than were asked for.
      page.catch(() => {});
      return page;
    });
  }

  /** `pull`'s files at `head`, within `limits`, for `asker`. */
  read(pull: PullRef, head: string, limits: ReadFiles, asker: FilesAsker): Promise<PullFiles> {
    const key = `${pull.key}@${head}`;
    const kept = this.#reads.get(key);
    if (kept) {
      kept.askers.add(asker);
      // The page waiting for its place may go sooner for this one.
      this.#queue?.look();
      return kept.answer;
    }
    const askers = new Set([asker]);
    const begun = this.#beginning(pull, head, asker);
    this.#etags.delete(pull.key);
    const answer = this.#read(pull, limits, this.#gate(pull, askers), head, begun);
    const entry = { answer, askers };
    this.#reads.set(key, entry);
    const forget = () => {
      if (this.#reads.get(key) === entry) this.#reads.delete(key);
    };
    answer.then(({ etags, head: at = head }) => {
      this.#etags.set(pull.key, etags);
      // One of another head is of no use to the next ask for this one's.
      if (at === head) setTimeout(forget, PULL_FILES_KEPT_FOR);
      else forget();
    }, forget);
    return answer;
  }

  /** Gives each request for `pull`'s files its turn, while one of `askers` still wants them. */
  #gate(pull: PullRef, askers: ReadonlySet<FilesAsker>): RequestGate {
    const wanting = () => [...askers].filter((each) => each.wanted());
    // As soon as the soonest of those who still want them wants them.
    const turn = this.#queue?.gate(() =>
      soonest(wanting().map((each) => priorityNow(each.priority ?? 'background'))),
    );
    return async (graphql) => {
      const release = turn ? await turn(graphql) : () => {};
      if (wanting().length === 0) {
        release();
        throw new FilesUnwanted(pull);
      }
      return release;
    };
  }
}

/** A page asked for early, nothing where that came to nothing, or GitHub's word that Lo is to wait. */
type Begun = FilesPage | GithubError | undefined;

/** A read of a pull request's files, or of their first pages, and who asked for it. */
interface Shared<T> {
  readonly answer: T;
  readonly askers: Set<FilesAsker>;
}
