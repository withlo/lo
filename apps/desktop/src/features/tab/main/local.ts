// A pull request's local copy, as its tab keeps it: the clone opened with the tab's account's token,
// the pull request fetched into it with what git is doing, failures said and tried again, and the
// head on screen with the base branch's commit GitHub compares it with, and where its changes start:
// where the two meet, as GitHub's own diff does, so both number the old side's lines alike; or, for
// a stack's layer, where it meets the commit it's compared with. Nothing here calls Electron.

import { homedir } from 'node:os';

import {
  type Activity,
  GitError,
  type GitStatus,
  type Oid,
  type OpenOptions,
  parseOid,
  percent,
  type Progress,
  type PullRequestRefs,
  type Repo,
  type TokenSource,
} from '@lo/git';

import { detailsOf } from '../../../ipc/cause.ts';
import { IpcError } from '../../../ipc/contract.ts';
import { troubleOf } from '../../../main/git.ts';
import { written } from '../../../main/paths.ts';
import type { Compared, FetchFailure, LocalState } from '../contract.ts';

/** The first wait before trying a failed fetch again, in milliseconds. */
export const FIRST_RETRY = 5_000;
/** The longest wait between tries. */
export const LAST_RETRY = 5 * 60_000;

/** How long to wait after the `failures`th failure in a row: 5 s, doubling, 5 minutes at most. */
export function retryWait(failures: number): number {
  return Math.min(FIRST_RETRY * 2 ** Math.max(0, failures - 1), LAST_RETRY);
}

/**
 * How often, at most, the local copy says what git is doing while it fetches, in milliseconds. Git
 * reports each percent of each stage, which a fast fetch passes through dozens of times in a few
 * frames, and the window draws the tab again for each it hears.
 */
export const PROGRESS_EVERY = 100;

/**
 * Calls `say` once for a run of calls, at most once every `every` milliseconds: once the code
 * making them is done, so calls made together are said once, or, within `every` of when it last
 * said, once that's up. It keeps time by a clock that never steps back, as the wall clock can.
 */
export function paced(every: number, say: () => void): () => void {
  let saidAt = -Infinity;
  let waiting = false;
  const sayNow = (): void => {
    waiting = false;
    saidAt = performance.now();
    say();
  };
  return () => {
    if (waiting) return;
    waiting = true;
    const wait = saidAt + every - performance.now();
    if (wait <= 0) queueMicrotask(sayNow);
    else setTimeout(sayNow, wait);
  };
}

/** Whether `a` and `b` ask for the same fetch. */
function sameRefs(a: PullRequestRefs | undefined, b: PullRequestRefs): boolean {
  return (
    a !== undefined &&
    a.number === b.number &&
    a.head === b.head &&
    a.base === b.base &&
    a.baseBranch === b.baseBranch
  );
}

/**
 * What a failure was, for the tab, and whether Lo tries again by itself: its kind, what Git said
 * (`said`, for Details), and the error's whole text, for the log.
 */
export interface Failure {
  readonly failure: FetchFailure;
  readonly said: string;
  readonly message: string;
  readonly retry: boolean;
}

/**
 * What went wrong fetching, in the tab's words. A fetch that failed tries again when `@lo/git`
 * says waiting may fix it; a full disk, a commit GitHub no longer has, a name git refuses and a
 * fetch past its size never do. Anything else, such as a clone another fetch holds, does.
 */
export function failureOf(error: unknown): Failure {
  if (!(error instanceof GitError)) {
    const message = error instanceof Error ? error.message : String(error);
    return { failure: 'local', said: message, message, retry: true };
  }
  const { detail, message } = error;
  const said = error.said();
  switch (detail.kind) {
    case 'fetch':
      return { failure: detail.failure, said, message, retry: error.isRetryable() };
    case 'diskFull':
      return { failure: 'diskFull', said, message, retry: false };
    case 'unavailable':
      return { failure: 'unavailable', said, message, retry: false };
    case 'invalid':
    case 'tooLarge':
      return { failure: 'local', said, message, retry: false };
    case 'busy': {
      const failure =
        detail.held === 'tabs'
          ? 'heldByTabs'
          : detail.held === 'servers'
            ? 'heldByServers'
            : 'local';
      return { failure, said, message, retry: true };
    }
    case 'notFetched':
    case 'notDownloaded':
    case 'tooManyAttributeFiles':
    case 'baseNotAncestor':
    case 'tooSlow':
    case 'readOnly':
    case 'git':
    case 'io':
      return { failure: 'local', said, message, retry: true };
    default:
      detail satisfies never;
      return { failure: 'local', said, message, retry: true };
  }
}

