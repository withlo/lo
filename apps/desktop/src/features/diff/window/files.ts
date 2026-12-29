// The files as the diff view is given them: in the left panel's order, each starting out as main
// said, closed when it's viewed, with its viewed mark and what's been worked out of it so far;
// whether the middle shows the view drawn of them, or what it says in its place; and why one is too
// large to show.

import { MAX_LINE_BYTES, MAX_SHOWN_BYTES, type TooLarge } from '@lo/review';
import { bytes } from '@lo/ui';
import type { DiffFile, FileHeader } from '@lo/ui/code';

import type { Mark } from '../../revisions/window/shared.ts';
import type { Changed } from '../../tree/contract.ts';
import type { FileVersions, Start } from '../contract.ts';
import type { Entry, Shown } from './loader.ts';
import type { ThreadCounts } from './threads.ts';

/** Why a file is too large to show, as a sentence: which limit it's over. */
export function tooLargeReason(why: TooLarge): string {
  const limit = bytes(MAX_SHOWN_BYTES);
  switch (why.kind) {
    case 'size':
      return why.size === null
        ? `It’s over the ${limit} limit.`
        : `It’s ${bytes(why.size, 'up')}, over the ${limit} limit.`;
    case 'longLine':
      return `It has a line over ${bytes(MAX_LINE_BYTES)} long.`;
    default:
      throw new Error(`A limit Lo doesn’t know: ${JSON.stringify(why satisfies never)}`);
  }
}

/** How a file starts out, with its viewed mark: one viewed that would show its lines starts closed. */
export function startWith(versions: FileVersions, mark: Mark | undefined): Start {
  return mark === 'viewed' && versions.start === 'shown' ? 'collapsed' : versions.start;
}

/**
 * `entries` in the left panel's `order`, by key, then any it doesn't list, in main's order. `find`
 * gives a key's id, if the tab has one.
 */
export function inOrder(
  entries: readonly Entry[],
  order: readonly string[],
  find: (key: string) => string | undefined,
): Entry[] {
  const places = new Map<string, number>();
  order.forEach((key, index) => {
    const id = find(key);
    if (id !== undefined && !places.has(id)) places.set(id, index);
  });
  return entries.toSorted(
    (a, b) => (places.get(a.id) ?? Infinity) - (places.get(b.id) ?? Infinity) || a.place - b.place,
  );
}

/**
 * The order a tab's diff draws its files in: worked out in the panel's way, and kept until the
 * reader changes how the panel orders them, or the files change. What the files say of themselves
 * changing, as when the local copy marks one generated, which moves it in review order, doesn't
 * reorder a view that's drawn.
 */
export interface KeptOrder {
  readonly mode: string;
  readonly at: string;
  /** The files' keys, sorted, to tell when they change. */
  readonly files: string;
  readonly order: readonly string[];
}

/** {@link KeptOrder} for `entries` at `at` in `mode`: `kept`, or a new one from `orderOf`. */
export function keptOrder(
  kept: KeptOrder | undefined,
  at: string,
  entries: readonly Entry[],
  mode: string,
  orderOf: (changes: readonly Changed[]) => readonly string[],
): KeptOrder {
  const files = entries
    .map((entry) => entry.key)
    .toSorted()
    .join('\n');
  if (kept && kept.mode === mode && kept.at === at && kept.files === files) return kept;
  return { mode, at, files, order: orderOf(entries.map(changeOf)) };
}

/** A file as the panel orders it. */
export function changeOf({ versions: { path, previous, change, generated } }: Entry): Changed {
  return { path, previous, change, generated };
}

/**
 * What makes a view of these files a new one: their ids, in order. Two lists with the same key
 * draw the same files, so one view takes the other's in place, however each starts out.
 */
export function viewKey(at: string, entries: readonly Entry[]): string {
  return `${at}|${entries.map((entry) => entry.id).join(',')}`;
}

/** The longest path a header shows whole. */
const SHOWN_PATH = 240;

/**
 * A path as a header shows it: whole, or past {@link SHOWN_PATH} characters, its start and its end
 * with an ellipsis between them, so a path many kilobytes long still shows, and where it leads.
 */
export function shownPath(path: string): string {
  if (path.length <= SHOWN_PATH) return path;
  const half = (SHOWN_PATH - 1) / 2;
  return `${path.slice(0, Math.ceil(half))}…${path.slice(-Math.floor(half))}`;
}

/** A side's size, as a header says it, once it's known. */
function sizeOf(side: FileVersions['old']): string | undefined {
  return side?.size === null || side === null ? undefined : bytes(side.size);
}

/** What a header says of where a file shows from, for one a push changed since it was viewed. */
function sinceText(since: NonNullable<FileVersions['since']>): string {
  return since.why === 'viewed' ? since.label : `your review of ${since.label}`;
}

/**
 * The labels at the end of a file's header: where it shows from, and why it starts as it does.
 * Facts about one thing join with ` · `, as "binary · 69 B → 73 B". A file too large to draw says
 * so in the row under its header, which shows its lines.
 */
