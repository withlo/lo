// Whether a new comment goes on the lines the reader wrote it on, in main: every new thread asks
// here before it's sent, and before its draft moves to a newer revision. A comment names its lines
// by their numbers and the side of the diff they're on, and GitHub numbers the old side's in the
// file where the revision meets the base branch's commit it has it on, not in the revision. So a
// rebase moves them though the revision's own file stays as it was, and so does a new base branch
// under the same head, as when the layer below is merged. Each side a comment is on has to be the
// same file where it goes as it was where it was written. A draft whose revision is drawn from
// another start since goes to its lines there, where they still are. Nothing here calls Electron.

import { type Oid, parseOid, type Repo } from '@lo/git';
import { type Hunk, parsePatch } from '@lo/github';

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
type Clone = Pick<
  Repo,
  'fileVersion' | 'mergeBase' | 'hasCommit' | 'fetchCommit' | 'download' | 'patch'
>;

/** The largest a file is read to follow a draft's lines in it. */
const LARGEST = 4 * 1024 * 1024;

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

/**
 * Where line `line` of the file `hunks` start from is in the one they lead to, both from 1: nothing
 * where they take it out.
 */
export function lineAfter(hunks: readonly Hunk[], line: number): number | undefined {
  let row = line - 1;
  let shift = 0;
  for (const hunk of hunks) {
    if (row < hunk.old.start) break;
    if (row >= hunk.old.end) {
      shift = hunk.new.end - hunk.old.end;
      continue;
    }
    let after = hunk.new.start;
    row -= hunk.old.start;
    for (const { kind } of hunk.lines) {
      if (kind !== 'added' && row-- === 0) return kind === 'deleted' ? undefined : after + 1;
      if (kind !== 'deleted') after += 1;
    }
    return undefined;
  }
  return line + shift;
}

export class Landing {
  readonly #options: LandingOptions;
  /**
   * The base branch's commit GitHub had each head on as each view first heard of it, by its ID and
   * the head: `null` once GitHub has it on another, as Lo can't tell which the view shows GitHub's
   * own diff from.
   */
  readonly #bases = new Map<string, Map<string, string | null>>();

  constructor(options: LandingOptions) {
    this.#options = options;
  }

  /** Notes what GitHub has view `id`'s newest head on, as it says it. */
  heard(id: string): void {
    const info = this.#options.view(id);
    if (info?.latest === undefined || info.base === undefined || info.provisional) return;
    const heads = this.#bases.get(id) ?? new Map<string, string | null>();
    const was = heads.get(info.latest);
    heads.set(info.latest, was === undefined || was === info.base ? info.base : null);
    this.#bases.set(id, heads);
  }

