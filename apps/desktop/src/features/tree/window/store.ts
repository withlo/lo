// Each tab's tree in the window: what main last sent, the folders it sent since, what the reader
// chose, the row the keyboard is on and the file on screen, which is kept across restarts too. Each
// is kept with its tab and goes when the tab closes.

import { z } from 'zod';

import { tabState, useTabState } from '../../tab/window/shared.ts';
import {
  type Changed,
  type Entry,
  type Folder,
  FOLDERS_LIMIT,
  type TreePath,
  type TreeState,
} from '../contract.ts';
import { main } from './main.ts';
import { NO_CHOICES, type Choices, type Model } from './model.ts';
import { keyOf } from './paths.ts';

/** What main last sent of each tab's tree. */
export const states = tabState<TreeState | undefined>(() => undefined);

/**
 * The files a tab's diff holds, with the head they're of and the commit they start from, as the tree
 * last listed them while no revisions were compared.
 */
export interface Held {
  readonly at: string;
  readonly start: string | null;
  readonly changes: readonly Changed[];
}

/**
 * The files each tab's diff holds, as the tree last listed them while no revisions were compared:
 * for a stack's layer compared with the layer below it, its own files, which a comparison of
 * revisions doesn't list. A comparison lists the files that changed between two revisions too,
 * which the pull request may not change at all, so it never counts as what the diff holds. Only a
 * list that's whole is kept: the local copy's, or for a layer GitHub's comparison with what it
 * starts from, which the tree lists until the copy can, or when it can't say. GitHub's list for a
 * pull request that's no layer is of every file it changes, which the count already is. It's good
 * only for the head and start it's of: a push loaded, or a new start, while revisions are
 * compared, leaves it behind.
 */
export const held = tabState<Held | undefined>(() => undefined);

/**
 * Whether each tab's diff holds the view it drew while the next is on its way: the tree goes on
 * with the files it listed too, taking keys and clicks, and the next come in the frame the next
 * view does.
 */
export const diffHeld = tabState<boolean>(() => false);

/** The folders main sent of a tab's tree, by key, for the commit they're of. */
export interface Folders {
  readonly at: string | null;
  readonly entries: ReadonlyMap<string, readonly Entry[]>;
}

const NO_FOLDERS: Folders = { at: null, entries: new Map() };

export const folders = tabState<Folders>(() => NO_FOLDERS);

/** What a tab's tree is drawn from: what main sent of it, and the folders it sent since. */
export interface Tree {
  readonly state: TreeState;
  readonly folders: Folders;
}

/**
 * What each tab's tree was last drawn from while its diff held nothing: what it goes on with while
 * the diff does, though the tab went off screen and came back.
 */
export const drawnTree = tabState<Tree | undefined>(() => undefined);

/**
 * What main sent of tab `tab`'s tree as it's on screen, which its keys act on: of what the diff
 * holds, while it does, and otherwise the last.
 */
export function stateHere(tab: string): TreeState | undefined {
  return (diffHeld.get(tab) ? drawnTree.get(tab)?.state : undefined) ?? states.get(tab);
}

/** {@link stateHere}, re-rendering when it changes. */
export function useStateHere(tab: string): TreeState | undefined {
  const last = useTabState(states, tab);
  const holds = useTabState(diffHeld, tab);
  const drawn = useTabState(drawnTree, tab, (tree) => (holds ? tree?.state : undefined));
  return drawn ?? last;
}

/** What the reader chose for each tab's tree. */
export const choices = tabState<Choices>(() => NO_CHOICES);

/** The row the keyboard is on, by key. */
export const focus = tabState<string | undefined>(() => undefined);

/**
 * The file on screen, by key, as the middle view last said: the tab may come back after a restart on
 * a view that shows none, as the timeline.
 */
export const onScreen = tabState<string | undefined, string>(() => undefined, {
  part: 'file',
  schema: z.string(),
  write: (key) => key,
  read: (key) => key,
});

