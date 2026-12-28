// Whether a new comment goes on the lines the reader wrote it on, in main: every new thread asks
// here before it's sent, and before its draft moves to a newer revision. A comment names its lines
// by their numbers and the side of the diff they're on, and GitHub numbers the old side's in the
// file where the revision branched off its base branch, not in the revision. So a rebase moves them
// though the revision's own file stays as it was, and so does a new base branch under the same head,
// as when the layer below is merged. Each side a comment is on has to be the same file where it goes
// as it was where it was written. Nothing here calls Electron.

import { type Oid, parseOid, type Repo } from '@lo/git';

import type { Side } from '../../revisions/service.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { ThreadPlaceRow } from '../contract.ts';

/**
 * What the old side's lines are numbered in, as a view shows a revision: `at`, where the revision
 * branched off, as the local copy the diff is drawn from says, and `base`, the base branch's commit
 * GitHub had it on, from which GitHub draws its own. Either is null while it isn't known.
 */
export interface OldSide {
  readonly at: string | null;
  readonly base: string | null;
}

/** Where GitHub would put a comment: revision `head`, compared with its base branch's `base`. */
export interface Destination {
  readonly head: string;
  readonly base: string;
}

/** What it reads of a local copy. */
type Clone = Pick<Repo, 'fileVersion' | 'mergeBase' | 'hasCommit' | 'fetchCommit'>;

export interface LandingOptions {
  readonly view: (id: string) => PullTabInfo | undefined;
  /** View `id`'s local copy, once it's opened. */
  readonly clone: (id: string) => Promise<Clone> | undefined;
  /** The newer of the revisions view `id` compares, if it compares any. */
  readonly comparing: (id: string) => Side | undefined;
}

/** Whether a comment at `place` is on a line of the old side. */
export function onOldSide({ lines }: ThreadPlaceRow): boolean {
  return lines?.end.side === 'LEFT' || lines?.start?.side === 'LEFT';
}

export class Landing {
  readonly #options: LandingOptions;
  /**
   * The base branch's commit GitHub had each head on as Lo first heard of it, by its pull request
   * and head: `null` once GitHub has it on another, as Lo can't tell which a diff of GitHub's shows.
   */
  readonly #bases = new Map<string, string | null>();

  constructor(options: LandingOptions) {
    this.#options = options;
  }

  /** Notes what GitHub has view `id`'s newest head on, as it says it. */
  heard(id: string): void {
    const info = this.#options.view(id);
    if (info?.latest === undefined || info.base === undefined || info.provisional) return;
    const key = keyOf(info, info.latest);
    const was = this.#bases.get(key);
    this.#bases.set(key, was === undefined || was === info.base ? info.base : null);
  }

  /** What the old side's lines are numbered in on revision `commit`, as view `id` shows it now. */
  oldSide(id: string, commit: string): OldSide | undefined {
    const info = this.#options.view(id);
    if (!info) return undefined;
    const base = this.#bases.get(keyOf(info, commit)) ?? null;
    const comparing = this.#options.comparing(id);
    if (comparing?.head === commit) return { at: comparing.base, base };
    if (info.shown !== commit) return undefined;
    const { local } = info;
    return { at: local.kind === 'ready' && local.head === commit ? local.mergeBase : null, base };
  }

  /**
   * Whether a comment written at `place` in view `id`, its old side's lines numbered in `old`, is on
   * the same lines at `to`: for one on a file as a whole, whether the file is the same there. Nothing
   * while Lo can't tell, as before the local copy has the revision.
   */
  async same(
    id: string,
    place: ThreadPlaceRow,
    old: OldSide | null,
    to: Destination,
  ): Promise<boolean | undefined> {
    const { commit, path, lines } = place;
    const left = onOldSide(place);
    const right = lines === null || lines.end.side === 'RIGHT' || lines.start?.side === 'RIGHT';
    const there = commit === to.head;
    if (there && !left) return true;
    const info = this.#options.view(id);
    const opening = this.#options.clone(id);
    if (info?.local.kind !== 'ready' || !opening) {
      // GitHub compares the two commits it did as it was written, or Lo can't tell.
      return there && old?.base != null && old.base === to.base ? true : undefined;
    }
    const { local } = info;
    const repo = await opening;
    const file = async (rev: Oid) =>
      (await repo.fileVersion(rev, new TextEncoder().encode(path)))?.oid;
    const [on, goes, base] = [parseOid(commit), parseOid(to.head), parseOid(to.base)];
    if (!there) {
      // The copy has yet to get the push the view went on to.
      if (!(await repo.hasCommit(on)) || !(await repo.hasCommit(goes))) return undefined;
      if (right) {
        const [was, now] = await Promise.all([file(on), file(goes)]);
        if (was !== now || (was === undefined && lines !== null)) return false;
      }
    }
    if (!left) return true;
    // A commit it branched off at meets it there, so either says where that is.
    const from = old?.at ?? old?.base;
    if (from == null || !(await have(repo, parseOid(from))) || !(await have(repo, base))) {
      return undefined;
    }
    const was = await repo.mergeBase(on, parseOid(from));
    const now = await repo.mergeBase(goes, base);
    // The base branch's tip says the same but where the branch was rewritten since. A pull request
    // that merged is in the tip, which says nothing.
    const tip = local.head === to.head ? await repo.mergeBase(goes, parseOid(local.base)) : now;
    if (was === undefined || now === undefined || tip === undefined) return undefined;
    const starts = [now, tip === goes ? now : tip].filter((each) => each !== was);
    if (starts.length === 0) return true;
    // A file it renamed is by another path there: with none by this one, Lo can't tell.
    const [before, ...after] = await Promise.all([was, ...starts].map(file));
    return before !== undefined && after.every((each) => each === before);
  }
}

/** Whether `repo` has commit `oid`, fetched by its ID if it lacked it. */
async function have(repo: Clone, oid: Oid): Promise<boolean> {
  if (await repo.hasCommit(oid)) return true;
  await repo.fetchCommit(oid).catch(() => undefined);
  return repo.hasCommit(oid);
}

function keyOf({ repository: { owner, name }, number }: PullTabInfo, head: string): string {
  return `${owner}/${name}#${number} ${head}`.toLowerCase();
}
