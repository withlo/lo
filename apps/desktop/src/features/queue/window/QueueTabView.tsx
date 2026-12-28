// A merge queue's tab, a `Page`: its head, with the repository, the branch and the queue's settings,
// whether GitHub can't be reached, the account, and a switch of the branches it can show; under it,
// the queue's entries in order, those tested together in a group, then those waiting to join, then
// those Lo saw leave and why; and a status bar of its own, with when the queue was last checked, why
// the last check failed where it did, and a hint for each of the keys that move, open and go to
// GitHub, which runs it when clicked. A row's actions are in its menu, from a right-click or the `⋯`
// that shows on the row the keyboard is on and on one under the pointer: an entry's removal and its
// move to the front, and the auto-merge of one waiting to join, each with its key. A double click
// opens a row's pull request. What was asked of a row that's at work says so in place of its `⋯`,
// and what didn't go shows under it, with what can be done about it.

import {
  Branch,
  branchShown,
  ConnectionDetails,
  Countdown,
  EmptyState,
  HintButton,
  HintRow,
  MoreButton,
  Page,
  PageStatus,
  Problem,
  QueueTable,
  QueueTableSkeleton,
  SegmentedControl,
  Spinner,
  StatusBar,
  StatusKeys,
  Swap,
  Tooltip,
  type HeaderConnection,
  type ProblemAction,
  type QueueItem,
  type LeftEntry as TableLeft,
  type WaitingEntry as TableWaiting,
} from '@lo/ui';
import { controlOf, keyLabels, runControl, setScopeSource, type Target } from '@lo/ui/commands';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useStore } from 'zustand';

import { useMenuTarget } from '../../../window/commands/menus.tsx';
import { RefusedStatus } from '../../../window/commands/notices.tsx';
import { registry, setMiddle, useKeys } from '../../../window/commands/registry.ts';
import { explain, offlineLabel } from '../../../window/explain.ts';
import { signInAgain } from '../../accounts/window/shared.ts';
import type { QueueTab } from '../../tab/contract.ts';
import { PageAccount, useTabState, withoutBidi } from '../../tab/window/shared.ts';
import { QUEUE_EVERY, type QueueRead, type QueueState } from '../contract.ts';
import {
  acting,
  nextLabel,
  problemAction,
  problemKey,
  reasonOf,
  workingWord,
  workKey,
  type RowProblem,
  type Working,
} from './acting.ts';
import {
  keyTarget,
  pickRow,
  openOnGithub,
  openPage,
  rowTarget,
  setSwitch,
  setTable,
  showBranch,
} from './actions.ts';
import { main } from './main.ts';
import { focusedRow, itemsOf, leftOf, rowsOf, settingsOf, waitingOf } from './rows.ts';
import { focusedRows, queuesStore, showQueue } from './store.ts';

/** The first key `id` has now, as this system shows it, if it has one. */
function keyOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

/** The time now, ticking each second, for how long ago the queue was read and entries joined. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const onHeldKeys = (listener: () => void) => registry().onHeldKeys(listener);
const heldKeys = () => registry().heldKeys();

/** The keys held for a command still to come, as `g` before `gx`. */
function HeldKeys() {
  const held = useSyncExternalStore(onHeldKeys, heldKeys);
  return held === '' ? null : <StatusKeys keys={held} />;
}

/** A row as a command's target. */
function target(key: string): { kind: 'row'; row: string } {
  return { kind: 'row', row: key };
}

/**
 * The end of a row: the `⋯` that opens its menu, as a right-click on it does, where its actions
 * are, each with its key: the move to the front and the removal of an entry, and the auto-merge of
 * one waiting to join. It's `shy`, on the row under the pointer, the one the keyboard is on and
 * while its menu is open. While what was asked of the row is at work, that says so in its place.
 */
function RowEnd({ number, working }: { number: number; working?: Working | undefined }) {
  if (working !== undefined) {
    return (
      <span className="inline-flex min-w-0 items-center gap-6 whitespace-nowrap text-fg-muted text-small">
        <Spinner />
        {workingWord(working)}
      </span>
    );
  }
  return <MoreButton label={`More actions for #${number}`} shy />;
}

