// What a tab's next diff waits for once it's ready, before it takes the place of the one on screen:
// nothing the reader is at is taken from under them. That's a comment being written on lines it
// doesn't have, until GitHub has that, or it's closed; lines they've selected that it doesn't have
// as they are, until nothing is, or a part of one, as a word, until that's out of sight; a thread
// open in its popover that it doesn't have, or a peek, until that's closed; the lines of the files
// they're at; their hands (`hands.ts`), in the middle of a press, a drag, an input method's word or
// a shortcut of several keys, whose last could be another's alone; a dialog, a menu or a popover
// that's open, which is about the diff they see, and a command chosen in one, which runs a moment
// after it closes; and for a second at most, what a key held down or the wheel moves. They can have
// it at once by `⌘R`, by the note over the diff, or by asking for its revision or for something
// only it has, but not from under their hands, or a dialog other than the one they ask in. A file
// shown whole changes in place as a push changes it, so what moves on screen and a shortcut half
// typed go on, and hold nothing.

import { KEY_EVENT, type Target } from '@lo/ui/commands';
import type { FileView } from '@lo/ui/code';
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
import { diffOf } from './drawing.ts';
import { places } from './kept.ts';
import type { Entry, Loader, Ready } from './loader.ts';
import { inUse, linesOf, selectedNext } from './selection.ts';
import { drawnFor, revealWaiting } from './tabs.ts';
import { type DrawnDiff, onBoxes, threader } from './threads.ts';
import { drawnName, onWanted, wantedIn } from './wanted.ts';
import { type Read, reads } from './whole.ts';

/**
 * What the next diff waits for: a `comment` being written on lines it doesn't have; a `selection` of
 * lines it doesn't have as they are; a `thread` open in its popover that it doesn't have; a `peek`
 * open in the code; the `lines` of a file the reader is at, on their way; their `hands`, in the middle
 * of something; what's open `over` the view; or what's on screen `moving` by a key held down or the
 * wheel.
 */
export type Wait =
  'comment' | 'selection' | 'thread' | 'peek' | 'lines' | 'hands' | 'over' | 'moving';

