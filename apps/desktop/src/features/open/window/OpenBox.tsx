// The open box (`⌘L`): the pull requests Lo knows, the one named or linked to in the field, and
// those GitHub's search finds for what's typed; or why one can't be opened, and what `⏎` does about
// it.

import { EmptyState, Icon, Palette, PaletteHint, Problem, Skeleton, Spinner, Ticks } from '@lo/ui';
import { keyLabels, parseKeys, systemStrokes } from '@lo/ui/commands';
import type { ReactNode } from 'react';
import { useStore } from 'zustand';

import { registry, useKeys } from '../../../window/commands/registry.ts';
import { explain } from '../../../window/explain.ts';
import { useAccounts } from '../../accounts/window/shared.ts';
import { useLayersIn } from '../../stacks/window/shared.ts';
import { useActiveTab } from '../../tab/window/shared.ts';
import type { Preview } from '../contract.ts';
import {
  boxClosed,
  boxStore,
  clipboardNow,
  closeBox,
  currentPreview,
  highlight,
  openListed,
  rowAction,
  searching,
  submit,
  takeWay,
  typedNow,
  typeText,
  type BoxState,
} from './box.ts';
import { groupsOf, type Row } from './listing.ts';
import { LinkNote } from './Note.tsx';
import { StateIcon, Viewed } from './PullParts.tsx';
import { layerPulls, rowKey } from './pulls.ts';
import { recentStore } from './rows.ts';
import type { Typed } from './typed.ts';
import { blockedWords, notPullLine, SEARCH_FAILED, wayLabel, webWords } from './words.ts';

/** A key written in Lo's notation, as this system shows it. */
function labels(keys: string): string[] {
  const { system } = registry();
  return keyLabels(systemStrokes(parseKeys(keys), system), system);
}

/** An account, as the box draws one beside its name. */
const PERSON = <Icon name="user-round" size={14} className="text-fg-muted" />;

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
 * What the box says under the input, for what's in it, if anything: with rows under it, only what
 * went wrong opening one.
 */
function messageFor(
  state: BoxState,
  typed: Typed,
  preview: Preview | undefined,
  listed: boolean,
): ReactNode {
  const { opening, error } = state;
  // A pull request's tab is there at once; the browser may take a moment.
  if (opening && preview?.kind === 'web') return <Waiting>Opening link…</Waiting>;
  if (error !== undefined) {
    return (
      <Failed
        title={error.title}
        reason={error.reason === undefined ? undefined : <Ticks text={error.reason} />}
        details={error.details}
        again={error.retry === true}
      />
    );
  }
  if (listed) return undefined;
  if (typed.kind === 'words') {
    if (searching(typed, state)) return <Waiting>Searching GitHub…</Waiting>;
    const failed = state.searched?.words === typed.words ? state.searched.failed : null;
    if (failed === null) return undefined;
    return (
      <Failed title={SEARCH_FAILED} reason={explain(failed.cause)} details={failed.details} again />
    );
  }
  if (!('link' in typed)) return undefined;
  if (preview === undefined) return <Waiting>Checking link…</Waiting>;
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
      const { title, reason, way } = blockedWords(preview.why, preview);
      return (
        <div className="min-w-0 flex-1">
          <Problem
            title={title}
            reason={reason}
            details={preview.details}
            action={
              way === undefined
                ? undefined
                : {
                    label: wayLabel(way),
                    onClick: fromField(() => takeWay(way, typed.link)),
                    keys: labels('enter'),
                  }
            }
          />
        </div>
      );
    }
    default:
      preview satisfies never;
      return undefined;
  }
}

