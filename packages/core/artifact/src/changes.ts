/**
 * A person's changes to a term in Lo besides an edit, each made as a new store, as an edit is
 * (`edits.ts`): one of its suggestions accepted or dismissed.
 */

import { hidesDefinition } from './definitions.ts';
import { sameDefinition, termOf, withDefinition } from './edits.ts';
import type { Store, StoreTerm } from './store.ts';

/**
 * A suggestion, named by the pull request that offered it, and when. A pull request offers one from
 * its overview at most, and one for each term people added to wait for it, never two at one time.
 */
export interface SuggestionName {
  readonly from: number;
  readonly at: string;
}

/**
 * A change to a term in Lo besides an edit, each with what the reader saw it change: accepting one
 * of its suggestions, which becomes its definition under its own byline, over the definition the
 * reader saw (`base`), which goes first among its changes; or dismissing one.
 */
export type TermChange =
  | { kind: 'accept'; suggestion: SuggestionName; base: string }
  | { kind: 'dismiss'; suggestion: SuggestionName };

/**
 * What a change to a term came to: `changed`, the store with it; `same`, where the store holds it
 * already, so nothing changes, as a suggestion dismissed elsewhere; `stale`, where the term isn't as
 * the reader saw it, with the term as it is now: deleted (`undefined`), the suggestion it accepts
 * gone, or its definition changed since; or `refused`, in a sentence, where a suggestion it accepts
 * holds what the reader couldn't see ({@link hidesDefinition}).
 */
export type ChangeResult =
  | { kind: 'changed'; store: Store }
  | { kind: 'same' }
  | { kind: 'stale'; term: StoreTerm | undefined }
  | { kind: 'refused'; message: string };

/** Whether `a` and `b` name the same suggestion. */
function sameSuggestion(a: SuggestionName, b: SuggestionName): boolean {
  return a.from === b.from && a.at === b.at;
}

/** `store` with `change` made to the term `key`, a term's key. */
export function changeTerm(store: Store, key: string, change: TermChange): ChangeResult {
  const current = store.terms.get(key);
  if (!current) return { kind: 'stale', term: undefined };
  const put = (term: StoreTerm): ChangeResult => {
    const terms = new Map(store.terms);
    terms.set(key, term);
    return { kind: 'changed', store: { ...store, terms } };
  };
  const index = current.suggestions.findIndex((each) => sameSuggestion(each, change.suggestion));
  if (index === -1) {
    // Dismissed already, however it went; accepted already, as an answer lost leaves it.
    const accepted = current.from === change.suggestion.from && current.at === change.suggestion.at;
    return change.kind === 'dismiss' || accepted
      ? { kind: 'same' }
      : { kind: 'stale', term: current };
  }
  const suggestions = current.suggestions.toSpliced(index, 1);
  switch (change.kind) {
    case 'dismiss':
      return put({ ...current, suggestions });
    case 'accept': {
      if (!sameDefinition(current.definition, change.base)) return { kind: 'stale', term: current };
      const offered = current.suggestions[index]!;
      if (hidesDefinition(offered.definition)) {
        return { kind: 'refused', message: 'The suggestion holds an invisible character.' };
      }
      const accepted = withDefinition(store, key, {
        definition: offered.definition,
        written: offered.written,
        by: offered.by,
        from: offered.from,
        at: offered.at,
      });
      return put({ ...termOf(accepted, key), suggestions });
    }
    default:
      change satisfies never;
      throw new Error('A change of a term came to nothing known.');
  }
}
