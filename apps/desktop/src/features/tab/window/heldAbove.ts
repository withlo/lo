// Keeps what the left panel shows where it is as something comes above it by itself, as a stack's
// tree found once the files are drawn, or a row come late at the top of one: the panel grows by what
// came and scrolls past it in the same frame, so what came is one scroll up. What was there keeps its
// room, the panel's whole height, so it has that far to scroll however short it is. Once the reader
// scrolls to the panel's top, or something there takes focus or a key, the two share the panel as
// they would have. What came keeps to half the panel either way, as it changes height too.

/** What marks the panel's scroller, whose one child holds what the panel shows. */
export const LEFT_SCROLL = 'data-lo-left-scroll';

/** What marks the panel's scroller while what came above is held out of sight. */
const HELD = 'data-lo-held-above';

/** The most of the panel what comes above takes: half. */
const SHARE = 0.5;

/**
 * Holds what's under `came` in its left panel where it was before `came` took its place there, or,
 * `had` tall already, before it grew at its top, until the reader goes to it or the returned function
 * ends it. A press in it ends it once it's a click, so what was pressed stays under the pointer.
 */
export function holdAbove(came: HTMLElement, had = 0): () => void {
  const panel = came.closest<HTMLElement>(`[${LEFT_SCROLL}]`);
  const inner = panel?.firstElementChild;
  if (!panel || !(inner instanceof HTMLElement)) return () => undefined;
  let height = had;
  /** Takes how tall what came is now: the panel grows and scrolls by what that changed. */
  const take = () => {
    came.style.maxHeight = `${panel.clientHeight * SHARE}px`;
    const now = came.getBoundingClientRect().height;
    if (now === height) return;
    const from = panel.scrollTop;
    inner.style.height = `calc(100% + ${Math.max(0, now - had)}px)`;
    panel.scrollTop = from + now - height;
    height = now;
  };
  let over = false;
  /** A press in what came is on, and it gave something there focus. */
  let pressing = false;
  let taken = false;
  const end = () => {
    if (over) return;
    over = true;
    sized?.disconnect();
    panel.removeEventListener('scroll', scrolled);
    came.removeEventListener('pointerdown', pressed);
    came.removeEventListener('mousedown', pressed);
    came.removeEventListener('focusin', focused);
    came.removeEventListener('keydown', end);
    for (const each of RELEASES) window.removeEventListener(each, released);
    panel.removeAttribute(HELD);
    came.style.maxHeight = '';
    inner.style.height = '';
    panel.scrollTop = 0;
  };
  const scrolled = () => {
    if (panel.scrollTop <= 0) end();
  };
  const pressed = () => {
    pressing = true;
  };
  const focused = () => {
    if (pressing) taken = true;
    else end();
  };
  const released = () => {
    if (!pressing) return;
    // The click comes after, before anything else.
    setTimeout(() => {
      pressing = false;
      if (taken) end();
    });
  };
  panel.setAttribute(HELD, '');
  take();
  panel.addEventListener('scroll', scrolled, { passive: true });
  came.addEventListener('pointerdown', pressed);
  came.addEventListener('mousedown', pressed);
  came.addEventListener('focusin', focused);
  came.addEventListener('keydown', end);
  for (const each of RELEASES) window.addEventListener(each, released);
  const sized = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(take);
  sized?.observe(came);
  sized?.observe(panel);
  return end;
}

/** What ends a press, wherever it's let go. */
const RELEASES = ['pointerup', 'pointercancel', 'mouseup', 'click'] as const;
