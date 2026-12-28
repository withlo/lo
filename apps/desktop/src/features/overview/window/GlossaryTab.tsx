// A repo's glossary's tab, a `Page`: its head, with the repo, how many terms its definitions hold,
// how many suggestions there are, which goes to the next term with one, whether GitHub can't be
// reached, the account, the field, which filters the terms as it's typed, and "New term…"; under
// it, a row for each term by name, which expands as an overview's Glossary section's do, and those
// the reader ignores in the Ignored group at the end; and a status bar of its own, with when the
// definitions were last checked, why the last check failed where it did, and a hint for each of the
// list's keys, which runs it when clicked. The list is one stop for `Tab`: the row the keyboard is
// on is its active descendant, ringed, with its key chips. While the definitions are first read,
// skeletons of the facts and the rows; with none, an empty state; where they can't be used, why.

import {
  CommandButton,
  ConnectionDetails,
  EmptyState,
  HintButton,
  HintRow,
  Input,
  Key,
  LinkButton,
  Page,
  PageStatus,
  Problem,
  Skeleton,
  Skeletons,
  StatusBar,
  StatusKeys,
  type HeaderConnection,
  type ProblemAction,
} from '@lo/ui';
import { keyLabels, setScopeSource, type TermTarget } from '@lo/ui/commands';
import { MarkdownBlocks } from '@lo/ui/markdown';
import {
  DefinitionsAsText,
  IgnoredGroup,
  TERM_ATTRIBUTE,
  TermRow,
  termDetails,
} from '@lo/ui/overview';
import type { Overview } from '@lo/artifact';
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { useStore } from 'zustand';

import { useMenuTarget } from '../../../window/commands/menus.tsx';
import { RefusedStatus } from '../../../window/commands/notices.tsx';
import { registry, setMiddle, useKeys } from '../../../window/commands/registry.ts';
import { offlineLabel } from '../../../window/explain.ts';
import { useSetting } from '../../settings/window/shared.ts';
import type { GlossaryTab } from '../../tab/contract.ts';
import {
  PageAccount,
  showTabOf,
  tabHolding,
  useTabState,
  withoutBidi,
} from '../../tab/window/shared.ts';
import type { Problem as ReadProblem } from '../contract.ts';
import { on } from '../settings.ts';
import { changeFailures, dropFailure, type ChangeFailure } from './changes.ts';
import { namesOf, type ShownTerm } from './definitions.ts';
import {
  cursorIn,
  cursors,
  cursorTarget,
  failureOf,
  filters,
  groupsOpen,
  hasNone,
  landingIn,
  landWhenDrawn,
  listOf,
  putCursor,
  reachable,
  rowId,
  setDrawn,
  type GlossaryList,
} from './glossaries.ts';
import { ChangeProblem, COMMANDS, shownOf } from './Glossary.tsx';
import { useNow } from './hooks.ts';
import { stopIgnoringTerm } from './ignoring.ts';
import { useIgnoredKeys } from './ignored.ts';
import { problemReason, storeReason } from './says.ts';
import { readAction } from './States.tsx';
import { repoOf } from './sections.ts';
import { expandedRows } from './expanded.ts';
import {
  catchUpTerms,
  checkTermsAgain,
  listable,
  readTermsAgain,
  storeStates,
  terms,
  type RepoName,
  type StoreFailure,
} from './terms.ts';
import { working, workKey, type Working } from './working.ts';

/** The first key `id` has now, as this system shows it, if it has one. */
function keyOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

const onHeldKeys = (listener: () => void) => registry().onHeldKeys(listener);
const heldKeys = () => registry().heldKeys();

/** The keys held for a command still to come, as `g` before `g l`, or `d` before `d d`. */
function HeldKeys() {
  const held = useSyncExternalStore(onHeldKeys, heldKeys);
  return held === '' ? null : <StatusKeys keys={held} />;
}

/** "214 terms", "1 term". */
function counted(count: number, one: string, many: string): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
}

