// Each tab's find bar: the view it's over, if any, and what's searched for, which stays as it
// closes, for the next search to start from. And the views a bar can search, each while it's on
// screen: what finds text in it, and how focus goes back to it as the bar closes.

import { isComing, type ViewFinder } from '@lo/ui';
import type { FindKey } from '@lo/ui/code';
import { NO_TARGET } from '@lo/ui/commands';

import { menuStale } from '../../../window/commands/bar.ts';
import { here, registry, returnToMiddle } from '../../../window/commands/registry.ts';
import { activeTab, middleShown, tabState } from '../../tab/window/shared.ts';

/** A tab's find bar. */
export interface Bar {
  /** The middle view it's open over, by id. */
  readonly over: string | undefined;
  readonly text: string;
  /** How many times the reader has asked for its field, which takes focus at each. */
  readonly asked: number;
}

export const bars = tabState<Bar>(() => ({ over: undefined, text: '', asked: 0 }));

/** A middle view on screen with text to search. */
export interface Findable {
  readonly finder: ViewFinder;
  /**
   * Gives focus back as the bar closes: to the view, where the search took the reader, or where it
   * was before, if it took them nowhere.
   */
  focus(): void;
}

/** Each tab's views on screen that can be searched, by the middle view's id. */
const findables = new Map<string, Map<string, Findable>>();

/**
 * Has `⌘F` search middle view `view` of tab `tab` through `findable`, while it's on screen. Returns a
 * function that stops it.
 */
export function offer(tab: string, view: string, findable: Findable): () => void {
  const views = findables.get(tab) ?? new Map<string, Findable>();
  findables.set(tab, views.set(view, findable));
  menuStale();
  return () => {
    if (views.get(view) !== findable) return;
    views.delete(view);
    if (views.size === 0 && findables.get(tab) === views) findables.delete(tab);
    menuStale();
  };
}

/** A view the keys search now. */
interface Searched extends Findable {
  readonly tab: string;
  readonly view: string;
}

/** The view on screen a search goes to: of two side by side, the one with focus, or that had it last. */
function searched(): Searched | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  const view = middleShown(tab.id);
  const findable = view === undefined ? undefined : findables.get(tab.id)?.get(view);
  if (view === undefined || findable === undefined) return 'Nothing to search here';
  return { ...findable, tab: tab.id, view };
}

/** The view with the bar open over it, if it is, in the tab on screen. */
function underBar(): Searched | undefined {
  const on = searched();
  return typeof on !== 'string' && bars.get(on.tab).over === on.view ? on : undefined;
}

/** The most of a selection a search starts with: past it, it's text to copy, not to look for. */
const SEED_MAX = 200;

/** What's selected in middle view `view`, where it's part of one line. */
function selectedIn(view: string): string | undefined {
  const selection = document.getSelection();
  const node = selection?.anchorNode;
  if (!selection || !node || selection.isCollapsed) return undefined;
  const element = node instanceof Element ? node : node.parentElement;
  if (inBar(element) || middleOf(element) !== view) return undefined;
  const text = selection.toString();
  return text.trim() === '' || text.includes('\n') || text.length > SEED_MAX ? undefined : text;
}

/** Whether `target` is in a find bar. */
export function inBar(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-lo-scope="find"]') !== null;
}

/** The middle view `element` is in, by id. */
export function middleOf(element: Element | null): string | undefined {
  return (
    element?.closest('[data-lo-middle-view]')?.getAttribute('data-lo-middle-view') ?? undefined
  );
}

/** Whether `⌘F` opens the bar now, or why not. */
export function openReady(): true | string {
  const on = searched();
  return typeof on === 'string' ? on : true;
}

/**
 * Opens the bar over the view on screen, or goes back to its field: on what's selected in the view,
 * or on what was searched for last, with its matches marked. The reader stays where they are, a place
 * in the tab's history, until they type or step.
 */
export function openBar(): void {
  const on = searched();
  if (typeof on === 'string') return;
  const text = selectedIn(on.view);
  if (!underBar()) leaveHere();
  bars.update(on.tab, (bar) => ({
    over: on.view,
    text: text ?? bar.text,
    asked: bar.asked + 1,
  }));
  on.finder.find(bars.get(on.tab).text, { stay: true });
}

/** Keeps where the reader is in the tab's history, for Back to come to after the search. */
function leaveHere(): void {
  const place = here();
  if (place) registry().history.record(place);
}

/** Searches the view the bar is over for `text`, as it's typed. */
export function typeText(tab: string, finder: ViewFinder | undefined, text: string): void {
  bars.update(tab, (bar) => ({ ...bar, text }));
  finder?.find(text);
}

/** Whether there's a match to go to, or may be yet: with none, the bar says so itself. */
export function stepReady(): true | string {
  const on = searched();
  if (typeof on === 'string') return on;
  if (!underBar()) return true;
  const { found } = on.finder;
  if (found === undefined) return '';
  const { count, more, looking, missed } = found;
  return count > 0 || more > 0 || looking || isComing(missed) || '';
}

/**
 * Goes to the next match or the one before: with the bar closed, as from the code's own `n`, it comes
 * back on what was searched for last, or, with nothing searched for yet, opens to be typed in.
 */
export function step(by: 1 | -1): void {
  const on = searched();
  if (typeof on === 'string') return;
  if (!underBar()) {
    const { text } = bars.get(on.tab);
    if (text === '') {
      openBar();
      return;
    }
    leaveHere();
    bars.update(on.tab, (bar) => ({ ...bar, over: on.view }));
    on.finder.find(text, { stay: true });
  }
  on.finder.step(by);
}

/** Whether what the view has collapsed holds more matches, or may, while it's being searched. */
export function moreReady(): true | string {
  const found = underBar()?.finder.found;
  return (found !== undefined && (found.looking || found.more > 0)) || '';
}

/** Shows the matches in what the view has collapsed, and goes to the first. */
export function showMore(): void {
  underBar()?.finder.showMore();
}

/**
 * Closes tab `tab`'s bar, with what it highlights. Focus in it goes back as {@link Findable.focus}
 * says; focus anywhere else stays.
 */
export function closeBar(tab: string): void {
  const { over } = bars.get(tab);
  if (over === undefined) return;
  const findable = findables.get(tab)?.get(over);
  bars.update(tab, (bar) => ({ ...bar, over: undefined }));
  if (inBar(document.activeElement)) {
    if (findable) findable.focus();
    else returnToMiddle();
  }
  findable?.finder.end();
}

/** Whether there's a bar to close. */
export function closeReady(): true | string {
  return underBar() !== undefined || '';
}

/** Closes the bar over the view on screen. */
export function closeHere(): void {
  const on = underBar();
  if (on) closeBar(on.tab);
}

/** Does what a code view's own key that searches asks for. */
export function pressed(key: FindKey): void {
  const command = { open: 'find.open', next: 'find.next', previous: 'find.previous' }[key];
  registry().run(command, NO_TARGET);
}