/** The queue's entries, each with its `⋯`, and what went wrong with what was asked of it, under it. */
function withEntryActions(
  items: readonly QueueItem[],
  working: (number: number) => Working | undefined,
  noteOf: (number: number) => ReactNode,
): QueueItem[] {
  const withActions = <E extends { number: number }>(entry: E) => ({
    ...entry,
    actions: <RowEnd number={entry.number} working={working(entry.number)} />,
    note: noteOf(entry.number),
  });
  return items.map((item) =>
    item.kind === 'entry'
      ? { kind: 'entry', entry: withActions(item.entry) }
      : { kind: 'group', group: { ...item.group, entries: item.group.entries.map(withActions) } },
  );
}

/** Those waiting to join, each with its `⋯`, or its auto-merge turning off at work. */
function withWaitingActions(
  waiting: readonly TableWaiting[],
  working: (number: number) => Working | undefined,
  noteOf: (number: number) => ReactNode,
): TableWaiting[] {
  return waiting.map((entry) => ({
    ...entry,
    actions: <RowEnd number={entry.number} working={working(entry.number)} />,
    note: noteOf(entry.number),
  }));
}

/** Those that left, with the `⋯` that opens their menu. */
function withLeftActions(
  left: readonly TableLeft[],
  noteOf: (number: number) => ReactNode,
): TableLeft[] {
  return left.map((entry) => ({
    ...entry,
    actions: <RowEnd number={entry.number} />,
    note: noteOf(entry.number),
  }));
}

/** What went wrong with what was asked of a row, under it, with what can be done about it. */
function RowNote({ problem }: { problem: RowProblem }) {
  const label = problem.unknown ? 'Check again' : nextLabel(problem.next);
  return (
    <Problem
      title={withoutBidi(problem.title)}
      reason={reasonOf(problem)}
      details={problem.details}
      action={
        label === undefined
          ? undefined
          : {
              label,
              onClick: () => problemAction(problem.id, problem.number),
              busy: problem.busy === true,
              working: 'Checking…',
            }
      }
    />
  );
}

/** Asks main what it has for merge queue tab `id`, unless it has said already. */
function useCatchUp(id: string): void {
  useEffect(() => {
    if (queuesStore.getState().states.has(id)) return;
    main()
      .state({ id })
      .then((state) => {
        if (state && !queuesStore.getState().states.has(id)) showQueue(state);
      })
      .catch((error: unknown) => console.error("Lo couldn't ask about a merge queue:", error));
  }, [id]);
}

/** "Try now": reads the queue and those waiting to join again, its button busy meanwhile. */
function useTryNow(id: string): ProblemAction {
  const [busy, setBusy] = useState(false);
  return {
    label: 'Try now',
    busy,
    working: 'Checking…',
    onClick: () => {
      if (busy) return;
      setBusy(true);
      main()
        .look({ id })
        .catch((error: unknown) => console.error("Lo couldn't read a merge queue:", error))
        .finally(() => setBusy(false));
    },
  };
}

/** Signs in to the queue's account again. */
function signIn(): void {
  signInAgain();
}

/** `why`, in a sentence, if it's known, then when the queue is read again, counted down. */
function Retrying({ why, at }: { why?: string | undefined; at: number | null }) {
  return (
    <>
      {why}
      {at !== null && (
        <>
          {why === undefined ? '' : ' '}
          Retrying <Countdown at={at} />.
        </>
      )}
    </>
  );
}

/** Where the tab's details are put in the page: inside `.lo-app`. */
function container(): HTMLElement | null {
  return document.getElementById('root');
}

/** Why a queue can't be checked, as main says it. */
type Failure = NonNullable<QueueState['failure']>;

/** Why the queue couldn't be checked: why GitHub gave no answer, or what main said of any other cause. */
function whyOf({ cause, reason }: Failure): string | undefined {
  const why = (cause && explain(cause)) ?? reason;
  return why && withoutBidi(why);
}

/**
 * Why the queue can't be checked now, as the error's shape says it: its cause, and when it's read
 * again, with GitHub's own words behind Details: the whole `view` when there's no queue to draw, or
 * the status item's `details`.
 */
function Failed({
  state,
  failure,
  layout,
}: {
  state: QueueState;
  failure: Failure;
  layout: 'view' | 'details';
}) {
  const tryNow = useTryNow(state.id);
  if (state.away) {
    return (
      <Problem
        layout={layout}
        title="Can’t check the merge queue"
        reason={withoutBidi(failure.message)}
        action={{ label: 'Sign in again', onClick: signIn }}
      />
    );
  }
  const { retryAt, message } = failure;
  const why = whyOf(failure);
  return (
    <Problem
      layout={layout}
      title="Can’t check the merge queue"
      reason={
        why === undefined && retryAt === null ? undefined : <Retrying why={why} at={retryAt} />
      }
      details={message}
      action={tryNow}
    />
  );
}

