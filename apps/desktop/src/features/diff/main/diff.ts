// A pull request's tab's diff in main: each changed file's versions at the head on screen, and
// their texts on request. Both come from the local copy once it's ready at that head, and from
// GitHub's list of the pull request's files, with their patches, until then; what the copy says
// replaces what GitHub said, and a new head on screen starts again. A stack's layer compared with
// the layer below it reads GitHub's comparison with that layer instead of the pull request's files,
// and starts again when it's compared with another. A file a push changed since the
// reader marked it viewed shows, from the local copy, only what changed since, as the revisions
// feature says. Files are named by their place in the list, never by their paths, which can be long
// enough to slow any map keyed by them. A whole file, for the whole-file view, comes from the local
// copy alone: any file of the head on screen, or the base's version of one the comparison changes.
// Nothing here calls Electron.

import {
  changedPath,
  GitError,
  linguistBoolean,
  type ChangedFile,
  type Oid,
  parseOid,
  type Repo,
} from '@lo/git';
import {
  type GithubClient,
  GithubError,
  MAX_FILES,
  MAX_PAGES,
  type PullFile,
  type PullFiles,
  PullRef,
  readComparison,
  type ReadFiles,
  RepoRef,
  sameLogin,
} from '@lo/github';
import { LARGE_FILE_BYTES, MAX_SHOWN_BYTES, tooLargeToShow, type TooLarge } from '@lo/review';

import { IpcError } from '../../../ipc/contract.ts';
import type { Comparing, OnScreen, Since } from '../../revisions/service.ts';
import type { Acting } from '../../tab/contract.ts';
import type { PullTabInfo } from '../../tab/service.ts';
import type { TreePath } from '../../tree/contract.ts';
import type {
  DiffProblem,
  DiffState,
  FileText,
  FileVersions,
  Listed,
  Source,
  Version,
  WholeText,
} from '../contract.ts';
import {
  conflictedVersions,
  githubVersions,
  localVersions,
  treePathOf,
  unchangedSince,
} from './versions.ts';

/** Requests GitHub's API keeps for the poller: the diff reads no page of files past them. */
export const KEEP_REQUESTS = 100;

/** The same, without an account. */
export const KEEP_ANONYMOUS = 10;

/**
 * How long after GitHub listed the files of a newer head the diff asks for its own head's again, if
 * the tab still has that as the newest, which its reads say sooner while it's on screen. Twice as
 * long each time after.
 */
export const HEAD_WAIT = 5000;

/** The most bytes one `texts` reads, both sides of every file it's asked for together. */
export const TEXTS_BYTES = 2 * MAX_SHOWN_BYTES + 16 * 1024 * 1024;

/** What a tab's diff reads with. */
export interface DiffReads {
  /** The tab's local copy's clone, once it's opened. */
  clone(): Promise<Repo> | undefined;
  /** Runs `request` with GitHub's client for `acting`, in its turn. */
  github<T>(acting: Acting, request: (client: GithubClient) => Promise<T>): Promise<T>;
  /**
   * The pull request's files at `head` as GitHub lists them, read as `acting`, within `limits`:
   * read once for the diff and the tree, and only while one of them still `wanted` them when a request's
   * turn comes.
   */
  pullFiles(
    acting: Acting,
    pull: PullRef,
    head: string,
    limits: ReadFiles,
    wanted: () => boolean,
  ): Promise<PullFiles>;
  /**
   * Asks for the first page of the pull request's files as `login`, before the head it's at is
   * known, for {@link DiffReads.pullFiles} to begin with: only while it's `wanted` as its turn comes.
   * With `again`, for every page GitHub has given Lo before, which is free where none has changed.
   */
  beginPullFiles(
    login: string,
    pull: PullRef,
    limits: ReadFiles,
    wanted: () => boolean,
    again: boolean,
  ): Promise<void>;
}

export interface DiffTabOptions {
  readonly id: string;
  readonly reads: DiffReads;
  /** Sends the diff to the window, each time it changes. */
  readonly publish: (state: DiffState) => void;
  /** Says the window drew the diff at a head. */
  readonly drawn: (head: string) => void;
  readonly log: (line: string) => void;
}

/**
 * What's known of the comparison on screen: of the whole pull request at the head on screen, or of
 * two revisions.
 */
