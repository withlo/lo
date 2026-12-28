// What has come to a timeline that the reader hasn't seen, as the button at its events' end says it:
// the events held back, since showing them would move what's on screen, and those drawn out of
// sight; or, with none, the events drawn that changed since. What the reader did themselves is never
// news, wherever they did it. Plain functions, tested alone.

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
 * What has come that the reader hasn't seen, with `next` the rows with all that main has sent,
 * `changes` what those change of the rows on screen, and `unseen` the events that came and haven't
 * been on screen, by their rows' keys. Nothing when there's none.
 */
export function newsOf(
  next: readonly Row[],
  { came, changed, gone, own }: Changes,
  unseen: ReadonlySet<string>,
): News | undefined {
  const held = new Set(came.map((row) => row.key));
  const fresh = next.filter(
    ({ key, kind }) => kind !== 'older' && !own.has(key) && (held.has(key) || unseen.has(key)),
  );
  const [first] = fresh;
  if (first) return { says: counted(fresh.length, `new ${nounOf(fresh)}`), first: first.key };
  const count = changed.length + gone.length;
  if (count === 0) return undefined;
  return { says: counted(count, 'changed event'), first: changed[0]?.key };
}
