// What the timeline's keys do on the timeline on screen: move between its rows, to what's new among
// them, and through the links and buttons of the row the keyboard is on, and what a row's buttons
// do, which its menu and the palette offer too, for the row right-clicked or the one the keyboard is
// on. A review and each thread under it show in the diff, and with code beside, the diff follows the
// one the keyboard is on.

import { bringBack, pageList, type Paging, reveal, type RevealOptions } from '@lo/ui';
import type { RowTarget, Target } from '@lo/ui/commands';

import { notify, refuse } from '../../../window/commands/notices.tsx';
import {
  firstThreadOf,
  goToThread,
  rereadThreads,
  resolveThread,
  type ReviewLine,
  whyNotNow,
} from '../../comments/window/shared.ts';
import { goToThread as followThread, showDiff, type ShowHow } from '../../diff/window/shared.ts';
import { activeTab, asksForDiff, besideNow, type PullTab } from '../../tab/window/shared.ts';
import {
  type ForcePush,
  keysIn,
  reviewOf,
  type RevisionMark,
  type Row,
  rowFor,
  rowNamed,
} from './rows.ts';
import {
  expandedRows,
  focusedRows,
  newsIn,
  readingAgain,
  ringedRows,
  showHeld,
  shownHidden,
} from './store.ts';
import { revisions, tabs } from './main.ts';
import { SENT } from './yours.ts';

/** The timeline drawn on screen: its tab, its rows, and its list. */
export interface DrawnTimeline {
  readonly tab: PullTab;
  readonly rows: readonly Row[];
  readonly list: () => HTMLOListElement | null;
}

const drawn = new Map<string, DrawnTimeline>();

/** Says the timeline of `timeline.tab` is drawn, for its keys, until the returned function. */
export function setDrawn(timeline: DrawnTimeline): () => void {
  drawn.set(timeline.tab.id, timeline);
  return () => {
    if (drawn.get(timeline.tab.id) === timeline) drawn.delete(timeline.tab.id);
  };
}

/** The timeline on screen, or why a key for it can't run. */
export function onScreen(): DrawnTimeline | string {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  return drawn.get(tab.id) ?? 'Go to the timeline first';
}

/** What the timeline says while it's read, and a key for its events then. */
export const READING = 'Reading timeline…';

/** What a line under a review says to a key or a click while its thread is read. */
const READING_COMMENTS = 'Reading comments…';

/** The row the keyboard is on in `timeline`: the first, until the reader moves. */
export function focusedRow(timeline: DrawnTimeline): Row | undefined {
  const key = focusedRows.get(timeline.tab.id);
  return rowFor(timeline.rows, key) ?? timeline.rows[0];
}

/**
 * The row the keyboard stays on, by its key, as the rows drawn go from `before` to `after`: the one
 * that stands for what `key` names, while there's one. Once it's gone, as a comment deleted, its
 * neighbour: the next of `before` still there, or else the one before it. A line under a review
 * leaves it to another of the review's, or to the review: the one that said some comments couldn't be
 * read, to the first that came of them. The first row only when none of them is.
 */
export function keptRow(
  before: readonly Row[],
  after: readonly Row[],
  key: string | undefined,
): string | undefined {
  const same = rowNamed(after, key);
  if (same) return same.key;
  const at = before.findIndex((row) => row.key === key);
  const own = reviewAt(after, key);
  if (before[at]?.kind === 'unread') {
    const had = new Set(before.flatMap(keysIn));
    const came = own.find((row) => keysIn(row).some((each) => !had.has(each))) ?? own[0];
    if (came) return came.key;
  }
  const there = new Set((own.length > 0 ? own : after).map((row) => row.key));
  if (at >= 0) {
    const next = before.slice(at + 1).find((row) => there.has(row.key));
    const previous = before.slice(0, at).findLast((row) => there.has(row.key));
    const neighbour = next ?? previous;
    if (neighbour) return neighbour.key;
  }
  return after[0]?.key;
}

/** The review among `rows` that the line `key` names is under, and its lines: none for no line. */
function reviewAt(rows: readonly Row[], key: string | undefined): Row[] {
  const review = rowNamed(rows, key && reviewOf(key));
  if (!review) return [];
  return [review, ...rows.filter((row) => reviewOf(row.key) === review.key)];
}

