// Which lines GitHub takes a comment on, in main: a file's hunks in the pull request's diff at the
// revision in the newer column, which `@lo/review`'s `CommentableLines` reads in the window. They
// come from the local copy, which asks nobody, from where that revision's changes start on screen:
// where they start elsewhere, a removed line has another number, so main answers only for the start
// it's asked about. Until the copy is there, they come from GitHub's patch of the file, when that
// revision is the latest head, from the read of its files the diff makes too, once for each view
// and head. With neither, Lo can't tell. Nothing here calls Electron.

import type { Repo } from '@lo/git';
import { parseOid } from '@lo/git';
import { fileHead, type Hunk, parsePatch, type Poller, type PullFile, PullRef } from '@lo/github';

import { IpcError } from '../../../ipc/contract.ts';
import type { Comparing } from '../../revisions/service.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { Commentable, HunkRow, Numbering } from '../contract.ts';

/** The most pages of a pull request's files read: GitHub lists no more than 3,000. */
const MAX_PAGES = 30;

/** Pages of files not read while so few of the rate limit's requests are left. */
const KEEP_REQUESTS = 200;

/** What the commentable lines use of an account's poller. */
export type CommentablePoller = Pick<Poller, 'pullFiles' | 'pullRequest'>;

export interface CommentableOptions {
  readonly view: (id: string) => PullTabInfo | undefined;
  readonly poller: (login: string) => Promise<CommentablePoller>;
  /** View `id`'s local copy, once it's been fetched. */
  readonly clone: (id: string) => Promise<Repo> | undefined;
  /** The two revisions view `id` compares: nothing for the whole pull request. */
  readonly comparing: (id: string) => Pick<Comparing, 'key' | 'new'> | undefined;
  readonly log: (line: string) => void;
}

/** A hunk as the window takes it. */
export function hunkRow(hunk: Hunk): HunkRow {
  const kind = { unchanged: ' ', deleted: '-', added: '+' } as const;
  return {
    old: hunk.old.start,
    new: hunk.new.start,
    kinds: hunk.lines.map((line) => kind[line.kind]).join(''),
  };
}

/** A path as git takes it: its bytes. */
function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * What GitHub's listing says of the file at `path`: its hunks, nothing in the diff, or nothing Lo
 * can use, for a patch GitHub left out of a file with changed lines, or a listing cut short.
 */
export function fromListing(
  files: readonly PullFile[],
  complete: boolean,
  path: string,
): Commentable | undefined {
  const file = files.find((each) => each.filename === path);
  if (!file) return complete ? { kind: 'notInDiff' } : undefined;
  // A binary file, a pure rename or a change of mode has no hunks: a comment on the file only.
  if (file.patch === undefined) return file.changes === 0 ? { kind: 'diff', hunks: [] } : undefined;
  try {
    return { kind: 'diff', hunks: parsePatch(file.patch).hunks.map(hunkRow) };
  } catch {
    return undefined;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class CommentableReads {
  readonly #options: CommentableOptions;
  /** GitHub's listing of each view's pull request's files, by the view and the head listed. */
  readonly #listed = new Map<
    string,
    Promise<{ files: PullFile[]; complete: boolean } | undefined>
  >();

  constructor(options: CommentableOptions) {
    this.#options = options;
  }

  /**
   * Which comments GitHub takes on the file at `path` (`previous` in the base), as view `id` shows
   * it, its lines numbered as `on` says.
   */
  async read(
    id: string,
    on: Numbering,
    path: string,
    previous: string | null,
  ): Promise<Commentable> {
    const info = this.#options.view(id);
    if (!info) throw new IpcError('missing', 'There’s no pull request’s tab with that id.');
    if (info.run) throw new IpcError('refused', 'A run of layers takes no comments.');
    if (info.acting?.kind !== 'account') throw new IpcError('refused', 'Sign in to comment.');
    const { login } = info.acting;
    const local = await this.#local(id, info, on, path, previous);
    if (local.kind !== 'unknown') return local;
    // GitHub's patch doesn't say where it starts, so it's only for a diff that can't say either.
    if (on.comparison !== null || on.start !== null) return local;
    const { commit } = on;
    const pull = new PullRef(info.repository.owner, info.repository.name, info.number);
    const poller = await this.#options.poller(login);
    const latest = poller.pullRequest(pull)?.details.headRefOid ?? info.latest;
    if (commit !== latest) return local;
    const listed = await this.#listing(id, poller, pull, commit);
    return (listed && fromListing(listed.files, listed.complete, path)) ?? local;
  }

  /** Forgets what was read for views that have closed. */
  forgetClosed(): void {
    for (const key of this.#listed.keys()) {
      if (!this.#options.view(key.slice(0, key.lastIndexOf('|')))) this.#listed.delete(key);
    }
  }

  /** GitHub's listing of the pull request's files at `head`, read once for the view. */
  #listing(id: string, poller: CommentablePoller, pull: PullRef, head: string) {
    const key = `${id}|${head}`;
    let listing = this.#listed.get(key);
    if (!listing) {
      const limits = { maxPages: MAX_PAGES, keepRequests: KEEP_REQUESTS };
      // Someone is about to write on it.
      const wanted = () => this.#options.view(id) !== undefined;
      listing = poller
        .pullFiles(pull, head, limits, { wanted, priority: 'foreground' })
        .then((read) => {
          // GitHub listed them at another head: a push since.
          const at = read.head ?? read.files.map(fileHead).find((each) => each !== undefined);
          if (at !== undefined && at !== head) return undefined;
          return { files: read.files, complete: read.cutShort === undefined };
        })
        .catch((error: unknown) => {
          this.#options.log(`reading the pull request's files: ${describe(error)}`);
          this.#listed.delete(key);
          return undefined;
        });
      this.#listed.set(key, listing);
    }
    return listing;
  }

  /**
   * Where the changes view `id` shows start, if that's where `on`'s do: nothing before Lo knows, nor
   * once the view starts elsewhere, or compares other revisions.
   */
  #startOf(id: string, { shown, local }: PullTabInfo, on: Numbering): string | undefined {
    if (on.comparison !== null) {
      const comparing = this.#options.comparing(id);
      const same = comparing?.key === on.comparison && comparing.new.head === on.commit;
      return same ? comparing.new.base : undefined;
    }
    if (on.commit !== shown || local.kind !== 'ready') return undefined;
    if ((local.from?.commit ?? null) !== on.compareFrom) return undefined;
    if (on.start !== null && on.start !== local.mergeBase) return undefined;
    return local.mergeBase ?? undefined;
  }

  /** The file's hunks from the local copy, its lines numbered as `on` says. */
  async #local(
    id: string,
    info: PullTabInfo,
    on: Numbering,
    path: string,
    previous: string | null,
  ): Promise<Commentable> {
    const { commit } = on;
    const base = this.#startOf(id, info, on);
    const opening = this.#options.clone(id);
    if (base === undefined || !opening) return { kind: 'unknown' };
    try {
      const repo = await opening;
      const patch = await repo.patch(
        parseOid(base),
        parseOid(commit),
        encode(path),
        previous === null ? undefined : encode(previous),
      );
      if (patch.binary) return { kind: 'diff', hunks: [] };
      // The file's the same there as where the revision branched off.
      if (patch.hunks.length === 0) return { kind: 'notInDiff' };
      return { kind: 'diff', hunks: parsePatch(patch.hunks.toString('utf8')).hunks.map(hunkRow) };
    } catch (error) {
      this.#options.log(`working out which lines take comments: ${describe(error)}`);
      return { kind: 'unknown' };
    }
  }
}
