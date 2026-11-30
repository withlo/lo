// The overview's jobs: reading `artifact.md`, checking the overview against what main read of its
// commit and code, and reading the repository's definitions, each drawn as the overview draws its
// glossary's, or only which pull requests their terms wait for; and for an edit of a term, reading
// the definition being written, and making the edit, or another change to a term, in `terms.json`
// for main to write, as for deleting a term. Pure work on what the window and main send: nothing
// here reads the repository, the disk or the network. The readers the check runs with answer only
// from what main read, and fail what it didn't, which leaves that figure or code unread.

import {
  aliasesOf,
  changeTerm,
  checkArtifact,
  definitionBlocks,
  editTerm,
  editWaiting,
  emptyStore,
  fittedStoreText,
  hidesDefinition,
  hidesText,
  joinNow,
  LIMITS,
  notDefinitionText,
  parseArtifact,
  parseStore,
  readTerm,
  removeTerm,
  removeWaiting,
  SIZE_ONLY,
  termKey,
  type CheckedArtifact,
  type CodeReader,
  type EditResult,
  type FileAnswer,
  type HeldTerm,
  type Overview,
  type OverviewFiles,
  type RemoveResult,
  type Store,
  type StoreTerm,
  type TermEdit,
  type WaitingTerm,
} from '@lo/artifact';
import type { Inline } from '@lo/markdown';

import { defineRunner } from '../../../background/runners.ts';
import type { TermNow, WaitingSeen } from '../contract.ts';
import {
  codeFiles,
  contract,
  treeEntries,
  type ChangeInput,
  type CheckInput,
  type DraftRead,
  type Drawn,
  type EditInput,
  type EditMade,
  type Parsed,
  type Removed,
  type RemoveInput,
  type TermsRead,
} from '../jobs.ts';

export default defineRunner(contract, {
  parse: {
    run: ({ artifact }) => parseOverview(artifact),
    // The parse is bounded on any input, within seconds.
    limits: { deadline: 30_000 },
    // A tab that opens on its overview waits for the parse and the check, within the bound: on
    // workers started for them, loading would take most of it on a slow machine.
    warm: true,
  },
  check: {
    run: (input) => checkOverview(input),
    // The parse again, and every figure through `sanitizeSvg`.
    limits: { deadline: 60_000 },
    warm: true,
  },
  store: {
    run: ({ bytes }) => readTerms(bytes),
    // Bounded on any input: 2 MiB of JSON, and its definitions, read once each.
    limits: { deadline: 30_000 },
  },
  waits: {
    run: ({ bytes }) => waitedFor(bytes),
    // As the store's, without drawing it.
    limits: { deadline: 30_000 },
  },
  draft: {
    run: (input) => readDraft(input),
    // One definition of at most 2,048 characters. Edit term reads one as each key is typed.
    limits: { deadline: 10_000 },
    warm: true,
  },
  edit: {
    run: (input) => makeEdit(input),
    // The store read, the edit made, and the store written and read again: 2 MiB of JSON, twice.
    limits: { deadline: 30_000 },
    // A save the reader waits on, made inside the account's turn of writes, which holds its reads
    // and writes until it's done: never behind main's other jobs.
    asked: true,
  },
  change: {
    run: (input) => makeChange(input),
    // As an edit.
    limits: { deadline: 30_000 },
    asked: true,
  },
  remove: {
    run: (input) => makeRemoval(input),
    // As an edit's: the store read, and written and read again.
    limits: { deadline: 30_000 },
    asked: true,
  },
});

/**
 * A term's edit being written, read as the store would hold it: whether its name is one a term may
 * have; its definition, as the blocks it draws as and the terms it links to, or what it holds that
 * a definition can't; and its other forms, with their keys.
 */
export function readDraft(draft: {
  term: string;
  definition: string;
  aliases: readonly string[];
}): DraftRead {
  const aliases = aliasesOf(draft.term, draft.aliases).map((name) => ({
    name,
    key: termKey(name),
    plain: isPlain(name),
  }));
  return {
    // With nothing written yet, nothing's wrong with it.
    plain: termKey(draft.term) === '' || isPlain(draft.term),
    definition: draftDefinition(draft.definition),
    aliases,
  };
}

