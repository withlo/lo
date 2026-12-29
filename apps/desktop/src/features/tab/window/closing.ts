// Closing a tab, or several, from the window. What the reader sent from one a moment before is
// handed to main first, so a comment sent as its tab closes still goes: a feature with something on
// its way there says what the closing waits for. And so is where they are in it, for it to be opened
// again there.

import { viewIds, type Tab } from '../contract.ts';
import { main } from './main.ts';
import { savePlaces } from './places.ts';
import { pullsStore, tabsStore } from './store.ts';
import { stripTab } from './strip.ts';

/** What a feature has yet to hand to main from view `view`, once it has: nothing, as it mostly is. */
export type Leaving = (view: string) => Promise<unknown> | undefined;

const listeners = new Set<Leaving>();

/** Has a tab's closing wait for what `leaving` says of each of its views. Returns what stops it. */
export function onClosing(leaving: Leaving): () => void {
  listeners.add(leaving);
  return () => {
    listeners.delete(leaving);
  };
}

/** Each tab that closes once what's on its way from it has reached main, by its id. */
const closing = new Map<string, Promise<void>>();

/**
 * Has main close tabs `ids`, in turn and in one go, or with none the tab on screen, once it has where
 * the reader is in each.
 */
function close(...ids: string[]): Promise<void> {
  savePlaces();
  return main().close(ids.length === 0 ? {} : { ids });
}

/**
 * Closes `tabs`, none of them closing yet, in one go, once what they have on its way has reached
 * main. With nothing on its way, main is asked at once, to close `now`.
 */
async function closeAll(
  tabs: readonly Tab[],
  now: readonly string[] = tabs.map(({ id }) => id),
): Promise<void> {
  const waits = viewIds(tabs).flatMap((view) =>
    [...listeners].flatMap((leaving) => leaving(view) ?? []),
  );
  if (waits.length === 0) {
    await close(...now);
    return;
  }
  const ids = tabs.map(({ id }) => id);
  const goes = Promise.allSettled(waits)
    .then(() => close(...ids))
    .finally(() => {
      for (const id of ids) closing.delete(id);
    });
  for (const id of ids) closing.set(id, goes);
  await goes;
}

/**
 * Closes tab `id`, or without one the tab on screen: as main has it, so two quick presses close two
 * tabs. At once, unless something of it is still on its way to main.
 */
export async function closeTab(id?: string): Promise<void> {
  const { tabs, active } = tabsStore.getState();
  const tab = tabs.find((each) => each.id === (id ?? active));
  const going = tab && closing.get(tab.id);
  if (going) {
    await going;
    // Pressed again while the tab on screen waits to go: it's the next one's.
    if (id === undefined) await close();
    return;
  }
  await closeAll(tab ? [tab] : [], id === undefined ? [] : [id]);
}

/**
 * Closes `tabs` in one go, from the last to the first, so opening them again one by one puts each
 * where it was. The one on screen goes last, so it's the first to come back.
 */
async function closeEach(tabs: readonly Tab[]): Promise<void> {
  const { active } = tabsStore.getState();
  const onScreen = (tab: Tab): number => Number(tab.id === active);
  const left = tabs
    .filter(({ id }) => !closing.has(id))
    .toReversed()
    .toSorted((one, other) => onScreen(one) - onScreen(other));
  const going = tabs.flatMap(({ id }) => closing.get(id) ?? []);
  await Promise.all(left.length === 0 ? going : [...going, closeAll(left)]);
}

/** Every tab but `id`, or without one the tab on screen. */
export function tabsBeside(id?: string): readonly Tab[] {
  const { tabs, active } = tabsStore.getState();
  return tabs.filter((tab) => tab.id !== (id ?? active));
}

/** Closes every tab but `id`, or without one the tab on screen, which leaves `id` on screen. */
export async function closeOthers(id?: string): Promise<void> {
  await closeEach(tabsBeside(id));
}

/**
 * The tabs of a merged pull request, as the strip says it stands: not a stack's, whose other layers
 * may be open.
 */
export function mergedTabs(): readonly Tab[] {
  const { views } = pullsStore.getState();
  return tabsStore.getState().tabs.filter((tab) => {
    const drawn = stripTab(tab, views);
    return drawn.kind === 'pull' && drawn.state === 'merged' && (drawn.stack ?? 1) === 1;
  });
}

/** Closes the tabs of a merged pull request. */
export async function closeMerged(): Promise<void> {
  await closeEach(mergedTabs());
}
