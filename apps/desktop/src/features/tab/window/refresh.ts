// The reader's refresh: `⌘R` or `F5` reads what the tab on screen shows from GitHub again, at once. Main
// reads a pull request's tab's pull request and all it shows of it, what its middle views on
// screen show first, a merge queue's tab's queue, and a glossary's tab the repository's
// definitions. The tab's mark in the strip turns until
// that's in, and for 400 ms at least, so a quick answer still shows it; asking again meanwhile asks
// nothing more. It takes a newer push too, and where the diff starts once the base branch changed, as
// soon as Lo knows of it, but never from under a reader who has a comment box open or has done
// anything since: it then shows as its banner does.
// Nothing here draws.

import { createStore } from 'zustand/vanilla';

import { inputsSoFar } from '../../../window/inputs.ts';
import { writingIn } from '../../comments/window/shared.ts';
import { frontView, type FrontView } from '../contract.ts';
import { asksForDiff } from './asks.ts';
import { newestOf } from './banners.ts';
import { main } from './main.ts';
import { dismissedNewer } from './newer.ts';
import { refreshTaken } from './refreshes.ts';
import { viewsShown } from './shared.ts';
import { activeOf, pullsStore, tabsStore } from './store.ts';

/** The tabs being read again, by their ids in the strip. */
export const refreshingStore = createStore<{ readonly ids: ReadonlySet<string> }>()(() => ({
  ids: new Set<string>(),
}));

function mark(id: string, on: boolean): void {
  const ids = new Set(refreshingStore.getState().ids);
  if (on) ids.add(id);
  else ids.delete(id);
  refreshingStore.setState({ ids });
}

/**
 * Why the tab on screen can't be read again now, or `true` when it can. Recent and Settings show
 * nothing read from GitHub, and Recent reads its list again each time it's shown.
 */
export function refreshable(): true | string {
  const state = tabsStore.getState();
  const tab = activeOf(state);
  if (!tab || state.active === undefined) return '';
  switch (tab.kind) {
    case 'pull': {
      const connection = pullsStore.getState().views.get(tab.id)?.connection;
      if (connection?.kind === 'signedOut') return 'Sign in again to refresh';
      if (connection?.kind === 'rateLimited') return 'Rate limit reached';
      return true;
    }
    case 'queue':
    case 'glossary':
      return true;
    case 'recent':
    case 'settings':
      return '';
    default:
      tab satisfies never;
      return '';
  }
}

/**
 * The middle views on screen in pull request's tab `tab`, left to right, by the feature that draws
 * each: a view's id is `<feature>.<name>`.
 */
function frontOf(tab: string): FrontView[] {
  return viewsShown(tab).flatMap((id) => {
    const read = frontView.safeParse(id.split('.')[0]);
    return read.success ? [read.data] : [];
  });
}

/**
 * How long the tab's mark turns at least, from the press: an answer that's in at once would
 * otherwise show it for a frame, a flicker the reader can't read as the refresh they asked for.
 */
export const MARKED_MS = 400;

/**
 * The refreshes under way that may put a newer push on screen, by the view of a pull request's tab
 * they read: how much the reader had done as they last asked for one.
 */
const asked = new Map<string, number>();

/**
 * Has view `view` show the pull request's newest revision, from where its diff starts now, as the
 * reader's refresh does, while they're still where they were as they asked for it: what Lo knows of
 * now, or the first it hears of until the returned function is called, which looks once more, as
 * main's answer may come before what it says of the pull request. Once they've done anything since, or
 * while a comment box is open, nothing changes on screen.
 */
function takesPush(view: string): () => void {
  asked.set(view, inputsSoFar());
  let taken: string | undefined;
  const still = () =>
    inputsSoFar() === asked.get(view) &&
    activeOf(tabsStore.getState())?.id === view &&
    !writingIn(view);
  const load = () => {
    asksForDiff(view);
    main()
      .reload({ id: view })
      .catch((error: unknown) => console.error("Lo couldn't show the newer push:", error));
  };
  const look = () => {
    const newer = newestOf(pullsStore.getState().views.get(view));
    if (newer === null || newer === taken || !still()) return;
    taken = newer;
    load();
  };
  look();
  const stop = pullsStore.subscribe(look);
  return () => {
    stop();
    // Main shows the newest it has, if that isn't on screen.
    if (taken === undefined && still()) load();
    asked.delete(view);
  };
}

/**
 * Reads the tab on screen again from GitHub, its mark turning in the strip until that's in, and
 * for `MARKED_MS` at least. A pull request's newest revision takes the place of the one on screen,
 * where the reader is in it, unless they've moved on or are writing (`takesPush`). Where what's open
 * over it takes the refresh, as the merge panel may, that's all it does.
 */
export async function refresh(): Promise<void> {
  const state = tabsStore.getState();
  const tab = activeOf(state);
  const { active } = state;
  if (!tab || active === undefined || refreshable() !== true) return;
  if (tab.kind === 'pull' && refreshTaken(tab.id)) return;
  if (refreshingStore.getState().ids.has(active)) {
    // Asked again: they're still here.
    if (asked.has(tab.id)) asked.set(tab.id, inputsSoFar());
    return;
  }
  const pressed = Date.now();
  mark(active, true);
  let settle: (() => void) | undefined;
  if (tab.kind === 'pull') {
    // One the reader put away is said again: they've asked what's new.
    dismissedNewer.set(tab.id, null);
    settle = takesPush(tab.id);
  }
  try {
    // A pull request's tab by its view on screen, which main reads, what's on screen first.
    await main().refresh(
      tab.kind === 'pull' ? { id: tab.id, front: frontOf(tab.id) } : { id: tab.id },
    );
  } catch (error) {
    console.error("Lo couldn't read the tab again:", error);
  } finally {
    settle?.();
    const left = pressed + MARKED_MS - Date.now();
    if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
    mark(active, false);
  }
}
