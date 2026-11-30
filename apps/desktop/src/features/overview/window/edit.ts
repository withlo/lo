// Edit term in the window: the dialog's state, one at a time, for a term of the definitions of a
// pull request's tab's repository, or a glossary's tab's; the draft of each term, kept until the window closes; what the edit
// being written reads as, from the background process; the notes that dim Save, and why it's
// dimmed without one; and saving, as main writes it, with what came of it: saved, which closes the
// dialog; the term changed since it opened, which goes back to asking with theirs, for "Save mine";
// failed, with why; or not known, which "Check again" settles by reading the store, sending
// nothing.

import { STORE_LIMITS } from '@lo/artifact';
import { ago, land, type DialogState } from '@lo/ui';
import { TERM_ATTRIBUTE } from '@lo/ui/overview';
import { createStore } from 'zustand/vanilla';

import { IpcError } from '../../../ipc/contract.ts';
import { explain } from '../../../window/explain.ts';
import { pullOf, sendsOff } from '../../tab/window/shared.ts';
import type { EditBase, EditOutcome, TermEdit, TermNow } from '../contract.ts';
import type { DraftRead, StoredTerm } from '../jobs.ts';
import type { TermsTab } from './here.ts';
import { main, overviewJobs } from './main.ts';
import { storeReason } from './says.ts';
import {
  failureOf,
  listable,
  storedTerm,
  storeStates,
  terms,
  type RepoName,
  type Terms,
} from './terms.ts';
import { workingOn } from './working.ts';

/** The most characters a definition is written in: a sentence or two. */
export const DEFINITION_LIMIT = 400;

/** The dialog's title. */
export const EDIT_TITLE = 'Edit term';

/** What a failure says over the buttons. */
export const SAVE_FAILED = 'Couldn’t save the term';

/**
 * The note for an edit the background process couldn't read, which dims Save: the note's "Try
 * again" reads it again.
 */
export const UNCHECKED = 'The definition can’t be checked';

/** What it says when GitHub's answer was lost, and the store couldn't be read to tell. */
export const SAVE_UNCONFIRMED = 'Save not confirmed';

/** A term's edit kept from a dialog closed before it was saved. */
export interface EditDraft {
  readonly definition: string;
  readonly aliases: string;
  /** The term as the edit started from it, or theirs after a conflict. */
  readonly base: EditBase | null;
  /**
   * The term changed since the edit started, where saving found it so: reopened, it says so again,
   * with "Save mine", so a draft never writes over theirs unseen.
   */
  readonly conflict: EditConflict | undefined;
  /** When it was last changed. */
  readonly at: number;
}

/**
 * Where saving has got to: `ask`, before it's sent, and after a conflict; `working`, sent; `failed`,
 * with why; `unconfirmed`, GitHub's answer lost, with the commit "Check again" looks for, and whether
 * it's looking.
 */
export type EditStep =
  | { kind: 'ask' }
  | { kind: 'working' }
  | { kind: 'failed'; reason: string | undefined; details: string | undefined }
  | { kind: 'unconfirmed'; commit: string; details: string | undefined; checking: boolean };

/** The term changed since the edit started: as it is now, none for one deleted, as it reads. */
export interface EditConflict {
  readonly term: TermNow | null;
  /** Theirs, read as the store holds it, once read. */
  readonly read: DraftRead['definition'] | undefined;
}

/** The dialog, open on a term. */
export interface EditOpen {
  /** Which opening of the dialog it is: what a save answered after it closed no longer settles. */
  readonly session: number;
  /** The tab, a pull request's or a glossary's, whose repository's definitions hold the term. */
  readonly tab: string;
  readonly repository: RepoName;
  /** The account it's saved as, the tab's. */
  readonly login: string | undefined;
  readonly key: string;
  /** The term as written: it can't be renamed. */
  readonly term: string;
  /** The term as the edit started from it, or theirs after a conflict; none for one deleted. */
  readonly base: EditBase | null;
  /** The definition and other forms as written in the dialog. */
  readonly definition: string;
  readonly aliases: string;
  /** When the draft it opened with was written, for one kept from before, until it's changed. */
  readonly draftAt: number | undefined;
  readonly step: EditStep;
  readonly conflict: EditConflict | undefined;
  /**
   * What the edit as written reads as, and the text it was read for ({@link writtenOf}): none
   * (`undefined`) where it couldn't be read, or wasn't, being past the store's limits.
   */
  readonly read: { readonly for: string; readonly value: DraftRead | undefined } | undefined;
  /** Whether {@link UNCHECKED}'s "Try again" is reading the edit again. */
  readonly rechecking: boolean;
}

