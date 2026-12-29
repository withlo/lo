// The review threads under the lines of pull requests' tabs' diffs, which another feature, such as
// the comments, places and draws. The diff asks for them each time it's drawn and each time they
// change, saying what each of its columns shows, and gives them to the view, which has the
// threader draw each one in an element of its own. A file's header counts what its threads hold.
// Beside its line, a thread shows as it comes. Between lines, one that comes on a line on screen
// waits for the line to leave the screen, so nothing the reader is looking at moves: a diff waits a
// moment for its tab's threads there before it's first drawn, so those on its first screen come with
// it. As another diff takes the place of the one on screen, the threader has the comment boxes open
// in it go across, or the other wait for one that can't.

import type {
  CommentLines,
  Place,
  RenderPopover,
  RenderThread,
  Strayed,
  ThreadsMode,
  ThreadView,
} from '@lo/ui/code';

import type { PullTab } from '../../tab/window/shared.ts';

/** A file of a diff as drawn, as its threads are looked up. */
export interface ThreadedFile {
  /** Its name in the view. */
  readonly id: string;
  /** Its key, as the tree names it. */
  readonly key: string;
  /** Its path in the newer column, the head's: none for a file the pull request deletes. */
  readonly path: string | null;
  /** Its path in the older column: none for a file the pull request adds. */
  readonly old: string | null;
  /**
   * Whether it shows from a revision of its own, as a file a push changed since it was viewed
   * does, so its older column shows something other than the diff's.
   */
  readonly since: boolean;
  /** What each column shows of it, by its git blob: none where it isn't there, or isn't known. */
  readonly blobs?: { readonly old: string | undefined; readonly new: string | undefined };
}

/** What a diff draws, as its threads are placed on it. */
export interface DrawnDiff {
  /** The head its newer column shows. */
  readonly at: string;
  /** The comparison of revisions it shows, by its key, or none for the whole pull request. */
  readonly comparison: string | null;
  /** The commit a stack's layer is compared with, when it's that. */
  readonly compareFrom: string | null;
  /**
   * The commit its files' changes start from, whose lines its older side's are, once the local copy
   * has worked that out: none for GitHub's files, which don't say, and for two revisions.
   */
  readonly start: string | null;
  readonly files: readonly ThreadedFile[];
}

/** What a file's threads on screen hold. */
export interface ThreadCounts {
  readonly threads: number;
  readonly unresolved: number;
  readonly comments: number;
}

/** A diff's threads, placed under its lines, and what each file's hold, by the file's name. */
export interface DiffThreads {
  readonly threads: readonly ThreadView[];
  readonly counts: ReadonlyMap<string, ThreadCounts>;
}

/** What places the review threads of pull requests' diffs, and draws them. */
export interface Threader {
  /** The threads of tab `tab`'s diff, as `drawn` shows it. */
  threadsIn(tab: string, drawn: DrawnDiff): DiffThreads;
  /** The path of the file thread `thread` of tab `tab`'s diff is on, if it has the thread. */
  pathOf?(tab: string, thread: string): string | undefined;
  /** Whether tab `tab`'s diff, as last drawn, has thread `thread`. */
  has?(tab: string, thread: string): boolean;
  /** Whether `next`, the diff ready to take the place of tab `tab`'s on screen, has thread `thread`. */
  goesOn?(tab: string, next: DrawnDiff, thread: string): boolean;
  /**
   * The thread on the line `at` of tab `tab`'s diff as last drawn, for the file shown whole, which
   * draws none: the first unresolved one, or else the first.
   */
  on?(tab: string, at: Place): string | undefined;
  /** The path of the file whose lines a comment box asked for in tab `tab`'s diff waits for, if any. */
  sought?(tab: string): string | undefined;
  /**
   * The paths of the files the comment boxes open in tab `tab`'s diff are on: what takes the diff's
   * place needs their lines first.
   */
  written?(tab: string): readonly string[];
  /**
   * Whether `next`, the diff ready to take the place of tab `tab`'s on screen, has no place for a
   * comment the reader is writing there, or sent, until GitHub answers: it waits until that's sent
   * or closed.
   */
  keeps?(tab: string, next: DrawnDiff): boolean;
  /**
   * Has the threader ask for what it needs to know before `next` takes the place of tab `tab`'s
   * diff on screen, which `keeps` waits for: where the lines of a comment box are in it.
   */
  seeks?(tab: string, next: DrawnDiff): void;
  /**
   * Tab `tab`'s diff on screen gives way to `next`, drawn right after this: the comment boxes open in
   * it open there as they are.
   */
  crosses?(tab: string, next: DrawnDiff): void;
  /**
   * Whether a comment box written in ahead of tab `tab`'s diff goes in it once it's seen: what's
   * drawn next comes with no Swap, so the box goes from one place to the other in one frame.
   */
  enters?(tab: string): boolean;
  /**
   * Whether tab `tab`'s diff waits for its threads no longer: beside lines it never does, and between
   * them until their first read ends: with its threads, with why there are none, or with none to
   * read.
   */
  settled(tab: string): boolean;
  /**
   * What draws the threads of `tab`'s view in the elements the code view makes for them. A
   * thread's own button that opens or collapses it calls `toggle` with its id.
   */
  render(tab: PullTab, toggle: (thread: string) => void): RenderThread;
  /** How threads show in code now: between lines unless it says. */
  mode?(): ThreadsMode;
  /** What draws the threads of `tab`'s view in its popover, beside lines. */
  popover?(tab: PullTab): RenderPopover;
  /**
   * Someone else's new comment came to a line of tab `tab`'s diff on screen, where it waits for
   * the reader's next input, its line marked: said to a screen reader.
   */
  arrived?(tab: string): void;
  /**
   * Which lines of file `file` of tab `tab`'s diff take a comment, for a drag from the `+` over
   * them: nothing while that isn't known yet (the code view's `commentLines`).
   */
  commentLines?(tab: string, file: string): CommentLines | undefined;
  /** Whether `]t` stops at thread `thread` of tab `tab`'s diff: at every one unless it says. */
  stopsAt?(tab: string, thread: string): boolean;
  /** `]t` took tab `tab`'s cursor to thread `thread`, or it left the one it was on. */
  landed?(tab: string, thread: string | undefined): void;
  /**
   * The reader went somewhere in tab `tab`'s diff by another way than `]t`, `by` moving the cursor
   * there or by a jump. `]t` goes on from the cursor then.
   */
  strayed?(tab: string, by: Strayed): void;
  /** The thread `]t` goes on from in tab `tab`'s diff as it's drawn anew, unless they've strayed. */
  lastStop?(tab: string): string | undefined;
  /**
   * `]t`, going `forward`, or `[t` found no more threads to stop at in tab `tab`'s diff. `out` is how
   * many it has in files that show none of their lines, which it couldn't get to.
   */
  spent?(tab: string, forward: boolean, out: number): void;
}

