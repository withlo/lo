/**
 * Changes to the repository's definitions, the store, each made as a new store: a term added, a
 * term's definition replaced, with the one it had kept first among its changes, a change suggested
 * for a term, the terms waiting for a pull request added or dropped, and a person's edit of a term
 * in Lo, or their deleting it. And the store written as `terms.json`, as {@link parseStore} reads it
 * back. Nothing changes a store in place.
 */

import { hidesDefinition } from './definitions.ts';
import { hidesText } from './findings.ts';
import { utf8Length } from './source.ts';
import {
  parseStore,
  STORE_LIMITS,
  type Account,
  type Change,
  type Origin,
  type Store,
  type StoreTerm,
  type Suggestion,
  type WaitingTerm,
} from './store.ts';
import { termKey } from './targets.ts';

/**
 * A definition as a term holds it: its text, and who wrote it, where it came from and when, as a
 * {@link Change}, one it had before, holds it too.
 */
export type StoreDefinition = Change;

/** A store with no terms, as a repository's first one starts. */
export function emptyStore(): Store {
  return { format: 1, terms: new Map(), names: new Map(), waiting: new Map() };
}

/** How many terms `store` holds, those waiting for a pull request to merge included. */
export function termCount(store: Store): number {
  let count = store.terms.size;
  for (const held of store.waiting.values()) count += held.size;
  return count;
}

/**
 * Whether two definitions, as written, are the same, but for the runs of spaces in them: a
 * glossary's entry and the store's, say.
 */
export function sameDefinition(a: string, b: string): boolean {
  return squeezed(a) === squeezed(b);
}

/** `text` with each run of spaces as one, and none at either end. */
function squeezed(text: string): string {
  return text.replace(/[ \t]+/g, ' ').trim();
}

/**
 * `store` with `term`, as written, added, defined as `given` and named by `aliases` too. Throws when
 * a term already goes by its name, or by one of them.
 */
export function withTerm(
  store: Store,
  term: string,
  given: StoreDefinition,
  aliases: readonly string[] = [],
): Store {
  const key = termKey(term);
  const names = new Map(store.names);
  for (const name of [key, ...aliases.map(termKey)]) {
    if (names.has(name)) throw new Error(`The store has a term named ${JSON.stringify(name)}.`);
    names.set(name, key);
  }
  const terms = new Map(store.terms);
  terms.set(key, {
    key,
    term,
    ...definitionOf(given),
    aliases: [...aliases],
    suggestions: [],
    changes: [],
  });
  return { ...store, terms, names };
}

/**
 * `store` with the term `key` defined as `next`, and the definition it had first among its
 * changes, of which it keeps the newest {@link STORE_LIMITS.changes}. Throws when there's no such
 * term.
 */
export function withDefinition(store: Store, key: string, next: StoreDefinition): Store {
  const current = termOf(store, key);
  const previous: Change = definitionOf(current);
  const terms = new Map(store.terms);
  terms.set(key, {
    ...current,
    ...definitionOf(next),
    changes: [previous, ...current.changes].slice(0, STORE_LIMITS.changes),
  });
  return { ...store, terms };
}

/**
 * `store` with a suggestion of the term `key`, in its place by its time: before the first that's no
 * newer, so they're the newest first in whatever order they're made. Past the
 * {@link STORE_LIMITS.suggestions} it holds, the oldest an agent wrote goes, never one a person did.
 * Undefined, for it to wait, when there's no room so, or when the term has one from the same pull
 * request and time, which name a suggestion. Throws when there's no such term.
 */
export function withSuggestion(
  store: Store,
  key: string,
  { definition, written, by, from, at }: Suggestion,
): Store | undefined {
  const current = termOf(store, key);
  if (current.suggestions.some((each) => each.from === from && each.at === at)) return undefined;
  const older = current.suggestions.findIndex((each) => Date.parse(each.at) <= Date.parse(at));
  const place = older === -1 ? current.suggestions.length : older;
  const suggestion = { definition, written, by, from, at };
  const suggestions = current.suggestions.toSpliced(place, 0, suggestion);
  if (suggestions.length > STORE_LIMITS.suggestions) {
    const oldest = suggestions.findLastIndex((each) => each.written === 'agent');
    if (oldest === -1 || oldest === place) return undefined;
    suggestions.splice(oldest, 1);
  }
  return withSuggestions(store, key, suggestions);
}

