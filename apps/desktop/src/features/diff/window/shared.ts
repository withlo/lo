// What the diff shares with other features' window code: the slot over the diff, where what it
// compares is said; showing the diff, and a place in it or the file whole, by a link or as the
// code beside a reading view follows it; how many files it shows; the lines another feature
// explains, which the diff marks; the review threads another feature places under its lines,
// showing one of them, and the comment boxes it opens there; diffing texts another feature has, as
// the diff's own files are diffed; the code other features draw in views of their own, whose lines
// the diff's keys read as its own; and what code features reach of the diff and the whole-file
// view: a peek, a word's box, inline hints and the pointer resting on a word. And its layout, as a
// screen besides Settings offers it.

import type {
  BoxFrame,
  ComposeOptions,
  Composer,
  ComposerEvents,
  DraftMark,
  OnFile,
  Place,
  Span,
  ThreadView,
} from '@lo/ui/code';

import { type ReactNode, useSyncExternalStore } from 'react';

import { defineSlot } from '../../../window/slots.tsx';
import { drawsCompared } from '../../revisions/window/shared.ts';
import { choiceOf } from '../../settings/window/shared.ts';
import { onViewsShown, showMiddle, viewsShown, type PullTab } from '../../tab/window/shared.ts';
import type { DiffState } from '../contract.ts';
import { FILES_PER_JOB, type FileResult } from '../jobs.ts';
import { layout } from '../settings.ts';
import { codeViewsOf, onCodeRest as onRest, type CodeViewKind, type CodeViews } from './code.ts';
import { changed, explainWith, type Explainer } from './explained.ts';
import { type HunkShown, hunksShown } from './hunks.ts';
import { addCodeElsewhere, type CodeElsewhere } from './elsewhere.ts';
import { problemSays } from './loader.ts';
import { diffJobs } from './main.ts';
import {
  goToThread as goToThreadAt,
  leave,
  showPlace as showCode,
  showThread as showThreadAt,
  type LineOf,
  type ShowHow,
  type ShowWhen,
} from './places.ts';
import { noMore as noMoreSaid } from './spent.ts';
import { drawnFor, loaderOf, onDrawn, onLines, useSnapshot } from './tabs.ts';
import {
  boxesChanged as changedBoxes,
  changed as changedThreads,
  changedEverywhere,
  type DrawnDiff,
  threadWith,
  type Threader,
} from './threads.ts';
import { type AskedThere, dropAsked as dropAskedThere } from './wanted.ts';
import { DIFF_VIEW, WHOLE_VIEW } from './whole.ts';

export type { ShowWhen } from './places.ts';
export type { AskedThere } from './wanted.ts';

export type { CodeFile, CodeViewKind, CodeViews } from './code.ts';

export type { CodeElsewhere } from './elsewhere.ts';

/** The diff's layout, side by side or inline, as a screen besides Settings offers it. */
export const layoutChoice = choiceOf(layout);

export type { ExplainedLines, Explainer } from './explained.ts';
export type { DiffThreads, DrawnDiff, ThreadCounts, ThreadedFile, Threader } from './threads.ts';

/**
 * Over a pull request's tab's diff: a note on what it compares, such as "r3 → r5, since you last
 * looked". A view here draws one line, or nothing while it has nothing to say, and comes and goes in
 * an Open, over which the diff keeps its lines where they are. While the diff is `held`, drawn as it
 * was while the next is on its way, the line stays as it was too, at work, and changes in the frame
 * the next view comes in. Where the next `waits`, for a comment being written, the line says so with
 * what's given, and is there for that alone where it has nothing else to say.
 */
export const notes = defineSlot<{ tab: PullTab; held?: boolean; waits?: ReactNode }>('diff.notes');

/**
 * Shows pull request's tab `tab`'s diff in its middle, as `` ` `` and `~` step to it, such as when
 * the tab opens on it. Says whether the tab has a diff.
 */
export function showDiff(tab: string): boolean {
  return showMiddle(tab, DIFF_VIEW);
}

/** Whether pull request's tab `tab`'s diff is on screen, alone or beside a reading view. */
export function diffOnScreen(tab: string): boolean {
  return viewsShown(tab).includes(DIFF_VIEW);
}

