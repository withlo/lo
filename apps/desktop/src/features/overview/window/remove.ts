// Delete term in the window: its dialog's state, one at a time, for a term of a glossary's tab's
// repository's definitions, or one that waits for the pull request whose overview lists it; whether
// it can open on a term, or why not; and deleting, as main writes it, with what came of it:
// deleted, which closes the dialog; the term changed since it opened, which comes back as it is
// now, for "Delete term" to delete that; failed, with why; or not known, which "Check again"
// settles by reading the store, sending nothing.

import type { DialogState } from '@lo/ui';
import type { TermTarget } from '@lo/ui/commands';
import { createStore } from 'zustand/vanilla';

import { IpcError } from '../../../ipc/contract.ts';
import type { EditBase, EditOutcome, TermNow } from '../contract.ts';
import type { DraftRead, StoredTerm, WaitingTerm } from '../jobs.ts';
import { accountOf, changeable, editor, failedOf, waitingChangeable, waitsIn } from './edit.ts';
import { termsTab, type TermsTab } from './here.ts';
import { main, overviewJobs } from './main.ts';
import type { RepoName } from './terms.ts';

/** What a failure says over the buttons. */
export const DELETE_FAILED = 'Couldn’t delete the term';

/** What it says when GitHub's answer was lost, and the store couldn't be read to tell. */
export const DELETE_UNCONFIRMED = 'Delete not confirmed';

/**
 * Where deleting has got to: `ask`, before it's sent, and after the term changed; `working`, sent;
 * `failed`, with why; `unconfirmed`, GitHub's answer lost, with the commit "Check again" looks for,
 * and whether it's looking.
 */
export type DeleteStep =
  | { kind: 'ask' }
  | { kind: 'working' }
  | { kind: 'failed'; reason: string | undefined; details: string | undefined }
  | { kind: 'unconfirmed'; commit: string; details: string | undefined; checking: boolean };

/** The term as it is now, changed since the dialog opened, and its definition as it reads. */
export interface DeleteConflict {
  readonly term: TermNow;
  /** Its definition, read as the store holds it, once read. */
  readonly read: DraftRead['definition'] | undefined;
}

/** The dialog, open on a term. */
export interface DeleteOpen {
  /** Which opening of the dialog it is: what a delete answered after it closed no longer settles. */
  readonly session: number;
  /** The tab whose repository's definitions hold the term: a glossary's, or a pull request's. */
  readonly tab: string;
  readonly repository: RepoName;
  /** The account it's deleted as, the tab's. */
  readonly login: string | undefined;
  readonly key: string;
  /** The term as written. */
  readonly term: string;
  /** The pull request it waits for: none for one of the glossary's own. */
  readonly waits: number | null;
  /** Whether it's only suggested as that merges, as the glossary has the term. */
  readonly suggests: boolean;
  /** The term as the delete is from: as it opened, else as it was found changed. */
  readonly base: EditBase;
  /** The term changed since the dialog opened, as it is now, which "Delete term" deletes. */
  readonly conflict: DeleteConflict | undefined;
  readonly step: DeleteStep;
}

export const deleteStore = createStore<{ open: DeleteOpen | undefined }>()(() => ({
  open: undefined,
}));

/** What Delete term asks of main, and of the background process. */
export interface DeleteCalls {
  remove(input: {
    id: string;
    as: string;
    key: string;
    term: string;
    base: EditBase;
    waits: number | null;
  }): Promise<EditOutcome>;
  check(input: { id: string; commit: string }): Promise<EditOutcome>;
  draft(input: { term: string; definition: string; aliases: string[] }): Promise<DraftRead>;
}

let calls: DeleteCalls = {
  remove: (input) => main().deleteTerm(input),
  check: (input) => main().checkEdit(input),
  draft: (input) => overviewJobs().draft(input),
};

/** Asks `using` in place of main and the background process, until the function it returns. */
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
 * The term `target` names on its row, as Delete term deletes it from `tab`: the glossary's, in its
 * tab; in an overview, one that waits for its pull request. Or why not, as a change to a term
 * refuses. Nothing to say anywhere else.
 */
