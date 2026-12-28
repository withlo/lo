// What has come to a timeline that the reader hasn't seen, as the button at its events' end says it:
// the events held back, since showing them would move what's on screen, those drawn out of sight, and
// the replies in the threads under its reviews; or, with none, the events drawn that changed since.
// What the reader did themselves is never news, wherever they did it. Plain functions, tested alone.

import type { Reply, ReviewThreads } from '../../comments/window/shared.ts';
import { lineKey } from './reviews.ts';
import { keysIn, type Row } from './rows.ts';

/** What has come to a timeline that the reader hasn't seen. */
export interface News {
  /** What's said of it: "1 new comment". */
  readonly says: string;
  /** The first of it, by its row's key, which the reader goes to: none for events deleted. */
  readonly first: string | undefined;
}

/** Who did what `row` says, by the name it gives them, where it names someone. */
function doerOf(row: Row): string | undefined {
  switch (row.kind) {
    case 'description':
    case 'comment':
    case 'review':
    case 'sent':
      return row.author?.login;
    case 'push':
    case 'forcePush':
      return row.actor.login;
    case 'event': {
      const [first] = row.parts;
      return first?.kind === 'name' ? first.name : undefined;
    }
    case 'checks':
    case 'older':
    case 'thread':
    case 'moreThreads':
    case 'unread':
      return undefined;
    default:
      row satisfies never;
      return undefined;
  }
}

/** Which of `rows` are what `login` did, by their keys, the checks of their pushes among them. */
export function ownIn(rows: readonly Row[], login: string | undefined): Set<string> {
  const own = new Set<string>();
  const me = login?.toLowerCase();
  if (me === undefined) return own;
  /** Whether the row before was theirs: a push's checks come right after it. */
  let before = false;
  for (const row of rows) {
    before = row.kind === 'checks' ? before : doerOf(row)?.toLowerCase() === me;
    if (before) own.add(row.key);
  }
  return own;
}

/** What `row` draws, to compare: whether GitHub lets the reader change a comment shows nowhere. */
function drawing(row: Row): string {
  return JSON.stringify(
    row.kind === 'comment' ? { ...row, canUpdate: undefined, canDelete: undefined } : row,
  );
}

/** Whether `row` draws just as `was`, the same event before, did. */
function drawsSame(was: Row, row: Row): boolean {
  return was === row || drawing(was) === drawing(row);
}

/**
 * What differs between the rows drawn and those that would take their place, but what the reader did:
 * worked out once for each two, as it compares them whole.
 */
export interface Changes {
  /** The rows that would come. */
  readonly came: readonly Row[];
  /** What each of those would come under, by its key: the last row above it that stays, if any. */
  readonly under: ReadonlySet<string | undefined>;
  /** The rows that stay and would draw otherwise, as they would be. */
  readonly changed: readonly Row[];
  /** The rows that would go, by their keys. */
  readonly gone: readonly string[];
  /** What the reader did, among them all, by its rows' keys. */
  readonly own: ReadonlySet<string>;
}

/** What differs between `drawn` and `next`, on the timeline of the reader, `login`. */
export function changesOf(
  drawn: readonly Row[],
  next: readonly Row[],
  login: string | undefined,
): Changes {
  const own = new Set([...ownIn(drawn, login), ...ownIn(next, login)]);
  if (drawn === next) return { came: [], under: new Set(), changed: [], gone: [], own };
  const before = new Map(drawn.map((row) => [row.key, row]));
  const there = new Set(next.flatMap(keysIn));
  const came: Row[] = [];
  const under = new Set<string | undefined>();
  const changed: Row[] = [];
  let above: string | undefined;
  for (const row of next) {
    // By any of its keys: one drawn can be in a row with others since.
    const was = keysIn(row).flatMap((key) => before.get(key) ?? []);
    above = was.at(-1)?.key ?? above;
    if (own.has(row.key)) continue;
    if (was.length === 0) {
      came.push(row);
      under.add(above);
    } else if (was.length > 1 || !drawsSame(was[0]!, row)) changed.push(row);
  }
  const gone = drawn.flatMap(({ key }) => (there.has(key) || own.has(key) ? [] : [key]));
  return { came, under, changed, gone, own };
}

