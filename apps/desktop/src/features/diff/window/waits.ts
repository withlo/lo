// What a tab's next diff waits for once it's ready, before it takes the place of the one on screen:
// nothing the reader is at is taken from under them. That's a comment being written on lines it
// doesn't have, until GitHub has that, or it's closed; code they've selected, until nothing is; a
// thread they've opened in its popover, until it's closed; the lines of the files they're at; their
// hands (`hands.ts`), in the middle of a press, a drag, an input method's word or a shortcut of
// several keys, whose last could be another's alone; a dialog, a menu or a popover that's open, which
// is about the diff they see, and a command chosen in one, which runs a moment after it closes; and
// for a second at most, what a key held down or the wheel moves. What they ask for doesn't wait for
// code they'd selected, or a thread they'd opened, before they asked: that's done with. As it waits,
// they can have it at once by `⌘R`, by the note over the diff, or by asking for its revision or for
// something only it has, but not from under their hands, or a dialog other than the one they ask in.

import type { DiffView } from '@lo/ui/code';
import { KEY_EVENT, type Target } from '@lo/ui/commands';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { isOver, onOver, registry } from '../../../window/commands/registry.ts';
import { handsFull, handsMove, onHands } from '../../../window/hands.ts';
import { onShowNow, showsNow } from '../../revisions/window/shared.ts';
import { onAsksForDiff } from '../../tab/window/shared.ts';
import { diffOf } from './drawing.ts';
import { places } from './kept.ts';
import type { Entry, Loader, Ready } from './loader.ts';
import { drawnFor, revealWaiting } from './tabs.ts';
import { type DrawnDiff, onBoxes, threader } from './threads.ts';
import { drawnName, onWanted, wantedIn } from './wanted.ts';

/**
 * What the next diff waits for: a `comment` being written on lines it doesn't have; a `selection` of
 * code; a `thread` open in its popover; the `lines` of a file the reader is at, on their way; their
 * `hands`, in the middle of something; what's open `over` the view; or what's on screen `moving` by a
 * key held down or the wheel.
 */
export type Wait = 'comment' | 'selection' | 'thread' | 'lines' | 'hands' | 'over' | 'moving';

/** What may be waited for as long as the reader likes, so there's a way to have the next at once. */
export const LASTING: ReadonlySet<Wait> = new Set<Wait>([
  'comment',
  'selection',
  'thread',
  'lines',
]);

/** How long the next diff waits for what's moving on screen, at most, in milliseconds. */
const MOVING_LIMIT = 1_000;

/** What would take the place of the diff on screen. */
export interface Next {
  /** What it is, by its key: a view, or that there's none to draw, and why. */
  readonly key: string;
  /** Its files, ready to draw, or nothing where there's no view to draw. */
  readonly files: { readonly ready: Ready; readonly entries: readonly Entry[] } | undefined;
}

/** The file `target` is in, when it's in one. */
export function fileOf(target: Target | undefined): string | undefined {
  if (target?.kind === 'line') return target.at.file;
  if (target?.kind === 'header' || target?.kind === 'file') return target.file;
  return undefined;
}

/** The file of `entries` at `path`, by its path or its old one. */
export function fileAt(path: string | undefined, entries: readonly Entry[]): string | undefined {
  if (path === undefined) return undefined;
  const own = entries.find(({ versions }) => versions.path.text === path);
  return (own ?? entries.find(({ versions }) => versions.previous?.text === path))?.id;
}

/**
 * The files of `entries` the reader comes to in tab `tab`'s diff, the one at the top of the screen
 * first: that of a thread, a place or a comment box asked for, and, unless the view that shows them
 * is `drawn`, where they are, or were as it went from the screen, and those of the comment boxes
 * open in it, which open in the next as it's drawn.
 */
export function comesTo(tab: string, entries: readonly Entry[], drawn: boolean): string[] {
  const wanted = wantedIn(tab);
  const files = [
    fileOf(revealWaiting(tab)),
    wanted?.kind === 'thread'
      ? fileAt(threader()?.pathOf?.(tab, wanted.thread), entries)
      : fileOf(wanted?.target),
    fileAt(threader()?.sought?.(tab), entries),
  ];
  if (!drawn) {
    const view = drawnFor(tab)?.view;
    const place = view
      ? { viewport: view.viewport(), cursor: view.keyState().target }
      : places.get(tab)?.place;
    files.push(fileOf(place?.viewport.at), fileOf(place?.cursor));
    for (const path of threader()?.written?.(tab) ?? []) files.push(fileAt(path, entries));
  }
  return files.filter((file) => file !== undefined);
}

