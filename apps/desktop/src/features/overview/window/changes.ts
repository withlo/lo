// Lock term and Unlock term, and Accept suggestion and Dismiss suggestion, in the window: each runs
// at once, main writing it as an edit is, with what the reader saw it change, and is at work, its
// control saying its verb ("Locking…"), until the definitions the tab shows hold it. Unlock term on
// a term with suggestions asks first, since they're dismissed with the lock ("Unlock term…").
// What failed says so in the term's row, under its definition, where any of the row is on screen,
// but for the Ignored group's, and the row brings it into view; else in a toast; with "Try again", or
// "Check again" where GitHub's answer was lost, which reads the definitions and sends nothing: each
// in the tab it was asked in, whichever is on screen. A definition changed since Accept's reader saw
// it is a conflict there, as Edit term's is. A failure in a row goes once it no longer applies to the
// term as the definitions hold it: once the term is locked, or unlocked, as it failed to be, or the
// suggestion is gone.

import { sameDefinition } from '@lo/artifact';
import { sameLogin } from '@lo/github';
import type { TermTarget } from '@lo/ui/commands';
import { IGNORED_ATTRIBUTE, TERM_ATTRIBUTE } from '@lo/ui/overview';
import { createStore } from 'zustand/vanilla';

import { IpcError } from '../../../ipc/contract.ts';
import { notify } from '../../../window/commands/notices.tsx';
import { activeTab, tabHolding } from '../../tab/window/shared.ts';
import type { EditOutcome, TermChange, TermNow } from '../contract.ts';
import type { StoredTerm } from '../jobs.ts';
import { accountOf, editor, editRefusal, failedOf } from './edit.ts';
import { termsTab, type TermsTab } from './here.ts';
import { main } from './main.ts';
import { storedTerm, terms, type RepoName } from './terms.ts';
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

/** Why it failed, where the term isn't as the reader saw it. */
export const TERM_DELETED = 'This term was deleted elsewhere.';
export const SUGGESTION_GONE = 'This suggestion was accepted or dismissed elsewhere.';
export const DEFINITION_EDITED = 'Its definition was edited elsewhere.';
export const NEW_SUGGESTIONS = 'It has new suggestions.';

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

/** Whether Lock term, or Unlock term, can run on `target`, or why not, as Edit term says. */
export function lockReady(target: TermTarget): true | string {
  const tab = termsTab();
  return tab ? editRefusal(tab, target.term) : '';
}

/** Whether the term `target` names is locked: its menu has Unlock term, not Lock term. */
export function isLocked(target: TermTarget): boolean {
  return termOf(target)?.stored.locked !== undefined;
}

/** What Unlock term says on the term `target` names: "Unlock term…" where it asks first. */
export function unlockLabel(target: TermTarget): string | undefined {
  return (termOf(target)?.stored.suggestions.length ?? 0) > 0 ? 'Unlock term…' : undefined;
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
  const tab = termsTab();
  if (!tab) return '';
  const refused = editRefusal(tab, target.term);
  if (refused !== true) return refused;
  const found = termOf(target);
  return found && suggestionOf(found.stored, target) ? true : '';
}

/**
 * Runs `kind` on the term `target` names, with the term as the reader sees it: a lock; an unlock,
 * which asks first where it would dismiss suggestions; or accepting or dismissing its suggestion.
 */
export function runChange(target: TermTarget, kind: Kind): void {
  const found = termOf(target);
  if (found) changeFound(found, target, kind);
}

/**
 * Unlock term… again, from what failed of an unlock: on the term `asked` names, in the tab it was
 * asked in, whichever tab is on screen; nothing once that tab has closed, or no longer holds it.
 */
function unlockAgain(asked: Asked): void {
  const tab = tabHolding(asked.tab);
  if (tab?.id !== asked.tab || (tab.kind !== 'pull' && tab.kind !== 'glossary')) return;
  const found = termIn(tab, asked.key);
  if (found) changeFound(found, { kind: 'term', term: asked.key }, 'unlock');
}

