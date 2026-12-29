// The threads panel, in a pull request's tab's right panel: every thread of the view on screen, so
// each layer of a stack shows its own, grouped by file in the left panel's order, filtered to the
// unresolved ones, all of them, or yours. The list is the panel's scope, `threads`, and takes focus
// as the panel opens; a right-click on a row has the thread's menu. And the count the header's
// toggle shows: the unresolved threads, yours not yet sent among them.

import {
  EmptyState,
  handOffFocus,
  HintButton,
  HintRow,
  Problem,
  bringBack,
  reveal,
  Skeletons,
  Swap,
  swapIn,
  ThreadFilter,
  ThreadList,
  ThreadListSkeleton,
} from '@lo/ui';
import { keyLabels, setScopeSource, type Target } from '@lo/ui/commands';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';

import { currentMenu, useMenuTarget } from '../../../window/commands/menus.tsx';
import { overlay } from '../../../window/commands/overlays.tsx';
import { registry, useKeys } from '../../../window/commands/registry.ts';
import { useSignedIn } from '../../accounts/window/shared.ts';
import { catchUpRevisions, useRevisions } from '../../revisions/window/shared.ts';
import { usePull, useRun, useTabState, type PullTab } from '../../tab/window/shared.ts';
import { useFileOrder } from '../../tree/window/shared.ts';
import type { ThreadsView } from '../contract.ts';
import { deleteAsking } from './acts.ts';
import { useExcerpts } from './excerpts.ts';
import { filterCounts } from './list.ts';
import {
  emptyOf,
  focusedRows,
  holdFocusInList,
  leaveKeyboard,
  leftRows,
  listable,
  moves,
  panelDrawn,
  panelLeft,
  panelRows,
  panelTarget,
  putKeyboard,
  setFilter,
  showThread,
  shownRows,
  useFilter,
  type PanelEmpty,
} from './panel.ts';
import { main } from './main.ts';
import { catchUp, held, listed } from './threads.ts';

/** The first keys `id` has now, as this system shows them, if it has any. */
function keysOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

/** A view's unresolved threads, yours not yet sent among them: nothing until they're read. */
export function unresolvedOf(threads: ThreadsView | undefined): number | undefined {
  if (threads?.status !== 'ready') return undefined;
  return threads.threads.filter((row) => !row.resolved).length;
}

/** The header toggle's count: the view on screen's unresolved threads, while it has any. */
export function UnresolvedCount({ tab }: { tab: PullTab }): ReactNode {
  const threads = useTabState(held, tab.id, (value) => value.threads);
  const count = unresolvedOf(threads);
  if (count === undefined || count === 0) return null;
  return (
    <span className="lo-num">
      {count}
      <span className="sr-only"> unresolved</span>
    </span>
  );
}

/** The wait for a view's threads: the list's rows as they'll lay out, until the threads come. */
function Reading(): ReactNode {
  return (
    <Skeletons status="Reading threads…">
      <ThreadListSkeleton />
    </Skeletons>
  );
}

/**
 * Why view `view`'s threads couldn't be read, with a way to read them again. Asked, it waits as
 * the first read does until main says the new read is on, which draws the panel anew, and says it
 * waits (`onAsking`), so the panel holds its wait as it holds the first; a read again that
 * couldn't be asked for says so here again, with why behind Details.
 */
export function Failed({
  view,
  reason,
  onAsking,
}: {
  view: string;
  reason: string | undefined;
  onAsking?: ((asking: boolean) => void) | undefined;
}): ReactNode {
  const [again, setAgain] = useState<'asking' | { details: string } | undefined>(undefined);
  const asking = again === 'asking';
  // Before it's painted, so the wait is never drawn as the panel draws a list.
  useLayoutEffect(() => {
    onAsking?.(asking);
    return () => onAsking?.(false);
  }, [asking, onAsking]);
  if (asking) return <Reading />;
  // Inset as the list's rows are, since the list has no inset of its own while it lists nothing.
  return (
    <div className="px-12 py-8">
      <Problem
        title="Can’t show the threads"
        reason={reason}
        details={again?.details}
        action={{
          label: 'Try again',
          onClick: () => {
            // The button goes as the read is asked for: focus stays in the list.
            holdFocusInList();
            setAgain('asking');
            // Asked, main says the read is on again, which draws the panel anew.
            main()
              .reread({ id: view })
              .catch((error: unknown) =>
                setAgain({ details: error instanceof Error ? error.message : String(error) }),
              );
          },
        }}
      />
    </div>
  );
}

/**
 * What view `view`'s panel shows when it lists nothing: the wait for the first read, an empty
 * state with its line and button, or why the read failed, with a way to read again. The empty
 * state takes the wait's place in one Swap.
 */