/** What the reader does that may end what's selected, or open or close a thread: each as it starts. */
const DOES = [KEY_EVENT, 'pointerdown', 'focusin'] as const;

/**
 * Calls `listener` once each key the reader presses, or shortcut, or press of the pointer has done
 * what it does as it starts, or a shortcut's first keys are dropped; as focus moves, by whatever
 * moves it; and as the window is left, which drops Vim's. Returns a function that stops it.
 */
function onDone(listener: () => void): () => void {
  const done = () => setTimeout(listener);
  for (const type of DOES) window.addEventListener(type, done, true);
  window.addEventListener('blur', done);
  return () => {
    for (const type of DOES) window.removeEventListener(type, done, true);
    window.removeEventListener('blur', done);
  };
}

/**
 * Whether the reader asked for something in tab `tab` that the diff on screen, as `loader` kept it,
 * doesn't have: a thread, or a place in another comparison, which the next is to show. A place the
 * code beside a reading view only follows to isn't asked for.
 */
function askedOfNext(tab: string, loader: Loader): boolean {
  const wanted = wantedIn(tab);
  if (wanted?.kind === 'thread') return threader()?.has?.(tab, wanted.thread) !== true;
  if (!wanted || wanted.follows) return false;
  const { held } = loader.snapshot();
  return held !== undefined && wanted.left === drawnName(held.at, held.comparison);
}

/**
 * Whether the reader has typed the first keys of a shortcut, or of one of Vim's commands in tab
 * `tab`'s diff.
 */
function halfTyped(tab: string): boolean {
  return registry().isPending() || drawnFor(tab)?.view.keyState().pending === true;
}

/** What the reader has in hand in a tab's diff on screen: code they selected, and a thread open. */
interface InHand {
  readonly view: DiffView;
  readonly selected: string | undefined;
  /** The threads of the popover they opened. */
  readonly threads: readonly string[];
}

/** What the reader has in hand in tab `tab`'s diff on screen, if there's one. */
function inHand(tab: string): InHand | undefined {
  const view = drawnFor(tab)?.view;
  return view && { view, selected: view.selected(), threads: view.pinned() };
}

/** What the reader has in hand `now` of what they `had`: not what they've let go of meanwhile. */
function stillIn(had: InHand | undefined, now: InHand | undefined): InHand | undefined {
  if (!had || had.view !== now?.view) return undefined;
  const { view, selected, threads } = now;
  return {
    view,
    selected: selected === had.selected ? selected : undefined,
    // One that comes in the popover by itself is no other popover.
    threads: threads.some((thread) => had.threads.includes(thread)) ? threads : [],
  };
}

/**
 * What of what the reader has in hand in tab `tab` the next diff waits for: nothing they `had` as they
 * asked for it.
 */
function waitsForHand(tab: string, had: InHand | undefined): Wait | undefined {
  const now = inHand(tab);
  if (!now) return undefined;
  const { selected, threads = [] } = stillIn(had, now) ?? {};
  if (now.selected !== selected) return 'selection';
  // With a comment box open in the thread's popover, that goes across, and the thread with it.
  const writes = (threader()?.written?.(tab) ?? []).length > 0;
  return now.threads.length > threads.length && !writes ? 'thread' : undefined;
}

/**
 * What tab `tab`'s `next` diff, ready in `loader`, waits for now. The reader asked for it as it waited
 * where it's `named`; it has waited for what's moving for long enough where it's `past` that;
 * something is open `over` the view; and they `had` that in hand as they last asked for another. A
 * diff that isn't `shown` takes nothing from under the reader.
 */
