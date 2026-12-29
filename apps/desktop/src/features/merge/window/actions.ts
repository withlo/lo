// What the merge panel's keys do: open it on the pull request on screen, move between its reasons,
// open a reason's page, step through the methods, go to the squash commit's text, and close it,
// going on to the next unresolved thread when asked. And what stands over from its commit's fields,
// or from the one a merge past the rules has its number typed in: `Esc` leaves them for the panel.
// `⌘⇧⏎` opens it on approving first, or turns the open one to that.

import { runControl, type Target } from '@lo/ui/commands';

import { focusedTarget, runFromBar } from '../../../window/commands/bar.ts';
import { focusMiddle, registry } from '../../../window/commands/registry.ts';
import { goToUnresolved, unresolvedIn } from '../../comments/window/shared.ts';
import { activeTab, namedIn, pullOf, withoutBidi, type PullTab } from '../../tab/window/shared.ts';
import type { MergeState } from '../contract.ts';
import { main } from './main.ts';
import { listOf } from './bypass.ts';
import { panelRows, shownRows } from './places.ts';
import { askedOf } from './lit.ts';
import { queueOf } from './queued.ts';
import { seenIn, sentOf } from './sent.ts';
import { shownState } from './standing.ts';
import { panels, statuses, type PanelTrouble } from './store.ts';
import { leftLayers, offerIn, rowPage, steppedMethod, type Row, type Who } from './words.ts';

/** Why the panel's own commands can't run while it's closed. */
export const PANEL_FIRST = 'Open the merge panel first';

/** Who merges from `tab`, and where, for the words that name them. */
export function whoOf(tab: Pick<PullTab, 'id' | 'owner' | 'repo'>): Who {
  const acting = pullOf(tab.id)?.acting;
  return {
    login: acting?.kind === 'account' ? acting.login : 'This account',
    repo: `${tab.owner}/${tab.repo}`,
  };
}

/** The header's merge status, as the right-click menus take it: a row of the merge feature's own. */
export const STATUS_ROW = 'merge/status';

/** A reason of the merge panel, by its key, as the right-click menus take it. */
export function reasonRow(key: string): string {
  return `merge/reason/${key}`;
}

/** The key of the reason `target` names, if it names one. */
function reasonOf(target: Target): string | undefined {
  const prefix = reasonRow('');
  return target.kind === 'row' && target.row.startsWith(prefix)
    ? target.row.slice(prefix.length)
    : undefined;
}

/** Whether a right-click menu on `target` is the header's merge status's. */
export function onStatus(target: Target): boolean {
  return target.kind === 'row' && target.row === STATUS_ROW;
}

/**
 * View `id`'s merge status, as the panel shows it, for pull request `number`, or why its panel can't
 * open. Before the first read, or once a read failed, it opens without one, saying so.
 */
function statusOf(
  id: string,
  number: number,
): { id: string; state: MergeState | undefined } | string {
  const view = statuses.getState().views.get(id);
  switch (view?.kind) {
    case undefined:
    case 'loading':
    case 'failed':
      return { id, state: undefined };
    case 'none':
      return withoutBidi(view.why);
    case 'known': {
      const pull = namedIn(id);
      const sent = pull && sentOf({ ...pull, id });
      // The header says so, and opens nothing, but on layers it left to move.
      if (view.state.verdict === 'merged' && !(sent?.needs && leftLayers(sent.job).length > 0)) {
        return `#${number} is already merged`;
      }
      if (view.state.verdict === 'closed') return `#${number} is closed`;
      return { id, state: shownState(view.state, sent) };
    }
    default:
      view satisfies never;
      return { id, state: undefined };
  }
}

/** The pull request's view on screen and its merge status, or why the panel can't open. */
function onScreen(): { id: string; state: MergeState | undefined } | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  if (tab.run) return 'Show a single layer first';
  if (pullOf(tab.id)?.acting?.kind === 'anonymous') return 'Sign in to merge';
  return statusOf(tab.id, tab.number);
}

/** The merge panel's reasons for view `id`'s status `state`, as the panel shows them. */
function reasonsOf(id: string, state: MergeState): Row[] {
  return shownRows(panelRows(state, queueOf(id)), state, askedOf(state, panels.get(id)));
}

/** The view whose panel is open, with its status, once Lo has read one. */
export function opened(): { id: string; state: MergeState } | undefined {
  const found = onScreen();
  if (typeof found === 'string' || !found.state || !panels.get(found.id).open) return undefined;
  return { id: found.id, state: found.state };
}

/** Whether the merge panel can open on the pull request on screen, or why not. */
export function canOpen(): true | string {
  const found = onScreen();
  return typeof found === 'string' ? found : true;
}

/** Whether the panel is open, or why its keys can't run. */
export function isOpen(): true | string {
  return opened() ? true : PANEL_FIRST;
}