/** What may be waited for as long as the reader likes, so there's a way to have the next at once. */
export const LASTING: ReadonlySet<Wait> = new Set<Wait>([
  'comment',
  'selection',
  'thread',
  'peek',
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

/**
 * Calls `listener` once each key the reader presses, or shortcut, has done what it does, or a
 * shortcut's first keys are dropped, and as the window is left, which drops Vim's. Returns a function
 * that stops it.
 */
function onKeyDone(listener: () => void): () => void {
  const done = () => setTimeout(listener);
  window.addEventListener(KEY_EVENT, done, true);
  window.addEventListener('blur', done);
  return () => {
    window.removeEventListener(KEY_EVENT, done, true);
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

/**
 * What the reader has in hand in tab `tab`'s diff on screen that `next`, of `entries` in `loader`,
 * can't have in its place: lines they selected, which may still be on their way there; a thread open
 * in its popover; or a peek.
 */
function hasInHand(
  tab: string,
  loader: Loader,
  entries: readonly Entry[],
  next: DrawnDiff,
): Wait | undefined {
  const from = drawnFor(tab);
  if (!from) return undefined;
  const selected = selectedNext(from, entries, loader);
  if (selected === 'gone' && inUse(linesOf(from.view.selected()), from.view)) return 'selection';
  const goes = (thread: string) => threader()?.goesOn?.(tab, next, thread) !== false;
  if (!from.view.pinned().every(goes)) return 'thread';
  if (from.view.isPeeking()) return 'peek';
  return selected === 'coming' ? 'lines' : undefined;
}

/**
 * What tab `tab`'s `next` diff, ready in `loader`, waits for now. The reader asked for it as it waited
 * where it's `named`; it has waited for what's moving for long enough where it's `past` that; and
 * something is open `over` the view. A diff that isn't `shown` takes nothing from under the reader.
 */
function waitsFor(
  tab: string,
  loader: Loader,
  { files }: Next,
  { named, past, over, shown }: Record<'named' | 'past' | 'over' | 'shown', boolean>,
): Wait | undefined {
  const at = loader.snapshot().state?.at;
  const now = typeof at === 'string' && showsNow(tab, at);
  const asked = named || now;
  // Where there's nothing to draw, as where it can't be read, a comment holds what says so.
  const drawn = files ? diffOf(files.ready, files.entries, loader) : NOTHING;
  const seeks = files !== undefined && askedOfNext(tab, loader);
  if (!asked && !seeks && threader()?.keeps?.(tab, drawn)) return 'comment';
  const has =
    files && shown && !asked && !seeks ? hasInHand(tab, loader, files.entries, drawn) : undefined;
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
): Waiting {
  const hear = useCallback(
    (listener: () => void) => [onBoxes(tab, listener), onWanted(listener)],
    [tab],
  );
  return useWaiting(next?.key, shown, hear, (asked) =>
    next ? waitsFor(tab, loader, next, { ...asked, shown }) : undefined,
  );
}

/**
 * What tab `tab`'s file, read whole anew and in as `next`, waits for before it takes the place of what
 * `view` shows of it, and what shows it at once, but from under the reader's hands or something open.
 */
export function useWholeWait(
  tab: string,
  view: { readonly current: FileView | undefined },
  next: Read | undefined,
  shown: boolean,
): Waiting {
  const key = next && `${next.at}|${next.from ?? ''}`;
  return useWaiting(key, shown, NOTHING_ELSE, ({ named, over }) => {
    // One that shows the same moves nothing.
    if (!next || !view.current || !shown || next.content === reads.get(tab)?.content) {
      return undefined;
    }
    const now = showsNow(tab, next.at);
    if (!named && !now) {
      const { content } = next;
      const changes = content.kind === 'text' ? content.changes : undefined;
      const { current } = view;
      if (!current.keepsSelected(changes) && inUse(current.selectedLines(), current)) {
        return 'selection';
      }
      if (current.isPeeking()) return 'peek';
    }
    if (handsFull()) return 'hands';
    return !now && over ? 'over' : undefined;
  });
}

/** What the next view waits for, and what shows it at once. */
interface Waiting {
  readonly waits: Wait | undefined;
  readonly show: () => void;
}

/** What's so of a next view as it waits. */
interface Asked {
  /** The reader asked for it. */
  readonly named: boolean;
  /** It has waited for what's moving for as long as it does. */
  readonly past: boolean;
  /** Something is open over the view, or was until a moment ago ({@link useOver}). */
  readonly over: boolean;
}

/** What {@link useWaiting} hears of besides the reader's keys and hands, for a view with no more. */
const NOTHING_ELSE = (): (() => void)[] => [];

/**
 * What the next view, `key`, waits for, as `waitsNow` says of it, over one that's `shown` or not:
 * looked at again as the reader does anything, and as what `hear` hears of changes. Nothing with none
 * to come.
 */
function useWaiting(
  key: string | undefined,
  shown: boolean,
  hear: (listener: () => void) => (() => void)[],
  waitsNow: (asked: Asked) => Wait | undefined,
): Waiting {
  /** The one the reader asked for as it waited, by its key. */
  const [named, setNamed] = useState<string>();
  /** The one that has waited for what's moving for as long as it does, by its key. */
  const [past, setPast] = useState<string>();
  const [, look] = useReducer((count: number) => count + 1, 0);
  const isOpen = useOver(key !== undefined && shown, look);
  const subscribe = useCallback(
    (listener: () => void) => {
      const hearing = [
        ...hear(listener),
        onShowNow(listener),
        onHands(listener),
        onKeyDone(listener),
      ];
      return () => {
        for (const unhear of hearing) unhear();
      };
    },
    [hear],
  );
  const waits = useSyncExternalStore(subscribe, () =>
    key === undefined
      ? undefined
      : waitsNow({ named: named === key, past: past === key, over: isOpen() }),
  );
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
  const none = key === undefined;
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
