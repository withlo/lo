// The repositories' glossaries' tabs in main: for each one open, its repository's definitions, read
// as the tab's account and sent to the window as a pull request's tab's are, by the tab's id. The
// definitions are what the tab shows, so they're read in a turn of their own, ahead of reads in the
// background: as the tab is shown, if they weren't read in the last 30 s, and then as they fall due
// while it's on screen, every 5 minutes, never sooner than GitHub asks or a failure's wait. Nothing
// is read while Settings turns overviews off. Nothing here calls Electron.

import { RepoRef } from '@lo/github';

import type { GlossaryTab, Tabs } from '../../tab/contract.ts';
import type { StoreState } from '../contract.ts';
import { TabStore, type Stores } from './terms.ts';

/** How often a glossary's tab on screen asks whether its definitions are due a read. */
export const GLOSSARY_TICK = 30_000;

/** A glossary's tab open: the tab, and its repository's definitions. */
interface Open {
  tab: GlossaryTab;
  readonly store: TabStore;
}

export interface GlossaryOptions {
  /** Where definitions are read and kept, the same for every tab. */
  readonly stores: () => Stores;
  /** Tells the window a tab's definitions, each time they change. */
  readonly publish: (state: StoreState) => void;
  /** Calls `tick` every `every` milliseconds until the function it returns. */
  readonly every?: ((tick: () => void, every: number) => () => void) | undefined;
}

/** Every glossary's tab open, and its repository's definitions. */
export class GlossaryTabs {
  readonly #options: GlossaryOptions;
  readonly #open = new Map<string, Open>();
  /** The tab whose definitions are read as they fall due, while it's on screen and Lo is. */
  #shown: string | undefined;
  #stopTicking: (() => void) | undefined;

  constructor(options: GlossaryOptions) {
    this.#options = options;
  }

  /**
   * Follows the glossaries' tabs in `list`, while overviews are `on`: each new one's definitions
   * followed as its account reads them, and those closed forgotten. The one on screen, while Lo is
   * in the `foreground`, reads them as it's shown, and as they fall due.
   */
  follow(list: Tabs, on: boolean, foreground: boolean): void {
    const listed = new Map<string, GlossaryTab>();
    if (on) for (const tab of list.tabs) if (tab.kind === 'glossary') listed.set(tab.id, tab);
    for (const [id, open] of this.#open) {
      if (listed.has(id)) continue;
      open.store.close();
      this.#open.delete(id);
    }
    for (const tab of listed.values()) {
      let open = this.#open.get(tab.id);
      if (!open) {
        open = {
          tab,
          store: new TabStore({
            id: tab.id,
            stores: this.#options.stores(),
            publish: this.#options.publish,
          }),
        };
        this.#open.set(tab.id, open);
      }
      const switched = open.tab.login.toLowerCase() !== tab.login.toLowerCase();
      open.tab = tab;
      open.store.update({ kind: 'account', login: tab.login }, new RepoRef(tab.owner, tab.repo));
      // One on screen is read as the account it was switched to at once.
      if (switched && foreground && list.active === tab.id) open.store.readShown(true);
    }
    const shown = foreground && listed.has(list.active) ? list.active : undefined;
    if (shown === this.#shown) return;
    this.#shown = shown;
    this.#stopTicking?.();
    this.#stopTicking = undefined;
    if (shown === undefined) return;
    this.#open.get(shown)?.store.readShown(true);
    const every =
      this.#options.every ??
      ((tick, ms) => {
        const timer = setInterval(tick, ms);
        return () => clearInterval(timer);
      });
    this.#stopTicking = every(() => this.#open.get(shown)?.store.readShown(false), GLOSSARY_TICK);
  }

  /** Glossary tab `id`, while it's open and followed. */
  tab(id: string): GlossaryTab | undefined {
    return this.#open.get(id)?.tab;
  }

  /** Glossary tab `id`'s definitions, while it's open and followed. */
  store(id: string): TabStore | undefined {
    return this.#open.get(id)?.store;
  }

  /** Lo quits, or overviews go: nothing more is read. */
  stop(): void {
    this.#stopTicking?.();
    this.#stopTicking = undefined;
    this.#shown = undefined;
    for (const { store } of this.#open.values()) store.close();
    this.#open.clear();
  }
}