interface At {
  readonly head: Oid;
  /** The two revisions compared, when it isn't the whole pull request. */
  readonly comparing: Comparing | undefined;
  /** The commit the whole pull request is compared with, for a stack's layer. */
  readonly compareFrom: Oid | undefined;
  from: Source | undefined;
  /**
   * The commit the files' changes start from, once the local copy has worked them out: where the
   * head meets what it's compared with. GitHub doesn't say, so none while the files are GitHub's.
   */
  start: Oid | undefined;
  /** Where the local copy said the head meets what it's compared with, as it was asked. */
  meets: Oid | undefined;
  files: FileVersions[] | undefined;
  /** GitHub's patches, by the files' places, while the files are GitHub's. */
  patches: (string | undefined)[];
  partial: boolean;
  /**
   * Whether GitHub couldn't compare the head with `compareFrom`, so its files are the pull
   * request's own.
   */
  uncompared: boolean;
  problem: DiffProblem | undefined;
  /** What's been started for it, so nothing starts twice. */
  readonly started: Set<Source>;
  /** The local copy's files as the comparison lists them, before any shows from where it left off. */
  listed: FileVersions[] | undefined;
  /** The files to show from where they left off, as the revisions feature last said. */
  wanted: Since | undefined;
  /** The key of those `files` show from where they left off. */
  since: string | undefined;
  /** Counts the times the files are worked out from {@link At.listed}, so a late one is dropped. */
  narrowing: number;
  /** How long it waits before it asks GitHub again, once that listed a newer head's files. */
  headWait: number;
}

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

const NOT_DOWNLOADED = 'It couldn’t be downloaded.';

/** A file's version the local copy lacks. */
class LackedBlob extends Error {}

/** A side of a file too large to show, with the limit it's over, which the window words. */
class TooLargeSide extends Error {
  readonly why: TooLarge;

