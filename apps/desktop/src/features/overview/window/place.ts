// Where the reader is in a tab's overview, kept as they stop scrolling and as it goes from the
// screen, so it's back there as the tab is, after a restart too: the block at the top of the screen,
// how far down it starts, and the part of it that's there. It's a place in the overview it was read
// in, and no other: a newer one is read from its top.

import { blockNumber, blockStops } from '@lo/ui/overview';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { z } from 'zod';

import { insideAt, insideSchema, insideTop } from '../../../window/inside.ts';
import { tabState } from '../../tab/window/shared.ts';

const keptPlace = z.object({
  /** The overview's own commit. */
  of: z.string(),
  /** The block's number. */
  block: z.number().int().nonnegative(),
  /** How far under the top of the screen the block starts, in pixels: less than 0 for above it. */
  top: z.number(),
  /** Where the top of the screen is in the block, where that starts above it. */
  inside: insideSchema.optional(),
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
  const top = Math.round(at.getBoundingClientRect().top - screen);
  const inside = top < 0 ? insideAt(at, screen) : undefined;
  return { of, block, top, ...(inside && { inside }) };
}

/** Scrolls `scroller` so the block of `place` is where it was, as far as it goes. */
export function putAt(scroller: HTMLElement, place: OverviewPlace): void {
  const block = blocksIn(scroller).find((each) => blockNumber(each) === place.block);
  if (!block) return;
  const inside = place.inside && insideTop(block, place.inside);
  const top = inside ?? block.getBoundingClientRect().top - place.top;
  scroller.scrollTop += top - scroller.getBoundingClientRect().top;
}

/** The scrolling element of the overview drawn in `box`. */
function scrollerIn(box: HTMLElement | null): HTMLElement | null {
  return box?.querySelector<HTMLElement>('.lo-ov') ?? null;
}

/**
 * Opens overview `of`, drawn in `box`, where the reader last was in it in tab `tab`, and keeps where
 * they are from the time it's `seen`: as they stop scrolling, as another comes in its place, and as
 * it goes from the screen.
 */
export function useKeptPlace(
  tab: string,
  of: string,
  box: RefObject<HTMLDivElement | null>,
  seen: boolean,
): void {
  /** How far it was scrolled as it was put back, until it's seen. */
  const put = useRef<number | undefined>(undefined);
  /** The overview that's drawn, and the last whose place was kept. */
  const drawn = useRef(of);
  drawn.current = of;
  const last = useRef<string | undefined>(undefined);
  const back = () => {
    const place = places.get(tab);
    const scroller = scrollerIn(box.current);
    if (place?.of !== of || !scroller) return;
    putAt(scroller, place);
    put.current = scroller.scrollTop;
  };
  // Before its blocks look how near the screen they are, so those near its place draw first.
  useLayoutEffect(back, []);
  useLayoutEffect(() => {
    const scroller = scrollerIn(box.current);
    if (!seen || !scroller) return undefined;
    // What's above it drew unseen meanwhile, unless a jump into it went elsewhere since.
    if (put.current === scroller.scrollTop) back();
    put.current = undefined;
    const keep = () => places.set(tab, placeIn(scroller, of));
    // Come in place of another, it's where that left the screen until the reader scrolls it.
    if (last.current !== undefined && last.current !== of) keep();
    last.current = of;
    scroller.addEventListener('scrollend', keep);
    return () => {
      scroller.removeEventListener('scrollend', keep);
      // With another drawn in its place already, where it was can't be read any more.
      if (drawn.current === of) keep();
    };
    // `back` reads what it needs as it runs.
  }, [tab, of, box, seen]);
}
