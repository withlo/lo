// A pull request's files as GitHub lists them, read once for everyone who asks: the diff and the
// tree each ask as a tab opens.

import type { RequestGate } from '../client.ts';
import type { PullFiles, ReadFiles } from '../files.ts';
import type { PullRef } from '../refs.ts';
import { priorityNow, soonest, type ReadPriorityNow, type RequestQueue } from './queue.ts';

/** How long a pull request's files are kept once read, for another feature that asks for them. */
export const PULL_FILES_KEPT_FOR = 30_000;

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

/** Reads a pull request's files, at `head`, within `limits`, each request waiting for `gate` first. */
export type FilesRead = (
  pull: PullRef,
  limits: ReadFiles,
  gate: RequestGate,
  head: string,
) => Promise<PullFiles>;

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
  readonly #reads = new Map<string, Shared>();

  /** Reads with `read`, each page in its turn in `queue`. */
  constructor(read: FilesRead, queue?: RequestQueue) {
    this.#read = read;
    this.#queue = queue;
  }

  /** `pull`'s files at `head`, within `limits`, for `asker`. */
  read(pull: PullRef, head: string, limits: ReadFiles, asker: FilesAsker): Promise<PullFiles> {
    const key = `${pull.key}@${head}`;
    const kept = this.#reads.get(key);
    if (kept) {
      kept.askers.add(asker);
      // The page waiting for its place may go sooner for this one.
      this.#queue?.look();
      return kept.files;
    }
    const askers = new Set([asker]);
    const wanting = () => [...askers].filter((each) => each.wanted());
    // As soon as the soonest of those who still want them wants them.
    const turn = this.#queue?.gate(() =>
      soonest(wanting().map((each) => priorityNow(each.priority ?? 'background'))),
    );
    const gate: RequestGate = async (graphql) => {
      const release = turn ? await turn(graphql) : () => {};
      if (wanting().length === 0) {
        release();
        throw new FilesUnwanted(pull);
      }
      return release;
    };
    const files = this.#read(pull, limits, gate, head);
    const entry: Shared = { files, askers };
    this.#reads.set(key, entry);
    const forget = () => {
      if (this.#reads.get(key) === entry) this.#reads.delete(key);
    };
    files.then(() => setTimeout(forget, PULL_FILES_KEPT_FOR), forget);
    return files;
  }
}

/** A read of a pull request's files at a head, and who asked for it. */
interface Shared {
  readonly files: Promise<PullFiles>;
  readonly askers: Set<FilesAsker>;
}
