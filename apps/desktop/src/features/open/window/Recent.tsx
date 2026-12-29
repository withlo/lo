// Recent pull requests, the tab that stands in for an empty strip, a `Page`: the pull requests
// opened lately, across every account, newest first, with a filter; or, before any, how to open one;
// and a status bar with a hint for each of the list's keys, which runs it when clicked. A right-click
// on one, and its keys, act on that one.

import {
  Button,
  EmptyState,
  HintButton,
  HintRow,
  Key,
  Page,
  SearchField,
  StatusBar,
  Swap,
  Tooltip,
  withoutBidi,
} from '@lo/ui';
import { keyLabels, NO_TARGET, setScopeSource } from '@lo/ui/commands';
import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';

import { HeldKeys } from '../../../window/commands/held.tsx';
import { useMenuTarget } from '../../../window/commands/menus.tsx';
import { RefusedStatus } from '../../../window/commands/notices.tsx';
import { registry, setMiddle, useKeys } from '../../../window/commands/registry.ts';
import { useAccounts } from '../../accounts/window/shared.ts';
import type { RecentPull } from '../contract.ts';
import { chosenTarget, openRow, refreshRecent, setFilterField } from './actions.ts';
import { Account, StateIcon, Viewed } from './PullParts.tsx';
import { rowKey } from './pulls.ts';
import {
  acrossAccounts,
  chosenRow,
  filterRecent,
  groupRecent,
  recentStore,
  whenOpened,
} from './rows.ts';

/** The first key `id` has now, as this system shows it, if it has one. */
function keyOf(id: string): string[] | undefined {
  const [first] = registry().keysOf(id);
  return first && keyLabels(first, registry().system);
}

/** The id of a row's element, for the list's `aria-activedescendant`. */
function rowId(row: RecentPull): string {
  return `recent-${rowKey(row).replace(/[^a-z0-9-]/g, '-')}`;
}

/**
 * One pull request opened lately: its state and its title; under that its number, where it is, who
 * wrote it and, where there's more than one, the account it opens as; and at its end how many of its
 * files are viewed, and when it was opened.
 */
function Row({
  row,
  chosen,
  several,
  now,
}: {
  row: RecentPull;
  chosen: boolean;
  several: boolean;
  now: number;
}) {
  const title = withoutBidi(row.title);
  return (
    <div
      id={rowId(row)}
      role="option"
      data-key={rowKey(row)}
      aria-selected={chosen}
      onClick={() => void openRow({ kind: 'row', row: rowKey(row) })}
      // The keyboard's row is the one tinted; its ring shows only while the list has keyboard focus.
      className={`flex min-h-list-row-h cursor-default items-center gap-12 rounded-sm px-12 text-fg text-ui hover:bg-hover ${chosen ? 'bg-selected group-focus-visible/list:shadow-ring-inset' : ''}`}
    >
      <StateIcon state={row.state} />
      <span className="flex min-w-0 flex-1 flex-col">
        <Tooltip label={title} cut>
          <span className="truncate">{title}</span>
        </Tooltip>
        <span className="flex min-w-0 items-center gap-6 text-fg-muted text-small">
          <span className="lo-num flex-none">#{row.number}</span>
          <span className="min-w-cut truncate">
            {row.owner}/<span className="text-fg">{row.repo}</span>
          </span>
          {row.author !== null && (
            <>
              <span className="flex-none">·</span>
              <span className="min-w-cut truncate">{withoutBidi(row.author)}</span>
            </>
          )}
          {several && row.login !== null && (
            <span className="ms-6 flex-none">
              <Account login={row.login} />
            </span>
          )}
        </span>
      </span>
      <span className="flex flex-none items-center gap-12 text-fg-muted text-small">
        <Viewed pull={row} />
        <span className="lo-num w-list-when-w text-end">{whenOpened(row.openedAt, now)}</span>
      </span>
    </div>
  );
}

/** Before any pull request was opened: how to open one. */
function FirstRun() {
  return (
    <EmptyState
      icon="git-pull-request"
      title="No pull requests yet"
      line="Pull requests you open are listed here."
      actions={[
        { command: 'open.box', label: 'Open pull request…' },
        { command: 'open.paste', label: 'Paste link' },
      ]}
    />
  );
}

/** The status bar's hints: a button for each of the list's keys, dimmed while it can't run. */
function Hints() {
  return (
    <HintRow className="min-w-0 flex-auto items-center justify-end gap-2">
      <HintButton command="open.nextRecent">Next</HintButton>
      <HintButton command="open.previousRecent">Previous</HintButton>
      <HintButton command="open.openRecent">Open</HintButton>
      <HintButton command="open.openOnGithub">Open on GitHub</HintButton>
      <HintButton command="open.filter">Filter…</HintButton>
    </HintRow>
  );
}

