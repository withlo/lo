// A pull request's tab's tree in main: the repository's files at the head on screen, and the files
// the pull request changes. Both come from the local copy once it's ready, and from GitHub's API
// until then; what the copy says replaces what GitHub said. A stack's layer compared with the layer
// below it marks the files GitHub's comparison with that layer lists, until then. Nothing here calls
// Electron.

import {
  type ChangedEntry,
  type ChangedFile,
  type Comparison,
  type ComparisonRefused,
  GitError,
  linguistBoolean,
  MAX_ENTRIES,
  type Oid,
  parseOid,
  type Repo,
} from '@lo/git';
import {
  causeOf,
  type GithubClient,
  MAX_FILES,
  MAX_PAGES,
  type PullFile,
  type PullFiles,
  PullRef,
  readComparison,
  type ReadFiles,
  RepoRef,
  repoTree,
  saidBy,
} from '@lo/github';

import { detailsOf, githubCause } from '../../../ipc/cause.ts';
import { IpcError } from '../../../ipc/contract.ts';
import type { Comparing, OnScreen } from '../../revisions/service.ts';
import type { Acting } from '../../tab/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import {
  type Changed,
  type Folder,
  type Found,
  type Listing,
  PATH_LIMIT,
  type Source,
  type TreePath,
  type TreeState,
  type TreeProblem,
} from '../contract.ts';
import {
  githubChanged,
  localChange,
  type LocalFile,
  localPath,
  longAtHead,
  mayRename,
} from './changes.ts';
import { find, type Searched } from './find.ts';
import { Files, fromGithub, fromLocal } from './listing.ts';
import { changeKey } from './paths.ts';

/** Requests GitHub's API keeps for the poller: the tree reads no page of files past them. */
export const KEEP_REQUESTS = 100;

/** The same, without an account. */
export const KEEP_ANONYMOUS = 10;

/**
 * How long to wait before reading again after the `failures`th failed read in a row: 5 s,
 * doubling, 5 minutes at most, as the tab waits to fetch its local copy again.
 */
export function retryWait(failures: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, failures - 1), 5 * 60_000);
}

/**
 * How long the tree waits to hear which files were renamed, which takes their contents, before it shows
 * each as one gone and another come, in ms.
 */
const RENAMES_WAIT = 3_000;

/** What a tab's tree reads with. */
export interface TreeReads {
  /** The tab's local copy's clone, once it's opened. */
  clone(): Promise<Repo> | undefined;
  /** Runs `request` with GitHub's client for `acting`, in its turn. */
  github<T>(acting: Acting, request: (client: GithubClient) => Promise<T>): Promise<T>;
  /**
   * The pull request's files at `head` as GitHub lists them, read as `acting`, within `limits`:
   * read once for the tree and the diff, and only while one of them still `wanted` them when a request's
   * turn comes.
   */
  pullFiles(
    acting: Acting,
    pull: PullRef,
    head: string,
    limits: ReadFiles,
    wanted: () => boolean,
  ): Promise<PullFiles>;
}

export interface TreeTabOptions {
  readonly id: string;
  readonly reads: TreeReads;
  /** Sends the tree to the window, each time it changes. */
  readonly publish: (state: TreeState) => void;
  readonly log: (line: string) => void;
  /** The most files sent whole: `WHOLE_LIMIT` unless said otherwise. */
  readonly wholeLimit?: number | undefined;
  /** The most bytes a listing's paths may hold: `LISTING_BYTES` unless said otherwise. */
  readonly listingBytes?: number | undefined;
  /** How long to wait to read again after failures in a row: {@link retryWait} unless said. */
  readonly retryWait?: ((failures: number) => number) | undefined;
  /** How long to wait to hear which files were renamed: `RENAMES_WAIT` unless said. */
  readonly renamesWait?: number | undefined;
}

