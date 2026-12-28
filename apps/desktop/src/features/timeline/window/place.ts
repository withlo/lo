// Where the reader is in a timeline on screen, kept as rows come and go, and how far from the top it
// is: the box at its end while they write in it, or while the list is scrolled to its end, so what
// comes last shows above it; or else the row the keyboard is on, while it's on screen; or else the
// first row on screen. Taken just before what main sent goes on screen, and put back once it's
// drawn, so what the reader looks at stays where it is, and what changed above or below it moves
// instead. It says too whether anything on screen would move, or change, as rows take the place of
// those drawn, and which rows are on screen.

import { scrollWithEnd } from '@lo/ui';

import type { Changes } from './news.ts';
import { keysIn, type Row, rowNamed } from './rows.ts';

/** A place in a timeline: what's kept in place, by its row's key or `box`, and how far down it is. */
export interface ReadingPlace {
  readonly key: string;
  readonly offset: number;
}

/** What a place is kept by: a row, by its key, or the box at the end. */
const KEPT = 'li[data-key], [data-lo-timeline="box"]';

/** The key an element of `KEPT` is kept by. */
function keyOf(element: Element): string | undefined {
  if (element instanceof HTMLElement && element.dataset['key'] !== undefined) {
    return element.dataset['key'];
  }
  return element.matches('[data-lo-timeline="box"]') ? 'box' : undefined;
}

/** The element `key` names in `root`. */
function elementOf(root: HTMLElement, key: string): Element | undefined {
  for (const element of root.querySelectorAll(KEPT)) if (keyOf(element) === key) return element;
  return undefined;
}

/** How near the end, in pixels, a list scrolled there is, as a fraction of a pixel may be left. */
const AT_END = 1;

/**
 * Where the reader is in `root`, the timeline's scrolling element, the keyboard on the row
 * `keyboard`: the box at its end while focus is in it, or while `root` is scrolled to its end; or
 * else that row while it's on screen; or else the first row on screen, or the box, when it's all
 * there is. Nothing when nothing is.
 */
export function readingPlace(
  root: HTMLElement,
  keyboard: string | undefined,
): ReadingPlace | undefined {
  const frame = root.getBoundingClientRect();
  const onScreen = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return rect.bottom > frame.top && rect.top < frame.bottom;
  };
  const elements = [...root.querySelectorAll(KEPT)];
  const box = elements.find((element) => keyOf(element) === 'box');
  const atEnd = root.scrollTop + root.clientHeight >= root.scrollHeight - AT_END;
  const writing = box?.contains(root.ownerDocument.activeElement) ?? false;
  const rows = elements.filter((element) => keyOf(element) !== 'box' && onScreen(element));
  const boxed = box && onScreen(box) ? box : undefined;
  const kept =
    (writing || atEnd ? boxed : undefined) ??
    rows.find((element) => keyboard !== undefined && keyOf(element) === keyboard) ??
    rows[0] ??
    boxed;
  const key = kept && keyOf(kept);
  if (!kept || key === undefined) return undefined;
  return { key, offset: kept.getBoundingClientRect().top - frame.top };
}

/**
 * Scrolls `root`, which draws `rows`, so what `place` names is as far down as it was, with the room
 * that was under it: a row that's in one with others since is found by that one. Nothing when it's
 * gone, as a row deleted is.
 */
export function keepPlace(root: HTMLElement, place: ReadingPlace, rows: readonly Row[]): void {
  const element = elementOf(root, rowNamed(rows, place.key)?.key ?? place.key);
  if (!element) return;
  const offset = element.getBoundingClientRect().top - root.getBoundingClientRect().top;
  const by = offset - place.offset;
  if (Math.abs(by) >= 0.5) scrollWithEnd(root, by);
}

/** The box on screen of the row `key`, where `root` draws it. */
function boxOf(root: HTMLElement, key: string): DOMRect | undefined {
  return root.querySelector(`li[data-key="${CSS.escape(key)}"]`)?.getBoundingClientRect();
}

/** The foot of the row `key`, where `root` draws it, and of the threads under it, for a review. */
function footOf(root: HTMLElement, key: string): number | undefined {
  const isUnder = (element: Element | null | undefined): element is HTMLElement =>
    element instanceof HTMLElement && element.dataset['key']?.startsWith(`${key}/`) === true;
  let last = root.querySelector(`li[data-key="${CSS.escape(key)}"]`);
  while (isUnder(last?.nextElementSibling)) last = last.nextElementSibling;
  return last?.getBoundingClientRect().bottom;
}

/**
 * Whether nothing on screen in `root` moves or changes by itself as `changes` come to the rows it
 * draws, with the reader's place kept: what comes, goes or changes is all above the screen or under
 * it, or is what the reader did. A row of checks takes its new state where it is, a line as before.
 * It measures only the rows that says it by, as it's asked while the reader scrolls.
 */
export function movesNothing(root: HTMLElement, { under, changed, gone }: Changes): boolean {
  const frame = root.getBoundingClientRect();
  /** Whether nothing of the rows drawn that `keys` name is on screen, as far as their boxes say. */
  const away = (keys: readonly string[]) => {
    const boxes = keys.flatMap((key) => boxOf(root, key) ?? []);
    return (
      boxes.length > 0 && boxes.every((box) => box.bottom <= frame.top || box.top >= frame.bottom)
    );
  };
  for (const key of under) {
    const foot = key === undefined ? undefined : footOf(root, key);
    if (foot === undefined || (foot > frame.top && foot < frame.bottom)) return false;
  }
  return (
    gone.every((key) => away([key])) &&
    changed.every((row) => row.kind === 'checks' || away(keysIn(row)))
  );
}

/** How much of a row on screen, in pixels, the reader has seen it by: who it's from, at least. */
const SEEN = 40;

/** Which of the rows `keys` the reader has on screen in `root`. */
export function seenIn(root: HTMLElement, keys: ReadonlySet<string>): string[] {
  const frame = root.getBoundingClientRect();
  return [...keys].filter((key) => {
    const box = boxOf(root, key);
    if (!box) return false;
    const shown = Math.min(box.bottom, frame.bottom) - Math.max(box.top, frame.top);
    return shown > 0 && shown >= Math.min(SEEN, box.height);
  });
}

/** The room above the pane's top edge that the button saying what's new takes, in pixels. */
const BUTTON = 40;

/**
 * Whether the end of the rows `root` draws is out of sight above it, or too near its top edge for
 * the button there that says what's new, as with the box at its end taller than the screen.
 */
export function endsAbove(root: HTMLElement): boolean {
  const last = root.querySelector('li[data-key]:last-child');
  if (!last) return false;
  return last.getBoundingClientRect().bottom < root.getBoundingClientRect().top + BUTTON;
}