/** What the glossary is of: the repo, and, once its definitions are read, their counts. */
function GlossaryFacts({ tab, list }: { tab: GlossaryTab; list: GlossaryList | undefined }) {
  const facts = [`${tab.owner}/${tab.repo}`];
  if (list) facts.push(counted(list.count, 'term', 'terms'));
  return (
    <div className="flex flex-wrap gap-x-12">
      <span>{withoutBidi(facts.join(' · '))}</span>
      {list !== undefined && list.suggestions > 0 && (
        <LinkButton onClick={() => registry().run('glossary.nextSuggestion', { kind: 'none' })}>
          {counted(list.suggestions, 'suggestion', 'suggestions')}
        </LinkButton>
      )}
    </div>
  );
}

/** Where the tab's details are put in the page: inside `.lo-app`. */
function container(): HTMLElement | null {
  return document.getElementById('root');
}

/** "Try again": has main check the definitions again, its button busy until it has. */
function useCheckAgain(tab: GlossaryTab): ProblemAction {
  const [trying, setTrying] = useState(false);
  return {
    label: 'Try again',
    busy: trying,
    working: 'Trying…',
    onClick: () => {
      setTrying(true);
      checkTermsAgain(tab.id)
        .catch((error: unknown) => console.error("Lo couldn't check the glossary again:", error))
        .finally(() => setTrying(false));
    },
  };
}

/** What GitHub or the system said of `problem`, for Details, where it said anything. */
function saidOf(problem: ReadProblem): string | undefined {
  if (problem.kind === 'signedOut' || problem.kind === 'rateLimited') return undefined;
  const said = withoutBidi(problem.message);
  return said === '' ? undefined : said;
}

/** What the chip opens while GitHub gives no answer, `problem`: why, and Try again. */
function Offline({ tab, problem }: { tab: GlossaryTab; problem: ReadProblem }) {
  const again = useCheckAgain(tab);
  return (
    <ConnectionDetails
      reason={withoutBidi(problemReason(problem).cause)}
      action={readAction(problem, again)}
      details={saidOf(problem)}
    />
  );
}

/** Why the last check of the definitions failed, `problem`, in the status item's details. */
function NotChecked({ tab, problem }: { tab: GlossaryTab; problem: ReadProblem }) {
  const again = useCheckAgain(tab);
  return (
    <Problem
      layout="details"
      title="Can’t check the glossary"
      reason={withoutBidi(problemReason(problem).cause)}
      action={readAction(problem, again)}
      details={saidOf(problem)}
    />
  );
}

/**
 * The field in the head, which filters the terms, with its key at its end: dimmed until there are
 * terms to filter.
 */
function Filter({
  tab,
  field,
  list,
  disabled,
}: {
  tab: GlossaryTab;
  field: RefObject<HTMLInputElement | null>;
  list: RefObject<HTMLDivElement | null>;
  disabled: boolean;
}) {
  const filter = useTabState(filters, tab.id);
  const [focused, setFocused] = useState(false);
  const keys = keyOf('glossary.filter');
  return (
    <div
      // Its key chip dims with it.
      data-disabled={disabled ? '' : undefined}
      className={`relative min-w-0 flex-1 ${disabled ? 'text-fg-disabled' : ''}`}
    >
      <Input
        ref={field}
        type="search"
        aria-label="Filter terms"
        placeholder="Filter terms"
        value={filter}
        disabled={disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => filters.set(tab.id, event.target.value)}
        onKeyDown={(event) => {
          // Down from the field, or `⏎`, to the list, on its first row: not as an input method
          // takes `⏎` to finish what it's composing.
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key !== 'ArrowDown' && event.key !== 'Enter') return;
          event.preventDefault();
          cursors.set(tab.id, undefined);
          list.current?.focus();
        }}
      />
      {!focused && filter === '' && keys && (
        <span className="pointer-events-none absolute inset-y-0 end-8 flex items-center">
          <Key keys={keys} quiet decorative />
        </span>
      )}
    </div>
  );
}

/** New term…: the head's button, the status bar's last hint, and with no terms, what to do. */
const NEW_TERM = 'glossary.new';

/** What a glossary with no terms says to do. */
const FIRST_TERM = 'Add a term here, or from a pull request’s overview.';

