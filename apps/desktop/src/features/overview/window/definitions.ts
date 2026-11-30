// Which definition an overview shows for each term: the repository's, from its definitions, for
// every term they hold; the one that waits for the pull request to merge, which people added from
// it, or that still does once it has merged, until it's known whether it joined them, or as it
// didn't; the overview's own for a term neither holds, and for one it suggests another definition
// of, which shows over the repository's; and the overview's own for every term while the repository
// has none, or Lo can't read them. While the pull request is open, what it suggests follows the
// repository's definitions as they are now; once it has merged, the suggestions they still hold. A
// term the reader ignores, by its name or an alias, is still listed, and still counts, but is drawn
// as plain text. A plain function of the overview, the definitions, the pull request and the terms
// ignored, tested alone; the views draw what it says.

import {
  STORE_LIMITS,
  type Account,
  type Definition,
  type GlossaryEntry,
  type Origin,
  type OverviewBlock,
} from '@lo/artifact';

import type { PullState } from '../../tab/contract.ts';
import type { StoredTerm, WaitingTerm } from '../jobs.ts';
import { entryKey } from '../settings.ts';
import { nameKey, storedTerm, type RepoTerms, type Terms } from './terms.ts';

/** Who wrote a definition, where it came from, and when, as the repository's definitions say. */
export interface TermByline {
  written: StoredTerm['written'];
  by: Account;
  from: Origin;
  /** When, as an RFC 3339 time in UTC. */
  at: string;
}

/**
 * What a term is in an overview:
 *
 * - `glossary`: the repository's definitions hold it;
 * - `own`: only the overview defines it;
 * - `waiting`: people added it from the pull request, for when it merges;
 * - `unsettled`: people added it from the pull request, which merged, and it isn't known yet whether
 *   it joined the repository's definitions, as they don't hold it as last read;
 * - `late`: people added it from the pull request, which merged without it joining the repository's
 *   definitions as they wrote it: they don't hold it, or hold another definition of it;
 * - `suggestion`: the repository's definitions hold it, and the overview, or who added it from the
 *   pull request, defines it another way, which becomes a suggestion as the pull request merges;
 *   and one the overview marks so, while they're still being read.
 */
export type TermKind = 'glossary' | 'own' | 'waiting' | 'unsettled' | 'late' | 'suggestion';

/**
 * What an overview shows for a term:
 *
 * - `key`: the key the overview names it by;
 * - `name`: its name as the overview's glossary writes it, else as the repository's definitions do;
 * - `kind`: what it is there;
 * - `blocks`: the definition that shows, to draw;
 * - `stored`: the repository's entry for it, when they hold it, under its name or an alias: who
 *   wrote it, its suggestions and earlier definitions. A suggestion shows its definition too, and
 *   so does one that's `late`;
 * - `waiting`: the entry that waits for the pull request, merged or not, whose definition shows;
 * - `byline`: who wrote the repository's definition of it, where that shows;
 * - `own`: the overview's own entry, when its glossary defines it;
 * - `ignored`: the reader ignores it, by any name it goes by (`namesOf`): it's plain text.
 */
export interface ShownTerm {
  key: string;
  name: string;
  kind: TermKind;
  blocks: OverviewBlock[];
  stored: StoredTerm | undefined;
  waiting: WaitingTerm | undefined;
  byline: TermByline | undefined;
  own: Definition | undefined;
  ignored: boolean;
}

/** The names a term goes by, as a list of the terms the reader ignores names it. */
export interface TermNames {
  /**
   * The name a list writes it by: the repository's for it, where their definitions hold it, so
   * every overview's use of it matches; else the overview's.
   */
  readonly name: string;
  /** The others it goes by: its aliases, and the overview's own name and key for it. */
  readonly also: readonly string[];
}

/** The names `term` goes by: its own, and the others. */
export function namesOf(
  term: Pick<ShownTerm, 'key' | 'name' | 'stored'> & Partial<Pick<ShownTerm, 'waiting'>>,
): TermNames {
  const held = term.stored ?? term.waiting;
  const name = held?.term ?? term.name;
  const seen = new Set([entryKey(name)]);
  const also: string[] = [];
  for (const each of [term.name, term.key, ...(held ? [held.key, ...held.aliases] : [])]) {
    const key = entryKey(each);
    if (key === '' || seen.has(key)) continue;
    seen.add(key);
    also.push(each);
  }
  return { name, also };
}

