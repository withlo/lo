// How high the code of each block of a tab's overview was as it was last drawn, with what hangs on
// its lines: the room a block keeps for its code while that's on its way, so the overview is seen at
// once when the tab is back, and its code comes where it was. Code wraps to its width, so a room is
// for the width it was measured at. After a restart, only the blocks nearest the reader's place have
// theirs.

import { z } from 'zod';

import type { CodeRange } from '@lo/artifact';

import { tabState } from '../../tab/window/shared.ts';
import { places } from './place.ts';

/** How many blocks' rooms are kept across restarts: more than a screen of an overview holds. */
const KEPT = 40;

/** How much of a path names a block, with its lines: enough to tell those of one overview apart. */
const PATH_KEPT = 60;

const keptRooms = z.object({
  /** The commit the code is at. */
  commit: z.string(),
  /** How wide the code was drawn, in pixels. */
  width: z.number(),
  /** How high each block's code was, by {@link nameOf}, and `at` which of the overview's blocks. */
  blocks: z.record(z.string(), z.object({ at: z.number(), height: z.number() })),
});
export type Rooms = z.output<typeof keptRooms>;

const rooms = tabState<Rooms | undefined, Rooms>(() => undefined, {
  part: 'code',
  schema: keptRooms,
  write: (kept, tab) => kept && nearestTo(kept, places.get(tab)?.block ?? 0),
  read: (kept) => kept,
});

/** What's kept of `kept` across restarts: the rooms of the blocks nearest block `block`. */
export function nearestTo(kept: Rooms, block: number): Rooms {
  const all = Object.entries(kept.blocks);
  if (all.length <= KEPT) return kept;
  const far = (at: number) => Math.abs(at - block);
  const near = all.toSorted(([, a], [, b]) => far(a.at) - far(b.at)).slice(0, KEPT);
  return { ...kept, blocks: Object.fromEntries(near) };
}

/**
 * Keeps the rooms nearest the reader's place in tab `tab`'s overview, as that changes. Returns what
 * stops it.
 */
export function followPlace(tab: string): () => void {
  let at = places.get(tab)?.block;
  return places.subscribe(() => {
    const now = places.get(tab)?.block;
    if (now === at) return;
    at = now;
    const kept = rooms.get(tab);
    if (kept && Object.keys(kept.blocks).length > KEPT) rooms.set(tab, kept);
  });
}

/** What names the code `target` names among an overview's blocks. */
function nameOf({ path, lines }: CodeRange): string {
  return `L${lines.start}-${lines.end} ${path.slice(-PATH_KEPT)}`;
}

/** Whether `kept` is of code at `commit`, drawn `width` wide. */
function isOf(kept: Rooms | undefined, commit: string, width: number): kept is Rooms {
  return kept?.commit === commit && Math.abs(kept.width - width) < 1;
}

/** How high `target`'s code at `commit` was in tab `tab`'s overview at `width`, if it was drawn. */
export function roomOf(
  tab: string,
  commit: string,
  target: CodeRange,
  width: number,
): number | undefined {
  const kept = rooms.get(tab);
  return isOf(kept, commit, width) ? kept.blocks[nameOf(target)]?.height : undefined;
}

/**
 * Keeps that `target`'s code at `commit`, in block `at` of tab `tab`'s overview, is `height` high at
 * `width`. Code in a tab of the overview that isn't shown has neither, and says nothing.
 */
export function keepRoom(
  tab: string,
  commit: string,
  target: CodeRange,
  { at, width, height }: { readonly at: number; readonly width: number; readonly height: number },
): void {
  if (width === 0) return;
  const kept = rooms.get(tab);
  const name = nameOf(target);
  const blocks = isOf(kept, commit, width) ? kept.blocks : {};
  if (blocks[name]?.height === height && blocks[name].at === at) return;
  rooms.set(tab, { commit, width, blocks: { ...blocks, [name]: { at, height } } });
}
