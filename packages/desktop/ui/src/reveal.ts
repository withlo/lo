import { land } from './motion.ts';

/** Where in its pane the revealed element ends up. `nearest` moves the pane as little as it can. */
export type RevealBlock = 'start' | 'center' | 'end' | 'nearest';

export interface RevealOptions {
  /** Where the element ends up in its pane. `nearest` unless said. */
  block?: RevealBlock | undefined;
  /**
   * Whether the element takes the Land tint. A jump does, so `start`, `center` and `end` do unless
   * told not to. Keeping a cursor in view as it moves isn't a jump, so `nearest` doesn't.
   */
  land?: boolean | undefined;
}

/**
 * The nearest box around `element` that scrolls up and down: its pane. A box that scrolls only
 * sideways, such as a wide table or a code block, computes `overflow-y: auto` too, since one axis
 * can't be visible while the other isn't, so a box counts only when it holds more than its height.
 */
export function scrollPane(element: Element): HTMLElement | null {
  for (let at = element.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === 'auto' || overflowY === 'scroll') && at.scrollHeight > at.clientHeight) {
      return at;
    }
  }
  return null;
}

/**
 * Brings `element` into view by scrolling its pane, and nothing else: the window never scrolls.
 * The scroll is instant, and a jump marks where it landed with the Land move. Use it in place of
 * `scrollIntoView`, which scrolls every box around the element, the window's shell among them.
 *
 * An element under a pinned header gets a `scroll-margin-top` the height of the header, and this
 * keeps clear of it. Says whether the pane scrolled for it, by a pixel at least.
 */
export function reveal(element: Element, options: RevealOptions = {}): boolean {
  const block = options.block ?? 'nearest';
  const pane = scrollPane(element);
  const from = pane?.scrollTop ?? 0;
  if (pane) {
    const box = element.getBoundingClientRect();
    const frame = pane.getBoundingClientRect();
    const style = getComputedStyle(element);
    const above = Number.parseFloat(style.scrollMarginTop) || 0;
    const below = Number.parseFloat(style.scrollMarginBottom) || 0;
    const room = pane.clientHeight;
    // Where the element starts and ends in what the pane scrolls, with its margins.
    const top = box.top - frame.top - pane.clientTop + pane.scrollTop - above;
    const bottom = top + above + box.height + below;
    const start = top;
    const end = bottom - room;
    const to = (() => {
      switch (block) {
        case 'start':
          return start;
        case 'end':
          return end;
        case 'center':
          return (start + end) / 2;
        case 'nearest':
          // Taller than the pane, it shows from its top.
          if (top < pane.scrollTop || bottom - top > room) return start;
          return bottom > pane.scrollTop + room ? end : pane.scrollTop;
        default:
          block satisfies never;
          return pane.scrollTop;
      }
    })();
    if (to !== pane.scrollTop) pane.scrollTop = to;
  }
  if (options.land ?? block !== 'nearest') land(element);
  return pane !== null && Math.abs(pane.scrollTop - from) >= 1;
}

/** How far a key goes in a list: to an end of it, or a page on or back. */
export type Paging = 'top' | 'bottom' | 'pageDown' | 'pageUp';

/** How much of a page stays on screen as the next one comes, in pixels, to read on from. */
const KEPT = 48;

/**
 * Scrolls the pane of `rows`, a list's in order, as `to` says, and nothing else, and says which row
 * the keyboard goes to with it, so it's never left out of sight: at an end, the last or the first;
 * otherwise the first that starts in the upper half of the page, or else the one that covers its top,
 * as a comment taller than the pane does, which a page at a time reads through.
 */
export function pageList(rows: readonly HTMLElement[], to: Paging): HTMLElement | undefined {
  const on = to === 'bottom' || to === 'pageDown';
  const end = on ? rows.at(-1) : rows[0];
  const pane = end && scrollPane(end);
  if (!pane) return end;
  const most = pane.scrollHeight - pane.clientHeight;
  // What a header pinned over the rows covers, as `reveal` keeps clear of it.
  const pinned = Number.parseFloat(getComputedStyle(end).scrollMarginTop) || 0;
  const page = Math.max(pane.clientHeight - pinned - KEPT, pane.clientHeight / 2);
  if (to === 'top' || to === 'bottom') pane.scrollTop = on ? most : 0;
  else pane.scrollTop += on ? page : -page;
  if (on ? pane.scrollTop >= most - 1 : pane.scrollTop < 1) return end;
  const top = pane.getBoundingClientRect().top + pane.clientTop + pinned;
  const middle = top + pane.clientHeight / 2;
  const tops = rows.map((row) => row.getBoundingClientRect().top);
  const starts = rows.find((_, index) => tops[index]! >= top && tops[index]! < middle);
  return starts ?? rows.findLast((_, index) => tops[index]! < top) ?? end;
}

/** Where something is on the page, from its top to its bottom. */
export interface Span {
  readonly top: number;
  readonly bottom: number;
}

/**
 * Where what a view shows is on the page, read when it's asked, after anything around it has moved:
 * none once it's gone.
 */
export type Shown = () => Span | undefined;

/**
 * The event a view sends up the page as it shows something in it, a `CustomEvent` whose detail is
 * the {@link Shown} that says where: an overview's block that keeps its height, cutting off what
 * grew in it, shows it whole first if any of that is in the part cut off (`holdHeight`).
 */
export const SHOW_EVENT = 'lo-show';

/**
 * Says that what `shown` says is being shown in `from`: the cursor coming to a line, or a thread
 * or a comment box opening on one. Whatever holds `from` makes room for it at once, before it
 * opens, so it opens where it's seen. Its opener brings it into view as it always does.
 */
export function askToShow(from: Element, shown: Shown): void {
  from.dispatchEvent(new CustomEvent<Shown>(SHOW_EVENT, { bubbles: true, detail: shown }));
}

/** The event {@link askToOpen} sends to what it asks for. */
export const OPEN_EVENT = 'lo-open';

/**
 * Asks for `panel`, which is hidden for another shown in its place, as a tab's is, to be the one
 * shown. It is by the time this returns.
 */
export function askToOpen(panel: Element): void {
  panel.dispatchEvent(new CustomEvent(OPEN_EVENT, { bubbles: true }));
}

/**
 * Marks an element whose children are rows, as a code view's lines and what's drawn between them:
 * a block that keeps its height cuts off what grew in it at the edge between two of them, never
 * through one (`holdHeight`).
 */
export const ROWS_ATTRIBUTE = 'data-lo-rows';

/** What `event`, one {@link askToShow} sent, says is being shown, if it's one. */
export function shownIn(event: Event): Shown | undefined {
  const shown: unknown = event instanceof CustomEvent ? event.detail : undefined;
  return isShown(shown) ? shown : undefined;
}

function isShown(value: unknown): value is Shown {
  return typeof value === 'function';
}
