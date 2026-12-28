// Closing a tab, from the window. What the reader sent from it a moment before is handed to main
// first, so a comment sent as its tab closes still goes: a feature with something on its way there
// says what the closing waits for. And so is where they are in it, for it to be opened again there.

import { viewIds } from '../contract.ts';
import { main } from './main.ts';
import { savePlaces } from './places.ts';
import { tabsStore } from './store.ts';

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

/** Has main close tab `id`, or without one the tab on screen, once it has where the reader is in it. */
function close(id?: string): Promise<void> {
  savePlaces();
  return main().close(id === undefined ? {} : { id });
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
  const waits = (tab ? viewIds([tab]) : []).flatMap((view) =>
    [...listeners].flatMap((leaving) => leaving(view) ?? []),
  );
  if (!tab || waits.length === 0) {
    await close(id);
    return;
  }
  const goes = Promise.allSettled(waits)
    // Another tab may be on screen by now.
    .then(() => close(tab.id))
    .finally(() => closing.delete(tab.id));
  closing.set(tab.id, goes);
  await goes;
}
