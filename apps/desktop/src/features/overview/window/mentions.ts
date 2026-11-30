// The names Lo finds in an overview's text: those the repo's definitions' terms go by, and those of
// the terms that wait for its pull request. Made once for each file of the definitions read, and
// once with what waits for a pull request, since they take a while to make at the store's limits.

import { termNames, type TermName, type TermNames } from '@lo/ui/overview';

import type { WaitingTerm } from '../jobs.ts';
import type { Definitions } from './definitions.ts';
import type { Terms } from './terms.ts';

const made = new WeakMap<Terms, TermNames>();
const madeWith = new WeakMap<readonly WaitingTerm[], TermNames>();

function* namesOf(
  terms: Iterable<{
    readonly key: string;
    readonly term: string;
    readonly aliases: readonly string[];
  }>,
): Generator<TermName> {
  for (const { key, term, aliases } of terms) {
    yield [term, key];
    for (const alias of aliases) yield [alias, key];
  }
}

/**
 * The names Lo finds in an overview's text with `definitions`: the repo's terms', and what waits for
 * its pull request: a name both have is the repo's. Each names the row the overview's glossary has
 * for it, if it has one. None while they aren't read.
 */
export function namesIn(definitions: Pick<Definitions, RowsOf>): TermNames | undefined {
  const { terms, waiting } = definitions;
  if (terms.kind !== 'read') return undefined;
  const names = namesWith(terms.terms, waiting);
  const rows = rowsOf(definitions);
  return rows.size === 0 ? names : { ...names, rows };
}

type RowsOf = 'terms' | 'waiting' | 'marked' | 'rest';

/** The key of the row of each term `definitions`' glossary lists by another of its names. */
function rowsOf({ marked, rest }: Pick<Definitions, RowsOf>): Map<string, string> {
  const listed = [...marked, ...rest];
  const keys = new Set(listed.map((term) => term.key));
  const rows = new Map<string, string>();
  for (const { key, stored, waiting } of listed) {
    const named = (stored ?? waiting)?.key;
    if (named !== undefined && !keys.has(named) && !rows.has(named)) rows.set(named, key);
  }
  return rows;
}

/** The names of `terms` and `waiting`: the same object each time for the same ones. */
function namesWith(terms: Terms, waiting: readonly WaitingTerm[]): TermNames {
  const kept = waiting.length === 0 ? made.get(terms) : madeWith.get(waiting);
  if (kept) return kept;
  const own = termNames(
    (function* () {
      yield* namesOf(terms.terms.values());
      yield* namesOf(waiting);
    })(),
  );
  if (waiting.length === 0) made.set(terms, own);
  else madeWith.set(waiting, own);
  return own;
}