/** Where the row the keyboard is on is among `timeline`'s rows. */
function indexOfFocused(timeline: DrawnTimeline): number {
  const row = focusedRow(timeline);
  return row === undefined ? 0 : timeline.rows.indexOf(row);
}

/** The element of the row `key` names in `list`. */
export function rowElement(list: HTMLOListElement | null, key: string): HTMLElement | undefined {
  for (const element of list?.children ?? []) {
    if (element instanceof HTMLElement && element.dataset['key'] === key) return element;
  }
  return undefined;
}

/** The row of `timeline` the keyboard is on, as a command takes it. */
export function rowTarget(timeline: DrawnTimeline): Target {
  const row = focusedRow(timeline);
  return row === undefined ? { kind: 'none' } : { kind: 'row', row: row.key };
}

/**
 * What a key in `timeline` acts on: the row the keyboard is on, saying what brings that back where
 * it's scrolled out of sight.
 */
export function keyTarget(timeline: DrawnTimeline): Target {
  const target = rowTarget(timeline);
  // One a key has just gone to is on its way, and a key typed on after it acts there.
  if (target.kind !== 'row' || coming === target.row) return target;
  const row = rowElement(timeline.list(), target.row);
  const line = row && bringBack(row);
  return line ? { ...target, away: { line } } : target;
}

/** The row `target` names in the timeline on screen, or why there's none. */
function rowAt(target: RowTarget): { timeline: DrawnTimeline; row: Row } | string {
  const timeline = onScreen();
  if (typeof timeline === 'string') return timeline;
  const row = rowNamed(timeline.rows, target.row);
  return row ? { timeline, row } : 'That event is no longer on the timeline';
}

/**
 * A command on a row that only some rows have: it runs `act` on the row `target` names, which it's
 * listed for and enabled on when `has` says why not of it, or nothing.
 */
export function onRow(
  has: (row: Row, timeline: DrawnTimeline) => string | undefined,
  act: (row: Row, timeline: DrawnTimeline) => void | Promise<void>,
) {
  return {
    run: async (target: RowTarget) => {
      const at = rowAt(target);
      if (typeof at !== 'string' && has(at.row, at.timeline) === undefined) {
        await act(at.row, at.timeline);
      }
    },
    enabled: (target: RowTarget): true | string => {
      const at = rowAt(target);
      if (typeof at === 'string') return at;
      return has(at.row, at.timeline) ?? true;
    },
    listed: (target: RowTarget): boolean => {
      const at = rowAt(target);
      return typeof at !== 'string' && has(at.row, at.timeline) === undefined;
    },
  };
}

/** The row on its way on screen, by its key, as the keyboard has just gone to it. */
let coming: string | undefined;

/** Brings row `key` of `timeline` on screen, once it's drawn. */
function bring(timeline: DrawnTimeline, key: string, how?: RevealOptions): void {
  coming = key;
  requestAnimationFrame(() => {
    if (coming === key) coming = undefined;
    const row = rowElement(timeline.list(), key);
    if (row) reveal(row, how);
  });
}

/**
 * Puts the keyboard on row `key` of `timeline`, and brings it on screen. A click only puts it there,
 * so that what was clicked stays where it is.
 */
export function focusRow(timeline: DrawnTimeline, key: string): void {
  focusedRows.set(timeline.tab.id, key);
  bring(timeline, key);
}

/**
 * `j` and `k`: the next or previous row, staying put at the ends, as the app's other lists do, but
 * for `j` on the last row while something new is held, there or after it, which it shows and goes to.
 * The list takes focus back from a link or button in the row it leaves.
 */
export function move(by: 1 | -1): void {
  const timeline = onScreen();
  if (typeof timeline === 'string') return;
  const at = indexOfFocused(timeline);
  const next = timeline.rows[Math.min(Math.max(at + by, 0), timeline.rows.length - 1)];
  const first = newsIn(timeline.tab.id)?.first;
  const there = rowNamed(timeline.rows, first);
  const held = first !== undefined && (!there || there === timeline.rows[at]);
  if (by === 1 && held && at === timeline.rows.length - 1) nextNew();
  else if (next) focusRow(timeline, next.key);
  moved(timeline);
}