  constructor(why: TooLarge) {
    super('It’s too large to show.');
    this.why = why;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Why a file GitHub's diff leaves out has no text from it, said as the cause. */
const GITHUB_LEAVES_OUT = 'GitHub’s diff doesn’t show this file.';

/** How far into a file git looks for a NUL byte, which says it isn't text. */
const BINARY_PROBE = 8000;

/** Whether `bytes` look binary to git: a NUL among their first few thousand. */
export function looksBinary(bytes: Uint8Array): boolean {
  return bytes.subarray(0, BINARY_PROBE).includes(0);
}

/** The bytes git stores `path` as: its bytes in hex when it isn't UTF-8, else its text's. */
export function pathBytesOf(path: TreePath): Buffer {
  return path.hex === undefined ? Buffer.from(path.text, 'utf8') : Buffer.from(path.hex, 'hex');
}

/** Whether two paths are one, byte for byte. A digest says nothing: the bytes do. */
function samePath(a: TreePath, b: TreePath): boolean {
  if (a.hex !== undefined || b.hex !== undefined) return a.hex === b.hex;
  return a.text === b.text;
}

/** The path a changed file had in the base, if it was there. */
function basePath(file: FileVersions): TreePath | undefined {
  if (file.change === 'added') return undefined;
  return file.previous ?? file.path;
}

/** Whether `error` is a download that brought more than it was allowed. */
function downloadTooLarge(error: unknown): boolean {
  return (
    error instanceof GitError &&
    error.detail.kind === 'fetch' &&
    error.detail.failure === 'tooLarge'
  );
}

/** Whether `at`'s files are as `listed` names them, which their places are of. */
function isListed(at: At, listed: Listed): boolean {
  return (
    at.head === listed.at &&
    (at.comparing?.key ?? null) === listed.comparison &&
    (at.compareFrom ?? null) === listed.compareFrom &&
    (at.start ?? null) === listed.start &&
    (at.since ?? null) === listed.since &&
    at.from === listed.from
  );
}

/** Whether `a` and `b` are the same account, or both nobody. */
function sameActing(a: Acting, b: Acting): boolean {
  if (a.kind !== 'account' || b.kind !== 'account') return a.kind === b.kind;
  return sameLogin(a.login, b.login);
}

export class DiffTab {
  readonly id: string;
  readonly #options: DiffTabOptions;
  #info: PullTabInfo | undefined;
  #at: At | undefined;
  /**
   * What the window drew last, which it goes on showing until it draws what's next: as while a
   * comment is being written there, for as long as that takes. It still asks for its files' texts.
   */
  #drawn: At | undefined;
  /** What the diff waits for before anything is drawn, if anything. */
  #waiting: string | undefined;
  /** Whether its files were asked for before the head was known ({@link DiffTab.begin}). */
  #begun = false;
  #closed = false;

  constructor(options: DiffTabOptions) {
    this.#options = options;
    this.id = options.id;
  }

  /** The diff as the window gets it. */
  state(): DiffState {
    const at = this.#at;
    return {
      id: this.id,
      at: at?.head ?? null,
      comparison: at?.comparing?.key ?? null,
      compareFrom: at?.compareFrom ?? null,
      since: at?.since ?? null,
      waiting: this.#waiting ?? null,
      from: at?.from ?? null,
      start: at?.start ?? null,
      files: at?.files ?? null,
      partial: at?.partial ?? false,
      uncompared: at?.uncompared ?? false,
      problem: at?.problem ?? null,
    };
  }

  /**
   * Follows the tab as it is now, and what it compares: a new head on screen, another comparison
   * of revisions, or another commit a stack's layer is compared with, starts the diff again. The
   * whole pull request at the head on screen is read from the local copy once it's ready at that
   * head, compared with that commit, and from GitHub's API until then, once GitHub has said the
   * head is its own and where it starts is known. Two revisions are compared in the local copy; until the revisions feature has
   * both, if it says to wait, nothing is drawn.
   */
  update(info: PullTabInfo, screen: OnScreen = { kind: 'head' }): void {
    if (this.#closed) return;
    const was = this.#info?.acting;
    this.#info = info;
    // What the account before read goes with it.
    if (was && !(info.acting && sameActing(was, info.acting))) this.#drawn = undefined;
    if (screen.kind === 'waiting') {
      if (this.#at !== undefined || this.#waiting !== screen.why) {
        this.#at = undefined;
        this.#waiting = screen.why;
        this.#publish();
      }
      return;
    }
    const waited = this.#waiting !== undefined;
    this.#waiting = undefined;
    if (screen.kind === 'revisions') {
      const { comparing } = screen;
      if (this.#at?.comparing?.key !== comparing.key) {
        const at = this.#newAt(comparing.new.head, comparing, undefined);
        at.wanted = screen.since;
        at.started.add('local');
        void this.#fromComparing(at, comparing);
      } else {
        if (waited) this.#publish();
        this.#want(this.#at, screen.since);
      }
      return;
    }
    const { shown } = info;
    if (shown === undefined) {
      if (waited) this.#publish();
      return;
    }
    let head: Oid;
    let compareFrom: Oid | undefined;
    try {
      head = parseOid(shown);
      compareFrom = info.compareFrom === undefined ? undefined : parseOid(info.compareFrom);
    } catch {
      return;
    }
    const before = this.#at;
    if (
      before?.head !== head ||
      before.comparing !== undefined ||
      before.compareFrom !== compareFrom
    ) {
      this.#newAt(head, undefined, compareFrom);
    } else if (waited) this.#publish();
    const at = this.#at;
    if (!at) return;
    this.#want(at, screen.since);
    const { local } = info;
    const copied = local.kind === 'ready' && local.head === head;
    if (copied) {
      // Until the copy has worked out where the head meets the commit it's compared with now, it
      // will soon: GitHub isn't asked meanwhile.
      if (local.from?.commit === compareFrom) {
        const mergeBase = local.mergeBase === null ? undefined : parseOid(local.mergeBase);
        if (!at.started.has('local')) {
          at.started.add('local');
          void this.#fromLocal(at, mergeBase);
        } else if (at.meets !== mergeBase) {
          // It starts elsewhere than it did, as after a move to another base branch since Lo saved it.
          const moved = this.#newAt(head, undefined, compareFrom);
          moved.wanted = screen.since;
          moved.started.add('local');
          void this.#fromLocal(moved, mergeBase);
        }
      }
    } else if (
      info.acting !== undefined &&
      !info.provisional &&
      info.start?.kind !== 'again' &&
      !at.started.has('github')
    ) {
      at.started.add('github');
      void this.#fromGithub(at, info.acting);
    }
  }

  /**
   * The reader waits on the diff. The first time Lo opens its pull request, GitHub is asked for the
   * first page of its files while the tab asks for the pull request itself, which says the head,
   * rather than after that. Without an account they're asked for as usual, since a push in between
   * has that page read twice, and GitHub allows few requests.
   */
  begin(): void {
    const info = this.#info;
    if (this.#begun || !info?.fresh || info.compareFrom !== undefined) return;
    if (info.acting?.kind !== 'account') return;
    this.#begun = true;
    this.#askAhead(info, info.acting.login, false);
  }

  /**
   * The reader asks to read the tab again, with the diff on screen. Its files are asked for while the
   * tab asks whether there's been a push, so one shows as soon as Lo knows of it: where the diff is
   * the whole pull request's, and Lo knows of no push yet, whose files it would ask for already.
   */
  beginAgain(): void {
    const info = this.#info;
    const at = this.#at;
    if (!info || !at || at.comparing || at.compareFrom !== undefined) return;
    if (info.latest !== at.head || info.acting?.kind !== 'account') return;
    this.#askAhead(info, info.acting.login, true);
  }

  /**
   * Asks for the files as `login` before the head they're wanted at is known, `again` where Lo has read
   * them before: until it is, and never as an account the tab has left since.
   */
  #askAhead(info: PullTabInfo, login: string, again: boolean): void {
    const at = this.#at;
    const wanted = () => {
      const acting = this.#info?.acting;
      const same = acting?.kind === 'account' && acting.login === login;
      return same && !this.#closed && this.#at === at;
    };
    const pull = PullRef.of(repositoryOf(info), info.number);
    this.#options.reads
      .beginPullFiles(login, pull, limitsAs({ kind: 'account', login }), wanted, again)
      .catch((error: unknown) =>
        this.#options.log(`asking GitHub for the changed files: ${describe(error)}`),
      );
  }

  /**
   * Starts the diff again at `head`, of `comparing`, if it's two revisions, or else compared with
   * `compareFrom`, if it's a stack's layer's start.
   */
  #newAt(head: Oid, comparing: Comparing | undefined, compareFrom: Oid | undefined): At {
    const at: At = {
      head,
      comparing,
      compareFrom,
      from: undefined,
      start: undefined,
      meets: undefined,
      files: undefined,
      patches: [],
      partial: false,
      uncompared: false,
      problem: undefined,
      started: new Set(),
      listed: undefined,
      wanted: undefined,
      since: undefined,
      narrowing: 0,
      headWait: HEAD_WAIT,
    };
    this.#at = at;
    this.#publish();
    return at;
  }

  /**
   * The revisions feature says which files show from where they left off: once the local copy's
   * files are in, they're worked out again, unless that's what they show already.
   */
  #want(at: At, since: Since | undefined): void {
    at.wanted = since;
    if (at.from === 'local' && at.listed && at.since !== since?.key) void this.#narrowAgain(at);
  }

  /** Works the files out again from the local copy's list, with the files shown from where they left off. */
  async #narrowAgain(at: At): Promise<void> {
    const listed = at.listed;
    if (!listed) return;
    const run = ++at.narrowing;
    const narrowed = await this.#narrowed(at, listed);
    if (!this.#current(at) || at.narrowing !== run) return;
    at.files = narrowed.files;
    at.since = narrowed.key;
    this.#publish();
    if (at.wanted?.key !== at.since) void this.#narrowAgain(at);
  }

  /**
   * `listed`, the local copy's files, with those the revisions feature wants shown from where they
   * left off, `at.wanted`, shown from there: each from its group's comparison, of the revision it
   * shows from with the newer side, or as unchanged since when that lists nothing of it. Only a
   * replay that kept the author's own change apart narrows a file: after one that conflicted or
   * was retargeted, a narrowed diff would show the base's changes as the author's, so the file shows
   * its whole change. The list keeps its files and their order.
   */
  async #narrowed(
    at: At,
    listed: FileVersions[],
  ): Promise<{ files: FileVersions[]; key: string | undefined }> {
    const since = at.wanted;
    if (!since) return { files: listed, key: undefined };
    const wanted = new Map<
      string,
      { label: string; why: 'viewed' | 'review'; change?: ChangedFile }
    >();
    for (const group of since.groups) {
      let compared: Awaited<ReturnType<Comparing['compared']>>;
      try {
        compared = await group.comparing.compared();
      } catch (error) {
        this.#options.log(`comparing ${group.label} with the head: ${describe(error)}`);
        continue;
      }
      if ('refused' in compared) continue;
      const { kind } = compared.replay;
      if (kind !== 'sameBase' && kind !== 'clean') continue;
      const paths = new Set(group.paths);
      const shown = { label: group.label, why: group.why };
      for (const path of paths) wanted.set(path, shown);
      for (const file of compared.files) {
        if (!file.change) continue;
        const path = shortText(file.change);
        if (path !== undefined && paths.has(path))
          wanted.set(path, { ...shown, change: file.change });
      }
    }
    const files = listed.map((versions) => {
      const { path } = versions;
      const narrowed =
        path.hex === undefined && path.digest === undefined ? wanted.get(path.text) : undefined;
      if (!narrowed) return versions;
      const from = { label: narrowed.label, why: narrowed.why };
      if (!narrowed.change) return unchangedSince(versions, from);
      const generated =
        versions.generated === 'attribute' ? true : versions.generated === null ? false : undefined;
      return { ...localVersions(narrowed.change, generated, versions.conflicted), since: from };
    });
    return { files, key: since.key };
  }

