// Each pull request's tab's diff in the window: its loader, made the first time anything asks for
// it, fed what main says, and stopped as the tab closes; the view drawn of it while the diff is on
// screen, which the keys act on; and what it shows once it's drawn again, when something asks for
// a place in it while another middle view is on screen.

import type { Target } from '@lo/ui/commands';
import type { DiffView, Place } from '@lo/ui/code';
import { useCallback, useSyncExternalStore } from 'react';

import { orderIn, orderModeOf } from '../../tree/window/shared.ts';
import type { DiffState } from '../contract.ts';
import { Loader, type Shown, type Snapshot } from './loader.ts';
import { diffJobs, main } from './main.ts';
import { type DrawnDiff, threader } from './threads.ts';

const loaders = new Map<string, Loader>();

/** Places to show in each tab's diff once it's drawn: see {@link revealWhenDrawn}. */
const reveals = new Map<string, Reveal>();

/** The diff of tab `id`, its loader made and told what main has the first time it's asked for. */
export function loaderOf(id: string): Loader {
  let loader = loaders.get(id);
  if (loader) return loader;
  const made = new Loader({
    texts: (input) => main().texts({ id, ...input }),
    files: (input, signal) => diffJobs().files(input, { signal }),
    moves: (input, signal) => diffJobs().moves(input, { signal }),
    highlight: (input, signal) => diffJobs().highlight(input, { signal }),
    order: (changes) => orderIn(changes, orderModeOf()),
    writing: () => (threader()?.written?.(id) ?? []).length > 0,
    log: (message, error) => console.error(message, error),
  });
  loader = made;
  loaders.set(id, made);
  main()
    .versions({ id })
    .then((state) => {
      // Unless what the topic said came first, and is newer.
      if (state && !made.snapshot().state) made.take(state);
    })
    .catch((error: unknown) => console.error("Lo couldn't ask about a tab's diff:", error));
  return made;
}

/** What `loader` has to draw, re-rendering when it changes. */
export function useSnapshot(loader: Loader): Snapshot {
  const subscribe = useCallback((listener: () => void) => loader.subscribe(listener), [loader]);
  return useSyncExternalStore(subscribe, () => loader.snapshot());
}

/** Takes what main says of a tab's diff. */
export function takeState(state: DiffState): void {
  loaderOf(state.id).take(state);
}

/** Stops the diffs of tabs that closed: those not in `open`. */
export function keepOnly(open: ReadonlySet<string>): void {
  for (const [id, loader] of loaders) {
    if (open.has(id)) continue;
    loader.stop();
    loaders.delete(id);
  }
  for (const id of reveals.keys()) if (!open.has(id)) reveals.delete(id);
}

/** A diff view drawn for a tab, while the tab is on screen. */
export interface Drawn {
  readonly view: DiffView;
  /** What its files are of: the tab's own loader, or once that loads what's next, what it kept. */
  readonly loader: Loader;
  /**
   * Whether it's held: what it shows gives way to what the tab's loader has, once that's ready to
   * take its place.
   */
  readonly held: boolean;
  /** The tab it's drawn for. */
  readonly tab: string;
  /** The pull request it shows. */
  readonly pull: { owner: string; repo: string; number: number };
  /** Its files' ids, in the order it shows them. */
  readonly order: readonly string[];
  /** What it draws, as review threads are placed on it and comments written in it. */
  readonly threaded?: (() => DrawnDiff) | undefined;
  /**
   * What file `id` is drawn from, while it shows its lines: GitHub's patch still, for one whose
   * lines from the local copy have come and wait until the reader isn't looking at it.
   */
  readonly shownAs?: ((id: string) => Shown | undefined) | undefined;
  /**
   * The lines of file `id`, while it shows them, to find those it shows in another diff by: all of
   * them once they've come, though they wait and it shows GitHub's patch still, which leaves some out.
   */
  readonly linesOf?: ((id: string) => Shown | undefined) | undefined;
  /** Whether file `id`'s lines are on their way: its first, or a large one's asked for. */
  awaits(id: string): boolean;
  /** The reader opened or closed a file: how it starts out is theirs to say now. */
  acted(file: string): void;
  /**
   * The reader goes into a file, as from moved code: it's acted on, as for a key on it, and a file
   * kept out whose lines have come, as the local copy's do, takes them now.
   */
  enter(file: string): void;
  /**
   * What's known of moved code on line `at` that the view doesn't show: it's `found`, its labels
   * waiting for the reader to move; or there may be some, still `looking`.
   */
  movesOn(at: Place): 'found' | 'looking' | undefined;
  /** Shows the moved code found on line `at` that waits, as the reader asks for it there. */
  showMovesOn(at: Place): void;
  /**
   * Puts file `id`'s header at the top of the screen, with the cursor on it, as the tree asks: a
   * jump, which lands there however the file shows, kept out, closed or still coming, and however
   * near the end it is. Says whether the view has the file.
   */
  toTop(id: string): boolean;
  /**
   * The reader marked file `id` viewed (`viewed`), or cleared its mark, here: marked, it closes at
   * once and the cursor goes to `next`'s header, which stays where it is on screen if it's there
   * and otherwise comes to the top; cleared, it opens, and what's on screen stays. Either way how
   * it shows is the reader's from now on.
   */
  viewedHere(id: string, viewed: boolean, next: string | undefined): void;
  /** Whether focus is in it. */
  hasFocus(): boolean;
  /** Whether it's seen: not while it's drawn unseen, until it's laid out, over what it replaces. */
  seen(): boolean;
}