/** Whether `names` holds a name a list holds, by the list's entries' keys (`entryKey`). */
export function ignoredBy(keys: ReadonlySet<string>, names: TermNames): boolean {
  return [names.name, ...names.also].some((name) => keys.has(entryKey(name)));
}

/**
 * The definitions an overview shows:
 *
 * - `of`: what it shows for the term `key` names, a term in its text or its glossary, or nothing
 *   when neither the overview nor the repository's definitions define it, so it's plain text;
 * - `marked`: the terms of its glossary it suggests another definition of, and those that wait, or
 *   didn't join, by name, and `rest`, the others, by name, as its Glossary section lists them;
 * - `suggests`: how many definitions it suggests;
 * - `waits`: how many terms wait for the pull request to merge, or, merged, may have joined, and
 *   `late`, how many didn't join as it did;
 * - `joined`: how many that waited joined the repository's definitions as it merged;
 * - `waiting`: the terms that wait for the pull request, or didn't join as it merged
 *   ({@link waitingFor});
 * - `terms`: the repository's definitions, as far as the window knows: when they aren't `read`,
 *   every definition shown is the overview's own, and this says why;
 * - `subject`: what the overview is of;
 * - `entry`: the overview's glossary's entry the key names, as it's written, if it has one.
 */
export interface Definitions {
  of(key: string): ShownTerm | undefined;
  entry(key: string): GlossaryEntry | undefined;
  marked: ShownTerm[];
  rest: ShownTerm[];
  suggests: number;
  waits: number;
  late: number;
  joined: number;
  waiting: readonly WaitingTerm[];
  terms: RepoTerms;
  subject: Subject;
}

/**
 * What an overview is of: a pull request, or the stack it's a layer of, each by the pull request on
 * screen, its number and its state, for the terms that wait for that one; `undefined` until it's
 * known, when it's taken as open but nothing is taken to wait for it.
 */
export interface Subject {
  readonly kind: 'pull' | 'stack';
  readonly number: number;
  readonly state: PullState | undefined;
}

/** No term ignored. */
const NONE: ReadonlySet<string> = new Set();

/** Nothing that waits, the same list each time. */
const NOTHING_WAITS: readonly WaitingTerm[] = [];

/** Of each list of the terms that wait for a pull request, those that didn't join as it merged. */
const late = new WeakMap<readonly WaitingTerm[], readonly WaitingTerm[]>();

/**
 * Whether what still waits in `terms` for the pull request `subject` is of, which has merged, didn't
 * join them, as a read of them since says.
 */
export function isLate(terms: RepoTerms, subject: Pick<Subject, 'number' | 'state'>): boolean {
  return terms.kind === 'read' && subject.state === 'merged' && terms.merged === subject.number;
}

/** Of `waiting`, the terms that wait in `terms`, those they don't hold as they're written. */
function notJoined(terms: Terms, waiting: readonly WaitingTerm[]): readonly WaitingTerm[] {
  const kept = late.get(waiting);
  if (kept) return kept;
  const left = waiting.filter((each) => {
    const held = storedTerm(terms, each.key);
    return !held || !sameDefinition(each.definition, held.definition);
  });
  const list = left.length === waiting.length ? waiting : left;
  late.set(waiting, list);
  return list;
}

/**
 * The terms that wait for the pull request `subject` is of, of `terms`: while it's open; once it
 * has merged, those that still do as last read, until a read of the definitions says which didn't
 * join ({@link isLate}), and then those. None on one closed, or not known yet, or merged with
 * definitions kept from before, which may have had them join since. The same list for as long as
 * the definitions are the same.
 */
export function waitingFor(
  terms: RepoTerms,
  subject: Pick<Subject, 'number' | 'state'>,
): readonly WaitingTerm[] {
  const { number, state } = subject;
  if (terms.kind !== 'read' || state === undefined || state === 'closed') return NOTHING_WAITS;
  if (state === 'merged' && terms.saved) return NOTHING_WAITS;
  const waiting = terms.terms.waiting.get(number) ?? NOTHING_WAITS;
  return isLate(terms, subject) ? notJoined(terms.terms, waiting) : waiting;
}

