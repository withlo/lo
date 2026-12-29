// Whether the reader can see something on the page, since a key never acts on what they can't. Being
// on its pane's screen isn't enough: a popover, or a panel over a narrow window, can hide it.

import type { BringBack } from './commands/index.ts';
import { reveal, scrollPane } from './reveal.ts';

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

/** How tall a line of a list's text is, in pixels, by which half of one is told to be in sight. */
const LINE = 20;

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

/**
 * Whether the reader can see `element`, whose lines are `line` tall, on `screen`, the part of the page
 * its pane shows it in.
 */
export function inSight(element: Element, screen: Down, line: number): boolean {
  // Out of the page, as what a code view drew far off the screen.
  if (element.getClientRects().length === 0) return false;
  const area = element.getBoundingClientRect();
  return onScreen(area, screen, line) && uncovered(area, element, screen);
}

/**
 * What brings `row`, a list's, back in sight, marking it where it lands, once it's scrolled out of
 * it: nothing while it can be seen, or its pane has nothing to scroll.
 */
export function bringBack(row: Element): BringBack | undefined {
  const pane = scrollPane(row);
  if (!pane || inSight(row, pane.getBoundingClientRect(), LINE)) return undefined;
  return () => reveal(row, { land: true });
}