/**
 * Opens the merge panel on the pull request on screen, or on view `id` of pull request `number`,
 * at its first reason: where the header's status was clicked, `at`, if it was.
 */
export function openPanel(id?: string, number = 0, at?: number): void {
  const found = id === undefined ? onScreen() : statusOf(id, number);
  if (typeof found === 'string') return;
  const ship = approvesFirst(found.id);
  panels.update(found.id, (panel) => ({ ...panel, open: true, at, ship }));
  const [first] = found.state ? reasonsOf(found.id, found.state) : [];
  panels.update(found.id, (panel) => ({ ...panel, focused: first?.key }));
}

/** Whether what was pressed for view `id` approves first, and is held, or never went: its panel opens on that. */
function approvesFirst(id: string): boolean {
  const pull = namedIn(id);
  const sent = pull && sentOf({ ...pull, id });
  if (!sent || !(sent.held || sent.needs)) return false;
  return sent.job.approval === 'waits' || sent.job.approval === 'failed';
}

/**
 * Says what went wrong with something the merge panel did, or was asked to do from elsewhere, in
 * view `id`'s merge panel, opening it to say so: a failure is said where it happened, never in a
 * toast. It stays until the panel closes or is asked again.
 */
export function panelTrouble(id: string, number: number, trouble: PanelTrouble): void {
  if (!panels.get(id).open) openPanel(id, number);
  panels.update(id, (panel) => ({ ...panel, trouble }));
}

/**
 * Closes view `id`'s merge panel: what it said of a press that didn't go, or of a merge that ended,
 * has been seen, and a merge past the rules has its number typed again.
 */
export function closePanel(id: string): void {
  if (!panels.get(id).open) return;
  panels.update(id, (panel) => ({
    ...panel,
    open: false,
    held: undefined,
    bypass: undefined,
    ship: false,
    note: undefined,
    trouble: undefined,
  }));
  seenIn(id);
}

/** "Bypass rules…" in view `id`'s merge panel: its field, for the number, comes up in its place. */
export function startBypass(id: string): void {
  const open = opened();
  const offering = open?.id === id ? open.state.offers.override : undefined;
  const list = listOf(offering && offerIn(offering));
  panels.update(id, (panel) => ({
    ...panel,
    bypass: { typed: '', list, before: undefined },
    ship: false,
    note: undefined,
    trouble: undefined,
  }));
}

/**
 * View `id`'s merge panel approves the revision on screen first, and then merges: opened on it for pull
 * request `number`, or turned to it where it's open.
 */
export function startShip(id: string, number: number): void {
  if (!panels.get(id).open) openPanel(id, number);
  if (!panels.get(id).open) return;
  panels.update(id, (panel) => ({
    ...panel,
    focused: undefined,
    bypass: undefined,
    ship: true,
    note: undefined,
    trouble: undefined,
  }));
}

/** Moves the keyboard `step` reasons on in the open panel, stopping at either end. */
export function move(step: 1 | -1): void {
  const open = opened();
  if (!open) return;
  const rows = reasonsOf(open.id, open.state);
  if (rows.length === 0) return;
  const at = rows.findIndex((row) => row.key === panels.get(open.id).focused);
  const next = rows[Math.min(rows.length - 1, Math.max(0, at < 0 ? 0 : at + step))];
  panels.update(open.id, (panel) => ({ ...panel, focused: next?.key }));
}

/**
 * The page of the reason `target` names, else of the one the keyboard is on, with the view it's
 * in, or why there's none.
 */
function pageOf(target: Target): { id: string; page: string } | string {
  const right = reasonOf(target);
  // A reason right-clicked is one of the status on screen's, whether the panel stayed open or not.
  const open = right === undefined ? opened() : onScreen();
  if (!open || typeof open === 'string') return open ?? PANEL_FIRST;
  if (!open.state) return PANEL_FIRST;
  const key = right ?? panels.get(open.id).focused;
  const row = reasonsOf(open.id, open.state).find((each) => each.key === key);
  const page = row && rowPage(row);
  return page === undefined ? 'No page to open' : { id: open.id, page };
}

/** Whether the merge panel of the pull request on screen is open, its status read yet or not. */
function panelShown(): boolean {
  const found = onScreen();
  return typeof found !== 'string' && panels.get(found.id).open;
}

/**
 * Whether there's a page to open, or why not: the page of the reason right-clicked, or of the one the
 * keyboard is on, or the pull request's own, where that one has none.
 */
export function hasPage(target: Target): true | string {
  const found = pageOf(target);
  if (typeof found !== 'string') return true;
  return reasonOf(target) === undefined && panelShown() ? true : found;
}

/** Whether a right-click menu on `target` lists Open: a reason's, with a page to open. */
export function reasonHasPage(target: Target): boolean {
  return reasonOf(target) !== undefined && hasPage(target) === true;
}

