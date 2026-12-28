// What the Recent list's keys, menu and buttons do: move through it, open a row, here or on GitHub,
// open the link on the clipboard, and go to the filter.

import { bringBack, reveal, type CopySaid } from '@lo/ui';
import { NO_TARGET, type LinkTarget, type NoTarget, type RowTarget } from '@lo/ui/commands';
import { goingTo } from '@lo/ui/markdown';

import { announce, fail, notify, refuse } from '../../../window/commands/notices.tsx';
import { client } from '../../../window/ipc.ts';
import { contract as tabs, headingIn, isGithubPage } from '../../tab/contract.ts';
import type { Opened, RecentPull } from '../contract.ts';
import { main } from './main.ts';
import { rowKey, rowLink } from './pulls.ts';
import { chosenRow, filterRecent, recentStore, stepRow } from './rows.ts';
import { isNotPull, notPullLine, refusalReason } from './words.ts';

/** The links opened from the open box, and from the clipboard, since the window opened. */
export const openedLinks = new Set<string>();

/**
 * Keeps the pull requests opened lately, for the lists of them, which draw them at once: as main has
 * them now, and each time they change.
 */
export async function followRecent(): Promise<void> {
  let changed = false;
  main().subscribe('recents', (rows) => {
    changed = true;
    recentStore.setState({ rows });
  });
  let rows: RecentPull[] = [];
  try {
    rows = await main().recent();
  } catch (error) {
    console.error("Lo couldn't list the pull requests opened lately:", error);
  }
  // Those that came meanwhile are newer.
  if (!changed) recentStore.setState({ rows });
}

/** Has main read how the pull requests opened lately stand now, as a list of them shows. */
export async function refreshRecent(): Promise<void> {
  try {
    await main().refreshRecent();
  } catch (error) {
    console.error("Lo couldn't ask how the pull requests opened lately stand:", error);
  }
}

/** The rows the filter shows now. */
export function shownRows(): RecentPull[] {
  const { rows, query } = recentStore.getState();
  return filterRecent(rows ?? [], query);
}

/** Row `key`, as the list on screen draws it. */
function rowElement(key: string): HTMLElement | undefined {
  const list = document.querySelector('[data-lo-scope="recent"]');
  return list?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? undefined;
}

/** Moves the list's choice `step` rows, stopping at the ends, and brings it on screen. */
export function stepChosen(step: 1 | -1): void {
  const next = stepRow(shownRows(), recentStore.getState().chosen, step);
  if (!next) return;
  recentStore.setState({ chosen: rowKey(next) });
  const row = rowElement(rowKey(next));
  if (row) reveal(row);
}

/**
 * Says why opening a link did nothing, when it did: that it isn't a pull request link, for text
 * that isn't one; else what failed, `title`, and why; or, with no link at all, the reason alone.
 */
export function said(title: string, done: Opened): void {
  if (done.kind !== 'refused') return;
  if (done.why === 'empty') refuse('No link to open');
  // Text that isn't a link to one is a warning, as the open box draws it; anything else failed.
  else if (isNotPull(done.why)) {
    notify('Not a pull request link', notPullLine(done.why) ?? '', { tone: 'warning' });
  } else notify(title, refusalReason(done.why) ?? '', { tone: 'danger' });
}

/** What main or the system said went wrong, as it came, for Details. */
function details(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined;
}

/** Whether the list has rows for `j` and `k` to move through, with nothing to say without. */
export function steppable(): true | '' {
  return shownRows().length > 0 || '';
}

/** The row `target` names, or, with none, the one chosen, while the list shows it. */
function rowAt(target: RowTarget | NoTarget): RecentPull | undefined {
  const shown = shownRows();
  return target.kind === 'row'
    ? shown.find((row) => rowKey(row) === target.row)
    : chosenRow(shown, recentStore.getState().chosen);
}

/**
 * What a key in the list acts on: the row chosen, saying what brings that back where it's scrolled
 * out of sight, or nothing while it shows none.
 */
export function chosenTarget(): RowTarget | NoTarget {
  const chosen = rowAt(NO_TARGET);
  if (!chosen) return NO_TARGET;
  const key = rowKey(chosen);
  const row = rowElement(key);
  const line = row && bringBack(row);
  return { kind: 'row', row: key, ...(line && { away: { line } }) };
}

/** Whether a row's right-click menu lists what Recent does with one: on its own rows only. */
export function onRecentRow(target: RowTarget | NoTarget): boolean {
  return target.kind !== 'row' || rowAt(target) !== undefined;
}

/** Whether there's a row at `target` to open, or why not. */
export function openable(target: RowTarget | NoTarget): true | string {
  return rowAt(target) ? true : 'No pull request highlighted';
}

