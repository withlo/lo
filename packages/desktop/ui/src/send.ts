import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { heldRegistry } from './commands/control.ts';
import {
  ariaShortcut,
  keyLabels,
  parseKeys,
  systemStrokes,
  type System,
} from './commands/notation.ts';

// The key that sends what's in front, the same everywhere: `⌘⏎` on macOS, Ctrl+⏎ on Linux. It
// presses the lit button of what's in front and nothing else does, but that button itself. Plain
// `⏎` only opens, goes or picks.

/** The system whose keys Lo shows and hears, as the window's registry has it. */
function system(): System {
  return heldRegistry()?.system ?? 'mac';
}

/** The key that sends, as this system shows it, and as `aria-keyshortcuts` says it. */
export function sendKey(): { readonly keys: string[]; readonly shortcut: string | undefined } {
  const strokes = systemStrokes(parseKeys('cmd+enter'), system());
  return { keys: keyLabels(strokes, system()), shortcut: ariaShortcut(strokes) };
}

/**
 * Whether `event` is the key that sends: never while an input method composes, whose text isn't in
 * the field until it's committed.
 */
export function isSend(event: KeyboardEvent): boolean {
  if (event.key !== 'Enter' || event.altKey || event.shiftKey) return false;
  if (event.isComposing || event.keyCode === 229) return false;
  return system() === 'mac' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** Whether `event`, a key held down, would press the button or link it's on once more. */
export function pressesAgain(event: KeyboardEvent): boolean {
  if (!event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return false;
  return (
    event.target instanceof Element &&
    event.target.closest('button, a[href], [role="button"]') !== null
  );
}

/** What a press sends now. */
export interface SendState {
  /** What the lit button does, by its words and where it has got to: another one is another act. */
  readonly what: string;
  readonly run: () => void;
  /** It can't go now: it's being checked, or it's on its way. */
  readonly busy: boolean;
  /**
   * While it's checked, what a press sends as what's on screen says it: the account, the method,
   * the branch, the revision, what goes with it. A fresh press meanwhile waits for the check, and
   * goes as it ends if this still says the same of the same act. If anything differs, nothing goes:
   * what's on screen shows it, and waits for another press. Without it a press meanwhile does
   * nothing.
   */
  readonly asks?: string | undefined;
}

export interface Send {
  /**
   * A fresh press of the key or the button, made at `at`, on the clock events are stamped by.
   * `double` for a click that follows another in the same place, as a double click's second does:
   * it counts only once what it presses has been there a moment ({@link SEEN}).
   */
  readonly press: (at: number, double?: boolean) => void;
  /** Whether a press waits for the check. */
  readonly waiting: boolean;
}

/**
 * How long what a press does has to have been on screen, in milliseconds, for a click that follows
 * another in the same place to count. A double click's second comes sooner: it would press what the
 * first brought up, unseen. A second click made on purpose, where a panel puts its main button
 * under the first, comes later.
 */
export const SEEN = 350;

/** Whether a press that `asked` for something as it was checked asks for what there `is` now. */
function stands(asked: SendState, is: SendState | undefined): is is SendState {
  return asked.asks !== undefined && asked.asks === is?.asks && asked.what === is.what;
}

/** Now, on the clock events are stamped by. */
function now(): number {
  return new Event('lo-now').timeStamp;
}

/**
 * The press that sends what's in front, held to what was on screen as it was made. The window may
 * be busy as a key goes down, and hear of it once what it shows has changed: the press then counts
 * for what was there before, never for what came up in its place.
 */
export function useSend(state: SendState | undefined): Send {
  /** What's on screen, since when, and what was there before it; and since when its act was. */
  const shown = useRef<{
    state: SendState | undefined;
    since: number;
    was: SendState | undefined;
    act: number;
  }>({
    state: undefined,
    since: Number.POSITIVE_INFINITY,
    was: undefined,
    act: Number.POSITIVE_INFINITY,
  });
  const [waiting, setWaiting] = useState(false);
  /** What a press that waits for the check asked for: read here, not as drawn, so it goes once. */
  const asked = useRef<SendState | undefined>(undefined);
  const settle = useCallback(() => {
    const { state: is } = shown.current;
    const { current: wants } = asked;
    if (!wants) return;
    const same = stands(wants, is);
    if (same && is.busy) return;
    asked.current = undefined;
    setWaiting(false);
    if (same) is.run();
  }, []);
  useLayoutEffect(() => {
    const { state: before } = shown.current;
    const same =
      before?.what === state?.what && before?.busy === state?.busy && before?.asks === state?.asks;
    if (same) {
      shown.current = { ...shown.current, state };
      return;
    }
    const since = state ? now() : Number.POSITIVE_INFINITY;
    const act = state && before?.what === state.what ? shown.current.act : since;
    shown.current = { state, since, was: before, act };
  });
  useEffect(settle);
  const press = useCallback(
    (at: number, double = false) => {
      const { state: is, since, was, act } = shown.current;
      if (double && at - act < SEEN) return;
      const seen = at < since ? was : is;
      if (!is || !seen) return;
      if (seen.busy) {
        if (seen.asks === undefined) return;
        asked.current = seen;
        setWaiting(true);
        settle();
      } else if (seen === is) {
        is.run();
      }
    },
    [settle],
  );
  return { press, waiting };
}
