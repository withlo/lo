// Writing in a thread, asked for on its row in a list, the threads panel's or the timeline's. It's
// written in the diff, which shows the thread first: at once where it's drawn there, and otherwise
// as the diff, another comparison or its file's lines come. Until its box is there, what the reader
// types goes in a field out of sight, which has focus as the box will, so no key of it is a
// command's, and then into the box, as if typed there. Where the diff turns out not to show the
// thread, it says why. Then, or where the reader goes on to something else first, no box opens, and
// what they typed is a draft.

import { refuse } from '../../../window/commands/notices.tsx';
import { focusMiddle } from '../../../window/commands/registry.ts';
import {
  type AskedThere,
  dropAsked,
  onDiffDrawn,
  onDiffLines,
  onDiffState,
  writingDiff,
} from '../../diff/window/shared.ts';
import { onRevisions } from '../../revisions/window/shared.ts';
import { onFront, type PullTab } from '../../tab/window/shared.ts';
import type { Box } from './boxes.ts';
import { neverShows, showThread } from './panel.ts';
import { held, shownAt } from './threads.ts';
import { NOT_HERE } from './writing.ts';

/** What's asked for on a thread's row. */
export interface Writing {
  /** What's written, which names the field to a screen reader: "Reply". */
  readonly name: string;
  /**
   * Opens the box in the diff, which shows the thread, focused, and hands it back; or says why it
   * can't, and hands back nothing. One that takes a while opens only if it's `still` asked for.
   */
  readonly open: (still: () => boolean) => Box | undefined | Promise<Box | undefined>;
  /** Keeps `words`, typed for a box that never opened, as its draft. */
  readonly keep: (words: string) => void;
}

/** The field that takes what's typed for `name` until its box is there, with focus. */
function fieldFor(name: string): HTMLTextAreaElement {
  const field = document.createElement('textarea');
  field.className = 'sr-only';
  field.setAttribute('aria-label', name);
  document.body.append(field);
  field.focus({ preventScroll: true });
  return field;
}

/** Gives focus back to `from`, which had it, or to the middle view where that's out of sight now. */
function giveBack(from: Element | null): void {
  if (from instanceof HTMLElement && !from.closest('[inert]')) from.focus({ preventScroll: true });
  if (document.activeElement !== from) focusMiddle();
}

/** Has the diff show thread `thread` of `tab`'s, for `writing`, which is asked for on its row. */
export function writeFromRow(tab: PullTab, thread: string, writing: Writing): void {
  const view = tab.id;
  const from = document.activeElement;
  const field = fieldFor(writing.name);
  const stops: (() => void)[] = [];
  let over = false;
  /** Whether the diff has the thread, its lines perhaps still to come. */
  let shows = false;
  let opening = false;
  let compared = false;

  const still = () => !over && document.activeElement === field;
  /** Nothing waits any more. Hands back what was typed. */
  const end = (): string => {
    over = true;
    for (const stop of stops) stop();
    dropAsked(view, asked);
    field.remove();
    return field.value;
  };
  /** No box opens, because `why`, where that's still to say. */
  const leave = (why?: string) => {
    if (over) return;
    const had = still();
    const words = end();
    if (words.trim() !== '') writing.keep(words);
    if (why !== undefined) refuse(why);
    if (had) giveBack(from);
  };
  const open = async () => {
    if (over || opening) return;
    if (!still()) {
      leave();
      return;
    }
    const file = shownAt(view, thread)?.file;
    if (file !== undefined && writingDiff(view)?.awaits(file)) return;
    opening = true;
    const composer = (await writing.open(still))?.composer;
    if (!composer) {
      leave();
      return;
    }
    // Focus is in the box by now, so the field has what an input method was still at work on.
    const words = end();
    if (words !== '') composer.insert(words);
  };
  const tryOpen = () => {
    open().catch((error: unknown) => {
      console.error("Lo couldn't open a comment box from a thread's row:", error);
      leave('Couldn’t open the comment box');
    });
  };
  const asked: AskedThere = {
    field,
    shown() {
      shows = true;
      tryOpen();
    },
  };
  const show = () => {
    const how = showThread(tab, thread, asked);
    if (how === 'compare') compared = true;
    if (how === 'why') leave();
  };
  /** Whether the diff will show it after all: `drawn`, it's just been drawn. */
  const check = (drawn = false) => {
    if (over || shows) return;
    const never = neverShows(view, thread, drawn);
    if (never?.kind === 'why') leave(never.why);
    else if (never && compared) leave(NOT_HERE);
    else if (never) show();
  };

  const moved = () => leave();
  // A command took focus elsewhere, as `Esc` and the command palette do. So does the box as it
  // opens, which it has by the time this looks.
  const blurred = () => {
    setTimeout(() => {
      if (!still()) leave();
    });
  };
  window.addEventListener('pointerdown', moved, true);
  field.addEventListener('blur', blurred);
  stops.push(
    () => window.removeEventListener('pointerdown', moved, true),
    () => field.removeEventListener('blur', blurred),
    onFront(moved),
    onDiffDrawn((drawn) => {
      // It's said before the diff has its threads.
      if (drawn === view) queueMicrotask(() => (shows ? tryOpen() : check(true)));
    }),
    onDiffLines((of) => {
      // It's said before the lines are drawn, or after, in the same task.
      if (of === view && shows) queueMicrotask(tryOpen);
    }),
    onDiffState(view, () => check()),
    onRevisions(() => check()),
    held.subscribe(() => check()),
  );
  show();
}
