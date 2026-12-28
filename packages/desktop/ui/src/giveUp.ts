import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * Has a row on one line give up what it draws, a step at a time in `steps`' order, until it fits:
 * nothing in it runs past its end, and nothing in it marked `data-fit`, such as a name, is cut
 * short. Each step given up is named in the row's `data-gave-up`, which the stylesheet hides what
 * it draws by (`give-up`). It's measured, never given a width to give a step up at, since what it
 * draws is wider on one system than another and with one name than another: as it's drawn, as what
 * it says changes, as a key chip shows on focus, as a face loads, and as it's made narrower or
 * wider.
 *
 * Returns how many steps it has given up. Pass `steps` that stay the same from draw to draw.
 */
export function useGiveUp(row: RefObject<HTMLElement | null>, steps: readonly string[]): number {
  const [given, setGiven] = useState(0);
  const fit = useCallback(() => {
    const element = row.current;
    if (element) setGiven(giveUp(element, steps));
  }, [row, steps]);
  useLayoutEffect(fit);
  useEffect(() => {
    const element = row.current;
    if (!element) return undefined;
    let sized: ResizeObserver | undefined;
    // Each box watched once: watched again, a box is measured again, which would fit it again.
    const watched = new Set<Element>();
    const watch = () => {
      if (!sized) return;
      // What it has to keep whole narrows as other things in the row come, as a key chip on focus;
      // and what it's given up comes back as the room it can have grows.
      for (const each of [element, ...element.querySelectorAll('[data-fit]'), ...roomOf(element)]) {
        if (watched.has(each)) continue;
        watched.add(each);
        sized.observe(each);
      }
    };
    const refit = () => {
      fit();
      watch();
    };
    if (typeof ResizeObserver !== 'undefined') sized = new ResizeObserver(refit);
    const said = new MutationObserver(refit);
    said.observe(element, { subtree: true, childList: true, characterData: true });
    // A face that loads later changes how wide text is, and something held whole, as a title until
    // a step cuts it, doesn't give that width back by itself: fit again. A test's page has no
    // `document.fonts`.
    document.fonts?.addEventListener('loadingdone', refit);
    watch();
    return () => {
      said.disconnect();
      sized?.disconnect();
      document.fonts?.removeEventListener('loadingdone', refit);
    };
  }, [row, fit]);
  return given;
}

/**
 * Has `row` give up what it draws, a step at a time in `steps`' order, until it fits, as
 * `useGiveUp` does, for a row React doesn't draw, such as a code view's file header: drawn whole and
 * measured, then without each step until it fits, in one go, so no frame shows it cut short. Call it
 * as the row is drawn and each time its room changes. Says how many steps it gave up.
 */
export function giveUp(row: HTMLElement, steps: readonly string[]): number {
  let count = 0;
  row.removeAttribute('data-gave-up');
  while (count < steps.length && !fits(row)) {
    count += 1;
    row.setAttribute('data-gave-up', steps.slice(0, count).join(' '));
  }
  return count;
}

/** A row that a list has many of, as it's fitted. */
interface Listed {
  readonly steps: readonly string[];
  /** Hears how many steps it has given up. */
  readonly say: (given: number) => void;
  /** How many it has given up. */
  given: number;
  /** How wide what it draws is with each number of steps given up that it didn't fit with. */
  needs: number[];
}

/** How many of the rows still to fit are fitted at once, as there's time. */
const FITTED_LATER = 8;

/**
 * The rows of `useGiveUpInList` on the page. They're fitted together, a step of all that don't fit
 * yet at a time, so the page is laid out once a step, not once a step for each row. How wide each
 * was before it gave a step up is kept, so as a list is dragged wider or narrower, only a row whose
 * steps change is drawn again. Those within a window's height of the window are fitted before it's
 * painted, and the rest as there's time.
 */
class ListedRows {
  readonly #rows = new Map<Element, Listed>();
  /** Those that say something else since they were fitted. */
  readonly #changed = new Set<Element>();
  /** Those further off the window, still to fit. */
  readonly #later = new Set<Element>();
  #idle = 0;
  #sized: ResizeObserver | undefined;