/** Whether pull request's tab `tab`'s code is on screen: its diff, or a file shown whole. */
export function codeOnScreen(tab: string): boolean {
  return diffOnScreen(tab) || viewsShown(tab).includes(WHOLE_VIEW);
}

/** {@link codeOnScreen}, re-rendering as it changes. */
export function useCodeOnScreen(tab: string): boolean {
  return useSyncExternalStore(onViewsShown, () => codeOnScreen(tab));
}

/** Whether pull request's tab `tab`'s diff is drawn, on screen or behind another view. */
export function diffDrawn(tab: string): boolean {
  return drawnFor(tab) !== undefined;
}

/**
 * How many files pull request's tab `tab`'s diff on screen shows, once it can be drawn, with whether
 * GitHub listed only some of them, and whether GitHub couldn't compare it from where it should
 * start, so it shows the pull request's own files until the local copy is ready; re-rendering as
 * that changes. It reads what the status bar reads, the files drawn, so the two agree.
 */
export function useDiffFiles(
  tab: string,
): { readonly count: number; readonly partial: boolean; readonly uncompared: boolean } | undefined {
  const { ready } = useSnapshot(loaderOf(tab));
  return (
    ready && {
      count: ready.entries.length,
      partial: ready.partial,
      uncompared: ready.uncompared,
    }
  );
}

/** What main last said of pull request's tab `tab`'s diff, re-rendering as it changes. */
export function useDiffState(tab: string): DiffState | undefined {
  return useSnapshot(loaderOf(tab)).state;
}

/** What main last said of pull request's tab `tab`'s diff, read once. */
export function diffStateOf(tab: string): DiffState | undefined {
  return loaderOf(tab).snapshot().state;
}

/** Why pull request's tab `tab`'s diff has nothing to draw, where it couldn't be read. */
export function diffFailure(tab: string): string | undefined {
  const { problem, files } = diffStateOf(tab) ?? {};
  return problem && !files ? problemSays(problem) : undefined;
}

/** Calls `listener` each time main says pull request's tab `tab`'s diff anew. Returns a function that stops it. */
export function onDiffState(tab: string, listener: () => void): () => void {
  return loaderOf(tab).subscribe(listener);
}

/**
 * Shows line `line` of the file at `path` in pull request's tab `tab`, as following a reference to
 * code does: in the diff on screen, its cursor on the line, when the comparison has the file;
 * otherwise the file whole, at the head the diff shows, with lines `marked` picked out. Without a
 * line, the file's top. The line and path are on side `side`: the head's, unless it's `old`, the
 * base's, as a definition the syntax index found there is, which shows on the diff's old side, or
 * for a file the comparison leaves alone, which is the same at both, the file whole at the head. The
 * line is of what's on screen, or comes next, unless `of` says which commit it's of: where the diff
 * on screen shows that one, though another is to take its place, it's shown there, and elsewhere the
 * line is found again by what it says. Where the tab was is recorded in its history, so `⌃o` comes
 * back, and focus goes to the code. With code beside a reading view, the line Lands. To `follow`, as
 * the code beside follows what has focus in the reading view, records nothing and leaves focus where
 * it is.
 */
export function showPlace(
  tab: string,
  path: string,
  line: number | undefined,
  marked?: { from: number; to: number },
  side: 'old' | 'new' = 'new',
  how: ShowHow = 'go',
  of?: LineOf,
): void {
  showCode(tab, path, line, marked, side, how, of);
}

export type { LineOf, ShowHow };

/**
 * Pull request's tab `tab`'s code views, the diff and the whole-file view, as code features reach
 * them: which one the keys act on, the file and commit at a place, a peek under a line, a word's
 * box for a card over it, and inline hints, which each view draws with its own marks.
 */
export function codeViews(tab: string): CodeViews {
  return codeViewsOf(tab);
}

/**
 * Calls `listener` each time the pointer rests on a word in a pull request's tab's diff or whole
 * file, on screen, for half a second, and with no place once it leaves the word. Returns a function
 * that stops it.
 */