/** `store` with `suggestions` as those of the term `key`. */
function withSuggestions(store: Store, key: string, suggestions: Suggestion[]): Store {
  const terms = new Map(store.terms);
  terms.set(key, { ...termOf(store, key), suggestions });
  return { ...store, terms };
}

/**
 * What deleting a term came to: `deleted`, the store without it; `same`, where the store doesn't
 * hold it, however it went; or `changed`, where it isn't as the delete started from it (another
 * definition, or other forms), with what it is now.
 */
export type RemoveResult<T = StoreTerm> =
  { kind: 'deleted'; store: Store } | { kind: 'same' } | { kind: 'changed'; term: T };

/**
 * `store` without the term `key`, a term's key, and every name it goes by, its history and
 * suggestions with it, where it's as `base` says it was as the delete started: a person's Delete
 * term, in Lo. Else what it is now, so a change made since is never deleted unseen.
 */
export function removeTerm(store: Store, key: string, base: NonNullable<EditBase>): RemoveResult {
  const current = store.terms.get(key);
  if (!current) return { kind: 'same' };
  if (!isAsBase(current, base)) return { kind: 'changed', term: current };
  const terms = new Map(store.terms);
  terms.delete(key);
  const names = new Map([...store.names].filter(([, owner]) => owner !== key));
  return { kind: 'deleted', store: { ...store, terms, names } };
}

/**
 * `store` without the term `key` among those that wait for pull request `pr`, where it's as `base`
 * says it was as the delete started, as {@link removeTerm} deletes one of the store's own.
 */
export function removeWaiting(
  store: Store,
  pr: number,
  key: string,
  base: NonNullable<EditBase>,
): RemoveResult<WaitingTerm> {
  const current = store.waiting.get(pr)?.get(key);
  if (!current) return { kind: 'same' };
  if (!isAsBase(current, base)) return { kind: 'changed', term: current };
  return { kind: 'deleted', store: withoutOneWaiting(store, pr, key) };
}

/** What adding one waiting term came to, as {@link addWaiting} says. */
export type Added = {
  /** The term as written. */
  name: string;
} & (
  | {
      /** It's a term of the store's, without the forms, as written, that another goes by. */
      kind: 'added';
      without: string[];
    }
  | {
      /**
       * The store has it, by `of`, its term's name, with another definition, so its own is
       * suggested, in place of what the pull request's overview suggested when it `replaces` that.
       */
      kind: 'suggested';
      of: string;
      replaces: boolean;
    }
  | {
      /** The store has it, by `of`, with this definition: nothing changes. */
      kind: 'same';
      of: string;
    }
  | {
      /**
       * The store has it, by `of`, with another definition, and that term can't take its own as a
       * suggestion until some of those it has are settled, so it waits on.
       */
      kind: 'waits';
      of: string;
    }
);

/**
 * `store` with the terms waiting for pull request `pr` added to its own, and waiting no more, as its
 * merge leaves them, and what each came to. A term the store has by then, by its name or as
 * another's other form, with another definition becomes a suggestion for that term, in place of one
 * from the pull request's overview: a person's comes first. Nothing a person wrote is lost: what
 * can't be suggested yet waits on. The store itself when nothing in it changes.
 */
export function addWaiting(store: Store, pr: number): { store: Store; added: Added[] } {
  let next = withoutWaiting(store, pr);
  const added: Added[] = [];
  const left = new Map<string, WaitingTerm>();
  for (const waiting of store.waiting.get(pr)?.values() ?? []) {
    const { key, term: name, definition, written, by, at } = waiting;
    const given = { definition, written, by, from: pr, at };
    const owner = next.names.get(key);
    if (owner === undefined) {
      const aliases = waiting.aliases.filter((alias) => !next.names.has(termKey(alias)));
      const without = waiting.aliases.filter((alias) => !aliases.includes(alias));
      next = withTerm(next, name, given, aliases);
      added.push({ name, kind: 'added', without });
      continue;
    }
    const current = termOf(next, owner);
    const of = current.term;
    if (sameDefinition(current.definition, definition)) {
      added.push({ name, kind: 'same', of });
    } else {
      const others = current.suggestions.filter(
        (each) => each.from !== pr || each.written !== 'agent',
      );
      const replaces = others.length < current.suggestions.length;
      const suggesting = withSuggestion(withSuggestions(next, owner, others), owner, given);
      if (suggesting) {
        next = suggesting;
        added.push({ name, kind: 'suggested', of, replaces });
      } else {
        left.set(key, waiting);
        added.push({ name, kind: 'waits', of });
      }
    }
  }
  if (left.size === added.length) return { store, added };
  if (left.size > 0) next = { ...next, waiting: new Map(next.waiting).set(pr, left) };
  return { store: next, added };
}

