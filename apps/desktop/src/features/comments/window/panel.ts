// The threads panel in the window: for each view, what it lists, as its filter says, the thread the
// keyboard is on and the one last shown; and what its keys and clicks do. `j` and
// `k` move, `f` steps through the filters, and `⏎` or a click shows a thread in the diff: opened,
// at the top of the screen, as a jump. The thread the keyboard is on stays listed as it changes, as
// `x` resolves it, until the keyboard leaves it, so the next key is on it too. A thread the diff on
// screen doesn't show, as an outdated one, shows in the whole diff of the revision it's on, which Lo
// compares first, saying so. The last thread asked for is the one shown: a comparison an earlier one
// asked for that hasn't come yet is called off. A file's own thread shows its file's header. `]t` in
// the diff goes to the same threads: those the diff shows, and then the rest, each shown as the
// panel shows it, going on from the last it went to for as long as the reader stays there to read.

import { DEFAULT_PANEL_FILTER, type LineRef, panelShows, type PanelFilter } from '@lo/review';
import { pageList, type Paging, type ThreadListGroup } from '@lo/ui';
import type { Strayed } from '@lo/ui/code';
import { keyLabels, runControl, type Target } from '@lo/ui/commands';
import { z } from 'zod';

import { refuse, withdraw } from '../../../window/commands/notices.tsx';
import { registry } from '../../../window/commands/registry.ts';
import { explain } from '../../../window/explain.ts';
import { signInAsk, type SignedIn } from '../../accounts/window/shared.ts';
import {
  type AskedThere,
  diffDrawn,
  diffFailure,
  diffOnScreen,
  diffStateOf,
  goToThread as goInDiff,
  noMore,
  recordHere,
  showThread as showInDiff,
  type ThreadedFile,
  writingDiff,
} from '../../diff/window/shared.ts';
import {
  comparedIn,
  comparisonComing,
  compareTo,
  revisionLabel,
  revisionsOf,
  sameCompared,
  type Compared,
  type ComparisonView,
} from '../../revisions/window/shared.ts';
import {
  activeTab,
  localCopyOf,
  pullOf,
  showRight,
  tabState,
  useTabState,
  type PullTab,
} from '../../tab/window/shared.ts';
import { fileOrder, orderFor, orderModeOf } from '../../tree/window/shared.ts';
import type { FileVersions } from '../../diff/contract.ts';
import type { ThreadRow, ThreadsView } from '../contract.ts';
import { excerptOf, excerpts } from './excerpts.ts';
import { lastMade } from './last.ts';
import { FILTERS, focusedIn, nextFilter, rowKeys, stepRow, threadGroups } from './list.ts';
import { refOf } from './marks.ts';
import { isGoing, threadNamed } from './outbox.ts';
import { placeThreads, threadOf } from './placing.ts';
import { tell } from './Said.tsx';
import { comparedBy, held, listed, namedAt, refsIn, shownAt } from './threads.ts';
import { threadWhere } from './writing.ts';

/**
 * What each view's panel lists: the unresolved threads until the reader asks. It's kept across
 * restarts, as the file tree's filter is.
 */
export const filters = tabState<{ readonly filter: PanelFilter }, PanelFilter>(
  () => ({ filter: DEFAULT_PANEL_FILTER }),
  {
    part: 'threads',
    schema: z.enum(FILTERS),
    write: ({ filter }) => (filter === DEFAULT_PANEL_FILTER ? undefined : filter),
    read: (filter) => ({ filter }),
  },
);

/** What view `view`'s panel lists, re-rendering when the reader changes it. */
export function useFilter(view: string): PanelFilter {
  return useTabState(filters, view, ({ filter }) => filter);
}

/** Lists what `filter` says in view `view`'s panel. */
export function setFilter(view: string, filter: PanelFilter): void {
  filters.set(view, { filter });
}

/** `f`: lists the next filter's threads, round the end. */
export function stepFilter(): void {
  const tab = pullOnScreen();
  if (typeof tab !== 'string') setFilter(tab.id, nextFilter(filters.get(tab.id).filter));
}

/** The thread the reader put the keyboard on in each view's panel: none until they do. */
export const focusedRows = tabState<string | undefined>(() => undefined);

/**
 * The one of those the reader has left since, in each view's panel, as focus left the list or `j` or
 * `k` had nowhere to go: it's listed only while the filter lists it.
 */
export const leftRows = tabState<string | undefined>(() => undefined);

/** The reader puts the keyboard on thread `id` in view `view`'s panel, where it stays listed. */
export function putKeyboard(view: string, id: string): void {
  focusedRows.set(view, id);
  leftRows.set(view, undefined);
}

/** The reader leaves the thread the keyboard is on in view `view`'s panel, wherever that is next. */
export function leaveKeyboard(view: string): void {
  leftRows.set(view, focusedRows.get(view));
}

/** The thread each view's panel last showed in the diff: the one on screen. */
export const shownRows = tabState<string | undefined>(() => undefined);

/** What a view's panel drew last. */
interface Drawn {
  /** The thread the keyboard was on, of those it listed, `keys`, in order. */
  readonly on: string;
  readonly keys: readonly string[];
  /** The filter as it was set then: another object each time it's set. */
  readonly under: object;
}