export function onCodeRest(
  listener: (tab: string, view: CodeViewKind, at: Place | undefined) => void,
): () => void {
  return onRest(listener);
}

/**
 * `@lo/syntax`'s triples over `text` as the file at `path` is highlighted, in the background
 * process, if it can be: for code another feature shows, such as a peek's.
 */
export async function highlightText(
  path: string,
  text: string,
  signal?: AbortSignal,
): Promise<Uint32Array | undefined> {
  const [tokens] = await diffJobs().highlight(
    { files: [{ path, old: null, new: text }] },
    { signal },
  );
  return tokens?.new;
}

/**
 * Gives the diffs what explains their lines, such as each pull request's overview: a diff drawn
 * asks it for the lines explained at the commit its newer side shows, marks them, and opens what
 * each says in a note under them. Returns a function that takes it back.
 */
export function setExplainer(explainer: Explainer): () => void {
  return explainWith(explainer);
}

/** Says the lines explained in tab `tab`'s diff changed, so a diff drawn asks for them again. */
export function explainedChanged(tab: string): void {
  changed(tab);
}

/**
 * Gives the diffs what places and draws their review threads, such as the comments: a diff drawn
 * asks it for its threads, saying what each column shows, has the view draw each under its line,
 * and counts what each file's hold on its header. `za` on a thread opens or collapses it, and
 * `]t` and `[t` walk them. Returns a function that takes it back.
 */
export function setThreader(threader: Threader): () => void {
  return threadWith(threader);
}

/**
 * Gives the diff's keys that read lines the code another feature draws in code views of its own,
 * such as an overview's code blocks: `yy` there copies its lines, with a count or the lines `v`
 * selected, as it copies the diff's. Returns a function that takes it back.
 */
export function setCodeElsewhere(source: CodeElsewhere): () => void {
  return addCodeElsewhere(source);
}

/** Says tab `tab`'s review threads changed, so a diff drawn asks for them again. */
export function threadsChanged(tab: string): void {
  changedThreads(tab);
}

/**
 * Says the comment boxes open in pull request's tab `tab`'s diff changed: another diff that waits
 * for one before it takes the place of the one on screen looks again.
 */
export function boxesChanged(tab: string): void {
  changedBoxes(tab);
}

/** Says how review threads show in code changed: every diff drawn shows them so. */
export function threadsShowChanged(): void {
  changedEverywhere();
}