/** Shows row `key` of `timeline`, the keyboard on it as if a key had gone there. */
export function showRow(timeline: DrawnTimeline, key: string): void {
  focusRow(timeline, key);
  moved(timeline);
}

/** A key moved the keyboard in `timeline`: its row takes the ring, and the list focus. */
function moved(timeline: DrawnTimeline): void {
  ringedRows.set(timeline.tab.id, true);
  const list = timeline.list();
  if (list && document.activeElement !== list) list.focus({ preventScroll: true });
}

/**
 * `gg`, `G`, `PgDn` and `PgUp`: scrolls the timeline to an end, or by a page, and puts the keyboard on
 * a row that's on screen then.
 */
export function movePage(to: Paging): void {
  const timeline = onScreen();
  if (typeof timeline === 'string') return;
  const list = timeline.list();
  const rows = [...(list?.children ?? [])].filter((row) => row instanceof HTMLElement);
  const key = pageList(
    rows.filter((row) => row.dataset['key'] !== undefined),
    to,
  )?.dataset['key'];
  if (key === undefined) return;
  // One a key before had on its way stays where that leaves it.
  coming = undefined;
  focusedRows.set(timeline.tab.id, key);
  moved(timeline);
}

/** The box at the timeline's end, which comments on the pull request itself. */
const BOX = '[data-lo-timeline="box"]';

/**
 * The next event the reader hasn't seen: what's held goes on screen, with the keyboard on the first
 * of it at the top of the pane. While they write in the box at the timeline's end, focus stays there,
 * and the pane scrolls only as far as shows it.
 */
export function nextNew(): void {
  const timeline = onScreen();
  if (typeof timeline === 'string') return;
  const { id } = timeline.tab;
  const first = newsIn(id)?.first;
  showHeld(id);
  if (first === undefined) return;
  // A reply behind a review's first threads shows them all.
  const fold = rowNamed(timeline.rows, first);
  if (fold?.kind === 'moreThreads') toggleRow(timeline, fold);
  focusedRows.set(id, first);
  const writing = document.activeElement?.closest(BOX) != null;
  bring(timeline, first, { block: writing ? 'nearest' : 'start', land: true });
}

/** What `Tab` stops at in a row: its links and buttons, as drawn now. */
const STOPS = 'a[href], button, input, select, textarea, [tabindex]';

/** Where an edit of your comment is drawn, in its card: it keeps focus, as a link or button does. */
const EDIT = '[data-lo-timeline="edit"]';

/**
 * The link or button in a row of the timeline that has focus, if one has: `⏎` there is its own, as
 * it is on any link or button.
 */
export function stopWithFocus(): HTMLElement | undefined {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !active.matches(STOPS)) return undefined;
  if (active.closest(EDIT) !== null) return undefined;
  const row = active.closest('li[data-key]');
  return row?.closest('[data-lo-scope="timeline"]') ? active : undefined;
}

/**
 * Whether Show in diff is for `row`: a review that left comments in threads, unless they couldn't be
 * read, or one of those threads.
 */
export function hasCode(row: Row): boolean {
  return (
    row.kind === 'thread' || (row.kind === 'review' && row.comments > 0 && row.threads !== 'unread')
  );
}

/** Whether `row` is, or has under it, lines that hold their room until their threads are read. */
function isReading(row: Row): boolean {
  return (
    (row.kind === 'review' && row.threads === 'reading') ||
    (row.kind === 'thread' && row.line === undefined) ||
    (row.kind === 'moreThreads' && row.unresolved === undefined)
  );
}

/** Whether `row` says that comments couldn't be read, and has a way to read them again. */
export function isUnread(row: Row): boolean {
  return row.kind === 'unread' || (row.kind === 'review' && row.threads === 'unread');
}

/**
 * What {@link enterRow} does to the row `target` names, where that's not to show it in the diff:
 * "Expand review", "Compare", or "Try again".
 */