/** Whether `name`, a term's, is one the store takes: all of it seen, and no longer than one may be. */
function isPlain(name: string): boolean {
  return readTerm(name).ok && !hidesText(name);
}

/** What a definition can't hold, as one that hides some of its text does. */
const HIDDEN = { what: 'a control or invisible character', why: undefined };

/** A definition being written, `text`, as the store would hold it. */
function draftDefinition(text: string): DraftRead['definition'] {
  const not = hidesDefinition(text) ? HIDDEN : notDefinitionText(text);
  const blocks = not === undefined ? definitionBlocks(text) : undefined;
  if (blocks === undefined) {
    return { ok: false, what: not?.what ?? 'formatting', why: not?.why ?? null };
  }
  const terms = new Set<string>();
  const visit = (inlines: readonly Inline<Overview>[]) => {
    for (const inline of inlines) {
      if (inline.kind !== 'link') continue;
      if (inline.target.kind === 'term') terms.add(inline.target.key);
      visit(inline.children);
    }
  };
  for (const block of blocks) if (block.kind === 'paragraph') visit(block.children);
  return { ok: true, blocks, terms: [...terms] };
}

/**
 * The edit `input` names made in its `terms.json`, as `overview.edit` makes it: the file, written
 * again with it, within the store's size and read back as the store.
 */
export function makeEdit(input: EditInput): EditMade {
  let store = emptyStore();
  if (input.bytes !== null) {
    const read = parseStore(input.bytes);
    if (!read.ok) return { kind: 'unreadable', problem: read.problem };
    store = read.store;
  }
  const { term, definition, aliases, login, at } = input.edit;
  const made = editIn(store, input, { term, definition, aliases, by: { login }, at });
  switch (made.kind) {
    case 'same':
    case 'refused':
      return made;
    case 'changed':
      return { kind: 'changed', term: made.term === undefined ? null : heldNow(made.term) };
    case 'edited': {
      const text = fittedStoreText(made.store);
      if (text === undefined) return { kind: 'tooLarge' };
      return written(text);
    }
    default:
      made satisfies never;
      throw new Error('An edit came to nothing known.');
  }
}

/** `edit` made in `store` where `input` says: among the store's own terms, or those that wait. */
function editIn(store: Store, input: EditInput, edit: TermEdit): EditResult<HeldTerm> {
  const { key, base, waits } = input;
  if (waits === null) {
    const made = editTerm(store, key, base, edit);
    if (made.kind !== 'changed') return made;
    return { kind: 'changed', term: made.term && { in: 'store', term: made.term } };
  }
  switch (waits.join) {
    case 'merge':
      return editWaiting(store, waits.pull, key, base, edit);
    case 'now': {
      const { pull, seen } = waits;
      const waiting = store.waiting.get(pull)?.get(key);
      // Changed since the reader saw it: theirs to see, neither joined nor dropped.
      if (seen && waiting && shownOf(waiting) !== shownOf(seen)) {
        return { kind: 'changed', term: { in: 'waiting', pr: pull, term: waiting } };
      }
      const made = joinNow(store, pull, key, base, edit);
      const over = seen !== undefined && (made.kind === 'changed' || made.kind === 'same');
      return (over ? overOwn(store, pull, input, edit) : undefined) ?? made;
    }
    default:
      throw new Error(`A term can’t join ${String(waits.join satisfies never)}.`);
  }
}

/** All of a term that waits that a reader sees, to tell one from another. */
function shownOf({ definition, aliases, by, at }: WaitingSeen | WaitingTerm): string {
  return JSON.stringify([definition, aliases, 'login' in by ? [by.login] : by.name, at]);
}

/**
 * `edit` made of the store's own term that `input` names, where the same term waits for pull request
 * `pull` too, and waits no more; or undefined where it doesn't, or the store's isn't as the edit
 * started from it.
 */
function overOwn(
  store: Store,
  pull: number,
  { key, base }: EditInput,
  edit: TermEdit,
): EditResult<HeldTerm> | undefined {
  const waiting = store.waiting.get(pull)?.get(key);
  if (!waiting || !store.terms.has(key)) return undefined;
  const left = removeWaiting(store, pull, key, waiting);
  if (left.kind !== 'deleted') return undefined;
  const made = editTerm(left.store, key, base, edit);
  if (made.kind === 'same') return { kind: 'edited', store: left.store };
  return made.kind === 'changed' ? undefined : made;
}

