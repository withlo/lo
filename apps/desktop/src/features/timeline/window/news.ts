// What has come to a timeline that the reader hasn't seen, as the button at its events' end says it:
// the events held back, since showing them would move what's on screen, and those drawn out of
// sight; or, with none, the events drawn that changed since. What the reader did themselves is never
// news, wherever they did it. Plain functions, tested alone.

import type { Row } from './rows.ts';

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
      return row.actor;
    case 'event': {
      const [first] = row.parts;
      return first?.kind === 'name' ? first.name : undefined;
    }
    case 'checks':
    case 'older':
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
export function drawsSame(was: Row, row: Row): boolean {
  return was === row || drawing(was) === drawing(row);
}

/** `count` of `what`, in words. */
function counted(count: number, what: string): string {
  return `${count} ${what}${count === 1 ? '' : 's'}`;
}

/** What `rows` are called together. */
function nounOf(rows: readonly Row[]): string {
  const kinds = new Set(rows.map((row) => row.kind));
  const [only] = kinds;
  return kinds.size === 1 && (only === 'comment' || only === 'review') ? only : 'event';
}

/**
 * What has come that the reader, `login`, hasn't seen, with the rows `drawn` on screen, `next` what
 * they'd be with all that main has sent, and `unseen` the events that came and haven't been on
 * screen, by their rows' keys. Nothing when there's none.
 */
export function newsOf(
  drawn: readonly Row[],
  next: readonly Row[],
  unseen: ReadonlySet<string>,
  login: string | undefined,
): News | undefined {
  if (next === drawn && unseen.size === 0) return undefined;
  const own = ownIn(next, login);
  const before = new Map(drawn.map((row) => [row.key, row]));
  const came = next.filter(
    ({ key, kind }) => kind !== 'older' && !own.has(key) && (!before.has(key) || unseen.has(key)),
  );
  const [first] = came;
  if (first) return { says: counted(came.length, `new ${nounOf(came)}`), first: first.key };
  const changed = next.filter(
    (row) => !own.has(row.key) && !drawsSame(before.get(row.key) ?? row, row),
  );
  const there = new Set(next.map((row) => row.key));
  const theirs = ownIn(drawn, login);
  const gone = drawn.filter(({ key }) => !there.has(key) && !theirs.has(key)).length;
  const count = changed.length + gone;
  if (count === 0) return undefined;
  return { says: counted(count, 'changed event'), first: changed[0]?.key };
}