export function enterName(target: RowTarget): string | undefined {
  const at = rowAt(target);
  if (typeof at === 'string') return undefined;
  if (isUnread(at.row)) return 'Try again';
  if (comparedBy(at.row)) return 'Compare';
  return at.row.kind === 'moreThreads' ? toggleName(target) : undefined;
}

/** Why {@link enterRow} does nothing on `row` of a timeline. Nothing when it does something. */
export function whyNotEnter(row: Row, { tab }: DrawnTimeline): string | undefined {
  if (isReading(row) || (isUnread(row) && readingAgain.get(tab.id))) return READING_COMMENTS;
  if (isUnread(row) || row.kind === 'moreThreads' || hasCode(row)) return undefined;
  return comparedBy(row) ? undefined : 'No comments from this event';
}

/** The revisions before and after `row`, a force-push's, where both can be compared. */
export function comparedBy(row: Row): ForcePush['compare'] {
  return row.kind === 'forcePush' ? row.compare : undefined;
}

/**
 * What `⏎` does on `row` of `timeline`: shows it in the diff, a review at its first thread; compares
 * the revisions before and after a force-push; opens the line that stands for the rest of a review's
 * threads, or closes it; or reads again the comments that couldn't be read.
 */
export function enterRow(row: Row, timeline: DrawnTimeline): void {
  const pair = comparedBy(row);
  if (isUnread(row)) readThreadsAgain(timeline);
  else if (row.kind === 'moreThreads') toggleRow(timeline, row);
  else if (pair) compare(timeline.tab.id, pair.from, pair.to);
  else showRowInDiff(timeline.tab, row, 'go');
}

/**
 * A click on `row` of `timeline`, but for one on a link or button of its own, or one that ends a drag
 * over its words: a line under a review does what `⏎` does on it, or says why it can't.
 */
export function pressRow(row: Row, timeline: DrawnTimeline): void {
  if (row.kind !== 'thread' && row.kind !== 'moreThreads') return;
  const why = whyNotEnter(row, timeline);
  if (why === undefined) enterRow(row, timeline);
  else refuse(why);
}

/**
 * Rings `row` of `timeline`, which a key opened or closed, where it's the line that stands for the
 * rest of a review's threads: the lines after it come or go, and it's where the reader still is.
 */
export function ringOpened(row: Row, { tab }: DrawnTimeline): void {
  if (row.kind === 'moreThreads') ringedRows.set(tab.id, true);
}

/**
 * Shows `row` in tab `tab`'s diff, a review at its first comment's thread, `how` says how: to `go`,
 * as Show in diff does, a jump, with focus in the code where the diff takes the timeline's place, and
 * on the timeline where the code is beside it; to `follow`, as the code beside follows the row the
 * keyboard is on, nothing recorded and focus where it is. Without the thread, as for a review that
 * came since they were read, `go` shows the diff as it is, and `follow` does nothing.
 */
export function showRowInDiff(tab: PullTab, row: Row, how: ShowHow): void {
  if (!hasCode(row)) return;
  const thread =
    row.kind === 'thread'
      ? row.line?.thread
      : row.kind === 'review'
        ? firstThreadOf(tab.id, row.id)
        : undefined;
  if (how === 'follow') {
    if (thread !== undefined) followThread(tab.id, thread, how);
  } else if (thread === undefined) showDiff(tab.id);
  else goToThread(tab, thread, besideNow());
}

/** The thread `row` is, as its line has it, or why it isn't one a key can act on yet. */
export function threadIn(row: Row): ReviewLine | string {
  if (row.kind !== 'thread') return 'This event isn’t a thread';
  return row.line ?? READING_COMMENTS;
}

/**
 * A command on a line under a review, a thread, that acts on the thread, `act`, enabled where `why`
 * doesn't say why not.
 */
export function onLine(
  why: (line: ReviewLine, tab: PullTab) => string | undefined,
  act: (line: ReviewLine, tab: PullTab) => void | Promise<void>,
) {
  return onRow(
    (row, { tab }) => {
      const line = threadIn(row);
      return typeof line === 'string' ? line : why(line, tab);
    },
    async (row, { tab }) => {
      const line = threadIn(row);
      if (typeof line !== 'string') await act(line, tab);
    },
  );
}

