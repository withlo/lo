// The account a tab's repository acts as, as the window changes it: the accounts main says it may
// act as, the menu that lists them, the switch main makes of the one chosen, and what came of it.

import { sameLogin } from '@lo/github';
import { pressedByKey } from '@lo/ui';
import { NO_TARGET } from '@lo/ui/commands';
import { createStore } from 'zustand/vanilla';

import { notify, remark, saidBy } from '../../../window/commands/notices.tsx';
import { registry } from '../../../window/commands/registry.ts';
import { signInAgain } from '../../accounts/window/shared.ts';
import { viewIds, type Tab, type TabAccounts } from '../contract.ts';
import {
  refusedWords,
  rowsOf,
  staysWords,
  unlistedWords,
  type AccountChosen,
  type AccountFix,
  type AccountRows,
  type LeftBehind,
  type SwitchRefused,
} from './accountWords.ts';
import { makeTabState } from './kept.ts';
import { main } from './main.ts';
import { activeOf, followPages, isPage, pullsStore, tabsStore } from './store.ts';
import { followLeft, leftInRepo, type Left, type ViewSwitch } from './switched.ts';

/** The menu of accounts, open under what opened it. */
export interface AccountMenu {
  /** Its rows as it opened. */
  readonly rows: AccountRows;
  readonly opener: Element;
  /** A key opened it, so an account is highlighted, the first that can be switched to. */
  readonly keyed: boolean;
  /** What had focus as it was asked for, which gets it back. */
  readonly from: HTMLElement | SVGElement | undefined;
}

/** Each tab's menu, while it's open. */
export const menus = makeTabState<AccountMenu | undefined>(() => undefined);

/**
 * Why each tab's last switch came to nothing, or its menu didn't open, until it's put away or another
 * is asked for.
 */
export const refusals = makeTabState<SwitchRefused | undefined>(() => undefined);

/** What main last said of the accounts each tab may act as. */
export const accountsOf = makeTabState<TabAccounts | undefined>(() => undefined);

/** The repositories being switched, by name in lower case, each to which account. */
export const switchesStore = createStore<ReadonlyMap<string, string>>()(() => new Map());

/** A repository as `switchesStore` names it. */
export function repoKey({ owner, repo }: { owner: string; repo: string }): string {
  return `${owner}/${repo}`.toLowerCase();
}

/** Takes what main said of a tab's accounts: never over something newer. */
export function takeAccounts(given: TabAccounts): void {
  const known = accountsOf.get(given.id);
  if (known && known.order >= given.order) return;
  accountsOf.set(given.id, given);
}

/** Asks main which accounts tab `id` may act as, which it then keeps up to date. */
export async function askAccounts(id: string): Promise<TabAccounts | undefined> {
  const given = await main().accountsFor({ id });
  if (given) takeAccounts(given);
  return given && accountsOf.get(id);
}

/** Where each tab's menu opens from, while it's drawn: its header's button. */
const buttons = new Map<string, HTMLElement>();

/** Says the button tab `id`'s menu opens from, until it's called again with `null`. */
export function setAccountButton(id: string, button: HTMLElement | null): void {
  if (button) buttons.set(id, button);
  else buttons.delete(id);
}

/**
 * What tab `id`'s menu opens from, if it's drawn: its header's button, or the one that asks which
 * account it opens with, which is drawn only for the tab on screen.
 */
export function accountsOpener(id: string): Element | undefined {
  return buttons.get(id) ?? document.querySelector('[data-lo-accounts] button') ?? undefined;
}

/** How many menus were asked for: only the newest opens. */
let asks = 0;

/**
 * Opens tab `id`'s menu of accounts under `opener`, as they're known once main has said: `keyed`,
 * as a key asks for it. Focus goes back where it is now as the menu closes. Where main can't say and
 * never has, why is said as {@link sayFailed} says it.
 */
export async function openAccounts(id: string, opener: Element, keyed: boolean): Promise<void> {
  const active = document.activeElement;
  const from = active instanceof HTMLElement || active instanceof SVGElement ? active : undefined;
  asks += 1;
  const ask = asks;
  let accounts: TabAccounts | undefined;
  let failed: SwitchRefused | undefined;
  try {
    accounts = await askAccounts(id);
  } catch (error) {
    console.error('Lo couldn’t list a tab’s accounts:', error);
    accounts = accountsOf.get(id);
    failed = unlistedWords(saidBy(error));
  }
  // Another was asked for, or the reader went on to another tab.
  if (ask !== asks || !opener.isConnected) return;
  if (!accounts) {
    if (failed) sayFailed(id, failed, () => openAgain(id));
    return;
  }
  refusals.set(id, undefined);
  menus.set(id, { rows: rowsOf(accounts), opener, keyed, from });
}