/** What the chip opens while GitHub gives no answer: why, when the queue is read again, and Try now. */
function Offline({ state, failure }: { state: QueueState; failure: Failure }) {
  const tryNow = useTryNow(state.id);
  return (
    <ConnectionDetails
      reason={<Retrying why={whyOf(failure)} at={failure.retryAt} />}
      action={tryNow}
      details={failure.message}
    />
  );
}

/** That GitHub left part of the queue out, and when it's read again. */
function LeftOut({ state }: { state: QueueState }) {
  const tryNow = useTryNow(state.id);
  return (
    <Problem
      title="Can’t show the whole queue"
      reason={
        <Retrying
          why="GitHub left part of it out."
          at={state.readAt === null ? null : state.readAt + QUEUE_EVERY}
        />
      }
      action={tryNow}
    />
  );
}

/** The queue, or what stands in for it: that the branch has none. */
function Body({ tab, state, now }: { tab: QueueTab; state: QueueState; now: number }) {
  const focused = useTabState(focusedRows, tab.id);
  const writes = useStore(acting, (value) => value.working);
  const working = (number: number) => writes.get(workKey(tab.owner, tab.repo, number));
  const problems = useStore(acting, (value) => value.problems);
  const table = useRef<HTMLDivElement>(null);
  useEffect(() => setTable(tab.id, () => table.current), [tab.id]);
  const read: QueueRead = state.read;
  const noteOf = (number: number): ReactNode => {
    const problem = problems.get(problemKey(tab.id, number));
    return problem && <RowNote problem={problem} />;
  };
  switch (read.kind) {
    case 'reading':
      return null;
    case 'none':
      return (
        <EmptyState
          icon="git-merge"
          title={
            <>
              <code className="font-code">{withoutBidi(tab.branch)}</code> has no merge queue
            </>
          }
        />
      );
    case 'queue': {
      const { url } = read;
      const on = focusedRow(rowsOf(read), focused)?.key;
      return (
        <>
          <QueueTable
            label={`Merge queue for ${withoutBidi(tab.branch)}`}
            items={withEntryActions(itemsOf(read.entries, now), working, noteOf)}
            waiting={withWaitingActions(waitingOf(read.waiting), working, noteOf)}
            left={withLeftActions(leftOf(read.left, now, openPage), noteOf)}
            more={
              read.more > 0 && url !== null
                ? { count: read.more, onOpen: () => void openOnGithub({ kind: 'none' }) }
                : undefined
            }
            // What's above the table says the entries may not all be there.
            empty={read.leftOut ? null : undefined}
            focused={on}
            onRowClick={(key) => pickRow(tab.id, key)}
            onRowOpen={(key) => {
              pickRow(tab.id, key);
              runControl('queue.open', target(key));
            }}
            tableRef={table}
            className="focus-visible:shadow-none"
          />
          {read.waitingCutShort && (
            <p className="m-0 px-12 text-fg-muted text-small">
              More pull requests are waiting to join.
            </p>
          )}
        </>
      );
    }
    default:
      read satisfies never;
      return null;
  }
}

/** Branch `name`, its middle cut out where it's long, whole as its tooltip then. */
function QueueBranch({ name }: { name: string }) {
  const whole = withoutBidi(name);
  const shown = branchShown(name);
  return (
    <Tooltip label={shown === whole ? null : whole}>
      <span className="-my-2 inline-flex align-top">
        <Branch name={shown} base />
      </span>
    </Tooltip>
  );
}

/** What the queue is: its repo and branch, and its settings, where the account can read them. */
function QueueFacts({ tab, state }: { tab: QueueTab; state: QueueState | undefined }) {
  const settings = settingsOf(state?.read);
  return (
    <>
      {tab.owner}/{tab.repo} into <QueueBranch name={tab.branch} />
      {settings !== undefined && ` · ${settings}`}
    </>
  );
}

/**
 * Whether the head has the branch switch's row now, where the body shows `shows`, `waiting` or not.
 * While what's read is on screen the row stays as it was, there or not, so a switch that comes by
 * itself, or goes, moves none of it: it's `wanted` as the body next shows something else.
 */
