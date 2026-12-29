// What a pull request's tab's diff waits to show, that the diff on screen can't show yet: a review
// thread another feature asked for, such as the threads panel, when the diff isn't drawn, or is
// about to be drawn anew, as for another comparison; or a place in the tab's history in another
// comparison, which going back or forward asked for, or in the push that's loading, as a link asks
// for it. The next diff drawn that has the thread opens it and puts it at the top of the screen, and
// tells who asked something of it there, such as a reply; the next diff drawn of another head or
// comparison than the one on screen as it was asked for shows the place. The reader's next key,
// click or wheel drops what still waits: they've moved on, and it would move what they're reading.
// With something asked of the thread there, what they do where it's written meanwhile isn't that,
// nor is the wheel, which a trackpad goes on turning after the press.

import { KEY_EVENT, type Target } from '@lo/ui/commands';

/**
 * What the reader does that drops what still waits: a key, as the key listener tells of it once
 * it's their input (`KEY_EVENT`), those Lo's commands take among them; a click; or the wheel.
 */
const INPUT = [KEY_EVENT, 'pointerdown', 'wheel'] as const;

/**
 * Calls `moved` with each thing the reader does that has them moved on from what they asked for: not
 * the key or click that asked, which the window has heard already. Returns a function that stops it.
 */
export function onInput(moved: (event: Event) => void): () => void {
  for (const type of INPUT) window.addEventListener(type, moved, true);
  return () => {
    for (const type of INPUT) window.removeEventListener(type, moved, true);
  };
}

/**
 * What a tab's diff waits to show: a thread, or a place, with the diff it was asked for in front
 * of, which isn't the one to show it in, named as {@link drawnName} names it.
 */
export type Wanted =
  | {
      readonly kind: 'thread';
      readonly thread: string;
      readonly focus: boolean;
      readonly asked?: AskedThere | undefined;
    }
  | {
      readonly kind: 'place';
      readonly target: Target;
      readonly left: string;
      /** Whether the code beside a reading view only follows there, and focus stays where it is. */
      readonly follows: boolean;
    };

/** Something asked of a thread where the diff shows it, as a reply is, by who asked for it there. */
export interface AskedThere {
  /** Told once the diff shows the thread, though the lines of its file may still be on their way. */
  readonly shown: () => void;
  /** Whether a key or a click at `target` is for it, as in the box it's written in: not moving on. */
  readonly ours: (target: EventTarget | null) => boolean;
}

/** What each tab's diff waits to show, and what stops it waiting. */
const wanted = new Map<string, { readonly wanted: Wanted; readonly stop: () => void }>();

/** What hears of a tab's diff that has something to wait for. */
const listeners = new Set<(tab: string) => void>();

/**
 * Calls `listener` with a tab's id as its diff is to wait to show something: the diff that has it
 * may be ready, and wait to take the place of the one on screen. Returns a function that stops it.
 */
export function onWanted(listener: (tab: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Names a diff drawn of the head `at`, comparing what `comparison` names, or the whole pull request. */
export function drawnName(
  at: string | null | undefined,
  comparison: string | null | undefined,
): string {
  return `${at ?? ''}|${comparison ?? ''}`;
}

/** Has tab `tab`'s diff show `what` once it can, in place of anything it waited for, until input. */
function want(tab: string, what: Wanted): void {
  wanted.get(tab)?.stop();
  const asked = what.kind === 'thread' ? what.asked : undefined;
  const deaf = onInput(({ target, type }) => {
    if (asked === undefined || (type !== 'wheel' && !asked.ours(target))) stop();
  });
  const stop = () => {
    deaf();
    if (wanted.get(tab)?.stop === stop) wanted.delete(tab);
  };
  wanted.set(tab, { wanted: what, stop });
  for (const listener of listeners) listener(tab);
}

/**
 * Has tab `tab`'s diff show thread `thread` once it's drawn with it, and with `focus`, give the code
 * focus, as a link to it from a view does. `asked`, what's asked of it there, is told then.
 */
export function wantThread(tab: string, thread: string, focus = false, asked?: AskedThere): void {
  want(tab, { kind: 'thread', thread, focus, asked });
}

/**
 * Has tab `tab`'s diff show `target`, with the cursor on it, and focus in it unless it only
 * `follows` what has focus in a reading view, once a diff of another head or comparison than `left`,
 * the one on screen now, is drawn.
 */
export function wantPlace(tab: string, target: Target, left: string, follows = false): void {
  want(tab, { kind: 'place', target, left, follows });
}

/** What tab `tab`'s diff waits to show, if anything. */
export function wantedIn(tab: string): Wanted | undefined {
  return wanted.get(tab)?.wanted;
}

/** Tab `tab`'s diff showed what it waited for, or no longer waits for it. */
export function shown(tab: string): void {
  wanted.get(tab)?.stop();
}

/** Tab `tab`'s diff no longer waits to show a thread for `asked`, which has been given up. */
export function dropAsked(tab: string, asked: AskedThere): void {
  const waits = wanted.get(tab);
  if (waits?.wanted.kind === 'thread' && waits.wanted.asked === asked) waits.stop();
}

/** Forgets what the tabs that closed waited for: those not in `open`. */
export function keepWanted(open: ReadonlySet<string>): void {
  for (const [tab, { stop }] of wanted) if (!open.has(tab)) stop();
}