/** What the dialog has written, as its read of it names it. */
function writtenOf(open: Pick<EditOpen, 'definition' | 'aliases'>): string {
  return `${open.definition}\n${open.aliases}`;
}

/**
 * Whether the fields are held as they are: while they're saved, and while it isn't known whether
 * they were, so what's typed is never what a save that landed closes over.
 */
export function editHeld(open: Pick<EditOpen, 'step'>): boolean {
  return open.step.kind === 'working' || open.step.kind === 'unconfirmed';
}

export const editStore = createStore<{ open: EditOpen | undefined }>()(() => ({
  open: undefined,
}));

/** What Edit term asks of main and the background process. */
export interface EditCalls {
  edit(input: { id: string; as: string; edit: TermEdit }): Promise<EditOutcome>;
  check(input: { id: string; commit: string }): Promise<EditOutcome>;
  draft(input: { term: string; definition: string; aliases: string[] }): Promise<DraftRead>;
}

let calls: EditCalls = {
  edit: (input) => main().editTerm(input),
  check: (input) => main().checkEdit(input),
  draft: (input) => overviewJobs().draft(input),
};

/** Asks `using` in place of main and the background process, until the function it returns. */
export function editWith(using: EditCalls): () => void {
  const before = calls;
  calls = using;
  return () => {
    calls = before;
  };
}

/** Each term's draft, by its account, repository and key, until the window closes. */
const drafts = new Map<string, EditDraft>();

/**
 * How many terms of `repository`'s `login` changed and didn't save, the one the dialog is open on as
 * it would be left.
 */
export function termDraftsIn(repository: RepoName, login: string): number {
  const of = draftKey({ login, repository, key: '' });
  const keys = new Set([...drafts.keys()].filter((key) => key.startsWith(of)));
  const open = openNow();
  const key = open && draftKey(open);
  if (open && key?.startsWith(of)) {
    if (unchanged(open)) keys.delete(key);
    else keys.add(key);
  }
  return keys.size;
}

/** How many times the dialog has opened, which names each opening. */
let sessions = 0;

/** A save waiting for the edit as written to be read, which another press doesn't start again. */
let waiting = false;

function draftKey(asked: Pick<EditOpen, 'login' | 'repository' | 'key'>): string {
  const { login, repository, key } = asked;
  return `${login ?? ''}\n${repository.owner}/${repository.name}`.toLowerCase() + `\n${key}`;
}

function openNow(): EditOpen | undefined {
  return editStore.getState().open;
}

function setOpen(change: (open: EditOpen) => EditOpen): void {
  const open = openNow();
  if (open) editStore.setState({ open: change(open) });
}

/** Tab `tab`'s repository's definitions, where they're read. */
function readTerms(tab: string): { repository: RepoName; terms: Terms } | undefined {
  const known = terms.get(tab);
  return known.kind === 'read' ? { repository: known.repository, terms: known.terms } : undefined;
}

/** The text of `aliases` as the field shows them: "buckets, token bucket". */
export function aliasesText(aliases: readonly string[]): string {
  return aliases.join(', ');
}

/** The other forms written in the field, split by commas, each trimmed, none empty. */
export function aliasesIn(text: string): string[] {
  return text
    .split(',')
    .map((each) => each.trim())
    .filter((each) => each !== '');
}

