// Delete term, in the tab feature's `tab.dialogs` slot: "Delete bucket?", what deleting it does, for
// one of the glossary's or one that waits for a pull request, and "Delete term" (`⏎`), which says
// "Deleting…" while main writes it, when nothing leaves it, and which a held or repeated key never
// presses; deleted, the dialog closes and focus goes back to the glossary's list, or to a row beside where the overview's row was. A term changed
// since it opened comes back over the words, who changed it and theirs as it reads, which "Delete
// term" then deletes. A failure says why, with "Try again"; an answer lost, "Check again", which
// only looks.

import { Callout, Dialog, Ticks, type DialogAction, type ProblemProps } from '@lo/ui';
import { ariaShortcut, keyLabels, parseKeys, systemStrokes } from '@lo/ui/commands';
import { DefinitionPreview } from '@lo/ui/overview';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useStore } from 'zustand';

import { registry } from '../../../window/commands/registry.ts';
import { withoutBidi } from '../../tab/window/shared.ts';
import { Changed } from './EditTerm.tsx';
import { drawnIn } from './follow.ts';
import { useNow } from './hooks.ts';
import { fromRow } from './ignoring.ts';
import {
  checkDelete,
  closeDelete,
  confirmDelete,
  DELETE_FAILED,
  DELETE_UNCONFIRMED,
  deleteStateOf,
  deleteStore,
  type DeleteConflict,
  type DeleteOpen,
} from './remove.ts';

/** A key written in Lo's notation as this system shows it. */
function labels(keys: string): string[] {
  const { system } = registry();
  return keyLabels(systemStrokes(parseKeys(keys), system), system);
}

/** A key written in Lo's notation as `aria-keyshortcuts` says it, for a screen reader. */
function shortcut(keys: string): string | undefined {
  return ariaShortcut(systemStrokes(parseKeys(keys), registry().system));
}

/** What the failure over the buttons says. */
function problemOf(open: DeleteOpen): Omit<ProblemProps, 'layout' | 'action'> | undefined {
  const { step } = open;
  if (step.kind === 'failed') {
    return {
      title: DELETE_FAILED,
      reason: step.reason === undefined ? undefined : <Ticks text={step.reason} />,
      details: step.details,
    };
  }
  if (step.kind === 'unconfirmed') {
    return { title: DELETE_UNCONFIRMED, reason: 'GitHub didn’t respond.', details: step.details };
  }
  return undefined;
}

/** The term changed since the dialog opened: who by and when, then theirs as it reads. */
function Conflict({ conflict, now }: { conflict: DeleteConflict; now: number }) {
  const { term, read } = conflict;
  return (
    <Callout tone="warning" role="status">
      <Changed term={term} now={now} />
      <div className="mt-4">
        {read?.ok ? (
          <DefinitionPreview blocks={read.blocks} />
        ) : (
          <p className="lo-selectable m-0 text-fg">{term.definition}</p>
        )}
      </div>
    </Callout>
  );
}

/** The row of the term `key` in the overview `tab` shows, if it's drawn there. */
function rowIn(tab: string, key: string): HTMLElement | undefined {
  const rows = drawnIn(tab)?.scroller()?.querySelectorAll<HTMLElement>('[data-lo-term-row]');
  return [...(rows ?? [])].find((row) => row.dataset['loTerm'] === key);
}

/** The dialog, open while the store says. */
export function DeleteTermDialog(): ReactNode {
  const open = useStore(deleteStore, (state) => state.open);
  // Where focus goes where the overview's row it opened on has gone, as it does once it's deleted:
  // known as it opens, while the row is there.
  const landing = useRef<ReturnType<typeof fromRow>>(undefined);
  const [tab, key] = [open?.tab, open?.key];
  useLayoutEffect(() => {
    if (tab === undefined || key === undefined) return;
    const row = rowIn(tab, key);
    landing.current = row && fromRow(row, key);
  }, [tab, key]);
  const isOpen = open !== undefined;
  // A held `⏎`, or the key that opened it, repeats: only a key's first press acts while it's open.
  useEffect(() => {
    if (!isOpen) return undefined;
    const held = (event: globalThis.KeyboardEvent) => {
      if (!event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('keydown', held, true);
    return () => document.removeEventListener('keydown', held, true);
  }, [isOpen]);
  const now = useNow(open?.conflict !== undefined, 30_000);
  const unconfirmed = open?.step.kind === 'unconfirmed';
  const action: DialogAction | undefined = open && {
    label: 'Delete term',
    working: 'Deleting…',
    tone: 'danger',
    onRun: () => void (unconfirmed ? checkDelete() : confirmDelete()),
    keys: labels('enter'),
    shortcut: shortcut('enter'),
    again: unconfirmed ? 'Check again' : undefined,
    unconfirmed,
    busy: open.step.kind === 'unconfirmed' && open.step.checking,
    widest: 'Check again',
  };
  const term = open ? withoutBidi(open.term) : '';
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        if (!next) closeDelete();
      }}
      title={`Delete ${term}?`}
      size="sm"
      state={open && deleteStateOf(open.step)}
      action={action}
      problem={open && problemOf(open)}
      leaveKeys={labels('esc')}
      container={document.getElementById('root')}
      landing={() => landing.current?.() ?? []}
      testId="delete-term"
    >
      {open?.conflict && <Conflict conflict={open.conflict} now={now} />}
      <p className="m-0 text-fg text-ui">
        {open && open.waits !== null ? (
          `It won’t ${open.suggests ? 'be suggested' : 'join the glossary'} when #${open.waits} merges.`
        ) : (
          <>
            {term} and its history leave the glossary. An overview that defines it shows its own
            definition.
          </>
        )}
      </p>
    </Dialog>
  );
}
