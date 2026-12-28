// What of a code view the reader can see, since a key never acts on a line or a thread they can't.
// Being on the pane's screen isn't enough: a popover, or a panel over a narrow window, can hide it.

import type { EditorView } from '@codemirror/view';

import { drawnBottom, drawnTop } from './aligner.ts';

/** A stretch of the page, down it, as the part a pane shows code in is. */
export interface Down {
  readonly top: number;
  readonly bottom: number;
}

/** A part of the page, by its edges. */
export interface Area extends Down {
  readonly left: number;
  readonly right: number;
}

/** How far apart the points looked at are, down the page: less than a line's height, in pixels. */
const APART = 14;

/** Where the points looked at are across, as shares of the width. */
const ACROSS: readonly number[] = [0.5, 0.05, 0.95, 0.25, 0.75];

/** Whether half a line, `line` pixels tall, of what's drawn over `down` is on `screen`, or all of it. */
export function onScreen({ top, bottom }: Down, screen: Down, line: number): boolean {
  const half = Math.min(bottom - top, line) / 2;
  return bottom - half >= screen.top && top + half < screen.bottom;
}

/**
 * Whether any of `area` on `screen` shows `own`, rather than something over all of it: looked at in a
 * few places of each line's height, since the page can only be asked what's at a point.
 */
export function uncovered(area: Area, own: Element, screen: Down = area): boolean {
  // Where the page can't be asked, as in one with no layout, nothing is over anything. Nor can it be
  // of what the pointer goes through, as a view that's drawn but not yet shown, which takes keys.
  if (typeof document.elementFromPoint !== 'function') return true;
  if (getComputedStyle(own).pointerEvents === 'none') return true;
  const top = Math.max(area.top, screen.top);
  const height = Math.min(area.bottom, screen.bottom) - top;
  const width = area.right - area.left;
  if (width <= 0) return false;
  for (let down = Math.min(APART, height) / 2; down < height; down += APART) {
    for (const share of ACROSS) {
      const at = document.elementFromPoint(area.left + share * width, top + down);
      if (at && own.contains(at)) return true;
    }
  }
  return false;
}

/** Whether the reader can see `card`, of a view whose lines are `line` tall, on `screen`. */
export function cardInSight(card: Element, screen: Down, line: number): boolean {
  // Out of the page, its line far off the screen.
  if (card.getClientRects().length === 0) return false;
  const area = card.getBoundingClientRect();
  return onScreen(area, screen, line) && uncovered(area, card, screen);
}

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