/** Opens the row `target` names, or the one chosen, on GitHub, in the browser. */
export async function openOnGithub(target: RowTarget | NoTarget): Promise<void> {
  const row = rowAt(target);
  if (!row) return;
  try {
    await client(tabs).openExternal({ url: rowLink(row) });
  } catch (error) {
    console.error("Lo couldn't open the pull request's page:", error);
    notify('Couldn’t open the page', '', { details: details(error), tone: 'danger' });
  }
}

/** Opens the row `target` names, or the one chosen, in a tab. */
export async function openRow(target: RowTarget | NoTarget): Promise<void> {
  const opening = rowAt(target);
  if (!opening) return;
  recentStore.setState({ chosen: rowKey(opening) });
  const title = `Couldn’t open #${opening.number}`;
  try {
    const chose = opening.login === null ? {} : { chose: { login: opening.login } };
    const heading = headingIn(opening);
    const shows = heading === undefined ? {} : { heading };
    said(title, await main().open({ text: rowLink(opening), ...chose, ...shows }));
  } catch (error) {
    console.error("Lo couldn't open the pull request:", error);
    notify(title, '', { details: details(error), tone: 'danger' });
  }
}

/**
 * Follows a link to `url` in a comment or an overview, as `goingTo` says: opens it, or copies its
 * address, which resolves with how that went, for the link to say where it is.
 */
export function followLink(url: string): Promise<CopySaid> | undefined {
  const going = goingTo(url);
  if (going?.kind === 'copies') return copyAddress(going.url);
  if (going) void openAddress(going.url);
  return undefined;
}

async function copyAddress(url: string): Promise<CopySaid> {
  try {
    await client(tabs).copy({ text: url });
    return 'copied';
  } catch (error) {
    console.error("Lo couldn't copy a link:", error);
    return 'failed';
  }
}

/** Runs `open`, which opens a link, and says so when it fails. */
async function tryToOpen(open: () => Promise<void>): Promise<void> {
  try {
    await open();
  } catch (error) {
    console.error("Lo couldn't open the link:", error);
    notify('Couldn’t open the link', '', { details: details(error), tone: 'danger' });
  }
}

/**
 * Opens `url`, an `https` page: a pull request in its tab, any other in the browser. Says why when
 * it opens nothing.
 */
function openAddress(url: string): Promise<void> {
  return tryToOpen(async () => said('Couldn’t open the link', await main().open({ text: url })));
}

/**
 * What the menu of a link calls opening its page in the browser, by where that is; nothing for an
 * address Lo only copies (`goingTo`).
 */
export function pageName({ url }: LinkTarget): string | undefined {
  const going = goingTo(url);
  if (going?.kind !== 'opens') return undefined;
  return isGithubPage(going.url) ? 'Open on GitHub' : 'Open in browser';
}

/** Opens the page a link is to in the browser: a pull request's too, which following it opens in Lo. */
export async function openLinkOf({ url }: LinkTarget): Promise<void> {
  const going = goingTo(url);
  if (going?.kind !== 'opens') return;
  if (isGithubPage(going.url)) {
    await tryToOpen(() => client(tabs).openExternal({ url: going.url }));
  } else await openAddress(going.url);
}

/** Copies the address a link's writer gave, and says so, or that it couldn't. */
export async function copyLinkOf({ url }: LinkTarget): Promise<void> {
  const going = goingTo(url);
  const address = going?.kind === 'copies' ? going.url : url;
  if ((await copyAddress(address)) === 'copied') announce('Copied link');
  else fail('Couldn’t copy the link');
}

/** Opens the pull request link on the clipboard, which main reads; or says there's none. */
export async function pasteLink(): Promise<void> {
  try {
    const link = await main().clipboard();
    if (link === null) {
      refuse('No pull request link on the clipboard');
      return;
    }
    openedLinks.add(link);
    said('Couldn’t open the link', await main().open({ text: link }));
  } catch (error) {
    console.error("Lo couldn't open the link on the clipboard:", error);
    notify('Couldn’t open the link', '', { details: details(error), tone: 'danger' });
  }
}

let filterField: HTMLInputElement | null = null;

/** Where the filter is, while the list shows one. */
export function setFilterField(field: HTMLInputElement | null): void {
  filterField = field;
}

/** Empties the filter, and goes to it, so what's typed next filters again. */
export function clearFilter(): void {
  recentStore.setState({ query: '' });
  filterField?.focus();
}

/** Whether the filter holds anything to clear, or why not. */
export function canClearFilter(): true | string {
  return recentStore.getState().query === '' ? 'The filter is empty' : true;
}

/** Whether there's anything to filter, and so a filter to go to, or why not. */
export function filterable(): true | string {
  return (recentStore.getState().rows ?? []).length > 0 || 'No pull requests to filter';
}

/** Goes to the filter, with what it holds selected. */
export function focusFilter(): void {
  filterField?.focus();
  filterField?.select();
}
