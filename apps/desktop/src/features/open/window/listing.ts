// What the open box lists. Before anything's typed: the pull request the clipboard links to, those
// opened lately, and the rest of the stack on screen. As the reader types: the pull request named,
// those that match, and what GitHub's search found. What's learned later is said in the row it's of,
// and what comes later goes under all that's there: no row goes, or moves, while the text stays.

import type { PullLink } from '@lo/review';
import type { PaletteGroup } from '@lo/ui';

import type { FoundPull, Opener, Preview } from '../contract.ts';
import { matches, rowKey, type ListedPull } from './pulls.ts';
import type { Typed } from './typed.ts';
import { blockedWords, type BlockedWay } from './words.ts';

/** How many of the pull requests opened lately come before the stack's: the rest come after. */
export const LATELY = 6;

type Ask = Extract<Opener, { kind: 'ask' }>;

/** What main said of a pull request it can't open. */
export type BlockedPull = Extract<Preview, { kind: 'blocked' }>;

/**
 * A row of the box: a pull request; another of the accounts that can open the one named; what the
 * reader can do about one that can't be opened; or GitHub's search for the words typed.
 */
export type Row =
  | {
      readonly kind: 'pull';
      readonly id: string;
      readonly pull: ListedPull;
      /** Whether main is yet to say what it is. */
      readonly reading: boolean;
      /**
       * That the clipboard links to it, that it opens read only, or that it's a number GitHub isn't
       * asked about before it opens.
       */
      readonly note?: 'clipboard' | 'readOnly' | 'unasked' | undefined;
      /** Why it can't be opened, once main has said it can't. */
      readonly blocked?: BlockedPull | undefined;
    }
  | {
      readonly kind: 'as';
      readonly id: string;
      readonly pull: ListedPull;
      readonly login: string;
      readonly remember: Ask['remember'];
    }
  | { readonly kind: 'way'; readonly id: string; readonly way: BlockedWay }
  | { readonly kind: 'search'; readonly id: string; readonly words: string };

/** The box's rows, in runs under their labels. */
export type Groups = readonly PaletteGroup<Row>[];

/** The pull requests the box knows. */
export interface Known {
  /** Those opened lately, newest first: nothing until main has said, as the window starts. */
  readonly lately: readonly ListedPull[] | undefined;
  /** The layers of the stack on screen. */
  readonly layers: readonly ListedPull[];
  /** What GitHub's search found since the box opened, as it came. */
  readonly found: readonly FoundPull[];
}

export interface Listing extends Known {
  readonly typed: Typed;
  /** The pull request the clipboard links to, where the box offers it. */
  readonly clipboard: PullLink | undefined;
  /** What main said of the link typed, or of the pull request named. */
  readonly preview: Preview | undefined;
  /**
   * Why nothing more is coming of it: main couldn't be asked, or it isn't, for a number that was
   * pasted, which GitHub hears of only as it opens.
   */
  readonly unasked: 'failed' | 'pasted' | undefined;
  /** What GitHub's search found for the words typed, by {@link rowKey}, once it has. */
  readonly keys: ReadonlySet<string> | undefined;
  /**
   * Whether the last row searches GitHub for the words typed: always, as for words that were pasted,
   * which it isn't sent otherwise; or under other rows alone, as once the search has failed.
   */
  readonly offer: 'always' | 'underRows' | undefined;
  /** The pull request on screen, by {@link rowKey}. */
  readonly onScreen: string | undefined;
}

/** The pull request `key`, as the box knows it, if it does. */
export function knownPull(
  key: string,
  { lately = [], layers, found }: Known,
): ListedPull | undefined {
  return [...lately, ...layers, ...found].find((pull) => rowKey(pull) === key);
}

/** The box's rows, in groups: each pull request once, in the first group it's in. */
export function groupsOf(listing: Listing): Groups {
  const { typed, clipboard, preview, lately = [], layers, found, keys, offer, onScreen } = listing;
  const listed = new Set<string>();
  const group = (label: string | undefined, rows: readonly Row[]): Groups => {
    const items = rows.filter(({ id }) => !listed.has(id));
    for (const { id } of items) listed.add(id);
    return items.length === 0 ? [] : [{ label, items }];
  };
  const matching = (query: string) => {
    const like = (pulls: readonly ListedPull[]) =>
      pulls.filter((pull) => matches(pull, query)).map(rowOf);
    return [...group('Recent', like(lately)), ...group('This stack', like(layers))];
  };

  switch (typed.kind) {
    case 'empty': {
      if (onScreen !== undefined) listed.add(onScreen);
      const offered = clipboard && (knownRow(clipboard, listing) ?? nameRow(clipboard));
      const first = group(undefined, offered ? [{ ...offered, note: 'clipboard' }] : []);
      const elsewhere = new Set([...listed, ...layers.map(rowKey)]);
      const rest = lately.map(rowOf).filter(({ id }) => !elsewhere.has(id));
      return [
        ...first,
        ...group('Recent', rest.slice(0, LATELY)),
        ...group('This stack', layers.map(rowOf)),
        ...group('Earlier', rest.slice(LATELY)),
      ];
    }
    case 'pull':
    case 'link': {
      const row = named(typed, preview, listing);
      const bare = typed.kind === 'pull' && typed.bare;
      return [
        ...group(undefined, row ? [row, ...waysOn(row)] : []),
        ...group('Accounts', preview?.kind === 'pull' ? otherAccounts(preview) : []),
        // A number may be the start of a longer one, or a word of a title.
        ...(bare ? matching(String(typed.pull.number)) : []),
      ];
    }
    case 'words': {
      const { words } = typed;
      const fits = (pull: FoundPull) => matches(pull, words) || keys?.has(rowKey(pull)) === true;
      const rows = [...matching(words), ...group('On GitHub', found.filter(fits).map(rowOf))];
      const offered = offer === 'always' || (offer === 'underRows' && rows.length > 0);
      return [
        ...rows,
        ...group(undefined, offered ? [{ kind: 'search', id: 'search', words }] : []),
      ];
    }
    default:
      typed satisfies never;
      return [];
  }
}

