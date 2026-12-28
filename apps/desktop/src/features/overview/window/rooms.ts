// How high the code of each block of a tab's overview was as it was last drawn, with what hangs on
// its lines: the room a block keeps for its code while that's on its way, so the overview is seen at
// once when the tab is back, and its code comes where it was. Code wraps to its width, so a room is
// for the width it was measured at.

import { z } from 'zod';

import type { CodeRange } from '@lo/artifact';

import { tabState } from '../../tab/window/shared.ts';

/** How many blocks' rooms are kept: more than the first screen of an overview holds. */
const KEPT = 40;

/** How much of a path names a block, with its lines: enough to tell those of one overview apart. */
const PATH_KEPT = 60;

const keptRooms = z.object({
  /** The commit the code is at. */
  commit: z.string(),
  /** How wide the code was drawn, in pixels. */
  width: z.number(),
  /** How high each block's code was, by {@link nameOf}, those drawn last at the end. */
  heights: z.record(z.string(), z.number()),
});
type Rooms = z.output<typeof keptRooms>;

const rooms = tabState<Rooms | undefined, Rooms>(() => undefined, {
  part: 'code',
  schema: keptRooms,
  write: (kept) => kept,
  read: (kept) => kept,
});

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
  return isOf(kept, commit, width) ? kept.heights[nameOf(target)] : undefined;
}

/** Keeps that `target`'s code at `commit` is `height` high in tab `tab`'s overview at `width`. */
export function keepRoom(
  tab: string,
  commit: string,
  target: CodeRange,
  { width, height }: { readonly width: number; readonly height: number },
): void {
  const kept = rooms.get(tab);
  const name = nameOf(target);
  const heights = isOf(kept, commit, width) ? kept.heights : {};
  if (heights[name] === height) return;
  const { [name]: _was, ...rest } = heights;
  const newest = [...Object.entries(rest), [name, height] as const].slice(-KEPT);
  rooms.set(tab, { commit, width, heights: Object.fromEntries(newest) });
}