/**
 * What git said of how far it has got, in its own form, for the item's Details: "Receiving
 * objects: 44% (555/1234)". Nothing while it waits, connects or GitHub prepares what to send
 * without saying how far: the item says it's fetching, and there's nothing of Git's to show.
 */
export function gitSaid(activity: Activity): string | undefined {
  switch (activity.kind) {
    case 'waitingForLock':
    case 'connecting':
      return undefined;
    case 'preparing':
      return activity.progress === undefined ? undefined : progressLine(activity.progress);
    case 'transferring':
      return progressLine(activity.progress);
    default:
      activity satisfies never;
      throw new Error(`Lo doesn’t know what git is doing: ${JSON.stringify(activity)}.`);
  }
}

/** A line of git's progress, as git writes it: "Receiving objects: 44% (555/1234)". */
function progressLine(progress: Progress): string {
  const shown = percent(progress);
  return shown === undefined || progress.total === undefined
    ? `${progress.stage}: ${progress.done}`
    : `${progress.stage}: ${shown}% (${progress.done}/${progress.total})`;
}

/** What a local copy uses of a clone. */
export type Clone = Pick<
  Repo,
  | 'fetchPull'
  | 'fetchCommit'
  | 'fetchCommits'
  | 'branchBase'
  | 'hasCommit'
  | 'mergeBase'
  | 'isAncestor'
  | 'compareRevisions'
  | 'offline'
  | 'folder'
  | 'close'
>;

/** What a local copy opens its clone with: Lo's cache, which opens clones as `R`. */
export interface CloneCache<R extends Clone> {
  open(owner: string, name: string, options: OpenOptions): Promise<R>;
}

/** What a local copy uses of git: what Lo found, and its cache. */
export interface CopyGit<R extends Clone> {
  readonly status: GitStatus | undefined;
  readonly cache: CloneCache<R> | undefined;
}

export interface LocalCopyOptions<R extends Clone = Repo> {
  readonly git: CopyGit<R>;
  /** The repository by the name GitHub gives it now, which names its clone. */
  readonly repository: { readonly owner: string; readonly name: string };
  readonly number: number;
  /** The tab's account's token, read as each fetch starts, or none for a public repository. */
  readonly token?: TokenSource | undefined;
  /** The commit a stack's layer is compared with, as {@link LocalCopy.compareFrom} sets it. */
  readonly from?: string | undefined;
  /**
   * Whether it's a run of layers, whose diff starts at `from` itself, below the base branch its top
   * layer is on.
   */
  readonly run?: boolean | undefined;
  /**
   * Whether the reader may be in the middle of something on the head on screen: once GitHub first
   * says its changes start elsewhere than Lo saved, they go on starting there until they're
   * {@link LocalCopy.take taken}. Without it, they start there at once.
   */
  readonly held?: (() => boolean) | undefined;
  /**
   * Hears the state each time it changes, but for what git is doing, which it hears at most every
   * {@link PROGRESS_EVERY} milliseconds, with the latest; and as {@link LocalCopy.moved} does.
   */
  readonly changed: (state: LocalState) => void;
  readonly log: (line: string) => void;
  /** The home folder, which the folder it says is written with as `~`: the user's, but in a test. */
  readonly home?: string | undefined;
}

/**
 * The head on screen, ready to read: with the base branch's commit it's compared with, where its
 * changes start, worked out with the commit it's compared with instead, if any, and the clone's
 * folder.
 */
interface Ready {
  readonly head: Oid;
  readonly base: Oid;
  readonly mergeBase: Oid | undefined;
  readonly from: Compared | undefined;
  readonly folder: string;
  /** Whether GitHub has said that's its base since Lo started, or it's only what Lo saved. */
  readonly said: boolean;
}