function useSwitchRow(shows: string, waiting: boolean, wanted: boolean): boolean {
  const [held, hold] = useState({ shows, row: wanted });
  const row = waiting || shows !== held.shows ? wanted : held.row;
  if (shows !== held.shows || row !== held.row) hold({ shows, row });
  return row;
}

/** The switch of the branches whose queues the tab can show, each with how many it holds. */
function Branches({ tab, branches }: { tab: QueueTab; branches: QueueState['branches'] }) {
  return (
    <SegmentedControl
      kind="views"
      label="Branch"
      size="sm"
      items={branches.map(({ name, count }) => {
        const whole = withoutBidi(name);
        const shown = branchShown(name);
        return {
          value: name,
          label: (
            <>
              {shown}
              {count !== null && <span className="lo-num text-fg-muted">{count}</span>}
            </>
          ),
          // Cut, its name is heard whole, and its tooltip says it.
          ...(shown === whole
            ? {}
            : { name: count === null ? whole : `${whole} ${count}`, tip: whole }),
        };
      })}
      value={tab.branch}
      onChange={(branch) => void showBranch(tab.id, branch)}
      keys={keyOf('queue.nextBranch')}
    />
  );
}

/** One of the status bar's hints: its command, and its label on the row the keyboard is on. */
interface Hint {
  readonly command: string;
  readonly label: string;
  /** On the row: the commands that act on one. */
  readonly onRow: boolean;
}

/**
 * What the status bar's hints give up after their key chips, a hint at a time: the one whose turn
 * is `drop1` first. One turn for each hint.
 */
const DROPS = ['drop1', 'drop2', 'drop3', 'drop4'];

/**
 * The status bar's hints: a button for each of the keys that move between the rows, open the one
 * the keyboard is on, and go to GitHub, where the queue's own page is while the keyboard is on
 * none, each dimmed with why it can't run. What changes a row, its removal, its move to the front
 * and its auto-merge, is in its menu, with its key. The row measures itself, as the table does:
 * where it doesn't fit beside the bar's facts, it gives up its key chips, each hint giving its key
 * in its tooltip, then hints from the right, dimmed ones first. The facts on the left never shrink.
 */
function Hints({ tab }: { tab: QueueTab }) {
  // Drawn again as what's at work, and the row the keyboard is on, change what each can do.
  useStore(acting, (value) => value.working);
  useTabState(focusedRows, tab.id);
  const on: Target = rowTarget(tab.id);
  const hints: readonly Hint[] = [
    { command: 'queue.down', label: 'Next', onRow: false },
    { command: 'queue.up', label: 'Previous', onRow: false },
    { command: 'queue.open', label: 'Open', onRow: true },
    { command: 'queue.openOnGithub', label: 'Open on GitHub', onRow: true },
  ];
  const turns = dropTurns(
    hints.map((hint) => controlOf(hint.command, hint.onRow ? on : undefined)?.off !== undefined),
  );
  return (
    // As wide as the bar has room for, so it measures again as the bar widens.
    <HintRow className="min-w-0 flex-auto items-center justify-end gap-2" more={DROPS}>
      {hints.map((hint, index) => (
        <span key={hint.command} data-gives={`drop${turns[index]}`} className="flex flex-none">
          <HintButton command={hint.command} target={hint.onRow ? on : undefined}>
            {hint.label}
          </HintButton>
        </span>
      ))}
    </HintRow>
  );
}

/**
 * Each hint's turn to be given up, from 1, by its place, where `off` says which are dimmed: from
 * the right, dimmed ones first.
 */
export function dropTurns(off: readonly boolean[]): number[] {
  const order = [
    ...off.flatMap((dimmed, index) => (dimmed ? [index] : [])).toReversed(),
    ...off.flatMap((dimmed, index) => (dimmed ? [] : [index])).toReversed(),
  ];
  const turns = Array.from({ length: off.length }, () => 0);
  order.forEach((index, turn) => {
    turns[index] = turn + 1;
  });
  return turns;
}

