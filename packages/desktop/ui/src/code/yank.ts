// What Vim yanks in a code view, for the window to copy (`copyYanks`), as `yy` copies the cursor's
// line: nothing is pasted in a code view, so Vim's registers alone would leave the next `⌘V` with
// something older. `keys.ts` hears it, and never in a comment box, where Vim yanks as it does, nor of
// text deleted, which a code view refuses. Nothing here is CodeMirror's.

import type { Unloaded } from './api.ts';

/** What Vim yanked in a code view, as `⌘C` would copy it: the code alone. */
export interface Yank {
  /**
   * Whether it's whole lines, as from `yj`, or what's inside them, as from `yw`; or on nothing but
   * files' headers, the path of one, or of several.
   */
  readonly kind: 'lines' | 'text' | 'path' | 'paths';
  /** Its text, without the last line's break where it's whole lines. */
  readonly text: string;
  /** What it leaves out, as it isn't loaded: `none` of it is, if that's all there was. */
  readonly without: Unloaded & { readonly none: boolean };
}

let copy: ((yank: Yank) => void) | undefined;

/** Has `given` copy what Vim yanks in any of the window's code views. */
export function copyYanks(given: (yank: Yank) => void): void {
  copy = given;
}

/** Vim yanked `yank` in a code view. */
export function yanked(yank: Yank): void {
  copy?.(yank);
}