/** `store` with no terms waiting for pull request `pr`: itself, when none are. */
export function withoutWaiting(store: Store, pr: number): Store {
  if (!store.waiting.has(pr)) return store;
  const waiting = new Map(store.waiting);
  waiting.delete(pr);
  return { ...store, waiting };
}

/** `store` without the term `key` among those waiting for pull request `pr`. */
function withoutOneWaiting(store: Store, pr: number, key: string): Store {
  const held = new Map(store.waiting.get(pr));
  if (!held.delete(key)) return store;
  return withWaiting(store, pr, held);
}

/** `store` with `held` as the terms waiting for pull request `pr`. */
function withWaiting(store: Store, pr: number, held: ReadonlyMap<string, WaitingTerm>): Store {
  if (held.size === 0) return withoutWaiting(store, pr);
  return { ...store, waiting: new Map(store.waiting).set(pr, held) };
}

export function termOf(store: Store, key: string): StoreTerm {
  const term = store.terms.get(key);
  if (!term) throw new Error(`The store has no term ${JSON.stringify(key)}.`);
  return term;
}

/**
 * A person's edit of a term, in Lo: its definition and the other forms that name it, by the account
 * signed in, at a time. A new definition is human-written, from `lo`, and the one it replaces goes
 * first among the term's changes; an edit of the other forms alone leaves the definition as it was,
 * and whose.
 */
export interface TermEdit {
  /** The term as written, which an edit never renames: what adds it back if it was deleted. */
  term: string;
  /** Its definition, one paragraph. Its spaces at either end go. */
  definition: string;
  /**
   * The other forms that name it, each as written: those with nothing but spaces, and those that
   * name the term itself or another form before them, go.
   */
  aliases: readonly string[];
  by: Account;
  /** When, as an RFC 3339 time in UTC: `2026-11-27T10:30:00Z`. */
  at: string;
}

/**
 * The term as an edit started from it, which says whether it changed since: its definition and the
 * forms that name it; or none, for a term the store didn't hold, as one deleted elsewhere is.
 */
export type EditBase = { definition: string; aliases: readonly string[] } | null;

/**
 * What an edit of a term came to: `edited`, the store with it; `same`, where the store holds it
 * already, so nothing changes; `changed`, where the term isn't as the edit started from it (another
 * definition, other forms, or deleted, `undefined`, or there again), with what it is now; or
 * `refused`, where the store can't hold it, in a sentence: what no one would see in it, a form that
 * names another term, too many, or a definition its rules refuse.
 */
export type EditResult<T = StoreTerm> =
  | { kind: 'edited'; store: Store }
  | { kind: 'same' }
  | { kind: 'changed'; term: T | undefined }
  | { kind: 'refused'; message: string };

/**
 * A term as an edit of one that waits for a pull request found it: one that waits for it, or the
 * store's own.
 */
export type HeldTerm =
  { in: 'store'; term: StoreTerm } | { in: 'waiting'; pr: number; term: WaitingTerm };

/**
 * `store` with `edit` of the term `key`, a term's key, made: where the term is as `base` says it
 * was as the edit started, else what it is now. A term deleted since the edit started is added back
 * only from a base of none, as "Save mine" asks once Lo has said it was. A term that holds the edit
 * already, however it came to, changes nothing.
 */
export function editTerm(store: Store, key: string, base: EditBase, edit: TermEdit): EditResult {
  const current = store.terms.get(key);
  const text = edit.definition.trim();
  const aliases = aliasesOf(edit.term, edit.aliases);
  if (current && sameDefinition(current.definition, text) && sameNames(current.aliases, aliases)) {
    return { kind: 'same' };
  }
  if (base === null ? current !== undefined : !current || !isAsBase(current, base)) {
    return { kind: 'changed', term: current };
  }
  const refusal =
    hiddenRefusal(current ? undefined : edit.term, text, aliases) ??
    editRefusal(store, key, edit.term, aliases, current === undefined);
  if (refusal !== undefined) return { kind: 'refused', message: refusal };
  const given: StoreDefinition = {
    definition: text,
    written: 'human',
    by: edit.by,
    from: 'lo',
    at: edit.at,
  };
  // An edit of the other forms alone leaves the definition as it is, and whose it is.
  const defined = !current
    ? withTerm(store, edit.term, given)
    : sameDefinition(current.definition, text)
      ? store
      : withDefinition(store, key, given);
  const next = withAliases(defined, key, aliases);
  const refused = termRefusal(next.terms.get(key)!);
  if (refused !== undefined) return { kind: 'refused', message: refused };
  return { kind: 'edited', store: next };
}