/** Opens `url`, a page view `id`'s status links, in the system's browser. */
export function openPage(id: string, url: string): void {
  // Nothing opened: the panel the link is in says so, with what went wrong behind Details.
  main()
    .open({ id, url })
    .catch((error: unknown) => {
      const tab = activeTab();
      panelTrouble(id, tab?.id === id && tab.kind === 'pull' ? tab.number : 0, {
        title: 'Couldn’t open the page',
        reason: undefined,
        details: error instanceof Error ? error.message : String(error),
      });
    });
}

/**
 * Opens the page of the reason right-clicked, or the one the keyboard is on, or, where that one has
 * none, the pull request's own, as `gx` does anywhere in its tab.
 */
export function openReason(target: Target): void {
  const found = pageOf(target);
  if (typeof found !== 'string') openPage(found.id, found.page);
  else if (reasonOf(target) === undefined) runControl('tab.openOnGithub');
}

/**
 * Whether the methods can be stepped through, or why not. With one method, or none to choose, it
 * does nothing: the panel shows the one method, or none.
 */
export function canStep(): true | string {
  return opened() ? true : PANEL_FIRST;
}

/** Whether view `id`'s pull request has a press that's held until Lo has read what it takes. */
function heldIn(id: string): boolean {
  const pull = namedIn(id);
  return pull !== undefined && sentOf({ ...pull, id })?.held === true;
}

/** Chooses the method `step` places on from the one shown. */
export function stepMethod(step: 1 | -1): void {
  const open = opened();
  if (!open) return;
  const panel = panels.get(open.id);
  // It was pressed with the one shown.
  if (panel.sending !== undefined || heldIn(open.id)) return;
  const method = steppedMethod(open.state, panel.method, askedOf(open.state, panel), step);
  if (method !== undefined) panels.update(open.id, (now) => ({ ...now, method }));
}

/** The squash commit's fields, while the panel shows them. */
let titleField: HTMLInputElement | null = null;

/** Keeps the squash commit's title field, for `i` to go to. */
export function keepTitleField(field: HTMLInputElement | null): void {
  titleField = field;
}

/** Whether the panel shows the squash commit's text to edit, or why not. */
export function canEdit(): true | string {
  const open = opened();
  if (!open) return PANEL_FIRST;
  return titleField?.isConnected ? true : 'Only Squash has a commit message';
}

/** Goes to the squash commit's title. */
export function edit(): void {
  if (titleField?.isConnected) titleField.focus();
}

/**
 * Leaves the commit's fields for the panel's reasons, or the panel itself; and the field a merge past
 * the rules has its number typed in, which goes, with "Bypass rules…" back in its place.
 */
export function leaveCommit(): void {
  const open = opened();
  const field = document.activeElement?.closest('[data-lo-bypass]');
  if (open && field) panels.update(open.id, (now) => ({ ...now, bypass: undefined }));
  const panel = document.querySelector<HTMLElement>('[data-lo-scope="merge"]');
  const list = panel?.querySelector<HTMLElement>('[role="listbox"], [role="group"]');
  (list ?? panel)?.focus({ preventScroll: true });
}

/**
 * Whether the pull request on screen has an unresolved thread to go to, or why not. One that has to be
 * resolved before a merge is among what blocks it, and the rest among the pull request's threads.
 */
export function hasConversation(): true | string {
  const open = opened();
  if (!open) return PANEL_FIRST;
  if (open.state.blockers.some((blocker) => blocker.kind === 'conversations')) return true;
  const left = unresolvedIn(open.id);
  if (left === undefined) return 'Threads aren’t loaded yet';
  return left > 0 || 'No unresolved threads';
}

/**
 * Closes the panel and, once it's gone and focus is back where it was, goes to the next unresolved
 * thread, from the diff's cursor where the diff is on screen.
 */
export function nextConversation(): void {
  const open = opened();
  if (!open) return;
  closePanel(open.id);
  let frames = 0;
  const go = () => {
    frames += 1;
    if (document.querySelector('[data-lo-scope="merge"]') !== null && frames < 60) {
      requestAnimationFrame(go);
      return;
    }
    focusMiddle();
    const tab = activeTab();
    if (tab?.kind !== 'pull' || tab.id !== open.id) return;
    goToUnresolved(tab, () => {
      const ran = runFromBar(registry(), 'diff.nextThread', focusedTarget());
      return ran === true && focusedTarget().kind === 'header';
    });
  };
  requestAnimationFrame(go);
}

/**
 * Closes view `id`'s merge panel and shows its branch's merge queue, as `gq` does. A queue that
 * can't be shown says why, as the command does.
 */
export function seeQueue(id: string): void {
  closePanel(id);
  runControl('queue.show');
}
