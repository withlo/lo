// Lock term and Unlock term, and Accept suggestion and Dismiss suggestion, in the window: each runs
// at once, main writing it as an edit is, and is at work, its control saying its verb ("Locking…"),
// until the definitions the tab shows hold it. What failed says so under the term's row where the
// row is on screen, else in a toast, with "Try again", or "Check again" where GitHub's answer was
// lost, which reads the definitions and sends nothing.

import type { TermTarget } from '@lo/ui/commands';
import { TERM_ATTRIBUTE } from '@lo/ui/overview';
import { createStore } from 'zustand/vanilla';

import { IpcError } from '../../../ipc/contract.ts';
import { notify } from '../../../window/commands/notices.tsx';
import { explain } from '../../../window/explain.ts';
import { activeTab, pullOf, type PullTab } from '../../tab/window/shared.ts';
import type { EditOutcome, TermChange } from '../contract.ts';
import type { StoredTerm } from '../jobs.ts';
import { editRefusal, refusedReason } from './edit.ts';
import { main } from './main.ts';
import { storeReason } from './says.ts';
import { failureOf, storedTerm, terms } from './terms.ts';
import { setWorking, workingOn, workKey } from './working.ts';

type Kind = TermChange['kind'];

/** What each change's control says while it's at work. */
export const CHANGE_VERB: Readonly<Record<Kind, string>> = {
  lock: 'Locking…',
  unlock: 'Unlocking…',
  accept: 'Accepting…',
  dismiss: 'Dismissing…',
};

/** What a failure says first. */
export const CHANGE_FAILED: Readonly<Record<Kind, string>> = {
  lock: 'Couldn’t lock the term',
  unlock: 'Couldn’t unlock the term',
  accept: 'Couldn’t accept the suggestion',
  dismiss: 'Couldn’t dismiss the suggestion',
};

/** What it says when GitHub's answer was lost, and the definitions couldn't be read to tell. */
export const CHANGE_UNCONFIRMED: Readonly<Record<Kind, string>> = {
  lock: 'Lock not confirmed',
  unlock: 'Unlock not confirmed',
  accept: 'Accept not confirmed',
  dismiss: 'Dismiss not confirmed',
};

/** Why it failed, where a term or a suggestion went meanwhile. */
export const TERM_DELETED = 'This term was deleted elsewhere.';
export const SUGGESTION_GONE = 'This suggestion was accepted or dismissed elsewhere.';

/**
 * A change that failed, under its term's row: what failed, why, and the one thing to do, if there's
 * one: none where the term or the suggestion went meanwhile, which trying again can't change.
 */
export interface ChangeFailure {
  readonly title: string;
  readonly reason: string | undefined;
  readonly details: string | undefined;
  readonly action:
    { readonly label: 'Try again' | 'Check again'; readonly run: () => void } | undefined;
}

/** The failures shown under rows, by the tab and the term's key (`workKey`). */
export const changeFailures = createStore<{ at: ReadonlyMap<string, ChangeFailure> }>()(() => ({
  at: new Map(),
}));

/** What the changes ask of main. */
export interface ChangeCalls {
  change(input: {
    id: string;
    key: string;
    term: string;
    change: TermChange;
  }): Promise<EditOutcome>;
  check(input: { id: string; commit: string }): Promise<EditOutcome>;
}

let calls: ChangeCalls = {
  change: (input) => main().changeTerm(input),
  check: (input) => main().checkEdit(input),
};

/** Asks `using` in place of main, until the function it returns. */
export function changeWith(using: ChangeCalls): () => void {
  const before = calls;
  calls = using;
  return () => {
    calls = before;
  };
}

/** How long a change waits for the definitions to show it before it's no longer at work, at most. */
const SHOW_WAIT = 10_000;

/** The pull request's tab on screen, and the term `target` names in its definitions, if they hold it. */
function termOf(target: TermTarget): { tab: PullTab; stored: StoredTerm } | undefined {
  const tab = activeTab();
  if (tab?.kind !== 'pull') return undefined;
  const known = terms.get(tab.id);
  const stored = known.kind === 'read' ? storedTerm(known.terms, target.term) : undefined;
  return stored && { tab, stored };
}

