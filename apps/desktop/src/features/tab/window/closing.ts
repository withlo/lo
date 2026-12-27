// Closing a tab, from the window. What the reader sent from it a moment before is handed to main
// first, so a comment sent as its tab closes still goes: a feature with something on its way there
// says what the closing waits for.

import { viewIds } from '../contract.ts';
import { main } from './main.ts';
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

/**
 * Closes tab `id`, or without one the tab on screen: as main has it, so two quick presses close two
 * tabs. At once, unless something of it is still on its way to main.
 */
export async function closeTab(id?: string): Promise<void> {
  const { tabs, active } = tabsStore.getState();
  const tab = tabs.find((each) => each.id === (id ?? active));
  const waits = (tab ? viewIds([tab]) : []).flatMap((view) =>
    [...listeners].flatMap((leaving) => leaving(view) ?? []),
  );
  if (tab && waits.length > 0) {
    await Promise.allSettled(waits);
    // Another tab may be on screen by now.
    await main().close({ id: tab.id });
    return;
  }
  await main().close(id === undefined ? {} : { id });
}
