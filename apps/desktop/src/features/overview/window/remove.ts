// Delete term in the window: its dialog's state, one at a time, for a term of a glossary's tab's
// repository's definitions; whether it can open on a term, or why not; and deleting, as main writes
// it, with what came of it: deleted, which closes the dialog; failed, with why; or not known,
// which "Check again" settles by reading the store, sending nothing.

import type { DialogState } from '@lo/ui';
import type { TermTarget } from '@lo/ui/commands';
import { createStore } from 'zustand/vanilla';

import { IpcError } from '../../../ipc/contract.ts';
import type { EditOutcome } from '../contract.ts';
import { accountOf, changeable, failedOf } from './edit.ts';
import { termsTab } from './here.ts';
import { main } from './main.ts';
import type { RepoName } from './terms.ts';

/** What a failure says over the buttons. */
export const DELETE_FAILED = 'Couldn’t delete the term';

/** What it says when GitHub's answer was lost, and the store couldn't be read to tell. */
export const DELETE_UNCONFIRMED = 'Delete not confirmed';

/**
 * Where deleting has got to: `ask`, before it's sent; `working`, sent; `failed`, with why;
 * `unconfirmed`, GitHub's answer lost, with the commit "Check again" looks for, and whether it's
 * looking.
 */
export type DeleteStep =
  | { kind: 'ask' }
  | { kind: 'working' }
  | { kind: 'failed'; reason: string | undefined; details: string | undefined }
  | { kind: 'unconfirmed'; commit: string; details: string | undefined; checking: boolean };

/** The dialog, open on a term. */
export interface DeleteOpen {
  /** Which opening of the dialog it is: what a delete answered after it closed no longer settles. */
  readonly session: number;
  /** The glossary's tab whose repository's definitions hold the term. */
  readonly tab: string;
  readonly repository: RepoName;
  /** The account it's deleted as, the tab's. */
  readonly login: string | undefined;
  readonly key: string;
  /** The term as written. */
  readonly term: string;
  readonly step: DeleteStep;
}

export const deleteStore = createStore<{ open: DeleteOpen | undefined }>()(() => ({
  open: undefined,
}));

/** What Delete term asks of main. */
export interface DeleteCalls {
  remove(input: { id: string; key: string; term: string }): Promise<EditOutcome>;
  check(input: { id: string; commit: string }): Promise<EditOutcome>;
}

let calls: DeleteCalls = {
  remove: (input) => main().deleteTerm(input),
  check: (input) => main().checkEdit(input),
};

/** Asks `using` in place of main, until the function it returns. */
export function deleteWith(using: DeleteCalls): () => void {
  const before = calls;
  calls = using;
  return () => {
    calls = before;
  };
}

/** How many times the dialog has opened, which names each opening. */
let sessions = 0;

function openNow(): DeleteOpen | undefined {
  return deleteStore.getState().open;
}

/**
 * Whether Delete term can open on the term `target` names, on its row in the glossary's tab on
 * screen, or why not, as a change to a term refuses, and while it's being deleted. Nothing to say
 * anywhere else: it's the tab's alone.
 */
export function deleteReady(target: TermTarget): true | string {
  const tab = termsTab();
  if (tab?.kind !== 'glossary' || target.row !== true) return '';
  const found = changeable(tab, target.term);
  if (typeof found === 'string') return found;
  const open = openNow();
  if (open?.tab === tab.id && open.key === found.stored.key && open.step.kind === 'working') {
    return 'Deleting…';
  }
  return true;
}

/** Whether a term's menu lists Delete term: in the glossary's tab only. */
export function deleteListed(): boolean {
  return termsTab()?.kind === 'glossary';
}

/** Opens Delete term on the term `target` names, where it can. */
export function openDelete(target: TermTarget): void {
  const tab = termsTab();
  if (tab?.kind !== 'glossary' || deleteReady(target) !== true) return;
  const found = changeable(tab, target.term);
  if (typeof found === 'string') return;
  sessions += 1;
  deleteStore.setState({
    open: {
      session: sessions,
      tab: tab.id,
      repository: found.repository,
      login: accountOf(tab),
      key: found.stored.key,
      term: found.stored.term,
      step: { kind: 'ask' },
    },
  });
}

/** Closes the dialog, unless it's deleting, which can't be left. */
export function closeDelete(): void {
  const open = openNow();
  if (!open || open.step.kind === 'working') return;
  deleteStore.setState({ open: undefined });
}

/** "Delete term": deletes the term as the tab's account, unless it's at it already. */
export async function confirmDelete(): Promise<void> {
  const open = openNow();
  if (!open || open.step.kind === 'working') return;
  deleteStore.setState({ open: { ...open, step: { kind: 'working' } } });
  let outcome: EditOutcome;
  try {
    outcome = await calls.remove({ id: open.tab, key: open.key, term: open.term });
  } catch (error) {
    console.error('Lo couldn’t delete the term:', error);
    outcome = {
      kind: 'failed',
      cause: { kind: 'unknown' },
      details: error instanceof IpcError ? error.message : String(error),
    };
  }
  settle(open, outcome);
}

/** "Check again": whether the store no longer holds the term, sending nothing. */
export async function checkDelete(): Promise<void> {
  const open = openNow();
  if (open?.step.kind !== 'unconfirmed' || open.step.checking) return;
  const { commit } = open.step;
  deleteStore.setState({ open: { ...open, step: { ...open.step, checking: true } } });
  let outcome: EditOutcome;
  try {
    outcome = await calls.check({ id: open.tab, commit });
  } catch (error) {
    console.error('Lo couldn’t check the term was deleted:', error);
    outcome = { kind: 'unconfirmed', commit, details: String(error) };
  }
  settle(open, outcome);
}

/** Takes what deleting `asked` came to, if the dialog is still open as it was asked. */
function settle(asked: DeleteOpen, outcome: EditOutcome): void {
  const open = openNow();
  if (open?.session !== asked.session) return;
  const failed = (reason: string | undefined, details: string | undefined) =>
    deleteStore.setState({ open: { ...open, step: { kind: 'failed', reason, details } } });
  switch (outcome.kind) {
    case 'saved':
      deleteStore.setState({ open: undefined });
      return;
    case 'changed':
      // A delete asks nothing of the term as it was: it's gone whatever it says now.
      failed(undefined, undefined);
      return;
    case 'refused':
    case 'invalid':
    case 'unreadable':
    case 'failed': {
      const { reason, details } = failedOf(outcome, asked.login, asked.repository);
      failed(reason, details);
      return;
    }
    case 'unconfirmed':
      deleteStore.setState({
        open: {
          ...open,
          step: {
            kind: 'unconfirmed',
            commit: outcome.commit,
            details: outcome.details ?? undefined,
            checking: false,
          },
        },
      });
      return;
    default:
      outcome satisfies never;
      failed(undefined, undefined);
  }
}

/** The dialog's state, as its foot shows it. */
export function deleteStateOf(step: DeleteStep): DialogState {
  switch (step.kind) {
    case 'ask':
      return 'ask';
    case 'working':
      return 'working';
    case 'failed':
    case 'unconfirmed':
      return 'failed';
    default:
      step satisfies never;
      return 'ask';
  }
}

/** Forgets the dialog, as for tests. */
export function forgetDelete(): void {
  deleteStore.setState({ open: undefined });
}
