// Where a term's commands act: the tab on screen, a pull request's, whose overview shows its terms,
// or a repo's glossary's, which lists every term the repo's definitions hold; and what it shows of
// the term a target names there, with the definitions it's shown with. A term's keys, its menu and
// the palette ask here, so a term does the same in either.

import { activeTab, type PullTab } from '../../tab/window/shared.ts';
import type { GlossaryTab } from '../../tab/contract.ts';
import { storedShown, type Definitions, type ShownTerm } from './definitions.ts';
import { definitionsNow } from './hooks.ts';
import { ignoredKeys, ignoring } from './ignored.ts';
import { repoOf } from './sections.ts';
import { storedTerm, terms, type RepoTerms } from './terms.ts';

/** A tab that shows terms: a pull request's, in its overview, or a repo's glossary's. */
export type TermsTab = PullTab | GlossaryTab;

/** A term in the tab on screen, and what it's shown with there. */
export interface TermHere {
  readonly tab: TermsTab;
  /** The repo it's read in, `owner/repo`, as the lists of terms ignored name it. */
  readonly repo: string;
  /** What the tab shows for it. */
  readonly term: ShownTerm;
  /** The repo's definitions, as the tab has them. */
  readonly terms: RepoTerms;
  /** What a pull request's overview shows of its terms: none in a glossary's tab. */
  readonly definitions: Definitions | undefined;
}

/** The tab on screen, where it shows terms. */
export function termsTab(): TermsTab | undefined {
  const tab = activeTab();
  return tab?.kind === 'pull' || tab?.kind === 'glossary' ? tab : undefined;
}

/**
 * The term `key` names in the tab on screen, by any name it goes by: in a pull request's overview,
 * as it shows it; in a glossary's tab, as the repo's definitions hold it. Nothing where the tab
 * shows no such term.
 */
export function termHere(key: string): TermHere | undefined {
  const tab = termsTab();
  if (!tab) return undefined;
  const repo = repoOf(tab);
  const known = terms.get(tab.id);
  if (tab.kind === 'pull') {
    const definitions = definitionsNow(tab);
    const term = definitions?.of(key);
    return definitions && term && { tab, repo, term, terms: known, definitions };
  }
  if (known.kind !== 'read') return undefined;
  const stored = storedTerm(known.terms, key);
  if (!stored) return undefined;
  const ignored = ignoredKeys(ignoring.shownNow(), repo);
  return { tab, repo, term: storedShown(stored, ignored), terms: known, definitions: undefined };
}
