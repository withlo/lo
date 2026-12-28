// What comes back once the window has stopped, crashed or hung and reloaded: all of it, the first
// time; and where it stops again soon after on the same pull request, that one without its posts'
// pictures and videos, then not drawn at all, until the reader asks. So nothing a pull request holds
// can stop the window for ever. It's kept until Lo quits. Nothing here calls Electron.

import type { Without } from '../contract.ts';

/** How soon after the window stopped it stopping again counts as another in a row, in ms. */
export const SOON = 60_000;

/** How many times in a row the window comes back by itself. */
export const AT_ONCE = 3;

/**
 * How the window comes back: `whole`; `less`, with the pull request on screen drawn without some of
 * what it holds; or once the reader says so (`ask`), after too many times in a row.
 */
export type Returns = 'whole' | 'less' | 'ask';

export class Crashes {
  readonly #without = new Map<string, Without>();
  /** The last time it stopped, on which view of a pull request's tab, if one was on screen. */
  #last: { readonly view: string | undefined; readonly at: number } | undefined;
  /** How many times in a row it has stopped. */
  #row = 0;

  /** The window stopped at `at`, with view `view` of a pull request's tab on screen, if one was. */
  stopped(view: string | undefined, at: number): Returns {
    const last = this.#last;
    const again = last !== undefined && at - last.at < SOON;
    this.#last = { view, at };
    this.#row = again ? this.#row + 1 : 1;
    if (this.#row > AT_ONCE) return 'ask';
    if (!again || view === undefined || last.view !== view) return 'whole';
    this.#without.set(view, this.#without.has(view) ? 'all' : 'media');
    return 'less';
  }

  /** The reader had the window come back after `ask`: it counts from there. */
  asked(): void {
    this.#row = 0;
  }

  /** The reader asked at `at` for all of view `view`: the window stopping on it soon counts again. */
  show(view: string, at: number): void {
    this.#without.delete(view);
    this.#last = { view, at };
    this.#row = 1;
  }

  /** What each of the views `open` is drawn without, by its id: nothing where each is whole. */
  of(open: readonly string[]): Record<string, Without> | undefined {
    const listed = open.flatMap((id) => {
      const without = this.#without.get(id);
      return without === undefined ? [] : [[id, without] as const];
    });
    return listed.length === 0 ? undefined : Object.fromEntries(listed);
  }
}