/** What each view's panel drew last, while it's drawn with threads in it. */
const drawn = new Map<string, Drawn>();

/**
 * View `view`'s panel lists `keys` now, with the keyboard `on` one of them, or lists none, as it's
 * drawn: that thread stays listed until the reader leaves it, if they put the keyboard there, and
 * where it goes, the keyboard goes to the nearest.
 */
export function panelDrawn(view: string, on: string | undefined, keys: readonly string[]): void {
  if (on === undefined) drawn.delete(view);
  else drawn.set(view, { on, keys, under: filters.get(view) });
}

/** View `view`'s panel is no longer drawn: the keyboard has left it. */
export function panelLeft(view: string): void {
  drawn.delete(view);
}

/**
 * View `view`'s threads are `rows` now: a thread the reader's comment started, that the panel's
 * keyboard was on, that it last showed or that `]t` went to while the comment was on its way, goes
 * by the ID GitHub gave it.
 */
export function renameRows(view: string, rows: readonly ThreadRow[]): void {
  const named = (id: string | undefined) =>
    id !== undefined && isGoing(id) ? threadNamed(rows, id)?.id : undefined;
  for (const state of [focusedRows, leftRows, shownRows, stoppedRows]) {
    const now = named(state.get(view));
    if (now !== undefined) state.set(view, now);
  }
  const last = lastStops.get(view);
  const thread = named(last?.thread);
  if (last && thread !== undefined) lastStops.set(view, { ...last, thread });
  const was = drawn.get(view);
  const on = named(was?.on);
  if (was && on !== undefined) drawn.set(view, { ...was, on });
}

/**
 * How many times the keyboard moved in each view's panel: the list scrolls the thread it's on
 * into view only as it moves, never by itself.
 */
export const moves = tabState<number>(() => 0);

/**
 * What the panel shows when it lists nothing: the wait for the threads' first read; why there are
 * none to list, as an empty state's icon and title, with its one line and its button where it has
 * them; or the read that failed, with why.
 */
export type PanelEmpty =
  | { readonly kind: 'reading' }
  | {
      readonly kind: 'none';
      /**
       * What's absent: the threads, those left to resolve, the filter's matches, the layers' threads
       * or an account.
       */
      readonly icon: 'message-square' | 'circle-check' | 'funnel-x' | 'layers' | 'user-round';
      readonly title: string;
      readonly line?: string | undefined;
      /** The command its button runs. */
      readonly action?:
        | 'stacks.back'
        | 'accounts.addAccount'
        | 'accounts.signInAgain'
        | 'comments.clearFilter'
        | undefined;
    }
  | { readonly kind: 'failed'; readonly reason: string | undefined };

/** What the panel says where the pull request has no threads. */
const NO_THREADS = 'No threads yet';

/** What the panel says, with its icon, where it has `count` threads and `filter` lists none. */
function noneListed(
  filter: PanelFilter,
  count: number,
): Pick<Extract<PanelEmpty, { kind: 'none' }>, 'icon' | 'title'> {
  if (filter === 'yours') return { icon: 'funnel-x', title: 'No threads of yours' };
  return {
    icon: 'circle-check',
    title: count === 1 ? '1 thread resolved' : `All ${count} threads resolved`,
  };
}

/**
 * What view `view`'s panel shows when it lists nothing, for what main last sent of its threads.
 * Read as no one, it asks for an account as `signed`, how the accounts stand, says: to sign in
 * while none is signed in, and to add one while one is.
 */
export function emptyOf(
  threads: ThreadsView | undefined,
  filter: PanelFilter,
  run?: readonly number[],
  signed: SignedIn = 'none',
): PanelEmpty {
  const status = threads?.status;
  switch (status) {
    case undefined:
    case 'loading':
      return { kind: 'reading' };
    case 'run':
      return {
        kind: 'none',
        icon: 'layers',
        // By how many: where each layer is in its stack isn't known here.
        title:
          run && run.length > 1
            ? `No threads for these ${run.length} layers`
            : 'No threads for these layers',
        line: 'Each layer has its own.',
        action: 'stacks.back',
      };
    case 'signIn': {
      const ask = signInAsk('see threads', signed);
      return { kind: 'none', icon: 'user-round', title: ask.title, action: ask.command };
    }
    case 'failed':
      return {
        kind: 'failed',
        reason: threads?.stall ? explain(threads.stall) : (threads?.problem ?? undefined),
      };
    case 'ready':
      // Where there are threads, the filter hides them all, and its button lists them.
      return threads !== undefined && threads.threads.length > 0 && filter !== 'all'
        ? {
            kind: 'none',
            ...noneListed(filter, threads.threads.length),
            action: 'comments.clearFilter',
          }
        : { kind: 'none', icon: 'message-square', title: NO_THREADS };
    default:
      status satisfies never;
      return { kind: 'reading' };
  }
}

/** The reader's login in view `view`: none for a tab acting as nobody. */
export function viewerOf(view: string): string | undefined {
  const acting = pullOf(view)?.acting;
  return acting?.kind === 'account' ? acting.login : undefined;
}