/** A press of a button that opens tab `id`'s menu: by a key, or the pointer. */
export function pressAccounts(id: string, event: { detail: number; currentTarget: Element }): void {
  void openAccounts(id, event.currentTarget, pressedByKey(event));
}

/** Whether the pointer presses a button now, whose command opens a menu. */
let pointed = false;

/**
 * Notes a press of a button that a command's menu opens from, as it's heard on its way to it. Noted
 * until the press is over: microtasks run between what hears it on its way and the button.
 */
export function notePress(event: { detail: number }): void {
  pointed = !pressedByKey(event);
  setTimeout(() => {
    pointed = false;
  });
}

/** Opens tab `id`'s menu under `opener`, for a command: by a key, unless the pointer presses for it. */
export function askedFor(id: string, opener: Element): void {
  void openAccounts(id, opener, !pointed);
}

/**
 * Opens tab `id`'s menu from its button, as "Try again" does where it couldn't open: once focus has
 * gone back from that to where it was, which is where it goes as the menu closes.
 */
export function openAgain(id: string): void {
  queueMicrotask(() => {
    const opener = accountsOpener(id);
    if (opener) askedFor(id, opener);
  });
}

/** Closes tab `id`'s menu. */
export function closeAccounts(id: string): void {
  if (menus.get(id) !== undefined) menus.set(id, undefined);
}

/** Does what puts right why an account can't be used. */
export function fixAccount(fix: AccountFix): void {
  if (fix.kind === 'signIn') {
    signInAgain();
    return;
  }
  main()
    .openExternal({ url: fix.url })
    .catch((error: unknown) => console.error('Lo couldn’t open a page on GitHub:', error));
}

/** Does what row `chosen` of a menu says, but choosing an account. */
export function runChosen(chosen: Exclude<AccountChosen, { kind: 'account' }>): void {
  if (chosen.kind === 'add') registry().run('accounts.addAccount', NO_TARGET);
  else fixAccount(chosen.fix);
}

/** What an account left behind in a repository, there and in its tabs. */
interface Leaving {
  readonly from: string;
  readonly left: readonly Left[];
}

/**
 * What each repository's old accounts left behind, by their logins in lower case, as their switches
 * come: one, but where its tabs acted as several, as once one of them was removed.
 */
const leaving = new Map<string, Map<string, Leaving>>();

/**
 * Counts what `from` leaves behind in a tab of `repo`, `left`, and once a switch, in the repository,
 * as the tab is switched to `to`, where that was asked for here.
 */
function count(
  repo: { owner: string; repo: string },
  from: string,
  to: string,
  left: () => readonly Left[],
): void {
  const key = repoKey(repo);
  const asked = switchesStore.getState().get(key);
  if (asked === undefined || !sameLogin(asked, to)) return;
  const accounts = leaving.get(key) ?? new Map<string, Leaving>();
  leaving.set(key, accounts);
  const before = accounts.get(from.toLowerCase())?.left ?? leftInRepo(repo, from);
  const all = [...before, ...left()];
  accounts.set(from.toLowerCase(), { from, left: all });
  // Whether or not it comes to be said, as it doesn't where main answers that nothing was switched.
  for (const one of all) Promise.resolve(one).catch(() => undefined);
}

followLeft(({ view, from, to, left }: ViewSwitch) => {
  const tab = tabsStore.getState().tabs.find((each) => viewIds([each]).includes(view));
  if (tab?.kind === 'pull') count(tab, from, to, left);
});

// A merge queue's tab, and a glossary's, keep nothing of an account's of their own.
followPages((tab, from) => count(tab, from, tab.login, () => []));

/** All of `left` together, once main has said what the window doesn't keep. */
async function allOf(left: readonly Left[]): Promise<LeftBehind> {
  const sum = { drafts: 0, pending: 0 };
  for (const each of await Promise.allSettled(left.map((one) => Promise.resolve(one)))) {
    if (each.status === 'rejected') {
      console.error('Lo couldn’t count what stays with an account:', each.reason);
      continue;
    }
    sum.drafts += each.value.drafts;
    sum.pending += each.value.pending;
  }
  return sum;
}

