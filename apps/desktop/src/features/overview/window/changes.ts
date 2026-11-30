// Accept suggestion and Dismiss suggestion in the window: each runs at once, main writing it as an
// edit is, with what the reader saw it change, and is at work, its control saying its verb
// ("Accepting…"), until the definitions the tab shows hold it.
// What failed says so in the term's row, under its definition, where any of the row is on screen,
// but for the Ignored group's, and the row brings it into view; else in a toast; with "Try again", or
// "Check again" where GitHub's answer was lost, which reads the definitions and sends nothing: each
// in the tab it was asked in, whichever is on screen. A definition changed since Accept's reader saw
// it is a conflict there, as Edit term's is. A failure in a row goes once it no longer applies to the
// term as the definitions hold it: once the suggestion is gone.

import { sameDefinition } from '@lo/artifact';
import { sameLogin } from '@lo/github';
import type { TermTarget } from '@lo/ui/commands';
import { IGNORED_ATTRIBUTE, TERM_ATTRIBUTE } from '@lo/ui/overview';
import { createStore } from 'zustand/vanilla';

import { IpcError } from '../../../ipc/contract.ts';
import { notify } from '../../../window/commands/notices.tsx';
import { activeTab } from '../../tab/window/shared.ts';
import type { EditOutcome, SuggestionName, TermChange, TermNow } from '../contract.ts';
import type { StoredTerm } from '../jobs.ts';
import { accountOf, changeRefusal, editor, failedOf } from './edit.ts';
import { termsTab, type TermsTab } from './here.ts';
import { main } from './main.ts';
import { storedTerm, terms, type RepoName } from './terms.ts';
import { setWorking, workingOn, workKey, type Working } from './working.ts';

type Kind = TermChange['kind'];

/** What each change's control says while it's at work. */
export const CHANGE_VERB: Readonly<Record<Kind, string>> = {
  accept: 'Accepting…',
  dismiss: 'Dismissing…',
};

/** What a failure says first. */
export const CHANGE_FAILED: Readonly<Record<Kind, string>> = {
  accept: 'Couldn’t accept the suggestion',
  dismiss: 'Couldn’t dismiss the suggestion',
};

/** What it says when GitHub's answer was lost, and the definitions couldn't be read to tell. */
export const CHANGE_UNCONFIRMED: Readonly<Record<Kind, string>> = {
  accept: 'Accept not confirmed',
  dismiss: 'Dismiss not confirmed',
};

/** Why it failed, where the term isn't as the reader saw it. */
export const TERM_DELETED = 'This term was deleted elsewhere.';
export const SUGGESTION_GONE = 'This suggestion was accepted or dismissed elsewhere.';
export const DEFINITION_EDITED = 'Its definition was edited elsewhere.';

/**
 * A change that failed, in its term's row: what failed, why, and the one thing to do; and, for
 * Accept over a definition edited since, theirs (`conflict`), which its action accepts over.
 * `applies` says whether it still does, to the term as the definitions hold it.
 */
export interface ChangeFailure {
  readonly title: string;
  readonly reason: string | undefined;
  readonly details: string | undefined;
  readonly action: { readonly label: string; readonly run: () => void };
  readonly conflict?: TermNow | undefined;
  readonly applies: (stored: StoredTerm | undefined) => boolean;
}

/** The failures shown in rows, by the tab and the term's key (`workKey`). */
export const changeFailures = createStore<{ at: ReadonlyMap<string, ChangeFailure> }>()(() => ({
  at: new Map(),
}));

