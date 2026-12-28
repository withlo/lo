// What the merge queue's keys do: `gq` from a pull request's tab, and in the queue's tab moving
// between its rows, opening the one the keyboard is on, showing another branch's queue, and opening
// a pull request or the queue on GitHub. A row's right-click menu, its buttons, the status bar's
// hints and the palette do the same for the row right-clicked or the one the keyboard is on.

import { bringBack, reveal } from '@lo/ui';
import type { NoTarget, RowTarget, Target } from '@lo/ui/commands';

import { mergesInto } from '../../merge/window/shared.ts';
import type { QueueTab } from '../../tab/contract.ts';
import { activeTab, pullOf, withoutBidi } from '../../tab/window/shared.ts';
import { main, tabs } from './main.ts';
import { focusedRow, rowsOf, stepRow, type Row } from './rows.ts';
import { focusedRows, queueOf } from './store.ts';

/**
 * Logs what went wrong with `what`: something outside Lo, such as the browser, that didn't open,
 * or a queue that didn't show, where nothing on screen is there to say it.
 */
function failed(what: string): (error: unknown) => void {
  return (error) => console.error(`Lo couldn't ${what}:`, error);
}

/** What a dimmed control says while what it needs is still being read. */
const CHECKING = 'Checking…';

/**
 * The branch the pull request on screen merges into, and its tab's view, for `gq`, or why there's no
 * queue to show: no pull request on screen, not read yet, a tab that acts as nobody, or a branch
 * with none. Until Lo has read whether it has one, the queue's tab opens at once and says so.
 */
function queueFromPull(): { id: string; branch: string } | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  const view = pullOf(tab.id);
  const branch = view?.header?.base.branch;
  if (branch === undefined) return CHECKING;
  const acting = view?.acting;
  if (acting === null || acting === undefined) return CHECKING;
  if (acting.kind !== 'account') return 'Sign in to open the merge queue';
  const into = mergesInto(tab.id);
  if (into && !into.queue) return `\`${withoutBidi(into.branch)}\` has no merge queue`;
  return { id: tab.id, branch: into?.branch ?? branch };
}

/** `gq`: whether the merge queue of the branch the pull request on screen merges into can be shown. */
export function canShowQueue(): true | string {
  const found = queueFromPull();
  return typeof found === 'string' ? found : true;
}

/** `gq`: shows the merge queue of the branch the pull request on screen merges into, in its tab. */
export async function showQueueTab(): Promise<void> {
  const found = queueFromPull();
  if (typeof found === 'string') return;
  await main().show(found).catch(failed('show a merge queue'));
}

/** The merge queue's tab on screen, or why a key for one can't run. */
export function queueOnScreen(): QueueTab | string {
  const tab = activeTab();
  return tab?.kind === 'queue' ? tab : 'Open the merge queue first';
}

/** The pull request a row's key names: `260` for `queued-260`. */
export function numberOf(key: string): number {
  return Number(key.slice(key.lastIndexOf('-') + 1));
}

/** The rows of the merge queue's tab `tab`, as main last said. */
export function rowsIn(tab: string): Row[] {
  return rowsOf(queueOf(tab)?.read);
}

/** The table of the merge queue's tab on screen, while it's drawn, which keys give focus to. */
let table: { readonly tab: string; readonly element: () => HTMLElement | null } | undefined;

/** Says the table of merge queue tab `tab` is drawn, until the returned function. */
export function setTable(tab: string, element: () => HTMLElement | null): () => void {
  const drawn = { tab, element };
  table = drawn;
  return () => {
    if (table === drawn) table = undefined;
  };
}

/** The row of merge queue tab `tab` the keyboard is on, if there's one, as a command takes it. */
export function rowTarget(tab: string): Target {
  const row = focusedRow(rowsIn(tab), focusedRows.get(tab));
  return row === undefined ? { kind: 'none' } : { kind: 'row', row: row.key };
}

/** Row `key` of merge queue tab `tab`, as its table draws it. */
function rowElement(tab: string, key: string): HTMLElement | undefined {
  const element = table?.tab === tab ? table.element() : null;
  return element?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? undefined;
}

/**
 * What a key in merge queue tab `tab` acts on: the row the keyboard is on, saying what brings that
 * back where it's scrolled out of sight.
 */
export function keyTarget(tab: string): Target {
  const target = rowTarget(tab);
  const row = target.kind === 'row' ? rowElement(tab, target.row) : undefined;
  const line = row && bringBack(row);
  return target.kind === 'row' && line ? { ...target, away: { line } } : target;
}

/** Puts the keyboard on row `key` of merge queue tab `tab`, where it is on screen: a click on it. */
export function pickRow(tab: string, key: string): void {
  focusedRows.set(tab, key);
  const element = table?.tab === tab ? table.element() : null;
  if (element && document.activeElement !== element) element.focus({ preventScroll: true });
}