/** `text` as one paragraph: each line break, a pasted one, as a space. */
export function oneParagraph(text: string): string {
  return text.replace(/\r\n|[\n\r\u2028\u2029]/g, ' ');
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * How many characters `text` is, as it's counted against {@link DEFINITION_LIMIT}: as a reader
 * counts them, an emoji or a letter with its accents as one.
 */
export function charactersIn(text: string): number {
  let count = 0;
  for (const _ of graphemes.segment(text)) count += 1;
  return count;
}

/** The account tab `tab` acts as, if it acts as one: a glossary's tab's own, a pull request's tab's. */
export function accountOf(tab: TermsTab): string | undefined {
  return tab.kind === 'glossary' ? tab.login : pullAccount(tab.id);
}

/** The account what's asked is asked as, `login`: nothing is asked as nobody. */
export function editor(login: string | undefined): string {
  if (login === undefined) throw new Error('Sign in to edit terms');
  return login;
}

/** The account pull request's tab `tab` acts as, if it acts as one. */
function pullAccount(tab: string): string | undefined {
  const acting = pullOf(tab)?.acting;
  return acting?.kind === 'account' ? acting.login : undefined;
}

/**
 * Term `name`, by any name it goes by, of tab `tab`'s repository's definitions, a pull request's
 * tab's or a glossary's, as the store holds it, where it can be changed now; else why not, as a
 * term's commands that write refuse: without an account, before they're read, where there are none
 * or they can't be read, for a term they don't hold, without push access, offline, and while
 * another change to it is at work, by its verb: "Locking…".
 */
export function changeable(
  tab: TermsTab,
  name: string,
): { stored: StoredTerm; repository: RepoName } | string {
  if (accountOf(tab) === undefined) return 'Sign in to edit terms';
  const known = terms.get(tab.id);
  switch (known.kind) {
    case 'reading':
      return 'Reading glossary…';
    case 'none':
      return 'This repo has no glossary';
    case 'unreadable':
      return known.why.kind === 'problem' && known.why.problem.kind === 'offline'
        ? 'Offline'
        : 'The glossary can’t be read';
    case 'read':
      break;
    default:
      known satisfies never;
      return 'Reading glossary…';
  }
  // A glossary's tab that lists nothing, its last read having failed, has nothing to change.
  if (tab.kind === 'glossary' && !listable(known)) {
    return known.problem === null ? 'Reading glossary…' : 'The glossary can’t be read';
  }
  const stored = storedTerm(known.terms, name);
  if (!stored) {
    // A term of the overview's own: a new one joins as its pull request merges.
    const open =
      tab.kind === 'pull' &&
      (tab.state === undefined || tab.state === 'open' || tab.state === 'draft');
    return open
      ? `Joins the glossary when #${tab.layer ?? tab.number} merges`
      : 'Not in the glossary';
  }
  // What the account may do there isn't read yet.
  const pull = tab.kind === 'pull' ? pullOf(tab.id) : undefined;
  const reading = pull?.reading === true ? sendsOff(pull) : undefined;
  if (reading !== undefined) return reading;
  const state = storeStates.get(tab.id);
  if (tab.kind === 'glossary' && known.readable === null && known.problem === null) {
    return `Reading as ${tab.login}…`;
  }
  if (state?.push === false) {
    return `Needs push access to ${known.repository.owner}/${known.repository.name}`;
  }
  if (known.problem?.kind === 'offline') return 'Offline';
  const working = workingOn(tab.id, stored.key);
  if (working) return working.verb;
  return { stored, repository: known.repository };
}

/**
 * Why term `name`, by any name it goes by, of tab `tab`'s repository's definitions can't be edited
 * now, as `terms.edit` refuses: as {@link changeable} says, and while an edit of it is saving. True
 * where it can.
 */
export function editRefusal(tab: TermsTab, name: string): true | string {
  const found = changeable(tab, name);
  if (typeof found === 'string') return found;
  const open = openNow();
  if (open?.tab === tab.id && open.key === found.stored.key && open.step.kind === 'working') {
    return 'Saving…';
  }
  return true;
}

/**
 * Opens Edit term on term `name`, by any name it goes by, of tab `tab`'s repository's definitions,
 * with its draft if one was kept, else as the store holds it, to save as `login`, a pull request's
 * tab's account unless it says. Nothing opens where they aren't read or don't hold it.
 */
export function openEdit(
  tab: string,
  name: string,
  now = Date.now(),
  login = pullAccount(tab),
): boolean {
  const known = readTerms(tab);
  const stored = known && storedTerm(known.terms, name);
  if (!known || !stored) return false;
  const { key } = stored;
  const draft = drafts.get(draftKey({ login, repository: known.repository, key }));
  sessions += 1;
  editStore.setState({
    open: {
      session: sessions,
      tab,
      repository: known.repository,
      login,
      key,
      term: stored.term,
      base: draft ? draft.base : { definition: stored.definition, aliases: [...stored.aliases] },
      definition: draft?.definition ?? stored.definition,
      aliases: draft?.aliases ?? aliasesText(stored.aliases),
      draftAt: draft && Math.min(draft.at, now),
      step: { kind: 'ask' },
      conflict: draft?.conflict,
      read: undefined,
      rechecking: false,
    },
  });
  void readDraft();
  return true;
}

/** Whether the edit as written is within the store's limits, past which it isn't read. */
function withinLimits(open: Pick<EditOpen, 'definition' | 'aliases'>): boolean {
  return tooLongBy(open.definition) === 0 && aliasesIn(open.aliases).length <= STORE_LIMITS.aliases;
}

/**
 * Whether the edit as written is still to be read before it's saved: it isn't read yet, or its
 * read failed, which Save tries again.
 */
function unread(open: EditOpen): boolean {
  if (open.read?.for !== writtenOf(open)) return true;
  return open.read.value === undefined && withinLimits(open);
}

/**
 * Reads the edit as written in the background process, unless it's read already, or is past the
 * store's limits, which the notes say without it. A read that failed is tried again only when
 * `again` says, as Save does.
 */
async function readDraft(again = false): Promise<void> {
  const open = openNow();
  if (!open) return;
  const { session } = open;
  const asked = writtenOf(open);
  if (open.read?.for === asked && !(again && open.read.value === undefined)) return;
  const aliases = aliasesIn(open.aliases);
  let value: DraftRead | undefined;
  if (withinLimits(open)) {
    try {
      value = await calls.draft({ term: open.term, definition: open.definition, aliases });
    } catch (error) {
      console.error('Lo couldn’t read the definition being written:', error);
    }
  }
  // Read for this opening's term, whose name its other forms are read against: never another's.
  setOpen((now) =>
    now.session === session && writtenOf(now) === asked
      ? { ...now, read: { for: asked, value } }
      : now,
  );
}

/**
 * "Try again" on {@link UNCHECKED}: reads the edit as written again, whose read failed, once at a
 * time: pressed again while it reads, it does nothing.
 */
export async function checkDraftAgain(): Promise<void> {
  const open = openNow();
  if (!open || open.rechecking) return;
  const { session } = open;
  setOpen((now) => ({ ...now, rechecking: true }));
  try {
    await readDraft(true);
  } finally {
    setOpen((now) => (now.session === session ? { ...now, rechecking: false } : now));
  }
}

/** The definition as written, as one paragraph, unless the fields are held. */
export function changeDefinition(text: string): void {
  setOpen((open) =>
    editHeld(open) ? open : { ...open, definition: oneParagraph(text), draftAt: undefined },
  );
  void readDraft();
}

/** The other forms as written, unless the fields are held. */
export function changeAliases(text: string): void {
  setOpen((open) => (editHeld(open) ? open : { ...open, aliases: text, draftAt: undefined }));
  void readDraft();
}

/** "Discard draft": the saved definition back, and the draft gone; not while the fields are held. */
export function discardDraft(): void {
  const open = openNow();
  if (!open || editHeld(open)) return;
  drafts.delete(draftKey(open));
  const stored = readTerms(open.tab)?.terms.terms.get(open.key);
  const base = stored ? { definition: stored.definition, aliases: [...stored.aliases] } : open.base;
  editStore.setState({
    open: {
      ...open,
      base,
      definition: base?.definition ?? '',
      aliases: aliasesText(base?.aliases ?? []),
      draftAt: undefined,
      conflict: undefined,
      step: { kind: 'ask' },
    },
  });
  void readDraft();
}

/**
 * The keys `names` go by, each once, in order: as `@lo/artifact`'s `termKey` makes them, in lower
 * case with each run of white space as one space.
 */
function keysOf(names: readonly string[]): string[] {
  const keys = names.map((name) => name.replace(/\s+/g, ' ').trim().toLowerCase());
  return [...new Set(keys)].toSorted();
}

/**
 * Whether `term`'s other forms aren't those `written` in the dialog: what "Save mine" would write
 * over, which the conflict shows.
 */
export function formsDiffer(term: Pick<TermNow, 'aliases'>, written: string): boolean {
  return JSON.stringify(keysOf(term.aliases)) !== JSON.stringify(keysOf(aliasesIn(written)));
}

/** Whether the edit as written is the term as it started: nothing to save. */
function unchanged(open: EditOpen): boolean {
  if (open.base === null) return false;
  if (open.definition.trim() !== open.base.definition.trim()) return false;
  const now = keysOf(aliasesIn(open.aliases));
  return JSON.stringify(now) === JSON.stringify(keysOf(open.base.aliases));
}

/**
 * Closes the dialog, unless it's saving, which can't be left: an edit not saved is kept as the
 * term's draft, and one as the term is drops its draft.
 */
export function closeEdit(now = Date.now()): void {
  const open = openNow();
  if (!open || open.step.kind === 'working') return;
  const key = draftKey(open);
  if (unchanged(open)) drafts.delete(key);
  else {
    const kept = drafts.get(key);
    const same =
      kept?.definition === open.definition &&
      kept.aliases === open.aliases &&
      kept.base === open.base;
    drafts.set(key, {
      definition: open.definition,
      aliases: open.aliases,
      base: open.base,
      conflict: open.conflict,
      // Reopened and closed as it was, it's as old as it was.
      at: same ? kept.at : now,
    });
  }
  editStore.setState({ open: undefined });
}

/** Closes the dialog on a term of tab `tab`, whose repo is switched to another account, keeping its draft. */
export function leaveEdit(tab: string): void {
  if (openNow()?.tab === tab) closeEdit();
}

/** A grapheme's bytes of UTF-8. */
function bytesOf(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * How many characters `text` is past what a definition may be, as {@link charactersIn} counts them:
 * past {@link DEFINITION_LIMIT}, or past the store's limit in bytes of UTF-8, which a script of
 * several bytes a character reaches first. None within both.
 */
export function tooLongBy(text: string): number {
  const each = [...graphemes.segment(text)].map(({ segment }) => segment);
  let bytes = bytesOf(text);
  let cut = 0;
  for (let at = each.length - 1; at >= 0 && bytes > STORE_LIMITS.definition; at -= 1) {
    bytes -= bytesOf(each[at] ?? '');
    cut += 1;
  }
  return Math.max(each.length - DEFINITION_LIMIT, cut);
}

/**
 * A note that dims Save, and what it's about, which is where it shows: under the definition, under
 * its other forms, or, where the edit couldn't be read, over the buttons.
 */
export interface EditNote {
  readonly about: 'definition' | 'aliases' | 'reading';
  readonly text: string;
}

/**
 * The notes, each of which dims Save: past the length a definition may be; more other forms than a
 * term has; what it holds that a definition can't; a link to a term the definitions don't hold;
 * another form that's another term's; and an edit that couldn't be read. They're of the edit as last
 * read, which the next read, a moment on, brings up to date.
 */
export function editNotes(
  open: Pick<EditOpen, 'key' | 'definition' | 'aliases' | 'read'>,
  names: ReadonlyMap<string, string> | undefined,
): EditNote[] {
  const notes: EditNote[] = [];
  const add = (about: EditNote['about'], text: string) => notes.push({ about, text });
  const over = tooLongBy(open.definition);
  if (over > 0) add('definition', `Too long by ${over} ${over === 1 ? 'character' : 'characters'}`);
  if (aliasesIn(open.aliases).length > STORE_LIMITS.aliases) {
    add('aliases', `At most ${STORE_LIMITS.aliases} other forms`);
  }
  if (open.read === undefined) return notes;
  const read = open.read.value;
  if (!read) {
    if (notes.length === 0) add('reading', UNCHECKED);
    return notes;
  }
  const { definition } = read;
  if (!definition.ok) add('definition', holdsNote(definition.what, definition.why));
  else if (names) {
    for (const key of definition.terms) {
      if (!names.has(key) && key !== open.key) add('definition', `No term matches “${key}”`);
    }
  }
  for (const alias of read.aliases) {
    const owner = names?.get(alias.key);
    if (owner !== undefined && owner !== open.key) {
      add('aliases', `“${alias.name}” is another term`);
    }
  }
  return notes;
}

/**
 * The note for what a definition holds that it can't, `what`: why, for a link whose address is
 * wrong; for any other link, where links go, as one to a page or an issue goes nowhere they may.
 */
function holdsNote(what: string, why: string | null): string {
  if (why !== null) return why.replace(/\.$/, '');
  if (/\blinks?\b/.test(what)) return 'Links go into the code or to a term';
  return `${what.charAt(0).toUpperCase()}${what.slice(1)} can’t be in a definition`;
}

/** Why Save is dimmed, if it is: the first note, or nothing written, or nothing changed. */
export function saveOff(open: EditOpen, notes: readonly EditNote[]): string | undefined {
  if (notes[0]) return notes[0].text;
  if (open.definition.trim() === '') return 'Write a definition first';
  if (unchanged(open)) return 'Nothing changed';
  return undefined;
}

/** What the main button says: "Save mine" over a conflict, else "Save". */
export function saveLabel(open: EditOpen): string {
  return open.conflict ? 'Save mine' : 'Save';
}

/** The dialog's state, as its foot shows it. */
export function dialogStateOf(step: EditStep): DialogState {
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

/** When a term changed since the dialog opened was changed, as "2 min ago", if it says. */
export function changedAgo(term: Pick<TermNow, 'at'>, now: number): string | undefined {
  const at = Date.parse(term.at);
  return Number.isNaN(at) ? undefined : ago(at, now);
}

/** "Draft from 12 min ago", over the buttons, for a draft kept from before. */
export function draftLine(at: number, now: number): string {
  return `Draft from ${ago(at, now)}`;
}

/**
 * Saves the edit as written, as the tab's account, unless Save is dimmed or it's saving: in place
 * of the term as it started, or of theirs after a conflict, or adding it back for one deleted.
 */
export async function saveEdit(): Promise<void> {
  let open = openNow();
  if (!open || open.step.kind === 'working' || waiting) return;
  // The notes are of the edit as last read: Save waits for it as written now, and reads again
  // one whose read failed.
  if (unread(open)) {
    const { session } = open;
    waiting = true;
    try {
      await readDraft(true);
    } finally {
      waiting = false;
    }
    open = openNow();
    // Closed meanwhile, and opened again, maybe on another term's draft: nobody asked to save it.
    if (open?.session !== session || open.step.kind === 'working') return;
    if (open.read?.for !== writtenOf(open)) return;
  }
  const notes = editNotes(open, readTerms(open.tab)?.terms.names);
  if (saveOff(open, notes) !== undefined) return;
  const edit: TermEdit = {
    key: open.key,
    term: open.term,
    base: open.base,
    definition: open.definition.trim(),
    aliases: aliasesIn(open.aliases),
  };
  setOpen((now) => ({ ...now, step: { kind: 'working' } }));
  let outcome: EditOutcome;
  try {
    outcome = await calls.edit({ id: open.tab, as: editor(open.login), edit });
  } catch (error) {
    console.error('Lo couldn’t save the term:', error);
    outcome = {
      kind: 'failed',
      cause: { kind: 'unknown' },
      details: error instanceof IpcError ? error.message : String(error),
    };
  }
  settle(open, outcome);
}

/** "Check again": whether the store holds the edit whose answer was lost, sending nothing. */
export async function checkEdit(): Promise<void> {
  const open = openNow();
  if (open?.step.kind !== 'unconfirmed' || open.step.checking) return;
  const { commit } = open.step;
  setOpen((now) =>
    now.step.kind === 'unconfirmed' ? { ...now, step: { ...now.step, checking: true } } : now,
  );
  let outcome: EditOutcome;
  try {
    outcome = await calls.check({ id: open.tab, commit });
  } catch (error) {
    console.error('Lo couldn’t check the term was saved:', error);
    outcome = { kind: 'unconfirmed', commit, details: String(error) };
  }
  settle(open, outcome);
}

/**
 * Takes what saving `asked`, the dialog as it was sent, came to, if it's still open as it was sent.
 * Closed since, as it may be while it isn't known whether it was saved, only a save that landed
 * counts: its draft goes, if that's what was sent, and nothing else of the dialog's.
 */
function settle(asked: EditOpen, outcome: EditOutcome): void {
  const open = openNow();
  if (open?.session !== asked.session) {
    const key = draftKey(asked);
    const kept = drafts.get(key);
    if (outcome.kind === 'saved' && kept && writtenOf(kept) === writtenOf(asked)) {
      drafts.delete(key);
    }
    return;
  }
  const failed = (reason: string | undefined, details: string | undefined) =>
    editStore.setState({ open: { ...open, step: { kind: 'failed', reason, details } } });
  switch (outcome.kind) {
    case 'saved':
      drafts.delete(draftKey(open));
      editStore.setState({ open: undefined });
      landOnceShown(open.tab, open.key, asked.definition.trim());
      return;
    case 'changed':
      editStore.setState({
        open: {
          ...open,
          base: outcome.term && {
            definition: outcome.term.definition,
            aliases: [...outcome.term.aliases],
          },
          step: { kind: 'ask' },
          conflict: { term: outcome.term, read: undefined },
        },
      });
      void readTheirs();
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
      editStore.setState({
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

/**
 * Why a change to a term failed, as the failure over a dialog's buttons says it: its reason, and
 * GitHub's own words behind Details. `login` is the account it was asked as, of `repository`'s
 * definitions.
 */
export function failedOf(
  outcome: Extract<EditOutcome, { kind: 'refused' | 'invalid' | 'unreadable' | 'failed' }>,
  login: string | undefined,
  repository: RepoName,
): { reason: string | undefined; details: string | undefined } {
  switch (outcome.kind) {
    case 'refused': {
      const where = `${repository.owner}/${repository.name}`;
      return {
        reason: refusedReason(outcome.why, login, where),
        details: outcome.details ?? undefined,
      };
    }
    case 'invalid':
      return { reason: outcome.message, details: undefined };
    case 'unreadable': {
      const { why } = outcome;
      const failure =
        why.kind === 'store'
          ? failureOf(why.problem)
          : why.kind === 'notStore'
            ? { kind: 'notStore' as const, why: why.why }
            : { kind: 'tooLarge' as const };
      if (failure.kind === 'problem') return { reason: undefined, details: undefined };
      const said = storeReason(failure);
      return { reason: said.cause || undefined, details: said.details };
    }
    case 'failed':
      return { reason: explain(outcome.cause), details: outcome.details ?? undefined };
    default:
      outcome satisfies never;
      return { reason: undefined, details: undefined };
  }
}

/** How long a saved term's row waits to show its new definition before it Lands, at most. */
const LAND_WAIT = 10_000;

/**
 * Lands term `key`'s row in tab `tab`'s Glossary section, once the definitions it shows hold
 * `definition`, as main says they do when it's saved and the file's read again.
 */
function landOnceShown(tab: string, key: string, definition: string): void {
  if (typeof document === 'undefined') return;
  const shows = () => {
    const known = readTerms(tab);
    return known !== undefined && known.terms.terms.get(key)?.definition === definition;
  };
  const go = () =>
    requestAnimationFrame(() => {
      const row = document.querySelector(
        `[data-lo-term-row][${TERM_ATTRIBUTE}="${CSS.escape(key)}"]`,
      );
      if (row) land(row);
    });
  if (shows()) {
    go();
    return;
  }
  const stop = terms.subscribe(() => {
    if (!shows()) return;
    stop();
    clearTimeout(timer);
    go();
  });
  const timer = setTimeout(stop, LAND_WAIT);
}

/** Why GitHub refused an edit, `why`, as the failure over the buttons says it. */
function refusedReason(
  why: 'push' | 'rule' | 'changing',
  login: string | undefined,
  where: string,
): string {
  switch (why) {
    case 'push':
      return `${login ?? 'This account'} doesn’t have push access to ${where}.`;
    case 'rule':
      return `A rule in ${where} blocks it.`;
    case 'changing':
      return 'The glossary kept changing.';
    default:
      why satisfies never;
      return '';
  }
}

/** Reads theirs, the term as a conflict found it, as the store holds it, to show it as prose. */
async function readTheirs(): Promise<void> {
  const open = openNow();
  const term = open?.conflict?.term;
  if (!open || !term) return;
  let read: DraftRead;
  try {
    read = await calls.draft({
      term: term.term,
      definition: term.definition,
      aliases: [],
    });
  } catch (error) {
    console.error('Lo couldn’t read the newer definition:', error);
    return;
  }
  setOpen((now) =>
    now.conflict?.term === term ? { ...now, conflict: { term, read: read.definition } } : now,
  );
}

/** Forgets every draft, as for tests. */
export function forgetDrafts(): void {
  drafts.clear();
  editStore.setState({ open: undefined });
}
