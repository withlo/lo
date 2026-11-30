// The overview's jobs in the background process: reading `artifact.md`, checking the overview
// against what main read of its commit and its code, and reading the repository's definitions,
// `terms.json`. The window sends them what main read, as it does the diff's texts, and keeps what
// comes back. The check takes nothing the window worked out:
// it reads `artifact.md` again, rather than take a parse, and answers its readers only from what
// main read. And for an edit of a term: the definition being written, read as the store would hold
// it, for the window; and the edit made in `terms.json`, for main, which writes what comes back.
// For main, too, which pull requests terms wait for.
// Nothing here calls Node or Electron, or loads `@lo/artifact`, which the window doesn't bundle.

import type {
  Change,
  CheckedArtifact,
  CodeReference,
  OverviewBlock,
  ParsedArtifact,
  StoreProblem,
  StoreTerm,
  Suggestion,
  TreeEntry,
  WaitingTerm as StoreWaiting,
} from '@lo/artifact';
import { z } from 'zod';

import { reply } from '../../ipc/contract.ts';
import { defineJobs } from '../../ipc/jobs.ts';
import { login } from '../accounts/contract.ts';
import { oid } from '../tab/contract.ts';
import {
  ALIASES_LIMIT,
  CODE_LIMIT,
  DEFINITION_TEXT,
  editBase,
  entry,
  PATH_LIMIT,
  STORE_BYTES,
  TERM_TEXT,
  termChange,
  termEdit,
  type Entry,
  type TermNow,
} from './contract.ts';

/**
 * The most bytes of `artifact.md` the checks read, its limit and a byte-order mark: `@lo/artifact`'s
 * `ARTIFACT_READ`. A larger one is too large, and isn't read.
 */
export const ARTIFACT_BYTES = 256 * 1024 + 3;

/**
 * The most bytes of a file the checks read: `@lo/artifact`'s `SIZE_ONLY`. A larger file comes with
 * its size alone.
 */
export const FILE_BYTES = 10 * 1024 * 1024;

/** How much of a figure the checks read first: `@lo/artifact`'s `FIGURE_HEAD`. */
export const FIGURE_HEAD = 4 * 1024;

/** The most bytes in an SVG figure, which the checks read whole: `@lo/artifact`'s `LIMITS.svg`. */
export const SVG_BYTES = 512 * 1024;

/** The most figures an overview shows: `@lo/artifact`'s `LIMITS.figures`. */
export const FIGURES_LIMIT = 100;

/**
 * The most files and folders main lists of an overview's commit: one past `@lo/artifact`'s
 * `LIMITS.entries`, and `artifact.md` wherever it is.
 */
export const ENTRIES_LIMIT = 500 + 2;

/** Bytes, at most `limit` of them. */
const byteArray = (limit: number) =>
  z.custom<Uint8Array>(
    (value) => value instanceof Uint8Array && value.length <= limit,
    `bytes, at most ${limit} of them`,
  );

/** A path an overview names: a target's, or a figure's. */
const namedPath = z.string().min(1).max(PATH_LIMIT);

/** A file of the overview's commit, as main's `files` answers it. */
const overviewFile = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('file'),
    size: z.number().int().nonnegative(),
    bytes: byteArray(FILE_BYTES).nullable(),
  }),
  z.strictObject({ kind: z.literal('missing') }),
  z.strictObject({ kind: z.literal('notFile'), is: z.enum(['link', 'folder', 'submodule']) }),
  z.strictObject({ kind: z.literal('refused') }),
  z.strictObject({ kind: z.literal('unread'), why: z.string() }),
]);

/** A file the overview's code names, as main's `code` answers it. */
const codeAnswer = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('file'),
    size: z.number().int().nonnegative().nullable(),
    bytes: byteArray(FILE_BYTES),
  }),
  z.strictObject({ kind: z.literal('tooLarge') }),
  z.strictObject({ kind: z.literal('missing') }),
  z.strictObject({ kind: z.literal('notFile'), is: z.enum(['link', 'folder', 'submodule']) }),
  z.strictObject({ kind: z.literal('noCommit') }),
  z.strictObject({ kind: z.literal('unread'), why: z.string() }),
]);

/** What `overview.check` takes. */
export const checkInput = z.strictObject({
  /** `artifact.md` as main read it, whole; null when it wasn't read. */
  artifact: byteArray(ARTIFACT_BYTES).nullable(),
  /** The overview's commit: its files and folders, as main listed them. */
  entries: z.array(entry).max(ENTRIES_LIMIT),
  /** The pull request whose ref holds the overview: none for a stack's overview. */
  pr: z.number().int().positive().optional(),
  /** The stack whose ref holds the overview, for a stack's overview. */
  stack: z.number().int().positive().optional(),
  /** Its figures, by path, as main's `files` answered them. */
  figures: z.array(z.strictObject({ path: namedPath, file: overviewFile })).max(FIGURES_LIMIT),
  /**
   * Its code, by path, as main's `code` answered it, at the commit main read it at; null when
   * main hasn't read it.
   */
  code: z
    .strictObject({
      commit: oid,
      files: z.array(z.strictObject({ path: namedPath, answer: codeAnswer })).max(CODE_LIMIT),
    })
    .nullable(),
});
export type CheckInput = z.output<typeof checkInput>;