function deletable(tab: TermsTab | undefined, target: TermTarget): Deletable | string {
  if (!tab || target.row !== true) return '';
  if (tab.kind === 'glossary') {
    const found = changeable(tab, target.term);
    if (typeof found === 'string') return found;
    return { repository: found.repository, waits: null, suggests: false, held: found.stored };
  }
  return waitingChangeable(tab, target.term);
}

/** A term Delete term deletes: the glossary's own, or one that waits for pull request `waits`. */
interface Deletable {
  readonly repository: RepoName;
  readonly waits: number | null;
  readonly suggests: boolean;
  readonly held: Pick<StoredTerm | WaitingTerm, 'key' | 'term' | 'definition' | 'aliases'>;
}

/**
 * Whether Delete term can open on the term `target` names, on its row in the glossary's tab on
 * screen, or the row of one that waits in the overview, or why not, and while it's being deleted.
 */
export function deleteReady(target: TermTarget): true | string {
  const tab = termsTab();
  const found = deletable(tab, target);
  if (typeof found === 'string') return found;
  const open = openNow();
  const { held, waits } = found;
  const same = open?.tab === tab?.id && open?.key === held.key && open.waits === waits;
  return same && open.step.kind === 'working' ? 'Deleting…' : true;
}

/** Whether a term's menu lists Delete term: on its row, where it can be deleted from. */
export function deleteListed(target: TermTarget): boolean {
  const tab = termsTab();
  if (tab?.kind === 'glossary') return true;
  return tab !== undefined && target.row === true && waitsIn(tab, target.term);
}

/** Opens Delete term on the term `target` names, where it can. */
export function openDelete(target: TermTarget): void {
  const tab = termsTab();
  const found = deletable(tab, target);
  if (!tab || typeof found === 'string' || deleteReady(target) !== true) return;
  const { repository, waits, suggests, held } = found;
  sessions += 1;
  deleteStore.setState({
    open: {
      session: sessions,
      tab: tab.id,
      repository,
      login: accountOf(tab),
      key: held.key,
      term: held.term,
      waits,
      suggests,
      base: { definition: held.definition, aliases: [...held.aliases] },
      conflict: undefined,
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

/** Closes the dialog on a term of tab `tab`, whose repo is switched to another account. */
export function leaveDelete(tab: string): void {
  if (openNow()?.tab === tab) closeDelete();
}

/** "Delete term": deletes the term as the tab's account, unless it's at it already. */
export async function confirmDelete(): Promise<void> {
  const open = openNow();
  if (!open || open.step.kind === 'working') return;
  deleteStore.setState({ open: { ...open, step: { kind: 'working' } } });
  let outcome: EditOutcome;
  try {
    outcome = await calls.remove({
      id: open.tab,
      as: editor(open.login),
      key: open.key,
      term: open.term,
      base: open.base,
      waits: open.waits,
    });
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
    case 'changed': {
      const { term } = outcome;
      // Gone meanwhile: what was asked is done.
      if (!term) {
        deleteStore.setState({ open: undefined });
        return;
      }
      // Changed meanwhile: back to asking, with theirs, which "Delete term" now deletes.
      deleteStore.setState({
        open: {
          ...open,
          base: { definition: term.definition, aliases: [...term.aliases] },
          conflict: { term, read: undefined },
          step: { kind: 'ask' },
        },
      });
      void readTheirs();
      return;
    }
    case 'refused':
    case 'invalid':
    case 'unreadable':
    case 'failed': {
      const { reason, details } = failedOf(
        outcome,
        asked.login,
        asked.repository,
        asked.waits ?? undefined,
      );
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

/** Reads the term as it is now, changed since the dialog opened, as its definition draws. */
async function readTheirs(): Promise<void> {
  const term = openNow()?.conflict?.term;
  if (!term) return;
  let read: DraftRead;
  try {
    read = await calls.draft({ term: term.term, definition: term.definition, aliases: [] });
  } catch (error) {
    console.error('Lo couldn’t read the newer definition:', error);
    return;
  }
  const open = openNow();
  if (open?.conflict?.term !== term) return;
  deleteStore.setState({ open: { ...open, conflict: { term, read: read.definition } } });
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