/**
 * The definitions an overview shows: its glossary's items, `glossary`, as its tree holds them, with
 * `entries`, the same as written, which the repository's definitions are compared with; the
 * repository's definitions, `terms`; what the overview is of, `subject`; and the terms the reader
 * ignores, `ignored`, by the keys (`entryKey`) of the entries of the list that applies in its repo.
 */
export function definitionsOf(
  glossary: readonly Definition[],
  entries: readonly GlossaryEntry[],
  terms: RepoTerms,
  subject: Subject,
  ignored: ReadonlySet<string> = NONE,
): Definitions {
  const store = terms.kind === 'read' ? terms.terms : undefined;
  const isSettled = isLate(terms, subject);
  const addedAs = isSettled ? 'late' : subject.state === 'merged' ? 'unsettled' : 'waiting';
  const waits = waitingFor(terms, subject);
  const written = new Map<string, GlossaryEntry>();
  for (const entry of entries) if (!written.has(entry.key)) written.set(entry.key, entry);
  const waitingBy = new Map<string, WaitingTerm>();
  for (const each of waits) {
    // By the name of the term the definitions hold it as by now, too, where they do.
    const held = store && storedTerm(store, each.key)?.key;
    for (const name of [
      each.key,
      ...(held === undefined ? [] : [held]),
      ...each.aliases.map(nameKey),
    ]) {
      if (!waitingBy.has(name)) waitingBy.set(name, each);
    }
  }

  /** What shows for the term `key` names, that the overview's glossary has as `own`, if it does. */
  const shownFor = (key: string, own: Definition | undefined): ShownTerm | undefined => {
    const stored = store && storedTerm(store, key);
    const waiting = waitingBy.get(key);
    const name = own?.name ?? stored?.term ?? waiting?.term;
    if (name === undefined) return undefined;
    const of = (kind: TermKind, blocks: OverviewBlock[], held?: WaitingTerm): ShownTerm => ({
      key,
      name,
      kind,
      blocks,
      stored,
      waiting: held,
      byline: stored && bylineOf(stored),
      own,
      ignored: ignoredBy(ignored, namesOf({ key, name, stored, waiting: held })),
    });
    // What people added from the pull request wins over the overview's own definition of it.
    if (waiting && !stored) return of(addedAs, waiting.blocks, waiting);
    if (stored) {
      // Added elsewhere meanwhile: as the pull request merges, it's only suggested, or nothing.
      if (waiting && !sameDefinition(waiting.definition, stored.definition)) {
        return of(isSettled ? 'late' : 'suggestion', waiting.blocks, waiting);
      }
      return own && suggests(own, written.get(key), stored, subject)
        ? of('suggestion', own.children)
        : of('glossary', stored.blocks);
    }
    if (!own) return undefined;
    // Marked, it's likely one while they're still read, so its tag and its place needn't change.
    const likely =
      terms.kind === 'reading' &&
      subject.kind === 'pull' &&
      subject.state !== 'closed' &&
      own.mark !== undefined;
    return of(likely ? 'suggestion' : 'own', own.children);
  };

  const shown = new Map<string, ShownTerm>();
  for (const own of glossary) {
    if (shown.has(own.key)) continue;
    const term = shownFor(own.key, own);
    if (term) shown.set(own.key, term);
  }

  const marked: ShownTerm[] = [];
  const rest: ShownTerm[] = [];
  for (const term of shown.values()) (isMarked(term) ? marked : rest).push(term);
  marked.sort(byName);
  rest.sort(byName);

  return {
    of(key) {
      const known = shown.get(key);
      if (known) return known;
      // A term the text links or mentions that only the repository's definitions hold, or that
      // waits, by a name the overview's glossary doesn't list it by.
      return shownFor(key, undefined);
    },
    entry: (key) => written.get(key),
    marked,
    rest,
    suggests: counted(marked, 'suggestion'),
    waits: isSettled ? 0 : waits.filter((each) => store && !storedTerm(store, each.key)).length,
    late: isSettled ? waits.length : 0,
    joined: store && subject.kind === 'pull' ? joinedBy(store, subject) : 0,
    waiting: waits,
    terms,
    subject,
  };
}

/** Whether a term's row goes first in the overview's Glossary section, tagged. */
export function isMarked(term: Pick<ShownTerm, 'kind'>): boolean {
  switch (term.kind) {
    case 'waiting':
    case 'unsettled':
    case 'late':
    case 'suggestion':
      return true;
    case 'glossary':
    case 'own':
      return false;
    default:
      term.kind satisfies never;
      return false;
  }
}

