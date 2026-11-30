/**
 * The repository's definitions: the store, `terms.json` in the commit at `refs/lo/terms` in a pull
 * request's base repository. It holds the repository's terms, each with its current definition, who
 * wrote it and its last changes, and those waiting for a pull request to merge. People with push
 * access add, change and delete them in Lo. The workflow adds a pull request's waiting terms when
 * it merges, and suggests the changes its overview marks; writers only read it.
 *
 * Anyone who can push to the repository can write it, and the checker may read one from anywhere,
 * so it's read under limits: its size is checked before its text is read, reading it takes time in
 * proportion to its size, and it's refused whole at the first thing wrong, never read in part.
 */

import { article } from './commit.ts';
import { isPlainTerm, notDefinitionText } from './definitions.ts';
import { quote, UNSAFE } from './findings.ts';
import { LIMITS } from './limits.ts';
import { answered, type OverviewFiles } from './readers.ts';
import { utf8Length } from './source.ts';
import { readTerm, termKey } from './targets.ts';

/** The ref the store is on, in a pull request's base repository. */
export const STORE_REF = 'refs/lo/terms';

/** The store's file, the one file its commit holds. */
export const STORE_FILE = 'terms.json';

/** The newest format of the store this package reads. */
export const STORE_FORMAT: number = 1;

export const STORE_LIMITS = Object.freeze({
  /** The most bytes of UTF-8 in `terms.json`, a byte-order mark aside. */
  size: 2 * 1024 * 1024,
  /** The most terms, those waiting for a pull request to merge included. */
  terms: 5_000,
  /** The most aliases one term has. */
  aliases: 20,
  /** The most of a term's earlier definitions it keeps, newest first. */
  changes: 50,
  /** The most suggestions a term holds, newest first. */
  suggestions: 50,
  /** The most bytes of UTF-8 in a definition. */
  definition: 2_048,
  /** The most bytes of UTF-8 in a git name, for a writer GitHub couldn't name. */
  name: 256,
});

/**
 * The most bytes of `terms.json` to read to parse it: its limit, and a byte-order mark. A larger
 * one is too large, and isn't read at all.
 */
export const STORE_READ: number = STORE_LIMITS.size + 3;

/** The store, read. */
export interface Store {
  /** The format it's written in. */
  format: number;
  /** Each term, by its key: its name in lower case, as `term:` links name it ({@link termKey}). */
  terms: ReadonlyMap<string, StoreTerm>;
  /** Each name a term goes by, its own and its aliases', as keys, to the key of its term. */
  names: ReadonlyMap<string, string>;
  /**
   * The terms people added that wait for a pull request to merge, by its number, each by its key.
   * They aren't among `terms` or `names` until then.
   */
  waiting: ReadonlyMap<number, ReadonlyMap<string, WaitingTerm>>;
}

/** A term in the store, and its definition. */
export interface StoreTerm {
  /** What it's keyed by: {@link termKey} of `term`. */
  key: string;
  /** The term as written: "Bucket". */
  term: string;
  /**
   * Its definition: one or two sentences of Markdown, on one line, holding text, inline code,
   * links into the code and links to other terms.
   */
  definition: string;
  /** Other forms that name it, such as "buckets", each as written. */
  aliases: string[];
  /** Whether an agent wrote the definition, in an overview, or a person, in Lo. */
  written: Written;
  /** Who wrote it. */
  by: Account;
  /**
   * Where it came from: the pull request whose overview suggested it or whose merge it waited for,
   * or `lo`, written in Lo.
   */
  from: Origin;
  /** When, as an RFC 3339 time in UTC: `2026-11-27T10:30:00Z`. */
  at: string;
  /**
   * Who locked it, and when, as earlier versions had it. It means nothing to the workflow, whose
   * next write leaves it out.
   */
  locked?: Lock;
  /** The changes merged pull requests suggested, newest first. */
  suggestions: Suggestion[];
  /** Its earlier definitions, newest first: the last {@link STORE_LIMITS.changes}. */
  changes: Change[];
}

export type Written = 'agent' | 'human';

/**
 * A writer: a GitHub account by its login, or, for a commit whose email GitHub can't map to an
 * account, the commit's git name, which isn't verified.
 */
export type Account = { login: string } | { name: string };

/** A pull request's number, or `lo`. */
export type Origin = number | 'lo';

export interface Lock {
  by: Account;
  at: string;
}

