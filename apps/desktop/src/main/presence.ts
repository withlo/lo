// Where Lo is for the person at the computer, which sets how often Lo reads GitHub: the window in
// front, on screen behind or beside the window in front, or in front of nobody, or away (`Presence`
// in `@lo/github`). It's worked out from what the system says of Lo's windows, the screen and the
// computer (`screen.ts`), and heard by whatever reads GitHub on a schedule. Nothing here calls
// Electron.

import type { Presence } from '@lo/github';

/** What the system says of Lo's windows, the screen and the computer. */
export interface Sight {
  /** Whether a window of Lo's has focus. */
  readonly focused: boolean;
  /** Whether a window of Lo's is on screen: shown, and not minimized. */
  readonly shown: boolean;
  /** Whether the screen is locked. */
  readonly locked: boolean;
  /** Whether nobody has touched the computer for a while ({@link isIdle}). */
  readonly idle: boolean;
}

/** How long nobody touches the computer before Lo is in front of nobody, in milliseconds. */
const IDLE_AFTER = 2 * 60_000;

/**
 * Whether nobody is at the computer, untouched for `untouched` milliseconds as the system says, and
 * `since` since Lo last came in front or was touched itself.
 */
export function isIdle(untouched: number, since: number): boolean {
  return Math.min(untouched, since) >= IDLE_AFTER;
}

/**
 * Where Lo is, given what the system says: away while no window of Lo's is on screen or the screen
 * is locked, in front while one has focus and someone is at the computer, and otherwise on screen.
 */
export function presenceOf({ focused, shown, locked, idle }: Sight): Presence {
  if (locked || !shown) return 'away';
  return focused && !idle ? 'front' : 'shown';
}

/** Where Lo is now, and who hears it each time that changes. */
export class Presences {
  #presence: Presence;
  readonly #listeners = new Set<(presence: Presence) => void>();

  /** Where Lo is as it starts, given what the system says then. */
  constructor(sight: Sight) {
    this.#presence = presenceOf(sight);
  }

  /** Where Lo is now. */
  get presence(): Presence {
    return this.#presence;
  }

  /** What the system says now: each listener hears where Lo is, if that changed. */
  look(sight: Sight): void {
    const presence = presenceOf(sight);
    if (presence === this.#presence) return;
    this.#presence = presence;
    for (const listener of this.#listeners) listener(presence);
  }

  /**
   * Calls `listener` with where Lo is now, then each time that changes, until the returned function
   * is called.
   */
  watch(listener: (presence: Presence) => void): () => void {
    this.#listeners.add(listener);
    listener(this.#presence);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}
