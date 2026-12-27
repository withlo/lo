// Whether a new comment's lines are the same lines on another revision, in main. A comment names
// its lines by their numbers and the side of the diff they're on, and GitHub numbers the left
// side's in the file where the revision branched off its base branch, not in the revision: a rebase
// moves them though the revision's own file stays as it was, as one it deletes does. So each side a
// comment is on has to be the same file on both revisions, as Lo showed it on the one and as GitHub
// has it now on the other. Nothing here calls Electron.

import { type Oid, parseOid, type Repo } from '@lo/git';

import type { Side } from '../../revisions/service.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { ThreadPlaceRow } from '../contract.ts';

export interface LandingOptions {
  readonly view: (id: string) => PullTabInfo | undefined;
  /** View `id`'s local copy, once it's opened. */
  readonly clone: (id: string) => Promise<Pick<Repo, 'fileVersion' | 'mergeBase'>> | undefined;
  /** The newer of the revisions view `id` compares, if it compares any. */
  readonly comparing: (id: string) => Side | undefined;
}

const encode = (path: string) => new TextEncoder().encode(path);

export class Landing {
  readonly #options: LandingOptions;
  /**
   * Where each revision shown since Lo started branched off, by its pull request and head: `null`
   * for one shown from two places, as once its base branch was changed, whose lines on the left Lo
   * can't tell of.
   */
  readonly #starts = new Map<string, string | null>();

  constructor(options: LandingOptions) {
    this.#options = options;
  }

  /** Notes where what view `id` shows now branched off: what the left side's lines are in. */
  shown(id: string): void {
    const info = this.#options.view(id);
    if (!info) return;
    const { local } = info;
    // Compared with another layer, the left side is no base of GitHub's, and takes no comment.
    if (local.kind === 'ready' && local.from === undefined && local.mergeBase !== null) {
      this.#note(info, local.head, local.mergeBase);
    }
    const comparing = this.#options.comparing(id);
    if (comparing) this.#note(info, comparing.head, comparing.base);
  }

  #note(info: PullTabInfo, head: string, start: string): void {
    const key = keyOf(info, head);
    const was = this.#starts.get(key);
    this.#starts.set(key, was === undefined || was === start ? start : null);
  }

  /**
   * Whether a comment written at `place` in view `id` is on the same lines on revision `to`, by
   * what GitHub diffs it with now, or, on a file as a whole, whether the file is the same there.
   * Nothing while Lo can't tell yet, as before the local copy has the revision.
   */
  async same(
    id: string,
    { commit, path, lines }: ThreadPlaceRow,
    to: string,
  ): Promise<boolean | undefined> {
    const left = lines !== null && (lines.end.side === 'LEFT' || lines.start?.side === 'LEFT');
    const right = lines === null || lines.end.side === 'RIGHT' || lines.start?.side === 'RIGHT';
    if (commit === to && !left) return true;
    const info = this.#options.view(id);
    const opening = this.#options.clone(id);
    if (!info || !opening || info.local.kind !== 'ready') return undefined;
    const { local } = info;
    // The copy has yet to get the revision the view went on to.
    if (commit !== to && local.head !== to) return undefined;
    const repo = await opening;
    const at = async (rev: Oid) => (await repo.fileVersion(rev, encode(path)))?.oid;
    if (right && commit !== to) {
      const [was, now] = await Promise.all([at(parseOid(commit)), at(parseOid(to))]);
      if (was !== now || (was === undefined && lines !== null)) return false;
    }
    if (!left) return true;
    const from = this.#starts.get(keyOf(info, commit));
    const start =
      local.head === to && local.from === undefined
        ? (local.mergeBase ?? undefined)
        : await repo.mergeBase(parseOid(to), parseOid(local.base));
    if (from == null || start === undefined) return false;
    if (from === start) return true;
    // A file it renamed is by another path there: with none by this one, Lo can't tell.
    const [was, now] = await Promise.all([at(parseOid(from)), at(parseOid(start))]);
    return was !== undefined && was === now;
  }
}

function keyOf({ repository: { owner, name }, number }: PullTabInfo, head: string): string {
  return `${owner}/${name}#${number} ${head}`.toLowerCase();
}