/**
 * A term a person added that waits for a pull request to merge: what the store will hold then, but
 * for where it came from, which is that pull request. It's theirs, whatever they started from, such
 * as an overview's own definition, so it's never an agent's.
 */
export type WaitingTerm = Pick<
  StoreTerm,
  'key' | 'term' | 'definition' | 'aliases' | 'by' | 'at'
> & { written: 'human' };

/**
 * A change a merged pull request suggested to a term: its overview's, one at most, or a person's
 * definition that waited for it. Where a person's did, the overview's isn't suggested. No two from
 * one pull request are from the same time.
 */
export interface Suggestion {
  definition: string;
  written: Written;
  by: Account;
  /** The pull request. */
  from: number;
  at: string;
}

/** A definition a term had before. */
export interface Change {
  definition: string;
  written: Written;
  by: Account;
  from: Origin;
  at: string;
}

/** What reading `terms.json` gave: the store, or why it can't be used. */
export type StoreRead = { ok: true; store: Store } | { ok: false; problem: StoreProblem };

/**
 * Why the store can't be used. Its ref's commit has no file `terms.json`: `commit`. Past one of its
 * limits: `too-large`, `too-many` and `too-long`. Unread: `encoding`, `syntax`, `format`,
 * `format-newer` and `unreadable`. Not what it may hold: `shape`, `key`, `key-twice` and
 * `name-twice`.
 */
export type StoreProblemCode =
  | 'commit'
  | 'unreadable'
  | 'too-large'
  | 'too-many'
  | 'too-long'
  | 'encoding'
  | 'syntax'
  | 'format'
  | 'format-newer'
  | 'shape'
  | 'key'
  | 'key-twice'
  | 'name-twice';

export interface StoreProblem {
  code: StoreProblemCode;
  /** Where in `terms.json`, such as `terms["bucket"].changes[2].at`, when it's one value. */
  at?: string;
  /** One or two sentences, saying what's wrong. */
  message: string;
}

/**
 * `source`, the bytes or text of `terms.json`, read as the store. Pure and synchronous, and never
 * throws: what can't be read is a problem.
 */
export function parseStore(source: Uint8Array | string): StoreRead {
  try {
    return { ok: true, store: read(source) };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, problem: error.problem };
    // Nothing above throws on any input but a refusal, so this is a backstop.
    return {
      ok: false,
      problem: {
        code: 'unreadable',
        message: "Lo couldn't read terms.json, for a reason it can't name.",
      },
    };
  }
}

/**
 * The store in the commit its ref points at, whose files `readFile` reads as an overview's commit's
 * are read ({@link OverviewFiles.read}): `terms.json` parsed, when it's a file no larger than the store
 * may be, or why it can't be used. Never rejects: a reader that fails, or hasn't answered once
 * `signal` aborts, leaves it unreadable.
 */
export async function readStore(
  readFile: OverviewFiles['read'],
  signal: AbortSignal,
): Promise<StoreRead> {
  const answer = await answered(() => readFile(STORE_FILE, STORE_READ, signal), STORE_READ, signal);
  switch (answer.kind) {
    case 'file':
      // Its size comes first: bytes past the cap were never read.
      return answer.size > STORE_READ ? unusable('too-large', TOO_LARGE) : parseStore(answer.bytes);
    case 'missing':
      return unusable('commit', `The commit at ${STORE_REF} has no ${STORE_FILE}.`);
    case 'notFile':
      return unusable(
        'commit',
        `${STORE_FILE}, at ${STORE_REF}, is ${article(answer.is)}. It's a file.`,
      );
    case 'noCommit':
      return unusable('commit', `The repository doesn't have the commit at ${STORE_REF}.`);
    case 'unread':
      return unusable(
        'unreadable',
        answer.why === 'stopped'
          ? `${STORE_FILE} wasn't read in time.`
          : `Lo couldn't read ${STORE_FILE}.`,
      );
    default:
      answer satisfies never;
      return unusable('unreadable', `Lo couldn't read ${STORE_FILE}.`);
  }
}

/** A store that can't be used, for `message`. */
function unusable(code: StoreProblemCode, message: string): StoreRead {
  return { ok: false, problem: { code, message } };
}

/** Why the store is refused, thrown from where it's found to {@link parseStore}. */
class Refusal extends Error {
  readonly problem: StoreProblem;

  constructor(problem: StoreProblem) {
    super(problem.message);
    this.problem = problem;
  }
}

