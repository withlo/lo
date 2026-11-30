// Keeps what the left panel shows where it is as something comes above it by itself. A stack's tree
// found once the files are drawn comes with the panel grown by its height and scrolled past it in the
// same frame, so it's one scroll up. What was there keeps its room, the panel's whole height, so it
// has that far to scroll however short it is. Rows that come late at the top of a tree that's drawn
// come inside its own scroller, at the height it has, so its head and the files stay where they are,
// and its rows do too: they're one scroll up in the tree. Either ends once the reader scrolls to the
// top, or something there takes focus or a key: then they share the panel as they would have. What
// came above also comes into sight as the reader goes to a row of it out of sight, as by stepping to
// a layer. What came keeps to half the panel either way, as it changes height too.

/** What marks the panel's scroller, whose one child holds what the panel shows. */
export const LEFT_SCROLL = 'data-lo-left-scroll';

/** What marks the panel's scroller while what came above is held out of sight. */
const HELD = 'data-lo-held-above';

/** The most of the panel what comes above takes: half. */
const SHARE = 0.5;

/** What ends a press, wherever it's let go. */
const RELEASES = ['pointerup', 'pointercancel', 'mouseup', 'click'] as const;

/**
 * Calls `reached` once the reader goes to `came`: something in it takes focus or a key. A press in it
 * does once it's a click, so what was pressed stays under the pointer. Returns what stops it.
 */
function whenReached(came: HTMLElement, reached: () => void): () => void {
  /** A press in what came is on, and it gave something there focus. */
  let pressing = false;
  let taken = false;
  const pressed = () => {
    pressing = true;
  };
  const focused = () => {
    if (pressing) taken = true;
    else reached();
  };
  const released = () => {
    if (!pressing) return;
    // The click comes after, before anything else.
    setTimeout(() => {
      pressing = false;
      if (taken) reached();
    });
  };
  came.addEventListener('pointerdown', pressed);
  came.addEventListener('mousedown', pressed);
  came.addEventListener('focusin', focused);
  came.addEventListener('keydown', reached);
  for (const each of RELEASES) window.addEventListener(each, released);
  return () => {
    came.removeEventListener('pointerdown', pressed);
    came.removeEventListener('mousedown', pressed);
    came.removeEventListener('focusin', focused);
    came.removeEventListener('keydown', reached);
    for (const each of RELEASES) window.removeEventListener(each, released);
  };
}

/**
 * Holds what's under `came` in its left panel where it was before `came` took its place there, until
 * the reader goes to it or the returned function ends it. `ended` is called once it's over.
 */
export function holdAbove(came: HTMLElement, ended: () => void = () => undefined): () => void {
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
    stop();
    panel.removeAttribute(HELD);
    came.style.maxHeight = '';
    inner.style.height = '';
    panel.scrollTop = 0;
    ended();
  };
  const scrolled = () => {
    if (panel.scrollTop <= 0) end();
  };
  panel.setAttribute(HELD, '');
  take();
  panel.addEventListener('scroll', scrolled, { passive: true });
  const stop = whenReached(came, end);
  const sized = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(take);
  sized?.observe(came);
  sized?.observe(panel);
  return end;
}

/** Whether `row` is in sight in its left panel, none of it past the panel's edges. */
export function inSight(row: Element): boolean {
  const panel = row.closest(`[${LEFT_SCROLL}]`);
  if (!panel) return true;
  const { top, bottom } = row.getBoundingClientRect();
  const frame = panel.getBoundingClientRect();
  return top >= frame.top && bottom <= frame.bottom;
}

/** What {@link holdRows} holds. */
export interface HeldRows {
  /** Takes that what's at the top of the rows grew by `by`. */
  grew(by: number): void;
  /** Keeps the rows where they were, once the scroller they're in is another, until it's `settled`. */
  keep(settled: boolean): void;
  end(): void;
}

/**
 * Holds `came`, `height` tall, at that height as something comes at the top of its rows, in the
 * scroller `rows` finds in it now, which scrolls by as much, until the reader goes to it. `ended` is
 * called once it's over.
 */
export function holdRows(
  came: HTMLElement,
  height: number,
  rows: () => HTMLElement | null,
  ended: () => void,
): HeldRows {
  let list = rows();
  let top = list?.scrollTop ?? 0;
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    came.removeEventListener('scroll', scrolled, true);
    stop();
    came.style.maxHeight = '';
    ended();
  };
  const scrolled = (event: Event) => {
    if (!list || event.target !== list) return;
    top = list.scrollTop;
    if (top <= 0) end();
  };
  came.style.maxHeight = `min(${height}px, ${SHARE * 100}%)`;
  // A scroll doesn't bubble.
  came.addEventListener('scroll', scrolled, { capture: true, passive: true });
  const stop = whenReached(came, end);
  return {
    grew(by) {
      list = rows();
      if (!list) return;
      list.scrollTop = top + by;
      top = list.scrollTop;
    },
    keep(settled) {
      const now = rows();
      if (!now || now === list) return;
      now.scrollTop = top;
      if (settled) list = now;
    },
    end,
  };
}