/** Something that failed, under the input, with Try again where `⏎` tries it `again`. */
function Failed({
  title,
  reason,
  details,
  again,
}: {
  title: string;
  reason: ReactNode;
  details: string | undefined;
  again: boolean;
}) {
  return (
    <div className="min-w-0 flex-1">
      <Problem
        title={title}
        reason={reason}
        details={details}
        action={
          again
            ? { label: 'Try again', onClick: fromField(submit), keys: labels('enter') }
            : undefined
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

/** A row of the box, which names the account it opens with where there's more than one, `several`. */
function RowView({ row, several }: { row: Row; several: boolean }) {
  const { pull } = row;
  const name = (
    <span className="whitespace-nowrap">
      {pull.repo} <span className="text-fg-muted tabular-nums">#{pull.number}</span>
    </span>
  );
  if (row.kind === 'as') {
    return (
      <>
        {PERSON}
        <span className="whitespace-nowrap">Open as {row.login}</span>
        <span className="min-w-0 truncate text-fg-muted text-small">
          {name} {pull.title ?? ''}
        </span>
      </>
    );
  }
  const { reading, note } = row;
  return (
    <>
      <StateIcon state={pull.state} />
      {name}
      {pull.title === null && reading ? (
        <Skeleton className="w-tab-w" />
      ) : (
        <span className="min-w-0 truncate">{pull.title ?? ''}</span>
      )}
      <span className="ms-auto flex flex-none items-center gap-12 text-fg-muted text-small">
        {pull.author !== null && <span>{pull.author}</span>}
        <Viewed pull={pull} />
        {note === 'readOnly' && 'Read only'}
        {several && pull.login !== undefined && <Account login={pull.login} />}
        {note === 'clipboard' && 'From clipboard'}
      </span>
    </>
  );
}

/** What the foot says of the rows, when there's something to say: a wait, what failed, or a note. */
function footNote(state: BoxState, typed: Typed, preview: Preview | undefined): ReactNode {
  if (typed.kind === 'words') {
    if (searching(typed, state)) return <Waiting>Searching GitHub…</Waiting>;
    const failed = state.searched?.words === typed.words && state.searched.failed !== null;
    return failed ? <span role="status">{SEARCH_FAILED}</span> : undefined;
  }
  // Over the pull requests a number matches otherwise.
  if (preview?.kind === 'blocked') {
    return <span role="status">{blockedWords(preview.why, preview).title}</span>;
  }
  if (preview?.kind !== 'pull' || preview.as.kind !== 'ask') return undefined;
  return preview.as.remember === 'owner'
    ? `Remembered for every ${preview.owner} repo`
    : `Remembered for ${preview.owner}/${preview.repo}`;
}

/** The open box, over the window while it's open. */
export function OpenBox() {
  const state = useStore(boxStore);
  const lately = useStore(recentStore, ({ rows }) => rows);
  const tab = useActiveTab();
  const layers = useLayersIn(tab?.id ?? '');
  const several = (useAccounts()?.length ?? 0) > 1;
  useKeys();
  const typed = typedNow(state);
  const preview = currentPreview(state);
  const copied = clipboardNow(state);
  const listed = groupsOf({
    typed,
    preview,
    clipboard: copied && {
      typed: copied,
      preview: 'link' in copied ? state.looked.get(copied.link) : undefined,
    },
    lately: state.ready ? lately : undefined,
    layers: layerPulls(tab, layers),
    found: state.found,
    searched: state.searched,
    onScreen: tab?.kind === 'pull' ? rowKey(tab) : undefined,
  });
  // With a link to look up again, `⏎` does that.
  const groups = state.error?.retry === true ? [] : listed;
  const rows = groups.flatMap(({ items }) => items);
  const message = messageFor(state, typed, preview, rows.length > 0);
  // The rows say what `⏎` does on them; a message's own button says it everywhere else.
  const on = rows.find(({ id }) => id === state.highlighted) ?? rows[0];
  const note = rows.length > 0 ? footNote(state, typed, preview) : undefined;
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
      renderItem={(row) => <RowView row={row} several={several} />}
      message={message}
      empty={
        typed.kind === 'words' && message === undefined ? (
          <EmptyState fit="row" icon="search-x" title={`No pull requests match “${typed.words}”`} />
        ) : null
      }
      foot={
        on === undefined ? undefined : (
          <>
            {note !== undefined && <span className="min-w-0">{note}</span>}
            <span className="flex-1" />
            <PaletteHint keys={labels('enter')}>{rowAction(on)}</PaletteHint>
          </>
        )
      }
      container={document.getElementById('root')}
    />
  );
}
