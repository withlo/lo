// How high the code of each block of a tab's overview was as it was last drawn, with what hangs on
// its lines: the room a block keeps for its code while that's on its way, so the overview is seen at
// once when the tab is back, and its code comes where it was. Code wraps to its width, so a room is
// for the width it was measured at. After a restart, only the blocks nearest the reader's place have
// theirs. What the code was drawn as is kept too, while Lo runs: a block whose code would be drawn the
// same now is as high as its room, and isn't drawn far from the screen to learn that.

import { z } from 'zod';

import type { CodeRange } from '@lo/artifact';

import { tabState } from '../../tab/window/shared.ts';
import type { BlockChange } from './mapping.ts';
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

/** The lines a block names, of the file at `path`. */
type Lines = Pick<CodeRange, 'path' | 'lines'>;

/** What names the code `target` names among an overview's blocks. */
function nameOf({ path, lines }: Lines): string {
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
  target: Lines,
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
  target: Lines,
  { at, width, height }: { readonly at: number; readonly width: number; readonly height: number },
): void {
  if (width === 0) return;
  const kept = rooms.get(tab);
  const name = nameOf(target);
  const blocks = isOf(kept, commit, width) ? kept.blocks : {};
  if (blocks[name]?.height === height && blocks[name].at === at) return;
  rooms.set(tab, { commit, width, blocks: { ...blocks, [name]: { at, height } } });
}

/** How lines a block shows changed by a head, which its flag says once its code is drawn. */
export interface Changed {
  readonly head: string;
  readonly change: BlockChange;
}

/** What a block's code was, as its room was last measured. */
export interface DrawnAs {
  /**
   * What the room depends on, in words that are the same only while the code would be as high. None
   * once a thread or a comment box is under its lines, whose height is their own.
   */
  readonly as: string | undefined;
  readonly changed: Changed | undefined;
}

/**
 * What the code of each block of a tab's overview at `commit` was last drawn as, by {@link nameOf}.
 * It goes as Lo quits: the next may draw code otherwise.
 */
const drawings = tabState<{ commit: string; blocks: ReadonlyMap<string, DrawnAs> } | undefined>(
  () => undefined,
);

/** What `target`'s code at `commit` was last drawn as in tab `tab`'s overview, while Lo ran. */
export function drawingOf(tab: string, commit: string, target: Lines): DrawnAs | undefined {
  const kept = drawings.get(tab);
  return kept?.commit === commit ? kept.blocks.get(nameOf(target)) : undefined;
}

/** Keeps what `target`'s code at `commit` was drawn as in tab `tab`'s overview. */
export function keepDrawing(tab: string, commit: string, target: Lines, drawn: DrawnAs): void {
  const kept = drawings.get(tab);
  const blocks = new Map<string, DrawnAs>(kept?.commit === commit ? kept.blocks : []);
  drawings.set(tab, { commit, blocks: blocks.set(nameOf(target), drawn) });
}
