// Whether the reader can see a line of a code view, since a key never acts on one they can't.

import type { EditorView } from '@codemirror/view';

import { onScreen, uncovered, type Down } from '../sight.ts';
import { drawnBottom, drawnTop } from './aligner.ts';

/** Where the line at `pos` in `view` is drawn, not the blocks around it, if it's on `screen`. */
export function lineOn(view: EditorView, pos: number, screen: Down): Down | undefined {
  const top = drawnTop(view, pos);
  const bottom = drawnBottom(view, pos);
  if (top === undefined || bottom === undefined) return undefined;
  return onScreen({ top, bottom }, screen, view.defaultLineHeight) ? { top, bottom } : undefined;
}

/** Whether the reader can see the line at `pos` in `view` on `screen`. */
export function lineInSight(view: EditorView, pos: number, screen: Down): boolean {
  const line = lineOn(view, pos, screen);
  if (!line) return false;
  const { left, right } = view.dom.getBoundingClientRect();
  return uncovered({ ...line, left, right }, view.scrollDOM, screen);
}

/**
 * Where the cursor's line in `view` is drawn, from the cursor on, if it's drawn: of one that wraps,
 * the row the cursor is on, and a header whole, as the cursor is on all of it.
 */
export function cursorBox(view: EditorView): DOMRect | undefined {
  const { head } = view.state.selection.main;
  const top = drawnTop(view, head);
  const bottom = drawnBottom(view, head);
  if (top === undefined || bottom === undefined) return undefined;
  const caret = view.coordsAtPos(head);
  if (caret && caret.top >= top && caret.bottom <= bottom) {
    return new DOMRect(caret.left, caret.top, 0, caret.bottom - caret.top);
  }
  return new DOMRect(view.contentDOM.getBoundingClientRect().left, top, 0, bottom - top);
}