const NONE: readonly ThreadRow[] = [];

/**
 * The threads a view's panel can list: none until they're read, and none in a run. `threads` are
 * those the panel lists (`listed`): main's, once their openings are read.
 */
export function listable(threads: ThreadsView | undefined): readonly ThreadRow[] {
  return threads?.status === 'ready' ? threads.threads : NONE;
}

/** The groups each filter last listed in each view. */
const grouped = {
  unresolved: lastMade<ThreadListGroup[]>(),
  all: lastMade<ThreadListGroup[]>(),
  yours: lastMade<ThreadListGroup[]>(),
} satisfies Record<PanelFilter, unknown>;

/** The groups of view `view`'s threads `filter` lists now, with the one that `stays` there. */
export function groupsIn(view: string, filter: PanelFilter, stays?: string): ThreadListGroup[] {
  const rows = listable(listed.get(view));
  const viewer = viewerOf(view);
  const on = refsIn(view);
  const ordered = [fileOrder(view), orderModeOf()];
  return grouped[filter](view, [rows, viewer, on, stays, excerpts.version, ...ordered], () =>
    threadGroups(rows, {
      filter,
      viewer,
      order: (paths) => orderFor(view, paths),
      on,
      excerpt: excerptOf,
      stays,
    }),
  );
}

/** What a view's panel lists. */
export interface PanelRows {
  readonly groups: ThreadListGroup[];
  /** Its threads, in order. */
  readonly keys: readonly string[];
  /** The one the keyboard is on: none only where it lists none. */
  readonly on: string | undefined;
}

/**
 * What view `view`'s panel lists now: what its filter does, and the thread the reader put the
 * keyboard on whatever became of it since, as one just resolved, until they leave it or set the
 * filter. The keyboard is on that thread, or else where it was as the panel was last drawn, or
 * what's nearest there: what came after it, then before.
 */
export function panelRows(view: string): PanelRows {
  const set = filters.get(view);
  const last = drawn.get(view);
  const put = focusedRows.get(view);
  const stays = last?.on === put && last?.under === set && leftRows.get(view) !== put;
  const groups = groupsIn(view, set.filter, stays ? put : undefined);
  const keys = rowKeys(groups);
  const at = last ? last.keys.indexOf(last.on) : -1;
  const near = last
    ? [...last.keys.slice(at + 1), ...last.keys.slice(0, Math.max(at, 0)).toReversed()]
    : [];
  return { groups, keys, on: focusedIn(keys, put, last?.on, ...near) };
}

/** The pull request's tab on screen, as its view on screen, or why a panel key can't run. */
export function pullOnScreen(): PullTab | string {
  const tab = activeTab();
  return tab?.kind === 'pull' ? tab : 'Open a pull request first';
}

/** Whether a panel key can run: there's a pull request on screen, or why not. */
export function inPanel(): true | string {
  const tab = pullOnScreen();
  return typeof tab === 'string' ? tab : true;
}

/** Whether the panel of the view on screen lists a thread for its keys to move to, or why not. */
export function rowsListed(): true | string {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  if (panelRows(tab.id).keys.length > 0) return true;
  const { length } = listable(listed.get(tab.id));
  return length > 0 ? noneListed(filters.get(tab.id).filter, length).title : NO_THREADS;
}

/** Whether the panel leaves threads out, for Show all threads to list, or why not. */
export function canShowAll(): true | string {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  return filters.get(tab.id).filter === 'all' ? 'Every thread is listed already' : true;
}

/** The panel's list, the `threads` scope, which holds its empty state. */
const PANEL_LIST = '[data-lo-scope="threads"]';

/**
 * With focus on a control in the panel's list that's about to go, as a button of its empty state
 * does once pressed, focus goes to the list, so it doesn't fall to the page.
 */
export function holdFocusInList(): void {
  const active = document.activeElement;
  const list = active instanceof HTMLElement ? active.closest<HTMLElement>(PANEL_LIST) : null;
  list?.focus();
}

/** Show all threads: the panel lists every one, focus staying in the list. */
export function showAll(): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return;
  holdFocusInList();
  setFilter(tab.id, 'all');
}

/**
 * `j` (1) and `k` (-1): the keyboard moves a thread on, stopping at the ends. There it leaves the
 * thread it's on all the same, so one the filter no longer lists goes.
 */
export function moveRow(step: 1 | -1): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return;
  const { keys, on } = panelRows(tab.id);
  const next = stepRow(keys, on, step);
  if (next === undefined) return;
  putKeyboard(tab.id, next);
  if (next === on) leaveKeyboard(tab.id);
  moves.update(tab.id, (count) => count + 1);
}

/**
 * `gg`, `G`, `PgDn` and `PgUp`: scrolls the panel to an end, or by a page, and puts the keyboard on a
 * thread that's on screen then, leaving the one it's on as {@link moveRow} does.
 */
