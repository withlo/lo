// The dialog that asks before your comment is deleted, in the tab feature's `tab.dialogs` slot: the
// comment's first line, which it is where it's asked for on its thread's row in a list, whether it
// leaves your pending review, and whether its thread goes with it. Delete comment deletes it, and
// it's gone from its card at once; Cancel leaves it.

import { Dialog } from '@lo/ui';
import { useRef, useSyncExternalStore, type ReactNode } from 'react';

import { focusMiddle } from '../../../window/commands/registry.ts';
import {
  cancelDelete,
  confirmDelete,
  deleteAsking,
  type DeleteAsking,
  subscribeAsking,
} from './acts.ts';

/** How much of the comment's first line the question shows. */
const FIRST_LINE = 120;

/**
 * The comment's first line with any text, as the question shows it: a long one cut short, and one
 * it quotes only where it has no other.
 */
export function firstLine(body: string): string {
  const lines = body
    .split('\n')
    .map((each) => each.trim())
    .filter((each) => each !== '');
  const line = lines.find((each) => !each.startsWith('>')) ?? lines[0];
  if (line === undefined) return '';
  return line.length > FIRST_LINE ? `${line.slice(0, FIRST_LINE - 1)}…` : line;
}

/** Which comment goes, where that's to be said, and what goes with it, as the dialog says it. */
export function deleteNotes(asking: {
  pending: boolean;
  onlyComment: boolean;
  which?: string | undefined;
}): string[] {
  const notes = asking.which === undefined ? [] : [asking.which];
  if (asking.pending) notes.push('It leaves your pending review.');
  if (asking.onlyComment) notes.push('The thread is deleted with it.');
  return notes;
}

/** The dialog, open while a comment's delete is asked for. */
export function DeleteDialog(): ReactNode {
  const asking = useSyncExternalStore(subscribeAsking, deleteAsking);
  // What Delete was pressed on. It goes once the dialog has closed, in the same frame, and focus is
  // back where it was: a card that goes with focus in it hands it on, to its line in the code.
  const pressed = useRef<DeleteAsking | undefined>(undefined);
  return (
    <Dialog
      open={asking !== undefined}
      onOpenChange={(next) => {
        if (!next) cancelDelete();
      }}
      title="Delete comment?"
      description={asking && firstLine(asking.body)}
      action={{
        label: 'Delete comment',
        tone: 'danger',
        onRun: () => {
          pressed.current = asking;
          cancelDelete();
        },
      }}
      onClosed={() => {
        const asked = pressed.current;
        pressed.current = undefined;
        if (asked) void confirmDelete(asked);
      }}
      container={document.getElementById('root')}
      // Where nothing had it, as after a click on nothing.
      landing={() => [{ focus: focusMiddle }]}
      testId="delete-comment"
    >
      {asking &&
        deleteNotes(asking).map((note) => (
          <p key={note} className="m-0 text-fg-muted">
            {note}
          </p>
        ))}
    </Dialog>
  );
}
