// The tabs as the window knows them, and what main last said of each view of a pull request's tab.
// Only the tab feature writes here; other features read them through `shared.ts`.

import { sameLogin } from '@lo/github';
import { createStore } from 'zustand/vanilla';

import {
  onScreen,
  viewIds,
  type Files,
  type Local,
  type LocalState,
  type PullView,
  type Tab,
  type Tabs,
  type Without,
} from '../contract.ts';
import { takePlaces } from './places.ts';
import { forgetClosed, switching } from './switched.ts';

export interface TabsState {
  /** The tabs in the strip's order: none only until main first says. */
  readonly tabs: readonly Tab[];
  /** The tab on screen: undefined only until main first says. */
  readonly active: string | undefined;
  /** There's a closed tab to reopen. */
  readonly closed?: true | undefined;
  /** What a view is drawn without, by its id, where the window stopped on it more than once. */
  readonly without?: Readonly<Record<string, Without>> | undefined;
}

export const tabsStore = createStore<TabsState>()(() => ({ tabs: [], active: undefined }));

/** Shows the tabs main sent, each view new to the window from where main has the reader in it. */
export function showTabs({ tabs, active, closed, places = {}, without }: Tabs): void {
  takePlaces(tabs, places);
  tabsStore.setState({ tabs, active, closed, without }, true);
}

/** The tab on screen in `state`, as main sent it. */
export function tabOnScreen({ tabs, active }: TabsState): Tab | undefined {
  return tabs.find((tab) => tab.id === active);
}

/** Each tab main sent as its view on screen, made once, so what compares them sees no change. */
const onScreenViews = new WeakMap<Tab, Tab>();

/**
 * The tab on screen in `state`, as features that follow it see it: a pull request's tab as its view
 * on screen, by that view's id and its layer's number.
 */
export function activeOf(state: TabsState): Tab | undefined {
  const tab = tabOnScreen(state);
  if (!tab) return undefined;
  let view = onScreenViews.get(tab);
  if (!view) {
    view = onScreen(tab);
    onScreenViews.set(tab, view);
  }
  return view;
}

/**
 * Calls `listener` as another view comes to the front, before anything of it is drawn, so focus is
 * still where the reader had it: with the id of the view that leaves the screen, none where its tab
 * closed, the id of the one that comes, and whether that's in another tab, not another layer of the
 * same one. Returns a function that stops it.
 */
export function onFront(
  listener: (left: string | undefined, came: string | undefined, tab: boolean) => void,
): () => void {
  return tabsStore.subscribe((next, previous) => {
    const left = activeOf(previous)?.id;
    const came = activeOf(next)?.id;
    if (left === came) return;
    const open = left !== undefined && viewIds(next.tabs).includes(left);
    listener(open ? left : undefined, came, previous.active !== next.active);
  });
}

/** When each view of an open tab first came on screen, by its id. */
const cameAt = new Map<string, number>();

tabsStore.subscribe((next) => {
  const came = activeOf(next)?.id;
  if (came !== undefined && !cameAt.has(came)) cameAt.set(came, Date.now());
});

/** When view `id` first came on screen, or nothing where it hasn't. */
export function firstOnScreen(id: string): number | undefined {
  return cameAt.get(id);
}

/** A tab that isn't a pull request's and acts as an account: a repository's merge queue, or its glossary. */
export type PageTab = Extract<Tab, { kind: 'queue' | 'glossary' }>;

/** Whether `tab` is one that isn't a pull request's and acts as an account. */
export function isPage(tab: Tab | undefined): tab is PageTab {
  return tab?.kind === 'queue' || tab?.kind === 'glossary';
}

/**
 * Calls `listener` with each merge queue's tab, and each glossary's, as its repository is switched to
 * another account, and the one it acted as. Returns a function that stops it.
 */
export function followPages(listener: (tab: PageTab, from: string) => void): () => void {
  return tabsStore.subscribe((next, previous) => {
    for (const tab of next.tabs) {
      if (!isPage(tab)) continue;
      const was = previous.tabs.find(({ id }) => id === tab.id);
      if (isPage(was) && !sameLogin(was.login, tab.login)) listener(tab, was.login);
    }
  });
}

/** What main last said of each view of a pull request's tab, by the view's id. */
export interface PullsState {
  readonly views: ReadonlyMap<string, PullView>;
  readonly files: ReadonlyMap<string, Files>;
  readonly locals: ReadonlyMap<string, LocalState>;
}

export const pullsStore = createStore<PullsState>()(() => ({
  views: new Map(),
  files: new Map(),
  locals: new Map(),
}));

/** Keeps what main said of a view of a pull request's tab, while the tab is open. */
export function showPull(view: PullView): void {
  if (!isOpen(view.id)) return;
  switching(view, () => {
    const { views } = pullsStore.getState();
    pullsStore.setState({ views: new Map(views).set(view.id, view) });
  });
}

export function showFiles(files: Files): void {
  if (!isOpen(files.id)) return;
  const state = pullsStore.getState();
  pullsStore.setState({ files: new Map(state.files).set(files.id, files) });
}

export function showLocal({ id, state }: Local): void {
  if (!isOpen(id)) return;
  const { locals } = pullsStore.getState();
  pullsStore.setState({ locals: new Map(locals).set(id, state) });
}

/**
 * Whether `id` is a view of an open tab, as far as the window knows: a tab still opening counts.
 */
function isOpen(id: string): boolean {
  const { tabs } = tabsStore.getState();
  return tabs.length === 0 || viewIds(tabs).includes(id);
}

// A closed tab's views go with it.
tabsStore.subscribe((next) => {
  const open = new Set(viewIds(next.tabs));
  forgetClosed(open);
  for (const id of cameAt.keys()) if (!open.has(id)) cameAt.delete(id);
  const { views, files, locals } = pullsStore.getState();
  const keep = <T>(map: ReadonlyMap<string, T>) => new Map([...map].filter(([id]) => open.has(id)));
  if ([...views.keys(), ...files.keys(), ...locals.keys()].every((id) => open.has(id))) return;
  pullsStore.setState({ views: keep(views), files: keep(files), locals: keep(locals) });
});
