/**
 * Viewed marks as a pull request's tab shows them: GitHub's, with the marks Lo is setting on top
 * until GitHub has answered (`docs/design.md`, "Viewed marks").
 *
 * `e` marks the current file viewed, or clears the mark of a file that's viewed. The new mark shows
 * at once. If the write fails, the file shows GitHub's mark again and a toast says why.
 */

import type { FileViewedState, GithubError } from '@lo/github';

import type { Revisions } from './revisions.ts';
import { viewedFileComparison } from './revisions/viewed.ts';

/** What `e` asked GitHub to do to a file. */
export interface ViewedToggle {
  readonly path: string;
  /** Whether it marks the file viewed, or clears its mark. */
  readonly mark: boolean;
  /** Which toggle it was, counting from 1, so a write that finishes after a later toggle of the same file doesn't undo it. */
  readonly id: number;
}

/** The mark a file shows once a toggle's write succeeds. */
export function toggledState(toggle: ViewedToggle): FileViewedState {
  return toggle.mark ? 'VIEWED' : 'UNVIEWED';
}

/** A mark set in Lo whose write hasn't finished. */
interface Setting {
  state: FileViewedState;
  toggle: number;
}

/** How many files show as viewed, and how many have a mark. */
export interface ViewedCount {
  viewed: number;
  files: number;
}

/** GitHub's viewed marks for the account acting, and the ones Lo is setting. */
export class ViewedMarks {
  /** GitHub's marks, by path, as last read. */
  #github = new Map<string, FileViewedState>();
  /**
   * Every path GitHub lists for the pull request, when it listed them all. GitHub caps a pull
   * request's files, and leaves out what it can't show.
   */
  #listed: ReadonlySet<string> | undefined;
  /** The head GitHub listed them, and gave its marks, at. */
  #listedAt: string | undefined;
  /** Marks set in Lo whose write hasn't finished, by path. */
  readonly #pending = new Map<string, Setting>();
  /** How many toggles there have been. */
  #toggles = 0;
  /** When GitHub last took a write for each path, so marks it gave before then don't undo it. */
  readonly #written = new Map<string, number>();

  /** The mark `path` shows: the one Lo is setting, or GitHub's. Nothing when GitHub hasn't said. */
  state(path: string): FileViewedState | undefined {
    return this.#pending.get(path)?.state ?? this.#github.get(path);
  }

  /** GitHub's own mark on `path`, as last read or as a write that GitHub took set it. */
  githubState(path: string): FileViewedState | undefined {
    return this.#github.get(path);
  }