/** As many terms' rows as fill the page's body in a window 1000 px tall. */
const SKELETON_ROWS = 20;

/** Rows' skeletons, as the list will lay them out, while the definitions are first read. */
function RowsSkeleton() {
  return (
    <Skeletons status="Reading glossary…">
      {Array.from({ length: SKELETON_ROWS }, (_, at) => (
        <div key={at} className="lo-term-row">
          <div className="lo-term-row__grid">
            <div className="lo-term-row__head">
              {/* As a row lays its term and its definition's line out, at their height. */}
              <div className="lo-term-row__term flex h-1lh items-center">
                <Skeleton className="lo-glossary-tab__skeleton" />
              </div>
            </div>
            <div className="lo-term-row__definition flex h-1lh items-center">
              <Skeleton className="w-3/5" />
            </div>
          </div>
        </div>
      ))}
    </Skeletons>
  );
}

/**
 * Why the definitions can't be shown: what main couldn't read from GitHub, or what's wrong with
 * them, with Try again where trying could help.
 */
function Unreadable({ tab, why }: { tab: GlossaryTab; why: StoreFailure }) {
  const [trying, setTrying] = useState(false);
  const tryAgain: ProblemAction = {
    label: 'Try again',
    busy: trying,
    working: 'Trying…',
    onClick: () => {
      setTrying(true);
      readTermsAgain(tab.id)
        .catch((error: unknown) => console.error("Lo couldn't read the glossary again:", error))
        .finally(() => setTrying(false));
    },
  };
  if (why.kind === 'problem') {
    const { problem } = why;
    return (
      <Problem
        layout="view"
        title="Can’t show the glossary"
        reason={withoutBidi(problemReason(problem).cause)}
        action={readAction(problem, tryAgain)}
        details={saidOf(problem)}
      />
    );
  }
  const { cause, details, again } = storeReason(why);
  return (
    <Problem
      layout="view"
      title="Can’t show the glossary"
      reason={cause === '' ? undefined : withoutBidi(cause)}
      action={again ? tryAgain : undefined}
      details={details === undefined ? undefined : withoutBidi(details)}
    />
  );
}

/** The row of `term` in the tab: its key's target, as its chevron and menu act on it. */
function rowTarget(key: string): TermTarget {
  return { kind: 'term', term: key, row: true };
}

/**
 * A term's row in the list. Drawn again only as its term, whether the keyboard is on it or whether
 * it's expanded changes, a change to it is at work or failed, or, while it's expanded or says what
 * failed, the time its details count from: a list of the store's 5,000 terms isn't drawn again
 * whole each time the keyboard moves.
 */
const Row = memo(function Row({
  tab,
  term,
  ignored,
  focused,
  expanded,
  now,
  repository,
  work,
  failure,
}: {
  tab: GlossaryTab;
  term: ShownTerm;
  ignored: boolean;
  focused: boolean;
  expanded: boolean;
  /** The time its details count from: 0 while it's collapsed and fine, when it shows none. */
  now: number;
  repository: RepoName | undefined;
  /** A change to it at work: a suggestion accepted or dismissed. */
  work: Working | undefined;
  /** What failed of a change to it, said under its definition. */
  failure: ChangeFailure | undefined;
}) {
  const shown = useMemo(
    () => shownOf(term, false, now, repository, work),
    [term, now, repository, work],
  );
  const { key } = term;
  return (
    <TermRow
      id={rowId(tab.id, key)}
      role="option"
      aria-selected={focused}
      {...{ [TERM_ATTRIBUTE]: key }}
      term={shown.name}
      marks={shown.marks}
      definition={
        <div className="lo-term-row__blocks">
          <MarkdownBlocks<Overview> blocks={shown.blocks} />
        </div>
      }
      menu
      expand={ignored ? undefined : { command: 'terms.expand', target: rowTarget(key) }}
      expanded={!ignored && expanded}
      details={
        !ignored && shown.details ? termDetails(key, shown, shown.details, COMMANDS) : undefined
      }
      problem={
        !ignored && failure ? (
          <ChangeProblem
            tab={tab.id}
            failure={failure}
            stored={term.stored}
            now={now}
            drop={() => dropFailure(tab.id, key)}
          />
        ) : undefined
      }
      ignored={ignored}
      onStopIgnoring={() => stopIgnoringTerm(repoOf(tab), namesOf(term), key)}
      focused={focused}
    />
  );
});