/**
 * `store` with `edit` of the term `key` made among those that wait for pull request `pr`, as
 * {@link editTerm} makes one of the store's own: from a base of none, it's added to them, unless one
 * of them, or the store, has it by then. It waits whatever the store gets meanwhile, so an edit of
 * one that waits is made whether the store has it by now or not.
 */
export function editWaiting(
  store: Store,
  pr: number,
  key: string,
  base: EditBase,
  edit: TermEdit,
): EditResult<HeldTerm> {
  const held = store.waiting.get(pr) ?? new Map<string, WaitingTerm>();
  const current = held.get(key);
  const text = edit.definition.trim();
  const aliases = aliasesOf(edit.term, edit.aliases);
  if (current && sameDefinition(current.definition, text) && sameNames(current.aliases, aliases)) {
    return { kind: 'same' };
  }
  if (base === null ? current !== undefined : current !== undefined && !isAsBase(current, base)) {
    return { kind: 'changed', term: current && { in: 'waiting', pr, term: current } };
  }
  if (!current) {
    // Gone since, which its pull request's merge does, as a delete does; or added elsewhere.
    const own = store.terms.get(key);
    if (own && sameDefinition(own.definition, text) && sameNames(own.aliases, aliases)) {
      return { kind: 'same' };
    }
    if (own) return { kind: 'changed', term: { in: 'store', term: own } };
    if (base !== null) return { kind: 'changed', term: undefined };
  }
  const refusal =
    hiddenRefusal(current ? undefined : edit.term, text, aliases) ??
    waitingRefusal(store, held, key, edit.term, aliases);
  if (refusal !== undefined) return { kind: 'refused', message: refusal };
  // An edit of the other forms alone leaves the definition as it is, and whose it is.
  const kept = current && sameDefinition(current.definition, text) ? current : undefined;
  const next: WaitingTerm = {
    key,
    term: current?.term ?? edit.term,
    definition: kept?.definition ?? text,
    aliases,
    written: 'human',
    by: kept?.by ?? edit.by,
    at: kept?.at ?? edit.at,
  };
  const refused = waitingTermRefusal(pr, next);
  if (refused !== undefined) return { kind: 'refused', message: refused };
  return { kind: 'edited', store: withWaiting(store, pr, new Map(held).set(key, next)) };
}

/**
 * `store` with `edit` of the term `key`, one that waits for pull request `pr`, made now, and waiting
 * no more. One that waits no more by then, as its pull request merged or someone added it, is the
 * store's, which is edited as {@link editTerm} edits it.
 */
export function joinNow(
  store: Store,
  pr: number,
  key: string,
  base: EditBase,
  edit: TermEdit,
): EditResult<HeldTerm> {
  const waiting = store.waiting.get(pr)?.get(key);
  if (!waiting) return inStore(editTerm(store, key, base, edit));
  if (base === null || !isAsBase(waiting, base)) {
    return { kind: 'changed', term: { in: 'waiting', pr, term: waiting } };
  }
  // Its definition left as it is, it's still whoever's it was.
  const kept = sameDefinition(waiting.definition, edit.definition) ? waiting : undefined;
  const by = kept ? { by: kept.by, at: kept.at } : { by: edit.by, at: edit.at };
  return inStore(
    editTerm(withoutOneWaiting(store, pr, key), key, null, {
      ...edit,
      term: waiting.term,
      definition: kept?.definition ?? edit.definition,
      ...by,
    }),
  );
}

/** `result`, of an edit of one of the store's own terms. */
function inStore(result: EditResult): EditResult<HeldTerm> {
  if (result.kind !== 'changed') return result;
  return {
    kind: 'changed',
    term: result.term && { in: 'store', term: result.term },
  };
}

/**
 * Why the store can't hold `term`, by its rules on a term alone: its definition, its forms, who and
 * when. Undefined when it can.
 */
export function termRefusal(term: StoreTerm): string | undefined {
  const alone: Store = { ...emptyStore(), terms: new Map([[term.key, term]]) };
  const read = parseStore(storeText(alone));
  return read.ok ? undefined : read.problem.message;
}