/** Puts the keyboard on row `key` of merge queue tab `tab`, and brings it on screen. */
export function focusRow(tab: string, key: string): void {
  pickRow(tab, key);
  const row = rowElement(tab, key);
  if (row) reveal(row);
}

/** `j` and `k`: the next or previous row, staying put at the ends. */
export function move(by: 1 | -1): void {
  const tab = queueOnScreen();
  if (typeof tab === 'string') return;
  const next = stepRow(rowsIn(tab.id), focusedRows.get(tab.id), by);
  if (next) focusRow(tab.id, next.key);
}

/** The row `target` names in the merge queue's tab on screen, with its tab, or why there's none. */
function rowAt(target: RowTarget): { tab: QueueTab; row: Row } | string {
  const tab = queueOnScreen();
  if (typeof tab === 'string') return tab;
  const row = rowsIn(tab.id).find((each) => each.key === target.row);
  return row ? { tab, row } : `#${numberOf(target.row)} left the queue`;
}

/** The merge queue tab whose table is drawn now, if one is. */
export function drawnQueue(): string | undefined {
  return table?.tab;
}

/**
 * Whether a row's right-click menu lists the queue's row commands: on the rows of the queue's table
 * drawn now only, never on another list's, such as a pull request's timeline.
 */
export function onQueueRow(target: RowTarget | NoTarget): boolean {
  if (target.kind !== 'row') return true;
  return table !== undefined && rowsIn(table.tab).some((row) => row.key === target.row);
}

/** Whether the row `target` names can be opened. */
export function canOpenRow(target: RowTarget): true | string {
  const at = rowAt(target);
  return typeof at === 'string' ? at : true;
}

/**
 * Where `gx` goes: the pull request of the row `target` names, or with none, the queue itself, as
 * GitHub gave its page; or why it can't.
 */
function pageOf(target: RowTarget | NoTarget): string {
  if (target.kind === 'row') {
    const at = rowAt(target);
    return typeof at === 'string' ? '' : at.row.url;
  }
  const tab = queueOnScreen();
  if (typeof tab === 'string') return '';
  const read = queueOf(tab.id)?.read;
  return read?.kind === 'queue' ? (read.url ?? '') : '';
}

/** Whether `gx` has a page to open. */
export function canOpenOnGithub(target: RowTarget | NoTarget): true | string {
  if (target.kind === 'row') {
    const at = rowAt(target);
    if (typeof at === 'string') return at;
  }
  return pageOf(target) === '' ? CHECKING : true;
}

/** `gx`: opens the pull request, or the queue, on GitHub. */
export async function openOnGithub(target: RowTarget | NoTarget): Promise<void> {
  const url = pageOf(target);
  if (url === '') return;
  await tabs().openExternal({ url }).catch(failed('open a page on GitHub'));
}

/** Opens `url`, a page on GitHub a row links, such as a failed check's run. */
export function openPage(url: string): void {
  tabs().openExternal({ url }).catch(failed('open a page on GitHub'));
}

/** The merge queue's tab whose switch of branches is drawn now. */
let switchOf: string | undefined;

/** Says merge queue tab `tab`'s switch of branches is drawn, until the returned function. */
export function setSwitch(tab: string): () => void {
  switchOf = tab;
  return () => {
    if (switchOf === tab) switchOf = undefined;
  };
}

/**
 * The branches the merge queue's tab on screen can show, and the one it shows, if it can show
 * another: none to step through while its switch, which shows which, isn't drawn.
 */
function branchesOnScreen(): { tab: QueueTab; names: string[]; at: number } | string {
  const tab = queueOnScreen();
  if (typeof tab === 'string') return tab;
  const names = (queueOf(tab.id)?.branches ?? []).map(({ name }) => name);
  if (names.length < 2) return 'No other branch has a merge queue';
  if (switchOf !== tab.id) return '';
  return { tab, names, at: names.indexOf(tab.branch) };
}

/** Whether `Tab` and `⇧Tab` have another branch to show. */
export function canStepBranch(): true | string {
  const found = branchesOnScreen();
  return typeof found === 'string' ? found : true;
}

/** Shows `branch`'s queue in merge queue tab `tab`. */
export async function showBranch(tab: string, branch: string): Promise<void> {
  await main().show({ id: tab, branch }).catch(failed('show a branch’s merge queue'));
}

/** `Tab` and `⇧Tab`: the next or previous branch's queue, round the ends. */
export async function stepBranch(by: 1 | -1): Promise<void> {
  const found = branchesOnScreen();
  if (typeof found === 'string') return;
  const { tab, names, at } = found;
  const next = names[(Math.max(0, at) + by + names.length) % names.length];
  if (next !== undefined && next !== tab.branch) await showBranch(tab.id, next);
}
