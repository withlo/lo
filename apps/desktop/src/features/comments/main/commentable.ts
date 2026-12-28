// Which lines GitHub takes a comment on, in main: a file's hunks in the pull request's diff at the
// revision in the newer column, which `@lo/review`'s `CommentableLines` reads in the window. They
// come from the local copy, which asks nobody, from where that revision's changes start on screen:
// where they start elsewhere, a removed line has another number, so main answers only for the start
// it's asked about. A diff drawn from GitHub's files doesn't know its start, so nothing here can say
// of it: the window goes by the patches it's drawn from. Nothing here calls Electron.

import type { Repo } from '@lo/git';
import { parseOid } from '@lo/git';
import { type Hunk, parsePatch } from '@lo/github';

import { IpcError } from '../../../ipc/contract.ts';
import type { Comparing } from '../../revisions/service.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { Commentable, HunkRow, Numbering } from '../contract.ts';

export interface CommentableOptions {
  readonly view: (id: string) => PullTabInfo | undefined;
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

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class CommentableReads {
  readonly #options: CommentableOptions;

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
    const base = this.#startOf(id, info, on);
    const opening = this.#options.clone(id);
    if (base === undefined || !opening) return { kind: 'unknown' };
    try {
      const repo = await opening;
      const patch = await repo.patch(
        parseOid(base),
        parseOid(on.commit),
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
    if (on.start === null || on.commit !== shown || local.kind !== 'ready') return undefined;
    if ((local.from?.commit ?? null) !== on.compareFrom) return undefined;
    return on.start === local.mergeBase ? on.start : undefined;
  }
}