  /** The window drew the diff at `head`, compared with `compareFrom`. */
  drawn(head: string, compareFrom: string | null): void {
    const at = this.#at;
    if (this.#closed || at?.head !== head || (at.compareFrom ?? null) !== compareFrom) return;
    this.#drawn = at;
    this.#options.drawn(head);
  }

  /**
   * The texts of the files at places `files` of the diff, while its files are still `listed`, or of
   * the one the window still shows, until it has drawn the next.
   */
  async texts(listed: Listed, files: readonly number[]): Promise<FileText[]> {
    const { from } = listed;
    const at = [this.#at, this.#drawn].find((each) => each && isListed(each, listed));
    const list = at?.files;
    if (!at || !list) {
      throw new IpcError('moved', 'This revision is out of date.');
    }
    const asked = files.map((place) => {
      const file = list[place];
      if (!file) throw new IpcError('invalid', `The diff has no file at place ${place}.`);
      return { place, file };
    });
    if (from === 'github') {
      return asked.map(({ place }): FileText => {
        const patch = at.patches[place];
        return patch === undefined
          ? { kind: 'missing', why: GITHUB_LEAVES_OUT, reason: GITHUB_LEAVES_OUT }
          : { kind: 'patch', patch };
      });
    }
    const bytes = asked.reduce(
      (sum, { file }) => sum + (file.old?.size ?? 0) + (file.new?.size ?? 0),
      0,
    );
    if (bytes > TEXTS_BYTES) throw new IpcError('tooLarge', 'It’s too large to read at once.');
    const opening = this.#options.reads.clone();
    if (!opening) throw new IpcError('unavailable', 'The local copy isn’t open.');
    const repo = await opening;
    const blobs = asked.flatMap(({ file }) =>
      [file.old?.blob, file.new?.blob].filter((blob) => blob !== undefined),
    );
    /** Why those it lacks couldn't be downloaded, as when a force-push has GitHub drop them. */
    let undownloaded: string | undefined;
    try {
      // What the comparison downloaded is there already; anything since removed comes again.
      if (!repo.offline) await repo.download(blobs.map((blob) => parseOid(blob)));
    } catch (error) {
      undownloaded = describe(error);
      this.#options.log(`downloading the files to show: ${undownloaded}`);
    }
    const texts: FileText[] = [];
    for (const { file } of asked) {
      try {
        texts.push({
          kind: 'texts',
          old: await this.#read(repo, file.old?.blob),
          new: await this.#read(repo, file.new?.blob),
        });
      } catch (error) {
        if (error instanceof TooLargeSide) {
          texts.push({ kind: 'missing', why: error.message, tooLarge: error.why });
        } else if (error instanceof LackedBlob && undownloaded !== undefined) {
          texts.push({ kind: 'missing', why: undownloaded, reason: NOT_DOWNLOADED });
        } else {
          texts.push({ kind: 'missing', why: describe(error) });
        }
      }
    }
    return texts;
  }

  /**
   * A whole file from the local copy, at the head on screen, `head`: the head's version of the file
   * at `path`, or for `old`, the base's version of a file the comparison changes, by its path in
   * the base. Only those are read, and only once the local copy has the head. A file larger than
   * Lo loads at once is read only when `large` asks for it anyway.
   */
  async whole(head: string, version: Version, path: TreePath, large: boolean): Promise<WholeText> {
    const at = this.#at;
    if (!at || at.head !== head) throw new IpcError('moved', 'This revision is out of date.');
    const local = this.#info?.local;
    const { comparing } = at;
    // Two revisions compared are in the local copy already; the whole pull request waits for it,
    // compared with what the diff is.
    if (
      !comparing &&
      (local?.kind !== 'ready' || local.head !== at.head || local.from?.commit !== at.compareFrom)
    ) {
      return { kind: 'waiting' };
    }
    let rev: Oid;
    if (version === 'new') {
      rev = at.head;
    } else {
      // Until the local copy has listed the files, it's still working out what they start from.
      const starts = local?.kind === 'ready' && local.mergeBase !== null;
      if (!comparing && starts && at.start === undefined && !at.problem) return { kind: 'waiting' };
      // The base's files only as the comparison names them: a file it changes, where it was.
      const known = at.files?.some((file) => {
        const was = basePath(file);
        return was !== undefined && samePath(was, path);
      });
      if (!known) return { kind: 'refused', why: 'unchanged' };
      if (comparing) {
        // The older side as compared: its head, or its changes replayed onto the newer base.
        const compared = await comparing.compared();
        if ('refused' in compared) {
          return { kind: 'refused', why: 'compared', limit: compared.limit };
        }
        rev = compared.old;
      } else if (local?.kind !== 'ready' || local.mergeBase === null) {
        return { kind: 'refused', why: 'unrelated' };
      } else {
        rev = at.start ?? parseOid(local.mergeBase);
      }
    }
    const opening = this.#options.reads.clone();
    if (!opening) return { kind: 'waiting' };
    const repo = await opening;
    const bytes = pathBytesOf(path);
    const missing: WholeText = {
      kind: 'refused',
      why: version === 'new' ? 'missing' : 'notInBase',
    };
    // Nothing at the path, or a folder, is `missing`; the local copy failing to say is a failure,
    // which the view can try again, with no reason, as its cause isn't known.
    const find = async () => {
      try {
        const [found] = await repo.fileVersions(rev, [bytes]);
        return found === 'folder' ? undefined : found;
      } catch (error) {
        this.#options.log(`finding a file to show whole: ${describe(error)}`);
        throw new IpcError('unavailable', '');
      }
    };
    const found = await find();
    if (found === undefined) return missing;
    if (found.mode === 'submodule') {
      return { kind: 'refused', why: 'submodule' };
    }
    let { size } = found;
    if (size === undefined && !repo.offline) {
      try {
        await repo.download([found.oid], 'the file to show', { maxBytes: MAX_SHOWN_BYTES });
      } catch (error) {
        if (downloadTooLarge(error)) {
          return { kind: 'tooLarge', why: { kind: 'size', size: null } };
        }
        this.#options.log(`downloading a file to show whole: ${describe(error)}`);
        throw new IpcError('unavailable', NOT_DOWNLOADED);
      }
      size = (await find())?.size;
    }
    if (size === undefined) {
      throw new IpcError('unavailable', 'The local copy doesn’t have it.');
    }
    const tooLarge = tooLargeToShow(size, []);
    if (tooLarge !== undefined) return { kind: 'tooLarge', why: tooLarge };
    if (size > LARGE_FILE_BYTES && !large) return { kind: 'large', size };
    const contents = await repo.readBlob(found.oid, { maxBytes: MAX_SHOWN_BYTES });
    if (contents === undefined) {
      throw new IpcError('unavailable', 'The local copy doesn’t have it.');
    }
    if (looksBinary(contents)) return { kind: 'binary', size: contents.length };
    // A minified bundle on one line is as slow to lay out as it is large.
    const long = tooLargeToShow(contents.length, [contents]);
    if (long !== undefined) return { kind: 'tooLarge', why: long };
    return { kind: 'text', text: decoder.decode(contents) };
  }

  close(): void {
    this.#closed = true;
    this.#drawn = undefined;
  }

  /** A blob's text, or `null` for no blob. */
  async #read(repo: Repo, blob: string | undefined): Promise<string | null> {
    if (blob === undefined) return null;
    const bytes = await repo.readBlob(parseOid(blob), { maxBytes: MAX_SHOWN_BYTES });
    if (bytes === undefined) throw new LackedBlob('The local copy doesn’t have it.');
    // A minified bundle on one line is as slow to lay out as it is large.
    const tooLarge = tooLargeToShow(bytes.length, [bytes]);
    if (tooLarge !== undefined) throw new TooLargeSide(tooLarge);
    return decoder.decode(bytes);
  }

  /** Whether `at` is still the comparison on screen. */
  #current(at: At): boolean {
    return !this.#closed && this.#at === at;
  }

