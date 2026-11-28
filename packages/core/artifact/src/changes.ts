/**
 * A person's changes to a term in Lo besides an edit, each made as a new store, as an edit is
 * (`edits.ts`): a term locked and unlocked, and one of its suggestions accepted or dismissed.
 */

import { termOf, withDefinition } from './edits.ts';
import type { Account, Store, StoreTerm } from './store.ts';

/**
 * A change to a term in Lo besides an edit: locking it, so merged pull requests only suggest
 * changes to it; unlocking it, which settles its suggestions, since only a locked term holds any;
 * and accepting one of its suggestions, which becomes its definition under its own byline, the one
 * it replaces first among its changes, or dismissing one. A suggestion is named by the pull request
 * that offered it, which offers one at most, and when.
 */
export type TermChange =
  | { kind: 'lock' | 'unlock' }
  | { kind: 'accept' | 'dismiss'; suggestion: { from: number; at: string } };

/**
 * What a change to a term came to: `changed`, the store with it; `same`, where the store holds it
 * already, so nothing changes, as a suggestion dismissed elsewhere; or `gone`, where what it
 * changes isn't there: the term, deleted (`undefined`), or the suggestion it accepts, with the term
 * as it is now.
 */
export type ChangeResult =
  | { kind: 'changed'; store: Store }
  | { kind: 'same' }
  | { kind: 'gone'; term: StoreTerm | undefined };

/** `store` with `change` made to the term `key`, a term's key, by `by`, at `at`. */
export function changeTerm(
  store: Store,
  key: string,
  change: TermChange,
  by: Account,
  at: string,
): ChangeResult {
  const current = store.terms.get(key);
  if (!current) return { kind: 'gone', term: undefined };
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
      const { locked: _, ...unlocked } = current;
      return put({ ...unlocked, suggestions: [] });
    }
    case 'accept':
    case 'dismiss': {
      const { from } = change.suggestion;
      const index = current.suggestions.findIndex(
        (each) => each.from === from && each.at === change.suggestion.at,
      );
      if (index === -1) {
        // Dismissed already, however it went; accepted already, as an answer lost leaves it.
        const accepted = current.from === from && current.at === change.suggestion.at;
        return change.kind === 'dismiss' || accepted
          ? { kind: 'same' }
          : { kind: 'gone', term: current };
      }
      const suggestions = current.suggestions.toSpliced(index, 1);
      if (change.kind === 'dismiss') return put({ ...current, suggestions });
      const offered = current.suggestions[index]!;
      const accepted = withDefinition(store, key, {
        definition: offered.definition,
        written: 'agent',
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
