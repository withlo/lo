// What code features reach of a pull request's tab's code views, the diff and the whole-file view,
// without driving either: a peek under a line, where a word is drawn, inline hints, which each view
// draws beside the marks it has of its own, the pointer resting on a word, and what file and commit
// a place in them is on, as the code port names them.

import type { Side } from '@lo/ui/commands';
import type { Anchor, HintMark, PeekFrame, PeekView, Place } from '@lo/ui/code';

import { here, registry } from '../../../window/commands/registry.ts';
import { comparedHere } from '../../revisions/window/shared.ts';
import { tabState } from '../../tab/window/shared.ts';
import { pathOf } from '../../tree/window/shared.ts';
import type { FileVersions } from '../contract.ts';
import type { LinesOf } from './carried.ts';
import type { Loader } from './loader.ts';
import { linesNow } from './same.ts';
import { drawnFor, filesOn } from './tabs.ts';
import { changeAt, changedIn, known, opened, pathIn, reads, wholeDrawn } from './whole.ts';

/** Which of a tab's code views: the diff, or the file whole. */
export type CodeViewKind = 'diff' | 'file';

/** A file of a code view at a place, as the code port names it. */
export interface CodeFile {
  /** Its path on the place's side, as text. */
  readonly path: string;
  /** The commit that side shows, whose tree the code port reads: none until it's known. */
  readonly commit: string | undefined;
  /** How the comparison on screen changes it, if it does. */
  readonly change: FileVersions['change'] | undefined;
}

/** The hints each tab's views draw, which each merges with the marks it has of its own. */
export const hintsShown = tabState<{
  readonly diff: readonly HintMark[];
  readonly file: readonly HintMark[];
}>(() => ({ diff: [], file: [] }));

const rests = new Set<(tab: string, view: CodeViewKind, at: Place | undefined) => void>();

/** Tells those listening that the pointer rested on a word in a view of `tab`, or left it. */
export function restedIn(tab: string, view: CodeViewKind, at: Place | undefined): void {
  for (const listener of rests) listener(tab, view, at);
}

/**
 * Calls `listener` each time the pointer rests on a word in a tab's code views for half a second,
 * and with no place once it leaves it. Returns a function that stops it.
 */
export function onCodeRest(
  listener: (tab: string, view: CodeViewKind, at: Place | undefined) => void,
): () => void {
  rests.add(listener);
  return () => {
    rests.delete(listener);
  };
}

/**
 * The commit side `side` of tab `tab`'s diff shows, as it's drawn, if it's known yet: of `files`,
 * those its keys act on unless others are given.
 */
export function commitOf(
  tab: string,
  side: Side,
  files: Loader = filesOn(tab),
): string | undefined {
  const { state } = files.snapshot();
  if (!state?.at) return undefined;
  if (side === 'new') return state.at;
  // Two revisions compared: the older one's head, as far as that's known of those `files`. From the
  // base, the head's start isn't the window's to know.
  if (state.comparison !== null) {
    return files === filesOn(tab) ? (comparedHere(tab)?.from ?? undefined) : undefined;
  }
  return state.start ?? undefined;
}

/** The view of `kind` in tab `tab`, as the keys act on it, if it's drawn. */
function viewOf(tab: string, kind: CodeViewKind) {
  if (kind === 'file') return wholeDrawn(tab)?.view();
  return drawnFor(tab)?.view;
}

/** Where `at`, a place in the lines `was`, is in `now`: nowhere unless its line is there as it was. */
function placeIn<At extends { readonly line: number }>(
  at: At,
  was: readonly string[] | undefined,
  now: readonly string[] | undefined,
): At | undefined {
  const line = was && now && linesNow(was, now, at.line);
  return line === undefined ? undefined : { ...at, line };
}

/**
 * Has the hints of tab `tab`'s diff go with their lines into another, which has them until its own
 * come: from the lines `was` gives, where they're known, to those `now` does.
 */
export function moveHints(tab: string, was: LinesOf | undefined, now: LinesOf): void {
  hintsShown.update(tab, (shown) => {
    if (shown.diff.length === 0) return shown;
    const diff = shown.diff.flatMap((hint) => {
      const { file, side } = hint.at;
      const at = placeIn(hint.at, was?.(file, side), now(file, side));
      return at ? [{ ...hint, at }] : [];
    });
    return { ...shown, diff };
  });
}

/**
 * The lines of `at`'s side of its file, as `kind` of tab `tab` shows them, if it has them all: among
 * some of them, as GitHub's patch has, one could be taken for another that says the same.
 */