/** A file an overview's code names, and whether it names its lines, as main's `code` reads it. */
export interface CodeFile {
  path: string;
  lines: boolean;
}

/**
 * What reading `artifact.md` found: the parse, and what main reads for the checks: the files its
 * code names, each once, in the order the overview first names it, as the checks read them; and
 * its figures, each once, in the order it first shows them.
 */
export interface Parsed {
  parsed: ParsedArtifact;
  code: CodeFile[];
  figures: string[];
}

/** A definition of the repository's, with the blocks the overview's tree draws it as. */
export interface Drawn {
  definition: string;
  blocks: OverviewBlock[];
}

/**
 * A term of the repository's definitions, as `@lo/artifact`'s `parseStore` reads it, with each of
 * its definitions drawn: its own, its earlier ones' and its suggestions'.
 */
export interface StoredTerm extends Omit<StoreTerm, 'changes' | 'suggestions'>, Drawn {
  changes: (Change & Drawn)[];
  suggestions: (Suggestion & Drawn)[];
}

/** A term people added that waits for a pull request to merge, with its definition drawn. */
export interface WaitingTerm extends StoreWaiting, Drawn {}

/**
 * What reading `terms.json` gave: its format, its terms in the order it holds them, each name a
 * term goes by, its own and its aliases', with its term's key, and the terms that wait for each
 * pull request to merge, by its number, in the order the file holds them; or why it can't be used.
 */
export type TermsRead =
  | {
      ok: true;
      format: number;
      terms: StoredTerm[];
      names: [name: string, key: string][];
      waiting: [pr: number, terms: WaitingTerm[]][];
    }
  | { ok: false; problem: StoreProblem };

/** What `overview.edit` takes: `terms.json` as main read it, and the edit to make in it. */
export const editInput = z.strictObject({
  /** `terms.json`, whole, as the ref holds it; null where there's no ref, for the first. */
  bytes: byteArray(STORE_BYTES).nullable(),
  /** The term's key. */
  key: z.string().min(1).max(TERM_TEXT),
  /** The term as the edit started from it: null for one the definitions didn't hold. */
  base: editBase.nullable(),
  /** The pull request it waits for, or did, and whether it's to wait or to join now (`termEdit`). */
  waits: termEdit.shape.waits,
  edit: z.strictObject({
    /** The term as written, which adds it back if it was deleted. */
    term: z.string().min(1).max(TERM_TEXT),
    definition: z.string().max(DEFINITION_TEXT),
    aliases: z.array(z.string().max(TERM_TEXT)).max(ALIASES_LIMIT),
    /** The account it's by. */
    login,
    /** When, as an RFC 3339 time in UTC, to the second. */
    at: z.string().max(40),
  }),
});
export type EditInput = z.output<typeof editInput>;

/** What `overview.change` takes: `terms.json` as main read it, and the change to the term `key`. */
export const changeInput = z.strictObject({
  bytes: byteArray(STORE_BYTES),
  key: z.string().min(1).max(TERM_TEXT),
  change: termChange,
});
export type ChangeInput = z.output<typeof changeInput>;

/**
 * What `overview.remove` takes: `terms.json` as main read it, the key of the term to delete, and
 * the term as the delete started from it.
 */
export const removeInput = z.strictObject({
  bytes: byteArray(STORE_BYTES),
  key: z.string().min(1).max(TERM_TEXT),
  base: editBase,
  /** The pull request the term waits for, for one that does. */
  waits: termEdit.shape.waits.unwrap().shape.pull.nullable(),
});
export type RemoveInput = z.output<typeof removeInput>;

/**
 * What deleting a term from `terms.json` came to, as making an edit can, but never `refused`: and
 * `changed` always with what the term is now, since one deleted already is `same`.
 */
export type Removed =
  Exclude<EditMade, { kind: 'changed' | 'refused' }> | { kind: 'changed'; term: TermNow };

/**
 * What making an edit in `terms.json` came to: `edited`, the file with it, within the store's size,
 * which reads back as the store; `same`, where it holds the edit already; `changed`, where the term
 * isn't as the edit started from it, with what it is now, none for a term deleted; `refused`, where
 * the store can't hold it, in a sentence; `unreadable`, where the file can't be read as the store;
 * `tooLarge`, where with it the file would be larger than the store may be.
 */
export type EditMade =
  | { kind: 'edited'; text: string }
  | { kind: 'same' }
  | { kind: 'changed'; term: TermNow | null }
  | { kind: 'refused'; message: string }
  | { kind: 'unreadable'; problem: StoreProblem }
  | { kind: 'tooLarge' };

