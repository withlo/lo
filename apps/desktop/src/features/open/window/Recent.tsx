// Recent pull requests, the tab that stands in for an empty strip: the pull requests opened lately,
// across every account, newest first, with a filter; or, before any, how to open one. A right-click
// on one, and its keys, act on that one.

import { Button, EmptyState, Input, Key, Swap, withoutBidi } from '@lo/ui';
import { keyLabels, NO_TARGET, setScopeSource } from '@lo/ui/commands';
import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';

import { useMenuTarget } from '../../../window/commands/menus.tsx';
import { registry, setMiddle, useKeys } from '../../../window/commands/registry.ts';
import { useAccounts } from '../../accounts/window/shared.ts';
import type { RecentPull } from '../contract.ts';
import { chosenTarget, openRow, refreshRecent, setFilterField } from './actions.ts';
import { StateIcon, Viewed } from './PullParts.tsx';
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

/** A key cap for `id`'s first key, if it has one. */
function KeyFor({ id, className }: { id: string; className?: string }) {
  const keys = keyOf(id);
  return keys ? <Key keys={keys} decorative className={className} /> : null;
}

/** The id of a row's element, for the list's `aria-activedescendant`. */
function rowId(row: RecentPull): string {
  return `recent-${rowKey(row).replace(/[^a-z0-9-]/g, '-')}`;
}

/** One pull request opened lately, with the account it opens as where there's more than one. */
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
  return (
    <div
      id={rowId(row)}
      role="option"
      data-key={rowKey(row)}
      aria-selected={chosen}
      onClick={() => void openRow({ kind: 'row', row: rowKey(row) })}
      data-accounts={several || undefined}
      className={`list-columns min-h-list-row-h cursor-default rounded-sm px-12 text-fg text-ui hover:bg-hover ${chosen ? 'bg-current-strong' : ''}`}
    >
      <StateIcon state={row.state} />
      <span className="truncate text-fg-muted code-small">
        {row.owner}/<span className="text-fg">{row.repo}</span>{' '}
        <span className="tabular-nums">#{row.number}</span>
      </span>
      <span className="truncate">{withoutBidi(row.title)}</span>
      <span className="truncate text-fg-muted text-small">{withoutBidi(row.author ?? '')}</span>
      {several && <span className="truncate text-fg-muted text-small">{row.login}</span>}
      <span className="text-right text-fg-muted text-small">
        <Viewed pull={row} />
      </span>
      <span className="text-right text-fg-muted tabular-nums text-small">
        {whenOpened(row.openedAt, now)}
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

/** Recent pull requests, the page of the tab of that kind. */
export function RecentTab() {
  useKeys();
  const { rows, query, chosen } = useStore(recentStore);
  const logins = (useAccounts() ?? []).map(({ login }) => login);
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
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-bg-chrome">
      <header className="flex h-header-h flex-none items-center gap-12 px-16">
        <h1 className="m-0 text-title">Recent pull requests</h1>
        <span className="text-fg-muted text-small">{acrossAccounts(logins)}</span>
        <span className="flex-1" />
        {any && (
          <>
            <div className="w-tab-w">
              <Input
                ref={filter}
                type="search"
                aria-label="Filter pull requests"
                placeholder="Filter by repo, number or title"
                value={query}
                onChange={(event) => recentStore.setState({ query: event.target.value })}
                onKeyDown={(event) => {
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
            </div>
            <KeyFor id="open.filter" />
            {/* Before any pull request is listed, the empty state offers this as its own, and
                while the filter matches nothing, its Clear filter is the main button. */}
            <Button
              variant={matched ? 'primary' : 'secondary'}
              onClick={() => registry().run('open.box', NO_TARGET)}
            >
              Open pull request…
              <KeyFor id="open.box" className={matched ? 'text-on-accent' : undefined} />
            </Button>
          </>
        )}
      </header>
      <main className="relative min-h-0 flex-1 overflow-auto sheet">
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
          className="flex h-full flex-col px-16 pt-12 pb-32 focus-visible:shadow-none"
        >
          {/* What it lists, or the empty state in its place, which comes in one Swap. */}
          <Swap
            id={
              rows === undefined
                ? 'reading'
                : !any
                  ? 'none'
                  : shown.length === 0
                    ? 'nomatch'
                    : 'rows'
            }
            className="flex flex-1 flex-col"
          >
            {rows === undefined ? null : !any ? (
              <FirstRun />
            ) : shown.length === 0 ? (
              <EmptyState icon="search-x" title="No matches" actions={['open.clearFilter']} />
            ) : (
              groups.map((group) => (
                <div
                  key={group.label}
                  role="group"
                  aria-label={group.label}
                  className="flex flex-col"
                >
                  <div
                    className="px-12 pt-16 pb-6 text-small-medium text-fg-muted"
                    aria-hidden="true"
                  >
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
      </main>
    </div>
  );
}