/** What fetching is doing, while the head on screen isn't ready. */
type Fetching =
  | { readonly kind: 'idle' }
  | { readonly kind: 'fetching'; readonly progress: string | undefined }
  | { readonly kind: 'retrying'; readonly failure: Failure; readonly retryAt: number }
  | { readonly kind: 'failed'; readonly failure: Failure };

/**
 * One pull request's local copy. It waits for git and its cache, then fetches what it's asked to
 * want, one fetch at a time, and says the head on screen is ready once the clone has it. A fetch
 * that fails is tried again after 5 s, doubling to 5 minutes, unless waiting won't help; while
 * GitHub can't be reached, the head on screen is still ready if an earlier fetch brought it.
 */
export class LocalCopy<R extends Clone = Repo> {
  readonly #options: LocalCopyOptions<R>;
  /** What to fetch: the pull request as GitHub has it now. */
  #wanted: PullRequestRefs | undefined;
  /** Whether that's only as Lo saved it, so what an earlier fetch brought will do. */
  #saved = false;
  /** What the last fetch that worked fetched. */
  #fetched: PullRequestRefs | undefined;
  /** The head on screen. */
  #shown: Oid | undefined;
  /** The commit a stack's layer is compared with, if it isn't compared with its base branch. */
  #from: Oid | undefined;
  /**
   * The base branch's commit each head is compared with, while Lo runs: the one GitHub had it on as
   * it was fetched, or, where the clone can't get that, the branch's tip then.
   */
  readonly #bases = new Map<Oid, Oid>();
  #ready: Ready | undefined;
  /** The head on screen as GitHub has it, while its changes are held where Lo saved they start. */
  #next: Ready | undefined;
  /** Whether what its changes from there need is in the clone, so they come at once. */
  #nextIn = false;
  #fetching: Fetching = { kind: 'idle' };
  /** How many fetches in a row have failed: while any have, what's ready is an earlier fetch's. */
  #failures = 0;
  #repo: Promise<R> | undefined;
  /** The look under way for the head just put on screen in what earlier fetches brought, if any. */
  #looking: Promise<void> | undefined;
  /** The fetch under way, if any. */
  #running: Promise<void> | undefined;
  /** Whether to fetch again once the fetch under way ends. */
  #again = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #closed = false;
  /** Aborted as the tab closes, which stops waiting for the clone. */
  readonly #closing = new AbortController();
  /** The state last said, or the one it started in until it has said one. */
  #state: LocalState;
  /** The state last said, as JSON, so the same one isn't said twice. */
  #said: string | undefined;
  /**
   * Says what git is doing, paced to {@link PROGRESS_EVERY}: only while it's still fetching, since
   * a fetch that's over says what comes next itself, once it knows.
   */
  readonly #sayProgress = paced(PROGRESS_EVERY, () => {
    if (this.#fetching.kind === 'fetching') this.#changed();
  });

  constructor(options: LocalCopyOptions<R>) {
    this.#options = options;
    if (options.from !== undefined) this.#from = parseOid(options.from);
    this.#state = this.#current();
  }

  /**
   * The local copy as the tab shows it: the state it last said, so the tab, sending it for reasons
   * of its own, never sends what git is doing before it's said.
   */
  get state(): LocalState {
    return this.#state;
  }

  /**
   * Where the clone is, whole, once the head on screen is ready: what Show in Finder shows and Copy
   * path copies. The state writes it shorter, for a person.
   */
  get folder(): string | undefined {
    return this.#ready?.folder;
  }

  /**
   * Whether GitHub has the changes start elsewhere than they do here, until they're taken: once
   * what they need from there is in the clone.
   */
  get moved(): boolean {
    return this.#next !== undefined && this.#nextIn;
  }

  /** The changes start where GitHub has them start, where they're held elsewhere. */
  take(): void {
    const next = this.#next;
    if (this.#closed || next === undefined) return;
    this.#ready = next;
    this.#next = undefined;
    this.#changed();
  }

  /** Fetches into `opened` what the changes from `next`'s start need, and says they've moved. */
  async #fetchNext(opened: R, next: Ready): Promise<void> {
    const { head, mergeBase: base } = next;
    if (base !== undefined) {
      await opened
        .compareRevisions({ base, head: base }, { base, head })
        .catch((error: unknown) => {
          this.#options.log(`comparing ${head} with ${base}: ${failureOf(error).message}`);
        });
    }
    if (this.#next?.head !== head || this.#next.mergeBase !== base) return;
    this.#nextIn = true;
    this.#changed();
  }

  /** The local copy as it is now. */
  #current(): LocalState {
    const ready = this.#ready;
    if (ready) {
      return {
        kind: 'ready',
        head: ready.head,
        base: ready.base,
        mergeBase: ready.mergeBase ?? null,
        ...(ready.from === undefined ? {} : { from: ready.from }),
        // What an earlier fetch brought, since the last fetch failed.
        offline: this.#failures > 0,
        folder: written(ready.folder, this.#options.home ?? homedir()),
      };
    }
    const { status } = this.#options.git;
    if (status !== undefined && status.status !== 'found') {
      return { kind: 'noGit', git: troubleOf(status) };
    }
    const fetching = this.#fetching;
    switch (fetching.kind) {
      case 'idle':
        return { kind: 'waiting' };
      case 'fetching':
        return {
          kind: 'fetching',
          progress: fetching.progress ?? null,
          attempt: this.#failures + 1,
        };
      case 'retrying':
        return {
          kind: 'retrying',
          failure: fetching.failure.failure,
          details: detailsOf(fetching.failure.said),
          attempt: this.#failures,
          retryAt: fetching.retryAt,
        };
      case 'failed':
        return {
          kind: 'failed',
          failure: fetching.failure.failure,
          details: detailsOf(fetching.failure.said),
        };
      default:
        fetching satisfies never;
        throw new Error(`A local copy in a state Lo doesn’t know: ${JSON.stringify(fetching)}.`);
    }
  }

  /**
   * Fetches the pull request as GitHub has it now, once there's a cache: at once, or once the
   * fetch under way ends. The head on screen stays until {@link LocalCopy.show} moves it. Of one
   * only as Lo `saved` it, it fetches nothing: what an earlier fetch brought is ready to read.
   */
  want(refs: PullRequestRefs, { saved = false }: { saved?: boolean } = {}): void {
    if (this.#closed) return;
    const wanted = sameRefs(this.#wanted, refs) && this.#saved === saved;
    this.#wanted = refs;
    this.#saved = saved;
    // Already fetching it, or waiting to try it again, or fetched.
    if (wanted && (this.#fetching.kind !== 'idle' || sameRefs(this.#fetched, refs))) return;
    this.#fetch();
  }

  /** Puts `head` on screen: ready once the clone has it. */
  show(head: string): void {
    const oid = parseOid(head);
    if (this.#closed || this.#shown === oid) return;
    this.#shown = oid;
    this.#ready = undefined;
    this.#next = undefined;
    this.#changed();
    const looking = this.#settle().finally(() => {
      if (this.#looking === looking) this.#looking = undefined;
    });
    this.#looking = looking;
  }

  /**
   * Compares the head on screen with `commit`, a stack's layer's start, or with its base branch for
   * nothing: its changes start where the head and the commit meet, never before where it branched
   * off its base branch. The commit is fetched by its ID if the copy lacks it. The head stays ready
   * meanwhile, said with what it was compared with until then.
   */
  compareFrom(commit: string | undefined): void {
    const oid = commit === undefined ? undefined : parseOid(commit);
    if (this.#closed || this.#from === oid) return;
    this.#from = oid;
    void this.#settle();
  }

  /** Tries again now, after a failure or while waiting to. */
  retry(): void {
    if (this.#closed) return;
    this.#failures = 0;
    this.#fetch();
  }

  /** Git or its cache changed: Lo found git, or opened the cache. */
  gitChanged(): void {
    if (this.#closed) return;
    this.#changed();
    if (this.#fetching.kind === 'idle' && this.#ready === undefined) this.#fetch();
  }

  /**
   * The clone, opened, once a fetch has opened it: for reading what's fetched, while the copy is
   * open. It closes with the copy, so a reader never closes it.
   */
  get clone(): Promise<R> | undefined {
    return this.#closed ? undefined : this.#repo;
  }

  /** Stops fetching and lets go of the clone, once the fetch under way, if any, ends. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#closing.abort(new Error('the tab closed'));
    const repo = this.#repo;
    if (!repo) return;
    void (this.#running ?? Promise.resolve())
      .then(() => repo)
      .then((opened) => opened.close())
      .catch(() => undefined);
  }

  /** Fetches now, or once the fetch under way ends. */
  #fetch(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#running) {
      this.#again = true;
      return;
    }
    const cache = this.#options.git.cache;
    if (!cache || this.#wanted === undefined) {
      this.#changed();
      return;
    }
    this.#running = this.#run(cache).finally(() => {
      this.#running = undefined;
      if (this.#again && !this.#closed) {
        this.#again = false;
        this.#fetch();
      }
    });
  }

  async #run(cache: CloneCache<R>): Promise<void> {
    const wanted = this.#wanted;
    if (wanted === undefined) return;
    this.#again = false;
    const saved = this.#saved;
    if (!saved) this.#fetching = { kind: 'fetching', progress: undefined };
    this.#changed();
    try {
      const repo = await this.#open(cache);
      if (saved) {
        if (this.#ready === undefined) await (this.#looking ?? this.#settle());
        return;
      }
      const fetched = await repo.fetchPull(wanted);
      if (this.#closed) return;
      const { base: github } = wanted;
      const has =
        github !== undefined && (await this.#have(repo, github, 'the base GitHub has it on'));
      const base = has ? github : fetched.baseTip;
      this.#bases.set(fetched.head, base);
      if (wanted.head !== undefined) this.#bases.set(wanted.head, base);
      // The head on screen, if GitHub has moved on from it since, by its ID.
      const shown = this.#shown;
      if (shown !== undefined && !(await repo.hasCommit(shown))) {
        const lost = await repo.fetchCommits(wanted.number, [shown]);
        if (lost.includes(shown)) throw new GitError({ kind: 'unavailable', oid: shown });
      }
      if (shown !== undefined && !this.#bases.has(shown)) this.#bases.set(shown, base);
      if (this.#closed) return;
      this.#fetched = wanted;
      this.#failures = 0;
      this.#fetching = { kind: 'idle' };
      await this.#settle();
    } catch (error) {
      if (this.#closed) return;
      const failure = failureOf(error);
      this.#failures += 1;
      this.#options.log(
        `fetching ${this.#name()}: ${failure.message}${failure.retry ? '' : " (Lo won't try again by itself)"}`,
      );
      if (failure.retry) {
        const wait = retryWait(this.#failures);
        this.#fetching = { kind: 'retrying', failure, retryAt: Date.now() + wait };
        this.#timer = setTimeout(() => this.#fetch(), wait);
      } else {
        this.#fetching = { kind: 'failed', failure };
      }
      // What an earlier fetch brought is still there to read.
      if (this.#ready === undefined) await this.#settle();
      else this.#changed();
    }
  }

  /** The clone, opened once. One that couldn't be opened is opened again next time. */
  #open(cache: CloneCache<R>): Promise<R> {
    const { repository, token } = this.#options;
    this.#repo ??= cache
      .open(repository.owner, repository.name, {
        token,
        progress: (activity) => this.#progress(activity),
        signal: this.#closing.signal,
      })
      .catch((error: unknown) => {
        this.#repo = undefined;
        throw error;
      });
    return this.#repo;
  }

  #progress(activity: Activity): void {
    if (this.#closed || this.#fetching.kind !== 'fetching') return;
    this.#fetching = { kind: 'fetching', progress: gitSaid(activity) };
    this.#sayProgress();
  }

  /**
   * Works out whether the head on screen is ready: in the clone, with the base branch's commit it's
   * compared with, whether this fetch brought them or an earlier one did.
   */
  async #settle(): Promise<void> {
    const head = this.#shown;
    const wanted = this.#wanted;
    const saved = this.#saved;
    const repo = this.#repo;
    if (head === undefined || wanted === undefined || repo === undefined) {
      this.#changed();
      return;
    }
    try {
      const opened = await repo;
      const github = this.#bases.get(head);
      const base = github ?? (await this.#earlierBase(opened, wanted));
      if (
        base === undefined ||
        !(await opened.hasCommit(head)) ||
        !(await opened.hasCommit(base))
      ) {
        this.#changed();
        return;
      }
      let mergeBase = await opened.mergeBase(head, base);
      const from = this.#from;
      let compared: Compared | undefined;
      if (from !== undefined) {
        const branched = mergeBase;
        try {
          const has = await this.#have(opened, from, 'the commit to compare it with');
          compared = { commit: from, missing: !has };
          if (has) {
            mergeBase = this.#options.run
              ? ((await opened.mergeBase(head, from)) ?? branched)
              : await this.#meet(opened, head, from, branched);
          }
        } catch (error) {
          // Ready all the same, from where the head branched, so what waits for it doesn't wait on.
          this.#options.log(`comparing ${this.#name()} with ${from}: ${failureOf(error).message}`);
          compared = { commit: from, missing: true };
          mergeBase = branched;
        }
      }
      if (this.#closed || this.#shown !== head || this.#from !== from) return;
      const said = github !== undefined || (!saved && base === wanted.base);
      const found = { head, base, mergeBase, from: compared, folder: opened.folder, said };
      const drawn = this.#ready;
      const again =
        drawn?.head === head && drawn.from?.commit === from && drawn.mergeBase !== undefined;
      const moves = again && !drawn.said && drawn.mergeBase !== mergeBase;
      const waits = this.#next;
      this.#next = undefined;
      if (moves && this.#options.held?.() === true) {
        this.#next = found;
        if (!waits || waits.mergeBase !== mergeBase) {
          this.#nextIn = false;
          void this.#fetchNext(opened, found);
        }
      } else if (again && !moves) {
        // Its diff is drawn from where GitHub first said it starts, and stays as it is while its
        // base branch changes under it: that's where it starts for everything that reads it, until
        // it's shown anew.
        this.#ready = { ...drawn, base, said: drawn.said || said };
      } else {
        this.#ready = found;
      }
    } catch (error) {
      this.#options.log(`reading ${this.#name()}: ${failureOf(error).message}`);
    }
    this.#changed();
  }

  /**
   * The base branch's commit to compare a head with before this run of Lo has fetched it: GitHub's,
   * if an earlier fetch brought it, or else the branch's tip as that left it.
   */
  async #earlierBase(opened: R, wanted: PullRequestRefs): Promise<Oid | undefined> {
    const { number, baseBranch, base } = wanted;
    if (base !== undefined && (await opened.hasCommit(base))) return base;
    return opened.branchBase(number, baseBranch);
  }

  /** Whether the clone has commit `oid`, `what`, fetched by its ID if it lacked it. */
  async #have(opened: R, oid: Oid, what: string): Promise<boolean> {
    if (await opened.hasCommit(oid)) return true;
    if (opened.offline) return false;
    try {
      await opened.fetchCommit(oid);
    } catch (error) {
      this.#options.log(`fetching ${what}, ${oid}: ${failureOf(error).message}`);
    }
    return opened.hasCommit(oid);
  }

  /**
   * Where `head` meets `from`, the commit its stack's layer is compared with: `from` itself when the
   * head holds it. A meeting before `branched`, where the head branched off its base branch, would
   * show what the base branch had then as the layer's own, so the changes start at `branched`
   * instead.
   */
  async #meet(
    opened: R,
    head: Oid,
    from: Oid,
    branched: Oid | undefined,
  ): Promise<Oid | undefined> {
    const met = await opened.mergeBase(head, from);
    if (met === undefined) return branched;
    if (branched === undefined || met === branched) return met;
    return (await opened.isAncestor(met, branched)) ? branched : met;
  }

  #name(): string {
    const { repository, number } = this.#options;
    return `${repository.owner}/${repository.name}#${number}`;
  }

  /** Says the state, if it changed. */
  #changed(): void {
    if (this.#closed) return;
    const state = this.#current();
    const said = JSON.stringify([state, this.moved]);
    if (said === this.#said) return;
    this.#state = state;
    this.#said = said;
    this.#options.changed(state);
  }
}

/**
 * The folder of a local copy, `folder` once it's ready, to show: refused while there's none
 * (`notReady`), and once it's gone from the disk (`gone`), as when it was deleted outside Lo.
 */
export function folderToShow(
  folder: string | undefined,
  exists: (path: string) => boolean,
): string {
  if (folder === undefined) throw new IpcError('notReady', 'The local copy isn’t ready.');
  if (!exists(folder)) throw new IpcError('gone', 'Its folder was moved or deleted.');
  return folder;
}
