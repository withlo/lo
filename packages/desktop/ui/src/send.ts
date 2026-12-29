import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { heldRegistry } from './commands/control.ts';
import {
  ariaShortcut,
  keyLabels,
  parseKeys,
  systemStrokes,
  type System,
} from './commands/notation.ts';
import { answering, isSendKey, SEEN } from './commands/press.ts';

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

/** Whether `event` is the key that sends, in this system's form. */
export function isSend(event: KeyboardEvent): boolean {
  return isSendKey(event, system());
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
  /**
   * Every press counts, for what was on screen as it was made, while that's checked and once it has
   * changed too: `run`, as it was drawn then, sends just that or says why not. Nothing waits here.
   * `asks` tells one drawn from the next where the button says the same.
   */
  readonly keeps?: boolean | undefined;
}

/** How a press was made, for {@link Send.press}. */
export interface Pressed {
  /** By the pointer, on a button that comes up under it, where the click that brings it up was made. */
  readonly click?: boolean | undefined;
  /** It follows another like it: a double click's second, in the same place, or a key after itself. */
  readonly double?: boolean | undefined;
  /** On what came up by itself, where the press may have been meant for what was there before. */
  readonly unasked?: boolean | undefined;
}

export interface Send {
  /**
   * A fresh press of the key or the button, made at `at`, on the clock events are stamped by. One that
   * follows another like it counts only once what it presses, as it is now, has been there a moment
   * ({@link SEEN}). On a button that comes up under the pointer (`click`), any click counts only once
   * the button has, and a double click never: both were meant for what brought it up. On what came up
   * by itself (`unasked`), any press counts only once that has.
   */
  readonly press: (at: number, how?: Pressed) => void;
  /** Whether a press waits for the check. */
  readonly waiting: boolean;
}

/** What was on screen, and since when a press is for it. */
interface Drawn {
  readonly state: SendState | undefined;
  readonly since: number;
}

/** How many times what's on screen may have changed since a press that's only heard now. */
const CHANGES = 8;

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
 * for what was there before, never for what came up in its place. What another press opens or
 * changes is the reader's own doing, though: a press made after that one is for it, drawn yet or
 * not.
 */
export function useSend(state: SendState | undefined): Send {
  /**
   * What's on screen, and what was there before it, the newest first; and when it came up, and what
   * it does came to be as it is.
   */
  const shown = useRef<Drawn & { before: readonly Drawn[]; came: number; act: number }>({
    state: undefined,
    since: Number.POSITIVE_INFINITY,
    before: [],
    came: Number.POSITIVE_INFINITY,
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
    const { state: last, since: lastSince, before, came, act } = shown.current;
    const same =
      last?.what === state?.what && last?.busy === state?.busy && last?.asks === state?.asks;
    if (same) {
      shown.current = { ...shown.current, state };
      return;
    }
    const drawn = state ? now() : Number.POSITIVE_INFINITY;
    const since = state ? (answering() ?? drawn) : drawn;
    const known =
      state && last?.what === state.what && (state.keeps === true || last.asks === state.asks);
    shown.current = {
      state,
      since,
      // Nothing's there while a dialog is closed: what it showed before counts for nothing after.
      before: state ? [{ state: last, since: lastSince }, ...before].slice(0, CHANGES) : [],
      came: state && last ? came : drawn,
      act: known ? act : drawn,
    };
  });
  useEffect(settle);
  const press = useCallback(
    (at: number, { click = false, double = false, unasked = false }: Pressed = {}) => {
      const { state: is, since, before, came, act } = shown.current;
      if ((click || unasked) && at - came < SEEN) return;
      if (double && (click || at - act < SEEN)) return;
      const drawn = at < since ? before.find((each) => at >= each.since) : shown.current;
      const seen = (drawn ?? before.at(-1))?.state;
      if (!is || !seen) return;
      if (seen.keeps) {
        seen.run();
      } else if (seen.busy) {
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
