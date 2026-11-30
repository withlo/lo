// Edit term in the window, and Add to glossary, which is the same dialog for a term the glossary
// doesn't have, a new one or one that didn't join as its pull request merged: its state, one at a
// time, for a term of the definitions of a pull request's tab's repository, or a glossary's tab's;
// whether a new term, or one that waits, joins as the pull request merges or now; the draft of each
// term, kept until the window closes; what the edit being written reads as, from the background
// process; the notes that dim Save, and why it's dimmed without one; and saving, as main writes it,
// with what came of it: saved, which closes the dialog; the term changed since it opened, or added
// by someone else, which goes back to asking with theirs, for "Save mine"; failed, with why; or not
// known, which "Check again" settles by reading the store, sending nothing.

import { LIMITS, STORE_LIMITS } from '@lo/artifact';
import { ago, land, type DialogState } from '@lo/ui';
import { TERM_ATTRIBUTE } from '@lo/ui/overview';
import { createStore } from 'zustand/vanilla';

import { IpcError } from '../../../ipc/contract.ts';
import { explain } from '../../../window/explain.ts';
import { layerOf, type PullState } from '../../tab/contract.ts';
import { pullOf, sendsOff, withoutBidi, type PullTab } from '../../tab/window/shared.ts';
import type { EditBase, EditOutcome, TermEdit, TermNow, WaitingSeen } from '../contract.ts';
import type { DraftRead, StoredTerm, WaitingTerm } from '../jobs.ts';
import { isLate, isOpen, waitingFor } from './definitions.ts';
import type { TermsTab } from './here.ts';
import { glossaryOnScreen, goToAdded, hasNone } from './glossaries.ts';
import { definitionsNow } from './hooks.ts';
import { main, overviewJobs } from './main.ts';
import {
  alreadyIn,
  GLOSSARY_READING,
  JOINED_UNKNOWN,
  joinsGlossary,
  NO_GLOSSARY,
  OFFLINE,
  storeReason,
} from './says.ts';
import {
  failureOf,
  isOffline,
  listable,
  nameKey,
  storedTerm,
  storeStates,
  terms,
  type RepoName,
  type RepoTerms,
  type Terms,
} from './terms.ts';
import { workingOn } from './working.ts';

/** The most characters a definition is written in: a sentence or two. */
export const DEFINITION_LIMIT = 400;

/** What the dialog says of itself, for a term the glossary has, or that waits, and for one it adds. */
interface DialogWords {
  readonly title: string;
  /** The main button, and what it says at work. */
  readonly save: string;
  readonly saving: string;
  /** What a failure says over the buttons, and a lost answer the store couldn't be read to settle. */
  readonly failed: string;
  readonly unconfirmed: string;
}

const EDIT_WORDS: DialogWords = {
  title: 'Edit term',
  save: 'Save',
  saving: 'Saving…',
  failed: 'Couldn’t save the term',
  unconfirmed: 'Save not confirmed',
};

const ADD_WORDS: DialogWords = {
  title: 'Add to glossary',
  save: 'Add',
  saving: 'Adding…',
  failed: 'Couldn’t add the term',
  unconfirmed: 'Add not confirmed',
};

/**
 * Whether the dialog, open as it is, adds its term to the glossary: a new one, or one that didn't
 * join as its pull request merged.
 */
function isAdding({ held }: Pick<EditOpen, 'held'>): boolean {
  return held === 'none' || held === 'late';
}

/** What the dialog says of itself, open as it is. */
export function wordsOf(open: Pick<EditOpen, 'held'>): DialogWords {
  return isAdding(open) ? ADD_WORDS : EDIT_WORDS;
}

/**
 * The note for an edit the background process couldn't read, which dims Save: the note's "Try
 * again" reads it again.
 */
export const UNCHECKED = 'The definition can’t be checked';

/** A term as the dialog writes it. */
export interface TermText {
  readonly term: string;
  readonly definition: string;
  /** Its other forms, as the field shows them: "buckets, token bucket". */
  readonly aliases: string;
}

/**
 * When a new term, or one that waits, joins the glossary: as its pull request merges, or now.
 */
export type JoinsWhen = 'merge' | 'now';