/** A row to scroll into view, each time the count goes up. */
export const reveal = tabState<{ key: string; count: number } | undefined>(() => undefined);

/**
 * The paths of files the file finder took the reader to, by key: a file's row may not be in the
 * tree, with its folder closed, and a key made of a long path's digest doesn't hold its path.
 */
export const picked = tabState<ReadonlyMap<string, TreePath>>(() => new Map());

/** What each tab's tree last showed, for the keys, which act on what's on screen. */
export const shown = new Map<string, Model>();

/** Takes what main sent. A tree of another commit forgets the folders of the last. */
export function showState(state: TreeState): void {
  states.set(state.id, state);
  if (
    state.compared === null &&
    state.at !== null &&
    state.changes !== null &&
    (state.changesFrom === 'local' || state.start !== null) &&
    !state.partial
  ) {
    held.set(state.id, { at: state.at, start: state.start, changes: state.changes });
  }
  if (folders.get(state.id).at !== state.at)
    folders.set(state.id, { at: state.at, entries: new Map() });
}

/**
 * Keeps the folders main sent for the commit `at`, unless the tree on screen has moved on. A folder
 * asked for that main didn't send isn't in the commit, as a deleted file's folder may not be: it's
 * kept empty, so it isn't asked for again.
 */
export function addFolders(
  id: string,
  at: string,
  asked: readonly TreePath[],
  sent: readonly Folder[],
): void {
  const add = (current: Folders): Folders => {
    if (current.at !== at) return current;
    const entries = new Map(current.entries);
    for (const path of asked) if (!entries.has(keyOf(path))) entries.set(keyOf(path), []);
    for (const folder of sent) entries.set(keyOf(folder.path), folder.entries);
    return { at, entries };
  };
  folders.update(id, add);
  // One opened in the tree while the diff holds the view it drew is of that commit still.
  if (diffHeld.get(id)) {
    drawnTree.update(id, (drawn) => drawn && { ...drawn, folders: add(drawn.folders) });
  }
}

/** Folders asked for and not yet answered, by tab, so none is asked for twice. */
const asked = new Map<string, Set<string>>();

/**
 * Asks main for `paths`' entries, of the tree at `at`, but those already asked for: as many
 * requests as it takes, each of `FOLDERS_LIMIT` folders at most.
 */
export function askFolders(id: string, at: string, paths: readonly TreePath[]): void {
  let waiting = asked.get(id);
  if (!waiting) {
    waiting = new Set();
    asked.set(id, waiting);
  }
  const pending = waiting;
  const wanted = paths.filter((path) => !pending.has(`${at}\0${keyOf(path)}`));
  for (let start = 0; start < wanted.length; start += FOLDERS_LIMIT) {
    const batch = wanted.slice(start, start + FOLDERS_LIMIT);
    const keys = batch.map((path) => `${at}\0${keyOf(path)}`);
    for (const key of keys) pending.add(key);
    main()
      .folder({ id, at, paths: batch })
      .then((sent) => addFolders(id, at, batch, sent))
      .catch((error: unknown) => console.error("Lo couldn't read a folder of the tree:", error))
      .finally(() => {
        for (const key of keys) pending.delete(key);
      });
  }
}

/** Asks main what it has of a tab's tree, unless a newer one arrived meanwhile. */
export function catchUp(id: string): void {
  main()
    .current({ id })
    .then((state) => {
      if (state && states.get(id) === undefined) showState(state);
    })
    .catch((error: unknown) => console.error("Lo couldn't ask about a tab's tree:", error));
}

/** Opens or closes a folder by hand. */
export function setOpen(id: string, key: string, open: boolean): void {
  choices.update(id, (current) => {
    const opened = new Set(current.opened);
    const closed = new Set(current.closed);
    if (open) {
      opened.add(key);
      closed.delete(key);
    } else {
      closed.add(key);
      opened.delete(key);
    }
    return { ...current, opened, closed };
  });
}