/** Whether Lock term, or Unlock term, can run on `target`, or why not, as Edit term says. */
export function lockReady(target: TermTarget): true | string {
  const tab = activeTab();
  return tab?.kind === 'pull' ? editRefusal(tab, target.term) : '';
}

/** Whether the term `target` names is locked: its menu says "Unlock term". */
export function isLocked(target: TermTarget): boolean {
  return termOf(target)?.stored.locked !== undefined;
}

/**
 * The suggestion of `stored` that `target` names, by the pull request it's from, or with none
 * named, its oldest, which `a` and `x` take.
 */
function suggestionOf(
  stored: StoredTerm,
  target: TermTarget,
): StoredTerm['suggestions'][number] | undefined {
  const { suggestion } = target;
  return suggestion === undefined
    ? stored.suggestions.at(-1)
    : stored.suggestions.find((each) => each.from === suggestion);
}

/**
 * Whether Accept suggestion, or Dismiss suggestion, can run on `target`, a term's row, or why not,
 * as Edit term says: on a row with a suggestion, its own or its oldest. Nothing to say elsewhere.
 */
export function suggestionReady(target: TermTarget): true | string {
  if (target.row !== true) return '';
  const tab = activeTab();
  if (tab?.kind !== 'pull') return '';
  const refused = editRefusal(tab, target.term);
  if (refused !== true) return refused;
  const found = termOf(target);
  return found && suggestionOf(found.stored, target) ? true : '';
}

/** Runs `kind` on the term `target` names: a lock, an unlock, or on its suggestion. */
export function runChange(target: TermTarget, kind: Kind): void {
  const found = termOf(target);
  if (!found) return;
  const { tab, stored } = found;
  let change: TermChange;
  if (kind === 'lock' || kind === 'unlock') {
    change = { kind };
  } else {
    const offered = suggestionOf(stored, target);
    if (!offered) return;
    change = { kind, suggestion: { from: offered.from, at: offered.at } };
  }
  void send(tab.id, stored.key, stored.term, change);
}

/** Sends `change` to term `key`, written `term`, of tab `tab`'s definitions, and takes what came. */
async function send(tab: string, key: string, term: string, change: TermChange): Promise<void> {
  if (workingOn(tab, key)) return;
  setFailure(tab, key, undefined);
  setWorking(tab, key, {
    kind: change.kind,
    verb: CHANGE_VERB[change.kind],
    from: 'suggestion' in change ? change.suggestion.from : undefined,
  });
  let outcome: EditOutcome;
  try {
    outcome = await calls.change({ id: tab, key, term, change });
  } catch (error) {
    console.error(`Lo couldn’t ${change.kind} the term:`, error);
    outcome = {
      kind: 'failed',
      cause: { kind: 'unknown' },
      details: error instanceof IpcError ? error.message : String(error),
    };
  }
  settle(tab, key, term, change, outcome);
}

/** "Check again": whether the definitions hold `commit`, the change's, sending nothing. */
async function check(tab: string, key: string, term: string, change: TermChange, commit: string) {
  setFailure(tab, key, undefined);
  setWorking(tab, key, { kind: change.kind, verb: CHANGE_VERB[change.kind] });
  let outcome: EditOutcome;
  try {
    outcome = await calls.check({ id: tab, commit });
  } catch (error) {
    console.error('Lo couldn’t check the change was made:', error);
    outcome = { kind: 'unconfirmed', commit, details: String(error) };
  }
  settle(tab, key, term, change, outcome);
}

