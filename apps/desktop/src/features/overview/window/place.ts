// Where the reader is in a tab's overview, kept as they stop scrolling and as it goes from the
// screen, so it's back there as the tab is, after a restart too: the block at the top of the screen,
// and how far down it starts. It's a place in the overview it was read in, and no other: a newer one
// is read from its top.

import { blockNumber, blockStops } from '@lo/ui/overview';
import { z } from 'zod';

import { tabState } from '../../tab/window/shared.ts';

const keptPlace = z.object({
  /** The overview's own commit. */
  of: z.string(),
  /** The block's number. */
  block: z.number().int().nonnegative(),
  /** How far under the top of the screen the block starts, in pixels: less than 0 for above it. */
  top: z.number(),
});
export type OverviewPlace = z.output<typeof keptPlace>;

/** Where the reader was in each tab's overview: nothing at its top. */
export const places = tabState<OverviewPlace | undefined, OverviewPlace>(() => undefined, {
  part: 'overview',
  schema: keptPlace,
  write: (place) => place,
  read: (place) => place,
});

/** The numbered blocks of the overview `scroller` scrolls, as it's drawn. */
function blocksIn(scroller: HTMLElement): HTMLElement[] {
  const article = scroller.querySelector('.lo-ov__article');
  return article ? blockStops(article) : [];
}

/**
 * Where the reader is in overview `of`, scrolled in `scroller`: by the first of its numbered blocks
 * that ends under the screen's top, or the last where none does. Nothing at the very top, where what
 * comes over the article belongs in sight.
 */
export function placeIn(scroller: HTMLElement, of: string): OverviewPlace | undefined {
  if (scroller.scrollTop <= 0) return undefined;
  const screen = scroller.getBoundingClientRect().top;
  const blocks = blocksIn(scroller);
  const at = blocks.find((each) => each.getBoundingClientRect().bottom > screen) ?? blocks.at(-1);
  const block = at && blockNumber(at);
  if (!at || block === undefined) return undefined;
  return { of, block, top: Math.round(at.getBoundingClientRect().top - screen) };
}

/** Scrolls `scroller` so the block of `place` is where it was, as far as it goes. */
export function putAt(scroller: HTMLElement, place: OverviewPlace): void {
  const block = blocksIn(scroller).find((each) => blockNumber(each) === place.block);
  if (!block) return;
  const top = block.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  scroller.scrollTop += top - place.top;
}