/** A pull request's tab's diff as it's drawn, where comments are written. */
export interface WritingDiff {
  /** What it draws now, as its review threads are placed on it: its head and its files. */
  drawn(): DrawnDiff;
  /** Whether another is on its way, or ready, to take its place: it stays as it is until then. */
  readonly held: boolean;
  /** The text of a span's lines, as `yy` copies them. */
  lines(span: Span): readonly string[];
  /**
   * File `id`'s rows as a patch's hunks have them, as it's drawn, once its lines are in: GitHub's
   * own hunks, while it's drawn from GitHub's patch; the pull request's own, as near as Lo's diff
   * comes to GitHub's; or every row of the file, as where it's compared with something else than the
   * pull request's base, or hides changes.
   */
  hunks(id: string): readonly HunkShown[] | undefined;
  /** Whether file `id`'s lines are on their way: {@link onDiffLines} says once they aren't. */
  awaits(id: string): boolean;
  /**
   * Opens a comment box with `draft` in it, under a line, the last line of a span, a thread, or a
   * file's header, with `frame` drawn around its editor, and focuses it unless `focus` is false. A
   * box already open there is the one it gives. It throws for a line the diff doesn't draw, as in
   * a file kept out. A box opened as it was before the diff was drawn anew (`kept`) goes under its
   * file's header where the file is drawn without its lines, as one closed as viewed is.
   */
  compose(
    at: Place | Span | { thread: string } | OnFile,
    draft: string,
    on: ComposerEvents,
    frame?: BoxFrame,
    options?: ComposeOptions,
  ): Composer;
  /** Puts file `id`'s header at the top of the screen, with the cursor on it. */
  toTop(id: string): boolean;
  /** Hands keys to the diff's Vim, in Vim's notation, as a key Lo took but had no use for. */
  vim(keys: readonly string[]): void;
  /** Opens or collapses review thread `id`, as the reader asked. Says whether the diff has it. */
  openThread(id: string, open: boolean): boolean;
  /**
   * Beside lines, pins the popover of review thread `id`'s line, as `⏎` does, with focus in it if
   * `focus` says, or else where it is. Says whether there was one to pin (the code view's
   * `pinThread`).
   */
  pinThread(id: string, focus?: boolean): boolean;
  /** The review threads in the popover pinned, by their ids: none while there's none. */
  pinned(): readonly string[];
  /** Whether the threads' popover is pinned, with threads in it or a comment box alone. */
  popoverPinned(): boolean;
  /**
   * The comments not sent its marks show: a new comment's while its box is open, and each draft
   * whose box closed (the code view's `setDrafts`).
   */
  setDrafts(drafts: readonly DraftMark[]): void;
  /**
   * Opens the box of the draft whose mark is on a line, on a file's header (line 0), or on a
   * thread's, as a click on the mark does. Says whether there was one (the code view's `openDraft`).
   */
  openDraft(at: Place | { readonly thread: string }): boolean;
  /** Closes the threads' popover, focus in it going to its line. Says whether one was open. */
  closePopover(): boolean;
  /**
   * The review threads drawn under a line, or under a file's header, by their ids: none while those
   * placed there wait to come (the code view's `threadsDrawn`).
   */
  threadsDrawn(at: Place | OnFile): readonly string[];
  /**
   * The reader acted on review thread `id` by a write that will change it: what next comes under
   * its line is their doing, until the function returned is called (the code view's
   * `claimThread`). One that isn't drawn comes `at` its line.
   */
  claimThread(id: string, at?: ThreadView['at']): () => void;
  /** Whether focus is in it. */
  hasFocus(): boolean;
  /**
   * Whether it's seen: not while it's drawn unseen, until it's laid out, over the diff or the view it
   * takes the place of.
   */
  seen(): boolean;
}

/** Pull request's tab `tab`'s diff while it's drawn, where comments are written. */
export function writingDiff(tab: string): WritingDiff | undefined {
  const drawn = drawnFor(tab);
  const threaded = drawn?.threaded;
  if (!drawn || !threaded) return undefined;
  const { view } = drawn;
  return {
    drawn: threaded,
    held: drawn.held,
    lines: (span) => view.lines(span),
    hunks(id) {
      const shown = drawn.shownAs?.(id);
      if (!shown) return undefined;
      const { comparison, compareFrom, files } = threaded();
      const own =
        comparison === null &&
        (shown.from === 'github' ||
          (compareFrom === null &&
            files.find((each) => each.id === id)?.since === false &&
            shown.whitespace &&
            !shown.diff.approximate));
      return hunksShown(shown.diff, !own);
    },
    awaits: (id) => drawn.awaits(id),
    compose: (at, draft, on, frame, options) => view.compose(at, draft, on, frame, options),
    toTop: (id) => drawn.toTop(id),
    vim: (typed) => view.passKeys(typed),
    openThread: (id, open) => view.openThread(id, open),
    pinThread: (id, focus) => view.pinThread(id, focus),
    pinned: () => view.pinned(),
    popoverPinned: () => view.popoverPinned(),
    setDrafts: (drafts) => view.setDrafts(drafts),
    openDraft: (at) => view.openDraft(at),
    closePopover: () => view.closePopover(),
    threadsDrawn: (at) => view.threadsDrawn(at),
    claimThread: (id, at) => view.claimThread(id, at),
    hasFocus: () => drawn.hasFocus(),
    seen: () => drawn.seen(),
  };
}

/**
 * Calls `listener` with a pull request's tab's id each time its diff is drawn, or shown again, one
 * that gives way to another on its way too. Returns a function that stops it.
 */
export function onDiffShown(listener: (tab: string) => void): () => void {
  return onDrawn(listener);
}

/**
 * Calls `listener` with a pull request's tab's id each time its diff is drawn, or shown again, of
 * what the tab compares now: not one that gives way to another on its way, as {@link onDiffShown}
 * tells of too. Returns a function that stops it.
 */