  /** Fits `row` as it's first laid out, before it's painted, and as its width changes. */
  add(row: HTMLElement, steps: Listed['steps'], say: Listed['say']): () => void {
    if (this.#rows.size === 0) this.#start();
    this.#rows.set(row, { steps, say, given: 0, needs: [] });
    this.#sized?.observe(row);
    return () => {
      this.#rows.delete(row);
      this.#later.delete(row);
      this.#sized?.unobserve(row);
      if (this.#rows.size === 0) this.#stop();
    };
  }

  /** Fits `row` again, before it's painted, as it says something else. */
  changed(row: HTMLElement): void {
    if (this.#changed.size === 0) {
      queueMicrotask(() => {
        const rows = [...this.#changed];
        this.#changed.clear();
        this.#fitAnew(rows);
      });
    }
    this.#changed.add(row);
  }

  /** Fits `rows` from the start: how wide what they draw is has changed. */
  #fitAnew(rows: Iterable<Element>): void {
    const those = [...rows];
    for (const row of those) {
      const listed = this.#rows.get(row);
      if (!listed) continue;
      listed.needs = [];
      this.#give(row, listed, 0);
    }
    this.#fit(those);
  }

  /** Fits `rows`, those far off the window later, unless `all` are to be now. */
  #fit(rows: readonly Element[], all = false): void {
    const fitted = rows.flatMap((row) => {
      const listed = this.#rows.get(row);
      if (!listed) return [];
      this.#later.delete(row);
      return [{ row, listed, room: row.clientWidth }];
    });
    for (const { row, listed, room } of fitted) {
      const enough = listed.needs.findIndex((need) => need <= room);
      if (enough !== -1) this.#give(row, listed, enough);
    }
    let left = fitted;
    while (left.length > 0) {
      left = left.filter(({ row, listed, room }) => {
        if (listed.given === listed.steps.length) return false;
        const need = row.scrollWidth;
        if (need <= room) return false;
        if (!all && !nearWindow(row)) {
          this.#fitLater(row);
          return false;
        }
        listed.needs[listed.given] = need;
        return true;
      });
      for (const { row, listed } of left) this.#give(row, listed, listed.given + 1);
    }
    for (const { listed } of fitted) listed.say(listed.given);
  }

  #fitLater(row: Element): void {
    this.#later.add(row);
    if (this.#idle !== 0) return;
    this.#idle = requestIdleCallback((deadline) => {
      this.#idle = 0;
      do this.#fit([...this.#later].slice(0, FITTED_LATER), true);
      while (this.#later.size > 0 && deadline.timeRemaining() > 0);
      const [next] = this.#later;
      if (next) this.#fitLater(next);
    });
  }

  /** Has `row` draw itself with its first `given` steps given up. */
  #give(row: Element, listed: Listed, given: number): void {
    if (listed.given === given) return;
    listed.given = given;
    listed.needs.length = Math.min(listed.needs.length, given);
    if (given === 0) row.removeAttribute('data-gave-up');
    else row.setAttribute('data-gave-up', listed.steps.slice(0, given).join(' '));
  }

  readonly #facesLoaded = (): void => this.#fitAnew(this.#rows.keys());

  #start(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.#sized = new ResizeObserver((entries) => this.#fit(entries.map((each) => each.target)));
    }
    // A test's page has no `document.fonts`.
    document.fonts?.addEventListener('loadingdone', this.#facesLoaded);
  }

  #stop(): void {
    this.#sized?.disconnect();
    this.#sized = undefined;
    document.fonts?.removeEventListener('loadingdone', this.#facesLoaded);
  }
}

/** Whether `row` is on screen, or within a window's height of it. */
function nearWindow(row: Element): boolean {
  const { top, bottom } = row.getBoundingClientRect();
  return bottom > -window.innerHeight && top < 2 * window.innerHeight;
}

const listedRows = new ListedRows();

/**
 * `useGiveUp` for a row that a list can have hundreds of: they're all fitted in one go. It's for a
 * row whose width is its list's to set, whatever it draws, which holds nothing marked `data-fit`,
 * and whose text says all it draws.
 */
export function useGiveUpInList(
  row: RefObject<HTMLElement | null>,
  steps: readonly string[],
): number {
  const [given, setGiven] = useState(0);
  useLayoutEffect(
    () => (row.current ? listedRows.add(row.current, steps, setGiven) : undefined),
    [row, steps],
  );
  const said = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!row.current) return;
    const says = row.current.textContent;
    if (said.current !== undefined && said.current !== says) listedRows.changed(row.current);
    said.current = says;
  });
  return given;
}

