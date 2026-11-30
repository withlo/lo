// Keeps what the left panel shows where it is as something comes above it by itself, as a stack's
// tree found once the files are drawn: the panel grows by what came and scrolls past it in the same
// frame, so what came is one scroll up. What was there keeps its room, the panel's whole height, so
// it has that far to scroll however short it is. Once the reader scrolls to the panel's top, or
// something there takes focus, the two share the panel as they would have. What came keeps to half
// the panel either way, as it changes height too.

import { useLayoutEffect, type RefObject } from 'react';

/** What marks the panel's scroller, whose one child holds what the panel shows. */
export const LEFT_SCROLL = 'data-lo-left-scroll';

/** What marks the panel's scroller while what came above is held out of sight. */
const HELD = 'data-lo-held-above';

/** The most of the panel what comes above takes: half. */
const SHARE = 0.5;

/**
 * Holds what's under `came` in its left panel where it was before `came` took its place there, until
 * the reader goes to it or the returned function ends it.
 */
export function holdAbove(came: HTMLElement): () => void {
  const panel = came.closest<HTMLElement>(`[${LEFT_SCROLL}]`);
  const inner = panel?.firstElementChild;
  if (!panel || !(inner instanceof HTMLElement)) return () => undefined;
  let height = 0;
  /** Takes how tall what came is now: the panel grows and scrolls by what that changed. */
  const take = () => {
    came.style.maxHeight = `${panel.clientHeight * SHARE}px`;
    const now = came.getBoundingClientRect().height;
    if (now === height) return;
    const from = panel.scrollTop;
    inner.style.height = `calc(100% + ${now}px)`;
    panel.scrollTop = from + now - height;
    height = now;
  };
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    sized?.disconnect();
    panel.removeEventListener('scroll', scrolled);
    came.removeEventListener('focusin', end);
    panel.removeAttribute(HELD);
    came.style.maxHeight = '';
    inner.style.height = '';
    panel.scrollTop = 0;
  };
  const scrolled = () => {
    if (panel.scrollTop <= 0) end();
  };
  panel.setAttribute(HELD, '');
  take();
  panel.addEventListener('scroll', scrolled, { passive: true });
  came.addEventListener('focusin', end);
  const sized = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(take);
  sized?.observe(came);
  sized?.observe(panel);
  return end;
}

/**
 * Holds what's under `came` in its left panel as `came` takes its place there, while `holds`: asked
 * as it does, in the frame it's first drawn in, so one that comes before anything is drawn under it
 * takes its place as it would have. It ends as `came` goes.
 */
export function useHeldAbove(
  came: RefObject<HTMLElement | null>,
  there: boolean,
  holds: () => boolean,
): void {
  useLayoutEffect(() => {
    const element = came.current;
    if (!there || !element || !holds()) return undefined;
    return holdAbove(element);
    // Only as it comes: what it holds is for its own height to say.
  }, [came, there]);
}