function Empty({ view, empty, onAsking }: EmptyProps): ReactNode {
  return (
    <Swap id={empty.kind === 'none' ? empty.title : empty.kind} className="flex flex-1 flex-col">
      <EmptyBody view={view} empty={empty} onAsking={onAsking} />
    </Swap>
  );
}

interface EmptyProps {
  readonly view: string;
  readonly empty: PanelEmpty;
  /** Hears whether a read again is asked for and waited on, as the first read is (`Failed`). */
  readonly onAsking: (asking: boolean) => void;
}

/** What's in {@link Empty}'s box. */
function EmptyBody({ view, empty, onAsking }: EmptyProps): ReactNode {
  switch (empty.kind) {
    case 'reading':
      return <Reading />;
    case 'failed':
      return <Failed view={view} reason={empty.reason} onAsking={onAsking} />;
    case 'none':
      // The panel's body, whole, with the state in the middle of it.
      return (
        <EmptyState
          fit="panel"
          icon={empty.icon}
          title={empty.title}
          line={empty.line}
          actions={empty.action === undefined ? [] : [empty.action]}
        />
      );
    default:
      empty satisfies never;
      return null;
  }
}

/**
 * The panel's foot: what its keys do, on the thread the keyboard is on. One line always: the
 * filter's key is on the filter itself, and a foot too narrow for its key chips gives them up, each
 * hint giving its key in its tooltip. As it goes with focus in it, as once its Resolve takes the
 * last thread off the list, focus goes to the list.
 */
function Foot({
  target,
  resolved,
  list,
}: {
  target: Target;
  /** Whether that thread is resolved, so its Resolve unresolves it. */
  resolved: boolean;
  list: RefObject<HTMLElement | null>;
}): ReactNode {
  const self = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => () => handOffFocus([self.current], () => [list.current]), [list]);
  return (
    <div ref={self} className="flex-none border-t border-border-subtle">
      <HintRow
        data-lo-threads-foot
        className="min-w-0 items-center gap-2 px-8 py-4 text-fg-muted text-small"
      >
        <HintButton command="comments.nextThread">Next</HintButton>
        <HintButton command="comments.previousThread">Previous</HintButton>
        {/* "Show in diff" with its key is 31 px wider than the panel's 340: on the panel, "in
            diff" goes, as "thread" does from Next and Previous. */}
        <HintButton command="comments.showThread" target={target}>
          Show
        </HintButton>
        <HintButton command="comments.resolve" target={target}>
          {resolved ? 'Unresolve' : 'Resolve'}
        </HintButton>
      </HintRow>
    </div>
  );
}

/** The row of thread `id`, as `list` draws it. */
function rowElement(list: HTMLElement, id: string): HTMLElement | undefined {
  const rows = list.querySelectorAll<HTMLElement>('[role="option"]');
  return [...rows].find((each) => each.dataset['key'] === id);
}

/**
 * What a key in `list`, view `view`'s, acts on: the thread the keyboard is on, saying what brings its
 * row back where that's scrolled out of sight.
 */
function keyTarget(view: string, list: HTMLElement): Target {
  const target = panelTarget(view);
  const row = target.kind === 'thread' ? rowElement(list, target.thread) : undefined;
  const thread = row && bringBack(row);
  return target.kind === 'thread' && thread ? { ...target, away: { thread } } : target;
}

/**
 * Whether the reader is still in `list` as focus goes from it to `next`: as the window loses focus,
 * as it goes to the list from its button, and over a menu, the palette or the question before a
 * delete, which give it back as they close.
 */
function staysIn(list: HTMLElement, next: Element | null): boolean {
  if (deleteAsking() !== undefined) return true;
  const back = [next ?? document.activeElement, overlay()?.from, currentMenu()?.from];
  return back.some((each) => list.contains(each ?? null));
}

