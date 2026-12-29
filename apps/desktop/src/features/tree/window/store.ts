// Each tab's tree in the window: what main last sent, the folders it sent since, what the reader
// chose, the row the keyboard is on, the row at the top and the file on screen. Each is kept with
// its tab and goes when the tab closes, and what the reader chose, the top row and the file are kept
// across restarts too.

import type { FileTreePlace } from '@lo/ui';
import { z } from 'zod';

import { PLACE_LIMIT } from '../../tab/contract.ts';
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
import { foldersOf, NO_CHOICES, type Choices, type Model } from './model.ts';
import { keyOf, pathOfKey } from './paths.ts';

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

/** The folders of `tab`'s tree that start open, by key, once the files it changes are known. */
function startingOpen(tab: string): ReadonlySet<string> {
  // Two revisions compared list only what changed by the newer, so the diff's own files count too.
  const known = [states.get(tab)?.changes, held.get(tab)?.changes];
  return new Set(
    known.flatMap((changes) => (changes ?? []).flatMap(({ path }) => foldersOf(path))),
  );
}

/** What's kept of a tab's {@link Choices}: the folders opened (`true`) and closed by hand, by key. */
const keptChoices = z.object({
  folders: z.record(z.string(), z.boolean()),
  changedOnly: z.boolean(),
});

/**
 * What to keep of `chosen`, for `tab`: only the folders it has that aren't as they'd start, the
 * outermost first, for as many as main takes. While what changed isn't known, as offline, neither is
 * how they'd start: all of them.
 */
function keep(chosen: Choices, tab: string): z.output<typeof keptChoices> | undefined {
  const start = startingOpen(tab);
  const state = states.get(tab);
  const whole = state?.listing.kind === 'whole' && state.compared === null;
  const there = whole ? shown.get(tab)?.folders : undefined;
  const opened = [...chosen.opened].filter(
    (key) => !start.has(key) && (there === undefined || there.includes(key)),
  );
  const changed = [
    ...opened.map((key) => [key, true] as const),
    ...[...chosen.closed]
      .filter((key) => start.has(key) || !state?.changes)
      .map((key) => [key, false] as const),
  ].toSorted(([a], [b]) => a.length - b.length);
  let room = PLACE_LIMIT - JSON.stringify({ folders: {}, changedOnly: false }).length;
  const fits = changed.filter(([key]) => {
    room -= JSON.stringify(key).length + ':false,'.length;
    return room >= 0;
  });
  if (fits.length === 0 && !chosen.changedOnly) return undefined;
  return { folders: Object.fromEntries(fits), changedOnly: chosen.changedOnly };
}

/** What the reader chose for each tab's tree. */
export const choices = tabState<Choices, z.output<typeof keptChoices>>(() => NO_CHOICES, {
  part: 'folders',
  schema: keptChoices,
  write: keep,
  read: ({ folders: chosen, changedOnly }) => {
    const keys = Object.keys(chosen);
    return {
      changedOnly,
      opened: new Set(keys.filter((key) => chosen[key])),
      closed: new Set(keys.filter((key) => !chosen[key])),
    };
  },
});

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

/** Where each tab's tree is scrolled, once it's been drawn. */
export const place = tabState<FileTreePlace | undefined, Pick<FileTreePlace, 'row' | 'past'>>(
  () => undefined,
  {
    part: 'treeRow',
    schema: z.object({ row: z.string().optional(), past: z.number() }),
    write: (at) => at && { row: at.row, past: at.past },
    read: (at) => at,
  },
);

/** A row to scroll into view, each time the count goes up. */
export const reveal = tabState<{ key: string; count: number } | undefined>(() => undefined);

/**
 * The paths of files the file finder took the reader to, by key: a file's row may not be in the
 * tree, with its folder closed, and a key made of a long path's digest doesn't hold its path.
 */
export const picked = tabState<ReadonlyMap<string, TreePath>>(() => new Map());

/** What each tab's tree last showed, for the keys, which act on what's on screen. */
export const shown = new Map<string, Model>();

/** Whether main has nothing to show of a tree yet: neither files nor what changed. */
export function isUnread({ listing, changes }: TreeState): boolean {
  return listing.kind === 'loading' && changes === null;
}

/**
 * Whether each tab's tree is of what was on screen before, as what's on screen now is still being
 * read: it's drawn, and takes keys, until the next is there whole.
 */
export const outdated = tabState<boolean>(() => false);

/** The newest state of each tab whose folders are on their way, which shows once they're here. */
const arriving = tabState<TreeState | undefined>(() => undefined);