export function movePage(to: Paging): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return;
  const rows = document.querySelectorAll<HTMLElement>(`${PANEL_LIST} [role="option"]`);
  const next = pageList([...rows], to)?.dataset['key'];
  if (next === undefined) return;
  const { on } = panelRows(tab.id);
  putKeyboard(tab.id, next);
  if (next === on) leaveKeyboard(tab.id);
}

/** The thread the keyboard is on in view `view`'s panel, if it's listed, as a command takes it. */
export function panelTarget(view: string): Target {
  const { on } = panelRows(view);
  return on === undefined ? { kind: 'none' } : { kind: 'thread', thread: on, row: true };
}

/** A thread each filter lists, as the status bar counts it, and one and more as a note says them. */
const COUNTED: Readonly<Record<PanelFilter, { at: string; one: string; more: string }>> = {
  unresolved: { at: 'Unresolved thread', one: 'unresolved thread', more: 'unresolved threads' },
  all: { at: 'Thread', one: 'thread', more: 'threads' },
  yours: { at: 'Your thread', one: 'thread of yours', more: 'threads of yours' },
};

/** The thread `]t` took each view's cursor to, while the cursor is there. */
export const stoppedRows = tabState<string | undefined>(() => undefined);

/**
 * The thread `]t` last took each view's cursor to in its diff, which it goes on from, and what was
 * compared there: moving about to read it doesn't lose the place, and going elsewhere by another way
 * does (`strayed`).
 */
const lastStops = tabState<{ thread: string; compared: Compared | undefined } | undefined>(
  () => undefined,
);

/** The thread `]t` goes on from in view `view`, in the comparison it went to it in. */
export function lastStop(view: string): string | undefined {
  const last = lastStops.get(view);
  return last && sameCompared(last.compared, comparedIn(revisionsOf(view)))
    ? last.thread
    : undefined;
}

/**
 * Which thread `id` is of those view `view`'s panel lists as `filter` says, for the status bar:
 * "Unresolved thread 4 of 31". Nothing for one it doesn't list, as one resolved since.
 */
export function stopSays(view: string, id: string, filter: PanelFilter): string | undefined {
  const keys = rowKeys(groupsIn(view, filter));
  const at = keys.indexOf(id);
  return at < 0 ? undefined : `${COUNTED[filter].at} ${at + 1} of ${keys.length}`;
}

/**
 * Where `]t` is once it's past the diff it walked, on the threads the panel lists that the diff
 * doesn't show, as outdated ones. It takes those in the panel's order, each in the diff the panel
 * shows it in, and `[t` from the first goes back to the diff it left.
 */
interface Beyond {
  /** The thread it last went to, there or still loading. */
  readonly on: string;
  /** Whether it has yet to show it: its diff was still to come as it was asked for. */
  readonly waits: boolean;
  /**
   * What's compared where the reader is: with that thread, and until it's there, as it was asked
   * for. Any other comparison was the reader's own.
   */
  readonly at: readonly (Compared | undefined)[];
  /** The threads the diff it left doesn't show. */
  readonly ids: readonly string[];
  /** What the diff it left compares, and the thread `]t` was on there. */
  readonly compared: Compared | undefined;
  readonly from: string | undefined;
  /** How many of the panel's threads were out of reach there, in files that show no lines. */
  readonly out: number;
}

const beyond = tabState<Beyond | undefined>(() => undefined);

/** Where `]t` is beyond the diff it walked in view `view`, while the reader is where it took them. */
function beyondNow(view: string): Beyond | undefined {
  const walk = beyond.get(view);
  const now = comparedNext(view);
  return walk?.at.some((each) => sameCompared(each, now)) ? walk : undefined;
}

/** What view `view` compares, or will once the comparison that's coming is there. */
function comparedNext(view: string): Compared | undefined {
  return comparisonComing(view) ?? comparedIn(revisionsOf(view));
}

/** The views whose next thread is to be an unresolved one, whatever the panel lists, until it is. */
const unresolvedNext = tabState<boolean>(() => false);

/** Which threads `]t` goes to in view `view`: those the panel lists, but for {@link goToUnresolved}. */
function goesTo(view: string): PanelFilter {
  return unresolvedNext.get(view) ? 'unresolved' : filters.get(view).filter;
}

/**
 * Goes to the next unresolved thread of `tab`'s, whatever the panel lists, round to the first after
 * the last: from the diff's cursor, as `next` has `]t` do, which says whether that may be waiting at
 * a file's header for its lines; and from a view with no diff on screen, to the first, in the diff.
 */
export function goToUnresolved(tab: PullTab, next: () => boolean): void {
  if (diffOnScreen(tab.id)) {
    unresolvedNext.set(tab.id, true);
    // Refused, or gone wrong, it's over, and the reader's next `]t` goes by the panel's list.
    if (!next()) unresolvedNext.set(tab.id, false);
    return;
  }
  const [first] = rowKeys(groupsIn(tab.id, 'unresolved'));
  if (first === undefined) refuse('No unresolved threads');
  else enterThread(tab, first);
}

/**
 * Whether `]t` stops at thread `id` of view `view`'s diff: as the panel's filter lists it, on screen
 * or not. Beyond the diff it walked, it goes by the panel's list instead, and stops at none.
 */