/** The list: a row for each term, then the Ignored group; or, where the filter matches none, why. */
function Rows({
  tab,
  list,
  cursor,
  now,
}: {
  tab: GlossaryTab;
  list: GlossaryList;
  cursor: string | undefined;
  now: number;
}) {
  const expanded = useTabState(expandedRows, tab.id);
  const open = useTabState(groupsOpen, tab.id);
  const filter = useTabState(filters, tab.id);
  const known = useTabState(terms, tab.id);
  const work = useStore(working, (state) => state.at);
  const failures = useStore(changeFailures, (state) => state.at);
  const repository = known.kind === 'read' ? known.repository : undefined;
  const row = (term: ShownTerm, ignored: boolean) => {
    const unfolded = !ignored && expanded.has(term.key);
    const failure = failures.get(workKey(tab.id, term.key));
    return (
      <Row
        key={term.key}
        tab={tab}
        term={term}
        ignored={ignored}
        focused={term.key === cursor}
        expanded={unfolded}
        now={unfolded || failure ? now : 0}
        repository={repository}
        work={work.get(workKey(tab.id, term.key))}
        failure={failure}
      />
    );
  };
  if (list.listed.length === 0 && list.ignored.length === 0) {
    return list.count === 0 ? (
      <EmptyState
        fit="list"
        icon="book-a"
        title="No terms yet"
        line={FIRST_TERM}
        actions={[NEW_TERM]}
      />
    ) : (
      <EmptyState
        fit="list"
        icon="funnel-x"
        title={`No terms match “${withoutBidi(filter.trim())}”`}
        actions={['glossary.clearFilter']}
      />
    );
  }
  return (
    <DefinitionsAsText>
      {list.listed.map((term) => row(term, false))}
      {list.ignored.length > 0 && (
        <IgnoredGroup
          count={list.ignored.length}
          open={open}
          onOpenChange={(next) => groupsOpen.set(tab.id, next)}
        >
          {list.ignored.map((term) => row(term, true))}
        </IgnoredGroup>
      )}
    </DefinitionsAsText>
  );
}

/** One of the status bar's hints: its command, and its label. */
interface Hint {
  readonly command: string;
  readonly label: string;
  /** On the row: the commands that act on one. */
  readonly onRow: boolean;
}

/**
 * The status bar's hints: a button for each of the list's keys, named as the row the keyboard is
 * on has it, each dimmed with why it can't run on it.
 */
function Hints({ tab, cursor }: { tab: GlossaryTab; cursor: string | undefined }) {
  const expanded = useTabState(expandedRows, tab.id);
  const onRow: TermTarget | { kind: 'none' } =
    cursor === undefined ? { kind: 'none' } : { ...rowTarget(cursor), onTerm: true };
  const hints: readonly Hint[] = [
    { command: 'glossary.down', label: 'Next', onRow: false },
    { command: 'glossary.up', label: 'Previous', onRow: false },
    {
      command: 'terms.expand',
      label: cursor !== undefined && expanded.has(cursor) ? 'Collapse' : 'Expand',
      onRow: true,
    },
    { command: 'terms.edit', label: 'Edit…', onRow: true },
    { command: 'glossary.filter', label: 'Filter…', onRow: false },
    { command: NEW_TERM, label: 'New term…', onRow: false },
  ];
  return (
    <HintRow className="min-w-0 flex-auto items-center justify-end gap-2">
      {hints.map((hint) => (
        <span key={hint.command} className="flex flex-none">
          <HintButton command={hint.command} target={hint.onRow ? onRow : undefined}>
            {hint.label}
          </HintButton>
        </span>
      ))}
    </HintRow>
  );
}