/**
 * Takes what main sent, and shows it once all that's open in it is here, so the tree is first drawn
 * as it stays. Until then the last one goes on, if there's any.
 */
export function showState(state: TreeState): void {
  const { id, at } = state;
  const last = states.get(id);
  if (isUnread(state) && last !== undefined && !isUnread(last) && state.problem === null) {
    arriving.set(id, undefined);
    outdated.set(id, true);
    return;
  }
  if (arriving.get(id)?.at === at) {
    arriving.set(id, state);
    return;
  }
  arriving.set(id, undefined);
  if (at !== null && state.listing.kind === 'folders') {
    const has = folders.get(id);
    const known = has.at === at ? has.entries : undefined;
    const unread = openIn(state).filter((path) => !known?.has(keyOf(path)));
    if (unread.length > 0) {
      arriving.set(id, state);
      outdated.set(id, last !== undefined);
      const reads = inBatches(unread).map((batch) => readFolders(id, at, batch));
      void Promise.all(reads).then((read) => {
        // Its tab may have closed meanwhile, or another commit's come.
        const newest = arriving.get(id);
        if (newest?.at !== at) return;
        arriving.set(id, undefined);
        take(newest, new Map(read.flatMap((entries) => [...entries])));
      });
      return;
    }
  }
  take(state);
}

/** The folders open in `state` as it comes: those with changes but not closed by hand, and those opened. */
function openIn({ id, changes }: TreeState): TreePath[] {
  const { opened, closed } = choices.get(id);
  const start = (changes ?? []).flatMap(({ path }) => foldersOf(path));
  const open = new Set([...start.filter((key) => !closed.has(key)), ...opened]);
  return [...open].map((key) => pathOfKey(key));
}

/** Shows `state`, with `entries` of its folders. A tree of another commit has none of the last's. */
function take(state: TreeState, entries: Folders['entries'] = new Map()): void {
  outdated.set(state.id, false);
  if (folders.get(state.id).at !== state.at) folders.set(state.id, { at: state.at, entries });
  else if (state.at !== null && entries.size > 0) addFolders(state.id, state.at, entries);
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
}

/** `paths` in as many batches as main takes at once. */
function inBatches(paths: readonly TreePath[]): TreePath[][] {
  return Array.from({ length: Math.ceil(paths.length / FOLDERS_LIMIT) }, (_, index) =>
    paths.slice(index * FOLDERS_LIMIT, (index + 1) * FOLDERS_LIMIT),
  );
}

/**
 * Reads the entries of `batch`'s folders, of the tree at `at`, from main: none if it can't. A folder
 * main doesn't send isn't in the commit, as a deleted file's folder may not be: it's empty, so it
 * isn't asked for again.
 */
async function readFolders(id: string, at: string, batch: TreePath[]): Promise<Folders['entries']> {
  try {
    const sent = await main().folder({ id, at, paths: batch });
    const empty = batch.map((path): Folder => ({ path, entries: [] }));
    return new Map([...empty, ...sent].map(({ path, entries }) => [keyOf(path), entries]));
  } catch (error) {
    console.error("Lo couldn't read a folder of the tree:", error);
    return new Map();
  }
}

/** Keeps `entries`, of folders of the commit `at`, unless the tree on screen has moved on. */
function addFolders(id: string, at: string, entries: Folders['entries']): void {
  const add = (current: Folders): Folders =>
    current.at === at ? { at, entries: new Map([...current.entries, ...entries]) } : current;
  folders.update(id, add);
  // One opened in the tree while the diff holds the view it drew is of that commit still.
  if (diffHeld.get(id)) {
    drawnTree.update(id, (drawn) => drawn && { ...drawn, folders: add(drawn.folders) });
  }
}

/** Folders asked for and not yet answered, by tab, so none is asked for twice. */
const asked = new Map<string, Set<string>>();

/** Asks main for `paths`' entries, of the tree at `at`, but those already asked for. */
export function askFolders(id: string, at: string, paths: readonly TreePath[]): void {
  let waiting = asked.get(id);
  if (!waiting) {
    waiting = new Set();
    asked.set(id, waiting);
  }
  const pending = waiting;
  const wanted = paths.filter((path) => !pending.has(`${at}\0${keyOf(path)}`));
  for (const batch of inBatches(wanted)) {
    const keys = batch.map((path) => `${at}\0${keyOf(path)}`);
    for (const key of keys) pending.add(key);
    void readFolders(id, at, batch).then((entries) => {
      addFolders(id, at, entries);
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