function refuse(code: StoreProblemCode, at: string | undefined, message: string): never {
  throw new Refusal(at === undefined ? { code, message } : { code, at, message });
}

function read(source: Uint8Array | string): Store {
  const text = textOf(source);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    // The engine's message says where, and may quote the text, so only where is kept.
    const where = /line (\d+) column (\d+)/.exec(error instanceof Error ? error.message : '');
    refuse(
      'syntax',
      undefined,
      where
        ? `terms.json isn't JSON, from line ${where[1]}, column ${where[2]}.`
        : "terms.json isn't JSON.",
    );
  }
  const root = object(value, undefined, 'terms.json');
  if (!Object.hasOwn(root, 'format')) {
    refuse('format', 'format', 'terms.json has no format. It holds "format": 1.');
  }
  const format = root['format'];
  if (typeof format !== 'number' || !Number.isSafeInteger(format) || format < 1) {
    refuse('format', 'format', 'The format is a whole number, such as "format": 1.');
  }
  if (format > STORE_FORMAT) {
    refuse(
      'format-newer',
      'format',
      `terms.json is in format ${format}, and this version of Lo reads format ${STORE_FORMAT}.`,
    );
  }
  // Past the format, which comes first: a newer one may be written otherwise.
  const repeated = keyedTwice(text);
  if (repeated) {
    refuse(
      'key-twice',
      undefined,
      `terms.json has the key ${JSON.stringify(quote(repeated.key))} twice in one object, the second time on line ${repeated.line}.`,
    );
  }
  only(root, ['format', 'terms', 'waiting'], undefined);
  const terms = object(field(root, 'terms', undefined), 'terms', 'terms');
  const pulls: { number: number; at: string; held: Fields }[] = [];
  if (Object.hasOwn(root, 'waiting')) {
    for (const [name, held] of Object.entries(object(root['waiting'], 'waiting', 'waiting'))) {
      const at = `waiting${keyed(name)}`;
      const number = pullOf(name);
      if (number === undefined) {
        refuse('shape', at, `${at} is keyed by "#" and a pull request's number, such as "#4797".`);
      }
      pulls.push({ number, at, held: object(held, at, at) });
    }
  }
  // Counted together, before any is read, so the terms waiting always have room to be added.
  const count = pulls.reduce(
    (sum, { held }) => sum + Object.keys(held).length,
    Object.keys(terms).length,
  );
  if (count > STORE_LIMITS.terms) {
    refuse(
      'too-many',
      'terms',
      `The store holds ${count.toLocaleString('en-US')} terms, those waiting included, and holds at most ${STORE_LIMITS.terms.toLocaleString('en-US')}.`,
    );
  }

  const entries = entriesOf(terms, 'terms', termOf);
  const names = namesOf(entries, 'terms');
  const waiting = new Map<number, ReadonlyMap<string, WaitingTerm>>();
  for (const { number, at, held } of pulls) {
    const each = entriesOf(held, at, waitingOf);
    namesOf(each, at);
    if (each.size > 0) waiting.set(number, each);
  }
  return { format, terms: entries, names, waiting };
}

/** `key` as a path in `terms.json` names it: `["bucket"]`. */
function keyed(key: string): string {
  return `[${JSON.stringify(quote(key))}]`;
}

/** The entries of `record`, at `at`, each read with `each`, by its key, which it's keyed by. */
function entriesOf<T extends { key: string }>(
  record: Fields,
  at: string,
  each: (value: unknown, at: string) => T,
): Map<string, T> {
  const entries = new Map<string, T>();
  for (const [key, value] of Object.entries(record)) {
    const where = `${at}${keyed(key)}`;
    const entry = each(value, where);
    if (entry.key !== key) {
      refuse(
        'key',
        where,
        `${where} is keyed by its term in lower case: ${JSON.stringify(quote(entry.key))}.`,
      );
    }
    entries.set(key, entry);
  }
  return entries;
}

/** Each name `entries`, at `at`, go by, to the key of the one that goes by it. */
function namesOf(
  entries: ReadonlyMap<string, { aliases: readonly string[] }>,
  at: string,
): Map<string, string> {
  // Every term is named before any alias, so an alias that names another term is found whichever
  // comes first.
  const names = new Map<string, string>();
  for (const key of entries.keys()) names.set(key, key);
  for (const [key, { aliases }] of entries) {
    for (const [index, alias] of aliases.entries()) {
      const name = termKey(alias);
      const owner = names.get(name);
      if (owner !== undefined) {
        const where = `${at}${keyed(key)}.aliases[${index}]`;
        refuse('name-twice', where, `${where} ${twice(name, key, owner)}`);
      }
      names.set(name, key);
    }
  }
  return names;
}