/** As {@link termRefusal}, of a term that waits for pull request `pr`. */
function waitingTermRefusal(pr: number, term: WaitingTerm): string | undefined {
  const alone: Store = { ...emptyStore(), waiting: new Map([[pr, new Map([[term.key, term]])]]) };
  const read = parseStore(storeText(alone));
  return read.ok ? undefined : read.problem.message;
}

/**
 * Why nothing written in Lo is put in the store, in a sentence, where no one would see all of it
 * ({@link hidesText}): a new term's name (`term`), a definition or its other forms.
 */
function hiddenRefusal(
  term: string | undefined,
  definition: string,
  aliases: readonly string[],
): string | undefined {
  const at =
    term !== undefined && hidesText(term)
      ? 'The term'
      : hidesDefinition(definition)
        ? 'The definition'
        : aliases.some(hidesText)
          ? 'Another form'
          : undefined;
  return at && `${at} holds an invisible character.`;
}

/**
 * Why `store` can't take the term `key`, named `term`, named by `aliases` too, in a sentence: too
 * many forms, a form another term goes by, and for one it adds (`adds`), a store that's full or a
 * name another term goes by.
 */
function editRefusal(
  store: Store,
  key: string,
  term: string,
  aliases: readonly string[],
  adds: boolean,
): string | undefined {
  return (
    aliasesRefusal(aliases, key, (name) => store.names.get(name)) ??
    (adds ? addRefusal(store, key, term, (name) => store.names.get(name)) : undefined)
  );
}

/**
 * As {@link editRefusal}, of a term among `held`, those that wait for a pull request: a name one of
 * them goes by, or one of the store's does, as the store has both once it merges.
 */
function waitingRefusal(
  store: Store,
  held: ReadonlyMap<string, WaitingTerm>,
  key: string,
  term: string,
  aliases: readonly string[],
): string | undefined {
  const names = new Map<string, string>();
  for (const each of held.values()) {
    for (const name of [each.key, ...each.aliases.map(termKey)]) names.set(name, each.key);
  }
  const ownerOf = (name: string) => names.get(name) ?? store.names.get(name);
  return (
    aliasesRefusal(aliases, key, ownerOf) ??
    (held.has(key) ? undefined : addRefusal(store, key, term, ownerOf))
  );
}

/** Why a term `key` can't be named by `aliases` too, each a name `ownerOf` says whose is. */
function aliasesRefusal(
  aliases: readonly string[],
  key: string,
  ownerOf: (name: string) => string | undefined,
): string | undefined {
  if (aliases.length > STORE_LIMITS.aliases) {
    return `A term has at most ${STORE_LIMITS.aliases} other forms, and this has ${aliases.length}.`;
  }
  for (const alias of aliases) {
    const owner = ownerOf(termKey(alias));
    if (owner !== undefined && owner !== key) {
      return `${JSON.stringify(alias)} names ${JSON.stringify(owner)}, another term.`;
    }
  }
  return undefined;
}

/** Why `store` can't take another term, `key`, named `term`. */
function addRefusal(
  store: Store,
  key: string,
  term: string,
  ownerOf: (name: string) => string | undefined,
): string | undefined {
  if (termKey(term) !== key)
    return `${JSON.stringify(term)} isn't the term ${JSON.stringify(key)}.`;
  const owner = ownerOf(key);
  if (owner !== undefined)
    return `${JSON.stringify(term)} names ${JSON.stringify(owner)}, another term.`;
  if (termCount(store) >= STORE_LIMITS.terms) {
    return `The store holds ${STORE_LIMITS.terms.toLocaleString('en-US')} terms, the most it may.`;
  }
  return undefined;
}

/** Whether `term` is as `base` says it was: the same definition, and the same forms. */
function isAsBase(
  term: Pick<StoreTerm, 'term' | 'definition' | 'aliases'>,
  base: NonNullable<EditBase>,
): boolean {
  return (
    sameDefinition(term.definition, base.definition) &&
    sameNames(term.aliases, aliasesOf(term.term, base.aliases))
  );
}

/** The keys `names` go by, each once, in order. */
function keysOf(names: readonly string[]): string[] {
  return [...new Set(names.map(termKey))].toSorted();
}

/** Whether two lists of forms name the same, whatever their order, case and runs of spaces. */
function sameNames(a: readonly string[], b: readonly string[]): boolean {
  const [one, two] = [keysOf(a), keysOf(b)];
  return one.length === two.length && one.every((name, index) => name === two[index]);
}

/**
 * `aliases` of `term` as an edit leaves them: each without spaces at either end, and none that's
 * empty, names the term or names what one before it does.
 */