export function stopsAt(view: string, id: string): boolean {
  if (beyondNow(view)) return false;
  const row = held.get(view).threads?.threads.find((each) => each.id === id);
  // One main hasn't sent yet, as a comment just sent, is there to be stopped at.
  return !row || panelShows(goesTo(view), threadOf(row), viewerOf(view) ?? '');
}

/**
 * `]t` took view `view`'s cursor to thread `id`: it's the panel's thread on screen, and the one the
 * keyboard is on there, and the status bar and a screen reader hear which it is. Or, with none, the
 * cursor left the one it was on.
 */
export function stoppedOn(view: string, id: string | undefined): void {
  stoppedRows.set(view, id);
  // As it's drawn anew: in another comparison than it took them to, that's where they went instead.
  if (!beyondNow(view)) beyond.set(view, undefined);
  if (id === undefined) return;
  lastStops.set(view, { thread: id, compared: comparedIn(revisionsOf(view)) });
  const walk = beyond.get(view);
  // Shown by another way than `]t`, it's where the reader went instead.
  if (walk) {
    const there = { ...walk, waits: false, at: [comparedNext(view)] };
    beyond.set(view, walk.on === id ? there : undefined);
  }
  putKeyboard(view, id);
  shownRows.set(view, id);
  const said = stopSays(view, id, goesTo(view));
  if (said !== undefined) tell(said);
  unresolvedNext.set(view, false);
}

/**
 * The reader went elsewhere in view `view`'s diff than `]t` took them, or it stopped `short` at the
 * header of a file whose lines are on their way: it goes on from the cursor.
 * Beyond the diff it walked, it goes by the panel's list, where moving the cursor by hand keeps its
 * place, so those still to come do; a jump loses it.
 */
export function strayed(view: string, by: Strayed): void {
  lastStops.set(view, undefined);
  if (by !== 'short') unresolvedNext.set(view, false);
  if (by === 'jump') beyond.set(view, undefined);
}

/** Whether the panel would show thread `id` of view `view`: in the diff on screen, or in another. */
function canShow(view: string, id: string): boolean {
  if (shownAt(view, id) !== undefined) return true;
  const row = threadIn(held.get(view).threads, id);
  // One the diff on screen has a place for doesn't show where its file draws no lines.
  if (typeof row === 'string' || onScreenNow(view, row) !== false) return false;
  return planShow(row, false, revisionsOf(view), comparisonComing(view)).kind !== 'why';
}

/**
 * `]t`, going `forward`, or `[t` has no more threads to stop at in view `view`'s diff, `out` of them
 * in files that show none of their lines. It goes on to those the panel lists that the diff doesn't
 * show, as a click on them there does. One the reader moved away from before its diff came was never
 * shown, so it's the next. With none that way, it says so, or how many the panel lists that it can't
 * get to.
 */
export function threadsSpent(view: string, forward: boolean, out: number): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string' || tab.id !== view) return;
  const filter = goesTo(view);
  const round = unresolvedNext.get(view);
  unresolvedNext.set(view, false);
  const keys = rowKeys(groupsIn(view, filter));
  const now = beyondNow(view);
  if (
    now?.waits === true &&
    comparisonComing(view) === undefined &&
    keys.includes(now.on) &&
    shownAt(view, now.on) !== undefined
  ) {
    beyond.set(view, { ...now, waits: false });
    goToThread(tab, now.on);
    return;
  }
  const last = lastStop(view);
  const walk = now ?? {
    ids: keys.filter((id) => shownAt(view, id) === undefined),
    compared: comparedIn(revisionsOf(view)),
    from: last !== undefined && shownAt(view, last) ? last : undefined,
    out,
  };
  const at = now ? now.ids.indexOf(now.on) : -1;
  const ahead = forward ? walk.ids.slice(at + 1) : walk.ids.slice(0, Math.max(0, at)).toReversed();
  const next = ahead.find((id) => keys.includes(id) && canShow(view, id));
  if (next !== undefined) {
    const from = comparedIn(revisionsOf(view));
    goToThread(tab, next);
    const waits = comparisonComing(view) !== undefined;
    beyond.set(view, { ...walk, on: next, waits, at: [from, comparedNext(view)] });
    return;
  }
  if (now && !forward) {
    goBack(tab, now);
    return;
  }
  const first = round ? keys.find((id) => canShow(view, id)) : undefined;
  if (first !== undefined) {
    showThread(tab, first);
    return;
  }
  const { one, more } = COUNTED[filter];
  const left = walk.out + walk.ids.filter((id) => keys.includes(id) && !canShow(view, id)).length;
  refuse(left > 0 ? `${left} more ${left === 1 ? one : more} in the panel` : noMore(more, forward));
}