/** What's known of the commit on screen. */
interface At {
  readonly head: Oid;
  /** The two revisions compared, when it isn't the whole pull request: `head` is the newer's. */
  readonly comparing: Comparing | undefined;
  /** The commit the whole pull request is compared with, for a stack's layer. */
  readonly compareFrom: Oid | undefined;
  /** Whether GitHub couldn't compare the head with `compareFrom`, so it isn't asked again. */
  uncompared: boolean;
  /** The files that changed between them, once they're known. */
  compared: Changed[] | undefined;
  files: Files | undefined;
  listing: Listing;
  from: Source | undefined;
  changes: Changed[] | undefined;
  /** Who said what changed: nobody, while a renamed file may show as one gone and another come. */
  changesFrom: Source | undefined;
  partial: boolean;
  problem: TreeProblem | undefined;
  /** Files of the listing left out, since their paths are longer than `PATH_LIMIT` bytes. */
  listedOmitted: number;
  /** What's been started for it, so nothing starts twice. */
  readonly started: Set<Read>;
  /** How many reads of it are under way. */
  reading: number;
  /** Whether every read of it once ended with what changed unknown: its files show without it. */
  unsaid: boolean;
  /** Where the local copy said the head meets what it's compared with, as it was asked. */
  meets: Oid | undefined;
  /** Whether to read from GitHub: the local copy isn't ready, or couldn't say what changed. */
  wantsGithub: boolean;
  /** Failed reads in a row, of each kind. */
  readonly failures: Record<Read, number>;
  /** Reads waiting to be tried again. */
  readonly timers: Set<ReturnType<typeof setTimeout>>;
}

/** The changes between two revisions are over `limit` bytes, which the local copy won't read. */
class TooLarge extends Error {
  readonly limit: number;

  constructor(limit: number) {
    super(`the files changed between the revisions are larger than ${limit} bytes`);
    this.name = 'TooLarge';
    this.limit = limit;
  }
}

/** Where a tree is read from. */
type Read = 'local' | 'github';

/** Whether each of some files is marked generated, and whether the clone lacks files that say. */
interface Attributes {
  readonly of: ReadonlyMap<LocalFile, boolean | undefined>;
  readonly lacks: boolean;
}

const NO_ATTRIBUTES: Attributes = { of: new Map(), lacks: false };

/** What changed from `from` to `head`, by the comparison the diff asks for too, made once for both. */
function compareWhole(repo: Repo, from: Oid, head: Oid): Promise<Comparison | ComparisonRefused> {
  return repo.compareRevisions({ base: from, head: from }, { base: from, head });
}