  /** Every file's mark as {@link ViewedMarks.state} gives it, by path. */
  shown(): Map<string, FileViewedState> {
    const shown = new Map(this.#github);
    for (const [path, setting] of this.#pending) shown.set(path, setting.state);
    return shown;
  }

  /** Whether GitHub listed every file the pull request changes, so every one has a mark. */
  listsEveryFile(): boolean {
    return this.#listed !== undefined;
  }

  /**
   * Whether GitHub lists `path` among the pull request's files at `head`. Nothing when it can't
   * tell, as when it listed only some of them and not this one, or listed them at another head.
   */
  lists(path: string, head: string): boolean | undefined {
    if (this.#listedAt !== head) return undefined;
    if (this.#listed) return this.#listed.has(path);
    return this.#github.has(path) ? true : undefined;
  }

  /** How many files show as viewed, as {@link ViewedMarks.state} gives them, and how many have a mark. */
  viewedCount(): ViewedCount {
    const shown = [...this.shown().values()];
    return { viewed: shown.filter((state) => state === 'VIEWED').length, files: shown.length };
  }

  /** Takes GitHub's marks. Marks Lo is setting still show over them. Says whether GitHub's marks changed. */
  setGithub(marks: ReadonlyMap<string, FileViewedState>): boolean {
    if (sameMarks(marks, this.#github)) return false;
    this.#github = new Map(marks);
    return true;
  }

  /**
   * Takes the paths GitHub lists for the pull request at `head`, or nothing when it didn't list
   * them all. Says whether they, or the head, changed.
   */
  setListed(listed: ReadonlySet<string> | undefined, head: string): boolean {
    if (samePaths(listed, this.#listed) && this.#listedAt === head) return false;
    this.#listed = listed && new Set(listed);
    this.#listedAt = head;
    return true;
  }

  /**
   * The path GitHub knows a file by, which its mark and the writes use, for a file the local copy
   * lists at `path`: `path`, or, for a rename GitHub lists by its old path, `previous`. Nothing
   * when GitHub listed every file and neither is among them: GitHub refuses a mark on a path it
   * doesn't list. While its list is partial, any path may be on it.
   */
  githubPath(path: string, previous?: string): string | undefined {
    const lists = (candidate: string): boolean =>
      this.#listed ? this.#listed.has(candidate) : this.#github.has(candidate);
    if (lists(path)) return path;
    if (previous !== undefined && lists(previous)) return previous;
    return this.#listed ? undefined : path;
  }

  /**
   * `marks`, as GitHub gave them at `fetchedAt` (milliseconds since the Unix epoch), less what's
   * out of date: a file GitHub took a write for after then keeps the mark it has now.
   */
  withoutStale(
    marks: ReadonlyMap<string, FileViewedState>,
    fetchedAt: number,
  ): Map<string, FileViewedState> {
    const fresh = new Map(marks);
    for (const [path, writtenAt] of this.#written) {
      if (fetchedAt >= writtenAt) continue;
      const state = this.#github.get(path);
      if (state === undefined) fresh.delete(path);
      else fresh.set(path, state);
    }
    return fresh;
  }

  /** Whether a write for `path` hasn't finished. */
  isPending(path: string): boolean {
    return this.#pending.has(path);
  }

  /**
   * `e` on `path`: a viewed file's mark is cleared, and any other file, unviewed, changed since
   * viewed or with no mark known, is marked viewed. The new mark shows at once.
   */
  toggle(path: string): ViewedToggle {
    this.#toggles += 1;
    const toggle = { path, mark: this.state(path) !== 'VIEWED', id: this.#toggles };
    this.#pending.set(path, { state: toggledState(toggle), toggle: toggle.id });
    return toggle;
  }

  /**
   * A toggle's write finished, at `at` (milliseconds since the Unix epoch). If it succeeded,
   * GitHub's mark is the new one until GitHub says otherwise; if it failed, the file shows
   * GitHub's mark again. Either way a later toggle of the same file still shows until its own
   * write finishes.
   */
  finish(toggle: ViewedToggle, succeeded: boolean, at: number): void {
    if (succeeded) {
      this.#github.set(toggle.path, toggledState(toggle));
      this.#written.set(toggle.path, at);
    }
    if (this.#pending.get(toggle.path)?.toggle === toggle.id) this.#pending.delete(toggle.path);
  }
}

function sameMarks(
  a: ReadonlyMap<string, FileViewedState>,
  b: ReadonlyMap<string, FileViewedState>,
): boolean {
  return a.size === b.size && [...a].every(([path, state]) => b.get(path) === state);
}

function samePaths(
  a: ReadonlySet<string> | undefined,
  b: ReadonlySet<string> | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.size === b.size && [...a].every((path) => b.has(path));
}

/** Who a toggle's write was sent as, and where, for the reason a failure gives. */
export interface WriteWho {
  /** The account it was sent as. */
  readonly login: string;
  /** The repo's owner: an organization can require single sign-on, or not approve Lo. */
  readonly owner: string;
  /** Where this computer keeps sign-ins, as a sentence names it: "the Keychain", "the keyring". */
  readonly keychain: string;
}

/**
 * Why a toggle's write failed, sent as `who`: the reason under the title the window gives it, such
 * as "Couldn’t mark wrap.ts viewed", in the words each cause has. Nothing for a cause with no
 * reason line. GitHub's own words aren't part of it: they go behind Details.
 */
export function writeFailed(
  toggle: ViewedToggle,
  who: WriteWho,
  error: GithubError,
): string | undefined {
  const { detail } = error;
  const { login } = who;
  switch (detail.kind) {
    case 'network':
      switch (detail.failure) {
        case 'offline':
          return 'Offline.';
        case 'lost':
          return 'GitHub didn’t respond.';
        case 'tunnel':
          return 'The proxy couldn’t connect to GitHub.';
        case 'refused':
        case 'unknown':
          return undefined;
        default:
          detail.failure satisfies never;
          return undefined;
      }
    case 'rateLimited': {
      const reset = detail.secondary ? undefined : detail.reset;
      return reset === undefined
        ? 'GitHub’s rate limit was reached.'
        : `GitHub’s rate limit resets at ${timeOfDay(reset * 1000)}.`;
    }
    case 'unauthorized':
      return `${login} is signed out.`;
    case 'tokenUnavailable':
      return `${login}’s sign-in can’t be read from ${who.keychain}.`;
    case 'notFound':
      return `${login} can’t see this pull request.`;
    case 'notSent':
      return detail.message;
    case 'graphql': {
      const typed = (type: string): boolean =>
        detail.errors.some((graphqlError) => graphqlError.type === type);
      // GitHub's answer for a path the pull request doesn't list.
      if (typed('UNPROCESSABLE')) return 'GitHub doesn’t list this file in this pull request.';
      if (typed('FORBIDDEN')) return `${login} doesn’t have permission.`;
      return 'GitHub returned an error.';
    }
    case 'api':
      return detail.status === 403
        ? `${login} doesn’t have permission.`
        : 'GitHub returned an error.';
    case 'ssoRequired':
      return `${who.owner} requires single sign-on.`;
    case 'oauthAppRestricted':
      return `${detail.org ?? who.owner} hasn’t approved Lo.`;
    case 'inconsistent':
      return 'GitHub returned an error.';
    case 'refusedUrl':
    case 'decode':
      return undefined;
    default:
      throw new Error(
        `a GitHub error Lo doesn't know: ${JSON.stringify(detail satisfies never)} (${toggle.path})`,
      );
  }
}

/** A time of day, as the system writes one: "14:05", "2:05 PM", never "02:05 PM". */
function timeOfDay(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/**
 * The note on a file GitHub says changed since it was viewed: since when it changed, which is what
 * the diff shows of it when the comparison goes up to the latest revision. `state` is the file's
 * mark on GitHub, `viewedAt` the head this computer recorded when the file was marked viewed, and
 * `lastReview` the commit of your last review. Nothing for any other file, which gets no note.
 */
export function changedSinceViewed(
  revisions: Revisions,
  state: FileViewedState | undefined,
  viewedAt: string | undefined,
  lastReview: string | undefined,
): string | undefined {
  if (state === undefined) return undefined;
  const comparison = viewedFileComparison(revisions, state, viewedAt, lastReview);
  const since = (from: string, when: string): string =>
    `Changed since ${when} in ${revisions.label(from) ?? from.slice(0, 7)}.`;
  if (comparison === undefined) return undefined;
  switch (comparison.kind) {
    // The comparison starts from an earlier revision when that one is gone; the note still names
    // the one the file was viewed in.
    case 'sinceViewed':
      return since(viewedAt ?? comparison.from, 'you viewed it');
    case 'sinceLastReview':
      return since(comparison.from, 'your last review');
    case 'full':
      return 'Changed since it was viewed.';
    default:
      throw new Error(
        `a comparison of a viewed file Lo doesn't know: ${JSON.stringify(comparison satisfies never)}`,
      );
  }
}
