// What the open box lists. Before anything's typed: the pull request the clipboard links to, those
// opened lately, and the rest of the stack on screen. As the reader types: the pull request named,
// those that match, and what GitHub's search found. What comes later goes after what's there, so
// nothing under the keys or the pointer moves.

import type { PaletteGroup } from '@lo/ui';

import type { FoundPull, Opener, Preview } from '../contract.ts';
import { matches, rowKey, type ListedPull } from './pulls.ts';
import type { Typed } from './typed.ts';

/** How many of the pull requests opened lately come before the stack's: the rest come after. */
export const LATELY = 6;

type Ask = Extract<Opener, { kind: 'ask' }>;

/** A row of the box: a pull request, or one of the accounts that can open the one named. */
export type Row =
  | {
      readonly kind: 'pull';
      readonly id: string;
      readonly pull: ListedPull;
      /** Whether main is yet to say what it is. */
      readonly reading: boolean;
      /** That the clipboard links to it, or that it opens read only. */
      readonly note?: 'clipboard' | 'readOnly' | undefined;
    }
  | {
      readonly kind: 'as';
      readonly id: string;
      readonly pull: ListedPull;
      readonly login: string;
      readonly remember: Ask['remember'];
    };

/** What GitHub's search said of the words last searched for: what it found, by {@link rowKey}. */
export interface Searched {
  readonly words: string;
  readonly keys: ReadonlySet<string>;
}

/** The pull requests the box knows. */
export interface Known {
  /** Those opened lately, newest first: nothing until main has said. */
  readonly lately: readonly ListedPull[] | undefined;
  /** The layers of the stack on screen. */
  readonly layers: readonly ListedPull[];
  /** What GitHub's search found since the box opened, as it came. */
  readonly found: readonly FoundPull[];
}

export interface Listing extends Known {
  readonly typed: Typed;
  /** The pull request the clipboard links to, where the box offers it, and what main said of it. */
  readonly clipboard: { readonly typed: Typed; readonly preview: Preview | undefined } | undefined;
  /** What main said of the link typed, or of the pull request named. */
  readonly preview: Preview | undefined;
  readonly searched: Searched | undefined;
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
export function groupsOf(listing: Listing): PaletteGroup<Row>[] {
  const { typed, clipboard, preview, lately = [], layers, found, searched, onScreen } = listing;
  const listed = new Set<string>();
  const group = (label: string | undefined, rows: readonly Row[]): PaletteGroup<Row>[] => {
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
      // All at once, so what's first stays first.
      if (listing.lately === undefined) return [];
      if (onScreen !== undefined) listed.add(onScreen);
      const offered = clipboard && named(clipboard.typed, clipboard.preview, listing);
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
      if (preview?.kind === 'blocked') return [];
      if (preview?.kind === 'pull' && preview.as.kind === 'ask') {
        return group(undefined, accountRows(preview, preview.as));
      }
      const row = named(typed, preview, listing);
      const bare = typed.kind === 'pull' && typed.bare;
      return [
        ...group(undefined, row ? [row] : []),
        // A number may be the start of a longer one, or a word of a title.
        ...(bare ? matching(String(typed.pull.number)) : []),
      ];
    }
    case 'words': {
      const { words } = typed;
      const keys = searched?.words === words ? searched.keys : undefined;
      const fits = (pull: FoundPull) => matches(pull, words) || keys?.has(rowKey(pull)) === true;
      return [...matching(words), ...group('On GitHub', found.filter(fits).map(rowOf))];
    }
    default:
      typed satisfies never;
      return [];
  }
}

/** The row of a pull request the box knows. */
function rowOf(pull: ListedPull): Extract<Row, { kind: 'pull' }> {
  return { kind: 'pull', id: rowKey(pull), pull, reading: false };
}

/**
 * The row of the pull request `typed` names: as the box knows it, else as main's `preview` says, else
 * by its name alone. None for a link that isn't known to be one's.
 */
function named(
  typed: Typed,
  preview: Preview | undefined,
  known: Known,
): Extract<Row, { kind: 'pull' }> | undefined {
  const pull = typed.kind === 'pull' ? typed.pull : undefined;
  const before = pull && knownPull(rowKey(pull), known);
  if (before) return rowOf(before);
  if (preview?.kind === 'pull') {
    const { owner, repo, number, title, state, as } = preview;
    const login = as.kind === 'account' ? as.login : undefined;
    const row = rowOf({ owner, repo, number, title, state, author: null, login });
    return as.kind === 'anonymous' ? { ...row, note: 'readOnly' } : row;
  }
  if (!pull) return undefined;
  const row = rowOf({ ...pull, title: null, state: null, author: null });
  return { ...row, reading: preview === undefined };
}

/** A row for each account that can open the pull request `preview` says, for the reader to choose. */
function accountRows(
  { owner, repo, number, title, state }: Extract<Preview, { kind: 'pull' }>,
  { logins, remember }: Ask,
): Row[] {
  const pull = { owner, repo, number, title, state, author: null };
  return logins.map((login) => ({ kind: 'as', id: `as:${login}`, pull, login, remember }));
}