export function tagsOf(versions: FileVersions): string[] {
  const tags: string[] = [];
  const { since } = versions;
  // A file nothing changed in since it was viewed says only that.
  if (since && versions.start === 'unchanged') return [`no change since ${sinceText(since)}`];
  if (since) tags.push(`since ${sinceText(since)}`);
  if (versions.conflicted) tags.push('conflict resolved');
  if (versions.generated === 'attribute') tags.push('generated');
  if (versions.generated === 'lockfile') tags.push('lockfile');
  switch (versions.start) {
    case 'binary': {
      const old = sizeOf(versions.old);
      const added = sizeOf(versions.new);
      const sizes =
        versions.old === null
          ? added
          : versions.new === null
            ? old
            : old !== undefined || added !== undefined
              ? `${old ?? '?'} → ${added ?? '?'}`
              : undefined;
      tags.push(sizes === undefined ? 'binary' : `binary · ${sizes}`);
      break;
    }
    case 'large':
      break;
    case 'unchanged':
      // Renamed, or its mode changed, and nothing in it: its header's letter says which.
      tags.push(versions.submodule === 'both' ? 'submodule' : 'no text changes');
      break;
    case 'shown':
    case 'collapsed':
      if (versions.submodule === 'new') tags.push('now a submodule');
      if (versions.submodule === 'old') tags.push('was a submodule');
      break;
    default:
      versions.start satisfies never;
      throw new Error(`A start Lo doesn’t know: ${JSON.stringify(versions.start)}.`);
  }
  return tags;
}

/**
 * A file's header: its counts, tags, change and viewed mark, and its threads as the tree counts
 * them. A file with no text to count, binary or with no text changes, draws no counts.
 */
export function headerOf(versions: FileVersions, mark?: Mark, threads?: ThreadCounts): FileHeader {
  const tags = tagsOf(versions);
  const header: FileHeader = {
    additions: versions.additions,
    deletions: versions.deletions,
    change: versions.change,
  };
  if (versions.start === 'binary' || versions.start === 'unchanged') header.counted = false;
  if (tags.length > 0) header.tags = tags;
  if (mark) header.viewed = mark === 'dismissed' ? 'stale' : mark;
  if (threads && threads.threads > 0) {
    header.threads = { total: threads.threads, unresolved: threads.unresolved };
  }
  return header;
}

/** Whether a file's lines are the same as two lists have it, as far as those say. */
export function sameSides(a: FileVersions, b: FileVersions): boolean {
  if (a.since?.label !== b.since?.label || a.since?.why !== b.since?.why) return false;
  // GitHub's list says nothing of the sides: its diff stands in for the local copy's.
  if ([a, b].some((each) => each.old === null && each.new === null)) return true;
  return a.old?.blob === b.old?.blob && a.new?.blob === b.new?.blob;
}

/**
 * The file as its header says it and its threads are placed: as it's `listed` now, or while the
 * lines `shown` under it are still others, as those from before it came to show from where the
 * reader left off, as it was listed then, so a header never says less changed than there is to see.
 */
export function drawnFrom(listed: FileVersions, shown: Shown | undefined): FileVersions {
  return shown && !sameSides(shown.versions, listed) ? shown.versions : listed;
}

/**
 * Why a file that starts out as `start` shows no lines, or a large one, none until it's asked for.
 */
export function skipOf(start: Start): 'binary' | 'empty' | 'large' | undefined {
  switch (start) {
    case 'binary':
      return 'binary';
    case 'unchanged':
      return 'empty';
    case 'large':
      return 'large';
    case 'shown':
    case 'collapsed':
      return undefined;
    default:
      start satisfies never;
      throw new Error(`A start Lo doesn’t know: ${JSON.stringify(start)}.`);
  }
}

/**
 * A file as the view is given it, with its viewed mark. One that shows its lines is on its way
 * until they're in; a large one has them once it's been loaded, and is on its way too while they're
 * `awaited`, as the reader loaded it in the diff before. A viewed one starts closed.
 */
export function diffFileOf(
  entry: Entry,
  shown: Shown | undefined,
  mark?: Mark,
  awaited = false,
): DiffFile {
  const { versions } = entry;
  const file: DiffFile = {
    id: entry.id,
    path: shownPath(versions.path.text),
    change:
      versions.change === 'added'
        ? 'added'
        : versions.change === 'deleted'
          ? 'deleted'
          : 'modified',
    header: headerOf(versions, mark),
  };
  if (versions.previous) file.previousPath = shownPath(versions.previous.text);
  if (startWith(versions, mark) === 'collapsed') file.collapsed = true;
  const skip = skipOf(versions.start);
  if (skip === 'binary' || skip === 'empty' || (skip && !shown && !awaited)) {
    file.skip = skip;
    return file;
  }
  if (!shown) {
    file.coming = true;
    return file;
  }
  file.header = headerOf(drawnFrom(versions, shown), mark);
  file.lines = shown.lines;
  file.diff = shown.diff;
  file.tokens = shown.tokens;
  if (shown.gaps.length > 0) file.gaps = shown.gaps;
  return file;
}

/**
 * Whether there's a view to draw: the files are ready, in order, by their `key`, the page has its
 * `nonce`, and the threads have `settled`. A diff with no files has no view: the middle says no file
 * changed in its place.
 */
export function drawsView(middle: {
  key: string | undefined;
  entries: readonly unknown[] | undefined;
  nonce: string | undefined;
  settled: boolean;
}): boolean {
  const { key, entries, nonce, settled } = middle;
  return (
    key !== undefined &&
    entries !== undefined &&
    entries.length > 0 &&
    nonce !== undefined &&
    settled
  );
}

/**
 * Whether the middle shows the box a view is drawn in, rather than what it says in its place: while
 * there's a view to draw, and while one drawn is held, until there's nothing to draw and the loader
 * has said why. A wait for what's next, `waiting`, such as for the local copy, leaves the view held.
 */
export function keepsBox(middle: {
  drawable: boolean;
  held: boolean;
  said: string | undefined;
  waiting: string | null | undefined;
}): boolean {
  const { drawable, held, said, waiting } = middle;
  if (drawable) return true;
  return held && (said === undefined || said === waiting);
}
