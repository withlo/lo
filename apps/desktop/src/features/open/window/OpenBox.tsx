// The open box (`⌘L`): the pull requests Lo knows, the one named or linked to in the field, with what
// to do about it where it can't be opened, and those GitHub's search finds for what's typed; and under
// them, why one can't be opened, or the search failed.

import {
  EmptyState,
  Icon,
  Palette,
  PaletteHint,
  Problem,
  Skeleton,
  Spinner,
  Ticks,
  withoutBidi,
  type IconName,
} from '@lo/ui';
import { keyLabels, parseKeys, systemStrokes } from '@lo/ui/commands';
import type { ReactNode } from 'react';
import { useStore } from 'zustand';

import { registry, useKeys } from '../../../window/commands/registry.ts';
import { explain } from '../../../window/explain.ts';
import { useAccounts } from '../../accounts/window/shared.ts';
import type { Blocked, Preview } from '../contract.ts';
import {
  boxClosed,
  boxStore,
  closeBox,
  currentPreview,
  highlight,
  namesShared,
  openListed,
  rowAction,
  searching,
  searchNow,
  submit,
  tryAgain,
  typeText,
  type BoxState,
} from './box.ts';
import type { Row } from './listing.ts';
import { LinkNote } from './Note.tsx';
import { StateIcon, Viewed } from './PullParts.tsx';
import {
  blockedLine,
  blockedWords,
  notPullLine,
  SEARCH_FAILED,
  wayLabel,
  webWords,
  type BlockedWay,
} from './words.ts';

/** A key written in Lo's notation, as this system shows it. */
function labels(keys: string): string[] {
  const { system } = registry();
  return keyLabels(systemStrokes(parseKeys(keys), system), system);
}

/** An account, as the box draws one beside its name. */
const PERSON = <Icon name="user-round" size={14} className="text-fg-muted" />;

/** The icon of each way on from a pull request that can't be opened. */
const WAYS: Readonly<Record<BlockedWay['kind'], IconName>> = {
  link: 'arrow-up-right',
  openAnyway: 'git-pull-request',
  signIn: 'user-round',
  addAccount: 'user-round',
  retry: 'refresh-cw',
};

/** A wait under the input: a turning ring and what's being done. */
function Waiting({ children }: { children: string }) {
  return (
    <span role="status" className="flex items-center gap-8 text-fg-muted">
      <Spinner />
      {children}
    </span>
  );
}

/**
 * Runs `action` from a button under the field, and gives the field focus back: the button goes
 * with what it acted on, and the box stays open while it's done, or the link is looked up again.
 */
function fromField(action: () => void): () => void {
  return () => {
    const field = document.activeElement
      ?.closest('[data-lo-scope="palette"]')
      ?.querySelector<HTMLInputElement>('input');
    action();
    field?.focus();
  };
}

/**
 * What the box says under its rows, or under the input with none, for what's in it, if anything:
 * what went wrong, a wait that has no row, and what a link that isn't a pull request's is. `on` is
 * the row the keys are on, which `⏎` acts on where there is one.
 */
function messageFor(state: BoxState, on: Row | undefined): ReactNode {
  const { typed, opening, error } = state;
  const preview = currentPreview(state);
  // A pull request's tab is there at once; the browser may take a moment.
  if (opening && preview && inBrowser(preview)) return <Waiting>Opening link…</Waiting>;
  if (error !== undefined) {
    return (
      <Failed
        title={error.title}
        reason={error.reason === undefined ? undefined : <Ticks text={error.reason} />}
        details={error.details}
        again={error.retry === true ? { onEnter: on === undefined } : undefined}
      />
    );
  }
  if (typed.kind === 'words') {
    // With rows, the foot says it.
    if (searching(state)) return on ? undefined : <Waiting>Searching GitHub…</Waiting>;
    const search = searchNow(state);
    if (search === undefined || search === 'asked' || search.failed === null) return undefined;
    const { cause, details } = search.failed;
    return (
      <Failed
        title={SEARCH_FAILED}
        reason={explain(cause)}
        details={details}
        again={{ onEnter: on === undefined || on.kind === 'search' }}
      />
    );
  }
  if (!('link' in typed)) return undefined;
  if (preview === undefined) return on ? undefined : <Waiting>Checking link…</Waiting>;
  switch (preview.kind) {
    case 'empty':
    case 'pull':
      return undefined;
    case 'invalid':
      return <LinkNote title="Not a pull request link" reason={notPullLine(preview.why)} />;
    case 'web': {
      const words = webWords(preview);
      return (
        <LinkNote
          title={words.title}
          reason={words.reason}
          action={{ label: words.action, onClick: fromField(submit), keys: labels('enter') }}
        />
      );
    }
    case 'blocked': {
      // Its row says all there is to say of one that doesn't exist, or of an issue.
      if (saysAll(preview.why)) return undefined;
      const { title, reason } = blockedWords(preview.why, preview);
      return (
        <div className="min-w-0 flex-1">
          <Problem title={title} reason={reason} details={preview.details} />
        </div>
      );
    }
    default:
      preview satisfies never;
      return undefined;
  }
}

/** Whether what the box has in it opens in the browser: a link that isn't a pull request's, or an issue. */
function inBrowser(preview: Preview): boolean {
  return preview.kind === 'web' || (preview.kind === 'blocked' && preview.why.kind === 'issue');
}

/** Whether the row of a pull request the box can't open, for `why`, says all there is to say of it. */
function saysAll(why: Blocked): boolean {
  return why.kind === 'missing' || why.kind === 'issue';
}

/**
 * Something that failed, under the rows, with Try again where it can be tried `again`, which `⏎` does
 * too where it says so.
 */
