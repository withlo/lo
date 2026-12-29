// Files shown whole, in a pull request's tab's whole-file view: which file each tab has open, in
// which version, and what main read of it from the local copy, highlighted in the background as
// the diff's files are; and where the reader is in it. What's read of it stays as it is while it's
// read again at a newer push. The file and the place are kept across restarts, while the tab's open.
// A file is known by the tree's key and, in the views, by the tab's id for it, the diff's own, so a
// place in the tab's history names the same file in the diff and here; a path is never a key, since
// one can be long enough to slow any map keyed by it.

import { defaultBudget, splitLines } from '@lo/diff';
import type { Target } from '@lo/ui/commands';
import type { FileView, FileViewport, LineChange } from '@lo/ui/code';
import { z } from 'zod';

import { IpcError } from '../../../ipc/contract.ts';
import { tabState } from '../../tab/window/shared.ts';
import { fileKey, treePath, type TreePath } from '../../tree/contract.ts';
import {
  version as anyVersion,
  type DiffState,
  type FileVersions,
  type Version,
  type WholeText,
} from '../contract.ts';
import { lineNow, lineStill, nearby, type Nearby, nearbyLines } from './carried.ts';
import { diffJobs, main } from './main.ts';
import { loaderOf } from './tabs.ts';

/** The whole-file view's id among a pull request's tab's middle views. */
export const WHOLE_VIEW = 'diff.whole';

/** The diff's id among them. */
export const DIFF_VIEW = 'diff.view';

/** What opening a file whole asks of its view: where its cursor goes, and whether focus does. */
export interface Ask {
  readonly at: Target | undefined;
  /** What's around `at`'s line in the revision it's of, to find it by in the one the file is read at. */
  readonly near?: Nearby | undefined;
  /** The commit whose tree has `at`'s line where it says, if that's known. */
  readonly of?: string | undefined;
  readonly focus: boolean;
  /** Counts the asks, so the view answers each once. */
  readonly count: number;
}

/** A file a tab has open whole. */
export interface Opened {
  /** Its key, as the tree names it. */
  readonly key: string;
  /** Its id in the tab's views: the diff's for it, if the pull request changes it. */
  readonly id: string;
  /**
   * Its whole path, as main sent it with its key, which a key made of a long path's digest doesn't
   * hold: a changed file's in the head, or for one the pull request deletes, in the base.
   */
  readonly path: TreePath;
  readonly version: Version;
  /** Lines picked out in it, as a block of an overview that points at them has them marked. */
  readonly marked?: { readonly from: number; readonly to: number } | undefined;
  readonly ask: Ask;
}

const keptFile = z.object({
  key: z.string(),
  path: treePath,
  version: anyVersion,
  marked: z.object({ from: z.number(), to: z.number() }).optional(),
});

/** What opening a file asks as it's back after a restart: nothing, so its view asks its place. */
const BACK: Ask = { at: undefined, focus: false, count: 0 };

/** The file each tab has open whole, if any. */
export const opened = tabState<Opened | undefined, z.output<typeof keptFile>>(() => undefined, {
  part: 'whole',
  schema: keptFile,
  write: (open) =>
    open && { key: open.key, path: open.path, version: open.version, marked: open.marked },
  read: (kept, tab) => ({ ...kept, id: loaderOf(tab).ids.of(kept.key), ask: BACK }),
});

const keptLine = z.object({
  key: z.string(),
  version: anyVersion,
  cursor: z.number().int().positive(),
  top: z.object({ line: z.number().int().positive(), offset: z.number() }),
  near: z.object({ cursor: nearbyLines.optional(), top: nearbyLines.optional() }).optional(),
});

/** Where the reader was in a file shown whole. */
export interface WholePlace {
  /** The file, by its key, and its version. */
  readonly key: string;
  readonly version: Version;
  /** The line the cursor was on. */
  readonly cursor: number;
  /** What was at the top of the screen. */
  readonly top: FileViewport;
  /** What's around both lines, to find them by in a newer push's file (`carried.ts`). */
  readonly near?:
    { readonly cursor?: Nearby | undefined; readonly top?: Nearby | undefined } | undefined;
}

/** A place in a file's `lines`, by its cursor's line and what's at the top of the screen. */
export function wholePlace(
  { key, version }: Pick<WholePlace, 'key' | 'version'>,
  lines: readonly string[],
  { cursor, top }: Pick<WholePlace, 'cursor' | 'top'>,
): WholePlace {
  const near = { cursor: nearby(lines, cursor), top: nearby(lines, top.line) };
  return { key, version, cursor, top, near };
}

