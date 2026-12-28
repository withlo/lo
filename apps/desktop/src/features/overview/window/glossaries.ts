// A repo's glossary, in a tab of its own, in the window: what it lists, every term the repo's
// definitions hold by name, those the reader ignores in the Ignored group at the end, each filtered
// by the words in its field as they're typed, by term, alias and definition; the row the keyboard
// is on, and moving it; the field, which `/` goes to and `⌘⌫` empties; Next suggestion; `g l`,
// which shows a pull request's repo's glossary; and Show in glossary, which goes from a term in an
// overview to its row here, expanded and landed on, leaving a place in this tab's history that's
// the pull request's tab, so `⌃o` goes back.

import { bringBack, reveal } from '@lo/ui';
import type { TermTarget } from '@lo/ui/commands';

import { registry } from '../../../window/commands/registry.ts';
import { settingNow } from '../../settings/window/shared.ts';
import type { GlossaryTab } from '../../tab/contract.ts';
import { activeTab, pullOf, tabState } from '../../tab/window/shared.ts';
import type { StoreState } from '../contract.ts';
import type { StoredTerm } from '../jobs.ts';
import { on } from '../settings.ts';
import { byName, storedShown, type ShownTerm } from './definitions.ts';
import { expandedRows } from './expanded.ts';
import { termHere, termsTab } from './here.ts';
import { ignoredKeys, ignoring } from './ignored.ts';
import { main } from './main.ts';
import { GLOSSARY_READING, NO_GLOSSARY, OFFLINE } from './says.ts';
import { repoOf } from './sections.ts';
import {
  given,
  isOffline,
  listable,
  storeStates,
  terms,
  type RepoTerms,
  type StoreFailure,
  type Terms,
} from './terms.ts';

/** What each glossary's tab filters its terms by, as written in its field. */
export const filters = tabState<string>(() => '');

/**
 * The row the keyboard is on in each glossary's tab, by its term's key, and its place in the rows
 * the keyboard reaches as it was put there: a row that leaves, deleted, ignored or filtered out,
 * leaves the keyboard on the one that takes its place.
 */
export const cursors = tabState<{ readonly key: string; readonly at: number } | undefined>(
  () => undefined,
);

/** Whether each glossary's tab's Ignored group is open: closed each time the tab is drawn. */
export const groupsOpen = tabState<boolean>(() => false);

/** What a glossary's tab lists, from the repo's definitions. */
export interface GlossaryList {
  /** Every term the definitions hold. */
  readonly count: number;
  /** How many suggestions the terms in the list have, those ignored left out. */
  readonly suggestions: number;
  /** The terms the filter matches, by name, but those ignored. */
  readonly listed: readonly ShownTerm[];
  /** The terms the filter matches that the reader ignores, by name, for the Ignored group. */
  readonly ignored: readonly ShownTerm[];
}