/**
 * The change `input` names made in its `terms.json`, as `overview.change` makes it, as an edit is
 * made: `changed` where the term isn't as the reader saw it, with the term as it is now.
 */
export function makeChange(input: ChangeInput): EditMade {
  const read = parseStore(input.bytes);
  if (!read.ok) return { kind: 'unreadable', problem: read.problem };
  const made = changeTerm(read.store, input.key, input.change);
  switch (made.kind) {
    case 'same':
    case 'refused':
      return made;
    case 'stale': {
      const { term } = made;
      if (term === undefined) return { kind: 'changed', term: null };
      const suggestions = term.suggestions.map(({ from, at }) => ({ from, at }));
      return { kind: 'changed', term: { ...termNow(term), suggestions } };
    }
    case 'changed': {
      const text = fittedStoreText(made.store);
      return text === undefined ? { kind: 'tooLarge' } : written(text);
    }
    default:
      made satisfies never;
      throw new Error('A change came to nothing known.');
  }
}

/**
 * The term `input` names deleted from its `terms.json`, as `overview.remove` makes it: the file,
 * written again without it and read back as the store; `same`, where it holds no such term; or
 * what the term is now, where it isn't as the delete started from it.
 */
export function makeRemoval(input: RemoveInput): Removed {
  const read = parseStore(input.bytes);
  if (!read.ok) return { kind: 'unreadable', problem: read.problem };
  const { key, base, waits } = input;
  const made =
    waits === null
      ? nowOf(removeTerm(read.store, key, base), termNow)
      : nowOf(removeWaiting(read.store, waits, key, base), (term) => waitingNow(term, waits));
  switch (made.kind) {
    case 'same':
    case 'changed':
      return made;
    case 'deleted': {
      const text = fittedStoreText(made.store);
      return text === undefined ? { kind: 'tooLarge' } : written(text);
    }
    default:
      made satisfies never;
      throw new Error('A delete came to nothing known.');
  }
}

/** `result`, with what the term is now as `now` tells main of it. */
function nowOf<T>(result: RemoveResult<T>, now: (term: T) => TermNow): RemoveResult<TermNow> {
  return result.kind === 'changed' ? { kind: 'changed', term: now(result.term) } : result;
}

/** A term as an edit found it, as main is told of it. */
function heldNow(held: HeldTerm): TermNow {
  return held.in === 'store' ? termNow(held.term) : waitingNow(held.term, held.pr);
}

/** A term that waits for pull request `pr`, as main is told of it. */
function waitingNow(term: WaitingTerm, pr: number): TermNow {
  return {
    term: term.term,
    definition: term.definition,
    aliases: [...term.aliases],
    written: term.written,
    by: term.by,
    from: pr,
    at: term.at,
    waits: true,
  };
}

/** A term as the store holds it now, as main is told of it. */
function termNow(term: StoreTerm): TermNow {
  return {
    term: term.term,
    definition: term.definition,
    aliases: [...term.aliases],
    written: term.written,
    by: term.by,
    from: term.from,
    at: term.at,
  };
}

/**
 * `text`, the store written again, as main is to write it, once it reads back as the store:
 * anything else would leave the definitions unreadable to every reader.
 */
function written(text: string): Extract<EditMade, { kind: 'edited' | 'unreadable' }> {
  const again = parseStore(new TextEncoder().encode(text));
  if (!again.ok) return { kind: 'unreadable', problem: again.problem };
  return { kind: 'edited', text };
}

/**
 * `terms.json` read as the repository's definitions, each drawn as the overview's tree draws a
 * glossary item's.
 */
export function readTerms(bytes: Uint8Array): TermsRead {
  const read = parseStore(bytes);
  if (!read.ok) return read;
  const { store } = read;
  return {
    ok: true,
    format: store.format,
    terms: [...store.terms.values()].map((term) => ({
      ...drawn(term),
      changes: term.changes.map(drawn),
      suggestions: term.suggestions.map(drawn),
    })),
    names: [...store.names],
    waiting: [...store.waiting].map(([pr, terms]) => [pr, [...terms.values()].map(drawn)]),
  };
}

