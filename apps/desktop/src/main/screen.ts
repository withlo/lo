// What the system says of Lo's windows, the screen and the computer, as where Lo is for whoever uses
// the computer (`presence.ts`): whether a window of Lo's has focus, whether one is on screen, shown
// and not minimized, whether the screen is locked, which only macOS and Windows say, and, while Lo
// is in front, whether anyone still touches the computer. A window covered by others counts as on
// screen: Electron doesn't say when one is.

import type { Presence } from '@lo/github';
import { app, BrowserWindow, powerMonitor } from 'electron';

import { isIdle, Presences, type Sight } from './presence.ts';

/** How often the system is asked whether anyone touched the computer, while Lo is in front. */
const LOOK_EVERY = 30_000;

let watching: Presences | undefined;

/** Lo's windows, but for one that's gone. */
function windows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
}

/** Follows the system's word of Lo's windows, the screen and the computer. */
class Watch {
  readonly presences: Presences;
  #focused = BrowserWindow.getFocusedWindow() !== null;
  #locked = false;
  #idle = false;
  /** When Lo last came in front, or was touched as it stood in front of nobody. */
  #touchedAt = performance.now();
  /** Looks whether anyone is still at the computer, while Lo is in front. */
  #looking: NodeJS.Timeout | undefined;

  constructor() {
    this.presences = new Presences(this.#sight());
    this.#lookOn();
  }

  focus(focused: boolean): void {
    this.#focused = focused;
    this.touched();
  }

  lock(locked: boolean): void {
    this.#locked = locked;
    this.touched();
  }

  /** Someone is at the computer: in front, Lo is in front of them. */
  readonly touched = (): void => {
    this.#touchedAt = performance.now();
    this.#setIdle(false);
    this.#lookOn();
    this.look();
  };

  readonly look = (): void => this.presences.look(this.#sight());

  #sight(): Sight {
    const shown = windows().some((window) => window.isVisible() && !window.isMinimized());
    return { focused: this.#focused, shown, locked: this.#locked, idle: this.#idle };
  }

  /** Looks at the computer every so often while Lo is in front, and not otherwise. */
  #lookOn(): void {
    if (this.#focused && !this.#locked) {
      this.#looking ??= setInterval(() => {
        const untouched = powerMonitor.getSystemIdleTime() * 1000;
        this.#setIdle(isIdle(untouched, performance.now() - this.#touchedAt));
        this.look();
      }, LOOK_EVERY);
      return;
    }
    clearInterval(this.#looking);
    this.#looking = undefined;
  }

  /** Nobody is at the computer, or someone is. While nobody is, Lo's windows say once they're touched. */
  #setIdle(idle: boolean): void {
    if (idle === this.#idle) return;
    this.#idle = idle;
    for (const { webContents } of windows()) {
      if (idle) webContents.on('input-event', this.touched);
      else webContents.off('input-event', this.touched);
    }
  }
}

/** Starts following the system's word, once `ready` has come. */
function follow(): Presences {
  const watch = new Watch();
  app.on('browser-window-focus', () => watch.focus(true));
  app.on('browser-window-blur', () => watch.focus(false));
  app.on('browser-window-created', (_event, window) => {
    window.on('show', watch.look);
    window.on('hide', watch.look);
    window.on('minimize', watch.look);
    window.on('restore', watch.look);
    // Gone once it's closed, which `getAllWindows` says only after this event.
    window.on('closed', () => setImmediate(watch.look));
  });
  powerMonitor.on('lock-screen', () => watch.lock(true));
  powerMonitor.on('unlock-screen', () => watch.lock(false));
  return watch.presences;
}

/**
 * Calls `listener` with where Lo is now, then each time that changes, until the returned function
 * is called. Only once `ready` has come, as features start.
 */
export function watchPresence(listener: (presence: Presence) => void): () => void {
  watching ??= follow();
  return watching.watch(listener);
}
