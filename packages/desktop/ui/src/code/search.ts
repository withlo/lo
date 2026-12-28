// Searching a diff whose files are still on their way with Vim's keys (`keys.ts`). A search looks
// through the lines that are in. One that finds nothing there can't say there's no match: it says how
// many files are still to come, and goes to the first match as its file comes, or says there's none
// once every file is in. Whatever the reader does first drops it. The find bar's search does the same
// (`../find.ts`).

import type { EditorView } from '@codemirror/view';

/** A search that found nothing in the lines that are in, waiting for the rest. */
export interface Waiting {
  /** Whether line `line` has a match. */
  matches(line: string): boolean;
  /** `coming` files are still to come, none that came since having a match. */
  still(coming: number): void;
  /** A file came with a match, or the last one came: it searches again. */
  again(): void;
  /** The reader did something else first. */
  drop(): void;
}

/** What a view whose files come a few at a time does for the searches in one of its editors. */
export interface Searched {
  /** How many files are still to come. */
  coming(): number;
  /** Tells `waiting` of each file that comes. */
  wait(waiting: Waiting): void;
}

const searched = new WeakMap<EditorView, Searched>();

/** Has the searches in `view`, one of a view's own editors, wait for the files `by` says are coming. */
export function searchesWait(view: EditorView, by: Searched): void {
  searched.set(view, by);
}

/**
 * Whether `waiting`, a search in `view` that found nothing, waits for files still to come, which it
 * has said: not once they're all in, when there's no match.
 */
export function waitsForFiles(view: EditorView, waiting: Waiting): boolean {
  const by = searched.get(view);
  const coming = by?.coming() ?? 0;
  if (!by || coming === 0) return false;
  by.wait(waiting);
  waiting.still(coming);
  return true;
}

/** What a search that waits says: how many files are still to come. */
export function stillToCome(coming: number): string {
  return `${coming.toLocaleString('en-US')} ${coming === 1 ? 'file' : 'files'} still to come`;
}