/**
 * Whether `term` is one the repository's definitions don't hold, nor will by themselves: one only
 * the overview defines, or that didn't join as the pull request merged.
 */
export function addsTerm(term: Pick<ShownTerm, 'kind' | 'stored'>): boolean {
  return term.kind === 'own' || (term.kind === 'late' && term.stored === undefined);
}

/**
 * What shows for `stored`, a term only the repository's definitions hold, as their own list does,
 * by its own key: their definition, with who it's by; plain text where the reader ignores it by any
 * name it goes by, in `ignored`.
 */
export function storedShown(stored: StoredTerm, ignored: ReadonlySet<string>): ShownTerm {
  const { key, term: name } = stored;
  return {
    key,
    name,
    kind: 'glossary',
    blocks: stored.blocks,
    stored,
    waiting: undefined,
    byline: bylineOf(stored),
    own: undefined,
    ignored: ignoredBy(ignored, namesOf({ key, name, stored })),
  };
}

/**
 * How many terms of `marked` are `kind`: two entries the repository's definitions hold as one term,
 * under its name and an alias, count once.
 */
function counted(marked: readonly ShownTerm[], kind: TermKind): number {
  const terms = new Set<string>();
  for (const term of marked) {
    if (term.kind === kind)
      terms.add(term.stored ? `stored ${term.stored.key}` : `own ${term.key}`);
  }
  return terms.size;
}

/**
 * How many terms of `store` joined it as the pull request `subject` is of merged: those whose first
 * definition a person added from it. One whose earlier definitions are as many as are kept may have
 * had another first.
 */
function joinedBy(store: Terms, subject: Subject): number {
  if (subject.state !== 'merged') return 0;
  let count = 0;
  for (const term of store.terms.values()) {
    if (term.changes.length >= STORE_LIMITS.changes) continue;
    const { from, written } = term.changes.at(-1) ?? term;
    if (from === subject.number && written === 'human') count += 1;
  }
  return count;
}

/** The items of an overview's glossary, in the order written: its `## Glossary` section's. */
export function glossaryOf(blocks: readonly OverviewBlock[]): Definition[] {
  return blocks.flatMap((block) => (block.kind === 'glossary' ? block.terms : []));
}

/** The order of a glossary's terms, by name: the overview's glossary's own. */
const COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** The order of two terms in a glossary: by name, as the overview's glossary orders its own. */
export function byName(a: Pick<ShownTerm, 'name'>, b: Pick<ShownTerm, 'name'>): number {
  return COLLATOR.compare(a.name, b.name);
}

/** Whether a pull request in `state` can still change the repo's definitions: open or a draft. */
export function isOpen(state: PullState): boolean {
  switch (state) {
    case 'open':
    case 'draft':
      return true;
    case 'merged':
    case 'closed':
      return false;
    default:
      state satisfies never;
      return false;
  }
}

/** Who wrote the repository's current definition of a term, where from, and when. */
function bylineOf(stored: StoredTerm): TermByline {
  const { written, by, from, at } = stored;
  return { written, by, from, at };
}

/**
 * Whether the overview suggests its definition of `own`, written as `entry`, of a term the
 * repository's definitions hold, `stored`: it marks it so, and, on an open pull request, they hold
 * another, or, on one that merged, they still hold its suggestion. One that closed suggests
 * nothing, and nor does a stack's overview, as no merge is the whole stack's.
 */
function suggests(
  own: Definition,
  entry: GlossaryEntry | undefined,
  stored: StoredTerm,
  subject: Subject,
): boolean {
  if (own.mark === undefined || subject.kind === 'stack') return false;
  if (subject.state === undefined || isOpen(subject.state)) {
    const definition = entry?.definition;
    return definition === undefined || !sameDefinition(definition, stored.definition);
  }
  return (
    subject.state === 'merged' &&
    stored.suggestions.some(({ from, written }) => from === subject.number && written === 'agent')
  );
}

/**
 * Whether two definitions, as written, are the same, but for the runs of spaces in them, as the
 * overview's checker compares a glossary's with the repository's.
 */
export function sameDefinition(a: string, b: string): boolean {
  return squeezed(a) === squeezed(b);
}

function squeezed(text: string): string {
  return text.replace(/[ \t]+/g, ' ').trim();
}