/** Takes what `change` came to: at work until the definitions show it, or what failed. */
function settle(
  tab: string,
  key: string,
  term: string,
  change: TermChange,
  outcome: EditOutcome,
): void {
  const again = () => void send(tab, key, term, change);
  const failed = (reason: string | undefined, details: string | null | undefined, retry = true) => {
    setWorking(tab, key, undefined);
    show(tab, key, {
      title: CHANGE_FAILED[change.kind],
      reason,
      details: details ?? undefined,
      action: retry ? { label: 'Try again', run: again } : undefined,
    });
  };
  switch (outcome.kind) {
    case 'saved':
      untilShown(tab, key, change);
      return;
    case 'changed':
      failed(outcome.term === null ? TERM_DELETED : SUGGESTION_GONE, null, false);
      return;
    case 'refused': {
      const known = terms.get(tab);
      const where =
        known.kind === 'reading'
          ? 'the repo'
          : `${known.repository.owner}/${known.repository.name}`;
      const acting = pullOf(tab)?.acting;
      const login = acting?.kind === 'account' ? acting.login : undefined;
      failed(refusedReason(outcome.why, login, where), outcome.details);
      return;
    }
    case 'invalid':
      failed(outcome.message, null);
      return;
    case 'unreadable': {
      const { why } = outcome;
      const failure =
        why.kind === 'store'
          ? failureOf(why.problem)
          : why.kind === 'notStore'
            ? { kind: 'notStore' as const, why: why.why }
            : { kind: 'tooLarge' as const };
      const said = failure.kind === 'problem' ? undefined : storeReason(failure);
      failed(said?.cause || undefined, said?.details);
      return;
    }
    case 'failed':
      failed(explain(outcome.cause), outcome.details);
      return;
    case 'unconfirmed':
      setWorking(tab, key, undefined);
      show(tab, key, {
        title: CHANGE_UNCONFIRMED[change.kind],
        reason: 'GitHub didn’t respond.',
        details: outcome.details ?? undefined,
        action: {
          label: 'Check again',
          run: () => void check(tab, key, term, change, outcome.commit),
        },
      });
      return;
    default:
      outcome satisfies never;
      failed(undefined, null);
  }
}

/** Whether the definitions tab `tab` shows hold `change` to term `key`. */
function shows(tab: string, key: string, change: TermChange): boolean {
  const known = terms.get(tab);
  if (known.kind !== 'read') return false;
  const stored = known.terms.terms.get(key);
  if (!stored) return true;
  switch (change.kind) {
    case 'lock':
      return stored.locked !== undefined;
    case 'unlock':
      return stored.locked === undefined;
    case 'accept':
    case 'dismiss':
      return !stored.suggestions.some(
        (each) => each.from === change.suggestion.from && each.at === change.suggestion.at,
      );
    default:
      change satisfies never;
      return true;
  }
}

/** Keeps `change` at work on term `key` until tab `tab`'s definitions show it, or a while. */
function untilShown(tab: string, key: string, change: TermChange): void {
  const done = () => setWorking(tab, key, undefined);
  if (shows(tab, key, change)) {
    done();
    return;
  }
  const stop = terms.subscribe(() => {
    if (!shows(tab, key, change)) return;
    stop();
    clearTimeout(timer);
    done();
  });
  const timer = setTimeout(() => {
    stop();
    done();
  }, SHOW_WAIT);
}

/** The failure under term `key`'s row in tab `tab`, if one's shown there. */
export function changeFailure(tab: string, key: string): ChangeFailure | undefined {
  return changeFailures.getState().at.get(workKey(tab, key));
}

function setFailure(tab: string, key: string, failure: ChangeFailure | undefined): void {
  const at = new Map(changeFailures.getState().at);
  if (failure) at.set(workKey(tab, key), failure);
  else if (!at.delete(workKey(tab, key))) return;
  changeFailures.setState({ at });
}

/** Says `failure` under term `key`'s row, where it's on screen in tab `tab`, else in a toast. */
function show(tab: string, key: string, failure: ChangeFailure): void {
  if (activeTab()?.id === tab && rowOnScreen(key)) {
    setFailure(tab, key, failure);
    return;
  }
  const { action } = failure;
  notify(failure.title, failure.reason ?? '', {
    details: failure.details,
    action: action && { label: action.label, onClick: action.run },
  });
}

/** Whether the row of term `key` in the overview's Glossary section is on screen now. */
function rowOnScreen(key: string): boolean {
  if (typeof document === 'undefined') return false;
  const row = document.querySelector(`[data-lo-term-row][${TERM_ATTRIBUTE}="${CSS.escape(key)}"]`);
  const scroller = row?.closest('.lo-ov');
  if (!row || !scroller) return false;
  const [box, view] = [row.getBoundingClientRect(), scroller.getBoundingClientRect()];
  return box.height > 0 && box.bottom > view.top && box.top < view.bottom;
}