/** What the changes ask of main. */
export interface ChangeCalls {
  change(input: {
    id: string;
    as: string;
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

/**
 * The term a change is to, as it's asked: its tab's id, its key, the term as written, and the
 * account it's asked as, of the repository whose definitions hold it.
 */
interface Asked {
  readonly tab: string;
  readonly key: string;
  readonly term: string;
  readonly login: string | undefined;
  readonly repository: RepoName;
}

/** A term as `tab`'s definitions hold it, and as a change to it is asked of there. */
interface Found {
  readonly stored: StoredTerm;
  readonly asked: Asked;
}

/**
 * The term `name` names in the definitions of `tab`, a pull request's or a glossary's, as asked of
 * there, if they hold it.
 */
function termIn(tab: TermsTab, name: string): Found | undefined {
  const known = terms.get(tab.id);
  if (known.kind !== 'read') return undefined;
  const stored = storedTerm(known.terms, name);
  if (!stored) return undefined;
  const { key, term } = stored;
  const asked = { tab: tab.id, key, term, login: accountOf(tab), repository: known.repository };
  return { stored, asked };
}

/** The term `target` names in the definitions of the tab on screen, if they hold it. */
function termOf(target: TermTarget): Found | undefined {
  const tab = termsTab();
  return tab && termIn(tab, target.term);
}

/**
 * The suggestion of `stored` that `target` names, by the pull request it's from and when, or with
 * none named, its oldest, which `a` and `x` take.
 */
function suggestionOf(
  stored: StoredTerm,
  target: TermTarget,
): StoredTerm['suggestions'][number] | undefined {
  const { suggestion } = target;
  return suggestion === undefined
    ? stored.suggestions.at(-1)
    : stored.suggestions.find((each) => sameSuggestion(each, suggestion));
}

/**
 * Whether Accept suggestion, or Dismiss suggestion, can run on `target`, a term's row, or why not,
 * as it's refused: on a row with a suggestion, its own or its oldest. Nothing to say elsewhere.
 */
export function suggestionReady(target: TermTarget): true | string {
  if (target.row !== true) return '';
  const tab = termsTab();
  if (!tab) return '';
  const refused = changeRefusal(tab, target.term);
  if (refused !== true) return refused;
  const found = termOf(target);
  return found && suggestionOf(found.stored, target) ? true : '';
}

/**
 * Accepts or dismisses the suggestion `target` names of its term, with the term as the reader sees
 * it.
 */
export function runChange(target: TermTarget, kind: Kind): void {
  const found = termOf(target);
  const offered = found && suggestionOf(found.stored, target);
  if (!offered) return;
  const { stored, asked } = found;
  const suggestion = nameOf(offered);
  void send(
    asked,
    kind === 'accept' ? { kind, suggestion, base: stored.definition } : { kind, suggestion },
  );
}

/** A suggestion's name: the pull request that offered it, and when. */
function nameOf({ from, at }: { from: number; at: string }): SuggestionName {
  return { from, at };
}

/** Whether `a` and `b` name the same suggestion. */
export function sameSuggestion(a: SuggestionName, b: SuggestionName): boolean {
  return a.from === b.from && a.at === b.at;
}

/** `change` as it's at work. */
function workOf({ kind, suggestion }: TermChange): Working {
  return { kind, verb: CHANGE_VERB[kind], suggestion };
}

/**
 * Takes away what failed in the rows of tab `tab`, whose repo is switched to another account: it was
 * the account's it had.
 */
export function leaveChanges(tab: string): void {
  const { at } = changeFailures.getState();
  const left = new Map([...at].filter(([where]) => where.split('\n')[0] !== tab));
  if (left.size !== at.size) changeFailures.setState({ at: left });
}

/** Sends `change` to the term `asked` names, and takes what came. */
async function send(asked: Asked, change: TermChange): Promise<void> {
  const { tab, key, term, login } = asked;
  if (workingOn(tab, key)) return;
  setFailure(tab, key, undefined);
  setWorking(tab, key, workOf(change));
  let outcome: EditOutcome;
  try {
    outcome = await calls.change({ id: tab, as: editor(login), key, term, change });
  } catch (error) {
    console.error(`Lo couldn’t ${change.kind} the term:`, error);
    outcome = {
      kind: 'failed',
      cause: { kind: 'unknown' },
      details: error instanceof IpcError ? error.message : String(error),
    };
  }
  settle(asked, change, outcome);
}

/** "Check again": whether the definitions hold `commit`, the change's, sending nothing. */
async function check(asked: Asked, change: TermChange, commit: string): Promise<void> {
  const { tab, key } = asked;
  if (workingOn(tab, key)) return;
  setFailure(tab, key, undefined);
  setWorking(tab, key, workOf(change));
  let outcome: EditOutcome;
  try {
    outcome = await calls.check({ id: tab, commit });
  } catch (error) {
    console.error('Lo couldn’t check the change was made:', error);
    outcome = { kind: 'unconfirmed', commit, details: String(error) };
  }
  settle(asked, change, outcome);
}

/** Takes what `change` came to: at work until the definitions show it, or what failed. */
function settle(asked: Asked, change: TermChange, outcome: EditOutcome): void {
  const { tab, key } = asked;
  const applies = (stored: StoredTerm | undefined) => !holds(stored, change);
  const failed = (reason: string | undefined, details: string | undefined) => {
    setWorking(tab, key, undefined);
    show(asked, {
      title: CHANGE_FAILED[change.kind],
      reason,
      details,
      action: { label: 'Try again', run: () => void send(asked, change) },
      applies,
    });
  };
  switch (outcome.kind) {
    case 'saved':
      untilShown(tab, key, change);
      return;
    case 'changed':
      setWorking(tab, key, undefined);
      stale(asked, change, outcome.term);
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
      setWorking(tab, key, undefined);
      show(asked, {
        title: CHANGE_UNCONFIRMED[change.kind],
        reason: 'GitHub didn’t respond.',
        details: outcome.details ?? undefined,
        action: {
          label: 'Check again',
          run: () => void check(asked, change, outcome.commit),
        },
        applies,
      });
      return;
    default:
      outcome satisfies never;
      failed(undefined, undefined);
  }
}

/**
 * Says the term isn't as the reader saw it, as main found it (`now`, null where it was deleted).
 * Accept over a definition edited since is a conflict, in the row, whose action accepts over
 * theirs, unless the suggestion is gone too. A term or a suggestion gone, which nothing brings
 * back, is said in a toast.
 */
function stale(asked: Asked, change: TermChange, now: TermNow | null): void {
  const title = CHANGE_FAILED[change.kind];
  // The suggestion gone since wins: there's nothing left to accept over theirs.
  const offered =
    change.kind !== 'accept' ||
    (now?.suggestions ?? []).some((each) => sameSuggestion(each, change.suggestion));
  if (
    now !== null &&
    change.kind === 'accept' &&
    offered &&
    !sameDefinition(now.definition, change.base)
  ) {
    const { suggestion, base } = change;
    show(asked, {
      title,
      reason: DEFINITION_EDITED,
      details: undefined,
      action: {
        label: 'Accept suggestion',
        run: () => void send(asked, { ...change, base: now.definition }),
      },
      conflict: now,
      // Theirs, or the reader's while the definitions shown are read again.
      applies: (stored) =>
        stored !== undefined &&
        offers(stored, suggestion) &&
        (sameDefinition(stored.definition, now.definition) ||
          sameDefinition(stored.definition, base)),
    });
    return;
  }
  notify(title, now === null ? TERM_DELETED : SUGGESTION_GONE);
}

/** Whether `stored` offers the suggestion `named`. */
function offers(stored: StoredTerm, named: SuggestionName): boolean {
  return stored.suggestions.some((each) => sameSuggestion(each, named));
}

/**
 * Whether the term as the definitions hold it, `stored` (undefined where they don't), holds
 * `change`, or nothing is left for it to do.
 */
function holds(stored: StoredTerm | undefined, change: TermChange): boolean {
  return !stored || !offers(stored, change.suggestion);
}

/** The term `key` as tab `tab`'s definitions hold it, or undefined; null while they're read. */
function heldNow(tab: string, key: string): StoredTerm | undefined | null {
  const known = terms.get(tab);
  if (known.kind === 'reading') return null;
  return known.kind === 'read' ? known.terms.terms.get(key) : undefined;
}

/** Whether the definitions tab `tab` shows hold `change` to term `key`. */
function shows(tab: string, key: string, change: TermChange): boolean {
  const stored = heldNow(tab, key);
  return stored !== null && holds(stored, change);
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

/** The failure in term `key`'s row in tab `tab`, if one's shown there. */
export function changeFailure(tab: string, key: string): ChangeFailure | undefined {
  return changeFailures.getState().at.get(workKey(tab, key));
}

function setFailure(tab: string, key: string, failure: ChangeFailure | undefined): void {
  const at = new Map(changeFailures.getState().at);
  if (failure) at.set(workKey(tab, key), failure);
  else if (!at.delete(workKey(tab, key))) return;
  changeFailures.setState({ at });
  if (failure) followFailures();
}

/** Takes away the failure in term `key`'s row in tab `tab`, as a conflict's Cancel does. */
export function dropFailure(tab: string, key: string): void {
  setFailure(tab, key, undefined);
}

let following = false;

/**
 * Takes away each failure in a row once it no longer applies to its term as the definitions
 * hold it, as they're read again: none while they're being read.
 */
function followFailures(): void {
  if (following) return;
  following = true;
  terms.subscribe(() => {
    const { at } = changeFailures.getState();
    const left = new Map(at);
    for (const [where, failure] of at) {
      const [tab = '', key = ''] = where.split('\n');
      const stored = heldNow(tab, key);
      if (stored !== null && !failure.applies(stored)) left.delete(where);
    }
    if (left.size !== at.size) changeFailures.setState({ at: left });
  });
}

/**
 * Says `failure` of the change `asked` in its term's row, where that's on screen in the tab it was
 * asked in, which acts as the account it was asked as still; else in a toast.
 */
function show({ tab, key, login }: Asked, failure: ChangeFailure): void {
  const shown = activeTab();
  const there =
    shown?.id === tab &&
    (shown.kind === 'pull' || shown.kind === 'glossary') &&
    sameLogin(accountOf(shown) ?? '', login ?? '');
  if (there && rowOnScreen(key)) {
    setFailure(tab, key, failure);
    return;
  }
  // A conflict's toast says why alone: theirs is shown with the term.
  const { action } = failure;
  notify(failure.title, failure.reason ?? '', {
    details: failure.details,
    action: failure.conflict ? undefined : { label: action.label, onClick: action.run },
  });
}

/**
 * Whether any of the row of term `key` is on screen now, in the overview's Glossary section or in
 * the glossary's tab: not in the Ignored group, whose rows say nothing of what failed. A long row
 * brings what it says into view.
 */
function rowOnScreen(key: string): boolean {
  if (typeof document === 'undefined') return false;
  const rows = document.querySelectorAll(
    `[data-lo-term-row][${TERM_ATTRIBUTE}="${CSS.escape(key)}"]`,
  );
  return [...rows].some((row) => {
    const scroller = row.closest('.lo-ov, [data-lo-page-body]');
    if (!scroller || row.closest(`[${IGNORED_ATTRIBUTE}]`)) return false;
    const [box, view] = [row.getBoundingClientRect(), scroller.getBoundingClientRect()];
    return box.height > 0 && box.bottom > view.top && box.top < view.bottom;
  });
}
