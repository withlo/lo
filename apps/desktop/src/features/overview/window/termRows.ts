// A term's row in an overview's Glossary section, or the repo's glossary's tab, expanded or not:
// whether Expand term can act on a row and Show history on a term in the text, or why not; and Show
// history, which goes from a term in the text, or its card, to its row, expanding the section and
// the row, and lands on it, the tab's history keeping where the reader was so `⌃o` comes back.

import type { TermTarget } from '@lo/ui/commands';
import { closeCards } from '@lo/ui/overview';
import { flushSync } from 'react-dom';

import { activeTab } from '../../tab/window/shared.ts';
import type { ShownTerm } from './definitions.ts';
import { expandedRows } from './expanded.ts';
import { drawnIn, goToTermRow, hereIn } from './follow.ts';
import { inGlossaryReady, showInGlossary } from './glossaries.ts';
import { termHere, termsTab, type TermHere } from './here.ts';
import { GLOSSARY_READING, NO_GLOSSARY, NOTHING_ON_TERM, STORE_TITLE } from './says.ts';
import { openGlossary } from './sections.ts';
import type { RepoTerms } from './terms.ts';

/**
 * Whether the repo's glossary holds `term`, so there's a history of it to show, or why not: it's
 * still being read, the repo has none or it can't be read. One it doesn't hold has none: nothing to
 * say.
 */
export function heldBy(terms: RepoTerms, term: ShownTerm): true | string {
  if (term.stored) return true;
  switch (terms.kind) {
    case 'reading':
      return GLOSSARY_READING;
    case 'none':
      return NO_GLOSSARY;
    case 'unreadable':
      return STORE_TITLE;
    case 'read':
      return '';
    default:
      terms satisfies never;
      return '';
  }
}

/**
 * Whether Expand term can act on `target`, a term's row in the overview's Glossary section or the
 * repo's glossary's tab, or why not. A use of the term in the text has Show history instead:
 * nothing to say there.
 */
export function expandReady(target: TermTarget): true | string {
  if (target.row !== true) return '';
  const found = termHere(target.term);
  return found ? rowReady(found) : '';
}

/**
 * Whether the row of the term `here` expands, or why not: the repo's glossary has been read, or
 * can't be, so what it is there is known, and it's in the list, not the Ignored group, where "Stop
 * ignoring" takes the chevron's place and `⏎` opens nothing.
 */
export function rowReady({ term, terms }: Pick<TermHere, 'term' | 'terms'>): true | string {
  if (term.ignored) return NOTHING_ON_TERM;
  return terms.kind === 'reading' ? GLOSSARY_READING : true;
}

/** Whether a term's menu lists Expand term: on its row, in the list. */
export function expandListed(target: TermTarget): boolean {
  return target.row === true && termHere(target.term)?.term.ignored !== true;
}

/** Whether the row of the term `target` names is expanded, in the tab on screen. */
export function isExpanded(target: TermTarget): boolean {
  const tab = termsTab();
  return tab !== undefined && expandedRows.get(tab.id).has(target.term);
}

/**
 * Expands the row of the term `target` names, or collapses it; with `to`, only to that: `true`
 * expands it, if it isn't, `false` collapses it.
 */
export function turnExpanded(target: TermTarget, to?: boolean): void {
  const tab = termsTab();
  if (!tab) return;
  const rows = expandedRows.get(tab.id);
  const open = to ?? !rows.has(target.term);
  if (open === rows.has(target.term)) return;
  const next = new Set(rows);
  if (open) next.add(target.term);
  else next.delete(target.term);
  expandedRows.set(tab.id, next);
}

/**
 * Whether Show history can act on `target`, a term in the overview's text or its card, or why not:
 * it goes to the term's row, in the overview's Glossary section, or with none there, in the repo's
 * glossary's tab, and the row shows its history only from the repo's glossary. Its row has Expand
 * term instead, and a term the reader ignores has no card or menu: nothing to say there.
 */
export function historyReady(target: TermTarget): true | string {
  if (target.row === true) return '';
  const found = termHere(target.term);
  if (!found?.definitions || found.term.ignored || !drawnIn(found.tab.id)) return '';
  const held = heldBy(found.terms, found.term);
  return held === true && found.term.own === undefined ? inGlossaryReady(target) : held;
}

/**
 * Whether a term's menu lists Show history: on a use of one the repo's glossary may hold, not its
 * row, which has Expand term in its place.
 */
export function historyListed(target: TermTarget): boolean {
  if (target.row === true) return false;
  const found = termHere(target.term);
  return found !== undefined && heldBy(found.terms, found.term) !== '';
}

/**
 * Shows the history of the term `target` names: its card closes, its row expands, and so does the
 * Glossary section if it's collapsed, and the row comes to the top of the screen, lands and takes
 * focus. Run from inside React's commit, as the palette runs a command as it closes, what it
 * expands is drawn only once that's done: it goes there then. With no row in the overview, it's
 * shown in the repo's glossary's tab, as Show in glossary shows it.
 */
export function showHistory(target: TermTarget): void {
  const tab = activeTab();
  const overview = tab?.kind === 'pull' ? drawnIn(tab.id) : undefined;
  if (tab?.kind !== 'pull' || !overview) return;
  closeCards();
  const here = hereIn(overview);
  const key = target.term;
  if (termHere(key)?.term.own === undefined) {
    void showInGlossary(target);
    return;
  }
  const rows = expandedRows.get(tab.id);
  const expanding = !rows.has(key);
  if (expanding) flushSync(() => expandedRows.set(tab.id, new Set([...rows, key])));
  const opened = openGlossary(tab, overview);
  const go = () => goToTermRow(overview, key, here);
  if (expanding || opened) queueMicrotask(go);
  else go();
}