/** `[t` from the first thread beyond the diff it walked: back to that diff, and the thread it left. */
function goBack(tab: PullTab, { compared, from }: Beyond): void {
  beyond.set(tab.id, undefined);
  lastStops.set(tab.id, from === undefined ? undefined : { thread: from, compared });
  // The first is still loading: that diff is on screen, and what's coming is called off.
  if (from !== undefined && sameCompared(comparedIn(revisionsOf(tab.id)), compared)) {
    goToThread(tab, from);
    return;
  }
  const row = from === undefined ? undefined : threadIn(held.get(tab.id).threads, from);
  if (row !== undefined && typeof row !== 'string') {
    focusedRows.set(tab.id, row.id);
    shownRows.set(tab.id, row.id);
    // The place it leaves goes in the history first, with what's compared now.
    showInDiff(tab.id, row.id, 'drawn');
  }
  const asked = compared && compareTo(tab.id, compared);
  if (typeof asked === 'object') refuse(asked.why);
}

/** Whether `target` is a thread of the view on screen, or why a command can't act on it. */
export function onThread(target: Target): true | string {
  const tab = pullOnScreen();
  if (typeof tab === 'string') return tab;
  if (target.kind !== 'thread') return 'Go to a thread first';
  const found = threadIn(held.get(tab.id).threads, target.thread);
  return typeof found === 'string' ? found : true;
}

/**
 * What's true of a row the panel lists whose thread main's threads don't hold: it was listed
 * before main sent them again without it, and the list is catching up.
 */
export const GONE = 'That thread was deleted elsewhere';

/** Thread `id` in the threads main sent, or why there's none to act on. */
export function threadIn(threads: ThreadsView | undefined, id: string): ThreadRow | string {
  return threadNamed(threads?.threads ?? [], id) ?? GONE;
}

/** A view's unresolved threads, yours not yet sent among them: nothing until they're read. */
export function unresolvedOf(threads: ThreadsView | undefined): number | undefined {
  if (threads?.status !== 'ready') return undefined;
  return threads.threads.filter((row) => !row.resolved).length;
}

/** `⏎` in the panel, or Show in diff from the palette. */
export function showTarget(target: Target): void {
  const tab = pullOnScreen();
  if (typeof tab === 'string' || target.kind !== 'thread') return;
  showThread(tab, target.thread);
}

/** The keys command `id` has first, as this system shows them, if it has any. */
function keysOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

/**
 * Shows thread `id` of `tab`'s in the diff, as the panel does: a jump, which `]t` goes on from.
 * Something `asked` of it there, such as a reply, is told as it shows: at once where the diff on
 * screen has it, and otherwise as one that has it is drawn. Says how it shows it, `why` where it
 * can't, which it has said. With code beside, focus in a view goes to the code, unless it `stays`.
 */
export function showThread(
  tab: PullTab,
  id: string,
  asked?: AskedThere,
  stays?: boolean,
): ShowPlan['kind'] {
  strayed(tab.id, 'jump');
  return goToThread(tab, id, asked, stays);
}

/**
 * Shows thread `id` of `tab`'s in the diff, and makes it the panel's thread on screen and the one
 * the keyboard is on, as {@link planShow} decides, and as {@link showThread} says it does.
 */
function goToThread(
  tab: PullTab,
  id: string,
  asked?: AskedThere,
  stays?: boolean,
): ShowPlan['kind'] {
  const row = threadIn(held.get(tab.id).threads, id);
  if (typeof row === 'string') {
    refuse(row);
    return 'why';
  }
  putKeyboard(tab.id, row.id);
  shownRows.set(tab.id, row.id);
  const here = onScreenNow(tab.id, row);
  // Before the diff is drawn, it shows the thread once it is, if it has it.
  const plan =
    here === undefined ? HERE : planShow(row, here, revisionsOf(tab.id), comparisonComing(tab.id));
  switch (plan.kind) {
    case 'here':
      showInDiff(tab.id, row.id, 'now', asked, stays);
      break;
    case 'callOff':
      compareTo(tab.id, plan.compared);
      showInDiff(tab.id, row.id, 'both', asked, stays);
      break;
    case 'coming':
      showInDiff(tab.id, row.id, 'drawn', asked, stays);
      break;
    case 'compare': {
      // The place it leaves goes in the history first, with what's compared now.
      showInDiff(tab.id, row.id, 'drawn', asked, stays);
      if (!compareFor(tab.id, plan.compared, plan.label, 'thread')) return 'why';
      break;
    }
    case 'why':
      refuse(plan.why);
      break;
    default:
      plan satisfies never;
  }
  return plan.kind;
}

/** What another revision's whole diff is shown for, one that's on it. */
type ShownFor = 'thread' | 'draft';

/**
 * Has tab `tab` compare `compared`, the whole of revision `label`, for a thread or a draft on it. Says
 * whether it does: where it can't, it has said why.
 */
function compareFor(tab: string, compared: Compared, label: string, what: ShownFor): boolean {
  // Said as it's asked for, with the way back, and taken back if a later move calls it off, or once
  // its way back is taken, so its Back never stands for a step further back.
  const title = `Showing ${label} for this ${what}`;
  const taken = compareTo(tab, compared, {
    title,
    body: '',
    action: {
      label: 'Back',
      keys: keysOf('keys.back'),
      onClick: () => {
        withdraw(title, '');
        runControl('keys.back');
      },
    },
  });
  if (typeof taken === 'string') return true;
  refuse(taken.why);
  return false;
}