/** Where `place` is in its file's `lines` as they are now, which a push may have changed since. */
export function wholeNow(
  { cursor, top, near }: WholePlace,
  lines: readonly string[],
): Pick<WholePlace, 'cursor' | 'top'> {
  const now = (line: number, was: Nearby | undefined) => (was && lineNow(was, lines)) ?? line;
  return {
    cursor: now(cursor, near?.cursor),
    top: { line: now(top.line, near?.top), offset: top.offset },
  };
}

/** `open`, whose lines are `lines`, with its place and the lines picked out where those are in them. */
export function openedAt(open: Opened, lines: readonly string[]): Opened {
  const { at, near } = open.ask;
  if (!near || at?.kind !== 'line') return open;
  const by = (lineNow(near, lines) ?? near.line) - near.line;
  if (by === 0) return open;
  const { marked } = open;
  const to = at.at;
  const moved =
    'line' in to ? { ...to, line: to.line + by } : { ...to, from: to.from + by, to: to.to + by };
  return {
    ...open,
    marked: marked && { from: marked.from + by, to: marked.to + by },
    ask: { ...open.ask, at: { ...at, at: moved }, near: undefined, of: undefined },
  };
}

/**
 * How what's `read` of the file has the place `open` asks for, while another is still to take its
 * place: `itself`, as a line of the revision that's read; `alike`, one with the same code, that may
 * well be it; or not at all. It isn't looked for by its number in another revision.
 */
export function askedIn(
  { ask: { at, near, of }, version }: Opened,
  read: Read,
): 'itself' | 'alike' | undefined {
  if (at?.kind !== 'line' || of === undefined) return 'itself';
  if (of === (version === 'old' ? read.from : read.at)) return 'itself';
  const lines = read.content.kind === 'text' ? read.content.lines : [];
  return near && lineStill(near, lines) !== undefined ? 'alike' : undefined;
}

/** What a file shown whole is to its pull request, as the list of files of the push it's at has it. */
export interface InPull {
  /** What the pull request changes of it, if it does. */
  readonly change: FileVersions | undefined;
  /** Whether the list is of the whole pull request, and not of what changed between two revisions. */
  readonly whole: boolean;
  /** Where the whole pull request's changes start, if the list says. */
  readonly start: string | null;
}

/** What the file `key` is to tab `tab`'s pull request by the list main sent last. */
export function inPullNow(tab: string, key: string): InPull {
  const loader = loaderOf(tab);
  const { comparison = null, start = null } = loader.snapshot().state ?? {};
  return { change: changedIn(loader.files(), key), whole: comparison === null, start };
}

/** The same of each tab's file as its view last had it, which stays as it was while a push waits. */
export const inPull = tabState<InPull | undefined>(() => undefined);

/** Where the reader was in each tab's whole file, to come back to. */
export const wholePlaces = tabState<WholePlace | undefined, WholePlace>(() => undefined, {
  part: 'wholeLine',
  schema: keptLine,
  write: (place) => place,
  read: (place) => place,
});

/** The paths of the files each tab has opened whole, by key, to open them again by key alone. */
export const known = tabState<ReadonlyMap<string, TreePath>>(() => new Map());

/** What a whole file shows: its lines, or a note in their place, or that it's being read. */
export type Content =
  | { readonly kind: 'reading' }
  | {
      readonly kind: 'text';
      readonly lines: readonly string[];
      /** `@lo/syntax`'s triples over its lines joined with `\n`, once they're worked out. */
      readonly tokens: Uint32Array | undefined;
      /** What turns the lines it takes the place of into these, where a push changed them. */
      readonly changes?: readonly LineChange[] | undefined;
    }
  | { readonly kind: 'failed'; readonly why: string }
  | Exclude<WholeText, { kind: 'text' }>;

/** What was read of a tab's file: which file, at which head, and what came. */
export interface Read {
  readonly key: string;
  readonly version: Version;
  /** The head on screen it's read at. */
  readonly at: string;
  /** Where it's read from, as {@link wholeFrom} says. */
  readonly from: string | null;
  /** Whether it was asked for past the size Lo loads at once. */
  readonly large: boolean;
  readonly content: Content;
}

/** What each tab shows of its file, or that it's being read. */
export const reads = tabState<Read | undefined>(() => undefined);

/**
 * What each tab reads anew of its file, as at a newer push, while what it read of it before stays on
 * screen: it takes that one's place once it's in, and nothing the reader is at holds it back.
 */
export const nextReads = tabState<Read | undefined>(() => undefined);

/** Whether what was asked of a file has been said, whatever it is. */
export function isIn(content: Content): boolean {
  return content.kind !== 'reading' && content.kind !== 'waiting';
}

/**
 * Whether what's shown, `shown`, stays while the same file is read anew: at another push, or from
 * another start. Not a read that failed, or a large file the reader asked to load.
 */