  /** Forgets what it heard for views that have closed: one opened again shows GitHub's diff anew. */
  forgetClosed(): void {
    for (const id of this.#bases.keys()) if (!this.#options.view(id)) this.#bases.delete(id);
  }

  /** What the old side's lines are numbered in on revision `commit`, as view `id` shows it now. */
  oldSide(id: string, commit: string): OldSide | undefined {
    const info = this.#options.view(id);
    if (!info) return undefined;
    const base = this.#bases.get(id)?.get(commit) ?? null;
    const comparing = this.#options.comparing(id);
    if (comparing?.head === commit) return { at: comparing.base, base };
    if (info.shown !== commit) return undefined;
    const { local } = info;
    return { at: local.kind === 'ready' && local.head === commit ? local.mergeBase : null, base };
  }

  /**
   * Whether a comment written at `place` in view `id`, its old side's lines numbered in `old`, is on
   * the same lines at `to`: for one on a file as a whole, whether the file is the same there. Nothing
   * while Lo can't tell, as before the local copy has the revision, or without the base branch's
   * commit GitHub numbers from.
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
    const repo = await opening;
    const file = async (rev: Oid) => (await repo.fileVersion(rev, encoder.encode(path)))?.oid;
    const [on, goes] = [parseOid(commit), parseOid(to.head)];
    if (!there) {
      // The copy has yet to get the push the view went on to.
      if (!(await repo.hasCommit(on)) || !(await repo.hasCommit(goes))) return undefined;
      if (right) {
        const [was, now] = await Promise.all([file(on), file(goes)]);
        if (was !== now || (was === undefined && lines !== null)) return false;
      }
    }
    if (!left) return true;
    // One an earlier Lo kept doesn't say what it was numbered in: from the base branch as it is now,
    // on the revision it was written on.
    const was = await startOf(repo, on, old ?? { at: null, base: there ? null : to.base });
    const now = await startOf(repo, goes, { at: null, base: to.base });
    if (was === undefined || now === undefined) return undefined;
    if (was === now) return true;
    // A file it renamed is by another path there: with none by this one, Lo can't tell.
    const [before, after] = await Promise.all([file(was), file(now)]);
    return before !== undefined && after === before;
  }

  /**
   * `place`, a comment on the old side of its revision, numbered in `old`, as `now` numbers it: at
   * the same lines, wherever git's diff of the two files has them, together as they were. `gone`
   * where they aren't there any more, and nothing while Lo can't tell.
   */
  async renumbered(
    id: string,
    place: ThreadPlaceRow,
    old: OldSide,
    now: OldSide,
  ): Promise<ThreadPlaceRow | 'gone' | undefined> {
    const { commit, path, lines } = place;
    const opening = this.#options.clone(id);
    if (!opening || !lines) return undefined;
    const repo = await opening;
    const on = parseOid(commit);
    const [was, is] = [await startOf(repo, on, old), await startOf(repo, on, now)];
    if (was === undefined || is === undefined) return undefined;
    if (was === is) return place;
    const bytes = encoder.encode(path);
    const [before, after] = await Promise.all([was, is].map((rev) => repo.fileVersion(rev, bytes)));
    if (!before) return undefined;
    if (!after) return 'gone';
    if (before.oid === after.oid) return place;
    await repo.download([before.oid, after.oid], 'a file a draft is on', { maxBytes: LARGEST });
    const patch = await repo.patch(was, is, bytes, undefined, { maxBytes: LARGEST });
    if (patch.binary) return undefined;
    const { hunks } = parsePatch(patch.hunks.toString('utf8'));
    const { start, end } = lines;
    // A range that starts on the old side and ends on the new is on the one line of the old.
    const first = start?.side === 'LEFT' ? start.number : end.number;
    const last = end.side === 'LEFT' ? end.number : first;
    const moved = [];
    for (let line = first; line <= last; line++) moved.push(lineAfter(hunks, line));
    const to = moved[0];
    if (to === undefined || moved.some((each, at) => each !== to + at)) return 'gone';
    const shifted = <L extends NonNullable<ThreadPlaceRow['lines']>['end']>(line: L): L =>
      line.side === 'LEFT' ? { ...line, number: line.number + to - first } : line;
    return { ...place, lines: { start: start && shifted(start), end: shifted(end) } };
  }
}

const encoder = new TextEncoder();

/**
 * Where a diff of revision `head` numbered in `side` starts: where the head meets either commit
 * that says it, the start itself or the base branch's. Nothing where the clone can't say.
 */
async function startOf(repo: Clone, head: Oid, side: OldSide): Promise<Oid | undefined> {
  const from = side.at ?? side.base;
  if (from === null || !(await have(repo, parseOid(from)))) return undefined;
  return repo.mergeBase(head, parseOid(from));
}

/** Whether `repo` has commit `oid`, fetched by its ID if it lacked it. */
async function have(repo: Clone, oid: Oid): Promise<boolean> {
  if (await repo.hasCommit(oid)) return true;
  await repo.fetchCommit(oid).catch(() => undefined);
  return repo.hasCommit(oid);
}