/**
 * Shows the whole diff of revision `head` in tab `tab`, for a draft written on it that the diff on
 * screen has no place for, as {@link showThread} does for a thread. Says whether it comes: where it
 * can't, it has said why.
 */
export function showForDraft(tab: string, head: string): boolean {
  const known = revisionsOf(tab);
  const found = wholeOf(head, known, 'draft');
  if ('why' in found) {
    refuse(found.why);
    return false;
  }
  const compared: Compared = { from: null, to: head };
  const coming = comparisonComing(tab);
  if (sameCompared(coming, compared)) return true;
  if (!coming && sameCompared(comparedIn(known), compared)) {
    refuse('This draft’s file isn’t in this diff');
    return false;
  }
  recordHere();
  return compareFor(tab, compared, found.label, 'draft');
}

/**
 * What becomes of thread `id` of view `view`, which {@link showThread} has the diff show once it
 * can: `compare`, where only another comparison than the one on its way has it, as the diff's files
 * turn out once they're read; or `why` it won't show: it's gone, or the diff couldn't be read, or it
 * doesn't have it, where it was drawn `justNow`. Nothing while it may.
 */
export function neverShows(
  view: string,
  id: string,
  justNow: boolean,
): Extract<ShowPlan, { kind: 'compare' | 'why' }> | undefined {
  const row = threadIn(held.get(view).threads, id);
  if (typeof row === 'string') return { kind: 'why', why: row };
  const failed = diffFailure(view);
  if (failed !== undefined) return { kind: 'why', why: failed };
  const { comparison = null } = diffStateOf(view) ?? {};
  // Which threads the comparison shows is still to be said.
  if (comparison !== null && held.get(view).threads?.compared?.key !== comparison) return undefined;
  if (onScreenNow(view, row) !== false) return undefined;
  const plan = planShow(row, false, revisionsOf(view), comparisonComing(view));
  // The revisions say what's compared before the diff has it.
  return plan.kind === 'compare' || (plan.kind === 'why' && justNow) ? plan : undefined;
}

/**
 * Where Lo goes to show thread `id` of view `view` for something written there, as {@link showThread}
 * does: "backoff.ts · line 41 · r1", its revision where that's compared first. Or why it can't, as
 * far as Lo knows now: as {@link neverShows} says, or the comparison waits for the local copy.
 */
export function wayTo(
  view: string,
  id: string,
): { readonly where: string } | { readonly why: string } {
  const row = threadIn(held.get(view).threads, id);
  if (typeof row === 'string') return { why: row };
  const failed = diffFailure(view);
  if (failed !== undefined) return { why: failed };
  const known = revisionsOf(view);
  const here = refNow(view, row);
  let revision: string | undefined;
  if (here === false) {
    const plan = planShow(row, false, known, comparisonComing(view));
    if (plan.kind === 'why') return { why: plan.why };
    if (known?.waitingFor === 'git') return { why: 'Git wasn’t found' };
    if (known?.waitingFor === 'local') return { why: noCopy(view) };
    const on = comparisonFor(row, known);
    if ('label' in on) revision = on.label;
  }
  // The lines it's on in the revision compared, or in the diff not drawn yet.
  const ref = here || { ...refOf(row, () => undefined), revision };
  return { where: threadWhere(row, ref) };
}

/** Why view `view`'s local copy, which isn't ready, can't be compared with yet. */
function noCopy(view: string): string {
  const { kind } = localCopyOf(view) ?? {};
  return kind === 'failed' || kind === 'retrying'
    ? 'Can’t fetch the local copy'
    : 'Fetching local copy…';
}

/**
 * Shows thread `id` of `tab`'s in the diff, from another view, as following a link to code does: a
 * jump, with focus in the code, unless it `stays` in a list beside it. One the diff on screen doesn't
 * show, as an outdated one, shows as the panel shows it, in the whole diff of the revision it's on.
 * Where the threads couldn't be read, the panel shows, which says why.
 */
export function enterThread(tab: PullTab, id: string, stays = false): void {
  const { threads } = held.get(tab.id);
  if (threads?.status === 'failed') {
    showRight(tab.id, 'comments.panel');
    return;
  }
  const row = threadIn(threads, id);
  const elsewhere = typeof row !== 'string' && onScreenNow(tab.id, row) === false;
  if (stays || elsewhere || !goInDiff(tab.id, id)) showThread(tab, id, undefined, stays);
}

/**
 * Whether what says where {@link enterThread} shows thread `id` of view `view` has come, as after its
 * tab opens: its threads, or that they couldn't be read; its diff with its files, unless those
 * couldn't be; and, where that doesn't show the thread, the revisions to compare.
 */
export function canEnter(view: string, id: string): boolean {
  const { threads } = held.get(view);
  if (threads?.status === 'failed') return true;
  if (threads?.status !== 'ready') return false;
  const row = threadIn(threads, id);
  if (typeof row === 'string') return true;
  const diff = diffStateOf(view);
  if (!diff || (diff.files === null && diff.problem === null)) return false;
  const here = onScreenNow(view, row);
  if (here !== false) return here === true;
  const known = revisionsOf(view);
  return known !== undefined && known.status !== 'loading';
}