function goesOn(shown: Read | undefined, read: Omit<Read, 'content'>): shown is Read {
  return (
    shown?.key === read.key &&
    shown.version === read.version &&
    (shown.at !== read.at || shown.from !== read.from) &&
    isIn(shown.content) &&
    shown.content.kind !== 'failed' &&
    !(shown.content.kind === 'large' && read.large)
  );
}

/** Shows what tab `tab` read anew of its file, which is in, in place of what it showed of it. */
export function takeNext(tab: string): void {
  const next = nextReads.get(tab);
  if (!next) return;
  reads.set(tab, next);
  nextReads.set(tab, undefined);
}

/** The whole-file view drawn in each tab while it's on screen: its code view, once it has one. */
const drawn = new Map<string, () => FileView | undefined>();

/**
 * Records that tab `tab`'s whole-file view is on screen, its code view from `view`. Returns a
 * function that forgets it, as it goes.
 */
export function setWholeDrawn(tab: string, view: () => FileView | undefined): () => void {
  drawn.set(tab, view);
  return () => {
    if (drawn.get(tab) === view) drawn.delete(tab);
  };
}

/**
 * Tab `tab`'s whole-file view, if it's on screen: its code view, if it shows code, through
 * `view`.
 */
export function wholeDrawn(tab: string): { view(): FileView | undefined } | undefined {
  const view = drawn.get(tab);
  return view && { view };
}

/** The changed file `key` names among `files`, the diff's, if the pull request changes it. */
export function changedIn(
  files: readonly FileVersions[] | null | undefined,
  key: string,
): FileVersions | undefined {
  return files?.find((file) => fileKey(file.path) === key);
}

/**
 * The file of `files` whose head's path is `path`, if the comparison has one: by its text, since a
 * path given as text is UTF-8, so never one whose bytes aren't. A file the comparison deletes is
 * there under its path in the base. With `old`, the file whose path in the base is `path`, as a
 * renamed file's was before.
 */
export function changeAt(
  files: readonly FileVersions[] | null | undefined,
  path: string,
  side: Version = 'new',
): FileVersions | undefined {
  return files?.find((file) => {
    const named =
      side === 'old' && file.change !== 'added' ? (file.previous ?? file.path) : file.path;
    return named.hex === undefined && named.text === path;
  });
}

/**
 * The version of a file to show when `asked` is: a file the pull request adds has no base, and one
 * it deletes has no head, nor does a file it leaves alone have a version of its own in the base.
 */
export function versionOf(change: FileVersions | undefined, asked: Version): Version {
  if (change === undefined || change.change === 'added') return 'new';
  if (change.change === 'deleted') return 'old';
  return asked;
}

/**
 * The path of `version` of a file: a changed file's in the head, or for `old` where it was in the
 * base; any other file's as the tree has it.
 */
export function pathIn(
  change: FileVersions | undefined,
  version: Version,
  inTree: () => TreePath,
): TreePath {
  if (change === undefined) return inTree();
  return version === 'old' ? (change.previous ?? change.path) : change.path;
}

/**
 * Where the diff main last said starts, for reading `version` of a file whole: the base's is read
 * from the commit the diff's changes start from, once the local copy has worked that out.
 */
export function wholeFrom(
  state: Pick<DiffState, 'compareFrom' | 'start'> | undefined,
  version: Version | undefined,
): string | null {
  const compareFrom = state?.compareFrom ?? null;
  return version === 'old' ? (state?.start ?? compareFrom) : compareFrom;
}

/** Whether `read` is of `file` at the head `at`, from the start `from`. */
export function readOf(
  read: Read | undefined,
  file: { key: string; version: Version },
  at: string,
  from: string | null,
): read is Read {
  return (
    read?.key === file.key && read.version === file.version && read.at === at && read.from === from
  );
}

/** What reading a whole file asks of main and the background process. */
export interface WholeWork {
  whole(input: {
    at: string;
    version: Version;
    path: TreePath;
    large: boolean;
  }): Promise<WholeText>;
  /** `@lo/syntax`'s triples over `text` as the file at `path` is highlighted, if it can be. */
  highlight(path: string, text: string): Promise<Uint32Array | undefined>;
  /** What turns the lines `was` of the file at `path` into `lines`, with `lines`' highlighting. */
  compare(
    path: string,
    was: readonly string[],
    lines: readonly string[],
  ): Promise<{
    readonly changes: readonly LineChange[];
    readonly tokens: Uint32Array | undefined;
  }>;
  log(message: string, error: unknown): void;
}

/**
 * Reads `file` whole for tab `tab`, at the head on screen, `at`, past the size Lo loads at once if
 * `large` says, and keeps what comes in {@link reads}: its lines first, then their highlighting.
 * Where that has it from another push already, that stays, and what comes is kept in
 * {@link nextReads}, all at once, with what the push changed of it. A newer read for the tab drops
 * what an older one brings.
 */