/** The pull requests terms wait for in `terms.json`, by their numbers: none where it isn't the store. */
export function waitedFor(bytes: Uint8Array): number[] {
  const read = parseStore(bytes);
  return read.ok ? [...read.store.waiting.keys()] : [];
}

/** A definition of the store's, with the blocks it's drawn as. */
function drawn<T extends { definition: string }>(each: T): T & Drawn {
  // The store holds only what a definition may, so every one draws.
  return { ...each, blocks: definitionBlocks(each.definition) ?? [] };
}

/**
 * `artifact.md` read, with the files main reads for its checks: past the limit on figures, which
 * makes the overview invalid, the checks read none of the rest.
 */
export function parseOverview(artifact: Uint8Array): Parsed {
  const parsed = parseArtifact(artifact);
  const shown = parsed.figures.slice(0, LIMITS.figures);
  const figures = [...new Set(shown.map(({ path }) => path))];
  return { parsed, code: codeFiles(parsed.references), figures };
}

/** Checks an overview against what main read, as `overview.check` does. */
export function checkOverview(input: CheckInput): Promise<CheckedArtifact> {
  const parsed = input.artifact === null ? undefined : parseArtifact(input.artifact);
  const files: OverviewFiles = {
    entries: treeEntries(input.entries),
    read: figureReader(input.figures),
  };
  const on = input.stack === undefined ? { pr: input.pr } : { stack: input.stack };
  return checkArtifact(parsed, files, codeReader(input.code), on);
}

/** A file of `size` bytes, of which `bytes` are its start, as a reader answers a read of `cap`. */
function answer(size: number, bytes: Uint8Array, cap: number): FileAnswer {
  const wanted = Math.min(size, cap);
  if (bytes.length >= wanted) return { kind: 'file', size, bytes: bytes.subarray(0, wanted) };
  // A file too large for any check to read comes with its size alone.
  if (size > SIZE_ONLY) return { kind: 'file', size, bytes: new Uint8Array() };
  throw new Error('Main read less of the file than the check reads.');
}

/** Reads the figures main read, as `files` answered each; any other is unread. */
function figureReader(figures: CheckInput['figures']): OverviewFiles['read'] {
  // Paths no longer than any figure's, so each can be a key. The first answer for a path counts.
  const byPath = new Map<string, CheckInput['figures'][number]['file']>();
  for (const { path, file } of figures) if (!byPath.has(path)) byPath.set(path, file);
  return async (path, cap) => {
    const file = byPath.get(path);
    switch (file?.kind) {
      case 'file':
        return answer(file.size, file.bytes ?? new Uint8Array(), cap);
      case 'missing':
        return { kind: 'missing' };
      case 'notFile':
        return { kind: 'notFile', is: file.is };
      case 'refused':
      case 'unread':
      case undefined:
        throw new Error('Main has no answer for the figure.');
      default:
        file satisfies never;
        throw new Error('Main has no answer for the figure.');
    }
  };
}

/** Reads the code main read, at the commit it read it at; with none, all of it is unread. */
function codeReader(code: CheckInput['code']): CodeReader {
  const byPath = new Map<string, NonNullable<CheckInput['code']>['files'][number]['answer']>();
  for (const { path, answer: each } of code?.files ?? []) {
    if (!byPath.has(path)) byPath.set(path, each);
  }
  return async (commit, path, cap) => {
    const file = commit === code?.commit ? byPath.get(path) : undefined;
    switch (file?.kind) {
      case 'file':
        // A file named whole is only looked for: its size isn't asked for.
        if (file.size === null) {
          if (cap === 0) return { kind: 'file', size: 0, bytes: new Uint8Array() };
          throw new Error('Main read none of the file.');
        }
        return answer(file.size, file.bytes, cap);
      case 'tooLarge':
        // Larger than the checks read of a file, by how much main didn't learn: past it is all
        // they look at.
        return { kind: 'file', size: SIZE_ONLY + 1, bytes: new Uint8Array() };
      case 'missing':
      case 'noCommit':
        return { kind: file.kind };
      case 'notFile':
        return { kind: 'notFile', is: file.is };
      case 'unread':
      case undefined:
        throw new Error('Main has no answer for the code.');
      default:
        file satisfies never;
        throw new Error('Main has no answer for the code.');
    }
  };
}
