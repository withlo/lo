// What the Recent list's keys, menu and buttons do: move through it, open a row, here or on GitHub,
// open the link on the clipboard, and go to the filter.

import { NO_TARGET, type NoTarget, type RowTarget } from '@lo/ui/commands';

import { notify, refuse } from '../../../window/commands/notices.tsx';
import { client } from '../../../window/ipc.ts';
import { contract as tabs } from '../../tab/contract.ts';
import type { Opened, RecentPull } from '../contract.ts';
import { main } from './main.ts';
import { chosenRow, filterRecent, recentStore, rowKey, rowLink, stepRow } from './rows.ts';
import { isNotPull, notPullLine, refusalReason } from './words.ts';

/** Asks main for the pull requests opened lately, for the list. */
export async function loadRecent(): Promise<void> {
  try {
    recentStore.setState({ rows: await main().recent() });
  } catch (error) {
    console.error("Lo couldn't list the pull requests opened lately:", error);
    recentStore.setState({ rows: [] });
  }
}

/** The rows the filter shows now. */
export function shownRows(): RecentPull[] {
  const { rows, query } = recentStore.getState();
  return filterRecent(rows ?? [], query);
}

/** Moves the list's choice `step` rows, stopping at the ends. */
export function stepChosen(step: 1 | -1): void {
  const next = stepRow(shownRows(), recentStore.getState().chosen, step);
  if (next) recentStore.setState({ chosen: rowKey(next) });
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

/** What a key in the list acts on: the row chosen, or nothing while it shows none. */
export function chosenTarget(): RowTarget | NoTarget {
  const row = rowAt(NO_TARGET);
  return row ? { kind: 'row', row: rowKey(row) } : NO_TARGET;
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
    said(title, await main().open({ text: rowLink(opening) }));
  } catch (error) {
    console.error("Lo couldn't open the pull request:", error);
    notify(title, '', { details: details(error), tone: 'danger' });
  }
}

/**
 * Opens `url`, an `https` link followed in a view, such as one in an overview: a pull request in
 * its tab, any other page in the browser. Says why when it opens nothing.
 */
export async function followLink(url: string): Promise<void> {
  try {
    said('Couldn’t open the link', await main().open({ text: url }));
  } catch (error) {
    console.error("Lo couldn't open the link:", error);
    notify('Couldn’t open the link', '', { details: details(error), tone: 'danger' });
  }
}

/** Opens the pull request link on the clipboard, which main reads; or says there's none. */
export async function pasteLink(): Promise<void> {
  try {
    const link = await main().clipboard();
    if (link === null) {
      refuse('No pull request link on the clipboard');
      return;
    }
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

/** Whether the list shows a filter to go to, or why not: there's nothing to filter yet. */
export function filterable(): true | string {
  return filterField ? true : 'No pull requests to filter';
}

/** Goes to the filter, with what it holds selected. */
export function focusFilter(): void {
  filterField?.focus();
  filterField?.select();
}