/** The threads panel of view `tab`, the view on screen. */
export function ThreadsPanel({ tab }: { tab: PullTab }): ReactNode {
  useKeys();
  const view = tab.id;
  // What it lists is main's threads once their openings are read, so no row draws without one.
  const threads = useTabState(listed, view);
  const filter = useFilter(view);
  const run = useRun(view);
  // What the list reads, so it's drawn again when any of them changes.
  useFileOrder(view);
  useRevisions(view);
  useTabState(focusedRows, view);
  useTabState(leftRows, view);
  const acting = usePull(view)?.acting;
  const current = useTabState(shownRows, view);
  const moved = useTabState(moves, view);

  useEffect(() => {
    // A view shown before main said anything of its threads asks main once.
    if (held.get(view).threads === undefined) catchUp(view);
    catchUpRevisions(view);
  }, [view]);

  // The openings are read as the threads come, and kept; one that's let go, as the oldest are, is
  // read again.
  const openings = useMemo(
    () => listable(threads).flatMap((row) => (row.comments[0] ? [row.comments[0].body] : [])),
    [threads],
  );
  useExcerpts(openings);
  const { groups, keys, on } = panelRows(view);
  const signed = useSignedIn();
  const empty = emptyOf(threads, filter, run?.layers, signed);
  // Counted once the threads are read: until then there's nothing true to say.
  const counts =
    threads?.status === 'ready'
      ? filterCounts(listable(threads), acting?.kind === 'account' ? acting.login : undefined)
      : undefined;

  // Where the keyboard is as it's drawn, for what it lists next to go by.
  useLayoutEffect(() => {
    panelDrawn(view, on, keys);
  });
  useLayoutEffect(() => () => panelLeft(view), [view]);

  // Keys in the list act on the thread the keyboard is on.
  const stop = useRef<(() => void) | undefined>(undefined);
  const list = useRef<HTMLDivElement | null>(null);
  const listRef = useCallback(
    (element: HTMLDivElement | null) => {
      list.current = element;
      stop.current?.();
      stop.current = element
        ? setScopeSource(element, { target: () => keyTarget(view, element) })
        : undefined;
    },
    [view],
  );

  // A right-click on a row: its menu, the keys moving to it.
  const menu = useMenuTarget((event) => {
    const row = event.target instanceof Element ? event.target.closest('[data-key]') : null;
    const key = row instanceof HTMLElement ? row.dataset['key'] : undefined;
    if (key === undefined) return undefined;
    putKeyboard(view, key);
    return { kind: 'thread', thread: key, row: true };
  });

  // Its rows, coming after the wait for the first read, or for a read again, take the skeleton's
  // place in one Swap.
  const [asking, setAsking] = useState(false);
  const reading = empty.kind === 'reading' || (empty.kind === 'failed' && asking);
  const waited = useRef(reading);
  useLayoutEffect(() => {
    if (reading) {
      waited.current = true;
      return undefined;
    }
    const came = waited.current && keys.length > 0;
    waited.current = false;
    return came && list.current ? swapIn(list.current) : undefined;
  }, [reading, keys.length]);

  // The thread the keyboard is on stays in view as the keyboard moves it, and only then: the list
  // never scrolls by itself, as when the thread it was on leaves it.
  const scrolled = useRef({ view, moved });
  useEffect(() => {
    const last = scrolled.current;
    scrolled.current = { view, moved };
    if (last.view !== view || last.moved === moved) return;
    const row = list.current && on !== undefined ? rowElement(list.current, on) : undefined;
    // Its own pane scrolls, and nothing else.
    if (row) reveal(row);
  }, [view, moved, on]);

  const filters = keysOf('comments.filterThreads');
  // What the foot's hints act on: the thread the keyboard is on, as their keys do.
  const target = panelTarget(view);
  // Named by what it would do to that thread, as its card shows it.
  const onResolved =
    target.kind === 'thread' &&
    listable(threads).some((row) => row.id === target.thread && row.resolved);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-lo-threads={view}>
      {/* The key that opens the panel is on its toggle, not here: it's open already. */}
      <div className="flex flex-none items-center gap-6 ps-16 pe-8 pt-12 pb-8">
        <h2 className="label-caps text-fg-muted text-label">Threads</h2>
      </div>
      <div className="flex flex-none items-center gap-6 ps-12 pe-8 pb-8">
        <ThreadFilter
          value={filter}
          counts={counts}
          onChange={(next) => setFilter(view, next)}
          keys={filters}
        />
      </div>
      {/* Busy while it waits on the first read or a read again, so a screen reader waits for the
          list, and its skeleton is cut off at the panel's foot: a wait never scrolls. */}
      <div
        className={`min-h-0 flex-1 ${reading ? 'overflow-hidden' : 'overflow-auto'}`}
        aria-busy={reading || undefined}
      >
        <ThreadList
          {...menu}
          groups={groups}
          current={current}
          focused={on}
          onShow={(key) => showThread(tab, key)}
          empty={<Empty view={view} empty={empty} onAsking={setAsking} />}
          listRef={listRef}
          onBlur={({ currentTarget, relatedTarget }) => {
            if (!staysIn(currentTarget, relatedTarget)) leaveKeyboard(view);
          }}
          className="outline-none"
          data-lo-scope="threads"
        />
      </div>
      {/* There while the panel lists threads for its hints to act on, or waits for them. */}
      {(reading || keys.length > 0) && <Foot target={target} resolved={onResolved} list={list} />}
    </div>
  );
}