/** How far out {@link roomOf} looks for a box as wide as its container lets it be. */
const ROOM_DEPTH = 8;

/**
 * What the room `row` can have comes from, besides itself. A row as wide as what it draws, as one
 * beside a spacer is, keeps its width as the window widens, so its own size never says it has room
 * again: what's beside it, and beside each box out from it that's as wide as what it holds, up to
 * the first that's as wide as its container lets it be, which grows with the window, do.
 */
function roomOf(row: HTMLElement): Element[] {
  const room: Element[] = [];
  let at: Element = row;
  for (let depth = 0; depth < ROOM_DEPTH && !fills(at); depth += 1) {
    const holder = boxParent(at);
    if (!holder) break;
    for (const each of boxChildren(holder)) if (each !== at) room.push(each);
    room.push(holder);
    at = holder;
  }
  return room;
}

/**
 * Whether `element`'s width is its container's to set, not what it holds: a block in the flow, a
 * flex item that grows along its row or stretches across its column, a grid item. One taken out of
 * the flow ends the search: its room isn't its container's.
 */
function fills(element: Element): boolean {
  const style = getComputedStyle(element);
  if (style.position === 'absolute' || style.position === 'fixed') return true;
  const holder = boxParent(element);
  if (!holder) return true;
  const outer = getComputedStyle(holder);
  if (outer.display === 'flex' || outer.display === 'inline-flex') {
    if (outer.flexDirection.startsWith('row')) return Number.parseFloat(style.flexGrow) > 0;
    const align = style.alignSelf === 'auto' ? outer.alignItems : style.alignSelf;
    return align === 'stretch' || align === 'normal';
  }
  if (outer.display === 'grid' || outer.display === 'inline-grid') return true;
  return !style.display.startsWith('inline') && style.float === 'none';
}

/** The box `element` is laid out in: its parent, past any that draw no box (`display: contents`). */
function boxParent(element: Element): Element | null {
  let holder = element.parentElement;
  while (holder && getComputedStyle(holder).display === 'contents') holder = holder.parentElement;
  return holder;
}

/** The boxes laid out in `holder`: its children, and those of any that draw no box of their own. */
function boxChildren(holder: Element): Element[] {
  return [...holder.children].flatMap((each) =>
    getComputedStyle(each).display === 'contents' ? boxChildren(each) : [each],
  );
}

/** Whether `element` draws all it has: it, and what in it is marked `data-fit`, isn't cut short. */
function fits(element: HTMLElement): boolean {
  if (element.scrollWidth > element.clientWidth) return false;
  for (const each of element.querySelectorAll<HTMLElement>('[data-fit]')) {
    if (cutShort(each)) return false;
  }
  return true;
}

/**
 * Whether `element` is narrower than what it holds. One that cuts its own text short at its end
 * (`text-overflow: ellipsis`, as a name does) is cut by as little as a fraction of a pixel, which
 * its widths in whole pixels miss, so its text is measured as it's laid out. Anything else marked
 * `data-fit`, such as a group of parts, is measured by its widths alone: what's in it may be
 * drawn out of sight (`data-heard`) or cut by a part of its own, and still lay out text.
 */
function cutShort(element: HTMLElement): boolean {
  if (element.scrollWidth > element.clientWidth) return true;
  const style = getComputedStyle(element);
  if (style.textOverflow !== 'ellipsis') return false;
  const range = element.ownerDocument.createRange();
  range.selectNodeContents(element);
  // A test's page lays nothing out.
  if (typeof range.getBoundingClientRect !== 'function') return false;
  const { width } = element.getBoundingClientRect();
  if (element.offsetWidth === 0) return false;
  const edges =
    Number.parseFloat(style.paddingLeft) +
    Number.parseFloat(style.paddingRight) +
    Number.parseFloat(style.borderLeftWidth) +
    Number.parseFloat(style.borderRightWidth);
  // Both are measured on screen, as a popover opening scales them: its edges are scaled the same.
  const room = width - edges * (width / element.offsetWidth);
  return range.getBoundingClientRect().width - room > 0.01;
}
