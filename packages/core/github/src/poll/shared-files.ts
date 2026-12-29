// A pull request's files as GitHub lists them, read once for everyone who asks: the diff and the
// tree each ask as a tab opens.

import type { RequestGate } from '../client.ts';
import { fileHead, type FilesPage, type PullFiles, type ReadFiles } from '../files.ts';
import type { PullRef } from '../refs.ts';
import { priorityNow, soonest, type ReadPriorityNow, type RequestQueue } from './queue.ts';

/** How long a pull request's files are kept once read, for another feature that asks for them. */
export const PULL_FILES_KEPT_FOR = 30_000;

/**
 * How long a first page asked for before the head was known is kept once it's come: a base branch
 * that moves changes the files too, and nothing in the page says which it was read on.
 */
export const FIRST_PAGE_KEPT_FOR = 3000;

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
 * `first` is their first page at that head, where it was asked for before ({@link FirstRead}).
 */
export type FilesRead = (
  pull: PullRef,
  limits: ReadFiles,
  gate: RequestGate,
  head: string,
  first?: Promise<FilesPage | undefined>,
) => Promise<PullFiles>;

/** Reads the first page of a pull request's files, whichever head it's at, once `gate` lets it. */
export type FirstRead = (
  pull: PullRef,
  limits: ReadFiles,
  gate: RequestGate,
) => Promise<FilesPage | undefined>;

/**
 * A pull request's files at a head, read once for everyone who asks while they're read, and kept
 * {@link PULL_FILES_KEPT_FOR} after. Each page takes a turn in the queue, if there's one, as soon
 * as an asker wants it ({@link FilesAsker.priority}); and goes only while an asker still wants the
 * files, so a tab closed, or a head no longer on screen, reads no more of them. A read that fails
 * isn't kept, so the next ask reads them again.
 */
export class SharedPullFiles {
  readonly #read: FilesRead;
  readonly #queue: RequestQueue | undefined;
  readonly #readFirst: FirstRead | undefined;
  readonly #reads = new Map<string, Shared<PullFiles>>();
  /** The first pages asked for before their pull request's head was known, by its key. */
  readonly #begun = new Map<string, Shared<FilesPage | undefined>>();

  /** Reads with `read`, each page in its turn in `queue`, and with `readFirst` what's begun. */
  constructor(read: FilesRead, queue?: RequestQueue, readFirst?: FirstRead) {
    this.#read = read;
    this.#queue = queue;
    this.#readFirst = readFirst;
  }

  /**
   * Asks for the first page of `pull`'s files for `asker`, before GitHub has said which head it's
   * at. {@link SharedPullFiles.read} begins with it where its files name the head asked for, and
   * otherwise asks for it again. So it's a request for nothing after a push in between, where none
   * of its files names a head, as when all are deleted or there's none, once it's
   * {@link FIRST_PAGE_KEPT_FOR} old, and where nobody comes to read the files: there's no such pull
   * request, its tab closed or acts as another account, or its diff starts at another layer.
   */
  begin(pull: PullRef, limits: ReadFiles, asker: FilesAsker): void {
    if (!this.#readFirst || this.#begun.has(pull.key)) return;
    const askers = new Set([asker]);
    // One that fails is asked for again by the read, which says why.
    const answer = this.#readFirst(pull, limits, this.#gate(pull, askers)).catch(() => undefined);
    const entry = { answer, askers };
    this.#begun.set(pull.key, entry);
    void answer.then(() =>
      setTimeout(() => {
        if (this.#begun.get(pull.key) === entry) this.#begun.delete(pull.key);
      }, FIRST_PAGE_KEPT_FOR),
    );
  }

  /** The first page of `pull`'s files, if it's been asked for, where it's at `head`. */
  #beginning(
    pull: PullRef,
    head: string,
    asker: FilesAsker,
  ): Promise<FilesPage | undefined> | undefined {
    const begun = this.#begun.get(pull.key);
    if (!begun) return undefined;
    this.#begun.delete(pull.key);
    begun.askers.add(asker);
    return begun.answer.then((page) =>
      page?.files.some((file) => fileHead(file) === head) ? page : undefined,
    );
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
    const first = this.#beginning(pull, head, asker);
    const answer = this.#read(pull, limits, this.#gate(pull, askers), head, first);
    const entry = { answer, askers };
    this.#reads.set(key, entry);
    const forget = () => {
      if (this.#reads.get(key) === entry) this.#reads.delete(key);
    };
    answer.then(() => setTimeout(forget, PULL_FILES_KEPT_FOR), forget);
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

/** A read of a pull request's files, or of their first page, and who asked for it. */
interface Shared<T> {
  readonly answer: Promise<T>;
  readonly askers: Set<FilesAsker>;
}
