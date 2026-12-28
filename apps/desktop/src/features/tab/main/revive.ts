// Brings Lo's window back when its page crashes, and offers to when it hangs. Main outlives the
// page, and has the tabs, the reader's place in each, the drafts and every write that was pressed,
// so the page loads again to all of them. Nothing here calls Electron.

import type { MessageBoxOptions } from 'electron';

import type { Returns } from './crashes.ts';

/** How a page went, as Electron says it. */
interface Gone {
  readonly reason: string;
  readonly exitCode: number;
}

/** What `revive` uses of a window: Electron's `BrowserWindow`. */
export interface RevivedWindow {
  readonly webContents: {
    on(event: string, listener: (event: unknown, gone: Gone) => void): unknown;
    reload(): void;
    focus(): void;
    forcefullyCrashRenderer(): void;
  };
  on(event: string, listener: () => void): unknown;
  isDestroyed(): boolean;
  isFocused(): boolean;
}

export interface ReviveOptions {
  /** The window stopped: says how it comes back. */
  readonly stopped: () => Returns;
  /** Asks the reader over the window, in the system's own dialog, and says which button it was. */
  readonly ask: (question: MessageBoxOptions) => Promise<number>;
  /** The reader had it come back, once `stopped` said to ask. */
  readonly asked: () => void;
  /** It came back whole, by itself, and its page can be told so. */
  readonly back: () => void;
  /** Closes Lo. */
  readonly quit: () => void;
  readonly log: (line: string) => void;
}

/** The question about a window that hangs. */
export const HUNG = {
  type: 'warning',
  message: 'Lo’s window isn’t responding',
  detail: 'Reloading brings back your tabs and drafts.',
  buttons: ['Wait', 'Reload'],
  defaultId: 0,
  cancelId: 0,
} as const;

/** The question about a window that crashes each time it comes back. */
export const CRASHING = {
  type: 'error',
  message: 'Lo’s window keeps crashing',
  buttons: ['Try again', 'Quit Lo'],
  defaultId: 0,
  cancelId: 1,
} as const;

/** `question` with a list of buttons of its own, as Electron takes one. */
function made({ buttons, ...rest }: typeof HUNG | typeof CRASHING): MessageBoxOptions {
  return { ...rest, buttons: [...buttons] };
}

/**
 * Loads `window`'s page again each time it crashes, at once until `stopped` says to ask first; and
 * asks whether to when it hangs, for as long as it does: never by itself, since what looks hung may
 * only be slow. Returns what stops it, as Lo quits.
 */
export function revive(window: RevivedWindow, options: ReviveOptions): () => void {
  const { webContents: contents } = window;
  const { stopped, ask, asked, back, quit, log } = options;
  let ended = false;
  /** Takes down the question about a window that hangs, while it's up. */
  let hung: AbortController | undefined;
  /** Whether the reader had a hung page stopped, so it needn't say it was. */
  let pressed = false;
  /** Whether the page is down, and as it's back, whether it says so. */
  let down = false;
  let say = false;

  const gone = () => ended || window.isDestroyed();
  const settle = () => {
    hung?.abort();
    hung = undefined;
  };
  const failed = (error: unknown) =>
    log(`couldn't ask about the window: ${error instanceof Error ? error.message : String(error)}`);

  contents.on('render-process-gone', (_event, { reason, exitCode }) => {
    settle();
    if (gone()) return;
    log(`the window stopped (${reason}, ${exitCode})`);
    const returns = stopped();
    down = true;
    say = returns === 'whole' && !pressed;
    pressed = false;
    if (returns !== 'ask') {
      // Not from inside this event, which comes while Chromium is still taking the old page down.
      setImmediate(() => {
        if (!gone()) contents.reload();
      });
      return;
    }
    ask(made(CRASHING))
      .then((button) => {
        if (gone()) return;
        if (button !== 0) {
          quit();
          return;
        }
        asked();
        contents.reload();
      })
      .catch(failed);
  });

  contents.on('did-finish-load', () => {
    if (!down) return;
    down = false;
    // The page that went had the keyboard, and the one in its place doesn't take it by itself.
    if (window.isFocused()) contents.focus();
    if (say) back();
  });

  window.on('unresponsive', () => {
    if (hung || down || gone()) return;
    const asking = new AbortController();
    hung = asking;
    ask({ ...made(HUNG), signal: asking.signal })
      .then((button) => {
        // It answered meanwhile, or crashed.
        if (asking.signal.aborted || gone() || button !== 1) return;
        pressed = true;
        contents.forcefullyCrashRenderer();
      })
      .catch(failed)
      .finally(() => {
        if (hung === asking) hung = undefined;
      });
  });
  window.on('responsive', settle);

  return () => {
    ended = true;
    settle();
  };
}