/** `text` as the filter compares it: lower case, each run of white space one space. */
function folded(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Whether `stored` matches `filter`, as written in the field: by its term, an alias or its definition. */
export function matches(stored: StoredTerm, filter: string): boolean {
  const words = folded(filter);
  if (words === '') return true;
  return [stored.term, ...stored.aliases, stored.definition].some((text) =>
    folded(text).includes(words),
  );
}

/**
 * What a glossary's tab lists of `known`, a repo's definitions, with the terms ignored by any of
 * the names in `ignored` in their group, filtered by `filter`.
 */
export function listOf(known: Terms, ignored: ReadonlySet<string>, filter: string): GlossaryList {
  const all = [...known.terms.values()].map((stored) => storedShown(stored, ignored));
  const shown = all.filter((term) => term.stored && matches(term.stored, filter)).toSorted(byName);
  return {
    count: all.length,
    suggestions: all
      .filter((term) => !term.ignored)
      .reduce((sum, term) => sum + (term.stored?.suggestions.length ?? 0), 0),
    listed: shown.filter((term) => !term.ignored),
    ignored: shown.filter((term) => term.ignored),
  };
}

/** The keys of the rows the keyboard reaches: the list's, then the group's while it's `open`. */
export function reachable(list: GlossaryList, open: boolean): string[] {
  return [...list.listed, ...(open ? list.ignored : [])].map((term) => term.key);
}

/**
 * The row the keyboard is on of `keys`, the rows it reaches, from `cursor`: its row, while it's
 * there; else the one that took its place, or the last; else, with none put, the first.
 */
export function cursorIn(
  keys: readonly string[],
  cursor: { readonly key: string; readonly at: number } | undefined,
): string | undefined {
  if (cursor === undefined) return keys[0];
  if (keys.includes(cursor.key)) return cursor.key;
  return keys[Math.min(cursor.at, keys.length - 1)];
}

/** The row `by` rows on from `from` of `keys`, staying put at the ends. */
export function stepIn(keys: readonly string[], from: string | undefined, by: number): string {
  const at = from === undefined ? -1 : keys.indexOf(from);
  const next = at < 0 ? (by > 0 ? 0 : keys.length - 1) : at + by;
  return keys[Math.max(0, Math.min(keys.length - 1, next))] ?? '';
}

/**
 * The next term after `from` of `list` that has a suggestion, round the end: in the list, not the
 * Ignored group, whatever the filter hides, of `all`, the terms by name.
 */
export function nextWithSuggestion(
  all: readonly ShownTerm[],
  from: string | undefined,
): string | undefined {
  const offered = all.filter((term) => !term.ignored && (term.stored?.suggestions.length ?? 0) > 0);
  if (offered.length === 0) return undefined;
  const at = from === undefined ? -1 : all.findIndex((term) => term.key === from);
  const after = offered.find((term) => all.indexOf(term) > at);
  return (after ?? offered[0])?.key;
}

/**
 * Whether what's known of the definitions is for a glossary's tab to show, as main last said them,
 * `state`: what another account's read found isn't ({@link given}).
 */
function shows(known: RepoTerms, state: StoreState | undefined): boolean {
  const said = known.kind === 'read' ? known : state;
  return said === undefined || given(said);
}

/** Whether a glossary's tab says that the repo has no definitions, as main last said them, `state`. */
export function hasNone(known: RepoTerms, state: StoreState | undefined): boolean {
  return known.kind === 'none' && shows(known, state);
}

/**
 * Why a glossary's tab can't list the definitions, where it can't, read or not, as main last said
 * them, `state`.
 */
export function failureOf(
  known: RepoTerms,
  state: StoreState | undefined,
): StoreFailure | undefined {
  if (known.kind === 'unreadable' && known.why.kind === 'problem') return known.why;
  if (shows(known, state)) return known.kind === 'unreadable' ? known.why : undefined;
  const problem = known.kind === 'read' ? known.problem : state?.problem;
  return problem ? { kind: 'problem', problem } : undefined;
}

/** The glossary's tab on screen, if it's on screen. */
export function glossaryOnScreen(): GlossaryTab | undefined {
  const tab = activeTab();
  return tab?.kind === 'glossary' ? tab : undefined;
}

/**
 * The list last made for a key's command, with what it was made of: each key asks several times,
 * and a list of the store's 5,000 terms takes a while to make and sort.
 */
let made:
  | {
      readonly tab: string;
      readonly known: Terms;
      readonly ignored: string;
      readonly filter: string;
      readonly list: GlossaryList;
      readonly keys: { readonly open: boolean; readonly keys: string[] } | undefined;
    }
  | undefined;

/** What a glossary's tab lists now, while its repo's definitions are read. */
export function listNow(tab: GlossaryTab): GlossaryList | undefined {
  return madeNow(tab)?.list;
}

/** The list glossary tab `tab` shows now, made again only as what it's made of changes. */
function madeNow(tab: GlossaryTab): NonNullable<typeof made> | undefined {
  const known = listable(terms.get(tab.id));
  if (!known) return undefined;
  const ignored = ignoredKeys(ignoring.shownNow(), repoOf(tab));
  const filter = filters.get(tab.id);
  const named = [...ignored].join('\n');
  if (
    made?.tab === tab.id &&
    made.known === known &&
    made.ignored === named &&
    made.filter === filter
  ) {
    return made;
  }
  made = {
    tab: tab.id,
    known,
    ignored: named,
    filter,
    list: listOf(known, ignored, filter),
    keys: undefined,
  };
  return made;
}

/** The keys of the rows the keyboard reaches in glossary tab `tab` now. */
function keysNow(tab: GlossaryTab): string[] {
  const now = madeNow(tab);
  if (!now) return [];
  const open = groupsOpen.get(tab.id);
  if (now.keys?.open === open) return now.keys.keys;
  const keys = reachable(now.list, open);
  made = { ...now, keys: { open, keys } };
  return keys;
}

/** The row the keyboard is on in glossary tab `tab` now, if it lists one. */
export function cursorNow(tab: GlossaryTab): string | undefined {
  return cursorIn(keysNow(tab), cursors.get(tab.id));
}

/** The list of the glossary's tab drawn now, and its field, which keys give focus to. */
let drawn:
  | {
      readonly tab: string;
      readonly list: () => HTMLElement | null;
      readonly field: () => HTMLInputElement | null;
    }
  | undefined;

/** Terms to land on in glossaries' tabs as they're drawn with them, by the tab's id. */
const landing = new Map<string, string>();

/** How long going to a row waits for it to be drawn, at most. */
const LAND_WAIT = 10_000;

/** Says glossary tab `tab`'s list and its field are drawn, until the returned function. */
export function setDrawn(
  tab: string,
  list: () => HTMLElement | null,
  field: () => HTMLInputElement | null,
): () => void {
  const own = { tab, list, field };
  drawn = own;
  return () => {
    if (drawn === own) drawn = undefined;
  };
}

/** The id of the row of the term `key` in glossary tab `tab`, for the list's active descendant. */
export function rowId(tab: string, key: string): string {
  return `lo-glossary-${tab}-${encodeURIComponent(key)}`;
}

/** The row of the term `key` in glossary tab `tab`'s list drawn now. */
function rowElement(tab: string, key: string): HTMLElement | null {
  return drawn?.tab === tab ? document.getElementById(rowId(tab, key)) : null;
}

/**
 * Puts the keyboard on the row of the term `key` in glossary tab `tab`, where it is on screen, and
 * gives its list focus: a click on it.
 */
export function putCursor(tab: string, key: string): void {
  const keys = (() => {
    const shown = glossaryOnScreen();
    return shown?.id === tab ? keysNow(shown) : [];
  })();
  cursors.set(tab, { key, at: Math.max(0, keys.indexOf(key)) });
  const list = drawn?.tab === tab ? drawn.list() : null;
  if (list && document.activeElement !== list) list.focus({ preventScroll: true });
}

/**
 * Puts the keyboard on the row of the term `key` in glossary tab `tab`, as {@link putCursor} does,
 * and brings it into view.
 */
function moveCursor(tab: string, key: string): void {
  putCursor(tab, key);
  const row = rowElement(tab, key);
  if (row) reveal(row);
}

/** Why the glossary's keys can't move, or `true`. */
export function canMove(): true | string {
  const tab = glossaryOnScreen();
  if (!tab) return 'Open the glossary first';
  return keysNow(tab).length > 0 ? true : 'No terms to move to';
}

/** `j` and `k`, PgDn and PgUp: `by` rows on, staying put at the ends. */
export function move(by: number): void {
  const tab = glossaryOnScreen();
  if (!tab) return;
  const keys = keysNow(tab);
  if (keys.length === 0) return;
  moveCursor(tab.id, stepIn(keys, cursorNow(tab), by));
}

/** `g g` and `G`: the first row, or the last. */
export function moveToEnd(end: 'first' | 'last'): void {
  const tab = glossaryOnScreen();
  if (!tab) return;
  const keys = keysNow(tab);
  const key = end === 'first' ? keys[0] : keys.at(-1);
  if (key !== undefined) moveCursor(tab.id, key);
}

/** How many rows a page is in the list drawn now: as many as its pane shows, one at least. */
export function pageRows(): number {
  const list = drawn?.list();
  const row = list?.querySelector<HTMLElement>('[data-lo-term-row]');
  const pane = list?.closest<HTMLElement>('[data-lo-page-body]');
  if (!row || !pane || row.offsetHeight === 0) return 10;
  return Math.max(1, Math.floor(pane.clientHeight / row.offsetHeight) - 1);
}

/**
 * What a key in a glossary's tab acts on: the row the keyboard is on, if there's one, saying what
 * brings that back where it's scrolled out of sight.
 */
export function cursorTarget(tab: string): TermTarget | { kind: 'none' } {
  const shown = glossaryOnScreen();
  const key = shown?.id === tab ? cursorNow(shown) : undefined;
  if (key === undefined) return { kind: 'none' };
  const row = rowElement(tab, key);
  const line = row ? bringBack(row) : undefined;
  return { kind: 'term', term: key, row: true, onTerm: true, ...(line && { away: { line } }) };
}

/** `/` and `⌘F`: to the field, with what it holds selected. */
export function focusFilter(): void {
  const field = drawn?.field();
  if (!field) return;
  field.focus();
  field.select();
}

/** Whether the field is there for `/` to go to, with terms to filter. */
export function canFilter(): true | string {
  const tab = glossaryOnScreen();
  if (!tab) return 'Open the glossary first';
  return listNow(tab) ? true : whyNoList(tab);
}

/** Why glossary tab `tab` lists nothing, as what acts on its list refuses. */
function whyNoList(tab: GlossaryTab): string {
  if (!settingNow(on)) return 'Overviews are off';
  const [known, state] = [terms.get(tab.id), storeStates.get(tab.id)];
  if (hasNone(known, state)) return NO_GLOSSARY;
  return failureOf(known, state) ? 'The glossary can’t be read' : GLOSSARY_READING;
}

/** Whether there's a filter for Clear filter to empty, or why not. */
export function canClearFilter(): true | string {
  const tab = glossaryOnScreen();
  if (!tab) return 'Open the glossary first';
  return filters.get(tab.id) === '' ? 'Nothing to clear' : true;
}

/** Empties the filter of glossary tab `tab`, the one on screen unless it says. */
export function clearFilter(tab = glossaryOnScreen()?.id): void {
  if (tab === undefined) return;
  filters.set(tab, '');
}

/** Whether a term has a suggestion for Next suggestion to go to, or why not. */
export function canNextSuggestion(): true | string {
  const tab = glossaryOnScreen();
  if (!tab) return 'Open the glossary first';
  const list = listNow(tab);
  if (!list) return whyNoList(tab);
  return list.suggestions > 0 ? true : 'No suggestions';
}

/**
 * Next suggestion: the next term after the keyboard's that has one, round the end, expanded and
 * landed on, the filter cleared where it hides it.
 */
export function nextSuggestion(): void {
  const tab = glossaryOnScreen();
  const known = tab && listable(terms.get(tab.id));
  if (!tab || !known) return;
  const ignored = ignoredKeys(ignoring.shownNow(), repoOf(tab));
  const all = listOf(known, ignored, '').listed;
  const key = nextWithSuggestion(all, cursorNow(tab));
  if (key === undefined) return;
  const stored = known.terms.get(key);
  if (stored && !matches(stored, filters.get(tab.id))) filters.set(tab.id, '');
  expand(tab.id, key);
  goTo(tab.id, key);
}

/**
 * Goes to the row of `key`, a term just added to glossary tab `tab`'s glossary, as a jump does, the
 * filter cleared where it hides it.
 */
export function goToAdded(tab: string, key: string): void {
  const stored = listable(terms.get(tab))?.terms.get(key);
  if (!stored) return;
  if (!matches(stored, filters.get(tab))) filters.set(tab, '');
  goTo(tab, key);
}

/**
 * Puts the keyboard on the row of the term `key` in glossary tab `tab` and lands on it, once it's
 * drawn: at once where it is, else as the tab draws it, as after its filter is cleared, or as it's
 * first shown.
 */
function goTo(tab: string, key: string): void {
  cursors.set(tab, { key, at: 0 });
  landing.set(tab, key);
  setTimeout(() => {
    if (landing.get(tab) === key) landing.delete(tab);
  }, LAND_WAIT);
  landWhenDrawn(tab);
}

/** Expands the row of the term `key` in tab `tab`, if it isn't. */
function expand(tab: string, key: string): void {
  const rows = expandedRows.get(tab);
  if (!rows.has(key)) expandedRows.set(tab, new Set([...rows, key]));
}

/** A row's `l` and `h`: whether it would expand, or collapse, the row `target` names. */
export function turnReady(target: TermTarget, open: boolean): true | string {
  const tab = glossaryOnScreen();
  if (!tab || target.row !== true) return '';
  const here = termHere(target.term);
  if (!here || here.term.ignored) return '';
  return expandedRows.get(tab.id).has(here.term.key) === open ? '' : true;
}

/** `l` and `h`: expands the row `target` names, or collapses it. */
export function turnRow(target: TermTarget, open: boolean): void {
  const tab = glossaryOnScreen();
  if (!tab || turnReady(target, open) !== true) return;
  const rows = expandedRows.get(tab.id);
  const next = new Set(rows);
  if (open) next.add(target.term);
  else next.delete(target.term);
  expandedRows.set(tab.id, next);
}

/** What a dimmed `g l` says while what it needs is still being read. */
const CHECKING = 'Checking…';

/**
 * Whether `g l` can show a glossary: a glossary's tab shows itself; a pull request's tab, its
 * repo's, once it acts as an account. Or why not.
 */
export function canShowGlossary(): true | string {
  const tab = activeTab();
  if (tab?.kind === 'glossary') return true;
  if (tab?.kind !== 'pull') return 'Open a pull request first';
  const acting = pullOf(tab.id)?.acting;
  if (acting === null || acting === undefined) return CHECKING;
  return acting.kind === 'account' ? true : 'Sign in to open the glossary';
}

/** `g l`: shows the glossary of the repo of the tab on screen, in its tab. */
export async function showGlossary(): Promise<void> {
  const tab = activeTab();
  if (!tab || canShowGlossary() !== true) return;
  await main()
    .showGlossary({ id: tab.id })
    .catch((error: unknown) => console.error('Lo couldn’t show the glossary:', error));
}

/**
 * Whether Show in glossary can act on the term `target` names, in the overview on screen, or why
 * not: the repo's glossary has to hold it, and the tab act as an account, as the glossary's tab
 * does. One it doesn't hold has nothing to show there, or to say.
 */
export function inGlossaryReady(target: TermTarget): true | string {
  const tab = termsTab();
  if (tab?.kind !== 'pull') return '';
  const here = termHere(target.term);
  if (!here) return '';
  const acting = pullOf(tab.id)?.acting;
  if (acting === null || acting === undefined) return CHECKING;
  if (acting.kind !== 'account') return 'Sign in to open the glossary';
  switch (here.terms.kind) {
    case 'reading':
      return 'Reading glossary…';
    case 'none':
      return 'This repo has no glossary';
    case 'unreadable':
      return isOffline(here.terms) ? OFFLINE : 'The glossary can’t be read';
    case 'read':
      break;
    default:
      here.terms satisfies never;
      return 'Reading glossary…';
  }
  // A term the glossary doesn't hold isn't in it to show.
  return here.term.stored === undefined ? '' : true;
}

/**
 * Whether a term's menu lists Show in glossary: anywhere but in the glossary's tab, on one the
 * repo's glossary may hold.
 */
export function inGlossaryListed(target: TermTarget): boolean {
  if (termsTab()?.kind !== 'pull') return false;
  const here = termHere(target.term);
  return here !== undefined && (here.term.stored !== undefined || here.terms.kind !== 'read');
}

/**
 * Show in glossary: shows the glossary's tab of the repo of the pull request on screen, clears its
 * filter, expands the term's row and lands on it, once it's drawn. That tab's history gets a place
 * that's the pull request's tab first, so `⌃o` goes back to it.
 */
export async function showInGlossary(target: TermTarget): Promise<void> {
  const tab = termsTab();
  const here = termHere(target.term);
  const key = here?.term.stored?.key;
  if (tab?.kind !== 'pull' || !here || key === undefined || inGlossaryReady(target) !== true) {
    return;
  }
  let id: string;
  try {
    id = await main().showGlossary({ id: tab.id });
  } catch (error) {
    console.error('Lo couldn’t show the glossary:', error);
    return;
  }
  registry().history.recordIn(id, { view: 'tab', at: { kind: 'tab', tab: tab.id } });
  filters.set(id, '');
  // A term the reader ignores is in the Ignored group, which opens for it; any other expands.
  if (here.term.ignored) groupsOpen.set(id, true);
  else expand(id, key);
  goTo(id, key);
}

/** Whether glossary tab `tab` is waiting to land on a row as it's drawn. */
export function landingIn(tab: string): boolean {
  return landing.has(tab);
}

/**
 * Lands on the row Show in glossary went to in glossary tab `tab`, if it's waiting and the row is
 * drawn now, as the tab draws its rows.
 */
export function landWhenDrawn(tab: string): void {
  const key = landing.get(tab);
  if (key === undefined || drawn?.tab !== tab || !rowElement(tab, key)) return;
  landing.delete(tab);
  putCursor(tab, key);
  requestAnimationFrame(() => {
    const row = rowElement(tab, key);
    if (row) reveal(row, { block: 'start' });
  });
}