/**
 * How long, in milliseconds, a view's threads' first read has, from the view's first coming on
 * screen, before its diff is drawn without them, where they show between lines.
 */
export const WAIT_FOR_THREADS = 1_000;

/** No threads at all. */
export const NO_THREADS: DiffThreads = { threads: [], counts: new Map() };

let current: Threader | undefined;

/** Each drawn diff's listeners, by tab, which ask for its threads again. */
const listeners = new Map<string, Set<() => void>>();

/** Takes `given` as what places and draws the diffs' threads. Returns a function that lets it go. */
export function threadWith(given: Threader): () => void {
  current = given;
  for (const tab of listeners.keys()) changed(tab);
  return () => {
    if (current !== given) return;
    current = undefined;
    for (const tab of listeners.keys()) changed(tab);
  };
}

/** What places and draws the diffs' threads now, if anything does. */
export function threader(): Threader | undefined {
  return current;
}

/** Says how threads show in code changed, so every diff drawn asks for its threads again. */
export function changedEverywhere(): void {
  for (const tab of listeners.keys()) changed(tab);
}

/** Says tab `tab`'s threads changed, so its diff, if it's drawn, asks for them again. */
export function changed(tab: string): void {
  for (const listener of listeners.get(tab) ?? []) listener();
}

/**
 * Calls `listener` each time tab `tab`'s threads change, as for a diff drawn. Returns a function
 * that stops it.
 */
export function onThreads(tab: string, listener: () => void): () => void {
  return listenIn(listeners, tab, listener);
}

/** Adds `listener` to those of tab `tab` in `among`. Returns a function that takes it out. */
function listenIn(
  among: Map<string, Set<() => void>>,
  tab: string,
  listener: () => void,
): () => void {
  let each = among.get(tab);
  if (!each) {
    each = new Set();
    among.set(tab, each);
  }
  each.add(listener);
  return () => {
    const kept = among.get(tab);
    kept?.delete(listener);
    if (kept?.size === 0) among.delete(tab);
  };
}

/** What hears of tabs' comment boxes, by tab, while a diff waits for one. */
const boxListeners = new Map<string, Set<() => void>>();

/** Says tab `tab`'s comment boxes changed: a diff that waits for one looks again. */
export function boxesChanged(tab: string): void {
  for (const listener of boxListeners.get(tab) ?? []) listener();
}

/**
 * Calls `listener` each time tab `tab`'s comment boxes change. Returns a function that stops it.
 */
export function onBoxes(tab: string, listener: () => void): () => void {
  return listenIn(boxListeners, tab, listener);
}

/** Whether two lists of threads place the same threads the same way, in the same order. */
export function sameThreads(a: readonly ThreadView[], b: readonly ThreadView[]): boolean {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

/** Whether two files' counts are the same. */
export function sameCounts(a: ThreadCounts | undefined, b: ThreadCounts | undefined): boolean {
  return (
    a?.threads === b?.threads && a?.unresolved === b?.unresolved && a?.comments === b?.comments
  );
}