/** Why an alias whose key is `name`, of the term `key`, names what `owner` already goes by. */
function twice(name: string, key: string, owner: string): string {
  if (name === key) return 'is the term itself.';
  if (owner === key) return 'is one of its aliases already.';
  return `names ${JSON.stringify(quote(owner))}, another term.`;
}

/**
 * The first key `text`, which is JSON, has twice in one object, and the line of the second. JSON
 * keeps the last, so a store read and written back would lose the first. One pass, keeping the
 * keys of each object still open.
 */
function keyedTwice(text: string): { key: string; line: number } | undefined {
  // The keys of each object open, and undefined for each list.
  const open: (Set<string> | undefined)[] = [];
  let line = 1;
  let key = false;
  for (let at = 0; at < text.length; at++) {
    const unit = text.charCodeAt(at);
    if (unit === 0x0a) line += 1;
    else if (unit === 0x7b) {
      open.push(new Set());
      key = true;
    } else if (unit === 0x5b) {
      open.push(undefined);
      key = false;
    } else if (unit === 0x7d || unit === 0x5d) {
      open.pop();
      key = false;
    } else if (unit === 0x2c) key = open.at(-1) !== undefined;
    else if (unit === 0x22) {
      const start = at;
      let escaped = false;
      for (at += 1; at < text.length && text.charCodeAt(at) !== 0x22; at++) {
        if (text.charCodeAt(at) === 0x5c) {
          escaped = true;
          at += 1;
        }
      }
      const keys = open.at(-1);
      if (key && keys) {
        // A key may be written with escapes, as "\u0061" is "a".
        const unquoted: unknown = escaped
          ? JSON.parse(text.slice(start, at + 1))
          : text.slice(start + 1, at);
        const name = typeof unquoted === 'string' ? unquoted : '';
        if (keys.has(name)) return { key: name, line };
        keys.add(name);
        key = false;
      }
    }
  }
  return undefined;
}

/** `source` as text, once it's no larger than the store may be and is UTF-8. */
function textOf(source: Uint8Array | string): string {
  if (typeof source === 'string') {
    const text = source.startsWith('\uFEFF') ? source.slice(1) : source;
    if (utf8Length(text, STORE_LIMITS.size + 1) > STORE_LIMITS.size) tooLarge();
    if (!text.isWellFormed()) refuse('encoding', undefined, "terms.json isn't UTF-8.");
    return text;
  }
  const bom = source[0] === 0xef && source[1] === 0xbb && source[2] === 0xbf ? 3 : 0;
  const body = source.subarray(bom);
  if (body.length > STORE_LIMITS.size) tooLarge();
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
  } catch {
    return refuse('encoding', undefined, "terms.json isn't UTF-8.");
  }
}

const TOO_LARGE = `terms.json is larger than ${STORE_LIMITS.size / 1024 / 1024} MiB, the most the store may be.`;

function tooLarge(): never {
  refuse('too-large', undefined, TOO_LARGE);
}

/** What a term in the store and one waiting both hold. */
const DEFINED = ['term', 'definition', 'aliases', 'written', 'by', 'at'] as const;

/** The term at `at`, from its entry, `value`. */
function termOf(value: unknown, at: string): StoreTerm {
  const entry = object(value, at, at);
  only(entry, [...DEFINED, 'from', 'locked', 'suggestions', 'changes'], at);
  return {
    ...definedOf(entry, at),
    from: origin(field(entry, 'from', at), `${at}.from`),
    ...(Object.hasOwn(entry, 'locked') ? { locked: lock(entry['locked'], `${at}.locked`) } : {}),
    suggestions: list(entry, 'suggestions', at, STORE_LIMITS.suggestions, suggestion),
    changes: list(entry, 'changes', at, STORE_LIMITS.changes, change),
  };
}

/** The waiting term at `at`, from its entry, `value`. */
function waitingOf(value: unknown, at: string): WaitingTerm {
  const entry = object(value, at, at);
  only(entry, DEFINED, at);
  const defined = definedOf(entry, at);
  if (defined.written !== 'human') {
    refuse(
      'shape',
      `${at}.written`,
      `${at}.written is "human": only people add a term that waits.`,
    );
  }
  return { ...defined, written: defined.written };
}