/** Runs `kind` on the term `found`, of which `target` names the suggestion, as `runChange` does. */
function changeFound({ stored, asked }: Found, target: TermTarget, kind: Kind): void {
  let change: TermChange;
  switch (kind) {
    case 'lock':
      change = { kind };
      break;
    case 'unlock': {
      const dismissing = stored.suggestions.map(nameOf);
      if (dismissing.length > 0) {
        unlockAsking.setState({ asking: { ...asked, dismissing } });
        return;
      }
      change = { kind, dismissing };
      break;
    }
    case 'accept':
    case 'dismiss': {
      const offered = suggestionOf(stored, target);
      if (!offered) return;
      change =
        kind === 'accept'
          ? { kind, suggestion: nameOf(offered), base: stored.definition }
          : { kind, suggestion: nameOf(offered) };
      break;
    }
    default:
      kind satisfies never;
      return;
  }
  void send(asked, change);
}

/** A suggestion's name: the pull request that offered it, and when. */
function nameOf({ from, at }: { from: number; at: string }): SuggestionName {
  return { from, at };
}

/** A suggestion, by the pull request that offered it and when. */
type SuggestionName = Extract<TermChange, { kind: 'dismiss' }>['suggestion'];

/** Unlock term asking first: the term, and the suggestions it would dismiss, as the reader saw it. */
export interface UnlockAsking extends Asked {
  readonly dismissing: readonly SuggestionName[];
}

/** The Unlock term question, while it's asked. */
export const unlockAsking = createStore<{ asking: UnlockAsking | undefined }>()(() => ({
  asking: undefined,
}));

/** Unlocks the term the question asks about, dismissing the suggestions it gave. */
export function confirmUnlock(): void {
  const { asking } = unlockAsking.getState();
  if (!asking) return;
  unlockAsking.setState({ asking: undefined });
  const { dismissing, ...asked } = asking;
  void send(asked, { kind: 'unlock', dismissing: [...dismissing] });
}

/**
 * Closes the question on a term of tab `tab`, whose repo is switched to another account, and takes
 * away what failed in its rows, which was the account's it had.
 */
export function leaveChanges(tab: string): void {
  if (unlockAsking.getState().asking?.tab === tab) cancelUnlock();
  const { at } = changeFailures.getState();
  const left = new Map([...at].filter(([where]) => where.split('\n')[0] !== tab));
  if (left.size !== at.size) changeFailures.setState({ at: left });
}

/** Leaves the term locked, and the question. */
export function cancelUnlock(): void {
  unlockAsking.setState({ asking: undefined });
}

/** Sends `change` to the term `asked` names, and takes what came. */
async function send(asked: Asked, change: TermChange): Promise<void> {
  const { tab, key, term, login } = asked;
  if (workingOn(tab, key)) return;
  setFailure(tab, key, undefined);
  setWorking(tab, key, {
    kind: change.kind,
    verb: CHANGE_VERB[change.kind],
    from: 'suggestion' in change ? change.suggestion.from : undefined,
  });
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
  setWorking(tab, key, { kind: change.kind, verb: CHANGE_VERB[change.kind] });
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
 * theirs, unless the suggestion is gone too; Unlock over suggestions that came since asks again. A
 * term or a suggestion gone, which nothing brings back, is said in a toast.
 */
function stale(asked: Asked, change: TermChange, now: TermNow | null): void {
  const title = CHANGE_FAILED[change.kind];
  // The suggestion gone since wins: there's nothing left to accept over theirs.
  const offered =
    change.kind !== 'accept' ||
    (now?.suggestions ?? []).some(
      (each) => each.from === change.suggestion.from && each.at === change.suggestion.at,
    );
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
  if (now !== null && change.kind === 'unlock') {
    show(asked, {
      title,
      reason: NEW_SUGGESTIONS,
      details: undefined,
      action: { label: 'Unlock term…', run: () => unlockAgain(asked) },
      applies: (stored) => stored?.locked !== undefined,
    });
    return;
  }
  notify(title, now === null ? TERM_DELETED : SUGGESTION_GONE);
}

/** Whether `stored` offers the suggestion `named`. */
function offers(stored: StoredTerm, named: SuggestionName): boolean {
  return stored.suggestions.some((each) => each.from === named.from && each.at === named.at);
}

/**
 * Whether the term as the definitions hold it, `stored` (undefined where they don't), holds
 * `change`, or nothing is left for it to do.
 */
function holds(stored: StoredTerm | undefined, change: TermChange): boolean {
  if (!stored) return true;
  switch (change.kind) {
    case 'lock':
      return stored.locked !== undefined;
    case 'unlock':
      return stored.locked === undefined;
    case 'accept':
    case 'dismiss':
      return !offers(stored, change.suggestion);
    default:
      change satisfies never;
      return true;
  }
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