/** The pull requests' tabs of the repository `key` names. */
function tabsOfRepo(key: string): Extract<Tab, { kind: 'pull' }>[] {
  return tabsStore
    .getState()
    .tabs.filter((tab) => tab.kind === 'pull')
    .filter((tab) => repoKey(tab) === key);
}

/** Whether `tab` is of the repository `key` names. */
function isOf(tab: Tab | undefined, key: string): boolean {
  return (tab?.kind === 'pull' || isPage(tab)) && repoKey(tab) === key;
}

/** How long a switch main made is waited for in the repository's views, in milliseconds. */
const HEARD_WITHIN = 1_000;

/**
 * Waits until every tab of `key`'s repository, and every view of one, that acts as an account acts as
 * `login`: what main pushes can come after its answer.
 */
async function heardOf(key: string, login: string): Promise<void> {
  const ids = () => viewIds(tabsOfRepo(key));
  const viewsHeard = () =>
    ids().every((id) => {
      const acting = pullsStore.getState().views.get(id)?.acting;
      return acting?.kind !== 'account' || sameLogin(acting.login, login);
    });
  const pagesHeard = () =>
    tabsStore
      .getState()
      .tabs.filter(isPage)
      .every((tab) => repoKey(tab) !== key || sameLogin(tab.login, login));
  const done = () => viewsHeard() && pagesHeard();
  if (done()) return;
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const heard = () => {
    if (done()) resolve(undefined);
  };
  const stops = [pullsStore.subscribe(heard), tabsStore.subscribe(heard)];
  const late = setTimeout(() => resolve(undefined), HEARD_WITHIN);
  await promise;
  clearTimeout(late);
  for (const stop of stops) stop();
}

/**
 * Says why tab `id`'s repository couldn't be switched, or its menu couldn't open: under the tab's
 * button while that's on screen, else in a toast, whose "Try again" does `again`.
 */
function sayFailed(id: string, refused: SwitchRefused, again: () => void): void {
  if (activeOf(tabsStore.getState())?.id === id && accountsOpener(id)) {
    refusals.set(id, refused);
    return;
  }
  const { title, reason = '', details, action } = refused;
  const run = () => {
    if (action?.kind === 'again') again();
    else if (action) fixAccount(action);
  };
  notify(title, reason, { details, action: action && { label: action.label, onClick: run } });
}

/**
 * Has tab `id`'s repository, `repo`, act as `login` in every tab of it, as main makes it so. What
 * stays with the account it had is said in a toast, with the way back; why it couldn't be, as
 * {@link sayFailed} says it.
 */
export async function switchTo(
  id: string,
  repo: { owner: string; repo: string },
  login: string,
): Promise<void> {
  const key = repoKey(repo);
  if (switchesStore.getState().has(key)) return;
  refusals.set(id, undefined);
  leaving.delete(key);
  switchesStore.setState(new Map(switchesStore.getState()).set(key, login), true);
  const again = () => switchBack(repo, login);
  try {
    const came = await main().switchAccount({ id, login });
    if (came.kind !== 'switched') {
      sayFailed(id, refusedWords(login, came), again);
      return;
    }
    await heardOf(key, login);
    for (const { from, left } of leaving.get(key)?.values() ?? []) {
      const words = staysWords(await allOf(left), from);
      if (words === undefined) continue;
      const known = accountsOf.get(id)?.accounts;
      // There's no way back to one that was removed.
      const back = known?.some((each) => sameLogin(each.login, from)) ?? true;
      remark(
        words,
        back ? { label: 'Switch back', onClick: () => switchBack(repo, from) } : undefined,
      );
    }
  } catch (error) {
    sayFailed(id, refusedWords(login, { kind: 'unasked', said: saidBy(error) }), again);
  } finally {
    leaving.delete(key);
    const now = new Map(switchesStore.getState());
    now.delete(key);
    switchesStore.setState(now, true);
  }
}

/**
 * Has `repo` act as `login` again, as "Switch back" does, or "Try again" of it: from the view on
 * screen, if it's one of the repository's, else from another tab of it.
 */
function switchBack(repo: { owner: string; repo: string }, login: string): void {
  const state = tabsStore.getState();
  const key = repoKey(repo);
  const shown = activeOf(state);
  const tab = isOf(shown, key) ? shown : state.tabs.find((each) => isOf(each, key));
  if (tab) {
    void switchTo(tab.id, repo, login);
    return;
  }
  const { title } = refusedWords(login, { kind: 'unasked', said: undefined });
  notify(title, `No tab of ${repo.owner}/${repo.repo} is open.`);
}
