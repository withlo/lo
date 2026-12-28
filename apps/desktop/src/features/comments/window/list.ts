// The threads panel's list, from a view's threads as main sent them: which threads each filter
// lists and how many, and a group for each file, in the left panel's order, each file's own threads
// first, then by line, every row saying who started the thread, where it is, its replies, its state
// and the opening of what was said, in plain words.

import { sameLogin } from '@lo/github';
import { lineRefText, panelShows, type PanelFilter } from '@lo/review';
import type { ThreadListGroup, ThreadListRow } from '@lo/ui';

import { avatarImage } from '../../../window/images.ts';
import type { ThreadRow } from '../contract.ts';
import { refOf, type RevisionLabel } from './marks.ts';
import { threadOf } from './placing.ts';

/** The panel's filters, in the order `f` steps through them. */
export const FILTERS: readonly PanelFilter[] = ['unresolved', 'all', 'yours'];

/** The filter after `filter`, round the end. */
export function nextFilter(filter: PanelFilter): PanelFilter {
  return FILTERS[(FILTERS.indexOf(filter) + 1) % FILTERS.length] ?? filter;
}

/**
 * How many of `rows` each filter lists, for the reader with login `viewer`: nothing is theirs
 * without one. Your pending threads count as unresolved.
 */
export function filterCounts(
  rows: readonly ThreadRow[],
  viewer: string | undefined,
): Readonly<Record<PanelFilter, number>> {
  const threads = rows.map(threadOf);
  const count = (filter: PanelFilter) =>
    viewer === undefined && filter === 'yours'
      ? 0
      : threads.filter((thread) => panelShows(filter, thread, viewer ?? '')).length;
  return { unresolved: count('unresolved'), all: count('all'), yours: count('yours') };
}

/** Where a thread is, as its row says it: "Line 41", "Line 30, removed", "Line 22 · r2", "File". */
export function whereOf(row: ThreadRow, label: RevisionLabel): string {
  return lineRefText(refOf(row, label));
}

/** The line a thread sorts by in its file's group: its own threads first, at line 0. */
function sortLine(row: ThreadRow): number {
  if (row.subject === 'FILE') return 0;
  return (row.outdated ? row.originalLine : (row.line ?? row.originalLine)) ?? 0;
}

/**
 * A thread's row in the panel. `excerpt` gives the opening of a comment's Markdown as one line of
 * plain text, which is what the row shows of the first comment.
 */
export function rowOf(
  row: ThreadRow,
  label: RevisionLabel,
  excerpt: (markdown: string) => string,
): ThreadListRow {
  const [first] = row.comments;
  const author = first?.author ?? null;
  return {
    key: row.id,
    // GitHub shows a deleted account as "ghost".
    author: author ?? 'ghost',
    image:
      author === null
        ? undefined
        : avatarImage({ login: author, type: first?.authorType ?? '' }, 'sm'),
    where: whereOf(row, label),
    replies: Math.max(0, row.comments.length - 1),
    resolved: row.resolved,
    pending: first?.state === 'PENDING',
    outdated: row.outdated,
    excerpt: first === undefined ? '' : excerpt(first.body),
  };
}

/**
 * Which comment of thread `row` is `login`'s comment `id`, for the question before it's deleted from
 * the thread's row, which shows only the opening of one comment, and it may be another's.
 */
export function whichComment(row: ThreadRow, id: string, login: string): string {
  const [first] = row.comments;
  const name = row.path.slice(row.path.lastIndexOf('/') + 1);
  const { lines } = refOf(row, () => undefined);
  const on = `on ${name}${lines ? `, ${lineRefText({ lines }, true)}` : ''}.`;
  if (first?.id === id) return `It started the thread ${on}`;
  const author = first?.author ?? 'ghost';
  return `It’s your reply in ${sameLogin(author, login) ? 'your own' : `${author}’s`} thread ${on}`;
}

/** What the panel's list is made from. */
export interface ListOptions {
  readonly filter: PanelFilter;
  /** The reader's login, whose threads are theirs: none for nobody. */
  readonly viewer: string | undefined;
  /** The files, by path, in the order the left panel lists them. */
  readonly order: readonly string[];
  /** A revision's label, `r2`, by its head, if it's one of the pull request's. */
  readonly label: RevisionLabel;
  /** A comment's opening as one line of plain text, from its Markdown. */
  readonly excerpt: (markdown: string) => string;
  /** The thread listed whatever `filter` says: the one the keyboard is on, as one just resolved. */
  readonly stays?: string | undefined;
}

/**
 * `rows` by file, in the order `order` lists the files, then the files it doesn't, by path. In a
 * file its own threads come first, then the rest by line, the old side before the new on one line,
 * and otherwise in GitHub's order.
 */
export function byFile(
  rows: readonly ThreadRow[],
  order: readonly string[],
): { readonly path: string; readonly rows: readonly ThreadRow[] }[] {
  const byPath = Map.groupBy(rows, (row) => row.path);
  const place = new Map(order.map((path, index) => [path, index]));
  const paths = [...byPath.keys()].toSorted((a, b) => {
    const at = place.get(a) ?? Infinity;
    const bt = place.get(b) ?? Infinity;
    if (at !== bt) return at - bt;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  return paths.map((path) => ({
    path,
    rows: (byPath.get(path) ?? []).toSorted(
      (a, b) => sortLine(a) - sortLine(b) || (a.side === b.side ? 0 : a.side === 'LEFT' ? -1 : 1),
    ),
  }));
}

/** Whether the panel lists `row` as `filter` says, for the reader with login `viewer`, if any. */
function lists(filter: PanelFilter, row: ThreadRow, viewer: string | undefined): boolean {
  if (viewer === undefined && filter === 'yours') return false;
  return panelShows(filter, threadOf(row), viewer ?? '');
}

/**
 * The groups `rows` make in the panel, filtered by `filter`, with the one that `stays` in its
 * place: one for each file ({@link byFile}).
 */
export function threadGroups(
  rows: readonly ThreadRow[],
  { filter, viewer, order, label, excerpt, stays }: ListOptions,
): ThreadListGroup[] {
  const listed = rows.filter((row) => row.id === stays || lists(filter, row, viewer));
  return byFile(listed, order).map((file) => ({
    key: file.path,
    label: file.path,
    file: true,
    rows: file.rows.map((row) => rowOf(row, label, excerpt)),
  }));
}

/** The keys of the rows `groups` list, in order: what `j` and `k` move through. */
export function rowKeys(groups: readonly ThreadListGroup[]): string[] {
  return groups.flatMap((group) => group.rows.map((row) => row.key));
}

/**
 * The row the keyboard is on among `keys`: the first of `was`, where it was and then what's nearest,
 * that's listed, and otherwise the first row, so a key always has a thread to act on.
 */
export function focusedIn(
  keys: readonly string[],
  ...was: readonly (string | undefined)[]
): string | undefined {
  return was.find((key) => key !== undefined && keys.includes(key)) ?? keys[0];
}

/**
 * The row `step` rows on from `from` in `keys`, staying at the ends: from none, or a row no longer
 * listed, the first row.
 */
export function stepRow(
  keys: readonly string[],
  from: string | undefined,
  step: 1 | -1,
): string | undefined {
  const at = from === undefined ? -1 : keys.indexOf(from);
  if (at < 0) return keys[0];
  return keys[Math.min(Math.max(at + step, 0), keys.length - 1)];
}
