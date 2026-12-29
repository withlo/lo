// What the reader's hands are in the middle of: a press of the pointer held, as in a drag; a word an
// input method has half written; or what's on screen moving by a key held down or the wheel. What
// would come in the place of what's on screen by itself waits for that, so a press ends on what it
// started on, a word is written whole, and a scroll isn't cut short.

import { isRepeat, KEY_EVENT } from '@lo/ui/commands';

/**
 * How long after the wheel's last turn a scroll is over, in milliseconds. A trackpad's turns come
 * every frame, as they do while it coasts.
 */
export const SCROLLED = 150;

/**
 * How long after one of an input method's words the next may start, in milliseconds, and still be the
 * same writing: Korean's next syllable starts in the keystroke that ends the last.
 */
export const WRITTEN = 150;

/** What the hands are at. */
interface Hands {
  /** The pointer is held down. */
  readonly press: boolean;
  /** An input method's word is half written. */
  readonly word: boolean;
  /** A key held down, or the wheel, moves what's on screen. */
  readonly moves: boolean;
}

const FREE: Hands = { press: false, word: false, moves: false };

let hands = FREE;
let still: ReturnType<typeof setTimeout> | undefined;
let written: ReturnType<typeof setTimeout> | undefined;
let clicked: ReturnType<typeof setTimeout> | undefined;
let hearing = false;
const listeners = new Set<() => void>();

function set(change: Partial<Hands>): void {
  const next = { ...hands, ...change };
  if (JSON.stringify(next) === JSON.stringify(hands)) return;
  hands = next;
  for (const listener of listeners) listener();
}

function letGo(): void {
  window.removeEventListener('pointermove', noticeLetGo, true);
  set({ press: false });
}

/** The pointer moves with nothing held: it was let go where the page didn't hear of it. */
function noticeLetGo(event: PointerEvent): void {
  if (event.buttons === 0) letGo();
}

function rest(): void {
  clearTimeout(still);
  set({ moves: false });
}

/** A word is written: another may go on from it. */
function writes(): void {
  clearTimeout(written);
  written = setTimeout(() => set({ word: false }), WRITTEN);
}

/** Calls `listener` as `type` starts anywhere on the page, before what it happens to hears of it. */
function on<Type extends keyof WindowEventMap>(
  type: Type,
  listener: (event: WindowEventMap[Type]) => void,
): void {
  window.addEventListener(type, listener, { capture: true, passive: true });
}

/** Listens from now on, as Lo first needs to know. */
function hear(): void {
  if (hearing) return;
  hearing = true;
  on('pointerdown', () => {
    clearTimeout(clicked);
    window.addEventListener('pointermove', noticeLetGo, true);
    set({ press: true });
  });
  // The click a press ends in comes right after it's let go, and is that press still. The system's
  // menu, where that opens, takes the release itself.
  for (const end of ['pointerup', 'contextmenu'] as const) {
    on(end, () => {
      clearTimeout(clicked);
      clicked = setTimeout(letGo);
    });
  }
  on('pointercancel', letGo);
  on('compositionstart', () => {
    clearTimeout(written);
    set({ word: true });
  });
  on('compositionend', writes);
  on('wheel', () => {
    clearTimeout(still);
    still = setTimeout(rest, SCROLLED);
    set({ moves: true });
  });
  window.addEventListener(
    KEY_EVENT,
    (event) => {
      if (!isRepeat(event)) return;
      clearTimeout(still);
      set({ moves: true });
    },
    true,
  );
  // Any key let go ends it: a Mac tells of none that is while ⌘ is held.
  on('keyup', rest);
  on('blur', ({ target }) => {
    // Focus leaves something in the window, as for what a press lands on. A word being written there
    // ends with that, which nothing else says of a field that's gone from the page: once focus is
    // where it goes, though, as a field that takes the place of another gets it a moment later.
    if (target instanceof Node) {
      writes();
      return;
    }
    clearTimeout(written);
    clearTimeout(still);
    clearTimeout(clicked);
    window.removeEventListener('pointermove', noticeLetGo, true);
    set(FREE);
  });
}

/** Whether the pointer is held down, or an input method has a word half written. */
export function handsFull(): boolean {
  hear();
  return hands.press || hands.word;
}

/** Whether a key held down, or the wheel, moves what's on screen. */
export function handsMove(): boolean {
  hear();
  return hands.moves;
}

/**
 * Calls `listener` as {@link handsFull} or {@link handsMove} may say otherwise. Returns a function
 * that stops it.
 */
export function onHands(listener: () => void): () => void {
  hear();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