export function onDiffDrawn(listener: (tab: string) => void): () => void {
  return onDrawn((tab) => {
    if (!drawnFor(tab)?.held && drawsCompared(tab)) listener(tab);
  });
}

/**
 * Calls `listener` with a pull request's tab's id each time which lines its diff on screen draws
 * changes: as those of files on their way come, or can't be read, or a file opens. It's said before
 * they're drawn, or after, in the same task. Returns a function that stops it.
 */
export function onDiffLines(listener: (tab: string) => void): () => void {
  return onLines(listener);
}

/**
 * Shows review thread `thread` in pull request's tab `tab`'s diff, as the threads panel does: opens
 * it and puts its line at the top of the screen, a jump `⌃o` comes back from. Focus stays where it
 * is, but with code beside, focus in either view goes to the code, unless it `stays`, as in a list
 * there. `when` says when: `now`, in the diff on screen, saying whether it has the thread; `drawn`,
 * once the diff is drawn anew, as when another comparison that shows it is coming; or `both`, now
 * and again if the diff is drawn anew, as when a comparison that was coming is called off. A diff
 * not on screen comes on screen and shows it once it's drawn with it. What waits is dropped once
 * the reader does anything else. Something `asked` of the thread there, such as a reply, is told as
 * it shows, and waits for it where the diff on screen has yet to place it.
 */
export function showThread(
  tab: string,
  thread: string,
  when: ShowWhen = 'now',
  asked?: AskedThere,
  stays = false,
): boolean {
  return showThreadAt(tab, thread, when, asked, stays);
}

/** Puts where the reader is in the history, as a jump does first: before one to another revision. */
export function recordHere(): void {
  leave();
}

/** What {@link showThread} was `asked` in tab `tab` is given up: the diff no longer waits for it. */
export function dropAsked(tab: string, asked: AskedThere): void {
  dropAskedThere(tab, asked);
}

/**
 * Shows review thread `thread` in pull request's tab `tab`'s diff as a link to code does, opened:
 * to `go` puts its line at the top of the screen, the cursor on it and focus in the code, a jump
 * `⌃o` comes back from; to `follow`, as the code beside a reading view follows what has focus
 * there, brings it on screen if it's off it, records nothing and leaves focus where it is. With
 * code beside, its line Lands. A diff not on screen comes on screen and shows it once it's drawn
 * with it. Says whether the diff on screen has the thread; to `follow`, whether there's a diff on
 * screen to follow it in.
 */
export function goToThread(tab: string, thread: string, how: ShowHow = 'go'): boolean {
  return goToThreadAt(tab, thread, how);
}

/** Says there's no more of `what` that way, as the diff's keys do: "No more changes below". */
export function noMore(what: string, forward: boolean): string {
  return noMoreSaid(what, forward);
}

/**
 * A file `diffTexts` diffed: its line and word diff and each side's highlighting, or why it
 * couldn't be.
 */
export type DiffedText = FileResult;

/** How long one file's diff may take before it settles for a coarser one, in milliseconds. */
const TEXTS_BUDGET = 5000;

/**
 * Diffs texts another feature has, in the background process, as the diff's own files are: each
 * file's line and word diff from `old` to `new`, `null` for a side it isn't on, both sides
 * highlighted as `path` says unless `highlight` is false, in the order given. Changes to whitespace
 * alone show, as GitHub shows them. Stopped once `signal` aborts.
 */
export async function diffTexts(
  files: readonly { path: string; old: string | null; new: string | null }[],
  signal?: AbortSignal,
  { highlight = true }: { readonly highlight?: boolean } = {},
): Promise<DiffedText[]> {
  const results: DiffedText[] = [];
  for (let at = 0; at < files.length; at += FILES_PER_JOB) {
    const batch = files
      .slice(at, at + FILES_PER_JOB)
      .map((file) => ({ kind: 'texts' as const, ...file }));
    results.push(
      ...(await diffJobs().files(
        { files: batch, whitespace: true, highlight, budget: TEXTS_BUDGET },
        { signal },
      )),
    );
  }
  return results;
}