/** Whether the diff view `view` has on screen, or is drawing, has a place for `row` ({@link refNow}). */
function onScreenNow(view: string, row: ThreadRow): boolean | undefined {
  const ref = refNow(view, row);
  return ref === undefined ? undefined : ref !== false;
}

/**
 * What `row` is on in the diff view `view` has on screen, or is drawing: its file, or its lines as
 * that numbers them, as the diff places its threads. False where that has no place for it, and
 * nothing before it's drawn.
 */
function refNow(view: string, row: ThreadRow): LineRef | false | undefined {
  // Drawn in it now, while another is on its way.
  if (diffDrawn(view) && shownAt(view, row.id) !== undefined) return namedAt(view, row);
  const state = diffStateOf(view);
  if (state?.at === null || state?.at === undefined) return undefined;
  const { at, comparison, compareFrom, start } = state;
  const now = writingDiff(view)?.drawn();
  // As it's drawn, once what's drawn is what main last said: each file from where it's shown.
  const same = now?.at === at && now.comparison === comparison && now.compareFrom === compareFrom;
  const files = same ? now.files : (state.files?.map(threadedFile) ?? [anyFile(row.path)]);
  const diff = { at, comparison, compareFrom, start, files };
  const known = revisionsOf(view);
  const label = (head: string) => revisionLabel(known, head);
  return placeThreads([row], diff, comparedBy(view, state), label).refs.get(row.id) ?? false;
}

/** File `versions` of a diff yet to be drawn, as its threads are placed on it. */
function threadedFile({ change, path, previous, since }: FileVersions): ThreadedFile {
  return {
    ...anyFile(path.text),
    ...(change === 'deleted' ? { path: null } : {}),
    old: change === 'added' ? null : (previous ?? path).text,
    since: since !== null,
  };
}

/** A file at `path` of a diff whose files aren't known yet. */
function anyFile(path: string): ThreadedFile {
  return { id: path, key: path, path, old: path, since: false };
}

/**
 * How `⏎` shows a thread: `here`, in the diff on screen; `callOff`, there too, calling off a
 * comparison that's coming by comparing what's on screen, `compared`, again; `coming`, in the
 * comparison that's coming, once it's drawn; `compare`, in the whole diff of the revision
 * `label`, which `compared` compares, once it's drawn; or `why` not.
 */
export type ShowPlan =
  | { readonly kind: 'here' }
  | { readonly kind: 'callOff'; readonly compared: Compared }
  | { readonly kind: 'coming' }
  | { readonly kind: 'compare'; readonly compared: Compared; readonly label: string }
  | { readonly kind: 'why'; readonly why: string };

const HERE: ShowPlan = { kind: 'here' };

/**
 * How `⏎` shows `row`, which the diff on screen shows or not, `here`, as `known`, the view's
 * revisions, say what's compared, and `coming`, what's compared once what's asked for comes. The
 * last thread asked for wins: a comparison that's coming for an earlier one is called off, or
 * replaced.
 */
export function planShow(
  row: ThreadRow,
  here: boolean,
  known: ComparisonView | undefined,
  coming: Compared | undefined,
): ShowPlan {
  const now = comparedIn(known);
  if (here) return coming && now ? { kind: 'callOff', compared: now } : HERE;
  const elsewhere = comparisonFor(row, known);
  if ('why' in elsewhere) return { kind: 'why', why: elsewhere.why };
  const compared: Compared = { from: null, to: elsewhere.head };
  if (sameCompared(coming, compared)) return { kind: 'coming' };
  if (!coming && sameCompared(now, compared)) {
    const what = row.subject === 'FILE' ? 'file isn’t' : 'lines aren’t';
    return { kind: 'why', why: `This thread’s ${what} in this diff` };
  }
  return { kind: 'compare', compared, label: elsewhere.label };
}

/**
 * The revision whose whole diff shows `row`, by its head and label, for a thread the diff on
 * screen doesn't show: the one it was written on, for an outdated thread, and otherwise the one
 * it's on now. Or why there’s none to compare, as `known`, the view’s revisions, say.
 */
export function comparisonFor(
  row: ThreadRow,
  known: ComparisonView | undefined,
): { readonly head: string; readonly label: string } | { readonly why: string } {
  const head = row.outdated ? row.writtenOn : (row.currentOn ?? row.writtenOn);
  if (head === null) return { why: 'This thread’s commit is no longer on GitHub' };
  return wholeOf(head, known, 'thread');
}

/** The revision with head `head`, to show whole for `what`, as {@link comparisonFor} says it. */
function wholeOf(
  head: string,
  known: ComparisonView | undefined,
  what: ShownFor,
): ReturnType<typeof comparisonFor> {
  if (known?.status !== 'ready') {
    return { why: known?.problem ? 'Can’t read the revisions' : 'Reading revisions…' };
  }
  const revision = known.revisions.find((each) => each.head === head);
  if (!revision) return { why: `This ${what}’s commit isn’t a revision` };
  const label = revisionLabel(known, head) ?? head.slice(0, 7);
  if (!revision.available) return { why: `${label} is no longer on GitHub` };
  return { head, label };
}
