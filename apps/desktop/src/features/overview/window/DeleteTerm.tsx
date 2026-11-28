// Delete term, in the tab feature's `tab.dialogs` slot: "Delete bucket?", what deleting it does,
// and "Delete term" (`⏎`), which says "Deleting…" while main writes it, when nothing leaves it;
// deleted, the dialog closes and focus goes back to the glossary's list. A failure says why, with
// "Try again"; an answer lost, "Check again", which only looks.

import { Dialog, Ticks, type DialogAction, type ProblemProps } from '@lo/ui';
import { ariaShortcut, keyLabels, parseKeys, systemStrokes } from '@lo/ui/commands';
import type { ReactNode } from 'react';
import { useStore } from 'zustand';

import { registry } from '../../../window/commands/registry.ts';
import { withoutBidi } from '../../tab/window/shared.ts';
import {
  checkDelete,
  closeDelete,
  confirmDelete,
  DELETE_FAILED,
  DELETE_UNCONFIRMED,
  deleteStateOf,
  deleteStore,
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

/** The dialog, open while the store says. */
export function DeleteTermDialog(): ReactNode {
  const open = useStore(deleteStore, (state) => state.open);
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
      open={open !== undefined}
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
      testId="delete-term"
    >
      <p className="m-0 text-fg text-ui">
        {term} and its history leave the glossary. An overview that defines it shows its own
        definition.
      </p>
    </Dialog>
  );
}