/** `x`: resolves the thread, or unresolves one its line says is resolved. */
export const resolveLine = onLine(
  ({ thread }, tab) => whyNotNow(tab.id, thread),
  ({ thread, resolved }, tab) => resolveThread(tab, thread, !resolved),
);

/** Whether the thread the row `target` names is resolved: nothing where it isn't one, or not yet. */
export function resolvedAt(target: RowTarget): boolean | undefined {
  const at = rowAt(target);
  return typeof at === 'string' || at.row.kind !== 'thread' ? undefined : at.row.line?.resolved;
}

/** Whether `target`, what a click landed on, is in a link or button of a row, or in an edit box. */
export function inStop(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(EDIT) !== null) return true;
  // The list takes focus itself; a stop is inside one of its rows.
  const stop = target.closest(STOPS);
  return stop !== null && stop.closest('li[data-key]') !== null;
}

/** The links and buttons in `row`, in order, that can take focus now. */
function stopsIn(row: HTMLElement): HTMLElement[] {
  return [...row.querySelectorAll<HTMLElement>(STOPS)].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !(element instanceof HTMLButtonElement && element.disabled) &&
      element.closest('[hidden], [inert]') === null &&
      element.getClientRects().length > 0,
  );
}

/**
 * `Tab` and `⇧Tab`: the next or previous link or button in the row the keyboard is on, round
 * through the list itself, so focus never leaves the row. `Esc`, as in any middle view, gives focus
 * back to the list.
 */
export function nextLink(by: 1 | -1): void {
  const timeline = onScreen();
  if (typeof timeline === 'string') return;
  const list = timeline.list();
  const row = focusedRow(timeline);
  const element = row && rowElement(list, row.key);
  if (!list || !element) return;
  const order = [list, ...stopsIn(element)];
  const at = order.findIndex((each) => each === document.activeElement);
  const next = order[(Math.max(0, at) + by + order.length) % order.length] ?? list;
  next.focus({ preventScroll: true });
  reveal(next === list ? element : next);
}

/** Why an event has no link to copy: GitHub gives it none. */
const NO_LINK = 'No link to this event';

/** The pull request's page on GitHub, and the path under it. */
function pullPage(tab: PullTab, under = ''): string {
  return `https://github.com/${tab.owner}/${tab.repo}/pull/${tab.number}${under}`;
}

/** Where row `row` is on GitHub. */
export function linkOf(tab: PullTab, row: Row): string {
  switch (row.kind) {
    case 'comment':
    case 'review':
    case 'thread':
    case 'moreThreads':
    case 'unread':
      // A review just submitted has none yet.
      return row.url === '' ? pullPage(tab) : row.url;
    case 'push':
      return pullPage(tab, `/commits/${row.commits.at(-1)?.oid ?? ''}`);
    case 'checks':
      return pullPage(tab, '/checks');
    case 'forcePush':
      return row.before !== undefined && row.after !== undefined
        ? `https://github.com/${tab.owner}/${tab.repo}/compare/${row.before}..${row.after}`
        : pullPage(tab);
    case 'event':
      return row.url ?? pullPage(tab);
    case 'description':
    case 'older':
    case 'sent':
      return pullPage(tab);
    default:
      row satisfies never;
      return pullPage(tab);
  }
}

/**
 * Why there's no link to copy for `row`, if there's none: its comment is on its way still, or it's an
 * event GitHub gives none, for which {@link linkOf} has the pull request's.
 */
export function whyNoLink(row: Row): string | undefined {
  switch (row.kind) {
    case 'sent':
      return SENT;
    case 'comment':
    case 'review':
    case 'thread':
    case 'moreThreads':
    case 'unread':
      return row.url === '' ? SENT : undefined;
    case 'forcePush':
      return row.before !== undefined && row.after !== undefined ? undefined : NO_LINK;
    case 'event':
      return row.url === undefined ? NO_LINK : undefined;
    case 'older':
      return NO_LINK;
    case 'description':
    case 'push':
    case 'checks':
      return undefined;
    default:
      row satisfies never;
      return undefined;
  }
}