/** The files a comparison lists as changed. */
function filesOf(compared: Comparison): ChangedFile[] {
  return compared.files.flatMap(({ change }) => (change ? [change] : []));
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Why reading from the local copy failed: the local copy can't be used, with what Git said, or,
 * when the account the copy fetched as has been signed out of, that, as GitHub's cause.
 */
function localProblem(error: unknown, what: TreeProblem['what']): TreeProblem {
  const details = detailsOf(error instanceof GitError ? error.said() : saidBy(error));
  const cause = causeOf(error);
  if (cause.kind === 'signedOut') return { what, why: { kind: 'github', cause }, details };
  return { what, why: { kind: 'local' }, details };
}

/** Why reading from GitHub as `acting` failed, by GitHub's cause, with what GitHub said. */
function githubProblem(
  error: unknown,
  acting: Acting,
  owner: string,
): {
  cause: ReturnType<typeof githubCause>;
  details: string | undefined;
} {
  const login = acting.kind === 'account' ? acting.login : undefined;
  return {
    cause: githubCause(causeOf(error, { owner, login })),
    details: detailsOf(saidBy(error)),
  };
}

export class TreeTab {
  readonly id: string;
  readonly #options: TreeTabOptions;
  #info: PullTabInfo | undefined;
  /** What the tab compares, as last said. */
  #screen: OnScreen = { kind: 'head' };
  #at: At | undefined;
  #closed = false;
  /** The search under way, which a newer one stops. */
  #search = 0;

  constructor(options: TreeTabOptions) {
    this.#options = options;
    this.id = options.id;
  }

  /**
   * The tree as the window gets it. Its files wait for what changed, since folders with changes
   * start open, for as long as a read that could say it is under way.
   */
  state(): TreeState {
    const at = this.#at;
    const listed = at !== undefined && (at.changes !== undefined || at.unsaid);
    return {
      id: this.id,
      at: at?.head ?? null,
      listing: listed ? at.listing : { kind: 'loading' },
      from: at?.from ?? null,
      changes: at?.changes ?? null,
      changesFrom: at?.changesFrom ?? null,
      partial: at?.partial ?? false,
      problem: at?.problem ?? null,
      omitted: at === undefined ? 0 : omittedOf(at),
      compared: at?.compared ?? null,
      start: at?.compareFrom ?? null,
    };
  }

  /**
   * Follows the tab as it is now, and what it compares: a new head on screen starts the tree again,
   * a local copy ready at it reads the tree from there, and until then GitHub's API does. Two
   * revisions compared are read from the local copy, at the newer, with the files that changed
   * between them; the tree already listed at that commit stays. So it does when a stack's layer is
   * compared with another commit, which marks the files changed since then.
   */
  update(info: PullTabInfo, screen: OnScreen = this.#screen): void {
    if (this.#closed) return;
    this.#info = info;
    this.#screen = screen;
    const comparing = screen.kind === 'revisions' ? screen.comparing : undefined;
    let head: Oid;
    let compareFrom: Oid | undefined;
    try {
      if (comparing) head = comparing.new.head;
      else if (info.shown === undefined) return;
      else head = parseOid(info.shown);
      if (!comparing && info.compareFrom !== undefined) compareFrom = parseOid(info.compareFrom);
    } catch {
      return;
    }
    const before = this.#at;
    if (
      before?.head !== head ||
      before.comparing?.key !== comparing?.key ||
      before.compareFrom !== compareFrom
    ) {
      if (before) this.#stopRetries(before);
      // The same commit's files, listed from the local copy, stay, and so do GitHub's when only
      // what the layer is compared with changed.
      const kept =
        before?.head === head &&
        (before.from === 'local' ||
          (before.from !== undefined && before.comparing?.key === comparing?.key))
          ? before
          : undefined;
      this.#at = {
        head,
        comparing,
        compareFrom,
        uncompared: false,
        compared: undefined,
        files: kept?.files,
        listing: kept?.listing ?? { kind: 'loading' },
        from: kept?.from,
        changes: undefined,
        changesFrom: undefined,
        partial: false,
        problem: undefined,
        listedOmitted: kept?.listedOmitted ?? 0,
        started: new Set(),
        reading: 0,
        unsaid: false,
        meets: undefined,
        wantsGithub: false,
        failures: { local: 0, github: 0 },
        timers: new Set(),
      };
      this.#publish();
    }
    const at = this.#at;
    if (!at) return;
    if (comparing) {
      if (!at.started.has('local')) {
        at.started.add('local');
        void this.#read(at, this.#fromLocal(at, comparing.new.base));
      }
      return;
    }
    const { local } = info;
    if (local.kind === 'ready' && local.head === head) {
      // Until the copy has worked out where the head meets the commit it's compared with now, it
      // will soon: GitHub isn't asked meanwhile.
      const mergeBase = local.mergeBase === null ? undefined : parseOid(local.mergeBase);
      // Read again where it starts elsewhere than it did, as after a move to another base branch
      // since Lo saved it.
      const moved = at.started.has('local') && at.meets !== mergeBase;
      if (local.from?.commit === compareFrom && (moved || !at.started.has('local'))) {
        at.started.add('local');
        void this.#read(at, this.#fromLocal(at, mergeBase));
      }
    } else {
      at.wantsGithub = true;
    }
    this.#fromGithubIfWanted(at);
  }

  /** The entries of the folders at `paths`, of the tree at `head`. */
  folders(head: string, paths: readonly TreePath[]): Folder[] {
    const at = this.#at;
    if (at?.head !== head) {
      throw new IpcError('moved', 'The tree is of another commit now.');
    }
    return at.files?.folders(paths) ?? [];
  }

  /** Finds files by name in the tree on screen, the changed ones first. */
  async find(query: string): Promise<{ found: Found[]; total: number; at: string | null }> {
    const search = ++this.#search;
    const at = this.#at;
    if (!at) return { found: [], total: 0, at: null };
    const changes = at.changes ?? [];
    const changed = new Set(changes.map((file) => changeKey(file.path)));
    function* paths(): Iterable<Searched> {
      for (const file of changes) yield { path: file.path, changed: true };
      for (const file of at?.files?.files ?? []) {
        if (!changed.has(file.key)) yield { path: file.path, changed: false };
      }
    }
    const results = await find(query, paths(), () =>
      this.#closed || search !== this.#search
        ? new IpcError('superseded', 'A newer search took its place.')
        : undefined,
    );
    return { ...results, at: at.head };
  }

  close(): void {
    this.#closed = true;
    this.#search++;
    if (this.#at) this.#stopRetries(this.#at);
  }

  #stopRetries(at: At): void {
    for (const timer of at.timers) clearTimeout(timer);
    at.timers.clear();
  }

  /**
   * Reads from `read` again after a wait that grows with each failure in a row, while `at` is still
   * the commit on screen.
   */
  #retry(at: At, read: Read): void {
    at.failures[read] += 1;
    const wait = (this.#options.retryWait ?? retryWait)(at.failures[read]);
    const timer = setTimeout(() => {
      at.timers.delete(timer);
      if (!this.#current(at)) return;
      at.started.delete(read);
      const info = this.#info;
      if (info) this.update(info);
    }, wait);
    at.timers.add(timer);
  }

  /** Whether `at` is still the commit on screen. */
  #current(at: At): boolean {
    return !this.#closed && this.#at === at;
  }

  /** Lists the files at `at`'s commit from the local copy. Says whether that failed. */
  async #list(repo: Repo, at: At): Promise<boolean> {
    try {
      const listed = fromLocal(
        await repo.tree(at.head, { maxEntries: MAX_ENTRIES }),
        this.#options.listingBytes,
      );
      if (!this.#current(at)) return false;
      if (listed.tooLarge) {
        at.files = undefined;
        at.listing = { kind: 'changed', why: { kind: 'tooManyBytes' } };
      } else {
        at.files = new Files(listed.files, this.#options.wholeLimit);
        at.listing = at.files.listing();
        at.listedOmitted = listed.omitted;
      }
      at.from = 'local';
      at.problem = undefined;
      return false;
    } catch (error) {
      if (!this.#current(at)) return false;
      if (error instanceof GitError && error.detail.kind === 'tooLarge') {
        at.files = undefined;
        at.listing = { kind: 'changed', why: { kind: 'tooManyFiles', limit: MAX_ENTRIES } };
        at.from = 'local';
        return false;
      }
      this.#options.log(`listing the files at ${at.head}: ${describe(error)}`);
      at.problem = localProblem(error, 'files');
      return true;
    }
  }

  async #fromLocal(at: At, mergeBase: Oid | undefined): Promise<void> {
    at.meets = mergeBase;
    const current = () => this.#current(at) && at.meets === mergeBase;
    const opening = this.#options.reads.clone();
    if (!opening) return;
    let repo: Repo;
    try {
      repo = await opening;
    } catch (error) {
      this.#options.log(`opening the local copy: ${describe(error)}`);
      if (current()) this.#retry(at, 'local');
      return;
    }
    // The files, unless they're listed already, for another comparison at the same commit.
    let failed = at.from === 'local' ? false : await this.#list(repo, at);
    if (!current()) return;
    if (at.changes !== undefined) this.#publish();
    // What changed, from where the head branched off the base. With no history in common, the
    // copy can't say, and GitHub's list stands.
    if (mergeBase === undefined) {
      this.#fallBackToGithub(at);
      if (failed) this.#retry(at, 'local');
      return;
    }
    let entries: readonly ChangedEntry[] | undefined;
    try {
      // The commits' trees say it with nothing to download, unless a file may have been renamed.
      entries = await repo.changedEntries(mergeBase, at.head);
      if (!current()) return;
      const files = mayRename(entries)
        ? await this.#renamed(repo, at, mergeBase, entries, current)
        : entries;
      if (!current()) return;
      // The diff says the changes are too large to read here, and GitHub's list stands.
      if (files === undefined) {
        await this.#sayUnsure(repo, at, entries, current);
        if (!current()) return;
        this.#fallBackToGithub(at);
        if (failed) this.#retry(at, 'local');
        return;
      }
      // Between two revisions, what changed from one to the other.
      const compared = at.comparing ? await at.comparing.compared() : undefined;
      if (!current()) return;
      if (compared && 'refused' in compared) throw new TooLarge(compared.limit);
      const between = compared && filesOf(compared);
      const all = [...files, ...(between ?? [])];
      const had = await this.#generated(repo, at.head, all);
      if (!current()) return;
      this.#say(at, files, between, had);
      // What the copy lacks of `.gitattributes`, GitHub has, which may be slow to answer, or never
      // do: what changed shows without it meanwhile. The comparison the diff asks for brings it with
      // the files themselves, in one download.
      if (had.lacks && !repo.offline) {
        this.#publish();
        await compareWhole(repo, mergeBase, at.head).catch(() => undefined);
        const now = await this.#generated(repo, at.head, all, true);
        if (!current()) return;
        this.#say(at, files, between, now);
      }
    } catch (error) {
      if (!current()) return;
      this.#options.log(`finding what changed at ${at.head}: ${describe(error)}`);
      if (entries && !at.comparing) {
        await this.#sayUnsure(repo, at, entries, current);
        if (!current()) return;
      } else {
        at.problem =
          error instanceof TooLarge
            ? { what: 'changes', why: { kind: 'tooLarge', limit: error.limit } }
            : localProblem(error, 'changes');
      }
      this.#fallBackToGithub(at);
      failed = true;
    }
    if (failed) this.#retry(at, 'local');
    else at.failures.local = 0;
  }

  /**
   * What changed from `from` to `at`'s commit, with the files among `entries` that were renamed: it
   * reads what's in them, which the copy may have to download first. `entries` show meanwhile, once
   * that takes a while. Nothing where the changes are too large to read.
   */
  async #renamed(
    repo: Repo,
    at: At,
    from: Oid,
    entries: readonly ChangedEntry[],
    current: () => boolean,
  ): Promise<readonly ChangedFile[] | undefined> {
    const meanwhile = async () => {
      if (at.comparing || at.changes !== undefined) return;
      await this.#sayUnsure(repo, at, entries, () => current() && at.changes === undefined);
      if (current()) this.#publish();
    };
    const timer = setTimeout(() => void meanwhile(), this.#options.renamesWait ?? RENAMES_WAIT);
    at.timers.add(timer);
    try {
      const compared = await compareWhole(repo, from, at.head);
      return 'refused' in compared ? undefined : filesOf(compared);
    } finally {
      clearTimeout(timer);
      at.timers.delete(timer);
    }
  }

  /**
   * Has `at` say `files` changed, and `between` its two revisions while it compares two, each marked
   * generated as `attributes` say.
   */
  #say(
    at: At,
    files: readonly LocalFile[],
    between: readonly LocalFile[] | undefined,
    attributes: Attributes,
  ): void {
    const marked = (file: LocalFile) => localChange(file, attributes.of.get(file));
    const changes = files.map(marked);
    if (between) {
      const hits = between.map(marked);
      // A file that changed between the revisions shows, though the pull request as a whole
      // doesn't change it, as when the newer revision put it back.
      const listed = new Set(changes.map((change) => changeKey(change.path)));
      changes.push(...hits.filter((change) => !listed.has(changeKey(change.path))));
      at.compared = hits;
    }
    at.changes = changes;
    at.changesFrom = 'local';
    at.partial = false;
    if (at.problem?.what === 'changes') at.problem = undefined;
  }

  /**
   * Has `at` say `entries` changed until someone says which of them were renamed, unless GitHub has,
   * or by then it's no longer `current`.
   */
  async #sayUnsure(
    repo: Repo,
    at: At,
    entries: readonly ChangedEntry[],
    current: () => boolean,
  ): Promise<void> {
    if (at.changesFrom === 'github') return;
    const attributes = await this.#generated(repo, at.head, entries);
    if (!current()) return;
    this.#say(at, entries, undefined, attributes);
    at.changesFrom = undefined;
  }

  /**
   * Whether each of `files` is marked `linguist-generated` in `head`, by the `.gitattributes` files
   * that apply that the clone has, or with `download`, by all of them. Nothing for each when they
   * can't be read.
   */
  async #generated(
    repo: Repo,
    head: Oid,
    files: readonly LocalFile[],
    download = false,
  ): Promise<Attributes> {
    // `.gitattributes` is asked only about paths short enough to key a map by.
    const short = files.filter((file) => localPath(file).length <= PATH_LIMIT);
    if (short.length === 0) return NO_ATTRIBUTES;
    const paths = short.map(localPath);
    try {
      if (download) await repo.downloadAttributes(head, paths);
      const said = await repo.attribute(head, 'linguist-generated', paths);
      const each = said.map((attribute) => attribute && linguistBoolean(attribute));
      return {
        of: new Map(short.map((file, index) => [file, each[index]])),
        lacks: said.includes(undefined),
      };
    } catch (error) {
      this.#options.log(`reading .gitattributes at ${head}: ${describe(error)}`);
      return NO_ATTRIBUTES;
    }
  }

  /** Reads what changed from GitHub, when the local copy couldn't say, if it hasn't yet. */
  #fallBackToGithub(at: At): void {
    // GitHub has nothing to stand in for a comparison of revisions.
    if (at.changesFrom !== undefined || at.comparing) return;
    at.wantsGithub = true;
    this.#fromGithubIfWanted(at);
  }

  /**
   * Whether GitHub's list of the files at `at` is wanted: not once the local copy has the commit,
   * which lists it in a moment where GitHub's list of a large repository takes megabytes.
   */
  #wantsTree(at: At): boolean {
    const local = this.#info?.local;
    return at.from === undefined && !(local?.kind === 'ready' && local.head === at.head);
  }

  /**
   * Reads from GitHub what's still wanted of `at`, unless it's under way: once the tab knows who
   * it acts as, and only of the head GitHub gave, never one Lo saved, which it may replace, nor
   * while where its changes start is yet to be chosen anew.
   */
  #fromGithubIfWanted(at: At): void {
    const info = this.#info;
    if (!info || !at.wantsGithub || at.started.has('github')) return;
    if (info.acting === undefined || info.provisional || info.start?.kind === 'again') return;
    at.started.add('github');
    void this.#read(at, this.#fromGithub(at, info.acting));
  }

  /** Sends the tree as `read`, of `at`, ends, with what it found. */
  async #read(at: At, read: Promise<void>): Promise<void> {
    at.reading += 1;
    await read;
    at.reading -= 1;
    if (!this.#current(at)) return;
    if (at.reading === 0 && at.changes === undefined) at.unsaid = true;
    this.#publish();
  }

  async #fromGithub(at: At, acting: Acting): Promise<void> {
    const info = this.#info;
    if (!info) return;
    const { reads } = this.#options;
    const repository = new RepoRef(info.repository.owner, info.repository.name);
    const pull = PullRef.of(repository, info.number);
    const [tree, files] = await Promise.allSettled([
      // Asked again once the request's turn comes, since the local copy may be ready by then.
      this.#wantsTree(at)
        ? reads.github(acting, (client) =>
            this.#current(at) && this.#wantsTree(at)
              ? repoTree(client, repository, at.head)
              : Promise.resolve(undefined),
          )
        : undefined,
      at.changesFrom === undefined ? this.#changedOnGithub(at, acting, pull) : undefined,
    ]);
    if (!this.#current(at)) return;
    let failed = false;
    // The local copy's say wins.
    if (at.from === undefined) {
      if (tree.status === 'fulfilled' && tree.value) {
        if (tree.value.truncated) {
          at.listing = { kind: 'changed', why: { kind: 'truncated' } };
        } else {
          const listed = fromGithub(tree.value.items, this.#options.listingBytes);
          if (listed.tooLarge) {
            at.listing = { kind: 'changed', why: { kind: 'tooManyBytes' } };
          } else {
            at.files = new Files(listed.files, this.#options.wholeLimit);
            at.listing = at.files.listing();
            at.listedOmitted = listed.omitted;
          }
        }
        at.from = 'github';
      } else if (tree.status === 'rejected') {
        this.#options.log(`reading the files from GitHub: ${describe(tree.reason)}`);
        const { cause, details } = githubProblem(tree.reason, acting, repository.owner);
        at.listing = { kind: 'changed', why: { kind: 'failed', cause, details } };
        failed = true;
      }
    }
    if (at.changesFrom === undefined) {
      if (files.status === 'fulfilled' && files.value) {
        const listed = files.value;
        // GitHub lists the files of its newest head, which can be past the one on screen.
        if (listed.head === undefined || listed.head === at.head) {
          at.changes = listed.files.map(githubChanged);
          at.changesFrom = 'github';
          at.partial = listed.partial;
          // GitHub's own failure, or a sign-out, is over once GitHub lists them.
          if (at.problem?.why.kind === 'github') {
            at.problem = undefined;
          }
        }
      } else if (files.status === 'rejected') {
        this.#options.log(`reading the changed files from GitHub: ${describe(files.reason)}`);
        const { cause, details } = githubProblem(files.reason, acting, repository.owner);
        // The local copy may have said it, but for which files were renamed.
        if (at.changes === undefined) {
          at.problem ??= { what: 'changes', why: { kind: 'github', cause }, details };
        }
        failed = true;
      }
    }
    if (failed) this.#retry(at, 'github');
    else at.failures.github = 0;
  }

  /**
   * The files `at`'s pull request changes, as GitHub lists them: for a stack's layer compared with
   * another commit, those GitHub's comparison with it lists, or the pull request's own once GitHub
   * couldn't compare them, as when it no longer has the commit, as the local copy does then.
   * Once `at` is no longer the tree on screen when a request's turn comes: nothing for the
   * comparison, and for the pull request's files a rejection with `FilesUnwanted`, as their read
   * stops, unless someone else still wants them.
   */
  async #changedOnGithub(
    at: At,
    acting: Acting,
    pull: PullRef,
  ): Promise<
    { files: readonly PullFile[]; head: string | undefined; partial: boolean } | undefined
  > {
    const { reads } = this.#options;
    const { compareFrom } = at;
    if (compareFrom !== undefined && !at.uncompared) {
      try {
        const compared = await reads.github(acting, (client) =>
          this.#current(at)
            ? readComparison(client, pull.repo, compareFrom, at.head, undefined)
            : Promise.resolve(undefined),
        );
        return compared && { files: compared.files, head: at.head, partial: compared.capped };
      } catch (error) {
        this.#options.log(
          `GitHub couldn't compare ${compareFrom} with the head: ${describe(error)}`,
        );
        at.uncompared = true;
      }
    }
    if (!this.#current(at)) return undefined;
    const limits = {
      maxPages: MAX_PAGES,
      // Without an account, GitHub allows 60 requests an hour, and nothing else polls.
      keepRequests: acting.kind === 'anonymous' ? KEEP_ANONYMOUS : KEEP_REQUESTS,
    };
    const listed = await reads.pullFiles(acting, pull, at.head, limits, () => this.#current(at));
    return {
      files: listed.files,
      head: listed.head,
      partial: listed.cutShort !== undefined || listed.files.length >= MAX_FILES,
    };
  }

  #publish(): void {
    if (this.#closed) return;
    this.#options.publish(this.state());
  }
}

/**
 * How many files the tree leaves out, since their paths are too long to key a map by: the
 * listing's, but those the pull request changes, which it shows all the same.
 */
function omittedOf(at: At): number {
  if (at.files === undefined) return 0;
  return Math.max(0, at.listedOmitted - longAtHead(at.changes ?? []));
}