/** What `entry`, at `at`, holds of a term, waiting or not. */
function definedOf(entry: Fields, at: string): Pick<StoreTerm, (typeof DEFINED)[number] | 'key'> {
  const term = termText(field(entry, 'term', at), `${at}.term`);
  return {
    key: termKey(term),
    term,
    definition: definition(field(entry, 'definition', at), `${at}.definition`),
    aliases: list(entry, 'aliases', at, STORE_LIMITS.aliases, termText),
    written: written(field(entry, 'written', at), `${at}.written`),
    by: account(field(entry, 'by', at), `${at}.by`),
    at: time(field(entry, 'at', at), `${at}.at`),
  };
}

function lock(value: unknown, at: string): Lock {
  const locked = object(value, at, at);
  only(locked, ['by', 'at'], at);
  return {
    by: account(field(locked, 'by', at), `${at}.by`),
    at: time(field(locked, 'at', at), `${at}.at`),
  };
}

function suggestion(value: unknown, at: string): Suggestion {
  const each = object(value, at, at);
  only(each, ['definition', 'written', 'by', 'from', 'at'], at);
  return {
    definition: definition(field(each, 'definition', at), `${at}.definition`),
    // Earlier versions left it out, and only agents suggested changes.
    written: Object.hasOwn(each, 'written') ? written(each['written'], `${at}.written`) : 'agent',
    by: account(field(each, 'by', at), `${at}.by`),
    from: pull(field(each, 'from', at), `${at}.from`),
    at: time(field(each, 'at', at), `${at}.at`),
  };
}

function change(value: unknown, at: string): Change {
  const each = object(value, at, at);
  only(each, ['definition', 'written', 'by', 'from', 'at'], at);
  return {
    definition: definition(field(each, 'definition', at), `${at}.definition`),
    written: written(field(each, 'written', at), `${at}.written`),
    by: account(field(each, 'by', at), `${at}.by`),
    from: origin(field(each, 'from', at), `${at}.from`),
    at: time(field(each, 'at', at), `${at}.at`),
  };
}

// Values.

type Fields = { readonly [key: string]: unknown };

/** `value` as an object, which `what` names in a message. */
function object(value: unknown, at: string | undefined, what: string): Fields {
  if (isFields(value)) return value;
  return refuse('shape', at, `${what} is an object, inside { and }.`);
}

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Refuses a field of `record`, at `at`, that isn't one of `fields`. */
function only(record: Fields, fields: readonly string[], at: string | undefined): void {
  for (const key of Object.keys(record)) {
    if (!fields.includes(key)) {
      const where = `${at === undefined ? '' : `${at}.`}${quote(key)}`;
      refuse('shape', where, `${where} isn't a field the store has.`);
    }
  }
}

/** `record`'s field `key`, which it must have. */
function field(record: Fields, key: string, at: string | undefined): unknown {
  const where = at === undefined ? key : `${at}.${key}`;
  if (!Object.hasOwn(record, key)) refuse('shape', where, `${where} is missing.`);
  return record[key];
}

/**
 * `record`'s field `key`, a list of at most `most`, each read with `each`: empty when it's left
 * out.
 */
function list<T>(
  record: Fields,
  key: string,
  at: string,
  most: number,
  each: (value: unknown, at: string) => T,
): T[] {
  if (!Object.hasOwn(record, key)) return [];
  const where = `${at}.${key}`;
  const value = record[key];
  if (!Array.isArray(value)) refuse('shape', where, `${where} is a list, inside [ and ].`);
  if (value.length > most) {
    refuse('too-many', where, `${where} holds ${value.length}, and holds at most ${most}.`);
  }
  return value.map((item, index) => each(item, `${where}[${index}]`));
}

/** A term or an alias: as an overview's glossary may name a term. */
function termText(value: unknown, at: string): string {
  if (typeof value !== 'string') refuse('shape', at, `${at} is a term, as a string.`);
  if (utf8Length(value, LIMITS.argument + 1) > LIMITS.argument) {
    refuse(
      'too-long',
      at,
      `${at} is longer than ${LIMITS.argument.toLocaleString('en-US')} bytes, the most a term may be.`,
    );
  }
  if (termKey(value) === '') refuse('shape', at, `${at} is empty.`);
  if (!isPlainTerm(value) || !readTerm(value).ok) {
    refuse(
      'shape',
      at,
      `${at} is plain text, with no line break, tab, invisible or control character, and no space at either end.`,
    );
  }
  return value;
}