function linesAt(tab: string, kind: CodeViewKind, at: Place): readonly string[] | undefined {
  if (kind === 'diff') {
    const shown = drawnFor(tab)?.linesOf?.(at.file);
    return shown?.gaps.length === 0 ? shown.lines[at.side] : undefined;
  }
  const [open, content] = [opened.get(tab), reads.get(tab)?.content];
  const shows = open?.id === at.file && open.version === at.side;
  return shows && content?.kind === 'text' ? content.lines : undefined;
}

/** A pull request's tab's code views, as code features reach them. */
export interface CodeViews {
  /** The code view keys act on: the file whole while it's on screen, else the diff, if drawn. */
  onScreen(): CodeViewKind | undefined;
  /** The file at `at`, on its side: its path there, the commit that side shows, how it changed. */
  fileAt(at: Place): CodeFile | undefined;
  /**
   * Whether the comparison on screen shows the file at `path` on side `side`, so going to a place
   * in it goes into the diff, not to the file whole.
   */
  inDiff(path: string, side: Side): boolean;
  /** The ids of the files on screen in `view`, first to last, with their lines on the head's side. */
  newOnScreen(view: CodeViewKind): readonly { readonly file: string; readonly lines: number }[];
  /**
   * Keeps hold of the line at `at` in `view`, for an answer that takes a while: what it gives says
   * where the line is by then, whatever pushes came in between, or nothing where it isn't there as
   * it was.
   */
  track(view: CodeViewKind, at: Place): () => Place | undefined;
  /** Shows `peek` under the line at `at` in `view`, or closes it: the view's `peek`. */
  peek(view: CodeViewKind, at: Place, peek: PeekView | undefined, frame?: PeekFrame): boolean;
  /** Where the word at `at` is drawn in `view`, for a card over it. */
  anchor(view: CodeViewKind, at: Place): Anchor | undefined;
  /** Replaces the inline hints `view` draws, beside the marks it has of its own. */
  setHints(view: CodeViewKind, hints: readonly HintMark[]): void;
  /**
   * Moves `view`'s cursor to `at`, on screen, and focuses it: a jump the reader asked for, so where
   * the tab was is recorded in its history first. Says whether the view has the place.
   */
  go(view: CodeViewKind, at: Place): boolean;
}

/** Tab `tab`'s code views, as code features reach them. */
export function codeViewsOf(tab: string): CodeViews {
  return {
    onScreen() {
      if (wholeDrawn(tab)) return opened.get(tab) ? 'file' : undefined;
      return drawnFor(tab) ? 'diff' : undefined;
    },
    fileAt(at) {
      const loader = filesOn(tab);
      const key = loader.ids.keyOf(at.file);
      if (key === undefined) return undefined;
      const change = changedIn(loader.snapshot().state?.files, key);
      const path = pathIn(change, at.side, () => known.get(tab).get(key) ?? pathOf(tab, key));
      // The code port takes a path as text: one whose bytes aren't UTF-8 it can't name.
      if (path.hex !== undefined) return undefined;
      return { path: path.text, commit: commitOf(tab, at.side), change: change?.change };
    },
    inDiff(path, side) {
      const change = changeAt(filesOn(tab).snapshot().state?.files, path, side);
      if (!change) return false;
      return side === 'new' ? change.change !== 'deleted' : change.change !== 'added';
    },
    newOnScreen(view) {
      if (view === 'file') {
        const open = opened.get(tab);
        const content = reads.get(tab)?.content;
        if (open?.version !== 'new' || content?.kind !== 'text') return [];
        return [{ file: open.id, lines: content.lines.length }];
      }
      const drawn = drawnFor(tab);
      if (!drawn) return [];
      return drawn.view.filesOnScreen().flatMap((file) => {
        const lines = drawn.loader.shown(file)?.lines.new.length ?? 0;
        return lines > 0 ? [{ file, lines }] : [];
      });
    },
    track(view, at) {
      const [commit, was] = [commitOf(tab, at.side), linesAt(tab, view, at)];
      // A line's number stays while its commit does.
      return () =>
        commitOf(tab, at.side) === commit ? at : placeIn(at, was, linesAt(tab, view, at));
    },
    peek: (view, at, peek, frame) => viewOf(tab, view)?.peek(at, peek, frame) ?? false,
    anchor: (view, at) => viewOf(tab, view)?.anchor(at),
    setHints(view, hints) {
      hintsShown.update(tab, (shown) => ({ ...shown, [view]: hints }));
    },
    go(view, at) {
      const code = viewOf(tab, view);
      if (!code) return false;
      const from = here();
      if (from) registry().history.record(from);
      if (!code.reveal({ kind: 'line', at })) return false;
      code.focus();
      return true;
    },
  };
}