/** Recent pull requests, the page of the tab of that kind. */
export function RecentTab() {
  useKeys();
  const { rows, query, chosen } = useStore(recentStore);
  const accounts = useAccounts();
  const logins = (accounts ?? []).map(({ login }) => login);
  const list = useRef<HTMLDivElement>(null);
  const filter = useRef<HTMLInputElement>(null);
  const now = Date.now();

  useEffect(() => {
    void refreshRecent();
  }, []);

  // The list is the middle of the window, so `Esc` brings focus here, as does showing it when
  // focus was nowhere in particular.
  useEffect(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.hasAttribute('data-lo-middle')) {
      list.current?.focus();
    }
    return setMiddle({
      focus: () => list.current?.focus(),
      holds: (element) => element === list.current,
      here: () => undefined,
    });
  }, []);

  useEffect(
    () => (list.current ? setScopeSource(list.current, { target: chosenTarget }) : undefined),
    [],
  );

  // A right-click on a row: its menu, the keys moving to it.
  const menu = useMenuTarget((event) => {
    const option = event.target instanceof Element ? event.target.closest('[data-key]') : null;
    const key = option instanceof HTMLElement ? option.dataset['key'] : undefined;
    if (key === undefined) return undefined;
    recentStore.setState({ chosen: key });
    return { kind: 'row', row: key };
  });

  const any = rows !== undefined && rows.length > 0;
  useEffect(() => {
    setFilterField(any ? filter.current : null);
    return () => setFilterField(null);
  }, [any]);

  const shown = filterRecent(rows ?? [], query);
  const matched = shown.length > 0;
  const current = chosenRow(shown, chosen);
  const groups = groupRecent(shown, now);
  const shows = rows === undefined ? 'reading' : !any ? 'none' : matched ? 'rows' : 'nomatch';
  const boxKeys = keyOf('open.box');
  return (
    <div
      // A click on the page anywhere but on a control goes to the list, for its keys.
      tabIndex={-1}
      onFocus={(event) => {
        if (event.target === event.currentTarget) list.current?.focus({ preventScroll: true });
      }}
      className="flex h-full min-h-0 flex-1 flex-col focus-visible:shadow-none"
    >
      <Page
        title="Recent pull requests"
        // Nothing until main has said what the accounts are.
        account={
          <span className="flex-none text-fg-muted text-small">
            {accounts && acrossAccounts(logins)}
          </span>
        }
        tools={
          // Before any pull request is listed, the empty state offers Open pull request… as its own.
          shows === 'none' ? undefined : any ? (
            <>
              <SearchField
                ref={filter}
                aria-label="Filter pull requests"
                placeholder="Filter by repo, number or title"
                keys={keyOf('open.filter')}
                value={query}
                onChange={(event) => recentStore.setState({ query: event.target.value })}
                onKeyDown={(event) => {
                  // Not as an input method takes `⏎` to finish what it's composing.
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    // As `⏎` in the list: it says so with no row highlighted.
                    registry().run('open.openRecent', NO_TARGET);
                  } else if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    list.current?.focus();
                  }
                }}
              />
              {/* While the filter matches nothing, its Clear filter is the main button. */}
              <Button
                variant={matched ? 'primary' : 'secondary'}
                onClick={() => registry().run('open.box', NO_TARGET)}
              >
                Open pull request…
                {boxKeys && (
                  <Key
                    keys={boxKeys}
                    decorative
                    className={matched ? 'text-on-accent' : undefined}
                  />
                )}
              </Button>
            </>
          ) : null
        }
        // The list is there throughout, for its focus: what it lists comes in a Swap of its own.
        shows="list"
        fills={shows === 'none' || shows === 'nomatch'}
      >
        <div
          {...menu}
          ref={list}
          // Focusable by the keyboard, as a listbox is, so focus that leaves for a dialog or a menu
          // comes back to the list itself, not to a button in it.
          tabIndex={0}
          role="listbox"
          aria-label="Recent pull requests"
          aria-activedescendant={current ? rowId(current) : undefined}
          data-lo-scope="recent"
          className="group/list flex h-full flex-col focus-visible:shadow-none"
        >
          {/* What it lists, or the empty state in its place. */}
          <Swap id={shows} className="flex flex-1 flex-col gap-12">
            {shows === 'none' ? (
              <FirstRun />
            ) : shows === 'nomatch' ? (
              <EmptyState icon="search-x" title="No matches" actions={['open.clearFilter']} />
            ) : (
              groups.map((group) => (
                <div
                  key={group.label}
                  role="group"
                  aria-label={group.label}
                  className="flex flex-col"
                >
                  <div className="px-12 pb-4 text-small-medium text-fg-muted" aria-hidden="true">
                    {group.label}
                  </div>
                  {group.rows.map((row) => (
                    <Row
                      key={rowKey(row)}
                      row={row}
                      chosen={row === current}
                      several={logins.length > 1}
                      now={now}
                    />
                  ))}
                </div>
              ))
            )}
          </Swap>
        </div>
      </Page>
      <StatusBar
        start={<RefusedStatus />}
        end={
          <>
            {any && <Hints />}
            <HeldKeys />
          </>
        }
      />
    </div>
  );
}