/** What each thing that comes is called, and several of it: `event`, those of several kinds. */
const CALLED = {
  comment: 'comments',
  review: 'reviews',
  reply: 'replies',
  event: 'events',
} as const;
type Called = keyof typeof CALLED;

function calledOf(kind: Row['kind']): Called {
  return kind === 'comment' || kind === 'review' ? kind : 'event';
}

/** Replies that came to a thread and haven't been on screen, and the review it's under. */
export interface NewReplies {
  readonly replies: readonly Reply[];
  /** The review's row's key. */
  readonly review: string;
}

/** New replies, by the key of their thread's line. */
export type Replies = ReadonlyMap<string, NewReplies>;

/**
 * The new replies there are, with `unseen` those before, as the threads of `rows`' reviews go from
 * `before` to `after`: each on the line of the first review its thread is under. A reply of the
 * reader's, `login`, isn't new, and neither is what was in its thread before it, nor what GitHub had
 * left out and gives now, nor what puts right its first answer.
 */
export function repliesCame(
  rows: readonly Row[],
  before: ReviewThreads,
  after: ReviewThreads,
  unseen: Replies,
  login: string | undefined,
): Replies {
  const me = login?.toLowerCase();
  const filled = after.amends || (before.status === 'partly' && after.status === 'ready');
  const came = new Map<string, NewReplies>();
  const noted = new Set<string>();
  for (const row of rows) {
    if (row.kind !== 'review') continue;
    for (const { thread } of after.lines.get(row.id) ?? []) {
      if (noted.has(thread)) continue;
      noted.add(thread);
      const key = lineKey(row.key, thread);
      const now = after.replies.get(thread) ?? [];
      const had = new Set(
        (filled ? now : (before.replies.get(thread) ?? now)).map((reply) => reply.id),
      );
      const waiting = new Set(unseen.get(key)?.replies.map((reply) => reply.id));
      const mine = now.findLastIndex(
        ({ author }) => me !== undefined && author?.toLowerCase() === me,
      );
      const replies = now.slice(mine + 1).filter(({ id }) => waiting.has(id) || !had.has(id));
      if (replies.length > 0) came.set(key, { replies, review: row.key });
    }
  }
  return came;
}

const NO_REPLIES: Replies = new Map();

/**
 * What has come that the reader hasn't seen, with `next` the rows with all that main has sent,
 * `changes` what those change of the rows on screen, and `unseen` the events that came and haven't
 * been on screen, by their rows' keys, and the `replies` that haven't: but those of a review that's
 * a row itself, which is what's new. Nothing when there's none.
 */
export function newsOf(
  next: readonly Row[],
  { came, changed, gone, own }: Changes,
  unseen: ReadonlySet<string>,
  replies: Replies = NO_REPLIES,
): News | undefined {
  const held = new Set(came.map((row) => row.key));
  const rows = new Set(next.flatMap((row) => (row.kind === 'review' ? [row.id] : [])));
  const fresh = next.flatMap(({ key, kind }): { key: string; called: Called; count: number }[] => [
    ...(kind !== 'older' && !own.has(key) && (held.has(key) || unseen.has(key))
      ? [{ key, called: calledOf(kind), count: 1 }]
      : []),
    ...[...replies].flatMap(([line, { review, replies: each }]) => {
      if (review !== key) return [];
      const count = each.filter((reply) => reply.review === null || !rows.has(reply.review)).length;
      return count === 0 ? [] : [{ key: line, called: 'reply' as const, count }];
    }),
  ]);
  const [first] = fresh;
  if (first) {
    const count = fresh.reduce((sum, each) => sum + each.count, 0);
    const called = fresh.every((each) => each.called === first.called) ? first.called : 'event';
    return { says: `${count} new ${count === 1 ? called : CALLED[called]}`, first: first.key };
  }
  const count = changed.length + gone.length;
  if (count === 0) return undefined;
  return { says: `${count} changed ${count === 1 ? 'event' : 'events'}`, first: changed[0]?.key };
}
