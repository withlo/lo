// A review's threads under its card: a line for each it left a comment in, or, for a review of
// many, the first of them and one more line that opens to the rest. Until the threads are read, as
// many lines hold their room as the review left comments, so nothing moves as they come. A review
// that came since they were read has none, and its card says how many comments it left.

import type { ReviewLine, ReviewThreads } from '../../comments/window/shared.ts';
import type { Row } from './rows.ts';

/** A review's card. */
type Review = Extract<Row, { kind: 'review' }>;

/** The most threads that show under a review before the rest go behind one line. */
export const SHOWN = 6;

/** The threads that show under each review of many, by the review's ID. */
export type Front = Map<string, readonly string[]>;

/**
 * Which of `lines`, a review's, show before the line that opens to the rest: the first unresolved
 * ones, in order, and the first resolved ones after them where there's room. Those of `kept`, which
 * show already, stay among them.
 */
function frontOf(lines: readonly ReviewLine[], kept: readonly string[]): string[] {
  const before = new Set(kept);
  const order = [
    ...lines.filter((line) => before.has(line.thread)),
    ...lines.filter((line) => !line.resolved),
    ...lines.filter((line) => line.resolved),
  ];
  return [...new Set(order)].slice(0, SHOWN).map((line) => line.thread);
}

/**
 * `rows` with each review's threads after it, and, where GitHub left some of its comments out, a line
 * that says so. `front` remembers which show under each review of many, so one resolved while the
 * reader is there stays where it is, and `expanded` holds the keys of the rows that are open.
 */
export function withThreads(
  rows: readonly Row[],
  { status, lines }: ReviewThreads,
  front: Front,
  expanded: ReadonlySet<string>,
): Row[] {
  return rows.flatMap((row): Row[] => {
    if (row.kind !== 'review' || row.comments === 0) return [row];
    const own = lines.get(row.id) ?? [];
    if (status === 'failed' || (status === 'partly' && own.length === 0)) {
      return [{ ...row, threads: 'unread' }];
    }
    if (status === 'reading') {
      return [{ ...row, threads: 'reading' }, ...waiting(row)];
    }
    if (own.length === 0) return [row];
    // Its comments are counted, not its lines, since it can leave two in one thread.
    const left = row.comments - own.reduce((count, line) => count + line.own, 0);
    const unread: Row[] =
      status === 'partly' && left > 0
        ? [{ kind: 'unread', key: `${row.key}/unread`, url: row.url, count: left }]
        : [];
    return [{ ...row, threads: 'under' }, ...under(row, own, front, expanded), ...unread];
  });
}

/** The key of the line of thread `thread` under the review whose row's key is `review`. */
export const lineKey = (review: string, thread: string) => `${review}/${thread}`;

/** The key of the review whose line has key `line`. */
export const reviewOf = (line: string) => line.slice(0, line.lastIndexOf('/'));

/** The key of the `at`th line under review `review` until its thread is known, which it stands for. */
const placeKey = (review: string, at: number) => `${review}/${at}`;

/** The key of the line that opens to the rest of review `review`'s threads. */
const restKey = (review: string) => `${review}/rest`;

/** The lines that hold the room of a review's comments, as many as it left. */
function waiting({ key: review, url, comments: count }: Review): Row[] {
  const held = Array.from({ length: Math.min(count, SHOWN) }, (_, at): Row => ({
    kind: 'thread',
    key: placeKey(review, at),
    url,
    also: [],
    line: undefined,
  }));
  if (count <= SHOWN) return held;
  const [key, behind] = [restKey(review), count - SHOWN];
  const rest: Row = {
    kind: 'moreThreads',
    key,
    url,
    also: [],
    count: behind,
    unresolved: undefined,
    open: false,
  };
  return [...held, rest];
}

/** The lines of `own`, the threads of a review. */
function under(
  { key: review, id, url }: Review,
  own: readonly ReviewLine[],
  front: Front,
  expanded: ReadonlySet<string>,
): Row[] {
  const lineOf = (line: ReviewLine, at?: number): Row => ({
    kind: 'thread',
    key: lineKey(review, line.thread),
    url: line.url,
    also: at === undefined ? [] : [placeKey(review, at)],
    line,
  });
  if (own.length <= SHOWN) return own.map(lineOf);
  const shown = new Set(frontOf(own, front.get(id) ?? []));
  front.set(id, [...shown]);
  const first = own.filter((line) => shown.has(line.thread));
  const rest = own.filter((line) => !shown.has(line.thread));
  if (rest.length === 0) return first.map(lineOf);
  const key = restKey(review);
  const open = expanded.has(key);
  const behind = rest.map((line) => lineOf(line));
  const fold: Row = {
    kind: 'moreThreads',
    key,
    url,
    also: open ? [] : behind.map((row) => row.key),
    count: rest.length,
    unresolved: rest.filter((line) => !line.resolved).length,
    open,
  };
  return [...first.map(lineOf), fold, ...(open ? behind : [])];
}