/** A merge queue's tab, as its kind draws it. */
export function QueueTabView({ tab }: { tab: QueueTab }) {
  useKeys();
  useCatchUp(tab.id);
  const state = useStore(queuesStore, (value) => value.states.get(tab.id));
  const now = useNow();
  const root = useRef<HTMLDivElement>(null);

  // The queue is the middle of the window, so `Esc` brings focus here, as does showing it when
  // focus was nowhere in particular. Focus goes to its table, the rows, while there's one.
  useEffect(() => {
    const into = () => root.current?.querySelector<HTMLElement>('[role="grid"]') ?? root.current;
    const focusIn = () => into()?.focus();
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.hasAttribute('data-lo-middle')) focusIn();
    return setMiddle({
      focus: focusIn,
      holds: (element) => element === into(),
      here: () => undefined,
    });
  }, []);
  // A table drawn once the queue is read takes focus that was on the page itself. When the table
  // goes, as for a branch with no queue, focus that went with it comes back to the page, so the
  // queue's keys, such as `Tab` for the next branch, still work.
  const drawn = state?.read.kind === 'queue';
  useEffect(() => {
    const focused = document.activeElement;
    if (drawn && focused === root.current) {
      root.current?.querySelector<HTMLElement>('[role="grid"]')?.focus();
    } else if (!drawn && (focused === null || focused === document.body)) {
      root.current?.focus();
    }
  }, [drawn]);
  useEffect(() => {
    const own = root.current;
    return own ? setScopeSource(own, { target: () => keyTarget(tab.id) }) : undefined;
  }, [tab.id]);

  // A right-click on a row, or its `⋯`: the row's menu, the keyboard moving to it.
  const menu = useMenuTarget((event) => {
    const element = event.target instanceof Element ? event.target.closest('[data-key]') : null;
    const key = element instanceof HTMLElement ? element.dataset['key'] : undefined;
    if (key === undefined || !rowsOf(state?.read).some((row) => row.key === key)) return undefined;
    pickRow(tab.id, key);
    return { kind: 'row', row: key };
  });

  const read = state?.read;
  const failure = state?.failure ?? undefined;
  const reading = read === undefined || read.kind === 'reading';
  // Nothing read yet, and nothing failed: the body waits.
  const waiting = reading && !failure;
  const shows = waiting ? 'reading' : reading ? 'failed' : read.kind;
  const branches = state?.branches ?? [];
  const switched = branches.length > 1;
  // The switch's row is there, empty, until it's known whether there's one to draw.
  const switchRow = useSwitchRow(
    `${tab.branch} ${shows}`,
    waiting,
    switched || !state?.branchesKnown,
  );
  const switchDrawn = switchRow && switched;
  useEffect(() => (switchDrawn ? setSwitch(tab.id) : undefined), [switchDrawn, tab.id]);
  // Why the last check failed, which the chip says where GitHub gave no answer, and the status item
  // where it's anything else: neither, while the body is that problem.
  const failed = reading ? undefined : failure;
  const connection: HeaderConnection | undefined =
    state && failed?.cause
      ? {
          kind: 'offline',
          tone: 'warn',
          label: offlineLabel(failed.cause),
          container: container(),
          details: <Offline state={state} failure={failed} />,
        }
      : undefined;
  return (
    <div
      ref={root}
      tabIndex={-1}
      data-lo-scope="queue"
      data-lo-queue={tab.id}
      className="flex h-full min-h-0 flex-col focus-visible:shadow-none"
    >
      <Page
        title="Merge queue"
        connection={connection}
        account={<PageAccount tab={tab} />}
        facts={<QueueFacts tab={tab} state={state} />}
        tools={
          switchRow ? (
            <Swap id={switched ? 'switch' : 'none'} className="flex flex-none items-center">
              {switched && <Branches tab={tab} branches={branches} />}
            </Swap>
          ) : undefined
        }
        shows={shows}
        waiting={waiting}
        fills={!waiting && (reading || read.kind === 'none')}
      >
        {waiting || !state ? (
          <QueueTableSkeleton status="Opening merge queue…" />
        ) : reading ? (
          failure && <Failed state={state} failure={failure} layout="view" />
        ) : (
          <div className={read.kind === 'none' ? 'h-full' : 'flex flex-col gap-12'} {...menu}>
            {read.kind === 'queue' && read.leftOut && <LeftOut state={state} />}
            <Body tab={tab} state={state} now={now} />
          </div>
        )}
      </Page>
      <StatusBar
        start={
          <>
            <PageStatus
              checkedAt={state?.readAt ?? null}
              now={now}
              failed={
                state && failed && !failed.cause
                  ? {
                      label: 'Merge queue',
                      details: <Failed state={state} failure={failed} layout="details" />,
                      container: container(),
                    }
                  : undefined
              }
            />
            <RefusedStatus />
          </>
        }
        end={
          <>
            <Hints tab={tab} />
            <HeldKeys />
          </>
        }
      />
    </div>
  );
}