/**
 * A definition: on one line, so with no control character, and holding no invisible one, within
 * its limit, and read as Markdown, only text, inline code, and links to code and terms.
 */
function definition(value: unknown, at: string): string {
  if (typeof value !== 'string') refuse('shape', at, `${at} is a definition, as a string.`);
  if (value.trim() === '') refuse('shape', at, `${at} is empty.`);
  if (utf8Length(value, STORE_LIMITS.definition + 1) > STORE_LIMITS.definition) {
    refuse(
      'too-long',
      at,
      `${at} is longer than ${STORE_LIMITS.definition.toLocaleString('en-US')} bytes, the most a definition may be.`,
    );
  }
  if (UNSAFE.test(value)) {
    refuse('shape', at, `${at} holds a line break, or an invisible or control character.`);
  }
  const not = notDefinitionText(value);
  if (not?.why !== undefined) refuse('shape', at, `${at} holds ${not.what}. ${not.why}`);
  if (not !== undefined) {
    refuse(
      'shape',
      at,
      `${at} holds ${not.what}. A definition holds only text, inline code, and links to code and terms.`,
    );
  }
  return value;
}

function written(value: unknown, at: string): Written {
  if (value === 'agent' || value === 'human') return value;
  return refuse('shape', at, `${at} is "agent" or "human".`);
}

/**
 * A GitHub login: letters, digits and hyphens, not starting with a hyphen, at most 39 in all, and
 * `[bot]` after an app's.
 */
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}(?:\[bot\])?$/;

function account(value: unknown, at: string): Account {
  const record = object(value, at, at);
  const keys = Object.keys(record);
  const kind = keys.length === 1 ? keys[0] : undefined;
  if (kind === 'login') {
    const login = record['login'];
    if (typeof login === 'string' && LOGIN.test(login)) return { login };
    refuse('shape', `${at}.login`, `${at}.login is a GitHub account's login, such as "octocat".`);
  }
  if (kind === 'name') {
    const given = record['name'];
    const where = `${at}.name`;
    if (typeof given !== 'string' || given.trim() === '' || UNSAFE.test(given)) {
      refuse('shape', where, `${where} is a git name, with no invisible or control character.`);
    }
    if (utf8Length(given, STORE_LIMITS.name + 1) > STORE_LIMITS.name) {
      refuse(
        'too-long',
        where,
        `${where} is longer than ${STORE_LIMITS.name} bytes, the most a name may be.`,
      );
    }
    return { name: given };
  }
  return refuse(
    'shape',
    at,
    `${at} holds one field: "login", a GitHub account's, or "name", a git name GitHub couldn't map to one.`,
  );
}

/** The largest number GitHub gives a pull request. */
const MAX_PR = 2 ** 31 - 1;

/** `lo`, or `#` and a pull request's number. */
function origin(value: unknown, at: string): Origin {
  if (value === 'lo') return 'lo';
  const number = pullOf(value);
  if (number !== undefined) return number;
  return refuse('shape', at, `${at} is "#" and a pull request's number, such as "#4797", or "lo".`);
}

/** `#` and a pull request's number. */
function pull(value: unknown, at: string): number {
  const number = pullOf(value);
  if (number !== undefined) return number;
  return refuse('shape', at, `${at} is "#" and a pull request's number, such as "#4797".`);
}

function pullOf(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^#[1-9][0-9]{0,9}$/.test(value)) return undefined;
  const number = Number(value.slice(1));
  return number <= MAX_PR ? number : undefined;
}

const TIME =
  /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]{1,9})?Z$/;

/** The days in each month of a year that isn't a leap year. */
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/** An RFC 3339 time in UTC, to the second or finer: `2026-11-27T10:30:00Z`. */
function time(value: unknown, at: string): string {
  if (typeof value === 'string' && isTime(value)) return value;
  return refuse('shape', at, `${at} is a time in UTC, such as "2026-11-27T10:30:00Z".`);
}

/** Whether `text` is a time {@link TIME} matches, on a day its month has. */
function isTime(text: string): boolean {
  const match = TIME.exec(text);
  if (!match) return false;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    second === undefined
  ) {
    return false;
  }
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = month === 2 && leap ? 29 : DAYS[month - 1];
  return (
    days !== undefined && day >= 1 && day <= days && hour <= 23 && minute <= 59 && second <= 59
  );
}