/** A glossary's tab, as its kind draws it. */
export function GlossaryTabView({ tab }: { tab: GlossaryTab }) {
  useKeys();
  const shown = useSetting(on);
  const known = useTabState(terms, tab.id);
  const state = useTabState(storeStates, tab.id);
  const filter = useTabState(filters, tab.id);
  const open = useTabState(groupsOpen, tab.id);
  const cursor = useTabState(cursors, tab.id);
  // The setting is read afresh as the tab draws: the terms it names, the same as long as they are,
  // so the list isn't made again, nor every row drawn again, each time the keyboard moves.
  const ignoring = [...useIgnoredKeys(repoOf(tab))].join('\n');
  const ignored = useMemo(() => new Set(ignoring === '' ? [] : ignoring.split('\n')), [ignoring]);
  const now = useNow(true, 30_000);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  const read = listable(known);
  const none = hasNone(known, state);
  const failure = failureOf(known, state);
  const listed = useMemo(
    () => (read ? listOf(read, ignored, filter) : undefined),
    [read, ignored, filter],
  );
  const keys = useMemo(() => (listed ? reachable(listed, open) : []), [listed, open]);
  const current = cursorIn(keys, cursor);
  // The keyboard's row, once there's one, is put where it is, the first until it moves, and keeps
  // its place in the rows as they change: a row that leaves, as the filter hides it, leaves it on
  // the one in its place, which it stays on as the row comes back. Not while Show in glossary is
  // on its way to a row the list doesn't have yet.
  const at = current === undefined ? -1 : keys.indexOf(current);
  useEffect(() => {
    if (current === undefined || landingIn(tab.id)) return;
    if (cursor?.key !== current || cursor.at !== at) cursors.set(tab.id, { key: current, at });
  }, [cursor, current, at, tab.id]);

  // Asks main for the definitions, unless it has said already: again as overviews come back on.
  useEffect(() => {
    if (shown) catchUpTerms([tab.id]);
  }, [shown, tab.id]);

  // The Ignored group is closed each time the tab is drawn, unless Show in glossary opened it to
  // go to a term in it.
  useEffect(() => {
    if (!landingIn(tab.id)) groupsOpen.set(tab.id, false);
  }, [tab.id]);

  // The list is the middle of the window, so `Esc` brings focus here, as does showing it when
  // focus was nowhere in particular.
  useEffect(() => {
    const into = () => list.current ?? root.current;
    const focusIn = () => into()?.focus();
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.hasAttribute('data-lo-middle')) focusIn();
    return setMiddle({
      focus: focusIn,
      holds: (element) => element === into(),
      here: () => undefined,
    });
  }, []);
  // A list drawn once the definitions are read takes focus that was on the page itself, which takes
  // what was on one that goes, as while they're read as another account.
  const drawn = listed !== undefined;
  useEffect(() => {
    const focused = document.activeElement;
    if (drawn && focused === root.current) list.current?.focus();
    else if (!drawn && (focused === null || focused === document.body)) root.current?.focus();
  }, [drawn]);
  useEffect(
    () =>
      setDrawn(
        tab.id,
        () => list.current,
        () => field.current,
      ),
    [tab.id],
  );
  // Keys act on the keyboard's row while the list itself has focus: a control in it, such as the
  // Ignored group's fold or a suggestion's button, takes its own `⏎`.
  useEffect(() => {
    const own = list.current;
    return own
      ? setScopeSource(own, {
          target: () => (document.activeElement === own ? cursorTarget(tab.id) : { kind: 'none' }),
        })
      : undefined;
  }, [tab.id, drawn]);
  // `⌃o` from here goes back to the tab Show in glossary came from, while it's open.
  useEffect(
    () =>
      registry().history.register(
        tab.id,
        'tab',
        (place) => {
          if (place.kind !== 'tab' || !tabHolding(place.tab)) return false;
          void showTabOf(place.tab);
          return true;
        },
        (place) => place.kind === 'tab' && tabHolding(place.tab) !== undefined,
      ),
    [tab.id],
  );
  // A row Show in glossary went to lands once it's drawn.
  useEffect(() => landWhenDrawn(tab.id));

  // A right-click on a row, or its `⋯`: the row's menu, the keyboard moving to it.
  const menu = useMenuTarget((event) => {
    const key = keyAt(event.target);
    if (key === undefined) return undefined;
    putCursor(tab.id, key);
    return rowTarget(key);
  });

  // Hints for a list that's there, or coming.
  const empty = !shown || none || failure !== undefined;
  // Not read yet, or refused while they're being read again.
  const reading = !empty && listed === undefined;
  // Why the last check failed, which the chip says where GitHub gave no answer, and the status item
  // where it's anything else: neither, while the body is that problem.
  const failed = shown && failure?.kind !== 'problem' ? (state?.problem ?? undefined) : undefined;
  const connection: HeaderConnection | undefined =
    failed?.kind === 'offline'
      ? {
          kind: 'offline',
          tone: 'warn',
          label: offlineLabel(failed.cause),
          container: container(),
          details: <Offline tab={tab} problem={failed} />,
        }
      : undefined;
  return (
    <div
      ref={root}
      tabIndex={-1}
      data-lo-glossary-tab={tab.id}
      // With no list for its keys to be in, New term…'s is the tab's.
      data-lo-scope={shown && none ? 'glossary' : undefined}
      className="flex h-full min-h-0 flex-col focus-visible:shadow-none"
    >
      <Page
        title="Glossary"
        connection={connection}
        account={<PageAccount tab={tab} />}
        facts={<GlossaryFacts tab={tab} list={listed} />}
        tools={
          empty ? undefined : (
            <>
              <Filter tab={tab} field={field} list={list} disabled={listed === undefined} />
              <CommandButton command={NEW_TERM} />
            </>
          )
        }
        shows={!shown ? 'off' : none ? 'none' : failure ? 'failed' : reading ? 'reading' : 'list'}
        waiting={reading}
        fills={empty}
      >
        {!shown ? (
          <EmptyState
            icon="book-a"
            title="Overviews are off"
            line="Turn on Show overviews in Settings to read the glossary."
          />
        ) : none ? (
          <EmptyState
            icon="book-a"
            title="No glossary yet"
            line={FIRST_TERM}
            actions={[NEW_TERM]}
          />
        ) : failure ? (
          <Unreadable tab={tab} why={failure} />
        ) : listed === undefined ? (
          <RowsSkeleton />
        ) : (
          <div
            ref={list}
            // One stop for `Tab`: the row the keyboard is on is its active descendant.
            tabIndex={0}
            role="listbox"
            aria-label="Terms"
            aria-activedescendant={current === undefined ? undefined : rowId(tab.id, current)}
            data-lo-scope="glossary"
            className="lo-glossary-tab group/list focus-visible:shadow-none"
            onMouseDown={(event) => {
              const key = keyAt(event.target);
              if (key !== undefined) putCursor(tab.id, key);
            }}
            onFocus={(event) => {
              // A click on a term gives it focus: the list keeps it, for its keys.
              if (event.target !== event.currentTarget && isTerm(event.target)) {
                event.currentTarget.focus({ preventScroll: true });
              }
            }}
            {...menu}
          >
            <Rows tab={tab} list={listed} cursor={current} now={now} />
          </div>
        )}
      </Page>
      <StatusBar
        start={
          <>
            <PageStatus
              checkedAt={state?.checkedAt ?? null}
              now={now}
              failed={
                failed && failed.kind !== 'offline'
                  ? {
                      label: 'Glossary',
                      details: <NotChecked tab={tab} problem={failed} />,
                      container: container(),
                    }
                  : undefined
              }
            />
            <RefusedStatus />
          </>
        }
        end={
          empty ? (
            <HeldKeys />
          ) : (
            <>
              <Hints tab={tab} cursor={current} />
              <HeldKeys />
            </>
          )
        }
      />
    </div>
  );
}

/** The key of the term whose row holds `target`, if a row does. */
function keyAt(target: EventTarget | null): string | undefined {
  const row = target instanceof Element ? target.closest<HTMLElement>('[data-lo-term-row]') : null;
  return row?.getAttribute(TERM_ATTRIBUTE) ?? undefined;
}

/** Whether `target` is a row's term, which takes focus from a click. */
function isTerm(target: EventTarget): boolean {
  return target instanceof Element && target.matches('.lo-term-row__term');
}
