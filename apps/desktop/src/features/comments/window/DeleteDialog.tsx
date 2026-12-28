// The dialog that asks before your comment is deleted, in the tab feature's `tab.dialogs` slot: the
// comment's first line, whether it leaves your pending review, and whether its thread goes with
// it. Delete comment deletes it, and it's gone from its card at once; Cancel leaves it.

import { Dialog } from '@lo/ui';
import { useSyncExternalStore, type ReactNode } from 'react';

import { cancelDelete, confirmDelete, deleteAsking, subscribeAsking } from './acts.ts';

/** How much of the comment's first line the question shows. */
const FIRST_LINE = 120;

/** The comment's first line with any text, as the question shows it: a long one cut short. */
export function firstLine(body: string): string {
  const line = body
    .split('\n')
    .map((each) => each.trim())
    .find((each) => each !== '');
  if (line === undefined) return '';
  return line.length > FIRST_LINE ? `${line.slice(0, FIRST_LINE - 1)}…` : line;
}

/** What deleting it does beyond the comment, as the dialog says it. */
export function deleteNotes(asking: { pending: boolean; onlyComment: boolean }): string[] {
  const notes: string[] = [];
  if (asking.pending) notes.push('It leaves your pending review.');
  if (asking.onlyComment) notes.push('The thread is deleted with it.');
  return notes;
}

/** The dialog, open while a comment's delete is asked for. */
export function DeleteDialog(): ReactNode {
  const asking = useSyncExternalStore(subscribeAsking, deleteAsking);
  return (
    <Dialog
      open={asking !== undefined}
      onOpenChange={(next) => {
        if (!next) cancelDelete();
      }}
      title="Delete comment?"
      description={asking && firstLine(asking.body)}
      action={{ label: 'Delete comment', tone: 'danger', onRun: () => void confirmDelete() }}
      container={document.getElementById('root')}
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