export function readWhole(
  tab: string,
  file: { key: string; version: Version; path: TreePath },
  at: string,
  from: string | null,
  large: boolean,
  work: WholeWork,
): void {
  const { key, version, path } = file;
  const read: Read = { key, version, at, from, large, content: { kind: 'reading' } };
  const next = goesOn(reads.get(tab), read);
  const place = next ? nextReads : reads;
  if (!next) nextReads.set(tab, undefined);
  place.set(tab, read);
  const here = () => place.get(tab) === read;
  work
    .whole({ at, version, path, large })
    .then(
      async (text) => {
        if (!here()) return;
        if (text.kind !== 'text') {
          place.set(tab, { ...read, content: text });
          return;
        }
        const lines = splitLines(text.text);
        const was = next ? reads.get(tab)?.content : undefined;
        if (was?.kind === 'text') {
          const content = await contentAfter(path.text, was, lines, work);
          if (here()) place.set(tab, { ...read, content });
          return;
        }
        const content: Content = { kind: 'text', lines, tokens: undefined };
        place.set(tab, { ...read, content });
        if (lines.length === 0) return;
        // As the view holds the lines: joined with `\n`, whatever ended them.
        const tokens = await work.highlight(path.text, lines.join('\n'));
        if (tokens === undefined) return;
        // What's read anew may have taken its place on screen since, or show the same lines.
        for (const each of [nextReads, reads]) {
          const now = each.get(tab);
          if (now?.content === content) each.set(tab, { ...now, content: { ...content, tokens } });
        }
      },
      (error: unknown) => {
        if (!here()) return;
        // Main's own words for what it refused; anything else is logged, and said plainly.
        if (!(error instanceof IpcError)) work.log('Lo couldn’t read a file whole:', error);
        const why = error instanceof IpcError ? error.message : '';
        place.set(tab, { ...read, content: { kind: 'failed', why } });
      },
    )
    .catch((error: unknown) => work.log('Lo couldn’t highlight a file:', error));
}

/** A whole file's lines, as the view shows them. */
type Lines = Extract<Content, { kind: 'text' }>;

/**
 * What the file at `path`, shown as `was`, shows with the lines `lines`: the same, where a push left
 * it alone.
 */
async function contentAfter(
  path: string,
  was: Lines,
  lines: readonly string[],
  work: WholeWork,
): Promise<Lines> {
  const last = was.lines.length;
  if (lines.length === last && lines.every((line, index) => line === was.lines[index])) return was;
  try {
    const { changes, tokens } = await work.compare(path, was.lines, lines);
    return { kind: 'text', lines, tokens, changes };
  } catch (error) {
    work.log('Lo couldn’t compare a file with a newer push’s:', error);
    return { kind: 'text', lines, tokens: undefined, changes: roughly(was.lines, lines) };
  }
}

/** What turns the lines `was` into `lines`, as one change: all but what both start and end with. */
export function roughly(was: readonly string[], lines: readonly string[]): LineChange[] {
  const most = Math.min(was.length, lines.length);
  let first = 0;
  while (first < most && was[first] === lines[first]) first += 1;
  let last = 0;
  while (last < most - first && was.at(-1 - last) === lines.at(-1 - last)) last += 1;
  const run = (count: number) => ({ start: first + 1, end: count - last + 1 });
  return [{ old: run(was.length), new: run(lines.length) }];
}

/**
 * Reads tab `tab`'s whole file again, at `path`, as it last read it, once that read failed: what
 * "Try again" does.
 */
export function readAgain(tab: string, path: TreePath, work: WholeWork): void {
  const read = reads.get(tab);
  if (read?.content.kind !== 'failed') return;
  const { key, version, at, from, large } = read;
  readWhole(tab, { key, version, path }, at, from, large, work);
}

/** What reading tab `tab`'s whole files asks of main and the background process. */
export function wholeWork(tab: string): WholeWork {
  return {
    whole: (input) => main().whole({ id: tab, ...input }),
    async highlight(path, text) {
      const [tokens] = await diffJobs().highlight({ files: [{ path, old: null, new: text }] });
      return tokens?.new;
    },
    async compare(path, was, lines) {
      const [result] = await diffJobs().files({
        files: [{ kind: 'texts', path, old: textOf(was), new: textOf(lines) }],
        whitespace: true,
        highlight: true,
        budget: defaultBudget,
      });
      if (!result?.ok) throw new Error(result?.why ?? 'Nothing came back.');
      return { changes: result.diff.changes, tokens: result.tokens.new };
    },
    log: (message, error) => console.error(message, error),
  };
}

/** A file of `lines` as its text, each ended with a line break, so each is one of its lines. */
function textOf(lines: readonly string[]): string {
  return lines.map((line) => `${line}\n`).join('');
}