export function aliasesOf(term: string, aliases: readonly string[]): string[] {
  const seen = new Set([termKey(term)]);
  const kept: string[] = [];
  for (const each of aliases) {
    const alias = each.trim();
    const key = termKey(alias);
    if (key === '' || seen.has(key)) continue;
    seen.add(key);
    kept.push(alias);
  }
  return kept;
}

/** `store` with the term `key` named by `aliases` besides its own name, and by nothing else. */
function withAliases(store: Store, key: string, aliases: readonly string[]): Store {
  const current = termOf(store, key);
  const names = new Map(store.names);
  for (const alias of current.aliases) {
    if (names.get(termKey(alias)) === key) names.delete(termKey(alias));
  }
  for (const alias of aliases) names.set(termKey(alias), key);
  names.set(key, key);
  const terms = new Map(store.terms);
  terms.set(key, { ...current, aliases: [...aliases] });
  return { ...store, terms, names };
}

/** Only the fields of a definition, from anything holding one. */
function definitionOf({ definition, written, by, from, at }: StoreDefinition): StoreDefinition {
  return { definition, written, by, from, at };
}

/**
 * `store` as `terms.json`: its terms in the order of their keys, and those waiting in the order of
 * their pull requests, each with its fields in the format's order, what's left out when there's
 * none of it, and at most `changes` of each term's changes, the newest. Two spaces indent it, and a
 * line break ends it.
 */
export function storeText(store: Store, changes: number = STORE_LIMITS.changes): string {
  const root: Record<string, unknown> = {
    format: store.format,
    terms: entriesJson(store.terms, (term) => termJson(term, changes)),
  };
  const waiting: Record<string, unknown> = {};
  for (const [pr, held] of [...store.waiting].toSorted(([a], [b]) => a - b)) {
    if (held.size > 0) waiting[originJson(pr)] = entriesJson(held, waitingJson);
  }
  if (Object.keys(waiting).length > 0) root['waiting'] = waiting;
  return `${JSON.stringify(root, null, 2)}\n`;
}

/** `entries` in the order of their keys, each written with `each`. */
function entriesJson<T>(
  entries: ReadonlyMap<string, T>,
  each: (entry: T) => unknown,
): Record<string, unknown> {
  // No prototype, so a term keyed `__proto__` is a key like any other.
  const json: Record<string, unknown> = Object.create(null);
  for (const key of [...entries.keys()].toSorted()) json[key] = each(entries.get(key)!);
  return json;
}

/**
 * `store` as {@link storeText} writes it, within the store's size: with every change each term
 * keeps, or, when that's too large, fewer of each term's changes, the newest, as few as none.
 * Older ones are in the ref's history. Undefined when even none is too large.
 */
export function fittedStoreText(store: Store): string | undefined {
  for (let changes: number = STORE_LIMITS.changes; ; changes = Math.floor(changes / 2)) {
    const text = storeText(store, changes);
    if (utf8Length(text, STORE_LIMITS.size + 1) <= STORE_LIMITS.size) return text;
    if (changes === 0) return undefined;
  }
}

function waitingJson(term: WaitingTerm): Record<string, unknown> {
  return {
    term: term.term,
    definition: term.definition,
    ...(term.aliases.length > 0 ? { aliases: term.aliases } : {}),
    // Only people add one.
    written: 'human',
    by: accountJson(term.by),
    at: term.at,
  };
}

function termJson(term: StoreTerm, changes: number): Record<string, unknown> {
  return {
    term: term.term,
    definition: term.definition,
    ...(term.aliases.length > 0 ? { aliases: term.aliases } : {}),
    written: term.written,
    by: accountJson(term.by),
    from: originJson(term.from),
    at: term.at,
    ...(term.suggestions.length > 0
      ? {
          suggestions: term.suggestions.map((each) => ({
            definition: each.definition,
            written: each.written,
            by: accountJson(each.by),
            from: originJson(each.from),
            at: each.at,
          })),
        }
      : {}),
    ...(changes > 0 && term.changes.length > 0
      ? {
          changes: term.changes.slice(0, changes).map((each) => ({
            definition: each.definition,
            written: each.written,
            by: accountJson(each.by),
            from: originJson(each.from),
            at: each.at,
          })),
        }
      : {}),
  };
}

function accountJson(account: Account): Account {
  return 'login' in account ? { login: account.login } : { name: account.name };
}

/** `#` and a pull request's number, or `lo`. */
function originJson(from: Origin): string {
  return from === 'lo' ? 'lo' : `#${from}`;
}
