// State a feature keeps for each open tab, and each view of a pull request's tab, which goes as the
// tab closes. State that says where the reader is in a view is kept by main too, for as long as the
// tab is open, so it's there again after a restart. The tab's own modules make theirs here; other
// features make theirs through `shared.ts`.

import { useSyncExternalStore } from 'react';
import type { z } from 'zod';
import { createStore } from 'zustand/vanilla';

import { viewIds, type PlacePart } from '../contract.ts';
import { keepSoon, placeWas } from './places.ts';
import { tabsStore } from './store.ts';

/**
 * State a feature keeps for each open tab: a value a tab, or a view of a pull request's tab, by its
 * id, forgotten as the tab closes.
 */
export interface TabState<T> {
  /** `tab`'s value: the one `initial` made for it, until it's set. */
  get(tab: string): T;
  set(tab: string, value: T): void;
  /** Sets `tab`'s value from its current one. */
  update(tab: string, change: (current: T) => T): void;
  /** Calls `listener` when a tab's value is set. Returns a function that stops it. */
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * How a view's state is kept across restarts, as one part of where the reader is in it: `K` is what's
 * kept of it, as JSON holds it.
 */
export interface Saved<T, K> {
  readonly part: PlacePart;
  /** What's kept, read as carefully as any outside value: what won't read is none. */
  readonly schema: z.ZodType<K>;
  /** What to keep of `value` in view `tab`, or nothing to forget it. */
  readonly write: (value: T, tab: string) => K | undefined;
  /** The value `kept` gives view `tab`, or nothing for its first one. */
  readonly read: (kept: K, tab: string) => T | undefined;
}

/** A value of a tab's, boxed, so a value that's undefined is still one. */
interface Box<T> {
  readonly value: T;
}

/**
 * Makes a store of a feature's state for each tab, a Zustand store of its own: what the tree has
 * open, say, so a tab shows it again when it's back on screen. A tab's value starts as `initial()`
 * makes it, the first time it's asked for, and goes when the tab closes. With `saved`, it's kept
 * across restarts too, each time it's set, and starts as it was kept.
 */
export function makeTabState<T, K = never>(initial: () => T, saved?: Saved<T, K>): TabState<T> {
  const store = createStore<ReadonlyMap<string, Box<T>>>()(() => new Map());
  /** The values `initial` made for tabs whose value hasn't been set, kept so each is made once. */
  const initials = new Map<string, Box<T>>();
  /** The value kept for `tab`, if there's one that reads. */
  const kept = (tab: string): T | undefined => {
    const read = saved?.schema.safeParse(placeWas(tab, saved.part));
    return read?.success ? saved?.read(read.data, tab) : undefined;
  };
  const boxOf = (tab: string): Box<T> => {
    const box = store.getState().get(tab) ?? initials.get(tab);
    if (box) return box;
    const made = { value: kept(tab) ?? initial() };
    initials.set(tab, made);
    return made;
  };
  const set = (tab: string, value: T) => {
    initials.delete(tab);
    store.setState(new Map(store.getState()).set(tab, { value }), true);
    if (saved) keepSoon(tab, saved.part, () => saved.write(value, tab));
  };
  // A closed tab's values go with it, its views' too.
  tabsStore.subscribe((next, previous) => {
    const open = new Set(viewIds(next.tabs));
    const closed = viewIds(previous.tabs).filter((id) => !open.has(id));
    for (const id of closed) initials.delete(id);
    const values = store.getState();
    if (!closed.some((id) => values.has(id))) return;
    store.setState(new Map([...values].filter(([id]) => open.has(id))), true);
  });
  return {
    get: (tab) => boxOf(tab).value,
    set,
    update: (tab, change) => set(tab, change(boxOf(tab).value)),
    subscribe: (listener) => store.subscribe(listener),
  };
}

/**
 * `tab`'s value in `state`, or what `select` picks from it, re-rendering when that changes. What
 * `select` returns is compared by identity, so it picks a value rather than making a new one.
 */
export function useKept<T>(state: TabState<T>, tab: string): T;
export function useKept<T, U>(state: TabState<T>, tab: string, select?: (value: T) => U): T | U;
export function useKept<T, U>(state: TabState<T>, tab: string, select?: (value: T) => U): T | U {
  const read = () => (select ? select(state.get(tab)) : state.get(tab));
  return useSyncExternalStore(state.subscribe, read);
}