function waitsFor(
  tab: string,
  loader: Loader,
  { files }: Next,
  {
    named,
    past,
    over,
    shown,
    had,
  }: Record<'named' | 'past' | 'over' | 'shown', boolean> & { readonly had: InHand | undefined },
): Wait | undefined {
  const at = loader.snapshot().state?.at;
  const now = typeof at === 'string' && showsNow(tab, at);
  const asked = named || now;
  // Where there's nothing to draw, as where it can't be read, a comment holds what says so.
  const drawn = files ? diffOf(files.ready, files.entries, loader) : NOTHING;
  const seeks = files !== undefined && askedOfNext(tab, loader);
  if (!asked && !seeks && threader()?.keeps?.(tab, drawn)) return 'comment';
  const has = files && shown && !asked && !seeks ? waitsForHand(tab, had) : undefined;
  if (has) return has;
  const comes = named || !files ? [] : comesTo(tab, files.entries, false);
  if (comes.some((file) => loader.awaits(file))) return 'lines';
  if (!shown) return undefined;
  if (handsFull() || halfTyped(tab)) return 'hands';
  // Asked for in what's open, as in the review's dialog, it comes under that.
  if (!now && over) return 'over';
  return !asked && !past && handsMove() ? 'moving' : undefined;
}

/**
 * Says, while `watched`, whether something is open over the view, or was until a moment ago: what's
 * chosen in a menu or the palette runs once that has closed, on the diff it was chosen in. Calls
 * `ended` as that's over.
 */
function useOver(watched: boolean, ended: () => void): () => boolean {
  const open = useRef(false);
  useLayoutEffect(() => {
    if (!watched) return undefined;
    let ends: ReturnType<typeof setTimeout> | undefined;
    const hear = () => {
      if (isOver()) {
        open.current = true;
        clearTimeout(ends);
        ends = undefined;
      } else if (open.current) {
        ends ??= setTimeout(() => {
          ends = undefined;
          open.current = false;
          ended();
        });
      }
    };
    hear();
    const stop = onOver(hear);
    return () => {
      stop();
      clearTimeout(ends);
      open.current = false;
    };
  }, [watched, ended]);
  return () => open.current || isOver();
}

/**
 * What tab `tab`'s `next` diff, ready in `loader`, waits for, while there's one to come in place of
 * the one on screen, and what shows it at once, but from under the reader's hands or something open.
 */
export function useWait(
  tab: string,
  loader: Loader,
  next: Next | undefined,
  shown: boolean,
): { readonly waits: Wait | undefined; readonly show: () => void } {
  /** The one the reader asked for as it waited, by its key. */
  const [named, setNamed] = useState<string>();
  /** The one that has waited for what's moving for as long as it does, by its key. */
  const [past, setPast] = useState<string>();
  const [, look] = useReducer((count: number) => count + 1, 0);
  const isOpen = useOver(next !== undefined && shown, look);
  /** What they had in hand as they last asked for another diff, for as long as they have it. */
  const had = useRef<InHand>(undefined);
  const hear = useCallback(
    (listener: () => void) => {
      const looks = () => {
        if (had.current) had.current = stillIn(had.current, inHand(tab));
        listener();
      };
      const hearing = [
        onAsksForDiff((asked) => {
          if (asked !== tab) return;
          had.current = inHand(tab);
          listener();
        }),
        onBoxes(tab, looks),
        onWanted(looks),
        onShowNow(looks),
        onHands(looks),
        onDone(looks),
      ];
      return () => {
        for (const unhear of hearing) unhear();
      };
    },
    [tab],
  );
  const waits = useSyncExternalStore(hear, () => {
    if (!next) return undefined;
    return waitsFor(tab, loader, next, {
      named: named === next.key,
      past: past === next.key,
      over: isOpen(),
      shown,
      had: had.current,
    });
  });
  const key = next?.key;
  // What moves to a file whose lines are on their way is moving still.
  const moved = useRef(false);
  const moves = waits === 'moving' || (waits === 'lines' && moved.current);
  useEffect(() => {
    moved.current = moves;
    if (!moves) return undefined;
    const timer = setTimeout(() => setPast(key), MOVING_LIMIT);
    return () => clearTimeout(timer);
  }, [moves, key]);
  // Once it's drawn, another like it waits again.
  const none = next === undefined;
  useEffect(() => {
    if (!none) return;
    setNamed(undefined);
    setPast(undefined);
  }, [none]);
  const show = useCallback(() => setNamed(key), [key]);
  return { waits, show };
}

/** A diff with no files. */
const NOTHING: DrawnDiff = { at: '', comparison: null, compareFrom: null, start: null, files: [] };