/** Opens `row` of `tab` on GitHub, as `gx` does. */
export async function openOnGithub(tab: PullTab, row: Row): Promise<void> {
  await tabs().openExternal({ url: linkOf(tab, row) });
}

/** Shows the hidden comment or review `key` in tab `tab`, and its images with it. */
export function showHidden(tab: string, key: string): void {
  shownHidden.update(tab, (shown) => new Set([...shown, key]));
}

/**
 * Shows the hidden comment or review `key` of `timeline`, and puts the keyboard on its row in the
 * list, which takes focus: the "Show comment" that was pressed goes as the comment shows.
 */
export function revealHidden(timeline: DrawnTimeline, key: string): void {
  showHidden(timeline.tab.id, key);
  focusedRows.set(timeline.tab.id, key);
  timeline.list()?.focus({ preventScroll: true });
}

/** Whether `row` is a comment or review that's hidden, and not shown yet. */
export function stillHidden(tab: string, row: Row | undefined): boolean {
  if (row?.kind !== 'comment' && row?.kind !== 'review') return false;
  const hidden = row.kind === 'comment' ? row.hidden !== undefined : row.hidden;
  return hidden && !shownHidden.get(tab).has(row.key);
}

/**
 * Reads the threads of a timeline's reviews again, as "Try again" on a review does, which says so
 * until they're read. The button goes, so its focus goes back to the list first.
 */
export function readThreadsAgain({ tab, list }: DrawnTimeline): void {
  list()?.focus({ preventScroll: true });
  readingAgain.set(tab.id, true);
  rereadThreads(tab.id)
    .catch((error: unknown) => console.error("Lo couldn't read the threads again:", error))
    .finally(() => readingAgain.set(tab.id, false));
}

/** Why {@link toggleRow} does nothing on `row`. Nothing when it does. */
export function whyNotExpand(row: Row): string | undefined {
  if (!canExpand(row)) return 'Nothing to expand on this event';
  return isReading(row) ? READING_COMMENTS : undefined;
}

/** Whether `row` stands for several events or threads that show while it's expanded. */
export function canExpand(row: Row): boolean {
  return row.kind === 'moreThreads' || (row.kind === 'forcePush' && row.pushes.length > 1);
}

/** Whether `row` of tab `tab`'s timeline is expanded, by any of the events it stands for. */
export function isExpanded(tab: string, row: Row): boolean {
  const expanded = expandedRows.get(tab);
  return canExpand(row) && keysIn(row).some((key) => expanded.has(key));
}

/**
 * Expands `row` of `timeline`, or collapses it: focus on a button in its list, which goes, is the
 * timeline's then.
 */
export function toggleRow({ tab, list }: DrawnTimeline, row: Row): void {
  if (!canExpand(row)) return;
  const keys = keysIn(row);
  const isOpen = isExpanded(tab.id, row);
  if (isOpen && stopWithFocus()?.closest('ol')?.matches('li ol')) {
    list()?.focus({ preventScroll: true });
  }
  expandedRows.update(tab.id, (expanded) => {
    const others = [...expanded].filter((key) => !keys.includes(key));
    return new Set(isOpen ? others : [...others, row.key]);
  });
}

/** What {@link toggleRow} would do to the row `target` names: "Collapse event", "Expand review". */
export function toggleName(target: RowTarget): string | undefined {
  const at = rowAt(target);
  if (typeof at === 'string') return undefined;
  const what = at.row.kind === 'moreThreads' ? 'review' : 'event';
  return `${isExpanded(at.timeline.tab.id, at.row) ? 'Collapse' : 'Expand'} ${what}`;
}

/** Compares revision `from` with `to`, as a force-push's "Compare" does, and shows the diff. */
export function compare(tab: string, from: RevisionMark, to: RevisionMark): void {
  showDiff(tab);
  asksForDiff(tab);
  revisions()
    .compare({ id: tab, from: from.head, to: to.head })
    .catch((error: unknown) => {
      notify(`Couldn’t compare r${from.number} → r${to.number}`, '', {
        details: error instanceof Error && error.message !== '' ? error.message : undefined,
      });
    });
}
