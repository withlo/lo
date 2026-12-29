// What a tab's next diff waits for once it's ready, before it takes the place of the one on screen:
// nothing the reader is at is taken from under them. That's a comment being written on lines it
// doesn't have, until GitHub has that, or it's closed; lines they've selected that it doesn't have as
// they are, until nothing is; what they've opened over the code that it can't have open, until it's
// closed; the lines of the files they're at, on their way; their hands (`hands.ts`), in the middle of a press, a drag, an input method's word or a shortcut of several
// keys, whose last could be another's alone; a dialog, a menu or a popover that's open, which is
// about the diff they see; and for a second at most, what a key held down or the wheel moves. They
// can have it at once by `⌘R`, by the note over the diff, or by asking for its revision or for
// something only it has, but not from under their hands, or a dialog other than the one they ask in.
// A file shown whole changes in place as a push changes it, so what moves on screen and a shortcut
// half typed go on, and hold nothing.

import { KEY_EVENT, type Target } from '@lo/ui/commands';
import type { DiffView, FileView } from '@lo/ui/code';
import { useCallback, useEffect, useReducer, useState, useSyncExternalStore } from 'react';

import { isOver, onOver, registry } from '../../../window/commands/registry.ts';
import { handsFull, handsMove, onHands } from '../../../window/hands.ts';
import { onShowNow, showsNow } from '../../revisions/window/shared.ts';
import { diffOf } from './drawing.ts';
import { places } from './kept.ts';
import type { Entry, Loader, Ready } from './loader.ts';
import { selectedNext } from './selection.ts';
import { drawnFor, revealWaiting } from './tabs.ts';
import { type DrawnDiff, onBoxes, onThreads, threader } from './threads.ts';
import { drawnName, onWanted, wantedIn } from './wanted.ts';
import { type Read, reads } from './whole.ts';

/**
 * What the next diff waits for: a `comment` being written on lines it doesn't have; a `selection` of
 * lines it doesn't have as they are; what the reader has `open` in it, as a peek, or the popover of a
 * thread it doesn't have; the `lines` of a file they're at, on their way; their `hands`, in the middle
 * of something; what's open `over` the view; or what's on screen `moving` by a key held down or the
 * wheel.
 */
export type Wait = 'comment' | 'selection' | 'open' | 'lines' | 'hands' | 'over' | 'moving';

/** What may be waited for as long as the reader takes, so there's a way to have it at once. */
export const LASTING: ReadonlySet<Wait> = new Set<Wait>(['comment', 'selection', 'open', 'lines']);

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
 * Calls `listener` once each key the reader presses, or shortcut, has done what it does, and as a
 * shortcut's first keys are held or dropped. Returns a function that stops it.
 */
function onKeyDone(listener: () => void): () => void {
  const done = () => setTimeout(listener);
  window.addEventListener(KEY_EVENT, done, true);
  const unhear = registry().onHeldKeys(done);
  return () => {
    window.removeEventListener(KEY_EVENT, done, true);
    unhear();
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
 * Whether the reader has something open in `view`, tab `tab`'s diff on screen, that `next` can't have
 * open: a peek, an overview's note, or the popover of a thread it doesn't have.
 */
function hasOpen(tab: string, view: DiffView, next: DrawnDiff): boolean {
  if (view.isPeeking()) return true;
  return view.pinned().some((thread) => threader()?.goesOn?.(tab, next, thread) === false);
}

/**
 * What tab `tab`'s `next` diff, ready in `loader`, waits for now. The reader asked for it as it waited
 * where it's `named`; and it has waited for what's moving for long enough where it's `past` that. A
 * diff that isn't `shown` takes nothing from under the reader's hands, or a dialog.
 */
function waitsFor(
  tab: string,
  loader: Loader,
  { files }: Next,
  { named, past, shown }: { named: boolean; past: boolean; shown: boolean },
): Wait | undefined {
  const at = loader.snapshot().state?.at;
  const now = typeof at === 'string' && showsNow(tab, at);
  const asked = named || now;
  // Where there's nothing to draw, as where it can't be read, a comment holds what says so.
  const drawn = files ? diffOf(files.ready, files.entries, loader) : NOTHING;
  const seeks = files !== undefined && askedOfNext(tab, loader);
  if (!asked && !seeks && threader()?.keeps?.(tab, drawn)) return 'comment';
  const from = shown && !asked && !seeks ? drawnFor(tab) : undefined;
  const selected = from && files && selectedNext(from, files.entries, loader);
  if (selected === 'gone') return 'selection';
  if (from && hasOpen(tab, from.view, drawn)) return 'open';
  if (selected === 'coming') return 'lines';
  const comes = named || !files ? [] : comesTo(tab, files.entries, false);
  if (comes.some((file) => loader.awaits(file))) return 'lines';
  if (!shown) return undefined;
  if (handsFull() || halfTyped(tab)) return 'hands';
  // Asked for in what's open, as in the review's dialog, it comes under that.
  if (!now && isOver()) return 'over';
  return !asked && !past && handsMove() ? 'moving' : undefined;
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
    (listener: () => void) => [
      onBoxes(tab, listener),
      onThreads(tab, listener),
      onWanted(listener),
    ],
    [tab],
  );
  return useWaiting(next?.key, hear, (key, { named, past }) =>
    next
      ? waitsFor(tab, loader, next, { named: named === key, past: past === key, shown })
      : undefined,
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
  return useWaiting(key, NOTHING_ELSE, (_key, { named }) => {
    // One that shows the same moves nothing.
    if (!next || !view.current || !shown || next.content === reads.get(tab)?.content) {
      return undefined;
    }
    const now = showsNow(tab, next.at);
    if (named !== key && !now) {
      const { content } = next;
      const changes = content.kind === 'text' ? content.changes : undefined;
      if (!view.current.keepsSelected(changes)) return 'selection';
      if (view.current.isPeeking()) return 'open';
    }
    if (handsFull()) return 'hands';
    return !now && isOver() ? 'over' : undefined;
  });
}

/** What the next view waits for, and what shows it at once. */
interface Waiting {
  readonly waits: Wait | undefined;
  readonly show: () => void;
}

/** What the reader said of a next view as it waited, or how long it has, by its key. */
interface Asked {
  /** The one they asked for. */
  readonly named: string | undefined;
  /** The one that has waited for what's moving for as long as it does. */
  readonly past: string | undefined;
}

/** What {@link useWaiting} hears of besides the reader's keys and hands, for a view with no more. */
const NOTHING_ELSE = (): (() => void)[] => [];

/**
 * What the next view, `key`, waits for, as `waitsNow` says of it: looked at again as the reader does
 * anything, and as what `hear` hears of changes. Nothing with none to come.
 */
function useWaiting(
  key: string | undefined,
  hear: (listener: () => void) => (() => void)[],
  waitsNow: (key: string, asked: Asked) => Wait | undefined,
): Waiting {
  const [named, setNamed] = useState<string>();
  const [past, setPast] = useState<string>();
  const [, look] = useReducer((count: number) => count + 1, 0);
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
    key === undefined ? undefined : waitsNow(key, { named, past }),
  );
  useEffect(() => {
    if (waits !== 'over') return undefined;
    return onOver(() => {
      if (!isOver()) look();
    });
  }, [waits]);
  useEffect(() => {
    if (waits !== 'moving') return undefined;
    const timer = setTimeout(() => setPast(key), MOVING_LIMIT);
    return () => clearTimeout(timer);
  }, [waits, key]);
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