function Failed({
  title,
  reason,
  details,
  again,
}: {
  title: string;
  reason: ReactNode;
  details: string | undefined;
  again: { readonly onEnter: boolean } | undefined;
}) {
  return (
    <div className="min-w-0 flex-1">
      <Problem
        title={title}
        reason={reason}
        details={details}
        action={
          again && {
            label: 'Try again',
            onClick: fromField(tryAgain),
            keys: again.onEnter ? labels('enter') : undefined,
          }
        }
      />
    </div>
  );
}

/** An account beside its icon, as a fact at a row's end. */
function Account({ login }: { login: string }) {
  return (
    <span className="flex items-center gap-4">
      {PERSON}
      {login}
    </span>
  );
}

/**
 * A row of the box, which names the account it opens as where there's more than one, `several`, and
 * the owner of its repository where another's has the same name, one of `shared`.
 */
function RowView({
  row,
  several,
  shared,
}: {
  row: Row;
  several: boolean;
  shared: ReadonlySet<string>;
}) {
  if (row.kind === 'search') {
    return (
      <>
        <Icon name="search" size={14} className="text-fg-muted" />
        <span className="min-w-0 truncate">Search GitHub for “{row.words}”</span>
      </>
    );
  }
  if (row.kind === 'way') {
    return (
      <>
        <Icon name={WAYS[row.way.kind]} size={14} className="text-fg-muted" />
        <span className="min-w-0 truncate">{wayLabel(row.way)}</span>
      </>
    );
  }
  const { pull } = row;
  const repo = shared.has(pull.repo.toLowerCase()) ? `${pull.owner}/${pull.repo}` : pull.repo;
  const title = withoutBidi(pull.title ?? '');
  const name = (
    <span className="whitespace-nowrap">
      {repo} <span className="text-fg-muted tabular-nums">#{pull.number}</span>
    </span>
  );
  if (row.kind === 'as') {
    return (
      <>
        {PERSON}
        <span className="whitespace-nowrap">Open as {row.login}</span>
        <span className="min-w-0 truncate text-fg-muted text-small">
          {name} {title}
        </span>
      </>
    );
  }
  const { reading, note, blocked } = row;
  if (note === 'unasked') {
    return (
      <>
        <StateIcon state={pull.state} />
        <span className="whitespace-nowrap">Open #{pull.number}</span>
        <span className="min-w-0 truncate text-fg-muted text-small">{repo}</span>
      </>
    );
  }
  return (
    <>
      <StateIcon state={pull.state} />
      {/* What says a repository has no such number, or that it's an issue's, names both. */}
      {!(blocked && saysAll(blocked.why)) && name}
      {blocked ? (
        <span className="min-w-0 truncate text-fg-muted">
          {blockedLine(blocked.why, repo, pull.number)}
        </span>
      ) : pull.title === null && reading ? (
        <Skeleton className="w-tab-w" />
      ) : (
        <span className="min-w-0 truncate">{title}</span>
      )}
      <span className="ms-auto flex flex-none items-center gap-12 text-fg-muted text-small">
        {pull.author !== null && <span>{withoutBidi(pull.author)}</span>}
        <Viewed pull={pull} />
        {note === 'readOnly' && 'Read only'}
        {several && pull.login && <Account login={pull.login} />}
        {note === 'clipboard' && 'From clipboard'}
      </span>
    </>
  );
}

/**
 * What the foot says of the rows, with the keys on `on`, when there's something to say: a wait, that
 * a search the reader asked for found nothing, or how long the account chosen counts for.
 */
function footNote(state: BoxState, rows: readonly Row[], on: Row): ReactNode {
  if (searching(state)) return <Waiting>Searching GitHub…</Waiting>;
  const search = searchNow(state);
  if (search !== undefined && search !== 'asked' && rows.some(({ kind }) => kind === 'search')) {
    const none = search.failed === null && search.keys.size === 0;
    return none ? <span role="status">Nothing found on GitHub</span> : undefined;
  }
  if (on.kind !== 'as') return undefined;
  const { owner, repo } = on.pull;
  return on.remember === 'owner'
    ? `Remembered for every ${owner} repo`
    : `Remembered for ${owner}/${repo}`;
}

/** The open box, over the window while it's open. */
export function OpenBox() {
  const state = useStore(boxStore);
  const several = (useAccounts()?.length ?? 0) > 1;
  useKeys();
  const { typed, groups } = state;
  const rows = groups.flatMap(({ items }) => items);
  // The rows say what `⏎` does on them; a message's own button says it everywhere else.
  const on = rows.find(({ id }) => id === state.highlighted) ?? rows[0];
  const message = messageFor(state, on);
  const note = on && footNote(state, rows, on);
  const action = on && rowAction(on);
  const shared = namesShared(state);
  return (
    <Palette<Row>
      open={state.open}
      onOpenChange={(next) => {
        if (!next) closeBox();
      }}
      onClosed={boxClosed}
      label="Open pull request"
      placeholder="Search by title, repo or number, or paste a link"
      icon="git-pull-request"
      query={state.text}
      onQueryChange={typeText}
      groups={groups}
      itemId={(row) => row.id}
      onRun={openListed}
      onHighlight={(row) => highlight(row?.id)}
      onSubmit={submit}
      renderItem={(row) => <RowView row={row} several={several} shared={shared} />}
      message={message}
      empty={
        typed.kind === 'words' && message === undefined ? (
          <EmptyState fit="row" icon="search-x" title={`No pull requests match “${typed.words}”`} />
        ) : null
      }
      foot={
        note === undefined && action === undefined ? undefined : (
          <>
            {note !== undefined && <span className="min-w-0">{note}</span>}
            <span className="flex-1" />
            {action !== undefined && <PaletteHint keys={labels('enter')}>{action}</PaletteHint>}
          </>
        )
      }
      container={document.getElementById('root')}
    />
  );
}