/**
 * The rows shown for a text, `shown`, with those `now` lists for it: each row shown stays where it
 * is, saying what's been learned of it since, and those that weren't there go under all of them.
 */
export function grown(shown: Groups, now: Groups): Groups {
  const news = new Map(now.flatMap(({ items }) => items.map((row) => [row.id, row] as const)));
  const groups = shown.map(({ label, items }) => ({
    label,
    items: items.map((row) => learned(row, news.get(row.id))),
  }));
  const had = new Set(shown.flatMap(({ items }) => items.map(({ id }) => id)));
  for (const { label, items } of now) {
    const more = items.filter(({ id }) => !had.has(id));
    const last = groups.at(-1);
    if (more.length === 0) continue;
    if (last !== undefined && last.label === label) last.items = [...last.items, ...more];
    else groups.push({ label, items: more });
  }
  return groups;
}

/** `row` with what's been learned of it, `now`: it opens what it did, as the account it named. */
function learned(row: Row, now: Row | undefined): Row {
  if (row.kind !== 'pull' || now?.kind !== 'pull') return row;
  return { ...now, pull: { ...now.pull, login: row.pull.login ?? now.pull.login } };
}

type PullRow = Extract<Row, { kind: 'pull' }>;

/** The row of a pull request the box knows. */
function rowOf(pull: ListedPull): PullRow {
  return { kind: 'pull', id: rowKey(pull), pull, reading: false };
}

/** The row of a pull request by its name alone. */
function nameRow({ owner, repo, number }: PullLink): PullRow {
  return rowOf({ owner, repo, number, title: null, state: null, author: null });
}

/** The row of `pull` as the box knows it, if it does. */
function knownRow(pull: PullLink, known: Known): PullRow | undefined {
  const row = knownPull(rowKey(pull), known);
  return row && rowOf(row);
}

/**
 * The row of the pull request `typed` names: as the box knows it, else as main's `preview` says, else
 * by its name alone. None for a link that isn't known to be one's.
 */
function named(
  typed: Typed,
  preview: Preview | undefined,
  known: Known & Pick<Listing, 'unasked'>,
): PullRow | undefined {
  const pull = typed.kind === 'pull' ? typed.pull : undefined;
  const before = pull && knownRow(pull, known);
  if (before) return before;
  if (preview?.kind === 'pull') {
    const { owner, repo, number, title, state, as } = preview;
    const row = rowOf({ owner, repo, number, title, state, author: null, login: opensAs(as) });
    return as.kind === 'anonymous' ? { ...row, note: 'readOnly' } : row;
  }
  if (preview?.kind === 'blocked') return { ...nameRow(preview), blocked: preview };
  if (!pull) return undefined;
  const row = nameRow(pull);
  if (known.unasked === 'pasted') return { ...row, note: 'unasked' };
  return { ...row, reading: known.unasked === undefined };
}

/** A row for each way on from `row`'s pull request, where it can't be opened. */
function waysOn({ blocked }: PullRow): Row[] {
  if (!blocked) return [];
  const { ways } = blockedWords(blocked.why, blocked);
  return ways.map((way) => ({ kind: 'way', id: `way:${way.kind}`, way }));
}

/** The account a pull request opens as unless another is chosen, where Lo can tell. */
function opensAs(as: Opener): string | null {
  switch (as.kind) {
    case 'account':
      return as.login;
    case 'ask':
      return as.first;
    case 'anonymous':
      return null;
    default:
      as satisfies never;
      return null;
  }
}

/**
 * A row for each account that can open the pull request `preview` says, but the one its own row opens
 * it as, for the reader to choose.
 */
function otherAccounts({
  owner,
  repo,
  number,
  title,
  state,
  as,
}: Extract<Preview, { kind: 'pull' }>): Row[] {
  if (as.kind !== 'ask') return [];
  const { logins, first, remember } = as;
  const pull = { owner, repo, number, title, state, author: null };
  return logins
    .filter((login) => login !== first)
    .map((login) => ({ kind: 'as', id: `as:${login}`, pull, login, remember }));
}