/**
 * A term's edit being written, as the store would hold it: whether its name is one a term may have,
 * `plain` text, all of which is seen; its definition, as the blocks it draws as and the terms its
 * links name, by their keys, in order, each once, or, where it holds what a definition can't, what
 * that is (`what`, such as "bold text") and, for a link whose address is wrong, why; and its other
 * forms, each once, without the term itself, with the key each goes by, and whether it's plain too.
 */
export interface DraftRead {
  plain: boolean;
  definition:
    | { ok: true; blocks: OverviewBlock[]; terms: string[] }
    | { ok: false; what: string; why: string | null };
  aliases: { name: string; key: string; plain: boolean }[];
}

export const contract = defineJobs('overview', {
  /** Reads `artifact.md`, as main read it, whole. */
  parse: {
    input: z.strictObject({ artifact: byteArray(ARTIFACT_BYTES) }),
    reply: reply<Parsed>(),
  },
  /**
   * Checks an overview: reads `artifact.md` again and checks it against what main read of its
   * commit and its code. Each figure's and code block's state follows the parse's order: the
   * outcome's code is the parse's `references`, and its figures its `figures`, one for one.
   */
  check: {
    input: checkInput,
    reply: reply<CheckedArtifact>(),
  },
  /** Reads `terms.json`, as main read it, whole, as the repository's definitions. */
  store: {
    input: z.strictObject({ bytes: byteArray(STORE_BYTES) }),
    reply: reply<TermsRead>(),
  },
  /**
   * Which pull requests terms wait for in `terms.json`, as main read it, by their numbers, for main:
   * none where it can't be read.
   */
  waits: {
    input: z.strictObject({ bytes: byteArray(STORE_BYTES) }),
    reply: reply<number[]>(),
  },
  /** Reads a term's edit being written, as the store would hold it, for Edit term to show it. */
  draft: {
    input: z.strictObject({
      term: z.string().max(TERM_TEXT),
      definition: z.string().max(DEFINITION_TEXT),
      aliases: z.array(z.string().max(TERM_TEXT)).max(ALIASES_LIMIT),
    }),
    reply: reply<DraftRead>(),
  },
  /**
   * Makes an edit of a term in `terms.json`, as main read it, for main to write: the term is as
   * the edit started from it, else what it is now comes back.
   */
  edit: {
    input: editInput,
    reply: reply<EditMade>(),
  },
  /**
   * Makes a change to a term in `terms.json`, as main read it, for main to write, as `edit` makes an
   * edit: `changed` where the term, or the suggestion it accepts, is gone.
   */
  change: {
    input: changeInput,
    reply: reply<EditMade>(),
  },
  /**
   * Deletes a term from `terms.json`, as main read it, for main to write: `same` where it holds no
   * such term, as one deleted already; where it isn't as the delete started from it, what it is
   * now.
   */
  remove: {
    input: removeInput,
    reply: reply<Removed>(),
  },
});

/**
 * The files `references` name, as the checks read them: each once, in the order of the line that
 * first names it, with whether any names its lines.
 */
export function codeFiles(references: readonly CodeReference[]): CodeFile[] {
  const files = new Map<string, CodeFile>();
  for (const { target } of references) {
    const known = files.get(target.path);
    if (known) known.lines ||= target.lines !== undefined;
    else files.set(target.path, { path: target.path, lines: target.lines !== undefined });
  }
  return [...files.values()];
}

/** What GitHub writes in place of bytes of a path that aren't UTF-8. */
const REPLACEMENT = '�';

/**
 * The bytes of `path`, a path as GitHub's listing writes it, as the commit stores it as far as
 * can be told: its UTF-8, with a byte that's never UTF-8 for each U+FFFD, which GitHub writes for
 * bytes that weren't. Such a path isn't UTF-8 to the checks, as it isn't in the commit.
 */
export function pathBytes(path: string): Uint8Array {
  if (!path.includes(REPLACEMENT)) return new TextEncoder().encode(path);
  const encoder = new TextEncoder();
  const parts = path.split(REPLACEMENT).map((part) => encoder.encode(part));
  const bytes = new Uint8Array(
    parts.reduce((sum, part) => sum + part.length, 0) + parts.length - 1,
  );
  let at = 0;
  for (const [index, part] of parts.entries()) {
    if (index > 0) bytes[at++] = 0xff;
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/** `entries` as the overview's checks take a commit's. */
export function treeEntries(entries: readonly Entry[]): TreeEntry[] {
  return entries.map(({ path, kind, size }): TreeEntry => {
    const bytes = pathBytes(path);
    // A file or link GitHub gives no size for has none: the checks refuse such a commit.
    if (kind === 'file' || kind === 'link') return { path: bytes, kind, size: size ?? Number.NaN };
    return { path: bytes, kind };
  });
}