/** A term's edit kept from a dialog closed before it was saved. */
export interface EditDraft extends TermText {
  readonly when: JoinsWhen;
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
  /** The term's key: empty for a new one with no name yet. */
  readonly key: string;
  /** The key its draft is kept by: the term's as the dialog opened. */
  readonly draft: string;
  /**
   * Where the term was as the dialog opened, or as a conflict found it: the glossary holds it; it
   * waits for pull request `pull`; it didn't join as pull request `late` merged, when this adds it;
   * or none of these, when this adds it too.
   */
  readonly held: 'glossary' | 'waiting' | 'late' | 'none';
  /** The term as written: only a new one's can be. */
  readonly term: string;
  /** The term as the edit started from it, or theirs after a conflict; none for one deleted. */
  readonly base: EditBase | null;
  /** The definition and other forms as written in the dialog. */
  readonly definition: string;
  readonly aliases: string;
  /** What a new term opened with, before anything was typed. */
  readonly initial: TermText;
  /** The field focused as it opens: a new term's name, while it has none, else the definition. */
  readonly start: 'term' | 'definition';
  /**
   * The pull request the term can wait for, the open one on screen as the dialog opened: none
   * elsewhere, and what's added joins now.
   */
  readonly pull: number | undefined;
  /**
   * The merged pull request on screen as the dialog opened, where the term waited for it and didn't
   * join, whether the glossary has it or not, and the term as it waits, as it was seen then, or a
   * conflict found it: saved, it waits for it no more.
   */
  readonly late: { readonly pull: number; readonly seen: WaitingSeen } | undefined;
  readonly when: JoinsWhen;
  /** Whether saving has been tried: what dims it marks its field from then on. */
  readonly tried: boolean;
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
function writtenOf(open: TermText): string {
  return `${open.term}\n${open.definition}\n${open.aliases}`;
}

/**
 * The pull request the dialog offers to have the term wait for, where it says when it joins the
 * glossary: a new term's, or one that waits.
 */
export function offeredPull(open: Pick<EditOpen, 'held' | 'pull'>): number | undefined {
  return open.held === 'glossary' ? undefined : open.pull;
}

/** The key the term saves as: a new one's, as it's written. */
function keyOf(open: Pick<EditOpen, 'held' | 'key' | 'term'>): string {
  return open.held === 'none' ? nameKey(open.term) : open.key;
}

/** `text` as a term's name: no space at either end, and each run of spaces one. */
export function asName(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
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
  const of = draftKey({ login, repository, draft: '' });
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

function draftKey(asked: Pick<EditOpen, 'login' | 'repository' | 'draft'>): string {
  const { login, repository, draft } = asked;
  return `${login ?? ''}\n${repository.owner}/${repository.name}`.toLowerCase() + `\n${draft}`;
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

/** The most code points of what a reader counts as one character that Lo counts as one too. */
const ONE_CHARACTER = 4;

/** What `character`, as a reader counts them, counts as: one, and each code point past the most. */
function countOf(character: string): number {
  let points = 0;
  for (const _ of character) points += 1;
  return Math.max(1, points - (ONE_CHARACTER - 1));
}

/**
 * How many characters `text` is, as it's counted against {@link DEFINITION_LIMIT}: as a reader
 * counts them, an emoji or a letter with its accents as one, but for marks piled on one, each of
 * which counts, so that none of it hides behind a character.
 */
export function charactersIn(text: string): number {
  let count = 0;
  for (const { segment } of graphemes.segment(text)) count += countOf(segment);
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
 * Why nothing in tab `tab`'s repository's definitions can be changed, whatever GitHub lets the
 * account do: without an account, before they're read, and where they can't be.
 */
function readRefusal(tab: TermsTab): string | undefined {
  if (accountOf(tab) === undefined) return 'Sign in to edit terms';
  const known = terms.get(tab.id);
  switch (known.kind) {
    case 'reading':
      return GLOSSARY_READING;
    case 'unreadable':
      return isOffline(known) ? OFFLINE : 'The glossary can’t be read';
    case 'none':
      // As another account read it, until it's read as the tab's own.
      if (tab.kind === 'pull' || hasNone(known, storeStates.get(tab.id))) return undefined;
      return known.problem === null ? GLOSSARY_READING : 'The glossary can’t be read';
    case 'read':
      break;
    default:
      known satisfies never;
      return GLOSSARY_READING;
  }
  // A glossary's tab that lists nothing, its last read having failed, has nothing to change.
  if (tab.kind === 'glossary' && !listable(known)) {
    return known.problem === null ? GLOSSARY_READING : 'The glossary can’t be read';
  }
  return undefined;
}

/**
 * Why nothing can be written to tab `tab`'s repository's definitions now: GitHub gives a pull
 * request's tab no answer, as its header's chip says, whenever its definitions were last read; what
 * the account may do there isn't read yet; no push access; offline.
 */
function writeRefusal(tab: TermsTab): string | undefined {
  const off = tab.kind === 'pull' ? sendsOff(pullOf(tab.id)) : undefined;
  if (off !== undefined) return off;
  const state = storeStates.get(tab.id);
  const known = terms.get(tab.id);
  const said = known.kind === 'read' ? known : state;
  if (tab.kind === 'glossary' && said?.readable === null && said.problem === null) {
    return `Reading as ${tab.login}…`;
  }
  if (state?.push === false) {
    const { owner, name } = state.repository;
    return `Needs push access to ${owner}/${name}`;
  }
  return isOffline(known) ? OFFLINE : undefined;
}

/**
 * Term `name`, by any name it goes by, of tab `tab`'s repository's definitions, a pull request's
 * tab's or a glossary's, as the store holds it, where it can be changed now; else why not, as a
 * term's commands that write refuse: without an account, before they're read, where there are none
 * or they can't be read, without push access, offline, and while another change to it is at work,
 * by its verb: "Accepting…". Nothing to say of a term they don't hold.
 */
export function changeable(
  tab: TermsTab,
  name: string,
): { stored: StoredTerm; repository: RepoName } | string {
  const refused = readRefusal(tab);
  if (refused !== undefined) return refused;
  const known = terms.get(tab.id);
  if (known.kind === 'none') return NO_GLOSSARY;
  const stored = known.kind === 'read' ? storedTerm(known.terms, name) : undefined;
  if (known.kind !== 'read' || !stored) return '';
  return (
    writeRefusal(tab) ??
    workingOn(tab.id, stored.key)?.verb ?? { stored, repository: known.repository }
  );
}

/**
 * Why a suggestion of term `name`, by any name it goes by, of tab `tab`'s repository's definitions
 * can't be taken now: as {@link changeable} says, and while an edit of it is saving. True where it
 * can.
 */
export function changeRefusal(tab: TermsTab, name: string): true | string {
  const found = changeable(tab, name);
  if (typeof found === 'string') return found;
  return savingNow(tab, found.stored.key) ?? true;
}

/** What says an edit of term `key` of tab `tab` is being saved, while one is. */
function savingNow(tab: TermsTab, key: string): string | undefined {
  const open = openNow();
  const saving = open?.tab === tab.id && open.key === key && open.step.kind === 'working';
  return saving ? wordsOf(open).saving : undefined;
}

/** What Edit term opens on: where the term is, and as it's written there. */
interface Editable extends Pick<EditOpen, 'repository' | 'held' | 'key' | 'base'> {
  readonly text: TermText;
}

/** A term held by the glossary, or one that waits, as Edit term opens on it, or adds it, `late`. */
function heldAs(
  held: 'glossary' | 'waiting' | 'late',
  term: Pick<StoredTerm | WaitingTerm, 'key' | 'term' | 'definition' | 'aliases'>,
  repository: RepoName,
): Editable {
  const { key, definition } = term;
  const aliases = [...term.aliases];
  return {
    repository,
    held,
    key,
    base: { definition, aliases },
    text: { term: term.term, definition, aliases: aliasesText(aliases) },
  };
}

/** The state of the pull request tab `tab` shows, if it shows one and knows it. */
function stateIn(tab: TermsTab): PullState | undefined {
  return tab.kind === 'pull' ? pullOf(tab.id)?.header?.state : undefined;
}

/**
 * The terms that wait for the pull request tab `tab` shows, or that didn't join as it merged: none
 * from its merge until that's known, while they're the workflow's to move.
 */
function waitingIn(tab: TermsTab): readonly WaitingTerm[] {
  if (tab.kind !== 'pull') return [];
  const known = terms.get(tab.id);
  const subject = { number: layerOf(tab), state: stateIn(tab) };
  if (subject.state === 'merged' && !isLate(known, subject)) return [];
  return waitingFor(known, subject);
}

/** The term of `list`, terms that wait, that goes by `key`, if one does. */
function waitingBy(list: readonly WaitingTerm[], key: string): WaitingTerm | undefined {
  return list.find((each) => [each.key, ...each.aliases.map(nameKey)].includes(key));
}

/**
 * Term `name` of tab `tab`, where the glossary holds it, or it waits for the pull request it shows,
 * merged or not.
 */
function heldIn(tab: TermsTab, name: string): Editable | undefined {
  const known = terms.get(tab.id);
  if (known.kind !== 'read') return undefined;
  const key = nameKey(name);
  const stored = storedTerm(known.terms, key);
  if (stored) return heldAs('glossary', stored, known.repository);
  const waits = waitingBy(waitingIn(tab), key);
  return waits && heldAs(stateIn(tab) === 'merged' ? 'late' : 'waiting', waits, known.repository);
}

/**
 * The term that waits for the pull request tab `tab` shows, that its overview shows as `name`, where
 * it can be changed now, and whether it's only suggested as that merges, as the glossary has it by
 * now; else why not, as {@link changeable} says, and until it's known whether it joined as that
 * merged. Nothing to say of a term that doesn't wait, or didn't join.
 */
export function waitingChangeable(
  tab: PullTab,
  name: string,
): { held: WaitingTerm; waits: number; suggests: boolean; repository: RepoName } | string {
  const shown = definitionsNow(tab)?.of(nameKey(name));
  const repository = repositoryOf(tab);
  if (shown?.kind === 'unsettled') {
    return readRefusal(tab) ?? writeRefusal(tab) ?? JOINED_UNKNOWN;
  }
  if (!shown?.waiting || stateIn(tab) === 'merged' || !repository) return '';
  return (
    readRefusal(tab) ??
    writeRefusal(tab) ?? {
      held: shown.waiting,
      waits: layerOf(tab),
      suggests: shown.stored !== undefined,
      repository,
    }
  );
}

/** Whether the term tab `tab`'s overview shows as `name` waits for the pull request to merge. */
export function waitsIn(tab: PullTab, name: string): boolean {
  if (stateIn(tab) === 'merged') return false;
  return definitionsNow(tab)?.of(nameKey(name))?.waiting !== undefined;
}

/** Tab `tab`'s repository, whose definitions are read, or which has none. */
function repositoryOf(tab: TermsTab): RepoName | undefined {
  const known = terms.get(tab.id);
  return known.kind === 'read' || known.kind === 'none' ? known.repository : undefined;
}

/**
 * Term `name`, by any name it goes by, as Edit term opens on it in tab `tab`, a pull request's or a
 * glossary's: the glossary's; one that waits for the pull request, or didn't join as it merged,
 * which Add to glossary… adds; or, in its overview, one only that defines, which it adds too. Else
 * why not, as a term's commands that write refuse, and for one that may have joined, until that's
 * known. Nothing to say of one that's none of these.
 */
function editable(tab: TermsTab, name: string): Editable | string {
  const refused = readRefusal(tab);
  if (refused !== undefined) return refused;
  const found = heldIn(tab, name) ?? ownOf(tab, name);
  if (found) return writeRefusal(tab) ?? workingOn(tab.id, found.key)?.verb ?? found;
  return isUnsettled(tab, name) ? (writeRefusal(tab) ?? JOINED_UNKNOWN) : '';
}

/**
 * Whether term `name`, in the overview tab `tab` shows, waited for its pull request, which merged,
 * and it isn't known yet whether it joined the glossary.
 */
function isUnsettled(tab: TermsTab, name: string): boolean {
  return tab.kind === 'pull' && definitionsNow(tab)?.of(nameKey(name))?.kind === 'unsettled';
}

/** Term `name`, where the overview tab `tab` shows defines it and the glossary doesn't hold it. */
function ownOf(tab: TermsTab, name: string): Editable | undefined {
  const repository = repositoryOf(tab);
  if (tab.kind !== 'pull' || !repository) return undefined;
  const definitions = definitionsNow(tab);
  const term = definitions?.of(nameKey(name));
  if (term?.kind !== 'own') return undefined;
  const definition = definitions?.entry(term.key)?.definition ?? '';
  return newTerm(repository, term.name, oneParagraph(definition));
}

/** A new term named `term`, as the dialog opens on it. */
function newTerm(repository: RepoName, term: string, definition = ''): Editable {
  const text = { term: asName(term), definition, aliases: '' };
  return { repository, held: 'none', key: nameKey(term), base: null, text };
}

/**
 * Why term `name`, by any name it goes by, can't be edited in tab `tab`, a pull request's or a
 * glossary's, or one the glossary doesn't have added to it, as `terms.edit` refuses: as
 * {@link changeable} says, and while an edit of it is saving. True where it can.
 */
export function editRefusal(tab: TermsTab, name: string): true | string {
  const found = editable(tab, name);
  if (typeof found === 'string') return found;
  return savingNow(tab, found.key) ?? true;
}

/**
 * Whether `i` adds term `name` to the glossary in tab `tab`: only its overview defines it, or it
 * didn't join as the pull request merged.
 */
export function adds(tab: TermsTab, name: string): boolean {
  const held = heldIn(tab, name);
  return held ? isAdding(held) : ownOf(tab, name) !== undefined;
}

/**
 * Why a term can't be added to tab `tab`'s repository's definitions now, as `terms.define` and
 * `glossary.new` refuse, or with `name`, one there can't be edited: as {@link editRefusal} does for
 * one. True where one can.
 */
export function addRefusal(tab: TermsTab, name = ''): true | string {
  if (isTerm(tab, name)) return editRefusal(tab, name);
  const open = openNow();
  const saving = open?.tab === tab.id && open.held === 'none' && open.step.kind === 'working';
  return readRefusal(tab) ?? writeRefusal(tab) ?? (saving ? wordsOf(open).saving : true);
}

/**
 * Opens Edit term on term `name`, by any name it goes by, in tab `tab`, with its draft if one was
 * kept, else as it's held there, or as its overview defines it, which adds it. Nothing opens where
 * it can't be edited.
 */
export function openEdit(tab: TermsTab, name: string, now = Date.now()): boolean {
  const found = editable(tab, name);
  if (typeof found === 'string') return false;
  openOn(tab, found, now);
  return true;
}

/**
 * Opens Add to glossary in tab `tab`, on `name`, or with none, on a new term with no name yet; where
 * the glossary holds `name`, or it waits for the pull request, Edit term, on that. Nothing opens
 * where a term can't be added.
 */
export function openAdd(tab: TermsTab, name: string, now = Date.now()): boolean {
  if (isTerm(tab, name)) return openEdit(tab, name, now);
  const repository = repositoryOf(tab);
  if (addRefusal(tab) !== true || !repository) return false;
  openOn(tab, newTerm(repository, name), now);
  return true;
}

/** Whether `name` is a term in tab `tab` already, by any name it goes by. */
function isTerm(tab: TermsTab, name: string): boolean {
  if (name === '') return false;
  return (heldIn(tab, name) ?? ownOf(tab, name)) !== undefined || isUnsettled(tab, name);
}

/** A term that waits, as main is told it was seen. */
function seenOf({ definition, aliases, by, at }: WaitingTerm | TermNow): WaitingSeen {
  return { definition, aliases: [...aliases], by, at };
}

/** Opens the dialog in tab `tab` on `found`, with its draft if one was kept. */
function openOn(tab: TermsTab, found: Editable, now: number): void {
  const { repository, held, key, base, text } = found;
  const login = accountOf(tab);
  const draft = drafts.get(draftKey({ login, repository, draft: key }));
  // A new term's draft adds it, whatever it was an edit of; and an edit's is of the term it's on.
  const written: TermText = draft
    ? {
        term: held === 'none' ? draft.term : text.term,
        definition: draft.definition,
        aliases: draft.aliases,
      }
    : text;
  const state = stateIn(tab);
  const waited = state === 'merged' ? waitingIn(tab).find((each) => each.key === key) : undefined;
  sessions += 1;
  editStore.setState({
    open: {
      session: sessions,
      tab: tab.id,
      repository,
      login,
      key,
      draft: key,
      held,
      ...written,
      base: draft && held !== 'none' ? draft.base : base,
      initial: text,
      start: held === 'none' && written.term === '' ? 'term' : 'definition',
      pull:
        tab.kind === 'pull' && (state === undefined || isOpen(state)) ? layerOf(tab) : undefined,
      late:
        tab.kind === 'pull' && waited ? { pull: layerOf(tab), seen: seenOf(waited) } : undefined,
      when: draft?.when ?? 'merge',
      tried: false,
      draftAt: draft && Math.min(draft.at, now),
      step: { kind: 'ask' },
      conflict: held === 'none' ? undefined : draft?.conflict,
      read: undefined,
      rechecking: false,
    },
  });
  void readDraft();
}

/** Whether the edit as written is within the store's limits, past which it isn't read. */
function withinLimits(open: TermText): boolean {
  const forms = aliasesIn(open.aliases);
  return (
    tooLongBy(open.definition) === 0 &&
    forms.length <= STORE_LIMITS.aliases &&
    ![asName(open.term), ...forms].some(nameTooLong)
  );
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
      value = await calls.draft({
        term: asName(open.term),
        definition: open.definition,
        aliases,
      });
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

/** A new term's name as written, unless the fields are held. */
export function changeName(text: string): void {
  setOpen((open) =>
    editHeld(open) || open.held !== 'none' ? open : { ...open, term: text, draftAt: undefined },
  );
  void readDraft();
}

/** When the term joins the glossary, as chosen, unless the fields are held. */
export function changeWhen(when: JoinsWhen): void {
  setOpen((open) => (editHeld(open) ? open : { ...open, when, draftAt: undefined }));
}

/** The other forms as written, unless the fields are held. */
export function changeAliases(text: string): void {
  setOpen((open) => (editHeld(open) ? open : { ...open, aliases: text, draftAt: undefined }));
  void readDraft();
}

/** The term the dialog is open on as the definitions hold it now, or those that wait. */
function heldNow(open: EditOpen): StoredTerm | WaitingTerm | undefined {
  const known = readTerms(open.tab)?.terms;
  switch (open.held) {
    case 'glossary':
      return known?.terms.get(open.key);
    case 'waiting':
    case 'late':
      return known?.waiting
        .get(open.late?.pull ?? open.pull ?? 0)
        ?.find(({ key }) => key === open.key);
    case 'none':
      return undefined;
    default:
      open.held satisfies never;
      return undefined;
  }
}

/**
 * "Discard draft": the saved definition back, or what a new term opened with, and the draft gone;
 * not while the fields are held.
 */
export function discardDraft(): void {
  const open = openNow();
  if (!open || editHeld(open)) return;
  drafts.delete(draftKey(open));
  const held = heldNow(open);
  const base = held ? { definition: held.definition, aliases: [...held.aliases] } : open.base;
  const written: TermText =
    open.held === 'none'
      ? open.initial
      : {
          term: open.term,
          definition: base?.definition ?? '',
          aliases: aliasesText(base?.aliases ?? []),
        };
  editStore.setState({
    open: {
      ...open,
      ...written,
      base,
      when: 'merge',
      tried: false,
      draftAt: undefined,
      conflict: undefined,
      step: { kind: 'ask' },
    },
  });
  void readDraft();
}

/** The keys `names` go by, each once, in order. */
function keysOf(names: readonly string[]): string[] {
  return [...new Set(names.map(nameKey))].toSorted();
}

/**
 * Whether `term`'s other forms aren't those `written` in the dialog: what "Save mine" would write
 * over, which the conflict shows.
 */
export function formsDiffer(term: Pick<TermNow, 'aliases'>, written: string): boolean {
  return JSON.stringify(keysOf(term.aliases)) !== JSON.stringify(keysOf(aliasesIn(written)));
}

/**
 * Whether the edit as written is the term as it started, nothing to save but where this adds it, or a
 * new one as it opened, with nothing typed.
 */
function unchanged(open: EditOpen): boolean {
  if (open.held === 'none') return writtenOf(open) === writtenOf(open.initial);
  if (offeredPull(open) !== undefined && open.when !== 'merge') return false;
  if (open.base === null) return false;
  if (open.definition.trim() !== open.base.definition.trim()) return false;
  const now = keysOf(aliasesIn(open.aliases));
  return JSON.stringify(now) === JSON.stringify(keysOf(open.base.aliases));
}

/**
 * Closes the dialog, unless it's saving, which can't be left: an edit not saved is kept as the
 * term's draft, and one as the term is, or a new one with nothing typed, drops its draft.
 */
export function closeEdit(now = Date.now()): void {
  const open = openNow();
  if (!open || open.step.kind === 'working') return;
  const key = draftKey(open);
  if (unchanged(open)) drafts.delete(key);
  else {
    const kept = drafts.get(key);
    const same =
      kept !== undefined &&
      writtenOf(kept) === writtenOf(open) &&
      kept.when === open.when &&
      kept.base === open.base;
    drafts.set(key, {
      term: open.term,
      definition: open.definition,
      aliases: open.aliases,
      when: open.when,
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
    const last = each[at] ?? '';
    bytes -= bytesOf(last);
    cut += countOf(last);
  }
  return Math.max(charactersIn(text) - DEFINITION_LIMIT, cut);
}

/** Whether `name`, a term's or another form's, is past the bytes of UTF-8 one may be. */
function nameTooLong(name: string): boolean {
  return bytesOf(name) > LIMITS.argument;
}

/**
 * A note that dims Save, and what it's about, which is where it shows: under the term, under the
 * definition, under its other forms, or, where the edit couldn't be read, over the buttons. `reason`
 * says it shorter, as Save's own.
 */
export interface EditNote {
  readonly about: 'term' | 'definition' | 'aliases' | 'reading';
  readonly text: string;
  readonly reason?: string | undefined;
  /** Read out as it comes, as it answers a try at saving: focus may be in the field already. */
  readonly heard?: boolean | undefined;
}

/** The names the notes check what's written against, each with the key of the term it names. */
export interface EditNames {
  /** The glossary's. */
  readonly held: ReadonlyMap<string, string>;
  /** Those that wait for the pull request the dialog offers. */
  readonly waiting: ReadonlyMap<string, string>;
}

/** The names `list`, terms that wait, go by, each with the key of the term it names. */
function namesIn(list: readonly WaitingTerm[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const each of list) {
    for (const name of [each.key, ...each.aliases.map(nameKey)]) names.set(name, each.key);
  }
  return names;
}

/** The names the dialog's notes check what's written against, of `known`, where it's read. */
export function namesFor(open: EditOpen, known: RepoTerms): EditNames | undefined {
  if (known.kind === 'reading' || known.kind === 'unreadable') return undefined;
  if (known.kind === 'none') return { held: new Map(), waiting: new Map() };
  const pull = offeredPull(open);
  const beside = pull === undefined ? [] : (known.terms.waiting.get(pull) ?? []);
  return { held: known.terms.names, waiting: namesIn(beside) };
}

/**
 * The notes, each of which dims Save: a name a new term can't have, or that the glossary has, or
 * that waits; a definition past the length one may be; more other forms than a term has; what it
 * holds that a definition can't; a link to a term the definitions don't hold; another form that's
 * another term's; and an edit that couldn't be read. They're of the edit as last read, which the next
 * read, a moment on, brings up to date.
 */
export function editNotes(
  open: Pick<EditOpen, 'held' | 'key' | 'pull' | 'when' | 'read'> & TermText,
  names: EditNames | undefined,
): EditNote[] {
  const notes: EditNote[] = [];
  const add = (about: EditNote['about'], text: string, reason?: string) =>
    notes.push({ about, text, reason });
  const read = open.read?.value;
  const own = keyOf(open);
  if (open.held === 'none') {
    const name = asName(open.term);
    if (nameTooLong(name)) add('term', 'Term is too long');
    else if (read?.plain === false) add('term', 'Term has an invisible character');
    if (names?.held.has(own)) add('term', alreadyIn(name), 'Already in the glossary');
    else if (names?.waiting.has(own) && open.pull !== undefined) {
      add('term', `“${name}” ${joinsGlossary(open.pull).replace(/^J/, 'j')}.`, 'Already added');
    }
  }
  const over = tooLongBy(open.definition);
  if (over > 0) {
    add(
      'definition',
      `Too long by ${over} ${over === 1 ? 'character' : 'characters'}`,
      charactersIn(open.definition) > DEFINITION_LIMIT
        ? `Definition is over ${DEFINITION_LIMIT} characters`
        : 'Definition is too long',
    );
  }
  const forms = aliasesIn(open.aliases);
  if (forms.length > STORE_LIMITS.aliases) {
    add('aliases', `At most ${STORE_LIMITS.aliases} other forms`);
  }
  if (forms.some(nameTooLong)) add('aliases', 'Another form is too long');
  if (open.read === undefined) return notes;
  if (!read) {
    if (notes.length === 0) add('reading', UNCHECKED);
    return notes;
  }
  // The terms that wait with it are there as it joins, as the glossary's are.
  const waits = offeredPull(open) !== undefined && open.when === 'merge';
  const ownerOf = (name: string) =>
    names?.held.get(name) ?? (waits ? names?.waiting.get(name) : undefined);
  const { definition } = read;
  if (!definition.ok) add('definition', holdsNote(definition.what, definition.why));
  else if (names) {
    for (const key of definition.terms) {
      if (ownerOf(key) === undefined && key !== own) {
        add('definition', `No term matches “${key}”`);
      }
    }
  }
  // Named as it's seen, so it can be found among them.
  const hidden = read.aliases.filter(({ plain }) => !plain).map(({ name }) => withoutBidi(name));
  for (const name of new Set(hidden)) add('aliases', `“${name}” has an invisible character`);
  for (const alias of read.aliases) {
    const owner = ownerOf(alias.key);
    if (owner !== undefined && owner !== own) add('aliases', `“${alias.name}” is another term`);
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

/** What a field of the dialog holds that dims Save, by the field. */
export type EditField = Exclude<EditNote['about'], 'reading'>;

/** A field that dims Save, and why, or with none (`undefined`), why Save is dimmed besides. */
interface Wrong {
  readonly field: EditField | undefined;
  readonly reason: string;
}

/** The notes of the fields with nothing written where something must be. */
function lackedIn(open: TermText): EditNote[] {
  const notes: EditNote[] = [];
  if (asName(open.term) === '') notes.push({ about: 'term', text: 'Enter a term' });
  if (open.definition.trim() === '') {
    notes.push({ about: 'definition', text: 'Enter a definition' });
  }
  return notes;
}

/** The order of the notes, by what they're about: the fields', then the dialog's own. */
const NOTES_ORDER: readonly EditNote['about'][] = ['term', 'definition', 'aliases', 'reading'];

/** What dims Save, in the fields' order: nothing written where something must be, and the notes. */
function wrongIn(open: EditOpen, notes: readonly EditNote[]): Wrong[] {
  const all = [...lackedIn(open), ...notes];
  return NOTES_ORDER.flatMap((about) =>
    all
      .filter((note) => note.about === about)
      .map(({ text, reason }) => ({
        field: about === 'reading' ? undefined : about,
        reason: reason ?? text,
      })),
  );
}

/**
 * The notes as the dialog shows them, each under its field: `notes`, and once saving has been tried,
 * what a field with nothing written needs, until it holds something.
 */
export function shownNotes(open: EditOpen, notes: readonly EditNote[]): readonly EditNote[] {
  if (!open.tried) return notes;
  return [...lackedIn(open).map((note) => ({ ...note, heard: true })), ...notes];
}

/** Why Save is dimmed, if it is: what a field holds, or lacks, or nothing changed. */
export function saveOff(open: EditOpen, notes: readonly EditNote[]): string | undefined {
  const wrong = wrongIn(open, notes)[0];
  if (wrong) return wrong.reason;
  return !isAdding(open) && unchanged(open) ? 'Nothing changed' : undefined;
}

/** The fields marked as what dims Save: none before saving has been tried. */
export function markedFields(open: EditOpen, notes: readonly EditNote[]): ReadonlySet<EditField> {
  if (!open.tried) return NO_FIELDS;
  return new Set(wrongIn(open, notes).flatMap(({ field }) => (field === undefined ? [] : [field])));
}

const NO_FIELDS: ReadonlySet<EditField> = new Set();

/** Save was pressed while it's dimmed: what dims it marks its field from now on. */
export function saveTried(): void {
  setOpen((open) => (open.tried ? open : { ...open, tried: true }));
}

/** What the main button says: "Save mine" over a conflict, else "Save", or "Add" for a new term. */
export function saveLabel(open: EditOpen): string {
  return open.conflict ? 'Save mine' : wordsOf(open).save;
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
 * The edit as written, as main's asked for it: of the glossary's term; of one that waits, or one to
 * add, to join as its pull request merges or now; or of one whose pull request has merged, to join
 * now.
 */
function editOf(open: EditOpen): TermEdit {
  return {
    key: keyOf(open),
    term: asName(open.term),
    base: open.base,
    definition: open.definition.trim(),
    aliases: aliasesIn(open.aliases),
    waits: waitsOf(open),
  };
}

/** Which pull request the term waits for, or did, and when it joins: none for the glossary's own. */
function waitsOf(open: EditOpen): TermEdit['waits'] {
  if (open.late) return { ...open.late, join: 'now' };
  const pull = offeredPull(open);
  // A new one that joins now is added as it would be anywhere else.
  if (pull === undefined || (open.held === 'none' && open.when === 'now')) return null;
  return { pull, join: open.when };
}

/**
 * Saves the edit as written, as the tab's account, unless Save is dimmed or it's saving: in place
 * of the term as it started, or of theirs after a conflict, or adding it, or adding it back for one
 * deleted.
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
  const notes = editNotes(open, namesFor(open, terms.get(open.tab)));
  if (saveOff(open, notes) !== undefined) {
    saveTried();
    return;
  }
  const edit = editOf(open);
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
      landOnceShown(open.tab, editOf(asked));
      return;
    case 'changed':
      editStore.setState({
        open: {
          ...open,
          ...(outcome.term && nowHeld(outcome.term, open)),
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
      const { reason, details } = failedOf(outcome, asked.login, asked.repository, asked.pull);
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
 * Where `term`, as a conflict found it, is, and by which name: what the dialog, `open`, is an edit
 * of now.
 */
function nowHeld(
  term: TermNow,
  { late }: Pick<EditOpen, 'late'>,
): Pick<EditOpen, 'held' | 'key' | 'term' | 'late'> {
  const waits = late ? 'late' : 'waiting';
  return {
    held: term.waits === true ? waits : 'glossary',
    late: late && term.waits === true ? { ...late, seen: seenOf(term) } : late,
    key: nameKey(term.term),
    term: term.term,
  };
}

/**
 * Why a change to a term failed, as the failure over a dialog's buttons says it: its reason, and
 * GitHub's own words behind Details. `login` is the account it was asked as, of `repository`'s
 * definitions, and `pull` the pull request the term waits for, or was to.
 */
export function failedOf(
  outcome: Extract<EditOutcome, { kind: 'refused' | 'invalid' | 'unreadable' | 'failed' }>,
  login: string | undefined,
  repository: RepoName,
  pull?: number,
): { reason: string | undefined; details: string | undefined } {
  switch (outcome.kind) {
    case 'refused': {
      const where = `${repository.owner}/${repository.name}`;
      return {
        reason: refusedReason(outcome.why, login, where, pull),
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
 * Lands the row of the term `edit` is of in tab `tab`'s Glossary section, once the definitions it
 * shows hold it as saved, as main says they do when it's saved and the file's read again.
 */
function landOnceShown(tab: string, edit: TermEdit): void {
  if (typeof document === 'undefined') return;
  const { key, definition, waits } = edit;
  const added = edit.base === null;
  const shows = () => {
    const known = readTerms(tab)?.terms;
    const held =
      waits?.join === 'merge'
        ? known?.waiting.get(waits.pull)?.find((each) => each.key === key)
        : known?.terms.get(key);
    return held?.definition === definition;
  };
  const go = () => {
    // A new one's row may be anywhere in a glossary's own list: the list goes to it.
    if (added && glossaryOnScreen()?.id === tab) {
      goToAdded(tab, key);
      return;
    }
    requestAnimationFrame(() => {
      const row = document.querySelector(
        `[data-lo-term-row][${TERM_ATTRIBUTE}="${CSS.escape(key)}"]`,
      );
      if (row) land(row);
    });
  };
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
  why: Extract<EditOutcome, { kind: 'refused' }>['why'],
  login: string | undefined,
  where: string,
  pull: number | undefined,
): string {
  const request = pull === undefined ? 'The pull request' : `#${pull}`;
  switch (why) {
    case 'push':
      return `${login ?? 'This account'} doesn’t have push access to ${where}.`;
    case 'rule':
      return `A rule in ${where} blocks it.`;
    case 'changing':
      return 'The glossary kept changing.';
    case 'merged':
      return `${request} has merged.`;
    case 'closed':
      return `${request} is closed.`;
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
