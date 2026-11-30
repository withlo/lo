/**
 * A person's changes to a term in Lo besides an edit, each made as a new store, as an edit is
 * (`edits.ts`): a term locked and unlocked, and one of its suggestions accepted or dismissed.
 */

import { sameDefinition, termOf, withDefinition } from './edits.ts';
import type { Account, Store, StoreTerm } from './store.ts';

/**
 * A suggestion, named by the pull request that offered it, and when. A pull request offers one from
 * its overview at most, and one for each term people added to wait for it, never two at one time.
 */
export interface SuggestionName {
  readonly from: number;
  readonly at: string;
}

/**
 * A change to a term in Lo besides an edit, each with what the reader saw it change: locking it,
 * which means nothing to the workflow, whose next write unlocks it; unlocking it, which dismisses
 * its suggestions, those it had as the reader saw it (`dismissing`); and accepting one of its
 * suggestions, which becomes its definition under its own byline, over the definition the reader saw
 * (`base`), which goes first among its changes; or dismissing one.
 */
export type TermChange =
  | { kind: 'lock' }
  | { kind: 'unlock'; dismissing: readonly SuggestionName[] }
  | { kind: 'accept'; suggestion: SuggestionName; base: string }
  | { kind: 'dismiss'; suggestion: SuggestionName };

/**
 * What a change to a term came to: `changed`, the store with it; `same`, where the store holds it
 * already, so nothing changes, as a lock locked elsewhere or a suggestion dismissed elsewhere; or
 * `stale`, where the term isn't as the reader saw it, with the term as it is now: deleted
 * (`undefined`), the suggestion it accepts gone, its definition changed since, or suggestions an
 * unlock would dismiss unseen.
 */
export type ChangeResult =
  | { kind: 'changed'; store: Store }
  | { kind: 'same' }
  | { kind: 'stale'; term: StoreTerm | undefined };

/** Whether `a` and `b` name the same suggestion. */
function sameSuggestion(a: SuggestionName, b: SuggestionName): boolean {
  return a.from === b.from && a.at === b.at;
}

/** `store` with `change` made to the term `key`, a term's key, by `by`, at `at`. */
export function changeTerm(
  store: Store,
  key: string,
  change: TermChange,
  by: Account,
  at: string,
): ChangeResult {
  const current = store.terms.get(key);
  if (!current) return { kind: 'stale', term: undefined };
  const put = (term: StoreTerm): ChangeResult => {
    const terms = new Map(store.terms);
    terms.set(key, term);
    return { kind: 'changed', store: { ...store, terms } };
  };
  switch (change.kind) {
    case 'lock':
      return current.locked ? { kind: 'same' } : put({ ...current, locked: { by, at } });
    case 'unlock': {
      if (!current.locked) return { kind: 'same' };
      const unseen = current.suggestions.some(
        (each) => !change.dismissing.some((seen) => sameSuggestion(each, seen)),
      );
      if (unseen) return { kind: 'stale', term: current };
      const { locked: _, ...unlocked } = current;
      return put({ ...unlocked, suggestions: [] });
    }
    case 'accept':
    case 'dismiss': {
      const index = current.suggestions.findIndex((each) =>
        sameSuggestion(each, change.suggestion),
      );
      if (index === -1) {
        // Dismissed already, however it went; accepted already, as an answer lost leaves it.
        const accepted =
          current.from === change.suggestion.from && current.at === change.suggestion.at;
        return change.kind === 'dismiss' || accepted
          ? { kind: 'same' }
          : { kind: 'stale', term: current };
      }
      const suggestions = current.suggestions.toSpliced(index, 1);
      if (change.kind === 'dismiss') return put({ ...current, suggestions });
      if (!sameDefinition(current.definition, change.base)) return { kind: 'stale', term: current };
      const offered = current.suggestions[index]!;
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