const drawn = new Map<string, Drawn>();

/** The view drawn for tab `id`, if it's drawn. */
export function drawnFor(id: string): Drawn | undefined {
  return drawn.get(id);
}

/**
 * The files on screen in tab `id`'s diff, while it's drawn, with all that was worked out of them:
 * what the reader's keys act on, though the tab's loader is on what's next. While it isn't drawn,
 * the tab's own.
 */
export function filesOn(id: string): Loader {
  return drawnFor(id)?.loader ?? loaderOf(id);
}

/**
 * The files tab `id`'s diff draws: those on screen, or, behind another middle view, those it goes on
 * with though the tab's loader is on what's next, which it shows as it comes back. None for one
 * that's neither.
 */
export function filesDrawn(id: string): Loader | undefined {
  return drawnFor(id)?.loader ?? loaderOf(id).held();
}

/**
 * Whether tab `id`'s diff, on screen or behind another middle view, gives way to one of other lines:
 * of another head, or of another comparison. One held that only starts elsewhere has the same lines
 * on its newer side.
 */
export function givesWay(id: string): boolean {
  const files = filesDrawn(id);
  if (!files || files === loaderOf(id)) return false;
  const { ready } = files.snapshot();
  const { state } = loaderOf(id).snapshot();
  return ready?.at !== state?.at || ready?.comparison !== state?.comparison;
}

const drawnListeners = new Set<(id: string) => void>();

/**
 * Calls `listener` with a tab's id each time a view is drawn for it, or shown again. Returns a
 * function that stops it.
 */
export function onDrawn(listener: (id: string) => void): () => void {
  drawnListeners.add(listener);
  return () => {
    drawnListeners.delete(listener);
  };
}

const linesListeners = new Set<(id: string) => void>();

/**
 * Calls `listener` with a tab's id each time its diff on screen draws lines it didn't, those of
 * files on their way or asked for as they come, or of a file as it opens, and as it turns out it
 * won't, as where they can't be read. Returns a function that stops it.
 */
export function onLines(listener: (id: string) => void): () => void {
  linesListeners.add(listener);
  return () => {
    linesListeners.delete(listener);
  };
}

/** Says which lines tab `id`'s diff draws changed, or is about to, as this task ends. */
export function linesCame(id: string): void {
  for (const listener of linesListeners) listener(id);
}

/** Records the view drawn for tab `id`. Returns a function that forgets it, as it goes. */
export function setDrawn(id: string, view: Drawn): () => void {
  drawn.set(id, view);
  for (const listener of drawnListeners) listener(id);
  return () => {
    if (drawn.get(id) === view) drawn.delete(id);
  };
}

/**
 * A place to show in a tab's diff once it's drawn, and whether focus goes there too. A file asked for
 * (`top`), as the tree does, comes to the top of the screen, as `Drawn.toTop` puts it.
 */
export interface Reveal {
  readonly target: Target;
  readonly focus: boolean;
  readonly top?: boolean | undefined;
}

/**
 * Shows `reveal`'s place in tab `id`'s diff once it's drawn: for a place asked for while another
 * middle view is on screen, such as `⌃o` back from a whole file. The newest asked for wins.
 */
export function revealWhenDrawn(id: string, reveal: Reveal): void {
  reveals.set(id, reveal);
}

/** The place tab `id`'s diff is to show as it's drawn, if one was asked for. */
export function revealWaiting(id: string): Target | undefined {
  return reveals.get(id)?.target;
}

/** The place to show in tab `id`'s diff as it's drawn, if one was asked for, once. */
export function takeReveal(id: string): Reveal | undefined {
  const reveal = reveals.get(id);
  reveals.delete(id);
  return reveal;
}