  async #fromLocal(at: At, mergeBase: Oid | undefined): Promise<void> {
    at.meets = mergeBase;
    const opening = this.#options.reads.clone();
    if (!opening) return;
    // With no history in common, the copy can't say what the pull request changes.
    if (mergeBase === undefined) {
      this.#fallBackToGithub(at);
      return;
    }
    try {
      const repo = await opening;
      const compared = await repo.compareRevisions(
        { base: mergeBase, head: mergeBase },
        { base: mergeBase, head: at.head },
      );
      if (!this.#current(at)) return;
      if ('refused' in compared) {
        at.problem = { kind: 'tooLarge', limit: compared.limit, fellBack: true };
        this.#publish();
        this.#fallBackToGithub(at);
        return;
      }
      const files = compared.files.flatMap((file) => (file.change ? [file.change] : []));
      const generated = await this.#generated(repo, at.head, files);
      if (!this.#current(at)) return;
      const listed = files.map((file, index) => localVersions(file, generated[index]));
      const run = ++at.narrowing;
      const narrowed = await this.#narrowed(at, listed);
      if (!this.#current(at) || at.narrowing !== run) return;
      at.listed = listed;
      at.files = narrowed.files;
      at.since = narrowed.key;
      at.from = 'local';
      at.start = mergeBase;
      at.patches = [];
      at.partial = false;
      at.problem = undefined;
    } catch (error) {
      if (!this.#current(at)) return;
      this.#options.log(`finding what changed at ${at.head}: ${describe(error)}`);
      at.problem = { kind: 'local' };
      this.#fallBackToGithub(at);
    }
    this.#publish();
    this.#caughtUp(at);
  }

  /** What the revisions feature said while the files were worked out, if it changed, is shown too. */
  #caughtUp(at: At): void {
    if (this.#current(at) && at.from === 'local' && at.listed && at.wanted?.key !== at.since) {
      void this.#narrowAgain(at);
    }
  }

  /**
   * Two revisions' diff, from the comparison the revisions feature made in the local copy: across a
   * rebase when the base moved, each file the replay conflicted on marked. GitHub has nothing to
   * stand in for it, so a comparison that can't be made says why, and shows nothing.
   */
  async #fromComparing(at: At, comparing: Comparing): Promise<void> {
    const opening = this.#options.reads.clone();
    try {
      if (!opening) throw new Error('The local copy isn’t open.');
      const repo = await opening;
      const compared = await comparing.compared();
      if (!this.#current(at)) return;
      if ('refused' in compared) {
        at.problem = { kind: 'tooLarge', limit: compared.limit, fellBack: false };
        this.#publish();
        return;
      }
      const changed = compared.files.flatMap((file) => (file.change ? [file.change] : []));
      const generated = await this.#generated(repo, at.head, changed);
      if (!this.#current(at)) return;
      let next = 0;
      const listed = compared.files.map((file) => {
        const conflicted = file.resolution !== undefined;
        // A file the replay conflicted on, which the author left as it was on one side, is listed
        // all the same: they resolved a conflict in it.
        if (!file.change) return conflictedVersions(file.path);
        return localVersions(file.change, generated[next++], conflicted);
      });
      const run = ++at.narrowing;
      const narrowed = await this.#narrowed(at, listed);
      if (!this.#current(at) || at.narrowing !== run) return;
      at.listed = listed;
      at.files = narrowed.files;
      at.since = narrowed.key;
      at.from = 'local';
      at.problem = undefined;
    } catch (error) {
      if (!this.#current(at)) return;
      this.#options.log(`comparing the revisions: ${describe(error)}`);
      at.problem = { kind: 'compare' };
    }
    this.#publish();
    this.#caughtUp(at);
  }

  /**
   * What each of `files`' `linguist-generated` attribute is in `head`, from the `.gitattributes`
   * files that apply, downloaded first. Nothing for each when they can't be read.
   */
  async #generated(
    repo: Repo,
    head: Oid,
    files: readonly ChangedFile[],
  ): Promise<(boolean | undefined)[]> {
    const paths = files.map(changedPath);
    const none = paths.map(() => undefined);
    if (paths.length === 0) return none;
    try {
      const attributes = await repo.attribute(head, 'linguist-generated', paths, {
        download: !repo.offline,
      });
      return attributes.map((attribute) =>
        attribute === undefined ? undefined : linguistBoolean(attribute),
      );
    } catch (error) {
      this.#options.log(`reading .gitattributes at ${head}: ${describe(error)}`);
      return none;
    }
  }

  /** Reads the files from GitHub, when the local copy couldn't say, if it hasn't yet. */
  #fallBackToGithub(at: At): void {
    const acting = this.#info?.acting;
    if (acting === undefined || at.from !== undefined || at.started.has('github')) return;
    at.started.add('github');
    void this.#fromGithub(at, acting);
  }

  async #fromGithub(at: At, acting: Acting): Promise<void> {
    const info = this.#info;
    if (!info) return;
    const repository = repositoryOf(info);
    const pull = PullRef.of(repository, info.number);
    try {
      const compared =
        at.compareFrom === undefined
          ? undefined
          : await this.#compared(at, acting, repository, at.compareFrom);
      const uncompared = compared === 'failed';
      const listed =
        (compared === 'failed' ? undefined : compared) ?? (await this.#pullFiles(at, acting, pull));
      // The local copy's say wins, and a list of a newer head than the one on screen isn't its.
      if (!listed || !this.#current(at) || at.from !== undefined) return;
      if (listed.head !== undefined && listed.head !== at.head) {
        this.#waitForHead(at);
        return;
      }
      at.files = listed.files.map(githubVersions);
      at.patches = listed.files.map((file) => file.patch);
      at.from = 'github';
      at.partial = listed.partial;
      at.uncompared = uncompared;
    } catch (error) {
      if (!this.#current(at)) return;
      this.#options.log(`reading the changed files from GitHub: ${describe(error)}`);
      // A push landed between two of their pages, which only an account's tab hears of.
      const moved = error instanceof GithubError && error.detail.kind === 'inconsistent';
      if (moved && acting.kind === 'account') {
        this.#waitForHead(at);
        return;
      }
      at.problem ??= { kind: 'github' };
    }
    this.#publish();
  }

  /**
   * GitHub has a newer head than `at`'s, and lists that one's files. The tab offers it at its next
   * read, and until the reader loads it, `at`'s files come from the local copy. Should GitHub be at
   * `at`'s head after all, as once a push is taken back, it's asked for them again.
   */
  #waitForHead(at: At): void {
    this.#options.log('GitHub listed the files of a newer head; waiting for the local copy');
    // Without an account nothing reads the pull request again, and GitHub allows few requests.
    if (this.#info?.acting?.kind !== 'account') return;
    const wait = at.headWait;
    at.headWait *= 2;
    const look = () => {
      if (!this.#current(at) || at.from !== undefined) return;
      if (this.#info?.latest === at.head) {
        at.started.delete('github');
        this.#fallBackToGithub(at);
      } else {
        setTimeout(look, wait);
      }
    };
    setTimeout(look, wait);
  }

  /**
   * The pull request's files, as GitHub lists them, while `at` is still the diff on screen when
   * each request's turn comes.
   */
  async #pullFiles(at: At, acting: Acting, pull: PullRef): Promise<GithubFiles | undefined> {
    if (!this.#current(at)) return undefined;
    const limits = limitsAs(acting);
    const listed = await this.#options.reads.pullFiles(acting, pull, at.head, limits, () =>
      this.#current(at),
    );
    return {
      files: listed.files,
      head: listed.head,
      partial: listed.cutShort !== undefined || listed.files.length >= MAX_FILES,
    };
  }

  /**
   * The files that changed from where `at`'s head meets `compareFrom`, a stack's layer's start, as
   * GitHub compares them, while `at` is still the diff on screen when its turn comes: nothing once
   * it isn't, and `failed` when GitHub couldn't compare them, as when it no longer has the commit,
   * so the pull request's own files stand in, as they do in the local copy.
   */
  async #compared(
    at: At,
    acting: Acting,
    repository: RepoRef,
    compareFrom: Oid,
  ): Promise<GithubFiles | 'failed' | undefined> {
    try {
      const compared = await this.#options.reads.github(acting, (client) =>
        this.#current(at)
          ? readComparison(client, repository, compareFrom, at.head, undefined)
          : Promise.resolve(undefined),
      );
      return compared && { files: compared.files, head: at.head, partial: compared.capped };
    } catch (error) {
      this.#options.log(`GitHub couldn't compare ${compareFrom} with the head: ${describe(error)}`);
      return 'failed';
    }
  }

  #publish(): void {
    if (this.#closed) return;
    this.#options.publish(this.state());
  }
}

/** How much of a pull request's file list to read as `acting`. */
function limitsAs(acting: Acting): ReadFiles {
  return {
    maxPages: MAX_PAGES,
    // Without an account, GitHub allows 60 requests an hour, and nothing else polls.
    keepRequests: acting.kind === 'anonymous' ? KEEP_ANONYMOUS : KEEP_REQUESTS,
  };
}

/** The repository of the pull request `info` is of, as it's named now. */
function repositoryOf({ repository }: PullTabInfo): RepoRef {
  return new RepoRef(repository.owner, repository.name);
}

/** The files GitHub listed, and whether it left some out. */
interface GithubFiles {
  readonly files: readonly PullFile[];
  /** The head they're of, which can be past the one on screen, or nothing where that isn't known. */
  readonly head: string | undefined;
  readonly partial: boolean;
}

/** A changed file's path as GitHub would list it: its text, if it's UTF-8 and short enough. */
function shortText(file: ChangedFile): string | undefined {
  const path = treePathOf(changedPath(file));
  return path.hex === undefined && path.digest === undefined ? path.text : undefined;
}
